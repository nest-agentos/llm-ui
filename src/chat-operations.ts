import type {ChatMessage, ConversationSnapshot, JsonValue, OperationReceipt, OperationRecord} from './contracts';
import type {Translate} from './i18n';
import {getOperationCallInput} from './submission-input';

export function unresolved(record: OperationRecord): boolean {
    return record.status === 'submitting' || record.status === 'unknown';
}

export function submissionRecord(record: OperationRecord): boolean {
    return record.kind === 'send' || record.kind === 'command' && !!record.input && typeof record.input === 'object'
        && !Array.isArray(record.input) && (record.input as Record<string, JsonValue>).kind === 'prompt';
}

export function visibleRecords(records: readonly OperationRecord[]): readonly OperationRecord[] {
    let accepted = -1;
    records.forEach((record, index) => {if (submissionRecord(record) && record.status === 'accepted') accepted = index;});
    return records.filter((record, index) => index >= accepted || record.status !== 'rejected' || !submissionRecord(record));
}

/** One scoped ledger and one history snapshot per notification. Previews never supply acceptance evidence. */
export class ChatOperations {
    private readonly byId = new Map<string, OperationRecord>();
    private readonly submissions = new Set<string>();
    private readonly confirmed = new Map<string, string>();

    constructor(private readonly snapshot: ConversationSnapshot, readonly records: readonly OperationRecord[]) {
        for (const record of records) {
            this.byId.set(record.context.operationId, record);
            if (submissionRecord(record)) this.submissions.add(record.context.operationId);
        }
        if (!this.submissions.size) return;
        for (const message of snapshot.messages) {
            if (message.role === 'user' && message.acceptance === 'confirmed' && message.submissionId
                && this.submissions.has(message.submissionId) && !this.confirmed.has(message.submissionId))
                this.confirmed.set(message.submissionId, message.id);
        }
    }

    confirmations(): Map<OperationRecord, OperationReceipt> {
        const result = new Map<OperationRecord, OperationReceipt>();
        for (const receipt of this.snapshot.operationReceipts ?? []) {
            const record = this.byId.get(receipt.operationId);
            if (!record || result.has(record)) continue;
            const enrich = record.status === 'accepted' && receipt.status === 'accepted'
                && !record.observedUserMessageId && !!receipt.observedUserMessageId;
            if (unresolved(record) || enrich) result.set(record, receipt);
        }
        this.addConfirmedMessages(result);
        return result;
    }

    private addConfirmedMessages(result: Map<OperationRecord, OperationReceipt>): void {
        for (const [operationId, observedUserMessageId] of this.confirmed) {
            const record = this.byId.get(operationId)!;
            if (!unresolved(record) && (record.status !== 'accepted' || record.observedUserMessageId)) continue;
            const prior = result.get(record);
            if (!prior) result.set(record, {status: 'accepted', operationId, observedUserMessageId});
            else if (prior.status === 'accepted' && !prior.observedUserMessageId) result.set(record, {...prior, observedUserMessageId});
        }
    }

    messages(visible: readonly OperationRecord[], t: Translate): readonly ChatMessage[] {
        if (!this.submissions.size) return this.snapshot.messages;
        const messages = this.snapshot.messages.filter(message => !(message.role === 'user' && message.acceptance === 'optimistic'
            && message.submissionId !== undefined && this.submissions.has(message.submissionId)));
        const previews = new Map(this.snapshot.operationMessages?.map(item => [item.operationId, item.message]));
        for (const record of visible) {
            const id = record.context.operationId;
            if (!this.submissions.has(id) || record.observedUserMessageId || this.confirmed.has(id)) continue;
            const preview = record.status === 'accepted' ? previews.get(id) : undefined;
            if (preview !== null) messages.push(preview ?? temporaryMessage(record, t));
        }
        return messages;
    }
}

export function responseIndex(records: readonly OperationRecord[]): Map<string, OperationRecord> {
    const responses = new Map<string, OperationRecord>();
    for (const record of records) {
        const input = record.input;
        if (record.kind !== 'respond' || record.status === 'rejected' || !input || typeof input !== 'object'
            || !('id' in input) || typeof input.id !== 'string' || typeof input.revision !== 'number') continue;
        const key = input.id + ':' + input.revision;
        if (!responses.has(key)) responses.set(key, record);
    }
    return responses;
}

function temporaryMessage(record: OperationRecord, t: Translate): ChatMessage {
    const input = getOperationCallInput(record);
    const status = t(record.status === 'submitting' ? 'pending' : record.status);
    return { id: `operation:${record.context.operationId}`, revision: ['submitting', 'accepted', 'unknown', 'rejected'].indexOf(record.status),
        role: 'user', statusLabel: record.message ? `${status} · ${record.message}` : status, state: record.status === 'rejected' ? 'failed' : 'pending', timing: {submittedAt: record.submittedAt},
        parts: [{ id: 'text', kind: 'markdown', text: record.draft?.text ?? '' },
            ...(input ? [{id: 'arguments', kind: 'json' as const, label: t('arguments'), value: input.values}] : []),
            ...(record.draft?.attachments ?? []).map(item => ({ id: item.id, kind: 'attachment' as const, file: item.file }))],
    };
}
