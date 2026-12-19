import { lstatSync, realpathSync } from "fs";
import { extname, join, sep } from "path";

/** Pictures and videos a page can show, by extension. */
const PAGE_MEDIA_TYPES: Record<string, string> = {
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp",
  ".mp4": "video/mp4", ".mov": "video/quicktime", ".m4v": "video/x-m4v", ".webm": "video/webm",
};

/**
 * A file in a page's own media folder (`<root>/<page id>.assets/`), by the path the page's
 * Markdown names, relative to `root`. Nothing outside that folder, no links out of it, and
 * only pictures and videos.
 */
export function pageMediaFile(root: string, pageId: string, path: string): { path: string; mimeType: string } | null {
  let relative: string;
  try {
    relative = decodeURIComponent(path.trim().replace(/^<|>$/g, "").replace(/^\.\//, ""));
  } catch {
    return null;
  }
  const mimeType = PAGE_MEDIA_TYPES[extname(relative).toLowerCase()];
  if (!mimeType || !relative.startsWith(`${pageId}.assets/`) || relative.split("/").includes("..")) return null;
  try {
    const folder = realpathSync(join(root, `${pageId}.assets`)) + sep;
    const file = realpathSync(join(root, relative));
    return file.startsWith(folder) && lstatSync(file).isFile() ? { path: file, mimeType } : null;
  } catch {
    return null;
  }
}
