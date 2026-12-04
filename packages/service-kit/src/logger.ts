import { trace } from '@opentelemetry/api';
import { pino, type Logger, type LoggerOptions } from 'pino';

export type { Logger };

export function createLogger(opts: { service: string; level?: string; pretty?: boolean }): Logger {
  const options: LoggerOptions = {
    level: opts.level ?? 'info',
    base: { service: opts.service },
    redact: {
      paths: [
        'req.headers.authorization',
        'req.headers.cookie',
        'res.headers["set-cookie"]',
        '*.password',
        '*.passwordHash',
        'password',
      ],
      censor: '[redacted]',
    },
    // Attach the active trace so logs and traces can be joined in Grafana.
    mixin() {
      const span = trace.getActiveSpan();
      if (!span) return {};
      const ctx = span.spanContext();
      return { trace_id: ctx.traceId, span_id: ctx.spanId };
    },
    timestamp: pino.stdTimeFunctions.isoTime,
  };
  if (opts.pretty) {
    options.transport = { target: 'pino-pretty', options: { colorize: true, singleLine: true } };
  }
  return pino(options);
}
