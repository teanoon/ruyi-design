import { constants } from "node:fs";
import { lstat, mkdir, open, rename, rm } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { ensure } from "../../../shared/src/core/errors.js";
import { assertHostedServiceOrigin, hostedAccountPath, hostedServiceOrigin } from "../contracts/hosted-service.js";

const keySchema = z.string().regex(/^ruyi_[A-Za-z0-9_-]{43}$/);
const identitySchema = z.object({ accountId: z.uuid(), name: z.string() });
const credentialSchema = identitySchema.extend({ origin: z.url(), key: keySchema });
export type ConfiguredKey = z.infer<typeof credentialSchema>;

export class HostedKeyStore {
  private readonly file: string;
  constructor(private readonly directory = path.join(homedir(), ".config", "ruyi-design")) {
    this.file = path.join(directory, "hosted-key.json");
  }

  private privatePath(metadata: { mode: number; uid: number }) {
    if (process.platform === "win32") return;
    ensure(!(metadata.mode & 0o077) && (process.getuid?.() ?? metadata.uid) === metadata.uid,
      "unsafe_key_storage", "如意设计凭证路径必须由当前用户独占。");
  }

  async read(): Promise<ConfiguredKey | undefined> {
    let handle;
    try {
      const directory = await lstat(this.directory);
      ensure(directory.isDirectory(), "unsafe_key_storage", "凭证目录无效。");
      this.privatePath(directory);
      handle = await open(this.file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
      throw error;
    }
    try {
      const metadata = await handle.stat();
      this.privatePath(metadata);
      ensure(metadata.isFile() && metadata.size <= 4096, "unsafe_key_storage", "凭证文件无效。");
      let parsed: unknown;
      try { parsed = JSON.parse(await handle.readFile("utf8")); }
      catch { ensure(false, "invalid_key_storage", "凭证文件无效，请重新设置 API Key。"); }
      const stored = credentialSchema.safeParse(parsed);
      ensure(stored.success, "invalid_key_storage", "凭证文件无效，请重新设置 API Key。");
      assertHostedServiceOrigin(stored.data.origin);
      return stored.data;
    } finally { await handle.close(); }
  }

  async configure(raw: string, replaceAccount = false) {
    const input = keySchema.safeParse(raw.trim());
    ensure(input.success, "invalid_account_key", "API Key 格式不正确。");
    const key = input.data, origin = hostedServiceOrigin();
    ensure(new URL(origin).protocol === "https:", "untrusted_hosted_origin", "账号凭证仅通过官方 HTTPS 来源验证。");
    const response = await fetch(`${origin}${hostedAccountPath()}/api/account/plugin/identity`, {
      redirect: "error", headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(15000),
    });
    ensure(response.ok, "account_key_invalid", "API Key 无效或当前官方服务无法验证。", response.status);
    const account = identitySchema.parse(await response.json());
    const previous = await this.read();
    ensure(replaceAccount || !previous || previous.accountId === account.accountId, "account_changed",
      "新 Key 属于不同账号。确认后用 key set --replace-account 配置；原项目仍绑定原账号。", 409);
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    const directory = await lstat(this.directory);
    ensure(directory.isDirectory(), "unsafe_key_storage", "凭证目录无效。");
    this.privatePath(directory);
    const temporary = path.join(this.directory, `.hosted-key-${randomUUID()}`);
    const handle = await open(temporary, "wx", 0o600);
    try {
      try { await handle.writeFile(JSON.stringify({ ...account, origin, key })); }
      finally { await handle.close(); }
      await rename(temporary, this.file);
    } finally { await rm(temporary, { force: true }); }
    return { ...account, origin };
  }

  async clear() {
    let directory;
    try { directory = await lstat(this.directory); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
      throw error;
    }
    ensure(directory.isDirectory(), "unsafe_key_storage", "凭证目录无效。");
    this.privatePath(directory);
    await rm(this.file, { force: true });
  }
}
