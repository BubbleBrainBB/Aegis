import { RemotePicture, RemotePictures, ReportPictures, usePictureRoute, useRemoteDevice } from '../components/RemotePictures';
import { picturePath } from '../../shared/remote/pictures';
import { ImageStudioSessionContext, openImageStudio } from '../lib/image-studio';
import { isValidElement, memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import ReactMarkdown, { defaultUrlTransform } from 'react-markdown';
import { parseTaskLink } from '../../shared/session-links';
import { parseDesignLink } from '../../shared/design-links';
import { parsePageLink } from '../../shared/pages';
import { openPageLink } from '../utils/page-actions';
import rehypeRaw from 'rehype-raw';
import rehypeKatex from 'rehype-katex';
import rehypeSanitize from 'rehype-sanitize';
import type { Components } from 'react-markdown';
import {
  Check,
  Code2,
  Copy,
  Maximize2,
  Minimize2,
  Workflow,
  TextWrap,
  TextWrapDisabled,
} from '../components/icons';
import { toast } from 'sonner';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { FileTypeIcon } from '../components/FileTypeIcon';
import { HighlightedCode } from '../components/HighlightedCode';
import { MermaidDiagramView, chatScrollerAtEnd, useMermaidDiagram } from '../components/MermaidDiagram';
import { useShallow } from 'zustand/react/shallow';
import { useAppStore } from '../store/useAppStore';
import { openDesignLink } from '../store/useDesignStore';
import { MarkdownSessionLink } from '../components/main-bot/MainBotTaskChip';
import { isHtmlFilePath, openHtmlFileInBrowserTab } from '../utils/html-preview';
import { FileText, Globe, Palette } from '../components/icons';
import { faviconUrlForHostname, isFaviconPlaceholder } from '../utils/link-favicons';
import { resolveInlineMediaReference, resolveProjectFileReference } from '../utils/project-file-navigation';
import { pickProjectFileMatch } from '../components/ProjectFileMatchDialog';
import { resolveTranscriptFileReference } from '../utils/transcript-file-paths';
import {
  EMPTY_GENERATED_MEDIA,
  extractGeneratedMediaFromMessages,
  findGeneratedMediaForPath,
  resolveGeneratedMediaPath,
  stripGeneratedMediaEmbeds,
} from '../utils/generated-media';
import { markdownRemarkPlugins } from '../utils/markdown-math';
import {
  getProjectFileLink,
  isLocalFileUrl,
  looksLikeRevealablePath,
  normalizeSlashPath,
  parseLineSuffix,
  type ProjectFileLink,
} from '../utils/markdown-file-links';
import { renderDeliverAssets } from '../utils/deliver-assets';
import { DesignBoardLinksContext, DesignLinkSessionContext, remarkDesignBoardLinks } from '../utils/design-board-links';
import {
  MERMAID_FENCE_ATTRIBUTE,
  isMermaidLanguage,
  mermaidSanitizeSchema,
  remarkMermaidFences,
} from '../utils/mermaid-fence';

async function statProjectFile(cwd: string, relativePath: string): Promise<string | null> {
  try {
    const preview = await window.electron.readProjectFilePreview(cwd, relativePath) as {
      kind?: string;
      path?: string;
    };
    if (preview && preview.kind !== 'error' && preview.path) return preview.path;
  } catch {
    // Fall through to the Grok session directory.
  }
  try {
    return await window.electron.resolveGrokSessionFile(cwd, relativePath);
  } catch {
    return null;
  }
}

function dirnameOfPath(filePath: string): string {
  const normalized = filePath.replace(/\\/g, '/');
  const index = normalized.lastIndexOf('/');
  return index > 0 ? normalized.slice(0, index) : '/';
}

function isUnderRoot(root: string | null | undefined, filePath: string): boolean {
  if (!root) return false;
  const prefix = root.replace(/\\/g, '/').replace(/\/+$/, '');
  return filePath === prefix || filePath.startsWith(`${prefix}/`);
}

interface MDContentProps {
  content: string;
  className?: string;
  allowHtml?: boolean;
}

function extractTextContent(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') {
    return String(node);
  }

  if (Array.isArray(node)) {
    return node.map((child) => extractTextContent(child)).join('');
  }

  if (node && typeof node === 'object' && 'props' in node) {
    const childNode = (node as { props?: { children?: ReactNode } }).props?.children;
    return extractTextContent(childNode ?? '');
  }

  return '';
}

