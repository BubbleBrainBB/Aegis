import { codexAttention, type CodexAttention } from '../../shared/codex-async-questions';
import { uniquePictures, type TaskPicture } from '../../shared/remote/pictures';
import { opensTurn } from '../../shared/turn-boundary';
import { copyComputerUseFrames } from './codex-computer-use';
import { removeTaskPictures } from '../remote/picture-files';
import { readKimiTurnRecords, type KimiTurnRecord } from './kimi-usage-history';
import { addAgentCost, addCostByType, apiCostWeights, emptyCostByType, emptyCostDetails, usageTokenParts, validUsd, type UsageTypeParts } from './agent-cost';
import { estimateCodexUsageCost, estimateCodexUsageCostParts, CODEX_API_PRICING_VERIFIED_AT, ASTRA_63_PRICING_VERIFIED_AT } from './codex-pricing';
import { readCodexRollout, readCodexUsageThreads } from './codex-usage-threads';
import { canonicalProjectPath } from './project-paths';
import type { SessionOrganizationChange, SessionOrganizationSnapshot } from '../../shared/session-organization';
import type { SessionPullRequest } from '../../shared/types';
import type { TurnReport } from '../../shared/turn-report';
import {
  extractAssistantPreviewFromMessage,
  extractLatestAssistantPreview,
} from '../../shared/assistant-preview';
import Database from 'better-sqlite3';
import { app } from 'electron';
import { createHash } from 'crypto';
import { readFile } from 'fs/promises';
import { existsSync, mkdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'fs';
import { homedir } from 'os';
import { join } from 'path';
import { v4 as uuidv4 } from 'uuid';
import { AUTOMATION_FAILURES_BEFORE_PAUSE, DEFAULT_WORKSPACE_CHANNEL_ID } from '../../shared/types';
import { normalizeCodexReasoningEffort } from '../../shared/codex-reasoning';
import { normalizeDeepseekAgentPreset } from '../../shared/deepseek-agent-preset';
import { DEEPSEEK_COST_ACCOUNTING, LEGACY_DEEPSEEK_COST_ACCOUNTING, canRepriceDeepseekV1, estimateDeepseekUsageCost } from './deepseek-pricing';
import { promptWithReviewComments } from '../../shared/review-comments';
import { minimaxModelName } from '../../shared/minimax-model';
import { MAIN_BOT_ROLE, isMainBotHandoffPromptMessage } from '../../shared/main-bot';
import type { SessionRow, StreamMessage, SessionStatus } from '../types';
import type { ArtifactRow, DerivedSummaryRow } from '../types';
import type {
  ChatSessionSearchResult,
  ClaudeAccessMode,
  ClaudeExecutionMode,
  ClaudeReasoningEffort,
  AgentProvider,
  AutomationDefinition,
  AutomationRunRecord,
  AutomationRunStatus,
  AutomationSchedule,
  AutomationRuntimeConfig,
  UpsertAutomationInput,
  CodexExecutionMode,
  CodexPermissionMode,
  CodexReasoningEffort,
  DeepseekAgentPreset,
  OpenCodePermissionMode,
  ClaudeModelUsage,
  LatestClaudeModelUsage,
  ClaudeUsageModelSummary,
  ClaudeUsageRangeDays,
  ClaudeUsageReport,
  Usage,
  UsageCostByType,
  SessionSource,
  SessionScope,
  SessionTeamMode,
  ThreadEnvironmentMode,
} from '../../shared/types';

let db: Database.Database | null = null;
// Keyed by `${provider}:${rangeDays}` — Claude-protocol providers (claude,
// kimi, grok, pi) all store Claude-shaped result messages and share this cache.
const claudeUsageReportCache = new Map<
  string,
  { version: number; dayStart: number; checkedAt: number; report: ClaudeUsageReport }
>();
// Recheck external state by the next 60s UI poll. Unchanged owned files
// need no expensive JSONL replay, even if another client has been busy.
const USAGE_RECHECK_MS = 45_000;
const codexUsageReportCache = new Map<
  ClaudeUsageRangeDays,
  { version: number; dayStart: number; checkedAt: number; signature: string; report: ClaudeUsageReport }
>();
const opencodeUsageReportCache = new Map<
  ClaudeUsageRangeDays,
  { version: number; dayStart: number; checkedAt: number; report: ClaudeUsageReport }
>();
let claudeUsageReportDataVersion = 0;
let codexUsageReportDataVersion = 0;
let opencodeUsageReportDataVersion = 0;
const EXTERNALIZED_MESSAGE_THRESHOLD_BYTES = 64 * 1024;
const MESSAGE_PAYLOAD_ARTIFACT_KIND = 'message-payload';
const MAX_SEARCH_TEXT_CHARS = 12_000;

type ExternalizedMessagePointer = {
  __aegisStorage: 'external-message-payload-v1';
  artifactKind: typeof MESSAGE_PAYLOAD_ARTIFACT_KIND;
  artifactPath: string;
  commandPreview?: Extract<StreamMessage, { type: 'user' }>;
};

type MessageArtifactPersistenceRecord = {
  kind: typeof MESSAGE_PAYLOAD_ARTIFACT_KIND;
  filePath: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
};

type MessagePersistenceRecord = {
  id: string;
  sessionId: string;
  messageType: string;
  sourceOrigin: SessionSource;
  searchText: string;
  sortKey: number;
  parentTurnId: string | null;
  data: string;
  createdAt: number;
  artifact?: MessageArtifactPersistenceRecord;
};

interface AutomationRow {
  id: string;
  name: string;
  project_cwd: string;
  prompt: string;
  provider: AgentProvider;
  model: string | null;
  codex_reasoning_effort: CodexReasoningEffort | null;
  codex_fast_mode: number | null;
  schedule_kind: AutomationSchedule['kind'];
  schedule_time_of_day: string | null;
  schedule_day_of_week: number | null;
  schedule_interval_minutes: number | null;
  schedule_run_at: number | null;
  enabled: number;
  next_run_at: number | null;
  last_run_at: number | null;
  last_run_status: AutomationRunStatus | null;
  last_run_session_id: string | null;
  run_count: number | null;
  failure_count: number | null;
  bot_id: string | null;
  paused_reason: string | null;
  consecutive_failures: number | null;
  created_at: number;
  updated_at: number;
}

interface AutomationRunRow {
  id: string;
  automation_id: string;
  session_id: string | null;
  status: AutomationRunStatus;
  error: string | null;
  started_at: number | null;
  finished_at: number | null;
  created_at: number;
}

function normalizeClaudeAccessMode(
  value?: string | null
): ClaudeAccessMode {
  switch ((value || '').trim()) {
    case 'fullAccess':
    case 'bypassPermissions':
      return 'bypassPermissions';
    case 'acceptEdits':
    case 'plan':
    case 'dontAsk':
    case 'auto':
      return value as ClaudeAccessMode;
    default:
      return 'default';
  }
}

function normalizeClaudeExecutionMode(
  value?: string | null,
  accessMode?: string | null
): ClaudeExecutionMode {
  if (normalizeClaudeAccessMode(accessMode) === 'plan') {
    return 'plan';
  }
  return value === 'plan' ? 'plan' : 'execute';
}

function normalizeClaudeReasoningEffort(
  value?: string | null
): ClaudeReasoningEffort {
  switch ((value || '').trim().toLowerCase()) {
    case 'low':
    case 'medium':
    case 'high':
    case 'xhigh':
    case 'max':
      return value!.trim().toLowerCase() as ClaudeReasoningEffort;
    default:
      return 'high';
  }
}

function normalizeCodexPermissionMode(
  value?: string | null
): CodexPermissionMode {
  if (value === 'fullAccess' || value === 'fullAuto') {
    return 'fullAccess';
  }
  if (value === 'auto' || value === 'autoReview') {
    return 'auto';
  }
  return 'defaultPermissions';
}

function normalizeCodexExecutionMode(
  value?: string | null
): CodexExecutionMode {
  return value === 'plan' ? 'plan' : 'execute';
}

function normalizeOpenCodePermissionMode(
  value?: string | null
): OpenCodePermissionMode {
  if (value === 'plan') {
    return 'plan';
  }

  return value === 'fullAccess' || value === 'fullAuto'
    ? 'fullAccess'
    : 'defaultPermissions';
}

function normalizeWorkspaceChannelId(value?: string | null): string {
  const trimmed = value?.trim();
  return trimmed || DEFAULT_WORKSPACE_CHANNEL_ID;
}

function normalizeSessionScope(value?: string | null): SessionScope {
  return value === 'dm' ? 'dm' : 'project';
}

function normalizeSessionTeamMode(value?: string | null): SessionTeamMode {
  return value === 'solo' || value === 'team' || value === 'manual'
    ? value
    : 'channel_default';
}

function normalizeAutomationProvider(value?: string | null): AgentProvider {
  return value === 'claude' ||
    value === 'codex' ||
    value === 'opencode' ||
    value === 'kimi' ||
    value === 'grok' ||
    value === 'pi' ||
    value === 'qoder' ||
    value === 'bubble' ||
    value === 'deepseek' ||
    value === 'devin' ||
    value === 'mimo' ||
    value === 'minimax' ||
    value === 'antigravity'
    ? value
    : 'claude';
}

function parseAutomationTimeOfDay(value?: string | null): { hours: number; minutes: number; text: string } {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value?.trim() || '');
  const hours = match ? Math.min(23, Math.max(0, Number(match[1]))) : 9;
  const minutes = match ? Math.min(59, Math.max(0, Number(match[2]))) : 0;
  return {
    hours,
    minutes,
    text: `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`,
  };
}

function normalizeAutomationSchedule(schedule?: AutomationSchedule | null): AutomationSchedule {
  const kind = schedule?.kind === 'once' ||
    schedule?.kind === 'weekly' ||
    schedule?.kind === 'interval'
    ? schedule.kind
    : 'daily';
  const time = parseAutomationTimeOfDay(schedule?.timeOfDay);
  const dayOfWeek =
    typeof schedule?.dayOfWeek === 'number' && Number.isFinite(schedule.dayOfWeek)
      ? Math.min(6, Math.max(0, Math.floor(schedule.dayOfWeek)))
      : 1;
  const intervalMinutes =
    typeof schedule?.intervalMinutes === 'number' && Number.isFinite(schedule.intervalMinutes)
      ? Math.max(1, Math.floor(schedule.intervalMinutes))
      : 60;
  const runAt =
    typeof schedule?.runAt === 'number' && Number.isFinite(schedule.runAt)
      ? Math.max(0, Math.floor(schedule.runAt))
      : Date.now();

  if (kind === 'once') {
    return { kind, runAt };
  }
  if (kind === 'weekly') {
    return { kind, timeOfDay: time.text, dayOfWeek };
  }
  if (kind === 'interval') {
    return { kind, intervalMinutes };
  }
  return { kind: 'daily', timeOfDay: time.text };
}

function computeNextAutomationRunAt(schedule: AutomationSchedule, from = Date.now()): number | null {
  const normalized = normalizeAutomationSchedule(schedule);
  if (normalized.kind === 'once') {
    const runAt = normalized.runAt || 0;
    return runAt > from ? runAt : null;
  }
  if (normalized.kind === 'interval') {
    const intervalMinutes = normalized.intervalMinutes || 60;
    return from + intervalMinutes * 60 * 1000;
  }

  const time = parseAutomationTimeOfDay(normalized.timeOfDay);
  const next = new Date(from);
  next.setHours(time.hours, time.minutes, 0, 0);

  if (normalized.kind === 'weekly') {
    const targetDay = normalized.dayOfWeek ?? 1;
    const currentDay = next.getDay();
    let daysToAdd = targetDay - currentDay;
    if (daysToAdd < 0 || (daysToAdd === 0 && next.getTime() <= from)) {
      daysToAdd += 7;
    }
    next.setDate(next.getDate() + daysToAdd);
    return next.getTime();
  }

  if (next.getTime() <= from) {
    next.setDate(next.getDate() + 1);
  }
  return next.getTime();
}

function normalizeAutomationRuntime(runtime?: AutomationRuntimeConfig | null): AutomationRuntimeConfig {
  const provider = normalizeAutomationProvider(runtime?.provider);
  return {
    provider,
    model: runtime?.model?.trim() || null,
    codexReasoningEffort:
      provider === 'codex'
        ? runtime?.codexReasoningEffort || null
        : null,
    codexFastMode: provider === 'codex' ? runtime?.codexFastMode === true : false,
  };
}

function normalizeAutomationInput(input: UpsertAutomationInput): {
  id: string;
  name: string;
  projectCwd: string;
  prompt: string;
  schedule: AutomationSchedule;
  runtime: AutomationRuntimeConfig;
  botId: string | null;
  enabled: boolean;
} {
  const name = input.name?.trim();
  const botId = input.botId?.trim() || null;
  // A bot does its kind of work in every project: the prompt says where, so none is kept.
  const projectCwd = botId ? '' : input.projectCwd?.trim() || '';
  const prompt = input.prompt?.trim();
  if (!name) {
    throw new Error('Automation name is required.');
  }
  if (!botId && !projectCwd) {
    throw new Error('Project folder is required.');
  }
  if (!prompt) {
    throw new Error('Prompt is required.');
  }
  return {
    id: input.id?.trim() || uuidv4(),
    name,
    projectCwd,
    prompt,
    schedule: normalizeAutomationSchedule(input.schedule),
    runtime: normalizeAutomationRuntime(input.runtime),
    botId,
    enabled: input.enabled !== false,
  };
}

