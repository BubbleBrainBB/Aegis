import AegisKit
import SwiftUI

/// The app's sections in the system's tab bar, as the desktop's rail has them: Home (the tasks),
/// Pages, Design, and More (Macs, projects, settings). On an iPhone Duo's outer display the
/// system stands the bar in the trailing strip, under the page's own buttons.
struct MainTabs: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        @Bindable var model = model
        GeometryReader { geo in
            TabView(selection: $model.tab) {
                Tab(value: AppModel.MainTab.home) { MainShell() } label: { TabIcon(title: "Home", symbol: "house", selected: model.tab == .home) }
                Tab(value: AppModel.MainTab.pages) { PagesTab() } label: { TabIcon(title: "Pages", symbol: "doc.text", selected: model.tab == .pages) }
                Tab(value: AppModel.MainTab.design) { DesignTab() } label: { TabIcon(title: "Design", symbol: "paintpalette", selected: model.tab == .design) }
                Tab(value: AppModel.MainTab.more) { MoreTab() } label: { TabIcon(title: "More", symbol: "ellipsis", selected: model.tab == .more) }
            }
            // Inside a tab view the system draws the top edge hard: a frosted band with a line
            // under the header. Pages fade under it, as they did before the tabs.
            .scrollEdgeEffectStyle(.soft, for: .top)
            // How wide an iPhone Duo's strip is, for pages whose scroll bar runs at the screen's edge.
            .environment(\.trailingStrip, geo.safeAreaInsets.trailing)
        }
        // Over whichever section is showing: an approval or a diff can come from any of them.
        .sheet(item: $model.approval) { ApprovalSheet(permission: $0) }
        .sheet(item: $model.diffReview) { DiffSheet(review: $0) }
    }
}

/// Macs, projects and settings: what the task list's "•••" used to hold.
struct MoreTab: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        @Bindable var model = model
        NavigationStack(path: $model.morePath) {
            List {
                Section("Macs") {
                    ForEach(model.pairedClients, id: \.slot) { client in
                        Button {
                            model.activate(client)
                            model.push(.settings)
                        } label: {
                            HStack(spacing: 12) {
                                Image(systemName: "laptopcomputer").font(.app(17)).frame(width: 28)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(model.macName(of: client)).font(.app(16)).lineLimit(1)
                                    HStack(spacing: 5) {
                                        StatusDot(online: client.connection == .connected)
                                        Text(client.connection == .connected ? "Connected" : model.connectionText(of: client))
                                    }
                                    .font(.app(13)).foregroundStyle(Color.text2)
                                }
                                Spacer(minLength: 8)
                                Image(systemName: "chevron.right").font(.app(12, weight: .semibold)).foregroundStyle(Color.text3)
                            }
                            .contentShape(.rect)
                        }
                        .buttonStyle(.plain)
                    }
                    Button { model.pairOpen = true } label: {
                        Label("Connect another Mac", systemImage: "qrcode.viewfinder").foregroundStyle(Color.text1)
                    }
                    .disabled(model.busy)
                }
                Section {
                    NavigationLink(value: AppModel.Route.projects) {
                        Label("Projects", systemImage: "folder").foregroundStyle(Color.text1)
                    }
                    NavigationLink(value: AppModel.Route.settings) {
                        Label("Settings", systemImage: "gearshape").foregroundStyle(Color.text1)
                    }
                }
            }
            .navigationTitle("More")
            .toolbarTitleDisplayMode(.inlineLarge)
            .navigationDestination(for: AppModel.Route.self) { route in
                switch route {
                case .projects: ProjectsPage()
                case .project(let id): ProjectPage(projectId: id)
                case .settings: SettingsPage()
                case .devices: DevicesPage()
                case .tasks: TasksPage()
                case .member(let id): SessionView(sessionId: id, pushed: true).id(id)
                }
            }
        }
    }
}

/// A tab's symbol: filled when it is the current tab, outlined otherwise, at the size of a
/// body line. The system's tab bar fills every symbol and draws them larger, which made the
/// strip heavy; a symbol image of a set size, with no variant applied, keeps both as given.
private struct TabIcon: View {
    let title: String
    let symbol: String
    let selected: Bool

    var body: some View {
        Label {
            Text(title)
        } icon: {
            Image(uiImage: Self.image(selected && UIImage(systemName: symbol + ".fill") != nil ? symbol + ".fill" : symbol))
                .environment(\.symbolVariants, .none)
        }
    }

    private static func image(_ name: String) -> UIImage {
        UIImage(systemName: name, withConfiguration: UIImage.SymbolConfiguration(pointSize: 16, weight: .regular)) ?? UIImage()
    }
}
