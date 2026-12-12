import type {ContentTime, ContentView} from '@nestos/mdxeditor';
import type {ChatMessage} from './contracts';
import type {Translate} from './i18n';
interface Timing {primary?: ContentTime; details: ContentTime[]; started?: number; ended?: number}
/** Render execution facts; this display clock never manufactures a completion timestamp. */
export class MessageTiming {
    private timer?: ReturnType<typeof setTimeout>;
    private message?: ChatMessage;
    private timing?: Timing;
    private active = true;
    private listening = false;
    constructor(private readonly view: ContentView, private readonly t: Translate, private readonly locale?: string) {}
    update(message: ChatMessage): void {
        if (this.message && sameMessageTime(this.message, message)) {this.message = message; return;}
        this.message = message;
        this.timing = messageTimes(message, this.t);
        this.view.setTimes(this.timing.primary, this.timing.details, this.locale);
        this.refresh();
    }
    setActive(active: boolean): void {
        if (this.active === active) return;
        this.active = active;
        if (this.message?.state === 'streaming') this.refresh();
    }
    private readonly refresh = (): void => {
        clearTimeout(this.timer);
        const doc = this.view.element.ownerDocument;
        const live = this.active && this.message?.state === 'streaming' && knownTime(this.timing?.started);
        if (live !== this.listening) {
            if (live) doc.addEventListener('visibilitychange', this.refresh);
            else doc.removeEventListener('visibilitychange', this.refresh);
            this.listening = live;
        }
        if (!this.message || !this.timing) return;
        const status = messageStatus(this.message, this.timing, this.t);
        if (this.view.status.textContent !== status) this.view.status.textContent = status;
        if (live && !doc.hidden) this.timer = setTimeout(this.refresh, 1000);
    };
    destroy(): void {this.message = undefined; this.timing = undefined; this.refresh();}
}

export function sameMessageTime(a: ChatMessage, b: ChatMessage): boolean {
    return a.state === b.state && a.role === b.role && a.statusLabel === b.statusLabel && a.timestamp === b.timestamp
        && sameTiming(a.timing, b.timing);
}
function sameTiming(a: ChatMessage['timing'], b: ChatMessage['timing']): boolean {
    return a === b || (a?.submittedAt === b?.submittedAt && a?.startedAt === b?.startedAt
        && a?.completedAt === b?.completedAt && a?.endedAt === b?.endedAt && a?.scope === b?.scope);
}
function messageTimes(message: ChatMessage, t: Translate): Timing {
    const times = message.timing, details: ContentTime[] = [];
    const submitted = times?.submittedAt ?? (message.role === 'user' ? message.timestamp : undefined), started = times?.startedAt;
    if (knownTime(submitted)) details.push({label: t('sentAt'), value: submitted});
    if (knownTime(started)) details.push({label: t('startedAt'), value: started});
    const ended = message.state === 'complete' ? times?.completedAt : times?.endedAt;
    const label = message.state === 'failed' ? 'failedAt' : message.state === 'cancelled' ? 'stoppedAt' : 'completedAt';
    let primary = details[0];
    if (message.role !== 'user' && knownTime(ended)) primary = {label: t(label), value: ended};
    if (!primary && knownTime(message.timestamp)) primary = {label: t('recordedAt'), value: message.timestamp};
    return {primary, details: details.filter(item => item !== primary), started, ended};
}
function messageStatus(message: ChatMessage, timing: Timing, t: Translate): string {
    const states = {streaming: 'generating', pending: 'pending', complete: undefined, failed: 'toolFailed', cancelled: 'toolCancelled'} as const;
    const label = states[message.state], status = message.statusLabel ?? (label ? t(label) : '');
    if (!knownTime(timing.started)) return status;
    const ended = message.state === 'streaming' ? Date.now() : timing.ended;
    if (!knownTime(ended) || ended < timing.started) return status;
    const seconds = Math.floor((ended - timing.started) / 1000);
    const duration = t(message.timing?.scope === 'turn' ? 'turnDuration' : 'responseDuration', {seconds});
    return status ? `${status} · ${duration}` : duration;
}
export function knownTime(value: number | undefined): value is number {return value !== undefined && Number.isFinite(value) && value > 0;}
