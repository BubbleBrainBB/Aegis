import Foundation

// Mirrors src/shared/remote/protocol.ts (aegis.remote.v1). Keep in sync.

public let remoteProtocol = "aegis.remote.v1"
/// Upload chunks stay well under the relay's 256 KB message cap.
public let attachmentChunkBytes = 96 * 1024

public enum RemoteEnvironment: String, Codable, Sendable {
    case development, production, fixture

    public var label: String {
        switch self {
        case .development: return "Aegis Dev"
        case .production: return "Aegis"
        case .fixture: return "Fixture"
        }
    }

    /// The environment this build talks to; a pairing code can't change it.
    public static var native: RemoteEnvironment {
        #if DEBUG
        return .development
        #else
        return .production
        #endif
    }
}

public struct RemoteTaskSettings: Codable, Equatable, Hashable, Sendable {
    public var model: String?
    public var effort: String?
    public var fast: Bool?
    public var permissionMode: String?
    public var plan: Bool?

    public init(model: String? = nil, effort: String? = nil,
                fast: Bool? = nil, permissionMode: String? = nil, plan: Bool? = nil) {
        self.model = model
        self.effort = effort
        self.fast = fast
        self.permissionMode = permissionMode
        self.plan = plan
    }
}

public struct RemoteProject: Codable, Equatable, Hashable, Identifiable, Sendable {
    public let id: String
    public let name: String
    /// Git repository: the hero says "build" instead of "work on".
    public let isRepo: Bool?
    /// A conversation's own folder (the Aegis conversation's, a bot's), not a project: no list offers it.
    public let chat: Bool?

    public var isProject: Bool { chat != true }
}

public struct RemoteSession: Codable, Equatable, Hashable, Identifiable, Sendable {
    public let id: String
    public let projectId: String
    public let title: String
    public let provider: String
    public let status: String
    public let updatedAt: Double
    public let runId: String?
    public let handoffSourceProvider: String?
    /// The bot that looks after this task (newer Macs): one it was given or one it started.
    public let botId: String?
    /// Where the task stands, as the desktop worked it out (newer Macs); see `TaskState`.
    public let state: String?
    /// The task's number on its Mac (`#128`).
    public let number: Int?
    /// Who gave a bot this task, when Aegis or an automation did.
    public let giver: String?

    /// "#128", the handle the person and the bots name a task by.
    public var numberLabel: String? { number.map { "#\($0)" } }
    public let settings: RemoteTaskSettings?
    /// Pinned in the desktop sidebar.
    public let pinned: Bool?
    /// The folders whose files a turn's changes card lists; nil from an older Mac (every file).
    public let changeRoots: [String]?

    public var isPinned: Bool { pinned == true }
    public var isRunning: Bool { runId != nil || status == "running" || status == "stopping" }
    public var isFailed: Bool { status == "error" || status == "failed" }
}

/// Something the Aegis conversation waits for (src/shared/remote/protocol.ts RemoteWait).
public struct RemoteWait: Codable, Equatable, Hashable, Identifiable, Sendable {
    public struct Ended: Codable, Equatable, Hashable, Sendable {
        public let at: Double
        public let summary: String
    }
    public let id: String
    public let label: String
    /// time, pr, run
    public let kind: String
    public let target: String
    /// waiting, fired, delivered, cancelled, expired
    public let status: String
    public let stands: String?
    public let by: Double?
    public let problem: String?
    public let ended: Ended?
    public let facts: [String]?
    public let readAt: Double?

    public var isWaiting: Bool { status == "waiting" }
}

/// A bot on the Mac, as the desktop sidebar lists it (src/shared/remote/protocol.ts RemoteBot).
public struct RemoteBot: Codable, Equatable, Hashable, Identifiable, Sendable {
    public let id: String
    /// The conversation that is the bot: one of the listed sessions.
    public let sessionId: String
    public let name: String
    /// A word or two ("Developer"); empty when it has none.
    public let role: String
    /// Its face, by the desktop's names. A name this build does not know gets the default.
    public let avatarShape: String
    public let avatarColor: String
}

public struct RemoteMessage: Codable, Equatable, Hashable, Identifiable, Sendable {
    public let id: String
    public let role: String
    public let text: String
    public let streaming: Bool?
    public let at: Double?
    /// Size-bounded copy of the desktop stream message.
    public let raw: JSONValue?
}

