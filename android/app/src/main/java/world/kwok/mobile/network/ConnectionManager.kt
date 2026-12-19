package world.kwok.mobile.network

import kotlinx.coroutines.delay

class ConnectionManager {
    var state: String = "idle"
        private set
    var activeBase: String? = null
        private set
    private var endpoints: List<Endpoint> = emptyList()
    private var backoffMs = 1000L

    fun updateEndpoints(eps: List<Endpoint>) {
        val merged = eps.toMutableList()
        if (PUBLIC_BASE.isNotEmpty() && merged.none { it.kind == "public" }) {
            merged += Endpoint("public", PUBLIC_BASE, "公网")
        }
        endpoints = merged
    }

    suspend fun connect(): String? {
        state = "connecting"
        val url = EndpointPicker.pick(endpoints)
        if (url != null) {
            activeBase = url
            state = "connected"
            backoffMs = 1000L
            return url
        }
        state = "unreachable"
        return null
    }

    suspend fun reconnectLoop(onConnected: suspend (String) -> Unit) {
        while (true) {
            val url = connect()
            if (url != null) {
                onConnected(url)
                return
            }
            state = "reconnecting"
            delay(backoffMs)
            backoffMs = (backoffMs * 2).coerceAtMost(30_000L)
        }
    }

    fun noteTransportFailure(status: Int?) {
        if (status == null || status == 502 || status == 503) {
            state = "reconnecting"
            // Caller should launch reconnectLoop; credentials kept.
        }
    }
}
