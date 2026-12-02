// @vitest-environment jsdom
import {expect, it, vi} from 'vitest';
import {createOutputView} from '../src/output-view';

it('tracks scroll follow state, unread notifications, empty text, and cleans up on dispose', () => {
    const container = document.createElement('div');
    document.body.append(container);
    const changes: Array<[boolean, boolean]> = [];
    const view = createOutputView(container, 'Monitor output', {
        emptyText: 'No output',
        onFollowChange: (following, hasUnread) => changes.push([following, hasUnread]),
    });
    try {
        expect(view.element.dataset.empty).toBe('true');
        expect(view.element.dataset.emptyText).toBe('No output');

        let scrollHeight = 500, clientHeight = 200, scrollTop = 300;
        Object.defineProperty(view.element, 'scrollHeight', {configurable: true, get: () => scrollHeight});
        Object.defineProperty(view.element, 'clientHeight', {configurable: true, get: () => clientHeight});
        Object.defineProperty(view.element, 'scrollTop', {configurable: true, get: () => scrollTop, set: value => {scrollTop = value;}});

        view.update([{id: '1', text: 'First answer'}]);
        expect(view.element.dataset.empty).toBe('false');
        expect(scrollTop).toBe(500);

        scrollTop = 40;
        view.element.dispatchEvent(new Event('scroll'));
        expect(changes.at(-1)).toEqual([false, false]);

        scrollHeight = 700;
        view.update([{id: '1', text: 'First answer'}, {id: '2', text: 'Second answer'}]);
        expect(changes.at(-1)).toEqual([false, true]);
        expect(scrollTop).toBe(40);

        view.scrollToEnd();
        expect(scrollTop).toBe(700);
        expect(changes.at(-1)).toEqual([true, false]);

        view.setEmptyText('Updated empty');
        expect(view.element.dataset.emptyText).toBe('Updated empty');

        const listenerSpy = vi.spyOn(view.element, 'removeEventListener');
        view.dispose();
        expect(listenerSpy).toHaveBeenCalledWith('scroll', expect.any(Function));
    } finally {
        container.remove();
    }
});
