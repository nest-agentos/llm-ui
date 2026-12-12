import {afterEach, expect, it, vi} from 'vitest';
import {GraphCanvas, type GraphModel, type GraphNode, type GraphEdge} from '../src/graph-canvas';

const canvases: GraphCanvas[] = [];
afterEach(() => {canvases.splice(0).forEach(canvas => canvas.destroy()); document.body.replaceChildren();});
function fixture() {
    const root = document.createElement('div'); document.body.append(root);
    const onMoveNode = vi.fn(), onConnect = vi.fn();
    const canvas = new GraphCanvas(root, {onMoveNode, onConnect}); canvases.push(canvas);
    const model: GraphModel<GraphNode, GraphEdge> = {revision: 7, zoom: 2, edges: [], nodes: [
        {id: 'a', name: 'A', position: {x: 10, y: 20}, inputs: [{id: 'in', label: 'Input'}], outputs: [{id: 'out', label: 'Output'}]},
    ]};
    canvas.render(model);
    return {root, canvas, model, onMoveNode, onConnect};
}
function pointer(target: EventTarget, type: string, x: number, y: number) {
    const event = new MouseEvent(type, {bubbles: true, button: 0, clientX: x, clientY: y});
    target.dispatchEvent(event);
}
it('commits drag coordinates in the model scale and ignores a click', () => {
    const f = fixture(), node = f.root.querySelector<HTMLElement>('[data-flow-node]')!;
    pointer(node, 'pointerdown', 0, 0); pointer(window, 'pointerup', 0, 0); expect(f.onMoveNode).not.toHaveBeenCalled();
    pointer(node, 'pointerdown', 0, 0); pointer(window, 'pointermove', 20, 40); pointer(window, 'pointerup', 20, 40);
    expect(f.onMoveNode).toHaveBeenCalledWith(f.model.nodes[0], {x: 20, y: 40});
});
it.each(['hide', 'destroy', 'render'])('cancels an in-flight drag on %s', action => {
    const f = fixture(), node = f.root.querySelector<HTMLElement>('[data-flow-node]')!;
    pointer(node, 'pointerdown', 0, 0); pointer(window, 'pointermove', 20, 40);
    if (action === 'hide') f.canvas.setActive(false);
    if (action === 'destroy') f.canvas.destroy();
    if (action === 'render') f.canvas.render(f.model);
    pointer(window, 'pointerup', 40, 80); expect(f.onMoveNode).not.toHaveBeenCalled();
});
it('captures the connection revision and cancels it when the graph changes', () => {
    const f = fixture(), output = () => f.root.querySelector<HTMLButtonElement>('[data-port="output"]')!, input = () => f.root.querySelector<HTMLButtonElement>('[data-port="input"]')!;
    output().click(); input().click();
    expect(f.onConnect).toHaveBeenCalledWith({nodeId: 'a', portId: 'out'}, {nodeId: 'a', portId: 'in'}, 7);
    output().click(); f.canvas.render({...f.model, revision: 8}); input().click(); expect(f.onConnect).toHaveBeenCalledTimes(1);
    f.canvas.setActive(false); output().click(); input().click(); expect(f.onConnect).toHaveBeenCalledTimes(1);
});

it('routes graph gestures once to the rendered model and drops stale or forbidden edge events', () => {
    const root = document.createElement('div'), select = vi.fn(), edit = vi.fn(), edgeSelect = vi.fn(), disconnect = vi.fn();
    const canvas = new GraphCanvas(root, {onSelectNode: select, onEditNode: edit, onSelectEdge: edgeSelect, onDisconnectEdge: disconnect});
    canvases.push(canvas);
    const node = {id: 'a', name: 'A', position: {x: 12, y: 40}, inputs: [], outputs: []};
    const edge = {id: 'edge', from: {nodeId: 'a', portId: 'out'}, to: {nodeId: 'a', portId: 'in'}};
    canvas.render({nodes: [node], edges: [edge]});
    const title = root.querySelector<HTMLButtonElement>('[data-graph-heading]')!, path = root.querySelector('[data-edge-id]')!;
    title.click(); pointer(title, 'dblclick', 0, 0); pointer(path, 'click', 0, 0); pointer(path, 'dblclick', 0, 0);
    expect(select).toHaveBeenCalledTimes(1); expect(select).toHaveBeenCalledWith(node);
    expect(edit).toHaveBeenCalledWith(node); expect(edgeSelect).toHaveBeenCalledWith(edge);
    const remove = (target: Element) => target.dispatchEvent(new KeyboardEvent('keydown', {key: 'Delete', bubbles: true}));
    remove(path); expect(disconnect).toHaveBeenCalledTimes(2);
    canvas.render({nodes: [{...node, name: 'B'}], edges: [edge]}, undefined, undefined, {move: false, connect: false, disconnect: false});
    remove(path); remove(root.querySelector('[data-edge-id]')!); title.click();
    expect(disconnect).toHaveBeenCalledTimes(2); expect(select).toHaveBeenCalledTimes(1);
    root.querySelector<HTMLButtonElement>('[data-graph-heading]')!.click();
    expect(select.mock.lastCall?.[0].name).toBe('B');
});

it('clears a pending pointer connection when permission is revoked without changing graph revision', () => {
    const f = fixture();
    pointer(f.root.querySelector('[data-port="output"]')!, 'pointerdown', 0, 0);
    expect(f.root.classList.contains('is-connecting')).toBe(true);
    f.canvas.render(f.model, undefined, undefined, {move: true, connect: false, disconnect: false});
    pointer(f.root.querySelector('[data-port="input"]')!, 'pointerup', 0, 0);
    expect(f.root.classList.contains('is-connecting')).toBe(false);
    expect(f.onConnect).not.toHaveBeenCalled();
});

it('resolves edge endpoints without rescanning nodes and only resets the dragged view', () => {
    const f = fixture(), size = 128;
    let reads = 0;
    const nodes = Array.from({length: size}, (_, index) => ({...f.model.nodes[0], get id() {reads++; return String(index);}}));
    const edges = nodes.map((_, index) => ({id: String(index), from: {nodeId: String(index), portId: 'out'},
        to: {nodeId: String((index + 1) % size), portId: 'in'}}));
    f.canvas.render({nodes, edges});
    expect(f.root.querySelectorAll('[data-edge-id]')).toHaveLength(size);
    expect(reads).toBeLessThan(size * 16);
    const first = f.root.querySelector<HTMLElement>('[data-flow-node="0"]')!;
    const observer = new MutationObserver(() => {});
    observer.observe(f.root.querySelector('[data-flow-node="1"]')!, {attributes: true});
    pointer(first, 'pointerdown', 0, 0); pointer(window, 'pointermove', 20, 40);
    expect(first.style.left).toBe('30px'); pointer(window, 'pointercancel', 0, 0);
    expect(first.style.left).toBe('10px'); expect(observer.takeRecords()).toHaveLength(0); observer.disconnect();
});
