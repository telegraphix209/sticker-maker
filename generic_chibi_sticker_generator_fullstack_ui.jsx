import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { shapeCutlinePath } from './src/lib/cutlineShapes.js';
import { parsePath, serializePath, insertNodeAt, deleteNode } from './src/lib/pathEditor.js';

const STYLE_PRESETS = [
  'No Style',
  'Bold Outline',
  'Watercolor',
  'Comic / Pop',
  'Vintage Retro',
  'Pixel Art',
  'Holographic',
  'Neon Glow',
  'Hand-drawn',
  'Flat Vector',
  'Photographic',
  '3D Render',
];

const TAGS = [
  'Minimal',
  'Pastel',
  'Glossy',
  'Gritty',
  'Bold Outline',
  'Watercolor',
  'Comic',
  'Retro',
  'Soft',
  'High Contrast',
];

const VARIANT_TAGS = [
  'Happy',
  'Excited',
  'Cool',
  'Sleepy',
  'Sad',
  'Crying',
  'Surprised',
  'Confused',
  'Angry',
  'Laughing',
  'Bored',
  'Sick',
];

const CUTLINE_MODES = [
  { id: 'roundedRect', label: 'Rounded Rectangle' },
  { id: 'rect', label: 'Rectangle' },
  { id: 'circle', label: 'Circle' },
  { id: 'ellipse', label: 'Ellipse' },
  { id: 'squircle', label: 'Squircle' },
  { id: 'hexagon', label: 'Hexagon' },
  { id: 'star', label: 'Star' },
  { id: 'triangle', label: 'Triangle' },
  { id: 'custom', label: 'Custom (trace image)' },
];

const CANVAS_SIZES = [
  { id: '3x3', label: '3" x 3" Single Sticker' },
  { id: '8.5x11', label: '8.5" x 11" Sticker Sheet' },
  { id: 'custom', label: 'Custom Dimensions' },
];

const DEFAULT_PROMPT =
  'Create a clean sticker illustration from the uploaded image. Preserve the subject and lighting. White background. Print-ready high-resolution artwork.';

const DEFAULT_TEXTS = ['Hello!', 'Wow', 'Yes!', 'Approved'].join('\n');

const API_BASE = (typeof window !== 'undefined' && window.__STICKER_API__) || '';

function buildPrompt({ basePrompt, style, tags, modifiers }) {
  const parts = [basePrompt.trim()];
  if (style && style !== 'No Style') parts.push(`Style: ${style}.`);
  if (tags.length) parts.push(`Aesthetic tags: ${tags.join(', ')}.`);
  if (modifiers.trim()) parts.push(`Custom modifiers: ${modifiers.trim()}.`);
  return parts.filter(Boolean).join(' ');
}

function toggleSet(set, value) {
  const next = new Set(set);
  if (next.has(value)) next.delete(value);
  else next.add(value);
  return next;
}

function classNames(...xs) {
  return xs.filter(Boolean).join(' ');
}