public struct RemotePermission: Codable, Equatable, Hashable, Identifiable, Sendable {
    public let requestId: String
    public let sessionId: String
    public let runId: String
    public let toolName: String
    public let detail: String
    /// Allow needs nothing else. False for questions and plans, which carry their own fields.
    public let canApprove: Bool
    /// The agent is asking (newer Macs). Answered with allow plus `answers`.
    public let questions: [RemoteQuestion]?
    /// A plan to approve (allow) or keep planning on (deny), from newer Macs.
    public let plan: RemotePlan?
    public var id: String { requestId }

    public init(
        requestId: String, sessionId: String, runId: String, toolName: String, detail: String, canApprove: Bool,
        questions: [RemoteQuestion]? = nil, plan: RemotePlan? = nil
    ) {
        self.requestId = requestId
        self.sessionId = sessionId
        self.runId = runId
        self.toolName = toolName
        self.detail = detail
        self.canApprove = canApprove
        self.questions = questions
        self.plan = plan
    }

    public enum Kind: Sendable { case approval, question, plan, desktop }
    public var kind: Kind {
        if let questions, !questions.isEmpty { return .question }
        if plan != nil { return .plan }
        return canApprove ? .approval : .desktop
    }
}

/// A question as the desktop's question card shows it. Every question also takes free "Other" text.
public struct RemoteQuestion: Codable, Equatable, Hashable, Sendable {
    public struct Option: Codable, Equatable, Hashable, Sendable {
        public let label: String
        public let description: String?
        public init(label: String, description: String? = nil) {
            self.label = label
            self.description = description
        }
    }
    public let question: String
    public let header: String?
    public let options: [Option]
    public let multiSelect: Bool?
    public var allowsMany: Bool { multiSelect == true }

    public init(question: String, header: String? = nil, options: [Option], multiSelect: Bool? = nil) {
        self.question = question
        self.header = header
        self.options = options
        self.multiSelect = multiSelect
    }
}

public struct RemotePlan: Codable, Equatable, Hashable, Sendable {
    /// Markdown; empty when the Mac didn't see the plan itself (it is in the task above).
    public let markdown: String
    /// Cut off for the phone: approve it on the Mac.
    public let truncated: Bool?
    public init(markdown: String, truncated: Bool? = nil) {
        self.markdown = markdown
        self.truncated = truncated
    }
}

/// One question's answer: option labels as listed, in the order picked, plus "Other" text.
public struct QuestionAnswer: Equatable, Hashable, Sendable {
    public var selected: [String]
    public var other: String

    public init(selected: [String] = [], other: String = "") {
        self.selected = selected
        self.other = other
    }

    public var trimmedOther: String { other.trimmingCharacters(in: .whitespacesAndNewlines) }
    public var isAnswered: Bool { !selected.isEmpty || !trimmedOther.isEmpty }

    /// Picks an option: toggles it for multi-select, else replaces the answer (and any "Other" text).
    public mutating func pick(_ label: String, many: Bool) {
        if many {
            if let index = selected.firstIndex(of: label) { selected.remove(at: index) } else { selected.append(label) }
        } else {
            selected = selected == [label] ? [] : [label]
            other = ""
        }
    }

    /// Types "Other" text; for single-select it replaces the picked option.
    public mutating func type(_ text: String, many: Bool) {
        other = text
        if !many, !trimmedOther.isEmpty { selected = [] }
    }

    public var json: JSONValue {
        var object: [String: JSONValue] = ["selected": .array(selected.map { .string($0) })]
        if !trimmedOther.isEmpty { object["other"] = .string(trimmedOther) }
        return .object(object)
    }
}

extension RemotePermission {
    /// The `permission` command for a decision; answers go with an allow on a question.
    public func command(_ decision: String, answers: [String: QuestionAnswer]? = nil) -> [String: JSONValue] {
        var request: [String: JSONValue] = [
            "method": "permission", "sessionId": .string(sessionId), "runId": .string(runId),
            "requestId": .string(requestId), "decision": .string(decision),
        ]
        if let answers, decision == "allow" {
            request["answers"] = .object(answers.filter { $0.value.isAnswered }.mapValues(\.json))
        }
        return request
    }
}

