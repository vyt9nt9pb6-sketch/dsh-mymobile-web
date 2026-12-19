#!/usr/bin/env node
/**
 * LAN → loopback forwarder for /kwok-mobile/* only (HTTP + SSE + WebSocket).
 * Never injects cookies or boot tokens. Never forwards other paths.
 */
import http from "node:http";
import net from "node:net";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LISTEN_HOST = process.env.KWOK_LAN_BIND || "0.0.0.0";
const LISTEN_PORT = Number(process.env.KWOK_LAN_PORT || 38481);
const STATE_FILE = process.env.KWOK_LAN_STATE || path.join(__dirname, "state.json");
const CAND_FILE = process.env.KWOK_LAN_CANDIDATES || path.join(__dirname, "upstream-candidates.json");
const PREFIX = "/kwok-mobile";
const CRLF = "\r\n";

let upstreamPort = null;
let upstreamCheckedAt = 0;

function log(...args) {
  console.log(new Date().toISOString(), ...args);
}

function probePort(port) {
  return new Promise((resolve) => {
    const req = http.request(
      { host: "127.0.0.1", port, path: "/kwok-mobile/v1/hello", method: "GET", timeout: 800 },
      (res) => {
        let buf = "";
        res.setEncoding("utf8");
        res.on("data", (c) => (buf += c));
        res.on("end", () => {
          try {
            const j = JSON.parse(buf);
            resolve(res.statusCode === 200 && j?.data?.protocol === "kwok-mobile/1");
          } catch {
            resolve(false);
          }
        });
      }
    );
    req.on("error", () => resolve(false));
    req.on("timeout", () => {
      req.destroy();
      resolve(false);
    });
    req.end();
  });
}

function loadCandidates() {
  const out = [];
  if (upstreamPort) out.push(upstreamPort);
  try {
    if (fs.existsSync(STATE_FILE)) {
      const st = JSON.parse(fs.readFileSync(STATE_FILE, "utf8"));
      if (st.upstreamPort) out.push(Number(st.upstreamPort));
    }
  } catch { /* ignore */ }
  if (process.env.KWOK_UPSTREAM_PORT) out.push(Number(process.env.KWOK_UPSTREAM_PORT));
  try {
    if (fs.existsSync(CAND_FILE)) {
      const arr = JSON.parse(fs.readFileSync(CAND_FILE, "utf8"));
      if (Array.isArray(arr)) for (const p of arr) out.push(Number(p));
    }
  } catch { /* ignore */ }
  return [...new Set(out.filter((p) => Number.isFinite(p) && p > 0 && p < 65536))];
}

async function discoverUpstream({ force = false } = {}) {
  const now = Date.now();
  if (!force && upstreamPort && now - upstreamCheckedAt < 5000) return upstreamPort;
  if (upstreamPort && (await probePort(upstreamPort))) {
    upstreamCheckedAt = now;
    return upstreamPort;
  }
  for (const p of loadCandidates()) {
    if (await probePort(p)) {
      upstreamPort = p;
      upstreamCheckedAt = Date.now();
      saveState();
      log("upstream discovered", p);
      return p;
    }
  }
  upstreamPort = null;
  return null;
}

function saveState() {
  fs.writeFileSync(
    STATE_FILE,
    JSON.stringify(
      { listenHost: LISTEN_HOST, listenPort: LISTEN_PORT, upstreamPort, updatedAt: new Date().toISOString() },
      null,
      2
    )
  );
}

function isAllowedPath(pathname) {
  return pathname === PREFIX || pathname.startsWith(PREFIX + "/");
}

function forwardHttp(clientReq, clientRes, port) {
  const headers = { ...clientReq.headers, host: "127.0.0.1:" + port };
  delete headers.connection;
  const up = http.request(
    { host: "127.0.0.1", port, path: clientReq.url, method: clientReq.method, headers, timeout: 0 },
    (upRes) => {
      const outHeaders = { ...upRes.headers };
      if (!outHeaders["access-control-allow-origin"]) {
        outHeaders["access-control-allow-origin"] = clientReq.headers.origin || "*";
        outHeaders["access-control-allow-headers"] =
          "Authorization, Content-Type, X-Kwok-Protocol, X-Kwok-Device-Id, X-Kwok-App, Sec-WebSocket-Protocol, Accept";
        outHeaders["access-control-allow-methods"] = "GET,HEAD,POST,PUT,PATCH,DELETE,OPTIONS";
      }
      clientRes.writeHead(upRes.statusCode || 502, outHeaders);
      upRes.pipe(clientRes);
    }
  );
  up.on("error", () => {
    upstreamPort = null;
    if (!clientRes.headersSent) {
      clientRes.writeHead(502, { "content-type": "application/json" });
      clientRes.end(JSON.stringify({ ok: false, error: { code: "upstream-error", message: "upstream error" } }));
    } else clientRes.destroy();
  });
  clientReq.pipe(up);
}

