import { toast } from 'sonner';
import { useCallback, useState, type ReactElement } from 'react';
import { Tooltip as TooltipPrimitive } from '@base-ui-components/react/tooltip';
import { PreviewCard } from '@base-ui-components/react/preview-card';
import { FolderClosed, Folders, GitBranch, GitFork, Loader2, Monitor } from './icons';
import { useAppStore } from '../store/useAppStore';
import { findProposalForChild, useFollowUpStore } from '../store/useFollowUpStore';
import { primaryPullRequest } from '../store/useSidebarPullRequests';
import { PULL_REQUEST_STATUS, pullRequestRepo, pullRequestStatus, type PullRequestStatus } from './pull-request-status';
import { formatAge, getProjectLabel } from '../utils/sidebar-view';
import { formatTaskNumber, taskNumberLabel } from '../utils/task-mentions';
import type { GitPullRequestSummary } from '../../shared/types';
import type { SessionView } from '../types';

const SESSION_BRANCH_CACHE_TTL_MS = 30_000;

type SessionBranchCacheEntry = {
  branch: string | null;
  expiresAt: number;
};

const sessionBranchCache = new Map<string, SessionBranchCacheEntry>();
const pendingSessionBranchRequests = new Map<string, Promise<string | null>>();

export const WORKTREE_ACTION_LABELS = {
  move: 'Moving into a new worktree…',
  apply: 'Squash-merging changes back…',
  discard: 'Removing worktree…',
} as const;

export function getSessionProjectPath(session: SessionView): string | null {
  return session.projectCwd?.trim() || session.cwd?.trim() || null;
}

function getSessionBranchCwd(session: SessionView): string | null {
  return session.worktreePath?.trim() || session.cwd?.trim() || session.projectCwd?.trim() || null;
}

async function readSessionBranch(cwd: string): Promise<string | null> {
  const cached = sessionBranchCache.get(cwd);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.branch;
  }

  const pending = pendingSessionBranchRequests.get(cwd);
  if (pending) return pending;

  const request = window.electron
    .getGitBranch(cwd)
    .then((result) => (result.ok ? result.branch?.trim() || null : null))
    .catch(() => null)
    .then((branch) => {
      sessionBranchCache.set(cwd, {
        branch,
        expiresAt: Date.now() + SESSION_BRANCH_CACHE_TTL_MS,
      });
      return branch;
    })
    .finally(() => {
      pendingSessionBranchRequests.delete(cwd);
    });

  pendingSessionBranchRequests.set(cwd, request);
  return request;
}

function pullRequestsLabel(pullRequests: GitPullRequestSummary[]): string {
  if (pullRequests.length === 1) {
    return `Pull request #${pullRequests[0].number} · ${PULL_REQUEST_STATUS[pullRequestStatus(pullRequests[0])].label}`;
  }
  const counts = new Map<PullRequestStatus, number>();
  for (const pr of pullRequests) counts.set(pullRequestStatus(pr), (counts.get(pullRequestStatus(pr)) ?? 0) + 1);
  const parts = (['open', 'draft', 'merged', 'closed'] as const)
    .filter((status) => counts.has(status))
    .map((status) => `${counts.get(status)} ${PULL_REQUEST_STATUS[status].label.toLowerCase()}`);
  return `${pullRequests.length} pull requests · ${parts.join(', ')}`;
}

/**
 * The row's PR glyph: the status of the PR that speaks for the session, a
 * count when there are several, and on hover every PR the session opened.
 */
