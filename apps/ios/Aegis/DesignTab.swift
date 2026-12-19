import AegisKit
import SwiftUI

/// The Mac's designs: boards to look at, and comments to read and add. The Mac draws each board;
/// the phone shows the picture.
struct DesignTab: View {
    @Environment(AppModel.self) private var model
    @State private var problem: String?

    var body: some View {
        @Bindable var model = model
        NavigationStack(path: $model.designPath) {
            content
                .navigationTitle("Design")
                .toolbarTitleDisplayMode(.inlineLarge)
                .navigationDestination(for: AppModel.DesignRoute.self) { route in
                    switch route {
                    case .design(let id): DesignView(documentId: id)
                    case .board(let design, let board): BoardView(documentId: design, startBoard: board)
                    }
                }
        }
        .task(id: model.client.connection == .connected) { await load() }
    }

    @ViewBuilder private var content: some View {
        if let designs = model.designList {
            ScrollView {
                LazyVStack(spacing: 18) {
                    ForEach(designs) { design in
                        NavigationLink(value: AppModel.DesignRoute.design(design.id)) { DesignCard(design: design) }
                            .buttonStyle(.plain)
                    }
                }
                .padding(.horizontal, 16).padding(.vertical, 8)
            }
            .edgeScrollBar()
            .refreshable { await load() }
            .overlay { if designs.isEmpty { ContentUnavailableView("No designs yet", systemImage: "paintpalette") } }
        } else if let problem {
            ContentUnavailableView(problem, systemImage: "paintpalette")
        } else {
            ProgressView()
        }
    }

    private func load() async {
        guard model.client.connection == .connected else {
            if model.designList == nil { problem = "Connect to \(model.macName) to see its designs." }
            return
        }
        do {
            model.designList = try await model.client.designs()
            problem = nil
        } catch AegisError.rejected("INVALID_REQUEST") {
            problem = "Update Aegis on your Mac to see its designs here."
        } catch {
            if model.designList == nil { problem = "Couldn’t load the designs from \(model.macName)." }
        }
    }
}

private struct DesignCard: View {
    let design: RemoteDesignSummary

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            ZStack(alignment: .topTrailing) {
                BoardPicture(documentId: design.id, boardId: design.coverBoardId, revision: 0)
                    .frame(height: 150).frame(maxWidth: .infinity)
                    .background(Color.fill2)
                    .clipShape(.rect(cornerRadius: 14))
                if design.openComments > 0 { CommentBadge(count: design.openComments).padding(8) }
            }
            HStack(alignment: .firstTextBaseline) {
                Text(design.title).font(.app(16, weight: .semibold)).lineLimit(1)
                Spacer(minLength: 8)
                Text(meta).font(.app(12.5)).foregroundStyle(Color.text3).lineLimit(1)
            }
            .padding(.horizontal, 2)
        }
        .contentShape(.rect)
    }

    private var meta: String {
        var parts = ["\(design.boardCount) board\(design.boardCount == 1 ? "" : "s")",
                     Date(timeIntervalSince1970: design.updatedAt / 1000).formatted(.relative(presentation: .named))]
        if let project = design.project { parts.insert(project, at: 0) }
        return parts.joined(separator: " · ")
    }
}

/// A design's boards, page by page.
private struct DesignView: View {
    @Environment(AppModel.self) private var model
    let documentId: String
    @State private var pageId: String?
    @State private var problem: String?

