import AegisKit
import SwiftUI

/// The app's sections in the system's tab bar, as the desktop's rail has them: Home (the tasks),
/// Pages, Design, and More (Macs, projects, settings). On an iPhone Duo's outer display the
/// system stands the bar in the trailing strip, under the page's own buttons.
struct MainTabs: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        @Bindable var model = model
        TabView(selection: $model.tab) {
            Tab("Home", systemImage: "house", value: AppModel.MainTab.home) { MainShell() }
            Tab("Pages", systemImage: "doc.text", value: AppModel.MainTab.pages) { PagesTab() }
            Tab("Design", systemImage: "paintpalette", value: AppModel.MainTab.design) { DesignTab() }
            Tab("More", systemImage: "ellipsis", value: AppModel.MainTab.more) { MoreTab() }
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

/// The Mac's Pages, to read.
struct PagesTab: View {
    var body: some View {
        NavigationStack {
            ContentUnavailableView("Pages", systemImage: "doc.text")
                .navigationTitle("Pages")
                .toolbarTitleDisplayMode(.inlineLarge)
        }
    }
}

/// The Mac's designs: boards to look at and comment on.
struct DesignTab: View {
    var body: some View {
        NavigationStack {
            ContentUnavailableView("Design", systemImage: "paintpalette")
                .navigationTitle("Design")
                .toolbarTitleDisplayMode(.inlineLarge)
        }
    }
}
