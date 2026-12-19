/**
 * Generate a one-time 6-digit pair code (and optional legacy ticket).
 * Writes PAIRING.txt when KWOK_MOBILE_PAIRING_FILE is set (or default path).
 */
import path from "node:path";
import os from "node:os";
import fs from "node:fs";
import { DeviceStore } from "./store.mjs";
import { buildDefaultEndpoints, parseLanHintsFromEnv } from "./endpoints.mjs";

const dataDir =
  process.env.KWOK_MOBILE_DATA ||
  path.join(os.homedir(), "Documents", "deepseek-harness", "kwok-mobile-host-data");
const store = new DeviceStore(path.join(dataDir, "devices.json"));
const endpoints = buildDefaultEndpoints({ lanHints: parseLanHintsFromEnv() });
const ttlMs = Number(process.env.KWOK_MOBILE_PAIR_TTL_MS || 30 * 60 * 1000);
const { code, expiresAt } = store.createPairCode({ ttlMs });
const legacy = store.createPairing({ endpoints, ttlMs });

const pairingFile =
  process.env.KWOK_MOBILE_PAIRING_FILE ||
  path.join(os.homedir(), "Documents", "deepseek-harness", "kwok-mobile-lan-bridge", "PAIRING.txt");

const lan =
  parseLanHintsFromEnv()[0] ||
  process.env.KWOK_MOBILE_LAN_URL ||
  "(set KWOK_MOBILE_LAN_URLS)";

const nl = String.fromCharCode(10);
const body = [
  "DeepSeek Harness 配对信息（仅本机可读；请勿转发到聊天）",
  "生成时间: " + new Date().toISOString(),
  "有效期至: " + new Date(expiresAt).toISOString(),
  "局域网地址: " + lan,
  "配对码(6位): " + code,
  "",
  "手机操作:",
  "1. 打开 DeepSeek Harness",
  "2. 点右上角「连接电脑」（未配对时可见）",
  "3. 确认地址为上述局域网地址，输入配对码，点配对",
  "",
  "刷新配对码: 运行 new-pair-code.ps1",
  "协议: kwok-mobile/1",
  "instanceId: " + store.data.instanceId,
  "",
].join(nl);

fs.mkdirSync(path.dirname(pairingFile), { recursive: true });
fs.writeFileSync(pairingFile, body, { encoding: "utf8", mode: 0o600 });

if (process.env.KWOK_MOBILE_QUIET === "1") {
  console.log(JSON.stringify({ ok: true, pairingFile, expiresAt, hasCode: true }));
} else {
  console.log(JSON.stringify({ ok: true, pairingFile, expiresAt, endpoints }, null, 2));
}

if (process.env.KWOK_MOBILE_WRITE_LEGACY_TICKET === "1") {
  const ticketPath = pairingFile + ".legacy-ticket.json";
  fs.writeFileSync(ticketPath, JSON.stringify({ pairingTicket: legacy.pairingTicket, expiresAt }, null, 2), {
    mode: 0o600,
  });
}
