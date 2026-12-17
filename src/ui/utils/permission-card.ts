import type {
  AcpPermissionInput,
  AcpPermissionOption,
  CodexApprovalPermissionInput,
  ComputerUsePermissionInput,
  ExternalFilePermissionInput,
  PermissionCardHints,
  PermissionRequestPayload,
  PermissionResult,
} from '../types';
import { pageWriteAction } from '../../shared/pages';

/**
 * One permission card for every agent. Each request, whatever agent sent
 * it, is read into the same five slots: header, reason, subject, choices,
 * footer. The card renders only this model and never asks which agent it is.
 * A slot the agent didn't fill stays empty and is left out.
 */

export type PermissionChoiceKind = 'allow_once' | 'allow_always' | 'other' | 'reject';

export interface PermissionChoice {
  kind: PermissionChoiceKind;
  label: string;
  /** The agent's own words for what the choice covers (never invented). */
  description?: string;
  /** Picking it opens a note field whose text goes back as the deny message. */
  takesNote?: boolean;
  /** Remembered past this request (a persistent reject); listed after the one-time choice. */
  persistent?: boolean;
  /** What the footer's button says while this choice is selected. */
  primaryLabel: string;
  result: PermissionResult;
}

export type PermissionSubject =
  /** A shell command, shown in full with the folder it runs in. */
  | { kind: 'command'; command: string; cwd?: string }
  /** A path, URL or device name. */
  | { kind: 'code'; text: string }
  /** The agent's own description when nothing structured came with it. */
  | { kind: 'text'; text: string }
  /** Computer use: what it wants to do, its parameters and code. */
  | { kind: 'details'; text?: string; lines: Array<{ label: string; value: string }>; code?: string };

export interface PermissionCardModel {
  agent: string;
  /** Follows the agent's name: "wants to run a command". */
  action: string;
  reason?: string;
  subject?: PermissionSubject;
  /** Access asked for on top of the subject: network, folders, paths. */
  grants?: string[];
  choices: PermissionChoice[];
  /** The choice selected when the card opens. */
  defaultIndex: number;
  /** The agent itself flagged the request; the card opens on No. */
  risky: boolean;
  /** Esc: a plain decline. */
  declineResult: PermissionResult;
  /** Stop turn: declines this request before the turn is stopped. */
  stopResult: PermissionResult;
  /** Test hook kept from the previous card (data-<marker> on the subject). */
  marker?: 'bubble-project-trust' | 'ios-simulator-consent';
  /** The Mac an allow has to be given on; this card can only decline. */
  allowOn?: string;
}

const DECLINED = 'User declined tool execution.';
const STOPPED = 'The user stopped this turn.';
const DONT_ASK_AGAIN = "Yes, and don't ask again";

export function toPermissionCard(request: PermissionRequestPayload, agentName: string): PermissionCardModel {
  const model = buildCard(request, agentName);
  // A session on another Mac answers with allow/deny and scope only: a
  // decline note would be dropped on the way, so none is offered.
  if (!request.remote) return model;
  const choices = model.choices.map((choice) =>
    choice.takesNote ? { ...choice, takesNote: undefined, label: 'No' } : choice
  );
  if (!request.allowOn) return { ...model, choices };
  // That Mac takes an allow for this request only on itself, so none is
  // offered here: a button it would refuse is worse than no button.
  const declines = choices.filter((choice) => choice.kind === 'reject');
  return {
    ...model,
    choices: declines.length
      ? declines
      : [{ kind: 'reject', label: 'No', primaryLabel: 'Decline', result: model.declineResult }],
    defaultIndex: 0,
    allowOn: request.allowOn,
  };
}

