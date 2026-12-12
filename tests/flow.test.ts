import { afterEach, expect, it, vi } from 'vitest';
import { createFlowView, createOperationLedger, type FlowOptions, type FlowSnapshot, type FlowView } from '../src/flow';

const views: FlowView[] = [];
afterEach(async () => { for (const view of views.splice(0)) await view.destroy().catch(() => {}); document.body.replaceChildren(); });
function fixture(actions: FlowOptions['actions'] = {}) {
    let snapshot: FlowSnapshot = { flowId: 'flow', viewId: 'binding', revision: 0, graphRevision: 9,
        title: 'Flow', loading: false, allowed: ['run', 'cancel', 'updateNode', 'addNode', 'connect'], edges: [],
        nodes: [{ id: 'node', revision: 4, type: 'host-node', name: 'First', config: { prompt: 'A' },
            position: { x: 20, y: 30 }, inputs: [{ id: 'in', label: 'Input' }], outputs: [{ id: 'out', label: 'Output' }] }],
        nodeTypes: [{ id: 'host-node', label: 'Host node', fields: [{ id: 'prompt', label: 'Prompt', kind: 'text' }] }] };
    const listeners = new Set<() => void>(), operations = createOperationLedger();
    const source = { getSnapshot: () => snapshot, subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; } };
    const host = document.createElement('div'); document.body.append(host);
    const options: FlowOptions = { source, operations, actions: { reconcile: async operationId => ({ status: 'accepted', operationId }), ...actions } };
    return { host, operations, source, listeners, options,
        async open(extra: Partial<FlowOptions> = {}) { const view = await createFlowView(host, { ...options, ...extra }); views.push(view); return view; },
        publish(update: Partial<FlowSnapshot>) { snapshot = { ...snapshot, ...update, revision: snapshot.revision + 1 }; listeners.forEach(listener => listener()); },
    };
}
function click(host: HTMLElement, action: string) { host.querySelector<HTMLButtonElement>(`[data-flow-action="${action}"]`)!.click(); }

it.each(['submitting', 'unknown'] as const)('cancels a known execution independently of a %s startup receipt', async status => {
    const cancel = vi.fn(async (_ref, context) => ({status: 'unknown' as const, operationId: context.operationId, message: 'Waiting for confirmation'}));
    const host = fixture({cancel});
    await host.operations.register({context: {viewId: 'binding', operationId: 'startup'}, conversationId: 'flow',
        kind: 'flow.run', input: 9, status});
    host.publish({execution: {executionRef: 'known-execution', state: 'running', nodes: {}}});
    await host.open(); click(host.host, 'cancel');
    await vi.waitFor(() => expect(cancel).toHaveBeenCalledOnce());
    expect(cancel.mock.calls[0][0]).toBe('known-execution');
    await vi.waitFor(() => expect(host.operations.getSnapshot().find(record => record.kind === 'flow.cancel')?.status).toBe('unknown'));
    click(host.host, 'cancel'); expect(cancel).toHaveBeenCalledOnce();
    host.publish({execution: {executionRef: 'different-execution', state: 'running', nodes: {}}});
    click(host.host, 'cancel'); await vi.waitFor(() => expect(cancel).toHaveBeenCalledTimes(2));
    expect(cancel.mock.calls[1][0]).toBe('different-execution');
});

