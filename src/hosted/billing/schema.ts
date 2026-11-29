import type { PoolClient } from "pg";

export async function migrateBilling(db: PoolClient) {
  await db.query(`
    CREATE TABLE ruyi_plans (
      id text NOT NULL,
      version integer NOT NULL,
      name text NOT NULL,
      currency text NOT NULL,
      monthly_minor bigint NOT NULL CHECK (monthly_minor>0),
      annual_minor bigint NOT NULL CHECK (annual_minor>0),
      project_limit integer NOT NULL CHECK (project_limit>0),
      byte_limit bigint NOT NULL CHECK (byte_limit>0),
      current boolean NOT NULL,
      PRIMARY KEY (id, version)
    );
    CREATE UNIQUE INDEX ruyi_current_plan_idx ON ruyi_plans(id) WHERE current;
    CREATE TABLE ruyi_subscriptions (
      account_id uuid PRIMARY KEY REFERENCES ruyi_accounts(id),
      order_id uuid NOT NULL,
      mandate text NOT NULL,
      auto_renew boolean NOT NULL
    );
    CREATE TABLE ruyi_orders (
      id uuid PRIMARY KEY,
      account_id uuid NOT NULL REFERENCES ruyi_accounts(id),
      operation_id uuid NOT NULL,
      plan_id text NOT NULL,
      plan_version integer NOT NULL,
      cycle text NOT NULL CHECK (cycle IN ('month','year')),
      currency text NOT NULL,
      amount_minor bigint NOT NULL CHECK (amount_minor>0),
      status text NOT NULL CHECK (status IN ('pending','failed','paid')),
      created_at timestamptz NOT NULL DEFAULT now(),
      renewal_of uuid REFERENCES ruyi_orders(id),
      submitted_at timestamptz,
      provider_reference text,
      UNIQUE (account_id, operation_id),
      UNIQUE (renewal_of),
      UNIQUE (provider_reference),
      FOREIGN KEY (plan_id, plan_version) REFERENCES ruyi_plans(id, version)
    );
    ALTER TABLE ruyi_subscriptions ADD FOREIGN KEY (order_id) REFERENCES ruyi_orders(id);
    CREATE TABLE ruyi_paid_periods (
      order_id uuid PRIMARY KEY REFERENCES ruyi_orders(id),
      account_id uuid NOT NULL REFERENCES ruyi_accounts(id),
      starts_at timestamptz NOT NULL,
      ends_at timestamptz NOT NULL CHECK (ends_at > starts_at),
      revoked_at timestamptz
    );
    CREATE INDEX ruyi_paid_period_account_idx ON ruyi_paid_periods(account_id, ends_at);
    CREATE TABLE ruyi_refunds (
      id uuid PRIMARY KEY,
      order_id uuid NOT NULL UNIQUE REFERENCES ruyi_orders(id),
      reason text NOT NULL,
      status text NOT NULL CHECK (status IN ('requested','processing','rejected','failed','refunded')),
      rejection text,
      requested_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE ruyi_payment_events (
      id text PRIMARY KEY,
      order_id uuid NOT NULL REFERENCES ruyi_orders(id),
      digest text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE ruyi_operators (
      id uuid PRIMARY KEY,
      email text NOT NULL UNIQUE,
      password_digest text NOT NULL,
      disabled_at timestamptz
    );
    CREATE TABLE ruyi_operator_sessions (
      token_digest text PRIMARY KEY,
      operator_id uuid NOT NULL REFERENCES ruyi_operators(id),
      authenticated_at timestamptz NOT NULL DEFAULT now(),
      expires_at timestamptz NOT NULL,
      revoked_at timestamptz
    );
    CREATE TABLE ruyi_commercial_audit (
      id uuid PRIMARY KEY,
      operator_id uuid NOT NULL REFERENCES ruyi_operators(id),
      action text NOT NULL,
      target text NOT NULL,
      reason text,
      created_at timestamptz NOT NULL DEFAULT now()
    );
  `);
}
