// In-app browser, one page per browser session (a chat's browser utility
// tab). The panel in the renderer reports where the page should appear; this
// manager keeps a native page view for it, shows at most one on the window,
// suspends inactive pages when the detached page budget is exceeded, and
// lends pages to browser_use (which may drive them with the panel closed).

import { Menu, clipboard, shell, type BrowserWindow, type ContextMenuParams, type WebContents } from 'electron';
import { BLANK_PAGE, resolveAddress, webSearchUrl } from '../shared/browser-address';
import type {
  BrowserCapturePageResult,
  BrowserFindInput,
  BrowserFindResult,
  BrowserNavigateInput,
  BrowserOpenInput,
  BrowserPage,
  BrowserReadoutLink,
  BrowserReadoutResult,
  BrowserSendSelectionEvent,
  BrowserSessionInput,
  BrowserSessionState,
  BrowserViewport,
  BrowserViewportInput,
  BrowserZoomInput,
} from '../shared/browser-types';
import { BROWSER_SESSION_PARTITION } from '../shared/browser-types';
import {
  absorb,
  blankSession,
  copySession,
  describeLoadFailure,
  GENERIC_LOAD_FAILURE,
  loadFailed,
  navigationStarted,
  newPage,
  retarget,
  suspend,
} from './browser/browser-page';
import { pageBackground, PageView } from './browser/page-view';
import { hasBrowserMediaOrDownload, installBrowserSessionPolicy } from './browser/session-policy';
import { nextZoom, type BrowserShortcut } from './browser/shortcuts';
import { ViewPlacement } from './browser/view-placement';
import { isLocalFileUrl } from './libs/html-preview';
import { normalizeExternalUrl } from './util';

export { BROWSER_SESSION_PARTITION };

const DETACHED_PAGE_BUDGET = 32;
const SELECTED_TAB_GRACE_MS = 30 * 60_000;
const NOT_LIVE = 'This page is not active right now.';
const READOUT_TEXT_LIMIT = 20_000;
const READOUT_SELECTION_LIMIT = 8_000;
const READOUT_LINK_LIMIT = 80;

export interface BrowserAgentTarget {
  /** The session page's id. */
  tabId: string;
  webContents: WebContents;
  /** Resolves once a page that was suspended has loaded its address again. */
  restore: Promise<void>;
  /** True only while the page is on screen in the panel. */
  visible: boolean;
}

/** One of a chat's browser tabs, as browser_use names it. */
export interface BrowserAgentTab {
  /** 'main' for the chat's base tab, else the tab's 'browser:…' id. */
  tab: string;
  browserSessionId: string;
  url: string;
  title: string;
}

type Listener<T> = (value: T) => void;

/** The chat's base tab uses the chat id; extra tabs append their 'browser:…' id. */
function isChatBrowserSession(sessionId: string, chatSessionId: string): boolean {
  return sessionId === chatSessionId || sessionId.startsWith(`${chatSessionId}:browser:`);
}

function chatForTab(sessionId: string): string {
  const suffix = sessionId.lastIndexOf(':browser:');
  return suffix < 0 ? sessionId : sessionId.slice(0, suffix);
}

/** Main-process addresses: file: must point at this machine. */
function resolveForLoad(input: string | undefined): string {
  const url = resolveAddress(input);
  if (url.startsWith('file:') && !isLocalFileUrl(url)) throw new Error('Browser preview requires a local file URL');
  return url;
}

function validViewport(viewport: BrowserViewport | null): BrowserViewport | null {
  if (!viewport || ![viewport.x, viewport.y, viewport.width, viewport.height].every(Number.isFinite)) return null;
  const rect = {
    x: Math.max(0, Math.floor(viewport.x)),
    y: Math.max(0, Math.floor(viewport.y)),
    width: Math.max(0, Math.floor(viewport.width)),
    height: Math.max(0, Math.floor(viewport.height)),
  };
  return rect.width && rect.height ? rect : null;
}

// Runs in the page: visible text without scripts and styles, the selection,
// and distinct http(s) links.
const READOUT_SCRIPT = `(() => {
  const copy = document.cloneNode(true);
  copy.querySelectorAll('script, style, noscript, template, iframe').forEach((node) => node.remove());
  const root = copy.body || copy.documentElement;
  const text = ((root && root.innerText) || '').replace(/[ \\t]+\\n/g, '\\n').replace(/\\n{3,}/g, '\\n\\n').trim();
  const links = new Map();
  for (const anchor of document.querySelectorAll('a[href]')) {
    if (links.size >= ${READOUT_LINK_LIMIT}) break;
    const href = anchor.href;
    if (!/^https?:/i.test(href) || links.has(href)) continue;
    links.set(href, (anchor.innerText || anchor.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 200));
  }
  return {
    url: location.href,
    title: document.title || '',
    text: text.slice(0, ${READOUT_TEXT_LIMIT}),
    selection: String((window.getSelection && window.getSelection()) || '').slice(0, ${READOUT_SELECTION_LIMIT}),
    links: [...links].map(([url, label]) => ({ url, text: label })),
  };
})()`;

