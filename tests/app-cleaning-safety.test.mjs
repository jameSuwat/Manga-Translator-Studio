// F-08 regression tests — real public/app.js cleaning functions.
// The app module is loaded on Node with a small DOM stub and a software
// Canvas2D helper (tests/helpers/fake-canvas.mjs). All cleaning logic runs
// from the real source; only init() is removed (see tests/helpers/load-app.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { pointInPolygon, polygonArea, insetPolygon } from '../public/clean-engine.js';
import { loadApp } from './helpers/load-app.mjs';
import { makeCanvas } from './helpers/fake-canvas.mjs';
import { buildSynthetic, ellipsePts, makeRegion, copyCanvas, diffPixels, hashCanvas } from './helpers/synthetic.mjs';

const app = await loadApp();

function resetClean(mode = 'auto', strength = 50) {
  app.state.clean.mode = mode;
  app.state.clean.strength = strength;
}

function changedOriginalLum(before, after, x, y) {
  const W = before.width;
  const d = before.getContext('2d').getImageData(x, y, 1, 1).data;
  return d[0] + d[1] + d[2];
}

test('[A-01] Bubble Boundary Protection + Safe Interior: automatic inpaint never changes outside Safe Interior / border band / bubble border', () => {
  resetClean();
  const W = 240; const H = 180;
  const spec = { W, H, shape: { kind: 'ellipse', cx: 120, cy: 85, rx: 92, ry: 62 }, borderW: 4, text: [[70, 62, 100, 10], [62, 80, 116, 10], [84, 98, 72, 10]] };
  const { canvas: src, inner, outer } = buildSynthetic(spec);
  const r = makeRegion({ shape: inner, artBg: true, color: '#141414' });
  const safety = app.evaluateCleanSafety(r, W, H);
  assert.equal(safety.status, 'verified');
  const dest = copyCanvas(src);
  const origHash = hashCanvas(src);
  app.cleanRegion(dest.getContext('2d'), r, src);
  const changed = diffPixels(src, dest);
  assert.ok(changed.length > 0, 'expected some pixels to be cleaned');
  let outsideSafe = 0; let band = 0; let ring = 0; let nonInk = 0;
  for (const [x, y] of changed) {
    const cx = x + 0.5, cy = y + 0.5;
    const inSafe = pointInPolygon(cx, cy, safety.safePoly);
    const inInner = pointInPolygon(cx, cy, inner);
    const inOuter = pointInPolygon(cx, cy, outer);
    if (!inSafe) outsideSafe++;
    if (inInner && !inSafe) band++;
    if (inOuter && !inInner) ring++;
    if (changedOriginalLum(src, dest, x, y) >= 110 * 3) nonInk++;
  }
  assert.equal(outsideSafe, 0, 'pixels changed outside Safe Interior');
  assert.equal(band, 0, 'pixels changed in Border Band');
  assert.equal(ring, 0, 'pixels changed on bubble border');
  assert.equal(nonInk, 0, 'pixels outside the text ink changed');
  assert.equal(hashCanvas(src), origHash, 'original canvas changed');
  assert.equal(r._cleanSafety.status, 'verified');
  assert.equal(r._cleanSafety.confidence, 'unavailable');
});

test('[A-02] fillErase shape path fills only the Safe Interior and never draws on the bubble outline', () => {
  resetClean();
  const W = 240; const H = 180;
  const { canvas: src, inner } = buildSynthetic({ W, H, shape: { kind: 'ellipse', cx: 120, cy: 85, rx: 92, ry: 62 }, borderW: 4, text: [[70, 62, 100, 10], [62, 80, 116, 10], [84, 98, 72, 10]] });
  const r = makeRegion({ shape: inner, place: 'shape', fill: '#ffffff' });
  const safety = app.evaluateCleanSafety(r, W, H);
  const dest = copyCanvas(src);
  app.cleanRegion(dest.getContext('2d'), r, src);
  const changed = diffPixels(src, dest);
  assert.ok(changed.length > 0);
  for (const [x, y] of changed) {
    assert.equal(pointInPolygon(x + 0.5, y + 0.5, safety.safePoly), true, `changed ${x},${y} outside Safe Interior`);
    assert.equal(pointInPolygon(x + 0.5, y + 0.5, inner), true);
  }
});

