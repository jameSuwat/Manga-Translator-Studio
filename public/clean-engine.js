/* =========================================================
   Browser Cleaning Engine — pure pixel algorithms
   Runs in the browser (Canvas + ImageData) and in Node for tests.
   No DOM, no network, no AI call.
   ========================================================= */

const clamp255 = (v) => (v < 0 ? 0 : v > 255 ? 255 : v);

// Bounding box + count of the masked pixels. Lets every algorithm work only
// on the area that actually changes instead of the whole tile.
export function maskBounds(mask, w, h) {
  let x0 = w;
  let y0 = h;
  let x1 = -1;
  let y1 = -1;
  let count = 0;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      if (!mask[row + x]) continue;
      count++;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (!count) return { x0: 0, y0: 0, x1: -1, y1: -1, count: 0 };
  return { x0, y0, x1, y1, count };
}

// Grow the mask by `iterations` pixels in every direction (3x3 square).
// Uses two buffers and swaps them, so no slice() copy per pass.
export function dilateMask(mask, w, h, iterations = 0) {
  let cur = mask;
  for (let k = 0; k < iterations; k++) {
    const next = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) {
        if (!cur[row + x]) continue;
        const ya = y > 0 ? y - 1 : 0;
        const yb = y < h - 1 ? y + 1 : h - 1;
        const xa = x > 0 ? x - 1 : 0;
        const xb = x < w - 1 ? x + 1 : w - 1;
        for (let yy = ya; yy <= yb; yy++) {
          const r = yy * w;
          for (let xx = xa; xx <= xb; xx++) next[r + xx] = 1;
        }
      }
    }
    cur = next;
  }
  return cur;
}

