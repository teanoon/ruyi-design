import { execFileSync } from "node:child_process";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "vite";
import { z } from "zod";
import { hostedServiceConfiguration } from "./configure-hosted-service.mjs";

const root = path.resolve(import.meta.dirname, "..");
const target = process.argv[2];
if (target !== "mcp" && target !== "hosted") throw new Error("Choose mcp or hosted");
const mcp = target === "mcp";
const workspace = path.join(root, mcp ? "packages/mcp" : "apps/hosted");
const dist = path.join(workspace, "dist");
const sharedBrowser = path.join(root, "packages/shared/src/browser");
await rm(dist, { recursive: true, force: true });
const tsc = fileURLToPath(new URL("./bin/tsc", import.meta.resolve("typescript/package.json")));
execFileSync(process.execPath, [tsc, "-p", path.join(workspace, "tsconfig.json"), "--noEmit", "false"], {
  cwd: root, stdio: "inherit",
});

// Browser sources are type-checked alongside the runtime, then emitted by Vite.
await rm(path.join(dist, "packages/shared/src/browser"), { recursive: true, force: true });
const browser = path.join(sharedBrowser, "workspace");
const publicDir = path.join(sharedBrowser, "assets");
const outDir = path.join(dist, "workspace");
await build({
  configFile: false,
  root: browser,
  publicDir,
  build: { outDir, emptyOutDir: true },
});
if (!mcp) {
  await rm(path.join(dist, "apps/hosted/src/browser"), { recursive: true, force: true });
  const { version } = JSON.parse(await readFile(path.join(root, "config/website.json"), "utf8"));
  if (typeof version !== "string" || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z]+(?:[.-][0-9A-Za-z]+)*)?$/.test(version)) {
    throw new Error("Set a valid website version in config/website.json");
  }
  const portal = path.join(workspace, "src/browser/workspace");
  await build({
    configFile: false,
    root: portal,
    publicDir: false,
    plugins: [{
      name: "ruyi-website-version",
      transformIndexHtml: () => [{
        tag: "meta", attrs: { name: "ruyi-website-version", content: version }, injectTo: "head",
      }],
    }],
    build: { outDir, emptyOutDir: false, rollupOptions: { input: path.join(portal, "portal.html") } },
  });
  await cp(path.join(root, "examples/starter/design"), path.join(dist, "website-demo"), { recursive: true });
}
await build({
  configFile: false,
  build: {
    outDir: path.join(dist, "bridge"),
    emptyOutDir: true,
    lib: {
      entry: path.join(sharedBrowser, "bridge/index.ts"),
      name: "RuyiDesignReviewBridge",
      formats: ["iife"],
      fileName: () => "bridge.js",
    },
  },
});
if (mcp) {
  const { origin, accountPath, profile } = await hostedServiceConfiguration(root);
  await writeFile(path.join(dist, "packages/mcp/src/contracts/hosted-service-origin.js"),
    `// Maintainer build configuration (${profile}).\nexport const HOSTED_SERVICE_ORIGIN = ${origin === null ? "undefined" : JSON.stringify(origin)};\nexport const HOSTED_ACCOUNT_PATH = ${JSON.stringify(accountPath)};\n`);
  console.log(`Hosted service profile: ${profile}${origin === null ? " (not configured)" : ""}`);
  for (const directory of ["skills", "examples", "docs", "schemas"]) {
    await rm(path.join(workspace, directory), { recursive: true, force: true });
  }
  for (const file of ["LICENSE", "THIRD_PARTY_NOTICES.md", "README.md", "README.zh-CN.md", "skills", "examples/starter"]) {
    await cp(path.join(root, file), path.join(workspace, file), { recursive: true });
  }
  await mkdir(path.join(workspace, "docs"), { recursive: true });
  for (const file of ["asset-contract.md", "brand-guidelines.md", "getting-started.md", "hosted-review.md", "licensing.md", "mcp.md", "migration-to-ruyi-design.md", "releasing.md", "screenshots", "security.md"]) {
    await cp(path.join(root, "docs", file), path.join(workspace, "docs", file), { recursive: true });
  }
  const { manifestSchema } = await import(pathToFileURL(path.join(dist, "packages/shared/src/contracts/catalog.js")).href);
  await mkdir(path.join(workspace, "schemas"), { recursive: true });
  const schema = JSON.stringify(z.toJSONSchema(manifestSchema), null, 2) + "\n";
  await writeFile(path.join(workspace, "schemas/manifest.schema.json"), schema);
  const repositorySchema = path.join(root, "schemas/manifest.schema.json");
  if ((await readFile(repositorySchema, "utf8")) !== schema) await writeFile(repositorySchema, schema);
}
