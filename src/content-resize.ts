export class ContentResizeTracker {
    private resizeObserver?: ResizeObserver;
    private lastNotifiedHeight: number;
    private rafId?: number;
    private isSuspended = false;
    private destroyed = false;

    constructor(
        private readonly container: HTMLElement,
        private readonly onResize: (newHeight: number, oldHeight: number) => void
    ) {
        this.lastNotifiedHeight = container.scrollHeight;
        if (typeof ResizeObserver !== 'undefined') {
            this.resizeObserver = new ResizeObserver(this.scheduleCheck);
            this.resizeObserver.observe(container);
        }
    }

    suspend(): void {
        this.isSuspended = true;
        if (this.rafId !== undefined) cancelAnimationFrame(this.rafId);
        this.rafId = undefined;
    }

    resume(): void {
        if (this.destroyed) return;
        this.isSuspended = false;
        this.lastNotifiedHeight = this.container.scrollHeight;
    }

    private scheduleCheck = (): void => {
        if (this.destroyed || this.isSuspended || this.rafId !== undefined) return;
        this.rafId = requestAnimationFrame(() => {
            this.rafId = undefined;
            const height = this.container.scrollHeight, previous = this.lastNotifiedHeight;
            if (height === previous) return;
            this.lastNotifiedHeight = height;
            this.onResize(height, previous);
        });
    };

    destroy(): void {
        if (this.destroyed) return;
        this.destroyed = true;
        this.suspend();
        this.resizeObserver?.disconnect();
    }
}
