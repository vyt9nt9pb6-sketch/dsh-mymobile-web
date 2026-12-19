package world.kwok.mobile.network

import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.util.concurrent.TimeUnit

class ApiClient(
    @Volatile var baseUrl: String,
    @Volatile var deviceToken: String? = null,
    private val deviceId: String,
) {
    private val client = OkHttpClient.Builder()
        .connectTimeout(5, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .build()

    fun request(method: String, path: String, jsonBody: JSONObject? = null, authorized: Boolean = true): Pair<Int, JSONObject> {
        val url = baseUrl.trimEnd('/') + path
        // Device credentials go in Authorization header only — never query string.
        val b = Request.Builder().url(url)
            .header("X-Kwok-Protocol", "1")
            .header("X-Kwok-Device-Id", deviceId)
            .header("X-Kwok-App", "android/1.0")
        if (authorized) {
            val token = deviceToken ?: throw IllegalStateException("missing device token")
            b.header("Authorization", "Device $token")
        }
        if (jsonBody != null) {
            val body = jsonBody.toString().toRequestBody("application/json; charset=utf-8".toMediaType())
            b.method(method, body)
        } else if (method != "GET" && method != "HEAD") {
            b.method(method, ByteArray(0).toRequestBody(null))
        }
        client.newCall(b.build()).execute().use { resp ->
            val text = resp.body?.string().orEmpty()
            val obj = if (text.isBlank()) JSONObject() else JSONObject(text)
            return resp.code to obj
        }
    }
}
