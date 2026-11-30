import { parseArgs } from "node:util";

try {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { email: { type: "string" }, stdin: { type: "boolean" } },
  });
  if (positionals[0] === "hosted" && positionals.length === 1) {
    const { runHosted } = await import("../hosted/index.js");
    await runHosted();
  } else if (positionals[0] === "hosted-operator" && positionals.length === 2) {
    const { hostedOperatorCommand } = await import("./hosted-operator.js");
    await hostedOperatorCommand(positionals[1], values);
  } else {
    throw new Error("Usage: hosted | hosted-operator [provision|recover|disable] --email <email>");
  }
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
}
