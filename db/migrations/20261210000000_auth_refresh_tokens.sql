-- Refresh tokens for @nestjs/authentication's TokenService (see src/modules/auth/refreshToken.store.ts).
-- Lives next to auth.users, which the backend now owns.

create table auth.refresh_tokens (
  id text primary key,                      -- SHA-256 of the token, never the token itself
  family_id text not null,                  -- every rotation of one sign-in shares it
  user_id text not null,                    -- auth.users.id as text; no FK so the package's store contract tests can run
  created_at timestamptz not null,
  expires_at timestamptz not null,
  family_expires_at timestamptz not null,
  used_at timestamptz,
  claims jsonb
);

create index refresh_tokens_user_id_idx on auth.refresh_tokens (user_id);
create index refresh_tokens_family_id_idx on auth.refresh_tokens (family_id);
create index refresh_tokens_family_expires_at_idx on auth.refresh_tokens (family_expires_at);

-- A revoked family stays revoked for tokens saved after the revocation, so it is kept apart from the tokens.
create table auth.revoked_refresh_token_families (
  family_id text primary key,
  revoked_at timestamptz not null default now(),
  expires_at timestamptz not null           -- after this the family cannot be refreshed anyway; safe to prune
);

create index revoked_refresh_token_families_expires_at_idx on auth.revoked_refresh_token_families (expires_at);
