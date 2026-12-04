import type {RoomPresentation, RoomTemplate, RoomTranslate} from './host';
import type {
    RoomConclusionPolicy, RoomMember, RoomSettings, RoomSpeakingMode, RoomTarget,
} from './models';
import {button, element, field, input, option, textarea} from './controls';
import {createProfileLibrary} from './member-profiles';
import {createMemberRow, type MemberRowHandle} from './member-row';
import {buildPresetSettings, effectiveModelKey, suggestRoomTarget} from './presets';

export const newSettings = (): RoomSettings => ({
    title: '', rules: '', members: [], maxTurns: 8, tokenBudget: 32_000,
    speakingMode: 'handoff', conclusionPolicy: 'any',
});

type Save = (settings: RoomSettings) => Promise<void>;
const aliasPattern = /^[\p{L}\p{N}_-]{1,24}$/u;
const budgetPresetsK = [16, 32, 64, 200] as const;
const toBudgetK = (tokens: number): number => Math.min(1000, Math.max(2, Math.ceil(tokens / 1000)));

interface AdvancedControls {
    element: HTMLDetailsElement;
    speakingMode: HTMLSelectElement;
    conclusionPolicy: HTMLSelectElement;
    maxTurns: HTMLInputElement;
    budget: HTMLInputElement;
    rules: HTMLTextAreaElement;
    sync(): void;
}

