// Weekly database backup (Fabien approved, 6 Dec 2026). A JSON copy of every Lead Exchange table,
// kept in the site's private Netlify Blobs store "db-backups" (newest 8 kept), on top of Netlify's
// own snapshot on each deploy. The owner can download any of them from Admin > Backups and keep a
// copy offline. Left out on purpose: sign-in link hashes (useless once expired) and admin password
// hashes (a restore resets passwords instead). Read only: a backup never changes any data.
import { getStore } from '@netlify/blobs';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Pool = { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> };
type Db = { sql: (strings: TemplateStringsArray, ...values: unknown[]) => PromiseLike<Array<Record<string, unknown>>>; pool: Pool };

export const BACKUP_STORE = 'db-backups';
export const BACKUPS_KEPT = 8;
const SKIP_TABLES = new Set(['buyer_login_tokens']);
const OMIT_COLUMNS: Record<string, string[]> = { admin_users: ['password_hash'] };

export function backupStore() {
  return getStore({ name: BACKUP_STORE, consistency: 'strong' });
}

/** Every table in the public schema except the skipped ones, in name order. */
async function tables(pool: Pool): Promise<string[]> {
  const r = await pool.query(`SELECT table_name FROM information_schema.tables
                               WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name`);
  return r.rows.map((x) => x.table_name as string).filter((t) => !SKIP_TABLES.has(t) && /^[a-z_][a-z0-9_]*$/.test(t));
}

export async function runBackup(db: Db, store = backupStore()): Promise<{ ok: boolean; key?: string; counts?: Record<string, number>; error?: string }> {
  try {
    const data: Record<string, unknown[]> = {};
    const counts: Record<string, number> = {};
    for (const t of await tables(db.pool)) {
      const rows = (await db.pool.query(`SELECT * FROM "${t}" ORDER BY 1`)).rows;
      const omit = OMIT_COLUMNS[t] ?? [];
      data[t] = omit.length ? rows.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => !omit.includes(k)))) : rows;
      counts[t] = rows.length;
    }
    const createdAt = new Date().toISOString();
    const body = JSON.stringify({ format: 'halo-lead-exchange-backup', version: 1, created_at: createdAt, tables: data });
    const key = `backup-${createdAt.replace(/[:.]/g, '-')}.json`;
    await store.set(key, body);
    await db.sql`INSERT INTO db_backups (status, blob_key, bytes, table_counts) VALUES ('OK', ${key}, ${body.length}, ${JSON.stringify(counts)}::jsonb)`;
    // Keep the newest BACKUPS_KEPT files; older ones are removed from the store (their log rows stay).
    const old = await db.sql`SELECT blob_key FROM db_backups WHERE status = 'OK' ORDER BY created_at DESC, id DESC OFFSET ${BACKUPS_KEPT}`;
    for (const o of old) await store.delete(String(o.blob_key));
    return { ok: true, key, counts };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    try { await db.sql`INSERT INTO db_backups (status, error_message) VALUES ('FAILED', ${message.slice(0, 500)})`; } catch { /* reported below */ }
    console.error('Database backup failed', message);
    return { ok: false, error: message };
  }
}
