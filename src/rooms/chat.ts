import {resolveRoomAvatar, type RoomPresentation} from './host';
import {ChatProjection} from './projection';
import {createChatView, createOperationLedger, type ChatMessage, type ChatView, type ConversationActions,
    type ConversationSnapshot, type MessageAction, type ResourceCandidate} from '../index';
import type {RoomMessage, RoomReferencePreview, RoomView} from './models';
import {element, errorText} from './controls';
import {RoomReferencePicker} from './reference-preview';

const speakerPart = 'room.speaker';

export class RoomChat {
    private readonly source: ChatProjection;
    private view?: ChatView;
    private disposed = false;
    private visible = true;
    private references?: RoomReferencePicker;
    private latest?: RoomView;
    constructor(private readonly host: RoomPresentation, roomId: string, refresh: () => Promise<void>, private readonly report: (error: unknown) => void) {
        this.source = new ChatProjection('room:' + roomId, report, refresh);
    }
    async mount(container: HTMLElement, actions: {
        send(text: string, operationId: string, referenceDigest?: string): Promise<RoomView>;
        pause(executionRef: string, operationId: string): Promise<RoomView>;
        read(operationId: string): Promise<RoomView>;
        mentions(query: string): Promise<readonly ResourceCandidate[]>;
        preview(text: string): Promise<RoomReferencePreview>;
        fork?(messageId: string): void;
        adopt?(message: RoomMessage): void;
    }): Promise<void> {
        const t = this.host.translate;
        const references = this.references = new RoomReferencePicker(t, actions.preview, this.report);
        const dispatch: ConversationActions = {
            send: (input, {operationId}) => this.dispatch(operationId, () => actions.send(input.text, operationId, references.digest(input.text))),
            cancel: (executionRef, {operationId}) => this.dispatch(operationId, () => actions.pause(executionRef, operationId)),
            reconcile: async operationId => {
                const result = await actions.read(operationId);
                return result.operationAccepted ? {operationId, status: 'accepted'} : {operationId, status: 'unknown', message: t('room.receiptUnknown')};
            },
        };
        const messageActions = actions.fork || actions.adopt
            ? ({message}: {message: ChatMessage}): readonly MessageAction[] => {
                const room = this.latest;
                const raw = room?.messages.find(item => item.id === message.id);
                if (!raw) return [];
                const items: MessageAction[] = [];
                if (actions.adopt && raw.text.trim()) {
                    items.push({
                        id: 'room-adopt',
                        label: t('room.adoptToBlackboard'),
                        run: () => actions.adopt!(raw),
                    });
                }
                if (actions.fork) {
                    const disabled = !!room?.activeOperationId || room?.reason === 'unverified';
                    items.push({
                        id: 'room-fork',
                        label: t('room.branch.forkHere'),
                        disabled,
                        run: () => actions.fork!(raw.id),
                    });
                }
                return items;
            }
            : undefined;
        const view = await createChatView(container, {source: this.source, actions: dispatch, operations: createOperationLedger(),
            showDictation: this.host.showDictation, presentButton: this.host.presentButton, onDictationDiagnostic: this.host.onDictationDiagnostic,
            locale: this.host.locale, translate: key => key === 'inputPlaceholder' ? t('room.message') : key === 'cancel' ? t('room.pause') : undefined,
            searchResources: async (query, {signal}) => {
                const candidates = await actions.mentions(query);
                if (signal.aborted) return [];
                return [...candidates];
            },
            messageActions,
            mountComposerStart: (host, context) => references.toolbar(host, context),
            onError: this.report, renderers: {[speakerPart]: (host, part) => {
                const payload = typeof part.data === 'object' && part.data
                    ? part.data as {label?: string; avatar?: string; durationMs?: number; tokens?: number}
                    : {label: String(part.data)};
                const wrap = element('span');
                wrap.className = 'room__speaker';
                if (payload.avatar) {
                    const meta = resolveRoomAvatar(this.host.avatars, payload.avatar);
                    const icon = element('span', meta.icon);
                    icon.className = 'room__speaker-avatar';
                    icon.style.setProperty('--room-avatar-color', meta.color);
                    wrap.append(icon);
                }
                wrap.append(element('strong', payload.label ?? ''));
                const metrics = turnMetrics(payload.durationMs, payload.tokens);
                if (metrics) {
                    const tag = element('span', metrics);
                    tag.className = 'room__message-metrics';
                    wrap.append(tag);
                }
                host.append(wrap);
                return {destroy: () => wrap.remove()};
            }}});
        if (this.disposed) await view.destroy();
        else {this.view = view; view.setActive(this.visible);}
    }
    update(room: RoomView): void {
        this.latest = room;
        this.source.publish(projectRoom(this.host, room));
    }
    mention(alias: string): void {
        const view = this.view;
        if (!view) return;
        const token = `@${alias}`;
        const current = view.getDraft().text;
        const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        if (!new RegExp(`(^|\\s)${escaped}(\\s|$)`, 'i').test(current)) {
            const prefix = current && !/\s$/.test(current) ? `${current} ` : current;
            view.setText(`${prefix}${token} `);
        }
        view.focus();
    }
    setVisible(visible: boolean): void {
        this.visible = visible;
        if (!visible) this.references?.hide();
        this.view?.setActive(visible);
    }
    hasPendingInput(): boolean {return this.view?.hasPendingInput() ?? false;}
    async destroy(): Promise<void> {
        this.disposed = true;
        this.references?.destroy();
        await this.view?.destroy();
    }
    private async dispatch(operationId: string, run: () => Promise<RoomView>) {
        try {
            await run();
            return {operationId, status: 'accepted' as const};
        } catch (error) {
            const code = (error as {code?: unknown})?.code;
            if (typeof code !== 'string' || !code.startsWith('ROOM_')) throw error;
            return {operationId, status: 'rejected' as const, code, message: errorText(this.host.translate, error)};
        }
    }
}

