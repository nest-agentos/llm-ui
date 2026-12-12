import {element, presentButton} from './dom';
import type {Translate} from './i18n';

/** Attachment actions remain in the disclosure; compact mode exposes only its count and state. */
export class ComposerAttachments {
    readonly element = element('details', 'llm-chat__attachment-list');
    private readonly summary = element('summary');
    private readonly count = element('span', 'llm-chat__attachment-count');
    private readonly control: HTMLButtonElement;
    private listening = false;
    private readonly media = typeof matchMedia === 'function' ? matchMedia('(max-width: 768px)') : undefined;
    private readonly resize = () => {this.element.open = !this.media?.matches;};
    constructor(list: HTMLElement, private readonly t: Translate, present?: (button: HTMLButtonElement, action: string) => void) {
        this.control = element('button', undefined, t('attachments')); this.control.type = 'button';
        presentButton(this.control, 'attachments', present);
        this.control.append(this.count); this.summary.append(this.control); this.element.append(this.summary, list);
        this.control.onclick = event => {event.preventDefault(); this.element.open = !this.element.open;};
        this.element.ontoggle = () => this.control.setAttribute('aria-expanded', String(this.element.open));
        this.resize(); this.update(0, false, false);
    }
    update(count: number, uploading: boolean, failed: boolean): void {
        const state = failed ? 'failed' : uploading ? 'uploading' : 'ready';
        const text = `${count}${failed ? '!' : uploading ? '…' : ''}`;
        if (this.count.textContent === text) return;
        this.observe(count > 0);
        this.element.hidden = count === 0; this.count.textContent = text;
        this.element.dataset.state = state;
        const label = `${this.t('attachments')} (${count})${failed ? ` · ${this.t('failed')}` : uploading ? ` · ${this.t('upload')}` : ''}`;
        this.control.title = label; this.control.setAttribute('aria-label', label); this.control.setAttribute('aria-expanded', String(this.element.open));
    }
    private observe(active: boolean): void {
        if (active === this.listening) return;
        this.listening = active;
        if (active) {this.resize(); this.media?.addEventListener('change', this.resize);}
        else this.media?.removeEventListener('change', this.resize);
    }
    destroy(): void {this.observe(false); this.element.remove();}
}
