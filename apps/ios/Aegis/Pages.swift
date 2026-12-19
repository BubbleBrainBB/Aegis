import AegisKit
import SwiftUI

struct ProjectsPage: View {
    @Environment(AppModel.self) private var model
    @State private var query = ""

    var body: some View {
        let shown = model.projects.filter { query.isEmpty || $0.name.lowercased().contains(query.trimmingCharacters(in: .whitespaces).lowercased()) }
        List {
            Section {
                ForEach(shown) { p in
                    let own = model.activeSessions.filter { $0.projectId == p.id }
                    let running = own.filter(\.isRunning).count
                    let waiting = model.permissions.filter { perm in own.contains { $0.id == perm.sessionId } }.count
                    let latest = own.map(\.updatedAt).max()
                    NavigationLink(value: AppModel.Route.project(p.id)) {
                        HStack(spacing: 14) {
                            Image(systemName: "folder").font(.app(19)).frame(width: 42, height: 42).background(Color.fill2, in: .rect(cornerRadius: 13))
                            VStack(alignment: .leading, spacing: 2) {
                                Text(p.name).font(.app(16, weight: .semibold)).lineLimit(1)
                                HStack(spacing: 6) {
                                    if running > 0 { ProgressView().controlSize(.mini) }
                                    Text((running > 0 ? "\(running) running · " : "") + "\(own.count) \(own.count == 1 ? "task" : "tasks")"
                                         + (running == 0 && latest != nil ? " · \(relativeTime(latest!))" : ""))
                                }
                                .font(.app(13)).foregroundStyle(Color.text2)
                            }
                            Spacer(minLength: 4)
                            if waiting > 0 {
                                Text("\(waiting) need you").font(.app(12, weight: .semibold)).foregroundStyle(Color.warn)
                                    .padding(.horizontal, 8).padding(.vertical, 3).background(Color.warnBg, in: .capsule)
                            }
                        }
                        .padding(.vertical, 4)
                    }
                }
                if shown.isEmpty {
                    Text(model.projects.isEmpty ? "No projects are shared yet." : "No matching projects.")
                        .foregroundStyle(Color.text2)
                }
            } footer: {
                Label("Only projects you share from Aegis on your Mac appear here. Change access in Settings → Connections on the Mac.", systemImage: "lock")
                    .font(.app(13))
            }
        }
        .searchable(text: $query, prompt: "Search projects")
        .navigationTitle("Projects")
        .toolbar {
            ToolbarItem(placement: .principal) {
                VStack(spacing: 1) {
                    Text("Projects").font(.app(16, weight: .semibold))
                    Text("Shared from \(model.macName)").font(.app(12)).foregroundStyle(Color.text2)
                }
            }
        }
    }
}

/// My Tasks: every task on the paired Macs, by where it stands. The sidebar lists
/// only work still going; what is finished is found here.
struct TasksPage: View {
    @Environment(AppModel.self) private var model
    /// Nil shows every state.
    @State private var filter: TaskState?
    @State private var query = ""

