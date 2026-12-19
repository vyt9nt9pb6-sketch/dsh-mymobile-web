export function parseDeviceAuth(req) {
  const h = req.headers?.authorization || req.headers?.Authorization || "";
  const m = /^Device\s+(.+)$/i.exec(h);
  if (m) return m[1].trim();
  // Intentionally do NOT read long-lived credentials from query string.
  return null;
}

/** WS / ticket auth: Authorization Device, or one-time ?ticket=, or Sec-WebSocket-Protocol kwok.ticket.<t> */
export function parseWsAuth(req) {
  const device = parseDeviceAuth(req);
  if (device) return { kind: "device", value: device };

  try {
    const u = new URL(req.url || "/", "http://127.0.0.1");
    const ticket = u.searchParams.get("ticket");
    if (ticket) return { kind: "ticket", value: ticket };
  } catch {
    /* ignore */
  }

  const proto = req.headers?.["sec-websocket-protocol"] || "";
  const parts = String(proto)
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  for (const p of parts) {
    if (p.startsWith("kwok.ticket.")) return { kind: "ticket", value: p.slice("kwok.ticket.".length) };
    if (p.startsWith("kwok.device.")) return { kind: "device", value: p.slice("kwok.device.".length) };
  }
  return null;
}

export function json(res, status, body, extraHeaders = {}) {
  const data = JSON.stringify(body);
  const headers = {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(data),
    "cache-control": "no-store",
    ...corsHeaders(res, null),
    ...extraHeaders,
  };
  res.writeHead(status, headers);
  res.end(data);
}

export function ok(res, data) {
  json(res, 200, { ok: true, data });
}

export function fail(res, status, code, message, extra = {}) {
  json(res, status, {
    ok: false,
    error: { code, message, ...extra },
  });
}

const ALLOWED_ORIGINS = new Set([
  "dshapp://localhost",
  "https://dshapp.local",
  "null",
]);

export function corsHeaders(_res, req) {
  const origin = (req && (req.headers?.origin || req.headers?.Origin)) || "*";
  const allowOrigin =
    origin === "null" || ALLOWED_ORIGINS.has(origin) || origin === "*"
      ? origin === "null"
        ? "null"
        : origin === "*"
          ? "*"
          : origin
      : ALLOWED_ORIGINS.has(String(origin))
        ? origin
        : "*";
  // For mobile custom-scheme / file-like origins, reflect when recognized; else *.
  let reflected = "*";
  if (origin && origin !== "undefined") {
    if (origin === "null" || ALLOWED_ORIGINS.has(origin) || /^https?:\/\/(192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+|172\.(1[6-9]|2\d|3[0-1])\.\d+\.\d+)(:\d+)?$/.test(origin) || origin.startsWith("dshapp://") || origin.startsWith("http://127.0.0.1") || origin.startsWith("http://localhost")) {
      reflected = origin;
    }
  }
  return {
    "access-control-allow-origin": reflected,
    "access-control-allow-methods": "GET,HEAD,POST,PUT,PATCH,DELETE,OPTIONS",
    "access-control-allow-headers": "Authorization, Content-Type, X-Kwok-Protocol, X-Kwok-Device-Id, X-Kwok-App, Sec-WebSocket-Protocol, Accept",
    "access-control-expose-headers": "Content-Type, X-Kwok-Protocol",
    "access-control-max-age": "86400",
    vary: "Origin",
  };
}

export function applyCors(req, res) {
  const h = corsHeaders(res, req);
  for (const [k, v] of Object.entries(h)) res.setHeader(k, v);
}

export function requireDevice(store, req, res) {
  const token = parseDeviceAuth(req);
  if (!token) {
    fail(res, 401, "unauthorized", "缺少设备凭据");
    return null;
  }
  const device = store.findByToken(token);
  if (!device) {
    fail(res, 401, "unauthorized", "无效设备凭据");
    return null;
  }
  if (device.revoked) {
    fail(res, 401, "device-revoked", "设备已被吊销");
    return null;
  }
  return { token, device };
}

export function resolveDeviceFromWsAuth(store, req) {
  const auth = parseWsAuth(req);
  if (!auth) return null;
  if (auth.kind === "ticket") {
    return store.consumeWsTicket(auth.value);
  }
  const device = store.findByToken(auth.value);
  if (!device || device.revoked) return null;
  return device;
}