function SessionPullRequestsGlyph({
  pullRequests,
  listRow,
  onOpenChange,
}: {
  pullRequests: GitPullRequestSummary[];
  listRow: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const primary = primaryPullRequest(pullRequests)!;
  const meta = PULL_REQUEST_STATUS[pullRequestStatus(primary)];
  const label = pullRequestsLabel(pullRequests);
  return (
    <PreviewCard.Root onOpenChange={(open) => onOpenChange(open)}>
      <PreviewCard.Trigger
        delay={200}
        closeDelay={150}
        render={
          <span
            className={`flex flex-shrink-0 items-center gap-0.5 ${meta.className}`}
            aria-label={label}
            data-pull-request-count={pullRequests.length}
          >
            <meta.Icon className="h-3.5 w-3.5" aria-hidden="true" />
            {pullRequests.length > 1 ? (
              <span className="text-[11px] tabular-nums leading-none">{pullRequests.length}</span>
            ) : null}
          </span>
        }
      />
      <PreviewCard.Portal>
        <PreviewCard.Positioner side={listRow ? 'bottom' : 'right'} align={listRow ? 'end' : 'start'} sideOffset={8} collisionPadding={12} className="z-[95]">
          <PreviewCard.Popup
            style={listRow ? { maxWidth: 'calc(100vw - 24px)', maxHeight: 'min(360px, var(--available-height))' } : undefined}
            className="w-[320px] max-h-[360px] overflow-y-auto rounded-[var(--popover-radius)] border border-[var(--popover-border)] bg-[var(--popover-bg)] p-1 text-left shadow-[var(--popover-shadow-lg)] outline-none transition-[opacity,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] data-[starting-style]:opacity-0 data-[ending-style]:opacity-0"
            aria-label={label}
          >
            {pullRequests.map((pr) => {
              const status = PULL_REQUEST_STATUS[pullRequestStatus(pr)];
              return (
                <button
                  key={pr.url}
                  type="button"
                  className="block w-full rounded-md px-2.5 py-1.5 text-left transition-colors duration-150 hover:bg-[var(--sidebar-item-hover)]"
                  title={pr.url}
                  onClick={(event) => {
                    event.stopPropagation();
                    void window.electron.openExternalUrl(pr.url).then((result) => {
                      if (!result.ok) toast.error(result.message || 'Failed to open pull request.');
                    });
                  }}
                >
                  <div className={`text-[13px] leading-5 text-[var(--text-primary)] ${listRow ? 'break-words' : 'truncate'}`}>{pr.title}</div>
                  <div className="flex min-w-0 items-center gap-1.5 text-[12px] leading-4 text-[var(--text-muted)]">
                    <span className={`flex flex-shrink-0 items-center gap-1 ${status.className}`}>
                      <status.Icon className="h-3 w-3" aria-hidden="true" />
                      {status.label}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="min-w-0 truncate">{pullRequestRepo(pr.url)}</span>
                    <span className="flex-shrink-0 tabular-nums">#{pr.number}</span>
                    {pr.additions !== undefined && pr.deletions !== undefined ? (
                      <span className="flex-shrink-0 tabular-nums">
                        <span className="text-[var(--success)]">+{pr.additions}</span>{' '}
                        <span className="text-[var(--error)]">−{pr.deletions}</span>
                      </span>
                    ) : null}
                  </div>
                </button>
              );
            })}
          </PreviewCard.Popup>
        </PreviewCard.Positioner>
      </PreviewCard.Portal>
    </PreviewCard.Root>
  );
}

/**
 * A task row's git marks: a spinner while its worktree moves, then its PRs.
 * A task with no PR shows nothing here, in a worktree or not: where it runs
 * is said on its hover card.
 */
export function SessionWorktreeMarks({
  listRow = false,
  worktreeAction,
  pullRequests,
  onPullRequestsOpenChange,
}: {
  listRow?: boolean;
  worktreeAction: keyof typeof WORKTREE_ACTION_LABELS | null;
  pullRequests?: GitPullRequestSummary[] | null;
  onPullRequestsOpenChange: (open: boolean) => void;
}) {
  return (
    <>
      {worktreeAction ? (
        <span className="flex-shrink-0" title={WORKTREE_ACTION_LABELS[worktreeAction]}>
          <Loader2
            className="h-3.5 w-3.5 animate-spin text-[var(--text-muted)]"
            aria-label={WORKTREE_ACTION_LABELS[worktreeAction]}
          />
        </span>
      ) : null}
      {pullRequests?.length ? (
        <SessionPullRequestsGlyph listRow={listRow} pullRequests={pullRequests} onOpenChange={onPullRequestsOpenChange} />
      ) : null}
    </>
  );
}

const FOLDER_ROW = 'flex min-w-0 items-start gap-2';

/**
 * The card's folder line: the project's name, with two folders when the task
 * runs in a worktree of it. With `path` it can be used: a click opens the
 * folder the task works in, and its context menu copies that folder's path.
 */
function SessionFolderRow({ label, inWorktree, path }: { label: string; inWorktree: boolean; path: string | null }) {
  const Icon = inWorktree ? Folders : FolderClosed;
  const content = (
    <>
      <Icon className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-[var(--text-muted)]" aria-hidden="true" />
      <span className="min-w-0 flex-1 break-words">{label}</span>
    </>
  );
  if (!path) {
    return <div className={FOLDER_ROW} data-session-folder={inWorktree ? 'worktree' : 'project'}>{content}</div>;
  }
  return (
    // Not a <button>, and no button role: a press on one inside a hover popup
    // makes Base UI keep the card open after the pointer has left. And no
    // tooltip of its own: Base UI lets one be open at a time, so a second one
    // opening would close the card it sits on.
    <div
      data-session-folder={inWorktree ? 'worktree' : 'project'}
      data-session-folder-path={path}
      className={`${FOLDER_ROW} cursor-pointer transition-colors duration-150 hover:text-[var(--text-primary)]`}
      onClick={(event) => {
        event.stopPropagation();
        // On a Mac a Control-click is the context menu, not a click.
        if (event.button !== 0 || event.ctrlKey) return;
        void window.electron
          .openPath(path)
          .then((result) => {
            if (result && !result.ok) toast.error(result.message || 'Failed to open the folder.');
          })
          .catch(() => toast.error('Failed to open the folder.'));
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
        void window.electron
          .showSessionMenu({
            items: [{ id: 'copy-cwd', label: 'Copy Path', icon: 'copy' }],
            position: { x: event.clientX, y: event.clientY },
          })
          .then(async (action) => {
            if (action !== 'copy-cwd') return;
            await navigator.clipboard.writeText(path);
            toast.success('Path copied');
          })
          .catch(() => toast.error('Unable to copy the path.'));
      }}
    >
      {content}
    </div>
  );
}

/**
 * The card that shows when the pointer rests on a task row: its full title,
 * age, device, project, branch and where it came from. `trigger` is the row.
 */
export function SessionHoverCard({
  session,
  disabled,
  side,
  sideOffset,
  trigger,
  detail,
  listRow = false,
  hoverable = false,
}: {
  session: SessionView;
  disabled: boolean;
  side: 'bottom' | 'right';
  sideOffset: number;
  trigger: ReactElement<Record<string, unknown>>;
  /** My Tasks uses a local number and lets truncated list text wrap in the preview. */
  listRow?: boolean;
  /** What a one-line row has no room for: what the task waits for, or the start of its last answer. */
  detail?: { text: string; tone: 'muted' | 'warning' | 'error' };
  /**
   * The pointer can move from the row onto the card and use it (open the
   * task's folder, copy its path). Only where the card covers no other row:
   * beside the sidebar.
   */
  hoverable?: boolean;
}) {
  // A normal list preview must let clicks through to the rows beneath it.
  // Only take pointer events when the user needs to scroll a long preview.
  const [scrollable, setScrollable] = useState(false);
  const measurePreview = useCallback((popup: HTMLDivElement | null) => {
    if (!popup) return;
    const observer = new ResizeObserver(() => setScrollable(popup.scrollHeight > popup.clientHeight));
    observer.observe(popup);
    return () => observer.disconnect();
  }, []);
  const numberLabel = listRow ? taskNumberLabel(session) : session.number ? formatTaskNumber(session.number) : null;
  // A follow-up or sub-session names the conversation it came from (also when it is listed apart from it).
  const followUpParentId = useFollowUpStore(s => findProposalForChild(s.proposals, session.id)?.parentSessionId ?? null);
  const startedBySession = useFollowUpStore(s => findProposalForChild(s.proposals, session.id)?.kind === 'session');
  const followUpParentTitle = useAppStore(s => (followUpParentId ? s.sessions[followUpParentId]?.title : undefined));
  const [branchLookup, setBranchLookup] = useState<{
    cwd: string;
    branch: string | null;
    loading: boolean;
    expiresAt: number;
  } | null>(null);
  const inWorktree = session.envMode === 'worktree' && Boolean(session.worktreePath);
  const projectPath = getSessionProjectPath(session);
  const projectLabel = session.isChat ? 'No project' : projectPath ? getProjectLabel(projectPath) : 'No Project';
  // The folder the task works in. Another Mac's folders are not paths here, and a chat has no project folder to name.
  const folderPath = !hoverable || session.device || session.isChat
    ? null
    : (inWorktree ? session.worktreePath?.trim() : projectPath) || null;
  // A chat's folder has no branch to look up.
  const branchCwd = session.isChat ? null : getSessionBranchCwd(session);
  const storedWorktreeBranch = session.associatedWorktreeBranch?.trim() || null;
  const lookedUpBranch = branchLookup?.cwd === branchCwd ? branchLookup.branch : null;
  const branch = storedWorktreeBranch || lookedUpBranch;
  const branchLoading = Boolean(
    !storedWorktreeBranch &&
      branchCwd &&
      branchLookup?.cwd === branchCwd &&
      branchLookup.loading
  );
  const handleOpenChange = (open: boolean) => {
    if (!open || storedWorktreeBranch || !branchCwd) return;
    if (
      branchLookup?.cwd === branchCwd &&
      (branchLookup.loading || branchLookup.expiresAt > Date.now())
    ) {
      return;
    }

    const cached = sessionBranchCache.get(branchCwd);
    if (cached && cached.expiresAt > Date.now()) {
      setBranchLookup({
        cwd: branchCwd,
        branch: cached.branch,
        loading: false,
        expiresAt: cached.expiresAt,
      });
      return;
    }

    setBranchLookup({ cwd: branchCwd, branch: null, loading: true, expiresAt: 0 });
    void readSessionBranch(branchCwd).then((nextBranch) => {
      setBranchLookup({
        cwd: branchCwd,
        branch: nextBranch,
        loading: false,
        expiresAt: sessionBranchCache.get(branchCwd)?.expiresAt ?? Date.now(),
      });
    });
  };

  return (
    <TooltipPrimitive.Root disableHoverablePopup={!hoverable && !(listRow && scrollable)} disabled={disabled} onOpenChange={handleOpenChange}>
      <TooltipPrimitive.Trigger delay={420} closeDelay={hoverable ? 150 : 80} render={trigger} />

      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Positioner
          side={side}
          align="start"
          sideOffset={sideOffset}
          collisionPadding={12}
          className="z-[90]"
        >
          <TooltipPrimitive.Popup
            ref={listRow ? measurePreview : undefined}
            style={listRow ? { maxHeight: 'var(--available-height)', overflowY: 'auto', overscrollBehavior: 'contain' } : undefined}
            data-session-hover-card={hoverable ? 'hoverable' : ''}
            className="w-max min-w-[224px] max-w-[min(400px,calc(100vw-24px))] rounded-[var(--popover-radius)] border border-[var(--popover-border)] bg-[var(--popover-bg)] px-3 py-2.5 text-left text-[12px] text-[var(--text-secondary)] shadow-[var(--popover-shadow-lg)] outline-none transition-[opacity,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] data-[starting-style]:opacity-0 data-[ending-style]:opacity-0"
          >
            <div className="flex min-w-0 items-baseline gap-3">
              <div className={`min-w-0 flex-1 break-words text-[13px] font-medium leading-5 text-[var(--text-primary)] ${listRow ? '' : 'line-clamp-3'}`}>
                {session.title}
              </div>
              <div className="flex-shrink-0 text-[11px] tabular-nums text-[var(--text-muted)]">
                {numberLabel ? <span data-session-task-number>{numberLabel} · </span> : null}
                {formatAge(session.updatedAt)}
              </div>
            </div>

            {detail ? (
              <div
                data-session-hover-detail={detail.tone}
                className={`mt-1 break-words leading-[18px] ${listRow ? '' : 'line-clamp-3'} ${
                  detail.tone === 'error' ? 'text-[var(--error)]' : detail.tone === 'warning' ? 'text-[var(--warning)]' : 'text-[var(--text-muted)]'
                }`}
              >
                {detail.text}
              </div>
            ) : null}

            <div className="mt-2 space-y-1.5 leading-[18px]">
              {session.device ? (
                <div className="flex min-w-0 items-start gap-2 text-[var(--text-primary)]">
                  <Monitor className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-[var(--text-muted)]" />
                  <span className="min-w-0 flex-1 break-words">{session.device.name}</span>
                </div>
              ) : null}
              <SessionFolderRow label={projectLabel} inWorktree={inWorktree} path={folderPath} />
              {branch || branchLoading ? (
                <div className="flex min-w-0 items-start gap-2">
                  <GitBranch className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-[var(--text-muted)]" />
                  <span className={`min-w-0 flex-1 break-all ${branchLoading ? 'text-[var(--text-muted)]' : ''}`}>
                    {branchLoading ? 'Checking branch…' : branch}
                  </span>
                </div>
              ) : null}
              {followUpParentId ? (
                <div className="flex min-w-0 items-start gap-2">
                  <GitFork className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-[var(--accent)]" />
                  <span className="min-w-0 flex-1 break-words">
                    {startedBySession ? 'Started from' : 'Follow-up from'} {followUpParentTitle ? `“${followUpParentTitle}”` : 'another conversation'}
                  </span>
                </div>
              ) : null}
            </div>
          </TooltipPrimitive.Popup>
        </TooltipPrimitive.Positioner>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  );
}
