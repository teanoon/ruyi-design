const { X509Certificate, createPrivateKey } = require("node:crypto");
const { resolveTxt } = require("node:dns/promises");
const { rootCertificates } = require("node:tls");
const { setTimeout: wait } = require("node:timers/promises");
const acme = require("acme-client");
const nodemailer = require("nodemailer");
const { cloudClient } = require("./cloud.cjs");

const domain = "ruyi-design.com";
const names = [domain, `*.${domain}`];
const routeMethods = ["GET", "HEAD", "OPTIONS", "POST", "PUT", "PATCH", "DELETE"];
const recordName = "_acme-challenge";
const archivePrefix = "ruyi-design-com-";
const renewWithin = 30 * 24 * 60 * 60 * 1000;
const nameFor = certificate => `${archivePrefix}${certificate.fingerprint.slice(0, 32)}`;
const fingerprint = certificate => new X509Certificate(certificate).fingerprint256.replaceAll(":", "").toLowerCase();
const routingFields = ["authConfig", "corsConfig", "protocol", "routeConfig", "tlsConfig", "wafConfig"];
const bindingConfig = value => Object.fromEntries(routingFields.flatMap(key => value[key] == null ? [] : [[key, value[key]]]));
const stableJson = value => JSON.stringify(value, (_key, part) => part && typeof part === "object" && !Array.isArray(part)
  ? Object.fromEntries(Object.keys(part).sort().map(key => [key, part[key]])) : part);

function material(cert, key) {
  const certificates = (cert.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) ?? []).map(pem => new X509Certificate(pem));
  const leaf = certificates[0];
  const privateKey = createPrivateKey(key);
  const sans = (leaf?.subjectAltName ?? "").split(", ").sort();
  if (certificates.length < 2 || !leaf.checkPrivateKey(privateKey) || privateKey.asymmetricKeyType !== "rsa" ||
      privateKey.asymmetricKeyDetails.modulusLength < 2048 || sans.join() !== names.map(name => `DNS:${name}`).sort().join()) {
    throw new Error("Unexpected certificate names, chain or RSA key");
  }
  const rootCandidate = certificates.at(-1);
  const trust = rootCertificates.some(pem => {
    const root = new X509Certificate(pem);
    return rootCandidate.fingerprint256 === root.fingerprint256 || rootCandidate.checkIssued(root) && rootCandidate.verify(root.publicKey);
  });
  const validChain = certificates.slice(0, -1).every((item, index) => item.checkIssued(certificates[index + 1]) && item.verify(certificates[index + 1].publicKey));
  if (!trust || !validChain || Date.parse(leaf.validFrom) > Date.now()) throw new Error("Untrusted or not yet valid certificate");
  return { cert, key: privateKey.export({ type: "pkcs1", format: "pem" }), fingerprint: fingerprint(cert), expires: Date.parse(leaf.validTo) };
}

async function findCertificate(cloud) {
  let newest;
  for (let page = 1; page <= 100; page++) {
    const list = await cloud.cas("ListUserCertificateOrder", { OrderType: "UPLOAD", CurrentPage: page, ShowSize: 100 });
    for (const item of list.CertificateOrderList ?? []) {
      if (!item.Name?.startsWith(archivePrefix)) continue;
      const detail = await cloud.cas("GetUserCertificateDetail", { CertId: item.CertificateId });
      const certificate = material(detail.Cert, detail.Key);
      if (detail.Name !== nameFor(certificate)) throw new Error("Certificate archive name and fingerprint differ");
      if (!newest || certificate.expires > newest.expires) newest = certificate;
    }
    if (page * 100 >= Number(list.TotalCount)) return newest;
  }
  throw new Error("Certificate archive pagination exceeded bound");
}

