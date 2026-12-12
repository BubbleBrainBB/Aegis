import {
  defaultTreeAdapter,
  html as parse5Html,
  parse,
  parseFragment,
  serialize,
  serializeOuter,
  type DefaultTreeAdapterMap,
} from "parse5";

type Element = DefaultTreeAdapterMap["element"];
const omitted = new Set([
  "br",
  "head",
  "style",
  "script",
  "title",
  "meta",
  "link",
]);
export const layerIdAttribute = "data-aegis-node-id";
export interface DesignLayer {
  id: string;
  tag: string;
  name: string;
  /** The name was given (data-aegis-layer-name), not derived from the tag and text. */
  named: boolean;
  text: string;
  textEditable: boolean;
  /**
   * The layer's own words when it also holds other layers, as in
   * `<p>Label <span>hint</span></p>`: one run of text directly in it, which
   * can be edited without touching the layers beside it.
   */
  ownText?: string;
  hidden: boolean;
  locked: boolean;
  styles: Record<string, string>;
  children: DesignLayer[];
}
export const editableLayerStyles = [
  "width",
  "height",
  "position",
  "left",
  "top",
  "padding",
  "margin",
  "display",
  "gap",
  "flex-direction",
  "justify-content",
  "align-items",
  "align-self",
  "font-family",
  "font-size",
  "font-weight",
  "line-height",
  "letter-spacing",
  "text-align",
  "color",
  "background-color",
  "opacity",
  "border-radius",
  "border",
  "box-shadow",
] as const;
export type LayerEdit =
  | { type: "name"; value: string }
  | { type: "text"; value: string }
  /** Replaces the layer's one run of own text, keeping the layers inside it. */
  | { type: "own-text"; value: string }
  | { type: "hidden" | "locked"; value: boolean }
  | { type: "remove" | "duplicate" | "up" | "down" };
const attr = (e: Element, key: string) =>
  e.attrs.find((a) => a.name === key)?.value;
const set = (e: Element, key: string, value: string) => {
  const a = e.attrs.find((a) => a.name === key);
  if (a) a.value = value;
  else e.attrs.push({ name: key, value });
};
/** A document's layers, in document order. */
function layerElements(doc: DefaultTreeAdapterMap["document"]): Element[] {
  const elements: Element[] = [];
  function walk(parent: DefaultTreeAdapterMap["parentNode"]) {
    for (const node of parent.childNodes) {
      if (!("tagName" in node) || omitted.has(node.tagName)) continue;
      if (node.tagName !== "html" && node.tagName !== "body")
        elements.push(node);
      walk(node);
    }
  }
  walk(doc);
  return elements;
}
function documentModel(html: string, keepFree?: Iterable<string>) {
  const doc = parse(html);
  const elements = layerElements(doc);
  const reserved = new Set(
    elements.map((e) => attr(e, layerIdAttribute)).filter(Boolean),
  );
  // Ids that mean another layer to someone (a layer of the board being replaced, one the
  // user deleted): a layer that comes without an id is never numbered onto one of them.
  for (const id of keepFree ?? []) reserved.add(id);
  const seen = new Set<string>();
  let next = 1;
  for (const e of elements) {
    let id = attr(e, layerIdAttribute);
    if (!id || id.length > 200 || seen.has(id)) {
      do {
        id = `aegis-layer-${next++}`;
      } while (reserved.has(id));
      set(e, layerIdAttribute, id);
      reserved.add(id);
    }
    seen.add(id);
  }
  return { doc, elements };
}
export function normalizeDesignLayers(html: string, keepFree?: Iterable<string>): string {
  return serialize(documentModel(html, keepFree).doc);
}
/** Attributes that say which layer an element is: what it shows, holds or points to. Never ones edited by hand on the canvas. */
const IDENTITY_ATTRS = ["id", "class", "src", "alt", "href", "type", "name", "placeholder", "value", "for", "role", "aria-label", "title", "component", "data-aegis-asset"];
/** A layer's identifying attributes, in a fixed order ("" when it has none). */
export function identityAttrs(e: Element): string {
  return IDENTITY_ATTRS.flatMap((name) => {
    const value = attr(e, name)?.trim();
    return value ? [`${name}=${value}`] : [];
  }).join("\u0002");
}
/** What a layer reads like: its tag, identifying attributes and words. */
const layerPrint = (e: Element) => [e.tagName, identityAttrs(e), textOf(e).replace(/\s+/g, " ").trim()].join("\u0001");
/** Whether anything tells this layer from others of its tag (a bare <input> or <div> reads like any other). */
const telling = (e: Element) => !!identityAttrs(e) || !!textOf(e).trim();

/**
 * Markup that arrives with layers that have no id (an agent's rewrite), given
 * the ids those layers had on the saved board where that can be told, before
 * the rest are numbered. What points at a layer by id (`anchored`: the layers
 * comments are on) must stay on that layer or on none, never move to another.
 *
 * - An anchored layer goes with the one layer that reads exactly like it (tag,
 *   identifying attributes and words), wherever that is now, when the saved
 *   board has just one such layer too and something tells it apart at all.
 * - The same tree (`byPlace`: the same tags, nested the same way, in the same
 *   order): a layer that reads exactly like one saved layer is that layer
 *   (two that changed places); any other gets the id of the layer in its
 *   place, unless it reads like another saved layer. This is an agent sending
 *   its markup again with a change in it.
 *
 * An anchored id that finds no layer this way is left to nobody: the caller
 * keeps it out of the numbering (`normalizeDesignLayers`' `keepFree`).
 * Layers that came with an id keep it and are never given another.
 */
