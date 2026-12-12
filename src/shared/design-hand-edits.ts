import { parse, serialize, type DefaultTreeAdapterMap } from "parse5";

import { identityAttrs, isUniqueLayerId, layerIdAttribute } from "./design-layers";

/**
 * What the user changed by hand on a board, kept beside the board so a later
 * whole-board write by an agent does not undo it unnoticed.
 *
 * An agent that rewrites a board often works from markup it wrote earlier,
 * not from what is on the canvas now. Each hand change is recorded as the
 * value it replaced. A whole-board write is then held against the record:
 * a layer is the same layer only when the write names its id, a hand-set
 * value the write sends back in its old form is put back, and whatever the
 * write would undo and cannot be put back is reported, for the caller to
 * refuse or let through on purpose. Structure made by hand (layers added,
 * deleted, moved) is never rebuilt into a write: a write either has it or
 * is reported as undoing it.
 */
export interface BoardHandEdits {
  /** Per layer id; the board's own <body> is kept under `:body`. */
  layers: Record<string, LayerHandEdits>;
  /** Layers deleted by hand. */
  removed?: string[];
  /**
   * The boards this one was copied from, nearest first: what they held
   * earlier is this board's past too (a copy has no versions of its own).
   */
  origin?: string[];
}
export interface LayerHandEdits {
  /** Inline declarations changed by hand: property → its value before ("" when it had none). */
  styles?: Record<string, string>;
  /** The layer's own text before it was edited. */
  text?: string;
  /** Attributes changed by hand: name → the value before (null when it had none). */
  attrs?: Record<string, string | null>;
  /** The layer was made by hand: pasted, duplicated, inserted or grouped. */
  added?: true;
  /** The layer was moved by hand: the parent it had before. */
  moved?: string;
}
/** How one whole-board write met the board's hand edits. */
export interface HandEditMerge {
  html: string;
  /** Hand-set values the write sent back in their old form, put back. */
  kept: string[];
  /** Hand-set values the write gave a new value of its own. */
  replaced: string[];
  /** Hand edits the write would undo: nothing was done about them here. */
  lost: string[];
  /** Layers whose record no longer means anything once such a write is saved. */
  forget: string[];
  /** Layers whose hand-made place such a write gave up: once saved, where they sit is the write's. */
  unmoved: string[];
}

type Element = DefaultTreeAdapterMap["element"];
type ChildNode = DefaultTreeAdapterMap["childNode"];
type ParentNode = DefaultTreeAdapterMap["parentNode"];

export const BODY_LAYER = ":body";
const MAX_LAYERS = 2000;
const omitted = new Set(["br", "head", "style", "script", "title", "meta", "link"]);
const isElement = (n: unknown): n is Element => !!n && typeof n === "object" && "tagName" in n;
const attr = (e: Element, name: string) => e.attrs.find((a) => a.name === name)?.value;
const idOf = (e: Element) => attr(e, layerIdAttribute);

