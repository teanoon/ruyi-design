import { it, expect } from "vitest";
import { spawnSync } from "node:child_process";

it("rejects unsafe local Helm actions before contacting a cluster", () => {
  for (const args of [["up", "--context", "production"], ["up"], ["destroy", "--context", "kind-local"], ["forward", "--context", "kind-local"]]) {
    const result = spawnSync(process.execPath, ["deploy/local.mjs", ...args], { encoding: "utf8" });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Namespace is fixed to ruyi-local");
  }
});

it("refuses nonlocal contexts and unrelated namespaces before any cluster action", () => {
  for (const args of [
    ["destroy", "--context", "hobby-hk", "--namespace", "ruyi-hosted-test-guard"],
    ["destroy", "--context", "kind-local", "--namespace", "kube-system"],
    ["setup", "--namespace", "ruyi-hosted-test-guard"],
  ]) {
    const result = spawnSync(process.execPath, ["scripts/hosted-k8s.mjs", ...args], { encoding: "utf8" });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Require --context kind-local");
  }
});
