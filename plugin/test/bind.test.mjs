import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "../src/server.mjs";
import { DeviceStore } from "../src/store.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

test("refuses non-loopback bind", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kwok-mobile-test-"));
  const store = new DeviceStore(path.join(dir, "devices.json"));
  assert.throws(() => createServer(store, { host: "0.0.0.0", port: 38482 }), /non-loopback/);
});

test("hello and pair over loopback", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kwok-mobile-test-"));
  const store = new DeviceStore(path.join(dir, "devices.json"));
  process.env.KWOK_MOBILE_LAN_URLS = "http://192.168.0.10:38481";
  const { server } = createServer(store, { host: "127.0.0.1", port: 0 });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address();
  const hello = await fetch("http://127.0.0.1:" + port + "/kwok-mobile/v1/hello");
  const helloBody = await hello.json();
  assert.equal(helloBody.ok, true);
  assert.equal(helloBody.data.protocol, "kwok-mobile/1");
  assert.equal(helloBody.data.ui, "app-bundled");

  const { code } = store.createPairCode({ ttlMs: 60000 });
  const pairRes = await fetch("http://127.0.0.1:" + port + "/kwok-mobile/v1/pair", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      pairCode: code,
      deviceId: "test-device",
      device: { platform: "ios", name: "test" },
    }),
  });
  const pairBody = await pairRes.json();
  assert.equal(pairBody.ok, true);
  assert.ok(pairBody.data.deviceToken);
  assert.ok(pairBody.data.endpoints.some((e) => e.url === "http://192.168.0.10:38481"));

  const unauth = await fetch("http://127.0.0.1:" + port + "/kwok-mobile/v1/host/api/settings/describe");
  assert.equal(unauth.status, 401);

  const ticketRes = await fetch("http://127.0.0.1:" + port + "/kwok-mobile/v1/ws-ticket", {
    method: "POST",
    headers: { Authorization: "Device " + pairBody.data.deviceToken, "content-type": "application/json" },
    body: "{}",
  });
  const ticketBody = await ticketRes.json();
  assert.equal(ticketBody.ok, true);
  assert.ok(ticketBody.data.ticket);

  const plugins = await fetch("http://127.0.0.1:" + port + "/kwok-mobile/v1/plugins", {
    headers: { Authorization: "Device " + pairBody.data.deviceToken },
  });
  assert.equal(plugins.status, 501);
  const pluginsBody = await plugins.json();
  assert.equal(pluginsBody.error.code, "host-bridge-unwired");

  const ui = await fetch("http://127.0.0.1:" + port + "/kwok-mobile/v1/ui", {
    headers: { Authorization: "Device " + pairBody.data.deviceToken },
  });
  assert.equal(ui.status, 501);
  const uiBody = await ui.json();
  assert.equal(uiBody.error.code, "frontend-unavailable");

  server.close();
});
