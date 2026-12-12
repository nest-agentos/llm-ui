import {EventCleanup} from './events';

export interface ScrollControllerCallbacks {
    onUserScrolledUp?: () => void;
    onUserScrolledDown?: () => void;
    onScroll?: () => void;
}

const BOTTOM_THRESHOLD = 150;
const PROGRAMMATIC_SCROLL_WINDOW = 300;

export class ScrollController {
    private shouldAutoScroll = true;
    private _isStreamingMode = false;
    private _isUserScrolledUp = false;
    private lastScrollHeight = 0;
    private lastClientHeight: number;
    private viewportObserver?: ResizeObserver;
    private readonly events = new EventCleanup();
    private scrollFrameId?: number;
    private targetTop = false;
    private programmaticUntil = 0;
    private active = true;
    private destroyed = false;

    constructor(
        private readonly container: HTMLElement,
        private readonly callbacks: ScrollControllerCallbacks = {},
    ) {
        this.lastClientHeight = container.clientHeight;
        if (typeof ResizeObserver !== 'undefined') {
            this.viewportObserver = new ResizeObserver(() => this.handleViewportResize());
            this.viewportObserver.observe(container);
        }
        this.events.add(container, 'scroll', this.handleScroll, {passive: true});
        for (const type of ['wheel', 'touchstart', 'pointerdown'])
            this.events.add(container, type, this.beginUserScroll, {passive: true});
    }

    get isStreamingMode(): boolean {
        return this._isStreamingMode;
    }

    get isUserScrolledUp(): boolean {
        return this._isUserScrolledUp;
    }

    private handleScroll = (): void => {
        if (!this.active || this.destroyed) return;
        const height = this.container.clientHeight;
        if (height !== this.lastClientHeight) {this.handleViewportResize(height); return;}
        if (performance.now() < this.programmaticUntil) return;

        this.cancelScrollFrame();
        const wasScrolledUp = this._isUserScrolledUp;
        this.syncPosition(height);
        if (!wasScrolledUp && this._isUserScrolledUp) this.callbacks.onUserScrolledUp?.();
        else if (wasScrolledUp && !this._isUserScrolledUp) this.callbacks.onUserScrolledDown?.();
        this.callbacks.onScroll?.();
    };

    private syncPosition(height: number): void {
        const {scrollTop, scrollHeight} = this.container;
        this.shouldAutoScroll = scrollHeight - scrollTop - height < BOTTOM_THRESHOLD;
        this._isUserScrolledUp = !this.shouldAutoScroll;
        this.lastScrollHeight = scrollHeight;
    }

    private beginUserScroll = (): void => {
        this.programmaticUntil = 0;
        this.cancelScrollFrame();
    };

    private handleViewportResize(measured?: number): void {
        if (!this.active || this.destroyed) return;
        const height = measured ?? this.container.clientHeight;
        if (height === this.lastClientHeight) return;
        this.lastClientHeight = height;
        if (!height || !this.shouldAutoScroll) return;
        this.moveTo(this.container.scrollHeight - height);
    }

    handleContentResize(): void {
        if (!this.active || this.destroyed || !this.shouldAutoScroll || this.scrollFrameId !== undefined) return;
        const height = this.container.scrollHeight;
        if (height === this.lastScrollHeight) return;
        this.lastScrollHeight = height;
        const top = height - this.container.clientHeight;
        if (Math.abs(this.container.scrollTop - top) >= 2) this.moveTo(top);
    }

    pauseAutoScroll(): void {
        this.shouldAutoScroll = false;
        this._isUserScrolledUp = true;
        this.beginUserScroll();
    }

    forceScrollToTop(): void {
        if (this.destroyed) return;
        this.shouldAutoScroll = false; this._isUserScrolledUp = false;
        this.queueScroll(true);
    }

    scrollToBottom(force = false): void {
        if (!force && !this.shouldAutoScroll) return;
        if (force && this._isStreamingMode && this._isUserScrolledUp) return;
        this.queueScroll(false);
    }

    forceScrollToBottom(): void {
        if (this.destroyed) return;
        this.shouldAutoScroll = true; this._isUserScrolledUp = false;
        this.queueScroll(false);
    }

    private queueScroll(top: boolean): void {
        if (!this.active || this.destroyed) return;
        this.targetTop = top;
        if (this.scrollFrameId !== undefined) return;
        this.scrollFrameId = requestAnimationFrame(this.applyScroll);
    }

    private applyScroll = (): void => {
        this.scrollFrameId = undefined;
        this.lastScrollHeight = this.container.scrollHeight;
        this.moveTo(this.targetTop ? 0 : this.lastScrollHeight);
    };

    private moveTo(top: number): void {
        this.programmaticUntil = performance.now() + PROGRAMMATIC_SCROLL_WINDOW;
        this.container.scrollTop = top;
    }

    private cancelScrollFrame(): void {
        if (this.scrollFrameId === undefined) return;
        cancelAnimationFrame(this.scrollFrameId);
        this.scrollFrameId = undefined;
    }

    enterStreamingMode(): void {
        if (this.destroyed || this._isStreamingMode) return;
        if (this.scrollFrameId !== undefined) {
            this.cancelScrollFrame();
            this.applyScroll();
        }
        this._isStreamingMode = true;
        this.syncPosition(this.container.clientHeight);
    }

    exitStreamingMode(): void {
        this._isStreamingMode = false;
    }

    setActive(active: boolean): void {
        if (this.destroyed) return;
        this.active = active;
        if (!active) this.beginUserScroll();
        else {this.handleViewportResize(); this.handleContentResize();}
    }

    destroy(): void {
        if (this.destroyed) return;
        this.destroyed = true;
        this.viewportObserver?.disconnect();
        this.events.cleanup();
        this.cancelScrollFrame();
    }
}
