import AegisKit
import SwiftUI

// What the Aegis conversation (the main bot) and a bot's own conversation draw
// differently from a task's, as on the desktop (src/ui/components/main-bot):
// a task Aegis started is a chip, what it did with a task or a wait is a line
// of its own, and a rule names the day.

/// A dot for how a task stands, after its name on a line.
private struct TaskDot: View {
    let state: TaskState?
    let failed: Bool

    var body: some View {
        if failed {
            Circle().fill(Color.danger).frame(width: 6, height: 6)
        } else if state == .needsInput {
            Circle().fill(Color.warn).frame(width: 6, height: 6)
        } else if state == .running {
            Circle().fill(Color.online).frame(width: 6, height: 6)
        }
    }
}

/// Something the Aegis conversation did with a task or a wait: started one (a chip
/// with the task's live state), wrote to one, stopped or marked one, let a workflow
/// start, or set a wait. The task's title and state are read live from the list.
struct BotActionView: View {
    @Environment(AppModel.self) private var model
    let action: BotAction
    /// The Aegis conversation this is in: its Mac's waits and bots are looked up by it.
    let chatId: String

    private var session: RemoteSession? { action.sessionId.flatMap { model.session($0) } }
    private var title: String {
        if let live = session?.title, !live.isEmpty { return live }
        return action.name
    }
    private var number: String? { session?.numberLabel ?? action.number }
    private var state: TaskState? { session.flatMap { model.taskState(of: $0) } }
    private var pending: Bool { action.phase == "pending" }
    private var failed: Bool { action.phase == "failed" }
    /// The bot that does the task: the list knows, else the call's result named it.
    private var owner: RemoteBot? {
        if let session, let bot = model.bot(of: session), bot.sessionId != session.id { return bot }
        return action.bot.flatMap { model.bot(named: $0, in: chatId) }
    }

    var body: some View {
        switch action.action {
        case "start": start
        case "message": message
        case "wait", "unwait": wait
        default: line
        }
    }

    private func open() {
        guard let session else { return }
        Haptics.tap()
        model.open(session: session.id)
    }

    // MARK: A task it started

