import type { BotResult, PersonBotTaskDraft } from '../../../shared/bots';
import { parseGoalInput } from '../../../shared/session-goal';
import type { SessionStartPayload } from '../../../shared/types';
import type { BotService } from './service';

interface PersonTaskHost {
  options(sessionId: string): Partial<SessionStartPayload> | null;
  localProject(path: string): boolean;
  start(payload: SessionStartPayload, onCreated: (id: string) => void): Promise<string | null>;
  discardUnstarted(sessionId: string): void;
}

/** A confirmed brief from My Tasks. Identity, agent and instructions are all resolved locally. */
export async function startPersonBotTask(
  service: Pick<BotService, 'list' | 'taskContext' | 'assignTask'>,
  draft: PersonBotTaskDraft,
  host: PersonTaskHost,
): Promise<BotResult<{ sessionId: string }>> {
  const prompt = typeof draft?.prompt === 'string' ? draft.prompt.trim() : '';
  if (!prompt) return { ok: false, error: 'Describe the task first.' };
  const bot = service.list().find((entry) => entry.id === draft.botId);
  const options = bot && host.options(bot.sessionId);
  if (!bot || !options?.provider) return { ok: false, error: 'This bot is no longer available.' };
  // Goal commands are sent verbatim on these providers, bypassing the bot context.
  if ((options.provider === 'claude' || options.provider === 'kimi') && parseGoalInput(prompt, false).isGoal) {
    return { ok: false, error: 'Describe the task without the /goal command.' };
  }
  if (draft.project !== null && (typeof draft.project !== 'string' || !draft.project.trim())) {
    return { ok: false, error: 'Invalid task context.' };
  }
  // The view supplies a hint, not a required field. A folder can disappear
  // between opening the dialog and confirming the task.
  const project = draft.project && host.localProject(draft.project) ? draft.project : null;
  const context = service.taskContext(bot.id);
  if (!context) return { ok: false, error: 'This bot is no longer available.' };
  const guidance = project ? '' :
    '\n\n<aegis_task>No project is attached. If the work requires a project and the brief does not identify it clearly, ask the person which one to use before working in a repository.</aegis_task>';
  const sessionId = await host.start({
    ...options,
    title: prompt.split('\n')[0].slice(0, 80),
    prompt,
    effectivePrompt: prompt + context + guidance,
    cwd: project ?? undefined,
    projectCwd: project ?? undefined,
    chat: !project,
  }, (id) => {
    // Before the first status broadcast and runner launch. The bot could
    // have been removed while the session's context was being prepared.
    const assignment = service.assignTask(bot.id, id, 'person');
    if (!assignment.ok) {
      host.discardUnstarted(id);
      throw new Error(assignment.error);
    }
  });
  return sessionId ? { ok: true, sessionId } : { ok: false, error: 'The task could not start.' };
}
