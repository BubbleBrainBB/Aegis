import { opensTurn } from '../../../shared/turn-boundary';
import { uniquePictures, type TaskPicture } from '../../../shared/remote/pictures';
import type { MainBotDb } from './store';
import { GET_TASK_TOOL, mainBotReportTitles, mainBotToolNameOf } from '../../../shared/main-bot';
import { isRemoteSessionId, parseTaskReferenceLink } from '../../../shared/session-links';
import type { StreamMessage } from '../../../shared/types';

/** Only the real follow-up prompt can be matched. The dispatch journal records the
 * interval during which it was delivered. Bare titles or paths are insufficient. */
export function recoverReportSources(db: MainBotDb, messages: StreamMessage[]) {
  type Dispatch = { task_id: string; title: string; device: string; report_at: number; report_read_at: number; created_at: number };
  let remote: Dispatch[] | undefined;
  return messages.map(message => {
    if (message.type !== 'user_prompt' || message.workflowPrompt !== 'follow-up' || message.reportPictures !== undefined) return message;
    const titles = mainBotReportTitles(message.prompt);
    if (!titles) return message;
    remote ??= (db.prepare(`SELECT task_id, title, device, report_at, report_read_at, created_at
      FROM main_bot_dispatches WHERE task_id LIKE 'rh-%'`).all() as Dispatch[])
      .filter(row => isRemoteSessionId(row.task_id));
    const at = message.createdAt;
    // A second report overwrites the dispatch row. Never reinterpret a possible
    // remote report as local just because the original time interval is gone.
    const possible = remote.filter(row => !at || Number(row.created_at) <= at);
    if (!possible.length) return message;
    const sources = possible.filter(row => at && row.report_at && row.report_at <= at &&
      row.report_read_at >= at && row.report_read_at <= at + 60000 && titles.includes(row.title))
      .map(row => ({ sessionId: row.task_id, device: row.device, before: Number(row.report_at) }));
    if (sources.length) return { ...message, reportSources: sources };
    // A matching local delivery remains usable alongside unrelated remote tasks.
    const local = at ? db.prepare(`SELECT title FROM main_bot_dispatches WHERE task_id NOT LIKE 'rh-%'
      AND report_at <= ? AND report_read_at BETWEEN ? AND ?`).all(at, at, at + 60000) as {title:string}[] : [];
    return titles.every(title => local.some(row => row.title === title) && !possible.some(row => row.title === title))
      ? message : { ...message, reportPictures: [] };
  });
}

/** Prior get_task calls have no trusted picture catalog. A remote tool
 * argument or structured result can DISABLE local links, never authorize
 * a lookup, even if the transcript came from an untrusted provider. */
export function remoteLookupEvidence(message: StreamMessage) {
  if (message.type !== 'assistant' && message.type !== 'user') return false;
  if (!Array.isArray(message.message.content)) return false;
  return message.message.content.some(block => {
    if (block.type === 'tool_use' && mainBotToolNameOf(block.name) === GET_TASK_TOOL) {
      const ref = block.input?.task;
      return typeof ref === 'string' && isRemoteSessionId(parseTaskReferenceLink(ref.trim()) ?? ref.trim());
    }
    if (block.type === 'tool_result' && typeof block.content === 'string' && block.content.includes('"lastReply"')) {
      try {
        const result = JSON.parse(block.content);
        return typeof result?.lastReply === 'string' && typeof result.id === 'string' && isRemoteSessionId(result.id);
      } catch { return false; }
    }
    return false;
  });
}

export function guardLegacyLookups(messages: StreamMessage[]) {
  const page = [...messages];
  let start = 0;
  for (let i = 0; i < page.length; i++) {
    if (opensTurn(page[i])) start = i;
    if (page[start].reportPictures == null && remoteLookupEvidence(page[i])) {
      page[start] = { ...page[start], reportPictures: [] };
    }
  }
  return page;
}

