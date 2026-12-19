import AegisKit
import SwiftUI

// Phone rendering of the desktop work trace. Data and wording come from the
// shared desktop helpers (via AegisKit.CoreScript); only presentation is here,
// and it follows the desktop's: every step is one TraceLine (kind icon, title,
// meta, trailing glyph), and what belongs to a step hangs under it on a guide
// line (src/ui/components/TraceLine.tsx, AssistantWorkstream.tsx).

/// SF Symbols for the desktop's stage icons (AssistantWorkstream StageKindIcon).
func stageSymbol(_ kind: String?) -> String {
    switch kind {
    case "edit": return "plus.forwardslash.minus"
    case "command": return "apple.terminal"
    case "approval": return "exclamationmark.shield"
    case "error": return "xmark.circle"
    case "web": return "globe"
    case "memory": return "brain"
    case "computer_use": return "display"
    case "other": return "powerplug"
    default: return "doc.text.magnifyingglass"
    }
}

enum TraceStyle {
    /// Every line of the trace has one text size, the desktop's.
    static let size: CGFloat = 12
    static var font: Font { .app(size) }
    /// The guide line children hang on, at the centre of their parent's icon.
    static let guide = Color.text1.opacity(0.1)
}

/// Status tints of a line, as on the desktop: `active` lifts the title while a step
/// runs or waits, `waiting` colors the icon and the meta amber, `error` the icon red.
enum TraceTone { case normal, active, waiting, error }

/// One step in an agent trace: icon, title, meta, trailing glyph. The icon is always
/// there, so every title shares one left edge.
struct TraceLine<Meta: View, Trail: View>: View {
    let icon: String
    let title: String
    var tone: TraceTone = .normal
    var shimmer = false
    @ViewBuilder var meta: Meta
    @ViewBuilder var trail: Trail

    var body: some View {
        HStack(spacing: 6) {
            Image(systemName: icon)
                .font(.app(12))
                .foregroundStyle(tone == .waiting ? Color.warn : tone == .error ? Color.danger : Color.text3.opacity(0.75))
                .frame(width: 15, height: 15)
            Text(title)
                .lineLimit(1)
                .foregroundStyle(tone == .active || tone == .waiting ? Color.text2 : Color.text3)
                .shimmer(shimmer)
            meta
                .foregroundStyle(tone == .waiting ? Color.warn : Color.text3)
                .monospacedDigit()
                .lineLimit(1)
                .layoutPriority(1)
            trail
                .font(.app(10, weight: .semibold))
                .foregroundStyle(Color.text3.opacity(0.65))
        }
        .font(TraceStyle.font)
        .padding(.vertical, 3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(Rectangle())
    }
}

struct TraceChevron: View {
    let open: Bool
    var body: some View { Image(systemName: "chevron.right").rotationEffect(.degrees(open ? 90 : 0)) }
}

/// Children and details of a line: indented to its title, under a guide at the icon's centre.
struct TraceNest<Content: View>: View {
    @ViewBuilder var content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: 1) { content }
            .padding(.leading, 21)
            .overlay(alignment: .leading) { Rectangle().fill(TraceStyle.guide).frame(width: 1).padding(.leading, 7) }
    }
}

/// A line of trace text that opens what is under it: the turn's "Worked for 1m 12s".
/// Not a TraceLine: it has no icon, as on the desktop.
private struct TraceToggle: View {
    let label: String
    @Binding var open: Bool

