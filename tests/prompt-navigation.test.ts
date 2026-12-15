import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {PromptNavigator} from '../src';

const views: PromptNavigator[] = [];
beforeEach(() => {
    vi.stubGlobal('matchMedia', () => ({matches: false}));
    vi.stubGlobal('requestAnimationFrame', vi.fn((callback: FrameRequestCallback) => setTimeout(() => callback(0), 0)));
    vi.stubGlobal('cancelAnimationFrame', clearTimeout);
});
afterEach(() => {
    views.splice(0).forEach(view => view.destroy()); document.body.replaceChildren();
    vi.restoreAllMocks(); vi.unstubAllGlobals();
});
function fixture(count = 120, translate?: import('../src').Translation) {
    const root = document.createElement('section'), history = document.createElement('div'), trigger = document.createElement('button');
    root.append(trigger, history); document.body.append(root);
    const items = Array.from({length: count}, (_, i) => ({id: `question-${i}`, text: `Question ${i}`}));
    const rows = items.map(item => {const element = document.createElement('article'); history.append(element); return {id: item.id, element};});
    history.scrollTo = vi.fn();
    const earlier = vi.fn(), reveal = vi.fn(id => rows.find(row => row.id === id)?.element ?? null);
    const getRows = vi.fn(() => rows);
    const view = new PromptNavigator({root, history, trigger, getRows, reveal, earlier, locale: 'en', translate});
    views.push(view); view.update(items);
    const button = (selector: string) => root.querySelector<HTMLButtonElement>(selector)!;
    return {root, history, trigger, items, view, earlier, reveal, button, getRows, rows};
}
it('uses the product navigation behavior with host-owned identities and rows', () => {
    const f = fixture(); f.trigger.click();
    expect(f.root.querySelectorAll('[data-prompt-id]')).toHaveLength(100);
    expect(f.root.querySelector<HTMLElement>('[data-prompt-id]')!.dataset.promptId).toBe('question-119');
    f.button('[data-jump="first"]').click();
    expect(document.activeElement?.getAttribute('data-prompt-id')).toBe('question-0');
    (document.activeElement as HTMLButtonElement).click();
    expect(f.reveal).toHaveBeenCalledWith('question-0'); expect(f.history.scrollTo).toHaveBeenCalledOnce();
    f.view.destroy(); f.trigger.click(); expect(f.root.querySelector('.llm-prompt-nav')).toBeNull();
});
it('passes named values to host translations without imposing placeholder syntax or word order', () => {
    const translate = vi.fn((key, parameters) => key === 'promptCount' ? `Total ${parameters.total}; visible ${parameters.count}` : undefined);
    const f = fixture(120, translate); f.trigger.click();
    expect(f.root.querySelector('.llm-prompt-nav__range')!.textContent).toBe('Total 120; visible 100');
    expect(translate).toHaveBeenCalledWith('promptCount', {count: 100, total: 120});
});
it('searches full text, escapes untrusted identifiers and keeps paging explicit', () => {
    const f = fixture(1), id = '\"><img src=x onerror=alert(1)>';
    f.view.update([{id, text: '<script>untrusted</script> ' + 'long '.repeat(100) + 'needle'}]);
    f.view.setEarlier(true, false, 'PAGE_UNAVAILABLE'); f.trigger.click();
    expect(f.earlier).not.toHaveBeenCalled(); expect(f.root.querySelector('script, img')).toBeNull();
    const input = f.root.querySelector<HTMLInputElement>('input')!; input.value = 'needle'; input.dispatchEvent(new Event('input'));
    expect(f.button('[data-prompt-id]').dataset.promptId).toBe(id);
    expect(f.root.querySelector('.llm-prompt-nav__scope')!.textContent).toContain('PAGE_UNAVAILABLE');
    f.view.setEarlier(true, true, ''); f.button('[data-action="earlier"]').click(); expect(f.earlier).not.toHaveBeenCalled();
    f.view.setEarlier(true, false, ''); f.button('[data-action="earlier"]').click(); expect(f.earlier).toHaveBeenCalledOnce();
});
it.each(['missing', 'throwing'])('isolates panel identities when native UUID is %s', mode => {
    vi.spyOn(crypto, 'randomUUID').mockImplementation(mode === 'missing' ? undefined! : () => {throw new Error('Unavailable');});
    if (mode === 'missing') Object.defineProperty(crypto, 'randomUUID', {configurable: true, value: undefined});
    const first = fixture(1), second = fixture(1);
    expect(first.trigger.getAttribute('aria-controls')).not.toBe(second.trigger.getAttribute('aria-controls'));
    first.trigger.click(); second.trigger.click(); first.view.close(false);
    expect(first.view.isVisible).toBe(false); expect(second.view.isVisible).toBe(true);
    first.view.destroy(); expect(second.view.isVisible).toBe(true);
});
it('uses host window names while continuing to search full prompt text', () => {
    const f = fixture(1); f.view.update([{id: 'question-0', name: '12:00 · Short summary', text: 'Hidden search needle after full long prompt'}]); f.trigger.click();
    expect(f.button('[data-prompt-id]').textContent).toContain('12:00 · Short summary');
    const input = f.root.querySelector<HTMLInputElement>('input')!; input.value = 'needle'; input.dispatchEvent(new Event('input'));
    expect(f.button('[data-prompt-id]').dataset.promptId).toBe('question-0');
    f.view.update([{id: 'question-0', name: '13:00 · Renamed summary', text: 'Hidden search needle after full long prompt'}]);
    expect(f.button('[data-prompt-id]').textContent).toContain('13:00 · Renamed summary');
});

