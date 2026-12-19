package world.kwok.mobile.ui

import android.annotation.SuppressLint
import android.content.Context
import android.view.GestureDetector
import android.view.MotionEvent
import android.view.ViewGroup
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.viewinterop.AndroidView
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.nio.charset.StandardCharsets

private const val APP_ORIGIN = "https://dshapp.local"

@SuppressLint("SetJavaScriptEnabled", "ClickableViewAccessibility")
@Composable
fun FrontendContainer(onOpenPairing: () -> Unit) {
    AndroidView(
        modifier = Modifier.fillMaxSize(),
        factory = { ctx ->
            val comboMap = loadComboMap(ctx)
            val web = WebView(ctx)
            web.settings.javaScriptEnabled = true
            web.settings.domStorageEnabled = true
            web.settings.allowFileAccess = false
            web.layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
            web.webViewClient = object : WebViewClient() {
                override fun shouldInterceptRequest(
                    view: WebView,
                    request: WebResourceRequest
                ): WebResourceResponse? {
                    val url = request.url ?: return null
                    if (url.host != "dshapp.local") return null
                    val path = url.path ?: "/"
                    if (path.startsWith("/api") || path.startsWith("/plugins/events")) {
                        val body =
                            """{"ok":false,"error":{"code":"no_host_bridge","message":"No approved LAN host bridge for /api"}}"""
                        return jsonResponse(404, body)
                    }
                    val abs = url.toString()
                    val pluginsIdx = abs.indexOf("/plugins/")
                    if (pluginsIdx >= 0) {
                        val key = "plugins/" + abs.substring(pluginsIdx + "/plugins/".length)
                        val comboId = comboMap[key]
                        if (comboId != null) {
                            val bytes = readAsset(ctx, "Frontend/offline/combo/$comboId.js")
                            if (bytes != null) {
                                return WebResourceResponse(
                                    "text/javascript",
                                    "utf-8",
                                    200,
                                    "OK",
                                    mapOf("Cache-Control" to "public, max-age=31536000"),
                                    ByteArrayInputStream(bytes)
                                )
                            }
                        }
                        return textResponse(404, "combo miss")
                    }
                    var rel = path
                    if (rel == "/" || rel.isEmpty()) rel = "/index.html"
                    if (rel.startsWith("/")) rel = rel.substring(1)
                    val bytes = readAsset(ctx, "Frontend/$rel") ?: return textResponse(404, "not found")
                    return WebResourceResponse(mimeFor(rel), "utf-8", 200, "OK", emptyMap(), ByteArrayInputStream(bytes))
                }

                override fun onPageFinished(view: WebView?, url: String?) {
                    view?.evaluateJavascript(
                        """
                        (function(){
                          if (typeof Promise.withResolvers !== 'function') {
                            Promise.withResolvers = function(){ var a,b; var p=new Promise(function(r,j){a=r;b=j}); return {promise:p,resolve:a,reject:b}; };
                          }
                          window.kwokMobile = { openPairing: function(){} };
                        })();
                        """.trimIndent(),
                        null
                    )
                }
            }
            val detector = GestureDetector(
                ctx,
                object : GestureDetector.SimpleOnGestureListener() {
                    override fun onLongPress(e: MotionEvent) {
                        val w = web.width.toFloat().coerceAtLeast(1f)
                        if (e.x > w * 0.75f && e.y < 160f) onOpenPairing()
                    }
                }
            )
            web.setOnTouchListener { _, ev ->
                detector.onTouchEvent(ev)
                false
            }
            web.loadUrl("$APP_ORIGIN/index.html")
            web
        }
    )
}

private fun loadComboMap(ctx: Context): Map<String, String> {
    val bytes = readAsset(ctx, "Frontend/offline/combo-map.json") ?: return emptyMap()
    return try {
        val obj = JSONObject(String(bytes, StandardCharsets.UTF_8))
        val out = HashMap<String, String>()
        val keys = obj.keys()
        while (keys.hasNext()) {
            val k = keys.next()
            out[k] = obj.getString(k)
        }
        out
    } catch (_: Exception) {
        emptyMap()
    }
}

private fun readAsset(ctx: Context, path: String): ByteArray? = try {
    ctx.assets.open(path).use { it.readBytes() }
} catch (_: Exception) {
    null
}

private fun mimeFor(path: String): String = when {
    path.endsWith(".html") -> "text/html"
    path.endsWith(".js") -> "text/javascript"
    path.endsWith(".css") -> "text/css"
    path.endsWith(".json") -> "application/json"
    path.endsWith(".svg") -> "image/svg+xml"
    path.endsWith(".png") -> "image/png"
    path.endsWith(".webmanifest") -> "application/manifest+json"
    else -> "application/octet-stream"
}

private fun jsonResponse(code: Int, body: String): WebResourceResponse =
    WebResourceResponse(
        "application/json",
        "utf-8",
        code,
        if (code == 200) "OK" else "Error",
        mapOf("Access-Control-Allow-Origin" to "*"),
        ByteArrayInputStream(body.toByteArray(StandardCharsets.UTF_8))
    )

private fun textResponse(code: Int, body: String): WebResourceResponse =
    WebResourceResponse(
        "text/plain",
        "utf-8",
        code,
        if (code == 200) "OK" else "Error",
        emptyMap(),
        ByteArrayInputStream(body.toByteArray(StandardCharsets.UTF_8))
    )
