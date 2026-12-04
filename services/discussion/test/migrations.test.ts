import { migrateAsServiceRole } from '@episodic/testkit';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const folder = fileURLToPath(new URL('../drizzle', import.meta.url));

describe('migrations', () => {
  it('apply as the service’s own role, with every replica migrating at once', async () => {
    const result = await migrateAsServiceRole({ schema: 'discussion', folder, replicas: 4 });
    expect(result.applied).toBe(result.expected);
    expect(result.tables).toBeGreaterThan(0);
    expect(result.ownedByOthers).toEqual([]);
  });
});
