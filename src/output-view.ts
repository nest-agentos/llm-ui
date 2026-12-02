export interface OutputEntry {
    id: string;
    text: string;
}

/** A passive, independently scrollable transcript for host-owned layouts. */
export function createOutputView(container: HTMLElement, label: string) {
    const element = document.createElement('div');
    element.className = 'llm-output-view';
    element.tabIndex = 0;
    element.setAttribute('role', 'region');
    element.setAttribute('aria-label', label);
    container.append(element);
    const rows = new Map<string, HTMLElement>();

    function update(entries: readonly OutputEntry[]) {
        const atEnd = element.scrollHeight - element.scrollTop - element.clientHeight <= 8;
        const anchor = Array.from(element.children).find(row => row.getBoundingClientRect().bottom > element.getBoundingClientRect().top);
        const top = anchor?.getBoundingClientRect().top;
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
        if (atEnd) element.scrollTop = element.scrollHeight;
        else if (anchor?.parentNode === element && top !== undefined) element.scrollTop += anchor.getBoundingClientRect().top - top;
    }
    return {element, update, scrollToEnd: () => {element.scrollTop = element.scrollHeight;}};
}
