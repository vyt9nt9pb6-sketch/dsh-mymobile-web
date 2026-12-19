import http from "node:http";
import crypto from "node:crypto";
import { URL } from "node:url";
import { ok, fail, requireDevice, parseDeviceAuth, applyCors } from "./auth.mjs";
import * as host from "./host-bridge.mjs";
import { getPluginsCatalog, getPluginCapabilities } from "./plugins-catalog.mjs";
import { buildDefaultEndpoints, parseLanHintsFromEnv } from "./endpoints.mjs";
import { resolveFrontendOptions, isFrontendPath, serveFrontend, frontendStatus } from "./frontend-static.mjs";

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (c) => {
      size += c.length;
      if (size > 32 * 1024 * 1024) {
        reject(new Error("body too large"));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

async function readJson(req) {
  const buf = await readBody(req);
  if (!buf.length) return {};
  return JSON.parse(buf.toString("utf8"));
}

function match(path, pattern) {
  const pp = pattern.split("/").filter(Boolean);
  const ps = path.split("/").filter(Boolean);
  if (pp.length !== ps.length) return null;
  const params = {};
  for (let i = 0; i < pp.length; i++) {
    if (pp[i].startsWith(":")) params[pp[i].slice(1)] = decodeURIComponent(ps[i]);
    else if (pp[i] !== ps[i]) return null;
  }
  return params;
}

/**
 * Request handler shared by both modes:
 *  - standalone loopback server (createServer/listen below, own port on 127.0.0.1)
 *  - Cordis plugin entry (index.mjs), which hands requests to this handler from a
 *    route on the host webServer and does NOT open a port.
 * options.frontend: see frontend-static.mjs (disabled unless options.frontend.enabled
 * or KWOK_MOBILE_SERVE_FRONTEND=1).
 */
export function createRequestHandler(store, options = {}) {
  const frontend = resolveFrontendOptions(options.frontend);
  return async (req, res) => {
    try {
      applyCors(req, res);
      const u = new URL(req.url || "/", "http://127.0.0.1");
      const method = req.method || "GET";
      const pathname = u.pathname;

      if (method === "OPTIONS") {
        res.writeHead(204);
        return res.end();
      }

      if (method === "GET" && pathname === "/kwok-mobile/v1/hello") {
        try {
          if (typeof host.refreshCapabilities === "function") {
            try { host.refreshCapabilities(); } catch (e1) { /* ignore refresh errors */ }
          }
          try {
            const fs = await import("node:fs");
            const os = await import("node:os");
            const path = await import("node:path");
            const f = path.join(os.homedir(), "Documents", "deepseek-harness", "kwok-mobile-host-data", "host-ctx-debug.log");
            const ctx = host.getHostContext && host.getHostContext();
            const dbg = {
              t: Date.now(),
              hasCtx: !!ctx,
              keys: ctx ? Object.keys(ctx).slice(0, 40) : [],
              hasConn: !!(ctx && ctx.connection),
              connKeys: ctx && ctx.connection ? Object.keys(ctx.connection).slice(0, 40) : [],
              hasWebServer: !!(ctx && ctx.webServer),
              wsPort: ctx && ctx.webServer ? ctx.webServer.port : null,
              caps: host.HOST_CAPABILITIES || null,
            };
            fs.mkdirSync(path.dirname(f), { recursive: true });
            fs.writeFileSync(f, JSON.stringify(dbg, null, 2));
          } catch {}
          let bridge = host.HOST_BRIDGE_STATUS || "partial";
          try {
            if (typeof host.computeHostBridgeStatus === "function") bridge = host.computeHostBridgeStatus();
          } catch {}
          const data = {
            protocol: "kwok-mobile/1",
            instanceId: store.data.instanceId,
            instanceName: store.data.instanceName,
            hostBridge: bridge,
            ui: (frontend && frontend.enabled) ? frontendStatus(frontend) : "app-bundled",
          };
          try {
            if (host.HOST_CAPABILITIES && typeof host.HOST_CAPABILITIES === "object") {
              data.capabilities = {
                httpPassthrough: !!host.HOST_CAPABILITIES.httpPassthrough,
                sseStreaming: !!host.HOST_CAPABILITIES.sseStreaming,
                webSocket: !!host.HOST_CAPABILITIES.webSocket,
                wsTicket: !!host.HOST_CAPABILITIES.wsTicket,
                createPeer: !!host.HOST_CAPABILITIES.createPeer,
              };
              try {
                const { PLUGIN_STATE } = await import("./index.mjs");
                data.upgradePaths = PLUGIN_STATE.debugUpgrades || [];
                data.loopbackPort = PLUGIN_STATE.debugPort || null;
              } catch {}
            }
          } catch {}
          return ok(res, data);
        } catch (e) {
          try {
            const fs = await import("node:fs");
            const os = await import("node:os");
            const path = await import("node:path");
            const f = path.join(os.homedir(), "Documents", "deepseek-harness", "kwok-mobile-host-data", "hello-error.log");
            fs.mkdirSync(path.dirname(f), { recursive: true });
            fs.appendFileSync(f, String(e && e.stack ? e.stack : e) + "\n");
          } catch {}
          return fail(res, 500, "internal", "hello error");
        }
      }

      if (method === "POST" && pathname === "/kwok-mobile/v1/pair") {
        const body = await readJson(req);
        const consumed = store.consumePairCredential
          ? store.consumePairCredential({ pairCode: body.pairCode, pairingTicket: body.pairingTicket })
          : store.consumePairingTicket(body.pairingTicket);
        if (!consumed.ok) return fail(res, 401, "pairing-invalid", "配对码无效、过期或已使用");
        const deviceId = body.deviceId || cryptoRandom();
        const reg = store.registerDevice({ deviceId, device: body.device || {} });
        const endpoints = buildDefaultEndpoints({ lanHints: parseLanHintsFromEnv() });
        return ok(res, {
          instanceId: store.data.instanceId,
          instanceName: store.data.instanceName,
          deviceRecordId: reg.deviceRecordId,
          deviceToken: reg.deviceToken,
          expiresAt: null,
          endpoints,
          capabilities: ["sessions", "stream", "approvals", "questions", "uploads", "models", "commands", "plugins"],
          serverTime: Date.now(),
          uiNote: "主界面前端资源尚未取得",
        });
      }

      const authed = (need) => {
        if (!need) return true;
        return requireDevice(store, req, res);
      };

      if (method === "POST" && pathname === "/kwok-mobile/v1/ws-ticket") {
        const ctx = authed(true);
        if (!ctx) return;
        if (typeof store.mintWsTicket !== "function") {
          return fail(res, 501, "host-bridge-unwired", "ws-ticket 需要更新后的 DeviceStore");
        }
        const minted = store.mintWsTicket(ctx.device.deviceRecordId);
        return ok(res, {
          ticket: minted.ticket,
          expiresAt: minted.expiresAt,
          expiresInSec: minted.expiresInSec,
          wsPath: "/kwok-mobile/v1/host/plugins/events",
        });
      }

      if (method === "GET" && pathname === "/kwok-mobile/v1/endpoints") {
        if (!authed(true)) return;
        return ok(res, {
          instanceId: store.data.instanceId,
          endpoints: buildDefaultEndpoints({ lanHints: parseLanHintsFromEnv() }),
        });
      }

      if (method === "POST" && pathname === "/kwok-mobile/v1/devices/self/revoke") {
        const ctx = authed(true);
        if (!ctx) return;
        store.revokeByToken(ctx.token);
        return ok(res, { revoked: true });
      }

      if (method === "GET" && pathname === "/kwok-mobile/v1/plugins") {
        if (!authed(true)) return;
        const cat = await getPluginsCatalog();
        if (cat.error) return fail(res, 501, cat.error.code, cat.error.message);
        return ok(res, { plugins: cat.plugins });
      }

      let m = match(pathname, "/kwok-mobile/v1/plugins/:pluginId/capabilities");
      if (method === "GET" && m) {
        if (!authed(true)) return;
        const cap = await getPluginCapabilities(m.pluginId);
        if (cap.error) return fail(res, 501, cap.error.code, cap.error.message);
        return ok(res, cap);
      }

      if (method === "GET" && pathname === "/kwok-mobile/v1/ui") {
        if (!authed(true)) return;
        const ui = await host.getUiBundle();
        return fail(res, 501, ui.error.code, ui.error.message);
      }

      if (method === "GET" && pathname === "/kwok-mobile/v1/sessions") {
        if (!authed(true)) return;
        const r = await host.listSessions();
        if (r.error) return fail(res, 501, r.error.code, r.error.message);
        return ok(res, r);
      }

      if (method === "POST" && pathname === "/kwok-mobile/v1/sessions") {
        if (!authed(true)) return;
        const body = await readJson(req);
        const r = await host.createSession(body);
        if (r.error) return fail(res, 501, r.error.code, r.error.message);
        return ok(res, r);
      }

      m = match(pathname, "/kwok-mobile/v1/sessions/:sessionId/history");
      if (method === "GET" && m) {
        if (!authed(true)) return;
        const r = await host.sessionHistory(m.sessionId, Object.fromEntries(u.searchParams));
        if (r.error) return fail(res, 501, r.error.code, r.error.message);
        return ok(res, r);
      }

      m = match(pathname, "/kwok-mobile/v1/sessions/:sessionId/messages");
      if (method === "POST" && m) {
        if (!authed(true)) return;
        const body = await readJson(req);
        const r = await host.sendMessage(m.sessionId, body);
        if (r.error) return fail(res, 501, r.error.code, r.error.message);
        return ok(res, r);
      }

      m = match(pathname, "/kwok-mobile/v1/sessions/:sessionId/stop");
      if (method === "POST" && m) {
        if (!authed(true)) return;
        const r = await host.stopSession(m.sessionId);
        if (r.error) return fail(res, 501, r.error.code, r.error.message);
        return ok(res, r);
      }

      m = match(pathname, "/kwok-mobile/v1/sessions/:sessionId/model");
      if (method === "POST" && m) {
        if (!authed(true)) return;
        const body = await readJson(req);
        const r = await host.selectModel(m.sessionId, body);
        if (r.error) return fail(res, 501, r.error.code, r.error.message);
        return ok(res, r);
      }

      if (method === "GET" && pathname === "/kwok-mobile/v1/models") {
        if (!authed(true)) return;
        const r = await host.listModels(u.searchParams.get("sessionId"));
        if (r.error) return fail(res, 501, r.error.code, r.error.message);
        return ok(res, r);
      }

      if (method === "GET" && pathname === "/kwok-mobile/v1/commands") {
        if (!authed(true)) return;
        const r = await host.listCommands(u.searchParams.get("sessionId"));
        if (r.error) return fail(res, 501, r.error.code, r.error.message);
        return ok(res, r);
      }

      m = match(pathname, "/kwok-mobile/v1/approvals/:approvalId/respond");
      if (method === "POST" && m) {
        if (!authed(true)) return;
        const body = await readJson(req);
        const r = await host.respondApproval(m.approvalId, body);
        if (r.error) return fail(res, 501, r.error.code, r.error.message);
        return ok(res, r);
      }

      m = match(pathname, "/kwok-mobile/v1/questions/:questionId/respond");
      if (method === "POST" && m) {
        if (!authed(true)) return;
        const body = await readJson(req);
        const r = await host.respondQuestion(m.questionId, body);
        if (r.error) return fail(res, 501, r.error.code, r.error.message);
        return ok(res, r);
      }

      // Upload routes: accept metadata, reject binary wiring until host attachment API known
      if (method === "POST" && pathname === "/kwok-mobile/v1/uploads") {
        if (!authed(true)) return;
        return fail(res, 501, "host-bridge-unwired", "上传需宿主附件 API，尚未核对");
      }

      
      // Host HTTP passthrough for the bundled SPA (/api/*, /plugins/events).
      // App rewrites dshapp /api → /kwok-mobile/v1/host/api with Device Authorization.
      if (pathname === "/kwok-mobile/v1/host" || pathname.startsWith("/kwok-mobile/v1/host/")) {
        if (!authed(true)) return;
        const rest = pathname === "/kwok-mobile/v1/host" ? "/" : pathname.slice("/kwok-mobile/v1/host".length);
        const pathAndQuery = rest + (u.search || "");
        try {
          const chunks = method === "GET" || method === "HEAD" ? null : await readBody(req);
          const hdrs = {};
          for (const [k, v] of Object.entries(req.headers || {})) {
            if (!v) continue;
            const lk = k.toLowerCase();
            if (lk === "host" || lk === "authorization" || lk === "content-length") continue;
            hdrs[k] = Array.isArray(v) ? v.join(",") : String(v);
          }
          if (typeof host.passthroughHostToNodeResponse === "function") {
            const result = await host.passthroughHostToNodeResponse(
              method,
              pathAndQuery,
              { headers: hdrs, body: chunks, req },
              res
            );
            if (result && result.error) return fail(res, 501, result.error.code, result.error.message);
            return;
          }
          const result = await host.passthroughHost(method, pathAndQuery, {
            headers: hdrs,
            body: chunks,
            req,
          });
          if (result.error) return fail(res, 501, result.error.code, result.error.message);
          res.statusCode = result.status || 200;
          for (const [k, v] of Object.entries(result.headers || {})) {
            const lk = String(k).toLowerCase();
            if (lk === "transfer-encoding" || lk === "content-length" || lk === "connection") continue;
            try { res.setHeader(k, v); } catch {}
          }
          try { res.setHeader("Access-Control-Allow-Origin", "*"); } catch {}
          const body = result.body || Buffer.alloc(0);
          res.setHeader("Content-Length", String(body.length));
          res.end(body);
          return;
        } catch (e) {
          return fail(res, 500, "internal", "host passthrough throw: " + (e && e.message ? e.message : String(e)));
        }
      }

      if (method === "GET" && pathname === "/kwok-mobile/v1/events") {
        // WebSocket upgrade not implemented in this draft server yet.
        if (!authed(true)) return;
        return fail(res, 501, "host-bridge-unwired", "WebSocket 事件流待接线");
      }

      // Static desktop/web frontend skeleton under FRONTEND_PREFIX (FRONTEND.md).
      // Disabled by default; when disabled, falls through to the 404 below.
      if (frontend.enabled && isFrontendPath(pathname)) {
        return serveFrontend(frontend, store, req, res, pathname);
      }

      return fail(res, 404, "bad-request", "未知路径");
    } catch (e) {
      return fail(res, 500, "internal", "internal error");
    }
  };
}

/**
 * Standalone mode only: own HTTP server, loopback only.
 * The Cordis plugin entry never calls this.
 */
export function createServer(store, options = {}) {
  const bindHost = options.host || process.env.KWOK_MOBILE_HOST || "127.0.0.1";
  if (bindHost !== "127.0.0.1" && bindHost !== "::1") {
    throw new Error("Refusing to bind non-loopback host: " + bindHost);
  }
  const port = Number(options.port || process.env.KWOK_MOBILE_PORT || 38481);
  const server = http.createServer(createRequestHandler(store, options));
  return { server, bindHost, port };
}

function cryptoRandom() {
  return crypto.randomUUID();
}

export async function listen(store, options = {}) {
  const { server, bindHost, port } = createServer(store, options);
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, bindHost, () => resolve());
  });
  return { server, bindHost, port };
}
