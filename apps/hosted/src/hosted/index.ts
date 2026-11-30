import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Pool } from "pg";
import { S3Client, HeadBucketCommand, CreateBucketCommand } from "@aws-sdk/client-s3";
import { z } from "zod";
import { ensure } from "../../../../packages/shared/src/core/errors.js";
import Fastify from "fastify";
import { HostedDatabase } from "./database.js";
import { S3Assets } from "./s3.js";
import { fcObjectStore } from "./fc-s3.js";
import { HostedService } from "./service.js";
import { hostedHttp } from "./http.js";
import { DeletionLedger } from "./deletions.js";
import { HostedBackups } from "./backup.js";
import { HostedAccounts } from "./accounts/service.js";
import { HostedProjects } from "./accounts/projects.js";
import { HostedBilling } from "./billing/service.js";
import { HostedOperators } from "./billing/operators.js";
import { RelayPaymentProvider, SandboxPaymentProvider } from "./billing/payment.js";
import { AlipayPaymentProvider } from "./billing/alipay.js";
import { accountMail } from "./accounts/mail.js";

const databaseConfig = z.object({
  DATABASE_URL: z.string().min(1),
  RUYI_HOSTED_DB_CA_FILE: z.string().min(1).optional(),
  RUYI_HOSTED_DB_POOL_SIZE: z.coerce.number().int().positive().default(10),
  RUYI_HOSTED_RUNTIME: z.enum(["persistent", "fc"]).default("persistent"),
});

const timerInvocation = z.object({ triggerName: z.string().min(1), triggerTime: z.iso.datetime(), payload: z.enum(["sweep", "backup", "mail", "payments"]) });

function privateFunction(work: (body: unknown) => Promise<unknown>) {
  const app = Fastify({ logger: false, bodyLimit: 4096 });
  app.addContentTypeParser("application/octet-stream", { parseAs: "string" }, (_req, body, done) => {
    try { done(null, JSON.parse(String(body))); } catch { done(new Error("Invalid invocation payload")); }
  });
  app.post("/invoke", async (req, reply) => {
    try { return await work(req.body); }
    catch (error) {
      const invalid = error instanceof z.ZodError;
      if (!invalid) console.error("Hosted maintenance invocation failed");
      return reply.status(invalid ? 400 : 500).header("x-fc-status", invalid ? "400" : "500").send({ ok: false });
    }
  });
  return app;
}

async function databasePool(config: z.infer<typeof databaseConfig>) {
  const caFile = config.RUYI_HOSTED_DB_CA_FILE;
  ensure(config.RUYI_HOSTED_RUNTIME !== "fc" || caFile, "invalid_config", "FC requires a trusted PostgreSQL CA file");
  if (caFile) {
    const databaseUrl = new URL(config.DATABASE_URL);
    const sslParameters = ["ssl", "sslmode", "sslcert", "sslkey", "sslrootcert"];
    ensure(!sslParameters.some(key => databaseUrl.searchParams.has(key)),
      "invalid_config", "Database URL cannot override the configured PostgreSQL CA");
  }
  const ssl = caFile ? { ca: await readFile(caFile, "utf8"), rejectUnauthorized: true } : undefined;
  return new Pool({ connectionString: config.DATABASE_URL, ssl, max: config.RUYI_HOSTED_DB_POOL_SIZE,
    connectionTimeoutMillis: 10000, statement_timeout: 30000 });
}