function buildCard(request: PermissionRequestPayload, agentName: string): PermissionCardModel {
  const input = request.input as unknown;
  if (isKind<CodexApprovalPermissionInput>(input, 'codex-approval')) return fromApproval(input, agentName);
  if (isKind<AcpPermissionInput>(input, 'acp-permission')) return fromAcp(input, agentName);
  if (isKind<ComputerUsePermissionInput>(input, 'computer-use')) return fromComputerUse(input, agentName);
  if (isKind<ExternalFilePermissionInput>(input, 'external-file-access')) return fromExternalFile(input, agentName);
  // Both consents are remembered beyond this request (the origin, the
  // device), so the agent's own wording of what it may do stays on the card.
  if (isKind<{ kind: string; url?: string; question?: string }>(input, 'browser-navigation')) {
    return {
      ...simpleCard(agentName, 'wants to open a website', input.url ? { kind: 'code', text: input.url } : undefined),
      ...(input.question?.trim() ? { reason: input.question.trim() } : {}),
    };
  }
  if (isKind<{ kind: string; device?: string; question?: string }>(input, 'ios-simulator-device')) {
    return {
      ...simpleCard(agentName, 'wants to use a simulator', input.device ? { kind: 'code', text: input.device } : undefined),
      ...(input.question?.trim() ? { reason: input.question.trim() } : {}),
      marker: 'ios-simulator-consent',
    };
  }
  return fromRawTool(request.toolName, isRecord(input) ? input : {}, agentName, request.card);
}

// ── Claude, Codex and Qoder (one shape) ──────────────────────────────────

function fromApproval(input: CodexApprovalPermissionInput, agent: string): PermissionCardModel {
  // Shown exactly as it will run: trimming is only for telling it's empty.
  const command = input.command?.trim() ? input.command : '';
  const codex = isCodexMethod(input.method);
  const grantRoot = input.grantRoot?.trim() || '';
  const listedFiles = input.files?.length ? input.files : input.filePath && input.filePath !== grantRoot ? [input.filePath] : [];
  const files = listedFiles.length ? listedFiles : grantRoot ? [grantRoot] : [];
  const summary = input.permissionSummary?.filter(Boolean) ?? [];

  let action: string;
  let subject: PermissionSubject | undefined;
  if (command) {
    action = 'wants to run a command';
    subject = { kind: 'command', command, ...(input.cwd ? { cwd: input.cwd } : {}) };
  } else if (input.approvalKind === 'permissions') {
    action = 'wants more permissions';
    subject = { kind: 'text', text: summary.join('\n') || input.question };
  } else if (codex && grantRoot && !listedFiles.length) {
    action = 'wants write access to a folder';
    subject = { kind: 'code', text: grantRoot };
  } else if (files.length) {
    // Codex's file-change is a patch. Claude and Qoder name the tool: a
    // path alone doesn't make Read or Delete an edit.
    action = codex
      ? input.approvalKind === 'file-change' ? files.length > 1 ? 'wants to change files' : 'wants to edit a file' : `wants to use ${input.toolName}`
      : fileAction(input.toolName);
    subject = { kind: 'code', text: files.join('\n') };
  } else {
    action = input.toolName ? toolAction(input.toolName) : 'wants your approval';
    // Claude Code and Qoder phrase the ask themselves ("Claude wants to
    // fetch https://…"); with nothing else to show, that is the subject.
    if (!codex && input.question?.trim() && !GENERIC_QUESTION.test(input.question.trim())) {
      subject = { kind: 'text', text: input.question.trim() };
    }
  }

  // Codex sends a reason and, apart from it, the access it asks for
  // (network, paths, a folder to write in); both are shown. Claude and Qoder
  // send a description of the call in permissionSummary instead.
  const reason = input.reason?.trim() || (!codex && input.approvalKind !== 'permissions' ? summary.join(' ') : '') || undefined;
  const grants = codex && input.approvalKind !== 'permissions' ? [...summary] : [];
  if (codex && grantRoot) grants.push(`Write access to ${grantRoot}`);
  const yes = command ? 'Yes, run it' : 'Yes, allow it';
  const run = command ? 'Run' : 'Allow';
  const reject = rejectChoice(agent, input.acceptsDeclineMessage === true, {});

  const choices: PermissionChoice[] = [
    { kind: 'allow_once', label: yes, primaryLabel: run, result: { behavior: 'allow', scope: 'once' } },
  ];
  if (input.canAllowForSession !== false) {
    choices.push({
      kind: 'allow_always',
      label: DONT_ASK_AGAIN,
      description: input.rememberScope || (codex ? 'For the rest of this session' : undefined),
      primaryLabel: 'Always allow',
      result: { behavior: 'allow', scope: 'session' },
    });
  }
  choices.push(reject);

  const risky = input.defaultToNo === true;
  return finish({ agent, action, reason, subject, ...(grants.length ? { grants } : {}), choices, risky }, reject.result);
}

