import AegisKit
import QuickLook
import SwiftUI

/// The files attached to a message the person sent, or a step's pictures: pictures and videos as their pictures,
/// other files as a row with their name and size. Tapping one fetches it from the Mac and
/// opens it in Quick Look (zoom, play, share).
struct MessageAttachments: View {
    let attachments: [Attachment]
    let sessionId: String
    /// The person's messages sit at the trailing edge; a step's pictures at the leading one.
    var alignment: HorizontalAlignment = .trailing

    var body: some View {
        let visual = attachments.filter(\.visual)
        let files = attachments.filter { !$0.visual }
        VStack(alignment: alignment, spacing: 6) {
            if visual.count == 1, let only = visual.first {
                // On its own, the whole picture in its own shape, as in a chat.
                AttachmentTile(attachment: only, sessionId: sessionId, size: CGSize(width: 220, height: 160), whole: CGSize(width: 260, height: 340))
            } else if !visual.isEmpty {
                // Rows of three, the last row against the same edge as the rest.
                let rows = stride(from: 0, to: visual.count, by: 3).map { Array(visual[$0 ..< min($0 + 3, visual.count)]) }
                ForEach(Array(rows.enumerated()), id: \.offset) { _, row in
                    HStack(spacing: 6) {
                        ForEach(row) { AttachmentTile(attachment: $0, sessionId: sessionId, size: CGSize(width: 96, height: 96)) }
                    }
                }
            }
            ForEach(files) { AttachmentRow(attachment: $0, sessionId: sessionId) }
        }
    }
}

/// A picture or a video, as the Mac draws it.
private struct AttachmentTile: View {
    @Environment(AppModel.self) private var model
    let attachment: Attachment
    let sessionId: String
    let size: CGSize
    /// When set, the largest a picture is drawn in its own shape; until it comes, `size`.
    var whole: CGSize?
    @State private var picture: UIImage?
    @State private var looked = false

    /// The frame: the picture's own shape within `whole` (never thinner than a sliver), or the tile's.
    private func frame(for shown: UIImage?) -> CGSize {
        guard let whole, let shown, shown.size.width > 0, shown.size.height > 0 else { return size }
        let scale = min(whole.width / shown.size.width, whole.height / shown.size.height)
        return CGSize(width: max(96, (shown.size.width * scale).rounded()), height: max(72, (shown.size.height * scale).rounded()))
    }

    var body: some View {
        let shown = picture ?? model.cachedPicture(of: attachment)
        let frame = frame(for: shown)
        Button { model.open(attachment, in: sessionId) } label: {
            ZStack {
                Color.fill2
                if let picture = shown {
                    Image(uiImage: picture).resizable().scaledToFill()
                } else if looked {
                    Image(systemName: attachment.video ? "film" : "photo").font(.app(22)).foregroundStyle(Color.text3)
                }
                if attachment.video {
                    Image(systemName: "play.fill").font(.app(16))
                        .foregroundStyle(.white).frame(width: 40, height: 40)
                        .background(.black.opacity(0.45), in: .circle)
                }
                if let fraction = model.attachmentProgress[attachment.id] {
                    Color.black.opacity(0.35)
                    ProgressRing(fraction: fraction).frame(width: 34, height: 34)
                }
            }
            .frame(width: frame.width, height: frame.height)
            .clipShape(.rect(cornerRadius: 16))
            .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(Color.hair, lineWidth: 0.5))
            .contentShape(.rect(cornerRadius: 16))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(attachment.name)
        .accessibilityHint(attachment.video ? "Plays the video" : "Opens the picture")
        .task(id: attachment.id) {
            guard picture == nil else { return }
            picture = await model.picture(of: attachment, in: sessionId)
            looked = true
        }
    }
}

/// Any other file: what kind it is, its name and its size.
private struct AttachmentRow: View {
    @Environment(AppModel.self) private var model
    let attachment: Attachment
    let sessionId: String

    var body: some View {
        Button { model.open(attachment, in: sessionId) } label: {
            HStack(spacing: 10) {
                ZStack {
                    RoundedRectangle(cornerRadius: 9).fill(Color.fill2)
                    if let fraction = model.attachmentProgress[attachment.id] {
                        ProgressRing(fraction: fraction).frame(width: 20, height: 20)
                    } else {
                        Image(systemName: symbol).font(.app(16)).foregroundStyle(Color.text2)
                    }
                }
                .frame(width: 36, height: 36)
                VStack(alignment: .leading, spacing: 2) {
                    Text(attachment.name).font(.app(14, weight: .medium)).foregroundStyle(Color.text1).lineLimit(1).truncationMode(.middle)
                    if let detail { Text(detail).font(.app(12)).foregroundStyle(Color.text3) }
                }
            }
            .padding(.leading, 8).padding(.trailing, 14).padding(.vertical, 8)
            .frame(maxWidth: 260, alignment: .leading)
            .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(Color.hair, lineWidth: 0.5))
            .contentShape(.rect(cornerRadius: 16))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(attachment.name)
        .accessibilityHint("Opens the file")
    }

    private var symbol: String {
        let mime = attachment.mimeType ?? ""
        if mime == "application/pdf" { return "doc.richtext" }
        if mime.hasPrefix("audio/") { return "waveform" }
        if mime.hasPrefix("text/") || mime == "application/json" { return "doc.text" }
        return "doc"
    }

    private var detail: String? {
        let kind = (attachment.name as NSString).pathExtension.uppercased()
        let size = attachment.size.map { ByteCountFormatter.string(fromByteCount: Int64($0), countStyle: .file) }
        let parts = [kind.isEmpty ? nil : kind, size].compactMap { $0 }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }
}

/// How much of a file has arrived.
private struct ProgressRing: View {
    let fraction: Double

    var body: some View {
        ZStack {
            Circle().stroke(Color.white.opacity(0.35), lineWidth: 3)
            Circle().trim(from: 0, to: max(0.04, fraction))
                .stroke(Color.white, style: StrokeStyle(lineWidth: 3, lineCap: .round))
                .rotationEffect(.degrees(-90))
                .animation(.linear(duration: 0.15), value: fraction)
        }
        .shadow(color: .black.opacity(0.25), radius: 2)
    }
}
