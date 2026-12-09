import { START_SESSION_TOOL } from '../../shared/follow-up';
import { createServer, type Server, type IncomingMessage, type ServerResponse } from 'http';
import { createHmac, randomUUID, timingSafeEqual } from 'crypto';
import { mkdirSync } from 'fs';
import { join } from 'path';
import { buildSessionMcpServer, SESSION_MCP_SERVER_NAME, type SessionMetaResolver } from './session-mcp';
import { removeKimiMcpServerRaw, upsertKimiMcpServerRaw } from './kimi-mcp-settings';
import { readJsonConfigForUpdate, writeJsonConfigAtomic } from './json-config-file';
import { SHOW_WIDGET_TOOL, WIDGET_GUIDE_TOOL } from '../../shared/widget';
import { DESIGN_TOOL_NAMES } from '../../shared/design-tools';
import { PAGE_TOOL_NAMES } from '../../shared/pages';
import { MAIN_BOT_TOOL_NAMES } from '../../shared/main-bot';
import { isMainBotSession } from './main-bot/tools';

export { SESSION_MCP_SERVER_NAME } from './session-mcp';
export const SESSION_TOKEN_ENV_VAR = 'AEGIS_SESSION_MCP_TOKEN';
/** A per-session Codex runtime's signed caller value (see getSessionReaderCodexArgs). */
export const SESSION_CALLER_ENV_VAR = 'AEGIS_SESSION_MCP_CALLER';
export interface SessionHttpServerInfo { url: string; port: number; token: string }
let pending: Promise<SessionHttpServerInfo> | null = null;
let http: Server | null = null;

/**
 * Names the Aegis session a provider runtime serves, for session-bound tools
 * (designs). The value is `<sessionId>.<signature>`, signed with the server
 * token, so it cannot name another session. Never model-visible.
 */
export const SESSION_CALLER_HEADER = 'x-aegis-session';
/** A runtime serving many sessions from one MCP entry (OpenCode) names its
 * resolver here; calls are then attributed from their request `_meta`. */
export const SESSION_RESOLVER_HEADER = 'x-aegis-session-resolver';
const metaResolvers = new Map<string, SessionMetaResolver>();
export function registerSessionMetaResolver(name: string, resolve: SessionMetaResolver): () => void {
  metaResolvers.set(name, resolve);
  return () => {
    if (metaResolvers.get(name) === resolve) metaResolvers.delete(name);
  };
}

const sign = (token: string, sessionId: string) => createHmac('sha256', token).update(sessionId).digest('base64url');
export function sessionCallerValue(token: string, sessionId: string): string {
  return `${sessionId}.${sign(token, sessionId)}`;
}
export function verifySessionCaller(token: string, value: string | undefined): string | null {
  if (!value) return null;
  const dot = value.lastIndexOf('.');
  if (dot <= 0) return null;
  const sessionId = value.slice(0, dot);
  const expected = Buffer.from(sign(token, sessionId));
  const actual = Buffer.from(value.slice(dot + 1));
  return expected.length === actual.length && timingSafeEqual(expected, actual) ? sessionId : null;
}
const header = (req: IncomingMessage, name: string) => {
  const value = req.headers[name];
  return Array.isArray(value) ? value[0] : value;
};

/** Kimi's entry for Aegis's widget and design tools. */
export const KIMI_WIDGET_SERVER_NAME = 'aegis-widgets';

