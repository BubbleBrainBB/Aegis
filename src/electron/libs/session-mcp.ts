import { z } from 'zod';
import { READ_SESSION_DESCRIPTION, readSessionTool } from './session-reference';
import { START_WORKFLOW_DESCRIPTION, startWorkflowSchema, startWorkflowTool, type StartWorkflowArgs } from './workflow/chat-entry';
import { START_WORKFLOW_TOOL } from '../../shared/workflow';
import { isStartSessionToolName, PROPOSE_FOLLOW_UP_TOOL, START_SESSION_TOOL, WITHDRAW_FOLLOW_UP_TOOL } from '../../shared/follow-up';
import { getWorkflowSessionPolicy } from './workflow/session-hooks';
import {
  PROPOSE_FOLLOW_UP_DESCRIPTION, proposeFollowUpSchema, proposeFollowUpTool,
  WITHDRAW_FOLLOW_UP_DESCRIPTION, withdrawFollowUpSchema, withdrawFollowUpTool,
  START_SESSION_DESCRIPTION, startSessionSchema, startSessionTool,
} from './follow-up/tool';
import type { ProposeArgs, StartSessionArgs } from './follow-up/service';
import {
  SHOW_WIDGET_DESCRIPTION, SHOW_WIDGET_TOOL, showWidgetAnnotations, showWidgetSchema, showWidgetTool,
  WIDGET_GUIDE_DESCRIPTION, WIDGET_GUIDE_TOOL, widgetGuideSchema, widgetGuideTool,
} from './widget-tool';
import { DESIGN_TOOL_SPECS, designMcpContent, designToolAnnotations, runDesignTool } from '../design/tools';
import { findToolCallerSessionId } from './tool-caller-attribution';
import { DESIGN_CANVAS_TOOL_NAMES, designToolNameOf, type DesignToolName } from '../../shared/design-tools';
import { REPORT_STATUS_TOOL } from '../../shared/turn-report';
import { PAGE_TOOL_SPECS, pageMcpContent, pageToolAnnotations, runPageTool } from './pages/tools';
import { pageToolNameOf } from '../../shared/pages';
import { reportClaudeStatus, reportStatus, reportStatusDescription, reportStatusSchema, type ReportStatusArgs } from './turn-report-tool';
import { isMainBotSession, MAIN_BOT_TOOL_SPECS, mainBotMcpContent, mainBotToolAnnotations, runMainBotTool } from './main-bot/tools';

export const SESSION_MCP_SERVER_NAME = 'aegis-sessions';
const schema = {
  sessionId: z.string().describe('The Aegis session ID from a conversation link, or a task number such as 128.'),
  cursor: z.string().optional(),
  limit: z.number().int().min(1).max(20).optional(),
  maxMessageChars: z.number().int().min(1).max(12000).optional(),
};
const annotations = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
const workflowAnnotations = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };
// Writes only Aegis's own record of the turn, so it runs without approval.
const reportStatusAnnotations = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };

/** Maps a tool call's request `_meta` to the Aegis session that made it. */
export type SessionMetaResolver = (
  meta: Record<string, unknown> | undefined,
  options?: { direct?: boolean },
) => Promise<string | null>;

/**
 * The session an HTTP design call belongs to: the runtime's signed session
 * header, else its request meta, else the caller's history.
 */
async function designCaller(
  name: DesignToolName,
  args: Record<string, unknown>,
  context: { signal?: AbortSignal; _meta?: Record<string, unknown> } | undefined,
  options: { callerSessionId?: string; resolveFromMeta?: SessionMetaResolver },
): Promise<string | null> {
  if (options.callerSessionId) return options.callerSessionId;
  const fromMeta = options.resolveFromMeta ? await options.resolveFromMeta(context?._meta).catch(() => null) : null;
  return fromMeta ?? findToolCallerSessionId((tool) => designToolNameOf(tool) === name, args, context?.signal);
}