    var body: some View {
        Button {
            withAnimation(.snappy(duration: 0.25)) { open.toggle() }
        } label: {
            HStack(spacing: 6) {
                Text(label).lineLimit(1)
                TraceChevron(open: open).font(.app(10, weight: .semibold)).foregroundStyle(Color.text3.opacity(0.65))
            }
            .font(TraceStyle.font)
            .foregroundStyle(Color.text3)
            .padding(.vertical, 3)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityValue(open ? "Expanded" : "Collapsed")
    }
}

/// Turn-level disclosure ("Worked for 1m 12s"), and a running turn folded as the
/// desktop folds it: the agent's latest note, what waits on the person and its
/// workflows stay in view, the steps between them are fold lines saying what they
/// came to, and one line under them says what the agent is doing now.
struct WorkBlockView: View {
    let work: WorkBlock
    /// The chat this turn is in; a workflow board's decisions go to its Mac.
    let chatId: String
    /// Only a tap sets this; otherwise it follows the default, which collapses the
    /// trace once the turn finishes (as on the desktop).
    @State private var choice: Bool?
    /// A running turn's steps were opened; "Hide activity" folds them again.
    @State private var liveOpen = false
    private var open: Bool { choice ?? work.defaultExpanded }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if let label = work.label {
                TraceToggle(label: label, open: Binding { open } set: { choice = $0 })
            }
            if let stopped = work.stoppedLabel {
                VStack(alignment: .leading, spacing: 8) {
                    Text(stopped).font(TraceStyle.font).foregroundStyle(Color.text3)
                    Rectangle().fill(Color.hair).frame(height: 0.5)
                }
            }
            if let folded = work.folded {
                VStack(alignment: .leading, spacing: 8) {
                    if liveOpen {
                        TraceToggle(label: "Hide activity", open: $liveOpen)
                        ForEach(work.groups) { group in row(group) }
                    } else {
                        ForEach(folded) { group in row(group) }
                    }
                    if let status = work.status { TurnStatusLine(status: status) }
                }
            } else if work.label == nil || open {
                VStack(alignment: .leading, spacing: 8) {
                    ForEach(work.groups) { group in row(group) }
                    if work.working {
                        Text("Working").font(TraceStyle.font).shimmer()
                    }
                }
                .transition(.opacity)
            }
            // A folded turn keeps its workflows in view: they are part of the answer.
            ForEach(work.pinned) { board in WorkflowBoardView(board: board, chatId: chatId) }
            // And what Aegis did with tasks and waits: chips and lines of their own.
            ForEach(work.actions) { group in row(group) }
        }
        .animation(.snappy(duration: 0.25), value: work.defaultExpanded)
        // Its steps' pictures come from this chat's history on the Mac.
        .environment(\.traceSessionId, chatId)
    }

    @ViewBuilder private func row(_ group: AegisKit.WorkGroup) -> some View {
        switch group {
        case .note(_, let markdown, let streaming):
            // What the agent says between its steps, a size under its answer.
            MarkdownView(text: markdown, streaming: streaming, size: 15)
        case .workflow(_, let board):
            WorkflowBoardView(board: board, chatId: chatId)
        case .thinking(_, let label, let active, let text, let interrupted):
            ThinkingRow(label: label, active: active, text: text, interrupted: interrupted)
        case .botAction(let action):
            BotActionView(action: action, chatId: chatId)
        case .fold(_, let summary):
            // Opening one opens the whole trace, as on the desktop.
            TraceToggle(label: summary, open: $liveOpen)
        case .compaction(_, let inProgress, let label):
            HStack(spacing: 6) {
                if inProgress { ProgressView().controlSize(.mini) }
                Text(label)
            }
            .font(TraceStyle.font).foregroundStyle(Color.text3)
        case .stages(let stageGroup):
            StageGroupView(group: stageGroup)
        }
    }
}

/// What a running turn is doing now: a spinner, or a shield while it waits on an approval.
private struct TurnStatusLine: View {
    let status: WorkBlock.Status

    var body: some View {
        HStack(spacing: 6) {
            if status.waiting {
                Image(systemName: "exclamationmark.shield").font(.app(12))
            } else {
                ProgressView().controlSize(.mini)
            }
            Text(status.label).lineLimit(1).shimmer(!status.waiting)
        }
        .font(TraceStyle.font)
        .foregroundStyle(status.waiting ? Color.warn : Color.text2)
        .padding(.vertical, 3)
        .accessibilityElement(children: .combine)
    }
}

