import {SelectPicker} from './select-picker';
import type {PopupPanelOptions} from './popup-panel';
import type {CallTargetCatalog, CallTargetChoice, CallTargetRef, ComposerInputContract} from './contracts';
import type {Translate} from './i18n';
import {element} from './dom';

/** Only the host's published catalog can turn a selected row into an executable target. */
export class ComposerTargets {
    readonly element = element('div', 'llm-chat__selectors');
    private readonly select = element('select');
    private readonly feedback = element('p', 'llm-chat__target-notice');
    private catalog?: CallTargetCatalog;
    private selected?: CallTargetRef;
    private chosen?: CallTargetChoice;
    private lastSignature?: string;
    private readonly picker: SelectPicker;
    private readonly caption = element('span', 'llm-chat__selector-label');
    constructor(private readonly t: Translate, private readonly changed: (target: CallTargetRef) => void, options: PopupPanelOptions = {}) {
        const label = element('label'); this.caption.textContent = t('callTarget'); label.append(this.caption); this.select.dataset.callTarget = '';
        this.select.setAttribute('aria-label', t('callTarget')); this.picker = new SelectPicker(this.select, t('callTarget'), {minWidth: 360, variant: 'targets', ...options, groupFilterLabel: t('allChoices'), maxVisible: Number.POSITIVE_INFINITY});
        label.append(this.select, this.picker.trigger); this.element.append(label, this.feedback);
        this.element.hidden = true;
        this.select.addEventListener('change', () => {
            const choice = this.catalog?.entries.find(entry => entry.id === this.select.value);
            if (choice) this.changed({...choice.target});
        });
    }
    update(catalog?: CallTargetCatalog, target?: CallTargetRef): void {
        if (catalog === this.catalog && sameCallTarget(target, this.selected)) return;
        this.catalog = catalog; this.selected = target;
        const hidden = !catalog;
        if (this.element.hidden !== hidden) this.element.hidden = hidden;
        this.chosen = catalog?.entries.find(entry => sameCallTarget(entry.target, target));
        if (!catalog) {this.lastSignature = undefined; this.picker.hide(); return;}
        this.label(catalog.label ?? this.t('callTarget'));
        if (!target && catalog.autoSelectFirst !== false && catalog.entries.length) {this.changed({...catalog.entries[0].target}); return;}
        this.syncOptions(catalog, this.chosen);
    }
    private label(text: string): void {
        if (this.caption.textContent !== text) this.caption.textContent = text;
        if (this.picker.trigger.getAttribute('aria-label') !== text) this.picker.trigger.setAttribute('aria-label', text);
        if (this.select.getAttribute('aria-label') !== text) this.select.setAttribute('aria-label', text);
    }
    private syncOptions(catalog: CallTargetCatalog, chosen?: CallTargetChoice): void {
        const signature = JSON.stringify({
            chosen: chosen?.id ?? '',
            loading: !!catalog.loading,
            message: catalog.message ?? '',
            entries: catalog.entries.map(entry => [entry.id, entry.label, entry.group ?? '', entry.icon ?? '', entry.description ?? '']),
        });
        if (signature === this.lastSignature) return;
        this.lastSignature = signature;
        this.render(catalog, chosen);
    }
    private render(catalog: CallTargetCatalog, chosen?: CallTargetChoice): void {
        this.select.replaceChildren();
        if (!chosen) {const option = element('option', undefined, this.t('chooseTarget')); option.value = ''; option.disabled = true; this.select.append(option);}
        const groups = new Map<string, HTMLOptGroupElement>();
        for (const entry of catalog.entries) {
            const option = element('option', undefined, entry.label); option.value = entry.id;
            if (entry.icon) option.dataset.icon = entry.icon; if (entry.description) option.dataset.description = entry.description;
            if (!entry.group) {this.select.append(option); continue;}
            let group = groups.get(entry.group);
            if (!group) {group = element('optgroup'); group.label = entry.group; groups.set(entry.group, group); this.select.append(group);}
            group.append(option);
        }
        this.select.value = chosen?.id ?? ''; this.select.disabled = catalog.loading || !catalog.entries.length;
        const feedbackText = catalog.message ?? '';
        if (this.feedback.textContent !== feedbackText) this.feedback.textContent = feedbackText;
        this.picker.update();
    }
    get target(): CallTargetRef | undefined {return this.chosen && {...this.chosen.target};}
    get contract(): ComposerInputContract | undefined {
        const choice = this.chosen;
        return choice?.inputContract && {...choice.inputContract, targetId: choice.id, target: {...choice.target}};
    }
    get enabled(): boolean {return this.catalog !== undefined;}
    issue(): string | undefined {
        if (!this.catalog) return;
        return this.catalog.error ?? (this.catalog.loading ? this.t('loading') : !this.catalog.entries.length ? this.t('noTargets') : !this.chosen ? this.t(this.selected ? 'changedTarget' : 'chooseTarget') : undefined);
    }
    hide(): void {this.picker.hide();}
    destroy(): void {this.picker.destroy();}
}

export function sameCallTarget(left?: CallTargetRef, right?: CallTargetRef): boolean {
    return !left || !right ? left === right : left.kind === right.kind && left.id === right.id
        && left.version === right.version && left.digest === right.digest;
}
