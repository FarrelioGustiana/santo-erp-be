import { UnprocessableEntityException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { assertDayRange, jakartaDaysSql } from './dateRange.js';

describe('assertDayRange', () => {
  it('accepts one day and ordered ranges', () => {
    expect(() => assertDayRange('2026-12-10', '2026-12-10')).not.toThrow();
    expect(() => assertDayRange('2026-01-01', '2026-12-31')).not.toThrow();
  });

  it('refuses from after to', () => {
    expect(() => assertDayRange('2026-12-11', '2026-12-10')).toThrow(
      UnprocessableEntityException,
    );
  });

  it('counts both ends against maxDays', () => {
    expect(() => assertDayRange('2026-01-01', '2026-01-07', 7)).not.toThrow();
    expect(() => assertDayRange('2026-01-01', '2026-01-08', 7)).toThrow(
      /paling lama 7 hari/,
    );
  });
});

describe('jakartaDaysSql', () => {
  it('bounds the column by Jakarta midnights, end exclusive', () => {
    const sql = jakartaDaysSql('s.transaction_at');
    expect(sql).toContain(
      "s.transaction_at >= (cast(:from as date)::timestamp at time zone 'Asia/Jakarta')",
    );
    expect(sql).toContain(
      "s.transaction_at < ((cast(:to as date) + 1)::timestamp at time zone 'Asia/Jakarta')",
    );
  });
});
