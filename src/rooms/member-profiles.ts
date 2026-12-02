import {randomUUID} from '../random';
import {resolveRoomAvatar, type RoomPresentation, type RoomRoleDefinition, type RoomRoleProfile} from './host';
import {materializeRoomRole} from './presets';
import type {RoomMember, RoomTarget} from './models';
import {button, element, option} from './controls';
import {createMemberRow, type MemberRowHandle} from './member-row';

const MAX_PROFILES = 60;

function loadMemberProfiles(host: RoomPresentation): RoomRoleProfile[] {
    const raw = host.profiles.read();
    if (!Array.isArray(raw)) return [...host.builtinRoles ?? []];
    return raw.filter((item): item is RoomRoleProfile =>
        !!item && typeof item.id === 'string' && typeof item.member?.alias === 'string'
        && typeof item.member.instructions === 'string' && (!item.member.target
            || ['connection', 'harness'].includes(item.member.target.kind) && typeof item.member.target.id === 'string'));
}

function saveMemberProfiles(host: RoomPresentation, profiles: RoomRoleProfile[]): void {
    host.profiles.write(profiles.slice(0, MAX_PROFILES));
}

export function upsertMemberProfile(host: RoomPresentation, member: RoomMember, editId?: string): RoomRoleProfile[] {
    const list = loadMemberProfiles(host);
    const clean: RoomRoleDefinition = {
        alias: member.alias.trim(),
        ...(member.displayName ? {displayName: member.displayName} : {}),
        instructions: member.instructions,
        ...(member.target.id ? {target: {...member.target}} : {}),
        ...(member.avatar ? {avatar: member.avatar} : {}),
        ...(member.role === 'moderator' ? {role: 'moderator'} : {}),
        ...(member.modelId ? {modelId: member.modelId} : {}),
        ...(member.tier ? {tier: member.tier} : {}),
        ...(member.reasoningEffort ? {reasoningEffort: member.reasoningEffort} : {}),
        ...(member.maxOutputTokens !== undefined ? {maxOutputTokens: member.maxOutputTokens} : {}),
    };
    const index = editId
        ? list.findIndex(item => item.id === editId)
        : list.findIndex(item => item.member.alias.toLowerCase() === clean.alias.toLowerCase());
    const next = [...list];
    if (index >= 0) next[index] = {id: next[index].id, group: next[index].group ?? 'custom', member: clean};
    else next.push({id: randomUUID(), group: 'custom', member: clean});
    saveMemberProfiles(host, next);
    return next;
}

export function deleteMemberProfile(host: RoomPresentation, id: string): RoomRoleProfile[] {
    const next = loadMemberProfiles(host).filter(item => item.id !== id);
    saveMemberProfiles(host, next);
    return next;
}

export function resetMemberProfiles(host: RoomPresentation): RoomRoleProfile[] {
    const next = [...host.builtinRoles ?? []];
    saveMemberProfiles(host, next);
    return next;
}

export interface ProfileLibraryHandle {
    element: HTMLElement;
    saveFromMember(member: RoomMember): void;
}

