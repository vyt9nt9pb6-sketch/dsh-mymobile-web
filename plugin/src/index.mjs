/**
 * Cordis plugin entry for DeepSeek Harness desktop 0.2.2-rc.1 (scheme A).
 * Never calls listen() and never opens its own port.
 */
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { DeviceStore } from "./store.mjs";
import { createRequestHandler } from "./server.mjs";
import {
  attachHostContext,
  detachHostContext,
  markWebSocketRegistered,
  proxyWebSocketUpgrade,
} from "./host-bridge.mjs";
import { resolveDeviceFromWsAuth } from "./auth.mjs";
import { VERIFIED_ROUTE_ADAPTER } from "./route-adapter.mjs";

export const name = "kwok-mobile-host";
export const inject = ["webServer", "connection"];

export const ROUTE_PREFIX = "/kwok-mobile";
export const API_PREFIX = "/kwok-mobile/v1";
export const KWOK_MOBILE_ROUTE_ADAPTER = VERIFIED_ROUTE_ADAPTER;

export const PLUGIN_STATE = {
  applied: false,
  routesRegistered: false,
  upgradesRegistered: false,
  reason: "not applied",
};

function log(ctx, level, msg) {
  const logger = ctx && ctx.logger;
  if (logger && typeof logger[level] === "function") logger[level](msg);
  else if (level === "warn") console.warn(msg);
}

function defaultDataDir() {
  return (
    process.env.KWOK_MOBILE_DATA ||
    path.join(os.homedir(), "Documents", "deepseek-harness", "kwok-mobile-host-data")
  );
}

