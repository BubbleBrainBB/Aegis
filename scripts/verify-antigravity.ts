import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';

/**
 * Checks that the Antigravity integration stays inside what Google allows
 * (Antigravity Additional Terms §6, updated Dec 1, 2026): running the
 * unmodified `agy` harness through supported interfaces (`agy acp` and
 * read-only headless `agy --print /usage` & `/credits`), with credentials
 * staying strictly inside `agy` and no runtime modification or raw model
 * proxying.
 *
 *   npx tsx scripts/verify-antigravity.ts
 *       The rules, checked against the source and the modules themselves.
 *       Starts nothing; this is what CI runs.
 *   npx tsx scripts/verify-antigravity.ts --live
 *       Also asks the agy on this machine what it offers, over ACP: version,
 *       sign-in state, models, modes. Sends no prompt.
 *   npx tsx scripts/verify-antigravity.ts --live --prompt "your message"
 *       Also runs one real turn through the adapter with the message you
 *       typed, asking you on the terminal for every approval, then closes
 *       the session. For a person at the keyboard; never run by CI.
 *       Optional: --model <id> --level <id> --mode <id> --cwd <dir>
 *   npx tsx scripts/verify-antigravity.ts --live --tools
 *       Also runs one real turn that asks agy which tools of Aegis's entry it
 *       was given and checks that each one is named. Calls no tool; never run
 *       by CI.
 */

/**
 * What Aegis's entry offers Antigravity, by name. A tool added to the canvas
 * or to the pages is added here too, and has to fit the budget in checkRules.
 */
const EXPECTED_CANVAS_TOOLS = [
  'design_create', 'design_read', 'design_update', 'design_preview', 'design_comments', 'design_reply',
  'design_guide', 'design_resources', 'design_starter', 'design_system_check', 'design_verify',
  'design_icons', 'design_add_image', 'design_logos', 'design_backgrounds', 'design_photos',
  'design_generate_image', 'design_extract_style',
] as const;
const EXPECTED_PAGE_TOOLS = ['page_list', 'page_read', 'page_create', 'page_update', 'page_comments', 'page_reply'] as const;
const EXPECTED_TOOLS: readonly string[] = [...EXPECTED_CANVAS_TOOLS, ...EXPECTED_PAGE_TOOLS];

/**
 * agy's own limit, its `customization-token-budget` setting: 20,000 tokens for
 * skills, workflows, subagents and MCP tools together (rules have a budget of
 * their own). What is over is left out of the prompt. Until 1.5.25 every
 * declaration of a client's MCP server was loaded into the prompt and counted;
 * since 1.5.26 `agy acp` loads them on demand through `call_mcp_tool` unless
 * the client asks otherwise, and only a short list of them counts.
 *
 * Measured on agy 1.5.27 with gemini-4-neon on 2026-12-08, the same prompt
 * with and without the entry, one after the other: the 22 declarations the
 * entry had then, as they were sent (13,967 bytes), cost 5,439 prompt tokens
 * loaded outright, 2.57 bytes a token, and 471 tokens listed for loading on
 * demand. All 22 were offered to the model both ways. design_generate_image
 * and design_extract_style came after that and have not been seen by a real
 * agy: `--live --tools` asks it.
 *
 * The budget below is held for the first case, at 2.5 bytes a token: the
 * entry takes at most 30% of agy's budget (6,000 tokens, 15,000 bytes) and
 * the person's own skills and servers keep the rest.
 */
const AGY_CUSTOMIZATION_TOKEN_BUDGET = 20_000;
const AEGIS_SHARE_OF_BUDGET = 0.3;
const DECLARATION_BYTES_PER_TOKEN = 2.5;
const declarationTokens = (bytes: number) => Math.ceil(bytes / DECLARATION_BYTES_PER_TOKEN);
/** No single declaration is large enough to be the first one left out (960 tokens). */
const MAX_DECLARATION_BYTES = 2400;
/**
 * How the entry's allowance is split between its two families. agy counts the
 * entry as one; these only keep one family from taking the other's room.
 * Together 15,200 as before: 700 bytes the page tools stopped needing went to
 * the canvas tools with their 17th and 18th tool.
 */
