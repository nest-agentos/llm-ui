import {DictationControl} from './dictation';
import {ComposerAttachments} from './composer-attachments';
import {ComposerIndicators} from './composer-indicators';
import {PopupPanel} from './popup-panel';
import {observePopupDismiss} from './popup-dismiss';
import {SelectPicker} from './select-picker';
import {selectorControl} from './selector-control';
import {isCommandInput} from './commands';
import {CommandPicker} from './command-picker';
import {localPromptCommandSuggestions, parseLocalPromptCommand} from './local-prompt-commands';
import {InputPluginRegistry, type InputPluginContext} from './input-plugins';
import {ComposerSelectors} from './selectors';
import {ComposerArguments} from './composer-arguments';
import {ComposerTargets} from './composer-targets';
import {bindChatInput, ChatInputMentions, resizeMessageInput} from '@nestos/ui-common';
import { randomUUID } from './random';
import type { AttachmentRef, ChatOptions, JsonValue, ChatSubmission, ComposerDraft, ConversationSnapshot, DraftAttachment } from './contracts';
import { button, presentButton, element, errorText } from './dom';
import type { Translate } from './i18n';

interface Upload { readonly row: HTMLElement; readonly abort: AbortController; failed?: boolean }
type ComposerOptions = Omit<ChatOptions, 'source' | 'operations' | 'locale'> & {readonly locale?: string};
export class Composer {
    private readonly plugins = new InputPluginRegistry<InputPluginContext, ComposerDraft>();
    readonly element = element('form', 'llm-chat__composer');
    readonly textarea = element('textarea', 'llm-chat__input');
    readonly feedback = element('p', 'llm-chat__error');
    private readonly dictation: DictationControl;
    private readonly labels: Pick<ChatOptions, 'locale' | 'translate'>;
    readonly send: HTMLButtonElement;
    private attach!: HTMLButtonElement;
    private readonly filePicker = element('input');
    private pickerBinding?: ComposerOptions;
    private attachmentPopup?: PopupPanel;
    private readonly indicators: ComposerIndicators;
    private readonly actions = element('div', 'llm-chat__composer-actions');
    private readonly attachments = element('div', 'llm-chat__attachments');
    private readonly attachmentList: ComposerAttachments;
    private readonly selectors = element('div', 'llm-chat__selectors');
    readonly start = element('div', 'llm-chat__composer-start');
    private readonly trailing = element('div', 'llm-chat__selectors llm-chat__selectors--end');
    private pickers: SelectPicker[] = [];
    readonly menu = element('div', 'llm-chat__composer-menu');
    private readonly more = element('details', 'llm-chat__input-menu');
    private readonly advanced = element('div', 'llm-chat__selectors');
    private readonly candidates = element('div', 'llm-chat__candidates');
    private readonly validation = element('p', 'llm-chat__validation');
    private readonly resizeInput = () => {if (this.active && !this.closed) resizeMessageInput(this.textarea);};
    private observingResize = false;
    private stopMenuDismiss?: () => void;
    private readonly uploads = new Map<string, Upload>();
    private selection: ComposerSelectors;
    private readonly commands: CommandPicker;
    private readonly arguments: ComposerArguments;
    private readonly targets: ComposerTargets;
    private snapshot?: ConversationSnapshot;
    private selectorSignature?: string;
    private draft: ComposerDraft;
    private readonly mentionPicker = new ChatInputMentions(this.textarea, this.candidates,
        (start, end, text) => this.inputContext().replaceRange(start, end, text));
    private stopInput?: () => void;
    private imageEdit?: AbortController;
    private imageRefresh?: AbortController;
    private imageSignature?: string;
    private imageFailure = false;
    private releaseImages?: () => void;
    private closed = false;
    private active = true;
    constructor(private options: ComposerOptions, private readonly t: Translate,
        private readonly changed: (draft?: ComposerDraft) => void, private readonly submit: () => void) {
        this.dictation = new DictationControl({textarea: this.textarea, updateText: text => this.setText(text),
            locale: options.locale, translate: options.translate, presentButton: options.presentButton,
            onDiagnostic: event => this.options.onDictationDiagnostic?.(event)});
        this.dictation.button.hidden = options.showDictation === false;
        this.labels = {locale: options.locale === 'en' ? 'en' : 'zh-CN', translate: options.translate};
        this.indicators = new ComposerIndicators(t);
        this.attachmentList = new ComposerAttachments(this.attachments, t, options.presentButton);
        this.selection = new ComposerSelectors(options.initialDraft?.selection);
        this.draft = options.initialDraft ?? { revision: 0, textRevision: 0, text: '', attachments: [] };
        this.textarea.rows = 1; this.textarea.value = this.draft.text; this.textarea.setAttribute('aria-label', t('input'));
        this.commands = new CommandPicker(this.textarea, text => this.setText(text), t, localPromptCommandSuggestions(this.labels.locale, options.translate));
        this.arguments = new ComposerArguments(t, input => this.publish({...this.draft, input}));
        this.targets = new ComposerTargets(t, target => this.publish({...this.draft, target}), this.labels);
        this.send = element('button', undefined, t('send')); this.send.type = 'submit';
        presentButton(this.send, 'send', options.presentButton);
        this.layout();
        this.bind(); this.renderAttachments();
        this.stopMenuDismiss = observePopupDismiss([this.more], () => {this.more.open = false;});
        this.releaseImages = options.imageEditing?.subscribe?.(() => {this.imageSignature = undefined; this.refreshImages();});
    }
    private layout(): void {
        const summary = element('summary'), body = element('div', 'llm-chat__input-menu-body');
        summary.setAttribute('aria-label', this.t('more'));
        const moreButton = element('button', undefined, this.t('more')); moreButton.type = 'button';
        presentButton(moreButton, 'more', this.options.presentButton);
        moreButton.addEventListener('click', event => {event.preventDefault(); this.more.open = !this.more.open;});
        summary.append(moreButton); body.append(this.advanced, this.menu); this.more.append(summary, body);
        const choices = element('div', 'llm-chat__composer-choices');
        choices.append(this.start, this.selectors, this.targets.element, this.trailing, this.more);
        this.actions.append(this.indicators.element, choices, this.dictation.button, this.send);
        this.more.hidden = !this.options.mountComposerMenu; this.textarea.placeholder = this.t('inputPlaceholder');
        this.element.append(this.attachmentList.element, this.textarea, this.arguments.element, this.candidates, this.actions, this.validation, this.dictation.feedback, this.feedback);
    }
    initializePlugins(): void {
        this.plugins.replace(this.options.plugins ?? []); this.plugins.setContext(this.inputContext());
    }
    inputContext(): InputPluginContext {
        return {textarea: this.textarea, container: this.element, getText: () => this.draft.text,
            getDraftRevision: () => this.draft.revision, setText: text => this.setText(text),
            replaceRange: (start, end, text) => {this.setText(this.draft.text.slice(0, start) + text + this.draft.text.slice(end)); this.textarea.setSelectionRange(start + text.length, start + text.length);},
            insertAtCursor: text => {const start = this.textarea.selectionStart; this.setText(this.draft.text.slice(0, start) + text + this.draft.text.slice(this.textarea.selectionEnd)); this.textarea.setSelectionRange(start + text.length, start + text.length);},
            getCursorPosition: () => this.textarea.selectionStart, setCursorPosition: position => this.textarea.setSelectionRange(position, position),
            triggerSend: this.submit, focus: () => this.textarea.focus()};
    }
    beforeSend(): boolean {return this.plugins.beforeSend(this.draft.text);}
    afterSend(draft: ComposerDraft): void {this.plugins.afterSend(draft.text, draft);}
    private bind(): void {
        this.textarea.addEventListener('focus', () => {this.element.dataset.editorComposing = 'true'; this.plugins.focus();});
        this.textarea.addEventListener('blur', () => {delete this.element.dataset.editorComposing; this.plugins.blur();});
        this.stopInput = bindChatInput({form: this.element, input: this.textarea, enter: 'chat', onSubmit: this.submit,
            beforeKey: event => this.plugins.key(event) || this.commands.key(event),
            onInput: () => {
                this.setText(this.textarea.value);
                this.plugins.input(this.draft.text, this.textarea.selectionStart);
                if (this.options.searchResources) void this.mentionPicker.find(this.options.searchResources, this.options.onError);
            }});
        this.bindAttachments();
    }
    private bindAttachments(): void {
        const picker = this.filePicker; picker.type = 'file'; picker.multiple = true; picker.hidden = true;
        picker.addEventListener('change', () => {if (this.options === this.pickerBinding && this.active && !this.closed) void this.addFiles(Array.from(picker.files ?? [])); picker.value = '';});
        this.attach = presentButton(button(this.t('attach'), () => this.openAttachmentMenu()), 'attach', this.options.presentButton);
        this.attach.hidden = !this.options.upload; this.actions.prepend(this.attach); this.element.append(picker);
        this.textarea.addEventListener('paste', event => {
            const files = Array.from(event.clipboardData?.files ?? []);
            if (this.options.upload && files.length) { event.preventDefault(); void this.addFiles(files); }
        });
        this.element.addEventListener('dragover', event => {if (this.options.upload) event.preventDefault();});
        this.element.addEventListener('drop', event => {if (this.options.upload) {event.preventDefault(); void this.addFiles(Array.from(event.dataTransfer?.files ?? []));}});
    }
    private pickFiles(options: {accept?: string; capture?: 'user' | 'environment'} = {}): void {
        if (!this.options.upload || !this.active || this.closed) return;
        this.pickerBinding = this.options; this.filePicker.accept = options.accept ?? ''; this.filePicker.multiple = !options.capture;
        if (options.capture) this.filePicker.setAttribute('capture', options.capture); else this.filePicker.removeAttribute('capture');
        this.filePicker.click();
    }
    private openAttachmentMenu(): void {
        if (!this.options.upload || !this.active || this.closed) return;
        if (!this.options.attachmentMenu) {this.pickFiles(); return;}
        if (this.attachmentPopup?.isVisible) {this.attachmentPopup.hide(); return;}
        const binding = this.options, items = binding.attachmentMenu!({input: this.inputContext(), pickFiles: options => this.pickFiles(options)});
        this.attachmentPopup ??= new PopupPanel(this.attach, {...this.labels, minWidth: 220, animated: true});
        this.attachmentPopup.show([...items], {onSelect: item => {
            if (this.options !== binding || !this.active || this.closed) return;
            const action = items.find(action => action.id === item.id);
            if (action) void Promise.resolve().then(() => {
                if (this.options === binding && this.active && !this.closed) return action.run();
            }).catch(error => {if (this.options === binding && !this.closed) {this.feedback.textContent = errorText(error); this.options.onError?.(error);}});
        }});
    }
    getDraft(): ComposerDraft { return this.draft; }
    get pending(): boolean {return !!this.imageEdit || !!this.imageRefresh || this.uploads.size > 0;}
    replaceBinding(options: ChatOptions, draft?: ComposerDraft): void {
        this.dictation.reset();
        this.indicators.reset();
        this.plugins.destroy(); this.attachmentPopup?.destroy(); this.attachmentPopup = undefined; this.pickerBinding = undefined;
        this.mentionPicker.clear(); this.commands.reset();
        this.imageEdit?.abort(); this.imageRefresh?.abort(); this.releaseImages?.();
        this.imageEdit = undefined; this.imageRefresh = undefined; this.imageSignature = undefined; this.imageFailure = false;
        this.pickers.forEach(picker => picker.destroy()); this.pickers = []; this.targets.hide();
        this.options = options; this.snapshot = undefined; this.more.open = false; this.selectorSignature = undefined;
        this.attach.hidden = !options.upload;
        this.dictation.button.hidden = options.showDictation === false;
        this.setDictationAvailable(this.active);
        if (draft) {
            this.draft = structuredClone(draft); this.selection = new ComposerSelectors(draft.selection);
            this.selectorSignature = undefined; this.selectors.replaceChildren(); this.advanced.replaceChildren();
            if (this.textarea.value !== draft.text) this.textarea.value = draft.text;
        }
        this.releaseImages = options.imageEditing?.subscribe?.(() => {this.imageSignature = undefined; this.refreshImages();});
        this.feedback.textContent = ''; this.validation.textContent = ''; this.resizeInput(); this.renderAttachments();
    }
    getSelection(): Readonly<Record<string, string>> { return this.selection.snapshot(); }
    setArguments(json: string): void {this.arguments.set(json);}
    setContext(value: JsonValue): void {
        if (this.closed) return;
        this.publish({...this.draft, context: {revision: (this.draft.context?.revision ?? 0) + 1, value: structuredClone(value)}});
    }
    getSubmission(): ChatSubmission {
        const input = this.arguments.resolve(), target = this.targets.target;
        return {text: this.draft.text, attachments: this.draft.attachments.map(item => item.file), selection: this.getSelection(),
            ...(target ? {target} : {}),
            ...(input ? {input} : {}), ...(this.draft.context?.value != null ? {context: structuredClone(this.draft.context.value)} : {})};
    }
    get validInput(): boolean {
        const issue = this.inputIssue();
        if (this.validation.textContent !== (issue ?? '')) this.validation.textContent = issue ?? '';
        return issue === undefined;
    }
    private inputIssue(): string | undefined {
        if (this.commandDraft) return;
        const issue = this.targets.issue();
        if (issue) return issue;
        if (!this.arguments.valid) return '';
        if (!(this.targets.enabled ? this.targets.contract : this.snapshot?.inputContract) && !this.draft.text.trim() && !this.draft.attachments.length) return '';
        try {
            return this.options.validateInput?.(this.getSubmission())[0] || undefined;
        } catch (error) {return errorText(error);}
    }
    getCommand(text = this.draft.text) {return this.commands.resolve(text);}
    getLocalPromptCommand() {return this.commands.hasChosen(this.draft.text) ? undefined : parseLocalPromptCommand(this.draft.text);}
    get commandDraft(): boolean {return this.snapshot?.commands !== undefined && isCommandInput(this.draft.text);}
    setDictationAvailable(available: boolean): void {
        this.dictation.button.disabled = !available || !this.active || this.options.showDictation === false;
        if (this.dictation.button.disabled) this.dictation.reset();
    }
    setActive(active: boolean): void {
        this.active = active; this.setDictationAvailable(active);
        this.plugins.setActive(active); this.commands.setActive(active);
        if (active) {this.resizeInput(); this.refreshImages(); return;}
        this.attachmentPopup?.hide(); this.more.open = false; this.targets.hide(); this.pickers.forEach(picker => picker.hide());
        this.mentionPicker.clear(); this.imageEdit?.abort(); this.imageRefresh?.abort(); this.imageSignature = undefined;
    }
    get uploading(): boolean {return this.pending || this.imageFailure;}
    setText(text: string): void {
        if (this.closed || text === this.draft.text) return;
        this.publish({ ...this.draft, text, textRevision: this.draft.textRevision + 1 });
    }
    configureInput(input: {selection?: Readonly<Record<string, string>>; target?: ComposerDraft['target']}, expectedRevision: number): void {
        if (this.closed || this.draft.revision !== expectedRevision)
            throw Object.assign(new Error('Input choices changed before the host update'), {code: 'DRAFT_REVISION_CONFLICT'});
        const next = {...this.draft, ...structuredClone(input)};
        this.selection = new ComposerSelectors(next.selection); this.selectorSignature = undefined;
        this.publish(next);
    }
    accept(submitted: ComposerDraft): void {
        if (this.draft.scopeId !== submitted.scopeId) return;
        const clear = this.draft.textRevision === submitted.textRevision && this.draft.text === submitted.text;
        const attachments = this.remainingAttachments(submitted.attachments);
        const clearInput = !!submitted.input && JSON.stringify(this.draft.input) === JSON.stringify(submitted.input);
        const clearContext = !!submitted.context && submitted.context.value !== null && JSON.stringify(this.draft.context) === JSON.stringify(submitted.context);
        const removed = attachments !== this.draft.attachments;
        if (!clear && !clearInput && !clearContext && !removed) return;
        const text = clear ? '' : this.draft.text;
        this.publish({ ...this.draft, text, attachments, textRevision: this.draft.textRevision + (clear ? 1 : 0),
            ...(clearContext ? {context: {revision: this.draft.context!.revision + 1, value: null}} : {}),
            ...(clearInput ? {input: {...this.draft.input!, revision: this.draft.input!.revision + 1, json: '{}'}} : {}) });
        if (removed) this.renderAttachments();
    }
    private remainingAttachments(submitted: readonly DraftAttachment[]): readonly DraftAttachment[] {
        const current = this.draft.attachments;
        if (!submitted.length || !current.length) return current;
        const byId = new Map(submitted.map(item => [item.id, item]));
        const remaining = current.filter(item => {
            const old = byId.get(item.id);
            return !old || old.file.id !== item.file.id || (old.revision ?? 0) !== (item.revision ?? 0);
        });
        return remaining.length === current.length ? current : remaining;
    }
    private publish(draft: ComposerDraft): void {
        const textChanged = draft.text !== this.draft.text;
        this.draft = { ...draft, revision: this.draft.revision + 1 };
        if (textChanged) {
            if (this.textarea.value !== draft.text) this.textarea.value = draft.text;
            this.commands.refresh(); this.resizeInput();
        }
        this.changed(this.draft);
    }
    async insertLayout(parts: (string | File)[], signal: AbortSignal): Promise<void> {
        const original = this.draft, attachments = [...original.attachments], fragments: string[] = [];
        const start = this.textarea.selectionStart, end = this.textarea.selectionEnd;
        for (const part of parts) {
            signal.throwIfAborted();
            if (typeof part === 'string') {fragments.push(part); continue;}
            const ref = await this.prepareUpload(part, signal);
            if (!ref.id) throw new Error('OCR_ATTACHMENT_MISSING');
            attachments.push({id:randomUUID(), file:ref});
            fragments.push('[' + ref.name + ']');
        }
        signal.throwIfAborted();
        if (this.closed || !this.active || this.draft !== original) throw new Error(this.t('ocrAttachmentChanged'));
        const insert = fragments.join('\n\n');
        const text = original.text.slice(0,start) + insert + original.text.slice(end);
        this.publish({...original, text, textRevision:original.textRevision + 1, attachments});
        this.renderAttachments(); this.textarea.setSelectionRange(start + insert.length, start + insert.length);
    }
    async addFiles(files: readonly File[]): Promise<void> {
        if (this.closed || !this.options.upload || !files.length) return;
        const uploads = files.map(file => this.upload(randomUUID(), file));
        this.changed();
        await Promise.all(uploads);
    }
    private async upload(id: string, file: File, row = element('div')): Promise<void> {
        const entry: Upload = {row, abort: new AbortController()};
        this.uploads.set(id, entry);
        const label = element('span', undefined, `${file.name}: ${this.t('upload')}`);
        row.dataset.uploadId = id;
        row.replaceChildren(label, button(this.t('remove'), () => {
            if (this.uploads.get(id) !== entry) return;
            this.uploads.delete(id); row.remove(); entry.abort.abort(); this.changed();
        }));
        if (!row.parentNode) this.attachments.append(row);
        let ref: AttachmentRef;
        try {ref = await this.prepareUpload(file, entry.abort.signal);}
        catch (error) {
            if (this.closed || this.uploads.get(id) !== entry) return;
            entry.failed = true; label.textContent = `${file.name}: ${errorText(error)}`;
            row.append(button(this.t('retry'), () => {
                if (this.uploads.get(id) !== entry) return;
                void this.upload(id, file, row); this.changed();
            }));
            this.changed(); return;
        }
        if (this.closed || this.uploads.get(id) !== entry) return;
        this.uploads.delete(id); row.remove();
        const item = {id, file: ref}, attachments = [...this.draft.attachments, item];
        this.publish({...this.draft, attachments});
        if (!this.closed && this.draft.attachments === attachments) this.attachment(item);
    }
    private async prepareUpload(file: File, signal: AbortSignal) {
        const images = file.type.startsWith('image/') ? this.options.imageEditing : undefined;
        while (true) {
            signal.throwIfAborted(); const revision = images?.getRevision?.();
            try {
                const prepared = await images?.prepare?.(file, {signal}) ?? file;
                signal.throwIfAborted();
                const ref = await this.options.upload!(prepared, {signal});
                await images?.uploaded?.(prepared, ref, {signal}); signal.throwIfAborted();
                if (revision === images?.getRevision?.()) return ref;
            } catch (error) {signal.throwIfAborted(); if (revision === images?.getRevision?.()) throw error;}
        }
    }
    private renderAttachments(): void {
        this.attachments.replaceChildren(...Array.from(this.uploads.values(), entry => entry.row));
        for (const item of this.draft.attachments) this.attachment(item);
    }
    private attachment(item: DraftAttachment): void {
        const row = element('div', undefined, item.file.name); row.dataset.attachmentId = item.id;
        if (this.options.imageEditing && item.file.mimeType?.startsWith('image/')) row.append(button(this.t('edit'), () => {void this.editImages(item.id);}));
        row.append(button(this.t('remove'), () => this.removeAttachment({id: item.id, fileId: item.file.id, revision: item.revision ?? 0})));
        for (const action of this.options.attachmentActions?.(item) ?? []) {
            const control = button(action.label, () => {void Promise.resolve().then(() => action.run()).catch(error => {if (!this.closed) this.feedback.textContent = errorText(error);});});
            control.dataset.chatAction = action.id; control.disabled = !!action.disabled; row.append(control);
        }
        this.attachments.insertBefore(row, this.uploads.values().next().value?.row ?? null);
    }
    removeAttachment(target: {id: string; fileId: string; revision: number}): boolean {
        if (this.closed || !this.draft.attachments.some(item => item.id === target.id && item.file.id === target.fileId && (item.revision ?? 0) === target.revision)) return false;
        this.publish({...this.draft, attachments: this.draft.attachments.filter(item => item.id !== target.id)}); this.renderAttachments(); return true;
    }
    private async editImages(activeId: string): Promise<void> {
        if (this.closed || this.imageEdit || !this.options.imageEditing) return;
        const operation = this.imageEdit = new AbortController(); this.changed();
        const items = this.draft.attachments.filter(item => item.file.mimeType?.startsWith('image/'));
        try {
            const changes = await this.options.imageEditing.edit(items, activeId, {signal: operation.signal});
            if (this.closed || operation.signal.aborted || !changes?.length) return;
            this.replaceImages(changes);
        } catch (error) {if (!this.closed && !operation.signal.aborted) this.feedback.textContent = errorText(error);}
        finally {
            if (this.imageEdit === operation) {
                this.imageEdit = undefined;
                if (!this.closed) this.changed();
            }
        }
    }
    private replaceImages(changes: NonNullable<Awaited<ReturnType<NonNullable<ChatOptions['imageEditing']>['edit']>>>): void {
        if (!changes.length) return;
        const pending = new Map(changes.map(change => [change.id, change]));
        if (pending.size !== changes.length) throw new Error(this.t('commandUnavailable'));
        const attachments = this.draft.attachments.map(item => {
            const change = pending.get(item.id);
            if (!change) return item;
            if (item.file.id !== change.expectedFileId || (item.revision ?? 0) !== change.expectedRevision)
                throw new Error(this.t('commandUnavailable'));
            pending.delete(item.id);
            return {...item, file: change.file, revision: change.expectedRevision + 1};
        });
        if (pending.size) throw new Error(this.t('commandUnavailable'));
        this.imageSignature = JSON.stringify([this.options.imageEditing?.getRevision?.(), attachments.filter(item => item.file.mimeType?.startsWith('image/'))]);
        this.publish({...this.draft, attachments}); this.renderAttachments();
    }
    private refreshImages(): void {
        const port = this.options.imageEditing;
        if (this.closed || !this.active || this.imageEdit || !port?.refresh) return;
        const items = this.draft.attachments.filter(item => item.file.mimeType?.startsWith('image/'));
        if (!items.length) {this.imageRefresh?.abort(); this.imageRefresh = undefined; this.imageFailure = false; this.imageSignature = undefined; return;}
        let revision: string | undefined;
        try {revision = port.getRevision?.();} catch (error) {
            const failed = JSON.stringify(['invalid-policy', items, errorText(error)]);
            if (this.imageSignature !== failed) {this.imageSignature = failed; this.imageFailure = true;
                this.feedback.textContent = errorText(error); this.changed();}
            return;
        }
        const signature = JSON.stringify([revision, items]);
        if (signature === this.imageSignature) return;
        this.imageSignature = signature; this.imageRefresh?.abort(); this.imageFailure = false;
        const operation = this.imageRefresh = new AbortController(); this.changed();
        void port.refresh(items, {signal: operation.signal}).then(changes => {
            if (operation.signal.aborted || this.closed) return;
            if (revision !== port.getRevision?.()) {this.imageSignature = undefined; return;}
            if (changes) this.replaceImages(changes);
        }).catch(error => {
            if (!this.closed && !operation.signal.aborted) {this.imageFailure = true; this.feedback.textContent = errorText(error);
                this.feedback.append(button(this.t('retry'), () => {this.imageSignature = undefined; this.refreshImages();}));}
        }).finally(() => {
            if (this.imageRefresh !== operation) return;
            this.imageRefresh = undefined;
            if (!this.closed) this.changed();
        });
    }
    update(snapshot: ConversationSnapshot, canSend: boolean, localCommand = false): void {
        if (this.closed) return;
        if (!this.observingResize) {
            globalThis.addEventListener('resize', this.resizeInput); this.observingResize = true; this.resizeInput();
        }
        this.refreshImages(); this.updateControls(snapshot);
        const valid = localCommand || this.validInput;
        const disabled = !canSend || this.uploading || !valid;
        if (this.send.disabled !== disabled) this.send.disabled = disabled;
        this.attachmentList.update(this.draft.attachments.length + this.uploads.size, this.uploads.size > 0, this.imageFailure || this.failedUpload());
    }
    private updateControls(snapshot: ConversationSnapshot): void {
        const previous = this.snapshot;
        if (!previous || previous.composerIndicators !== snapshot.composerIndicators || previous.canRefreshComposerIndicators !== snapshot.canRefreshComposerIndicators)
            this.indicators.update(snapshot.composerIndicators, snapshot.canRefreshComposerIndicators ? this.options.actions.refreshComposerIndicators : undefined);
        this.snapshot = snapshot; this.commands.update(snapshot.commands);
        this.updateSend(snapshot);
        if (!this.selectorSignature || previous?.selectors !== snapshot.selectors) this.renderSelectors();
        this.targets.update(snapshot.callTargets, this.draft.target);
        this.arguments.update(this.targets.enabled ? this.targets.contract : snapshot.inputContract, this.draft.input, this.options.inputPresentation);
    }
    private failedUpload(): boolean {
        for (const upload of this.uploads.values()) if (upload.failed) return true;
        return false;
    }
    private updateSend(snapshot: ConversationSnapshot): void {
        const action = this.options.resolveSubmissionMode?.(this.draft, snapshot) ?? snapshot.submissionMode ?? 'send';
        const busy = snapshot.execution === 'running';
        const wasBusy = this.send.getAttribute('aria-busy') === 'true';
        if (this.send.dataset.chatAction === action && wasBusy === busy) return;
        this.send.textContent = this.t(action);
        presentButton(this.send, action, this.options.presentButton);
        if (!busy) {
            this.send.removeAttribute('aria-busy');
            return;
        }
        this.send.setAttribute('aria-busy', 'true');
        const label = `${this.t('generating')} · ${this.send.getAttribute('aria-label') ?? this.t(action)}`;
        this.send.title = label;
        this.send.setAttribute('aria-label', label);
    }
    private renderSelectors(): void {
        const selectors = this.snapshot?.selectors ?? [];
        this.selection.update(selectors);
        const signature = JSON.stringify([selectors, this.selection.snapshot()]);
        if (signature === this.selectorSignature) return;
        const focused = this.pickers.find(picker => picker.ownsFocus)?.trigger.dataset.selectorTrigger;
        this.pickers.forEach(picker => picker.destroy()); this.pickers = [];
        this.selectorSignature = signature; this.selectors.replaceChildren(); this.advanced.replaceChildren(); this.trailing.replaceChildren();
        this.more.hidden = !this.options.mountComposerMenu && !selectors.some(selector => selector.placement === 'more');
        const combined = new Set(selectors.flatMap(parent => selectors.some(child => child.id === parent.combineWith && child.variants?.selectorId === parent.id) ? [parent.combineWith] : []));
        for (const selector of selectors) {
            if (combined.has(selector.id)) continue;
            const label = selectorControl(selector, selectors, this.selection, () => {
                this.renderSelectors(); this.publish({...this.draft, selection: this.selection.snapshot()});
            });
            (selector.placement === 'more' ? this.advanced : selector.placement === 'end' ? this.trailing : this.selectors).append(label);
            if (selector.placement !== 'more') {
                const picker = new SelectPicker(label.querySelector('select')!, selector.label, this.labels);
                label.append(picker.trigger); this.pickers.push(picker);
            }
        }
        if (focused && this.active) this.pickers.find(picker => picker.trigger.dataset.selectorTrigger === focused)?.trigger.focus();
    }
    destroy(): void {
        this.dictation.destroy();
        this.attachmentList.destroy(); this.indicators.destroy(); this.stopMenuDismiss?.(); this.stopMenuDismiss = undefined;
        this.targets.destroy(); this.attachmentPopup?.destroy(); this.pickers.forEach(picker => picker.destroy()); this.pickers = [];
        globalThis.removeEventListener('resize', this.resizeInput); delete this.element.dataset.editorComposing;
        this.imageEdit?.abort();
        this.imageRefresh?.abort(); this.releaseImages?.();
        this.closed = true; this.commands.setActive(false); this.mentionPicker.clear(); this.stopInput?.();
        for (const upload of this.uploads.values()) upload.abort.abort();
        this.uploads.clear();
        try {this.plugins.destroy();} finally {this.commands.destroy();}
    }
}
