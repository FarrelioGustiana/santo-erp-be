import { R2_CONNECTION_KEYS } from './storage.config.js';

type Rule =
  | { kind: 'string'; required?: boolean }
  | { kind: 'int'; required?: boolean; min: number; max: number }
  | { kind: 'boolean'; required?: boolean }
  | { kind: 'pattern'; required?: boolean; pattern: RegExp; hint: string }
  | { kind: 'secret'; required?: boolean; minBytes: number };

/** `@nestjs/authentication` durations: a number and a unit (`15m`, `12h`, `30d`). */
const DURATION = /^\d+(ms|s|m|h|d|w)$/;

/** Every variable the app reads. Keep in step with `.env.example`. */
const RULES: Record<string, Rule> = {
  PORT: { kind: 'int', min: 1, max: 65_535 },
  DB_HOST: { kind: 'string' },
  DB_PORT: { kind: 'int', min: 1, max: 65_535 },
  DB_USER: { kind: 'string', required: true },
  DB_PASS: { kind: 'string', required: true },
  DB_NAME: { kind: 'string', required: true },
  DB_SSL: { kind: 'boolean' },
  DB_LOGGING: { kind: 'boolean' },
  DB_TIMEZONE: {
    kind: 'pattern',
    pattern: /^[+-]\d{2}:\d{2}$/,
    hint: 'an offset like +07:00',
  },
  DB_POOL_MIN: { kind: 'int', min: 0, max: 1000 },
  DB_POOL_MAX: { kind: 'int', min: 1, max: 1000 },
  DB_RETRY_ATTEMPTS: { kind: 'int', min: 0, max: 100 },
  SWAGGER_DOCS_PATH: {
    kind: 'pattern',
    pattern: /^\/[\w\-/]+$/,
    hint: 'a path like /docs',
  },
  CORS_ORIGINS: { kind: 'string' },
  // Proxies in front of the app (Caddy on the VPS = 1). 0 or empty: none, use the socket address.
  TRUST_PROXY: { kind: 'int', min: 0, max: 5 },
  JWT_SECRET: { kind: 'secret', required: true, minBytes: 32 },
  JWT_ACCESS_TTL: {
    kind: 'pattern',
    pattern: DURATION,
    hint: 'a duration like 15m',
  },
  JWT_REFRESH_TTL: {
    kind: 'pattern',
    pattern: DURATION,
    hint: 'a duration like 30d',
  },
  // Cloudflare R2 (product photos). Optional: without them photo uploads answer 503.
  R2_ACCOUNT_ID: {
    kind: 'pattern',
    pattern: /^[0-9a-f]{32}$/,
    hint: 'the 32-character account id from the Cloudflare dashboard',
  },
  R2_ACCESS_KEY_ID: { kind: 'string' },
  R2_SECRET_ACCESS_KEY: { kind: 'string' },
  R2_BUCKET: {
    kind: 'pattern',
    pattern: /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/,
    hint: 'a bucket name (lowercase letters, digits, hyphens)',
  },
  R2_PUBLIC_URL: {
    kind: 'pattern',
    pattern: /^https?:\/\/[^\s/?#]+(\/[^\s?#]*)?$/,
    hint: 'the public base URL of the bucket, like https://images.example.com',
  },
};

/**
 * `validate` hook for `ConfigModule.forRoot`: stops the app at boot with one
 * message listing every bad variable, instead of failing on the first request
 * that needs it. Values are never echoed (they may be secrets).
 */
export function validateEnv(
  config: Record<string, unknown>,
): Record<string, unknown> {
  const problems = Object.entries(RULES).flatMap(([key, rule]) => {
    const problem = check(config[key], rule);
    return problem ? [`${key} ${problem}`] : [];
  });

  const r2Set = R2_CONNECTION_KEYS.filter((key) => isSet(config[key]));
  if (r2Set.length > 0 && r2Set.length < R2_CONNECTION_KEYS.length) {
    problems.push(`${R2_CONNECTION_KEYS.join(', ')} must be set together`);
  }

  if (problems.length > 0) {
    throw new Error(
      `Invalid environment configuration (see .env.example):\n- ${problems.join('\n- ')}`,
    );
  }

  return config;
}

function isSet(raw: unknown): boolean {
  return typeof raw === 'string' && raw.trim() !== '';
}

function check(raw: unknown, rule: Rule): string | undefined {
  const value = typeof raw === 'string' ? raw.trim() : '';

  if (value === '') {
    return rule.required ? 'is required' : undefined;
  }

  switch (rule.kind) {
    case 'string':
      return undefined;
    case 'boolean':
      return ['true', 'false'].includes(value.toLowerCase())
        ? undefined
        : 'must be true or false';
    case 'int': {
      const parsed = Number(value);
      return Number.isInteger(parsed) &&
        parsed >= rule.min &&
        parsed <= rule.max
        ? undefined
        : `must be a whole number between ${rule.min} and ${rule.max}`;
    }
    case 'pattern':
      return rule.pattern.test(value) ? undefined : `must be ${rule.hint}`;
    case 'secret':
      return Buffer.byteLength(value, 'utf8') >= rule.minBytes
        ? undefined
        : `must be at least ${rule.minBytes} bytes (generate one with: openssl rand -base64 48)`;
  }
}
