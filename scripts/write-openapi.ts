/**
 * Writes services/<name>/openapi.json from the shared zod contracts.
 *   node scripts/write-openapi.ts identity          write the spec
 *   node scripts/write-openapi.ts identity --check  fail if the committed spec is stale (CI)
 * It registers each contract route on a bare server with stub handlers, so no database is needed.
 */
import * as contracts from '@episodic/contracts';
import type { RouteSpec } from '@episodic/contracts';
import { createLogger, createServer, InternalAuth, route } from '@episodic/service-kit';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const [name, flag] = process.argv.slice(2);
const routes = (contracts as Record<string, unknown>)[`${name}Routes`] as Record<string, RouteSpec> | undefined;
if (!name || !routes) {
  console.error(`usage: write-openapi.ts <service> [--check]; no "${name}Routes" export in @episodic/contracts`);
  process.exit(2);
}

const app = await createServer({
  name,
  logger: createLogger({ service: name, level: 'silent' }),
  auth: new InternalAuth('x'.repeat(32), name),
  publicPrefix: name === 'gateway' ? '/v1' : undefined,
});
for (const spec of Object.values(routes)) {
  route(app, spec, async () => {
    throw new Error('stub');
  });
}
await app.ready();
const json = `${JSON.stringify(app.swagger(), null, 2)}\n`;
await app.close();

const out = fileURLToPath(new URL(`../services/${name}/openapi.json`, import.meta.url));
if (flag === '--check') {
  const current = await readFile(out, 'utf8').catch(() => '');
  if (current !== json) {
    console.error(`services/${name}/openapi.json is out of date. Run: pnpm --filter @episodic/${name} openapi`);
    process.exit(1);
  }
  console.log(`services/${name}/openapi.json is current`);
} else {
  await writeFile(out, json);
  console.log(`wrote services/${name}/openapi.json (${Object.keys(routes).length} operations)`);
}
