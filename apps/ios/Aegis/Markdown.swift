import AegisKit
import SwiftUI

/// Chat Markdown without dependencies: Foundation parses GitHub-flavored
/// Markdown into an AttributedString; its block intents become SwiftUI views.
struct MarkdownView: View {
    let text: String
    var streaming = false
    /// The text's point size. Lines and blocks get room in proportion: about 1.6 times the
    /// size from one line to the next (at 15 pt with 3.5 pt between lines, answers read dense).
    var size: CGFloat = 16

    var body: some View {
        let blocks = MarkdownBlocks.parse(text)
        let metrics = BlockMetrics(size: size)
        VStack(alignment: .leading, spacing: metrics.blockGap) {
            ForEach(Array(blocks.enumerated()), id: \.offset) { index, block in
                BlockView(block: block, metrics: metrics, trailingDot: streaming && index == blocks.count - 1)
            }
            if blocks.isEmpty && streaming { StreamDot() }
        }
        .tint(Color.text1)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

struct StreamDot: View {
    @State private var on = false
    var body: some View {
        Circle().fill(Color.text1).frame(width: 8, height: 8)
            .opacity(on ? 1 : 0.3)
            .onAppear { withAnimation(.easeInOut(duration: 0.6).repeatForever()) { on = true } }
    }
}

indirect enum MarkdownBlock {
    case paragraph(AttributedString)
    case heading(Int, AttributedString)
    case code(String, language: String?)
    case list(ordered: Bool, items: [(marker: String, blocks: [MarkdownBlock])])
    case quote([MarkdownBlock])
    case table(header: [AttributedString], rows: [[AttributedString]])
    case rule
    /// A picture on a line of its own, or a `<video>` block: what `src` names, loaded by the view's `markdownMedia`.
    case media(src: String, alt: String, video: Bool)
}

enum MarkdownBlocks {
    // Read from view bodies on the main thread and filled ahead of time by `warm` off it.
    private static let lock = NSLock()
    private static var cache: [String: [MarkdownBlock]] = [:]
    /// Insertion order, so a full cache drops its oldest texts instead of everything on screen.
    private static var order: [String] = []
    private static let limit = 1000

    /// Parses the Markdown of `items` ahead of rendering, off the main thread, so their
    /// rows only look it up. Parsing a page of long answers in `body` stalled scrolling.
    static func warm(_ items: [SessionItem]) {
        for item in items {
            switch item {
            case .answer(_, let markdown, _, _), .plan(_, let markdown):
                _ = parse(markdown)
            case .work(_, let work):
                for case .note(_, let markdown, _) in work.groups { _ = parse(markdown) }
            default:
                break
            }
        }
    }

    static func parse(_ text: String) -> [MarkdownBlock] {
        lock.lock()
        let hit = cache[text]
        lock.unlock()
        if let hit { return hit }
        var blocks: [MarkdownBlock] = []
        for segment in mediaSegments(text) {
            switch segment {
            case .text(let markdown): blocks += parseText(markdown)
            case .media(let src, let alt, let video): blocks.append(.media(src: src, alt: alt, video: video))
            }
        }
        lock.lock()
        if cache[text] == nil {
            cache[text] = blocks
            order.append(text)
            if order.count > limit {
                let old = order.prefix(limit / 4)
                for key in old { cache[key] = nil }
                order.removeFirst(old.count)
            }
        }
        lock.unlock()
        return blocks
    }

    private enum Segment { case text(String), media(String, String, Bool) }

    /// The text split around pictures on lines of their own and `<video>` blocks, as the
    /// desktop's Pages editor writes them; none are looked for inside fenced code.
    private static func mediaSegments(_ text: String) -> [Segment] {
        guard text.contains("![") || text.contains("<video") else { return [.text(text)] }
        var segments: [Segment] = []
        var pending: [Substring] = []
        var fenced = false
        var video: [Substring]?
        func flush() {
            if !pending.isEmpty { segments.append(.text(pending.joined(separator: "\n"))) }
            pending = []
        }
        for line in text.split(separator: "\n", omittingEmptySubsequences: false) {
            let trimmed = line.trimmingCharacters(in: .whitespaces)
            if var open = video {
                open.append(line)
                if trimmed.contains("</video") {
                    if let src = videoSource(open.joined(separator: " ")) { segments.append(.media(src, "", true)) }
                    video = nil
                } else {
                    video = open
                }
                continue
            }
            if trimmed.hasPrefix("```") || trimmed.hasPrefix("~~~") { fenced.toggle() }
            if !fenced, trimmed.hasPrefix("<video") {
                flush()
                if trimmed.contains("</video") || trimmed.hasSuffix("/>") {
                    if let src = videoSource(trimmed) { segments.append(.media(src, "", true)) }
                } else {
                    video = [line]
                }
                continue
            }
            if !fenced, let (alt, src) = imageLine(trimmed) {
                flush()
                let ext = (src.split(separator: "?").first.map(String.init) ?? src).lowercased()
                let isVideo = [".mp4", ".mov", ".m4v", ".webm"].contains { ext.hasSuffix($0) }
                segments.append(.media(src, alt, isVideo))
                continue
            }
            pending.append(line)
        }
        if let open = video { pending += open }
        flush()
        return segments
    }

    /// `![alt](src)` or `![alt](<src with spaces>)`, alone on its line.
    private static func imageLine(_ line: String) -> (String, String)? {
        guard line.hasPrefix("!["), line.hasSuffix(")"),
              let match = line.firstMatch(of: /^!\[([^\]]*)\]\(\s*(<[^>]+>|[^)\s]+)(?:\s+"[^"]*")?\s*\)$/) else { return nil }
        var src = String(match.2)
        if src.hasPrefix("<") { src = String(src.dropFirst().dropLast()) }
        return (String(match.1), src)
    }

    /// The `src` of a `<video>` element or of its first `<source>`.
    private static func videoSource(_ html: String) -> String? {
        guard let match = html.firstMatch(of: /\ssrc\s*=\s*["']([^"']+)["']/) else { return nil }
        return String(match.1)
    }

    private static func parseText(_ text: String) -> [MarkdownBlock] {
        let options = AttributedString.MarkdownParsingOptions(
            allowsExtendedAttributes: false,
            interpretedSyntax: .full,
            failurePolicy: .returnPartiallyParsedIfPossible
        )
        guard let attributed = try? AttributedString(markdown: text, options: options) else {
            return [.paragraph(AttributedString(text))]
        }
        // Each run carries its block path (innermost first); keep runs with the full path.
        var runs: [(path: [PresentationIntent.IntentType], text: AttributedString)] = []
        for run in attributed.runs {
            let path = run.presentationIntent?.components ?? []
            let piece = AttributedString(attributed[run.range])
            if let last = runs.last, last.path == path {
                runs[runs.count - 1].text += piece
            } else {
                runs.append((path, piece))
            }
        }
        return build(runs.map { ($0.path.reversed(), $0.text) })
    }

    /// Builds blocks from runs whose paths are outermost-first.
    private static func build(_ runs: [(path: [PresentationIntent.IntentType], text: AttributedString)]) -> [MarkdownBlock] {
        var blocks: [MarkdownBlock] = []
        var i = 0
        while i < runs.count {
            guard let head = runs[i].path.first else {
                blocks.append(.paragraph(trimmed(runs[i].text)))
                i += 1
                continue
            }
            // All following runs inside the same outermost block.
            var j = i
            while j < runs.count, runs[j].path.first == head { j += 1 }
            let group = Array(runs[i..<j])
            let inner = group.map { (Array($0.path.dropFirst()), $0.text) }
            switch head.kind {
            case .paragraph:
                blocks.append(.paragraph(trimmed(join(group.map(\.text)))))
            case .header(let level):
                blocks.append(.heading(level, trimmed(join(group.map(\.text)))))
            case .codeBlock(let language):
                var code = String(join(group.map(\.text)).characters)
                if code.hasSuffix("\n") { code.removeLast() }
                blocks.append(.code(code, language: language))
            case .thematicBreak:
                blocks.append(.rule)
            case .blockQuote:
                blocks.append(.quote(build(inner)))
            case .orderedList, .unorderedList:
                let ordered: Bool = { if case .orderedList = head.kind { return true }; return false }()
                var items: [(String, [MarkdownBlock])] = []
                var k = 0
                while k < inner.count {
                    guard let itemIntent = inner[k].0.first else { k += 1; continue }
                    var l = k
                    while l < inner.count, inner[l].0.first == itemIntent { l += 1 }
                    var marker = "•"
                    if case .listItem(let ordinal) = itemIntent.kind, ordered { marker = "\(ordinal)." }
                    items.append((marker, build(inner[k..<l].map { (Array($0.0.dropFirst()), $0.1) })))
                    k = l
                }
                blocks.append(.list(ordered: ordered, items: items))
            case .table:
                var header: [AttributedString] = []
                var rows: [[AttributedString]] = []
                var current: [AttributedString] = []
                var currentRow: PresentationIntent.IntentType?
                var isHeader = false
                for (path, text) in inner {
                    guard let rowIntent = path.first else { continue }
                    if rowIntent != currentRow {
                        if currentRow != nil { if isHeader { header = current } else { rows.append(current) } }
                        current = []
                        currentRow = rowIntent
                        if case .tableHeaderRow = rowIntent.kind { isHeader = true } else { isHeader = false }
                    }
                    // Cells are the next level; consecutive runs in one cell are joined.
                    if let cell = path.dropFirst().first, case .tableCell(let column) = cell.kind {
                        while current.count <= column { current.append(AttributedString()) }
                        current[column] += text
                    }
                }
                if currentRow != nil { if isHeader { header = current } else { rows.append(current) } }
                blocks.append(.table(header: header, rows: rows))
            default:
                blocks.append(contentsOf: build(inner))
            }
            i = j
        }
        return blocks
    }

    private static func join(_ parts: [AttributedString]) -> AttributedString {
        parts.reduce(into: AttributedString()) { $0 += $1 }
    }

    private static func trimmed(_ text: AttributedString) -> AttributedString {
        var text = text
        while let last = text.characters.last, last.isNewline { text.characters.removeLast() }
        return text
    }
}

/// The Aegis conversation a Markdown view is in, when it is: there a link to a task
/// (`aegis://sessions/<id>`) is drawn as the task, as on the desktop (MarkdownSessionLink).
struct TaskLinkChatKey: EnvironmentKey { static let defaultValue: String? = nil }
extension EnvironmentValues {
    var taskLinkChat: String? {
        get { self[TaskLinkChatKey.self] }
        set { self[TaskLinkChatKey.self] = newValue }
    }
}

private struct BlockMetrics {
    let size: CGFloat
    var font: Font { .app(size) }
    var lineGap: CGFloat { (size * 0.4).rounded() }
    var blockGap: CGFloat { (size * 0.9).rounded() }
    var itemGap: CGFloat { (size * 0.5).rounded() }
}

private struct BlockView: View {
    let block: MarkdownBlock
    let metrics: BlockMetrics
    private var font: Font { metrics.font }
    var trailingDot = false
    @Environment(\.accent) private var accent
    @Environment(\.openURL) private var openURL
    @Environment(AppModel.self) private var model
    @Environment(\.taskLinkChat) private var taskLinkChat

    var body: some View {
        switch block {
        case .paragraph(let text):
            HStack(alignment: .lastTextBaseline, spacing: 6) {
                rich(text).font(font).lineSpacing(metrics.lineGap).textSelection(.enabled)
                if trailingDot { StreamDot() }
            }
        case .heading(let level, let text):
            rich(text)
                .font(.app(metrics.size + [5, 3, 2, 0, 0, 0][min(max(level - 1, 0), 5)], weight: .semibold))
                .lineSpacing(metrics.lineGap / 2)
                .padding(.top, 6)
        case .code(let code, _):
            ScrollView(.horizontal, showsIndicators: false) {
                Text(code).font(.app(13, design: .monospaced)).lineSpacing(3).textSelection(.enabled)
                    .padding(.horizontal, 14).padding(.vertical, 12)
            }
            .background(Color.code, in: .rect(cornerRadius: 14))
            .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(Color.hair, lineWidth: 0.5))
        case .list(_, let items):
            VStack(alignment: .leading, spacing: metrics.itemGap) {
                ForEach(Array(items.enumerated()), id: \.offset) { _, item in
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Text(item.marker).font(font).foregroundStyle(Color.text2).frame(minWidth: 14, alignment: .trailing)
                        VStack(alignment: .leading, spacing: metrics.itemGap) {
                            ForEach(Array(item.blocks.enumerated()), id: \.offset) { _, inner in BlockView(block: inner, metrics: metrics) }
                        }
                    }
                }
            }
        case .quote(let blocks):
            HStack(spacing: 10) {
                Rectangle().fill(Color.hair).frame(width: 2)
                VStack(alignment: .leading, spacing: metrics.itemGap) {
                    ForEach(Array(blocks.enumerated()), id: \.offset) { _, inner in BlockView(block: inner, metrics: metrics) }
                }
                .foregroundStyle(Color.text2)
            }
        case .table(let header, let rows):
            ScrollView(.horizontal, showsIndicators: false) {
                Grid(alignment: .leading, horizontalSpacing: 0, verticalSpacing: 0) {
                    if !header.isEmpty {
                        GridRow { ForEach(Array(header.enumerated()), id: \.offset) { cell($0.element, bold: true) } }
                    }
                    ForEach(Array(rows.enumerated()), id: \.offset) { _, row in
                        GridRow { ForEach(Array(row.enumerated()), id: \.offset) { cell($0.element, bold: false) } }
                    }
                }
                .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(Color.hair, lineWidth: 0.5))
            }
        case .rule:
            Rectangle().fill(Color.hair).frame(height: 0.5).padding(.vertical, 6)
        case .media(let src, let alt, let video):
            MarkdownMediaView(src: src, alt: alt, video: video)
        }
    }

    private func cell(_ text: AttributedString, bold: Bool) -> some View {
        rich(text)
            .font(.app(14, weight: bold ? .semibold : .regular))
            .padding(.horizontal, 10).padding(.vertical, 6)
            .frame(maxWidth: 260, alignment: .leading)
            .overlay(Rectangle().strokeBorder(Color.hair, lineWidth: 0.25))
    }

    /// The text, with each link to a task in the Aegis conversation drawn as the task: its
    /// state, its live title (the link's words when it has none) and its number. The task is
    /// read from the list as the view draws, so a rename or a new state shows at once.
    private func rich(_ text: AttributedString) -> Text {
        let text = styled(text)
        guard taskLinkChat != nil else { return Text(text) }
        var parts: [Text] = []
        var linked = false
        for (link, range) in text.runs[\.link] {
            let piece = AttributedString(text[range])
            if let link, link.scheme == "aegis", link.host == "sessions",
               let id = link.pathComponents.dropFirst().first, let session = model.session(id) {
                linked = true
                parts.append(taskText(session, words: String(piece.characters), link: link))
            } else {
                parts.append(Text(piece))
            }
        }
        guard linked else { return Text(text) }
        return parts.dropFirst().reduce(parts.first ?? Text("")) { Text("\($0)\($1)") }
    }

    /// A task named in the Aegis conversation, as one run of text: its state's mark, its title
    /// in the link color (tapping it opens the task) and its number, muted.
    private func taskText(_ session: RemoteSession, words: String, link: URL) -> Text {
        let state = model.taskState(of: session)
        let (symbol, tint): (String, Color) = switch state {
        case .needsInput?: ("exclamationmark.circle.fill", Color.warn)
        case .running?: ("circle.dotted", Color.text2)
        case .review?: ("circle.lefthalf.filled", Color.success)
        case .completed?: ("checkmark.circle", Color.text3)
        case nil: ("circle", Color.text3)
        }
        let live = session.title.trimmingCharacters(in: .whitespaces)
        var title = AttributedString(live.isEmpty ? words : live)
        title.link = link
        title.foregroundColor = accent.color
        title.font = .app(metrics.size, weight: .medium)
        let mark = Text(Image(systemName: symbol)).foregroundStyle(tint)
        guard let number = session.numberLabel else { return Text("\(mark) \(title)") }
        return Text("\(mark) \(title) \(Text(number).foregroundStyle(Color.text3))")
    }

    /// Inline code gets a chip background; links are underlined.
    private func styled(_ text: AttributedString) -> AttributedString {
        var text = text
        for run in text.runs {
            if let intent = run.inlinePresentationIntent, intent.contains(.code) {
                text[run.range].font = .app(metrics.size - 1, design: .monospaced)
                text[run.range].backgroundColor = Color.fill2
            }
            if run.link != nil {
                text[run.range].underlineStyle = .single
            }
        }
        return text
    }
}

