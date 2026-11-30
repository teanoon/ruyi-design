import type { S3Client } from "@aws-sdk/client-s3";
import { ListObjectsV2Command } from "@aws-sdk/client-s3";
import Fastify from "fastify";
import { setTimeout } from "node:timers/promises";
import { expect, it, vi } from "vitest";
import { fcObjectStore } from "../../apps/hosted/src/hosted/fc-s3.js";

it("keeps OSS credentials scoped to each FC invocation, including concurrent requests", async () => {
  const destroy = vi.fn();
  const createClient = vi.fn((credentials: { accessKeyId: string; sessionToken: string }) => ({
    async send() { return [credentials.accessKeyId, credentials.sessionToken]; },
    destroy,
  }) as unknown as S3Client);
  const store = fcObjectStore(createClient);
  const app = Fastify();
  app.get("/check", async request => {
    expect(request.headers["x-fc-access-key-id"]).toBeUndefined();
    expect(request.headers["x-fc-access-key-secret"]).toBeUndefined();
    expect(request.headers["x-fc-security-token"]).toBeUndefined();
    await setTimeout(10);
    const command = new ListObjectsV2Command({ Bucket: "test-bucket" });
    return [await store.client.send(command), await store.client.send(command)];
  });
  app.addHook("onRequest", store.onRequest);
  const invoke = (value: string) => app.inject({ url: "/check", headers: {
    "x-fc-access-key-id": value, "x-fc-access-key-secret": "test-secret", "x-fc-security-token": `${value}-token`,
  } });
  try {
    const [first, second, missing, invalid] = await Promise.all([
      invoke("first"), invoke("second"), app.inject("/check"), invoke("duplicate, credentials"),
    ]);
    expect(first.json()).toEqual([["first", "first-token"], ["first", "first-token"]]);
    expect(second.json()).toEqual([["second", "second-token"], ["second", "second-token"]]);
    expect(missing.statusCode).toBe(503);
    expect(invalid.statusCode).toBe(503);
    expect(createClient).toHaveBeenCalledTimes(2);
  } finally {
    await app.close();
  }
});