export function carryLayerIds(saved: string, incoming: string, anchored: Iterable<string>, byPlace = true): string {
  const before = layerElements(parse(saved));
  const doc = parse(incoming);
  const after = layerElements(doc);
  const idOf = (e: Element) => attr(e, layerIdAttribute);
  const used = new Set(after.map(idOf).filter(Boolean));
  const give = (e: Element, id: string | undefined) => {
    if (!id || idOf(e) || used.has(id)) return false;
    set(e, layerIdAttribute, id);
    used.add(id);
    return true;
  };
  const depth = (e: Element) => {
    let n = 0;
    for (let p = e.parentNode; p && "tagName" in p; p = p.parentNode) n++;
    return n;
  };
  const shape = (elements: Element[]) => elements.map((e) => `${depth(e)}${e.tagName}`).join("\u0001");
  const same = byPlace && before.length === after.length && shape(before) === shape(after);
  const printsBefore = before.map(layerPrint);
  const printsAfter = after.map(layerPrint);
  const count = (prints: string[]) => prints.reduce((m, p) => m.set(p, (m.get(p) ?? 0) + 1), new Map<string, number>());
  const savedCount = count(printsBefore);
  const bareCount = count(printsAfter.filter((_, i) => !idOf(after[i])));
  /** The saved layer this one is, by reading alone: only when each side has just one that reads so, and it tells. */
  const twinOf = (i: number) =>
    telling(after[i]) && savedCount.get(printsAfter[i]) === 1 && bareCount.get(printsAfter[i]) === 1 ? before[printsBefore.indexOf(printsAfter[i])] : undefined;

  const place = new Map(before.map((e, i) => [idOf(e), i]));
  for (const id of new Set(anchored)) {
    const i = place.get(id);
    if (i === undefined || used.has(id) || !telling(before[i]) || savedCount.get(printsBefore[i]) !== 1 || bareCount.get(printsBefore[i]) !== 1) continue;
    const j = printsAfter.findIndex((p, k) => p === printsBefore[i] && !idOf(after[k]));
    give(after[j], id);
  }
  if (same) {
    after.forEach((e, i) => {
      const twin = twinOf(i);
      if (twin) give(e, idOf(twin));
    });
    after.forEach((e, i) => {
      if (idOf(e)) return;
      // Reads like another saved layer (one that is gone, or changed places with it): not the layer that was here.
      const another = telling(e) && printsAfter[i] !== printsBefore[i] && (savedCount.get(printsAfter[i]) ?? 0) > 0;
      if (!another) give(e, idOf(before[i]));
    });
  }
  return serialize(doc);
}

/**
 * An agent's markup that gives one id to several elements, as when it copies
 * a layer's markup to make another: the element that reads exactly like the
 * saved layer with that id keeps it, the others come without an id. When it
 * cannot be told which one that is, none of them keeps it. Ids the saved
 * board does not have are left as they are (the first element keeps it).
 */
export function settleRepeatedIds(saved: string, incoming: string): string {
  const doc = parse(incoming);
  const groups = new Map<string, Element[]>();
  for (const e of layerElements(doc)) {
    const id = attr(e, layerIdAttribute);
    if (id) groups.set(id, [...(groups.get(id) ?? []), e]);
  }
  const repeated = [...groups].filter(([, group]) => group.length > 1);
  if (!repeated.length) return incoming;
  const savedLayers = new Map(layerElements(parse(saved)).map((e) => [attr(e, layerIdAttribute), e]));
  for (const [id, group] of repeated) {
    const was = savedLayers.get(id);
    if (!was) continue;
    const looks = layerPrint(was);
    const like = group.filter((e) => layerPrint(e) === looks);
    const keeper = like.length === 1 ? like[0] : undefined;
    for (const e of group) if (e !== keeper) e.attrs = e.attrs.filter((a) => a.name !== layerIdAttribute);
  }
  return serialize(doc);
}
const TEXTLESS = ["img", "input", "hr", "br", "svg", "path"];
/** The text nodes directly in an element that show something. */
const textRuns = (e: Element) =>
  e.childNodes.filter((n): n is DefaultTreeAdapterMap["textNode"] => n.nodeName === "#text" && "value" in n && !!n.value.trim());
