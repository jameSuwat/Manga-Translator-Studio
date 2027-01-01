// Minimal software Canvas2D for Node tests (phase 5.0.14, F-08).
// It implements only the calls used by the cleaning functions under test so
// the real public/app.js code can run without a browser or extra dependency.
// Pixel operations are an approximation of Canvas2D: polygon fill/clip with
// even-odd rule at pixel centres, nearest-neighbour drawImage, straight-alpha
// blending. Browser runtime evidence stays in .freebuff/phase5/harness/.
const clamp255 = (v) => (v < 0 ? 0 : v > 255 ? 255 : v);

function parseColor(style) {
  if (typeof style !== 'string') return [0, 0, 0, 1];
  const s = style.trim().toLowerCase();
  if (s === 'transparent') return [0, 0, 0, 0];
  if (s[0] === '#') {
    let h = s.slice(1);
    if (h.length === 3) h = h.split('').map((c) => c + c).join('');
    if (h.length === 6) return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), 1];
    if (h.length === 8) return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), parseInt(h.slice(6, 8), 16) / 255];
    return [0, 0, 0, 1];
  }
  const m = s.match(/^rgba?\(([^)]+)\)$/);
  if (m) {
    const p = m[1].split(',').map((v) => parseFloat(v));
    return [p[0] || 0, p[1] || 0, p[2] || 0, p.length > 3 ? p[3] : 1];
  }
  return [0, 0, 0, 1];
}

function pointInPoly(px, py, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (((yi > py) !== (yj > py)) && (px < ((xj - xi) * (py - yi)) / (yj - yi) + xi)) inside = !inside;
  }
  return inside;
}

export function makeCanvas(width = 300, height = 150) {
  const canvas = { width, height, _ctx: null };
  canvas.getContext = () => {
    if (!canvas._ctx) canvas._ctx = new FakeCtx(canvas);
    return canvas._ctx;
  };
  canvas.toDataURL = () => 'data:image/png;base64,';
  return canvas;
}

class FakeCtx {
  constructor(canvas) {
    this.canvas = canvas;
    this.data = new Uint8ClampedArray(canvas.width * canvas.height * 4);
    this.fillStyle = '#000000';
    this.strokeStyle = '#000000';
    this.globalAlpha = 1;
    this.lineWidth = 1;
    this.font = '10px sans-serif';
    this.textAlign = 'left';
    this.textBaseline = 'alphabetic';
    this._matrix = [1, 0, 0, 1, 0, 0];
    this._stack = [];
    this._path = [];
    this._clips = [];
    this.writes = 0;
    this._ensureSize();
  }

  _ensureSize() {
    const need = this.canvas.width * this.canvas.height * 4;
    if (this.data.length !== need) {
      const next = new Uint8ClampedArray(need);
      next.set(this.data.subarray(0, Math.min(this.data.length, need)));
      this.data = next;
    }
  }

