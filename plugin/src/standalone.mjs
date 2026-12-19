import path from "node:path";
import os from "node:os";
import { DeviceStore } from "./store.mjs";
import { listen } from "./server.mjs";

const dataDir = process.env.KWOK_MOBILE_DATA || path.join(os.tmpdir(), "kwok-mobile-host");
const store = new DeviceStore(path.join(dataDir, "devices.json"));
const { bindHost, port } = await listen(store);
console.log(JSON.stringify({ listening: true, host: bindHost, port, instanceId: store.data.instanceId, note: "loopback only; not installed on World" }));
