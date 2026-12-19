package world.kwok.mobile.attach

import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.material3.Button
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect

sealed class PickedAttachment {
    data class Photo(val uri: Uri) : PickedAttachment()
    data class File(val uri: Uri) : PickedAttachment()
    data object Cancelled : PickedAttachment()
}

/** System Photo Picker / SAF. Reserved for + menu; upload waits for host attachment API. */
@Composable
fun AttachmentPickerButton(visible: Boolean, onPicked: (PickedAttachment) -> Unit) {
    val photo = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
        if (uri != null) onPicked(PickedAttachment.Photo(uri)) else onPicked(PickedAttachment.Cancelled)
    }
    val file = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) onPicked(PickedAttachment.File(uri)) else onPicked(PickedAttachment.Cancelled)
    }

    if (visible) {
        Button(onClick = {
            photo.launch(
                androidx.activity.result.PickVisualMediaRequest(
                    ActivityResultContracts.PickVisualMedia.ImageOnly
                )
            )
        }) { Text("系统照片选择器") }
        Button(onClick = { file.launch(arrayOf("*/*")) }) { Text("系统文件选择器") }
    }
}
