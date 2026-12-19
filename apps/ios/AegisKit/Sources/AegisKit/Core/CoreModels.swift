import Foundation

// Render models produced by apps/ios/core (session.ts, index.ts). Keep in sync.

public struct SessionModel: Decodable, Equatable, Sendable {
    public let structured: Bool
    public let items: [SessionItem]
    public let lastAnswerText: String?

    public static let empty = SessionModel(structured: false, items: [], lastAnswerText: nil)
}

public struct Attachment: Decodable, Equatable, Sendable, Identifiable {
    public let id: String
    public let name: String
    public let image: Bool
    /// Bytes, from Macs that say.
    public let size: Int?
    public let mimeType: String?

    /// A picture or a video: drawn as its picture rather than its name.
    public var visual: Bool { image || (mimeType?.hasPrefix("video/") ?? false) }
    public var video: Bool { mimeType?.hasPrefix("video/") ?? false }
}

public struct ChangedFile: Decodable, Equatable, Sendable {
    public let path: String
    public let additions: Int
    public let deletions: Int
    /// The change record diff (often bare hunks).
    public let diff: String?

    /// The diff as a one-file patch the parser can read.
    public var patch: String? { Stage.File.wrap(diff, path: path) }
}

public enum SessionItem: Decodable, Equatable, Sendable, Identifiable {
    case user(id: String, prompt: String, attachments: [Attachment])
    /// `result`: a workflow result block that closed the reply, shown folded.
    case answer(id: String, markdown: String, streaming: Bool, result: String?)
    /// A step a workflow or follow-up drove in this chat; "center" or "chip".
    case notice(id: String, text: String, style: String)
    /// The task a workflow or parent chat handed this session, folded to its title.
    case brief(id: String, title: String, markdown: String)
    case plan(id: String, markdown: String)
    case changes(id: String, files: [ChangedFile])
    case work(id: String, work: WorkBlock)
    case activity(id: String, steps: [Step])
    case working(id: String, label: String)
    /// Waits of the Aegis conversation that ended and brought it back.
    case waitOver(id: String, labels: [String])
    /// The day and time the rows below were written (the Aegis and bot conversations).
    case day(id: String, label: String, first: Bool)
    /// A workflow one of the Aegis conversation's tasks prepared, waiting to be started.
    case workflowCard(id: String, taskId: String, board: WorkflowBoard)

    public struct Step: Decodable, Equatable, Sendable, Identifiable {
        public let id: String
        public let detail: String
    }

    public var id: String {
        switch self {
        case .user(let id, _, _), .answer(let id, _, _, _), .notice(let id, _, _), .brief(let id, _, _), .plan(let id, _),
             .changes(let id, _), .work(let id, _), .activity(let id, _), .working(let id, _), .waitOver(let id, _), .day(let id, _, _), .workflowCard(let id, _, _):
            return id
        }
    }

    private enum Keys: String, CodingKey { case kind, id, prompt, attachments, markdown, streaming, files, work, steps, label, result, text, style, title, labels, first, taskId, board }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        let id = try c.decode(String.self, forKey: .id)
        switch try c.decode(String.self, forKey: .kind) {
        case "user": self = .user(id: id, prompt: try c.decode(String.self, forKey: .prompt), attachments: try c.decode([Attachment].self, forKey: .attachments))
        case "answer":
            self = .answer(id: id, markdown: try c.decode(String.self, forKey: .markdown), streaming: try c.decode(Bool.self, forKey: .streaming),
                           result: try c.decodeIfPresent(String.self, forKey: .result))
        case "notice": self = .notice(id: id, text: try c.decode(String.self, forKey: .text), style: try c.decode(String.self, forKey: .style))
        case "brief": self = .brief(id: id, title: try c.decode(String.self, forKey: .title), markdown: try c.decode(String.self, forKey: .markdown))
        case "plan": self = .plan(id: id, markdown: try c.decode(String.self, forKey: .markdown))
        case "changes": self = .changes(id: id, files: try c.decode([ChangedFile].self, forKey: .files))
        case "work": self = .work(id: id, work: try c.decode(WorkBlock.self, forKey: .work))
        case "activity": self = .activity(id: id, steps: try c.decode([Step].self, forKey: .steps))
        case "waitOver": self = .waitOver(id: id, labels: try c.decode([String].self, forKey: .labels))
        case "workflowCard": self = .workflowCard(id: id, taskId: try c.decode(String.self, forKey: .taskId), board: try c.decode(WorkflowBoard.self, forKey: .board))
        case "day": self = .day(id: id, label: try c.decode(String.self, forKey: .label), first: (try? c.decode(Bool.self, forKey: .first)) ?? false)
        default: self = .working(id: id, label: (try? c.decode(String.self, forKey: .label)) ?? "Working")
        }
    }
}

