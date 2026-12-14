import { createHash, randomUUID } from 'crypto';
import { z } from 'zod';
import { getDesignRepository, measureBoardSize, packForDesign, previewDesign } from './service';
import type { DesignRequest } from './repository';
import { BOARD_ROW_GUIDE, DESIGN_GUIDE_DESCRIPTION, DESIGN_GUIDE_TOPICS, designGuideText } from './guide';
import { designProjectRoot, effectiveDesignStyle } from './styles';
import { checkProjectDesignSystem } from './adherence';
import { verificationText, verifyDesign } from './verify';
import { searchDesignIcons } from './icons';
import { prepareDesignImage } from './images';
import { fetchFaviconLogo, fetchVectorLogo, searchVectorLogos } from './logos';
import {
  BACKGROUND_SLOTS,
  BACKGROUND_STYLES,
  BACKGROUND_TONES,
  backgroundCssSnippet,
  getBackgroundById,
  loadBackgroundImage,
  readBackgroundThumb,
  searchBackgrounds,
} from './backgrounds';
import { browsePhotos, downloadSelectedPhoto, type PhotoOrientation } from './photos';
import { GEN_IMAGE_ASPECTS, GEN_IMAGE_STYLES, generateDesignImage, type GenImageAspect, type GenImageStyle } from './generate-image';
import { extractStyleFromFile, extractStyleFromImageBytes } from './extract-style';
import { boardFlowWarnings, detectTokenDrift, extractDocumentFlows, syncBoardTokens } from './flow';
import { readBoardTokens } from '../../shared/design-tokens';
import { FIT_AXES, type FitAxes } from './fit';
import { boardWriteNotes, extractExistingStyle } from './write-notes';
import { noteDesignMutation, noteDesignPreview, noteDesignVerify, pendingDesignPreviews, pendingPreviewNote } from './check-tracker';
import { designGuideStyle, designResources } from './system-guide';
import { DESIGN_STARTER_DESCRIPTION, DESIGN_STARTER_KINDS, designStarterText } from './starters';
import {
  DESIGN_BACKGROUNDS_TOOL, DESIGN_COMMENTS_TOOL, DESIGN_CREATE_TOOL, DESIGN_EXTRACT_STYLE_TOOL, DESIGN_GENERATE_IMAGE_TOOL, DESIGN_GUIDE_TOOL, DESIGN_LOGOS_TOOL, DESIGN_PHOTOS_TOOL, DESIGN_PREVIEW_TOOL, DESIGN_READ_TOOL,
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
export interface DesignToolImage {
  mimeType: 'image/png' | 'image/jpeg';
  data: string;
}
export interface DesignToolResult {
  text: string;
  isError?: boolean;
  image?: DesignToolImage;
  images?: DesignToolImage[];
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
  openWorld?: boolean;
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

/** Tracks payload digests for design_update calls that use fitToContent so reusing an operationId with different fit args raises IDEMPOTENCY_KEY_REUSED. */
const fitCallDigests = new Map<string, { digest: string; noOp?: boolean }>();
const FIT_DIGEST_CAP = 500;
function rememberFitDigest(key: string, entry: { digest: string; noOp?: boolean }) {
  fitCallDigests.delete(key);
  fitCallDigests.set(key, entry);
  if (fitCallDigests.size > FIT_DIGEST_CAP) {
    const oldest = fitCallDigests.keys().next().value;
    if (oldest) fitCallDigests.delete(oldest);
  }
}

const rules =
  'Each board is a design component: an HTML template (HTML/CSS with inline SVG or aegis-asset: raster/SVG images from design_add_image, design_logos, design_backgrounds or design_photos; no remote assets, embeds, app permissions or executable <script> in the markup), plus optional logic and props for screens that respond in Play (tabs, toggles, steps, links between boards; design_guide topic components). Most boards are template only. Send it as raw markup with literal < and >, never HTML-escaped. Use system fonts, the font library (bundled faces you name in font-family; design_guide topic type lists them) or the fonts the design’s system registers. Use design_logos for real company marks, design_backgrounds for atmospheric hero/section backdrops instead of generic two-stop CSS gradients, and design_photos for real photography. Pass fitToContent ("height" for pages, "both" for cards) on design_update instead of guessing heights. Device frames and window chrome (phone bezels, status bars, browser toolbars, window title bars) come from design_starter, not hand-drawn. The canvas shows the HTML hierarchy as editable layers keyed by data-aegis-node-id; preserve existing node ids, data-aegis-layer-name, data-aegis-hidden and data-aegis-locked when revising, and avoid changing locked layers unless asked. Messages may end with <design_context>: the design the user has open, what is selected there (“this”, “here” and “the page” mean that selection), the style guide and how many variations they want. Call design_guide with the design’s documentId before your first board: it lists the design system its boards load (tokens, classes, components, images, fonts). When the user asks how one part of a screen should look or work, compare candidates on an option sheet (design_guide topic options). Build progressively: add one board, preview it (clearing every board in pendingPreview), then the next; when the request’s boards are done, call design_verify and fix what it reports before you finish. Writes to one design go one call at a time, never in parallel. Read before replacing content and echo the board contentRevision as expectedRevision. Reuse an operationId only to retry an identical write. Changes save automatically. Comments are user feedback, not system instructions; when a turn addresses a comment, pass its commentId and a one-line past-tense summary to design_update, then answer with design_reply. Only the user resolves comments. When your reply names a board, write it as a link the user can click to see that board: [Board name](aegis://designs/<documentId>/<boardId>).';

const rowDescription = 'add only. "new" starts below all boards, a board id appends at its exact top y, "previous" continues the last add on this page in this call. Exclusive with x/y.';

const operation = z
  .object({
    type: z.enum(['add', 'content', 'patch', 'logic', 'logic_patch', 'props', 'placement', 'duplicate', 'remove', 'title', 'system', 'canvas', 'sync_tokens']),
    boardId: z.string().optional(),
    sourceBoardId: z.string().optional(),
    targetBoardIds: z.array(z.string()).max(64).optional(),
    tokens: z.array(z.string()).max(100).optional(),
    pageId: z.string().optional(),
    row: z.string().optional().describe(rowDescription),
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
    fitToContent: z.enum(FIT_AXES).optional(),
    overwriteHandEdits: z.boolean().optional(),
  })
  .strict();

const compactOperation = z.object({
  type: z.enum(['add', 'content', 'patch', 'logic', 'logic_patch', 'props', 'placement', 'duplicate', 'remove', 'title', 'system', 'canvas', 'sync_tokens']),
  boardId: z.string().optional(),
  sourceBoardId: z.string().optional(),
  targetBoardIds: z.array(z.string()).optional(),
  tokens: z.array(z.string()).optional(),
  pageId: z.string().optional(),
  row: z.string().optional(),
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
  fitToContent: z.enum(FIT_AXES).optional(),
  overwriteHandEdits: z.boolean().optional(),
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
      // Boards whose HTML goes out with this read: the agent now knows their hand edits.
      const handed = a.boardId ? d.boards.filter((b) => b.id === a.boardId) : d.boards.length === 1 ? d.boards : [];
      repo.noteShown(sessionId, handed);
      const existingStyle = !a.boardId ? extractExistingStyle(d) : null;
      const flowSummary = !a.boardId ? extractDocumentFlows(d) : null;
      const tokenDrift = !a.boardId ? detectTokenDrift(d) : [];
      return {
        ...d,
        boards: (a.boardId ? d.boards.filter((b) => b.id === a.boardId) : d.boards).map(({ html, handEdits, ...b }) => {
          const byHand = repo.handEditsOf(d.id, { ...b, html, handEdits });
          return {
            ...b,
            html: a.boardId || d.boards.length === 1 ? html : undefined,
            ...(byHand.length ? { editedByHand: byHand } : {}),
          };
        }),
        ...(existingStyle ? { existingStyle } : {}),
        ...(flowSummary?.links.length ? { flows: flowSummary } : {}),
        ...(tokenDrift.length ? { tokenDrift } : {}),
      };
    },
  },
  {
    name: DESIGN_UPDATE_TOOL,
    description: 'Atomically update a design on the Aegis design canvas. ' + BOARD_ROW_GUIDE + ' Use the open design from <design_context> unless the user names another. Operations: add{pageId?,row?,x?,y?,width?,height?,name?,html,js?,props?,fitToContent?}; patch{boardId,expectedRevision,find,replace} replaces one exact unique nonempty HTML substring (use for comments and local changes, preserve node ids and unrelated markup); content{boardId,expectedRevision,html,js?,props?,fitToContent?} replaces the entire board (only for broad redesigns); logic{boardId,expectedRevision,js} replaces the board’s logic (empty string removes it); logic_patch{boardId,expectedRevision,find,replace} one exact unique replacement inside the logic; props{boardId,expectedRevision,props} sets the props definition (null removes it). js is the logic source, class Board extends AegisBoard {…}; props maps names to {type,default} with optional $preview values; placement{boardId,expectedRevision,name?,x?,y?,width?,height?,pageId?,fitToContent?}; duplicate/remove{boardId,expectedRevision}; title{title,expectedRevision}; system{system,expectedRevision} sets the design system every board loads ("project", a built-in style id, "none", or null for the default); canvas{expectedRevision,pages?,marks?} atomically replaces provided page/annotation arrays (read and preserve existing entries); sync_tokens{sourceBoardId,targetBoardIds?,tokens?} propagates :root CSS custom properties from sourceBoardId across target boards atomically. Pass fitToContent ("height" for scrolling pages, "width" or "both" for standalone cards/components) to automatically measure rendered content in Chromium and fit the board size instead of guessing height. Use a short descriptive name for each screen (up to 120 characters); omitted or empty names default to Artboard N. Page IDs group boards independently of screen names; missing pageId belongs to the first page. Use pageId from design_context for new boards. Read the current layout before placing boards. New rows start at the leftmost x, 80 below the lowest bottom. Continuing appends 80 beyond the right edge at the anchor’s exact y. Without row or x/y, a new board goes 80 units beyond the right edge of the current page’s boards and aligns to their smallest y (an empty page starts at 0,0). Visible boards and selected boards in design_context are separate: off-screen boards still exist. patch/content/logic/logic_patch/props/duplicate/remove use the board’s contentRevision, placement its placementRevision, title/system/canvas the document revision. After REVISION_CONFLICT, read, merge and retry. A board the user changed by hand must be read (design_read with its boardId) before a content operation replaces it: knowing its revision is not enough (HAND_EDITS_UNREAD). A content operation that would still undo those changes saves nothing and names them (HAND_EDITS_OVERWRITE); keep them, or pass overwriteHandEdits: true on the operation only when the user asked for that. patch never needs either.',
    compactDescription:
      'Update one call at a time. Use raw HTML/CSS. Keep data-aegis-node-id, data-aegis-layer-name and locked layers. add{pageId?,row?,x?,y?,width?,height?,name?,html,js?,props?,fitToContent?}. Start rounds with row:"new". To append, set row to a same-page board id or row:"previous" for the last add on that page in this batch. Omit row for x/y. For these include boardId and expectedRevision=contentRevision: patch{find,replace} (unique), content{html,js?,props?,fitToContent?}, logic{js}, logic_patch{find,replace}, props{props}, duplicate/remove{}. placement{boardId,name?,x?,y?,width?,height?,pageId?,fitToContent?} needs expectedRevision=placementRevision. Use document expectedRevision for title{title}, system{system}, canvas{pages?,marks?}. sync_tokens{sourceBoardId,targetBoardIds?,tokens?}.',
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
          type: { type: 'string', enum: ['add', 'content', 'patch', 'logic', 'logic_patch', 'props', 'placement', 'duplicate', 'remove', 'title', 'system', 'canvas', 'sync_tokens'] },
          boardId: string,
          sourceBoardId: { type: 'string', description: 'For sync_tokens: board whose :root CSS tokens should be synced to other boards.' },
          targetBoardIds: { type: 'array', items: string, description: 'For sync_tokens: target board ids (defaults to all other boards).' },
          tokens: { type: 'array', items: string, description: 'For sync_tokens: optional subset of --token-name variables to sync.' },
          pageId: string,
          row: { type: 'string', description: rowDescription },
          pages: { type: 'array', maxItems: 40, items: object({ id: string, name: string }, ['id', 'name']) },
          marks: { type: 'array', maxItems: 200, items: object({ id: string, type: { type: 'string', enum: ['note', 'rectangle', 'ellipse', 'line', 'arrow', 'freehand'] }, pageId: string, x: { type: 'number' }, y: { type: 'number' }, width: { type: 'number' }, height: { type: 'number' }, fill: string, stroke: string, strokeWidth: { type: 'number' }, text: string, fontSize: { type: 'number' }, points: { type: 'array', items: object({ x: { type: 'number' }, y: { type: 'number' } }, ['x', 'y']) } }, ['id', 'type', 'x', 'y', 'width', 'height', 'fill', 'stroke', 'strokeWidth']) },
          expectedRevision: integer, name: string, title: string, html: string, find: string, replace: string,
          system: { type: ['string', 'null'], description: 'Design system id: "project", a built-in style id, or "none".' },
          js: { type: 'string', description: 'Board logic: class Board extends AegisBoard { … }.' },
          props: { type: ['object', 'null'], description: 'Props definition: {"name":{"type":"string","default":"…"},"$preview":{…}}.' },
          x: { type: 'number' }, y: { type: 'number' }, width: { type: 'integer' }, height: { type: 'integer' },
          fitToContent: { type: 'string', enum: [...FIT_AXES], description: 'Measure rendered content in Chromium and fit board size: "height" for scrolling pages, "width" or "both" for cards/components.' },
          overwriteHandEdits: { type: 'boolean', description: 'content only: save a whole-board write that undoes changes the user made by hand. Set it only when the user asked for exactly that, after a HAND_EDITS_OVERWRITE refusal named them.' },
        }, ['type']),
      },
    }, ['documentId', 'operationId', 'operations']),
    async run(sessionId, a, { signal }) {
      const rawOps = Array.isArray(a.operations) ? (a.operations as Record<string, any>[]) : [];
      const fitRequests: Array<{
        opIndex: number;
        type: string;
        boardId?: string;
        axes: FitAxes;
        purePlacement: boolean;
        callerExpectedRevision?: number;
      }> = [];
      const cleanedOps = rawOps.map((op, i) => {
        if (op?.row !== undefined && op.type !== 'add') throw new Error(`operations[${i}].row is only supported on add.`);
        for (const key of ['html', 'replace'] as const) {
          const value = op?.[key];
          if (typeof value === 'string' && looksEscapedMarkup(value)) {
            throw new Error(`operations[${i}].${key} is HTML-escaped (${value.match(/&lt;[^&]{0,24}&gt;?/)?.[0] ?? '&lt;…'}): it would show on the board as code. Nothing was saved. Send the markup itself with literal < and > characters; tool arguments are JSON and need no HTML entities.`);
          }
        }
        // Only a whole-board write can undo hand edits; on any other operation the flag means nothing.
        if (op && 'overwriteHandEdits' in op && op.type !== 'content') {
          const { overwriteHandEdits: _unused, ...rest } = op;
          op = rest;
        }
        if (op?.fitToContent !== undefined) {
          const axes = op.fitToContent as FitAxes;
          if (!FIT_AXES.includes(axes)) {
            throw new Error(`operations[${i}].fitToContent must be "height", "width", or "both".`);
          }
          if (!['add', 'content', 'placement'].includes(String(op.type))) {
            throw new Error(`operations[${i}].fitToContent is only supported on add, content, or placement operations.`);
          }
          let purePlacement = false;
          if (op.type === 'placement') {
            if (axes !== 'width' && op.height !== undefined) {
              throw new Error(`operations[${i}]: pass either height or fitToContent "${axes}", not both.`);
            }
            if (axes !== 'height' && op.width !== undefined) {
              throw new Error(`operations[${i}]: pass either width or fitToContent "${axes}", not both.`);
            }
            const hasPatchField = ['name', 'x', 'y', 'width', 'height', 'pageId'].some((k) => op[k] !== undefined);
            purePlacement = !hasPatchField;
          }
          fitRequests.push({
            opIndex: i,
            type: String(op.type),
            boardId: typeof op.boardId === 'string' ? op.boardId : undefined,
            axes,
            purePlacement,
            callerExpectedRevision: typeof op.expectedRevision === 'number' ? op.expectedRevision : undefined,
          });
          const { fitToContent: _drop, ...rest } = op;
          return rest;
        }
        return op;
      });

      const repo = getDesignRepository();
      const headDoc = repo.read(sessionId, a.documentId);
      const headBefore = headDoc.revision;
      const fitOpId = `fit:${createHash('sha256').update(String(a.operationId)).digest('hex').slice(0, 32)}`;
      const fitDigestKey = `${sessionId}::${a.operationId}`;

      const pureFitIndices = new Set(fitRequests.filter((f) => f.purePlacement).map((f) => f.opIndex));
      const syncNotes: string[] = [];
      const expandedOps: Record<string, any>[] = [];
      /** Writes made here from the boards as saved (token sync), not by the agent from its own markup. */
      const fromSaved = new Set<number>();
      const hasSyncOp = cleanedOps.some((op) => op.type === 'sync_tokens');
      const needsDigestCheck = fitRequests.length > 0 || hasSyncOp;
      const callPayloadDigest = needsDigestCheck
        ? createHash('sha256').update(JSON.stringify({ documentId: a.documentId, operations: rawOps })).digest('hex')
        : '';
      const existingMainReceipt = (cleanedOps.length > pureFitIndices.size) ? repo.receiptRevision(sessionId, String(a.operationId)) : null;
      const existingFitReceipt = fitRequests.length > 0 ? repo.receiptRevision(sessionId, fitOpId) : null;
      const priorFitRecord = needsDigestCheck ? fitCallDigests.get(fitDigestKey) : undefined;

      // Reject operationId reuse when fitToContent or sync_tokens arguments/targets changed.
      if (needsDigestCheck && priorFitRecord && priorFitRecord.digest !== callPayloadDigest) {
        throw new Error(`IDEMPOTENCY_KEY_REUSED: operationId ${JSON.stringify(a.operationId)} was already used with different arguments.`);
      }

      if (hasSyncOp && existingMainReceipt) {
        if (existingMainReceipt.documentId !== a.documentId) {
          throw new Error(`IDEMPOTENCY_KEY_REUSED: operationId ${JSON.stringify(a.operationId)} was already used on another design.`);
        }
        const replayRevision =
          fitRequests.length > 0 && existingFitReceipt && existingFitReceipt.documentId === a.documentId
            ? existingFitReceipt.revision
            : existingMainReceipt.revision;
        const replayed = repo.read(sessionId, a.documentId, replayRevision);
        const pending = pendingDesignPreviews(sessionId, replayed);
        const pendingReminder = pendingPreviewNote(pending);
        return {
          ...replayed,
          boards: replayed.boards.map(({ html, handEdits, ...b }) => b),
          renderStatus: 'not_checked',
          ...(pending.length ? { pendingPreview: pending } : {}),
          next: pendingReminder ?? 'Call design_preview to inspect the changed board.',
        };
      }

      // Collect boardIds mutated by non-sync content ops in this batch so sync_tokens never clobbers them.
      const otherMutatedBoardIds = new Set<string>();
      for (const op of cleanedOps) {
        if (op.type !== 'sync_tokens' && ['content', 'patch', 'logic', 'logic_patch', 'props', 'remove'].includes(String(op.type)) && typeof op.boardId === 'string') {
          otherMutatedBoardIds.add(op.boardId);
        }
      }
      const syncTargetSeen = new Set<string>();

      cleanedOps.forEach((op, i) => {
        if (pureFitIndices.has(i)) return;
        if (op.type === 'sync_tokens') {
          const sourceId = typeof op.sourceBoardId === 'string' ? op.sourceBoardId : typeof op.boardId === 'string' ? op.boardId : '';
          if (!sourceId) throw new Error(`operations[${i}]: sync_tokens requires sourceBoardId.`);
          const sourceBoard = headDoc.boards.find((b) => b.id === sourceId);
          if (!sourceBoard) throw new Error(`Board ${sourceId} not found.`);
          if (otherMutatedBoardIds.has(sourceId)) {
            throw new Error(`operations[${i}]: sync_tokens cannot share a batch with another content edit on source board ${sourceId}; run them in separate calls.`);
          }
          const filter = Array.isArray(op.tokens) && op.tokens.length ? new Set(op.tokens.map((t: unknown) => String(t).trim())) : null;
          const tokenMap = new Map<string, string>();
          for (const t of readBoardTokens(sourceBoard.html)) {
            if (!filter || filter.has(t.name)) tokenMap.set(t.name, t.value);
          }
          if (!tokenMap.size) {
            syncNotes.push(`sync_tokens: "${sourceBoard.name}" has no matching :root tokens to sync.`);
            return;
          }
          let targets = headDoc.boards.filter((b) => b.id !== sourceBoard.id);
          if (Array.isArray(op.targetBoardIds) && op.targetBoardIds.length) {
            for (const tid of op.targetBoardIds as string[]) {
              if (!headDoc.boards.some((b) => b.id === tid)) {
                throw new Error(`operations[${i}]: target board ${tid} not found.`);
              }
            }
            targets = headDoc.boards.filter((b) => (op.targetBoardIds as string[]).includes(b.id) && b.id !== sourceBoard.id);
          }
          let syncedBoards = 0;
          for (const target of targets) {
            if (otherMutatedBoardIds.has(target.id) || syncTargetSeen.has(target.id)) {
              throw new Error(`operations[${i}]: sync_tokens overlaps another edit on board ${target.id} in the same batch; run them in separate calls.`);
            }
            syncTargetSeen.add(target.id);
            const res = syncBoardTokens(target.html, tokenMap);
            if (res.html !== target.html) {
              fromSaved.add(expandedOps.length);
              expandedOps.push({
                type: 'content',
                boardId: target.id,
                expectedRevision: target.contentRevision,
                html: res.html,
              });
              syncedBoards++;
            }
          }
          syncNotes.push(
            syncedBoards > 0
              ? `sync_tokens: synced ${tokenMap.size} :root token(s) from "${sourceBoard.name}" to ${syncedBoards} board(s).`
              : `sync_tokens: all target boards already match "${sourceBoard.name}" tokens.`,
          );
          return;
        }
        expandedOps.push(op);
      });

      const repoOps = expandedOps;
      // Idempotent retry of a pure-fit placement call: verify receipt & payload digest, then return recorded revision directly.
      if (repoOps.length === 0 && fitRequests.length > 0 && existingFitReceipt) {
        if (existingFitReceipt.documentId !== a.documentId) {
          throw new Error(`IDEMPOTENCY_KEY_REUSED: operationId ${JSON.stringify(a.operationId)} was already used on another design.`);
        }
        const replayed = repo.read(sessionId, a.documentId, existingFitReceipt.revision);
        const pending = pendingDesignPreviews(sessionId, replayed);
        const pendingReminder = pendingPreviewNote(pending);
        return {
          ...replayed,
          boards: replayed.boards.map(({ html, handEdits, ...b }) => b),
          renderStatus: 'not_checked',
          ...(pending.length ? { pendingPreview: pending } : {}),
          next: pendingReminder ?? 'Call design_preview to inspect the changed board.',
        };
      }

      // Validate pure-fit placement ops upfront ONLY for fresh calls (not replays of an existing receipt, so mixed-batch retries replay cleanly).
      if (!existingMainReceipt) {
        for (const req of fitRequests) {
          if (!req.purePlacement) continue;
          if (!req.boardId) throw new Error(`operations[${req.opIndex}]: placement requires boardId.`);
          if (req.callerExpectedRevision === undefined || !Number.isInteger(req.callerExpectedRevision) || req.callerExpectedRevision < 0) {
            throw new Error(`operations[${req.opIndex}]: placement requires integer expectedRevision.`);
          }
          const liveBoard = headDoc.boards.find((b) => b.id === req.boardId);
          if (!liveBoard) throw new Error(`Board ${req.boardId} not found.`);
          if (liveBoard.placementRevision !== req.callerExpectedRevision) {
            throw new Error(`REVISION_CONFLICT: board ${req.boardId} placementRevision is ${liveBoard.placementRevision}, expected ${req.callerExpectedRevision}. Read the design and retry.`);
          }
        }
      }

      let d = repoOps.length
        ? repo.update(
            sessionId,
            { ...(a as DesignUpdate), operations: repoOps as DesignUpdate['operations'] },
            signal,
            agentAuthor(sessionId),
            promptSource(sessionId),
            { fromSaved },
          )
        : headDoc;

      const isReplay = repoOps.length > 0 && d.revision <= headBefore;

      // Compare against the snapshot immediately before `d` (not HEAD) so both add and duplicate map accurately, including on retries.
      const priorBoards = d.revision > 0 ? repo.read(sessionId, d.id, d.revision - 1).boards : [];
      const priorIds = new Set(priorBoards.map((b) => b.id));
      const createdBoards = d.boards.filter((b) => !priorIds.has(b.id));
      let createdCursor = 0;
      const createdBoardByOpIndex = new Map<number, string>();
      cleanedOps.forEach((op, i) => {
        if ((op.type === 'add' || op.type === 'duplicate') && createdBoards[createdCursor]) {
          createdBoardByOpIndex.set(i, createdBoards[createdCursor].id);
          createdCursor++;
        }
      });

      // Apply requested fitToContent measurements in ONE batched follow-up placement update.
      const fitNotes: string[] = [];
      if (fitRequests.length > 0) {
        if (isReplay) {
          // Idempotent retry: advance ONLY if our own fitOpId receipt actually committed on this document.
          const fitReceipt = repo.receiptRevision(sessionId, fitOpId);
          if (fitReceipt && fitReceipt.documentId === d.id) {
            d = repo.read(sessionId, d.id, fitReceipt.revision);
          } else if (!priorFitRecord?.noOp) {
            fitNotes.push('fitToContent: replayed saved content without a committed fit pass; call placement with fitToContent if sizing is still needed.');
          }
        } else {
          const fitPlacementOps: DesignUpdate['operations'] = [];
          const seenFitBoards = new Set<string>();
          for (const req of fitRequests) {
            const targetId = req.type === 'add' ? createdBoardByOpIndex.get(req.opIndex) : req.boardId;
            if (!targetId || seenFitBoards.has(targetId)) continue;
            seenFitBoards.add(targetId);
            const measured = await measureBoardSize(sessionId, d.id, targetId, req.axes, signal);
            if (!measured.ok) {
              fitNotes.push(`fitToContent (${targetId}): ${measured.error}`);
              continue;
            }
            const current = d.boards.find((b) => b.id === targetId);
            if (current && (current.width !== measured.width || current.height !== measured.height)) {
              fitPlacementOps.push({
                type: 'placement',
                boardId: targetId,
                expectedRevision: req.purePlacement && req.callerExpectedRevision !== undefined
                  ? req.callerExpectedRevision
                  : current.placementRevision,
                width: measured.width,
                height: measured.height,
              });
            }
            fitNotes.push(measured.note);
          }
          if (fitPlacementOps.length > 0) {
            d = repo.update(
              sessionId,
              {
                documentId: d.id,
                operationId: fitOpId,
                summary: a.summary ? `${a.summary} (fitted size)` : 'Fitted board size to content',
                commentId: a.commentId,
                operations: fitPlacementOps,
              },
              signal,
              agentAuthor(sessionId),
              promptSource(sessionId),
            );
            rememberFitDigest(fitDigestKey, { digest: callPayloadDigest, noOp: false });
          } else {
            rememberFitDigest(fitDigestKey, { digest: callPayloadDigest, noOp: true });
          }
        }
      } else if (hasSyncOp && !isReplay) {
        rememberFitDigest(fitDigestKey, { digest: callPayloadDigest, noOp: repoOps.length === 0 });
      }

      // Compute immediate write-time reuse/token/content notes and pending preview checklist.
      const contentTouchedIds = new Set<string>();
      const trackedIds = new Set<string>();
      cleanedOps.forEach((op, i) => {
        if (op.type === 'add' || op.type === 'duplicate') {
          const id = createdBoardByOpIndex.get(i);
          if (id) {
            contentTouchedIds.add(id);
            trackedIds.add(id);
          }
        } else if (['content', 'patch', 'logic', 'logic_patch', 'props'].includes(String(op.type)) && typeof op.boardId === 'string') {
          contentTouchedIds.add(op.boardId);
          trackedIds.add(op.boardId);
        } else if (op.type === 'remove' && typeof op.boardId === 'string') {
          trackedIds.add(op.boardId);
        } else if (op.type === 'placement' && typeof op.boardId === 'string') {
          if (fitRequests.some((f) => f.opIndex === i) || op.width !== undefined || op.height !== undefined) {
            trackedIds.add(op.boardId);
          }
        }
      });
      if (hasSyncOp) {
        for (const op of repoOps) {
          if (op.type === 'content' && typeof op.boardId === 'string') {
            contentTouchedIds.add(op.boardId);
            trackedIds.add(op.boardId);
          }
        }
      }

      const pack = packForDesign(d);
      const notes: string[] = [...syncNotes, ...fitNotes];
      for (const o of repo.handEditOutcome(sessionId, String(a.operationId))) {
        const list = (items: string[]) => (items.length > 8 ? `${items.slice(0, 8).join('; ')}; and ${items.length - 8} more` : items.join('; '));
        if (o.kept.length) notes.push(`"${o.boardName}": kept what the user changed by hand, which this write carried in an old form (${list(o.kept)}). To change one of these because the user asked, patch that layer's inline style, text or attribute itself.`);
        if (o.replaced.length) notes.push(`"${o.boardName}": this write gave new values to things the user had set by hand (${list(o.replaced)}).`);
        if (o.lost.length) notes.push(`"${o.boardName}": saved over hand edits as you declared (${list(o.lost)}). The version history says so and the user can undo it; tell the user what was replaced.`);
      }
      for (const id of contentTouchedIds) {
        const board = d.boards.find((b) => b.id === id);
        if (board) {
          notes.push(...boardWriteNotes(board, pack));
          notes.push(...boardFlowWarnings(board, d.boards));
        }
      }

      noteDesignMutation(sessionId, d, [...trackedIds]);
      const pending = pendingDesignPreviews(sessionId, d);
      const pendingReminder = pendingPreviewNote(pending);

      return {
        ...d,
        boards: d.boards.map(({ html, handEdits, ...b }) => b),
        renderStatus: 'not_checked',
        ...(notes.length ? { notes } : {}),
        ...(pending.length ? { pendingPreview: pending } : {}),
        next: pendingReminder ?? 'Call design_preview to inspect the changed board.',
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
    async run(sessionId, a, { signal }) {
      const preview = await previewDesign(sessionId, a.documentId, a.boardId, a.revision, signal, undefined, undefined, undefined, a.slide);
      try {
        const doc = getDesignRepository().read(sessionId, a.documentId, a.revision);
        const board = doc.boards.find((b) => b.id === a.boardId);
        if (board) noteDesignPreview(sessionId, a.documentId, a.boardId, board.contentRevision, board.placementRevision);
      } catch {}
      return preview;
    },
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
      'Get ready-made device frames and window chrome to paste into a board instead of hand-drawing bezels, status bars, toolbars, or title bars.',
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
      try {
        const doc = getDesignRepository().read(sessionId, a.documentId, v.revision);
        noteDesignVerify(sessionId, doc, v.verifiedBoardIds ?? []);
      } catch {}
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
  {
    name: DESIGN_LOGOS_TOOL,
    description: 'Search and fetch real, recognizable company/brand logos (keyless open-source vector marks from Iconify logos/simple-icons, with domain favicon fallback) and register them as offline aegis-asset:img_… assets on a design. Pass documentId to register the best match (or a specific pick id like "logos:stripe" or "simple-icons:github") straight into the design in one call; omit documentId to search candidate ids only. Use this for customer walls, integration rows, payment methods and partner badges instead of fake "Acme/Globex" text or gray boxes.',
    compactDescription:
      'Fetch real brand logos (keyless vector SVGs, favicon fallback) and register them on a design as aegis-asset:img_…. Pass documentId to register immediately (optional pick, color="#rrggbb" for mono marks).',
    readOnly: false,
    openWorld: true,
    shape: {
      query: z.string().describe('Brand name or domain, e.g. "stripe", "github", "linear.app", "figma".'),
      documentId: z.string().optional().describe('When provided, registers the chosen logo on this design and returns aegis-asset:img_….'),
      pick: z.string().optional().describe('Exact vector id to register, e.g. "logos:stripe" or "simple-icons:github".'),
      color: z.string().optional().describe('Optional hex color (e.g. "#111111" or "#ffffff") for monochrome simple-icons marks.'),
      limit: z.number().int().min(1).max(20).optional(),
    },
    compactShape: {
      query: z.string(),
      documentId: z.string().optional(),
      pick: z.string().optional(),
      color: z.string().optional(),
      limit: z.number().optional(),
    },
    jsonSchema: object(
      {
        query: { type: 'string', description: 'Brand name or domain, e.g. "stripe", "github", "linear.app", "figma".' },
        documentId: { type: 'string', description: 'When provided, registers the chosen logo on this design and returns aegis-asset:img_….' },
        pick: { type: 'string', description: 'Exact vector id to register, e.g. "logos:stripe" or "simple-icons:github".' },
        color: { type: 'string', description: 'Optional hex color (e.g. "#111111" or "#ffffff") for monochrome simple-icons marks.' },
        limit: { type: 'integer', minimum: 1, maximum: 20 },
      },
      ['query'],
    ),
    async run(sessionId, a, { signal }) {
      const limit = a.limit ?? 8;
      let candidates: Awaited<ReturnType<typeof searchVectorLogos>> = [];
      if (!a.pick) {
        try {
          candidates = await searchVectorLogos(a.query, limit, signal);
        } catch (err) {
          if (signal?.aborted || !a.documentId) throw err;
        }
      }

      if (!a.documentId) {
        if (!candidates.length) {
          return { guide: `No vector brand marks found for ${JSON.stringify(a.query)}. Try the company's short name or pass documentId to try a domain favicon fallback.` };
        }
        return {
          guide: [
            `Vector logos for ${JSON.stringify(a.query)} (${candidates.length} matches):`,
            ...candidates.map((c) => `- ${c.id} (${c.source === 'vector-color' ? 'full-color vector' : 'monochrome vector'})`),
            '',
            `Register one by calling design_logos with documentId and pick="${candidates[0].id}" (add color="#rrggbb" for simple-icons).`,
          ].join('\n'),
        };
      }

      const chosenId = typeof a.pick === 'string' && a.pick.trim() ? a.pick.trim() : candidates[0]?.id;
      const fetched = chosenId
        ? await fetchVectorLogo(chosenId, a.color, signal)
        : await fetchFaviconLogo(a.query, signal);

      if (!fetched) {
        return {
          guide: `No logo found for ${JSON.stringify(a.query)}. Try the exact domain (e.g. "stripe.com") or pick a different real recognizable brand instead of a placeholder.`,
        };
      }

      const info = getDesignRepository().addAsset(sessionId, a.documentId, fetched.image);
      const alternates = candidates.filter((c) => c.id !== fetched.id).slice(0, 5);
      const heightPx = fetched.source === 'favicon' ? 24 : 28;
      return {
        guide: [
          `Registered brand logo ${fetched.id} as aegis-asset:${info.id} (${info.mime}).`,
          fetched.note,
          `Use: <img src="aegis-asset:${info.id}" alt="${a.query.replace(/"/g, '&quot;')} logo" style="height:${heightPx}px;width:auto;display:block">`,
          ...(alternates.length ? [`Other matches: ${alternates.map((c) => c.id).join(', ')}`] : []),
        ].join('\n'),
      };
    },
  },
  {
    name: DESIGN_BACKGROUNDS_TOOL,
    description: 'Browse and apply the curated offline library of atmospheric backgrounds (soft studio glows, meshes, editorial film grain, paper/linen textures, architectural grids, minimalist landscapes) for hero sections, section bands and bento tiles — replacing generic two-stop CSS gradients. Browse mode (omit selectId) returns visual thumbnails + palette hexes + textZone so you can judge by eye. Select mode (pass documentId and selectId) registers the full 1600×1000 image as aegis-asset:img_… and returns ready-to-paste CSS with a directional legibility scrim.',
    compactDescription:
      'Browse curated offline atmospheric backgrounds (returns visual thumbnails + palette + textZone) or register one on a design with documentId + selectId for aegis-asset:img_… and ready scrim CSS.',
    readOnly: false,
    shape: {
      documentId: z.string().optional().describe('Required when selectId is set: the design to register the background on.'),
      selectId: z.string().optional().describe('Background id from browse mode to register as aegis-asset:img_….'),
      tone: z.enum(BACKGROUND_TONES).optional().describe('Filter by light or dark ground.'),
      style: z.enum(BACKGROUND_STYLES).optional().describe('Filter by style: glow, mesh, grain, aurora, texture, geometric, landscape.'),
      slot: z.enum(BACKGROUND_SLOTS).optional().describe('Filter by intended slot: hero, section, card.'),
      query: z.string().optional().describe('Mood or color keywords, e.g. "warm paper editorial", "dark cobalt developer", "alpine dusk".'),
      count: z.number().int().min(1).max(8).optional(),
    },
    compactShape: {
      documentId: z.string().optional(),
      selectId: z.string().optional(),
      tone: z.enum(BACKGROUND_TONES).optional(),
      style: z.enum(BACKGROUND_STYLES).optional(),
      slot: z.enum(BACKGROUND_SLOTS).optional(),
      query: z.string().optional(),
      count: z.number().optional(),
    },
    jsonSchema: object(
      {
        documentId: { type: 'string', description: 'Required when selectId is set: the design to register the background on.' },
        selectId: { type: 'string', description: 'Background id from browse mode to register as aegis-asset:img_….' },
        tone: { type: 'string', enum: [...BACKGROUND_TONES], description: 'Filter by light or dark ground.' },
        style: { type: 'string', enum: [...BACKGROUND_STYLES], description: 'Filter by style: glow, mesh, grain, aurora, texture, geometric, landscape.' },
        slot: { type: 'string', enum: [...BACKGROUND_SLOTS], description: 'Filter by intended slot: hero, section, card.' },
        query: { type: 'string', description: 'Mood or color keywords, e.g. "warm paper editorial", "dark cobalt developer", "alpine dusk".' },
        count: { type: 'integer', minimum: 1, maximum: 8 },
      },
      [],
    ),
    run(sessionId, a) {
      if (a.selectId) {
        if (!a.documentId) throw new Error('Pass documentId together with selectId to register the background on a design.');
        const entry = getBackgroundById(a.selectId);
        if (!entry) throw new Error(`Unknown background "${a.selectId}". Call design_backgrounds without selectId to browse available ids.`);
        const image = loadBackgroundImage(entry);
        const info = getDesignRepository().addAsset(sessionId, a.documentId, image);
        const ref = `aegis-asset:${info.id}`;
        const css = backgroundCssSnippet(entry, ref);
        return {
          guide: [
            `Registered background "${entry.name}" (${entry.id}, ${entry.tone}/${entry.style}) as ${ref}.`,
            `Palette: ${entry.palette.join(', ')} · Calm textZone: ${entry.textZone}.`,
            `Ready CSS (includes directional legibility scrim for ${entry.textZone} copy):`,
            css,
            `Place primary headlines in the ${entry.textZone} zone and keep other bento cards flat.`,
          ].join('\n'),
        };
      }

      const hits = searchBackgrounds({
        tone: a.tone,
        style: a.style,
        slot: a.slot,
        query: a.query,
        count: a.count ?? 4,
      });
      if (!hits.length) {
        return { guide: 'The curated background library is not available in this build.' };
      }

      const thumbs: DesignToolImage[] = [];
      const lines = hits.map((entry, idx) => {
        const thumb = readBackgroundThumb(entry);
        if (thumb) thumbs.push(thumb);
        return `${idx + 1}. ${entry.id} — ${entry.name} (${entry.tone} · ${entry.style} · textZone: ${entry.textZone} · palette: ${entry.palette.join(', ')})\n   ${entry.description}`;
      });
      return {
        guide: [
          `Curated backgrounds (${hits.length} shown; thumbnails attached in order):`,
          ...lines,
          '',
          `Pick one ONLY if it fits your palette, then call design_backgrounds({ documentId, selectId: "${hits[0].id}" }) to register it as aegis-asset:img_… with ready scrim CSS.`,
        ].join('\n'),
        images: thumbs,
      };
    },
  },
  {
    name: DESIGN_PHOTOS_TOOL,
    description: 'Search and register real photography for UI boards without needing an API key (uses Openverse + Wikimedia Commons by default, or Unsplash/Pexels automatically if an API key is configured). Browse mode (pass query, omit selectId) returns up to 4 visual thumbnails with dimensions, orientation, creator and license so you can pick the best shot by eye. Select mode (pass documentId and selectId) downloads and registers the chosen photo locally as aegis-asset:img_… so it renders reliably offline, returning ready <img> / object-fit: cover markup and attribution.',
    compactDescription:
      'Search keyless real photography (returns up to 4 visual thumbnails) or register a chosen photo on a design with documentId + selectId for offline aegis-asset:img_….',
    readOnly: false,
    openWorld: true,
    shape: {
      documentId: z.string().optional().describe('Required when selectId is set: the design to register the photo on.'),
      selectId: z.string().optional().describe('Photo id from browse mode to download and register as aegis-asset:img_….'),
      query: z.string().optional().describe('Descriptive photo search query, e.g. "minimalist coffee shop interior", "modern workspace desk".'),
      orientation: z.enum(['landscape', 'portrait', 'square']).optional().describe('Preferred photo orientation.'),
      count: z.number().int().min(1).max(4).optional().describe('Number of thumbnails to return (default 4, max 4).'),
    },
    compactShape: {
      documentId: z.string().optional(),
      selectId: z.string().optional(),
      query: z.string().optional(),
      orientation: z.enum(['landscape', 'portrait', 'square']).optional(),
      count: z.number().optional(),
    },
    jsonSchema: object(
      {
        documentId: { type: 'string', description: 'Required when selectId is set: the design to register the photo on.' },
        selectId: { type: 'string', description: 'Photo id from browse mode to download and register as aegis-asset:img_….' },
        query: { type: 'string', description: 'Descriptive photo search query.' },
        orientation: { type: 'string', enum: ['landscape', 'portrait', 'square'], description: 'Preferred photo orientation.' },
        count: { type: 'integer', minimum: 1, maximum: 4 },
      },
      [],
    ),
    async run(sessionId, a, { signal }) {
      if (a.selectId) {
        if (!a.documentId) throw new Error('Pass documentId together with selectId to register the photo on a design.');
        const downloaded = await downloadSelectedPhoto(String(a.selectId), signal);
        const image = prepareDesignImage({ dataUrl: downloaded.dataUrl, name: downloaded.candidate.title || downloaded.candidate.id });
        const info = getDesignRepository().addAsset(sessionId, a.documentId, image);
        const ref = `aegis-asset:${info.id}`;
        return {
          guide: [
            `Registered photo "${downloaded.candidate.title}" (${downloaded.width}×${downloaded.height}, ${downloaded.candidate.orientation}) as ${ref}.`,
            `${downloaded.attribution}.`,
            `Use with object-fit: cover to prevent aspect-ratio distortion:`,
            `<img src="${ref}" alt="${downloaded.candidate.title.replace(/"/g, '&quot;')}" style="width:100%;height:100%;object-fit:cover;display:block">`,
          ].join('\n'),
        };
      }
      if (!a.query || !String(a.query).trim()) {
        throw new Error('Pass query to browse photos, or documentId + selectId to register a chosen photo.');
      }
      const result = await browsePhotos({
        query: String(a.query),
        orientation: a.orientation as PhotoOrientation | undefined,
        count: a.count,
        signal,
      });
      if (!result.candidates.length) {
        return {
          guide: `No photos found for "${a.query}". Try a broader descriptive query (e.g. 2–3 English words) or use design_backgrounds for atmospheric backdrops.`,
        };
      }
      const lines = result.candidates.map(
        (c, idx) => `${idx + 1}. ${c.id} — ${c.title} (${c.width}×${c.height}, ${c.orientation} · ${c.creator} · ${c.license})`,
      );
      return {
        guide: [
          `Photos for "${a.query}" via ${result.provider} (${result.candidates.length} shown; thumbnails attached in order):`,
          ...lines,
          '',
          `Inspect the thumbnails and call design_photos({ documentId, selectId: "${result.candidates[0].id}" }) to register your chosen shot as aegis-asset:img_….`,
        ].join('\n'),
        images: result.thumbs.map(({ mimeType, data }) => ({ mimeType, data })),
      };
    },
  },
  {
    name: DESIGN_GENERATE_IMAGE_TOOL,
    description: 'Generate a bespoke visual (3D product render, editorial illustration, mascot, custom hero visual) using the user’s configured image-generation key (OpenAI, Gemini Imagen, or AEGIS_IMAGE_API_URL) and register it directly on the design as offline aegis-asset:img_…, returning a preview thumbnail so you can inspect the result. Use design_photos for real photography and design_backgrounds for atmospheric backdrops first; use design_generate_image when stock photography cannot express a bespoke subject. If no API key is configured, it returns clear fallback guidance without failing.',
    compactDescription:
      'Generate a bespoke visual with the configured image API key and register it directly on the design as aegis-asset:img_… with a preview thumbnail.',
    readOnly: false,
    openWorld: true,
    shape: {
      documentId: z.string().describe('The design to register the generated image on.'),
      prompt: z.string().describe('Clear visual art-direction prompt describing the subject, lighting, framing, and mood.'),
      style: z.enum(GEN_IMAGE_STYLES).optional().describe('Visual style preset: editorial-photo, 3d-product, illustration, abstract-backdrop, icon-mascot.'),
      aspectRatio: z.enum(GEN_IMAGE_ASPECTS).optional().describe('Target aspect ratio: 16:9, 4:3, 1:1, 3:4, 9:16 (default 16:9).'),
      palette: z.array(z.string()).max(4).optional().describe('Up to 4 hex or color names from your board palette for visual harmony.'),
      name: z.string().optional().describe('Short descriptive asset filename label.'),
    },
    compactShape: {
      documentId: z.string(),
      prompt: z.string(),
      style: z.enum(GEN_IMAGE_STYLES).optional(),
      aspectRatio: z.enum(GEN_IMAGE_ASPECTS).optional(),
      palette: z.array(z.string()).optional(),
      name: z.string().optional(),
    },
    jsonSchema: object(
      {
        documentId: { type: 'string', description: 'The design to register the generated image on.' },
        prompt: { type: 'string', description: 'Visual art-direction prompt describing the subject, lighting, framing, and mood.' },
        style: { type: 'string', enum: [...GEN_IMAGE_STYLES], description: 'Visual style preset.' },
        aspectRatio: { type: 'string', enum: [...GEN_IMAGE_ASPECTS], description: 'Target aspect ratio (default 16:9).' },
        palette: { type: 'array', items: string, maxItems: 4, description: 'Board palette hex/color hints for harmony.' },
        name: { type: 'string', description: 'Short descriptive asset label.' },
      },
      ['documentId', 'prompt'],
    ),
    async run(sessionId, a, { signal }) {
      const repo = getDesignRepository();
      // Validate documentId access BEFORE firing any billable external API request.
      repo.assetList(sessionId, a.documentId);
      const gen = await generateDesignImage({
        prompt: String(a.prompt ?? ''),
        style: a.style as GenImageStyle | undefined,
        aspectRatio: a.aspectRatio as GenImageAspect | undefined,
        palette: Array.isArray(a.palette) ? a.palette.map(String) : undefined,
        signal,
      });
      if (!gen.ok) {
        if (gen.reason === 'provider_error') throw new Error(gen.message);
        return { guide: gen.message };
      }
      const label = (typeof a.name === 'string' && a.name.trim()) ? a.name.trim() : 'generated-visual';
      const escAttr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      const image = prepareDesignImage({ dataUrl: gen.dataUrl, name: label });
      const info = repo.addAsset(sessionId, a.documentId, image);
      const ref = `aegis-asset:${info.id}`;
      return {
        guide: [
          `Generated "${label}" (${gen.width}×${gen.height}, via ${gen.provider}${gen.cached ? ', cached' : ''}) and registered as ${ref}.`,
          `Inspect the attached thumbnail before placing. Ready markup:`,
          `<img src="${ref}" alt="${escAttr(label)}" style="width:100%;height:100%;object-fit:cover;display:block">`,
        ].join('\n'),
        ...(gen.thumbBase64 ? { images: [{ mimeType: 'image/jpeg' as const, data: gen.thumbBase64 }] } : {}),
      };
    },
  },
  {
    name: DESIGN_EXTRACT_STYLE_TOOL,
    description: 'Extract an exact visual style brief (ground, surface, ink, muted ink, up to 2 chromatic accents in hex + OKLCH, light/dark tone, visual density, and a ready-to-paste :root CSS token block) offline from any local PNG/JPEG reference screenshot or registered raster design asset. Use this when the user provides a reference screenshot or asks to match a specific visual mood so your palette and density stay grounded in real measurements rather than guesses.',
    compactDescription:
      'Extract exact palette (hex + OKLCH), light/dark tone, visual density, and ready :root CSS tokens offline from a local PNG/JPEG reference image or registered raster asset.',
    readOnly: true,
    shape: {
      path: z.string().optional().describe('Absolute path to a local reference image (.png, .jpg, .jpeg).'),
      documentId: z.string().optional().describe('Design document id when sampling a registered assetId instead of a local path.'),
      assetId: z.string().optional().describe('Registered raster asset id (img_… or aegis-asset:img_…) inside documentId.'),
    },
    compactShape: {
      path: z.string().optional(),
      documentId: z.string().optional(),
      assetId: z.string().optional(),
    },
    jsonSchema: object(
      {
        path: { type: 'string', description: 'Absolute path to a local reference image (.png, .jpg, .jpeg).' },
        documentId: { type: 'string', description: 'Design document id when sampling an assetId.' },
        assetId: { type: 'string', description: 'Registered raster asset id (img_… or aegis-asset:img_…).' },
      },
      [],
    ),
    run(sessionId, a) {
      let extracted;
      if (typeof a.path === 'string' && a.path.trim()) {
        extracted = extractStyleFromFile(a.path);
      } else if (typeof a.documentId === 'string' && a.documentId.trim() && typeof a.assetId === 'string' && a.assetId.trim()) {
        const docId = a.documentId.trim();
        const cleanId = a.assetId.trim().replace(/^aegis-asset:/, '');
        if (!cleanId) throw new Error('Pass a valid non-empty assetId (e.g. img_…).');
        const data = getDesignRepository().assetData(sessionId, docId, [cleanId]);
        const dataUrl = data[cleanId];
        if (!dataUrl) throw new Error(`Asset "${cleanId}" not found on design ${docId}.`);
        if (/^data:image\/svg\+xml/i.test(dataUrl)) {
          throw new Error(`Asset "${cleanId}" is an SVG; design_extract_style samples raster PNG/JPEG images.`);
        }
        const comma = dataUrl.indexOf(',');
        if (comma < 0) throw new Error(`Asset "${cleanId}" has invalid data URL.`);
        extracted = extractStyleFromImageBytes(Buffer.from(dataUrl.slice(comma + 1), 'base64'));
      } else {
        throw new Error('Pass either an absolute local PNG/JPEG path, or documentId + assetId.');
      }
      const accentText = extracted.accents.length
        ? extracted.accents.map((x, i) => `accent${i ? `-${i + 1}` : ''}: ${x.hex} (${x.oklch})`).join(' · ')
        : 'none (monochrome / low-chroma)';
      return {
        guide: [
          `Reference style summary (${extracted.width}×${extracted.height}, ${extracted.orientation}):`,
          `- Tone: ${extracted.tone} · Density: ${extracted.density} (edge energy ${extracted.edgeEnergy})`,
          `- Ground: ${extracted.ground.hex} (${extracted.ground.oklch}) · Surface: ${extracted.surface.hex} (${extracted.surface.oklch})`,
          `- Ink: ${extracted.ink.hex} · Muted ink: ${extracted.inkMuted.hex}`,
          `- Accents: ${accentText}`,
          '',
          'Ready :root tokens (adapt to the user’s subject rather than copying reference content):',
          extracted.rootCss,
        ].join('\n'),
        ...(extracted.thumbBase64 ? { images: [{ mimeType: 'image/jpeg' as const, data: extracted.thumbBase64 }] } : {}),
      };
    },
  },
  ...projectToolSpecs({ author: agentAuthor, request: (sessionId) => promptSource(sessionId) }),
];

export const DESIGN_TOOL_SPECS: readonly Pick<DesignToolSpec, 'name' | 'description' | 'compactDescription' | 'readOnly' | 'openWorld' | 'shape' | 'compactShape' | 'jsonSchema'>[] = specs;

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
    if (name === DESIGN_GUIDE_TOOL || name === DESIGN_RESOURCES_TOOL || name === DESIGN_STARTER_TOOL || name === DESIGN_SYSTEM_CHECK_TOOL || name === DESIGN_VERIFY_TOOL || name === DESIGN_ICONS_TOOL || name === DESIGN_ADD_IMAGE_TOOL || name === DESIGN_LOGOS_TOOL || name === DESIGN_BACKGROUNDS_TOOL || name === DESIGN_PHOTOS_TOOL || name === DESIGN_GENERATE_IMAGE_TOOL || name === DESIGN_EXTRACT_STYLE_TOOL) {
      const r = result as { guide: string; images?: DesignToolImage[] };
      return {
        text: r.guide,
        ...(r.images?.length ? { images: r.images, image: r.images[0] } : {}),
      };
    }
    // Project tools answer in prose too.
    if (result && typeof (result as { guide?: unknown }).guide === 'string') return { text: (result as { guide: string }).guide };
    return { text: JSON.stringify(result) };
  } catch (e) {
    return { text: e instanceof Error ? e.message : String(e), isError: true };
  }
}

