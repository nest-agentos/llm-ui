import type {RoomPresentation, RoomTranslate} from './host';
import {resolveRoomAvatar} from './host';
import type {RoomMember, RoomMemberRole, RoomMemberTier, RoomTarget, RoomTargetModel} from './models';
import {button, element, field, input, option, textarea} from './controls';
import {defaultRoomConnection} from './presets';

const defaultOutputTokens = 16_384;

function memberOutputLimit(t: RoomTranslate, saved?: number): HTMLSelectElement {
    const value = String(saved ?? defaultOutputTokens);
    const select = buildSelect([
        ['512', t('room.verbosity.512')],
        ['1024', t('room.verbosity.1024')],
        ['2048', t('room.verbosity.2048')],
        ['4096', t('room.verbosity.4096')],
        ['8192', t('room.verbosity.8192')],
        [String(defaultOutputTokens), t('room.verbosity.16384')],
    ], value);
    if (!select.value && saved) {
        select.append(option(value, value));
        select.value = value;
    }
    return select;
}

export interface MemberRowHandle {
    element: HTMLElement;
    read(): RoomMember;
    hasTarget(): boolean;
    hasModel(): boolean;
    setOrder(index: number, total: number, isFirst: boolean): void;
    setAliasError(message: string): void;
    focusAlias(): void;
}

export interface MemberRowCallbacks {
    onChange(): void;
    onMove(delta: -1 | 1): void;
    onDuplicate(): void;
    onRemove(): void;
    onSaveProfile?(): void;
}

export interface MemberRowOptions {
    compactTools?: boolean;
    collapsed?: boolean;
}

function targetValue(target: RoomMember['target']): string {
    return `${target.kind}:${target.id}`;
}

function buildTargetSelect(t: RoomTranslate, targets: RoomTarget[], member?: RoomMember): HTMLSelectElement {
    const select = element('select');
    select.required = true;
    select.append(option('', t('room.selectTarget')));
    appendGroup(select, t('room.connection'), targets.filter(item => item.kind === 'connection'));
    appendGroup(select, t('room.harness'), targets.filter(item => item.kind === 'harness'));
    if (member && member.target.id) {
        const value = targetValue(member.target);
        if (!targets.some(item => targetValue(item) === value)) select.append(option(value, t('room.targetMissing')));
        select.value = value;
    } else if (!member) {
        const preferred = defaultRoomConnection(targets) ?? (targets.length === 1 && targets[0].kind === 'harness' ? targets[0] : undefined);
        if (preferred) select.value = targetValue(preferred);
    }
    return select;
}

function appendGroup(select: HTMLSelectElement, label: string, items: RoomTarget[]): void {
    if (!items.length) return;
    const group = element('optgroup');
    group.label = label;
    for (const item of items) group.append(option(targetValue(item), item.name));
    select.append(group);
}

function buildSelect<T extends string>(options: readonly [T, string][], current: T): HTMLSelectElement {
    const select = element('select');
    for (const [value, label] of options) select.append(option(value, label));
    select.value = current;
    return select;
}

function populateModels(t: RoomTranslate, select: HTMLSelectElement, target: RoomTarget | undefined, tierId?: string, selectedId?: string): RoomTargetModel[] {
    const models = target?.models ?? [];
    const defaultModel = models.find(item => item.id === tierId);
    const mode = target?.kind === 'connection' ? t('room.modelByTier') : t('room.defaultChoice');
    const defaultLabel = defaultModel ? `${mode} (${defaultModel.label})` : mode;
    select.replaceChildren(option('', defaultLabel), ...models.map(item => option(item.id, item.label)));
    if (selectedId && !models.some(item => item.id === selectedId))
        select.append(option(selectedId, target?.kind === 'connection' && target.models ? t('room.modelMissing', {model: selectedId}) : selectedId));
    select.value = selectedId ?? '';
    return models;
}

