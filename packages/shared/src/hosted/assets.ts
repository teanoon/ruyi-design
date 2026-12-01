import { createHash } from "node:crypto";
import path from "node:path";
import { lstat, readFile } from "node:fs/promises";
import { previewEntries } from "../contracts/catalog.js";
import { hostedId, hostedRevisionSchema, type HostedRevision } from "../contracts/hosted.js";
import { validateReferences, safeFile } from "../core/catalog/index.js";
import { ensure } from "../core/errors.js";

const extensions = new Set([".html", ".css", ".js", ".mjs", ".json", ".svg", ".png", ".jpg", ".jpeg", ".webp", ".gif", ".ico", ".woff", ".woff2", ".ttf", ".mp4", ".webm"]);
export const assetHash = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");
/** JSONB may reorder object keys. Protocol digests must not depend on that order. */
export function hostedDigest(value: unknown): string {
  const canonical = (input: any): any => Array.isArray(input) ? input.map(canonical)
    : input && typeof input === "object" ? Object.fromEntries(Object.keys(input).sort().filter(key => input[key] !== undefined).map(key => [key, canonical(input[key])])) : input;
  return assetHash(JSON.stringify(canonical(value)));
}

export function validateHostedRevision(input: unknown): HostedRevision {
  const revision = hostedRevisionSchema.parse(input);
  validateReferences(revision.manifest);
  const paths = new Set<string>();
  let total = 0;
  for (const file of revision.files) {
    ensure(!paths.has(file.path), "duplicate_asset", "Duplicate resource path");
    ensure(extensions.has(path.posix.extname(file.path).toLowerCase()), "invalid_asset", "Unsupported resource type");
    ensure(!file.path.split("/").some(p => !p || p === "." || p === "..") && !/[\u0000-\u001f]/.test(file.path), "invalid_asset", "Invalid resource path");
    paths.add(file.path);
    total += file.size;
  }
  ensure(total <= 64 * 1024 * 1024, "asset_limit", "Design exceeds 64 MiB");
  ensure(paths.has("manifest.json"), "missing_asset", "Manifest resource required");
  for (const combo of previewEntries(revision.manifest)) {
    ensure(combo.entry.path.endsWith(".html") && paths.has(combo.entry.path), "missing_asset", "Missing HTML entry");
  }
  for (const component of revision.manifest.components)
    for (const file of component.implementation) ensure(paths.has(file), "missing_asset", "Missing component resource");
  return revision;
}

/** No archive extraction: upload each declared regular file with a verified hash. */
export async function readHostedAsset(root: string, relative: string) {
  const resolved = await safeFile(root, relative);
  let current = root;
  for (const part of relative.split("/")) {
    current = path.join(current, part);
    ensure(!(await lstat(current)).isSymbolicLink(), "invalid_asset", "Symbolic links cannot be uploaded");
  }
  return readFile(resolved);
}

export function objectKey(shareId: string, revisionId: string, file: string) {
  hostedId.parse(shareId);
  hostedId.parse(revisionId);
  ensure(/^[a-f0-9]{64}$/.test(file), "invalid_asset", "Expected content digest");
  return `${shareId}/${revisionId}/${file}`;
}

export interface AssetStore {
  health?(): Promise<void>;
  put(key: string, bytes: Uint8Array): Promise<void>;
  get(key: string): Promise<Uint8Array>;
  deletePrefix(prefix: string): Promise<void>;
}
