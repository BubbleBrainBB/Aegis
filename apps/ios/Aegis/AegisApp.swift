import AegisKit
import QuickLook
import SwiftUI

@main
struct AegisApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var delegate
    @State private var model = AppModel()

    var body: some Scene {
        WindowGroup {
            TextSizeRoot { RootView().environment(model) }
        }
    }
}

/// Sizes come from `Font.app`, which reads the Text Size setting when evaluated;
/// rebuilding on a change applies a new setting everywhere at once.
private struct TextSizeRoot<Content: View>: View {
    @Environment(\.dynamicTypeSize) private var textSize
    @ViewBuilder let content: Content

    var body: some View { content.id(textSize) }
}

private struct CatalogKey: Equatable {
    let options: JSONValue?
    let models: [String: [String]]
}

struct RootView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        @Bindable var model = model
        Group {
            if model.confirming {
                ConfirmOnMacView()
            } else if model.paired {
                MainTabs()
            } else {
                WelcomeView()
                    .overlay(alignment: .top) { Banners().padding(.top, 8) }
            }
        }
        // Reachable while paired too (Settings › Pair again, or a pairing link), so a
        // broken or replaced pairing never strands the phone.
        .sheet(isPresented: $model.pairOpen) { PairSheet() }
        // An attachment fetched from the Mac to look at.
        .quickLookPreview($model.quickLookURL)
        .tint(Color.text1)
        // The open Mac's theme accent: the person's own messages, links and highlights.
        .environment(\.accent, ThemeAccent(model.client.snapshot?.accent))
        .preferredColorScheme(model.theme == "dark" ? .dark : model.theme == "light" ? .light : nil)
        .task {
            AppDelegate.model = model
            await model.refreshNotifications()
            await model.startAll()
        }
        .onChange(of: model.paired) { _, paired in
            if paired, let id = AppDelegate.pendingSession {
                AppDelegate.pendingSession = nil
                model.open(session: id)
            }
        }
        .task(id: CatalogKey(options: model.client.agentOptions, models: model.sessionModels)) { await model.reloadCatalogs() }
        .onChange(of: model.sessions, initial: true) { model.saveNotificationTitles() }
        .onChange(of: model.client.pairing == nil) { model.leaveUnpairedMac() }
        .onChange(of: scenePhase) { _, phase in
            switch phase {
            case .active:
                model.endBackground()
                Task { await model.foregroundAll() }
                Task { await model.refreshNotifications() }
            case .background:
                model.beginBackground()
            default:
                break
            }
        }
        .onOpenURL { url in
            // A pairing link pre-fills the sheet; connecting stays a deliberate tap.
            let value = url.absoluteString
            guard value.hasPrefix("aegis://pair#") || value.hasPrefix("aegis-dev://pair#") else { return }
            model.pairText = value
            model.pairOpen = true
        }
    }
}

/// Width of the page column, for toolbar layout that can't size itself.
struct PageWidthKey: EnvironmentKey { static let defaultValue: CGFloat = 390 }
extension EnvironmentValues {
    var pageWidth: CGFloat {
        get { self[PageWidthKey.self] }
        set { self[PageWidthKey.self] = newValue }
    }
}

/// Layout numbers shared by the shell and the pages.
enum Layout {
    /// Wide enough for the sidebar beside a phone-sized page: an unfolded iPhone Duo, not its outer display.
    static let wideWidth: CGFloat = 700
    static let sidebarWidth: CGFloat = 320
    /// The widest a conversation's text and its composer get; wider columns centre them.
    static let readingWidth: CGFloat = 640
    /// The shade beside the page's leading edge while it slides over the list.
    static let pageShade: CGFloat = 12
}

/// The fold of a half-open iPhone Duo, in the shell's own coordinates: the band the
/// system asks apps to keep content out of. Nil while the device lies flat or is
/// closed, before iOS 27.1, and in a build made with an SDK older than 27.1 (the
/// check below is by the SDK's SwiftUI version: Xcode 27.0 and 27.1 share a compiler).
private func foldBand(in geo: GeometryProxy) -> CGRect? {
    #if canImport(SwiftUI, _version: 8.0.85)
    if #available(iOS 27.1, *) {
        return geo.reservedRegions(kind: .division).first(where: \.isActive)?.frame
    }
    #endif
    return nil
}

