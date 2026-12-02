import { publicationSummary } from "../../../../packages/shared/src/contracts/publication.js";
import Fastify from "fastify";
import type { IncomingMessage } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";
import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual, randomUUID } from "node:crypto";
import { z } from "zod";
import { localSynchronization } from "./synchronization.js";
import { HostedService, type HostedCredential } from "./service.js";
import { assetHash } from "../../../../packages/shared/src/hosted/assets.js";
import { projectHostedComments } from "../../../../packages/shared/src/hosted/feedback.js";
import { cursorSchema, hostedId } from "../../../../packages/shared/src/contracts/hosted.js";
import { BRAND } from "../../../../packages/shared/src/contracts/brand.js";
import { internalSitePath, legacyPageTarget } from "../../../../packages/shared/src/contracts/site-routes.js";
import { HOSTED_PREVIEW_QUERY, routedUrl } from "../../../../packages/shared/src/contracts/urls.js";
import { combinations } from "../../../../packages/shared/src/contracts/catalog.js";
import { ensure } from "../../../../packages/shared/src/core/errors.js";
import { accountCookie, registerAccountRoutes } from "./accounts/http.js";
import { matchesCsrf } from "./accounts/credentials.js";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { HostedAccounts } from "./accounts/service.js";
import { gatewayHtml, gatewayJavaScript, gatewayCss } from "../../../../packages/shared/src/server/preview/gateway.js";
import { readWebsiteDemoAsset, websiteDemoContext, websiteDemoId, websiteDemoRevision } from "./website-demo.js";

import { SandboxPaymentProvider } from "./billing/payment.js";
import { registerBillingHttp } from "./billing/http.js";
import type { HostedBilling } from "./billing/service.js";
import type { HostedOperators } from "./billing/operators.js";