// Inward "peel" fill: masked pixels are filled layer by layer from the known
// pixels around them, then smoothed inside. Kept compatible with the original
// peelFill(R, G, B, mask, w, h, rounds) but now walks only the frontier of the
// masked area (BFS layers over the mask bounding box) instead of rescanning
// width*height on every pass, so big regions stay fast.
export function peelFill(R, G, B, mask, w, h, rounds = 4) {
  const n = w * h;
  const bb = maskBounds(mask, w, h);
  if (!bb.count) return;
  const { x0, y0, x1, y1 } = bb;

  const known = new Uint8Array(n);
  known.fill(1);
  for (let y = y0; y <= y1; y++) {
    const row = y * w;
    for (let x = x0; x <= x1; x++) if (mask[row + x]) known[row + x] = 0;
  }
  const queued = new Uint8Array(n);
  let remaining = bb.count;

  // Layer 0: masked pixels that touch a known pixel (8-neighbourhood).
  let cur = [];
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const i = y * w + x;
      if (!mask[i]) continue;
      let touch = false;
      for (let dy = -1; dy <= 1 && !touch; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        const row = yy * w;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= w) continue;
          if (known[row + xx]) { touch = true; break; }
        }
      }
      if (touch) { queued[i] = 1; cur.push(i); }
    }
  }

  // Fill one layer at a time. All pixels of a layer read the known pixels of
  // the previous layers only (same Jacobi-style result as the old version),
  // and the next layer is collected from the neighbours of this layer.
  while (cur.length && remaining > 0) {
    const cnt = cur.length;
    const vr = new Float32Array(cnt);
    const vg = new Float32Array(cnt);
    const vb = new Float32Array(cnt);
    for (let k = 0; k < cnt; k++) {
      const i = cur[k];
      const x = i % w;
      const y = (i - x) / w;
      let sr = 0;
      let sg = 0;
      let sb = 0;
      let wt = 0;
      // 4-neighbours weight 2, diagonals weight 1 (same as the old version).
      if (x > 0 && known[i - 1]) { sr += R[i - 1] * 2; sg += G[i - 1] * 2; sb += B[i - 1] * 2; wt += 2; }
      if (x < w - 1 && known[i + 1]) { sr += R[i + 1] * 2; sg += G[i + 1] * 2; sb += B[i + 1] * 2; wt += 2; }
      if (y > 0 && known[i - w]) { sr += R[i - w] * 2; sg += G[i - w] * 2; sb += B[i - w] * 2; wt += 2; }
      if (y < h - 1 && known[i + w]) { sr += R[i + w] * 2; sg += G[i + w] * 2; sb += B[i + w] * 2; wt += 2; }
      if (x > 0 && y > 0 && known[i - w - 1]) { sr += R[i - w - 1]; sg += G[i - w - 1]; sb += B[i - w - 1]; wt += 1; }
      if (x < w - 1 && y > 0 && known[i - w + 1]) { sr += R[i - w + 1]; sg += G[i - w + 1]; sb += B[i - w + 1]; wt += 1; }
      if (x > 0 && y < h - 1 && known[i + w - 1]) { sr += R[i + w - 1]; sg += G[i + w - 1]; sb += B[i + w - 1]; wt += 1; }
      if (x < w - 1 && y < h - 1 && known[i + w + 1]) { sr += R[i + w + 1]; sg += G[i + w + 1]; sb += B[i + w + 1]; wt += 1; }
      if (wt) {
        vr[k] = sr / wt;
        vg[k] = sg / wt;
        vb[k] = sb / wt;
      } else {
        vr[k] = R[i];
        vg[k] = G[i];
        vb[k] = B[i];
      }
    }
    const next = [];
    for (let k = 0; k < cnt; k++) {
      const i = cur[k];
      R[i] = vr[k];
      G[i] = vg[k];
      B[i] = vb[k];
      known[i] = 1;
      remaining--;
      const x = i % w;
      const y = (i - x) / w;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        const row = yy * w;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= w) continue;
          const j = row + xx;
          if (mask[j] && !queued[j]) { queued[j] = 1; next.push(j); }
        }
      }
    }
    cur = next;
  }

  // Smooth the filled pixels so the layers blend into each other. Only the
  // mask bounding box is touched.
  if (rounds > 0) {
    const tmpR = new Float32Array(n);
    const tmpG = new Float32Array(n);
    const tmpB = new Float32Array(n);
    const ys = Math.max(1, y0);
    const ye = Math.min(h - 2, y1);
    const xs = Math.max(1, x0);
    const xe = Math.min(w - 2, x1);
    for (let p = 0; p < rounds; p++) {
      tmpR.set(R);
      tmpG.set(G);
      tmpB.set(B);
      for (let y = ys; y <= ye; y++) {
        const row = y * w;
        for (let x = xs; x <= xe; x++) {
          const i = row + x;
          if (!mask[i]) continue;
          R[i] = (tmpR[i] * 4 + tmpR[i - 1] + tmpR[i + 1] + tmpR[i - w] + tmpR[i + w]) / 8;
          G[i] = (tmpG[i] * 4 + tmpG[i - 1] + tmpG[i + 1] + tmpG[i - w] + tmpG[i + w]) / 8;
          B[i] = (tmpB[i] * 4 + tmpB[i - 1] + tmpB[i + 1] + tmpB[i - w] + tmpB[i + w]) / 8;
        }
      }
    }
  }
}

// Gaussian elimination for a 3x3 system (used for the gradient plane fit).
export function solve3(A, b) {
  const M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < 3; col++) {
    let piv = col;
    for (let r = col + 1; r < 3; r++) if (Math.abs(M[r][col]) > Math.abs(M[piv][col])) piv = r;
    if (Math.abs(M[piv][col]) < 1e-9) return null;
    if (piv !== col) { const t = M[piv]; M[piv] = M[col]; M[col] = t; }
    for (let r = col + 1; r < 3; r++) {
      const f = M[r][col] / M[col][col];
      for (let c = col; c < 4; c++) M[r][c] -= f * M[col][c];
    }
  }
  const x = [0, 0, 0];
  for (let r = 2; r >= 0; r--) {
    let s = M[r][3];
    for (let c = r + 1; c < 3; c++) s -= M[r][c] * x[c];
    x[r] = s / M[r][r];
  }
  return x;
}

