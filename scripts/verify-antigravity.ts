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
 */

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
  const spawns = [...adapter.matchAll(/spawn\(([^)]*)\)/g), ...cli.matchAll(/spawn\(([^)]*)\)/g)].map((match) => match[1]);
  assert.equal(spawns.length, 2, 'agy is spawned in two places: a session and the catalog probe');
  for (const call of spawns) {
    assert.match(call, /^binary, \['acp'\], \{/, `agy must be started with exactly ['acp']: spawn(${call})`);
  }
  for (const [name, source] of [['adapter', adapter], ['cli', cli], ['planUsage', planUsage]] as const) {
    assert.doesNotMatch(source, /dangerously-skip-permissions/, `${name}: never passes auto-approve flag`);
    assert.doesNotMatch(source, /systemPrompt|system_prompt/, `${name}: agy's system identity is left alone`);
  }
  assert.deepEqual(
    [...cli.matchAll(/execFileText\(cliPath, (\[[^\]]*\])/g)].map((match) => match[1]),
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
    assert.equal(ACP_DESIGN_MCP_SERVER_NAME, 'aegis-design');
    assert.deepEqual([...ACP_DESIGN_MCP_TOOLS].sort(), [...DESIGN_CANVAS_TOOL_NAMES].sort(), 'only native design canvas tools run without a card for being canvas tools');
    assert.deepEqual([...ACP_AEGIS_MCP_TOOLS].sort(), [...DESIGN_CANVAS_TOOL_NAMES, ...PAGE_TOOL_NAMES].sort(), 'the entry offers the canvas tools and the page tools');
    const server = buildSessionMcpServer({ only: ACP_AEGIS_MCP_TOOLS, callerSessionId: 'verify-antigravity', compact: true }) as unknown as {
      connect(transport: unknown): Promise<void>;
      _registeredTools: Record<string, { annotations?: { readOnlyHint?: boolean } }>;
    };
    const registered = Object.keys(server._registeredTools).sort();
    assert.deepEqual(registered, [...DESIGN_CANVAS_TOOL_NAMES, ...PAGE_TOOL_NAMES].sort(), 'the narrowed MCP server registers the design canvas tools, the page tools and nothing else');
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
    for (const forbidden of ['start_workflow', 'start_session', 'propose_follow_up', 'withdraw_follow_up', 'read_session', 'report_status', 'show_widget', 'design_project_create', 'design_skill', 'design_starter_copy']) {
      assert.equal(registered.includes(forbidden), false, `${forbidden} is never offered to Antigravity`);
    }
    const mcpClient = new Client({ name: 'verify-antigravity', version: '1.0.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), mcpClient.connect(clientTransport)]);
    const { tools: listedTools } = await mcpClient.listTools();
    let totalToolJsonBytes = 0;
    let pageToolJsonBytes = 0;
    for (const tool of listedTools) {
      const serialized = JSON.stringify(tool);
      totalToolJsonBytes += serialized.length;
      if ((PAGE_TOOL_NAMES as readonly string[]).includes(tool.name)) pageToolJsonBytes += serialized.length;
      assert.ok(serialized.length <= 2400, `${tool.name} stays compact (${serialized.length}B) so agy never evicts it first under its 20k customization cap`);
    }
    assert.equal(listedTools.length, 19, '13 design canvas tools and 6 page tools');
    assert.ok(totalToolJsonBytes - pageToolJsonBytes <= 11000, `all 13 aegis-design tools stay compact (${totalToolJsonBytes - pageToolJsonBytes}B total)`);
    assert.ok(pageToolJsonBytes <= 4200, `the 6 page tools stay compact (${pageToolJsonBytes}B total)`);
    assert.ok(totalToolJsonBytes <= 15000, `everything the entry offers stays well under agy's 20k cap (${totalToolJsonBytes}B total)`);
    assert.ok(
      (listedTools.find((t) => t.name === 'design_create')?.description?.length ?? 9999) <= 900,
      'design_create description stays compact while retaining canvas-first and question-first guidance',
    );
    await mcpClient.close();
    const entry = await createAcpDesignStdioMcpServer('verify-antigravity');
    assert.equal(entry.name, 'aegis-design');
    assert.match(entry.env.find((v) => v.name === 'AEGIS_DESIGN_MCP_URL')?.value ?? '', /[?&]compact=1\b/, 'ACP design MCP URL enables compact tool schemas');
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
  cli.invalidateAntigravityCaches();
}

/** One real turn with the message a person typed on the command line. */
async function runTurn(prompt: string): Promise<void> {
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
}

async function main(): Promise<void> {
  await checkRules();
  if (flag('--live')) await checkLive();
  else if (option('--prompt')) throw new Error('--prompt needs --live: it talks to the real agy.');
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => setTimeout(() => process.exit(process.exitCode ?? 0), 2500).unref());
