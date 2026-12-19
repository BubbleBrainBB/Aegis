import { nativeImage, type NativeImage } from "electron";
import { ATTACHMENT_CHUNK_BYTES, ATTACHMENT_PREVIEW_PIXELS } from "../../shared/remote/protocol";

/** Longest sides tried in turn until the JPEG fits one message: a dense screenshot needs a smaller one. */
const PREVIEW_SIDES = [ATTACHMENT_PREVIEW_PIXELS, 480, 360];

/**
 * A JPEG of an attachment small enough for one message: macOS draws pictures, a video's
 * frame and a document's first page. Elsewhere only pictures have one.
 */
export async function attachmentPreview(path: string): Promise<Buffer | null> {
  const size = { width: ATTACHMENT_PREVIEW_PIXELS, height: ATTACHMENT_PREVIEW_PIXELS };
  // Quick Look can stall on a file it struggles with; the phone then shows the file's name.
  const stalled = new Promise<null>((resolve) => setTimeout(() => resolve(null), 5000).unref());
  let image = await Promise.race([nativeImage.createThumbnailFromPath(path, size).catch(() => null), stalled]);
  if (image && !image.isEmpty()) {
    // Quick Look's thumbnail says it is the size asked for, but holds a Retina picture of the
    // file's own shape, up to twice as large: take that picture, at its real size.
    image = nativeImage.createFromBuffer(image.toPNG({ scaleFactor: 1 }));
  }
  if (!image || image.isEmpty()) image = nativeImage.createFromPath(path);
  return image.isEmpty() ? null : fittedJpeg(image);
}

/** The picture as a JPEG of at most one message, made smaller (and then rougher) until it fits. */
export function fittedJpeg(image: NativeImage): Buffer | null {
  const { width, height } = image.getSize();
  if (!width || !height) return null;
  for (const side of PREVIEW_SIDES) {
    const scale = Math.min(1, side / Math.max(width, height));
    const fitted = scale < 1
      ? image.resize({ width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)), quality: "good" })
      : image;
    for (const quality of [80, 65, 50]) {
      const jpeg = fitted.toJPEG(quality);
      if (jpeg.byteLength <= ATTACHMENT_CHUNK_BYTES) return jpeg;
    }
  }
  return null;
}
