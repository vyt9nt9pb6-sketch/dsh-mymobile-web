/**
 * Route adapter verified from the Harness 0.2.2-rc.1 host-webserver copy on box:
 *   /workspace/kwok-mobile/boot-extract/host-webserver.js
 *
 * Confirmed shape (do not guess beyond this):
 *   webServer.register(route) where route = {
 *     kind: "exact" | "prefix",   // exact → exact table; anything else → prefixes table
 *     path: string,               // prefix match: pathname === path || pathname.startsWith(path + "/")
 *     handler?: (req, res) => void | Promise<void>,  // Node IncomingMessage/ServerResponse
 *     resource?: (request, peer) => Response,        // Fetch API; used by readResource / serveResource
 *   }
 *   Returns an unregister disposer. Duplicate (kind, path) throws.
 *   registerUpgrade({ path, handler(req, socket, head) }) for WebSocket.
 *
 * Evidence also: client-modules registers { kind:"prefix", path:"/plugins", resource }.
 * HTTP dispatch: function → call; has resource → serveResource; else route.handler(req,res).
 */
export const VERIFIED_ROUTE_ADAPTER = {
  status: "verified-from-host-webserver-copy",
  source: "boot-extract/host-webserver.js register()/match()/HTTP handle",
  registerHttp(webServer, { prefix, handler }) {
    return webServer.register({
      kind: "prefix",
      path: prefix,
      handler: (req, res) => {
        // Prefix routes receive the full URL; our createRequestHandler matches on pathname.
        return Promise.resolve(handler(req, res));
      },
    });
  },
  registerUpgrade(webServer, { path, handler }) {
    return webServer.registerUpgrade({
      path,
      handler,
    });
  },
};
