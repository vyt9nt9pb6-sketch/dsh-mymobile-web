import SwiftUI
import PhotosUI
import UniformTypeIdentifiers

enum AttachmentPickResult {
    case photo(Data, uti: String)
    case file(URL)
    case cancelled
}

/// System pickers for + menu. Uses PHPickerViewController because iPhoneOS16.5
/// SDK PhotosUI does not re-export SwiftUI PhotosPicker.
struct AttachmentPickerHost: View {
    var onPick: (AttachmentPickResult) -> Void
    @State private var showFiles = false
    @State private var showPhotos = false

    var body: some View {
        NavigationStack {
            List {
                Button("照片（系统 PHPicker）") { showPhotos = true }
                Button("文件（系统文件选择器）") { showFiles = true }
                Button("取消", role: .cancel) { onPick(.cancelled) }
            }
            .navigationTitle("添加")
            .fileImporter(isPresented: $showFiles, allowedContentTypes: [.item], allowsMultipleSelection: false) { result in
                switch result {
                case .success(let urls):
                    if let url = urls.first { onPick(.file(url)) }
                    else { onPick(.cancelled) }
                case .failure:
                    onPick(.cancelled)
                }
            }
            .sheet(isPresented: $showPhotos) {
                PhotoPickerRepresentable { data in
                    showPhotos = false
                    if let data {
                        onPick(.photo(data, uti: "public.image"))
                    } else {
                        onPick(.cancelled)
                    }
                }
            }
        }
    }
}

private struct PhotoPickerRepresentable: UIViewControllerRepresentable {
    var onComplete: (Data?) -> Void

    func makeUIViewController(context: Context) -> PHPickerViewController {
        var config = PHPickerConfiguration()
        config.filter = .images
        config.selectionLimit = 1
        let picker = PHPickerViewController(configuration: config)
        picker.delegate = context.coordinator
        return picker
    }

    func updateUIViewController(_ uiViewController: PHPickerViewController, context: Context) {}

    func makeCoordinator() -> Coordinator {
        Coordinator(onComplete: onComplete)
    }

    final class Coordinator: NSObject, PHPickerViewControllerDelegate {
        let onComplete: (Data?) -> Void
        init(onComplete: @escaping (Data?) -> Void) {
            self.onComplete = onComplete
        }
        func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
            guard let provider = results.first?.itemProvider else {
                onComplete(nil)
                return
            }
            provider.loadDataRepresentation(forTypeIdentifier: UTType.image.identifier) { data, _ in
                DispatchQueue.main.async {
                    self.onComplete(data)
                }
            }
        }
    }
}
