import {afterEach, expect, it, vi} from 'vitest';
import {createChatView, createOperationLedger, type ChatView, type ConversationSnapshot} from '../src';

class Recognition extends EventTarget {
    static current: Recognition;
    readonly start = vi.fn(() => this.dispatchEvent(new Event('start')));
    readonly stop = vi.fn();
    readonly abort = vi.fn(() => this.final(0, 'synchronous stale result'));
    readonly removeEventListener = vi.fn(super.removeEventListener);
    readonly addEventListener = vi.fn(super.addEventListener);
    constructor() {super(); Recognition.current = this;}
    final(resultIndex: number, ...transcripts: string[]) {
        this.dispatchEvent(resultEvent(resultIndex, ...transcripts));
    }
    fail(error: string) {this.dispatchEvent(Object.assign(new Event('error'), {error, message: 'private provider detail'}));}
}

function resultEvent(resultIndex: number, ...transcripts: string[]) {
    return Object.assign(new Event('result'), {resultIndex,
        results: transcripts.map(transcript => ({0: {transcript}, isFinal: true}))});
}

const views: ChatView[] = [];
afterEach(async () => {
    for (const view of views.splice(0)) await view.destroy();
    document.body.replaceChildren();
    vi.unstubAllGlobals();
});

function binding(conversationId: string) {
    const snapshot: ConversationSnapshot = {conversationId, viewId: conversationId, revision: 0, title: 'Chat',
        messages: [], interactions: [], loading: false, execution: 'idle', connection: 'online', hasEarlier: false, allowed: ['send']};
    return {source: {getSnapshot: () => snapshot, subscribe: () => () => {}}, operations: createOperationLedger(),
        actions: {send: vi.fn(), reconcile: vi.fn()}};
}

async function mount() {
    const host = document.createElement('div'); document.body.append(host);
    const current = binding('old'), onDictationDiagnostic = vi.fn();
    const attachment = {id: 'attachment', revision: 1, file: {id: 'file', name: 'attachment.txt', mimeType: 'text/plain'}};
    const view = await createChatView(host, {...current, locale: 'en', onDictationDiagnostic,
        initialDraft: {scopeId: 'main', revision: 1, textRevision: 1, text: 'Old draft', attachments: [attachment]}});
    views.push(view);
    const mic = host.querySelector<HTMLButtonElement>('button[data-chat-action=dictation]')!;
    const feedback = host.querySelector('.llm-chat__dictation-feedback')!;
    const textarea = host.querySelector<HTMLTextAreaElement>('.llm-chat__input')!;
    const edit = (value: string) => {textarea.value = value; textarea.dispatchEvent(new Event('input', {bubbles: true}));};
    return {view, mic, textarea, feedback, edit, send: current.actions.send, onDictationDiagnostic, attachment};
}

it('preserves edits, attachment and complete final results through manual stop', async () => {
    vi.stubGlobal('webkitSpeechRecognition', Recognition);
    const {view, mic, textarea, feedback, edit, send, attachment, onDictationDiagnostic} = await mount();
    mic.focus(); expect(document.activeElement).toBe(mic);
    expect(mic.type).toBe('button');
    mic.click(); const recognition = Recognition.current;
    expect(mic.getAttribute('aria-label')).toBe('Stop dictation');
    expect(mic.getAttribute('aria-pressed')).toBe('true');
    recognition.dispatchEvent(Object.assign(new Event('result'), {resultIndex: 0,
        results: [{0: {transcript: 'interim'}, isFinal: false}]}));
    expect(view.getDraft().text).toBe('Old draft');
    recognition.final(0, 'first');
    edit('My edited draft first'); textarea.setSelectionRange(1, 4);
    mic.click(); expect(recognition.stop).toHaveBeenCalledOnce();
    expect(feedback.textContent).toBe('Finishing dictation');
    recognition.final(0, 'first', 'second', ' third ');
    recognition.dispatchEvent(new Event('end'));
    expect(view.getDraft()).toMatchObject({text: 'My edited draft first second third', attachments: [attachment]});
    expect([textarea.selectionStart, textarea.selectionEnd]).toEqual([1, 4]);
    expect(recognition.removeEventListener).toHaveBeenCalledTimes(4);
    expect(send).not.toHaveBeenCalled();
    expect(new Set(onDictationDiagnostic.mock.calls.map(([event]) => event.operationId)).size).toBe(1);
    expect(feedback.textContent).toBe('');
    mic.click(); expect(Recognition.current).not.toBe(recognition);
});

it.each([
    [undefined, 'Unsupported', 'unavailable'],
    ['not-allowed', 'Permission', 'permission denied'],
    ['network', 'Network', 'Could not connect'],
    ['sensitive unexpected code', 'Failed', 'Speech recognition failed'],
])('keeps the draft and reports safe diagnostic data for %s', async (error, code, label) => {
    vi.stubGlobal('SpeechRecognition', error ? Recognition : undefined);
    vi.stubGlobal('webkitSpeechRecognition', undefined);
    const {view, mic, feedback, edit, send, onDictationDiagnostic} = await mount();
    mic.click();
    if (error) Recognition.current.fail(error);
    expect(feedback.textContent).toContain(label);
    expect(view.getDraft().text).toBe('Old draft');
    edit('Keyboard input'); expect(view.getDraft().text).toBe('Keyboard input');
    expect(send).not.toHaveBeenCalled();
    expect(onDictationDiagnostic.mock.calls.some(([event]) => event.result === 'failure' && event.code === code)).toBe(true);
    expect(JSON.stringify(onDictationDiagnostic.mock.calls)).not.toMatch(/private provider detail|Old draft|sensitive unexpected code/);
});

it.each(['hide', 'branch', 'conversation', 'destroy'])('retires the recognition before %s and rejects callbacks already queued', async action => {
    vi.stubGlobal('SpeechRecognition', Recognition);
    const {view, mic} = await mount();
    mic.click();
    const recognition = Recognition.current;
    const delayed = recognition.addEventListener.mock.calls.find(([type]) => type === 'result')![1];
    const newDraft = {scopeId: 'next', revision: 0, textRevision: 0, text: 'New draft', attachments: []};
    if (action === 'hide') view.setActive(false);
    else if (action === 'destroy') await view.destroy();
    else await view.replaceBinding(binding(action === 'branch' ? 'old' : 'other'), {draft: newDraft});
    recognition.final(0, 'old detached result');
    if (typeof delayed === 'function') delayed(resultEvent(0, 'old queued result'));
    expect(recognition.abort).toHaveBeenCalledOnce();
    expect(recognition.removeEventListener).toHaveBeenCalledTimes(4);
    expect(view.getDraft().text).toBe(action === 'hide' || action === 'destroy' ? 'Old draft' : 'New draft');
});

it('retains prior finals and discards late events when stopping fails', async () => {
    vi.stubGlobal('SpeechRecognition', Recognition);
    const {view, mic, feedback} = await mount();
    mic.click(); const recognition = Recognition.current;
    recognition.final(0, 'kept');
    mic.click();
    recognition.fail('audio-capture');
    recognition.final(1, 'discarded', 'discarded');
    expect(view.getDraft().text).toBe('Old draft kept');
    expect(feedback.textContent).toContain('Microphone unavailable');
    expect(recognition.abort).toHaveBeenCalledOnce();
    expect(recognition.removeEventListener).toHaveBeenCalledTimes(4);
    mic.click();
    expect(Recognition.current).not.toBe(recognition);
});
