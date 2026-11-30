import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/unit/*.test.ts", "tests/integration/server.test.ts"],
    exclude: [
      "tests/unit/hosted-alipay.test.ts",
      "tests/unit/hosted-deployment.test.ts",
      "tests/unit/hosted-fc-s3.test.ts",
      "tests/unit/hosted-reconciliation.test.ts",
      "tests/unit/hosted-synchronization.test.ts",
    ],
    testTimeout: 30000,
    fileParallelism: false,
  },
});