export class BrowserManager {
  private window: BrowserWindow | null = null;
  private readonly placement = new ViewPlacement();
  private readonly sessions = new Map<string, BrowserSessionState>();
  private readonly views = new Map<string, PageView>();
  /** Which session each view's events report to; rekeyChat retargets it. */
  private readonly viewOwners = new WeakMap<PageView, { sessionId: string }>();
  /** The session whose page the panel shows, and where. */
  private foreground: string | null = null;
  private viewport: BrowserViewport | null = null;
  private budgetTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly selectedByChat = new Map<string, { sessionId: string; selectedAt: number }>();
  private lastSelected: string | null = null;
  private readonly lastActivity = new WeakMap<PageView, number>();
  private activitySequence = 0;
  private readonly savedHistory = new WeakMap<BrowserPage, Electron.RestoreOptions>();
  private readonly restores = new WeakMap<PageView, Promise<void>>();
  /** Design mode keeps its session's page alive. */
  private readonly pinned = new Set<string>();
  /** browser_use keeps its session's page alive until the turn ends. */
  private readonly agentHolds = new Set<string>();
  private readonly agentDepth = new Map<string, number>();
  private readonly stateListeners = new Set<Listener<BrowserSessionState>>();
  private readonly selectionListeners = new Set<Listener<BrowserSendSelectionEvent>>();
  private readonly shortcutListeners = new Set<(sessionId: string, action: BrowserShortcut) => void>();
  private readonly findListeners = new Set<Listener<BrowserFindResult>>();
  /** The browser session whose panel chrome (address bar, find bar) has focus. */
  private chromeFocus: string | null = null;
  private readonly hostReloadListeners = new Set<() => void>();
  private unhookHost: (() => void) | null = null;

  setWindow(window: BrowserWindow | null): void {
    this.unhookHost?.();
    this.unhookHost = null;
    this.window = window;
    this.placement.setWindow(window);
    if (!window) {
      this.notifyHostReset();
      this.pinned.clear();
      this.agentHolds.clear();
      this.agentDepth.clear();
      this.foreground = null;
      this.viewport = null;
      this.chromeFocus = null;
      this.lastSelected = null;
      this.selectedByChat.clear();
      if (this.budgetTimer) clearTimeout(this.budgetTimer);
      this.budgetTimer = null;
      for (const sessionId of [...this.views.keys()]) {
        this.session(sessionId).agentActive = false;
        this.suspendSession(sessionId);
      }
      this.placement.closeAgentHost();
      return;
    }
    // A host reload skips React cleanup. Detach the views until the new panel reports its bounds.
    const contents = window.webContents;
    const onNavigate = () => this.handleHostRendererReload();
    contents.on('did-navigate', onNavigate);
    this.unhookHost = () => {
      if (!contents.isDestroyed()) contents.removeListener('did-navigate', onNavigate);
    };
    if (this.foreground && this.viewport) this.bringForward(this.foreground, this.viewport);
  }

  /** Called before detaching the page on a host renderer reload (design mode cleans up here). */
  onHostRendererReload(listener: () => void): () => void {
    this.hostReloadListeners.add(listener);
    return () => this.hostReloadListeners.delete(listener);
  }

  private notifyHostReset(): void {
    for (const listener of this.hostReloadListeners) {
      try {
        listener();
      } catch (error) {
        console.error('[browser] host reload listener failed:', error);
      }
    }
  }

  private handleHostRendererReload(): void {
    this.notifyHostReset();
    this.pinned.clear();
    this.detachForeground();
    this.viewport = null;
    this.trimLivePages();
  }

  subscribe(listener: Listener<BrowserSessionState>): () => void {
    this.stateListeners.add(listener);
    return () => this.stateListeners.delete(listener);
  }

  /** Browser shortcuts pressed inside a page (the page had focus). */
  subscribeShortcut(listener: (sessionId: string, action: BrowserShortcut) => void): () => void {
    this.shortcutListeners.add(listener);
    return () => this.shortcutListeners.delete(listener);
  }

  subscribeFind(listener: Listener<BrowserFindResult>): () => void {
    this.findListeners.add(listener);
    return () => this.findListeners.delete(listener);
  }