    var body: some View {
        let q = query.trimmingCharacters(in: .whitespaces).lowercased()
        let all = model.tasks.sorted { $0.session.updatedAt > $1.session.updatedAt }
        let shown = all.filter { (filter == nil || $0.state == filter) && (q.isEmpty || $0.session.title.lowercased().contains(q)) }
        List {
            Section {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        chip("All", nil)
                        ForEach(TaskState.allCases, id: \.self) { chip($0.label, $0) }
                    }
                    .padding(.horizontal, 16)
                }
                .listRowInsets(EdgeInsets())
                .listRowBackground(Color.clear)
            }
            Section {
                ForEach(shown) { task in
                    Button { model.open(session: task.id) } label: { row(task) }
                }
                if shown.isEmpty {
                    Text(all.isEmpty ? "No tasks yet." : "No matching tasks.").foregroundStyle(Color.text2)
                }
            }
        }
        .searchable(text: $query, prompt: "Search tasks")
        .navigationTitle("My Tasks")
        .navigationBarTitleDisplayMode(.inline)
    }

    private func chip(_ label: String, _ state: TaskState?) -> some View {
        let on = filter == state
        return Button { filter = state } label: {
            Text(label).font(.app(14, weight: on ? .semibold : .regular))
                .foregroundStyle(on ? Color.onInk : Color.text1)
                .padding(.horizontal, 14).frame(height: 34)
                .background(on ? Color.ink : Color.fill3, in: .capsule)
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(on ? .isSelected : [])
    }

    private func row(_ task: SidebarTask) -> some View {
        let session = task.session
        // "Bob · coworker": the bot that looks after it, and where it runs.
        let place = [model.bot(of: session)?.name, model.placeLabel(of: session)].compactMap { $0 }.joined(separator: " · ")
        return HStack(spacing: 12) {
            TaskStateIcon(state: task.state)
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 6) {
                    Text(session.title.isEmpty ? "Untitled task" : session.title).font(.app(16, weight: .medium)).lineLimit(1)
                    // The task's number, muted after its title, as on the desktop's My Tasks.
                    if let number = session.numberLabel {
                        Text(number).font(.app(14)).foregroundStyle(Color.text3).monospacedDigit().layoutPriority(1)
                    }
                }
                if !place.isEmpty {
                    Text(place).font(.app(13)).foregroundStyle(Color.text2).lineLimit(1)
                }
            }
            Spacer(minLength: 4)
            Text(shortAge(session.updatedAt)).font(.app(13)).foregroundStyle(Color.text3).monospacedDigit()
        }
        .foregroundStyle(Color.text1)
        .accessibilityElement(children: .combine)
        .accessibilityValue(task.state?.label ?? "")
    }
}

struct ProjectPage: View {
    @Environment(AppModel.self) private var model
    let projectId: String

    var body: some View {
        let project = model.projects.first { $0.id == projectId }
        let own = model.activeSessions.filter { $0.projectId == projectId }.sorted { $0.updatedAt > $1.updatedAt }
        let waitingIds = Set(model.permissions.map(\.sessionId))
        let waiting = own.filter { waitingIds.contains($0.id) }
        let running = own.filter { $0.isRunning && !waitingIds.contains($0.id) }
        let earlier = own.filter { !waitingIds.contains($0.id) && !$0.isRunning }
        List {
            Section {
                HStack(spacing: 14) {
                    Image(systemName: "folder").font(.app(24)).frame(width: 52, height: 52).background(Color.fill2, in: .rect(cornerRadius: 16))
                    VStack(alignment: .leading, spacing: 2) {
                        Text(project?.name ?? "Project").font(.app(26, weight: .bold)).lineLimit(1)
                        Text("\(own.count) \(own.count == 1 ? "task" : "tasks") · shared from \(model.macName)")
                            .font(.app(13)).foregroundStyle(Color.text2)
                    }
                }
                .listRowBackground(Color.clear)
                Button { model.newTask(in: projectId) } label: {
                    Label("New task in \(project?.name ?? "project")", systemImage: "square.and.pencil")
                }
            }
            ForEach([("Needs you", waiting), ("Running", running), ("Earlier", earlier)], id: \.0) { title, items in
                if !items.isEmpty {
                    Section(title) {
                        ForEach(items) { s in
                            Button { model.open(session: s.id) } label: {
                                HStack(spacing: 10) {
                                    SessionGlyph(provider: s.provider, from: s.handoffSourceProvider)
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text(s.title.isEmpty ? "Untitled task" : s.title).font(.app(16, weight: .medium)).lineLimit(1)
                                        Text(s.isRunning ? "Running" : relativeTime(s.updatedAt)).font(.app(13)).foregroundStyle(Color.text2)
                                    }
                                    Spacer(minLength: 4)
                                    let trailing = SessionTrailing(session: s, waiting: model.permissions.first { $0.sessionId == s.id })
                                    if waitingIds.contains(s.id) || s.isRunning || s.isFailed { trailing } else {
                                        Image(systemName: "checkmark.circle").foregroundStyle(Color.text3)
                                    }
                                }
                                .foregroundStyle(Color.text1)
                            }
                        }
                    }
                }
            }
            if own.isEmpty {
                Text("No tasks in this project yet.").foregroundStyle(Color.text2)
            }
        }
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button("New task in \(project?.name ?? "project")", systemImage: "square.and.pencil") { model.newTask(in: projectId) }
            }
        }
    }
}

