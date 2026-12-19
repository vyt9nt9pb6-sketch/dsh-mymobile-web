export function buildDefaultEndpoints({ lanHints = [] } = {}) {
  const list = [];
  for (const url of lanHints) {
    list.push({ kind: "lan", url, name: "局域网" });
  }
  // Public endpoint only if explicitly configured — never invent a tunnel.
  const pub = process.env.KWOK_MOBILE_PUBLIC_URL;
  if (pub) {
    list.push({ kind: "public", url: pub, name: "公网" });
  }
  return list;
}

export function parseLanHintsFromEnv() {
  const raw = process.env.KWOK_MOBILE_LAN_URLS || process.env.KWOK_MOBILE_LAN_URL || "";
  return raw.split(",").map((s) => s.trim()).filter(Boolean);
}