export async function runHosted() {
  const dbConfig = databaseConfig.parse(process.env);
  const onFc = dbConfig.RUYI_HOSTED_RUNTIME === "fc";
  const migrateOnly = process.env.RUYI_HOSTED_MIGRATE_ONLY === "1";
  if (onFc && process.env.RUYI_HOSTED_FC_MIGRATION === "1") {
    const runtimeRole = z.string().min(1).parse(process.env.RUYI_FC_RUNTIME_DB_USER);
    const pool = await databasePool(dbConfig);
    const app = privateFunction(async body => {
      z.strictObject({ action: z.literal("migrate") }).parse(body);
      const database = new HostedDatabase(pool);
      await database.migrate();
      await database.grantRuntimeAccess(runtimeRole);
      return { ok: true };
    });
    app.addHook("onClose", async () => { await pool.end(); });
    try { await app.listen({ host: "0.0.0.0", port: z.coerce.number().int().min(1).max(65535).default(8443).parse(process.env.RUYI_HOSTED_PORT) }); }
    catch (error) { await app.close(); throw error; }
    return;
  }
  if (onFc && migrateOnly) {
    const pool = await databasePool(dbConfig);
    try { await new HostedDatabase(pool).migrate(); }
    finally { await pool.end(); }
    return;
  }
  const config = z.object({
    RUYI_HOSTED_WORKSPACE_ORIGIN: z.url(), RUYI_HOSTED_PREVIEW_DOMAIN: z.string().min(1),
    RUYI_HOSTED_SITE_ROUTES: z.enum(["prefixed", "sections"]).default("prefixed"),
    RUYI_HOSTED_PREVIEW_PREFIX: z.string().optional(),
    RUYI_HOSTED_SIGNING_KEY: z.string().min(32), RUYI_HOSTED_S3_ENDPOINT: z.url(), RUYI_HOSTED_S3_BUCKET: z.string().min(3),
    RUYI_HOSTED_S3_KEY: z.string().min(1).optional(), RUYI_HOSTED_S3_SECRET: z.string().min(1).optional(),
    RUYI_HOSTED_S3_AUTH: z.enum(["static", "fc-role"]).default("static"),
    RUYI_HOSTED_S3_REGION: z.string().min(1).default("us-east-1"),
    RUYI_HOSTED_S3_ADDRESSING: z.enum(["path", "virtual"]).default("path"),
    RUYI_HOSTED_PORT: z.coerce.number().int().min(1).max(65535).default(8443),
    RUYI_HOSTED_RETAIN: z.coerce.number().int().min(1).default(10),
    RUYI_HOSTED_CANDIDATE_TTL: z.coerce.number().int().min(1000).default(3600000),
    RUYI_HOSTED_ROLE: z.enum(["all", "api", "worker"]).default("all"),
    RUYI_HOSTED_MAIL_RELAY: z.url().optional(),
    RUYI_HOSTED_MAIL_RELAY_TOKEN: z.string().min(1).optional(),
    Backend__SmtpHost: z.string().regex(/^[a-z0-9.-]+$/i).optional(),
    Backend__SmtpPort: z.coerce.number().int().min(1).max(65535).refine(port => port !== 465).optional(),
    Backend__SmtpUser: z.email().optional(),
    Backend__SmtpPassword: z.string().min(1).optional(),
    Backend__SmtpFrom: z.email().optional(),
    RUYI_HOSTED_FREE_PROJECTS: z.coerce.number().int().positive().max(100000).optional(),
    RUYI_HOSTED_FREE_BYTES: z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional(),
    RUYI_HOSTED_LOCAL_MAIL_CAPTURE: z.string().min(1).optional(),
    RUYI_HOSTED_SANDBOX_PAYMENTS: z.enum(["0", "1"]).default("0"),
    RUYI_HOSTED_PAYMENT_RELAY: z.url().optional(),
    RUYI_HOSTED_PAYMENT_TOKEN: z.string().min(1).optional(),
    RUYI_HOSTED_PAYMENT_CALLBACK_KEY: z.string().min(32).optional(),
    RUYI_HOSTED_PAYMENT_CHECKOUT_ORIGIN: z.url().optional(),
    RUYI_HOSTED_ALIPAY_SALES: z.enum(["0", "1"]).default("0"),
    RUYI_HOSTED_ALIPAY_TEST_ACCOUNT_ID: z.preprocess(value => value === "" ? undefined : value, z.uuid().optional()),
    PAYMENT_ALIPAY_APP_ID: z.string().regex(/^\d+$/).optional(),
    PAYMENT_ALIPAY_SELLER_ID: z.string().regex(/^\d+$/).optional(),
    PAYMENT_ALIPAY_APP_PRIVATE_KEY: z.string().min(1).optional(),
    PAYMENT_ALIPAY_APP_PUBLIC_KEY: z.string().min(1).optional(),
    PAYMENT_ALIPAY_PUBLIC_KEY: z.string().min(1).optional(),
    RUYI_HOSTED_TRUSTED_PROXIES: z.string().optional(),
    RUYI_HOSTED_TLS_CERT: z.string().optional(), RUYI_HOSTED_TLS_KEY: z.string().optional(),
  }).parse(process.env);
  const createS3Client = (credentials: { accessKeyId: string; secretAccessKey: string; sessionToken?: string }) => {
    const client = new S3Client({ endpoint: config.RUYI_HOSTED_S3_ENDPOINT, region: config.RUYI_HOSTED_S3_REGION,
      forcePathStyle: config.RUYI_HOSTED_S3_ADDRESSING === "path",
      ...(config.RUYI_HOSTED_S3_ADDRESSING === "virtual" ? {
        requestChecksumCalculation: "WHEN_REQUIRED", responseChecksumValidation: "WHEN_REQUIRED",
      } : {}), credentials });
    if (onFc && config.RUYI_HOSTED_S3_ADDRESSING === "virtual") {
      client.middlewareStack.add((next, context) => async args => {
        if (context.commandName === "DeleteObjectsCommand") {
          const request = args.request as { body: string | Uint8Array; headers: Record<string, string> };
          request.headers["content-md5"] = createHash("md5").update(request.body).digest("base64");
        }
        return next(args);
      }, { name: "ossBatchDeleteChecksum", step: "build" });
    }
    return client;
  };
  const usesFcRole = config.RUYI_HOSTED_S3_AUTH === "fc-role";
  const accessKeyId = config.RUYI_HOSTED_S3_KEY, secretAccessKey = config.RUYI_HOSTED_S3_SECRET;
  ensure(usesFcRole ? onFc && !accessKeyId && !secretAccessKey : accessKeyId && secretAccessKey,
    "invalid_config", "Configure a function role for FC or a complete static object storage credential");
  const pool = await databasePool(dbConfig);
  const roleStore = usesFcRole ? fcObjectStore(createS3Client) : undefined;
  const staticClient = accessKeyId && secretAccessKey ? createS3Client({ accessKeyId, secretAccessKey }) : undefined;
  const client = roleStore?.client ?? staticClient!;
  let app: ReturnType<typeof hostedHttp> | undefined;
  try {
    const db = new HostedDatabase(pool);
    if (onFc) await db.requireCurrentSchema();
    else { await db.migrate(); await db.enforceDeletionLedger(); }
    const resourceBucket = config.RUYI_HOSTED_S3_BUCKET;
    const assets = new S3Assets(client, resourceBucket, onFc ? "assets/" : "");
    const ledger = new DeletionLedger(client, onFc ? resourceBucket : `${resourceBucket}-deletions`, onFc ? "deletions/" : "");
    const backupBucket = onFc ? resourceBucket : `${resourceBucket}-backups`;
    if (onFc && !roleStore) await assets.health();
    for (const bucket of onFc ? [] : [resourceBucket, ledger.bucket, backupBucket]) {
      try { await client.send(new HeadBucketCommand({ Bucket: bucket })); }
      catch (error: any) {
        if (error.$metadata?.httpStatusCode !== 404) throw error;
        await client.send(new CreateBucketCommand({ Bucket: bucket }));
      }
    }
    if (migrateOnly) { await pool.end(); staticClient?.destroy(); return; }
    const backups = new HostedBackups(db, client, assets.bucket, backupBucket, ledger, undefined,
      { resources: assets.prefix, backups: onFc ? "backups/" : "" });
    const backupAction = process.env.RUYI_HOSTED_BACKUP_ACTION;
    if (backupAction) {
      ensure(!roleStore, "invalid_config", "Standalone backup commands require a local object storage credential");
      if (backupAction === "create") console.log(JSON.stringify(await backups.create()));
      else if (backupAction === "restore") console.log(JSON.stringify(await backups.restore(process.env.RUYI_HOSTED_BACKUP_ID ?? "")));
      else if (backupAction === "prune") await backups.prune();
      else throw new Error("Invalid backup action");
      await pool.end(); staticClient?.destroy(); return;
    }
    if (!onFc) await backups.prune();
    const tls = config.RUYI_HOSTED_TLS_CERT && config.RUYI_HOSTED_TLS_KEY ? { cert: await readFile(config.RUYI_HOSTED_TLS_CERT, "utf8"), key: await readFile(config.RUYI_HOSTED_TLS_KEY, "utf8") } : undefined;
    const origin = new URL(config.RUYI_HOSTED_WORKSPACE_ORIGIN);
    const mail = await accountMail(origin, {
      relay: config.RUYI_HOSTED_MAIL_RELAY, credential: config.RUYI_HOSTED_MAIL_RELAY_TOKEN,
      capture: config.RUYI_HOSTED_LOCAL_MAIL_CAPTURE,
      smtp: {
        host: config.Backend__SmtpHost, port: config.Backend__SmtpPort, user: config.Backend__SmtpUser,
        password: config.Backend__SmtpPassword, from: config.Backend__SmtpFrom,
      },
    });
    const accounts = mail && new HostedAccounts(db, {
      origin, mail, accountLinkBase: config.RUYI_HOSTED_SITE_ROUTES === "sections" ? new URL(origin.origin) : origin, onMailFailure: () => console.error("Account mail delivery failed"),
      verificationCodeKey: onFc ? config.RUYI_HOSTED_SIGNING_KEY : undefined,
      queueMail: onFc,
    });
    const { RUYI_HOSTED_FREE_PROJECTS: projectLimit, RUYI_HOSTED_FREE_BYTES: byteLimit } = config;
    ensure((projectLimit === undefined) === (byteLimit === undefined) && (!projectLimit || accounts),
      "invalid_config", "Hosted project quotas require both limits and configured account mail");
    const payment = [config.RUYI_HOSTED_PAYMENT_RELAY, config.RUYI_HOSTED_PAYMENT_TOKEN,
      config.RUYI_HOSTED_PAYMENT_CALLBACK_KEY, config.RUYI_HOSTED_PAYMENT_CHECKOUT_ORIGIN];
    ensure(!payment.some(Boolean) || payment.every(Boolean) && accounts && projectLimit && byteLimit,
      "invalid_config", "Billing requires account hosting and a complete payment relay configuration");
    const [paymentUrl, paymentToken, callbackKey, checkoutOrigin] = payment;
    const sandboxPayments = config.RUYI_HOSTED_SANDBOX_PAYMENTS === "1";
    const alipay = [config.PAYMENT_ALIPAY_APP_ID, config.PAYMENT_ALIPAY_SELLER_ID, config.PAYMENT_ALIPAY_APP_PRIVATE_KEY,
      config.PAYMENT_ALIPAY_APP_PUBLIC_KEY, config.PAYMENT_ALIPAY_PUBLIC_KEY] as const;
    ensure(!onFc || !payment.some(Boolean) && !sandboxPayments, "invalid_config", "FC uses the Alipay payment adapter");
    ensure(!onFc || !alipay.some(Boolean) || alipay.every(Boolean) && accounts && projectLimit && byteLimit,
      "invalid_config", "Alipay requires account hosting, project quotas and all payment keys");
    const checkoutAccountId = config.RUYI_HOSTED_ALIPAY_TEST_ACCOUNT_ID;
    const publicSales = config.RUYI_HOSTED_ALIPAY_SALES === "1";
    ensure(!(publicSales && checkoutAccountId) && (!publicSales && !checkoutAccountId || onFc && alipay.every(Boolean)),
      "invalid_config", "Alipay sales require complete payment configuration and one checkout mode");
    const [appId, sellerId, appPrivateKey, appPublicKey, alipayPublicKey] = alipay;
    ensure(!sandboxPayments || accounts && projectLimit && byteLimit && !payment.some(Boolean),
      "invalid_config", "Sandbox billing requires configured accounts and must not have real payment credentials");
    const provider = onFc && appId && sellerId && appPrivateKey && appPublicKey && alipayPublicKey
      ? new AlipayPaymentProvider({ appId, sellerId, appPrivateKey, appPublicKey, alipayPublicKey, origin,
        salesEnabled: publicSales || !!checkoutAccountId })
      : sandboxPayments ? new SandboxPaymentProvider(origin)
      : paymentUrl && paymentToken && callbackKey && checkoutOrigin
        ? new RelayPaymentProvider(paymentUrl, paymentToken, callbackKey, checkoutOrigin) : undefined;
    const billing = provider && new HostedBilling(db, provider, checkoutAccountId);
    const operators = billing && new HostedOperators(db);
    const projects = accounts && projectLimit && byteLimit ? new HostedProjects(accounts, { projects: projectLimit, bytes: byteLimit }, config.RUYI_HOSTED_SIGNING_KEY,
      billing ? billing.limits.bind(billing) : undefined) : undefined;
    ensure(projects || ["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname) || origin.hostname.endsWith(".dev.test"),
      "invalid_config", "Official hosted service requires account mail and quota configuration");
    const service = new HostedService(db, assets, ledger,
      config.RUYI_HOSTED_RETAIN, config.RUYI_HOSTED_CANDIDATE_TTL, projects);
    if (onFc) {
      ensure(config.RUYI_HOSTED_ROLE !== "all", "invalid_config", "FC requires a separate web or maintenance function");
      if (config.RUYI_HOSTED_ROLE === "worker") {
        app = privateFunction(async body => {
          if (z.strictObject({ action: z.literal("preflight") }).safeParse(body).success) {
            await db.requireCurrentSchema();
            await assets.health();
            return { ok: true };
          }
          const { payload: task, triggerTime } = timerInvocation.parse(body);
          if (task === "mail") {
            await accounts?.deliverQueuedMail();
            return { ok: true };
          }
          // A session lock guards retried or overlapping timers while work uses the pool.
          const lock = await pool.connect();
          const lockId = task === "backup" ? 174004332 : task === "payments" ? 174004334 : 174004333;
          try {
            const { rows: [{ acquired }] } = await lock.query<{ acquired: boolean }>("SELECT pg_try_advisory_lock($1) AS acquired", [lockId]);
            if (!acquired) return { ok: true, skipped: true };
            if (task === "backup") return { ok: true, ...await backups.create(triggerTime) };
            if (task === "payments") {
              await billing?.reconcilePayments();
              return { ok: true };
            }
            await service.cleanup();
            await backups.prune();
            await accounts?.prune();
            return { ok: true };
          } finally {
            // Close the dedicated pool session to release the lock, including after an error.
            lock.release(true);
          }
        });
        ensure(dbConfig.RUYI_HOSTED_DB_POOL_SIZE > 1, "invalid_config", "FC maintenance requires a database pool of at least two connections");
      } else {
        app = hostedHttp(service, { workspaceOrigin: config.RUYI_HOSTED_WORKSPACE_ORIGIN, siteRoutes: config.RUYI_HOSTED_SITE_ROUTES,
          previewDomain: config.RUYI_HOSTED_PREVIEW_DOMAIN, previewPrefix: config.RUYI_HOSTED_PREVIEW_PREFIX,
          signingKey: config.RUYI_HOSTED_SIGNING_KEY, cleanupEnabled: false, hostOnlySessions: true, accounts, billing, operators,
          trustedProxies: config.RUYI_HOSTED_TRUSTED_PROXIES?.split(",").map(value => value.trim()).filter(Boolean) });
      }
      if (roleStore) app.addHook("onRequest", roleStore.onRequest);
      await app.listen({ host: "0.0.0.0", port: config.RUYI_HOSTED_PORT });
      const stop = async () => {
        await app!.close();
        await pool.end();
        staticClient?.destroy();
      };
      const shutdown = () => { void stop(); };
      process.once("SIGTERM", shutdown);
      process.once("SIGINT", shutdown);
      return;
    }
    await service.cleanup();
    let cleanupTask: Promise<void> | undefined;
    let workerTimer: ReturnType<typeof setInterval> | undefined;
    if (config.RUYI_HOSTED_ROLE === "worker") {
      app = Fastify({ logger: false, ...(tls ? { https: tls } : {}) });
      app.get("/health/live", () => ({ status: "ok" }));
      app.get("/health/ready", async () => { await pool.query("SELECT 1"); await service.assets.health?.(); return { status: "ok" }; });
      workerTimer = setInterval(() => {
        if (!cleanupTask) cleanupTask = service.cleanup().catch(() => {}).finally(() => { cleanupTask = undefined; });
      }, 1000); workerTimer.unref();
    } else app = hostedHttp(service, { workspaceOrigin: config.RUYI_HOSTED_WORKSPACE_ORIGIN, siteRoutes: config.RUYI_HOSTED_SITE_ROUTES, previewDomain: config.RUYI_HOSTED_PREVIEW_DOMAIN,
      previewPrefix: config.RUYI_HOSTED_PREVIEW_PREFIX, signingKey: config.RUYI_HOSTED_SIGNING_KEY, tls, cleanupEnabled: config.RUYI_HOSTED_ROLE === "all", accounts, billing, operators,
      trustedProxies: config.RUYI_HOSTED_TRUSTED_PROXIES?.split(",").map(value => value.trim()).filter(Boolean) });
    const server = app;
    const backupPrune = setInterval(() => { void backups.prune().catch(() => {}); void accounts?.prune().catch(() => {}); }, 60000); backupPrune.unref();
    let renewalTask: Promise<void> | undefined;
    const renewalTimer = billing && config.RUYI_HOSTED_ROLE !== "api" ? setInterval(() => {
      if (!renewalTask) renewalTask = billing.renewDue().catch(() => {}).finally(() => { renewalTask = undefined; });
    }, 60000) : undefined;
    renewalTimer?.unref();
    const stop = async () => { clearInterval(backupPrune); if (renewalTimer) clearInterval(renewalTimer); await renewalTask; if (workerTimer) clearInterval(workerTimer); await server.close(); await cleanupTask; await pool.end(); staticClient?.destroy(); };
    process.once("SIGINT", () => { void stop(); }); process.once("SIGTERM", () => { void stop(); });
    await app.listen({ host: "0.0.0.0", port: config.RUYI_HOSTED_PORT });
    console.error(`Ruyi hosted review listening on port ${config.RUYI_HOSTED_PORT}`);
  } catch (error) {
    await app?.close(); await pool.end(); staticClient?.destroy(); throw error;
  }
}

if (process.argv[1]?.replaceAll("\\", "/").endsWith("/hosted/index.js")) {
  void runHosted().catch(() => { console.error("Hosted review startup failed; check configuration and dependency health."); process.exitCode = 1; });
}
