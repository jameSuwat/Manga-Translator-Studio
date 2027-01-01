// Synthetic page builders shared by the regression tests (Phase 5.0.14).
// These pages are NOT real manga images; they only exercise geometry safety.
import { makeCanvas } from './fake-canvas.mjs';

export function ellipsePts(cx, cy, rx, ry, n = 16) {
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    pts.push([cx + Math.cos(a) * rx, cy + Math.sin(a) * ry]);
  }
  return pts;
}

export function buildSynthetic(spec = {}) {
  const W = spec.W || 240;
  const H = spec.H || 180;
  const shape = spec.shape || { kind: 'ellipse', cx: 120, cy: 85, rx: 92, ry: 62 };
  const borderW = spec.borderW ?? 4;
  const borderColor = spec.borderColor || '#101010';
  const bg = spec.bg || '#ffffff';
  const canvas = makeCanvas(W, H);
  const g = canvas.getContext('2d');
  g.fillStyle = bg; g.fillRect(0, 0, W, H);
  let inner;
  let outer = null;
  if (shape.kind === 'ellipse' || shape.kind === 'circle') {
    const rx = shape.rx ?? shape.r; const ry = shape.ry ?? shape.r;
    inner = ellipsePts(shape.cx, shape.cy, rx, ry);
    outer = ellipsePts(shape.cx, shape.cy, rx + borderW, ry + borderW);
  } else if (shape.kind === 'rect') {
    inner = [[shape.cx - shape.w / 2, shape.cy - shape.h / 2], [shape.cx + shape.w / 2, shape.cy - shape.h / 2], [shape.cx + shape.w / 2, shape.cy + shape.h / 2], [shape.cx - shape.w / 2, shape.cy + shape.h / 2]];
    outer = [[shape.cx - shape.w / 2 - borderW, shape.cy - shape.h / 2 - borderW], [shape.cx + shape.w / 2 + borderW, shape.cy - shape.h / 2 - borderW], [shape.cx + shape.w / 2 + borderW, shape.cy + shape.h / 2 + borderW], [shape.cx - shape.w / 2 - borderW, shape.cy + shape.h / 2 + borderW]];
  } else {
    inner = shape.pts.map((p) => [p[0], p[1]]);
  }
  if (outer) {
    g.beginPath();
    outer.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    g.closePath();
    g.fillStyle = borderColor; g.fill();
  }
  g.beginPath();
  inner.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
  g.closePath();
  g.fillStyle = spec.innerFill || '#ffffff'; g.fill();
  g.fillStyle = spec.textColor || '#141414';
  for (const [x, y, w, h] of (spec.text || [])) g.fillRect(x, y, w, h);
  return { canvas, inner, outer, W, H };
}

export function makeRegion(over = {}) {
  const shape = over.shape || null;
  const reg = Object.assign({
    id: 'r-test', box: null, shape, shapeFrac: null, shapeStyle: 'auto', place: 'auto',
    original: 'ORIGINAL', translation: 'ข้อความทดสอบ', kind: 'speech', fill: '#ffffff', color: '#000000',
    color2: null, gradientAngle: 90, bold: true, italic: false, align: 'center', font: 'sans', fontPick: '',
    fontSize: null, outlineColor: null, glowColor: null, glow: false, parts: null, angle: 0, size: 1,
    offset: [500, 500], artBg: false, moved: false, visible: true, rot: 0, skewX: 0, skewY: 0, image: null, _img: null, opacity: null,
  }, over);
  if (!reg.box && Array.isArray(reg.shape) && reg.shape.length) {
    const xs = reg.shape.map((p) => p[0]); const ys = reg.shape.map((p) => p[1]);
    reg.box = { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
  }
  return reg;
}

export function copyCanvas(src) {
  const c = makeCanvas(src.width, src.height);
  c.getContext('2d').drawImage(src, 0, 0);
  return c;
}

export function diffPixels(beforeCanvas, afterCanvas) {
  const W = beforeCanvas.width; const H = beforeCanvas.height;
  const a = beforeCanvas.getContext('2d').getImageData(0, 0, W, H).data;
  const b = afterCanvas.getContext('2d').getImageData(0, 0, W, H).data;
  const changed = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4;
    if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2] || a[i + 3] !== b[i + 3]) changed.push([x, y]);
  }
  return changed;
}

export function hashCanvas(canvas) {
  const d = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
  let h = 2166136261;
  for (let i = 0; i < d.length; i++) { h ^= d[i]; h = Math.imul(h, 16777619) >>> 0; }
  return h.toString(16);
}
