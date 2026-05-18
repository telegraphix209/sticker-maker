// Wrap a cutline path string in a print-ready SVG using the CutContour spot
// color convention (magenta stroke, no fill). Recognized by Roland VersaWorks
// and most cutting plotters.
export function generateCutlineSVG({ width, height, viewBox, d }) {
  const stroke = Math.max(2, Math.round(Math.min(width, height) * 0.004));
  const vb = viewBox || `0 0 ${width} ${height}`;
  const safeD = String(d || '').replace(/"/g, '&quot;');
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${vb}">
  <title>CutContour</title>
  <desc>Spot color CutContour, 100% magenta, stroke only. Use as cutting path.</desc>
  <g id="CutContour" fill="none" stroke="#ff00ff" stroke-width="${stroke}" stroke-linejoin="round" stroke-linecap="round">
    <path d="${safeD}"/>
  </g>
</svg>
`;
}
