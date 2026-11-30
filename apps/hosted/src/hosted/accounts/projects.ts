import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { z } from "zod";
import { hostedId, hostedName, operationId, type HostedState } from "../../../../../packages/shared/src/contracts/hosted.js";
import { publicationSummary } from "../../../../../packages/shared/src/contracts/publication.js";
import { ensure, ReviewError } from "../../../../../packages/shared/src/core/errors.js";
import { hostedDigest } from "../../../../../packages/shared/src/hosted/assets.js";
import type { ShareRow } from "../database.js";
import type { HostedAccounts } from "./service.js";
import { newToken, tokenDigest } from "./credentials.js";

type ProjectRow = { id: string; account_id: string; binding_id: string; name: string; status: "pending" | "ready" | "deleting"; created_at: Date };
type Quota = { projects: number; bytes: number };
type ShareProjection = Pick<ShareRow, "id" | "status" | "state" | "project_id"> & { invitation_cipher?: string | null };
type QuotaTotals = { projects: number; usedBytes: number; reservedBytes: number };
type KeyIdentity = { keyId: string; accountId: string; name: string };
const keyFormat = /^ruyi_[A-Za-z0-9_-]{43}$/;
const createProjectShare = z.strictObject({
  protocolVersion: z.literal(1), operationId, name: hostedName, bindingId: hostedId,
  invitationCredential: z.string().regex(/^[a-f0-9]{64}$/),
});

function uniqueFiles(files: { sha256: string; size: number }[]) {
  return new Map(files.map(({ sha256, size }) => [sha256, size]));
}

function totalFiles(files: { sha256: string; size: number }[]) {
  return [...uniqueFiles(files).values()].reduce((sum, size) => sum + size, 0);
}

export class HostedProjects {
  private readonly invitationKey: Buffer;
  constructor(readonly accounts: HostedAccounts, private readonly baseQuota: Quota, signingKey: string,
    private readonly paidLimits?: (accountId: string, db: Pick<PoolClient, "query">) => Promise<Quota | undefined>) {
    this.invitationKey = createHash("sha256").update("ruyi-owner-invitation-v1:").update(signingKey).digest();
  }
  private async limits(accountId: string, db: Pick<PoolClient, "query">) {
    return await this.paidLimits?.(accountId, db) ?? this.baseQuota;
  }
  get db() { return this.accounts.db; }
  freeQuota() { return { ...this.baseQuota }; }

