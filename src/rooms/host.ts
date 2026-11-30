import type {ChatOptions} from '../contracts';

export type RoomTranslate = (key: string, params?: Record<string, string>) => string;

export interface RoomAvatar {
    id: string;
    icon: string;
    color: string;
}

export interface RoomPresentation {
    translate: RoomTranslate;
    locale?: ChatOptions['locale'];
    avatars: readonly RoomAvatar[];
    profiles: {read(): unknown; write(value: unknown): void};
}

export function resolveRoomAvatar(avatars: readonly RoomAvatar[], id?: string, index = 0): RoomAvatar {
    return avatars.find(avatar => avatar.id === id) ?? avatars[index % avatars.length]
        ?? {id: '', icon: '', color: 'currentColor'};
}
