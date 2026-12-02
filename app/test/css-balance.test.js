import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const publicDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../public");

// One missing "}" makes browsers drop every rule after it without any error.
test("every public stylesheet has balanced braces", async () => {
  const files = (await readdir(publicDir)).filter((name) => name.endsWith(".css"));
  assert.ok(files.length > 0);
  for (const name of files) {
    const css = (await readFile(path.join(publicDir, name), "utf8"))
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, "");
    let depth = 0;
    let line = 1;
    for (const ch of css) {
      if (ch === "\n") line += 1;
      if (ch === "{") depth += 1;
      if (ch === "}") depth -= 1;
      assert.ok(depth >= 0, `${name}: unexpected "}" near line ${line}`);
    }
    assert.equal(depth, 0, `${name}: ${depth} unclosed "{"`);
  }
});
