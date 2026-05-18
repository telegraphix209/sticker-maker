import sharp from 'sharp';

// Find the bounding box of all non-white, non-transparent pixels and extract
// that region. Useful for tightening the cutline around the subject when the
// source image has a flat white (or near-white) background.
export async function autoCropWhitespace(buf, opts = {}) {
  const threshold = clamp(Number(opts.threshold) || 12, 0, 64);
  const alphaCutoff = 8;

  const { data, info } = await sharp(buf)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const { width, height, channels } = info;
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  const whiteFloor = 255 - threshold;
  for (let y = 0; y < height; y++) {
    const rowOffset = y * width * channels;
    for (let x = 0; x < width; x++) {
      const i = rowOffset + x * channels;
      const a = data[i + 3];
      if (a < alphaCutoff) continue;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      if (r >= whiteFloor && g >= whiteFloor && b >= whiteFloor) continue;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
  }

  if (maxX < 0 || maxY < 0) return buf; // entirely white/transparent — nothing to crop

  const left = minX;
  const top = minY;
  const w = maxX - minX + 1;
  const h = maxY - minY + 1;

  return sharp(buf)
    .ensureAlpha()
    .extract({ left, top, width: w, height: h })
    .png()
    .toBuffer();
}

function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}
