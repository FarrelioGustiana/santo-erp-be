import { AUTH_THROTTLERS, loginTracker } from './auth.throttle.js';

describe('sign-in limits', () => {
  it('counts sign-in tries per email, whatever the case or spaces, not per shared IP', () => {
    const shopIp = '203.0.113.7';
    expect(loginTracker({ ip: shopIp, body: { email: ' Kasir@Example.TEST ' } })).toBe(
      'email:kasir@example.test',
    );
    expect(loginTracker({ ip: shopIp, body: { email: 'owner@example.test' } })).toBe(
      'email:owner@example.test',
    );
  });

  it('falls back to the IP when there is no usable email', () => {
    expect(loginTracker({ ip: '198.51.100.1', body: {} })).toBe('ip:198.51.100.1');
    expect(loginTracker({ ip: '198.51.100.1', body: { email: ['a@b.c'] } })).toBe(
      'ip:198.51.100.1',
    );
    expect(loginTracker({ ip: '198.51.100.1' })).toBe('ip:198.51.100.1');
  });

  it('keeps 10 per minute per IP and adds 20 per 15 minutes per account', () => {
    expect(AUTH_THROTTLERS.map(({ name, ttl, limit }) => ({ name, ttl, limit }))).toEqual([
      { name: 'ip', ttl: 60_000, limit: 10 },
      { name: 'account', ttl: 900_000, limit: 20 },
    ]);
  });
});
