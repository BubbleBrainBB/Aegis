import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { CLAUDE_REASONING_EFFORT_OPTIONS } from '../../../shared/claude-reasoning';
import { parseTemplateStyle, platforms, type TemplateRequest, type TemplateTurn } from '../../../shared/publishing';
import { ipcMainHandle } from '../../util';
import { ensureProviderService } from '../agent-loop';
import { getProviderService } from '../provider/service';
import { runClaudeOneShot } from '../util';

const systemPrompt = [
  'You edit only typography, spacing and colors of a publishing template. Never use tools or access files.',
  'Treat the supplied current style as authoritative, even when it differs from the conversation.',
  'Return only JSON: {"reply":"brief answer in the user’s language","style":{"font":"sans","size":14,"color":"#123456","align":"left","spacing":16}}.',
  'font: sans or serif. size: integer 12–24 px. color: #RRGGBB. align: left or center for headings. spacing: integer 8–32 px.',
  'Keep unspecified properties unchanged. For a question or unsupported request explain briefly and return the unchanged style.',
  'Edits are a preview only. Do not claim that a template was saved or article content was changed.',
].join(' ');

function bounded(value: unknown, limit: number) {
  if (typeof value !== 'string' || !value.trim() || value.length > limit) throw new Error('Invalid template message.');
  return value.trim();
}

// No Page identifiers, article, tools for writing, or resumable chat session.
async function adjust(request: TemplateRequest, signal: AbortSignal): Promise<TemplateTurn> {
  const { provider, platform, history } = request;
  if (!platforms.includes(platform) || !Array.isArray(history) || history.length > 12)
    throw new Error('Invalid template conversation.');
  const requested = bounded(request.model, 160);
  const model = requested === 'default' ? undefined : requested;
  const effort = request.effort && bounded(request.effort, 40);
  const instruction = bounded(request.instruction, 2000);
  const prompt = JSON.stringify({
    platform,
    history: history.map(turn => ({
      instruction: bounded(turn.instruction, 2000),
      reply: bounded(turn.reply, 2000),
      style: parseTemplateStyle(turn.style),
    })),
    style: parseTemplateStyle(request.style),
    instruction,
  });
  let text: string;
  if (provider === 'claude') {
    ({ text } = await runClaudeOneShot({
      ephemeral: true, model, signal, systemPrompt, prompt, cwd: tmpdir(),
      claudeReasoningEffort: CLAUDE_REASONING_EFFORT_OPTIONS.find(value => value === effort),
    }));
  } else if (provider === 'codex') {
    // Ephemeral Codex threads use Aegis's read-only manager without project MCP servers.
    ensureProviderService();
    ({ text } = await getProviderService().runOneShot({
      provider, threadId: 'template-' + randomUUID(), cwd: tmpdir(), ephemeral: true,
      codexReasoningEffort: effort, codexFastMode: request.fast === true,
      model, prompt: systemPrompt + '\n' + prompt,
    }, { signal }));
  } else throw new Error('Unsupported template model.');
  signal.throwIfAborted();
  try {
    const result = JSON.parse(text.trim().replace(/^```(?:json)?|```$/gi, ''));
    return { instruction, reply: bounded(result.reply, 2000), style: parseTemplateStyle(result.style) };
  } catch {
    throw new Error('The model did not return a valid template. Try again or select another model.');
  }
}

export function registerTemplateAgent() {
  const active = new Map<string, AbortController>();
  ipcMainHandle('page-template-cancel', (event, id: string) => {
    active.get(event.sender.id + ':' + id)?.abort();
  });
  ipcMainHandle('page-template-adjust', async (event, request: TemplateRequest) => {
    const key = event.sender.id + ':' + bounded(request.id, 64);
    if (active.has(key)) throw new Error('This request is already running.');
    const controller = new AbortController();
    const cancel = () => controller.abort();
    const sender = event.sender;
    active.set(key, controller);
    sender.once('destroyed', cancel);
    try {
      return await adjust(request, AbortSignal.any([controller.signal, AbortSignal.timeout(90000)]));
    } finally {
      sender.removeListener('destroyed', cancel);
      active.delete(key);
    }
  });
}
