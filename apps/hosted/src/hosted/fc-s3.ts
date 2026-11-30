import { AsyncLocalStorage } from "node:async_hooks";
import type { S3Client } from "@aws-sdk/client-s3";
import type { onRequestHookHandler } from "fastify";
import { ensure } from "../../../../packages/shared/src/core/errors.js";

export type ObjectStoreClient = Pick<S3Client, "send" | "destroy">;
type TemporaryCredentials = { accessKeyId: string; secretAccessKey: string; sessionToken: string };

export function fcObjectStore(createClient: (credentials: TemporaryCredentials) => S3Client) {
  const requests = new AsyncLocalStorage<{ credentials: TemporaryCredentials; client?: S3Client }>();
  const onRequest: onRequestHookHandler = (request, reply, done) => {
    const take = (name: string) => {
      const value = request.headers[name];
      delete request.headers[name];
      return typeof value === "string" && /^[^\s,]+$/.test(value) ? value : undefined;
    };
    const accessKeyId = take("x-fc-access-key-id");
    const secretAccessKey = take("x-fc-access-key-secret");
    const sessionToken = take("x-fc-security-token");
    if (!accessKeyId || !secretAccessKey || !sessionToken) return done();

    const scope = { credentials: { accessKeyId, secretAccessKey, sessionToken }, client: undefined as S3Client | undefined };
    reply.raw.once("close", () => scope.client?.destroy());
    requests.run(scope, done);
  };
  const client: ObjectStoreClient = {
    destroy() { requests.getStore()?.client?.destroy(); },
    get send() {
      const scope = requests.getStore();
      ensure(scope, "oss_credentials_unavailable", "FC invocation credentials are required for object storage", 503);
      // A client per invocation keeps the AWS SDK's credential cache out of concurrent requests.
      const client = scope.client ??= createClient(scope.credentials);
      return client.send.bind(client);
    },
  };
  return { client, onRequest };
}
