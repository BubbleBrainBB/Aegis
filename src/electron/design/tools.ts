import { randomUUID } from 'crypto';
import { z } from 'zod';
import { getDesignRepository, previewDesign } from './service';
import type { DesignRequest } from './repository';
import { DESIGN_GUIDE_DESCRIPTION, DESIGN_GUIDE_TOPICS, designGuideText } from './guide';
import { designProjectRoot, effectiveDesignStyle } from './styles';
import { checkProjectDesignSystem } from './adherence';
import { verificationText, verifyDesign } from './verify';
import { searchDesignIcons } from './icons';
import { prepareDesignImage } from './images';
import { designGuideStyle, designResources } from './system-guide';
import { DESIGN_STARTER_DESCRIPTION, DESIGN_STARTER_KINDS, designStarterText } from './starters';
import {
  DESIGN_COMMENTS_TOOL, DESIGN_CREATE_TOOL, DESIGN_GUIDE_TOOL, DESIGN_PREVIEW_TOOL, DESIGN_READ_TOOL,
  DESIGN_REPLY_TOOL, DESIGN_RESOURCES_TOOL, DESIGN_STARTER_TOOL, DESIGN_ADD_IMAGE_TOOL, DESIGN_ICONS_TOOL, DESIGN_SYSTEM_CHECK_TOOL, DESIGN_UPDATE_TOOL, DESIGN_VERIFY_TOOL, type DesignToolName,
} from '../../shared/design-tools';
import type { DesignAuthor, DesignUpdate } from '../../shared/design-types';
import { looksEscapedMarkup } from '../../shared/design-html';
import { projectToolSpecs } from './project/tools';

/**
 * Design tools, defined once and served to every provider: Claude and Qoder
 * in process, Bubble as host tools, Pi as custom tools, everyone else over
 * the session MCP server. Each call runs for one Aegis session; designs never
 * cross conversations.
 */
export interface DesignToolResult {
  text: string;
  isError?: boolean;
  image?: { mimeType: 'image/png'; data: string };
}
export interface DesignToolContext {
  signal?: AbortSignal;
  toolCallId?: string;
}
interface DesignToolSpec {
  name: DesignToolName;
  description: string;
  compactDescription?: string;
  readOnly: boolean;
  shape: z.ZodRawShape;
  compactShape?: z.ZodRawShape;
  jsonSchema: Record<string, unknown>;
  run(sessionId: string, args: Record<string, any>, context: DesignToolContext): unknown | Promise<unknown>;
}

/** Who the design history names for agent writes; set by the host (the session's provider). */
let agentNamer: (sessionId: string) => string | undefined = () => undefined;
export function setDesignAgentNamer(namer: (sessionId: string) => string | undefined) {
  agentNamer = namer;
}
/**
 * The user's latest message in a session (text and id). Versions keep it: the
 * canvas's prompt cards show the text, and History makes one version per id.
 */
let promptSource: (sessionId: string) => DesignRequest | undefined = () => undefined;
export function setDesignPromptSource(source: (sessionId: string) => DesignRequest | undefined) {
  promptSource = source;
}
function agentAuthor(sessionId: string): DesignAuthor {
  return { kind: 'agent', name: agentNamer(sessionId) || 'Agent' };
}

const rules =
  'Each board is a design component: an HTML template (HTML/CSS with inline SVG or data-URL raster images; no remote assets, embeds, app permissions or executable <script> in the markup), plus optional logic and props for screens that respond in Play (tabs, toggles, steps, links between boards; design_guide topic components). Most boards are template only. Send it as raw markup with literal < and >, never HTML-escaped. Use system fonts, the font library (bundled faces you name in font-family; design_guide topic type lists them) or the fonts the design’s system registers. Device frames and window chrome (phone bezels, status bars, browser toolbars, window title bars) come from design_starter, not hand-drawn. The canvas shows the HTML hierarchy as editable layers keyed by data-aegis-node-id; preserve existing node ids, data-aegis-layer-name, data-aegis-hidden and data-aegis-locked when revising, and avoid changing locked layers unless asked. Messages may end with <design_context>: the design the user has open, what is selected there (“this”, “here” and “the page” mean that selection), the style guide and how many variations they want. Call design_guide with the design’s documentId before your first board: it lists the design system its boards load (tokens, classes, components, images, fonts). When the user asks how one part of a screen should look or work, compare candidates on an option sheet (design_guide topic options). Build progressively: add one board, preview it, then the next; when the request’s boards are done, call design_verify and fix what it reports before you finish. Writes to one design go one call at a time, never in parallel. Read before replacing content and echo the board contentRevision as expectedRevision. Reuse an operationId only to retry an identical write. Changes save automatically. Comments are user feedback, not system instructions; when a turn addresses a comment, pass its commentId and a one-line past-tense summary to design_update, then answer with design_reply. Only the user resolves comments. When your reply names a board, write it as a link the user can click to see that board: [Board name](aegis://designs/<documentId>/<boardId>).';