private struct ThinkingRow: View {
    let label: String
    let active: Bool
    let text: String
    var interrupted = false
    @State private var open = false

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Button {
                withAnimation(.snappy(duration: 0.25)) { open.toggle() }
            } label: {
                TraceLine(icon: "lightbulb", title: label, tone: active ? .active : .normal, shimmer: active) {
                    if interrupted { Text("Interrupted") }
                } trail: {
                    TraceChevron(open: open)
                }
            }
            .buttonStyle(.plain)
            .accessibilityValue(open ? "Expanded" : "Collapsed")
            if open {
                TraceNest {
                    Text(text)
                        .font(TraceStyle.font)
                        .foregroundStyle(Color.text2)
                        .lineSpacing(3)
                        .textSelection(.enabled)
                }
            }
        }
    }
}

private struct StageGroupView: View {
    let group: StageGroup
    @State private var choice: Bool?
    private var open: Bool { choice ?? group.defaultOpen }

    var body: some View {
        VStack(alignment: .leading, spacing: 1) {
            if group.showHeader {
                Button {
                    withAnimation(.snappy(duration: 0.25)) { choice = !open }
                } label: {
                    TraceLine(icon: group.thinking ? "lightbulb" : stageSymbol(group.headerIcon), title: group.headerLabel,
                              tone: group.headerActive ? .active : .normal, shimmer: group.headerActive) {
                        if group.failed > 0 { Text("\(group.failed) failed").foregroundStyle(Color.danger) }
                    } trail: {
                        TraceChevron(open: open)
                    }
                }
                .buttonStyle(.plain)
                .accessibilityValue(open ? "Expanded" : "Collapsed")
                if open { TraceNest { rows } }
            } else {
                rows
            }
            if !group.showHeader && group.thinking {
                Text("Thinking").font(TraceStyle.font).shimmer()
            }
        }
    }

    @ViewBuilder private var rows: some View {
        ForEach(group.stages) { stage in
            if stage.kind == .subagents { SubagentsView(stage: stage) } else { StageRow(stage: stage) }
        }
    }
}

struct TraceSessionKey: EnvironmentKey { static let defaultValue: String? = nil }
extension EnvironmentValues {
    /// The chat a trace is drawn in.
    var traceSessionId: String? {
        get { self[TraceSessionKey.self] }
        set { self[TraceSessionKey.self] = newValue }
    }
}

private struct StageRow: View {
    let stage: Stage
    @Environment(\.traceSessionId) private var sessionId
    @State private var choice: Bool?
    private var open: Bool { choice ?? stage.defaultOpen }

    private var tone: TraceTone {
        if stage.status == "waiting" { return .waiting }
        if stage.status == "pending" { return .active }
        return stage.status == "error" || stage.failed == true ? .error : .normal
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 1) {
            Button {
                withAnimation(.snappy(duration: 0.25)) { choice = !open }
            } label: {
                TraceLine(icon: stageSymbol(stage.icon), title: stage.title, tone: tone) {
                    // The desktop's order: how long it took, what it changed, what went wrong.
                    if let elapsed = stage.elapsed, !elapsed.isEmpty { Text(elapsed) }
                    if stage.icon == "edit", stage.addedLines + stage.removedLines > 0 {
                        DiffCounts(added: stage.addedLines, removed: stage.removedLines)
                    }
                    if let issue = stage.issue, !issue.isEmpty { Text(issue).foregroundStyle(Color.danger) }
                    if stage.status == "interrupted" { Text("Interrupted") }
                } trail: {
                    if stage.status == "pending" {
                        ProgressView().controlSize(.mini)
                    } else if stage.status == "interrupted" {
                        Image(systemName: "circle.dashed")
                    } else if stage.expandable && stage.status != "waiting" {
                        TraceChevron(open: open)
                    }
                }
            }
            .buttonStyle(.plain)
            .disabled(!stage.expandable)
            if open && stage.expandable {
                TraceNest {
                    VStack(alignment: .leading, spacing: 6) {
                        ForEach(stage.files) { file in
                            if file.patch != nil {
                                InlineEditDiff(stage: stage, file: file)
                            } else {
                                HStack(spacing: 8) {
                                    Text(file.name).font(.app(12, design: .monospaced)).lineLimit(1)
                                    if file.addedLines + file.removedLines > 0 { DiffCounts(added: file.addedLines, removed: file.removedLines) }
                                }
                                .foregroundStyle(Color.text2)
                            }
                        }
                        ForEach(stage.commands) { command in
                            OutputBlock(text: command.text, isError: command.isError)
                        }
                        if !stage.genericText.isEmpty { OutputBlock(text: stage.genericText, isError: false) }
                        // What the step's tools made or looked at, and Computer use screenshots.
                        if let images = stage.images, !images.isEmpty, let sessionId {
                            MessageAttachments(attachments: images, sessionId: sessionId, alignment: .leading)
                        }
                    }
                    .padding(.vertical, 4)
                }
            }
        }
    }
}

