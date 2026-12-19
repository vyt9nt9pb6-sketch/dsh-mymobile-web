package world.kwok.mobile.ui

import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.window.Dialog
import world.kwok.mobile.auth.DeviceCredentialStore

@Composable
fun MainShellScreen(store: DeviceCredentialStore, onUnpaired: () -> Unit) {
    var showPairing by remember { mutableStateOf(false) }

    FrontendContainer(onOpenPairing = { showPairing = true })

    if (showPairing) {
        Dialog(onDismissRequest = { showPairing = false }) {
            PairingScreen(
                store = store,
                onPaired = {
                    showPairing = false
                },
                onClose = { showPairing = false }
            )
        }
    }
}
