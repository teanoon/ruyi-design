import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const envFile = fileURLToPath(new URL("../../.env", import.meta.url));
const template = fileURLToPath(new URL("./s.yaml", import.meta.url));
const targets = ["migration", "maintenance", "web", "certificates"];
const imageRegistry = "registry.cn-hongkong.aliyuncs.com";
const webImage = `${imageRegistry}/teanoon/ruyi-design:fc-checkout-20261130030610`;
const maintenanceImage = `${imageRegistry}/teanoon/ruyi-design:fc-maintenance-20261130033308`;

function databaseUrl(role) {
  const url = new URL("postgresql://localhost");
  url.hostname = "pgm-j6cphtprt042j6h8.pg.cnhk.rds.aliyuncs.com";
  url.port = "5432";
  url.pathname = "/ruyi_production";
  url.username = required(`DB_${role}_USER`);
  url.password = required(`DB_${role}_PASSWORD`);
  return url.href;
}

function required(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing ${name}`);
  return value;
}

function run() {
  const [command, target, ...options] = process.argv.slice(2);
  if (command === "plan" && !target) {
    const { version } = JSON.parse(readFileSync(new URL("../../config/website.json", import.meta.url), "utf8"));
    console.log(`Website source version: ${version}`);
    console.log(`Hong Kong ruyi-hosted: private migration → maintenance (${maintenanceImage}) → web candidate (${webImage}). Domains and certificate renewal use a separate deployment.`);
    return;
  }
  if (!targets.includes(target) || !["deploy", "info", "version", "alias", "invoke"].includes(command)) {
    throw new Error("Usage: node deploy/fc/run.mjs plan | <deploy|info|version|alias|invoke> <migration|maintenance|web|certificates> [options]");
  }
  if (options.some(option => /^(?:-a|-t|--access|--template)(?:$|=)/.test(option))) {
    throw new Error("FC deployment uses the repository template and configured deployment identity");
  }
  process.loadEnvFile(envFile);
  if (target !== "migration") {
    const secretFile = target === "certificates" ? "acme.env" : "hosted.env";
    try { process.loadEnvFile(fileURLToPath(new URL(`./.secrets/${secretFile}`, import.meta.url))); }
    catch (error) { if (error.code !== "ENOENT") throw error; }
  }
  const image = process.env.RUYI_FC_IMAGE || (target === "maintenance" ? maintenanceImage : webImage);
  if (command === "deploy" && target !== "certificates") {
    const registry = image.split("/", 1)[0].toLowerCase();
    if (registry !== imageRegistry) throw new Error(`Set RUYI_FC_IMAGE to an image in ${imageRegistry}.`);
  }
  const accountId = required("RUYI_FC_ACCOUNT_ID");
  const access = JSON.stringify({
    AccountID: accountId,
    AccessKeyID: required("ALIYUN_DEPLOY_ACCESS_KEY_ID"),
    AccessKeySecret: required("ALIYUN_DEPLOY_ACCESS_KEY_SECRET"),
  });
  const environment = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("ALIYUN_DEPLOY_ACCESS_KEY_")));
  const runtimeDatabase = databaseUrl("RUNTIME");
  const adminDatabase = databaseUrl("ADMIN");
  const secrets = [access, runtimeDatabase, adminDatabase, ...Object.entries(process.env)
    .filter(([name]) => /(?:SECRET|PASSWORD|PRIVATE_KEY|SIGNING_KEY|S3_KEY|ACCESS_KEY_ID|ACME_ACCOUNT_KEY)/i.test(name)).map(([, value]) => value)]
    .filter(value => value && value.length >= 6).sort((a, b) => b.length - a.length);
  const redact = output => secrets.reduce((safe, secret) => safe
    .replaceAll(secret, "[redacted]").replaceAll(JSON.stringify(secret).slice(1, -1), "[redacted]"), output ?? "");
  const result = spawnSync("s", ["-t", template, target, command, ...options], {
    cwd: root,
    env: { ...environment, ruyi_serverless_devs_key: access, RUYI_FC_IMAGE: image,
      RUYI_FC_CERTIFICATE_ROLE: process.env.RUYI_FC_CERTIFICATE_ROLE || `acs:ram::${accountId}:role/fc-certificates`,
      RUYI_FC_OSS_ROLE: process.env.RUYI_FC_OSS_ROLE || `acs:ram::${accountId}:role/ruyi-deploy`,
      RUYI_FC_RUNTIME_DATABASE_URL: runtimeDatabase, RUYI_FC_ADMIN_DATABASE_URL: adminDatabase },
    stdio: ["inherit", "pipe", "pipe"], encoding: "utf8", maxBuffer: 16 * 1024 * 1024,
  });
  process.stdout.write(redact(result.stdout));
  process.stderr.write(redact(result.stderr));
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
}

try { run(); }
catch (error) { console.error(error.message); process.exitCode = 1; }
