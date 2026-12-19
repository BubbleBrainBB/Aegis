// Task states on the phone: the desktop window works out where each task
// stands (src/ui/utils/task-state.ts) and tells the main process, which sends
// it with the session list.
import { REMOTE_TASK_STATES, type RemoteTaskState } from "./protocol";

const KNOWN: ReadonlySet<string> = new Set(REMOTE_TASK_STATES);
/** More tasks than a profile holds; a longer report is not from the app. */
const MAX_TASKS = 20_000;

/** What the window reported, with anything that is not a task's state dropped. */
export function parseTaskStates(value: unknown): Map<string, RemoteTaskState> {
  const states = new Map<string, RemoteTaskState>();
  if (!value || typeof value !== "object" || Array.isArray(value)) return states;
  for (const [id, state] of Object.entries(value).slice(0, MAX_TASKS)) {
    if (id.length <= 200 && typeof state === "string" && KNOWN.has(state)) states.set(id, state as RemoteTaskState);
  }
  return states;
}

export function sameTaskStates(left: ReadonlyMap<string, RemoteTaskState>, right: ReadonlyMap<string, RemoteTaskState>): boolean {
  if (left.size !== right.size) return false;
  for (const [id, state] of left) if (right.get(id) !== state) return false;
  return true;
}
