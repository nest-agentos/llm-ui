import {button, element, presentButton} from './dom';
import {translator} from './i18n';
import {randomUUID} from './random';

interface SpeechResult {
    readonly isFinal: boolean;
    readonly [index: number]: {readonly transcript: string} | undefined;
}

interface SpeechEvents {
    result: Event & {readonly resultIndex: number; readonly results: ArrayLike<SpeechResult>};
    error: Event & {readonly error: string};
    start: Event;
    end: Event;
}

interface SpeechRecognition {
    lang: string;
    continuous: boolean;
    interimResults: boolean;
    start(): void;
    stop(): void;
    abort(): void;
    addEventListener<K extends keyof SpeechEvents>(type: K, listener: (event: SpeechEvents[K]) => void): void;
    removeEventListener<K extends keyof SpeechEvents>(type: K, listener: (event: SpeechEvents[K]) => void): void;
}

type SpeechConstructor = new () => SpeechRecognition;
type Issue = 'Unsupported' | 'Permission' | 'Microphone' | 'Network' | 'NoSpeech' | 'Language' | 'StopTimeout' | 'Failed';

export interface DictationDiagnostic {
    readonly operationId: string;
    readonly stage: 'start' | 'stop' | 'recognize' | 'cleanup';
    readonly result: 'requested' | 'success' | 'failure' | 'cancelled';
    readonly durationMs: number;
    readonly code?: Issue;
}

interface DictationOptions {
    readonly textarea: HTMLTextAreaElement;
    readonly updateText: (text: string) => void;
    readonly locale?: Parameters<typeof translator>[0];
    readonly translate?: Parameters<typeof translator>[1];
    readonly presentButton?: Parameters<typeof presentButton>[2];
    readonly onDiagnostic?: (event: DictationDiagnostic) => void;
}

interface Attempt {
    readonly operationId: string;
    readonly started: number;
    readonly recognition: SpeechRecognition;
    readonly consumed: Set<number>;
    release: () => void;
    stopping?: ReturnType<typeof setTimeout>;
}

const recognitionIssues: Readonly<Record<string, Issue>> = {
    'not-allowed': 'Permission', 'service-not-allowed': 'Permission', 'audio-capture': 'Microphone',
    network: 'Network', 'no-speech': 'NoSpeech', 'language-not-supported': 'Language',
};

function exceptionIssue(error: unknown): Issue {
    const name = (error as {name?: unknown} | undefined)?.name;
    return name === 'NotAllowedError' || name === 'SecurityError' ? 'Permission' : 'Failed';
}

export class DictationControl {
    readonly button: HTMLButtonElement;
    readonly feedback = element('p', 'llm-chat__dictation-feedback');
    private readonly t: ReturnType<typeof translator>;
    private attempt?: Attempt;

    constructor(private readonly options: DictationOptions) {
        this.t = translator(options.locale, options.translate);
        this.button = presentButton(button(this.t('dictationStart'), () => this.toggle()), 'dictation', options.presentButton);
        this.feedback.setAttribute('role', 'status');
        this.render();
    }

    private toggle(): void {
        if (this.button.disabled) return;
        if (this.attempt) this.stop(this.attempt);
        else this.start();
    }

    private start(): void {
        const operation = {operationId: randomUUID(), started: Date.now()};
        const host = this.options.textarea.ownerDocument.defaultView as (Window & {
            SpeechRecognition?: SpeechConstructor; webkitSpeechRecognition?: SpeechConstructor;
        }) | null;
        const Recognition = host?.SpeechRecognition ?? host?.webkitSpeechRecognition;
        if (typeof Recognition !== 'function') {this.fail(operation, 'start', 'Unsupported'); return;}
        let attempt: Attempt | undefined;
        try {
            const recognition = new Recognition();
            recognition.lang = this.options.locale ?? 'zh-CN';
            recognition.continuous = true;
            recognition.interimResults = false;
            attempt = this.attempt = {...operation, recognition, consumed: new Set(), release: () => {}};
            this.listen(attempt);
            this.render();
            this.report(operation, 'start', 'requested');
            recognition.start();
        } catch (error) {
            if (!attempt || this.attempt === attempt) {
                this.fail(operation, 'start', exceptionIssue(error));
                if (attempt) this.finish(attempt, true, 'failure');
            }
        }
    }