function textOf(e: Element): string {
  return e.childNodes
    .map((n) =>
      n.nodeName === "#text" && "value" in n
        ? n.value
        : "tagName" in n
          ? n.tagName === "br"
            ? "\n"
            : textOf(n)
          : "",
    )
    .join("");
}
// Inline styles are displayed using Chromium's CSS parser in the inspector.
export function readDesignLayers(html: string): DesignLayer[] {
  const { elements } = documentModel(html);
  const models = new Map<Element, DesignLayer>();
  const roots: DesignLayer[] = [];
  for (const e of elements) {
    const text = textOf(e).trim();
    const leaf = !e.childNodes.some((n) => "tagName" in n && n.tagName !== "br");
    const runs = leaf || TEXTLESS.includes(e.tagName) || e.tagName === "aegis-use" ? [] : textRuns(e);
    const node: DesignLayer = {
      id: attr(e, layerIdAttribute)!,
      tag: e.tagName,
      name:
        attr(e, "data-aegis-layer-name") ||
        attr(e, "aria-label") ||
        (e.tagName === "aegis-use" && attr(e, "component")) ||
        e.tagName + (text ? " · " + text.slice(0, 42) : ""),
      named: !!attr(e, "data-aegis-layer-name"),
      text,
      textEditable: leaf && !TEXTLESS.includes(e.tagName),
      ...(runs.length === 1 ? { ownText: runs[0].value.replace(/\s+/g, " ").trim() } : {}),
      hidden: attr(e, "data-aegis-hidden") === "true",
      locked: attr(e, "data-aegis-locked") === "true",
      styles: { cssText: attr(e, "style") || "" },
      children: [],
    };
    models.set(e, node);
    const parent = models.get(e.parentNode as Element);
    (parent?.children ?? roots).push(node);
  }
  return roots;
}
function assertUnlocked(node: Element, allowOwnLock = false) {
  for (
    let e: Element | undefined = node;
    e && "attrs" in e;
    e = e.parentNode as Element
  ) {
    if (
      attr(e, "data-aegis-locked") === "true" &&
      !(e === node && allowOwnLock)
    )
      throw new Error("Unlock this layer or its parent before editing.");
  }
}
function cloneLayer(node: Element): Element {
  const clone: Element = {
    ...node,
    attrs: node.attrs
      .filter((a) => a.name !== layerIdAttribute && a.name !== "id")
      .map((a) => ({ ...a })),
    childNodes: [],
  };
  clone.childNodes = node.childNodes.map((child) => {
    const next = "tagName" in child ? cloneLayer(child) : { ...child };
    next.parentNode = clone;
    return next;
  });
  return clone;
}
export function editDesignLayer(
  html: string,
  nodeId: string,
  edit: LayerEdit,
): string {
  const { doc, elements } = documentModel(html);
  const node = elements.find((e) => attr(e, layerIdAttribute) === nodeId);
  if (!node) throw new Error("Layer no longer exists. Select a current layer.");
  assertUnlocked(node, edit.type === "locked");
  if (edit.type === "name")
    set(node, "data-aegis-layer-name", edit.value.trim().slice(0, 160));
  if (edit.type === "hidden" || edit.type === "locked")
    set(node, `data-aegis-${edit.type}`, String(edit.value));
  if (edit.type === "text") {
    if (node.childNodes.some((n) => "tagName" in n && n.tagName !== "br"))
      throw new Error(
        "Select a text layer; replacing a group would remove its children.",
      );
    node.childNodes = [];
    edit.value.split("\n").forEach((value, index) => {
      if (index)
        node.childNodes.push({
          nodeName: "br",
          tagName: "br",
          namespaceURI: node.namespaceURI,
          attrs: [],
          childNodes: [],
          parentNode: node,
        });
      node.childNodes.push({ nodeName: "#text", value, parentNode: node });
    });
  }
  if (edit.type === "own-text") {
    const runs = textRuns(node);
    if (runs.length !== 1) throw new Error("This layer has no single text of its own to edit.");
    // The space around the run separates it from the layers beside it: keep it.
    const [lead, tail] = [/^\s*/.exec(runs[0].value)![0], /\s*$/.exec(runs[0].value)![0]];
    const value = edit.value.replace(/\s*\n\s*/g, " ").trim();
    runs[0].value = value ? lead + value + tail : "";
  }
  const siblings = node.parentNode!.childNodes;
  const index = siblings.indexOf(node);
  if (edit.type === "remove") siblings.splice(index, 1);
  if (edit.type === "up" || edit.type === "down") {
    const offset = edit.type === "up" ? -1 : 1;
    let target = index + offset;
    while (
      target >= 0 &&
      target < siblings.length &&
      !("tagName" in siblings[target])
    )
      target += offset;
    if (target >= 0 && target < siblings.length)
      [siblings[index], siblings[target]] = [siblings[target], siblings[index]];
  }
  if (edit.type === "duplicate") {
    const clone = cloneLayer(node);
    const next = freshIds(elements);
    eachElement(clone, (e) => {
      if (!omitted.has(e.tagName)) set(e, layerIdAttribute, next());
    });
    clone.parentNode = node.parentNode;
    siblings.splice(index + 1, 0, clone);
  }
  return normalizeDesignLayers(serialize(doc));
}
export function replaceDesignLayerStyle(
  html: string,
  nodeId: string,
  cssText: string,
): string {
  const { doc, elements } = documentModel(html);
  const node = elements.find((e) => attr(e, layerIdAttribute) === nodeId);
  if (!node) throw new Error("Layer no longer exists.");
  assertUnlocked(node);
  set(node, "style", cssText);
  return serialize(doc);
}

export function findDesignLayer(
  nodes: DesignLayer[],
  id?: string,
): DesignLayer | undefined {
  for (const n of nodes) {
    if (n.id === id) return n;
    const nested = findDesignLayer(n.children, id);
    if (nested) return nested;
  }
}
/** Ancestors of a layer, outermost first (excluding the layer itself). */
export function designLayerPath(
  nodes: DesignLayer[],
  id: string,
  path: DesignLayer[] = [],
): DesignLayer[] | undefined {
  for (const n of nodes) {
    if (n.id === id) return path;
    const found = designLayerPath(n.children, id, [...path, n]);
    if (found) return found;
  }
}
export function readBoardBackground(html: string) {
  const body = bodyOf(parse(html));
  const style = (body && attr(body, "style")) || "";
  return /(?:^|;)\s*background(?:-color)?\s*:\s*([^;!]+)/i
    .exec(style)?.[1]
    ?.trim();
}
/** Sets the board's page background on <body>, keeping other inline styles. */
export function setBoardBackground(html: string, color: string) {
  const doc = parse(html);
  const body = bodyOf(doc);
  if (!body) throw new Error("Board has no body.");
  const rest = (attr(body, "style") || "")
    .split(";")
    .map((d) => d.trim())
    .filter((d) => d && !/^background(-color)?\s*:/i.test(d));
  if (color.trim()) rest.push(`background: ${color.trim()}`);
  set(body, "style", rest.join("; "));
  return serialize(doc);
}
function bodyOf(doc: DefaultTreeAdapterMap["document"]) {
  const html = doc.childNodes.find(
    (n): n is Element => "tagName" in n && n.tagName === "html",
  );
  return html?.childNodes.find(
    (n): n is Element => "tagName" in n && n.tagName === "body",
  );
}

/**
 * Moves a layer to `index` among the element children of `parentId` (counted
 * without the moved layer). Used for drag-to-reorder and moving into another
 * auto layout container; locks on the layer and the target are respected.
 */
export function moveDesignLayer(
  html: string,
  nodeId: string,
  parentId: string,
  index: number,
): string {
  const { doc, elements } = documentModel(html);
  const node = elements.find((e) => attr(e, layerIdAttribute) === nodeId);
  const parent = elements.find((e) => attr(e, layerIdAttribute) === parentId);
  if (!node || !parent) throw new Error("Layer no longer exists.");
  assertUnlocked(node);
  assertUnlocked(parent);
  for (let p: Element | undefined = parent; p && "attrs" in p; p = p.parentNode as Element)
    if (p === node) throw new Error("A layer cannot move into itself.");
  const from = node.parentNode!.childNodes;
  from.splice(from.indexOf(node), 1);
  const siblings = parent.childNodes.filter(
    (n): n is Element => "tagName" in n && !omitted.has(n.tagName),
  );
  const target = siblings[Math.max(0, Math.min(index, siblings.length))];
  node.parentNode = parent;
  if (target) parent.childNodes.splice(parent.childNodes.indexOf(target), 0, node);
  else {
    // After the last layer, before trailing text such as whitespace.
    const last = siblings.at(-1);
    parent.childNodes.splice(last ? parent.childNodes.indexOf(last) + 1 : parent.childNodes.length, 0, node);
  }
  return serialize(doc);
}

