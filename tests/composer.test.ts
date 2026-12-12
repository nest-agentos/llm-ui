import {afterEach, expect, it, vi} from 'vitest';
import {Composer} from '../src/composer';
import {composeCommandCatalogs, createChatView, createOperationLedger, type ChatOptions, type ConversationSnapshot} from '../src';
import {translator} from '../src/i18n';

const snapshot: ConversationSnapshot = {
    conversationId: 'test', viewId: 'test', revision: 0, title: '', messages: [], interactions: [],
    loading: false, execution: 'idle', connection: 'online', hasEarlier: false, allowed: ['send'],
};
function options(): ChatOptions {
    return {
        source: {getSnapshot: () => snapshot, subscribe: () => () => {}},
        actions: {send: vi.fn(), reconcile: vi.fn()}, operations: createOperationLedger(),
    };
}
afterEach(() => {document.body.replaceChildren(); vi.restoreAllMocks();});

it('leaves stable controls and structured arguments alone during a burst of updates', () => {
    const target = {kind: 'test', id: 'target', version: '1', digest: 'd'};
    const contract = {targetId: 'target', label: 'Target', signature: {id: 'args', revision: 1, digest: 'd'}};
    const choices = Array.from({length: 100}, (_, i) => ({id: String(i), label: String(i)}));
    const data = {...snapshot, selectors: [{id: 'option', label: 'Option', value: '1', choices}],
        callTargets: {loading: false, entries: [{id: 'target', label: 'Target', target, inputContract: contract}]}};
    const initialDraft = {revision: 1, textRevision: 1, text: 'Keep', target, attachments: [],
        input: {...contract, target, revision: 1, json: '{"items":[1,2,3]}'}};
    const composer = new Composer({...options(), initialDraft}, translator(), vi.fn(), vi.fn());
    const observer = new MutationObserver(() => {});
    try {
        document.body.append(composer.element); composer.update(data, true);
        observer.observe(composer.element, {subtree: true, childList: true, attributes: true, characterData: true});
        const parsed = vi.spyOn(JSON, 'parse'), serialized = vi.spyOn(JSON, 'stringify');
        for (let revision = 1; revision <= 200; revision++) composer.update({...data, revision}, true);
        expect(observer.takeRecords()).toHaveLength(0);
        expect(parsed.mock.calls.some(([text]) => text === initialDraft.input.json)).toBe(false);
        expect(serialized.mock.calls.some(([value]) => Array.isArray(value) && value[0] === data.selectors)).toBe(false);
    } finally {observer.disconnect(); composer.destroy();}
});

it('publishes only completed attachments and builds one row per file during bulk uploads', async () => {
    const attachmentActions = vi.fn(() => []), onDraftChange = vi.fn();
    const files = Array.from({length: 64}, (_, i) => new File(['test'], String(i)));
    const view = await createChatView(document.body, {...options(), attachmentActions, onDraftChange,
        upload: async file => ({id: file.name, name: file.name})});
    try {
        const send = document.querySelector<HTMLButtonElement>('[type=submit]')!;
        const adding = view.addFiles(files);
        expect(send.disabled).toBe(true);
        expect(document.querySelectorAll('[data-upload-id]')).toHaveLength(files.length);
        expect(onDraftChange).not.toHaveBeenCalled();
        await adding;
        expect(send.disabled).toBe(false);
        expect(onDraftChange).toHaveBeenCalledTimes(files.length);
        expect(attachmentActions).toHaveBeenCalledTimes(files.length);
        expect(document.querySelectorAll('[data-attachment-id]')).toHaveLength(files.length);
        expect(view.getDraft().attachments.map(item => item.file.name)).toEqual(files.map(file => file.name));
    } finally {await view.destroy();}
});

it('keeps failed uploads local and retries once with the same item identity', async () => {
    const onDraftChange = vi.fn(), upload = vi.fn().mockRejectedValueOnce(new Error('Offline'))
        .mockResolvedValue({id: 'uploaded', name: 'test'});
    const view = await createChatView(document.body, {...options(), upload, onDraftChange});
    try {
        await view.addFiles([new File(['value'], 'test')]);
        const row = document.querySelector<HTMLElement>('[data-upload-id]')!;
        expect(row.textContent).toContain('Offline');
        expect(onDraftChange).not.toHaveBeenCalled();
        const retry = row.querySelectorAll('button')[1]; retry.click(); retry.click();
        await vi.waitFor(() => expect(view.inputBusy).toBe(false));
        expect(upload).toHaveBeenCalledTimes(2);
        expect(onDraftChange).toHaveBeenCalledOnce();
        expect(view.getDraft().attachments[0].id).toBe(row.dataset.uploadId);
    } finally {await view.destroy();}
});

it('does not start a cancelled upload when preprocessing finishes late', async () => {
    const file = new File(['image'], 'test.png', {type: 'image/png'});
    let finish!: (file: File) => void;
    const onDraftChange = vi.fn(), upload = vi.fn();
    const view = await createChatView(document.body, {...options(), upload, onDraftChange,
        imageEditing: {edit: vi.fn(), prepare: () => new Promise(resolve => {finish = resolve;})}});
    try {
        const adding = view.addFiles([file]);
        document.querySelector<HTMLButtonElement>('[data-upload-id] button')!.click();
        finish(file); await adding;
        expect(onDraftChange).not.toHaveBeenCalled();
        expect(upload).not.toHaveBeenCalled();
        expect(view.inputBusy).toBe(false);
    } finally {await view.destroy();}
});

it('retains ordinary uploads while hidden and ignores late results after closing', async () => {
    let finish!: (ref: {id: string; name: string}) => void;
    const onDraftChange = vi.fn();
    const view = await createChatView(document.body, {...options(), onDraftChange,
        upload: () => new Promise(resolve => {finish = resolve;})});
    try {
        const adding = view.addFiles([new File(['a'], 'first')]);
        view.setActive(false); await Promise.resolve(); finish({id: 'a', name: 'first'}); await adding;
        view.setActive(true);
        expect(view.getDraft().attachments[0].file.id).toBe('a');
        const late = view.addFiles([new File(['b'], 'second')]);
        await Promise.resolve(); await view.destroy();
        finish({id: 'b', name: 'second'}); await late;
        expect(onDraftChange).toHaveBeenCalledOnce();
        expect(view.getDraft().attachments).toHaveLength(1);
    } finally {await view.destroy();}
});

it('retains a keyboard command selection when the host republishes the same catalog', () => {
    const commands = composeCommandCatalogs([{source: {id: 'source', label: 'Source'}, commands: [
        {id: 'one', revision: 1, name: 'cmd-one', kind: 'action', description: ''},
        {id: 'two', revision: 1, name: 'cmd-two', kind: 'action', description: ''},
    ]}]);
    const composer = new Composer(options(), translator(), vi.fn(), vi.fn());
    try {
        document.body.append(composer.element);
        composer.update({...snapshot, commands}, true);
        composer.setText('/cmd');
        composer.textarea.dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowDown'}));
        composer.update({...snapshot, revision: 1, commands: structuredClone(commands)}, true);
        composer.textarea.dispatchEvent(new KeyboardEvent('keydown', {key: 'Tab'}));
        expect(composer.getDraft().text).toBe('/cmd-two ');
        expect(composer.getCommand()?.command.id).toBe(commands[1].id);
    } finally {composer.destroy();}
});
