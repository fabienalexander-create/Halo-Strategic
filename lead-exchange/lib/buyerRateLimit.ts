// Per-IP limit on sign-in link requests. Per function instance, so a floor rather than a ceiling
// (the same approach as admin login); the per-email limit is enforced in the database.
const attempts = new Map<string, { count: number; firstAt: number }>();
const MAX_PER_IP = 10;
const WINDOW_MS = 15 * 60 * 1000;

export function signInIpLimited(ip: string): boolean {
  const now = Date.now();
  const e = attempts.get(ip);
  if (!e || now - e.firstAt > WINDOW_MS) {
    attempts.set(ip, { count: 1, firstAt: now });
    return false;
  }
  e.count += 1;
  return e.count > MAX_PER_IP;
}

export function resetSignInRateLimitForTests(): void {
  attempts.clear();
}

// Every sign-in link request takes at least this long to answer, whatever happened, so the time
// taken can't reveal whether an email has an account (security review fix 2).
let minResponseMs = 1500;

export function signInMinResponseMs(): number {
  return minResponseMs;
}

export function setSignInMinResponseMsForTests(ms: number): void {
  minResponseMs = ms;
}

export async function padToMinimum(startedAt: number): Promise<void> {
  const wait = minResponseMs - (Date.now() - startedAt);
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
}
