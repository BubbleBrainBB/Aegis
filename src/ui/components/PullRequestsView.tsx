import { useAppPreferences } from '../store/useAppPreferences';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { useAppStore } from '../store/useAppStore';
import { toggleSidebar } from '../store/sidebar-collapse';
import { toast } from 'sonner';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  CircleDashed,
  CircleX,
  Clock,
  CollapseDiagonal,
  ExpandDiagonal,
  ExternalLink,
  Filter,
  Eye,
  Folders,
  GitBranch,
  GitCommit,
  Link,
  GitPullRequest,
  GitPullRequestDraft,
  Loader2,
  MoreHorizontal,
  RefreshCw,
  Search,
  SlidersHorizontal,
  UserCheck,
  UserExclamation,
  UserQuestion,
  X,
} from './icons';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuCheckboxItem,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuGroup,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from './ui/dropdown-menu';
import { FileDiff, Virtualizer } from '@pierre/diffs/react';
import { DiffStatLabel } from './DiffStatLabel';
import { ExpandAllGlyph, SplitDiffGlyph } from './diff-glyphs';
import { FileTypeIcon } from './FileTypeIcon';
import { MDContent } from '../render/markdown';
import {
  basenameOfDiffPath,
  parseWorkspacePatch,
  type AegisDiffFile,
} from '../utils/aegis-diff-rendering';
import type {
  PullRequestCheckItem,
  PullRequestCheckState,
  PullRequestCommit,
  PullRequestDetail,
  PullRequestListResult,
  PullRequestSummary,
} from '../types';
import { isImeComposing } from '../utils/ime';

type ReviewSection = 'authored' | 'reviewing';
type DetailTab = 'summary' | 'code';

const DETAIL_TABS: Array<{ id: DetailTab; label: string }> = [
  { id: 'summary', label: 'Summary' },
  { id: 'code', label: 'Changes' },
];

// Matches AegisDiffPanel's unified-mode rendering.
const PR_DIFF_OPTIONS = {
  diffStyle: 'unified' as const,
  hunkSeparators: 'line-info-basic' as const,
  disableFileHeader: true,
  stickyHeader: false,
  overflow: 'scroll' as const,
  diffIndicators: 'bars' as const,
  lineDiffType: 'word' as const,
  useCSSClasses: true,
  tokenizeMaxLineLength: 400,
};

const PR_LIST_WIDTH_KEY = 'aegis-pr-list-width';
const PR_LIST_MIN_WIDTH = 300;
const PR_LIST_MAX_WIDTH = 680;
// Follow the reference window proportions until the divider has been dragged.
const PR_LIST_DEFAULT_WIDTH = 'clamp(300px, 24.5vw, 468px)';

function readStoredListWidth(): number | null {
  try {
    const stored = Number(window.localStorage.getItem(PR_LIST_WIDTH_KEY));
    if (Number.isFinite(stored) && stored > 0) {
      return Math.min(PR_LIST_MAX_WIDTH, Math.max(PR_LIST_MIN_WIDTH, stored));
    }
  } catch {
    // storage unavailable
  }
  return null;
}

const REVIEW_SECTIONS: Array<{ id: ReviewSection; label: string }> = [
  { id: 'authored', label: 'Authored by me' },
  { id: 'reviewing', label: 'Needs my review' },
];

function formatAge(iso: string): string {
  const then = Date.parse(iso);
  if (!Number.isFinite(then)) return '';
  const seconds = Math.max(0, Math.floor((Date.now() - then) / 1000));
  if (seconds < 3600) return `${Math.max(1, Math.floor(seconds / 60))}m`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3600)}h`;
  if (seconds < 7 * 86_400) return `${Math.floor(seconds / 86_400)}d`;
  if (seconds < 30 * 86_400) return `${Math.floor(seconds / (7 * 86_400))}w`;
  return `${Math.floor(seconds / (30 * 86_400))}mo`;
}

function matchesQuery(pr: PullRequestSummary, query: string): boolean {
  if (!query) return true;
  const blob = `${pr.url} ${pr.repo}#${pr.number} ${pr.title} ${pr.repo} ${pr.headRefName || ''} ${pr.author}`.toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .every((term) => blob.includes(term));
}

/**
 * Bot comments pad decorative logos with `&nbsp;` runs; once the logo is
 * hidden those non-collapsing spaces read as a hole in the sentence. Regular
 * spaces collapse away in HTML rendering.
 */
function normalizePrMarkdown(body: string): string {
  return body.replace(/&nbsp;|\u00a0/g, ' ');
}

function formatTimestamp(iso: string): string {
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return '';
  return new Date(time).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' });
}

const CHECK_ITEM_PRESENTATION: Record<
  PullRequestCheckItem['state'],
  { label: string; tone: string; Icon: typeof CheckCircle2 }
> = {
  passed: { label: 'Passed', tone: 'text-emerald-600 dark:text-emerald-400', Icon: CheckCircle2 },
  failed: { label: 'Failed', tone: 'text-red-600 dark:text-red-400', Icon: CircleX },
  pending: { label: 'Running', tone: 'text-amber-600 dark:text-amber-400', Icon: Loader2 },
  skipped: { label: 'Skipped', tone: 'text-[var(--text-muted)]', Icon: CircleDashed },
  neutral: { label: 'Neutral', tone: 'text-[var(--text-muted)]', Icon: CircleDashed },
};

function CommentAvatar({
  login,
  avatarUrl,
  sizeClassName = 'h-6 w-6',
}: {
  login: string;
  avatarUrl?: string;
  sizeClassName?: string;
}) {
  const [failedSrc, setFailedSrc] = useState('');
  const src = avatarUrl || (login ? `https://github.com/${login}.png?size=48` : '');
  return (
    <span
      aria-hidden="true"
      className={`relative flex ${sizeClassName} shrink-0 items-center justify-center overflow-hidden rounded-full bg-[var(--bg-tertiary)] text-[11px] font-semibold text-[var(--text-secondary)]`}
    >
      {(login || '?').slice(0, 1).toUpperCase()}
      {src && src !== failedSrc && (
        <img src={src} onError={() => setFailedSrc(src)} alt="" className="absolute inset-0 h-full w-full object-cover" />
      )}
    </span>
  );
}

/**
 * Compact single-line file header matching the codex app's Code tab: path
 * left, diffstat right, trailing chevron — no status line or type icon.
 */