it('reads logarithmically many prompt positions once a frame even with unordered host rows', async () => {
    const f = fixture(1024);
    let current = 970, reads = 0;
    f.rows.forEach(({element}, index) => {
        element.getBoundingClientRect = () => {reads++; return {top: index - current} as DOMRect;};
    });
    f.rows.reverse();
    f.trigger.click();
    const active = () => f.button('[aria-current="location"]').dataset.promptId;
    expect(active()).toBe('question-970');
    reads = 0; current = 1001;
    f.view.update(f.items.map(item => ({...item})));
    for (let i = 0; i < 100; i++) f.history.dispatchEvent(new Event('scroll'));
    await new Promise(resolve => setTimeout(resolve, 1));
    expect(active()).toBe('question-1001');
    expect(f.root.querySelectorAll('[aria-current]')).toHaveLength(1);
    expect(requestAnimationFrame).toHaveBeenCalledOnce();
    expect(f.getRows).toHaveBeenCalledOnce();
    expect(reads).toBeLessThanOrEqual(11);
});

it('cancels pending measurements on Escape and reacquires host rows on reopen', async () => {
    const f = fixture(3);
    f.trigger.click();
    const read = vi.spyOn(f.history, 'getBoundingClientRect');
    f.history.dispatchEvent(new Event('scroll'));
    f.root.querySelector('input')!.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true}));
    f.history.dispatchEvent(new Event('scroll'));
    await new Promise(resolve => setTimeout(resolve, 1));
    expect(f.view.isVisible).toBe(false);
    expect(f.root.querySelector('[data-prompt-id]')).toBeNull();
    expect(read).not.toHaveBeenCalled();
    expect(requestAnimationFrame).toHaveBeenCalledOnce();
    f.rows.pop(); f.trigger.click();
    expect(f.button('[aria-current]').dataset.promptId).toBe('question-1');
});

it('retains visible controls when paging state or the requested range is unchanged', () => {
    const f = fixture(3); f.trigger.click();
    f.view.setEarlier(true, false, '');
    const label = f.button('[data-action="earlier"]').firstChild;
    const latest = f.button('[data-prompt-id]');
    f.view.setEarlier(true, false, '');
    expect(f.button('[data-action="earlier"]').firstChild).toBe(label);
    f.button('[data-jump="last"]').click();
    expect(document.activeElement).toBe(latest);
});

it('reacquires re-mounted history rows even when the prompts did not change', async () => {
    const f = fixture(3); f.trigger.click();
    expect(f.button('[aria-current]').dataset.promptId).toBe('question-2');
    const replacement = document.createElement('article');
    replacement.getBoundingClientRect = () => ({top: 20} as DOMRect);
    f.rows[2].element.replaceWith(replacement);
    f.rows[2] = {id: f.rows[2].id, element: replacement};
    f.history.dispatchEvent(new Event('scroll'));
    await new Promise(resolve => setTimeout(resolve, 1));
    expect(f.button('[aria-current]').dataset.promptId).toBe('question-1');
    expect(f.getRows).toHaveBeenCalledTimes(2);
});

it('stays open on outside clicks when docked in a wide workspace', () => {
    const root = document.createElement('div'), workspace = document.createElement('div');
    const history = document.createElement('div'), trigger = document.createElement('button');
    root.append(trigger, workspace); workspace.append(history); document.body.append(root);
    const nav = new PromptNavigator({root, panelParent: workspace, history, trigger,
        isDocked: () => true, getRows: () => [], reveal: () => null, locale: 'en'});
    trigger.click();
    expect(nav.isVisible).toBe(true);
    expect(workspace.querySelector('.llm-prompt-nav')).not.toBeNull();
    history.dispatchEvent(new Event('pointerdown', {bubbles: true}));
    expect(nav.isVisible).toBe(true);
    nav.close(false);
    expect(nav.isVisible).toBe(false);
    nav.destroy();
});
