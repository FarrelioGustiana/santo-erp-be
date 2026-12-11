import { validateEnv } from './env.validation.js';

const valid = {
  DB_USER: 'postgres',
  DB_PASS: 'secret',
  DB_NAME: 'santo_erp',
  JWT_SECRET: 'x'.repeat(32),
};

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
        JWT_SECRET: 'too-short',
        JWT_ACCESS_TTL: '15 minutes',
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
        '- JWT_SECRET must be at least 32 bytes (generate one with: openssl rand -base64 48)',
        '- JWT_ACCESS_TTL must be a duration like 15m',
      ].join('\n'),
    );
  });

  it('never echoes a value', () => {
    const attempt = () => validateEnv({ ...valid, DB_PORT: 'hunter2' });

    expect(attempt).toThrow(/DB_PORT/);
    expect(attempt).not.toThrow(/hunter2/);
  });

  it('accepts all four R2 connection variables together, or none', () => {
    const r2 = {
      R2_ACCOUNT_ID: 'a'.repeat(32),
      R2_ACCESS_KEY_ID: 'key-id',
      R2_SECRET_ACCESS_KEY: 'key-secret',
      R2_BUCKET: 'santo-erp-product-images-production',
      R2_PUBLIC_URL: 'https://images.example.com',
    };
    expect(() => validateEnv({ ...valid, ...r2 })).not.toThrow();
    expect(() => validateEnv({ ...valid, R2_PUBLIC_URL: r2.R2_PUBLIC_URL })).not.toThrow();
    expect(() => validateEnv({ ...valid, ...r2, R2_SECRET_ACCESS_KEY: '' })).toThrow(
      /must be set together/,
    );
  });

  it('checks the R2 account id, bucket and public URL format without echoing them', () => {
    expect(() =>
      validateEnv({
        ...valid,
        R2_ACCOUNT_ID: 'not-an-account',
        R2_ACCESS_KEY_ID: 'key-id',
        R2_SECRET_ACCESS_KEY: 'key-secret',
        R2_BUCKET: 'Bad_Bucket',
        R2_PUBLIC_URL: 'images.example.com',
      }),
    ).toThrow(/R2_ACCOUNT_ID[\s\S]*R2_BUCKET[\s\S]*R2_PUBLIC_URL/);
    expect(() => validateEnv({ ...valid, R2_PUBLIC_URL: 'cdn.shop.test' })).not.toThrow(
      /shop\.test/,
    );
  });
});
