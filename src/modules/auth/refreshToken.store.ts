import { Injectable } from '@nestjs/common';
import {
  AuthenticationStorage,
  type RefreshTokenRecord,
  type RefreshTokenStore,
} from '@nestjs/authentication';
import { InjectConnection } from '@nestjs/sequelize';
import { QueryTypes } from 'sequelize';
import { Sequelize } from 'sequelize-typescript';

type RefreshTokenRow = {
  id: string;
  family_id: string;
  user_id: string;
  created_at: Date;
  expires_at: Date;
  family_expires_at: Date;
  used_at: Date | null;
  claims: Record<string, unknown> | null;
};

/**
 * Keeps `TokenService`'s refresh tokens in Postgres (`auth.refresh_tokens`, migration
 * 20261210000000), so sign-ins survive a restart and the app can run with NODE_ENV=production.
 * Rules come from the `RefreshTokenStore` contract; `test/refreshToken.store.e2e-spec.ts` runs the
 * package's contract suite against it.
 */
@Injectable()
export class SequelizeRefreshTokenStore implements RefreshTokenStore {
  constructor(
    @InjectConnection() private readonly sequelize: Sequelize,
    storage: AuthenticationStorage,
  ) {
    storage.registerSource({ refreshTokens: this });
  }

  async getRefreshToken(id: string): Promise<RefreshTokenRecord | undefined> {
    const rows = await this.sequelize.query<RefreshTokenRow>(
      'select * from auth.refresh_tokens where id = :id',
      { type: QueryTypes.SELECT, replacements: { id } },
    );
    return rows[0] ? toRecord(rows[0]) : undefined;
  }

  async saveRefreshToken(record: RefreshTokenRecord): Promise<void> {
    const now = record.createdAt;
    // Keep the tables bounded: a family past its absolute lifetime can never be refreshed again.
    await this.sequelize.query(
      'delete from auth.refresh_tokens where family_expires_at < :now',
      { type: QueryTypes.DELETE, replacements: { now } },
    );
    await this.sequelize.query(
      'delete from auth.revoked_refresh_token_families where expires_at < :now',
      { type: QueryTypes.DELETE, replacements: { now } },
    );
    await this.sequelize.query(
      `insert into auth.refresh_tokens
         (id, family_id, user_id, created_at, expires_at, family_expires_at, used_at, claims)
       values (:id, :familyId, :userId, :createdAt, :expiresAt, :familyExpiresAt, :usedAt, :claims)`,
      {
        type: QueryTypes.INSERT,
        replacements: {
          id: record.id,
          familyId: record.familyId,
          userId: record.userId,
          createdAt: record.createdAt,
          expiresAt: record.expiresAt,
          familyExpiresAt: record.familyExpiresAt,
          usedAt: record.usedAt ?? null,
          claims: record.claims ? JSON.stringify(record.claims) : null,
        },
      },
    );
  }

  async markRefreshTokenUsed(id: string, at: Date): Promise<boolean> {
    // One conditional write: of concurrent calls exactly one sees a row come back.
    const rows = await this.sequelize.query<{ id: string }>(
      'update auth.refresh_tokens set used_at = :at where id = :id and used_at is null returning id',
      { type: QueryTypes.SELECT, replacements: { id, at } },
    );
    return rows.length === 1;
  }

  async revokeRefreshTokenFamily(familyId: string): Promise<void> {
    await this.sequelize.query(
      `insert into auth.revoked_refresh_token_families (family_id, expires_at)
       select :familyId, coalesce(max(family_expires_at), now() + interval '365 days')
         from auth.refresh_tokens where family_id = :familyId
       on conflict (family_id) do nothing`,
      { type: QueryTypes.INSERT, replacements: { familyId } },
    );
  }

  async isRefreshTokenFamilyRevoked(familyId: string): Promise<boolean> {
    const rows = await this.sequelize.query<{ revoked: boolean }>(
      `select exists (select 1 from auth.revoked_refresh_token_families where family_id = :familyId)
         as revoked`,
      { type: QueryTypes.SELECT, replacements: { familyId } },
    );
    return rows[0]?.revoked === true;
  }

  async revokeUserRefreshTokens(userId: string): Promise<void> {
    await this.sequelize.query(
      `insert into auth.revoked_refresh_token_families (family_id, expires_at)
       select family_id, max(family_expires_at)
         from auth.refresh_tokens where user_id = :userId
        group by family_id
       on conflict (family_id) do nothing`,
      { type: QueryTypes.INSERT, replacements: { userId } },
    );
  }
}

function toRecord(row: RefreshTokenRow): RefreshTokenRecord {
  return {
    id: row.id,
    familyId: row.family_id,
    userId: row.user_id,
    createdAt: new Date(row.created_at),
    expiresAt: new Date(row.expires_at),
    familyExpiresAt: new Date(row.family_expires_at),
    // Optional fields come back absent, never null (store contract).
    ...(row.used_at ? { usedAt: new Date(row.used_at) } : {}),
    ...(row.claims ? { claims: row.claims } : {}),
  };
}