public struct WorkBlock: Decodable, Equatable, Sendable {
    /// "Worked for 1m 12s" / "3 previous messages"; nil when the block can't collapse.
    public let label: String?
    public let stoppedLabel: String?
    public let defaultExpanded: Bool
    public let groups: [WorkGroup]
    /// Workflow boards a collapsed turn keeps outside its trace.
    public let pinned: [WorkflowBoard]
    public let working: Bool
    /// A running turn as the desktop folds it: the latest note, what waits on the person
    /// and workflows, with the steps between them as fold lines. Nil once it has settled.
    public let folded: [WorkGroup]?
    /// The one thing a running turn is doing now ("Thinking…", a step's label).
    public let status: Status?
    /// What the Aegis conversation did with tasks and waits in a turn that folds: kept in view under it.
    public let actions: [WorkGroup]

    public struct Status: Decodable, Equatable, Sendable {
        public let label: String
        public let waiting: Bool
    }

    private enum Keys: String, CodingKey { case label, stoppedLabel, defaultExpanded, groups, pinned, working, folded, status, actions }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        label = try c.decodeIfPresent(String.self, forKey: .label)
        stoppedLabel = try c.decodeIfPresent(String.self, forKey: .stoppedLabel)
        defaultExpanded = try c.decode(Bool.self, forKey: .defaultExpanded)
        groups = try c.decode([WorkGroup].self, forKey: .groups)
        pinned = try c.decodeIfPresent([WorkflowBoard].self, forKey: .pinned) ?? []
        working = try c.decode(Bool.self, forKey: .working)
        folded = try c.decodeIfPresent([WorkGroup].self, forKey: .folded)
        status = try c.decodeIfPresent(Status.self, forKey: .status)
        actions = try c.decodeIfPresent([WorkGroup].self, forKey: .actions) ?? []
    }
}

/// A workflow started from the chat, as the desktop's in-chat board shows it (apps/ios/core/workflow.ts).
public struct WorkflowBoard: Decodable, Equatable, Sendable, Identifiable {
    public struct Status: Decodable, Equatable, Sendable {
        public let word: String
        /// success, warning, error, muted
        public let tone: String
        public let spinning: Bool
    }
    public struct Span: Decodable, Equatable, Sendable {
        public let start: Double
        /// Nil while it runs: count to now.
        public let end: Double?
    }
    public struct Verdict: Decodable, Equatable, Sendable {
        public let word: String
        public let tone: String
    }
    public struct Step: Decodable, Equatable, Sendable, Identifiable {
        public let key: String
        public let title: String
        public let detail: String
        public let provider: String?
        /// pending, running, succeeded, failed, skipped, needs_input
        public let state: String
        /// The member session it opens; nil for checks and this chat's own turns.
        public let sessionId: String?
        public let start: Double?
        public let end: Double?
        public let verdict: Verdict?
        public let approvals: Int
        public let summary: String?
        public var id: String { key }
    }
    public struct Outcome: Decodable, Equatable, Sendable, Identifiable {
        public let id: String
        public let text: String
        /// met, waived, unmet, open
        public let status: String
    }
    public struct Plan: Decodable, Equatable, Sendable {
        public struct Member: Decodable, Equatable, Sendable, Identifiable {
            public let key: String
            public let provider: String
            public let name: String
            public let detail: String
            public let note: String?
            public var id: String { key }
        }
        public struct Check: Decodable, Equatable, Sendable {
            public let text: String
            public let highlight: Bool
        }
        public let members: [Member]
        public let checks: [Check]
        public let unsupported: [String]
        public let assumptions: [String]
    }
    public struct Needs: Decodable, Equatable, Sendable {
        public struct Option: Decodable, Equatable, Sendable, Identifiable {
            public let id: String
            public let label: String
            /// "option" sends the id, "text" the label.
            public let answer: String
        }
        public let title: String
        public let question: String?
        public let detail: String?
        public let options: [Option]
        public let freeText: Bool
    }
    public struct Planning: Decodable, Equatable, Sendable {
        public let sessionId: String?
    }