// Older deliveries have no bound task ids. Only match a unique journal
// interval for every title. Read the dispatches at most once per page.
function legacyTaskResolver(db: MainBotDb) {
  type Delivery = {
    task_id: string; title: string; report_status: string; report_at: number;
    created_at: number; report_read_at: number; bot_id: string | null; assigned_at: number | null;
  };
  let journal: Delivery[] | undefined;
  return (message: StreamMessage): StreamMessage => {
    if (message.type !== 'user_prompt' || message.workflowPrompt !== 'follow-up' || message.reportTasks || message.steer) return message;
    const at = message.createdAt;
    const titles = mainBotReportTitles(message.prompt);
    if (!at || !titles?.length) return message;
    if (!journal) {
      const bots = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='bot_tasks'").get();
      journal = db.prepare(`SELECT d.task_id, d.title, d.created_at, d.report_at, d.report_read_at, d.report_status,
          ${bots ? 'b.bot_id, b.created_at' : 'NULL AS bot_id, NULL'} AS assigned_at
        FROM main_bot_dispatches d ${bots ? 'LEFT JOIN bot_tasks b ON d.task_id = b.session_id' : ''}
        WHERE d.report_read_at IS NOT NULL AND d.report_at IS NOT NULL`).all() as Delivery[];
    }
    const rows = journal.filter(row => row.created_at <= at && row.report_at <= at &&
      row.report_read_at >= at && row.report_read_at <= at + 60000);
    if (rows.length !== titles.length || new Set(titles).size !== titles.length) return message;
    const byTitle = new Map(rows.map(row => [row.title, row]));
    const ordered: Delivery[] = [];
    for (const title of titles) {
      const row = byTitle.get(title);
      if (!row) return message;
      ordered.push(row);
    }
    const reportTasks = ordered.map(row => ({
      sessionId: row.task_id,
      title: row.title,
      botId: row.report_status !== 'note' && row.assigned_at != null && row.assigned_at <= at ? row.bot_id : null,
    }));
    return { ...message, reportTasks };
  };
}

/** Pagination can split the reply from its hidden report prompt. Carry the
 * scope until the opener is loaded, without adding another gallery row. */
export function scopeReportPage(db: MainBotDb, messages: StreamMessage[], preceding?: StreamMessage, priorRemote = false) {
  const recoverTaskLinks = legacyTaskResolver(db);
  const page = guardLegacyLookups(recoverReportSources(db, messages)).map(recoverTaskLinks);
  if (preceding && page.length && !opensTurn(page[0])) {
    const [opener] = recoverReportSources(db, [preceding]);
    const { reportTasks } = recoverTaskLinks(opener);
    if (reportTasks?.length) page[0] = { ...page[0], reportTasks };
    if (opener.reportPictures || opener.reportSources) {
      page[0] = { ...page[0], reportPictures: opener.reportPictures ?? [] };
    } else if (priorRemote && opener.reportPictures !== null) {
      page[0] = { ...page[0], reportPictures: [] };
    }
  }
  // No inherited file authority from an earlier page. An explicit local
  // delivery (null) still owns its own turn.
  return priorRemote ? page.map(message => opensTurn(message) && message.reportPictures === undefined
    ? { ...message, reportPictures: [] } : message) : page;
}

export function reportedTurn(messages: { role: string; text: string; steer?: boolean; pictures?: TaskPicture[] }[]) {
  let last = messages.length - 1;
  while (last >= 0 && (messages[last].role !== 'user' || messages[last].steer)) last--;
  const turn = messages.slice(last + 1).filter(m => m.role !== 'user');
  return {
    asked: last >= 0 ? messages[last].text : null,
    pictures: uniquePictures(turn.flatMap(m => m.pictures ?? [])),
    reply: turn.filter(m => m.role === 'assistant' && m.text.trim()).map(m => m.text).join('\n\n').trim(),
  };
}
