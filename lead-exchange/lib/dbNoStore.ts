import { neonConfig } from '@neondatabase/serverless';

// Production database reads must never be cached (found in the live sign-in test, 2026-12-03).
// On Netlify the database client talks to Postgres over HTTP (fetch). Next.js caches fetch
// responses made inside GET route handlers, so a SELECT could return a stale row: a buyer who had
// signed out stayed signed in, and a fresh session was refused, because the access check read the
// row as it was before sign-out. Forcing every database request to 'no-store' makes every query
// hit the database. Imported for its side effect by instrumentation.ts (at server start) and by the
// access-check modules (requireAdmin, requireBuyer) so it is in place before any query they run.
// Locally and in tests the client uses a direct Postgres connection, which never went through fetch.

type FetchFn = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

const noStoreFetch: FetchFn = (input, init) => fetch(input, { ...(init ?? {}), cache: 'no-store' });

export function applyDatabaseNoStore(config: { fetchFunction?: unknown } = neonConfig as { fetchFunction?: unknown }): void {
  config.fetchFunction = noStoreFetch;
}

applyDatabaseNoStore();

export { noStoreFetch };
