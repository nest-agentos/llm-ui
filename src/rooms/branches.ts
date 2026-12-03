import type {RoomPresentation} from './host';
import type {RoomArtifact, RoomBranchSummary, RoomView} from './models';
import {button, element, input} from './controls';

const branchSvg = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="4.5" cy="3.5" r="1.75"/><circle cx="11.5" cy="5.5" r="1.75"/><circle cx="4.5" cy="12.5" r="1.75"/><path d="M4.5 5.25v5.5M11.5 7.25c0 2.5-7 1.5-7 3.5"/></svg>';

export interface RoomBranchCallbacks {
    onCreate(inheritArtifacts: boolean): Promise<boolean>;
    onSwitch(branchId: string): Promise<boolean>;
    onRename(branchId: string, name: string): Promise<boolean>;
    onDelete(branchId: string): Promise<boolean>;
    onCompare(branchId: string): Promise<RoomView | undefined>;
}

export class RoomBranchBar {
    readonly element = element('div');
    private readonly trigger: HTMLButtonElement;
    private readonly triggerName = element('span');
    private readonly triggerCount = element('span');
    private readonly menu = element('div');
    private readonly list = element('div');
    private readonly footer = element('div');
    private readonly t: RoomPresentation['translate'];
    private open = false;
    private busy = false;
    private renamingId?: string;
    private room?: RoomView;
    private comparison?: HTMLDialogElement;
    constructor(host: RoomPresentation, private readonly callbacks: RoomBranchCallbacks) {
        this.t = host.translate;
        this.element.className = 'room__branches';
        this.trigger = button('', () => this.toggle());
        this.trigger.className = 'room__branch-trigger';
        this.trigger.setAttribute('aria-haspopup', 'menu');
        this.trigger.setAttribute('aria-expanded', 'false');
        const icon = element('span');
        icon.className = 'room__branch-icon';
        icon.innerHTML = branchSvg;
        this.triggerName.className = 'room__branch-name';
        this.triggerCount.className = 'room__count';
        this.trigger.append(icon, this.triggerName, this.triggerCount);
        this.menu.className = 'room__branch-menu';
        this.menu.setAttribute('role', 'menu');
        this.menu.hidden = true;
        this.list.className = 'room__branch-list';
        this.footer.className = 'room__branch-actions';
        this.menu.append(this.list, this.footer);
        this.element.append(this.trigger, this.menu);
        document.addEventListener('pointerdown', this.onOutside);
        document.addEventListener('keydown', this.onKeydown);
    }
    update(room: RoomView): void {
        this.room = room;
        const branches = this.branchesOf(room);
        const activeId = room.activeBranchId ?? branches[0]?.id ?? 'main';
        const active = branches.find(item => item.id === activeId) ?? branches[0];
        this.busy = !!room.activeOperationId || room.reason === 'unverified';
        this.triggerName.textContent = active?.name ?? 'main';
        this.triggerCount.textContent = String(branches.length);
        this.triggerCount.hidden = branches.length <= 1;
        this.trigger.disabled = this.busy;
        this.trigger.title = this.busy ? this.t('room.branch.busyHint') : this.t('room.branch.switchHint');
        if (this.busy && this.open) this.close();
        if (this.open) this.renderMenu(room, branches, activeId);
    }
    destroy(): void {
        document.removeEventListener('pointerdown', this.onOutside);
        document.removeEventListener('keydown', this.onKeydown);
        this.comparison?.remove();
    }
    private toggle(): void {
        if (this.busy || !this.room) return;
        if (this.open) {this.close(); return;}
        this.open = true;
        this.renamingId = undefined;
        this.menu.hidden = false;
        this.trigger.setAttribute('aria-expanded', 'true');
        const branches = this.branchesOf(this.room);
        this.renderMenu(this.room, branches, this.room.activeBranchId ?? branches[0]?.id ?? 'main');
    }
    private close(): void {
        this.open = false;
        this.renamingId = undefined;
        this.menu.hidden = true;
        this.trigger.setAttribute('aria-expanded', 'false');
    }
    private onOutside = (event: Event): void => {
        if (this.open && !this.element.contains(event.target as Node)) this.close();
    };
    private onKeydown = (event: KeyboardEvent): void => {
        if (this.open && event.key === 'Escape') {this.close(); this.trigger.focus();}
    };
    private branchesOf(room: RoomView): RoomBranchSummary[] {
        return room.branches?.length ? room.branches : [{
            id: room.activeBranchId ?? 'main',
            name: 'main',
            createdAt: room.updatedAt ?? 0,
            updatedAt: room.updatedAt ?? 0,
            messageCount: room.messages.length,
            artifactCount: room.artifacts.length,
            usedTokens: room.usedTokens,
            reason: room.reason,
        }];
    }
    private renderMenu(room: RoomView, branches: RoomBranchSummary[], activeId: string): void {
        this.list.replaceChildren(...branches.map(item => this.branchRow(item, item.id === activeId, branches.length > 1)));
        const emptyBtn = button(this.t('room.branch.newEmpty'), () => {void this.run(() => this.callbacks.onCreate(false));});
        emptyBtn.className = 'room__branch-create';
        const actions: HTMLElement[] = [emptyBtn];
        if (room.artifacts.length > 0) {
            const keepBtn = button(this.t('room.branch.newWithArtifacts'), () => {void this.run(() => this.callbacks.onCreate(true));});
            keepBtn.className = 'room__branch-create';
            actions.push(keepBtn);
        }
        this.footer.replaceChildren(...actions);
    }
    private branchRow(branch: RoomBranchSummary, active: boolean, canDelete: boolean): HTMLElement {
        const row = element('div');
        row.className = 'room__branch-item';
        row.dataset.active = String(active);
        row.dataset.branchId = branch.id;
        if (this.renamingId === branch.id) {
            row.append(this.renameForm(branch));
            return row;
        }
        const select = button('', () => {
            if (active) {this.close(); return;}
            void this.run(() => this.callbacks.onSwitch(branch.id));
        });
        select.className = 'room__branch-select';
        select.setAttribute('role', 'menuitemradio');
        select.setAttribute('aria-checked', String(active));
        const label = element('span', branch.name);
        label.className = 'room__branch-item-name';
        const metaText = branch.artifactCount
            ? `${this.t('room.branch.messages', {count: String(branch.messageCount)})} · ${this.t('room.branch.artifacts', {count: String(branch.artifactCount)})}`
            : this.t('room.branch.messages', {count: String(branch.messageCount)});
        const meta = element('span', metaText);
        meta.className = 'room__branch-item-meta';
        select.append(label, meta);
        const tools = element('div');
        tools.className = 'room__branch-item-tools';
        const rename = button(this.t('room.branch.rename'), () => {
            this.renamingId = branch.id;
            if (this.room) this.renderMenu(this.room, this.branchesOf(this.room), this.room.activeBranchId ?? 'main');
        });
        tools.append(rename);
        if (!active && canDelete) {
            const compare = button(this.t('room.branch.compare'), () => {void this.compare(branch);});
            tools.prepend(compare);
        }
        if (canDelete) {
            const remove = button(this.t('room.branch.delete'), () => {void this.run(() => this.callbacks.onDelete(branch.id));});
            tools.append(remove);
        }
        row.append(select, tools);
        return row;
    }
    private async compare(branch: RoomBranchSummary): Promise<void> {
        const current = this.room;
        if (!current) return;
        const target = await this.callbacks.onCompare(branch.id);
        if (!target) return;
        this.close();
        this.comparison?.remove();
        const dialog = branchDiffDialog(this.t, current, target, branch);
        this.comparison = dialog;
        this.element.append(dialog);
        dialog.addEventListener('close', () => {
            if (this.comparison === dialog) this.comparison = undefined;
            dialog.remove();
        }, {once: true});
        if (typeof dialog.showModal === 'function') {
            try {dialog.showModal();} catch {dialog.setAttribute('open', '');}
        } else dialog.setAttribute('open', '');
    }
    private renameForm(branch: RoomBranchSummary): HTMLFormElement {
        const form = element('form');
        form.className = 'room__branch-rename';
        const field = input(branch.name);
        field.maxLength = 64;
        field.required = true;
        field.setAttribute('aria-label', this.t('room.branch.rename'));
        const save = element('button', this.t('room.save'));
        save.type = 'submit';
        const cancel = button(this.t('room.cancel'), () => {
            this.renamingId = undefined;
            if (this.room) this.renderMenu(this.room, this.branchesOf(this.room), this.room.activeBranchId ?? 'main');
        });
        form.append(field, save, cancel);
        form.onsubmit = event => {
            event.preventDefault();
            const next = field.value.trim();
            if (!next) return;
            void this.run(() => this.callbacks.onRename(branch.id, next));
        };
        queueMicrotask(() => {field.focus(); field.select();});
        return form;
    }
    private async run(work: () => Promise<boolean>): Promise<void> {
        const ok = await work();
        if (ok) this.close();
    }
}

