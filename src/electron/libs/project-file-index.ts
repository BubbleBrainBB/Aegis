import { promises as fsPromises } from 'fs';
import { basename, isAbsolute, join, relative, resolve, sep } from 'path';

// Obsidian resolves a bare embed name like ![[clip.mp4]] anywhere in the
// vault, so attachments may live in another folder than the note. Index file
// names per project root briefly so a note full of embeds walks the tree once.
const PROJECT_FILE_INDEX_TTL_MS = 10_000;
const PROJECT_FILE_INDEX_MAX_ENTRIES = 50_000;
const projectFileIndexCache = new Map<string, Promise<Map<string, string[]>>>();

async function buildProjectFileIndex(rootReal: string): Promise<Map<string, string[]>> {
  const files = new Map<string, string[]>();
  const queue = [rootReal];
  let seen = 0;
  // Breadth-first, so the shallowest match comes first, as in Obsidian.
  for (let i = 0; i < queue.length && seen < PROJECT_FILE_INDEX_MAX_ENTRIES; i++) {
    const dir = queue[i];
    let entries;
    try {
      entries = await fsPromises.readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (seen >= PROJECT_FILE_INDEX_MAX_ENTRIES) break;
      seen += 1;
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
      const fullPath = join(dir, entry.name);
      if (entry.isDirectory()) queue.push(fullPath);
      else if (entry.isFile()) {
        const key = entry.name.toLowerCase();
        const paths = files.get(key);
        if (paths) paths.push(fullPath);
        else files.set(key, [fullPath]);
      }
    }
  }
  return files;
}

function projectFileIndex(root: string): Promise<Map<string, string[]>> {
  const cached = projectFileIndexCache.get(root);
  if (cached) return cached;
  // Share even a slow in-flight walk. Drop the completed index after the burst
  // of preview requests, including roots the user never opens again.
  const files = buildProjectFileIndex(root).then(index => {
    setTimeout(() => projectFileIndexCache.delete(root), PROJECT_FILE_INDEX_TTL_MS).unref();
    return index;
  }, error => {
    projectFileIndexCache.delete(root);
    throw error;
  });
  projectFileIndexCache.set(root, files);
  return files;
}

/** Relative paths only. A transcript preview never needs the whole project tree. */
export async function findProjectMediaPaths(cwd: string, requestedPath: string): Promise<string[]> {
  const name = requestedPath.replace(/\\/g, '/').replace(/^\.\//, '');
  if (!cwd || !name || isAbsolute(name) || name.includes('\0') || name.split('/').includes('..')) return [];
  const root = await fsPromises.realpath(cwd).catch(() => null);
  if (!root) return [];
  const exact = await fsPromises.realpath(resolve(root, name)).catch(() => null);
  if (exact) {
    const rel = relative(root, exact);
    if (rel && rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel)
      && (await fsPromises.stat(exact).catch(() => null))?.isFile()) return [name];
  }
  const base = basename(name);
  const paths = (await projectFileIndex(root)).get(base.toLowerCase()) ?? [];
  return paths.filter(path => basename(path) === base).map(path => relative(root, path).split(sep).join('/'));
}

export async function findProjectFileByName(cwd: string, fileName: string): Promise<string | null> {
  const name = basename(fileName.trim());
  if (!cwd || !name || name !== fileName.trim()) return null;
  let rootReal: string;
  try {
    rootReal = await fsPromises.realpath(cwd);
  } catch {
    return null;
  }
  return (await projectFileIndex(rootReal)).get(name.toLowerCase())?.[0] ?? null;
}
