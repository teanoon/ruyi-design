import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { get, type IncomingMessage } from "node:http";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Pool } from "pg";
import { HostedDatabase } from "../../apps/hosted/src/hosted/database.js";
import { hostedHttp } from "../../apps/hosted/src/hosted/http.js";
import { HostedService } from "../../apps/hosted/src/hosted/service.js";
import { HostedAccounts, type AccountMail, type AccountMailMessage } from "../../apps/hosted/src/hosted/accounts/service.js";
import { accountMail } from "../../apps/hosted/src/hosted/accounts/mail.js";
import { HostedProjects } from "../../apps/hosted/src/hosted/accounts/projects.js";
import { assetHash, hostedDigest, validateHostedRevision } from "../../packages/shared/src/hosted/assets.js";
import type { DeletionLedger } from "../../apps/hosted/src/hosted/deletions.js";
import { HostedBilling, paidPeriodEnd } from "../../apps/hosted/src/hosted/billing/service.js";
import { HostedOperators } from "../../apps/hosted/src/hosted/billing/operators.js";
import { SandboxPaymentProvider, verifyPaymentEvent, type PaymentEvent } from "../../apps/hosted/src/hosted/billing/payment.js";
import { chromium, type Page } from "playwright";
import { passwordDigest, tokenDigest } from "../../apps/hosted/src/hosted/accounts/credentials.js";
import { ReviewSession } from "../../packages/mcp/src/core/sessions/index.js";
import { HostedConnection } from "../../packages/mcp/src/hosted/client.js";

vi.mock("../../packages/mcp/src/contracts/hosted-service-origin.js", () => ({ HOSTED_SERVICE_ORIGIN: "https://workspace.dev.test", HOSTED_ACCOUNT_PATH: "/membership" }));

const databaseUrl = process.env.RUYI_ACCOUNT_TEST_DATABASE_URL;
const origin = new URL("https://workspace-test.dev.test");
const password = "long fictional password";
const nextPassword = "changed fictional password";