test('[A-03] F-01 drawPatch re-validates the CURRENT boundary before writing pixels', () => {
  resetClean();
  const W = 240; const H = 180;
  const spec = { W, H, shape: { kind: 'ellipse', cx: 120, cy: 85, rx: 92, ry: 62 }, borderW: 4, text: [[70, 62, 100, 10], [62, 80, 116, 10], [84, 98, 72, 10]] };
  const { canvas: src, inner } = buildSynthetic(spec);
  const r = makeRegion({ shape: inner, artBg: true, color: '#141414' });
  const safety = app.evaluateCleanSafety(r, W, H);
  const dest = copyCanvas(src);
  app.inpaintRegion(dest.getContext('2d'), r, src);
  assert.ok(r._patch && r._patch.canvas, 'patch should be captured after a verified clean');
  // F-06: patch shape is the verified Safe Interior, not the full bubble outline
  assert.equal(r._patch.shape.length, safety.safePoly.length);
  assert.ok(Math.abs(polygonArea(r._patch.shape) - polygonArea(safety.safePoly)) < 1e-6);
  assert.ok(polygonArea(r._patch.shape) < polygonArea(inner));

  // 1) same geometry: patch draws, only inside the current Safe Interior
  const d1 = copyCanvas(src);
  app.drawPatch(d1.getContext('2d'), r);
  const c1 = diffPixels(src, d1);
  assert.ok(c1.length > 0, 'valid patch should draw');
  for (const [x, y] of c1) assert.equal(pointInPolygon(x + 0.5, y + 0.5, safety.safePoly), true);
  assert.equal(r._cleanSafety.status, 'verified');

  // 2) current box out of page: stale validation must NOT be trusted -> no pixels written
  const rBad = makeRegion({ shape: inner, artBg: true, color: '#141414' });
  const dTmp = copyCanvas(src);
  app.inpaintRegion(dTmp.getContext('2d'), rBad, src);
  rBad.box = { x: W - 10, y: 20, w: 92, h: 62 }; // bubble now crosses the page edge
  const d2 = copyCanvas(src);
  app.drawPatch(d2.getContext('2d'), rBad);
  assert.equal(diffPixels(src, d2).length, 0, 'patch drew with an out-of-bounds current boundary');
  assert.equal(rBad._cleanSafety.status, 'invalid');
  assert.ok(rBad._cleanSafety.reasons.includes('invalid-patch-boundary'));

  // 3) corrupt patch outline (self-intersect): no pixels written
  const rCorrupt = makeRegion({ shape: inner, artBg: true, color: '#141414' });
  const dTmp2 = copyCanvas(src);
  app.inpaintRegion(dTmp2.getContext('2d'), rCorrupt, src);
  rCorrupt._patch.shape = [[100, 80], [180, 80], [100, 120], [180, 120]];
  const d3 = copyCanvas(src);
  app.drawPatch(d3.getContext('2d'), rCorrupt);
  assert.equal(diffPixels(src, d3).length, 0);
  assert.ok(rCorrupt._cleanSafety.reasons.includes('invalid-patch-boundary'));

  // 4) moved bubble (shapeFrac follows the box): draws only inside the new Safe Interior
  const rMove = makeRegion({ shape: inner, artBg: true, color: '#141414' });
  const dTmp3 = copyCanvas(src);
  app.inpaintRegion(dTmp3.getContext('2d'), rMove, src);
  const box0 = { ...rMove.box };
  rMove.shapeFrac = inner.map(([x, y]) => [(x - box0.x) / box0.w, (y - box0.y) / box0.h]);
  rMove.box = { x: box0.x + 16, y: box0.y + 8, w: box0.w, h: box0.h };
  rMove.shape = null; rMove.moved = true;
  const safetyMoved = app.evaluateCleanSafety(rMove, W, H);
  assert.equal(safetyMoved.status, 'verified');
  const d4 = copyCanvas(src);
  app.drawPatch(d4.getContext('2d'), rMove);
  const c4 = diffPixels(src, d4);
  for (const [x, y] of c4) assert.equal(pointInPolygon(x + 0.5, y + 0.5, safetyMoved.safePoly), true, `moved patch changed ${x},${y} outside new Safe Interior`);
});

