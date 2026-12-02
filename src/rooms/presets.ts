import type {RoomRoleDefinition, RoomTemplate} from './host';
import type {RoomMember, RoomSettings, RoomTarget} from './models';

export function materializeRoomRole(role: RoomRoleDefinition): RoomMember {
    return {...role, target: role.target ?? {kind: 'connection', id: ''}};
}

export function defaultRoomConnection(targets: RoomTarget[]): RoomTarget | undefined {
    const connections = targets.filter(target => target.kind === 'connection');
    return connections.find(target => target.isDefault)
        ?? (connections.length === 1 && connections[0].isDefault === undefined ? connections[0] : undefined);
}

export function suggestRoomTarget(role: RoomRoleDefinition, targets: RoomTarget[]): RoomMember {
    const target = defaultRoomConnection(targets);
    return materializeRoomRole({...role, target: role.target ?? (target && {kind: target.kind, id: target.id})});
}

export function effectiveModelKey(target: RoomTarget, role: RoomRoleDefinition): string {
    const model = role.modelId ?? target.tierModelIds?.[role.tier ?? 'standard'] ?? target.defaultModelId;
    return JSON.stringify([target.providerId ?? target.id, model]);
}

export function buildPresetSettings(template: RoomTemplate, targets: RoomTarget[], title: string): RoomSettings {
    const members = template.roles.map(role => suggestRoomTarget(role, targets));
    return {...template.settings, title: title.trim() || (members.length ? template.name : ''), members};
}