/** The questions Claude's runner and the Qoder adapter write when the agent gave none. */
const GENERIC_QUESTION = /^Allow (?:Claude|Qoder) to (?:run this command|use \S+(?: on this file)?)\?$/;

/** A tool with no command or file: a page write in words, anything else by its name. */
function toolAction(toolName: string | undefined): string {
  return pageWriteAction(toolName) ?? `wants to use ${toolName}`;
}

function fileAction(toolName: string): string {
  const tool = (toolName || '').toLowerCase();
  if (['edit', 'write', 'multiedit', 'notebookedit'].includes(tool)) return 'wants to edit a file';
  if (['read', 'notebookread'].includes(tool)) return 'wants to read a file';
  return toolName ? `wants to use ${toolName}` : 'wants a file';
}

/** Claude and Qoder name their method; everything else is a Codex JSON-RPC method. */
function isCodexMethod(method: string | undefined): boolean {
  return !!method && !method.startsWith('claude.') && !method.startsWith('qoder.');
}

// ── Agents that send their own options (ACP and the like) ────────────────

function fromAcp(input: AcpPermissionInput, agent: string): PermissionCardModel {
  const toolCall = isRecord(input.toolCall) ? input.toolCall : {};
  // Esc and Stop turn decline this request only. A persistent reject
  // ("reject_always") is never used for them; without a one-time reject the
  // adapter cancels the request instead.
  const reject = input.options.find((option) => option.kind === 'reject_once') ||
    input.options.find((option) => isRejectOption(option) && !isPersistentOption(option));
  const rejectBase: PermissionResult = { behavior: 'deny', ...(reject ? { updatedInput: { optionId: reject.optionId } } : {}) };

  // Kimi's question without question items (the pre-2.x shape) can only be
  // dismissed: its server takes answers by item id, and this shape has none.
  // The options stay readable; the answer goes in the next message.
  if (input.provider === 'kimi' && input.toolName === 'Question') {
    const listed = input.options.map((option) => `• ${option.name}${option.description ? ` — ${option.description}` : ''}`);
    return finish(
      {
        agent,
        action: 'is asking',
        subject: { kind: 'text', text: [input.question, ...(listed.length ? ['', ...listed] : [])].join('\n') },
        choices: [{
          kind: 'reject',
          label: 'Dismiss',
          description: `${agent} can't take an answer from this card. Reply in the chat instead.`,
          primaryLabel: 'Dismiss',
          result: { behavior: 'deny', message: 'User cancelled the request' },
        }],
        risky: false,
      },
      { behavior: 'deny', message: 'User cancelled the request' }
    );
  }

  if (input.provider === 'bubble' && input.toolName === 'ProjectTrust') {
    const choices = sortChoices(input.options.map((option) => acpChoice(option, agent, {
      yes: 'Yes, trust it',
      run: 'Trust',
      no: 'No, keep it disabled',
      note: false,
    })));
    return {
      ...finish({ agent, action: "wants you to trust this project's configuration", subject: { kind: 'text', text: input.question }, choices, risky: false }, rejectBase),
      marker: 'bubble-project-trust',
    };
  }

  // OpenCode names what it asks for in `action`: only a shell action has a
  // command; an outside folder is a folder grant.
  const opencodeAction = input.provider === 'opencode' ? getString(toolCall.action).toLowerCase() : '';
  if (opencodeAction === 'external_directory') {
    const resources = Array.isArray(toolCall.resources) ? toolCall.resources.filter((r): r is string => typeof r === 'string') : [];
    const choices = sortChoices(input.options.map((option) => acpChoice(option, agent, { yes: 'Yes, allow it', run: 'Allow', no: 'No', note: false })));
    return finish(
      {
        agent,
        action: 'wants a folder outside the project',
        subject: resources.length ? { kind: 'code', text: resources.join('\n') } : { kind: 'text', text: input.question || input.title },
        choices,
        risky: false,
      },
      rejectBase
    );
  }
  const command = extractCommand(input, toolCall);
  const filePath = command ? '' : extractPath(toolCall);
  const tool = normalizeToolName(input.toolName);
  let action: string;
  let subject: PermissionSubject | undefined;
  if (command) {
    action = 'wants to run a command';
    const cwd = getString(getRecord(toolCall.rawInput)?.cwd) || getString(toolCall.cwd);
    subject = { kind: 'command', command, ...(cwd ? { cwd } : {}) };
  } else if (filePath) {
    action = tool === 'edit' ? 'wants to edit a file' : tool ? `wants to use ${input.toolName}` : 'wants your approval';
    subject = { kind: 'code', text: filePath };
  } else {
    action = tool === 'edit' ? 'wants to edit a file' : tool === 'bash' ? 'wants to run a command' : tool ? toolAction(input.toolName) : 'wants your approval';
    const text = (input.question || input.title || '').trim();
    subject = text ? { kind: 'text', text } : undefined;
  }

  // Bubble hands a reject's message to the model as feedback.
  const note = input.provider === 'bubble';
  const choices = distinguishAlways(sortChoices(input.options.map((option) => acpChoice(option, agent, {
    yes: command ? 'Yes, run it' : 'Yes, allow it',
    run: command ? 'Run' : 'Allow',
    no: 'No',
    note,
  }))));
  const reason = input.reason?.trim();
  return finish({ agent, action, ...(reason ? { reason } : {}), subject, choices, risky: false }, rejectBase);
}

