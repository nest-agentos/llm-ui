import {expect, it, vi} from 'vitest';
import {SavedPrompts} from '../src/saved-prompts';

it('saves and recalls without sending, retaining input on failure', async () => {
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const root = document.createElement('div'), select = vi.fn(), port = {listSaved: vi.fn(async () => ['stored']),
        savePrompt: vi.fn().mockRejectedValueOnce(Object.assign(new Error('private'), {code: 'EACCES'})).mockResolvedValue(undefined)};
    const view = new SavedPrompts(root, 'en', () => port, select);
    expect(await view.save('example')).toBe(false); expect(root.textContent).toContain('EACCES');
    expect(root.textContent).not.toContain('private');
    root.querySelector<HTMLButtonElement>('button')!.click();
    await vi.waitFor(() => expect(port.savePrompt).toHaveBeenCalledTimes(2));
    expect(port.savePrompt.mock.calls[0][1]).toBe(port.savePrompt.mock.calls[1][1]);
    expect(JSON.stringify(warning.mock.calls)).not.toContain('example'); warning.mockRestore();
    await view.open();
    [...root.querySelectorAll('button')].find(button => button.textContent === 'stored')!.click();
    expect(select).toHaveBeenCalledWith('stored'); view.destroy();
});

it('ignores a result from a closed view', async () => {
    let resolve!: (items: string[]) => void;
    const pending = new Promise<string[]>(done => {resolve = done;}), root = document.createElement('div');
    const view = new SavedPrompts(root, 'en', () => ({listSaved: () => pending, savePrompt: async () => {}}), vi.fn());
    const read = view.open(); view.close(); resolve(['old']); await read;
    expect(root.textContent).not.toContain('old'); view.destroy();
});