export function settingsForm(
    host: RoomPresentation,
    settings: RoomSettings, targets: RoomTarget[], save: Save, cancel?: () => void, isNew = false,
): HTMLFormElement {
    const t = host.translate;
    const form = element('form');
    form.className = 'room__form';

    const name = input(settings.title);
    name.className = 'room__title-input';
    name.placeholder = t('room.titlePlaceholder');
    name.required = true;
    name.maxLength = 160;

    const hero = element('div');
    hero.className = 'room__form-hero';
    const titleField = field(t('room.title'), name);
    titleField.className = 'room__title-field';
    hero.append(titleField);
    if (!targets.length) {
        const noTargets = element('p', t('room.noTargets'));
        noTargets.className = 'room__warn';
        hero.append(noTargets);
    }

    const advanced = createAdvancedPanel(t, settings, () => validate());
    const rows: MemberRowHandle[] = [];
    const memberList = element('div');
    memberList.className = 'room__member-list';
    const memberCount = element('span', '0');
    memberCount.className = 'room__count';
    const harnessWarn = element('p', t('room.multiHarnessWarn'));
    harnessWarn.className = 'room__warn';
    harnessWarn.hidden = true;
    const sharedTarget = element('p', t('room.sharedTarget'));
    sharedTarget.className = 'room__hint';

    const profileLibrary = createProfileLibrary(host, targets, member => {
        const teammates = rows.map(item => item.read());
        const existing = teammates.map(item => item.alias);
        const taken = existing.some(item => item.toLowerCase() === member.alias.toLowerCase());
        const hasModerator = teammates.some(item => item.role === 'moderator');
        appendMember({
            ...suggestRoomTarget(member, targets),
            alias: taken ? nextAlias(member.alias, existing) : member.alias,
            ...(hasModerator && member.role === 'moderator' ? {role: 'participant'} : {}),
        });
    });
    profileLibrary.element.hidden = true;

    const toggleProfiles = button(t('room.profiles.title'), () => setProfilesOpen(profileLibrary.element.hidden));
    toggleProfiles.className = 'room__pill';
    toggleProfiles.setAttribute('aria-expanded', 'false');
    const setProfilesOpen = (open: boolean) => {
        profileLibrary.element.hidden = !open;
        toggleProfiles.setAttribute('aria-expanded', String(open));
        toggleProfiles.dataset.active = String(open);
    };

    const add = button(t('room.addMember'), () => appendMember(undefined, true));
    add.className = 'room__add-member';

    const membersField = buildMembersSection(t, memberCount, toggleProfiles, add, profileLibrary.element, memberList, sharedTarget, harnessWarn);
    const validation = element('p');
    validation.className = 'room__error';
    const footerMeta = element('span');
    footerMeta.className = 'room__footer-meta';
    const submit = element('button', isNew ? t('room.new') : t('room.save'));
    submit.type = 'submit';
    submit.className = 'room__submit';
    const footer = buildFormFooter(t, validation, footerMeta, submit, cancel);

    const syncOrder = () => {
        const mode = advanced.speakingMode.value as RoomSpeakingMode;
        const firstIdx = resolveFirstSpeakerIndex(rows.map(r => r.read()), mode);
        rows.forEach((row, index) => row.setOrder(index, rows.length, index === firstIdx));
        add.disabled = !targets.length || rows.length >= 12;
        memberCount.textContent = String(rows.length);
        footerMeta.textContent = t('room.memberCount', {count: String(rows.length)});
    };

    const validate = () => {
        syncOrder();
        const members = rows.map(row => row.read());
        const harnessCount = members.filter(m => m.target.kind === 'harness' && m.target.id).length;
        harnessWarn.hidden = harnessCount < 2;
        const assigned = members.flatMap(member => {
            const target = targets.find(item => item.kind === 'connection' && item.kind === member.target.kind && item.id === member.target.id);
            return target ? [effectiveModelKey(target, member)] : [];
        });
        sharedTarget.hidden = new Set(assigned).size === assigned.length;
        const issue = validateMembers(t, rows, members, advanced.speakingMode.value as RoomSpeakingMode, advanced.conclusionPolicy.value as RoomConclusionPolicy);
        validation.textContent = issue;
        footerMeta.hidden = !!issue;
        submit.disabled = !targets.length || !rows.length || !!issue;
        advanced.sync();
    };

    const appendMember = (member?: RoomMember, focus = false, collapsed = false) => {
        if (rows.length >= 12) return;
        const row = createMemberRow(host, targets, member, {
            onChange: validate,
            onMove: delta => {
                const index = rows.indexOf(row);
                const next = index + delta;
                if (index < 0 || next < 0 || next >= rows.length) return;
                rows.splice(index, 1);
                rows.splice(next, 0, row);
                memberList.replaceChildren(...rows.map(item => item.element));
                validate();
            },
            onDuplicate: () => {
                const source = row.read();
                const alias = nextAlias(source.alias || 'agent', rows.map(item => item.read().alias));
                appendMember({...source, alias, role: 'participant', avatar: undefined}, true);
            },
            onRemove: () => {
                const index = rows.indexOf(row);
                if (index < 0) return;
                rows.splice(index, 1);
                row.element.remove();
                validate();
            },
            onSaveProfile: () => profileLibrary.saveFromMember(row.read()),
        }, rows.length, {collapsed});
        rows.push(row);
        memberList.append(row.element);
        validate();
        if (focus) row.focusAlias();
    };

    const applySettings = (next: RoomSettings, collapsed = false) => {
        name.value = next.title;
        advanced.rules.value = next.rules;
        advanced.speakingMode.value = next.speakingMode ?? 'handoff';
        advanced.conclusionPolicy.value = next.conclusionPolicy ?? 'any';
        advanced.maxTurns.value = String(next.maxTurns);
        advanced.budget.value = String(toBudgetK(next.tokenBudget));
        rows.length = 0;
        memberList.replaceChildren();
        for (const member of next.members) appendMember(member, false, collapsed);
        if (!rows.length && targets.length) appendMember();
        validate();
    };

    if (isNew && host.templates?.length) {
        let suggestedTitle = '';
        hero.append(presetBar(host.templates, template => {
            const title = name.value === suggestedTitle ? '' : name.value;
            const next = buildPresetSettings(template, targets, title);
            suggestedTitle = title.trim() ? '' : next.title;
            setProfilesOpen(false);
            applySettings(next, true);
        }));
    }

    form.append(hero, membersField, advanced.element, footer);
    applySettings(settings);

    form.onsubmit = event => {
        event.preventDefault();
        validate();
        if (submit.disabled) return;
        submit.disabled = true;
        const mode = advanced.speakingMode.value as RoomSpeakingMode;
        const policy = advanced.conclusionPolicy.value as RoomConclusionPolicy;
        void save({
            title: name.value.trim(),
            rules: advanced.rules.value,
            maxTurns: advanced.maxTurns.valueAsNumber,
            tokenBudget: Math.round(advanced.budget.valueAsNumber * 1000),
            members: rows.map(row => row.read()),
            ...(mode !== 'handoff' ? {speakingMode: mode} : {}),
            ...(policy !== 'any' ? {conclusionPolicy: policy} : {}),
        }).finally(() => {validate();});
    };
    return form;
}