function acpChoice(
  option: AcpPermissionOption,
  agent: string,
  words: { yes: string; run: string; no: string; note: boolean }
): PermissionChoice {
  const kind = option.kind || '';
  const optionId = { optionId: option.optionId };
  if (isRejectOption(option)) {
    if (isPersistentOption(option)) {
      return {
        kind: 'reject',
        label: "No, and don't ask again",
        description: option.description || option.name,
        persistent: true,
        primaryLabel: 'Decline',
        result: { behavior: 'deny', message: DECLINED, updatedInput: optionId },
      };
    }
    return words.note
      ? { ...rejectChoice(agent, true, optionId) }
      : { kind: 'reject', label: words.no, primaryLabel: 'Decline', result: { behavior: 'deny', message: DECLINED, updatedInput: optionId } };
  }
  if (kind === 'allow_once') {
    return { kind: 'allow_once', label: words.yes, primaryLabel: words.run, result: { behavior: 'allow', scope: 'once', updatedInput: optionId } };
  }
  if (kind === 'allow_always') {
    return {
      kind: 'allow_always',
      label: DONT_ASK_AGAIN,
      // The agent's own words for the scope: "Allow for this session",
      // "Allow curl (session)", OpenCode's saved-rule description.
      description: option.description || option.name,
      primaryLabel: 'Always allow',
      result: { behavior: 'allow', scope: 'session', updatedInput: optionId },
    };
  }
  return {
    kind: 'other',
    label: option.name,
    ...(option.description ? { description: option.description } : {}),
    primaryLabel: 'Choose',
    result: { behavior: 'allow', scope: 'once', updatedInput: optionId },
  };
}

// ── Computer use, files outside the project, raw tool input ──────────────

function fromComputerUse(input: ComputerUsePermissionInput, agent: string): PermissionCardModel {
  const choices: PermissionChoice[] = [
    { kind: 'allow_once', label: 'Yes, allow it', primaryLabel: 'Allow', result: { behavior: 'allow', scope: 'once' } },
  ];
  if (input.canAllowForSession) {
    choices.push({
      kind: 'allow_always',
      label: DONT_ASK_AGAIN,
      description: 'For the rest of this session',
      primaryLabel: 'Always allow',
      result: { behavior: 'allow', scope: 'session' },
    });
  }
  if (input.canAllowUntilRevoked) {
    choices.push({
      kind: 'allow_always',
      label: 'Yes, until I revoke it',
      description: `${input.toolName} in ${input.app || 'this app'}`,
      primaryLabel: 'Allow until revoked',
      result: { behavior: 'allow', scope: 'once', computerUseGrant: 'until-revoked' },
    });
  }
  const reject = rejectChoice(agent, false, {});
  choices.push(reject);
  return finish(
    {
      agent,
      action: input.app ? `wants to use ${input.app}` : 'wants to use your computer',
      subject: {
        kind: 'details',
        ...(input.question ? { text: input.question } : {}),
        lines: input.paramLines,
        ...(input.code ? { code: input.code } : {}),
      },
      choices,
      risky: false,
    },
    reject.result
  );
}

