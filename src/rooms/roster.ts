import {resolveRoomAvatar, type RoomPresentation} from './host';
import type {RoomMember, RoomSpeakingMode, RoomView} from './models';
import {element} from './controls';

export class RoomRoster {
    readonly element = element('section');
    private readonly count = element('span');
    private readonly mode = element('span');
    private readonly list = element('div');
    private readonly rulesBox = element('details');
    private readonly rulesText = element('p');
    private readonly t: RoomPresentation['translate'];
    constructor(
        private readonly host: RoomPresentation,
        private readonly onMention: (alias: string) => void,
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
        this.list.className = 'room__roster-list';
        this.rulesBox.className = 'room__rules';
        this.rulesBox.append(element('summary', this.t('room.rules')), this.rulesText);
        this.rulesBox.hidden = true;
        this.element.append(head, this.list, this.rulesBox);
    }
    update(room: RoomView): void {
        const members = room.settings.members;
        const mode: RoomSpeakingMode = room.settings.speakingMode ?? 'handoff';
        const active = room.reason === 'running' || room.reason === 'stopping'
            ? room.speaker?.toLowerCase() : undefined;
        this.count.textContent = String(members.length + 1);
        this.mode.textContent = this.t(`room.speakingMode.${mode}`);
        this.list.replaceChildren(
            this.humanRow(),
            ...members.map((member, index) => this.memberRow(member, index, active === member.alias.toLowerCase())),
        );
        const rules = room.settings.rules.trim();
        this.rulesBox.hidden = !rules;
        if (rules) this.rulesText.textContent = rules;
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
    private memberRow(member: RoomMember, index: number, speaking: boolean): HTMLButtonElement {
        const row = element('button');
        row.type = 'button';
        row.className = 'room__participant';
        row.dataset.kind = member.target.kind;
        row.dataset.alias = member.alias;
        row.dataset.speaking = String(speaking);
        row.title = `${this.t('room.mentionHint')} @${member.alias}`;
        row.onclick = () => this.onMention(member.alias);
        const meta = resolveRoomAvatar(this.host.avatars, member.avatar, index);
        const avatar = element('span', meta.icon);
        avatar.className = 'room__participant-avatar';
        avatar.style.setProperty('--room-avatar-color', meta.color);
        avatar.setAttribute('aria-hidden', 'true');
        const info = element('span');
        info.className = 'room__participant-info';
        info.append(this.nameLine(member, speaking), this.metaLine(member));
        row.append(avatar, info);
        return row;
    }
    private nameLine(member: RoomMember, speaking: boolean): HTMLElement {
        const line = element('span');
        line.className = 'room__participant-name';
        line.append(element('span', member.displayName ?? member.alias));
        if (member.role === 'moderator') {
            const badge = element('span', this.t('room.role.moderator'));
            badge.className = 'room__role-badge';
            line.append(badge);
        }
        if (speaking) {
            const badge = element('span', this.t('room.speaking'));
            badge.className = 'room__speaking-badge';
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
