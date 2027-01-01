import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Tooltip } from '@base-ui-components/react/tooltip';
import { attachmentExtension, supportsDocumentThumbnail } from '../../shared/attachment-policy';
import type { DirectoryReference, DirectorySummary } from '../../shared/directory-references';
import { File, FileText, FileZip, X } from './icons';
import type { Attachment } from '../types';
import { FileTypeIcon } from './FileTypeIcon';

function FolderGlyph({ className }: { className: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round">
      <path d="M2.5 6.75a3 3 0 0 1 3-3h2.8c.85 0 1.46.32 2.18.9l.8.65c.71.58 1.27.83 2.12.83h5.1a3 3 0 0 1 3 3v8.1a3 3 0 0 1-3 3h-13a3 3 0 0 1-3-3Z" />
      <path d="M2.5 11h19" />
    </svg>
  );
}

function RemoveButton({ label, onClick, floating = false }: { label: string; onClick: () => void; floating?: boolean }) {
  return (
    <button type="button" aria-label={label} onClick={onClick}
      className={`absolute z-10 flex size-6 items-center justify-center rounded-full opacity-0 transition-opacity duration-100 group-hover/chip:opacity-100 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-[var(--accent)] [@media(hover:none)]:opacity-100 ${floating ? '-right-2 -top-2' : '-right-0.5 -top-0.5'}`}>
      <span className="flex size-[15px] items-center justify-center rounded-full bg-neutral-500/85 text-white hover:bg-neutral-600">
        <X aria-hidden="true" className="size-2.5" strokeWidth={1.75} />
      </span>
    </button>
  );
}

const compactChip = 'group/chip relative flex h-12 w-[208px] min-w-0 max-w-full shrink-0 items-center gap-[9px] rounded-[10px] border border-[var(--border)] p-[5px] pr-[21px] transition-colors hover:bg-[var(--sidebar-item-hover)]/40';

function ChipLabel({ icon, name, subtitle }: { icon: ReactNode; name: string; subtitle: string }) {
  return (
    <>
      <div className="flex size-9 shrink-0 items-center justify-center rounded-[9px] bg-[var(--bg-tertiary)] text-[var(--text-secondary)]">{icon}</div>
      <div className="min-w-0">
        <div className="truncate text-xs font-medium leading-4 text-[var(--text-primary)]">{name}</div>
        <div className="text-[11px] leading-4 text-[var(--text-secondary)]">{subtitle}</div>
      </div>
    </>
  );
}

// The portal mounts after the hover delay. Recount when it reopens so the
// hint follows changes on disk without watching every folder in the draft.
function FolderHint({ folder }: { folder: DirectoryReference }) {
  const [summary, setSummary] = useState<DirectorySummary | null>();
  useEffect(() => {
    let active = true;
    const load = async () => {
      const result = await window.electron?.getComposerFolderSummary?.(folder).catch(() => null);
      if (active) setSummary(result ?? null);
    };
    void load();
    return () => { active = false; };
  }, [folder]);

  if (summary === undefined) return null;
  let hint = folder.name;
  if (summary) {
    const { files, folders, truncated } = summary;
    const counts = [];
    if (files || !folders) counts.push(`${files} ${files === 1 ? 'file' : 'files'}`);
    if (folders) counts.push(`${folders} ${folders === 1 ? 'folder' : 'folders'}`);
    hint = truncated ? `${files + folders}+ items` : counts.join(' · ');
  }
  return (
    <Tooltip.Popup role="tooltip" className="max-w-[min(320px,85vw)] truncate rounded-full bg-[var(--tooltip-bg)] px-3 py-1.5 text-[11px] leading-4 text-[var(--tooltip-fg)] shadow-[0_6px_16px_rgba(0,0,0,0.18)]">
      {hint}
    </Tooltip.Popup>
  );
}

