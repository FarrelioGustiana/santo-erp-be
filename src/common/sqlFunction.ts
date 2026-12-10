import { HttpException } from '@nestjs/common';
import { QueryTypes, type Transaction } from 'sequelize';
import type { Sequelize } from 'sequelize-typescript';

/**
 * Strategy A (owner's decision, 2026-12-10): writes go through the existing Postgres functions.
 * They read the caller from `auth.uid()`, which the shim takes from `app.user_id`. This runs
 * `work` in one transaction with that setting, so the function sees the signed-in user and the
 * setting disappears when the transaction ends (it never leaks to another request on the pooled
 * connection).
 */
export async function runAsUser<T>(
  sequelize: Sequelize,
  userId: string,
  work: (transaction: Transaction) => Promise<T>,
): Promise<T> {
  return sequelize.transaction(async (transaction) => {
    await sequelize.query("select set_config('app.user_id', :userId, true)", {
      type: QueryTypes.SELECT,
      replacements: { userId },
      transaction,
    });
    return work(transaction);
  });
}

/** What Postgres reported, read from a Sequelize error (`error.parent` is the pg error). */
export function postgresError(
  error: unknown,
): { code?: string; message: string } | null {
  if (typeof error !== 'object' || error === null) return null;
  const parent = (error as { parent?: unknown }).parent;
  if (typeof parent !== 'object' || parent === null) return null;
  const { code, message } = parent as { code?: unknown; message?: unknown };
  if (typeof message !== 'string') return null;
  return { code: typeof code === 'string' ? code : undefined, message };
}

/** Turns one Postgres error into an HTTP error. `message` is the database's own text. */
export type SqlErrorRule = {
  /** SQLSTATE, e.g. `23505`. */
  sqlState?: string;
  /** Matched against the start of the message (`raise exception` text). */
  messageStartsWith?: string;
  /** Matched anywhere in the message, e.g. a constraint name in a 23505. */
  messageIncludes?: string;
  toException: (message: string) => HttpException;
};

/**
 * Rethrows `error` as the HTTP exception of the first matching rule. Anything unmatched is
 * rethrown unchanged and becomes a logged 500, so unexpected database errors are never hidden.
 */
export function rethrowSqlError(error: unknown, rules: SqlErrorRule[]): never {
  const pg = postgresError(error);
  if (pg) {
    const rule = rules.find(
      (candidate) =>
        (candidate.sqlState === undefined || candidate.sqlState === pg.code) &&
        (candidate.messageStartsWith === undefined ||
          pg.message.startsWith(candidate.messageStartsWith)) &&
        (candidate.messageIncludes === undefined ||
          pg.message.includes(candidate.messageIncludes)),
    );
    if (rule) throw rule.toException(pg.message);
  }
  throw error;
}

/**
 * `runAsUser` + `rethrowSqlError`: the usual shape of a strategy-A write. Runs `work` as the user
 * and turns the function's known errors into HTTP errors with `rules`.
 */
export async function writeAsUser<T>(
  sequelize: Sequelize,
  userId: string,
  rules: SqlErrorRule[],
  work: (transaction: Transaction) => Promise<T>,
): Promise<T> {
  try {
    return await runAsUser(sequelize, userId, work);
  } catch (error) {
    rethrowSqlError(error, rules);
  }
}
