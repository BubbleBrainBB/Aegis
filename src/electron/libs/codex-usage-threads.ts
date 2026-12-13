import Database from 'better-sqlite3';
import { closeSync, existsSync, openSync, readSync, readdirSync, statSync } from 'fs';
import { homedir } from 'os';
import { join, resolve } from 'path';

type Thread = { rolloutPath?: string; model?: string };
type OwnedThread = Thread & { rootId: string };

function spawnParent(source: unknown): string | undefined {
  const parent = (source as { subagent?: { thread_spawn?: { parent_thread_id?: unknown } } })
    ?.subagent?.thread_spawn?.parent_thread_id;
  return typeof parent === 'string' && parent ? parent : undefined;
}

// A historical rollout may be the only remaining record of a spawn. Read just
// its initial session_meta, never nested history, message text or fork ids.
function historicalParent(file: string, id: string): string | undefined {
  const fd = openSync(file, 'r');
  try {
    const chunk = Buffer.allocUnsafe(8192);
    const parts: Buffer[] = [];
    for (let i = 0; i < 128; i++) {
      const length = readSync(fd, chunk, 0, chunk.length, null);
      const end = chunk.subarray(0, length).indexOf(10);
      if (end >= 0 || !length) {
        if (end > 0) parts.push(chunk.subarray(0, end));
        const meta = JSON.parse(Buffer.concat(parts).toString('utf8'));
        if (meta?.type === 'session_meta' && meta.payload?.id === id) return spawnParent(meta.payload.source);
        break;
      }
      parts.push(Buffer.from(chunk));
    }
  } finally {
    closeSync(fd);
  }
}

function* historicalRollouts(roots: string[]) {
  const queue = [...roots];
  for (const dir of queue) {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const file = join(dir, entry.name);
      if (entry.isDirectory()) queue.push(file);
      if (!entry.isFile()) continue;
      const match = /^rollout-.*-([0-9a-f]{8}-[0-9a-f-]{27})\.jsonl$/i.exec(entry.name);
      if (match) yield { id: match[1], file };
    }
  }
}

function regularFile(file?: string) {
  try {
    if (file) {
      const stat = statSync(file);
      if (stat.isFile()) return stat;
    }
  } catch { /* Missing or inaccessible on this machine. */ }
}

export function readCodexUsageThreads(ids: Iterable<string>) {
  const homes = new Set<string>();
  const customHome = process.env.CODEX_HOME?.trim();
  if (customHome) homes.add(resolve(customHome));
  homes.add(join(homedir(), '.codex'));
  const stateHomes = new Set([process.env.CODEX_SQLITE_HOME?.trim(), ...homes]);
  const rows = new Map<string, Thread>();
  const parents = new Map<string, string | null>();
  const indexedSources = new Set<string>();
  function link(child: string, parent?: string) {
    if (!parent || !child || typeof parent !== 'string' || typeof child !== 'string') return;
    // Do not attribute conflicting copies to whichever home happened to load first.
    parents.set(child, parents.has(child) && parents.get(child) !== parent ? null : parent);
  }

  for (const home of stateHomes) {
    if (!home) continue;
    const path = resolve(home, 'state_5.sqlite');
    if (!existsSync(path)) continue;
    let db: Database.Database | undefined;
    try {
      db = new Database(path, { readonly: true, fileMustExist: true });
      try {
        const edges = db.prepare('SELECT child_thread_id AS child, parent_thread_id AS parent FROM thread_spawn_edges');
        for (const edge of edges.iterate() as Iterable<{ child: string; parent: string }>) link(edge.child, edge.parent);
      } catch { /* This index is optional and independent of the threads schema. */ }

      const schema = db.pragma('table_info(threads)') as Array<{ name: string }>;
      const columns = new Set(schema.map(row => row.name));
      if (!columns.has('id')) continue;
      const fields = ['id', 'rollout_path', 'model', 'source'].filter(field => columns.has(field));
      const query = db.prepare(`SELECT ${fields.join(', ')} FROM threads`);
      for (const row of query.iterate() as Iterable<Record<string, string | null>>) {
        if (!row.id) continue;
        const thread = rows.get(row.id) ?? {};
        if (row.rollout_path && (!thread.rolloutPath || !regularFile(thread.rolloutPath))) {
          thread.rolloutPath = row.rollout_path;
        }
        if (row.model) thread.model ??= row.model;
        rows.set(row.id, thread);
        if (row.source) {
          try {
            if (row.source.includes('thread_spawn')) link(row.id, spawnParent(JSON.parse(row.source)));
            indexedSources.add(row.id);
          } catch { /* Try the original session header below. */ }
        }
      }
    } catch { /* Other homes and retained rollouts can still contribute. */ }
    finally { db?.close(); }
  }

  const roots = [...homes].flatMap(home => [join(home, 'sessions'), join(home, 'archived_sessions')]);
  const history = new Map<string, string>();
  for (const { id, file } of historicalRollouts(roots)) {
    if (!history.has(id)) history.set(id, file);
    if (!indexedSources.has(id) && !parents.has(id)) {
      try { link(id, historicalParent(file, id)); }
      catch { /* Unreadable or incomplete headers cannot establish ownership. */ }
    }
  }

  // Traverse once after merging homes. Direct bindings win over ancestors,
  // and each native thread is visited at most once even in cyclic indexes.
  const children = new Map<string, string[]>();
  for (const [child, parent] of parents) {
    if (!parent) continue;
    const list = children.get(parent) ?? [];
    list.push(child);
    children.set(parent, list);
  }
  const threads = new Map<string, OwnedThread>();
  for (const id of ids) threads.set(id, { rootId: id });
  const stamps = [];
  for (const [id, thread] of threads) {
    for (const child of children.get(id) ?? []) {
      if (!threads.has(child)) threads.set(child, { rootId: thread.rootId });
    }
    const row = rows.get(id);
    thread.model = row?.model;
    thread.rolloutPath = row?.rolloutPath;
    let stat = regularFile(thread.rolloutPath);
    if (!stat) {
      thread.rolloutPath = history.get(id);
      stat = regularFile(thread.rolloutPath);
    }
    stamps.push([id, thread.rootId, thread.model, thread.rolloutPath, stat?.size, stat?.mtimeMs, stat?.ctimeMs]);
  }
  return { threads, signature: JSON.stringify(stamps) };
}