    @ViewBuilder private var start: some View {
        if failed {
            TraceLine(icon: "exclamationmark.triangle", title: "Task not started" + (action.reason.map { ": \($0)" } ?? "."), tone: .error) {
                EmptyView()
            } trail: {
                EmptyView()
            }
        } else {
            Button(action: open) {
                HStack(spacing: 8) {
                    if pending {
                        ProgressView().controlSize(.small).frame(width: 20, height: 20)
                    } else {
                        TaskStateIcon(state: state)
                    }
                    Text(title).lineLimit(1).foregroundStyle(Color.text1)
                    if let number { Text(number).foregroundStyle(Color.text3).monospacedDigit() }
                    Spacer(minLength: 6)
                    doer
                }
                .font(.app(14))
                .padding(.horizontal, 12)
                .frame(minHeight: 40)
                .background(Color.fill2, in: .rect(cornerRadius: 12))
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .disabled(session == nil)
            .accessibilityLabel([title, number ?? "", pending ? "starting" : state?.label ?? ""].filter { !$0.isEmpty }.joined(separator: ", "))
        }
    }

    /// Who has it: it waits on the person, or the bot that does it, or the agent.
    @ViewBuilder private var doer: some View {
        if pending {
            Text("Starting").foregroundStyle(Color.text3)
        } else if state == .needsInput {
            Text("Needs you").foregroundStyle(Color.warn)
        } else if let owner {
            HStack(spacing: 5) {
                BotFace(shape: owner.avatarShape, color: owner.avatarColor, size: 16)
                Text(owner.name).lineLimit(1)
            }
            .foregroundStyle(Color.text2)
        } else if let name = action.bot ?? action.agent ?? session.map({ providerLabel($0.provider) }) {
            Text(name).lineLimit(1).foregroundStyle(Color.text3)
        }
    }

    // MARK: A message it sent

    private var message: some View {
        VStack(spacing: 2) {
            Button(action: open) {
                HStack(spacing: 6) {
                    BotFace(shape: "circle", color: "black", size: 14)
                    Text("Aegis").foregroundStyle(Color.text2)
                    Text(action.verb).foregroundStyle(failed ? Color.danger : Color.text3)
                    if let owner {
                        BotFace(shape: owner.avatarShape, color: owner.avatarColor, size: 14)
                        Text(owner.name).lineLimit(1).foregroundStyle(Color.text2)
                    } else {
                        Text(title).lineLimit(1).foregroundStyle(Color.text2)
                        if let number { Text(number).monospacedDigit() }
                    }
                    if !failed && !pending { TaskDot(state: state, failed: session?.isFailed == true) }
                }
                .font(TraceStyle.font)
                .foregroundStyle(Color.text3)
                .padding(.vertical, 3)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .disabled(session == nil || failed)
            if failed, let reason = action.reason, !reason.isEmpty {
                Text(reason).font(TraceStyle.font).foregroundStyle(Color.danger).lineLimit(2).multilineTextAlignment(.center)
            }
        }
        .frame(maxWidth: .infinity)
        .accessibilityElement(children: .combine)
    }

    // MARK: Stopped, marked, a workflow started or called off

    private var symbol: String {
        switch action.icon {
        case "stop": "stop"
        case "play": "play"
        case "review": "eye"
        case "done": "checkmark.circle"
        case "cancel": "xmark"
        case "warning": "exclamationmark.triangle"
        case "check": "checkmark"
        default: "circle"
        }
    }

    private var line: some View {
        Button(action: open) {
            TraceLine(icon: symbol, title: action.verb + " " + title, tone: failed ? .error : .normal) {
                if let number { Text(number) }
                if !action.meta.isEmpty { Text(action.meta) }
                // A workflow it let start: how the task stands now.
                if action.action == "workflow", action.icon == "play", !failed, !pending { TaskDot(state: state, failed: session?.isFailed == true) }
            } trail: {
                if pending { ProgressView().controlSize(.mini) }
            }
        }
        .buttonStyle(.plain)
        .disabled(session == nil || failed)
    }

    // MARK: A wait

    private var wait: some View {
        let live = action.waitId.flatMap { model.wait($0, in: chatId) }
        let waiting = live?.isWaiting ?? true
        // Once the Mac says how the wait stands, the line follows it.
        let verb = action.waitId == nil ? action.verb : waiting ? "Waiting for" : "Waited for"
        let kind = live?.kind ?? action.waitKind
        let icon = action.waitId == nil && action.icon != "clock" ? symbol : kind == "pr" ? "arrow.triangle.pull" : kind == "run" ? "play.circle" : "clock"
        return TraceLine(icon: icon, title: verb + " " + (live?.label ?? action.name), tone: failed ? .error : .normal) {
            if let live {
                if let fact = WaitFacts.meta(of: live) {
                    Text(fact).foregroundStyle(live.isWaiting && live.problem != nil ? Color.warn : Color.text3)
                }
            } else if !action.meta.isEmpty {
                Text(action.meta)
            }
        } trail: {
            if pending { ProgressView().controlSize(.mini) }
        }
    }
}

enum WaitFacts {
    /// What a wait's line says after its name: how it ended, what is wrong, when it is due, or how things stand.
    static func meta(of wait: RemoteWait) -> String? {
        if !wait.isWaiting {
            if wait.status == "cancelled" { return "cancelled" }
            if wait.status == "expired" { return "expired" }
            return wait.ended?.summary
        }
        if let problem = wait.problem, !problem.isEmpty { return problem }
        if wait.kind == "time" { return wait.by.map(moment) }
        return wait.stands
    }

    static func moment(_ ms: Double) -> String {
        let date = Date(timeIntervalSince1970: ms / 1000)
        return Calendar.current.isDateInToday(date)
            ? date.formatted(date: .omitted, time: .shortened)
            : date.formatted(.dateTime.month(.abbreviated).day().hour().minute())
    }
}

/// Waits that ended and brought Aegis back: one line each, with how it ended; what
/// Aegis read from GitHub opens under it.
struct WaitOverView: View {
    @Environment(AppModel.self) private var model
    let labels: [String]
    let chatId: String
    @State private var open: Set<String> = []

    var body: some View {
        VStack(alignment: .leading, spacing: 1) {
            ForEach(labels, id: \.self) { label in
                let wait = model.endedWait(labelled: label, in: chatId)
                let facts = wait?.facts ?? []
                Button {
                    guard !facts.isEmpty else { return }
                    withAnimation(.snappy(duration: 0.25)) {
                        if open.contains(label) { open.remove(label) } else { open.insert(label) }
                    }
                } label: {
                    TraceLine(icon: "bell", title: "Wait over " + label) {
                        if let summary = wait?.ended?.summary { Text(summary) }
                    } trail: {
                        if !facts.isEmpty { TraceChevron(open: open.contains(label)) }
                    }
                }
                .buttonStyle(.plain)
                .disabled(facts.isEmpty)
                if open.contains(label), !facts.isEmpty {
                    TraceNest {
                        if let readAt = wait?.readAt {
                            Text("Read from GitHub at " + WaitFacts.moment(readAt)).foregroundStyle(Color.text3)
                        }
                        ForEach(facts, id: \.self) { fact in Text(fact).foregroundStyle(Color.text2) }
                    }
                    .font(TraceStyle.font)
                }
            }
        }
    }
}

/// When the rows below were written: a plain rule with the day and the time in its middle.
struct DayDividerView: View {
    let label: String
    let first: Bool

    var body: some View {
        HStack(spacing: 14) {
            Rectangle().fill(Color.hair).frame(height: 0.5)
            Text(label).font(.app(12)).foregroundStyle(Color.text3).monospacedDigit().fixedSize()
            Rectangle().fill(Color.hair).frame(height: 0.5)
        }
        .padding(.top, first ? 0 : 10)
        .padding(.bottom, 2)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
    }
}

/// "Aegis gave Bob this task", above the first message of a task a bot was given.
struct TaskGiverLine: View {
    let giver: String
    let bot: RemoteBot

    var body: some View {
        HStack(spacing: 5) {
            Text(giver).fontWeight(.medium).foregroundStyle(Color.text2).lineLimit(1)
            Text("gave \(bot.name) this task").lineLimit(1)
        }
        .font(.app(12))
        .foregroundStyle(Color.text3)
        .frame(maxWidth: .infinity, alignment: .trailing)
        .padding(.trailing, 6)
    }
}
