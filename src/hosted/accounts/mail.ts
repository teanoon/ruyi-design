import { randomUUID } from "node:crypto";
import { mkdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { ensure } from "../../core/errors.js";
import type { AccountMail } from "./service.js";

export async function accountMail(origin: URL, options: { relay?: string; credential?: string; capture?: string }): Promise<AccountMail | undefined> {
  const { relay, credential, capture } = options;
  if (!relay && !credential && !capture) return;
  ensure(origin.protocol === "https:", "invalid_config", "Account mail requires a trusted HTTPS workspace");
  if (capture) {
    ensure(!relay && !credential && origin.hostname.endsWith(".dev.test") && path.isAbsolute(capture),
      "invalid_config", "Mail capture is available only at a local dev.test workspace");
    await mkdir(capture, { mode: 0o700, recursive: true });
    const metadata = await stat(capture);
    ensure(metadata.isDirectory() && !(metadata.mode & 0o077),
      "invalid_config", "Mail capture requires a private inbox directory");
    return {
      async send(message) {
        await writeFile(path.join(capture, `${randomUUID()}.json`), JSON.stringify(message), { mode: 0o600, flag: "wx" });
      },
    };
  }

  ensure(relay && credential, "invalid_config", "Both the mail relay URL and its credential are required");
  const endpoint = new URL(relay);
  ensure(endpoint.protocol === "https:" && !endpoint.username && !endpoint.password && !endpoint.hash,
    "invalid_config", "The mail relay requires an HTTPS URL");
  return {
    async send(message) {
      const response = await fetch(endpoint, {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(10000),
        headers: { Authorization: `Bearer ${credential}`, "Content-Type": "application/json" },
        body: JSON.stringify(message),
      });
      await response.body?.cancel();
      ensure(response.ok, "mail_delivery_failed", "Account mail delivery failed", 503);
    },
  };
}
