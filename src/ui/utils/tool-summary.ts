import { isStartWorkflowToolName } from '../../shared/workflow';
import { isShowWidgetToolName, isWidgetGuideToolName, widgetFromToolInput } from '../../shared/widget';
import { isProposeFollowUpToolName, isStartSessionToolName, isWithdrawFollowUpToolName } from '../../shared/follow-up';
import { GET_TASK_TOOL, isMainBotCreateBotToolName, isMainBotLookupToolName, isMainBotNoteWriteToolName, isMainBotTaskActionToolName, LIST_BOTS_TOOL, LIST_HANDED_OUT_TOOL, LIST_PROJECTS_TOOL, LIST_WAITS_TOOL, mainBotToolKind, mainBotWorkflowCalledOff, READ_CONVERSATION_TOOL, READ_MEMORY_TOOL } from '../../shared/main-bot';
import { isReportStatusToolName, TURN_REPORT_OUTCOMES, turnReportLabel, type TurnReportOutcome } from '../../shared/turn-report';

/** The task a main bot call names: the new task's title, or the one it was pointed at. */
const mainBotTaskOf = (input: unknown) => {
  const value = input && typeof input === 'object' ? (input as { title?: unknown; task?: unknown }) : {};
  const name = typeof value.title === 'string' && value.title.trim() ? value.title : value.task;
  return typeof name === 'string' && name.trim() ? name.trim() : 'a task';
};

/** What a wait_for or cancel_wait call names: the wait's own name, or its id. */
const mainBotWaitOf = (input: unknown) => {
  const value = input as { label?: unknown; wait?: unknown } | null;
  return (typeof value?.label === 'string' && value.label.trim()) || (typeof value?.wait === 'string' && value.wait.trim()) || 'something';
};

/** What a main bot lookup read. */
const mainBotNoteOf = (input: unknown) => {
  const name = (input as { name?: unknown } | null)?.name;
  return typeof name === 'string' && name.trim() ? name.trim() : 'a note';
};
const mainBotNoteRemoved = (input: unknown) => (input as { mode?: unknown } | null)?.mode === 'delete';

const mainBotBotOf = (input: unknown) => {
  const value = input as { name?: unknown; role?: unknown } | null;
  const name = typeof value?.name === 'string' && value.name.trim() ? value.name.trim() : 'a bot';
  return typeof value?.role === 'string' && value.role.trim() ? `${name} (${value.role.trim()})` : name;
};

const mainBotLookupOf = (name: string, input: unknown) => {
  const bare = name.replace(/^mcp__.+?__/, '');
  if (bare === LIST_PROJECTS_TOOL) return 'projects';
  if (bare === GET_TASK_TOOL) return mainBotTaskOf(input);
  if (bare === LIST_HANDED_OUT_TOOL) return 'handed-out work';
  if (bare === READ_MEMORY_TOOL) return `note ${mainBotNoteOf(input)}`;
  if (bare === READ_CONVERSATION_TOOL) return 'the conversation';
  if (bare === LIST_WAITS_TOOL) return 'waits';
  if (bare === LIST_BOTS_TOOL) return 'the bots';
  return 'tasks';
};

const followUpTitle = (input: unknown) => {
  const title = (input as { title?: unknown } | null)?.title;
  return typeof title === 'string' && title.trim() ? title.trim() : 'a follow-up task';
};
import { designToolDisplay } from './design-tool-display';
import { pageToolDisplay } from './page-tool-display';
import type { ToolExecutionMetadata } from '../../shared/types';
import type { CanonicalToolKind, ToolStatus } from '../types';
import {
  classifyComputerUseAction,
  formatComputerUseLabel,
  parseMcpToolName,
} from '../../shared/computer-use';

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export function safeJsonStringify(value: unknown, space?: number): string {
  try {
    return JSON.stringify(
      value,
      (_key, v) => (typeof v === 'bigint' ? v.toString() : v),
      space
    );
  } catch {
    try {
      return String(value);
    } catch {
      return '[unserializable]';
    }
  }
}

function getStringField(input: unknown, key: string): string | null {
  if (!isRecord(input)) return null;
  const value = input[key];
  return typeof value === 'string' && value.trim() ? value : null;
}

