import Foundation
import Testing
@testable import AegisKit

@Suite struct BotModelTests {
    private func snapshot(_ list: String) throws -> RemoteSnapshot {
        let json = #"{"protocol":"aegis.remote.v1","hostBootId":"b","machineName":"Mac","environment":"fixture","serverTime":1,"revision":"r","projects":[],"permissions":[],"# + list + "}"
        return try JSONDecoder().decode(RemoteSnapshot.self, from: Data(json.utf8))
    }

    private func session(_ id: String, botId: String? = nil, state: String? = nil, status: String = "idle", at: Int = 1) -> String {
        let owner = botId.map { #","botId":"\#($0)""# } ?? ""
        let stands = state.map { #","state":"\#($0)""# } ?? ""
        return #"{"id":"\#(id)","projectId":"p","title":"\#(id)","provider":"claude","status":"\#(status)","updatedAt":\#(at),"runId":null\#(owner)\#(stands)}"#
    }

    @Test func olderMacsListEveryTaskAsNobodys() throws {
        let old = try snapshot(#""sessions":[\#(session("a")),\#(session("b"))]"#)
        #expect(old.bots == nil && old.mainBotSessionId == nil)
        #expect(old.sessions.allSatisfy { $0.botId == nil })
        #expect(old.unownedSessions.map(\.id) == ["a", "b"])
    }

    @Test func tasksHangUnderTheirBot() throws {
        let sessions = [session("aegis"), session("bob"), session("given", botId: "bot-bob"), session("free"), session("stray", botId: "gone")]
        let state = try snapshot(#""sessions":[\#(sessions.joined(separator: ","))],"mainBotSessionId":"aegis","future":1,"#
            + #""bots":[{"id":"bot-bob","sessionId":"bob","name":"Bob","role":"Developer","avatarShape":"squircle","avatarColor":"blue","future":true}]"#)
        let bob = try #require(state.bots?.first)
        #expect(bob.name == "Bob" && bob.role == "Developer" && bob.avatarShape == "squircle" && bob.avatarColor == "blue")
        #expect(state.bot(ofConversation: "bob") == bob && state.bot(ofConversation: "given") == nil)
        #expect(state.tasks(of: bob).map(\.id) == ["given"])
        // A task naming a bot the Mac did not list stays in sight.
        #expect(state.unownedSessions.map(\.id) == ["free", "stray"])
    }

    @Test func aMacWithoutBotsSaysSo() throws {
        let state = try snapshot(#""sessions":[\#(session("a"))],"bots":[]"#)
        #expect(state.bots == [])
        #expect(state.unownedSessions.map(\.id) == ["a"])
    }

    @Test func sidebarListsWorkStillGoingUnderItsBot() throws {
        let sessions = [
            session("aegis", state: "completed"), session("bob", state: "completed"),
            session("old", botId: "bot-bob", state: "review", at: 5), session("new", botId: "bot-bob", status: "running", at: 9),
            session("done", botId: "bot-bob", state: "completed", at: 20), session("asks", botId: "bot-bob", state: "running", at: 7),
            session("free", state: "review", at: 3), session("free-done", state: "completed", at: 30), session("failed", status: "error", at: 2),
            session("later", state: "future-state", at: 40),
        ]
        let permission = #"{"requestId":"r","sessionId":"asks","runId":"u","toolName":"Bash","detail":"{}","canApprove":true}"#
        let json = #"{"protocol":"aegis.remote.v1","hostBootId":"b","machineName":"Mac","environment":"fixture","serverTime":1,"revision":"r","projects":[],"permissions":[\#(permission)],"sessions":[\#(sessions.joined(separator: ","))],"mainBotSessionId":"aegis","bots":[{"id":"bot-bob","sessionId":"bob","name":"Bob","role":"Developer","avatarShape":"squircle","avatarColor":"blue"}]}"#
        let list = try JSONDecoder().decode(RemoteSnapshot.self, from: Data(json.utf8)).sidebar
        #expect(list.mainBot?.id == "aegis" && list.mainBot?.state == .completed)
        let bob = try #require(list.bots?.first)
        // The one that changed last first; finished work has left the list.
        #expect(bob.tasks.map(\.id) == ["new", "asks", "old"])
        // An approval waiting here outranks what the desktop last said.
        #expect(bob.tasks.map(\.state) == [.running, .needsInput, .review])
        #expect(bob.isWaiting && bob.isWorking && bob.conversation.state == .completed)
        // A state this build does not know is no state, and neither is a failure the desktop said nothing of.
        #expect(list.active.map(\.id) == ["free"])
        #expect(list.waitingCount == 1)
    }

    @Test func olderMacsListNoBots() throws {
        let list = try snapshot(#""sessions":[\#(session("a", status: "running")),\#(session("b"))]"#).sidebar
        #expect(list.bots == nil && list.mainBot == nil)
        #expect(list.active.map(\.id) == ["a"])
    }

    @Test func agesAreOneShortWord() {
        let now = Date(timeIntervalSince1970: 10_000_000)
        func age(_ seconds: Double) -> String { shortAge((now.timeIntervalSince1970 - seconds) * 1000, now: now) }
        #expect([age(5), age(125), age(3 * 3600), age(2 * 86400), age(21 * 86400), age(100 * 86400), age(800 * 86400)] == ["now", "2m", "3h", "2d", "3w", "3mo", "2y"])
    }

    @Test func eventsCarryBots() throws {
        let json = #"{"type":"event","seq":1,"state":{"projects":[],"permissions":[],"sessions":[\#(session("t", botId: "x"))],"mainBotSessionId":"aegis","bots":[{"id":"x","sessionId":"s","name":"Ivy","role":"","avatarShape":"cat","avatarColor":"moss"}]}}"#
        let event = try JSONDecoder().decode(RemoteEvent.self, from: Data(json.utf8))
        #expect(event.state?.bots?.first?.name == "Ivy")
        #expect(event.state?.mainBotSessionId == "aegis")
        #expect(event.state?.sessions.first?.botId == "x")
    }
}
