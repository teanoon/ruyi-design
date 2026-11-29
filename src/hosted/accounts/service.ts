import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { routedUrl } from "../../contracts/urls.js";
import { ensure } from "../../core/errors.js";
import { HostedDatabase } from "../database.js";
import { newToken, passwordDigest, passwordMatches, tokenDigest } from "./credentials.js";

type AccountRow = {
  id: string;
  email: string;
  display_name: string;
  password_digest: string;
  password_changed_at: Date | null;
  verified_at: Date | null;
  disabled_at: Date | null;
};

type SessionRow = AccountRow & {
  session_id: string;
  authenticated_at: Date;
  expires_at: Date;
};

type MailPurpose = "verify" | "reset";
type CredentialPurpose = "register" | "login" | MailPurpose | "reauthenticate";
type Reader = Pick<Pool | PoolClient, "query">;
export type AccountMailMessage = { recipient: string; purpose: MailPurpose; url: URL };
export type AccountMail = { send(message: AccountMailMessage): Promise<void> };
export type AccountSession = {
  account: { id: string; email: string; name: string; verified: boolean; passwordChangedAt: Date | null };
  id: string;
  authenticatedAt: Date;
  expiresAt: Date;
};

type SessionClient = { browser?: string; platform?: string; device: "desktop" | "mobile" | "unknown" };

function describeSessionClient(agent: string | undefined): SessionClient | null {
  if (!agent) return null;
  const browser = /Edg(?:e|A|iOS)?\//.test(agent) ? "Edge"
    : /OPR\//.test(agent) ? "Opera"
    : /Firefox\/|FxiOS\//.test(agent) ? "Firefox"
    : /(?:Chrome|CriOS|Chromium)\//.test(agent) ? "Chrome"
    : /Safari\//.test(agent) ? "Safari" : undefined;
  const platform = /iPhone/.test(agent) ? "iPhone" : /iPad/.test(agent) ? "iPad"
    : /Android/.test(agent) ? "Android" : /Windows/.test(agent) ? "Windows"
    : /Macintosh|Mac OS X/.test(agent) ? "macOS" : /Linux/.test(agent) ? "Linux" : undefined;
  const device = /iPhone|iPad|Android|Mobile/.test(agent) ? "mobile" : platform ? "desktop" : "unknown";
  return { browser, platform, device };
}

export const accountSessionLifetimeSeconds = 7 * 24 * 60 * 60;
const freshnessSeconds = 10 * 60;
const rateWindowSeconds = 15 * 60;
const limits: Record<CredentialPurpose, { email: number; address: number }> = {
  register: { email: 5, address: 30 },
  login: { email: 10, address: 60 },
  verify: { email: 5, address: 30 },
  reset: { email: 5, address: 30 },
  reauthenticate: { email: 10, address: 60 },
};
const emailAddress = (value: string) => value.trim().toLowerCase();
const publicAccount = (account: AccountRow) => ({
  id: account.id, email: account.email, name: account.display_name, verified: !!account.verified_at, passwordChangedAt: account.password_changed_at,
});

export class HostedAccounts {
  constructor(readonly db: HostedDatabase, private readonly options: {
    origin: URL; accountLinkBase?: URL;
    mail: AccountMail;
    onMailFailure?: () => void;
  }) {
    ensure(options.origin.protocol === "https:", "invalid_config", "Account sessions require an HTTPS workspace origin");
  }

  private async limit(kind: CredentialPurpose, email: string, address: string) {
    const limit = limits[kind];
    const buckets = [
      { hash: tokenDigest(`${kind}:email:${email}`), limit: limit.email },
      { hash: tokenDigest(`${kind}:address:${address}`), limit: limit.address },
    ].sort((a, b) => a.hash.localeCompare(b.hash));
    const result = await this.db.pool.query<{ bucket: string; attempts: number }>(`
      INSERT INTO ruyi_account_rate_limits(bucket, window_start, attempts)
      SELECT bucket, floor(extract(epoch FROM now()) / $2) * $2, 1
      FROM unnest($1::text[]) AS bucket ORDER BY bucket
      ON CONFLICT (bucket, window_start) DO UPDATE
        SET attempts = LEAST(ruyi_account_rate_limits.attempts + 1, 1000)
      RETURNING bucket, attempts
    `, [buckets.map(b => b.hash), rateWindowSeconds]);
    ensure(buckets.every(b => result.rows.find(r => r.bucket === b.hash)!.attempts <= b.limit),
      "account_rate_limited", "请求过于频繁，请稍后重试。", 429);
  }