struct SettingsPage: View {
    @Environment(AppModel.self) private var model
    @State private var confirmRemove = false

    var body: some View {
        @Bindable var model = model
        List {
            Section {
                HStack(spacing: 14) {
                    Image(systemName: "laptopcomputer").font(.app(22)).frame(width: 48, height: 48).background(Color.fill2, in: .circle)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(model.macName).font(.app(17, weight: .semibold)).lineLimit(1)
                        HStack(spacing: 6) {
                            StatusDot(online: model.ready)
                            Text("\(model.environmentLabel) · \(model.client.connection == .connected ? "Connected" : model.connectionText)")
                                .lineLimit(1)
                        }
                        .font(.app(13)).foregroundStyle(Color.text2)
                    }
                    Spacer(minLength: 8)
                    HStack(spacing: 4) {
                        Image(systemName: "lock")
                        Text("Encrypted")
                    }
                    .font(.app(12)).foregroundStyle(Color.text2).fixedSize()
                }
                .padding(.vertical, 4)
                .alignmentGuide(.listRowSeparatorLeading) { _ in 0 }
                Button {
                    Task { await model.client.connect() }
                } label: {
                    HStack {
                        Text("Reconnect").foregroundStyle(Color.text1)
                        Spacer()
                        Image(systemName: "arrow.clockwise").foregroundStyle(Color.text3)
                    }
                }
                .disabled(model.busy)
                Button { model.pairOpen = true } label: {
                    HStack {
                        Text("Pair this Mac again").foregroundStyle(Color.text1)
                        Spacer()
                        Image(systemName: "qrcode.viewfinder").foregroundStyle(Color.text3)
                    }
                }
                .disabled(model.busy)
                NavigationLink(value: AppModel.Route.projects) {
                    LabeledContent("Projects", value: "\(model.projects.count)")
                }
                NavigationLink(value: AppModel.Route.devices) {
                    LabeledContent("Devices", value: "\(model.pairedClients.count)")
                }
            } footer: {
                Text("Your Mac needs to stay awake and online. Closing the Aegis window doesn’t stop running tasks. This iPhone sees every project in Aegis on your Mac.")
            }
            NotificationsSection()
            Section("Appearance") {
                Picker("Appearance", selection: $model.theme) {
                    Text("System").tag("system")
                    Text("Light").tag("light")
                    Text("Dark").tag("dark")
                }
                .pickerStyle(.segmented)
                .listRowBackground(Color.clear)
                .listRowInsets(EdgeInsets())
            }
            Section {
                Button("Remove this Mac", role: .destructive) { confirmRemove = true }
            } footer: {
                Text("Clears this iPhone’s saved tasks and drafts. To revoke access, remove this iPhone in Aegis on your Mac.")
            }
            Section {
                Text("Aegis for iOS · Preview 0.2").font(.app(12)).foregroundStyle(Color.text3)
                    .frame(maxWidth: .infinity).listRowBackground(Color.clear)
            }
        }
        .navigationTitle("Settings")
        .navigationBarTitleDisplayMode(.inline)
        .confirmationDialog("Remove \(model.macName) from this iPhone?", isPresented: $confirmRemove, titleVisibility: .visible) {
            Button("Remove", role: .destructive) { Task { await model.removeMac() } }
        } message: {
            Text("Saved tasks and drafts on this iPhone are cleared.")
        }
    }
}

/// A waiting request: an agent's question, a plan, or a tool to allow.
struct ApprovalSheet: View {
    let permission: RemotePermission

