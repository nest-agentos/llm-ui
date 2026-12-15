import {mountTitleBar as mountSharedTitleBar} from '@nestos/ui-common';
import {ToolOutputGroups} from './tool-groups';
import {ChatOcr} from './ocr';
import {bindChatScrollRouting} from './chat-scroll-routing';

import {DisclosureController} from './disclosure';
import {isCommandInput} from './commands';
import { randomUUID } from './random';
import {ContentListView, DefaultPrintService} from '@nestos/mdxeditor';
import type { ActionName, ChatMessage, ChatOptions, ChatView, CommandSubmission, ConversationSnapshot, JsonValue,
    MessageTarget, MountedToolbar, OperationContext, OperationReceipt, OperationRecord, ChatBinding, ComposerDraft, BindingDiagnostic, ChatSubmission, SendPreparation } from './contracts';
import { Composer } from './composer';
import { DraftWriter } from './draft';
import { button, presentButton, disposeAll, element, errorText } from './dom';
import { InteractionCard } from './interactions';
import { translator } from './i18n';
import {changesLayout, needsUpdate, promptText, updateRow, type HistoryRow} from './chat-history';
import { MessageView } from './message';
import { FlowFeature } from './flow-feature';
import { ConversationSearch } from './search';
import {diagnoseOperation} from './diagnostics';
import {ExecutionStatus} from './execution-status';
import {registerOperation, settleOperation} from './operation-journal';
import {ChatOperations, responseIndex, submissionRecord, unresolved, visibleRecords} from './chat-operations';
import {ScrollController} from './scroll';
import {PromptNavigator} from './prompt-navigation';
import {ComposerHistory} from './composer-history';
import {SavedPrompts} from './saved-prompts';
import {observePopupDismiss} from './popup-dismiss';
import {assertBinding, BindingLifetime, BindingObservation, diagnoseBinding, replaceBindingOptions} from './binding';

interface BindingChange {
    operationId: string; started: number; stage: BindingDiagnostic['stage'];
    prepared?: BindingObservation; committed: boolean;
}

