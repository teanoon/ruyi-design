import { createHash, createHmac, randomBytes, scrypt, timingSafeEqual } from "node:crypto";

const cost = { N: 32768, r: 8, p: 2, maxmem: 64 * 1024 * 1024 };
const digestSize = 32;
const saltSize = 16;

function derive(password: string, salt: Buffer) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, digestSize, cost, (error, digest) => error ? reject(error) : resolve(digest));
  });
}

export async function passwordDigest(password: string) {
  const salt = randomBytes(saltSize);
  return `scrypt-v1:${salt.toString("hex")}:${(await derive(password, salt)).toString("hex")}`;
}

export async function passwordMatches(password: string, stored?: string) {
  // Unknown accounts take the same derivation path as known accounts.
  const fields = /^scrypt-v1:([a-f0-9]{32}):([a-f0-9]{64})$/.exec(stored ?? "");
  const salt = fields ? Buffer.from(fields[1], "hex") : Buffer.alloc(saltSize);
  const expected = fields ? Buffer.from(fields[2], "hex") : Buffer.alloc(digestSize);
  const match = timingSafeEqual(await derive(password, salt), expected);
  return Boolean(fields && match);
}

export const newToken = () => randomBytes(32).toString("base64url");
export const tokenDigest = (token: string) => createHash("sha256").update(token).digest("hex");
export const csrfToken = (session: string) => createHmac("sha256", session).update("ruyi-account-csrf-v1").digest("hex");

export function matchesCsrf(session: string, supplied?: string) {
  return !!supplied && /^[a-f0-9]{64}$/.test(supplied) &&
    timingSafeEqual(Buffer.from(csrfToken(session), "hex"), Buffer.from(supplied, "hex"));
}
