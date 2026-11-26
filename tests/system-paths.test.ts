import {describe, expect, it, vi} from 'vitest';
import {linkSystemPaths} from '../src/system-paths';

describe('system paths', () => {
    it('opens a displayed path with its line and leaves external links unchanged', async () => {
        const root = document.createElement('div');
        root.innerHTML = '<p>at /workspace/src/a.rs:26 and <a href="https://example.org/a">external</a></p>';
        const open = vi.fn().mockResolvedValue(undefined); linkSystemPaths(root, open);
        const links = root.querySelectorAll('a'); expect(links).toHaveLength(2);
        links[0].click(); await vi.waitFor(() => expect(open).toHaveBeenCalledWith('/workspace/src/a.rs:26'));
        expect(links[1].getAttribute('href')).toBe('https://example.org/a');
    });
    it('routes only same-origin HTTPS links and preserves the original URL', async () => {
        vi.stubGlobal('location', {origin:'https://example.test'});
        try {
            const root = document.createElement('div');
            root.innerHTML = '<a href="https://example.test/workspace/%2e%2e/file:26">same</a><a href="https://external.test/a">external</a>';
            const open = vi.fn().mockResolvedValue(undefined); linkSystemPaths(root, open);
            const links = root.querySelectorAll('a'); links[0].click();
            await vi.waitFor(() => expect(open).toHaveBeenCalledWith('https://example.test/workspace/%2e%2e/file:26'));
            expect(links[1].hasAttribute('data-system-path')).toBe(false);
        } finally {vi.unstubAllGlobals();}
    });
    it('does not turn paths inside plain external URLs into links', () => {
        const root = document.createElement('div'); root.textContent = 'https://example.test/?path=/tmp/file';
        linkSystemPaths(root, async () => {}); expect(root.querySelector('a')).toBeNull();
    });
    it('opens same-origin HTTPS locations in plain command output', async () => {
        vi.stubGlobal('location', {origin:'https://example.test'});
        try {
            const root = document.createElement('pre');
            const location = 'https://example.test/workspace/src/a.rs#L26';
            root.textContent = `${location}, https://external.test/workspace/src/b.rs:26`;
            const open = vi.fn().mockResolvedValue(undefined);
            linkSystemPaths(root, open);
            expect(root.querySelectorAll('a')).toHaveLength(1);
            root.querySelector('a')!.click();
            await vi.waitFor(() => expect(open).toHaveBeenCalledWith(location));
        } finally {vi.unstubAllGlobals();}
    });
    it('retains the original text and reports a failure locally', async () => {
        const root = document.createElement('div'); root.textContent = '/workspace/missing';
        linkSystemPaths(root, async () => {throw new Error('No mapping');});
        root.querySelector('a')!.click();
        await vi.waitFor(() => expect(root.querySelector('[role=alert]')?.textContent).toContain('No mapping'));
        expect(root.textContent).toContain('/workspace/missing'); expect(root.querySelector('a')).toBeNull();
    });
});
