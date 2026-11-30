import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { AttachSessionPullRequestInput, GitPullRequestSummary, SessionPullRequestView } from '../../shared/types';
import * as sessions from './session-store';
import { getGitPullRequestInfo, parseGitHubRepoFromRemote, sameGitHubRepo, samePullRequest } from './git-pull-requests';
import { worktreeHoldsWork } from './worktree-work';

const exec = promisify(execFile);

function getSession(sessionId: string) {
  const session = typeof sessionId === 'string' ? sessions.getSession(sessionId) : undefined;
  if (!session || session.hidden_from_threads) throw new Error('This task is no longer available.');
  return session;
}

function pullRequestUrl(url: string) {
  if (typeof url !== 'string') throw new Error('Invalid pull request URL.');
  const match = url.match(/^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/([1-9]\d*)$/i);
  if (!match) throw new Error('Invalid GitHub pull request URL.');
  return { owner: match[1], repo: match[2], number: Number(match[3]) };
}

/**
 * A task's PR associations. `refresh` re-reads each from GitHub and stores
 * what changed, so the sidebar shows the same state as the Environment card;
 * `onStored` runs once when anything was stored.
 */
export async function listTaskPullRequests(sessionId: string, refresh = false, onStored?: () => void): Promise<SessionPullRequestView[]> {
  getSession(sessionId);
  const items = sessions.listSessionPullRequests(sessionId);
  if (!refresh) return items.map(pr => ({ ...pr, lookupStatus: 'cached' }));
  let stored = false;
  const results = await Promise.all(items.map(async pr => {
    const result = await getGitPullRequestInfo({ cwd: undefined, branch: pr.url, originRepo: pullRequestUrl(pr.url) });
    // A removed worktree must not prevent refreshing an associated PR by URL.
    const samePr = !!result.pr && await samePullRequest(result.pr.url, pr.url);
    // Skip an association removed while the lookup ran: the update would match no row anyway.
    if (samePr && (result.pr!.url !== pr.url || changed(pr, result.pr!)) &&
        sessions.listSessionPullRequests(sessionId).some(item => item.url === pr.url && item.attachedAt === pr.attachedAt)) {
      sessions.updateSessionPullRequestState(sessionId, { ...pr, ...result.pr! }, pr.url);
      stored = true;
    }
    return { ...pr, ...(samePr ? result.pr : null), lookupStatus: result.status === 'found' && !samePr ? 'unknown' as const : result.status };
  }));
  // Do not resurrect attachments removed while the network request was running
  // (nor ones folded into an association under the PR's new URL).
  const current = sessions.listSessionPullRequests(sessionId);
  if (stored) onStored?.();
  return results.filter(pr => current.some(item => item.url === pr.url && item.attachedAt === pr.attachedAt));
}

async function readEnvironment(cwd: string) {
  const read = async (args: string[]) => (await exec('git', args, { cwd, timeout: 5000 })).stdout.trim();
  const [repoRoot, headBranch, remote] = await Promise.all([
    read(['rev-parse', '--show-toplevel']),
    read(['rev-parse', '--abbrev-ref', 'HEAD']),
    read(['remote', 'get-url', 'origin']),
  ]);
  return { repoRoot, headBranch, originRepo: parseGitHubRepoFromRemote(remote) };
}

export async function attachTaskPullRequest(input: AttachSessionPullRequestInput) {
  if (!input || typeof input.cwd !== 'string' || typeof input.repoRoot !== 'string' || typeof input.headBranch !== 'string') {
    throw new Error('Invalid pull request association.');
  }
  const expected = pullRequestUrl(input.url);
  const sessionCwd = () => {
    const session = getSession(input.sessionId);
    if (session.conversation_scope === 'dm') throw new Error('This task has no project environment.');
    return session.worktree_path || session.cwd || session.project_cwd;
  };
  const verify = async () => {
    if (sessionCwd() !== input.cwd) throw new Error('Task workspace changed. Refresh and try again.');
    const env = await readEnvironment(input.cwd);
    if (env.repoRoot !== input.repoRoot || env.headBranch !== input.headBranch || env.headBranch === 'HEAD' ||
        !env.originRepo || !(await sameGitHubRepo(env.originRepo, expected))) {
      throw new Error('Repository or branch changed. Refresh and try again.');
    }
    return env;
  };
  const env = await verify();
  // Resolve from the branch, never trust the renderer's PR title, state or URL.
  const found = await getGitPullRequestInfo({ cwd: input.cwd, branch: env.headBranch, originRepo: env.originRepo });
  if (!found.pr || !(await samePullRequest(found.pr.url, input.url))) {
    throw new Error('Could not verify this branch pull request. Refresh and try again.');
  }
  await verify();
  if (sessionCwd() !== input.cwd) throw new Error('Task workspace changed. Refresh and try again.');
  const pr = { ...found.pr, repoRoot: env.repoRoot, headBranch: env.headBranch, attachedAt: Date.now() };
  const created = sessions.attachSessionPullRequest(input.sessionId, pr);
  return { created, pr: sessions.listSessionPullRequests(input.sessionId).find(item => item.url === pr.url)! };
}

export function detachTaskPullRequest(sessionId: string, url: string, attachedAt: number) {
  getSession(sessionId);
  pullRequestUrl(url);
  if (!Number.isFinite(attachedAt)) throw new Error('Invalid association timestamp.');
  sessions.detachSessionPullRequest(sessionId, url, attachedAt);
}

