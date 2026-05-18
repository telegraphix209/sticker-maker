// Shape-based cutline path generators. Pure math; identical to the
// frontend implementation so previews match exports exactly.
export function shapeCutlinePath(mode, W, H, options = {}) {
  const radius = Math.max(0, Number(options.radius) || 0);
  switch (mode) {
    case 'rect':
      return `M0,0 H${W} V${H} H0 Z`;

    case 'roundedRect': {
      const rr = Math.min(radius || Math.min(W, H) * 0.18, Math.min(W, H) / 2);
      return (
        `M${rr},0 H${W - rr} A${rr},${rr} 0 0 1 ${W},${rr} V${H - rr} ` +
        `A${rr},${rr} 0 0 1 ${W - rr},${H} H${rr} A${rr},${rr} 0 0 1 0,${H - rr} ` +
        `V${rr} A${rr},${rr} 0 0 1 ${rr},0 Z`
      );
    }

    case 'circle': {
      const cx = W / 2;
      const cy = H / 2;
      const r = Math.min(W, H) / 2;
      return `M${cx - r},${cy} A${r},${r} 0 1 0 ${cx + r},${cy} A${r},${r} 0 1 0 ${cx - r},${cy} Z`;
    }

    case 'ellipse': {
      const cx = W / 2;
      const cy = H / 2;
      const rx = W / 2;
      const ry = H / 2;
      return `M${cx - rx},${cy} A${rx},${ry} 0 1 0 ${cx + rx},${cy} A${rx},${ry} 0 1 0 ${cx - rx},${cy} Z`;
    }

    case 'squircle': {
      // Cubic-bezier squircle approximation.
      const cx = W / 2;
      const cy = H / 2;
      const k = 0.5522847498;
      const ox = cx * k;
      const oy = cy * k;
      return (
        `M0,${cy} ` +
        `C0,${cy - oy} ${cx - ox},0 ${cx},0 ` +
        `C${cx + ox},0 ${W},${cy - oy} ${W},${cy} ` +
        `C${W},${cy + oy} ${cx + ox},${H} ${cx},${H} ` +
        `C${cx - ox},${H} 0,${cy + oy} 0,${cy} Z`
      );
    }

    case 'hexagon':
      return polygonPath(W, H, 6, -Math.PI / 2);

    case 'star':
      return starPath(W, H, 5, 0.5);

    case 'triangle':
      return polygonPath(W, H, 3, -Math.PI / 2);

    default:
      return shapeCutlinePath('roundedRect', W, H, { radius });
  }
}

function polygonPath(W, H, sides, startAngle) {
  const cx = W / 2;
  const cy = H / 2;
  const r = Math.min(W, H) / 2;
  let d = '';
  for (let i = 0; i < sides; i++) {
    const a = startAngle + (i * 2 * Math.PI) / sides;
    const x = cx + r * Math.cos(a);
    const y = cy + r * Math.sin(a);
    d += (i === 0 ? 'M' : 'L') + x.toFixed(2) + ',' + y.toFixed(2) + ' ';
  }
  return d + 'Z';
}

function starPath(W, H, points, innerRatio) {
  const cx = W / 2;
  const cy = H / 2;
  const rOut = Math.min(W, H) / 2;
  const rIn = rOut * innerRatio;
  let d = '';
  for (let i = 0; i < points * 2; i++) {
    const angle = (Math.PI / points) * i - Math.PI / 2;
    const r = i % 2 === 0 ? rOut : rIn;
    const x = cx + r * Math.cos(angle);
    const y = cy + r * Math.sin(angle);
    d += (i === 0 ? 'M' : 'L') + x.toFixed(2) + ',' + y.toFixed(2) + ' ';
  }
  return d + 'Z';
}
