import { lazy, Suspense, useState } from 'react';
import { toast } from 'sonner';
import { platformName, platforms, selected, type Platform } from '../../../shared/publishing';
import { useAppStore } from '../../store/useAppStore';
import { usePageStore } from '../../store/usePageStore';
import { ChevronDown, ChevronRight, Download, MoreHorizontal, Settings, FileText, Palette } from '../icons';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../ui/dropdown-menu';
import { usePublishing } from './preferences';
import { Aspect, PlatformLabel, ThemeSelect } from './controls';
import type { Article } from './article';
import './publishing.css';

const Studio = lazy(() => import('./Studio'));
function showSettings() {
  const app = useAppStore.getState();
  app.setActiveSettingsTab('publishing');
  app.setShowSettings(true);
}
function showPages() {
  const app = useAppStore.getState();
  app.setShowSettings(false);
  app.setActiveWorkspace('pages');
}

function PlatformRow({ platform: k, manage }: { platform: Platform; manage: () => void }) {
  const { prefs, update } = usePublishing();
  const [expanded, setExpanded] = useState(true);
  const enabled = prefs.enabled[k];
  const theme = selected(prefs, k);
  function set<F extends 'enabled' | 'selected'>(field: F, value: (typeof prefs)[F][Platform]) {
    try {
      update({ ...prefs, [field]: { ...prefs[field], [k]: value } });
    } catch (e) {
      toast.error(String(e));
    }
  }
  return (
    <section className="pub-row">
      <div className="pub-line">
        <button className="pub-expand" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          <PlatformLabel platform={k} />
          {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        </button>
        {!expanded && (
          <span className="pub-muted">
            {theme.name}
            {k === 'rednote' ? ' · ' + prefs.ratio : ''}
          </span>
        )}
        <button
          role="switch"
          aria-label={platformName[k]}
          aria-checked={enabled}
          className="pub-switch"
          onClick={() => set('enabled', !enabled)}
        />
        <button className="pub-icon" aria-label={'Manage ' + platformName[k] + ' templates'} onClick={manage}>
          <MoreHorizontal size={16} />
        </button>
      </div>
      {expanded && (
        <div className="pub-fields">
          <span>Default template</span>
          <ThemeSelect platform={k} value={theme.id} onChange={(id) => set('selected', id)} />
          <button className="pub-button" onClick={manage}>
            Manage templates
          </button>
          {k === 'rednote' && (
            <>
              <span>Image ratio</span>
              <Aspect onError={(msg) => toast.error(msg)} />
            </>
          )}
        </div>
      )}
    </section>
  );
}

export function PublishingSettings() {
  const [manager, setManager] = useState<Platform | null>(null);
  return (
    <div className="pub-ui pub-settings">
      <div className="pub-line">
        <strong>Platforms</strong>
        <button className="pub-plain" onClick={showPages}>
          <FileText size={14} />
          Open in Pages
        </button>
      </div>
      <div className="pub-table">
        {platforms.map((k) => (
          <PlatformRow key={k} platform={k} manage={() => setManager(k)} />
        ))}
      </div>
      <p className="pub-muted">Enabled platforms appear in the Export menu in Pages.</p>
      {manager && (
        <Suspense fallback={<p>Opening template…</p>}>
          <Studio
            platform={manager}
            manage
            activePageId={usePageStore.getState().activePageId}
            onBack={() => setManager(null)}
            onSettings={showSettings}
          />
        </Suspense>
      )}
    </div>
  );
}

export function PublishingExport({
  article,
  onMarkdown,
  buttonClass,
}: {
  article: Article;
  onMarkdown: () => void;
  buttonClass: string;
}) {
  const { prefs } = usePublishing();
  const [view, setView] = useState<{ platform: Platform; manage: boolean; source: Article } | null>(null);
  const active = platforms.filter((k) => prefs.enabled[k]);
  const open = (platform: Platform, manage = false) => setView({ platform, manage, source: article });
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button className={buttonClass} data-page-export aria-label="Export">
            <Download size={15} />
            Export
            <ChevronDown size={12} />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" sideOffset={8} className="pub-export">
          <DropdownMenuItem data-page-download onSelect={onMarkdown}>
            <Download size={15} />
            Download Markdown<small>.md</small>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          {active.length > 0 && <div className="pub-muted">Publishing</div>}
          {active.map((k) => (
            <DropdownMenuItem key={k} onSelect={() => open(k)}>
              <PlatformLabel platform={k} />
              <small>{selected(prefs, k).name}</small>
            </DropdownMenuItem>
          ))}
          {active.length > 0 && <DropdownMenuSeparator />}
          <DropdownMenuItem onSelect={() => open(active[0] ?? 'wechat', true)}>
            <Palette size={16} />
            Manage templates
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={showSettings}>
            <Settings size={16} />
            Publishing settings
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {view && (
        <Suspense fallback={<span>Opening…</span>}>
          <Studio
            platform={view.platform}
            article={view.source}
            manage={view.manage}
            onBack={() => setView(null)}
            onSettings={() => {
              setView(null);
              showSettings();
            }}
          />
        </Suspense>
      )}
    </>
  );
}
