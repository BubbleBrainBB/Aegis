// The main bot's tools, defined once and served to whichever agent runs Aegis:
// Bubble as host tools, Claude in process, Pi as custom tools, everyone else
// over the session MCP server. They change nothing but Aegis's own state (and
// the bot's own notes), and each task still runs under its agent's own
// permission mode, so they run without asking, the way the composer's Send does.

import { z } from 'zod';
import {
  CANCEL_WAIT_TOOL,
  CONFIRM_WORKFLOW_TOOL,
  CREATE_BOT_TOOL,
  GET_TASK_TOOL,
  LIST_BOTS_TOOL,
  LIST_HANDED_OUT_TOOL,
  LIST_PROJECTS_TOOL,
  LIST_TASKS_TOOL,
  LIST_WAITS_TOOL,
  MAIN_BOT_BUILTIN_TOOLS,
  MAIN_BOT_INSTRUCTIONS,
  MAIN_BOT_LIMITS,
  MESSAGE_TASK_TOOL,
  READ_CONVERSATION_TOOL,
  READ_MEMORY_TOOL,
  START_TASK_TOOL,
  MAIN_BOT_TASK_STATUSES,
  SET_TASK_STATUS_TOOL,
  STOP_TASK_TOOL,
  WAIT_FOR_TOOL,
  WRITE_MEMORY_TOOL,
  type MainBotToolName,
} from '../../../shared/main-bot';
import { MAIN_BOT_MEMORY_LIMITS } from './memory';
import type { CreateBotArgs, ListTasksArgs, MainBotService, StartTaskArgs, ToolOutcome, WaitForArgs } from './service';
import { PR_WAIT_EVENTS, RUN_WAIT_EVENTS } from './waits';

let service: MainBotService | null = null;
let mainSessionId: (() => string | null) | null = null;

export function setMainBotTools(next: MainBotService | null, sessionId: (() => string | null) | null): void {
  service = next;
  mainSessionId = sessionId;
}

/** Whether a session is the main bot's conversation. */
export function isMainBotSession(sessionId: string | null | undefined): boolean {
  return Boolean(sessionId) && mainSessionId?.() === sessionId;
}

const TASK_REF = 'The task: the id list_tasks gives (such as #128), its aegis://sessions/<id> link or session id, or its exact title.';
const NOTE_NAME = 'Lowercase letters, digits and hyphens, such as "person" or "project-coworker".';
const WAIT_EVENTS = [...PR_WAIT_EVENTS, ...RUN_WAIT_EVENTS] as [string, ...string[]];

export interface MainBotToolSpec {
  name: MainBotToolName;
  description: string;
  compactDescription: string;
  parameters: Record<string, unknown>;
  shape: z.ZodRawShape;
  compactShape?: z.ZodRawShape;
  run(bot: MainBotService, args: Record<string, unknown>): ToolOutcome | Promise<ToolOutcome>;
}