function PrDiffFileCard({
  file,
  expanded,
  onToggle,
  options = PR_DIFF_OPTIONS,
}: {
  file: AegisDiffFile;
  expanded: boolean;
  onToggle: () => void;
  options?: Parameters<typeof FileDiff>[0]['options'];
}) {
  return (
    <section data-aegis-diff-file={file.path} className="overflow-hidden rounded-lg">
      <button
        type="button"
        onClick={onToggle}
        className="flex min-h-[44px] w-full items-center gap-3 rounded-lg px-4 py-2.5 text-left transition-colors hover:bg-[var(--bg-secondary)]"
      >
        <span
          className="min-w-0 flex-1 truncate text-[13px] font-medium text-[var(--text-primary)]"
          title={file.path}
        >
          {file.path}
        </span>
        <DiffStatLabel additions={file.addedLines} deletions={file.removedLines} />
        <ChevronDown
          className={`h-4 w-4 shrink-0 text-[var(--text-muted)] transition-transform ${
            expanded ? '' : '-rotate-90'
          }`}
        />
      </button>

      {expanded ? (
        <div className="aegis-diff-body bg-[var(--bg-primary)]">
          {file.diff ? (
            <FileDiff
              fileDiff={file.diff}
              options={options}
              disableWorkerPool
              className="aegis-file-diff"
            />
          ) : (
            <div className="px-4 py-3 text-xs text-[var(--text-muted)]">
              No inline diff captured for this file.
            </div>
          )}
        </div>
      ) : null}
    </section>
  );
}

type RowStatus = { key: string; label: string; tone: string; Icon: typeof CheckCircle2 };

const ROW_CHECK_STATUS: Partial<Record<PullRequestCheckState, Omit<RowStatus, 'key' | 'label'>>> = {
  success: { tone: 'text-emerald-600 dark:text-emerald-400', Icon: CheckCircle2 },
  failure: { tone: 'text-red-600 dark:text-red-400', Icon: CircleX },
  pending: { tone: 'text-amber-600 dark:text-amber-400', Icon: Clock },
};

function rowStatuses(pr: PullRequestSummary): RowStatus[] {
  const statuses: RowStatus[] = [];
  const check = pr.checkState ? ROW_CHECK_STATUS[pr.checkState] : undefined;
  if (check) statuses.push({ key: 'checks', label: pr.checkSummary || 'Checks', ...check });

  if (pr.reviewDecision === 'CHANGES_REQUESTED') {
    statuses.push({ key: 'review', label: 'Changes requested', tone: 'text-red-600 dark:text-red-400', Icon: UserExclamation });
  } else if (pr.reviewDecision === 'APPROVED') {
    statuses.push({ key: 'review', label: 'Approved', tone: 'text-emerald-600 dark:text-emerald-400', Icon: UserCheck });
  } else if (pr.role !== 'authored') {
    statuses.push({ key: 'review', label: 'Your review is requested', tone: 'text-[var(--text-primary)]', Icon: Eye });
  } else if (pr.reviewDecision === 'REVIEW_REQUIRED') {
    statuses.push({ key: 'review', label: 'Review required', tone: 'text-[var(--text-muted)]', Icon: UserQuestion });
  }

  if (pr.mergeable === 'CONFLICTING') {
    statuses.push({ key: 'conflict', label: 'Merge conflicts', tone: 'text-amber-600 dark:text-amber-400', Icon: AlertTriangle });
  }
  return statuses;
}

function PullRequestRowStatus({ pr }: { pr: PullRequestSummary }) {
  const statuses = rowStatuses(pr);
  if (statuses.length === 0) return null;
  return (
    <span className="flex items-center gap-1">
      {statuses.map(({ key, label, tone, Icon }) => (
        <span key={key} role="img" aria-label={label} title={label} className={tone}>
          <Icon className="h-3.5 w-3.5" />
        </span>
      ))}
    </span>
  );
}

function ChecksBadge({ detail }: { detail: PullRequestDetail }) {
  const { state, summary } = detail.checks;
  const tone =
    state === 'success'
      ? 'text-emerald-600 dark:text-emerald-400'
      : state === 'failure'
        ? 'text-red-600 dark:text-red-400'
        : 'text-[var(--text-secondary)]';
  return <span className={`text-[13px] ${tone}`}>{summary}</span>;
}

