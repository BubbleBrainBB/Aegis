import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Check, ChevronDown, MoreHorizontal, Plus } from '../icons';
import * as Menu from '../ui/dropdown-menu';
import { OpenCodeLogo } from '../OpenCodeLogo';
import type { BubbleProvidersConfig } from '../../types';
import { BUBBLE_PROVIDER_LOGOS, MONOCHROME_BUBBLE_PROVIDER_LOGOS } from './bubble-provider-logos';
import { AgentKeyField } from './AgentConfigPrimitives';
import { SettingsToggle } from './SettingsPrimitives';

export function BubbleProviderLogo({ providerId, name }: { providerId: string; name: string }) {
  // OpenCode's mark is theme-dependent, so it comes from the shared component
  // rather than the static map.
  if (providerId === 'opencode-zen') return <OpenCodeLogo />;
  const logo = BUBBLE_PROVIDER_LOGOS[providerId];
  if (logo) {
    return <img src={logo} alt="" className={`h-4 w-4 flex-shrink-0 ${MONOCHROME_BUBBLE_PROVIDER_LOGOS.includes(logo) ? 'provider-monochrome-logo' : ''}`} aria-hidden="true" />;
  }
  return (
    <span
      aria-hidden="true"
      className="flex h-4 w-4 flex-shrink-0 items-center justify-center rounded border border-[var(--border)] bg-[var(--bg-primary)] text-[9px] font-semibold uppercase text-[var(--text-muted)]"
    >
      {name.charAt(0)}
    </span>
  );
}

const COLLAPSED_COUNT = 6;

/**
 * API-key management for the bundled Bubble agent, in its row on the Providers
 * page. Writes the same ~/.bubble/config.json the Bubble CLI uses, so users
 * never need the CLI to get Bubble running inside Aegis.
 */
