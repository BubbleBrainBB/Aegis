import Foundation
import Testing
@testable import AegisKit

/// Runs RemoteClient against scripts/remote/fixture.mjs: the desktop gateway and
/// relay with a deterministic fake runtime (needs `npm run transpile:electron`).
@Suite(.serialized) @MainActor struct ClientEndToEndTests {
    private func waitUntil(_ timeout: TimeInterval = 20, _ condition: () -> Bool) async throws {
        let deadline = Date().addingTimeInterval(timeout)
        while !condition() {
            guard Date() < deadline else { throw AegisError.message("timed out") }
            try await Task.sleep(for: .milliseconds(50))
        }
    }

    @Test func keychainTakesAPairingPerMac() {
        #expect(KeychainStore.isAllowed("pairing"))
        #expect(KeychainStore.isAllowed("pairing-" + UUID().uuidString.lowercased()))
        #expect(KeychainStore.isAllowed("identity"))
        #expect(!KeychainStore.isAllowed("anything-else"))
    }

    @Test func twoMacsKeepTheirOwnPairingAndJournal() async throws {
        let ports = (0..<2).map { _ in Int.random(in: 20000...40000) }
        let offers = ports.map { FileManager.default.temporaryDirectory.appendingPathComponent("aegis-offer-\($0).txt") }
        let fixtures = try zip(ports, offers).map { port, offer in
            try NodeProcess(["scripts/remote/fixture.mjs"], environment: [
                "AEGIS_FIXTURE_PORT": String(port), "AEGIS_FIXTURE_OFFER": offer.path,
            ])
        }
        for fixture in fixtures { _ = try await fixture.line(containing: "Isolated UI fixture ready") }

        let files = FileStore(directory: FileManager.default.temporaryDirectory.appendingPathComponent("aegis-two-\(UUID().uuidString)"))
        let secrets = MemoryStore()
        let first = RemoteClient(environment: .fixture, secrets: secrets, files: files)
        let second = RemoteClient(environment: .fixture, slot: "second", secrets: secrets, files: files)
        try await first.pair(try String(contentsOf: offers[0], encoding: .utf8))
        try await second.pair(try String(contentsOf: offers[1], encoding: .utf8))
        try await waitUntil { first.connection == .connected && second.connection == .connected && first.snapshot != nil && second.snapshot != nil }
        #expect(first.pairing?.hostPeerId != second.pairing?.hostPeerId)
        #expect(first.peerId == second.peerId) // one phone, one identity

        // A command goes to one Mac and stays in that Mac's journal.
        let sent = try await second.mutate(["method": "send", "sessionId": "stream", "prompt": "Only on the second"])
        #expect(sent.state == .completed)
        #expect(!second.operations.isEmpty)
        #expect(first.operations.isEmpty)

        // Started again, each finds its own Mac.
        let restoredFirst = RemoteClient(environment: .fixture, secrets: secrets, files: files)
        let restoredSecond = RemoteClient(environment: .fixture, slot: "second", secrets: secrets, files: files)
        await first.disconnect()
        await second.disconnect()
        await restoredFirst.start()
        await restoredSecond.start()
        try await waitUntil { restoredFirst.connection == .connected && restoredSecond.connection == .connected }
        #expect(restoredFirst.pairing?.hostPeerId == first.pairing?.hostPeerId)
        #expect(restoredSecond.pairing?.hostPeerId == second.pairing?.hostPeerId)
        #expect(restoredFirst.operations.isEmpty)

        // Forgetting one leaves the other.
        await restoredSecond.disconnect(forget: true)
        #expect(restoredSecond.pairing == nil)
        #expect(restoredFirst.connection == .connected)
        await restoredFirst.disconnect()
    }