    public let id: String
    public let runId: String?
    /// failed, starting, run
    public let phase: String
    public let failure: String?
    public let title: String
    public let status: Status
    public let time: Span?
    public let revision: Int
    public let canStop: Bool
    public let open: Bool
    public let planning: Planning?
    public let assumptions: [String]
    public let steps: [Step]
    public let outcome: [Outcome]
    public let plan: Plan?
    public let needs: Needs?
    public let error: String?
}

public enum WorkGroup: Decodable, Equatable, Sendable, Identifiable {
    case note(id: String, markdown: String, streaming: Bool)
    case workflow(id: String, board: WorkflowBoard)
    case thinking(id: String, label: String, active: Bool, text: String, interrupted: Bool)
    /// Steps a running turn has folded away; its line says what they came to.
    case fold(id: String, summary: String)
    /// Something the Aegis conversation did with a task or a wait: a chip or a line of its own.
    case botAction(BotAction)
    case compaction(id: String, inProgress: Bool, label: String)
    case stages(StageGroup)

    public var id: String {
        switch self {
        case .note(let id, _, _), .thinking(let id, _, _, _, _), .fold(let id, _), .compaction(let id, _, _), .workflow(let id, _): return id
        case .stages(let group): return group.id
        case .botAction(let action): return action.id
        }
    }

    private enum Keys: String, CodingKey { case kind, id, markdown, streaming, label, active, text, inProgress, board, interrupted, summary }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        switch try c.decode(String.self, forKey: .kind) {
        case "note":
            self = .note(id: try c.decode(String.self, forKey: .id), markdown: try c.decode(String.self, forKey: .markdown), streaming: try c.decode(Bool.self, forKey: .streaming))
        case "thinking":
            self = .thinking(id: try c.decode(String.self, forKey: .id), label: try c.decode(String.self, forKey: .label), active: try c.decode(Bool.self, forKey: .active), text: try c.decode(String.self, forKey: .text),
                             interrupted: try c.decodeIfPresent(Bool.self, forKey: .interrupted) ?? false)
        case "fold":
            self = .fold(id: try c.decode(String.self, forKey: .id), summary: try c.decode(String.self, forKey: .summary))
        case "botAction":
            self = .botAction(try BotAction(from: decoder))
        case "workflow":
            self = .workflow(id: try c.decode(String.self, forKey: .id), board: try c.decode(WorkflowBoard.self, forKey: .board))
        case "compaction":
            self = .compaction(id: try c.decode(String.self, forKey: .id), inProgress: try c.decode(Bool.self, forKey: .inProgress), label: try c.decode(String.self, forKey: .label))
        default:
            self = .stages(try StageGroup(from: decoder))
        }
    }
}

/// A task the main bot started, wrote to, stopped, marked or let a workflow of start, or a
/// wait it set or called off, in the desktop's words (apps/ios/core/session.ts BotAction).
/// The task's live title and state are read from the list by `sessionId`, a wait's by `waitId`.
public struct BotAction: Decodable, Equatable, Sendable, Identifiable {
    public let id: String
    /// start, message, stop, status, workflow, wait, unwait
    public let action: String
    /// pending, failed, done
    public let phase: String
    /// The words before the name: "Stopped", "Marked", "Waiting for", "sent to".
    public let verb: String
    public let name: String
    public let sessionId: String?
    /// The task's short reference (#128).
    public let number: String?
    public let agent: String?
    /// The bot that does the task, by name.
    public let bot: String?
    public let device: String?
    public let meta: String
    public let reason: String?
    public let waitId: String?
    /// time, pr, run
    public let waitKind: String?
    public let icon: String
}

public struct StageGroup: Decodable, Equatable, Sendable {
    public let id: String
    public let showHeader: Bool
    public let headerLabel: String
    public let headerIcon: String?
    public let headerActive: Bool
    public let failed: Int
    public let defaultOpen: Bool
    public let thinking: Bool
    public let stages: [Stage]
}

