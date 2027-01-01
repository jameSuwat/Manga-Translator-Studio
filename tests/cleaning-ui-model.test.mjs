// Phase 5.0.19 — Node unit/integration regression tests for the new Cleaning Box
// geometry safety, pending-apply lifecycle and snapshot fields.
// Synthetic pages only (not real manga images).
import test from 'node:test';
import assert from 'node:assert/strict';
import { CLEAN_STATUS, sanitizeGeometry, sanitizePolygon, createCleaningBox, updateCleaningBox, snapshotCleaningState, restoreCleaningState } from '../public/page-model.js';
import { loadApp } from './helpers/load-app.mjs';
import { buildSynthetic, makeRegion, diffPixels } from './helpers/synthetic.mjs';

const app = await loadApp();

const SPEC = {
  W: 240, H: 180,
  shape: { kind: 'ellipse', cx: 120, cy: 85, rx: 92, ry: 62 },
  borderW: 4,
  text: [[70, 62, 100, 10], [62, 80, 116, 10], [84, 98, 72, 10]],
};

function reset() {
  app.state.pages = [];
  app.state.currentId = null;
  app.state.selectedId = null;
  app.state.selectedCleanId = null;
  app.state.editorMode = 'text';
  app.state.cleanMode = false;
  app.state.activeTab = 'boxes';
  app.state.showOriginal = false;
  app.state.style.autoTrim = false;
  app.state.clean.mode = 'auto';
  app.state.clean.strength = 50;
  app.state.style.boxTouched = false;
}

function makePage(id = 'p1') {
  const { canvas: src, inner } = buildSynthetic(SPEC);
  const r = makeRegion({ id: 'r-' + id, shape: inner, artBg: true, color: '#141414', translation: 'ข้อความทดสอบ' });
  const page = {
    id, name: id, width: SPEC.W, height: SPEC.H, img: src, imgClean: null, regions: [r], cleans: [],
    status: 'done', cleanHistory: [],
  };
  app.ensurePageModel(page);
  app.state.pages = [page];
  app.state.currentId = id;
  return { page, r, src };
}

test('[P-01] Geometry safety: sanitizeGeometry and sanitizePolygon reject invalid input', () => {
  assert.deepEqual(sanitizeGeometry({ x: -10, y: -5, w: 500, h: 500 }, 100, 80, 6), { x: 0, y: 0, w: 100, h: 80 });
  assert.deepEqual(sanitizeGeometry({ x: 10, y: 10, w: 0, h: 0 }, 100, 80, 6), { x: 10, y: 10, w: 6, h: 6 });
  assert.equal(sanitizeGeometry({ x: NaN, y: 0, w: 10, h: 10 }, 100, 80), null);
  assert.equal(sanitizeGeometry({ x: 0, y: 0, w: Infinity, h: 10 }, 100, 80), null);
  assert.equal(sanitizeGeometry({ x: 0, y: 0, w: 10, h: 10 }, 0, 0), null);
  // clamping a too-large box never leaves the page
  const g = sanitizeGeometry({ x: 95, y: 75, w: 500, h: 500 }, 100, 80);
  assert.ok(g.x >= 0 && g.y >= 0 && g.x + g.w <= 100 && g.y + g.h <= 80);
  assert.equal(sanitizePolygon([[0, 0], [10, 0]], 100, 80), null);
  assert.equal(sanitizePolygon([[0, 0], [10, 0], [10, 10], [0, 10], [200, 5]], 100, 80), null);
  assert.equal(sanitizePolygon([[0, 0], [10, 0], [5, 0]], 100, 80), null, 'zero area rejected');
  assert.deepEqual(sanitizePolygon([[0, 0], [10, 0], [10, 10], [0, 10]], 100, 80), [[0, 0], [10, 0], [10, 10], [0, 10]]);
});

