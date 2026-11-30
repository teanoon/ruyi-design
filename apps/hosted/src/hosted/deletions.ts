import { HeadObjectCommand, GetObjectCommand, PutObjectCommand, ListObjectsV2Command } from "@aws-sdk/client-s3";
import { createHash } from "node:crypto";
import { hostedId, digestSchema } from "../../../../packages/shared/src/contracts/hosted.js";
import type { ObjectStoreClient } from "./fc-s3.js";

export type DeletionRecord = { shareId: string; creationKey: string; closedAt: number };
/** This namespace is excluded from review backups and stores no user content. */
export class DeletionLedger {
  constructor(readonly client: ObjectStoreClient, readonly bucket: string, readonly prefix = "") {}
  private async exists(key: string) {
    key = this.prefix + key;
    if (this.prefix) {
      const page = await this.client.send(new ListObjectsV2Command({ Bucket: this.bucket, Prefix: key, MaxKeys: 1 }));
      return page.Contents?.[0]?.Key === key;
    }
    try { await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key })); return true; }
    catch (error: any) { if (error.$metadata?.httpStatusCode === 404) return false; throw error; }
  }
  has(shareId: string) { hostedId.parse(shareId); return this.exists(`shares/${shareId}.json`); }
  creationClosed(key: string) { digestSchema.parse(key); return this.exists(`creations/${key}.json`); }
  async record(record: DeletionRecord) {
    hostedId.parse(record.shareId); digestSchema.parse(record.creationKey);
    const body = JSON.stringify(record);
    // Either marker fails closed. A retry completes a partially recorded deletion.
    await this.client.send(new PutObjectCommand({ Bucket: this.bucket, Key: `${this.prefix}shares/${record.shareId}.json`, Body: body }));
    await this.client.send(new PutObjectCommand({ Bucket: this.bucket, Key: `${this.prefix}creations/${record.creationKey}.json`, Body: body }));
  }
  async recordArchives(shareId: string, requestIds: string[]) {
    hostedId.parse(shareId); requestIds.forEach(id => hostedId.parse(id));
    const sorted = [...new Set(requestIds)].sort();
    const key = createHash('sha256').update(JSON.stringify(sorted)).digest('hex');
    await this.client.send(new PutObjectCommand({ Bucket: this.bucket, Key: `${this.prefix}archives/${shareId}/${key}.json`, Body: JSON.stringify({ shareId, requestIds: sorted }) }));
  }
  async archivedRequests(shareId: string) {
    hostedId.parse(shareId);
    const ids = new Set<string>(); let token: string | undefined;
    do {
      const page = await this.client.send(new ListObjectsV2Command({ Bucket: this.bucket, Prefix: `${this.prefix}archives/${shareId}/`, ContinuationToken: token }));
      for (const item of page.Contents ?? []) {
        const object = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: item.Key }));
        const record = JSON.parse(await object.Body!.transformToString());
        if (record.shareId !== shareId || !Array.isArray(record.requestIds)) throw new Error('Invalid archive deletion record');
        for (const id of record.requestIds) ids.add(hostedId.parse(id));
      }
      token = page.NextContinuationToken;
    } while (token);
    return [...ids];
  }
  async records() {
    const records: DeletionRecord[] = []; let token: string | undefined;
    do {
      const page = await this.client.send(new ListObjectsV2Command({ Bucket: this.bucket, Prefix: `${this.prefix}shares/`, ContinuationToken: token }));
      for (const item of page.Contents ?? []) {
        const object = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: item.Key }));
        const record = JSON.parse(await object.Body!.transformToString()) as DeletionRecord;
        hostedId.parse(record.shareId); digestSchema.parse(record.creationKey); records.push(record);
      }
      token = page.NextContinuationToken;
    } while (token);
    return records;
  }
}