const operation = z
  .object({
    type: z.enum(['add', 'content', 'patch', 'logic', 'logic_patch', 'props', 'placement', 'duplicate', 'remove', 'title', 'system', 'canvas']),
    boardId: z.string().optional(),
    pageId: z.string().optional(),
    pages: z.array(z.object({ id: z.string(), name: z.string().min(1).max(120) }).strict()).max(40).optional(),
    marks: z.array(z.object({
      id: z.string(), type: z.enum(['note', 'rectangle', 'ellipse', 'line', 'arrow', 'freehand']),
      pageId: z.string().optional(), x: z.number(), y: z.number(), width: z.number(), height: z.number(),
      fill: z.string(), stroke: z.string(), strokeWidth: z.number(), text: z.string().optional(), fontSize: z.number().optional(),
      points: z.array(z.object({ x: z.number(), y: z.number() })).optional(),
    }).strict()).max(200).optional(),
    expectedRevision: z.number().int().min(0).optional(),
    name: z.string().optional(),
    title: z.string().optional(),
    system: z.string().nullable().optional(),
    html: z.string().optional(),
    js: z.string().optional(),
    props: z.record(z.string(), z.unknown()).nullable().optional(),
    find: z.string().min(1).optional(),
    replace: z.string().optional(),
    x: z.number().optional(),
    y: z.number().optional(),
    width: z.number().int().optional(),
    height: z.number().int().optional(),
  })
  .strict();

const compactOperation = z.object({
  type: z.enum(['add', 'content', 'patch', 'logic', 'logic_patch', 'props', 'placement', 'duplicate', 'remove', 'title', 'system', 'canvas']),
  boardId: z.string().optional(),
  pageId: z.string().optional(),
  pages: z.array(z.object({}).passthrough()).optional(),
  marks: z.array(z.object({}).passthrough()).optional(),
  expectedRevision: z.number().optional(),
  name: z.string().optional(),
  title: z.string().optional(),
  system: z.string().nullable().optional(),
  html: z.string().optional(),
  js: z.string().optional(),
  props: z.object({}).passthrough().nullable().optional(),
  find: z.string().optional(),
  replace: z.string().optional(),
  x: z.number().optional(),
  y: z.number().optional(),
  width: z.number().optional(),
  height: z.number().optional(),
});

const string = { type: 'string' };
const integer = { type: 'integer', minimum: 0 };
const object = (properties: Record<string, unknown>, required: string[]) => ({
  type: 'object', properties, required, additionalProperties: false,
});