    var body: some View {
        let design = model.openDesigns[documentId]
        ScrollView {
            if let design {
                VStack(alignment: .leading, spacing: 12) {
                    if design.pages.count > 1 {
                        ScrollView(.horizontal, showsIndicators: false) {
                            HStack(spacing: 6) {
                                ForEach(design.pages) { page in
                                    let on = (pageId ?? design.pages.first?.id) == page.id
                                    Button(page.name) { pageId = page.id }
                                        .font(.app(13.5, weight: .medium))
                                        .padding(.horizontal, 12).frame(height: 32)
                                        .foregroundStyle(on ? Color.page : Color.text2)
                                        .background(on ? Color.text1 : Color.fill2, in: .capsule)
                                }
                            }
                        }
                    }
                    LazyVGrid(columns: [GridItem(.flexible(), spacing: 12), GridItem(.flexible(), spacing: 12)], spacing: 14) {
                        ForEach(boards(of: design)) { board in
                            NavigationLink(value: AppModel.DesignRoute.board(design: design.id, board: board.id)) {
                                BoardTile(design: design, board: board)
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
                .padding(.horizontal, 16).padding(.bottom, 24)
            } else if let problem {
                ContentUnavailableView(problem, systemImage: "paintpalette").padding(.top, 80)
            } else {
                ProgressView().padding(.top, 120)
            }
        }
        .edgeScrollBar()
        .navigationTitle(design?.title ?? "")
        .navigationBarTitleDisplayMode(.inline)
        .refreshable { await load() }
        .task(id: documentId) { await load() }
    }

    private func boards(of design: RemoteDesign) -> [RemoteDesign.Board] {
        let page = pageId ?? design.pages.first?.id
        return design.boards.filter { page == nil || $0.pageId == page }
    }

    private func load() async {
        do {
            model.openDesigns[documentId] = try await model.client.design(documentId)
            problem = nil
        } catch is CancellationError {
        } catch {
            if model.openDesigns[documentId] == nil { problem = "Couldn’t open this design from \(model.macName)." }
        }
    }
}

private struct BoardTile: View {
    let design: RemoteDesign
    let board: RemoteDesign.Board

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            ZStack(alignment: .topTrailing) {
                BoardPicture(documentId: design.id, boardId: board.id, revision: board.contentRevision)
                    .frame(height: 130).frame(maxWidth: .infinity)
                    .background(Color.fill2)
                    .clipShape(.rect(cornerRadius: 12))
                let open = design.comments.filter { $0.boardId == board.id && $0.status != "resolved" }.count
                if open > 0 { CommentBadge(count: open).padding(6) }
            }
            Text(board.name).font(.app(12.5)).foregroundStyle(Color.text2).lineLimit(2)
        }
        .contentShape(.rect)
    }
}

/// A board's thumbnail, drawn by the Mac once per change.
private struct BoardPicture: View {
    @Environment(AppModel.self) private var model
    let documentId: String
    let boardId: String?
    let revision: Int
    @State private var picture: UIImage?

    var body: some View {
        ZStack {
            if let picture {
                Image(uiImage: picture).resizable().scaledToFit().padding(8)
            } else if boardId != nil {
                ProgressView().controlSize(.small)
            }
        }
        .task(id: "\(documentId):\(boardId ?? ""):\(revision)") {
            guard let boardId else { return }
            let key = "\(documentId):\(boardId):\(revision):thumb"
            if let known = model.boardPictures[key] { picture = known; return }
            guard let data = try? await model.client.designImage(documentId: documentId, boardId: boardId, full: false),
                  let image = UIImage(data: data) else { return }
            model.boardPictures[key] = image
            picture = image
        }
    }
}

private struct CommentBadge: View {
    let count: Int
    var body: some View {
        Label("\(count)", systemImage: "bubble.left")
            .font(.app(12, weight: .medium)).foregroundStyle(Color.text2)
            .padding(.horizontal, 8).frame(height: 24)
            .background(Color.page, in: .capsule)
            .overlay(Capsule().strokeBorder(Color.hair, lineWidth: 0.5))
    }
}

/// One board, as large as the screen is wide; Quick Look zooms. Left and right go through the
/// page's boards; its comments open from the toolbar.
private struct BoardView: View {
    @Environment(AppModel.self) private var model
    let documentId: String
    let startBoard: String
    @State private var boardId: String?
    @State private var picture: UIImage?
    @State private var file: URL?
    @State private var failed = false
    @State private var showComments = false

    var body: some View {
        let design = model.openDesigns[documentId]
        let board = design?.boards.first { $0.id == (boardId ?? startBoard) }
        let siblings = design.map { d in d.boards.filter { $0.pageId == board?.pageId } } ?? []
        let index = siblings.firstIndex { $0.id == board?.id } ?? 0
        let open = design?.comments.filter { $0.boardId == board?.id && $0.status != "resolved" }.count ?? 0
        VStack(spacing: 0) {
            ScrollView {
                ZStack {
                    if let picture {
                        Button { model.quickLookURL = file } label: {
                            Image(uiImage: picture).resizable().scaledToFit()
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel(board?.name ?? "Board")
                        .accessibilityHint("Opens it to zoom")
                    } else if failed {
                        ContentUnavailableView("Couldn’t draw this board", systemImage: "paintpalette").padding(.top, 80)
                    } else {
                        ProgressView().padding(.top, 140)
                    }
                }
                .frame(maxWidth: .infinity)
                .padding(12)
            }
            .edgeScrollBar()
            .background(Color.fill2)
            if siblings.count > 1 {
                HStack {
                    Button { step(-1, siblings, index) } label: { Image(systemName: "chevron.left").frame(width: 44, height: 44) }
                        .disabled(index == 0).accessibilityLabel("Previous board")
                    Text("\(index + 1) of \(siblings.count)").font(.app(13.5)).foregroundStyle(Color.text2).monospacedDigit()
                    Button { step(1, siblings, index) } label: { Image(systemName: "chevron.right").frame(width: 44, height: 44) }
                        .disabled(index == siblings.count - 1).accessibilityLabel("Next board")
                }
                .font(.app(16, weight: .semibold)).foregroundStyle(Color.text1)
                .frame(maxWidth: .infinity)
                .padding(.vertical, 4)
            }
        }
        .navigationTitle(board?.name ?? "")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button { showComments = true } label: {
                    Image(systemName: open > 0 ? "bubble.left.fill" : "bubble.left")
                }
                .accessibilityLabel(open > 0 ? "Comments, \(open) open" : "Comments")
            }
        }
        .sheet(isPresented: $showComments) {
            if let board { CommentsSheet(documentId: documentId, board: board).presentationDetents([.medium, .large]) }
        }
        .task(id: "\(board?.id ?? startBoard):\(board?.contentRevision ?? 0)") { await draw(board) }
    }

    private func step(_ by: Int, _ boards: [RemoteDesign.Board], _ index: Int) {
        let next = index + by
        guard boards.indices.contains(next) else { return }
        boardId = boards[next].id
    }

    private func draw(_ board: RemoteDesign.Board?) async {
        guard let board else { return }
        picture = nil
        failed = false
        let key = "\(documentId):\(board.id):\(board.contentRevision):full"
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("board-\(board.id)-\(board.contentRevision).png")
        if let known = model.boardPictures[key] {
            picture = known
            file = url
            return
        }
        do {
            let data = try await model.client.designImage(documentId: documentId, boardId: board.id, full: true)
            guard let image = UIImage(data: data) else { throw URLError(.cannotDecodeContentData) }
            try? data.write(to: url)
            model.boardPictures[key] = image
            picture = image
            file = url
        } catch is CancellationError {
        } catch {
            failed = true
        }
    }
}

/// A board's threads: who said what, and a reply or a new comment from the phone.
private struct CommentsSheet: View {
    @Environment(AppModel.self) private var model
    let documentId: String
    let board: RemoteDesign.Board
    @State private var replyTo: String?
    @State private var draft = ""
    @State private var sending = false
    @State private var problem: String?
    @FocusState private var typing: Bool