export function createProfileLibrary(
    host: RoomPresentation,
    targets: RoomTarget[],
    onPick: (member: RoomRoleDefinition) => void,
): ProfileLibraryHandle {
    const t = host.translate;
    const root = element('div');
    root.className = 'room__profiles';
    const bar = element('div');
    bar.className = 'room__profiles-bar';
    const groupSelect = element('select');
    const chips = element('div');
    chips.className = 'room__profiles-chips';
    const panel = element('div');
    panel.className = 'room__profiles-panel';
    panel.hidden = true;

    let activeGroup = 'all';
    let editingId: string | undefined;
    let editorHandle: MemberRowHandle | undefined;
    let profiles = loadMemberProfiles(host);

    groupSelect.append(option('all', t('room.profiles.group.all')));
    for (const group of host.roleGroups ?? []) groupSelect.append(option(group.id, group.label));
    groupSelect.append(option('custom', t('room.profiles.group.custom')));
    groupSelect.value = activeGroup;
    groupSelect.onchange = () => {
        activeGroup = groupSelect.value;
        renderChips();
    };

    const manageBtn = button(t('room.profiles.manage'), () => {
        panel.hidden = !panel.hidden;
        manageBtn.setAttribute('aria-expanded', String(!panel.hidden));
        if (!panel.hidden) renderPanel();
    });
    manageBtn.className = 'room__pill';
    manageBtn.setAttribute('aria-expanded', 'false');
    bar.append(element('span', t('room.profiles.title')), groupSelect, manageBtn);
    root.append(bar, chips, panel);

    const renderChips = () => {
        chips.replaceChildren();
        const visible = activeGroup === 'all'
            ? profiles
            : profiles.filter(item => (item.group ?? 'custom') === activeGroup);
        if (!visible.length) {
            const empty = element('span', t('room.profiles.empty'));
            empty.className = 'room__hint';
            chips.append(empty);
            return;
        }
        visible.forEach((profile, index) => {
            const avatar = resolveRoomAvatar(host.avatars, profile.member.avatar, index);
            const chip = button('', () => onPick(profile.member));
            chip.className = 'room__profile-chip';
            const icon = element('span', avatar.icon);
            icon.className = 'room__speaker-avatar';
            icon.style.setProperty('--room-avatar-color', avatar.color);
            const name = profile.member.displayName ?? profile.member.alias;
            const text = profile.member.modelId ? `${name} · ${profile.member.modelId}` : name;
            chip.title = `@${profile.member.alias} · ${profile.member.instructions}`;
            chip.append(icon, document.createTextNode(text));
            chips.append(chip);
        });
    };

    const openEditor = (profile?: RoomRoleProfile) => {
        editingId = profile?.id;
        renderPanel(true, profile && materializeRoomRole(profile.member));
    };

    const renderPanel = (showEditor = false, draft?: RoomMember) => {
        panel.replaceChildren();
        const list = element('div');
        list.className = 'room__profiles-list';
        profiles.forEach((profile, index) => {
            const row = element('div');
            row.className = 'room__profiles-item';
            const avatar = resolveRoomAvatar(host.avatars, profile.member.avatar, index);
            const icon = element('span', avatar.icon);
            icon.className = 'room__speaker-avatar';
            icon.style.setProperty('--room-avatar-color', avatar.color);
            const meta = [profile.member.modelId, profile.member.reasoningEffort].filter(Boolean).join(' / ');
            const name = profile.member.displayName ?? profile.member.alias;
            const label = element('span', meta ? `${name} (${meta})` : name);
            const actions = element('div');
            actions.className = 'room__member-tools';
            actions.append(
                button(t('room.profiles.use'), () => onPick(profile.member)),
                button(t('room.editArtifact'), () => openEditor(profile)),
                button(t('room.removeMember'), () => {
                    profiles = deleteMemberProfile(host, profile.id);
                    renderChips();
                    renderPanel();
                }),
            );
            const left = element('div');
            left.className = 'room__member-title';
            left.append(icon, label);
            row.append(left, actions);
            list.append(row);
        });
        panel.append(list);

        if (showEditor) {
            editorHandle = createMemberRow(host, targets, draft, {
                onChange: () => {},
                onMove: () => {},
                onDuplicate: () => {},
                onRemove: () => renderPanel(false),
            }, profiles.length, {compactTools: true});
            const actions = element('div');
            actions.className = 'room__actions';
            actions.append(
                button(t('room.cancel'), () => renderPanel(false)),
                button(t('room.save'), () => {
                    const value = editorHandle!.read();
                    if (!value.alias) return;
                    profiles = upsertMemberProfile(host, value, editingId);
                    editingId = undefined;
                    renderChips();
                    renderPanel(false);
                }),
            );
            panel.append(editorHandle.element, actions);
            editorHandle.focusAlias();
        } else {
            const footer = element('div');
            footer.className = 'room__actions';
            const addBtn = button(t('room.profiles.new'), () => openEditor());
            addBtn.disabled = !targets.length;
            const resetBtn = button(t('room.profiles.reset'), () => {
                profiles = resetMemberProfiles(host);
                renderChips();
                renderPanel();
            });
            footer.append(addBtn, resetBtn);
            panel.append(footer);
        }
    };

    renderChips();
    return {
        element: root,
        saveFromMember: member => {
            if (!member.alias.trim()) return;
            profiles = upsertMemberProfile(host, member);
            renderChips();
            if (!panel.hidden) renderPanel();
        },
    };
}