    @Test func pairsReadsAndMutatesAgainstFixtureHost() async throws {
        let port = Int.random(in: 20000...40000)
        let offerFile = FileManager.default.temporaryDirectory.appendingPathComponent("aegis-offer-\(port).txt")
        let fixture = try NodeProcess(["scripts/remote/fixture.mjs"], environment: [
            "AEGIS_FIXTURE_PORT": String(port), "AEGIS_FIXTURE_OFFER": offerFile.path,
        ])
        _ = try await fixture.line(containing: "Isolated UI fixture ready")
        let offer = try String(contentsOf: offerFile, encoding: .utf8)

        let files = FileStore(directory: FileManager.default.temporaryDirectory.appendingPathComponent("aegis-e2e-\(port)"))
        let secrets = MemoryStore()
        let client = RemoteClient(environment: .fixture, secrets: secrets, files: files)
        try await client.pair(offer)
        try await waitUntil { client.connection == .connected && client.snapshot != nil && client.agentOptions != nil }

        let snapshot = try #require(client.snapshot)
        #expect(snapshot.environment == .fixture)
        #expect(snapshot.projects.map(\.id) == ["project", "site", "aegis"])
        // The Aegis conversation's folder is listed, so its session has a place, but it is no project.
        #expect(snapshot.projects.filter(\.isProject).map(\.id) == ["project", "site"])
        #expect(snapshot.sidebar.active.contains { $0.id == "stream" && $0.state == .review })
        #expect(!snapshot.sidebar.active.contains { $0.id == "long" })
        // The Mac's theme accent arrives with the list.
        #expect(snapshot.accent == RemoteAccent(light: "#cc7d5e", dark: "#cc7d5e"))
        #expect(RemoteAccent.rgb("#cc7d5e") == 0xcc7d5e && RemoteAccent.rgb("cc7d5e") == nil)
        // Bots: the Mac's bots and whose each task is arrive with the list.
        let bob = try #require(snapshot.bots?.first)
        #expect(bob.name == "Bob" && bob.sessionId == "bob" && snapshot.bots?.count == 1)
        #expect(snapshot.mainBotSessionId == "aegis")
        #expect(Set(snapshot.tasks(of: bob).map(\.id)) == ["tests", "deps"])
        #expect(!snapshot.unownedSessions.contains { ["aegis", "bob", "tests", "deps"].contains($0.id) })
        #expect(snapshot.unownedSessions.contains { $0.id == "stream" })
        // What the Aegis conversation draws: its waits, the tasks whose workflow waits to start,
        // who gave a bot its task, and task numbers.
        #expect(snapshot.waits?.map(\.id) == ["w1"] && snapshot.waits?.first?.ended?.summary == "checks passed")
        #expect(snapshot.workflowCards == ["wf-plan"])
        let given = try #require(snapshot.session("tests"))
        #expect(given.giver == "Aegis" && given.numberLabel == "#131")
        #expect(snapshot.sessions.contains { $0.id == "stream" && $0.handoffSourceProvider == "claude" })
        #expect(client.pairing?.invite == nil) // claimed invites are dropped after auth
        #expect(try secrets.get("identity") != nil)

        // History for a session.
        client.select("design")
        try await waitUntil { client.messagesBySession["design"]?.messages.isEmpty == false }

        // Paired through the relay, the client moves to the Mac's direct listener.
        try await waitUntil { client.transport == .direct }
        #expect(client.connection == .connected)

        // A file attached to a message: its picture, and the file itself in chunks.
        let preview = try await client.attachmentPreview(sessionId: "media", attachmentId: "att-signin.png")
        #expect((preview?.count ?? 0) > 0)
        let pdf = FileManager.default.temporaryDirectory.appendingPathComponent("aegis-e2e-\(port)-checklist.pdf")
        var reported: [Double] = []
        try await client.downloadAttachment(sessionId: "media", attachmentId: "att-checklist.pdf", to: pdf) { reported.append($0) }
        let bytes = try Data(contentsOf: pdf)
        #expect(String(decoding: bytes.prefix(8), as: UTF8.self) == "%PDF-1.4")
        #expect(reported.last == 1)
        await #expect(throws: (any Error).self) {
            try await client.downloadAttachment(sessionId: "media", attachmentId: "att-nope", to: pdf) { _ in }
        }
        // Pages: the list, pinned first, and a page's whole Markdown.
        let pages = try await client.pages()
        #expect(pages.first?.id == "pg-release" && pages.first?.pinned == true)
        #expect(pages.contains { $0.id == "pg-strip" && $0.parentId == "pg-duo" })
        let page = try await client.page("pg-duo")
        #expect(page.reviewing && page.editedBy == "claude")
        #expect(page.markdown.hasPrefix("# iPhone Duo layout rules") && page.markdown.contains("3. The fold is a band"))
        // Its picture, drawn by the Mac, and the picture itself; another page's media is refused.
        let shotThumb = try await client.pageMediaPreview(pageId: "pg-duo", path: "<pg-duo.assets/strip shot.png>")
        #expect(shotThumb?.starts(with: [0xff, 0xd8]) == true)
        let shot = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".png")
        try await client.downloadPageMedia(pageId: "pg-duo", path: "pg-duo.assets/strip%20shot.png", to: shot) { _ in }
        #expect(try Data(contentsOf: shot).starts(with: [0x89, 0x50, 0x4e, 0x47]))
        await #expect(throws: (any Error).self) {
            try await client.pageMediaPreview(pageId: "pg-release", path: "pg-duo.assets/strip shot.png")
        }

        // Designs: the list, a design's boards and threads, a board drawn by the Mac, and a reply.
        let designs = try await client.designs()
        #expect(designs.first?.id == "des-duo" && designs.first?.coverBoardId == "b-home")
        let design = try await client.design("des-duo")
        #expect(design.boards.map(\.id) == ["b-home", "b-pages", "b-wide"] && design.pages.count == 2)
        let picture = try await client.designImage(documentId: "des-duo", boardId: "b-home", full: true)
        #expect(picture.starts(with: [0x89, 0x50, 0x4e, 0x47]))
        let thread = try await client.designComment(documentId: "des-duo", boardId: "b-home", commentId: "dc-1", text: "Looks right now")
        #expect(thread.messages.last?.text == "Looks right now" && thread.messages.count == 3)

        // A file of several chunks, fetched a few at a time and put back in order.
        let log = FileManager.default.temporaryDirectory.appendingPathComponent("aegis-e2e-\(port)-build.log")
        try await client.downloadAttachment(sessionId: "media", attachmentId: "att-build.log", to: log) { _ in }
        let lines = try String(contentsOf: log, encoding: .utf8).split(separator: "\n")
        #expect(lines.count == 12000)
        #expect(lines.enumerated().allSatisfy { $0.element == "line \(String(format: "%05d", $0.offset + 1)) of the build log" })

        // A reply streams in as pushed events: live text first, then the committed message.
        client.select("stream")
        try await waitUntil { client.messagesBySession["stream"]?.messages.isEmpty == false }
        let followUp = try await client.mutate(["method": "send", "sessionId": "stream", "prompt": "One more thing"])
        #expect(followUp.state == .completed)
        var streamed: [String] = []
        try await waitUntil {
            if let live = client.messagesBySession["stream"]?.live, streamed.last != live { streamed.append(live) }
            return client.messagesBySession["stream"]?.messages.last?.text == "Got the follow-up. The test session is updated."
        }
        #expect(!streamed.isEmpty && "Got the follow-up. The test session is updated.".hasPrefix(streamed.last ?? "-"))
        try await waitUntil { client.messagesBySession["stream"]?.live == nil }
        #expect(client.messagesBySession["stream"]?.messages.map(\.text).suffix(2) == ["One more thing", "Got the follow-up. The test session is updated."])
        client.select("design")

        // Approval, as the approval sheet sends it.
        let permission = try #require(snapshot.permissions.first { $0.kind == .approval })
        let decided = try await client.mutate(permission.command("allow"))
        #expect(decided.state == .completed)
        _ = try await fixture.line(containing: "fixture permission Bash {\"behavior\":\"allow\"}")

        // A question: its options reach the phone, and the answers reach the Mac as the desktop card sends them.
        let question = try #require(snapshot.permissions.first { $0.kind == .question && $0.sessionId == "notes" })
        #expect(!question.canApprove) // older phones send it to the Mac
        #expect(question.questions?.map(\.allowsMany) == [false, true])
        #expect(question.questions?.first?.options.first == RemoteQuestion.Option(label: "User-facing only", description: "Features and fixes people will notice"))
        var notes = QuestionAnswer()
        notes.pick("RELEASE_NOTES.md", many: true)
        notes.pick("GitHub release", many: true)
        notes.type(" Slack ", many: true)
        let answered = try await client.mutate(question.command("allow", answers: [
            "Which changes should the notes cover?": QuestionAnswer(selected: ["Everything merged"]),
            "Where should the notes go?": notes,
        ]))
        #expect(answered.state == .completed)
        let answer = try await fixture.line(containing: "fixture permission AskUserQuestion")
        #expect(answer.contains(#""Where should the notes go?":"RELEASE_NOTES.md,GitHub release,Slack""#))
        #expect(answer.contains(#""Where should the notes go?":{"selected":["RELEASE_NOTES.md","GitHub release"],"other":"Slack"}"#))

        // A plan, with the text of its ExitPlanMode call; approving picks the card's approve answer.
        let plan = try #require(snapshot.permissions.first { $0.kind == .plan })
        #expect(plan.plan?.markdown.hasPrefix("## Replay tests for remote commands") == true)
        #expect(plan.plan?.truncated == nil && plan.questions == nil)
        #expect(try await client.mutate(plan.command("allow")).state == .completed)
        let approved = try await fixture.line(containing: "fixture permission ExitPlanMode")
        #expect(approved.contains(#""answers":{"Approve this plan and let Claude start implementing it?":"Approve and execute"}"#))

        // Workflows: the chats' runs and their member sessions arrive with the list.
        #expect(snapshot.workflows(startedIn: "wf-plan").count == 1)
        #expect(snapshot.workflows?.count == 4)
        #expect(snapshot.isMember("wf-review") && !snapshot.sessions.contains { $0.id == "wf-review" })
        // A member's session reads like any other, and its approval goes through.
        client.select("wf-review")
        try await waitUntil { client.messagesBySession["wf-review"]?.messages.isEmpty == false }
        let memberApproval = try #require(snapshot.permissions.first { $0.sessionId == "wf-review" })
        #expect(try await client.mutate(memberApproval.command("allow")).state == .completed)
        _ = try await fixture.line(containing: "fixture permission Bash")
        // The board's decisions: a stale revision is refused, the current one starts the plan.
        let stale = try await client.mutate(["method": "workflow", "workflowId": "run-wf-plan",
                                             "action": .object(["type": "confirm", "expectedRevision": 0])])
        #expect(stale.state == .rejected && stale.error == "The workflow changed; review it again.")
        let start = try await client.mutate(["method": "workflow", "workflowId": "run-wf-plan",
                                             "action": .object(["type": "confirm", "expectedRevision": 1])])
        #expect(start.state == .completed)
        _ = try await fixture.line(containing: "fixture workflow wf-plan {\"type\":\"confirm\"")
        try await waitUntil {
            client.snapshot?.workflows(startedIn: "wf-plan").first?["status"]?.stringValue == "running"
        }
        client.select("design")
        // What's left is the fixture's single question, still waiting.
        try await waitUntil { client.snapshot?.permissions.map(\.sessionId) == ["deps"] }

        // Chunked upload (two chunks) and a new task carrying it plus settings.
        let attachment = try await client.upload(name: "notes.txt", bytes: Data(repeating: 65, count: attachmentChunkBytes + 10))
        #expect(attachment.size == Double(attachmentChunkBytes + 10))
        let created = try await client.mutate([
            "method": "create", "projectId": "project", "provider": "codex", "prompt": "Ship it",
            "settings": .object(["model": "gpt-5", "effort": "high", "permissionMode": "fullAccess", "plan": true]),
            "worktree": true, "attachmentIds": .array([.string(attachment.attachmentId)]),
        ])
        #expect(created.state == .completed)
        let started = try await fixture.line(containing: "fixture start")
        #expect(started.contains("\"effort\":\"high\"") && started.contains("notes.txt") && started.contains("\"worktree\":true"))
        let newSession = try #require(created.sessionId)
        try await waitUntil { client.snapshot?.sessions.contains { $0.id == newSession } == true }

        // Journal: a resolved command stays resolved after reconcile.
        await client.reconcile()
        #expect(client.operations.values.allSatisfy { !$0.result.unresolved })

        // Replies lost on the way: after a restart the journal re-sends what never got an
        // answer. One reached the Mac (answered from its journal, not run twice), one
        // never did (runs now), one is past its lifetime (refused).
        let now = (Date().timeIntervalSince1970 * 1000).rounded()
        func op(_ id: String, _ prompt: String, expiresAt: Double) -> RemoteOperation {
            RemoteOperation(request: .object([
                "id": .string(id), "commandId": .string(id), "expiresAt": .number(expiresAt),
                "method": "create", "projectId": "project", "provider": "claude", "prompt": .string(prompt),
            ]), result: CommandResult(commandId: id, state: .unknown))
        }
        var journal = client.operations
        let reached = try #require(journal.first { $0.value.method == "create" })
        journal[reached.key]?.result = CommandResult(commandId: reached.key, state: .unknown)
        journal["lost-1"] = op("lost-1", "Never arrived", expiresAt: now + 240_000)
        journal["late-1"] = op("late-1", "Too late", expiresAt: now - 1)
        await client.disconnect()
        // As an older build left it: in the Keychain, which start() moves into a file.
        files.remove("operations.json")
        try secrets.set("operations", String(decoding: try JSONEncoder().encode(journal), as: UTF8.self))
        await client.start()
        try await waitUntil { client.operations.values.allSatisfy { !$0.result.unresolved } }
        #expect(client.operations[reached.key]?.result.state == .completed)
        #expect(client.operations["lost-1"]?.result.state == .completed)
        #expect(client.operations["late-1"]?.result == CommandResult(commandId: "late-1", state: .rejected, error: "COMMAND_EXPIRED"))
        #expect(try secrets.get("operations") == nil && files.read("operations.json") != nil)

        // Off screen: no reconnects or polls; back within the grace, the same connection is reused.
        await client.background()
        await client.foreground()
        #expect(client.connection == .connected)
        // Suspended by iOS: closed cleanly, and coming back reconnects.
        await client.background()
        await client.suspend()
        #expect(client.connection == .offline)
        await client.foreground()
        try await waitUntil { client.connection == .connected }
        // The Mac's address was kept: the reconnect goes straight to it.
        #expect(client.transport == .direct)
        // The lost one runs now (gateway.test.mjs covers that a repeat never runs twice).
        _ = try await fixture.line(containing: "fixture start claude")

        // Polls with the current revision get a short answer and keep the snapshot.
        let before = try #require(client.snapshot)
        await client.refresh()
        #expect(client.snapshot == before && client.freshness == .current)

        // Forgetting clears the pairing and journal but keeps the identity.
        await client.disconnect(forget: true)
        #expect(client.connection == .unpaired)
        #expect(try secrets.get("pairing") == nil)
        #expect(try secrets.get("identity") != nil)
        fixture.process.terminate()
    }
}
