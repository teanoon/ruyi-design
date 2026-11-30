import { Pool, type PoolClient } from "pg";
import { hostedId, type HostedState } from "../../../../packages/shared/src/contracts/hosted.js";
import { ensure } from "../../../../packages/shared/src/core/errors.js";
import { migrateBilling } from "./billing/schema.js";
import { migrateProjects } from "./accounts/project-schema.js";
import { migrateAccounts, migrateVerificationCodes } from "./accounts/schema.js";

const hostedSchemaVersion = 1;
const hostedExtensionsVersion = 8;

export type ShareRow = {
  id: string; status: "active" | "closing" | "deleted";
  state: HostedState | null; creation_hash: string; creation_key: string; project_id?: string | null; created?: Date; invitation_cipher?: string | null;
};
export class HostedDatabase {
  constructor(readonly pool: Pool) {}
  async requireCurrentSchema() {
    const { rows: [row] } = await this.pool.query<{ hosted: number; extensions: number }>(`
      SELECT (SELECT version FROM ruyi_hosted_schema WHERE id=1) AS hosted,
             (SELECT version FROM ruyi_hosted_extensions WHERE id=1) AS extensions
    `);
    ensure(row.hosted === hostedSchemaVersion && row.extensions === hostedExtensionsVersion,
      "incompatible_database", "Hosted database schema requires a compatible migration");
  }

  async grantRuntimeAccess(role: string) {
    await this.transaction(async db => {
      const { rows: [target] } = await db.query<{ allowed: boolean; schema_grant: string; database_grant: string }>(`
        SELECT to_regrole(format('%I', $1::text)) IS NOT NULL AND $1<>current_user AND current_database()='ruyi_production' AS allowed,
               format('GRANT USAGE ON SCHEMA %I TO %I', current_schema(), $1::text) AS schema_grant,
               format('GRANT CONNECT ON DATABASE %I TO %I', current_database(), $1::text) AS database_grant
      `, [role]);
      ensure(target.allowed, "invalid_config", "A distinct production runtime role is required");
      await db.query(target.database_grant);
      await db.query(target.schema_grant);
      const { rows } = await db.query<{ command: string }>(`
        SELECT format('GRANT %s ON TABLE %I.%I TO %I',
          CASE WHEN tablename IN ('ruyi_hosted_schema', 'ruyi_hosted_extensions') THEN 'SELECT' ELSE 'SELECT, INSERT, UPDATE, DELETE' END,
          schemaname, tablename, $1::text) AS command
        FROM pg_tables WHERE schemaname=current_schema() AND tablename LIKE 'ruyi\\_%'
      `, [role]);
      for (const { command } of rows) await db.query(command);
      const { rows: [access] } = await db.query<{ can_create: boolean }>(
        "SELECT has_schema_privilege($1, current_schema(), 'CREATE') AS can_create", [role]);
      ensure(!access.can_create, "invalid_config", "The runtime role must not have schema creation privileges");
    });
  }

