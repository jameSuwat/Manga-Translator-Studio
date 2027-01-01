// Phase 5.0.18 — integration tests on the REAL public/app.js rendering,
// cleaning-layer, export and separated-history code (Node + DOM stub).
// Synthetic pages are used only to exercise geometry/render logic; they are
// NOT real manga images and do not replace Real Image Validation (R-01..R-04).
import test from 'node:test';
import assert from 'node:assert/strict';
import { pointInPolygon } from '../public/clean-engine.js';
import { CLEAN_STATUS, deleteCleaningBox, deleteTextBox, addTextBox } from '../public/page-model.js';
import { loadApp } from './helpers/load-app.mjs';
import { buildSynthetic, makeRegion, copyCanvas, diffPixels, hashCanvas } from './helpers/synthetic.mjs';

const app = await loadApp();

const SPEC = {
  W: 240, H: 180,
  shape: { kind: 'ellipse', cx: 120, cy: 85, rx: 92, ry: 62 },
  borderW: 4,
  text: [[70, 62, 100, 10], [62, 80, 116, 10], [84, 98, 72, 10]],
};

function resetState() {
  app.state.pages = [];
  app.state.currentId = null;
  app.state.selectedId = null;
  app.state.activeTab = 'boxes';
  app.state.showOriginal = false;
  app.state.style.autoTrim = false;
  app.state.clean.mode = 'auto';
  app.state.clean.strength = 50;
  app.state.style.boxTouched = false;
}

function makePage(id = 'page-1') {
  const { canvas: src, inner } = buildSynthetic(SPEC);
  const r = makeRegion({ id: 'r-' + id, shape: inner, artBg: true, color: '#141414', translation: 'ข้อความทดสอบ' });
  const page = {
    id, name: id, width: SPEC.W, height: SPEC.H,
    img: src, imgClean: null, regions: [r], cleans: [],
    status: 'done', cleanHistory: [],
  };
  app.ensurePageModel(page);
  app.state.pages = [page];
  app.state.currentId = id;
  return { page, r, src, inner };
}

test('[I-01] Persistent Cleaning Layer: built once, cached, and text edits do not recompute it', () => {
  resetState();
  const { page, r, src } = makePage('i01');
  const origHash = hashCanvas(src);

  const layer = app.ensureCleaningLayer(page);
  assert.ok(layer, 'cleaning layer must be created');
  const cb = page.cleaningBoxes.find((b) => b.legacyRegionId === r.id);
  assert.ok(cb);
  assert.equal(cb.status, CLEAN_STATUS.APPLIED, 'a box with changed pixels must be Applied');
  assert.ok(cb.result && cb.result.verified === true, 'Applied requires a real verified result');

  // Pixels changed only inside the Safe Interior; original image untouched.
  const changed = diffPixels(src, layer);
  assert.ok(changed.length > 0, 'cleaning layer must contain cleaned pixels');
  const safety = app.evaluateCleanSafety(r, SPEC.W, SPEC.H);
  assert.equal(safety.status, 'verified');
  for (const [x, y] of changed) {
    assert.equal(pointInPolygon(x + 0.5, y + 0.5, safety.safePoly), true, `changed ${x},${y} outside Safe Interior`);
  }
  assert.equal(hashCanvas(src), origHash, 'original image was modified by cleaning layer');

  // Text edit: same layer object, same cache key, no recompute.
  const keyBefore = page._cleaningLayerKey;
  r.translation = 'ข้อความใหม่';
  r.fontSize = 20;
  r.color = '#0033ff';
  const layer2 = app.ensureCleaningLayer(page);
  assert.equal(layer2, layer, 'text edit must reuse the cached cleaning layer');
  assert.equal(page._cleaningLayerKey, keyBefore, 'text edit must not change the cleaning key');
  assert.equal(diffPixels(layer, layer2).length, 0);

  // Cleaning change: new layer is built (geometry change is in the key).
  app.updateCleaningBox(page, cb.id, { geometry: { x: cb.box.x + 4, y: cb.box.y + 4, w: cb.box.w, h: cb.box.h } });
  const layer3 = app.ensureCleaningLayer(page);
  assert.notEqual(layer3, layer, 'cleaning geometry change must rebuild the layer');
  assert.notEqual(page._cleaningLayerKey, keyBefore);
  assert.equal(hashCanvas(src), origHash, 'original image must stay untouched after rebuild');
});

