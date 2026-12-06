import { getDatabase } from '@netlify/database';
import { runDailyDigest } from '../../lib/opsDigest';

// Netlify scheduled function: daily at 07:43 UTC, emails the admin mailbox only if something needs
// a look (failed emails, waiting problem reports or payments, a missing backup). Production only.
export default async () => {
  try {
    const r = await runDailyDigest(getDatabase());
    console.log('ops-daily-digest', JSON.stringify(r));
    return Response.json(r);
  } catch (err) {
    console.error('ops-daily-digest failed', err instanceof Error ? err.message : 'unknown');
    return Response.json({ error: 'Failed.' }, { status: 500 });
  }
};

export const config = { schedule: '43 7 * * *' };