/**
 * Inserts a new empty layer at `index` among the element children of
 * `parentId` (the page body without one), for the Text and Frame tools.
 * Text goes in through the text edit so line breaks match in-place editing.
 */
export function insertDesignLayer(
  html: string,
  parentId: string | undefined,
  index: number,
  layer: { tag: string; text?: string; style?: string; name?: string; attrs?: Record<string, string> },
): { html: string; nodeId: string } {
  if (!/^[a-z][a-z0-9]*$/.test(layer.tag) || omitted.has(layer.tag))
    throw new Error("This kind of layer cannot be inserted.");
  const { doc, elements } = documentModel(html);
  const parent = parentId
    ? elements.find((e) => attr(e, layerIdAttribute) === parentId)
    : bodyOf(doc);
  if (!parent) throw new Error("Layer no longer exists.");
  if (parentId) assertUnlocked(parent);
  const nodeId = freshIds(elements)();
  const node = defaultTreeAdapter.createElement(layer.tag, parse5Html.NS.HTML, [
    { name: layerIdAttribute, value: nodeId },
    ...(layer.name ? [{ name: "data-aegis-layer-name", value: layer.name }] : []),
    ...(layer.style ? [{ name: "style", value: layer.style }] : []),
    // A few plain attributes (an image's src and alt); the sanitizer still decides what stays.
    ...Object.entries(layer.attrs ?? {})
      .filter(([name]) => ["src", "alt", "title"].includes(name))
      .map(([name, value]) => ({ name, value })),
  ]);
  const siblings = parent.childNodes.filter(
    (c): c is Element => "tagName" in c && !omitted.has(c.tagName),
  );
  const target = siblings[Math.max(0, Math.min(index, siblings.length))];
  node.parentNode = parent;
  if (target) parent.childNodes.splice(parent.childNodes.indexOf(target), 0, node);
  else {
    const last = siblings.at(-1);
    parent.childNodes.splice(last ? parent.childNodes.indexOf(last) + 1 : parent.childNodes.length, 0, node);
  }
  const out = serialize(doc);
  const next = layer.text ? editDesignLayer(out, nodeId, { type: "text", value: layer.text }) : out;
  // HTML parsing rewrites invalid nesting (a div in a p, a row outside its table);
  // refuse instead of saving a tree that moved the layer or added stray ones.
  const check = documentModel(next);
  const placed = check.elements.find((e) => attr(e, layerIdAttribute) === nodeId);
  const parentNode = placed?.parentNode as Element | undefined;
  const inPlace = parentId
    ? !!parentNode && "tagName" in parentNode && attr(parentNode, layerIdAttribute) === parentId
    : !!parentNode && "tagName" in parentNode && parentNode.tagName === "body";
  if (!inPlace || check.elements.length !== elements.length + 1)
    throw new Error("A layer can't be added here. Try the space beside it.");
  return { html: next, nodeId };
}

// ── Auto layout ────────────────────────────────────────────────────────────

export type AutoLayoutKind = "row" | "column" | "grid";
type Box = { x: number; y: number; width: number; height: number };

/**
 * How laid-out children read: a row when their centers spread wider than
 * tall, else a column; for a grid, rows group children that overlap
 * vertically and the longest row gives the column count.
 */
export function inferAutoLayout(rects: Box[]): { direction: "row" | "column"; columns: number } {
  if (rects.length < 2) return { direction: "column", columns: 1 };
  const cx = rects.map((r) => r.x + r.width / 2);
  const cy = rects.map((r) => r.y + r.height / 2);
  const spread = (v: number[]) => Math.max(...v) - Math.min(...v);
  const direction = spread(cx) > spread(cy) ? "row" : "column";
  const rows: Box[][] = [];
  for (const r of [...rects].sort((a, b) => a.y - b.y)) {
    const row = rows.find((group) => group.some((o) => Math.min(o.y + o.height, r.y + r.height) - Math.max(o.y, r.y) > 0));
    if (row) row.push(r);
    else rows.push([r]);
  }
  return { direction, columns: Math.max(...rows.map((row) => row.length)) };
}

/** Inline declarations in order, with their !important flags. */
function declarations(css: string): [string, string][] {
  return css
    .split(";")
    .map((d) => d.trim())
    .filter(Boolean)
    .map((d) => {
      const at = d.indexOf(":");
      return at > 0 ? ([d.slice(0, at).trim().toLowerCase(), d.slice(at + 1).trim()] as [string, string]) : null;
    })
    .filter((d): d is [string, string] => !!d);
}
const cssText = (decls: [string, string][]) => decls.map(([k, v]) => `${k}: ${v}`).join("; ");
const POSITION_PROPS = ["position", "left", "top", "right", "bottom", "inset", "z-index"];
const LAYOUT_PROPS = ["display", "flex-direction", "flex-wrap", "grid-template-columns", "grid-template-rows"];

function layoutDeclarations(kind: AutoLayoutKind, columns: number, keepGap: string | undefined): [string, string][] {
  const important = (v: string) => `${v} !important`;
  return [
    ["display", important(kind === "grid" ? "grid" : "flex")],
    ...(kind === "grid"
      ? ([["grid-template-columns", important(`repeat(${Math.max(1, Math.min(12, columns))}, minmax(0, 1fr))`)]] as [string, string][])
      : ([["flex-direction", important(kind)]] as [string, string][])),
    ["gap", keepGap ?? important("12px")],
  ];
}

/**
 * Makes a layer lay out its children: flex in a row or column, or a grid of
 * `columns`. Keeps an existing gap (else 12px) and drops the children's own
 * inline positioning, so they follow the layout. A re-layout: what classes
 * position stays, sizes are kept, and the result is one undoable change.
 */
