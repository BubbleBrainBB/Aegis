const { app } = require("electron");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const temp = fs.mkdtempSync(path.join(os.tmpdir(), "aegis-studio-electron-"));
app.setPath("userData", path.join(temp, "profile"));
app.on("window-all-closed", () => {});
const dist = path.join(__dirname, "../../dist-electron");
const repoRoot = path.join(temp, "repo");
fs.mkdirSync(repoRoot, { recursive: true });

app.whenReady().then(async () => {
  let code = 0;
  try {
    const { setDesignProjectRoot } = require(`${dist}/electron/design/styles.js`);
    const { runDesignTool } = require(`${dist}/electron/design/tools.js`);
    const { getDesignRepository } = require(`${dist}/electron/design/service.js`);
    const { saveProjectVersion, stopProject } = require(`${dist}/electron/design/project/service.js`);
    const {
      applyProjectStyleOverride,
      applyProjectTweaks,
      applyProjectTextEdit,
      restoreProjectVersionOnDisk,
    } = require(`${dist}/electron/design/project/edits.js`);
    const {
      designContextText,
      designEmbeddedResource,
      setDesignFocus,
    } = require(`${dist}/electron/design/focus.js`);

    setDesignProjectRoot(() => repoRoot);
    const repo = getDesignRepository();

    // 1. Create project + initial files (v1)
    await runDesignTool("design_project_create", "s1", { title: "AI Podcast iOS", operationId: "p1" });
    const [summary] = repo.list("s1");
    const docId = summary.id;
    const folder = summary.folder;

    fs.writeFileSync(
      path.join(folder, "AI Podcast iOS.html"),
      `<!doctype html><html><head><title>声笺 Folia · AI 私人定制播客 iOS App</title><style>:root { --accent: #d94e34; }</style></head><body><div id="root"></div></body></html>`,
      "utf8",
    );
    fs.writeFileSync(
      path.join(folder, "app.jsx"),
      `const TWEAKS = /*EDITMODE-BEGIN*/{"accent":"#d94e34","compact":false}/*EDITMODE-END*/;\nfunction App(){return <DesignCanvas title="声笺 Folia · AI 私人定制播客 iOS App"><h2>为你精选的早报</h2></DesignCanvas>}`,
      "utf8",
    );
    const { document: v1Doc } = await saveProjectVersion("s1", docId, { summary: "Initial version" });
    const v1 = v1Doc.revision;

    // 2. Apply style override, tweaks, and inline text edit
    const afterStyle = await applyProjectStyleOverride(
      {
        sessionId: "s1",
        documentId: docId,
        pagePath: "AI Podcast iOS.html",
        selector: "body > h1",
        styles: { color: "#1e5eff", "font-size": "32px" },
        label: "Hero Title",
      },
      { kind: "user", name: "Designer" },
    );
    assert.ok(afterStyle.revision > v1);
    assert.match(fs.readFileSync(path.join(folder, "AI Podcast iOS.html"), "utf8"), /#1e5eff !important/);
    assert.match(fs.readFileSync(path.join(folder, "AI Podcast iOS.brief.md"), "utf8"), /Hero Title/);

    await applyProjectTweaks(
      {
        sessionId: "s1",
        documentId: docId,
        pagePath: "AI Podcast iOS.html",
        editModeValues: { compact: true },
        cssVars: { "--accent": "#1e5eff" },
      },
      { kind: "user", name: "Designer" },
    );
    assert.match(fs.readFileSync(path.join(folder, "app.jsx"), "utf8"), /"compact":true/);
    assert.match(fs.readFileSync(path.join(folder, "AI Podcast iOS.html"), "utf8"), /--accent:\s*#1e5eff/);

    const titleRes = await applyProjectTextEdit(
      {
        sessionId: "s1",
        documentId: docId,
        pagePath: "AI Podcast iOS.html",
        oldText: "声笺 Folia · AI 私人定制播客 iOS App",
        newText: "声笺 Folia · AI 播客",
        components: ["App"],
        label: "Canvas Title",
      },
      { kind: "user", name: "Designer" },
    );
    assert.equal(titleRes.appliedToSource, true, "ignores <head><title> and edits JSX title prop");
    assert.equal(titleRes.file, "app.jsx");
    assert.match(fs.readFileSync(path.join(folder, "app.jsx"), "utf8"), /title="声笺 Folia · AI 播客"/);

    const textRes = await applyProjectTextEdit(
      {
        sessionId: "s1",
        documentId: docId,
        pagePath: "AI Podcast iOS.html",
        oldText: "为你精选的早报",
        newText: "清晨通勤双人播客",
        label: "Subtitle",
      },
      { kind: "user", name: "Designer" },
    );
    assert.equal(textRes.appliedToSource, true);
    assert.equal(textRes.file, "app.jsx");
    assert.match(fs.readFileSync(path.join(folder, "app.jsx"), "utf8"), /清晨通勤双人播客/);

    // 3. Project element comments + agent reply + <mentioned-element> context & ACP embeddedResource
    const headNow = repo.read("s1", docId);
    const createdComment = repo.comment("s1", {
      documentId: docId,
      boardId: "AI Podcast iOS.html",
      contentRevision: headNow.revision,
      text: "Tighten spacing here",
      anchor: {
        selector: '[data-dc-id="01"] > h2',
        components: ["App", "HomeScreen"],
        screenLabel: "01 · 首页",
        tag: "h2",
        text: "清晨通勤双人播客",
        rect: { x: 40, y: 120, width: 280, height: 32 },
      },
      id: "cmt_proj_1",
      toAgent: true,
      author: { kind: "user", name: "Designer" },
    });
    assert.equal(createdComment.boardId, "AI Podcast iOS.html");

    const replyRes = await runDesignTool("design_reply", "s1", {
      documentId: docId,
      commentId: "cmt_proj_1",
      text: "Tightened the top margin to 12px.",
    });
    assert.ok(!replyRes.isError, replyRes.text);

    setDesignFocus("s1", { documentId: docId, path: "AI Podcast iOS.html" });
    const selectionRef = {
      documentId: docId,
      boardIds: [],
      label: "HomeScreen · 清晨通勤双人播客 · 01 · 首页",
      pagePath: "AI Podcast iOS.html",
      selector: '[data-dc-id="01"] > h2',
      components: ["App", "HomeScreen"],
      screenLabel: "01 · 首页",
      tag: "h2",
      text: "清晨通勤双人播客",
    };
    const ctxText = designContextText("s1", selectionRef);
    assert.match(ctxText, /<mentioned-element page="AI Podcast iOS\.html" screen="01 · 首页" components="App > HomeScreen" selector="\[data-dc-id='01'\] > h2"|selector="\[data-dc-id=\\?"?01\\?"?\] > h2"/);

    const embedded = designEmbeddedResource("s1", {
      selection: selectionRef,
      comment: {
        kind: "design-comment",
        documentId: docId,
        documentTitle: "AI Podcast iOS",
        boardId: "AI Podcast iOS.html",
        boardName: "AI Podcast iOS",
        commentId: "cmt_proj_1",
        messageId: "cmt_proj_1",
        reply: false,
      },
    });
    assert.ok(embedded);
    const parsedEmbedded = JSON.parse(embedded.text);
    assert.equal(parsedEmbedded.selection.kind, "project");
    assert.equal(parsedEmbedded.selection.pagePath, "AI Podcast iOS.html");
    assert.deepEqual(parsedEmbedded.selection.components, ["App", "HomeScreen"]);
    assert.equal(parsedEmbedded.comment.kind, "project");
    assert.equal(parsedEmbedded.comment.pagePath, "AI Podcast iOS.html");

    // 4. Restore v1 on disk
    const latest = repo.read("s1", docId);
    const restored = await restoreProjectVersionOnDisk("s1", docId, v1, latest.revision, { kind: "user" });
    assert.ok(restored.revision > latest.revision);
    assert.match(fs.readFileSync(path.join(folder, "app.jsx"), "utf8"), /为你精选的早报/);
    assert.doesNotMatch(fs.readFileSync(path.join(folder, "AI Podcast iOS.html"), "utf8"), /__aegis-edit-overrides/);
    stopProject(docId);

    console.log("design-project-studio-electron: all checks passed");
  } catch (err) {
    console.error(err);
    code = 1;
  }
  try {
    fs.rmSync(temp, { recursive: true, force: true });
  } catch {}
  app.exit(code);
});
