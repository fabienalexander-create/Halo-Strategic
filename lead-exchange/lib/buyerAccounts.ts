import { Resend } from 'resend';
import { buyerSignInEmail } from './emailTemplates';
import { canonicalUrl } from './seo';
import { LOGIN_TOKEN_TTL_MINUTES, hashLoginToken, newLoginToken, normaliseEmail } from './buyerSession';

// Buyer dashboard, stage 1 (2026-12-03): sign-in links. No passwords. A link is only ever created
// and emailed for a buyer user Fabien has added, who is not disabled, for a buyer that is ACTIVE.
// The caller always shows the same "check your email" message, whatever happens here, so the
// form can't be used to discover who Halo's buyers are.

type Db = { sql: (strings: TemplateStringsArray, ...values: unknown[]) => PromiseLike<Array<Record<string, unknown>>> };

export const MAX_LINKS_PER_EMAIL_PER_WINDOW = 3;
const FROM_ADDRESS = 'Halo Strategic <hello@halostrategic.com>';

export type SendSignInEmail = (to: string, content: { subject: string; html: string; text: string }) => Promise<void>;

export const sendWithResend: SendSignInEmail = async (to, content) => {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) throw new Error('RESEND_API_KEY is not configured');
  const { error } = await new Resend(apiKey).emails.send({ from: FROM_ADDRESS, replyTo: 'hello@halostrategic.com', to, ...content });
  if (error) throw new Error(error.message ?? String(error));
};

export type SignInRequestOutcome = 'sent' | 'no_such_user' | 'rate_limited' | 'send_failed' | 'invalid_email';

/** Never tell the visitor which outcome happened. The outcome is for logs and tests only. */
export async function requestSignInLink(db: Db, rawEmail: unknown, ip: string | null, send: SendSignInEmail): Promise<SignInRequestOutcome> {
  const email = normaliseEmail(rawEmail);
  if (!email) return 'invalid_email';
  const users = await db.sql`
    SELECT u.id, u.full_name FROM buyer_users u JOIN buyers b ON b.id = u.buyer_id
     WHERE u.email = ${email} AND u.disabled_at IS NULL AND b.application_status = 'ACTIVE'
  `;
  if (users.length === 0) return 'no_such_user';
  const user = users[0] as { id: number; full_name: string };

  const recent = await db.sql`
    SELECT count(*)::int AS n FROM buyer_login_tokens
     WHERE buyer_user_id = ${user.id} AND created_at > now() - make_interval(mins => ${LOGIN_TOKEN_TTL_MINUTES})
  `;
  if ((recent[0].n as number) >= MAX_LINKS_PER_EMAIL_PER_WINDOW) return 'rate_limited';

  const { token, hash } = newLoginToken();
  await db.sql`
    INSERT INTO buyer_login_tokens (buyer_user_id, token_hash, expires_at, requested_ip)
    VALUES (${user.id}, ${hash}, now() + make_interval(mins => ${LOGIN_TOKEN_TTL_MINUTES}), ${ip})
  `;
  const signInUrl = `${canonicalUrl('/account/sign-in')}?token=${token}`;
  const firstName = user.full_name.trim().split(/\s+/)[0] || 'there';
  try {
    await send(email, buyerSignInEmail({ firstName, signInUrl, minutes: LOGIN_TOKEN_TTL_MINUTES }));
  } catch (err) {
    console.error(`Buyer sign-in email failed for buyer user ${user.id}`, err);
    return 'send_failed';
  }
  return 'sent';
}

export type ConsumeResult =
  | { ok: true; user: { id: number; buyerId: number; email: string; sessionVersion: number } }
  | { ok: false; reason: 'invalid_or_used_or_expired' | 'access_ended' };

/**
 * Uses a sign-in link exactly once. The single UPDATE is the guarantee: two simultaneous clicks
 * on the same link can't both succeed, and an expired or already-used link never matches.
 */
export async function consumeSignInToken(db: Db, token: unknown): Promise<ConsumeResult> {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) return { ok: false, reason: 'invalid_or_used_or_expired' };
  const used = await db.sql`
    UPDATE buyer_login_tokens SET used_at = now()
     WHERE token_hash = ${hashLoginToken(token)} AND used_at IS NULL AND expires_at > now()
    RETURNING buyer_user_id
  `;
  if (used.length === 0) return { ok: false, reason: 'invalid_or_used_or_expired' };
  const rows = await db.sql`
    UPDATE buyer_users u SET last_sign_in_at = now()
      FROM buyers b
     WHERE u.id = ${used[0].buyer_user_id} AND b.id = u.buyer_id AND u.disabled_at IS NULL AND b.application_status = 'ACTIVE'
    RETURNING u.id, u.buyer_id, u.email, u.session_version
  `;
  if (rows.length === 0) return { ok: false, reason: 'access_ended' };
  const r = rows[0] as { id: number; buyer_id: number; email: string; session_version: number };
  await db.sql`
    INSERT INTO audit_log (actor, action, entity_type, entity_id, new_state)
    VALUES (${`buyer_user:${r.id}`}, 'BUYER_USER_SIGNED_IN', 'buyer_user', ${r.id}, ${JSON.stringify({ buyer_id: r.buyer_id })})
  `;
  return { ok: true, user: { id: r.id, buyerId: r.buyer_id, email: r.email, sessionVersion: r.session_version } };
}
