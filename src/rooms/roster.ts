import {resolveRoomAvatar, type RoomPresentation} from './host';
import type {RoomMember, RoomProgress, RoomSpeakingMode, RoomView} from './models';
import {element} from './controls';

type TurnState = 'idle' | 'speaking' | 'synthesizing' | 'done' | 'queued' | 'synthesizer';

export class RoomRoster {
    readonly element = element('section');
    private readonly count = element('span');
    private readonly mode = element('span');
    private readonly progress = element('div');
    private readonly list = element('div');
    private readonly rulesBox = element('details');
    private readonly rulesText = element('p');
    private readonly t: RoomPresentation['translate'];
    constructor(
        private readonly host: RoomPresentation,
        private readonly onMention: (alias: string) => void,
        private readonly onContinue: (alias: string) => void,
    ) {
        this.t = host.translate;
        this.element.className = 'room__roster';
        const head = element('div');
        head.className = 'room__panel-head';
        const heading = element('h2', this.t('room.members'));
        this.count.className = 'room__count';
        heading.append(this.count);
        this.mode.className = 'room__mode-chip';
        head.append(heading, this.mode);
        this.progress.className = 'room__progress';
        this.progress.hidden = true;
        this.list.className = 'room__roster-list';
        this.rulesBox.className = 'room__rules';
        this.rulesBox.append(element('summary', this.t('room.rules')), this.rulesText);
        this.rulesBox.hidden = true;
        this.element.append(head, this.progress, this.list, this.rulesBox);
    }
    update(room: RoomView): void {
        const members = room.settings.members;
        const mode: RoomSpeakingMode = room.settings.speakingMode ?? 'handoff';
        const running = room.reason === 'running' || room.reason === 'stopping';
        const speakers = room.activeSpeakers?.length ? room.activeSpeakers : room.speaker ? [room.speaker] : [];
        const active = new Set(running ? speakers.map(alias => alias.toLowerCase()) : []);
        const track = running ? room.progress : undefined;
        const canContinue = !room.activeOperationId && room.messages.length > 0
            && room.reason !== 'unverified' && room.reason !== 'budget';
        this.count.textContent = String(members.length + 1);
        this.mode.textContent = this.t(`room.speakingMode.${mode}`);
        this.renderProgress(room, track, running);
        this.list.replaceChildren(
            this.humanRow(),
            ...members.map((member, index) => this.memberRow(
                member, index, turnStateOf(member.alias, active, track), canContinue,
            )),
        );
        const rules = room.settings.rules.trim();
        this.rulesBox.hidden = !rules;
        if (rules) this.rulesText.textContent = rules;
    }
    private renderProgress(room: RoomView, track: RoomProgress | undefined, running: boolean): void {
        if (!running) {
            this.progress.hidden = true;
            this.progress.replaceChildren();
            return;
        }
        const turn = Math.min(room.turns + 1, room.settings.maxTurns);
        const label = element('span', this.t('room.turnProgress', {current: String(turn), max: String(room.settings.maxTurns)}));
        label.className = 'room__progress-label';
        const parts: HTMLElement[] = [label];
        if (track) {
            const summary: string[] = [];
            if (track.visited.length) summary.push(this.t('room.progressDone', {count: String(track.visited.length)}));
            if (track.queued.length) summary.push(this.t('room.progressQueued', {count: String(track.queued.length)}));
            if (track.synthesizer && !track.synthesizing) summary.push(this.t('room.progressSynth', {speaker: track.synthesizer}));
            if (summary.length) {
                const detail = element('span', summary.join(' · '));
                detail.className = 'room__progress-detail';
                parts.push(detail);
            }
        }
        this.progress.hidden = false;
        this.progress.replaceChildren(...parts);
    }
    private humanRow(): HTMLElement {
        const row = element('div');
        row.className = 'room__participant room__participant--human';
        row.dataset.kind = 'human';
        const label = this.t('room.user');
        const avatar = element('span', label.slice(0, 1));
        avatar.className = 'room__participant-avatar room__participant-avatar--human';
        avatar.setAttribute('aria-hidden', 'true');
        const info = element('span');
        info.className = 'room__participant-info';
        const name = element('span', label);
        name.className = 'room__participant-name';
        const meta = element('span', this.t('room.human'));
        meta.className = 'room__participant-meta';
        info.append(name, meta);
        row.append(avatar, info);
        return row;
    }
    private memberRow(member: RoomMember, index: number, turnState: TurnState, canContinue: boolean): HTMLElement {
        const speaking = turnState === 'speaking' || turnState === 'synthesizing';
        const wrap = element('div');
        wrap.className = 'room__participant-wrap';
        const row = element('button');
        row.type = 'button';
        row.className = 'room__participant';
        row.dataset.kind = member.target.kind;
        row.dataset.alias = member.alias;
        row.dataset.speaking = String(speaking);
        row.dataset.turnState = turnState;
        row.title = `${this.t('room.mentionHint')} @${member.alias}`;
        row.onclick = () => this.onMention(member.alias);
        const meta = resolveRoomAvatar(this.host.avatars, member.avatar, index);
        const avatar = element('span', meta.icon);
        avatar.className = 'room__participant-avatar';
        avatar.style.setProperty('--room-avatar-color', meta.color);
        avatar.setAttribute('aria-hidden', 'true');
        const info = element('span');
        info.className = 'room__participant-info';
        info.append(this.nameLine(member, turnState), this.metaLine(member));
        row.append(avatar, info);
        wrap.append(row);
        if (canContinue) wrap.append(this.continueButton(member.alias));
        return wrap;
    }
    private continueButton(alias: string): HTMLButtonElement {
        const action = element('button', this.t('room.continueAs'));
        action.type = 'button';
        action.className = 'room__continue-as';
        action.setAttribute('aria-label', `${this.t('room.continueAs')} @${alias}`);
        action.onclick = event => {
            event.stopPropagation();
            this.onContinue(alias);
        };
        return action;
    }
    private nameLine(member: RoomMember, turnState: TurnState): HTMLElement {
        const line = element('span');
        line.className = 'room__participant-name';
        line.append(element('span', member.displayName ?? member.alias));
        if (member.role === 'moderator') {
            const badge = element('span', this.t('room.role.moderator'));
            badge.className = 'room__role-badge';
            line.append(badge);
        }
        if (turnState !== 'idle') {
            const badge = element('span', this.t(turnBadgeKey(turnState)));
            badge.className = turnState === 'speaking' || turnState === 'synthesizing'
                ? 'room__speaking-badge' : 'room__turn-badge';
            line.append(badge);
        }
        return line;
    }
    private metaLine(member: RoomMember): HTMLElement {
        const parts = [`@${member.alias}`, this.runtimeLabel(member)];
        if (member.reasoningEffort) parts.push(member.reasoningEffort);
        const meta = element('span', parts.join(' · '));
        meta.className = 'room__participant-meta';
        return meta;
    }
    private runtimeLabel(member: RoomMember): string {
        if (member.target.kind === 'harness') return member.modelId ? `${this.t('room.harness')} · ${member.modelId}` : this.t('room.harness');
        if (member.modelId) return member.modelId;
        return this.t(`room.tier.${member.tier ?? 'standard'}`);
    }
}

function turnStateOf(alias: string, active: Set<string>, progress: RoomProgress | undefined): TurnState {
    const id = alias.toLowerCase();
    if (active.has(id)) return progress?.synthesizing ? 'synthesizing' : 'speaking';
    if (!progress) return 'idle';
    if (progress.visited.some(item => item.toLowerCase() === id)) return 'done';
    if (progress.queued.some(item => item.toLowerCase() === id)) return 'queued';
    if (progress.synthesizer?.toLowerCase() === id) return 'synthesizer';
    return 'idle';
}

function turnBadgeKey(state: Exclude<TurnState, 'idle'>): string {
    if (state === 'synthesizing') return 'room.turnState.synthesizing';
    if (state === 'speaking') return 'room.speaking';
    if (state === 'done') return 'room.turnState.done';
    if (state === 'queued') return 'room.turnState.queued';
    return 'room.turnState.synthesizer';
}
