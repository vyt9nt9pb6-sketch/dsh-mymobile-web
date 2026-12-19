import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DeviceStore } from "../src/store.mjs";
import { parseDeviceAuth, parseWsAuth } from "../src/auth.mjs";

test("pairing ticket is single-use", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kwok-mobile-test-"));
  const store = new DeviceStore(path.join(dir, "devices.json"));
  const p = store.createPairing({ endpoints: [{ kind: "lan", url: "http://192.168.0.10:38481" }] });
  assert.equal(p.protocol, "kwok-mobile/1");
  assert.equal(store.consumePairingTicket(p.pairingTicket).ok, true);
  assert.equal(store.consumePairingTicket(p.pairingTicket).ok, false);
});

test("6-digit pair code is single-use and persists hash only", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kwok-mobile-test-"));
  const file = path.join(dir, "devices.json");
  const store = new DeviceStore(file);
  const { code, expiresAt } = store.createPairCode({ ttlMs: 30 * 60 * 1000 });
  assert.match(code, /^\d{6}$/);
  assert.ok(expiresAt > Date.now());
  const raw = JSON.parse(fs.readFileSync(file, "utf8"));
  assert.equal(raw.pairCode.codeHash.length, 64);
  assert.equal(raw.pairCode.used, false);
  assert.ok(!JSON.stringify(raw).includes(code));
  assert.equal(store.consumePairCode(code).ok, true);
  assert.equal(store.consumePairCode(code).ok, false);
});

test("device token auth and revoke", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kwok-mobile-test-"));
  const store = new DeviceStore(path.join(dir, "devices.json"));
  const p = store.createPairing({ endpoints: [] });
  store.consumePairingTicket(p.pairingTicket);
  const reg = store.registerDevice({ deviceId: "dev-1", device: { platform: "ios" } });
  assert.ok(store.findByToken(reg.deviceToken));
  store.revokeByToken(reg.deviceToken);
  assert.equal(store.findByToken(reg.deviceToken).revoked, true);
});

test("ws ticket mint and single-use consume", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kwok-mobile-test-"));
  const store = new DeviceStore(path.join(dir, "devices.json"));
  const reg = store.registerDevice({ deviceId: "dev-ws", device: {} });
  const { ticket } = store.mintWsTicket(reg.deviceRecordId, { ttlMs: 60000 });
  const d1 = store.consumeWsTicket(ticket);
  assert.equal(d1.deviceRecordId, reg.deviceRecordId);
  assert.equal(store.consumeWsTicket(ticket), null);
});

test("parseDeviceAuth ignores query credentials", () => {
  const token = parseDeviceAuth({ headers: { authorization: "Device abc" }, url: "/x?token=leak" });
  assert.equal(token, "abc");
  const none = parseDeviceAuth({ headers: {}, url: "/x?token=leak" });
  assert.equal(none, null);
});

test("parseWsAuth accepts ticket query and protocol", () => {
  const a = parseWsAuth({ headers: {}, url: "/kwok-mobile/v1/host/plugins/events?ticket=t1" });
  assert.deepEqual(a, { kind: "ticket", value: "t1" });
  const b = parseWsAuth({
    headers: { "sec-websocket-protocol": "kwok.ticket.xyz, chat" },
    url: "/",
  });
  assert.deepEqual(b, { kind: "ticket", value: "xyz" });
});

test("devices persist across store reload", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kwok-mobile-test-"));
  const file = path.join(dir, "devices.json");
  const store = new DeviceStore(file);
  const reg = store.registerDevice({ deviceId: "persist", device: { platform: "ios" } });
  const store2 = new DeviceStore(file);
  assert.ok(store2.findByToken(reg.deviceToken));
  assert.equal(store2.findByToken(reg.deviceToken).revoked, false);
});