    private listen(attempt: Attempt): void {
        const {recognition} = attempt;
        const result = (event: SpeechEvents['result']) => this.results(attempt, event);
        const start = () => {if (this.attempt === attempt) this.report(attempt, 'start', 'success');};
        const end = () => this.finish(attempt, false, 'success');
        const error = (event: SpeechEvents['error']) => {
            if (this.attempt !== attempt) return;
            const issue = Object.hasOwn(recognitionIssues, event.error) ? recognitionIssues[event.error] : 'Failed';
            this.fail(attempt, 'recognize', issue);
            this.finish(attempt, true, 'failure');
        };
        const document = this.options.textarea.ownerDocument;
        const visibility = () => {if (document.hidden && this.attempt === attempt) this.reset();};
        attempt.release = () => {
            document.removeEventListener('visibilitychange', visibility);
            recognition.removeEventListener('result', result);
            recognition.removeEventListener('start', start);
            recognition.removeEventListener('end', end);
            recognition.removeEventListener('error', error);
        };
        recognition.addEventListener('result', result);
        recognition.addEventListener('start', start);
        recognition.addEventListener('end', end);
        recognition.addEventListener('error', error);
        document.addEventListener('visibilitychange', visibility);
    }

    private results(attempt: Attempt, event: SpeechEvents['result']): void {
        if (this.attempt !== attempt) return;
        const transcripts: string[] = [];
        for (let i = event.resultIndex; i < event.results.length; i++) {
            const result = event.results[i];
            if (!result?.isFinal || attempt.consumed.has(i)) continue;
            attempt.consumed.add(i);
            const text = result[0]?.transcript.trim();
            if (text) transcripts.push(text);
        }
        if (!transcripts.length) return;
        const {textarea, updateText} = this.options;
        const {value, selectionStart, selectionEnd, selectionDirection} = textarea;
        const separator = value && !/\s$/.test(value) ? ' ' : '';
        updateText(value + separator + transcripts.join(' '));
        if (this.attempt === attempt) {
            textarea.setSelectionRange(selectionStart, selectionEnd, selectionDirection);
            this.report(attempt, 'recognize', 'success');
        }
    }

    private stop(attempt: Attempt): void {
        if (attempt.stopping !== undefined) return;
        attempt.stopping = setTimeout(() => {
            this.fail(attempt, 'stop', 'StopTimeout');
            this.finish(attempt, true, 'failure');
        }, 5000);
        this.render();
        try {this.report(attempt, 'stop', 'requested'); attempt.recognition.stop();}
        catch (error) {
            if (this.attempt !== attempt) return;
            this.fail(attempt, 'stop', exceptionIssue(error));
            this.finish(attempt, true, 'failure');
        }
    }

    reset(): void {
        if (this.attempt) this.finish(this.attempt, true, 'cancelled');
        this.render();
    }

    destroy(): void {
        this.reset();
        this.button.disabled = true;
    }

    private finish(attempt: Attempt, abort: boolean, result: 'success' | 'failure' | 'cancelled'): void {
        if (this.attempt !== attempt) return;
        this.attempt = undefined;
        clearTimeout(attempt.stopping);
        attempt.release();
        if (result === 'success') this.render();
        else this.renderButton();
        try {
            if (abort) attempt.recognition.abort();
            this.report(attempt, 'cleanup', result === 'cancelled' ? 'cancelled' : 'success');
        } catch {this.report(attempt, 'cleanup', 'failure', 'Failed');}
    }

    private render(): void {
        this.renderButton();
        this.feedback.textContent = this.attempt ? this.t(this.attempt.stopping === undefined ? 'dictationListening' : 'dictationFinishing') : '';
    }

    private renderButton(): void {
        const label = this.t(!this.attempt ? 'dictationStart' : this.attempt.stopping === undefined ? 'dictationStop' : 'dictationFinishing');
        this.button.title = label;
        this.button.setAttribute('aria-label', label);
        this.button.setAttribute('aria-pressed', String(!!this.attempt));
        if (!this.button.dataset.chatIcon) this.button.textContent = label;
    }

    private fail(attempt: Pick<Attempt, 'operationId' | 'started'>, stage: DictationDiagnostic['stage'], issue: Issue): void {
        this.feedback.textContent = this.t(`dictation${issue}`);
        this.report(attempt, stage, 'failure', issue);
    }

    private report({operationId, started}: Pick<Attempt, 'operationId' | 'started'>, stage: DictationDiagnostic['stage'],
        result: DictationDiagnostic['result'], code?: Issue): void {
        try {this.options.onDiagnostic?.({operationId, stage, result, durationMs: Date.now() - started, ...(code ? {code} : {})});}
        catch { /* Diagnostics are advisory. */ }
    }
}