// 初始化数据库
export function initialize(): void {
  const dbPath = join(app.getPath('userData'), 'sessions.db');
  db = new Database(dbPath);

  // 启用 WAL 模式
  db.pragma('journal_mode = WAL');

  // 创建表
  db.exec(`
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      claude_session_id TEXT,
      codex_session_id TEXT,
      opencode_session_id TEXT,
      kimi_session_id TEXT,
      grok_session_id TEXT,
      pi_session_id TEXT,
      qoder_session_id TEXT,
      bubble_session_id TEXT,
      deepseek_session_id TEXT,
      deepseek_agent_preset TEXT DEFAULT 'standard',
      devin_session_id TEXT,
      mimo_session_id TEXT,
      minimax_session_id TEXT,
      antigravity_session_id TEXT,
      provider TEXT NOT NULL DEFAULT 'claude',
      model TEXT,
      conversation_scope TEXT DEFAULT 'project',
      agent_id TEXT,
      betas TEXT,
      claude_access_mode TEXT DEFAULT 'default',
      claude_execution_mode TEXT DEFAULT 'execute',
      claude_reasoning_effort TEXT DEFAULT 'high',
      codex_execution_mode TEXT DEFAULT 'execute',
      codex_permission_mode TEXT DEFAULT 'defaultPermissions',
      codex_reasoning_effort TEXT,
      codex_fast_mode INTEGER DEFAULT 0,
      opencode_permission_mode TEXT DEFAULT 'defaultPermissions',
      bubble_permission_mode TEXT,
      bubble_plan_exit_mode TEXT,
      devin_permission_mode TEXT,
      mimo_permission_mode TEXT,
      minimax_permission_mode TEXT,
      antigravity_permission_mode TEXT,
      status TEXT NOT NULL DEFAULT 'idle',
      cwd TEXT,
      allowed_tools TEXT,
      last_prompt TEXT,
      session_origin TEXT NOT NULL DEFAULT 'aegis',
      external_file_path TEXT,
      external_file_mtime INTEGER,
      hidden_from_threads INTEGER DEFAULT 0,
      workspace_channel_id TEXT,
      team_mode TEXT DEFAULT 'channel_default',
      team_id TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      message_type TEXT,
      source_origin TEXT,
      search_text TEXT,
      sort_key INTEGER,
      parent_turn_id TEXT,
      delegate_call_id TEXT,
      delegate_run_id TEXT,
      data TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS codex_attention (
      message_id TEXT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS agent_profiles (
      id TEXT PRIMARY KEY,
      data TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS team_profiles (
      id TEXT PRIMARY KEY,
      data TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS artifacts (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      message_id TEXT,
      kind TEXT NOT NULL,
      file_path TEXT NOT NULL,
      mime_type TEXT,
      size_bytes INTEGER,
      sha256 TEXT,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE,
      FOREIGN KEY (message_id) REFERENCES messages(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS derived_summaries (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      message_id TEXT,
      scope TEXT NOT NULL,
      source_ids TEXT,
      summary TEXT NOT NULL,
      model TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE,
      FOREIGN KEY (message_id) REFERENCES messages(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS project_sources (
      project_cwd TEXT NOT NULL,
      source_path TEXT NOT NULL,
      PRIMARY KEY (project_cwd, source_path)
    );

    CREATE TABLE IF NOT EXISTS session_sections (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS session_organization (
      session_id TEXT PRIMARY KEY,
      archived INTEGER NOT NULL DEFAULT 0,
      unread INTEGER NOT NULL DEFAULT 0,
      section_id TEXT,
      FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE,
      FOREIGN KEY (section_id) REFERENCES session_sections(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS session_pull_requests (
      session_id TEXT NOT NULL,
      url TEXT NOT NULL,
      data_json TEXT NOT NULL,
      PRIMARY KEY (session_id, url),
      FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS session_environment_notes (
      session_id TEXT PRIMARY KEY,
      note TEXT NOT NULL,
      updated_at INTEGER NOT NULL,
      FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS search_index (
      message_id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      source_origin TEXT NOT NULL,
      text TEXT NOT NULL,
      updated_at INTEGER NOT NULL,
      FOREIGN KEY (message_id) REFERENCES messages(id) ON DELETE CASCADE,
      FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS automations (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      project_cwd TEXT NOT NULL,
      prompt TEXT NOT NULL,
      provider TEXT NOT NULL,
      model TEXT,
      codex_reasoning_effort TEXT,
      codex_fast_mode INTEGER DEFAULT 0,
      team_mode TEXT DEFAULT 'channel_default',
      team_id TEXT,
      schedule_kind TEXT NOT NULL,
      schedule_time_of_day TEXT,
      schedule_day_of_week INTEGER,
      schedule_interval_minutes INTEGER,
      schedule_run_at INTEGER,
      enabled INTEGER NOT NULL DEFAULT 1,
      next_run_at INTEGER,
      last_run_at INTEGER,
      last_run_status TEXT,
      last_run_session_id TEXT,
      run_count INTEGER NOT NULL DEFAULT 0,
      failure_count INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS automation_runs (
      id TEXT PRIMARY KEY,
      automation_id TEXT NOT NULL,
      session_id TEXT,
      status TEXT NOT NULL,
      error TEXT,
      started_at INTEGER,
      finished_at INTEGER,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (automation_id) REFERENCES automations(id) ON DELETE CASCADE,
      FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE SET NULL
    );
  `);

  // Automations a bot runs, and ones paused after failing a few times in a row.
  ensureColumn('automations', 'bot_id', 'TEXT');
  ensureColumn('automations', 'paused_reason', 'TEXT');
  ensureColumn('automations', 'consecutive_failures', 'INTEGER NOT NULL DEFAULT 0');

  ensureColumn('session_organization', 'manual_status', 'TEXT');
  // Tasks closed before this column existed stay closed: only a run from now on opens one.
  ensureColumn('session_organization', 'kept_open', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('sessions', 'codex_session_id', 'TEXT');
  ensureColumn('sessions', 'opencode_session_id', 'TEXT');
  ensureColumn('sessions', 'kimi_session_id', 'TEXT');
  ensureColumn('sessions', 'grok_session_id', 'TEXT');
  ensureColumn('sessions', 'pi_session_id', 'TEXT');
  ensureColumn('sessions', 'qoder_session_id', 'TEXT');
  ensureColumn('sessions', 'bubble_session_id', 'TEXT');
  ensureColumn('sessions', 'deepseek_session_id', 'TEXT');
  ensureColumn('sessions', 'deepseek_agent_preset', "TEXT DEFAULT 'standard'");
  ensureColumn('sessions', 'devin_session_id', 'TEXT');
  ensureColumn('sessions', 'mimo_session_id', 'TEXT');
  ensureColumn('sessions', 'minimax_session_id', 'TEXT');
  ensureColumn('sessions', 'antigravity_session_id', 'TEXT');
  ensureColumn('sessions', 'provider', "TEXT NOT NULL DEFAULT 'claude'");
  ensureColumn('sessions', 'model', 'TEXT');
  ensureColumn('sessions', 'conversation_scope', "TEXT DEFAULT 'project'");
  ensureColumn('sessions', 'agent_id', 'TEXT');
  ensureColumn('sessions', 'betas', 'TEXT');
  ensureColumn('sessions', 'claude_access_mode', "TEXT DEFAULT 'default'");
  ensureColumn('sessions', 'claude_execution_mode', "TEXT DEFAULT 'execute'");
  ensureColumn('sessions', 'claude_reasoning_effort', "TEXT DEFAULT 'high'");
  ensureColumn('sessions', 'codex_execution_mode', "TEXT DEFAULT 'execute'");
  ensureColumn('sessions', 'codex_permission_mode', "TEXT DEFAULT 'defaultPermissions'");
  ensureColumn('sessions', 'codex_reasoning_effort', 'TEXT');
  ensureColumn('sessions', 'codex_fast_mode', 'INTEGER DEFAULT 0');
  ensureColumn('sessions', 'opencode_permission_mode', "TEXT DEFAULT 'defaultPermissions'");
  // No default: a session from before these existed has said no mode yet.
  ensureColumn('sessions', 'bubble_permission_mode', 'TEXT');
  ensureColumn('sessions', 'bubble_plan_exit_mode', 'TEXT');
  ensureColumn('sessions', 'devin_permission_mode', 'TEXT');
  ensureColumn('sessions', 'mimo_permission_mode', 'TEXT');
  ensureColumn('sessions', 'minimax_permission_mode', 'TEXT');
  ensureColumn('sessions', 'antigravity_permission_mode', 'TEXT');
  ensureColumn('sessions', 'todo_state', "TEXT DEFAULT 'todo'");
  ensureColumn('sessions', 'pinned', 'INTEGER DEFAULT 0');
  ensureColumn('sessions', 'folder_path', 'TEXT');
  ensureColumn('sessions', 'session_origin', "TEXT NOT NULL DEFAULT 'aegis'");
  ensureColumn('sessions', 'external_file_path', 'TEXT');
  ensureColumn('sessions', 'external_file_mtime', 'INTEGER');
  ensureColumn('sessions', 'hidden_from_threads', 'INTEGER DEFAULT 0');
  ensureColumn('sessions', 'workspace_channel_id', 'TEXT');
  ensureColumn('sessions', 'team_mode', "TEXT DEFAULT 'channel_default'");
  ensureColumn('sessions', 'team_id', 'TEXT');
  ensureColumn('sessions', 'project_cwd', 'TEXT');
  ensureColumn('sessions', 'is_chat', 'INTEGER DEFAULT 0');
  // 'main' marks the main bot's one conversation (libs/main-bot).
  ensureColumn('sessions', 'session_role', 'TEXT');
  ensureColumn('sessions', 'env_mode', "TEXT DEFAULT 'local'");
  ensureColumn('sessions', 'worktree_path', 'TEXT');
  ensureColumn('sessions', 'associated_worktree_path', 'TEXT');
  ensureColumn('sessions', 'agent_worktree_path', 'TEXT');
  ensureColumn('sessions', 'associated_worktree_branch', 'TEXT');
  ensureColumn('sessions', 'associated_worktree_ref', 'TEXT');
  ensureColumn('sessions', 'handoff_source_provider', 'TEXT');
  ensureColumn('sessions', 'handoff_pending', 'INTEGER DEFAULT 0');
  ensureColumn('sessions', 'handoff_source_session_id', 'TEXT');
  // The agent's report of how its latest turn ended (shared/turn-report.ts), as JSON.
  ensureColumn('sessions', 'turn_report', 'TEXT');
  // Plain-text snippet of the latest top-level assistant reply, for sidebar previews.
  ensureColumn('sessions', 'last_assistant_preview', 'TEXT');
  // The task's short number (#128); see assignTaskNumber.
  ensureColumn('sessions', 'task_number', 'INTEGER');
  getDb().exec(`
    CREATE TABLE IF NOT EXISTS task_number_sequence (id INTEGER PRIMARY KEY CHECK (id = 1), last INTEGER NOT NULL);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_sessions_task_number ON sessions(task_number);
  `);
  // What was read from Devin's own session database, per Devin session (see readDevinOwnRequests).
  getDb().exec(`
    CREATE TABLE IF NOT EXISTS devin_request_cache (
      db_path TEXT NOT NULL,
      devin_session_id TEXT NOT NULL,
      version INTEGER NOT NULL,
      last_row_id INTEGER NOT NULL,
      row_count INTEGER NOT NULL,
      requests TEXT NOT NULL,
      PRIMARY KEY (db_path, devin_session_id)
    );
  `);
  ensureColumn('messages', 'message_type', 'TEXT');
  ensureColumn('messages', 'source_origin', 'TEXT');
  ensureColumn('messages', 'search_text', 'TEXT');
  ensureColumn('messages', 'sort_key', 'INTEGER');
  ensureColumn('messages', 'parent_turn_id', 'TEXT');

  // persona 脚手架清退：builtin_memory 管线从未启用，物理表一并清掉
  getDb().exec(`
    DROP TABLE IF EXISTS builtin_memory_rollouts;
    DROP TABLE IF EXISTS builtin_memory_candidates;
    DROP TABLE IF EXISTS builtin_memory_consolidations;
  `);

  // 自动扇出（run group）编排层已移除：这两张表只在本分支存在过，直接清掉。
  // sessions.run_group_id / automations.fan_out_variants 残留列无害，随行读写忽略。
  getDb().exec(`
    DROP INDEX IF EXISTS idx_sessions_run_group;
    DROP TABLE IF EXISTS run_groups;
    DROP TABLE IF EXISTS custom_runtimes;
  `);

  // 内置 Aegis runtime 已下线：清理残留的 aegis provider 会话与自动化
  try {
    getDb().prepare('DELETE FROM sessions WHERE provider = ?').run('aegis');
  } catch {
    // 表/列不存在时忽略
  }
  try {
    getDb().prepare('DELETE FROM automations WHERE provider = ?').run('aegis');
  } catch {
    // 忽略
  }

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_messages_session_id ON messages(session_id);
    CREATE INDEX IF NOT EXISTS idx_messages_session_order ON messages(session_id, COALESCE(sort_key, created_at), created_at);
    CREATE INDEX IF NOT EXISTS idx_messages_session_type ON messages(session_id, message_type);
    CREATE INDEX IF NOT EXISTS idx_messages_created_at ON messages(created_at);
    CREATE INDEX IF NOT EXISTS idx_messages_sort_key ON messages(sort_key);
    CREATE INDEX IF NOT EXISTS idx_messages_message_type ON messages(message_type);
    CREATE INDEX IF NOT EXISTS idx_messages_parent_turn_id ON messages(parent_turn_id);
    CREATE INDEX IF NOT EXISTS idx_agent_profiles_updated_at ON agent_profiles(updated_at);
    CREATE INDEX IF NOT EXISTS idx_team_profiles_updated_at ON team_profiles(updated_at);
    CREATE INDEX IF NOT EXISTS idx_artifacts_session_id ON artifacts(session_id);
    CREATE INDEX IF NOT EXISTS idx_derived_summaries_session_id ON derived_summaries(session_id);
    CREATE INDEX IF NOT EXISTS idx_session_environment_notes_updated ON session_environment_notes(updated_at);
    CREATE INDEX IF NOT EXISTS idx_search_index_session_id ON search_index(session_id);
    CREATE INDEX IF NOT EXISTS idx_automations_next_run ON automations(enabled, next_run_at);
    CREATE INDEX IF NOT EXISTS idx_automations_project ON automations(project_cwd, updated_at);
    CREATE INDEX IF NOT EXISTS idx_automation_runs_automation_created ON automation_runs(automation_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_automation_runs_status ON automation_runs(status, created_at);
  `);

  purgeImportedClaudeCodeSessions();
  numberUnnumberedTasks();

  const backfilledCount = backfillClaudeSessionModelsFromInitMessages();
  if (backfilledCount > 0) {
    console.log(`[session-store] Backfilled ${backfilledCount} Claude session model values from init messages.`);
  }
  // Each of these reads every stored message to bring rows written by an
  // older version up to date: about a second, at every launch, on a database
  // of 220,000 messages (1 GB). Rows written since are stored the way these
  // leave them, so each pass is needed once per database.
  runStoredRowPassOnce('message-metadata', backfillMessageMetadata);
  runStoredRowPassOnce('externalized-message-payloads', backfillExternalizedMessagePayloads);
  runStoredRowPassOnce('search-index-text', rebalanceSearchIndexText);
  // Existing Question Cards predate the pending index. Restrict this one-time
  // pass to candidate Codex rows, including large externalized replies.
  runStoredRowPassOnce('codex-attention', () => {
    const candidates = getDb().prepare(`
      SELECT m.id, m.session_id, m.data, m.created_at FROM messages m
      JOIN sessions s ON s.id = m.session_id
      WHERE s.provider = 'codex' AND m.message_type = 'assistant'
        AND (instr(m.data, '"codexQuestion"') OR instr(m.data, '"__aegisStorage"'))
    `);
    const insert = getDb().prepare('INSERT OR IGNORE INTO codex_attention(message_id) VALUES (?)');
    const pending: string[] = [];
    for (const row of candidates.iterate() as Iterable<StoredAttentionRow>) {
      if (readStoredAttention(row)) pending.push(row.id);
    }
    getDb().transaction(() => { for (const id of pending) insert.run(id); })();
  });
  // Records kept for tasks that are gone, or in a layout this version does not read.
  getDb().prepare(`
    DELETE FROM devin_request_cache
    WHERE version != ? OR devin_session_id NOT IN (SELECT devin_session_id FROM sessions WHERE devin_session_id IS NOT NULL)
  `).run(DEVIN_REQUEST_CACHE_VERSION);
  // Copies are marked when they are made now (copySessionHistory), so the
  // unmarked ones are all from before: found once, there are none to find
  // again, and looking read every stored result at each launch.
  runStoredRowPassOnce('results-copied-before-marking', () => {
    const markedCopies = markResultsCopiedBeforeMarking();
    if (markedCopies > 0) {
      console.log(`[session-store] Marked ${markedCopies} results copied by earlier forks and handoffs; usage reports no longer count them twice.`);
    }
  });
  runStoredRowPassOnce('last-assistant-preview', () => {
    const filled = backfillLastAssistantPreviews();
    if (filled > 0) {
      console.log(`[session-store] Backfilled ${filled} session assistant previews.`);
    }
  });
}

/**
 * Give a task the next short number (#128), the handle it is named by. Numbers
 * count up per machine and come from their own sequence, not from the rows, so
 * a deleted task's number never passes to another one.
 */
function assignTaskNumber(sessionId: string): void {
  const database = getDb();
  database.transaction(() => {
    database.prepare('INSERT INTO task_number_sequence (id, last) VALUES (1, 1) ON CONFLICT(id) DO UPDATE SET last = last + 1').run();
    database.prepare('UPDATE sessions SET task_number = (SELECT last FROM task_number_sequence WHERE id = 1) WHERE id = ? AND task_number IS NULL').run(sessionId);
  })();
}

/**
 * Runs a pass over stored rows once per database, and remembers by name that
 * it ran. Only for passes that mend what an older version wrote and that
 * nothing written since can need again. Schema work (tables, columns) is not
 * run this way: it is cheap and runs at every launch, so a column added later
 * can never be skipped. A pass whose work changes gets a new name.
 */
function runStoredRowPassOnce(name: string, pass: () => void): void {
  const database = getDb();
  database.exec('CREATE TABLE IF NOT EXISTS stored_row_passes (name TEXT PRIMARY KEY, completed_at INTEGER NOT NULL)');
  if (database.prepare('SELECT 1 FROM stored_row_passes WHERE name = ?').get(name)) return;
  pass();
  database.prepare('INSERT OR REPLACE INTO stored_row_passes (name, completed_at) VALUES (?, ?)').run(name, Date.now());
}

/** Tasks from before numbers existed get theirs in the order they were created. */
function numberUnnumberedTasks(): void {
  const database = getDb();
  const rows = database
    .prepare('SELECT id FROM sessions WHERE task_number IS NULL AND COALESCE(hidden_from_threads, 0) = 0 ORDER BY created_at, rowid')
    .all() as Array<{ id: string }>;
  database.transaction(() => rows.forEach((row) => assignTaskNumber(row.id)))();
}

function ensureColumn(table: string, column: string, definition: string): void {
  const rows = getDb().prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  if (rows.some((row) => row.name === column)) {
    return;
  }
  getDb().exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}

function invalidateClaudeUsageReportCache(): void {
  claudeUsageReportDataVersion += 1;
  claudeUsageReportCache.clear();
  codexUsageReportDataVersion += 1;
  codexUsageReportCache.clear();
  opencodeUsageReportDataVersion += 1;
  opencodeUsageReportCache.clear();
}

function purgeImportedClaudeCodeSessions(): void {
  const database = getDb();
  const sessionRows = database
    .prepare(`SELECT id FROM sessions WHERE session_origin = 'claude_code'`)
    .all() as Array<{ id: string }>;

  if (sessionRows.length === 0) {
    return;
  }

  const sessionIds = sessionRows.map((row) => row.id);
  const selectArtifactRows = database.prepare('SELECT file_path FROM artifacts WHERE session_id = ?');
  const artifactPaths = sessionIds.flatMap((sessionId) =>
    (selectArtifactRows.all(sessionId) as Array<{ file_path: string }>).map((row) => row.file_path)
  );

  const deleteSearchIndex = database.prepare('DELETE FROM search_index WHERE session_id = ?');
  const deleteDerivedSummaries = database.prepare('DELETE FROM derived_summaries WHERE session_id = ?');
  const deleteArtifacts = database.prepare('DELETE FROM artifacts WHERE session_id = ?');
  const deleteMessages = database.prepare('DELETE FROM messages WHERE session_id = ?');
  const deleteSession = database.prepare('DELETE FROM sessions WHERE id = ?');

  const purgeTransaction = database.transaction((ids: string[]) => {
    for (const sessionId of ids) {
      deleteSearchIndex.run(sessionId);
      deleteDerivedSummaries.run(sessionId);
      deleteArtifacts.run(sessionId);
      deleteMessages.run(sessionId);
      deleteSession.run(sessionId);
    }
  });

  purgeTransaction(sessionIds);
  deleteArtifactFiles(artifactPaths);
  for (const sessionId of sessionIds) {
    removeTaskPictures(join(app.getPath('userData'), 'task-pictures'), sessionId);
    try {
      rmSync(join(getMessageArtifactsRoot(), sessionId), { recursive: true, force: true });
    } catch {
      // ignore cleanup failures
    }
  }
  invalidateClaudeUsageReportCache();
  console.log(`[session-store] Purged ${sessionIds.length} imported Claude Code local history session(s).`);
}

function extractMessageType(message: StreamMessage): string {
  return message.type;
}

function extractSearchableMessageText(message: StreamMessage): string {
  if (message.type === 'user_prompt') {
    return promptWithReviewComments(message.prompt || '', message.reviewComments);
  }

  if (message.type === 'assistant') {
    return message.message.content
      .map((block) => {
        if (block.type === 'text') return block.text;
        if (block.type === 'thinking') return block.thinking;
        if (block.type === 'tool_use') {
          try {
            return `${block.name} ${JSON.stringify(block.input)}`;
          } catch {
            return block.name;
          }
        }
        return '';
      })
      .filter(Boolean)
      .join('\n')
      .trim();
  }

  if (message.type === 'user') {
    return message.message.content
      .map((block) => {
        if (block.type === 'text') return block.text;
        if (block.type === 'tool_result') return block.content;
        return '';
      })
      .filter(Boolean)
      .join('\n')
      .trim();
  }

  if (message.type === 'system') {
    if (message.subtype === 'compact_boundary') {
      return 'Conversation compacted';
    }
    if (message.subtype === 'background_task_ended') {
      return message.outcome.summary || message.outcome.description || '';
    }
    if (message.subtype === 'available_commands_update') {
      return message.availableCommands.map((command) => `${command.name} ${command.description}`).join('\n');
    }
    if (message.subtype === 'init') {
      return `${message.model} ${message.cwd}`;
    }
  }

  if (message.type === 'result') {
    return message.subtype || '';
  }

  return '';
}

function normalizeSearchText(text: string): string {
  if (!text) {
    return '';
  }

  if (text.length <= MAX_SEARCH_TEXT_CHARS) {
    return text;
  }

  const headLength = 8_000;
  const tailLength = 3_500;
  return `${text.slice(0, headLength)}\n\n[...truncated for search index...]\n\n${text.slice(-tailLength)}`;
}

function getSessionSourceOrigin(sessionId: string): SessionSource {
  const row = getDb().prepare(
    'SELECT session_origin, provider FROM sessions WHERE id = ?'
  ).get(sessionId) as { session_origin?: string | null; provider?: string | null } | undefined;

  if (!row) {
    return 'aegis';
  }

  if (row.session_origin === 'claude_remote') {
    return 'claude_remote';
  }
  if (row.provider === 'codex') {
    return 'codex_local';
  }
  if (row.provider === 'opencode') {
    return 'opencode_local';
  }
  if (row.provider === 'kimi') {
    return 'kimi_local';
  }
  if (row.provider === 'grok') {
    return 'grok_local';
  }
  if (row.provider === 'pi') {
    return 'pi_local';
  }
  if (row.provider === 'qoder') {
    return 'qoder_local';
  }
  if (row.provider === 'bubble') {
    return 'bubble_local';
  }
  if (row.provider === 'deepseek') {
    return 'deepseek_local';
  }
  if (row.provider === 'devin') {
    return 'devin_local';
  }
  if (row.provider === 'mimo') {
    return 'mimo_local';
  }
  if (row.provider === 'minimax') {
    return 'minimax_local';
  }
  if (row.provider === 'antigravity') {
    return 'antigravity_local';
  }
  return 'aegis';
}

function getMessageArtifactsRoot(): string {
  const root = join(app.getPath('userData'), 'message-artifacts');
  mkdirSync(root, { recursive: true });
  return root;
}

function getMessageArtifactPath(sessionId: string, messageId: string): string {
  const sessionDir = join(getMessageArtifactsRoot(), sessionId);
  mkdirSync(sessionDir, { recursive: true });
  return join(sessionDir, `${messageId}.json`);
}

function isExternalizedMessagePointer(value: unknown): value is ExternalizedMessagePointer {
  return (
    typeof value === 'object' &&
    value !== null &&
    '__aegisStorage' in value &&
    (value as { __aegisStorage?: unknown }).__aegisStorage === 'external-message-payload-v1'
  );
}

function shouldExternalizeMessagePayload(message: StreamMessage, rawData: string): boolean {
  if (message.type === 'stream_event') {
    return false;
  }

  return Buffer.byteLength(rawData, 'utf8') >= EXTERNALIZED_MESSAGE_THRESHOLD_BYTES;
}

// Only defer a single plain command result. Never replace the authoritative
// transcript (history copies, exports and context reconstruction need it).
function commandPreview(message: StreamMessage): ExternalizedMessagePointer['commandPreview'] {
  if (message.type !== 'user' || message.message.content.length !== 1 || !message.uuid) return;
  const block = message.message.content[0];
  if (block.type !== 'tool_result' || block.execution?.commandOutput !== 'text'
    || block.content.length <= 120_000 || block.displayContent || block.images || block.mediaRefs) return;
  return {
    ...message,
    message: { content: [{
      ...block,
      content: block.content.slice(-2048),
      execution: { ...block.execution, outputMessageId: message.uuid },
    }] },
  };
}

function externalizeMessagePayload(
  sessionId: string,
  messageId: string,
  rawData: string,
  message: StreamMessage
): { storedData: string; artifact: MessageArtifactPersistenceRecord } {
  const filePath = getMessageArtifactPath(sessionId, messageId);
  writeFileSync(filePath, rawData, 'utf8');

  const sizeBytes = Buffer.byteLength(rawData, 'utf8');
  const sha256 = createHash('sha256').update(rawData).digest('hex');
  const pointer: ExternalizedMessagePointer = {
    __aegisStorage: 'external-message-payload-v1',
    artifactKind: MESSAGE_PAYLOAD_ARTIFACT_KIND,
    artifactPath: filePath,
    commandPreview: commandPreview(message),
  };

  return {
    storedData: JSON.stringify(pointer),
    artifact: {
      kind: MESSAGE_PAYLOAD_ARTIFACT_KIND,
      filePath,
      mimeType: 'application/json',
      sizeBytes,
      sha256,
    },
  };
}

function readStoredMessagePayload(data: string, createdAt: number, previewCommands = false): StreamMessage {
  const parsed = JSON.parse(data) as StreamMessage | ExternalizedMessagePointer;
  const materialized = isExternalizedMessagePointer(parsed)
    ? (previewCommands && parsed.commandPreview) || (JSON.parse(readFileSync(parsed.artifactPath, 'utf8')) as StreamMessage)
    : (parsed as StreamMessage);

  if (typeof (materialized as StreamMessage & { createdAt?: number }).createdAt !== 'number') {
    (materialized as StreamMessage & { createdAt?: number }).createdAt = createdAt;
  }

  return materialized;
}

function buildUnavailableStoredMessage(createdAt: number, reason: string): StreamMessage {
  return {
    type: 'assistant',
    uuid: uuidv4(),
    createdAt,
    message: {
      content: [
        {
          type: 'text',
          text: `[stored message payload unavailable: ${reason}]`,
        },
      ],
    },
  };
}

function buildMessagePersistenceRecord(
  sessionId: string,
  sourceOrigin: SessionSource,
  message: StreamMessage,
  sortKey?: number
): MessagePersistenceRecord {
  const createdAt =
    typeof (message as StreamMessage & { createdAt?: number }).createdAt === 'number'
      ? ((message as StreamMessage & { createdAt?: number }).createdAt as number)
      : Date.now();
  const id = (message as { uuid?: string }).uuid || uuidv4();
  const rawData = JSON.stringify(message);
  const externalized = shouldExternalizeMessagePayload(message, rawData)
    ? externalizeMessagePayload(sessionId, id, rawData, message)
    : null;

  return {
    id,
    sessionId,
    messageType: extractMessageType(message),
    sourceOrigin,
    searchText: normalizeSearchText(extractSearchableMessageText(message)),
    sortKey: sortKey ?? createdAt,
    parentTurnId: typeof message.parentTurnId === 'string' ? message.parentTurnId : null,
    data: externalized?.storedData || rawData,
    createdAt,
    artifact: externalized?.artifact,
  };
}

function upsertMessagePayloadArtifact(
  sessionId: string,
  messageId: string,
  artifact: MessageArtifactPersistenceRecord
): void {
  const existing = getDb().prepare(`
    SELECT id, file_path
    FROM artifacts
    WHERE session_id = ? AND message_id = ? AND kind = ?
    LIMIT 1
  `).get(sessionId, messageId, MESSAGE_PAYLOAD_ARTIFACT_KIND) as { id: string; file_path: string } | undefined;

  if (existing) {
    getDb().prepare(`
      UPDATE artifacts
      SET file_path = ?, mime_type = ?, size_bytes = ?, sha256 = ?
      WHERE id = ?
    `).run(artifact.filePath, artifact.mimeType, artifact.sizeBytes, artifact.sha256, existing.id);
    if (existing.file_path !== artifact.filePath) {
      try {
        unlinkSync(existing.file_path);
      } catch {
        // ignore stale artifact file cleanup failures
      }
    }
    return;
  }

  addArtifact({
    sessionId,
    messageId,
    kind: artifact.kind,
    filePath: artifact.filePath,
    mimeType: artifact.mimeType,
    sizeBytes: artifact.sizeBytes,
    sha256: artifact.sha256,
  });
}

function deleteArtifactFiles(filePaths: string[]): void {
  for (const filePath of filePaths) {
    try {
      unlinkSync(filePath);
    } catch {
      // ignore cleanup failures
    }
  }
}

function listMessagePayloadArtifactsForSession(sessionId: string): Array<{ id: string; message_id: string | null; file_path: string }> {
  return getDb().prepare(`
    SELECT id, message_id, file_path
    FROM artifacts
    WHERE session_id = ? AND kind = ?
  `).all(sessionId, MESSAGE_PAYLOAD_ARTIFACT_KIND) as Array<{ id: string; message_id: string | null; file_path: string }>;
}

function deleteMessagePayloadArtifactForMessage(sessionId: string, messageId: string): void {
  const rows = getDb().prepare(`
    SELECT id, file_path
    FROM artifacts
    WHERE session_id = ? AND message_id = ? AND kind = ?
  `).all(sessionId, messageId, MESSAGE_PAYLOAD_ARTIFACT_KIND) as Array<{ id: string; file_path: string }>;

  if (rows.length === 0) {
    return;
  }

  const deleteStmt = getDb().prepare('DELETE FROM artifacts WHERE id = ?');
  for (const row of rows) {
    deleteStmt.run(row.id);
    try {
      unlinkSync(row.file_path);
    } catch {
      // ignore cleanup failures
    }
  }
}

function backfillMessageMetadata(): void {
  const rows = getDb().prepare(`
    SELECT m.id, m.session_id, m.data, m.created_at, s.session_origin, s.provider
    FROM messages m
    INNER JOIN sessions s ON s.id = m.session_id
    WHERE m.message_type IS NULL
       OR m.source_origin IS NULL
       OR m.search_text IS NULL
       OR m.sort_key IS NULL
  `).all() as Array<{
    id: string;
    session_id: string;
    data: string;
    created_at: number;
    session_origin: string | null;
    provider: string | null;
  }>;

  if (rows.length === 0) {
    return;
  }

  const updateStmt = getDb().prepare(`
    UPDATE messages
    SET message_type = ?, source_origin = ?, search_text = ?, sort_key = ?
    WHERE id = ?
  `);
  const upsertSearchIndexStmt = getDb().prepare(`
    INSERT INTO search_index (message_id, session_id, source_origin, text, updated_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(message_id) DO UPDATE SET
      session_id = excluded.session_id,
      source_origin = excluded.source_origin,
      text = excluded.text,
      updated_at = excluded.updated_at
  `);

  const transaction = getDb().transaction(() => {
    for (const row of rows) {
      try {
        const parsed = readStoredMessagePayload(row.data, row.created_at);
        const sourceOrigin =
          row.session_origin === 'claude_remote'
            ? 'claude_remote'
            : row.provider === 'codex'
              ? 'codex_local'
              : row.provider === 'opencode'
                ? 'opencode_local'
                : row.provider === 'kimi'
                  ? 'kimi_local'
                  : row.provider === 'grok'
                    ? 'grok_local'
                    : row.provider === 'pi'
                      ? 'pi_local'
                      : row.provider === 'qoder'
                        ? 'qoder_local'
                        : row.provider === 'bubble'
                          ? 'bubble_local'
                          : row.provider === 'deepseek'
                            ? 'deepseek_local'
                            : row.provider === 'devin'
                              ? 'devin_local'
                              : row.provider === 'mimo'
                                ? 'mimo_local'
                                : row.provider === 'minimax'
                                  ? 'minimax_local'
                                  : row.provider === 'antigravity'
                                    ? 'antigravity_local'
                                    : 'aegis';
        const searchText = normalizeSearchText(extractSearchableMessageText(parsed));
        updateStmt.run(extractMessageType(parsed), sourceOrigin, searchText, row.created_at, row.id);
        upsertSearchIndexStmt.run(row.id, row.session_id, sourceOrigin, searchText, row.created_at);
      } catch {
        continue;
      }
    }
  });

  transaction();
}

function rebalanceSearchIndexText(): void {
  const rows = getDb().prepare(`
    SELECT m.id, m.session_id, m.data, m.created_at, si.text AS indexed_text
    FROM messages m
    INNER JOIN search_index si ON si.message_id = m.id
    WHERE LENGTH(si.text) > ?
  `).all(MAX_SEARCH_TEXT_CHARS) as Array<{
    id: string;
    session_id: string;
    data: string;
    created_at: number;
    indexed_text: string;
  }>;

  if (rows.length === 0) {
    return;
  }

  const updateMessageStmt = getDb().prepare(`
    UPDATE messages
    SET search_text = ?
    WHERE id = ?
  `);
  const updateSearchIndexStmt = getDb().prepare(`
    UPDATE search_index
    SET text = ?, updated_at = ?
    WHERE message_id = ?
  `);

  const transaction = getDb().transaction(() => {
    for (const row of rows) {
      try {
        const message = readStoredMessagePayload(row.data, row.created_at);
        const nextSearchText = normalizeSearchText(extractSearchableMessageText(message));
        updateMessageStmt.run(nextSearchText, row.id);
        updateSearchIndexStmt.run(nextSearchText, row.created_at, row.id);
      } catch {
        continue;
      }
    }
  });

  transaction();
}

function backfillExternalizedMessagePayloads(): void {
  const rows = getDb().prepare(`
    SELECT m.id, m.session_id, m.data, m.created_at
    FROM messages m
    LEFT JOIN artifacts a
      ON a.message_id = m.id
      AND a.kind = ?
    WHERE a.id IS NULL
      AND LENGTH(m.data) >= ?
  `).all(MESSAGE_PAYLOAD_ARTIFACT_KIND, EXTERNALIZED_MESSAGE_THRESHOLD_BYTES / 2) as Array<{
    id: string;
    session_id: string;
    data: string;
    created_at: number;
  }>;

  if (rows.length === 0) {
    return;
  }

  const updateStmt = getDb().prepare(`
    UPDATE messages
    SET data = ?
    WHERE id = ?
  `);

  const transaction = getDb().transaction(() => {
    for (const row of rows) {
      try {
        const parsed = JSON.parse(row.data) as StreamMessage | ExternalizedMessagePointer;
        if (isExternalizedMessagePointer(parsed)) {
          continue;
        }
        if (!shouldExternalizeMessagePayload(parsed as StreamMessage, row.data)) {
          continue;
        }

        const externalized = externalizeMessagePayload(row.session_id, row.id, row.data, parsed);
        updateStmt.run(externalized.storedData, row.id);
        upsertMessagePayloadArtifact(row.session_id, row.id, externalized.artifact);
      } catch {
        continue;
      }
    }
  });

  transaction();
}

/** Shared connection for modules that keep their own tables in the app database (e.g. workflows). */
export function getDatabase(): Database.Database {
  return getDb();
}

// 获取数据库实例
function getDb(): Database.Database {
  if (!db) {
    throw new Error('Database not initialized');
  }
  return db;
}

/** The primary folder remains the project identity; extra roots are shared by all its chats. */
export function getProjectSources(projectCwd: string | null | undefined): string[] {
  if (!projectCwd) return [];
  const primary = canonicalProjectPath(projectCwd);
  const rows = getDb().prepare('SELECT source_path FROM project_sources WHERE project_cwd = ? ORDER BY rowid').all(primary) as { source_path: string }[];
  return [...new Set([primary, ...rows.map(row => canonicalProjectPath(row.source_path))])];
}

/** Runtime roots replace the primary checkout with the worktree, keeping extra project folders. */
/** Folders a session may use for now on top of its project's: a workflow step working in another worktree. */
const grantedFolders = new Map<string, string[]>();

/** Lets the session work in `folder` like a project folder until the returned release is called. */
export function grantSessionFolder(sessionId: string, folder: string): () => void {
  const entry = canonicalProjectPath(folder);
  grantedFolders.set(sessionId, [...(grantedFolders.get(sessionId) ?? []), entry]);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const rest = [...(grantedFolders.get(sessionId) ?? [])];
    rest.splice(rest.indexOf(entry), 1);
    if (rest.length) grantedFolders.set(sessionId, rest);
    else grantedFolders.delete(sessionId);
  };
}

export function getSessionProjectSources(sessionId: string, cwd: string): string[] {
  const granted = grantedFolders.get(sessionId) ?? [];
  const row = db ? getSession(sessionId) : undefined;
  if (!row) return [...new Set([canonicalProjectPath(cwd), ...granted])];
  const sources = getProjectSources(row.project_cwd || row.cwd);
  const replacePrimary = row.env_mode === 'worktree' && Boolean(row.worktree_path);
  return [...new Set([canonicalProjectPath(cwd), ...sources.slice(replacePrimary ? 1 : 0), ...granted])];
}

export function buildProjectSourcesContext(projectCwd: string | null | undefined, cwd: string | null | undefined, replacePrimary = false): string {
  const sources = getProjectSources(projectCwd);
  if (sources.length < 2) return '';
  const roots = [...new Set([cwd ? canonicalProjectPath(cwd) : sources[0], ...sources.slice(replacePrimary ? 1 : 0)])];
  return '\n\n<project_folders>\n' +
    'Folders attached to this project (absolute paths; additional folders are shared across its chats):\n' +
    JSON.stringify(roots) + '\nUse absolute paths for files outside the current working directory. Provider permission and plan-mode rules still apply.\n</project_folders>';
}

export function moveSessionWithProjectSources(sessionId: string, projectCwd: string, sources: string[]): void {
  getDb().transaction(() => {
    const insert = getDb().prepare('INSERT OR IGNORE INTO project_sources (project_cwd, source_path) VALUES (?, ?)');
    const row = getSession(sessionId);
    const previous = row?.project_cwd || row?.cwd;
    // A chat's folder joins the target as a source; it does not become a project.
    if (previous && !row?.is_chat) {
      const primary = canonicalProjectPath(previous);
      insert.run(primary, primary);
    }
    insert.run(projectCwd, projectCwd);
    for (const source of sources) insert.run(projectCwd, source);
    updateSessionWorkspace(sessionId, {
      projectCwd, envMode: 'local', worktreePath: null,
      associatedWorktreePath: null, associatedWorktreeBranch: null, associatedWorktreeRef: null,
    });
    // A chat moved into a project is one of the project's sessions from now on.
    getDb().prepare('UPDATE sessions SET is_chat = 0 WHERE id = ?').run(sessionId);
  })();
}

export function getSessionOrganization(): SessionOrganizationSnapshot {
  const entries = getDb().prepare('SELECT * FROM session_organization').all() as { session_id: string; archived: number; unread: number; section_id: string | null; manual_status: string | null; kept_open: number }[];
  const sections = getDb().prepare('SELECT id, name FROM session_sections ORDER BY rowid').all() as SessionOrganizationSnapshot['sections'];
  const roots = getDb().prepare('SELECT DISTINCT project_cwd FROM project_sources').all() as { project_cwd: string }[];
  const projectSources = Object.fromEntries(roots.map(row => [row.project_cwd, getProjectSources(row.project_cwd)]));
  // UI sessions may still use an alias (e.g. /var versus /private/var).
  for (const row of listSessions()) {
    const cwd = row.project_cwd || row.cwd;
    if (cwd && projectSources[canonicalProjectPath(cwd)]) projectSources[cwd] = projectSources[canonicalProjectPath(cwd)];
  }
  return { projectSources, sessions: Object.fromEntries(entries.map(row => [row.session_id, {
    archived: !!row.archived, unread: !!row.unread, sectionId: row.section_id,
    manualStatus: row.manual_status === 'review' || row.manual_status === 'completed' ? row.manual_status : null,
    keptOpen: !!row.kept_open,
  }])), sections };
}

export function changeSessionOrganization(change: SessionOrganizationChange): SessionOrganizationSnapshot {
  return getDb().transaction(() => {
    if (!change || typeof change !== 'object') throw new Error('Invalid task organization change.');
    if ('sessionId' in change) {
      const session = typeof change.sessionId === 'string' ? getSession(change.sessionId) : null;
      if (!session || session.hidden_from_threads) throw new Error('This task is no longer available.');
      if (change.kind === 'archive' && change.archived && session.status === 'running') throw new Error('Stop the task before archiving it.');
      if (change.kind === 'status' && session.status === 'running') throw new Error('Stop the task before changing its status.');
      getDb().prepare('INSERT OR IGNORE INTO session_organization (session_id) VALUES (?)').run(change.sessionId);
    }
    const name = () => {
      const value = 'name' in change && typeof change.name === 'string' ? change.name.replace(/\s+/g, ' ').trim() : '';
      if (!value || value.length > 80) throw new Error('Use a section name between 1 and 80 characters.');
      return value;
    };
    switch (change.kind) {
      case 'archive':
        if (typeof change.archived !== 'boolean') throw new Error('Invalid archive state.');
        getDb().prepare('UPDATE session_organization SET archived = ? WHERE session_id = ?').run(+change.archived, change.sessionId);
        break;
      case 'unread':
        if (typeof change.unread !== 'boolean') throw new Error('Invalid read state.');
        getDb().prepare('UPDATE session_organization SET unread = ? WHERE session_id = ?').run(+change.unread, change.sessionId);
        break;
      case 'status':
        if (change.status !== null && change.status !== 'review' && change.status !== 'completed') throw new Error('Invalid task status.');
        getDb().prepare('UPDATE session_organization SET manual_status = ? WHERE session_id = ?').run(change.status, change.sessionId);
        break;
      case 'section':
        if (change.sectionId !== null && (typeof change.sectionId !== 'string' || !getDb().prepare('SELECT id FROM session_sections WHERE id = ?').get(change.sectionId))) throw new Error('This section no longer exists.');
        getDb().prepare('UPDATE session_organization SET section_id = ? WHERE session_id = ?').run(change.sectionId, change.sessionId);
        break;
      case 'create-section': {
        const id = uuidv4();
        getDb().prepare('INSERT INTO session_sections (id, name) VALUES (?, ?)').run(id, name());
        getDb().prepare('UPDATE session_organization SET section_id = ? WHERE session_id = ?').run(id, change.sessionId);
        break;
      }
      case 'rename-section':
        if (typeof change.sectionId !== 'string' || !getDb().prepare('UPDATE session_sections SET name = ? WHERE id = ?').run(name(), change.sectionId).changes) throw new Error('This section no longer exists.');
        break;
      case 'remove-section':
        if (typeof change.sectionId !== 'string') throw new Error('Invalid section.');
        getDb().prepare('DELETE FROM session_sections WHERE id = ?').run(change.sectionId);
        break;
      default: throw new Error('Unknown organization action.');
    }
    return getSessionOrganization();
  })();
}

export function listSessionPullRequests(sessionId: string): SessionPullRequest[] {
  const rows = getDb().prepare('SELECT data_json FROM session_pull_requests WHERE session_id = ? ORDER BY rowid').all(sessionId) as { data_json: string }[];
  return rows.map(row => JSON.parse(row.data_json) as SessionPullRequest);
}

export function attachSessionPullRequest(sessionId: string, pr: SessionPullRequest): boolean {
  return getDb().prepare('INSERT OR IGNORE INTO session_pull_requests (session_id, url, data_json) VALUES (?, ?, ?)')
    .run(sessionId, pr.url, JSON.stringify(pr)).changes > 0;
}

/** Every association, oldest first, for sessions still shown in the sidebar. */
export function listAllSessionPullRequests(): { sessionId: string; pr: SessionPullRequest }[] {
  const rows = getDb().prepare(`
    SELECT spr.session_id, spr.data_json FROM session_pull_requests spr
    JOIN sessions s ON s.id = spr.session_id
    WHERE COALESCE(s.hidden_from_threads, 0) = 0
    ORDER BY spr.rowid
  `).all() as { session_id: string; data_json: string }[];
  return rows.map(row => ({ sessionId: row.session_id, pr: JSON.parse(row.data_json) as SessionPullRequest }));
}

/**
 * Store a refreshed PR state without touching the association itself. A PR
 * GitHub now reports under a new URL (owner or repository renamed) moves to
 * it, folding into an association that already has that URL.
 */
export function updateSessionPullRequestState(sessionId: string, pr: SessionPullRequest, previousUrl = pr.url): void {
  const db = getDb();
  db.transaction(() => {
    const moved = db.prepare("UPDATE OR IGNORE session_pull_requests SET url = ?, data_json = ? WHERE session_id = ? AND url = ? AND json_extract(data_json, '$.attachedAt') = ?")
      .run(pr.url, JSON.stringify(pr), sessionId, previousUrl, pr.attachedAt).changes > 0;
    if (!moved && previousUrl !== pr.url) {
      db.prepare("DELETE FROM session_pull_requests WHERE session_id = ? AND url = ? AND json_extract(data_json, '$.attachedAt') = ?")
        .run(sessionId, previousUrl, pr.attachedAt);
    }
  })();
}

export function detachSessionPullRequest(sessionId: string, url: string, attachedAt: number): void {
  // A delayed Undo must not delete a newer association of the same PR.
  getDb().prepare("DELETE FROM session_pull_requests WHERE session_id = ? AND url = ? AND json_extract(data_json, '$.attachedAt') = ?")
    .run(sessionId, url, attachedAt);
}

// 创建会话
export function createSession(params: {
  title: string;
  cwd?: string;
  projectCwd?: string | null;
  envMode?: ThreadEnvironmentMode;
  worktreePath?: string | null;
  associatedWorktreePath?: string | null;
  associatedWorktreeBranch?: string | null;
  associatedWorktreeRef?: string | null;
  allowedTools?: string;
  prompt?: string;
  provider?: 'claude' | 'codex' | 'opencode' | 'kimi' | 'grok' | 'pi' | 'qoder' | 'bubble' | 'deepseek' | 'devin' | 'mimo' | 'minimax' | 'antigravity';
  model?: string;
  scope?: SessionScope;
  agentId?: string | null;
  betas?: string[];
  claudeAccessMode?: ClaudeAccessMode;
  claudeExecutionMode?: ClaudeExecutionMode;
  claudeReasoningEffort?: ClaudeReasoningEffort;
  codexExecutionMode?: CodexExecutionMode;
  codexPermissionMode?: CodexPermissionMode;
  codexReasoningEffort?: CodexReasoningEffort | null;
  codexFastMode?: boolean;
  opencodePermissionMode?: OpenCodePermissionMode;
  deepseekAgentPreset?: DeepseekAgentPreset;
  hiddenFromThreads?: boolean;
  channelId?: string;
  teamMode?: SessionTeamMode;
  teamId?: string | null;
  isChat?: boolean;
}): SessionRow {
  const now = Date.now();
  const id = uuidv4();

  const stmt = getDb().prepare(`
    INSERT INTO sessions (id, title, provider, model, conversation_scope, agent_id, betas, claude_access_mode, claude_execution_mode, claude_reasoning_effort, codex_execution_mode, codex_permission_mode, codex_reasoning_effort, codex_fast_mode, opencode_permission_mode, deepseek_agent_preset, cwd, allowed_tools, last_prompt, todo_state, session_origin, external_file_path, external_file_mtime, hidden_from_threads, workspace_channel_id, team_mode, team_id, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'aegis', NULL, NULL, ?, ?, ?, ?, 'idle', ?, ?)
  `);

  stmt.run(
    id,
    params.title,
    params.provider || 'claude',
    params.model || null,
    normalizeSessionScope(params.scope),
    normalizeSessionScope(params.scope) === 'dm' ? params.agentId?.trim() || null : null,
    params.betas && params.betas.length > 0 ? JSON.stringify(params.betas) : null,
    params.provider === 'claude' ? normalizeClaudeAccessMode(params.claudeAccessMode) : null,
    params.provider === 'claude'
      ? normalizeClaudeExecutionMode(params.claudeExecutionMode, params.claudeAccessMode)
      : null,
    params.provider === 'claude' ? normalizeClaudeReasoningEffort(params.claudeReasoningEffort) : null,
    params.provider === 'codex' ? normalizeCodexExecutionMode(params.codexExecutionMode) : null,
    params.provider === 'codex' ? normalizeCodexPermissionMode(params.codexPermissionMode) : null,
    params.provider === 'codex' ? normalizeCodexReasoningEffort(params.codexReasoningEffort) : null,
    params.provider === 'codex' && params.codexFastMode ? 1 : 0,
    params.provider === 'opencode' ? normalizeOpenCodePermissionMode(params.opencodePermissionMode) : null,
    params.provider === 'deepseek' ? normalizeDeepseekAgentPreset(params.deepseekAgentPreset) : null,
    params.cwd || null,
    params.allowedTools || null,
    params.prompt || null,
    'todo',
    params.hiddenFromThreads ? 1 : 0,
    normalizeWorkspaceChannelId(params.channelId),
    normalizeSessionTeamMode(params.teamMode),
    params.teamId?.trim() || null,
    now,
    now
  );
  // Sessions kept out of the lists (workflow members, delegates) are not tasks to name.
  if (!params.hiddenFromThreads) assignTaskNumber(id);

  if ((params.provider || 'claude') === 'claude') {
    invalidateClaudeUsageReportCache();
  }
  // A caller that knows (a fork, from its captured source) decides; otherwise a
  // session working in a chat's folder is a chat too.
  if (params.isChat ?? Boolean(params.cwd && isChatFolder(params.cwd))) {
    getDb().prepare('UPDATE sessions SET is_chat = 1 WHERE id = ?').run(id);
  }

  if (
    params.projectCwd !== undefined ||
    params.envMode !== undefined ||
    params.worktreePath !== undefined ||
    params.associatedWorktreePath !== undefined ||
    params.associatedWorktreeBranch !== undefined ||
    params.associatedWorktreeRef !== undefined
  ) {
    updateSessionWorkspace(id, {
      projectCwd: params.projectCwd ?? params.cwd ?? null,
      envMode: params.envMode,
      worktreePath: params.worktreePath,
      associatedWorktreePath: params.associatedWorktreePath,
      associatedWorktreeBranch: params.associatedWorktreeBranch,
      associatedWorktreeRef: params.associatedWorktreeRef,
    });
  }

  return getSession(id)!;
}

// 获取单个会话
export function getSession(sessionId: string): SessionRow | undefined {
  const stmt = getDb().prepare('SELECT * FROM sessions WHERE id = ?');
  return stmt.get(sessionId) as SessionRow | undefined;
}

/** The task a short number (#128) names on this machine. */
export function getSessionByTaskNumber(taskNumber: number): SessionRow | undefined {
  return getDb().prepare('SELECT * FROM sessions WHERE task_number = ?').get(taskNumber) as SessionRow | undefined;
}

// 获取所有会话
export function listSessions(): SessionRow[] {
  const stmt = getDb().prepare('SELECT * FROM sessions WHERE COALESCE(hidden_from_threads, 0) = 0 ORDER BY updated_at DESC');
  return stmt.all() as SessionRow[];
}

export function listRunningSessions(): SessionRow[] {
  const stmt = getDb().prepare("SELECT * FROM sessions WHERE status = 'running' ORDER BY updated_at DESC");
  return stmt.all() as SessionRow[];
}

function automationRowToDefinition(row: AutomationRow): AutomationDefinition {
  const schedule = normalizeAutomationSchedule({
    kind: row.schedule_kind,
    timeOfDay: row.schedule_time_of_day,
    dayOfWeek: row.schedule_day_of_week,
    intervalMinutes: row.schedule_interval_minutes,
    runAt: row.schedule_run_at,
  });
  const runtime = normalizeAutomationRuntime({
    provider: row.provider,
    model: row.model,
    codexReasoningEffort: row.codex_reasoning_effort,
    codexFastMode: row.codex_fast_mode === 1,
  });

  return {
    id: row.id,
    name: row.name,
    projectCwd: row.project_cwd,
    prompt: row.prompt,
    schedule,
    runtime,
    botId: row.bot_id || null,
    enabled: row.enabled === 1,
    pausedReason: row.enabled === 1 ? null : row.paused_reason || null,
    nextRunAt: row.next_run_at ?? null,
    lastRunAt: row.last_run_at ?? null,
    lastRunStatus: row.last_run_status ?? null,
    lastRunSessionId: row.last_run_session_id ?? null,
    runCount: row.run_count ?? 0,
    failureCount: row.failure_count ?? 0,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function automationRunRowToRecord(row: AutomationRunRow): AutomationRunRecord {
  return {
    id: row.id,
    automationId: row.automation_id,
    sessionId: row.session_id ?? null,
    status: row.status,
    error: row.error ?? null,
    startedAt: row.started_at ?? null,
    finishedAt: row.finished_at ?? null,
    createdAt: row.created_at,
  };
}

export function listAutomations(): AutomationDefinition[] {
  const rows = getDb().prepare(`
    SELECT *
    FROM automations
    ORDER BY
      enabled DESC,
      CASE WHEN next_run_at IS NULL THEN 1 ELSE 0 END ASC,
      next_run_at ASC,
      updated_at DESC
  `).all() as AutomationRow[];
  return rows.map(automationRowToDefinition);
}

export function getAutomation(automationId: string): AutomationDefinition | null {
  const row = getDb().prepare('SELECT * FROM automations WHERE id = ?').get(automationId) as AutomationRow | undefined;
  return row ? automationRowToDefinition(row) : null;
}

export function listAutomationRuns(options?: {
  automationId?: string | null;
  limit?: number;
}): AutomationRunRecord[] {
  const limit = Math.min(200, Math.max(1, Math.floor(options?.limit || 80)));
  const rows = options?.automationId
    ? getDb().prepare(`
        SELECT *
        FROM automation_runs
        WHERE automation_id = ?
        ORDER BY created_at DESC
        LIMIT ?
      `).all(options.automationId, limit) as AutomationRunRow[]
    : getDb().prepare(`
        SELECT *
        FROM automation_runs
        ORDER BY created_at DESC
        LIMIT ?
      `).all(limit) as AutomationRunRow[];
  return rows.map(automationRunRowToRecord);
}

export function saveAutomation(input: UpsertAutomationInput): AutomationDefinition {
  const normalized = normalizeAutomationInput(input);
  const existing = getAutomation(normalized.id);
  const now = Date.now();
  const nextRunAt = normalized.enabled
    ? computeNextAutomationRunAt(normalized.schedule, now - 1000)
    : null;
  const stmt = getDb().prepare(`
    INSERT INTO automations (
      id,
      name,
      project_cwd,
      prompt,
      provider,
      model,
      codex_reasoning_effort,
      codex_fast_mode,
      schedule_kind,
      schedule_time_of_day,
      schedule_day_of_week,
      schedule_interval_minutes,
      schedule_run_at,
      enabled,
      next_run_at,
      last_run_at,
      last_run_status,
      last_run_session_id,
      run_count,
      failure_count,
      bot_id,
      created_at,
      updated_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      bot_id = excluded.bot_id,
      paused_reason = CASE WHEN excluded.enabled = 1 THEN NULL ELSE paused_reason END,
      consecutive_failures = CASE WHEN excluded.enabled = 1 THEN 0 ELSE consecutive_failures END,
      project_cwd = excluded.project_cwd,
      prompt = excluded.prompt,
      provider = excluded.provider,
      model = excluded.model,
      codex_reasoning_effort = excluded.codex_reasoning_effort,
      codex_fast_mode = excluded.codex_fast_mode,
      schedule_kind = excluded.schedule_kind,
      schedule_time_of_day = excluded.schedule_time_of_day,
      schedule_day_of_week = excluded.schedule_day_of_week,
      schedule_interval_minutes = excluded.schedule_interval_minutes,
      schedule_run_at = excluded.schedule_run_at,
      enabled = excluded.enabled,
      next_run_at = excluded.next_run_at,
      updated_at = excluded.updated_at
  `);
  stmt.run(
    normalized.id,
    normalized.name,
    normalized.projectCwd,
    normalized.prompt,
    normalized.runtime.provider,
    normalized.runtime.model || null,
    normalized.runtime.codexReasoningEffort || null,
    normalized.runtime.codexFastMode ? 1 : 0,
    normalized.schedule.kind,
    normalized.schedule.timeOfDay || null,
    normalized.schedule.dayOfWeek ?? null,
    normalized.schedule.intervalMinutes ?? null,
    normalized.schedule.runAt ?? null,
    normalized.enabled ? 1 : 0,
    nextRunAt,
    existing?.lastRunAt ?? null,
    existing?.lastRunStatus ?? null,
    existing?.lastRunSessionId ?? null,
    existing?.runCount ?? 0,
    existing?.failureCount ?? 0,
    normalized.botId,
    existing?.createdAt ?? now,
    now
  );
  return getAutomation(normalized.id)!;
}

export function deleteAutomation(automationId: string): boolean {
  const result = getDb().prepare('DELETE FROM automations WHERE id = ?').run(automationId);
  return (result.changes || 0) > 0;
}

/** A bot is gone: what it ran on a schedule goes with it. Answers how many there were. */
export function deleteAutomationsOfBot(botId: string): number {
  return Number(getDb().prepare('DELETE FROM automations WHERE bot_id = ?').run(botId).changes || 0);
}

/**
 * At startup: a run that was going when the app closed never finished. It is
 * closed here, or its automation would read as running for good and never be
 * due again; it is not counted against the automation.
 */
export function closeInterruptedAutomationRuns(): number {
  return Number(
    getDb()
      .prepare("UPDATE automation_runs SET status = 'failed', error = ?, finished_at = ? WHERE status = 'running'")
      .run('Aegis was closed while it ran.', Date.now()).changes || 0
  );
}

export function setAutomationEnabled(automationId: string, enabled: boolean): AutomationDefinition | null {
  const automation = getAutomation(automationId);
  if (!automation) return null;
  const now = Date.now();
  const nextRunAt = enabled ? computeNextAutomationRunAt(automation.schedule, now - 1000) : null;
  // Paused or enabled by the person: why Aegis paused it no longer stands, and its failures start counting again.
  getDb().prepare(`
    UPDATE automations
    SET enabled = ?, next_run_at = ?, paused_reason = NULL, consecutive_failures = 0, updated_at = ?
    WHERE id = ?
  `).run(enabled ? 1 : 0, nextRunAt, now, automationId);
  return getAutomation(automationId);
}

export function listDueAutomations(now = Date.now(), limit = 5): AutomationDefinition[] {
  const rows = getDb().prepare(`
    SELECT *
    FROM automations
    WHERE enabled = 1
      AND next_run_at IS NOT NULL
      AND next_run_at <= ?
      AND NOT EXISTS (
        SELECT 1
        FROM automation_runs
        WHERE automation_runs.automation_id = automations.id
          AND automation_runs.status = 'running'
      )
    ORDER BY next_run_at ASC
    LIMIT ?
  `).all(now, Math.max(1, Math.floor(limit))) as AutomationRow[];
  return rows.map(automationRowToDefinition);
}

export function createAutomationRun(automationId: string): AutomationRunRecord {
  const now = Date.now();
  const id = uuidv4();
  getDb().prepare(`
    INSERT INTO automation_runs (id, automation_id, session_id, status, error, started_at, finished_at, created_at)
    VALUES (?, ?, NULL, 'running', NULL, ?, NULL, ?)
  `).run(id, automationId, now, now);
  const row = getDb().prepare('SELECT * FROM automation_runs WHERE id = ?').get(id) as AutomationRunRow;
  return automationRunRowToRecord(row);
}

export function hasRunningAutomationRun(automationId: string): boolean {
  const row = getDb().prepare(`
    SELECT id
    FROM automation_runs
    WHERE automation_id = ? AND status = 'running'
    LIMIT 1
  `).get(automationId) as { id: string } | undefined;
  return Boolean(row);
}

export function setAutomationRunSession(runId: string, sessionId: string | null): AutomationRunRecord | null {
  getDb().prepare('UPDATE automation_runs SET session_id = ? WHERE id = ?').run(sessionId, runId);
  const row = getDb().prepare('SELECT * FROM automation_runs WHERE id = ?').get(runId) as AutomationRunRow | undefined;
  return row ? automationRunRowToRecord(row) : null;
}

export function finishAutomationRun(
  runId: string,
  status: AutomationRunStatus,
  error?: string | null
): AutomationRunRecord | null {
  const row = getDb().prepare('SELECT * FROM automation_runs WHERE id = ?').get(runId) as AutomationRunRow | undefined;
  if (!row) return null;
  if (row.status !== 'running') {
    return automationRunRowToRecord(row);
  }
  const automation = getAutomation(row.automation_id);
  const finishedAt = Date.now();
  const normalizedStatus: AutomationRunStatus = status === 'completed' ? 'completed' : 'failed';
  getDb().prepare(`
    UPDATE automation_runs
    SET status = ?, error = ?, finished_at = ?
    WHERE id = ?
  `).run(normalizedStatus, normalizedStatus === 'failed' ? error || 'Automation failed.' : null, finishedAt, runId);

  if (automation) {
    const isOneShot = automation.schedule.kind === 'once';
    const failed = normalizedStatus === 'failed';
    const before = getDb().prepare('SELECT consecutive_failures FROM automations WHERE id = ?').get(row.automation_id) as
      | { consecutive_failures: number | null }
      | undefined;
    const failuresInARow = failed ? (before?.consecutive_failures ?? 0) + 1 : 0;
    // One that keeps failing is paused, with the reason on its row, until the person enables it again.
    const paused = automation.enabled && !isOneShot && failuresInARow >= AUTOMATION_FAILURES_BEFORE_PAUSE;
    const nextEnabled = !isOneShot && automation.enabled && !paused;
    const nextRunAt = nextEnabled ? computeNextAutomationRunAt(automation.schedule, finishedAt) : null;
    getDb().prepare(`
      UPDATE automations
      SET enabled = ?,
          next_run_at = ?,
          last_run_at = ?,
          last_run_status = ?,
          last_run_session_id = ?,
          run_count = COALESCE(run_count, 0) + 1,
          failure_count = COALESCE(failure_count, 0) + ?,
          consecutive_failures = ?,
          paused_reason = CASE WHEN ? = 1 THEN ? ELSE paused_reason END,
          updated_at = ?
      WHERE id = ?
    `).run(
      nextEnabled ? 1 : 0,
      nextRunAt,
      finishedAt,
      normalizedStatus,
      row.session_id,
      failed ? 1 : 0,
      failuresInARow,
      paused ? 1 : 0,
      paused ? `Paused after ${failuresInARow} failed runs` : null,
      finishedAt,
      row.automation_id
    );
  }

  const updated = getDb().prepare('SELECT * FROM automation_runs WHERE id = ?').get(runId) as AutomationRunRow | undefined;
  return updated ? automationRunRowToRecord(updated) : null;
}

export function getLatestClaudeModelUsageBySession(): Record<string, LatestClaudeModelUsage> {
  const rows = getDb().prepare(`
    SELECT
      m.session_id AS session_id,
      m.data AS data,
      m.created_at AS created_at,
      s.model AS session_model
    FROM messages m
    INNER JOIN sessions s ON s.id = m.session_id
    WHERE s.provider = 'claude'
      AND m.message_type = 'result'
    ORDER BY m.created_at DESC
  `).all() as Array<{ session_id: string; data: string; created_at: number; session_model: string | null }>;

  const result: Record<string, LatestClaudeModelUsage> = {};

  for (const row of rows) {
    if (result[row.session_id]) {
      continue;
    }

    try {
      const parsed = readStoredMessagePayload(row.data, row.created_at) as StoredClaudeResultMessage;
      const latest = selectLatestClaudeModelUsage(parsed, row.session_model);
      if (latest) {
        result[row.session_id] = latest;
      }
    } catch {
      continue;
    }
  }

  return result;
}

// 更新会话状态
// 状态变化监听（完成通知挂在这里）；由 ipc-handlers 注册一次。
// 放在 store 层是为了兜住所有 status 写入路径（turn 完成 / stop / error / 删除前的 stop）。
let sessionStatusListener:
  | ((row: SessionRow, previousStatus: SessionStatus | null) => void)
  | null = null;

export function setSessionStatusListener(
  listener: ((row: SessionRow, previousStatus: SessionStatus | null) => void) | null
): void {
  sessionStatusListener = listener;
}

export function updateSessionStatus(sessionId: string, status: SessionStatus): void {
  const previous = sessionStatusListener
    ? ((getSession(sessionId)?.status as SessionStatus | undefined) ?? null)
    : null;
  const now = Date.now();
  // A new run starts with no report: the last turn's report described that turn only.
  const stmt = getDb().prepare(`
    UPDATE sessions
    SET status = ?, updated_at = ?,
        turn_report = CASE WHEN ? = 'running' AND status IS NOT 'running' THEN NULL ELSE turn_report END
    WHERE id = ?
  `);
  stmt.run(status, now, status, sessionId);
  if (sessionStatusListener) {
    const row = getSession(sessionId);
    if (row) {
      const listener = sessionStatusListener;
      // 异步触发，避免在调用方的写事务/广播路径里重入
      queueMicrotask(() => listener(row, previous));
    }
  }
}

/**
 * A run opens the task: it stays open, seen or not, until you close it by hand.
 * A status set by hand describes the task as it stood then, so it gives way to
 * the new run. True when anything changed.
 */
export function reopenSessionTask(sessionId: string): boolean {
  return getDb().transaction(() => {
    const inserted = getDb().prepare('INSERT OR IGNORE INTO session_organization (session_id) VALUES (?)').run(sessionId).changes;
    const updated = getDb()
      .prepare('UPDATE session_organization SET manual_status = NULL, kept_open = 1 WHERE session_id = ? AND (manual_status IS NOT NULL OR kept_open = 0)')
      .run(sessionId).changes;
    return inserted + updated > 0;
  })();
}

/** Store (or clear) the agent's report of how its current turn ends. */
export function setSessionTurnReport(sessionId: string, report: TurnReport | null): void {
  getDb()
    .prepare('UPDATE sessions SET turn_report = ? WHERE id = ?')
    .run(report ? JSON.stringify(report) : null, sessionId);
}

// 启动期清算：app 崩溃/强退后残留的 running session 没有任何 runner 句柄，
// 若不清算会永远卡在 running（阻塞 handoff/checkout 门禁）。
// 必须在任何 runner 启动之前调用（boot 时 runnerHandles 必然为空）。
export function sweepOrphanRunningSessions(): number {
  const result = getDb()
    .prepare("UPDATE sessions SET status = 'error', updated_at = ? WHERE status = 'running'")
    .run(Date.now());
  return result.changes;
}

// Mark a session as created via provider handoff; pending means the first
// prompt still needs the handoff brief injected.
export function setSessionHandoff(sessionId: string, sourceProvider: string, sourceSessionId: string): void {
  const now = Date.now();
  const stmt = getDb().prepare(`
    UPDATE sessions
    SET handoff_source_provider = ?, handoff_source_session_id = ?, handoff_pending = 1, updated_at = ?
    WHERE id = ?
  `);
  stmt.run(sourceProvider, sourceSessionId, now, sessionId);
}

export function clearSessionHandoffPending(sessionId: string): void {
  const now = Date.now();
  const stmt = getDb().prepare(`
    UPDATE sessions SET handoff_pending = 0, updated_at = ? WHERE id = ?
  `);
  stmt.run(now, sessionId);
}

// 更新 Claude Session ID
export function updateClaudeSessionId(sessionId: string, claudeSessionId: string): void {
  const now = Date.now();
  const stmt = getDb().prepare(`
    UPDATE sessions SET claude_session_id = ?, updated_at = ? WHERE id = ?
  `);
  stmt.run(claudeSessionId, now, sessionId);
}

export function setClaudeSessionId(sessionId: string, claudeSessionId: string | null): void {
  const now = Date.now();
  const stmt = getDb().prepare(`
    UPDATE sessions SET claude_session_id = ?, updated_at = ? WHERE id = ?
  `);
  stmt.run(claudeSessionId, now, sessionId);
}

/**
 * Shared writer for `codex_session_id` with reverse-uniqueness enforcement:
 * one codex provider thread may be bound to at most one Aegis session.
 * Binding a thread already held by another row clears the old row's cursor
 * (that session loses resume but never shares context). Null/clear writes
 * skip the reverse check.
 */
function writeCodexSessionId(sessionId: string, codexSessionId: string | null): void {
  const now = Date.now();
  const db = getDb();

  if (codexSessionId) {
    const holders = db
      .prepare(`SELECT id FROM sessions WHERE codex_session_id = ? AND id != ?`)
      .all(codexSessionId, sessionId) as Array<{ id: string }>;
    if (holders.length > 0) {
      console.warn(
        '[session-store] codex thread rebinding: clearing stale codex_session_id rows',
        { codexSessionId, newOwner: sessionId, previousOwners: holders.map((h) => h.id) }
      );
      db.prepare(`UPDATE sessions SET codex_session_id = NULL, updated_at = ? WHERE codex_session_id = ? AND id != ?`)
        .run(now, codexSessionId, sessionId);
    }
  }

  db.prepare(`UPDATE sessions SET codex_session_id = ?, updated_at = ? WHERE id = ?`)
    .run(codexSessionId, now, sessionId);
  codexUsageReportCache.clear();
}

// 更新 Codex Session ID
export function updateCodexSessionId(sessionId: string, codexSessionId: string): void {
  writeCodexSessionId(sessionId, codexSessionId);
}

export function setCodexSessionId(sessionId: string, codexSessionId: string | null): void {
  writeCodexSessionId(sessionId, codexSessionId);
}

// 更新 OpenCode Session ID
export function updateOpencodeSessionId(sessionId: string, opencodeSessionId: string): void {
  const now = Date.now();
  const stmt = getDb().prepare(`
    UPDATE sessions SET opencode_session_id = ?, updated_at = ? WHERE id = ?
  `);
  stmt.run(opencodeSessionId, now, sessionId);
}

export function setOpencodeSessionId(sessionId: string, opencodeSessionId: string | null): void {
  const now = Date.now();
  const stmt = getDb().prepare(`
    UPDATE sessions SET opencode_session_id = ?, updated_at = ? WHERE id = ?
  `);
  stmt.run(opencodeSessionId, now, sessionId);
}

// 更新 Kimi Session ID
export function updateKimiSessionId(sessionId: string, kimiSessionId: string): void {
  const now = Date.now();
  const stmt = getDb().prepare(`
    UPDATE sessions SET kimi_session_id = ?, updated_at = ? WHERE id = ?
  `);
  stmt.run(kimiSessionId, now, sessionId);
}

export function setKimiSessionId(sessionId: string, kimiSessionId: string | null): void {
  const now = Date.now();
  const stmt = getDb().prepare(`
    UPDATE sessions SET kimi_session_id = ?, updated_at = ? WHERE id = ?
  `);
  stmt.run(kimiSessionId, now, sessionId);
}

// 更新 Grok Session ID
export function updateGrokSessionId(sessionId: string, grokSessionId: string): void {
  const now = Date.now();
  const stmt = getDb().prepare(`
    UPDATE sessions SET grok_session_id = ?, updated_at = ? WHERE id = ?
  `);
  stmt.run(grokSessionId, now, sessionId);
}

export function setGrokSessionId(sessionId: string, grokSessionId: string | null): void {
  const now = Date.now();
  const stmt = getDb().prepare(`
    UPDATE sessions SET grok_session_id = ?, updated_at = ? WHERE id = ?
  `);
  stmt.run(grokSessionId, now, sessionId);
}

// 更新 Pi Session ID
export function updatePiSessionId(sessionId: string, piSessionId: string): void {
  const now = Date.now();
  const stmt = getDb().prepare(`
    UPDATE sessions SET pi_session_id = ?, updated_at = ? WHERE id = ?
  `);
  stmt.run(piSessionId, now, sessionId);
}

export function setPiSessionId(sessionId: string, piSessionId: string | null): void {
  const now = Date.now();
  const stmt = getDb().prepare(`
    UPDATE sessions SET pi_session_id = ?, updated_at = ? WHERE id = ?
  `);
  stmt.run(piSessionId, now, sessionId);
}

// 更新 Qoder Session ID
export function updateQoderSessionId(sessionId: string, qoderSessionId: string): void {
  const now = Date.now();
  const stmt = getDb().prepare(`
    UPDATE sessions SET qoder_session_id = ?, updated_at = ? WHERE id = ?
  `);
  stmt.run(qoderSessionId, now, sessionId);
}

export function setQoderSessionId(sessionId: string, qoderSessionId: string | null): void {
  const now = Date.now();
  const stmt = getDb().prepare(`
    UPDATE sessions SET qoder_session_id = ?, updated_at = ? WHERE id = ?
  `);
  stmt.run(qoderSessionId, now, sessionId);
}

// 更新 Bubble Session ID
export function updateBubbleSessionId(sessionId: string, bubbleSessionId: string): void {
  const now = Date.now();
  const stmt = getDb().prepare(`
    UPDATE sessions SET bubble_session_id = ?, updated_at = ? WHERE id = ?
  `);
  stmt.run(bubbleSessionId, now, sessionId);
}

export function setBubbleSessionId(sessionId: string, bubbleSessionId: string | null): void {
  const now = Date.now();
  const stmt = getDb().prepare(`
    UPDATE sessions SET bubble_session_id = ?, updated_at = ? WHERE id = ?
  `);
  stmt.run(bubbleSessionId, now, sessionId);
}

// 更新 DeepSeek Session ID
export function updateDeepseekSessionId(sessionId: string, deepseekSessionId: string): void {
  const now = Date.now();
  const stmt = getDb().prepare(`
    UPDATE sessions SET deepseek_session_id = ?, updated_at = ? WHERE id = ?
  `);
  stmt.run(deepseekSessionId, now, sessionId);
}

export function setDeepseekSessionId(sessionId: string, deepseekSessionId: string | null): void {
  const now = Date.now();
  const stmt = getDb().prepare(`
    UPDATE sessions SET deepseek_session_id = ?, updated_at = ? WHERE id = ?
  `);
  stmt.run(deepseekSessionId, now, sessionId);
}

// 更新 Devin Session ID
export function updateDevinSessionId(sessionId: string, devinSessionId: string): void {
  const now = Date.now();
  const stmt = getDb().prepare(`
    UPDATE sessions SET devin_session_id = ?, updated_at = ? WHERE id = ?
  `);
  stmt.run(devinSessionId, now, sessionId);
}

// 更新 MiMo Session ID
export function updateMimoSessionId(sessionId: string, mimoSessionId: string): void {
  const now = Date.now();
  const stmt = getDb().prepare(`
    UPDATE sessions SET mimo_session_id = ?, updated_at = ? WHERE id = ?
  `);
  stmt.run(mimoSessionId, now, sessionId);
}

// 更新 MiniMax Code Session ID
export function updateMinimaxSessionId(sessionId: string, minimaxSessionId: string): void {
  const now = Date.now();
  const stmt = getDb().prepare(`
    UPDATE sessions SET minimax_session_id = ?, updated_at = ? WHERE id = ?
  `);
  stmt.run(minimaxSessionId, now, sessionId);
}

// Update the Antigravity ACP session id
export function updateAntigravitySessionId(sessionId: string, antigravitySessionId: string): void {
  const now = Date.now();
  const stmt = getDb().prepare(`
    UPDATE sessions SET antigravity_session_id = ?, updated_at = ? WHERE id = ?
  `);
  stmt.run(antigravitySessionId, now, sessionId);
}

/**
 * Forget the thread a session's agent goes on from, whichever agent it is: its
 * next turn starts on an empty one. The conversation Aegis keeps is untouched.
 */
export function clearAgentThread(sessionId: string): void {
  getDb()
    .prepare(`
      UPDATE sessions SET claude_session_id = NULL, codex_session_id = NULL, opencode_session_id = NULL,
        kimi_session_id = NULL, grok_session_id = NULL, pi_session_id = NULL, qoder_session_id = NULL,
        bubble_session_id = NULL, deepseek_session_id = NULL, devin_session_id = NULL, mimo_session_id = NULL,
        minimax_session_id = NULL, antigravity_session_id = NULL, updated_at = ?
      WHERE id = ?
    `)
    .run(Date.now(), sessionId);
}

// 更新 Session Provider
export function updateSessionProvider(sessionId: string, provider: 'claude' | 'codex' | 'opencode' | 'kimi' | 'grok' | 'pi' | 'qoder' | 'bubble' | 'deepseek' | 'devin' | 'mimo' | 'minimax' | 'antigravity'): void {
  const now = Date.now();
  const stmt = getDb().prepare(`
    UPDATE sessions SET provider = ?, updated_at = ? WHERE id = ?
  `);
  stmt.run(provider, now, sessionId);
  invalidateClaudeUsageReportCache();
}

export function updateSessionModel(sessionId: string, model: string | null): void {
  const now = Date.now();
  const stmt = getDb().prepare(`
    UPDATE sessions SET model = ?, updated_at = ? WHERE id = ?
  `);
  stmt.run(model, now, sessionId);
  invalidateClaudeUsageReportCache();
}

export function updateSessionBetas(sessionId: string, betas: string[] | null): void {
  const now = Date.now();
  const stmt = getDb().prepare(`
    UPDATE sessions SET betas = ?, updated_at = ? WHERE id = ?
  `);
  stmt.run(betas && betas.length > 0 ? JSON.stringify(betas) : null, now, sessionId);
}

export function updateSessionClaudeAccessMode(
  sessionId: string,
  mode: ClaudeAccessMode | null
): void {
  const now = Date.now();
  const stmt = getDb().prepare(`
    UPDATE sessions SET claude_access_mode = ?, updated_at = ? WHERE id = ?
  `);
  stmt.run(mode ? normalizeClaudeAccessMode(mode) : null, now, sessionId);
}

export function updateSessionClaudeExecutionMode(
  sessionId: string,
  mode: ClaudeExecutionMode | null
): void {
  const now = Date.now();
  const stmt = getDb().prepare(`
    UPDATE sessions SET claude_execution_mode = ?, updated_at = ? WHERE id = ?
  `);
  stmt.run(mode ? normalizeClaudeExecutionMode(mode) : null, now, sessionId);
}

export function updateSessionClaudeReasoningEffort(
  sessionId: string,
  effort: ClaudeReasoningEffort | null
): void {
  const now = Date.now();
  const stmt = getDb().prepare(`
    UPDATE sessions SET claude_reasoning_effort = ?, updated_at = ? WHERE id = ?
  `);
  stmt.run(effort ? normalizeClaudeReasoningEffort(effort) : null, now, sessionId);
}

export function updateSessionCodexPermissionMode(
  sessionId: string,
  mode: CodexPermissionMode | null
): void {
  const now = Date.now();
  const stmt = getDb().prepare(`
    UPDATE sessions SET codex_permission_mode = ?, updated_at = ? WHERE id = ?
  `);
  stmt.run(mode ? normalizeCodexPermissionMode(mode) : null, now, sessionId);
}

export function updateSessionCodexExecutionMode(
  sessionId: string,
  mode: CodexExecutionMode | null
): void {
  const now = Date.now();
  const stmt = getDb().prepare(`
    UPDATE sessions SET codex_execution_mode = ?, updated_at = ? WHERE id = ?
  `);
  stmt.run(mode ? normalizeCodexExecutionMode(mode) : null, now, sessionId);
}

export function updateSessionCodexReasoningEffort(
  sessionId: string,
  effort: CodexReasoningEffort | null
): void {
  const now = Date.now();
  const stmt = getDb().prepare(`
    UPDATE sessions SET codex_reasoning_effort = ?, updated_at = ? WHERE id = ?
  `);
  stmt.run(normalizeCodexReasoningEffort(effort), now, sessionId);
}

export function updateSessionCodexFastMode(
  sessionId: string,
  enabled: boolean
): void {
  const now = Date.now();
  const stmt = getDb().prepare(`
    UPDATE sessions SET codex_fast_mode = ?, updated_at = ? WHERE id = ?
  `);
  stmt.run(enabled ? 1 : 0, now, sessionId);
}

export function updateSessionOpenCodePermissionMode(
  sessionId: string,
  mode: OpenCodePermissionMode | null
): void {
  const now = Date.now();
  const stmt = getDb().prepare(`
    UPDATE sessions SET opencode_permission_mode = ?, updated_at = ? WHERE id = ?
  `);
  stmt.run(mode ? normalizeOpenCodePermissionMode(mode) : null, now, sessionId);
}

const AGENT_PERMISSION_MODE_COLUMNS = {
  bubble: 'bubble_permission_mode',
  devin: 'devin_permission_mode',
  mimo: 'mimo_permission_mode',
  minimax: 'minimax_permission_mode',
  antigravity: 'antigravity_permission_mode',
} as const;

export type StoredPermissionModeProvider = keyof typeof AGENT_PERMISSION_MODE_COLUMNS;

export function storesPermissionMode(provider: string | null | undefined): provider is StoredPermissionModeProvider {
  return !!provider && Object.prototype.hasOwnProperty.call(AGENT_PERMISSION_MODE_COLUMNS, provider);
}

/**
 * The permission mode a Bubble, Devin, MiMo, MiniMax or Antigravity session now runs with.
 * Their runners hold it while they live; this keeps it for the session, so a
 * later message (or another device) finds it after the runner is gone. The
 * caller has checked the value against the agent's own modes.
 */
export function updateSessionAgentPermissionMode(
  sessionId: string,
  provider: StoredPermissionModeProvider,
  mode: string | null
): void {
  getDb()
    .prepare(`UPDATE sessions SET ${AGENT_PERMISSION_MODE_COLUMNS[provider]} = ?, updated_at = ? WHERE id = ?`)
    .run(mode || null, Date.now(), sessionId);
}

/** The mode Bubble returns to when a plan is approved. */
export function updateSessionBubblePlanExitMode(
  sessionId: string,
  mode: 'default' | 'bypassPermissions' | null
): void {
  getDb()
    .prepare('UPDATE sessions SET bubble_plan_exit_mode = ?, updated_at = ? WHERE id = ?')
    .run(mode === 'default' || mode === 'bypassPermissions' ? mode : null, Date.now(), sessionId);
}

type BubbleMode = 'default' | 'plan' | 'bypassPermissions';
type BubblePlanExitMode = 'default' | 'bypassPermissions';
const bubbleMode = (value: unknown): BubbleMode | undefined =>
  value === 'default' || value === 'plan' || value === 'bypassPermissions' ? value : undefined;
const bubblePlanExitMode = (value: unknown): BubblePlanExitMode | undefined =>
  value === 'default' || value === 'bypassPermissions' ? value : undefined;

/**
 * The modes a Bubble turn runs with: what its message says, else what the
 * session has. A message that names no mode (the main bot's, one from another
 * device) must not put the session back on the default, also once the runner
 * that held its mode is gone. The mode to leave plan for is read from the
 * session only while planning: any other mode is itself where the session stays.
 */
export function bubbleModesForTurn(
  said: { permissionMode?: string | null; planExitMode?: string | null },
  session: Pick<SessionRow, 'bubble_permission_mode' | 'bubble_plan_exit_mode'>,
): { permissionMode?: BubbleMode; planExitMode?: BubblePlanExitMode } {
  const permissionMode = bubbleMode(said.permissionMode) ?? bubbleMode(session.bubble_permission_mode);
  const planExitMode = bubblePlanExitMode(said.planExitMode)
    ?? (permissionMode === 'plan' ? bubblePlanExitMode(session.bubble_plan_exit_mode) : undefined);
  return { permissionMode, planExitMode };
}

/**
 * Keep the mode a session was just told to run with, for the agents whose
 * runner alone knows it otherwise (Claude, Codex and OpenCode have columns of
 * their own). A mode left unsaid changes nothing.
 */
export function rememberSessionPermissionMode(
  sessionId: string,
  provider: string,
  modes: {
    bubble?: BubbleMode;
    bubblePlanExit?: BubblePlanExitMode;
    devin?: string;
    mimo?: string;
    minimax?: string;
    antigravity?: string;
  },
): void {
  if (!storesPermissionMode(provider)) return;
  const mode = modes[provider];
  if (mode) updateSessionAgentPermissionMode(sessionId, provider, mode);
  if (provider !== 'bubble') return;
  // Bubble leaves plan for this one. Any other mode is where it stays.
  const exit = modes.bubblePlanExit ?? (modes.bubble && modes.bubble !== 'plan' ? modes.bubble : undefined);
  if (exit) updateSessionBubblePlanExitMode(sessionId, exit);
}

/**
 * Bubble changed mode itself in the turn it runs (an approved plan leaves plan
 * mode for the one that turn was started with). The session follows, so a
 * later message, or another device, finds the mode the agent moved to.
 *
 * Unless a mode was chosen for the next turn after that turn began
 * (`nextTurnChosen`: a message that joined the running turn named another one).
 * What a turn does with the mode it was started in must not undo that choice.
 * One case remains: the choice still says plan, and the plan is now approved.
 * Planning is over, so the session goes to the mode chosen to follow it.
 */
export function rememberBubbleModeSwitch(sessionId: string, mode: BubbleMode, nextTurnChosen: boolean): void {
  if (!nextTurnChosen) {
    rememberSessionPermissionMode(sessionId, 'bubble', { bubble: mode });
    return;
  }
  if (mode === 'plan') return;
  const row = getSession(sessionId);
  if (row?.bubble_permission_mode !== 'plan') return;
  updateSessionAgentPermissionMode(sessionId, 'bubble', bubblePlanExitMode(row.bubble_plan_exit_mode) ?? mode);
}

/**
 * Whether a message names another mode for a Bubble session than the one the
 * session has: a new choice, as opposed to a composer saying again what the
 * running turn already runs with.
 */
export function namesAnotherBubbleMode(
  said: { permissionMode?: string | null; planExitMode?: string | null },
  session: Pick<SessionRow, 'bubble_permission_mode' | 'bubble_plan_exit_mode'>,
): boolean {
  const mode = bubbleMode(said.permissionMode);
  const exit = bubblePlanExitMode(said.planExitMode);
  if (mode && mode !== bubbleMode(session.bubble_permission_mode)) return true;
  // The mode to follow a plan matters while planning; elsewhere it only repeats the mode.
  return mode === 'plan' && exit !== undefined && exit !== bubblePlanExitMode(session.bubble_plan_exit_mode);
}

// 切换 Session Pinned 状态
export function toggleSessionPinned(sessionId: string): boolean {
  const session = getSession(sessionId);
  if (!session) return false;

  const newPinned = session.pinned ? 0 : 1;
  const now = Date.now();
  const stmt = getDb().prepare(`
    UPDATE sessions SET pinned = ?, updated_at = ? WHERE id = ?
  `);
  stmt.run(newPinned, now, sessionId);
  return newPinned === 1;
}

// 更新 Session 文件夹路径
export function updateSessionFolderPath(sessionId: string, folderPath: string | null): void {
  const now = Date.now();
  const stmt = getDb().prepare(`
    UPDATE sessions SET folder_path = ?, updated_at = ? WHERE id = ?
  `);
  stmt.run(folderPath, now, sessionId);
}

// 更新 Session 所属 workspace channel
export function updateSessionChannelId(sessionId: string, channelId: string | null): void {
  const now = Date.now();
  const stmt = getDb().prepare(`
    UPDATE sessions SET workspace_channel_id = ?, updated_at = ? WHERE id = ?
  `);
  stmt.run(normalizeWorkspaceChannelId(channelId), now, sessionId);
}

export function updateSessionTeam(
  sessionId: string,
  teamMode: SessionTeamMode,
  teamId?: string | null
): void {
  const now = Date.now();
  const normalizedMode = normalizeSessionTeamMode(teamMode);
  const normalizedTeamId = normalizedMode === 'team' || normalizedMode === 'manual'
    ? teamId?.trim() || null
    : null;
  const stmt = getDb().prepare(`
    UPDATE sessions SET team_mode = ?, team_id = ?, updated_at = ? WHERE id = ?
  `);
  stmt.run(normalizedMode, normalizedTeamId, now, sessionId);
}

export function updateSessionWorkspace(
  sessionId: string,
  workspace: {
    projectCwd?: string | null;
    envMode?: ThreadEnvironmentMode | null;
    worktreePath?: string | null;
    associatedWorktreePath?: string | null;
    associatedWorktreeBranch?: string | null;
    associatedWorktreeRef?: string | null;
  }
): void {
  const current = getSession(sessionId);
  if (!current) return;
  const projectCwd = workspace.projectCwd !== undefined
    ? workspace.projectCwd || null
    : current.project_cwd || current.cwd || null;
  const envMode = workspace.envMode === 'worktree' ? 'worktree' : 'local';
  const worktreePath = workspace.worktreePath !== undefined
    ? workspace.worktreePath || null
    : current.worktree_path;
  const associatedWorktreePath = workspace.associatedWorktreePath !== undefined
    ? workspace.associatedWorktreePath || null
    : current.associated_worktree_path;
  const associatedWorktreeBranch = workspace.associatedWorktreeBranch !== undefined
    ? workspace.associatedWorktreeBranch || null
    : current.associated_worktree_branch;
  const associatedWorktreeRef = workspace.associatedWorktreeRef !== undefined
    ? workspace.associatedWorktreeRef || null
    : current.associated_worktree_ref;
  const effectiveCwd = envMode === 'worktree' && worktreePath ? worktreePath : projectCwd;
  const now = Date.now();
  const stmt = getDb().prepare(`
    UPDATE sessions
    SET cwd = ?,
        project_cwd = ?,
        env_mode = ?,
        worktree_path = ?,
        associated_worktree_path = ?,
        associated_worktree_branch = ?,
        associated_worktree_ref = ?,
        agent_worktree_path = NULL,
        updated_at = ?
    WHERE id = ?
  `);
  stmt.run(
    effectiveCwd,
    projectCwd,
    envMode,
    worktreePath,
    associatedWorktreePath,
    associatedWorktreeBranch,
    associatedWorktreeRef,
    now,
    sessionId
  );
}

/** The worktree this session's agent moved its work into, shown by the Environment card. */
export function setSessionAgentWorktree(sessionId: string, path: string | null): void {
  getDb().prepare('UPDATE sessions SET agent_worktree_path = ? WHERE id = ?').run(path, sessionId);
}

// 批量更新指定文件夹（及其子文件夹）下的 session 的路径（用于文件夹重命名）
export function updateSessionsInFolder(oldPath: string, newPath: string): number {
  const now = Date.now();

  // 更新精确匹配的路径
  const stmt1 = getDb().prepare(`
    UPDATE sessions SET folder_path = ?, updated_at = ? WHERE folder_path = ?
  `);
  const result1 = stmt1.run(newPath, now, oldPath);

  // 更新所有子路径（oldPath/ 开头的）
  const stmt2 = getDb().prepare(`
    UPDATE sessions
    SET folder_path = ? || substr(folder_path, ?), updated_at = ?
    WHERE folder_path LIKE ?
  `);
  const result2 = stmt2.run(newPath, oldPath.length + 1, now, oldPath + '/%');

  return (result1.changes || 0) + (result2.changes || 0);
}

// 清除指定文件夹（及其子文件夹）下所有 session 的文件夹路径（用于文件夹删除）
export function clearSessionsFolderPath(folderPath: string): number {
  const now = Date.now();

  // 清除精确匹配的路径
  const stmt1 = getDb().prepare(`
    UPDATE sessions SET folder_path = NULL, updated_at = ? WHERE folder_path = ?
  `);
  const result1 = stmt1.run(now, folderPath);

  // 清除所有子路径
  const stmt2 = getDb().prepare(`
    UPDATE sessions SET folder_path = NULL, updated_at = ? WHERE folder_path LIKE ?
  `);
  const result2 = stmt2.run(now, folderPath + '/%');

  return (result1.changes || 0) + (result2.changes || 0);
}

// 更新最后的 prompt
export function updateLastPrompt(sessionId: string, prompt: string): void {
  const now = Date.now();
  const stmt = getDb().prepare(`
    UPDATE sessions SET last_prompt = ?, updated_at = ? WHERE id = ?
  `);
  stmt.run(prompt, now, sessionId);
}

// 更新会话标题
export function updateSessionTitle(sessionId: string, title: string, expectedTitle?: string): boolean {
  const now = Date.now();
  // A generated title must not overwrite a name edited while generation ran.
  const stmt = getDb().prepare(`
    UPDATE sessions SET title = ?, updated_at = ? WHERE id = ?${expectedTitle === undefined ? '' : ' AND title = ?'}
  `);
  const result = expectedTitle === undefined
    ? stmt.run(title, now, sessionId)
    : stmt.run(title, now, sessionId, expectedTitle);
  return result.changes > 0;
}

// 删除会话
export function deleteSession(sessionId: string): void {
  const artifactRows = listArtifactsForSession(sessionId);
  const artifactPaths = artifactRows.map((row) => row.file_path);
  // 由于设置了 CASCADE，删除 session 会自动删除关联的 messages
  const stmt = getDb().prepare('DELETE FROM sessions WHERE id = ?');
  stmt.run(sessionId);
  removeTaskPictures(join(app.getPath('userData'), 'task-pictures'), sessionId);
  deleteArtifactFiles(artifactPaths);
  try {
    rmSync(join(getMessageArtifactsRoot(), sessionId), { recursive: true, force: true });
  } catch {
    // ignore session artifact directory cleanup failures
  }
  invalidateClaudeUsageReportCache();
}

export function getStoredMessage(sessionId: string, id: string): StreamMessage | null {
  const row = getDb().prepare('SELECT data, created_at FROM messages WHERE session_id = ? AND id = ?')
    .get(sessionId, id) as { data: string; created_at: number } | undefined;
  return row ? readStoredMessagePayload(row.data, row.created_at) : null;
}

type StoredAttentionRow = { id: string; session_id: string; data: string; created_at: number };

function readStoredAttention(row: StoredAttentionRow): CodexAttention | undefined {
  try {
    const message = readStoredMessagePayload(row.data, row.created_at);
    const item = codexAttention(message, row.session_id);
    return item?.uuid === row.id ? item : undefined;
  } catch {
    // An unavailable artifact must not prevent opening any of the other tasks.
    return undefined;
  }
}

// Session lists contain no transcript. Look up only outstanding items,
// including those outside the most recent history page.
export function pendingCodexAttention(): Map<string, CodexAttention[]> {
  const items = new Map<string, CodexAttention[]>();
  const rows = getDb().prepare(`SELECT m.id, m.session_id, m.data, m.created_at, s.codex_session_id
    FROM codex_attention a CROSS JOIN messages m ON m.id = a.message_id
    CROSS JOIN sessions s ON s.id = m.session_id
    WHERE s.provider = 'codex'
    ORDER BY m.sort_key, m.rowid`).all() as (StoredAttentionRow & { codex_session_id: string | null })[];
  for (const row of rows) {
    const item = readStoredAttention(row);
    if (!item || item.question.threadId !== row.codex_session_id) continue;
    const list = items.get(row.session_id) ?? [];
    list.push(item);
    items.set(row.session_id, list);
  }
  return items;
}

function indexCodexAttention(sessionId: string, message: StreamMessage): void {
  if (message.type === 'assistant' && message.codexQuestion && codexAttention(message, sessionId))
    getDb().prepare('INSERT OR IGNORE INTO codex_attention(message_id) VALUES (?)').run(message.uuid);
}

// Mutate only the payload. Re-inserting an older assistant message would
// replace the sidebar preview and could move it past the user's answer.
export function resolveCodexQuestion(sessionId: string, messageId: string, resolution: 'answered' | 'skipped' | 'read'): void {
  const message = getStoredMessage(sessionId, messageId);
  if (message?.type !== 'assistant' || !message.codexQuestion || message.codexQuestion.resolution) return;
  message.codexQuestion.resolution = resolution;
  const record = buildMessagePersistenceRecord(sessionId, getSessionSourceOrigin(sessionId), message);
  getDb().prepare('UPDATE messages SET data = ? WHERE session_id = ? AND id = ?')
    .run(record.data, sessionId, messageId);
  if (record.artifact) upsertMessagePayloadArtifact(sessionId, messageId, record.artifact);
  getDb().prepare('DELETE FROM codex_attention WHERE message_id = ?').run(messageId);
}

/** Only the stored command referenced by this preview can be read, never a path supplied by the renderer. */
export async function readCommandOutput(sessionId: string, messageId: string, toolUseId: string): Promise<string | null> {
  const row = getDb().prepare(`
    SELECT m.data, a.sha256 FROM messages m
    JOIN artifacts a ON a.session_id = m.session_id AND a.message_id = m.id AND a.kind = ?
    WHERE m.session_id = ? AND m.id = ?
  `).get(MESSAGE_PAYLOAD_ARTIFACT_KIND, sessionId, messageId) as { data: string; sha256: string } | undefined;
  if (!row) return null;
  const pointer: unknown = JSON.parse(row.data);
  if (!isExternalizedMessagePointer(pointer) || pointer.commandPreview?.uuid !== messageId) return null;
  const preview = pointer.commandPreview.message.content[0];
  if (preview?.type !== 'tool_result' || preview.tool_use_id !== toolUseId) return null;
  let raw: string;
  try {
    raw = await readFile(pointer.artifactPath, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
  if (createHash('sha256').update(raw).digest('hex') !== row.sha256) throw new Error('Command output could not be verified');
  const message: StreamMessage = JSON.parse(raw);
  if (message.type !== 'user' || message.uuid !== messageId) return null;
  const block = message.message.content[0];
  return block?.type === 'tool_result' && block.tool_use_id === toolUseId ? block.content : null;
}

/** Resolve once on completion, then persist the reply UUID with the goal result. */
export function findGoalCompletionAnswer(sessionId: string, startedAt: number, completedAt: number): string | undefined {
  const rows = getDb().prepare(`
    SELECT id, data, created_at FROM messages
    WHERE session_id = ? AND message_type = 'assistant' AND created_at >= ? AND created_at <= ?
    ORDER BY created_at DESC, rowid DESC
  `).iterate(sessionId, startedAt, completedAt) as Iterable<{ id: string; data: string; created_at: number }>;
  for (const row of rows) {
    const message = readStoredMessagePayload(row.data, row.created_at);
    if (message.type === 'assistant' && !message.streaming && !message.parentToolUseId
      && !message.sourceProvider && message.message.content.some(block => block.type === 'text' && block.text.trim()))
      return message.uuid;
  }
  return undefined;
}

/**
 * After a history rewrite, its last sort key: rows added later must sort
 * after it even when the rewrite had to push keys past their timestamps.
 */
const sortKeyFloors = new Map<string, number>();

// 添加消息
/**
 * `sortKey` orders the stored row in history (default: its createdAt) —
 * a stream that must reload in arrival order passes a strictly increasing
 * key without touching the message's own timestamp.
 */
export function addMessage(sessionId: string, message: StreamMessage, options?: { sortKey?: number }): void {
  const sourceOrigin = getSessionSourceOrigin(sessionId);
  let sortKey = options?.sortKey;
  const floor = sortKeyFloors.get(sessionId);
  if (floor !== undefined) {
    // The floor puts new rows after a rewrite. A message stored again under
    // its own id (a tool result that replaces a stand-in, a call whose input
    // grew) is not new: it keeps the place it has, or it would move below
    // everything that came after it.
    const id = (message as { uuid?: unknown }).uuid;
    const stored =
      sortKey === undefined && typeof id === 'string' && id
        ? (getDb().prepare('SELECT sort_key FROM messages WHERE session_id = ? AND id = ?').get(sessionId, id) as
            | { sort_key: number | null }
            | undefined)
        : undefined;
    if (typeof stored?.sort_key === 'number') {
      sortKey = stored.sort_key;
    } else {
      const createdAt = (message as { createdAt?: unknown }).createdAt;
      const own = sortKey ?? (typeof createdAt === 'number' && Number.isFinite(createdAt) ? createdAt : Date.now());
      sortKey = Math.max(own, floor + 1);
      if (sortKey > floor) sortKeyFloors.set(sessionId, sortKey);
    }
  }
  const record = buildMessagePersistenceRecord(sessionId, sourceOrigin, message, sortKey);

  const stmt = getDb().prepare(`
    INSERT INTO messages (id, session_id, message_type, source_origin, search_text, sort_key, parent_turn_id, data, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      message_type = excluded.message_type,
      source_origin = excluded.source_origin,
      search_text = excluded.search_text,
      sort_key = excluded.sort_key,
      parent_turn_id = excluded.parent_turn_id,
      data = excluded.data,
      created_at = excluded.created_at
  `);
  const searchIndexStmt = getDb().prepare(`
    INSERT INTO search_index (message_id, session_id, source_origin, text, updated_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(message_id) DO UPDATE SET
      session_id = excluded.session_id,
      source_origin = excluded.source_origin,
      text = excluded.text,
      updated_at = excluded.updated_at
  `);
  stmt.run(
    record.id,
    record.sessionId,
    record.messageType,
    record.sourceOrigin,
    record.searchText,
    record.sortKey,
    record.parentTurnId,
    record.data,
    record.createdAt
  );
  if (record.artifact) {
    upsertMessagePayloadArtifact(sessionId, record.id, record.artifact);
  } else {
    deleteMessagePayloadArtifactForMessage(sessionId, record.id);
  }
  indexCodexAttention(sessionId, message);
  searchIndexStmt.run(
    record.id,
    record.sessionId,
    record.sourceOrigin,
    record.searchText,
    record.createdAt
  );

  if (message.type === 'assistant') {
    const preview = extractAssistantPreviewFromMessage(message);
    if (preview) {
      getDb().prepare('UPDATE sessions SET last_assistant_preview = ? WHERE id = ?').run(preview, sessionId);
    }
  }

  if (
    message.type === 'result' ||
    message.type === 'usage_record' ||
    (message.type === 'system' && message.subtype === 'init') ||
    // Devin's usage report counts its turns by these (see readDevinRequests).
    (message.type === 'system' && message.subtype === 'token_usage' && message.provider === 'devin')
  ) {
    invalidateClaudeUsageReportCache();
  }
}

export function replaceSessionHistory(sessionId: string, messages: StreamMessage[]): void {
  const previousArtifacts = listMessagePayloadArtifactsForSession(sessionId);
  // Usage records are not history (getSessionHistory leaves them out), so a
  // rewrite (rewind, compaction, edit) keeps them: the usage was incurred.
  const deleteStmt = getDb().prepare("DELETE FROM messages WHERE session_id = ? AND message_type IS NOT 'usage_record'");
  const deleteArtifactsStmt = getDb().prepare('DELETE FROM artifacts WHERE session_id = ? AND kind = ?');
  const deleteSearchIndexStmt = getDb().prepare('DELETE FROM search_index WHERE session_id = ?');
  const insertStmt = getDb().prepare(`
    INSERT INTO messages (id, session_id, message_type, source_origin, search_text, sort_key, parent_turn_id, data, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertSearchIndexStmt = getDb().prepare(`
    INSERT INTO search_index (message_id, session_id, source_origin, text, updated_at)
    VALUES (?, ?, ?, ?, ?)
  `);
  const sourceOrigin = getSessionSourceOrigin(sessionId);
  const nextArtifactPaths = new Set<string>();

  const transaction = getDb().transaction((nextMessages: StreamMessage[]) => {
    deleteStmt.run(sessionId);
    deleteArtifactsStmt.run(sessionId, MESSAGE_PAYLOAD_ARTIFACT_KIND);
    deleteSearchIndexStmt.run(sessionId);

    // The rewrite keeps the order it is given (getSessionHistory's order):
    // a message's own timestamp need not follow it — a prompt sent into a
    // busy turn is stored where the agent took it, after output that came
    // later than its send — and a millisecond tie must not reshuffle rows.
    let previousSortKey = -Infinity;
    for (const message of nextMessages) {
      const createdAt = (message as { createdAt?: unknown }).createdAt;
      const sortKey = Math.max(typeof createdAt === 'number' && Number.isFinite(createdAt) ? createdAt : 0, previousSortKey + 1);
      previousSortKey = sortKey;
      const record = buildMessagePersistenceRecord(sessionId, sourceOrigin, message, sortKey);
      sortKeyFloors.set(sessionId, sortKey);
      insertStmt.run(
        record.id,
        record.sessionId,
        record.messageType,
        record.sourceOrigin,
        record.searchText,
        record.sortKey,
        record.parentTurnId,
        record.data,
        record.createdAt
      );
      if (record.artifact) {
        upsertMessagePayloadArtifact(sessionId, record.id, record.artifact);
        nextArtifactPaths.add(record.artifact.filePath);
      }
      indexCodexAttention(sessionId, message);
      insertSearchIndexStmt.run(
        record.id,
        record.sessionId,
        record.sourceOrigin,
        record.searchText,
        record.createdAt
      );
    }
    const latestPreview = extractLatestAssistantPreview(nextMessages) ?? '';
    getDb().prepare('UPDATE sessions SET last_assistant_preview = ? WHERE id = ?').run(latestPreview, sessionId);
  });

  transaction(messages);
  deleteArtifactFiles(
    previousArtifacts
      .map((artifact) => artifact.file_path)
      .filter((filePath) => !nextArtifactPaths.has(filePath))
  );
  invalidateClaudeUsageReportCache();
}

/**
 * A result or usage record that came with copied history. Its usage and cost
 * belong to the task the turn ran in, so nothing that totals usage counts it.
 */
export function isCopiedUsage(message: StreamMessage): boolean {
  return (message.type === 'result' || message.type === 'usage_record') && !!message.copiedFromSessionId;
}

/** A stored result without what a copy changes or adds, so a copy and its original compare equal. */
function storedResultIdentity(data: string): string | null {
  try {
    const parsed = JSON.parse(data) as Record<string, unknown> | null;
    if (!parsed || parsed.type !== 'result') return null;
    for (const key of ['uuid', 'parentTurnId', 'createdAt', 'copiedFromSessionId']) delete parsed[key];
    return JSON.stringify(parsed);
  } catch {
    return null;
  }
}

/**
 * Marks the copies made by forks and handoffs before copies were marked. A
 * result older than the task that holds it, and identical to a result in a
 * task created earlier, was copied from there. A copy whose original is gone
 * is left alone: its turn is then still counted once. Returns how many rows it
 * marked; once they are marked there is nothing left to find.
 */
export function markResultsCopiedBeforeMarking(): number {
  const database = getDb();
  const candidates = database.prepare(`
    SELECT m.id, m.data, m.created_at, s.created_at AS task_created_at
    FROM messages m
    INNER JOIN sessions s ON s.id = m.session_id
    WHERE m.message_type = 'result' AND m.created_at < s.created_at
  `).all() as Array<{ id: string; data: string; created_at: number; task_created_at: number }>;
  if (candidates.length === 0) return 0;

  const earlierStmt = database.prepare(`
    SELECT m.session_id, m.data
    FROM messages m
    INNER JOIN sessions s ON s.id = m.session_id
    WHERE m.message_type = 'result' AND m.created_at = ? AND s.created_at < ?
    ORDER BY s.created_at ASC, s.rowid ASC
  `);
  const updateStmt = database.prepare('UPDATE messages SET data = ? WHERE id = ?');
  let marked = 0;
  database.transaction(() => {
    for (const row of candidates) {
      const identity = storedResultIdentity(row.data);
      if (!identity) continue;
      const message = JSON.parse(row.data) as { copiedFromSessionId?: string };
      if (message.copiedFromSessionId) continue;
      const earlier = earlierStmt.all(row.created_at, row.task_created_at) as Array<{ session_id: string; data: string }>;
      const original = earlier.find((other) => storedResultIdentity(other.data) === identity);
      if (!original) continue;
      // The earliest task that still holds the turn, or the one its own mark names.
      const ranIn = (JSON.parse(original.data) as { copiedFromSessionId?: string }).copiedFromSessionId || original.session_id;
      updateStmt.run(JSON.stringify({ ...message, copiedFromSessionId: ranIn }), row.id);
      marked += 1;
    }
  })();
  if (marked > 0) invalidateClaudeUsageReportCache();
  return marked;
}

/**
 * Copy one session's transcript into another (for forking). Every message is
 * re-keyed with a fresh uuid so it doesn't collide with the source's rows
 * (messages.id is the message uuid, unique across the table); parentTurnId is
 * remapped consistently so turn grouping survives the copy.
 *
 * Copied results keep their numbers for the transcript and the context ring,
 * and are marked with the task their turn ran in (see isCopiedUsage).
 */
export function copySessionHistory(sourceSessionId: string, destSessionId: string): void {
  const history = getSessionHistory(sourceSessionId);
  if (history.length === 0) return;

  const idMap = new Map<string, string>();
  for (const message of history) {
    const uuid = (message as { uuid?: string }).uuid;
    if (typeof uuid === 'string' && !idMap.has(uuid)) {
      idMap.set(uuid, uuidv4());
    }
  }

  const copyFrames = copyComputerUseFrames(app.getPath('userData'), sourceSessionId, destSessionId);
  const copied = history.map((message) => {
    const source = message as { uuid?: string; parentTurnId?: string };
    const next = { ...message } as { uuid?: string; parentTurnId?: string };
    if (typeof source.uuid === 'string') {
      next.uuid = idMap.get(source.uuid);
    }
    if (typeof source.parentTurnId === 'string' && idMap.has(source.parentTurnId)) {
      next.parentTurnId = idMap.get(source.parentTurnId);
    }
    if (message.type === 'result' || message.type === 'usage_record') {
      // A copy of a copy still names the task that ran the turn.
      (next as { copiedFromSessionId?: string }).copiedFromSessionId = message.copiedFromSessionId || sourceSessionId;
    }
    if (message.type === 'user' && Array.isArray(message.message.content)) {
      const content = message.message.content.map(block =>
        block.type === 'tool_result' && Array.isArray(block.mediaRefs)
          ? { ...block, mediaRefs: copyFrames(block.mediaRefs) } : block);
      return { ...message, ...next, message: { ...message.message, content } } as StreamMessage;
    }
    return next as StreamMessage;
  });

  replaceSessionHistory(destSessionId, copied);
}

// 获取会话历史消息
export function getSessionReferencePage(sessionId: string, cursor?: string, limit = 10): {
  messages: StreamMessage[]; nextCursor: string | null;
} {
  let anchor: { sessionId: string; sort: number; created: number; id: string } | undefined;
  if (cursor) {
    try {
      anchor = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
      if (!anchor || anchor.sessionId !== sessionId || !Number.isFinite(anchor.sort) ||
          !Number.isFinite(anchor.created) || typeof anchor.id !== 'string') throw new Error();
    } catch { throw new Error('Invalid history cursor for this conversation.'); }
  }
  const count = Math.max(1, Math.min(20, Math.floor(limit)));
  const rows = getDb().prepare(`
    SELECT id, data, created_at, COALESCE(sort_key, created_at) AS sort_value FROM messages
    WHERE session_id = ? AND message_type IS NOT 'usage_record' ${anchor ? 'AND (COALESCE(sort_key, created_at), created_at, id) < (?, ?, ?)' : ''}
    ORDER BY COALESCE(sort_key, created_at) DESC, created_at DESC, id DESC LIMIT ?
  `).all(...[sessionId, ...(anchor ? [anchor.sort, anchor.created, anchor.id] : []), count + 1]) as
    Array<{ id: string; data: string; created_at: number; sort_value: number }>;
  const page = rows.slice(0, count);
  const last = page.at(-1);
  return {
    messages: page.map(row => {
      try { return readStoredMessagePayload(row.data, row.created_at); }
      catch { return buildUnavailableStoredMessage(row.created_at, 'Unable to read stored message'); }
    }),
    nextCursor: rows.length > count && last ? Buffer.from(JSON.stringify({
      sessionId, sort: last.sort_value, created: last.created_at, id: last.id,
    })).toString('base64url') : null,
  };
}

/** Stores a stopped turn's incurred usage for its session, if the session still exists. */
export function addUsageRecord(sessionId: string, message: StreamMessage): boolean {
  if (message.type !== 'usage_record' || !getSession(sessionId)) return false;
  addMessage(sessionId, message);
  return true;
}

/** Accounting-only usage records of a session (stopped turns' incurred usage). */
export function getSessionUsageRecords(sessionId: string): Array<Extract<StreamMessage, { type: 'usage_record' }>> {
  const rows = getDb().prepare(`
    SELECT data, created_at FROM messages WHERE session_id = ? AND message_type = 'usage_record' ORDER BY created_at ASC
  `).all(sessionId) as { data: string; created_at: number }[];
  return rows.flatMap((row) => {
    try {
      const message = readStoredMessagePayload(row.data, row.created_at);
      return message.type === 'usage_record' ? [message] : [];
    } catch {
      return [];
    }
  });
}

/** A fresh agent thread can receive dispatch summaries even before their
 * delivery. Persisted lookups also survive pagination and agent switches.
 * This check can only deny local access, never resolve a path or device. */
export function mainBotHasRemoteContext(sessionId: string, at: number): boolean {
  const db = getDb();
  if (db.prepare(`SELECT 1 FROM main_bot_dispatches
    WHERE task_id LIKE 'rh-%' AND report_at <= ? LIMIT 1`).get(at)) return true;
  // Look only at candidate openers. Large prompts can be stored out of line.
  const rows = db.prepare(`SELECT data, created_at FROM messages
    WHERE session_id = ? AND message_type = 'user_prompt' AND created_at <= ?
      AND (instr(data, '"reportPictures"') OR instr(data, '"__aegisStorage"'))
    ORDER BY created_at DESC`).iterate(sessionId, at) as Iterable<{ data: string; created_at: number }>;
  for (const row of rows) {
    const prompt = decodeStoredMessageRow(row);
    if (prompt.reportPictures != null) return true;
  }
  return false;
}

/** Bind a remote result to the exact opener that initiated the lookup.
 * Re-read it after the network request so concurrent lookups merge and a
 * delayed result never annotates a subsequent turn. */
export function mainBotPictureSink(sessionId: string) {
  const latest = () => {
    if (getSession(sessionId)?.session_role !== MAIN_BOT_ROLE) return;
    const prompts = getDb().prepare(`
      SELECT id, data, created_at FROM messages WHERE session_id = ? AND message_type = 'user_prompt'
      ORDER BY COALESCE(sort_key, created_at) DESC, created_at DESC, rowid DESC
    `).iterate(sessionId) as Iterable<{id: string; data: string; created_at: number}>;
    for (const row of prompts) {
      const message = readStoredMessagePayload(row.data, row.created_at);
      if (opensTurn(message)) return { id: row.id, message, createdAt: row.created_at };
    }
  };
  const opener = latest();
  if (!opener) return null;
  return (pictures: TaskPicture[]) => {
    const current = latest();
    if (!current || current.id !== opener.id) return null;
    const reportPictures = uniquePictures([...(current.message.reportPictures ?? []), ...pictures]);
    const record = buildMessagePersistenceRecord(sessionId, getSessionSourceOrigin(sessionId),
      { ...current.message, reportPictures });
    getDb().prepare('UPDATE messages SET data = ? WHERE session_id = ? AND id = ?').run(record.data, sessionId, current.id);
    if (record.artifact) upsertMessagePayloadArtifact(sessionId, current.id, record.artifact);
    return { sessionId, createdAt: current.createdAt, reportPictures };
  };
}

/** The last prompts of a conversation, latest first: enough to tell how its last turn began without reading its history. */
export function getLatestUserPrompts(sessionId: string, limit = 20): Array<Extract<StreamMessage, { type: 'user_prompt' }>> {
  const rows = getDb().prepare(`
    SELECT data, created_at FROM messages WHERE session_id = ? AND message_type = 'user_prompt'
    ORDER BY COALESCE(sort_key, created_at) DESC, created_at DESC LIMIT ?
  `).all(sessionId, Math.max(1, Math.min(100, Math.floor(limit)))) as { data: string; created_at: number }[];
  return rows.flatMap((row) => {
    try {
      const message = readStoredMessagePayload(row.data, row.created_at);
      return message.type === 'user_prompt' ? [message] : [];
    } catch {
      return [];
    }
  });
}

function decodeStoredMessageRow(row: { data: string; created_at: number }, previewCommands = false): StreamMessage {
  try {
    return readStoredMessagePayload(row.data, row.created_at, previewCommands);
  } catch (error) {
    return buildUnavailableStoredMessage(
      row.created_at,
      error instanceof Error ? error.message : 'unknown storage error'
    );
  }
}

/** The conversation as transcript, agents and copies see it: accounting-only usage records are not part of it. */
export function getSessionHistory(sessionId: string, previewCommands = false): StreamMessage[] {
  const stmt = getDb().prepare(`
    SELECT data, created_at FROM messages WHERE session_id = ? AND message_type IS NOT 'usage_record'
    ORDER BY COALESCE(sort_key, created_at) ASC, created_at ASC, rowid ASC
  `);
  const rows = stmt.all(sessionId) as { data: string; created_at: number }[];
  return rows.map(row => decodeStoredMessageRow(row, previewCommands));
}

/**
 * Targeted chronological history read filtered by `message_type` in SQL so
 * lightweight consumers (sources, outline) do not deserialize full transcripts
 * or large tool-result rows.
 */
export function getSessionHistoryByTypes(
  sessionId: string,
  types: readonly StreamMessage['type'][]
): StreamMessage[] {
  if (types.length === 0) return [];
  const typeSet = new Set<string>(types);
  const placeholders = types.map(() => '?').join(', ');
  const stmt = getDb().prepare(`
    SELECT data, created_at FROM messages
    WHERE session_id = ? AND (message_type IN (${placeholders}) OR message_type IS NULL)
    ORDER BY COALESCE(sort_key, created_at) ASC, created_at ASC, rowid ASC
  `);
  const rows = stmt.all(sessionId, ...types) as { data: string; created_at: number }[];
  const result: StreamMessage[] = [];
  for (const row of rows) {
    const message = decodeStoredMessageRow(row);
    if (typeSet.has(message.type)) {
      result.push(message);
    }
  }
  return result;
}

/**
 * Read a single page of renderable messages (excluding `usage_record` and
 * `stream_event`) by iterating backwards in SQLite and parsing only the rows
 * needed to satisfy `limit` top-level messages (plus interleaved subagent rows).
 * Returns `null` when legacy NULL `message_type` rows exist so the caller can
 * fall back to a full scan.
 */
export function getRenderableMessagesPageFast(
  sessionId: string,
  limit: number,
  endOffset?: number,
  previewCommands = false
): { messages: StreamMessage[]; cursor: string | null; hasMore: boolean } | null {
  const counts = getDb().prepare(`
    SELECT
      COUNT(*) AS total,
      SUM(CASE WHEN message_type IS NULL THEN 1 ELSE 0 END) AS nullCount
    FROM messages
    WHERE session_id = ?
      AND (message_type IS NULL OR message_type NOT IN ('usage_record', 'stream_event'))
  `).get(sessionId) as { total: number; nullCount: number | null } | undefined;

  if (!counts || (counts.nullCount ?? 0) > 0) {
    return null;
  }

  const total = counts.total;
  const effectiveEnd =
    endOffset === undefined
      ? total
      : Math.max(0, Math.min(total, Math.floor(endOffset)));

  if (effectiveEnd === 0) {
    return { messages: [], cursor: null, hasMore: false };
  }

  const safeLimit = Math.max(1, limit);
  const skipFromEnd = total - effectiveEnd;
  const stmt = getDb().prepare(`
    SELECT data, created_at FROM messages
    WHERE session_id = ?
      AND message_type IS NOT 'usage_record'
      AND message_type IS NOT 'stream_event'
    ORDER BY COALESCE(sort_key, created_at) DESC, created_at DESC, rowid DESC
    LIMIT -1 OFFSET ?
  `);

  const reversed: StreamMessage[] = [];
  let remaining = safeLimit;
  for (const row of stmt.iterate(sessionId, skipFromEnd) as IterableIterator<{ data: string; created_at: number }>) {
    const message = decodeStoredMessageRow(row, previewCommands);
    reversed.push(message);
    if (!(message as { parentToolUseId?: string | null }).parentToolUseId) {
      remaining -= 1;
      if (remaining === 0) break;
    }
  }

  reversed.reverse();
  const start = Math.max(0, effectiveEnd - reversed.length);
  return {
    messages: reversed,
    cursor: start > 0 ? String(start) : null,
    hasMore: start > 0,
  };
}

export function addArtifact(params: {
  sessionId: string;
  messageId?: string | null;
  kind: string;
  filePath: string;
  mimeType?: string | null;
  sizeBytes?: number | null;
  sha256?: string | null;
}): ArtifactRow {
  const id = uuidv4();
  const createdAt = Date.now();
  getDb().prepare(`
    INSERT INTO artifacts (id, session_id, message_id, kind, file_path, mime_type, size_bytes, sha256, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    params.sessionId,
    params.messageId || null,
    params.kind,
    params.filePath,
    params.mimeType || null,
    params.sizeBytes ?? null,
    params.sha256 || null,
    createdAt
  );

  return {
    id,
    session_id: params.sessionId,
    message_id: params.messageId || null,
    kind: params.kind,
    file_path: params.filePath,
    mime_type: params.mimeType || null,
    size_bytes: params.sizeBytes ?? null,
    sha256: params.sha256 || null,
    created_at: createdAt,
  };
}

export function listArtifactsForSession(sessionId: string): ArtifactRow[] {
  return getDb()
    .prepare(`
      SELECT id, session_id, message_id, kind, file_path, mime_type, size_bytes, sha256, created_at
      FROM artifacts
      WHERE session_id = ?
      ORDER BY created_at DESC
    `)
    .all(sessionId) as ArtifactRow[];
}

export function upsertDerivedSummary(params: {
  sessionId: string;
  scope: string;
  summary: string;
  messageId?: string | null;
  sourceIds?: string[] | null;
  model?: string | null;
}): DerivedSummaryRow {
  const sourceIds = params.sourceIds && params.sourceIds.length > 0 ? JSON.stringify(params.sourceIds) : null;
  const existing = getDb().prepare(`
    SELECT id, created_at
    FROM derived_summaries
    WHERE session_id = ? AND scope = ? AND COALESCE(message_id, '') = COALESCE(?, '') AND COALESCE(source_ids, '') = COALESCE(?, '')
    LIMIT 1
  `).get(
    params.sessionId,
    params.scope,
    params.messageId || null,
    sourceIds
  ) as { id: string; created_at: number } | undefined;

  const now = Date.now();
  if (existing) {
    getDb().prepare(`
      UPDATE derived_summaries
      SET summary = ?, model = ?, updated_at = ?
      WHERE id = ?
    `).run(params.summary, params.model || null, now, existing.id);

    return {
      id: existing.id,
      session_id: params.sessionId,
      message_id: params.messageId || null,
      scope: params.scope,
      source_ids: sourceIds,
      summary: params.summary,
      model: params.model || null,
      created_at: existing.created_at,
      updated_at: now,
    };
  }

  const id = uuidv4();
  getDb().prepare(`
    INSERT INTO derived_summaries (id, session_id, message_id, scope, source_ids, summary, model, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    params.sessionId,
    params.messageId || null,
    params.scope,
    sourceIds,
    params.summary,
    params.model || null,
    now,
    now
  );

  return {
    id,
    session_id: params.sessionId,
    message_id: params.messageId || null,
    scope: params.scope,
    source_ids: sourceIds,
    summary: params.summary,
    model: params.model || null,
    created_at: now,
    updated_at: now,
  };
}

export function listDerivedSummariesForSession(sessionId: string): DerivedSummaryRow[] {
  return getDb().prepare(`
    SELECT id, session_id, message_id, scope, source_ids, summary, model, created_at, updated_at
    FROM derived_summaries
    WHERE session_id = ?
    ORDER BY updated_at DESC
  `).all(sessionId) as DerivedSummaryRow[];
}


type JoinedClaudeMessageRow = {
  data: string;
  created_at: number;
  /** The row's place in the table, where a query asks for it. */
  row_id?: number;
  session_id: string;
  session_model: string | null;
};

type StoredClaudeResultMessage = Extract<StreamMessage, { type: 'result' }> & {
  modelUsage?: Record<string, Partial<ClaudeModelUsage>>;
};

type CodexSessionUsageRow = {
  session_id: string;
  codex_session_id: string;
  session_model: string | null;
};

type OpencodeSessionUsageRow = {
  session_id: string;
  opencode_session_id: string;
  session_model: string | null;
};

type OpencodeAssistantUsageRow = {
  message_id: string | null;
  v2: number;
  reasoning_tokens: number;
  native_total: number | null;
  session_id: string;
  created_at: number;
  model_id: string | null;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  total_cost_usd: number | null;
};

type CodexTokenUsage = {
  inputTokens: number;
  cachedInputTokens: number;
  cacheWriteInputTokens: number;
  outputTokens: number;
  totalTokens: number;
};

type CodexUsageSnapshot = {
  inputTokens: number;
  cachedInputTokens: number;
  cacheWriteInputTokens: number;
  outputTokens: number;
  totalTokens: number;
};

function normalizeClaudeModelUsage(value: Partial<ClaudeModelUsage> | undefined): ClaudeModelUsage | null {
  if (!value) {
    return null;
  }

  return {
    inputTokens: toNumber(value.inputTokens),
    outputTokens: toNumber(value.outputTokens),
    cacheReadInputTokens: toNumber(value.cacheReadInputTokens),
    cacheCreationInputTokens: toNumber(value.cacheCreationInputTokens),
    costUSD: toNumber(value.costUSD),
    contextWindow: toNumber(value.contextWindow),
    maxOutputTokens: toNumber(value.maxOutputTokens),
    webSearchRequests: toNumber(value.webSearchRequests),
  };
}

function selectLatestClaudeModelUsage(
  result: StoredClaudeResultMessage,
  preferredModel?: string | null
): LatestClaudeModelUsage | undefined {
  const entries = Object.entries(result.modelUsage || {});
  if (entries.length === 0) {
    return undefined;
  }

  const preferred = preferredModel?.trim().toLowerCase();
  const exactMatch = preferred
    ? entries.find(([model]) => model.trim().toLowerCase() === preferred)
    : undefined;
  const chosen =
    exactMatch ||
    entries.sort((left, right) => {
      const leftTokens = toNumber(left[1].inputTokens) + toNumber(left[1].outputTokens);
      const rightTokens = toNumber(right[1].inputTokens) + toNumber(right[1].outputTokens);
      return rightTokens - leftTokens;
    })[0];

  if (!chosen) {
    return undefined;
  }

  const usage = normalizeClaudeModelUsage(chosen[1]);
  if (!usage || !usage.contextWindow) {
    return undefined;
  }

  return {
    model: chosen[0],
    usage,
  };
}

function startOfLocalDay(timestamp: number): number {
  const date = new Date(timestamp);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

function formatDateKey(timestamp: number): string {
  const date = new Date(timestamp);
  const year = date.getFullYear();
  const month = `${date.getMonth() + 1}`.padStart(2, '0');
  const day = `${date.getDate()}`.padStart(2, '0');
  return `${year}-${month}-${day}`;
}

// Report ranges count calendar days, not 24-hour steps: the day the clocks
// change is 23 or 25 hours long, so stepping by 24 hours from a midnight
// drifts off midnight and skips or repeats a date.

// The local midnight `days` calendar days before the day of `dayStart`.
function startOfLocalDayBefore(dayStart: number, days: number): number {
  const date = new Date(dayStart);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() - days).getTime();
}

// The date keys of `days` consecutive calendar days, the day of `rangeStart` first.
function listLocalDateKeys(rangeStart: number, days: number): string[] {
  const date = new Date(rangeStart);
  const keys: string[] = [];
  for (let index = 0; index < days; index += 1) {
    keys.push(formatDateKey(new Date(date.getFullYear(), date.getMonth(), date.getDate() + index).getTime()));
  }
  return keys;
}

function toNumber(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function buildSearchSnippet(text: string, query: string): string {
  const lowerText = text.toLowerCase();
  const lowerQuery = query.toLowerCase();
  const matchIndex = lowerText.indexOf(lowerQuery);
  if (matchIndex === -1) {
    return text.slice(0, 140);
  }

  const start = Math.max(0, matchIndex - 36);
  const end = Math.min(text.length, matchIndex + query.length + 72);
  return `${start > 0 ? '...' : ''}${text.slice(start, end)}${end < text.length ? '...' : ''}`;
}

function emptyModelSummary(model: string): ClaudeUsageModelSummary {
  return {
    model,
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    totalCostUsd: 0,
    sessionCount: 0,
    cacheReadTokens: 0,
  };
}

function createEmptyUsageReport(
  rangeDays: ClaudeUsageRangeDays,
  costMode: ClaudeUsageReport['costMode'] = 'actual',
  note?: string
): ClaudeUsageReport {
  return {
    rangeDays,
    costMode,
    ...(note ? { note } : {}),
    totals: {
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      totalCostUsd: 0,
      sessionCount: 0,
      cacheReadTokens: 0,
      cacheHitRate: 0,
    },
    costByType: emptyCostByType(),
    models: [],
    daily: [],
  };
}

function getOpencodeDbPath(): string {
  return join(homedir(), '.local', 'share', 'opencode', 'opencode.db');
}

function readOpencodeAssistantUsageRows(
  sessionIds: string[],
  rangeStart: number
): OpencodeAssistantUsageRow[] {
  const opencodeDbPath = getOpencodeDbPath();
  if (!existsSync(opencodeDbPath) || sessionIds.length === 0) {
    return [];
  }

  let opencodeDb: Database.Database | null = null;
  try {
    opencodeDb = new Database(opencodeDbPath, { readonly: true, fileMustExist: true });
    const placeholders = sessionIds.map(() => '?').join(', ');
    // OpenCode 1.x stores assistant messages in `message`, 2.x in
    // `session_message` (model as {id, providerID}). A database may hold
    // either or both, so each table is read on its own.
    const rows: OpencodeAssistantUsageRow[] = [];
    const seen = new Set<string>();
    for (const table of ['session_message', 'message']) {
      try {
        const v2 = table === 'session_message';
        const columns = opencodeDb.pragma(`table_info(${table})`) as Array<{ name: string }>;
        if (!columns.length) continue;
        const id = columns.some(c => c.name === 'id') ? 'id' : "json_extract(data, '$.id')";
        const query = `SELECT session_id, ${id} AS message_id, ${v2 ? 1 : 0} AS v2,
          time_created AS created_at,
          json_extract(data, '${v2 ? '$.model.id' : '$.modelID'}') AS model_id,
          json_extract(data, '$.tokens.input') AS input_tokens,
          json_extract(data, '$.tokens.output') AS output_tokens,
          json_extract(data, '$.tokens.reasoning') AS reasoning_tokens,
          json_extract(data, '$.tokens.total') AS native_total,
          json_extract(data, '$.tokens.cache.read') AS cache_read_tokens,
          json_extract(data, '$.tokens.cache.write') AS cache_write_tokens,
          json_extract(data, '$.cost') AS total_cost_usd
          FROM ${table} WHERE session_id IN (${placeholders}) AND time_created >= ?
          AND json_valid(data) AND ${v2 ? 'type' : "json_extract(data, '$.role')"} = 'assistant'`;
        for (const row of opencodeDb.prepare(query).iterate(...sessionIds, rangeStart) as Iterable<OpencodeAssistantUsageRow>) {
          // A migration can leave both copies. Never collapse separate calls
          // by timestamp, token counts or a missing message id.
          if (row.message_id && (row.input_tokens || row.output_tokens || row.reasoning_tokens ||
              row.cache_read_tokens || row.cache_write_tokens || row.total_cost_usd)) {
            const key = JSON.stringify([row.session_id, row.message_id]);
            if (seen.has(key)) continue;
            seen.add(key);
          }
          rows.push(row);
        }
      } catch { /* A different schema in one table does not invalidate the other. */ }
    }
    return rows.sort((left, right) => left.created_at - right.created_at);
  } catch {
    return [];
  } finally {
    opencodeDb?.close();
  }
}

function parseCodexSnapshot(value: unknown): CodexUsageSnapshot | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }

  const record = value as Record<string, unknown>;
  return {
    inputTokens: toNumber(record.input_tokens),
    cachedInputTokens: toNumber(record.cached_input_tokens),
    cacheWriteInputTokens: toNumber(record.cache_write_input_tokens),
    outputTokens: toNumber(record.output_tokens),
    totalTokens: toNumber(record.total_tokens),
  };
}

function getCodexSnapshotKey(snapshot: CodexUsageSnapshot): string {
  return [
    snapshot.inputTokens,
    snapshot.cachedInputTokens,
    snapshot.cacheWriteInputTokens,
    snapshot.outputTokens,
    snapshot.totalTokens,
  ].join(':');
}

interface CodexReportedCostWindow { start: number; end: number; usd: number }

/** For adding a cost whose tokens are already counted. */
const NO_TOKENS: UsageTypeParts = { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 };

/** Result amounts cover the preceding turn. Legacy Codex adapter zeros mean
 * unavailable; only an explicitly reported zero can replace an API estimate. */
function readCodexReportedCosts(sessionId: string): CodexReportedCostWindow[] {
  const windows: CodexReportedCostWindow[] = [];
  let start = Number.NEGATIVE_INFINITY;
  const rows = getDb().prepare(`SELECT data, created_at FROM messages
    WHERE session_id = ? AND message_type = 'result' ORDER BY created_at ASC, rowid ASC`)
    .all(sessionId) as Array<{ data: string; created_at: number }>;
  for (const row of rows) {
    try {
      const result = readStoredMessagePayload(row.data, row.created_at);
      if (result.type !== 'result') continue;
      if (result.parentToolUseId || result.sourceProvider || result.agentId) continue;
      // Turns copied in by a fork or handoff, and earlier Claude turns that
      // survive a provider handoff: their price is not a price of this task's Codex turns.
      if (isCopiedUsage(result) || (result.modelUsage && Object.keys(result.modelUsage).some(looksLikeClaudeModelAlias))) {
        start = row.created_at;
        continue;
      }
      const usd = result.total_cost_usd;
      if (result.costSource !== 'unavailable' && result.costSource !== 'estimated'
        && !result.costEstimate && !result.costAccounting
        && typeof usd === 'number' && Number.isFinite(usd) && usd >= 0
        && (usd > 0 || result.costSource === 'reported')) {
        windows.push({ start, end: row.created_at, usd });
      }
    } catch { /* A corrupt result cannot establish a reported amount. */ }
    start = row.created_at;
  }
  return windows;
}

function parseCodexRolloutUsage(params: {
  threadId: string;
  rolloutPath: string;
  fallbackModel: string;
  rangeStart: number;
  dailyMap: Map<string, {
    totalTokens: number;
    byModel: Record<string, number>;
    byModelCostUsd: Record<string, number>;
  }>;
  modelSummaries: Map<string, ClaudeUsageModelSummary>;
  modelSessions: Map<string, Set<string>>;
  sessionId: string;
  reportedCosts: CodexReportedCostWindow[];
  costByType: UsageCostByType;
}): {
  reportedTokens: number;
  estimatedTokens: number;
  unpricedByModel: Map<string, number>;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  totalCostUsd: number;
  totalTokens: number;
} | null {
  const result = {
    reportedTokens: 0,
    estimatedTokens: 0,
    unpricedByModel: new Map<string, number>(),
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    totalCostUsd: 0,
    totalTokens: 0,
  };

  let content: Buffer;
  try {
    content = readCodexRollout(params.rolloutPath);
  } catch {
    return null;
  }
  let firstRecord = true;
  let currentModel = params.fallbackModel;
  let previousSnapshotKey: string | null = null;
  const reportedBuckets = new Map<CodexReportedCostWindow, { tokens: number; entries: Array<{ model: string; date: string; tokens: number; inRange: boolean; weights: UsageTypeParts | null }> }>();

  // Avoid expanding entire archives (including large tool outputs) into JS
  // strings. Always validate the first record and allow JSON Unicode escapes.
  for (let start = 0; start < content.length;) {
    const end = content.indexOf(10, start);
    const line = content.subarray(start, end < 0 ? content.length : end);
    start += line.length + 1;
    if (!firstRecord && !line.includes('"turn_context"') && !line.includes('"token_count"')
      && !line.includes('\\u')) continue;

    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(line.toString('utf8').trim()) as Record<string, unknown>;
    } catch {
      continue;
    }

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
    // Validate the original header before updating any shared aggregates.
    if (firstRecord && parsed.type === 'session_meta') {
      const id = (parsed.payload as { id?: unknown } | undefined)?.id;
      if (id && id !== params.threadId) return null;
    }
    firstRecord = false;

    if (parsed.type === 'turn_context') {
      const payload = parsed.payload as Record<string, unknown> | undefined;
      if (typeof payload?.model === 'string' && payload.model.trim()) {
        currentModel = payload.model.trim();
      }
      continue;
    }

    if (parsed.type !== 'event_msg') {
      continue;
    }

    const payload = parsed.payload as Record<string, unknown> | undefined;
    if (payload?.type !== 'token_count') {
      continue;
    }

    const info = payload.info as Record<string, unknown> | undefined;
    const lastUsage = parseCodexSnapshot(info?.last_token_usage);
    const totalUsage = parseCodexSnapshot(info?.total_token_usage);
    if (!lastUsage || !totalUsage) {
      continue;
    }

    const snapshotKey = getCodexSnapshotKey(totalUsage);
    if (snapshotKey === previousSnapshotKey) {
      continue;
    }
    previousSnapshotKey = snapshotKey;

    const timestamp = typeof parsed.timestamp === 'string' ? Date.parse(parsed.timestamp) : Number.NaN;
    if (!Number.isFinite(timestamp)) continue;

    const model = currentModel || params.fallbackModel || 'Unknown';
    const usage: CodexTokenUsage = {
      inputTokens: lastUsage.inputTokens,
      cachedInputTokens: lastUsage.cachedInputTokens,
      cacheWriteInputTokens: lastUsage.cacheWriteInputTokens,
      outputTokens: lastUsage.outputTokens,
      totalTokens: lastUsage.totalTokens || lastUsage.inputTokens + lastUsage.outputTokens,
    };
    const reported = params.reportedCosts.find(window => timestamp > window.start && timestamp <= window.end);
    const dateKey = formatDateKey(timestamp);
    const typeWeights = estimateCodexUsageCostParts(model, usage);
    if (reported) {
      const bucket = reportedBuckets.get(reported) || { tokens: 0, entries: [] };
      bucket.tokens += usage.totalTokens;
      bucket.entries.push({ model, date: dateKey, tokens: usage.totalTokens, inRange: timestamp >= params.rangeStart, weights: typeWeights });
      reportedBuckets.set(reported, bucket);
    }
    if (timestamp < params.rangeStart) continue;
    const estimatedCostUsd = reported ? null : estimateCodexUsageCost(model, usage);
    // A reported turn's amount is shared out below; its tokens count here.
    const cachedTokens = Math.min(usage.inputTokens, usage.cachedInputTokens);
    const writtenTokens = Math.min(usage.inputTokens - cachedTokens, usage.cacheWriteInputTokens ?? 0);
    addCostByType(params.costByType, {
      input: usage.inputTokens - cachedTokens - writtenTokens,
      cacheRead: cachedTokens,
      cacheWrite: writtenTokens,
      output: usage.outputTokens,
    }, estimatedCostUsd ?? 0, typeWeights);
    if (reported) result.reportedTokens += usage.totalTokens;
    else if (estimatedCostUsd !== null) result.estimatedTokens += usage.totalTokens;
    else result.unpricedByModel.set(model, (result.unpricedByModel.get(model) || 0) + usage.totalTokens);
    const dayBucket = params.dailyMap.get(dateKey);
    const summary = params.modelSummaries.get(model) || emptyModelSummary(model);

    result.inputTokens += usage.inputTokens;
    result.outputTokens += usage.outputTokens;
    result.cacheReadTokens += Math.min(usage.cachedInputTokens, usage.inputTokens);
    result.totalCostUsd += estimatedCostUsd ?? 0;
    result.totalTokens += usage.totalTokens;

    summary.inputTokens += usage.inputTokens;
    summary.cacheInputTokens = summary.inputTokens;
    summary.outputTokens += usage.outputTokens;
    summary.totalTokens += usage.totalTokens;
    summary.totalCostUsd += estimatedCostUsd ?? 0;
    summary.cacheReadTokens += Math.min(usage.cachedInputTokens, usage.inputTokens);
    params.modelSummaries.set(model, summary);

    if (!params.modelSessions.has(model)) {
      params.modelSessions.set(model, new Set());
    }
    params.modelSessions.get(model)!.add(params.sessionId);

    if (dayBucket) {
      dayBucket.totalTokens += usage.totalTokens;
      dayBucket.byModel[model] = (dayBucket.byModel[model] || 0) + usage.totalTokens;
      if (estimatedCostUsd !== null) {
        dayBucket.byModelCostUsd[model] = (dayBucket.byModelCostUsd[model] || 0) + estimatedCostUsd;
      }
    }
  }

  // Add each reported turn amount once, replacing its estimates. Distribute
  // multi-model/day amounts by token share solely for the report breakdown.
  for (const [window, bucket] of reportedBuckets) {
    if (bucket.tokens <= 0) continue;
    for (const entry of bucket.entries) {
      if (!entry.inRange) continue;
      const usd = window.usd * entry.tokens / bucket.tokens;
      result.totalCostUsd += usd;
      addCostByType(params.costByType, NO_TOKENS, usd, entry.weights);
      const summary = params.modelSummaries.get(entry.model);
      if (summary) summary.totalCostUsd += usd;
      const day = params.dailyMap.get(entry.date);
      if (day) day.byModelCostUsd[entry.model] = (day.byModelCostUsd[entry.model] || 0) + usd;
    }
  }
  return result;
}

/**
 * Gives a Claude task that has no stored model the one its latest init
 * message names (usage reports fall back on it). Runs at every launch, since
 * a task's model can be cleared at any time. The tasks are found first and
 * only their own messages are read: as one join over both tables this read
 * every stored `system` message at each launch, 0.6 s on a database of
 * 220,000 messages that was not in the file cache, to find no task at all.
 */
function backfillClaudeSessionModelsFromInitMessages(): number {
  const database = getDb();
  const tasks = database
    .prepare(`SELECT id FROM sessions WHERE provider = 'claude' AND (model IS NULL OR model = '')`)
    .all() as Array<{ id: string }>;
  if (tasks.length === 0) {
    return 0;
  }

  const systemMessages = database.prepare(`
    SELECT data, created_at
    FROM messages INDEXED BY idx_messages_session_id
    WHERE session_id = ? AND message_type = 'system'
    ORDER BY created_at DESC
  `);
  const updates = new Map<string, string>();
  for (const task of tasks) {
    for (const row of systemMessages.iterate(task.id) as IterableIterator<{ data: string; created_at: number }>) {
      try {
        const parsed = readStoredMessagePayload(row.data, row.created_at);
        if (parsed.type === 'system' && parsed.subtype === 'init' && parsed.model?.trim()) {
          updates.set(task.id, parsed.model.trim());
          break;
        }
      } catch {
        continue;
      }
    }
  }

  if (updates.size === 0) {
    return 0;
  }

  const updateStmt = database.prepare('UPDATE sessions SET model = ? WHERE id = ?');
  const transaction = database.transaction(() => {
    for (const [sessionId, model] of updates.entries()) {
      updateStmt.run(model, sessionId);
    }
  });
  transaction();
  return updates.size;
}

/**
 * One-time backfill of `sessions.last_assistant_preview` from each session's
 * most recent top-level assistant text message. Inspects at most the latest 16
 * assistant rows per session so even large histories finish quickly.
 */
function backfillLastAssistantPreviews(): number {
  const database = getDb();
  const pending = database
    .prepare('SELECT id FROM sessions WHERE last_assistant_preview IS NULL')
    .all() as Array<{ id: string }>;
  if (pending.length === 0) return 0;

  const recentAssistantRows = database.prepare(`
    SELECT data, created_at
    FROM messages
    WHERE session_id = ? AND message_type = 'assistant'
    ORDER BY COALESCE(sort_key, created_at) DESC, created_at DESC
    LIMIT 16
  `);
  const updateStmt = database.prepare('UPDATE sessions SET last_assistant_preview = ? WHERE id = ?');

  let populated = 0;
  const transaction = database.transaction(() => {
    for (const session of pending) {
      let preview: string | null = null;
      const rows = recentAssistantRows.all(session.id) as Array<{ data: string; created_at: number }>;
      for (const row of rows) {
        try {
          const parsed = readStoredMessagePayload(row.data, row.created_at);
          const candidate = extractAssistantPreviewFromMessage(parsed);
          if (candidate) {
            preview = candidate;
            break;
          }
        } catch {
          continue;
        }
      }
      if (preview) populated += 1;
      updateStmt.run(preview ?? '', session.id);
    }
  });
  transaction();
  return populated;
}

export function getClaudeUsageReport(days: ClaudeUsageRangeDays = 30): ClaudeUsageReport {
  return getClaudeProtocolUsageReport('claude', days);
}

const USAGE_PROVIDER_MODEL_FALLBACK: Partial<Record<AgentProvider, string>> = {
  kimi: 'Kimi',
  grok: 'Grok',
  pi: 'Pi',
  qoder: 'Qoder',
  bubble: 'Bubble',
  deepseek: 'DeepSeek',
  devin: 'Devin',
  mimo: 'MiMo',
  minimax: 'MiniMax',
  antigravity: 'Antigravity',
};

function looksLikeClaudeModelAlias(value: string): boolean {
  return /^claude[-\s]/i.test(value) || /^(opus|sonnet|haiku)\b/i.test(value);
}

// Providers whose model ids come from their own catalog: a Claude name there
// (Devin's claude-opus-…) is the model the user picked, not an SDK alias.
const OWN_MODEL_ID_PROVIDERS = new Set<AgentProvider>(['devin', 'antigravity']);

// Picks the model name to attribute a result row to. For claude the session
// model is authoritative; for Claude-compatible providers, prefer the
// message-level model, then the session model, skipping Claude aliases the
// SDK reports about itself (except for OWN_MODEL_ID_PROVIDERS, whose Claude
// names are real picks), and fall back to the provider's display name.
function resolveUsageRowModel(
  provider: AgentProvider,
  sessionModel: string | null,
  resultModel: unknown
): string {
  if (provider === 'claude') {
    return sessionModel || 'Unknown';
  }

  const candidates = [
    typeof resultModel === 'string' ? resultModel : null,
    sessionModel,
  ];
  for (const candidate of candidates) {
    const trimmed = candidate?.trim();
    if (trimmed && (OWN_MODEL_ID_PROVIDERS.has(provider) || !looksLikeClaudeModelAlias(trimmed))) {
      // MiniMax Code records its select value (`m:<provider>:<model>:v:<variant>`,
      // or `<provider>/<model>#<variant>` from mcode 0.8.3); variants of one
      // model share its row (and its price), under either spelling.
      const mcodeModel = provider === 'minimax' ? minimaxModelName(trimmed) : null;
      return mcodeModel || trimmed;
    }
  }

  return USAGE_PROVIDER_MODEL_FALLBACK[provider] || 'Unknown';
}

// A Devin row names the model id with the thinking level it ran at
// ("claude-opus-5-5-high"): the id's own suffix is fixed
// (claude-opus-5-5-medium at every level), so it gives way to the recorded
// level. "max" stays, as it also ends model names (gpt-5.1-codex-max). Rows
// recorded before levels were kept stay under the bare id.
const DEVIN_ID_LEVEL_SUFFIX = /-(?:minimal|low|medium|high|xhigh)$/;
function devinUsageLabel(model: string, result: StoredClaudeResultMessage): string {
  if (model === USAGE_PROVIDER_MODEL_FALLBACK.devin) return model;
  const level = typeof result.thoughtLevel === 'string' ? result.thoughtLevel.trim().toLowerCase() : '';
  return level ? `${model.replace(DEVIN_ID_LEVEL_SUFFIX, '')}-${level}` : model;
}

// 2c595728 introduced dual chunk/message accumulation. cad06d6d
// replaced it with a per-step fold. Absence of a marker alone proves nothing.
// Only repair the original successful rc.6 shape within that release window.
function deepseekScale(result: StoredClaudeResultMessage, at: number): number {
  const u = result.usage;
  if (result.usageAccounting != null || result.costAccounting || result.costSource ||
      result.subtype !== 'success' || result.total_cost_usd !== 0 ||
      at < Date.UTC(2026, 7, 14, 3, 55, 25) || at >= Date.UTC(2026, 7, 14, 23, 28, 6) ||
      !u || u.total_tokens != null || u.cache_creation_input_tokens != null) return 1;
  const counts = [u.input_tokens, u.output_tokens, u.cache_read_input_tokens, u.reasoning_output_tokens];
  return counts.every(n => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 && n % 2 === 0)
    && u.input_tokens + u.output_tokens > 0 && u.reasoning_output_tokens! <= u.output_tokens ? 0.5 : 1;
}

/** Same historical repair and request-time pricing as the Usage report. */
function getStoredDeepseekResultCost(
  result: StoredClaudeResultMessage,
  model: string,
  createdAt: number
): number | null {
  if (result.costSource === 'reported' && validUsd(result.total_cost_usd)) return result.total_cost_usd;
  if (result.costEstimate && (result.costAccounting === DEEPSEEK_COST_ACCOUNTING ||
      (result.costAccounting === LEGACY_DEEPSEEK_COST_ACCOUNTING &&
        !canRepriceDeepseekV1(model, createdAt, result.duration_ms)))) {
    return result.costEstimate.usd;
  }
  const scale = deepseekScale(result, createdAt);
  return estimateDeepseekUsageCost(model, {
    inputTokens: Math.round(toNumber(result.usage?.input_tokens) * scale),
    outputTokens: Math.round(toNumber(result.usage?.output_tokens) * scale),
    cacheReadTokens: Math.round(toNumber(result.usage?.cache_read_input_tokens) * scale),
    cacheWriteTokens: toNumber(result.usage?.cache_creation_input_tokens),
  }, createdAt);
}

/** Full-session total, independent of the renderer's paginated history. */
export function getDeepseekSessionCost(sessionId: string): { usd: number | null } {
  const session = getSession(sessionId);
  if (!session || session.provider !== 'deepseek') return { usd: null };
  const rows = getDb().prepare(`
    SELECT data, created_at FROM messages
    WHERE session_id = ? AND message_type = 'result'
  `).all(sessionId) as Array<{ data: string; created_at: number }>;
  let usd = 0;
  for (const row of rows) {
    let message: StreamMessage;
    try { message = readStoredMessagePayload(row.data, row.created_at); }
    catch { return { usd: null }; }
    if (message.type !== 'result' || isCopiedUsage(message)) continue;
    const cost = getStoredDeepseekResultCost(message,
      resolveUsageRowModel('deepseek', session.model, message.model), row.created_at);
    if (cost === null) return { usd: null };
    usd += cost;
  }
  return { usd };
}

/** Interpret legacy zeros conservatively; new adapters persist explicit provenance. */
function storedAgentCost(provider: AgentProvider, result: StoredClaudeResultMessage, model: string, atMs: number) {
  // Antigravity turns stored before API pricing was added (or before a model
  // was listed) recorded an empty unpriced costDetails; re-estimate them from
  // their saved tokens instead of locking them at $0.
  const canBackfillAntigravity = provider === 'antigravity'
    && Boolean(result.costDetails)
    && result.costDetails!.reportedCount === 0
    && result.costDetails!.estimatedCount === 0;
  if (result.costDetails && !canBackfillAntigravity) return result.costDetails;
  const details = emptyCostDetails();
  // MiMo's incomplete step prices or discontinuous session balances cannot
  // be attributed to a turn, even when its model id matches a public rate.
  if (provider === 'mimo' && result.costSource === 'unavailable') {
    details.unpricedCount++;
    return details;
  }
  if (provider === 'deepseek') {
    const usd = getStoredDeepseekResultCost(result, model, atMs);
    if (usd === null) details.unpricedCount++;
    else if (result.costSource === 'reported') { details.reportedUsd = usd; details.reportedCount++; }
    else { details.estimatedUsd = usd; details.estimatedCount++; }
    return details;
  }
  const explicit = result.costSource === 'reported';
  const legacyReturned = !result.costSource && (provider === 'claude' || result.total_cost_usd > 0);
  if (result.costSource === 'estimated' && validUsd(result.total_cost_usd)) {
    details.estimatedUsd = result.total_cost_usd; details.estimatedCount++;
  } else {
    addAgentCost(details, provider, model, result.usage,
      explicit || legacyReturned ? result.total_cost_usd : undefined, atMs, false);
  }
  return details;
}

type Coverage = NonNullable<ClaudeUsageReport['costCoverage']>;

function countCoverage(coverage: Coverage, tokens: number, cost: ReturnType<typeof emptyCostDetails>) {
  if (!cost.unpricedCount) coverage.pricedTokens += tokens;
  else if (!cost.reportedCount && !cost.estimatedCount) coverage.unpricedTokens += tokens;
  else if (validUsd(cost.unpricedTokens) && cost.unpricedTokens <= tokens) {
    coverage.unpricedTokens += cost.unpricedTokens;
    coverage.pricedTokens += tokens - cost.unpricedTokens;
  } else {
    // Historical partial costs have counts of requests, not their token sizes.
    coverage.unknownTokens = (coverage.unknownTokens ?? 0) + tokens;
  }
}

function applyCostMode(report: ClaudeUsageReport, costs: ReturnType<typeof emptyCostDetails>, models: Set<string>, coverage: Coverage) {
  const priced = costs.reportedCount + costs.estimatedCount;
  report.costMode = costs.unpricedCount ? priced ? 'partial' : 'unavailable'
    : costs.estimatedCount ? 'estimated' : 'actual';
  report.costCoverage = { ...coverage, unpricedModels: [...models] };
  // Per-provider links cannot use Codex's OpenAI-only costBasis UI.
  report.note = !priced ? 'No reliable USD cost is available for this usage.' : costs.estimatedCount
    ? 'Agent-returned USD costs take priority. Missing amounts use verified official API token prices, including cache discounts. API equivalents are estimates, not subscription bills.'
    : 'Uses Agent-returned USD costs, including explicitly reported zero. Returned SDK amounts may themselves be estimates.';
  if (costs.unpricedCount) report.note += ` ${costs.unpricedCount} usage record(s) lack a verified USD price, model identity, or request-level token details and are excluded: ${[...models].join(', ')}.`;
}

type QoderCreditTotals = { sessionId: string; total: number; byModel: Record<string, number>; model?: string };

/** Qoder's running credit totals on a stored result, or null when it has none it can be read by. */
function normalizeQoderCredits(value: unknown): QoderCreditTotals | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as { sessionId?: unknown; total?: unknown; byModel?: unknown; model?: unknown };
  const total = typeof raw.total === 'number' && Number.isFinite(raw.total) && raw.total >= 0 ? raw.total : null;
  if (total === null || typeof raw.sessionId !== 'string' || !raw.sessionId) return null;
  const byModel: Record<string, number> = {};
  if (raw.byModel && typeof raw.byModel === 'object') {
    for (const [model, credits] of Object.entries(raw.byModel as Record<string, unknown>)) {
      if (typeof credits === 'number' && Number.isFinite(credits) && credits > 0) byModel[model] = credits;
    }
  }
  const model = typeof raw.model === 'string' && raw.model.trim() ? raw.model.trim() : undefined;
  return { sessionId: raw.sessionId, total, byModel, ...(model ? { model } : {}) };
}

/**
 * The credits one turn used: its totals less those of the result before it.
 * Totals belong to a Qoder session, so another session (a fork, a fresh start
 * after an edit) or a total that went down counts from zero.
 *
 * Models share the turn by how much their own totals moved, and what no model
 * accounts for goes to the turn's model. When the models moved by more than
 * the session did (the result before carried the session total without the
 * per-model ones), their numbers cannot be told apart, and the whole turn goes
 * to its model.
 */
function qoderTurnCredits(
  previous: QoderCreditTotals | undefined,
  current: QoderCreditTotals,
  turnModel: string
): { total: number; byModel: Record<string, number> } {
  // Running totals are subtracted, so sums are compared with room for float noise.
  const EPSILON = 1e-9;
  const base = previous && previous.sessionId === current.sessionId && current.total >= previous.total ? previous : null;
  const total = current.total - (base?.total ?? 0);
  if (!(total > 0)) return { total: 0, byModel: {} };
  const byModel: Record<string, number> = {};
  let attributed = 0;
  for (const [model, credits] of Object.entries(current.byModel)) {
    const moved = credits - (base?.byModel[model] ?? 0);
    if (moved <= 0) continue;
    byModel[model] = moved;
    attributed += moved;
  }
  if (attributed > total + EPSILON) return { total, byModel: { [turnModel]: total } };
  if (total - attributed > EPSILON) byModel[turnModel] = (byModel[turnModel] ?? 0) + (total - attributed);
  return { total, byModel };
}

/**
 * The picker's name for each model id, as the range's own results give it: a
 * result with credit totals carries both. An id that results name in two
 * ways keeps its id.
 */
function readQoderModelLabels(provider: AgentProvider, rows: JoinedClaudeMessageRow[]): Map<string, string> {
  const labels = new Map<string, string>();
  const clashing = new Set<string>();
  for (const row of rows) {
    let parsed: StreamMessage;
    try {
      parsed = readStoredMessagePayload(row.data, row.created_at);
    } catch {
      continue;
    }
    if (parsed.type !== 'result' || isCopiedUsage(parsed)) continue;
    const label = normalizeQoderCredits(parsed.qoderCredits)?.model;
    const id = resolveUsageRowModel(provider, row.session_model, parsed.model);
    if (!label || !id || id === label) continue;
    if (labels.has(id) && labels.get(id) !== label) clashing.add(id);
    else labels.set(id, label);
  }
  for (const id of clashing) labels.delete(id);
  return labels;
}

/**
 * For each of these tasks, the totals on its last result before `before`: the
 * base its first turn in a range counts from, newest result first, up to the
 * first one `read` finds totals on.
 *
 * Most tasks with turns in a range began inside it. One pass over the results
 * before the range names the few that did not, and only those are read.
 */
function readRunningTotalsBefore<T>(
  before: number,
  sessionIds: ReadonlySet<string>,
  read: (message: StreamMessage) => T | null
): Map<string, T> {
  const totals = new Map<string, T>();
  if (sessionIds.size === 0) return totals;
  const withEarlierResults = (getDb().prepare(`
    SELECT DISTINCT session_id FROM messages
    WHERE message_type = 'result' AND created_at < ?
  `).pluck().all(before) as string[]).filter((sessionId) => sessionIds.has(sessionId));
  if (withEarlierResults.length === 0) return totals;
  // The unary plus keeps SQLite on the task's own rows: with message_type
  // usable it walks every result of every task, once per task.
  const earlier = getDb().prepare(`
    SELECT data, created_at FROM messages
    WHERE session_id = ? AND +message_type = 'result' AND created_at < ?
    ORDER BY created_at DESC
  `);
  for (const sessionId of withEarlierResults) {
    for (const row of earlier.iterate(sessionId, before) as Iterable<{ data: string; created_at: number }>) {
      let found: T | null = null;
      try {
        found = read(readStoredMessagePayload(row.data, row.created_at));
      } catch {
        // An unreadable row gives no base; the one before it may.
      }
      if (found) {
        totals.set(sessionId, found);
        break;
      }
    }
  }
  return totals;
}

// A copied result holds another task's totals: no base for this one.
const readQoderCreditTotals = (message: StreamMessage): QoderCreditTotals | null =>
  message.type === 'result' && !isCopiedUsage(message) ? normalizeQoderCredits(message.qoderCredits) : null;

type ClaudeRunningTotals = { costUsd: number; modelUsage: NonNullable<StoredClaudeResultMessage['modelUsage']> };

const CLAUDE_TOKEN_COUNTERS = [
  ['inputTokens', 'input_tokens'],
  ['outputTokens', 'output_tokens'],
  ['cacheReadInputTokens', 'cache_read_input_tokens'],
  ['cacheCreationInputTokens', 'cache_creation_input_tokens'],
] as const;

/**
 * The running totals on a Claude result, or null when it has none to count a
 * turn by: no modelUsage, a copy from another task, or not a top-level turn.
 *
 * A copied Aegis message alone cannot establish that the SDK restored its
 * cost state. Only results actually emitted for this task establish a base.
 */
function readClaudeRunningTotals(message: StreamMessage): ClaudeRunningTotals | null {
  if (message.type !== 'result' || isCopiedUsage(message)) return null;
  if (message.sourceProvider || message.parentToolUseId || message.agentId) return null;
  const modelUsage = (message as StoredClaudeResultMessage).modelUsage;
  if (!modelUsage || Object.keys(modelUsage).length === 0) return null;
  return { costUsd: toNumber(message.total_cost_usd), modelUsage };
}

/**
 * Whether a Claude result's totals carry on from those of the result before
 * it, so the turn is the difference between them. Otherwise they started from
 * zero and the turn is the row as it stands.
 *
 * Claude Code keeps one cost state per Claude session: `total_cost_usd` and
 * `modelUsage` on a result are that state, while `usage` is the turn alone.
 * Whether the state outlives the process depends on the Claude Code version:
 * current ones write it to the transcript and restore it on resume, earlier
 * ones started every process from zero. Stored rows hold both kinds, and
 * nothing on a row says which it is, so it is read from the numbers:
 *
 *  - A total below the one before, or a model that is gone, is a new start.
 *  - Totals that carry on have grown by at least the turn's own `usage` in
 *    every counter (they also count subagents and side calls, which `usage`
 *    leaves out). A counter that grew by less is a new start too: its totals
 *    happen to be above the old ones.
 *
 * What is left is a new start whose subagents alone used more than everything
 * before it, in every counter. That reads as carrying on and loses the cost
 * of the totals before it.
 */
function claudeTotalsCarryOn(
  previous: ClaudeRunningTotals,
  current: ClaudeRunningTotals,
  usage: StoredClaudeResultMessage['usage'] | undefined
): boolean {
  // Costs are sums of floats; a total may sit a hair under the one it equals.
  const EPSILON = 1e-9;
  if (current.costUsd < previous.costUsd - EPSILON) return false;
  for (const [model, before] of Object.entries(previous.modelUsage)) {
    const now = current.modelUsage[model];
    if (!now || toNumber(now.costUSD) < toNumber(before.costUSD) - EPSILON) return false;
    if (CLAUDE_TOKEN_COUNTERS.some(([counter]) => toNumber(now[counter]) < toNumber(before[counter]))) return false;
  }
  return CLAUDE_TOKEN_COUNTERS.every(([counter, usageKey]) => {
    const sum = (totals: ClaudeRunningTotals) =>
      Object.values(totals.modelUsage).reduce((tokens, model) => tokens + toNumber(model[counter]), 0);
    return sum(current) - sum(previous) >= toNumber(usage?.[usageKey]);
  });
}

/**
 * What one Claude turn cost and used per model: its totals less those of the
 * result before it when they carry on (see claudeTotalsCarryOn), else the
 * totals themselves. Models the turn did not touch are left out.
 */
function claudeTurnUsage(
  previous: ClaudeRunningTotals | undefined,
  current: ClaudeRunningTotals,
  usage: StoredClaudeResultMessage['usage'] | undefined
): ClaudeRunningTotals {
  if (!previous || !claudeTotalsCarryOn(previous, current, usage)) return current;
  const costUsd = Math.max(0, current.costUsd - previous.costUsd);
  const moved: ClaudeRunningTotals['modelUsage'] = {};
  const unmoved: ClaudeRunningTotals['modelUsage'] = {};
  for (const [model, now] of Object.entries(current.modelUsage)) {
    const before = previous.modelUsage[model];
    const turn = { ...now };
    for (const [counter] of CLAUDE_TOKEN_COUNTERS) turn[counter] = toNumber(now[counter]) - toNumber(before?.[counter]);
    // A model without a cost keeps none, and is priced by its tokens.
    if (validUsd(now.costUSD)) turn.costUSD = Math.max(0, now.costUSD - toNumber(before?.costUSD));
    const touched = toNumber(turn.costUSD) > 0 || CLAUDE_TOKEN_COUNTERS.some(([counter]) => toNumber(turn[counter]) > 0);
    (touched ? moved : unmoved)[model] = turn;
  }
  // A cost no model accounts for is shared by the models the result names.
  return { costUsd, modelUsage: Object.keys(moved).length > 0 || !(costUsd > 0) ? moved : unmoved };
}

/**
 * What these results and usage records cost, in the order they were stored.
 * Claude's results carry running totals, so each counts for what it added to
 * them (see claudeTurnUsage); every other row is the cost of its own turn.
 * Copies from another task are left out: they were paid for there.
 * This is what /cost reports, by the same rules as the usage report.
 */
export function sumUsageCostUsd(
  provider: AgentProvider,
  messages: readonly StreamMessage[],
  sessionModel: string | null = null
): number {
  let previous: ClaudeRunningTotals | undefined;
  let costUsd = 0;
  for (const message of messages) {
    if ((message.type !== 'result' && message.type !== 'usage_record') || isCopiedUsage(message)) continue;
    const totals = provider === 'claude' ? readClaudeRunningTotals(message) : null;
    if (!totals) {
      // A Claude subagent's own result is inside the task's totals already;
      // another agent's delegated turn (sourceProvider) is not.
      const insideTotals = provider === 'claude' && message.type === 'result'
        && !message.sourceProvider && Boolean(message.parentToolUseId || message.agentId);
      if (!insideTotals) {
        const stored = toNumber(message.total_cost_usd);
        if (stored > 0 || provider !== 'antigravity' || message.costSource !== 'unavailable') {
          costUsd += stored;
        } else {
          const result = message as StoredClaudeResultMessage;
          const model = resolveUsageRowModel(provider, sessionModel, (result as { model?: unknown }).model);
          const atMs = toNumber((result as { createdAt?: unknown }).createdAt) || Date.now();
          const estimated = storedAgentCost(provider, result, model, atMs);
          costUsd += estimated.reportedUsd + estimated.estimatedUsd;
        }
      }
      continue;
    }
    costUsd += claudeTurnUsage(previous, totals, (message as StoredClaudeResultMessage).usage).costUsd;
    previous = totals;
  }
  return costUsd;
}

/** One model request of a Devin turn. */
type DevinRequest = {
  at: number;
  usage: Usage;
  /** The model that answered, when Devin's own records name it. */
  model?: string;
  /**
   * Where the request's usage update sits in the task's history. A request
   * from Devin's own records has no place there, only a time to the second.
   */
  rowId?: number;
  /** Devin's own id for the request, on a request from its records. */
  requestId?: string;
};

/**
 * A request's usage as the report counts it: `input` is the whole prompt,
 * cache reads and writes included. Devin does not say how long a write is
 * kept: writes are priced at the 5-minute rate, the lower of the two.
 */
function devinRequestUsage(input: number, output: number, cacheRead: number, cacheWrite: number): Usage {
  return {
    input_tokens: input, output_tokens: output, cache_read_input_tokens: cacheRead, cache_creation_input_tokens: cacheWrite,
  };
}

/** What a result and a request have in common: Devin's result reports its turn's last request. */
function devinUsageSignature(usage: Usage | null | undefined): string | null {
  const input = toNumber(usage?.input_tokens);
  const output = toNumber(usage?.output_tokens);
  if (input <= 0 && output <= 0) return null;
  return `${input}:${toNumber(usage?.cache_read_input_tokens)}:${output}`;
}

// Devin keeps its sessions in its own database; `devin` and `devin-next` each
// have one. Every Devin CLI install has it, but the layout is Devin's to
// change, so nothing here depends on it being readable.
function getDevinSessionDbPaths(): string[] {
  const root = join(homedir(), '.local', 'share', 'devin');
  return [join(root, 'cli', 'sessions.db'), join(root, 'cli-next', 'sessions.db')];
}

// A session's requests as read from Devin's database so far. Devin writes a
// row when a request is done and does not change it, so only the rows added
// since are read; a session that lost rows is read again from the start.
//
// Reading a session means parsing every message in it (over a second for a
// few hundred megabytes not yet in the file cache, on the main process), so
// what was read is also kept in Aegis's database, for the next run.
type DevinOwnRequests = {
  lastRowId: number;
  rowCount: number;
  requests: DevinRequest[];
  /** Request ids counted: a request is on more than one row. */
  seen: Set<string>;
};
const devinOwnRequestCache = new Map<string, DevinOwnRequests>();

// Bumped when what is kept per request changes: older rows are read again.
const DEVIN_REQUEST_CACHE_VERSION = 1;

/** One kept request: time, model, input (whole prompt), output, cache read, cache write, request id. */
type KeptDevinRequest = [number, string | null, number, number, number, number, string | null];

function loadKeptDevinRequests(dbPath: string, devinSessionId: string): DevinOwnRequests | null {
  try {
    const row = getDb().prepare(`
      SELECT last_row_id, row_count, requests FROM devin_request_cache
      WHERE db_path = ? AND devin_session_id = ? AND version = ?
    `).get(dbPath, devinSessionId, DEVIN_REQUEST_CACHE_VERSION) as { last_row_id: number; row_count: number; requests: string } | undefined;
    if (!row) return null;
    const requests = (JSON.parse(row.requests) as KeptDevinRequest[]).map(([at, model, input, output, cacheRead, cacheWrite, requestId]): DevinRequest => ({
      at,
      ...(model ? { model } : {}),
      ...(requestId ? { requestId } : {}),
      usage: devinRequestUsage(input, output, cacheRead, cacheWrite),
    }));
    return {
      lastRowId: row.last_row_id,
      rowCount: row.row_count,
      requests,
      seen: new Set(requests.flatMap((request) => (request.requestId ? [request.requestId] : []))),
    };
  } catch {
    return null;
  }
}

function keepDevinRequests(dbPath: string, devinSessionId: string, read: DevinOwnRequests): void {
  try {
    const kept = read.requests.map((request): KeptDevinRequest => [
      request.at, request.model ?? null,
      toNumber(request.usage.input_tokens), toNumber(request.usage.output_tokens),
      toNumber(request.usage.cache_read_input_tokens), toNumber(request.usage.cache_creation_input_tokens),
      request.requestId ?? null,
    ]);
    getDb().prepare(`
      INSERT INTO devin_request_cache (db_path, devin_session_id, version, last_row_id, row_count, requests)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(db_path, devin_session_id) DO UPDATE SET
        version = excluded.version, last_row_id = excluded.last_row_id, row_count = excluded.row_count, requests = excluded.requests
    `).run(dbPath, devinSessionId, DEVIN_REQUEST_CACHE_VERSION, read.lastRowId, read.rowCount, JSON.stringify(kept));
  } catch {
    // Not kept: the session is read again next run.
  }
}

/**
 * The model requests of these Devin sessions, as Devin's own records have
 * them, per Devin session id and oldest first. Unlike the usage
 * updates Devin sends, a record says which model answered and how many tokens
 * were written to the cache. A request is on more than one row (its text, its
 * tool calls, later copies): the first row with its request id counts.
 */
function readDevinOwnRequests(devinSessionIds: readonly string[]): Map<string, DevinRequest[]> {
  const requests = new Map<string, DevinRequest[]>();
  if (devinSessionIds.length === 0) return requests;
  for (const dbPath of getDevinSessionDbPaths()) {
    if (!existsSync(dbPath)) continue;
    let devinDb: Database.Database | null = null;
    try {
      devinDb = new Database(dbPath, { readonly: true, fileMustExist: true });
      // Answered from the session index alone, without reading a message.
      const stat = devinDb.prepare(`
        SELECT MAX(row_id) AS last_row_id, COUNT(*) AS row_count, COALESCE(SUM(row_id > ?), 0) AS added
        FROM message_nodes WHERE session_id = ?
      `);
      // created_at is in seconds.
      const rows = devinDb.prepare(`
        SELECT
          created_at,
          json_extract(chat_message, '$.metadata.request_id') AS request_id,
          json_extract(chat_message, '$.metadata.generation_model') AS model,
          json_extract(chat_message, '$.metadata.metrics.input_tokens') AS input_tokens,
          json_extract(chat_message, '$.metadata.metrics.cache_read_tokens') AS cache_read_tokens,
          json_extract(chat_message, '$.metadata.metrics.cache_creation_tokens') AS cache_write_tokens,
          json_extract(chat_message, '$.metadata.metrics.output_tokens') AS output_tokens
        FROM message_nodes
        WHERE session_id = ? AND row_id > ? AND row_id <= ?
          AND json_extract(chat_message, '$.role') = 'assistant'
          AND json_extract(chat_message, '$.metadata.metrics') IS NOT NULL
        ORDER BY row_id ASC
      `);
      for (const devinSessionId of devinSessionIds) {
        if (requests.has(devinSessionId)) continue;
        const cacheKey = `${dbPath}\n${devinSessionId}`;
        let cached = devinOwnRequestCache.get(cacheKey) ?? loadKeptDevinRequests(dbPath, devinSessionId) ?? undefined;
        const state = stat.get(cached?.lastRowId ?? 0, devinSessionId) as Record<string, unknown> | undefined;
        const lastRowId = toNumber(state?.last_row_id);
        const rowCount = toNumber(state?.row_count);
        if (lastRowId <= 0) continue;
        if (!cached || lastRowId < cached.lastRowId || rowCount !== cached.rowCount + toNumber(state?.added)) {
          cached = { lastRowId: 0, rowCount: 0, requests: [], seen: new Set() };
        }
        if (lastRowId > cached.lastRowId) {
          for (const row of rows.iterate(devinSessionId, cached.lastRowId, lastRowId) as Iterable<Record<string, unknown>>) {
            const requestId = typeof row.request_id === 'string' ? row.request_id : '';
            if (requestId) {
              if (cached.seen.has(requestId)) continue;
              cached.seen.add(requestId);
            }
            const cacheRead = toNumber(row.cache_read_tokens);
            const cacheWrite = toNumber(row.cache_write_tokens);
            // Devin's records count uncached input apart; a request's usage here counts the whole prompt.
            const input = toNumber(row.input_tokens) + cacheRead + cacheWrite;
            const output = toNumber(row.output_tokens);
            if (input <= 0 && output <= 0) continue;
            cached.requests.push({
              at: toNumber(row.created_at) * 1000,
              ...(typeof row.model === 'string' && row.model.trim() ? { model: row.model.trim() } : {}),
              ...(requestId ? { requestId } : {}),
              usage: devinRequestUsage(input, output, cacheRead, cacheWrite),
            });
          }
          cached.lastRowId = lastRowId;
          cached.rowCount = rowCount;
          keepDevinRequests(dbPath, devinSessionId, cached);
        }
        devinOwnRequestCache.set(cacheKey, cached);
        if (cached.requests.length > 0) requests.set(devinSessionId, cached.requests);
      }
    } catch {
      // A database this version cannot read: the usage updates still count.
    } finally {
      devinDb?.close();
    }
  }
  return requests;
}

/**
 * The model requests Devin made since `since`, per task, oldest first.
 *
 * A Devin result carries the usage of its turn's last request only, and a
 * turn makes many. Each request is known two ways. The usage update Devin
 * sends after every request, stored in the task's history, has no cache-write
 * count and no model. Devin's own records have both, and requests Devin makes
 * on its own besides (compacting the context), but they can be short of a
 * task's requests (a session from another machine, rows Devin removed). They
 * are used for a task only when every one of its updates has its record:
 * holding as many requests would not show that the same ones are there.
 */
function readDevinRequests(since: number, activeSessionIds: ReadonlySet<string>): Map<string, DevinRequest[]> {
  const requests = readDevinUsageUpdates(since);
  const sessions = getDb().prepare(`
    SELECT id, devin_session_id FROM sessions
    WHERE provider = 'devin' AND devin_session_id IS NOT NULL AND devin_session_id != ''
  `).all() as Array<{ id: string; devin_session_id: string }>;
  // Devin's records do not say which task made a request: a Devin session
  // that more than one task opened is counted by each task's own updates.
  // Only tasks with a result or an update in the range are looked up.
  const tasksOf = new Map<string, string[]>();
  for (const session of sessions) {
    tasksOf.set(session.devin_session_id, [...(tasksOf.get(session.devin_session_id) ?? []), session.id]);
  }
  const taskOf = new Map<string, string>();
  for (const [devinSessionId, tasks] of tasksOf) {
    if (tasks.length === 1 && (activeSessionIds.has(tasks[0]) || requests.has(tasks[0]))) taskOf.set(devinSessionId, tasks[0]);
  }
  for (const [devinSessionId, own] of readDevinOwnRequests([...taskOf.keys()])) {
    const sessionId = taskOf.get(devinSessionId)!;
    // Matched against every record, whatever its time: an update just inside
    // the range can have its record stamped just before it.
    const unmatched = new Map<string, number>();
    for (const request of own) {
      const signature = devinUsageSignature(request.usage);
      if (signature) unmatched.set(signature, (unmatched.get(signature) ?? 0) + 1);
    }
    const recorded = (requests.get(sessionId) ?? []).every((update) => {
      const signature = devinUsageSignature(update.usage);
      const left = signature ? unmatched.get(signature) ?? 0 : 0;
      if (left <= 0) return false;
      unmatched.set(signature!, left - 1);
      return true;
    });
    const inRange = own.filter((request) => request.at >= since);
    if (recorded && inRange.length > 0) requests.set(sessionId, inRange);
  }
  return requests;
}

// Devin sends a request's usage update twice, a few milliseconds apart (20 at
// most over 1,600 pairs measured). A second request with the same four counts
// cannot have been answered that fast.
const DEVIN_REPEATED_UPDATE_MS = 1000;

/**
 * The requests of Devin's tasks as the usage updates in their history give
 * them: one per update Devin sent in that task after a model request.
 *
 * Left out: updates that came with copied history or from another agent
 * (their requests were made, and are counted, in the task that sent them);
 * the second copy of an update sent twice; and the reading Devin restores
 * when a session is loaded again, which repeats the last request before it.
 */
function readDevinUsageUpdates(since: number): Map<string, DevinRequest[]> {
  // Read task by task: going by message type instead walks every agent's
  // system messages (four times as long on a year of history).
  const rows = getDb().prepare(`
    SELECT
      m.rowid AS row_id,
      m.message_type AS message_type,
      CASE WHEN m.message_type = 'system' THEN m.data END AS data,
      m.created_at AS created_at,
      m.session_id AS session_id
    FROM sessions s
    CROSS JOIN messages m ON m.session_id = s.id
    WHERE s.provider = 'devin'
      AND m.created_at >= ?
      AND (+m.message_type IN ('result', 'usage_record') OR (+m.message_type = 'system' AND m.data LIKE '%token_usage%'))
    ORDER BY m.rowid ASC
  `).all(since) as Array<{ row_id: number; message_type: string; data: string | null; created_at: number; session_id: string }>;
  const requests = new Map<string, DevinRequest[]>();
  // Per task: the last update counted, and whether a turn has ended since.
  const lastCounted = new Map<string, { signature: string; at: number; turnEnded: boolean }>();
  for (const row of rows) {
    const previous = lastCounted.get(row.session_id);
    if (row.message_type !== 'system' || row.data === null) {
      if (previous) previous.turnEnded = true;
      continue;
    }
    let message: StreamMessage;
    try {
      message = readStoredMessagePayload(row.data, row.created_at);
    } catch {
      continue;
    }
    if (message.type !== 'system' || message.subtype !== 'token_usage') continue;
    // Sent by Devin, in this task.
    if (message.provider !== 'devin' || message.session_id !== row.session_id) continue;
    if (message.requestUsage === false) continue;
    const input = toNumber(message.usage?.inputTokens);
    const output = toNumber(message.usage?.outputTokens);
    const cacheRead = toNumber(message.usage?.cachedInputTokens);
    const cacheWrite = toNumber(message.usage?.cacheWriteInputTokens);
    if (input <= 0 && output <= 0) continue;
    const signature = `${input}:${cacheRead}:${cacheWrite}:${output}`;
    if (previous?.signature === signature) {
      if (!previous.turnEnded && row.created_at - previous.at <= DEVIN_REPEATED_UPDATE_MS) continue;
      // Updates stored before they said what they are (requestUsage): the
      // first one after a turn that repeats its last request is the reading
      // restored on load.
      if (previous.turnEnded && message.requestUsage === undefined) continue;
    }
    lastCounted.set(row.session_id, { signature, at: row.created_at, turnEnded: false });
    const list = requests.get(row.session_id) ?? [];
    list.push({
      at: row.created_at,
      rowId: row.row_id,
      // Devin's input count includes what it read from and wrote to the cache.
      usage: devinRequestUsage(input, output, cacheRead, cacheWrite),
    });
    requests.set(row.session_id, list);
  }
  return requests;
}

/** A stored row as the usage report counts it: a top-level result or usage record of a turn that ran in its task. */
function readUsageResultRow(row: JoinedClaudeMessageRow): StoredClaudeResultMessage | null {
  let parsed: StreamMessage;
  try {
    parsed = readStoredMessagePayload(row.data, row.created_at);
  } catch {
    return null;
  }
  // Copied turns were paid for, and are counted, in the task they ran in.
  if (isCopiedUsage(parsed)) return null;
  // A usage record is accounted like the result row of a stopped turn.
  if (parsed.type === 'usage_record') {
    parsed = { ...parsed, type: 'result', subtype: 'error_during_execution' } as StreamMessage;
  }
  if (parsed.type !== 'result' || parsed.sourceProvider || parsed.parentToolUseId || parsed.agentId) return null;
  return parsed as StoredClaudeResultMessage;
}

/** The requests a Devin result's turn made, as the report counts them. */
type DevinTurn = {
  requests: DevinRequest[];
  /**
   * The task's requests are known up to this result. A turn without any then
   * adds nothing: what its result reports is a request already counted.
   * Otherwise (a result from before requests were kept) the result's own
   * usage stands.
   */
  known: boolean;
};

/**
 * Gives every Devin result the requests of its turn, in each task's order: a
 * turn's requests are the ones made since the result before it. Requests left
 * after a task's last result (a turn still running, or one that ended without
 * a result) get a row of their own, added to `rows`.
 *
 * A usage update has its place in the task's history, so its turn is certain.
 * A request from Devin's own records has only a time, in whole seconds,
 * rounded down: one stamped with the second its result came in may belong to
 * the next turn. There the result decides: it reports its turn's last request,
 * so the turn ends with the request that matches it.
 */
function assignDevinRequests(rows: JoinedClaudeMessageRow[], requests: Map<string, DevinRequest[]>): Map<JoinedClaudeMessageRow, DevinTurn> {
  const turns = new Map<JoinedClaudeMessageRow, DevinTurn>();
  const taken = new Map<string, number>();
  for (const row of rows) {
    const sessionRequests = requests.get(row.session_id);
    if (!sessionRequests) continue;
    const result = readUsageResultRow(row);
    if (!result) continue;
    const from = taken.get(row.session_id) ?? 0;
    const rowId = row.row_id ?? Infinity;
    let end = from;
    let firstUnsure = -1;
    for (; end < sessionRequests.length; end++) {
      const request = sessionRequests[end];
      if (request.rowId !== undefined ? request.rowId >= rowId : request.at > row.created_at) break;
      if (firstUnsure < 0 && request.rowId === undefined && request.at + 1000 > row.created_at) firstUnsure = end;
    }
    const signature = firstUnsure < 0 ? null : devinUsageSignature(result.usage);
    if (signature) {
      let last = firstUnsure;
      while (last < end && devinUsageSignature(sessionRequests[last].usage) !== signature) last++;
      if (last < end) end = last + 1;
      else if (firstUnsure > from && devinUsageSignature(sessionRequests[firstUnsure - 1].usage) === signature) end = firstUnsure;
    }
    taken.set(row.session_id, end);
    turns.set(row, { requests: sessionRequests.slice(from, end), known: end > 0 });
  }
  const sessionModel = getDb().prepare('SELECT model FROM sessions WHERE id = ?').pluck();
  let added = false;
  for (const [sessionId, sessionRequests] of requests) {
    const rest = sessionRequests.slice(taken.get(sessionId) ?? 0);
    if (rest.length === 0) continue;
    const row: JoinedClaudeMessageRow = {
      data: JSON.stringify({ type: 'result', subtype: 'error_during_execution', duration_ms: 0, total_cost_usd: 0,
        costSource: 'unavailable', usage: { input_tokens: 0, output_tokens: 0 } }),
      created_at: rest[rest.length - 1].at,
      row_id: Number.MAX_SAFE_INTEGER,
      session_id: sessionId,
      session_model: (sessionModel.get(sessionId) as string | null | undefined) ?? null,
    };
    rows.push(row);
    turns.set(row, { requests: rest, known: true });
    added = true;
  }
  if (added) rows.sort((left, right) => left.created_at - right.created_at || (left.row_id ?? 0) - (right.row_id ?? 0));
  return turns;
}

/** Each request priced on its own, so a rate tied to one request's size applies to that request. */
function priceDevinRequests(requests: DevinRequest[], model: string) {
  const details = emptyCostDetails();
  const priced = requests.map((request) => {
    const one = emptyCostDetails();
    addAgentCost(one, 'devin', request.model ?? model, request.usage, undefined, request.at, true);
    for (const key of Object.keys(details) as Array<keyof typeof details>) details[key] = (details[key] ?? 0) + (one[key] ?? 0);
    return { request, cost: one, usd: one.reportedUsd + one.estimatedUsd };
  });
  return { details, priced };
}

// The first Kimi adapter saved a zero result without model or cache fields.
// Match only a uniquely bound session and one result near one turn record,
// including neighbouring rows outside the range in the ambiguity check.
function legacyKimiLookup() {
  const db = getDb();
  const binding = db.prepare(`
    SELECT kimi_session_id FROM sessions s WHERE id = ? AND provider = 'kimi'
    AND (SELECT COUNT(*) FROM sessions WHERE kimi_session_id = s.kimi_session_id) = 1
  `).pluck();
  const prompt = db.prepare(`
    SELECT MAX(created_at) FROM messages WHERE session_id = ? AND message_type = 'user_prompt' AND created_at <= ?
  `).pluck();
  const neighbours = db.prepare(`
    SELECT COUNT(*) FROM messages WHERE session_id = ? AND message_type IN ('result','usage_record')
      AND created_at BETWEEN ? AND ?
  `).pluck();
  const cache = new Map<string, KimiTurnRecord[]>();
  return (row: JoinedClaudeMessageRow, result: StoredClaudeResultMessage) => {
    const u = result.usage;
    if (result.subtype !== 'success' || result.model || result.costSource || result.costDetails ||
        result.total_cost_usd !== 0 || !u || u.input_tokens !== 0 || u.output_tokens !== 0 ||
        Object.keys(u).length !== 2) return;
    if (!cache.has(row.session_id)) {
      const id = binding.get(row.session_id);
      cache.set(row.session_id, typeof id === 'string' ? readKimiTurnRecords(id) : []);
    }
    const candidates = cache.get(row.session_id)!.filter(r => Math.abs(r.at - row.created_at) <= 1000);
    if (candidates.length !== 1) return;
    const record = candidates[0];
    const start = prompt.get(row.session_id, row.created_at);
    // A cold CLI launch can take several seconds after the user prompt.
    // The tighter result match above remains mandatory.
    if (typeof start !== 'number' || record.start < start || record.start - start > 30_000) return;
    if (neighbours.get(row.session_id, Math.min(start, record.start), record.at + 1000) !== 1) return;
    result.usage = record.usage;
    result.model = record.model;
    // A rolling subscription alias cannot identify a historical backend.
    if (/[/]kimi-for-coding(?:-highspeed)?$/.test(record.model)) {
      result.costDetails = { ...emptyCostDetails(), unpricedCount: 1 };
    }
  };
}

// Builds a usage report for any provider whose runner stores Claude-shaped
// `result` messages: claude itself and every other provider except codex and
// opencode (kimi, grok, pi, qoder, bubble, deepseek, devin, mimo, minimax, antigravity).
function getClaudeProtocolUsageReport(
  provider: AgentProvider,
  days: ClaudeUsageRangeDays = 30
): ClaudeUsageReport {
  const safeDays: ClaudeUsageRangeDays = days === 7 || days === 90 || days === 365 ? days : 30;
  const todayStart = startOfLocalDay(Date.now());
  const rangeStart = startOfLocalDayBefore(todayStart, safeDays - 1);
  const cacheKey = `${provider}:${safeDays}`;
  const cached = claudeUsageReportCache.get(cacheKey);
  if (cached && cached.version === claudeUsageReportDataVersion && cached.dayStart === todayStart
    && (provider !== 'kimi' || Date.now() - cached.checkedAt < USAGE_RECHECK_MS)) {
    return cached.report;
  }

  const rows = getDb().prepare(`
    SELECT
      m.data AS data,
      m.created_at AS created_at,
      m.rowid AS row_id,
      s.id AS session_id,
      s.model AS session_model
    FROM messages m
    INNER JOIN sessions s ON s.id = m.session_id
    WHERE s.provider = ?
      AND m.created_at >= ?
      AND m.message_type IN ('result', 'usage_record')
    ORDER BY m.created_at ASC, m.rowid ASC
  `).all(provider, rangeStart) as JoinedClaudeMessageRow[];

  const dailyMap = new Map<string, {
    totalTokens: number;
    byModel: Record<string, number>;
    byModelCostUsd: Record<string, number>;
    byModelAgentMessages: Record<string, number>;
    byModelCredits: Record<string, number>;
  }>();
  for (const dateKey of listLocalDateKeys(rangeStart, safeDays)) {
    dailyMap.set(dateKey, { totalTokens: 0, byModel: {}, byModelCostUsd: {}, byModelAgentMessages: {}, byModelCredits: {} });
  }
  // Devin bills in agent messages (quota plans) and credits (credit plans).
  const devinBilling = provider === 'devin' ? { agentMessages: 0, credits: 0 } : null;
  // Qoder bills in credits and reports running totals per Qoder session; a
  // turn's share is taken from the totals of the result before it.
  const qoderBilling = provider === 'qoder' ? { agentMessages: 0, credits: 0 } : null;
  const rowSessionIds = new Set(rows.map((row) => row.session_id));
  const qoderTotals = qoderBilling ? readRunningTotalsBefore(rangeStart, rowSessionIds, readQoderCreditTotals) : null;
  const qoderModelLabels = qoderBilling ? readQoderModelLabels(provider, rows) : null;
  const billing = devinBilling ?? qoderBilling;
  // Claude reports running totals for cost and per-model usage; a turn's share
  // is taken from the totals of the result before it (see claudeTurnUsage).
  const claudeTotals = provider === 'claude' ? readRunningTotalsBefore(rangeStart, rowSessionIds, readClaudeRunningTotals) : null;
  // Devin's turns are counted by their requests (see assignDevinRequests).
  const devinTurns = provider === 'devin' ? assignDevinRequests(rows, readDevinRequests(rangeStart, rowSessionIds)) : null;

  const sessionIds = new Set<string>();
  const modelSummaries = new Map<string, ClaudeUsageModelSummary>();
  const modelSessions = new Map<string, Set<string>>();
  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let totalCostUsd = 0;
  const costs = emptyCostDetails();
  const coverage: Coverage = { pricedTokens: 0, unpricedTokens: 0, unpricedModels: [] };
  const unpricedModels = new Set<string>();
  const recordCost = (cost: ReturnType<typeof emptyCostDetails>, model: string) => {
    for (const key of Object.keys(costs) as Array<keyof typeof costs>) costs[key] += cost[key] ?? 0;
    if (cost.unpricedCount) unpricedModels.add(model);
    return cost.reportedUsd + cost.estimatedUsd;
  };
  let totalCacheReadTokens = 0;
  let totalPromptTokens = 0;
  let totalLedgerTokens = 0;
  const costByType = emptyCostByType();
  const recoverKimi = provider === 'kimi' ? legacyKimiLookup() : null;

  for (const row of rows) {
    const result = readUsageResultRow(row);
    if (!result) continue;
    recoverKimi?.(row, result);
    const deepseekUsageScale = provider === 'deepseek' ? deepseekScale(result, row.created_at) : 1;
    const scaleUsage = (value: unknown) => Math.round(toNumber(value) * deepseekUsageScale);
    // A Devin turn is the requests made up to its result. A result from
    // before requests were kept has none, and its own usage stands.
    const devinTurn = devinTurns?.get(row);
    const devinRequests = devinTurn?.requests ?? [];
    const sumRequests = (requests: DevinRequest[], key: 'input_tokens' | 'output_tokens' | 'cache_read_input_tokens' | 'cache_creation_input_tokens') =>
      requests.reduce((sum, request) => sum + toNumber(request.usage[key]), 0);
    const turnUsage = devinRequests.length > 0 || devinTurn?.known
      ? { input_tokens: sumRequests(devinRequests, 'input_tokens'), output_tokens: sumRequests(devinRequests, 'output_tokens'),
          cache_read_input_tokens: sumRequests(devinRequests, 'cache_read_input_tokens'),
          cache_creation_input_tokens: sumRequests(devinRequests, 'cache_creation_input_tokens') }
      : result.usage;
    const inputTokens = scaleUsage(turnUsage?.input_tokens);
    const outputTokens = scaleUsage(turnUsage?.output_tokens);
    const cacheReadTokens = scaleUsage(turnUsage?.cache_read_input_tokens);
    const cacheCreationTokens = scaleUsage(turnUsage?.cache_creation_input_tokens);
    // Keep field presence intact for recognizing native vs legacy records.
    const typedUsage: Usage = deepseekUsageScale === 1 ? turnUsage ?? { input_tokens: 0, output_tokens: 0 } : {
      ...turnUsage, input_tokens: inputTokens, output_tokens: outputTokens,
      cache_read_input_tokens: cacheReadTokens, cache_creation_input_tokens: cacheCreationTokens,
    };
    const parts = usageTokenParts(provider, typedUsage);
    const promptTokens = parts.input + parts.cacheRead + parts.cacheWrite;
    // Only these adapters store a native total for the same billable turn.
    // In particular Qoder stores context occupancy and old Grok double-counted
    // cache and reasoning. Never use either as a billable total.
    const turnTotal = provider === 'pi' || provider === 'minimax' || provider === 'antigravity' || provider === 'mimo'
      ? toNumber(turnUsage?.total_tokens) : 0;
    const totalTokens = provider === 'grok' || provider === 'bubble' || provider === 'devin'
      ? inputTokens + outputTokens
      : Math.max(promptTokens + outputTokens, turnTotal);
    const dateKey = formatDateKey(row.created_at);
    const dayBucket = dailyMap.get(dateKey);

    totalInputTokens += inputTokens;
    totalOutputTokens += outputTokens;
    totalCacheReadTokens += cacheReadTokens;
    totalPromptTokens += promptTokens;
    totalLedgerTokens += totalTokens;
    sessionIds.add(row.session_id);

    // Claude-compatible runners (kimi/grok/pi) launch the SDK under a Claude
    // model alias, so their modelUsage keys and even the stored session model
    // can name a Claude model that was never actually used. Only trust the
    // per-model split for claude itself; other providers attribute each
    // result row to the best non-alias model name available (Devin's Claude
    // ids are real picks, labeled with their thinking level below).
    // A Claude result with totals counts for what its turn added to them, and
    // is the base for the next one. A turn that added nothing stops here too:
    // the per-row accounting below would take its running cost for the turn's.
    const claudeTotal = claudeTotals ? readClaudeRunningTotals(result) : null;
    const claudeTurn = claudeTotals && claudeTotal
      ? claudeTurnUsage(claudeTotals.get(row.session_id), claudeTotal, result.usage)
      : null;
    if (claudeTotals && claudeTotal) claudeTotals.set(row.session_id, claudeTotal);
    if (claudeTurn) {
      const rawModelUsage = claudeTurn.modelUsage;
      const modelNames = Object.keys(rawModelUsage);
      const nativeTotal = validUsd(result.total_cost_usd) && result.costSource !== 'unavailable'
        && result.costSource !== 'estimated';
      const modelCosts = Object.entries(rawModelUsage).map(([model, usage]) => {
        const usd = validUsd(usage.costUSD) ? usage.costUSD : undefined;
        const details = emptyCostDetails();
        addAgentCost(details, provider, model, {
          input_tokens: usage.inputTokens, output_tokens: usage.outputTokens,
          cache_read_input_tokens: usage.cacheReadInputTokens,
          cache_creation_input_tokens: usage.cacheCreationInputTokens,
        }, usd, row.created_at, false);
        return details;
      });
      const weights = modelCosts.map(c => c.reportedUsd + c.estimatedUsd);
      const weightSum = weights.reduce((a, b) => a + b, 0);
      const allocations = modelCosts.map((cost, i) => nativeTotal
        ? claudeTurn.costUsd * (weightSum > 0 ? weights[i] / weightSum : 1 / modelCosts.length)
        : cost.reportedUsd + cost.estimatedUsd);
      if (nativeTotal) {
        costs.reportedCount++; costs.reportedUsd += claudeTurn.costUsd;
        totalCostUsd += claudeTurn.costUsd;
      } else {
        modelCosts.forEach((cost, i) => { totalCostUsd += recordCost(cost, modelNames[i]); });
      }
      for (const [model, usage] of Object.entries(rawModelUsage)) {
        const summary = modelSummaries.get(model) || emptyModelSummary(model);
        const modelInputTokens = toNumber(usage.inputTokens);
        const modelOutputTokens = toNumber(usage.outputTokens);
        const modelReadTokens = toNumber(usage.cacheReadInputTokens);
        const modelWriteTokens = toNumber(usage.cacheCreationInputTokens);
        const modelPromptTokens = modelInputTokens + modelReadTokens + modelWriteTokens;
        const modelTotalTokens = modelPromptTokens + modelOutputTokens;

        summary.inputTokens += modelInputTokens;
        summary.outputTokens += modelOutputTokens;
        summary.totalTokens += modelTotalTokens;
        const index = modelNames.indexOf(model);
        if (nativeTotal) coverage.pricedTokens += modelTotalTokens;
        else countCoverage(coverage, modelTotalTokens, modelCosts[index]);
        const modelCost = allocations[index];
        summary.totalCostUsd += modelCost;
        const modelUsage: Usage = {
          input_tokens: modelInputTokens, output_tokens: modelOutputTokens,
          cache_read_input_tokens: modelReadTokens,
          cache_creation_input_tokens: modelWriteTokens,
        };
        addCostByType(costByType, usageTokenParts(provider, modelUsage), modelCost,
          apiCostWeights(provider, model, modelUsage, row.created_at));
        // Claude's input excludes both cache buckets. Apply the prompt_cache
        // hit_ratio denominator to this model's own deltas, including side calls.
        summary.cacheReadTokens += modelReadTokens;
        summary.cacheInputTokens = (summary.cacheInputTokens ?? 0) + modelPromptTokens;
        modelSummaries.set(model, summary);

        if (!modelSessions.has(model)) {
          modelSessions.set(model, new Set());
        }
        if (modelTotalTokens > 0 || toNumber(usage.costUSD) > 0) {
          modelSessions.get(model)!.add(row.session_id);
        }

        if (dayBucket) {
          dayBucket.totalTokens += modelTotalTokens;
          dayBucket.byModel[model] = (dayBucket.byModel[model] || 0) + modelTotalTokens;
          dayBucket.byModelCostUsd[model] = (dayBucket.byModelCostUsd[model] || 0) + modelCost;
        }
      }
      continue;
    }

    const resolvedModel = resolveUsageRowModel(
      provider,
      row.session_model,
      (result as { model?: unknown }).model
    );
    // Priced by the model id; the row (and its buckets) go under the label.
    // Qoder results name their model by id, or by the picker's name when they
    // were saved from qodercli 1.1.8x before ids were restored. Rows go by the
    // picker's name: the one on the result's credit totals, or, for a result
    // without totals (a stopped or failed turn), the one other results of the
    // range give for its model.
    const fallbackModel = provider === 'devin' ? devinUsageLabel(resolvedModel, result)
      : qoderModelLabels ? normalizeQoderCredits(result.qoderCredits)?.model || qoderModelLabels.get(resolvedModel) || resolvedModel
        : resolvedModel;
    // What the turn used, per model row. Devin's own records name the model
    // of each request, and a turn can call more than one (the picked model,
    // the compactor): each request goes under the model that answered it.
    const shares: Array<{ model: string; inputTokens: number; outputTokens: number; cacheReadTokens: number; totalTokens: number; costUsd: number }> = [];
    if (devinRequests.length > 0) {
      const byModel = new Map<string, DevinRequest[]>();
      for (const request of devinRequests) {
        const model = request.model ?? fallbackModel;
        const list = byModel.get(model) ?? [];
        list.push(request);
        byModel.set(model, list);
      }
      for (const [model, requests] of byModel) {
        const { details, priced } = priceDevinRequests(requests, resolvedModel);
        for (const { request, cost, usd } of priced) {
          countCoverage(coverage, request.usage.input_tokens + request.usage.output_tokens, cost);
          addCostByType(costByType, usageTokenParts(provider, request.usage), usd,
            apiCostWeights(provider, request.model ?? resolvedModel, request.usage, request.at));
        }
        const shareInput = sumRequests(requests, 'input_tokens');
        const shareOutput = sumRequests(requests, 'output_tokens');
        shares.push({
          model, inputTokens: shareInput, outputTokens: shareOutput, cacheReadTokens: sumRequests(requests, 'cache_read_input_tokens'),
          totalTokens: shareInput + shareOutput, costUsd: recordCost(details, model),
        });
      }
    } else if (devinTurn?.known) {
      // Nothing of its own to add; the row still carries the turn's messages and credits.
      shares.push({ model: fallbackModel, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, totalTokens: 0, costUsd: 0 });
    } else {
      const cost = storedAgentCost(provider, result, resolvedModel, row.created_at);
      countCoverage(coverage, totalTokens, cost);
      // A legacy zero placeholder without billable usage is not a gap in pricing.
      const placeholder = !totalTokens && cost.unpricedCount && !cost.estimatedCount && !cost.reportedCount && !billing;
      const costUsd = placeholder ? 0 : recordCost(cost, fallbackModel);
      addCostByType(costByType, parts, costUsd, apiCostWeights(provider, resolvedModel, typedUsage, row.created_at));
      shares.push({ model: fallbackModel, inputTokens, outputTokens, cacheReadTokens, totalTokens, costUsd });
    }
    for (const share of shares) {
      totalCostUsd += share.costUsd;
      const shareSummary = modelSummaries.get(share.model) || emptyModelSummary(share.model);
      shareSummary.inputTokens += share.inputTokens;
      shareSummary.outputTokens += share.outputTokens;
      shareSummary.totalTokens += share.totalTokens;
      shareSummary.totalCostUsd += share.costUsd;
      shareSummary.cacheReadTokens += share.cacheReadTokens;
      shareSummary.cacheInputTokens = (shareSummary.cacheInputTokens ?? 0)
        + (provider === 'devin' ? share.inputTokens : promptTokens);
      modelSummaries.set(share.model, shareSummary);

      if (!modelSessions.has(share.model)) {
        modelSessions.set(share.model, new Set());
      }
      modelSessions.get(share.model)!.add(row.session_id);

      if (dayBucket) {
        dayBucket.totalTokens += share.totalTokens;
        dayBucket.byModel[share.model] = (dayBucket.byModel[share.model] || 0) + share.totalTokens;
        dayBucket.byModelCostUsd[share.model] = (dayBucket.byModelCostUsd[share.model] || 0) + share.costUsd;
      }
    }

    if (devinBilling) {
      // A turn's messages and credits are one amount: under the model that used most of the turn.
      const billedModel = shares.reduce((top, share) => (share.totalTokens > top.totalTokens ? share : top)).model;
      const summary = modelSummaries.get(billedModel)!;
      const agentMessages = toNumber(result.devinBilling?.agentMessages);
      const credits = toNumber(result.devinBilling?.credits);
      devinBilling.agentMessages += agentMessages;
      devinBilling.credits += credits;
      summary.agentMessages = (summary.agentMessages || 0) + agentMessages;
      summary.credits = (summary.credits || 0) + credits;
      if (dayBucket && (agentMessages || credits)) {
        dayBucket.byModelAgentMessages[billedModel] = (dayBucket.byModelAgentMessages[billedModel] || 0) + agentMessages;
        dayBucket.byModelCredits[billedModel] = (dayBucket.byModelCredits[billedModel] || 0) + credits;
      }
    }

    const qoderTotal = qoderBilling && qoderTotals ? normalizeQoderCredits(result.qoderCredits) : null;
    if (qoderBilling && qoderTotals && qoderTotal) {
      // The turn's model as its totals name models; the row's own name can be the id.
      const turn = qoderTurnCredits(qoderTotals.get(row.session_id), qoderTotal, qoderTotal.model || fallbackModel);
      qoderTotals.set(row.session_id, qoderTotal);
      qoderBilling.credits += turn.total;
      for (const [model, credits] of Object.entries(turn.byModel)) {
        const modelSummary = modelSummaries.get(model) || emptyModelSummary(model);
        modelSummary.credits = (modelSummary.credits || 0) + credits;
        modelSummaries.set(model, modelSummary);
        if (!modelSessions.has(model)) modelSessions.set(model, new Set());
        modelSessions.get(model)!.add(row.session_id);
        if (dayBucket) dayBucket.byModelCredits[model] = (dayBucket.byModelCredits[model] || 0) + credits;
      }
    }
  }

  const ordinals = provider === 'kimi' || provider === 'bubble'
    ? new Map(Array.from(sessionIds, (id, i) => [id, i])) : null;
  const modelList = Array.from(modelSummaries.values())
    .map((summary) => ({
      ...summary,
      ...(ordinals ? { sessionOrdinals: Array.from(modelSessions.get(summary.model) ?? [], id => ordinals.get(id)!) } : {}),
      sessionCount: modelSessions.get(summary.model)?.size || 0,
    }))
    .sort((left, right) =>
      right.totalTokens - left.totalTokens ||
      right.totalCostUsd - left.totalCostUsd ||
      (right.credits || 0) - (left.credits || 0) ||
      left.model.localeCompare(right.model)
    );

  const report: ClaudeUsageReport = {
    rangeDays: safeDays,
    totals: {
      inputTokens: totalInputTokens,
      outputTokens: totalOutputTokens,
      // Claude's headline and activity include side calls from the model
      // ledger. The individual usage fields above remain main-loop counters.
      totalTokens: provider === 'claude'
        ? modelList.reduce((sum, model) => sum + model.totalTokens, 0)
        : totalLedgerTokens,
      totalCostUsd,
      sessionCount: sessionIds.size,
      cacheReadTokens: totalCacheReadTokens,
      // Claude's denominator remains main-conversation only (result.usage).
      cacheHitRate: totalPromptTokens > 0 ? totalCacheReadTokens / totalPromptTokens : provider === 'claude' ? null : 0,
    },
    ...(billing ? { billing } : {}),
    costByType,
    models: modelList,
    daily: Array.from(dailyMap.entries()).map(([date, bucket]) => ({
      date,
      totalTokens: bucket.totalTokens,
      byModel: bucket.byModel,
      byModelCostUsd: bucket.byModelCostUsd,
      ...(billing ? { byModelAgentMessages: bucket.byModelAgentMessages, byModelCredits: bucket.byModelCredits } : {}),
    })),
  };

  applyCostMode(report, costs, unpricedModels, coverage);
  if (provider === 'devin' && costByType.cacheWriteTokens) {
    report.note += ' Claude cache writes without a reported retention period use the lower 5-minute rate.';
  }
  if (provider === 'deepseek') {
    report.note += ' API estimates use official DeepSeek API prices, including cache discounts and weekday UTC peak hours excluding Chinese public holidays. Background requests without reported usage are excluded.';
  }

  claudeUsageReportCache.set(cacheKey, {
    version: claudeUsageReportDataVersion, checkedAt: Date.now(),
    dayStart: todayStart,
    report,
  });

  return report;
}

export function getAgentUsageReport(
  provider: AgentProvider,
  days: ClaudeUsageRangeDays = 30
): ClaudeUsageReport {
  if (provider === 'codex') {
    return getCodexUsageReport(days);
  }
  if (provider === 'opencode') {
    return getOpencodeUsageReport(days);
  }
  return getClaudeProtocolUsageReport(provider, days);
}

export function getCodexUsageReport(days: ClaudeUsageRangeDays = 30): ClaudeUsageReport {
  const safeDays: ClaudeUsageRangeDays = days === 7 || days === 90 || days === 365 ? days : 30;
  const now = Date.now();
  const todayStart = startOfLocalDay(now);
  const rangeStart = startOfLocalDayBefore(todayStart, safeDays - 1);
  const cached = codexUsageReportCache.get(safeDays);
  const valid = cached && cached.version === codexUsageReportDataVersion && cached.dayStart === todayStart;
  if (valid && now >= cached.checkedAt && now - cached.checkedAt < USAGE_RECHECK_MS) {
    return cached.report;
  }

  const report = createEmptyUsageReport(
    safeDays,
    'estimated',
    `Estimate at standard API prices (verified ${CODEX_API_PRICING_VERIFIED_AT}, GPT-6.3 Astra ${ASTRA_63_PRICING_VERIFIED_AT}), including cache reads, 30-minute cache writes and per-request long-context rates. Excludes tool fees, service tier adjustments and regional surcharges. Subscription charges may differ.`
  );
  report.costBasis = 'api-standard';
  const dailyMap = new Map<string, {
    totalTokens: number;
    byModel: Record<string, number>;
    byModelCostUsd: Record<string, number>;
  }>();

  for (const dateKey of listLocalDateKeys(rangeStart, safeDays)) {
    dailyMap.set(dateKey, { totalTokens: 0, byModel: {}, byModelCostUsd: {} });
  }

  const sessionRows = getDb().prepare(`
    SELECT id AS session_id, codex_session_id AS codex_session_id, model AS session_model
    FROM sessions
    WHERE provider = 'codex'
      AND codex_session_id IS NOT NULL
      AND codex_session_id != ''
  `).all() as CodexSessionUsageRow[];

  if (sessionRows.length === 0) {
    report.daily = Array.from(dailyMap.entries()).map(([date, bucket]) => ({
      date,
      totalTokens: bucket.totalTokens,
      byModel: bucket.byModel,
      byModelCostUsd: bucket.byModelCostUsd,
    }));
    codexUsageReportCache.set(safeDays, {
      version: codexUsageReportDataVersion,
      dayStart: todayStart,
      checkedAt: now,
      signature: '',
      report,
    });
    return report;
  }

  const rowsByThread = new Map<string, { sessionId: string; sessionModel: string | null }>();
  for (const row of sessionRows) {
    if (!rowsByThread.has(row.codex_session_id)) {
      rowsByThread.set(row.codex_session_id, {
        sessionId: row.session_id,
        sessionModel: row.session_model,
      });
    }
  }

  const { threads, signature } = readCodexUsageThreads(rowsByThread.keys());
  if (valid && signature === cached.signature) {
    cached.checkedAt = now;
    return cached.report;
  }
  let skipped = 0;
  let retryRead = false;
  const seenPaths = new Set<string>();
  const modelSummaries = new Map<string, ClaudeUsageModelSummary>();
  const modelSessions = new Map<string, Set<string>>();
  const sessionsWithUsage = new Set<string>();

  let reportedTokens = 0;
  let estimatedTokens = 0;
  const unpricedByModel = new Map<string, number>();

  for (const [threadId, { rootId, rolloutPath, model }] of threads) {
    const sessionMeta = rowsByThread.get(rootId)!;
    const isRoot = threadId === rootId;
    if (!rolloutPath || seenPaths.has(rolloutPath)) {
      skipped++;
      continue;
    }

    // Child models are independent of the task's selected model.
    const fallbackModel = (isRoot && sessionMeta.sessionModel) || model || 'Unknown';
    const usage = parseCodexRolloutUsage({
      threadId,
      rolloutPath,
      fallbackModel,
      rangeStart,
      dailyMap,
      modelSummaries,
      modelSessions,
      sessionId: sessionMeta.sessionId,
      // A root's result belongs to its own turn. Never replay its USD window
      // once per child just because their requests overlap in time.
      reportedCosts: isRoot ? readCodexReportedCosts(sessionMeta.sessionId) : [],
      costByType: report.costByType!,
    });

    if (!usage) {
      retryRead = true;
      skipped++;
      continue;
    }
    seenPaths.add(rolloutPath);
    if (usage.totalTokens <= 0 && usage.totalCostUsd <= 0) {
      continue;
    }

    reportedTokens += usage.reportedTokens;
    estimatedTokens += usage.estimatedTokens;
    for (const [model, tokens] of usage.unpricedByModel) unpricedByModel.set(model, (unpricedByModel.get(model) || 0) + tokens);
    report.totals.inputTokens += usage.inputTokens;
    report.totals.outputTokens += usage.outputTokens;
    report.totals.totalTokens += usage.totalTokens;
    report.totals.totalCostUsd += usage.totalCostUsd;
    report.totals.cacheReadTokens += usage.cacheReadTokens;
    sessionsWithUsage.add(sessionMeta.sessionId);
  }

  report.models = Array.from(modelSummaries.values())
    .map((summary) => ({
      ...summary,
      sessionCount: modelSessions.get(summary.model)?.size || 0,
    }))
    .sort((left, right) =>
      right.totalTokens - left.totalTokens ||
      right.totalCostUsd - left.totalCostUsd ||
      left.model.localeCompare(right.model)
    );

  report.daily = Array.from(dailyMap.entries()).map(([date, bucket]) => ({
    date,
    totalTokens: bucket.totalTokens,
    byModel: bucket.byModel,
    byModelCostUsd: bucket.byModelCostUsd,
  }));
  report.totals.sessionCount = sessionsWithUsage.size;
  const unpricedModels = report.models.filter(model => (unpricedByModel.get(model.model) || 0) > 0).map(model => model.model);
  const unpricedTokens = [...unpricedByModel.values()].reduce((sum, tokens) => sum + tokens, 0);
  const pricedTokens = reportedTokens + estimatedTokens;
  report.costCoverage = { pricedTokens, unpricedTokens, unpricedModels };
  report.costMode = unpricedTokens > 0 ? pricedTokens > 0 ? 'partial' : 'unavailable'
    : reportedTokens > 0 && estimatedTokens === 0 ? 'actual' : 'estimated';
  if (reportedTokens > 0) {
    report.costBasis = estimatedTokens > 0 || unpricedTokens > 0 ? 'reported-and-api' : undefined;
    report.note = `Agent-reported amounts are used where available. ${report.note}`;
  }
  if (unpricedTokens > 0) {
    report.note += ` Models without configured API prices are excluded: ${unpricedModels.join(', ')}.`;
  }
  if (skipped) report.note += ` Usage may be incomplete: ${skipped} thread(s) without a readable, distinct rollout.`;
  report.totals.cacheHitRate =
    report.totals.inputTokens > 0 ? report.totals.cacheReadTokens / report.totals.inputTokens : 0;

  codexUsageReportCache.set(safeDays, {
    version: codexUsageReportDataVersion,
    dayStart: todayStart,
    checkedAt: now,
    signature: retryRead ? '' : signature,
    report,
  });

  return report;
}

export function getOpencodeUsageReport(days: ClaudeUsageRangeDays = 30): ClaudeUsageReport {
  const safeDays: ClaudeUsageRangeDays = days === 7 || days === 90 || days === 365 ? days : 30;
  const todayStart = startOfLocalDay(Date.now());
  const rangeStart = startOfLocalDayBefore(todayStart, safeDays - 1);
  const cached = opencodeUsageReportCache.get(safeDays);
  if (cached && cached.version === opencodeUsageReportDataVersion && cached.dayStart === todayStart && Date.now() - cached.checkedAt < USAGE_RECHECK_MS) {
    return cached.report;
  }

  const report = createEmptyUsageReport(
    safeDays,
    'actual',
    'Only includes OpenCode sessions launched from Aegis.'
  );
  const dailyMap = new Map<string, {
    totalTokens: number;
    byModel: Record<string, number>;
    byModelCostUsd: Record<string, number>;
  }>();

  for (const dateKey of listLocalDateKeys(rangeStart, safeDays)) {
    dailyMap.set(dateKey, { totalTokens: 0, byModel: {}, byModelCostUsd: {} });
  }

  const sessionRows = getDb().prepare(`
    SELECT id AS session_id, opencode_session_id AS opencode_session_id, model AS session_model
    FROM sessions
    WHERE provider = 'opencode'
      AND opencode_session_id IS NOT NULL
      AND opencode_session_id != ''
  `).all() as OpencodeSessionUsageRow[];

  if (sessionRows.length === 0) {
    report.daily = Array.from(dailyMap.entries()).map(([date, bucket]) => ({
      date,
      totalTokens: bucket.totalTokens,
      byModel: bucket.byModel,
      byModelCostUsd: bucket.byModelCostUsd,
    }));
    opencodeUsageReportCache.set(safeDays, {
      version: opencodeUsageReportDataVersion, checkedAt: Date.now(),
      dayStart: todayStart,
      report,
    });
    return report;
  }

  const rowsByOpencodeSession = new Map<string, { sessionId: string; sessionModel: string | null }>();
  for (const row of sessionRows) {
    if (!rowsByOpencodeSession.has(row.opencode_session_id)) {
      rowsByOpencodeSession.set(row.opencode_session_id, {
        sessionId: row.session_id,
        sessionModel: row.session_model,
      });
    }
  }

  const usageRows = readOpencodeAssistantUsageRows(Array.from(rowsByOpencodeSession.keys()), rangeStart);
  const modelSummaries = new Map<string, ClaudeUsageModelSummary>();
  const modelSessions = new Map<string, Set<string>>();
  const sessionsWithUsage = new Set<string>();
  let totalCacheWriteTokens = 0;
  const coverage: Coverage = { pricedTokens: 0, unpricedTokens: 0, unpricedModels: [] };
  const costs = emptyCostDetails();
  const unpricedModels = new Set<string>();

  for (const row of usageRows) {
    const sessionMeta = rowsByOpencodeSession.get(row.session_id);
    if (!sessionMeta) {
      continue;
    }

    const model = row.model_id || sessionMeta.sessionModel || 'Unknown';
    const inputTokens = toNumber(row.input_tokens);
    const outputTokens = toNumber(row.output_tokens);
    const cacheReadTokens = toNumber(row.cache_read_tokens);
    const cacheWriteTokens = toNumber(row.cache_write_tokens);
    const prompt = inputTokens + cacheReadTokens + cacheWriteTokens;
    // OpenCode v2 schema/token-usage.ts has disjoint output and reasoning.
    // v1 SDKs differ: only add separate reasoning when tokens.total proves it.
    const reasoning = toNumber(row.reasoning_tokens);
    const billedOutput = outputTokens + (row.v2 || row.native_total === prompt + outputTokens + reasoning ? reasoning : 0);
    const totalTokens = prompt + billedOutput;
    const typedUsage: Usage = { input_tokens: inputTokens, output_tokens: billedOutput,
      cache_read_input_tokens: cacheReadTokens, cache_creation_input_tokens: cacheWriteTokens };
    const step = emptyCostDetails();
    addAgentCost(step, 'opencode', model, typedUsage, row.total_cost_usd, row.created_at);
    const totalCostUsd = step.reportedUsd + step.estimatedUsd;

    if (totalTokens <= 0 && totalCostUsd <= 0 && cacheReadTokens <= 0 && cacheWriteTokens <= 0) {
      continue;
    }

    for (const key of Object.keys(costs) as Array<keyof typeof costs>) costs[key] += step[key] ?? 0;
    if (step.unpricedCount) unpricedModels.add(model);
    countCoverage(coverage, totalTokens, step);
    addCostByType(report.costByType!, usageTokenParts('opencode', typedUsage), totalCostUsd,
      apiCostWeights('opencode', model, typedUsage, row.created_at));
    const summary = modelSummaries.get(model) || emptyModelSummary(model);
    summary.inputTokens += inputTokens;
    summary.outputTokens += outputTokens;
    summary.totalTokens += totalTokens;
    summary.totalCostUsd += totalCostUsd;
    summary.cacheReadTokens += cacheReadTokens;
    summary.cacheInputTokens = (summary.cacheInputTokens ?? 0) + prompt;
    modelSummaries.set(model, summary);

    if (!modelSessions.has(model)) {
      modelSessions.set(model, new Set());
    }
    modelSessions.get(model)!.add(sessionMeta.sessionId);

    const dateKey = formatDateKey(row.created_at);
    const dayBucket = dailyMap.get(dateKey);
    if (dayBucket) {
      dayBucket.totalTokens += totalTokens;
      dayBucket.byModel[model] = (dayBucket.byModel[model] || 0) + totalTokens;
      dayBucket.byModelCostUsd[model] = (dayBucket.byModelCostUsd[model] || 0) + totalCostUsd;
    }

    report.totals.inputTokens += inputTokens;
    report.totals.outputTokens += outputTokens;
    report.totals.totalTokens += totalTokens;
    report.totals.totalCostUsd += totalCostUsd;
    report.totals.cacheReadTokens += cacheReadTokens;
    totalCacheWriteTokens += cacheWriteTokens;
    sessionsWithUsage.add(sessionMeta.sessionId);
  }

  report.models = Array.from(modelSummaries.values())
    .map((summary) => ({
      ...summary,
      sessionCount: modelSessions.get(summary.model)?.size || 0,
    }))
    .sort((left, right) =>
      right.totalTokens - left.totalTokens ||
      right.totalCostUsd - left.totalCostUsd ||
      left.model.localeCompare(right.model)
    );

  report.daily = Array.from(dailyMap.entries()).map(([date, bucket]) => ({
    date,
    totalTokens: bucket.totalTokens,
    byModel: bucket.byModel,
    byModelCostUsd: bucket.byModelCostUsd,
  }));
  report.totals.sessionCount = sessionsWithUsage.size;
  const cacheDenominator = report.totals.inputTokens + report.totals.cacheReadTokens + totalCacheWriteTokens;
  report.totals.cacheHitRate = cacheDenominator > 0 ? report.totals.cacheReadTokens / cacheDenominator : 0;

  applyCostMode(report, costs, unpricedModels, coverage);

  opencodeUsageReportCache.set(safeDays, {
    version: opencodeUsageReportDataVersion, checkedAt: Date.now(),
    dayStart: todayStart,
    report,
  });

  return report;
}

function hiddenMainBotHandoffMessageIds(sessionId: string): Set<string> {
  const rows = getDb()
    .prepare(`
      SELECT id, message_type, data, created_at
      FROM messages
      WHERE session_id = ? AND message_type IS NOT 'usage_record'
      ORDER BY COALESCE(sort_key, created_at) ASC, created_at ASC, rowid ASC
    `)
    .all(sessionId) as Array<{
      id: string;
      message_type: string | null;
      data: string;
      created_at: number;
    }>;
  const hidden = new Set<string>();
  let skipping = false;
  for (const row of rows) {
    if (
      row.message_type === 'user_prompt' ||
      row.message_type === 'system' ||
      row.message_type === null
    ) {
      const message = decodeStoredMessageRow(row);
      if (isMainBotHandoffPromptMessage(message)) {
        skipping = true;
        hidden.add(row.id);
        continue;
      }
      if (
        skipping &&
        (message.type === 'user_prompt' ||
          (message.type === 'system' && message.subtype === 'context_refreshed'))
      ) {
        skipping = false;
        continue;
      }
    }
    if (skipping) {
      hidden.add(row.id);
    }
  }
  return hidden;
}

export function searchChatMessages(query: string, limit = 60): ChatSessionSearchResult[] {
  const normalizedQuery = query.trim().toLowerCase();
  if (!normalizedQuery) {
    return [];
  }

  const safeLimit = Math.max(1, Math.min(200, Math.trunc(limit || 60)));
  const rows = getDb().prepare(`
    SELECT
      m.id AS message_id,
      m.data AS data,
      m.message_type AS message_type,
      m.created_at AS created_at,
      m.session_id AS session_id,
      s.title AS session_title,
      s.session_origin AS session_origin,
      s.session_role AS session_role,
      s.cwd AS session_cwd,
      s.updated_at AS session_updated_at
    FROM search_index si
    INNER JOIN messages m ON m.id = si.message_id
    INNER JOIN sessions s ON s.id = m.session_id
    WHERE lower(si.text) LIKE ?
    ORDER BY m.created_at DESC
    LIMIT ?
  `).all(`%${normalizedQuery}%`, safeLimit * 8) as Array<{
    message_id: string;
    data: string;
    message_type: string | null;
    created_at: number;
    session_id: string;
    session_title: string;
    session_origin: SessionSource | null;
    session_role: string | null;
    session_cwd: string | null;
    session_updated_at: number;
  }>;

  const grouped = new Map<string, ChatSessionSearchResult>();
  let hiddenMainBotIds: Map<string, Set<string>> | null = null;

  for (const row of rows) {
    try {
      if (row.message_type !== 'user_prompt' && row.message_type !== 'assistant') {
        continue;
      }

      if (row.session_role === MAIN_BOT_ROLE) {
        hiddenMainBotIds ??= new Map();
        let hidden = hiddenMainBotIds.get(row.session_id);
        if (!hidden) {
          hidden = hiddenMainBotHandoffMessageIds(row.session_id);
          hiddenMainBotIds.set(row.session_id, hidden);
        }
        if (hidden.has(row.message_id)) {
          continue;
        }
      }

      const message = readStoredMessagePayload(row.data, row.created_at);
      const text = extractSearchableMessageText(message).trim();
      if (!text || !text.toLowerCase().includes(normalizedQuery)) {
        continue;
      }

      let entry = grouped.get(row.session_id);
      if (!entry) {
        if (grouped.size >= safeLimit) {
          continue;
        }

        entry = {
          sessionId: row.session_id,
          sessionTitle: row.session_title,
          sessionSource: row.session_origin || 'aegis',
          sessionCwd: row.session_cwd || undefined,
          sessionUpdatedAt: row.session_updated_at,
          matchCount: 0,
          matches: [],
        };
        grouped.set(row.session_id, entry);
      }

      entry.matchCount += 1;
      if (entry.matches.length < 3) {
        const messageType = message.type === 'assistant' ? 'assistant' : 'user_prompt';
        entry.matches.push({
          snippet: buildSearchSnippet(text, normalizedQuery),
          messageType,
          createdAt: row.created_at,
        });
      }
    } catch {
      continue;
    }
  }

  return Array.from(grouped.values()).sort((left, right) => {
    const leftLatest = left.matches[0]?.createdAt || left.sessionUpdatedAt || 0;
    const rightLatest = right.matches[0]?.createdAt || right.sessionUpdatedAt || 0;
    return rightLatest - leftLatest;
  });
}

/** A folder made for a chat stays a chat: anything else started there joins it. */
export function isChatFolder(cwd: string): boolean {
  return Boolean(getDb().prepare('SELECT 1 FROM sessions WHERE is_chat = 1 AND cwd = ? LIMIT 1').get(cwd));
}

// 获取最近使用的工作目录
export function listRecentCwds(limit: number = 8): string[] {
  // 限制范围 1-20
  const safeLimit = Math.max(1, Math.min(20, limit));

  // A chat's folder is not a project to offer.
  const stmt = getDb().prepare(`
    SELECT DISTINCT cwd FROM sessions
    WHERE cwd IS NOT NULL AND cwd != '' AND COALESCE(is_chat, 0) = 0
    ORDER BY updated_at DESC
    LIMIT ?
  `);
  const rows = stmt.all(safeLimit) as { cwd: string }[];
  return rows.map((row) => row.cwd);
}

/** Every project folder the user has: never a chat's folder, a worktree or a hidden run's copy. */
export function listProjects(): string[] {
  const rows = getDb().prepare(`
    SELECT COALESCE(NULLIF(project_cwd, ''), cwd) AS folder, MAX(updated_at) AS latest FROM sessions
    WHERE COALESCE(NULLIF(project_cwd, ''), cwd) IS NOT NULL
      AND COALESCE(NULLIF(project_cwd, ''), cwd) != ''
      AND COALESCE(is_chat, 0) = 0
      AND COALESCE(hidden_from_threads, 0) = 0
    GROUP BY folder
    ORDER BY latest DESC
  `).all() as { folder: string }[];
  return rows.map((row) => row.folder).filter((folder) => !folder.includes('/.worktrees/'));
}

/** The session holding a role ('main': the main bot's conversation), if one was made. */
export function findSessionByRole(role: 'main'): SessionRow | undefined {
  return getDb().prepare('SELECT * FROM sessions WHERE session_role = ? ORDER BY created_at ASC LIMIT 1').get(role) as SessionRow | undefined;
}

export function setSessionRole(sessionId: string, role: 'main' | null): void {
  getDb().prepare('UPDATE sessions SET session_role = ? WHERE id = ?').run(role, sessionId);
}

// 关闭数据库
export function close(): void {
  if (db) {
    db.close();
    db = null;
  }
  // Belongs to the database that was open; the next one has its own kept copy.
  devinOwnRequestCache.clear();
}
