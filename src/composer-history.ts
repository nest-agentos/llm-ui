import type {ChatMessage} from './contracts';

/** A view of the current binding's confirmed user messages. */
export class ComposerHistory {
    private readonly panel = document.createElement('section');
    private open = false;
    private loading = false;
    constructor(private readonly root: HTMLElement, private readonly locale: string,
        private readonly messages: () => readonly ChatMessage[], private readonly select: (text: string) => void,
        private readonly reveal: (id: string, text: string) => void, private readonly earlier: () => Promise<void>,
        private readonly hasEarlier: () => boolean, private readonly error: () => string = () => '') {
        this.panel.className = 'llm-composer-history';
        this.panel.hidden = true;
        this.panel.setAttribute('role', 'region');
        this.root.append(this.panel);
    }
    show(): void {this.open = true; this.panel.hidden = false; this.render();}
    close(): void {this.open = false; this.panel.hidden = true; this.panel.replaceChildren();}
    destroy(): void {this.close(); this.panel.remove();}
    update(): void {if (this.open) this.render();}
    private render(): void {
        const zh = this.locale === 'zh-CN'; this.panel.replaceChildren();
        const heading = document.createElement('strong'); heading.textContent = zh ? '当前会话历史' : 'Current conversation history';
        const close = document.createElement('button'); close.type = 'button'; close.textContent = zh ? '关闭' : 'Close';
        close.onclick = () => this.close(); this.panel.append(heading, close);
        const prompts = this.messages().flatMap(message => {
            if (message.role !== 'user' || message.acceptance === 'optimistic') return [];
            const text = message.parts.flatMap(part => part.kind === 'markdown' && part.source !== 'context' ? [part.text] : []).join('\n');
            return text.trim() ? [{message, text}] : [];
        });
        if (!prompts.length) {const empty = document.createElement('p'); empty.textContent = zh ? '暂无用户输入' : 'No user input yet'; this.panel.append(empty);}
        for (const {message, text} of prompts.reverse()) this.addMessage(message, text);
        if (this.error()) {const error = document.createElement('p'); error.setAttribute('role', 'alert'); error.textContent = this.error(); this.panel.append(error);}
        if (this.hasEarlier()) this.addEarlier(zh);
    }
    private addMessage(message: ChatMessage, text: string): void {
        const row = document.createElement('div'), use = document.createElement('button'), jump = document.createElement('button');
        use.type = jump.type = 'button'; use.textContent = text; use.style.whiteSpace = 'pre-wrap';
        const time = document.createElement('time');
        time.textContent = this.locale === 'zh-CN' ? '时间不可用' : 'Time unavailable';
        if (message.timestamp && Number.isFinite(message.timestamp)) {const date = new Date(message.timestamp);
            if (!Number.isNaN(date.getTime())) {time.dateTime = date.toISOString(); time.textContent = date.toLocaleString(this.locale);}}
        jump.textContent = this.locale === 'zh-CN' ? '定位消息' : 'Go to message';
        use.onclick = () => {this.select(text); this.close();}; jump.onclick = () => {this.reveal(message.id, text); this.close();};
        row.append(use, time, jump); this.panel.append(row);
    }
    private addEarlier(zh: boolean): void {
        const button = document.createElement('button'); button.type = 'button'; button.disabled = this.loading;
        button.textContent = this.loading ? (zh ? '加载中…' : 'Loading…') : (zh ? '加载更早消息' : 'Load earlier messages');
        button.onclick = () => {this.loading = true; this.render(); void this.earlier().finally(() => {this.loading = false; if (this.open) this.render();});};
        this.panel.append(button);
    }
}
