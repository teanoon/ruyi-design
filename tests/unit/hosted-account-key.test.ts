import { afterEach, describe, expect, it, vi } from "vitest";
import { chmod, lstat, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { randomBytes, randomUUID } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { HostedKeyStore } from "../../packages/mcp/src/hosted/account-key.js";

vi.mock("../../packages/mcp/src/contracts/hosted-service-origin.js", () => ({ HOSTED_SERVICE_ORIGIN: "https://ruyi.dev.test", HOSTED_ACCOUNT_PATH: "/membership" }));
afterEach(() => vi.unstubAllGlobals());

describe("protected hosted plugin credentials", () => {
  it("checks the fixed origin, stores privately, supports clearing and guards account replacement", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "ruyi-key-test-"));
    try {
      const key = "ruyi_" + randomBytes(32).toString("base64url");
      const store = new HostedKeyStore(directory);
      let accountId = randomUUID();
      const fetcher = vi.fn(async (_url, _options) => Response.json({ accountId, name: "测试账号" }));
      vi.stubGlobal("fetch", fetcher);
      await expect(store.configure(key)).resolves.toEqual({ accountId, name: "测试账号", origin: "https://ruyi.dev.test" });
      expect(fetcher).toHaveBeenCalledWith("https://ruyi.dev.test/membership/api/account/plugin/identity", expect.objectContaining({
        redirect: "error", headers: { Authorization: "Bearer " + key },
      }));
      const file = path.join(directory, "hosted-key.json");
      if (process.platform !== "win32") expect((await lstat(file)).mode & 0o777).toBe(0o600);
      const previous = await readFile(file, "utf8");
      accountId = randomUUID();
      await expect(store.configure(key)).rejects.toMatchObject({ code: "account_changed" });
      expect(await readFile(file, "utf8")).toBe(previous);
      expect((await store.configure(key, true)).accountId).toBe(accountId);
      await store.clear();
      await expect(store.read()).resolves.toBeUndefined();
    } finally { await rm(directory, { recursive: true, force: true }); }
  });

  it.skipIf(process.platform === "win32")("refuses shared credential permissions and symbolic links", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "ruyi-key-test-"));
    const file = path.join(directory, "hosted-key.json");
    try {
      await writeFile(file, "{}", { mode: 0o644 });
      const store = new HostedKeyStore(directory);
      await expect(store.read()).rejects.toMatchObject({ code: "unsafe_key_storage" });
      await chmod(file, 0o600);
      await chmod(directory, 0o755);
      await expect(store.clear()).rejects.toMatchObject({ code: "unsafe_key_storage" });
      await chmod(directory, 0o700);
      await rm(file);
      const target = path.join(directory, "fixture");
      await writeFile(target, "untouched", { mode: 0o600 });
      await symlink(target, file);
      await expect(store.read()).rejects.toMatchObject({ code: "ELOOP" });
      expect(await readFile(target, "utf8")).toBe("untouched");
    } finally { await rm(directory, { recursive: true, force: true }); }
  });
});