it('uses the node revision captured when its inspector was opened', async () => {
    const updateNode = vi.fn(async (_target, _change, context) => ({ status: 'rejected' as const, operationId: context.operationId, code: 'CONFLICT', message: 'Changed in another window' }));
    const host = fixture({ updateNode }), view = await host.open(); view.selectNode('node');
    host.publish({ nodes: [{ ...host.source.getSnapshot().nodes[0], revision: 5, name: 'Other window' }] });
    const form = host.host.querySelector<HTMLFormElement>('.llm-flow__form')!;
    form.querySelector<HTMLInputElement>('[name="prompt"]')!.value = 'B'; form.dispatchEvent(new Event('submit', { cancelable: true }));
    await vi.waitFor(() => expect(updateNode).toHaveBeenCalledOnce());
    expect(updateNode.mock.calls[0][0]).toEqual({ nodeId: 'node', expectedRevision: 4 });
    await vi.waitFor(() => expect(host.host.textContent).toContain('Changed in another window'));
});
it('keeps graph revision separate from streaming run state', async () => {
    const run = vi.fn(async (_revision, context) => ({ status: 'accepted' as const, operationId: context.operationId }));
    const host = fixture({ run }); await host.open();
    host.publish({ execution: { executionRef: 'task', state: 'running', nodes: { node: { state: 'running', output: 'delta' } } } });
    click(host.host, 'run'); await vi.waitFor(() => expect(run).toHaveBeenCalledOnce()); expect(run.mock.calls[0][0]).toBe(9);
});
it('captures the execution identity rather than cancelling whichever task is now active', async () => {
    const cancel = vi.fn(async (_ref, context) => ({ status: 'rejected' as const, operationId: context.operationId, code: 'STALE', message: 'Old task' }));
    const host = fixture({ cancel }); await host.open();
    host.publish({ execution: { executionRef: 'old', state: 'running', nodes: {} } });
    const oldButton = host.host.querySelector<HTMLButtonElement>('[data-flow-action="cancel"]')!;
    host.publish({ execution: { executionRef: 'new', state: 'running', nodes: {} } }); oldButton.click();
    await vi.waitFor(() => expect(cancel).toHaveBeenCalledOnce()); expect(cancel.mock.calls[0][0]).toBe('old');
});
it('retains unknown operations across re-opening and never automatically repeats a run', async () => {
    const run = vi.fn(async (_revision, context) => ({ status: 'unknown' as const, operationId: context.operationId, message: '?' }));
    const host = fixture({ run }), first = await host.open(); click(host.host, 'run');
    await vi.waitFor(() => expect(host.operations.getSnapshot()[0]?.status).toBe('unknown'));
    await first.destroy(); host.publish({ viewId: 'new-binding' }); const second = await host.open(); click(host.host, 'run');
    await vi.waitFor(() => expect(host.host.textContent).toContain('awaiting reconciliation'));
    expect(run).toHaveBeenCalledOnce(); await second.reconcile(host.operations.getSnapshot()[0].context.operationId);
    expect(host.operations.getSnapshot()[0].status).toBe('accepted');
});
it('connects registered ports without interpreting host node type IDs', async () => {
    const connect = vi.fn(async (_edge, context) => ({ status: 'accepted' as const, operationId: context.operationId }));
    const host = fixture({ connect }); await host.open();
    host.host.querySelector<HTMLButtonElement>('[data-port-side="outputs"]')!.click();
    host.host.querySelector<HTMLButtonElement>('[data-port-side="inputs"]')!.click();
    await vi.waitFor(() => expect(connect).toHaveBeenCalledOnce());
    expect(connect.mock.calls[0][0]).toEqual({ from: { nodeId: 'node', portId: 'out' }, to: { nodeId: 'node', portId: 'in' }, expectedGraphRevision: 9 });
});
it('releases subscriptions and the toolbar even if the inspector cleanup throws', async () => {
    const host = fixture(), toolbar = vi.fn(), inspector = vi.fn(() => { throw new Error('Inspector cleanup'); });
    const view = await host.open({ mountToolbar: () => ({ destroy: toolbar }), mountInspector: () => ({ destroy: inspector }) });
    view.selectNode('node'); await expect(view.destroy()).rejects.toBeInstanceOf(AggregateError);
    expect(toolbar).toHaveBeenCalledOnce(); expect(inspector).toHaveBeenCalledOnce(); expect(host.listeners.size).toBe(0); expect(host.host.children).toHaveLength(0);
});
it('renders an inert read-only view when no mutating callbacks exist', async () => {
    const host = fixture(), view = await host.open({ actions: {} }); view.selectNode('node');
    expect(host.host.querySelector('[data-flow-action="run"]')).toBeNull();
    expect(host.host.querySelector<HTMLButtonElement>('.llm-flow__palette button')!.disabled).toBe(true);
    expect(host.host.querySelector<HTMLButtonElement>('.llm-flow__form button')!.disabled).toBe(true);
});

it('exposes reconciliation for a submitting operation recovered after a crash', async () => {
    const run = vi.fn(async (_revision, context) => ({ status: 'accepted' as const, operationId: context.operationId }));
    const host = fixture({ run });
    await host.operations.register({ context: { viewId: 'expired', operationId: 'crashed-run' }, conversationId: 'flow',
        kind: 'flow.run', input: 9, status: 'submitting' });
    await host.open();
    const control = [...host.host.querySelectorAll('button')].find(button => button.textContent === '核对操作')!;
    expect(control).toBeDefined(); control.click();
    await vi.waitFor(() => expect(host.operations.getSnapshot()[0].status).toBe('accepted'));
    click(host.host, 'run'); await vi.waitFor(() => expect(run).toHaveBeenCalledOnce());
});

