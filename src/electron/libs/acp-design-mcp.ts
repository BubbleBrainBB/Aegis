import { Readable, Writable } from 'stream';
import { DESIGN_CANVAS_TOOL_NAMES } from '../../shared/design-tools';
import { PAGE_TOOL_NAMES } from '../../shared/pages';
import { MAIN_BOT_TOOL_NAMES } from '../../shared/main-bot';
import { REPORT_STATUS_TOOL } from '../../shared/turn-report';
import { isMainBotSession } from './main-bot/tools';
import {
  ensureSessionHttpServer,
  SESSION_CALLER_HEADER,
  sessionCallerValue,
} from './session-http-server';

/**
 * Session-scoped ACP v1 stdio MCP entry exposing ONLY Aegis's native Design
 * Canvas tools (`DESIGN_CANVAS_TOOL_NAMES`) and the tools for the person's
 * pages (`PAGE_TOOL_NAMES`) to an interactive ACP agent such as `agy acp`:
 * - Uses ACP's baseline stdio transport (`{ name, command, args, env }`),
 *   which every ACP v1 agent supports even when `mcpCapabilities.http` is not
 *   advertised.
 * - Narrows the session HTTP server strictly to `ACP_AEGIS_MCP_TOOLS`
 *   (no folder-based `design_project_*`, workflow, sub-session, follow-up or
 *   cross-session orchestration tools are offered), ensuring Antigravity uses
 *   the exact same native Design Canvas (`design_create` / `design_update`) as
 *   other agents.
 * - Keeps the bearer token and HMAC-signed session caller strictly in `env`,
 *   never in `args`, and never touches the agent's own config files on disk.
 */
export const ACP_DESIGN_MCP_SERVER_NAME = 'aegis-design';
export const ACP_DESIGN_MCP_TOOLS: ReadonlySet<string> = new Set<string>(DESIGN_CANVAS_TOOL_NAMES);
/**
 * Everything the entry offers: the Design Canvas tools, and the tools for the
 * person's pages. The canvas tools run without a card (`ACP_DESIGN_MCP_TOOLS`);
 * of the page tools only the ones that read do, and a change to a page asks,
 * as it does for every other agent.
 */
export const ACP_AEGIS_MCP_TOOLS: ReadonlySet<string> = new Set<string>([...DESIGN_CANVAS_TOOL_NAMES, ...PAGE_TOOL_NAMES]);

export interface AcpStdioMcpEnvVar {
  name: string;
  value: string;
}

export interface AcpStdioMcpServer {
  name: string;
  command: string;
  args: string[];
  env: AcpStdioMcpEnvVar[];
}

export interface HttpMcpPostResult {
  status: number;
  text: string;
}

/** Extracts JSON-RPC payload lines from a JSON or SSE HTTP response body. */
export function extractMcpHttpPayloads(text: string): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    return [trimmed];
  }
  const payloads: string[] = [];
  for (const line of trimmed.split(/\r?\n/)) {
    if (line.startsWith('data:')) {
      const data = line.slice(5).trim();
      if (data) payloads.push(data);
    }
  }
  return payloads;
}

/**
 * Forwards newline-delimited MCP JSON-RPC frames from `input` to `postLine` in
 * order and writes JSON-RPC responses back to `output`. Resolves when `input`
 * closes and all in-flight calls have settled.
 */
export function forwardMcpStdioStreams(
  input: Readable,
  output: Pick<Writable, 'write'>,
  postLine: (line: string) => Promise<HttpMcpPostResult>
): Promise<void> {
  let buffer = '';
  let queue: Promise<void> = Promise.resolve();

  const handleLine = (line: string): void => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      return;
    }
    const requestId =
      parsed && typeof parsed === 'object' && !Array.isArray(parsed) && 'id' in parsed
        ? (parsed as { id?: unknown }).id
        : undefined;
    queue = queue.then(async () => {
      try {
        const res = await postLine(line);
        if (res.status >= 200 && res.status < 300) {
          for (const payload of extractMcpHttpPayloads(res.text)) {
            output.write(`${payload}\n`);
          }
          return;
        }
        if (requestId !== undefined && requestId !== null) {
          output.write(
            `${JSON.stringify({
              jsonrpc: '2.0',
              id: requestId,
              error: { code: -32603, message: `Design MCP HTTP ${res.status}${res.text ? `: ${res.text.slice(0, 200)}` : ''}` },
            })}\n`
          );
        }
      } catch (error) {
        if (requestId !== undefined && requestId !== null) {
          output.write(
            `${JSON.stringify({
              jsonrpc: '2.0',
              id: requestId,
              error: { code: -32603, message: error instanceof Error ? error.message : String(error) },
            })}\n`
          );
        }
      }
    });
  };

  input.setEncoding('utf8');
  input.on('data', (chunk: string) => {
    buffer += chunk;
    let newline = buffer.indexOf('\n');
    while (newline >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (line) handleLine(line);
      newline = buffer.indexOf('\n');
    }
  });

  return new Promise<void>((resolve) => {
    input.on('end', () => {
      const tail = buffer.trim();
      buffer = '';
      if (tail) handleLine(tail);
      void queue.finally(resolve);
    });
  });
}

