import AegisKit
import SwiftUI

func relativeTime(_ ms: Double, now: Date = Date()) -> String {
    let date = Date(timeIntervalSince1970: ms / 1000)
    let diff = max(0, now.timeIntervalSince(date))
    if diff < 60 { return "Just now" }
    if diff < 3600 { return "\(Int(diff / 60)) min ago" }
    let calendar = Calendar.current
    if calendar.isDateInToday(date) { return "Today, " + date.formatted(date: .omitted, time: .shortened) }
    if calendar.isDateInYesterday(date) { return "Yesterday" }
    return date.formatted(.dateTime.month(.abbreviated).day())
}

/// Trailing state for a task row: approval, running, failed.
struct SessionTrailing: View {
    let session: RemoteSession
    let waiting: RemotePermission?

    var body: some View {
        if let waiting {
            Text(badge(waiting.kind))
                .font(.app(12, weight: .semibold)).foregroundStyle(Color.warn)
                .padding(.horizontal, 8).padding(.vertical, 3)
                .background(Color.warnBg, in: .capsule)
        } else if session.isRunning {
            ProgressView().controlSize(.small)
        } else if session.isFailed {
            Text("Failed").font(.app(12, weight: .medium)).foregroundStyle(Color.danger)
        }
    }

    private func badge(_ kind: RemotePermission.Kind) -> String {
        switch kind {
        case .approval: "Approve"
        case .question: "Answer"
        case .plan: "Review"
        case .desktop: "On Mac"
        }
    }
}

/// The mark for where a task stands, as on the desktop's rows.
struct TaskStateIcon: View {
    let state: TaskState?
    var size: CGFloat = 17

    var body: some View {
        Group {
            switch state {
            case .needsInput?: Image(systemName: "exclamationmark.circle.fill").foregroundStyle(Color.warn)
            case .running?: ProgressView().controlSize(.small)
            case .review?: Image(systemName: "circle.lefthalf.filled").foregroundStyle(Color.success)
            case .completed?: Image(systemName: "checkmark.circle").foregroundStyle(Color.text3)
            case nil: Image(systemName: "circle").foregroundStyle(Color.text3)
            }
        }
        .font(.app(size))
        .frame(width: 20, height: 20)
        .accessibilityHidden(true)
    }
}

/// The desktop's sidebar on the phone: New Task, Search and My Tasks stay put;
/// under them the Aegis conversation, each bot with the tasks it has going, and
/// Active for the tasks no bot looks after scroll together. Finished work is in
/// My Tasks. With several Macs each has its own heading and lists.
struct DrawerView: View {
    @Environment(AppModel.self) private var model
    /// Narrow, the list is a page of its own: Settings sit behind "•••" at the top and a
    /// "New task" bar floats at the bottom, as in Codex on the phone. Docked it keeps the Mac row.
    var fullScreen = false
    @State private var query = ""
    @State private var searching = false
    @FocusState private var searchFocused: Bool
    /// What the person folded (a bot's tasks, Bots, Active); remembered across launches.
    @AppStorage("aegis-sidebar-folded") private var foldedRaw = ""
    /// Lists whose Show more was tapped.
    @State private var allShown: Set<String> = []

    /// Tasks a list shows until its Show more is tapped, as on the desktop.
    private static let shownCount = 5
    private var folded: Set<String> { Set(foldedRaw.split(separator: "\n").map(String.init)) }

    var body: some View {
        if fullScreen {
            // A page of its own, with the system's bar: its "•••" is a toolbar button, which an
            // iPhone Duo's outer display lays out in the trailing strip like every other page's.
            NavigationStack {
                list
                    .toolbar {
                        ToolbarItem(placement: .topBarTrailing) { moreMenu }
                    }
                    // The title stays at the top left, large, as Codex's list has it.
                    .navigationTitle("Aegis")
                    .toolbarTitleDisplayMode(.inlineLarge)
            }
        } else {
            list
        }
    }

