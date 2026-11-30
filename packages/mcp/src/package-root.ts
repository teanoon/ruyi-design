import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const packageRoot = fileURLToPath(
  existsSync(new URL("../package.json", import.meta.url))
    ? new URL("../", import.meta.url)
    : new URL("../../../../", import.meta.url),
);
