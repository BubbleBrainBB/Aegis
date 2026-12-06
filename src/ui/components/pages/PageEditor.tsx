import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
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
import { askAgentAboutPage } from '../../utils/page-actions';
import { describePageEdited } from '../../utils/page-tree';
import { PROVIDERS } from '../../utils/provider-catalog';
import { History, MessageCircle } from '../icons';
import { ProjectMarkdownEditor, type MarkdownEditorNoteLink } from '../ProjectMarkdownEditor';
import { ProjectMarkdownPreview } from '../ProjectMarkdownPreview';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '../ui/dropdown-menu';
import { PageComments } from './PageComments';
import { pageCommentRange, pageComments, setPageComments } from './page-comments-extension';
import { usePageEditorMenus, type PagePassage } from './page-editor-menus';
import { acceptAllPageReview, pageReview, pageReviewCount, pageReviewOf, rejectAllPageReview, setPageReview } from './page-review-extension';
import './pages.css';

/** How long after the last keystroke a page is saved. */
const SAVE_DELAY_MS = 350;

const TOOL_BUTTON =
  'no-drag inline-flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-md text-[var(--text-muted)] transition-colors hover:bg-[var(--sidebar-item-hover)] hover:text-[var(--text-primary)] data-[popup-open]:bg-[var(--sidebar-item-hover)] data-[popup-open]:text-[var(--text-primary)]';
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
 * `toolbarHost` is where the page's own controls go (the title row in Pages,
 * the panel's bar beside a conversation).
 */
export function PageEditor({ page, pages, toolbarHost }: { page: PageInfo; pages: PageInfo[]; toolbarHost?: HTMLElement | null }) {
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
  const titleInputRef = useRef<HTMLTextAreaElement | null>(null);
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
    if (!loaded || !focusTitleRef.current) return;
    focusTitleRef.current = false;
    titleInputRef.current?.focus();
  }, [loaded]);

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

  const menus = usePageEditorMenus(() => viewRef.current, {
    pages,
    pageId,
    onAsk: (passage) => {
      void save().then(() => askAgentAboutPage(page, { passage: passage?.text }));
    },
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
      EditorView.updateListener.of((update) => setChanges(pageReviewCount(update.state))),
      ...menus.extensions,
    ],
    [menus.extensions],
  );

  const handleView = useCallback((view: EditorView | null) => {
    viewRef.current = view;
    const review = storedRef.current?.review;
    if (view && review) view.dispatch({ effects: setPageReview.of({ base: review.content, by: review.by }) });
    if (view && anchorsRef.current.length) view.dispatch({ effects: setPageComments.of(anchorsRef.current) });
    if (!view) setChanges(0);
  }, []);

  const handleText = useCallback(
    (next: string) => {
      textRef.current = next;
      setText(next);
      scheduleSave();
    },
    [scheduleSave],
  );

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
      <button
        type="button"
        aria-label="Comments"
        title="Comments"
        aria-pressed={commentsOpen}
        data-page-comments-toggle
        onClick={() => setCommentsOpen((open) => !open)}
        className={`${TOOL_BUTTON} ${openComments.length ? 'w-auto gap-1 px-1.5' : ''} ${commentsOpen ? 'bg-[var(--sidebar-item-hover)] text-[var(--text-primary)]' : ''}`}
      >
        <MessageCircle className="h-4 w-4" strokeWidth={1.6} />
        {openComments.length ? <span className="text-[12px] tabular-nums" data-page-comments-count>{openComments.length}</span> : null}
      </button>
      <DropdownMenu
        onOpenChange={(open) => {
          if (!open) return;
          setVersions(null);
          void window.electron.pages
            .history(pageId)
            .then((list) => aliveRef.current && setVersions(list))
            .catch(() => aliveRef.current && setVersions([]));
        }}
      >
        <DropdownMenuTrigger asChild>
          <button type="button" aria-label="History" title="History" data-page-history className={TOOL_BUTTON}>
            <History className="h-4 w-4" strokeWidth={1.6} />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" sideOffset={6} className="max-h-[320px] min-w-[220px] overflow-y-auto">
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
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );

  return (
    <div ref={rootRef} className="aegis-page-editor relative flex min-h-0 flex-1" data-page-editor={pageId}>
      {toolbarHost ? createPortal(toolbar, toolbarHost) : null}
      {earlier ? null : menus.overlays}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      {earlier ? (
        <div className="flex min-h-0 flex-1 flex-col" data-page-earlier={earlier.revision}>
          <div className="flex h-10 flex-shrink-0 items-center gap-2 border-b border-[var(--border)] px-4 text-[13px]">
            <span className="min-w-0 flex-1 truncate text-[var(--text-secondary)]">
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
            <div className="aegis-page-head">
              <div className="aegis-page-title">{earlier.title}</div>
            </div>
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
          header={
            <div className="aegis-page-head">
              <textarea
                ref={titleInputRef}
                value={title}
                rows={1}
                placeholder={UNTITLED_PAGE}
                aria-label="Page title"
                spellCheck={false}
                data-page-title
                className="aegis-page-title"
                onChange={(event) => handleTitle(event.target.value)}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing) return;
                  if (event.key === 'Enter' || event.key === 'ArrowDown') {
                    event.preventDefault();
                    focusText();
                  }
                }}
              />
              <div className="aegis-page-meta" data-page-meta>
                <span>{`${describePageEdited(page.updatedAt, now)}${page.editedBy ? ` by ${pageEditorLabel(page.editedBy)}` : ''}`}</span>
                <span aria-hidden="true">·</span>
                <span>{`${words.toLocaleString('en-US')} ${words === 1 ? 'word' : 'words'}`}</span>
              </div>
            </div>
          }
        />
      )}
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
          onAsk={(comment) => void save().then(() => askAgentAboutPage(page, { comment }))}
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