export class ChatController implements ChatView {
    private readonly root = element('section', 'llm-chat');
    private readonly header = element('header', 'llm-chat__header');
    private readonly headerExtra = element('div', 'llm-chat__header-extra');
    private defaultTitleBar?: ReturnType<typeof mountSharedTitleBar>;
    private readonly headerPrimary = element('div', 'llm-chat__header-primary');
    private readonly headerMenu = element('details', 'llm-chat__host-menu');
    private readonly headerMenuBody = element('div', 'llm-chat__header-menu-body');
    private readonly heading = element('h2', 'llm-chat__title');
    private readonly status = element('span', 'llm-chat__status');
    private readonly toolbar = element('div', 'llm-chat__toolbar');
    private readonly workspace = element('div', 'llm-chat__workspace');
    private readonly main = element('div', 'llm-chat__main');
    private readonly stage = element('div', 'llm-chat__stage');
    private readonly history = element('div', 'llm-chat__history');
    private readonly contentList = new ContentListView(this.history, {layout: 'host'});
    private readonly requests = element('div', 'llm-chat__interactions');
    private scroll!: ScrollController;
    private readonly navigation: PromptNavigator;
    private composerHistory?: ComposerHistory;
    private savedPrompts?: SavedPrompts;
    private readonly promptsButton: HTMLButtonElement;
    private readonly operationStatus = element('div', 'llm-chat__operations');
    private readonly earlierBar = element('div', 'llm-chat__earlier-bar');
    private readonly earlier: HTMLButtonElement;
    private readonly earlierErrorLabel = element('span', 'llm-chat__earlier-error');
    private readonly scrollBottom: HTMLButtonElement;
    private layoutWidthToggle!: HTMLButtonElement;
    private refresh!: HTMLButtonElement;
    private readonly cancel: HTMLButtonElement;
    private readonly composer: Composer;
    private writer: DraftWriter;
    private observation?: BindingObservation;
    private lifetime: BindingLifetime;
    private disclosure: DisclosureController;
    private replacing = false;
    private draftViews?: Set<string>;
    private readonly flow: FlowFeature;
    private readonly search: ConversationSearch;
    private readonly rows = new Map<string, HistoryRow>();
    private permissions?: string;
    private hasEarlier?: boolean;
    private readonly cards = new Map<string, InteractionCard>();
    private readonly disposers: (() => void | Promise<void>)[] = [];
    private readonly retiring = new Set<Promise<void>>();
    private readonly retirementErrors: unknown[] = [];
    private readonly reads = new Set<AbortController>();
    private confirming = new Set<string>();
    private readonly inFlight = new Map<string, string>();
    private readonly reconciling = new Set<string>();
    private readonly t;
    private readonly executionStatus: ExecutionStatus;
    private snapshot!: ConversationSnapshot;
    private binding?: { viewId: string; conversationId: string };
    private slot?: MountedToolbar;
    private headerSlot?: MountedToolbar;
    private composerSlot?: MountedSlot;
    private startSlot?: MountedSlot;
    private arrangeHeader = () => {};
    private ocr: ChatOcr;
    private toolGroups: ToolOutputGroups;
    private active = true;
    private closed = false;
    private reading = false;
    private earlierError = '';
    private registering?: string;
    private preparing?: symbol;
    private acceptedDrafts = new Map<string, 'restored' | 'consumed'>();
    private disposed?: Promise<void>;
    constructor(private readonly container: HTMLElement, private options: ChatOptions) {
        this.lifetime = new BindingLifetime(options);
        this.disclosure = new DisclosureController(this.history, options.disclosure);
        this.t = translator(options.locale, options.translate);
        this.toolGroups = new ToolOutputGroups(this.history, this.t, this.disclosure, this.options.locale);
        this.executionStatus = new ExecutionStatus(this.status, this.t);
        this.writer = new DraftWriter(options.saveDraft, error => this.report(error));
        this.flow = new FlowFeature(this.t('flow'), options.flow, error => this.report(error));
        this.search = new ConversationSearch(this.root, this.history, this.t, id => {this.scroll.pauseAutoScroll(); this.rows.get(id)?.view.reveal();});
        this.ocr = new ChatOcr(this, options, (parts, signal) => this.composer.insertLayout(parts, signal));
        this.composer = new Composer(this.composerOptions(options), this.t, draft => {
            if (draft) {
                this.writer.changed(draft);
                try { this.options.onDraftChange?.(draft); } catch (error) { this.report(error); }
            }
            if (this.snapshot && !this.closed) this.updateAvailability();
        }, () => {const binding = this.options; void this.submit().catch(error => {
            if (this.options === binding || (error as {viewId?: string})?.viewId === this.snapshot?.viewId) this.report(error);
        });});
        this.earlier = button(this.t('earlier'), () => { void this.loadEarlier(); });
        this.earlier.className = 'llm-chat__earlier';
        this.earlierBar.dataset.historyAnchor = 'start'; this.earlierBar.dataset.searchExclude = ''; this.earlierBar.hidden = true;
        this.earlierBar.append(this.earlier, this.earlierErrorLabel);
        this.scrollBottom = presentButton(button(this.t('scrollToBottom'), () => {
            this.scrollBottom.hidden = true; this.scroll.forceScrollToBottom();
        }), 'scrollBottom', options.presentButton);
        this.scrollBottom.classList.add('llm-chat__scroll-bottom'); this.scrollBottom.hidden = true;
        this.cancel = button(this.t('cancel'), () => { void this.cancelExecution().catch(error => this.report(error)); });
        this.promptsButton = presentButton(element('button', 'llm-prompt-nav-trigger', this.t('prompts')), 'prompts', options.presentButton);
        this.promptsButton.type = 'button';
        this.layout();
        this.navigation = this.mountNavigation();
        this.disposers.push(() => this.navigation.destroy());
        this.disposers.push(() => this.composerHistory?.destroy(), () => this.savedPrompts?.destroy());
        presentButton(this.cancel, 'cancel', options.presentButton);
        presentButton(this.search.button, 'search', options.presentButton);
    }
    private historyPanel(): ComposerHistory {
        return this.composerHistory ??= new ComposerHistory(this.root, this.options.locale ?? 'en', () => this.snapshot.messages,
            text => {this.composer.setText(text); this.composer.inputContext().focus();}, id => {
                this.scroll.pauseAutoScroll(); const row = this.rows.get(id)?.view; row?.reveal(); row?.element.scrollIntoView({block: 'center'});
            }, () => this.loadEarlier(), () => this.snapshot.hasEarlier && !!this.options.actions.loadEarlier, () => this.earlierError);
    }
    private savedPanel(): SavedPrompts {
        return this.savedPrompts ??= new SavedPrompts(this.root, this.options.locale ?? 'en', () => this.options.savedPrompts,
            text => {this.composer.setText(text); this.composer.inputContext().focus();});
    }
    private composerOptions(options: ChatOptions): ChatOptions {
        return {...options, attachmentActions: item => [...(this.ocr?.actions(item) ?? []), ...(options.attachmentActions?.(item) ?? [])]};
    }
    private mountNavigation(): PromptNavigator {
        return new PromptNavigator({root: this.root, history: this.history, trigger: this.promptsButton,
            panelParent: this.workspace, isDocked: () => this.root.clientWidth >= 1280,
            locale: this.options.locale, translate: this.options.translate, presentButton: this.options.presentButton,
            earlier: () => {void this.loadEarlier();}, refresh: () => {void this.loadPromptHistory();},
            getRows: () => [...this.rows].map(([id, row]) => ({id, element: row.view.element})),
            reveal: id => {this.scroll.pauseAutoScroll(); this.rows.get(id)?.view.reveal(); return this.rows.get(id)?.view.element ?? null;}});
    }
    private observe(options: ChatOptions): BindingObservation {
        return new BindingObservation(options, () => {if (this.options === options) this.changed();},
            () => {if (this.options === options) this.operationChanged();});
    }
    get inputBusy(): boolean {return this.replacing || this.composer.pending;}
    hasPendingInput(): boolean {
        const draft = this.getDraft();
        return !!(this.inputBusy || draft.text || draft.attachments.length || draft.input || draft.context?.value != null);
    }
    async replaceBinding(binding: ChatBinding, replacement: {readonly draft?: ComposerDraft} = {}): Promise<void> {
        const change: BindingChange = {operationId: randomUUID(), started: Date.now(), stage: 'flush', committed: false};
        const lifetime = new BindingLifetime(binding);
        try {this.assertReplaceable(change);} catch (error) {await this.abandonBinding(lifetime, change); throw error;}
        this.replacing = true; this.composer.setDictationAvailable(false); this.composer.send.disabled = true; this.cancel.disabled = true; this.earlier.disabled = true;
        try {
            const draft = replacement.draft && structuredClone(replacement.draft);
            const {options, snapshot, observation} = await this.prepareBinding(binding, draft, change);
            change.stage = 'commit'; change.committed = true;
            this.commitBinding(options, snapshot, observation, lifetime, draft, change.operationId, change.started);
            this.replacing = false; this.changed();
            diagnoseBinding(this.options.onBindingDiagnostic, change.operationId, change.stage, change.started);
        } catch (error) {
            const failure = this.bindingFailure(error, change);
            if (!change.committed) await this.abandonBinding(lifetime, change);
            throw failure;
        }
        finally {
            this.replacing = false;
            if (!this.closed) this.composer.setDictationAvailable(true);
            if (!change.committed && !this.closed) {try {this.changed();} catch {this.composer.send.disabled = true;}}
        }
    }
    private async abandonBinding(lifetime: BindingLifetime, change: BindingChange): Promise<void> {
        try {await lifetime.release();}
        catch (error) {
            this.retirementErrors.push(error);
            diagnoseBinding(this.options.onBindingDiagnostic, change.operationId, 'cleanup', change.started, error);
        }
    }
    private assertReplaceable(change: BindingChange): void {
        this.ocr.assertRecoverable();
        if (!this.closed && !this.inputBusy) return;
        const error = Object.assign(new Error(this.closed ? 'Chat view is closed' : 'Chat input is busy'),
            {code: this.closed ? 'VIEW_CLOSED' : 'VIEW_BUSY', bindingCommitted: false});
        diagnoseBinding(this.options.onBindingDiagnostic, change.operationId, change.stage, change.started, error); throw error;
    }
    private async prepareBinding(binding: ChatBinding, draft: ComposerDraft | undefined, change: BindingChange) {
        await this.flushBindingDraft(); diagnoseBinding(this.options.onBindingDiagnostic, change.operationId, change.stage, change.started);
        if (this.closed || this.composer.pending) throw Object.assign(new Error('Chat input changed while preparing its binding'), {code: this.closed ? 'VIEW_CLOSED' : 'VIEW_BUSY'});
        change.stage = 'subscribe'; assertBinding(binding);
        const options = replaceBindingOptions(this.options, binding), observation = this.observe(options); change.prepared = observation;
        const snapshot = options.source.getSnapshot();
        if (snapshot.conversationId !== this.snapshot.conversationId && !draft)
            throw Object.assign(new Error('Another conversation requires an explicit draft'), {code: 'DRAFT_REQUIRED'});
        diagnoseBinding(this.options.onBindingDiagnostic, change.operationId, change.stage, change.started);
        return {options, snapshot, observation};
    }
    private bindingFailure(error: unknown, change: BindingChange): Error {
        if (!change.committed) {
            try {change.prepared?.destroy();} catch (cleanup) {diagnoseBinding(this.options.onBindingDiagnostic, change.operationId, 'cleanup', change.started, cleanup);}
        }
        diagnoseBinding(this.options.onBindingDiagnostic, change.operationId, change.stage, change.started, error);
        return Object.assign(new Error(errorText(error), {cause: error}),
            {code: (error as {code?: string})?.code ?? 'BINDING_CHANGE_FAILED', bindingCommitted: change.committed});
    }
    private async flushBindingDraft(): Promise<void> {
        let captured: ComposerDraft;
        do {captured = this.composer.getDraft(); await this.writer.flush();}
        while (!this.closed && this.composer.getDraft() !== captured);
    }
    private commitBinding(options: ChatOptions, snapshot: ConversationSnapshot, observation: BindingObservation,
        lifetime: BindingLifetime, draft: ComposerDraft | undefined, operationId: string, started: number): void {
        const old = this.observation, header = this.headerSlot, toolbar = this.slot, composer = this.composerSlot, startSlot = this.startSlot, previousLifetime = this.lifetime, disclosure = this.disclosure;
        this.toolGroups.destroy();
        this.disclosure = new DisclosureController(this.history, options.disclosure ?? {initialStates: draft ? {} : disclosure.getStates()});
        this.toolGroups = new ToolOutputGroups(this.history, this.t, this.disclosure, this.options.locale);
        composer?.element.remove(); startSlot?.element.remove();
        this.headerSlot = undefined; this.slot = undefined; this.composerSlot = undefined; this.startSlot = undefined;
        this.writer.stop(); this.options = options; this.observation = observation; this.lifetime = lifetime;
        this.activateBinding(previousLifetime, false);
        this.writer = new DraftWriter(options.saveDraft, error => {if (this.options === options) this.report(error);});
        this.binding = {viewId: snapshot.viewId, conversationId: snapshot.conversationId}; this.snapshot = snapshot;
        if (draft) {this.draftViews = new Set([snapshot.viewId]); this.preparing = undefined;} else this.draftViews?.add(snapshot.viewId);
        this.confirming = new Set(); this.inFlight.clear(); this.registering = undefined;
        for (const abort of this.reads) abort.abort(); this.reads.clear(); this.reading = false; this.earlierError = '';
        this.contentList.configureSelection(); this.contentList.sync([]); this.navigation.update([]);
        this.navigation.close(false); this.composerHistory?.close(); this.savedPrompts?.close(); this.search.setActive(false);
        const rows = [...this.rows.values()]; for (const row of rows) row.view.element.remove(); this.rows.clear();
        for (const card of this.cards.values()) card.destroy(); this.cards.clear();
        this.retireBinding([() => old?.destroy(), () => header?.destroy(), () => toolbar?.destroy(), () => composer?.destroy(), () => startSlot?.destroy(),
            ...rows.map(row => () => row.view.destroy()), () => disclosure.destroy(), () => previousLifetime.release()], operationId, started);
        this.ocr.destroy(); this.ocr = new ChatOcr(this, options, (parts, signal) => this.composer.insertLayout(parts, signal)); this.ocr.setActive(this.active);
        this.composer.replaceBinding(this.composerOptions(options), draft); this.writer.changed(this.composer.getDraft()); observation.activate();
        this.restoreAcceptedDrafts(); this.composer.initializePlugins();
        this.headerSlot = options.mountHeader?.(this.header, this.headerContext());
        this.slot = options.mountToolbar?.(this.toolbar, {snapshot, view: this});
        this.startSlot = mountChatSlot(this.composer.start, options.mountComposerStart, {snapshot, view: this});
        this.composerSlot = mountChatSlot(this.composer.menu, options.mountComposerMenu, {snapshot, view: this});
        this.arrangeHeader(); this.activateBinding(lifetime, this.active);
        this.configureSelection(); this.search.setActive(this.active); if (draft) {this.scrollBottom.hidden = true; this.scroll.forceScrollToBottom();}
    }
    private retireBinding(steps: (() => void | Promise<void>)[], operationId: string, started: number): void {
        const task = disposeAll(steps);
        this.retire(task);
        void task.then(() => diagnoseBinding(this.options.onBindingDiagnostic, operationId, 'cleanup', started),
            error => diagnoseBinding(this.options.onBindingDiagnostic, operationId, 'cleanup', started, error));
    }
    private activateBinding(lifetime: BindingLifetime, active: boolean): void {
        try {lifetime.setActive(active);}
        catch (error) {
            this.retirementErrors.push(error);
            diagnoseBinding(this.options.onBindingDiagnostic, randomUUID(), 'commit', Date.now(), error);
        }
    }
    initialize(): void {
        this.configureSelection();
        if (this.options.features?.flow && !this.options.flow) throw new Error('Flow options are required to enable the Flow feature');
        void this.flow.setEnabled(this.options.features?.flow ?? false);
        assertBinding(this.options);
        this.scroll = new ScrollController(this.history, {
            onUserScrolledUp: () => {this.scrollBottom.hidden = false;},
            onUserScrolledDown: () => {this.scrollBottom.hidden = true;},
        });
        this.disposers.push(bindChatScrollRouting(this.root, this.history, () => this.active && !this.closed, () => this.scroll.pauseAutoScroll()));
        this.disposers.push(() => this.scroll.destroy());
        this.observation = this.observe(this.options); this.observation.activate();
        this.restoreAcceptedDrafts(); this.composer.initializePlugins();
        this.changed();
        this.headerSlot = this.options.mountHeader?.(this.header, this.headerContext());
        this.slot = this.options.mountToolbar?.(this.toolbar, { snapshot: this.snapshot, view: this });
        this.startSlot = mountChatSlot(this.composer.start, this.options.mountComposerStart, {snapshot: this.snapshot, view: this});
        this.composerSlot = mountChatSlot(this.composer.menu, this.options.mountComposerMenu, {snapshot: this.snapshot, view: this});
        this.arrangeHeader(); this.activateBinding(this.lifetime, this.active);
    }
    private headerContext() {
        return {snapshot: this.snapshot, view: this, headerMenu: this.headerMenuBody,
            header: {title: this.heading, status: this.status, extra: this.headerExtra,
                primary: this.headerPrimary, menu: this.headerMenu, menuBody: this.headerMenuBody}};
    }
    private iconButton(action: 'refresh' | 'prompts' | 'print', run: () => void): HTMLButtonElement {
        return presentButton(button(this.t(action), run), action, this.options.presentButton);
    }
    private layout(): void {
        const refresh = this.refresh = this.iconButton('refresh', () => {
            this.headerMenu.open = false;
            const binding = this.options; void binding.source.refresh?.().catch(error => {if (binding === this.options) this.report(error);});
        }); refresh.hidden = !this.options.source.refresh;
        const collapse = presentButton(button(this.t('toggleAll'), () => {if (this.active) this.setAllCollapsed(this.disclosure.shouldCollapse());}), 'collapse', this.options.presentButton);
        const summary = element('summary'), more = presentButton(button(this.t('more'), () => {this.headerMenu.open = !this.headerMenu.open;}), 'more', this.options.presentButton);
        more.addEventListener('click', event => event.preventDefault()); summary.append(more);
        this.headerMenu.dataset.chatMenu = ''; this.headerMenu.append(summary, this.headerMenuBody);
        this.disposers.push(observePopupDismiss([this.headerMenu], () => {this.headerMenu.open = false;}));
        this.layoutWidthToggle = presentButton(button(this.t('wideLayout'), () => this.toggleLayoutWidth()), 'layoutWidth', this.options.presentButton);
        this.layoutWidthToggle.setAttribute('aria-pressed', 'false');
        this.headerMenuBody.append(refresh, this.search.button, collapse, this.layoutWidthToggle, this.flow.button, this.iconButton('print', () => {void this.print().catch(error => this.report(error));}));
        this.header.append(this.heading, this.status, this.headerExtra, this.headerPrimary, this.headerMenu);
        const media = globalThis.matchMedia?.('(max-width: 768px)');
        const arrange = this.arrangeHeader = () => {
            for (const control of this.header.querySelectorAll('[data-chat-overflow]')) (media?.matches ? this.headerMenuBody : this.headerExtra).append(control);
            (media?.matches ? this.headerMenuBody : this.headerPrimary).append(this.promptsButton);
        };
        arrange(); media?.addEventListener?.('change', arrange); this.disposers.push(() => media?.removeEventListener?.('change', arrange));
        summary.classList.add('ui-nav-button');
        this.defaultTitleBar = mountSharedTitleBar(this.header, {title: this.heading,
            actions: [this.status, this.headerExtra, this.headerPrimary], menu: this.headerMenu, menuBody: this.headerMenuBody});
        this.composer.element.querySelector('.llm-chat__composer-actions')!.append(this.cancel);
        this.history.setAttribute('role', 'log');
        this.history.append(this.earlierBar);
        this.stage.append(this.search.element, this.history, this.scrollBottom);
        this.main.append(this.stage, this.requests, this.operationStatus, this.composer.element);
        this.workspace.append(this.main, this.flow.pane);
        this.root.append(this.header, this.toolbar, this.workspace);
        this.container.append(this.root);
    }
    private toggleLayoutWidth(): void {
        const wide = this.root.dataset.layoutWidth !== 'wide';
        if (wide) this.root.dataset.layoutWidth = 'wide'; else delete this.root.dataset.layoutWidth;
        const label = this.t(wide ? 'standardLayout' : 'wideLayout');
        this.layoutWidthToggle.setAttribute('aria-pressed', String(wide));
        this.layoutWidthToggle.title = label; this.layoutWidthToggle.setAttribute('aria-label', label);
        if (!this.layoutWidthToggle.dataset.chatIcon) this.layoutWidthToggle.textContent = label;
    }