function fromExternalFile(input: ExternalFilePermissionInput, agent: string): PermissionCardModel {
  // Only Claude's runner asks this, and it hands a deny's message to Claude.
  const reject = rejectChoice(agent, true, {});
  return finish(
    {
      agent,
      action: 'wants a file outside the project',
      subject: { kind: 'code', text: input.filePath },
      choices: [
        { kind: 'allow_once', label: 'Yes, allow it', primaryLabel: 'Allow', result: { behavior: 'allow', scope: 'once' } },
        {
          kind: 'allow_always',
          label: DONT_ASK_AGAIN,
          description: `Only ${input.toolName} on this file, in this task`,
          primaryLabel: 'Always allow',
          result: { behavior: 'allow', scope: 'session' },
        },
        reject,
      ],
      risky: false,
    },
    reject.result
  );
}

/**
 * A request whose input is the tool's own arguments (Qoder's, and any
 * agent's unknown shape). Its agent may add display-only hints: its own
 * phrasing, why it asks, the folder, what "don't ask again" covers.
 */
function fromRawTool(
  toolName: string,
  input: Record<string, unknown>,
  agent: string,
  hints: PermissionCardHints | undefined
): PermissionCardModel {
  if (toolName === 'ExitPlanMode') {
    const plan = getString(input.plan);
    return simpleCard(agent, 'wants to start building', plan ? { kind: 'text', text: plan } : undefined);
  }
  // Shown exactly as it will run: trimming is only for telling it's empty.
  const command = getString(input.command).trim() ? getString(input.command) : '';
  const path = getString(input.file_path) || getString(input.path) || getString(input.notebook_path);
  let action: string;
  let subject: PermissionSubject | undefined;
  if (command) {
    action = 'wants to run a command';
    subject = { kind: 'command', command, ...(hints?.cwd ? { cwd: hints.cwd } : {}) };
  } else if (path) {
    action = fileAction(toolName);
    subject = { kind: 'code', text: path };
  } else {
    action = toolName ? toolAction(toolName) : 'wants your approval';
    if (hints?.title) subject = { kind: 'text', text: hints.title };
  }
  const reject = rejectChoice(agent, hints?.acceptsDeclineMessage === true, {});
  const choices: PermissionChoice[] = [
    {
      kind: 'allow_once',
      label: command ? 'Yes, run it' : 'Yes, allow it',
      primaryLabel: command ? 'Run' : 'Allow',
      result: { behavior: 'allow', scope: 'once' },
    },
  ];
  if (hints?.rememberScope) {
    choices.push({
      kind: 'allow_always',
      label: DONT_ASK_AGAIN,
      description: hints.rememberScope,
      primaryLabel: 'Always allow',
      result: { behavior: 'allow', scope: 'session' },
    });
  }
  choices.push(reject);
  return finish({ agent, action, ...(hints?.description ? { reason: hints.description } : {}), subject, choices, risky: false }, reject.result);
}

function simpleCard(
  agent: string,
  action: string,
  subject: PermissionSubject | undefined,
  yes = 'Yes, allow it',
  run = 'Allow'
): PermissionCardModel {
  const reject = rejectChoice(agent, false, {});
  return finish(
    {
      agent,
      action,
      subject,
      choices: [{ kind: 'allow_once', label: yes, primaryLabel: run, result: { behavior: 'allow', scope: 'once' } }, reject],
      risky: false,
    },
    reject.result
  );
}

// ── Shared pieces ────────────────────────────────────────────────────────

function rejectChoice(agent: string, takesNote: boolean, updatedInput: Record<string, unknown>): PermissionChoice {
  const extra = Object.keys(updatedInput).length ? { updatedInput } : {};
  return takesNote
    ? {
        kind: 'reject',
        label: `No, tell ${agent} what to do instead…`,
        takesNote: true,
        primaryLabel: 'Decline',
        result: { behavior: 'deny', message: DECLINED, ...extra },
      }
    : { kind: 'reject', label: 'No', primaryLabel: 'Decline', result: { behavior: 'deny', message: DECLINED, ...extra } };
}

/**
 * One "always" option reads "Yes, and don't ask again" with the agent's
 * words for its scope below. Several differ in what they grant (Devin offers
 * this session, this project, all projects and bypass mode), so each is
 * labelled in the agent's own words instead.
 */
function distinguishAlways(choices: PermissionChoice[]): PermissionChoice[] {
  if (choices.filter((choice) => choice.kind === 'allow_always').length < 2) return choices;
  return choices.map((choice) =>
    choice.kind === 'allow_always' && choice.description
      ? { ...choice, label: choice.description, description: undefined }
      : choice
  );
}