// Known pixels within 2 px of the mask: the colours that surround the area.
// Kept for compatibility; analyzeRing() now computes the same statistics
// without building this sample list.
export function ringSamples(R, G, B, mask, w, h) {
  const samples = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (mask[i]) continue;
      if (!isRingPixel(mask, w, h, x, y)) continue;
      samples.push([x, y, R[i], G[i], B[i]]);
    }
  }
  return samples;
}

// A non-masked pixel with a masked pixel 2 px away in one of the 8 directions
// (same ring rule as the original analyzeRing).
function isRingPixel(mask, w, h, x, y) {
  for (let dy = -2; dy <= 2; dy += 2) {
    const yy = y + dy;
    if (yy < 0 || yy >= h) continue;
    const row = yy * w;
    for (let dx = -2; dx <= 2; dx += 2) {
      const xx = x + dx;
      if (xx < 0 || xx >= w) continue;
      if (mask[row + xx]) return true;
    }
  }
  return false;
}

// Measure the ring around the mask: mean colour, spread (std) and how well a
// linear colour plane fits (for gradient backgrounds). Streaming version:
// no per-pixel arrays are allocated. The sampled points match the original
// stride rule (at most ~4000 samples).
export function analyzeRing(R, G, B, mask, w, h) {
  const bb = maskBounds(mask, w, h);
  if (!bb.count) return null;
  const x0 = Math.max(0, bb.x0 - 2);
  const x1 = Math.min(w - 1, bb.x1 + 2);
  const y0 = Math.max(0, bb.y0 - 2);
  const y1 = Math.min(h - 1, bb.y1 + 2);

  let total = 0;
  for (let y = y0; y <= y1; y++) {
    const row = y * w;
    for (let x = x0; x <= x1; x++) {
      if (mask[row + x]) continue;
      if (isRingPixel(mask, w, h, x, y)) total++;
    }
  }
  if (!total) return null;
  const stride = Math.max(1, Math.floor(total / 4000));

  let seen = 0;
  let cnt = 0;
  let sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
  let sr = 0, sg = 0, sb = 0;
  let srr = 0, sgg = 0, sbb = 0;
  let srx = 0, sry = 0, sgx = 0, sgy = 0, sbx = 0, sby = 0;
  for (let y = y0; y <= y1; y++) {
    const row = y * w;
    for (let x = x0; x <= x1; x++) {
      const i = row + x;
      if (mask[i]) continue;
      if (!isRingPixel(mask, w, h, x, y)) continue;
      if (seen++ % stride) continue;
      const r = R[i];
      const g = G[i];
      const b = B[i];
      cnt++;
      sx += x; sy += y;
      sxx += x * x; syy += y * y; sxy += x * y;
      sr += r; sg += g; sb += b;
      srr += r * r; sgg += g * g; sbb += b * b;
      srx += r * x; sry += r * y;
      sgx += g * x; sgy += g * y;
      sbx += b * x; sby += b * y;
    }
  }
  if (!cnt) return null;
  const mx = sx / cnt;
  const my = sy / cnt;
  const mr = sr / cnt;
  const mg = sg / cnt;
  const mb = sb / cnt;
  const varAvg = (srr + sgg + sbb) / (3 * cnt) - (mr * mr + mg * mg + mb * mb) / 3;
  const std = Math.sqrt(Math.max(0, varAvg));

  // Normal equations in raw coordinates: colour = c0 + c1*x + c2*y.
  const A = [[cnt, sx, sy], [sx, sxx, sxy], [sy, sxy, syy]];
  const plane = [null, null, null];
  const sols = [
    solve3(A, [sr, srx, sry]),
    solve3(A, [sg, sgx, sgy]),
    solve3(A, [sb, sbx, sby]),
  ];
  if (sols[0] && sols[1] && sols[2]) {
    // Convert to the centred form plane[c] = [v, dx, dy] around (mx, my):
    // v + dx*(x-mx) + dy*(y-my).
    for (let c = 0; c < 3; c++) {
      const [c0, c1, c2] = sols[c];
      plane[c] = [c0 + c1 * mx + c2 * my, c1, c2];
    }
  }

  let resid = Infinity;
  if (plane[0]) {
    let er = 0;
    seen = 0;
    for (let y = y0; y <= y1; y++) {
      const row = y * w;
      for (let x = x0; x <= x1; x++) {
        const i = row + x;
        if (mask[i]) continue;
        if (!isRingPixel(mask, w, h, x, y)) continue;
        if (seen++ % stride) continue;
        const dx = x - mx;
        const dy = y - my;
        for (let c = 0; c < 3; c++) {
          const v = c === 0 ? R[i] : c === 1 ? G[i] : B[i];
          const p = plane[c][0] + plane[c][1] * dx + plane[c][2] * dy;
          const d = v - p;
          er += (d * d) / 3;
        }
      }
    }
    resid = Math.sqrt(er / cnt);
  }
  return { mean: [mr, mg, mb], std, plane, resid, mx, my };
}

