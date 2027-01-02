/* =========================================================
   Browser Cleaning Engine — pure pixel algorithms
   Runs in the browser (Canvas + ImageData) and in Node for tests.
   No DOM, no network, no AI call.
   ========================================================= */

// Input polygon is already validated and inset, in local pixel coordinates.
// A dominant colour alone is insufficient: require an enclosed connected field.
export function analyzeBoundary(data, w, h, poly) {
  const n = w * h;
  if (!n || n > 2000000 || data.length !== n * 4 || !poly || poly.length < 3)
    return { status: 'invalid', reason: 'invalid-boundary-window' };
  const geometry = new Uint8Array(n), bins = new Uint32Array(32768);
  const key = j => ((data[j] >> 3) << 10) | ((data[j+1] >> 3) << 5) | (data[j+2] >> 3);
  let area = 0, mode = 0;
  // Even-odd scan conversion at pixel centres (same half-open rule as pointInPolygon).
  for (let y = 0; y < h; y++) {
    const py = y+.5, crossings = [];
    for (let i=0,j=poly.length-1; i<poly.length; j=i++) {
      const [a,b] = poly[i], [c,d] = poly[j];
      if ((b>py)!==(d>py)) crossings.push(Math.ceil((c-a)*(py-b)/(d-b)+a-.5));
    }
    crossings.sort((a,b)=>a-b);
    for (let k=1;k<crossings.length;k+=2) {
      const left = Math.max(0,crossings[k-1]), right = Math.min(w,crossings[k]);
      if (right>left) geometry.fill(1,y*w+left,y*w+right);
    }
  }
  for (let i = 0; i < n; i++) {
    if (!geometry[i]) continue;
    area++;
    if (data[4*i+3] !== 255) continue;
    const k = key(4*i);
    if (++bins[k] > bins[mode]) mode = k;
  }
  const result = { status: 'uncertain', geometry, w, h, area };
  const stop = reason => ({ ...result, reason });
  if (!area || bins[mode] < area * .25) return stop('unsafe-sampling');
  const rgb = [mode >> 10, (mode >> 5) & 31, mode & 31].map(v => v * 8 + 4);
  const labels = new Int32Array(n), queue = new Int32Array(n);
  const barrier = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const j = i*4;
    if (data[j+3] !== 255 || Math.max(Math.abs(data[j]-rgb[0]),
        Math.abs(data[j+1]-rgb[1]), Math.abs(data[j+2]-rgb[2])) > 24) barrier[i] = 1;
  }
  function findField(blocked, enclosedOnly = false) {
    for (let i=0; i<n; i++) labels[i] = blocked[i] ? -1 : 0;
    let id = 0, best = 0, size = 0, field = 0, leak = false, runnerUp = 0;
    for (let i=0; i<n; i++) {
      if (!geometry[i] || labels[i]) continue;
      labels[i] = ++id;
      let end = 1, count = 0, open = false;
      queue[0] = i;
      const visit = q => {
        if (labels[q]) return;
        labels[q] = id;
        queue[end++] = q;
      };
      for (let k=0; k<end; k++) {
        const p = queue[k], x = p % w;
        count += geometry[p];
        if (x) visit(p-1); else open = true;
        if (x+1 < w) visit(p+1); else open = true;
        if (p >= w) visit(p-w); else open = true;
        if (p+w < n) visit(p+w); else open = true;
      }
      if (enclosedOnly && open) continue;
      if (count > size) {
        runnerUp = size;
        best = id;
        size = count;
        field = end;
        leak = open;
      } else runnerUp = Math.max(runnerUp,count);
    }
    return { best,size,field,leak,runnerUp };
  }

  let selected = findField(barrier);
  if (selected.size < area * .40) return stop('interior-not-found');
  let bridgeRadius = 0;
  if (selected.leak) {
    const previous = selected;
    const uncertain = { ...stop('boundary-uncertain'), field: previous.field,
      leakage: true, openField: previous.field > .95*n };
    // Closing only the analysis barrier can bridge hairline gaps. It cannot
    // provide evidence for an open page, a crop edge or a missing contour.
    bridgeRadius = 2;
    const expanded = dilateMask(barrier,w,h,bridgeRadius);
    const closed = barrier.slice();
    for (let y=bridgeRadius; y<h-bridgeRadius; y++) {
      for (let x=bridgeRadius; x<w-bridgeRadius; x++) {
        const p = y*w+x;
        if (!expanded[p] || barrier[p]) continue;
        let full = true;
        for (let dy=-bridgeRadius; full && dy<=bridgeRadius; dy++) {
          for (let dx=-bridgeRadius; dx<=bridgeRadius; dx++) {
            if (!expanded[p+dy*w+dx]) { full = false; break; }
          }
        }
        if (full) closed[p] = 1;
      }
    }
    selected = findField(closed, true);
    if (selected.leak || selected.size < area*.40 || selected.runnerUp >= selected.size*.35) {
      if (uncertain.openField) {
        // A thin open outline can occupy very few pixels on a white page.
        // Refuse the unbounded artwork path if a connected stroke spans the
        // selection in both axes. Compact letter runs remain eligible.
        let minX = w, maxX = 0, minY = h, maxY = 0;
        for (const [x,y] of poly) {
          minX = Math.min(minX,x); maxX = Math.max(maxX,x);
          minY = Math.min(minY,y); maxY = Math.max(maxY,y);
        }
        for (let i=0; i<n && uncertain.openField; i++) {
          if (!closed[i] || !geometry[i]) continue;
          let start=0, end=1, left=w, right=0, top=h, bottom=0;
          queue[0] = i;
          closed[i] = 0;
          const visit = q => {
            if (closed[q]) { closed[q] = 0; queue[end++] = q; }
          };
          while (start<end) {
            const p=queue[start++], x=p%w, y=Math.floor(p/w);
            left=Math.min(left,x); right=Math.max(right,x);
            top=Math.min(top,y); bottom=Math.max(bottom,y);
            if (x>0) visit(p-1);
            if (x+1<w) visit(p+1);
            if (p>=w) visit(p-w);
            if (p+w<n) visit(p+w);
          }
          if (right-left >= .60*(maxX-minX) && bottom-top >= .60*(maxY-minY)) {
            uncertain.openField = false;
            uncertain.outlineEvidence = true;
          }
        }
      }
      return { ...uncertain, repairField:selected.field, repairOverlap:selected.size, competingOverlap:selected.runnerUp };
    }
  }
  const {best,size} = selected;

  // Flood the complement from outside with diagonal connectivity. Lines
  // attached to the contour (including tail strokes) remain exterior.
  const outside = new Uint8Array(n);
  let end = 0;
  function visit(p) {
    if (outside[p] || labels[p] === best) return;
    outside[p] = 1;
    queue[end++] = p;
  }
  for (let i = 0; i < n; i++) {
    if (!(i % w) || i % w === w-1 || i < w || i >= n-w) visit(i);
  }
  for (let i = 0; i < end; i++) {
    const p = queue[i], x = p % w;
    for (let y = p-w; y <= p+w; y += w) {
      if (y < 0 || y >= n) continue;
      visit(y);
      if (x) visit(y-1);
      if (x < w-1) visit(y+1);
    }
  }
  if (bridgeRadius) {
    let contour = 0, inferred = 0;
    for (let i=w+1; i<n-w-1; i++) {
      if (!outside[i]) continue;
      const x = i % w;
      if ((x && labels[i-1] === best) || (x+1<w && labels[i+1] === best) ||
          labels[i-w] === best || labels[i+w] === best) {
        contour++;
        if (!barrier[i]) inferred++;
      }
    }
    if (!contour || inferred > contour*.20)
      return { ...stop('boundary-uncertain'), field:selected.field, leakage:true, inferred, contour };
  }
  const radius = Math.max(2, Math.min(8, Math.round(Math.sqrt(size) / 40))) + bridgeRadius;
  // Chessboard distance to exterior in two passes, capped at radius+1.
  const protectedMask = new Uint8Array(n);
  for (let i=0;i<n;i++) {
    if (!outside[i]) protectedMask[i] = 1 + Math.min(radius, protectedMask[i-1],
      protectedMask[i-w-1], protectedMask[i-w], protectedMask[i-w+1]);
  }
  for (let i=n-1;i>=0;i--) {
    if (!outside[i]) protectedMask[i] = Math.min(protectedMask[i], 1+Math.min(
      protectedMask[i+1], protectedMask[i+w-1], protectedMask[i+w], protectedMask[i+w+1]));
  }
  for (let i=0;i<n;i++) protectedMask[i] = +(protectedMask[i] <= radius);
  const safe = new Uint8Array(n), candidate = new Uint8Array(n);
  const color = [0,0,0];
  let samples = 0;
  for (let i = 0; i < n; i++) {
    candidate[i] = geometry[i] && labels[i] !== best ? 1 : 0;
    if (!geometry[i] || protectedMask[i]) continue;
    safe[i] = 1;
    if (labels[i] !== best || key(i*4) !== mode) continue;
    samples++;
    for (let c = 0; c < 3; c++) color[c] += data[i*4+c];
  }
  // An isolated colour outlier can be compression noise or fine artwork.
  // Keep it out of both the final mask and the sampling set.
  for (let i=0;i<n;i++) {
    if (!safe[i] || !candidate[i]) continue;
    const x = i % w;
    let hasSafeNeighbor = false;
    for (let dy=-1; dy<=1 && !hasSafeNeighbor; dy++) {
      for (let dx=-1; dx<=1; dx++) {
        if ((!dx && !dy) || x+dx<0 || x+dx>=w) continue;
        const j = i+dy*w+dx;
        if (candidate[j] && safe[j]) { hasSafeNeighbor = true; break; }
      }
    }
    if (!hasSafeNeighbor) {
      protectedMask[i] = 1;
      safe[i] = 0;
    }
  }
  if (samples < Math.max(16, area * .15)) return stop('insufficient-safe-interior');
  return { ...result, status: 'verified', radius, safe, candidate, protectedMask, outside,
    method: bridgeRadius ? 'bounded-gap' : 'enclosed-field',
    field: selected.field, color: color.map(v => Math.round(v / samples)), samples };
}