  async prune() {
    await this.db.pool.query(`
      DELETE FROM ruyi_account_rate_limits
      WHERE window_start < extract(epoch FROM now()) - $1
    `, [rateWindowSeconds * 2]);
    await this.db.pool.query("DELETE FROM ruyi_account_mail_tokens WHERE expires_at < now()");
    await this.db.pool.query("DELETE FROM ruyi_account_sessions WHERE expires_at < now()");
    await this.db.pool.query("DELETE FROM ruyi_upload_grants WHERE expires_at < now()");
    await this.db.pool.query("DELETE FROM ruyi_operator_sessions WHERE expires_at < now()");
  }

  private async issueMail(db: PoolClient, account: AccountRow, purpose: MailPurpose) {
    const token = newToken();
    const lifetimeSeconds = purpose === "verify" ? 60 * 60 : 30 * 60;
    await db.query(`
      INSERT INTO ruyi_account_mail_tokens(token_digest, account_id, purpose, expires_at)
      VALUES($1, $2, $3, now() + $4 * interval '1 second')
    `, [tokenDigest(token), account.id, purpose, lifetimeSeconds]);

    const url = routedUrl((this.options.accountLinkBase ?? this.options.origin).href, purpose === "verify" ? "account/verify" : "account/reset");
    // Keep one-time secrets out of HTTP URLs and proxy access logs.
    url.hash = new URLSearchParams({ token }).toString();
    return { recipient: account.email, purpose, url };
  }

  private async send(message?: AccountMailMessage) {
    if (!message) return;
    try { await this.options.mail.send(message); }
    catch { this.options.onMailFailure?.(); }
  }

  async register(input: { email: string; name: string; password: string }, address: string) {
    const email = emailAddress(input.email);
    await this.limit("register", email, address);
    const digest = await passwordDigest(input.password);
    const message = await this.db.transaction(async db => {
      const result = await db.query<AccountRow>(`
        INSERT INTO ruyi_accounts(id, email, display_name, password_digest)
        VALUES($1, $2, $3, $4) ON CONFLICT (email) DO NOTHING RETURNING *
      `, [randomUUID(), email, input.name, digest]);
      ensure(result.rowCount, "email_registered", "此邮箱已注册。", 409);
      return this.issueMail(db, result.rows[0], "verify");
    });
    await this.send(message);
  }

  async requestMail(emailInput: string, purpose: MailPurpose, address: string) {
    const email = emailAddress(emailInput);
    await this.limit(purpose, email, address);
    const message = await this.db.transaction(async db => {
      const { rows: [account] } = await db.query<AccountRow>(`
        SELECT * FROM ruyi_accounts WHERE email=$1 AND disabled_at IS NULL FOR UPDATE
      `, [email]);
      if (!account || purpose === "verify" && account.verified_at) return;
      return this.issueMail(db, account, purpose);
    });
    // Keep the reset response independent of recipient and relay latency.
    void this.send(message);
  }

  async login(emailInput: string, password: string, address: string, userAgent?: string) {
    const email = emailAddress(emailInput);
    await this.limit("login", email, address);
    const { rows: [account] } = await this.db.pool.query<AccountRow>("SELECT * FROM ruyi_accounts WHERE email=$1", [email]);
    const matches = await passwordMatches(password, account?.password_digest);
    ensure(matches && account && !account.disabled_at, "bad_credentials", "邮箱或密码不正确。", 401);
    const token = newToken();
    const result = await this.db.transaction(async db => {
      const { rows: [current] } = await db.query<AccountRow>(`
        SELECT * FROM ruyi_accounts WHERE id=$1 AND disabled_at IS NULL AND password_digest=$2 FOR UPDATE
      `, [account.id, account.password_digest]);
      ensure(current, "bad_credentials", "邮箱或密码不正确。", 401);
      const { rows: [session] } = await db.query<{ id: string; authenticated_at: Date; expires_at: Date }>(`
        INSERT INTO ruyi_account_sessions(id, account_id, token_digest, expires_at, client)
        VALUES($1, $2, $3, now() + $4 * interval '1 second', $5)
        RETURNING id, authenticated_at, expires_at
      `, [randomUUID(), account.id, tokenDigest(token), accountSessionLifetimeSeconds, describeSessionClient(userAgent)]);
      return { account: publicAccount(current), id: session.id, authenticatedAt: session.authenticated_at, expiresAt: session.expires_at };
    });
    return { token, session: result };
  }