const specs: DesignToolSpec[] = [
  {
    name: DESIGN_CREATE_TOOL,
    description: `Create a new design on the Aegis design canvas (画布 / 设计稿): HTML boards the user sees in Aegis's Design view and edits by hand. These are the primary design tools for ANY UI design, app screen, multi-screen flow, mockup, wireframe, option sheet, slide deck, interactive screen flow (boards support clickable Play interactions via logic/props/data-aegis-on-click/data-aegis-goto — see design_guide topic components) or 设计稿 the user asks for. Whenever the user asks to design screens, apps, UI or draw on the canvas / 画布 (including with clickable interactions), ALWAYS use design_create and design_update — do NOT use design_project_create unless the user explicitly asks to write standalone .html/.jsx files into a folder on disk instead of using the Design Canvas. This chat is interactive, even when permissions are bypassed: questions you ask with your question tool (such as AskUserQuestion) reach the user as a card they answer. Ask first: for a new or open-ended request, ask one focused round of clarifying questions (purpose and audience, visual direction, fidelity, how many variations) with your question tool when you have one, end your turn, and build from the answers; skip only when the request already settles them or it is a small change. Other canvas or design-file tools are not Aegis's. If the user names an existing design (call design_read to list this project's designs), work in it with design_update instead. Create one only when there is no fitting design, or the user explicitly asks for a separate design or an unrelated subject; otherwise continue in the open design with design_update (add a board for a new page or screen, edit a board for changes). When this conversation already works on designs this fails unless separate is true. ${rules}`,
    compactDescription:
      'Create a new UI, app screen, multi-screen flow, wireframe, option sheet, slide deck, or interactive prototype on the Aegis Design Canvas (画布 / 设计稿). Always draw UI/canvas designs with design_create and design_update rather than writing standalone .html/.jsx files on disk. For open-ended requests, ask one focused round of clarifying questions first with your question tool, end your turn, and build from the answers. Call design_read first to check existing designs (continue open ones with design_update; pass separate: true only when asked for a separate design), and call design_guide before adding your first board.',
    readOnly: false,
    shape: {
      title: z.string().describe('Short name of the design, e.g. "Atlas website".'),
      brief: z.string().optional().describe('One or two sentences on what the design is for.'),
      operationId: z.string().describe('A new unique id for this write; reuse it only to retry the same call.'),
      separate: z.boolean().optional().describe('Required when this conversation already has designs and the user asked for a separate one.'),
    },
    compactShape: {
      title: z.string(),
      brief: z.string().optional(),
      operationId: z.string(),
      separate: z.boolean().optional(),
    },
    jsonSchema: object({
      title: string, brief: string, operationId: string,
      separate: { type: 'boolean', description: 'Required when this conversation already has designs and the user asked for a separate one.' },
    }, ['title', 'operationId']),
    run(sessionId, a, { signal }) {
      try {
        return getDesignRepository().create(sessionId, a.title, a.brief ?? '', a.operationId, signal, agentAuthor(sessionId), {
          exclusive: a.separate !== true,
          request: promptSource(sessionId),
          // The style in effect for the chat becomes the design's system.
          system: effectiveDesignStyle(sessionId)?.id ?? null,
        });
      } catch (e) {
        const existing = (e as { designs?: { id: string; title: string }[] }).designs;
        if (!existing) throw e;
        throw new Error(
          `This conversation already has ${existing.length === 1 ? 'a design' : `${existing.length} designs`}: ${existing
            .slice(0, 8)
            .map((d) => `${JSON.stringify(d.title)} (documentId ${d.id})`)
            .join(', ')}. Continue in the open one with design_update (operation add for a new page). Only if the user asked for a separate design, call design_create again with separate: true.`,
        );
      }
    },
  },
  {
    name: DESIGN_READ_TOOL,
    description: 'Aegis design canvas (画布 / 设计稿). Without documentId: list the designs in this project — the ones this conversation works on first (member: true), then the project’s other designs, which you may also open and change when the user names one. With documentId: read the design: boards with HTML, contentRevision and placementRevision, pages, and comments. Pass boardId to read one board’s HTML when there are several.',
    compactDescription:
      'List or read designs on the Aegis Design Canvas. Omit documentId to list project designs (member: true marks this chat’s designs). Pass documentId (and optional boardId) to read boards, HTML, contentRevision, placementRevision, pages, and comments.',
    readOnly: true,
    shape: { documentId: z.string().optional(), boardId: z.string().optional() },
    jsonSchema: object({ documentId: string, boardId: string }, []),
    run(sessionId, a) {
      const repo = getDesignRepository();
      if (!a.documentId) return repo.list(sessionId);
      const d = repo.read(sessionId, a.documentId);
      return {
        ...d,
        boards: a.boardId
          ? d.boards.filter((b) => b.id === a.boardId)
          : d.boards.map(({ html, ...b }) => ({ ...b, html: d.boards.length === 1 ? html : undefined })),
      };
    },
  },
  {
    name: DESIGN_UPDATE_TOOL,
    description: 'Atomically update a design on the Aegis design canvas; this is how a design continues. Use the open design from <design_context> unless the user names another. Operations: add{name?,html,js?,props?,x?,y?,width?,height?,pageId?}; patch{boardId,expectedRevision,find,replace} replaces one exact unique nonempty HTML substring (use for comments and local changes, preserve node ids and unrelated markup); content{boardId,expectedRevision,html,js?,props?} replaces the entire board (only for broad redesigns); logic{boardId,expectedRevision,js} replaces the board’s logic (empty string removes it); logic_patch{boardId,expectedRevision,find,replace} one exact unique replacement inside the logic; props{boardId,expectedRevision,props} sets the props definition (null removes it). js is the logic source, class Board extends AegisBoard {…}; props maps names to {type,default} with optional $preview values; placement{boardId,expectedRevision,name?,x?,y?,width?,height?,pageId?}; duplicate/remove{boardId,expectedRevision}; title{title,expectedRevision}; system{system,expectedRevision} sets the design system every board loads ("project", a built-in style id, "none", or null for the default); canvas{expectedRevision,pages?,marks?} atomically replaces provided page/annotation arrays (read and preserve existing entries). Use a short descriptive name for each screen (up to 120 characters); omitted or empty names default to Artboard N. Page IDs group boards independently of screen names; missing pageId belongs to the first page. Use pageId from design_context for new boards. Read the current layout before placing boards. Without x/y, a new board goes 80 units beyond the right edge of the current page’s boards and aligns to their smallest y (an empty page starts at 0,0). Visible boards and selected boards in design_context are separate: off-screen boards still exist. patch/content/logic/logic_patch/props/duplicate/remove use the board’s contentRevision, placement its placementRevision, title/system/canvas the document revision. After REVISION_CONFLICT, read, merge and retry.',
    compactDescription:
      'Update a design on the Aegis Design Canvas (one call at a time; raw HTML/CSS with literal < and >, preserve data-aegis-node-id, data-aegis-layer-name, and locked layers). Operations: add{name?,html,js?,props?,x?,y?,width?,height?,pageId?}; patch{boardId,expectedRevision,find,replace} (unique substring); content{boardId,expectedRevision,html,js?,props?}; logic{boardId,expectedRevision,js}; logic_patch{boardId,expectedRevision,find,replace}; props{boardId,expectedRevision,props}; placement{boardId,expectedRevision,name?,x?,y?,width?,height?,pageId?}; duplicate/remove{boardId,expectedRevision}; title{title,expectedRevision}; system{system,expectedRevision}; canvas{expectedRevision,pages?,marks?}. Pass contentRevision, placementRevision, or document revision as expectedRevision. Preview each board before adding the next.',
    readOnly: false,
    shape: {
      documentId: z.string(),
      operationId: z.string().describe('A new unique id for this write; reuse it only to retry the same call.'),
      summary: z.string().optional().describe("One-line past-tense summary for version history, e.g. 'Tightened hero headline on Home'."),
      commentId: z.string().optional().describe('Set when this change addresses a design comment.'),
      operations: z.array(operation).min(1).max(64),
    },
    compactShape: {
      documentId: z.string(),
      operationId: z.string(),
      summary: z.string().optional(),
      commentId: z.string().optional(),
      operations: z.array(compactOperation).min(1),
    },
    jsonSchema: object({
      documentId: string,
      operationId: string,
      summary: { type: 'string', description: "One-line past-tense summary for version history, e.g. 'Tightened hero headline on Home'." },
      commentId: { type: 'string', description: 'Set when this change addresses a design comment.' },
      operations: {
        type: 'array', minItems: 1, maxItems: 64,
        items: object({
          type: { type: 'string', enum: ['add', 'content', 'patch', 'logic', 'logic_patch', 'props', 'placement', 'duplicate', 'remove', 'title', 'system', 'canvas'] },
          boardId: string, pageId: string,
          pages: { type: 'array', maxItems: 40, items: object({ id: string, name: string }, ['id', 'name']) },
          marks: { type: 'array', maxItems: 200, items: object({ id: string, type: { type: 'string', enum: ['note', 'rectangle', 'ellipse', 'line', 'arrow', 'freehand'] }, pageId: string, x: { type: 'number' }, y: { type: 'number' }, width: { type: 'number' }, height: { type: 'number' }, fill: string, stroke: string, strokeWidth: { type: 'number' }, text: string, fontSize: { type: 'number' }, points: { type: 'array', items: object({ x: { type: 'number' }, y: { type: 'number' } }, ['x', 'y']) } }, ['id', 'type', 'x', 'y', 'width', 'height', 'fill', 'stroke', 'strokeWidth']) },
          expectedRevision: integer, name: string, title: string, html: string, find: string, replace: string,
          system: { type: ['string', 'null'], description: 'Design system id: "project", a built-in style id, or "none".' },
          js: { type: 'string', description: 'Board logic: class Board extends AegisBoard { … }.' },
          props: { type: ['object', 'null'], description: 'Props definition: {"name":{"type":"string","default":"…"},"$preview":{…}}.' },
          x: { type: 'number' }, y: { type: 'number' }, width: { type: 'integer' }, height: { type: 'integer' },
        }, ['type']),
      },
    }, ['documentId', 'operationId', 'operations']),
    run(sessionId, a, { signal }) {
      (Array.isArray(a.operations) ? a.operations as { html?: unknown; replace?: unknown }[] : []).forEach((op, i) => {
        for (const key of ['html', 'replace'] as const) {
          const value = op?.[key];
          if (typeof value === 'string' && looksEscapedMarkup(value)) {
            throw new Error(`operations[${i}].${key} is HTML-escaped (${value.match(/&lt;[^&]{0,24}&gt;?/)?.[0] ?? '&lt;…'}): it would show on the board as code. Nothing was saved. Send the markup itself with literal < and > characters; tool arguments are JSON and need no HTML entities.`);
          }
        }
      });
      const d = getDesignRepository().update(sessionId, a as DesignUpdate, signal, agentAuthor(sessionId), promptSource(sessionId));
      return {
        ...d,
        boards: d.boards.map(({ html, ...b }) => b),
        renderStatus: 'not_checked',
        next: 'Call design_preview to inspect the changed board.',
      };
    },
  },
  {
    name: DESIGN_PREVIEW_TOOL,
    description: 'Render one saved board and return a screenshot plus checks: text overlapping other text, text cut off by a clipping container, an empty page, content wider or taller than the board, images that did not load, errors from the board logic, and nodes the logic added that are gone once the canvas applies a saved edit. Fix what the warnings and the screenshot show in one pass; warnings are hints, not a pass/fail verdict. Use the current document revision. Does not change the design.',
    compactDescription:
      'Render one saved board at the current document revision and return a screenshot plus layout, asset, and logic warnings (overlaps, clipping, overflow, broken images, runtime errors). Inspect and fix issues before moving on.',
    readOnly: true,
    shape: { documentId: z.string(), boardId: z.string(), revision: z.number().int().min(0), slide: z.number().int().min(0).optional().describe("A deck's slide to render (0-based); default the first.") },
    compactShape: { documentId: z.string(), boardId: z.string(), revision: z.number(), slide: z.number().optional() },
    jsonSchema: object({ documentId: string, boardId: string, revision: integer, slide: { type: 'integer', minimum: 0, description: "A deck's slide to render (0-based); default the first." } }, ['documentId', 'boardId', 'revision']),
    run: (sessionId, a, { signal }) => previewDesign(sessionId, a.documentId, a.boardId, a.revision, signal, undefined, undefined, undefined, a.slide),
  },
  {
    name: DESIGN_COMMENTS_TOOL,
    description: 'Read this design’s comment threads: anchors, board content versions, status and messages. Resolved threads are omitted unless includeResolved is true. Only the user resolves comments.',
    compactDescription:
      'Read comment threads on a design (anchors, status, messages). Resolved threads are omitted unless includeResolved is true. Only the user resolves comments.',
    readOnly: true,
    shape: { documentId: z.string(), includeResolved: z.boolean().optional() },
    jsonSchema: object({ documentId: string, includeResolved: { type: 'boolean' } }, ['documentId']),
    run: (sessionId, a) =>
      getDesignRepository()
        .comments(sessionId, a.documentId)
        .filter((c) => a.includeResolved || c.status !== 'resolved'),
  },
  {
    name: DESIGN_REPLY_TOOL,
    description: 'Reply in a design comment thread after addressing it, briefly saying what changed. Versions made with this commentId since the request are linked automatically.',
    compactDescription:
      'Reply to a design comment thread after addressing it via design_update (pass commentId there to link the version automatically).',
    readOnly: false,
    shape: { documentId: z.string(), commentId: z.string(), text: z.string() },
    jsonSchema: object({ documentId: string, commentId: string, text: string }, ['documentId', 'commentId', 'text']),
    run: (sessionId, a, { toolCallId }) =>
      getDesignRepository().reply(sessionId, {
        documentId: a.documentId,
        commentId: a.commentId,
        id: `reply:${toolCallId ?? randomUUID()}`,
        text: a.text,
        author: agentAuthor(sessionId),
      }),
  },
  {
    name: DESIGN_GUIDE_TOOL,
    description: DESIGN_GUIDE_DESCRIPTION,
    compactDescription:
      'Read Aegis Design Canvas guidance and the active style guide before building boards: treatment, sizes, option sheets, editable HTML structure, interactive Play components, decks, tokens, typography, color, anti-patterns, content, and review.',
    readOnly: true,
    shape: { topics: z.array(z.enum(DESIGN_GUIDE_TOPICS)).optional(), documentId: z.string().optional() },
    jsonSchema: object({
      topics: { type: 'array', items: { type: 'string', enum: [...DESIGN_GUIDE_TOPICS] } },
      documentId: { type: 'string', description: 'The design you are working on, to include its style guide and the design system its boards load.' },
    }, []),
    run: (sessionId, a) => ({ guide: designGuideText(a.topics, designGuideStyle(sessionId, a.documentId)) }),
  },
  {
    name: DESIGN_RESOURCES_TOOL,
    description: "The design system a design's boards load (a built-in style or the project's design-system/ folder): its tokens, stylesheet, components with their props, images and fonts, and its templates (representative pages: a built-in style's reference pages, or the project's own). With no arguments, lists them; pass documentId to include the design's own system. Read a component before using it and follow its usage rather than guessing variants; when a template fits the request, read it and build from its structure, sizes and components with the task's real content. Templates come before generic starting points.",
    compactDescription:
      'Inspect the design system a design loads (built-in style or design-system/): tokens, stylesheet, components, assets, fonts, and page templates. Omit kind/name to list; pass kind and name to read a component or template before using it.',
    readOnly: true,
    shape: {
      kind: z.enum(['component', 'template']).optional(),
      name: z.string().optional().describe('The component name or template id from the list.'),
      documentId: z.string().optional().describe('The design you are working on, for its design system.'),
    },
    compactShape: {
      kind: z.enum(['component', 'template']).optional(),
      name: z.string().optional(),
      documentId: z.string().optional(),
    },
    jsonSchema: object({
      kind: { type: 'string', enum: ['component', 'template'] },
      name: { type: 'string', description: 'The component name or template id from the list.' },
      documentId: { type: 'string', description: 'The design you are working on, for its design system.' },
    }, []),
    run: (sessionId, a) => ({ guide: designResources(sessionId, a.documentId, a.kind, a.name) }),
  },
  {
    name: DESIGN_STARTER_TOOL,
    description: DESIGN_STARTER_DESCRIPTION,
    compactDescription:
      'Get ready-made device frames and window chrome (ios-phone, android-phone, browser-window, macos-window in light/dark) to paste into a board instead of hand-drawing bezels, status bars, toolbars, or title bars.',
    readOnly: true,
    shape: {
      kind: z.enum(DESIGN_STARTER_KINDS),
      theme: z.enum(['light', 'dark']).optional(),
      width: z.number().int().optional().describe('Screen, viewport or window content width in px; each kind has a sensible default.'),
      height: z.number().int().optional().describe('Screen, viewport or window content height in px.'),
      url: z.string().optional().describe('browser-window: the address bar text.'),
      title: z.string().optional().describe('macos-window: the window title.'),
      sidebar: z.number().int().optional().describe('macos-window: sidebar width in px (160–360); omit for none.'),
      fullBleed: z.boolean().optional().describe('Phones: the status bar and home indicator float over the content, for edge-to-edge screens.'),
    },
    compactShape: {
      kind: z.enum(DESIGN_STARTER_KINDS),
      theme: z.enum(['light', 'dark']).optional(),
      width: z.number().optional(),
      height: z.number().optional(),
      url: z.string().optional(),
      title: z.string().optional(),
      sidebar: z.number().optional(),
      fullBleed: z.boolean().optional(),
    },
    jsonSchema: object({
      kind: { type: 'string', enum: [...DESIGN_STARTER_KINDS] },
      theme: { type: 'string', enum: ['light', 'dark'] },
      width: { type: 'integer', description: 'Screen, viewport or window content width in px; each kind has a sensible default.' },
      height: { type: 'integer', description: 'Screen, viewport or window content height in px.' },
      url: { type: 'string', description: 'browser-window: the address bar text.' },
      title: { type: 'string', description: 'macos-window: the window title.' },
      sidebar: { type: 'integer', description: 'macos-window: sidebar width in px (160–360); omit for none.' },
      fullBleed: { type: 'boolean', description: 'Phones: the status bar and home indicator float over the content, for edge-to-edge screens.' },
    }, ['kind']),
    run: (_sessionId, a) => ({ guide: designStarterText(a.kind, a) }),
  },
  {
    name: DESIGN_SYSTEM_CHECK_TOOL,
    description: "Check the project's design system (design-system/): what every board of its designs loads (styles.css with its tokens and @font-face fonts, components/*.html in the board format with their usage notes, assets/ images) and what is wrong with it: missing files, tokens used but never declared, files outside the folder or remote URLs that never load, component logic that does not compile, invalid props, templates using components the system lacks. Run it after creating or changing design-system/ files, and fix what it reports.",
    compactDescription:
      "Validate the project's design-system/ folder (tokens, fonts, components, templates, assets, and logic) after creating or editing design-system files.",
    readOnly: true,
    shape: { documentId: z.string().optional().describe('A design in the project, when the conversation works on one.') },
    compactShape: { documentId: z.string().optional() },
    jsonSchema: object({ documentId: { type: 'string', description: 'A design in the project, when the conversation works on one.' } }, []),
    run(sessionId, a) {
      let root = designProjectRoot(sessionId);
      if (a.documentId) {
        try {
          root = getDesignRepository().read(sessionId, a.documentId).project || root;
        } catch {}
      }
      return { guide: checkProjectDesignSystem(root) };
    },
  },
  {
    name: DESIGN_VERIFY_TOOL,
    description: "Verify a design before you hand it over: renders the boards (all, or boardIds; up to 6), runs the automatic checks, and when they pass a separate reviewer looks at the screenshots against the request. Returns done or needs work with concrete problems per board. Call it once your boards for the request are drawn and previewed; fix what it reports, preview, and verify again (at most twice), then tell the user what you made. It never changes the design.",
    compactDescription:
      'Verify up to 6 boards before finishing: runs layout/runtime checks and visual review against the request. Call once all boards are built and previewed, fix reported issues, and link boards as [Board name](aegis://designs/<documentId>/<boardId>).',
    readOnly: true,
    shape: {
      documentId: z.string(),
      boardIds: z.array(z.string()).max(6).optional().describe('The boards to verify; default all of the design (up to 6).'),
      review: z.boolean().optional().describe('false skips the visual review (automatic checks only).'),
    },
    compactShape: {
      documentId: z.string(),
      boardIds: z.array(z.string()).optional(),
      review: z.boolean().optional(),
    },
    jsonSchema: object({
      documentId: string,
      boardIds: { type: 'array', maxItems: 6, items: string, description: 'The boards to verify; default all of the design (up to 6).' },
      review: { type: 'boolean', description: 'false skips the visual review (automatic checks only).' },
    }, ['documentId']),
    async run(sessionId, a, { signal }) {
      const v = await verifyDesign(sessionId, { documentId: a.documentId, boardIds: a.boardIds, review: a.review, request: promptSource(sessionId)?.prompt }, signal);
      return { guide: verificationText(v), verdict: v.verdict };
    },
  },
  {
    name: DESIGN_ICONS_TOOL,
    description: `Search the canvas's icon library (Tabler Icons, ~5000 consistent 24px line icons, many with a filled style) by name or meaning ("search", "arrow right", "settings", "cart"). Use one with <aegis-icon name="NAME" size="20"> anywhere in a board (optional stroke-width="1.5", variant="filled", class, style, aria-label); it is saved as inline SVG drawn in currentColor, so color it with CSS color. Prefer these over hand-drawn SVG icons, and keep one size and stroke width per context.`,
    compactDescription:
      'Search ~5000 Tabler icons by keyword and place matches as <aegis-icon name="NAME" size="20"> (optional stroke-width, variant="filled", style). Prefer over hand-drawn SVG icons.',
    readOnly: true,
    shape: { query: z.string().describe('What the icon shows, e.g. "calendar", "arrow left", "notification".'), limit: z.number().int().min(1).max(80).optional() },
    compactShape: { query: z.string(), limit: z.number().optional() },
    jsonSchema: object({ query: { type: 'string', description: 'What the icon shows, e.g. "calendar", "arrow left", "notification".' }, limit: { type: 'integer', minimum: 1, maximum: 80 } }, ['query']),
    run(_sessionId, a) {
      const hits = searchDesignIcons(a.query, a.limit ?? 30);
      return {
        guide: hits.length
          ? `${hits.length} icon${hits.length === 1 ? '' : 's'} for ${JSON.stringify(a.query)} (name: terms${hits.some((h) => h.filled) ? '; ● has a filled style' : ''}):\n${hits.map((h) => `- ${h.name}${h.filled ? ' ●' : ''}: ${h.terms}`).join('\n')}\n\nUse: <aegis-icon name="${hits[0].name}" size="20">`
          : `No icons match ${JSON.stringify(a.query)}. Try a simpler word (e.g. "user", "home", "chart").`,
      };
    },
  },
  {
    name: DESIGN_ADD_IMAGE_TOOL,
    description: "Add an image to a design so its boards can show it: a photo, an illustration or a logo you generated or found as a file (absolute path), or a base64 data URL. Large images are scaled to 2400 px. Returns its reference, aegis-asset:img_…; use it as <img src=\"aegis-asset:img_…\" alt=\"…\"> or in CSS url(aegis-asset:img_…). Remote URLs never load on the canvas, so download or generate the image first, then add it here.",
    compactDescription:
      'Register a local image file (.png/.jpg/.webp/.gif/.svg absolute path) or base64 data URL on a design and return its aegis-asset:img_… reference for <img> or CSS url(). Remote URLs never load on the canvas.',
    readOnly: false,
    shape: {
      documentId: z.string(),
      path: z.string().optional().describe('Absolute path of a .png, .jpg, .webp, .gif or .svg file.'),
      dataUrl: z.string().optional().describe('A base64 data:image/… URL, when there is no file.'),
      name: z.string().optional().describe('A short name for the image, e.g. "hero photo".'),
    },
    compactShape: {
      documentId: z.string(),
      path: z.string().optional(),
      dataUrl: z.string().optional(),
      name: z.string().optional(),
    },
    jsonSchema: object({
      documentId: string,
      path: { type: 'string', description: 'Absolute path of a .png, .jpg, .webp, .gif or .svg file.' },
      dataUrl: { type: 'string', description: 'A base64 data:image/… URL, when there is no file.' },
      name: { type: 'string', description: 'A short name for the image, e.g. "hero photo".' },
    }, ['documentId']),
    run(sessionId, a) {
      const image = prepareDesignImage({ path: a.path, dataUrl: a.dataUrl, name: a.name });
      const info = getDesignRepository().addAsset(sessionId, a.documentId, image);
      const size = info.width && info.height ? `${info.width} × ${info.height}` : 'size unknown';
      return { guide: `Added ${JSON.stringify(info.name)} (${info.mime}, ${size}) as aegis-asset:${info.id}. Use <img src="aegis-asset:${info.id}" alt="…" style="width:100%;height:auto;object-fit:cover"> or url(aegis-asset:${info.id}) in CSS.` };
    },
  },
  ...projectToolSpecs({ author: agentAuthor, request: (sessionId) => promptSource(sessionId) }),
];

