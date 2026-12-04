import type { DatasetSize } from './dataset.ts';
import type { Measured } from './prometheus.ts';

/** Milliseconds, as k6 measured them from the client side. */
export interface Trend {
  p50: number;
  p95: number;
  p99: number;
  max: number;
  count: number;
}

export interface Section {
  at: string;
  passed: boolean;
  /** Programs waiting to run on the machine just before the test, per core (1 = fully busy). */
  hostLoad: number;
  client?: Record<string, Trend>;
  numbers?: Record<string, number>;
  /** From Prometheus, over the seconds the test ran. */
  server?: Measured;
  steps?: {
    pageViewsPerSecond: number;
    requestsPerSecond: number;
    latency: Trend;
    failedRate: number;
    dropped: number;
  }[];
  streams?: {
    listeners: number;
    dropped: number;
    received: number;
    p50: number | null;
    p95: number | null;
    p99: number | null;
    max: number | null;
    underOneSecond: number | null;
  };
  arms?: {
    arm: string;
    latency: Trend;
    requests?: number;
    rttMs?: number;
    bytes?: number;
    callsPerPage?: number;
    server?: Measured;
  }[];
}

export interface Results {
  environment: {
    machine: string;
    cores: number;
    memoryGiB: number;
    os: string;
    docker: { version: string; cpus: number; memoryGiB: number };
    commit: string;
    contentHash: string;
    k6: string;
  };
  limits: { name: string; cpus: number; memoryMiB: number }[];
  dataset: DatasetSize;
  sections: Partial<Record<string, Section>>;
}
