import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { redo, redoDepth, undo, undoDepth } from '@codemirror/commands';
import { EditorView } from '@codemirror/view';
import type { Extension } from '@codemirror/state';
import { toast } from 'sonner';
import { MAIN_BOT_NAME } from '../../../shared/main-bot';
import {
  PAGE_EDITOR_MAIN_BOT,
  PAGE_LIMITS,
  UNTITLED_PAGE,
  countPageWords,
  pageTitleOf,
  parsePageLink,
  type PageComment,
  type PageDocument,
  type PageEarlierState,
  type PageHistoryEntry,
  type PageInfo,
} from '../../../shared/pages';
import { useMinuteClock } from '../../hooks/useMinuteClock';
import { usePageStore } from '../../store/usePageStore';
import { askAgentAboutPage, copyPageLink, removePageWithConfirm } from '../../utils/page-actions';
import { describePageEdited } from '../../utils/page-tree';
import { PROVIDERS } from '../../utils/provider-catalog';
import { Download, History, Link, MessageCircle, MoreHorizontal, Pin, Redo2, Trash2, Undo2 } from '../icons';
import { ProjectMarkdownEditor, type MarkdownEditorNoteLink } from '../ProjectMarkdownEditor';
import { ProjectMarkdownPreview } from '../ProjectMarkdownPreview';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '../ui/dropdown-menu';
import { PageComments } from './PageComments';
import { pageCommentRange, pageComments, setPageComments } from './page-comments-extension';
import { usePageEditorMenus, type PagePassage } from './page-editor-menus';
import { pagePlaceholder } from './page-placeholder-extension';
import { acceptAllPageReview, pageReview, pageReviewCount, pageReviewOf, rejectAllPageReview, setPageReview } from './page-review-extension';
import './pages.css';

/** How long after the last keystroke a page is saved. */
const SAVE_DELAY_MS = 350;

/** A run of buttons in the title row, held together as one rounded shape. */
const TOOL_GROUP = 'aegis-page-tools no-drag flex h-7 flex-shrink-0 items-center gap-px rounded-full px-0.5';
const TOOL_BUTTON =
  'no-drag inline-flex h-6 min-w-7 flex-shrink-0 items-center justify-center gap-1 rounded-full px-1.5 text-[var(--text-secondary)] transition-colors hover:bg-[var(--sidebar-item-hover)] hover:text-[var(--text-primary)] disabled:pointer-events-none disabled:opacity-35 data-[popup-open]:bg-[var(--sidebar-item-hover)] data-[popup-open]:text-[var(--text-primary)]';
const MENU_ITEM = 'gap-2 py-1.5 pl-2 pr-3 text-[13px] text-[var(--text-primary)]';
const MENU_ICON = { className: 'h-4 w-4 flex-shrink-0 text-[var(--text-muted)]', strokeWidth: 1.6 };
const SMALL_BUTTON =
  'no-drag inline-flex h-[26px] flex-shrink-0 items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--bg-primary)] px-2.5 text-[12px] font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-tertiary)]';
const SMALL_BUTTON_PRIMARY =
  'no-drag inline-flex h-[26px] flex-shrink-0 items-center gap-1 rounded-md border border-[var(--text-primary)] bg-[var(--text-primary)] px-2.5 text-[12px] font-medium text-[var(--bg-primary)] transition-opacity hover:opacity-90';

/** Who wrote something, as a label: an agent by its name, the person as "You". */
export function pageEditorLabel(editedBy: string | null): string {
  if (!editedBy) return 'You';
  if (editedBy === PAGE_EDITOR_MAIN_BOT) return MAIN_BOT_NAME;
  return PROVIDERS.find((provider) => provider.id === editedBy)?.label ?? 'Agent';
}

