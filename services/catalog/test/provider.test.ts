import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { TvmazeProvider } from '../src/provider.ts';

let server: Server;
let calls = 0;
beforeAll(async () => {
  server = createServer((_req, res) => {
    calls++;
    res.setHeader('content-type', 'application/json').end('[]');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
});
afterAll(() => new Promise((resolve) => server.close(resolve)));

it('spaces its calls out, and turns searches away when too many are already waiting', async () => {
  const provider = new TvmazeProvider({ baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, minIntervalMs: 600 });
  const started = Date.now();
  const results = await Promise.allSettled(['a', 'b', 'c', 'd', 'e', 'f'].map((q) => provider.search(q)));

  // Places at 0, 600 and 1,200 ms are within the limit; the next would be 1,800 ms away.
  expect(results.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled', 'fulfilled', 'rejected', 'rejected', 'rejected']);
  expect(calls).toBe(3);
  expect(Date.now() - started).toBeGreaterThanOrEqual(1150);

  // The ones turned away took no place in the line.
  await expect(provider.search('g')).resolves.toEqual([]);
});
