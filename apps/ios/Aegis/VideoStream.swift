import AVKit
import AegisKit
import UniformTypeIdentifiers

/// Plays a video attached to a message while it comes from the Mac: the player asks for the
/// byte ranges it needs (the start, the index at the end of the file, wherever the person
/// scrubs to), and each is fetched in chunks, a few at a time. Nothing waits for the whole file.
final class AttachmentStream: NSObject, AVAssetResourceLoaderDelegate {
    static let scheme = "aegis-attachment"

    private let mimeType: String
    private let fetch: (Int) async throws -> (data: Data, size: Int, done: Bool)
    private var size: Int?
    /// How much the Mac sends at once; every chunk but the last is this long.
    private var step = 1
    /// Recent chunks by offset: the player asks for the same ranges more than once.
    private var chunks: [Int: Data] = [:]
    private var order: [Int] = []
    private var loads: [ObjectIdentifier: Task<Void, Never>] = [:]

    init(mimeType: String, fetch: @escaping (Int) async throws -> (data: Data, size: Int, done: Bool)) {
        self.mimeType = mimeType
        self.fetch = fetch
    }

    func resourceLoader(_ resourceLoader: AVAssetResourceLoader,
                        shouldWaitForLoadingOfRequestedResource loadingRequest: AVAssetResourceLoadingRequest) -> Bool {
        let key = ObjectIdentifier(loadingRequest)
        loads[key] = Task { @MainActor [weak self] in
            await self?.serve(loadingRequest)
            self?.loads[key] = nil
        }
        return true
    }

    func resourceLoader(_ resourceLoader: AVAssetResourceLoader, didCancel loadingRequest: AVAssetResourceLoadingRequest) {
        loads.removeValue(forKey: ObjectIdentifier(loadingRequest))?.cancel()
    }

    @MainActor private func serve(_ request: AVAssetResourceLoadingRequest) async {
        do {
            if size == nil {
                let first = try await fetch(0)
                size = first.size
                step = max(1, first.data.count)
                keep(first.data, at: 0)
            }
            guard let size else { return }
            if let info = request.contentInformationRequest {
                info.contentType = UTType(mimeType: mimeType)?.identifier ?? UTType.mpeg4Movie.identifier
                info.contentLength = Int64(size)
                info.isByteRangeAccessSupported = true
            }
            if let data = request.dataRequest {
                let end = data.requestsAllDataToEndOfResource ? size : min(size, Int(data.requestedOffset) + data.requestedLength)
                var offset = Int(data.currentOffset)
                var next = offset
                var pending: [Task<Data, Error>] = []
                defer { pending.forEach { $0.cancel() } }
                while offset < end {
                    try Task.checkCancellation()
                    while pending.count < RemoteClient.attachmentWindow, next < end {
                        let at = next
                        pending.append(Task { @MainActor in try await self.chunk(at: at) })
                        next += step
                    }
                    let chunk = try await pending.removeFirst().value
                    guard !chunk.isEmpty else { throw URLError(.cannotDecodeContentData) }
                    let slice = chunk.prefix(end - offset)
                    data.respond(with: slice)
                    offset += slice.count
                }
            }
            request.finishLoading()
        } catch is CancellationError {
        } catch {
            request.finishLoading(with: error)
        }
    }

    @MainActor private func chunk(at offset: Int) async throws -> Data {
        if let known = chunks[offset] { return known }
        let data = try await fetch(offset).data
        keep(data, at: offset)
        return data
    }

    private func keep(_ data: Data, at offset: Int) {
        if chunks[offset] == nil { order.append(offset) }
        chunks[offset] = data
        // About 6 MB of what was played lately.
        while order.count > 64 { chunks[order.removeFirst()] = nil }
    }
}

/// The system player, over whatever the app shows.
@MainActor
enum VideoPlayback {
    /// The stream the playing video reads from; the asset only holds its loader's delegate weakly.
    private static var stream: AttachmentStream?

    /// Formats the phone plays; others (WebM) download and open in Quick Look.
    static func streams(_ attachment: Attachment) -> Bool {
        ["video/mp4", "video/quicktime", "video/x-m4v"].contains(attachment.mimeType ?? "")
    }

    static func play(file: URL) {
        stream = nil
        present(AVPlayerItem(url: file))
    }

    static func play(_ attachment: Attachment, fetch: @escaping (Int) async throws -> (data: Data, size: Int, done: Bool)) {
        play(name: attachment.name, mimeType: attachment.mimeType ?? "video/mp4", fetch: fetch)
    }

    static func play(name: String, mimeType: String, fetch: @escaping (Int) async throws -> (data: Data, size: Int, done: Bool)) {
        let source = AttachmentStream(mimeType: mimeType, fetch: fetch)
        let ext = (name as NSString).pathExtension
        var url = URLComponents()
        url.scheme = AttachmentStream.scheme
        url.host = "attachment"
        url.path = "/" + UUID().uuidString + (ext.isEmpty ? "" : "." + ext)
        let asset = AVURLAsset(url: url.url!)
        asset.resourceLoader.setDelegate(source, queue: .main)
        stream = source
        present(AVPlayerItem(asset: asset))
    }

    private static func present(_ item: AVPlayerItem) {
        try? AVAudioSession.sharedInstance().setCategory(.playback)
        let controller = AVPlayerViewController()
        controller.player = AVPlayer(playerItem: item)
        guard let top = topController() else { return }
        top.present(controller, animated: true) { controller.player?.play() }
    }

    private static func topController() -> UIViewController? {
        let window = UIApplication.shared.connectedScenes
            .compactMap { $0 as? UIWindowScene }
            .flatMap(\.windows)
            .first(where: \.isKeyWindow)
        var top = window?.rootViewController
        while let presented = top?.presentedViewController { top = presented }
        return top
    }
}
