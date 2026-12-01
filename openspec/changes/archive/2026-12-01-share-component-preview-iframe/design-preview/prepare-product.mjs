import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const output = process.argv[2];
if (!output) throw new Error("Supply a new directory for the generated preview");
const destination = path.resolve(output);
const source = path.resolve(import.meta.dirname, "../../../../../design");
const product = JSON.parse(await readFile(path.join(source, "manifest.json"), "utf8"));
const examples = {};
const manifest = {
  ...product,
  components: product.components.map((component) => {
    if (component.examples.length === 1) return component;
    const entries = {};
    const devices = {};
    for (const { id: device } of product.devices) {
      const applicable = component.examples.filter(({ entries }) => entries[device]);
      if (!applicable.length) continue;
      devices[device] = applicable.map(({ id, name, entries }) => ({
        id, name, state: entries[device].query?.state ?? id,
      }));
      entries[device] = { path: "component.html", query: { component: component.id, device } };
    }
    examples[component.id] = { name: component.name, devices };
    return { ...component, overview: undefined, examples: [{ id: "overview", name: "状态总览", entries }] };
  }),
};

await mkdir(destination);
for (const file of ["component.html", "component.js"]) {
  await cp(path.join(import.meta.dirname, file), path.join(destination, file));
}
for (const folder of ["assets", "components", "pages", "showcases", "tokens"]) {
  await cp(path.join(source, folder), path.join(destination, folder), { recursive: true });
}
await writeFile(path.join(destination, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
await writeFile(path.join(destination, "component-examples.js"), `export default ${JSON.stringify(examples)};\n`);
