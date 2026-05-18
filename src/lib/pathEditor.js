// SVG path parser/serializer specialized for the cutline editor.
// Normalizes every input command to one of: M, L, C, A, Z.
//   - H/V are expanded to L.
//   - Q/T are converted to equivalent C (cubic) so anchors + 2 handles work.
//   - S is expanded to C with the reflected previous handle.
//   - All coordinates become absolute.
// The output is a flat array of segments, each having an `anchor` (except Z)
// and, when applicable, `ctrl1`/`ctrl2` control points.
export function parsePath(d) {
  if (!d || typeof d !== 'string') return [];
  const tokens = tokenize(d);
  const segs = [];
  let i = 0;
  let cx = 0;
  let cy = 0;
  let startX = 0;
  let startY = 0;
  let lastCmd = null;
  let lastCtrl = null;

  const read = (n) => {
    const out = [];
    for (let k = 0; k < n; k++) {
      const t = tokens[i++];
      if (!t || t.type !== 'num') throw new Error('path: expected number');
      out.push(t.value);
    }
    return out;
  };

  while (i < tokens.length) {
    let cmd;
    const t = tokens[i];
    if (t.type === 'cmd') {
      cmd = t.value;
      i++;
    } else {
      // implicit repetition: after M continues as L, after m as l
      if (!lastCmd) throw new Error('path: number before command');
      cmd = lastCmd === 'M' ? 'L' : lastCmd === 'm' ? 'l' : lastCmd;
    }
    lastCmd = cmd;
    const abs = cmd === cmd.toUpperCase();
    const C = cmd.toUpperCase();

    switch (C) {
      case 'M': {
        const [x, y] = read(2);
        const ax = abs ? x : cx + x;
        const ay = abs ? y : cy + y;
        segs.push({ cmd: 'M', anchor: { x: ax, y: ay } });
        cx = startX = ax;
        cy = startY = ay;
        lastCtrl = null;
        break;
      }
      case 'L': {
        const [x, y] = read(2);
        const ax = abs ? x : cx + x;
        const ay = abs ? y : cy + y;
        segs.push({ cmd: 'L', anchor: { x: ax, y: ay } });
        cx = ax;
        cy = ay;
        lastCtrl = null;
        break;
      }
      case 'H': {
        const [x] = read(1);
        const ax = abs ? x : cx + x;
        segs.push({ cmd: 'L', anchor: { x: ax, y: cy } });
        cx = ax;
        lastCtrl = null;
        break;
      }
      case 'V': {
        const [y] = read(1);
        const ay = abs ? y : cy + y;
        segs.push({ cmd: 'L', anchor: { x: cx, y: ay } });
        cy = ay;
        lastCtrl = null;
        break;
      }
      case 'C': {
        const [x1, y1, x2, y2, x, y] = read(6);
        const c1 = { x: abs ? x1 : cx + x1, y: abs ? y1 : cy + y1 };
        const c2 = { x: abs ? x2 : cx + x2, y: abs ? y2 : cy + y2 };
        const ax = abs ? x : cx + x;
        const ay = abs ? y : cy + y;
        segs.push({ cmd: 'C', ctrl1: c1, ctrl2: c2, anchor: { x: ax, y: ay } });
        cx = ax;
        cy = ay;
        lastCtrl = c2;
        break;
      }
      case 'S': {
        const [x2, y2, x, y] = read(4);
        const c2 = { x: abs ? x2 : cx + x2, y: abs ? y2 : cy + y2 };
        const ax = abs ? x : cx + x;
        const ay = abs ? y : cy + y;
        const prev = segs[segs.length - 1];
        const reflected = lastCtrl && prev && prev.cmd === 'C'
          ? { x: 2 * cx - lastCtrl.x, y: 2 * cy - lastCtrl.y }
          : { x: cx, y: cy };
        segs.push({ cmd: 'C', ctrl1: reflected, ctrl2: c2, anchor: { x: ax, y: ay } });
        cx = ax;
        cy = ay;
        lastCtrl = c2;
        break;
      }
      case 'Q': {
        const [x1, y1, x, y] = read(4);
        const q = { x: abs ? x1 : cx + x1, y: abs ? y1 : cy + y1 };
        const ax = abs ? x : cx + x;
        const ay = abs ? y : cy + y;
        const c1 = { x: cx + (2 / 3) * (q.x - cx), y: cy + (2 / 3) * (q.y - cy) };
        const c2 = { x: ax + (2 / 3) * (q.x - ax), y: ay + (2 / 3) * (q.y - ay) };
        segs.push({ cmd: 'C', ctrl1: c1, ctrl2: c2, anchor: { x: ax, y: ay } });
        cx = ax;
        cy = ay;
        lastCtrl = q;
        break;
      }
      case 'T': {
        const [x, y] = read(2);
        const ax = abs ? x : cx + x;
        const ay = abs ? y : cy + y;
        const q = lastCtrl
          ? { x: 2 * cx - lastCtrl.x, y: 2 * cy - lastCtrl.y }
          : { x: cx, y: cy };
        const c1 = { x: cx + (2 / 3) * (q.x - cx), y: cy + (2 / 3) * (q.y - cy) };
        const c2 = { x: ax + (2 / 3) * (q.x - ax), y: ay + (2 / 3) * (q.y - ay) };
        segs.push({ cmd: 'C', ctrl1: c1, ctrl2: c2, anchor: { x: ax, y: ay } });
        cx = ax;
        cy = ay;
        lastCtrl = q;
        break;
      }
      case 'A': {
        const [rx, ry, xRot, large, sweep, x, y] = read(7);
        const ax = abs ? x : cx + x;
        const ay = abs ? y : cy + y;
        segs.push({
          cmd: 'A',
          rx,
          ry,
          xRot,
          large,
          sweep,
          anchor: { x: ax, y: ay },
        });
        cx = ax;
        cy = ay;
        lastCtrl = null;
        break;
      }
      case 'Z': {
        segs.push({ cmd: 'Z' });
        cx = startX;
        cy = startY;
        lastCtrl = null;
        break;
      }
      default:
        throw new Error(`path: unsupported command ${cmd}`);
    }
  }
  return segs;
}