    var body: some View {
        switch permission.kind {
        // Questions are answered in the task's dock, never in a sheet.
        case .question: QuestionRedirect(permission: permission)
        case .plan: PlanSheet(permission: permission)
        case .approval, .desktop: ToolApprovalSheet(permission: permission)
        }
    }
}

/// Closes at once and opens the task, where the question is docked.
private struct QuestionRedirect: View {
    @Environment(AppModel.self) private var model
    let permission: RemotePermission

    var body: some View {
        Color.clear.task {
            model.approval = nil
            model.open(session: permission.sessionId)
        }
    }
}

private struct ToolApprovalSheet: View {
    @Environment(AppModel.self) private var model
    let permission: RemotePermission
    @State private var request: RequestDescription?

    var body: some View {
        let session = model.sessions.first { $0.id == permission.sessionId }
        let live = model.permissions.contains { $0.requestId == permission.requestId }
        let enabled = model.ready && !model.busy && live
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                HStack(alignment: .top, spacing: 12) {
                    Image(systemName: "apple.terminal").font(.app(19, weight: .semibold)).foregroundStyle(Color.warn)
                        .frame(width: 44, height: 44).background(Color.warnBg, in: .circle)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(permission.canApprove ? "Allow \(permission.toolName)?" : "Handle this on your Mac")
                            .font(.app(20, weight: .semibold))
                        Text(session.map { "\(providerLabel($0.provider)) · \($0.title)" } ?? permission.toolName)
                            .font(.app(13)).foregroundStyle(Color.text2).lineLimit(1)
                    }
                    Spacer(minLength: 0)
                }
                if let request {
                    VStack(alignment: .leading, spacing: 6) {
                        Text(request.label).font(.app(13, weight: .medium)).foregroundStyle(Color.text3)
                        ScrollView {
                            Text(request.body).font(.app(13.5, design: .monospaced)).textSelection(.enabled)
                                .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 14).padding(.vertical, 12)
                        }
                        .frame(maxHeight: 260)
                        .fixedSize(horizontal: false, vertical: true)
                        .background(Color.code, in: .rect(cornerRadius: 16))
                        .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(Color.hair, lineWidth: 0.5))
                    }
                    VStack(spacing: 0) {
                        fact("Tool", permission.toolName, mono: false)
                        ForEach(request.fields, id: \.self) { field in
                            Divider().padding(.leading, 14)
                            fact(field.first ?? "", field.last ?? "", mono: true)
                        }
                    }
                    .background(Color.code, in: .rect(cornerRadius: 16))
                    .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(Color.hair, lineWidth: 0.5))
                }
                Label {
                    Text(!live ? "This request is no longer waiting. It was handled or the turn ended."
                         : permission.canApprove ? "Allows this request only. Your project’s permission settings stay the same."
                         : "This request needs Aegis on your Mac. You can still deny it here.")
                } icon: { Image(systemName: "lock") }
                    .font(.app(13)).foregroundStyle(Color.text2)
                HStack(spacing: 8) {
                    Button("Deny") { Task { await model.decide(permission, "deny") } }
                        .buttonStyle(PillButtonStyle(kind: .secondary, height: 52))
                        .background(Color.fill2, in: .capsule)
                        .disabled(!enabled)
                    if permission.canApprove {
                        Button("Allow once") {
                            Haptics.tap()
                            Task { await model.decide(permission, "allow") }
                        }
                        .buttonStyle(PillButtonStyle(kind: .primary, height: 52))
                        .disabled(!enabled)
                    }
                }
            }
            .padding(.horizontal, 20)
            .padding(.top, 24)
        }
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
        .task(id: permission.detail) { request = await model.core.describeRequest(permission.detail) }
    }

    private func fact(_ key: String, _ value: String, mono: Bool) -> some View {
        HStack {
            Text(key).foregroundStyle(Color.text2)
            Spacer(minLength: 12)
            Text(value).fontWeight(.medium).font(mono ? .app(13, design: .monospaced) : .app(14)).lineLimit(1)
        }
        .font(.app(14))
        .padding(.horizontal, 14).padding(.vertical, 11)
    }
}