it("captures local verification mail privately and rejects capture on release origins", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruyi-inbox-"));
  try {
    const local = new URL("https://review.dev.test");
    await expect(accountMail(new URL("https://workspace.example.test"), { capture: directory })).rejects.toMatchObject({ code: "invalid_config" });
    const adapter = await accountMail(local, { capture: directory });
    const message = { recipient: "verify@example.test", purpose: "verify" as const, url: new URL("/verify#token=fictional", local) };
    await adapter!.send(message);
    const [file] = await readdir(directory);
    const path = join(directory, file);
    expect(JSON.parse(await readFile(path, "utf8"))).toEqual({ ...message, url: message.url.href });
    if (process.platform !== "win32") expect((await stat(path)).mode & 0o777).toBe(0o600);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

describe.skipIf(!databaseUrl)("hosted accounts against isolated PostgreSQL", () => {
  const schema = "accounts_test_" + randomUUID().replaceAll("-", "");
  let admin: Pool, first: Pool, second: Pool;
  let api: ReturnType<typeof hostedHttp>, other: ReturnType<typeof hostedHttp>, prefixed: ReturnType<typeof hostedHttp>;
  let restricted: ReturnType<typeof hostedHttp>;
  const checkoutAccountId = randomUUID();
  const mail: AccountMailMessage[] = [];
  let service: HostedService, billing: HostedBilling, operators: HostedOperators;
  const renewalCalls: string[] = [], refundCalls: string[] = [];
  const failingDeletions = new Set<string>();
  const callbackKey = "test-callback-key-".repeat(4);
  let insertedShare: string;
  let inbox: string;

  it("replaces verification codes and counts concurrent attempts across instances", async () => {
    const codes: string[] = [];
    const options = {
      origin, verificationCodeKey: "verification-code-test-key".repeat(2), queueMail: true,
      mail: { send: async (message: Parameters<AccountMail["send"]>[0]) => {
        if ("code" in message) codes.push(message.code);
      } },
    };
    const accounts = new HostedAccounts(new HostedDatabase(first), options);
    const peer = new HostedAccounts(new HostedDatabase(second), options);
    const email = "verification-code@example.test";
    const address = "192.0.2.15";
    await accounts.register({ email, name: "Verification code", password }, address);
    expect(codes).toHaveLength(0);
    await Promise.all([accounts.deliverQueuedMail(), peer.deliverQueuedMail()]);
    expect(codes[0]).toMatch(/^\d{6}$/);
    await peer.requestMail(email, "verify", address);
    await accounts.deliverQueuedMail();
    expect(codes[1]).not.toBe(codes[0]);
    const wrong = await Promise.allSettled(Array.from({ length: 5 }, () => peer.verifyCode(email, codes[0], address)));
    expect(wrong.every(result => result.status === "rejected")).toBe(true);
    await expect(accounts.verifyCode(email, codes[1], address)).rejects.toMatchObject({ code: "invalid_mail_code" });
    await peer.requestMail(email, "verify", address);
    await peer.deliverQueuedMail();
    await first.query(`UPDATE ruyi_account_verification_codes SET expires_at=now()-interval '1 second'
      WHERE account_id=(SELECT id FROM ruyi_accounts WHERE email=$1)`, [email]);
    await expect(accounts.verifyCode(email, codes[2], address)).rejects.toMatchObject({ code: "invalid_mail_code" });
    await peer.requestMail(email, "verify", address);
    await accounts.deliverQueuedMail();
    const attempts = await Promise.allSettled([peer.verifyCode(email, codes[3], address), accounts.verifyCode(email, codes[3], address)]);
    expect(attempts.filter(result => result.status === "fulfilled")).toHaveLength(1);
    const { session } = await accounts.login(email, password, address);
    expect(session.account.verified).toBe(true);

    const verificationPortal = hostedHttp(service, {
      workspaceOrigin: origin.href, previewDomain: "preview.example.test", signingKey: "code-portal-key-".repeat(4), accounts,
    });
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 390, height: 900 } });
      await openPortal(page, verificationPortal);
      await page.goto(`${origin.origin}/account/register`);
      const browserEmail = "verification-browser@example.test";
      await page.getByLabel("怎么称呼你", { exact: true }).fill("Code browser fixture");
      await page.getByLabel("邮箱", { exact: true }).fill(browserEmail);
      await page.getByLabel("密码", { exact: true }).fill(password);
      await page.getByRole("button", { name: "创建账号" }).click();
      await page.getByRole("heading", { name: "输入邮箱验证码" }).waitFor();
      expect(await page.getByLabel("邮箱", { exact: true }).inputValue()).toBe(browserEmail);
      await peer.deliverQueuedMail();
      await page.getByLabel("验证码", { exact: true }).fill(codes.at(-1)!);
      await page.getByRole("button", { name: "验证邮箱", exact: true }).click();
      await page.getByRole("heading", { name: "邮箱验证完成" }).waitFor();
    } finally {
      await browser.close();
      await verificationPortal.close();
    }
  });

  beforeAll(async () => {
    inbox = await mkdtemp(join(tmpdir(), "ruyi-account-mail-"));
    const mailbox = await accountMail(origin, { capture: inbox });
    admin = new Pool({ connectionString: databaseUrl });
    await admin.query(`CREATE SCHEMA ${schema}`);
    const options = { connectionString: databaseUrl, options: `-c search_path=${schema}` };
    first = new Pool(options);
    second = new Pool(options);
    await first.query(`
      CREATE TABLE ruyi_hosted_schema (id integer PRIMARY KEY CHECK(id=1), version integer NOT NULL);
      INSERT INTO ruyi_hosted_schema VALUES (1,1);
      CREATE TABLE ruyi_shares (
        id uuid PRIMARY KEY, status text NOT NULL, creation_key text NOT NULL UNIQUE,
        creation_hash text NOT NULL, state jsonb, created timestamptz NOT NULL DEFAULT now(), closed timestamptz
      );
      CREATE TABLE ruyi_events (
        share_id uuid REFERENCES ruyi_shares(id), sequence bigint, type text, created timestamptz DEFAULT now(),
        PRIMARY KEY (share_id, sequence)
      );
      CREATE TABLE ruyi_deletions (share_id uuid PRIMARY KEY, closed timestamptz DEFAULT now(), completed timestamptz);
    `);
    insertedShare = randomUUID();
    await first.query("INSERT INTO ruyi_shares(id,status,creation_key,creation_hash,state) VALUES($1,'active','prior','digest',$2)",
      [insertedShare, { revisions: [], cursor: 2, batches: [], discussions: [], requests: [], messages: [], members: [], audit: [], operations: {} }]);
    const d1 = new HostedDatabase(first), d2 = new HostedDatabase(second);
    await Promise.all([d1.migrate(), d2.migrate()]);
    const stored = new Map<string, Uint8Array>();
    const assets = {
      async put(key: string, bytes: Uint8Array) { stored.set(key, bytes); },
      async get(key: string) {
        const bytes = stored.get(key);
        if (!bytes) throw new Error("Asset is missing");
        return bytes;
      },
      async deletePrefix(prefix: string) {
        if (failingDeletions.has(prefix)) throw new Error("Simulated object storage cleanup failure");
        for (const key of stored.keys()) if (key.startsWith(prefix)) stored.delete(key);
      },
    };
    const tombstones = new Map<string, { shareId: string; creationKey: string }>();
    const ledger = {
      async has(id: string) { return tombstones.has(id); },
      async creationClosed(key: string) { return [...tombstones.values()].some(item => item.creationKey === key); },
      async record(item: { shareId: string; creationKey: string }) { tombstones.set(item.shareId, item); },
      async records() { return [...tombstones.values()]; },
      async archivedRequests() { return []; },
    } as unknown as DeletionLedger;
    const start = (db: HostedDatabase, base = origin, allowedAccount?: string) => {
      const sections = base !== origin;
      const accounts = new HostedAccounts(db, { origin: base, accountLinkBase: sections ? new URL(base.origin) : undefined,
        mail: { send: async message => { if ("url" in message) mail.push(message); await mailbox!.send(message); } } });
      const payment = new HostedBilling(db, base === origin ? {
        checkout: async charge => ({ checkoutUrl: "https://payment.example.test/" + charge.orderId }),
        renew: async charge => { renewalCalls.push(charge.orderId); },
        refund: async refund => { refundCalls.push(refund.refundId); },
        verify: (body, signature) => verifyPaymentEvent(body, signature, callbackKey),
      } : new SandboxPaymentProvider(base), allowedAccount);
      const staff = new HostedOperators(db);
      billing ??= payment;
      operators ??= staff;
      const hosted = new HostedService(db, assets, ledger, 2, 60000,
        new HostedProjects(accounts, { projects: 2, bytes: 8192 }, "test-invitation-key", payment.limits.bind(payment)));
      service ??= hosted;
      return hostedHttp(hosted, { workspaceOrigin: base.href, siteRoutes: sections ? "sections" : "prefixed", previewDomain: "preview.example.test", previewPrefix: "case-", signingKey: "test-key-".repeat(6),
        cleanupEnabled: false, accounts, billing: payment, operators: staff });
    };
    api = start(d1);
    other = start(d2);
    prefixed = start(d1, new URL("https://workspace.dev.test/membership"));
    restricted = start(d1, origin, checkoutAccountId);
  });

  afterAll(async () => {
    await Promise.all([api?.close(), other?.close(), prefixed?.close(), restricted?.close()]);
    await Promise.all([first?.end(), second?.end()]);
    if (admin) {
      await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await admin.end();
    }
    if (inbox) await rm(inbox, { recursive: true, force: true });
  });

  function call(method: "GET" | "PATCH" | "POST" | "DELETE" | "PUT", route: string, payload?: object,
    auth?: { cookie: string; csrf: string }, app = api, source = origin.origin) {
    return app.inject({
      method, url: "/api/account" + route, payload, headers: {
        host: origin.host, origin: source, ...(auth && { cookie: auth.cookie, "x-ruyi-csrf": auth.csrf }),
      },
    });
  }

  async function login(email: string, value = password, app = api) {
    const response = await call("POST", "/login", { email, password: value }, undefined, app);
    expect(response.statusCode).toBe(200);
    const headers = String(response.headers["set-cookie"]);
    expect(headers).toMatch(/; Path=\/; Max-Age=\d+; Secure; HttpOnly; SameSite=Lax$/);
    expect(headers).not.toMatch(/domain=/i);
    return { cookie: headers.split(";")[0], csrf: response.json().csrf as string };
  }

  function latestToken(email: string, purpose: string) {
    const entry = mail.findLast(message => message.recipient === email && message.purpose === purpose)!;
    expect(entry.url.origin).toBe(origin.origin);
    expect(entry.url.search).toBe("");
    return new URLSearchParams(entry.url.hash.slice(1)).get("token")!;
  }

  it("migrates a prior schema concurrently without mutating hosted shares", async () => {
    const db = new HostedDatabase(second);
    await db.migrate();
    expect((await db.read(insertedShare)).state).toMatchObject({ revisions: [], cursor: 2, batches: [], discussions: [], requests: [], messages: [], members: [], audit: [], operations: {} });
    expect((await second.query("SELECT version FROM ruyi_hosted_schema")).rows).toEqual([{ version: 1 }]);
    expect((await second.query("SELECT version FROM ruyi_hosted_extensions")).rows).toEqual([{ version: 8 }]);
  });

  it("normalizes email, persists only credential digests, and verifies once", async () => {
    const input = { email: " EXAMPLE@EXAMPLE.TEST ", name: "Example", password };
    expect((await call("POST", "/register", input)).statusCode).toBe(202);
    expect((await call("POST", "/register", { ...input, email: "example@example.test" })).statusCode).toBe(409);
    expect((await call("POST", "/login", { email: input.email, password: "wrong password" })).statusCode).toBe(401);
    const auth = await login(input.email, password, other);
    expect((await call("POST", "/keys", { name: "Workbench" }, auth)).statusCode).toBe(403);
    const expired = latestToken("example@example.test", "verify");
    await first.query("UPDATE ruyi_account_mail_tokens SET expires_at=now() WHERE token_digest=$1", [tokenDigest(expired)]);
    expect((await call("POST", "/verify", { token: expired })).statusCode).toBe(400);
    expect((await call("POST", "/verification-email", { email: input.email })).statusCode).toBe(202);
    const token = latestToken("example@example.test", "verify");
    const responses = await Promise.all([call("POST", "/verify", { token }), call("POST", "/verify", { token }, undefined, other)]);
    expect(responses.map(r => r.statusCode).sort()).toEqual([204, 400]);
    const record = await second.query("SELECT email,password_digest FROM ruyi_accounts WHERE email=$1", ["example@example.test"]);
    expect(record.rowCount).toBe(1);
    expect(record.rows[0].password_digest).toMatch(/^scrypt-v1:/);
    expect(record.rows[0].password_digest).not.toContain(password);
    expect((await call("GET", "/session", undefined, auth)).json().account.verified).toBe(true);
    const saved = await first.query("SELECT token_digest FROM ruyi_account_mail_tokens WHERE token_digest=$1", [tokenDigest(token)]);
    expect(saved.rows[0].token_digest).not.toBe(token);
  });

  it("shares sign-in limits across instances", async () => {
    const payload = { email: "unregistered@example.test", password: "wrong password" };
    const attempts = await Promise.all(Array.from({ length: 11 }, (_, index) =>
      call("POST", "/login", payload, undefined, index % 2 ? api : other)));
    expect(attempts.filter(r => r.statusCode === 401)).toHaveLength(10);
    expect(attempts.filter(r => r.statusCode === 429)).toHaveLength(1);
  });

  it("rejects unrelated origins and CSRF, revokes other sessions and expires sessions", async () => {
    const here = await login("example@example.test");
    const there = await login("example@example.test", password, other);
    expect((await call("PATCH", "/profile", { name: "Updated" }, here, api, "https://share.preview.example.test")).statusCode).toBe(403);
    expect((await call("PATCH", "/profile", { name: "Updated" }, { ...here, csrf: "" })).statusCode).toBe(403);
    const preview = await api.inject({ method: "GET", url: "/api/account/session",
      headers: { host: "share.preview.example.test", cookie: here.cookie } });
    expect(preview.statusCode).toBe(403);
    expect((await call("DELETE", "/sessions", undefined, here)).statusCode).toBe(204);
    expect((await call("GET", "/session", undefined, there, other)).statusCode).toBe(401);
    expect((await call("PATCH", "/profile", { name: "Updated" }, here)).json().name).toBe("Updated");
    await first.query("UPDATE ruyi_account_sessions SET expires_at=now() WHERE token_digest=$1",
      [tokenDigest(here.cookie.slice(here.cookie.indexOf("=") + 1))]);
    expect((await call("GET", "/session", undefined, here, other)).statusCode).toBe(401);
  });

  it("requires recent identity for keys, resets sessions and keys, and preserves review", async () => {
    const auth = await login("example@example.test");
    await first.query("UPDATE ruyi_account_sessions SET authenticated_at=now()-interval '1 hour'");
    expect((await call("POST", "/keys", { name: "Workbench" }, auth)).json().error.code).toBe("reauthentication_required");
    expect((await call("POST", "/reauthenticate", { password: "wrong" }, auth)).statusCode).toBe(401);
    expect((await call("POST", "/reauthenticate", { password }, auth)).statusCode).toBe(200);
    const created = await call("POST", "/keys", { name: "Workbench" }, auth);
    expect(created.statusCode).toBe(201);
    const { id, key } = created.json();
    expect(key).toMatch(/^ruyi_/);
    expect((await call("GET", "/keys", undefined, auth)).body).not.toContain(key);
    const before = await first.query("SELECT token_digest FROM ruyi_account_keys WHERE id=$1", [id]);
    expect(before.rows[0].token_digest).toBe(tokenDigest(key));
    const known = await call("POST", "/password-reset-email", { email: "example@example.test" });
    const unknown = await call("POST", "/password-reset-email", { email: "absent@example.test" });
    expect([known.statusCode, known.body]).toEqual([unknown.statusCode, unknown.body]);
    expect(mail.some(message => message.recipient === "absent@example.test")).toBe(false);
    const expired = latestToken("example@example.test", "reset");
    await first.query("UPDATE ruyi_account_mail_tokens SET expires_at=now() WHERE token_digest=$1", [tokenDigest(expired)]);
    expect((await call("POST", "/reset", { token: expired, password: nextPassword })).statusCode).toBe(400);
    expect((await call("POST", "/password-reset-email", { email: "example@example.test" })).statusCode).toBe(202);
    const token = latestToken("example@example.test", "reset");
    expect((await call("POST", "/reset", { token, password: nextPassword })).statusCode).toBe(204);
    expect((await call("POST", "/reset", { token, password: nextPassword })).statusCode).toBe(400);
    expect((await call("GET", "/session", undefined, auth, other)).statusCode).toBe(401);
    expect((await first.query("SELECT revoked_at FROM ruyi_account_keys WHERE id=$1", [id])).rows[0].revoked_at).toBeInstanceOf(Date);
    expect((await new HostedDatabase(first).read(insertedShare)).status).toBe("active");
    const relogin = await login("example@example.test", nextPassword);
    expect((await call("PUT", "/password", { currentPassword: "wrong", password }, relogin)).statusCode).toBe(401);
    const updated = await call("PUT", "/password", { currentPassword: nextPassword, password }, relogin);
    expect(updated.statusCode).toBe(200);
    expect(updated.json().account.passwordChangedAt).toBeTruthy();
    expect((await call("GET", "/session", undefined, relogin, other)).json().account.passwordChangedAt)
      .toBe(updated.json().account.passwordChangedAt);
    expect((await call("DELETE", "/session", undefined, relogin)).statusCode).toBe(204);
    expect((await call("GET", "/session", undefined, relogin, other)).statusCode).toBe(401);
  });

  it("publishes account-owned projects, isolates two accounts, and reuses an authenticated participant", async () => {
    async function verified(address: string) {
      expect((await call("POST", "/register", { email: address, name: "同名", password })).statusCode).toBe(202);
      expect((await call("POST", "/verify", { token: latestToken(address, "verify") })).statusCode).toBe(204);
      const auth = await login(address);
      const key = (await call("POST", "/keys", { name: "Workbench" }, auth)).json();
      return { ...auth, key: key.key as string, keyId: key.id as string };
    }
    const owner = await verified("project-owner@example.test"), reviewer = await verified("reviewer@example.test");
    const request = (method: "GET" | "POST" | "PUT", route: string, payload?: object | Buffer,
      options: { key?: string; web?: { cookie: string; csrf: string }; type?: string } = {}) => api.inject({
        method, url: route, payload,
        headers: { host: origin.host, origin: origin.origin, ...(options.key && { authorization: `Bearer ${options.key}` }),
          ...(options.web && { cookie: options.web.cookie, "x-ruyi-csrf": options.web.csrf }),
          ...(options.type && { "content-type": options.type }) },
      });
    const create = (name = "Same project") => ({
      protocolVersion: 1, operationId: randomUUID(), name, bindingId: randomUUID(), invitationCredential: randomBytes(32).toString("hex"),
    });
    const firstProject = create();
    expect((await request("POST", "/api/shares", firstProject)).statusCode).toBe(401);
    const firstResponse = await request("POST", "/api/shares", firstProject, { key: owner.key });
    expect(firstResponse.statusCode).toBe(200);
    const first = firstResponse.json();
    const share = (suffix: string) => `/api/shares/${first.shareId}${suffix}`;
    expect((await request("POST", "/api/shares", firstProject, { key: owner.key })).json()).toEqual(first);
    expect((await call("GET", "/projects", undefined, owner)).json()).toMatchObject({ projects: [], usage: { projects: 1 } });
    expect((await request("GET", share("/snapshot"), undefined, { key: reviewer.key })).statusCode).toBe(404);

    const command = (action: string, fields: object, key = owner.key) =>
      request("POST", share("/commands"), { protocolVersion: 1, shareId: first.shareId, operationId: randomUUID(), action, ...fields }, { key });
    const manifest = {
      schemaVersion: 1, id: "demo", name: "Demo", devices: [{ id: "desktop", name: "Desktop", width: 1280, height: 800 }],
      pages: [{ id: "home", name: "Home", states: [{ id: "default", name: "Default", entries: { desktop: { path: "index.html" } } }] }],
    };
    const bytes = { "manifest.json": Buffer.from(JSON.stringify(manifest)), "index.html": Buffer.from("<button>Review</button>") };
    const revision = validateHostedRevision({ id: randomUUID(), manifest,
      files: Object.entries(bytes).map(([path, content]) => ({ path, size: content.length, sha256: assetHash(content) })) });
    expect((await command("candidate", { revision })).statusCode).toBe(200);
    expect((await call("GET", "/projects", undefined, owner)).json().usage.reservedBytes).toBeGreaterThan(0);
    const issued = await request("POST", share(`/uploads/${revision.id}/credential`), {}, { key: owner.key });
    expect(issued.statusCode).toBe(200);
    const uploadToken = issued.json().token;
    for (const file of revision.files) {
      const upload = await request("PUT", share(`/assets/${revision.id}/${file.sha256}`), bytes[file.path as keyof typeof bytes],
        { type: "application/octet-stream", key: uploadToken });
      expect(upload.statusCode).toBe(200);
    }
    expect((await call("GET", "/projects", undefined, owner)).json().usage.reservedBytes).toBe(0);
    const published = await command("publish", { revisionId: revision.id, source: "initial", validationDigest: hostedDigest(revision) });
    expect(published.statusCode, published.body).toBe(200);
    const context = await request("GET", `/api/sessions/${first.shareId}/context`, undefined, { web: owner });
    expect(context.statusCode).toBe(200);
    const preview = new URL(context.json().previewBase);
    expect(preview.hostname).toBe(`case-${first.shareId}.preview.example.test`);
    const resource = `/r/${revision.id}/index.html${preview.search}`;
    const rendered = await api.inject({ method: "GET", url: resource, headers: { host: preview.host } });
    expect(rendered.statusCode).toBe(200);
    expect(rendered.body).toContain("<button>Review</button>");
    expect((await api.inject({ method: "GET", url: "/api/account/session", headers: { host: preview.host } })).statusCode).toBe(403);
    const detail = (await call("GET", `/projects/${first.projectId}`, undefined, owner)).json();
    expect(detail).toMatchObject({ currentBytes: bytes["manifest.json"].length + bytes["index.html"].length, historyBytes: 0, status: "active", invitation: firstProject.invitationCredential });
    expect(detail).toMatchObject({ participants: 1, feedback: 0, awaiting: 0, requesters: 0,
      preview: { version: 1 }, history: [{ id: revision.id, summary: "初次发布", number: 1, current: true }] });
    expect((await call("GET", `/projects/${first.projectId}`, undefined, reviewer)).statusCode).toBe(404);
    expect((await call("PATCH", `/projects/${first.projectId}`, { name: "Renamed" }, owner)).json().name).toBe("Renamed");

    const auth = { cookie: reviewer.cookie, csrf: reviewer.csrf };
    const guest = await service.join(first.shareId, firstProject.invitationCredential,
      { protocolVersion: 1, name: "同名", credential: randomBytes(32).toString("hex") });
    const joined = (await request("GET", share("/snapshot"), undefined, { key: firstProject.invitationCredential, web: auth })).json();
    expect(joined.actor.id).not.toBe(guest.id);
    expect((await call("GET", `/projects/${first.projectId}`, undefined, owner)).json().participants).toBe(3);
    expect(joined.state.members.every((member: object) => !("accountId" in member) && !("credentialHash" in member))).toBe(true);
    const anotherSession = await login("reviewer@example.test", password, other);
    const visited = await request("GET", share("/snapshot"), undefined, { web: anotherSession });
    expect(visited.json().actor.id).toBe(joined.actor.id);
    const target = { kind: "page", objectId: "home", stateId: "default", deviceId: "desktop", revisionId: revision.id, context: {} };
    const participantComment = await request("POST", share("/commands"), {
      protocolVersion: 1, shareId: first.shareId, operationId: randomUUID(), action: "request", target, text: "Account feedback",
    }, { web: auth });
    expect(participantComment.statusCode, participantComment.body).toBe(200);
    expect(participantComment.json().authorId).toBe(joined.actor.id);
    const accountContextRoute = `/api/sessions/${first.shareId}/context`;
    const accountContext = (await request("GET", accountContextRoute, undefined, { web: anotherSession })).json();
    expect(accountContext.hosted.actor.id).toBe(accountContext.comments[0].authorId);
    const accountPreview = new URL(accountContext.previewBase);
    const accountResource = `/r/${revision.id}/index.html${accountPreview.search}`;
    expect((await api.inject({ method: "GET", url: accountResource, headers: { host: accountPreview.host } })).statusCode).toBe(200);
    expect((await call("DELETE", "/session", undefined, anotherSession, other)).statusCode).toBe(204);
    expect((await request("GET", accountContextRoute, undefined, { web: anotherSession })).statusCode).toBe(401);
    expect((await api.inject({ method: "GET", url: accountResource, headers: { host: accountPreview.host } })).statusCode).toBe(401);
    const expiredSession = await login("reviewer@example.test", password, other);
    await second.query("UPDATE ruyi_account_sessions SET expires_at=now() WHERE token_digest=$1",
      [tokenDigest(expiredSession.cookie.slice(expiredSession.cookie.indexOf("=") + 1))]);
    expect((await request("GET", share("/snapshot"), undefined, { web: expiredSession })).statusCode).toBe(401);
    expect((await request("GET", share("/snapshot"), undefined, { key: firstProject.invitationCredential, web: expiredSession })).json().actor.id)
      .toBe("visitor");
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      await openPortal(page);
      // Rendering is checked here. The gateway end-to-end suite exercises the live stream.
      await page.route("**/api/sessions/*/events*", route => route.abort());
      await openPortal(page, api, new URL(accountPreview.origin));
      await page.context().addCookies([{ name: auth.cookie.split("=")[0], value: auth.cookie.split("=")[1], url: origin.href }]);
      await page.goto(`${origin.origin}/?session=${first.shareId}&hosted=1#token=${firstProject.invitationCredential}`);
      const entry = page.locator("[data-comment-id]").filter({ hasText: "Account feedback" }).first();
      if (await page.locator("#feedback-open").isVisible()) await page.locator("#feedback-open").click();
      await entry.waitFor();
      expect(await entry.locator(".person-name").first().textContent()).toBe("你");
    } finally { await browser.close(); }
    expect((await command("accept", { requestId: randomUUID(), resultId: randomUUID() })).statusCode).toBe(403);
    expect((await command("revoke", { participantId: joined.actor.id })).statusCode).toBe(200);
    expect((await request("GET", share("/snapshot"), undefined, { key: firstProject.invitationCredential, web: auth })).statusCode).toBe(401);
    const memberState = (await request("GET", share("/snapshot"), undefined, { key: owner.key })).json().state;
    expect(memberState.requests.find((entry: { id: string }) => entry.id === participantComment.json().id).authorId).toBe(joined.actor.id);
    expect(memberState.members).toEqual(expect.arrayContaining([expect.objectContaining({ id: guest.id, revoked: false })]));

    const others = await Promise.all([request("POST", "/api/shares", create(), { key: owner.key }), request("POST", "/api/shares", create(), { key: owner.key })]);
    expect(others.map(response => response.statusCode).sort()).toEqual([200, 409]);
    const independent = others.find(response => response.statusCode === 200)!.json();
    expect((await request("GET", `/api/shares/${independent.shareId}/snapshot`, undefined, { key: owner.key })).statusCode).toBe(200);
    expect((await request("GET", share("/snapshot"), undefined, { key: owner.key })).statusCode).toBe(200);
    for (const privateRoute of ["/api/account/session", "/api/account/keys", "/api/account/projects", "/api/operations/session"]) {
      expect((await request("GET", privateRoute, undefined, { key: owner.key })).statusCode).toBe(401);
    }
    const next = { ...revision, id: randomUUID() };
    expect((await command("candidate", { revision: next, expectedBaseRevision: revision.id })).statusCode).toBe(200);
    const nextGrant = (await request("POST", share(`/uploads/${next.id}/credential`), {}, { key: owner.key })).json().token;
    const uploadSession = await login("project-owner@example.test", password, other);
    const browserGrant = (await request("POST", share(`/uploads/${next.id}/credential`), {}, { web: uploadSession })).json().token;
    const file = next.files[0];
    const uploadPart = (key: string) => request("PUT", share(`/assets/${next.id}/${file.sha256}`), bytes[file.path as keyof typeof bytes],
      { type: "application/octet-stream", key });
    expect((await uploadPart(nextGrant)).statusCode).toBe(200);
    const replacement = (await call("POST", "/keys", { name: "Replacement" }, owner)).json().key;
    const listenAddress = await other.listen({ host: "127.0.0.1", port: 0 });
    const streaming = await new Promise<IncomingMessage>((resolve, reject) => get(new URL(share("/events"), listenAddress), {
      headers: { host: origin.host, authorization: `Bearer ${owner.key}` },
      signal: AbortSignal.timeout(3500),
    }, resolve).once("error", reject));
    expect(streaming.statusCode).toBe(200);
    const reader = streaming[Symbol.asyncIterator]();
    try {
      expect((await reader.next()).done).toBe(false);
      expect((await call("DELETE", `/keys/${owner.keyId}`, undefined, owner)).statusCode).toBe(204);
      for (;;) if ((await reader.next()).done) break;
    } finally { streaming.destroy(); }
    expect((await request("GET", share("/snapshot"), undefined, { key: owner.key })).statusCode).toBe(401);
    expect((await uploadPart(nextGrant)).json().error.code).toBe("upload_grant_invalid");
    expect((await command("publish", { revisionId: next.id, expectedBaseRevision: revision.id, source: "conversation",
      request: "Review test candidate", validationDigest: hostedDigest(next) })).statusCode).toBe(401);
    expect((await uploadPart(browserGrant)).statusCode).toBe(200);
    expect((await call("DELETE", "/session", undefined, uploadSession, other)).statusCode).toBe(204);
    expect((await uploadPart(browserGrant)).json().error.code).toBe("upload_grant_invalid");
    expect((await request("GET", share("/snapshot"), undefined, { key: replacement })).json().state.activeRevision).toBe(revision.id);
    const staleUpload = await request("PUT", share(`/assets/${revision.id}/${revision.files[0].sha256}`),
      bytes[revision.files[0].path as keyof typeof bytes], { key: uploadToken, type: "application/octet-stream" });
    expect(staleUpload.statusCode).toBe(401);
    expect((await request("GET", share("/snapshot"), undefined, { key: firstProject.invitationCredential })).statusCode).toBe(200);
    expect((await command("end", { synchronizedCursor: 0, discardUnsynchronized: true }, replacement)).statusCode).toBe(200);
    await service.cleanup();
    expect((await call("GET", `/projects/${first.projectId}`, undefined, owner)).json()).toMatchObject({ status: "ended", name: "Renamed" });
    expect((await request("GET", share("/snapshot"), undefined, { key: firstProject.invitationCredential })).statusCode).toBe(410);
    const consoleBrowser = await chromium.launch();
    try {
      for (const width of [1280, 390]) {
        const page = await consoleBrowser.newPage({ viewport: { width, height: 900 } });
        await openPortal(page);
        const projectUrl = origin.origin + "/console/projects/" + first.projectId;
        const useSession = async (cookie: string) => {
          const [name, value] = cookie.split("=");
          await page.context().addCookies([{ name, value, url: origin.href }]);
        };
        await useSession(owner.cookie);
        await page.goto(projectUrl);
        await page.getByRole("heading", { name: "Renamed", exact: true }).waitFor();
        await page.getByText("原链接已失效", { exact: true }).waitFor();
        expect(await page.getByRole("button", { name: "结束分享", exact: true }).count()).toBe(0);
        expect(await page.locator('[data-review-id="portal-project-usage"] dt').allTextContents())
          .toEqual(["当前版本", "历史版本", "合计"]);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
        await page.getByRole("button", { name: "删除项目", exact: true }).click();
        const notice = page.getByRole("dialog").getByText("本地已同步的记录会保留", { exact: true });
        await notice.waitFor();
        expect(await notice.evaluate(node => node.getBoundingClientRect().width > 0)).toBe(true);
        await useSession(reviewer.cookie);
        await page.goto(projectUrl);
        await page.getByRole("heading", { name: "无法打开页面" }).waitFor();
        expect(await page.getByText("Renamed", { exact: true }).count()).toBe(0);
        await page.close();
      }
    } finally { await consoleBrowser.close(); }
    const newShare = await request("POST", "/api/shares", { ...create(), bindingId: firstProject.bindingId }, { key: replacement });
    expect(newShare.statusCode, newShare.body).toBe(200);
    expect(newShare.json()).toMatchObject({ projectId: first.projectId, accountId: first.accountId });
    expect(newShare.json().shareId).not.toEqual(first.shareId);
    const fresh = (await request("GET", `/api/shares/${newShare.json().shareId}/snapshot`, undefined, { key: replacement })).json();
    expect(fresh.state).toMatchObject({ members: [], requests: [], revisions: [] });
    expect((await call("DELETE", `/projects/${first.projectId}`, { confirm: true, discardUnsynchronized: true }, owner)).json().status).toBe("deleting");
    await service.cleanup();
    expect((await call("GET", `/projects/${first.projectId}`, undefined, owner)).statusCode).toBe(404);
    expect((await service.db.read(independent.shareId)).status).toBe("active");
  });


  it("accounts for versions, partial uploads and closing shares while serializing quota across two keys", async () => {
    const email = "quota-owner@example.test";
    expect((await call("POST", "/register", { email, name: "Quota fixture", password })).statusCode).toBe(202);
    expect((await call("POST", "/verify", { token: latestToken(email, "verify") })).statusCode).toBe(204);
    const auth = await login(email);
    const makeKey = async (name: string) => (await call("POST", "/keys", { name }, auth)).json().key as string;
    const project = async (key: string, transport = api) => {
      const headers = { host: origin.host, authorization: `Bearer ${key}` };
      const response = await transport.inject({ method: "POST", url: "/api/shares", headers,
        payload: { protocolVersion: 1, operationId: randomUUID(), name: "Quota project", bindingId: randomUUID(), invitationCredential: randomBytes(32).toString("hex") } });
      expect(response.statusCode, response.body).toBe(200);
      const { projectId, shareId } = response.json();
      const base = `/api/shares/${shareId}`;
      return { projectId, shareId, key,
        command: (action: string, fields: object, operationId = randomUUID()) => transport.inject({ method: "POST", url: base + "/commands", headers,
          payload: { protocolVersion: 1, shareId, operationId, action, ...fields } }),
        grant: (id: string) => transport.inject({ method: "POST", url: base + `/uploads/${id}/credential`, headers, payload: {} }),
        upload: (id: string, bytes: Buffer, grant: string) => transport.inject({ method: "PUT", url: base + `/assets/${id}/${assetHash(bytes)}`,
          headers: { host: origin.host, authorization: `Bearer ${grant}`, "content-type": "application/octet-stream" }, payload: bytes }),
      };
    };
    const [left, right] = await Promise.all([project(await makeKey("First")), project(await makeKey("Second"), other)]);
    const manifest = { schemaVersion: 1, id: "quota", name: "Quota", devices: [{ id: "desktop", name: "Desktop", width: 1280, height: 800 }],
      pages: [{ id: "home", name: "Home", states: [{ id: "default", name: "Default", entries: { desktop: { path: "index.html" } } }] }] };
    const fixture = (body: string) => {
      const files = { "manifest.json": Buffer.from(JSON.stringify(manifest)), "index.html": Buffer.from(`<button>${body}</button>`) };
      const revision = validateHostedRevision({ id: randomUUID(), manifest,
        files: Object.entries(files).map(([path, bytes]) => ({ path, size: bytes.length, sha256: assetHash(bytes) })) });
      return { revision, files, bytes: revision.files.reduce((total, file) => total + file.size, 0) };
    };
    const publish = async (owner: typeof left, version: ReturnType<typeof fixture>, base?: string) => {
      const { revision, files } = version;
      expect((await owner.command("candidate", { revision, expectedBaseRevision: base })).statusCode).toBe(200);
      const credential = (await owner.grant(revision.id)).json().token;
      for (const file of Object.values(files)) expect((await owner.upload(revision.id, file, credential)).statusCode).toBe(200);
      expect((await owner.command("publish", { revisionId: revision.id, expectedBaseRevision: base, validationDigest: hostedDigest(revision),
        source: base ? "conversation" : "initial", ...(base && { request: "Update test fixture" }) })).statusCode).toBe(200);
    };
    const a = fixture("A".repeat(256)), b = fixture("B".repeat(512)), c = fixture("C".repeat(256));
    await publish(left, a);
    await publish(left, b, a.revision.id);
    await publish(right, c);
    const target = { kind: "page", objectId: "home", stateId: "default", deviceId: "desktop", revisionId: b.revision.id, context: {} };
    expect((await left.command("request", { target, text: "Stored review bytes" })).statusCode).toBe(200);
    const usage = async () => (await call("GET", "/projects", undefined, auth)).json().usage as { projects: number; usedBytes: number; reservedBytes: number };
    const detail = async () => (await call("GET", `/projects/${left.projectId}`, undefined, auth)).json();
    const start = await usage();
    const state = (await service.context(left.shareId, left.key)).state;
    const reviewBytes = [state.requests, state.messages, state.batches, state.discussions]
      .reduce((total, data) => total + (data.length ? Buffer.byteLength(JSON.stringify(data)) : 0), 0);
    expect(start).toEqual({ projects: 2, usedBytes: a.bytes + b.bytes + c.bytes + reviewBytes, reservedBytes: 0 });
    expect(await detail()).toMatchObject({ currentBytes: b.bytes, historyBytes: a.bytes, totalVersionBytes: a.bytes + b.bytes });
    const work = [left, right].map((owner, index) => ({ owner, version: fixture(String(index).repeat(3300)),
      base: index === 0 ? b.revision.id : c.revision.id, operation: randomUUID() }));
    const attempt = (item: typeof work[number]) => item.owner.command("candidate", { revision: item.version.revision, expectedBaseRevision: item.base }, item.operation);
    const attempts = await Promise.all(work.map(attempt));
    expect(attempts.map(response => response.statusCode).sort()).toEqual([200, 409]);
    const winner = work[attempts.findIndex(response => response.statusCode === 200)];
    const rejected = attempts.find(response => response.statusCode === 409)!.json().error;
    expect(rejected).toMatchObject({ code: "storage_quota", details: { limits: { bytes: 8192 } } });
    expect(await usage()).toEqual({ ...start, reservedBytes: winner.version.bytes });
    expect((await attempt(winner)).statusCode).toBe(200);
    const credential = (await winner.owner.grant(winner.version.revision.id)).json().token;
    const partial = winner.version.files["index.html"];
    for (let retry = 0; retry < 2; retry++) expect((await winner.owner.upload(winner.version.revision.id, partial, credential)).statusCode).toBe(200);
    expect(await usage()).toEqual({ ...start,
      usedBytes: start.usedBytes + partial.length, reservedBytes: winner.version.bytes - partial.length });
    expect(await detail()).toMatchObject({ currentBytes: b.bytes, historyBytes: a.bytes, totalVersionBytes: a.bytes + b.bytes });
    const winnerId = winner.version.revision.id;
    await first.query(`UPDATE ruyi_shares
      SET state=jsonb_set(state,'{revisions}',(SELECT jsonb_agg(CASE WHEN item->>'id'=$2 THEN jsonb_set(item,'{created}','0') ELSE item END ORDER BY ord)
        FROM jsonb_array_elements(state->'revisions') WITH ORDINALITY AS rev(item,ord))) WHERE id=$1`, [winner.owner.shareId, winnerId]);
    const candidatePrefix = `${winner.owner.shareId}/${winnerId}/`;
    failingDeletions.add(candidatePrefix);
    try {
      await expect(service.cleanup()).rejects.toThrow("Simulated object storage cleanup failure");
      expect(await usage()).toEqual({ ...start, usedBytes: start.usedBytes + partial.length, reservedBytes: winner.version.bytes - partial.length });
    } finally { failingDeletions.delete(candidatePrefix); }
    await service.cleanup();
    expect(await usage()).toEqual(start);
    const oversized = fixture("over limit".repeat(1000));
    expect((await left.command("candidate", { revision: oversized.revision, expectedBaseRevision: b.revision.id })).json().error.code).toBe("storage_quota");
    expect(await detail()).toMatchObject({ currentBytes: b.bytes, historyBytes: a.bytes });
    expect((await right.command("end", { synchronizedCursor: 0, discardUnsynchronized: true })).statusCode).toBe(200);
    expect(await usage()).toEqual(start);
    await service.cleanup();
    expect(await usage()).toEqual({ ...start, usedBytes: start.usedBytes - c.bytes });
  });

  it("publishes and reconnects the local workspace through the account gateway using a replacement key", async () => {
    const makeAccount = async (email: string) => {
      expect((await call("POST", "/register", { email, name: "Plugin fixture", password })).statusCode).toBe(202);
      expect((await call("POST", "/verify", { token: latestToken(email, "verify") })).statusCode).toBe(204);
      const auth = await login(email);
      return { auth, accountId: (await call("GET", "/session", undefined, auth)).json().account.id as string };
    };
    const { auth, accountId } = await makeAccount("plugin-owner@example.test");
    const identity = await makeAccount("plugin-other@example.test");
    const captureKey = async (session: typeof auth, name: string) => (await call("POST", "/keys", { name }, session)).json() as { id: string; key: string };
    const initial = await captureKey(auth, "Initial");
    const replacement = await captureKey(auth, "Replacement");
    const unrelatedKey = await captureKey(identity.auth, "Other");
    const root = await mkdtemp(join(tmpdir(), "ruyi-member-plugin-"));
    const design = join(root, "design");
    await mkdir(design);
    const manifest = { schemaVersion: 1, id: "plugin", name: "Plugin", devices: [{ id: "desktop", name: "Desktop", width: 1280, height: 800 }],
      pages: [{ id: "home", name: "Home", states: [{ id: "default", name: "Default", entries: { desktop: { path: "index.html" } } }] }] };
    await writeFile(join(design, "manifest.json"), JSON.stringify(manifest));
    await writeFile(join(design, "index.html"), "<!doctype html><p>Plugin fixture</p>");
    const session = await ReviewSession.open(root, design);
    const gateway = "https://workspace.dev.test";
    const sent: string[] = [];
    vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
      const url = new URL(input);
      expect(url.origin).toBe(gateway);
      expect(url.pathname).toMatch(/^\/membership\/api\//);
      sent.push(url.pathname);
      if (url.pathname.endsWith("/events")) return new Response(new ReadableStream({
        start(stream) {
          if (init?.signal?.aborted) stream.close();
          else init?.signal?.addEventListener("abort", () => stream.close(), { once: true });
        },
      }));
      const response = await prefixed.inject({
        method: (init?.method ?? "GET") as "GET" | "POST" | "PUT", url: url.pathname + url.search,
        headers: { ...init?.headers as Record<string, string>, host: url.host },
        payload: init?.body instanceof Uint8Array ? Buffer.from(init.body) : init?.body as string | undefined,
      });
      return new Response(response.body, { status: response.statusCode });
    });
    const connect = (key: string, account = accountId) => {
      session.hosted?.close();
      const connection = new HostedConnection(session);
      session.hosted = connection;
      vi.spyOn(connection.keys, "read").mockResolvedValue({ origin: gateway, accountId: account, name: "Plugin fixture", key });
      return connection;
    };
    try {
      const first = connect(initial.key);
      const info = await first.create(async () => {});
      const association = first.association();
      expect(new URL(info!.reviewUrl!).searchParams.get("site")).toBe("membership");
      expect(info!.reviewUrl).not.toContain(initial.key);
      expect(JSON.stringify(session.context())).not.toContain(initial.key);
      expect(JSON.stringify(session.store.all("hosted"))).not.toContain(initial.key);
      expect(sent.some(route => route.includes("/uploads/"))).toBe(true);
      expect(sent.some(route => route.includes("/assets/"))).toBe(true);
      const shareContext = await prefixed.inject({ method: "GET", url: `/membership/api/sessions/${association.shareId}/context`,
        headers: { host: new URL(gateway).host, authorization: `Bearer ${association.invitationCredential}` } });
      expect(shareContext.statusCode).toBe(200);
      const rootPreview = new URL(shareContext.json().previewBase);
      const entryRedirect = await prefixed.inject({ method: "GET", url: rootPreview.pathname + rootPreview.search, headers: { host: rootPreview.host } });
      expect(entryRedirect.statusCode).toBe(302);
      const entryPath = entryRedirect.headers.location!;
      expect(entryPath).toMatch(/^\/r\/[a-f0-9-]+\/index\.html\?/);
      const entryPage = await prefixed.inject({ method: "GET", url: entryPath, headers: { host: rootPreview.host } });
      expect(entryPage.statusCode).toBe(200);
      expect(entryPage.body).toContain("Plugin fixture");
      const browser = await chromium.launch();
      try {
        const page = await browser.newPage();
        const requestUrls: string[] = [];
        page.on("request", request => { requestUrls.push(request.url()); });
        await openPortal(page, prefixed, new URL(gateway));
        await page.route("**/api/sessions/*/events*", route => route.abort());
        const previewHost = new URL(`https://case-${association.shareId}.preview.example.test`);
        await openPortal(page, prefixed, previewHost);
        await page.goto(info!.reviewUrl!);
        await expect.poll(async () => (await page.locator("#canvas-version").textContent())?.trim()).toBe("v01");
        expect(new URL(page.url()).pathname).toBe("/share");
        expect(new URL(page.url()).searchParams.get("site")).toBe("membership");
        await page.reload();
        await expect.poll(async () => (await page.locator("#canvas-version").textContent())?.trim()).toBe("v01");
        expect(new URL(page.url()).searchParams.get("site")).toBe("membership");
        expect(requestUrls.every(url => !url.includes(association.invitationCredential))).toBe(true);
      } finally { await browser.close(); }
      expect((await call("DELETE", `/keys/${initial.id}`, undefined, auth)).statusCode).toBe(204);
      await expect(first.sync()).rejects.toMatchObject({ code: "account_key_invalid" });
      const checkpoint = sent.length;
      const wrong = connect(unrelatedKey.key, identity.accountId);
      await expect(wrong.create(async () => {})).rejects.toMatchObject({ code: "account_changed" });
      expect(sent.length).toBe(checkpoint);
      const recovered = connect(replacement.key);
      expect((await recovered.create(async () => {}))?.reviewUrl).toBe(info?.reviewUrl);
      expect(recovered.association()).toEqual(association);
      expect(recovered.mirror.snapshot()?.state.activeRevision).toBe(session.active()?.id);
      expect(recovered.mirror.snapshot()?.state.revisions.filter(item => item.status === "published")).toHaveLength(1);
    } finally {
      session.close();
      vi.unstubAllGlobals();
      await rm(root, { recursive: true, force: true });
    }
  });

  it("authorizes operators separately and settles current-period refunds exactly once", async () => {
    const staffEmail = "operator@example.test";
    const operatorPassword = "fictional operator pass";
    await operators.provision(staffEmail, operatorPassword, false);
    await expect(operators.disable(staffEmail)).rejects.toMatchObject({ code: "last_operator" });
    const staff = await api.inject({ method: "POST", url: "/api/operations/login", payload: { email: staffEmail, password: operatorPassword },
      headers: { host: origin.host, origin: origin.origin } });
    expect(staff.statusCode).toBe(200);
    const staffHeaders = { host: origin.host, origin: origin.origin, cookie: String(staff.headers["set-cookie"]).split(";")[0], "x-ruyi-csrf": staff.json().csrf };
    const plan = { expectedVersion: 0, name: "Professional", currency: "CNY", monthly: 2900, annual: 29000, projects: 10, bytes: 70000, reason: "Initial plan" };
    expect((await api.inject({ method: "POST", url: "/api/operations/plans/pro", payload: plan, headers: staffHeaders })).json()).toEqual({ id: "pro", version: 1 });
    expect((await api.inject({ method: "POST", url: "/api/operations/plans/pro", payload: plan, headers: staffHeaders })).statusCode).toBe(409);

    const email = "billing@example.test";
    expect((await call("POST", "/register", { email, name: "Billing", password })).statusCode).toBe(202);
    expect((await call("POST", "/verify", { token: latestToken(email, "verify") })).statusCode).toBe(204);
    const auth = await login(email);
    const owner = (await call("GET", "/session", undefined, auth)).json().account;
    const headers = { host: origin.host, origin: origin.origin, cookie: auth.cookie, "x-ruyi-csrf": auth.csrf };
    expect((await api.inject({ method: "GET", url: "/api/operations/overview", headers })).statusCode).toBe(401);
    const issuedKey = (await call("POST", "/keys", { name: "Billing fixture" }, auth)).json().key;
    const credentialHeaders = { host: origin.host, origin: origin.origin, authorization: `Bearer ${issuedKey}` };
    expect((await api.inject({ method: "GET", url: "/api/operations/overview", headers: credentialHeaders })).statusCode).toBe(401);
    expect((await api.inject({ method: "GET", url: "/api/operations/overview", headers: { host: origin.host } })).statusCode).toBe(401);
    expect((await api.inject({ method: "POST", url: "/api/operations/plans/attacker", payload: plan,
      headers: { ...staffHeaders, "x-ruyi-csrf": "invalid" } })).statusCode).toBe(403);
    const purchase = { planId: "pro", version: 1, cycle: "month" as const, amount: 2900, currency: "CNY", consent: true as const, operationId: randomUUID() };
    const checkout = () => api.inject({ method: "POST", url: "/api/billing/checkout", headers, payload: purchase });
    const order = (await checkout()).json();
    expect(order.checkoutUrl).toBe("https://payment.example.test/" + order.orderId);
    expect((await checkout()).json().orderId).toBe(order.orderId);
    const inspect = (identity: typeof staffHeaders) => api.inject({ method: "POST", url: `/api/operations/orders/${order.orderId}/inspect`, headers: identity });
    expect((await inspect(headers)).statusCode).toBe(401);
    expect((await inspect({ ...staffHeaders, "x-ruyi-csrf": "invalid" })).statusCode).toBe(403);
    expect((await inspect(staffHeaders)).json()).toEqual({ status: "pending" });
    const requestRefund = () => api.inject({ method: "POST", url: "/api/billing/orders/" + order.orderId + "/refund", headers, payload: { reason: "No longer needed" } });
    expect((await requestRefund()).statusCode).toBe(409);
    const base = { orderId: order.orderId, amount: 2900, currency: "CNY" };
    const paid: PaymentEvent = { ...base, eventId: "first-paid", type: "paid", mandate: "approved-authorization", reference: "payment-one" };
    const event = (data: PaymentEvent, sign = true) => {
      const bytes = Buffer.from(JSON.stringify(data));
      const signature = sign ? createHmac("sha256", callbackKey).update(bytes).digest("hex") : "0".repeat(64);
      return other.inject({ method: "POST", url: "/api/billing/events", payload: bytes,
        headers: { host: origin.host, "content-type": "application/octet-stream", "x-ruyi-payment-signature": signature } });
    };
    expect((await event(paid, false)).statusCode).toBe(401);
    expect((await event({ ...paid, amount: 1900 })).statusCode).toBe(409);
    expect((await event(paid)).statusCode).toBe(200);
    expect((await event(paid)).statusCode).toBe(200);
    expect((await event({ ...base, eventId: "delayed-failure", type: "payment_failed" })).statusCode).toBe(200);
    expect((await call("GET", "/projects", undefined, auth)).json().limits).toEqual({ projects: 10, bytes: 70000 });
    const subscriptionsRoute = "/api/operations/subscriptions?q=" + owner.id;
    expect((await api.inject({ method: "GET", url: subscriptionsRoute, headers })).statusCode).toBe(401);
    const subscriptions = await api.inject({ method: "GET", url: subscriptionsRoute, headers: staffHeaders });
    expect(subscriptions.json()).toEqual([expect.objectContaining({ account_id: owner.id, order_id: order.orderId, auto_renew: true, plan_version: 1 })]);
    expect(subscriptions.body).not.toContain(email);
    expect(subscriptions.body).not.toContain(paid.mandate);
    const overview = () => api.inject({ method: "GET", url: "/api/operations/overview", headers: staffHeaders });
    const beforeRefund = await overview();
    expect(beforeRefund.statusCode).toBe(200);
    expect(beforeRefund.json()).toMatchObject({ paying_accounts: 1, expiring_soon: 0, new_paying: 1, renewed: 0,
      has_legacy_settlements: false, net_revenue: [{ currency: "CNY", amount_minor: "2900" }],
      distribution: [{ plan_id: "pro", accounts: 1, monthly: 1, annual: 0 }] });
    expect(beforeRefund.body).not.toContain(email);
    const refund = (await requestRefund()).json();
    expect((await requestRefund()).json().id).toBe(refund.id);
    const otherAccount = await login("reviewer@example.test");
    expect((await api.inject({ method: "POST", url: "/api/billing/orders/" + order.orderId + "/refund", payload: { reason: "Other account" },
      headers: { host: origin.host, origin: origin.origin, cookie: otherAccount.cookie, "x-ruyi-csrf": otherAccount.csrf } })).statusCode).toBe(404);
    const refundAction = (action: string) => api.inject({ method: "POST", url: "/api/operations/orders/" + order.orderId + "/refund", headers: staffHeaders, payload: { action } });
    expect((await refundAction("approve")).json().status).toBe("processing");
    expect((await billing.limits(owner.id, first))?.projects).toBe(10);
    const refundEvent = { ...base, refundId: refund.id, reference: "payment-one" };
    expect((await event({ ...refundEvent, eventId: "refund-failed", type: "refund_failed" })).statusCode).toBe(200);
    expect((await refundAction("retry")).json().status).toBe("processing");
    expect(refundCalls.slice(-2)).toEqual([refund.id, refund.id]);
    expect((await event({ ...refundEvent, eventId: "refund-done", type: "refunded" })).statusCode).toBe(200);
    expect((await event({ ...refundEvent, eventId: "refund-done", type: "refunded" })).statusCode).toBe(200);
    expect((await event({ ...refundEvent, eventId: "refund-late-failed", type: "refund_failed" })).statusCode).toBe(200);
    expect(await billing.limits(owner.id, first)).toBeUndefined();
    expect((await billing.orders(owner.id))[0].refund_status).toBe("refunded");
    expect((await overview()).json()).toMatchObject({ paying_accounts: 0, distribution: [], net_revenue: [{currency: "CNY", amount_minor: "0"}] });
    const audit = (await api.inject({ method: "GET", url: "/api/operations/audit?action=plan.published", headers: staffHeaders })).json();
    expect(audit.map((row: { action: string }) => row.action)).toEqual(["plan.published"]);
    const allAudit = (await api.inject({ method: "GET", url: "/api/operations/audit", headers: staffHeaders })).json();
    expect(allAudit).toEqual(expect.arrayContaining([
      expect.objectContaining({ action: "order.inspected", target: order.orderId, result: "pending" }),
      expect.objectContaining({ action: "refund.approve", target: order.orderId, result: "processing" }),
    ]));
    expect(JSON.stringify(allAudit)).not.toContain(issuedKey);
    expect(JSON.stringify(allAudit)).not.toContain("approved-authorization");
    expect((await api.inject({ method: "GET", url: "/api/operations/accounts", headers: staffHeaders })).body).not.toContain(email);
  });

  it("keeps billing-period renewal idempotent and refuses new requests on historical periods", async () => {
    const email = "renewal@example.test";
    await call("POST", "/register", { email, name: "Renewal", password });
    await call("POST", "/verify", { token: latestToken(email, "verify") });
    const auth = await login(email);
    const accountId = (await call("GET", "/session", undefined, auth)).json().account.id;
    const order = await billing.checkout(accountId, { planId: "pro", version: 1, cycle: "month", operationId: randomUUID(), consent: true, amount: 2900, currency: "CNY" });
    await billing.applyEvent({ type: "paid", orderId: order.orderId, eventId: "renew-first", reference: "payment-renew", mandate: "renew-mandate", amount: 2900, currency: "CNY" });
    const oldRefund = await billing.requestRefund(accountId, order.orderId, "Requested within the original period");
    await expect(billing.renewal(accountId, true, { amount: 1, currency: "CNY", cycle: "month" })).rejects.toMatchObject({ code: "renewal_confirmation_required" });
    const unsubmitted = randomUUID();
    await first.query(`
      INSERT INTO ruyi_orders(id,account_id,operation_id,plan_id,plan_version,cycle,currency,amount_minor,status,renewal_of)
      SELECT $1,account_id,$1,plan_id,plan_version,cycle,currency,amount_minor,'pending',id FROM ruyi_orders WHERE id=$2
    `, [unsubmitted, order.orderId]);
    await billing.renewal(accountId, false);
    expect((await first.query("SELECT id FROM ruyi_orders WHERE id=$1", [unsubmitted])).rowCount).toBe(0);
    expect(await billing.limits(accountId, first)).toEqual({ projects: 10, bytes: 70000 });
    await expect(billing.renewal(accountId, true, { amount: 2900, currency: "CNY", cycle: "month" })).resolves.toEqual({ autoRenew: true });
    await billing.renewal(accountId, false);
    await first.query("UPDATE ruyi_paid_periods SET starts_at=now()-interval '2 days', ends_at=now()-interval '1 day' WHERE order_id=$1", [order.orderId]);
    await expect(billing.requestRefund(accountId, order.orderId, "Retry of historical request")).resolves.toMatchObject({ id: oldRefund.id });
    const before = renewalCalls.length;
    await billing.renewDue();
    expect(renewalCalls.length).toBe(before);
    await first.query("UPDATE ruyi_subscriptions SET auto_renew=true WHERE account_id=$1", [accountId]);
    await Promise.all([billing.renewDue(), billing.renewDue()]);
    const ids = new Set(renewalCalls.slice(before));
    expect(ids.size).toBe(1);
    const [renewalId] = ids;
    await billing.renewal(accountId, false);
    expect((await first.query("SELECT submitted_at FROM ruyi_orders WHERE id=$1", [renewalId])).rows[0].submitted_at).toBeInstanceOf(Date);
    await expect(billing.resumeCheckout(accountId, renewalId)).rejects.toMatchObject({ code: "renewal_pending" });
    await billing.applyEvent({ type: "payment_failed", orderId: renewalId, eventId: "renew-failed", amount: 2900, currency: "CNY" });
    expect(await billing.membership(accountId)).toMatchObject({ id: order.orderId, next_order_id: renewalId, next_status: "failed" });
    expect(await billing.limits(accountId, first)).toBeUndefined();
    const resume = await billing.resumeCheckout(accountId, renewalId);
    expect(resume).toEqual({ orderId: renewalId, checkoutUrl: "https://payment.example.test/" + renewalId });
    expect(await billing.resumeCheckout(accountId, renewalId)).toEqual(resume);
    const browser = await chromium.launch();
    try {
      for (const width of [1280, 390]) {
        const page = await browser.newPage({ viewport: { width, height: 800 } });
        await openPortal(page);
        await page.context().addCookies([{ name: auth.cookie.split("=")[0], value: auth.cookie.split("=")[1], url: origin.href }]);
        await page.route("https://payment.example.test/**", route => route.fulfill({ status: 200, body: "Test checkout" }));
        await page.goto(origin.origin + "/console/membership");
        await page.getByRole("heading", { name: "自动续费扣款未成功", exact: true }).waitFor();
        await page.getByRole("button", { name: "更新付款方式", exact: true }).click();
        await page.waitForURL(resume.checkoutUrl);
        await page.close();
      }
    } finally { await browser.close(); }
    await billing.applyEvent({ type: "paid", orderId: renewalId, eventId: "renew-completed", reference: "payment-renew-completed",
      mandate: "replacement-payment-method", amount: 2900, currency: "CNY" });
    expect(await billing.membership(accountId)).toMatchObject({ id: renewalId, auto_renew: false });
    const { rows: [operator] } = await first.query("SELECT id FROM ruyi_operators LIMIT 1");
    await billing.reviewRefund(operator.id, order.orderId, "approve");
    await billing.applyEvent({ type: "refunded", orderId: order.orderId, eventId: "historic-refund-completed", refundId: oldRefund.id,
      reference: "payment-renew", amount: 2900, currency: "CNY" });
    expect(await billing.membership(accountId)).toMatchObject({ id: renewalId, auto_renew: false });
    expect(await billing.limits(accountId, first)).toEqual({ projects: 10, bytes: 70000 });
    expect(paidPeriodEnd(new Date("2027-01-31T05:00:00Z"), "month").toISOString()).toBe("2027-02-28T05:00:00.000Z");
    await first.query("UPDATE ruyi_paid_periods SET starts_at=now()-interval '2 days', ends_at=now()-interval '1 day' WHERE order_id=$1", [renewalId]);
    await first.query("UPDATE ruyi_subscriptions SET auto_renew=true WHERE account_id=$1", [accountId]);
    const concurrent = renewalCalls.length;
    await Promise.all([billing.renewDue(), billing.renewal(accountId, false)]);
    const run = (await first.query("SELECT id,submitted_at FROM ruyi_orders WHERE renewal_of=$1", [renewalId])).rows;
    expect(run.length).toBeLessThanOrEqual(1);
    if (run.length) expect(run[0].submitted_at).toBeInstanceOf(Date);
    expect(new Set(renewalCalls.slice(concurrent)).size).toBe(run.length);
    await billing.renewDue();
    expect((await first.query("SELECT id FROM ruyi_orders WHERE renewal_of=$1", [renewalId])).rows).toEqual(run.map(row => ({ id: row.id })));
  });

  async function openPortal(page: Page, backend = api, base = origin) {
    page.setDefaultTimeout(5000);
    const prefix = base.pathname.replace(/\/$/, "");
    await page.route(base.origin + "/**", async route => {
      const req = route.request();
      const headers = { ...await req.allHeaders(), host: base.host, ...(req.method() !== "GET" && { origin: base.origin }) };
      const url = new URL(req.url());
      if (prefix && !url.pathname.startsWith(prefix + "/")) return route.fulfill({ status: 404 });
      const response = await backend.inject({ method: req.method() as "GET" | "POST", url: url.pathname.slice(prefix.length) + url.search, headers, payload: req.postDataBuffer() ?? undefined });
      const replyHeaders = Object.fromEntries(Object.entries(response.headers).filter(([, value]) => value !== undefined)
        .map(([name, value]) => [name, Array.isArray(value) ? value.join("\n") : String(value)]));
      await route.fulfill({ status: response.statusCode, body: response.rawPayload, headers: replyHeaders });
    });
  }

  function portalTree(page: Page) {
    return page.evaluate(() => {
      const routes: Record<string, string> = {
        "site-home": "/", "site-pricing": "/pricing", "site-guide": "/guide",
        "account-login": "/account/login", "account-register": "/account/register",
        "account-verify": "/account/verify", "account-recovery": "/account/forgot", "console-projects": "/console/projects",
        "console-keys": "/console/keys",
      };
      function tree(element: Element): unknown {
        const attributes = [...element.attributes].map(({ name, value }) => {
          if (element.closest("form[data-form]") && element instanceof HTMLInputElement) {
            if (name === "maxlength" || name === "minlength") return [];
            if (name === "autocomplete" && element.type !== "password") return [];
            if (name === "autocomplete" && value === "new-password") value = "current-password";
          }
          if (name === "href" && value.startsWith("?screen=")) {
            value = routes[new URLSearchParams(value).get("screen")!] ?? value;
          }
          if (name === "src" || name === "href" && element.getAttribute("rel") === "icon") {
            value = new URL(value, location.href).pathname.split("/").at(-1)!
              .replace(/-[a-z0-9_-]{8}(?=\.webp$)/i, "");
          }
          return [name, value];
        }).filter(entry => entry.length).sort(([a], [b]) => a.localeCompare(b));
        const children = [...element.childNodes].flatMap(node => {
          if (node instanceof Element) return [tree(node)];
          if (node.nodeType !== Node.TEXT_NODE) return [];
          const text = node.textContent?.replace(/\s+/g, " ").trim();
          return text ? [text] : [];
        });
        return { tag: element.localName, attributes, children };
      }
      return {
        language: document.documentElement.lang,
        title: document.title,
        meta: Array.from(document.head.querySelectorAll('meta:not([name="ruyi-website-version"]), link[rel="icon"]'), tree),
        body: [...document.body.children].filter(element => element.localName !== "script").map(tree),
      };
    });
  }

  it("matches the design tree for the homepage, guide, and default account forms on desktop and phone", async () => {
    const review = await api.inject({
      method: "GET", url: `/?session=${insertedShare}&hosted=1`, headers: { host: origin.host },
    });
    expect(review.statusCode).toBe(200);
    expect(review.body).toContain('id="canvas"');

    const guide = await readFile("README.zh-CN.md", "utf8");
    const instructions = guide.match(/## 交给 AI[^]*?```text\n([^]*?)\n```/)?.[1];
    expect(instructions).toBeDefined();
    const browser = await chromium.launch();
    try {
      for (const width of [1280, 390]) {
        const page = await browser.newPage({ viewport: { width, height: 900 } });
        const prototype = await browser.newPage({ viewport: { width, height: 900 } });
        try {
          await openPortal(page);
          await prototype.route("http://prototype.example.test/**", route =>
            route.fulfill({ path: join("design", new URL(route.request().url()).pathname) }));
          await prototype.goto("http://prototype.example.test/pages/portal.html?screen=site-home&state=default");
          await prototype.locator(".home-details").waitFor();
          await page.goto(origin.origin);
          await page.getByRole("heading", { name: /想法落在纸上/ }).waitFor();
          expect(await portalTree(page)).toEqual(await portalTree(prototype));
          expect(await page.locator(".workflow-section + .home-details").count()).toBe(1);
          const images = page.locator(".home-details img");
          expect(await images.count()).toBe(2);
          for (const image of await images.all()) {
            await image.scrollIntoViewIfNeeded();
            await image.evaluate(el => (el as HTMLImageElement).decode());
            expect(await image.evaluate(el => (el as HTMLImageElement).naturalWidth)).toBe(1180);
          }
          expect(await page.locator(".home-ai-guide pre").textContent()).toBe(instructions);
          expect(await page.locator(".home-details a, .home-details button").count()).toBe(0);
          expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
          await page.getByRole("link", { name: "查看会员套餐" }).click();
          await page.getByRole("heading", { name: "让创作，多一点空间。" }).waitFor();
          await page.getByRole("heading", { name: "免费版", exact: true }).waitFor();
          expect(await page.locator(".plan-grid article").filter({ hasText: "免费版" }).innerText()).toContain("2 个项目");
          await page.getByRole("link", { name: "按年 · 更划算" }).click();
          await page.waitForURL("**/pricing?cycle=year");
          expect(await page.getByRole("link", { name: "按年 · 更划算" }).getAttribute("aria-current")).toBe("page");
          await page.goto(origin.origin);
          await page.getByRole("link", { name: "创建我的工作区" }).click();
          await page.getByRole("heading", { name: "给想法，一个工作区。" }).waitFor();
          await Promise.all([
            page.goto(origin.origin + "/guide"),
            prototype.goto("http://prototype.example.test/pages/portal.html?screen=site-guide&state=default"),
          ]);
          await Promise.all([page, prototype].map(surface =>
            surface.getByRole("heading", { name: "本地创作，在线一起看。" }).waitFor()));
          expect(await portalTree(page)).toEqual(await portalTree(prototype));
          for (const [screen, route, title] of [
            ["account-login", "/account/login", "欢迎回来"],
            ["account-register", "/account/register", "给想法，一个工作区。"],
            ["account-recovery", "/account/forgot", "找回你的账号"],
          ]) {
            await Promise.all([
              page.goto(origin.origin + route),
              prototype.goto("http://prototype.example.test/pages/portal.html?screen=" + screen + "&state=default"),
            ]);
            await Promise.all([page, prototype].map(surface => surface.getByRole("heading", { name: title, exact: true }).waitFor()));
            expect(await portalTree(page)).toEqual(await portalTree(prototype));
          }
        } finally { await Promise.all([page.close(), prototype.close()]); }
      }
    } finally { await browser.close(); }
  });

  it("uses the real website forms through the built portal on desktop and phone", async () => {
    const browser = await chromium.launch();
    try {
      for (const width of [1280, 390]) {
        const page = await browser.newPage({ viewport: { width, height: 900 } });
        try {
          await openPortal(page);
          const email = `browser-${width}@example.test`;
          await page.goto(origin.origin + "/account/register");
          await page.getByLabel("怎么称呼你", { exact: true }).fill("Browser fixture");
          await page.getByLabel("邮箱", { exact: true }).fill(email);
          await page.getByLabel("密码", { exact: true }).fill(password);
          await page.getByRole("button", { name: "创建账号" }).click();
          await page.getByRole("heading", { name: "去邮箱看看吧" }).waitFor();
          await page.getByRole("link", { name: "查看验证状态" }).click();
          await page.waitForURL("**/account/verify");
          expect(await page.getByRole("button", { name: "查看验证结果", exact: true }).count()).toBe(0);
          await page.getByRole("button", { name: "重新发送邮件", exact: true }).waitFor();
          const confirmation = mail.findLast(message => message.recipient === email && message.purpose === "verify")!;
          await page.goto(confirmation.url.href);
          await page.getByRole("heading", { name: "邮箱验证完成" }).waitFor();
          expect(new URL(page.url()).hash).toBe("");
          await page.getByRole("link", { name: "登录后进入我的项目" }).click();
          await page.waitForURL("**/account/login");
          await page.getByLabel("邮箱", { exact: true }).fill(email);
          await page.getByLabel("密码", { exact: true }).fill("bad password");
          await page.getByRole("button", { name: "登录", exact: true }).click();
          await page.getByText("邮箱或密码不正确", { exact: true }).waitFor();
          expect(await page.getByLabel("邮箱", { exact: true }).inputValue()).toBe(email);
          expect(await page.getByLabel("密码", { exact: true }).inputValue()).toBe("");
          await page.getByLabel("密码", { exact: true }).fill(password);
          await page.getByRole("button", { name: "登录", exact: true }).click();
          await page.getByRole("heading", { name: "我的项目", exact: true }).waitFor({ timeout: 5000 });
          expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
          if (width === 390) {
            const menu = page.getByRole("button", { name: "打开导航" });
            await menu.click();
            await page.getByRole("navigation", { name: "" }).getByRole("link", { name: "API Key", exact: true }).waitFor();
            await page.keyboard.press("Escape");
            expect(await menu.getAttribute("aria-expanded")).toBe("false");
          }
          await page.goto(origin.origin + "/console/keys");
          await first.query(`UPDATE ruyi_account_sessions s SET authenticated_at=now()-interval '1 hour'
            FROM ruyi_accounts a WHERE a.id=s.account_id AND a.email=$1`, [email]);
          await page.getByRole("button", { name: "创建 API Key", exact: true }).click();
          await page.getByLabel("名称", { exact: true }).fill("Browser fixture");
          await page.getByRole("button", { name: "创建 Key", exact: true }).click();
          const reauth = page.getByRole("dialog", { name: "请再次确认是你本人" });
          await reauth.getByLabel("账号密码", { exact: true }).fill("bad password");
          await reauth.getByRole("button", { name: "验证并继续", exact: true }).click();
          await reauth.getByRole("alert").getByText("当前密码不正确。", { exact: true }).waitFor();
          await reauth.getByLabel("账号密码", { exact: true }).fill(password);
          await reauth.getByRole("button", { name: "验证并继续", exact: true }).click();
          const firstDisplay = page.locator(".key-secret");
          await firstDisplay.waitFor();
          expect((await firstDisplay.textContent())?.startsWith("ruyi_")).toBe(true);
          const keyDialog = page.getByRole("dialog", { name: "你的 Key，准备好了" });
          await keyDialog.waitFor();
          expect(await keyDialog.getByRole("button", { name: "完成", exact: true }).isDisabled()).toBe(true);
          await keyDialog.getByLabel("我已经妥善保存这个 Key。").check();
          await keyDialog.getByRole("button", { name: "完成", exact: true }).click();
          await page.getByRole("button", { name: "撤销", exact: true }).click();
          await page.getByLabel("我确认撤销此 Key。").check();
          await page.getByRole("button", { name: "撤销 Key", exact: true }).click();
          await page.getByText("已撤销", { exact: false }).waitFor();
          expect(await firstDisplay.count()).toBe(0);
          const secondLogin = await api.inject({
            method: "POST", url: "/api/account/login", headers: { host: origin.host, origin: origin.origin,
              "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148 Safari/604.1" },
            payload: { email, password },
          });
          expect(secondLogin.statusCode).toBe(200);
          const otherCookie = String(secondLogin.headers["set-cookie"]).split(";")[0];
          await page.goto(origin.origin + "/console/account");
          expect(await page.getByLabel("邮箱", { exact: true }).getAttribute("readonly")).not.toBeNull();
          const sessions = page.locator(".account-sessions");
          await sessions.getByText("当前会话", { exact: true }).waitFor();
          const otherSession = sessions.locator(".session-row").filter({ hasText: "Safari · iPhone" });
          await otherSession.getByRole("button", { name: "退出", exact: true }).click();
          await otherSession.waitFor({ state: "detached" });
          expect((await api.inject({ method: "GET", url: "/api/account/session",
            headers: { host: origin.host, cookie: otherCookie } })).statusCode).toBe(401);
          expect(await sessions.getByRole("button", { name: "退出其他会话", exact: true }).isDisabled()).toBe(true);
          await page.getByRole("button", { name: "修改密码", exact: true }).click();
          const change = page.getByRole("dialog", { name: "修改密码" });
          await change.getByLabel("当前密码", { exact: true }).fill("bad password");
          await change.getByLabel("新密码", { exact: true }).fill(nextPassword);
          await change.getByLabel("确认新密码", { exact: true }).fill(nextPassword);
          await change.getByRole("button", { name: "更新密码", exact: true }).click();
          await change.getByRole("alert").getByText("当前密码不正确。", { exact: true }).waitFor();
          await change.getByLabel("当前密码", { exact: true }).fill(password);
          await change.getByRole("button", { name: "更新密码", exact: true }).click();
          await change.getByRole("status").getByText("密码已更新。", { exact: true }).waitFor();
          await change.getByRole("button", { name: "关闭" }).click();
          await page.getByText(/^上次修改于 /).waitFor();
          if (width === 390) await page.getByRole("button", { name: "打开导航" }).click();
          await page.getByRole("button", { name: "退出登录", exact: true }).click();
          await page.waitForURL("**/account/login");
          await page.goto(origin.origin + "/console/projects");
          await page.getByText("登录已过期", { exact: true }).waitFor();
          await page.getByRole("link", { name: "忘记密码？" }).click();
          await page.getByLabel("邮箱", { exact: true }).fill(email);
          await page.getByRole("button", { name: "发送重置邮件", exact: true }).click();
          await page.getByRole("heading", { name: "请留意你的邮箱" }).waitFor();
          const reset = mail.findLast(message => message.recipient === email && message.purpose === "reset")!;
          await page.goto(reset.url.href);
          await page.getByLabel("新密码", { exact: true }).fill(password + "1");
          await page.getByLabel("确认新密码", { exact: true }).fill(password + "2");
          await page.getByRole("button", { name: "保存新密码", exact: true }).click();
          await page.getByRole("alert").getByText("两次输入的密码不一致。", { exact: true }).waitFor();
          await page.getByLabel("确认新密码", { exact: true }).fill(password + "1");
          await page.getByRole("button", { name: "保存新密码", exact: true }).click();
          await page.getByRole("heading", { name: "新密码已生效" }).waitFor();
          await page.goto(reset.url.href);
          await page.getByLabel("新密码", { exact: true }).fill(password + "3");
          await page.getByLabel("确认新密码", { exact: true }).fill(password + "3");
          await page.getByRole("button", { name: "保存新密码", exact: true }).click();
          await page.getByText("重置链接无效或已过期", { exact: true }).waitFor();
        } finally { await page.close(); }
      }
    } finally { await browser.close(); }
  });

  it("opens the shared-origin site sections and keeps member cookies scoped to the API path", async () => {
    const base = new URL("https://workspace.dev.test/membership");
    const browser = await chromium.launch();
    const page = await browser.newPage();
    try {
      await openPortal(page, prefixed, new URL(base.origin));
      await page.goto(base.origin + "/");
      await page.getByRole("heading", { name: /想法落在纸上/ }).waitFor();
      for (const asset of await page.locator(".home-details img").all()) {
        await asset.scrollIntoViewIfNeeded();
        await asset.evaluate(element => (element as HTMLImageElement).decode());
        expect(await asset.getAttribute("src")).toMatch(/^\/membership\/assets\//);
      }
      await page.getByRole("link", { name: "创建我的工作区" }).click();
      await page.waitForURL(base.origin + "/account/register");
      const email = "shared-path@example.test";
      await page.getByLabel("怎么称呼你").fill("Shared path fixture");
      await page.getByLabel("邮箱", { exact: true }).fill(email);
      await page.getByLabel("密码", { exact: true }).fill(password);
      await page.getByRole("button", { name: "创建账号" }).click();
      await page.getByRole("heading", { name: "去邮箱看看吧" }).waitFor();
      const confirmation = mail.findLast(message => message.recipient === email && message.purpose === "verify")!;
      expect(confirmation.url.pathname).toBe("/account/verify");
      const oldVerification = await prefixed.inject({
        method: "GET", url: "/membership/account/verify", headers: { host: base.host },
      });
      expect(oldVerification.statusCode).toBe(308);
      expect(oldVerification.headers.location).toBe("/account/verify");
      await page.goto(confirmation.url.href);
      await page.getByRole("link", { name: "登录后进入我的项目" }).click();
      await page.getByLabel("邮箱", { exact: true }).fill(email);
      await page.getByLabel("密码", { exact: true }).fill(password);
      await page.getByRole("button", { name: "登录", exact: true }).click();
      await page.waitForURL(base.href);
      await page.getByRole("heading", { name: "我的项目", exact: true }).waitFor();
      const sessionCookies = await page.context().cookies([base.href + "/api/account/session"]);
      expect(sessionCookies).toEqual([expect.objectContaining({ name: expect.stringMatching(/^__Secure-ruyi-session-/), path: "/membership/", httpOnly: true })]);
      expect(await page.context().cookies([base.origin + "/"])).toEqual([]);
      const header = page.locator(".site-header");
      await page.goto(base.origin);
      await page.getByRole("link", { name: "进入工作区" }).waitFor();
      expect(await header.getByRole("link", { name: "登录", exact: true }).count()).toBe(0);
      const start = header.getByRole("link", { name: "开始使用" });
      expect(await start.getAttribute("href")).toBe("/membership");
      await page.setViewportSize({ width: 390, height: 844 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
      await start.click();
      await page.waitForURL(base.href);
      await page.setViewportSize({ width: 1280, height: 900 });
      const oldPlan = await prefixed.inject({
        method: "GET", url: "/membership/console/membership?cycle=year", headers: { host: base.host },
      });
      expect(oldPlan.statusCode).toBe(308);
      expect(oldPlan.headers.location).toBe("/membership/plan?cycle=year");
      await page.goto(base.href + "/plan?cycle=year");
      await page.getByRole("button", { name: /选择.+/ }).first().click();
      await page.getByLabel("我同意按此金额和周期自动续费。").check();
      await page.getByRole("button", { name: "确认订单并付款" }).click();
      await page.waitForURL(base.href + "/sandbox-payment/*");
      await page.getByRole("button", { name: "确认模拟付款" }).click();
      await page.waitForURL(base.href + "/orders");
      await page.getByRole("table").getByText("已付款", { exact: true }).waitFor();
      const legacyOperations = await prefixed.inject({
        method: "HEAD", url: "/membership/operations/orders?q=order",
        headers: { host: base.host },
      });
      expect(legacyOperations.statusCode).toBe(308);
      expect(legacyOperations.headers.location).toBe("/operation/orders?q=order");
      await page.goto(base.origin + "/operation");
      await page.waitForURL(base.origin + "/operation/login");
      await page.getByRole("heading", { name: "登录运营工作区" }).waitFor();
      await page.goto(base.href);
      await page.getByRole("button", { name: "退出登录", exact: true }).click();
      await page.waitForURL(base.origin + "/account/login");
      await page.context().addCookies(sessionCookies);
      const invalidSession = page.waitForResponse(response => response.url() === base.href + "/api/account/session");
      await page.goto(base.origin);
      expect((await invalidSession).status()).toBe(401);
      await header.getByRole("link", { name: "登录", exact: true }).waitFor();
      expect(await start.getAttribute("href")).toBe("/account/register");

      const sessionUrl = base.href + "/api/account/session";
      await page.route(sessionUrl, route => route.fulfill({ status: 503, json: { error: { code: "unavailable" } } }));
      const unavailable = page.waitForResponse(response => response.url() === sessionUrl);
      await page.reload();
      expect((await unavailable).status()).toBe(503);
      await page.getByRole("heading", { name: /想法落在纸上/ }).waitFor();
      expect(await start.getAttribute("href")).toBe("/account/register");
    } finally { await browser.close(); }
  });

  it("previews a plan publication and preserves paid snapshots across conflicting releases", async () => {
    const operatorEmail = "plan-operator@example.test";
    const operatorPassword = "isolated plan operator password";
    await operators.provision(operatorEmail, operatorPassword, false);
    const operator = await api.inject({ method: "POST", url: "/api/operations/login", payload: { email: operatorEmail, password: operatorPassword },
      headers: { host: origin.host, origin: origin.origin } });
    expect(operator.statusCode).toBe(200);
    const operatorHeaders = { host: origin.host, origin: origin.origin, cookie: String(operator.headers["set-cookie"]).split(";")[0],
      "x-ruyi-csrf": operator.json().csrf };
    const planId = "snapshot-plan";
    const fields = { name: "Plan snapshot fixture", currency: "CNY", monthly: 2900, annual: 29000, projects: 8, bytes: 81920, reason: "Published terms" };
    const publish = (expectedVersion: number, prices = fields, transport = api) =>
      transport.inject({ method: "POST", url: `/api/operations/plans/${planId}`, headers: operatorHeaders, payload: { ...prices, expectedVersion } });
    expect((await publish(0)).json()).toEqual({ id: planId, version: 1 });
    const accountEmail = "paid-snapshot@example.test";
    expect((await call("POST", "/register", { email: accountEmail, name: "Snapshot member", password })).statusCode).toBe(202);
    expect((await call("POST", "/verify", { token: latestToken(accountEmail, "verify") })).statusCode).toBe(204);
    const member = await login(accountEmail);
    const accountId = (await call("GET", "/session", undefined, member)).json().account.id;
    const paid = await billing.checkout(accountId, { planId, version: 1, cycle: "month", consent: true,
      operationId: randomUUID(), amount: fields.monthly, currency: "CNY" });
    await billing.applyEvent({ eventId: randomUUID(), type: "paid", orderId: paid.orderId, reference: "fixture-payment", mandate: "fixture-renewal",
      amount: fields.monthly, currency: "CNY" });
    const changed = { ...fields, monthly: 3400, projects: 4, bytes: 40000 };
    const contender = await Promise.all([publish(1, changed), publish(1, changed, other)]);
    expect(contender.map(response => response.statusCode).sort()).toEqual([200, 409]);
    expect(contender.find(response => response.statusCode === 409)?.json().error.code).toBe("stale_plan");
    expect(await billing.limits(accountId, first)).toEqual({ projects: fields.projects, bytes: fields.bytes });
    expect((await billing.orders(accountId))[0]).toMatchObject({ plan_version: 1, amount_minor: String(fields.monthly) });

    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      await openPortal(page);
      await page.goto(origin.origin + "/operations/login");
      await page.getByLabel("邮箱", { exact: true }).fill(operatorEmail);
      await page.getByLabel("密码", { exact: true }).fill(operatorPassword);
      await page.getByRole("button", { name: "登录", exact: true }).click();
      await page.waitForURL("**/operations/overview");
      await page.goto(origin.origin + "/operations/plans");
      await page.getByRole("row").filter({ hasText: fields.name }).getByRole("button", { name: "修改套餐" }).click();
      const edit = page.getByRole("dialog", { name: "修改" + fields.name });
      await edit.getByLabel("月付金额（最小货币单位）").fill("3900");
      await edit.getByLabel("发布原因").fill("Verified preview");
      await edit.getByRole("button", { name: "预览发布" }).click();
      const preview = page.getByRole("dialog", { name: "发布套餐新版本？" });
      await preview.getByText(fields.name + " · v3", { exact: true }).waitFor();
      expect(await preview.getByRole("button", { name: "确认发布" }).isDisabled()).toBe(true);
      expect((await billing.plans()).find(plan => plan.id === planId)?.version).toBe(2);
      await preview.getByLabel("我确认不改写既有成交快照。").check();
      await preview.getByRole("button", { name: "确认发布" }).click();
      await page.getByText(fields.name + " · v3 已发布", { exact: true }).waitFor();
      expect((await billing.plans()).find(plan => plan.id === planId)).toMatchObject({ version: 3, monthly: 3900 });
      expect(await billing.limits(accountId, first)).toEqual({ projects: fields.projects, bytes: fields.bytes });
      await page.goto(origin.origin + "/operations/orders?q=" + paid.orderId);
      await page.getByRole("button", { name: "查看详情" }).click();
      await page.getByRole("dialog", { name: "业务订单详情" }).waitFor();
      await page.goto(origin.origin + "/operations/audit");
      const inspected = page.getByRole("row").filter({ hasText: paid.orderId });
      await inspected.getByText("核查订单").waitFor();
      await page.getByRole("link", { name: "仅显示套餐发布记录" }).click();
      await page.getByText("已筛选 · 套餐发布", { exact: true }).waitFor();
      expect(await inspected.count()).toBe(0);
      await page.getByRole("link", { name: "清除筛选" }).click();
      await inspected.getByText("核查订单").waitFor();
    } finally { await browser.close(); }

    const memberKey = (await call("POST", "/keys", { name: "Paid upload fixture" }, member)).json().key;
    const share = await service.create({
      protocolVersion: 1, name: "Entitlement fixture", operationId: randomUUID(), bindingId: randomUUID(),
      invitationCredential: randomBytes(32).toString("hex"),
    }, memberKey);
    const command = (action: string, fields: object) => service.command(memberKey, { protocolVersion: 1, shareId: share.shareId, operationId: randomUUID(), action, ...fields });
    const manifest = { schemaVersion: 1, id: "paid", name: "Paid", devices: [{ id: "desktop", name: "Desktop", width: 1280, height: 800 }],
      pages: [{ id: "home", name: "Home", states: [{ id: "default", name: "Default", entries: { desktop: { path: "index.html" } } }] }] };
    const upload = async (text: string, base?: string) => {
      const files = { "manifest.json": Buffer.from(JSON.stringify(manifest)), "index.html": Buffer.from(`<p>${text}</p>`) };
      const revision = validateHostedRevision({ id: randomUUID(), manifest,
        files: Object.entries(files).map(([path, bytes]) => ({ path, sha256: assetHash(bytes), size: bytes.length })) });
      await command("candidate", { revision, expectedBaseRevision: base });
      const grant = await service.grantUpload(share.shareId, revision.id, memberKey);
      for (const file of Object.values(files)) await service.upload(share.shareId, grant.token, revision.id, assetHash(file), file);
      return revision;
    };
    const current = await upload("Current approved fixture");
    await command("publish", { source: "initial", revisionId: current.id, validationDigest: hostedDigest(current) });
    const candidate = await upload("paid upload ".repeat(1000), current.id);
    const transition = await first.connect();
    try {
      await transition.query("BEGIN");
      await transition.query("SELECT id FROM ruyi_accounts WHERE id=$1 FOR UPDATE", [accountId]);
      await transition.query("UPDATE ruyi_paid_periods SET starts_at=now()-interval '2 days', ends_at=now()-interval '1 day' WHERE order_id=$1", [paid.orderId]);
      const publication = command("publish", { source: "conversation", request: "Test entitlement transition",
        revisionId: candidate.id, expectedBaseRevision: current.id, validationDigest: hostedDigest(candidate) });
      const denied = expect(publication).rejects.toMatchObject({ code: "storage_quota" });
      await transition.query("COMMIT");
      await denied;
    } finally { transition.release(); }
    expect((await service.context(share.shareId, memberKey)).state.activeRevision).toBe(current.id);
  });

  it("settles manual purchases without a mandate and allows a new paid period after expiration", async () => {
    const accountId = randomUUID();
    await first.query("INSERT INTO ruyi_accounts(id,email,display_name,password_digest,verified_at) VALUES($1,$2,'Manual','fixture',now())",
      [accountId, "manual-renewal@example.test"]);
    await first.query(`INSERT INTO ruyi_plans(id,version,name,currency,monthly_minor,annual_minor,project_limit,byte_limit,current)
      VALUES('manual-fixture',1,'Manual fixture','CNY',1000,12000,3,10000,true)`);
    const renewal = vi.fn(async () => {});
    const manual = new HostedBilling(new HostedDatabase(first), {
      manualRenewal: true, checkout: async () => ({ checkoutUrl: "https://payment.example.test/" }),
      renew: renewal, refund: async () => {}, verify: (body, signature) => verifyPaymentEvent(body, signature, callbackKey),
    });
    const buy = () => manual.checkout(accountId, { planId: "manual-fixture", version: 1, cycle: "month", consent: true,
      operationId: randomUUID(), amount: 1000, currency: "CNY" });
    const initial = await buy();
    const event = { type: "paid" as const, eventId: randomUUID(), orderId: initial.orderId, reference: "manual-1", amount: 1000, currency: "CNY" };
    await manual.applyEvent(event);
    await manual.applyEvent(event);
    await manual.applyEvent({ eventId: randomUUID(), type: "payment_failed", orderId: initial.orderId, amount: 1000, currency: "CNY" });
    expect(await manual.membership(accountId)).toMatchObject({ id: initial.orderId, auto_renew: false });
    await expect(manual.renewal(accountId, true)).rejects.toMatchObject({ code: "manual_renewal" });
    await expect(buy()).rejects.toMatchObject({ code: "subscription_active" });
    await first.query("UPDATE ruyi_paid_periods SET starts_at=now()-interval '2 days', ends_at=now()-interval '1 day' WHERE order_id=$1", [initial.orderId]);
    await manual.renewDue();
    expect(renewal).not.toHaveBeenCalled();
    const next = await buy();
    expect(next.orderId).not.toBe(initial.orderId);
    await manual.applyEvent({ ...event, eventId: randomUUID(), orderId: next.orderId, reference: "manual-2" });
    expect(await manual.membership(accountId)).toMatchObject({ id: next.orderId, auto_renew: false });
    expect((await manual.orders(accountId)).map(row => row.status)).toEqual(["paid", "paid"]);
  });

  it("restricts website checkout and payment resumption to the configured verified account", async () => {
    const email = "checkout-acceptance@example.test";
    const ordinaryEmail = "checkout-ordinary@example.test";
    await first.query(
      `INSERT INTO ruyi_accounts(id,email,display_name,password_digest,verified_at)
        VALUES($1,$2,'Checkout acceptance',$3,now()), ($4,$5,'Ordinary member',$3,now())`,
      [checkoutAccountId, email, await passwordDigest(password), randomUUID(), ordinaryEmail]);
    await first.query(`INSERT INTO ruyi_plans(id,version,name,currency,monthly_minor,annual_minor,project_limit,byte_limit,current)
      VALUES('acceptance',1,'Acceptance','CNY',500,5000,20,10000,true)`);
    const tester = await login(email, password, restricted);
    const ordinary = await login(ordinaryEmail, password, restricted);
    const headers = (auth?: typeof tester) => ({host: origin.host, origin: origin.origin,
      ...(auth && {cookie: auth.cookie, "x-ruyi-csrf": auth.csrf})});
    const options = (auth?: typeof tester) => restricted.inject({method: "GET", url: "/api/billing/purchase-options", headers: headers(auth)});
    expect((await options()).json().salesEnabled).toBe(false);
    const privateOptions = await options(tester);
    expect(privateOptions.json().salesEnabled).toBe(true);
    expect(privateOptions.headers["cache-control"]).toBe("private, no-store");
    expect((await options(ordinary)).json().salesEnabled).toBe(false);
    const payload = {planId: "acceptance", version: 1, cycle: "month", amount: 500, currency: "CNY",
      consent: true, operationId: randomUUID()};
    const checkout = (auth: typeof tester) => restricted.inject({method: "POST", url: "/api/billing/checkout", headers: headers(auth), payload});
    expect((await checkout(ordinary)).statusCode).toBe(503);
    const created = await checkout(tester);
    expect(created.statusCode).toBe(200);
    const resume = (auth: typeof tester) => restricted.inject({method: "POST",
      url: "/api/billing/orders/" + created.json().orderId + "/checkout", headers: headers(auth)});
    expect((await resume(ordinary)).statusCode).toBe(503);
    expect((await resume(tester)).json()).toEqual(created.json());
  });

  it("retries interrupted payment and refund reconciliation without applying either twice", async () => {
    const accountId = randomUUID();
    await first.query("INSERT INTO ruyi_accounts(id,email,display_name,password_digest,verified_at) VALUES($1,$2,'Reconciliation','fixture',now())",
      [accountId, "reconciliation@example.test"]);
    await first.query(`INSERT INTO ruyi_plans(id,version,name,currency,monthly_minor,annual_minor,project_limit,byte_limit,current)
      VALUES('reconciliation',1,'Reconciliation','CNY',500,5000,20,10000,true)`);
    const reference = "test-alipay-reference";
    const queryCharge = vi.fn(async (charge: {orderId: string; amount: number; currency: string}) => ({
      ...charge, type: "paid" as const, reference, eventId: "reconciled-charge",
    })).mockRejectedValueOnce(new Error("simulated payment query interruption"));
    const queryRefund = vi.fn(async (refund: {orderId: string; amount: number; currency: string; refundId: string}) => ({
      ...refund, type: "refunded" as const, reference, eventId: "reconciled-refund",
    })).mockRejectedValueOnce(new Error("simulated refund query interruption"));
    const reconciler = new HostedBilling(new HostedDatabase(first), {
      manualRenewal: true, checkout: async () => ({checkoutUrl: "https://payment.example.test/"}),
      renew: async () => {}, refund: async () => {},
      verify: (body, signature) => verifyPaymentEvent(body, signature, callbackKey),
      queryCharge: async charge => charge.orderId === targetOrderId ? queryCharge(charge) : undefined,
      queryRefund: async refund => refund.orderId === targetOrderId ? queryRefund(refund) : undefined,
    });
    const {orderId: targetOrderId} = await reconciler.checkout(accountId, {
      planId: "reconciliation", version: 1, cycle: "month", amount: 500, currency: "CNY", consent: true, operationId: randomUUID(),
    });
    await reconciler.reconcilePayments();
    expect(await reconciler.limits(accountId, first)).toBeUndefined();
    await reconciler.reconcilePayments();
    await reconciler.reconcilePayments();
    expect(await reconciler.limits(accountId, first)).toEqual({projects: 20, bytes: 10000});
    expect(queryCharge).toHaveBeenCalledTimes(2);
    const refund = await reconciler.requestRefund(accountId, targetOrderId, "Reconciliation test");
    await first.query("UPDATE ruyi_refunds SET status='processing' WHERE id=$1", [refund.id]);
    await reconciler.reconcilePayments();
    expect(await reconciler.limits(accountId, first)).toBeDefined();
    await reconciler.reconcilePayments();
    await reconciler.reconcilePayments();
    expect(queryRefund).toHaveBeenCalledTimes(2);
    expect(await reconciler.limits(accountId, first)).toBeUndefined();
    expect((await reconciler.orders(accountId))[0].refund_status).toBe("refunded");
    expect((await first.query("SELECT count(*)::int AS count FROM ruyi_paid_periods WHERE order_id=$1", [targetOrderId])).rows[0].count).toBe(1);
  });
});