it('uses the acknowledged node snapshot for successive inspector saves', async () => {
    const host = fixture({ updateNode: async (target, change, context) => {
        host.publish({ nodes: [{ ...host.source.getSnapshot().nodes[0], ...change, revision: target.expectedRevision + 1 }] });
        return { status: 'accepted', operationId: context.operationId };
    } });
    const update = vi.spyOn(host.options.actions, 'updateNode'); const view = await host.open(); view.selectNode('node');
    const save = (value: string) => {
        const form = host.host.querySelector<HTMLFormElement>('.llm-flow__form')!;
        form.querySelector<HTMLInputElement>('[name="prompt"]')!.value = value;
        form.dispatchEvent(new Event('submit', { cancelable: true }));
    };
    save('B'); await vi.waitFor(() => expect(host.operations.getSnapshot()[0]?.status).toBe('accepted'));
    await vi.waitFor(() => expect(host.host.querySelector<HTMLInputElement>('[name="prompt"]')?.value).toBe('B'));
    save('C'); await vi.waitFor(() => expect(update).toHaveBeenCalledTimes(2));
    expect(update.mock.calls.map(call => call[0].expectedRevision)).toEqual([4, 5]);
    expect(host.source.getSnapshot().nodes[0].config.prompt).toBe('C');
});

it('waits for the saved node projection without rebasing an unsaved external edit', async () => {
    const updateNode = vi.fn(async (_target, _change, context) => ({ status: 'accepted' as const, operationId: context.operationId }));
    const host = fixture({ updateNode }), view = await host.open(); view.selectNode('node');
    const form = host.host.querySelector<HTMLFormElement>('.llm-flow__form')!;
    form.querySelector<HTMLInputElement>('[name="prompt"]')!.value = 'B'; form.dispatchEvent(new Event('submit', { cancelable: true }));
    expect(form.querySelector<HTMLInputElement>('[name="prompt"]')!.disabled).toBe(true);
    await vi.waitFor(() => expect(host.operations.getSnapshot()[0]?.status).toBe('accepted'));
    await vi.waitFor(() => expect(host.host.querySelector('.llm-flow__form')).toBeNull());
    host.publish({ nodes: [{ ...host.source.getSnapshot().nodes[0], revision: 5, config: { prompt: 'B' } }] });
    expect(host.host.querySelector<HTMLInputElement>('[name="prompt"]')!.value).toBe('B');
    host.host.querySelector<HTMLInputElement>('[name="prompt"]')!.value = 'local unsaved';
    host.publish({ nodes: [{ ...host.source.getSnapshot().nodes[0], revision: 6, config: { prompt: 'other window' } }] });
    expect(host.host.querySelector<HTMLInputElement>('[name="prompt"]')!.value).toBe('local unsaved');
});

it('allows continued editing after an accepted no-op without requiring a new node revision', async () => {
    const host = fixture({ updateNode: async (_target, _change, context) => ({ status: 'accepted', operationId: context.operationId }) });
    const view = await host.open(); view.selectNode('node');
    const form = host.host.querySelector<HTMLFormElement>('.llm-flow__form')!;
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    await vi.waitFor(() => expect(host.host.querySelector('.llm-flow__form')).not.toBe(form));
    expect(host.host.querySelector<HTMLInputElement>('[name="prompt"]')!.disabled).toBe(false);
    expect(host.source.getSnapshot().nodes[0].revision).toBe(4);
});

