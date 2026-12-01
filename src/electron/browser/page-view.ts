import { nativeTheme, WebContentsView, type ContextMenuParams, type WebContents } from 'electron';
import { BROWSER_SESSION_PARTITION } from '../../shared/browser-types';
import type { ViewFacts } from './browser-page';
import { browserShortcutFor, type BrowserShortcut } from './shortcuts';

const ERR_ABORTED = -3;

function isAborted(error: unknown): boolean {
  return error instanceof Error && /ERR_ABORTED|\(-3\)/.test(error.message);
}

export type LoadOutcome = 'loaded' | 'aborted' | 'failed' | 'retired' | 'superseded';

export interface PageViewEvents {
  /** The view changed what it shows (navigation, title, favicon, loading). */
  facts(facts: ViewFacts): void;
  /** A new main-frame navigation began. */
  started(): void;
  /** A main-frame load failed with a Chromium net error. */
  failed(code: number, url: string): void;
  /** The page asked to open a window. */
  openWindow(url: string): void;
  contextMenu(params: ContextMenuParams): void;
  /** The renderer process died. */
  crashed(): void;
  /** A browser shortcut pressed while the page had focus (already kept from the page). */
  shortcut(action: BrowserShortcut): void;
  /** Find-in-page progress. */
  found(result: { activeMatchOrdinal: number; matches: number }): void;
}

let themed: Partial<Record<'light' | 'dark', string>> = {};

/** The app theme's page backgrounds, as last reported by the renderer. */
export function setPageBackgrounds(backgrounds: Partial<Record<'light' | 'dark', string>>): void {
  themed = { ...backgrounds };
}

/** Matches the app's primary background so unpainted areas don't flash white. */
export function pageBackground(): string {
  const variant = nativeTheme.shouldUseDarkColors ? 'dark' : 'light';
  return themed[variant] ?? (variant === 'dark' ? '#0e0e0e' : '#ffffff');
}

/**
 * One native page. Once retired it ignores its own late events, so a view
 * being torn down can never write into the state of the view that replaced it.
 */
export class PageView {
  readonly view: WebContentsView;
  private retired = false;
  private navigationVersion = 0;
  private pendingUrl: string | null = null;
  private expectedStart: string | null = null;

  constructor(private readonly events: PageViewEvents) {
    this.view = new WebContentsView({
      webPreferences: {
        partition: BROWSER_SESSION_PARTITION,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        backgroundThrottling: false,
      },
    });
    this.view.setBackgroundColor(pageBackground());
    this.wire(this.view.webContents);
  }

  get contents(): WebContents {
    return this.view.webContents;
  }

  get alive(): boolean {
    // Native teardown can clear webContents before a pending load settles.
    return !this.retired && this.view.webContents?.isDestroyed() === false;
  }

  facts(favicons?: string[]): ViewFacts {
    const contents = this.view.webContents;
    return {
      url: contents.getURL(),
      title: contents.getTitle(),
      loading: contents.isLoading(),
      canBack: contents.navigationHistory.canGoBack(),
      canForward: contents.navigationHistory.canGoForward(),
      favicons,
      zoom: contents.getZoomFactor(),
    };
  }

  async load(url: string, history?: Electron.RestoreOptions): Promise<LoadOutcome> {
    if (!this.alive) return 'retired';
    const version = ++this.navigationVersion;
    this.pendingUrl = url;
    this.expectedStart = url;
    let outcome: LoadOutcome = 'loaded';
    try {
      if (history) {
        try {
          await this.contents.navigationHistory.restore(history);
        } catch (error) {
          // Chromium can install the entire stack before the selected entry fails
          // to load. Only fall back when restore could not install any entries.
          if (!this.alive || version !== this.navigationVersion || isAborted(error)
            || this.contents.navigationHistory.length() > 0) throw error;
          this.expectedStart = url;
          await this.contents.loadURL(url);
        }
      } else {
        await this.contents.loadURL(url);
      }
    } catch (error) {
      outcome = isAborted(error) ? 'aborted' : 'failed';
    }
    if (!this.alive) return 'retired';
    if (version !== this.navigationVersion) return 'superseded';
    this.pendingUrl = null;
    this.expectedStart = null;
    return outcome;
  }

  /** A native Stop, Reload or history traversal takes ownership from load(). */
  supersedeLoad(): void {
    this.navigationVersion++;
    this.pendingUrl = null;
    this.expectedStart = null;
  }

  isAtOrLoading(url: string): boolean {
    return (this.pendingUrl ?? this.contents.getURL()) === url;
  }

  setBackground(color: string): void {
    if (this.alive) this.view.setBackgroundColor(color);
  }

  /** Stops the page and closes its renderer. Callers detach the view first. */
  retire(): void {
    if (this.retired) return;
    this.retired = true;
    const contents = this.view.webContents;
    if (!contents || contents.isDestroyed()) return;
    try {
      if (contents.isLoading()) contents.stop();
      contents.close({ waitForBeforeUnload: false });
    } catch (error) {
      console.warn('[browser] closing a page failed:', error);
    }
  }

  private wire(contents: WebContents): void {
    const live = <A extends unknown[]>(handler: (...args: A) => void) => (...args: A) => {
      if (!this.retired) handler(...args);
    };
    const report = live(() => this.events.facts(this.facts()));
    contents.setWindowOpenHandler(({ url }) => {
      if (!this.retired) this.events.openWindow(url);
      return { action: 'deny' };
    });
    contents.on('page-title-updated', (event) => {
      event.preventDefault();
      report();
    });
    contents.on('page-favicon-updated', live((_event, favicons: string[]) => this.events.facts(this.facts(favicons))));
    contents.on('did-start-loading', live(() => this.events.started()));
    contents.on('did-start-navigation', live((event) => {
      if (!event.isMainFrame || event.isSameDocument) return;
      // A link, the agent or native history controls can also take over an in-flight load.
      if (this.expectedStart !== event.url) this.supersedeLoad();
      this.expectedStart = null;
      this.pendingUrl = event.url;
    }));
    contents.on('did-redirect-navigation', live((event) => {
      if (event.isMainFrame) this.pendingUrl = event.url;
    }));
    contents.on('did-stop-loading', live(() => {
      if (!contents.isLoadingMainFrame()) this.pendingUrl = null;
      report();
    }));
    contents.on('did-navigate', report);
    contents.on('did-navigate-in-page', report);
    contents.on(
      'did-fail-load',
      live((_event, code: number, _description: string, url: string, mainFrame: boolean) => {
        if (mainFrame && code !== ERR_ABORTED && (!this.pendingUrl || this.pendingUrl === url)) this.events.failed(code, url);
      })
    );
    contents.on('context-menu', live((_event, params: ContextMenuParams) => this.events.contextMenu(params)));
    contents.on(
      'before-input-event',
      live((event: Electron.Event, input: Electron.Input) => {
        const action = browserShortcutFor(input, process.platform === 'darwin');
        if (!action) return;
        // Keeps the key from the page and from the app menu's own Reload/Zoom.
        event.preventDefault();
        this.events.shortcut(action);
      })
    );
    contents.on(
      'found-in-page',
      live((_event, result: Electron.Result) => this.events.found({ activeMatchOrdinal: result.activeMatchOrdinal, matches: result.matches }))
    );
    // ⌘/Ctrl + wheel and pinch ask for zoom; Electron leaves applying it to us.
    contents.on('zoom-changed', live((_event, direction: 'in' | 'out') => this.events.shortcut(direction === 'in' ? 'zoom-in' : 'zoom-out')));
    contents.on('render-process-gone', live(() => this.events.crashed()));
  }
}
