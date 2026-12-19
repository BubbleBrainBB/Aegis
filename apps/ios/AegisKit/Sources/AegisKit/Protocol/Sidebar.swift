import Foundation

/// Where a task stands, most urgent first, as the desktop sidebar and My Tasks say it.
public enum TaskState: String, CaseIterable, Sendable {
    case needsInput = "needs-input"
    case running
    case review
    case completed

    /// The desktop's words for it.
    public var label: String {
        switch self {
        case .needsInput: "Needs input"
        case .running: "Running"
        case .review: "Ready for review"
        case .completed: "Completed"
        }
    }

    /// Still going or waiting: what the sidebar lists. Finished work is in My Tasks.
    public var isActive: Bool { self != .completed }
}

/// A task as a sidebar row or a My Tasks row shows it.
public struct SidebarTask: Identifiable, Equatable, Sendable {
    public let session: RemoteSession
    /// Nil when the Mac does not say and nothing here tells (an older Mac's task that neither runs nor asks).
    public let state: TaskState?
    public var id: String { session.id }

    public init(session: RemoteSession, state: TaskState?) {
        self.session = session
        self.state = state
    }
}

/// A bot with the tasks it looks after that are still going, the one that changed last first.
public struct SidebarBot: Identifiable, Equatable, Sendable {
    public let bot: RemoteBot
    /// Its own conversation.
    public let conversation: SidebarTask
    public let tasks: [SidebarTask]
    public var id: String { bot.id }

    private var states: [TaskState?] { [conversation.state] + tasks.map(\.state) }
    /// Something of its waits on the person: "Needs you" takes the place of its role.
    public var isWaiting: Bool { states.contains(.needsInput) }
    /// Work of its runs: its head tilts.
    public var isWorking: Bool { states.contains(.running) }
}

/// What the sidebar lists for one Mac, in the desktop's order.
public struct SidebarList: Equatable, Sendable {
    /// The Aegis conversation, when the Mac lists it.
    public let mainBot: SidebarTask?
    /// Nil when the Mac does not send its bots (an older Mac).
    public let bots: [SidebarBot]?
    /// The tasks no bot looks after that are still going, the one that changed last first.
    public let active: [SidebarTask]

    /// Tasks waiting on the person, wherever they are listed; the Aegis conversation and the bots' own included.
    public var waitingCount: Int {
        let rows = [mainBot].compactMap { $0 } + (bots ?? []).flatMap { [$0.conversation] + $0.tasks } + active
        return rows.filter { $0.state == .needsInput }.count
    }
}

extension RemoteSnapshot {
    /// Where a task stands. An approval waiting here and a run come first: the desktop's
    /// own word for it can be a moment behind them.
    public func taskState(of session: RemoteSession) -> TaskState? {
        if permissions.contains(where: { $0.sessionId == session.id }) { return .needsInput }
        if session.isRunning { return .running }
        // An older Mac, or the desktop has not said yet: nothing is known. Not even of a
        // failure: only the desktop knows whether it was looked at, and an old one would
        // otherwise wait on the person for good.
        return session.state.flatMap(TaskState.init(rawValue:))
    }

    public func sidebarTask(_ session: RemoteSession) -> SidebarTask {
        SidebarTask(session: session, state: taskState(of: session))
    }

    /// The Aegis conversation, each bot with its tasks, and the tasks of nobody,
    /// like the desktop sidebar: only work still going is listed under a bot and in
    /// Active, the one that changed last first.
    public var sidebar: SidebarList {
        let rows = sessions.map(sidebarTask)
        let byId = Dictionary(rows.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        func going(_ list: [SidebarTask]) -> [SidebarTask] {
            list.filter { $0.state?.isActive == true }.sorted {
                $0.session.updatedAt != $1.session.updatedAt ? $0.session.updatedAt > $1.session.updatedAt : $0.id < $1.id
            }
        }
        let unowned = Set(unownedSessions.map(\.id))
        let listed = bots.map { bots in
            bots.compactMap { bot -> SidebarBot? in
                guard let conversation = byId[bot.sessionId] else { return nil }
                return SidebarBot(bot: bot, conversation: conversation, tasks: going(rows.filter { $0.session.botId == bot.id }))
            }
        }
        return SidebarList(
            mainBot: mainBotSessionId.flatMap { byId[$0] },
            bots: listed,
            active: going(rows.filter { unowned.contains($0.id) })
        )
    }
}

/// How long ago, in one short word, like the desktop's rows: now, 5m, 3h, 2d, 3w, 4mo, 1y.
public func shortAge(_ ms: Double, now: Date = Date()) -> String {
    let seconds = Int((now.timeIntervalSince1970 * 1000 - ms) / 1000)
    if seconds < 60 { return "now" }
    let minutes = seconds / 60
    if minutes < 60 { return "\(minutes)m" }
    let hours = minutes / 60
    if hours < 24 { return "\(hours)h" }
    let days = hours / 24
    if days < 7 { return "\(days)d" }
    let weeks = days / 7
    if weeks < 5 { return "\(weeks)w" }
    let months = days / 30
    if months < 12 { return "\(months)mo" }
    return "\(months / 12)y"
}
