// Phase 5.0.20 — Node unit/integration regression tests.
// Covers per-box Mask result ownership, undo/redo/delete isolation, failed apply
// recovery, overlap fail-safe, text wrapping / line height / Auto Fit / overflow,
// Thai grapheme integrity and polygon validation. Uses the real public/app.js
// loaded through tests/helpers/load-app.mjs with the fake-canvas helper.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadApp, makeAppCanvas } from './helpers/load-app.mjs';
import {
  CLEAN_STATUS, TEXT_WRAPPING, LINE_HEIGHT, AUTO_FIT_LIMITS,
  sanitizeLineHeight, sanitizeWrapping, sanitizeFontSize,
  createCleaningBox, createTextBox, updateTextBox,
  snapshotTextState, restoreTextState, snapshotCleaningState, restoreCleaningState,
  migratePageModel, updateCleaningBox,
} from '../public/page-model.js';
import { polygonSelfIntersects, polygonsOverlap } from '../public/clean-engine.js';

const app = await loadApp();
// Minimal toast stub so UI helpers called from model functions do not throw in Node.
app.els.toast = { textContent: '', className: '', hidden: true };

function resetState() {
  app.state.pages = [];
  app.state.currentId = null;
  app.state.selectedId = null;
  app.state.selectedCleanId = null;
  app.state.editorMode = 'text';
  app.state.cleanMode = false;
  app.state.activeTab = 'boxes';
  app.state.showOriginal = false;
  app.state.style.autoTrim = false;
  app.state.style.fontSize = 14;
  app.state.clean.mode = 'auto';
  app.state.clean.strength = 50;
  app.state.style.boxTouched = false;
}

// 200 x 160 white page with two separate black "text" blocks.
const W = 200;
const H = 160;
const BLOCK_A = { x: 24, y: 24, w: 60, h: 26 };
const BLOCK_B = { x: 112, y: 100, w: 60, h: 26 };

function makeTwoTextPage(id = 'p1') {
  const img = makeAppCanvas(W, H);
  const ctx = img.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#000000';
  ctx.fillRect(BLOCK_A.x, BLOCK_A.y, BLOCK_A.w, BLOCK_A.h);
  ctx.fillRect(BLOCK_B.x, BLOCK_B.y, BLOCK_B.w, BLOCK_B.h);
  const boxA = { x: 16, y: 16, w: 76, h: 42 };
  const boxB = { x: 104, y: 92, w: 76, h: 42 };
  const cbA = createCleaningBox(boxA, { id: 'cbA', kind: 'manual', status: CLEAN_STATUS.PENDING });
  const cbB = createCleaningBox(boxB, { id: 'cbB', kind: 'manual', status: CLEAN_STATUS.PENDING });
  const region = {
    id: 't1', box: { x: 10, y: 60, w: 120, h: 24 }, shape: null, shapeFrac: null, shapeStyle: 'auto',
    place: 'auto', original: '', translation: 'ข้อความทดสอบ', kind: 'speech', fill: '#ffffff',
    color: '#141414', color2: null, gradientAngle: 90, bold: true, italic: false, align: 'center',
    font: 'sans', fontPick: '', fontSize: 14, outlineColor: null, glowColor: null, glow: false,
    parts: null, angle: 0, size: 1, offset: [500, 500], artBg: false, moved: false, visible: true,
    rot: 0, skewX: 0, skewY: 0, image: null, _img: null, opacity: null,
  };
  const page = {
    id, name: id, width: W, height: H, img, originalImage: img, imgClean: null,
    regions: [region], textBoxes: [], cleans: [], cleaningBoxes: [cbA, cbB], status: 'done', cleanHistory: [],
  };
  page._migratedRegionIds = new Set([region.id]);
  migratePageModel(page);
  page._cleaningLayerKey = null;
  page._lastCleanSnapKey = null;
  page._lastTextKey = null;
  app.state.pages = [page];
  app.state.currentId = id;
  app.state.selectedCleanId = null;
  return { page, img, region, cbA: page.cleaningBoxes.find((b) => b.id === 'cbA'), cbB: page.cleaningBoxes.find((b) => b.id === 'cbB') };
}

