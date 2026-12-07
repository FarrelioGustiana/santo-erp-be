import type { ConfigService } from '@nestjs/config';
import type { SequelizeModuleOptions } from '@nestjs/sequelize';

const isTrue = (value: string | undefined): boolean =>
  value?.toLowerCase() === 'true';

const toInt = (value: string | undefined, fallback: number): number => {
  const parsed = Number.parseInt(value ?? '', 10);
  return Number.isNaN(parsed) ? fallback : parsed;
};

/**
 * Sequelize options built from environment variables (see .env.example).
 *
 * `synchronize` stays off: the schema is owned by SQL migrations, never by
 * the models. `timezone` is the session offset used when writing dates; the
 * shop runs on Asia/Jakarta and every timestamp column is `timestamptz`.
 */
export function databaseConfig(config: ConfigService): SequelizeModuleOptions {
  const ssl = isTrue(config.get<string>('DB_SSL'));

  return {
    dialect: 'postgres',
    host: config.get<string>('DB_HOST') ?? 'localhost',
    port: toInt(config.get<string>('DB_PORT'), 5432),
    username: config.get<string>('DB_USER') ?? 'postgres',
    password: config.get<string>('DB_PASS') ?? '',
    database: config.get<string>('DB_NAME') ?? 'santo_erp',
    autoLoadModels: true,
    synchronize: false,
    logging: isTrue(config.get<string>('DB_LOGGING')) ? console.log : false,
    timezone: config.get<string>('DB_TIMEZONE') ?? '+07:00',
    retryAttempts: toInt(config.get<string>('DB_RETRY_ATTEMPTS'), 3),
    retryDelay: 2000,
    pool: {
      min: toInt(config.get<string>('DB_POOL_MIN'), 0),
      max: toInt(config.get<string>('DB_POOL_MAX'), 10),
      acquire: 30_000,
      idle: 10_000,
    },
    dialectOptions: ssl
      ? { ssl: { require: true, rejectUnauthorized: false } }
      : {},
  };
}
