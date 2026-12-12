import {formatDateTime} from '@nestos/ui-common';
import type {ChatMessage, ConversationSnapshot} from './contracts';
import type {Translate} from './i18n';
import type {MessageView} from './message';
import {sameMessageTime} from './message-timing';
import type {ToolGroupEntry} from './tool-groups';

export interface HistoryRow {
    readonly view: MessageView;
    message: ChatMessage;
    readonly group: ToolGroupEntry;
    readonly outlineName?: string;
    index: number;
}

export function needsUpdate(previous: ChatMessage, next: ChatMessage): boolean {
    return previous !== next && (previous.revision !== next.revision || previous.toolGroupId !== next.toolGroupId
        || previous.acceptance !== next.acceptance || !sameMessageTime(previous, next));
}

export function updateRow(view: MessageView, index: number, message: ChatMessage, snapshot: ConversationSnapshot,
    t: Translate, locale?: string): HistoryRow {
    view.update(message, snapshot);
    const reasoning = message.role === 'assistant' && message.parts.length > 0 && message.parts.every(part => part.kind === 'reasoning');
    const tools = message.role === 'tool' || message.parts.every(part => part.kind === 'tool')
        ? message.parts.filter(part => part.kind === 'tool') : undefined;
    const group = {id: message.id, element: view.element, groupId: message.toolGroupId, boundary: message.role === 'user',
        tools, timestamp: message.timestamp, continuation: reasoning,
        foldReasoning: reasoning && (message.state === 'complete' || message.state === 'streaming')};
    return {view, message, group, index, outlineName: windowName(message, t, locale)};
}

export function changesLayout(previous: ToolGroupEntry, next: ToolGroupEntry): boolean {
    return !!previous.tools?.length || !!next.tools?.length || previous.boundary !== next.boundary
        || previous.continuation !== next.continuation || previous.foldReasoning !== next.foldReasoning
        || previous.groupId !== next.groupId || (!!next.continuation && previous.timestamp !== next.timestamp);
}

export function promptText(message: ChatMessage): string {
    return message.parts.flatMap(part => part.kind === 'markdown' ? [part.text] : []).join(' ');
}

function windowName(message: ChatMessage, t: Translate, locale?: string): string | undefined {
    if (message.role !== 'user') return undefined;
    const time = message.timing?.submittedAt ?? message.timestamp;
    const summary = promptText(message).replace(/\s+/g, ' ').slice(0, 160);
    return [time ? formatDateTime(new Date(time), locale) : '', summary || t('promptAttachment')].filter(Boolean).join(' · ');
}