test('[I-02] Undo Text never undoes Cleaning; Undo Cleaning never changes Text', () => {
  resetState();
  const { page, r } = makePage('i02');
  app.ensureCleaningLayer(page);
  app.commitHistory(page); // baseline (layer already applied)
  const cb = page.cleaningBoxes.find((b) => b.legacyRegionId === r.id);

  // 1) text edit + commit
  r.translation = 'ข้อความแก้ไข';
  app.commitHistory(page);
  assert.equal(page.textHistory.undo.length, 2);
  assert.equal(page.cleaningHistory.undo.length, 1, 'text edit must not push a cleaning state');
  app.undoText(page);
  assert.equal(page.regions[0].translation, 'ข้อความทดสอบ');
  assert.equal(page.cleaningBoxes.find((b) => b.legacyRegionId === r.id).box.x, cb.box.x);
  app.redoText(page);
  assert.equal(page.regions[0].translation, 'ข้อความแก้ไข');

  // 2) cleaning geometry edit + commit
  const cleanXBefore = cb.box.x;
  app.updateCleaningBox(page, cb.id, { geometry: { x: cleanXBefore + 5, y: cb.box.y, w: cb.box.w, h: cb.box.h } });
  app.commitHistory(page);
  assert.equal(page.textHistory.undo.length, 3, 'cleaning edit must not change text state');
  assert.equal(page.cleaningHistory.undo.length, 2);
  app.undoCleaning(page);
  assert.equal(page.cleaningBoxes.find((b) => b.legacyRegionId === r.id).box.x, cleanXBefore);
  assert.equal(page.regions[0].translation, 'ข้อความแก้ไข', 'Undo Cleaning must keep text');
  app.redoCleaning(page);
  assert.equal(page.cleaningBoxes.find((b) => b.legacyRegionId === r.id).box.x, cleanXBefore + 5);
  assert.equal(page.regions[0].translation, 'ข้อความแก้ไข');

  // 3) Text Box CRUD does not touch cleaning boxes; Cleaning Box delete does not touch text.
  const tb = addTextBox(page, { x: 1, y: 2, w: 30, h: 20 }, { content: 'temp' });
  assert.equal(deleteTextBox(page, tb.id), true);
  assert.ok(page.cleaningBoxes.length >= 1, 'deleting TextBox must keep CleaningBox');
  const cleanCount = page.cleaningBoxes.length;
  assert.equal(deleteCleaningBox(page, cb.id), true);
  assert.equal(page.cleaningBoxes.length, cleanCount - 1);
  assert.equal(page.regions.length, 1, 'deleting CleaningBox must keep the text region');
  assert.equal(page.regions[0].translation, 'ข้อความแก้ไข');
});

test('[I-03] Revert/delete Cleaning Box keeps text and restores the render to the original artwork', () => {
  resetState();
  const { page, r, src } = makePage('i03');
  const origHash = hashCanvas(src);
  const layer = app.ensureCleaningLayer(page);
  assert.ok(diffPixels(src, layer).length > 0);
  const cb = page.cleaningBoxes.find((b) => b.legacyRegionId === r.id);
  assert.equal(deleteCleaningBox(page, cb.id), true);
  page._cleaningLayerKey = null;
  const layerAfter = app.ensureCleaningLayer(page);
  assert.equal(layerAfter, null, 'no boxes/cleans => no cleaning layer');
  assert.equal(page.regions.length, 1);
  assert.equal(page.regions[0].translation, 'ข้อความทดสอบ');
  // Export path falls back to the untouched original.
  const out = app.renderPageCanvas(page, { text: false });
  assert.equal(out.width, SPEC.W);
  assert.equal(out.height, SPEC.H);
  assert.equal(diffPixels(src, out).length, 0, 'export without cleaning must equal the original page');
  assert.equal(hashCanvas(page.img), origHash, 'original page still untouched');
});