/** The report_status call as the user reads it: "Needs your answer", "Blocked"... */
function reportedStatus(input: unknown): string {
  const outcome = getStringField(input, 'outcome');
  return outcome && (TURN_REPORT_OUTCOMES as readonly string[]).includes(outcome)
    ? turnReportLabel(outcome as TurnReportOutcome)
    : 'status';
}

function getProviderDisplayTitle(input: unknown): string | null {
  return (
    getStringField(input, '__aegisDisplayTitle') ||
    getStringField(input, 'displayTitle') ||
    getStringField(input, 'toolTitle')
  );
}

export function getToolSummary(name: string, input: unknown): string {
  const providerTitle = getProviderDisplayTitle(input);
  if (providerTitle) {
    return providerTitle;
  }
  // The widget's HTML is no summary; its title is.
  if (isShowWidgetToolName(name)) return widgetFromToolInput(input)?.title || 'Widget';
  if (isWidgetGuideToolName(name)) return 'Widget design guide';
  if (isProposeFollowUpToolName(name)) return `Follow-up: ${followUpTitle(input)}`;
  if (isWithdrawFollowUpToolName(name)) return 'Withdrew a follow-up task';
  if (isStartSessionToolName(name)) return `Sub-session: ${followUpTitle(input)}`;
  if (isMainBotTaskActionToolName(name)) {
    const kind = mainBotToolKind(name);
    if (kind === 'workflow') return `${mainBotWorkflowCalledOff(input) ? 'Called off' : 'Started'} the workflow of ${mainBotTaskOf(input)}`;
    if (kind === 'wait') return `Waiting for ${mainBotWaitOf(input)}`;
    if (kind === 'unwait') return `Called off the wait for ${mainBotWaitOf(input)}`;
    if (kind === 'status') return `Marked ${mainBotTaskOf(input)}`;
    return `${kind === 'start' ? 'Started' : kind === 'stop' ? 'Stopped' : 'Sent to'} ${mainBotTaskOf(input)}`;
  }
  if (isMainBotCreateBotToolName(name)) return `Made bot ${mainBotBotOf(input)}`;
  if (isMainBotLookupToolName(name)) return `Checked ${mainBotLookupOf(name, input)}`;
  if (isMainBotNoteWriteToolName(name)) return `${mainBotNoteRemoved(input) ? 'Removed' : 'Updated'} note ${mainBotNoteOf(input)}`;
  if (isReportStatusToolName(name)) return reportedStatus(input);
  const design = designToolDisplay(name, input, 'success');
  if (design) return design.target;
  const page = pageToolDisplay(name, input, 'success');
  if (page) return page.target;

  switch (name.trim().toLowerCase()) {
    case 'Bash':
    case 'bash':
      return getShellCommand(input) || '';
    case 'read':
    case 'read_image':
    case 'write':
    case 'edit':
    case 'delete':
      return (
        getStringField(input, 'file_path') ||
        getStringField(input, 'path') ||
        getStringField(input, 'filename') ||
        ''
      );
    case 'glob':
    case 'grep':
      return getStringField(input, 'pattern') || '';
    case 'askuserquestion':
    case 'question': {
      if (!isRecord(input)) return '';
      const questions = input.questions;
      if (!Array.isArray(questions) || questions.length === 0) return '';
      const first = questions[0];
      if (!isRecord(first)) return '';
      return getStringField(first, 'question') || '';
    }
    case 'task': {
      const desc = getStringField(input, 'description');
      if (desc) return desc;
      const prompt = getStringField(input, 'prompt');
      return prompt ? prompt.slice(0, 50) : '';
    }
    case 'image_gen':
    case 'image_edit':
    case 'image_to_video':
    case 'reference_to_video':
    case 'imagine':
    case 'imagine-video':
      return getStringField(input, 'prompt') || '';
    default: {
      const json = safeJsonStringify(input);
      return json.length > 80 ? json.slice(0, 80) : json;
    }
  }
}

// ── Readable display ────────────────────────────────────────────────────────
// Humanized "verb + target" rendering for tool calls. Verb conjugates with
// status so the live spinner reads "Reading file.ts" while the completed entry
// reads "Read file.ts".