  async migrate() {
    await this.transaction(async db => {
      await db.query("SELECT pg_advisory_xact_lock(174004321)");
      await db.query("CREATE TABLE IF NOT EXISTS ruyi_hosted_schema (id integer PRIMARY KEY CHECK(id=1), version integer NOT NULL)");
      const result = await db.query<{ version: number }>("SELECT version FROM ruyi_hosted_schema WHERE id=1");
      const version = result.rows[0]?.version ?? 0;
      ensure(version === 0 || version === hostedSchemaVersion, "future_database", "Unsupported hosted database version");
      if (version === 0) {
        await db.query(`CREATE TABLE IF NOT EXISTS ruyi_shares (
          id uuid PRIMARY KEY, status text NOT NULL CHECK(status IN ('active','closing','deleted')),
          creation_key text NOT NULL UNIQUE, creation_hash text NOT NULL, state jsonb,
          created timestamptz NOT NULL DEFAULT now(), closed timestamptz
        )`);
        await db.query(`CREATE TABLE IF NOT EXISTS ruyi_events (
          share_id uuid NOT NULL REFERENCES ruyi_shares(id), sequence bigint NOT NULL,
          type text NOT NULL, created timestamptz NOT NULL DEFAULT now(),
          PRIMARY KEY(share_id,sequence)
        )`);
        await db.query(`CREATE TABLE IF NOT EXISTS ruyi_deletions (
          share_id uuid PRIMARY KEY, closed timestamptz NOT NULL DEFAULT now(),
          completed timestamptz
        )`);
        await db.query("INSERT INTO ruyi_hosted_schema VALUES (1, 1)");
      }

      // Account tables extend the version-one review schema without changing its format.
      await db.query(`CREATE TABLE IF NOT EXISTS ruyi_hosted_extensions (
        id integer PRIMARY KEY CHECK(id=1), version integer NOT NULL
      )`);
      const extension = await db.query<{ version: number }>("SELECT version FROM ruyi_hosted_extensions WHERE id=1");
      const accountVersion = extension.rows[0]?.version ?? 0;
      ensure(accountVersion >= 0 && accountVersion <= hostedExtensionsVersion, "future_database", "Unsupported hosted account database version");
      if (accountVersion < 1) await migrateAccounts(db);
      if (accountVersion < 2) await migrateProjects(db);
      if (accountVersion < 3) await migrateBilling(db);
      if (accountVersion < 4) await db.query("ALTER TABLE ruyi_orders ADD COLUMN paid_at timestamptz");
      if (accountVersion < 5) await db.query("ALTER TABLE ruyi_account_sessions ADD COLUMN client jsonb");
      if (accountVersion < 6) {
        await db.query("ALTER TABLE ruyi_accounts ADD COLUMN password_changed_at timestamptz");
        await db.query("ALTER TABLE ruyi_commercial_audit ADD COLUMN result text");
      }
      if (accountVersion < 7) await migrateVerificationCodes(db);
      if (accountVersion < 8) {
        await db.query("ALTER TABLE ruyi_orders ADD COLUMN payment_checked_at timestamptz");
        await db.query("ALTER TABLE ruyi_refunds ADD COLUMN payment_checked_at timestamptz");
      }
      if (accountVersion !== hostedExtensionsVersion) {
        await db.query("INSERT INTO ruyi_hosted_extensions VALUES (1, $1) ON CONFLICT (id) DO UPDATE SET version=EXCLUDED.version", [hostedExtensionsVersion]);
      }
    });
  }
  async transaction<T>(work: (db: PoolClient) => Promise<T>) {
    const db = await this.pool.connect();
    try {
      await db.query("BEGIN");
      const value = await work(db);
      await db.query("COMMIT");
      return value;
    } catch (error) { await db.query("ROLLBACK"); throw error; }
    finally { db.release(); }
  }
  async create(id: string, creationKey: string, creationHash: string, state: HostedState) {
    return this.transaction(async db => {
      await db.query("INSERT INTO ruyi_shares(id,status,creation_key,creation_hash,state) VALUES($1,'active',$2,$3,$4) ON CONFLICT(creation_key) DO NOTHING", [id, creationKey, creationHash, JSON.stringify(state)]);
      const result = await db.query<ShareRow>("SELECT * FROM ruyi_shares WHERE creation_key=$1 FOR UPDATE", [creationKey]);
      const row = result.rows[0];
      ensure(row.creation_hash === creationHash, "key_conflict", "Creation key belongs to another request", 409);
      ensure(row.status === "active", "share_closed", "Share has ended", 410);
      return row;
    });
  }
  async read(id: string): Promise<ShareRow> {
    hostedId.parse(id);
    const result = await this.pool.query<ShareRow>("SELECT * FROM ruyi_shares WHERE id=$1", [id]);
    ensure(result.rowCount, "not_found", "Share not found", 404);
    return result.rows[0];
  }
  /** One locked aggregate serializes auth, batch input, publication and closing. */
  async mutate<T>(id: string, work: (row: ShareRow, db: PoolClient) => Promise<T> | T, event?: string | (() => string | undefined)) {
    hostedId.parse(id);
    return this.transaction(async db => {
      // Allocation and share mutations lock the owning account before the share.
      await db.query(`
        SELECT a.id FROM ruyi_accounts a
        JOIN ruyi_projects p ON p.account_id=a.id JOIN ruyi_shares s ON s.project_id=p.id
        WHERE s.id=$1 FOR UPDATE OF a
      `, [id]);
      const result = await db.query<ShareRow>("SELECT * FROM ruyi_shares WHERE id=$1 FOR UPDATE", [id]);
      ensure(result.rowCount, "not_found", "Share not found", 404);
      const row = result.rows[0];
      const answer = await work(row, db);
      const eventType = typeof event === "function" ? event() : event;
      if (eventType && row.status === "active" && row.state) {
        const cursor = ++row.state.cursor;
        await db.query("INSERT INTO ruyi_events(share_id,sequence,type) VALUES($1,$2,$3)", [id, cursor, eventType]);
        await db.query("DELETE FROM ruyi_events WHERE share_id=$1 AND sequence<=$2", [id, cursor - 2000]);
      }
      await db.query("UPDATE ruyi_shares SET status=$2,state=$3 WHERE id=$1", [id, row.status, row.state ? JSON.stringify(row.state) : null]);
      return answer;
    });
  }
  async events(id: string, after: number) {
    const result = await this.pool.query("SELECT sequence,type FROM ruyi_events WHERE share_id=$1 AND sequence>$2 ORDER BY sequence LIMIT 500", [id, after]);
    return result.rows.map(row => ({ cursor: Number(row.sequence), type: row.type }));
  }
  async cleanupIds() {
    const result = await this.pool.query("SELECT id FROM ruyi_shares WHERE status='closing' OR (status='active' AND state->'revisions' IS NOT NULL) ORDER BY created");
    return result.rows.map(row => row.id as string);
  }
  /** Restore gate: call before listeners open, including after restoring a backup. */
  async enforceDeletionLedger() {
    await this.pool.query("UPDATE ruyi_shares SET status='closing' WHERE id IN (SELECT share_id FROM ruyi_deletions) AND status<>'deleted'");
  }
}
