package world.kwok.mobile.network

const val PROTOCOL = "kwok-mobile/1"
const val PUBLIC_BASE = ""

data class Endpoint(val kind: String, val url: String, val name: String? = null)

data class PairingPayload(
    val protocol: String,
    val instanceId: String,
    val instanceName: String?,
    val pairingTicket: String,
    val expiresAt: Long,
    val endpoints: List<Endpoint>
)

data class PluginInfo(
    val id: String,
    val name: String?,
    val enabled: Boolean?,
    val capabilities: List<String>?
)
