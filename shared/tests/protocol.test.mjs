import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const paths = JSON.parse(fs.readFileSync(path.join(root, "protocol/paths.json"), "utf8"));

test("draft paths include plugins and undecided ui", () => {
  assert.equal(paths.protocol, "kwok-mobile/1");
  assert.ok(paths.routes.some((r) => r.path === "/kwok-mobile/v1/plugins"));
  const ui = paths.routes.find((r) => r.path === "/kwok-mobile/v1/ui");
  assert.equal(ui.status, "path-undecided");
  assert.equal(paths.publicBase, "");
});
