const memberPages: Record<string, string> = {
  "/console/projects": "/membership",
  "/console/membership": "/membership/plan",
  "/console/orders": "/membership/orders",
  "/console/keys": "/membership/keys",
  "/console/account": "/membership/account",
};
const internalMembers = Object.fromEntries(Object.entries(memberPages).map(([internal, publicPath]) => [publicPath, internal]));

function parts(path: string) {
  const queryAt = path.indexOf("?");
  return queryAt < 0 ? [path, ""] : [path.slice(0, queryAt), path.slice(queryAt)];
}

export function sitePath(path: string, prefix: string) {
  const [pathname, query] = parts(path);
  if (memberPages[pathname]) return memberPages[pathname] + query;
  if (pathname.startsWith("/console/projects/")) return "/membership/projects/" + pathname.slice("/console/projects/".length) + query;
  if (pathname === "/operations/overview") return "/operation" + query;
  if (pathname.startsWith("/operations/")) return "/operation/" + pathname.slice("/operations/".length) + query;
  if (pathname === "/" && query.startsWith("?session=")) return "/share?site=membership&" + query.slice(1);
  if (pathname === "/" || pathname === "/guide" || pathname === "/pricing" || pathname.startsWith("/account/")) return path;
  return prefix + path;
}

/** Resolve public paths and legacy prefixed URLs to the same internal handlers. */
export function internalSitePath(path: string, prefix: string) {
  const [pathname, query] = parts(path);
  const canonical = pathname.replace(/\/$/, "") || "/";
  if (internalMembers[canonical]) return internalMembers[canonical] + query;
  if (canonical === "/membership/projects") return "/console/projects" + query;
  if (canonical.startsWith("/membership/projects/")) return "/console/projects/" + canonical.slice("/membership/projects/".length) + query;
  if (canonical === "/operation") return "/operations/overview" + query;
  if (canonical.startsWith("/operation/")) return "/operations/" + canonical.slice("/operation/".length) + query;
  if (canonical === "/share") return "/" + query;
  if (prefix && pathname.startsWith(prefix + "/")) return pathname.slice(prefix.length) + query;
  return path;
}

/** Redirect known page bookmarks while leaving API and asset requests on their original URLs. */
export function legacyPageTarget(url: string, prefix: string) {
  const [legacy, query] = parts(internalSitePath(url, prefix));
  const page = legacy.replace(/\/$/, "");
  const isPage = page === "/guide" || page === "/pricing" || Object.hasOwn(memberPages, page) ||
    /^\/console\/projects\/[a-f0-9-]+$/.test(page) ||
    /^\/account\/(login|register|verify|forgot|reset)$/.test(page) ||
    /^\/operations\/(login|overview|accounts|plans|subscriptions|orders|audit)$/.test(page);
  if (!isPage) return;
  const canonical = sitePath(page + query, prefix);
  if (canonical !== url) return canonical;
}
