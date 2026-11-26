import {expect, it, vi} from 'vitest';
import {ComposerHistory} from '../src/composer-history';
import type {ChatMessage} from '../src/contracts';

it('uses message identities for duplicates and fills without sending', () => {
    const root = document.createElement('div'), select = vi.fn(), reveal = vi.fn();
    const message = (id: string): ChatMessage => ({id, role: 'user', revision: 0, state: 'complete', timestamp: 1000,
        parts: [{id: 'text', kind: 'markdown', text: 'same'}]});
    const view = new ComposerHistory(root, 'en', () => [message('first'), message('second')], select, reveal, async () => {}, () => false);
    view.show();
    const rows = root.querySelectorAll('.llm-composer-history > div');
    expect(rows).toHaveLength(2);
    rows[0].querySelectorAll('button')[1].click();
    expect(reveal).toHaveBeenCalledWith('second', 'same'); expect(select).not.toHaveBeenCalled();
    view.show(); root.querySelector<HTMLButtonElement>('.llm-composer-history > div button')!.click();
    expect(select).toHaveBeenCalledWith('same'); expect(reveal).toHaveBeenCalledTimes(1);
    view.destroy();
});

it('does not retain prior messages after the binding changes', () => {
    let messages: ChatMessage[] = [{id: 'old', role: 'user', revision: 0, state: 'complete',
        parts: [{id: 'text', kind: 'markdown', text: 'old'}]}];
    const root = document.createElement('div'), view = new ComposerHistory(root, 'en', () => messages, vi.fn(), vi.fn(), async () => {}, () => false);
    view.show(); view.close(); messages = []; view.show();
    expect(root.textContent).not.toContain('old'); expect(root.textContent).toContain('No user input yet'); view.destroy();
});

it('omits context-only rows and preserves directly authored text even if it has a disclosure label', () => {
    const context = {id: 'context', kind: 'markdown', source: 'context', text: 'Project instructions'} as const;
    const user = {id: 'user', role: 'user', revision: 0, state: 'complete', parts: [context]} as const;
    let messages: readonly ChatMessage[] = [user];
    const root = document.createElement('div'), select = vi.fn();
    const view = new ComposerHistory(root, 'en', () => messages, select, vi.fn(), async () => {}, () => false);
    view.show();
    expect(root.textContent).toContain('No user input yet');
    messages = [{...user, parts: [context, {id: 'authored', kind: 'markdown', text: '  # AGENTS.md\nShow this', disclosureLabel: 'Reference'}]}];
    view.update();
    expect(root.textContent).not.toContain(context.text);
    root.querySelector<HTMLButtonElement>('.llm-composer-history > div button')!.click();
    expect(select).toHaveBeenCalledWith('  # AGENTS.md\nShow this');
    view.destroy();
});