export async function handleSessionMcpRequest(req: IncomingMessage, res: ServerResponse, token: string): Promise<void> {
  const requestUrl = new URL(req.url || '/', 'http://127.0.0.1');
  if (requestUrl.pathname !== '/mcp') {
    res.writeHead(404).end();
    return;
  }
  if (req.headers.authorization !== `Bearer ${token}`) {
    res.writeHead(401).end();
    return;
  }
  const callerHeader = header(req, SESSION_CALLER_HEADER);
  const callerSessionId = verifySessionCaller(token, callerHeader);
  const resolverName = header(req, SESSION_RESOLVER_HEADER);
  const resolveFromMeta = resolverName ? metaResolvers.get(resolverName) : undefined;
  if ((callerHeader && !callerSessionId) || (resolverName && !resolveFromMeta)) {
    res.writeHead(403).end();
    return;
  }
  const { StreamableHTTPServerTransport } = require('@modelcontextprotocol/sdk/server/streamableHttp.js');
  // `?tools=a,b` narrows the server to those tools (Kimi's and ACP design entries);
  // `?compact=1` serves compact tool descriptions/schemas so agents with tight
  // customization token budgets (such as `agy acp`'s 20k budget) never evict design_create.
  const only = requestUrl.searchParams.get('tools');
  const compact = requestUrl.searchParams.get('compact') === '1';
  const server = buildSessionMcpServer({
    ...(only ? { only: new Set(only.split(',').map(name => name.trim()).filter(Boolean)) } : {}),
    ...(compact ? { compact: true } : {}),
    ...(callerSessionId ? { callerSessionId } : {}),
    ...(resolveFromMeta ? { resolveFromMeta } : {}),
  });
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.on('close', () => { void transport.close(); void server.close(); });
  await server.connect(transport);
  await transport.handleRequest(req, res);
}

/**
 * Set the token before any provider process starts: a Kimi daemon reads the
 * token for its widget entry from the environment it inherits.
 */
export function primeSessionToken(): void {
  if (!process.env[SESSION_TOKEN_ENV_VAR]) process.env[SESSION_TOKEN_ENV_VAR] = randomUUID();
}

export function ensureSessionHttpServer(): Promise<SessionHttpServerInfo> {
  if (pending) return pending;
  pending = (async () => {
    const token = process.env[SESSION_TOKEN_ENV_VAR] || randomUUID();
    const server = createServer((req, res) => {
      void handleSessionMcpRequest(req, res, token).catch(error => {
        console.warn('Conversation reader request failed:', error);
        if (!res.headersSent) res.writeHead(500);
        res.end();
      });
    });
    try {
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
      });
      server.unref();
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('Conversation reader did not bind a port.');
      const info = { url: `http://127.0.0.1:${address.port}/mcp`, port: address.port, token };
      process.env[SESSION_TOKEN_ENV_VAR] = token;
      http = server;
      return info;
    } catch (error) {
      server.close();
      throw error;
    }
  })();
  void pending.catch(() => { pending = null; });
  return pending;
}

export function disposeSessionHttpServer(): void {
  http?.close();
  http = null;
  pending = null;
}

// Runtime-only descriptor. Never persist this endpoint in a user's agent config.
// `sessionId` binds the runtime to one Aegis session (needed by design tools);
// `resolver` names a registered _meta resolver for runtimes serving many.
export async function getSessionReaderHttpConfig(scope: { sessionId?: string; resolver?: string } = {}) {
  const info = await ensureSessionHttpServer();
  const headers: Record<string, string> = { Authorization: `Bearer ${info.token}` };
  if (scope.sessionId) headers[SESSION_CALLER_HEADER] = sessionCallerValue(info.token, scope.sessionId);
  if (scope.resolver) headers[SESSION_RESOLVER_HEADER] = scope.resolver;
  return { type: 'http' as const, url: info.url, headers };
}

/**
 * Kimi takes MCP servers only from its global mcp.json, so its widget and
 * design tools are an entry there: this instance's URL, narrowed to those
 * tools, with the token named by an environment variable (never written to
 * the file). Design calls are attributed from the caller's history.
 */
export async function writeKimiWidgetEntry(): Promise<void> {
  const info = await ensureSessionHttpServer();
  kimiWidgetUrl = `${info.url}?tools=${[SHOW_WIDGET_TOOL, WIDGET_GUIDE_TOOL, START_SESSION_TOOL, ...DESIGN_TOOL_NAMES, ...PAGE_TOOL_NAMES].join(',')}`;
  upsertKimiMcpServerRaw(KIMI_WIDGET_SERVER_NAME, { url: kimiWidgetUrl, bearerTokenEnvVar: SESSION_TOKEN_ENV_VAR });
}

let kimiWidgetUrl: string | null = null;

/** On quit: drop the entry if it still points at this instance (another
 * running Aegis may have rewritten it since). Synchronous. */