const versionTime = (at: number) => new Date(at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

/**
 * One page, open for writing. What is typed is saved a moment after the last
 * keystroke, from the revision it was typed on: when an agent changed the
 * page in between, its text is shown instead of being overwritten. An
 * agent's changes show in the text until the person accepts or rejects them.
 *
 * The page's name and its controls are drawn where the host says: the title
 * row in Pages, the panel's bar beside a conversation. A host without a place
 * for the name shows it itself, and the page is renamed in Pages.
 */
export function PageEditor({
  page,
  pages,
  titleHost,
  toolbarHost,
  onAsk,
  children,
}: {
  page: PageInfo;
  pages: PageInfo[];
  /** Where the page's name goes, as a field to rename it in. */
  titleHost?: HTMLElement | null;
  toolbarHost?: HTMLElement | null;
  /** Hands the page, a passage of it or a comment on it to an agent; by default a new task with the page beside it. */
  onAsk?: (about: { passage?: string; comment?: PageComment }) => void;
  /** Drawn over the text, inside its column: the conversation that floats there in Pages. */
  children?: ReactNode;
}) {
  const pageId = page.id;
  const changed = usePageStore((state) => state.changed);
  const now = useMinuteClock();
  const [loaded, setLoaded] = useState(false);
  /** Where the page's pasted media is kept; read once, before the editor is made. */
  const [files, setFiles] = useState<{ cwd: string; filePath: string } | null>(null);
  const [text, setText] = useState('');
  const [title, setTitle] = useState('');
  /** Counts up whenever the stored page, and with it its review, was taken over. */
  const [adopted, setAdopted] = useState(0);
  const [changes, setChanges] = useState(0);
  /** Whether there is anything to undo and to redo in the editor. */
  const [steps, setSteps] = useState({ undo: false, redo: false });
  const [versions, setVersions] = useState<PageHistoryEntry[] | null>(null);
  const [comments, setComments] = useState<PageComment[]>([]);
  const [commentsOpen, setCommentsOpen] = useState(false);
  /** The passage of a comment being written. */
  const [commentDraft, setCommentDraft] = useState<(PagePassage & { prefix: string }) | null>(null);
  const [activeComment, setActiveComment] = useState<string | null>(null);
  const [earlier, setEarlier] = useState<PageEarlierState | null>(null);
  /** The page as the store last had it. */
  const storedRef = useRef<PageDocument | null>(null);
  const textRef = useRef('');
  const titleRef = useRef('');
  const viewRef = useRef<EditorView | null>(null);
  const savingRef = useRef(false);
  /** A change was told of while a save was on its way: look again once it is back. */
  const recheckRef = useRef(false);
  const timerRef = useRef<number | null>(null);
  const aliveRef = useRef(true);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const focusTitleRef = useRef(false);

  /** The review as it stands: the editor's while it is there, else the stored one. */
  const reviewBase = useCallback((): string | null => {
    const view = viewRef.current;
    return view ? (pageReviewOf(view.state)?.base ?? null) : (storedRef.current?.review?.content ?? null);
  }, []);

  const adopt = useCallback((doc: PageDocument) => {
    storedRef.current = doc;
    textRef.current = doc.content;
    titleRef.current = doc.title === UNTITLED_PAGE ? '' : doc.title;
    setText(textRef.current);
    setTitle(titleRef.current);
    setAdopted((count) => count + 1);
  }, []);

  const isDirty = useCallback(() => {
    const stored = storedRef.current;
    if (!stored) return false;
    return (
      textRef.current !== stored.content ||
      pageTitleOf(titleRef.current) !== stored.title ||
      (stored.review !== null && reviewBase() !== stored.review.content)
    );
  }, [reviewBase]);

  const reread = useCallback(async () => {
    const doc = await window.electron.pages.read(pageId).catch(() => null);
    const stored = storedRef.current;
    if (!aliveRef.current || !doc || !stored) return;
    // Newer, or reviewed in another window, and nothing unsaved here: show it.
    // With unsaved text, the save that is due meets the conflict and shows it then.
    const moved = doc.revision > stored.revision || (doc.revision === stored.revision && (doc.review?.content ?? null) !== (stored.review?.content ?? null));
    if (moved && !isDirty()) adopt(doc);
  }, [adopt, isDirty, pageId]);

  const save = useCallback(async () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const stored = storedRef.current;
    if (!stored || savingRef.current || !isDirty()) return;
    savingRef.current = true;
    let settled = false;
    try {
      const base = reviewBase();
      const result = await window.electron.pages.update(pageId, {
        ...(textRef.current !== stored.content ? { content: textRef.current } : {}),
        ...(pageTitleOf(titleRef.current) !== stored.title ? { title: titleRef.current } : {}),
        ...(stored.review ? { review: base } : {}),
        expectedRevision: stored.revision,
      });
      if (result.ok) {
        storedRef.current = result.page;
        settled = true;
      } else if (result.conflict) {
        // Someone else's change stands; the few keystrokes not saved yet give way to it.
        adopt(result.conflict);
        settled = true;
      } else if (aliveRef.current) {
        toast.error(result.error);
      }
    } catch {
      // What was typed stays in the editor; the next keystroke saves again.
    } finally {
      savingRef.current = false;
      if (recheckRef.current) {
        recheckRef.current = false;
        void reread();
      }
      // Typed on while the save was on its way.
      if (settled && aliveRef.current && isDirty() && timerRef.current === null) timerRef.current = window.setTimeout(() => void save(), SAVE_DELAY_MS);
    }
  }, [adopt, isDirty, pageId, reread, reviewBase]);

  const scheduleSave = useCallback(() => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => void save(), SAVE_DELAY_MS);
  }, [save]);

  useEffect(() => {
    aliveRef.current = true;
    void Promise.all([window.electron.pages.read(pageId), window.electron.pages.files(pageId).catch(() => null)])
      .then(([doc, kept]) => {
        if (!aliveRef.current) return;
        if (!doc) {
          void usePageStore.getState().refresh();
          return;
        }
        adopt(doc);
        setFiles(kept);
        // A page just made starts with its title.
        focusTitleRef.current = doc.title === UNTITLED_PAGE && !doc.content;
        setLoaded(true);
      })
      .catch(() => {});
    const flush = () => void save();
    window.addEventListener('blur', flush);
    window.addEventListener('beforeunload', flush);
    return () => {
      window.removeEventListener('blur', flush);
      window.removeEventListener('beforeunload', flush);
      // Leaving the page saves what was typed last.
      void save();
      aliveRef.current = false;
    };
  }, [adopt, pageId, save]);

  // Once the title is on screen: a frame after asking for it may still be too
  // early, as the render that shows it is not tied to the next frame.
  useEffect(() => {
    if (!loaded || !focusTitleRef.current || !titleInputRef.current) return;
    focusTitleRef.current = false;
    titleInputRef.current?.focus();
    // Depends on the host too: the field is drawn into it, a render after the page is loaded.
  }, [loaded, titleHost]);

  useEffect(() => {
    if (!changed || changed.pageId !== pageId || !storedRef.current) return;
    if (savingRef.current) recheckRef.current = true;
    else void reread();
  }, [changed, pageId, reread]);

  // Comments: read with the page, and again whenever the page is told to have changed (an agent's reply does that).
  const loadComments = useCallback(() => {
    void window.electron.pages
      .comments(pageId)
      .then((list) => aliveRef.current && setComments(list))
      .catch(() => {});
  }, [pageId]);
  useEffect(() => {
    if (!changed || changed.pageId === pageId) loadComments();
  }, [changed, loadComments, pageId]);

  const openComments = useMemo(() => comments.filter((comment) => comment.resolvedAt === null), [comments]);
  const anchors = useMemo(() => openComments.map(({ id, quote, prefix }) => ({ id, quote, prefix })), [openComments]);
  const anchorsRef = useRef(anchors);
  anchorsRef.current = anchors;
  useEffect(() => {
    viewRef.current?.dispatch({ effects: setPageComments.of(anchors) });
  }, [anchors]);

  // The stored review goes to the editor whenever the stored page was taken
  // over; after the editor's own effect has put that page's text in.
  useEffect(() => {
    const view = viewRef.current;
    const review = storedRef.current?.review;
    if (view) view.dispatch({ effects: setPageReview.of(review ? { base: review.content, by: review.by } : null) });
  }, [adopted]);

  const scheduleSaveRef = useRef(scheduleSave);
  scheduleSaveRef.current = scheduleSave;

  /** What is typed is saved first: the agent reads the page as it stands. */
  const ask = (about: { passage?: string; comment?: PageComment }) => {
    void save().then(() => (onAsk ? onAsk(about) : askAgentAboutPage(page, about)));
  };

  const menus = usePageEditorMenus(() => viewRef.current, {
    pages,
    pageId,
    onAsk: (passage) => ask({ passage: passage?.text }),
    onComment: (passage) => {
      setCommentDraft({ ...passage, prefix: textRef.current.slice(Math.max(0, passage.from - PAGE_LIMITS.commentPrefix), passage.from) });
      setCommentsOpen(true);
    },
  });
  // Built into the editor once: what they call goes through refs.
  const extensions = useMemo<Extension[]>(
    () => [
      pageReview({ onChange: () => scheduleSaveRef.current() }),
      pageComments((commentId) => {
        setActiveComment(commentId);
        setCommentsOpen(true);
      }),
      pagePlaceholder("Write or type '/' for commands…"),
      EditorView.updateListener.of((update) => {
        setChanges(pageReviewCount(update.state));
        const next = { undo: undoDepth(update.state) > 0, redo: redoDepth(update.state) > 0 };
        setSteps((previous) => (previous.undo === next.undo && previous.redo === next.redo ? previous : next));
      }),
      ...menus.extensions,
    ],
    [menus.extensions],
  );

  const handleView = useCallback((view: EditorView | null) => {
    viewRef.current = view;
    const review = storedRef.current?.review;
    if (view && review) view.dispatch({ effects: setPageReview.of({ base: review.content, by: review.by }) });
    if (view && anchorsRef.current.length) view.dispatch({ effects: setPageComments.of(anchorsRef.current) });
    if (!view) {
      setChanges(0);
      setSteps({ undo: false, redo: false });
    }
  }, []);

  const handleText = useCallback(
    (next: string) => {
      textRef.current = next;
      setText(next);
      scheduleSave();
    },
    [scheduleSave],
  );

  const exportMarkdown = async () => {
    await save();
    const result = await window.electron.pages.exportMarkdown(pageId).catch(() => null);
    if (!aliveRef.current || !result) return;
    if (result.ok) toast.success('Saved as Markdown');
    else if (result.error) toast.error(result.error);
  };

  const handleTitle = (next: string) => {
    const oneLine = next.replace(/\s*\n\s*/g, ' ').slice(0, PAGE_LIMITS.title);
    titleRef.current = oneLine;
    setTitle(oneLine);
    scheduleSave();
  };

  const focusText = () => rootRef.current?.querySelector<HTMLElement>('.cm-content')?.focus();

  const openNoteLink = useCallback(
    (link: MarkdownEditorNoteLink) => {
      const linked = parsePageLink(link.target);
      const wanted = link.target.trim().toLowerCase();
      const target = linked
        ? pages.find((entry) => entry.id === linked)
        : link.kind === 'wiki'
          ? pages.find((entry) => entry.title.toLowerCase() === wanted)
          : undefined;
      if (!target) return false;
      usePageStore.getState().open(target.id);
      return true;
    },
    [pages],
  );

  const showEarlier = async (revision: number) => {
    // What is typed is saved first, so the version list and a restore see it.
    await save();
    const state = await window.electron.pages.earlier(pageId, revision).catch(() => null);
    if (!aliveRef.current) return;
    if (state) setEarlier(state);
    else toast.error('That version is no longer kept.');
  };

  const restoreEarlier = async () => {
    if (!earlier) return;
    const result = await window.electron.pages.restore(pageId, earlier.revision).catch(() => null);
    if (!aliveRef.current) return;
    if (result?.ok) {
      adopt(result.page);
      setEarlier(null);
    } else {
      toast.error(result?.error ?? 'The version could not be restored.');
    }
  };

  const addComment = async (body: string) => {
    if (!commentDraft) return;
    const result = await window.electron.pages.addComment(pageId, { quote: commentDraft.text, prefix: commentDraft.prefix, text: body }).catch(() => null);
    if (!aliveRef.current) return;
    if (result?.ok) {
      setCommentDraft(null);
      setActiveComment(result.comment.id);
      loadComments();
    } else {
      toast.error(result?.error ?? 'The comment could not be saved.');
    }
  };

  /** Runs a change to a comment and shows its outcome. */
  const onComments = (change: Promise<{ ok: boolean; error?: string }>) => {
    void change
      .then((result) => {
        if (!result.ok && aliveRef.current) toast.error(result.error ?? 'That did not work.');
      })
      .catch(() => {})
      .finally(loadComments);
  };

  const jumpToComment = (comment: PageComment) => {
    setActiveComment(comment.id);
    const view = viewRef.current;
    const range = view ? pageCommentRange(view.state, comment.id) : null;
    if (view && range) view.dispatch({ selection: { anchor: range.from }, effects: EditorView.scrollIntoView(range.from, { y: 'center' }) });
  };

  const words = useMemo(() => countPageWords(text), [text]);

  if (!loaded) return null;

  const titleField = (
    <input
      ref={titleInputRef}
      value={title}
      placeholder={UNTITLED_PAGE}
      aria-label="Page title"
      spellCheck={false}
      data-page-title
      className="aegis-page-title no-drag"
      onChange={(event) => handleTitle(event.target.value)}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === 'Enter' || event.key === 'ArrowDown') {
          event.preventDefault();
          focusText();
        }
      }}
    />
  );

  const loadVersions = () => {
    setVersions(null);
    void window.electron.pages
      .history(pageId)
      .then((list) => aliveRef.current && setVersions(list))
      .catch(() => aliveRef.current && setVersions([]));
  };

  const toolbar = (
    <div className="flex flex-shrink-0 items-center gap-1.5" data-page-toolbar>
      {changes > 0 && !earlier ? (
        <div className="flex items-center gap-1.5" data-page-review>
          <span className="mr-0.5 whitespace-nowrap text-[12px] text-[var(--text-secondary)]" data-page-review-count>
            {changes === 1 ? '1 change' : `${changes} changes`}
          </span>
          <button type="button" className={SMALL_BUTTON} data-page-reject-all onClick={() => viewRef.current && rejectAllPageReview(viewRef.current)}>
            Reject all
          </button>
          <button type="button" className={SMALL_BUTTON_PRIMARY} data-page-accept-all onClick={() => viewRef.current && acceptAllPageReview(viewRef.current)}>
            Accept all
          </button>
        </div>
      ) : null}
      <div className={TOOL_GROUP}>
        <button type="button" aria-label="Undo" title="Undo" data-page-undo disabled={!steps.undo || Boolean(earlier)} className={TOOL_BUTTON} onClick={() => viewRef.current && (undo(viewRef.current), viewRef.current.focus())}>
          <Undo2 className="h-[15px] w-[15px]" strokeWidth={1.6} />
        </button>
        <button type="button" aria-label="Redo" title="Redo" data-page-redo disabled={!steps.redo || Boolean(earlier)} className={TOOL_BUTTON} onClick={() => viewRef.current && (redo(viewRef.current), viewRef.current.focus())}>
          <Redo2 className="h-[15px] w-[15px]" strokeWidth={1.6} />
        </button>
      </div>
      <div className={TOOL_GROUP}>
        <button type="button" aria-label="Download" title="Download" data-page-download className={TOOL_BUTTON} onClick={() => void exportMarkdown()}>
          <Download className="h-[15px] w-[15px]" strokeWidth={1.6} />
        </button>
        <button
          type="button"
          aria-label="Comments"
          title="Comments"
          aria-pressed={commentsOpen}
          data-page-comments-toggle
          onClick={() => setCommentsOpen((open) => !open)}
          className={`${TOOL_BUTTON} ${commentsOpen ? 'bg-[var(--sidebar-item-hover)] text-[var(--text-primary)]' : ''}`}
        >
          <MessageCircle className="h-[15px] w-[15px]" strokeWidth={1.6} />
          {openComments.length ? <span className="text-[12px] tabular-nums" data-page-comments-count>{openComments.length}</span> : null}
        </button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button type="button" aria-label="Page actions" title="Page actions" data-page-menu className={TOOL_BUTTON}>
              <MoreHorizontal className="h-[15px] w-[15px]" strokeWidth={1.6} />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" sideOffset={8} className="min-w-[228px]">
            <div className="px-2.5 pb-1.5 pt-1" data-page-info>
              <div className="truncate text-[13px] font-medium text-[var(--text-primary)]">{page.title}</div>
              <div className="mt-0.5 text-[12px] text-[var(--text-muted)]" data-page-meta>
                {`${describePageEdited(page.updatedAt, now)}${page.editedBy ? ` by ${pageEditorLabel(page.editedBy)}` : ''} · ${words.toLocaleString('en-US')} ${words === 1 ? 'word' : 'words'}`}
              </div>
            </div>
            <DropdownMenuSeparator />
            <DropdownMenuItem className={MENU_ITEM} data-page-action="pin" onSelect={() => void usePageStore.getState().setPinned(pageId, !page.pinned)}>
              <Pin {...MENU_ICON} />
              {page.pinned ? 'Unpin' : 'Pin'}
            </DropdownMenuItem>
            <DropdownMenuSub onOpenChange={(open) => open && loadVersions()}>
              <DropdownMenuSubTrigger className={MENU_ITEM} data-page-history>
                <History {...MENU_ICON} />
                Version history
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="max-h-[320px] min-w-[220px] overflow-y-auto">
                {versions?.map((version) => (
                  <DropdownMenuItem
                    key={version.revision}
                    data-page-version={version.revision}
                    className="gap-3 py-1.5 pl-2.5 pr-3 text-[13px] text-[var(--text-primary)]"
                    onSelect={() => void showEarlier(version.revision)}
                  >
                    <span className="min-w-0 flex-1 truncate">{versionTime(version.at)}</span>
                    <span className="flex-shrink-0 text-[12px] text-[var(--text-muted)]">{pageEditorLabel(version.editedBy)}</span>
                  </DropdownMenuItem>
                ))}
                {versions && !versions.length ? (
                  <div className="px-2.5 py-1.5 text-[13px] text-[var(--text-muted)]" data-page-no-versions>
                    No earlier versions
                  </div>
                ) : null}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            <DropdownMenuItem className={MENU_ITEM} data-page-action="copy-link" onSelect={() => void copyPageLink(page)}>
              <Link {...MENU_ICON} />
              Copy link
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem className={`${MENU_ITEM} text-[var(--error)]`} data-page-action="delete" onSelect={() => void removePageWithConfirm(page)}>
              <Trash2 className="h-4 w-4 flex-shrink-0" strokeWidth={1.6} />
              Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  );

  return (
    <div ref={rootRef} className="aegis-page-editor relative flex min-h-0 flex-1" data-page-editor={pageId}>
      {titleHost ? createPortal(titleField, titleHost) : null}
      {toolbarHost ? createPortal(toolbar, toolbarHost) : null}
      {earlier ? null : menus.overlays}
      <div className="aegis-page-column relative flex min-h-0 min-w-0 flex-1 flex-col">
      {earlier ? (
        <div className="flex min-h-0 flex-1 flex-col" data-page-earlier={earlier.revision}>
          <div className="flex h-10 flex-shrink-0 items-center gap-2 border-b border-[var(--border)] px-4 text-[13px]">
            <span className="min-w-0 flex-1 truncate text-[var(--text-secondary)]">
              <span className="font-medium text-[var(--text-primary)]">{earlier.title}</span>
              <span className="mx-1.5 text-[var(--text-muted)]" aria-hidden="true">·</span>
              {versionTime(earlier.at)}
              <span className="mx-1.5 text-[var(--text-muted)]" aria-hidden="true">·</span>
              {pageEditorLabel(earlier.editedBy)}
            </span>
            <button type="button" className={SMALL_BUTTON} onClick={() => setEarlier(null)}>
              Close
            </button>
            <button type="button" className={SMALL_BUTTON_PRIMARY} data-page-restore onClick={() => void restoreEarlier()}>
              Restore
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            <div className="aegis-page-earlier-text">
              <ProjectMarkdownPreview content={earlier.content} />
            </div>
          </div>
        </div>
      ) : (
        <ProjectMarkdownEditor
          value={text}
          cwd={files?.cwd ?? ''}
          filePath={files?.filePath ?? `${pageId}.md`}
          fileName={page.title}
          hideTitleBar
          detached
          extensions={extensions}
          onView={handleView}
          onChange={handleText}
          onSave={() => void save()}
          onOpenNoteLink={openNoteLink}
        />
      )}
      {children}
      </div>
      {commentsOpen && !earlier ? (
        <PageComments
          comments={comments}
          draftQuote={commentDraft?.text ?? null}
          activeId={activeComment}
          onAdd={(body) => void addComment(body)}
          onCancelDraft={() => setCommentDraft(null)}
          onReply={(commentId, body) => onComments(window.electron.pages.replyToComment(commentId, body))}
          onResolve={(commentId, resolved) => onComments(window.electron.pages.resolveComment(commentId, resolved))}
          onRemove={(commentId) => onComments(window.electron.pages.removeComment(commentId))}
          onAsk={(comment) => ask({ comment })}
          onJump={jumpToComment}
          onClose={() => {
            setCommentsOpen(false);
            setCommentDraft(null);
          }}
        />
      ) : null}
    </div>
  );
}
