import { getDatabase } from '@netlify/database';
import { runBackup } from '../../lib/dbBackup';

// Netlify scheduled function: every Sunday at 03:23 UTC, saves a JSON copy of the database to the
// site's private Netlify Blobs store (newest 8 kept). Production only. Read only.
export default async () => {
  const r = await runBackup(getDatabase() as never);
  console.log('weekly-db-backup', JSON.stringify({ ok: r.ok, key: r.key, error: r.error }));
  return Response.json({ ok: r.ok, key: r.key ?? null }, { status: r.ok ? 200 : 500 });
};

export const config = { schedule: '23 3 * * 0' };
