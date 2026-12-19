import AegisKit
import SwiftUI

/// The Mac's Pages, to read: pinned first, then the ones changed last. A page opens with the
/// answers' typography, and lists the pages under it.
struct PagesTab: View {
    @Environment(AppModel.self) private var model
    @State private var problem: String?
    @State private var query = ""

    var body: some View {
        @Bindable var model = model
        NavigationStack(path: $model.pagesPath) {
            content
                .navigationTitle("Pages")
                .toolbarTitleDisplayMode(.inlineLarge)
                .navigationDestination(for: String.self) { id in PageView(pageId: id) }
        }
        .task(id: model.client.connection == .connected) { await load() }
    }

    @ViewBuilder private var content: some View {
        if let pages = model.pageList {
            let shown = query.isEmpty ? pages : pages.filter {
                $0.title.localizedCaseInsensitiveContains(query) || $0.opening.localizedCaseInsensitiveContains(query)
            }
            List {
                let pinned = shown.filter(\.pinned)
                if !pinned.isEmpty {
                    Section("Pinned") { ForEach(pinned) { PageRow(page: $0) } }
                }
                Section(pinned.isEmpty ? "" : "Pages") { ForEach(shown.filter { !$0.pinned }) { PageRow(page: $0) } }
            }
            .searchable(text: $query, prompt: "Search pages")
            .refreshable { await load() }
            .overlay {
                if pages.isEmpty { ContentUnavailableView("No pages yet", systemImage: "doc.text") }
                else if shown.isEmpty { ContentUnavailableView.search(text: query) }
            }
        } else if let problem {
            ContentUnavailableView(problem, systemImage: "doc.text")
        } else {
            ProgressView()
        }
    }

    private func load() async {
        guard model.client.connection == .connected else {
            if model.pageList == nil { problem = "Connect to \(model.macName) to see its pages." }
            return
        }
        do {
            model.pageList = try await model.client.pages()
            problem = nil
        } catch AegisError.rejected("INVALID_REQUEST") {
            problem = "Update Aegis on your Mac to read its pages here."
        } catch {
            if model.pageList == nil { problem = "Couldn’t load the pages from \(model.macName)." }
        }
    }
}

private struct PageRow: View {
    let page: RemotePageSummary

    var body: some View {
        NavigationLink(value: page.id) {
            VStack(alignment: .leading, spacing: 3) {
                HStack(alignment: .firstTextBaseline) {
                    Text(page.title.isEmpty ? "Untitled" : page.title).font(.app(16, weight: .medium)).lineLimit(1)
                    Spacer(minLength: 8)
                    Text(edited(page.updatedAt)).font(.app(12.5)).foregroundStyle(Color.text3)
                }
                let opening = plain(page.opening, dropping: page.title)
                if !opening.isEmpty {
                    Text(opening).font(.app(13.5)).foregroundStyle(Color.text2).lineLimit(2)
                }
            }
            .padding(.vertical, 2)
        }
    }
}

/// One page, read-only.
struct PageView: View {
    @Environment(AppModel.self) private var model
    let pageId: String
    @State private var page: RemotePage?
    @State private var problem: String?

    var body: some View {
        ScrollView {
            if let page {
                VStack(alignment: .leading, spacing: 14) {
                    Text(page.title.isEmpty ? "Untitled" : page.title).font(.app(26, weight: .bold))
                    Text(meta(page)).font(.app(13)).foregroundStyle(Color.text3)
                    MarkdownView(text: body(of: page)).textSelection(.enabled)
                    let children = (model.pageList ?? []).filter { $0.parentId == page.id }
                    if !children.isEmpty {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("In this page").font(.app(13.5, weight: .medium)).foregroundStyle(Color.text2).padding(.top, 10)
                            ForEach(children) { child in
                                NavigationLink(value: child.id) {
                                    Label(child.title.isEmpty ? "Untitled" : child.title, systemImage: "doc.text")
                                        .font(.app(16)).foregroundStyle(Color.text1).frame(maxWidth: .infinity, alignment: .leading)
                                        .padding(.vertical, 8)
                                }
                                .buttonStyle(.plain)
                            }
                        }
                    }
                }
                .padding(.horizontal, 20).padding(.top, 8).padding(.bottom, 40)
                .frame(maxWidth: Layout.readingWidth, alignment: .leading)
                .frame(maxWidth: .infinity)
            } else if let problem {
                ContentUnavailableView(problem, systemImage: "doc.text").padding(.top, 80)
            } else {
                ProgressView().padding(.top, 120)
            }
        }
        .edgeScrollBar()
        // Its pictures and videos come from the page's own media on the Mac.
        .environment(\.markdownMedia, MarkdownMedia(
            picture: { [model, pageId] src in await model.pagePicture(pageId: pageId, src: src) },
            open: { [model, pageId] src, video in model.openPageMedia(pageId: pageId, src: src, video: video) }
        ))
        .navigationBarTitleDisplayMode(.inline)
        .refreshable { await load() }
        .task(id: pageId) { await load() }
    }

    private func load() async {
        do {
            page = try await model.client.page(pageId)
            problem = nil
        } catch is CancellationError {
        } catch {
            if page == nil { problem = "Couldn’t open this page from \(model.macName)." }
        }
    }

    private func meta(_ page: RemotePage) -> String {
        var parts = ["Edited " + edited(page.updatedAt, long: true)]
        if let by = page.editedBy { parts[0] += " by " + providerLabel(by) }
        if page.reviewing { parts.append("Changes to review on your Mac") }
        return parts.joined(separator: " · ")
    }

    /// The text without a first heading that only repeats the title.
    private func body(of page: RemotePage) -> String {
        let lines = page.markdown.split(separator: "\n", maxSplits: 1, omittingEmptySubsequences: false)
        if let first = lines.first, first.hasPrefix("# "), first.dropFirst(2).trimmingCharacters(in: .whitespaces) == page.title {
            return lines.count > 1 ? String(lines[1]).trimmingCharacters(in: .newlines) : ""
        }
        return page.markdown
    }
}

/// "2h", or "2 hours ago" for the page itself.
private func edited(_ millis: Double, long: Bool = false) -> String {
    let date = Date(timeIntervalSince1970: millis / 1000)
    if long { return date.formatted(.relative(presentation: .named)) }
    let seconds = max(0, Date().timeIntervalSince(date))
    if seconds < 60 { return "now" }
    if seconds < 3600 { return "\(Int(seconds / 60))m" }
    if seconds < 86400 { return "\(Int(seconds / 3600))h" }
    if seconds < 7 * 86400 { return "\(Int(seconds / 86400))d" }
    return date.formatted(.dateTime.month(.abbreviated).day())
}

/// A page's opening as plain words: no Markdown marks, and without the title it starts with.
private func plain(_ markdown: String, dropping title: String) -> String {
    markdown.split(separator: "\n")
        // A table's rule row says nothing; its cells read as words.
        .filter { line in !line.allSatisfy { "|-: ".contains($0) } }
        .map { line in
            line.drop { "#>-*` ".contains($0) }
                .replacingOccurrences(of: "|", with: " ")
                .split(separator: " ", omittingEmptySubsequences: true).joined(separator: " ")
        }
        .filter { !$0.isEmpty && $0 != title }
        .joined(separator: " ")
}
