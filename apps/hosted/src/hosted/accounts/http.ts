import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { workspaceCookie } from "../cookies.js";
import { ensure } from "../../../../../packages/shared/src/core/errors.js";
import { csrfToken, matchesCsrf } from "./credentials.js";
import { accountSessionLifetimeSeconds, type HostedAccounts } from "./service.js";

import type { HostedProjects } from "./projects.js";

const sessionToken = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const email = z.string().trim().max(254).pipe(z.email());
const name = z.string().trim().min(1).max(100);
const password = z.string().min(1).max(1024);
const newPassword = password.min(12);
const uuidPath = z.object({ id: z.uuid() });
const tokenBody = z.strictObject({ token: sessionToken });

export function accountCookie(request: FastifyRequest, origin: URL) {
  const parsed = sessionToken.safeParse(workspaceCookie(origin, "session").read(request));
  return parsed.success ? parsed.data : undefined;
}

export function registerAccountRoutes(app: FastifyInstance, accounts: HostedAccounts, origin: URL, projects?: HostedProjects, deleteProject?: (token: string, id: string, discard: boolean) => Promise<unknown>) {
  const sessionCookie = workspaceCookie(origin, "session");
  return app.register(async scope => {
    scope.addHook("onRequest", async (req, reply) => {
      ensure(req.headers.host === origin.host, "invalid_host", "Host not allowed", 403);
      if (req.method !== "GET" && req.method !== "HEAD") {
        ensure(req.headers.origin === origin.origin, "invalid_origin", "Origin not allowed", 403);
      }
      reply.header("Cache-Control", "no-store");
    });

    function requireToken(req: FastifyRequest) {
      const token = accountCookie(req, origin);
      ensure(token, "account_session_invalid", "请重新登录。", 401);
      return token;
    }

    function requireCsrf(req: FastifyRequest) {
      const token = requireToken(req);
      const supplied = req.headers["x-ruyi-csrf"];
      ensure(typeof supplied === "string" && matchesCsrf(token, supplied), "invalid_csrf", "无法验证请求来源。", 403);
      return token;
    }

    scope.post("/register", async (req, reply) => {
      const input = z.strictObject({ email, name, password: newPassword }).parse(req.body);
      await accounts.register(input, req.ip);
      return reply.status(202).send({ accepted: true, ...(accounts.verificationMode === "code" && { verification: "code" }) });
    });
    scope.post("/login", async (req, reply) => {
      const input = z.strictObject({ email, password, remember: z.boolean().optional() }).parse(req.body);
      const login = await accounts.login(input.email, input.password, req.ip, req.headers["user-agent"]);
      reply.header("Set-Cookie", sessionCookie.header(login.token, "Lax", input.remember === false ? undefined : accountSessionLifetimeSeconds));
      return { ...login.session, csrf: csrfToken(login.token) };
    });
    for (const [route, purpose] of [["/verification-email", "verify"], ["/password-reset-email", "reset"]] as const) {
      scope.post(route, async (req, reply) => {
        const input = z.strictObject({ email }).parse(req.body);
        await accounts.requestMail(input.email, purpose, req.ip);
        return reply.status(202).send({ accepted: true });
      });
    }
    scope.get("/verification-mode", () => ({ mode: accounts.verificationMode }));
    scope.post("/verify", async (req, reply) => {
      if (accounts.verificationMode === "code") {
        const input = z.strictObject({ email, code: z.string().trim().regex(/^\d{6}$/) }).parse(req.body);
        await accounts.verifyCode(input.email, input.code, req.ip);
      } else {
        const input = tokenBody.parse(req.body);
        await accounts.consumeMail(input.token, "verify");
      }
      return reply.status(204).send();
    });
    scope.post("/reset", async (req, reply) => {
      const input = tokenBody.extend({ password: newPassword }).parse(req.body);
      await accounts.consumeMail(input.token, "reset", input.password);
      return reply.status(204).send();
    });
    scope.get("/session", async req => {
      const token = requireToken(req);
      return { ...await accounts.session(token), csrf: csrfToken(token) };
    });
    scope.get("/sessions", req => accounts.sessions(requireToken(req)));
    scope.delete("/session", async (req, reply) => {
      await accounts.logout(requireCsrf(req));
      reply.header("Set-Cookie", sessionCookie.header("", "Lax", 0));
      return reply.status(204).send();
    });
    scope.delete("/sessions", async (req, reply) => {
      await accounts.revokeSessions(requireCsrf(req));
      return reply.status(204).send();
    });
    scope.delete("/sessions/:id", async (req, reply) => {
      const path = uuidPath.parse(req.params);
      await accounts.revokeSessions(requireCsrf(req), path.id);
      return reply.status(204).send();
    });
    scope.patch("/profile", req => accounts.updateName(requireCsrf(req), z.strictObject({ name }).parse(req.body).name));
    scope.post("/reauthenticate", req =>
      accounts.reauthenticate(requireCsrf(req), z.strictObject({ password }).parse(req.body).password, req.ip));
    scope.put("/password", req => {
      const input = z.strictObject({ currentPassword: password, password: newPassword }).parse(req.body);
      return accounts.reauthenticate(requireCsrf(req), input.currentPassword, req.ip, input.password);
    });
    if (projects) {
      scope.get("/projects", req => projects.list(requireToken(req)));
      scope.get("/projects/:id", req => projects.detail(requireToken(req), uuidPath.parse(req.params).id));
      scope.patch("/projects/:id", req => projects.rename(requireCsrf(req), uuidPath.parse(req.params).id, z.strictObject({ name }).parse(req.body).name));
      if (deleteProject) scope.delete("/projects/:id", req => {
        const input = z.strictObject({ confirm: z.literal(true), discardUnsynchronized: z.boolean().default(false) }).parse(req.body);
        return deleteProject(requireCsrf(req), uuidPath.parse(req.params).id, input.discardUnsynchronized);
      });
      scope.get("/plugin/identity", async req => {
        const identity = await projects.key(String(req.headers.authorization ?? "").replace(/^Bearer /, ""));
        await projects.touchKey(identity.keyId);
        return { accountId: identity.accountId, name: identity.name };
      });
    }
    scope.get("/keys", req => accounts.keys(requireToken(req)));
    scope.post("/keys", async (req, reply) => {
      const key = await accounts.createKey(requireCsrf(req), z.strictObject({ name }).parse(req.body).name);
      return reply.status(201).send(key);
    });
    scope.delete("/keys/:id", async (req, reply) => {
      await accounts.revokeKey(requireCsrf(req), uuidPath.parse(req.params).id);
      return reply.status(204).send();
    });
  }, { prefix: "/api/account" });
}
