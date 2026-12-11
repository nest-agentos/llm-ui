import {randomUUID} from '../random';
import type {RoomMarkdown, RoomPresentation} from './host';
import type {RoomArtifact} from './models';
import {button, element, field, input, textarea} from './controls';

interface ArtifactRow {
    node: HTMLDetailsElement;
    content: string;
    author: string;
    release(): Promise<void>;
}

export class Blackboard {
    readonly element = element('section');
    private readonly count = element('span');
    private readonly empty = element('p');
    private readonly list = element('div');
    private readonly editor = element('div');
    private readonly rows = new Map<string, ArtifactRow>();
    private readonly createButton: HTMLButtonElement;
    private readonly t: RoomPresentation['translate'];
    private closeDraft?: () => Promise<void>;
    private readonly disposing = new Set<Promise<void>>();
    private revision = 0;
    private itemCount = 0;
    constructor(private readonly host: RoomPresentation, private readonly save: (revision: number, name: string, content: string, operationId: string) => Promise<boolean>,
        private readonly report: (error: unknown) => void) {
        this.t = host.translate;
        this.createButton = button(this.t('room.newArtifact'), () => this.edit());
        this.createButton.className = 'room__new-artifact';
        this.element.className = 'room__blackboard';
        const head = element('div');
        head.className = 'room__panel-head';
        const heading = element('h2', this.t('room.artifacts'));
        this.count.className = 'room__count';
        heading.append(this.count);
        head.append(heading, this.createButton);
        this.empty.className = 'room__empty';
        this.empty.textContent = this.t('room.artifactsEmpty');
        this.element.append(head, this.empty, this.list, this.editor);
    }
    update(items: RoomArtifact[], revision: number, authors?: ReadonlyMap<string, string>): void {
        this.revision = revision;
        this.itemCount = items.length;
        this.count.textContent = String(items.length);
        this.syncEmpty();
        const names = new Set(items.map(item => item.name));
        for (const [name, row] of this.rows) {
            if (!names.has(name)) { this.remove(row); this.rows.delete(name); }
        }
        items.forEach((item, index) => {
            const author = this.authorLabel(item.author, authors);
            const current = this.rows.get(item.name);
            const row = current?.content === item.content && current.author === author
                ? current : this.item(item, author, current?.node.open ?? false);
            if (current && current !== row) this.remove(current);
            this.rows.set(item.name, row);
            if (this.list.children[index] !== row.node) this.list.insertBefore(row.node, this.list.children[index] ?? null);
        });
    }
    private authorLabel(author: string, authors?: ReadonlyMap<string, string>): string {
        if (author === 'user') return this.t('room.user');
        return authors?.get(author.toLowerCase()) ?? `@${author}`;
    }
    private syncEmpty(): void {
        this.empty.hidden = this.itemCount > 0 || !!this.closeDraft;
    }
    private remove(row: ArtifactRow): void {
        row.node.ontoggle = null;
        row.node.remove();
        this.dispose(row.release());
    }
    private dispose(work: Promise<void>): void {
        const pending = work.catch(this.report);
        this.disposing.add(pending);
        void pending.finally(() => this.disposing.delete(pending));
    }
    hasOpenDraft(): boolean {return !!this.closeDraft;}
    async destroy(): Promise<void> {
        for (const row of this.rows.values()) this.remove(row);
        this.rows.clear();
        this.cancelDraft();
        await Promise.all(this.disposing);
    }
    private item(item: RoomArtifact, author: string, open: boolean): ArtifactRow {
        const node = element('details'), body = element('div'), actions = element('div');
        const source = element('pre', item.content), status = element('span');
        const summary = element('summary');
        const title = element('span', item.name), by = element('span', author);
        title.className = 'room__artifact-title';
        by.className = 'room__artifact-author';
        summary.append(title, by);
        status.setAttribute('role', 'status');
        actions.className = 'room__artifact-actions';
        actions.append(this.copyButton(item, status), button(this.t('room.editArtifact'), () => this.edit(item)), status);
        body.append(source);
        node.append(summary, body, actions);
        const mount = this.markdown(body, source, item.content, false);
        node.ontoggle = () => {if (node.open) void mount.start();};
        node.open = open;
        return {node, content: item.content, author, release: mount.release};
    }
    private copyButton(item: RoomArtifact, status: HTMLElement): HTMLButtonElement {
        const label = this.t('room.copyMarkdown');
        const control = button(label, () => {
            status.textContent = '';
            void Promise.resolve().then(() => this.host.copyMarkdown ? this.host.copyMarkdown(item.content) : navigator.clipboard.writeText(item.content)).then(
                () => { status.textContent = this.t('room.copied'); },
                () => { status.textContent = this.t('room.copyFailed'); },
            );
        });
        control.className = 'room__copy-markdown';
        control.title = label; control.setAttribute('aria-label', label);
        if (this.host.copyIcon) control.innerHTML = this.host.copyIcon;
        return control;
    }
    private markdown(body: HTMLElement, fallback: HTMLElement, text: string, editable: boolean) {
        const factory = this.host.markdown;
        const host = element('div');
        host.className = 'room__markdown';
        let closed = false, pending: Promise<RoomMarkdown | undefined> | undefined;
        return {
            start: () => pending ??= factory ? this.mountMarkdown(factory, body, host, fallback, text, editable, () => closed) : Promise.resolve(undefined),
            release: async () => {closed = true; await (await pending)?.destroy();},
        };
    }
    private async mountMarkdown(factory: NonNullable<RoomPresentation['markdown']>, body: HTMLElement, host: HTMLElement,
        fallback: HTMLElement, text: string, editable: boolean, closed: () => boolean) {
        body.append(host);
        fallback.hidden = true;
        try {
            const editor = await factory(host, text, editable);
            if (closed()) {await editor.destroy(); return;}
            fallback.remove();
            return editor;
        } catch {
            host.remove();
            if (closed()) return;
            fallback.hidden = false;
            const hint = element('p', this.t('room.markdownFailed'));
            hint.setAttribute('role', 'status');
            body.append(hint);
        }
    }
    private cancelDraft(): void {
        const close = this.closeDraft;
        this.closeDraft = undefined;
        this.editor.replaceChildren();
        this.syncEmpty();
        if (close) this.dispose(close());
    }
    draft(name: string, content: string): void {
        this.edit({name, content, author: 'user'}, false);
        this.editor.scrollIntoView?.({block: 'nearest'});
    }
    private edit(item?: RoomArtifact, lockName = !!item): void {
        this.cancelDraft();
        const revision = this.revision, form = element('form'), body = element('div');
        const name = input(item?.name), content = textarea(item?.content);
        const label = this.t('room.artifactContent');
        body.setAttribute('role', 'group'); body.setAttribute('aria-label', label);
        content.setAttribute('aria-label', label); body.append(content);
        form.className = 'room__form'; name.required = true; name.readOnly = lockName;
        const submit = element('button', this.t('room.save'));
        form.append(field(this.t('room.artifactName'), name), body, submit,
            button(this.t('room.cancel'), () => this.cancelDraft()));
        this.editor.append(form);
        const mount = this.markdown(body, content, content.value, true);
        this.closeDraft = mount.release;
        this.syncEmpty();
        name.focus(); submit.disabled = true;
        void mount.start().then(editor => {
            if (this.closeDraft !== mount.release) return;
            if (lockName && form.ownerDocument.activeElement === name) {
                if (editor) editor.focus(); else content.focus();
            }
            submit.disabled = false;
            this.bindDraft(form, submit, mount.release, revision, () => ({name: name.value, content: editor?.getText() ?? content.value}));
        });
        form.onsubmit = event => event.preventDefault();
    }
    private bindDraft(form: HTMLFormElement, submit: HTMLButtonElement, release: () => Promise<void>,
        revision: number, read: () => {name: string; content: string}): void {
        let request: {name: string; content: string; operationId: string} | undefined;
        form.onsubmit = event => {
            event.preventDefault();
            if (submit.disabled) return;
            const {name, content} = read();
            if (request?.name !== name || request.content !== content) request = {name, content, operationId: randomUUID()};
            this.submitDraft(submit, release, revision, request);
        };
    }

    private submitDraft(submit: HTMLButtonElement, release: () => Promise<void>, revision: number,
        {name, content, operationId}: {name: string; content: string; operationId: string}): void {
        submit.disabled = true;
        void this.save(revision, name, content, operationId).then(ok => {
            if (ok && this.closeDraft === release) this.cancelDraft();
        }).catch(this.report).finally(() => {submit.disabled = false;});
    }
}
