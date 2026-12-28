import { useState } from 'react';
import { Download, X } from './icons';
import {
  Dialog,
  DialogContent,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
} from './ui/dialog';
import { useBrowserNativeOverlayRegistration } from './browser/browser-native-overlay';

export function ImageLightbox({ selectedPreview, selectedName, onClose, handleDownload }: {
  selectedPreview?: string | null;
  selectedName: string;
  onClose: () => void;
  handleDownload: () => Promise<void>;
}) {
  const [zoomed, setZoomed] = useState(false);
  const lightboxOpen = Boolean(selectedPreview);
  useBrowserNativeOverlayRegistration(lightboxOpen);
  return (
      <Dialog
        open={lightboxOpen}
        onOpenChange={(open) => {
          if (!open) { setZoomed(false); onClose(); }
        }}
      >
        <DialogPortal>
          <DialogOverlay className="fixed inset-0 z-[100] bg-black/70 backdrop-blur-sm" />
          <DialogContent
            className="fixed inset-0 z-[101] grid cursor-zoom-out overflow-auto p-8 outline-none"
            onClick={(event) => {
              if (event.target === event.currentTarget) {
                onClose();
              }
            }}
          >
            <DialogTitle className="sr-only">{selectedName}</DialogTitle>
            {selectedPreview ? (
              <img
                src={selectedPreview}
                alt={selectedName}
                onClick={() => setZoomed(value => !value)}
                className={zoomed ? 'm-auto max-w-none cursor-zoom-out' : 'm-auto max-h-[calc(100vh-64px)] max-w-[calc(100vw-64px)] cursor-zoom-in rounded-lg object-contain shadow-2xl'}
              />
            ) : null}
            <div className="fixed right-5 top-5 flex items-center gap-2">
              <button
                type="button"
                className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-black/45 text-white transition-colors hover:bg-black/65"
                aria-label="Download image"
                title="Download"
                onClick={() => void handleDownload()}
              >
                <Download className="h-5 w-5" />
              </button>
              <button
                type="button"
                className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-black/45 text-white transition-colors hover:bg-black/65"
                aria-label="Close image preview"
                title="Close"
                onClick={() => onClose()}
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="pointer-events-none fixed bottom-4 left-1/2 max-w-[70vw] -translate-x-1/2 truncate rounded-full bg-black/45 px-3 py-1.5 text-[12px] text-white/90">
              {selectedName}
            </div>
          </DialogContent>
        </DialogPortal>
      </Dialog>
  );
}