export const MAIN_BOT_TOOL_SPECS: readonly MainBotToolSpec[] = [
  {
    name: LIST_HANDED_OUT_TOOL,
    description:
      'The work you handed out, grouped by the goal it serves: each task you started or were asked to write to, how it stands now, and what it last reported. ' +
      'Kept by Aegis outside this conversation, so it holds what you no longer remember. Look here first when the person asks how something is going.',
    compactDescription: 'List tasks you handed out, grouped by goal, with current state and last report.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        goal: { type: 'string', description: 'Words from one goal: only its tasks, with more of each report.' },
        open_only: { type: 'boolean', description: 'Only tasks still going or waiting, and those whose report has not reached you yet.' },
      },
    },
    shape: {
      goal: z.string().optional().describe('Words from one goal: only its tasks, with more of each report.'),
      open_only: z.boolean().optional().describe('Only tasks still going or waiting, and those whose report has not reached you yet.'),
    },
    compactShape: {
      goal: z.string().optional(),
      open_only: z.boolean().optional(),
    },
    run: (bot, args) => bot.listHandedOut(args as { goal?: string; open_only?: boolean }),
  },
  {
    name: LIST_TASKS_TOOL,
    description:
      "The person's tasks on this Mac and on the Macs it controls: id, title, where each runs, its agent, how it stands (working, needs approval, asks, failed, idle) and when it was last active. " +
      'Without a filter: everything going on and what ended in the last week.',
    compactDescription: 'List tasks across this Mac and controlled Macs with state and activity.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        state: { type: 'string', enum: ['working', 'needs approval', 'asks', 'failed', 'idle'] },
        project: { type: 'string', description: "A project's folder name." },
        device: { type: 'string', description: 'The name of one Mac, or "this Mac".' },
        query: { type: 'string', description: 'Words from the title.' },
        include_idle: { type: 'boolean', description: 'Also tasks that ended more than a week ago.' },
      },
    },
    shape: {
      state: z.enum(['working', 'needs approval', 'asks', 'failed', 'idle']).optional(),
      project: z.string().optional().describe("A project's folder name."),
      device: z.string().optional().describe('The name of one Mac, or "this Mac".'),
      query: z.string().optional().describe('Words from the title.'),
      include_idle: z.boolean().optional().describe('Also tasks that ended more than a week ago.'),
    },
    compactShape: {
      state: z.enum(['working', 'needs approval', 'asks', 'failed', 'idle']).optional(),
      project: z.string().optional(),
      device: z.string().optional(),
      query: z.string().optional(),
      include_idle: z.boolean().optional(),
    },
    run: (bot, args) => bot.listTasks(args as ListTasksArgs),
  },
  {
    name: GET_TASK_TOOL,
    description: 'One task in detail: how it stands, what it waits for, what it was last asked and its latest reply. For more of a task on this Mac, read_session takes its number.',
    compactDescription: 'Inspect one task in detail: state, waiting reason, last request, and latest reply.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['task'],
      properties: { task: { type: 'string', description: TASK_REF } },
    },
    shape: {
      task: z.string().describe(TASK_REF),
    },
    compactShape: {
      task: z.string(),
    },
    run: (bot, args) => bot.getTask(args as { task: string }),
  },
  {
    name: LIST_PROJECTS_TOOL,
    description: 'This Mac and the Macs it controls: whether each is online, its projects, and the agents ready to take work there.',
    compactDescription: 'List Macs, projects, and ready agents.',
    parameters: { type: 'object', additionalProperties: false, properties: {} },
    shape: {},
    run: (bot) => bot.listProjects(),
  },
  {
    name: LIST_BOTS_TOOL,
    description:
      "The person's bots: each one's name, role, what it is for (its standing instructions), the agent it runs on and the tasks it is working on. " +
      'Look here when you are not sure whose role covers a piece of work.',
    compactDescription: 'List configured bots, their roles, instructions, agents, and active tasks.',
    parameters: { type: 'object', additionalProperties: false, properties: {} },
    shape: {},
    run: (bot) => bot.listBots(),
  },
  {
    name: CREATE_BOT_TOOL,
    description:
      'Make a bot: a role the person keeps, with a name, standing instructions and notes of its own, on one agent, which is its for good. ' +
      'A bot is a job (developer, tester, writer), not a project: it takes that kind of work in every project, so name no project in it. ' +
      'Every task goes to a bot, so make one when no bot\'s role covers the work; only in a turn the person wrote (in any other, tell them which bot you would make). ' +
      'It greets the person in a conversation of its own; give it its task afterwards with start_task (bot).',
    compactDescription: 'Create a role-based bot on an agent (only in a user-written turn).',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['name', 'role', 'instructions'],
      properties: {
        name: { type: 'string', maxLength: 40, description: 'Short, in the person\'s language; what they would call it. No other bot has it.' },
        role: { type: 'string', maxLength: 24, description: 'Its job in a word or two, shown beside its name: Developer, Tester, Writer, Releases. A kind of work, never a project.' },
        instructions: { type: 'string', maxLength: 2_000, description: 'What it is responsible for and how it should work, as the person would say it, in a way that holds in any project; it keeps this as its standing instructions.' },
        agent: { type: 'string', description: 'Only when the person named one (Claude, Codex, …). Left out: the agent they start new tasks with. It cannot be changed afterwards.' },
        brief: { type: 'string', maxLength: 300, description: 'Why the person wants it, in a sentence; it reads this first.' },
      },
    },
    shape: {
      name: z.string().max(40).describe("Short, in the person's language; what they would call it. No other bot has it."),
      role: z.string().max(24).describe('Its job in a word or two, shown beside its name: Developer, Tester, Writer, Releases. A kind of work, never a project.'),
      instructions: z.string().max(2_000).describe('What it is responsible for and how it should work, as the person would say it, in a way that holds in any project; it keeps this as its standing instructions.'),
      agent: z.string().optional().describe('Only when the person named one (Claude, Codex, …). Left out: the agent they start new tasks with. It cannot be changed afterwards.'),
      brief: z.string().max(300).optional().describe('Why the person wants it, in a sentence; it reads this first.'),
    },
    compactShape: {
      name: z.string().max(40),
      role: z.string().max(24),
      instructions: z.string().max(2_000),
      agent: z.string().optional(),
      brief: z.string().max(300).optional(),
    },
    run: (bot, args) => bot.createBot(args as unknown as CreateBotArgs),
  },
  {
    name: START_TASK_TOOL,
    description:
      'Start a task: a session of a coding agent that works on its own in one project, on this Mac or another, and that the person can open. ' +
      'One call per independent piece of work. Its reply comes back to you as a message when its turn ends; do not wait for it. ' +
      'In a git project it gets its own worktree, so tasks can run side by side.',
    compactDescription: 'Start a delegated task session for a bot/agent in a project.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['title', 'prompt', 'goal'],
      properties: {
        title: { type: 'string', maxLength: MAIN_BOT_LIMITS.title, description: 'Under 60 characters; names the task in the sidebar, such as "Fix empty export file names".' },
        goal: { type: 'string', maxLength: MAIN_BOT_LIMITS.goal, description: 'What the person wants that this task serves, in a few words, such as "Faster export". Tasks for the same thing carry the same goal: reuse, word for word, one you were shown when the work belongs to it.' },
        prompt: { type: 'string', maxLength: MAIN_BOT_LIMITS.prompt, description: 'The brief, for an agent that has not seen this conversation: the goal, where to look, what done means.' },
        project: { type: 'string', description: "The project it works in: a folder name list_projects gives, or a full path on this Mac. Left out: a conversation with no project, for work that needs no project's files." },
        device: { type: 'string', description: 'The Mac it runs on, by name. Needed only when the project is on several.' },
        bot: { type: 'string', description: 'The bot that does the task, by name: the one whose role covers the work. Every task goes to a bot, on this Mac or another: it runs on that bot\'s agent, as a task of its own.' },
        agent: { type: 'string', description: 'Leave out: a bot keeps its agent, so for another agent give the task to a bot that runs on it. Only on a Mac without bots, when the person named one (Claude, Codex, …).' },
        model: { type: 'string', description: "Only when the person named one; with bot, the task runs on it and stays the bot's. Never your own choice, not even when the usual model hit a usage limit: ask the person. Left out: the bot's (or that agent's) usual model." },
        follows: { type: 'string', description: `Only in a turn a report began, not one the person wrote: the task whose report this work goes on from, by the id or number list_tasks gives. Needed when several reported. The work runs on the agent and model that task ran on; anything else is the person's to decide.` },
        worktree: { type: 'boolean', description: 'Leave out. false only when the person wants the work done in the project folder itself.' },
      },
    },
    shape: {
      title: z.string().max(MAIN_BOT_LIMITS.title).describe('Under 60 characters; names the task in the sidebar, such as "Fix empty export file names".'),
      goal: z.string().max(MAIN_BOT_LIMITS.goal).describe('What the person wants that this task serves, in a few words, such as "Faster export". Tasks for the same thing carry the same goal: reuse, word for word, one you were shown when the work belongs to it.'),
      prompt: z.string().max(MAIN_BOT_LIMITS.prompt).describe('The brief, for an agent that has not seen this conversation: the goal, where to look, what done means.'),
      project: z.string().optional().describe("The project it works in: a folder name list_projects gives, or a full path on this Mac. Left out: a conversation with no project, for work that needs no project's files."),
      device: z.string().optional().describe('The Mac it runs on, by name. Needed only when the project is on several.'),
      bot: z.string().optional().describe("The bot that does the task, by name: the one whose role covers the work. Every task goes to a bot, on this Mac or another: it runs on that bot's agent, as a task of its own."),
      agent: z.string().optional().describe('Leave out: a bot keeps its agent, so for another agent give the task to a bot that runs on it. Only on a Mac without bots, when the person named one (Claude, Codex, …).'),
      model: z.string().optional().describe("Only when the person named one; with bot, the task runs on it and stays the bot's. Never your own choice, not even when the usual model hit a usage limit: ask the person. Left out: the bot's (or that agent's) usual model."),
      follows: z.string().optional().describe("Only in a turn a report began, not one the person wrote: the task whose report this work goes on from, by the id or number list_tasks gives. Needed when several reported. The work runs on the agent and model that task ran on; anything else is the person's to decide."),
      worktree: z.boolean().optional().describe('Leave out. false only when the person wants the work done in the project folder itself.'),
    },
    compactShape: {
      title: z.string().max(MAIN_BOT_LIMITS.title),
      goal: z.string().max(MAIN_BOT_LIMITS.goal),
      prompt: z.string().max(MAIN_BOT_LIMITS.prompt),
      project: z.string().optional(),
      device: z.string().optional(),
      bot: z.string().optional(),
      agent: z.string().optional(),
      model: z.string().optional(),
      follows: z.string().optional(),
      worktree: z.boolean().optional(),
    },
    run: (bot, args) => bot.startTask(args as unknown as StartTaskArgs),
  },
  {
    name: MESSAGE_TASK_TOOL,
    description:
      'Send a message to a task that exists: more work, an answer to its question, a correction. Any task the person means, not only ones you started; ' +
      'one that a workflow or another task runs is closed to you, and list_tasks says so. ' +
      'A task that is working gets it when its current turn ends. Its reply comes back to you as a message; do not wait for it.',
    compactDescription: 'Send a follow-up message to an existing task.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['task', 'message'],
      properties: {
        task: { type: 'string', description: TASK_REF },
        message: { type: 'string', maxLength: MAIN_BOT_LIMITS.prompt, description: 'Self-contained: the task sees only this, not your conversation.' },
      },
    },
    shape: {
      task: z.string().describe(TASK_REF),
      message: z.string().max(MAIN_BOT_LIMITS.prompt).describe('Self-contained: the task sees only this, not your conversation.'),
    },
    compactShape: {
      task: z.string(),
      message: z.string().max(MAIN_BOT_LIMITS.prompt),
    },
    run: (bot, args) => bot.messageTask(args as { task: string; message: string }),
  },
  {
    name: STOP_TASK_TOOL,
    description: 'Stop a task that is working, when the person asks for that. What it has done so far stays.',
    compactDescription: 'Stop a running task when requested.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['task'],
      properties: { task: { type: 'string', description: TASK_REF } },
    },
    shape: {
      task: z.string().describe(TASK_REF),
    },
    compactShape: {
      task: z.string(),
    },
    run: (bot, args) => bot.stopTask(args as { task: string }),
  },
  {
    name: SET_TASK_STATUS_TOOL,
    description:
      'Mark a task on this Mac as completed, or put it back to waiting for the person\'s review: what they do in its Change status menu. ' +
      'Only when the person tells you to in a message they wrote; a task\'s own report that it is done is not their word. ' +
      'Not for a task that is working or that waits for them: it keeps the state it reports.',
    compactDescription: 'Mark a finished local task as completed or review (when asked by the user).',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['task', 'status'],
      properties: {
        task: { type: 'string', description: TASK_REF },
        status: { type: 'string', enum: [...MAIN_BOT_TASK_STATUSES], description: '"completed": the person takes it as done. "review": it waits for them to look at it again.' },
      },
    },
    shape: {
      task: z.string().describe(TASK_REF),
      status: z.enum([...MAIN_BOT_TASK_STATUSES]).describe('"completed": the person takes it as done. "review": it waits for them to look at it again.'),
    },
    compactShape: {
      task: z.string(),
      status: z.enum([...MAIN_BOT_TASK_STATUSES]),
    },
    run: (bot, args) => bot.setTaskStatus(args as { task: string; status: string }),
  },
  {
    name: CONFIRM_WORKFLOW_TOOL,
    description:
      'Give the person\'s answer to a workflow a task on this Mac prepared and that waits to be started: start it, or call it off. ' +
      'Starting it also allows the commands it listed to run, so the person must have heard who would do what and which commands run, and said yes in this conversation. ' +
      'Only in answer to a message they wrote; never on a report.',
    compactDescription: 'Start or cancel a pending workflow prepared by a task after user confirmation.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['task', 'decision'],
      properties: {
        task: { type: 'string', description: TASK_REF },
        decision: { type: 'string', enum: ['start', 'cancel'] },
      },
    },
    shape: {
      task: z.string().describe(TASK_REF),
      decision: z.enum(['start', 'cancel']),
    },
    compactShape: {
      task: z.string(),
      decision: z.enum(['start', 'cancel']),
    },
    run: (bot, args) => bot.confirmWorkflow(args as { task: string; decision: string }),
  },
  {
    name: WAIT_FOR_TOOL,
    description:
      'Have Aegis wake you once when something outside Aegis happens, or at a time: a wait. Aegis keeps it while you do not run, also across restarts, and wakes you with a [Wait over …] message; then the wait is over. ' +
      'With "by" alone: at that time (a reminder). With "pr": when one pull request stands as "on" says. With "run": when one GitHub Actions run finishes. "by" beside those is the deadline: you are woken then if it has not happened; without one, the wait ends unheard after a week. ' +
      'Aegis looks at GitHub once before it takes the wait on, with the GitHub CLI and the person\'s own login on this Mac: if that had already happened you are told at once and no wait is made; if GitHub cannot be read, no wait is made either. ' +
      'In answer to the person, or when a task you handed out reports a pull request or a run to follow.',
    compactDescription: 'Create a reminder or GitHub PR/run wait that wakes Aegis once.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['label'],
      properties: {
        label: { type: 'string', maxLength: MAIN_BOT_LIMITS.waitLabel, description: 'What you wait for, in a few words the person will recognise, such as "Checks on the export fix" or "Call Dana".' },
        pr: { type: 'string', description: 'One pull request on github.com: its link, or owner/repo#12.' },
        run: { type: 'string', description: 'One GitHub Actions run: its link (https://github.com/owner/repo/actions/runs/123), or its id with "repo". The exact run a task or the person named; never "the latest one".' },
        repo: { type: 'string', description: 'owner/repo, only beside a bare pull request number or run id.' },
        on: {
          type: 'array',
          items: { type: 'string', enum: [...PR_WAIT_EVENTS, ...RUN_WAIT_EVENTS] },
          description:
            `What ends the wait. For a pull request: ${PR_WAIT_EVENTS.join(', ')}; left out: checks_passed and checks_failed. A review or comment counts when someone other than the person wrote it; being merged or closed always ends the wait. ` +
            `For a run: ${RUN_WAIT_EVENTS.join(', ')}; left out: finished, however it ends.`,
        },
        by: { type: 'string', description: 'A date and time with its offset, such as 2026-11-06T17:00:00-05:00. The note from Aegis says what the person\'s clock reads.' },
        note: { type: 'string', maxLength: MAIN_BOT_LIMITS.waitNote, description: 'For yourself when it wakes you, when this conversation may be gone: what the person asked for and what they need to hear.' },
        task: { type: 'string', description: 'The task it belongs to, when there is one: the id list_tasks gives (such as #128), its aegis://sessions/<id> link or session id, or its exact title.' },
      },
    },
    shape: {
      label: z.string().max(MAIN_BOT_LIMITS.waitLabel).describe('What you wait for, in a few words the person will recognise, such as "Checks on the export fix" or "Call Dana".'),
      pr: z.string().optional().describe('One pull request on github.com: its link, or owner/repo#12.'),
      run: z.string().optional().describe('One GitHub Actions run: its link (https://github.com/owner/repo/actions/runs/123), or its id with "repo". The exact run a task or the person named; never "the latest one".'),
      repo: z.string().optional().describe('owner/repo, only beside a bare pull request number or run id.'),
      on: z.array(z.enum(WAIT_EVENTS)).optional().describe(
        `What ends the wait. For a pull request: ${PR_WAIT_EVENTS.join(', ')}; left out: checks_passed and checks_failed. A review or comment counts when someone other than the person wrote it; being merged or closed always ends the wait. ` +
        `For a run: ${RUN_WAIT_EVENTS.join(', ')}; left out: finished, however it ends.`,
      ),
      by: z.string().optional().describe("A date and time with its offset, such as 2026-11-06T17:00:00-05:00. The note from Aegis says what the person's clock reads."),
      note: z.string().max(MAIN_BOT_LIMITS.waitNote).optional().describe('For yourself when it wakes you, when this conversation may be gone: what the person asked for and what they need to hear.'),
      task: z.string().optional().describe('The task it belongs to, when there is one: the id list_tasks gives (such as #128), its aegis://sessions/<id> link or session id, or its exact title.'),
    },
    compactShape: {
      label: z.string().max(MAIN_BOT_LIMITS.waitLabel),
      pr: z.string().optional(),
      run: z.string().optional(),
      repo: z.string().optional(),
      on: z.array(z.enum(WAIT_EVENTS)).optional(),
      by: z.string().optional(),
      note: z.string().max(MAIN_BOT_LIMITS.waitNote).optional(),
      task: z.string().optional(),
    },
    run: (bot, args) => bot.waitFor(args as unknown as WaitForArgs),
  },
  {
    name: LIST_WAITS_TOOL,
    description: 'The waits Aegis keeps for you: what each waits for, until when, how it stood when last looked at, and how the latest ones ended.',
    compactDescription: 'List active and recent waits.',
    parameters: { type: 'object', additionalProperties: false, properties: {} },
    shape: {},
    run: (bot) => bot.listWaits(),
  },
  {
    name: CANCEL_WAIT_TOOL,
    description: 'Call a wait off, when the person no longer wants it. It ends without waking you.',
    compactDescription: 'Cancel an active wait.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['wait'],
      properties: { wait: { type: 'string', description: 'The wait: the id list_waits gives (such as w12), or its exact label.' } },
    },
    shape: {
      wait: z.string().describe('The wait: the id list_waits gives (such as w12), or its exact label.'),
    },
    compactShape: {
      wait: z.string(),
    },
    run: (bot, args) => bot.cancelWait(args as { wait: string }),
  },
  {
    name: READ_CONVERSATION_TOOL,
    description:
      'What was said in this conversation, word for word, also the part you no longer have in front of you: by the person, by you, and which task reports came in. ' +
      'With query: the lines that hold those words. With around: that place in full, with what was said before and after. With neither: the latest lines. ' +
      'Not for how tasks stand (list_handed_out) or what a task did (get_task).',
    compactDescription: 'Search or read earlier lines of this Aegis conversation.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        query: { type: 'string', description: 'Words to look for, as the person or you would have written them; a line with any of them is found.' },
        around: { type: 'string', description: 'A ref such as "#412": that line and the ones either side of it.' },
      },
    },
    shape: {
      query: z.string().optional().describe('Words to look for, as the person or you would have written them; a line with any of them is found.'),
      around: z.union([z.string(), z.number()]).optional().describe('A ref such as "#412": that line and the ones either side of it.'),
    },
    compactShape: {
      query: z.string().optional(),
      around: z.union([z.string(), z.number()]).optional(),
    },
    run: (bot, args) => bot.readConversation(args as { query?: string; around?: number | string }),
  },
  {
    name: READ_MEMORY_TOOL,
    description: 'One of your notes in full. Aegis lists them for you when a context starts, now and then after, and when they change.',
    compactDescription: 'Read one of your saved notes.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['name'],
      properties: { name: { type: 'string', description: NOTE_NAME } },
    },
    shape: {
      name: z.string().describe(NOTE_NAME),
    },
    compactShape: {
      name: z.string(),
    },
    run: (bot, args) => bot.readMemory(args as { name: string }),
  },
  {
    name: WRITE_MEMORY_TOOL,
    description:
      'Change one of your notes: what has to outlast this conversation, such as how the person wants work handed out or what to know about one project. ' +
      `One note per subject, at most ${MAIN_BOT_MEMORY_LIMITS.bytes} bytes each. Not for how tasks stand: list_handed_out keeps that.`,
    compactDescription: 'Create, update, or delete one of your saved notes.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['name'],
      properties: {
        name: { type: 'string', maxLength: MAIN_BOT_MEMORY_LIMITS.name, description: NOTE_NAME },
        description: { type: 'string', maxLength: MAIN_BOT_MEMORY_LIMITS.description, description: 'One line that says what the note holds. Needed for a new note; left out, an existing one keeps its line.' },
        content: { type: 'string', description: 'The text, in Markdown. With "replace" the whole note; with "append" what is added to its end.' },
        mode: { type: 'string', enum: ['replace', 'append', 'delete'], description: 'Left out: replace. "delete" puts the note away.' },
      },
    },
    shape: {
      name: z.string().max(MAIN_BOT_MEMORY_LIMITS.name).describe(NOTE_NAME),
      description: z.string().max(MAIN_BOT_MEMORY_LIMITS.description).optional().describe('One line that says what the note holds. Needed for a new note; left out, an existing one keeps its line.'),
      content: z.string().optional().describe('The text, in Markdown. With "replace" the whole note; with "append" what is added to its end.'),
      mode: z.enum(['replace', 'append', 'delete']).optional().describe('Left out: replace. "delete" puts the note away.'),
    },
    compactShape: {
      name: z.string().max(MAIN_BOT_MEMORY_LIMITS.name),
      description: z.string().max(MAIN_BOT_MEMORY_LIMITS.description).optional(),
      content: z.string().optional(),
      mode: z.enum(['replace', 'append', 'delete']).optional(),
    },
    run: (bot, args) => bot.writeMemory(args as { name: string; description?: string; content?: string; mode?: string }),
  },
];

