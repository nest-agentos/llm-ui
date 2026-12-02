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
    const view = new PartView({onError: error => { throw error; }}, key => key, () => {}, new DisclosureController(document.body));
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

it.each([
    ['plantuml', 'complete'],
    ['puml', 'streaming'],
] as const)('renders a %s image in %s Markdown and restores source on failure', async (language, state) => {
    const view = new PartView({onError: error => { throw error; }}, key => key, () => {}, new DisclosureController(document.body));
    const source = '@startuml\nAlice -> Bob: Hello\n@enduml';
    document.body.append(view.element);
    try {
        view.update({id: 'diagram', kind: 'markdown', text: `\`\`\`${language}\n${source}\n\`\`\``},
            {message: {state}} as RenderContext);
        await view.whenRendered();
        const image = view.element.querySelector('img');
        expect(image?.src).toMatch(/^https:\/\/www\.plantuml\.com\/plantuml\/svg\/~h[0-9a-f]+$/);
        image!.dispatchEvent(new Event('error'));
        expect(view.element.querySelector('pre code')?.textContent?.trim()).toBe(source);
    } finally {
        await view.destroy();
    }
});