/// The sidebar and the page, in one tree for every width. By the room there is,
/// not by device or orientation: 700 pt or more docks the sidebar beside the
/// page (an unfolded iPhone Duo). Less makes the list a page of its own that
/// fills the screen: opening a task pushes it over the list, and Back (or a
/// swipe from the left edge) brings the list back, as in Codex on the phone.
/// Half open like a book, the two keep to their own side of the fold. Only the
/// geometry changes between these, so opening or closing the device keeps the
/// page as it was: the task, where it was read to, the draft, the keyboard and
/// anything open over it.
struct MainShell: View {
    @Environment(AppModel.self) private var model
    @GestureState private var drag: CGFloat = 0

    var body: some View {
        GeometryReader { geo in
            let wide = geo.size.width >= Layout.wideWidth
            // A fold running top to bottom with room for a column on each side of it.
            let book = wide ? foldBand(in: geo).flatMap { fold in
                fold.height > fold.width && fold.minX >= 240 && geo.size.width - fold.maxX >= 240 ? fold : nil
            } : nil
            // Half open, the sidebar has the left half to itself: putting it away would leave that half empty.
            let docked = wide && (!model.sidebarHidden || book != nil)
            // Narrow, the list is a page as wide as the screen.
            let side = wide ? (book?.minX ?? Layout.sidebarWidth) : geo.size.width
            let pageLeading = docked ? (book?.maxX ?? side) : 0
            // How far the page has slid aside for the list. All the way off the screen: on an
            // iPhone Duo's outer display the page also draws under the trailing strip, past `side`;
            // and the shade along its leading edge goes too.
            let away = side + geo.safeAreaInsets.leading + geo.safeAreaInsets.trailing + Layout.pageShade
            let slide = wide ? 0 : min(away, max(0, (model.drawerOpen ? away : 0) + drag))
            let shown = wide ? (docked ? 1 : 0) : slide / away
            ZStack(alignment: .leading) {
                DrawerView(fullScreen: !wide)
                    .environment(\.trailingStrip, geo.safeAreaInsets.trailing)
                    .frame(width: side)
                    .overlay(alignment: .trailing) {
                        // The fold itself divides the two when the device is half open.
                        Rectangle().fill(Color.hair).frame(width: 0.5).ignoresSafeArea().opacity(wide && book == nil ? 1 : 0)
                    }
                    // Narrow, it stays where it is and dims under the page. It does not slide as a page
                    // under a push would: its toolbar buttons sit in an iPhone Duo's strip, and sliding
                    // the list carried them across the strip, so "•••" came in after everything else.
                    .overlay { Color.black.opacity(wide ? 0 : 0.08 * Double(1 - shown)).ignoresSafeArea().allowsHitTesting(false) }
                    .offset(x: wide ? (docked ? 0 : -side) : 0)
                    .opacity(wide ? Double(shown) : 1)
                    .allowsHitTesting(shown > 0)
                    .accessibilityHidden(shown == 0)

                PageStack(listOpen: !wide && model.drawerOpen)
                    .environment(\.pageWidth, geo.size.width - pageLeading)
                    .environment(\.trailingStrip, geo.safeAreaInsets.trailing)
                    .accessibilityHidden(!wide && model.drawerOpen)
                    // No mask or shadow on the page: either one makes the whole page, glass and
                    // all, render off screen on every frame of the slide. A strip beside the
                    // page's edge stands in for the shadow.
                    .background(alignment: .leading) {
                        LinearGradient(colors: [.clear, .black.opacity(0.1)], startPoint: .leading, endPoint: .trailing)
                            .frame(width: Layout.pageShade).offset(x: -Layout.pageShade).ignoresSafeArea()
                            .opacity(wide ? 0 : 1).allowsHitTesting(false)
                    }
                    .padding(.leading, pageLeading)
                    // Narrow, the page is as wide as the screen wherever it has slid, running under an
                    // iPhone Duo's strip. Left to itself it reached under the strip only while it sat
                    // still; slid, it shrank to the column, UIKit still took the strip out of what was
                    // left, and the text reflowed on every frame of the slide (and jumped to older
                    // messages as the rows above grew). At one width it moves as one piece.
                    .frame(width: wide ? nil : geo.size.width + geo.safeAreaInsets.trailing, alignment: .leading)
                    .offset(x: slide)
                    .simultaneousGesture(!wide && model.path.isEmpty ? drawerGesture : nil)
            }
            .animation(Self.slide, value: model.drawerOpen)
            .animation(Self.slide, value: model.sidebarHidden)
            .animation(Self.slide, value: book)
            .onChange(of: book != nil, initial: true) { _, split in model.foldSplit = split }
            .onAppear {
                model.wideLayout = wide
                // A phone starts on the list, as the page under everything; a task it was opened to stays.
                if !wide, model.screen == .home, model.path.isEmpty { model.drawerOpen = true }
            }
            .onChange(of: wide) { _, wide in
                model.wideLayout = wide
                model.drawerOpen = false
            }
        }
        .onChange(of: model.drawerOpen) { _, open in
            if open { UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil) }
        }
    }

    static let slide = Animation.interpolatingSpring(duration: 0.32, bounce: 0)

    /// A swipe from the left edge brings the list back, as Back does.
    private var drawerGesture: some Gesture {
        DragGesture(minimumDistance: 12)
            .updating($drag) { value, state, _ in
                guard abs(value.translation.width) > abs(value.translation.height) else { return }
                if model.drawerOpen { state = min(0, value.translation.width) }
                else if value.startLocation.x < 28 { state = max(0, value.translation.width) }
            }
            .onEnded { value in
                guard abs(value.translation.width) > abs(value.translation.height) else { return }
                if !model.drawerOpen, value.startLocation.x < 28, value.translation.width > 60 { model.drawerOpen = true }
                if model.drawerOpen, value.translation.width < -60 { model.drawerOpen = false }
            }
    }
}