function formatLanguageLabel(language: string): string {
  if (language.toLowerCase() === 'plaintext') return 'text';
  if (language.toLowerCase() === 'javascript') return 'JavaScript';
  if (language.toLowerCase() === 'typescript') return 'TypeScript';
  if (language.toLowerCase() === 'bash') return 'Bash';
  if (language.toLowerCase() === 'shell') return 'Shell';
  if (language.toLowerCase() === 'json') return 'JSON';
  if (language.toLowerCase() === 'diff') return 'Diff';
  if (language.toLowerCase() === 'mermaid') return 'Mermaid';
  return language.replace(/[-_]/g, ' ');
}

function shouldDisplayLanguageLabel(language?: string): boolean {
  if (!language) {
    return false;
  }

  const normalized = language.toLowerCase();
  return !['diff', 'text', 'plaintext'].includes(normalized);
}

function extractCodeChild(children: ReactNode): {
  className?: string;
  codeChildren: ReactNode;
  /** A ```mermaid fence that has its closing fence. */
  closedMermaidFence?: boolean;
} {
  const codeElement =
    isValidElement(children)
      ? children
      : Array.isArray(children) && children.length === 1 && isValidElement(children[0])
        ? children[0]
        : null;

  if (!codeElement) {
    return { codeChildren: children };
  }

  const props = codeElement.props as {
    className?: string;
    children?: ReactNode;
    [MERMAID_FENCE_ATTRIBUTE]?: string;
  };
  return {
    className: props.className,
    codeChildren: props.children,
    closedMermaidFence: props[MERMAID_FENCE_ATTRIBUTE] === 'closed',
  };
}

/** Hostname for http(s) links, without leading www. */
function getHttpLinkHostname(href: string | undefined): string | null {
  if (!href) return null;
  try {
    const url = new URL(href);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      return null;
    }
    const host = url.hostname.toLowerCase().replace(/^www\./, '');
    return host || null;
  } catch {
    return null;
  }
}

function LinkFavicon({ hostname }: { hostname: string }) {
  const [failed, setFailed] = useState(false);

  if (failed) {
    return <Globe className="md-app-link-globe" aria-hidden="true" />;
  }

  return (
    <img
      src={faviconUrlForHostname(hostname)}
      alt=""
      className="md-app-link-favicon"
      aria-hidden="true"
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onLoad={(event) => {
        if (isFaviconPlaceholder(event.currentTarget)) setFailed(true);
      }}
      onError={() => setFailed(true)}
    />
  );
}

function shouldShowLineSuffix(children: ReactNode, line: number | undefined): line is number {
  if (!line) return false;
  const text = extractTextContent(children);
  return !new RegExp(`(?:\\bline\\s*${line}\\b|#L${line}\\b|:${line}\\b)`, 'i').test(text);
}

