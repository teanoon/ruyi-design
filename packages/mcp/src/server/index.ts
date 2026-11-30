import { publicationSummary } from "../../../shared/src/contracts/publication.js";
import type { PublicationInput } from "../../../shared/src/contracts/publication.js";
import { BRAND } from "../../../shared/src/contracts/brand.js";
import Fastify, { type FastifyInstance } from "fastify";
import { readFile } from "node:fs/promises";
import { packageRoot } from "../package-root.js";
import path from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { ReviewSession } from "../core/sessions/index.js";
import { ensure, ReviewError } from "../../../shared/src/core/errors.js";
import { safeFile } from "../../../shared/src/core/catalog/index.js";
import { targetSchema } from "../../../shared/src/contracts/catalog.js";
import type { Revision } from "../core/revisions/index.js";
import type { Batch } from "../core/feedback/index.js";
import { validateRequest } from "./security/index.js";
import { validateRevision } from "./preview/validate.js";
import { previewHtmlCacheParam, routedUrl } from "../../../shared/src/contracts/urls.js";
import { runtime } from "../core/runtime.js";
import { hostedServiceAvailable } from "../contracts/hosted-service.js";
import { HostedConnection } from "../hosted/client.js";
import {
  gatewayHtml,
  gatewayJavaScript,
  gatewayCss,
} from "../../../shared/src/server/preview/gateway.js";