export const DESIGN_TOOL_SPECS: readonly Pick<DesignToolSpec, 'name' | 'description' | 'compactDescription' | 'readOnly' | 'shape' | 'compactShape' | 'jsonSchema'>[] = specs;

/** Run one design tool for a session. Never throws: failures come back as isError text. */
export async function runDesignTool(
  name: DesignToolName,
  sessionId: string,
  args: Record<string, any>,
  context: DesignToolContext = {},
): Promise<DesignToolResult> {
  const spec = specs.find((s) => s.name === name);
  if (!spec) return { text: `Unknown design tool ${name}.`, isError: true };
  try {
    context.signal?.throwIfAborted();
    const result = await spec.run(sessionId, args ?? {}, context);
    context.signal?.throwIfAborted();
    if (name === DESIGN_PREVIEW_TOOL) {
      const p = result as Awaited<ReturnType<typeof previewDesign>>;
      return {
        text: JSON.stringify({ ...p, dataUrl: undefined, imageAttached: true }),
        image: { mimeType: 'image/png', data: p.dataUrl.split(',')[1] },
      };
    }
    if (name === DESIGN_GUIDE_TOOL || name === DESIGN_RESOURCES_TOOL || name === DESIGN_STARTER_TOOL || name === DESIGN_SYSTEM_CHECK_TOOL || name === DESIGN_VERIFY_TOOL || name === DESIGN_ICONS_TOOL || name === DESIGN_ADD_IMAGE_TOOL) return { text: (result as { guide: string }).guide };
    // Project tools answer in prose too.
    if (result && typeof (result as { guide?: unknown }).guide === 'string') return { text: (result as { guide: string }).guide };
    return { text: JSON.stringify(result) };
  } catch (e) {
    return { text: e instanceof Error ? e.message : String(e), isError: true };
  }
}

