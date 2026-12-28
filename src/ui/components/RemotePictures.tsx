import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { pictureKey, picturePath, uniquePictures, type PictureAction, type PictureResult, type TaskPicture } from '../../shared/remote/pictures';
import { isRemoteSessionId } from '../../shared/session-links';
import { ImageStudioSessionContext } from '../lib/image-studio';
import { useAppStore } from '../store/useAppStore';
import { ImageLightbox } from './ImageLightbox';

type Device = Pick<TaskPicture, 'sessionId' | 'device'>;
export const ReportPictures = createContext<TaskPicture[] | null>(null);

export function useRemoteDevice(): Device | null {
  const sessionId = useContext(ImageStudioSessionContext);
  const device = useAppStore(state => sessionId ? state.sessions[sessionId]?.device?.name : undefined);
  return sessionId && (device || isRemoteSessionId(sessionId)) ? { sessionId, device: device || 'Remote Mac' } : null;
}

/** null = local. An empty list means there is no unambiguous source, never try this Mac. */
export function usePictureRoute(value?: string): TaskPicture[] | null {
  const source = useRemoteDevice();
  const report = useContext(ReportPictures);
  if (!source && !report) return null;
  const path = picturePath(value);
  if (!path) return [];
  const known = report?.filter(p => p.path === path) ?? [];
  if (known.length) return uniquePictures(known);
  // An unrecognised or forwarded path must not open a picker on the wrong host.
  return [];
}

const problems: Record<string, string> = {
  OFFLINE: 'Device offline', DISCONNECTED: 'Device offline', TIMEOUT: 'Connection timed out',
  UNPAIRED: 'Device unpaired', UNAUTHORIZED: 'Access revoked', SCOPE_DENIED: 'Image not shared by this task',
  INVALID_REQUEST: 'Update Aegis on the source Mac', UNSUPPORTED: 'Update Aegis on the source Mac',
  FILE_UNAVAILABLE: 'File missing or unavailable', ATTACHMENT_TOO_LARGE: 'Image exceeds 10 MB',
  IMPORT_CANCELLED: 'Import cancelled', IMPORT_BUSY: 'Finish the other import first',
  INVALID_IMAGE: 'Invalid or unsupported image', AMBIGUOUS_IMAGE: 'Open the original task to select this image',
  SAVE_FAILED: 'Could not save this image',
};

const fetchPicture = async (picture: TaskPicture, action: PictureAction): Promise<PictureResult> => {
  try {
    return await window.electron.remoteHosts('picture', { picture, action }) ?? { error: 'UNSUPPORTED' };
  } catch { return { error: 'DISCONNECTED' }; }
};

export function RemotePicture({ picture, children }: { picture: TaskPicture; children?: ReactNode }) {
  const [preview, setPreview] = useState<string>();
  const [full, setFull] = useState<string>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<PictureAction>();
  const [cached, setCached] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  const generation = useRef(0);
  const online = useAppStore(state => state.sessions[picture.sessionId]?.device?.online);
  const name = picture.name || 'Image';
  const key = pictureKey(picture);

  const load = async (action: PictureAction) => {
    const token = ++generation.current;
    setBusy(action);
    const result = await fetchPicture(picture, action);
    if (token !== generation.current) return;
    setBusy(undefined);
    setError(result.error || '');
    if (result.error === 'UNPAIRED' || result.error === 'SCOPE_DENIED' || result.error === 'UNAUTHORIZED') {
      setPreview(undefined);
      setFull(undefined);
    }
    if (result.url) {
      setCached(Boolean(result.cached));
      setPreview(result.url);
      if (action !== 'preview') setFull(result.url);
    }
    if (action === 'save') {
      if (result.saved) toast.success('Saved to Downloads: ' + result.saved.split('/').pop());
      else toast.error(problems[result.error ?? ''] || 'Could not save original');
    }
  };

  useEffect(() => {
    setPreview(undefined);
    setFull(undefined);
    setBusy(undefined);
    setError('');
    const button = ref.current;
    if (!button) return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        observer.disconnect();
        void load('preview');
      }
    }, { rootMargin: '240px' });
    observer.observe(button);
    return () => { observer.disconnect(); generation.current++; };
  }, [key, online]);

  const needsImport = error === 'NEEDS_APPROVAL' || error === 'IMPORT_CANCELLED';
  const status = busy === 'import' ? 'Select the file on ' + picture.device
    : busy ? 'Loading…' : needsImport
      ? (error === 'IMPORT_CANCELLED' ? 'Import cancelled · ' : '') + 'Request import on ' + picture.device
    : error ? (problems[error] || 'Image unavailable') + ' · Retry'
    : cached && !online ? 'Cached · ' + picture.device : picture.device;
  return <>
    <button type="button" ref={ref} data-remote-picture={picture.sessionId}
      aria-label={name + ' · ' + status} title={[picture.path || name, status].join('\n')}
      disabled={Boolean(busy)}
      onClick={event => {
        event.preventDefault();
        event.stopPropagation();
        void load(needsImport ? 'import' : 'open');
      }}
      className={children ? 'md-file-link' : 'my-1 inline-flex w-52 max-w-full flex-col overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--bg-secondary)] text-left hover:bg-[var(--bg-tertiary)]'}>
      {!children && preview && <img src={preview} alt={name} className="h-32 w-full object-contain" />}
      <span className={children ? 'inline-flex min-w-0 flex-wrap items-center gap-x-1 text-left whitespace-normal [overflow-wrap:anywhere]' : 'flex w-full flex-col gap-0.5 px-3 py-2'}>
        <span className={children ? 'min-w-0 text-[13px] font-medium' : 'truncate text-[13px] font-medium'}>{children || name}</span>
        {(!children || error || busy) && <span className={error ? 'text-xs text-[var(--accent)]' : 'truncate text-xs text-[var(--text-muted)]'}>{status}</span>}
      </span>
    </button>
    {full && <ImageLightbox selectedName={name + ' · ' + picture.device} selectedPreview={full}
      onClose={() => setFull(undefined)} handleDownload={() => load('save')} />}
  </>;
}

export function RemotePictures({ items }: { items: TaskPicture[] }) {
  if (!items.length) return null;
  return <span className="my-1 flex flex-wrap gap-2" data-remote-gallery>
    {uniquePictures(items).map(picture => <RemotePicture key={pictureKey(picture)} picture={picture} />)}
  </span>;
}

/** Kept separate from the model's answer, including when it omitted every image link. */
export function EarlierReportPictures({ source }: { source: Device & { before: number } }) {
  const [items, setItems] = useState<TaskPicture[]>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  if (items?.length) return <RemotePictures items={items} />;
  return <button type="button" disabled={busy} className="md-file-link my-1 text-xs text-[var(--text-muted)]"
    onClick={async () => {
      setBusy(true);
      try {
        const found = await window.electron.remoteHosts('picture-catalog', source);
        setItems(found);
        setNotice(found?.length ? '' : 'No shared images found · ');
      } catch (error) {
        setNotice(String(error).includes('CLOCK_SKEW') ? 'Check both device clocks · '
          : String(error).includes('INVALID_REQUEST') ? 'Update the source Mac · ' : 'Device or task unavailable · ');
      } finally { setBusy(false); }
    }}>{notice}{busy ? 'Loading…' : 'View task images'} · {source.device}</button>;
}