test('[P-02] pendingApply / reverted boxes are skipped by the cleaning layer until Apply', () => {
  reset();
  // Manual-only page (no regions): the manual CleaningBox is the only cleaner.
  const { canvas: src } = buildSynthetic(SPEC);
  const page = {
    id: 'p2', name: 'p2', width: SPEC.W, height: SPEC.H, img: src, imgClean: null,
    regions: [], cleans: [{ id: 'm1', box: { x: 68, y: 60, w: 104, h: 14 } }], status: 'idle', cleanHistory: [],
  };
  app.state.pages = [page];
  app.state.currentId = 'p2';
  app.state.selectedCleanId = null;
  app.ensurePageModel(page);
  const cb = page.cleaningBoxes.find((b) => b.kind === 'manual');
  assert.ok(cb);
  page._cleaningLayerKey = null;
  const layer1 = app.ensureCleaningLayer(page);
  assert.ok(layer1, 'manual box cleans by default');
  assert.equal(cb.status, CLEAN_STATUS.APPLIED);

  // Geometry edited: old result cleared, box pending, layer skips it.
  updateCleaningBox(page, cb.id, {
    geometry: { x: 60, y: 78, w: 120, h: 14 }, resetResult: true, reverted: false,
    pendingApply: true, status: CLEAN_STATUS.PENDING, reasons: ['needs-apply'],
  });
  page._cleaningLayerKey = null;
  page.cleaningLayer = null;
  const layer2 = app.ensureCleaningLayer(page);
  assert.equal(layer2, null, 'pendingApply box must not be cleaned until Apply');
  assert.equal(cb.pendingApply, true);
  assert.equal(cb.status, CLEAN_STATUS.PENDING);
  assert.equal(cb.result, null);

  // Apply (clear pendingApply): layer cleans again.
  updateCleaningBox(page, cb.id, { pendingApply: false, reverted: false, resetResult: true, status: CLEAN_STATUS.PENDING, reasons: [] });
  page._cleaningLayerKey = null;
  page.cleaningLayer = null;
  const layer3 = app.ensureCleaningLayer(page);
  assert.ok(layer3, 'applied box cleans again');
  assert.equal(cb.status, CLEAN_STATUS.APPLIED);

  // Revert: skipped again.
  updateCleaningBox(page, cb.id, { reverted: true, pendingApply: false, resetResult: true, status: CLEAN_STATUS.PENDING, reasons: ['reverted'] });
  page._cleaningLayerKey = null;
  page.cleaningLayer = null;
  const layer4 = app.ensureCleaningLayer(page);
  assert.equal(layer4, null, 'reverted box must be skipped');
  assert.equal(cb.status, CLEAN_STATUS.PENDING);
  assert.ok(diffPixels(src, page.img).length === 0, 'original image untouched');
});

test('[P-03] Region box: polygon edit invalidates result and requires Apply; snapshot keeps flags', () => {
  reset();
  const { page, r, src } = makePage('p3');
  const layer = app.ensureCleaningLayer(page);
  assert.ok(layer);
  const cb = page.cleaningBoxes.find((b) => b.legacyRegionId === r.id);
  assert.equal(cb.status, CLEAN_STATUS.APPLIED);
  assert.ok(cb.result && cb.result.patch, 'applied box keeps its patch result');

  // Polygon edit like the UI does.
  updateCleaningBox(page, cb.id, {
    polygon: [[40, 40], [200, 40], [200, 120], [40, 120]], shapeFrac: null,
    resetResult: true, reverted: false, pendingApply: true, status: CLEAN_STATUS.PENDING, reasons: ['needs-apply'],
  });
  assert.equal(cb.pendingApply, true);
  assert.equal(cb.result, null);
  page._cleaningLayerKey = null;
  page.cleaningLayer = null;
  const layerSkipped = app.ensureCleaningLayer(page);
  assert.equal(layerSkipped, null, 'edited polygon must not auto-apply');

  // Snapshot/restore keeps reverted + pendingApply fields.
  const snap = snapshotCleaningState(page);
  const restored = { ...page, cleaningBoxes: [] };
  restoreCleaningState(restored, snap);
  const rb = restored.cleaningBoxes.find((b) => b.id === cb.id);
  assert.equal(rb.pendingApply, true);
  assert.equal(rb.reverted, false);
  assert.equal(rb.polygon.length, 4);
  assert.equal(cb.status, CLEAN_STATUS.PENDING);
  assert.ok(diffPixels(src, page.img).length === 0);
});

test('[P-04] createCleaningBox defaults: reverted=false, pendingApply=false, status valid', () => {
  const b = createCleaningBox({ x: 1, y: 2, w: 30, h: 20 });
  assert.equal(b.reverted, false);
  assert.equal(b.pendingApply, false);
  assert.equal(b.status, CLEAN_STATUS.PENDING);
  assert.equal(b.geometry, b.box, 'geometry is the same object as box');
});