  /** The panel reports focus in its own chrome, so menu Reload/Zoom act on the page. */
  setChromeFocus(sessionId: string | null): void {
    this.chromeFocus = sessionId;
  }

  /** The browser session the app menu's Reload/Zoom should act on, if any. */
  menuTarget(): string | null {
    const sessionId = this.chromeFocus;
    return sessionId && this.sessions.get(sessionId)?.page ? sessionId : null;
  }

  subscribeSendSelection(listener: Listener<BrowserSendSelectionEvent>): () => void {
    this.selectionListeners.add(listener);
    return () => this.selectionListeners.delete(listener);
  }

  dispose(): void {
    this.unhookHost?.();
    this.unhookHost = null;
    if (this.budgetTimer) clearTimeout(this.budgetTimer);
    this.budgetTimer = null;
    this.selectedByChat.clear();
    this.lastSelected = null;
    this.placement.hide();
    for (const sessionId of [...this.views.keys()]) this.dropView(sessionId);
    this.placement.closeAgentHost();
    this.stateListeners.clear();
    this.selectionListeners.clear();
    this.shortcutListeners.clear();
    this.findListeners.clear();
    this.chromeFocus = null;
    this.sessions.clear();
    this.agentHolds.clear();
    this.agentDepth.clear();
    this.pinned.clear();
    this.window = null;
    this.placement.setWindow(null);
    this.foreground = null;
    this.viewport = null;
  }

  // ===== Panel API =====

  open(input: BrowserOpenInput): BrowserSessionState {
    const session = this.session(input.sessionId);
    this.ensurePage(session, input.initialUrl);
    session.open = true;
    // Only a mounted BrowserPanel reporting live bounds via setPanelBounds()
    // may attach a native WebContentsView to the app window. Re-opening an
    // already-foreground session refreshes it; background opens stay off-screen.
    if (this.viewport && this.foreground === input.sessionId) {
      this.bringForward(input.sessionId, this.viewport);
    }
    return this.publish(input.sessionId);
  }

  close(input: BrowserSessionInput): BrowserSessionState {
    const chat = chatForTab(input.sessionId);
    if (this.selectedByChat.get(chat)?.sessionId === input.sessionId) this.selectedByChat.delete(chat);
    if (this.lastSelected === input.sessionId) this.lastSelected = null;
    if (this.foreground === input.sessionId) {
      this.foreground = null;
      this.viewport = null;
    }
    this.dropView(input.sessionId);
    const session = this.session(input.sessionId);
    session.open = false;
    session.page = null;
    return this.publish(input.sessionId);
  }

  /** A deleted chat takes its browser pages (the base tab and any extra ones) with it. */
  closeChat(chatSessionId: string): void {
    for (const sessionId of [...this.sessions.keys()]) {
      if (!isChatBrowserSession(sessionId, chatSessionId)) continue;
      this.pinned.delete(sessionId);
      this.close({ sessionId });
      this.sessions.delete(sessionId);
    }
  }

  /**
   * A draft chat became a real session with a new id: its browser pages (the
   * base tab and extra ones) move to that id, live views included, so the
   * panel finds them where it now looks and nothing reloads. A page already
   * opened under the new id gives way.
   */
  rekeyChat(fromChatId: string, toChatId: string): void {
    if (!fromChatId || !toChatId || fromChatId === toChatId) return;
    for (const oldId of [...this.sessions.keys()]) {
      if (!isChatBrowserSession(oldId, fromChatId)) continue;
      const newId = toChatId + oldId.slice(fromChatId.length);
      if (this.sessions.has(newId)) {
        this.close({ sessionId: newId });
        this.sessions.delete(newId);
      }
      const session = this.sessions.get(oldId)!;
      this.sessions.delete(oldId);
      session.sessionId = newId;
      this.sessions.set(newId, session);
      const view = this.views.get(oldId);
      if (view) {
        this.views.delete(oldId);
        this.views.set(newId, view);
        const owner = this.viewOwners.get(view);
        if (owner) owner.sessionId = newId;
      }
      const selected = this.selectedByChat.get(fromChatId);
      if (selected?.sessionId === oldId) {
        this.selectedByChat.delete(fromChatId);
        this.selectedByChat.set(toChatId, { ...selected, sessionId: newId });
      }
      if (this.lastSelected === oldId) this.lastSelected = newId;
      if (this.agentHolds.delete(oldId)) this.agentHolds.add(newId);
      const depth = this.agentDepth.get(oldId);
      this.agentDepth.delete(oldId);
      if (depth !== undefined) this.agentDepth.set(newId, depth);
      // Design mode ends with the panel that started it.
      this.pinned.delete(oldId);
      if (this.foreground === oldId) this.foreground = newId;
      if (this.chromeFocus === oldId) this.chromeFocus = newId;
      this.publish(newId);
    }
  }

