import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

function sha256(s) {
  return crypto.createHash("sha256").update(String(s), "utf8").digest("hex");
}

function randomToken() {
  return crypto.randomBytes(32).toString("base64url");
}

function sixDigitCode() {
  // 100000–999999, cryptographically strong
  const n = crypto.randomInt(100000, 1000000);
  return String(n);
}

export class DeviceStore {
  constructor(filePath) {
    this.filePath = filePath;
    this.data = {
      instanceId: crypto.randomUUID(),
      instanceName: os.hostname() || "World",
      devices: {},
      pairing: null,
      pairCode: null,
      wsTickets: {},
    };
    this.load();
  }

  load() {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = JSON.parse(fs.readFileSync(this.filePath, "utf8"));
        this.data = { ...this.data, ...raw };
        if (!this.data.devices) this.data.devices = {};
        if (!this.data.wsTickets) this.data.wsTickets = {};
      }
    } catch {
      // keep defaults
    }
  }

  save() {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const tmp = this.filePath + ".tmp";
    // Do not persist plaintext pair codes or ws tickets longer than needed;
    // pairCode stores only hash; wsTickets are short-lived hashes.
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
    fs.renameSync(tmp, this.filePath);
  }

  /** Legacy long ticket (still supported). */
  createPairing({ endpoints, ttlMs = 30 * 60 * 1000 } = {}) {
    const pairingTicket = randomToken();
    const expiresAt = Date.now() + ttlMs;
    this.data.pairing = {
      ticketHash: sha256(pairingTicket),
      expiresAt,
      used: false,
    };
    this.save();
    return {
      protocol: "kwok-mobile/1",
      instanceId: this.data.instanceId,
      instanceName: this.data.instanceName,
      pairingTicket,
      expiresAt,
      endpoints: endpoints || [],
    };
  }

  consumePairingTicket(ticket) {
    this.load();
    const p = this.data.pairing;
    if (!p || p.used) return { ok: false, code: "pairing-invalid" };
    if (Date.now() > p.expiresAt) return { ok: false, code: "pairing-invalid" };
    if (sha256(ticket) !== p.ticketHash) return { ok: false, code: "pairing-invalid" };
    p.used = true;
    this.save();
    return { ok: true };
  }

  /**
   * One-time 6-digit pair code. Plaintext returned once to local PAIRING.txt writer;
   * only the hash is persisted.
   */
  createPairCode({ ttlMs = 30 * 60 * 1000 } = {}) {
    const code = sixDigitCode();
    const expiresAt = Date.now() + ttlMs;
    this.data.pairCode = {
      codeHash: sha256(code),
      expiresAt,
      used: false,
    };
    this.save();
    return { code, expiresAt };
  }

  consumePairCode(code) {
    // Reload so codes minted by gen-pair.mjs (separate process) are visible.
    this.load();
    const p = this.data.pairCode;
    if (!p || p.used) return { ok: false, code: "pairing-invalid" };
    if (Date.now() > p.expiresAt) return { ok: false, code: "pairing-invalid" };
    const normalized = String(code || "").trim();
    if (!/^\d{6}$/.test(normalized)) return { ok: false, code: "pairing-invalid" };
    if (sha256(normalized) !== p.codeHash) return { ok: false, code: "pairing-invalid" };
    p.used = true;
    this.save();
    return { ok: true };
  }

  /** Accept either pairCode or pairingTicket. */
  consumePairCredential({ pairCode, pairingTicket } = {}) {
    if (pairCode) return this.consumePairCode(pairCode);
    if (pairingTicket) return this.consumePairingTicket(pairingTicket);
    return { ok: false, code: "pairing-invalid" };
  }

  registerDevice({ deviceId, device }) {
    const deviceToken = randomToken();
    const deviceRecordId = crypto.randomUUID();
    this.data.devices[deviceRecordId] = {
      deviceRecordId,
      deviceId,
      device: device || {},
      tokenHash: sha256(deviceToken),
      createdAt: Date.now(),
      revoked: false,
    };
    this.save();
    return { deviceRecordId, deviceToken };
  }

  findByToken(token) {
    if (!token) return null;
    const h = sha256(token);
    for (const d of Object.values(this.data.devices)) {
      if (d.tokenHash === h) return d;
    }
    return null;
  }

  revokeByToken(token) {
    const d = this.findByToken(token);
    if (!d) return false;
    d.revoked = true;
    this.save();
    return true;
  }

  revokeDeviceRecord(deviceRecordId) {
    const d = this.data.devices[deviceRecordId];
    if (!d) return false;
    d.revoked = true;
    this.save();
    return true;
  }

  /** Short-lived one-time WS ticket bound to a device record. */
  mintWsTicket(deviceRecordId, { ttlMs = 60 * 1000 } = {}) {
    this.purgeWsTickets();
    const ticket = randomToken();
    const id = crypto.randomUUID();
    this.data.wsTickets[id] = {
      ticketHash: sha256(ticket),
      deviceRecordId,
      expiresAt: Date.now() + ttlMs,
      used: false,
    };
    this.save();
    return { ticket, expiresAt: Date.now() + ttlMs, expiresInSec: Math.floor(ttlMs / 1000) };
  }

  consumeWsTicket(ticket) {
    // Do not load() here: another process may have rewritten devices.json without
    // short-lived wsTickets; tickets live in this process after mintWsTicket().
    this.purgeWsTickets();
    if (!ticket) return null;
    const h = sha256(ticket);
    for (const [id, t] of Object.entries(this.data.wsTickets)) {
      if (t.ticketHash !== h) continue;
      if (t.used || Date.now() > t.expiresAt) {
        delete this.data.wsTickets[id];
        this.save();
        return null;
      }
      t.used = true;
      this.save();
      const device = this.data.devices[t.deviceRecordId];
      if (!device || device.revoked) return null;
      return device;
    }
    return null;
  }

  purgeWsTickets() {
    const now = Date.now();
    let changed = false;
    for (const [id, t] of Object.entries(this.data.wsTickets || {})) {
      if (t.used || now > t.expiresAt) {
        delete this.data.wsTickets[id];
        changed = true;
      }
    }
    if (changed) this.save();
  }
}

export { sha256, randomToken, sixDigitCode };
