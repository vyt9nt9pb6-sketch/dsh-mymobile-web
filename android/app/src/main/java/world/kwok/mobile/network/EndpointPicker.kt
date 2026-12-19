package world.kwok.mobile.network

import okhttp3.OkHttpClient
import okhttp3.Request
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.withContext

object EndpointPicker {
    private val probe = OkHttpClient.Builder()
        .connectTimeout(1500, TimeUnit.MILLISECONDS)
        .readTimeout(1500, TimeUnit.MILLISECONDS)
        .build()

    suspend fun pick(endpoints: List<Endpoint>): String? = withContext(Dispatchers.IO) {
        val lan = endpoints.filter { it.kind == "lan" }
        val pub = endpoints.filter { it.kind == "public" }
        race(lan) ?: race(pub)
    }

    private suspend fun race(list: List<Endpoint>): String? = coroutineScope {
        if (list.isEmpty()) return@coroutineScope null
        val jobs = list.map { ep ->
            async {
                try {
                    val url = ep.url.trimEnd('/') + "/kwok-mobile/v1/hello"
                    val req = Request.Builder().url(url).get().build()
                    probe.newCall(req).execute().use { r ->
                        if (r.isSuccessful) ep.url.trimEnd('/') else null
                    }
                } catch (_: Exception) {
                    null
                }
            }
        }
        for (j in jobs) {
            val v = j.await()
            if (v != null) {
                jobs.forEach { it.cancel() }
                return@coroutineScope v
            }
        }
        null
    }
}