interface Model {
  doc: DefaultTreeAdapterMap["document"];
  body?: Element;
  byId: Map<string, Element>;
  /** Layers in document order. */
  order: Element[];
}
function model(html: string): Model {
  const doc = parse(html);
  const byId = new Map<string, Element>();
  const order: Element[] = [];
  let body: Element | undefined;
  const walk = (parent: ParentNode) => {
    for (const node of parent.childNodes) {
      if (!isElement(node) || omitted.has(node.tagName)) continue;
      if (node.tagName === "body") body ??= node;
      else if (node.tagName !== "html") {
        const id = idOf(node);
        if (id && !byId.has(id)) {
          byId.set(id, node);
          order.push(node);
        }
      }
      walk(node);
    }
  };
  walk(doc);
  return { doc, body, byId, order };
}
/** The layer a layer sits in, or the body. */
function parentKey(e: Element): string {
  const p = e.parentNode;
  return (isElement(p) && p.tagName !== "body" && p.tagName !== "html" && idOf(p)) || BODY_LAYER;
}
const layerChildren = (e: Element) => e.childNodes.filter((n): n is Element => isElement(n) && !omitted.has(n.tagName) && !!idOf(n));
/** Inline declarations in order; a value keeps its `!important`. */
export function readDeclarations(css: string): [string, string][] {
  const out: [string, string][] = [];
  let cur = "", quote = "", depth = 0;
  const flush = () => {
    const at = cur.indexOf(":");
    if (at > 0) {
      const raw = cur.slice(0, at).trim();
      const key = raw.startsWith("--") ? raw : raw.toLowerCase();
      const value = cur.slice(at + 1).trim().replace(/\s+/g, " ").replace(/\s*!\s*important$/i, " !important");
      if (key && value) {
        const i = out.findIndex(([k]) => k === key);
        if (i >= 0) out.splice(i, 1);
        out.push([key, value]);
      }
    }
    cur = "";
  };
  for (const ch of css) {
    if (quote) { cur += ch; if (ch === quote) quote = ""; continue; }
    if (ch === '"' || ch === "'") { quote = ch; cur += ch; continue; }
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === ";" && depth <= 0) { flush(); continue; }
    cur += ch;
  }
  flush();
  return out;
}
const writeDeclarations = (d: [string, string][]) => d.map(([k, v]) => `${k}: ${v}`).join("; ");
const stylesOf = (e: Element) => readDeclarations(attr(e, "style") ?? "");
function setAttr(e: Element, name: string, value: string | null) {
  const i = e.attrs.findIndex((a) => a.name === name);
  if (value === null) {
    if (i >= 0) e.attrs.splice(i, 1);
  } else if (i >= 0) e.attrs[i].value = value;
  else e.attrs.push({ name, value });
}
/**
 * A shorthand and its longhands set the same thing (`padding` and
 * `padding-left`, `background` and `background-color`).
 */
const APART = new Set(["border-collapse", "border-spacing", "flex-direction", "flex-wrap", "flex-flow", "background-clip", "text-align"]);
/** Shorthands whose longhands are not named after them. */
const FAMILIES: [string, RegExp][] = [
  ["font", /^line-height$/],
  ["border-radius", /^border-(?:top|bottom|start|end)-(?:left|right|start|end)-radius$/],
  ["border-color", /^border-(?:top|right|bottom|left)-color$/],
  ["border-style", /^border-(?:top|right|bottom|left)-style$/],
  ["border-width", /^border-(?:top|right|bottom|left)-width$/],
  ["flex-flow", /^flex-(?:direction|wrap)$/],
  ["gap", /^(?:row|column)-gap$/],
  ["inset", /^(?:top|right|bottom|left)$/],
  ["place-items", /^(?:align|justify)-items$/],
  ["place-content", /^(?:align|justify)-content$/],
  ["place-self", /^(?:align|justify)-self$/],
];
function related(a: string, b: string): boolean {
  if (a === b) return false;
  if (FAMILIES.some(([short, long]) => (a === short && long.test(b)) || (b === short && long.test(a)))) return true;
  const [short, long] = a.length < b.length ? [a, b] : [b, a];
  // Corner radii belong to border-radius, not to border.
  return long.startsWith(short + "-") && !APART.has(long) && !(short === "border" && long.endsWith("radius"));
}

/**
 * The words directly in a layer, run by run (a layer inside it ends a run),
 * exactly as written: in preformatted text the spacing is part of the words.
 * Space between layers is not text.
 */
function textRuns(e: Element): string[] {
  const runs: string[] = [];
  let cur = "";
  const end = () => {
    if (cur.trim()) runs.push(cur);
    cur = "";
  };
  for (const n of e.childNodes) {
    if (n.nodeName === "#text" && "value" in n) cur += n.value;
    else if (isElement(n) && n.tagName === "br") cur += "\n";
    else if (isElement(n)) end();
  }
  end();
  return runs;
}
const TEXTLESS = new Set(["img", "input", "hr", "svg", "path", "style", "script"]);
const textOf = (e: Element) => (TEXTLESS.has(e.tagName) ? "" : textRuns(e).join("\u0001"));
/** Text with its spacing evened out: how markup that was only reformatted still reads the same. */
const loose = (text: string) =>
  text
    .split("\u0001")
    .map((t) => t.replace(/[ \t\r\f]+/g, " ").replace(/ ?\n ?/g, "\n").trim())
    .join("\u0001");
