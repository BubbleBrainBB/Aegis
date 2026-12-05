import * as sessions from './session-store';
import {
  DEFAULT_WORKSPACE_CHANNEL_ID,
  type AgentProvider,
  type AutomationDefinition,
  type SessionStartPayload,
} from '../../shared/types';

type AutomationSessionStarter = (payload: SessionStartPayload, onCreated?: (sessionId: string) => void) => Promise<string | null>;
type AutomationChangeEmitter = () => void;

/**
 * What a bot brings to an automation it runs: the agent and model of its own
 * conversation, its folder, what its agent reads besides the prompt (who the
 * bot is, its notes, its earlier tasks), and the run becoming a task of its.
 */
export interface AutomationBotRun {
  options: Partial<SessionStartPayload>;
  folder: string;
  context: string;
  assign(sessionId: string): void;
}

/** The bot of an automation a bot runs, or why it cannot run now. */
type AutomationBotResolver = (automation: AutomationDefinition) => AutomationBotRun | { error: string };

const DEFAULT_POLL_INTERVAL_MS = 30_000;
const MAX_DUE_PER_TICK = 4;

function formatRunTitle(automation: AutomationDefinition, now = Date.now()): string {
  const timestamp = new Date(now)
    .toLocaleString(undefined, {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    })
    .replace(',', '');
  return `[Automation] ${automation.name} - ${timestamp}`;
}

/** Nobody is there to approve anything while a run goes: each agent runs in the mode that does not ask. */
function unattendedModes(
  provider: AgentProvider,
  runtime?: AutomationDefinition['runtime']
): Partial<SessionStartPayload> {
  if (provider === 'claude') return { claudeAccessMode: 'bypassPermissions', claudeExecutionMode: 'execute' };
  if (provider === 'codex') {
    return {
      codexExecutionMode: 'execute',
      codexPermissionMode: 'fullAccess',
      ...(runtime ? { codexReasoningEffort: runtime.codexReasoningEffort || undefined, codexFastMode: runtime.codexFastMode === true } : {}),
    };
  }
  if (provider === 'kimi') return { kimiPermissionMode: 'yolo' };
  if (provider === 'opencode') return { opencodePermissionMode: 'fullAccess' };
  return {};
}

function buildAutomationSessionPayload(
  automation: AutomationDefinition,
  runId: string
): SessionStartPayload {
  const provider = automation.runtime.provider;
  return {
    title: formatRunTitle(automation),
    prompt: automation.prompt,
    cwd: automation.projectCwd,
    projectCwd: automation.projectCwd,
    provider,
    model: automation.runtime.model || undefined,
    ...unattendedModes(provider, automation.runtime),
    hiddenFromThreads: false,
    channelId: DEFAULT_WORKSPACE_CHANNEL_ID,
    automationRunId: runId,
    skipTitleGeneration: true,
  };
}

/**
 * A run a bot does: a task of its own, on the bot's agent, named after the
 * automation. It starts in the bot's own folder and belongs to no project,
 * since the prompt says where the work is.
 */
function buildBotRunPayload(automation: AutomationDefinition, runId: string, bot: AutomationBotRun): SessionStartPayload {
  const provider = (bot.options.provider || 'claude') as AgentProvider;
  return {
    ...bot.options,
    ...unattendedModes(provider),
    provider,
    title: automation.name,
    prompt: automation.prompt,
    effectivePrompt: automation.prompt + bot.context,
    cwd: bot.folder,
    projectCwd: null,
    chat: true,
    envMode: 'local',
    hiddenFromThreads: false,
    automationRunId: runId,
    skipTitleGeneration: true,
    // Listed for the person, who is doing something else: it does not take the window over.
    background: true,
  };
}

export class AutomationScheduler {
  private timer: NodeJS.Timeout | null = null;
  private runningAutomationIds = new Set<string>();

  constructor(
    private readonly startSession: AutomationSessionStarter,
    private readonly emitChanged: AutomationChangeEmitter,
    private readonly botRun: AutomationBotResolver,
    private readonly pollIntervalMs = DEFAULT_POLL_INTERVAL_MS
  ) {}

  start(): void {
    if (this.timer) return;
    // A run cut off when the app closed would read as running for good, and keep its automation from ever being due.
    if (sessions.closeInterruptedAutomationRuns() > 0) this.emitChanged();
    this.timer = setInterval(() => {
      void this.tick();
    }, this.pollIntervalMs);
    void this.tick();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.runningAutomationIds.clear();
  }

  async runNow(automationId: string): Promise<{ ok: boolean; sessionId?: string; message?: string }> {
    const automation = sessions.getAutomation(automationId);
    if (!automation) {
      return { ok: false, message: 'Automation was not found.' };
    }
    return this.startAutomationRun(automation);
  }

  private async tick(): Promise<void> {
    // 调度不依赖窗口存活：broadcast 层自己会在窗口销毁时静默跳过。
    const due = sessions.listDueAutomations(Date.now(), MAX_DUE_PER_TICK);
    for (const automation of due) {
      if (this.runningAutomationIds.has(automation.id)) {
        continue;
      }
      void this.startAutomationRun(automation);
    }
  }

  private async startAutomationRun(
    automation: AutomationDefinition
  ): Promise<{ ok: boolean; sessionId?: string; message?: string }> {
    if (this.runningAutomationIds.has(automation.id)) {
      return { ok: false, message: 'Automation is already running.' };
    }
    if (sessions.hasRunningAutomationRun(automation.id)) {
      return { ok: false, message: 'Automation is already running.' };
    }
    this.runningAutomationIds.add(automation.id);
    const run = sessions.createAutomationRun(automation.id);
    this.emitChanged();

    try {
      const bot = automation.botId ? this.botRun(automation) : null;
      if (bot && 'error' in bot) {
        sessions.finishAutomationRun(run.id, 'failed', bot.error);
        this.emitChanged();
        return { ok: false, message: bot.error };
      }
      const sessionId = bot
        ? // The task is the bot's as soon as it exists, before its agent has said a word.
          await this.startSession(buildBotRunPayload(automation, run.id, bot), (created) => bot.assign(created))
        : await this.startSession(buildAutomationSessionPayload(automation, run.id));
      if (!sessionId) {
        sessions.finishAutomationRun(run.id, 'failed', 'Automation session did not start.');
        this.emitChanged();
        return { ok: false, message: 'Automation session did not start.' };
      }
      sessions.setAutomationRunSession(run.id, sessionId);
      this.emitChanged();
      return { ok: true, sessionId };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      sessions.finishAutomationRun(run.id, 'failed', message);
      this.emitChanged();
      return { ok: false, message };
    } finally {
      this.runningAutomationIds.delete(automation.id);
    }
  }
}