public struct Stage: Decodable, Equatable, Sendable, Identifiable {
    public enum Kind: String, Decodable, Sendable { case row, subagents }
    public let id: String
    public let kind: Kind
    /// Desktop activity kind: explore, edit, command, approval, error, web, memory, other, computer_use…
    public let icon: String
    public let status: String
    public let title: String
    public let active: Bool
    public let expandable: Bool
    public let defaultOpen: Bool
    public let addedLines: Int
    public let removedLines: Int
    /// How long a settled step took ("12s"); empty under a second or while it runs.
    public let elapsed: String?
    /// What went wrong, in the desktop's words ("Denied", "exit 1", "2 failed"); else empty.
    public let issue: String?
    /// Something in the step failed: its icon is red.
    public let failed: Bool?
    public let files: [File]
    public let commands: [Command]
    /// Pictures the step's tools made or looked at, and Computer use screenshots.
    public let images: [Attachment]?
    public let genericText: String
    public let lanes: [Lane]
    public let board: Board?

    public struct File: Decodable, Equatable, Sendable, Identifiable {
        public let id: String
        public let name: String
        public let path: String
        public let addedLines: Int
        public let removedLines: Int
        /// Change record diff for edit stages; nil when the change isn't known.
        public let diff: String?

        /// The diff as a one-file patch. Tool diffs are often bare hunks, which
        /// the patch parser only reads under a file header.
        public var patch: String? { Self.wrap(diff, path: path) }

        /// Tool diffs are often bare hunks, which the patch parser only reads
        /// under a file header.
        static func wrap(_ diff: String?, path: String) -> String? {
            guard let diff, !diff.isEmpty else { return nil }
            if diff.hasPrefix("diff --git") || diff.hasPrefix("--- ") || diff.contains("\n+++ ") { return diff }
            return "--- a/\(path)\n+++ b/\(path)\n" + diff
        }
    }
    public struct Command: Decodable, Equatable, Sendable, Identifiable {
        public let id: String
        public let text: String
        public let isError: Bool
    }
    public struct Lane: Decodable, Equatable, Sendable, Identifiable {
        public let id: String
        public let provider: String?
        public let label: String
        /// running, finished, failed, interrupted
        public let status: String
        /// Agent type, tool count and duration, as the desktop's line says them.
        public let meta: String?
    }
    public struct Board: Decodable, Equatable, Sendable {
        public let title: String
        public let meta: String
    }
}

/// Agent catalog for one provider, with per-model reasoning options.
public struct AgentCatalog: Decodable, Equatable, Sendable {
    public struct Model: Decodable, Equatable, Hashable, Sendable {
        public let value: String
        public let label: String
        public let description: String?
    }
    public struct Effort: Decodable, Equatable, Hashable, Sendable {
        public let value: String
        public let label: String
        /// What the composer chip shows instead of `label`; empty shows nothing.
        public var chip: String? = nil
    }
    public struct ModelOptions: Decodable, Equatable, Sendable {
        public let efforts: [Effort]
        public let defaultEffort: String?
        public let fast: Bool
    }
    public struct PermissionMode: Decodable, Equatable, Hashable, Sendable {
        public let mode: String
        public let label: String
        /// "full-access" modes are shown in orange, "danger" ones in red.
        public let tone: String?
        public var isFullAccess: Bool { tone == "full-access" || tone == "danger" }
    }

    public let provider: String
    public let models: [Model]
    public let defaultModel: String
    public let perModel: [String: ModelOptions]
    /// Display names for models sessions use that aren't in `models`.
    public var labels: [String: String]? = nil
    public let permissionModes: [PermissionMode]
    public let defaultPermission: String
    public let supportsPlan: Bool

    public static func placeholder(_ provider: String) -> AgentCatalog {
        AgentCatalog(provider: provider, models: [], defaultModel: "", perModel: [:], permissionModes: [],
                     defaultPermission: "default", supportsPlan: true)
    }

    public func options(for model: String) -> ModelOptions {
        perModel[model] ?? ModelOptions(efforts: [], defaultEffort: nil, fast: false)
    }
}

