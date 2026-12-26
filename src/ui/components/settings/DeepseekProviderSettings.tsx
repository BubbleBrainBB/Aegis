import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { invalidatePlanUsage } from '../../hooks/usePlanUsage';
import type { DeepseekKeyStatus } from '../../types';
import { AgentKeyField } from './AgentConfigPrimitives';

/**
 * API-key editor for the DeepSeek Harness agent, in its row on the Providers
 * page. The effective key may come from a locally saved key, the env var, or
 * the installed dsh CLI's credential file (read-only import); saving pins it
 * into the Aegis store.
 */
export function DeepseekKeyPanel({ onClose, onChanged }: { onClose: () => void; onChanged: () => void }) {
  const [status, setStatus] = useState<DeepseekKeyStatus | null>(null);
  const [busy, setBusy] = useState(false);
  // Counts removals: the field then reads whichever key still applies.
  const [removals, setRemovals] = useState(0);

  useEffect(() => {
    let cancelled = false;
    window.electron.getDeepseekKeyStatus().then((next) => {
      if (!cancelled) setStatus(next);
    }).catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const saveKey = async (key: string) => {
    setBusy(true);
    try {
      setStatus(await window.electron.setDeepseekApiKey(key));
      // The balance on the Usage page belongs to the key that was just replaced.
      invalidatePlanUsage('deepseek');
      toast.success('Saved DeepSeek API key.');
      onChanged();
      onClose();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to save the key.');
    } finally {
      setBusy(false);
    }
  };

  const clearKey = async () => {
    setBusy(true);
    try {
      setStatus(await window.electron.clearDeepseekApiKey());
      invalidatePlanUsage('deepseek');
      toast.success('Removed the Aegis-stored DeepSeek API key.');
      setRemovals((count) => count + 1);
      onChanged();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to remove the key.');
    } finally {
      setBusy(false);
    }
  };

  return <>
    <AgentKeyField
      key={removals}
      label="DeepSeek API key for DeepSeek Harness"
      showLabel
      loadKey={() => window.electron.getDeepseekApiKey()}
      canPin={status !== null && status.hasApiKey && status.keySource !== 'aegis'}
      busy={busy}
      onSave={(key) => void saveKey(key)}
      onCancel={onClose}
    />
    {status?.keySource === 'aegis' && <button type="button" className="agent-btn is-danger is-flush" onClick={() => void clearKey()} disabled={busy}>Remove saved key</button>}
  </>;
}
