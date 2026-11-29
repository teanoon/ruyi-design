#!/usr/bin/env node
import { parseArgs } from "node:util";
import path from "node:path";
import { BRAND } from "../contracts/brand.js";

try {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      client: { type: "string" },
      stdin: { type: "boolean" },
      email: { type: "string" },
      "replace-account": { type: "boolean" },
      project: { type: "string" },
      design: { type: "string" },
      json: { type: "boolean" },
      verbose: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  });
  const command = values.help ? undefined : positionals[0];
  if (command === "mcp") {
    const { runMcp } = await import("../mcp/index.js");
    await runMcp();
  } else if (command === "hosted") {
    const { runHosted } = await import("../hosted/index.js");
    await runHosted();
  } else if (command === "hosted-operator") {
    const { hostedOperatorCommand } = await import("./hosted-operator.js");
    if (positionals.length !== 2) throw new Error("用法：ruyi-design hosted-operator [provision|recover|disable] --email <运维邮箱>");
    await hostedOperatorCommand(positionals[1], { email: values.email, stdin: values.stdin });
  } else if (command === "key") {
    const { accountKeyCommand } = await import("./account-key.js");
    if (positionals.length !== 2) throw new Error("用法：ruyi-design key set | key status | key clear");
    await accountKeyCommand(positionals[1], { stdin: values.stdin, replaceAccount: values["replace-account"] });
  } else if (command === "setup") {
    const { setup } = await import("../skills/index.js");
    if (values.client !== "codex")
      throw new Error("Use setup --client codex --project <absolute-root>");
    console.log(
      JSON.stringify(
        await setup(path.resolve(values.project ?? process.cwd())),
        null,
        2,
      ),
    );
  } else if (command === "doctor") {
    const { collectDoctor, doctorExitCode, renderDoctor } = await import("./doctor.js");
    const report = await collectDoctor({
      project: path.resolve(values.project ?? process.cwd()),
      design: values.design ? path.resolve(values.design) : undefined,
    });
    console.log(renderDoctor(report, values));
    process.exitCode = doctorExitCode(report);
  } else
    console.log(
      `${BRAND.product} · ${BRAND.englishName}\n${BRAND.signature} · ${BRAND.tagline}\n\n${BRAND.cli} mcp\n${BRAND.cli} key set | key status | key clear\n${BRAND.cli} setup --client codex --project <root>\n${BRAND.cli} doctor [--project <root>] [--design <directory>] [--json] [--verbose]\n\nDoctor 默认显示文本摘要；--json 输出机器可读 JSON；--verbose 显示完整候选诊断。`,
    );
} catch (e: any) {
  console.error(e.message);
  process.exitCode = 1;
}