function buildMembersSection(
    t: RoomTranslate, count: HTMLElement, toggleProfiles: HTMLButtonElement, add: HTMLButtonElement,
    profiles: HTMLElement, list: HTMLElement, sharedTarget: HTMLElement, harnessWarn: HTMLElement,
): HTMLElement {
    const sectionNode = element('section');
    sectionNode.className = 'room__section';
    const head = element('div');
    head.className = 'room__section-head';
    const title = element('h3', t('room.members'));
    title.className = 'room__section-title';
    title.append(count);
    const actions = element('div');
    actions.className = 'room__section-actions';
    actions.append(toggleProfiles, add);
    head.append(title, actions);
    sectionNode.append(head, profiles, list, sharedTarget, harnessWarn);
    return sectionNode;
}

function buildFormFooter(
    t: RoomTranslate, validation: HTMLElement, meta: HTMLElement, submit: HTMLButtonElement, cancel?: () => void,
): HTMLElement {
    const footer = element('div');
    footer.className = 'room__form-footer';
    const status = element('div');
    status.className = 'room__footer-status';
    status.append(validation, meta);
    const actions = element('div');
    actions.className = 'room__actions';
    if (cancel) actions.append(button(t('room.cancel'), cancel));
    actions.append(submit);
    footer.append(status, actions);
    return footer;
}

function createAdvancedPanel(t: RoomTranslate, settings: RoomSettings, onChange: () => void): AdvancedControls {
    const speakingMode = selectOf<RoomSpeakingMode>([
        ['handoff', t('room.speakingMode.handoff')],
        ['moderator', t('room.speakingMode.moderator')],
        ['round-robin', t('room.speakingMode.round-robin')],
        ['parallel', t('room.speakingMode.parallel')],
    ], settings.speakingMode ?? 'handoff');
    const conclusionPolicy = selectOf<RoomConclusionPolicy>([
        ['any', t('room.conclusionPolicy.any')],
        ['moderator-only', t('room.conclusionPolicy.moderator-only')],
        ['turn-limit-only', t('room.conclusionPolicy.turn-limit-only')],
    ], settings.conclusionPolicy ?? 'any');
    const maxTurns = numberInput(settings.maxTurns, 1, 20);
    const budget = numberInput(toBudgetK(settings.tokenBudget), 2, 1000);
    const budgetBar = budgetPills(budget, onChange);
    const rules = textarea(settings.rules);
    rules.rows = 2;

    const details = element('details');
    details.className = 'room__advanced';
    const summary = element('summary');
    summary.className = 'room__advanced-summary';
    const title = element('span', t('room.advancedSettings'));
    title.className = 'room__advanced-title';
    const meta = element('span');
    meta.className = 'room__advanced-meta';
    summary.append(title, meta);

    const body = element('div');
    body.className = 'room__advanced-body';
    const budgetField = field(t('room.tokenBudget'), budget);
    budgetField.append(budgetBar.element);
    body.append(
        rowGrid(speakingModeField(t, speakingMode), field(t('room.conclusionPolicy'), conclusionPolicy)),
        rowGrid(field(t('room.maxTurns'), maxTurns), budgetField),
        field(t('room.rules'), rules),
    );
    details.append(summary, body);

    const sync = () => {
        budgetBar.sync();
        const modeLabel = t(`room.speakingMode.${speakingMode.value}`);
        const base = t('room.advancedSummary', {
            mode: modeLabel,
            turns: String(maxTurns.value || settings.maxTurns),
            budget: String(budget.value || toBudgetK(settings.tokenBudget)),
        });
        meta.textContent = rules.value.trim() ? `${base} · ${t('room.rulesConfigured')}` : base;
    };

    speakingMode.onchange = onChange;
    conclusionPolicy.onchange = onChange;
    maxTurns.oninput = sync;
    budget.oninput = sync;
    rules.oninput = sync;

    return {element: details, speakingMode, conclusionPolicy, maxTurns, budget, rules, sync};
}

