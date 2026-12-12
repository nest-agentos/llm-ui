// @vitest-environment jsdom
import {expect, it, vi} from 'vitest';
import {createComposerInput} from '../src/composer-input';

it('submits text, preserves draft on failure, clears on success, and switches targets cleanly', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const drafts: string[] = [];
    let fail = true;
    const onSubmit = vi.fn(async () => {
        if (fail) throw new Error('Network offline');
    });
    const input = createComposerInput(container, {
        placeholder: 'Send instruction…',
        onSubmit,
        onDraftChange: text => drafts.push(text),
    });
    try {
        input.textarea.value = 'Run diagnostics';
        input.textarea.dispatchEvent(new Event('input', {bubbles: true}));
        const sendBtn = container.querySelector<HTMLButtonElement>('button[type="submit"]')!;
        expect(sendBtn.disabled).toBe(false);

        sendBtn.click();
        await vi.waitFor(() => expect(container.textContent).toContain('Network offline'));
        expect(input.textarea.value).toBe('Run diagnostics');

        fail = false;
        sendBtn.click();
        await vi.waitFor(() => expect(input.textarea.value).toBe(''));
        expect(onSubmit).toHaveBeenCalledTimes(2);
        expect(onSubmit).toHaveBeenLastCalledWith('Run diagnostics');
        expect(drafts).toEqual(['Run diagnostics', '']);

        input.setTarget({placeholder: 'Next target', draft: 'Saved draft'});
        expect(input.textarea.placeholder).toBe('Next target');
        expect(input.textarea.value).toBe('Saved draft');
        expect(drafts.at(-1)).toBe('Saved draft');
    } finally {
        input.destroy();
        container.remove();
    }
});

it('keeps the new submission locked when a previous target completes', async () => {
    const pending: Array<() => void> = [], drafts: string[] = [];
    const input = createComposerInput(document.body, {
        onSubmit: () => new Promise<void>(resolve => pending.push(resolve)),
        onDraftChange: value => drafts.push(value),
    });
    try {
        const submit = input.element.querySelector<HTMLButtonElement>('[type=submit]')!;
        input.setTarget({draft: 'First'}); submit.click();
        input.setTarget({draft: 'Second'}); submit.click();
        pending[0](); await Promise.resolve();
        expect(submit.disabled).toBe(true);
        expect(input.textarea.value).toBe('Second');
        input.textarea.value = 'Keep';
        input.textarea.dispatchEvent(new Event('input'));
        pending[1](); await Promise.resolve();
        expect(submit.disabled).toBe(false);
        expect(drafts).toEqual(['First', 'Second', 'Keep']);
    } finally {input.destroy();}
});
