/** Host resolves candidates at activation time, using current authorization. */
export type OpenSystemPath = (value: string) => Promise<void>;
const candidates = /(?<![\w/:])\/(?:[^\s<>"'`()[\]{}]+\/)*[^\s<>"'`()[\]{}]+/gu;

export function linkSystemPaths(root: HTMLElement, open?: OpenSystemPath): void {
    if (!open) return;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes: Text[] = [];
    while (walker.nextNode()) {
        const node = walker.currentNode as Text;
        if (!node.parentElement?.closest('a, button, script, style, textarea, [data-system-path], [contenteditable=true], .cm-editor')) nodes.push(node);
    }
    for (const node of nodes) replacePaths(node, open);
    for (const anchor of root.querySelectorAll<HTMLAnchorElement>('a[href]')) {
        if (anchor.hasAttribute('data-system-path')) continue;
        const href = anchor.getAttribute('href')!;
        let value: string;
        if (href.startsWith('/') && !href.startsWith('//')) value = href;
        else {
            if (!/^https:\/\//i.test(href)) continue;
            let url: URL;
            try {url = new URL(href, document.baseURI);} catch {continue;}
            if (url.protocol !== 'https:' || url.origin !== location.origin) continue;
            value = href;
        }
        anchor.dataset.systemPath = '';
        anchor.addEventListener('click', event => {event.preventDefault(); void activate(anchor, value, open);});
    }
}
function replacePaths(node: Text, open: OpenSystemPath): void {
    const value = node.data, matches = [...value.matchAll(candidates)];
    if (!matches.length) return;
    const fragment = document.createDocumentFragment(); let offset = 0;
    for (const match of matches) {
        const raw = match[0].replace(/[.,;!?]+$/u, ''), index = match.index;
        const prefix = value.slice(0, index).split(/\s/u).at(-1) ?? '';
        if (!raw || raw === '/' || /https?:\/\//i.test(prefix)) continue;
        fragment.append(value.slice(offset, index));
        const link = document.createElement('a'); link.href = '#'; link.textContent = raw; link.dataset.systemPath = '';
        link.addEventListener('click', event => {event.preventDefault(); void activate(link, raw, open);});
        fragment.append(link); offset = index + raw.length;
    }
    if (!offset) return;
    fragment.append(value.slice(offset)); node.replaceWith(fragment);
}
async function activate(link: HTMLAnchorElement, value: string, open: OpenSystemPath): Promise<void> {
    try {await open(value); link.removeAttribute('title');}
    catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        link.title = reason; link.setAttribute('aria-label', `${link.textContent}: ${reason}`);
        const notice = document.createElement('span'); notice.setAttribute('role', 'alert'); notice.textContent = ` (${reason})`;
        const original = document.createElement('span'); original.dataset.systemPath = ''; original.textContent = link.textContent ?? value;
        link.replaceWith(original, notice);
    }
}