const SPEC_BY_NAME = new Map<string, MainBotToolSpec>(MAIN_BOT_TOOL_SPECS.map((spec) => [spec.name, spec]));

export interface MainBotToolResult {
  text: string;
  isError?: boolean;
}

export async function runMainBotTool(name: MainBotToolName, args: Record<string, unknown>): Promise<MainBotToolResult> {
  if (!service) return { text: 'The main bot is not available right now.', isError: true };
  const spec = SPEC_BY_NAME.get(name);
  if (!spec) return { text: `Unknown main bot tool: ${name}`, isError: true };
  try {
    const outcome = await spec.run(service, args ?? {});
    return outcome.ok ? { text: outcome.text, isError: false } : { text: outcome.error, isError: true };
  } catch (error) {
    return { text: error instanceof Error ? error.message : String(error), isError: true };
  }
}

export function mainBotMcpContent(result: MainBotToolResult) {
  return { content: [{ type: 'text' as const, text: result.text }], ...(result.isError ? { isError: true } : {}) };
}

/** Main bot tools only act on Aegis's own state; every task keeps its own permission mode. */
export const mainBotToolAnnotations = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };

/**
 * What a turn of the main bot's conversation runs with besides its host tools
 * on Bubble: its job as the system prompt, and of the agent's built-in tools
 * only the ones that look.
 */
