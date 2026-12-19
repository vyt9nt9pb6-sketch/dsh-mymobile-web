package world.kwok.mobile.plugins

import world.kwok.mobile.network.ApiClient
import world.kwok.mobile.network.PluginInfo
import org.json.JSONObject

object PluginsClient {
    fun list(api: ApiClient): Result<List<PluginInfo>> {
        return try {
            val (code, body) = api.request("GET", "/kwok-mobile/v1/plugins", authorized = true)
            if (code != 200 || !body.optBoolean("ok")) {
                val err = body.optJSONObject("error")
                Result.failure(RuntimeException("${err?.optString("code")}: ${err?.optString("message")}"))
            } else {
                val arr = body.getJSONObject("data").getJSONArray("plugins")
                val list = buildList {
                    for (i in 0 until arr.length()) {
                        val p = arr.getJSONObject(i)
                        add(
                            PluginInfo(
                                id = p.getString("id"),
                                name = p.optString("name", null),
                                enabled = if (p.has("enabled")) p.getBoolean("enabled") else null,
                                capabilities = null
                            )
                        )
                    }
                }
                Result.success(list)
            }
        } catch (e: Exception) {
            Result.failure(e)
        }
    }

    fun capabilities(api: ApiClient, pluginId: String): Result<JSONObject> {
        return try {
            val (code, body) = api.request("GET", "/kwok-mobile/v1/plugins/$pluginId/capabilities", authorized = true)
            if (code != 200) Result.failure(RuntimeException(body.toString()))
            else Result.success(body)
        } catch (e: Exception) {
            Result.failure(e)
        }
    }
}
