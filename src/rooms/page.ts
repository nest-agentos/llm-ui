import {randomUUID} from '../random';
import type {ResourceCandidate} from '../contracts';
import type {RoomPresentation} from './host';
import type {RoomAction, RoomReferencePreview, RoomSettings, RoomView} from './models';
import {Blackboard} from './blackboard';
import {button, element, errorText} from './controls';
import {RoomChat} from './chat';
import {newSettings, settingsForm} from './settings';

export interface RoomViewOptions {
    presentation: RoomPresentation;
    roomId?: string;
    targets(): Promise<import('./models').RoomTarget[]>;
    read(operationId: string): Promise<RoomView>;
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
    private readonly blackboard: Blackboard;
    private readonly configure: HTMLButtonElement;
    private readonly op = randomUUID();
    private readonly newRoomId = randomUUID();
    private state?: RoomView;
    private timer?: ReturnType<typeof setTimeout>;
    private observing?: MutationObserver;
    private disposed = false;
    private visible = true;
    private pending = 0;
    private reading = false;
    private dirty = false;
    private editing = false;
    constructor(private readonly options: RoomViewOptions) {
        this.blackboard = new Blackboard(options.presentation.translate, (revision, name, content) =>
            this.apply({kind: 'artifact', revision, name, content}));
        this.configure = button(options.presentation.translate('room.settings'), () => {void this.edit();});
        this.root.className = 'room';
        this.root.dataset.editorComposing = '';
        this.alerts.className = 'room__error'; this.alerts.setAttribute('role', 'alert');
        this.root.append(this.alerts, this.settings, this.body);
    }
    async mount(panel: HTMLElement): Promise<void> {
        panel.replaceChildren(this.root);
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
        if (!visible) return;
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
        } catch (error) {this.error(error);}
    }
    private async edit(): Promise<void> {
        if (this.editing || this.disposed) return;
        this.editing = true;
        try {
            const targets = await this.options.targets();
            if (this.disposed) return;
            const baseline = this.state;
            const isNew = !this.options.roomId;
            if (isNew) this.body.hidden = true;
            this.settings.replaceChildren(settingsForm(
                this.options.presentation,
                baseline?.settings ?? newSettings(),
                targets,
                settings => this.saveSettings(settings, baseline?.revision ?? 0),
                isNew ? undefined : () => this.closeSettings(),
                isNew,
            ));
            this.settings.querySelector('input')?.focus();
        } catch (error) {this.editing = false; this.body.hidden = false; this.error(error);}
    }
    private async saveSettings(settings: RoomSettings, revision: number): Promise<void> {
        try {
            const room = await this.options.change({kind: 'save', revision, settings},
                this.options.roomId ? randomUUID() : this.op, this.options.roomId ?? this.newRoomId);
            if (this.disposed) return;
            this.closeSettings();
            if (this.options.roomId) this.render(room);
            else {
                this.options.changed(room);
                await this.options.open(room.id);
            }
        } catch (error) {this.error(error);}
    }
    private closeSettings(): void {
        this.editing = false; this.body.hidden = false; this.settings.replaceChildren();
    }
    setVisible(visible: boolean): void {
        this.visible = visible;
        if (visible) this.invalidate();
        this.observe();
    }
    invalidate(): void {
        if (!this.visible || this.disposed || this.root.closest('[hidden]')) return;
        void this.activate();
    }
    private async refreshRoom(): Promise<void> {
        if (!this.options.roomId || this.disposed) return;
        if (this.pending || this.reading) {this.dirty = true; return;}
        this.dirty = false;
        this.reading = true;
        try {
            const result = await this.options.read(randomUUID());
            if (!this.disposed) this.render(result);
        } finally {this.reading = false; if (this.dirty) this.invalidate();}
    }
    private async apply(change: RoomAction, operationId?: string): Promise<boolean> {
        try {await this.commit(change, operationId); return true;}
        catch (error) {this.error(error); return false;}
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
        if (previous && (previous.revision > room.revision || previous.revision === room.revision && previous.reason === room.reason)) return;
        this.state = room;
        if (!previous) this.buildConversation();
        if (previous?.settings.title !== room.settings.title) this.options.changed(room);
        this.renderStatus(room);
        this.chat?.update(room);
        this.blackboard.update(room.artifacts, room.revision);
        this.configure.disabled = !!room.activeOperationId;
        this.observe();
    }
    private buildConversation(): void {
        const grid = element('div'), container = element('section'), actions = element('div');
        grid.className = 'room__grid'; container.className = 'room__chat'; actions.className = 'room__actions';
        actions.append(this.configure, button(this.options.presentation.translate('room.refresh'), () => {void this.activate();}));
        grid.append(container, this.blackboard.element);
        this.body.replaceChildren(actions, this.status, grid);
        const roomId = this.options.roomId!;
        this.chat = new RoomChat(this.options.presentation, roomId, () => this.refreshRoom(), error => this.error(error));
        this.chatMount = this.chat.mount(container, {
            send: (text, operationId, referenceDigest) => this.commit({kind: 'send', text, referenceDigest}, operationId),
            pause: (expectedExecutionRef, operationId) => this.commit({kind: 'pause', expectedExecutionRef}, operationId),
            read: this.options.read,
            mentions: this.options.mentions,
            preview: this.options.preview,
        });
    }
    private renderStatus(room: RoomView): void {
        this.status.className = 'room__status';
        const key = room.reason === 'unverified' && !room.nativeSession ? 'room.state.noReceipt'
            : (room.reason === 'failed' && failureLabels.get(room.errorCode ?? '')) || `room.state.${room.reason}`;
        const label = element('span', this.options.presentation.translate(key, {speaker: room.speaker ?? ''}));
        label.setAttribute('role', 'status');
        this.status.replaceChildren(label);
        const native = room.nativeSession;
        if (room.errorCode) this.status.append(element('span', room.errorCode));
        if (native && room.reason === 'unverified') this.status.append(button(this.options.presentation.translate('room.verify'), () => {void this.apply({kind: 'verify'});}));
        if (native) this.status.append(button(this.options.presentation.translate('room.nativeSession'), () => {
            void this.options.openNative(native.profileId, native.sessionId).catch(error => this.error(error));
        }));
    }
    private error(error: unknown): void {
        if (!this.disposed) this.alerts.textContent = errorText(this.options.presentation.translate, error);
    }
    async destroy(): Promise<void> {
        this.disposed = true;
        document.removeEventListener('visibilitychange', this.observe);
        this.observing?.disconnect(); clearTimeout(this.timer); this.root.remove();
        await this.chat?.destroy();
        await this.chatMount?.catch(() => {});
    }
}

const failureLabels = new Map([
    ['UNAUTHORIZED', 'room.state.authorizationDenied'],
    ['INVALID_API_KEY', 'room.state.authorizationDenied'],
    ['ROOM_OUTPUT_LIMIT', 'room.state.outputLimit'],
    ['ROOM_OUTPUT_EMPTY', 'room.state.outputEmpty'],
]);
