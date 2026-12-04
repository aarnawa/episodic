/**
 * OpenTelemetry bootstrap. Load it before the app with
 *   node --import @episodic/service-kit/tracing src/main.ts
 * Tracing stays off unless OTEL_EXPORTER_OTLP_ENDPOINT is set, so local runs and tests
 * pay nothing for it.
 */
import { register } from 'node:module';

const endpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT;

if (endpoint) {
  // ESM modules need the import-in-the-middle loader hook to be patched.
  register('@opentelemetry/instrumentation/hook.mjs', import.meta.url);

  const [{ NodeSDK }, { getNodeAutoInstrumentations }, { OTLPTraceExporter }] = await Promise.all([
    import('@opentelemetry/sdk-node'),
    import('@opentelemetry/auto-instrumentations-node'),
    import('@opentelemetry/exporter-trace-otlp-http'),
  ]);

  const sdk = new NodeSDK({
    serviceName: process.env.SERVICE_NAME ?? process.env.OTEL_SERVICE_NAME ?? 'episodic',
    traceExporter: new OTLPTraceExporter({ url: `${endpoint.replace(/\/$/, '')}/v1/traces` }),
    instrumentations: [
      getNodeAutoInstrumentations({
        '@opentelemetry/instrumentation-fs': { enabled: false },
        '@opentelemetry/instrumentation-dns': { enabled: false },
        '@opentelemetry/instrumentation-net': { enabled: false },
        '@opentelemetry/instrumentation-http': {
          ignoreIncomingRequestHook: (req) => /^\/(livez|readyz|metrics)/.test(req.url ?? ''),
        },
      }),
    ],
  });
  sdk.start();
  process.once('beforeExit', () => void sdk.shutdown());
}
