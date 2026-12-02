import {Composer} from './composer';
import type {ChatOptions, ComposerDraft, ConversationSnapshot} from './contracts';
import {element, errorText} from './dom';
import {translator} from './i18n';

export interface ComposerInputOptions {
    locale?: string;
    placeholder?: string;
    presentButton?: ChatOptions['presentButton'];
    onSubmit(text: string): Promise<void>;
    onDraftChange?(text: string): void;
}

export interface ComposerInputHandle {
    readonly element: HTMLElement;
    readonly textarea: HTMLTextAreaElement;
    setTarget(options: {placeholder?: string; draft?: string; disabled?: boolean; error?: string}): void;
    focus(): void;
    destroy(): void;
}

const EMPTY_SNAPSHOT: ConversationSnapshot = {
    viewId: 'monitor-composer',
    conversationId: 'monitor-composer',
    revision: 0,
    title: '',
    messages: [],
    interactions: [],
    loading: false,
    execution: 'idle',
    connection: 'online',
    hasEarlier: false,
    allowed: ['send'],
};

/** Lightweight standalone wrapper around the shared Composer for host-embedded quick input. */
export function createComposerInput(container: HTMLElement, options: ComposerInputOptions): ComposerInputHandle {
    const root = element('div', 'llm-chat llm-chat--embedded');
    const t = translator(options.locale);
    let disabled = false;
    let sending = false;
    let closed = false;
    let targetToken = 0;

    const chatOptions = {
        locale: options.locale,
        presentButton: options.presentButton,
        actions: {send: async () => ({status: 'accepted' as const, operationId: ''})},
    } as unknown as ChatOptions;

    const sync = () => {
        if (closed) return;
        composer.update(EMPTY_SNAPSHOT, !disabled && !sending);
    };

    const submit = async () => {
        if (closed || disabled || sending) return;
        const draft = composer.getDraft();
        const text = draft.text.trim();
        if (!text) return;
        const captured = targetToken;
        sending = true;
        composer.feedback.textContent = '';
        sync();
        try {
            await options.onSubmit(text);
            if (!closed && captured === targetToken) {
                composer.accept(draft);
                options.onDraftChange?.(composer.getDraft().text);
            }
        } catch (error) {
            if (!closed && captured === targetToken) composer.feedback.textContent = errorText(error);
        } finally {
            sending = false;
            sync();
        }
    };

    const composer = new Composer(chatOptions, t, (draft: ComposerDraft) => {
        if (!closed) {
            options.onDraftChange?.(draft.text);
            sync();
        }
    }, () => {void submit();});

    if (options.placeholder) composer.textarea.placeholder = options.placeholder;
    root.append(composer.element);
    container.append(root);
    sync();

    return {
        element: root,
        textarea: composer.textarea,
        setTarget(next) {
            if (closed) return;
            ++targetToken;
            sending = false;
            disabled = !!next.disabled;
            composer.feedback.textContent = next.error ?? '';
            if (next.placeholder !== undefined) composer.textarea.placeholder = next.placeholder;
            composer.setText(next.draft ?? '');
            sync();
        },
        focus() {
            if (!closed) composer.textarea.focus();
        },
        destroy() {
            if (closed) return;
            closed = true;
            composer.destroy();
            root.remove();
        },
    };
}
