import type { FastifyRequest } from "fastify";

export function workspaceCookie(origin: URL, label: string) {
  const path = origin.pathname.endsWith("/") ? origin.pathname : origin.pathname + "/";
  const name = path === "/" ? `__Host-ruyi-${label}` : `__Secure-ruyi-${label}-${Buffer.from(path).toString("base64url")}`;
  return {
    read(request: FastifyRequest) {
      return request.headers.cookie?.split(";").map(part => part.trim())
        .find(part => part.startsWith(name + "="))?.slice(name.length + 1);
    },
    header(value: string, sameSite: "Lax" | "Strict", maxAge?: number) {
      return `${name}=${value}; Path=${path}${maxAge === undefined ? "" : `; Max-Age=${maxAge}`}; Secure; HttpOnly; SameSite=${sameSite}`;
    },
  };
}