public struct RemoteSnapshot: Codable, Equatable, Sendable {
    public let `protocol`: String
    public let hostBootId: String
    public let machineName: String
    public let environment: RemoteEnvironment
    public let serverTime: Double
    public var projects: [RemoteProject]
    public var sessions: [RemoteSession]
    public var permissions: [RemotePermission]
    /// The Mac's bots, in the desktop's order (newer Macs). Nil when the Mac does not say whose a task is.
    public var bots: [RemoteBot]?
    /// The Aegis conversation, when the Mac lists it.
    public var mainBotSessionId: String?
    /// What the Aegis conversation waits for, and waits that ended lately.
    public var waits: [RemoteWait]?
    /// Tasks whose workflow waits to be started: cards in the Aegis conversation.
    public var workflowCards: [String]?
    /// The Mac's theme accent (newer Macs, once its window has said).
    public var accent: RemoteAccent?
    /// Workflows the listed chats started (newer Macs). Passed to the shared JS as they are.
    public var workflows: [JSONValue]?
    /// The workflows' member and planner sessions: off the task list, opened from a workflow.
    public var members: [RemoteSession]?
    public var sessionId: String?
    public var messages: [RemoteMessage]?
    public var before: Double?
    public var revision: String
    public var historyRevision: String?
    /// Committed messages in the session on the Mac (Macs that push events).
    public var historyCount: Int?
    /// `messages` follow the tail the phone sent, from this index.
    public var appendFrom: Int?
    /// The last event sent before this snapshot.
    public var seq: Int?
}

/// A session's loaded history on the phone.
public struct SessionHistory: Codable, Equatable, Sendable {
    /// Committed messages, oldest first. The reply being streamed is `live`.
    public var messages: [RemoteMessage]
    /// Streamed text the Mac hasn't committed yet.
    public var live: String?
    /// Cursor for the page before `messages`; nil once the start is loaded.
    public var before: Double?
    public var historyRevision: String?
    /// Committed messages on the Mac; nil from Macs that don't sync by tail.
    public var count: Int?
    public var hostBootId: String
    /// Changes whenever `messages` do, so views compare one number instead of the messages.
    public var version: Int

    public init(messages: [RemoteMessage], live: String? = nil, before: Double? = nil, historyRevision: String? = nil,
                count: Int? = nil, hostBootId: String, version: Int) {
        self.messages = messages
        self.live = live
        self.before = before
        self.historyRevision = historyRevision
        self.count = count
        self.hostBootId = hostBootId
        self.version = version
    }
}

/// Everything in a snapshot but a session's messages, as an event carries it.
public struct RemoteState: Codable, Equatable, Sendable {
    public let projects: [RemoteProject]
    public let sessions: [RemoteSession]
    public let permissions: [RemotePermission]
    public let bots: [RemoteBot]?
    public let mainBotSessionId: String?
    public let waits: [RemoteWait]?
    public let workflowCards: [String]?
    public let accent: RemoteAccent?
    public let workflows: [JSONValue]?
    public let members: [RemoteSession]?
}

/// A design in `designs.list`, newest first.
public struct RemoteDesignSummary: Decodable, Equatable, Sendable, Identifiable {
    public let id: String
    public let title: String
    public let updatedAt: Double
    public let boardCount: Int
    public let openComments: Int
    public let project: String?
    public let coverBoardId: String?
}

public struct RemoteDesignMessage: Decodable, Equatable, Sendable, Identifiable {
    public let id: String
    public let author: String
    public let fromAgent: Bool
    public let text: String
    public let createdAt: Double
}

public struct RemoteDesignComment: Decodable, Equatable, Sendable, Identifiable {
    public let id: String
    public let boardId: String
    /// open, working (an agent is on it) or resolved.
    public let status: String
    public let messages: [RemoteDesignMessage]
    public let updatedAt: Double
}

/// `design.read`: a design's pages and boards, and its comments.
public struct RemoteDesign: Decodable, Equatable, Sendable, Identifiable {
    public struct Page: Decodable, Equatable, Sendable, Identifiable {
        public let id: String
        public let name: String
    }
    public struct Board: Decodable, Equatable, Sendable, Identifiable {
        public let id: String
        public let name: String
        public let width: Double
        public let height: Double
        public let pageId: String?
        public let contentRevision: Int
    }
    public let id: String
    public let title: String
    public let updatedAt: Double
    public let pages: [Page]
    public let boards: [Board]
    public var comments: [RemoteDesignComment]
}

