'use client';
import { useParams, usePathname } from 'next/navigation';
import { useReportWebVitals } from 'next/web-vitals';
import { useCallback, useEffect, useRef } from 'react';

const NAMES = new Set(['LCP', 'INP', 'CLS', 'FCP', 'TTFB']);
interface Metric {
  name: string;
  value: number;
  rating: string;
  route: string;
}

/** The page's template, so /shows/severance/1/9 reports as /shows/[show]/[season]/[episode]. */
function template(path: string, params: Record<string, string | string[] | undefined>) {
  let out = path;
  for (const [key, value] of Object.entries(params)) {
    if (typeof value === 'string') out = out.replace(`/${value}`, `/[${key}]`);
  }
  return out;
}

/** Sends real visitors' web vitals to the gateway, which exposes them to Prometheus. */
export function WebVitals() {
  const path = usePathname();
  const params = useParams() as Record<string, string | string[] | undefined>;
  const route = useRef('');
  useEffect(() => {
    route.current = template(path, params);
  }, [path, params]);
  const queue = useRef<Metric[]>([]);

  const flush = useCallback(() => {
    if (!queue.current.length) return;
    const metrics = queue.current.splice(0, 20);
    const body = new Blob([JSON.stringify({ metrics })], { type: 'application/json' });
    navigator.sendBeacon('/api/v1/rum', body);
  }, []);
  useEffect(() => {
    const onHide = () => document.visibilityState === 'hidden' && flush();
    addEventListener('visibilitychange', onHide);
    return () => removeEventListener('visibilitychange', onHide);
  }, [flush]);

  const report = useCallback((m: { name: string; value: number; rating: string }) => {
    if (NAMES.has(m.name)) queue.current.push({ name: m.name, value: m.value, rating: m.rating, route: route.current });
  }, []);
  useReportWebVitals(report as Parameters<typeof useReportWebVitals>[0]);
  return null;
}