type DiffStatus = 'added' | 'removed' | 'changed' | 'unchanged';
interface ArtifactDiff {status: DiffStatus; name: string; current?: RoomArtifact; target?: RoomArtifact}

function branchDiffDialog(t: RoomPresentation['translate'], current: RoomView, target: RoomView,
    branch: RoomBranchSummary): HTMLDialogElement {
    const dialog = element('dialog');
    dialog.className = 'room-branch-diff';
    dialog.setAttribute('aria-label', t('room.branch.compareTitle'));
    const header = element('header');
    header.className = 'room-branch-diff__header';
    header.append(element('h2', t('room.branch.compareTitle')),
        element('p', `${branchName(current)} → ${branch.name}`));
    const body = element('div');
    body.className = 'room-branch-diff__body';
    const diffs = compareArtifacts(current.artifacts, target.artifacts);
    body.append(...(['added', 'changed', 'removed', 'unchanged'] as const)
        .map(status => diffGroup(t, status, diffs.filter(item => item.status === status))));
    const actions = element('footer');
    actions.className = 'room-branch-diff__actions';
    actions.append(button(t('room.cancel'), () => dialog.close()));
    dialog.append(header, body, actions);
    return dialog;
}

function branchName(room: RoomView): string {
    return room.branches?.find(branch => branch.id === room.activeBranchId)?.name ?? room.activeBranchId ?? 'main';
}