/// A page in `pages.list`: pinned first, then the ones changed last.
public struct RemotePageSummary: Decodable, Equatable, Sendable, Identifiable {
    public let id: String
    public let title: String
    public let parentId: String?
    public let pinned: Bool
    /// An agent's provider id when an agent made the last change.
    public let editedBy: String?
    /// Milliseconds since 1970.
    public let updatedAt: Double
    /// The first lines of its Markdown.
    public let opening: String
}

/// `page.read`: the page and its Markdown from the offset asked for.
public struct RemotePageChunk: Decodable, Sendable {
    public let id: String
    public let title: String
    public let parentId: String?
    public let editedBy: String?
    public let updatedAt: Double
    public let reviewing: Bool
    public let content: String
    public let total: Int
    public let done: Bool
}

/// A whole page, put together from `page.read`.
public struct RemotePage: Equatable, Sendable, Identifiable {
    public let id: String
    public let title: String
    public let parentId: String?
    public let editedBy: String?
    public let updatedAt: Double
    /// An agent's change waits for the person on the Mac.
    public let reviewing: Bool
    public let markdown: String
}

/// `attachment.preview`: a JPEG of an attached file, base64; nil when the Mac draws none.
public struct RemoteAttachmentPreview: Decodable, Sendable {
    public let mimeType: String?
    public let data: String?
}

/// `attachment.read`: one chunk of an attached file from the offset asked for, base64.
public struct RemoteAttachmentChunk: Decodable, Sendable {
    public let data: String
    public let size: Int
    public let mimeType: String
    public let done: Bool
}

/// The Mac's theme accent for each appearance, as `#rrggbb`.
public struct RemoteAccent: Codable, Equatable, Sendable {
    public let light: String
    public let dark: String

    public init(light: String, dark: String) {
        self.light = light
        self.dark = dark
    }

    /// The color as 0xRRGGBB, or nil when it is not `#rrggbb`.
    public static func rgb(_ hex: String) -> UInt32? {
        guard hex.count == 7, hex.first == "#" else { return nil }
        return UInt32(hex.dropFirst(), radix: 16)
    }
}

extension RemoteSnapshot {
    /// The workflows a chat started, for its boards.
    public func workflows(startedIn sessionId: String) -> [JSONValue] {
        (workflows ?? []).filter { $0["parent"]?["sessionId"]?.stringValue == sessionId }
    }

    /// A listed session or a workflow's member session.
    public func session(_ id: String) -> RemoteSession? {
        sessions.first { $0.id == id } ?? members?.first { $0.id == id }
    }

    public func isMember(_ id: String) -> Bool {
        members?.contains { $0.id == id } == true && !sessions.contains { $0.id == id }
    }

    /// The bot whose conversation this is.
    public func bot(ofConversation sessionId: String) -> RemoteBot? {
        bots?.first { $0.sessionId == sessionId }
    }

    /// The tasks a bot looks after: the ones it was given and the ones it started. Not its own conversation.
    public func tasks(of bot: RemoteBot) -> [RemoteSession] {
        sessions.filter { $0.botId == bot.id }
    }

    /// The tasks no bot looks after: not a bot, not the Aegis conversation, not a bot's task.
    /// Every session when the Mac does not send its bots.
    public var unownedSessions: [RemoteSession] {
        guard let bots else { return sessions }
        let known = Set(bots.map(\.id))
        let conversations = Set(bots.map(\.sessionId))
        return sessions.filter { session in
            session.id != mainBotSessionId && !conversations.contains(session.id)
                && !(session.botId.map(known.contains) ?? false)
        }
    }
}

/// Where the Mac listens on its own networks.
public struct RemoteLan: Codable, Equatable, Sendable {
    public let port: Int
    public let addresses: [String]
}

/// A change the Mac pushes to phones that asked for events (src/shared/remote/protocol.ts RemoteEvent).
public struct RemoteEvent: Decodable, Sendable {
    public struct History: Decodable, Sendable {
        public let sessionId: String
        public let messages: [RemoteMessage]
        public let appendFrom: Int?
        public let before: Double?
        public let count: Int
        public let revision: String
    }
    public struct Live: Decodable, Sendable {
        public enum Change: Equatable, Sendable { case append(String), replace(String?) }
        public let sessionId: String
        public let change: Change

        private enum Keys: String, CodingKey { case sessionId, append, text }
        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: Keys.self)
            sessionId = try c.decode(String.self, forKey: .sessionId)
            if let append = try c.decodeIfPresent(String.self, forKey: .append) {
                change = .append(append)
            } else {
                // "text": null clears it.
                change = .replace(try c.decodeIfPresent(String.self, forKey: .text))
            }
        }
    }
    public let seq: Int
    public let state: RemoteState?
    public let history: History?
    public let live: Live?
}