export function setAutoLayout(html: string, nodeId: string, layout: { kind: AutoLayoutKind; columns?: number }): string {
  const { doc, elements } = documentModel(html);
  const node = elements.find((e) => attr(e, layerIdAttribute) === nodeId);
  if (!node) throw new Error("Layer no longer exists.");
  assertUnlocked(node);
  const own = declarations(attr(node, "style") || "");
  const gap = own.find(([k]) => k === "gap")?.[1];
  const rest = own.filter(([k]) => !LAYOUT_PROPS.includes(k) && k !== "gap");
  set(node, "style", cssText([...rest, ...layoutDeclarations(layout.kind, layout.columns ?? 2, gap)]));
  for (const child of node.childNodes) {
    if (!("tagName" in child) || omitted.has(child.tagName)) continue;
    const decls = declarations(attr(child, "style") || "");
    const kept = decls.filter(([k]) => !POSITION_PROPS.includes(k));
    if (kept.length !== decls.length) set(child, "style", cssText(kept));
  }
  return serialize(doc);
}

/**
 * Wraps a layer in a new auto layout container (named "Auto layout") at its
 * place. The layer's own inline positioning moves to the container.
 */
export function wrapInAutoLayout(
  html: string,
  nodeId: string,
  layout: { kind: AutoLayoutKind; columns?: number },
): { html: string; nodeId: string } {
  const { doc, elements } = documentModel(html);
  const node = elements.find((e) => attr(e, layerIdAttribute) === nodeId);
  if (!node) throw new Error("Layer no longer exists.");
  assertUnlocked(node);
  const parent = node.parentNode as Element;
  if (!parent || !("tagName" in parent)) throw new Error("This layer can't be wrapped.");
  const wrapperId = freshIds(elements)();
  const decls = declarations(attr(node, "style") || "");
  const positioned = decls.filter(([k]) => POSITION_PROPS.includes(k));
  const wrapper = defaultTreeAdapter.createElement("div", parse5Html.NS.HTML, [
    { name: layerIdAttribute, value: wrapperId },
    { name: "data-aegis-layer-name", value: "Auto layout" },
    { name: "style", value: cssText([...positioned, ...layoutDeclarations(layout.kind, layout.columns ?? 2, undefined)]) },
  ]);
  if (positioned.length) set(node, "style", cssText(decls.filter(([k]) => !POSITION_PROPS.includes(k))));
  const siblings = parent.childNodes;
  siblings.splice(siblings.indexOf(node), 1, wrapper);
  wrapper.parentNode = parent;
  wrapper.childNodes.push(node);
  node.parentNode = wrapper;
  const out = serialize(doc);
  // Parsing must keep the wrapper where it was put (no div inside a p): the
  // layer stays in the wrapper, and the wrapper in the layer's old parent.
  const parentId = attr(parent, layerIdAttribute);
  const reparsed = documentModel(out).elements;
  const placedIn = reparsed.find((e) => attr(e, layerIdAttribute) === nodeId)?.parentNode as Element | undefined;
  const wrapperIn = reparsed.find((e) => attr(e, layerIdAttribute) === wrapperId)?.parentNode as Element | undefined;
  const sameParent = parentId
    ? !!wrapperIn && "tagName" in wrapperIn && attr(wrapperIn, layerIdAttribute) === parentId
    : !!wrapperIn && "tagName" in wrapperIn && wrapperIn.tagName === parent.tagName;
  if (!placedIn || !("tagName" in placedIn) || attr(placedIn, layerIdAttribute) !== wrapperId || !sameParent)
    throw new Error("This layer can't be wrapped here.");
  return { html: out, nodeId: wrapperId };
}

// ── One layer's markup (quick edits) ───────────────────────────────────────

/** A layer's own HTML (the element and everything inside it). */
export function readLayerHtml(html: string, nodeId: string): string {
  const { elements } = documentModel(html);
  const node = elements.find((e) => attr(e, layerIdAttribute) === nodeId);
  if (!node) throw new Error("Layer no longer exists.");
  return serializeOuter(node);
}

/**
 * Replaces a layer with new markup for it: exactly one root element, which
 * keeps the layer's id (so selection, comments and history still point at
 * it). Refuses several roots, locked layers, and markup that HTML would move
 * elsewhere (a div inside a p).
 */
export function replaceLayerHtml(html: string, nodeId: string, fragment: string): string {
  const { doc, elements } = documentModel(html);
  const node = elements.find((e) => attr(e, layerIdAttribute) === nodeId);
  if (!node) throw new Error("Layer no longer exists.");
  assertUnlocked(node);
  const parent = node.parentNode as Element;
  const parsed = parseFragment(parent, fragment, {});
  const roots = parsed.childNodes.filter((n): n is Element => "tagName" in n);
  const strayText = parsed.childNodes.some((n) => n.nodeName === "#text" && "value" in n && n.value.trim());
  if (roots.length !== 1 || strayText) throw new Error("The edit must be exactly one element.");
  const root = roots[0];
  set(root, layerIdAttribute, nodeId);
  // Layers the edit brings in are new: ids of their own, like any layer made on the canvas.
  const next = freshIds(elements);
  eachElement(root, (e) => {
    if (e !== root && !omitted.has(e.tagName) && !attr(e, layerIdAttribute)) set(e, layerIdAttribute, next());
  });
  const siblings = parent.childNodes;
  siblings.splice(siblings.indexOf(node), 1, root);
  root.parentNode = parent;
  const out = normalizeDesignLayers(serialize(doc));
  // HTML parsing must keep it where it was (no div inside a p): same tag, same parent.
  const parentId = attr(parent, layerIdAttribute);
  const placed = documentModel(out).elements.find((e) => attr(e, layerIdAttribute) === nodeId);
  const placedIn = placed?.parentNode as Element | undefined;
  const sameParent = parentId
    ? !!placedIn && "tagName" in placedIn && attr(placedIn, layerIdAttribute) === parentId
    : !!placedIn && "tagName" in placedIn && placedIn.tagName === parent.tagName;
  if (!placed || placed.tagName !== root.tagName || !sameParent) throw new Error("That markup can't go here.");
  return out;
}

