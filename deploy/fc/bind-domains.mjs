import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { deploymentCloudClient } from "./certificates/cloud.cjs";
import certificates from "./certificates/index.js";

try {
  const [certPath, keyPath, ...extra] = process.argv.slice(2);
  if (!certPath || !keyPath || extra.length) {
    throw new Error("Usage: node deploy/fc/bind-domains.mjs <certificate-chain.pem> <private-key.pem>");
  }
  process.loadEnvFile(fileURLToPath(new URL("../../.env", import.meta.url)));
  const cloud = deploymentCloudClient(process.env.ALIYUN_DEPLOY_ACCESS_KEY_ID, process.env.ALIYUN_DEPLOY_ACCESS_KEY_SECRET);
  const [chain, key] = await Promise.all([readFile(certPath, "utf8"), readFile(keyPath, "utf8")]);
  const certificate = certificates.certificateMaterial(chain, key);
  if (certificate.expires <= Date.now()) throw new Error("Initial certificate has expired");
  const changed = await certificates.bindCertificate(cloud, certificate, true);
  console.log(JSON.stringify({ changed, fingerprint: certificate.fingerprint }));
} catch (error) {
  console.error(`FC domain binding failed: ${error.message}`);
  process.exitCode = 1;
}