export function boundaryIndex(g, x, y) {
  x -= g.x || 0;
  y -= g.y || 0;
  return !Number.isInteger(x) || !Number.isInteger(y) ||
    x < 0 || y < 0 || x >= g.w || y >= g.h ? -1 : y*g.w+x;
}

// Build a bounded glyph mask for an opaque, verified flat field.
// Coordinate contract: data and every mask share the analysis ROI stride.
export function buildGlyphMask(data, boundary, textBox) {
  const {w,h,safe,outside,protectedMask,candidate,color} = boundary;
  if (!safe || !color || data.length !== w*h*4) return null;
  const size = w*h;
  const strong = new Uint8Array(size);
  const compatible = new Uint8Array(size);
  const eligible = new Uint8Array(size);
  const search = new Uint8Array(size);
  const reviewSearch = new Uint8Array(size);
  // The extra ring is read-only. It can flag a stroke clipped by geometry.
  const reviewPad = 8;
  const lumaDelta = new Float32Array(size);
  const count = mask => mask.reduce((sum, value) => sum + value,0);
  const neighbors = (i, visit) => {
    const x = i%w, y = Math.floor(i/w);
    for (let dy=-1;dy<=1;dy++) for (let dx=-1;dx<=1;dx++) {
      if ((dx||dy) && x+dx>=0 && x+dx<w && y+dy>=0 && y+dy<h) visit(i+dy*w+dx);
    }
  };
  for (let i=0;i<size;i++) {
    if (protectedMask[i] || outside[i] || data[4*i+3]!==255) continue;
    const x=i%w+.5, y=Math.floor(i/w)+.5, j=i*4;
    const inText = !textBox || (x>=textBox.x && x<textBox.x+textBox.w &&
      y>=textBox.y && y<textBox.y+textBox.h);
    if (inText) search[i]=1;
    const inReview = inText || (x>=textBox.x-reviewPad && x<textBox.x+textBox.w+reviewPad &&
      y>=textBox.y-reviewPad && y<textBox.y+textBox.h+reviewPad);
    if (inReview) reviewSearch[i]=1;
    if (!safe[i] && !inReview) continue;
    const red=color[0]-data[j], green=color[1]-data[j+1], blue=color[2]-data[j+2];
    const brightness = .2126*red + .7152*green + .0722*blue;
    const distance = Math.max(Math.abs(red),Math.abs(green),Math.abs(blue));
    lumaDelta[i]=brightness;
    if (Math.abs(brightness)>=8) compatible[i]=1;
    // A chroma-only excursion needs stronger evidence than the JPEG fringe.
    const coreContrast = Math.abs(brightness)>=16 || distance>=36;
    if (coreContrast && (candidate[i] || !safe[i])) strong[i]=1;
  }

  const queue = new Int32Array(size);
  const seen = new Uint8Array(size);
  const minBody = Math.max(2,Math.min(6,Math.round(Math.min(textBox?.w||w,textBox?.h||h)/65)));
  let components=0, corePixels=0;
  for (let i=0;i<size;i++) {
    if (!strong[i] || !safe[i] || seen[i]) continue;
    let end=1;
    queue[0]=i;
    seen[i]=1;
    for (let head=0;head<end;head++) {
      neighbors(queue[head],j=>{
        if (strong[j] && safe[j] && !seen[j]) {
          seen[j]=1;
          queue[end++]=j;
        }
      });
    }
    if (end>=minBody) {
      for (let k=0;k<end;k++) eligible[queue[k]]=1;
      components++;
      corePixels+=end;
    }
  }
  const bodyNearby = dilateMask(eligible,w,h,2);
  for (let i=0;i<size;i++) {
    if (!eligible[i] && strong[i] && safe[i] && search[i] && bodyNearby[i]) {
      eligible[i]=1;
      corePixels++;
    }
  }
  // A tiny punctuation mark that was excluded by the original isolated
  // candidate guard is still protected. It can be reviewed but not re-opened.
  const seed = eligible.slice();
  const weak = new Uint8Array(size);
  const grow = (from, to) => {
    for (let i=0;i<size;i++) {
      if (!from[i]) continue;
      neighbors(i,j=>{
        if (eligible[j] || !safe[j] || !search[j] || !compatible[j]) return;
        if (lumaDelta[i]*lumaDelta[j]<=0 || Math.abs(lumaDelta[j])>Math.abs(lumaDelta[i])+4) return;
        to[j]=1;
        weak[j]=1;
      });
    }
  };
  const fringe = new Uint8Array(size);
  grow(seed,fringe);
  const outerFringe = new Uint8Array(size);
  grow(fringe,outerFringe);
  const initial = seed.map((value,i)=>value|fringe[i]);
  const target = initial.map((value,i)=>value|outerFringe[i]);

  const originalResidual = new Uint8Array(size);
  for (let i=0;i<size;i++) {
    if (!reviewSearch[i] || safe[i] || !strong[i] || !compatible[i]) continue;
    neighbors(i,j=>{
      if (reviewSearch[j] && strong[j] && compatible[j] && lumaDelta[i]*lumaDelta[j]>0)
        originalResidual[i]=1;
    });
  }
  return {strong,weak,initial,target,originalResidual,components,corePixels,
    originalGlyphPixels:count(target)+count(originalResidual), initialPixels:count(initial)};
}

