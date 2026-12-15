import type {ConversationSnapshot} from './contracts';
import type {Translate} from './i18n';

/** Update only the status text; this clock never polls or rerenders chat history. */
export class ExecutionStatus {
    private snapshot?: ConversationSnapshot;
    private active = true;
    private timer?: ReturnType<typeof setTimeout>;
    private readonly visibility = () => this.render();
    constructor(private readonly element: HTMLElement, private readonly t: Translate) {
        element.ownerDocument.addEventListener('visibilitychange', this.visibility);
    }
    update(snapshot: ConversationSnapshot, active: boolean): void {
        this.snapshot = snapshot; this.active = active; this.render();
    }
    private render(): void {
        const state = this.snapshot;
        if (!state) return;
        const running = !state.error && !state.loading && state.execution === 'running';
        const waiting = !state.error && !state.loading && state.execution === 'waiting-input';
        const activity = running ? state.executionActivity : undefined;
        if (this.element.dataset.executionActivity !== String(running)) this.element.dataset.executionActivity = String(running);
        const parts: string[] = [];
        if (state.error) parts.push(state.error.message);
        else if (state.loading) parts.push(this.t('loading'));
        else if (state.connection !== 'online') parts.push(this.t(state.connection));
        const at = activity?.updatedAt;
        const elapsed = Number.isFinite(at) && at! > 0 ? this.elapsed(Math.max(0, Math.floor((Date.now() - at!) / 1000))) : '';
        if (running) parts.push([activity?.label ?? this.t('executionRunning'), elapsed].filter(Boolean).join(' '));
        else if (waiting) parts.push(this.t('executionWaiting'));
        const text = parts.join(' · ');
        const tone = state.error || state.connection === 'offline' ? 'error'
            : state.connection === 'reconnecting' || waiting ? 'warning'
            : running ? 'active' : state.loading ? 'info' : '';
        if (tone) this.element.dataset.statusTone = tone; else delete this.element.dataset.statusTone;
        this.element.hidden = !text;
        if (this.element.textContent !== text) this.element.textContent = text;
        this.schedule(Boolean(elapsed));
    }
    private elapsed(seconds: number): string {
        return seconds < 60 ? this.t('executionLastActivity', {seconds}) : `${Math.floor(seconds / 60)}m${seconds % 60}s`;
    }
    private schedule(live: boolean): void {
        if (!live || !this.active || this.element.ownerDocument.hidden) {
            clearTimeout(this.timer); this.timer = undefined;
        } else if (this.timer === undefined) {
            this.timer = setTimeout(() => {this.timer = undefined; this.render();}, 1000);
        }
    }
    destroy(): void {
        clearTimeout(this.timer); this.timer = undefined;
        this.element.ownerDocument.removeEventListener('visibilitychange', this.visibility); this.snapshot = undefined;
    }
}
