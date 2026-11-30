import { HostedKeyStore } from "../hosted/account-key.js";
import { readProtectedInput } from "../../../shared/src/core/protected-input.js";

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