/** What a layer reads like, to tell it from another layer that had its id. */
const printOf = (e: Element) => [e.tagName, identityAttrs(e), loose(textOf(e))].join("\u0003");
const isLeaf = (e: Element) => !e.childNodes.some((n) => isElement(n) && n.tagName !== "br");
/** Attributes a hand edit can change (the style and the id are tracked on their own). */
const attrsOf = (e: Element) => new Map(e.attrs.filter((a) => a.name !== "style" && a.name !== layerIdAttribute).map((a) => [a.name, a.value]));

function labelOf(e: Element | undefined, id: string): string {
  if (id === BODY_LAYER) return "the board";
  if (!e) return `layer ${id}`;
  const name = attr(e, "data-aegis-layer-name") || attr(e, "aria-label");
  const text = loose(textRuns(e).join(" ")).replace(/\s+/g, " ").slice(0, 28);
  return name ? `"${name.slice(0, 40)}"` : text ? `${e.tagName} "${text}"` : `${e.tagName} (${id})`;
}
const isEmpty = (l: LayerHandEdits) =>
  !l.added && l.moved === undefined && l.text === undefined && !Object.keys(l.styles ?? {}).length && !Object.keys(l.attrs ?? {}).length;
function tidy(ledger: BoardHandEdits): BoardHandEdits | undefined {
  for (const [id, l] of Object.entries(ledger.layers)) {
    if (l.styles && !Object.keys(l.styles).length) delete l.styles;
    if (l.attrs && !Object.keys(l.attrs).length) delete l.attrs;
    if (isEmpty(l)) delete ledger.layers[id];
  }
  if (ledger.removed && !ledger.removed.length) delete ledger.removed;
  return Object.keys(ledger.layers).length || ledger.removed ? ledger : undefined;
}
const copy = (ledger?: BoardHandEdits): BoardHandEdits => ({
  layers: Object.fromEntries(
    Object.entries(ledger?.layers ?? {}).map(([id, l]) => [
      id,
      { ...l, ...(l.styles ? { styles: { ...l.styles } } : {}), ...(l.attrs ? { attrs: { ...l.attrs } } : {}) },
    ]),
  ),
  ...(ledger?.removed ? { removed: [...ledger.removed] } : {}),
  ...(ledger?.origin ? { origin: [...ledger.origin] } : {}),
});

/** Children of one parent that changed places: those outside the longest run both orders share. */
function reordered(before: string[], after: string[]): string[] {
  const common = new Set(before.filter((id) => after.includes(id)));
  const a = before.filter((id) => common.has(id));
  const b = after.filter((id) => common.has(id));
  if (a.join("\u0001") === b.join("\u0001")) return [];
  const n = a.length, m = b.length;
  const lcs = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--) lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
  const still = new Set<string>();
  for (let i = 0, j = 0; i < n && j < m; ) {
    if (a[i] === b[j]) { still.add(a[i]); i++; j++; }
    else if (lcs[i + 1][j] >= lcs[i][j + 1]) i++;
    else j++;
  }
  return b.filter((id) => !still.has(id));
}

/**
 * Whether a layer was made by hand. Every layer a save by the user brought in
 * is marked, each on its own: where a layer sits says nothing about who made
 * it (an agent may put its own layers into a group the user made).
 */
const madeByHand = (ledger: BoardHandEdits, e: Element) => !!ledger.layers[idOf(e) ?? ""]?.added;

/**
 * Records what a save made by hand changed, from the board before it and
 * after. Changing something back to what it was drops its record.
 */
