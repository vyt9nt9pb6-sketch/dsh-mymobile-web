package world.kwok.mobile

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import world.kwok.mobile.auth.DeviceCredentialStore
import world.kwok.mobile.ui.MainShellScreen

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val store = DeviceCredentialStore(this)
        setContent {
            // Open web frontend first; pairing is a long-press sheet, not the launch screen.
            MainShellScreen(store = store, onUnpaired = { })
        }
    }
}