function paintMask(fn) {
  const m = makeAppCanvas(W, H);
  const c = m.getContext('2d');
  c.fillStyle = 'rgba(255,48,48,1)';
  fn(c);
  return m;
}

function px(canvas, x, y) {
  const d = canvas.getContext('2d').getImageData(x, y, 1, 1).data;
  return [d[0], d[1], d[2], d[3]];
}

function canvasHash(canvas) {
  const d = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
  let h = 2166136261;
  for (let i = 0; i < d.length; i++) { h ^= d[i]; h = Math.imul(h, 16777619) >>> 0; }
  return h;
}

async function applyMaskTo(page, boxId, mask) {
  app.ensurePageModel(page);
  const res = await app.applyMaskToBox(page, boxId, mask);
  if (res && res.ok) app.commitHistory(page);
  return res;
}

const maskA = () => paintMask((c) => c.fillRect(20, 20, 70, 34));
const maskB = () => paintMask((c) => c.fillRect(108, 96, 70, 34));

test('[P20-01] lineHeight / wrapping / fontSize sanitizers reject NaN, Infinity and out-of-range values', () => {
  assert.equal(LINE_HEIGHT.MIN, 0.8);
  assert.equal(LINE_HEIGHT.MAX, 2.5);
  assert.equal(LINE_HEIGHT.DEFAULT, LINE_HEIGHT.DEFAULT);
  assert.equal(sanitizeLineHeight(NaN), LINE_HEIGHT.DEFAULT);
  assert.equal(sanitizeLineHeight(Infinity), LINE_HEIGHT.DEFAULT);
  assert.equal(sanitizeLineHeight('abc'), LINE_HEIGHT.DEFAULT);
  assert.equal(sanitizeLineHeight(null), LINE_HEIGHT.DEFAULT);
  assert.equal(sanitizeLineHeight(0.1), 0.8);
  assert.equal(sanitizeLineHeight(99), 2.5);
  assert.equal(sanitizeLineHeight(1.5), 1.5);
  assert.equal(sanitizeWrapping('grapheme'), TEXT_WRAPPING.GRAPHEME);
  assert.equal(sanitizeWrapping('nowrap'), TEXT_WRAPPING.NOWRAP);
  assert.equal(sanitizeWrapping('bogus'), TEXT_WRAPPING.WORD);
  assert.equal(sanitizeWrapping(undefined), TEXT_WRAPPING.WORD);
  assert.equal(TEXT_WRAPPING.WRAP, TEXT_WRAPPING.WORD, 'legacy WRAP alias stays compatible');
  assert.equal(sanitizeFontSize(NaN, 14), 14);
  assert.equal(sanitizeFontSize(999), 160);
  assert.equal(AUTO_FIT_LIMITS.MIN_PX, 8);
});

test('[P20-02] TextBox model: defaults, Auto Fit OFF by default, update sanitizes, text snapshot round-trip', () => {
  const tb = createTextBox({ x: 1, y: 2, w: 30, h: 20 });
  assert.equal(tb.autoFit, false);
  assert.equal(tb.wrapping, TEXT_WRAPPING.WORD);
  assert.equal(tb.lineHeight, LINE_HEIGHT.DEFAULT);
  const page = { textBoxes: [tb] };
  updateTextBox(page, tb.id, { lineHeight: Infinity, wrapping: 'grapheme', autoFit: true });
  assert.equal(tb.lineHeight, LINE_HEIGHT.DEFAULT);
  assert.equal(tb.wrapping, 'grapheme');
  assert.equal(tb.autoFit, true);

  resetState();
  const { page: p, region: r } = makeTwoTextPage('snap');
  r.lineHeight = 2.0;
  r.wrapping = 'nowrap';
  r.autoFit = true;
  const snap = snapshotTextState(p);
  const cleanSnap = snapshotCleaningState(p);
  r.lineHeight = 1.0;
  r.wrapping = 'word';
  r.autoFit = false;
  r.translation = 'changed';
  restoreTextState(p, snap);
  assert.equal(p.regions[0].lineHeight, 2.0);
  assert.equal(p.regions[0].wrapping, 'nowrap');
  assert.equal(p.regions[0].autoFit, true);
  assert.equal(p.regions[0].translation, 'ข้อความทดสอบ');
  // Restoring text never touches cleaning boxes.
  assert.deepEqual(p.cleaningBoxes.map((b) => b.id), ['cbA', 'cbB']);
  assert.ok(cleanSnap);
});