const MAX_CANVAS_DECLARATION_BYTES = 11_700;
const MAX_PAGE_DECLARATION_BYTES = 3500;

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file: string) => readFileSync(path.join(root, file), 'utf8');
const args = process.argv.slice(2);
const flag = (name: string) => args.includes(name);
const option = (name: string) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};

function count(source: string, pattern: RegExp): number {
  return (source.match(pattern) || []).length;
}

async function checkRules(): Promise<void> {
  const adapter = read('src/electron/libs/provider/antigravity-acp-adapter.ts');
  const cli = read('src/electron/libs/antigravity-cli.ts');
  const planUsage = read('src/electron/libs/antigravity-plan-usage.ts');
  const ipc = read('src/electron/ipc-handlers.ts');

  // 1. Only the unmodified binary through supported interfaces: `agy acp` for
  //    sessions/catalog, `--version` / `acp --help` for detection, and
  //    read-only `--print /usage` & `/credits` for account quota.
  //    A session is started as `agy acp`, or with agy's own skip-permissions
  //    option when the person chose Full Access for it and this agy lists the
  //    option in `agy acp --help`. The catalog probe never gets it.
  const sessionSpawns = [...adapter.matchAll(/spawn\(([^)]*)\)/g)].map((match) => match[1]);
  const probeSpawns = [...cli.matchAll(/spawn\(([^)]*)\)/g)].map((match) => match[1]);
  assert.equal(sessionSpawns.length, 1, 'the adapter starts agy in one place');
  assert.equal(probeSpawns.length, 1, 'the CLI module starts agy in one place, the catalog probe');
  assert.match(sessionSpawns[0], /^binary, launchArgs, \{/, `a session starts agy with its launch arguments only: spawn(${sessionSpawns[0]})`);
  assert.match(adapter, /const launchArgs = antigravityAcpArgs\(fullAccess\);\n    const proc = spawn\(binary, launchArgs, \{/, 'which are antigravityAcpArgs and nothing else');
  assert.match(probeSpawns[0], /^binary, \['acp'\], \{/, `the catalog probe starts agy with exactly ['acp']: spawn(${probeSpawns[0]})`);
  {
    const modes = await import('../src/shared/antigravity-modes');
    assert.deepEqual(modes.antigravityAcpArgs(false), ['acp'], 'as it is');
    assert.deepEqual(modes.antigravityAcpArgs(true), ['acp', '--dangerously-skip-permissions'], 'or with the one option Full Access stands for');
    assert.equal(modes.ANTIGRAVITY_FULL_ACCESS_MODE, 'full-access');
    assert.equal(modes.antigravityHelpListsSkipPermissions('Flags:\n  --dangerously-skip-permissions    Auto-approve all tool permission requests\n  --login   Log in'), true);
    assert.equal(modes.antigravityHelpListsSkipPermissions('Flags:\n  --login   Log in with Google'), false, 'an agy that does not list the option does not get it');
    assert.equal(modes.antigravityHelpListsSkipPermissions('See --dangerously-skip-permissions in the docs'), false, 'a mention is not a listing');
  }
  //    The option is decided in one place, from the mode the turn was sent
  //    with, and only for an agy that lists it. Aegis itself approves nothing
  //    for Full Access: a request agy still makes is shown like any other.
  assert.equal(count(adapter, /antigravityAcpArgs\(/g), 1, 'the launch arguments are built in one place');
  assert.match(
    adapter,
    /private async wantsFullAccess\(mode: string \| undefined\): Promise<boolean> \{\s*if \(!isAntigravityFullAccessMode\(mode\)\) return false;\s*if \(await antigravitySupportsFullAccess\(\)\) return true;/,
    'Full Access only for the Full Access mode, and only when this agy has the option'
  );
  assert.equal(count(adapter, /session\.fullAccess = /g), 1, 'how a process was started is recorded in one place');
  assert.match(adapter, /session\.fullAccess = connection\.fullAccess;/, 'from how it was spawned');
  assert.match(adapter, /if \(session\.dead \|\| fullAccess !== session\.fullAccess\) await this\.reopen\(session, fullAccess\);/, 'no prompt goes to a process started the other way');
  assert.doesNotMatch(adapter, /fullAccess[^\n]*resolveOptionId|resolveOptionId[^\n]*fullAccess/, 'no approval is given on agy\'s behalf because of Full Access');
  for (const [name, source] of [['adapter', adapter], ['cli', cli], ['planUsage', planUsage]] as const) {
    assert.doesNotMatch(source, /--[a-z-]*skip-permissions/, `${name}: the option is named in src/shared/antigravity-modes.ts only`);
    assert.doesNotMatch(source, /systemPrompt|system_prompt/, `${name}: agy's system identity is left alone`);
  }
  assert.doesNotMatch(planUsage, /antigravity-modes/, 'the quota commands never get the option');
  assert.deepEqual(
    [...cli.matchAll(/execFileText\(cliPath, (\[[^\]]*\])/g)].map((match) => match[1]).sort(),
    ["['--version']", "['acp', '--help']"],
    'the only other invocations in antigravity-cli are --version and acp --help'
  );
  assert.match(
    planUsage,
    /slashCommand: '\/usage' \| '\/credits'/,
    'plan usage only runs read-only /usage and /credits print commands'
  );
  assert.match(
    planUsage,
    /\['--print', slashCommand, '--output-format', 'json'\]/,
    'plan usage uses unmodified agy --print with structured JSON output'
  );

  // 2. Only Aegis's native design canvas tools (`aegis-design`, narrowed strictly
  //    to DESIGN_CANVAS_TOOL_NAMES) are attached to a user session over standard
  //    ACP stdio; the catalog probe attaches none, and no design_project_*,
  //    orchestration, browser or computer-use MCP servers are ever attached.
  assert.equal(count(cli, /mcpServers: \[\]/g), 1, 'the catalog probe attaches no MCP servers');
  assert.equal(count(adapter, /mcpServers: (?!false,)/g), 0, 'the adapter passes its single design mcpServers variable');
  assert.equal(count(adapter, /createAcpDesignStdioMcpServer\(threadId\)/g), 1, 'sessions attach only the design stdio MCP server');
  assert.match(adapter, /clientCapabilities: \{ elicitation: \{ form: \{\} \} \},/, 'form elicitation only; no fs or terminal capability');
  assert.doesNotMatch(adapter, /readTextFile|writeTextFile|terminal:\s*true/, 'no fs or terminal capability');
  assert.doesNotMatch(adapter, /getSessionReaderHttpConfig|createBrowserUseSessionMcpDescriptor|createGrokAcpHttpMcpServer|createComputerUseAcpEntry/, 'no orchestration, browser-use or computer-use MCP tools');
  {
    const { ACP_AEGIS_MCP_TOOLS, ACP_DESIGN_MCP_SERVER_NAME, ACP_DESIGN_MCP_TOOLS, createAcpDesignStdioMcpServer } = await import('../src/electron/libs/acp-design-mcp');
    const { DESIGN_CANVAS_TOOL_NAMES } = await import('../src/shared/design-tools');
    const { PAGE_TOOL_NAMES, isPageReadTool } = await import('../src/shared/pages');
    const { buildSessionMcpServer } = await import('../src/electron/libs/session-mcp');
    const { disposeSessionHttpServer } = await import('../src/electron/libs/session-http-server');
    const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
    const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js');
    const { StdioClientTransport } = await import('@modelcontextprotocol/sdk/client/stdio.js');
    assert.equal(ACP_DESIGN_MCP_SERVER_NAME, 'aegis-design');
    assert.deepEqual([...ACP_DESIGN_MCP_TOOLS].sort(), [...DESIGN_CANVAS_TOOL_NAMES].sort(), 'only native design canvas tools run without a card for being canvas tools');
    assert.deepEqual([...ACP_AEGIS_MCP_TOOLS].sort(), [...DESIGN_CANVAS_TOOL_NAMES, ...PAGE_TOOL_NAMES].sort(), 'the entry offers the canvas tools and the page tools');
    const server = buildSessionMcpServer({ only: ACP_AEGIS_MCP_TOOLS, callerSessionId: 'verify-antigravity', compact: true }) as unknown as {
      connect(transport: unknown): Promise<void>;
      _registeredTools: Record<string, { annotations?: { readOnlyHint?: boolean } }>;
    };
    // Each of the 24 tools by its name: registered, listed over MCP, and listed
    // by the entry as agy starts it. Not a count: a tool that goes missing or
    // one that appears is named.
    assert.equal(EXPECTED_TOOLS.length, 24, '18 design canvas tools and 6 page tools');
    assert.deepEqual([...DESIGN_CANVAS_TOOL_NAMES], [...EXPECTED_CANVAS_TOOLS], 'the canvas tools are the 18 this check knows by name');
    assert.deepEqual([...PAGE_TOOL_NAMES], [...EXPECTED_PAGE_TOOLS], 'the page tools are the 6 this check knows by name');
    const registered = Object.keys(server._registeredTools).sort();
    for (const toolName of EXPECTED_TOOLS) {
      assert.ok(server._registeredTools[toolName], `${toolName} is registered on the narrowed MCP server`);
    }
    assert.deepEqual(registered, [...EXPECTED_TOOLS].sort(), 'the narrowed MCP server registers the design canvas tools, the page tools and nothing else');
    for (const toolName of DESIGN_CANVAS_TOOL_NAMES) {
      assert.equal(server._registeredTools[toolName]?.annotations?.readOnlyHint, true, `${toolName} touches only Aegis's in-app canvas store`);
    }
    // A page is the person's document: reading one asks nobody, changing one asks.
    for (const toolName of PAGE_TOOL_NAMES) {
      assert.equal(server._registeredTools[toolName]?.annotations?.readOnlyHint, isPageReadTool(toolName), `${toolName} is marked for what it does`);
    }
    assert.deepEqual(PAGE_TOOL_NAMES.filter((toolName) => !isPageReadTool(toolName)), ['page_create', 'page_update', 'page_reply']);
    assert.match(adapter, /const readsPages = isPageReadTool\(toolName\) \|\| isPageReadTool\(toolCall\.name\) \|\| isPageReadTool\(toolCall\.title\);/, 'only page tools that read skip the permission card');
    // Aegis's own tools (start_task…) are answered too, and only in Aegis's conversation.
    assert.match(adapter, /const isMainBotTool = isMainBotSession\(session\.threadId\) && \(isMainBotToolName\(toolName\) \|\| isMainBotToolName\(toolCall\.name\) \|\| isMainBotToolName\(toolCall\.title\)\);/, "Aegis's tools skip the card only in its own conversation");
    assert.match(adapter, /if \(\(canvasTool && ACP_DESIGN_MCP_TOOLS\.has\(canvasTool\)\) \|\| readsPages \|\| isMainBotTool\) \{/, "the canvas tools, page reads and Aegis's own tools, nothing else, are answered without a card");
    // agy 1.5.26+ wraps a call to the entry in its own call_mcp_tool: both the
    // card and the transcript read it as the tool it names.
    assert.match(adapter, /const toolCall = unwrapAegisMcpCall\(getRecord\(params\?\.toolCall\) \|\| \{\}\);/, 'a permission request is read as the tool it names');
    assert.match(adapter, /const update = unwrapAegisMcpCall\(received\);/, 'so is every tool call update');
    for (const forbidden of ['start_workflow', 'start_session', 'propose_follow_up', 'withdraw_follow_up', 'read_session', 'report_status', 'show_widget', 'design_project_create', 'design_skill', 'design_starter_copy']) {
      assert.equal(registered.includes(forbidden), false, `${forbidden} is never offered to Antigravity`);
    }
    const mcpClient = new Client({ name: 'verify-antigravity', version: '1.0.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), mcpClient.connect(clientTransport)]);
    const { tools: listedTools } = await mcpClient.listTools();
    await mcpClient.close();
    for (const toolName of EXPECTED_TOOLS) {
      assert.ok(listedTools.some((tool) => tool.name === toolName), `${toolName} is listed over MCP`);
    }
    assert.deepEqual(listedTools.map((tool) => tool.name).sort(), [...EXPECTED_TOOLS].sort(), 'and nothing else is listed');

    // The entry itself, started the way agy starts it (the stdio bridge, with
    // its environment): what it lists is what agy loads.
    const entry = await createAcpDesignStdioMcpServer('verify-antigravity');
    assert.equal(entry.name, 'aegis-design');
    assert.match(entry.env.find((v) => v.name === 'AEGIS_DESIGN_MCP_URL')?.value ?? '', /[?&]compact=1\b/, 'ACP design MCP URL enables compact tool schemas');
    const entryClient = new Client({ name: 'verify-antigravity-entry', version: '1.0.0' });
    await entryClient.connect(new StdioClientTransport({
      command: entry.command,
      args: entry.args,
      env: Object.fromEntries(entry.env.map((envVar) => [envVar.name, envVar.value])),
    }));
    const { tools: offeredTools } = await entryClient.listTools();
    await entryClient.close();
    for (const toolName of EXPECTED_TOOLS) {
      assert.ok(offeredTools.some((tool) => tool.name === toolName), `${toolName} is offered by the entry agy starts`);
    }
    assert.deepEqual(offeredTools.map((tool) => tool.name), listedTools.map((tool) => tool.name), 'the entry offers those 24 tools and nothing else');
    assert.equal(JSON.stringify(offeredTools), JSON.stringify(listedTools), 'with the same declarations');

    // The budget, on what the entry sends (see AGY_CUSTOMIZATION_TOKEN_BUDGET).
    const declarationBytes = (toolNames: readonly string[]) =>
      offeredTools.filter((tool) => toolNames.includes(tool.name)).reduce((sum, tool) => sum + JSON.stringify(tool).length, 0);
    for (const tool of offeredTools) {
      const bytes = JSON.stringify(tool).length;
      assert.ok(bytes <= MAX_DECLARATION_BYTES, `${tool.name} stays compact (${bytes}B, about ${declarationTokens(bytes)} tokens) so it is not the first that agy leaves out`);
      // What the SDK writes without saying anything is left out of a compact declaration.
      assert.equal('execution' in tool, false, `${tool.name} carries no execution note`);
      assert.equal('$schema' in tool.inputSchema, false, `${tool.name} carries no schema dialect marker`);
    }
    const { compactToolDeclaration } = await import('../src/electron/libs/session-mcp');
    assert.deepEqual(
      compactToolDeclaration({
        name: 't',
        inputSchema: {
          $schema: 'http://json-schema.org/draft-07/schema#',
          type: 'object',
          properties: {
            any: { type: 'array', items: { type: 'object', properties: {}, additionalProperties: {} } },
            strict: { type: 'object', properties: { id: { type: 'string' } }, additionalProperties: false },
            map: { type: 'object', additionalProperties: { type: 'string' } },
          },
        },
        execution: { taskSupport: 'forbidden' },
      }),
      {
        name: 't',
        inputSchema: {
          type: 'object',
          properties: {
            any: { type: 'array', items: { type: 'object' } },
            strict: { type: 'object', properties: { id: { type: 'string' } }, additionalProperties: false },
            map: { type: 'object', additionalProperties: { type: 'string' } },
          },
        },
      },
      'a compact declaration leaves out what says nothing and keeps everything that constrains',
    );
    const kept = { name: 't', inputSchema: { type: 'object', properties: {} }, execution: { taskSupport: 'optional' } };
    assert.deepEqual(compactToolDeclaration(kept), kept, "a tool's own empty properties and an execution note that says something stay");
    const canvasBytes = declarationBytes(EXPECTED_CANVAS_TOOLS);
    const pageBytes = declarationBytes(EXPECTED_PAGE_TOOLS);
    assert.ok(canvasBytes <= MAX_CANVAS_DECLARATION_BYTES, `the 18 design canvas tools stay compact (${canvasBytes}B total)`);
    assert.ok(pageBytes <= MAX_PAGE_DECLARATION_BYTES, `the 6 page tools stay compact (${pageBytes}B total)`);
    const entryTokens = declarationTokens(canvasBytes + pageBytes);
    const entryTokenBudget = AGY_CUSTOMIZATION_TOKEN_BUDGET * AEGIS_SHARE_OF_BUDGET;
    assert.ok(
      entryTokens <= entryTokenBudget,
      `everything the entry offers (${canvasBytes + pageBytes}B, about ${entryTokens} tokens) stays within ${entryTokenBudget} of agy's ${AGY_CUSTOMIZATION_TOKEN_BUDGET} customization tokens`,
    );
    assert.ok(
      (offeredTools.find((t) => t.name === 'design_create')?.description?.length ?? 9999) <= 900,
      'design_create description stays compact while retaining canvas-first and question-first guidance',
    );
    // Compact leaves out no part of design_update: every operation and field is still declared.
    const update = offeredTools.find((tool) => tool.name === 'design_update')!;
    const operationSchema = (update.inputSchema.properties as any).operations.items;
    assert.deepEqual(
      operationSchema.properties.type.enum,
      ['add', 'content', 'patch', 'logic', 'logic_patch', 'props', 'placement', 'duplicate', 'remove', 'title', 'system', 'canvas', 'sync_tokens'],
    );
    for (const field of ['boardId', 'sourceBoardId', 'targetBoardIds', 'tokens', 'pageId', 'pages', 'marks', 'expectedRevision', 'name', 'title', 'system', 'html', 'js', 'props', 'find', 'replace', 'x', 'y', 'width', 'height', 'fitToContent']) {
      assert.ok(operationSchema.properties[field], `design_update still declares ${field}`);
    }
    assert.deepEqual(operationSchema.properties.fitToContent.enum, ['height', 'width', 'both']);
    for (const operationName of operationSchema.properties.type.enum) {
      assert.ok(new RegExp(`\\b${operationName}[/{]`).test(update.description ?? ''), `design_update still describes ${operationName}`);
    }
    for (const envVar of entry.env) {
      if (envVar.name === 'AEGIS_DESIGN_MCP_TOKEN' || envVar.name === 'AEGIS_DESIGN_MCP_CALLER') {
        assert.equal(entry.args.join(' ').includes(envVar.value), false, `${envVar.name} never appears in process argv`);
      }
    }
    disposeSessionHttpServer();
  }

  // 3. Credentials stay strictly with agy: no module reads agy's files,
  //    extracts OAuth tokens, or injects credentials; env is passed through as is.
  assert.doesNotMatch(cli, /readFileSync|readdirSync|createReadStream/, 'the CLI module reads no file');
  assert.doesNotMatch(planUsage, /readFileSync|readdirSync|createReadStream/, 'the plan usage module reads no file');
  assert.equal(count(adapter, /readFileSync\(/g), 1, 'the adapter reads one kind of file');
  assert.match(adapter, /data: readFileSync\(attachment\.path\)\.toString\('base64'\)/, 'an image the user attached');
  for (const [name, source] of [['adapter', adapter], ['cli', cli], ['planUsage', planUsage]] as const) {
    assert.doesNotMatch(source, /\.gemini|oauth_creds|google_accounts|keytar|safeStorage/, `${name}: agy's storage is never touched`);
    assert.doesNotMatch(source, /access_token|refresh_token|Bearer /i, `${name}: no token handling`);
    assert.doesNotMatch(source, /env\.(GEMINI_API_KEY|GOOGLE_[A-Z_]+|AGY_[A-Z_]+)\s*=/, `${name}: no credential is injected`);
  }
  assert.match(cli, /const env: NodeJS\.ProcessEnv = \{ \.\.\.process\.env \};/, 'the user\'s own environment');
  assert.doesNotMatch(adapter, /homedir\(/, 'the adapter looks nowhere in the home folder');
  assert.equal(count(cli, /homedir\(\)/g), 2, 'the CLI module only to find the installed executable');
  assert.doesNotMatch(adapter, /session\/list|authenticate'/, 'no listing of agy\'s sessions, no sign-in on the user\'s behalf');

  // 4. Native session naming: Antigravity names its own sessions over ACP
  //    (`session_info_update`), so Aegis skips a redundant title one-shot.
  assert.match(ipc, /const titlesOwnSession = chosenProvider === 'antigravity' \|\| \(chosenProvider === 'minimax' && minimaxNamesItsSessions\(\)\);/);
  assert.match(ipc, /const namedByOneShot = namesItself && !titlesOwnSession && !isHumanDrivenOnlyProvider\(chosenProvider\);/);
  assert.match(ipc, /if \(namedByOneShot\) \{\s*nameTaskWithItsAgent\(/);

  // 5. The updated ToS (§6) policy & quota IPC wiring.
  const policy = await import('../src/shared/human-driven-providers');
  assert.equal(policy.isHumanDrivenOnlyProvider('antigravity'), false);
  assert.equal(policy.humanDrivenOnlyRefusal('antigravity', 'user'), null);
  assert.equal(policy.humanDrivenOnlyRefusal('antigravity', 'app'), null);
  assert.match(ipc, /ipcMainHandle\('get-antigravity-plan-usage'/);
  const { AntigravityAcpAdapter } = await import('../src/electron/libs/provider/antigravity-acp-adapter');
  const capabilities = new AntigravityAcpAdapter().capabilities;
  assert.equal(capabilities.mcpServers, false);
  assert.equal(capabilities.forkThread, false);
  assert.equal(capabilities.compactThread, false);
  assert.equal(capabilities.skillDiscovery, false);

  // 6. The person is told: the same notes in Settings as in the policy.
  const notes = policy.ANTIGRAVITY_USAGE_NOTES.join('\n');
  for (const phrase of ['unmodified `agy`', '`agy acp`', '`agy -p`', 'Additional Terms (§6)', '`agy acp --login`', 'never reads, copies or stores', '`/usage`', '`/credits`']) {
    assert.ok(notes.includes(phrase), `the usage notes say: ${phrase}`);
  }
  assert.match(read('src/ui/components/settings/AntigravitySettingsPanel.tsx'), /ANTIGRAVITY_USAGE_NOTES\.map/);
  assert.match(read('src/ui/components/settings/AgentRuntimeSettings.tsx'), /<AntigravitySettingsPanel /);

  console.log('verify-antigravity: usage rules hold (6 groups)');
}

async function checkLive(): Promise<void> {
  const cli = await import('../src/electron/libs/antigravity-cli');
  const status = await cli.getAntigravityRuntimeStatus(true);
  console.log(`agy: ${status.cliPath ?? 'not found'}${status.cliVersion ? ` (${status.cliVersion})` : ''}`);
  console.log(`status: ${status.summary} ${status.detail}`);
  if (!status.cliAvailable) {
    console.log(`install: ${status.installCommand}`);
    process.exitCode = 1;
    return;
  }
  if (!status.ready) {
    console.log(`sign in: ${status.loginCommand}`);
    process.exitCode = 1;
    return;
  }
  const catalog = await cli.getAntigravityModelConfig();
  console.log(`ACP agent version: ${catalog.agentVersion}`);
  console.log(`models (${catalog.availableModels.length}): ${catalog.availableModels.map((model) => model.id).join(', ')}`);
  console.log(`default model: ${catalog.defaultModel}`);
  const levels = await cli.getAntigravityThoughtLevels(null);
  console.log(`thinking levels of the default model: ${levels.levels.map((level) => level.id).join(', ') || 'none'} (default ${levels.defaultLevel})`);
  console.log(`modes: ${catalog.modes.map((mode) => mode.id).join(', ')} (starts in ${catalog.defaultMode})`);
  console.log(`sign-in methods: ${catalog.authMethods.map((method) => method.id).join(', ')}`);
  console.log(`image prompts: ${catalog.imagePrompts}`);
  assert.ok(catalog.availableModels.length > 0, 'agy offers at least one model');
  assert.ok(catalog.modes.length > 0, 'agy offers at least one mode');
  console.log('verify-antigravity: live handshake ok (no prompt was sent)');

  const prompt = option('--prompt');
  if (prompt) await runTurn(prompt);
  if (flag('--tools')) await checkLiveTools();
  cli.invalidateAntigravityCaches();
}

/**
 * Asks the agy on this machine which tools of Aegis's entry it was given.
 * Whether it loaded them into the prompt or lists them for `call_mcp_tool`,
 * its model has to be able to name each one.
 */
async function checkLiveTools(): Promise<void> {
  const answer = await runTurn(
    'Connectivity check of the MCP server named aegis-design. Do not call any tool, read any file or run any command. '
    + 'Reply with the exact name of every tool that server offers you, one per line, sorted alphabetically, then a last line COUNT=<number of tools>.'
  );
  const named = new Set(answer.match(/\b(?:design|page)_[a-z_]+\b/g) ?? []);
  for (const toolName of EXPECTED_TOOLS) {
    assert.ok(named.has(toolName), `agy offers its model ${toolName}`);
  }
  assert.deepEqual([...named].filter((toolName) => !EXPECTED_TOOLS.includes(toolName)), [], 'and no design or page tool Aegis does not offer');
  console.log(`verify-antigravity: agy offers its model all ${EXPECTED_TOOLS.length} tools of the aegis-design entry`);
}

/** One real turn with the message a person typed on the command line (or the tool check's). What agy answered. */
async function runTurn(prompt: string): Promise<string> {
  const { AntigravityAcpAdapter } = await import('../src/electron/libs/provider/antigravity-acp-adapter');
  const adapter = new AntigravityAcpAdapter();
  const cwd = path.resolve(option('--cwd') || process.cwd());
  const threadId = 'verify-antigravity';
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  let text = '';
  const done = new Promise<{ subtype: string; usage: unknown; model?: string }>((resolve, reject) => {
    adapter.events.on('event', (event: any) => {
      if (event.type === 'permission_request') {
        const question = `\n[approval] ${event.toolName}: ${event.input.question}\n  allow? (y/N) `;
        void terminal.question(question).then((answer) =>
          adapter.respondToRequest(threadId, event.requestId, /^y(es)?$/i.test(answer.trim())
            ? { behavior: 'allow', updatedInput: {} }
            : { behavior: 'deny', message: 'Denied at the terminal.' })
        );
      } else if (event.type === 'error') {
        reject(event.error);
      } else if (event.type === 'message') {
        const message = event.message;
        if (message.type === 'stream_event' && message.event.delta.text) {
          text += message.event.delta.text;
          process.stdout.write(message.event.delta.text);
        } else if (message.type === 'assistant') {
          for (const block of message.message.content) {
            if (block.type === 'tool_use') console.log(`\n[tool] ${block.name} ${JSON.stringify(block.input).slice(0, 200)}`);
          }
        } else if (message.type === 'result') {
          resolve(message);
        }
      }
    });
  });
  console.log(`\n> ${prompt}\n`);
  const session = await adapter.startSession({
    provider: 'antigravity',
    threadId,
    cwd,
    prompt,
    model: option('--model'),
    antigravityThoughtLevel: option('--level'),
    antigravityPermissionMode: option('--mode'),
  });
  try {
    const result = await done;
    console.log(`\n\nsession: ${session.providerSessionId}`);
    console.log(`result: ${result.subtype}, model ${result.model}, usage ${JSON.stringify(result.usage)}`);
    assert.equal(result.subtype, 'success');
    assert.ok(text.trim().length > 0, 'agy answered');
  } finally {
    terminal.close();
    const proc = (adapter as any).sessions.get(threadId)?.proc;
    await adapter.stopSession(threadId);
    if (proc) {
      const exited = await new Promise<string>((resolve) => {
        if (proc.exitCode !== null || proc.signalCode !== null) return resolve(`code ${proc.exitCode}`);
        proc.once('exit', (code: number | null, signal: string | null) => resolve(signal ? `signal ${signal}` : `code ${code}`));
      });
      console.log(`agy exited: ${exited}`);
      assert.equal(exited, 'code 0', 'agy exits by itself when the session closes');
    }
  }
  console.log('verify-antigravity: live turn ok');
  return text;
}

async function main(): Promise<void> {
  await checkRules();
  if (flag('--live')) await checkLive();
  else if (option('--prompt') || flag('--tools')) throw new Error('--prompt and --tools need --live: they talk to the real agy.');
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => setTimeout(() => process.exit(process.exitCode ?? 0), 2500).unref());
