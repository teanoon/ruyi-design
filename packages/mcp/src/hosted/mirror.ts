import { Store } from "../storage/index.js";
import { HOSTED_PROTOCOL_VERSION, hostedId, cursorSchema, type HostedSnapshot } from "../../../shared/src/contracts/hosted.js";
import { eraseArchivedRequests } from "../../../shared/src/hosted/archive-retention.js";
import { ensure } from "../../../shared/src/core/errors.js";

export type HostedAssociation = {
  id: "association"; shareId: string; baseUrl: string; ownerCredential?: string; bindingId?: string; accountId?: string; projectId?: string;
  invitationCredential: string; creationOperation: string; initialized: boolean; ended: boolean;
  creationName?: string;
};
/** Lazily opt in to SQLite v2. Unshared local reviews keep schema v1. */
export class HostedMirror {
  constructor(readonly store: Store) {
    store.transaction(() => {
      store.db.exec(`CREATE TABLE IF NOT EXISTS hosted_mirror (
        share_id TEXT PRIMARY KEY, cursor INTEGER NOT NULL, body TEXT NOT NULL
      ); PRAGMA user_version=2`);
    });
  }
  association() { return this.store.get<HostedAssociation>("hosted", "association"); }
  bind(value: HostedAssociation) {
    hostedId.parse(value.shareId);
    const previous = this.association();
    ensure(!previous || previous.ended || previous.shareId === value.shareId, "share_conflict", "End the existing share before associating another", 409);
    this.store.put("hosted", value);
  }
  apply(snapshot: HostedSnapshot, resyncRequired = false) {
    ensure(snapshot.protocolVersion === HOSTED_PROTOCOL_VERSION, "protocol_mismatch", "Unsupported hosted protocol");
    hostedId.parse(snapshot.shareId); cursorSchema.parse(snapshot.cursor);
    const association = this.association();
    ensure(association && !association.ended && association.shareId === snapshot.shareId, "share_conflict", "Snapshot belongs to another or ended share", 409);
    this.store.transaction(() => {
      const prior = this.snapshot();
      if (prior && prior.cursor >= snapshot.cursor && !resyncRequired) return;
      const prunedIds = snapshot.state.prunedRequestIds ?? [];
      if (prunedIds.length) {
        // Recovery snapshots are hosted mirrors too; never retain pruned bodies there.
        if (prior) eraseArchivedRequests(prior.state, prunedIds);
        for (const recovery of this.store.all<{ id: string; snapshot: HostedSnapshot }>("hosted-recovery")) {
          if (recovery.snapshot.shareId === snapshot.shareId && eraseArchivedRequests(recovery.snapshot.state, prunedIds)) this.store.put("hosted-recovery", recovery);
        }
      }
      if (prior && prior.cursor > snapshot.cursor && resyncRequired) {
        this.store.put("hosted-recovery", { id: `${prior.shareId}:${prior.cursor}:${Date.now()}`, snapshot: prior });
        this.store.event("hosted.recovered", { shareId: prior.shareId, oldCursor: prior.cursor, newCursor: snapshot.cursor });
      }
      this.store.db.prepare(`INSERT INTO hosted_mirror VALUES(?,?,?)
        ON CONFLICT(share_id) DO UPDATE SET cursor=excluded.cursor,body=excluded.body`).run(snapshot.shareId, snapshot.cursor, JSON.stringify(snapshot));
      this.store.event("hosted.synchronized", { shareId: snapshot.shareId, cursor: snapshot.cursor });
      if (prior?.state.activeRevision !== snapshot.state.activeRevision)
        this.store.event("revision.published", { revisionId: snapshot.state.activeRevision, mode: "reload", source: "hosted" });
    });
  }
  snapshot(): HostedSnapshot | undefined {
    const association = this.association();
    if (!association) return;
    const row = this.store.db.prepare("SELECT body FROM hosted_mirror WHERE share_id=?").get(association.shareId) as { body: string } | undefined;
    return row ? JSON.parse(row.body) : undefined;
  }
  end() {
    const association = this.association();
    if (association) this.store.put("hosted", { ...association, ended: true });
  }
}