export interface ReadableToolDisplay {
  verb: string;
  target: string;
}

type VerbPair = readonly [present: string, past: string];

const TOOL_VERBS: Record<string, VerbPair> = {
  Read: ['Reading', 'Read'],
  Write: ['Writing', 'Wrote'],
  Edit: ['Editing', 'Edited'],
  MultiEdit: ['Editing', 'Edited'],
  Delete: ['Deleting', 'Deleted'],
  Glob: ['Finding', 'Found'],
  Grep: ['Searching', 'Searched'],
  WebFetch: ['Fetching', 'Fetched'],
  WebSearch: ['Searching', 'Searched'],
  Task: ['Running', 'Ran'],
  TodoWrite: ['Updating', 'Updated'],
  NotebookEdit: ['Editing', 'Edited'],
  ToolSearch: ['Loading', 'Loaded'],
  job_list: ['Listing', 'Listed'],
  job_kill: ['Stopping', 'Stopped'],
  read: ['Reading', 'Read'],
  read_image: ['Reading image', 'Read image'],
  write: ['Writing', 'Wrote'],
  edit: ['Editing', 'Edited'],
  delete: ['Deleting', 'Deleted'],
  glob: ['Finding', 'Found'],
  grep: ['Searching', 'Searched'],
  web_fetch: ['Fetching', 'Fetched'],
  web_search: ['Searching', 'Searched'],
  task: ['Running', 'Ran'],
  todo_write: ['Updating', 'Updated'],
  image_gen: ['Generating', 'Generated'],
  image_edit: ['Editing', 'Edited'],
  image_to_video: ['Animating', 'Animated'],
  reference_to_video: ['Animating', 'Animated'],
  imagine: ['Generating', 'Generated'],
  'imagine-video': ['Animating', 'Animated'],
};

const SHELL_TOOL_VERBS: Record<string, VerbPair> = {
  cat: ['Reading', 'Read'],
  head: ['Reading', 'Read'],
  tail: ['Reading', 'Read'],
  less: ['Reading', 'Read'],
  more: ['Reading', 'Read'],
  bat: ['Reading', 'Read'],
  ls: ['Listing', 'Listed'],
  tree: ['Listing', 'Listed'],
  grep: ['Searching', 'Searched'],
  rg: ['Searching', 'Searched'],
  ag: ['Searching', 'Searched'],
  find: ['Finding', 'Found'],
  fd: ['Finding', 'Found'],
  rm: ['Removing', 'Removed'],
  mkdir: ['Creating', 'Created'],
  touch: ['Creating', 'Created'],
  cp: ['Copying', 'Copied'],
  mv: ['Moving', 'Moved'],
  curl: ['Fetching', 'Fetched'],
  wget: ['Fetching', 'Fetched'],
};

const GIT_VERBS: Record<string, VerbPair> = {
  status: ['Checking', 'Checked'],
  diff: ['Diffing', 'Diffed'],
  log: ['Reading', 'Read'],
  show: ['Reading', 'Read'],
  add: ['Staging', 'Staged'],
  commit: ['Committing', 'Committed'],
  push: ['Pushing', 'Pushed'],
  pull: ['Pulling', 'Pulled'],
  fetch: ['Fetching', 'Fetched'],
  checkout: ['Switching', 'Switched'],
  switch: ['Switching', 'Switched'],
  branch: ['Listing', 'Listed'],
  merge: ['Merging', 'Merged'],
  rebase: ['Rebasing', 'Rebased'],
  reset: ['Resetting', 'Reset'],
  stash: ['Stashing', 'Stashed'],
  restore: ['Restoring', 'Restored'],
  blame: ['Reading', 'Read'],
};

const DEFAULT_VERB: VerbPair = ['Running', 'Ran'];

function pickVerb(pair: VerbPair, status: ToolStatus): string {
  return status === 'pending' ? pair[0] : pair[1];
}

