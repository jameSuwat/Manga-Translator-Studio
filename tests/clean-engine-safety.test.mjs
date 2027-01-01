// F-08 regression tests — pure engine (real public/clean-engine.js).
// Run with: npm test   (Node native test runner, no dependency).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CLEAN_SAFETY, polygonArea, pointInPolygon, polygonSelfIntersects, validateCleaningPolygon,
  insetPolygon, clipMaskToPolygon, checkMaskCoverage, polygonsOverlap,
  analyzeRing, ringMedianColor, fillInpaint, dilateMask,
} from '../public/clean-engine.js';

const PAGE = { W: 240, H: 180 };
const RECT = [[60, 40], [160, 40], [160, 120], [60, 120]];

test('[S-01] Polygon Validation: normal polygon verified; bad inputs rejected', () => {
  const ok = validateCleaningPolygon(RECT, PAGE.W, PAGE.H);
  assert.equal(ok.status, 'verified');
  assert.ok(ok.area > 0 && ok.bbox);
  assert.equal(validateCleaningPolygon(null, PAGE.W, PAGE.H).status, 'invalid');
  assert.equal(validateCleaningPolygon([[0, 0], [10, 10]], PAGE.W, PAGE.H).status, 'invalid');
  assert.deepEqual(validateCleaningPolygon([[0, 0], [10, 10]], PAGE.W, PAGE.H).reasons, ['too-few-points']);
  const nan = validateCleaningPolygon([[60, 40], [NaN, 40], [160, 120]], PAGE.W, PAGE.H);
  assert.equal(nan.status, 'invalid');
  assert.deepEqual(nan.reasons, ['non-finite']);
  const badPage = validateCleaningPolygon(RECT, 0, PAGE.H);
  assert.equal(badPage.status, 'invalid');
  assert.deepEqual(badPage.reasons, ['invalid-page-size']);
  const tooMany = [];
  for (let i = 0; i < CLEAN_SAFETY.maxPolyPoints + 1; i++) tooMany.push([60 + (i % 10), 40 + Math.floor(i / 10)]);
  assert.deepEqual(validateCleaningPolygon(tooMany, PAGE.W, PAGE.H).reasons, ['too-many-points']);
});

test('[S-02] Duplicate Points rejected', () => {
  const p = [[60, 40], [160, 40], [160, 40], [160, 120], [60, 120]];
  const r = validateCleaningPolygon(p, PAGE.W, PAGE.H);
  assert.equal(r.status, 'invalid');
  assert.deepEqual(r.reasons, ['duplicate-point']);
});

test('[S-03] Out-of-Bounds Polygon rejected', () => {
  const r = validateCleaningPolygon([[60, 40], [300, 40], [160, 120], [60, 120]], PAGE.W, PAGE.H);
  assert.equal(r.status, 'invalid');
  assert.deepEqual(r.reasons, ['out-of-bounds']);
});

test('[S-04] Zero-Area Polygon rejected', () => {
  const r = validateCleaningPolygon([[60, 80], [120, 80], [180, 80]], PAGE.W, PAGE.H);
  assert.equal(r.status, 'invalid');
  assert.deepEqual(r.reasons, ['zero-area']);
  assert.equal(polygonArea([[0, 0], [10, 0], [20, 0]]), 0);
});

test('[S-05] Self-Intersecting Polygon rejected', () => {
  assert.equal(polygonSelfIntersects([[70, 40], [170, 40], [70, 130], [170, 130]]), true);
  const r = validateCleaningPolygon([[70, 40], [170, 40], [70, 130], [170, 130]], PAGE.W, PAGE.H);
  assert.equal(r.status, 'invalid');
  assert.deepEqual(r.reasons, ['self-intersect']);
  const sliver = validateCleaningPolygon([[20, 20], [220, 170], [220, 174], [20, 24]], PAGE.W, PAGE.H);
  assert.equal(sliver.status, 'invalid');
  assert.ok(sliver.reasons.includes('abnormal-shape'));
});