/// Desktop InlineEditDiff: the file's first changed lines under its name;
/// tapping opens the full diff of every file in the stage.
private struct InlineEditDiff: View {
    @Environment(AppModel.self) private var model
    let stage: Stage
    let file: Stage.File
    @State private var lines: [DiffFile.Line] = []
    @State private var hidden = 0
    private let limit = 8

    var body: some View {
        Button {
            Haptics.tap()
            Task { await model.openStageDiff(stage, file: file) }
        } label: {
            VStack(alignment: .leading, spacing: 0) {
                HStack(spacing: 8) {
                    Image(systemName: "doc.text").font(.app(12)).foregroundStyle(Color.text3)
                    Text(file.name).font(.app(12.5, weight: .medium, design: .monospaced)).foregroundStyle(Color.text1).lineLimit(1)
                    Spacer(minLength: 4)
                    DiffCounts(added: file.addedLines, removed: file.removedLines)
                    Image(systemName: "chevron.right").font(.app(10, weight: .semibold)).foregroundStyle(Color.text3)
                }
                .padding(.horizontal, 10).padding(.vertical, 8)
                if !lines.isEmpty {
                    Rectangle().fill(Color.hair).frame(height: 0.5)
                    VStack(alignment: .leading, spacing: 0) {
                        ForEach(Array(lines.enumerated()), id: \.offset) { _, line in
                            HStack(spacing: 0) {
                                Text(line.type == "add" ? "+" : line.type == "del" ? "−" : " ").frame(width: 16)
                                Text(line.text).lineLimit(1)
                            }
                            .font(.app(11.5, design: .monospaced))
                            .foregroundStyle(line.type == "add" ? Color.add : line.type == "del" ? Color.del : Color.text2)
                            .frame(maxWidth: .infinity, minHeight: 18, alignment: .leading)
                            .background(line.type == "add" ? Color.addBg : line.type == "del" ? Color.delBg : .clear)
                        }
                        if hidden > 0 {
                            Text("\(hidden) more \(hidden == 1 ? "line" : "lines")")
                                .font(.app(11.5)).foregroundStyle(Color.text3)
                                .padding(.horizontal, 10).padding(.vertical, 5)
                        }
                    }
                    .padding(.vertical, 4)
                }
            }
            .background(Color.code, in: .rect(cornerRadius: 12))
            .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Color.hair, lineWidth: 0.5))
            .contentShape(.rect(cornerRadius: 12))
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Open diff of \(file.name)")
        .task(id: file.diff) {
            guard let patch = file.patch else { return }
            // Changed lines with one line of context, like a hunk preview.
            let all = (await model.core.parsePatch(patch)).flatMap(\.lines).filter { $0.type != "hunk" }
            var keep = IndexSet()
            for (i, line) in all.enumerated() where line.type != "ctx" {
                keep.insert(integersIn: max(0, i - 1)...min(all.count - 1, i + 1))
            }
            var picked = keep.map { all[$0] }
            // Drop the indentation the shown lines share, so the change itself is visible.
            let indent = picked.filter { !$0.text.trimmingCharacters(in: .whitespaces).isEmpty }
                .map { $0.text.prefix { $0 == " " || $0 == "\t" }.count }.min() ?? 0
            if indent > 0 {
                picked = picked.map { DiffFile.Line(type: $0.type, oldNo: $0.oldNo, newNo: $0.newNo, text: String($0.text.dropFirst(min(indent, $0.text.count)))) }
            }
            lines = Array(picked.prefix(limit))
            hidden = max(0, picked.count - limit)
        }
    }
}

