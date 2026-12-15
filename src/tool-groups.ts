import {formatDateTime} from '@nestos/ui-common';
import type {MessagePart} from './contracts';
import type {DisclosureController} from './disclosure';
import type {Translate} from './i18n';
import {element} from './dom';
import {knownTime} from './message-timing';

type Tool = Extract<MessagePart, {kind: 'tool'}>;
export interface ToolGroupEntry {id: string; element: HTMLElement; tools?: readonly Tool[]; continuation?: boolean; foldReasoning?: boolean; groupId?: string; boundary?: boolean; timestamp?: number}
type Run = ToolGroupEntry | ToolGroupEntry[];
type GroupKind = 'tool' | 'reasoning';
interface Group {kind: GroupKind; root: HTMLDetailsElement; summary: HTMLElement; body: HTMLElement; members: Set<string>; release(): void}
interface Synchronization {used: Set<Group>; previous: Map<string, Group>; scope: string}

/** Tool output shares a stable disclosure within adjacency or an explicit host presentation scope. */
export class ToolOutputGroups {
    private groups = new Set<Group>();
    constructor(private readonly container: HTMLElement, private readonly t: Translate, private readonly disclosure: DisclosureController, private readonly locale?: string) {}
    sync(entries: readonly ToolGroupEntry[], scope: string): void {
        const state: Synchronization = {used: new Set(), previous: new Map(), scope};
        for (const group of this.groups) for (const id of group.members) state.previous.set(group.kind + ':' + id, group);
        this.place(this.container, this.elements(this.runs(entries), state));
        for (const group of this.groups) if (!state.used.has(group)) {group.release(); group.root.remove();}
        this.groups = state.used;
    }
    private elements(runs: readonly Run[], state: Synchronization): HTMLElement[] {
        return withEarlierReasoning(runs).map(run => {
            if (!Array.isArray(run)) return run.element;
            const kind = run[0].tools?.length ? 'tool' : 'reasoning';
            const group = run.map(row => state.previous.get(kind + ':' + row.id)).find(group => group && !state.used.has(group))
                ?? this.create(run, state.scope, kind);
            group.members = new Set(run.map(row => row.id)); state.used.add(group);
            this.summary(group, run);
            const children = kind === 'tool' ? this.elements(run, state) : run.map(row => row.element);
            this.place(group.body, children);
            return group.root;
        });
    }
    private runs(entries: readonly ToolGroupEntry[]): Run[] {
        const order: Run[] = [], keyed = new Map<string, ToolGroupEntry[]>();
        let active: ToolGroupEntry[] | undefined;
        for (const entry of entries) {
            if (entry.boundary) {keyed.clear(); active = undefined;}
            if (entry.tools?.length) {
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
        return active?.[0].groupId ? undefined : active;
    }
    private create(run: readonly ToolGroupEntry[], scope: string, kind: GroupKind): Group {
        const root = element('details', 'llm-tool-group'), summary = element('summary', 'llm-tool-group__summary'), body = element('div', 'llm-tool-group__body');
        root.dataset.groupKind = kind;
        summary.dataset.searchExclude = ''; root.append(summary, body);
        const key = (id: string) => JSON.stringify([scope, id, kind === 'tool' ? 'tool-group' : 'reasoning-group']);
        const anchor = run.find(row => this.disclosure.getState(key(row.id)) !== undefined) ?? run[0];
        const id = key(anchor.id); this.disclosure.initialState(id, true);
        return {kind, root, summary, body, members: new Set(), release: this.disclosure.register({id, element: root})};
    }
    private summary(group: Group, run: readonly ToolGroupEntry[]): void {
        const kind = group.kind;
        const tools = run.flatMap(row => row.tools ?? []);
        const time = groupTime(run, kind);
        const recorded = time === undefined ? '' : formatDateTime(new Date(time), this.locale);
        const label = kind === 'reasoning' ? this.t('earlierReasoning') : this.toolSummary(group, tools);
        const text = recorded ? label + ' · ' + recorded : label;
        if (group.summary.textContent !== text) group.summary.textContent = text;
    }
    private toolSummary(group: Group, tools: readonly Tool[]): string {
        const busy = tools.filter(tool => tool.state === 'running' || tool.state === 'pending').length;
        const failed = tools.filter(tool => tool.state === 'failed').length;
        group.root.dataset.state = busy ? 'running' : failed ? 'failed' : 'settled';
        return [this.t('toolGroupCount', {count: tools.length}), busy ? this.t('toolGroupRunning', {count: busy}) : '',
            failed ? this.t('toolGroupFailed', {count: failed}) : ''].filter(Boolean).join(' · ');
    }
    private place(parent: HTMLElement, children: readonly HTMLElement[]): void {
        let next = parent.firstElementChild;
        while (next instanceof HTMLElement && next.dataset.historyAnchor === 'start') next = next.nextElementSibling;
        for (const child of children) {if (child !== next) parent.insertBefore(child, next); next = child.nextElementSibling;}
    }
    destroy(): void {
        for (const group of this.groups) {group.release(); group.root.replaceWith(...group.body.children);}
        this.groups.clear();
    }
}

function groupTime(run: readonly ToolGroupEntry[], kind: GroupKind): number | undefined {
    for (let i = run.length - 1; i >= 0; i--) {
        const row = run[i];
        if ((kind === 'reasoning' || row.tools?.length) && knownTime(row.timestamp)) return row.timestamp;
    }
}

/** Keep the latest assistant row visible and retain the original earlier rows inside one disclosure. */
function withEarlierReasoning(runs: readonly Run[]): Run[] {
    const result: Run[] = [];
    let reasoning: ToolGroupEntry[] = [];
    const flush = () => {
        const last = reasoning.pop();
        if (reasoning.length) result.push(reasoning);
        if (last) result.push(last);
        reasoning = [];
    };
    for (const run of runs) {
        if (Array.isArray(run) || !run.foldReasoning) {flush(); result.push(run); continue;}
        if (reasoning.length && reasoning[0].groupId !== run.groupId) flush();
        reasoning.push(run);
    }
    flush();
    return result;
}