public struct CommandResult: Codable, Equatable, Sendable {
    public enum State: String, Codable, Sendable { case accepted, completed, rejected, unknown }
    public let commandId: String
    public var state: State
    public var sessionId: String?
    public var error: String?

    public var unresolved: Bool { state == .unknown || state == .accepted }
}

public struct RemoteFileEntry: Codable, Equatable, Hashable, Identifiable, Sendable {
    public enum Kind: String, Codable, Sendable { case dir, file }
    public let name: String
    /// Relative to the project root, with forward slashes.
    public let path: String
    public let kind: Kind
    public var id: String { path }
}

public struct RemoteFileContent: Codable, Equatable, Sendable {
    public let path: String
    public let size: Double
    /// Nil for binary files.
    public let text: String?
    public let truncated: Bool
}

/// APNs registration a paired Mac uses to notify this phone.
public struct PushRegistration: Equatable, Sendable {
    /// Hex APNs device token.
    public let deviceToken: String
    /// The app's bundle id.
    public let topic: String
    /// `development` (sandbox) or `production`, matching the aps-environment entitlement.
    public let environment: String

    public init(deviceToken: String, topic: String, environment: String) {
        self.deviceToken = deviceToken
        self.topic = topic
        self.environment = environment
    }
}

public struct RemoteAttachment: Codable, Equatable, Sendable {
    public let attachmentId: String
    public let name: String
    public let size: Double
    public let kind: String
    public let mimeType: String
}

/// A journaled mutation (create/send/stop/permission) and what the Mac said about it.
/// How long the Mac accepts a command after the phone made it (ms).
public let remoteCommandLifetime: Double = 300_000

public struct RemoteOperation: Codable, Equatable, Sendable {
    public var request: JSONValue
    public var result: CommandResult

    public var method: String? { request["method"]?.stringValue }
    /// When the phone made it, on the Mac's clock.
    public var sentAt: Double? { request["expiresAt"]?.numberValue.map { $0 - remoteCommandLifetime } }
    public var sessionId: String? { request["sessionId"]?.stringValue }
    public var prompt: String? { request["prompt"]?.stringValue }
}

public struct Pairing: Codable, Equatable, Sendable {
    public let version: Int
    public let environment: RemoteEnvironment
    public let relay: String
    public let room: String
    public let routeToken: String
    public let hostPeerId: String
    public var invite: String?
    public var expiresAt: Double?
    public let name: String

    /// Accepts the `aegis(-dev)://pair#<json>` link or raw JSON.
    public static func parse(_ value: String, now: Date = Date()) throws -> Pairing {
        let raw = value.trimmingCharacters(in: .whitespacesAndNewlines)
        let json: String
        if raw.hasPrefix("{") {
            json = raw
        } else {
            guard let hash = raw.firstIndex(of: "#"),
                  let decoded = String(raw[raw.index(after: hash)...]).removingPercentEncoding else {
                throw AegisError.message("That isn’t an Aegis pairing link.")
            }
            json = decoded
        }
        let pairing: Pairing
        do { pairing = try JSONDecoder().decode(Pairing.self, from: Data(json.utf8)) } catch {
            throw AegisError.message("That isn’t an Aegis pairing link.")
        }
        try pairing.validate(now: now)
        return pairing
    }

    func validate(now: Date) throws {
        let invalid = AegisError.message("That isn’t an Aegis pairing link.")
        guard version == 1,
              room.range(of: "^[a-f0-9]{32}$", options: .regularExpression) != nil,
              (32...128).contains(routeToken.count),
              (20...160).contains(hostPeerId.count),
              name.count <= 100,
              let url = URL(string: relay), let scheme = url.scheme else { throw invalid }
        if let invite, !(32...128).contains(invite.count) { throw invalid }
        let loopback = ["127.0.0.1", "localhost", "::1"].contains(url.host ?? "")
        guard scheme == "wss" || (scheme == "ws" && loopback) else {
            throw AegisError.message("The relay must use WSS.")
        }
        if invite != nil, (expiresAt ?? 0) < now.timeIntervalSince1970 * 1000 {
            throw AegisError.message("This pairing code expired. Generate a new one on your Mac.")
        }
    }
}