const ORDER: Record<PermissionChoiceKind, number> = { allow_once: 0, allow_always: 1, other: 2, reject: 3 };

/** Fixed order for every agent, so 1 always means "just this once". */
function sortChoices(choices: PermissionChoice[]): PermissionChoice[] {
  return choices
    .map((choice, index) => ({ choice, index }))
    .sort((a, b) =>
      ORDER[a.choice.kind] - ORDER[b.choice.kind] ||
      Number(!!a.choice.persistent) - Number(!!b.choice.persistent) ||
      a.index - b.index)
    .map(({ choice }) => choice);
}

function finish(
  card: Omit<PermissionCardModel, 'defaultIndex' | 'declineResult' | 'stopResult'>,
  decline: PermissionResult
): PermissionCardModel {
  const declineResult: PermissionResult = { ...decline, behavior: 'deny', message: decline.message || DECLINED };
  // An agent may send no options at all; the card still needs a way out.
  const choices = card.choices.length
    ? card.choices
    : [{ kind: 'reject' as const, label: 'Dismiss', primaryLabel: 'Dismiss', result: declineResult }];
  const firstReject = choices.findIndex((choice) => choice.kind === 'reject');
  return {
    ...card,
    choices,
    defaultIndex: card.risky && firstReject >= 0 ? firstReject : 0,
    declineResult,
    stopResult: { ...declineResult, message: STOPPED },
  };
}

// An option's kind decides. Words inside an opaque id ("allow-rejected-job")
// only count for agents that send no kind at all.
function isRejectOption(option: AcpPermissionOption): boolean {
  return option.kind ? option.kind.startsWith('reject') : /reject|deny/.test(option.optionId.toLowerCase());
}

function isPersistentOption(option: AcpPermissionOption): boolean {
  return option.kind ? option.kind.endsWith('_always') : /always/.test(option.optionId.toLowerCase());
}

/** Where an agent put the command it wants to run, if it said. */
function extractCommand(input: AcpPermissionInput, toolCall: Record<string, unknown>): string {
  const meta = getRecord(toolCall._meta);
  const candidates: unknown[] = [
    meta?.['cognition.ai/editableCommand'],
    getRecord(toolCall.rawInput)?.command,
    getRecord(toolCall.rawInput)?.cmd,
    getRecord(toolCall.input)?.command,
    getRecord(toolCall.metadata)?.command,
    // Bubble passes its own request: { type: 'bash', command }.
    toolCall.type === 'bash' ? toolCall.command : undefined,
  ];
  for (const candidate of candidates) {
    const text = Array.isArray(candidate) ? candidate.filter((part) => typeof part === 'string').join(' ') : getString(candidate);
    if (text.trim()) return text;
  }
  // OpenCode names the command as the permission's resources.
  if (input.provider === 'opencode' && getString(toolCall.action).toLowerCase() === 'bash') {
    const resources = toolCall.resources;
    const text = Array.isArray(resources) ? resources.filter((r) => typeof r === 'string').join(' ') : getString(resources);
    if (text.trim()) return text;
  }
  return '';
}

function extractPath(toolCall: Record<string, unknown>): string {
  const raw = getRecord(toolCall.rawInput) || getRecord(toolCall.input);
  return getString(raw?.file_path) || getString(raw?.path) || getString(raw?.filePath) || getString(toolCall.path);
}

function normalizeToolName(name: string | undefined): string {
  const compact = (name || '').toLowerCase().replace(/[^a-z]/g, '');
  if (['bash', 'shell', 'shellcommand', 'runcommand', 'runshellcommand', 'execute', 'exec', 'terminal', 'runterminalcmd'].includes(compact)) return 'bash';
  if (['edit', 'write', 'patch', 'applypatch', 'multiedit', 'editfile', 'writefile', 'strreplace'].includes(compact)) return 'edit';
  // Free-text titles ("Run shell command: …") are not tool names.
  return name && name.length <= 40 && !/\s/.test(name) ? compact : '';
}

function isKind<T extends { kind: string }>(value: unknown, kind: string): value is T {
  return isRecord(value) && value.kind === kind;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function getRecord(value: unknown): Record<string, unknown> | undefined {
  return isRecord(value) ? value : undefined;
}

function getString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}