    private var list: some View {
        let lists = model.pairedClients.compactMap { client in client.snapshot.map { (client: client, list: $0.sidebar) } }
        return VStack(spacing: 0) {
            head(waiting: lists.reduce(0) { $0 + $1.list.waitingCount })
            ScrollView {
                // Ages are words ("5m"): said again each minute.
                TimelineView(.periodic(from: .now, by: 60)) { _ in
                    LazyVStack(alignment: .leading, spacing: 2) {
                        if searching {
                            results
                        } else {
                            ForEach(lists, id: \.client.slot) { entry in
                                if model.severalMacs { macHeading(entry.client) }
                                macLists(entry.list, slot: entry.client.slot)
                            }
                        }
                    }
                    .padding(.horizontal, 8)
                    .padding(.bottom, 12)
                }
            }
            .scrollDismissesKeyboard(.immediately)
            // Full screen its bar runs at the screen's edge; docked, the sidebar's own edge is it.
            .modifier(OptionalEdgeScrollBar(on: fullScreen))
            .safeAreaInset(edge: .bottom, spacing: 0) {
                if fullScreen && !searching { newTaskBar }
            }
            if !fullScreen { macRow }
        }
        .foregroundStyle(Color.text1)
        .background(Color.page)
        // Put away (the drawer closed, or the device folded while it was docked): its
        // search field must not keep the keyboard. What was typed stays.
        .background { PutAway(focused: $searchFocused) }
    }

    /// Watches whether the list is showing on its own, so the list itself does not depend on
    /// it: read here, every slide of the page rebuilt the whole list on the slide's first frame.
    private struct PutAway: View {
        @Environment(AppModel.self) private var model
        var focused: FocusState<Bool>.Binding
        var body: some View {
            Color.clear.onChange(of: model.sidebarShown) { _, shown in
                if !shown { focused.wrappedValue = false }
            }
        }
    }

    // MARK: Head