export function PullRequestsView({ sidebarHost }: { sidebarHost: HTMLDivElement | null }) {
  const [result, setResult] = useState<PullRequestListResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [collapsedSections, setCollapsedSections] = useState({ authored: false, reviewing: false });
  const [sections, setSections] = useState({ authored: true, reviewing: true });
  const [density, setDensity] = useState('detailed');
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<PullRequestDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [merging, setMerging] = useState(false);
  const [confirmMerge, setConfirmMerge] = useState(false);
  const [togglingDraft, setTogglingDraft] = useState(false);
  const detailFullscreen = useAppStore((state) => state.reviewSidebarCollapsed);
  const [diffRenderMode, setDiffRenderMode] = useState<'unified' | 'split'>('unified');
  const [showFileTree, setShowFileTree] = useState(false);
  const [treeFilter, setTreeFilter] = useState('');
  const [diffWordWrap, setDiffWordWrap] = useState(false);
  const [diffWordDiffs, setDiffWordDiffs] = useState(true);
  const diffMarkers = useAppPreferences(s => s.diffMarkers);
  const diffOptions = useMemo(
    () => ({
      ...PR_DIFF_OPTIONS,
      diffIndicators: diffMarkers === 'signs' ? 'classic' as const : 'bars' as const,
      diffStyle: diffRenderMode,
      overflow: (diffWordWrap ? 'wrap' : 'scroll') as 'wrap' | 'scroll',
      lineDiffType: (diffWordDiffs ? 'word' : 'none') as 'word' | 'none',
    }),
    [diffRenderMode, diffWordDiffs, diffWordWrap, diffMarkers]
  );
  const [checksExpanded, setChecksExpanded] = useState(true);
  const [commentDraft, setCommentDraft] = useState('');
  const [postingComment, setPostingComment] = useState(false);
  const [listWidth, setListWidth] = useState(readStoredListWidth);
  const listPanelRef = useRef<HTMLElement>(null);
  const listWidthRef = useRef(listWidth);
  listWidthRef.current = listWidth;
  const [detailTab, setDetailTab] = useState<DetailTab>('summary');
  const [codeFiles, setCodeFiles] = useState<AegisDiffFile[] | null>(null);
  const [codeError, setCodeError] = useState<string | null>(null);
  const [codeLoading, setCodeLoading] = useState(false);
  const [expandedDiffKeys, setExpandedDiffKeys] = useState<Set<string>>(new Set());
  const [commits, setCommits] = useState<PullRequestCommit[] | null>(null);
  const [activity, setActivity] = useState<'All activity' | 'Commits' | 'Comments'>('All activity');
  const [commitsLoading, setCommitsLoading] = useState(false);
  /** PR id whose diff/commits fetch has been issued — dedupes without putting
   *  loading flags in effect deps (a self-cancelling loop otherwise). */
  const codeRequestRef = useRef<string | null>(null);
  const commitsRequestRef = useRef<string | null>(null);

  const handleResizeStart = (event: ReactMouseEvent) => {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = listPanelRef.current?.getBoundingClientRect().width;
    if (!startWidth) return;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';

    const onMove = (moveEvent: MouseEvent) => {
      const next = Math.min(
        PR_LIST_MAX_WIDTH,
        Math.max(PR_LIST_MIN_WIDTH, startWidth + (moveEvent.clientX - startX))
      );
      setListWidth(next);
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      try {
        if (listWidthRef.current !== null) window.localStorage.setItem(PR_LIST_WIDTH_KEY, String(listWidthRef.current));
      } catch {
        // storage unavailable
      }
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const load = useCallback(async (forceReload: boolean) => {
    setLoading(true);
    try {
      const next = await window.electron.listPullRequests(forceReload);
      setResult(next);
      setSelectedId((current) =>
        current && next.prs.some((pr) => pr.id === current) ? current : next.prs[0]?.id || null
      );
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to load pull requests.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(false);
  }, [load]);

  const prs = result?.prs || [];
  const filtered = useMemo(
    () => prs.filter(pr => matchesQuery(pr, query.trim()) && (pr.role === 'both' ? sections.authored || sections.reviewing : sections[pr.role])),
    [prs, query, sections]
  );
  const selected = useMemo(
    () => prs.find((pr) => pr.id === selectedId) || null,
    [prs, selectedId]
  );

  const loadDetail = useCallback(
    async (forceReload: boolean) => {
      if (!selected) return;
      setDetailLoading(true);
      try {
        setDetail(
          await window.electron.getPullRequestDetail({
            repo: selected.repo,
            number: selected.number,
            forceReload,
          })
        );
      } catch (error) {
        setDetail(null);
        toast.error(error instanceof Error ? error.message : 'Failed to load PR details.');
      } finally {
        setDetailLoading(false);
      }
    },
    [selected]
  );

  useEffect(() => {
    setConfirmMerge(false);
    setCommentDraft('');
    setDetailTab('summary');
    setCodeFiles(null);
    setCodeError(null);
    setCommits(null);
    setActivity('All activity');
    setTreeFilter('');
    codeRequestRef.current = null;
    commitsRequestRef.current = null;
    if (!selected) {
      setDetail(null);
      return;
    }
    void loadDetail(false);
  }, [loadDetail, selected]);

  // Load the diff when Changes first opens for this PR.
  useEffect(() => {
    if (!selected || detailTab !== 'code') return;
    if (codeRequestRef.current === selected.id) return;
    const requestId = selected.id;
    codeRequestRef.current = requestId;
    setCodeLoading(true);
    setCodeError(null);
    void (async () => {
      try {
        const { diff } = await window.electron.getPullRequestDiff({
          repo: selected.repo,
          number: selected.number,
        });
        if (codeRequestRef.current !== requestId) return;
        const parsed = parseWorkspacePatch(diff);
        setCodeFiles(parsed.files);
        setCodeError(parsed.files.length === 0 ? parsed.parseError : null);
        setExpandedDiffKeys(new Set(parsed.files.map((file) => file.key)));
      } catch (error) {
        if (codeRequestRef.current !== requestId) return;
        setCodeFiles([]);
        setCodeError(error instanceof Error ? error.message : 'Failed to load the diff.');
      } finally {
        if (codeRequestRef.current === requestId) setCodeLoading(false);
      }
    })();
  }, [detailTab, selected]);

  useEffect(() => {
    if (!selected || detailTab !== 'summary') return;
    if (commitsRequestRef.current === selected.id) return;
    const requestId = selected.id;
    commitsRequestRef.current = requestId;
    setCommitsLoading(true);
    void (async () => {
      try {
        const next = await window.electron.getPullRequestCommits({
          repo: selected.repo,
          number: selected.number,
        });
        if (commitsRequestRef.current !== requestId) return;
        setCommits(next.commits);
      } catch (error) {
        if (commitsRequestRef.current !== requestId) return;
        setCommits([]);
        toast.error(error instanceof Error ? error.message : 'Failed to load commits.');
      } finally {
        if (commitsRequestRef.current === requestId) setCommitsLoading(false);
      }
    })();
  }, [detailTab, selected]);

  const treeGroups = useMemo(() => {
    if (!codeFiles) return [] as Array<[string, AegisDiffFile[]]>;
    const needle = treeFilter.trim().toLowerCase();
    const filtered = needle
      ? codeFiles.filter((file) => file.path.toLowerCase().includes(needle))
      : codeFiles;
    const byDir = new Map<string, AegisDiffFile[]>();
    for (const file of filtered) {
      const base = basenameOfDiffPath(file.path);
      const dir = file.path.slice(0, Math.max(0, file.path.length - base.length - 1));
      const list = byDir.get(dir) ?? [];
      list.push(file);
      byDir.set(dir, list);
    }
    return [...byDir.entries()];
  }, [codeFiles, treeFilter]);

  const toggleDiffFile = (key: string) => {
    setExpandedDiffKeys((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handlePostComment = async () => {
    if (!detail || !commentDraft.trim() || postingComment) return;
    setPostingComment(true);
    try {
      const outcome = await window.electron.addPullRequestComment({
        repo: detail.repo,
        number: detail.number,
        body: commentDraft,
      });
      if (!outcome.ok) {
        toast.error(outcome.message || 'Failed to post the comment.');
        return;
      }
      setCommentDraft('');
      await loadDetail(true);
    } finally {
      setPostingComment(false);
    }
  };

  const handleSetDraft = async (draft: boolean) => {
    if (!detail || detail.isDraft === draft || togglingDraft) return;
    setTogglingDraft(true);
    try {
      const outcome = await window.electron.setPullRequestDraft({
        repo: detail.repo,
        number: detail.number,
        draft,
      });
      if (!outcome.ok) {
        toast.error(outcome.message || 'Failed to update the draft state.');
        return;
      }
      toast.success(draft ? 'Converted to draft.' : 'Marked ready for review.');
      await Promise.all([loadDetail(true), load(true)]);
    } finally {
      setTogglingDraft(false);
    }
  };

  const handleMerge = async () => {
    if (!detail) return;
    if (!confirmMerge) {
      setConfirmMerge(true);
      return;
    }
    setMerging(true);
    try {
      const outcome = await window.electron.mergePullRequest({
        repo: detail.repo,
        number: detail.number,
        method: 'merge',
      });
      if (!outcome.ok) {
        toast.error(outcome.message || 'Merge failed.');
        return;
      }
      toast.success(`Merged ${detail.repo}#${detail.number}`);
      await load(true);
    } finally {
      setMerging(false);
      setConfirmMerge(false);
    }
  };

  const listError = result?.error;

  return (
    <div className="flex min-h-0 min-w-0 flex-1 bg-[var(--bg-primary)]">
      {sidebarHost && createPortal(<>
        <section
          ref={listPanelRef}
          aria-label="Code Review"
          className="aegis-sidebar-panel flex min-h-0 shrink-0 flex-col"
          style={{ width: listWidth ?? PR_LIST_DEFAULT_WIDTH, maxWidth: '45vw' }}
        >
          <header className="flex h-11 shrink-0 items-center justify-between px-3">
            <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">Code Review</h2>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button type="button" aria-label="Pull request list options" title="List options" className="inline-flex h-7 w-7 items-center justify-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--bg-tertiary)] aria-expanded:bg-[var(--bg-tertiary)]">
                  <SlidersHorizontal className="h-4 w-4" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-[214px] rounded-2xl">
                <DropdownMenuGroup>
                  <DropdownMenuLabel className="normal-case tracking-normal">View</DropdownMenuLabel>
                  <DropdownMenuRadioGroup value={density} onValueChange={setDensity}>
                    {(['compact', 'detailed'] as const).map(mode => (
                      <DropdownMenuRadioItem key={mode} value={mode} className="justify-between px-2.5">
                        {mode === 'compact' ? 'Compact' : 'Detailed'}
                        {mode === density && <Check aria-hidden="true" className="h-4 w-4" />}
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuGroup>
                <DropdownMenuSeparator />
                <DropdownMenuGroup>
                  <DropdownMenuLabel className="normal-case tracking-normal">Sections</DropdownMenuLabel>
                  {REVIEW_SECTIONS.map(({ id, label }) => (
                    <DropdownMenuCheckboxItem key={id} checked={sections[id]} closeOnClick={false}
                      className="justify-between px-2.5" onCheckedChange={checked => setSections(current => ({ ...current, [id]: checked }))}>
                      {label}
                      {sections[id] && <Check aria-hidden="true" className="h-4 w-4" />}
                    </DropdownMenuCheckboxItem>
                  ))}
                </DropdownMenuGroup>
                <DropdownMenuSeparator />
                <DropdownMenuItem className="gap-2 text-[13px]" disabled={loading} onSelect={() => void load(true)}>
                  <RefreshCw className="h-3.5 w-3.5" />
                  Refresh pull requests
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </header>
          <div className="px-2 pb-2">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
              <input
                type="text"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                aria-label="Search pull requests"
                placeholder="Search or paste a PR link"
                className="h-9 w-full rounded-full border border-transparent bg-[var(--bg-tertiary)] pl-9 pr-8 text-[13px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)] focus:border-[var(--text-muted)]"
              />
              {query ? (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label="Clear search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                  <X className="h-3 w-3" />
                </button>
              ) : null}
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">
            {listError ? (
              <div className="mx-2 mt-2 rounded-[var(--radius-xl)] border border-dashed border-[var(--border)] bg-[var(--bg-secondary)] p-4 text-[13px] leading-6 text-[var(--text-secondary)]">
                {listError.message}
              </div>
            ) : loading && prs.length === 0 ? (
              <div className="flex items-center gap-2 px-4 py-6 text-[13px] text-[var(--text-secondary)]">
                <Loader2 className="h-4 w-4 animate-spin" />
                Loading pull requests...
              </div>
            ) : filtered.length === 0 ? (
              <div className="px-4 py-6 text-[13px] text-[var(--text-muted)]">
                {!sections.authored && !sections.reviewing ? 'Choose a section in list options.' : prs.length === 0 ? 'No open pull requests.' : 'No pull requests match this filter.'}
              </div>
            ) : (
              REVIEW_SECTIONS.map(({ id: role, label }) => {
                if (!sections[role]) return null;
                const dualRoleGroup = sections.authored ? 'authored' : 'reviewing';
                const rows = filtered.filter(pr => pr.role === role || (pr.role === 'both' && role === dualRoleGroup));
                if (!rows.length && query.trim()) return null;
                const expanded = !!query.trim() || !collapsedSections[role];
                return (
                  <section key={role} className="mb-4">
                    <h3>
                      <button type="button" aria-expanded={expanded} disabled={!!query.trim()}
                        onClick={() => setCollapsedSections(current => ({ ...current, [role]: !current[role] }))}
                        className="group flex items-center gap-1 rounded px-2 py-2 text-[12px] font-medium text-[var(--text-muted)] hover:text-[var(--text-secondary)]">
                        {label}
                        <ChevronDown className={`h-3 w-3 ${expanded ? 'opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100' : '-rotate-90'}`} />
                      </button>
                    </h3>
                    {expanded && !rows.length && <p className="px-2 py-1.5 text-[12px] text-[var(--text-muted)]">No pull requests</p>}
                    {expanded && rows.map(pr => (
                      <button key={pr.id} type="button" onClick={() => setSelectedId(pr.id)}
                        aria-current={pr.id === selectedId ? 'true' : undefined}
                        title={`${pr.repo}#${pr.number} · ${pr.title}`}
                        className="block w-full rounded-lg px-2 py-1.5 text-left text-[var(--text-secondary)] hover:bg-[var(--sidebar-item-hover)] aria-current:bg-[var(--bg-tertiary)] aria-current:text-[var(--text-primary)]">
                        <span className="flex items-center justify-between gap-2">
                          <span className={`min-w-0 text-[13px] leading-[18px] ${density === 'compact' ? 'truncate' : 'line-clamp-2'}`}>{pr.title}</span>
                          <span className="flex shrink-0 items-center gap-1">
                            {pr.isDraft && <GitPullRequestDraft className="h-3.5 w-3.5" aria-label="Draft" />}
                            <PullRequestRowStatus pr={pr} />
                          </span>
                        </span>
                        {density === 'detailed' && (
                          <span className="mt-1 flex items-center gap-1.5 text-[11.5px] text-[var(--text-muted)]">
                            <CommentAvatar login={pr.author} sizeClassName="h-4 w-4" />
                            <span className="truncate">{pr.author} · {formatAge(pr.updatedAt)}</span>
                          </span>
                        )}
                      </button>
                    ))}
                  </section>
                );
              })
            )}
          </div>
        </section>

        {/* Draggable divider: 9px hit strip around a 1px line. */}
        <div
          onMouseDown={handleResizeStart}
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize pull request list"
          className="group relative z-10 -mx-1 w-[9px] shrink-0 cursor-col-resize"
        >
          <div className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-[var(--border)] transition-colors group-hover:bg-[var(--text-muted)] group-active:bg-[var(--text-muted)]" />
        </div>

      </>, sidebarHost)}

        <section className="@container relative flex min-w-0 flex-1 flex-col">
          <div className="h-12 drag-region flex-shrink-0 border-b border-[var(--border)]">
            {selected ? (
              <div className="flex h-full items-center gap-1 px-2">
                <div className="no-drag inline-flex shrink-0 items-center rounded-full border border-[var(--border)] p-0.5" role="tablist" aria-label="Pull request detail views">
                {DETAIL_TABS.map((entry) => (
                  <button
                    key={entry.id}
                    type="button"
                    role="tab"
                    aria-selected={detailTab === entry.id}
                    onClick={() => setDetailTab(entry.id)}
                    className={`no-drag rounded-full px-2.5 py-1 text-[12px] transition-colors ${
                      detailTab === entry.id
                        ? 'bg-[var(--bg-tertiary)] font-medium text-[var(--text-primary)]'
                        : 'text-[var(--text-secondary)] hover:bg-[var(--bg-tertiary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {entry.label}
                    {entry.id === 'code' && selected.additions != null && selected.deletions != null && (
                      <span className="ml-1.5 hidden text-[11px] tabular-nums @[620px]:inline"><span className="text-emerald-600 dark:text-emerald-400">+{selected.additions}</span> <span className="text-red-600 dark:text-red-400">−{selected.deletions}</span></span>
                    )}
                  </button>
                ))}
                </div>
                <div className="flex-1" />
                <div className="no-drag flex items-center rounded-full border border-[var(--border)] px-0.5">
                  <button type="button" aria-label="Copy PR link" title="Copy PR link" disabled={!selected.url}
                    onClick={() => void navigator.clipboard.writeText(selected.url).then(() => toast.success('PR link copied.'), () => toast.error('Could not copy the PR link.'))}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--bg-tertiary)]">
                    <Link className="h-3.5 w-3.5" />
                  </button>
                <button
                  type="button"
                  onClick={() => void window.electron.openExternalUrl(selected.url)}
                  title="Open on GitHub"
                  aria-label="Open on GitHub"
                  className="no-drag inline-flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-tertiary)] hover:text-[var(--text-primary)]"
                >
                  <ExternalLink className="h-4 w-4" stroke={1.5} />
                </button>
                </div>
                {detail && detail.state === 'OPEN' ? (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button
                        type="button"
                        title="Review status"
                        aria-label="Review status"
                        className="no-drag inline-flex h-8 items-center gap-1 rounded-full border border-[var(--border)] px-2 text-[12px] text-[var(--text-secondary)] hover:bg-[var(--bg-tertiary)]"
                      >
                        <span className="hidden @[520px]:inline">Review status</span>
                        <ChevronDown className="h-3.5 w-3.5" />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="min-w-[200px]">
                      <DropdownMenuItem
                        disabled={togglingDraft}
                        onSelect={() => void handleSetDraft(true)}
                      >
                        <span className="min-w-0 flex-1">Draft</span>
                        {detail.isDraft ? <Check className="ml-3 h-3.5 w-3.5" /> : null}
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        disabled={togglingDraft}
                        onSelect={() => void handleSetDraft(false)}
                      >
                        <span className="min-w-0 flex-1">Ready for review</span>
                        {!detail.isDraft ? <Check className="ml-3 h-3.5 w-3.5" /> : null}
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                ) : null}
                {detail && detail.state === 'OPEN' ? (
                  confirmMerge ? (
                    <span className="no-drag flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handleMerge()}
                        disabled={merging}
                        className="inline-flex h-[26px] items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 text-[12px] font-medium text-[var(--accent-foreground)] transition-opacity hover:opacity-90 disabled:opacity-50"
                      >
                        {merging ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                        Confirm merge
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmMerge(false)}
                        disabled={merging}
                        className="inline-flex h-7 items-center rounded-md px-2 text-[12px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-tertiary)]"
                      >
                        Cancel
                      </button>
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handleMerge()}
                      disabled={detail.isDraft || detail.mergeable === 'CONFLICTING'}
                      title={
                        detail.isDraft
                          ? 'Draft pull requests cannot be merged.'
                          : detail.mergeable === 'CONFLICTING'
                            ? 'This pull request has conflicts.'
                            : 'Merge this pull request'
                      }
                      className="no-drag inline-flex h-8 items-center rounded-full border border-[var(--border)] px-3 text-[12px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-tertiary)] disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      Merge
                    </button>
                  )
                ) : null}
                <button
                  type="button"
                  onClick={toggleSidebar}
                  title={detailFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
                  aria-label={detailFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
                  className="no-drag inline-flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-tertiary)] hover:text-[var(--text-primary)]"
                >
                  {detailFullscreen ? (
                    <CollapseDiagonal className="h-4 w-4" stroke="1.5" />
                  ) : (
                    <ExpandDiagonal className="h-4 w-4" stroke="1.5" />
                  )}
                </button>
              </div>
            ) : null}
          </div>
          {selected && detailTab === 'code' ? (
            <div className="flex-shrink-0 border-b border-[color-mix(in_srgb,var(--border)_70%,transparent)] px-6">
              <div className="mx-auto flex max-w-[1120px] flex-wrap items-center gap-2 pb-3 pt-1 text-[12.5px] text-[var(--text-secondary)]">
                <GitBranch className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                <span className="font-mono">{detail?.headRefName || selected.headRefName || '—'}</span>
                <span className="text-[var(--text-muted)]">→</span>
                <span className="font-mono">{detail?.baseRefName || selected.baseRefName || '—'}</span>
                {typeof selected.additions === 'number' && typeof selected.deletions === 'number' ? (
                  <span className="tabular-nums text-[12px]">
                    <span className="text-emerald-600 dark:text-emerald-400">+{selected.additions}</span>{' '}
                    <span className="text-red-600 dark:text-red-400">-{selected.deletions}</span>
                  </span>
                ) : null}
                <span className="flex-1" />
                <span className="flex items-center gap-0.5">
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button
                        type="button"
                        title="Diff options"
                        aria-label="Diff options"
                        className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-muted)] transition-[background-color] hover:bg-[var(--bg-tertiary)] data-[popup-open]:bg-[var(--bg-tertiary)]"
                      >
                        <MoreHorizontal className="h-4 w-4" />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="min-w-[200px]">
                      <DropdownMenuItem onSelect={() => setDiffWordWrap((current) => !current)}>
                        <span className="min-w-0 flex-1">
                          {diffWordWrap ? 'Disable word wrap' : 'Enable word wrap'}
                        </span>
                        {diffWordWrap ? <Check className="ml-3 h-3.5 w-3.5" /> : null}
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => setDiffWordDiffs((current) => !current)}>
                        <span className="min-w-0 flex-1">
                          {diffWordDiffs ? 'Disable word diffs' : 'Enable word diffs'}
                        </span>
                        {diffWordDiffs ? <Check className="ml-3 h-3.5 w-3.5" /> : null}
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                  <button
                    type="button"
                    onClick={() => {
                      if (!codeFiles) return;
                      setExpandedDiffKeys((current) =>
                        current.size === codeFiles.length
                          ? new Set()
                          : new Set(codeFiles.map((file) => file.key))
                      );
                    }}
                    title={
                      codeFiles && expandedDiffKeys.size === codeFiles.length
                        ? 'Collapse all files'
                        : 'Expand all files'
                    }
                    aria-label={
                      codeFiles && expandedDiffKeys.size === codeFiles.length
                        ? 'Collapse all files'
                        : 'Expand all files'
                    }
                    className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-muted)] transition-[background-color] hover:bg-[var(--bg-tertiary)]"
                  >
                    <ExpandAllGlyph className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setDiffRenderMode((current) => (current === 'unified' ? 'split' : 'unified'))
                    }
                    title={diffRenderMode === 'unified' ? 'Split diff' : 'Unified diff'}
                    aria-label={diffRenderMode === 'unified' ? 'Split diff' : 'Unified diff'}
                    className={`inline-flex h-7 w-7 items-center justify-center rounded-md transition-[background-color] hover:bg-[var(--bg-tertiary)] ${
                      diffRenderMode === 'split' ? 'bg-[var(--bg-tertiary)]' : ''
                    }`}
                  >
                    <SplitDiffGlyph className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowFileTree((current) => !current)}
                    title={showFileTree ? 'Hide file tree' : 'Show file tree'}
                    aria-label={showFileTree ? 'Hide file tree' : 'Show file tree'}
                    className={`inline-flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-muted)] transition-[background-color] hover:bg-[var(--bg-tertiary)] ${
                      showFileTree ? 'bg-[var(--bg-tertiary)]' : ''
                    }`}
                  >
                    <Folders className="h-3.5 w-3.5" />
                  </button>
                </span>
              </div>
            </div>
          ) : null}
          <div className="relative min-h-0 flex-1">
          <div className="h-full overflow-y-auto">
          {!selected ? (
            <div className="flex h-full items-center justify-center text-[13px] text-[var(--text-muted)]">
              Select a pull request to inspect it.
            </div>
          ) : detailTab === 'code' ? (
            <div className="mx-auto max-w-[1120px] px-6 pb-12 pt-4">
              {codeLoading ? (
                <div className="flex items-center gap-2 py-6 text-[13px] text-[var(--text-secondary)]">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Loading diff...
                </div>
              ) : codeError ? (
                <div className="rounded-[var(--radius-xl)] border border-dashed border-[var(--border)] bg-[var(--bg-secondary)] p-4 text-[13px] text-[var(--text-secondary)]">
                  {codeError}
                </div>
              ) : codeFiles && codeFiles.length > 0 ? (
                <Virtualizer>
                  <div className="space-y-1">
                    {codeFiles.map((file) => (
                      <PrDiffFileCard
                        key={file.key}
                        file={file}
                        expanded={expandedDiffKeys.has(file.key)}
                        onToggle={() => toggleDiffFile(file.key)}
                        options={diffOptions}
                      />
                    ))}
                  </div>
                </Virtualizer>
              ) : (
                <p className="py-6 text-[13px] text-[var(--text-muted)]">This pull request has no diff.</p>
              )}
            </div>
          ) : (
            <div className="mx-auto grid w-full max-w-[1180px] grid-cols-1 items-start gap-x-10 gap-y-6 px-5 pb-12 pt-8 @[760px]:grid-cols-[minmax(0,1fr)_190px] @[760px]:px-9 @[980px]:grid-cols-[minmax(0,1fr)_27%]">
              <div className="min-w-0">
              <header>
                <div className="flex items-center gap-2 text-[12px] text-[var(--text-muted)]">
                  <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-medium ${selected.isDraft ? 'bg-[var(--bg-tertiary)]' : 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'}`}>
                    <GitPullRequest className="h-3.5 w-3.5" />{selected.isDraft ? 'Draft' : selected.state === 'OPEN' ? 'Open' : selected.state}
                  </span>
                  <span>{selected.repo.split('/').pop()} #{selected.number}</span>
                </div>
                <h1 className="mt-2 text-[21px] font-semibold leading-snug tracking-[-0.015em] text-[var(--text-primary)]">{selected.title}</h1>
                <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-[var(--text-muted)]">
                  <CommentAvatar login={selected.author} sizeClassName="h-5 w-5" />
                  <span className="font-medium text-[var(--text-primary)]">{selected.author}</span>
                  <span>{formatAge(selected.createdAt)}</span>
                  <span aria-hidden="true">·</span>
                  <span className="max-w-[45%] truncate" title={detail?.headRefName || selected.headRefName}>{detail?.headRefName || selected.headRefName}</span>
                  <span aria-hidden="true">→</span>
                  <span className="max-w-[35%] truncate" title={detail?.baseRefName || selected.baseRefName}>{detail?.baseRefName || selected.baseRefName}</span>
                </div>
              </header>
              <div className="mt-5">
                {detailLoading && !detail ? (
                  <div className="flex items-center gap-2 text-[13px] text-[var(--text-secondary)]">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Loading description...
                  </div>
                ) : detail?.body?.trim() ? (
                  <MDContent content={normalizePrMarkdown(detail.body)} allowHtml className="project-markdown-preview pr-markdown" />
                ) : (
                  <p className="text-[13px] text-[var(--text-muted)]">No description provided.</p>
                )}
              </div>

              {detail ? (
                <div className="mt-8 border-t border-[var(--border)] pt-5">
                  <div className="mb-3 flex items-center justify-between gap-3">
                    <h2 className="text-[16px] font-semibold text-[var(--text-primary)]">Activity</h2>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <button type="button" aria-label="Filter activity" className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[12px] text-[var(--text-muted)] hover:bg-[var(--bg-tertiary)]">
                          <Filter className="h-3.5 w-3.5" />{activity}
                        </button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuRadioGroup value={activity} onValueChange={setActivity}>
                          {(['All activity', 'Commits', 'Comments'] as const).map(option => (
                            <DropdownMenuRadioItem key={option} value={option} closeOnClick className="justify-between gap-4 px-2.5">
                              {option}{activity === option && <Check className="h-3.5 w-3.5" />}
                            </DropdownMenuRadioItem>
                          ))}
                        </DropdownMenuRadioGroup>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                  {activity !== 'Comments' && commitsLoading && <p className="mb-2 text-[12px] text-[var(--text-muted)]">Loading commits…</p>}
                  {activity === 'Commits' && commits?.length === 0 && <p className="text-[13px] text-[var(--text-muted)]">No commits to show.</p>}
                  {activity !== 'Comments' && (activity === 'Commits' ? commits : commits?.slice(-1))?.map(commit => (
                    <div key={commit.oid} className="mb-2 flex min-w-0 items-center gap-2 rounded-xl border border-[var(--border)] px-3 py-2 text-[12px]">
                      <GitCommit className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
                      <span className="min-w-0 flex-1 truncate" title={commit.messageHeadline}>{commit.messageHeadline}</span>
                      <span title={formatTimestamp(commit.authoredDate)} className="text-[var(--text-muted)]">{formatAge(commit.authoredDate)}</span>
                      <code className="text-[11px] text-[var(--text-muted)]">{commit.oid.slice(0, 7)}</code>
                      <span title={commit.author}><CommentAvatar login={commit.author} avatarUrl={commit.avatarUrl} sizeClassName="h-4 w-4" /></span>
                    </div>
                  ))}
                  {activity === 'All activity' && commits && commits.length > 1 && (
                    <button type="button" onClick={() => setActivity('Commits')} className="mb-2 rounded px-2 text-[12px] text-[var(--text-secondary)] hover:underline">
                      View {commits.length} commits
                    </button>
                  )}
                  {activity === 'All activity' && <div className="flex items-center gap-2 rounded-xl border border-[var(--border)] px-3 py-2 text-[12px]">
                    <GitPullRequest className="h-4 w-4 shrink-0 text-emerald-600" />
                    <span>{selected.author} opened this pull request</span>
                    <span className="text-[var(--text-muted)]" title={formatTimestamp(selected.createdAt)}>{formatAge(selected.createdAt)}</span>
                  </div>}

                  {activity !== 'Commits' && (detail.comments.length > 0 ? (
                    <div className="mt-2 space-y-2">
                      {detail.comments.map((comment, index) => (
                        <article
                          key={`${comment.author}-${comment.createdAt}-${index}`}
                          className="overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--bg-primary)]"
                        >
                          <header className="flex flex-wrap items-center gap-2 px-3 pt-3 text-[12.5px]">
                            <CommentAvatar login={comment.author} avatarUrl={comment.avatarUrl} />
                            <span className="font-medium text-[var(--text-primary)]">{comment.author}</span>
                            {comment.kind === 'review' && comment.reviewState ? (
                              <span
                                className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                                  comment.reviewState === 'APPROVED'
                                    ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-400'
                                    : comment.reviewState === 'CHANGES_REQUESTED'
                                      ? 'bg-red-50 text-red-700 dark:bg-red-500/10 dark:text-red-400'
                                      : 'bg-[var(--bg-tertiary)] text-[var(--text-secondary)]'
                                }`}
                              >
                                {comment.reviewState.toLowerCase().replace(/_/g, ' ')}
                              </span>
                            ) : null}
                            <span title={formatTimestamp(comment.createdAt)} className="text-[var(--text-muted)]">
                              {formatAge(comment.createdAt)}
                            </span>
                            {comment.url ? (
                              <button
                                type="button"
                                onClick={() => void window.electron.openExternalUrl(comment.url!)}
                                title="Open comment on GitHub"
                                aria-label="Open comment on GitHub"
                                className="text-[var(--text-muted)] transition-colors hover:text-[var(--text-primary)]"
                              >
                                <ExternalLink className="h-3.5 w-3.5" />
                              </button>
                            ) : null}
                          </header>
                          <div className="px-4 pb-4 pt-2 sm:pl-11">
                            <MDContent
                              content={normalizePrMarkdown(comment.body)}
                              allowHtml
                              className="project-markdown-preview pr-markdown"
                            />
                          </div>
                        </article>
                      ))}
                    </div>
                  ) : (
                    <p className="mt-3 text-[13px] text-[var(--text-muted)]">No comments yet.</p>
                  ))}

                  <div className="mt-4 flex items-end gap-2 rounded-2xl border border-[var(--border)] bg-[var(--bg-primary)] px-4 py-3">
                    <textarea
                      value={commentDraft}
                      onChange={(event) => setCommentDraft(event.target.value)}
                      onKeyDown={(event) => {
                        if (isImeComposing(event)) return;
                        if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                          event.preventDefault();
                          void handlePostComment();
                        }
                      }}
                      placeholder="Leave a comment"
                      rows={Math.min(6, Math.max(1, commentDraft.split('\n').length))}
                      className="min-w-0 flex-1 resize-none bg-transparent text-[13px] leading-6 text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)]"
                    />
                    <button
                      type="button"
                      onClick={() => void handlePostComment()}
                      disabled={!commentDraft.trim() || postingComment}
                      title="Post comment (⌘↩)"
                      aria-label="Post comment"
                      className="inline-flex h-7 shrink-0 items-center justify-center rounded-full px-3 text-xs bg-[var(--text-primary)] text-[var(--bg-primary)] transition-opacity hover:opacity-90 disabled:opacity-30"
                    >
                      {postingComment ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        'Comment'
                      )}
                    </button>
                  </div>
                </div>
              ) : null}
              </div>
              <aside aria-label="Pull request status" className="min-w-0 pt-1 text-[12px] text-[var(--text-secondary)]">
                {detail && <p>{detail.reviewers.length ? `Reviewers · ${detail.reviewers.map(reviewer => reviewer.login).join(', ')}` : 'No reviewers'}</p>}
              {detail && detail.checks.items.length > 0 ? (
                <div className="mt-3 border-t border-[var(--border)] pt-3">
                  <button
                    type="button"
                    onClick={() => setChecksExpanded((current) => !current)}
                    className="flex items-center gap-1.5 text-[12px] font-medium text-[var(--text-primary)]"
                    aria-expanded={checksExpanded}
                  >
                    Checks
                    <ChevronDown
                      className={`h-4 w-4 text-[var(--text-muted)] transition-transform ${
                        checksExpanded ? '' : '-rotate-90'
                      }`}
                    />
                  </button>
                  {checksExpanded ? (
                    <div className="mt-3">
                      {detail.checks.items.map((item) => {
                        const presentation = CHECK_ITEM_PRESENTATION[item.state];
                        const StateIcon = item.state === 'passed' ? Check : presentation.Icon;
                        return (
                          <div
                            key={`${item.workflowName || ''}/${item.name}`}
                            className="flex items-center gap-3 py-1.5 text-[12px]"
                          >
                            <StateIcon
                              aria-hidden="true"
                              className={`h-3.5 w-3.5 shrink-0 ${item.state === 'passed' ? 'rounded-full bg-green-500 p-0.5 text-white' : presentation.tone} ${
                                item.state === 'pending' ? 'animate-spin' : ''
                              }`}
                            />
                            <span className="min-w-0 flex-1 truncate text-[var(--text-primary)]">
                              {item.name}
                              {item.url ? (
                                <button
                                  type="button"
                                  onClick={() => void window.electron.openExternalUrl(item.url!)}
                                  title="Open check details"
                                  aria-label={`Open ${item.name} details`}
                                  className="ml-2 inline-flex align-middle text-[var(--text-muted)] transition-colors hover:text-[var(--text-primary)]"
                                >
                                  <ExternalLink className="h-3.5 w-3.5" />
                                </button>
                              ) : null}
                            </span>
                            <span className="sr-only">
                              {presentation.label}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  ) : null}
                </div>
              ) : null}

                {detail && !detail.checks.items.length && <div className="mt-3 border-t border-[var(--border)] pt-3"><ChecksBadge detail={detail} /></div>}
              </aside>
            </div>
          )}
          </div>

          {detailTab === 'code' && showFileTree && codeFiles && codeFiles.length > 0 ? (
            <aside className="pr-file-tree-overlay absolute inset-y-0 right-0 z-20 flex w-[280px] flex-col border-l border-[var(--border)] bg-[var(--bg-primary)]">
              <div className="px-3 pb-2 pt-2">
                <div className="relative">
                  <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
                  <input
                    type="text"
                    value={treeFilter}
                    onChange={(event) => setTreeFilter(event.target.value)}
                    placeholder="Filter files..."
                    className="h-8 w-full rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--bg-primary)] pl-8 pr-2 text-[12.5px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)] focus:border-[var(--text-muted)]"
                  />
                </div>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">
                {treeGroups.length === 0 ? (
                  <p className="px-2 py-3 text-[12px] text-[var(--text-muted)]">No files match.</p>
                ) : (
                  treeGroups.map(([dir, files]) => (
                    <div key={dir || '.'} className="mb-1">
                      <div className="truncate px-2 py-1 text-[11.5px] text-[var(--text-muted)]" title={dir || '.'}>
                        {dir || '.'}
                      </div>
                      {files.map((file) => (
                        <button
                          key={file.key}
                          type="button"
                          onClick={() => {
                            setExpandedDiffKeys((current) => new Set(current).add(file.key));
                            window.requestAnimationFrame(() => {
                              document
                                .querySelector(`[data-aegis-diff-file="${CSS.escape(file.path)}"]`)
                                ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                            });
                          }}
                          title={file.path}
                          className="flex w-full items-center gap-2 rounded-md py-1.5 pl-4 pr-2 text-left transition-colors hover:bg-[var(--bg-secondary)]"
                        >
                          <FileTypeIcon
                            name={basenameOfDiffPath(file.path)}
                            className="h-4 w-4 shrink-0"
                            fallbackClassName="h-4 w-4 text-[var(--text-muted)]"
                          />
                          <span className="min-w-0 flex-1 truncate text-[12.5px] text-[var(--text-primary)]">
                            {basenameOfDiffPath(file.path)}
                          </span>
                          <span
                            className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                              file.status === 'A' || file.status === '?'
                                ? 'bg-emerald-500'
                                : file.status === 'D'
                                  ? 'bg-red-500'
                                  : 'bg-amber-500'
                            }`}
                            aria-hidden="true"
                          />
                        </button>
                      ))}
                    </div>
                  ))
                )}
              </div>
            </aside>
          ) : null}
          </div>
        </section>
    </div>
  );
}
