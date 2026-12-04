import {observePopupDismiss as observeDismiss} from '@nestos/ui-common';

export function observePopupDismiss(roots: readonly HTMLElement[], close: () => void): () => void {
    return observeDismiss(roots, close, node => node.closest<HTMLElement>('.llm-popup') ?? node);
}
