import { getDatabase } from '@netlify/database';
import { NextRequest, NextResponse } from 'next/server';
import { requireOwner } from '../../../../../lib/requireAdmin';
import { backupStore } from '../../../../../lib/dbBackup';

// Owner only. Downloads one backup file. Only keys recorded in db_backups can be fetched.
export async function GET(req: NextRequest) {
  const auth = await requireOwner(req);
  if ('response' in auth) return auth.response;
  const key = req.nextUrl.searchParams.get('key') ?? '';
  const known = await getDatabase().sql`SELECT 1 FROM db_backups WHERE status = 'OK' AND blob_key = ${key}`;
  if (known.length === 0) return NextResponse.json({ error: 'No such backup.' }, { status: 404 });
  const body = await backupStore().get(key);
  if (body === null) return NextResponse.json({ error: 'That backup is no longer kept.' }, { status: 404 });
  await getDatabase().sql`INSERT INTO audit_log (actor, action, entity_type, entity_id, new_state)
                          VALUES (${auth.session.email}, 'DB_BACKUP_DOWNLOADED', 'db_backup', 0, ${JSON.stringify({ key })})`;
  return new NextResponse(body, {
    headers: { 'Content-Type': 'application/json', 'Content-Disposition': `attachment; filename="${key}"`, 'Cache-Control': 'no-store, private' },
  });
}
