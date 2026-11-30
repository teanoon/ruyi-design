import { internalSitePath, sitePath } from "../../contracts/site-routes.js";

export const workspacePrefix = document.querySelector<HTMLMetaElement>('meta[name="ruyi-workspace-prefix"]')?.content ?? "";
const sections = document.querySelector<HTMLMetaElement>('meta[name="ruyi-site-routes"]')?.content === "sections";

export function workspaceAssetPath(path: string) {
  return workspacePrefix + path;
}

export function workspacePath(path: string) {
  if (!path.startsWith("/") || path.startsWith("//")) return path;
  return sections ? sitePath(path, workspacePrefix) : workspaceAssetPath(path);
}

export function pageRoute(path: string) {
  return sections ? internalSitePath(path, workspacePrefix) : path.slice(workspacePrefix.length) || "/";
}

export function sharePath() {
  return sections ? "/share?site=membership" : workspacePath("/");
}
