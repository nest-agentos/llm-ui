import type {ChatOptions} from '../contracts';
import type {RoomMember, RoomSettings} from './models';

export type RoomTranslate = (key: string, params?: Record<string, string>) => string;

export interface RoomMarkdown {
    getText(): string;
    focus(): void;
    destroy(): void | Promise<void>;
}

export interface RoomAvatar {
    id: string;
    icon: string;
    color: string;
}

export interface RoomPresentation {
    translate: RoomTranslate;
    presentButton?: ChatOptions['presentButton'];
    onDictationDiagnostic?: ChatOptions['onDictationDiagnostic'];
    showDictation?: boolean;
    showMemberOutputLimit?: boolean;
    markdown?: (host: HTMLElement, text: string, editable: boolean) => Promise<RoomMarkdown>;
    copyIcon?: string;
    copyMarkdown?: (text: string) => Promise<void>;
    locale?: ChatOptions['locale'];
    avatars: readonly RoomAvatar[];
    profiles: {read(): unknown; write(value: unknown): void};
    roleGroups?: readonly {id: string; label: string}[];
    builtinRoles?: readonly RoomRoleProfile[];
    templates?: readonly RoomTemplate[];
}

export interface RoomRoleProfile {
    id: string;
    group?: string;
    member: RoomRoleDefinition;
}

export type RoomRoleDefinition = Omit<RoomMember, 'target'> & {target?: RoomMember['target']};

export interface RoomTemplate {
    id: string;
    name: string;
    group?: string;
    description?: string;
    settings: Omit<RoomSettings, 'title' | 'members'>;
    roles: readonly RoomRoleDefinition[];
}

export function resolveRoomAvatar(avatars: readonly RoomAvatar[], id?: string, index = 0): RoomAvatar {
    return avatars.find(avatar => avatar.id === id) ?? avatars[index % avatars.length]
        ?? {id: '', icon: '', color: 'currentColor'};
}
