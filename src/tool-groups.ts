import {formatDateTime} from '@nestos/ui-common';
import type {MessagePart} from './contracts';
import type {DisclosureController} from './disclosure';
import type {Translate} from './i18n';
import {element} from './dom';

type Tool = Extract<MessagePart, {kind: 'tool'}>;
export interface ToolGroupEntry {id: string; element: HTMLElement; tools?: readonly Tool[]; continuation?: boolean; groupId?: string; boundary?: boolean; reasoning?: boolean; timestamp?: number}
interface Group {root: HTMLDetailsElement; summary: HTMLElement; body: HTMLElement; members: Set<string>; kind: 'tool' | 'reasoning'; release(): void}

/** Tool output shares a stable disclosure within adjacency or an explicit host presentation scope. */
export class ToolOutputGroups {
    private groups = new Set<Group>();
    constructor(private readonly container: HTMLElement, private readonly t: Translate, private readonly disclosure: DisclosureController, private readonly locale?: string) {}
    sync(entries: readonly ToolGroupEntry[], scope: string): void {
        const used = new Set<Group>(), order: HTMLElement[] = [], previous = new Map<string, Group>();
        for (const group of this.groups) for (const id of group.members) previous.set(id, group);
        for (const run of this.runs(entries)) {
            if (!Array.isArray(run)) {order.push(run.element); continue;}
            const group = run.map(row => previous.get(row.id)).find(group => group && group.kind === (run[0].reasoning ? 'reasoning' : 'tool') && !used.has(group)) ?? this.create(run, scope);
            group.members = new Set(run.map(row => row.id)); used.add(group); order.push(group.root);
            this.summary(group, run); this.place(group.body, run.map(row => row.element));
            if (group.kind === 'reasoning') for (const details of group.body.querySelectorAll<HTMLDetailsElement>('.llm-chat__part[data-kind="reasoning"] > details')) details.open = true;
        }
        this.place(this.container, order);
        for (const group of this.groups) if (!used.has(group)) {group.release(); group.root.remove();}
        this.groups = used;
    }
    private runs(entries: readonly ToolGroupEntry[]): Array<ToolGroupEntry | ToolGroupEntry[]> {
        const order: Array<ToolGroupEntry | ToolGroupEntry[]> = [], keyed = new Map<string, ToolGroupEntry[]>();
        let active: ToolGroupEntry[] | undefined;
        for (const entry of entries) {
            if (entry.boundary) {keyed.clear(); active = undefined;}
            if (entry.reasoning) {
                keyed.clear();
                if (!active?.[0].reasoning) {active = []; order.push(active);}
                active.push(entry);
            } else if (entry.tools?.length) {
                const prior = this.previousRun(entry, keyed, active);
                const run = prior ?? [];
                if (!prior) {order.push(run); if (entry.groupId) keyed.set(entry.groupId, run);}
                run.push(entry); active = run;
            } else if (entry.continuation && active) active.push(entry);
            else {order.push(entry); active = undefined;}
        }
        return order;
    }
    private previousRun(entry: ToolGroupEntry, keyed: Map<string, ToolGroupEntry[]>, active?: ToolGroupEntry[]): ToolGroupEntry[] | undefined {
        if (entry.groupId) return keyed.get(entry.groupId);
        if (active?.[0].reasoning) return undefined;
        return active?.[0].groupId ? undefined : active;
    }
    private create(run: readonly ToolGroupEntry[], scope: string): Group {
        const kind = run[0].reasoning ? 'reasoning' : 'tool';
        const root = element('details', `llm-tool-group llm-tool-group--${kind}`), summary = element('summary', 'llm-tool-group__summary'), body = element('div', 'llm-tool-group__body');
        summary.dataset.searchExclude = ''; root.append(summary, body);
        const key = (id: string) => JSON.stringify([scope, id, `${kind}-group`]);
        const anchor = run.find(row => this.disclosure.getState(key(row.id)) !== undefined) ?? run[0];
        const id = key(anchor.id); this.disclosure.initialState(id, true);
        return {root, summary, body, kind, members: new Set(), release: this.disclosure.register({id, element: root})};
    }
    private summary(group: Group, run: readonly ToolGroupEntry[]): void {
        const tools = run.flatMap(row => row.tools ?? []);
        const busy = tools.filter(tool => tool.state === 'running' || tool.state === 'pending').length;
        const failed = tools.filter(tool => tool.state === 'failed').length;
        const label = [group.kind === 'reasoning' ? this.t('reasoning') : this.t('toolGroupCount', {count: tools.length}), busy ? this.t('toolGroupRunning', {count: busy}) : '',
            failed ? this.t('toolGroupFailed', {count: failed}) : ''].filter(Boolean).join(' · ');
        const timestamp = [...run].reverse().find(row => (group.kind === 'reasoning' || row.tools?.length) && row.timestamp !== undefined)?.timestamp;
        const time = timestamp !== undefined && Number.isFinite(timestamp) && timestamp > 0 ? formatDateTime(new Date(timestamp), this.locale) : '';
        const text = [label, time].filter(Boolean).join(' · ');
        if (group.summary.textContent !== text) group.summary.textContent = text;
        group.root.dataset.state = busy ? 'running' : failed ? 'failed' : 'settled';
    }
    private place(parent: HTMLElement, children: readonly HTMLElement[]): void {
        let next = parent.firstElementChild;
        for (const child of children) {if (child !== next) parent.insertBefore(child, next); next = child.nextElementSibling;}
    }
    destroy(): void {
        for (const group of this.groups) {group.release(); group.root.replaceWith(...group.body.children);}
        this.groups.clear();
    }
}
