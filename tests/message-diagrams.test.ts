import {afterEach, expect, it, vi} from 'vitest';
import {DisclosureController} from '../src/disclosure';
import type {RenderContext} from '../src/contracts';
import {PartView} from '../src/parts';

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    document.body.replaceChildren();
});

it.each(['complete', 'streaming'] as const)('renders Mermaid in %s Markdown', async state => {
    vi.useFakeTimers();
    vi.stubGlobal('matchMedia', () => ({matches: false, addEventListener() {}, removeEventListener() {}}));
    const run = vi.fn(async ({nodes}: {nodes: NodeListOf<Element>}) => {
        for (const node of nodes) node.innerHTML = '<svg></svg>';
    });
    vi.stubGlobal('mermaid', {run, initialize: vi.fn()});
    const view = new PartView({}, key => key, () => {}, new DisclosureController(document.body));
    document.body.append(view.element);
    try {
        view.update({id: 'diagram', kind: 'markdown', text: '```mermaid\nflowchart TD\nA --> B\n```'},
            {message: {state}} as RenderContext);
        await view.whenRendered();
        await vi.advanceTimersByTimeAsync(150);
        expect(view.element.querySelector('svg')).toBeTruthy();
    } finally {
        await view.destroy();
    }
});