export function inspectGlyphResidual(data, glyph, color) {
  const residual = new Uint8Array(glyph.target.length);
  let inside=0, outsideGeometry=0, difference=0, count=0;
  for (let i=0;i<residual.length;i++) {
    if (!glyph.target[i] && !glyph.originalResidual[i]) continue;
    const j=i*4;
    const distance=Math.max(Math.abs(data[j]-color[0]),Math.abs(data[j+1]-color[1]),
      Math.abs(data[j+2]-color[2]));
    if (glyph.target[i]) { difference+=distance; count++; }
    if (distance<8) continue;
    residual[i]=1;
    if (glyph.target[i]) inside++;
    if (glyph.originalResidual[i]) outsideGeometry++;
  }
  return { residual, inside, outsideGeometry, meanDistance: count ? difference/count : 0 };
}

// The candidate buffer is separate from the initial result. Verification
// compares both against the same evidence before any second pass can commit.
export function validateGlyphReclean(initial, candidate, allowed, boundary, before, after) {
  if (initial.length!==candidate.length || initial.length!==allowed.length*4 ||
      before.inside<=after.inside || before.outsideGeometry!==after.outsideGeometry ||
      after.meanDistance>before.meanDistance) return false;
  for (let i=0;i<allowed.length;i++) {
    const j=i*4;
    if (initial[j]===candidate[j] && initial[j+1]===candidate[j+1] &&
        initial[j+2]===candidate[j+2] && initial[j+3]===candidate[j+3]) continue;
    if (!allowed[i] || !before.residual[i] || !boundary.safe[i] || boundary.protectedMask[i]) return false;
  }
  return true;
}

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
export function analyzeRing(R, G, B, mask, w, h, limitMask = null) {
  const bb = maskBounds(mask, w, h);
  if (!bb.count && !limitMask) return null;
  const x0 = bb.count ? Math.max(0, bb.x0 - 2) : 0;
  const x1 = bb.count ? Math.min(w - 1, bb.x1 + 2) : w - 1;
  const y0 = bb.count ? Math.max(0, bb.y0 - 2) : 0;
  const y1 = bb.count ? Math.min(h - 1, bb.y1 + 2) : h - 1;
  // Phase 5.0.14 (F-04): ring samples can be limited to an allowed region
  // (the Safe Interior mask). Pixels outside limitMask are never sampled.
  // An empty ink mask falls back to all allowed pixels in the window.
  const eligible = (x, y, i) => {
    if (mask[i]) return false;
    if (limitMask && !limitMask[i]) return false;
    return bb.count ? isRingPixel(mask, w, h, x, y) : true;
  };

  let total = 0;
  for (let y = y0; y <= y1; y++) {
    const row = y * w;
    for (let x = x0; x <= x1; x++) {
      if (eligible(x, y, row + x)) total++;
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
      if (!eligible(x, y, i)) continue;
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
        if (!eligible(x, y, i)) continue;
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
export function fillInpaint(R, G, B, mask, w, h, mode = 'auto', strength = 50, baseRounds = 4, srcR = null, srcG = null, srcB = null, limitMask = null) {
  try {
    const m = ['auto', 'flat', 'gradient', 'texture', 'edge', 'adaptive', 'patch', 'lineart', 'smart'].includes(mode) ? mode : 'auto';
    // Phase 5.0.14 (F-04): when limitMask is given, the background ring is
    // sampled only inside it (Safe Interior) and never from borders/outside.
    const st = analyzeRing(R, G, B, mask, w, h, limitMask);
    if (!st) return;
    let use = m;
    if (m === 'auto' || m === 'adaptive') {
      if (st.std < 9) use = 'flat';
      else if (st.plane[0] && st.resid < 9) use = 'gradient';
      else if (m === 'adaptive') use = st.std < 28 ? 'edge' : 'texture';
      else use = 'texture';
    }
    const n = w * h;
    const _strengthNum = Number(strength);
    const s = Math.min(100, Math.max(0, Number.isFinite(_strengthNum) ? _strengthNum : 50));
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
    if (use === 'patch') {
      texturePatchInpaint(R, G, B, mask, w, h, 5, 14);
      return;
    }
    if (use === 'lineart') {
      const m2 = Uint8Array.from(mask);
      const filled = directionalFill(R, G, B, mask, w, h);
      for (let i = 0; i < n; i++) if (filled[i]) m2[i] = 0;
      peelFill(R, G, B, m2, w, h, 2);
      // Phase 4.1: prefer source-aware line detection when the original
      // (pre-fill) image is available, so diagonal/curved lines that cross
      // the mask can be recovered from outside-mask evidence.
      if (srcR && srcG && srcB) {
        const lm = detectLinesFromSource2(mask, srcR, srcG, srcB, w, h);
        for (let i = 0; i < n; i++) {
          if (!mask[i] || !lm[i]) continue;
          // Restore the original line colour (these are confirmed linework
          // components crossing the mask). Clamp to keep edges soft.
          R[i] = srcR[i];
          G[i] = srcG[i];
          B[i] = srcB[i];
        }
      } else {
        preserveLineArt(R, G, B, mask, w, h);
      }
      return;
    }
    if (use === 'smart') {
      const bg = analyzeBackground(R, G, B, mask, w, h);
      // If the classifier is not confident, fall back to the Phase 3 auto
      // behaviour instead of committing to a possibly wrong mode.
      let pick = bg.confidence >= 0.65 ? bg.type : 'auto';
      if (pick === 'flat') pick = 'flat';
      else if (pick === 'gradient') pick = 'gradient';
      else if (pick === 'lineart') pick = 'lineart';
      else if (pick === 'texture' || pick === 'complex') pick = (bg.hasTexture ? 'patch' : 'texture');
      else pick = 'edge';
      if (pick !== 'smart') {
        fillInpaint(R, G, B, mask, w, h, pick, strength, baseRounds, null, null, null, limitMask);
        return;
      }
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

/* =========================================================
   Phase 4 — advanced helpers (additive).
   ========================================================= */

export function colorDist(a, b) {
  const dr = a[0] - b[0];
  const dg = a[1] - b[1];
  const db = a[2] - b[2];
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

export function detectLines(R, G, B, w, h, darkThreshold = 90, minRun = 3) {
  const n = w * h;
  const lum = new Float32Array(n);
  for (let i = 0; i < n; i++) lum[i] = (R[i] + G[i] + B[i]) / 3;
  const isDark = (i) => lum[i] < darkThreshold;
  const out = new Uint8Array(n);
  const dirs = [[1, 0], [0, 1], [1, 1], [1, -1], [2, 1], [1, 2], [2, -1], [1, -2]];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!isDark(i)) continue;
      for (const [dx, dy] of dirs) {
        let run = 1;
        for (let s = 1; s <= minRun + 2; s++) {
          const xx = x + dx * s, yy = y + dy * s;
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) break;
          if (!isDark(yy * w + xx)) break;
          run++;
        }
        for (let s = 1; s <= minRun + 2; s++) {
          const xx = x - dx * s, yy = y - dy * s;
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) break;
          if (!isDark(yy * w + xx)) break;
          run++;
        }
        if (run >= minRun * 2 + 1) {
          const px = -dy, py = dx;
          let spread = 1;
          for (let s = 1; s <= 2; s++) {
            const xx = x + px * s, yy = y + py * s;
            if (xx < 0 || yy < 0 || xx >= w || yy >= h) break;
            if (isDark(yy * w + xx)) spread++;
            else break;
          }
          for (let s = 1; s <= 2; s++) {
            const xx = x - px * s, yy = y - py * s;
            if (xx < 0 || yy < 0 || xx >= w || yy >= h) break;
            if (isDark(yy * w + xx)) spread++;
            else break;
          }
          if (spread <= 6) { out[i] = 1; break; }
        }
      }
    }
  }
  return out;
}

export function texturePatchInpaint(R, G, B, mask, w, h, patchSize = 5, searchRadius = 14) {
  const n = w * h;
  const known = new Uint8Array(n);
  for (let i = 0; i < n; i++) if (!mask[i]) known[i] = 1;
  const bb = maskBounds(mask, w, h);
  if (!bb.count) return;
  const half = (patchSize - 1) >> 1;
  const minKnown = Math.max(3, Math.floor(patchSize * patchSize * 0.25));
  const passes = 2;
  for (let pass = 0; pass < passes; pass++) {
    for (let y = bb.y0; y <= bb.y1; y++) {
      for (let x = bb.x0; x <= bb.x1; x++) {
        const i = y * w + x;
        if (!mask[i] || known[i]) continue;
        let bestCost = Infinity;
        let bestIdx = -1;
        const cx0 = Math.max(0, x - searchRadius);
        const cx1 = Math.min(w - 1, x + searchRadius);
        const cy0 = Math.max(0, y - searchRadius);
        const cy1 = Math.min(h - 1, y + searchRadius);
        for (let cy = cy0; cy <= cy1; cy++) {
          for (let cx = cx0; cx <= cx1; cx++) {
            const cidx = cy * w + cx;
            if (!known[cidx]) continue;
            let cost = 0;
            let cnt = 0;
            for (let dy = -half; dy <= half; dy++) {
              for (let dx = -half; dx <= half; dx++) {
                const tx = x + dx, ty = y + dy;
                if (tx < 0 || ty < 0 || tx >= w || ty >= h) continue;
                const cx2 = cx + dx, cy2 = cy + dy;
                if (cx2 < 0 || cy2 < 0 || cx2 >= w || cy2 >= h) continue;
                const tidx = ty * w + tx;
                const cidx2 = cy2 * w + cx2;
                if (!known[cidx2]) continue;
                if (tidx !== i && !known[tidx]) continue;
                const dr = R[tidx] - R[cidx2];
                const dg = G[tidx] - G[cidx2];
                const db = B[tidx] - B[cidx2];
                cost += dr * dr + dg * dg + db * db;
                cnt++;
              }
            }
            if (cnt < minKnown) continue;
            const avg = cost / cnt;
            if (avg < bestCost) { bestCost = avg; bestIdx = cidx; }
          }
        }
        if (bestIdx >= 0) {
          R[i] = R[bestIdx];
          G[i] = G[bestIdx];
          B[i] = B[bestIdx];
          known[i] = 1;
        } else {
          let bestD = Infinity, bi = -1;
          for (let yy = Math.max(0, y - 4); yy <= Math.min(h - 1, y + 4); yy++) {
            for (let xx = Math.max(0, x - 4); xx <= Math.min(w - 1, x + 4); xx++) {
              const j = yy * w + xx;
              if (!known[j]) continue;
              const d = (xx - x) * (xx - x) + (yy - y) * (yy - y);
              if (d < bestD) { bestD = d; bi = j; }
            }
          }
          if (bi >= 0) {
            R[i] = R[bi]; G[i] = G[bi]; B[i] = B[bi]; known[i] = 1;
          }
        }
      }
    }
  }
  const tmpR = new Float32Array(n), tmpG = new Float32Array(n), tmpB = new Float32Array(n);
  tmpR.set(R); tmpG.set(G); tmpB.set(B);
  for (let y = Math.max(1, bb.y0); y <= Math.min(h - 2, bb.y1); y++) {
    for (let x = Math.max(1, bb.x0); x <= Math.min(w - 2, bb.x1); x++) {
      const i = y * w + x;
      if (!mask[i]) continue;
      R[i] = (tmpR[i] * 4 + tmpR[i - 1] + tmpR[i + 1] + tmpR[i - w] + tmpR[i + w]) / 8;
      G[i] = (tmpG[i] * 4 + tmpG[i - 1] + tmpG[i + 1] + tmpG[i - w] + tmpG[i + w]) / 8;
      B[i] = (tmpB[i] * 4 + tmpB[i - 1] + tmpB[i + 1] + tmpB[i - w] + tmpB[i + w]) / 8;
    }
  }
}

export function preserveLineArt(R, G, B, mask, w, h) {
  const lines = detectLines(R, G, B, w, h, 100, 3);
  const bb = maskBounds(mask, w, h);
  if (!bb.count) return;
  for (let y = bb.y0; y <= bb.y1; y++) {
    for (let x = bb.x0; x <= bb.x1; x++) {
      const i = y * w + x;
      if (!mask[i] || !lines[i]) continue;
      let sr = 0, sg = 0, sb = 0, cnt = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue;
          const xx = x + dx, yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
          const j = yy * w + xx;
          if (mask[j]) continue;
          const l = (R[j] + G[j] + B[j]) / 3;
          if (l < 110) { sr += R[j]; sg += G[j]; sb += B[j]; cnt++; }
        }
      }
      if (cnt > 0) {
        R[i] = (R[i] + sr / cnt) / 2;
        G[i] = (G[i] + sg / cnt) / 2;
        B[i] = (B[i] + sb / cnt) / 2;
      }
    }
  }
}