test('[P20-03] Per-box mask ownership: apply A, apply B, revert A keeps B byte-identical and original untouched', async () => {
  resetState();
  const { page, img, cbA, cbB, region } = makeTwoTextPage('own');
  const origHash = canvasHash(img);
  app.ensureCleaningLayer(page);
  // Nothing applied yet: no cleaning layer exists (original artwork).
  assert.equal(app.ensureCleaningLayer(page), null);
  assert.deepEqual(px(img, BLOCK_A.x + 5, BLOCK_A.y + 5), [0, 0, 0, 255]);

  const rA = await applyMaskTo(page, cbA.id, maskA());
  assert.equal(rA.ok, true, rA.error);
  let layer = app.ensureCleaningLayer(page);
  assert.deepEqual(px(layer, BLOCK_A.x + 5, BLOCK_A.y + 5), [255, 255, 255, 255], 'A cleaned');
  assert.deepEqual(px(layer, BLOCK_B.x + 5, BLOCK_B.y + 5), [0, 0, 0, 255], 'B untouched');

  const rB = await applyMaskTo(page, cbB.id, maskB());
  assert.equal(rB.ok, true, rB.error);
  layer = app.ensureCleaningLayer(page);
  assert.deepEqual(px(layer, BLOCK_A.x + 5, BLOCK_A.y + 5), [255, 255, 255, 255]);
  assert.deepEqual(px(layer, BLOCK_B.x + 5, BLOCK_B.y + 5), [255, 255, 255, 255]);
  assert.equal(cbA.result.kind, 'mask');
  assert.equal(cbA.result.owner, cbA.id);
  assert.equal(cbB.result.owner, cbB.id);
  assert.equal(cbA.result.patch.id !== cbB.result.patch.id, true);
  // The shared page-level mask layer is NOT used by box-owned results.
  assert.equal(page.imgClean, null);
  assert.equal(page.cleanHistory.length, 0);

  // Snapshot B region hash before reverting A.
  const bHashBefore = (() => {
    let h = 2166136261;
    const d = layer.getContext('2d').getImageData(100, 90, 90, 50).data;
    for (let i = 0; i < d.length; i++) { h ^= d[i]; h = Math.imul(h, 16777619) >>> 0; }
    return h;
  })();

  // Revert A only (through the app action used by the UI button).
  app.state.selectedCleanId = cbA.id;
  app.revertSelectedCleanBox(page, cbA.id);
  layer = app.ensureCleaningLayer(page);
  assert.deepEqual(px(layer, BLOCK_A.x + 5, BLOCK_A.y + 5), [0, 0, 0, 255], 'A is back to original');
  assert.deepEqual(px(layer, BLOCK_B.x + 5, BLOCK_B.y + 5), [255, 255, 255, 255], 'B still cleaned');
  const d = layer.getContext('2d').getImageData(100, 90, 90, 50).data;
  let h = 2166136261;
  for (let i = 0; i < d.length; i++) { h ^= d[i]; h = Math.imul(h, 16777619) >>> 0; }
  assert.equal(h, bHashBefore, 'B region bytes unchanged by reverting A');
  assert.equal(page.regions.length, 1, 'revert never deletes Text Box');
  assert.equal(page.regions[0].id, region.id);
  assert.equal(canvasHash(img), origHash, 'original image never modified');
});

