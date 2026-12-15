import { PHOTO_LIMITS, fitWithin } from "./photo-stops";

/**
 * Browser helpers for photo stops: check that a picked file is a picture, and scale it down to a JPEG (longer side at most PHOTO_LIMITS.maxSide) before
 * it is uploaded, so a 12-megapixel phone photo becomes a file of a few hundred KB.
 */

export class PhotoError extends Error {}

/** True for a file the browser calls a picture (any image type: the scaled copy is always a JPEG). */
export const isImageFile = (file: { type: string; name?: string }): boolean =>
  file.type.toLowerCase().startsWith("image/") || (!file.type && /\.(jpe?g|png|heic|heif|webp|gif)$/i.test(file.name ?? ""));

async function decode(file: Blob): Promise<{ source: CanvasImageSource; width: number; height: number; close: () => void }> {
  if (typeof createImageBitmap === "function") {
    try {
      // "from-image" turns a phone photo the right way up (its EXIF orientation)
      const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
      return { source: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close() };
    } catch {
      // fall through to an <img>, which some browsers decode when createImageBitmap can't
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = "async";
    img.src = url;
    await img.decode();
    return { source: img, width: img.naturalWidth, height: img.naturalHeight, close: () => URL.revokeObjectURL(url) };
  } catch {
    URL.revokeObjectURL(url);
    throw new PhotoError("That photo couldn't be opened here. Try a JPEG or PNG.");
  }
}

/** The photo as a JPEG whose longer side is at most PHOTO_LIMITS.maxSide, at PHOTO_LIMITS.quality. */
export async function downscalePhoto(file: Blob): Promise<Blob> {
  const image = await decode(file);
  try {
    const size = fitWithin(image.width, image.height);
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new PhotoError("This browser can't prepare the photo. Try another browser.");
    ctx.drawImage(image.source, 0, 0, size.width, size.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", PHOTO_LIMITS.quality));
    if (!blob) throw new PhotoError("That photo couldn't be prepared. Try another one.");
    if (blob.size > PHOTO_LIMITS.bytes) throw new PhotoError("That photo is too big, even scaled down. Try another one.");
    return blob;
  } finally {
    image.close();
  }
}
