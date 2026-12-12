import type {ComposerCommand} from './contracts';
import {commandCompletionQuery, parseCommand} from './commands';
import {PopupPanel, type PopupItem} from './popup-panel';
import type {Translate} from './i18n';

/** Command semantics stay here; all candidate UI uses the shared popup. */
export class CommandPicker {
    private commands?: readonly ComposerCommand[];
    private chosen?: {id: string; revision: number; name: string};
    private active = true;
    private panel?: PopupPanel;
    private readonly blur = () => this.panel?.hide();
    constructor(private readonly input: HTMLTextAreaElement, private readonly insert: (text: string) => void, private readonly t: Translate,
        private readonly local: readonly {name: string; description: string}[]) {
        this.input.addEventListener('blur', this.blur);
    }
    update(commands?: readonly ComposerCommand[]): void {
        if (commands === this.commands) return;
        const previous = this.commands;
        this.commands = commands;
        if (!this.panel?.isVisible) return;
        if (commands && previous?.length === commands.length && previous.every((item, index) => sameCandidate(item, commands[index]))) return;
        this.panel.updateItems(this.items());
    }
    refresh(): void {
        const query = commandCompletionQuery(this.input.value);
        if (!this.hasChosen(this.input.value)) this.chosen = undefined;
        if (!this.active || query === undefined) {this.panel?.hide(); return;}
        if (this.panel?.isVisible) {this.panel.filter(query); return;}
        this.panel ??= new PopupPanel(this.input, {variant: 'slash', maxVisible: 30,
            translate: (key, parameters) => this.t(key as Parameters<Translate>[0], parameters)});
        this.panel.element.dataset.chatCommands = '';
        this.panel.show(this.items(), {onSelect: item => this.choose(item.id)}, query);
    }
    private items(): PopupItem[] {
        const host = this.commands?.filter(command => !command.disabled) ?? [];
        return [
            ...this.local.map(({name, description}) => ({id: name, description,
                label: host.some(command => command.name === name) ? `/${name} · ${this.t('localCommandSource')}` : '/' + name})),
            ...host.map(command => ({id: 'host:' + command.id, label: `/${command.name} · ${command.source.label}`,
                description: command.description, shortcut: command.argumentHint})),
        ];
    }
    private choose(id: string): void {
        const command = this.commands?.find(command => 'host:' + command.id === id && !command.disabled);
        const name = command?.name ?? this.local.find(command => command.name === id)?.name;
        if (!name) return;
        this.chosen = command && {id: command.id, revision: command.revision, name};
        this.insert('/' + name + ' '); this.panel?.hide(); this.input.focus();
    }
    hasChosen(text: string): boolean {return !!this.chosen && parseCommand(text)?.name === this.chosen.name;}
    key(event: KeyboardEvent): boolean {return this.panel?.handleKeyDown(event) ?? false;}
    resolve(text: string): {command: ComposerCommand; arguments: string} | undefined {
        const parsed = parseCommand(text); if (!parsed) return;
        const rows = this.commands?.filter(command => command.name === parsed.name && !command.disabled) ?? [];
        const target = this.chosen?.name === parsed.name ? rows.find(row => row.id === this.chosen!.id && row.revision === this.chosen!.revision)
            : rows.length === 1 ? rows[0] : undefined;
        if (!target) throw new Error(rows.length > 1 ? this.t('commandAmbiguous') : this.t('commandUnavailable'));
        return {command: target, arguments: parsed.arguments};
    }
    setActive(active: boolean): void {this.active = active; if (!active) this.panel?.hide();}
    reset(): void {this.chosen = undefined; this.commands = undefined; this.panel?.hide();}
    destroy(): void {this.panel?.destroy(); this.panel = undefined; this.input.removeEventListener('blur', this.blur);}
}

function sameCandidate(a: ComposerCommand, b: ComposerCommand): boolean {
    return a.id === b.id && a.revision === b.revision && a.name === b.name && a.disabled === b.disabled
        && a.source.label === b.source.label && a.description === b.description && a.argumentHint === b.argumentHint;
}
