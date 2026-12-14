import type { SettingsRuntime } from '../runtime';
import type { ConnectionMeta, IConnectionService } from '../contracts/domain';
import { randomUUID } from '../identity';
import { providerTestResult } from './provider-test-result';

export async function probeConnection(runtime: SettingsRuntime, service: IConnectionService,
    connection: ConnectionMeta, output: HTMLElement) {
    const provider = service.getProviders().find(p => p.id === connection.providerId);
    const model = runtime.rules.modelForOperation(connection, provider, 'chat');
    if (!model || !provider) {
        output.textContent = runtime.presentation.t('provider.test.noTextModel');
        return;
    }
    output.textContent = runtime.presentation.t('provider.protocol.testing');
    const operationId = randomUUID(), started = performance.now();
    try {
        const result = await service.testConnection({provider: provider.id, model: model.id,
            protocol: connection.protocol ?? model.preferredProtocol ?? provider.defaultProtocol});
        output.textContent = providerTestResult(runtime, result);
        console.info('connection.test', {operationId, stage:'probe', result:result.success ? 'success' : 'failure',
            code:result.code, durationMs:Math.round(performance.now()-started)});
    } catch {
        output.textContent = runtime.presentation.t('provider.protocol.failed');
        console.warn('connection.test', {operationId, stage:'probe', result:'failure', code:'CONNECTION_TEST_FAILED',
            durationMs:Math.round(performance.now()-started)});
    }
}
