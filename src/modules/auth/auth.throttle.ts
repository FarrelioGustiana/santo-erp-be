import type { ThrottlerOptions } from '@nestjs/throttler';

/**
 * The two limits on sign-in. `ip` stops one address from hammering the routes (behind the proxy
 * this needs TRUST_PROXY, or every caller looks like the proxy). `account` stops password
 * guessing against one email from many addresses, and does not punish the other staff who share
 * the shop's single public IP. Refresh and logout skip `account` (they carry no email).
 */
export const AUTH_THROTTLERS: ThrottlerOptions[] = [
  { name: 'ip', ttl: 60_000, limit: 10 },
  {
    name: 'account',
    ttl: 15 * 60_000,
    // Successful sign-ins count too (shared tablets sign in often); a lockout clears in 15 minutes.
    limit: 20,
    getTracker: (req: Record<string, unknown>) => loginTracker(req),
  },
];

/** The email being signed in to, normalised; the IP when the body has none. */
export function loginTracker(req: Record<string, unknown>): string {
  const body = req.body as { email?: unknown } | undefined;
  const email =
    typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
  return email === '' ? `ip:${String(req.ip)}` : `email:${email}`;
}