export function recordHandEdits(ledger: BoardHandEdits | undefined, before: string, after: string): BoardHandEdits | undefined {
  if (before === after) return ledger;
  const out = copy(ledger);
  const prev = model(before);
  const next = model(after);
  const entry = (id: string) => (out.layers[id] ??= {});
  const compare = (id: string, p: Element, n: Element) => {
    const was = new Map(stylesOf(p));
    const now = new Map(stylesOf(n));
    for (const prop of new Set([...was.keys(), ...now.keys()])) {
      const a = was.get(prop) ?? "", b = now.get(prop) ?? "";
      if (a === b) continue;
      const styles = (entry(id).styles ??= {});
      if (!(prop in styles)) styles[prop] = a;
      else if (styles[prop] === b) delete styles[prop];
    }
    if (id === BODY_LAYER) return;
    const wasAttrs = attrsOf(p), nowAttrs = attrsOf(n);
    for (const name of new Set([...wasAttrs.keys(), ...nowAttrs.keys()])) {
      const a = wasAttrs.get(name) ?? null, b = nowAttrs.get(name) ?? null;
      if (a === b) continue;
      const attrs = (entry(id).attrs ??= {});
      if (!(name in attrs)) attrs[name] = a;
      else if (attrs[name] === b) delete attrs[name];
    }
    const a = textOf(p), b = textOf(n);
    if (a !== b) {
      const e = entry(id);
      if (e.text === undefined) e.text = a;
      else if (e.text === b) delete e.text;
    }
  };
  if (prev.body && next.body) compare(BODY_LAYER, prev.body, next.body);
  for (const n of next.order) {
    const id = idOf(n)!;
    const p = prev.byId.get(id);
    if (!p) {
      if (Object.keys(out.layers).length < MAX_LAYERS) entry(id).added = true;
      continue;
    }
    compare(id, p, n);
    if (parentKey(p) !== parentKey(n)) {
      if (!madeByHand(out, p) && entry(id).moved === undefined) entry(id).moved = parentKey(p);
    }
  }
  // Layers that changed places inside the parent they stay in.
  const parents: [string, Element, Element][] = [...next.byId].flatMap(([id, n]): [string, Element, Element][] => {
    const p = prev.byId.get(id);
    return p ? [[id, p, n]] : [];
  });
  if (prev.body && next.body) parents.push([BODY_LAYER, prev.body, next.body]);
  for (const [id, p, n] of parents) {
    const ids = (e: Element) => layerChildren(e).map((c) => idOf(c)!);
    for (const moved of reordered(ids(p), ids(n))) {
      const was = prev.byId.get(moved);
      if (was && !madeByHand(out, was) && entry(moved).moved === undefined) entry(moved).moved = id;
    }
  }
  // Deleted layers. Judged on the record as it stood, before any of it is dropped:
  // a hand-made layer's parts are told from what was moved into it by its record.
  const deleted = prev.order.filter((p) => !next.byId.has(idOf(p)!));
  const made = new Set(deleted.filter((p) => madeByHand(out, p)));
  const gone = new Set<ParentNode>(deleted);
  for (const p of deleted) {
    const id = idOf(p)!;
    delete out.layers[id];
    // A layer made by hand is on record too: an agent may have written it into its markup since.
    // The outermost deleted layer stands for what is inside it, except that a hand-made group
    // does not stand for the board's own layers the user had put in it: each of those is on record.
    let covered = false;
    for (let a: ParentNode | null = p.parentNode; !covered && isElement(a) && gone.has(a); a = a.parentNode) covered = !made.has(a) || made.has(p);
    if (!covered && !out.removed?.includes(id)) (out.removed ??= []).push(id);
  }
  return tidy(out);
}

/**
 * After an agent's write is applied: a hand edit whose value the write
 * changed, or whose layer it removed, is the agent's now.
 */
export function settleHandEdits(ledger: BoardHandEdits | undefined, before: string, after: string): BoardHandEdits | undefined {
  if (!ledger || before === after) return ledger;
  const out = copy(ledger);
  const prev = model(before);
  const next = model(after);
  for (const [id, l] of Object.entries(out.layers)) {
    const p = id === BODY_LAYER ? prev.body : prev.byId.get(id);
    const n = id === BODY_LAYER ? next.body : next.byId.get(id);
    if (!p || !n) {
      delete out.layers[id];
      continue;
    }
    const was = new Map(stylesOf(p)), now = new Map(stylesOf(n));
    for (const prop of Object.keys(l.styles ?? {})) if ((was.get(prop) ?? "") !== (now.get(prop) ?? "")) delete l.styles![prop];
    const wasAttrs = attrsOf(p), nowAttrs = attrsOf(n);
    for (const name of Object.keys(l.attrs ?? {})) if ((wasAttrs.get(name) ?? null) !== (nowAttrs.get(name) ?? null)) delete l.attrs![name];
    // The words, not their spacing: a write that only re-indents has not taken the text over.
    if (l.text !== undefined && loose(textOf(p)) !== loose(textOf(n))) delete l.text;
    if (l.moved !== undefined && parentKey(p) !== parentKey(n)) delete l.moved;
  }
  // An id both deleted and made by hand: the layer there now is the hand-made one, the deleted one is still gone.
  if (out.removed) out.removed = out.removed.filter((id) => !next.byId.has(id) || out.layers[id]?.added);
  return tidy(out);
}