function compareArtifacts(current: RoomArtifact[], target: RoomArtifact[]): ArtifactDiff[] {
    const currentByName = new Map(current.map(item => [item.name, item]));
    const targetByName = new Map(target.map(item => [item.name, item]));
    const names = [...new Set([...currentByName.keys(), ...targetByName.keys()])].sort((a, b) => a.localeCompare(b));
    return names.map(name => {
        const before = currentByName.get(name), after = targetByName.get(name);
        const status: DiffStatus = !before ? 'added' : !after ? 'removed'
            : before.content !== after.content || before.author !== after.author ? 'changed' : 'unchanged';
        return {status, name, current: before, target: after};
    });
}

function diffGroup(t: RoomPresentation['translate'], status: DiffStatus, items: ArtifactDiff[]): HTMLElement {
    const section = element('section');
    section.className = 'room-branch-diff__group';
    section.dataset.status = status;
    const heading = element('h3', `${t(`room.branch.diff.${status}`)} · ${items.length}`);
    heading.className = 'room-branch-diff__group-title';
    const list = element('div');
    list.className = 'room-branch-diff__list';
    list.append(...items.map(item => diffArtifact(t, item)));
    section.append(heading, list);
    return section;
}

function diffArtifact(t: RoomPresentation['translate'], item: ArtifactDiff): HTMLElement {
    const article = element('article');
    article.className = 'room-branch-diff__artifact';
    article.append(element('h4', item.name));
    const panels = element('div');
    panels.className = 'room-branch-diff__panels';
    if (item.current) panels.append(diffPanel(t('room.branch.diff.current'), item.current));
    if (item.target) panels.append(diffPanel(t('room.branch.diff.target'), item.target));
    article.append(panels);
    return article;
}

function diffPanel(label: string, artifact: RoomArtifact): HTMLElement {
    const panel = element('section');
    panel.className = 'room-branch-diff__panel';
    panel.append(element('strong', label), element('pre', artifact.content));
    return panel;
}
