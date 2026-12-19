package world.kwok.mobile.network

import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject

object PairingDecoder {
    fun decode(raw: String): PairingPayload {
        val trimmed = raw.trim()
        val jsonText = if (trimmed.startsWith("{")) {
            trimmed
        } else {
            val bytes = Base64.decode(
                trimmed.replace('-', '+').replace('_', '/'),
                Base64.DEFAULT
            )
            String(bytes, Charsets.UTF_8)
        }
        val o = JSONObject(jsonText)
        val protocol = o.getString("protocol")
        require(protocol == PROTOCOL) { "协议版本不支持" }
        val expiresAt = o.getLong("expiresAt")
        require(System.currentTimeMillis() <= expiresAt) { "配对已过期" }
        val arr = o.getJSONArray("endpoints")
        val endpoints = buildList {
            for (i in 0 until arr.length()) {
                val e = arr.getJSONObject(i)
                add(
                    Endpoint(
                        kind = e.getString("kind"),
                        url = e.getString("url"),
                        name = e.optString("name", null)
                    )
                )
            }
        }
        return PairingPayload(
            protocol = protocol,
            instanceId = o.getString("instanceId"),
            instanceName = o.optString("instanceName", null),
            pairingTicket = o.getString("pairingTicket"),
            expiresAt = expiresAt,
            endpoints = endpoints
        )
    }

    fun endpointsToJson(endpoints: List<Endpoint>): String {
        val arr = JSONArray()
        endpoints.forEach { e ->
            arr.put(
                JSONObject()
                    .put("kind", e.kind)
                    .put("url", e.url)
                    .put("name", e.name)
            )
        }
        return arr.toString()
    }

    fun endpointsFromJson(text: String?): List<Endpoint> {
        if (text.isNullOrBlank()) return emptyList()
        val arr = JSONArray(text)
        return buildList {
            for (i in 0 until arr.length()) {
                val e = arr.getJSONObject(i)
                add(Endpoint(e.getString("kind"), e.getString("url"), e.optString("name", null)))
            }
        }
    }
}