test('[S-06] Safe Interior: insetPolygon shrinks the polygon; band is outside the safe area', () => {
  const inset = insetPolygon(RECT, 4);
  assert.ok(inset, 'inset should exist');
  assert.ok(polygonArea(inset) < polygonArea(RECT));
  // inside point stays inside; a point 1px from the edge is outside the safe interior
  assert.equal(pointInPolygon(110, 80, inset), true);
  assert.equal(pointInPolygon(60.5, 80, inset), false);
  assert.equal(pointInPolygon(60.5, 80, RECT), true);
  // empty / degenerate shapes return null (callers must treat as Uncertain)
  assert.equal(insetPolygon([[0, 0], [4, 0], [4, 4]], 10), null);
  assert.equal(insetPolygon(RECT, 0).length, RECT.length);
  // tiny polygon has no safe interior -> validate is verified but inset fails
  const tiny = [[100, 80], [104, 80], [104, 84], [100, 84]];
  assert.equal(validateCleaningPolygon(tiny, PAGE.W, PAGE.H).status, 'verified');
  assert.equal(insetPolygon(tiny, 2), null);
});

test('[S-07] Mask Clipping: mask pixels outside the allowed polygon are removed', () => {
  const w = 40; const h = 30;
  const mask = new Uint8Array(w * h);
  // a 4px-wide horizontal bar crossing the whole window
  for (let x = 0; x < w; x++) for (let y = 13; y < 17; y++) mask[y * w + x] = 1;
  const allowed = [[10, 10], [30, 10], [30, 20], [10, 20]];
  const before = mask.reduce((a, v) => a + v, 0);
  const res = clipMaskToPolygon(mask, w, h, allowed);
  assert.ok(res.removed > 0);
  assert.equal(before - res.removed, mask.reduce((a, v) => a + v, 0));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (mask[y * w + x]) assert.equal(pointInPolygon(x + 0.5, y + 0.5, allowed), true, `leak at ${x},${y}`);
  }
});

test('[S-08] Mask Coverage Limit: empty / too small / ok / too large', () => {
  const w = 20; const h = 20; const safeArea = 400;
  const empty = new Uint8Array(w * h);
  assert.equal(checkMaskCoverage(empty, w, h, safeArea).reason, 'mask-empty');
  const small = new Uint8Array(w * h); small[5] = 1; // 1/400 = 0.0025 < 0.01
  assert.equal(checkMaskCoverage(small, w, h, safeArea).reason, 'mask-too-small');
  const ok = new Uint8Array(w * h); for (let i = 0; i < 40; i++) ok[i] = 1; // 0.10
  assert.equal(checkMaskCoverage(ok, w, h, safeArea).ok, true);
  const large = new Uint8Array(w * h); large.fill(1); // 1.0 > 0.92
  assert.equal(checkMaskCoverage(large, w, h, safeArea).reason, 'mask-too-large');
  assert.equal(checkMaskCoverage(ok, w, h, 0).reason, 'invalid-safe-area');
  // thresholds are frozen in this phase (no tuning without real-image evidence)
  assert.equal(CLEAN_SAFETY.minMaskCoverage, 0.01);
  assert.equal(CLEAN_SAFETY.maxMaskCoverage, 0.92);
  assert.equal(CLEAN_SAFETY.minConfidence, 0.5);
  assert.equal(CLEAN_SAFETY.maxBoxPageRatio, 0.95);
});

test('[S-09] Missing confidence is unavailable, not invented; provided low/NaN values are uncertain', () => {
  const absent = validateCleaningPolygon(RECT, PAGE.W, PAGE.H);
  assert.equal(absent.status, 'verified');
  assert.equal(absent.confidence, null);
  const low = validateCleaningPolygon(RECT, PAGE.W, PAGE.H, { confidence: 0.2 });
  assert.equal(low.status, 'uncertain');
  assert.deepEqual(low.reasons, ['low-confidence']);
  assert.equal(low.confidence, 0.2);
  const bad = validateCleaningPolygon(RECT, PAGE.W, PAGE.H, { confidence: NaN });
  assert.equal(bad.status, 'uncertain');
  assert.deepEqual(bad.reasons, ['invalid-confidence']);
  const nanString = validateCleaningPolygon(RECT, PAGE.W, PAGE.H, { confidence: 'abc' });
  assert.equal(nanString.status, 'uncertain');
  assert.deepEqual(nanString.reasons, ['invalid-confidence']);
});

