/**
 * Readers with a thread open. Runs inside the benchmark network (see stack.ts), holds
 * LISTENERS live streams, and reports how long each update took to arrive: the arrival time
 * here minus the moment the post happened, as stamped by the discussion service.
 */
import { get } from 'node:http';

const API = process.env.API ?? 'http://gateway:4000';
const threads = (process.env.THREADS ?? '').split(',').filter(Boolean);
const LISTENERS = Number(process.env.LISTENERS ?? 200);
const SECONDS = Number(process.env.SECONDS ?? 60);

const lags: number[] = [];
let connected = 0;
let dropped = 0;
let finishing = false;

function listen(i: number): void {
  const url = `${API}/v1/live?threads=${threads[i % threads.length]}`;
  const req = get(url, { headers: { accept: 'text/event-stream' } }, (res) => {
    if (res.statusCode !== 200) return void dropped++;
    connected++;
    let buffer = '';
    res.setEncoding('utf8');
    res.on('data', (chunk: string) => {
      buffer += chunk;
      for (let end = buffer.indexOf('\n\n'); end >= 0; end = buffer.indexOf('\n\n')) {
        const message = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        const data = message.split('\n').find((l) => l.startsWith('data: '));
        if (!data || !message.includes('event: post.created')) continue;
        const { occurredAt } = JSON.parse(data.slice(6)) as { occurredAt: string };
        lags.push(Date.now() - Date.parse(occurredAt));
      }
    });
    res.on('close', () => {
      if (!finishing) dropped++;
    });
  });
  req.on('error', () => {
    if (!finishing) dropped++;
  });
}

for (let i = 0; i < LISTENERS; i++) listen(i);
setTimeout(() => {
  finishing = true;
  const sorted = [...lags].sort((a, b) => a - b);
  const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? null;
  console.log(
    JSON.stringify({
      listeners: connected,
      dropped,
      received: lags.length,
      p50: at(0.5), p95: at(0.95), p99: at(0.99), max: sorted.at(-1) ?? null,
      underOneSecond: lags.length ? lags.filter((l) => l < 1000).length / lags.length : null,
    }),
  );
  process.exit(0);
}, SECONDS * 1000);
