import { getDatabase } from '@netlify/database';
import { runScheduledOnboardingReminders } from '../../lib/buyerOnboardingEmail';

// Netlify scheduled function: hourly, sends the one-off starter pack reminder to buyers who were
// told they're live at least 3 days ago and still have no package recorded. Does nothing unless
// BUYER_ONBOARDING_EMAILS_ENABLED=true. Scheduled functions only run on the published production deploy.
export default async () => runScheduledOnboardingReminders(() => getDatabase());

export const config = { schedule: '17 * * * *' };