  async session(token: string, db: Reader = this.db.pool): Promise<AccountSession> {
    const { rows: [session] } = await db.query<SessionRow>(`
      SELECT a.*, s.id AS session_id, s.authenticated_at, s.expires_at
      FROM ruyi_account_sessions s JOIN ruyi_accounts a ON a.id=s.account_id
      WHERE s.token_digest=$1 AND s.expires_at>now() AND s.revoked_at IS NULL AND a.disabled_at IS NULL
    `, [tokenDigest(token)]);
    ensure(session, "account_session_invalid", "请重新登录。", 401);
    return { account: publicAccount(session), id: session.session_id, authenticatedAt: session.authenticated_at, expiresAt: session.expires_at };
  }

  async accountForSessionId(id: string) {
    const { rows: [account] } = await this.db.pool.query<AccountRow>(`
      SELECT a.* FROM ruyi_account_sessions s JOIN ruyi_accounts a ON a.id=s.account_id
      WHERE s.id=$1 AND s.expires_at>now() AND s.revoked_at IS NULL AND a.disabled_at IS NULL
    `, [id]);
    return account && publicAccount(account);
  }

  private async withAccount<T>(token: string, work: (db: PoolClient, account: AccountRow, session: AccountSession) => Promise<T>) {
    const identity = await this.session(token);
    return this.db.transaction(async db => {
      const { rows: [account] } = await db.query<AccountRow>("SELECT * FROM ruyi_accounts WHERE id=$1 FOR UPDATE", [identity.account.id]);
      return work(db, account, await this.session(token, db));
    });
  }

  async logout(token: string) {
    return this.withAccount(token, async (db, _account, session) => {
      await db.query("UPDATE ruyi_account_sessions SET revoked_at=now() WHERE id=$1", [session.id]);
    });
  }

  async sessions(token: string) {
    const session = await this.session(token);
    const result = await this.db.pool.query<{ id: string; created_at: Date; expires_at: Date; client: SessionClient | null }>(`
      SELECT id, created_at, expires_at, client FROM ruyi_account_sessions
      WHERE account_id=$1 AND expires_at>now() AND revoked_at IS NULL
      ORDER BY (id=$2) DESC, created_at DESC, id
    `, [session.account.id, session.id]);
    return result.rows.map(row => ({ id: row.id, createdAt: row.created_at, expiresAt: row.expires_at, current: row.id === session.id, client: row.client }));
  }

  async revokeSessions(token: string, id?: string) {
    return this.withAccount(token, async (db, account, session) => {
      await db.query(`
        UPDATE ruyi_account_sessions SET revoked_at=now()
        WHERE account_id=$1 AND id<>$2 AND revoked_at IS NULL AND ($3::uuid IS NULL OR id=$3)
      `, [account.id, session.id, id ?? null]);
    });
  }

  async updateName(token: string, name: string) {
    return this.withAccount(token, async (db, account) => {
      await db.query("UPDATE ruyi_accounts SET display_name=$1 WHERE id=$2", [name, account.id]);
      return publicAccount({ ...account, display_name: name });
    });
  }

  async consumeMail(token: string, purpose: "verify" | "reset", nextPassword?: string) {
    const digest = tokenDigest(token);
    const pending = await this.db.pool.query<{ account_id: string }>(`
      SELECT account_id FROM ruyi_account_mail_tokens
      WHERE token_digest=$1 AND purpose=$2 AND consumed_at IS NULL AND expires_at>now()
    `, [digest, purpose]);
    ensure(pending.rowCount, "invalid_mail_token", "此链接无效或已过期。", 400);
    const password = nextPassword === undefined ? undefined : await passwordDigest(nextPassword);
    await this.db.transaction(async db => {
      const accountId = pending.rows[0].account_id;
      const lock = await db.query("SELECT id FROM ruyi_accounts WHERE id=$1 AND disabled_at IS NULL FOR UPDATE", [accountId]);
      ensure(lock.rowCount, "invalid_mail_token", "此链接无效或已过期。", 400);
      const consumed = await db.query(`
        UPDATE ruyi_account_mail_tokens SET consumed_at=now()
        WHERE token_digest=$1 AND purpose=$2 AND consumed_at IS NULL AND expires_at>now()
      `, [digest, purpose]);
      ensure(consumed.rowCount, "invalid_mail_token", "此链接无效或已过期。", 400);
      await db.query(`
        UPDATE ruyi_account_mail_tokens SET consumed_at=now()
        WHERE account_id=$1 AND purpose=$2 AND consumed_at IS NULL
      `, [accountId, purpose]);
      if (purpose === "verify") {
        await db.query("UPDATE ruyi_accounts SET verified_at=COALESCE(verified_at, now()) WHERE id=$1", [accountId]);
      } else {
        ensure(password, "invalid_request", "请输入新密码。");
        await this.replacePassword(db, accountId, password);
      }
    });
  }