// ── Several layers at once: remove, duplicate, reparent, group, copy and paste ──

const elementKids = (parent: DefaultTreeAdapterMap["parentNode"]) =>
  parent.childNodes.filter((n): n is Element => "tagName" in n && !omitted.has(n.tagName));
const byId = (elements: Element[], id: string) => elements.find((e) => attr(e, layerIdAttribute) === id);
const within = (node: Element, ancestor: Element) => {
  for (let p = node.parentNode as Element | undefined; p && "attrs" in p; p = p.parentNode as Element)
    if (p === ancestor) return true;
  return false;
};
/** The named layers in document order, without those inside another of them. */
function topLayers(elements: Element[], ids: readonly string[]): Element[] {
  const wanted = new Set(ids);
  const found = elements.filter((e) => wanted.has(attr(e, layerIdAttribute)!));
  if (found.length !== wanted.size) throw new Error("Layer no longer exists. Select a current layer.");
  return found.filter((e) => !found.some((other) => other !== e && within(e, other)));
}
const UNIQUE_ID = /^aegis-layer-h[a-z0-9]{8}$/;
/**
 * Whether a layer id is one made for a new layer on the canvas: an id that no
 * other layer has ever had. Numbered ids (`aegis-layer-7`, given to markup
 * that arrives without ids) can come round again once their layer is gone.
 */
export const isUniqueLayerId = (id: string) => UNIQUE_ID.test(id);
/**
 * Ids for layers made on the canvas (inserted, duplicated, pasted, grouped,
 * wrapped): never a number, so never the id of a layer that was deleted.
 * What points at a layer by id (a comment, the record of hand edits, an
 * agent's earlier markup) then never finds another layer under it.
 */
function freshIds(elements: Element[]) {
  const taken = new Set(elements.map((e) => attr(e, layerIdAttribute)));
  const letters = "abcdefghijklmnopqrstuvwxyz0123456789";
  return () => {
    let id = "";
    do {
      const bytes = globalThis.crypto.getRandomValues(new Uint8Array(8));
      id = "aegis-layer-h" + Array.from(bytes, (b) => letters[b % letters.length]).join("");
    } while (taken.has(id));
    taken.add(id);
    return id;
  };
}
function eachElement(root: Element, visit: (e: Element) => void) {
  visit(root);
  for (const child of root.childNodes) if ("tagName" in child) eachElement(child, visit);
}
function placeAt(parent: DefaultTreeAdapterMap["parentNode"], index: number, nodes: Element[]) {
  const siblings = elementKids(parent);
  const target = siblings[Math.max(0, Math.min(index, siblings.length))];
  // Before the layer now at `index`; past the end, after the last layer (before trailing text).
  const last = siblings.at(-1);
  let at = target ? parent.childNodes.indexOf(target) : last ? parent.childNodes.indexOf(last) + 1 : parent.childNodes.length;
  for (const node of nodes) {
    node.parentNode = parent;
    parent.childNodes.splice(at++, 0, node);
  }
}
/** The parent's layer id, or null for the page body. */
const parentKey = (e: Element | undefined) => {
  const p = e?.parentNode as Element | undefined;
  return p && "tagName" in p ? (p.tagName === "body" ? null : attr(p, layerIdAttribute) ?? undefined) : undefined;
};
/**
 * HTML parsing rewrites invalid nesting (a div in a p, a row outside its
 * table). After an edit every layer must still be where it was put, and no
 * layer may have appeared or vanished; otherwise the edit is refused.
 */
function assertPlaced(html: string, expected: number, placed: { id: string; parentId: string | null }[], message: string) {
  const { elements } = documentModel(html);
  if (elements.length !== expected) throw new Error(message);
  for (const { id, parentId } of placed) if (parentKey(byId(elements, id)) !== parentId) throw new Error(message);
}
/** An if/else pair works only side by side: both move, or neither. */
function assertLogicPairs(nodes: Element[]) {
  const chosen = new Set(nodes);
  for (const node of nodes) {
    const siblings = elementKids(node.parentNode!);
    const at = siblings.indexOf(node);
    const previous = siblings[at - 1];
    const next = siblings[at + 1];
    if (attr(node, "data-aegis-else") !== undefined && previous && !chosen.has(previous))
      throw new Error("This layer is the other branch of the one before it. Select both.");
    if (next && attr(next, "data-aegis-else") !== undefined && !chosen.has(next))
      throw new Error("This layer has another branch right after it. Select both.");
  }
}

/**
 * The whitespace right after a layer, when that is all there is before the
 * next node: between inline layers it shows as a space, so it travels with them.
 */
function spaceAfter(node: Element): DefaultTreeAdapterMap["textNode"] | undefined {
  const siblings = node.parentNode!.childNodes;
  const next = siblings[siblings.indexOf(node) + 1];
  return next && next.nodeName === "#text" && "value" in next && !next.value.trim() ? next : undefined;
}

/** Removes several layers in one change. Layers inside another removed layer go with it. */
export function removeDesignLayers(html: string, nodeIds: readonly string[]): string {
  const { doc, elements } = documentModel(html);
  for (const node of topLayers(elements, nodeIds)) {
    assertUnlocked(node);
    const siblings = node.parentNode!.childNodes;
    siblings.splice(siblings.indexOf(node), 1);
  }
  return normalizeDesignLayers(serialize(doc));
}

/** Duplicates several layers, each right after its original; the copies get ids of their own. */
export function duplicateDesignLayers(html: string, nodeIds: readonly string[]): { html: string; nodeIds: string[] } {
  const { doc, elements } = documentModel(html);
  const next = freshIds(elements);
  const created: string[] = [];
  for (const node of topLayers(elements, nodeIds)) {
    assertUnlocked(node);
    const clone = cloneLayer(node);
    eachElement(clone, (e) => {
      if (!omitted.has(e.tagName)) set(e, layerIdAttribute, next());
    });
    created.push(attr(clone, layerIdAttribute)!);
    clone.parentNode = node.parentNode;
    const siblings = node.parentNode!.childNodes;
    siblings.splice(siblings.indexOf(node) + 1, 0, clone);
  }
  return { html: serialize(doc), nodeIds: created };
}

