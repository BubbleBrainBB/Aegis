import { useEffect, useState } from 'react';
import type { DesignSummary } from '../../../shared/design-types';
import type { PublishingCanvas } from '../../../shared/publishing';
import { TemplateEditor } from '../design/TemplateEditor';
import { prepare, type Prepared } from './article';
import { Modal } from './controls';
import { useWindowControlsInset } from './Studio';
import './publishing.css';

export default function PublishingDesign({ design, close }: { design: DesignSummary; close: () => void }) {
  const inset = useWindowControlsInset(true);
  const [loaded, setLoaded] = useState<PublishingCanvas & { article: Prepared }>();
  const [error, setError] = useState('');
  const documentId = design.id, revision = design.revision;
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    (async () => {
      const { source, ...canvas } = await window.electron.design.readPublishing({ documentId, revision });
      await document.fonts.ready;
      signal.throwIfAborted();
      const article = await prepare({ ...source, files: null }, signal);
      if (!signal.aborted) setLoaded({ ...canvas, article });
    })().catch((e) => {
      if (!signal.aborted) setError(String(e));
    });
    return () => controller.abort();
  }, [documentId, revision]);

  if (error)
    return (
      <Modal label="Open canvas" small onBack={close}>
        <header>
          <strong>{design.title}</strong>
          <button className="pub-plain" onClick={close}>Close</button>
        </header>
        <div className="pub-loading" role="alert">{error}</div>
      </Modal>
    );
  // Leave the library visible until we can open the full editor in one paint.
  if (!loaded) return null;
  return (
    <TemplateEditor
      {...loaded}
      expected={{ documentId, revision }}
      origin="Design"
      windowControlsInset={inset}
      onBack={close}
      onSave={close}
    />
  );
}
