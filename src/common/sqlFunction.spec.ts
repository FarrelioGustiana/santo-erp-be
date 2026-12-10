import { ConflictException, ForbiddenException } from '@nestjs/common';
import {
  postgresError,
  rethrowSqlError,
  type SqlErrorRule,
} from './sqlFunction.js';

/** The shape Sequelize gives a database error: the pg error sits on `parent`. */
const sqlError = (code: string, message: string) =>
  Object.assign(new Error(message), { parent: { code, message } });

const rules: SqlErrorRule[] = [
  {
    messageStartsWith: 'Pengguna tidak memiliki akses',
    toException: (message) =>
      new ForbiddenException({ code: 'forbidden', message }),
  },
  {
    sqlState: '23505',
    toException: () =>
      new ConflictException({ code: 'taken', message: 'taken' }),
  },
];

describe('postgresError', () => {
  it('reads code and message from a Sequelize error', () => {
    expect(postgresError(sqlError('P0001', 'boom'))).toEqual({
      code: 'P0001',
      message: 'boom',
    });
  });

  it('is null for anything else', () => {
    expect(postgresError(new Error('plain'))).toBeNull();
    expect(postgresError('text')).toBeNull();
    expect(postgresError(null)).toBeNull();
  });
});

describe('rethrowSqlError', () => {
  it('maps by message prefix and keeps the database message', () => {
    const error = sqlError(
      'P0001',
      'Pengguna tidak memiliki akses mengelola barang',
    );
    expect(() => rethrowSqlError(error, rules)).toThrow(ForbiddenException);
    try {
      rethrowSqlError(error, rules);
    } catch (thrown) {
      expect((thrown as ForbiddenException).getResponse()).toEqual({
        code: 'forbidden',
        message: 'Pengguna tidak memiliki akses mengelola barang',
      });
    }
  });

  it('maps by SQLSTATE', () => {
    expect(() =>
      rethrowSqlError(sqlError('23505', 'duplicate key'), rules),
    ).toThrow(ConflictException);
  });

  it('rethrows unmatched errors unchanged so they surface as 500s', () => {
    const unknown = sqlError('42P01', 'relation does not exist');
    expect(() => rethrowSqlError(unknown, rules)).toThrow(unknown);
    const plain = new Error('not a database error');
    expect(() => rethrowSqlError(plain, rules)).toThrow(plain);
  });
});
