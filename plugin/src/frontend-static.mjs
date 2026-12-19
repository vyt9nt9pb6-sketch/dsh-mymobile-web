/**
 * Static desktop/web frontend skeleton (see ../../FRONTEND.md).
 *
 * DESIGN SKELETON — DISABLED BY DEFAULT. Not verified inside DSH.
 * It serves files from a *configured* dist directory (KWOK_MOBILE_FRONTEND_DIST or
 * options.frontend.distDir). No World files were copied to this box, and this module
 * does not claim the frontend has been obtained.
 *
 * Auth: every request must carry a valid, non-revoked device credential in
 * "Authorization: Device <token>". Credentials in the URL / query string are ignored.
 * Whether an App WebView can attach that header to index.html and to its sub-resources
 * (./assets/*.js, *.css) is UNVERIFIED — see FRONTEND.md §5.
 *
 * Boot injections (whatever the host adds to index.html when serving "/") are NOT
 * reproduced here. index.html is served byte-for-byte from disk. UNVERIFIED whether
 * that is enough for the page to start.
 */
import fs from "node:fs";
import path from "node:path";
import { fail, requireDevice } from "./auth.mjs";

/** Proposed static prefix. Protocol B.2 still lists the main-UI path as undecided. */
export const FRONTEND_PREFIX = "/kwok-mobile/ui";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".wasm": "application/wasm",
  ".txt": "text/plain; charset=utf-8",
};

export function resolveFrontendOptions(opt = {}) {
  const envOn = process.env.KWOK_MOBILE_SERVE_FRONTEND === "1";
  const enabled = opt.enabled === true || (opt.enabled !== false && envOn);
  const distDir = opt.distDir || process.env.KWOK_MOBILE_FRONTEND_DIST || "";
  return { enabled, distDir: distDir ? path.resolve(distDir) : "" };
}

/** Value reported by GET /kwok-mobile/v1/hello as "ui". */
export function frontendStatus(frontend) {
  if (!frontend.enabled) return "frontend-unavailable";
  if (!frontend.distDir || !fs.existsSync(path.join(frontend.distDir, "index.html"))) {
    return "frontend-dist-missing";
  }
  return "frontend-static-skeleton";
}

export function isFrontendPath(pathname) {
  return pathname === FRONTEND_PREFIX || pathname.startsWith(FRONTEND_PREFIX + "/");
}

function safeJoin(distDir, rel) {
  let decoded;
  try {
    decoded = decodeURIComponent(rel);
  } catch {
    return null;
  }
  if (decoded.includes("\0") || decoded.includes("\\")) return null;
  const parts = decoded.split("/").filter((p) => p.length > 0);
  if (parts.some((p) => p === "." || p === ".." || p.startsWith("."))) return null;
  const full = path.resolve(distDir, ...parts);
  if (full !== distDir && !full.startsWith(distDir + path.sep)) return null;
  return full;
}

export async function serveFrontend(frontend, store, req, res, pathname) {
  const method = req.method || "GET";
  if (method !== "GET" && method !== "HEAD") {
    return fail(res, 405, "bad-request", "只支持 GET/HEAD");
  }
  // Device credential required for index.html AND every asset.
  if (!requireDevice(store, req, res)) return;

  if (!frontend.distDir || !fs.existsSync(path.join(frontend.distDir, "index.html"))) {
    return fail(res, 501, "frontend-unavailable", "未配置或找不到前端 dist 目录（KWOK_MOBILE_FRONTEND_DIST）");
  }

  // Redirect /kwok-mobile/ui -> /kwok-mobile/ui/ so relative ./assets/... resolve correctly.
  if (pathname === FRONTEND_PREFIX) {
    res.writeHead(308, { location: FRONTEND_PREFIX + "/", "cache-control": "no-store" });
    return res.end();
  }

  let rel = pathname.slice(FRONTEND_PREFIX.length + 1);
  if (rel === "" || rel.endsWith("/")) rel += "index.html";
  const file = safeJoin(frontend.distDir, rel);
  if (!file) return fail(res, 400, "bad-request", "非法路径");

  let st;
  try {
    st = fs.statSync(file);
  } catch {
    return fail(res, 404, "bad-request", "前端文件不存在");
  }
  if (st.isDirectory()) return fail(res, 404, "bad-request", "前端文件不存在");

  // Reject symlinks that point outside the dist directory.
  try {
    const real = fs.realpathSync(file);
    const realRoot = fs.realpathSync(frontend.distDir);
    if (real !== realRoot && !real.startsWith(realRoot + path.sep)) {
      return fail(res, 400, "bad-request", "非法路径");
    }
  } catch {
    return fail(res, 404, "bad-request", "前端文件不存在");
  }

  const type = MIME[path.extname(file).toLowerCase()] || "application/octet-stream";
  res.writeHead(200, {
    "content-type": type,
    "content-length": st.size,
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  if (method === "HEAD") return res.end();
  fs.createReadStream(file).pipe(res);
}