async function awaitDns(value) {
  for (let attempt = 0; attempt < 36; attempt++) {
    try {
      const values = await resolveTxt(`${recordName}.${domain}`);
      if (values.some(parts => parts.join("") === value)) return;
    } catch (error) {
      if (!["ENODATA", "ENOTFOUND", "ETIMEOUT", "ESERVFAIL"].includes(error.code)) throw error;
    }
    await wait(5000);
  }
  throw new Error("DNS-01 record did not propagate");
}

async function issueCertificate(cloud, staging) {
  const accountKey = Buffer.from(process.env.RUYI_ACME_ACCOUNT_KEY_BASE64 ?? "", "base64");
  const email = process.env.RUYI_ACME_CONTACT_EMAIL;
  if (!accountKey.length) throw new Error("ACME account key is required");
  const [key, csr] = await acme.crypto.createCsr({ commonName: domain, altNames: names }, await acme.crypto.createPrivateRsaKey(2048));
  const client = new acme.Client({ directoryUrl: acme.directory.letsencrypt[staging ? "staging" : "production"], accountKey });
  const records = new Map();
  const remove = async value => {
    const id = records.get(value);
    if (!id) return;
    await cloud.dns("DeleteDomainRecord", { RecordId: id });
    records.delete(value);
  };
  try {
    const cert = await client.auto({
      csr, email, termsOfServiceAgreed: true, challengePriority: ["dns-01"],
      async challengeCreateFn(auth, challenge, value) {
        if (!names.includes(auth.identifier.value) || challenge.type !== "dns-01" || !/^[\w-]{43}$/.test(value)) {
          throw new Error("Unrecognized DNS-01 challenge");
        }
        const record = await cloud.dns("AddDomainRecord", { DomainName: domain, RR: recordName, Type: "TXT", Value: value, TTL: 600 });
        if (!record.RecordId) throw new Error("DNS-01 record ID unavailable");
        records.set(value, record.RecordId);
        await awaitDns(value);
      },
      async challengeRemoveFn(_auth, _challenge, value) { await remove(value); },
    });
    if (staging) return { fingerprint: fingerprint(cert) };
    const certificate = material(cert, key);
    if (certificate.expires <= Date.now() + renewWithin) throw new Error("Issued certificate has insufficient validity");
    const saved = await cloud.cas("UploadUserCertificate", { Name: nameFor(certificate), Cert: certificate.cert, Key: certificate.key, ClientToken: certificate.fingerprint });
    const readBack = await cloud.cas("GetUserCertificateDetail", { CertId: saved.CertId });
    if (readBack.Name !== nameFor(certificate) || material(readBack.Cert, readBack.Key).fingerprint !== certificate.fingerprint) {
      throw new Error("Certificate archive readback differs");
    }
    return certificate;
  } finally {
    const cleanup = await Promise.allSettled([...records.keys()].map(remove));
    if (cleanup.some(result => result.status === "rejected")) throw new Error("DNS-01 record cleanup failed");
  }
}

async function bindCertificate(cloud, certificate, createOnly = false) {
  const changed = [];
  const certConfig = { certName: nameFor(certificate), certificate: certificate.cert, privateKey: certificate.key };
  for (const name of names) {
    let existing;
    try { existing = await cloud.getDomain(name); }
    catch (error) { if (!createOnly || error.status !== 404) throw error; }
    const plannedRoute = { routes: [{ path: "/*", functionName: "ruyi-hosted-web", qualifier: "production", methods: routeMethods }] };
    const route = existing?.routeConfig?.routes;
    if (existing && (existing.domainName !== name || existing.protocol !== "HTTPS" || route?.length !== 1 || route[0].path !== "/*" ||
        route[0].functionName !== "ruyi-hosted-web" || route[0].qualifier !== "production")) throw new Error("Unexpected certificate binding route");
    if (existing?.certConfig?.certificate && fingerprint(existing.certConfig.certificate) === certificate.fingerprint) continue;
    if (createOnly && existing) throw new Error(`Existing binding has a different certificate for ${name}`);
    const before = bindingConfig(existing ?? { protocol: "HTTPS", routeConfig: plannedRoute,
      tlsConfig: { minVersion: "TLSv1.2", maxVersion: "TLSv1.3", cipherSuites: [
        "TLS_ECDHE_RSA_WITH_AES_128_GCM_SHA256", "TLS_ECDHE_RSA_WITH_AES_256_GCM_SHA384",
      ] } });
    if (existing) await cloud.updateDomain(name, { ...before, certConfig });
    else await cloud.createDomain({ domainName: name, ...before, certConfig });
    const after = await cloud.getDomain(name);
    if (fingerprint(after.certConfig.certificate) !== certificate.fingerprint || (existing && stableJson(bindingConfig(after)) !== stableJson(before))) {
      throw new Error("FC certificate or route readback differs");
    }
    changed.push(name);
  }
  return changed;
}