test('[S-10] Overlapping Regions helper: polygonsOverlap detects overlap and nesting, not disjoint', () => {
  const a = [[0, 0], [100, 0], [100, 100], [0, 100]];
  assert.equal(polygonsOverlap(a, [[10, 10], [50, 10], [50, 50], [10, 50]]), true); // nested
  assert.equal(polygonsOverlap(a, [[90, 90], [150, 90], [150, 150], [90, 150]]), true); // partial
  assert.equal(polygonsOverlap(a, [[200, 200], [300, 200], [300, 300], [200, 300]]), false); // disjoint
  assert.equal(polygonsOverlap(a, [[100, 0], [200, 0], [200, 50], [100, 50]]), true); // touching edge
  assert.equal(polygonsOverlap(null, a), false);
});

test('[S-11] Ring Sampling Boundary: analyzeRing / ringMedianColor / fillInpaint respect limitMask', () => {
  const w = 40; const h = 40;
  const R = new Float32Array(w * h); const G = new Float32Array(w * h); const B = new Float32Array(w * h);
  // dark surround (#101010) everywhere, white Safe Interior in the middle
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    const inside = x >= 8 && x < 32 && y >= 8 && y < 32;
    R[i] = G[i] = B[i] = inside ? 250 : 16;
  }
  // ink mask inside the safe area (a small block touching the ring)
  const ink = new Uint8Array(w * h);
  // the ink block reaches the edge of the Safe Interior so its ring would
  // include the dark surround unless limitMask is applied
  for (let y = 14; y < 26; y++) for (let x = 9; x < 24; x++) ink[y * w + x] = 1;
  const safeMask = new Uint8Array(w * h);
  for (let y = 8; y < 32; y++) for (let x = 8; x < 32; x++) safeMask[y * w + x] = 1;

  const unrestricted = analyzeRing(R, G, B, ink, w, h);
  const restricted = analyzeRing(R, G, B, ink, w, h, safeMask);
  assert.ok(unrestricted && restricted);
  // without limit, the dark surround is sampled and pulls the mean down
  assert.ok(unrestricted.mean[0] < 240, 'expected dark surround to skew unrestricted ring: ' + unrestricted.mean[0]);
  assert.ok(restricted.mean[0] > 245, 'restricted ring must only see the white Safe Interior: ' + restricted.mean[0]);
  assert.ok(restricted.std < unrestricted.std);

  const medUn = ringMedianColor(R, G, B, ink, w, h);
  const medLim = ringMedianColor(R, G, B, ink, w, h, safeMask);
  assert.ok(medLim[0] >= 250, 'limited median must stay in Safe Interior: ' + medLim[0]);

  // fillInpaint with limitMask fills the ink with the Safe-Interior colour (white), not the dark border blend
  const R2 = Float32Array.from(R), G2 = Float32Array.from(G), B2 = Float32Array.from(B);
  fillInpaint(R2, G2, B2, ink, w, h, 'flat', 50, 4, null, null, null, safeMask);
  let inkMin = 255;
  for (let i = 0; i < w * h; i++) if (ink[i]) inkMin = Math.min(inkMin, R2[i]);
  assert.ok(inkMin >= 245, 'flat fill should use Safe-Interior background only, got ' + inkMin);
  let outsideChanged = 0;
  for (let i = 0; i < w * h; i++) if (!ink[i] && (R2[i] !== R[i] || G2[i] !== G[i] || B2[i] !== B[i])) outsideChanged++;
  assert.equal(outsideChanged, 0, 'pixels outside the ink mask must not change');
});

test('[S-12] Mask dilation is clipped to Safe Interior after growth', () => {
  const w = 40; const h = 40;
  let mask = new Uint8Array(w * h);
  for (let y = 18; y < 22; y++) for (let x = 18; x < 22; x++) mask[y * w + x] = 1;
  const grown = dilateMask(mask, w, h, 8);
  let before = 0;
  for (let i = 0; i < grown.length; i++) if (grown[i]) before++;
  const allowed = [[12, 12], [28, 12], [28, 28], [12, 28]];
  clipMaskToPolygon(grown, w, h, allowed);
  let after = 0;
  for (let i = 0; i < grown.length; i++) if (grown[i]) after++;
  assert.ok(after > 0 && after < before, `clipped mask should shrink: ${before} -> ${after}`);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (grown[y * w + x]) assert.equal(pointInPolygon(x + 0.5, y + 0.5, allowed), true);
  }
});