function truncate(value: string, max: number): string {
  const trimmed = value.trim();
  if (trimmed.length <= max) return trimmed;
  return `${trimmed.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

function lastPathSegment(path: string): string {
  const cleaned = path.replace(/^['"]|['"]$/g, '');
  const parts = cleaned.split('/').filter(Boolean);
  return parts[parts.length - 1] || cleaned;
}

const SHELL_WRAPPER_RE = /^\/?(?:[\w.-]+\/)*(?:bash|sh|zsh|fish|dash)\s+(?:-l\s+)?-l?c\s+(['"])([\s\S]*)\1\s*$/;

function unwrapShellCommand(command: string): string {
  const trimmed = command.trim();
  const match = trimmed.match(SHELL_WRAPPER_RE);
  if (match) {
    return match[2].trim();
  }
  return trimmed;
}

function splitFirstToken(command: string): { head: string; rest: string } {
  const trimmed = command.trim();
  const match = trimmed.match(/^(\S+)(?:\s+([\s\S]*))?$/);
  if (!match) return { head: '', rest: '' };
  return { head: match[1], rest: (match[2] || '').trim() };
}

function firstNonFlagToken(args: string): string | null {
  const tokens = args.split(/\s+/).filter(Boolean);
  for (const token of tokens) {
    if (!token.startsWith('-')) {
      return token.replace(/^['"]|['"]$/g, '');
    }
  }
  return null;
}

function describeBashCommand(command: string, status: ToolStatus): ReadableToolDisplay {
  if (/computer-use\/(?:skills\/)?computer-use\/SKILL\.md|skills\/computer-use\/SKILL\.md/.test(command)) {
    return {
      verb: pickVerb(['Reading', 'Read'], status),
      target: 'Computer Use skill',
    };
  }
  const inner = unwrapShellCommand(command);
  // Strip the suffix after pipes / chains so the verb describes the leading
  // command rather than the full pipeline.
  const firstSegment = inner.split(/\s+&&\s+|\s+\|\|\s+|\s*;\s*|\s*\|\s*/)[0] || inner;
  const { head, rest } = splitFirstToken(firstSegment);

  if (head === 'git') {
    const gitTokens = rest.split(/\s+/).filter(Boolean);
    const subcommand = gitTokens[0] || '';
    const gitVerbs = GIT_VERBS[subcommand];
    const target = `git ${truncate(rest, 40)}`.trim();
    return {
      verb: pickVerb(gitVerbs || DEFAULT_VERB, status),
      target: target || 'git',
    };
  }

  const shellVerbs = SHELL_TOOL_VERBS[head];
  if (shellVerbs) {
    const verb = pickVerb(shellVerbs, status);

    if (head === 'cat' || head === 'head' || head === 'tail' || head === 'less' || head === 'more' || head === 'bat') {
      const file = firstNonFlagToken(rest);
      return { verb, target: file ? lastPathSegment(file) : 'file' };
    }

    if (head === 'ls' || head === 'tree') {
      const dir = firstNonFlagToken(rest);
      return { verb, target: dir || 'directory' };
    }

    if (head === 'grep' || head === 'rg' || head === 'ag') {
      const pattern = firstNonFlagToken(rest);
      return { verb, target: pattern ? `for ${truncate(pattern, 40)}` : 'pattern' };
    }

    if (head === 'find' || head === 'fd') {
      const path = firstNonFlagToken(rest);
      const nameFlag = rest.match(/-name\s+(['"]?)([^'"\s]+)\1/);
      const pattern = nameFlag ? nameFlag[2] : null;
      if (path && pattern) return { verb, target: `${pattern} in ${path}` };
      if (pattern) return { verb, target: pattern };
      if (path) return { verb, target: `in ${path}` };
      return { verb, target: truncate(rest || head, 50) };
    }

    if (head === 'rm' || head === 'mkdir' || head === 'touch') {
      const target = firstNonFlagToken(rest);
      return { verb, target: target || (head === 'mkdir' ? 'directory' : 'file') };
    }

    if (head === 'cp' || head === 'mv') {
      return { verb, target: truncate(rest, 50) };
    }

    if (head === 'curl' || head === 'wget') {
      const urlMatch = rest.match(/https?:\/\/\S+/);
      return { verb, target: urlMatch ? truncate(urlMatch[0], 60) : truncate(rest, 50) };
    }
  }

  // Package managers and language runtimes — keep the full short command.
  if (
    head === 'npm' ||
    head === 'yarn' ||
    head === 'pnpm' ||
    head === 'bun' ||
    head === 'node' ||
    head === 'python' ||
    head === 'python3' ||
    head === 'go' ||
    head === 'cargo' ||
    head === 'make' ||
    head === 'docker' ||
    head === 'kubectl' ||
    head === 'pip' ||
    head === 'pip3' ||
    head === 'tsc' ||
    head === 'deno'
  ) {
    return {
      verb: pickVerb(DEFAULT_VERB, status),
      target: truncate(`${head} ${rest}`.trim(), 60),
    };
  }

  return {
    verb: pickVerb(DEFAULT_VERB, status),
    target: truncate(firstSegment || command, 60),
  };
}

export function getShellCommand(input: unknown): string | null {
  return getStringField(input, 'command') || getStringField(input, 'cmd')
    || getStringField(input, 'shellCommand') || getStringField(input, 'shell_command');
}

export function commandActionLabels(command: string, status: ToolStatus, execution?: ToolExecutionMetadata): string[] {
  return execution?.commandActions?.map(action => {
    if (action.type === 'read') return `${pickVerb(['Reading', 'Read'], status)} ${lastPathSegment(action.name || action.path || 'file')}`;
    if (action.type === 'search' && (action.query || action.path)) {
      const target = action.query ? `for ${truncate(action.query, 40)}` : `in ${action.path}`;
      return `${pickVerb(['Searching', 'Searched'], status)} ${target}`;
    }
    if (action.type === 'listFiles') return `${pickVerb(['Listing', 'Listed'], status)} ${action.path || 'directory'}`;
    return formatReadableToolSummary(describeBashCommand(action.command || command, status));
  }) ?? [];
}

// Native actions describe parts of one shell call, not independent executions.
export function commandTitle(
  command: string, status: ToolStatus, execution: ToolExecutionMetadata | undefined, input: unknown
): string {
  const labels = commandActionLabels(command, status, execution);
  const description = getStringField(input, 'description')?.trim() || getProviderDisplayTitle(input);
  const display = describeBashCommand(command, status);
  const label = labels.length ? truncate(labels.join(' · '), 120) : description || formatReadableToolSummary(display);
  const timeout = execution?.status === 'timedOut' ||
    (execution?.status === 'declined' && execution.approvalReviews?.some(review => review.status === 'timedOut'));
  const prefix = status === 'interrupted' ? 'Stopped' : timeout ? 'Timed out'
    : execution?.status === 'declined' ? 'Denied' : status === 'error' ? 'Failed' : '';
  const plainCommand = !labels.length && !description && display.verb === pickVerb(DEFAULT_VERB, status);
  if (prefix) return plainCommand ? `${prefix} ${display.target}` : `${prefix}: ${label}`;
  if (!execution?.background) return label;
  if (description && !labels.length) return status === 'pending' ? `${label} (background)` : label;
  const background = status === 'pending' ? 'Running in background' : 'Finished background command';
  return plainCommand ? `${background} ${display.target}` : `${background}: ${label}`;
}

// DeepSeek job ids are `<kind>-<hex>`; only shell jobs are commands, the rest
// (workflows, terminal input) stay generic.
function backgroundJobTarget(input: unknown): string {
  return /^(?:bash|pwsh)-/.test(getStringField(input, 'job_id') || '') ? 'background command' : 'background job';
}

export function deriveReadableToolDisplay(
  name: string,
  input: unknown,
  status: ToolStatus
): ReadableToolDisplay {
  const providerTitle = getProviderDisplayTitle(input);
  if (providerTitle) {
    return { verb: '', target: providerTitle };
  }

  if (isShowWidgetToolName(name)) {
    return { verb: status === 'pending' ? 'Drawing' : 'Drew', target: widgetFromToolInput(input)?.title || 'a widget' };
  }
  if (isWidgetGuideToolName(name)) {
    return { verb: status === 'pending' ? 'Reading' : 'Read', target: 'the widget design guide' };
  }
  if (isProposeFollowUpToolName(name)) {
    return { verb: status === 'pending' ? 'Proposing follow-up' : 'Proposed follow-up', target: followUpTitle(input) };
  }
  if (isWithdrawFollowUpToolName(name)) {
    return { verb: status === 'pending' ? 'Withdrawing' : 'Withdrew', target: 'a follow-up task' };
  }
  if (isStartSessionToolName(name)) {
    return { verb: status === 'pending' ? 'Starting session' : 'Started session', target: followUpTitle(input) };
  }
  if (isMainBotTaskActionToolName(name)) {
    const kind = mainBotToolKind(name);
    if (kind === 'workflow') {
      const off = mainBotWorkflowCalledOff(input);
      return { verb: status === 'pending' ? (off ? 'Calling off the workflow of' : 'Starting the workflow of') : off ? 'Called off the workflow of' : 'Started the workflow of', target: mainBotTaskOf(input) };
    }
    if (kind === 'wait') return { verb: status === 'pending' ? 'Setting a wait for' : 'Waiting for', target: mainBotWaitOf(input) };
    if (kind === 'unwait') return { verb: status === 'pending' ? 'Calling off the wait for' : 'Called off the wait for', target: mainBotWaitOf(input) };
    if (kind === 'status') return { verb: status === 'pending' ? 'Marking' : status === 'error' ? 'Could not mark' : 'Marked', target: mainBotTaskOf(input) };
    const verb = kind === 'start'
      ? (status === 'pending' ? 'Starting' : 'Started')
      : kind === 'stop'
        ? (status === 'pending' ? 'Stopping' : 'Stopped')
        : status === 'pending' ? 'Sending to' : 'Sent to';
    return { verb, target: mainBotTaskOf(input) };
  }
  if (isMainBotCreateBotToolName(name)) {
    return { verb: status === 'pending' ? 'Making bot' : status === 'error' ? 'Could not make bot' : 'Made bot', target: mainBotBotOf(input) };
  }
  if (isMainBotLookupToolName(name)) {
    return { verb: status === 'pending' ? 'Checking' : 'Checked', target: mainBotLookupOf(name, input) };
  }
  if (isMainBotNoteWriteToolName(name)) {
    const removed = mainBotNoteRemoved(input);
    return { verb: status === 'pending' ? (removed ? 'Removing note' : 'Updating note') : removed ? 'Removed note' : 'Updated note', target: mainBotNoteOf(input) };
  }
  if (isReportStatusToolName(name)) {
    return { verb: status === 'pending' ? 'Reporting' : 'Reported', target: reportedStatus(input) };
  }
  const design = designToolDisplay(name, input, status);
  if (design) return design;
  const page = pageToolDisplay(name, input, status);
  if (page) return page;

  if (name === 'Bash' || name === 'bash') {
    const command = getShellCommand(input);
    if (command) {
      return describeBashCommand(command, status);
    }
    return { verb: pickVerb(DEFAULT_VERB, status), target: 'command' };
  }

  if (name === 'Read' || name === 'Write' || name === 'Edit' || name === 'Delete' || name === 'MultiEdit'
    || name === 'read' || name === 'write' || name === 'edit' || name === 'delete') {
    const path =
      getStringField(input, 'file_path') ||
      getStringField(input, 'path') ||
      getStringField(input, 'filename') ||
      '';
    const verbs = TOOL_VERBS[name] || DEFAULT_VERB;
    return { verb: pickVerb(verbs, status), target: path ? lastPathSegment(path) : 'file' };
  }

  if (name === 'Glob' || name === 'glob') {
    const pattern = getStringField(input, 'pattern') || '';
    return { verb: pickVerb(TOOL_VERBS.Glob, status), target: pattern || 'pattern' };
  }

  if (name === 'Grep' || name === 'grep') {
    const pattern = getStringField(input, 'pattern') || '';
    return { verb: pickVerb(TOOL_VERBS.Grep, status), target: pattern ? `for ${truncate(pattern, 40)}` : 'pattern' };
  }

  if (name === 'WebFetch' || name === 'web_fetch') {
    const url = getStringField(input, 'url') || '';
    return { verb: pickVerb(TOOL_VERBS.WebFetch, status), target: url ? truncate(url, 60) : 'url' };
  }

  if (name === 'WebSearch' || name === 'web_search') {
    const query = getStringField(input, 'query') || '';
    return { verb: pickVerb(TOOL_VERBS.WebSearch, status), target: query ? truncate(query, 60) : 'query' };
  }

  if (name === 'Task' || name === 'task' || name === 'subagent' || name === 'spawn_agent' || name === 'run_workflow') {
    const desc =
      getStringField(input, 'description') ||
      getStringField(input, 'subagent_type') ||
      getStringField(input, 'prompt') ||
      getStringField(input, 'task') ||
      getStringField(input, 'message') ||
      '';
    return { verb: pickVerb(TOOL_VERBS.Task, status), target: desc ? truncate(desc, 60) : 'subagent task' };
  }

  if (name === 'TodoWrite' || name === 'todo_write') {
    return { verb: pickVerb(TOOL_VERBS.TodoWrite, status), target: 'todo list' };
  }

  if (name === 'NotebookEdit') {
    const path = getStringField(input, 'notebook_path') || getStringField(input, 'path') || '';
    return { verb: pickVerb(TOOL_VERBS.NotebookEdit, status), target: path ? lastPathSegment(path) : 'notebook' };
  }

  if (name === 'AskUserQuestion') {
    const summary = getToolSummary(name, input);
    return { verb: pickVerb(DEFAULT_VERB, status), target: summary ? truncate(summary, 60) : 'question' };
  }

  if (name === 'job_output') {
    const verbs: VerbPair = isRecord(input) && input.wait === true ? ['Waiting for', 'Waited for'] : ['Reading output of', 'Read output of'];
    return { verb: pickVerb(verbs, status), target: backgroundJobTarget(input) };
  }

  if (name === 'job_list') {
    return { verb: pickVerb(TOOL_VERBS.job_list, status), target: 'background jobs' };
  }

  if (name === 'job_kill') {
    return { verb: pickVerb(TOOL_VERBS.job_kill, status), target: backgroundJobTarget(input) };
  }

  const action = classifyComputerUseAction({
    toolName: name,
    app: getStringField(input, 'app'),
    title: getProviderDisplayTitle(input),
  });
  if (action) {
    const mappedStatus =
      status === 'error' ? 'error' : status === 'interrupted' ? 'interrupted' : status === 'success' ? 'success' : 'pending';
    return { verb: '', target: formatComputerUseLabel(action, mappedStatus) };
  }

  // Claude Code's deferred-tool loader: "select:a,b" loads those tools,
  // anything else searches the deferred tool list.
  if (name === 'ToolSearch') {
    const query = getStringField(input, 'query') || '';
    if (query.startsWith('select:')) {
      const tools = query
        .slice('select:'.length)
        .split(',')
        .map((tool) => tool.trim().split('__').pop() || tool.trim())
        .filter(Boolean);
      const target = tools.length ? `${tools.length === 1 ? 'tool' : 'tools'} ${truncate(tools.join(', '), 60)}` : 'tools';
      return { verb: pickVerb(TOOL_VERBS.ToolSearch, status), target };
    }
    return { verb: pickVerb(TOOL_VERBS.Grep, status), target: query ? `tools for ${truncate(query, 40)}` : 'tools' };
  }

  // MCP-style names like "mcp__server__tool" — show just the tool segment.
  if (name.startsWith('mcp__')) {
    const parts = name.split('__');
    const toolName = parts[parts.length - 1] || name;
    const summary = getToolSummary(name, input);
    return {
      verb: pickVerb(DEFAULT_VERB, status),
      target: summary ? `${toolName} ${truncate(summary, 40)}`.trim() : toolName,
    };
  }

  // Unknown tool — fall back to the legacy summary.
  const fallback = getToolSummary(name, input);
  return {
    verb: pickVerb(DEFAULT_VERB, status),
    target: fallback ? truncate(fallback, 60) : name,
  };
}

export function formatReadableToolSummary(display: ReadableToolDisplay): string {
  return `${display.verb} ${display.target}`.trim();
}

// ── Canonical kind classification ───────────────────────────────────────────
// Maps a provider's tool name (currently Claude-shaped because CodexAdapter
// translates Codex events back into Anthropic wire format) to a canonical kind
// the UI can switch on without caring which provider produced it. New tool
// names from new providers slot in here rather than fanning out across UI
// components.

const SHELL_FILE_READERS = new Set([
  'cat', 'head', 'tail', 'less', 'more', 'bat',
]);

function detectBashKind(command: string | null | undefined): CanonicalToolKind {
  if (!command) return 'command_execution';
  const inner = unwrapShellCommand(command);
  const firstSegment = inner.split(/\s+&&\s+|\s+\|\|\s+|\s*;\s*|\s*\|\s*/)[0] || inner;
  const { head } = splitFirstToken(firstSegment);
  if (SHELL_FILE_READERS.has(head)) return 'file_read';
  if (head === 'grep' || head === 'rg' || head === 'ag' || head === 'find' || head === 'fd' || head === 'glob') {
    return 'pattern_search';
  }
  return 'command_execution';
}

export function classifyToolUse(toolName: string, input: unknown): CanonicalToolKind {
  const normalized = toolName.trim().toLowerCase();
  if (normalized === 'read' || normalized === 'read_image') return 'file_read';
  if (['write', 'edit', 'multiedit', 'delete', 'notebookedit'].includes(normalized)) {
    return 'file_change';
  }
  if (normalized === 'bash') {
    return detectBashKind(getShellCommand(input));
  }
  if (normalized === 'grep' || normalized === 'glob') return 'pattern_search';
  if (normalized === 'websearch' || normalized === 'webfetch' || normalized === 'web_search' || normalized === 'web_fetch') return 'web_search';
  // The subagent-spawning tool is "Task" in the Claude Agent SDK and "Agent"
  // in this runtime; both carry a subagent_type input. Recognize either name,
  // or any tool that declares a subagent_type, so every runtime's subagent
  // runs render as a subagent board (not a generic tool row).
  if (normalized === 'task' || normalized === 'agent' || normalized === 'subagent') return 'subagent';
  if (getStringField(input, 'subagent_type')) return 'subagent';
  // Bubble's spawn surface: spawn_agent (one child) and run_workflow (a
  // schema'd multi-agent pipeline) both nest their children the same way.
  if (normalized === 'spawn_agent' || normalized === 'run_workflow') return 'subagent';
  // Cross-agent delegation (aegis-delegate MCP server): a delegate_task call
  // runs another agent whose trace mirrors into this session exactly like a
  // subagent — render it as one, not as a generic MCP row.
  if (normalized === 'delegate_task' || normalized.endsWith('__delegate_task')) return 'subagent';
  // App workflows started from the chat render as a workflow board in the
  // task stage (AssistantWorkstream), next to subagent runs.
  if (isStartWorkflowToolName(normalized)) return 'subagent';
  // Sub-sessions draw as their own row in the same place, for the same reason.
  if (isStartSessionToolName(normalized)) return 'subagent';
  // The main bot's task calls draw as the task's row or line in the same place.
  if (isMainBotTaskActionToolName(normalized)) return 'subagent';
  if (
    normalized === 'image_gen' ||
    normalized === 'image_edit' ||
    normalized === 'image_to_video' ||
    normalized === 'reference_to_video' ||
    normalized === 'imagine' ||
    normalized === 'imagine-video'
  ) {
    return 'image_view';
  }
  if (normalized === 'todowrite' || normalized === 'todo_write') return 'todo_update';
  if (normalized === 'askuserquestion' || normalized === 'question') return 'approval';
  if (
    toolName === 'remember_search' ||
    toolName === 'remember_get' ||
    toolName === 'remember_write' ||
    toolName === 'remember_recent' ||
    toolName.startsWith('aegis_memory_') ||
    toolName.endsWith('__remember_search') ||
    toolName.endsWith('__remember_get') ||
    toolName.endsWith('__remember_write') ||
    toolName.endsWith('__remember_recent')
  ) {
    return 'memory';
  }
  if (classifyComputerUseAction({ toolName, app: getStringField(input, 'app'), title: getProviderDisplayTitle(input) })) {
    return 'computer_use';
  }
  const parsed = parseMcpToolName(toolName);
  if (parsed && classifyComputerUseAction({ server: parsed.server, tool: parsed.tool, toolName })) {
    return 'computer_use';
  }
  if (toolName.startsWith('mcp__')) return 'mcp_tool_call';
  return 'unknown';
}
