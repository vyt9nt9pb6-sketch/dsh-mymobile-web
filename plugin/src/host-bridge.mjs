/**
 * Bridge to DeepSeek Harness host APIs (desktop 0.2.2-rc.1).
 *
 * Names from World read-only check 2026-12-16.
 * createPeer() / fetch usage from own-mobile-app-design/sources/gw-readme.md:
 *   "gateway creates a local-user Peer with ctx.connection.createPeer()"
 *   and injects it into requests — no-arg createPeer().
 * connection.fetch(request, peer): Fetch API Request in, Response out
 *   (same pattern as host-webserver readResource using resource(request, peer)).
 *
 * Never reads/writes desktop cookies or launch tokens.
 */

export const HOST_BRIDGE_STATUS = "partial"; // register wired; sessionController method shapes still unverified for typed helpers

let _ctx = null;

export function attachHostContext(ctx) {
  _ctx = ctx || null;
}

export function detachHostContext() {
  _ctx = null;
}

export function getHostContext() {
  return _ctx;
}

function safeConnection(ctx) {
  if (!ctx) return null;
  try {
    return ctx.connection || null;
  } catch {
    return null;
  }
}


/** Names observed on World. Typed helpers still avoid guessing method args. */
export const HOST_INTERFACES = Object.freeze({
  sessionController: Object.freeze({
    access: "ctx.get('sessionController')",
    methods: Object.freeze([
      "list", "search", "create", "selectModel", "modelCatalog", "rename", "fork",
      "prompt", "attachment", "updateQueue", "cancel", "page", "projections",
      "follow", "control", "observeEvent", "observeState", "observeProjections",
    ]),
  }),
  typertGateway: Object.freeze({
    access: "ctx.typertGateway.invoke",
    note: "pluginInventory/list is Remote-only",
  }),
  connection: Object.freeze({
    createPeer: "ctx.connection.createPeer()",
    fetch: "ctx.connection.fetch(request, peer)",
  }),
});

function unwired(code, message) {
  return { error: { code, message } };
}

/**
 * In-process HTTP passthrough to the host webServer / connection layer.
 * pathAndQuery example: "/api/settings/describe" or "/plugins/events".
 * Uses createPeer() with no args (gw-readme) + connection.fetch(Request, peer).
 */
function resolveListenPort(req) {
  // Prefer the port this request actually arrived on (multi-listen DSH).
  if (req && req.socket && req.socket.localPort) return req.socket.localPort;
  const ctx = getHostContext();
  try {
    if (ctx && ctx.webServer && typeof ctx.webServer.listenedPort === "number") return ctx.webServer.listenedPort;
    if (ctx && ctx.webServer && typeof ctx.webServer.port === "number") return ctx.webServer.port;
    if (ctx && ctx.webServer && typeof ctx.webServer.address === "function") {
      const addr = ctx.webServer.address();
      if (addr && typeof addr.port === "number") return addr.port;
    }
  } catch {}
  return null;
}

async function passthroughViaLoopback(method, pathAndQuery, { headers = {}, body = null } = {}, port) {
  let httpMod;
  try {
    httpMod = await import("node:http");
  } catch (e) {
    return unwired("host-bridge-unwired", "node:http unavailable: " + (e && e.message ? e.message : String(e)));
  }
  const hdrs = { ...headers, host: "127.0.0.1:" + port };
  for (const h of ["connection", "content-length", "transfer-encoding", "authorization", "cookie"]) {
    delete hdrs[h];
    delete hdrs[h.toUpperCase()];
  }
  return new Promise((resolve) => {
    const req = httpMod.request(
      { host: "127.0.0.1", port, path: pathAndQuery, method: method || "GET", headers: hdrs, timeout: 30000 },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          resolve({ status: res.statusCode || 502, headers: { ...res.headers }, body: Buffer.concat(chunks) });
        });
      }
    );
    req.on("error", (e) => resolve(unwired("host-bridge-unwired", "loopback fetch failed: " + (e && e.message ? e.message : String(e)))));
    req.on("timeout", () => { try { req.destroy(); } catch {} resolve(unwired("host-bridge-unwired", "loopback fetch timeout")); });
    if (body != null && method !== "GET" && method !== "HEAD") req.write(body);
    req.end();
  });
}

