import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import type { Attachment } from '../types';
import { ImageLightbox } from './ImageLightbox';
import { RemotePictures, useRemoteDevice } from './RemotePictures';

export function AttachmentPreviewGrid({ attachments, align = 'end' }: { attachments: Attachment[]; align?: 'start' | 'end' }) {
  const source = useRemoteDevice();
  if (source) return <RemotePictures items={attachments.filter(a => a.kind === 'image').map(a =>
    ({ ...source, name: a.name, path: a.path, attachmentId: a.id }))} />;
  return <LocalPreviewGrid attachments={attachments} align={align} />;
}

function LocalPreviewGrid({ attachments, align }: { attachments: Attachment[]; align: 'start' | 'end' }) {
  const imageAttachments = useMemo(
    () => attachments.filter((a) => a.kind === 'image'),
    [attachments]
  );

  const [previews, setPreviews] = useState<Record<string, string | null>>({});
  const [selectedAttachmentId, setSelectedAttachmentId] = useState<string | null>(null);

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

  const selectedAttachment = imageAttachments.find((a) => a.id === selectedAttachmentId) ?? null;
  const selectedPreview = selectedAttachment ? previews[selectedAttachment.id] : null;
  const selectedName = selectedAttachment?.name || selectedAttachment?.path.split('/').pop() || 'Image attachment';


  if (imageAttachments.length === 0) {
    return null;
  }

  const handleDownload = async () => {
    if (!selectedAttachment || !selectedPreview) return;

    const downloadAttachment = window.electron.downloadAttachment;
    if (typeof downloadAttachment !== 'function') {
      const link = document.createElement('a');
      link.href = selectedPreview;
      link.download = selectedName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      toast.success('Image downloaded.');
      return;
    }

    try {
      const result = await downloadAttachment(selectedAttachment.path, selectedName);
      if (result.error) {
        toast.error(result.error);
      } else if (result.filePath) {
        toast.success(`Saved to Downloads: ${result.filePath.split('/').pop()}`);
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to save image.');
    }
  };

  return (
    <>
      <div className={`flex flex-wrap gap-2 ${align === 'start' ? 'justify-start' : 'justify-end'}`}>
        {imageAttachments.map((a) => {
          const preview = previews[a.id] || undefined;
          return preview ? (
            <button
              key={a.id}
              type="button"
              className="h-40 w-40 cursor-pointer overflow-hidden rounded-xl bg-white outline-none"
              title={`Open ${a.name || a.path}`}
              aria-label={`Open image attachment ${a.name || a.path.split('/').pop() || ''}`}
              onClick={() => setSelectedAttachmentId(a.id)}
            >
              <img
                src={preview}
                className="h-full w-full object-cover"
                alt={a.name || 'Image attachment'}
                onError={() => {
                  setPreviews((prev) => ({ ...prev, [a.id]: null }));
                }}
              />
            </button>
          ) : (
            <div
              key={a.id}
              className="h-40 w-40 overflow-hidden rounded-xl bg-white"
              title={a.path}
            >
              <div className="w-full h-full bg-[var(--bg-tertiary)]" />
            </div>
          );
        })}
      </div>

      <ImageLightbox key={selectedAttachmentId ?? ''} selectedName={selectedName} selectedPreview={selectedPreview}
        onClose={() => setSelectedAttachmentId(null)} handleDownload={handleDownload} />
    </>
  );
}
