# Production-equivalent database check (HTTP driver)

On Netlify, `@netlify/database` queries Postgres over HTTP (`fetch`). Locally and in the vitest
suites it uses a direct connection, so problems that only happen on the HTTP path (such as Next.js
caching database reads, found in the live sign-in test on 3 December 2026) never show up in tests.

This check runs a real production build against a local stand-in for the HTTP query endpoint,
backed by a throwaway local Postgres, and walks through sign-in, sign-out, disable, re-enable,
suspend, reactivate and admin logout. Placeholder data only. Never point it at a real database.

## Run it (Linux, as root, local throwaway Postgres)

1. Make a throwaway database with every migration applied, one ACTIVE buyer with a user
   `repro@example.test`, and an admin `owner@example.test` (see the seed used on 3 December in
   PR #125's description).
2. `CERT_DIR=$(mktemp -d)`; create a self-signed cert for `api.neon-repro.test` in it
   (`key.pem`, `cert.pem`) and add `127.0.0.1 api.neon-repro.test` to `/etc/hosts`.
3. `CERT_DIR=$CERT_DIR node scripts/http-db-check/neon-standin.cjs postgres://…/<throwaway db>` (listens on 443).
4. `next build`, then `CERT_DIR=$CERT_DIR CHECK_DB_URL=postgres://…/<throwaway db> scripts/http-db-check/scenario.sh $(pwd) 3212 "label"`.

Every line must say PASS. On the code before PR #125 it reproduces the bug: the signed-out cookie
keeps working and a new sign-in is refused.
