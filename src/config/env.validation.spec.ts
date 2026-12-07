import { validateEnv } from './env.validation.js';

const valid = { DB_USER: 'postgres', DB_PASS: 'secret', DB_NAME: 'santo_erp' };

describe('validateEnv', () => {
  it('accepts the minimum configuration and returns it unchanged', () => {
    expect(validateEnv(valid)).toBe(valid);
  });

  it('treats empty optional variables as unset', () => {
    expect(() =>
      validateEnv({ ...valid, PORT: '', DB_SSL: '', SWAGGER_DOCS_PATH: '' }),
    ).not.toThrow();
  });

  it('lists every problem in one error', () => {
    expect(() =>
      validateEnv({
        DB_USER: 'postgres',
        DB_PASS: '',
        PORT: 'abc',
        DB_SSL: 'yes',
        DB_TIMEZONE: 'Asia/Jakarta',
        SWAGGER_DOCS_PATH: 'docs',
      }),
    ).toThrow(
      [
        'Invalid environment configuration (see .env.example):',
        '- PORT must be a whole number between 1 and 65535',
        '- DB_PASS is required',
        '- DB_NAME is required',
        '- DB_SSL must be true or false',
        '- DB_TIMEZONE must be an offset like +07:00',
        '- SWAGGER_DOCS_PATH must be a path like /docs',
      ].join('\n'),
    );
  });

  it('never echoes a value', () => {
    const attempt = () => validateEnv({ ...valid, DB_PORT: 'hunter2' });

    expect(attempt).toThrow(/DB_PORT/);
    expect(attempt).not.toThrow(/hunter2/);
  });
});