export function mainBotTurnOptions(): { systemPrompt: string; allowedTools: string[] } {
  return { systemPrompt: MAIN_BOT_INSTRUCTIONS, allowedTools: [...MAIN_BOT_BUILTIN_TOOLS] };
}

/** The Bubble host tools for a turn of the main bot's conversation. */
export function createMainBotTools(): object[] {
  return MAIN_BOT_TOOL_SPECS.map((spec) => ({
    name: spec.name,
    description: spec.description,
    parameters: spec.parameters,
    readOnly: true,
    effect: 'read' as const,
    async execute(args: Record<string, unknown>) {
      const result = await runMainBotTool(spec.name, args ?? {});
      return { content: result.text, isError: result.isError === true };
    },
  }));
}

/** Pi custom tools for the main bot's conversation. Pi reports failures as thrown errors. */
export function createPiMainBotTools() {
  return MAIN_BOT_TOOL_SPECS.map((spec) => ({
    name: spec.name,
    label: spec.name.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()),
    description: spec.description,
    promptSnippet: spec.compactDescription,
    parameters: spec.parameters,
    async execute(_callId: string, args: Record<string, unknown>) {
      const result = await runMainBotTool(spec.name, args ?? {});
      if (result.isError) throw new Error(result.text);
      return { content: [{ type: 'text' as const, text: result.text }], details: {} };
    },
  }));
}
