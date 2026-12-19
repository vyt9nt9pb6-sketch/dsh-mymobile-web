import * as host from "./host-bridge.mjs";

/**
 * Returns installed-plugin catalog for the phone client.
 * Phone does not install plugins; this only mirrors host state.
 */
export async function getPluginsCatalog() {
  const r = await host.listInstalledPlugins();
  if (r.error) return r;
  return { plugins: r.plugins || [] };
}

export async function getPluginCapabilities(pluginId) {
  return host.pluginCapabilities(pluginId);
}
