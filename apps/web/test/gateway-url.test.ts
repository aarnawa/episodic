import { describe, expect, it } from 'vitest';
import { gatewayUrl } from '../lib/gateway-url';

const base = 'http://gateway:4000';

describe('gatewayUrl', () => {
  it('drops the /api prefix and keeps the query', () => {
    expect(gatewayUrl('/api/v1/live', '?threads=1', base).href).toBe('http://gateway:4000/v1/live?threads=1');
  });

  it.each(['/api//evil.example/v1', '/api/\\evil.example/v1', '/api///evil.example', '/api/@evil.example', '/api/http://evil.example'])(
    'never leaves the gateway for %s',
    (path) => expect(gatewayUrl(path, '', base).host).toBe('gateway:4000'),
  );
});