export function analyzeBackground(R, G, B, mask, w, h) {
  const st = analyzeRing(R, G, B, mask, w, h);
  if (!st) return { type: 'flat', confidence: 0.5, hasTexture: false, hasLines: false, std: 0, lineDensity: 0 };
  const bb = maskBounds(mask, w, h);
  const x0 = Math.max(0, bb.x0 - 6), x1 = Math.min(w - 1, bb.x1 + 6);
  const y0 = Math.max(0, bb.y0 - 6), y1 = Math.min(h - 1, bb.y1 + 6);
  let hiVar = 0, totalW = 0;
  for (let y = y0 + 2; y <= y1 - 2; y += 3) {
    for (let x = x0 + 2; x <= x1 - 2; x += 3) {
      const i = y * w + x;
      if (mask[i]) continue;
      let s = 0, sq = 0, c = 0;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const j = (y + dy) * w + (x + dx);
          if (j < 0 || j >= w * h) continue;
          if (mask[j]) continue;
          const v = (R[j] + G[j] + B[j]) / 3;
          s += v; sq += v * v; c++;
        }
      }
      if (!c) continue;
      const mean = s / c;
      const varc = sq / c - mean * mean;
      totalW++;
      if (varc >= 100) hiVar++;
    }
  }
  const textureRatio = totalW ? hiVar / totalW : 0;
  const hasTexture = textureRatio > 0.25;
  const lines = detectLines(R, G, B, w, h, 90, 3);
  let lineCnt = 0, ringCnt = 0;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const i = y * w + x;
      if (mask[i]) continue;
      ringCnt++;
      if (lines[i]) lineCnt++;
    }
  }
  const lineDensity = ringCnt ? lineCnt / ringCnt : 0;
  // Light linework on dark backgrounds (inverted polarity).
  // Only evaluated when the ring is dark, to avoid false positives on
  // bright (white) backgrounds.
  const ringMeanLum = (st.mean[0] + st.mean[1] + st.mean[2]) / 3;
  let lightLineCnt = 0;
  if (ringMeanLum < 100) {
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const i = y * w + x;
      if (mask[i]) continue;
      const v = (R[i] + G[i] + B[i]) / 3;
      // a light line pixel: bright, with bright neighbours forming a run
      if (v < 165) continue;
      let run = 1;
      // horizontal run
      for (let s = 1; s < 6; s++) {
        const j = y * w + (x + s);
        if (x + s > x1) break;
        if (mask[j]) break;
        if ((R[j] + G[j] + B[j]) / 3 < 165) break;
        run++;
      }
      for (let s = 1; s < 6; s++) {
        const j = y * w + (x - s);
        if (x - s < x0) break;
        if (mask[j]) break;
        if ((R[j] + G[j] + B[j]) / 3 < 165) break;
        run++;
      }
      if (run >= 7) lightLineCnt++;
    }
  }
  }
  const lightLineDensity = ringCnt ? lightLineCnt / ringCnt : 0;
  const hasLines = lineDensity > 0.03 || lightLineDensity > 0.03;
  const totalLineDensity = Math.max(lineDensity, lightLineDensity);
  const meanLum = (st.mean[0] + st.mean[1] + st.mean[2]) / 3;
  let type = 'flat';
  let confidence = 0.5;
  if (st.std < 4) { type = 'flat'; confidence = 0.9; }
  else if (st.plane[0] && st.resid < 6) { type = 'gradient'; confidence = 0.85; }
  else if (hasLines && (meanLum > 120 || lightLineDensity > 0.03) && (meanLum > 150 || totalLineDensity > 0.2 || lightLineDensity > 0.03)) { type = 'lineart'; confidence = 0.7; }
  else if (st.std > 40) { type = 'complex'; confidence = 0.6; }
  else if (hasTexture || (st.std >= 9 && st.std < 25)) { type = 'texture'; confidence = 0.65; }
  else { type = 'edge'; confidence = 0.6; }
  return { type, confidence, hasTexture, hasLines, std: st.std, lineDensity: totalLineDensity, resid: st.resid, lightLineDensity };
}