function speakingModeField(t: RoomTranslate, select: HTMLSelectElement): HTMLElement {
    const wrap = element('div');
    wrap.className = 'room__field-wrap';
    const header = element('div');
    header.className = 'room__label-row';
    const help = element('div');
    help.className = 'room__help-box';
    help.hidden = true;
    const modes: readonly RoomSpeakingMode[] = ['handoff', 'moderator', 'round-robin', 'parallel'];
    for (const mode of modes) {
        const item = element('p');
        item.append(element('strong', `${t(`room.speakingMode.${mode}`)}：`), document.createTextNode(t(`room.speakingMode.${mode}.desc`)));
        help.append(item);
    }
    const toggle = button('?', () => {
        help.hidden = !help.hidden;
        toggle.setAttribute('aria-expanded', String(!help.hidden));
    });
    toggle.className = 'room__help-btn';
    toggle.title = t('room.speakingMode.help');
    toggle.setAttribute('aria-label', t('room.speakingMode.help'));
    toggle.setAttribute('aria-expanded', 'false');
    header.append(element('span', t('room.speakingMode')), toggle);
    wrap.append(header, select, help);
    return wrap;
}

function presetBar(templates: readonly RoomTemplate[], onPick: (template: RoomTemplate) => void): HTMLElement {
    const wrap = element('div');
    wrap.className = 'room__presets';
    const description = element('p');
    description.className = 'room__preset-desc';
    description.hidden = true;

    const selectPreset = (btn: HTMLButtonElement, preset: RoomTemplate, activateGroup?: () => void) => {
        activateGroup?.();
        wrap.querySelector('[aria-pressed="true"]')?.setAttribute('aria-pressed', 'false');
        btn.setAttribute('aria-pressed', 'true');
        description.textContent = preset.description ?? '';
        description.hidden = !preset.description;
        onPick(preset);
    };

    const makeButton = (preset: RoomTemplate, activateGroup?: () => void) => {
        const btn = button(preset.name, () => selectPreset(btn, preset, activateGroup));
        btn.className = 'room__preset';
        btn.dataset.template = preset.id;
        btn.setAttribute('aria-pressed', 'false');
        if (preset.description) btn.title = preset.description;
        return btn;
    };

    if (templates.some(item => item.group)) {
        appendGroupedPresets(wrap, templates, makeButton);
    } else {
        const list = element('div');
        list.className = 'room__preset-group-items';
        for (const preset of templates) list.append(makeButton(preset));
        wrap.append(list);
    }
    wrap.append(description);
    return wrap;
}

function appendGroupedPresets(
    wrap: HTMLElement,
    templates: readonly RoomTemplate[],
    makeButton: (preset: RoomTemplate, activateGroup?: () => void) => HTMLButtonElement,
): void {
    const groups = new Map<string, RoomTemplate[]>();
    for (const preset of templates) {
        const key = preset.group ?? '';
        const bucket = groups.get(key) ?? [];
        bucket.push(preset);
        groups.set(key, bucket);
    }
    const tabs = element('div');
    tabs.className = 'room__preset-tabs';
    tabs.setAttribute('role', 'tablist');
    const grid = element('div');
    grid.className = 'room__preset-groups';
    const entries: Array<{tab: HTMLButtonElement; row: HTMLElement}> = [];

    const activate = (targetIndex: number) => {
        entries.forEach((entry, index) => {
            const active = index === targetIndex;
            entry.tab.setAttribute('aria-selected', String(active));
            entry.tab.dataset.active = String(active);
            entry.row.hidden = !active;
        });
    };

    let idx = 0;
    for (const [label, items] of groups) {
        const groupIndex = idx++;
        const tab = button(label, () => activate(groupIndex));
        tab.className = 'room__preset-tab';
        tab.setAttribute('role', 'tab');
        const row = element('div');
        row.className = 'room__preset-group';
        const list = element('div');
        list.className = 'room__preset-group-items';
        for (const preset of items) list.append(makeButton(preset, () => activate(groupIndex)));
        row.append(list);
        tabs.append(tab);
        grid.append(row);
        entries.push({tab, row});
    }
    activate(0);
    wrap.append(tabs, grid);
}