it('does not reopen an old inspector when its save finishes after a selection change', async () => {
    let finish!: () => void;
    const host = fixture({ updateNode: async (_target, _change, context) => {
        await new Promise<void>(resolve => { finish = resolve; }); return { status: 'accepted', operationId: context.operationId };
    } });
    host.publish({ nodes: [...host.source.getSnapshot().nodes, { ...host.source.getSnapshot().nodes[0], id: 'other', config: { prompt: 'Other node' } }] });
    const view = await host.open(); view.selectNode('node');
    host.host.querySelector<HTMLFormElement>('.llm-flow__form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await vi.waitFor(() => expect(finish).toBeDefined()); view.selectNode('other'); finish();
    await vi.waitFor(() => expect(host.operations.getSnapshot()[0]?.status).toBe('accepted'));
    expect(host.host.querySelector<HTMLInputElement>('[name="prompt"]')!.value).toBe('Other node');
});

it.each(['missing', 'throws'])('starts a Flow without native UUID (%s)', async mode => {
    const original = globalThis.crypto;
    vi.stubGlobal('crypto', {getRandomValues: original.getRandomValues.bind(original),
        ...(mode === 'throws' ? {randomUUID: () => {throw new Error('Unavailable native UUID');}} : {})});
    try {
        const run = vi.fn(async (_revision, context) => ({status: 'accepted' as const, operationId: context.operationId}));
        const host = fixture({run}); await host.open(); click(host.host, 'run');
        await vi.waitFor(() => expect(run).toHaveBeenCalledOnce());
        expect(run.mock.calls[0][1].operationId).toMatch(/^[\da-f]{8}-[\da-f-]{27}$/i);
    } finally {vi.unstubAllGlobals();}
});

it.each(['accepted', 'rejected', 'unknown'] as const)('does not rerun when persistence already knows the Flow operation is %s', async status => {
    const run = vi.fn(), host = fixture({run});
    const operations = createOperationLedger({save: async records => records.map(record => ({...record, status}))});
    await host.open({operations}); click(host.host, 'run');
    await vi.waitFor(() => expect(operations.getSnapshot()[0]?.status).toBe(status));
    expect(run).not.toHaveBeenCalled();
});

it('keeps graph gestures, focused controls and reconciliation rows stable during execution bursts', async () => {
    const updateNode = vi.fn(async (_target, _change, context) => ({status: 'accepted' as const, operationId: context.operationId}));
    const host = fixture({updateNode, run: vi.fn()}), view = await host.open();
    const {nodes, edges} = host.source.getSnapshot();
    const execution = {executionRef: 'task', state: 'running' as const, nodes: {node: {state: 'running'}}};
    host.publish({execution});
    const title = host.host.querySelector<HTMLButtonElement>('[data-graph-heading]')!;
    const output = host.host.querySelector('.llm-flow__output')!;
    const pointer = (target: EventTarget, type: string, x: number) =>
        target.dispatchEvent(new MouseEvent(type, {bubbles: true, button: 0, clientX: x}));
    title.focus(); title.click(); pointer(title, 'pointerdown', 0); pointer(window, 'pointermove', 20);
    const observer = new MutationObserver(() => {});
    observer.observe(host.host, {childList: true, attributes: true, subtree: true});
    for (let i = 0; i < 500; i++) host.publish({nodes: [...nodes], edges: [...edges], execution: {...execution, output: i}});
    expect(observer.takeRecords().filter(record => record.target !== output)).toHaveLength(0);
    observer.disconnect(); expect(document.activeElement).toBe(title); expect(output.textContent).toContain('499');
    host.publish({execution: {...execution, nodes: {node: {state: 'succeeded'}}}});
    expect(host.host.querySelector('.dag-node__state')?.textContent).toBe('succeeded');
    pointer(window, 'pointerup', 20); await vi.waitFor(() => expect(updateNode).toHaveBeenCalledOnce());
    expect(updateNode.mock.calls[0].slice(0, 2)).toEqual([{nodeId: 'node', expectedRevision: 4}, {position: {x: 40, y: 30}}]);
    host.publish({execution: undefined}); expect(host.host.querySelector('.dag-node__state')).toBeNull();
    view.selectNode('node'); expect(host.host.querySelector('[data-graph-heading]')).toBe(title);
});

it('pauses snapshot reads while inactive and restores the latest graph and ledger together', async () => {
    const host = fixture(), read = vi.spyOn(host.source, 'getSnapshot'), view = await host.open();
    const [node] = read.mock.results[0].value.nodes;
    view.setActive(true); view.setActive(false);
    host.publish({nodes: [{...node, name: 'Updated', revision: 5}]});
    await host.operations.register({context: {viewId: 'binding', operationId: 'save'}, conversationId: 'flow',
        kind: 'flow.save', input: 9, status: 'unknown', message: 'Pending save'});
    expect(read).toHaveBeenCalledOnce(); expect(host.host.textContent).not.toContain('Pending save');
    view.setActive(true);
    expect(read).toHaveBeenCalledTimes(2); expect(host.host.textContent).toContain('Pending save');
    expect(host.host.querySelector('[data-graph-heading]')?.textContent).toBe('Updated');
});
