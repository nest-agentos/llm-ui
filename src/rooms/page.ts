import {randomUUID} from '../random';
import type {ResourceCandidate} from '../contracts';
import type {RoomPresentation} from './host';
import type {RoomAction, RoomMessage, RoomReferencePreview, RoomSettings, RoomView} from './models';
import {Blackboard} from './blackboard';
import {RoomBranchBar} from './branches';
import {button, element, errorText} from './controls';
import {RoomChat} from './chat';
import {RoomRoster} from './roster';
import {newSettings, settingsForm} from './settings';

export interface RoomViewOptions {
    presentation: RoomPresentation;
    roomId?: string;
    targets(): Promise<import('./models').RoomTarget[]>;
    read(operationId: string, roomId?: string, branchId?: string): Promise<RoomView>;
    observeUpdates?(listener:()=>void):()=>void;
    change(action: RoomAction, operationId: string, roomId: string): Promise<RoomView>;
    mentions(query: string): Promise<readonly ResourceCandidate[]>;
    preview(text: string): Promise<RoomReferencePreview>;
    open(id: string): Promise<void>;
    openNative(profileId: string, sessionId: string): Promise<void>;
    changed(room: RoomView): void;
}

export class RoomPage {
    private readonly root = element('section');
    private readonly alerts = element('p');
    private readonly body = element('div');
    private readonly settings = element('div');
    private readonly status = element('div');
    private chat?: RoomChat;
    private chatMount?: Promise<void>;
    private grid?: HTMLElement;
    private aside?: HTMLElement;
    private asideOpen = true;
    private readonly branches: RoomBranchBar;
    private readonly roster: RoomRoster;
    private readonly blackboard: Blackboard;
    private readonly configure: HTMLButtonElement;
    private readonly archive: HTMLButtonElement;
    private readonly asideToggle: HTMLButtonElement;
    private newRoomId = randomUUID();
    private pendingSave?: {key: string; operationId: string; revision: number; settings: RoomSettings};
    private saving = false;
    private state?: RoomView;
    private timer?: ReturnType<typeof setTimeout>;
    private observing?: MutationObserver;
    private stopUpdates?:()=>void;
    private disposed = false;
    private visible = true;
    private pending = 0;
    private reading = false;
    private dirty = false;
    private editing = false;
    constructor(private readonly options: RoomViewOptions) {
        const t = options.presentation.translate;
        this.branches = new RoomBranchBar(options.presentation, {
            onCreate: inheritArtifacts => this.apply({kind: 'branch.create', revision: this.state?.revision ?? 0, inheritArtifacts}),
            onSwitch: branchId => this.apply({kind: 'branch.switch', revision: this.state?.revision ?? 0, branchId}),
            onRename: (branchId, name) => this.apply({kind: 'branch.rename', revision: this.state?.revision ?? 0, branchId, name}),
            onDelete: branchId => this.apply({kind: 'branch.delete', revision: this.state?.revision ?? 0, branchId}),
            onCompare: branchId => this.readBranch(branchId),
        });
        this.roster = new RoomRoster(options.presentation, alias => this.chat?.mention(alias),
            alias => {void this.apply({kind: 'continue', speaker: alias});});
        this.blackboard = new Blackboard(options.presentation, (revision, name, content, operationId) =>
            this.apply({kind: 'artifact', revision, name, content}, operationId), error => this.error(error));
        this.configure = button(t('room.settings'), () => {void this.edit();});
        this.archive = button(t('room.archive'), () => {
            if (this.state) void this.apply({kind: this.state.archivedAt ? 'unarchive' : 'archive'});
        });
        this.asideToggle = button(t('room.toggleAside'), () => {
            this.asideOpen = !this.asideOpen;
            this.syncAside();
        });
        this.asideToggle.className = 'room__aside-toggle';
        this.root.className = 'room';
        this.root.dataset.editorComposing = '';
        this.body.className = 'room__body';
        this.alerts.className = 'room__error'; this.alerts.setAttribute('role', 'alert');
        this.root.append(this.alerts, this.settings, this.body);
    }
    async mount(panel: HTMLElement): Promise<void> {
        panel.replaceChildren(this.root);
        this.stopUpdates?.();
        this.stopUpdates=this.options.observeUpdates?.(()=>this.invalidate());
        await this.activate();
        await this.chatMount;
        if (this.disposed || !this.options.roomId) return;
        this.observing = new MutationObserver(this.observe);
        this.observing.observe(panel, {attributes: true, attributeFilter: ['hidden']});
        document.addEventListener('visibilitychange', this.observe);
        this.observe();
    }
    private observe = (): void => {
        clearTimeout(this.timer);
        const visible = this.visible && !this.disposed && !document.hidden && !this.root.closest('[hidden]');
        this.chat?.setVisible(visible);
        if (!visible || !this.state || !['running', 'stopping'].includes(this.state.reason)) return;
        this.timer = setTimeout(this.tick, 3000);
    };
    private tick = async (): Promise<void> => {
        if (!this.visible || this.disposed || document.hidden || this.root.closest('[hidden]')) return;
        if (this.state && ['running', 'stopping'].includes(this.state.reason)) {
            try {await this.refreshRoom();} catch (error) {this.error(error);}
        }
        if (this.state && ['running', 'stopping'].includes(this.state.reason)) this.observe();
    };
    async activate(): Promise<void> {
        try {
            if (this.options.roomId) await this.refreshRoom();
            else if (!this.editing) await this.edit();
        } catch (error) {
            if (this.state) this.error(error);
            else this.showReadRetry(error);
        }
    }
    private async edit(): Promise<void> {
        if (this.editing || this.disposed) return;
        this.editing = true;
        try {
            const targets = await this.options.targets();
            if (this.disposed) return;
            this.alerts.replaceChildren();
            const baseline = this.state;
            const isNew = !this.options.roomId;
            this.body.hidden = true;
            this.syncMode();
            this.settings.replaceChildren(settingsForm(
                this.options.presentation,
                baseline?.settings ?? newSettings(),
                targets,
                settings => this.saveSettings(settings, baseline?.revision ?? 0),
                isNew ? undefined : () => this.closeSettings(),
                isNew,
            ));
            this.settings.querySelector('input')?.focus();
        } catch (error) {this.editing = false; this.body.hidden = false; this.syncMode(); this.showReadRetry(error, () => this.edit());}
    }
    private async saveSettings(settings: RoomSettings, revision: number): Promise<void> {
        const key = JSON.stringify({revision, settings});
        if (this.pendingSave && this.pendingSave.key !== key) {
            this.showSaveRecovery();
            return;
        }
        const request = this.pendingSave ??= {key, operationId: randomUUID(), revision, settings};
        await this.submitSettings(request);
    }
    private async submitSettings(request: NonNullable<RoomPage['pendingSave']>): Promise<void> {
        if (this.saving || this.pendingSave !== request) return;
        this.saving = true;
        const roomId = this.options.roomId ?? this.newRoomId;
        try {
            const room = await this.options.change({kind: 'save', revision: request.revision, settings: request.settings},
                request.operationId, roomId);
            await this.settingsSaved(room);
        } catch (error) {
            const failure = error as {outcome?: string; code?: string};
            if (failure?.outcome === 'unknown') this.showSaveRecovery();
            else {this.pendingSave = undefined; this.error(error);}
        } finally {this.saving = false;}
    }
    private async settingsSaved(room: RoomView): Promise<void> {
        this.pendingSave = undefined;
        if (this.disposed) return;
        this.alerts.replaceChildren();
        if (this.options.roomId) {
            this.closeSettings(); this.render(room); return;
        }
        this.options.changed(room);
        const open = button(this.options.presentation.translate('room.openCreated'), () => {void reveal();});
        const reveal = async () => {
            open.disabled = true;
            try {await this.options.open(room.id);}
            catch (error) {this.error(error); open.disabled = false; return;}
            this.newRoomId = randomUUID();
            this.closeSettings();
        };
        this.settings.replaceChildren(open);
        await reveal();
    }
    private showSaveRecovery(): void {
        const request = this.pendingSave;
        if (!request || this.disposed) return;
        const t = this.options.presentation.translate;
        const retry = button(t('room.checkSave'), () => {
            retry.disabled = true;
            void this.checkSave(request).finally(() => {retry.disabled = false;});
        });
        this.alerts.replaceChildren(document.createTextNode(t('room.savePending') + ' '), retry);
    }
    private async checkSave(request: NonNullable<RoomPage['pendingSave']>): Promise<void> {
        if (this.saving || this.pendingSave !== request) return;
        const roomId = this.options.roomId ?? this.newRoomId;
        try {
            const room = await this.options.read(request.operationId, roomId);
            if (this.pendingSave !== request || this.saving) return;
            if (room.operationAccepted) {await this.settingsSaved(room); return;}
        } catch (error) {
            if ((error as {code?: string})?.code !== 'ROOM_NOT_FOUND') {this.showSaveRecovery(); return;}
        }
        await this.submitSettings(request);
    }
    private closeSettings(): void {
        this.editing = false; this.body.hidden = false; this.settings.replaceChildren(); this.syncMode();
    }
    private syncMode(): void {
        this.root.classList.toggle('room--conversation', !this.editing && !!this.state);
    }
    private syncAside(): void {
        if (this.grid) this.grid.dataset.asideOpen = String(this.asideOpen);
        if (this.aside) this.aside.hidden = !this.asideOpen;
        this.asideToggle.setAttribute('aria-expanded', String(this.asideOpen));
        this.asideToggle.setAttribute('aria-pressed', String(this.asideOpen));
    }
    setVisible(visible: boolean): void {
        this.visible = visible;
        if (visible) this.invalidate();
        this.observe();
    }
    canAutoClose(): boolean {
        return !this.editing && !this.pending && !this.pendingSave && !this.chat?.hasPendingInput() && !this.blackboard.hasOpenDraft();
    }
    invalidate(): void {
        if (!this.visible || this.disposed || document.hidden || this.root.closest('[hidden]')) return;
        void this.activate();
    }
    private async refreshRoom(): Promise<void> {
        if (!this.options.roomId || this.disposed) return;
        if (this.pending || this.reading) {this.dirty = true; return;}
        this.dirty = false;
        this.reading = true;
        try {
            const result = await this.options.read(randomUUID());
            if (!this.disposed) {
                if (!this.state) this.alerts.replaceChildren();
                this.render(result);
            }
        } finally {this.reading = false; if (this.dirty) this.invalidate();}
    }
    private async apply(change: RoomAction, operationId?: string): Promise<boolean> {
        try {await this.commit(change, operationId); return true;}
        catch (error) {this.error(error); return false;}
    }
    private async readBranch(branchId: string): Promise<RoomView | undefined> {
        try {return await this.options.read(randomUUID(), undefined, branchId);}
        catch (error) {this.error(error); return undefined;}
    }
    private async commit(change: RoomAction, operationId = randomUUID()): Promise<RoomView> {
        if (this.disposed) throw new Error('Room view is closed');
        ++this.pending;
        try {
            const room = await this.options.change(change, operationId, this.options.roomId!);
            if (!this.disposed) {this.alerts.textContent = ''; this.render(room); this.observe();}
            return room;
        } finally {--this.pending; if (!this.pending && this.dirty) this.invalidate();}
    }
    private render(room: RoomView): void {
        const previous = this.state;
        if (previous && previous.revision > room.revision) {this.observe();return;}
        if (previous && previous.revision === room.revision && previous.reason === room.reason
            && previous.speaker === room.speaker && sameSpeakers(previous.activeSpeakers, room.activeSpeakers)
            && previous.activeBranchId === room.activeBranchId) {
            if (!sameLiveMessages(previous.liveMessages,room.liveMessages)) {this.state=room;this.chat?.update(room);}
            this.observe();
            return;
        }
        this.state = room;
        if (!previous) this.buildConversation();
        if (previous?.settings.title !== room.settings.title) this.options.changed(room);
        this.syncMode();
        this.branches.update(room);
        this.renderStatus(room);
        this.roster.update(room);
        this.chat?.update(room);
        const authors = new Map(room.settings.members.map(member => [member.alias.toLowerCase(), member.displayName ?? `@${member.alias}`]));
        this.blackboard.update(room.artifacts, room.revision, authors);
        this.configure.disabled = !!room.activeOperationId;
        this.archive.textContent = this.options.presentation.translate(room.archivedAt ? 'room.unarchive' : 'room.archive');
        this.archive.title = this.options.presentation.translate('room.archiveRetention');
        this.archive.hidden = !room.archiveAvailable;
        this.archive.disabled = !!room.activeOperationId;
        this.observe();
    }
    private buildConversation(): void {
        const header = element('header'), lead = element('div'), grid = element('div');
        const container = element('section'), aside = element('aside'), actions = element('div');
        header.className = 'room__header'; lead.className = 'room__header-lead';
        grid.className = 'room__grid'; container.className = 'room__chat';
        aside.className = 'room__aside'; actions.className = 'room__actions';
        lead.append(this.branches.element, this.status);
        actions.append(this.archive, this.configure, this.asideToggle);
        header.append(lead, actions);
        aside.append(this.roster.element, this.blackboard.element);
        grid.append(container, aside);
        this.grid = grid; this.aside = aside;
        this.syncAside();
        this.body.replaceChildren(header, grid);
        const roomId = this.options.roomId!;
        this.chat = new RoomChat(this.options.presentation, roomId, () => this.refreshRoom(), error => this.error(error));
        this.chatMount = this.chat.mount(container, {
            send: (text, operationId, referenceDigest) => this.commit({kind: 'send', text, referenceDigest}, operationId),
            pause: (expectedExecutionRef, operationId) => this.commit({kind: 'pause', expectedExecutionRef}, operationId),
            read: this.options.read,
            mentions: this.options.mentions,
            preview: this.options.preview,
            fork: messageId => {
                if (!this.state) return;
                void this.apply({kind: 'branch.create', revision: this.state.revision, forkMessageId: messageId, inheritArtifacts: true});
            },
            adopt: message => this.adoptMessage(message),
        });
    }
    private adoptMessage(message: RoomMessage): void {
        if (!this.state) return;
        if (!this.asideOpen) {this.asideOpen = true; this.syncAside();}
        const name = suggestArtifactName(this.options.presentation.translate, this.state, message);
        this.blackboard.draft(name, message.text);
    }
    private renderStatus(room: RoomView): void {
        const t = this.options.presentation.translate;
        this.status.className = 'room__status';
        this.status.dataset.reason = room.reason;
        const key = room.reason === 'unverified' && !room.nativeSession ? 'room.state.noReceipt'
            : room.reason === 'target-unavailable' && room.errorCode === 'ROOM_MODEL_UNAVAILABLE' ? 'room.error.ROOM_MODEL_UNAVAILABLE'
            : room.reason === 'running' && (room.activeSpeakers?.length ?? 0) > 1 ? 'room.state.runningMultiple'
            : (room.reason === 'failed' && failureLabels.get(room.errorCode ?? '')) || `room.state.${room.reason}`;
        const dot = element('span');
        dot.className = 'room__status-dot';
        dot.setAttribute('aria-hidden', 'true');
        const speakers = room.activeSpeakers?.map(alias => `@${alias}`).join(', ') ?? '';
        const label = element('span', t(key, {speaker: room.speaker ?? '', speakers}));
        label.className = 'room__status-text';
        label.setAttribute('role', 'status');
        this.status.replaceChildren(dot, label);
        const native = room.nativeSession;
        if (room.errorCode) {
            const code = element('span', room.errorCode);
            code.className = 'room__error-code';
            this.status.append(code);
        }
        this.appendStatusActions(room, native);
    }
    private appendStatusActions(room: RoomView, native: RoomView['nativeSession']): void {
        const t = this.options.presentation.translate;
        if (native && room.reason === 'unverified') {
            this.status.append(button(t('room.verify'), () => {void this.apply({kind: 'verify'});}));
        }
        if (native) {
            this.status.append(button(t('room.nativeSession'), () => {
                void this.options.openNative(native.profileId, native.sessionId).catch(error => this.error(error));
            }));
        }
        if (room.activeOperationId) return;
        const canSteer = room.messages.length > 0 && (room.reason === 'turn-limit' || room.reason === 'paused' || room.reason === 'concluded');
        if (canSteer) {
            const nextBtn = button(t('room.continue'), () => {void this.apply({kind: 'continue'});});
            nextBtn.className = 'room__quick-action';
            this.status.append(nextBtn);
        }
        if (room.messages.length > 0 && (room.reason === 'turn-limit' || room.reason === 'paused')) {
            const sumBtn = button(t('room.summarize'), () => {void this.apply({kind: 'summarize'});});
            sumBtn.className = 'room__quick-action';
            this.status.append(sumBtn);
        }
        if (room.reason === 'budget') {
            const budgetBtn = button(t('room.adjustBudget'), () => {void this.edit();});
            budgetBtn.className = 'room__quick-action';
            this.status.append(budgetBtn);
        }
    }
    private error(error: unknown): void {
        if (!this.disposed) this.alerts.textContent = errorText(this.options.presentation.translate, error);
    }
    private showReadRetry(error: unknown, read = () => this.activate()): void {
        if (this.disposed) return;
        this.error(error);
        const retry = button(this.options.presentation.translate('room.refresh'), () => {
            retry.disabled = true;
            void read().finally(() => {retry.disabled = false;});
        });
        this.alerts.append(document.createTextNode(' '), retry);
    }
    async destroy(): Promise<void> {
        this.stopUpdates?.();
        this.disposed = true;
        document.removeEventListener('visibilitychange', this.observe);
        this.observing?.disconnect(); clearTimeout(this.timer);
        this.branches.destroy();
        this.root.remove();
        await Promise.all([this.chat?.destroy(), this.blackboard.destroy()]);
        await this.chatMount?.catch(() => {});
    }
}

