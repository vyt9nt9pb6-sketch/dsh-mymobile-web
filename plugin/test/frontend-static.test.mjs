import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createServer } from "../src/server.mjs";
import { DeviceStore } from "../src/store.mjs";

function tmp() { return fs.mkdtempSync(path.join(os.tmpdir(), "kwok-mobile-test-")); }

function fakeDist() {
  const d = tmp();
  fs.mkdirSync(path.join(d, "assets"));
  fs.writeFileSync(path.join(d, "index.html"), "<!doctype html><title>fake</title>");
  fs.writeFileSync(path.join(d, "assets", "app.js"), "console.log(1)");
  fs.writeFileSync(path.join(tmp(), "secret.txt"), "x");
  return d;
}

function paired(store) {
  const p = store.createPairing({ endpoints: [] });
  store.consumePairingTicket(p.pairingTicket);
  return store.registerDevice({ deviceId: "t", device: {} }).deviceToken;
}

async function start(store, options) {
  const { server } = createServer(store, { host: "127.0.0.1", port: 0, ...options });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { server, base: "http://127.0.0.1:" + server.address().port };
}

test("frontend skeleton is disabled by default", async () => {
  const store = new DeviceStore(path.join(tmp(), "devices.json"));
  const token = paired(store);
  const { server, base } = await start(store, { frontend: { distDir: fakeDist() } });
  const r = await fetch(base + "/kwok-mobile/ui/", { headers: { Authorization: "Device " + token } });
  assert.equal(r.status, 404);
  const hello = await (await fetch(base + "/kwok-mobile/v1/hello")).json();
  assert.equal(hello.data.ui, "app-bundled");
  server.close();
});

test("enabled skeleton requires device credential for index and assets", async () => {
  const store = new DeviceStore(path.join(tmp(), "devices.json"));
  const token = paired(store);
  const { server, base } = await start(store, { frontend: { enabled: true, distDir: fakeDist() } });

  assert.equal((await fetch(base + "/kwok-mobile/ui/")).status, 401);
  assert.equal((await fetch(base + "/kwok-mobile/ui/assets/app.js")).status, 401);
  // query-string credential is ignored
  assert.equal((await fetch(base + "/kwok-mobile/ui/?token=" + token)).status, 401);
  assert.equal((await fetch(base + "/kwok-mobile/ui/", { headers: { Authorization: "Device nope" } })).status, 401);

  const ok = await fetch(base + "/kwok-mobile/ui/", { headers: { Authorization: "Device " + token } });
  assert.equal(ok.status, 200);
  assert.match(ok.headers.get("content-type"), /text\/html/);
  assert.match(await ok.text(), /fake/);

  const js = await fetch(base + "/kwok-mobile/ui/assets/app.js", { headers: { Authorization: "Device " + token } });
  assert.equal(js.status, 200);
  assert.match(js.headers.get("content-type"), /javascript/);

  const redir = await fetch(base + "/kwok-mobile/ui", { headers: { Authorization: "Device " + token }, redirect: "manual" });
  assert.equal(redir.status, 308);

  const trav = await fetch(base + "/kwok-mobile/ui/..%2Fsecret.txt", { headers: { Authorization: "Device " + token } });
  assert.ok(trav.status === 400 || trav.status === 404);

  store.revokeByToken(token);
  assert.equal((await fetch(base + "/kwok-mobile/ui/", { headers: { Authorization: "Device " + token } })).status, 401);
  server.close();
});

test("enabled skeleton without dist reports unavailable", async () => {
  const store = new DeviceStore(path.join(tmp(), "devices.json"));
  const token = paired(store);
  const { server, base } = await start(store, { frontend: { enabled: true, distDir: path.join(tmp(), "missing") } });
  const r = await fetch(base + "/kwok-mobile/ui/", { headers: { Authorization: "Device " + token } });
  assert.equal(r.status, 501);
  assert.equal((await r.json()).error.code, "frontend-unavailable");
  server.close();
});