/**
 * The layer ids a write spells out itself, on its elements (the rest are
 * numbered when it is saved). An id that only shows in a comment or in text
 * names no layer.
 */
export function explicitLayerIds(html: string): Set<string> {
  const ids = new Set<string>();
  const walk = (parent: ParentNode) => {
    for (const node of parent.childNodes) {
      if (!isElement(node)) continue;
      const id = idOf(node);
      if (id) ids.add(id);
      walk(node);
    }
  };
  walk(parse(html));
  return ids;
}

function cloneDeep<T extends ChildNode>(node: T, parent: ParentNode): T {
  const clone = { ...node, parentNode: parent } as T;
  if (isElement(node)) {
    const el = clone as unknown as Element;
    el.attrs = node.attrs.map((a) => ({ ...a }));
    el.childNodes = node.childNodes.map((c) => cloneDeep(c, el));
  }
  return clone;
}

/**
 * Holds a whole-board write against the board's hand edits. `current` is the
 * board as saved, `incoming` the write (already cleaned), `named` the layer
 * ids the write spelled out itself.
 *
 * A layer of the write is the saved layer only when the write names its id:
 * ids numbered by position say nothing about which layer it is, so nothing
 * is ever matched by place.
 *
 * On a named layer, a hand-set style, text or attribute the write carries in
 * an old form is put back (`kept`): left out, the value before the hand edit,
 * or a value the board had at some earlier point (`older`, earlier versions,
 * read only when needed). A value of the write's own stands (`replaced`).
 *
 * Everything else the write would undo is `lost` and left as the write has
 * it: a hand-edited layer it does not name, a layer deleted by hand that is
 * back, a hand-made layer that is missing, a layer not where the user moved
 * it. The caller decides whether such a write is saved at all.
 */
