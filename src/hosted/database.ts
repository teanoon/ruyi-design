import { Pool, type PoolClient } from "pg";
import { hostedId, type HostedState } from "../contracts/hosted.js";
import { ensure } from "../core/errors.js";

export type ShareRow = {
  id: string; status: "active" | "closing" | "deleted";
  state: HostedState | null; creation_hash: string; creation_key: string;
};
export class HostedDatabase {
  constructor(readonly pool: Pool) {}
  async migrate() {
    const db = await this.pool.connect();
    try {
      await db.query("BEGIN");
      await db.query("SELECT pg_advisory_xact_lock(174004321)");
      await db.query(`CREATE TABLE IF NOT EXISTS ruyi_hosted_schema (id integer PRIMARY KEY CHECK(id=1), version integer NOT NULL)`);
      const version = await db.query("SELECT version FROM ruyi_hosted_schema WHERE id=1");
      ensure(!version.rowCount || version.rows[0].version === 1, "future_database", "Unsupported hosted database version");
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
      await db.query("INSERT INTO ruyi_hosted_schema VALUES (1,1) ON CONFLICT(id) DO NOTHING");
      await db.query("COMMIT");
    } catch (error) { await db.query("ROLLBACK"); throw error; }
    finally { db.release(); }
  }
  private async transaction<T>(work: (db: PoolClient) => Promise<T>) {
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