// Phase 4.1: detect line pixels from the ORIGINAL (pre-fill) image.
// A masked pixel is treated as linework when it is dark in the source AND the
// dark region continues to dark pixels outside the mask on BOTH sides along
// some direction (so confined text strokes are excluded).
export function detectLinesFromSource(mask, srcR, srcG, srcB, w, h, darkThreshold = 100, maxStep = Math.max(w, h)) {
  const n = w * h;
  const lum = new Float32Array(n);
  for (let i = 0; i < n; i++) lum[i] = (srcR[i] + srcG[i] + srcB[i]) / 3;
  const isDark = (i) => lum[i] < darkThreshold;
  const out = new Uint8Array(n);
  const dirs = [[1,0],[-1,0],[0,1],[0,-1],[1,1],[-1,-1],[1,-1],[-1,1]];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!mask[i] || !isDark(i)) continue;
      for (const [dx, dy] of dirs) {
        // walk positive
        let posOutside = false;
        for (let s = 1; s <= maxStep; s++) {
          const xx = x + dx * s, yy = y + dy * s;
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) break;
          const j = yy * w + xx;
          if (!mask[j]) { posOutside = isDark(j); break; }
          if (!isDark(j)) break;
        }
        if (!posOutside) continue;
        // walk negative
        let negOutside = false;
        for (let s = 1; s <= maxStep; s++) {
          const xx = x - dx * s, yy = y - dy * s;
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) break;
          const j = yy * w + xx;
          if (!mask[j]) { negOutside = isDark(j); break; }
          if (!isDark(j)) break;
        }
        if (negOutside) { out[i] = 1; break; }
      }
    }
  }
  return out;
}

