package world.kwok.mobile.ui

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Button
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import world.kwok.mobile.auth.DeviceCredentialStore
import world.kwok.mobile.network.ApiClient
import world.kwok.mobile.network.ConnectionManager
import world.kwok.mobile.network.PairingDecoder
import world.kwok.mobile.network.PairingPayload

@Composable
fun PairingScreen(store: DeviceCredentialStore, onPaired: () -> Unit, onClose: (() -> Unit)? = null) {
    var text by remember { mutableStateOf("") }
    var preview by remember { mutableStateOf<PairingPayload?>(null) }
    var error by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()

    Column(Modifier.padding(16.dp)) {
        Text("DeepSeek Harness 配对")
        if (onClose != null) {
            Button(onClick = { onClose.invoke() }) { Text("关闭") }
        }
        Text("粘贴配对 JSON 或 base64url。二维码不含长期凭据。")
        OutlinedTextField(
            value = text,
            onValueChange = { text = it },
            modifier = Modifier.fillMaxWidth().padding(vertical = 8.dp),
            minLines = 4
        )
        Button(onClick = {
            try {
                preview = PairingDecoder.decode(text)
                error = ""
            } catch (e: Exception) {
                preview = null
                error = e.message ?: "解析失败"
            }
        }) { Text("解析") }

        preview?.let { p ->
            Text("将连接：${p.instanceName ?: p.instanceId}")
            p.endpoints.forEach { Text("${it.kind}: ${it.url}") }
            Button(
                enabled = !busy,
                onClick = {
                    busy = true
                    scope.launch {
                        try {
                            withContext(Dispatchers.IO) {
                                val cm = ConnectionManager()
                                cm.updateEndpoints(p.endpoints)
                                val base = cm.connect() ?: error("没有可达地址")
                                val api = ApiClient(base, deviceId = store.deviceId())
                                val body = JSONObject()
                                    .put("pairingTicket", p.pairingTicket)
                                    .put("deviceId", store.deviceId())
                                    .put("device", JSONObject()
                                        .put("platform", "android")
                                        .put("appVersion", "1.0"))
                                val (code, resp) = api.request("POST", "/kwok-mobile/v1/pair", body, authorized = false)
                                if (code != 200 || !resp.optBoolean("ok")) {
                                    error(resp.optJSONObject("error")?.optString("message") ?: "配对失败")
                                }
                                val data = resp.getJSONObject("data")
                                val token = data.getString("deviceToken")
                                store.saveToken(token)
                                store.saveInstance(data.getString("instanceId"), data.optString("instanceName", null))
                                // endpoints from server
                                val eps = data.optJSONArray("endpoints")
                                if (eps != null) store.saveEndpointsJson(eps.toString())
                                else store.saveEndpointsJson(PairingDecoder.endpointsToJson(p.endpoints))
                            }
                            onPaired()
                        } catch (e: Exception) {
                            error = e.message ?: "配对失败"
                        } finally {
                            busy = false
                        }
                    }
                }
            ) { Text(if (busy) "配对中…" else "确认配对") }
        }

        if (error.isNotEmpty()) Text(error)
    }
}
