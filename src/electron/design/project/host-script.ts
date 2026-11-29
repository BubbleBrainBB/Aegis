/**
 * The script the project server puts first in every page's <head>. It talks
 * to the Aegis Studio frame around the preview (window.parent) with postMessage:
 * - out ("aegis-design-host"): page snapshot (layers, artboards, CSS tokens,
 *   tweaks, overrides), runtime/load errors, hovered/selected elements with
 *   React fiber component chains, 60fps live viewport rects for selection and
 *   comment pins, editmode tweak updates, and canvas shortcut keys;
 * - in ("aegis-design-parent"): studio mode ("select" | "interact" | "pan" |
 *   "comment"), live CSS override preview, live text preview, live tweaks,
 *   selector focus, artboard focus, canvas zoom/fit, and reload.
 *
 * When opened outside Aegis Studio (e.g. in a browser tab or headless verifier),
 * studio mode stays inactive and the page behaves completely untouched.
 */
export const DESIGN_HOST_SOURCE = "aegis-design-host";
export const DESIGN_PARENT_SOURCE = "aegis-design-parent";

export const DESIGN_HOST_SCRIPT = `(() => {
  if (window.__aegisHost) return;
  const HOST_SOURCE = ${JSON.stringify(DESIGN_HOST_SOURCE)};
  const PARENT_SOURCE = ${JSON.stringify(DESIGN_PARENT_SOURCE)};
  const OVERRIDE_ID = "__aegis-edit-overrides";
  const STUDIO_STYLE_ID = "__aegis-studio-chrome";

  const errors = [];
  let studioConnected = false;
  let mode = "interact";
  let selectedSelector = null;
  let hoveredSelector = null;
  let trackedPins = [];
  const CLAUDE_CANVAS_LIGHT = { bg: "#ededeb", text: "#141413", secondary: "#52514e", muted: "#7b7974" };
  const CLAUDE_CANVAS_DARK = { bg: "#171717", text: "#f3f3f0", secondary: "#c3c2b7", muted: "#898781" };
  let spaceHeld = false;
  let studioTheme = CLAUDE_CANVAS_LIGHT;
  let editModeState = { available: false, values: {} };
  let parsedScriptTweaks = false;

  const inFrame = window.parent !== window;
  const post = (message) => {
    if (!inFrame) return;
    try {
      window.parent.postMessage(Object.assign({ source: HOST_SOURCE }, message), "*");
    } catch (e) {}
  };

  const textOf = (value) => {
    if (value instanceof Error) return value.message;
    try { return typeof value === "string" ? value : JSON.stringify(value); } catch (e) { return String(value); }
  };
  const record = (message) => {
    message = String(message).slice(0, 2000);
    if (errors.length && errors[errors.length - 1] === message) return;
    errors.push(message);
    if (errors.length > 50) errors.shift();
    post({ type: "error", text: message });
  };

  window.addEventListener("error", (event) => {
    const target = event.target;
    if (target && target !== window && (target.src || target.href)) {
      record("Failed to load " + (target.src || target.href).split("/").slice(-1)[0]);
      return;
    }
    const where = event.filename ? " (" + event.filename.split("/").slice(-1)[0] + ":" + event.lineno + ")" : "";
    record((event.message || "Script error") + where);
  }, true);
  window.addEventListener("unhandledrejection", (event) => {
    const reason = event.reason;
    record("Unhandled promise rejection: " + textOf(reason && reason.message ? reason.message : reason));
  });
  const origConsoleError = console.error;
  console.error = function () {
    record(Array.prototype.map.call(arguments, textOf).join(" "));
    return origConsoleError.apply(this, arguments);
  };

  const cssEsc = (s) => (window.CSS && CSS.escape ? CSS.escape(s) : String(s).replace(/([^a-zA-Z0-9_-])/g, "\\\\$1"));
  const round = (n) => Math.round(n * 10) / 10;

  const isIgnoredNode = (el) => {
    if (!el || el.nodeType !== 1) return true;
    const tag = el.tagName.toLowerCase();
    if (tag === "html" || tag === "head" || tag === "script" || tag === "style" || tag === "link" || tag === "meta" || tag === "noscript") return true;
    if (el.id === OVERRIDE_ID || el.id === STUDIO_STYLE_ID || el.id === "dc-styles") return true;
    if (el.closest && (el.closest(".dc-controls") || el.closest("[data-aegis-ignore]"))) return true;
    if (el.classList && el.classList.contains("dc-dots")) return true;
    return false;
  };

  const isCanvasBackground = (el) => {
    if (!el || el.nodeType !== 1) return false;
    return el.classList.contains("dc-root") || el.classList.contains("dc-world") || el.classList.contains("dc-dots") || el.classList.contains("dc-row") || el.classList.contains("dc-section");
  };

  const selectorOf = (el) => {
    if (!el || el.nodeType !== 1) return "";
    if (el === document.body) return "body";
    if (el.id && /^[a-zA-Z][\\w-]{0,60}$/.test(el.id)) {
      const idSel = "#" + cssEsc(el.id);
      try { if (document.querySelectorAll(idSel).length === 1) return idSel; } catch (e) {}
    }
    const parts = [];
    let cur = el;
    while (cur && cur.nodeType === 1 && cur !== document.body && cur !== document.documentElement) {
      const dcId = cur.getAttribute("data-dc-id");
      if (dcId) {
        const dcSel = '[data-dc-id="' + dcId.replace(/\\\\/g, "\\\\\\\\").replace(/"/g, '\\\\"') + '"]';
        parts.unshift(dcSel);
        const candidate = parts.join(" > ");
        try { if (document.querySelector(candidate) === el) return candidate; } catch (e) {}
      }
      if (cur.id && /^[a-zA-Z][\\w-]{0,60}$/.test(cur.id)) {
        const idPart = "#" + cssEsc(cur.id);
        parts.unshift(idPart);
        const candidate = parts.join(" > ");
        try { if (document.querySelector(candidate) === el) return candidate; } catch (e) {}
        cur = cur.parentElement;
        continue;
      }
      const tag = cur.tagName.toLowerCase();
      const parent = cur.parentElement;
      if (!parent) {
        parts.unshift(tag);
        break;
      }
      const sameTag = Array.prototype.filter.call(parent.children, (c) => c.tagName === cur.tagName);
      if (sameTag.length <= 1) {
        parts.unshift(tag);
      } else {
        const idx = sameTag.indexOf(cur) + 1;
        parts.unshift(tag + ":nth-of-type(" + idx + ")");
      }
      cur = parent;
    }
    if (cur === document.body) parts.unshift("body");
    return parts.join(" > ");
  };

  const resolveSelector = (sel) => {
    if (!sel || typeof sel !== "string") return null;
    try { return document.querySelector(sel); } catch (e) { return null; }
  };

  const componentsOf = (el) => {
    const names = [];
    try {
      const key = Object.keys(el).find((k) => k.startsWith("__reactFiber$") || k.startsWith("__reactInternalInstance$"));
      let fiber = key ? el[key] : null;
      let guard = 0;
      while (fiber && guard++ < 40) {
        const fn = fiber.type;
        const raw = typeof fn === "function" ? (fn.displayName || fn.name) : (fn && typeof fn === "object" && fn.render ? (fn.displayName || fn.render.displayName || fn.render.name) : null);
        if (raw && /^[A-Z]/.test(raw) && !["DesignCanvas", "DCSection", "DCArtboard", "FocusView"].includes(raw)) {
          if (names[0] !== raw) names.unshift(raw);
        }
        fiber = fiber.return;
      }
    } catch (e) {}
    return names.slice(-6);
  };

  const screenLabelOf = (el) => {
    if (!el || !el.closest) return undefined;
    const explicit = el.closest("[data-screen-label]");
    if (explicit) {
      const v = explicit.getAttribute("data-screen-label");
      if (v && v.trim()) return v.trim().slice(0, 120);
    }
    const board = el.closest(".dc-board");
    if (board) {
      const labelEl = board.querySelector(".dc-label > span") || board.querySelector(".dc-label");
      if (labelEl && labelEl.textContent) return labelEl.textContent.trim().slice(0, 120);
      const dcId = board.getAttribute("data-dc-id");
      if (dcId) return dcId.slice(0, 120);
    }
    return undefined;
  };

  const directTextOf = (el) => {
    if (!el) return { text: "", editable: false };
    const tag = el.tagName.toLowerCase();
    if (["svg", "path", "img", "video", "canvas", "input", "textarea", "select"].includes(tag)) {
      return { text: "", editable: false };
    }
    const children = Array.from(el.children || []);
    const onlyInline = children.every((c) => ["SPAN", "STRONG", "EM", "B", "I", "SMALL", "MARK", "BR", "CODE"].includes(c.tagName));
    const hasDirectText = Array.from(el.childNodes || []).some((n) => n.nodeType === 3 && n.textContent && n.textContent.trim().length > 0);
    const full = (el.innerText || el.textContent || "").replace(/\\s+/g, " ").trim();
    const editable = children.length === 0 && hasDirectText && full.length > 0 && full.length <= 240;
    return {
      text: (onlyInline || children.length === 0 ? full : "").slice(0, 240),
      editable,
    };
  };

  const labelOfElement = (el, comps) => {
    const tag = el.tagName.toLowerCase();
    const aria = el.getAttribute("aria-label");
    const { text } = directTextOf(el);
    const comp = comps && comps.length ? comps[comps.length - 1] : "";
    const snippet = (aria || text || "").slice(0, 28);
    if (comp && snippet) return comp + " · " + snippet;
    if (comp) return comp + " (" + tag + ")";
    if (snippet) return tag + ' "' + snippet + '"';
    const cls = typeof el.className === "string" ? el.className.trim().split(/\\s+/)[0] : "";
    if (cls && !cls.startsWith("dc-")) return tag + "." + cls.slice(0, 28);
    return tag;
  };

  const STYLE_PROPS = [
    "display", "position", "flex-direction", "justify-content", "align-items", "align-content", "justify-items",
    "gap", "row-gap", "column-gap",
    "padding", "padding-top", "padding-right", "padding-bottom", "padding-left",
    "margin-top", "margin-right", "margin-bottom", "margin-left",
    "width", "height",
    "font-family", "font-size", "font-weight", "font-style", "font-variant",
    "line-height", "letter-spacing", "word-spacing", "text-align", "text-indent", "text-transform",
    "white-space", "word-break", "overflow-wrap", "direction",
    "color", "background-color",
    "border-radius", "border-top-width", "border-right-width", "border-bottom-width", "border-left-width",
    "border-top-style", "border-top-color",
    "text-shadow", "text-decoration-line", "text-decoration-style", "text-decoration-color",
    "-webkit-text-fill-color", "-webkit-text-stroke-width", "-webkit-text-stroke-color",
    "box-shadow", "opacity"
  ];

  const readOverridesMap = () => {
    const styleEl = document.getElementById(OVERRIDE_ID);
    if (!styleEl || !styleEl.textContent) return {};
    const out = {};
    const re = /\\/\\*\\s*@aegis-rule\\s+(\\{[^\\n]*?\\})\\s*\\*\\/\\s*([^{]+)\\{([^}]*)\\}/g;
    let m;
    while ((m = re.exec(styleEl.textContent)) !== null) {
      let sel = m[2].trim();
      try {
        const parsed = JSON.parse(m[1]);
        if (parsed && typeof parsed.selector === "string") sel = parsed.selector.trim();
      } catch (e) {}
      const decls = {};
      m[3].split(";").forEach((part) => {
        const i = part.indexOf(":");
        if (i <= 0) return;
        const p = part.slice(0, i).trim();
        const v = part.slice(i + 1).replace(/\\s*!important\\s*$/i, "").trim();
        if (p && v) decls[p] = v;
      });
      if (Object.keys(decls).length) out[sel] = Object.assign({}, out[sel] || {}, decls);
    }
    return out;
  };

  const writeOverridesMap = (map) => {
    let styleEl = document.getElementById(OVERRIDE_ID);
    const entries = Object.entries(map).filter(([, decls]) => Object.keys(decls).length > 0);
    if (!entries.length) {
      if (styleEl) styleEl.remove();
      return;
    }
    if (!styleEl) {
      styleEl = document.createElement("style");
      styleEl.id = OVERRIDE_ID;
      (document.head || document.documentElement).appendChild(styleEl);
    }
    styleEl.textContent = entries.map(([selector, decls]) => {
      const body = Object.entries(decls)
        .filter(([, v]) => v)
        .map(([p, v]) => p + ":" + v + " !important")
        .join(";");
      return "/* @aegis-rule " + JSON.stringify({ selector }) + " */\\n" + selector + "{" + body + "}";
    }).join("\\n");
  };

  const rectOf = (el) => {
    if (!el || !el.getBoundingClientRect) return null;
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) return null;
    return { x: round(r.left), y: round(r.top), width: round(r.width), height: round(r.height) };
  };

  const scaleOf = (el, r) => {
    if (el && el.offsetWidth > 0 && r && r.width > 0) {
      const sx = r.width / el.offsetWidth;
      if (Number.isFinite(sx) && sx > 0.02 && sx < 20) return Math.round(sx * 10000) / 10000;
    }
    if (el && el.offsetHeight > 0 && r && r.height > 0) {
      const sy = r.height / el.offsetHeight;
      if (Number.isFinite(sy) && sy > 0.02 && sy < 20) return Math.round(sy * 10000) / 10000;
    }
    return readCanvasZoom();
  };

  const applyMask = (selector) => {
    document.querySelectorAll("[data-aegis-masked]").forEach((n) => n.removeAttribute("data-aegis-masked"));
    if (selector && typeof selector === "string") {
      const el = resolveSelector(selector);
      if (el) el.setAttribute("data-aegis-masked", "");
    }
  };

  const describeElement = (el) => {
    if (!el || isIgnoredNode(el)) return null;
    const selector = selectorOf(el);
    const rect = rectOf(el);
    if (!selector || !rect) return null;
    const wasMasked = el.hasAttribute("data-aegis-masked");
    if (wasMasked) el.removeAttribute("data-aegis-masked");
    const comps = componentsOf(el);
    const { text, editable } = directTextOf(el);
    const cs = window.getComputedStyle(el);
    const computedStyles = {};
    for (const p of STYLE_PROPS) {
      const val = cs.getPropertyValue(p);
      if (val) computedStyles[p] = val.slice(0, 180);
    }
    computedStyles["element-tag"] = el.tagName.toLowerCase();
    if (wasMasked) el.setAttribute("data-aegis-masked", "");
    const overrides = readOverridesMap();
    return {
      selector,
      tag: el.tagName.toLowerCase(),
      label: labelOfElement(el, comps),
      text,
      textEditable: editable,
      screenLabel: screenLabelOf(el),
      components: comps,
      rect,
      layoutWidth: el.offsetWidth || Math.round(rect.width),
      layoutHeight: el.offsetHeight || Math.round(rect.height),
      scale: scaleOf(el, rect),
      computedStyles,
      overrideStyles: overrides[selector] || {},
    };
  };

  const readArtboards = () => {
    const boards = Array.from(document.querySelectorAll(".dc-board, [data-screen-label]"));
    const out = [];
    const seen = new Set();
    for (const b of boards) {
      if (seen.has(b)) continue;
      seen.add(b);
      const frame = b.querySelector(".dc-frame") || b;
      const labelEl = b.querySelector(".dc-label > span") || b.querySelector(".dc-label");
      const noteEl = b.querySelector(".dc-label > small");
      const label = (b.getAttribute("data-screen-label") || (labelEl && labelEl.textContent) || b.getAttribute("data-dc-id") || "Artboard").trim();
      const note = noteEl && noteEl.textContent ? noteEl.textContent.trim() : undefined;
      const w = parseInt(frame.style.width, 10) || Math.round(frame.offsetWidth) || 390;
      const h = parseInt(frame.style.height, 10) || Math.round(frame.offsetHeight) || 844;
      out.push({
        id: b.getAttribute("data-dc-id") || selectorOf(b),
        label: label.slice(0, 120),
        note,
        selector: selectorOf(frame),
        width: w,
        height: h,
      });
    }
    return out;
  };

  const buildLayerTree = () => {
    let budget = 260;
    const walk = (el, depth) => {
      if (budget <= 0 || depth > 9 || !el || isIgnoredNode(el)) return null;
      const tag = el.tagName.toLowerCase();
      if (tag === "svg") {
        budget--;
        return { selector: selectorOf(el), tag: "svg", label: el.getAttribute("aria-label") ? 'icon "' + el.getAttribute("aria-label") + '"' : "svg", children: [] };
      }
      budget--;
      const comps = componentsOf(el);
      const comp = comps.length ? comps[comps.length - 1] : undefined;
      const { text } = directTextOf(el);
      const children = [];
      for (const child of Array.from(el.children || [])) {
        if (budget <= 0) break;
        const node = walk(child, depth + 1);
        if (node) children.push(node);
      }
      return {
        selector: selectorOf(el),
        tag,
        label: labelOfElement(el, comps),
        component: comp,
        text: text ? text.slice(0, 40) : undefined,
        children,
      };
    };

    const dcBoards = Array.from(document.querySelectorAll(".dc-board"));
    if (dcBoards.length > 0) {
      return dcBoards.map((board) => {
        const frame = board.querySelector(".dc-frame") || board;
        const labelEl = board.querySelector(".dc-label > span") || board.querySelector(".dc-label");
        const label = ((labelEl && labelEl.textContent) || board.getAttribute("data-dc-id") || "Artboard").trim();
        const children = [];
        for (const child of Array.from(frame.children || [])) {
          if (budget <= 0) break;
          const node = walk(child, 1);
          if (node) children.push(node);
        }
        return {
          selector: selectorOf(frame),
          tag: "artboard",
          label,
          isArtboard: true,
          children,
        };
      });
    }
    if (!document.body) return [];
    const top = [];
    for (const child of Array.from(document.body.children || [])) {
      if (budget <= 0) break;
      const rootKids = child.id === "root" && child.children.length ? Array.from(child.children) : [child];
      for (const item of rootKids) {
        const node = walk(item, 0);
        if (node) top.push(node);
      }
    }
    return top;
  };

  const looksLikeColor = (val) => {
    if (!val) return false;
    const v = val.trim();
    return /^#[0-9a-f]{3,8}$/i.test(v) || /^(?:rgb|hsl|oklch|oklab|lch|lab|color)\\(/i.test(v);
  };

  const readCssVars = () => {
    const found = new Map();
    const rootCs = document.documentElement ? window.getComputedStyle(document.documentElement) : null;
    const scanRules = (rules) => {
      if (!rules) return;
      for (const rule of Array.from(rules)) {
        if (rule.cssRules) scanRules(rule.cssRules);
        if (!rule.style || !rule.selectorText) continue;
        if (!/(^|,|\\s)(:root|html|body)(\\s|,|$)/i.test(rule.selectorText)) continue;
        for (let i = 0; i < rule.style.length; i++) {
          const name = rule.style[i];
          if (!name.startsWith("--") || name.startsWith("--dc-") || name.startsWith("--aegis-")) continue;
          const raw = rule.style.getPropertyValue(name).trim();
          if (!raw) continue;
          const computed = (rootCs ? rootCs.getPropertyValue(name).trim() : "") || raw;
          found.set(name, { name, value: raw, computed, isColor: looksLikeColor(computed) });
        }
      }
    };
    for (const sheet of Array.from(document.styleSheets || [])) {
      if (sheet.ownerNode && sheet.ownerNode.id === STUDIO_STYLE_ID) continue;
      try { scanRules(sheet.cssRules); } catch (e) {}
    }
    return Array.from(found.values()).slice(0, 60);
  };

  const scanScriptTweaksOnce = async () => {
    if (parsedScriptTweaks || editModeState.available) return;
    parsedScriptTweaks = true;
    const re = /\\/\\*EDITMODE-BEGIN\\*\\/([\\s\\S]*?)\\/\\*EDITMODE-END\\*\\//;
    const checkText = (txt) => {
      const m = re.exec(txt || "");
      if (!m) return false;
      try {
        const parsed = JSON.parse(m[1].trim());
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          editModeState = { available: true, values: Object.assign({}, parsed, editModeState.values) };
          return true;
        }
      } catch (e) {}
      return false;
    };
    for (const s of Array.from(document.querySelectorAll("script"))) {
      if (s.textContent && checkText(s.textContent)) return;
    }
    for (const s of Array.from(document.querySelectorAll("script[src]"))) {
      const src = s.getAttribute("src") || "";
      if (!src || src.includes("__aegis/")) continue;
      try {
        const res = await fetch(src);
        if (res.ok && checkText(await res.text())) {
          scheduleSnapshot();
          return;
        }
      } catch (e) {}
    }
  };

  const readCanvasZoom = () => {
    const dcSpan = document.querySelector(".dc-controls span");
    if (dcSpan && dcSpan.textContent) {
      const n = parseFloat(dcSpan.textContent);
      if (Number.isFinite(n) && n > 0) return n / 100;
    }
    if (hostCanvasState) return hostCanvasState.scale;
    return 1;
  };

  // Optional host canvas mode when <meta name="design_doc_mode" content="canvas"> is present without design_canvas.jsx
  let hostCanvasState = null;
  const ensureMetaCanvasMode = () => {
    if (hostCanvasState || document.querySelector(".dc-root")) return;
    const meta = document.querySelector('meta[name="design_doc_mode"][content="canvas"]');
    if (!meta || !document.body) return;
    let stage = document.getElementById("__aegis-meta-canvas");
    if (!stage) {
      stage = document.createElement("div");
      stage.id = "__aegis-meta-canvas";
      stage.style.cssText = "position:fixed;inset:0;overflow:hidden;background:var(--aegis-canvas-bg,#ededeb);touch-action:none;";
      const world = document.createElement("div");
      world.id = "__aegis-meta-world";
      world.style.cssText = "position:absolute;left:0;top:0;transform-origin:0 0;will-change:transform;";
      while (document.body.firstChild) world.appendChild(document.body.firstChild);
      stage.appendChild(world);
      document.body.appendChild(stage);
      hostCanvasState = { x: 64, y: 64, scale: 1, stage, world };
      const render = () => {
        world.style.transform = "translate(" + hostCanvasState.x + "px," + hostCanvasState.y + "px) scale(" + hostCanvasState.scale + ")";
        scheduleRects();
      };
      hostCanvasState.render = render;
      render();
      stage.addEventListener("wheel", (e) => {
        e.preventDefault();
        if (e.ctrlKey || e.metaKey) {
          const factor = Math.exp(-e.deltaY * 0.0025);
          const nextScale = Math.min(4, Math.max(0.08, hostCanvasState.scale * factor));
          const k = nextScale / hostCanvasState.scale;
          hostCanvasState.x = e.clientX - (e.clientX - hostCanvasState.x) * k;
          hostCanvasState.y = e.clientY - (e.clientY - hostCanvasState.y) * k;
          hostCanvasState.scale = nextScale;
        } else {
          hostCanvasState.x -= e.deltaX;
          hostCanvasState.y -= e.deltaY;
        }
        render();
      }, { passive: false });
    }
  };

  const hasCanvas = () => Boolean(document.querySelector(".dc-root") || hostCanvasState);

  const sendSnapshot = () => {
    ensureMetaCanvasMode();
    if (studioConnected) updateStudioCursorStyle();
    const snapshot = {
      title: document.title || "",
      path: location.pathname,
      hasCanvas: hasCanvas(),
      canvasZoom: readCanvasZoom(),
      artboards: readArtboards(),
      layers: buildLayerTree(),
      cssVars: readCssVars(),
      editMode: editModeState,
      overrides: readOverridesMap(),
    };
    post(Object.assign({ type: "loaded" }, snapshot));
    scheduleRects();
  };

  let snapTimer = null;
  const scheduleSnapshot = () => {
    if (snapTimer) clearTimeout(snapTimer);
    snapTimer = setTimeout(() => {
      snapTimer = null;
      sendSnapshot();
    }, 140);
  };

  let rafId = 0;
  const flushRects = () => {
    rafId = 0;
    if (!studioConnected) return;
    const selEl = selectedSelector ? resolveSelector(selectedSelector) : null;
    const selRect = selEl ? rectOf(selEl) : null;
    const pins = {};
    for (const pin of trackedPins) {
      const pEl = pin.selector ? resolveSelector(pin.selector) : null;
      pins[pin.id] = pEl ? rectOf(pEl) : null;
    }
    post({
      type: "rects",
      selectionRect: selRect,
      selectionScale: selEl && selRect ? scaleOf(selEl, selRect) : undefined,
      pins,
      canvasZoom: readCanvasZoom(),
    });
  };
  const scheduleRects = () => {
    if (!studioConnected || rafId) return;
    rafId = requestAnimationFrame(flushRects);
  };

  const applyStudioThemeVars = () => {
    if (!studioTheme || !document.documentElement) return;
    const rootStyle = document.documentElement.style;
    if (studioTheme.bg) rootStyle.setProperty("--aegis-canvas-bg", studioTheme.bg);
    if (studioTheme.text) {
      rootStyle.setProperty("--aegis-canvas-text", studioTheme.text);
    }
    if (studioTheme.secondary) rootStyle.setProperty("--aegis-canvas-secondary", studioTheme.secondary);
    if (studioTheme.muted) rootStyle.setProperty("--aegis-canvas-muted", studioTheme.muted);
  };

  const updateStudioCursorStyle = () => {
    let tag = document.getElementById(STUDIO_STYLE_ID);
    if (!studioConnected) {
      if (tag) tag.remove();
      return;
    }
    if (!tag) {
      tag = document.createElement("style");
      tag.id = STUDIO_STYLE_ID;
      (document.head || document.documentElement).appendChild(tag);
    }
    applyStudioThemeVars();
    const isCanvasDoc = Boolean(document.querySelector(".dc-root") || document.getElementById("__aegis-meta-canvas"));
    const themeCss = [
      isCanvasDoc ? "html, body { background: transparent !important; background-image: none !important; }" : "",
      "html .dc-root, html #__aegis-meta-canvas { background: transparent !important; background-image: none !important; }",
      "html .dc-dots { display: none !important; background-image: none !important; }",
      studioTheme && studioTheme.text ? "html .dc-title, html .dc-section-head h2 { color: var(--aegis-canvas-text) !important; }" : "",
      studioTheme && studioTheme.muted ? "html .dc-section-head p, html .dc-label small, html .dc-expand { color: var(--aegis-canvas-muted) !important; }" : "",
      studioTheme && studioTheme.secondary ? "html .dc-label { color: var(--aegis-canvas-secondary) !important; }" : "",
      "html .dc-frame { color: #1d1d1f; }",
    ].filter(Boolean).join("\\n");
    const cursorCss = mode === "pan" || spaceHeld
      ? "html, body, body * { cursor: grab !important; }"
      : mode === "comment"
        ? "html, body, body * { cursor: crosshair !important; }"
        : "";
    const maskCss = "[data-aegis-masked], [data-aegis-masked] * { color: transparent !important; -webkit-text-fill-color: transparent !important; -webkit-text-stroke-color: transparent !important; text-shadow: none !important; text-decoration-color: transparent !important; }";
    tag.textContent = ".dc-controls { display: none !important; }\\n" + themeCss + "\\n" + maskCss + "\\n" + cursorCss;
  };

  const pickMeaningfulTarget = (raw) => {
    let el = raw && raw.nodeType === 1 ? raw : raw && raw.parentElement ? raw.parentElement : null;
    if (!el || isIgnoredNode(el)) return null;
    const svgRoot = el.closest && el.closest("svg");
    if (svgRoot) el = svgRoot;
    if (isCanvasBackground(el)) return null;
    if (el === document.body || el === document.documentElement || el.id === "root") return null;
    return el;
  };

  // Panning bridge when mode === "pan" or Space is held over any element
  let activePan = null;
  window.addEventListener("pointerdown", (e) => {
    if (!studioConnected) return;
    if (mode === "interact") return;
    const panNow = mode === "pan" || spaceHeld || e.button === 1;
    if (panNow) {
      const dcRoot = document.querySelector(".dc-root");
      if (dcRoot && e.target !== dcRoot) {
        e.preventDefault();
        e.stopPropagation();
        activePan = { startX: e.clientX, startY: e.clientY, dcRoot };
        dcRoot.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, clientX: e.clientX, clientY: e.clientY, button: 0 }));
        return;
      }
      if (hostCanvasState) {
        e.preventDefault();
        e.stopPropagation();
        activePan = { startX: e.clientX, startY: e.clientY, origX: hostCanvasState.x, origY: hostCanvasState.y, meta: true };
        return;
      }
    }
    if (e.button !== 0) return;
    const picked = pickMeaningfulTarget(e.target);
    if (!picked) {
      if (mode === "select" || mode === "comment") {
        selectedSelector = null;
        post({ type: "select", element: null });
      }
      return;
    }
    // Let dc-expand or dc-label drag still work if user explicitly clicks dc-expand
    if (e.target.closest && e.target.closest(".dc-expand")) return;
    e.preventDefault();
    e.stopPropagation();
    const info = describeElement(picked);
    if (!info) return;
    selectedSelector = info.selector;
    const clickPoint = {
      x: round(e.clientX - info.rect.x),
      y: round(e.clientY - info.rect.y),
    };
    post({
      type: "select",
      element: info,
      intent: mode === "comment" ? "comment" : "select",
      clickPoint,
    });
    scheduleRects();
  }, true);

  window.addEventListener("pointermove", (e) => {
    if (!studioConnected) return;
    if (activePan && activePan.meta && hostCanvasState) {
      hostCanvasState.x = activePan.origX + (e.clientX - activePan.startX);
      hostCanvasState.y = activePan.origY + (e.clientY - activePan.startY);
      hostCanvasState.render();
      return;
    }
    if (activePan) {
      scheduleRects();
      return;
    }
    if (mode !== "select" && mode !== "comment") return;
    if (spaceHeld) return;
    const picked = pickMeaningfulTarget(e.target);
    const nextSel = picked ? selectorOf(picked) : null;
    if (nextSel === hoveredSelector) return;
    hoveredSelector = nextSel;
    post({ type: "hover", element: picked ? describeElement(picked) : null });
  }, true);

  window.addEventListener("pointerup", () => {
    if (activePan) {
      activePan = null;
      scheduleRects();
    }
  }, true);

  const clearHover = () => {
    if (!studioConnected) return;
    if (hoveredSelector) {
      hoveredSelector = null;
      post({ type: "hover", element: null });
    }
  };
  document.addEventListener("pointerleave", clearHover, true);
  document.addEventListener("mouseleave", clearHover, true);
  window.addEventListener("blur", clearHover);

  // Block click/submit navigation when in select/pan/comment mode
  const swallowInEdit = (e) => {
    if (!studioConnected || mode === "interact") return;
    if (e.target && e.target.closest && e.target.closest(".dc-expand")) return;
    if (isCanvasBackground(e.target)) return;
    e.preventDefault();
    e.stopPropagation();
  };
  window.addEventListener("click", swallowInEdit, true);
  window.addEventListener("submit", swallowInEdit, true);

  window.addEventListener("dblclick", (e) => {
    if (!studioConnected || mode !== "select") return;
    const picked = pickMeaningfulTarget(e.target);
    if (!picked) return;
    const info = describeElement(picked);
    if (info && info.textEditable) {
      e.preventDefault();
      e.stopPropagation();
      selectedSelector = info.selector;
      applyMask(info.selector);
      post({
        type: "select",
        element: info,
        intent: "edit",
        caret: { x: round(e.clientX), y: round(e.clientY) },
      });
    }
  }, true);

  window.addEventListener("keydown", (e) => {
    if (!studioConnected) return;
    const tag = e.target && e.target.tagName ? e.target.tagName : "";
    const typing = /INPUT|TEXTAREA|SELECT/.test(tag) || (e.target && e.target.isContentEditable);
    if (e.code === "Space" && !typing && !e.repeat) {
      spaceHeld = true;
      updateStudioCursorStyle();
    }
    if (!typing && !e.metaKey && !e.ctrlKey && !e.altKey && ["v", "p", "h", "c", "Escape"].includes(e.key)) {
      post({ type: "key", key: e.key, code: e.code, shiftKey: e.shiftKey });
    }
  }, true);

  window.addEventListener("keyup", (e) => {
    if (e.code === "Space" && spaceHeld) {
      spaceHeld = false;
      updateStudioCursorStyle();
    }
  }, true);

  window.addEventListener("scroll", scheduleRects, true);
  window.addEventListener("resize", scheduleRects);
  window.addEventListener("wheel", () => setTimeout(scheduleRects, 16), { passive: true });

  const runCanvasZoom = (action, scale) => {
    const dcControls = document.querySelector(".dc-controls");
    if (dcControls) {
      const buttons = Array.from(dcControls.querySelectorAll("button"));
      if (action === "out" && buttons[0]) buttons[0].click();
      else if (action === "in" && buttons[1]) buttons[1].click();
      else if (action === "fit" && buttons[2]) buttons[2].click();
      else if (action === "100" && buttons[3]) buttons[3].click();
      else if (action === "set" && typeof scale === "number") {
        const current = readCanvasZoom();
        const dcRoot = document.querySelector(".dc-root");
        if (dcRoot && current > 0) {
          const rect = dcRoot.getBoundingClientRect();
          const deltaY = -Math.log(scale / current) / 0.0025;
          dcRoot.dispatchEvent(new WheelEvent("wheel", {
            bubbles: true, cancelable: true, ctrlKey: true,
            deltaY, clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2,
          }));
        }
      }
      setTimeout(scheduleRects, 24);
      return;
    }
    if (hostCanvasState) {
      if (action === "in") hostCanvasState.scale = Math.min(4, hostCanvasState.scale * 1.25);
      else if (action === "out") hostCanvasState.scale = Math.max(0.08, hostCanvasState.scale / 1.25);
      else if (action === "100" || action === "fit") { hostCanvasState.scale = 1; hostCanvasState.x = 64; hostCanvasState.y = 64; }
      else if (action === "set" && typeof scale === "number") hostCanvasState.scale = Math.min(4, Math.max(0.08, scale));
      hostCanvasState.render();
    }
  };

  // Support Claude Design's in-page Tweaks postMessage protocol as well as window.__aegisTweaks
  window.__aegisTweaks = {
    register(defaults, onUpdate) {
      editModeState = { available: true, values: Object.assign({}, defaults || {}) };
      window.__aegisOnTweaksUpdate = onUpdate;
      scheduleSnapshot();
    },
    set(values) {
      editModeState = { available: true, values: Object.assign({}, editModeState.values, values || {}) };
      post({ type: "editmode_change", values: editModeState.values });
    },
  };

  window.addEventListener("message", (event) => {
    const data = event.data;
    if (!data || typeof data !== "object") return;
    // In-page Claude-Design style tweaks messages posted to window
    if (data.type === "__edit_mode_available") {
      editModeState = { available: true, values: Object.assign({}, editModeState.values, data.defaults || data.values || {}) };
      scheduleSnapshot();
      return;
    }
    if (data.type === "__edit_mode_set_keys" && data.values) {
      editModeState = { available: true, values: Object.assign({}, editModeState.values, data.values) };
      post({ type: "editmode_change", values: editModeState.values });
      return;
    }
    if (event.source !== window.parent || data.source !== PARENT_SOURCE) return;

    if (data.type === "reload") {
      location.reload();
      return;
    }
    const resolvePalette = (t) => {
      if (!t || typeof t !== "object") return CLAUDE_CANVAS_LIGHT;
      if (t.dark === true) return CLAUDE_CANVAS_DARK;
      if (t.dark === false) return CLAUDE_CANVAS_LIGHT;
      return Object.assign({}, CLAUDE_CANVAS_LIGHT, t);
    };
    if (data.type === "studio-init") {
      studioConnected = true;
      if (data.mode) mode = data.mode;
      if (data.theme) studioTheme = resolvePalette(data.theme);
      if (Array.isArray(data.pins)) trackedPins = data.pins;
      updateStudioCursorStyle();
      void scanScriptTweaksOnce();
      sendSnapshot();
      return;
    }
    if (data.type === "set-theme" && data.theme) {
      studioConnected = true;
      studioTheme = resolvePalette(data.theme);
      updateStudioCursorStyle();
      return;
    }
    if (data.type === "set-mode") {
      studioConnected = true;
      mode = data.mode || "interact";
      if (data.theme) studioTheme = resolvePalette(data.theme);
      if (mode === "interact") {
        hoveredSelector = null;
        post({ type: "hover", element: null });
      }
      updateStudioCursorStyle();
      scheduleRects();
      return;
    }
    if (data.type === "set-pins") {
      trackedPins = Array.isArray(data.pins) ? data.pins : [];
      scheduleRects();
      return;
    }
    if (data.type === "mask-selector") {
      applyMask(data.selector || null);
      return;
    }
    if (data.type === "select-selector") {
      selectedSelector = data.selector || null;
      const el = selectedSelector ? resolveSelector(selectedSelector) : null;
      post({ type: "select", element: el ? describeElement(el) : null, intent: "select" });
      scheduleRects();
      return;
    }
    if (data.type === "focus-artboard" && data.selector) {
      const target = resolveSelector(data.selector);
      if (target) {
        const dcRoot = document.querySelector(".dc-root");
        if (dcRoot) {
          const rootRect = dcRoot.getBoundingClientRect();
          const r = target.getBoundingClientRect();
          const dx = (rootRect.left + rootRect.width / 2) - (r.left + r.width / 2);
          const dy = (rootRect.top + rootRect.height / 2) - (r.top + r.height / 2);
          dcRoot.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaX: -dx, deltaY: -dy }));
        } else {
          target.scrollIntoView({ behavior: "smooth", block: "center" });
        }
        selectedSelector = data.selector;
        post({ type: "select", element: describeElement(target), intent: "select" });
        setTimeout(scheduleRects, 60);
      }
      return;
    }
    if (data.type === "canvas-zoom") {
      runCanvasZoom(data.action, data.scale);
      return;
    }
    if (data.type === "preview-override" && data.selector) {
      const current = readOverridesMap();
      if (data.reset) {
        delete current[data.selector];
      } else if (data.styles && typeof data.styles === "object") {
        const next = Object.assign({}, current[data.selector] || {});
        for (const [k, v] of Object.entries(data.styles)) {
          if (!v) delete next[k];
          else next[k] = String(v).replace(/\\s*!important\\s*$/i, "").trim();
        }
        if (Object.keys(next).length) current[data.selector] = next;
        else delete current[data.selector];
      }
      writeOverridesMap(current);
      const el = resolveSelector(data.selector);
      if (el && selectedSelector === data.selector) {
        post({ type: "select", element: describeElement(el), intent: "select" });
      }
      scheduleRects();
      return;
    }
    if (data.type === "preview-text" && data.selector && typeof data.text === "string") {
      const el = resolveSelector(data.selector);
      if (el) {
        el.textContent = data.text;
        if (selectedSelector === data.selector) {
          post({ type: "select", element: describeElement(el), intent: "select" });
        }
        scheduleRects();
      }
      return;
    }
    if (data.type === "set-tweaks") {
      if (data.cssVars && typeof data.cssVars === "object" && document.documentElement) {
        for (const [k, v] of Object.entries(data.cssVars)) {
          if (k.startsWith("--") && typeof v === "string") {
            document.documentElement.style.setProperty(k, v);
          }
        }
      }
      if (data.editModeValues && typeof data.editModeValues === "object") {
        editModeState = { available: true, values: Object.assign({}, editModeState.values, data.editModeValues) };
        if (typeof window.__aegisOnTweaksUpdate === "function") {
          try { window.__aegisOnTweaksUpdate(editModeState.values); } catch (e) {}
        }
        window.dispatchEvent(new CustomEvent("aegis:tweaks", { detail: editModeState.values }));
      }
      scheduleSnapshot();
    }
  });

  window.__aegisHost = { errors, describeElement, readArtboards, buildLayerTree, readCssVars };

  window.addEventListener("load", () => {
    void scanScriptTweaksOnce();
    sendSnapshot();
    if (document.body) {
      const mo = new MutationObserver(() => {
        scheduleSnapshot();
      });
      mo.observe(document.body, { childList: true, subtree: true });
    }
  });
})();`;
