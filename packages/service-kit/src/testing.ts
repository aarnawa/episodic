import type { AuthUser } from '@episodic/contracts';
import { InternalAuth } from './auth.ts';
import { registry } from './metrics.ts';

export const TEST_SECRET = 'test-secret-test-secret-test-secret-0123456789';

export const testAuth = (service = 'test') => new InternalAuth(TEST_SECRET, service);

export async function bearer(user: AuthUser | null = null, service = 'gateway'): Promise<{ authorization: string }> {
  return { authorization: `Bearer ${await testAuth(service).sign(user)}` };
}

export interface Sample {
  name: string;
  labels: Record<string, string>;
  value: number;
}

/** Parse Prometheus text exposition into samples, for metric contract tests. */
export function parseMetrics(text: string): Sample[] {
  const samples: Sample[] = [];
  for (const line of text.split('\n')) {
    if (!line || line.startsWith('#')) continue;
    const m = line.match(/^([a-zA-Z_:][a-zA-Z0-9_:]*)(?:\{(.*)\})?\s+(\S+)/);
    if (!m) continue;
    const labels: Record<string, string> = {};
    for (const pair of (m[2] ?? '').matchAll(/([a-zA-Z_][a-zA-Z0-9_]*)="((?:[^"\\]|\\.)*)"/g)) {
      labels[pair[1]!] = pair[2]!;
    }
    samples.push({ name: m[1]!, labels, value: Number(m[3]) });
  }
  return samples;
}

/** Sum of a metric's samples that match the given labels. */
export async function metricValue(name: string, labels: Record<string, string> = {}): Promise<number> {
  const samples = parseMetrics(await registry.metrics());
  return samples
    .filter((s) => s.name === name && Object.entries(labels).every(([k, v]) => s.labels[k] === v))
    .reduce((sum, s) => sum + s.value, 0);
}