export async function passthroughHost(method, pathAndQuery, { headers = {}, body = null, req = null } = {}) {
  const ctx = _ctx;
  const conn = safeConnection(ctx);
  const hasPeer = !!(conn && typeof conn.createPeer === "function");
  const hasShared = !!(conn && typeof conn.createSharedFetchHandler === "function");

  if (hasPeer && hasShared) {
    let peer = null;
    try {
      peer = conn.createPeer({ principal: { kind: "owner" } });
      const channel = pathAndQuery.startsWith("/plugins") ? "/plugins" : "/api";
      const handler = conn.createSharedFetchHandler(channel);
      const url = new URL(
        pathAndQuery.startsWith("/") ? pathAndQuery : "/" + pathAndQuery,
        "http://dsh.internal"
      );
      const init = { method: method || "GET", headers: { ...headers } };
      for (const h of ["host", "connection", "content-length", "transfer-encoding", "authorization", "cookie"]) {
        delete init.headers[h];
        const parts = h.split("-");
        const pretty = parts.map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join("-");
        delete init.headers[pretty];
      }
      if (body != null && method !== "GET" && method !== "HEAD") {
        init.body = body;
      }
      const request = new Request(url, init);
      const response = await handler.fetch(request, peer);
      const buf = Buffer.from(await response.arrayBuffer());
      const outHeaders = {};
      response.headers.forEach((v, k) => {
        outHeaders[k] = v;
      });
      HOST_CAPABILITIES.createPeer = true;
      HOST_CAPABILITIES.httpPassthrough = true;
      HOST_CAPABILITIES.sseStreaming = true;
      return { status: response.status, headers: outHeaders, body: buf };
    } catch (e) {
      return unwired(
        "host-bridge-unwired",
        "owner fetch failed: " + (e && e.message ? e.message : String(e))
      );
    } finally {
      try {
        if (peer && typeof peer.dispose === "function") {
          const d = peer.dispose();
          if (d && typeof d.then === "function") d.catch(() => {});
        }
      } catch {}
    }
  }

  // Fallback: loopback HTTP (unauthenticated; useful for diagnostics only)
  const port = resolveListenPort(req);
  if (port) {
    const via = await passthroughViaLoopback(method, pathAndQuery, { headers, body }, port);
    return via;
  }
  return unwired(
    "host-bridge-unwired",
    "connection.createPeer/createSharedFetchHandler unavailable and no loopback port"
  );
}

export async function listInstalledPlugins() {
  return unwired("host-bridge-unwired", "typertGateway.invoke(pluginInventory/list) args unverified");
}
export async function pluginCapabilities() {
  return unwired("host-bridge-unwired", "plugin capabilities Remote shape unverified");
}

export async function getUiBundle() {
  return unwired("frontend-unavailable", "UI bundle path not obtained via host bridge");
}

export async function listSessions() {
  return unwired("host-bridge-unwired", "sessionController.list args unverified");
}
export async function createSession() {
  return unwired("host-bridge-unwired", "sessionController.create args unverified");
}
export async function sessionHistory() {
  return unwired("host-bridge-unwired", "session history args unverified");
}
export async function sendMessage() {
  return unwired("host-bridge-unwired", "sessionController.prompt args unverified");
}
export async function stopSession() {
  return unwired("host-bridge-unwired", "sessionController.cancel args unverified");
}
export async function selectModel() {
  return unwired("host-bridge-unwired", "sessionController.selectModel args unverified");
}
export async function listModels() {
  return unwired("host-bridge-unwired", "sessionController.modelCatalog args unverified");
}
export async function listCommands() {
  return unwired("host-bridge-unwired", "commands mapping unverified");
}
export async function respondApproval() {
  return unwired("host-bridge-unwired", "approval mapping unverified");
}
export async function respondQuestion() {
  return unwired("host-bridge-unwired", "question mapping unverified");
}


export const HOST_CAPABILITIES = {
  httpPassthrough: false,
  sseStreaming: false,
  webSocket: false,
  wsTicket: true,
  createPeer: false,
};

export function computeHostBridgeStatus() {
  if (HOST_CAPABILITIES.httpPassthrough && HOST_CAPABILITIES.sseStreaming && HOST_CAPABILITIES.webSocket) return "full";
  if (HOST_CAPABILITIES.httpPassthrough || HOST_CAPABILITIES.webSocket) return "partial";
  return "unwired";
}