  hide(input: BrowserSessionInput): void {
    if (this.foreground === input.sessionId) {
      this.detachForeground();
    }
    if (!this.sessions.get(input.sessionId)?.open) return;
    this.trimLivePages();
  }

  getState(input: BrowserSessionInput): BrowserSessionState {
    return copySession(this.session(input.sessionId));
  }

  /** Follow the app theme in every live page view. */
  applyThemeBackground(): void {
    const color = pageBackground();
    for (const view of this.views.values()) view.setBackground(color);
  }

  setPanelBounds(input: BrowserViewportInput): BrowserSessionState {
    const session = this.session(input.sessionId);
    const viewport = validViewport(input.viewport);
    if (!session.open || !viewport) {
      if (this.foreground === input.sessionId) {
        this.detachForeground();
        this.trimLivePages();
      }
      return copySession(session);
    }
    this.bringForward(input.sessionId, viewport);
    return copySession(session);
  }

  navigate(input: BrowserNavigateInput): BrowserSessionState {
    const url = resolveForLoad(input.url);
    const session = this.session(input.sessionId);
    const page = this.ensurePage(session);
    let view = this.views.get(input.sessionId);
    if (input.reuseIfCurrent && !page.error && (view?.alive ? view.isAtOrLoading(url) : page.url === url)) {
      return copySession(session);
    }
    this.savedHistory.delete(page);
    retarget(page, url);
    // A page that still has a view loads right away, on screen or not, so
    // the address it shows is never overwritten by what it had before.
    if (!view && this.foreground === input.sessionId) view = this.createView(input.sessionId);
    if (view) {
      if (this.foreground === input.sessionId && this.viewport) this.placement.show(view, this.viewport);
      void this.loadInto(input.sessionId, view, url);
    } else {
      suspend(page);
    }
    return this.publish(input.sessionId);
  }

  reload(input: BrowserSessionInput & { ignoreCache?: boolean }): BrowserSessionState {
    const view = this.views.get(input.sessionId);
    if (view?.alive) {
      view.supersedeLoad();
      if (input.ignoreCache) view.contents.reloadIgnoringCache();
      else view.contents.reload();
    } else if (this.sessions.get(input.sessionId)?.open) {
      // The error overlay can hide a tab even while its toolbar is visible.
      this.wake(input.sessionId);
    }
    return this.getState(input);
  }

  stop(input: BrowserSessionInput): BrowserSessionState {
    const view = this.views.get(input.sessionId);
    if (view?.alive && view.contents.isLoading()) {
      view.supersedeLoad();
      view.contents.stop();
    }
    return this.getState(input);
  }

  /** Find in page; an empty text ends the search. Results arrive through subscribeFind. */
  find(input: BrowserFindInput): void {
    const view = this.views.get(input.sessionId);
    if (!view?.alive) return;
    if (!input.text) {
      view.contents.stopFindInPage('clearSelection');
      this.emitFind({ sessionId: input.sessionId, active: 0, matches: 0 });
      return;
    }
    // Electron's `findNext` means "begin a new find session" (true for the
    // first request, false for follow-ups), the opposite of what it reads as.
    view.contents.findInPage(input.text, { forward: !input.backward, findNext: input.findNext !== true });
  }

  stopFind(input: BrowserSessionInput, keepSelection = false): void {
    const view = this.views.get(input.sessionId);
    if (view?.alive) view.contents.stopFindInPage(keepSelection ? 'keepSelection' : 'clearSelection');
  }

  zoom(input: BrowserZoomInput): BrowserSessionState {
    const view = this.views.get(input.sessionId);
    const page = this.sessions.get(input.sessionId)?.page;
    if (view?.alive && page) {
      const next = nextZoom(view.contents.getZoomFactor(), input.direction);
      view.contents.setZoomFactor(next);
      page.zoom = next;
      return this.publish(input.sessionId);
    }
    return this.getState(input);
  }

  /** Moves keyboard focus from a page back to the app window (address bar, find bar). */
  focusAppWindow(): void {
    const window = this.window;
    if (window && !window.isDestroyed()) window.webContents.focus();
  }

  goBack(input: BrowserSessionInput): BrowserSessionState {
    const view = this.views.get(input.sessionId);
    if (view?.alive && view.contents.navigationHistory.canGoBack()) {
      view.supersedeLoad();
      view.contents.navigationHistory.goBack();
    }
    return this.getState(input);
  }