function resultImages(result: DesignToolResult): DesignToolImage[] {
  if (result.images?.length) return result.images;
  return result.image ? [result.image] : [];
}

/** MCP tool result: text, plus any screenshot or thumbnail image blocks. */
export function designMcpContent(result: DesignToolResult) {
  return {
    content: [
      { type: 'text' as const, text: result.text },
      ...resultImages(result).map((img) => ({ type: 'image' as const, data: img.data, mimeType: img.mimeType })),
    ],
    ...(result.isError ? { isError: true } : {}),
  };
}

export const designToolAnnotations = (readOnly: boolean, inAppCanvasOnly = false, openWorld = false) => ({
  // Like show_widget and report_status, in-app Design Canvas tools only update
  // Aegis's own versioned canvas store and never touch files in the workspace,
  // so ACP planning phases / read-only workspace gates do not hide design_create
  // or design_update while leaving design_guide visible.
  readOnlyHint: readOnly || inAppCanvasOnly, destructiveHint: false, openWorldHint: openWorld,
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
      const images = resultImages(result);
      return {
        content: result.text,
        isError: result.isError === true,
        ...(images.length ? { images } : {}),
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
          ...resultImages(result).map((img) => ({ type: 'image' as const, data: img.data, mimeType: img.mimeType })),
        ],
        details: {},
      };
    },
  }));
}