    var body: some View {
        let threads = (model.openDesigns[documentId]?.comments ?? []).filter { $0.boardId == board.id }
        NavigationStack {
            List {
                if threads.isEmpty {
                    Text("No comments on this board yet.").foregroundStyle(Color.text2)
                }
                ForEach(threads) { thread in
                    Section {
                        ForEach(thread.messages) { message in
                            VStack(alignment: .leading, spacing: 3) {
                                HStack(spacing: 6) {
                                    Text(message.author).font(.app(13, weight: .semibold))
                                    Text(Date(timeIntervalSince1970: message.createdAt / 1000).formatted(.relative(presentation: .named)))
                                        .font(.app(12)).foregroundStyle(Color.text3)
                                }
                                Text(message.text).font(.app(15)).textSelection(.enabled)
                            }
                            .padding(.vertical, 2)
                        }
                        Button(replyTo == thread.id ? "Replying here" : "Reply") {
                            replyTo = replyTo == thread.id ? nil : thread.id
                            typing = true
                        }
                        .font(.app(14, weight: .medium))
                    } header: {
                        if thread.status != "open" { Text(thread.status == "resolved" ? "Resolved" : "Agent working") }
                    }
                }
            }
            .navigationTitle("Comments")
            .navigationBarTitleDisplayMode(.inline)
            .safeAreaInset(edge: .bottom) { composer }
        }
    }

    private var composer: some View {
        VStack(alignment: .leading, spacing: 4) {
            if let problem { Text(problem).font(.app(12.5)).foregroundStyle(Color.danger) }
            HStack(spacing: 8) {
                TextField(replyTo == nil ? "Comment on this board" : "Reply", text: $draft, axis: .vertical)
                    .lineLimit(1...4)
                    .focused($typing)
                    .padding(.horizontal, 14).padding(.vertical, 10)
                    .background(Color.fill2, in: .rect(cornerRadius: 20))
                Button { Task { await send() } } label: {
                    Image(systemName: "arrow.up").font(.app(15, weight: .semibold)).foregroundStyle(Color.page)
                        .frame(width: 36, height: 36).background(Color.text1, in: .circle)
                }
                .disabled(draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || sending)
                .accessibilityLabel("Send")
            }
        }
        .padding(.horizontal, 16).padding(.vertical, 8)
        .background(.bar)
    }

    private func send() async {
        let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return }
        sending = true
        defer { sending = false }
        do {
            let comment = try await model.client.designComment(documentId: documentId, boardId: board.id, commentId: replyTo, text: text)
            if var design = model.openDesigns[documentId] {
                design.comments.removeAll { $0.id == comment.id }
                design.comments.append(comment)
                model.openDesigns[documentId] = design
            }
            draft = ""
            replyTo = comment.id
            problem = nil
        } catch AegisError.rejected("INVALID_REQUEST") {
            problem = "Update Aegis on your Mac to comment from your phone."
        } catch {
            problem = "Couldn’t send it to \(model.macName)."
        }
    }
}