async function notifyFailure(stage, expires) {
  const { RUYI_ACME_ALERT_TO: to, Backend__SmtpHost: host, Backend__SmtpPort: port,
    Backend__SmtpUser: user, Backend__SmtpPassword: pass, Backend__SmtpFrom: from } = process.env;
  if (!to) return;
  if (!host || !port || !user || !pass || !from) throw new Error("Certificate alert SMTP is incomplete");
  const transport = nodemailer.createTransport({ host, port: Number(port), secure: false, requireTLS: true,
    auth: { user, pass }, connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 15000,
    tls: { servername: host, minVersion: "TLSv1.2", rejectUnauthorized: true }, disableFileAccess: true, disableUrlAccess: true });
  try {
    const validity = expires === undefined ? "无法读取证书到期时间。" : `现有证书到期时间（UTC）为 ${new Date(expires).toISOString()}。`;
    const subject = expires !== undefined && expires <= Date.now() + renewWithin
      ? "如意设计 HTTPS 证书临近到期且续签失败" : "如意设计 HTTPS 证书维护告警";
    const message = await transport.sendMail({ from, to, subject,
      text: `ruyi-design.com 证书维护失败，阶段为 ${stage}。\n${validity}\n请检查香港 FC 的 ruyi-hosted-certificates 函数日志。` });
    if (!message.accepted?.length || message.rejected?.length) throw new Error("Certificate alert was not accepted");
    console.log("Certificate maintenance alert accepted by SMTP");
  } finally {
    transport.close();
  }
}

exports.handler = async (event, context) => {
  let stage = "invocation";
  let expires;
  try {
    const input = typeof event === "string" || Buffer.isBuffer(event) ? JSON.parse(event.toString()) : event;
    const action = input.payload ?? input.action;
    if (!["issue", "renew", "rehearse"].includes(action)) throw new Error("Unexpected certificate action");
    const cloud = cloudClient(context);
    if (action === "rehearse") {
      stage = "staging DNS-01";
      return { ok: true, staging: true, ...await issueCertificate(cloud, true) };
    }
    stage = "certificate archive";
    let certificate = await findCertificate(cloud);
    expires = certificate?.expires;
    if (!certificate && action === "renew") throw new Error("Initial certificate is not archived");
    if (!certificate || certificate.expires - Date.now() <= renewWithin) {
      stage = "production issuance";
      certificate = await issueCertificate(cloud, false);
    }
    const changed = [];
    if (action === "renew") {
      stage = "FC domain bindings";
      changed.push(...await bindCertificate(cloud, certificate));
    }
    const outcome = { ok: true, fingerprint: certificate.fingerprint, expires: new Date(certificate.expires).toISOString(), changed };
    console.log(JSON.stringify(outcome));
    return outcome;
  } catch {
    console.error(`Certificate maintenance failed during ${stage}`);
    try { await notifyFailure(stage, expires); }
    catch { console.error("Certificate maintenance alert delivery failed"); }
    throw new Error(`Certificate maintenance failed during ${stage}`);
  }
};

exports.bindCertificate = bindCertificate;
exports.certificateMaterial = material;