/**
 * Moves layers to `index` among the layer children of `parentId` (the page
 * body for null), counted without the moved layers, keeping their order.
 * For the layer list: reorder, move into another layer, or out to the page.
 */
export function reparentDesignLayers(
  html: string,
  nodeIds: readonly string[],
  parentId: string | null,
  index: number,
): string {
  const { doc, elements } = documentModel(html);
  const nodes = topLayers(elements, nodeIds);
  const parent = parentId === null ? bodyOf(doc) : byId(elements, parentId);
  if (!parent) throw new Error("Layer no longer exists.");
  if (parentId !== null) assertUnlocked(parent);
  for (const node of nodes) {
    assertUnlocked(node);
    if (node === parent || within(parent, node)) throw new Error("A layer cannot move into itself.");
  }
  assertLogicPairs(nodes);
  for (const node of nodes) {
    const from = node.parentNode!.childNodes;
    from.splice(from.indexOf(node), 1);
  }
  placeAt(parent, index, nodes);
  const out = serialize(doc);
  assertPlaced(
    out,
    elements.length,
    nodes.map((n) => ({ id: attr(n, layerIdAttribute)!, parentId })),
    "These layers can't go there.",
  );
  return out;
}

/** Inline style of a group: its children lay out as if it were not there. */
export const GROUP_STYLE = "display: contents";
/** A layer that still is a plain group: no box of its own to size or paint. */
export const isGroupStyle = (cssText: string) => /(?:^|;)\s*display\s*:\s*contents\s*(?:;|$)/i.test(cssText);

/**
 * Groups sibling layers in a new "Group" layer at the first one's place.
 * The group takes no part in layout (display: contents), so nothing moves;
 * it can be given auto layout or a size later like any layer.
 */
export function groupDesignLayers(html: string, nodeIds: readonly string[]): { html: string; nodeId: string } {
  const { doc, elements } = documentModel(html);
  const nodes = topLayers(elements, nodeIds);
  if (!nodes.length) throw new Error("Select a layer to group.");
  const parent = nodes[0].parentNode as Element;
  if (!parent || !("tagName" in parent)) throw new Error("These layers can't be grouped.");
  if (nodes.some((n) => n.parentNode !== parent)) throw new Error("Select layers with the same parent to group them.");
  for (const node of nodes) assertUnlocked(node);
  assertLogicPairs(nodes);
  const groupId = freshIds(elements)();
  const group = defaultTreeAdapter.createElement("div", parse5Html.NS.HTML, [
    { name: layerIdAttribute, value: groupId },
    { name: "data-aegis-layer-name", value: "Group" },
    { name: "style", value: GROUP_STYLE },
  ]);
  const siblings = parent.childNodes;
  siblings.splice(siblings.indexOf(nodes[0]), 0, group);
  group.parentNode = parent;
  nodes.forEach((node, i) => {
    // The space between two grouped layers stays between them.
    const space = i < nodes.length - 1 ? spaceAfter(node) : undefined;
    for (const moved of space ? [node, space] : [node]) {
      siblings.splice(siblings.indexOf(moved), 1);
      moved.parentNode = group;
      group.childNodes.push(moved);
    }
  });
  const out = serialize(doc);
  assertPlaced(
    out,
    elements.length + 1,
    [{ id: groupId, parentId: parentKey(group)! }, ...nodes.map((n) => ({ id: attr(n, layerIdAttribute)!, parentId: groupId }))],
    "These layers can't be grouped here.",
  );
  return { html: out, nodeId: groupId };
}

/**
 * Ungroups a layer: its children take its place, in order, and the layer
 * itself goes. A layer whose content is repeated or shown by the board's
 * logic stays, since removing it would change what the board does.
 */
export function ungroupDesignLayer(html: string, nodeId: string): { html: string; nodeIds: string[] } {
  const { doc, elements } = documentModel(html);
  const node = byId(elements, nodeId);
  if (!node) throw new Error("Layer no longer exists. Select a current layer.");
  assertUnlocked(node);
  const children = elementKids(node);
  if (!children.length) throw new Error("This layer has no layers inside to ungroup.");
  if (node.attrs.some((a) => /^data-aegis-(?:if|else|for|slide|deck)$/.test(a.name)) || node.tagName === "aegis-use")
    throw new Error("This layer is driven by the board's logic and can't be ungrouped.");
  const parent = node.parentNode!;
  const at = parent.childNodes.indexOf(node);
  const moved = node.childNodes;
  for (const child of moved) child.parentNode = parent;
  parent.childNodes.splice(at, 1, ...moved);
  const out = serialize(doc);
  const parentId = parentKey(children[0])!;
  assertPlaced(
    out,
    elements.length - 1,
    children.map((c) => ({ id: attr(c, layerIdAttribute)!, parentId })),
    "This layer can't be ungrouped here.",
  );
  return { html: out, nodeIds: children.map((c) => attr(c, layerIdAttribute)!) };
}

/** How copied layers render on their board, by layer id, for a paste on another board. */
export interface RenderedLayers {
  /** The inline style that gives a layer what its board's stylesheet gives it. */
  styles: Readonly<Record<string, string>>;
  /** The text a text layer shows (its template may be an expression). */
  texts?: Readonly<Record<string, string>>;
}
/** What only the board's own logic can run: conditions, loops, handlers and bindings. Board links stay. */
const LOGIC_ATTRIBUTE = /^data-aegis-(?:if|else|for|key|on-[a-z]+|bind-[a-z][a-z0-9-]*)$/;
const EXPRESSION = /\{\{[\s\S]*?\}\}/g;

/**
 * Markup of layers for the clipboard, in document order and without layer
 * ids (a paste gives them new ones).
 *
 * With `rendered`, the copy stands on its own on another board: each layer
 * carries inline the styles its board's stylesheet gave it, and nothing in
 * it depends on its board's logic: conditions, loops, handlers and bindings
 * go, and text written as an expression becomes the text it showed.
 */