test('[I-04] Export render pipeline: dimensions, cleaning layer applied, no recompute on text edit, undo/redo', () => {
  resetState();
  const { page, r, src } = makePage('i04');
  app.ensureCleaningLayer(page);
  app.commitHistory(page);
  const layer = page.cleaningLayer;
  assert.ok(layer);

  // Cleaning-only export canvas = persistent layer pixels.
  const cleanedExport = app.renderPageCanvas(page, { text: false });
  assert.equal(cleanedExport.width, SPEC.W, 'export width must equal the original');
  assert.equal(cleanedExport.height, SPEC.H, 'export height must equal the original');
  assert.equal(diffPixels(layer, cleanedExport).length, 0, 'cleaning-only export must match the persistent layer');
  assert.ok(diffPixels(src, cleanedExport).length > 0, 'cleaned export must include cleaning');

  // Full export (with text layout code path) runs and keeps the same cleaned base.
  const fullExport = app.renderPageCanvas(page, { text: true });
  assert.equal(fullExport.width, SPEC.W);
  assert.equal(fullExport.height, SPEC.H);
  const fullData = fullExport.getContext('2d').getImageData(0, 0, SPEC.W, SPEC.H).data;
  assert.ok(fullData.length === SPEC.W * SPEC.H * 4);
  assert.ok(fullData[3] > 0, 'exported canvas must have alpha');

  // Text edit does not change the cleaning-only export.
  r.translation = 'ข้อความอีกแบบ';
  app.commitHistory(page);
  const afterTextEdit = app.renderPageCanvas(page, { text: false });
  assert.equal(diffPixels(cleanedExport, afterTextEdit).length, 0, 'text edit must not change the cleaning export');

  // Cleaning change + Undo Cleaning restores the original export pixels.
  const cb = page.cleaningBoxes.find((b) => b.legacyRegionId === r.id);
  r.place = 'none'; // what the existing place selector does
  app.updateCleaningBox(page, cb.id, { settings: { place: 'none' } });
  page._cleaningLayerKey = null;
  app.commitHistory(page);
  const disabledExport = app.renderPageCanvas(page, { text: false });
  assert.equal(diffPixels(src, disabledExport).length, 0, 'place:none must export the original artwork');

  app.undoCleaning(page);
  const restoredExport = app.renderPageCanvas(page, { text: false });
  assert.equal(diffPixels(restoredExport, cleanedExport).length, 0, 'export after Undo Cleaning must match the pre-change export');
  assert.equal(page.regions[0].translation, 'ข้อความอีกแบบ', 'Undo Cleaning must not change text');
  assert.equal(hashCanvas(page.img), hashCanvas(src), 'original image unchanged through the whole flow');
});

test('[I-05] Page isolation and multiple boxes: histories and cleaning stay per page', () => {
  resetState();
  const a = makePage('A');
  // second page with its own synthetic source
  const { canvas: srcB, inner: innerB } = buildSynthetic(SPEC);
  const rB = makeRegion({ id: 'r-B', shape: innerB, artBg: true, color: '#141414', translation: 'หน้า B' });
  const pageB = {
    id: 'B', name: 'B', width: SPEC.W, height: SPEC.H, img: srcB, imgClean: null,
    regions: [rB], cleans: [], status: 'done', cleanHistory: [],
    cleaningHistory: [], textHistory: [],
  };
  app.ensurePageModel(pageB);
  app.state.pages = [a.page, pageB];

  app.ensureCleaningLayer(a.page);
  app.ensureCleaningLayer(pageB);
  app.commitHistory(a.page);
  app.commitHistory(pageB);
  a.r.translation = 'แก้ A';
  app.commitHistory(a.page);
  rB.translation = 'แก้ B';
  app.commitHistory(pageB);
  assert.equal(a.page.textHistory.undo.length, 2);
  assert.equal(pageB.textHistory.undo.length, 2);

  app.undoText(a.page);
  assert.equal(a.page.regions[0].translation, 'ข้อความทดสอบ');
  assert.equal(pageB.regions[0].translation, 'แก้ B', 'undo on page A must not touch page B');
  assert.equal(a.page.cleaningHistory.undo.length, 1);
  assert.equal(pageB.cleaningHistory.undo.length, 1, 'text edit must not push a cleaning state');

  // Multiple cleaning boxes on page A: two manual boxes + one region box.
  a.page.cleans.push({ id: 'm1', box: { x: 16, y: 16, w: 30, h: 12 } });
  a.page.cleans.push({ id: 'm2', box: { x: 190, y: 16, w: 30, h: 12 } });
  app.ensurePageModel(a.page);
  a.page._cleaningLayerKey = null;
  const layer = app.ensureCleaningLayer(a.page);
  assert.ok(layer);
  const manualBoxes = a.page.cleaningBoxes.filter((b) => b.kind === 'manual');
  assert.equal(manualBoxes.length, 2, 'each manual clean has its own CleaningBox');
  const regionBoxes = a.page.cleaningBoxes.filter((b) => b.kind === 'region');
  assert.equal(regionBoxes.length, 1);
  // Delete one cleaning box; the other boxes and the text remain.
  assert.equal(deleteCleaningBox(a.page, manualBoxes[0].id), true);
  assert.equal(a.page.cleaningBoxes.length, 2, 'one manual box deleted, the rest remain');
  assert.equal(a.page.regions.length, 1);
  assert.equal(a.page.cleans.length, 1, 'manual CleaningBox delete removes only its manual clean');
});