function projectRoom(host: RoomPresentation, room: RoomView): Omit<ConversationSnapshot, 'conversationId' | 'viewId' | 'revision'> {
    const t = host.translate;
    const running = room.reason === 'running', stopping = room.reason === 'stopping';
    const allowed: ConversationSnapshot['allowed'][number][] = [];
    if (room.reason !== 'unverified') allowed.push('send');
    if (running || stopping) allowed.push('cancel');
    const speakers = new Map(room.settings.members.map((member, index) => [member.alias.toLowerCase(), {
        avatar: resolveRoomAvatar(host.avatars, member.avatar, index).id, name: member.displayName,
    }]));
    return {
        title: room.settings.title, messages: [...room.messages.map(message => projectMessage(message, speakers)),
            ...(room.liveMessages ?? []).map(message => projectMessage(message, speakers, true))], interactions: [], allowed,
        loading: false, execution: running || stopping ? 'running' : room.reason === 'unverified' ? 'unknown' : 'idle',
        executionRef: room.activeOperationId, submissionMode: 'send', connection: 'online', hasEarlier: false,
        composerIndicators: roomComposerIndicators(t, room),
    };
}

function roomComposerIndicators(t: RoomPresentation['translate'], room: RoomView): NonNullable<ConversationSnapshot['composerIndicators']> {
    const budget = room.settings.tokenBudget;
    const budgetRatio = budget > 0 ? Math.min(1, room.usedTokens / budget) : null;
    const budgetDetail = budget > 0
        ? `${room.usedTokens.toLocaleString()} / ${budget.toLocaleString()} (${Math.round((budgetRatio ?? 0) * 100)}%)`
        : `${room.usedTokens.toLocaleString()}`;
    return [
        {
            id: 'room-budget',
            label: t('room.tokenBudgetUsage'),
            value: `${room.usedTokens}/${budget}`,
            ...(budgetRatio !== null ? {compactValue: `${Math.round(budgetRatio * 100)}%`} : {}),
            detail: budgetDetail,
            progress: budgetRatio,
            ...(budgetRatio !== null && budgetRatio >= 0.85 ? {tone: 'warning' as const} : {}),
        },
        {
            id: 'room-turns',
            label: t('room.maxTurns'),
            value: t('room.turnsCompact', {current: String(room.turns), max: String(room.settings.maxTurns)}),
            detail: `${room.turns} / ${room.settings.maxTurns}`,
            ...(room.settings.maxTurns > 0 && room.turns >= room.settings.maxTurns ? {tone: 'warning' as const} : {}),
        },
    ];
}

function projectMessage(message: RoomMessage, speakers: Map<string, {avatar: string; name?: string}>, streaming=false): ChatMessage {
    const human = message.speaker === 'user';
    const speaker = speakers.get(message.speaker.toLowerCase());
    const label = speaker?.name ? `${speaker.name} (@${message.speaker})` : '@' + message.speaker;
    return {id: message.id, revision: 0, role: human ? 'user' : 'assistant', state: streaming ? 'streaming' : 'complete',
        ...(message.createdAt !== undefined ? {timestamp: message.createdAt} : {}),
        ...(human ? {acceptance: 'confirmed', submissionId: message.id} : {}),
        parts: [...(human ? [] : [{kind: 'extension' as const, id: 'speaker', type: speakerPart,
            data: {label, ...(speaker?.avatar ? {avatar: speaker.avatar} : {}),
                ...(message.durationMs !== undefined ? {durationMs: message.durationMs} : {}),
                ...(message.tokens !== undefined ? {tokens: message.tokens} : {})}}]),
            {kind: 'markdown', id: 'text', text: message.text}]};
}

function turnMetrics(durationMs?: number, tokens?: number): string {
    const parts: string[] = [];
    if (durationMs !== undefined) {
        const seconds = durationMs / 1000;
        parts.push(durationMs < 1000 ? `${Math.round(durationMs)}ms`
            : `${seconds.toFixed(seconds < 10 ? 1 : 0).replace(/\.0$/, '')}s`);
    }
    if (tokens !== undefined) parts.push(`${tokens} tok`);
    return parts.join(' · ');
}
