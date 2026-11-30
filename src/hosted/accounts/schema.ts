import type { PoolClient } from "pg";

export async function migrateAccounts(db: PoolClient) {
  await db.query(`
    CREATE TABLE ruyi_accounts (
      id uuid PRIMARY KEY,
      email text NOT NULL UNIQUE CHECK (email = lower(email) AND email = trim(email)),
      display_name text NOT NULL,
      password_digest text NOT NULL,
      verified_at timestamptz,
      disabled_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE ruyi_account_sessions (
      id uuid PRIMARY KEY,
      account_id uuid NOT NULL REFERENCES ruyi_accounts(id) ON DELETE CASCADE,
      token_digest text NOT NULL UNIQUE,
      created_at timestamptz NOT NULL DEFAULT now(),
      authenticated_at timestamptz NOT NULL DEFAULT now(),
      expires_at timestamptz NOT NULL,
      revoked_at timestamptz
    );
    CREATE INDEX ruyi_account_sessions_account_idx ON ruyi_account_sessions(account_id);
    CREATE TABLE ruyi_account_mail_tokens (
      token_digest text PRIMARY KEY,
      account_id uuid NOT NULL REFERENCES ruyi_accounts(id) ON DELETE CASCADE,
      purpose text NOT NULL CHECK (purpose IN ('verify', 'reset')),
      expires_at timestamptz NOT NULL,
      consumed_at timestamptz
    );
    CREATE INDEX ruyi_account_mail_tokens_account_idx ON ruyi_account_mail_tokens(account_id, purpose);
    CREATE TABLE ruyi_account_rate_limits (
      bucket text NOT NULL,
      window_start bigint NOT NULL,
      attempts integer NOT NULL,
      PRIMARY KEY (bucket, window_start)
    );
    CREATE INDEX ruyi_account_rate_limits_window_idx ON ruyi_account_rate_limits(window_start);
    CREATE TABLE ruyi_account_keys (
      id uuid PRIMARY KEY,
      account_id uuid NOT NULL REFERENCES ruyi_accounts(id) ON DELETE CASCADE,
      name text NOT NULL,
      token_digest text NOT NULL UNIQUE,
      prefix text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      last_used_at timestamptz,
      revoked_at timestamptz
    );
    CREATE INDEX ruyi_account_keys_account_idx ON ruyi_account_keys(account_id);
  `);
}

export async function migrateVerificationCodes(db: PoolClient) {
  await db.query(`
    CREATE TABLE ruyi_account_verification_codes (
      account_id uuid PRIMARY KEY REFERENCES ruyi_accounts(id) ON DELETE CASCADE,
      code_digest text NOT NULL,
      expires_at timestamptz NOT NULL,
      attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5)
    );
    CREATE TABLE ruyi_account_mail_queue (
      account_id uuid NOT NULL REFERENCES ruyi_accounts(id) ON DELETE CASCADE,
      purpose text NOT NULL CHECK (purpose IN ('verify', 'reset')),
      payload text NOT NULL,
      expires_at timestamptz NOT NULL,
      next_attempt_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (account_id, purpose)
    );
  `);
}