    private func head(waiting: Int) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            // Full screen the bar above carries the title.
            if !fullScreen {
                Text("Aegis").font(.app(22, weight: .bold))
                    .accessibilityAddTraits(.isHeader)
                    .padding(.horizontal, 10).padding(.top, 6).padding(.bottom, 6)
            }
            if searching {
                HStack(spacing: 10) {
                    HStack(spacing: 8) {
                        Image(systemName: "magnifyingglass").foregroundStyle(Color.text3)
                        TextField("Search tasks", text: $query).submitLabel(.search).focused($searchFocused)
                    }
                    .padding(.horizontal, 14)
                    .frame(height: 42)
                    .background(Color.fill2, in: .capsule)
                    Button("Cancel") {
                        searching = false
                        query = ""
                    }
                    .font(.app(15)).foregroundStyle(Color.text2)
                }
                .padding(.horizontal, 4)
                .padding(.bottom, 6)
            } else {
                navRow("square.and.pencil", "New Task", on: model.screen == .home && model.path.isEmpty) { model.openHome() }
                navRow("magnifyingglass", "Search", on: false) {
                    searching = true
                    searchFocused = true
                }
                navRow("checklist", "My Tasks", on: model.path.last == .tasks, badge: waiting) { model.openTasks() }
            }
        }
        .padding(.horizontal, 8)
        .padding(.bottom, 4)
    }

    private func navRow(_ icon: String, _ label: String, on: Bool, badge: Int = 0, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 12) {
                Image(systemName: icon).font(.app(17)).frame(width: 24)
                Text(label).font(.app(16, weight: on ? .medium : .regular))
                Spacer(minLength: 4)
                if badge > 0 {
                    Text("\(badge)").font(.app(13, weight: .semibold)).foregroundStyle(Color.warn).monospacedDigit()
                }
            }
            .padding(.horizontal, 10)
            .frame(minHeight: 42)
            .background(on ? Color.fill2 : .clear, in: .rect(cornerRadius: 12))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(badge > 0 ? "\(label), \(badge) waiting on you" : label)
    }

    // MARK: Lists

    @ViewBuilder private func macLists(_ list: SidebarList, slot: String) -> some View {
        if let aegis = list.mainBot {
            botRow(name: aegis.session.title.isEmpty ? "Aegis" : aegis.session.title, role: "Manager", shape: "circle", color: "black",
                   sessionId: aegis.id, working: aegis.state == .running, waiting: aegis.state == .needsInput, foldKey: nil)
                .padding(.top, 4)
        }
        if let bots = list.bots, !bots.isEmpty {
            let key = "bots:" + slot
            heading("Bots", key: key)
            if !folded.contains(key) {
                ForEach(bots) { bot in botSection(bot) }
            }
        }
        if !list.active.isEmpty {
            let key = "active:" + slot
            heading("Active", key: key)
            if !folded.contains(key) { taskRows(list.active, key: key) }
        }
    }

    /// A section's name; tapping it folds the section.
    private func heading(_ title: String, key: String) -> some View {
        let shut = folded.contains(key)
        return Button { toggle(key) } label: {
            HStack(spacing: 5) {
                Text(title).font(.app(13, weight: .medium))
                Image(systemName: "chevron.down").font(.app(9, weight: .bold)).rotationEffect(.degrees(shut ? -90 : 0))
                Spacer(minLength: 0)
            }
            .foregroundStyle(Color.text3)
            .padding(.horizontal, 10).padding(.top, 16).padding(.bottom, 6)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(.isHeader)
        .accessibilityValue(shut ? "Collapsed" : "Expanded")
    }

    @ViewBuilder private func botSection(_ bot: SidebarBot) -> some View {
        let key = "bot:" + bot.id
        botRow(name: bot.bot.name, role: bot.bot.role, shape: bot.bot.avatarShape, color: bot.bot.avatarColor,
               sessionId: bot.bot.sessionId, working: bot.isWorking, waiting: bot.isWaiting, foldKey: bot.tasks.isEmpty ? nil : key)
        if !bot.tasks.isEmpty, !folded.contains(key) {
            VStack(alignment: .leading, spacing: 2) { taskRows(bot.tasks, key: key) }
                // Its tasks hang under the face on a tree line.
                .padding(.leading, 30)
                .overlay(alignment: .leading) {
                    Rectangle().fill(Color.text1.opacity(0.16)).frame(width: 1).padding(.leading, 23.5).padding(.vertical, 4)
                }
        }
    }

    /// A bot or the Aegis conversation: its face, its name, and its role or "Needs you".
    /// `foldKey`: set when it has tasks to fold away.
    private func botRow(name: String, role: String, shape: String, color: String, sessionId: String,
                        working: Bool, waiting: Bool, foldKey: String?) -> some View {
        let on = model.currentSessionId == sessionId && model.path.isEmpty
        let line = waiting ? "Needs you" : role
        return HStack(spacing: 0) {
            Button { model.open(session: sessionId) } label: {
                HStack(spacing: 12) {
                    BotFace(shape: shape, color: color, size: 28, working: working, waiting: waiting)
                    VStack(alignment: .leading, spacing: 1) {
                        Text(name).font(.app(16, weight: .medium)).lineLimit(1)
                        if !line.isEmpty {
                            Text(line).font(.app(13)).foregroundStyle(waiting ? Color.warn : Color.text2).lineLimit(1)
                        }
                    }
                    Spacer(minLength: 4)
                }
                .padding(.leading, 10)
                .frame(minHeight: 50)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel([name, role, working ? "working" : "", waiting ? "needs you" : ""].filter { !$0.isEmpty }.joined(separator: ", "))
            if let foldKey {
                let shut = folded.contains(foldKey)
                Button { toggle(foldKey) } label: {
                    Image(systemName: "chevron.down").font(.app(12, weight: .semibold)).foregroundStyle(Color.text3)
                        .rotationEffect(.degrees(shut ? -90 : 0))
                        .frame(width: 40, height: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(shut ? "Show \(name)’s tasks" : "Hide \(name)’s tasks")
            }
        }
        .background(on ? Color.fill2 : .clear, in: .rect(cornerRadius: 12))
    }

    /// A list's rows, the first few until its Show more is tapped.
    @ViewBuilder private func taskRows(_ tasks: [SidebarTask], key: String) -> some View {
        let all = allShown.contains(key) || tasks.count <= Self.shownCount
        ForEach(all ? tasks : Array(tasks.prefix(Self.shownCount))) { task in taskRow(task, place: nil) }
        if tasks.count > Self.shownCount {
            Button {
                withAnimation(.snappy(duration: 0.2)) {
                    if allShown.contains(key) { allShown.remove(key) } else { allShown.insert(key) }
                }
            } label: {
                Text(allShown.contains(key) ? "Show less" : "Show \(tasks.count - Self.shownCount) more")
                    .font(.app(13)).foregroundStyle(Color.text2)
                    .padding(.horizontal, 10).frame(minHeight: 34)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
        }
    }

    /// `place`: shown under the title where tasks from everywhere mix (search).
    private func taskRow(_ task: SidebarTask, place: String?) -> some View {
        let on = model.currentSessionId == task.id && model.path.isEmpty
        let title = task.session.title.isEmpty ? "Untitled task" : task.session.title
        return Button { model.open(session: task.id) } label: {
            HStack(spacing: 10) {
                TaskStateIcon(state: task.state)
                VStack(alignment: .leading, spacing: 1) {
                    Text(title).lineLimit(1)
                    if let place {
                        Text(place).font(.app(12)).foregroundStyle(Color.text3).lineLimit(1)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                Text(shortAge(task.session.updatedAt)).font(.app(13)).foregroundStyle(Color.text3).monospacedDigit()
            }
            .font(.app(15, weight: on ? .medium : .regular))
            .padding(.horizontal, 10)
            .frame(minHeight: 40)
            .background(on ? Color.fill2 : .clear, in: .rect(cornerRadius: 12))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel([title, task.state?.label ?? ""].filter { !$0.isEmpty }.joined(separator: ", "))
    }

    // MARK: Search

    /// Every conversation on the paired Macs whose title has the words: tasks, bots and the Aegis conversation.
    @ViewBuilder private var results: some View {
        let q = query.trimmingCharacters(in: .whitespaces).lowercased()
        let found = q.isEmpty ? [] : model.sessions.filter { $0.title.lowercased().contains(q) }.sorted { $0.updatedAt > $1.updatedAt }
        ForEach(found) { session in
            taskRow(SidebarTask(session: session, state: model.taskState(of: session)), place: placeLine(of: session))
        }
        if !q.isEmpty, found.isEmpty {
            Text("No matching tasks.").font(.app(14)).foregroundStyle(Color.text2).padding(10)
        }
    }

    /// "Bob · coworker": the bot that looks after it, and where it runs.
    private func placeLine(of session: RemoteSession) -> String? {
        let owner = model.bot(of: session).flatMap { $0.sessionId == session.id ? nil : $0.name }
        let line = [owner, model.placeLabel(of: session)].compactMap { $0 }.joined(separator: " · ")
        return line.isEmpty ? nil : line
    }

    // MARK: Macs

    private func macHeading(_ client: RemoteClient) -> some View {
        HStack(spacing: 7) {
            StatusDot(online: client.connection == .connected)
            Text(model.macName(of: client)).font(.app(14, weight: .semibold)).lineLimit(1)
            Spacer(minLength: 4)
            if client.connection != .connected {
                Text(model.connectionText(of: client)).font(.app(13)).foregroundStyle(Color.text3)
            }
        }
        .padding(.horizontal, 10)
        .padding(.top, 18)
        .padding(.bottom, 2)
    }

    /// "•••": the Mac and the app's settings, where the docked sidebar has the Mac row.
    private var moreMenu: some View {
        Menu {
            if model.severalMacs {
                Button("Devices", systemImage: "laptopcomputer") { model.push(.devices) }
            } else {
                Button(model.macName, systemImage: "laptopcomputer") { model.push(.settings) }
            }
            Button("Projects", systemImage: "folder") { model.push(.projects) }
            Button("Settings", systemImage: "gearshape") { model.push(.settings) }
        } label: {
            Label("More", systemImage: "ellipsis")
        }
    }

    /// The composer's resting look at the foot of the list: tapping it opens a new task with the keyboard up.
    private var newTaskBar: some View {
        Button {
            Haptics.tap()
            model.openHome()
            model.wantsComposerFocus = true
        } label: {
            HStack(spacing: 12) {
                Image(systemName: "plus").font(.app(18, weight: .medium)).foregroundStyle(Color.ink)
                Text("message to agent").font(.app(16)).foregroundStyle(Color.text3)
                Spacer(minLength: 0)
                HStack(spacing: 5) {
                    StatusDot(online: model.ready)
                    Text(model.macName).lineLimit(1)
                }
                .font(.app(12)).foregroundStyle(Color.text3)
            }
            .padding(.horizontal, 16)
            .frame(height: 50)
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .glassEffect(.regular.interactive(), in: .capsule)
        .padding(.horizontal, 12)
        .padding(.bottom, 6)
        .accessibilityLabel("New task")
    }

    private var macRow: some View {
        Button { model.push(model.severalMacs ? .devices : .settings) } label: {
            HStack(spacing: 12) {
                Image(systemName: "laptopcomputer").font(.app(17)).frame(width: 38, height: 38).background(Color.fill2, in: .circle)
                if model.severalMacs {
                    Text("Devices").font(.app(15, weight: .semibold))
                    Spacer()
                    Image(systemName: "chevron.right").font(.app(14, weight: .semibold)).foregroundStyle(Color.text3)
                } else {
                    VStack(alignment: .leading, spacing: 1) {
                        Text(model.macName).font(.app(15, weight: .semibold))
                        HStack(spacing: 5) {
                            StatusDot(online: model.ready)
                            Text("\(model.environmentLabel) · \(model.connectionText)")
                        }
                        .font(.app(12)).foregroundStyle(Color.text2)
                    }
                    Spacer()
                    Image(systemName: "gearshape").foregroundStyle(Color.text3)
                }
            }
            .padding(10)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .overlay(alignment: .top) { Rectangle().fill(Color.hair).frame(height: 0.5) }
        .padding(.horizontal, 8)
    }

    private func toggle(_ key: String) {
        var set = folded
        if set.contains(key) { set.remove(key) } else { set.insert(key) }
        withAnimation(.snappy(duration: 0.2)) { foldedRaw = set.sorted().joined(separator: "\n") }
    }
}
