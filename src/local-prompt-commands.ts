import type {Translation} from './contracts';
import {translator} from './i18n';

export function localPromptCommandSuggestions(locale?: 'en' | 'zh-CN', translate?: Translation) {
    const t = translator(locale, translate);
    return [
        {name: 'history', description: t('historyCommand')},
        {name: 'prompt', description: t('savedPromptCommand')},
    ];
}

export function parseLocalPromptCommand(text: string): {name: 'history' | 'prompt'; arguments: string} | undefined {
    const value = text.trim();
    if (value === '/history') return {name: 'history', arguments: ''};
    const prompt = /^\/prompt(?:\s([\s\S]*))?$/.exec(value);
    if (prompt) return {name: 'prompt', arguments: prompt[1] ?? ''};
}