export function BubbleProviderSettings({ revealTarget, onChanged }: { revealTarget?: string; onChanged?: () => void }) {
  const [config, setConfig] = useState<BubbleProvidersConfig | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [showOff, setShowOff] = useState(false);
  // An unconfigured provider picked from "Add provider", shown at the top with its key editor open.
  const [addingId, setAddingId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    window.electron
      .getBubbleProvidersConfig()
      .then((next) => {
        if (!cancelled) {
          setConfig(next);
          setLoadError(false);
        }
      })
      .catch(() => {
        if (!cancelled) setLoadError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [loadAttempt]);

  const change = useCallback(async (providerId: string, run: () => Promise<BubbleProvidersConfig>, failed: string) => {
    setBusyId(providerId);
    try {
      setConfig(await run());
      // Composer hooks re-fetch Bubble catalogs on this event, so the model
      // picker updates without a restart.
      window.dispatchEvent(new Event('bubble-model-config-updated'));
      onChanged?.();
      return true;
    } catch (error) {
      toast.error(error instanceof Error ? error.message : failed);
      return false;
    } finally {
      setBusyId(null);
    }
  }, [onChanged]);

  const saveKey = async (providerId: string, key: string) => {
    if (!(await change(providerId, () => window.electron.setBubbleProviderKey(providerId, key), 'Failed to save the key.'))) return;
    setExpandedId(null);
    setAddingId(null);
    toast.success(`Saved ${providerId} key for Bubble.`);
  };
  const removeProvider = async (providerId: string) => {
    if (!(await change(providerId, () => window.electron.removeBubbleProvider(providerId), 'Failed to remove the provider.'))) return;
    setExpandedId(null);
    toast.success(`Removed ${providerId} from Bubble.`);
  };
  const makeDefault = async (providerId: string) => {
    if (!(await change(providerId, () => window.electron.setBubbleDefaultProvider(providerId), 'Failed to set the default provider.'))) return;
    toast.success(`${providerId} is now Bubble's default provider.`);
  };
  const setEnabled = (providerId: string, enabled: boolean) =>
    change(providerId, () => window.electron.setBubbleProviderEnabled(providerId, enabled), 'Failed to toggle the provider.');

  const providers = config?.providers || [];
  // Default first, then enabled providers missing a key (they need action),
  // then the rest in catalog order.
  const rank = (provider: (typeof providers)[number]) => (provider.isDefault ? 0 : !provider.hasApiKey ? 1 : 2);
  const configuredProviders = providers.filter((provider) => provider.configured);
  const onProviders = configuredProviders.filter((provider) => provider.enabled).sort((a, b) => rank(a) - rank(b));
  const offProviders = configuredProviders.filter((provider) => !provider.enabled);
  const availableProviders = providers.filter((provider) => !provider.configured);
  const defaultCandidates = onProviders.filter((provider) => provider.hasApiKey);
  const defaultProvider = providers.find((provider) => provider.isDefault);
  const addingProvider = addingId ? availableProviders.find((provider) => provider.id === addingId) : undefined;
  const visibleOn = showAll ? onProviders : onProviders.slice(0, COLLAPSED_COUNT);
  const hiddenCount = onProviders.length - visibleOn.length;

  useEffect(() => {
    if (!revealTarget?.startsWith('Bubble:') || !config) return;
    const target = providers.find((provider) => `Bubble:${provider.name}` === revealTarget);
    if (!target) return;
    if (!target.configured) {
      setAddingId(target.id);
      setExpandedId(target.id);
    } else if (!target.enabled) {
      setShowOff(true);
    } else {
      setShowAll(true);
    }
    // Only react to a new search target, not to config refreshes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revealTarget, Boolean(config)]);

  if (loadError) {
    return <div className="agent-message" role="alert">Could not load providers. <button type="button" className="agent-btn is-outline" onClick={() => { setLoadError(false); setLoadAttempt((value) => value + 1); }}>Retry</button></div>;
  }
  if (!config) return <div className="agent-message" role="status">Loading…</div>;

  const renderRow = (provider: (typeof providers)[number]) => {
    const expanded = expandedId === provider.id;
    const toggleExpanded = () => {
      setExpandedId(expanded ? null : provider.id);
      if (expanded) setAddingId(null);
    };
    return <div key={provider.id} className="agent-model" data-settings-id={`Bubble:${provider.name}`}>
      <div className="agent-model-line">
        <button type="button" className="agent-model-name" aria-label={`Bubble: ${provider.name}`} aria-expanded={expanded} disabled={busyId !== null} onClick={toggleExpanded}>
          <BubbleProviderLogo providerId={provider.id} name={provider.name} />
          <span>{provider.name}</span>
          {provider.configured && !provider.hasApiKey && <em>No API key</em>}
        </button>
        {provider.configured && <>
          <SettingsToggle checked={provider.enabled} onChange={(value) => void setEnabled(provider.id, value)} disabled={busyId !== null} ariaLabel={`Enable ${provider.name} for Bubble`} />
          <Menu.Root><Menu.Trigger asChild>
            <button type="button" className="agent-more" aria-label={`More actions for Bubble: ${provider.name}`} disabled={busyId !== null}><MoreHorizontal className="h-4 w-4" /></button>
          </Menu.Trigger><Menu.Portal><Menu.Content align="end" sideOffset={6}>
            <Menu.Item onSelect={toggleExpanded}>{expanded ? 'Close editor' : 'Edit configuration'}</Menu.Item>
            {provider.hasApiKey && provider.enabled && !provider.isDefault && <Menu.Item onSelect={() => void makeDefault(provider.id)}>Make default</Menu.Item>}
            <Menu.Item onSelect={() => void removeProvider(provider.id)} className="text-[var(--error)]">Remove provider</Menu.Item>
          </Menu.Content></Menu.Portal></Menu.Root>
        </>}
      </div>
      {expanded && <div className="agent-model-edit">
        <AgentKeyField
          label={`${provider.name} API key for Bubble`}
          // Fetched on demand; the bulk config never carries keys.
          loadKey={provider.hasApiKey ? () => window.electron.getBubbleProviderKey(provider.id) : null}
          busy={busyId !== null}
          onSave={(key) => void saveKey(provider.id, key)}
          onCancel={toggleExpanded}
        />
      </div>}
    </div>;
  };

  if (configuredProviders.length === 0) return <div className="agent-models">{availableProviders.map(renderRow)}</div>;

  return <>
    <div className="agent-models-head">
      {defaultCandidates.length > 0 && <>
        <span>Default</span>
        <Menu.Root><Menu.Trigger asChild>
          <button type="button" className="agent-btn is-outline" aria-label="Default Bubble provider" disabled={busyId !== null}>
            {defaultProvider && <BubbleProviderLogo providerId={defaultProvider.id} name={defaultProvider.name} />}
            <span className="truncate">{defaultProvider?.name ?? 'None'}</span><ChevronDown className="h-3 w-3" />
          </button>
        </Menu.Trigger><Menu.Portal><Menu.Content align="start" sideOffset={6} className="max-h-[320px] overflow-y-auto">
          {defaultCandidates.map((provider) => <Menu.Item key={provider.id} onSelect={() => void makeDefault(provider.id)} className="gap-3 text-[13px]">
            <span className="flex min-w-0 flex-1 items-center gap-2"><BubbleProviderLogo providerId={provider.id} name={provider.name} />{provider.name}</span>
            <Check aria-hidden="true" className={`h-3.5 w-3.5 shrink-0 ${provider.isDefault ? '' : 'invisible'}`} />
          </Menu.Item>)}
        </Menu.Content></Menu.Portal></Menu.Root>
      </>}
      {availableProviders.length > 0 && <Menu.Root><Menu.Trigger asChild>
        <button type="button" className="agent-btn is-outline agent-add-provider" disabled={busyId !== null}><Plus className="h-3 w-3" />Add provider</button>
      </Menu.Trigger><Menu.Portal><Menu.Content align="end" sideOffset={6} className="max-h-[320px] overflow-y-auto">
        {availableProviders.map((provider) => <Menu.Item key={provider.id} onSelect={() => { setAddingId(provider.id); setExpandedId(provider.id); }} className="gap-2 text-[13px]">
          <BubbleProviderLogo providerId={provider.id} name={provider.name} />{provider.name}
        </Menu.Item>)}
      </Menu.Content></Menu.Portal></Menu.Root>}
    </div>
    <div className="agent-models">
      {addingProvider && renderRow(addingProvider)}
      {visibleOn.map(renderRow)}
      {showOff && offProviders.map(renderRow)}
      {onProviders.length > COLLAPSED_COUNT && <button type="button" className="agent-fold" onClick={() => setShowAll(!showAll)} aria-expanded={showAll}>
        {showAll ? 'Show less' : `Show ${hiddenCount} more`}
      </button>}
      {offProviders.length > 0 && <button type="button" className="agent-fold is-off" onClick={() => setShowOff(!showOff)} aria-expanded={showOff}>
        {showOff ? 'Hide turned off' : `${offProviders.length} turned off`}
        {!showOff && <span>{offProviders.map((provider) => provider.name).join(', ')}</span>}
      </button>}
    </div>
  </>;
}
