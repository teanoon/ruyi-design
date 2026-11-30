import { Pool } from "pg";
import { z } from "zod";
import { ensure } from "../../../../packages/shared/src/core/errors.js";
import { HostedDatabase } from "../hosted/database.js";
import { HostedOperators } from "../hosted/billing/operators.js";
import { readProtectedInput } from "../../../../packages/shared/src/core/protected-input.js";

export async function hostedOperatorCommand(action: string | undefined, input: { email?: string; stdin?: boolean }) {
  ensure(action === "provision" || action === "recover" || action === "disable", "operator_command_invalid",
    "用法：ruyi-design hosted-operator [provision|recover|disable] --email <运维邮箱>");
  const email = z.string().trim().toLowerCase().pipe(z.email()).safeParse(input.email);
  ensure(email.success, "invalid_email", "请提供运维身份的邮箱。");
  const connectionString = process.env.DATABASE_URL;
  ensure(connectionString, "invalid_config", "请通过受保护环境配置 DATABASE_URL。");
  const db = new HostedDatabase(new Pool({ connectionString, max: 1, connectionTimeoutMillis: 10000 }));
  try {
    const operators = new HostedOperators(db);
    if (action === "disable") await operators.disable(email.data);
    else {
      const secret = await readProtectedInput(!!input.stdin, "输入运维密码（内容隐藏）：");
      const password = secret.replace(/\r?\n$/, "");
      ensure(password.length >= 12 && password.length <= 1024, "invalid_password", "运维密码须为 12 至 1024 个字符。");
      await operators.provision(email.data, password, action === "recover");
    }
    console.log("运维身份操作已完成。");
  } finally { await db.pool.end(); }
}