function populateEfforts(
    t: RoomTranslate,
    select: HTMLSelectElement, models: RoomTargetModel[], target: RoomTarget | undefined, modelId: string, tierId?: string, selectedEffort?: string,
): boolean {
    const activeModelId = modelId || tierId;
    const efforts = models.find(item => item.id === activeModelId)?.reasoningEfforts ?? [];
    const defaultEffort = activeModelId === target?.defaultModelId ? target?.defaultReasoningEffort : undefined;
    const defaultOpt = efforts.find(item => item.id === defaultEffort);
    const defaultLabel = defaultOpt ? `${t('room.defaultChoice')} (${defaultOpt.label})` : t('room.defaultChoice');
    select.replaceChildren(option('', defaultLabel), ...efforts.map(item => option(item.id, item.label)));
    if (selectedEffort && !efforts.some(item => item.id === selectedEffort)) select.append(option(selectedEffort, selectedEffort));
    select.value = selectedEffort ?? '';
    return efforts.length > 0 || !!selectedEffort;
}

function avatarDefaultName(t: RoomTranslate, id: string): string {
    return t(`room.avatarName.${id}`);
}

function createAvatarControl(host: RoomPresentation, initialId: string | undefined, fallbackIndex: number, onSelect: (id: string) => void) {
    let current = resolveRoomAvatar(host.avatars, initialId, fallbackIndex);
    const t = host.translate;
    const trigger = button(current.icon, () => {
        picker.hidden = !picker.hidden;
        trigger.setAttribute('aria-expanded', String(!picker.hidden));
    });
    trigger.className = 'room__avatar';
    trigger.title = t('room.avatar');
    trigger.setAttribute('aria-label', t('room.avatar'));
    trigger.setAttribute('aria-expanded', 'false');
    const picker = element('div');
    picker.className = 'room__avatar-picker';
    picker.hidden = true;
    const apply = () => {
        trigger.textContent = current.icon;
        trigger.style.setProperty('--room-avatar-color', current.color);
        for (const node of picker.querySelectorAll<HTMLButtonElement>('.room__avatar-choice')) {
            node.dataset.active = String(node.dataset.avatar === current.id);
        }
    };
    for (const item of host.avatars) {
        const choice = button(item.icon, () => {
            current = item;
            picker.hidden = true;
            trigger.setAttribute('aria-expanded', 'false');
            apply();
            onSelect(item.id);
        });
        choice.className = 'room__avatar-choice';
        choice.dataset.avatar = item.id;
        choice.style.setProperty('--room-avatar-color', item.color);
        picker.append(choice);
    }
    apply();
    return {trigger, picker, value: () => current.id, resolved: () => current};
}

interface SummaryNodes {
    element: HTMLElement;
    avatar: HTMLElement;
    name: HTMLElement;
    alias: HTMLElement;
    role: HTMLElement;
    first: HTMLElement;
    meta: HTMLElement;
}

function buildSummary(): SummaryNodes {
    const summary = element('summary');
    summary.className = 'room__member-summary';
    const avatar = element('span');
    avatar.className = 'room__member-summary-avatar';
    avatar.setAttribute('aria-hidden', 'true');
    const main = element('div');
    main.className = 'room__member-summary-main';
    const top = element('div');
    top.className = 'room__member-summary-top';
    const name = element('span');
    name.className = 'room__member-summary-name';
    const alias = element('span');
    alias.className = 'room__member-summary-alias';
    const role = element('span');
    role.className = 'room__role-badge';
    const first = element('span');
    first.className = 'room__role-badge';
    top.append(name, alias, role, first);
    const meta = element('div');
    meta.className = 'room__member-summary-meta';
    main.append(top, meta);
    summary.append(avatar, main);
    return {element: summary, avatar, name, alias, role, first, meta};
}

