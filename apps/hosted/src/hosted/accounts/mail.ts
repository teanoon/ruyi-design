import { randomUUID } from "node:crypto";
import { mkdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import nodemailer from "nodemailer";
import { ensure } from "../../../../../packages/shared/src/core/errors.js";
import type { AccountMail } from "./service.js";

type SmtpConfig = { host?: string; port?: number; user?: string; password?: string; from?: string };

export async function accountMail(origin: URL, options: { relay?: string; credential?: string; capture?: string; smtp?: SmtpConfig }): Promise<AccountMail | undefined> {
  const { relay, credential, capture, smtp } = options;
  const useSmtp = smtp && Object.values(smtp).some(value => value !== undefined);
  if (!relay && !credential && !capture && !useSmtp) return;
  ensure(origin.protocol === "https:", "invalid_config", "Account mail requires a trusted HTTPS workspace");
  if (useSmtp) {
    const { host, port, user, password, from } = smtp;
    ensure(!relay && !credential && !capture && host && port && user && password && from === user,
      "invalid_config", "SMTP requires complete credentials, matching sender and user, and a single mail adapter");
    const transport = nodemailer.createTransport({
      host, port, secure: false, requireTLS: true,
      auth: { user, pass: password }, tls: { servername: host, rejectUnauthorized: true },
      connectionTimeout: 6000, greetingTimeout: 6000, socketTimeout: 6000,
      disableFileAccess: true, disableUrlAccess: true,
    });
    return {
      async send(message) {
        const verify = message.purpose === "verify";
        const subject = verify ? "如意设计邮箱验证" : "如意设计密码重置";
        const action = verify ? "验证邮箱" : "重置密码";
        const instructions = "code" in message
          ? `你的邮箱验证码为 ${message.code}，10 分钟内有效。`
          : `请打开以下链接${action}：\n${message.url.href}`;
        await transport.sendMail({ from, to: message.recipient, subject, text: `${instructions}\n\n如非本人操作，请忽略此邮件。` });
      },
    };
  }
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
