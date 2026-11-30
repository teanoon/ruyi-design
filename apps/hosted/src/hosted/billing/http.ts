import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { workspaceCookie } from "../cookies.js";
import { ensure, ReviewError } from "../../../../../packages/shared/src/core/errors.js";
import { accountCookie } from "../accounts/http.js";
import { csrfToken, matchesCsrf } from "../accounts/credentials.js";
import type { HostedAccounts } from "../accounts/service.js";
import type { HostedBilling } from "./service.js";
import { SandboxPaymentProvider } from "./payment.js";
import { AlipayPaymentProvider } from "./alipay.js";
import type { HostedOperators } from "./operators.js";

const amount = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const currency = z.string().regex(/^[A-Z]{3}$/);
const cycle = z.enum(["month", "year"]);
const idPath = z.object({ id: z.uuid() });
const planId = z.string().regex(/^[a-z0-9-]{1,50}$/);
const search = z.object({ q: z.string().trim().max(100).default("") });
const secret = /^[A-Za-z0-9_-]{43}$/;
const mobile = (req: FastifyRequest) => /Android|iPhone|iPod|Mobile/i.test(req.headers["user-agent"] ?? "");

export function registerBillingHttp(app: FastifyInstance, origin: URL, accounts: HostedAccounts, billing: HostedBilling, operators: HostedOperators) {
  const operatorCookie = workspaceCookie(origin, "operator");
  const requireOrigin = (req: FastifyRequest) => {
    ensure(req.headers.host === origin.host && req.headers.origin === origin.origin,
      "invalid_origin", "Origin not allowed", 403);
  };
  const csrf = (req: FastifyRequest, token: string) => {
    requireOrigin(req);
    const value = req.headers["x-ruyi-csrf"];
    ensure(typeof value === "string" && matchesCsrf(token, value), "invalid_csrf", "无法验证请求来源。", 403);
  };
  const account = async (req: FastifyRequest, write = false) => {
    const token = accountCookie(req, origin);
    ensure(token, "account_session_invalid", "请重新登录。", 401);
    if (write) csrf(req, token);
    return (await accounts.session(token)).account;
  };
  const operatorToken = (req: FastifyRequest) => {
    const value = operatorCookie.read(req);
    ensure(value && secret.test(value), "operator_session_invalid", "请使用独立运维身份登录。", 401);
    return value;
  };
  const operator = async (req: FastifyRequest, write = false) => {
    const token = operatorToken(req);
    if (write) csrf(req, token);
    return operators.session(token, write);
  };
  const replyCookie = (reply: FastifyReply, value: string, maxAge = 28800) =>
    reply.header("Set-Cookie", operatorCookie.header(value, "Strict", maxAge));

  app.get("/api/billing/plans", () => billing.plans());
  app.get("/api/billing/purchase-options", async (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const token = billing.checkoutAccountId && accountCookie(req, origin);
    if (!token) return billing.purchaseOptions;
    try {
      const { account } = await accounts.session(token);
      return billing.purchaseOptionsFor(account.verified ? account.id : undefined);
    } catch (error) {
      if (!(error instanceof ReviewError) || error.code !== "account_session_invalid") throw error;
      return billing.purchaseOptions;
    }
  });
  app.get("/api/billing/orders", async req => billing.orders((await account(req)).id));
  app.get("/api/billing/membership", async req => billing.membership((await account(req)).id));
  app.post("/api/billing/checkout", async req => {
    const user = await account(req, true);
    ensure(user.verified, "email_unverified", "请先验证邮箱。", 403);
    const input = z.strictObject({
      planId, version: z.number().int().positive(), cycle, operationId: z.uuid(), consent: z.literal(true), amount, currency,
    }).parse(req.body);
    return billing.checkout(user.id, input, mobile(req));
  });
  app.put("/api/billing/renewal", async req => {
    const input = z.strictObject({ enable: z.boolean(), consent: z.strictObject({ amount, currency, cycle }).optional() }).parse(req.body);
    return billing.renewal((await account(req, true)).id, input.enable, input.consent);
  });
  app.post("/api/billing/orders/:id/refund", async req => {
    const input = z.strictObject({ reason: z.string().trim().min(1).max(500) }).parse(req.body);
    return billing.requestRefund((await account(req, true)).id, idPath.parse(req.params).id, input.reason);
  });
  app.post("/api/billing/orders/:id/checkout", async req => {
    const user = await account(req, true);
    ensure(user.verified, "email_unverified", "请先验证邮箱。", 403);
    return billing.resumeCheckout(user.id, idPath.parse(req.params).id, mobile(req));
  });

  if (billing.provider instanceof SandboxPaymentProvider) app.post("/api/billing/sandbox/:id", async req =>
    billing.sandboxPay((await account(req, true)).id, idPath.parse(req.params).id));

  const provider = billing.provider;
  if (provider instanceof AlipayPaymentProvider) {
    app.register(async scope => {
      scope.addContentTypeParser("application/x-www-form-urlencoded", { parseAs: "buffer" }, (_req, body, done) => done(null, body));
      scope.post("/api/billing/alipay/notify", { bodyLimit: 32 * 1024 }, async (req, reply) => {
        ensure(Buffer.isBuffer(req.body), "invalid_payment_event", "支付宝通知必须使用表单正文。", 415);
        const event = await provider.notification(req.body, orderId => billing.chargeFor(orderId));
        if (event) await billing.applyEvent(event);
        return reply.type("text/plain").send("success");
      });
    });
  } else app.post("/api/billing/events", { bodyLimit: 32 * 1024 }, async req => {
    const signature = req.headers["x-ruyi-payment-signature"];
    ensure(Buffer.isBuffer(req.body), "invalid_payment_event", "支付通知必须使用原始请求正文。", 415);
    return billing.applyEvent(billing.provider.verify(req.body, typeof signature === "string" ? signature : undefined));
  });

  app.post("/api/operations/login", async (req, reply) => {
    requireOrigin(req);
    const input = z.strictObject({ email: z.string().trim().toLowerCase().pipe(z.email()), password: z.string().min(1).max(1024) }).parse(req.body);
    const token = await operators.login(input.email, input.password, req.ip);
    replyCookie(reply, token);
    return { csrf: csrfToken(token) };
  });
  app.get("/api/operations/session", async req => {
    const token = operatorToken(req);
    return { ...await operators.session(token), csrf: csrfToken(token) };
  });
  app.delete("/api/operations/session", async (req, reply) => {
    const token = operatorToken(req);
    csrf(req, token);
    await operators.logout(token);
    replyCookie(reply, "", 0);
    return reply.status(204).send();
  });
  app.get("/api/operations/overview", async req => { await operator(req); return operators.overview(); });
  app.get("/api/operations/accounts", async req => { await operator(req); return operators.accounts(search.parse(req.query).q); });
  app.get("/api/operations/subscriptions", async req => { await operator(req); return operators.subscriptions(search.parse(req.query).q); });
  app.get("/api/operations/orders", async req => { await operator(req); return operators.orders(search.parse(req.query).q); });
  app.get("/api/operations/audit", async req => {
    await operator(req);
    const input = z.object({ action: z.literal("plan.published").optional() }).parse(req.query);
    return operators.audit(!!input.action);
  });
  app.post("/api/operations/plans/:id", async req => {
    const actor = await operator(req, true);
    const id = z.object({ id: planId }).parse(req.params).id;
    const input = z.strictObject({
      expectedVersion: z.number().int().nonnegative(), name: z.string().trim().min(1).max(80),
      currency, monthly: amount, annual: amount, projects: z.number().int().positive().max(100000), bytes: amount,
      reason: z.string().trim().min(1).max(500),
    }).parse(req.body);
    return operators.publishPlan(actor.id, { ...input, id });
  });
  app.post("/api/operations/orders/:id/refund", async req => {
    const actor = await operator(req, true);
    const input = z.strictObject({ action: z.enum(["approve", "reject", "retry"]), reason: z.string().trim().min(1).max(500).optional() }).parse(req.body);
    return billing.reviewRefund(actor.id, idPath.parse(req.params).id, input.action, input.reason);
  });
  app.post("/api/operations/orders/:id/inspect", async req => {
    const token = operatorToken(req);
    csrf(req, token);
    return operators.inspectOrder((await operators.session(token)).id, idPath.parse(req.params).id);
  });
}