const root = fileURLToPath(
  existsSync(new URL("../../package.json", import.meta.url))
    ? new URL("../../", import.meta.url)
    : new URL("../../../../../", import.meta.url),
);
const mime: Record<string, string> = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif", ".woff": "font/woff", ".woff2": "font/woff2", ".ico": "image/x-icon", ".mp4": "video/mp4", ".webm": "video/webm" };
type Ticket = { shareId: string; actorId: string; credentialHash: string; revisionId: string; until: number; accountSession?: string };
export type HostedHttpOptions = { workspaceOrigin: string; siteRoutes?: "prefixed" | "sections"; previewDomain: string; previewPrefix?: string; signingKey: string; tls?: { cert: string; key: string }; cleanupEnabled?: boolean; accounts?: HostedAccounts; trustedProxies?: string[]; billing?: HostedBilling; operators?: HostedOperators; hostOnlySessions?: boolean };
export function hostedHttp(service: HostedService, options: HostedHttpOptions) {
  ensure(options.signingKey.length >= 32, "invalid_config", "Preview signing key must contain at least 32 characters");
  const origin = new URL(options.workspaceOrigin);
  const accountOrigin = options.hostOnlySessions ? new URL(origin.origin) : origin;
  const prefix = origin.pathname.replace(/\/$/, "");
  ensure((!prefix || /^(\/[a-z0-9][a-z0-9-]*)+$/.test(prefix)) && !origin.search && !origin.hash,
    "invalid_config", "Invalid hosted workspace base path");
  const sections = options.siteRoutes === "sections";
  const app = Fastify({
    logger: false, bodyLimit: 20 * 1024 * 1024, trustProxy: options.trustedProxies ?? false,
    ...(options.tls ? { https: options.tls } : {}),
    rewriteUrl: sections ? (request: IncomingMessage) => {
      const url = request.url ?? "/";
      return request.headers.host === origin.host ? internalSitePath(url, prefix) : url;
    } : undefined,
  });
  const previewPrefix = options.previewPrefix ?? "";
  ensure(!previewPrefix || /^[a-z0-9][a-z0-9-]{0,24}-$/.test(previewPrefix), "invalid_config", "Invalid preview DNS prefix");
  const streams = new Set<import("node:http").ServerResponse>();
  let cleanupRunning = false;
  const rate = new Map<string, { count: number; until: number }>();
  const bearer = (req: { headers: Record<string, any> }) => String(req.headers.authorization ?? "").replace(/^Bearer /, "");
  const accessCredential = (req: FastifyRequest): HostedCredential => {
    const value = bearer(req), session = options.accounts && accountCookie(req, accountOrigin);
    if (!session) return value;
    if (req.method !== "GET" && req.method !== "HEAD") {
      const csrf = req.headers["x-ruyi-csrf"];
      if (req.headers.origin !== origin.origin || typeof csrf !== "string" || !matchesCsrf(session, csrf)) return value;
    }
    return { bearer: value, session };
  };
  const sessionEncryptionKey = createHmac("sha256", options.signingKey).update("ruyi-preview-session-v1").digest();
  const sealSession = (id: string) => {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", sessionEncryptionKey, iv);
    const bytes = Buffer.concat([cipher.update(id, "utf8"), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), bytes]).toString("base64url");
  };
  const openSession = (token: string) => {
    const bytes = Buffer.from(token, "base64url");
    const decipher = createDecipheriv("aes-256-gcm", sessionEncryptionKey, bytes.subarray(0, 12));
    decipher.setAuthTag(bytes.subarray(12, 28));
    return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString("utf8");
  };
  const sign = (ticket: Ticket) => {
    const payload = Buffer.from(JSON.stringify(ticket)).toString("base64url");
    return `${payload}.${createHmac("sha256", options.signingKey).update(payload).digest("base64url")}`;
  };
  const verify = (value: string): Ticket => {
    const [payload, signature] = value.split(".");
    ensure(payload && signature, "unauthorized", "Preview access is missing", 401);
    const expected = createHmac("sha256", options.signingKey).update(payload).digest();
    const actual = Buffer.from(signature, "base64url");
    ensure(actual.length === expected.length && timingSafeEqual(actual, expected), "unauthorized", "Invalid preview access", 401);
    const ticket = JSON.parse(Buffer.from(payload, "base64url").toString()) as Ticket;
    hostedId.parse(ticket.shareId); hostedId.parse(ticket.revisionId);
    ensure(ticket.until > Date.now(), "preview_expired", "Preview access expired; refresh the workspace", 401);
    return ticket;
  };
  const previewHost = (id: string) => `${previewPrefix}${id}.${options.previewDomain}`;
  const previewAuthority = (id: string) => `${previewHost(id)}${origin.port ? `:${origin.port}` : ""}`;
  const previewOrigin = (id: string) => `${origin.protocol}//${previewHost(id)}${origin.port ? `:${origin.port}` : ""}`;
  const demoDirectory = path.join(root, "dist/website-demo");
  const demoContext = () => websiteDemoContext(demoDirectory, `${previewOrigin(websiteDemoId)}/`);
  async function sendPreviewAsset(reply: FastifyReply, file: string, bytes: Uint8Array, base: string, sessionId: string) {
    const ext = path.extname(file).toLowerCase();
    let body: string | Buffer = Buffer.from(bytes);
    if (ext === ".html") {
      const config = JSON.stringify({ origin: origin.origin, sessionId }).replaceAll("<", "\\u003c");
      const bridge = await readFile(path.join(root, "dist/bridge/bridge.js"), "utf8");
      const injection = `<script>window.${BRAND.configGlobal}=${config}</script><script>${bridge.replaceAll("</script", "<\\/script")}</script>`;
      const source = body.toString();
      body = gatewayHtml(source.includes("</head>") ? source.replace("</head>", `${injection}</head>`) : injection + source, base);
    } else if (ext === ".js" || ext === ".mjs") body = gatewayJavaScript(body.toString(), base);
    else if (ext === ".css") body = gatewayCss(body.toString(), base);
    return reply.type(mime[ext] ?? "application/octet-stream").send(body);
  }
  const command = (req: any, shareId: string, action: string, fields: object) => service.command(accessCredential(req), { ...fields, protocolVersion: 1, shareId, operationId: req.headers["idempotency-key"] ?? randomUUID(), action });
  app.setErrorHandler((error: any, _req, reply) => {
    const status = error.status ?? error.statusCode ?? (error instanceof z.ZodError ? 400 : 500);
    reply.status(status).send({ error: { code: error.code ?? "invalid_request", message: status >= 500 ? "托管服务暂时不可用，请重试。" : error.message, ...(status < 500 && error.details && { details: error.details }) } });
  });
  app.addHook("onRequest", async (req, reply) => {
    reply.header("Cache-Control", "no-store").header("Referrer-Policy", "no-referrer").header("X-Content-Type-Options", "nosniff");
    const isWorkspace = req.headers.host === origin.host;
    if (req.url.startsWith("/health")) return;
    const authority = req.headers.host ?? "";
    const suffix = `.${options.previewDomain}${origin.port ? `:${origin.port}` : ""}`;
    const preview = authority.startsWith(previewPrefix) && authority.endsWith(suffix)
      && hostedId.safeParse(authority.slice(previewPrefix.length, -suffix.length)).success;
    ensure(isWorkspace || preview, "invalid_host", "Host not allowed", 403);
    if (isWorkspace) {
      ensure(!req.headers.origin || req.headers.origin === origin.origin, "invalid_origin", "Origin not allowed", 403);
      if (sections && (req.method === "GET" || req.method === "HEAD")) {
        const canonical = legacyPageTarget(req.originalUrl, prefix);
        if (canonical) return reply.redirect(canonical, 308);
      }
      reply.header("Content-Security-Policy", `default-src 'self'; img-src 'self' data:; frame-src ${origin.protocol}//*.${options.previewDomain}${origin.port ? `:${origin.port}` : ""}; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'`);
    } else {
      ensure(["GET", "HEAD", "OPTIONS"].includes(req.method), "forbidden", "Preview is read only", 403);
      ensure(!req.url.startsWith("/api/"), "forbidden", "Management API is unavailable on preview origins", 403);
      // Anonymous CORS is necessary for modules in opaque sandboxed frames.
      reply.header("Access-Control-Allow-Origin", "*").header("Content-Security-Policy", "sandbox allow-scripts allow-same-origin allow-forms allow-modals; frame-ancestors " + origin.origin);
    }
    if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) {
      const key = req.ip, now = Date.now();
      for (const [k, v] of rate) if (v.until <= now) rate.delete(k);
      const value = rate.get(key) ?? { count: 0, until: now + 60000 };
      value.count++; rate.set(key, value);
      ensure(value.count <= 300, "rate_limited", "请求过于频繁，请稍后重试。", 429);
    }
  });
  app.addContentTypeParser("application/octet-stream", { parseAs: "buffer" }, (_req, body, done) => done(null, body));
  app.get("/health/live", () => ({ status: "ok" }));
  app.get("/health/ready", async () => { await service.db.pool.query("SELECT 1"); await service.assets.health?.(); return { status: "ok" }; });
  if (options.accounts) registerAccountRoutes(app, options.accounts, accountOrigin, service.projects, (token, id, discard) => service.deleteProject(token, id, discard));
  if (options.accounts && service.projects) {
    const freeQuota = service.projects.freeQuota();
    app.get("/api/billing/free-quota", () => freeQuota);
  }
  if (!options.accounts) app.get("/api/account/session", async (_req, reply) => reply.status(204).send());
  if (options.accounts && options.billing && options.operators) registerBillingHttp(app, accountOrigin, options.accounts, options.billing, options.operators);
  app.post("/api/shares", req => {
    ensure(!options.accounts || service.projects, "hosting_disabled", "托管项目配置未完成。", 503);
    return service.create(req.body, bearer(req));
  });
  app.post<{ Params: { id: string } }>("/api/shares/:id/join", req => service.join(req.params.id, bearer(req), req.body));
  app.get<{ Params: { id: string } }>("/api/shares/:id/snapshot", req => service.context(req.params.id, accessCredential(req)));
  app.get<{ Params: { id: string; operation: string } }>("/api/shares/:id/operations/:operation", async req => {
    await service.assertOpen(req.params.id);
    const row = await service.db.read(req.params.id), { actor } = await service.access(row, accessCredential(req));
    ensure(actor.role === "owner", "forbidden", "Owner only", 403);
    const value = row.state!.operations[assetHash(`${actor.id}:${req.params.operation}`)];
    return value ? { found: true, result: value.result } : { found: false };
  });
  app.post<{ Params: { id: string } }>("/api/shares/:id/commands", req => {
    ensure((req.body as any)?.shareId === req.params.id, "share_mismatch", "Command belongs to another share");
    return service.command(accessCredential(req), req.body);
  });
  app.post<{ Params: { id: string; revision: string } }>("/api/shares/:id/uploads/:revision/credential", req =>
    service.grantUpload(req.params.id, hostedId.parse(req.params.revision), accessCredential(req)));
  app.put<{ Params: { id: string; revision: string; digest: string } }>("/api/shares/:id/assets/:revision/:digest", async req => {
    await service.upload(req.params.id, accessCredential(req), req.params.revision, req.params.digest, req.body as Buffer);
    return { uploaded: true };
  });
  app.post<{ Params: { id: string } }>("/api/shares/:id/synchronization", req => {
    const body = z.strictObject({ cursor: cursorSchema }).parse(req.body);
    return service.acknowledgeSynchronization(req.params.id, accessCredential(req), body.cursor);
  });
  const eventStream = async (req: any, reply: any) => {
    let cursor = cursorSchema.parse(Number(req.query.cursor ?? 0));
    await service.context(req.params.id, accessCredential(req));
    reply.hijack(); const out = reply.raw; streams.add(out);
    out.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store" });
    let running = false;
    const tick = async () => {
      if (running || out.destroyed) return;
      running = true;
      try {
        // Reauthenticate on every tick so revocation also terminates subscriptions.
        const snapshot = await service.context(req.params.id, accessCredential(req));
        const events = await service.db.events(req.params.id, cursor);
        const resyncRequired = cursor > snapshot.cursor || (cursor < snapshot.cursor && (!events.length || events[0].cursor > cursor + 1));
        const nextCursor = resyncRequired ? snapshot.cursor : events.at(-1)?.cursor ?? cursor;
        out.write(`data: ${JSON.stringify({ events, nextCursor, resyncRequired, activity: snapshot.state.batches.some(b => b.status === "processing") ? "working" : "idle", ...(snapshot.actor.role === "owner" ? { localSync: localSynchronization(snapshot.state) } : {}) })}\n\n`);
        cursor = nextCursor;
      } catch { out.end(); }
      finally { running = false; }
    };
    const timer = setInterval(() => { void tick(); }, 500);
    out.on("close", () => { clearInterval(timer); streams.delete(out); });
    void tick();
  };
  app.get("/api/shares/:id/events", eventStream);
  app.get("/api/sessions/:id/events", eventStream);

  app.get("/api/preview/context", demoContext);
  app.get<{ Params: { revision: string } }>("/api/preview/revisions/:revision", async req => {
    ensure(req.params.revision === websiteDemoRevision, "not_found", "版本不存在。", 404);
    return (await demoContext()).revision;
  });

  // Adapter lets hosted review reuse the existing accessible local workspace.
  app.get<{ Params: { id: string } }>("/api/sessions/:id/context", async req => {
    const { snapshot, access } = await service.contextWithAccess(req.params.id, accessCredential(req));
    ensure(!access.keyId, "web_session_required", "请使用网站会话打开评审工作区。", 403);
    const state = snapshot.state;
    const revision = state.revisions.find(r => r.id === state.activeRevision);
    ensure(revision, "not_published", "设计稿尚未发布，请稍后重试。", 409);
    const ticket = sign({ shareId: snapshot.shareId, actorId: snapshot.actor.id, credentialHash: assetHash(bearer(req)), revisionId: revision.id, until: Date.now() + 3600000, ...(access.sessionId && { accountSession: sealSession(access.sessionId) }) });
    const comments = projectHostedComments(state);
    return { sessionId: snapshot.shareId, revision: { ...revision, mode: "reload" }, comments, cursor: snapshot.cursor,
      history: state.revisions.filter(r => r.status === "published" || r.status === "expired" && r.source !== undefined).map(({ id, created, status, source, request }) => ({ id, created, status, source, summary: publicationSummary({ source, request }) })),
      batches: state.batches.map(b => ({ ...b, items: b.items.map(i => ({ id: i.request.id })) })),
      hosted: { actor: snapshot.actor, members: state.members, ...(snapshot.actor.role === "owner" ? { localSync: localSynchronization(state) } : {}) },
      previewBase: `${previewOrigin(snapshot.shareId)}/?${HOSTED_PREVIEW_QUERY}=${encodeURIComponent(ticket)}`, previewSandboxed: false };
  });
  app.get<{ Params: { id: string; revision: string } }>("/api/sessions/:id/revisions/:revision", async req => {
    const context = await service.context(req.params.id, accessCredential(req));
    const revision = context.state.revisions.find(r => r.id === req.params.revision && r.status !== "candidate");
    ensure(revision, "not_found", "版本不存在。", 404);
    ensure(revision.status !== "expired", "revision_expired", "该历史版本已过期，相关验收版本的归档评论会清理，进行中需求继续保留。", 410);
    return revision;
  });
  app.post<{ Params: { id: string } }>("/api/sessions/:id/comments", req => command(req, req.params.id, "request", req.body as object));
  app.patch<{ Params: { id: string; request: string } }>("/api/sessions/:id/comments/:request", async req => {
    const snapshot = await service.context(req.params.id, accessCredential(req));
    const request = snapshot.state.requests.find(r => r.id === req.params.request);
    ensure(request, "not_found", "需求不存在。", 404);
    return command(req, req.params.id, "edit", { ...(req.body as object), messageId: request.messageId });
  });
  app.delete<{ Params: { id: string; request: string } }>("/api/sessions/:id/comments/:request", req => command(req, req.params.id, "delete", { requestId: req.params.request }));
  app.post<{ Params: { id: string; request: string } }>("/api/sessions/:id/comments/:request/review", async req => {
    const snapshot = await service.context(req.params.id, accessCredential(req));
    const request = snapshot.state.requests.find(r => r.id === req.params.request);
    ensure(request, "not_found", "需求不存在。", 404);
    const body = z.object({ action: z.enum(["reply", "resolve", "reopen"]), message: z.string().optional(), intent: z.enum(["discussion", "change"]).optional(), resultId: hostedId.optional() }).parse(req.body);
    if (body.action === "reply") return command(req, req.params.id, "reply", { discussionId: request.discussionId, requestId: request.id, text: body.message, intent: body.intent ?? "discussion" });
    if (body.action === "resolve") return command(req, req.params.id, "accept", { requestId: request.id, resultId: body.resultId });
    return command(req, req.params.id, "reopen", { requestId: request.id });
  });

  app.get("/*", async (req, reply) => {
    const url = new URL(req.url, options.workspaceOrigin);
    if (req.headers.host === previewAuthority(websiteDemoId)) {
      const asset = url.pathname.match(/^\/r\/([^/]+)\/(.+)$/);
      ensure(asset?.[1] === websiteDemoRevision, "not_found", "Resource not found", 404);
      const file = asset[2];
      const bytes = await readWebsiteDemoAsset(demoDirectory, file);
      return sendPreviewAsset(reply, file, bytes, `${previewOrigin(websiteDemoId)}/r/${websiteDemoRevision}/${file}`, websiteDemoId);
    }
    if (req.headers.host !== origin.host) {
      const ticket = verify(url.searchParams.get(HOSTED_PREVIEW_QUERY) ?? "");
      await service.assertOpen(ticket.shareId);
      ensure(req.headers.host === previewAuthority(ticket.shareId), "forbidden", "Preview belongs to another share", 403);
      const row = await service.db.read(ticket.shareId);
      ensure(row.status === "active" && row.state, "share_closed", "分享已结束。", 410);
      const allowed = ticket.accountSession ? await service.accountPreviewAllowed(row, openSession(ticket.accountSession), ticket.actorId)
        : ticket.actorId === "visitor" ? row.state.invitationHash === ticket.credentialHash
        : ticket.actorId === "owner" ? !row.project_id && row.state.ownerHash === ticket.credentialHash
        : row.state.members.some(m => m.id === ticket.actorId && !m.accountId && !m.revoked && m.credentialHash === ticket.credentialHash);
      ensure(allowed, "unauthorized", "Preview access revoked", 401);
      const matched = url.pathname.match(/^\/r\/([^/]+)\/(.*)$/);
      const revisionId = matched?.[1] ?? ticket.revisionId;
      // History uses a new ticket from the context endpoint, scoped by published revision below.
      const file = decodeURIComponent(matched?.[2] ?? url.pathname.slice(1));
      const revision = row.state.revisions.find(r => r.id === revisionId && r.status === "published");
      ensure(revision, "revision_expired", "历史版本已过期。", 410);
      if (sections && url.pathname === "/") {
        const entry = combinations(revision.manifest)[0]?.entry;
        ensure(entry, "not_found", "Preview has no published entry", 404);
        const destination = routedUrl(url.href, `r/${revision.id}/${entry.path}`);
        for (const [key, value] of Object.entries(entry.query ?? {})) destination.searchParams.set(key, value);
        destination.searchParams.set(HOSTED_PREVIEW_QUERY, url.searchParams.get(HOSTED_PREVIEW_QUERY)!);
        destination.hash = entry.hash ?? "";
        return reply.redirect(destination.pathname + destination.search + destination.hash, 302);
      }
      const asset = revision.files.find(f => f.path === file);
      ensure(asset, "not_found", "Resource not found", 404);
      const bytes = await service.assets.get(`${ticket.shareId}/${revision.id}/${asset.sha256}`);
      const resourceTicket = sign({ ...ticket, revisionId: revision.id });
      const base = `${previewOrigin(ticket.shareId)}/r/${revision.id}/${file}?${HOSTED_PREVIEW_QUERY}=${encodeURIComponent(resourceTicket)}`;
      return sendPreviewAsset(reply, file, bytes, base, ticket.shareId);
    }
    if (url.pathname === "/preview") return reply.redirect(`${prefix}/preview/`, 308);
    const demo = url.pathname === "/preview/";
    const isPortal = options.accounts && (url.pathname === "/" && !url.searchParams.has("session") ||
      url.pathname === "/guide" || url.pathname.startsWith("/account/") || url.pathname.startsWith("/console/") || url.pathname.startsWith("/operations/") || url.pathname === "/pricing" ||
      options.billing?.provider instanceof SandboxPaymentProvider && url.pathname.startsWith("/sandbox-payment/"));
    const relative = isPortal ? "portal.html" : demo || url.pathname === "/" ? "index.html" : decodeURIComponent(url.pathname.slice(1));
    ensure(!relative.includes("..") && !relative.includes("\\") && !relative.includes("\0"), "invalid_path", "Invalid path");
    const file = path.join(root, "dist/workspace", relative);
    const contentType = mime[path.extname(file)] ?? "application/octet-stream";
    const bytes = await readFile(file);
    if ((prefix || sections || demo) && (relative === "portal.html" || relative === "index.html")) {
      const html = bytes.toString().replace(/((?:src|href)=")\/(?=[^/])/g, `$1${prefix}/`)
        .replace("</head>", `<meta name="ruyi-workspace-prefix" content="${prefix}">${sections ? '<meta name="ruyi-site-routes" content="sections">' : ""}${demo ? `<meta name="ruyi-website-demo" content="${websiteDemoId}">` : ""}</head>`);
      return reply.type(contentType).send(html);
    }
    return reply.type(contentType).send(bytes);
  });
  const cleanup = setInterval(async () => {
    if (options.cleanupEnabled === false) return;
    if (cleanupRunning) return;
    cleanupRunning = true;
    try { await service.cleanup(); } catch { /* Durable tasks retry; no user content enters logs. */ }
    finally { cleanupRunning = false; }
  }, 1000);
  cleanup.unref();
  app.addHook("preClose", async () => { for (const stream of streams) stream.end(); });
  app.addHook("onClose", async () => { clearInterval(cleanup); for (const stream of streams) stream.end(); });
  return app;
}