// Phase 4.1: smart-mask helpers (pure functions for app.js to use).
// Euclidean distance between two RGB colours (already have colorDist; alias).
export function euclidColor(a, b) {
  return colorDist(a, b);
}
// Adaptive tolerance for ink detection given local background spread.
export function adaptiveTolerance(bgStd, base = 40, k = 0.6) {
  return Math.round(base + (bgStd || 0) * k);
}
// Median of a small list of numbers (for local ring median).
export function median(arr) {
  if (!arr || !arr.length) return 0;
  const s = arr.slice().sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
// Local ring median colour around the mask (returns [r,g,b]).
export function ringMedianColor(R, G, B, mask, w, h, limitMask = null) {
  const bb = maskBounds(mask, w, h);
  if (!bb.count && !limitMask) return [128, 128, 128];
  const xs = bb.count ? Math.max(0, bb.x0 - 2) : 0, xe = bb.count ? Math.min(w - 1, bb.x1 + 2) : w - 1;
  const ys = bb.count ? Math.max(0, bb.y0 - 2) : 0, ye = bb.count ? Math.min(h - 1, bb.y1 + 2) : h - 1;
  const rs = [], gs = [], bs = [];
  for (let y = ys; y <= ye; y++) {
    for (let x = xs; x <= xe; x++) {
      const i = y * w + x;
      if (mask[i]) continue;
      // Phase 5.0.14 (F-04): samples outside limitMask (e.g. border band) are skipped.
      if (limitMask && !limitMask[i]) continue;
      // ring pixel: a non-masked pixel within 2 px of a masked pixel
      let touch = !bb.count;
      for (let dy = -2; dy <= 2 && !touch; dy += 2) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        const row = yy * w;
        for (let dx = -2; dx <= 2; dx += 2) {
          const xx = x + dx;
          if (xx < 0 || xx >= w) continue;
          if (mask[row + xx]) { touch = true; break; }
        }
      }
      if (touch) { rs.push(R[i]); gs.push(G[i]); bs.push(B[i]); }
    }
  }
  return [median(rs), median(gs), median(bs)];
}

// Phase 4.1 (rev2): flood-fill connected component approach for source-aware
// line detection. Handles arbitrary shapes (diagonal, curved) that the
// straight-direction method misses. A masked dark pixel is treated as linework
// when its dark connected component (8-connectivity) reaches outside the mask
// AND is large enough (span or area) to be a line rather than a text glyph.
export function detectLinesFromSource2(mask, srcR, srcG, srcB, w, h, darkThreshold = 100) {
  const n = w * h;
  const lum = new Float32Array(n);
  for (let i = 0; i < n; i++) lum[i] = (srcR[i] + srcG[i] + srcB[i]) / 3;
  const isDark = (i) => lum[i] < darkThreshold;
  const visited = new Uint8Array(n);
  const out = new Uint8Array(n);
  // 8-neighbour offsets
  const nbr = [-w - 1, -w, -w + 1, -1, 1, w - 1, w, w + 1];
  const nbrOk = (i, k) => {
    const x = i % w;
    if (k === 0 || k === 3 || k === 5) { if (x === 0) return false; }
    if (k === 2 || k === 4 || k === 7) { if (x === w - 1) return false; }
    const j = i + nbr[k];
    return j >= 0 && j < n;
  };
  for (let start = 0; start < n; start++) {
    if (visited[start] || !isDark(start)) continue;
    // flood fill this component
    const comp = [];
    const stack = [start];
    visited[start] = 1;
    let touchesMask = false, touchesOutside = false;
    let minX = w, maxX = 0, minY = h, maxY = 0;
    let hasMaskPixel = false;
    while (stack.length) {
      const i = stack.pop();
      comp.push(i);
      const x = i % w, y = (i / w) | 0;
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
      if (mask[i]) { touchesMask = true; hasMaskPixel = true; }
      else { touchesOutside = true; }
      for (let k = 0; k < 8; k++) {
        if (!nbrOk(i, k)) continue;
        const j = i + nbr[k];
        if (visited[j] || !isDark(j)) continue;
        visited[j] = 1;
        stack.push(j);
      }
    }
    // classify: must touch both mask and outside, and be large (line-like)
    const spanX = maxX - minX + 1;
    const spanY = maxY - minY + 1;
    const area = comp.length;
    const isLine = touchesMask && touchesOutside && (area > 200 || spanX > 60 || spanY > 60);
    if (!isLine) continue;
    for (const i of comp) {
      if (!mask[i]) continue;
      // thickness check: only restore THIN parts of the component (lines),
      // not thick text blobs that happen to be connected to a line.
      const x = i % w, y = (i / w) | 0;
      // for each of 4 axes, measure dark run length through i
      let minRun = 1e9;
      let maxRun = 0;
      const axes = [[1,0],[0,1],[1,1],[1,-1],[2,1],[1,2],[2,-1],[1,-2]];
      for (const [dx, dy] of axes) {
        let run = 1;
        // positive
        for (let s = 1; s < 8; s++) {
          const xx = x + dx * s, yy = y + dy * s;
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) break;
          if (!isDark(yy * w + xx)) break;
          run++;
        }
        // negative
        for (let s = 1; s < 8; s++) {
          const xx = x - dx * s, yy = y - dy * s;
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) break;
          if (!isDark(yy * w + xx)) break;
          run++;
        }
        if (run < minRun) minRun = run;
        // long run along this axis (for line-likeness), up to 40 steps
        let longRun = 1;
        for (let s = 1; s < 40; s++) {
          const xx = x + dx * s, yy = y + dy * s;
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) break;
          if (!isDark(yy * w + xx)) break;
          longRun++;
        }
        for (let s = 1; s < 40; s++) {
          const xx = x - dx * s, yy = y - dy * s;
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) break;
          if (!isDark(yy * w + xx)) break;
          longRun++;
        }
        if (longRun > maxRun) maxRun = longRun;
      }
      if (minRun <= 7) {
        // local density check: thin lines have few dark neighbours; text
        // strokes are dense. Skip dense pixels to avoid restoring glyphs.
        let dens = 0;
        for (let dy = -2; dy <= 2; dy++) {
          for (let dx = -2; dx <= 2; dx++) {
            const xx = x + dx, yy = y + dy;
            if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
            if (isDark(yy * w + xx)) dens++;
          }
        }
        const densLimit = (spanX >= 120 || spanY >= 120) ? 14 : 10;
      if (dens <= densLimit && minRun <= 7) out[i] = 1;
      }
    }
  }
  return out;
}

