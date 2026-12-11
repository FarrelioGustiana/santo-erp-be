import { Injectable } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';

/** Upload links per account per hour; a photo pair needs one call. */
export const UPLOAD_LINKS_PER_HOUR = 60;

/**
 * Counts per signed-in account, not per IP: every device in the shop shares one public IP.
 * Runs after the global auth guard, so `request.user` is set.
 */
@Injectable()
export class PerUserThrottlerGuard extends ThrottlerGuard {
  protected getTracker(req: Record<string, unknown>): Promise<string> {
    const user = req.user as { id?: string } | null | undefined;
    return Promise.resolve(user?.id ?? String(req.ip));
  }
}
