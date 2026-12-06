import { getDatabase } from '@netlify/database';
import { NextRequest, NextResponse } from 'next/server';
import { requireOwner } from '../../../../lib/requireAdmin';
import { runBackup } from '../../../../lib/dbBackup';

// Owner only. GET lists recent backups; POST runs one now (same as the weekly job).
export async function GET(req: NextRequest) {
  const auth = await requireOwner(req);
  if ('response' in auth) return auth.response;
  const rows = await getDatabase().sql`
    SELECT id, created_at, status, blob_key, bytes, table_counts, error_message FROM db_backups ORDER BY created_at DESC, id DESC LIMIT 20`;
  return NextResponse.json({ backups: rows }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(req: NextRequest) {
  const auth = await requireOwner(req);
  if ('response' in auth) return auth.response;
  const db = getDatabase();
  const r = await runBackup(db as never);
  await db.sql`INSERT INTO audit_log (actor, action, entity_type, entity_id, new_state)
               VALUES (${auth.session.email}, 'DB_BACKUP_RUN', 'db_backup', 0, ${JSON.stringify({ ok: r.ok, key: r.key ?? null })})`;
  return NextResponse.json(r.ok ? { ok: true, key: r.key } : { ok: false, error: 'Backup failed. See Admin > Backups.' }, { status: r.ok ? 200 : 500 });
}
