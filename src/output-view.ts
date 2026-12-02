export interface OutputEntry {
    id: string;
    text: string;
}

export interface OutputViewOptions {
    emptyText?: string;
    onFollowChange?: (following: boolean, hasUnread: boolean) => void;
}

/** A passive, independently scrollable transcript for host-owned layouts. */
export function createOutputView(container: HTMLElement, label: string, options: OutputViewOptions = {}) {
    const element = document.createElement('div');
    element.className = 'llm-output-view';
    element.tabIndex = 0;
    element.setAttribute('role', 'region');
    element.setAttribute('aria-label', label);
    element.dataset.empty = 'true';
    if (options.emptyText) element.dataset.emptyText = options.emptyText;
    container.append(element);

    const rows = new Map<string, HTMLElement>();
    let following = true;
    let hasUnread = false;
    let lastTailKey = '';

    const isAtEnd = () => element.scrollHeight - element.scrollTop - element.clientHeight <= 12;
    const notify = (nextFollowing: boolean, nextUnread: boolean) => {
        if (nextFollowing === following && nextUnread === hasUnread) return;
        following = nextFollowing;
        hasUnread = nextUnread;
        options.onFollowChange?.(following, hasUnread);
    };
    const onScroll = () => {
        const atEnd = isAtEnd();
        notify(atEnd, atEnd ? false : hasUnread);
    };
    element.addEventListener('scroll', onScroll, {passive: true});

    function syncRows(entries: readonly OutputEntry[]) {
        const next = new Set(entries.map(entry => entry.id));
        for (const [id, row] of rows) {
            if (!next.has(id)) {row.remove(); rows.delete(id);}
        }
        let cursor = element.firstChild;
        for (const entry of entries) {
            const row = rows.get(entry.id) ?? document.createElement('div');
            if (row.textContent !== entry.text) row.textContent = entry.text;
            rows.set(entry.id, row);
            if (row !== cursor) element.insertBefore(row, cursor);
            cursor = row.nextSibling;
        }
    }

    function update(entries: readonly OutputEntry[]) {
        const atEnd = isAtEnd();
        const anchor = atEnd ? undefined : Array.from(element.children).find(row => row.getBoundingClientRect().bottom > element.getBoundingClientRect().top);
        const top = anchor?.getBoundingClientRect().top;
        const tail = entries[entries.length - 1];
        const tailKey = tail ? `${entries.length}:${tail.id}:${tail.text.length}` : '';
        const tailChanged = !!tailKey && tailKey !== lastTailKey;
        lastTailKey = tailKey;
        element.dataset.empty = entries.length ? 'false' : 'true';
        syncRows(entries);
        if (atEnd) {
            element.scrollTop = element.scrollHeight;
            notify(true, false);
        } else {
            if (anchor?.parentNode === element && top !== undefined) element.scrollTop += anchor.getBoundingClientRect().top - top;
            notify(false, hasUnread || tailChanged);
        }
    }

    function scrollToEnd() {
        element.scrollTop = element.scrollHeight;
        notify(true, false);
    }

    function setEmptyText(text: string) {
        element.dataset.emptyText = text;
    }

    function dispose() {
        element.removeEventListener('scroll', onScroll);
    }

    return {element, update, scrollToEnd, setEmptyText, dispose};
}