/* =========================================================
   Phase 5.0.11 — P0 Cleaning Safety (pure geometry / mask helpers)
   All numeric thresholds below are conservative defaults. They are
   PROPOSED and not verified against real page originals yet.
   ========================================================= */

export const CLEAN_SAFETY = {
  minPolyPoints: 3,
  maxPolyPoints: 512,
  minPolyAreaPx: 4,
  minPolyFillRatio: 0.08,
  minSafeMarginPx: 2,
  minSafeAreaPx: 4,
  minConfidence: 0.5, // proposed
  minMaskCoverage: 0.01, // proposed
  maxMaskCoverage: 0.92, // proposed
  maxBoxPageRatio: 0.95, // proposed: a manual box cannot cover almost the whole page
};

// Signed shoelace area (positive when the polygon winds the same way as the
// screen-coordinate example in the tests).
function signedPolyArea(poly) {
  let a = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    a += poly[j][0] * poly[i][1] - poly[i][0] * poly[j][1];
  }
  return a / 2;
}

// Absolute polygon area in px^2.
export function polygonArea(poly) {
  if (!Array.isArray(poly) || poly.length < 3) return 0;
  return Math.abs(signedPolyArea(poly));
}

// Even-odd point in polygon test (same rule as the app's pointInPoly).
export function pointInPolygon(px, py, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (((yi > py) !== (yj > py)) && (px < ((xj - xi) * (py - yi)) / (yj - yi) + xi)) inside = !inside;
  }
  return inside;
}

function orient(a, b, c) {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}
function onSegment(a, b, p) {
  return p[0] >= Math.min(a[0], b[0]) - 1e-9 && p[0] <= Math.max(a[0], b[0]) + 1e-9
    && p[1] >= Math.min(a[1], b[1]) - 1e-9 && p[1] <= Math.max(a[1], b[1]) + 1e-9;
}
function segmentsIntersect(a, b, c, d) {
  const eps = 1e-9;
  const o1 = orient(a, b, c);
  const o2 = orient(a, b, d);
  const o3 = orient(c, d, a);
  const o4 = orient(c, d, b);
  if (((o1 > eps && o2 < -eps) || (o1 < -eps && o2 > eps))
    && ((o3 > eps && o4 < -eps) || (o3 < -eps && o4 > eps))) return true;
  if (Math.abs(o1) <= eps && onSegment(a, b, c)) return true;
  if (Math.abs(o2) <= eps && onSegment(a, b, d)) return true;
  if (Math.abs(o3) <= eps && onSegment(c, d, a)) return true;
  if (Math.abs(o4) <= eps && onSegment(c, d, b)) return true;
  return false;
}

// True when two non-adjacent edges cross or touch each other.
export function polygonSelfIntersects(poly) {
  const n = poly.length;
  if (n < 4) return false;
  for (let i = 0; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    for (let j = i + 1; j < n; j++) {
      if (j === i + 1) continue;
      if (i === 0 && j === n - 1) continue; // adjacent edges share a vertex
      const c = poly[j];
      const d = poly[(j + 1) % n];
      if (segmentsIntersect(a, b, c, d)) return true;
    }
  }
  return false;
}

// True when two polygons share any area, edge or vertex (even-odd rule).
// Used by the overlap guard: an overlapping region fails safe instead of
// letting one bubble's interior clean across another bubble's boundary.
export function polygonsOverlap(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length < 3 || b.length < 3) return false;
  const bbox = (p) => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of p) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    return { x0, y0, x1, y1 };
  };
  const ba = bbox(a); const bb = bbox(b);
  if (ba.x1 < bb.x0 || bb.x1 < ba.x0 || ba.y1 < bb.y0 || bb.y1 < ba.y0) return false;
  for (let i = 0; i < a.length; i++) {
    const a1 = a[i], a2 = a[(i + 1) % a.length];
    for (let j = 0; j < b.length; j++) {
      if (segmentsIntersect(a1, a2, b[j], b[(j + 1) % b.length])) return true;
    }
  }
  for (const [x, y] of a) if (pointInPolygon(x, y, b)) return true;
  for (const [x, y] of b) if (pointInPolygon(x, y, a)) return true;
  return false;
}

