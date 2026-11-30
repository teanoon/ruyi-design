import { createHash, randomUUID } from "node:crypto";
import { GetObjectCommand, PutObjectCommand, CopyObjectCommand, ListObjectsV2Command, DeleteObjectsCommand } from "@aws-sdk/client-s3";
import { HostedDatabase, type ShareRow } from "./database.js";
import { DeletionLedger } from "./deletions.js";
import { objectKey } from "../../../../packages/shared/src/hosted/assets.js";
import { eraseArchivedRequests } from "../../../../packages/shared/src/hosted/archive-retention.js";
import { ensure } from "../../../../packages/shared/src/core/errors.js";
import type { ObjectStoreClient } from "./fc-s3.js";

/** Review backups never include the deletion ledger. */
export class HostedBackups {
  constructor(readonly db: HostedDatabase, readonly client: ObjectStoreClient, readonly resources: string, readonly bucket: string,
    readonly deletions: DeletionLedger, readonly ttl = 7 * 86400000, readonly prefixes = { resources: "", backups: "" }) {
    const locations = [[resources, prefixes.resources], [bucket, prefixes.backups], [deletions.bucket, deletions.prefix]];
    for (const [index, [name, prefix]] of locations.entries()) {
      for (const [otherName, otherPrefix] of locations.slice(index + 1)) {
        ensure(name !== otherName || (!prefix.startsWith(otherPrefix) && !otherPrefix.startsWith(prefix)),
          "invalid_config", "Resources, backups and deletion ledger require distinct object namespaces");
      }
    }
    ensure(ttl > 0 && ttl <= 7 * 86400000, "invalid_config", "Backup retention must be between zero and seven days");
  }
  private prefix(id: string) { ensure(/^\d{13}-[a-f0-9-]{36}$/.test(id), "invalid_backup", "Invalid backup identifier"); return `${this.prefixes.backups}${id}/`; }
  private async copy(fromBucket: string, from: string, toBucket: string, to: string) {
    await this.client.send(new CopyObjectCommand({ Bucket: toBucket, Key: to, CopySource: `${fromBucket}/${from.split("/").map(encodeURIComponent).join("/")}` }));
  }
  async create(scheduledAt?: string) {
    const scheduledTime = scheduledAt === undefined ? undefined : Date.parse(scheduledAt);
    const started = Date.now();
    ensure(scheduledTime === undefined || Number.isFinite(scheduledTime) && scheduledTime + this.ttl > started,
      "backup_expired", "The scheduled backup is outside its retention period", 410);
    const suffix = scheduledTime === undefined ? randomUUID() : createHash("sha256").update(String(scheduledTime))
      .digest("hex").slice(0, 32).replace(/^(........)(....)(....)(....)(............)$/, "$1-$2-$3-$4-$5");
    const id = `${scheduledTime ?? started}-${suffix}`;
    const prefix = this.prefix(id);
    const manifest = `${prefix}state.json`;
    if (scheduledTime !== undefined) {
      const listed = await this.client.send(new ListObjectsV2Command({ Bucket: this.bucket, Prefix: manifest, MaxKeys: 1 }));
      if (listed.Contents?.[0]?.Key === manifest) {
        const object = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: manifest }));
        const saved = JSON.parse(await object.Body!.transformToString());
        ensure(saved.version === 1 && Array.isArray(saved.rows), "invalid_backup", "Unsupported backup format");
        await this.prune();
        return { id, shares: saved.rows.length };
      }
    }
    const db = await this.db.pool.connect();
    try {
      await db.query("BEGIN");
      // Locks keep candidate retention/closing from deleting resources mid-backup.
      const records = await db.query<ShareRow>("SELECT * FROM ruyi_shares ORDER BY id FOR UPDATE");
      const rows = [];
      for (const row of records.rows) {
        if (row.status !== "active" || !row.state || await this.deletions.has(row.id)) continue;
        for (const revision of row.state.revisions.filter(r => r.status === "published")) for (const file of revision.files) {
          const key = objectKey(row.id, revision.id, file.sha256);
          await this.copy(this.resources, this.prefixes.resources + key, this.bucket, `${prefix}assets/${key}`);
        }
        // Candidates are not published review data and are not restored.
        const state = structuredClone(row.state); state.revisions = state.revisions.filter(r => r.status !== "candidate");
        rows.push({ ...row, state });
      }
      await this.client.send(new PutObjectCommand({ Bucket: this.bucket, Key: manifest, Body: JSON.stringify({ version: 1, created: Date.now(), rows }) }));
      await db.query("COMMIT");
      await this.prune(); return { id, shares: rows.length };
    } catch (error) { await db.query("ROLLBACK"); throw error; }
    finally { db.release(); }
  }
  async restore(id: string) {
    const prefix = this.prefix(id);
    ensure(Number(id.slice(0, 13)) + this.ttl > Date.now(), "backup_expired", "Backup retention has expired", 410);
    const object = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: `${prefix}state.json` }));
    const data = JSON.parse(await object.Body!.transformToString());
    ensure(data.version === 1 && Array.isArray(data.rows), "invalid_backup", "Unsupported backup format");
    const db = await this.db.pool.connect();
    try {
      await db.query("BEGIN");
      await db.query("LOCK TABLE ruyi_shares IN ACCESS EXCLUSIVE MODE");
      const count = await db.query("SELECT count(*) FROM ruyi_shares");
      ensure(Number(count.rows[0].count) === 0, "restore_conflict", "Restore requires an empty database and stopped service", 409);
      let restored = 0;
      for (const row of data.rows as ShareRow[]) {
        if (await this.deletions.has(row.id) || await this.deletions.creationClosed(row.creation_key)) continue;
        ensure(row.state && row.status === "active", "invalid_backup", "Unexpected share in backup");
        if (row.project_id) {
          const owner = await db.query("SELECT 1 FROM ruyi_projects WHERE id=$1 AND status='ready'", [row.project_id]);
          ensure(owner.rowCount, "restore_project_missing", "Restore the account project catalogue before restoring its review.", 409);
        }
        const archived = await this.deletions.archivedRequests(row.id);
        if (archived.length && eraseArchivedRequests(row.state, archived)) row.state.cursor++;
        for (const revision of row.state.revisions.filter(r => r.status === "published")) for (const file of revision.files) {
          const key = objectKey(row.id, revision.id, file.sha256);
          await this.copy(this.bucket, `${prefix}assets/${key}`, this.resources, this.prefixes.resources + key);
        }
        await db.query("INSERT INTO ruyi_shares(id,status,creation_key,creation_hash,state,project_id,invitation_cipher) VALUES($1,$2,$3,$4,$5,$6,$7)",
          [row.id, row.status, row.creation_key, row.creation_hash, JSON.stringify(row.state), row.project_id ?? null, row.invitation_cipher ?? null]);
        restored++;
      }
      await db.query("COMMIT"); await this.db.enforceDeletionLedger(); return { restored };
    } catch (error) { await db.query("ROLLBACK"); throw error; }
    finally { db.release(); }
  }
  async prune(now = Date.now()) {
    // Re-list after deletions: a backup can contain more than one page of objects.
    let token: string | undefined;
    for (;;) {
      const page = await this.client.send(new ListObjectsV2Command({ Bucket: this.bucket, Prefix: this.prefixes.backups || undefined, ContinuationToken: token }));
      const expired = (page.Contents ?? []).filter(({ Key }) => {
        if (!Key?.startsWith(this.prefixes.backups)) return false;
        const relative = Key.slice(this.prefixes.backups.length);
        return /^\d{13}-/.test(relative) && Number(relative.slice(0, 13)) + this.ttl <= now;
      });
      if (expired.length) {
        const result = await this.client.send(new DeleteObjectsCommand({ Bucket: this.bucket, Delete: { Objects: expired.map(o => ({ Key: o.Key! })) } }));
        ensure(!result.Errors?.length, "cleanup_failed", "Backup cleanup failed", 503);
        token = undefined;
        continue;
      }
      token = page.NextContinuationToken;
      if (!token) break;
    }
  }
}
