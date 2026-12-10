import { Test, type TestingModule } from '@nestjs/testing';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { getConnectionToken, SequelizeModule } from '@nestjs/sequelize';
import { AuthenticationStorage } from '@nestjs/authentication';
import { authenticationStoreContract } from '@nestjs/authentication/testing';
import { QueryTypes } from 'sequelize';
import type { Sequelize } from 'sequelize-typescript';
import { databaseConfig } from '../src/config/database.config.js';
import { SequelizeRefreshTokenStore } from '../src/modules/auth/refreshToken.store.js';

// The package's own rules for a RefreshTokenStore, run against Postgres. Needs the database from
// .env with migration 20261210000000 applied (`npm run db:migrate`).
describe('SequelizeRefreshTokenStore (store contract)', () => {
  let moduleRef: TestingModule;
  let store: SequelizeRefreshTokenStore;
  let sequelize: Sequelize;
  const startedAt = new Date();

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        SequelizeModule.forRootAsync({
          inject: [ConfigService],
          useFactory: databaseConfig,
        }),
      ],
      providers: [
        SequelizeRefreshTokenStore,
        {
          provide: AuthenticationStorage,
          useValue: { registerSource: () => undefined },
        },
      ],
    }).compile();

    store = moduleRef.get(SequelizeRefreshTokenStore);
    sequelize = moduleRef.get<Sequelize>(getConnectionToken());
  });

  afterAll(async () => {
    // The contract uses made-up user ids: remove what it wrote, never real users' tokens.
    await sequelize.query(
      `delete from auth.refresh_tokens
        where user_id not in (select id::text from auth.users)`,
      { type: QueryTypes.DELETE },
    );
    await sequelize.query(
      `delete from auth.revoked_refresh_token_families f
        where f.revoked_at >= :startedAt
          and not exists (select 1 from auth.refresh_tokens t where t.family_id = f.family_id)`,
      { type: QueryTypes.DELETE, replacements: { startedAt } },
    );
    await moduleRef.close();
  });

  const cases = authenticationStoreContract(() => ({ refreshTokens: store }), {
    contracts: ['refreshTokens'],
    concurrent: true,
  });

  for (const contractCase of cases) {
    it(contractCase.name, () => contractCase.run());
  }
});