export function mergeHandEdits(
  current: string,
  incoming: string,
  ledger: BoardHandEdits | undefined,
  named: ReadonlySet<string>,
  older?: () => string[],
): HandEditMerge {
  const result: HandEditMerge = { html: incoming, kept: [], replaced: [], lost: [], forget: [], unmoved: [] };
  if (!ledger || current === incoming) return result;
  const head = model(current);
  const next = model(incoming);
  const nodeOf = (m: Model, id: string) => (id === BODY_LAYER ? m.body : m.byId.get(id));
  /** The write has this layer, by name. */
  const has = (id: string) => (id === BODY_LAYER ? !!next.body : named.has(id) && next.byId.has(id));
  let changed = false;
  let past: { html: string; model?: Model }[] | undefined;
  /**
   * Whether the board had this value on this layer at some earlier point.
   * `needle`: text the earlier markup must hold for that to be possible, so
   * most versions are never parsed.
   */
  const hadBefore = <T>(id: string, read: (e: Element) => T, sent: T, needle?: string) => {
    past ??= (older?.() ?? []).map((html) => ({ html }));
    // Only text that markup spells as it reads: `&`, `<`, `>`, quotes and non-breaking spaces are written as entities.
    const plain = needle && !/[&<>"'\u00a0]/.test(needle) ? needle : "";
    return past.some((p) => {
      if (plain && !p.html.includes(plain)) return false;
      const e = nodeOf((p.model ??= model(p.html)), id);
      return !!e && read(e) === sent;
    });
  };
  /** One word of a value, to look for in earlier markup. */
  const word = (value: string) => value.split(/\s+/).find((w) => w.length > 0) ?? "";
  const say = (list: string[], id: string, what: string) => list.push(`${labelOf(nodeOf(head, id) ?? nodeOf(next, id), id)}: ${what}`);
  /** The nearest layer before `e` that both boards have beside it (in the write, by name). */
  const before = (e: Element, other: Model) => {
    const siblings = layerChildren(e.parentNode as Element);
    for (const s of siblings.slice(0, siblings.indexOf(e)).reverse()) {
      const id = idOf(s)!;
      const twin = other.byId.get(id);
      if (twin && named.has(id) && parentKey(twin) === parentKey(e)) return id;
    }
    return "";
  };

  for (const id of ledger.removed ?? []) {
    // An id a hand-made layer took after the deletion names that layer, not the deleted one.
    if (ledger.layers[id]?.added) continue;
    if (!named.size) result.lost.push(`layer ${id}: deleted by hand (this write names no layers, so it cannot be told whether it is back)`);
    else if (named.has(id) && next.byId.has(id)) result.lost.push(`${labelOf(next.byId.get(id), id)} [${id}]: deleted by hand, back in this write`);
  }

  for (const [id, l] of Object.entries(ledger.layers)) {
    const h = nodeOf(head, id);
    if (!h) continue;
    const n = nodeOf(next, id);
    if (!has(id) || !n) {
      say(result.lost, id, `${describe(l)} (${n ? "this write does not name the layer: keep its data-aegis-node-id" : "the layer is not in this write"})`);
      result.forget.push(id);
      continue;
    }
    if (h.tagName !== n.tagName) {
      say(result.lost, id, `${describe(l)} (the layer is another element in this write)`);
      result.forget.push(id);
      continue;
    }
    // A numbered id may have been another layer's before this hand-made one took it (boards
    // edited before canvas layers got ids of their own). When the write's layer reads like a
    // layer that had this id earlier, it is that one or it cannot be told: not the hand-made layer.
    if (l.added && !isUniqueLayerId(id) && printOf(n) !== printOf(h) && hadBefore(id, printOf, printOf(n))) {
      say(result.lost, id, `${describe(l)} (this write has an earlier layer under its id [${id}]; the two cannot be told apart)`);
      result.forget.push(id);
      continue;
    }
    const kept: string[] = [], replaced: string[] = [], lost: string[] = [];
    if (l.moved !== undefined && !l.added && id !== BODY_LAYER && (parentKey(n) !== parentKey(h) || before(n, head) !== before(h, next))) {
      lost.push("moved by hand, not where it was left");
      result.unmoved.push(id);
    }
    if (l.styles) {
      const saved = new Map(stylesOf(h));
      const mine = stylesOf(n);
      const written = new Map(mine);
      let touched = false;
      for (const [prop, from] of Object.entries(l.styles)) {
        const value = saved.get(prop) ?? "";
        const sent = written.get(prop) ?? "";
        if (sent === value) continue;
        const had = (q: string, v: string) => hadBefore(id, (e) => new Map(stylesOf(e)).get(q) ?? "", v, word(v));
        const old = sent === from || !sent || had(prop, sent);
        // A related shorthand or longhand counts the same way: only a value of the write's own.
        const restyled =
          !old ||
          [...written].some(([q, v]) => related(prop, q) && v !== (saved.get(q) ?? "") && l.styles![q] !== v && !had(q, v));
        if (restyled) {
          replaced.push(prop);
          continue;
        }
        const at = mine.findIndex(([k]) => k === prop);
        if (!value) mine.splice(at, 1);
        else if (at >= 0) mine[at] = [prop, value];
        else mine.push([prop, value]);
        kept.push(prop);
        touched = true;
      }
      if (touched) {
        setAttr(n, "style", mine.length ? writeDeclarations(mine) : null);
        changed = true;
      }
    }
    if (l.attrs && id !== BODY_LAYER) {
      const saved = attrsOf(h), sent = attrsOf(n);
      for (const [name, from] of Object.entries(l.attrs)) {
        const value = saved.get(name) ?? null;
        const mine = sent.get(name) ?? null;
        if (mine === value) continue;
        if (mine !== from && mine !== null && !hadBefore(id, (e) => attrsOf(e).get(name) ?? null, mine, mine)) {
          replaced.push(name);
          continue;
        }
        setAttr(n, name, value);
        kept.push(name.replace(/^data-aegis-/, ""));
        changed = true;
      }
    }
    if (l.text !== undefined && id !== BODY_LAYER) {
      const value = textOf(h), sent = textOf(n);
      if (sent !== value) {
        // Reformatted markup reads the same; only other words are a change on purpose.
        const words = loose(sent);
        // The saved words in other spacing: nothing to keep or lose, but the saved spacing stays (it may be the hand edit).
        const respaced = words === loose(value);
        // No words at all is the text left out, like a declaration left out: never a change on purpose.
        if (!respaced && words && words !== loose(l.text) && !hadBefore(id, (e) => loose(textOf(e)), words, word(words.replace(/\u0001/g, " ")))) replaced.push("text");
        else if (isLeaf(h) && isLeaf(n)) {
          n.childNodes = h.childNodes.map((c) => cloneDeep(c, n));
          if (!respaced) kept.push("text");
          changed = true;
        } else {
          // Each run of words is one text node in both: put the words back run by run.
          const runs = (e: Element) => {
            const out: DefaultTreeAdapterMap["textNode"][][] = [[]];
            for (const c of e.childNodes) {
              if (c.nodeName === "#text" && "value" in c) { if (c.value.trim()) out[out.length - 1].push(c as DefaultTreeAdapterMap["textNode"]); }
              else if (isElement(c) && c.tagName !== "br") out.push([]);
              else if (isElement(c)) out[out.length - 1].push(null as never);
            }
            return out.filter((r) => r.length);
          };
          const [a, b] = [runs(h), runs(n)];
          if (a.length === b.length && [...a, ...b].every((r) => r.length === 1 && r[0])) {
            // Each run exactly as saved, spacing included, so the record still matches the board.
            a.forEach((r, i) => (b[i][0].value = r[0].value));
            if (!respaced) kept.push("text");
            changed = true;
          } else if (!respaced) lost.push("text (typed by hand; the layer is laid out differently in this write)");
        }
      }
    }
    if (kept.length) say(result.kept, id, kept.join(", "));
    if (replaced.length) say(result.replaced, id, replaced.join(", "));
    if (lost.length) say(result.lost, id, lost.join(", "));
  }
  if (changed) result.html = serialize(next.doc);
  return result;
}

/** The record once a write that undoes hand edits is saved on purpose: what it undid is no longer on it. */
export function forgetHandEdits(
  ledger: BoardHandEdits | undefined,
  forget: readonly string[],
  everything = false,
  unmoved: readonly string[] = [],
): BoardHandEdits | undefined {
  if (!ledger) return ledger;
  if (everything) return ledger.origin ? { layers: {}, origin: ledger.origin } : undefined;
  if (!forget.length && !unmoved.length) return ledger;
  const out = copy(ledger);
  for (const id of forget) delete out.layers[id];
  for (const id of unmoved) delete out.layers[id]?.moved;
  return tidy(out);
}

function describe(l: LayerHandEdits): string {
  return [
    ...Object.keys(l.styles ?? {}),
    ...Object.keys(l.attrs ?? {}).map((a) => a.replace(/^data-aegis-/, "")),
    ...(l.text !== undefined ? ["text"] : []),
    ...(l.added ? ["made by hand"] : []),
    ...(l.moved !== undefined ? ["moved by hand"] : []),
  ].join(", ");
}

/** The board's hand edits in words, for whoever is about to change it. */
export function describeHandEdits(html: string, ledger: BoardHandEdits | undefined, limit = 12): string[] {
  if (!ledger) return [];
  const m = model(html);
  const lines = Object.entries(ledger.layers).map(([id, l]) => {
    const e = id === BODY_LAYER ? m.body : m.byId.get(id);
    const styles = e ? new Map(stylesOf(e)) : new Map<string, string>();
    const parts = [
      ...Object.keys(l.styles ?? {}).map((p) => (styles.get(p) ? `${p}: ${styles.get(p)}` : `${p} cleared`)),
      ...Object.keys(l.attrs ?? {}).map((a) => a.replace(/^data-aegis-/, "")),
      ...(l.text !== undefined ? ["text"] : []),
      ...(l.added ? ["made by hand"] : []),
      ...(l.moved !== undefined ? ["moved by hand"] : []),
    ];
    return `${labelOf(e, id)} [${id}]: ${parts.join("; ")}`;
  });
  if (ledger.removed?.length) lines.push(`${ledger.removed.length} layer${ledger.removed.length === 1 ? "" : "s"} deleted by hand (${ledger.removed.slice(0, 6).join(", ")})`);
  return lines.length > limit ? [...lines.slice(0, limit), `and ${lines.length - limit} more`] : lines;
}