function sameSpeakers(left?: string[], right?: string[]): boolean {
    return left === right || (!!left && !!right && left.length === right.length
        && left.every((speaker, index) => speaker === right[index]));
}

function sameLiveMessages(left:RoomMessage[] = [],right:RoomMessage[] = []):boolean {
    return left.length===right.length && left.every((message,index)=>message.id===right[index].id && message.text===right[index].text);
}

function suggestArtifactName(t: RoomViewOptions['presentation']['translate'], room: RoomView, message: RoomMessage): string {
    const heading = message.text.match(/^\s{0,3}#{1,6}\s+([^\r\n]+)/m)?.[1]?.trim();
    if (heading) return heading.replace(/[*_`[\]]/g, '').slice(0, 48).trim() || t('room.adoptedTitle');
    const member = room.settings.members.find(item => item.alias.toLowerCase() === message.speaker.toLowerCase());
    const speaker = message.speaker === 'user' ? t('room.user') : (member?.displayName ?? message.speaker);
    return t('room.adoptedFrom', {speaker}).slice(0, 48);
}

const failureLabels = new Map([
    ['UNAUTHORIZED', 'room.state.authorizationDenied'],
    ['INVALID_API_KEY', 'room.state.authorizationDenied'],
    ['ROOM_OUTPUT_LIMIT', 'room.state.outputLimit'],
    ['ROOM_OUTPUT_EMPTY', 'room.state.outputEmpty'],
]);
