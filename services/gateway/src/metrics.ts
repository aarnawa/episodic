import { counter, gauge, histogram } from '@episodic/service-kit';

export const sseConnections = gauge({ name: 'sse_connections_active', help: 'Open live-update (SSE) connections on this pod' });

export const sseDeliveryLag = histogram({
  name: 'sse_delivery_lag_seconds',
  help: 'Time from an event happening (occurredAt) to its write on an SSE connection, by message kind',
  labelNames: ['kind'] as const,
  buckets: [0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
});

export const sseMessages = counter({
  name: 'sse_messages_total',
  help: 'Messages written to SSE connections, by kind',
  labelNames: ['kind'] as const,
});

export const rateLimited = counter({
  name: 'gateway_rate_limited_total',
  help: 'Requests refused by a rate limit, by bucket',
  labelNames: ['bucket'] as const,
});

export const sessionsCreated = counter({
  name: 'gateway_sessions_created_total',
  help: 'Sign-ins, by how (register, login)',
  labelNames: ['via'] as const,
});

export const pageDegraded = counter({
  name: 'gateway_page_degraded_total',
  help: 'Page parts left out because a service failed or was slow, by page and part',
  labelNames: ['page', 'part'] as const,
});

export const spoilerReveals = counter({
  name: 'spoiler_shield_locks_total',
  help: 'Episode and overview views that started behind the spoiler shield, by what was shielded',
  labelNames: ['target'] as const,
});

/** Browser timings (LCP, INP, FCP, TTFB) in seconds, by page template. */
export const webVitals = histogram({
  name: 'rum_web_vital_seconds',
  help: 'Core Web Vitals reported by browsers, in seconds, by metric and page template',
  labelNames: ['metric', 'route'] as const,
  buckets: [0.05, 0.1, 0.2, 0.3, 0.5, 0.8, 1, 1.5, 2, 2.5, 3, 4, 6, 10],
});

export const layoutShift = histogram({
  name: 'rum_cls',
  help: 'Cumulative Layout Shift reported by browsers, by page template',
  labelNames: ['route'] as const,
  buckets: [0.01, 0.025, 0.05, 0.1, 0.15, 0.25, 0.5, 1],
});