function budgetPills(inputNode: HTMLInputElement, onChange: () => void): {element: HTMLElement; sync(): void} {
    const bar = element('div');
    bar.className = 'room__pills';
    const buttons = budgetPresetsK.map(value => {
        const btn = button(`${value}k`, () => {
            inputNode.value = String(value);
            onChange();
        });
        btn.className = 'room__pill';
        bar.append(btn);
        return {value, btn};
    });
    const sync = () => {
        const current = inputNode.valueAsNumber;
        for (const {value, btn} of buttons) btn.dataset.active = String(current === value);
    };
    return {element: bar, sync};
}

function validateMembers(
    t: RoomTranslate,
    rows: MemberRowHandle[], members: RoomMember[], mode: RoomSpeakingMode, policy: RoomConclusionPolicy,
): string {
    const counts = new Map<string, number>();
    for (const member of members) {
        const k = member.alias.toLowerCase();
        if (k) counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    let hasAliasError = false;
    rows.forEach((row, index) => {
        const alias = members[index].alias;
        let msg = '';
        if (!aliasPattern.test(alias) || alias.toLowerCase() === 'user') msg = t('room.validation.aliasFormat');
        else if (alias && (counts.get(alias.toLowerCase()) ?? 0) > 1) msg = t('room.validation.aliasDuplicate');
        row.setAliasError(msg);
        if (msg) hasAliasError = true;
    });
    const moderators = members.filter(member => member.role === 'moderator').length;
    if (moderators > 1) return t('room.validation.moderatorUnique');
    if ((mode === 'moderator' || policy === 'moderator-only') && moderators !== 1) return t('room.validation.moderatorRequired');
    if (rows.some(row => !row.hasTarget())) return t('room.validation.targetRequired');
    if (rows.some(row => !row.hasModel())) return t('room.error.ROOM_MODEL_UNAVAILABLE');
    return hasAliasError ? t('room.error.ROOM_MEMBER_INVALID') : '';
}

function resolveFirstSpeakerIndex(members: RoomMember[], mode: RoomSpeakingMode): number {
    if (mode === 'moderator') {
        const mod = members.findIndex(member => member.role === 'moderator');
        if (mod >= 0) return mod;
    }
    if (mode === 'parallel') {
        const participant = members.findIndex(member => member.role !== 'moderator');
        if (participant >= 0) return participant;
    }
    return 0;
}

function nextAlias(base: string, existing: string[]): string {
    const clean = base.replace(/_\d+$/, '').slice(0, 20) || 'agent';
    const taken = new Set(existing.map(item => item.toLowerCase()));
    for (let i = 2; i < 99; i++) {
        const candidate = `${clean}_${i}`;
        if (!taken.has(candidate.toLowerCase())) return candidate;
    }
    return clean;
}

function rowGrid(...children: HTMLElement[]): HTMLDivElement {
    const grid = element('div');
    grid.className = 'room__row';
    grid.append(...children);
    return grid;
}

function selectOf<T extends string>(options: readonly [T, string][], current: T): HTMLSelectElement {
    const select = element('select');
    for (const [value, label] of options) select.append(option(value, label));
    select.value = current;
    return select;
}

function numberInput(value: number, min: number, max: number): HTMLInputElement {
    const node = input(String(value), 'number');
    node.min = String(min);
    node.max = String(max);
    node.required = true;
    return node;
}