test('[P20-04] Undo/Redo Mask Revert affects only the cleaning history; delete A keeps B; reverse apply order works', async () => {
  resetState();
  const { page, img, cbA, cbB } = makeTwoTextPage('hist');
  const origHash = canvasHash(img);
  // Reverse order: B first, then A.
  assert.equal((await applyMaskTo(page, cbB.id, maskB())).ok, true);
  assert.equal((await applyMaskTo(page, cbA.id, maskA())).ok, true);
  let layer = app.ensureCleaningLayer(page);
  assert.deepEqual(px(layer, BLOCK_B.x + 5, BLOCK_B.y + 5), [255, 255, 255, 255]);
  assert.deepEqual(px(layer, BLOCK_A.x + 5, BLOCK_A.y + 5), [255, 255, 255, 255]);

  const textUndoBefore = page.textHistory.undo.length;
  const textKeyBefore = page.regions[0].translation;

  // Revert A, then Undo the revert -> A cleaned again, B untouched, text untouched.
  app.revertSelectedCleanBox(page, cbA.id);
  layer = app.ensureCleaningLayer(page);
  assert.deepEqual(px(layer, BLOCK_A.x + 5, BLOCK_A.y + 5), [0, 0, 0, 255]);
  const canUndo = page.cleaningHistory.undo.length > 1;
  assert.equal(canUndo, true, 'revert is recorded in cleaning history');
  app.undoCleaning(page);
  layer = app.ensureCleaningLayer(page);
  assert.deepEqual(px(layer, BLOCK_A.x + 5, BLOCK_A.y + 5), [255, 255, 255, 255], 'Undo revert restores A result');
  assert.deepEqual(px(layer, BLOCK_B.x + 5, BLOCK_B.y + 5), [255, 255, 255, 255]);
  app.redoCleaning(page);
  layer = app.ensureCleaningLayer(page);
  assert.deepEqual(px(layer, BLOCK_A.x + 5, BLOCK_A.y + 5), [0, 0, 0, 255], 'Redo revert removes A again');
  assert.deepEqual(px(layer, BLOCK_B.x + 5, BLOCK_B.y + 5), [255, 255, 255, 255], 'B never changes through Undo/Redo');
  assert.equal(page.regions[0].translation, textKeyBefore);
  assert.equal(page.textHistory.undo.length, textUndoBefore, 'cleaning undo/redo never pushes text history');

  // Delete A: B stays.
  app.deleteSelectedCleanBox(page, cbA.id);
  layer = app.ensureCleaningLayer(page);
  assert.equal(page.cleaningBoxes.some((b) => b.id === 'cbA'), false);
  assert.deepEqual(px(layer, BLOCK_A.x + 5, BLOCK_A.y + 5), [0, 0, 0, 255]);
  assert.deepEqual(px(layer, BLOCK_B.x + 5, BLOCK_B.y + 5), [255, 255, 255, 255], 'B survives deleting A');
  assert.equal(page.regions.length, 1, 'text box survives deleting a cleaning box');
  assert.equal(canvasHash(img), origHash);
});

test('[P20-05] Failed apply keeps the previous result; overlap fail-safe blocks without damage; mask is clipped to the box', async () => {
  resetState();
  const { page, cbA, cbB } = makeTwoTextPage('fail');
  assert.equal((await applyMaskTo(page, cbA.id, maskA())).ok, true);
  const firstPatchId = cbA.result.patch.id;
  // Empty mask -> refused, old patch stays.
  const empty = makeAppCanvas(W, H);
  const rEmpty = await applyMaskTo(page, cbA.id, empty);
  assert.equal(rEmpty.ok, false);
  assert.equal(cbA.result.patch.id, firstPatchId);
  assert.deepEqual(px(app.ensureCleaningLayer(page), BLOCK_A.x + 5, BLOCK_A.y + 5), [255, 255, 255, 255]);

  // Paint outside A's box (far away, over B) -> clipped to A, B unchanged.
  const outside = paintMask((c) => c.fillRect(BLOCK_B.x - 4, BLOCK_B.y - 4, 70, 34));
  const rClip = await applyMaskTo(page, cbA.id, outside);
  // The mask after clipping is empty -> refuse; B's pixels and A's old result stay.
  assert.equal(rClip.ok, false);
  let layer = app.ensureCleaningLayer(page);
  assert.deepEqual(px(layer, BLOCK_B.x + 5, BLOCK_B.y + 5), [0, 0, 0, 255], 'mask never cleans outside its box');
  assert.equal(cbA.result.patch.id, firstPatchId, 'failed apply keeps old result');
  assert.deepEqual(px(layer, BLOCK_A.x + 5, BLOCK_A.y + 5), [255, 255, 255, 255]);

  // Overlap fail-safe: make B overlap A, then mask apply is refused and both keep state.
  updateCleaningBox(page, cbB.id, { geometry: { x: 40, y: 30, w: 76, h: 42 }, polygon: null });
  const before = snapshotCleaningState(page).key;
  const rOverlap = await applyMaskTo(page, cbB.id, maskB());
  assert.equal(rOverlap.ok, false);
  assert.ok(/Overlap|ซ้อน/.test(rOverlap.error || ''), rOverlap.error);
  assert.equal(snapshotCleaningState(page).key, before, 'overlap refusal changes nothing');

  // Successful replacement: new mask replaces the old patch of the SAME box only.
  const wider = paintMask((c) => c.fillRect(20, 20, 72, 34));
  const rReplace = await applyMaskTo(page, cbA.id, wider);
  assert.equal(rReplace.ok, true);
  assert.notEqual(cbA.result.patch.id, firstPatchId, 'new patch replaces old one');
  layer = app.ensureCleaningLayer(page);
  assert.deepEqual(px(layer, BLOCK_A.x + 5, BLOCK_A.y + 5), [255, 255, 255, 255]);
});

