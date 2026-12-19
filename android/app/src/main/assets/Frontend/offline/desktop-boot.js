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
})();
