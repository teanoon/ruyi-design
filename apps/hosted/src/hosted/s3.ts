import { HeadBucketCommand, PutObjectCommand, GetObjectCommand, ListObjectsV2Command, DeleteObjectsCommand } from "@aws-sdk/client-s3";
import { ensure } from "../../../../packages/shared/src/core/errors.js";
import { hostedId } from "../../../../packages/shared/src/contracts/hosted.js";
import type { AssetStore } from "../../../../packages/shared/src/hosted/assets.js";
import type { ObjectStoreClient } from "./fc-s3.js";

/** Bucket is private. All reads pass the application's live share gate. */
export class S3Assets implements AssetStore {
  constructor(readonly client: ObjectStoreClient, readonly bucket: string, readonly prefix = "") {}
  async health() {
    if (this.prefix) {
      await this.client.send(new ListObjectsV2Command({ Bucket: this.bucket, Prefix: this.prefix, MaxKeys: 1 }));
    } else await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
  }
  private key(key: string) {
    ensure(/^[a-f0-9-]{36}\/[a-f0-9-]{36}\/[a-f0-9]{64}$/.test(key), "invalid_asset", "Invalid object key");
    const [share, revision] = key.split("/");
    hostedId.parse(share); hostedId.parse(revision);
    return this.prefix + key;
  }
  async put(key: string, bytes: Uint8Array) {
    await this.client.send(new PutObjectCommand({ Bucket: this.bucket, Key: this.key(key), Body: bytes }));
  }
  async get(key: string) {
    const object = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: this.key(key) }));
    ensure(object.Body, "missing_asset", "Resource not found", 404);
    return object.Body.transformToByteArray();
  }
  async deletePrefix(prefix: string) {
    const parts = prefix.split("/");
    ensure(parts.at(-1) === "" && (parts.length === 2 || parts.length === 3), "invalid_asset", "Scoped deletion prefix required");
    parts.slice(0, -1).forEach(p => hostedId.parse(p));
    // Delete a page before listing again. This also handles >1000 resources.
    for (;;) {
      const page = await this.client.send(new ListObjectsV2Command({ Bucket: this.bucket, Prefix: this.prefix + prefix, MaxKeys: 1000 }));
      if (!page.Contents?.length) return;
      const result = await this.client.send(new DeleteObjectsCommand({ Bucket: this.bucket, Delete: { Objects: page.Contents.map(o => ({ Key: o.Key! })) } }));
      ensure(!result.Errors?.length, "cleanup_failed", "Object deletion failed", 503);
    }
  }
}
