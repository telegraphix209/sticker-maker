import potrace from 'potrace';
import sharp from 'sharp';

// Trace the alpha silhouette of an image into an outset SVG path suitable for
// die-cutting. Workflow:
//   1. Extract the alpha channel.
//   2. Threshold to a binary mask (subject = white).
//   3. Optionally dilate the mask by `padding` using blur+threshold so the
//      cutline sits outside the artwork rather than tight against it.
//   4. Place the mask onto a padded canvas matching the final cutline frame.
//   5. Run potrace; the returned path is the silhouette outline.
export async function traceCustomCutline(imgBuf, opts = {}) {
  const padding = clamp(Number(opts.padding) || 32, 0, 200);
  const threshold = clamp(Number(opts.threshold) || 200, 1, 254);
  const smoothing = clamp(Number(opts.smoothing) || 1, 0.1, 1.3);

  const meta = await sharp(imgBuf).ensureAlpha().metadata();
  const innerW = meta.width || 1024;
  const innerH = meta.height || 1024;

  // Raw alpha as a single-channel image.
  const alphaRaw = await sharp(imgBuf)
    .ensureAlpha()
    .extractChannel('alpha')
    .raw()
    .toBuffer();

  // Binary mask: subject pixels = 255, else 0.
  let mask = await sharp(alphaRaw, {
    raw: { width: innerW, height: innerH, channels: 1 },
  })
    .threshold(threshold)
    .png()
    .toBuffer();

  // Dilate by padding/2 sigma blur, then re-threshold low so the blur halo
  // becomes solid. This grows the silhouette outward by ~padding pixels.
  if (padding > 0) {
    mask = await sharp(mask).blur(Math.max(0.3, padding / 2)).threshold(20).png().toBuffer();
  }

  const W = innerW + padding * 2;
  const H = innerH + padding * 2;

  // Center the mask onto the full cutline canvas.
  const padded = await sharp({
    create: { width: W, height: H, channels: 3, background: { r: 0, g: 0, b: 0 } },
  })
    .composite([{ input: mask, top: padding, left: padding }])
    .png()
    .toBuffer();

  const svg = await new Promise((resolve, reject) => {
    const p = new potrace.Potrace({
      threshold: 128,
      blackOnWhite: false, // trace the white subject silhouette
      turdSize: Math.round(40 / smoothing),
      alphaMax: smoothing,
      optCurve: true,
      optTolerance: 0.4 / smoothing,
    });
    p.loadImage(padded, (err) => {
      if (err) return reject(err);
      try {
        resolve(p.getSVG());
      } catch (e) {
        reject(e);
      }
    });
  });

  // Concatenate all <path d="..."> attributes (potrace emits one).
  const dParts = [];
  const re = /<path[^>]*\sd="([^"]+)"/g;
  let m;
  while ((m = re.exec(svg)) !== null) dParts.push(m[1]);
  const d = dParts.join(' ').trim();

  return {
    d: d || fallbackRoundedRect(W, H, Math.min(W, H) * 0.18),
    viewBox: `0 0 ${W} ${H}`,
    width: W,
    height: H,
    padding,
    innerWidth: innerW,
    innerHeight: innerH,
  };
}

function fallbackRoundedRect(W, H, r) {
  const rr = Math.min(r, Math.min(W, H) / 2);
  return (
    `M${rr},0 H${W - rr} A${rr},${rr} 0 0 1 ${W},${rr} V${H - rr} ` +
    `A${rr},${rr} 0 0 1 ${W - rr},${H} H${rr} A${rr},${rr} 0 0 1 0,${H - rr} ` +
    `V${rr} A${rr},${rr} 0 0 1 ${rr},0 Z`
  );
}

function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}