  save() {
    this._stack.push({
      fillStyle: this.fillStyle, globalAlpha: this.globalAlpha, _matrix: this._matrix.slice(),
      clips: this._clips.map((p) => p.map((q) => [q[0], q[1]])), lineWidth: this.lineWidth,
    });
  }
  restore() {
    const s = this._stack.pop();
    if (!s) return;
    this.fillStyle = s.fillStyle; this.globalAlpha = s.globalAlpha; this._matrix = s._matrix;
    this._clips = s.clips; this.lineWidth = s.lineWidth;
  }
  translate(x, y) {
    const [a, b, c, d, e, f] = this._matrix;
    this._matrix = [a, b, c, d, e + a * x + c * y, f + b * x + d * y];
  }
  rotate(rad) {
    const cos = Math.cos(rad), sin = Math.sin(rad);
    const [a, b, c, d, e, f] = this._matrix;
    this._matrix = [a * cos + c * sin, b * cos + d * sin, -a * sin + c * cos, -b * sin + d * cos, e, f];
  }
  // Phase 5.0.18: additive Canvas2D methods used by the text render path.
  transform(a, b, c, d, e, f) {
    const [A, B, C, D, E, F] = this._matrix;
    this._matrix = [
      A * a + C * b, B * a + D * b,
      A * c + C * d, B * c + D * d,
      A * e + C * f + E, B * e + D * f + F,
    ];
  }
  arcTo(x1, y1, x2, y2) { this.lineTo(x2, y2); }
  _apply(x, y) {
    const [a, b, c, d, e, f] = this._matrix;
    return [a * x + c * y + e, b * x + d * y + f];
  }
  _inv(x, y) {
    const [a, b, c, d, e, f] = this._matrix;
    const det = a * d - b * c || 1e-12;
    const px = x - e, py = y - f;
    return [(d * px - c * py) / det, (-b * px + a * py) / det];
  }
  beginPath() { this._path = []; }
  moveTo(x, y) { this._path.push([x, y]); }
  lineTo(x, y) { this._path.push([x, y]); }
  closePath() {}
  rect(x, y, w, h) { this._path = [[x, y], [x + w, y], [x + w, y + h], [x, y + h]]; }
  clip() {
    if (this._path.length < 3) return;
    this._clips.push(this._path.map(([x, y]) => this._apply(x, y)));
  }
  _insideClips(dx, dy) {
    for (const clip of this._clips) if (!pointInPoly(dx, dy, clip)) return false;
    return true;
  }
  _blend(px, py, r, g, b, a) {
    const W = this.canvas.width, H = this.canvas.height;
    if (px < 0 || py < 0 || px >= W || py >= H) return;
    const j = (py * W + px) * 4;
    const d = this.data;
    const sa = Math.max(0, Math.min(1, a));
    if (sa <= 0) return;
    const da = d[j + 3] / 255;
    const oa = sa + da * (1 - sa);
    if (oa <= 0) { d[j] = d[j + 1] = d[j + 2] = d[j + 3] = 0; return; }
    d[j] = clamp255(Math.round((r * sa + d[j] * da * (1 - sa)) / oa));
    d[j + 1] = clamp255(Math.round((g * sa + d[j + 1] * da * (1 - sa)) / oa));
    d[j + 2] = clamp255(Math.round((b * sa + d[j + 2] * da * (1 - sa)) / oa));
    d[j + 3] = clamp255(Math.round(oa * 255));
  }
  _fillPathPolygon(devicePoly, color, alpha) {
    const W = this.canvas.width, H = this.canvas.height;
    let x0 = W, y0 = H, x1 = -1, y1 = -1;
    for (const [x, y] of devicePoly) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    x0 = Math.max(0, Math.floor(x0)); y0 = Math.max(0, Math.floor(y0));
    x1 = Math.min(W - 1, Math.ceil(x1)); y1 = Math.min(H - 1, Math.ceil(y1));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const cx = x + 0.5, cy = y + 0.5;
        if (!pointInPoly(cx, cy, devicePoly)) continue;
        if (!this._insideClips(cx, cy)) continue;
        this._blend(x, y, color[0], color[1], color[2], color[3] * alpha);
      }
    }
    this.writes++;
  }
  fill() {
    if (!this._path.length) return;
    const color = parseColor(this.fillStyle);
    const poly = this._path.map(([x, y]) => this._apply(x, y));
    if (this.globalCompositeOperation === 'destination-in') {
      // Keep only pixels inside the path (used to clip a mask to a box).
      const W = this.canvas.width, H = this.canvas.height;
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          if (pointInPoly(x + 0.5, y + 0.5, poly) && this._insideClips(x + 0.5, y + 0.5)) continue;
          const j = (y * W + x) * 4;
          this.data[j] = this.data[j + 1] = this.data[j + 2] = this.data[j + 3] = 0;
        }
      }
      return;
    }
    this._fillPathPolygon(poly, color, this.globalAlpha);
  }
  fillRect(x, y, w, h) {
    const saved = this._path;
    this._path = [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
    this.fill();
    this._path = saved;
  }
  clearRect(x, y, w, h) {
    const W = this.canvas.width, H = this.canvas.height;
    for (let yy = Math.max(0, Math.floor(y)); yy < Math.min(H, Math.ceil(y + h)); yy++) {
      for (let xx = Math.max(0, Math.floor(x)); xx < Math.min(W, Math.ceil(x + w)); xx++) {
        const j = (yy * W + xx) * 4;
        this.data[j] = this.data[j + 1] = this.data[j + 2] = this.data[j + 3] = 0;
      }
    }
  }
  getImageData(x, y, w, h) {
    const W = this.canvas.width;
    const out = new Uint8ClampedArray(w * h * 4);
    for (let yy = 0; yy < h; yy++) {
      for (let xx = 0; xx < w; xx++) {
        const sx = x + xx, sy = y + yy;
        if (sx < 0 || sy < 0 || sx >= W || sy >= this.canvas.height) continue;
        const s = (sy * W + sx) * 4;
        const d = (yy * w + xx) * 4;
        out[d] = this.data[s]; out[d + 1] = this.data[s + 1]; out[d + 2] = this.data[s + 2]; out[d + 3] = this.data[s + 3];
      }
    }
    return { data: out, width: w, height: h };
  }
  putImageData(img, dx, dy) {
    const W = this.canvas.width, H = this.canvas.height;
    const w = img.width, h = img.height;
    for (let yy = 0; yy < h; yy++) {
      for (let xx = 0; xx < w; xx++) {
        const tx = dx + xx, ty = dy + yy;
        if (tx < 0 || ty < 0 || tx >= W || ty >= H) continue;
        const s = (yy * w + xx) * 4;
        const d = (ty * W + tx) * 4;
        this.data[d] = img.data[s]; this.data[d + 1] = img.data[s + 1];
        this.data[d + 2] = img.data[s + 2]; this.data[d + 3] = img.data[s + 3];
      }
    }
    this.writes++;
  }
  // drawImage(canvas, dx, dy) | (canvas, dx, dy, dw, dh) | (canvas, sx, sy, sw, sh, dx, dy, dw, dh)
  drawImage(src, ...args) {
    if (!src || !src.width || !src.height) return;
    const sctx = src.getContext ? src.getContext('2d') : null;
    if (!sctx || !sctx.data) return;
    const sw0 = src.width, sh0 = src.height;
    let sx = 0, sy = 0, sw = sw0, sh = sh0, dx = 0, dy = 0, dw = sw0, dh = sh0;
    if (args.length === 2) { [dx, dy] = args; }
    else if (args.length === 4) { [dx, dy, dw, dh] = args; }
    else if (args.length === 8) { [sx, sy, sw, sh, dx, dy, dw, dh] = args; }
    const W = this.canvas.width, H = this.canvas.height;
    const inv = (px, py) => {
      const [ux, uy] = this._inv(px, py);
      return [ux, uy];
    };
    const corners = [[dx, dy], [dx + dw, dy], [dx + dw, dy + dh], [dx, dy + dh]].map(([x, y]) => this._apply(x, y));
    let x0 = W, y0 = H, x1 = -1, y1 = -1;
    for (const [x, y] of corners) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    x0 = Math.max(0, Math.floor(x0)); y0 = Math.max(0, Math.floor(y0));
    x1 = Math.min(W - 1, Math.ceil(x1)); y1 = Math.min(H - 1, Math.ceil(y1));
    const color = parseColor(this.fillStyle);
    for (let py = y0; py <= y1; py++) {
      for (let px = x0; px <= x1; px++) {
        const cx = px + 0.5, cy = py + 0.5;
        if (!this._insideClips(cx, cy)) continue;
        const [ux, uy] = inv(cx, cy);
        if (ux < dx || uy < dy || ux >= dx + dw || uy >= dy + dh) continue;
        const fx = (ux - dx) / dw, fy = (uy - dy) / dh;
        const ssx = Math.min(sw0 - 1, Math.max(0, Math.floor(sx + fx * sw)));
        const ssy = Math.min(sh0 - 1, Math.max(0, Math.floor(sy + fy * sh)));
        const s = (ssy * sw0 + ssx) * 4;
        const a = (sctx.data[s + 3] / 255) * this.globalAlpha;
        if (sctx.data[s + 3] === 255) {
          this._blend(px, py, sctx.data[s], sctx.data[s + 1], sctx.data[s + 2], a);
        } else {
          this._blend(px, py, sctx.data[s], sctx.data[s + 1], sctx.data[s + 2], a);
        }
      }
    }
    this.writes++;
  }
  createImageData(w, h) { return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }; }
  measureText(text) { return { width: String(text || '').length * 6 }; }
  fillText() {}
  strokeText() {}
  setLineDash() {}
  setTransform(a, b, c, d, e, f) { this._matrix = [a, b, c, d, e, f]; }
  createLinearGradient() { return { addColorStop() {} }; }
}