export function refreshCapabilities() {
  const ctx = getHostContext();
  let hasPeer = false;
  let hasShared = false;
  try {
    const conn = safeConnection(ctx);
    hasPeer = !!(conn && typeof conn.createPeer === "function");
    hasShared = !!(conn && typeof conn.createSharedFetchHandler === "function");
  } catch {}
  HOST_CAPABILITIES.createPeer = hasPeer;
  HOST_CAPABILITIES.httpPassthrough = hasPeer && hasShared;
  HOST_CAPABILITIES.sseStreaming = hasPeer && hasShared;
}

export function markWebSocketRegistered(ok) {
  HOST_CAPABILITIES.webSocket = !!ok;
}

export async function passthroughHostToNodeResponse(method, pathAndQuery, opts, res) {
  const result = await passthroughHost(method, pathAndQuery, opts || {});
  if (result.error) return result;
  res.statusCode = result.status || 200;
  for (const [k, v] of Object.entries(result.headers || {})) {
    const lk = String(k).toLowerCase();
    if (lk === "transfer-encoding" || lk === "connection" || lk === "content-length") continue;
    try { res.setHeader(k, v); } catch {}
  }
  try { res.setHeader("Access-Control-Allow-Origin", "*"); } catch {}
  const body = result.body || Buffer.alloc(0);
  res.setHeader("Content-Length", String(body.length));
  res.end(body);
  return { streamed: true, status: result.status };
}

export function proxyWebSocketUpgrade(req, clientSocket, head, opts) {
  const hostPath = (opts && opts.hostPath) || "/plugins/events";
  const alreadyUpgraded = !!(opts && opts.alreadyUpgraded);
  const CRLF = String.fromCharCode(13, 10);
  const fail502 = () => {
    if (alreadyUpgraded) {
      try { clientSocket.destroy(); } catch {}
      return;
    }
    try { clientSocket.write("HTTP/1.1 502 Bad Gateway" + CRLF + "Connection: close" + CRLF + CRLF); } catch {}
    try { clientSocket.destroy(); } catch {}
  };
  const run = async () => {
  let net;
  try {
    net = await import("node:net");
  } catch (e1) {
    try { net = new Function("return require")()("net"); } catch (e2) { fail502(); return; }
  }
  if (net && net.default && !net.connect) net = net.default;
  if (!net || typeof net.connect !== "function") { fail502(); return; }
  const ctx = getHostContext();
  let port = null;
  if (req && req.socket && req.socket.localPort) port = req.socket.localPort;
  try {
    if (!port && ctx && ctx.webServer && typeof ctx.webServer.listenedPort === "number") port = ctx.webServer.listenedPort;
    if (!port && ctx && ctx.webServer && typeof ctx.webServer.port === "number") port = ctx.webServer.port;
  } catch {}
  if (!port) { fail502(); return; }
  const upstream = net.connect({ host: "127.0.0.1", port }, () => {
    const lines = [];
    let search = "";
    try {
      const u = new URL(req.url || "/", "http://127.0.0.1");
      if (u.search && !String(u.search).includes("ticket=")) search = u.search;
    } catch {}
    lines.push("GET " + hostPath + search + " HTTP/1.1");
    lines.push("Host: 127.0.0.1:" + port);
    for (const [k, v] of Object.entries(req.headers || {})) {
      if (!v) continue;
      const lk = String(k).toLowerCase();
      if (lk === "host" || lk === "authorization" || lk === "cookie") continue;
      if (lk === "sec-websocket-protocol") {
        const cleaned = String(v).split(",").map(function(s){return s.trim();}).filter(function(p){return p && p.indexOf("kwok.ticket.")!==0 && p.indexOf("kwok.device.")!==0;});
        if (cleaned.length) lines.push("Sec-WebSocket-Protocol: " + cleaned.join(", "));
        continue;
      }
      lines.push(k + ": " + (Array.isArray(v) ? v.join(", ") : String(v)));
    }
    lines.push("", "");
    upstream.write(lines.join(CRLF));
    if (head && head.length) upstream.write(head);
  });
  upstream.on("error", function() {
    try { clientSocket.write("HTTP/1.1 502 Bad Gateway" + CRLF + "Connection: close" + CRLF + CRLF); } catch {}
    clientSocket.destroy();
  });
  clientSocket.on("error", function() { upstream.destroy(); });
  upstream.pipe(clientSocket);
  clientSocket.pipe(upstream);
  };
  Promise.resolve().then(run).catch(fail502);
}
