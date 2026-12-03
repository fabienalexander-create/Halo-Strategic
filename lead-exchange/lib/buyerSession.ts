import { createHash, createHmac, randomBytes, timingSafeEqual } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { BASE_PATH } from './basePath';

// Buyer dashboard sessions (stage 1, 2026-12-03). The same signed-cookie design as the admin
// session, with its OWN secret and cookie name, so an admin session never grants buyer access and
// a buyer session never grants admin access. The cookie only proves who signed in; requireBuyer
// re-checks the user and buyer against the database on every request.

export const BUYER_SESSION_COOKIE_NAME = 'halo_buyer_session';
const SESSION_TTL_SECONDS = 12 * 60 * 60; // 12 hours
export const LOGIN_TOKEN_TTL_MINUTES = 15;

export interface BuyerSessionPayload {
  kind: 'buyer';
  buyerUserId: number;
  buyerId: number;
  email: string;
  sessionVersion: number;
  issuedAt: number;
  expiresAt: number;
}

function getSecret(): string {
  const secret = process.env.BUYER_SESSION_SECRET;
  if (!secret) {
    throw new Error('BUYER_SESSION_SECRET is not set. Buyer sign-in cannot operate without it.');
  }
  if (secret === process.env.ADMIN_SESSION_SECRET) {
    // Separate secrets are the point: refuse to run if someone reuses the admin one.
    throw new Error('BUYER_SESSION_SECRET must differ from ADMIN_SESSION_SECRET.');
  }
  return secret;
}

function sign(payloadB64: string): string {
  return createHmac('sha256', getSecret()).update(`buyer:${payloadB64}`).digest('base64url');
}

export function createBuyerSessionToken(user: { id: number; buyerId: number; email: string; sessionVersion: number }): string {
  const now = Math.floor(Date.now() / 1000);
  const payload: BuyerSessionPayload = {
    kind: 'buyer',
    buyerUserId: user.id,
    buyerId: user.buyerId,
    email: user.email,
    sessionVersion: user.sessionVersion,
    issuedAt: now,
    expiresAt: now + SESSION_TTL_SECONDS,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${payloadB64}.${sign(payloadB64)}`;
}

export function verifyBuyerSessionToken(token: string | undefined | null): BuyerSessionPayload | null {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, signature] = parts;
  const a = Buffer.from(signature);
  const b = Buffer.from(sign(payloadB64));
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf-8')) as BuyerSessionPayload;
    if (payload.kind !== 'buyer') return null;
    if (typeof payload.expiresAt !== 'number' || payload.expiresAt < Math.floor(Date.now() / 1000)) return null;
    if (!Number.isInteger(payload.buyerUserId) || !Number.isInteger(payload.buyerId) || !Number.isInteger(payload.sessionVersion)) return null;
    return payload;
  } catch {
    return null;
  }
}

export function getBuyerSession(req: NextRequest): BuyerSessionPayload | null {
  return verifyBuyerSessionToken(req.cookies.get(BUYER_SESSION_COOKIE_NAME)?.value);
}

export const BUYER_SESSION_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: true,
  // Lax (not Strict) so arriving from the sign-in email keeps the user signed in on the next
  // page; every state-changing buyer route also checks the request's Origin.
  sameSite: 'lax' as const,
  path: BASE_PATH,
  maxAge: SESSION_TTL_SECONDS,
};

/** A new random sign-in token (sent in the email) and the hash that is stored. */
export function newLoginToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: hashLoginToken(token) };
}

export function hashLoginToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function normaliseEmail(email: unknown): string | null {
  if (typeof email !== 'string') return null;
  const e = email.trim().toLowerCase();
  if (e.length < 3 || e.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) return null;
  return e;
}

/**
 * Cross-site request protection for state-changing buyer routes: the request must come from this
 * site. Browsers always send Origin on POST. A missing or foreign Origin is refused.
 */
export function isSameOriginRequest(req: NextRequest): boolean {
  const origin = req.headers.get('origin');
  if (!origin) return false;
  const allowed = new Set<string>([req.nextUrl.origin]);
  const site = process.env.URL; // Netlify sets this to the site's primary URL
  if (site) allowed.add(new URL(site).origin);
  allowed.add('https://halostrategic.com');
  allowed.add('https://www.halostrategic.com');
  return allowed.has(origin);
}

/**
 * True only when buyer sign-in can work: the buyer secret is set and differs from the admin one.
 * Checked before any sign-in link is created or used, so a missing setting never emails links
 * that can't work or burns a link it can't honour.
 */
export function buyerSignInConfigured(): boolean {
  const secret = process.env.BUYER_SESSION_SECRET;
  return !!secret && secret !== process.env.ADMIN_SESSION_SECRET;
}

/** Every buyer response: never cached by a browser, Netlify's CDN or anything in between. */
export const BUYER_NO_STORE_HEADERS = { 'Cache-Control': 'no-store, private' };

export function buyerJson(body: unknown, init: { status?: number } = {}): NextResponse {
  return NextResponse.json(body, { status: init.status ?? 200, headers: BUYER_NO_STORE_HEADERS });
}
