import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import { HostedKeyStore } from "../hosted/account-key.js";
import { ensure } from "../core/errors.js";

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

export async function accountKeyCommand(action: string | undefined, options: { stdin?: boolean; replaceAccount?: boolean }) {
  const store = new HostedKeyStore();
  if (action === "set") {
    const account = await store.configure(await readProtectedInput(!!options.stdin), options.replaceAccount);
    console.log(`已配置如意设计账号 ${account.name}。`);
  } else if (action === "clear") {
    await store.clear();
    console.log("已清除本机的如意设计 API Key。");
  } else if (action === "status") {
    const account = await store.read();
    console.log(account ? `本机已配置账号 ${account.name}。` : "本机尚未配置如意设计 API Key。");
  } else {
    throw new Error("用法：ruyi-design key set [--stdin] [--replace-account] | key status | key clear");
  }
}
