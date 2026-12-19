(() => {
  if (typeof Promise.withResolvers !== "function") {
    Promise.withResolvers = function withResolvers() {
      let resolve, reject;
      const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
      return { promise, resolve, reject };
    };
  }
  if (globalThis.__DSH_BOOT_READY__ === undefined) {
    globalThis.__DSH_BOOT_READY__ = Promise.withResolvers();
  }
  const failed = async (message) => {
    console.error("[kwok-mobile offline boot]", message);
  };
  globalThis.dshDesktopBoot = {
    ready: async () => {
      const res = await fetch(new URL("./offline/injections.json", document.baseURI).href, { cache: "no-cache" });
      if (!res.ok) throw new Error("offline boot: injections.json HTTP " + res.status);
      const injections = await res.json();
      return { injections, streamBaseUrl: location.origin };
    },
    failed,
  };

  // Host bridge wiring for WKWebView: WebSocket cannot use custom URL schemes.
  // Native injects window.__KWOK_HOST__ = { httpBase, wsBase, deviceToken } after pairing.
  const NativeWS = globalThis.WebSocket;
  const NativeFetch = globalThis.fetch.bind(globalThis);
  const NativeES = globalThis.EventSource;

  function hostCfg() {
    return globalThis.__KWOK_HOST__ || null;
  }

  async function mintTicket() {
    const cfg = hostCfg();
    if (!cfg || !cfg.httpBase || !cfg.deviceToken) throw new Error("not paired");
    const url = cfg.httpBase.replace(/\/$/, "") + "/kwok-mobile/v1/ws-ticket";
    const res = await NativeFetch(url, {
      method: "POST",
      headers: {
        Authorization: "Device " + cfg.deviceToken,
        "Content-Type": "application/json",
        "X-Kwok-Protocol": "1",
      },
      body: "{}",
    });
    if (!res.ok) throw new Error("ws-ticket HTTP " + res.status);
    const j = await res.json();
    if (!j || !j.ok || !j.data || !j.data.ticket) throw new Error("ws-ticket bad body");
    return j.data;
  }

  function rewriteHttpUrl(input) {
    const cfg = hostCfg();
    if (!cfg || !cfg.httpBase) return null;
    try {
      const u = new URL(String(input), location.href);
      const path = u.pathname;
      if (path.startsWith("/api") || path.startsWith("/plugins/")) {
        return cfg.httpBase.replace(/\/$/, "") + "/kwok-mobile/v1/host" + path + u.search;
      }
      if (path.startsWith("/kwok-mobile/")) {
        return cfg.httpBase.replace(/\/$/, "") + path + u.search;
      }
    } catch (_) {}
    return null;
  }

  if (typeof NativeWS === "function") {
    globalThis.WebSocket = function PatchedWebSocket(url, protocols) {
      const cfg = hostCfg();
      let target = url;
      try {
        const u = new URL(String(url), location.href);
        const path = u.pathname;
        if (cfg && cfg.wsBase && (path === "/plugins/events" || path.startsWith("/plugins/events") || path.startsWith("/kwok-mobile/v1/host/"))) {
          // Synchronous constructor cannot await ticket — use device token via protocol subprotocol.
          const wsPath = path.startsWith("/kwok-mobile/")
            ? path
            : "/kwok-mobile/v1/host" + path;
          target = cfg.wsBase.replace(/\/$/, "") + wsPath + (u.search || "");
          const tokenProto = "kwok.device." + cfg.deviceToken;
          if (protocols == null) protocols = tokenProto;
          else if (Array.isArray(protocols)) protocols = [tokenProto].concat(protocols);
          else protocols = [tokenProto, protocols];
        }
      } catch (_) {}
      return new NativeWS(target, protocols);
    };
    globalThis.WebSocket.prototype = NativeWS.prototype;
    Object.keys(NativeWS).forEach((k) => {
      try { globalThis.WebSocket[k] = NativeWS[k]; } catch (_) {}
    });
  }

  globalThis.fetch = function patchedFetch(input, init) {
    const cfg = hostCfg();
    let url = typeof input === "string" ? input : (input && input.url) || String(input);
    const rewritten = rewriteHttpUrl(url);
    if (rewritten) {
      init = init ? { ...init } : {};
      const headers = new Headers(init.headers || (input && input.headers) || undefined);
      if (cfg && cfg.deviceToken && !headers.has("Authorization")) {
        headers.set("Authorization", "Device " + cfg.deviceToken);
      }
      headers.set("X-Kwok-Protocol", "1");
      init.headers = headers;
      return NativeFetch(rewritten, init);
    }
    return NativeFetch(input, init);
  };

  if (typeof NativeES === "function") {
    globalThis.EventSource = function PatchedEventSource(url, config) {
      const rewritten = rewriteHttpUrl(url);
      // EventSource cannot set Authorization; prefer fetch/SSE via native proxy when possible.
      return new NativeES(rewritten || url, config);
    };
    globalThis.EventSource.prototype = NativeES.prototype;
  }

  globalThis.kwokMobile = globalThis.kwokMobile || {};
  globalThis.kwokMobile.setHost = function setHost(cfg) {
    globalThis.__KWOK_HOST__ = cfg || null;
  };
  globalThis.kwokMobile.mintWsTicket = mintTicket;
})();