test('[A-04] F-06 capturePatch: refuses to capture without a verified Safe Interior; patch content/position preserved', () => {
  const W = 120; const H = 100;
  const src = makeCanvas(W, H);
  const g = src.getContext('2d');
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, W, H);
  g.fillStyle = '#202020'; g.fillRect(40, 40, 20, 10);
  const dest = copyCanvas(src);
  const r = makeRegion({ box: { x: 30, y: 30, w: 50, h: 40 }, artBg: true });
  const mask = new Uint8Array(40 * 40);
  for (let y = 20; y < 28; y++) for (let x = 20; x < 30; x++) mask[y * 40 + x] = 1;
  const dctx = dest.getContext('2d');
  // no safe shape -> no patch at all (old full-bubble fallback removed)
  app.capturePatch(dctx, r, mask, 20, 20, 40, 40, null);
  assert.equal(r._patch, undefined, 'patch must not be captured without a safe outline');
  app.capturePatch(dctx, r, mask, 20, 20, 40, 40, []);
  assert.equal(r._patch, undefined);
  // valid safe shape -> patch captured from the right window and mask bbox
  const safe = [[28, 30], [84, 30], [84, 68], [28, 68]];
  app.capturePatch(dctx, r, mask, 20, 20, 40, 40, safe);
  assert.ok(r._patch && r._patch.canvas);
  assert.equal(r._patch.shape.length, 4);
  assert.deepEqual(r._patch.shape, safe);
  assert.equal(r._patch.box.x, 30);
  assert.equal(r._patch.w, 10); // mask bbox x = 20..29 (window x0=20 -> page x=40..49)
  assert.equal(r._patch.h, 8); // mask bbox y = 20..27 (window y0=20 -> page y=40..47)
  const pd = r._patch.canvas.getContext('2d').getImageData(0, 0, 10, 8).data;
  assert.equal(pd[0], 0x20, 'patch must copy the original pixel at x0+minX');
});