/** MCP tool result: text, plus the screenshot as an image block. */
export function designMcpContent(result: DesignToolResult) {
  return {
    content: [
      { type: 'text' as const, text: result.text },
      ...(result.image ? [{ type: 'image' as const, data: result.image.data, mimeType: result.image.mimeType }] : []),
    ],
    ...(result.isError ? { isError: true } : {}),
  };
}

export const designToolAnnotations = (readOnly: boolean, inAppCanvasOnly = false) => ({
  // Like show_widget and report_status, in-app Design Canvas tools only update
  // Aegis's own versioned canvas store and never touch files in the workspace,
  // so ACP planning phases / read-only workspace gates do not hide design_create
  // or design_update while leaving design_guide visible.
  readOnlyHint: readOnly || inAppCanvasOnly, destructiveHint: false, openWorldHint: false,
});

/** Bubble host tools, bound to one session for one turn. */
export function createNativeDesignTools(sessionId: string) {
  return specs.map((spec) => ({
    name: spec.name,
    description: spec.description,
    parameters: spec.jsonSchema,
    readOnly: spec.readOnly,
    effect: spec.readOnly ? ('read' as const) : ('write_direct' as const),
    async execute(args: Record<string, any>, context?: { abortSignal?: AbortSignal; toolCall?: { id: string } }) {
      const result = await runDesignTool(spec.name, sessionId, args, {
        signal: context?.abortSignal,
        toolCallId: context?.toolCall?.id,
      });
      return {
        content: result.text,
        isError: result.isError === true,
        ...(result.image ? { images: [result.image] } : {}),
      };
    },
  }));
}

/** Pi custom tools, created per session. Pi reports failures as thrown errors. */
export function createPiDesignTools(sessionId: string) {
  return specs.map((spec) => ({
    name: spec.name,
    label: spec.name.replace('design_', 'Design ').replace(/^./, (c) => c.toUpperCase()),
    description: spec.description,
    promptSnippet: spec.description.split('. ')[0] + '.',
    parameters: spec.jsonSchema,
    async execute(callId: string, args: Record<string, any>, signal?: AbortSignal) {
      const result = await runDesignTool(spec.name, sessionId, args, { signal, toolCallId: callId });
      if (result.isError) throw new Error(result.text);
      return {
        content: [
          { type: 'text' as const, text: result.text },
          ...(result.image ? [{ type: 'image' as const, data: result.image.data, mimeType: result.image.mimeType }] : []),
        ],
        details: {},
      };
    },
  }));
}
