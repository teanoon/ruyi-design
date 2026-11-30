import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import { ensure } from "./errors.js";

export async function readProtectedInput(stdin: boolean, prompt = "输入如意设计 API Key（内容隐藏）：") {
  if (stdin) {
    ensure(!process.stdin.isTTY, "protected_input_required", "请从受保护的管道传入凭证，或使用交互式输入。");
    let input = "";
    process.stdin.setEncoding("utf8");
    for await (const chunk of process.stdin) {
      input += chunk;
      ensure(input.length <= 1028, "invalid_account_key", "输入的 API Key 无效。");
    }
    return input;
  }
  ensure(process.stdin.isTTY, "protected_input_required", "请在终端输入 API Key，或通过 --stdin 从受保护的管道传入。");
  const muted = new Writable({ write(_chunk, _encoding, callback) { callback(); } });
  const readline = createInterface({ input: process.stdin, output: muted, terminal: true, historySize: 0 });
  process.stderr.write(prompt);
  try {
    return await new Promise<string>((resolve, reject) => {
      readline.once("SIGINT", () => reject(new Error("已取消输入。")));
      readline.once("close", () => reject(new Error("未输入 API Key。")));
      readline.question("", resolve);
    });
  } finally {
    readline.close();
    process.stderr.write("\n");
  }
}