test('[A-05] F-02 Manual override safety: boxes/masks are validated and writes stay inside the user selection', async () => {
  resetClean('auto', 100);
  const W = 240; const H = 180;
  // page with a bubble and extra dark mark outside it (for the manual box)
  const { canvas: src } = buildSynthetic({ W, H, shape: { kind: 'ellipse', cx: 120, cy: 85, rx: 92, ry: 62 }, borderW: 4, text: [[70, 62, 100, 10], [62, 80, 116, 10]] });
  src.getContext('2d').fillStyle = '#111111';
  src.getContext('2d').fillRect(16, 16, 40, 10);
  const box = { x: 10, y: 10, w: 52, h: 22 };

  // invalid boxes: unchanged, no writes
  for (const bad of [null, { x: NaN, y: 10, w: 20, h: 20 }, { x: -5, y: 10, w: 20, h: 20 }, { x: 230, y: 10, w: 20, h: 20 }, { x: 0, y: 0, w: W, h: H }, { x: 10, y: 10, w: 2, h: 2 }]) {
    const d = copyCanvas(src);
    app.inpaintRect(d.getContext('2d'), bad, src);
    assert.equal(diffPixels(src, d).length, 0, 'invalid manual box changed pixels: ' + JSON.stringify(bad));
  }

  // valid manual box ("page.cleans" path): fills only inside the box
  const dest = copyCanvas(src);
  app.inpaintRect(dest.getContext('2d'), box, src);
  const changed = diffPixels(src, dest);
  assert.ok(changed.length > 0, 'manual box should clean the mark');
  for (const [x, y] of changed) {
    assert.ok(x >= box.x && x < box.x + box.w && y >= box.y && y < box.y + box.h, `inpaintRect changed ${x},${y} outside box`);
  }

  // place:'box' cover path: validated and clipped to box; invalid box refused
  const rCover = makeRegion({ shape: [[20, 20], [200, 20], [200, 160], [20, 160]], place: 'box', box: { x: 10, y: 10, w: 52, h: 22 }, fill: '#ffffff' });
  const dCover = copyCanvas(src);
  app.cleanRegion(dCover.getContext('2d'), rCover, src);
  const cCover = diffPixels(src, dCover);
  assert.ok(cCover.length > 0);
  for (const [x, y] of cCover) {
    assert.ok(x >= 10 && x < 62 && y >= 10 && y < 32, 'place box leaked outside box');
  }
  const rBadCover = makeRegion({ shape: [[20, 20], [200, 20], [200, 160], [20, 160]], place: 'box', box: { x: 220, y: 10, w: 40, h: 20 }, fill: '#ffffff' });
  const dBadCover = copyCanvas(src);
  app.cleanRegion(dBadCover.getContext('2d'), rBadCover, src);
  assert.equal(diffPixels(src, dBadCover).length, 0);
  assert.equal(rBadCover._cleanSafety.status, 'invalid');
  assert.ok(rBadCover._cleanSafety.reasons.includes('invalid-box'));

  // Mask Editor: empty mask refused; mask covering almost the whole page refused
  const page = { id: 'p-manual', width: W, height: H, img: src, imgClean: null, cleanHistory: [] };
  const emptyMask = makeCanvas(W, H);
  const rEmpty = await app.applyMaskClean(page, emptyMask);
  assert.equal(rEmpty.ok, false);
  const hugeMask = makeCanvas(W, H);
  hugeMask.getContext('2d').fillStyle = '#000'; hugeMask.getContext('2d').fillRect(0, 0, W, H);
  const rHuge = await app.applyMaskClean(page, hugeMask);
  assert.equal(rHuge.ok, false);
  assert.match(rHuge.error, /ใหญ่เกิน/);
  assert.equal(page.imgClean, null);
  // small painted mask: only painted pixels change, original untouched
  const mask = makeCanvas(W, H);
  mask.getContext('2d').fillStyle = '#000'; mask.getContext('2d').fillRect(16, 16, 40, 10);
  const imgHash = hashCanvas(page.img);
  const res = await app.applyMaskClean(page, mask);
  assert.equal(res.ok, true);
  assert.ok(page.imgClean);
  const maskChanged = diffPixels(page.img, page.imgClean);
  assert.ok(maskChanged.length > 0);
  for (const [x, y] of maskChanged) assert.ok(x >= 16 && x < 56 && y >= 16 && y < 26, `applyMaskClean changed ${x},${y} outside painted mask`);
  assert.equal(hashCanvas(page.img), imgHash, 'page.img was modified by Mask Editor');
});