export default function CustomStickerMakerApp() {
  const fileRef = useRef(null);

  const [imageFile, setImageFile] = useState(null);
  const [imageUrl, setImageUrl] = useState(null);
  const [imgDims, setImgDims] = useState(null); // {w, h}

  const [format, setFormat] = useState('single');
  const [style, setStyle] = useState('No Style');
  const [tags, setTags] = useState(() => new Set());
  const [basePrompt, setBasePrompt] = useState(DEFAULT_PROMPT);
  const [modifiers, setModifiers] = useState('');
  const [variants, setVariants] = useState(() => new Set());
  const [stickerTexts, setStickerTexts] = useState('');
  const [canvasSize, setCanvasSize] = useState('3x3');
  const [transparent, setTransparent] = useState(false);
  const [whiteBorder, setWhiteBorder] = useState(true);
  const [printLayer, setPrintLayer] = useState(true);
  const [cutContour, setCutContour] = useState(true);
  const [cropToSubject, setCropToSubject] = useState(false);

  // Cutline editor state.
  const [cutMode, setCutMode] = useState('roundedRect');
  const [cutPadding, setCutPadding] = useState(48);
  const [cutRadius, setCutRadius] = useState(120);
  const [cutThreshold, setCutThreshold] = useState(200);
  const [cutSmoothing, setCutSmoothing] = useState(1);
  const [traced, setTraced] = useState(null); // {d, viewBox, width, height}
  const [pathOverride, setPathOverride] = useState('');
  const [traceBusy, setTraceBusy] = useState(false);
  const [nodeEdit, setNodeEdit] = useState(false);
  const [nodeTool, setNodeTool] = useState('move'); // 'move' | 'add' | 'delete'

  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');
  const [error, setError] = useState(null);
  const [job, setJob] = useState(null);

  useEffect(() => {
    return () => {
      if (imageUrl) URL.revokeObjectURL(imageUrl);
    };
  }, [imageUrl]);

  const composedPrompt = useMemo(
    () => buildPrompt({ basePrompt, style, tags: [...tags], modifiers }),
    [basePrompt, style, tags, modifiers],
  );

  // Resolved cutline used for preview + sent in the generate payload.
  const cutline = useMemo(() => {
    if (pathOverride.trim() && traced) {
      return { ...traced, d: pathOverride.trim() };
    }
    if (cutMode === 'custom') {
      if (!traced) return null;
      return pathOverride.trim() ? { ...traced, d: pathOverride.trim() } : traced;
    }
    if (!imgDims) return null;
    const W = imgDims.w + cutPadding * 2;
    const H = imgDims.h + cutPadding * 2;
    const d = pathOverride.trim()
      ? pathOverride.trim()
      : shapeCutlinePath(cutMode, W, H, { radius: cutRadius });
    return { d, viewBox: `0 0 ${W} ${H}`, width: W, height: H };
  }, [cutMode, cutPadding, cutRadius, traced, pathOverride, imgDims]);

  const onFile = useCallback((file) => {
    if (!file) return;
    if (!/^image\/(png|jpe?g|webp)$/.test(file.type)) {
      setError('Please upload a PNG, JPG, or WEBP image.');
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      setError('Image must be 15 MB or smaller.');
      return;
    }
    setError(null);
    setImageFile(file);
    setTraced(null);
    setPathOverride('');
    setJob(null);
    const url = URL.createObjectURL(file);
    setImageUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return url;
    });
    const probe = new Image();
    probe.onload = () => setImgDims({ w: probe.naturalWidth, h: probe.naturalHeight });
    probe.src = url;
  }, []);

  const onDrop = useCallback(
    (e) => {
      e.preventDefault();
      onFile(e.dataTransfer?.files?.[0]);
    },
    [onFile],
  );
  const onDragOver = useCallback((e) => e.preventDefault(), []);

  const traceImage = useCallback(async () => {
    if (!imageFile) {
      setError('Upload an image first.');
      return;
    }
    setError(null);
    setTraceBusy(true);
    try {
      const fd = new FormData();
      fd.append('image', imageFile);
      fd.append(
        'meta',
        JSON.stringify({
          padding: cutPadding,
          threshold: cutThreshold,
          smoothing: cutSmoothing,
          cropToSubject,
        }),
      );
      const res = await fetch(`${API_BASE}/api/cutline-preview`, {
        method: 'POST',
        body: fd,
      });
      if (!res.ok) {
        const t = await res.text();
        throw new Error(`Trace failed (${res.status}): ${t.slice(0, 200)}`);
      }
      const data = await res.json();
      setTraced(data);
      setPathOverride('');
    } catch (e) {
      setError(e.message || 'Trace failed.');
    } finally {
      setTraceBusy(false);
    }
  }, [imageFile, cutPadding, cutThreshold, cutSmoothing, cropToSubject]);

  // Auto-trace when switching into custom mode if we don't have a trace yet.
  useEffect(() => {
    if (cutMode === 'custom' && imageFile && !traced && !traceBusy) {
      traceImage();
    }
  }, [cutMode, imageFile, traced, traceBusy, traceImage]);

  // Invalidate the cached trace when crop toggles, so the next pass re-traces
  // against the cropped (or uncropped) silhouette.
  useEffect(() => {
    setTraced(null);
  }, [cropToSubject]);

  const generate = useCallback(async () => {
    if (!imageFile) {
      setError('Upload an image first.');
      return;
    }
    if (!cutline) {
      setError('Cutline not ready yet.');
      return;
    }
    setError(null);
    setBusy(true);
    setProgress('Uploading image...');
    setJob(null);
    try {
      const fd = new FormData();
      fd.append('image', imageFile);
      const meta = {
        format,
        style,
        prompt: composedPrompt,
        tags: [...tags],
        modifiers,
        expressions: [...variants],
        texts: stickerTexts
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter(Boolean),
        canvasSize,
        transparent,
        whiteBorder,
        printLayer,
        cutContour,
        cropToSubject,
        cutline: {
          mode: cutMode,
          path: cutline.d,
          viewBox: cutline.viewBox,
          width: cutline.width,
          height: cutline.height,
          padding: cutPadding,
          radius: cutRadius,
          threshold: cutThreshold,
          smoothing: cutSmoothing,
        },
      };
      fd.append('meta', JSON.stringify(meta));
      setProgress('Generating stickers...');
      const res = await fetch(`${API_BASE}/api/generate`, {
        method: 'POST',
        body: fd,
      });
      if (!res.ok) {
        const t = await res.text();
        throw new Error(`Generation failed (${res.status}): ${t.slice(0, 240)}`);
      }
      const data = await res.json();
      setJob(data);
      setProgress('Done.');
    } catch (err) {
      console.error(err);
      setError(err.message || 'Unexpected error.');
      setProgress('');
    } finally {
      setBusy(false);
    }
  }, [
    imageFile,
    cutline,
    format,
    style,
    composedPrompt,
    tags,
    modifiers,
    variants,
    stickerTexts,
    canvasSize,
    transparent,
    whiteBorder,
    printLayer,
    cutContour,
    cropToSubject,
    cutMode,
    cutPadding,
    cutRadius,
    cutThreshold,
    cutSmoothing,
  ]);

  const downloadZip = useCallback(() => {
    if (job?.zip) window.open(`${API_BASE}${job.zip}`, '_blank', 'noopener');
  }, [job]);
  const downloadSheet = useCallback(() => {
    if (job?.sheet) window.open(`${API_BASE}${job.sheet}`, '_blank', 'noopener');
  }, [job]);

  return (
    <div className="min-h-screen bg-gray-100 text-gray-900">
      <header className="bg-white shadow-sm border-b">
        <div className="max-w-7xl mx-auto px-6 py-4 flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold">Custom Sticker Maker</h1>
            <p className="text-sm text-gray-500">
              Build print-ready die-cut stickers with shape or auto-traced cutlines.
            </p>
          </div>
          <button
            onClick={generate}
            disabled={busy}
            className="bg-black text-white px-5 py-2 rounded-2xl hover:opacity-90 transition disabled:opacity-50"
          >
            {busy ? 'Working...' : 'Generate'}
          </button>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-6 py-8 grid grid-cols-1 lg:grid-cols-3 gap-6">
        <section className="lg:col-span-1 bg-white rounded-3xl shadow-sm border p-6 space-y-6">
          {/* 1. Upload */}
          <div>
            <h2 className="text-xl font-semibold mb-2">1. Upload Photo</h2>
            <div
              onDrop={onDrop}
              onDragOver={onDragOver}
              className="border-2 border-dashed border-gray-300 rounded-3xl p-6 text-center bg-gray-50"
            >
              {imageUrl ? (
                <img
                  src={imageUrl}
                  alt="Upload preview"
                  className="mx-auto max-h-48 rounded-xl object-contain"
                />
              ) : (
                <>
                  <div aria-hidden className="text-5xl mb-4">📸</div>
                  <p className="font-medium">Drag &amp; drop your image</p>
                  <p className="text-sm text-gray-500 mt-1">PNG, JPG, WEBP supported</p>
                </>
              )}
              <input
                ref={fileRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(e) => onFile(e.target.files?.[0])}
              />
              <button
                onClick={() => fileRef.current?.click()}
                className="mt-4 bg-gray-900 text-white px-4 py-2 rounded-xl"
              >
                {imageUrl ? 'Replace File' : 'Browse Files'}
              </button>
            </div>
          </div>

          {/* 2. Format */}
          <div>
            <h2 className="text-xl font-semibold mb-3">2. Sticker Format</h2>
            <div className="grid grid-cols-2 gap-3">
              {[
                { id: 'single', title: 'Single Sticker', sub: 'Up to 3" x 3" die-cut' },
                { id: 'pack', title: 'Sticker Pack', sub: 'Tiled 8.5" x 11" sheet' },
              ].map((f) => (
                <button
                  key={f.id}
                  onClick={() => setFormat(f.id)}
                  aria-pressed={format === f.id}
                  className={classNames(
                    'rounded-2xl p-4 text-left transition',
                    format === f.id
                      ? 'border-2 border-black bg-gray-50'
                      : 'border hover:bg-gray-50',
                  )}
                >
                  <div className="text-lg font-semibold">{f.title}</div>
                  <div className="text-sm text-gray-500 mt-1">{f.sub}</div>
                </button>
              ))}
            </div>
          </div>

          {/* 3. Styling */}
          <div>
            <h2 className="text-xl font-semibold mb-3">3. Styling</h2>
            <div className="grid grid-cols-2 gap-2 mb-4">
              {STYLE_PRESETS.map((s) => (
                <button
                  key={s}
                  onClick={() => setStyle(s)}
                  aria-pressed={style === s}
                  className={classNames(
                    'rounded-xl px-3 py-2 text-sm font-medium transition',
                    style === s ? 'border-2 border-black bg-gray-50' : 'border hover:bg-gray-100',
                  )}
                >
                  {s}
                </button>
              ))}
            </div>

            <div className="border rounded-2xl p-4 bg-gray-50">
              <div className="flex items-center justify-between mb-3">
                <h3 className="font-semibold">Prompt Builder</h3>
                <span className="text-xs bg-black text-white px-2 py-1 rounded-full">
                  Layered
                </span>
              </div>
              <textarea
                value={basePrompt}
                onChange={(e) => setBasePrompt(e.target.value)}
                className="w-full border rounded-xl p-3 min-h-[110px] text-sm focus:outline-none focus:ring-2 focus:ring-pink-300"
              />
              <div className="grid grid-cols-2 gap-2 mt-3 text-sm">
                {TAGS.map((tag) => {
                  const active = tags.has(tag);
                  return (
                    <button
                      key={tag}
                      onClick={() => setTags(toggleSet(tags, tag))}
                      aria-pressed={active}
                      className={classNames(
                        'rounded-xl py-2 transition border',
                        active ? 'bg-black text-white border-black' : 'hover:bg-white',
                      )}
                    >
                      {active ? '- ' : '+ '}
                      {tag}
                    </button>
                  );
                })}
              </div>
              <div className="mt-3">
                <label htmlFor="modifiers" className="block text-sm font-medium mb-2">
                  Custom Modifiers
                </label>
                <input
                  id="modifiers"
                  value={modifiers}
                  onChange={(e) => setModifiers(e.target.value)}
                  className="w-full border rounded-xl px-4 py-3"
                  placeholder="Example: holographic outline, retro 90s, cel-shaded"
                />
              </div>
              <details className="mt-3 text-xs text-gray-600">
                <summary className="cursor-pointer">Show composed prompt</summary>
                <pre className="whitespace-pre-wrap mt-2 bg-white border rounded-lg p-2">
                  {composedPrompt}
                </pre>
              </details>
            </div>
          </div>

          {/* 4. Cutline */}
          <CutlineEditor
            mode={cutMode}
            setMode={setCutMode}
            padding={cutPadding}
            setPadding={setCutPadding}
            radius={cutRadius}
            setRadius={setCutRadius}
            threshold={cutThreshold}
            setThreshold={setCutThreshold}
            smoothing={cutSmoothing}
            setSmoothing={setCutSmoothing}
            pathOverride={pathOverride}
            setPathOverride={setPathOverride}
            traced={traced}
            cutline={cutline}
            traceBusy={traceBusy}
            onTrace={traceImage}
            disabled={!imageFile}
            onResetEdit={() => setPathOverride('')}
            nodeEdit={nodeEdit}
            setNodeEdit={setNodeEdit}
            nodeTool={nodeTool}
            setNodeTool={setNodeTool}
          />

          {/* 5. Variants */}
          <div>
            <h2 className="text-xl font-semibold mb-3">5. Variants (optional)</h2>
            <div className="flex flex-wrap gap-2">
              {VARIANT_TAGS.map((v) => {
                const active = variants.has(v);
                return (
                  <button
                    key={v}
                    onClick={() => setVariants(toggleSet(variants, v))}
                    aria-pressed={active}
                    className={classNames(
                      'px-3 py-2 rounded-full text-sm transition border',
                      active
                        ? 'bg-pink-500 text-white border-pink-500'
                        : 'bg-pink-100 text-pink-700 border-transparent hover:bg-pink-200',
                    )}
                  >
                    {v}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 6. Sticker text */}
          <div>
            <h2 className="text-xl font-semibold mb-3">6. Sticker Text</h2>
            <textarea
              value={stickerTexts}
              onChange={(e) => setStickerTexts(e.target.value)}
              className="w-full border rounded-2xl p-4 min-h-[120px] focus:outline-none focus:ring-2 focus:ring-pink-300"
              placeholder={DEFAULT_TEXTS}
            />
            <p className="text-xs text-gray-500 mt-1">One caption per line.</p>
          </div>

          {/* 7. Output */}
          <div>
            <h2 className="text-xl font-semibold mb-3">7. Output &amp; Print</h2>
            <div className="space-y-4">
              <div>
                <label htmlFor="canvasSize" className="block text-sm font-medium mb-2">
                  Canvas Size
                </label>
                <select
                  id="canvasSize"
                  value={canvasSize}
                  onChange={(e) => setCanvasSize(e.target.value)}
                  className="w-full border rounded-xl px-4 py-3"
                >
                  {CANVAS_SIZES.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>
              {[
                { label: 'Crop to subject (remove white space)', value: cropToSubject, set: setCropToSubject },
                { label: 'Transparent Background', value: transparent, set: setTransparent },
                { label: 'White Sticker Border', value: whiteBorder, set: setWhiteBorder },
                { label: 'Generate Print Layer', value: printLayer, set: setPrintLayer },
                { label: 'Generate CutContour Layer', value: cutContour, set: setCutContour },
              ].map((row) => (
                <label key={row.label} className="flex items-center justify-between cursor-pointer">
                  <span className="text-sm font-medium">{row.label}</span>
                  <input
                    type="checkbox"
                    checked={row.value}
                    onChange={(e) => row.set(e.target.checked)}
                    className="w-5 h-5"
                  />
                </label>
              ))}
            </div>
          </div>

          {error && (
            <div role="alert" className="border border-red-300 bg-red-50 text-red-700 rounded-2xl p-3 text-sm">
              {error}
            </div>
          )}

          <button
            onClick={generate}
            disabled={busy}
            className="w-full bg-pink-500 hover:bg-pink-600 transition text-white py-4 rounded-2xl font-semibold text-lg disabled:opacity-50"
          >
            {busy ? progress || 'Working...' : 'Generate Stickers'}
          </button>
        </section>

        {/* Preview */}
        <section className="lg:col-span-2 bg-white rounded-3xl shadow-sm border p-6">
          <div className="flex items-center justify-between mb-6">
            <div>
              <h2 className="text-2xl font-bold">Preview</h2>
              <p className="text-gray-500 text-sm">
                Cutline overlay shows die-cut path in magenta. Generate to render artwork.
              </p>
            </div>
            <div className="flex gap-3">
              <button
                onClick={downloadSheet}
                disabled={!job?.sheet}
                className="border px-4 py-2 rounded-xl hover:bg-gray-100 disabled:opacity-40"
              >
                Download Sheet
              </button>
              <button
                onClick={downloadZip}
                disabled={!job?.zip}
                className="bg-black text-white px-4 py-2 rounded-xl hover:opacity-90 disabled:opacity-40"
              >
                Export ZIP
              </button>
            </div>
          </div>

          <div className="bg-gray-100 rounded-3xl min-h-[480px] flex items-center justify-center overflow-hidden border p-4">
            {busy && (
              <div className="text-center">
                <div aria-hidden className="text-5xl mb-3 animate-pulse">🎨</div>
                <p className="text-lg font-medium">{progress || 'Working...'}</p>
              </div>
            )}

            {!busy && !job && imageUrl && cutline && (
              nodeEdit ? (
                <NodeEditor
                  imageUrl={imageUrl}
                  imgDims={imgDims}
                  cutline={cutline}
                  cutMode={cutMode}
                  cutPadding={cutPadding}
                  tool={nodeTool}
                  onChange={(d) => setPathOverride(d)}
                />
              ) : (
                <CutlinePreview imageUrl={imageUrl} imgDims={imgDims} cutline={cutline} cutPadding={cutPadding} cutMode={cutMode} />
              )
            )}

            {!busy && !job && !imageUrl && (
              <div className="text-center">
                <div aria-hidden className="text-7xl mb-4">✂️</div>
                <p className="text-lg font-medium">Upload an image to design your cutline</p>
                <p className="text-sm text-gray-500 mt-2">
                  Choose a shape or trace the silhouette automatically.
                </p>
              </div>
            )}

            {!busy && job && (
              <div className="w-full">
                {job.sheet && (
                  <div className="mb-6">
                    <h3 className="font-semibold mb-2">Sheet</h3>
                    <img
                      src={`${API_BASE}${job.sheet}`}
                      alt="Sticker sheet"
                      className="w-full rounded-2xl border bg-white"
                    />
                  </div>
                )}
                <h3 className="font-semibold mb-2">Stickers</h3>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
                  {job.items?.map((it) => (
                    <figure key={it.id} className="bg-white rounded-2xl border p-3 flex flex-col items-center">
                      <img src={`${API_BASE}${it.png}`} alt={it.label} className="w-full aspect-square object-contain" />
                      <figcaption className="text-xs text-gray-600 mt-2 truncate w-full text-center">
                        {it.label}
                      </figcaption>
                      <div className="flex gap-2 mt-2 text-xs">
                        <a className="underline" href={`${API_BASE}${it.png}`} target="_blank" rel="noreferrer">PNG</a>
                        <a className="underline" href={`${API_BASE}${it.cutline}`} target="_blank" rel="noreferrer">SVG</a>
                        <a className="underline" href={`${API_BASE}${it.pdf}`} target="_blank" rel="noreferrer">PDF</a>
                      </div>
                    </figure>
                  ))}
                </div>
              </div>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}

function CutlineEditor(props) {
  const {
    mode, setMode, padding, setPadding, radius, setRadius,
    threshold, setThreshold, smoothing, setSmoothing,
    pathOverride, setPathOverride, traced, cutline,
    traceBusy, onTrace, disabled, onResetEdit,
    nodeEdit, setNodeEdit, nodeTool, setNodeTool,
  } = props;

  const isCustom = mode === 'custom';
  const isShape = !isCustom;
  const canNodeEdit = Boolean(cutline);

  return (
    <div>
      <div className="flex items-center justify-between mb-3">
        <h2 className="text-xl font-semibold">4. Cutline</h2>
        <span className="text-xs bg-black text-white px-2 py-1 rounded-full">Auto + Editable</span>
      </div>

      <label htmlFor="cutMode" className="block text-sm font-medium mb-2">
        Cut shape
      </label>
      <select
        id="cutMode"
        value={mode}
        onChange={(e) => setMode(e.target.value)}
        className="w-full border rounded-xl px-4 py-3 mb-3"
      >
        {CUTLINE_MODES.map((m) => (
          <option key={m.id} value={m.id}>{m.label}</option>
        ))}
      </select>

      <Slider id="pad" label={`Padding (${padding}px)`} min={0} max={200} value={padding} onChange={setPadding} />

      {mode === 'roundedRect' && (
        <Slider id="rad" label={`Corner radius (${radius}px)`} min={0} max={400} value={radius} onChange={setRadius} />
      )}

      {isCustom && (
        <div className="mt-2 space-y-2">
          <Slider id="thr" label={`Alpha threshold (${threshold})`} min={1} max={254} value={threshold} onChange={setThreshold} />
          <Slider id="smt" label={`Smoothing (${smoothing.toFixed(2)})`} min={0.1} max={1.3} step={0.05} value={smoothing} onChange={setSmoothing} />
          <button
            onClick={onTrace}
            disabled={disabled || traceBusy}
            className="w-full mt-1 bg-gray-900 text-white py-2 rounded-xl disabled:opacity-50"
          >
            {traceBusy ? 'Tracing...' : traced ? 'Re-trace Image' : 'Trace Image'}
          </button>
          <p className="text-xs text-gray-500">
            Tracing requires an image with a removed background (alpha channel) for best results.
          </p>
        </div>
      )}

      <details className="mt-3 text-sm">
        <summary className="cursor-pointer font-medium">Edit path data (advanced)</summary>
        <p className="text-xs text-gray-500 mt-2">
          Modify the SVG path "d" attribute below. Coordinates use the canvas above. Clear to revert.
        </p>
        <textarea
          value={pathOverride || cutline?.d || ''}
          onChange={(e) => setPathOverride(e.target.value)}
          spellCheck={false}
          className="mt-2 w-full font-mono text-xs border rounded-xl p-2 min-h-[120px]"
          placeholder="M0,0 H100 V100 H0 Z"
        />
        <div className="flex gap-2 mt-2">
          <button onClick={onResetEdit} className="text-xs underline text-gray-600">
            Reset to generated path
          </button>
          {isShape && (
            <span className="text-xs text-gray-400 ml-auto">
              Edits override the shape until reset.
            </span>
          )}
        </div>
      </details>

      <div className="mt-3 border-t pt-3">
        <div className="flex items-center justify-between">
          <label className="text-sm font-medium">
            <input
              type="checkbox"
              className="mr-2 align-middle"
              checked={Boolean(nodeEdit)}
              disabled={!canNodeEdit}
              onChange={(e) => setNodeEdit(e.target.checked)}
            />
            Edit cutline nodes
          </label>
          {nodeEdit && (
            <button
              onClick={onResetEdit}
              className="text-xs underline text-gray-600"
              title="Discard node edits and revert"
            >
              Revert
            </button>
          )}
        </div>
        {nodeEdit && (
          <div className="mt-2 grid grid-cols-3 gap-2 text-xs">
            {[
              { id: 'move', label: 'Move' },
              { id: 'add', label: 'Add Node' },
              { id: 'delete', label: 'Delete' },
            ].map((t) => (
              <button
                key={t.id}
                onClick={() => setNodeTool(t.id)}
                aria-pressed={nodeTool === t.id}
                className={classNames(
                  'rounded-xl py-2 border transition',
                  nodeTool === t.id ? 'bg-black text-white border-black' : 'hover:bg-gray-100',
                )}
              >
                {t.label}
              </button>
            ))}
          </div>
        )}
        {nodeEdit && (
          <p className="text-xs text-gray-500 mt-2">
            Drag anchors (filled) or bezier handles (hollow). In Add mode, click the path to insert a node. In Delete mode, click an anchor to remove it.
          </p>
        )}
      </div>
    </div>
  );
}

function Slider({ id, label, min, max, value, onChange, step = 1 }) {
  return (
    <div className="mb-2">
      <label htmlFor={id} className="block text-xs font-medium mb-1">{label}</label>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full"
      />
    </div>
  );
}

function CutlinePreview({ imageUrl, imgDims, cutline, cutPadding, cutMode }) {
  if (!cutline || !imgDims) {
    return (
      <div className="text-center text-gray-500 text-sm">
        <div aria-hidden className="text-5xl mb-3">⏳</div>
        Resolving cutline...
      </div>
    );
  }
  // For shape modes: image sits at (cutPadding, cutPadding).
  // For custom modes: traced viewBox already accounts for padding around (cutPadding, cutPadding).
  const offsetX = cutMode === 'custom' ? (cutline.padding ?? cutPadding) : cutPadding;
  const offsetY = cutMode === 'custom' ? (cutline.padding ?? cutPadding) : cutPadding;
  const stroke = Math.max(2, Math.round(Math.min(cutline.width, cutline.height) * 0.005));
  return (
    <div className="w-full max-w-2xl">
      <svg viewBox={cutline.viewBox} className="w-full bg-white border rounded-2xl">
        <image
          href={imageUrl}
          x={offsetX}
          y={offsetY}
          width={imgDims.w}
          height={imgDims.h}
          preserveAspectRatio="none"
        />
        <path
          d={cutline.d}
          fill="none"
          stroke="#ff00ff"
          strokeWidth={stroke}
          strokeDasharray={`${stroke * 4} ${stroke * 3}`}
          strokeLinejoin="round"
          strokeLinecap="round"
        />
      </svg>
      <p className="text-xs text-gray-500 mt-2 text-center">
        Magenta dashed line is the CutContour. Use the editor on the left to tweak it.
      </p>
    </div>
  );
}

function NodeEditor({ imageUrl, imgDims, cutline, cutMode, cutPadding, tool, onChange }) {
  const svgRef = useRef(null);
  const dragRef = useRef(null);

  // Re-parse on every render so external edits (textarea, sliders) stay in sync.
  const segments = useMemo(() => {
    try {
      return parsePath(cutline?.d || '');
    } catch {
      return [];
    }
  }, [cutline?.d]);

  const [selectedIdx, setSelectedIdx] = useState(null);

  // Reset selection if the segment count shrinks below it.
  useEffect(() => {
    if (selectedIdx != null && selectedIdx >= segments.length) {
      setSelectedIdx(null);
    }
  }, [segments.length, selectedIdx]);

  if (!cutline || !imgDims) return null;

  const offsetX = cutMode === 'custom' ? (cutline.padding ?? cutPadding) : cutPadding;
  const offsetY = cutMode === 'custom' ? (cutline.padding ?? cutPadding) : cutPadding;
  const vbParts = (cutline.viewBox || `0 0 ${cutline.width} ${cutline.height}`).split(/\s+/).map(Number);
  const vbW = vbParts[2] || cutline.width || 100;
  const vbH = vbParts[3] || cutline.height || 100;
  const baseDim = Math.min(vbW, vbH);
  const stroke = Math.max(2, Math.round(baseDim * 0.005));
  const anchorR = Math.max(4, baseDim * 0.012);
  const ctrlR = Math.max(3, baseDim * 0.009);

  function svgPoint(e) {
    const svg = svgRef.current;
    if (!svg) return { x: 0, y: 0 };
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const ctm = svg.getScreenCTM();
    if (!ctm) return { x: 0, y: 0 };
    const inv = ctm.inverse();
    const p = pt.matrixTransform(inv);
    return { x: p.x, y: p.y };
  }

  function commit(next) {
    onChange(serializePath(next));
  }

  function startDrag(e, idx, kind) {
    if (tool === 'delete' && kind === 'anchor') {
      commit(deleteNode(segments, idx));
      setSelectedIdx(null);
      return;
    }
    if (tool !== 'move') return;
    e.preventDefault();
    e.stopPropagation();
    setSelectedIdx(idx);
    const start = svgPoint(e);
    const orig = { ...segments[idx] };
    dragRef.current = { idx, kind, start, orig };
    try { e.target.setPointerCapture(e.pointerId); } catch {}
  }

  function onMove(e) {
    if (!dragRef.current) return;
    const { idx, kind, start, orig } = dragRef.current;
    const p = svgPoint(e);
    const dx = p.x - start.x;
    const dy = p.y - start.y;
    const next = segments.slice();
    const seg = { ...orig };
    if (kind === 'anchor' && orig.anchor) {
      const nx = orig.anchor.x + dx;
      const ny = orig.anchor.y + dy;
      seg.anchor = { x: nx, y: ny };
      // Move attached control points with the anchor so the local curve
      // shape is preserved (Illustrator-style anchor drag).
      if (orig.ctrl2) seg.ctrl2 = { x: orig.ctrl2.x + dx, y: orig.ctrl2.y + dy };
      const after = segments[idx + 1];
      if (after && after.cmd === 'C') {
        next[idx + 1] = {
          ...after,
          ctrl1: { x: after.ctrl1.x + dx, y: after.ctrl1.y + dy },
        };
      }
    } else if (kind === 'ctrl1' && orig.ctrl1) {
      seg.ctrl1 = { x: orig.ctrl1.x + dx, y: orig.ctrl1.y + dy };
    } else if (kind === 'ctrl2' && orig.ctrl2) {
      seg.ctrl2 = { x: orig.ctrl2.x + dx, y: orig.ctrl2.y + dy };
    } else {
      return;
    }
    next[idx] = seg;
    commit(next);
  }

  function endDrag() {
    dragRef.current = null;
  }

  function onCanvasClick(e) {
    if (tool !== 'add') return;
    // Only treat as path insert if click hit the SVG background, not a handle.
    if (e.target !== svgRef.current && e.target.tagName !== 'path' && e.target.tagName !== 'image') return;
    const p = svgPoint(e);
    commit(insertNodeAt(segments, p));
  }

  // Build handle/anchor render list. Show ctrl handles only for the selected
  // anchor and its outgoing curve (segment idx + 1) to avoid visual clutter.
  const handles = [];
  segments.forEach((s, i) => {
    if (s.cmd === 'Z') return;
    if (!s.anchor) return;
    handles.push({ kind: 'anchor', idx: i, x: s.anchor.x, y: s.anchor.y, seg: s });
  });

  const ctrlNodes = [];
  if (selectedIdx != null && segments[selectedIdx]) {
    const sel = segments[selectedIdx];
    if (sel.cmd === 'C' && sel.ctrl2 && sel.anchor) {
      ctrlNodes.push({ kind: 'ctrl2', idx: selectedIdx, x: sel.ctrl2.x, y: sel.ctrl2.y, lineTo: sel.anchor });
    }
    if (sel.cmd === 'C' && sel.ctrl1) {
      const prev = segments[selectedIdx - 1];
      const prevAnchor = prev && prev.anchor ? prev.anchor : sel.anchor;
      ctrlNodes.push({ kind: 'ctrl1', idx: selectedIdx, x: sel.ctrl1.x, y: sel.ctrl1.y, lineTo: prevAnchor });
    }
    const next = segments[selectedIdx + 1];
    if (next && next.cmd === 'C' && next.ctrl1 && sel.anchor) {
      ctrlNodes.push({ kind: 'ctrl1', idx: selectedIdx + 1, x: next.ctrl1.x, y: next.ctrl1.y, lineTo: sel.anchor });
    }
  }

  const cursor = tool === 'add' ? 'crosshair' : tool === 'delete' ? 'not-allowed' : 'default';

  return (
    <div className="w-full max-w-2xl">
      <svg
        ref={svgRef}
        viewBox={cutline.viewBox}
        className="w-full bg-white border rounded-2xl select-none"
        style={{ cursor, touchAction: 'none' }}
        onPointerMove={onMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onClick={onCanvasClick}
      >
        <image
          href={imageUrl}
          x={offsetX}
          y={offsetY}
          width={imgDims.w}
          height={imgDims.h}
          preserveAspectRatio="none"
          style={{ opacity: 0.85, pointerEvents: 'none' }}
        />
        <path
          d={cutline.d}
          fill="none"
          stroke="#ff00ff"
          strokeWidth={stroke}
          strokeDasharray={`${stroke * 4} ${stroke * 3}`}
          strokeLinejoin="round"
          strokeLinecap="round"
          style={{ cursor: tool === 'add' ? 'crosshair' : 'default' }}
        />

        {ctrlNodes.map((c, i) => (
          <g key={`ctrl-${i}`}>
            <line
              x1={c.x}
              y1={c.y}
              x2={c.lineTo.x}
              y2={c.lineTo.y}
              stroke="#0ea5e9"
              strokeWidth={Math.max(1, stroke * 0.5)}
              strokeDasharray={`${stroke} ${stroke}`}
            />
            <circle
              cx={c.x}
              cy={c.y}
              r={ctrlR}
              fill="#ffffff"
              stroke="#0ea5e9"
              strokeWidth={Math.max(1, stroke * 0.6)}
              style={{ cursor: 'grab' }}
              onPointerDown={(e) => startDrag(e, c.idx, c.kind)}
            />
          </g>
        ))}

        {handles.map((h) => {
          const isSel = h.idx === selectedIdx;
          return (
            <circle
              key={`a-${h.idx}`}
              cx={h.x}
              cy={h.y}
              r={isSel ? anchorR * 1.25 : anchorR}
              fill={isSel ? '#f59e0b' : '#000000'}
              stroke="#ffffff"
              strokeWidth={Math.max(1, stroke * 0.6)}
              style={{ cursor: tool === 'delete' ? 'not-allowed' : 'grab' }}
              onPointerDown={(e) => startDrag(e, h.idx, 'anchor')}
            />
          );
        })}
      </svg>
      <p className="text-xs text-gray-500 mt-2 text-center">
        {segments.filter((s) => s.cmd !== 'Z').length} nodes · tool: <span className="font-medium">{tool}</span>
        {selectedIdx != null && <span> · selected #{selectedIdx}</span>}
      </p>
    </div>
  );
}
