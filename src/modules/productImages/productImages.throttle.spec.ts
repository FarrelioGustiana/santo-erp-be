import { PerUserThrottlerGuard } from './productImages.throttle.js';

describe('PerUserThrottlerGuard', () => {
  const tracker = (req: Record<string, unknown>) =>
    (
      PerUserThrottlerGuard.prototype as unknown as {
        getTracker(req: Record<string, unknown>): Promise<string>;
      }
    ).getTracker(req);

  it('counts per signed-in account, so shop devices behind one IP do not share a limit', async () => {
    await expect(tracker({ user: { id: 'u-1' }, ip: '1.2.3.4' })).resolves.toBe('u-1');
    await expect(tracker({ user: { id: 'u-2' }, ip: '1.2.3.4' })).resolves.toBe('u-2');
  });

  it('falls back to the IP without a user', async () => {
    await expect(tracker({ user: null, ip: '1.2.3.4' })).resolves.toBe('1.2.3.4');
  });
});
