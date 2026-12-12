import {afterEach, expect, it, vi} from 'vitest';
import {ContentView} from '@nestos/mdxeditor';
import {MessageTiming} from '../src/message-timing';
import {translator} from '../src/i18n';
import type {ChatMessage} from '../src/contracts';
afterEach(() => {vi.useRealTimers(); vi.restoreAllMocks(); document.body.replaceChildren();});
const base: ChatMessage = {id: 'a', role: 'assistant', state: 'streaming', revision: 0, parts: []};
function setup() {
    const view = new ContentView({labels: {expand: 'Expand', collapse: 'Collapse', details: 'Details'}});
    const timing = new MessageTiming(view, translator()); return {view, timing};
}
it('shows the prompt instant, and response completion only after authoritative completion', () => {
    const {view, timing} = setup(), start = 1791458565000;
    timing.update({...base, role: 'user', state: 'complete', timing: {submittedAt: start}});
    expect(view.time.textContent).toContain('发送于');
    timing.update({...base, timestamp: start}); expect(view.time.textContent).toContain('记录于');
    timing.update({...base, state: 'complete', timing: {startedAt: start, completedAt: start + 11000, scope: 'turn'}});
    expect(view.time.textContent).toContain('完成于'); expect(view.status.textContent).toContain('本轮耗时 11 秒');
    expect(view.time.dateTime).toBe(new Date(start + 11000).toISOString()); timing.destroy(); view.destroy();
});
it('keeps missing completion unknown, distinguishes failures, and stops the live clock while hidden', () => {
    vi.useFakeTimers(); vi.setSystemTime(1791458570000);
    const {view, timing} = setup(), start = Date.now() - 5000;
    timing.update({...base, timing: {startedAt: start}}); expect(view.status.textContent).toContain('5 秒');
    timing.setActive(false); expect(vi.getTimerCount()).toBe(0);
    timing.update({...base, state: 'complete'}); expect(view.timing.hidden).toBe(true);
    timing.update({...base, state: 'failed', timing: {startedAt: start, endedAt: start + 3000}});
    expect(view.time.textContent).toContain('失败于'); expect(view.time.textContent).not.toContain('完成于');
    timing.destroy(); view.destroy(); expect(vi.getTimerCount()).toBe(0);
});
it('shows host recovery status without inventing execution completion or changing the pending state', () => {
    const {view, timing} = setup();
    timing.update({...base, role: 'user', state: 'pending', statusLabel: '需要恢复', timestamp: 1791458565000});
    expect(view.status.textContent).toBe('需要恢复'); expect(view.time.textContent).toContain('发送于');
    expect(view.time.textContent).not.toContain('完成于'); timing.destroy(); view.destroy();
});

it('listens only for active live durations and leaves static time details untouched on every tick', () => {
    vi.useFakeTimers();
    const {view, timing} = setup(), added = vi.spyOn(document, 'addEventListener'), removed = vi.spyOn(document, 'removeEventListener');
    const starts = () => added.mock.calls.filter(([name]) => name === 'visibilitychange').length;
    const stops = () => removed.mock.calls.filter(([name]) => name === 'visibilitychange').length;
    timing.update({...base, state: 'complete', timestamp: Date.now()});
    timing.setActive(false); timing.setActive(true); expect(starts()).toBe(0);
    const startedAt = Date.now() - 1000;
    timing.update({...base, timing: {startedAt}});
    const detail = view.timeDetails.firstChild;
    timing.update({...base, revision: 1, timing: {startedAt}});
    vi.advanceTimersByTime(2000);
    expect(starts()).toBe(1); expect(view.timeDetails.firstChild).toBe(detail); expect(view.status.textContent).toContain('3 秒');
    timing.setActive(false); expect(stops()).toBe(1);
    timing.setActive(true); timing.update({...base, state: 'complete'});
    expect(starts()).toBe(2); expect(stops()).toBe(2);
    timing.destroy(); view.destroy(); expect(vi.getTimerCount()).toBe(0);
});
