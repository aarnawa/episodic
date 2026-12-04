import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { InternalAuth } from '../src/auth.ts';
import { BaseConfig, flag, flagOn, loadConfig } from '../src/config.ts';
import { decodeCursor, encodeCursor, uuidv7 } from '../src/ids.ts';

const SECRET = 'a-test-secret-that-is-long-enough-0123456789';
const ana = { id: '01a2e000-0000-7000-8000-000000000001', handle: 'ana', role: 'member' as const };

describe('InternalAuth', () => {
  it('round-trips the calling service and the user', async () => {
    const gateway = new InternalAuth(SECRET, 'gateway');
    const journal = new InternalAuth(SECRET, 'journal');
    expect(await journal.verify(await gateway.sign(ana))).toEqual({ caller: 'gateway', user: ana });
    expect(await journal.verify(await gateway.sign(null))).toEqual({ caller: 'gateway', user: null });
  });

  it('reuses a token briefly instead of signing on every call', async () => {
    const auth = new InternalAuth(SECRET, 'gateway');
    expect(await auth.sign(ana)).toBe(await auth.sign(ana));
    expect(await auth.sign(ana)).not.toBe(await auth.sign({ ...ana, role: 'admin' }));
  });

  it('rejects tokens signed with another secret or altered in transit', async () => {
    const token = await new InternalAuth(SECRET, 'gateway').sign(ana);
    await expect(new InternalAuth(`${SECRET}-other`, 'journal').verify(token)).rejects.toThrow();
    const [h, p, s] = token.split('.');
    const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(p!, 'base64url').toString()), role: 'admin' })).toString('base64url');
    await expect(new InternalAuth(SECRET, 'journal').verify(`${h}.${forged}.${s}`)).rejects.toThrow();
  });
});

describe('config', () => {
  const Config = BaseConfig.extend({ PORT: z.coerce.number().int().default(4000), FEATURE: flag, CACHE: flagOn });
  const env = { SERVICE_NAME: 'test', INTERNAL_JWT_SECRET: SECRET };

  it('applies defaults and reads true/false settings', () => {
    expect(loadConfig(Config, env)).toMatchObject({ PORT: 4000, FEATURE: false, CACHE: true, LOG_LEVEL: 'info', NODE_ENV: 'development' });
    expect(loadConfig(Config, { ...env, FEATURE: '1', CACHE: 'false' })).toMatchObject({ FEATURE: true, CACHE: false });
    // An empty value (FOO= in a .env file) means "use the default".
    expect(loadConfig(Config, { ...env, FEATURE: '', CACHE: '' })).toMatchObject({ FEATURE: false, CACHE: true });
  });

  it('reports every problem at once', () => {
    expect(() => loadConfig(Config, { INTERNAL_JWT_SECRET: 'short', FEATURE: 'maybe' })).toThrow(
      /SERVICE_NAME[\s\S]*INTERNAL_JWT_SECRET: INTERNAL_JWT_SECRET must be at least 32 characters[\s\S]*FEATURE/,
    );
  });
});

describe('ids', () => {
  it('makes time-ordered v7 UUIDs', () => {
    const a = uuidv7(1_700_000_000_000);
    const b = uuidv7(1_700_000_000_001);
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(a < b).toBe(true);
    expect(a.slice(0, 13)).toBe('018bcfe5-6800');
  });

  it('round-trips cursors and ignores garbage', () => {
    expect(decodeCursor(encodeCursor({ at: '2026-01-01', id: 'x' }))).toEqual({ at: '2026-01-01', id: 'x' });
    expect(decodeCursor('%%%')).toBeNull();
    expect(decodeCursor(undefined)).toBeNull();
  });
});