  sealInvitation(shareId: string, credential: string) {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.invitationKey, iv);
    cipher.setAAD(Buffer.from(shareId));
    const ciphertext = Buffer.concat([cipher.update(credential, "utf8"), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString("base64url");
  }
  private openInvitation(shareId: string, value: string) {
    const encoded = Buffer.from(value, "base64url");
    const decipher = createDecipheriv("aes-256-gcm", this.invitationKey, encoded.subarray(0, 12));
    decipher.setAAD(Buffer.from(shareId));
    decipher.setAuthTag(encoded.subarray(12, 28));
    return Buffer.concat([decipher.update(encoded.subarray(28)), decipher.final()]).toString("utf8");
  }

  async key(value: string, db = this.db.pool as Pick<PoolClient, "query">): Promise<KeyIdentity> {
    ensure(keyFormat.test(value), "account_key_required", "请配置有效的账号 API Key。", 401);
    const result = await db.query<{ id: string; account_id: string; display_name: string }>(`
      SELECT k.id, k.account_id, a.display_name FROM ruyi_account_keys k
      JOIN ruyi_accounts a ON a.id=k.account_id
      WHERE token_digest=$1 AND k.revoked_at IS NULL AND a.disabled_at IS NULL AND a.verified_at IS NOT NULL
    `, [tokenDigest(value)]);
    ensure(result.rowCount, "account_key_invalid", "API Key 无效或已被撤销。", 401);
    const key = result.rows[0];
    return { keyId: key.id, accountId: key.account_id, name: key.display_name };
  }

  async touchKey(keyId: string, db: Pick<PoolClient, "query"> = this.db.pool) {
    await db.query(`
      UPDATE ruyi_account_keys SET last_used_at=now()
      WHERE id=$1 AND revoked_at IS NULL AND (last_used_at IS NULL OR last_used_at<now()-interval '1 minute')
    `, [keyId]);
  }

  async grantUpload(db: PoolClient, shareId: string, revision: string, parent: { keyId?: string; sessionId?: string }) {
    const token = `ruyi_upload_${newToken()}`;
    await db.query(`
      INSERT INTO ruyi_upload_grants(token_digest,share_id,revision_id,key_id,session_id,expires_at)
      VALUES($1,$2,$3,$4,$5,now()+interval '10 minutes')
    `, [tokenDigest(token), shareId, revision, parent.keyId ?? null, parent.sessionId ?? null]);
    return { token, expiresInSeconds: 600 };
  }

  async verifyUpload(db: PoolClient, token: string, share: string, revision: string) {
    const result = await db.query(`
      SELECT 1 FROM ruyi_upload_grants g
      JOIN ruyi_shares s ON s.id=g.share_id
      JOIN ruyi_projects p ON p.id=s.project_id
      JOIN ruyi_accounts a ON a.id=p.account_id
      LEFT JOIN ruyi_account_keys k ON k.id=g.key_id AND k.account_id=a.id
      LEFT JOIN ruyi_account_sessions t ON t.id=g.session_id AND t.account_id=a.id
      WHERE g.token_digest=$1 AND g.share_id=$2 AND g.revision_id=$3 AND g.expires_at>now()
        AND p.status<>'deleting' AND a.verified_at IS NOT NULL AND a.disabled_at IS NULL
        AND (k.id IS NOT NULL AND k.revoked_at IS NULL OR t.id IS NOT NULL AND t.revoked_at IS NULL AND t.expires_at>now())
    `, [tokenDigest(token), share, revision]);
    ensure(result.rowCount, "upload_grant_invalid", "上传授权无效或已撤销。", 401);
  }

  async owner(projectId: string, accountId: string, db: Pick<PoolClient, "query"> = this.db.pool, includeDeleting = false) {
    const result = await db.query<ProjectRow>(`
      SELECT * FROM ruyi_projects WHERE id=$1 AND account_id=$2 AND ($3 OR status<>'deleting')
    `, [projectId, accountId, includeDeleting]);
    ensure(result.rowCount, "project_not_found", "项目不存在。", 404);
    return result.rows[0];
  }

  private async usage(accountId: string, db: Pick<PoolClient, "query">, change?: ShareRow): Promise<QuotaTotals> {
    const projects = await db.query("SELECT id FROM ruyi_projects WHERE account_id=$1", [accountId]);
    const shares = await db.query<ShareProjection>(`
      SELECT s.id, s.status, s.state, s.project_id FROM ruyi_shares s
      JOIN ruyi_projects p ON p.id=s.project_id WHERE p.account_id=$1 AND s.status IN ('active','closing')
    `, [accountId]);
    let usedBytes = 0, reservedBytes = 0;
    for (const row of shares.rows) {
      const state = change?.id === row.id ? change.state : row.state;
      if (!state) continue;
      for (const revision of state.revisions) {
        if (revision.status === "expired") continue;
        const uploaded = new Set(revision.uploaded ?? []);
        for (const [digest, size] of uniqueFiles(revision.files)) {
          if (revision.status === "published" || uploaded.has(digest)) usedBytes += size;
          else reservedBytes += size;
        }
      }
      const { requests, messages, batches, discussions } = state;
      for (const data of [requests, messages, batches, discussions]) {
        if (data.length) usedBytes += Buffer.byteLength(JSON.stringify(data));
      }
    }
    return { projects: projects.rowCount ?? 0, usedBytes, reservedBytes };
  }

  async enforceBytes(row: ShareRow, db: PoolClient, publishing = false) {
    if (!row.project_id) return;
    const project = await db.query<ProjectRow>("SELECT * FROM ruyi_projects WHERE id=$1", [row.project_id]);
    const current = project.rows[0];
    const usage = await this.usage(current.account_id, db, row);
    const limits = await this.limits(current.account_id, db);
    if (publishing && current.status === "pending" && usage.projects > limits.projects)
      throw new ReviewError("project_quota", "项目名额不足，无法确认新的项目。", 409, { ...usage, limits });
    if (usage.usedBytes + usage.reservedBytes > limits.bytes)
      throw new ReviewError("storage_quota", "托管空间不足，已有版本保持可用。", 409, { ...usage, limits });
  }

  async create(rawKey: string, input: unknown, isClosed: (creationKey: string) => Promise<boolean>) {
    const args = createProjectShare.parse(input);
    const identity = await this.key(rawKey);
    return this.db.transaction(async db => {
      await db.query("SELECT id FROM ruyi_accounts WHERE id=$1 FOR UPDATE", [identity.accountId]);
      const auth = await this.key(rawKey, db);
      const creationKey = tokenDigest(`${auth.accountId}:${args.operationId}`);
      ensure(!await isClosed(creationKey), "share_closed", "分享已结束。", 410);
      const hash = hostedDigest(args);
      const previous = await db.query<ShareRow>("SELECT * FROM ruyi_shares WHERE creation_key=$1", [creationKey]);
      const prior = previous.rows[0];
      if (prior) {
        ensure(prior.creation_hash === hash && prior.project_id, "key_conflict", "操作标识已用于其他请求。", 409);
        ensure(prior.status === "active", "share_closed", "分享已结束。", 410);
        return { protocolVersion: 1, shareId: prior.id, projectId: prior.project_id, accountId: auth.accountId };
      }
      const linked = await db.query<ProjectRow>("SELECT * FROM ruyi_projects WHERE account_id=$1 AND binding_id=$2",
        [auth.accountId, args.bindingId]);
      const project = linked.rows[0];
      ensure(project?.status !== "deleting", "project_deleting", "项目正在删除。", 409);
      const projectId = project?.id ?? randomUUID();
      if (!project) {
        const usage = await this.usage(auth.accountId, db);
        const limits = await this.limits(auth.accountId, db);
        if (usage.projects >= limits.projects)
          throw new ReviewError("project_quota", "项目名额已用完。", 409, { ...usage, limits });
        if (usage.usedBytes + usage.reservedBytes >= limits.bytes)
          throw new ReviewError("storage_quota", "托管空间不足。", 409, { ...usage, limits });
        await db.query(`
          INSERT INTO ruyi_projects(id, account_id, binding_id, name, status) VALUES($1,$2,$3,$4,'pending')
        `, [projectId, auth.accountId, args.bindingId, args.name]);
      }
      const active = await db.query("SELECT id FROM ruyi_shares WHERE project_id=$1 AND status IN ('active','closing')", [projectId]);
      ensure(!active.rowCount, "active_share_exists", "该项目已有进行中或等待清理的分享。", 409);
      const state: HostedState = {
        name: project?.name ?? args.name, ownerHash: tokenDigest(randomUUID()), invitationHash: tokenDigest(args.invitationCredential),
        cursor: 0, members: [], discussions: [], messages: [], requests: [], batches: [], revisions: [], operations: {}, audit: [],
      };
      const id = randomUUID();
      await db.query(`
        INSERT INTO ruyi_shares(id,status,creation_key,creation_hash,state,project_id,invitation_cipher) VALUES($1,'active',$2,$3,$4,$5,$6)
      `, [id, creationKey, hash, state, projectId, this.sealInvitation(id, args.invitationCredential)]);
      await this.touchKey(auth.keyId, db);
      return { protocolVersion: 1, shareId: id, projectId, accountId: auth.accountId };
    });
  }

  async list(sessionToken: string) {
    const { account } = await this.accounts.session(sessionToken);
    const result = await this.db.pool.query<ProjectRow>(`
      SELECT * FROM ruyi_projects WHERE account_id=$1 AND status<>'pending' ORDER BY created_at DESC
    `, [account.id]);
    const usage = await this.usage(account.id, this.db.pool);
    return { projects: await Promise.all(result.rows.map(row => this.projectSummary(row))), usage, limits: await this.limits(account.id, this.db.pool) };
  }

  private async projectSummary(project: ProjectRow, includeInvite = false) {
    const shares = await this.db.pool.query<ShareProjection>(`
      SELECT id, status, state, invitation_cipher FROM ruyi_shares WHERE project_id=$1 AND status IN ('active','closing') ORDER BY created DESC
    `, [project.id]);
    const share = shares.rows[0];
    const state = share?.state;
    const revisions = state?.revisions ?? [];
    const published = revisions.filter(r => r.status === "published");
    const currentId = share?.state?.activeRevision;
    const current = published.find(r => r.id === currentId);
    const versionNumbers = new Map(revisions.filter(revision => revision.status === "published" || revision.source)
      .map((revision, index) => [revision.id, index + 1]));
    const currentBytes = current ? totalFiles(current.files) : 0;
    const page = current?.manifest.pages[0];
    const firstState = page?.states[0];
    const deviceId = firstState && (firstState.entries.desktop ? "desktop" : Object.keys(firstState.entries)[0]);
    const deviceName = current?.manifest.devices.find(device => device.id === deviceId)?.name;
    const historyBytes = published.filter(r => r.id !== currentId).reduce((sum, r) => sum + totalFiles(r.files), 0);
    return {
      id: project.id, name: project.name, createdAt: project.created_at,
      status: project.status === "deleting" ? "deleting" : share?.status ?? "ended",
      shareId: share?.status === "active" && currentId ? share.id : undefined,
      invitation: includeInvite && share?.status === "active" && currentId && share.invitation_cipher
        ? this.openInvitation(share.id, share.invitation_cipher) : undefined,
      currentBytes, historyBytes, totalVersionBytes: currentBytes + historyBytes,
      preview: includeInvite && current && page && firstState ? {
        name: current.manifest.name, page: page.name, state: firstState.name, device: deviceName, version: versionNumbers.get(current.id),
      } : undefined,
      feedback: state?.requests?.length ?? 0,
      requesters: new Set(state?.requests?.map(request => request.authorId)).size,
      awaiting: state?.requests?.filter(request => request.status === "awaiting_review").length ?? 0,
      participants: share?.status === "active" && state ? 1 + (state.members?.filter(member => !member.revoked).length ?? 0) : 0,
      sync: state?.localSync && { at: state.localSync.at, upToDate: state.localSync.cursor >= state.cursor },
      history: published.map(({ id, created, source, request }) => ({
        id, created, source, summary: publicationSummary({ source, request }), number: versionNumbers.get(id),
        current: id === currentId,
      })),
    };
  }

  async detail(sessionToken: string, id: string) {
    const { account } = await this.accounts.session(sessionToken);
    const project = await this.owner(id, account.id, this.db.pool, true);
    ensure(project.status !== "pending", "project_not_found", "项目尚未发布。", 404);
    return this.projectSummary(project, true);
  }

  async remove(sessionToken: string, id: string, discard: boolean, closeShare: (row: ShareRow, db: PoolClient) => Promise<void>) {
    const { account } = await this.accounts.session(sessionToken);
    return this.db.transaction(async db => {
      await db.query("SELECT id FROM ruyi_accounts WHERE id=$1 FOR UPDATE", [account.id]);
      const session = await this.accounts.session(sessionToken, db);
      this.accounts.requireRecent(session);
      const project = await this.owner(id, account.id, db);
      ensure(project.status === "ready", "project_not_found", "项目尚未发布。", 404);
      const related = await db.query<ShareRow>(`
        SELECT * FROM ruyi_shares WHERE project_id=$1 AND status IN ('active','closing') FOR UPDATE
      `, [id]);
      for (const row of related.rows) {
        if (row.status !== "active") continue;
        ensure(discard || (row.state?.localSync?.cursor ?? 0) >= (row.state?.cursor ?? 0),
          "unsynchronized_feedback", "请先同步反馈，或明确确认删除未同步记录。", 409);
        await closeShare(row, db);
        await db.query("UPDATE ruyi_shares SET status='closing' WHERE id=$1", [row.id]);
      }
      if (related.rowCount) await db.query("UPDATE ruyi_projects SET status='deleting' WHERE id=$1", [id]);
      else await db.query("DELETE FROM ruyi_projects WHERE id=$1", [id]);
      return { id, status: related.rowCount ? "deleting" : "deleted" };
    });
  }

  async afterCleanup(row: ShareRow, db: PoolClient) {
    if (!row.project_id) return;
    await db.query(`
      DELETE FROM ruyi_projects p WHERE id=$1 AND status IN ('pending','deleting')
      AND NOT EXISTS (SELECT 1 FROM ruyi_shares WHERE project_id=p.id AND status<>'deleted' AND id<>$2)
    `, [row.project_id, row.id]);
  }

  async rename(sessionToken: string, id: string, name: string) {
    const { account } = await this.accounts.session(sessionToken);
    return this.db.transaction(async db => {
      await db.query("SELECT id FROM ruyi_accounts WHERE id=$1 FOR UPDATE", [account.id]);
      await this.accounts.session(sessionToken, db);
      const result = await db.query("UPDATE ruyi_projects SET name=$1 WHERE account_id=$2 AND id=$3 AND status='ready'", [name, account.id, id]);
      ensure(result.rowCount, "project_not_found", "项目不存在。", 404);
      return { id, name };
    });
  }
}
