# Publishing

Settings → Publishing stores the two platform selections, the image ratio and editable copies under `aegis.publishing.v1` in the desktop renderer state. The Settings reader uses the active page or the most recently updated page. The Pages toolbar hands Export a snapshot of the current editor text, including changes that haven't reached disk. Neither path writes to Pages.

TemplateEditor is the publishing workspace in Design Space. It shares inspector controls with Design Space and edits a validated set of typography, layout and color values. Code edits are JSON. Ask Agent uses the Design Space dock behavior and shared composer controls, but keeps a private conversation per editor. It sends the instruction, platform, current style and up to 12 preceding edits to ephemeral Claude Code (no tools) or Codex (read-only). Each reply is validated and applied as an undoable draft edit. Closing the editor ends the conversation. The article and its images stay out of that request. Template copies have independent ids and never replace the default on creation. The Styles library has a separate lifecycle.

The rich HTML sent to the clipboard comes from the same sanitized DOM as the preview. Local images use the Pages attachment reader. HTTPS raster images are fetched without session cookies. Unavailable images block rich copy and PNG export until retried. Videos need to be attached separately. Captions can be edited before copying. PNG output uses an independent new directory, with sequential filenames at 1080 × 1440 or 1080 × 1080.

## Design library

Saving a template from Pages, copying WeChat formatting or finishing a RedNote PNG export upserts a Design document in the Pages group. Its identity is the page ID, platform and template ID. The Design database keeps a snapshot of the editor text and decoded image sources alongside the style, ratio and current card. The cover is only a thumbnail. Reopening uses the snapshot without reading or writing the live page. Deleting the canvas removes its snapshots and leaves the reusable template in Publishing.

Preview, discard, caption-only copy and cancelled exports create no document. Settings has no explicit source page and saves reusable styles only. Older copies have no article association. Select one in Pages and save or export to create a canvas with that page. If the reusable style has since changed elsewhere, an older canvas saves as a new copy to protect the newer style.

## Provenance

- [Fumi](https://github.com/BubbleBrainBB/fumi/tree/c636cc866ae8239abeb96632be2fa050d4daa777/crates/fumi-publish/resources) by Dylan Deng, MIT. See `public/licenses/Fumi.txt`, `FUMI_ADDED_LICENSES.txt` and `THIRD_PARTY_LICENSES.txt` for attribution.
- WeChat uses the full Fumi theme JSON and its bundled Markdown renderer. Black & Red maps to `assets/theme.json` and Book Serif to `themes/folio.json`. Blueprint, Songti, Motion, Celadon and Zine use the other five themes. The module replaces the JavaScriptCore host and CLI with an in-memory image and theme bridge. It references the text rule directly so minification is safe. Only the body section goes to rich copy. Hover the title to copy it separately.
- RedNote uses the original `Xiaohongshu/cards.css` and the layout engine from `cards.js`. Minimal Magazine selects Memo and Ink Editorial selects Grid. Post and Post Dark retain the source names. These choices preserve the existing stored IDs. The optional author and handle come from page metadata. The first page starts with the note body. The title is separate, the end card is off, and a horizontal rule forces a page break.
- `deck.ts` adapts the Rust block and sentence parser from `fumi-core/src/xhs_deck.rs`. The layout measures decoded images and styled text in a private shadow root. Unbroken sentences taller than a card are split on grapheme boundaries. Native Fumi snapshots WebKit. Here the same card DOM drives both the Chromium preview and the PNG encoder, so line breaks can vary from WebKit.
- Platform images are the official artwork from the approved canvas, from [WeChat Official Accounts](https://mp.weixin.qq.com/) and [RedNote](https://www.xiaohongshu.com/). The images are bundled with the UI.

## Checks

From the worktree root, run `npm run build`, `npm run verify:pages`, and `node --import tsx scripts/tests/publishing-browser.test.cjs`. The browser check requires Chrome, uses the built CSS and isolated component hosts, and replaces IPC and the system clipboard in memory. It writes sample outputs under a temporary directory by default. Optional PUBLISHING_SAMPLE takes a JSON file with title, content, files and date. PUBLISHING_OUTPUT sets the evidence directory.

For a desktop smoke test on the test Mac, start the dev app with `npm run dev`. Change both defaults and the ratio, quit and reopen the same profile, open a page containing local images, paste the HTML into a rich-text destination and export a PNG folder. Check cancellation, provider failure, editor return and preservation of the source page. Do not publish the article.
