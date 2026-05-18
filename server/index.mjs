import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import multer from 'multer';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateSticker } from './lib/generator.mjs';
import { composePack } from './lib/composer.mjs';
import { traceCustomCutline } from './lib/cutline-trace.mjs';
import { autoCropWhitespace } from './lib/crop.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const TMP_DIR = path.resolve(__dirname, '..', 'tmp');
fs.mkdirSync(TMP_DIR, { recursive: true });

const upload = multer({ limits: { fileSize: 15 * 1024 * 1024 } });
const app = express();
app.use(cors());
app.use(express.json({ limit: '20mb' }));

// In-memory job registry. Replace with Redis/Postgres for production.
const jobs = new Map();

function parseMeta(req) {
  if (req.body?.meta) {
    try {
      return JSON.parse(req.body.meta);
    } catch {
      // fall through
    }
  }
  return req.body || {};
}

function buildVariants(meta) {
  const exps = meta.expressions?.length ? meta.expressions : [null];
  const texts = meta.texts?.length ? meta.texts : [null];

  if (meta.format === 'single') {
    return [
      {
        expression: exps[0],
        text: texts[0],
        style: meta.style,
        prompt: meta.prompt,
        tags: meta.tags || [],
        modifiers: meta.modifiers || '',
      },
    ];
  }

  const max = Math.min(Math.max(exps.length, texts.length, 6), 12);
  const variants = [];
  for (let i = 0; i < max; i++) {
    variants.push({
      expression: exps[i % exps.length],
      text: texts[i % texts.length],
      style: meta.style,
      prompt: meta.prompt,
      tags: meta.tags || [],
      modifiers: meta.modifiers || '',
    });
  }
  return variants;
}

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, ai: Boolean(process.env.OPENAI_API_KEY) });
});

app.post('/api/cutline-preview', upload.single('image'), async (req, res) => {
  try {
    const meta = parseMeta(req);
    const buf = req.file?.buffer;
    if (!buf) return res.status(400).json({ error: 'image is required' });
    const source = meta.cropToSubject
      ? await autoCropWhitespace(buf, { threshold: meta.cropThreshold })
      : buf;
    const traced = await traceCustomCutline(source, {
      padding: meta.padding,
      threshold: meta.threshold,
      smoothing: meta.smoothing,
    });
    res.json(traced);
  } catch (err) {
    console.error('[cutline-preview] failed:', err);
    res.status(500).json({ error: err.message || 'trace failed' });
  }
});

app.post('/api/generate', upload.single('image'), async (req, res) => {
  try {
    const meta = parseMeta(req);
    const buf = req.file?.buffer
      || (typeof meta.imageBase64 === 'string'
        ? Buffer.from(meta.imageBase64.split(',').pop() || '', 'base64')
        : null);
    if (!buf || buf.length === 0) {
      return res.status(400).json({ error: 'image is required' });
    }

    const jobId = randomUUID();
    const jobDir = path.join(TMP_DIR, jobId);
    fs.mkdirSync(jobDir, { recursive: true });

    const variants = buildVariants(meta);
    const items = [];
    for (let i = 0; i < variants.length; i++) {
      const item = await generateSticker(buf, variants[i], meta, jobDir, i);
      items.push(item);
    }

    const pack = await composePack(items, meta, jobDir);
    jobs.set(jobId, { dir: jobDir, items, pack, createdAt: Date.now() });

    res.json({
      jobId,
      items: items.map((it) => ({
        id: it.id,
        label: it.label,
        png: `/api/asset/${jobId}/${path.basename(it.pngPath)}`,
        cutline: `/api/asset/${jobId}/${path.basename(it.svgPath)}`,
        pdf: `/api/asset/${jobId}/${path.basename(it.pdfPath)}`,
      })),
      sheet: pack.sheetPath ? `/api/asset/${jobId}/${path.basename(pack.sheetPath)}` : null,
      zip: `/api/asset/${jobId}/${path.basename(pack.zipPath)}`,
    });
  } catch (err) {
    console.error('[generate] failed:', err);
    res.status(500).json({ error: err.message || 'internal error' });
  }
});

app.get('/api/asset/:jobId/:file', (req, res) => {
  const job = jobs.get(req.params.jobId);
  if (!job) return res.status(404).end();
  const safe = path.basename(req.params.file);
  const full = path.join(job.dir, safe);
  if (!full.startsWith(job.dir)) return res.status(400).end();
  res.sendFile(full);
});

// Periodic cleanup: drop jobs older than 1h.
setInterval(() => {
  const cutoff = Date.now() - 60 * 60 * 1000;
  for (const [id, job] of jobs) {
    if (job.createdAt < cutoff) {
      jobs.delete(id);
      fs.rm(job.dir, { recursive: true, force: true }, () => {});
    }
  }
}, 5 * 60 * 1000).unref();

const PORT = Number(process.env.PORT || 3001);
app.listen(PORT, () => {
  console.log(`Sticker API listening on http://localhost:${PORT}`);
});