// Directional interpolation for Edge Preservation: every masked pixel takes the
// colour that continues the nearest known pixels along its row and column, so
// straight linework and panel borders keep their shape instead of smearing.
// Only the mask bounding box is scanned.
export function directionalFill(R, G, B, mask, w, h) {
  const n = w * h;
  const filled = new Uint8Array(n);
  const bb = maskBounds(mask, w, h);
  if (!bb.count) return filled;
  const { x0, y0, x1, y1 } = bb;
  const acc = new Float32Array(n * 3);
  const accN = new Float32Array(n);
  const add = (i, r, g, b, weight) => {
    acc[i * 3] += r * weight;
    acc[i * 3 + 1] += g * weight;
    acc[i * 3 + 2] += b * weight;
    accN[i] += weight;
  };
  // Horizontal sweeps.
  const xs = Math.max(0, x0 - 1);
  const xe = Math.min(w - 1, x1 + 1);
  for (let y = y0; y <= y1; y++) {
    let x = xs;
    const row = y * w;
    while (x <= xe) {
      if (!mask[row + x]) { x++; continue; }
      const sx0 = x;
      let sx1 = x;
      while (sx1 <= xe && mask[row + sx1]) sx1++;
      const a = sx0 - 1;
      const b = sx1;
      const hasA = a >= 0;
      const hasB = b < w;
      if (hasA || hasB) {
        for (let k = sx0; k < sx1; k++) {
          const i = row + k;
          const t = (k - sx0 + 1) / (sx1 - sx0 + 1);
          if (hasA && hasB) {
            const ja = row + a;
            const jb = row + b;
            add(i, R[ja] + (R[jb] - R[ja]) * t, G[ja] + (G[jb] - G[ja]) * t, B[ja] + (B[jb] - B[ja]) * t, 2);
          } else if (hasA) { add(i, R[row + a], G[row + a], B[row + a], 2); }
          else { add(i, R[row + b], G[row + b], B[row + b], 2); }
        }
      }
      x = sx1;
    }
  }
  // Vertical sweeps.
  const ys = Math.max(0, y0 - 1);
  const ye = Math.min(h - 1, y1 + 1);
  for (let x = x0; x <= x1; x++) {
    let y = ys;
    while (y <= ye) {
      if (!mask[y * w + x]) { y++; continue; }
      const sy0 = y;
      let sy1 = y;
      while (sy1 <= ye && mask[sy1 * w + x]) sy1++;
      const a = sy0 - 1;
      const b = sy1;
      const hasA = a >= 0;
      const hasB = b < h;
      if (hasA || hasB) {
        for (let k = sy0; k < sy1; k++) {
          const i = k * w + x;
          const t = (k - sy0 + 1) / (sy1 - sy0 + 1);
          if (hasA && hasB) {
            const ja = a * w + x;
            const jb = b * w + x;
            add(i, R[ja] + (R[jb] - R[ja]) * t, G[ja] + (G[jb] - G[ja]) * t, B[ja] + (B[jb] - B[ja]) * t, 1);
          } else if (hasA) { add(i, R[a * w + x], G[a * w + x], B[a * w + x], 1); }
          else { add(i, R[b * w + x], G[b * w + x], B[b * w + x], 1); }
        }
      }
      y = sy1;
    }
  }
  for (let y = y0; y <= y1; y++) {
    const row = y * w;
    for (let x = x0; x <= x1; x++) {
      const i = row + x;
      if (!mask[i] || !accN[i]) continue;
      R[i] = acc[i * 3] / accN[i];
      G[i] = acc[i * 3 + 1] / accN[i];
      B[i] = acc[i * 3 + 2] / accN[i];
      filled[i] = 1;
    }
  }
  return filled;
}

