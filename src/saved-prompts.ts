export interface SavedPromptsPort {listSaved(): Promise<string[]>; savePrompt(text: string, operationId: string): Promise<void>}

/** Host owns authorization and durability; this view only handles explicit user actions. */
export class SavedPrompts {
    private readonly panel = document.createElement('section');
    private generation = 0;
    constructor(root: HTMLElement, private readonly locale: string, private readonly port: () => SavedPromptsPort | undefined,
        private readonly select: (text: string) => void) {
        this.panel.className = 'llm-composer-history'; this.panel.hidden = true; root.append(this.panel);
    }
    close(): void {this.generation++; this.panel.hidden = true; this.panel.replaceChildren();}
    destroy(): void {this.close(); this.panel.remove();}
    async open(): Promise<void> {
        const token = ++this.generation, port = this.port(), operationId = randomUUID(), started = Date.now(); this.panel.hidden = false;
        this.message(this.label('加载中…', 'Loading…')); this.addClose();
        if (!port) {this.message(this.label('常用提示词存储不可用', 'Saved prompt storage is unavailable')); this.addClose(); return;}
        try {
            const entries = await port.listSaved(); this.diagnostic('list', operationId, started, 'success'); if (token !== this.generation) return;
            this.panel.replaceChildren(); this.addClose();
            if (!entries.length) this.panel.append(this.text(this.label('暂无常用提示词；输入 /prompt 内容 保存。', 'No saved prompts; use /prompt text to save one.')));
            entries.forEach(entry => {const item = document.createElement('button'); item.type = 'button'; item.textContent = entry;
                item.onclick = () => {this.select(entry); this.close();}; this.panel.append(item);});
        } catch (error) {this.diagnostic('list', operationId, started, 'failed', error); if (token === this.generation) this.failure(() => void this.open(), error);}
    }
    async save(value: string, operationId = randomUUID()): Promise<boolean> {
        const token = ++this.generation, port = this.port(), started = Date.now(); this.panel.hidden = false;
        if (!port) {this.message(this.label('常用提示词存储不可用', 'Saved prompt storage is unavailable')); this.addClose(); return false;}
        this.message(this.label('保存中…', 'Saving…')); this.addClose();
        try {await port.savePrompt(value, operationId); this.diagnostic('save', operationId, started, 'success'); if (token !== this.generation) return false;
            this.message(this.label('已保存', 'Saved')); this.addClose(); return true;
        } catch (error) {this.diagnostic('save', operationId, started, 'failed', error); if (token === this.generation) this.failure(() => void this.save(value, operationId), error); return false;}
    }
    private failure(retry: () => void, error: unknown): void {
        const code = this.code(error);
        this.message(this.label(`操作失败（${code}），请检查连接或权限后重试。`, `Operation failed (${code}). Check connection or permissions and retry.`));
        const button = document.createElement('button'); button.type = 'button'; button.textContent = this.label('重试', 'Retry'); button.onclick = retry;
        this.panel.append(button); this.addClose();
    }
    private addClose(): void {const button = document.createElement('button'); button.type = 'button'; button.textContent = this.label('关闭', 'Close'); button.onclick = () => this.close(); this.panel.append(button);}
    private text(value: string): HTMLElement {const p = document.createElement('p'); p.textContent = value; return p;}
    private message(value: string): void {this.panel.replaceChildren(this.text(value));}
    private label(zh: string, en: string): string {return this.locale === 'zh-CN' ? zh : en;}
    private code(error: unknown): string {const code = (error as {code?: unknown})?.code;
        return typeof code === 'string' && ['EACCES', 'EPERM', 'ENOENT', 'EIO', 'INVALID_PROMPT_DATA', 'EMPTY_PROMPT', 'INVALID_OPERATION', 'OPERATION_CONFLICT', 'PROMPT_STORAGE_UNAVAILABLE'].includes(code) ? code : 'PROMPT_STORAGE_FAILED';}
    private diagnostic(stage: string, operationId: string, started: number, result: string, error?: unknown): void {
        console[result === 'failed' ? 'warn' : 'debug']('[SavedPrompts]', {operation: 'savedPrompt', stage, operationId, result,
            durationMs: Date.now() - started, ...(error ? {code: this.code(error)} : {})});
    }
}
import {randomUUID} from './random';