/**
 * A compact declaration also leaves out what the SDK writes into every tool
 * without saying anything: the JSON Schema dialect marker (these schemas use
 * only keywords every dialect reads alike), the "no tasks" execution note
 * (MCP's default when absent), and inside the schema an empty `properties`
 * and `additionalProperties: {}`, which is what `type: object` means by
 * itself. About 92 bytes a tool, for an agent that counts every declaration
 * against a budget (agy: 20,000 tokens for skills, workflows, subagents and
 * MCP tools together). Descriptions and what a schema accepts are untouched.
 */
export function compactToolDeclaration<T extends Record<string, unknown>>(tool: T): T {
  const { execution, ...rest } = tool;
  const forbidsTasks = isRecord(execution) && Object.keys(execution).length === 1 && execution.taskSupport === 'forbidden';
  const declaration: Record<string, unknown> = forbidsTasks || execution === undefined ? rest : { ...rest, execution };
  if (isRecord(declaration.inputSchema)) {
    const { $schema: _dialect, ...inputSchema } = declaration.inputSchema;
    declaration.inputSchema = withoutNoOpKeywords(inputSchema, true);
  }
  return declaration as T;
}

/** One schema without the keywords that constrain nothing. The tool's own `properties` stays, empty or not. */
function withoutNoOpKeywords(schema: Record<string, unknown>, root = false): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  const inner = (value: unknown) => (isRecord(value) ? withoutNoOpKeywords(value) : value);
  for (const [keyword, value] of Object.entries(schema)) {
    if (keyword === 'properties' && isRecord(value)) {
      if (!root && Object.keys(value).length === 0) continue;
      result.properties = Object.fromEntries(Object.entries(value).map(([name, property]) => [name, inner(property)]));
    } else if (keyword === 'additionalProperties' && isRecord(value)) {
      if (Object.keys(value).length > 0) result.additionalProperties = withoutNoOpKeywords(value);
    } else if (keyword === 'items') {
      result.items = Array.isArray(value) ? value.map(inner) : inner(value);
    } else if ((keyword === 'anyOf' || keyword === 'oneOf' || keyword === 'allOf') && Array.isArray(value)) {
      result[keyword] = value.map(inner);
    } else {
      result[keyword] = value;
    }
  }
  return result;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

type McpMessage = { result?: { tools?: unknown } & Record<string, unknown> } & Record<string, unknown>;
type McpTransport = { send(message: McpMessage, options?: unknown): Promise<void> };

/** Every tool list a compact server sends, on whichever transport it is connected to. */
function sendCompactToolLists(server: { connect(transport: McpTransport): Promise<void> }): void {
  const connect = server.connect.bind(server);
  server.connect = (transport) => {
    const send = transport.send.bind(transport);
    transport.send = (message, sendOptions) => {
      const tools = message.result?.tools;
      return send(
        Array.isArray(tools) ? { ...message, result: { ...message.result, tools: tools.map((tool) => (isRecord(tool) ? compactToolDeclaration(tool) : tool)) } } : message,
        sendOptions,
      );
    };
    return connect(transport);
  };
}

/**
 * `only` limits the server to some tools: Kimi's process-global entry asks
 * for the widget and design tools alone. `callerSessionId` (a signed header)
 * or `resolveFromMeta` say which session calls; design tools need one.
 * `compact` serves the short descriptions and schemas, for an agent with a
 * tight budget for what it is told about tools.
 */
