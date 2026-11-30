import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { defineConfig } from "vite";

const { version: websiteVersion } = JSON.parse(readFileSync(new URL("./config/website.json", import.meta.url), "utf8"));
if (typeof websiteVersion !== "string" || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z]+(?:[.-][0-9A-Za-z]+)*)?$/.test(websiteVersion)) {
  throw new Error("Set a valid website version in config/website.json");
}

export default defineConfig({
  root: "src/browser/workspace",
  base: "/",
  publicDir: "../assets",
  plugins: [{
    name: "ruyi-website-version",
    transformIndexHtml(_html, context) {
      if (basename(context.filename) === "portal.html") {
        return [{ tag: "meta", attrs: { name: "ruyi-website-version", content: websiteVersion }, injectTo: "head" }];
      }
    },
  }],
  build: { outDir: "../../../dist/workspace", emptyOutDir: true, rollupOptions: { input: ["src/browser/workspace/index.html", "src/browser/workspace/portal.html"] } },
});
