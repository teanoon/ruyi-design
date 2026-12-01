import { launchValidationBrowser } from "../../core/browser/index.js";
import { exampleAttribute } from "../../../../shared/src/contracts/bridge.js";
import { previewEntries } from "../../../../shared/src/contracts/catalog.js";
import type { Revision } from "../../core/revisions/index.js";
import { ensure } from "../../../../shared/src/core/errors.js";

export async function validateRevision(revision: Revision, base: string) {
  const { browser } = await launchValidationBrowser();
  try {
    for (const combo of previewEntries(revision.manifest)) {
      const device = revision.manifest.devices.find(
        (d) => d.id === combo.deviceId,
      )!;
      const context = await browser.newContext({
        viewport: { width: device.width, height: device.height },
      });
      const page = await context.newPage();
      const errors: string[] = [];
      page.on("pageerror", (e) => errors.push(e.message));
      page.on("response", (r) => {
        if (r.status() >= 400 && !r.url().endsWith("/favicon.ico"))
          errors.push(`${r.status()} ${r.url()}`);
      });
      page.on("requestfailed", (r) =>
        errors.push(`${r.failure()?.errorText}: ${r.url()}`),
      );
      const url = new URL(`/r/${revision.id}/${combo.entry.path}`, base);
      for (const [k, v] of Object.entries(combo.entry.query))
        url.searchParams.set(k, v);
      url.hash = combo.entry.hash;
      try {
        const response = await page.goto(url.href, {
          waitUntil: "networkidle",
          timeout: 15000,
        });
        ensure(response?.ok(), "entry_failed", `Entry failed: ${combo.name}`);
        await page.waitForTimeout(100);
        if ("exampleIds" in combo) {
          const roots = await page.evaluate(attribute => {
            const selector = `[${attribute}]`;
            return [...document.querySelectorAll(selector)].map(element => ({
              id: element.getAttribute(attribute),
              nested: !!element.parentElement?.closest(selector),
            }));
          }, exampleAttribute);
          ensure(roots.length === combo.exampleIds.length && roots.every((root, index) =>
            !root.nested && root.id === combo.exampleIds[index]),
          "invalid_overview", `${combo.name} / ${combo.deviceId}: Expected ordered example roots ${combo.exampleIds.join(", ")}`);
        }
        ensure(
          !errors.length,
          "validation_failed",
          `${combo.name}: ${errors.join("; ")}`,
        );
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
}