test('[P20-06] Cleaning snapshot/restore keeps mask patch ownership and never touches text', async () => {
  resetState();
  const { page, cbA } = makeTwoTextPage('rst');
  assert.equal((await applyMaskTo(page, cbA.id, maskA())).ok, true);
  const snap = snapshotCleaningState(page);
  assert.ok(snap.key.includes('maskpatch-'), 'snapshot key tracks the mask patch identity');
  page.cleaningBoxes = [];
  page.regions[0].translation = 'edited later';
  restoreCleaningState(page, snap);
  assert.equal(page.regions[0].translation, 'edited later', 'restoring cleaning never changes text');
  const layer = app.ensureCleaningLayer(page);
  assert.deepEqual(px(layer, BLOCK_A.x + 5, BLOCK_A.y + 5), [255, 255, 255, 255], 'restored box result still owns its patch');
});

function textRegion(over = {}) {
  return {
    id: 't', box: { x: 20, y: 20, w: 120, h: 70 }, shape: null, shapeFrac: null, shapeStyle: 'auto',
    place: 'auto', translation: 'ข้อความทดสอบ', color: '#141414', color2: null, gradientAngle: 90,
    bold: true, italic: false, align: 'center', font: 'sans', fontPick: '', fontSize: 14,
    outlineColor: null, glowColor: null, glow: false, parts: null, angle: 0, size: 1, offset: [500, 500],
    artBg: false, moved: false, visible: true, rot: 0, skewX: 0, skewY: 0, image: null, _img: null,
    opacity: null, ...over,
  };
}

test('[P20-07] Text Wrapping: word / grapheme / nowrap produce different line breaks; manual breaks kept', () => {
  const ctx = makeAppCanvas(10, 10).getContext('2d');
  const region = textRegion();
  const long = 'ภาษาไทยยาวมากๆ ทดสอบการตัดบรรทัดอัตโนมัติ หลายคำ ต่อเนื่องกันไปเรื่อยๆ จนล้นกล่องแน่นอน';
  const run = (wrapping) => app.measureParts(ctx, [{ text: long, size: 1, style: { font: 'sans', bold: true } }], 16, 80, 'th', { wrap: wrapping, lh: 1.3 });
  const word = run('word');
  const grapheme = run('grapheme');
  const nowrap = run('nowrap');
  assert.ok(word.parts[0].lines.length > 1, 'word wrap splits into several lines');
  assert.equal(nowrap.parts[0].lines.length, 1, 'nowrap keeps one line without manual breaks');
  assert.ok(grapheme.parts[0].lines.length > 1, 'grapheme wrap also breaks long text into lines');
  assert.ok(grapheme.widest <= 80 + 1, 'grapheme wrap respects the box width');
  // Manual line break is always kept in every mode.
  const manual = 'บรรทัดหนึ่ง\nบรรทัดสอง\nสาม';
  for (const mode of ['word', 'grapheme', 'nowrap']) {
    const m = app.measureParts(ctx, [{ text: manual, size: 1, style: { font: 'sans', bold: true } }], 14, 200, 'th', { wrap: mode, lh: 1.3 });
    assert.equal(m.parts[0].lines.length, 3, `${mode} keeps manual line breaks`);
  }
  assert.ok(region);
});