/// The page with its navigation stack.
private struct PageStack: View {
    @Environment(AppModel.self) private var model
    /// The full-screen list is over the page (narrow, from this layout pass rather than
    /// `model.wideLayout`, which is set once the shell has appeared).
    let listOpen: Bool

    var body: some View {
        @Bindable var model = model
        NavigationStack(path: $model.path) {
            content
                .navigationBarTitleDisplayMode(.inline)
                // Under the full-screen list its buttons would show in an iPhone Duo's strip,
                // where the list (with no buttons of its own) leaves room for them.
                .toolbarVisibility(listOpen ? .hidden : .automatic, for: .navigationBar)
                .overlay(alignment: .top) { Banners().padding(.top, 4) }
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
        .background(Color.page)
    }

    /// One page replaces the other at once. The shell slides the page in with an animation, and
    /// the swap used to fade along with it: the page before showed through the one coming in
    /// while both were drawn on every frame of the slide.
    @ViewBuilder private var content: some View {
        switch model.screen {
        case .home: HomeView().transition(.identity)
        case .session(let id): SessionView(sessionId: id).id(id).transition(.identity)
        case .starting(let id): StartingView(commandId: id).id(id).transition(.identity)
        }
    }
}

/// Opens the sidebar; each root screen places it first in its toolbar.
struct SidebarButton: View {
    @Environment(AppModel.self) private var model
    var body: some View {
        // Half open like a book the sidebar keeps its half: there is nothing to toggle.
        if model.foldSplit {
            EmptyView()
        } else if model.wideLayout {
            Button {
                model.sidebarHidden.toggle()
            } label: {
                MenuGlyph().stroke(Color.ink, style: StrokeStyle(lineWidth: 1.7, lineCap: .round)).frame(width: 21, height: 21)
            }
            .accessibilityLabel(model.sidebarHidden ? "Show sidebar" : "Hide sidebar")
        } else {
            // Narrow, the list is the page under this one: Back goes to it.
            Button {
                model.drawerOpen = true
            } label: {
                Image(systemName: "chevron.left").font(.app(18, weight: .semibold)).foregroundStyle(Color.ink).frame(width: 21, height: 21)
            }
            .accessibilityLabel("Tasks")
        }
    }
}

/// Two lines, the lower one shorter (the desktop sidebar mark).
struct MenuGlyph: Shape {
    func path(in rect: CGRect) -> Path {
        let u = rect.width / 24
        var path = Path()
        path.move(to: CGPoint(x: 4 * u, y: 8 * u)); path.addLine(to: CGPoint(x: 20 * u, y: 8 * u))
        path.move(to: CGPoint(x: 4 * u, y: 16 * u)); path.addLine(to: CGPoint(x: 15 * u, y: 16 * u))
        return path
    }
}
