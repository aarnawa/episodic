import 'server-only';
import type { Me } from '@episodic/contracts';
import { cookies, headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { cache } from 'react';

const BASE = process.env.GATEWAY_INTERNAL_URL ?? 'http://localhost:4000';

/**
 * Reads from the gateway as the signed-in reader. A 404 shows the not-found page, and so
 * does a 400: page reads are built from the address, so a malformed one (/shows/x/s5/e1)
 * names a page that doesn't exist rather than something that broke.
 */
export async function get<T>(path: string): Promise<T> {
  const [jar, incoming] = await Promise.all([cookies(), headers()]);
  const cookie = jar.toString();
  const trace = incoming.get('traceparent');
  const res = await fetch(BASE + path, {
    headers: {
      accept: 'application/json',
      ...(cookie ? { cookie } : {}),
      ...(trace ? { traceparent: trace } : {}),
    },
    cache: 'no-store',
    signal: AbortSignal.timeout(8000),
  });
  if (res.status === 404 || res.status === 400) notFound();
  if (!res.ok) throw new Error(`GET ${path} → ${res.status}`);
  return (await res.json()) as T;
}

/** Who is reading. If the gateway can't say, treat them as signed out rather than failing. */
export const getSession = cache(async () => {
  try {
    return (await get<{ user: Me | null }>('/v1/session')).user;
  } catch {
    return null;
  }
});