export function buildSessionMcpServer(options: {
  only?: ReadonlySet<string>;
  callerSessionId?: string;
  resolveFromMeta?: SessionMetaResolver;
  compact?: boolean;
} = {}) {
  // Electron compiles to CJS; node10 resolution cannot resolve the SDK export map.
  const { McpServer } = require('@modelcontextprotocol/sdk/server/mcp.js');
  const server = new McpServer({ name: SESSION_MCP_SERVER_NAME, version: '0.1.0' });
  const offers = (name: string) => !options.only || options.only.has(name);
  if (offers('read_session')) {
    server.registerTool('read_session', {
      description: READ_SESSION_DESCRIPTION, inputSchema: schema, annotations,
    }, readSessionTool);
  }
  // HTTP calls carry no caller identity; the workflow entry attributes them
  // to the session whose history holds the matching pending tool call.
  if (offers(START_WORKFLOW_TOOL)) {
    server.registerTool(START_WORKFLOW_TOOL, {
      description: START_WORKFLOW_DESCRIPTION, inputSchema: startWorkflowSchema, annotations: workflowAnnotations,
    }, (args: StartWorkflowArgs) => startWorkflowTool(null, args));
  }
  // Stateless: the chat draws the widget from the call's input.
  if (offers(SHOW_WIDGET_TOOL)) {
    server.registerTool(SHOW_WIDGET_TOOL, {
      description: SHOW_WIDGET_DESCRIPTION, inputSchema: showWidgetSchema, annotations: showWidgetAnnotations,
    }, showWidgetTool);
  }
  if (offers(WIDGET_GUIDE_TOOL)) {
    server.registerTool(WIDGET_GUIDE_TOOL, {
      description: WIDGET_GUIDE_DESCRIPTION, inputSchema: widgetGuideSchema, annotations: showWidgetAnnotations,
    }, widgetGuideTool);
  }
  // Only for a caller the runtime names (signed header or request meta): a
  // report must never land on a session guessed from history.
  if (offers(REPORT_STATUS_TOOL) && (options.callerSessionId || options.resolveFromMeta)) {
    server.registerTool(REPORT_STATUS_TOOL, {
      // No background wake over HTTP, so no "in_progress".
      description: reportStatusDescription(false), inputSchema: reportStatusSchema(false), annotations: reportStatusAnnotations,
    }, async (args: ReportStatusArgs, context?: { _meta?: Record<string, unknown> }) => {
      const sessionId = options.callerSessionId
        // Direct: a subagent's report must not speak for its parent's turn.
        ?? await options.resolveFromMeta?.(context?._meta, { direct: true }).catch(() => null);
      if (!sessionId) {
        return { content: [{ type: 'text', text: 'Only the main agent of an Aegis conversation can report its status.' }], isError: true };
      }
      return reportStatus(sessionId, args);
    });
  }
  // Only for a caller the runtime names, as with report_status, or for Kimi's
  // entry (`only`), whose calls are matched to the session holding the call. A
  // workflow member never sees it: its workflow owns its work.
  const startSessionCaller = options.callerSessionId && getWorkflowSessionPolicy(options.callerSessionId) ? null : options;
  if (offers(START_SESSION_TOOL) && startSessionCaller && (options.callerSessionId || options.resolveFromMeta || options.only)) {
    server.registerTool(START_SESSION_TOOL, {
      description: START_SESSION_DESCRIPTION, inputSchema: startSessionSchema, annotations: workflowAnnotations,
    }, async (args: StartSessionArgs, context?: { signal?: AbortSignal; _meta?: Record<string, unknown> }) => {
      const sessionId = options.callerSessionId
        // Direct: only the conversation's main agent starts sessions.
        ?? await options.resolveFromMeta?.(context?._meta, { direct: true }).catch(() => null)
        ?? (options.only ? await findToolCallerSessionId(isStartSessionToolName, args, context?.signal) : null);
      if (!sessionId) {
        return { content: [{ type: 'text', text: 'Only the main agent of an Aegis conversation can start a session.' }], isError: true };
      }
      return startSessionTool(sessionId, args, context);
    });
  }
  // Pages are the person's, not a conversation's: every caller gets them. One
  // the runtime names is recorded as the agent that made the change.
  for (const spec of PAGE_TOOL_SPECS) {
    if (!offers(spec.name)) continue;
    server.registerTool(spec.name, {
      description: options.compact ? spec.compactDescription : spec.description,
      inputSchema: options.compact ? (spec.compactShape ?? spec.shape) : spec.shape,
      annotations: pageToolAnnotations(spec.readOnly),
    }, async (args: Record<string, unknown>, context?: { signal?: AbortSignal; _meta?: Record<string, unknown> }) => {
      const sessionId = options.callerSessionId
        ?? (options.resolveFromMeta ? await options.resolveFromMeta(context?._meta).catch(() => null) : null)
        // Kimi's entry names no caller: a change is matched to the session holding the call.
        ?? (options.only && !spec.readOnly ? await findToolCallerSessionId((tool) => pageToolNameOf(tool) === spec.name, args, context?.signal).catch(() => null) : null);
      return pageMcpContent(runPageTool(spec.name, sessionId, args));
    });
  }
  const canvasTools = new Set<string>(DESIGN_CANVAS_TOOL_NAMES);
  for (const spec of DESIGN_TOOL_SPECS) {
    if (!offers(spec.name)) continue;
    server.registerTool(spec.name, {
      description: options.compact ? (spec.compactDescription ?? spec.description) : spec.description,
      inputSchema: options.compact ? (spec.compactShape ?? spec.shape) : spec.shape,
      annotations: designToolAnnotations(spec.readOnly, canvasTools.has(spec.name), spec.openWorld),
    }, async (args: Record<string, unknown>, context?: { signal?: AbortSignal; _meta?: Record<string, unknown>; requestId?: string | number }) => {
      const sessionId = await designCaller(spec.name, args, context, options);
      if (!sessionId) {
        return designMcpContent({
          text: 'No Aegis conversation has this call in flight, so the design cannot be found. Try the call again.',
          isError: true,
        });
      }
      return designMcpContent(await runDesignTool(spec.name, sessionId, args, {
        signal: context?.signal,
        toolCallId: context?.requestId !== undefined ? String(context.requestId) : undefined,
      }));
    });
  }
  // Main bot tools: offered strictly to Aegis's own conversation (verified via signed callerSessionId).
  if (options.callerSessionId && isMainBotSession(options.callerSessionId)) {
    for (const spec of MAIN_BOT_TOOL_SPECS) {
      if (!offers(spec.name)) continue;
      server.registerTool(spec.name, {
        description: options.compact ? spec.compactDescription : spec.description,
        inputSchema: options.compact ? (spec.compactShape ?? spec.shape) : spec.shape,
        annotations: mainBotToolAnnotations,
      }, async (args: Record<string, unknown>) => mainBotMcpContent(await runMainBotTool(spec.name, args)));
    }
  }
  if (options.compact) sendCompactToolLists(server);
  return server;
}

