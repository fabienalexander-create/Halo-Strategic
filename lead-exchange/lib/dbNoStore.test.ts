import { afterEach, describe, expect, it, vi } from 'vitest';
import { neonConfig } from '@neondatabase/serverless';

describe('database requests are never cached', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('importing the access checks installs a no-store fetch on the database client', async () => {
    await import('./requireAdmin');
    await import('./requireBuyer');
    expect(typeof neonConfig.fetchFunction).toBe('function');
    const { noStoreFetch } = await import('./dbNoStore');
    expect(neonConfig.fetchFunction).toBe(noStoreFetch);
  });

  it('every request it makes carries cache: no-store, keeping the method, body and headers', async () => {
    const seen: RequestInit[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url: unknown, init: RequestInit) => { seen.push(init); return new Response('{}'); }));
    const { noStoreFetch } = await import('./dbNoStore');
    await noStoreFetch('https://db.example.test/sql', { method: 'POST', body: '{"query":"SELECT 1"}', headers: { 'x-a': '1' }, cache: 'force-cache' });
    await noStoreFetch('https://db.example.test/sql');
    expect(seen[0]).toMatchObject({ method: 'POST', body: '{"query":"SELECT 1"}', headers: { 'x-a': '1' }, cache: 'no-store' });
    expect(seen[1]).toMatchObject({ cache: 'no-store' });
  });

  it('instrumentation loads it at server start', async () => {
    const saved = process.env.NEXT_RUNTIME;
    process.env.NEXT_RUNTIME = 'nodejs';
    neonConfig.fetchFunction = undefined;
    vi.resetModules();
    const { register } = await import('../instrumentation');
    await register();
    const { neonConfig: fresh } = await import('@neondatabase/serverless');
    expect(typeof fresh.fetchFunction).toBe('function');
    process.env.NEXT_RUNTIME = saved;
  });
});