/// How a Markdown view gets the pictures and videos its text names: their pictures, and opening
/// one to look at or play. Without it they show as a line naming them.
struct MarkdownMedia {
    let picture: @MainActor (String) async -> UIImage?
    let open: @MainActor (String, Bool) -> Void
}

struct MarkdownMediaKey: EnvironmentKey { static let defaultValue: MarkdownMedia? = nil }
extension EnvironmentValues {
    var markdownMedia: MarkdownMedia? {
        get { self[MarkdownMediaKey.self] }
        set { self[MarkdownMediaKey.self] = newValue }
    }
}

/// A picture as wide as the text (a video's with a play button); tapping opens it.
private struct MarkdownMediaView: View {
    @Environment(\.markdownMedia) private var media
    let src: String
    let alt: String
    let video: Bool
    @State private var picture: UIImage?
    @State private var looked = false

    var body: some View {
        if let media {
            Button { media.open(src, video) } label: {
                ZStack {
                    if let picture {
                        Image(uiImage: picture).resizable().scaledToFit()
                    } else {
                        Color.fill2.frame(height: 180)
                            .overlay {
                                if looked { Image(systemName: video ? "film" : "photo").font(.app(24)).foregroundStyle(Color.text3) }
                                else { ProgressView() }
                            }
                    }
                    if video {
                        Image(systemName: "play.fill").font(.app(18)).foregroundStyle(.white)
                            .frame(width: 48, height: 48).background(.black.opacity(0.45), in: .circle)
                    }
                }
                .frame(maxWidth: .infinity, maxHeight: 420)
                .clipShape(.rect(cornerRadius: 12))
                .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Color.hair, lineWidth: 0.5))
                .contentShape(.rect(cornerRadius: 12))
            }
            .buttonStyle(.plain)
            .accessibilityLabel(alt.isEmpty ? (video ? "Video" : "Picture") : alt)
            .accessibilityHint(video ? "Plays the video" : "Opens the picture")
            .task(id: src) {
                picture = await media.picture(src)
                looked = true
            }
        } else {
            Label(alt.isEmpty ? (video ? "Video" : "Picture") : alt, systemImage: video ? "film" : "photo")
                .font(.app(14)).foregroundStyle(Color.text2)
        }
    }
}
