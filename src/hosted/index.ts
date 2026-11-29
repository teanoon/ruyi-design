import { readFile } from "node:fs/promises";
import { Pool } from "pg";
import { S3Client, HeadBucketCommand, CreateBucketCommand } from "@aws-sdk/client-s3";
import { z } from "zod";
import { ensure } from "../core/errors.js";
import Fastify from "fastify";
import { HostedDatabase } from "./database.js";
import { S3Assets } from "./s3.js";
import { HostedService } from "./service.js";
import { hostedHttp } from "./http.js";
import { DeletionLedger } from "./deletions.js";
import { HostedBackups } from "./backup.js";
import { HostedAccounts } from "./accounts/service.js";
import { HostedProjects } from "./accounts/projects.js";
import { HostedBilling } from "./billing/service.js";
import { HostedOperators } from "./billing/operators.js";
import { RelayPaymentProvider, SandboxPaymentProvider } from "./billing/payment.js";
import { accountMail } from "./accounts/mail.js";

export async function runHosted() {
  const config = z.object({
    DATABASE_URL: z.string().min(1), RUYI_HOSTED_WORKSPACE_ORIGIN: z.url(), RUYI_HOSTED_PREVIEW_DOMAIN: z.string().min(1),
    RUYI_HOSTED_SITE_ROUTES: z.enum(["prefixed", "sections"]).default("prefixed"),
    RUYI_HOSTED_PREVIEW_PREFIX: z.string().optional(),
    RUYI_HOSTED_SIGNING_KEY: z.string().min(32), RUYI_HOSTED_S3_ENDPOINT: z.url(), RUYI_HOSTED_S3_BUCKET: z.string().min(3),
    RUYI_HOSTED_S3_KEY: z.string().min(1), RUYI_HOSTED_S3_SECRET: z.string().min(1),
    RUYI_HOSTED_PORT: z.coerce.number().int().min(1).max(65535).default(8443),
    RUYI_HOSTED_RETAIN: z.coerce.number().int().min(1).default(10),
    RUYI_HOSTED_CANDIDATE_TTL: z.coerce.number().int().min(1000).default(3600000),
    RUYI_HOSTED_ROLE: z.enum(["all", "api", "worker"]).default("all"),
    RUYI_HOSTED_MAIL_RELAY: z.url().optional(),
    RUYI_HOSTED_MAIL_RELAY_TOKEN: z.string().min(1).optional(),
    RUYI_HOSTED_FREE_PROJECTS: z.coerce.number().int().positive().max(100000).optional(),
    RUYI_HOSTED_FREE_BYTES: z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional(),
    RUYI_HOSTED_LOCAL_MAIL_CAPTURE: z.string().min(1).optional(),
    RUYI_HOSTED_SANDBOX_PAYMENTS: z.enum(["0", "1"]).default("0"),
    RUYI_HOSTED_PAYMENT_RELAY: z.url().optional(),
    RUYI_HOSTED_PAYMENT_TOKEN: z.string().min(1).optional(),
    RUYI_HOSTED_PAYMENT_CALLBACK_KEY: z.string().min(32).optional(),
    RUYI_HOSTED_PAYMENT_CHECKOUT_ORIGIN: z.url().optional(),
    RUYI_HOSTED_TRUSTED_PROXIES: z.string().optional(),
    RUYI_HOSTED_TLS_CERT: z.string().optional(), RUYI_HOSTED_TLS_KEY: z.string().optional(),
  }).parse(process.env);
  const pool = new Pool({ connectionString: config.DATABASE_URL, max: 10, connectionTimeoutMillis: 10000, statement_timeout: 30000 });
  const client = new S3Client({ endpoint: config.RUYI_HOSTED_S3_ENDPOINT, region: "us-east-1", forcePathStyle: true,
    credentials: { accessKeyId: config.RUYI_HOSTED_S3_KEY, secretAccessKey: config.RUYI_HOSTED_S3_SECRET } });
  let app: ReturnType<typeof hostedHttp> | undefined;
  try {
    const db = new HostedDatabase(pool); await db.migrate(); await db.enforceDeletionLedger();
    for (const bucket of [config.RUYI_HOSTED_S3_BUCKET, `${config.RUYI_HOSTED_S3_BUCKET}-deletions`, `${config.RUYI_HOSTED_S3_BUCKET}-backups`]) {
      try { await client.send(new HeadBucketCommand({ Bucket: bucket })); }
      catch (error: any) {
        if (error.$metadata?.httpStatusCode !== 404) throw error;
        await client.send(new CreateBucketCommand({ Bucket: bucket }));
      }
    }
    if (process.env.RUYI_HOSTED_MIGRATE_ONLY === "1") { await pool.end(); client.destroy(); return; }
    const ledger = new DeletionLedger(client, `${config.RUYI_HOSTED_S3_BUCKET}-deletions`);
    const backups = new HostedBackups(db, client, config.RUYI_HOSTED_S3_BUCKET, `${config.RUYI_HOSTED_S3_BUCKET}-backups`, ledger);
    const backupAction = process.env.RUYI_HOSTED_BACKUP_ACTION;
    if (backupAction) {
      if (backupAction === "create") console.log(JSON.stringify(await backups.create()));
      else if (backupAction === "restore") console.log(JSON.stringify(await backups.restore(process.env.RUYI_HOSTED_BACKUP_ID ?? "")));
      else if (backupAction === "prune") await backups.prune();
      else throw new Error("Invalid backup action");
      await pool.end(); client.destroy(); return;
    }
    await backups.prune();
    const tls = config.RUYI_HOSTED_TLS_CERT && config.RUYI_HOSTED_TLS_KEY ? { cert: await readFile(config.RUYI_HOSTED_TLS_CERT, "utf8"), key: await readFile(config.RUYI_HOSTED_TLS_KEY, "utf8") } : undefined;
    const origin = new URL(config.RUYI_HOSTED_WORKSPACE_ORIGIN);
    const mail = await accountMail(origin, {
      relay: config.RUYI_HOSTED_MAIL_RELAY, credential: config.RUYI_HOSTED_MAIL_RELAY_TOKEN,
      capture: config.RUYI_HOSTED_LOCAL_MAIL_CAPTURE,
    });
    const accounts = mail && new HostedAccounts(db, {
      origin, mail, accountLinkBase: config.RUYI_HOSTED_SITE_ROUTES === "sections" ? new URL(origin.origin) : origin, onMailFailure: () => console.error("Account mail delivery failed"),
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
    ensure(!sandboxPayments || accounts && projectLimit && byteLimit && !payment.some(Boolean),
      "invalid_config", "Sandbox billing requires configured accounts and must not have real payment credentials");
    const provider = sandboxPayments ? new SandboxPaymentProvider(origin)
      : paymentUrl && paymentToken && callbackKey && checkoutOrigin
        ? new RelayPaymentProvider(paymentUrl, paymentToken, callbackKey, checkoutOrigin) : undefined;
    const billing = provider && new HostedBilling(db, provider);
    const operators = billing && new HostedOperators(db);
    const projects = accounts && projectLimit && byteLimit ? new HostedProjects(accounts, { projects: projectLimit, bytes: byteLimit }, config.RUYI_HOSTED_SIGNING_KEY,
      billing ? billing.limits.bind(billing) : undefined) : undefined;
    ensure(projects || ["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname) || origin.hostname.endsWith(".dev.test"),
      "invalid_config", "Official hosted service requires account mail and quota configuration");
    const service = new HostedService(db, new S3Assets(client, config.RUYI_HOSTED_S3_BUCKET), ledger,
      config.RUYI_HOSTED_RETAIN, config.RUYI_HOSTED_CANDIDATE_TTL, projects);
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
    const stop = async () => { clearInterval(backupPrune); if (renewalTimer) clearInterval(renewalTimer); await renewalTask; if (workerTimer) clearInterval(workerTimer); await server.close(); await cleanupTask; await pool.end(); client.destroy(); };
    process.once("SIGINT", () => { void stop(); }); process.once("SIGTERM", () => { void stop(); });
    await app.listen({ host: "0.0.0.0", port: config.RUYI_HOSTED_PORT });
    console.error(`Ruyi hosted review listening on port ${config.RUYI_HOSTED_PORT}`);
  } catch (error) {
    await app?.close(); await pool.end(); client.destroy(); throw error;
  }
}

if (process.argv[1]?.replaceAll("\\", "/").endsWith("/hosted/index.js")) {
  void runHosted().catch(() => { console.error("Hosted review startup failed; check configuration and dependency health."); process.exitCode = 1; });
}