function getInlineProjectFileCode(text: string): ProjectFileLink | null {
  const raw = text.trim();
  if (!raw || raw.length > 180 || /[\r\n\t]/.test(raw) || raw.includes('\0')) {
    return null;
  }
  if (/^(?:https?|mailto|tel|javascript|data|blob|file):/i.test(raw)) {
    return null;
  }
  // Wildcard mentions such as `verify-*.mjs` name a family of files, not a
  // real one — clicking would dead-end in the Files panel, so keep them as
  // plain inline code.
  if (/[*?[\]{}]/.test(raw)) {
    return null;
  }

  const parsed = parseLineSuffix(normalizeSlashPath(raw));
  const path = parsed.path.replace(/^\.\//, '');
  if (!path || path === '.' || path.startsWith('/')) {
    return null;
  }

  const basename = path.split('/').filter(Boolean).pop() || path;
  if (!basename || /^\.[^.]+$/.test(basename)) {
    return null;
  }
  // Versioned directory names such as `test-gpt-5.6` end in a numeric
  // segment, but that does not make them files. Requiring an alphabetic
  // extension keeps those names as plain, non-interactive inline code.
  if (!/\.[A-Za-z][A-Za-z0-9_-]{0,12}$/.test(basename)) {
    return null;
  }

  return { path, line: parsed.line };
}

function useProjectFileNavigation(sessionOverride?: string | null) {
  const { cwd, sessionProjectCwd } = useAppStore(
    useShallow((state) => {
      const targetId = sessionOverride ?? state.activeSessionId;
      const session = targetId ? state.sessions[targetId] : null;
      return {
        cwd: session?.cwd || state.projectCwd || null,
        sessionProjectCwd: session?.projectCwd || null,
      };
    })
  );
  // worktree 会话的 cwd 指向隔离检出，但模型引用常用主工作区（项目根）的
  // 绝对路径——两个根都参与相对化
  const roots = useMemo(() => [cwd, sessionProjectCwd], [cwd, sessionProjectCwd]);

  const openProjectFile = useCallback((projectFile: ProjectFileLink) => {
    const state = useAppStore.getState();
    const targetId = sessionOverride ?? state.activeSessionId;
    const session = targetId ? state.sessions[targetId] : null;
    const currentCwd = session?.cwd || state.projectCwd || null;
    if (!currentCwd && !projectFile.external) return;
    void (async () => {
      try {
        const transcriptHit = session
          ? findGeneratedMediaForPath(
              projectFile.path,
              extractGeneratedMediaFromMessages(session.messages)
            )
          : null;
        const located = projectFile.external
          ? {
              status: 'resolved' as const,
              cwd: projectFile.path.replace(/\\/g, '/').replace(/\/[^/]*$/, '') || '/',
              path: projectFile.path,
            }
          : transcriptHit
            ? {
                status: 'resolved' as const,
                cwd: currentCwd || dirnameOfPath(resolveGeneratedMediaPath(currentCwd, transcriptHit.path)),
                path: resolveGeneratedMediaPath(currentCwd, transcriptHit.path),
              }
          : await resolveProjectFileReference({
              requestedPath: projectFile.path,
              primaryRoots: [currentCwd, session?.projectCwd],
              workspaceRoots: [
                ...Object.values(state.sessions).flatMap((item) => [item.cwd, item.projectCwd]),
                ...await window.electron.getRecentCwds(20),
              ],
              loadTree: async (root) => {
                const latest = useAppStore.getState();
                return latest.projectTreeCwd === root && latest.projectTree
                  ? latest.projectTree
                  : window.electron.getProjectTree(root);
              },
              statFile: statProjectFile,
            });
        // In no workspace: the transcript may say where the file really is.
        const resolved = located.status === 'not-found' && session
          ? await resolveTranscriptFileReference({
              requestedPath: projectFile.path,
              messages: session.messages,
              statFile: statProjectFile,
            })
          : located;

        if (resolved.status === 'not-found') {
          toast.error(`Couldn’t find “${projectFile.path}” in known workspaces.`);
          return;
        }

        const target = resolved.status === 'ambiguous'
          ? await pickProjectFileMatch({
              requestedPath: projectFile.path,
              matches: resolved.matches,
            })
          : resolved;
        if (!target) return;

        const latest = useAppStore.getState();
        // HTML references in agent responses are result-oriented and open in
        // the built-in browser after resolving through the same workspace path.
        if (latest.activeSessionId && isHtmlFilePath(target.path)) {
          await openHtmlFileInBrowserTab({
            cwd: target.cwd,
            filePath: target.path,
            sessionId: latest.activeSessionId,
          });
          latest.openRightUtilityTab('browser', { instantReveal: true });
          return;
        }

        const insideProject = isUnderRoot(currentCwd, target.path) || isUnderRoot(session?.projectCwd, target.path);
        if (insideProject) {
          try {
            const tree = await window.electron.getProjectTree(target.cwd);
            if (tree) useAppStore.getState().setProjectTree(target.cwd, tree);
          } catch {
            // Opening the file still succeeds if the tree refresh fails.
          }
        }

        useAppStore.getState().openProjectFileInRightPanel({
          cwd: insideProject ? (currentCwd || target.cwd) : dirnameOfPath(target.path),
          path: target.path,
          external: projectFile.external || !insideProject,
          lineStart: projectFile.line,
        });
      } catch (error) {
        toast.error(`Failed to open file: ${String(error)}`);
      }
    })();
  }, [sessionOverride]);

  return { cwd, roots, openProjectFile };
}

function MarkdownImage({ src, alt }: { src?: string; alt?: string }) {
  const route = usePictureRoute(src);
  if (route && src && !/^https?:/i.test(src)) {
    return route.length ? <RemotePictures items={route.map(p => ({ ...p, name: alt || p.name }))} />
      : <span title={src}>{alt || src} · Image source unavailable</span>;
  }
  return <LocalMarkdownImage src={src} alt={alt} />;
}

function LocalMarkdownImage({ src, alt }: { src?: string; alt?: string }) {
  const imageSessionId = useContext(ImageStudioSessionContext);
  const [resolvedImagePath, setResolvedImagePath] = useState<string | null>(null);
  const { cwd, roots, openProjectFile } = useProjectFileNavigation(imageSessionId);
  const pendingRef = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false);
  const [preview, setPreview] = useState<{ kind: 'image' | 'video'; src: string } | null>(null);
  const [failed, setFailed] = useState(false);
  const generatedMediaMatch = useAppStore((state) => {
    if (!src) return null;
    const id = imageSessionId || state.activeSessionId;
    const session = id ? state.sessions[id] : null;
    if (!session) return null;
    return findGeneratedMediaForPath(src, extractGeneratedMediaFromMessages(session.messages));
  });

  const remote = Boolean(src && /^(?:https?:|data:|blob:)/i.test(src));
  const hideForGallery = Boolean(!remote && generatedMediaMatch);

  useEffect(() => {
    const element = pendingRef.current;
    if (!element || visible || remote || hideForGallery) return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        setVisible(true);
        observer.disconnect();
      }
    }, { rootMargin: '400px' });
    observer.observe(element);
    return () => observer.disconnect();
  }, [visible, remote, hideForGallery, src]);

  useEffect(() => {
    if (!src || remote || hideForGallery || !visible) return;
    let cancelled = false;
    setPreview(null);
    setResolvedImagePath(null);
    setFailed(false);

    void (async () => {
      const candidates = [src.replace(/^\.\//, '')];
      const base = candidates[0].split('/').pop();
      if (base && base !== candidates[0]) candidates.push(base);
      if (base && !candidates[0].includes('/')) {
        candidates.push(`images/${base}`, `assets/${base}`, `videos/${base}`);
      }

      try {
        for (const requestedPath of candidates) {
          const projectFile = getProjectFileLink(requestedPath, roots)
            || getInlineProjectFileCode(requestedPath);
          if (!projectFile) continue;
          const resolved = projectFile.external
            ? {
                status: 'resolved' as const,
                cwd: projectFile.path.replace(/\\/g, '/').replace(/\/[^/]*$/, '') || '/',
                path: projectFile.path,
              }
            : await resolveInlineMediaReference(projectFile.path, roots, window.electron.findProjectMediaPaths);
          if (cancelled) return;
          if (resolved.status !== 'resolved') continue;
          const previewCwd = isUnderRoot(resolved.cwd, resolved.path)
            ? resolved.cwd
            : dirnameOfPath(resolved.path);
          const filePreview = await window.electron.readProjectFilePreview(
            previewCwd,
            resolved.path
          ) as { kind?: string; dataUrl?: string; previewUrl?: string };
          if (cancelled) return;
          if (filePreview?.kind === 'image' && filePreview.dataUrl) {
            setResolvedImagePath(resolved.path);
            setPreview({ kind: 'image', src: filePreview.dataUrl });
            return;
          }
          if (filePreview?.kind === 'video' && filePreview.previewUrl) {
            setPreview({ kind: 'video', src: filePreview.previewUrl });
            return;
          }
        }
        if (!cancelled) setFailed(true);
      } catch {
        if (!cancelled) setFailed(true);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [visible, roots, hideForGallery, remote, src, imageSessionId]);

  if (!src) return null;
  if (hideForGallery) return null;

  if (remote) {
    return <img src={src} alt={alt || ''} className="md-generated-image" />;
  }

  const open = () => {
    if (imageSessionId && resolvedImagePath && openImageStudio(imageSessionId, resolvedImagePath)) return;
    const projectFile = getProjectFileLink(src, roots) || getInlineProjectFileCode(src);
    if (projectFile) openProjectFile(projectFile);
  };

  if (preview?.kind === 'video') {
    return (
      <video
        src={preview.src}
        className="md-generated-image"
        controls
        playsInline
        aria-label={alt || 'Generated video'}
      />
    );
  }

  if (preview?.kind === 'image') {
    return (
      <button type="button" onClick={open} className="md-generated-image-button" title={alt || src}>
        <img src={preview.src} alt={alt || ''} className="md-generated-image" />
      </button>
    );
  }

  if (failed) {
    return (
      <button type="button" onClick={open} className="md-generated-image-fallback" title={src}>
        {alt || src}
      </button>
    );
  }

  return <span ref={pendingRef} className="md-generated-image-pending">{alt || 'Loading image…'}</span>;
}

function MarkdownAnchor({
  href,
  children,
}: {
  href?: string;
  children: ReactNode;
}) {
  const { cwd, roots, openProjectFile } = useProjectFileNavigation();
  const route = usePictureRoute(href);
  const projectFile = getProjectFileLink(href, roots);
  const chatSessionId = useContext(DesignLinkSessionContext);

  const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
    if (!projectFile || (!cwd && !projectFile.external)) return;

    event.preventDefault();
    event.stopPropagation();
    openProjectFile(projectFile);
  };

  const linkedSessionId = href ? parseTaskLink(href) : null;
  if (href && linkedSessionId) {
    return (
      <MarkdownSessionLink href={href} sessionId={linkedSessionId} chatSessionId={chatSessionId}>
        {children}
      </MarkdownSessionLink>
    );
  }

  const designLink = href ? parseDesignLink(href) : null;
  if (designLink) {
    return <a href={href} className="md-app-link md-design-link" onClick={event => {
      event.preventDefault();
      const sessionId = chatSessionId ?? useAppStore.getState().activeSessionId;
      if (sessionId) void openDesignLink(sessionId, designLink.documentId, designLink.boardId);
    }}><Palette className="md-file-link-icon" aria-hidden="true" /><span className="md-link-label">{children}</span></a>;
  }

  const pageLink = href ? parsePageLink(href) : null;
  if (pageLink) {
    return <a href={href} className="md-app-link md-page-link" onClick={event => {
      event.preventDefault();
      openPageLink(pageLink, chatSessionId);
    }}><FileText className="md-file-link-icon" aria-hidden="true" /><span className="md-link-label">{children}</span></a>;
  }

  if (route && (picturePath(href) || projectFile)) {
    if (route.length === 1) return <RemotePicture picture={route[0]}>{children}</RemotePicture>;
    if (route.length > 1) return <RemotePictures items={route} />;
    return <span title={href}>{children} · Open on original device</span>;
  }
  if (projectFile) {
    const showLine = shouldShowLineSuffix(children, projectFile.line);
    const isHtmlFile = isHtmlFilePath(projectFile.path);
    const title = projectFile.line
      ? `Open ${projectFile.path} at line ${projectFile.line}`
      : `Open ${projectFile.path}`;

    return (
      <a
        href={href}
        className="md-file-link"
        onClick={handleClick}
        title={title}
      >
        {isHtmlFile ? (
          <Code2 className="md-file-link-icon" aria-hidden="true" />
        ) : (
          <FileTypeIcon
            name={projectFile.path}
            className="md-file-link-icon"
            fallbackClassName="md-file-link-fallback-icon"
            useCurrentColor
          />
        )}
        <span className="md-link-label">{children}</span>
        {showLine && <span className="md-file-link-line">(line {projectFile.line})</span>}
      </a>
    );
  }

  // External http(s) links: chip with the site's favicon (falls back to monogram).
  const linkHostname = getHttpLinkHostname(href);
  if (linkHostname) {
    return (
      <a
        href={href}
        className="md-app-link md-app-link-site"
        target="_blank"
        rel="noopener noreferrer"
        title={href}
      >
        <LinkFavicon hostname={linkHostname} />
        <span className="md-link-label">{children}</span>
      </a>
    );
  }

  return (
    <a
      href={href}
      className="text-[var(--accent)] hover:underline"
      target="_blank"
      rel="noopener noreferrer"
      onClick={handleClick}
    >
      {children}
    </a>
  );
}

function InlineProjectFileCode({ projectFile }: { projectFile: ProjectFileLink }) {
  const { cwd, openProjectFile } = useProjectFileNavigation();
  const route = usePictureRoute(projectFile.path);
  if (route) {
    return route?.length === 1 ? <RemotePicture picture={route[0]}>{projectFile.path}</RemotePicture> : <code>{projectFile.path}</code>;
  }
  const isHtmlFile = isHtmlFilePath(projectFile.path);
  const title = projectFile.line
    ? `Open ${projectFile.path} at line ${projectFile.line}`
    : `Open ${projectFile.path}`;
  const content = (
    <>
      {isHtmlFile ? (
        <Code2 className="md-inline-file-code-icon" aria-hidden="true" />
      ) : (
        <FileTypeIcon
          name={projectFile.path}
          className="md-inline-file-code-icon"
          fallbackClassName="md-inline-file-code-fallback-icon"
          useCurrentColor
        />
      )}
      <span className="md-inline-file-code-label">{projectFile.path}</span>
      {projectFile.line ? (
        <span className="md-inline-file-code-line">(line {projectFile.line})</span>
      ) : null}
    </>
  );

  if (!cwd) {
    return (
      <span className="md-inline-file-code" title={projectFile.path}>
        {content}
      </span>
    );
  }

  return (
    <button
      type="button"
      className="md-inline-file-code"
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        openProjectFile(projectFile);
      }}
      title={title}
    >
      {content}
    </button>
  );
}

function InlinePathCode({ text }: { text: string }) {
  const [revealing, setRevealing] = useState(false);
  const route = usePictureRoute(text);
  if (route !== null) {
    return route.length === 1 ? <RemotePicture picture={route[0]}>{text}</RemotePicture> : <code>{text}</code>;
  }

  const handleReveal = async () => {
    setRevealing(true);
    try {
      const result = await window.electron.revealPath(text);
      if (!result?.ok) {
        toast.error(result?.message || 'Failed to reveal path.');
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to reveal path.');
    } finally {
      setRevealing(false);
    }
  };

  return (
    <button
      type="button"
      onClick={() => void handleReveal()}
      disabled={revealing}
      className="md-inline-code md-inline-code-path"
      title={revealing ? 'Revealing...' : 'Reveal in file manager'}
      aria-label={revealing ? `Revealing ${text}` : `Reveal ${text} in file manager`}
    >
      {text}
    </button>
  );
}

function CodeBlock({
  language,
  children,
  actions,
  body,
  note,
}: {
  language?: string;
  children: ReactNode;
  /** Buttons ahead of Copy. */
  actions?: ReactNode;
  /** Shown in place of the code, which Copy still copies. */
  body?: ReactNode;
  /** A line under the code. */
  note?: ReactNode;
}) {
  const [copied, setCopied] = useState(false);
  const [wrapLines, setWrapLines] = useState(false);
  const rawCode = extractTextContent(children).replace(/\n$/, '');
  const showLanguageLabel = shouldDisplayLanguageLabel(language);
  const languageLabel = showLanguageLabel ? formatLanguageLabel(language!) : 'text';

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(rawCode);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // ignore clipboard failures
    }
  };

  return (
    <div className="md-code-block">
      <div className="md-code-header">
        <span className="md-code-language">{languageLabel}</span>
        <div className="md-code-actions">
          {actions}
          {body ? null : (
            <button
              type="button"
              onClick={() => setWrapLines((current) => !current)}
              className="md-code-action"
              title={wrapLines ? 'Disable word wrap' : 'Enable word wrap'}
              aria-label={wrapLines ? 'Disable word wrap' : 'Enable word wrap'}
              aria-pressed={wrapLines}
            >
              {wrapLines ? (
                <TextWrapDisabled className="h-4 w-4" />
              ) : (
                <TextWrap className="h-4 w-4" />
              )}
            </button>
          )}
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="md-code-action"
            title={copied ? 'Copied' : 'Copy code'}
            aria-label={copied ? 'Copied' : 'Copy code'}
          >
            {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
          </button>
        </div>
      </div>

      {body ?? (
        <HighlightedCode
          code={rawCode}
          language={language}
          showLineNumbers={false}
          wrapLongLines={wrapLines}
        />
      )}
      {note}
    </div>
  );
}

/**
 * A ```mermaid fence. It is the diagram once the fence is closed and Mermaid
 * can draw it; until then, and whenever it cannot, it is the source like any
 * other code block.
 */
function MermaidCodeBlock({ code, closed }: { code: string; closed: boolean }) {
  const blockRef = useRef<HTMLDivElement>(null);
  const followRef = useRef<HTMLElement | null>(null);
  const noteReaderAtEnd = useCallback(() => {
    followRef.current = chatScrollerAtEnd(blockRef.current);
  }, []);
  const { diagram, error } = useMermaidDiagram(code, closed, noteReaderAtEnd);
  // The drawing arrives after the answer, and is rarely as tall as its source.
  // A reader at the end of the chat stays there.
  useLayoutEffect(() => {
    const scroller = followRef.current;
    followRef.current = null;
    if (scroller) scroller.scrollTop = scroller.scrollHeight;
  }, [diagram, error]);
  const [showSource, setShowSource] = useState(false);
  const [actualSize, setActualSize] = useState(false);
  const [shrunk, setShrunk] = useState(false);
  const onFitChange = useCallback((next: boolean) => setShrunk(next), []);
  const showDiagram = Boolean(diagram) && !showSource;

  const actions = diagram ? (
    <>
      {showDiagram && (shrunk || actualSize) ? (
        <button
          type="button"
          onClick={() => setActualSize((current) => !current)}
          className="md-code-action"
          title={actualSize ? 'Fit to width' : 'Show at full size'}
          aria-label={actualSize ? 'Fit to width' : 'Show at full size'}
          aria-pressed={actualSize}
        >
          {actualSize ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
        </button>
      ) : null}
      <button
        type="button"
        onClick={() => setShowSource((current) => !current)}
        className="md-code-action"
        title={showSource ? 'Show diagram' : 'Show source'}
        aria-label={showSource ? 'Show diagram' : 'Show source'}
        aria-pressed={showSource}
      >
        {showSource ? <Workflow className="h-4 w-4" /> : <Code2 className="h-4 w-4" />}
      </button>
    </>
  ) : null;

  return (
    <div ref={blockRef} className="md-mermaid" data-mermaid-state={showDiagram ? 'diagram' : error ? 'error' : 'source'}>
      <CodeBlock
        language="mermaid"
        actions={actions}
        body={showDiagram && diagram ? (
          <MermaidDiagramView diagram={diagram} actualSize={actualSize} onFitChange={onFitChange} />
        ) : undefined}
        note={error && !diagram ? (
          <div className="md-mermaid-error" title={error}>
            Couldn’t draw this diagram
          </div>
        ) : undefined}
      >
        {code}
      </CodeBlock>
    </div>
  );
}

// 自定义组件映射
const components: Components = {
  h1: ({ children }) => (
    <h1 className="text-xl font-semibold mt-4 mb-2">{children}</h1>
  ),
  h2: ({ children }) => (
    <h2 className="text-lg font-semibold mt-3 mb-2">{children}</h2>
  ),
  h3: ({ children }) => (
    <h3 className="text-base font-semibold mt-2 mb-1">{children}</h3>
  ),
  p: ({ children }) => <p className="my-2">{children}</p>,
  ul: ({ children }) => <ul className="list-disc pl-6 my-2">{children}</ul>,
  ol: ({ children }) => <ol className="list-decimal pl-6 my-2">{children}</ol>,
  li: ({ children }) => <li className="my-1">{children}</li>,
  a: ({ href, children }) => <MarkdownAnchor href={href}>{children}</MarkdownAnchor>,
  img: ({ src, alt }) => <MarkdownImage src={src} alt={alt} />,
  blockquote: ({ children }) => (
    <blockquote className="border-l-[3px] border-[var(--border)] pl-4 my-2 text-[var(--text-secondary)]">
      {children}
    </blockquote>
  ),
  code: ({ className, children, ...props }) => {
    const text = extractTextContent(children);
    if (!className && looksLikeRevealablePath(text)) {
      return <InlinePathCode text={text} />;
    }
    if (!className) {
      const projectFile = getInlineProjectFileCode(text);
      if (projectFile) {
        return <InlineProjectFileCode projectFile={projectFile} />;
      }
    }

    return (
      <code
        className="md-inline-code"
        {...props}
      >
        {children}
      </code>
    );
  },
  pre: ({ children }) => {
    const { className, codeChildren, closedMermaidFence } = extractCodeChild(children);
    const match = /language-([\w-]+)/.exec(className || '');

    if (isMermaidLanguage(match?.[1])) {
      return (
        <MermaidCodeBlock
          code={extractTextContent(codeChildren).replace(/\n$/, '')}
          closed={Boolean(closedMermaidFence)}
        />
      );
    }

    return (
      <CodeBlock language={match?.[1]}>
        {codeChildren}
      </CodeBlock>
    );
  },
  table: ({ children }) => (
    <div className="overflow-x-auto my-3">
      <table className="w-full border-collapse">{children}</table>
    </div>
  ),
  th: ({ children }) => (
    <th className="border border-[var(--border)] bg-[var(--bg-tertiary)] px-3 py-2 text-left">
      {children}
    </th>
  ),
  td: ({ children }) => (
    <td className="border border-[var(--border)] px-3 py-2">{children}</td>
  ),
};

const chatRemarkPlugins = [...markdownRemarkPlugins, remarkMermaidFences];

function MDContentImpl({ content, className = '', allowHtml = false }: MDContentProps) {
  const remote = useRemoteDevice();
  const report = useContext(ReportPictures);
  const generatedMedia = useAppStore((state) => {
    if (remote || report) return EMPTY_GENERATED_MEDIA;
    const session = state.activeSessionId ? state.sessions[state.activeSessionId] : null;
    return session ? extractGeneratedMediaFromMessages(session.messages) : EMPTY_GENERATED_MEDIA;
  });
  const renderedContent = useMemo(
    () => stripGeneratedMediaEmbeds(
      renderDeliverAssets(content, (path) => Boolean(findGeneratedMediaForPath(path, generatedMedia))),
      generatedMedia
    ),
    [content, generatedMedia]
  );
  const disallowedElements = ['script', 'style', 'iframe', 'object', 'embed', 'link', 'meta', 'base'];
  const designBoardLinks = useContext(DesignBoardLinksContext);
  const remarkPlugins = useMemo(
    () => designBoardLinks
      ? [...chatRemarkPlugins, [remarkDesignBoardLinks, JSON.parse(designBoardLinks)] as never]
      : chatRemarkPlugins,
    [designBoardLinks]
  );

  const rehypePlugins = useMemo(() => {
    const plugins: Parameters<typeof ReactMarkdown>[0]['rehypePlugins'] = allowHtml
      ? [rehypeRaw, [rehypeSanitize, mermaidSanitizeSchema], rehypeKatex]
      : [rehypeKatex];
    return plugins;
  }, [allowHtml]);

  const fallback = (
    <div className="md-code-block">
      <HighlightedCode code={renderedContent} showLineNumbers={false} />
    </div>
  );

  // 处理空内容
  if (!renderedContent || renderedContent.trim() === '') {
    return null;
  }

  return (
    <div className={`markdown-content ${className}`}>
      <ErrorBoundary fallback={fallback} resetKey={renderedContent}>
        <ReactMarkdown
          urlTransform={url => parseTaskLink(url) || parseDesignLink(url) || parsePageLink(url) || isLocalFileUrl(url) ? url : defaultUrlTransform(url)}
          remarkPlugins={remarkPlugins}
          rehypePlugins={rehypePlugins}
          disallowedElements={disallowedElements}
          unwrapDisallowed={true}
          components={components}
        >
          {renderedContent}
        </ReactMarkdown>
      </ErrorBoundary>
    </div>
  );
}

/**
 * Memoized markdown renderer (P2). Props are primitives, so the default
 * shallow comparison applies: a completed message's markdown never re-parses
 * when its parent re-renders during streaming — previously every flush
 * re-ran remark/rehype over the entire visible history. Only the block whose
 * `content` actually changed (the live streaming tail) re-parses.
 */
export const MDContent = memo(MDContentImpl);
