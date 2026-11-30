import { describe, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { mkdtemp, mkdir, writeFile, symlink, rm } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { DatabaseSync } from "node:sqlite";
import { hostedEnvelope, requestSchema, createShareSchema, type HostedSnapshot } from "../../packages/shared/src/contracts/hosted.js";
import { validateHostedRevision, objectKey, readHostedAsset, assetHash } from "../../packages/shared/src/hosted/assets.js";
import { HostedMirror } from "../../packages/mcp/src/hosted/mirror.js";
import { Store } from "../../packages/mcp/src/storage/index.js";

const manifest = { schemaVersion: 1, id: "demo", name: "Demo", devices: [{ id: "desktop", name: "Desktop", width: 1280, height: 800 }], pages: [{ id: "home", name: "Home", states: [{ id: "default", name: "Default", entries: { desktop: { path: "index.html" } } }] }] };
const envelope = () => ({ protocolVersion: 1, shareId: randomUUID(), operationId: "operation-1" });
const revision = () => ({ id: randomUUID(), manifest, files: ["manifest.json", "index.html"].map(p => ({ path: p, sha256: assetHash(p), size: p.length })) });

describe("hosted protocol boundary", () => {
  it("rejects incompatible protocols, malformed identities and forged author fields", () => {
    expect(hostedEnvelope.parse(envelope()).protocolVersion).toBe(1);
    expect(() => hostedEnvelope.parse({ ...envelope(), protocolVersion: 2 })).toThrow();
    expect(() => hostedEnvelope.parse({ ...envelope(), shareId: "../other" })).toThrow();
    expect(() => requestSchema.parse({ ...envelope(), text: "change", authorId: randomUUID(), target: { kind: "page", objectId: "home", revisionId: randomUUID() } })).toThrow();
    expect(() => createShareSchema.parse({ ...envelope(), name: "demo" })).toThrow();
  });
  it("enforces resource limits, exact paths and complete manifest references", () => {
    expect(validateHostedRevision(revision()).files).toHaveLength(2);
    for (const p of ["../secret.json", "/etc/passwd", "a//b.js", "./file.js", "a\\b.js", "secrets.env", "x\u0000.js"])
      expect(() => validateHostedRevision({ ...revision(), files: [{ path: p, size: 1, sha256: assetHash(p) }] })).toThrow();
    const r = revision();
    expect(() => validateHostedRevision({ ...r, files: [...r.files, r.files[0]] })).toThrow(/Duplicate/);
    expect(() => validateHostedRevision({ ...r, files: [r.files[0]] })).toThrow(/Missing HTML/);
    expect(() => validateHostedRevision({ ...r, files: [...r.files, ...Array.from({ length: 5 }, (_, n) => ({ path: `large-${n}.png`, size: 16 * 1024 * 1024, sha256: assetHash(String(n)) }))] })).toThrow(/64 MiB/);
    expect(() => requestSchema.parse({ ...envelope(), text: "change", target: { kind: "page", objectId: "home", revisionId: randomUUID(), context: { large: "x".repeat(129 * 1024) } } })).toThrow(/128 KiB/);
    expect(() => objectKey("bad", r.id, assetHash("x"))).toThrow();
  });
  it("does not follow symlinks even inside the approved root", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "ruyi-assets-"));
    try {
      await writeFile(path.join(root, "real.js"), "ok");
      await symlink("real.js", path.join(root, "link.js"));
      await mkdir(path.join(root, "nested"));
      await symlink("nested", path.join(root, "linked"));
      await writeFile(path.join(root, "nested/x.js"), "ok");
      expect((await readHostedAsset(root, "real.js")).toString()).toBe("ok");
      await expect(readHostedAsset(root, "link.js")).rejects.toThrow(/Symbolic/);
      await expect(readHostedAsset(root, "linked/x.js")).rejects.toThrow(/Symbolic/);
    } finally { await rm(root, { recursive: true, force: true }); }
  });
});

describe("local hosted mirror migration", () => {
  it("preserves v1 records, persists watermarks and refuses other/ended shares", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "ruyi-mirror-"));
    let store = new Store(root);
    try {
      store.put("comment", { id: "old", text: "retain" });
      store.put("meta", { id: "project", sessionId: "original" });
      const mirror = new HostedMirror(store);
      const shareId = randomUUID();
      mirror.bind({ id: "association", shareId, baseUrl: "https://example.test", ownerCredential: "secret", invitationCredential: "invite", creationOperation: "create", initialized: true, ended: false });
      const snapshot = { protocolVersion: 1, shareId, cursor: 3, state: { messages: [{ text: "cloud" }] } } as unknown as HostedSnapshot;
      mirror.apply(snapshot);
      mirror.apply({ ...snapshot, cursor: 2 });
      expect(mirror.snapshot()?.cursor).toBe(3);
      expect(store.events(0).events).toHaveLength(1);
      mirror.apply({ ...snapshot, cursor: 1 }, true);
      expect(mirror.snapshot()?.cursor).toBe(1);
      expect(store.all("hosted-recovery")).toHaveLength(1);
      mirror.apply(snapshot);
      expect(() => mirror.apply({ ...snapshot, shareId: randomUUID(), cursor: 4 })).toThrow(/another/);
      store.close();
      // A v1 client must reject the opted-in mirror database rather than downgrade it.
      const legacy = new DatabaseSync(path.join(root, "review.sqlite"));
      expect((legacy.prepare("PRAGMA user_version").get() as any).user_version).toBe(2);
      legacy.close();
      store = new Store(root);
      const recovered = new HostedMirror(store);
      expect(recovered.snapshot()).toEqual(snapshot);
      expect(store.get("comment", "old").text).toBe("retain");
      expect(store.get("meta", "project").sessionId).toBe("original");
      recovered.end();
      expect(() => recovered.apply({ ...snapshot, cursor: 4 })).toThrow(/ended/);
      expect(recovered.snapshot()).toEqual(snapshot);
    } finally { store.close(); await rm(root, { recursive: true, force: true }); }
  });
});