/**
 * In-process server for one Claude or Qoder session. `callerSessionId`
 * identifies the session for start_workflow, the follow-up tools,
 * start_session, report_status and the design tools; workflow members get none of the
 * first four, and follow-up sessions no proposal tools (they may still
 * start a session when their user asks). HTTP servers never offer the
 * proposal tools: their caller is not bound to the session.
 */
export async function createSessionSdkMcpServer(
  options: { callerSessionId?: string; workflows?: boolean; followUps?: boolean; subSessions?: boolean; turnReports?: boolean } = {},
) {
  const dynamicImport = new Function('specifier', 'return import(specifier)') as
    (specifier: string) => Promise<typeof import('@anthropic-ai/claude-agent-sdk')>;
  const sdk = await dynamicImport('@anthropic-ai/claude-agent-sdk');
  return sdk.createSdkMcpServer({
    name: SESSION_MCP_SERVER_NAME, version: '0.1.0',
    tools: [
      sdk.tool('read_session', READ_SESSION_DESCRIPTION, schema, readSessionTool, { annotations }),
      ...(options.workflows && options.callerSessionId
        ? [sdk.tool(START_WORKFLOW_TOOL, START_WORKFLOW_DESCRIPTION, startWorkflowSchema,
          (args: StartWorkflowArgs) => startWorkflowTool(options.callerSessionId!, args),
          // Always in the prompt: the agent should not have to discover it through tool search.
          { annotations: workflowAnnotations, alwaysLoad: true })]
        : []),
      ...(options.followUps && options.callerSessionId
        ? [
          sdk.tool(PROPOSE_FOLLOW_UP_TOOL, PROPOSE_FOLLOW_UP_DESCRIPTION, proposeFollowUpSchema,
            (args: ProposeArgs, extra: unknown) => proposeFollowUpTool(options.callerSessionId!, args, extra),
            { annotations: workflowAnnotations, alwaysLoad: true }),
          sdk.tool(WITHDRAW_FOLLOW_UP_TOOL, WITHDRAW_FOLLOW_UP_DESCRIPTION, withdrawFollowUpSchema,
            (args: { proposal_id: string }) => withdrawFollowUpTool(options.callerSessionId!, args),
            { annotations: workflowAnnotations }),
        ]
        : []),
      ...(options.subSessions && options.callerSessionId
        ? [sdk.tool(START_SESSION_TOOL, START_SESSION_DESCRIPTION, startSessionSchema,
          (args: StartSessionArgs, extra: unknown) => startSessionTool(options.callerSessionId!, args, extra),
          { annotations: workflowAnnotations, alwaysLoad: true })]
        : []),
      ...(options.turnReports && options.callerSessionId
        // Claude's background tasks wake the session, so it may report "in_progress".
        ? [sdk.tool(REPORT_STATUS_TOOL, reportStatusDescription(true), reportStatusSchema(true),
          (args: ReportStatusArgs, extra: unknown) => reportClaudeStatus(options.callerSessionId!, args, extra),
          // Always in the prompt: the agent must know it exists before its turn ends.
          { annotations: reportStatusAnnotations, alwaysLoad: true })]
        : []),
      // Always in the prompt, so the agent reaches for it when a visual helps.
      sdk.tool(SHOW_WIDGET_TOOL, SHOW_WIDGET_DESCRIPTION, showWidgetSchema, showWidgetTool,
        { annotations: showWidgetAnnotations, alwaysLoad: true }),
      sdk.tool(WIDGET_GUIDE_TOOL, WIDGET_GUIDE_DESCRIPTION, widgetGuideSchema, widgetGuideTool,
        { annotations: showWidgetAnnotations, alwaysLoad: true }),
      // The person's pages: found through tool search, like read_session.
      ...PAGE_TOOL_SPECS.map((spec) => sdk.tool(spec.name, spec.description, spec.shape,
        // The SDK types handlers per literal schema; these share one shape type.
        (async (args: Record<string, unknown>) => pageMcpContent(runPageTool(spec.name, options.callerSessionId, args))) as never,
        { annotations: pageToolAnnotations(spec.readOnly) })),
      // Design tools act on this session's designs.
      ...(options.callerSessionId
        ? DESIGN_TOOL_SPECS.map((spec) => sdk.tool(spec.name, spec.description, spec.shape,
          // The SDK types handlers per literal schema; these share one shape type.
          (async (args: Record<string, unknown>, extra: { signal?: AbortSignal } | undefined) =>
            designMcpContent(await runDesignTool(spec.name, options.callerSessionId!, args, { signal: extra?.signal }))) as never,
          { annotations: designToolAnnotations(spec.readOnly, (DESIGN_CANVAS_TOOL_NAMES as readonly string[]).includes(spec.name), spec.openWorld), alwaysLoad: true }))
        : []),
      // Main bot tools: strictly for Aegis's own conversation, always loaded without tool search.
      ...(options.callerSessionId && isMainBotSession(options.callerSessionId)
        ? MAIN_BOT_TOOL_SPECS.map((spec) => sdk.tool(spec.name, spec.description, spec.shape,
          (async (args: Record<string, unknown>) => mainBotMcpContent(await runMainBotTool(spec.name, args))) as never,
          { annotations: mainBotToolAnnotations, alwaysLoad: true }))
        : []),
    ],
  });
}
