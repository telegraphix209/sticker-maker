import PDFDocument from 'pdfkit';
import fs from 'node:fs';

// Compose a print-ready PDF with two layers:
//   1. Print layer  : the sticker artwork (PNG).
//   2. CutContour   : a stroke-only path (SVG path data) using a magenta spot color.
//
// The page is 1:1 with the bitmap (1 PDF point per pixel) for predictable
// downstream sizing in cutter RIPs. Adjust scale to match physical inches.
export function composeStickerPDF({
  pngBuffer,
  outPath,
  width,
  height,
  cutlinePath,
  includePrintLayer = true,
  includeCutContour = true,
  label = 'Sticker',
}) {
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({
        size: [width, height],
        margin: 0,
        info: { Title: label, Subject: 'Print + CutContour sticker', Producer: 'Custom Sticker Maker' },
      });
      const stream = fs.createWriteStream(outPath);
      doc.pipe(stream);

      if (includePrintLayer) {
        doc.image(pngBuffer, 0, 0, { width, height });
      }

      if (includeCutContour && cutlinePath) {
        // Magenta stands in for the CutContour spot color in PDF workflows
        // when a spot library is not embedded. pdfkit's path() parses SVG
        // path data including arcs.
        doc
          .save()
          .lineWidth(Math.max(1, Math.round(Math.min(width, height) * 0.004)))
          .strokeColor('#ff00ff')
          .lineJoin('round')
          .lineCap('round')
          .path(cutlinePath)
          .stroke()
          .restore();
      }

      doc.end();
      stream.on('finish', () => resolve(outPath));
      stream.on('error', reject);
    } catch (err) {
      reject(err);
    }
  });
}

// Compose a sticker sheet PDF by tiling stickers onto a sheet page.
export function composeSheetPDF({ tiles, outPath, pageWidth, pageHeight }) {
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({ size: [pageWidth, pageHeight], margin: 0 });
      const stream = fs.createWriteStream(outPath);
      doc.pipe(stream);
      for (const t of tiles) {
        doc.image(t.buffer, t.x, t.y, { width: t.w, height: t.h });
        if (t.cutPath) {
          doc
            .save()
            .lineWidth(2)
            .strokeColor('#ff00ff')
            .lineJoin('round')
            .lineCap('round')
            .translate(t.x, t.y)
            .scale(t.w / t.cutWidth, t.h / t.cutHeight)
            .path(t.cutPath)
            .stroke()
            .restore();
        }
      }
      doc.end();
      stream.on('finish', () => resolve(outPath));
      stream.on('error', reject);
    } catch (err) {
      reject(err);
    }
  });
}