export function createMemberRow(
    host: RoomPresentation,
    targets: RoomTarget[], member: RoomMember | undefined, callbacks: MemberRowCallbacks, defaultIndex = 0, options?: MemberRowOptions,
): MemberRowHandle {
    const t = host.translate;
    const row = element('details');
    row.className = 'room__member';
    const summary = buildSummary();
    const contents = element('div');
    contents.className = 'room__member-body';
    const initialAvatar = resolveRoomAvatar(host.avatars, member?.avatar, defaultIndex);
    let autoAlias = !member?.alias;
    const alias = input(member?.alias ?? avatarDefaultName(t, initialAvatar.id));
    alias.required = true;
    alias.maxLength = 24;
    const displayName = input(member?.displayName ?? '');
    displayName.maxLength = 64;
    const avatar = createAvatarControl(host, member?.avatar, defaultIndex, id => {
        if (!alias.value.trim() || autoAlias) {
            alias.value = avatarDefaultName(t, id);
            autoAlias = true;
        }
        callbacks.onChange();
    });
    const badge = element('span');
    badge.className = 'room__member-badge';
    const titleWrap = element('div');
    titleWrap.className = 'room__member-title';
    titleWrap.append(avatar.trigger, badge);
    const up = button(t('room.moveUp'), () => callbacks.onMove(-1));
    const down = button(t('room.moveDown'), () => callbacks.onMove(1));
    const dup = button(t('room.duplicateMember'), callbacks.onDuplicate);
    const remove = button(t('room.removeMember'), callbacks.onRemove);
    remove.className = 'room__btn-danger';
    const tools = element('div');
    tools.className = 'room__member-tools';
    if (!options?.compactTools) {
        const primaryTools = element('div');
        primaryTools.className = 'room__member-tools-group';
        primaryTools.append(up, down, dup);
        if (callbacks.onSaveProfile) primaryTools.append(button(t('room.saveProfile'), callbacks.onSaveProfile));
        tools.append(primaryTools, remove);
    }
    const head = element('div');
    head.className = 'room__member-head';
    head.append(titleWrap);

    const aliasError = element('p');
    aliasError.className = 'room__error';

    const role = buildSelect<RoomMemberRole>([
        ['participant', t('room.role.participant')],
        ['moderator', t('room.role.moderator')],
    ], member?.role ?? 'participant');

    const target = buildTargetSelect(t, targets, member);
    const model = element('select');
    const effort = element('select');
    const verbosity = host.showMemberOutputLimit === false ? undefined : memberOutputLimit(t, member?.maxOutputTokens);
    const instructions = textarea(member?.instructions ?? '');
    instructions.rows = 2;

    const modelField = field(t('room.model'), model);
    const effortField = field(t('room.reasoningEffort'), effort);
    const tier = buildSelect<RoomMemberTier>([
        ['standard', t('room.tier.standard')], ['fast', t('room.tier.fast')], ['optimal', t('room.tier.optimal')],
    ], member?.tier ?? 'standard');
    const tierField = field(t('room.tier'), tier);
    const verbosityField = verbosity && field(t('room.verbosity'), verbosity);
    const hint = element('p', t('room.nativeBudget'));
    hint.className = 'room__hint';

    let currentModels: RoomTargetModel[] = [];
    let isFirstSpeaker = false;
    const selectedTarget = () => targets.find(item => targetValue(item) === target.value);
    const tierModel = (chosen = selectedTarget()) => chosen?.tierModelIds?.[tier.value as RoomMemberTier] ?? chosen?.defaultModelId;

    const syncEfforts = (savedEffort?: string) => {
        const chosenTarget = selectedTarget();
        effortField.hidden = !populateEfforts(t, effort, currentModels, chosenTarget, model.value, tierModel(chosenTarget), savedEffort);
        tierField.hidden = chosenTarget?.kind !== 'connection' || !!model.value;
    };

    const syncTarget = (savedModel?: string, savedEffort?: string) => {
        const chosenTarget = selectedTarget();
        const isHarness = target.value.startsWith('harness:');
        hint.hidden = !isHarness;
        if (verbosityField) verbosityField.hidden = isHarness;
        currentModels = populateModels(t, model, chosenTarget, tierModel(chosenTarget), savedModel);
        modelField.hidden = !chosenTarget || (!currentModels.length && !savedModel);
        syncEfforts(savedEffort);
    };

    target.onchange = () => {syncTarget(); callbacks.onChange();};
    model.onchange = () => {syncEfforts(); callbacks.onChange();};
    tier.onchange = () => {syncTarget(); callbacks.onChange();};
    effort.onchange = () => callbacks.onChange();
    alias.oninput = () => {autoAlias = !alias.value.trim(); callbacks.onChange();};
    displayName.oninput = () => callbacks.onChange();
    role.onchange = () => callbacks.onChange();
    if (verbosity) verbosity.onchange = () => callbacks.onChange();
    syncTarget(member?.modelId, member?.reasoningEffort);

    const identityRow = element('div');
    identityRow.className = 'room__member-grid';
    identityRow.append(field(t('room.displayName'), displayName), field(t('room.alias'), alias), field(t('room.role'), role));
    if (verbosityField) identityRow.append(verbosityField);
    const runtimeRow = element('div');
    runtimeRow.className = 'room__member-grid';
    runtimeRow.append(field(t('room.target'), target), modelField, effortField, tierField);
    contents.append(head, avatar.picker, identityRow, aliasError, runtimeRow, field(t('room.prompt'), instructions), hint);
    if (!options?.compactTools) contents.append(tools);
    row.append(summary.element, contents);

    const hasModel = () => {
        const chosen = selectedTarget();
        return !model.value || chosen?.kind !== 'connection' || !chosen.models || currentModels.some(item => item.id === model.value);
    };
    row.open = !options?.collapsed || !selectedTarget() || !hasModel();

    const syncSummary = () => {
        const chosen = selectedTarget();
        const resolved = avatar.resolved();
        const modelValid = hasModel();
        const modelId = model.value || tierModel(chosen);
        const modelName = modelValid ? currentModels.find(item => item.id === modelId)?.label ?? modelId
            : t('room.modelMissing', {model: modelId ?? ''});
        const display = displayName.value.trim();
        const mention = alias.value.trim() ? '@' + alias.value.trim() : t('room.alias');
        summary.avatar.textContent = resolved.icon;
        summary.avatar.style.setProperty('--room-avatar-color', resolved.color);
        summary.name.textContent = display || mention;
        summary.alias.textContent = display ? mention : '';
        summary.alias.hidden = !display;
        summary.role.textContent = t('room.role.moderator');
        summary.role.hidden = role.value !== 'moderator';
        summary.first.textContent = t('room.firstSpeaker');
        summary.first.hidden = !isFirstSpeaker;
        summary.meta.textContent = [chosen?.name ?? t('room.selectTarget'), modelName].filter(Boolean).join(' · ');
        summary.meta.dataset.invalid = String(!chosen || !modelValid);
    };
    syncSummary();

    return {
        element: row,
        hasTarget: () => !!selectedTarget(),
        hasModel,
        read: () => {
            const isHarness = target.value.startsWith('harness:');
            const id = target.value.includes(':') ? target.value.slice(target.value.indexOf(':') + 1) : '';
            return {
                alias: alias.value.trim(),
                ...(displayName.value.trim() ? {displayName: displayName.value.trim()} : {}),
                instructions: instructions.value,
                target: {kind: isHarness ? 'harness' : 'connection', id},
                avatar: avatar.value(),
                ...(role.value === 'moderator' ? {role: 'moderator' as const} : {}),
                ...(model.value ? {modelId: model.value} : {}),
                ...(!isHarness && tier.value !== 'standard' ? {tier: tier.value as RoomMemberTier} : {}),
                ...(effort.value ? {reasoningEffort: effort.value} : {}),
                ...(!isHarness && verbosity ? {maxOutputTokens: Number(verbosity.value)} : {}),
            };
        },
        setOrder: (index, total, isFirst) => {
            isFirstSpeaker = isFirst;
            badge.textContent = isFirst ? `#${index + 1} · ${t('room.firstSpeaker')}` : `#${index + 1}`;
            up.disabled = index === 0;
            down.disabled = index === total - 1;
            syncSummary();
        },
        setAliasError: message => {aliasError.textContent = message;},
        focusAlias: () => {row.open = true; alias.focus();},
    };
}