// Validate a cleaning boundary polygon before any pixel is changed.
// Returns { status: 'verified' | 'uncertain' | 'invalid', reasons, area, bbox, confidence }.
export function validateCleaningPolygon(poly, pageW, pageH, opts = {}) {
  const minArea = Number.isFinite(opts.minAreaPx) ? opts.minAreaPx : CLEAN_SAFETY.minPolyAreaPx;
  const maxPoints = Number.isFinite(opts.maxPolyPoints) ? opts.maxPolyPoints : CLEAN_SAFETY.maxPolyPoints;
  const minFill = Number.isFinite(opts.minFillRatio) ? opts.minFillRatio : CLEAN_SAFETY.minPolyFillRatio;
  const minConf = Number.isFinite(opts.minConfidence) ? opts.minConfidence : CLEAN_SAFETY.minConfidence;
  const reasons = [];
  const result = { status: 'invalid', reasons, area: 0, bbox: null, confidence: null };
  if (!Array.isArray(poly) || poly.length < CLEAN_SAFETY.minPolyPoints) {
    reasons.push('too-few-points');
    return result;
  }
  if (poly.length > maxPoints) {
    reasons.push('too-many-points');
    return result;
  }
  if (!Number.isFinite(pageW) || !Number.isFinite(pageH) || pageW < 1 || pageH < 1) {
    reasons.push('invalid-page-size');
    return result;
  }
  const pts = [];
  for (const p of poly) {
    if (!Array.isArray(p) || p.length < 2 || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) {
      reasons.push('non-finite');
      return result;
    }
    pts.push([p[0], p[1]]);
  }
  for (let i = 0; i < pts.length; i++) {
    for (let j = i + 1; j < pts.length; j++) {
      if (Math.abs(pts[i][0] - pts[j][0]) < 1e-6 && Math.abs(pts[i][1] - pts[j][1]) < 1e-6) {
        reasons.push('duplicate-point');
        return result;
      }
    }
  }
  for (const [x, y] of pts) {
    if (x < 0 || x > pageW || y < 0 || y > pageH) {
      reasons.push('out-of-bounds');
      return result;
    }
  }
  const area = polygonArea(pts);
  result.area = area;
  if (polygonSelfIntersects(pts)) {
    reasons.push('self-intersect');
    return result;
  }
  if (!(area > minArea)) {
    reasons.push('zero-area');
    return result;
  }
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const bbox = {
    x: Math.min(...xs), y: Math.min(...ys),
    w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys),
  };
  result.bbox = bbox;
  if (bbox.w < 4 || bbox.h < 4) {
    reasons.push('too-small');
    return result;
  }
  if (area / (bbox.w * bbox.h) < minFill) {
    reasons.push('abnormal-shape');
    return result;
  }
  if (opts.confidence !== null && opts.confidence !== undefined) {
    const conf = Number(opts.confidence);
    if (!Number.isFinite(conf)) {
      reasons.push('invalid-confidence');
      result.status = 'uncertain';
      return result;
    }
    result.confidence = conf;
    if (conf < minConf) {
      reasons.push('low-confidence');
      result.status = 'uncertain';
      return result;
    }
  }
  result.status = 'verified';
  return result;
}

// Move every edge of the polygon inward by `margin` px (Safe Interior).
// Returns null when the result is degenerate, self-intersecting or does not
// shrink the polygon. Callers must treat null as Uncertain and not clean.
export function insetPolygon(poly, margin) {
  if (!Array.isArray(poly) || poly.length < 3) return null;
  const m = Number(margin);
  if (!Number.isFinite(m) || m < 0) return null;
  if (m === 0) return poly.map((p) => [p[0], p[1]]);
  const n = poly.length;
  const sign = signedPolyArea(poly) >= 0 ? 1 : -1;
  const lines = [];
  for (let i = 0; i < n; i++) {
    const [x1, y1] = poly[i];
    const [x2, y2] = poly[(i + 1) % n];
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.hypot(dx, dy);
    if (len < 1e-9) return null;
    // Inward normal: left normal for the polygon winding, flipped for the other.
    const nx = (-dy / len) * sign;
    const ny = (dx / len) * sign;
    lines.push({ x: x1 + nx * m, y: y1 + ny * m, dx, dy });
  }
  const out = [];
  for (let i = 0; i < n; i++) {
    const prev = lines[(i - 1 + n) % n];
    const cur = lines[i];
    const det = prev.dx * cur.dy - prev.dy * cur.dx;
    if (Math.abs(det) < 1e-9) return null;
    const t = ((cur.x - prev.x) * cur.dy - (cur.y - prev.y) * cur.dx) / det;
    const px = prev.x + prev.dx * t;
    const py = prev.y + prev.dy * t;
    if (!Number.isFinite(px) || !Number.isFinite(py)) return null;
    out.push([px, py]);
  }
  const area = polygonArea(out);
  if (!(area > CLEAN_SAFETY.minSafeAreaPx)) return null;
  if (area >= polygonArea(poly)) return null; // an inset must shrink the polygon
  if (polygonSelfIntersects(out)) return null;
  return out;
}

// Remove every mask pixel that is outside the allowed polygon (Safe Interior).
// Returns { mask, removed }.
export function clipMaskToPolygon(mask, w, h, poly) {
  if (!mask || !Array.isArray(poly) || poly.length < 3) return { mask, removed: 0 };
  let removed = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!mask[i]) continue;
      if (!pointInPolygon(x + 0.5, y + 0.5, poly)) {
        mask[i] = 0;
        removed++;
      }
    }
  }
  return { mask, removed };
}

// Check that the final mask size is plausible for the Safe Interior area.
// Too small or too large a mask means the detection is not trustworthy.
export function checkMaskCoverage(mask, w, h, safeAreaPx, opts = {}) {
  const minCov = Number.isFinite(opts.minCoverage) ? opts.minCoverage : CLEAN_SAFETY.minMaskCoverage;
  const maxCov = Number.isFinite(opts.maxCoverage) ? opts.maxCoverage : CLEAN_SAFETY.maxMaskCoverage;
  const bb = maskBounds(mask, w, h);
  if (!bb.count) return { ok: false, reason: 'mask-empty', coverage: 0, masked: 0 };
  const area = Number(safeAreaPx);
  if (!Number.isFinite(area) || area < 1) return { ok: false, reason: 'invalid-safe-area', coverage: 0, masked: bb.count };
  const coverage = bb.count / area;
  if (coverage < minCov) return { ok: false, reason: 'mask-too-small', coverage, masked: bb.count };
  if (coverage > maxCov) return { ok: false, reason: 'mask-too-large', coverage, masked: bb.count };
  return { ok: true, reason: null, coverage, masked: bb.count };
}
