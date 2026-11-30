import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { X509Certificate } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import certificates from "./index.js";

test("FC certificate rotation retries the failed binding and preserves both routes", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "ruyi-fc-cert-test-"));
  try {
    execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj",
      "/CN=ruyi-design.com", "-keyout", "key.pem", "-out", "cert.pem"], { cwd: directory, stdio: "ignore" });
    const cert = await readFile(path.join(directory, "cert.pem"), "utf8");
    const fingerprint = new X509Certificate(cert).fingerprint256.replaceAll(":", "").toLowerCase();
    const names = ["ruyi-design.com", "*.ruyi-design.com"];
    const routeConfig = { routes: [{ path: "/*", functionName: "ruyi-hosted-web", qualifier: "production" }] };
    const bindings = new Map(names.map(domainName => [domainName, { domainName, protocol: "HTTPS", routeConfig }]));
    const updates = [];
    let failWildcard = true;
    const cloud = {
      async getDomain(name) { return bindings.get(name); },
      async updateDomain(name, value) {
        if (name.startsWith("*") && failWildcard) throw new Error("temporary failure");
        updates.push(name);
        bindings.set(name, { domainName: name, ...value });
      },
    };
    const candidate = { cert, key: "test-key", fingerprint };
    await assert.rejects(certificates.bindCertificate(cloud, candidate, false), /temporary failure/);
    failWildcard = false;
    assert.deepEqual(await certificates.bindCertificate(cloud, candidate, false), [names[1]]);
    assert.deepEqual(updates, names);
    for (const binding of bindings.values()) assert.deepEqual(binding.routeConfig, routeConfig);

    bindings.clear();
    const bootstrapCloud = {
      async getDomain(name) {
        if (!bindings.has(name)) throw Object.assign(new Error("Missing binding"), { status: 404 });
        return bindings.get(name);
      },
      async createDomain(value) { bindings.set(value.domainName, value); },
    };
    assert.deepEqual(await certificates.bindCertificate(bootstrapCloud, candidate, true), names);
    for (const binding of bindings.values()) {
      assert.deepEqual(binding.routeConfig.routes[0], {
        ...routeConfig.routes[0], methods: ["GET", "HEAD", "OPTIONS", "POST", "PUT", "PATCH", "DELETE"],
      });
    }
    assert.deepEqual(await certificates.bindCertificate(bootstrapCloud, candidate, true), []);
    await assert.rejects(certificates.bindCertificate(bootstrapCloud, { ...candidate, fingerprint: "different" }, true), /Existing binding has a different certificate/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
