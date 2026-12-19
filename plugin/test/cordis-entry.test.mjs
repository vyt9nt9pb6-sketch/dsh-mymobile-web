import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as entry from "../src/index.mjs";

const pluginDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function fakeCtx() {
  const calls = { register: 0, registerUpgrade: 0, listen: 0, effects: 0 };
  const routes = [];
  const disposers = [];
  const ctx = {
    webServer: {
      register(route) {
        calls.register++;
        routes.push(route);
        return () => {};
      },
      registerUpgrade() {
        calls.registerUpgrade++;
        return () => {};
      },
    },
    get() {
      return undefined;
    },
    effect(fn) {
      calls.effects++;
      const d = fn();
      if (typeof d === "function") disposers.push(d);
      return d;
    },
    logger: { warn() {}, info() {} },
  };
  return {
    ctx,
    calls,
    routes,
    dispose: () => disposers.forEach((d) => d()),
  };
}

test("package.json uses dsh.bundle.patch and has no dshPlugin field", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(pluginDir, "package.json"), "utf8"));
  assert.equal(pkg.dsh?.bundle?.patch, "./cordis.patch.yml");
  assert.equal("dshPlugin" in pkg, false);
  assert.ok(fs.existsSync(path.join(pluginDir, "cordis.patch.yml")));
});

test("cordis.patch.yml mounts the plugin inside an insert list", () => {
  const yml = fs.readFileSync(path.join(pluginDir, "cordis.patch.yml"), "utf8");
  const lines = yml.split("\n").filter((l) => l.trim() && !l.trim().startsWith("#"));
  assert.equal(lines[0].trim(), "- insert:");
  assert.ok(lines.some((l) => /^\s+- id: kwok-mobile-host\s*$/.test(l)));
  assert.ok(lines.some((l) => /^\s+name: kwok-mobile-host\s*$/.test(l)));
  assert.equal(lines.some((l) => /^- id:/.test(l)), false, "top-level - id: only overrides existing entries");
});

test("entry exports Cordis shape", () => {
  assert.equal(entry.name, "kwok-mobile-host");
  assert.deepEqual(entry.inject, ["webServer"]);
  assert.equal(typeof entry.apply, "function");
  assert.equal(entry.KWOK_MOBILE_ROUTE_ADAPTER.status, "verified-from-host-webserver-copy");
});

test("apply with routeAdapter null registers nothing", () => {
  const { ctx, calls, dispose } = fakeCtx();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kwok-mobile-test-"));
  entry.apply(ctx, { dataDir: dir, routeAdapter: null });
  assert.equal(calls.effects, 1);
  assert.equal(calls.register, 0);
  assert.equal(entry.PLUGIN_STATE.routesRegistered, false);
  dispose();
});

test("default adapter registers /kwok-mobile prefix with handler", () => {
  const { ctx, calls, routes, dispose } = fakeCtx();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kwok-mobile-test-"));
  entry.apply(ctx, { dataDir: dir });
  assert.equal(calls.register, 1);
  assert.ok(calls.registerUpgrade >= 1);
  assert.equal(entry.PLUGIN_STATE.upgradesRegistered, true);
  assert.equal(entry.PLUGIN_STATE.routesRegistered, true);
  assert.equal(routes[0].kind, "prefix");
  assert.equal(routes[0].path, "/kwok-mobile");
  assert.equal(typeof routes[0].handler, "function");
  dispose();
});

test("apply with a test adapter registers and unregisters on dispose", () => {
  const { ctx, dispose } = fakeCtx();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kwok-mobile-test-"));
  let removed = 0;
  const adapter = {
    status: "verified-on-world",
    registerHttp(_ws, { prefix, handler }) {
      assert.equal(prefix, "/kwok-mobile");
      assert.equal(typeof handler, "function");
      return () => {
        removed++;
      };
    },
  };
  entry.apply(ctx, { dataDir: dir, routeAdapter: adapter });
  assert.equal(entry.PLUGIN_STATE.routesRegistered, true);
  dispose();
  assert.equal(removed, 1);
});