test('[A-06] F-03 Overlapping Regions: overlapping regions fail safe and do not clean across each other', () => {
  resetClean();
  const W = 420; const H = 200;
  const shapeA = ellipsePts(100, 100, 60, 50);
  const shapeB = ellipsePts(150, 100, 60, 50); // overlaps A
  const src = makeCanvas(W, H);
  const g = src.getContext('2d');
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, W, H);
  for (const [pts, tx] of [[shapeA, 70], [shapeB, 120]]) {
    g.beginPath(); pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath();
    g.fillStyle = '#101010'; g.fill();
    g.fillStyle = '#ffffff'; g.fill();
    g.fillStyle = '#141414'; g.fillRect(tx, 95, 60, 10);
  }
  const rA = makeRegion({ shape: shapeA, translation: 'A', artBg: true, color: '#141414' });
  const rB = makeRegion({ shape: shapeB, translation: 'B', artBg: true, color: '#141414' });
  const page = { id: 'p-overlap', width: W, height: H, img: src, imgClean: null, regions: [rA, rB], cleans: [], cleanHistory: [] };
  const dest = copyCanvas(src);
  app.cleanRegion(dest.getContext('2d'), rA, src, page);
  assert.equal(diffPixels(src, dest).length, 0, 'overlapping region must not be cleaned');
  assert.equal(rA._cleanSafety.status, 'uncertain');
  assert.ok(rA._cleanSafety.reasons.includes('overlap-region'));
  // result stays deterministic and same on repeat
  const dest2 = copyCanvas(src);
  app.cleanRegion(dest2.getContext('2d'), rA, src, page);
  assert.equal(diffPixels(src, dest2).length, 0);
  // place:'box' manual override on an overlapping region is blocked too
  const rBox = makeRegion({ shape: shapeA, place: 'box', box: { ...rA.box }, translation: 'A', fill: '#ffffff' });
  const pageBox = { ...page, regions: [rBox, rB] };
  const dBox = copyCanvas(src);
  app.cleanRegion(dBox.getContext('2d'), rBox, src, pageBox);
  assert.equal(diffPixels(src, dBox).length, 0);
  assert.ok(rBox._cleanSafety.reasons.includes('overlap-region'));

  // disjoint bubbles: cleaning A is allowed and touches only A's Safe Interior
  const shapeC = ellipsePts(340, 100, 60, 50);
  g.beginPath(); shapeC.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath();
  g.fillStyle = '#101010'; g.fill(); g.fillStyle = '#ffffff'; g.fill();
  g.fillStyle = '#141414'; g.fillRect(310, 95, 60, 10);
  const rC = makeRegion({ shape: shapeC, translation: 'C', artBg: true, color: '#141414' });
  const pageOk = { ...page, regions: [rA, rC] };
  const safetyA = app.evaluateCleanSafety(rA, W, H);
  assert.equal(safetyA.status, 'verified');
  const dOk = copyCanvas(src);
  app.cleanRegion(dOk.getContext('2d'), rA, src, pageOk);
  const changed = diffPixels(src, dOk);
  assert.ok(changed.length > 0, 'disjoint region should be cleaned');
  for (const [x, y] of changed) assert.equal(pointInPolygon(x + 0.5, y + 0.5, safetyA.safePoly), true, `disjoint clean changed ${x},${y} outside Safe Interior`);
  assert.equal(rA._cleanSafety.status, 'verified');
  // and nothing at bubble C changed (it is outside A's Safe Interior by construction)
  const cChanged = changed.filter(([x, y]) => x >= 280);
  assert.equal(cChanged.length, 0, 'cleaning A changed pixels in bubble C');
});

