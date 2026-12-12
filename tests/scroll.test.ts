import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {ContentResizeTracker, ScrollController} from '../src';

const views: {destroy(): void}[] = [];
let observers: {run: () => void; disconnect: ReturnType<typeof vi.fn>}[] = [];
beforeEach(() => {
    vi.useFakeTimers(); observers = [];
    vi.stubGlobal('requestAnimationFrame', vi.fn((run: FrameRequestCallback) => setTimeout(() => run(0), 16)));
    vi.stubGlobal('cancelAnimationFrame', clearTimeout);
    vi.stubGlobal('ResizeObserver', class {
        disconnect = vi.fn(); observe = vi.fn();
        constructor(run: () => void) {observers.push({run, disconnect: this.disconnect});}
    });
});
afterEach(() => {views.splice(0).forEach(view => view.destroy()); vi.useRealTimers(); vi.unstubAllGlobals();});
function fixture() {
    const history = document.createElement('div'); let height = 1000, viewport = 400;
    Object.defineProperties(history, {scrollHeight: {get: () => height}, clientHeight: {get: () => viewport}});
    const scroll = new ScrollController(history); views.push(scroll);
    const resize = (next: number) => {viewport = next; observers[0].run();};
    return {history, scroll, resize, grow: () => {height += 100; scroll.handleContentResize();}};
}
it('follows viewport resizing at the bottom and preserves a reader position through new output', () => {
    const f = fixture(); f.scroll.handleContentResize(); expect(f.history.scrollTop).toBe(600);
    f.resize(300); expect(f.history.scrollTop).toBe(700);
    f.history.dispatchEvent(new Event('wheel')); f.history.scrollTop = 100; f.history.dispatchEvent(new Event('scroll'));
    f.grow(); f.resize(200); expect(f.history.scrollTop).toBe(100);
    f.history.scrollTop = 900; f.history.dispatchEvent(new Event('scroll')); f.grow(); expect(f.history.scrollTop).toBe(1000);
});
it('cancels deferred movement on navigation, hiding and disposal', () => {
    const f = fixture(); f.scroll.forceScrollToBottom(); f.scroll.pauseAutoScroll(); vi.runAllTimers();
    expect(f.history.scrollTop).toBe(0);
    f.scroll.forceScrollToBottom(); f.scroll.setActive(false); vi.runAllTimers(); expect(f.history.scrollTop).toBe(0);
    f.scroll.setActive(true); expect(f.history.scrollTop).toBe(600);
    f.scroll.forceScrollToTop(); f.scroll.destroy(); vi.runAllTimers(); expect(f.history.scrollTop).toBe(600);
    expect(observers[0].disconnect).toHaveBeenCalledOnce();
});
it('discards a queued resize while suspended and releases it on destruction', () => {
    const history = document.createElement('div'); let height = 10;
    Object.defineProperty(history, 'scrollHeight', {get: () => height});
    const changed = vi.fn(), tracker = new ContentResizeTracker(history, changed); views.push(tracker);
    height = 20; observers[0].run(); tracker.suspend(); vi.runAllTimers(); expect(changed).not.toHaveBeenCalled();
    tracker.resume(); height = 30; observers[0].run(); vi.runAllTimers(); expect(changed).toHaveBeenCalledWith(30, 20);
    height = 40; observers[0].run(); tracker.destroy(); vi.runAllTimers(); expect(changed).toHaveBeenCalledOnce();
});

it('coalesces scroll requests, applies only the last target and leaves no per-move timers', () => {
    const f = fixture();
    for (let i = 0; i < 500; i++) f.scroll.forceScrollToBottom();
    f.history.scrollTop = 100; f.scroll.forceScrollToTop();
    expect(requestAnimationFrame).toHaveBeenCalledOnce();
    f.scroll.enterStreamingMode(); vi.advanceTimersByTime(20);
    expect(f.history.scrollTop).toBe(0);
    expect(f.scroll.isUserScrolledUp).toBe(true);
    f.scroll.forceScrollToBottom(); vi.advanceTimersByTime(20);
    for (let i = 0; i < 100; i++) f.grow();
    expect(f.history.scrollTop).toBe(10600);
    expect(vi.getTimerCount()).toBe(0);
});

it.each(['wheel', 'touchstart', 'pointerdown'])('cancels a pending follow on %s before a scroll event', type => {
    const f = fixture();
    f.scroll.scrollToBottom(); f.history.dispatchEvent(new Event(type));
    vi.runAllTimers();
    expect(f.history.scrollTop).toBe(0);
});

it('gives a real user scroll priority over a deferred follow request', () => {
    const f = fixture();
    f.scroll.forceScrollToBottom(); vi.advanceTimersByTime(20);
    f.history.dispatchEvent(new Event('wheel')); f.scroll.scrollToBottom();
    f.history.scrollTop = 123; f.history.dispatchEvent(new Event('scroll'));
    vi.runAllTimers(); f.grow();
    expect(f.history.scrollTop).toBe(123);
    expect(f.scroll.isUserScrolledUp).toBe(true);
});

it('samples the final height of a resize burst just once', () => {
    const history = document.createElement('div'), changed = vi.fn();
    let height = 100;
    const measure = vi.fn(() => height);
    Object.defineProperty(history, 'scrollHeight', {get: measure});
    views.push(new ContentResizeTracker(history, changed));
    for (let i = 0; i < 1000; i++) {height++; observers[0].run();}
    vi.runAllTimers();
    expect(measure).toHaveBeenCalledTimes(2);
    expect(requestAnimationFrame).toHaveBeenCalledOnce();
    expect(changed).toHaveBeenCalledWith(1100, 100);
});