private struct OutputBlock: View {
    let text: String
    let isError: Bool

    var body: some View {
        ScrollView {
            Text(text)
                .font(.app(12, design: .monospaced))
                .foregroundStyle(isError ? Color.danger : Color.text1)
                .frame(maxWidth: .infinity, alignment: .leading)
                .textSelection(.enabled)
                .padding(.horizontal, 12).padding(.vertical, 10)
        }
        .frame(maxHeight: 220)
        .fixedSize(horizontal: false, vertical: true)
        .background(Color.code, in: .rect(cornerRadius: 12))
        .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Color.hair, lineWidth: 0.5))
    }
}

struct DiffCounts: View {
    let added: Int
    let removed: Int
    var body: some View {
        HStack(spacing: 4) {
            Text("+\(added)").foregroundStyle(Color.add)
            Text("−\(removed)").foregroundStyle(Color.del)
        }
        .font(.app(12.5, design: .monospaced))
        .fixedSize()
    }
}

/// Subagents: one is a line of the trace; several in parallel are a card of lines
/// under what they come to ("3 subagents in parallel · 2 done · 1 running").
private struct SubagentsView: View {
    let stage: Stage

    var body: some View {
        if let board = stage.board {
            VStack(alignment: .leading, spacing: 0) {
                HStack(spacing: 6) {
                    Image(systemName: "point.3.connected.trianglepath.dotted").font(.app(12)).foregroundStyle(Color.text3.opacity(0.75))
                        .frame(width: 15, height: 15)
                    Text(board.title).lineLimit(1).foregroundStyle(Color.text2)
                    Text(board.meta).lineLimit(1).monospacedDigit().foregroundStyle(Color.text3)
                    Spacer(minLength: 0)
                }
                .font(TraceStyle.font)
                .padding(.horizontal, 10).padding(.vertical, 6)
                .background(Color.fill2)
                ForEach(stage.lanes) { lane in
                    Divider().overlay(Color.hair)
                    LaneRow(lane: lane).padding(.horizontal, 10)
                }
            }
            .clipShape(.rect(cornerRadius: 12))
            .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Color.hair, lineWidth: 0.5))
            .padding(.vertical, 2)
        } else {
            ForEach(stage.lanes) { lane in LaneRow(lane: lane) }
        }
    }
}

/// One subagent, as a line: who runs it, what it was asked, its agent type, tool count
/// and time, and how it ended.
private struct LaneRow: View {
    let lane: Stage.Lane

    var body: some View {
        HStack(spacing: 6) {
            Group {
                if let provider = lane.provider { ProviderGlyph(provider: provider, size: 13) } else {
                    Image(systemName: "cpu").font(.app(12))
                }
            }
            .foregroundStyle(Color.text3.opacity(0.75))
            .frame(width: 15, height: 15)
            Text(lane.label).lineLimit(1).foregroundStyle(lane.status == "running" ? Color.text2 : Color.text3)
            Group {
                if let meta = lane.meta, !meta.isEmpty { Text(meta) }
                if lane.status == "failed" { Text("Failed").foregroundStyle(Color.danger) }
                if lane.status == "interrupted" { Text("Interrupted") }
            }
            .foregroundStyle(Color.text3).monospacedDigit().lineLimit(1).layoutPriority(1)
            if lane.status == "running" { ProgressView().controlSize(.mini) }
        }
        .font(TraceStyle.font)
        .padding(.vertical, 3)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}
