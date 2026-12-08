export type RoomSpeakingMode = 'handoff' | 'round-robin' | 'moderator' | 'parallel';
export type RoomConclusionPolicy = 'any' | 'moderator-only' | 'turn-limit-only';
export type RoomMemberRole = 'participant' | 'moderator';
export type RoomMemberTier = 'fast' | 'standard' | 'optimal';

export interface RoomTargetModel {
    id: string;
    label: string;
    reasoningEfforts: Array<{id: string; label: string}>;
}
export interface RoomTarget {
    kind: 'connection' | 'harness';
    id: string;
    name: string;
    providerId?: string;
    isDefault?: boolean;
    models?: RoomTargetModel[];
    defaultModelId?: string;
    defaultReasoningEffort?: string;
    tierModelIds?: Partial<Record<RoomMemberTier, string>>;
    configuredTiers?: RoomMemberTier[];
}
export interface RoomMember {
    alias: string;
    displayName?: string;
    target: Pick<RoomTarget, 'kind' | 'id'>;
    instructions: string;
    role?: RoomMemberRole;
    avatar?: string;
    modelId?: string;
    reasoningEffort?: string;
    tier?: RoomMemberTier;
    maxOutputTokens?: number;
}
export interface RoomSettings {
    title: string;
    rules: string;
    members: RoomMember[];
    maxTurns: number;
    tokenBudget: number;
    speakingMode?: RoomSpeakingMode;
    conclusionPolicy?: RoomConclusionPolicy;
}
export interface RoomSummary {id: string; title: string; updatedAt?: number}
export interface RoomMessage {
    id: string;
    speaker: string;
    text: string;
    durationMs?: number;
    tokens?: number;
    createdAt?: number;
}
export interface RoomArtifact {name: string; content: string; author: string}
export type RoomReason = 'ready' | 'running' | 'stopping' | 'paused' | 'concluded' | 'turn-limit'
    | 'budget' | 'usage-unavailable' | 'target-unavailable' | 'interaction' | 'failed' | 'unverified';
export interface RoomBranchSummary {
    id: string;
    name: string;
    parentBranchId?: string;
    forkMessageId?: string;
    createdAt: number;
    updatedAt: number;
    messageCount: number;
    artifactCount: number;
    usedTokens: number;
    reason: RoomReason;
}
export interface RoomProgress {
    visited: string[];
    queued: string[];
    synthesizer?: string;
    synthesizing?: boolean;
}
export interface RoomView {
    archiveAvailable?: boolean;
    archivedAt?: number;
    id: string;
    updatedAt?: number;
    revision: number;
    settings: RoomSettings;
    messages: RoomMessage[];
    liveMessages?: RoomMessage[];
    artifacts: RoomArtifact[];
    usedTokens: number;
    turns: number;
    reason: RoomReason;
    speaker?: string;
    activeSpeakers?: string[];
    errorCode?: string;
    activeOperationId?: string;
    operationAccepted?: boolean;
    nativeSession?: {profileId: string; sessionId: string};
    activeBranchId?: string;
    branches?: RoomBranchSummary[];
    progress?: RoomProgress;
}
export interface RoomReferencePreview {
    digest: string;
    items: readonly {title: string; markdown: string; truncated?: boolean}[];
}
export type RoomAction =
    | {kind: 'save'; revision: number; settings: RoomSettings}
    | {kind: 'send'; text: string; referenceDigest?: string}
    | {kind: 'continue'; speaker?: string}
    | {kind: 'summarize'; speaker?: string}
    | {kind: 'pause'; expectedExecutionRef?: string}
    | {kind: 'verify'}
    | {kind: 'archive' | 'unarchive'}
    | {kind: 'artifact'; revision: number; name: string; content: string}
    | {kind: 'branch.create'; revision: number; name?: string; inheritArtifacts?: boolean; forkMessageId?: string}
    | {kind: 'branch.switch'; revision: number; branchId: string}
    | {kind: 'branch.rename'; revision: number; branchId: string; name: string}
    | {kind: 'branch.delete'; revision: number; branchId: string};