test('[A-07] Failed cleaning must not modify the canvas: inpaint error, mask too small, invalid polygon, no safe ring sample', async () => {
  resetClean();
  const W = 240; const H = 180;
  const { canvas: src, inner } = buildSynthetic({ W, H, shape: { kind: 'ellipse', cx: 120, cy: 85, rx: 92, ry: 62 }, borderW: 4, text: [[70, 62, 100, 10], [62, 80, 116, 10]] });

  // 1) inpaint error (throwing ctx): no write call, rejected status
  const rErr = makeRegion({ shape: inner, artBg: true, color: '#141414' });
  let writes = 0;
  const throwCtx = { canvas: { width: W, height: H }, getImageData() { throw new Error('injected read failure'); }, putImageData() { writes++; } };
  app.inpaintRegion(throwCtx, rErr, null);
  assert.equal(writes, 0);
  assert.equal(rErr._cleanSafety.status, 'rejected');
  assert.ok(rErr._cleanSafety.reasons.includes('inpaint-error'));

  // 2) mask too small (no ink matches) -> uncertain, 0 pixels changed
  const low = makeCanvas(W, H);
  const lg = low.getContext('2d');
  lg.fillStyle = '#e2e2e2'; lg.fillRect(0, 0, W, H);
  lg.fillStyle = '#ebebeb'; lg.fillRect(90, 78, 60, 8);
  const rSmall = makeRegion({ shape: ellipsePts(120, 88, 84, 56), artBg: true, color: '#000000' });
  const destSmall = copyCanvas(low);
  app.inpaintRegion(destSmall.getContext('2d'), rSmall, low);
  assert.equal(diffPixels(low, destSmall).length, 0);
  assert.equal(rSmall._cleanSafety.status, 'uncertain');
  assert.ok(rSmall._cleanSafety.reasons.includes('mask-too-small'));

  // 3) invalid polygon (self-intersect): 0 pixels changed
  const rBadPoly = makeRegion({ shape: [[70, 40], [170, 40], [70, 130], [170, 130]], artBg: false });
  const destPoly = copyCanvas(src);
  app.cleanRegion(destPoly.getContext('2d'), rBadPoly, src);
  assert.equal(diffPixels(src, destPoly).length, 0);
  assert.equal(rBadPoly._cleanSafety.status, 'invalid');
  assert.ok(rBadPoly._cleanSafety.reasons.includes('self-intersect'));

  // 4) no safe ring sample (Safe Interior is all ink) -> F-04 fail-safe, 0 pixels changed
  const black = makeCanvas(W, H);
  const bg = black.getContext('2d');
  bg.fillStyle = '#101010'; bg.fillRect(0, 0, W, H);
  bg.fillStyle = '#000000'; bg.fillRect(0, 0, W, H);
  const rNoRing = makeRegion({ shape: inner, artBg: true, color: '#000000' });
  const destNoRing = copyCanvas(black);
  app.inpaintRegion(destNoRing.getContext('2d'), rNoRing, black);
  assert.equal(diffPixels(black, destNoRing).length, 0);
  assert.equal(rNoRing._cleanSafety.status, 'uncertain');
  assert.ok(rNoRing._cleanSafety.reasons.includes('ring-sample-unavailable'), JSON.stringify(rNoRing._cleanSafety));
});

test('[A-08] F-04 Ring Sampling Boundary (app): thick dark border does not tint the inpaint fill', () => {
  resetClean('auto', 50);
  const W = 220; const H = 160;
  const { canvas: src, inner } = buildSynthetic({ W, H, shape: { kind: 'rect', cx: 110, cy: 76, w: 152, h: 96 }, borderW: 10, borderColor: '#0a0a0a', text: [[64, 66, 92, 10], [76, 84, 68, 10]] });
  const r = makeRegion({ shape: inner, artBg: true, color: '#141414' });
  const safety = app.evaluateCleanSafety(r, W, H);
  const dest = copyCanvas(src);
  app.inpaintRegion(dest.getContext('2d'), r, src);
  const changed = diffPixels(src, dest);
  assert.ok(changed.length > 0);
  const out = dest.getContext('2d');
  for (const [x, y] of changed) {
    assert.equal(pointInPolygon(x + 0.5, y + 0.5, safety.safePoly), true);
    const p = out.getImageData(x, y, 1, 1).data;
    assert.ok(p[0] >= 245 && p[1] >= 245 && p[2] >= 245, `fill at ${x},${y} was tinted by the border: ${p[0]},${p[1]},${p[2]}`);
  }
});

