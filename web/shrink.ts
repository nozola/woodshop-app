/**
 * Makes photos smaller on the phone before they upload, with very little quality lost:
 * the longest side is scaled down to MAX_SIDE pixels and the photo is saved as a high-quality JPEG.
 * PDFs, GIFs and photos that are already small are left alone. If anything goes wrong
 * (a photo type this browser can't read), the original is uploaded instead.
 */
const MAX_SIDE = 2560;
const QUALITY = 0.85;
const SMALL_ENOUGH = 400 * 1024; // under 400 KB and not too big: leave it

export async function shrinkPhoto(file: File): Promise<File> {
  if (!file.type.startsWith('image/') || file.type === 'image/gif') return file;
  try {
    // 'from-image' turns phone photos the right way up (they're often stored sideways)
    const img = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const scale = Math.min(1, MAX_SIDE / Math.max(img.width, img.height));
    if (scale === 1 && file.size <= SMALL_ENOUGH) { img.close(); return file; }
    const w = Math.round(img.width * scale), h = Math.round(img.height * scale);
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#fff'; // see-through parts of a PNG become white, not black
    ctx.fillRect(0, 0, w, h);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, w, h);
    img.close();
    const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/jpeg', QUALITY));
    if (!blob || blob.size >= file.size) return file; // never make it bigger
    return new File([blob], file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg', lastModified: file.lastModified });
  } catch {
    return file;
  }
}