  goForward(input: BrowserSessionInput): BrowserSessionState {
    const view = this.views.get(input.sessionId);
    if (view?.alive && view.contents.navigationHistory.canGoForward()) {
      view.supersedeLoad();
      view.contents.navigationHistory.goForward();
    }
    return this.getState(input);
  }

  openDevTools(input: BrowserSessionInput): void {
    const session = this.session(input.sessionId);
    this.ensurePage(session);
    const view = this.views.get(input.sessionId) ?? this.wakeView(input.sessionId);
    if (this.foreground === input.sessionId && this.viewport) this.placement.show(view, this.viewport);
    view.contents.openDevTools({ mode: 'detach' });
  }

  // ===== Screenshot and readout =====

  async capturePage(input: BrowserSessionInput): Promise<BrowserCapturePageResult> {
    const live = this.livePage(input.sessionId);
    if (!live) return { ok: false, message: NOT_LIVE };
    try {
      const image = await live.view.contents.capturePage();
      if (image.isEmpty()) return { ok: false, message: 'Captured image is empty.' };
      const base64 = image.toPNG().toString('base64');
      const { width, height } = image.getSize();
      return {
        ok: true,
        dataUrl: `data:image/png;base64,${base64}`,
        mimeType: 'image/png',
        width,
        height,
        base64,
        pageUrl: live.view.contents.getURL() || live.page.url,
        pageTitle: live.view.contents.getTitle() || live.page.title,
      };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
  }

  /**
   * A still frame of the page on screen, for the panel to show in its place
   * while an app dialog covers it (the native view can't sit under the DOM).
   * Small and quick: point-sized JPEG, null when there's nothing to show.
   */
  async snapshotPage(input: BrowserSessionInput): Promise<string | null> {
    if (this.foreground !== input.sessionId) return null;
    const live = this.livePage(input.sessionId);
    if (!live) return null;
    try {
      const image = await live.view.contents.capturePage();
      if (image.isEmpty()) return null;
      const bounds = live.view.view.getBounds();
      const frame = bounds.width > 0 ? image.resize({ width: bounds.width, quality: 'good' }) : image;
      return `data:image/jpeg;base64,${frame.toJPEG(82).toString('base64')}`;
    } catch {
      return null;
    }
  }

  async readPageContent(input: BrowserSessionInput): Promise<BrowserReadoutResult> {
    const live = this.livePage(input.sessionId);
    if (!live) return { ok: false, message: NOT_LIVE };
    try {
      const result = (await live.view.contents.executeJavaScript(READOUT_SCRIPT, true)) as {
        url: string;
        title: string;
        text: string;
        selection: string;
        links: BrowserReadoutLink[];
      };
      return { ok: true, ...result };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
  }

  /** The page's live contents, or null once suspended or replaced (design mode re-checks each poll). */
  getLiveWebContents(sessionId: string, pageId: string): WebContents | null {
    const live = this.livePage(sessionId);
    return live && live.page.id === pageId ? live.view.contents : null;
  }

  // ===== browser_use =====

  /**
   * Lends the session's page to an agent. With the panel closed the page
   * lives in a hidden window; opening the panel later shows that same page,
   * so the agent and the user never see different browsing state.
   */
  acquireAgentTarget(sessionId: string): BrowserAgentTarget {
    const page = this.ensurePage(this.session(sessionId));
    this.agentHolds.add(sessionId);
    const existing = this.views.get(sessionId);
    const view = existing ?? this.createView(sessionId);
    const visible = this.foreground === sessionId && this.placement.visible === view && !!this.viewport;
    if (!visible) this.placement.park(view);
    this.updateBackgroundThrottling(sessionId);
    this.lastActivity.set(view, ++this.activitySequence);
    const restore = !existing && (page.url !== BLANK_PAGE || this.savedHistory.has(page))
      ? this.restorePage(sessionId, view, page)
      : this.restores.get(view) ?? Promise.resolve();
    this.trimLivePages();
    this.publish(sessionId);
    return { tabId: page.id, webContents: view.contents, restore, visible };
  }

  /**
   * Ends browser_use's hold after a turn. An off-screen page leaves the hidden
   * window but stays live like any other unseen page, so opening the panel
   * afterwards shows what the agent left, not a reload of it.
   */
  releaseAgentSession(sessionId: string): void {
    this.agentHolds.delete(sessionId);
    this.updateBackgroundThrottling(sessionId);
    const session = this.sessions.get(sessionId);
    const onScreen = this.foreground === sessionId && this.placement.visible !== null;
    if (session && !onScreen) {
      const view = this.views.get(sessionId);
      if (view) this.placement.remove(view);
      session.agentActive = false;
      this.agentDepth.delete(sessionId);
      this.publish(sessionId);
      this.trimLivePages();
    }
    if (!this.agentHolds.size) this.placement.closeAgentHost();
  }

  /** Ends every hold an agent took on the chat's tabs during a turn. */
  releaseAgentChat(chatSessionId: string): void {
    for (const sessionId of [...this.agentHolds]) {
      if (isChatBrowserSession(sessionId, chatSessionId)) this.releaseAgentSession(sessionId);
    }
  }

  /** The chat's tabs an agent may act on: the main one, then extra tabs that have a page. */
  agentTabs(chatSessionId: string): BrowserAgentTab[] {
    const main = this.sessions.get(chatSessionId)?.page;
    const tabs: BrowserAgentTab[] = [
      { tab: 'main', browserSessionId: chatSessionId, url: main?.url ?? '', title: main?.title ?? '' },
    ];
    for (const [sessionId, session] of this.sessions) {
      if (sessionId === chatSessionId || !isChatBrowserSession(sessionId, chatSessionId) || !session.page) continue;
      tabs.push({
        tab: sessionId.slice(chatSessionId.length + 1),
        browserSessionId: sessionId,
        url: session.page.url,
        title: session.page.title,
      });
    }
    return tabs;
  }

  /** Lights the panel's agent badge while `action` runs; nested actions keep it lit. */
  async withAgentActivity<T>(sessionId: string, action: () => Promise<T>): Promise<T> {
    const session = this.sessions.get(sessionId);
    if (!session) return action();
    const depth = (this.agentDepth.get(sessionId) ?? 0) + 1;
    this.agentDepth.set(sessionId, depth);
    if (depth === 1) {
      session.agentActive = true;
      this.publish(sessionId);
    }
    try {
      return await action();
    } finally {
      const remaining = (this.agentDepth.get(sessionId) ?? 1) - 1;
      if (remaining > 0) this.agentDepth.set(sessionId, remaining);
      else {
        this.agentDepth.delete(sessionId);
        session.agentActive = false;
        this.publish(sessionId);
      }
    }
  }

  /** Keep the design inspector active even when a dialog temporarily covers it. */
  setSessionPinned(sessionId: string, pinned: boolean): void {
    if (pinned) {
      this.pinned.add(sessionId);
    } else {
      this.pinned.delete(sessionId);
      if (this.foreground !== sessionId) this.trimLivePages();
    }
    this.updateBackgroundThrottling(sessionId);
  }

  // ===== Internals =====

  private session(sessionId: string): BrowserSessionState {
    let session = this.sessions.get(sessionId);
    if (!session) {
      session = blankSession(sessionId);
      this.sessions.set(sessionId, session);
    }
    return session;
  }

  private ensurePage(session: BrowserSessionState, initialUrl?: string): BrowserPage {
    if (!session.page) {
      let url = BLANK_PAGE;
      try {
        url = resolveForLoad(initialUrl);
      } catch {
        // A remembered address that no longer loads here (a file: URL that
        // isn't local) starts blank rather than failing the panel.
      }
      session.page = newPage(url);
    }
    return session.page;
  }

  private publish(sessionId: string): BrowserSessionState {
    const snapshot = copySession(this.session(sessionId));
    for (const listener of this.stateListeners) listener(copySession(snapshot));
    return snapshot;
  }

  private livePage(sessionId: string): { page: BrowserPage; view: PageView } | null {
    const page = this.sessions.get(sessionId)?.page;
    const view = this.views.get(sessionId);
    return page && view?.alive ? { page, view } : null;
  }

  private updateBackgroundThrottling(sessionId: string): void {
    const view = this.views.get(sessionId);
    if (!view?.alive) return;
    const throttle = this.foreground !== sessionId && !this.agentHolds.has(sessionId) && !this.pinned.has(sessionId);
    if (view.contents.getBackgroundThrottling() !== throttle) view.contents.setBackgroundThrottling(throttle);
  }

  private backgroundTab(sessionId: string): void {
    const view = this.views.get(sessionId);
    if (view?.alive && this.agentHolds.has(sessionId)) this.placement.park(view);
    this.updateBackgroundThrottling(sessionId);
  }

  private detachForeground(): void {
    const previous = this.foreground;
    this.placement.hide();
    this.foreground = null;
    this.viewport = null;
    if (previous) this.backgroundTab(previous);
  }

  private bringForward(sessionId: string, viewport: BrowserViewport): void {
    const previous = this.foreground;
    const changed = previous !== sessionId;
    this.foreground = sessionId;
    this.viewport = viewport;
    const view = this.wake(sessionId);
    if (!view) return;
    this.placement.show(view, viewport);
    if (!changed) return;
    if (previous) this.backgroundTab(previous);
    this.updateBackgroundThrottling(sessionId);
    const now = Date.now();
    if (this.lastSelected) {
      const previous = this.selectedByChat.get(chatForTab(this.lastSelected));
      if (previous) previous.selectedAt = now;
    }
    this.lastSelected = sessionId;
    this.selectedByChat.set(chatForTab(sessionId), { sessionId, selectedAt: now });
    this.lastActivity.set(view, ++this.activitySequence);
    this.trimLivePages();
  }

  /** Makes sure an open session's page has a view, loading it again when it had none. */
  private wake(sessionId: string): PageView | null {
    const session = this.sessions.get(sessionId);
    if (!session?.open || !session.page) return null;
    const existing = this.views.get(sessionId);
    if (existing?.alive) {
      absorb(session.page, existing.facts());
      this.publish(sessionId);
      return existing;
    }
    return this.wakeView(sessionId);
  }

  private wakeView(sessionId: string): PageView {
    const view = this.createView(sessionId);
    const page = this.sessions.get(sessionId)?.page;
    if (page) void this.restorePage(sessionId, view, page);
    return view;
  }

  private restorePage(sessionId: string, view: PageView, page: BrowserPage): Promise<void> {
    const history = this.savedHistory.get(page);
    const restore = this.loadInto(sessionId, view, page.url, history).finally(() => {
      if (view.alive && this.savedHistory.get(page) === history) this.savedHistory.delete(page);
      this.restores.delete(view);
      this.trimLivePages();
    });
    this.restores.set(view, restore);
    return restore;
  }

  private createView(sessionId: string): PageView {
    this.dropView(sessionId);
    // Before the first page loads: the partition answers permission requests.
    installBrowserSessionPolicy(() => this.window);
    // The page's events follow it if its chat gets a new id (rekeyChat).
    const owner = { sessionId };
    const page = () => this.sessions.get(owner.sessionId)?.page ?? null;
    const view: PageView = new PageView({
      facts: (facts) => {
        const current = page();
        if (!current) return;
        absorb(current, facts);
        this.publish(owner.sessionId);
      },
      started: () => {
        const current = page();
        if (!current) return;
        navigationStarted(current);
        this.publish(owner.sessionId);
      },
      failed: (code, url) => {
        const current = page();
        if (!current) return;
        loadFailed(current, describeLoadFailure(code), url || undefined);
        this.publish(owner.sessionId);
      },
      openWindow: (url) => this.openFromPage(owner.sessionId, url),
      contextMenu: (params) => this.showContextMenu(owner.sessionId, view, params),
      crashed: () => {
        this.dropView(owner.sessionId);
        const current = page();
        if (current) {
          suspend(current);
          current.error = 'This page stopped unexpectedly.';
          this.publish(owner.sessionId);
        }
        if (this.foreground === owner.sessionId && this.viewport) this.bringForward(owner.sessionId, this.viewport);
      },
      shortcut: (action) => {
        for (const listener of this.shortcutListeners) listener(owner.sessionId, action);
      },
      found: (result) => this.emitFind({ sessionId: owner.sessionId, active: result.activeMatchOrdinal, matches: result.matches }),
    });
    this.views.set(sessionId, view);
    this.viewOwners.set(view, owner);
    const current = page();
    if (current) current.phase = 'live';
    return view;
  }

  private emitFind(result: BrowserFindResult): void {
    for (const listener of this.findListeners) listener(result);
  }

  private dropView(sessionId: string): void {
    const view = this.views.get(sessionId);
    if (!view) return;
    this.views.delete(sessionId);
    this.placement.remove(view);
    view.retire();
  }

  private async loadInto(sessionId: string, view: PageView, url: string, history?: Electron.RestoreOptions): Promise<void> {
    const page = this.sessions.get(sessionId)?.page;
    if (!page) return;
    navigationStarted(page);
    this.publish(sessionId);
    const outcome = await view.load(url, history);
    const owner = this.viewOwners.get(view);
    if (!owner || this.views.get(owner.sessionId) !== view || outcome === 'retired' || outcome === 'superseded') return;
    if (outcome === 'failed') {
      // did-fail-load usually explains the failure already; keep that message.
      loadFailed(page, page.error ?? GENERIC_LOAD_FAILURE);
    } else if (outcome === 'loaded') {
      page.error = null;
      absorb(page, view.facts());
    } else {
      // Native events report the actual page after an aborted load.
      return;
    }
    this.publish(owner.sessionId);
  }

  /** Like Codex, count all live detached tabs, then choose only unprotected victims. */
  private trimLivePages(): void {
    if (this.budgetTimer) clearTimeout(this.budgetTimer);
    this.budgetTimer = null;
    const detached = [...this.views].filter(([id]) => id !== this.foreground);
    const excess = detached.length - DETACHED_PAGE_BUDGET;
    if (excess <= 0) return;

    const now = Date.now();
    const currentChat = this.lastSelected && chatForTab(this.lastSelected);
    const candidates: { id: string; rank: number; activity: number }[] = [];
    let retryAt = Infinity;
    for (const [id, view] of detached) {
      if (!view.alive || id === this.lastSelected || this.pinned.has(id) || this.agentHolds.has(id)) continue;
      const chat = chatForTab(id);
      const selected = this.selectedByChat.get(chat);
      const wasSelected = selected?.sessionId === id;
      if (wasSelected && selected.selectedAt + SELECTED_TAB_GRACE_MS > now) {
        retryAt = Math.min(retryAt, selected.selectedAt + SELECTED_TAB_GRACE_MS);
        continue;
      }
      const contents = view.contents;
      if (this.restores.has(view) || contents.isLoading() || contents.isCurrentlyAudible()
        || contents.isBeingCaptured() || hasBrowserMediaOrDownload(contents)) {
        // Only recheck while over budget. Capture and download state may change off screen.
        retryAt = Math.min(retryAt, now + 5_000);
        continue;
      }
      const rank = chat === currentChat ? 2 : wasSelected ? 1 : 0;
      candidates.push({ id, rank, activity: this.lastActivity.get(view) ?? 0 });
    }
    candidates.sort((a, b) => a.rank - b.rank || a.activity - b.activity);
    for (const { id } of candidates.slice(0, excess)) this.suspendSession(id);
    if (candidates.length < excess && Number.isFinite(retryAt)) {
      this.budgetTimer = setTimeout(() => this.trimLivePages(), Math.max(1, retryAt - now));
      this.budgetTimer.unref();
    }
  }

  private suspendSession(sessionId: string): void {
    const page = this.sessions.get(sessionId)?.page;
    const view = this.views.get(sessionId);
    if (page && view?.alive) {
      const history = view.contents.navigationHistory;
      const index = history.getActiveIndex();
      const entries = history.getAllEntries();
      if (entries[index]?.url === page.url) this.savedHistory.set(page, { entries, index });
    }
    this.dropView(sessionId);
    if (page) suspend(page);
    this.publish(sessionId);
  }

  /** Pages may not open windows: web and local addresses load in place, others go to the system. */
  private openFromPage(sessionId: string, url: string): void {
    if (/^https?:\/\//i.test(url) || url === BLANK_PAGE || isLocalFileUrl(url)) {
      this.navigate({ sessionId, url });
      return;
    }
    const external = normalizeExternalUrl(url);
    if (external) void shell.openExternal(external);
  }

  private showContextMenu(sessionId: string, view: PageView, params: ContextMenuParams): void {
    if (!view.alive) return;
    const contents = view.contents;
    const history = contents.navigationHistory;
    const selection = params.selectionText?.trim() ?? '';
    const groups: Electron.MenuItemConstructorOptions[][] = [];
    if (selection) {
      groups.push([
        {
          label: 'Send selection to chat',
          click: () => {
            const pageId = this.sessions.get(sessionId)?.page?.id;
            if (!pageId) return;
            const event = { sessionId, pageId, selectionText: selection, pageUrl: contents.getURL(), pageTitle: contents.getTitle() };
            for (const listener of this.selectionListeners) {
              try {
                listener(event);
              } catch (error) {
                console.error('[browser] selection listener failed:', error);
              }
            }
          },
        },
      ]);
      groups.push([
        { label: 'Copy', role: 'copy' },
        { label: 'Search the web', click: () => this.navigate({ sessionId, url: webSearchUrl(selection) }) },
      ]);
    }
    if (params.linkURL) {
      const link = params.linkURL;
      groups.push([
        { label: 'Open link', click: () => this.navigate({ sessionId, url: link }) },
        { label: 'Copy link address', click: () => clipboard.writeText(link) },
      ]);
    }
    groups.push([
      { label: 'Back', enabled: history.canGoBack(), click: () => history.goBack() },
      { label: 'Forward', enabled: history.canGoForward(), click: () => history.goForward() },
      { label: 'Reload', click: () => contents.reload() },
    ]);
    groups.push([{ label: 'Inspect element', click: () => contents.inspectElement(params.x, params.y) }]);
    const template = groups.flatMap((group, index) => (index ? [{ type: 'separator' as const }, ...group] : group));
    Menu.buildFromTemplate(template).popup({ window: this.window ?? undefined });
  }
}

export const browserManager = new BrowserManager();
