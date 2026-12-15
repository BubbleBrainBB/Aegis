import Database from 'better-sqlite3';
import { closeSync, existsSync, openSync, readFileSync, readSync, readdirSync, statSync } from 'fs';
import { homedir } from 'os';
import { join, resolve } from 'path';
import { zstdDecompressSync } from 'node:zlib';

type Thread = { rolloutPath?: string; model?: string };
type OwnedThread = Thread & { rootId: string };

// Codex rollout/src/compression.rs keeps the canonical .jsonl path in the
// index even when the only file on disk is its compressed sibling.
const compressed = (file: string) => file.endsWith('.jsonl.zst');
const MAX_HEADER_BYTES = 1024 * 1024;
const MAX_DECOMPRESSED_BYTES = 256 * 1024 * 1024;

export function readCodexRollout(file: string): Buffer {
  if (!compressed(file)) return readFileSync(file);
  const data = zstdDecompressSync(readFileSync(file), { maxOutputLength: MAX_DECOMPRESSED_BYTES });
  if (!data.length) throw new Error('Empty compressed Codex rollout');
  return data;
}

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
    // Discovery also visits unrelated clients. Decode only a bounded prefix
    // until the first line is available, never a whole archive per poll.
    for (let size = 8192; size <= MAX_HEADER_BYTES; size *= 2) {
      const buffer = Buffer.allocUnsafe(size);
      const length = readSync(fd, buffer, 0, size, 0);
      const prefix = buffer.subarray(0, length);
      const data = compressed(file)
        ? zstdDecompressSync(prefix, { maxOutputLength: 4 * MAX_HEADER_BYTES })
        : prefix;
      const end = data.indexOf(10);
      if ((end < 0 ? data.length : end) > MAX_HEADER_BYTES) break;
      if (end >= 0 || length < size) {
        const meta = JSON.parse(data.toString('utf8', 0, end < 0 ? data.length : end));
        if (meta?.type === 'session_meta' && meta.payload?.id === id) return spawnParent(meta.payload.source);
        break;
      }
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
      const match = /^rollout-.*-([0-9a-f]{8}-[0-9a-f-]{27})\.jsonl(?:\.zst)?$/i.exec(entry.name);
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

function existingRollout(file: string): string | undefined {
  const plain = compressed(file) ? file.slice(0, -4) : file;
  if (regularFile(plain)) return plain;
  if (plain.endsWith('.jsonl') && regularFile(plain + '.zst')) return plain + '.zst';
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
        // Defer disk checks for unrelated threads unless two indexes compete.
        if (row.rollout_path && (!thread.rolloutPath || !existingRollout(thread.rolloutPath))) {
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
    const previous = history.get(id);
    if (!previous || (compressed(previous) && !compressed(file))) history.set(id, file);
  }
  const resolveFile = (id: string) => {
    const indexed = rows.get(id)?.rolloutPath;
    return (indexed && existingRollout(indexed)) || history.get(id);
  };
  for (const [id, file] of history) {
    if (!indexedSources.has(id) && !parents.has(id)) {
      try { link(id, historicalParent(resolveFile(id) ?? file, id)); }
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
    thread.rolloutPath = resolveFile(id);
    const stat = regularFile(thread.rolloutPath);
    stamps.push([id, thread.rootId, thread.model, thread.rolloutPath, stat?.size, stat?.mtimeMs, stat?.ctimeMs]);
  }
  return { threads, signature: JSON.stringify(stamps) };
}