/// Offline, unconfirmed actions and errors, as glass capsules under the header.
struct Banners: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        let notice = model.notice.isEmpty ? model.client.error : model.notice
        VStack(spacing: 8) {
            if model.client.connection == .offline {
                banner(icon: "icloud.slash", text: "\(model.macName) is offline", action: "Retry") { Task { await model.client.connect() } }
            }
            if model.stalledCount > 0 {
                let n = model.stalledCount
                banner(icon: "arrow.clockwise", text: "\(n) \(n == 1 ? "action is" : "actions are") on the way to your Mac", action: "Retry") {
                    Task { await model.client.reconcile() }
                }
            }
            if !notice.isEmpty {
                HStack(spacing: 10) {
                    Image(systemName: "exclamationmark.circle")
                    Text(notice).frame(maxWidth: .infinity, alignment: .leading)
                    Button { model.dismissNotice() } label: {
                        Image(systemName: "xmark").font(.app(12, weight: .bold)).frame(width: 30, height: 30)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Dismiss")
                }
                .font(.app(13.5, weight: .medium))
                .foregroundStyle(Color.danger)
                .padding(.leading, 14).padding(.trailing, 6).padding(.vertical, 6)
                .glassEffect(.regular, in: .rect(cornerRadius: 20))
                .accessibilityAddTraits(.isStaticText)
            }
        }
        .padding(.horizontal, 16)
        .animation(.smooth, value: notice)
        .animation(.smooth, value: model.client.connection)
    }

    private func banner(icon: String, text: String, action: String, run: @escaping () -> Void) -> some View {
        HStack(spacing: 10) {
            Image(systemName: icon).foregroundStyle(Color.text3)
            Text(text).frame(maxWidth: .infinity, alignment: .leading)
            Button(action, action: run)
                .font(.app(13, weight: .semibold))
                .foregroundStyle(Color.text1)
                .padding(.horizontal, 12).frame(height: 30)
                .background(Color.fill2, in: .capsule)
                .buttonStyle(.plain)
        }
        .font(.app(13.5, weight: .medium))
        .padding(.leading, 14).padding(.trailing, 6).frame(minHeight: 40)
        .glassEffect(.regular, in: .capsule)
        .transition(.move(edge: .top).combined(with: .opacity))
    }
}

/// Every Mac this phone is paired with. A task can run on any of them.
struct DevicesPage: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        List {
            Section {
                ForEach(model.pairedClients, id: \.slot) { client in
                    Button {
                        model.activate(client)
                        model.push(.settings)
                    } label: {
                        HStack(spacing: 12) {
                            Image(systemName: "laptopcomputer").font(.app(17)).frame(width: 38, height: 38).background(Color.fill2, in: .circle)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(model.macName(of: client)).font(.app(15, weight: .semibold)).lineLimit(1)
                                HStack(spacing: 5) {
                                    StatusDot(online: client.connection == .connected)
                                    Text(client.connection == .connected
                                        ? "Connected · \(client.transport == .direct ? "Direct" : "Relay")"
                                        : model.connectionText(of: client))
                                }
                                .font(.app(13)).foregroundStyle(Color.text2)
                            }
                            Spacer(minLength: 8)
                            Image(systemName: "chevron.right").font(.app(12, weight: .semibold)).foregroundStyle(Color.text3)
                        }
                    }
                    .buttonStyle(.plain)
                }
            } footer: {
                Text("Each Mac needs Aegis open and awake to connect. Code stays on that Mac.")
            }
            Section {
                Button { model.pairOpen = true } label: {
                    HStack {
                        Text("Connect another Mac").foregroundStyle(Color.text1)
                        Spacer()
                        Image(systemName: "qrcode.viewfinder").foregroundStyle(Color.text3)
                    }
                }
                .disabled(model.busy)
            }
        }
        .navigationTitle("Devices")
    }
}
