// Starting a session for the main bot.

import type { RemoteTaskSettings } from '../../../shared/remote/protocol';
import { REMOTE_PERMISSION_MODES } from '../../../shared/remote/agent-catalog';
import { resolveAgent } from '../../feishu/agent-settings';
import { botEffortField } from '../../../shared/bots';
import { withoutLevels } from '../bots/defaults';
import { REMOTE_EFFORT_PROVIDERS } from '../../remote/task-payload';

/**
 * The agent fields of a task the bot starts on this Mac: the model, permission
 * mode and effort the composer would start that agent with, the model the bot
 * named winning. `usualModel`: the work it goes on with ran on the agent's
 * usual model, so the composer's model is left out too and the agent picks.
 */
export function localStartSettings(
  provider: string,
  model: string | undefined,
  usualModel: boolean,
  desktop: Record<string, string>,
  effort?: string,
): ReturnType<typeof resolveAgent>['payload'] {
  const { payload } = resolveAgent({ provider, ...(model ? { model } : {}) }, desktop);
  let settings = payload;
  if (usualModel && !model) {
    // The level the composer keeps was for its model (Kimi's thinking too): the agent's own goes with its usual one.
    settings = withoutLevels(payload);
    delete settings.model;
  }
  // The level the bot doing the task was set to, in place of the composer's.
  const field = effort ? botEffortField(provider) : null;
  return field ? ({ ...settings, [field]: effort } as typeof payload) : settings;
}

/**
 * What a task the bot starts on another Mac runs with: the model the bot named,
 * and the permission mode this Mac's composer would start that agent with, as a
 * task started here gets. Without the mode that Mac starts the agent on its own
 * default, which asks before every command however the composer here is set.
 * Never plan: a dispatched task does the work. Model and effort are that Mac's
 * own unless the bot named a model: its catalog is not this one's.
 */
export function remoteStartSettings(
  provider: string,
  model: string | undefined,
  desktop: Record<string, string>,
  effort?: string,
): RemoteTaskSettings | undefined {
  const preferred = resolveAgent({ provider }, desktop).permissionMode;
  const modes: Record<string, string[]> = REMOTE_PERMISSION_MODES;
  // (Where plan is one of the agent's listed modes it is the composer's pick like any other, as it is for a task here.)
  const permissionMode = preferred && modes[provider]?.includes(preferred) ? preferred : undefined;
  // The agents whose level another Mac reads from a new task (remote/task-payload.ts); it checks the
  // level against its own catalog for that model. The rest start there at their own level.
  const level = effort && REMOTE_EFFORT_PROVIDERS.has(provider) ? effort : undefined;
  if (!model && !permissionMode && !level) return undefined;
  return { ...(model ? { model } : {}), ...(permissionMode ? { permissionMode } : {}), ...(level ? { effort: level } : {}) };
}

/** What the bot reads as the report of a task whose agent never started. */
export const STARTUP_FAILED = 'Its agent could not start, so it did no work. That agent may need setting up under Settings > Providers; the work can go to another agent.';

/**
 * Start a session for the bot. The answer is the session's id as soon as it
 * exists, and the agent's startup follows. A startup that fails after that
 * ends no turn, and the bot waits on the task by then: `failed` hears of it,
 * so the bot gets a report instead of waiting until the app starts again.
 */
export function startTaskSession(
  start: (onCreated: (sessionId: string) => void) => Promise<string | null>,
  failed: (sessionId: string, error: string) => void,
): Promise<string | null> {
  return new Promise<string | null>((resolve, reject) => {
    let created: string | null = null;
    start((sessionId) => {
      created = sessionId;
      resolve(sessionId);
    }).then(
      (sessionId) => {
        if (created && !sessionId) failed(created, STARTUP_FAILED);
        resolve(sessionId);
      },
      (failure) => {
        if (created) failed(created, `${STARTUP_FAILED} (${failure instanceof Error ? failure.message : String(failure)})`);
        reject(failure);
      },
    );
  });
}