/**
 * Self-contained Node stdio → HTTP MCP bridge script executed via `node -e`
 * (or Electron with `ELECTRON_RUN_AS_NODE=1`). Zero external imports so it
 * works identically in packaged `app.asar`, dev builds and test harnesses.
 */
export const ACP_STDIO_HTTP_BRIDGE_SCRIPT = [
  'const http = require("node:http");',
  'const target = new URL(process.env.AEGIS_DESIGN_MCP_URL);',
  'const baseHeaders = {',
  '  "content-type": "application/json",',
  '  "accept": "application/json, text/event-stream",',
  '  "authorization": "Bearer " + (process.env.AEGIS_DESIGN_MCP_TOKEN || ""),',
  `  ${JSON.stringify(SESSION_CALLER_HEADER)}: process.env.AEGIS_DESIGN_MCP_CALLER || "",`,
  '};',
  'process.stdout.on("error", () => process.exit(0));',
  'const post = (line) => new Promise((resolve, reject) => {',
  '  const body = Buffer.from(line, "utf8");',
  '  const req = http.request({',
  '    hostname: target.hostname,',
  '    port: target.port,',
  '    path: target.pathname + target.search,',
  '    method: "POST",',
  '    headers: { ...baseHeaders, "content-length": body.length },',
  '  }, (res) => {',
  '    const chunks = [];',
  '    res.on("data", (c) => chunks.push(c));',
  '    res.on("end", () => resolve({ status: res.statusCode || 0, text: Buffer.concat(chunks).toString("utf8") }));',
  '  });',
  '  req.on("error", reject);',
  '  req.end(body);',
  '});',
  'let buf = "", q = Promise.resolve();',
  'const sendOut = (text) => {',
  '  const t = text.trim();',
  '  if (!t) return;',
  '  if (t.startsWith("{") || t.startsWith("[")) { process.stdout.write(t + "\\n"); return; }',
  '  for (const l of t.split(/\\r?\\n/)) if (l.startsWith("data:")) { const d = l.slice(5).trim(); if (d) process.stdout.write(d + "\\n"); }',
  '};',
  'const onLine = (line) => {',
  '  let msg; try { msg = JSON.parse(line); } catch { return; }',
  '  const hasId = msg && typeof msg === "object" && !Array.isArray(msg) && msg.id !== undefined && msg.id !== null;',
  '  q = q.then(async () => {',
  '    try {',
  '      const r = await post(line);',
  '      if (r.status >= 200 && r.status < 300) sendOut(r.text);',
  '      else if (hasId) process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, error: { code: -32603, message: "HTTP " + r.status } }) + "\\n");',
  '    } catch (e) {',
  '      if (hasId) process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, error: { code: -32603, message: e && e.message ? e.message : String(e) } }) + "\\n");',
  '    }',
  '  });',
  '};',
  'process.stdin.setEncoding("utf8");',
  'process.stdin.on("data", (chunk) => {',
  '  buf += chunk;',
  '  let i;',
  '  while ((i = buf.indexOf("\\n")) >= 0) {',
  '    const line = buf.slice(0, i).trim();',
  '    buf = buf.slice(i + 1);',
  '    if (line) onLine(line);',
  '  }',
  '});',
  'process.stdin.on("end", () => {',
  '  const tail = buf.trim();',
  '  if (tail) onLine(tail);',
  '  q.finally(() => process.exit(0));',
  '});',
].join('\n');

export async function createAcpDesignStdioMcpServer(sessionId: string): Promise<AcpStdioMcpServer> {
  const info = await ensureSessionHttpServer();
  const tools = isMainBotSession(sessionId)
    ? [...ACP_AEGIS_MCP_TOOLS, 'read_session', REPORT_STATUS_TOOL, ...MAIN_BOT_TOOL_NAMES]
    : [...ACP_AEGIS_MCP_TOOLS];
  const narrowedUrl = `${info.url}?tools=${tools.join(',')}&compact=1`;
  const isElectron = Boolean(process.versions?.electron);
  const command = isElectron
    ? ((process as unknown as { helperExecPath?: string }).helperExecPath || process.execPath)
    : process.execPath;
  const env: AcpStdioMcpEnvVar[] = [
    ...(isElectron ? [{ name: 'ELECTRON_RUN_AS_NODE', value: '1' }] : []),
    { name: 'AEGIS_DESIGN_MCP_URL', value: narrowedUrl },
    { name: 'AEGIS_DESIGN_MCP_TOKEN', value: info.token },
    { name: 'AEGIS_DESIGN_MCP_CALLER', value: sessionCallerValue(info.token, sessionId) },
  ];
  return {
    name: ACP_DESIGN_MCP_SERVER_NAME,
    command,
    args: ['-e', ACP_STDIO_HTTP_BRIDGE_SCRIPT],
    env,
  };
}