    private changed(): void {
        if (this.closed) return;
        const snapshot = this.options.source.getSnapshot();
        if (!this.binding) this.binding = { viewId: snapshot.viewId, conversationId: snapshot.conversationId };
        if (snapshot.viewId !== this.binding.viewId || snapshot.conversationId !== this.binding.conversationId) return;
        if (this.snapshot && snapshot.revision < this.snapshot.revision) return;
        this.snapshot = snapshot;
        this.operationChanged();
    }
    private confirmMessages(operations: ChatOperations): void {
        const confirming = this.confirming, binding = this.options;
        for (const [record, receipt] of operations.confirmations()) {
            const id = receipt.operationId;
            if (confirming.has(id)) continue;
            confirming.add(id);
            void settleOperation(binding, receipt, record.kind)
                .catch(error => {if (binding === this.options) this.report(error);}).finally(() => confirming.delete(id));
        }
    }
    private records(): readonly OperationRecord[] {
        const scopeId = this.composer.getDraft().scopeId;
        const submitting = new Set(this.inFlight.values());
        return this.options.operations.getSnapshot().filter(record => record.conversationId === this.snapshot.conversationId
            && (!this.draftViews || this.draftViews.has(record.context.viewId) || !!scopeId && record.draft?.scopeId === scopeId))
            .map(record => record.status === 'submitting' && !submitting.has(record.context.operationId)
                ? {...record, status: 'unknown'} : record);
    }
    private operationChanged(): void {
        if (this.closed || !this.snapshot) return;
        const snapshot = this.snapshot, operations = new ChatOperations(snapshot, this.records());
        this.confirmMessages(operations);
        this.consumeDrafts(operations.records);
        if (!this.closed && this.active && !this.replacing && this.snapshot === snapshot) this.render(operations);
    }
    private consumeDrafts(records: readonly OperationRecord[]): void {
        for (const record of records) {
            if (record.status !== 'accepted' || !record.draft || (record.kind !== 'send' && record.kind !== 'command')) continue;
            const id = record.context.operationId, previous = this.acceptedDrafts.get(id);
            if (previous === 'consumed') continue;
            this.acceptedDrafts.set(id, 'consumed');
            this.composer.accept(record.draft);
            if (!previous) {
                try {this.composer.afterSend(record.draft);} catch (error) {this.report(error);}
            }
        }
    }
    private restoreAcceptedDrafts(): void {
        this.acceptedDrafts.clear();
        for (const record of this.options.operations.getSnapshot()) {
            if (record.status === 'accepted' && record.draft) this.acceptedDrafts.set(record.context.operationId, 'restored');
        }
    }
    private render(operations: ChatOperations): void {
        if (this.heading.textContent !== this.snapshot.title || this.heading.title !== this.snapshot.title) {
            this.heading.textContent = this.snapshot.title;
            this.defaultTitleBar?.update({title: this.snapshot.title});
        }
        this.executionStatus.update(this.snapshot, this.active);
        const visible = visibleRecords(operations.records);
        this.renderHistory(operations.messages(visible, this.t));
        this.renderInteractions(operations.records);
        this.renderOperations(visible); this.updateAvailability(operations.records);
        try { this.startSlot?.update?.({snapshot: this.snapshot, view: this}); this.composerSlot?.update?.({snapshot: this.snapshot, view: this}); this.headerSlot?.update?.(this.headerContext()); this.slot?.update?.({ snapshot: this.snapshot, view: this }); } catch (error) { this.options.onError?.(error); }
    }
    private updateAvailability(records = this.records()): void {
        const localCommand = !!this.composer.getLocalPromptCommand();
        const ready = !this.replacing && !this.preparing && !this.registering;
        this.composer.update(this.snapshot, ready && (localCommand || this.canSubmit(records)), localCommand);
        const cancelHidden = !this.can('cancel') || !this.snapshot.executionRef;
        const cancelDisabled = records.some(record => record.kind === 'cancel'
            && record.input === this.snapshot.executionRef && unresolved(record));
        updateButton(this.cancel, cancelHidden, cancelDisabled);
        this.updateEarlierControl();
        if (this.refresh.hidden !== !this.options.source.refresh) this.refresh.hidden = !this.options.source.refresh;
    }
    private updateEarlierControl(): void {
        const hidden = !this.snapshot.hasEarlier || !this.options.actions.loadEarlier;
        updateButton(this.earlier, hidden, this.reading || this.replacing);
        if (this.earlierBar.hidden !== hidden) this.earlierBar.hidden = hidden;
        const label = this.t(this.reading ? 'promptLoading' : 'earlier');
        if (this.earlier.textContent !== label) this.earlier.textContent = label;
        this.earlier.setAttribute('aria-busy', String(this.reading));
        const error = hidden ? '' : this.earlierError;
        if (this.earlierErrorLabel.textContent !== error) this.earlierErrorLabel.textContent = error;
    }
    private canSubmit(records: readonly OperationRecord[]): boolean {
        if (this.snapshot.commands !== undefined && isCommandInput(this.composer.getDraft().text)) return this.can('command');
        return this.can('send') && !records.some(record => submissionRecord(record) && unresolved(record));
    }
    private renderHistory(messages: readonly ChatMessage[]): void {
        const reordered = messages.length !== this.rows.size || messages.some((m, i) => this.rows.get(m.id)?.index !== i);
        if (reordered) this.removeMissingRows(messages);
        let layout = reordered, outline = reordered, changed = reordered;
        const permissions = this.snapshot.allowed.join(',');
        messages.forEach((message, index) => {
            const previous = this.rows.get(message.id);
            if (previous && !needsUpdate(previous.message, message)) {
                previous.index = index;
                this.refreshActions(previous, message, permissions);
                return;
            }
            const view = previous?.view ?? this.createMessageView(message.id);
            const row = updateRow(view, index, message, this.snapshot, this.t, this.options.locale);
            this.rows.set(message.id, row);
            if (previous && previous.message.parts.some((part, i) => part.id !== message.parts[i]?.id)) this.search.refresh(message.id);
            changed = true;
            layout ||= !previous || changesLayout(previous.group, row.group);
            outline ||= message.role === 'user' || previous?.message.role === 'user';
        });
        this.permissions = permissions;
        if (layout) this.toolGroups.sync(messages.map(message => this.rows.get(message.id)!.group), this.snapshot.conversationId);
        if (outline) this.syncOutline(messages);
        if (layout) this.search.refresh();
        if (changed) this.follow();
        if (outline || this.hasEarlier !== this.snapshot.hasEarlier) this.composerHistory?.update();
        this.hasEarlier = this.snapshot.hasEarlier;
        this.updateEarlierNavigation();
    }
    private removeMissingRows(messages: readonly ChatMessage[]): void {
        const ids = new Set(messages.map(message => message.id));
        for (const [id, row] of this.rows) if (!ids.has(id)) {
            row.view.element.remove(); this.retire(row.view.destroy()); this.rows.delete(id);
        }
    }
    private syncOutline(messages: readonly ChatMessage[]): void {
        this.contentList.sync(messages.map(({id}) => {
            const row = this.rows.get(id)!;
            return {id, view: row.view.content, outlineName: row.outlineName};
        }));
        this.navigation.update(this.contentList.getOutline().map(item => ({id: item.id, name: item.label,
            text: promptText(this.rows.get(item.id)!.message)})));
    }
    private refreshActions(row: HistoryRow, message: ChatMessage, permissions: string): void {
        if (this.options.messageActions || permissions !== this.permissions || message.allowed !== row.message.allowed) {
            row.view.renderActions(message, this.snapshot);
            row.message = message;
        }
    }
    private createMessageView(id: string): MessageView {
        return new MessageView(this.options, this.t, {
            edit: (target, text) => this.edit(target, text), retry: target => this.retry(target),
        }, () => {this.follow(); this.search.refresh(id);}, this.disclosure);
    }
    private renderInteractions(records: readonly OperationRecord[]): void {
        if (!this.cards.size && !this.snapshot.interactions.length) return;
        const responses = responseIndex(records), keys = new Set<string>();
        let cursor = this.requests.firstElementChild;
        for (const request of this.snapshot.interactions) {
            const key = `${request.id}:${request.revision}:${request.state}`; keys.add(key);
            let card = this.cards.get(key);
            if (!card) {
                const binding = this.options;
                card = new InteractionCard(request, this.t, response => {
                    if (this.options !== binding) return Promise.reject(new Error('Interaction binding expired'));
                    return this.perform('respond', { id: request.id, revision: request.revision, response } as unknown as JsonValue,
                        context => binding.actions.respond!({ id: request.id, revision: request.revision, response }, context));
                });
                this.cards.set(key, card);
            }
            const operation = responses.get(request.id + ':' + request.revision);
            card.setPending(!this.can('respond') || !!request.responding || !!operation, operation ? this.t(operation.status === 'submitting' ? 'pending' : operation.status) : undefined);
            if (cursor !== card.element) this.requests.insertBefore(card.element, cursor);
            cursor = card.element.nextElementSibling;
        }
        for (const [key, card] of this.cards) if (!keys.has(key)) { card.destroy(); this.cards.delete(key); }
    }
    private can(kind: ActionName): boolean { return !!this.options.actions[kind] && this.snapshot.allowed.includes(kind); }
    private renderOperations(records = visibleRecords(this.records())): void {
        let index = 0;
        if (this.registering && !records.some(record => record.context.operationId === this.registering))
            this.operationRow(index++, this.registering, this.t('pending'));
        for (const record of records) {
            if (record.status === 'accepted') continue;
            const text = this.t(record.status === 'submitting' ? 'pending' : record.status) + ' ' + (record.message ?? '');
            this.operationRow(index++, record.context.operationId, text, !!this.options.actions.reconcile && unresolved(record));
        }
        while (this.operationStatus.childElementCount > index) this.operationStatus.lastElementChild!.remove();
    }
    private operationRow(index: number, id: string, text: string, reconcile?: boolean): void {
        let row = this.operationStatus.children.item(index) as HTMLElement | null;
        if (!row || row.dataset.operationId !== id || row.hasAttribute('role') !== (reconcile === undefined)) {
            const next = element('p'); next.append(document.createTextNode(text));
            next.dataset.operationId = id;
            if (reconcile === undefined) next.setAttribute('role', 'status');
            if (row) row.replaceWith(next); else this.operationStatus.append(next);
            row = next;
        }
        if (row.firstChild!.textContent !== text) row.firstChild!.textContent = text;
        let control = row.firstElementChild as HTMLButtonElement | null;
        if (!reconcile) {control?.remove(); return;}
        if (!control) {
            control = button(this.t('reconcile'), () => {void this.reconcile(id).catch(error => this.report(error));});
            row.append(control);
        }
        const disabled = this.reconciling.has(id);
        if (control.disabled !== disabled) control.disabled = disabled;
    }
    async submit(options?: {asMessage?: boolean}): Promise<void> {
        if (this.closed || !this.active || this.replacing || this.preparing || this.registering || this.composer.uploading) return;
        const localCommand = this.composer.getLocalPromptCommand();
        if (!options?.asMessage && localCommand) {await this.localCommand(localCommand); return;}
        if (this.composer.commandDraft && !options?.asMessage && this.composer.getCommand()?.command.dispatch !== 'send') {if (this.can('command') && this.composer.beforeSend()) await this.submitCommand(); return;}
        if (!this.can('send')) return;
        if (this.records().some(record => submissionRecord(record) && unresolved(record))) return;
        if (!this.composer.beforeSend() || !this.composer.validInput) return;
        const draft = this.composer.getDraft();
        const input = this.composer.getSubmission();
        if (this.options.actions.prepareSend) {await this.prepareAndSend(input, draft, options?.asMessage); return;}
        const actions = this.options.actions;
        await this.perform('send', input as unknown as JsonValue, context => actions.send!(input, context), draft);
    }
    private async localCommand(command: NonNullable<ReturnType<Composer['getLocalPromptCommand']>>): Promise<void> {
        if (command.name === 'history') {this.savedPrompts?.close(); this.historyPanel().show(); return;}
        this.composerHistory?.close();
        if (!command.arguments) {await this.savedPanel().open(); return;}
        const original = this.composer.getDraft(), saved = await this.savedPanel().save(command.arguments);
        const current = this.composer.getDraft();
        if (saved && current.scopeId === original.scopeId && current.textRevision === original.textRevision && current.text === original.text) this.composer.setText('');
    }
    private async prepareAndSend(input: ChatSubmission, draft: ComposerDraft, asMessage = false): Promise<void> {
        const token = Symbol('send preparation'); this.preparing = token; this.updateAvailability();
        const conversationId = this.snapshot.conversationId, viewId = this.snapshot.viewId;
        let prepared: SendPreparation | null = null;
        try {
            prepared = await this.prepareSubmission(input, draft, token);
            if (!prepared) return;
            this.preparing = undefined;
            if (this.records().some(record => submissionRecord(record) && unresolved(record))) return;
            if (!asMessage && this.snapshot.commands !== undefined && isCommandInput(input.text) && this.composer.getCommand(input.text)?.command.dispatch !== 'send') {
                await this.submitCommand(draft, prepared, input.selection); return;
            }
            const actions = this.options.actions;
            await this.perform('send', input as unknown as JsonValue, context => actions.send!(input, context), draft, prepared);
        } catch (error) {
            const current = this.snapshot.conversationId === conversationId && this.composer.getDraft().scopeId === draft.scopeId;
            throw Object.assign(new Error(errorText(error), {cause: error}), {code: (error as {code?: string})?.code,
                viewId: prepared?.viewId ?? (current ? this.snapshot.viewId : viewId)});
        } finally {if (this.preparing === token) this.preparing = undefined; if (!this.closed) this.updateAvailability();}
    }
    private async prepareSubmission(input: ChatSubmission, draft: ComposerDraft, token: symbol): Promise<SendPreparation | null> {
        const options = this.options, conversationId = this.snapshot.conversationId, operationId = randomUUID(), started = Date.now();
        try {
            const prepared = await options.actions.prepareSend!(input, draft);
            if (this.closed || this.preparing !== token || this.snapshot.conversationId !== conversationId || this.composer.getDraft().scopeId !== draft.scopeId
                || prepared && (prepared.viewId !== this.snapshot.viewId || !prepared.operationId))
                throw Object.assign(new Error('Submission preparation binding expired'), {code: 'STALE_VIEW'});
            diagnoseOperation(options.onDiagnostic, {operationId: prepared?.operationId ?? operationId, kind: 'send', stage: 'prepare', result: 'success'}, started);
            return prepared ? {...prepared, submittedAt: started} : null;
        } catch (error) {
            diagnoseOperation(options.onDiagnostic, {operationId, kind: 'send', stage: 'prepare', result: 'failed'}, started, (error as {code?: unknown})?.code ?? 'SEND_PREPARATION_FAILED');
            throw error;
        }
    }
    private async submitCommand(draft = this.composer.getDraft(), prepared?: SendPreparation, selection = this.composer.getSelection()): Promise<void> {
        if (!this.can('command')) return;
        const resolved = this.composer.getCommand(draft.text);
        if (!resolved) throw new Error(this.t('commandUnavailable'));
        if (resolved.command.kind === 'prompt' && this.records().some(record => submissionRecord(record) && unresolved(record)))
            throw new Error('Operation is awaiting reconciliation');
        if (draft.attachments.length) throw new Error('Command attachments require host support');
        const input: CommandSubmission = {target: {id: resolved.command.id, expectedRevision: resolved.command.revision},
            ...(resolved.command.execution ? {execution: resolved.command.execution} : {}),
            text: draft.text, arguments: resolved.arguments, kind: resolved.command.kind, selection};
        const actions = this.options.actions;
        await this.perform('command', input as unknown as JsonValue, context => actions.command!(input, context), {...draft, input: undefined, context: undefined}, prepared);
    }
    private async perform(kind: ActionName, input: JsonValue, action: (context: OperationContext) => Promise<OperationReceipt>,
        draft?: import('./contracts').ComposerDraft, prepared?: SendPreparation): Promise<void> {
        const blocked = this.dispatchBlock(kind);
        if (blocked) {
            const operationId = prepared?.operationId ?? randomUUID();
            diagnoseOperation(this.options.onDiagnostic, {operationId, kind, stage: 'dispatch.gate', result: 'failed'},
                prepared?.submittedAt ?? Date.now(), blocked);
            throw Object.assign(new Error('Operation is unavailable'), {code: blocked, operationId});
        }
        const key = operationKey(kind, input);
        if (this.pendingTransport(key)) return;
        if (this.records().some(record => (unresolved(record) && !(queryOperation(kind, input) && record.status === 'unknown')
            || kind === 'respond' && record.status === 'accepted') && operationKey(record.kind, record.input) === key))
            throw new Error('Operation is awaiting reconciliation or an updated request');
        if (prepared && prepared.viewId !== this.snapshot.viewId) throw Object.assign(new Error('Prepared view changed before dispatch'), {code: 'STALE_VIEW'});
        const context = prepared ? {viewId: prepared.viewId, operationId: prepared.operationId} : {viewId: this.snapshot.viewId, operationId: randomUUID()};
        this.inFlight.set(key, context.operationId);
        try { await this.dispatch(context, kind, input, action, draft, prepared?.submittedAt); }
        finally {
            if (this.inFlight.get(key) === context.operationId) {
                this.inFlight.delete(key);
                if (!this.closed && this.options.operations.getSnapshot().some(record =>
                    record.context.operationId === context.operationId && record.status === 'submitting') && this.active && !this.replacing)
                    this.render(new ChatOperations(this.snapshot, this.records()));
            }
        }
    }
    private dispatchBlock(kind: ActionName): string | undefined {
        if (this.closed) return 'VIEW_CLOSED';
        if (!this.active) return 'VIEW_INACTIVE';
        if (this.replacing) return 'VIEW_REBINDING';
        if (!this.options.actions[kind]) return 'CHAT_ACTION_MISSING';
        if (!this.snapshot.allowed.includes(kind)) return 'CHAT_ACTION_NOT_ALLOWED';
    }
    private pendingTransport(key: string): boolean {
        const running = this.inFlight.get(key);
        if (!running) return false;
        const prior = this.records().find(record => record.context.operationId === running);
        return !prior || !(submissionRecord(prior) || queryOperation(prior.kind, prior.input)) || prior.status !== 'accepted';
    }
    private async register(record: OperationRecord, options: ChatOptions): Promise<boolean> {
        if (record.kind === 'send' || record.kind === 'command') this.registering = record.context.operationId;
        if (!this.closed) {this.renderOperations(); this.updateAvailability();}
        const registration = registerOperation(options, {...record, submittedAt: record.submittedAt ?? Date.now()});
        try {return await this.operationDeadline(registration, record, 'register');}
        catch (error) {
            if ((error as {code?: string})?.code === 'OPERATION_TIMEOUT') {
                void registration.then(saved => {
                    if (saved) return settleOperation(options, {status: 'rejected',
                        operationId: record.context.operationId, code: 'REGISTRATION_TIMEOUT', message: this.t('registrationTimeout')}, record.kind);
                }).catch(error => {if (options === this.options) this.report(error);});
            }
            throw error;
        }
        finally {
            if (this.registering === record.context.operationId) this.registering = undefined;
            if (!this.closed) {this.renderOperations(); this.updateAvailability();}
        }
    }
    private async dispatch(context: OperationContext, kind: ActionName, input: JsonValue, action: (context: OperationContext) => Promise<OperationReceipt>,
        draft?: import('./contracts').ComposerDraft, submittedAt?: number): Promise<void> {
        const options = this.options;
        if (!await this.register({ context, conversationId: this.snapshot.conversationId, kind, input, draft, submittedAt, status: 'submitting' }, options)) return;
        if (this.closed || this.options !== options) {
            await settleOperation(options, {status: 'rejected', operationId: context.operationId, code: 'STALE_VIEW', message: 'View changed before dispatch'}, kind);
            throw Object.assign(new Error('View changed before dispatch'), {code: 'STALE_VIEW'});
        }
        const started = Date.now();
        let receipt: OperationReceipt, code: string | undefined;
        try { receipt = await this.operationDeadline(action(context), {context, kind}, 'dispatch'); }
        catch (error) {
            code = (error as {code?: string})?.code === 'OPERATION_TIMEOUT' ? 'OPERATION_TIMEOUT' : 'OPERATION_TRANSPORT_ERROR';
            receipt = { status: 'unknown', operationId: context.operationId, message: errorText(error) };
        }
        if (receipt.operationId !== context.operationId) {
            code = 'RECEIPT_IDENTITY_MISMATCH'; receipt = { status: 'unknown', operationId: context.operationId, message: 'Mismatched receipt identity' };
        }
        await this.operationDeadline(settleOperation(options, receipt, kind), {context, kind}, 'receipt');
        diagnoseOperation(options.onDiagnostic, {operationId: context.operationId, kind, stage: 'dispatch', result: receipt.status}, started,
            receipt.status === 'rejected' ? receipt.code : code ?? (receipt.status === 'unknown' ? 'OUTCOME_UNCONFIRMED' : undefined));
        const settled = options.operations.getSnapshot().find(record => record.context.operationId === context.operationId)!;
        if (settled.status !== 'accepted') throw new Error(settled.message ?? this.t('unknown'));
    }
    async reconcile(operationId: string): Promise<void> {
        const options = this.options;
        const record = this.records().find(item => item.context.operationId === operationId);
        if (!record || !options.actions.reconcile || !unresolved(record) || this.reconciling.has(operationId)) return;
        const started = Date.now();
        this.reconciling.add(operationId); this.renderOperations();
        try {
            const receipt = await this.operationDeadline(options.actions.reconcile(operationId), record, 'reconcile');
            if (receipt.operationId !== operationId) throw new Error('Mismatched reconciliation identity');
            await this.operationDeadline(settleOperation(options, receipt, record.kind), record, 'receipt');
            diagnoseOperation(options.onDiagnostic, {operationId, kind: record.kind, stage: 'reconcile', result: receipt.status}, started,
                receipt.status === 'rejected' ? receipt.code : undefined);
        } finally {
            this.reconciling.delete(operationId);
            if (!this.closed) this.renderOperations();
        }
    }
    private operationDeadline<T>(work: Promise<T>, record: Pick<OperationRecord, 'context' | 'kind'>,
        stage: import('./contracts').OperationDiagnostic['stage']): Promise<T> {
        const started = Date.now(), report = this.options.onDiagnostic;
        let timer: ReturnType<typeof setTimeout>;
        const deadline = new Promise<never>((_, reject) => {
            timer = setTimeout(() => {
                diagnoseOperation(report, {operationId: record.context.operationId, kind: record.kind, stage, result: 'failed'}, started, 'OPERATION_TIMEOUT');
                reject(Object.assign(new Error(this.t('operationTimeout')), {code: 'OPERATION_TIMEOUT'}));
            }, 40_000);
        });
        return Promise.race([work, deadline]).finally(() => clearTimeout(timer));
    }
    private async cancelExecution(): Promise<void> {
        const target = this.snapshot.executionRef;
        if (!target || this.cancel.disabled) return;
        const actions = this.options.actions;
        await this.perform('cancel', target, context => actions.cancel!(target, context));
    }
    private edit(target: MessageTarget, text: string): Promise<void> {
        const actions = this.options.actions;
        return this.perform('edit', { ...target, text }, context => actions.edit!(target, text, context));
    }
    private retry(target: MessageTarget): Promise<void> {
        const actions = this.options.actions;
        return this.perform('retry', { ...target }, context => actions.retry!(target, context));
    }
    private async loadEarlier(): Promise<void> {
        if (this.reading || this.closed || this.replacing || !this.options.actions.loadEarlier) return;
        const binding = this.options;
        const abort = new AbortController(); this.reads.add(abort); this.reading = true; this.earlierError = '';
        this.updateAvailability(); this.updateEarlierNavigation();
        const height = this.history.scrollHeight, top = this.history.scrollTop; this.scroll.pauseAutoScroll();
        try { await binding.actions.loadEarlier!({ signal: abort.signal }); }
        catch (error) { if (!abort.signal.aborted && !this.closed && this.options === binding) {this.earlierError = errorText(error); this.report(error);} }
        finally {
            const owned = this.reads.delete(abort);
            if (owned && !this.closed && this.options === binding) {
                this.reading = false;
                this.history.scrollTop = top + this.history.scrollHeight - height;
                this.updateAvailability(); this.updateEarlierNavigation();
            }
        }
    }
    private async loadPromptHistory(): Promise<void> {
        const binding = this.options, limit = Math.min(10, Math.max(0, Math.floor(binding.promptHistoryPages ?? 0)));
        for (let page = 0; page < limit; page++) {
            if (this.closed || !this.active || this.options !== binding || this.reading || !this.snapshot.hasEarlier
                || this.snapshot.messages.some(message => message.role === 'user')) return;
            await this.loadEarlier(); if (this.earlierError) return;
        }
    }
    private updateEarlierNavigation(): void {this.navigation.setEarlier(this.snapshot.hasEarlier && !!this.options.actions.loadEarlier, this.reading, this.earlierError);}
    private follow(): void { if (!this.closed && this.active) this.scroll.scrollToBottom(); }
    private report(error: unknown): void {
        if (!this.closed) this.composer.feedback.textContent = errorText(error);
        this.options.onError?.(error);
    }
    private retire(task: Promise<void>): void {
        this.retiring.add(task);
        void task.then(() => this.retiring.delete(task), error => {this.retiring.delete(task); this.retirementErrors.push(error);});
    }
    private async finishRetirement(): Promise<void> {
        await Promise.allSettled([...this.retiring]);
        if (this.retirementErrors.length) throw new AggregateError(this.retirementErrors, 'Retired view cleanup failed');
    }
    async print(): Promise<void> {
        const service = new DefaultPrintService();
        const binding = this.options;
        try {
            if (binding.actions.loadHistoryForPrint) {
                binding.actions.loadHistoryForPrint();
                await Promise.all([...this.rows.values()].map(row => row.view.whenRendered()));
                if (this.closed || this.options !== binding || !this.active) return;
            }
            const html = Array.from(this.history.children)
                .filter(node => !(node instanceof HTMLElement && node.dataset.historyAnchor))
                .map(node => node.outerHTML).join('');
            await service.printFromHtml(html, { title: this.snapshot.title, locale: this.options.locale });
        }
        finally { service.destroy(); }
    }
    private configureSelection(): void {
        this.contentList.configureSelection(this.options.onContentSelection ? {label: this.t('selectionAI'),
            run: this.options.onContentSelection, onError: error => this.report(error)} : undefined);
        this.contentList.setActive(this.active);
    }
    setActive(active: boolean): void {
        if (this.closed || this.active === active) return;
        this.active = active;
        if (!active) {
            if (this.snapshot) this.executionStatus.update(this.snapshot, false);
            for (const read of this.reads) read.abort();
            this.reads.clear(); this.reading = false;
            this.headerMenu.open = false; this.navigation.close(false);
            this.composerHistory?.close(); this.savedPrompts?.close();
        }
        this.ocr.setActive(active);
        this.composer.setActive(active);
        if (this.replacing) this.composer.setDictationAvailable(false);
        this.flow.setActive(active); this.search.setActive(active);
        if (active) this.changed();
        this.contentList.setActive(active);
        for (const row of this.rows.values()) row.view.setActive(active);
        this.scroll.setActive(active);
        this.activateBinding(this.lifetime, active);
    }
    setFlowEnabled(enabled: boolean): Promise<void> { return this.flow.setEnabled(enabled); }
    retryMessage(target: MessageTarget): Promise<void> {return this.retry(target);}
    revealMessage(id: string): boolean {
        const row = this.rows.get(id); if (!row || this.closed) return false;
        this.scroll.pauseAutoScroll(); row.view.reveal();
        row.view.element.scrollIntoView?.({block: 'nearest'}); row.view.element.tabIndex = -1; row.view.element.focus({preventScroll: true}); return true;
    }
    scrollHistory(position: 'start' | 'end'): void {
        if (this.closed) return;
        if (position === 'end') {this.scrollBottom.hidden = true; this.scroll.forceScrollToBottom();} else {this.scroll.pauseAutoScroll(); this.history.scrollTop = 0;}
    }
    openPrompts(): void {if (!this.closed && this.active) this.promptsButton.click();}
    setAllCollapsed(collapsed: boolean): void {if (!this.closed) this.disclosure.setAllCollapsed(collapsed);}
    captureRecovery(): import('./contracts').ChatRecoverySnapshot {
        this.ocr.assertRecoverable();
        if (this.closed || this.replacing || this.preparing || this.registering || this.composer.pending)
            throw Object.assign(new Error('Finish the pending input operation before recovery'), {code: 'RECOVERY_BUSY'});
        const textarea = this.composer.textarea;
        this.composer.setText(textarea.value);
        return {version: 1, conversationId: this.snapshot.conversationId, draft: structuredClone(this.composer.getDraft()),
            selectionStart: textarea.selectionStart, selectionEnd: textarea.selectionEnd,
            selectionDirection: textarea.selectionDirection, focused: document.activeElement === textarea};
    }
    restoreRecovery(recovery: import('./contracts').ChatRecoverySnapshot): void {
        if (recovery.version !== 1 || recovery.conversationId !== this.snapshot.conversationId)
            throw Object.assign(new Error('Recovery belongs to another conversation'), {code: 'RECOVERY_IDENTITY_MISMATCH'});
        this.captureRecovery();
        this.composer.replaceBinding(this.composerOptions(this.options), recovery.draft); this.restoreAcceptedDrafts(); this.composer.initializePlugins();
        this.writer.changed(this.composer.getDraft()); this.changed();
        this.composer.textarea.setSelectionRange(recovery.selectionStart, recovery.selectionEnd, recovery.selectionDirection);
        if (recovery.focused) this.focus();
    }
    disclosureState(): {affectedCount: number; allCollapsed: boolean} {
        return {affectedCount: this.disclosure.entries().length, allCollapsed: !this.disclosure.shouldCollapse()};
    }
    collapseCurrent(): void {
        if (this.closed) return;
        const location = this.disclosure.findUnfoldedByViewport('current');
        if (location?.kind !== 'item') return;
        const entry = this.disclosure.entries().find(item => item.id === location.id);
        if (entry) this.disclosure.toggle(entry, true);
    }
    focus(): void { if (!this.closed && this.active) this.composer.textarea.focus(); }
    getDraft() { return this.composer.getDraft(); }
    setText(text: string): void { this.composer.setText(text); }
    removeAttachment(target: Parameters<ChatView['removeAttachment']>[0]): boolean {return this.composer.removeAttachment(target);}
    inputContext() {return this.composer.inputContext();}
    configureInput(input: Parameters<ChatView['configureInput']>[0], expectedRevision: number): void {
        this.composer.configureInput(input, expectedRevision);
    }
    setArguments(json: string): void {this.composer.setArguments(json);}
    setContext(value: JsonValue): void {this.composer.setContext(value);}
    addFiles(files: readonly File[]): Promise<void> { return this.composer.addFiles(files); }
    flushDraft(): Promise<void> { return this.writer.flush(); }
    destroy(): Promise<void> {
        if (this.disposed) return this.disposed;
        this.closed = true;
        this.contentList.destroy();
        this.executionStatus.destroy();
        return this.disposed = Promise.resolve().then(() => this.disposeView());
    }
    private disposeView(): Promise<void> {
        this.writer.stop();
        this.activateBinding(this.lifetime, false);
        for (const abort of this.reads) abort.abort();
        const steps = [() => this.toolGroups.destroy(), () => this.ocr.destroy(), () => this.composer.destroy(), () => this.observation?.destroy(), ...this.disposers, () => this.writer.flush(), () => this.finishRetirement(), () => this.slot?.destroy(), () => this.headerSlot?.destroy(), () => this.defaultTitleBar?.destroy(), () => this.composerSlot?.destroy(), () => this.startSlot?.destroy(), () => this.flow.destroy(),
            () => this.search.destroy(),
            ...[...this.rows.values()].map(row => () => row.view.destroy()),
            ...[...this.cards.values()].map(card => () => card.destroy()), () => this.disclosure.destroy(), () => this.lifetime.release(), () => this.root.remove()];
        return disposeAll(steps);
    }
}
function updateButton(control: HTMLButtonElement, hidden: boolean, disabled: boolean): void {
    if (control.hidden !== hidden) control.hidden = hidden;
    if (control.disabled !== disabled) control.disabled = disabled;
}
function operationKey(kind: OperationRecord['kind'], input: JsonValue): string {
    if (kind === 'command' && input && typeof input === 'object' && 'target' in input) {
        const target = input.target;
        if (target && typeof target === 'object' && 'id' in target && typeof target.id === 'string') return `${queryOperation(kind, input) ? 'query' : 'command'}:${target.id}`;
    }
    if (typeof input === 'object' && input !== null && !Array.isArray(input)) {
        if ((kind === 'edit' || kind === 'retry') && 'messageId' in input) return `message:${input.messageId}`;
        if (kind === 'respond' && 'id' in input && 'revision' in input) return `respond:${input.id}:${input.revision}`;
    }
    return `${kind}:${JSON.stringify(input)}`;
}
function queryOperation(kind: OperationRecord['kind'], input: JsonValue): boolean {
    return kind === 'command' && !!input && typeof input === 'object' && !Array.isArray(input)
        && 'execution' in input && input.execution === 'query' && 'kind' in input && input.kind === 'action';
}

type MountedSlot = MountedToolbar & {element: HTMLElement};
function mountChatSlot(container: HTMLElement, mount: ChatOptions['mountComposerMenu'],
    context: import('./contracts').ToolbarContext): MountedSlot | undefined {
    if (!mount) return;
    const root = element('div', 'llm-chat__slot'); container.append(root);
    try {
        const slot = mount(root, context);
        return {element: root, update: next => slot.update?.(next), destroy: () => disposeAll([() => root.remove(), () => slot.destroy()])};
    } catch (error) {root.remove(); throw error;}
}