test('[P20-08] Thai Grapheme Integrity: layout never splits a grapheme cluster; fallback join is lossless', () => {
  const cases = ['สวัสดีครับ', 'ข้าจะไม่ยอมแพ้เด็ดขาด!', 'ผู้แข็งแกร่งที่สุดในใต้หล้า', 'น้ำหนึ่งใจเดียวกัน', 'เรื่องนี้เป็นไปได้อย่างไรกัน?', 'ผู้ยิ่งใหญ่แห่งห้วงจักรวาล', 'ข้าคือผู้ที่อยู่เหนือกฎเกณฑ์ทั้งปวง'];
  const seg = new Intl.Segmenter('th', { granularity: 'grapheme' });
  for (const s of cases) {
    const expected = [...seg.segment(s)].map((x) => x.segment);
    const got = app.splitGraphemes(s);
    assert.deepEqual(got, expected, `grapheme mismatch: ${s}`);
    assert.equal(got.join(''), s);
  }
  // Grapheme wrap at a tiny width: every output line is a sequence of whole graphemes.
  const ctx = makeAppCanvas(10, 10).getContext('2d');
  const s = 'น้ำหนึ่งใจเดียวกัน';
  const graphemes = app.splitGraphemes(s);
  const m = app.measureParts(ctx, [{ text: s, size: 1, style: { font: 'sans', bold: true } }], 14, 30, 'th', { wrap: 'grapheme', lh: 1.3 });
  const lines = m.parts[0].lines.map((l) => l.items.map((it) => it.text).join(''));
  assert.equal(lines.join(''), s, 'joining wrapped lines restores the text');
  let gi = 0;
  for (const line of lines) {
    let rest = line;
    while (rest.length) {
      const g = graphemes[gi];
      assert.ok(rest.startsWith(g), `line breaks inside grapheme cluster "${g}" of "${s}"`);
      rest = rest.slice(g.length);
      gi++;
    }
  }
  assert.equal(gi, graphemes.length);
});

test('[P20-09] Line Height: changes block height deterministically, never NaN, layout stays inside box width', () => {
  const ctx = makeAppCanvas(10, 10).getContext('2d');
  const parts = [{ text: 'บรรทัดหนึ่ง\nบรรทัดสอง\nบรรทัดสาม', size: 1, style: { font: 'sans', bold: true } }];
  const h13 = app.measureParts(ctx, parts, 14, 200, 'th', { lh: 1.3, wrap: 'word' });
  const h20 = app.measureParts(ctx, parts, 14, 200, 'th', { lh: 2.0, wrap: 'word' });
  assert.ok(Number.isFinite(h13.totalH) && Number.isFinite(h20.totalH));
  assert.ok(h20.totalH > h13.totalH, 'larger line height makes a taller block');
  assert.ok(Math.abs(h13.totalH - (h13.parts[0].top + 3 * 14 * 1.3)) < 1e-6);
  assert.ok(Math.abs(h20.totalH - (h20.parts[0].top + 3 * 14 * 2.0)) < 1e-6);
  // Rendering twice with the same value gives identical metrics (value never drifts).
  const again = app.measureParts(ctx, parts, 14, 200, 'th', { lh: 2.0, wrap: 'word' });
  assert.equal(again.totalH, h20.totalH);
});