function ComposerFolder({ folder, onRemove }: { folder: DirectoryReference; onRemove?: (id: string) => void }) {
  return (
    <Tooltip.Root disableHoverablePopup>
      <Tooltip.Trigger delay={450} render={<div data-directory-reference className={compactChip} role="group" aria-label={folder.path} />}>
        <ChipLabel icon={<FolderGlyph className="size-[21px]" />} name={folder.name} subtitle="Folder" />
        {onRemove && <RemoveButton label={`Remove folder ${folder.name}`} onClick={() => onRemove(folder.id)} />}
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Positioner className="pointer-events-none z-[9999]" side="bottom" sideOffset={2}>
          <FolderHint folder={folder} />
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  const precision = unitIndex === 0 ? 0 : value >= 10 ? 0 : 1;
  return `${value.toFixed(precision)} ${units[unitIndex]}`;
}

const PASTED_TEXT_LABEL_MAX_CHARS = 120;

function pastedTextLabel(text: string): string {
  const firstLine =
    text
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n')
      .split('\n')
      .map((line) => line.trim())
      .find(Boolean) || 'Pasted text';

  return firstLine.length > PASTED_TEXT_LABEL_MAX_CHARS
    ? `${firstLine.slice(0, PASTED_TEXT_LABEL_MAX_CHARS)}...`
    : firstLine;
}

/**
 * Composer pasted-text attachment: a compact horizontal chip — icon tile on
 * the left, the pasted text's first line as the title, a "Pasted text"
 * subtitle, and a floating remove badge on the corner.
 */
function PastedTextComposerChip({
  attachment,
  onRemove,
}: {
  attachment: Attachment;
  onRemove?: (attachmentId: string) => void;
}) {
  const label = pastedTextLabel(attachment.previewText || '');

  return (
    <div
      className="group/chip relative inline-flex max-w-[240px] items-center gap-2.5 rounded-2xl border border-[var(--border)] bg-[var(--bg-primary)] py-2 pl-2 pr-3 shadow-sm"
      title={attachment.path}
    >
      <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-[10px] bg-[var(--bg-tertiary)]">
        <FileText className="h-4.5 w-4.5 text-[var(--text-secondary)]" />
      </div>

      <div className="min-w-0">
        <div className="truncate text-xs font-medium text-[var(--text-primary)]">{label}</div>
        <div className="text-[10px] text-[var(--text-muted)]">Pasted text</div>
      </div>

      {onRemove && <RemoveButton floating label="Remove attachment" onClick={() => onRemove(attachment.id)} />}
    </div>
  );
}

/**
 * Sent-message pasted-text attachment: a single-line pill above the bubble —
 * small icon plus the pasted text's truncated first line.
 */
function PastedTextMessagePill({ attachment }: { attachment: Attachment }) {
  const label = pastedTextLabel(attachment.previewText || '');

  return (
    <div
      className="inline-flex max-w-[320px] items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--bg-tertiary)] px-3 py-1.5"
      title={attachment.path}
    >
      <FileText className="h-3.5 w-3.5 flex-shrink-0 text-[var(--text-muted)]" />
      <span className="truncate text-xs text-[var(--text-secondary)]">{label}</span>
    </div>
  );
}

/**
 * Composer image attachment: a plain square thumbnail with a floating remove
 * badge on its corner — no chip frame, no filename, no size (the picture is
 * the label).
 */
function ImageAttachmentThumb({
  attachment,
  preview,
  onRemove,
  onPreviewError,
}: {
  attachment: Attachment;
  preview?: string;
  onRemove?: (attachmentId: string) => void;
  onPreviewError: () => void;
}) {
  return (
    <div className="group/chip relative" title={attachment.path}>
      <div className="h-[84px] w-[84px] overflow-hidden rounded-[12px] border border-[var(--border)] bg-white">
        {preview ? (
          <img
            src={preview}
            className="h-full w-full object-cover"
            alt={attachment.name || 'Image attachment'}
            onError={onPreviewError}
          />
        ) : (
          <div className="h-full w-full bg-[var(--bg-secondary)]" />
        )}
      </div>

      {onRemove && <RemoveButton floating label="Remove attachment" onClick={() => onRemove(attachment.id)} />}
    </div>
  );
}

// Draw the archive without asking Quick Look to inspect its contents.
function ZipCover() {
  return (
    <div className="flex size-full items-end justify-center bg-[var(--bg-tertiary)]">
      <svg aria-hidden="true" viewBox="0 0 80 80" className="size-[77px] text-[var(--text-secondary)] drop-shadow-sm">
        <path d="M4 80V5a4 4 0 0 1 4-4h44l24 24v55" fill="var(--bg-primary)" stroke="currentColor" strokeOpacity=".2" />
        <path d="M52 1v20a4 4 0 0 0 4 4h20" fill="currentColor" opacity=".15" />
        <g fill="currentColor" opacity=".55">
          <path fillRule="evenodd" d="M35 10a5 5 0 0 1 10 0l1 12a6 6 0 0 1-12 0Zm5 9a3 3 0 1 0 0 6 3 3 0 1 0 0-6Z" />
          <path d="M40 32h5m-10 4h5m0 4h5m-10 4h5m0 4h5m-10 4h5m0 4h5m-10 4h5" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
        </g>
      </svg>
    </div>
  );
}

function ComposerFile({ attachment, onRemove }: { attachment: Attachment; onRemove?: (id: string) => void }) {
  const { id, name } = attachment;
  const previewable = supportsDocumentThumbnail(name) && typeof window !== 'undefined' && !!window.electron?.readComposerDocumentThumbnail;
  const [thumbnail, setThumbnail] = useState<string | null>();
  useEffect(() => {
    if (!previewable) return;
    let active = true;
    void window.electron.readComposerDocumentThumbnail(id, name).catch(() => null).then(url => {
      if (active) setThumbnail(url);
    });
    return () => { active = false; };
  }, [id, name, previewable]);

  const zip = attachmentExtension(name) === '.zip';
  const showPreview = zip || (previewable && thumbnail !== null);
  const format = name.split('.').pop()?.toUpperCase() || 'FILE';
  return (
    <div data-file-attachment="composer" title={name} className={showPreview
      ? 'group/chip relative flex size-[114px] max-w-full shrink-0 flex-col rounded-[10px] border border-[var(--border)] bg-[var(--bg-primary)] transition-colors hover:bg-[var(--sidebar-item-hover)]'
      : compactChip}>
      {showPreview ? (
        <>
          <div className="min-h-0 flex-1 overflow-hidden rounded-t-[9px] transition-[filter] group-hover/chip:brightness-95">
            {zip ? <ZipCover /> : thumbnail && <img src={thumbnail} alt="" draggable={false} className="size-full object-cover object-top" onError={() => setThumbnail(null)} />}
          </div>
          <div className="flex h-7 shrink-0 items-center gap-1 pl-2 pr-1.5">
            {zip ? (
              <FileZip aria-hidden="true" className="size-3.5 shrink-0 text-[var(--text-primary)]" />
            ) : (
              <svg aria-hidden="true" viewBox="0 0 16 16" className="size-3.5 shrink-0 text-blue-500" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round">
                <path d="M14 8.7V3.8A1.8 1.8 0 0 0 12.2 2H3.8A1.8 1.8 0 0 0 2 3.8v8.4A1.8 1.8 0 0 0 3.8 14h4.9L14 8.7Z" />
                <path d="M8.7 14v-3.5c0-1 .8-1.8 1.8-1.8H14M4.8 5h1m2.4 0h2.7m-6.1 3h1.7" />
              </svg>
            )}
            <span className="truncate text-[10.5px] font-medium text-[var(--text-primary)]">{name}</span>
          </div>
        </>
      ) : (
        <ChipLabel icon={<File aria-hidden="true" className="size-[22px]" strokeWidth={1.5} />} name={name} subtitle={format} />
      )}
      {onRemove && <RemoveButton floating={showPreview} label={`Remove attachment: ${name}`} onClick={() => onRemove(id)} />}
    </div>
  );
}

function FileAttachment({ attachment, onRemove, onOpen, variant }: {
  attachment: Attachment;
  onRemove?: (id: string) => void;
  onOpen?: (attachment: Attachment) => void;
  variant: 'composer' | 'message';
}) {
  if (variant === 'message') {
    const Icon = attachmentExtension(attachment.name) === '.zip' ? FileZip : File;
    const className = 'inline-flex h-8 min-w-0 max-w-full items-center gap-1.5 rounded-full border border-[var(--border)] bg-transparent px-3 text-[13px] text-[var(--text-primary)]';
    const content = (
      <>
        <Icon aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" strokeWidth={1.5} />
        <span className="min-w-0 truncate">{attachment.name}</span>
      </>
    );
    // Opens where the task's other sources preview: the right panel.
    if (onOpen) return (
      <button type="button" data-file-attachment="message" onClick={() => onOpen(attachment)} aria-label={`Open attachment: ${attachment.name}`} title={attachment.name} className={`${className} transition-colors hover:bg-[var(--sidebar-item-hover)]`}>
        {content}
      </button>
    );
    return <div data-file-attachment="message" className={className} title={attachment.name}>{content}</div>;
  }
  return <ComposerFile attachment={attachment} onRemove={onRemove} />;
}

export function AttachmentChips({
  attachments,
  directoryReferences,
  onRemove,
  onOpen,
  variant = 'composer',
}: {
  attachments: Attachment[];
  directoryReferences?: DirectoryReference[];
  onRemove?: (attachmentId: string) => void;
  /** Sent messages only: makes a file pill open its preview. */
  onOpen?: (attachment: Attachment) => void;
  variant?: 'composer' | 'message';
}) {
  const [previews, setPreviews] = useState<Record<string, string | null>>({});

  const imageAttachments = useMemo(
    () => attachments.filter((a) => a.kind === 'image'),
    [attachments]
  );

  useEffect(() => {
    let cancelled = false;

    const missing = imageAttachments.filter(
      (a) => !Object.prototype.hasOwnProperty.call(previews, a.id)
    );
    if (missing.length === 0) {
      return;
    }

    (async () => {
      const entries = await Promise.all(
        missing.map(async (a) => {
          const dataUrl = await window.electron.readAttachmentPreview(a.path);
          return [a.id, dataUrl] as const;
        })
      );

      if (cancelled) return;

      setPreviews((prev) => {
        const next = { ...prev };
        for (const [id, dataUrl] of entries) {
          next[id] = dataUrl;
        }
        return next;
      });
    })();

    return () => {
      cancelled = true;
    };
  }, [imageAttachments, previews]);

  const chipBg =
    variant === 'composer' ? 'bg-[var(--bg-tertiary)]' : 'bg-[var(--bg-tertiary)]';
  const chipBorder =
    variant === 'composer' ? 'border border-[var(--border)]' : 'border border-[var(--border)]';

  return (
    <div className={`flex min-w-0 max-w-full flex-wrap gap-2 ${variant === 'message' ? 'justify-end' : 'items-end'}`}>
      {directoryReferences?.map(folder => variant === 'composer' ? (
        <ComposerFolder key={folder.id} folder={folder} onRemove={onRemove} />
      ) : (
        <div key={folder.id} title={folder.path} data-directory-reference
          className="inline-flex h-8 min-w-0 max-w-full items-center gap-1.5 rounded-full border border-[var(--border)] px-3 text-[13px] text-[var(--text-primary)]">
          <FolderGlyph className="size-4 shrink-0 text-[var(--text-secondary)]" />
          <span className="min-w-0 max-w-[180px] truncate">{folder.name}</span>
        </div>
      ))}
      {attachments.map((a) => {
        if (a.uiType === 'pasted_text' && a.previewText) {
          return variant === 'message' ? (
            <PastedTextMessagePill key={a.id} attachment={a} />
          ) : (
            <PastedTextComposerChip key={a.id} attachment={a} onRemove={onRemove} />
          );
        }

        if (a.kind === 'file') return <FileAttachment key={a.id} attachment={a} onRemove={onRemove} onOpen={onOpen} variant={variant} />;

        const preview = a.kind === 'image' ? previews[a.id] || undefined : undefined;

        if (a.kind === 'image' && variant === 'composer') {
          return (
            <ImageAttachmentThumb
              key={a.id}
              attachment={a}
              preview={preview}
              onRemove={onRemove}
              onPreviewError={() => setPreviews((prev) => ({ ...prev, [a.id]: null }))}
            />
          );
        }

        return (
          <div
            key={a.id}
            className={`max-w-full inline-flex items-center gap-2 rounded-lg px-2 py-1 ${chipBg} ${chipBorder}`}
            title={a.path}
          >
            {a.kind === 'image' ? (
              <div className="w-8 h-8 rounded-md overflow-hidden border border-[var(--border)] bg-white flex-shrink-0">
                {preview ? (
                  <img
                    src={preview}
                    className="w-full h-full object-cover"
                    alt=""
                    onError={() => {
                      setPreviews((prev) => ({ ...prev, [a.id]: null }));
                    }}
                  />
                ) : (
                  <div className="w-full h-full bg-[var(--bg-secondary)]" />
                )}
              </div>
            ) : (
              <div className="w-8 h-8 rounded-md border border-[var(--border)] bg-white flex-shrink-0 flex items-center justify-center">
                <FileTypeIcon
                  name={a.name}
                  className="h-5 w-5"
                  fallbackClassName="h-4.5 w-4.5 text-[var(--text-muted)]"
                />
              </div>
            )}

            <div className="min-w-0">
              <div className="text-xs text-[var(--text-primary)] truncate max-w-[180px]">
                {a.name}
              </div>
              <div className="text-[10px] text-[var(--text-muted)]">{formatBytes(a.size)}</div>
            </div>

            {onRemove && (
              <button
                onClick={() => onRemove(a.id)}
                className="ml-1 p-1 rounded hover:bg-[var(--border)] transition-colors"
                title="Remove"
                aria-label="Remove attachment"
              >
                <X className="w-3.5 h-3.5 text-[var(--text-muted)]" />
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}