// Fill every masked pixel in R/G/B using the chosen cleaning mode.
//   auto / adaptive : choose from the background around the mask
//   flat            : one solid colour (flat bubbles)
//   gradient        : fitted linear colour plane (gradient backgrounds)
//   texture         : inward peel diffusion (peelFill) for patterned artwork
//   edge            : directional interpolation, keeps lines and borders sharp
// Strength (0-100) adds smoothing rounds for texture and is also used by the
// callers to grow the mask around the erased text.
export function fillInpaint(R, G, B, mask, w, h, mode = 'auto', strength = 50, baseRounds = 4) {
  try {
    const m = ['auto', 'flat', 'gradient', 'texture', 'edge', 'adaptive'].includes(mode) ? mode : 'auto';
    const st = analyzeRing(R, G, B, mask, w, h);
    if (!st) return;
    let use = m;
    if (m === 'auto' || m === 'adaptive') {
      if (st.std < 9) use = 'flat';
      else if (st.plane[0] && st.resid < 9) use = 'gradient';
      else if (m === 'adaptive') use = st.std < 28 ? 'edge' : 'texture';
      else use = 'texture';
    }
    const n = w * h;
    const s = Math.min(100, Math.max(0, Number(strength) || 50));
    if (use === 'flat') {
      for (let i = 0; i < n; i++) {
        if (!mask[i]) continue;
        R[i] = st.mean[0]; G[i] = st.mean[1]; B[i] = st.mean[2];
      }
      return;
    }
    if (use === 'gradient' && st.plane[0]) {
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = y * w + x;
          if (!mask[i]) continue;
          const dx = x - st.mx;
          const dy = y - st.my;
          R[i] = clamp255(st.plane[0][0] + st.plane[0][1] * dx + st.plane[0][2] * dy);
          G[i] = clamp255(st.plane[1][0] + st.plane[1][1] * dx + st.plane[1][2] * dy);
          B[i] = clamp255(st.plane[2][0] + st.plane[2][1] * dx + st.plane[2][2] * dy);
        }
      }
      return;
    }
    if (use === 'edge') {
      const m2 = Uint8Array.from(mask);
      const filled = directionalFill(R, G, B, mask, w, h);
      for (let i = 0; i < n; i++) if (filled[i]) m2[i] = 0;
      peelFill(R, G, B, m2, w, h, 2);
      return;
    }
    // texture (and gradient fallback): inward peel diffusion. The strength
    // slider adds smoothing rounds for a softer blend.
    const rounds = Math.max(1, Math.round((Number(baseRounds) || 4) + s / 25));
    peelFill(R, G, B, mask, w, h, rounds);
  } catch {
    // Never let an inpaint error break the page: fall back to plain diffusion.
    try { peelFill(R, G, B, mask, w, h, 2); } catch {}
  }
}
