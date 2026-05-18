import sharp from 'sharp';
import path from 'node:path';
import fs from 'node:fs/promises';
import { generateCutlineSVG } from './cutline.mjs';
import { composeStickerPDF } from './pdf.mjs';
import { aiTransform } from './ai.mjs';
import { shapeCutlinePath } from './cutline-shapes.mjs';
import { traceCustomCutline } from './cutline-trace.mjs';
import { autoCropWhitespace } from './crop.mjs';

const MAX_PIXELS = 1024;

function slugify(value, fallback) {
  const s = (value || '')
    .toString()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  return s || fallback;
}

// Resolve the final cutline given the meta payload and the inner image size.
// Order of precedence:
//   1. meta.cutline.path supplied by client (auto-shape, traced, or hand-edited).
//   2. meta.cutline.mode === 'custom' -> trace from the source image.
//   3. otherwise generate a shape from meta.cutline.mode.
async function resolveCutline(srcBuf, meta, innerW, innerH) {
  const cl = meta.cutline || {};
  const padding = clamp(Number(cl.padding) || 32, 0, 200);
  const radius = Number(cl.radius) || 0;
  const W = innerW + padding * 2;
  const H = innerH + padding * 2;

  if (cl.path && typeof cl.path === 'string') {
    return {
      d: cl.path,
      width: Number(cl.width) || W,
      height: Number(cl.height) || H,
      viewBox: cl.viewBox || `0 0 ${cl.width || W} ${cl.height || H}`,
      padding,
    };
  }

  if (cl.mode === 'custom') {
    const traced = await traceCustomCutline(srcBuf, {
      padding,
      threshold: cl.threshold,
      smoothing: cl.smoothing,
    });
    return { ...traced };
  }

  return {
    d: shapeCutlinePath(cl.mode || 'roundedRect', W, H, { radius }),
    width: W,
    height: H,
    viewBox: `0 0 ${W} ${H}`,
    padding,
  };
}

function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}

// Composite the artwork inside the cutline shape using the path as an alpha mask.
async function applyCutlineMask(imgBuf, cutline, opts, innerW, innerH) {
  const W = cutline.width;
  const H = cutline.height;
  const offsetX = Math.round((W - innerW) / 2);
  const offsetY = Math.round((H - innerH) / 2);

  const maskSvg = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="${cutline.viewBox}">` +
      `<path d="${cutline.d}" fill="white"/>` +
      `</svg>`,
  );

  const bg = opts.transparent
    ? { r: 255, g: 255, b: 255, alpha: 0 }
    : { r: 255, g: 255, b: 255, alpha: 1 };

  const layers = [];
  if (opts.whiteBorder !== false) {
    // White die-cut border = solid white inside the cutline shape, behind art.
    layers.push({ input: maskSvg, top: 0, left: 0 });
  }
  layers.push({ input: imgBuf, top: offsetY, left: offsetX });
  // Final clip to the cutline path so the bitmap edges follow the die-cut.
  layers.push({ input: maskSvg, blend: 'dest-in' });

  return sharp({
    create: { width: W, height: H, channels: 4, background: bg },
  })
    .composite(layers)
    .png()
    .toBuffer();
}

async function drawCaption(stickerBuf, text) {
  if (!text) return stickerBuf;
  const meta = await sharp(stickerBuf).metadata();
  const w = meta.width;
  const h = meta.height;
  const fontSize = Math.round(h * 0.08);
  const escaped = text.replace(/[<&>]/g, (c) =>
    c === '<' ? '&lt;' : c === '>' ? '&gt;' : '&amp;',
  );
  const captionSvg = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">` +
      `<style>.t{font:700 ${fontSize}px system-ui,-apple-system,Segoe UI,Roboto,sans-serif;` +
      `paint-order:stroke fill;stroke:#fff;stroke-width:${Math.round(fontSize / 6)};` +
      `stroke-linejoin:round;fill:#111;}</style>` +
      `<text class="t" x="50%" y="${h - Math.round(fontSize * 0.6)}" ` +
      `text-anchor="middle">${escaped}</text>` +
      `</svg>`,
  );
  return sharp(stickerBuf).composite([{ input: captionSvg, top: 0, left: 0 }]).png().toBuffer();
}

export async function generateSticker(srcBuf, variant, opts, jobDir, idx) {
  const slug = slugify(variant.expression || variant.text, `s${idx + 1}`);
  const id = `sticker-${String(idx + 1).padStart(2, '0')}-${slug}`;

  let baseBuf = srcBuf;
  try {
    baseBuf = await aiTransform(srcBuf, variant);
  } catch (err) {
    console.warn('[ai] skipped:', err?.message || err);
  }

  const normalized = await sharp(baseBuf)
    .ensureAlpha()
    .resize({ width: MAX_PIXELS, height: MAX_PIXELS, fit: 'inside', withoutEnlargement: false })
    .png()
    .toBuffer();

  const innerSource = opts.cropToSubject
    ? await autoCropWhitespace(normalized, { threshold: opts.cropThreshold })
    : normalized;

  const innerMeta = await sharp(innerSource).metadata();
  const innerW = innerMeta.width;
  const innerH = innerMeta.height;

  const cutline = await resolveCutline(innerSource, opts, innerW, innerH);

  const composed = await applyCutlineMask(innerSource, cutline, opts, innerW, innerH);
  const captioned = await drawCaption(composed, variant.text);

  const pngPath = path.join(jobDir, `${id}.png`);
  await fs.writeFile(pngPath, captioned);

  const svgPath = path.join(jobDir, `${id}.cut.svg`);
  const svg = generateCutlineSVG({
    width: cutline.width,
    height: cutline.height,
    viewBox: cutline.viewBox,
    d: cutline.d,
  });
  await fs.writeFile(svgPath, svg);

  const pdfPath = path.join(jobDir, `${id}.pdf`);
  await composeStickerPDF({
    pngBuffer: captioned,
    outPath: pdfPath,
    width: cutline.width,
    height: cutline.height,
    cutlinePath: cutline.d,
    includePrintLayer: opts.printLayer !== false,
    includeCutContour: opts.cutContour !== false,
    label: variant.expression || variant.text || `Sticker ${idx + 1}`,
  });

  return {
    id,
    label: variant.expression || variant.text || `Sticker ${idx + 1}`,
    pngPath,
    svgPath,
    pdfPath,
    width: cutline.width,
    height: cutline.height,
    cutPath: cutline.d,
    cutViewBox: cutline.viewBox,
  };
}