export function copyDesignLayers(html: string, nodeIds: readonly string[], rendered?: RenderedLayers): string {
  const { elements } = documentModel(html);
  const nodes = topLayers(elements, nodeIds);
  return nodes
    .map((node, i) => serializeOuter(cloneForCopy(node, rendered)) + (i < nodes.length - 1 ? spaceAfter(node)?.value ?? "" : ""))
    .join("");
}
function cloneForCopy(node: Element, rendered?: RenderedLayers): Element {
  const id = attr(node, layerIdAttribute);
  const style = id !== undefined ? rendered?.styles[id] : undefined;
  const clone: Element = {
    ...node,
    attrs: node.attrs
      .filter(
        (a) =>
          a.name !== layerIdAttribute &&
          !(style !== undefined && a.name === "style") &&
          !(rendered && LOGIC_ATTRIBUTE.test(a.name)),
      )
      .map((a) => (rendered && a.value.includes("{{") ? { ...a, value: a.value.replace(EXPRESSION, "").replace(/\s+/g, " ").trim() } : { ...a })),
    childNodes: [],
  };
  if (style) clone.attrs.push({ name: "style", value: style });
  const shown = id !== undefined ? rendered?.texts?.[id] : undefined;
  const templated = !!rendered && node.childNodes.some((n) => n.nodeName === "#text" && "value" in n && n.value.includes("{{"));
  if (templated && !node.childNodes.some((n) => "tagName" in n)) {
    // A text layer written as an expression: the text it showed, or none when unknown.
    clone.childNodes = [{ nodeName: "#text", value: shown ?? "", parentNode: clone } as DefaultTreeAdapterMap["textNode"]];
    return clone;
  }
  clone.childNodes = node.childNodes.map((child) => {
    const next =
      "tagName" in child
        ? cloneForCopy(child, rendered)
        : templated && "value" in child && child.nodeName === "#text"
          ? { ...child, value: child.value.replace(EXPRESSION, "") }
          : { ...child };
    next.parentNode = clone;
    return next;
  });
  return clone;
}

const REFERENCE_ATTRS = new Set(["for", "aria-labelledby", "aria-describedby", "aria-controls", "aria-owns"]);
const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Pastes copied markup as new layers at `index` among the layer children of
 * `parentId` (the page body for null). Every pasted layer gets a new layer
 * id; an HTML id that the board already uses is renamed, along with the
 * references to it inside the pasted markup (gradients, clip paths, labels).
 */
export function pasteDesignLayers(
  html: string,
  markup: string,
  target: { parentId: string | null; index: number },
): { html: string; nodeIds: string[] } {
  const { doc, elements } = documentModel(html);
  const parent = target.parentId === null ? bodyOf(doc) : byId(elements, target.parentId);
  if (!parent) throw new Error("Layer no longer exists.");
  if (target.parentId !== null) assertUnlocked(parent);
  const fragment = parseFragment(parent, markup, {});
  const roots = fragment.childNodes.filter((n): n is Element => "tagName" in n && !omitted.has(n.tagName));
  if (!roots.length) throw new Error("Nothing to paste.");
  // HTML ids must stay unique on the board: rename the pasted ones that clash.
  const taken = new Set<string>();
  const collect = (p: DefaultTreeAdapterMap["parentNode"]) => {
    for (const n of p.childNodes) {
      if (!("tagName" in n)) continue;
      const id = attr(n, "id");
      if (id) taken.add(id);
      collect(n);
    }
  };
  collect(doc);
  const renamed = new Map<string, string>();
  const next = freshIds(elements);
  let added = 0;
  for (const root of roots)
    eachElement(root, (e) => {
      const id = attr(e, "id");
      if (id) {
        let name = id;
        for (let n = 2; taken.has(name); n++) name = `${id}-${n}`;
        taken.add(name);
        if (name !== id) {
          renamed.set(id, name);
          set(e, "id", name);
        }
      }
      if (omitted.has(e.tagName)) {
        e.attrs = e.attrs.filter((a) => a.name !== layerIdAttribute);
        return;
      }
      set(e, layerIdAttribute, next());
      added++;
    });
  if (renamed.size) {
    const pattern = new RegExp(`url\\((['"]?)#(${[...renamed.keys()].map(escapeRegExp).join("|")})\\1\\)`, "g");
    for (const root of roots)
      eachElement(root, (e) => {
        for (const a of e.attrs) {
          if (a.name === layerIdAttribute || a.name === "id") continue;
          if ((a.name === "href" || a.name === "xlink:href") && a.value.startsWith("#") && renamed.has(a.value.slice(1)))
            a.value = "#" + renamed.get(a.value.slice(1));
          else if (REFERENCE_ATTRS.has(a.name))
            a.value = a.value.split(/\s+/).map((token) => renamed.get(token) ?? token).join(" ");
          else if (a.value.includes("url(")) a.value = a.value.replace(pattern, (_m, q, id) => `url(${q}#${renamed.get(id)}${q})`);
        }
      });
  }
  placeAt(parent, target.index, roots);
  const out = serialize(doc);
  const nodeIds = roots.map((r) => attr(r, layerIdAttribute)!);
  assertPlaced(
    out,
    elements.length + added,
    nodeIds.map((id) => ({ id, parentId: target.parentId })),
    "These layers can't be pasted here. Try another layer or the board itself.",
  );
  return { html: out, nodeIds };
}

/** Where a paste goes for a selection: right after the selected layer, else the end of the page. */
export function pasteTargetAfter(html: string, nodeId?: string): { parentId: string | null; index: number } {
  if (nodeId) {
    const { elements } = documentModel(html);
    const node = byId(elements, nodeId);
    const parentId = parentKey(node);
    if (node && parentId !== undefined) return { parentId, index: elementKids(node.parentNode!).indexOf(node) + 1 };
  }
  return { parentId: null, index: Number.MAX_SAFE_INTEGER };
}