export function apply(ctx, options = {}) {
  const adapter =
    options.routeAdapter !== undefined ? options.routeAdapter : KWOK_MOBILE_ROUTE_ADAPTER;

  attachHostContext(ctx);
  void (async () => {
    try {
      const fs = await import("node:fs");
      const path = await import("node:path");
      const f = path.join(defaultDataDir(), "plugin-boot-debug.log");
      const dbg = {
        t: Date.now(),
        keys: ctx ? Object.keys(ctx) : [],
        inject: ["webServer", "connection"],
        connectionProbeSafe: true,
        hasConnection: false,
        connectionKeys: [],
        createPeerType: null,
        fetchType: null,
        connectionProbe: null,
        hasWebServer: !!(ctx && ctx.webServer),
        webServerKeys: ctx && ctx.webServer ? Object.keys(ctx.webServer).slice(0, 40) : [],
        webServerPort: ctx && ctx.webServer ? ctx.webServer.port : null,
        addressType: ctx && ctx.webServer ? typeof ctx.webServer.address : null,
      };
      try {
        if (ctx && ctx.webServer && typeof ctx.webServer.address === "function") dbg.address = ctx.webServer.address();
      } catch (e) { dbg.addressErr = String(e && e.message ? e.message : e); }
      try {
        if (ctx && typeof ctx.get === "function") {
          dbg.got = {
            sessionController: typeof ctx.get("sessionController"),
            connection: typeof ctx.get("connection"),
            webServer: typeof ctx.get("webServer"),
          };
          const conn = ctx.get("connection");
          if (conn) {
            dbg.gotConnectionKeys = Object.keys(conn);
            dbg.gotCreatePeer = typeof conn.createPeer;
            dbg.gotFetch = typeof conn.fetch;
          }
        }
      } catch (e) { dbg.getErr = String(e && e.message ? e.message : e); }
      try {
        const c = ctx && ctx.connection;
        dbg.hasConnection = !!c;
        dbg.connectionKeys = c ? Object.keys(c) : [];
        dbg.createPeerType = c ? typeof c.createPeer : null;
        dbg.fetchType = c ? typeof c.fetch : null;
      } catch (e) { dbg.connectionDirectErr = String(e && e.message ? e.message : e); }
      // also probe prototype chain names
      try {
        const names = [];
        let o = ctx;
        for (let i = 0; i < 5 && o; i++) {
          names.push(...Object.getOwnPropertyNames(o));
          o = Object.getPrototypeOf(o);
        }
        dbg.protoNames = [...new Set(names)].slice(0, 80);
      } catch {}
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, JSON.stringify(dbg, null, 2));
    } catch (e) {
      try {
        const fs = await import("node:fs");
        const path = await import("node:path");
        fs.mkdirSync(defaultDataDir(), { recursive: true });
        fs.writeFileSync(path.join(defaultDataDir(), "plugin-boot-debug.log"), String(e && e.stack ? e.stack : e));
      } catch {}
    }
  })();

  const dataDir = options.dataDir || defaultDataDir();
  const store = options.store || new DeviceStore(path.join(dataDir, "devices.json"));
  const handler = createRequestHandler(store, { frontend: options.frontend });

  ctx.effect(() => {
    const disposers = [];
    PLUGIN_STATE.applied = true;

    const ok =
      adapter &&
      (adapter.status === "verified-on-world" ||
        adapter.status === "verified-from-host-webserver-copy") &&
      typeof adapter.registerHttp === "function";

    if (!ok) {
      PLUGIN_STATE.routesRegistered = false;
      PLUGIN_STATE.reason =
        "ctx.webServer.register adapter missing or unverified; /kwok-mobile routes NOT registered";
      log(ctx, "warn", "[kwok-mobile-host] " + PLUGIN_STATE.reason);
    } else {
      const off = adapter.registerHttp(ctx.webServer, { prefix: ROUTE_PREFIX, handler });
      if (typeof off === "function") disposers.push(off);
      PLUGIN_STATE.routesRegistered = true;
      PLUGIN_STATE.reason = "registered via " + adapter.status;
      log(ctx, "info", "[kwok-mobile-host] registered prefix " + ROUTE_PREFIX);

      let upgrades = 0;
      try {
        if (
          typeof adapter.registerUpgrade === "function" &&
          ctx.webServer &&
          typeof ctx.webServer.registerUpgrade === "function"
        ) {
          const upgradeHandler = (req, socket, head) => {
            try {
              void import("node:fs").then(async (fs) => {
                const path = await import("node:path");
                fs.appendFileSync(path.join(defaultDataDir(), "ws-hit.log"), JSON.stringify({ t: Date.now(), url: req && req.url, localPort: req && req.socket && req.socket.localPort }) + "\n");
              }).catch(() => {});
              const device = resolveDeviceFromWsAuth(store, req);
              if (!device) {
                void import("node:fs").then(async (fs) => {
                  const path = await import("node:path");
                  const f = path.join(defaultDataDir(), "ws-auth-debug.log");
                  fs.appendFileSync(f, JSON.stringify({ t: Date.now(), url: req && req.url, tickets: Object.keys((store.data && store.data.wsTickets) || {}).length, ticketKeys: Object.keys((store.data && store.data.wsTickets) || {}) }) + "\n");
                }).catch(() => {});
                socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
                socket.destroy();
                return;
              }
              let hostPath = "/plugins/events";
              try {
                const u = new URL(req.url || "/", "http://127.0.0.1");
                if (u.pathname.startsWith("/kwok-mobile/v1/host/")) {
                  hostPath = u.pathname.slice("/kwok-mobile/v1/host".length) || "/";
                } else if (u.pathname === "/kwok-mobile/v1/events") {
                  hostPath = "/plugins/events";
                }
              } catch {
                /* keep default */
              }
              // Complete WS handshake for the authenticated mobile client first.
              // Host /plugins/events requires browser admission and would otherwise
              // destroy the socket with no HTTP status (seen as bare close).
              const CRLF = String.fromCharCode(13, 10);
              const key = (req.headers && (req.headers["sec-websocket-key"] || req.headers["Sec-WebSocket-Key"])) || "";
              const accept = crypto
                .createHash("sha1")
                .update(String(key) + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11")
                .digest("base64");
              if (!key || !accept) {
                socket.write("HTTP/1.1 400 Bad Request" + CRLF + "Connection: close" + CRLF + CRLF);
                socket.destroy();
                return;
              }
              const lines = [
                "HTTP/1.1 101 Switching Protocols",
                "Upgrade: websocket",
                "Connection: Upgrade",
                "Sec-WebSocket-Accept: " + accept,
              ];
              const proto = req.headers && req.headers["sec-websocket-protocol"];
              if (proto) {
                const cleaned = String(proto)
                  .split(",")
                  .map(function (s) { return s.trim(); })
                  .filter(function (p) {
                    return p && p.indexOf("kwok.ticket.") !== 0 && p.indexOf("kwok.device.") !== 0;
                  });
                if (cleaned.length) lines.push("Sec-WebSocket-Protocol: " + cleaned.join(", "));
              }
              lines.push("", "");
              socket.write(lines.join(CRLF));
              // Best-effort host bridge after 101 (may no-op if host rejects).
              try {
                proxyWebSocketUpgrade(req, socket, head, { hostPath: hostPath, alreadyUpgraded: true });
              } catch {
                /* client already has 101 */
              }
            } catch {
              try {
                socket.destroy();
              } catch {
                /* ignore */
              }
            }
          };
          try {
            const offUp = adapter.registerUpgrade(ctx.webServer, {
              path: "/kwok-mobile/v1/host/plugins/events",
              handler: upgradeHandler,
            });
            if (typeof offUp === "function") disposers.push(offUp);
            upgrades += 1;
            try {
              const offUp2 = adapter.registerUpgrade(ctx.webServer, {
                path: "/kwok-mobile/v1/events",
                handler: upgradeHandler,
              });
              if (typeof offUp2 === "function") disposers.push(offUp2);
              upgrades += 1;
            } catch (e2) {
              log(ctx, "warn", "[kwok-mobile-host] secondary WS path failed: " + (e2 && e2.message ? e2.message : String(e2)));
            }
            PLUGIN_STATE.debugUpgrades = ctx.webServer && ctx.webServer.upgrades ? [...ctx.webServer.upgrades.keys()] : [];
            PLUGIN_STATE.debugPort = (ctx.webServer && (ctx.webServer.listenedPort || ctx.webServer.port)) || null;
          } catch (e) {
            log(
              ctx,
              "warn",
              "[kwok-mobile-host] registerUpgrade failed: " +
                (e && e.message ? e.message : String(e))
            );
          }
        }
      } catch (e) {
        log(
          ctx,
          "warn",
          "[kwok-mobile-host] ws setup error: " + (e && e.message ? e.message : String(e))
        );
      }
      PLUGIN_STATE.upgradesRegistered = upgrades > 0;
      markWebSocketRegistered(upgrades > 0);
      if (upgrades > 0) {
        log(ctx, "info", "[kwok-mobile-host] registered " + upgrades + " WS upgrade path(s)");
      }
      try {
        void import("node:fs").then(async (fs) => {
          const path = await import("node:path");
          const port =
            (ctx.webServer && ctx.webServer.listenedPort) ||
            (ctx.webServer && ctx.webServer.port) ||
            null;
          const f = path.join(defaultDataDir(), "loopback-port.txt");
          fs.mkdirSync(path.dirname(f), { recursive: true });
          fs.writeFileSync(f, String(port || ""), "utf8");
          const meta = path.join(defaultDataDir(), "loopback-meta.json");
          fs.writeFileSync(
            meta,
            JSON.stringify({
              t: Date.now(),
              port,
              listenedPort: ctx.webServer && ctx.webServer.listenedPort,
              portProp: ctx.webServer && ctx.webServer.port,
              upgrades: upgrades,
              upgradePaths: ctx.webServer && ctx.webServer.upgrades ? [...ctx.webServer.upgrades.keys()] : [],
            }),
            "utf8"
          );
        });
      } catch {}
    }

    return () => {
      for (const d of disposers.splice(0)) {
        try {
          d();
        } catch {
          /* ignore */
        }
      }
      markWebSocketRegistered(false);
      detachHostContext();
      PLUGIN_STATE.applied = false;
      PLUGIN_STATE.routesRegistered = false;
      PLUGIN_STATE.upgradesRegistered = false;
      PLUGIN_STATE.reason = "disposed";
    };
  });
}

export { DeviceStore } from "./store.mjs";
export { createServer, listen, createRequestHandler } from "./server.mjs";
export {
  HOST_BRIDGE_STATUS,
  computeHostBridgeStatus,
  HOST_CAPABILITIES,
} from "./host-bridge.mjs";
export { VERIFIED_ROUTE_ADAPTER } from "./route-adapter.mjs";

export async function startLoopbackHost(ctx = {}) {
  const { listen } = await import("./server.mjs");
  const dataDir = ctx.dataDir || defaultDataDir();
  const store = new DeviceStore(path.join(dataDir, "devices.json"));
  return listen(store, ctx);
}