function forwardUpgrade(req, socket, head, port) {
  const headerLines = [];
  headerLines.push(req.method + " " + req.url + " HTTP/1.1");
  let sawHost = false;
  for (const [k, v] of Object.entries(req.headers || {})) {
    if (!v) continue;
    if (k.toLowerCase() === "host") {
      headerLines.push("Host: 127.0.0.1:" + port);
      sawHost = true;
      continue;
    }
    headerLines.push(k + ": " + (Array.isArray(v) ? v.join(", ") : String(v)));
  }
  if (!sawHost) headerLines.push("Host: 127.0.0.1:" + port);
  headerLines.push("", "");

  const up = net.connect({ host: "127.0.0.1", port }, () => {
    up.write(headerLines.join(CRLF));
    if (head && head.length) up.write(head);
    up.pipe(socket);
    socket.pipe(up);
  });
  up.on("error", () => {
    upstreamPort = null;
    try { socket.write("HTTP/1.1 502 Bad Gateway" + CRLF + "Connection: close" + CRLF + CRLF); } catch { /* ignore */ }
    socket.destroy();
  });
  socket.on("error", () => up.destroy());
}

async function main() {
  await discoverUpstream({ force: true });
  const server = http.createServer(async (req, res) => {
    let pathname = "/";
    try { pathname = new URL(req.url || "/", "http://x").pathname; } catch {
      res.writeHead(400); return res.end();
    }
    if (req.method === "OPTIONS" && isAllowedPath(pathname)) {
      res.writeHead(204, {
        "access-control-allow-origin": req.headers.origin || "*",
        "access-control-allow-methods": "GET,HEAD,POST,PUT,PATCH,DELETE,OPTIONS",
        "access-control-allow-headers":
          "Authorization, Content-Type, X-Kwok-Protocol, X-Kwok-Device-Id, X-Kwok-App, Sec-WebSocket-Protocol, Accept",
        "access-control-max-age": "86400",
      });
      return res.end();
    }
    if (!isAllowedPath(pathname)) {
      res.writeHead(404, { "content-type": "application/json" });
      return res.end(JSON.stringify({ ok: false, error: { code: "not-found", message: "only /kwok-mobile/* is exposed" } }));
    }
    let port = await discoverUpstream();
    if (!port) port = await discoverUpstream({ force: true });
    if (!port) {
      res.writeHead(503, { "content-type": "application/json" });
      return res.end(JSON.stringify({ ok: false, error: { code: "upstream-missing", message: "kwok-mobile-host not found on loopback" } }));
    }
    forwardHttp(req, res, port);
  });

  server.on("upgrade", async (req, socket, head) => {
    let pathname = "/";
    try { pathname = new URL(req.url || "/", "http://x").pathname; } catch { socket.destroy(); return; }
    if (!isAllowedPath(pathname)) {
      socket.write("HTTP/1.1 404 Not Found" + CRLF + "Connection: close" + CRLF + CRLF);
      socket.destroy();
      return;
    }
    let port = await discoverUpstream();
    if (!port) port = await discoverUpstream({ force: true });
    if (!port) {
      socket.write("HTTP/1.1 503 Service Unavailable" + CRLF + "Connection: close" + CRLF + CRLF);
      socket.destroy();
      return;
    }
    forwardUpgrade(req, socket, head, port);
  });

  server.listen(LISTEN_PORT, LISTEN_HOST, () => {
    log("lan-forwarder listening", LISTEN_HOST + ":" + LISTEN_PORT, "upstream", upstreamPort);
    saveState();
  });

  setInterval(() => { discoverUpstream({ force: true }).catch(() => {}); }, 15000);
}

main().catch((e) => { console.error(e); process.exit(1); });