  private async replacePassword(db: PoolClient, accountId: string, digest: string, exceptSession?: string) {
    await db.query("UPDATE ruyi_accounts SET password_digest=$1, password_changed_at=now() WHERE id=$2", [digest, accountId]);
    await db.query(`
      UPDATE ruyi_account_sessions SET revoked_at=now()
      WHERE account_id=$1 AND revoked_at IS NULL AND ($2::uuid IS NULL OR id<>$2)
    `, [accountId, exceptSession ?? null]);
    await db.query("UPDATE ruyi_account_keys SET revoked_at=now() WHERE account_id=$1 AND revoked_at IS NULL", [accountId]);
    await db.query(`
      UPDATE ruyi_account_mail_tokens SET consumed_at=now()
      WHERE account_id=$1 AND purpose='reset' AND consumed_at IS NULL
    `, [accountId]);
  }

  async reauthenticate(token: string, password: string, address: string, newPassword?: string) {
    const identity = await this.session(token);
    await this.limit("reauthenticate", identity.account.email, address);
    const { rows: [before] } = await this.db.pool.query<AccountRow>("SELECT * FROM ruyi_accounts WHERE id=$1", [identity.account.id]);
    ensure(await passwordMatches(password, before?.password_digest), "bad_credentials", "当前密码不正确。", 401);
    const digest = newPassword === undefined ? undefined : await passwordDigest(newPassword);
    await this.withAccount(token, async (db, account, session) => {
      ensure(before.password_digest === account.password_digest, "bad_credentials", "当前密码已变更。", 401);
      if (digest) await this.replacePassword(db, account.id, digest, session.id);
      await db.query("UPDATE ruyi_account_sessions SET authenticated_at=now() WHERE id=$1", [session.id]);
    });
    return this.session(token);
  }

  private requireVerified(session: AccountSession) {
    ensure(session.account.verified, "email_unverified", "请先验证邮箱。", 403);
  }

  requireRecent(session: AccountSession) {
    ensure(Date.now() - session.authenticatedAt.getTime() < freshnessSeconds * 1000,
      "reauthentication_required", "请重新验证身份。", 403);
  }

  async createKey(token: string, name: string) {
    return this.withAccount(token, async (db, account, session) => {
      this.requireVerified(session);
      this.requireRecent(session);
      const key = `ruyi_${newToken()}`;
      const id = randomUUID(), prefix = key.slice(0, 14);
      await db.query(`
        INSERT INTO ruyi_account_keys(id, account_id, name, token_digest, prefix)
        VALUES($1, $2, $3, $4, $5)
      `, [id, account.id, name, tokenDigest(key), prefix]);
      return { id, name, prefix, key };
    });
  }

  async keys(token: string) {
    const { account } = await this.session(token);
    const result = await this.db.pool.query<{
      id: string; name: string; prefix: string; created_at: Date; last_used_at: Date | null; revoked_at: Date | null;
    }>(`
      SELECT id, name, prefix, created_at, last_used_at, revoked_at FROM ruyi_account_keys
      WHERE account_id=$1 ORDER BY created_at DESC
    `, [account.id]);
    return result.rows.map(row => ({
      id: row.id, name: row.name, prefix: row.prefix,
      createdAt: row.created_at, lastUsedAt: row.last_used_at, revokedAt: row.revoked_at,
    }));
  }

  async revokeKey(token: string, id: string) {
    return this.withAccount(token, async (db, account, session) => {
      this.requireRecent(session);
      const result = await db.query(`
        UPDATE ruyi_account_keys SET revoked_at=COALESCE(revoked_at, now()) WHERE account_id=$1 AND id=$2
      `, [account.id, id]);
      ensure(result.rowCount, "key_not_found", "Key 不存在。", 404);
    });
  }
}