export function releaseKimiWidgetEntrySync(): void {
  const url = kimiWidgetUrl;
  if (!url) return;
  try {
    removeKimiMcpServerRaw(KIMI_WIDGET_SERVER_NAME, (entry) => entry.url === url);
  } catch (error) {
    console.warn('Failed to remove the kimi widget MCP entry on quit:', error);
  }
}

/**
 * The Codex entry, as `-c` arguments plus the environment it reads. With
 * `callerSessionId` (a Codex app-server serving that one Aegis session) the
 * entry sends the signed session header, read from the process environment
 * like the token so neither appears in the argv.
 */
export async function getSessionReaderCodexArgs(callerSessionId?: string): Promise<{ args: string[]; env: Record<string, string> }> {
  const info = await ensureSessionHttpServer();
  const caller = callerSessionId ? `,env_http_headers={${JSON.stringify(SESSION_CALLER_HEADER)}="${SESSION_CALLER_ENV_VAR}"}` : '';
  return {
    args: ['-c', `mcp_servers.aegis-sessions={url=${JSON.stringify(info.url)},bearer_token_env_var="${SESSION_TOKEN_ENV_VAR}"${caller},enabled=true}`],
    env: callerSessionId ? { [SESSION_CALLER_ENV_VAR]: sessionCallerValue(info.token, callerSessionId) } : {},
  };
}

/** Private project-level MCP entry name for runtimes that share one global server (OpenCode, Kimi). */
export const MAIN_BOT_MCP_SERVER_NAME = 'aegis-main-bot';

/**
 * Gives OpenCode the main bot's tools ONLY inside Aegis Bot's own private folder
 * (`<userData>/main-bot/opencode.json`), never touching `~/.config/opencode/opencode.json`
 * or any user project.
 */
export async function syncOpenCodeMainBotProjectMcp(cwd: string, sessionId: string): Promise<void> {
  if (!cwd || !isMainBotSession(sessionId)) return;
  const info = await ensureSessionHttpServer();
  mkdirSync(cwd, { recursive: true });
  const configPath = join(cwd, 'opencode.json');
  const existing = readJsonConfigForUpdate<Record<string, unknown>>(configPath);
  const mcp = existing.mcp && typeof existing.mcp === 'object' && !Array.isArray(existing.mcp)
    ? { ...(existing.mcp as Record<string, unknown>) }
    : {};
  mcp[MAIN_BOT_MCP_SERVER_NAME] = {
    type: 'remote',
    url: `${info.url}?tools=${MAIN_BOT_TOOL_NAMES.join(',')}`,
    headers: {
      Authorization: `Bearer ${info.token}`,
      [SESSION_CALLER_HEADER]: sessionCallerValue(info.token, sessionId),
    },
  };
  writeJsonConfigAtomic(configPath, { ...existing, mcp }, { mode: 0o600 });
}

/**
 * Gives Kimi Code the main bot's tools ONLY inside Aegis Bot's own private folder
 * (`<userData>/main-bot/.kimi-code/mcp.json`), never touching `~/.kimi-code/mcp.json`
 * or `~/.kimi/mcp.json`.
 */
export async function syncKimiMainBotProjectMcp(cwd: string, sessionId: string): Promise<void> {
  if (!cwd || !isMainBotSession(sessionId)) return;
  const info = await ensureSessionHttpServer();
  const dir = join(cwd, '.kimi-code');
  mkdirSync(dir, { recursive: true });
  const configPath = join(dir, 'mcp.json');
  const existing = readJsonConfigForUpdate<Record<string, unknown>>(configPath);
  const mcpServers = existing.mcpServers && typeof existing.mcpServers === 'object' && !Array.isArray(existing.mcpServers)
    ? { ...(existing.mcpServers as Record<string, unknown>) }
    : {};
  mcpServers[MAIN_BOT_MCP_SERVER_NAME] = {
    url: `${info.url}?tools=${MAIN_BOT_TOOL_NAMES.join(',')}`,
    bearerTokenEnvVar: SESSION_TOKEN_ENV_VAR,
    headers: {
      [SESSION_CALLER_HEADER]: sessionCallerValue(info.token, sessionId),
    },
  };
  writeJsonConfigAtomic(configPath, { ...existing, mcpServers }, { mode: 0o600 });
}