const SIDEBAR_REFRESH_TTL_MS = 60_000;
const SIDEBAR_LOOKUP_CONCURRENCY = 4;
/** PRs found for live worktree branches that have no explicit association. */
let branchPullRequests: Record<string, GitPullRequestSummary> = {};
let sidebarRefreshedAt = 0;
let sidebarRefresh: Promise<boolean> | null = null;

function summary(pr: GitPullRequestSummary): GitPullRequestSummary {
  return {
    number: pr.number, title: pr.title, state: pr.state, url: pr.url,
    ...(pr.isDraft !== undefined ? { isDraft: pr.isDraft } : {}),
    ...(pr.additions !== undefined ? { additions: pr.additions } : {}),
    ...(pr.deletions !== undefined ? { deletions: pr.deletions } : {}),
  };
}

function changed(before: GitPullRequestSummary, after: GitPullRequestSummary) {
  return before.state !== after.state || before.title !== after.title || before.isDraft !== after.isDraft ||
    before.additions !== after.additions || before.deletions !== after.deletions;
}

async function eachLimited<T>(items: T[], run: (item: T) => Promise<void>) {
  const queue = [...items];
  await Promise.all(Array.from({ length: Math.min(SIDEBAR_LOOKUP_CONCURRENCY, queue.length) }, async () => {
    for (let item = queue.shift(); item !== undefined; item = queue.shift()) {
      try { await run(item); } catch { /* one failed lookup must not blank the rest */ }
    }
  }));
}

/** Re-reads GitHub for every sidebar PR; resolves true when any answer changed. */
async function refreshSidebarPullRequests(): Promise<boolean> {
  let storedChange = false;
  const associations = sessions.listAllSessionPullRequests();
  // An open PR can still change; a merged or closed one is final once its
  // line counts are known (associations made before they were recorded).
  await eachLimited(associations.filter(({ pr }) => pr.state === 'open' || pr.additions === undefined), async ({ sessionId, pr }) => {
    const result = await getGitPullRequestInfo({ cwd: undefined, branch: pr.url, originRepo: pullRequestUrl(pr.url) });
    if (result.pr && (changed(pr, result.pr) || result.pr.url !== pr.url) && await samePullRequest(result.pr.url, pr.url)) {
      sessions.updateSessionPullRequestState(sessionId, { ...pr, ...result.pr }, pr.url);
      storedChange = true;
    }
  });
  const associated = new Set(associations.map(({ sessionId }) => sessionId));
  // A worktree owns its branch, so a PR on that branch belongs to the session.
  const worktrees = sessions.listSessions().filter(row =>
    row.env_mode === 'worktree' && row.worktree_path && row.conversation_scope !== 'dm' && !associated.has(row.id));
  const found: Record<string, GitPullRequestSummary> = {};
  await eachLimited(worktrees, async row => {
    const env = await readEnvironment(row.worktree_path!);
    const result = await getGitPullRequestInfo({ cwd: row.worktree_path!, branch: env.headBranch, originRepo: env.originRepo });
    if (result.pr) found[row.id] = summary(result.pr);
  });
  // Lookups finish in any order, so compare per session rather than as one string.
  const ids = new Set([...Object.keys(found), ...Object.keys(branchPullRequests)]);
  const branchChange = [...ids].some(id => {
    const before = branchPullRequests[id], after = found[id];
    return !before || !after || before.url !== after.url || changed(before, after);
  });
  branchPullRequests = found;
  sidebarRefreshedAt = Date.now();
  return storedChange || branchChange;
}

/**
 * Re-checks GitHub now, past the once-a-minute limit, after an agent merged
 * or closed a PR. A refresh already running may have read GitHub before the
 * change, so this waits for it and runs another. Resolves true when any
 * sidebar answer changed.
 */
export async function refreshSidebarPullRequestsNow(): Promise<boolean> {
  await sidebarRefresh?.catch(() => false);
  sidebarRefresh ??= refreshSidebarPullRequests().finally(() => { sidebarRefresh = null; });
  return sidebarRefresh;
}

/**
 * The PRs each sidebar session is tied to, oldest first: its explicit
 * associations, else the PR open on its worktree branch. `refresh` re-checks
 * GitHub at most once a minute; without it only stored and cached answers are
 * returned.
 */
export async function listSidebarPullRequests(refresh = false): Promise<Record<string, GitPullRequestSummary[]>> {
  if (refresh && Date.now() - sidebarRefreshedAt > SIDEBAR_REFRESH_TTL_MS) {
    sidebarRefresh ??= refreshSidebarPullRequests().finally(() => { sidebarRefresh = null; });
    await sidebarRefresh;
  }
  const result: Record<string, GitPullRequestSummary[]> = {};
  for (const [sessionId, pr] of Object.entries(branchPullRequests)) result[sessionId] = [pr];
  const associated: Record<string, GitPullRequestSummary[]> = {};
  for (const { sessionId, pr } of sessions.listAllSessionPullRequests()) (associated[sessionId] ??= []).push(summary(pr));
  return { ...result, ...associated };
}

let settledWorktrees: Promise<string[]> | null = null;

/** Sessions whose worktree has nothing left to apply back. Local git only, so each caller may ask. */
export function listSettledWorktreeSessions(): Promise<string[]> {
  settledWorktrees ??= (async () => {
    const rows = sessions.listSessions().filter(row => row.env_mode === 'worktree' && row.worktree_path);
    const settled: string[] = [];
    await eachLimited(rows, async row => {
      if (!await worktreeHoldsWork(row.worktree_path!, row.project_cwd ?? null)) settled.push(row.id);
    });
    return settled;
  })().finally(() => { settledWorktrees = null; });
  return settledWorktrees;
}
