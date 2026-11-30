import type { PoolClient } from "pg";

export async function migrateProjects(db: PoolClient) {
  await db.query(`
    CREATE TABLE ruyi_projects (
      id uuid PRIMARY KEY,
      account_id uuid NOT NULL REFERENCES ruyi_accounts(id),
      binding_id uuid NOT NULL,
      name text NOT NULL,
      status text NOT NULL CHECK (status IN ('pending','ready','deleting')),
      created_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE (account_id, binding_id)
    );
    ALTER TABLE ruyi_shares ADD COLUMN project_id uuid REFERENCES ruyi_projects(id) ON DELETE SET NULL;
    ALTER TABLE ruyi_shares ADD COLUMN invitation_cipher text;
    CREATE INDEX ruyi_shares_project_idx ON ruyi_shares(project_id);
    CREATE TABLE ruyi_upload_grants (
      token_digest text PRIMARY KEY,
      share_id uuid NOT NULL REFERENCES ruyi_shares(id),
      revision_id uuid NOT NULL,
      key_id uuid REFERENCES ruyi_account_keys(id) ON DELETE CASCADE,
      session_id uuid REFERENCES ruyi_account_sessions(id) ON DELETE CASCADE,
      expires_at timestamptz NOT NULL,
      CHECK ((key_id IS NULL) <> (session_id IS NULL))
    );
    CREATE INDEX ruyi_upload_grants_expires_idx ON ruyi_upload_grants(expires_at);
    CREATE UNIQUE INDEX ruyi_shares_active_project_idx ON ruyi_shares(project_id)
      WHERE project_id IS NOT NULL AND status = 'active';
  `);
}