test('[P20-10] Auto Fit OFF default keeps user font and reports overflow; ON fits the box; effective sizes are bounded', () => {
  resetState();
  const ctx = makeAppCanvas(10, 10).getContext('2d');
  const long = 'ข้อความยาวมากที่ต้องใช้พื้นที่หลายบรรทัดเพื่อทดสอบ Auto Fit และ Overflow Warning ในกล่องขนาดเล็กมาก';
  const small = textRegion({ box: { x: 10, y: 10, w: 70, h: 30 }, fontSize: 36, translation: long });
  const off = app.layoutText(ctx, long, small, 'th');
  assert.equal(off.autoFit, false);
  assert.equal(off.userFontSize, 36);
  assert.equal(off.overflow.any, true, 'Auto Fit OFF reports overflow / capping instead of hiding it');
  // The stored user font size is never mutated by layout.
  assert.equal(small.fontSize, 36);

  const on = textRegion({ box: { x: 10, y: 10, w: 150, h: 110 }, fontSize: 36, translation: long, autoFit: true });
  const fit = app.layoutText(ctx, long, on, 'th');
  assert.equal(fit.autoFit, true);
  assert.ok(fit.effectiveFontSize >= AUTO_FIT_LIMITS.MIN_PX && fit.effectiveFontSize <= AUTO_FIT_LIMITS.MAX_PX);
  assert.equal(fit.effectiveFontSize <= 36 + 1e-6, true);
  assert.equal(fit.overflow.x, false, 'fitted layout does not overflow horizontally');
  assert.equal(fit.overflow.y, false, 'fitted layout does not overflow vertically');
  assert.equal(on.fontSize, 36, 'Auto Fit never overwrites the user-selected font size');

  // Tiny box where even the minimum readable size cannot fit -> warning is kept.
  const tiny = textRegion({ box: { x: 10, y: 10, w: 24, h: 14 }, translation: long, autoFit: true });
  const tinyFit = app.layoutText(ctx, long, tiny, 'th');
  assert.ok(tinyFit.effectiveFontSize >= AUTO_FIT_LIMITS.MIN_PX);
  assert.equal(tinyFit.overflow.any, true, 'cannot-fit still warns the user');

  // Wrapping / line height / Auto Fit change layout only: no cleaning layer call.
  const { page } = makeTwoTextPage('textonly');
  page._cleaningLayerKey = 'sentinel';
  page.cleaningLayer = 'sentinel';
  small.lineHeight = 2.0;
  small.wrapping = 'grapheme';
  small.autoFit = true;
  app.layoutText(ctx, long, small, 'th');
  assert.equal(page._cleaningLayerKey, 'sentinel', 'text layout does not invalidate the cleaning layer');
  assert.equal(page.cleaningLayer, 'sentinel');
});

test('[P20-11] Polygon vertex validation rejects invalid edits and accepts a valid edit', () => {
  resetState();
  const { page } = makeTwoTextPage('poly');
  const valid = [[20, 20], [80, 20], [80, 60], [20, 60]];
  const ok = app.validateEditedPolygon(valid, page);
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.polygon, valid);
  // Too few points
  assert.equal(app.validateEditedPolygon([[0, 0], [10, 0]], page).ok, false);
  // NaN / Infinity / out of bounds
  assert.equal(app.validateEditedPolygon([[NaN, 0], [10, 0], [10, 10]], page).ok, false);
  assert.equal(app.validateEditedPolygon([[0, 0], [Infinity, 0], [10, 10]], page).ok, false);
  assert.equal(app.validateEditedPolygon([[0, 0], [250, 0], [10, 10]], page).ok, false);
  // Zero area (collinear)
  assert.equal(app.validateEditedPolygon([[0, 0], [10, 0], [20, 0]], page).ok, false);
  // Duplicate vertex
  assert.equal(app.validateEditedPolygon([[0, 0], [10, 0], [10, 0], [0, 10]], page).ok, false);
  // Self-intersecting bow-tie
  const bowtie = [[10, 10], [80, 70], [80, 10], [10, 70]];
  assert.equal(polygonSelfIntersects(bowtie), true);
  const bad = app.validateEditedPolygon(bowtie, page);
  assert.equal(bad.ok, false);
  assert.ok(bad.reason && bad.reason.length > 0, 'rejection carries a reason');
  // A non-zero-area self-intersecting polygon is rejected with the self-intersection reason.
  const bowtie2 = [[10, 10], [80, 70], [80, 10], [10, 40]];
  assert.equal(polygonSelfIntersects(bowtie2), true);
  const bad2 = app.validateEditedPolygon(bowtie2, page);
  assert.equal(bad2.ok, false);
  assert.match(bad2.reason, /ตัดกัน|Self/);
  // Overlap helper used by the fail-safe
  assert.equal(polygonsOverlap(valid, [[60, 40], [100, 40], [100, 80], [60, 80]]), true);
  assert.equal(polygonsOverlap(valid, [[120, 100], [160, 100], [160, 140], [120, 140]]), false);
});