/// Effective settings with defaults filled in (mirrors resolveSettings in apps/ios/core/agents.ts).
public struct ResolvedSettings: Equatable, Sendable {
    public let model: String
    public let modelLabel: String
    public let efforts: [AgentCatalog.Effort]
    public let effort: String?
    public let effortLabel: String?
    /// The effort as the composer chip names it; nil when the chip shows none.
    public let effortChip: String?
    /// The effort the slider shows: the chosen one or the model's default.
    public let shownEffort: String?
    public let fastAvailable: Bool
    public let fast: Bool
    public let permissionMode: String
    public let permission: AgentCatalog.PermissionMode?
    public let plan: Bool

    public var isFullAccess: Bool { permission?.isFullAccess == true }
}

extension AgentCatalog {
    public func resolve(_ settings: RemoteTaskSettings) -> ResolvedSettings {
        let model = settings.model ?? defaultModel
        let choice = models.first { $0.value == model }
        let options = options(for: model)
        let effort = settings.effort.flatMap { e in options.efforts.contains { $0.value == e } ? e : nil } ?? options.defaultEffort
        let chosen = effort.flatMap { e in options.efforts.first { $0.value == e } }
        let permissionMode = permissionModes.contains { $0.mode == settings.permissionMode } ? settings.permissionMode! : defaultPermission
        return ResolvedSettings(
            model: model,
            modelLabel: choice?.label ?? labels?[model] ?? (model.isEmpty ? "Default" : model),
            efforts: options.efforts,
            effort: effort,
            effortLabel: effort.map { e in chosen?.label ?? e },
            effortChip: effort.flatMap { e in
                let text = chosen?.chip ?? chosen?.label ?? e
                return text.isEmpty ? nil : text
            },
            shownEffort: effort ?? options.defaultEffort,
            fastAvailable: options.fast,
            fast: options.fast && settings.fast == true,
            permissionMode: permissionMode,
            permission: permissionModes.first { $0.mode == permissionMode },
            plan: supportsPlan && settings.plan == true
        )
    }

    /// Request payload: only what the user chose, so the Mac keeps its defaults otherwise.
    public func requestSettings(_ settings: RemoteTaskSettings) -> JSONValue {
        let r = resolve(settings)
        var out: [String: JSONValue] = ["permissionMode": .string(r.permissionMode), "plan": .bool(r.plan)]
        if !r.model.isEmpty { out["model"] = .string(r.model) }
        if settings.effort != nil, let effort = r.effort { out["effort"] = .string(effort) }
        if r.fastAvailable { out["fast"] = .bool(r.fast) }
        return .object(out)
    }
}

public struct DiffFile: Decodable, Equatable, Sendable {
    public struct Line: Decodable, Equatable, Sendable {
        /// add, del, ctx, hunk
        public let type: String
        public let oldNo: Int?
        public let newNo: Int?
        public let text: String

        public init(type: String, oldNo: Int?, newNo: Int?, text: String) {
            self.type = type
            self.oldNo = oldNo
            self.newNo = newNo
            self.text = text
        }
    }
    public let path: String
    public let additions: Int
    public let deletions: Int
    public let lines: [Line]
}

/// A permission request split into its main body and small facts.
public struct RequestDescription: Decodable, Equatable, Sendable {
    public let label: String
    public let body: String
    public let fields: [[String]]
    public let summary: String
}

/// The composer's "/" and "$" menu (composerMenu in apps/ios/core/composer.ts).
public struct ComposerMenu: Decodable, Equatable, Sendable {
    public struct Item: Decodable, Equatable, Identifiable, Sendable {
        public let id: String
        public let kind: String
        public let title: String
        public let detail: String?
        /// "/compact" for a command, the scope ("Project") for a skill.
        public let meta: String
        /// A slash-menu glyph name for commands; "skill" or "plugin" for skills.
        public let glyph: String
        /// The draft after picking this item.
        public let draft: String
        /// Send the new draft right away.
        public let submit: Bool
        /// Handled by the app: "plan" turns on Plan first, "model" opens the picker.
        public let action: String?
    }
    public struct Group: Decodable, Equatable, Identifiable, Sendable {
        public let id: String
        public let label: String?
        public let items: [Item]
    }
    public let title: String
    public let emptyMessage: String
    public let groups: [Group]
}
