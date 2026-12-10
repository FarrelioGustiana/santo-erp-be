import { UnprocessableEntityException } from '@nestjs/common';

/**
 * `[from, to]` as whole Asia/Jakarta days (the shop's time zone), the way the old screens and the
 * analytics functions read them. `column` is a timestamptz column; the query needs `:from` and
 * `:to` replacements in `YYYY-MM-DD`.
 */
export function jakartaDaysSql(column: string): string {
  return `${column} >= (cast(:from as date)::timestamp at time zone 'Asia/Jakarta')
    and ${column} < ((cast(:to as date) + 1)::timestamp at time zone 'Asia/Jakarta')`;
}

/**
 * Refuses `from` after `to` (and, with `maxDays`, a longer range) with 422 `validation_error`.
 * Both are validated `YYYY-MM-DD` strings, so string order is date order.
 */
export function assertDayRange(
  from: string,
  to: string,
  maxDays?: number,
): void {
  if (from > to) {
    throw new UnprocessableEntityException({
      code: 'validation_error',
      message: 'Rentang tanggal tidak valid',
    });
  }
  if (maxDays !== undefined) {
    const days = (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1;
    if (days > maxDays) {
      throw new UnprocessableEntityException({
        code: 'validation_error',
        message: `Rentang tanggal paling lama ${maxDays} hari`,
      });
    }
  }
}
