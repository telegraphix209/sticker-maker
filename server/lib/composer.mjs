import sharp from 'sharp';
import path from 'node:path';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import archiver from 'archiver';
import { composeSheetPDF } from './pdf.mjs';

const DPI = 300;

// Tile generated sticker PNGs onto a sticker sheet, then archive everything.
export async function composePack(items, meta, jobDir) {
  let sheetPath = null;
  let sheetPdfPath = null;

  if (meta.format === 'pack' && items.length > 0) {
    const pageW = Math.round(8.5 * DPI);
    const pageH = Math.round(11 * DPI);
    const cols = 3;
    const rows = Math.ceil(items.length / cols);
    const cellW = Math.floor(pageW / cols);
    const cellH = Math.floor(pageH / Math.max(rows, 4));
    const tileSide = Math.min(cellW, cellH) - 24;

    const composites = [];
    const pdfTiles = [];

    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      const col = i % cols;
      const row = Math.floor(i / cols);
      const cellX = col * cellW;
      const cellY = row * cellH;
      const x = cellX + Math.floor((cellW - tileSide) / 2);
      const y = cellY + Math.floor((cellH - tileSide) / 2);

      const tileBuf = await sharp(it.pngPath)
        .resize({ width: tileSide, height: tileSide, fit: 'inside' })
        .png()
        .toBuffer();
      composites.push({ input: tileBuf, top: y, left: x });
      pdfTiles.push({
        buffer: tileBuf,
        x,
        y,
        w: tileSide,
        h: tileSide,
        cutPath: it.cutPath,
        cutWidth: it.width,
        cutHeight: it.height,
      });
    }

    const sheetBuf = await sharp({
      create: { width: pageW, height: pageH, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 1 } },
    })
      .composite(composites)
      .png()
      .toBuffer();

    sheetPath = path.join(jobDir, 'sheet.png');
    await fs.writeFile(sheetPath, sheetBuf);

    sheetPdfPath = path.join(jobDir, 'sheet.pdf');
    await composeSheetPDF({
      tiles: pdfTiles,
      outPath: sheetPdfPath,
      pageWidth: pageW,
      pageHeight: pageH,
    });
  }

  const zipPath = path.join(jobDir, 'pack.zip');
  await new Promise((resolve, reject) => {
    const out = fsSync.createWriteStream(zipPath);
    const archive = archiver('zip', { zlib: { level: 9 } });
    out.on('close', resolve);
    archive.on('error', reject);
    archive.pipe(out);

    for (const it of items) {
      archive.file(it.pngPath, { name: `png/${path.basename(it.pngPath)}` });
      archive.file(it.svgPath, { name: `cutline/${path.basename(it.svgPath)}` });
      archive.file(it.pdfPath, { name: `pdf/${path.basename(it.pdfPath)}` });
    }
    if (sheetPath) archive.file(sheetPath, { name: 'sheet.png' });
    if (sheetPdfPath) archive.file(sheetPdfPath, { name: 'sheet.pdf' });

    const manifest = {
      generatedAt: new Date().toISOString(),
      meta,
      items: items.map((it) => ({
        id: it.id,
        label: it.label,
        png: `png/${path.basename(it.pngPath)}`,
        cutline: `cutline/${path.basename(it.svgPath)}`,
        pdf: `pdf/${path.basename(it.pdfPath)}`,
      })),
    };
    archive.append(JSON.stringify(manifest, null, 2), { name: 'manifest.json' });

    archive.finalize();
  });

  return { sheetPath, sheetPdfPath, zipPath };
}