const mime: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".ico": "image/x-icon",
};
const cacheablePreviewExtensions = new Set([
  ".css", ".js", ".mjs", ".woff", ".woff2", ".ttf",
  ".svg", ".png", ".jpg", ".jpeg", ".webp", ".gif", ".ico",
]);
const immutablePreviewCache = "private, max-age=3600, immutable";
const publishedHtmlCache = "private, max-age=60, must-revalidate";
export const startSchema = z.object({
  projectRoot: z.string(),
  designRoot: z.string(),
  dataRoot: z.string().optional(),
  host: z.string().default("127.0.0.1"),
  port: z.number().int().min(0).max(65535).default(0),
  previewPort: z.number().int().min(0).max(65535).default(0),
  publicBaseUrl: z.url().optional(),
  previewBaseUrl: z.url().optional(),
  share: z.boolean().optional(),
}).strict();
export type StartOptions = z.infer<typeof startSchema>;
export class ReviewServer {
  control: FastifyInstance;
  preview: FastifyInstance;
  token = randomBytes(32).toString("hex");
  private readonly previewHtmlCacheScope = randomBytes(16).toString("hex");
  private bridgeAsset?: Promise<{ body: Buffer; version: string }>;
  base = "";
  previewBase = "";
  internalBase = "";
  internalPreviewBase = "";
  gatewayPreview = false;
  candidates = new Map<string, Revision>();
  streams = new Set<import("node:http").ServerResponse>();
  private constructor(public session: ReviewSession) {
    this.control = Fastify({ logger: false, bodyLimit: 256 * 1024 });
    this.preview = Fastify({ logger: false });
  }
  static async start(options: StartOptions) {
    const s = await ReviewSession.open(
      options.projectRoot,
      options.designRoot,
      options.dataRoot,
    );
    const server = new ReviewServer(s);
    try {
      await server.listen(options);
      if (options.share) await server.createShare();
      return server;
    } catch (e) {
      await server.close();
      throw e;
    }
  }
  info() {
    const review = routedUrl(this.base, "");
    review.searchParams.set("session", this.session.id);
    review.hash = `token=${this.token}`;
    return {
      sessionId: this.session.id,
      reviewUrl: review.href,
      previewUrl: this.previewBase,
      revisionId: this.session.active()!.id,
      guideUri: BRAND.guideUri,
      runtime,
      ...(this.session.hosted ? { sharing: this.session.hosted.info() } : {}),
    };
  }
  context() {
    const snapshot = this.session.hosted?.ready ? this.session.hosted.mirror.snapshot() : undefined;
    const local = this.session.store.all<Revision>("revision");
    const localIds = new Set(local.map(revision => revision.id));
    const history: { id: string; created: number; status: string; source?: Revision["source"] | "initial" | "sync"; summary: string }[] =
      local.map(({ id, created, source, request }) => ({
        id, created, status: "published", source, summary: publicationSummary({ source, request }),
      }));
    for (const revision of snapshot?.state.revisions ?? []) {
      if (localIds.has(revision.id) || (revision.status !== "published" && !(revision.status === "expired" && revision.source))) continue;
      const { id, created, status, source, request } = revision;
      history.push({ id, created, status, source, summary: publicationSummary({ source, request }) });
    }
    return { ...this.session.context(), runtime, hostingAvailable: hostedServiceAvailable(), history,
      ...(snapshot ? { hosted: { actor: { id: "owner", name: "发起人", role: "owner" }, members: snapshot.state.members } } : {}) };
  }
  async createShare() {
    ensure(!this.session.sharingSetup && !this.session.publishing, "sharing_in_progress", "Wait for the current sharing or publication operation", 409);
    this.session.hosted ??= new HostedConnection(this.session);
    if (!this.session.hosted.ready) ensure(!this.session.store.all<Batch>("batch").some(batch => ["queued", "processing"].includes(batch.status)), "batch_active", "Finish or release local feedback before sharing", 409);
    this.session.sharingSetup = !this.session.hosted.ready;
    try { return await this.session.hosted.create(revision => validateRevision(revision, this.internalPreviewBase)); }
    finally { this.session.sharingSetup = false; }
  }
  private loadBridge() {
    this.bridgeAsset ??= readFile(path.join(packageRoot, "dist/bridge/bridge.js"))
      .then((body) => ({ body, version: createHash("sha256").update(body).digest("hex") }))
      .catch((error) => {
        this.bridgeAsset = undefined;
        throw error;
      });
    return this.bridgeAsset;
  }
  private async listen(o: StartOptions) {
    // A port-selecting gateway has one browser origin and one sticky upstream.
    // Keep all its traffic on the workspace port; opaque frames isolate scripts.
    this.gatewayPreview =
      !!o.publicBaseUrl &&
      new URL(o.publicBaseUrl).searchParams.has("port") &&
      !o.previewBaseUrl;
    const errors = (err: any, _req: any, reply: any) =>
      reply.header("Cache-Control", "no-store").status(err.status ?? err.statusCode ?? 400).send({
        error: { code: err.code ?? "invalid_request", message: err.message, ...(err.details ? { details: err.details } : {}) },
      });
    this.control.setErrorHandler(errors);
    this.preview.setErrorHandler(errors);
    this.preview.addHook("onRequest", async (req, reply) => {
      if (this.previewBase) {
        ensure(
          [this.previewBase, this.internalPreviewBase]
            .filter(Boolean)
            .some((base) => new URL(base).host === req.headers.host),
          "invalid_host",
          "Invalid preview host",
          403,
        );
      }
      reply.header("Cache-Control", "no-store");
      reply.header("Referrer-Policy", "no-referrer");
    });
    this.preview.get("/bridge.js", async (req, reply) => {
      const { body, version } = await this.loadBridge();
      if (new URL(req.url, this.internalPreviewBase).searchParams.get("v") === version)
        reply.header("Cache-Control", immutablePreviewCache);
      return reply.type("text/javascript").send(body);
    });
    this.preview.get("/r/:revision/*", async (req, reply) => {
      // Only requests multiplexed through the public gateway need URL rewriting.
      // Internal candidate validation must load resources from the local listener.
      const gatewayRequest = this.gatewayPreview &&
        req.headers["x-ruyi-design-gateway-preview"] === "1";
      const params = req.params as { revision: string; "*": string };
      ensure(
        /^[\w-]+$/.test(params.revision),
        "invalid_revision",
        "Invalid revision",
      );
      const published = this.session.store.get<Revision>("revision", params.revision);
      ensure(published || this.candidates.has(params.revision), "not_found", "Revision not found", 404);
      const root = path.join(
        this.session.dataRoot,
        "revisions",
        params.revision,
      );
      const file = await safeFile(root, params["*"]);
      const ext = path.extname(file);
      let body: Buffer | string = await readFile(file);
      if (ext === ".html") {
        let html = body.toString();
        const config = JSON.stringify({
          origin: new URL(this.base).origin,
          sessionId: this.session.id,
          previewHtmlCacheScope: this.previewHtmlCacheScope,
        }).replaceAll("<", "\\u003c");
        const { version } = await this.loadBridge();
        const bridgePath = gatewayRequest
          ? "/_preview/bridge.js"
          : "/bridge.js";
        const injection = `<script>window.${BRAND.configGlobal}=${config}</script><script src="${bridgePath}?v=${version}"></script>`;
        body = html.includes("</head>")
          ? html.replace("</head>", `${injection}</head>`)
          : injection + html;
      }
      if (gatewayRequest) {
        const publicUrl = routedUrl(
          this.previewBase,
          req.url.replace(/^\//, ""),
        ).href;
        if (ext === ".html") body = gatewayHtml(String(body), publicUrl);
        else if (ext === ".js" || ext === ".mjs")
          body = gatewayJavaScript(body.toString(), publicUrl);
        else if (ext === ".css") body = gatewayCss(body.toString(), publicUrl);
      }
      if (published && cacheablePreviewExtensions.has(ext.toLowerCase())) {
        reply.header("Cache-Control", immutablePreviewCache);
      }
      if (published && ext === ".html" &&
          new URL(req.url, this.internalPreviewBase).searchParams.get(previewHtmlCacheParam) === this.previewHtmlCacheScope) {
        const tag = `"${createHash("sha256").update(body).digest("hex")}"`;
        reply.header("Cache-Control", publishedHtmlCache).header("ETag", `W/${tag}`);
        const validator = req.headers["if-none-match"];
        if (validator?.trim() === "*" ||
            validator?.split(",").some((value) => value.trim().replace(/^W\//, "") === tag)) {
          return reply.code(304).send();
        }
      }
      return reply.type(mime[ext] ?? "application/octet-stream").send(body);
    });
    this.control.addHook("onRequest", async (req, reply) => {
      if (this.base)
        validateRequest(
          req,
          this.base,
          req.url.startsWith("/api/") ? this.token : undefined,
          this.internalBase,
          this.gatewayPreview && req.url.startsWith("/_preview/"),
        );
      reply
        .header("Cache-Control", "no-store")
        .header("Referrer-Policy", "no-referrer");
      if (req.url.startsWith("/api/"))
        ensure(
          req.url.startsWith(`/api/sessions/${this.session.id}/`),
          "wrong_session",
          "Unknown session",
          404,
        );
    });
    const prefix = `/api/sessions/${this.session.id}`;
    this.control.post(`${prefix}/share`, async req => {
      z.strictObject({}).parse(req.body ?? {});
      return this.createShare();
    });
    this.control.post(`${prefix}/share/end`, async req => {
      ensure(!this.session.sharingSetup, "sharing_in_progress", "Wait for sharing setup to finish before ending it", 409);
      ensure(this.session.hosted, "not_found", "No shared review", 404);
      const body = z.object({ discardUnsynchronized: z.boolean().default(false) }).parse(req.body);
      return this.session.hosted.end(body.discardUnsynchronized);
    });
    this.control.post(`${prefix}/hosted/commands`, async req => {
      ensure(this.session.hosted, "not_found", "No shared review", 404);
      const body = z.object({ action: z.enum(["rename", "revoke", "rotate"]), fields: z.record(z.string(), z.unknown()) }).parse(req.body);
      return this.session.hosted.command(body.action, body.fields);
    });
    this.control.get(`${prefix}/context`, async () => ({
      ...this.context(),
      previewBase: this.previewBase,
      previewSandboxed: this.gatewayPreview,
      previewHtmlCacheScope: this.previewHtmlCacheScope,
    }));
    this.control.get(`${prefix}/revisions/:revision`, async (req) => {
      const id = (req.params as { revision: string }).revision;
      const revision = this.session.store.get<Revision>("revision", id);
      ensure(revision, "not_found", "Published revision not found", 404);
      return { id: revision.id, manifest: revision.manifest };
    });
    if (this.gatewayPreview) {
      this.control.get("/_preview/*", async (req, reply) => {
        const response = await this.preview.inject({
          method: "GET",
          url: req.url.replace(/^\/_preview/, ""),
          headers: {
            host: new URL(this.internalPreviewBase).host,
            "x-ruyi-design-gateway-preview": "1",
            ...(req.headers["if-none-match"] ? { "if-none-match": req.headers["if-none-match"] } : {}),
          },
        });
        // ES modules inside an opaque sandbox use Origin: null. Only public
        // prototype assets get this CORS response; the management API does not.
        reply.header("Access-Control-Allow-Origin", "null");
        reply.header("Cross-Origin-Resource-Policy", "cross-origin");
        for (const name of ["cache-control", "etag"]) {
          const value = response.headers[name];
          if (typeof value === "string") reply.header(name, value);
        }
        if (response.statusCode === 304) return reply.code(304).send();
        return reply
          .code(response.statusCode)
          .type(
            String(
              response.headers["content-type"] ?? "application/octet-stream",
            ),
          )
          .send(response.rawPayload);
      });
    }
    this.control.post(`${prefix}/comments`, async (req) => {
      const body = z
        .object({ text: z.string(), target: targetSchema, id: z.uuid().optional() })
        .parse(req.body);
      if (this.session.hosted?.ready) {
        const context = this.session.context();
        ensure(!context.localAhead || body.target.revisionId !== context.revision?.id,
          "revision_not_synced", "此版本目前只在本地查看。同步后可在此版本保存共享评论。", 409);
        return this.session.hosted.command("request", { text: body.text, target: body.target }, req.headers["idempotency-key"] as string | undefined);
      }
      this.session.validateTarget(body.target);
      return this.session.feedback.add(body.text, body.target, body.id);
    });
    this.control.patch(`${prefix}/comments/:id`, async (req) => {
      const body = z.object({ text: z.string(), expectedVersion: z.number().optional() }).parse(req.body);
      if (this.session.hosted?.ready) {
        const comment = this.session.hosted.project()?.comments.find(c => c.id === (req.params as any).id);
        ensure(comment, "not_found", "Request not found", 404);
        return this.session.hosted.command("edit", { messageId: comment.messageId, expectedVersion: body.expectedVersion, text: body.text }, req.headers["idempotency-key"] as string | undefined);
      }
      return this.session.feedback.edit((req.params as any).id, body.text);
    });
    this.control.delete(`${prefix}/comments/:id`, async (req) => {
      if (this.session.hosted?.ready) return this.session.hosted.command("delete", { requestId: (req.params as any).id });
      return this.session.feedback.edit((req.params as any).id);
    });
    this.control.post(`${prefix}/comments/:id/review`, async (req) => {
      const b = z
        .object({
          action: z.enum(["resolve", "archive", "reopen", "reply", "cancel_reopen"]),
          message: z.string().max(20000).default(""),
          intent: z.enum(["discussion", "change"]).optional(),
          resultId: z.string().optional(),
          messageId: z.uuid().optional(),
        })
        .parse(req.body);
      if (this.session.hosted?.ready) {
        const comment = this.session.hosted.project()?.comments.find(c => c.id === (req.params as any).id);
        ensure(comment, "not_found", "Request not found", 404);
        if (b.action === "reply") return this.session.hosted.command("reply", { discussionId: comment.discussionId, requestId: comment.id, text: b.message, intent: b.intent ?? "discussion" }, req.headers["idempotency-key"] as string | undefined);
        if (b.action === "resolve") return this.session.hosted.command("accept", { requestId: comment.id, resultId: b.resultId });
        ensure(b.action === "reopen", "unsupported_action", "Action not available in shared review");
        return this.session.hosted.command("reopen", { requestId: comment.id });
      }
      return this.session.feedback.review(
        (req.params as any).id,
        b.action,
        b.message,
        b.messageId,
      );
    });
    this.control.get(`${prefix}/events`, async (req, reply) => {
      let cursor = z.coerce
        .number()
        .int()
        .min(0)
        .parse((req.query as any).cursor ?? 0);
      reply.hijack();
      const out = reply.raw;
      this.streams.add(out);
      out.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-store",
        Connection: "keep-alive",
      });
      out.write(": connected\n\n");
      const tick = () => {
        if (this.session.closed) return;
        const result = this.session.store.events(cursor);
        cursor = result.nextCursor;
        out.write(
          `id: ${cursor}\ndata: ${JSON.stringify({ ...result, activity: this.session.context().activity })}\n\n`,
        );
      };
      tick();
      const timer = setInterval(tick, 1000);
      out.on("close", () => {
        clearInterval(timer);
        this.streams.delete(out);
      });
    });
    this.control.get("/*", async (req, reply) => {
      const name =
        new URL(req.url, "http://localhost").pathname === "/"
          ? "index.html"
          : new URL(req.url, "http://localhost").pathname.slice(1);
      const file = await safeFile(
        path.join(packageRoot, "dist/workspace"),
        name,
      );
      return reply
        .type(mime[path.extname(file)] ?? "application/octet-stream")
        .send(await readFile(file));
    });
    const controlAddr = await this.control.listen({
      host: o.host,
      port: o.port,
    });
    const previewAddr = await this.preview.listen({
      host: o.host,
      port: o.previewPort,
    });
    const usable = (address: string) => {
      const u = new URL(address);
      if (
        o.host === "0.0.0.0" ||
        o.host === "::" ||
        u.hostname === "0.0.0.0" ||
        u.hostname === "[::]"
      )
        u.hostname = "127.0.0.1";
      return u.origin;
    };
    this.internalBase = usable(controlAddr);
    this.internalPreviewBase = usable(previewAddr);
    this.base = o.publicBaseUrl
      ? new URL(o.publicBaseUrl).href
      : this.internalBase;
    this.previewBase = this.gatewayPreview
      ? routedUrl(this.base, "_preview/").href
      : o.previewBaseUrl
        ? new URL(o.previewBaseUrl).href
        : this.internalPreviewBase;
    ensure(
      this.gatewayPreview ||
        new URL(this.base).origin !== new URL(this.previewBase).origin,
      "origin_conflict",
      "Workbench and preview must have different origins",
    );
  }
  async publish(input: PublicationInput) {
    return this.session.publish(input, async (revision) => {
      this.candidates.set(revision.id, revision);
      try {
        await validateRevision(revision, this.internalPreviewBase);
      } finally {
        this.candidates.delete(revision.id);
      }
    });
  }
  async close() {
    for (const s of this.streams) s.end();
    await Promise.all([this.control.close(), this.preview.close()]);
    this.session.close();
  }
}