export function serializePath(segs) {
  return segs
    .map((s) => {
      switch (s.cmd) {
        case 'M':
          return `M${n(s.anchor.x)},${n(s.anchor.y)}`;
        case 'L':
          return `L${n(s.anchor.x)},${n(s.anchor.y)}`;
        case 'C':
          return (
            `C${n(s.ctrl1.x)},${n(s.ctrl1.y)} ` +
            `${n(s.ctrl2.x)},${n(s.ctrl2.y)} ` +
            `${n(s.anchor.x)},${n(s.anchor.y)}`
          );
        case 'A':
          return (
            `A${n(s.rx)},${n(s.ry)} ${n(s.xRot)} ` +
            `${s.large},${s.sweep} ${n(s.anchor.x)},${n(s.anchor.y)}`
          );
        case 'Z':
          return 'Z';
        default:
          return '';
      }
    })
    .join(' ');
}

// Insert a node at the click point as a straight-line segment after the
// closest existing anchor. Keeps the subpath closure (Z) at the end.
export function insertNodeAt(segs, point) {
  let bestIdx = 1;
  let bestDist = Infinity;
  for (let i = 1; i < segs.length; i++) {
    const a = segs[i].anchor;
    if (!a) continue;
    const d2 = (a.x - point.x) ** 2 + (a.y - point.y) ** 2;
    if (d2 < bestDist) {
      bestDist = d2;
      bestIdx = i;
    }
  }
  const insertIdx = segs[bestIdx].cmd === 'Z' ? bestIdx : bestIdx + 1;
  const next = segs.slice();
  next.splice(insertIdx, 0, { cmd: 'L', anchor: { x: point.x, y: point.y } });
  return next;
}

// Remove the segment at `idx`. Refuses to remove the initial M or the
// closing Z.
export function deleteNode(segs, idx) {
  if (idx <= 0 || idx >= segs.length) return segs;
  const s = segs[idx];
  if (s.cmd === 'M' || s.cmd === 'Z') return segs;
  const next = segs.slice();
  next.splice(idx, 1);
  return next;
}

function n(v) {
  return Number(v).toFixed(2);
}

function tokenize(d) {
  const tokens = [];
  const numRe = /-?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/g;
  let i = 0;
  while (i < d.length) {
    const c = d[i];
    if (c === ' ' || c === ',' || c === '\t' || c === '\n' || c === '\r') {
      i++;
      continue;
    }
    if (/[MmLlHhVvCcSsQqTtAaZz]/.test(c)) {
      tokens.push({ type: 'cmd', value: c });
      i++;
      continue;
    }
    if (/[-.\d]/.test(c)) {
      numRe.lastIndex = i;
      const m = numRe.exec(d);
      if (!m || m.index !== i) {
        i++;
        continue;
      }
      tokens.push({ type: 'num', value: parseFloat(m[0]) });
      i = numRe.lastIndex;
      continue;
    }
    i++;
  }
  return tokens;
}
