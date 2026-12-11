import { json, type NextFunction, type Request, type Response } from 'express';
import type { NestExpressApplication } from '@nestjs/platform-express';

/**
 * Body size for queued receipts only. A receipt carries its picture: up to 576 × 8192 dots as
 * base64 (about 790 KB, see `printing.contract.ts`). Every other route keeps Express's 100 KB.
 */
export const PRINT_JOB_BODY_LIMIT = '1mb';
export const PRINT_JOB_PATH = '/printing/jobs';

/**
 * Must run before `app.init()` (main.ts, and tests that send receipts): this parser is mounted ahead
 * of Nest's own, which then skips the already-parsed body.
 */
export function applyBodyLimits(app: NestExpressApplication): void {
  const parse = json({ limit: PRINT_JOB_BODY_LIMIT });
  // Wrapped under another name: Nest skips its own JSON parser when it finds a layer called
  // `jsonParser`, which would leave every other route without a parsed body.
  app.use(
    PRINT_JOB_PATH,
    function printJobJsonParser(req: Request, res: Response, next: NextFunction) {
      parse(req, res, next);
    },
  );
}