test('[A-09] F-05 Missing confidence: unavailable, never invented; explicit low confidence blocks cleaning', () => {
  resetClean();
  const W = 240; const H = 180;
  const { canvas: src, inner } = buildSynthetic({ W, H, shape: { kind: 'ellipse', cx: 120, cy: 85, rx: 92, ry: 62 }, borderW: 4, text: [[70, 62, 100, 10], [62, 80, 116, 10]] });
  const r = makeRegion({ shape: inner, artBg: true, color: '#141414' });
  assert.equal(r.cleanConfidence, undefined);
  const s1 = app.evaluateCleanSafety(r, W, H);
  assert.equal(s1.status, 'verified');
  assert.equal(s1.confidence, 'unavailable');
  const d1 = copyCanvas(src);
  app.cleanRegion(d1.getContext('2d'), r, src);
  assert.equal(r.cleanConfidence, undefined, 'app must not invent cleanConfidence');
  assert.equal(r._cleanSafety.confidence, 'unavailable');
  assert.ok(diffPixels(src, d1).length > 0);

  // explicit low confidence blocks the clean (0 pixels changed)
  const rLow = makeRegion({ shape: inner, artBg: true, color: '#141414', cleanConfidence: 0.2 });
  const sLow = app.evaluateCleanSafety(rLow, W, H);
  assert.equal(sLow.status, 'uncertain');
  assert.ok(sLow.reasons.includes('low-confidence'));
  assert.equal(sLow.confidence, 0.2);
  const dLow = copyCanvas(src);
  app.cleanRegion(dLow.getContext('2d'), rLow, src);
  assert.equal(diffPixels(src, dLow).length, 0);
  assert.equal(rLow._cleanSafety.status, 'uncertain');

  // explicit invalid confidence blocks too
  const rNan = makeRegion({ shape: inner, artBg: true, color: '#141414', cleanConfidence: NaN });
  const sNan = app.evaluateCleanSafety(rNan, W, H);
  assert.equal(sNan.status, 'uncertain');
  assert.ok(sNan.reasons.includes('invalid-confidence'));

  // explicit sufficient confidence is honoured (no fake value is created here)
  const rOk = makeRegion({ shape: inner, artBg: true, color: '#141414', cleanConfidence: 0.9 });
  assert.equal(app.evaluateCleanSafety(rOk, W, H).status, 'verified');
});

test('[A-10] Original Image Integrity: no cleaning path writes to the original canvas', async () => {
  resetClean();
  const W = 240; const H = 180;
  const { canvas: src, inner } = buildSynthetic({ W, H, shape: { kind: 'ellipse', cx: 120, cy: 85, rx: 92, ry: 62 }, borderW: 4, text: [[70, 62, 100, 10], [62, 80, 116, 10]] });
  const h0 = hashCanvas(src);
  // inpaintRegion
  const r1 = makeRegion({ shape: inner, artBg: true, color: '#141414' });
  const d1 = copyCanvas(src); app.cleanRegion(d1.getContext('2d'), r1, src);
  assert.equal(hashCanvas(src), h0);
  // fillErase
  const r2 = makeRegion({ shape: inner, place: 'shape', fill: '#ffffff' });
  const d2 = copyCanvas(src); app.cleanRegion(d2.getContext('2d'), r2, src);
  assert.equal(hashCanvas(src), h0);
  // inpaintRect
  const d3 = copyCanvas(src); app.inpaintRect(d3.getContext('2d'), { x: 10, y: 10, w: 50, h: 20 }, src);
  assert.equal(hashCanvas(src), h0);
  // applyMaskClean
  const page = { id: 'p-orig', width: W, height: H, img: src, imgClean: null, cleanHistory: [] };
  const mask = makeCanvas(W, H);
  mask.getContext('2d').fillStyle = '#000'; mask.getContext('2d').fillRect(16, 16, 30, 10);
  const res = await app.applyMaskClean(page, mask);
  assert.equal(res.ok, true);
  assert.equal(hashCanvas(page.img), h0);
  assert.equal(page.cleanHistory.length, 1);
});
