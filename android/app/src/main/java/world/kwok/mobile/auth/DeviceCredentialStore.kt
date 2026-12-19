package world.kwok.mobile.auth

import android.content.Context
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import java.util.UUID

class DeviceCredentialStore(context: Context) {
    private val masterKey = MasterKey.Builder(context)
        .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
        .build()

    private val prefs = EncryptedSharedPreferences.create(
        context,
        "kwok_mobile_secure",
        masterKey,
        EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
        EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM
    )

    fun saveToken(token: String) {
        prefs.edit().putString("deviceToken", token).apply()
    }

    fun loadToken(): String? = prefs.getString("deviceToken", null)

    fun clearToken() {
        prefs.edit().remove("deviceToken").apply()
    }

    fun deviceId(): String {
        val existing = prefs.getString("deviceId", null)
        if (!existing.isNullOrBlank()) return existing
        val id = UUID.randomUUID().toString()
        prefs.edit().putString("deviceId", id).apply()
        return id
    }

    fun saveEndpointsJson(json: String) {
        prefs.edit().putString("endpoints", json).apply()
    }

    fun loadEndpointsJson(): String? = prefs.getString("endpoints", null)

    fun saveInstance(id: String, name: String?) {
        prefs.edit()
            .putString("instanceId", id)
            .putString("instanceName", name)
            .apply()
    }
}
