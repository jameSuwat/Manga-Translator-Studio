// Phase 5.0.18 — unit tests for the separated Cleaning / Text page model.
// Pure module tests (public/page-model.js): data model separation, CRUD,
// migration, independent history, page isolation, memory-safe snapshots.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MODEL_VERSION, CLEAN_STATUS, TEXT_WRAPPING,
  createCleaningBox, createTextBox, addCleaningBox, updateCleaningBox, deleteCleaningBox,
  addTextBox, updateTextBox, deleteTextBox, migratePageModel,
  snapshotTextState, restoreTextState, snapshotCleaningState, restoreCleaningState,
  historyPush, historyUndo, historyRedo, historyCanUndo, historyCanRedo, createHistory,
  findCleaningBoxByRegion, findCleaningBoxByClean, cleaningSpecFor,
} from '../public/page-model.js';

function sampleRegion(id = 'r1', over = {}) {
  return {
    id,
    box: { x: 20, y: 20, w: 80, h: 60 },
    shape: [[20, 20], [100, 20], [100, 80], [20, 80]],
    shapeFrac: [[0, 0], [1, 0], [1, 1], [0, 1]],
    shapeStyle: 'auto',
    place: 'auto',
    original: 'ORIG',
    translation: 'แปลแล้ว',
    kind: 'speech',
    fill: '#ffffff',
    color: '#141414',
    color2: null,
    gradientAngle: 90,
    bold: true,
    italic: false,
    align: 'center',
    font: 'sans',
    fontPick: '',
    fontSize: null,
    outlineColor: null,
    glowColor: null,
    glow: false,
    parts: null,
    angle: 0,
    size: 1,
    offset: [500, 500],
    artBg: true,
    moved: false,
    visible: true,
    rot: 0,
    skewX: 0,
    skewY: 0,
    image: null,
    _img: null,
    opacity: null,
    ...over,
  };
}

test('[M-01] CleaningBox and TextBox are separate models (no shared required fields)', () => {
  const page = { id: 'p1', regions: [], cleans: [] };
  const cb = addCleaningBox(page, { x: 1, y: 2, w: 30, h: 40 }, { place: 'box', cleaningMode: 'auto', polygon: [[1, 2], [31, 2], [31, 42], [1, 42]] });
  const tb = addTextBox(page, { x: 5, y: 6, w: 20, h: 10 }, { content: 'สวัสดี', fontSize: 16, fontFamily: 'sans', color: '#112233' });
  assert.ok(cb && tb);
  assert.notEqual(cb.id, tb.id, 'IDs must be unique');
  assert.equal(cb.box, cb.geometry, 'geometry alias must point to the same box');
  assert.equal('content' in cb, false, 'CleaningBox must not require text content');
  assert.equal('mask' in tb, false, 'TextBox must not require a cleaning mask');
  assert.equal('polygon' in tb, false, 'TextBox must not require a cleaning polygon');
  assert.equal(tb.content, 'สวัสดี');
  assert.equal(tb.geometry.w, 20);
  assert.equal(cb.settings.place, 'box');
  assert.equal(cb.polygon.length, 4);
});

test('[M-02] CRUD separation: deleting a TextBox keeps CleaningBox/result, deleting a CleaningBox keeps TextBox', () => {
  const page = { id: 'p2', regions: [], cleans: [] };
  const cb = addCleaningBox(page, { x: 1, y: 2, w: 30, h: 40 }, { status: CLEAN_STATUS.APPLIED, result: { kind: 'manual' } });
  const tb = addTextBox(page, { x: 5, y: 6, w: 20, h: 10 }, { content: 'A' });
  assert.equal(deleteTextBox(page, tb.id), true);
  assert.equal(page.textBoxes.length, 0);
  assert.equal(page.cleaningBoxes.length, 1, 'deleting text must not delete cleaning');
  assert.equal(findCleaningBoxByRegion(page, 'missing'), null);

  const tb2 = addTextBox(page, { x: 5, y: 6, w: 20, h: 10 }, { content: 'B' });
  assert.equal(deleteCleaningBox(page, cb.id), true);
  assert.equal(page.cleaningBoxes.length, 0);
  assert.equal(page.textBoxes.length, 1, 'deleting cleaning must not delete text');
  assert.equal(page.textBoxes[0].content, 'B');
  assert.ok(tb2);
});

test('[M-03] updateCleaningBox geometry invalidates cached spec; updateTextBox keeps cleaning untouched', () => {
  const page = { id: 'p3', regions: [], cleans: [] };
  const cb = addCleaningBox(page, { x: 10, y: 10, w: 40, h: 40 });
  const spec1 = cleaningSpecFor(cb);
  assert.ok(spec1);
  assert.equal(spec1.box, cb.box);
  updateCleaningBox(page, cb.id, { geometry: { x: 20, y: 20, w: 40, h: 40 } });
  assert.equal(cb.box.x, 20);
  assert.equal(cb._spec, null, 'spec cache must be dropped on geometry change');
  const spec2 = cleaningSpecFor(cb);
  assert.notEqual(spec1, spec2);
  assert.equal(spec2.box.x, 20);
  assert.equal(cb.status, CLEAN_STATUS.PENDING, 'changed geometry needs a fresh clean');

  const tb = addTextBox(page, { x: 0, y: 0, w: 10, h: 10 }, { content: 'x' });
  updateTextBox(page, tb.id, { content: 'y', fontSize: 22, style: { bold: false } });
  assert.equal(tb.content, 'y');
  assert.equal(tb.fontSize, 22);
  assert.equal(tb.style.bold, false);
  assert.equal(cb.box.x, 20, 'text edit must not touch cleaning geometry');
  assert.equal(cb.status, CLEAN_STATUS.PENDING);
});

test('[M-04] migratePageModel: legacy Region/Clean data is preserved and migrated once (idempotent)', () => {
  const region = sampleRegion('r1');
  const clean = { id: 'c1', box: { x: 0, y: 0, w: 10, h: 10 } };
  const page = { id: 'p4', width: 200, height: 200, img: null, imgClean: null, regions: [region], cleans: [clean] };
  const rep = migratePageModel(page);
  assert.equal(rep.migrated, true);
  assert.equal(rep.textBoxes, 1);
  assert.equal(rep.cleaningBoxes, 2); // one region box + one manual clean box
  assert.equal(page._modelVersion, MODEL_VERSION);
  // legacy data untouched
  assert.equal(page.regions.length, 1);
  assert.equal(page.regions[0], region, 'legacy region object must stay intact');
  assert.equal(page.regions[0].translation, 'แปลแล้ว');
  assert.equal(page.cleans.length, 1);
  assert.equal(page.cleans[0], clean);
  // text box mirror fields
  const tb = page.textBoxes[0];
  assert.equal(tb.legacyRegionId, 'r1');
  assert.equal(tb.content, 'แปลแล้ว');
  assert.equal(tb.geometry.x, 20);
  // cleaning boxes
  const rbox = page.cleaningBoxes.find((b) => b.legacyRegionId === 'r1');
  assert.ok(rbox);
  assert.equal(rbox.polygon.length, 4);
  assert.equal(rbox.box.w, 80);
  assert.equal(rbox.status, CLEAN_STATUS.PENDING);
  const mbox = page.cleaningBoxes.find((b) => b.kind === 'manual');
  assert.ok(mbox);
  assert.equal(mbox.legacyCleanId, 'c1');
  assert.equal(findCleaningBoxByClean(page, 'c1'), mbox);
  // second run adds nothing
  const rep2 = migratePageModel(page);
  assert.equal(rep2.textBoxes, 0);
  assert.equal(rep2.cleaningBoxes, 0);
  assert.equal(rep2.migrated, false);
  assert.equal(page.textBoxes.length, 1);
  assert.equal(page.cleaningBoxes.length, 2);
});

test('[M-05] migratePageModel handles empty pages and partial legacy data without throwing', () => {
  const empty = { id: 'empty' };
  const rep = migratePageModel(empty);
  assert.equal(rep.migrated, true);
  assert.ok(Array.isArray(empty.regions));
  assert.ok(Array.isArray(empty.cleans));
  assert.ok(Array.isArray(empty.cleaningBoxes));
  assert.ok(Array.isArray(empty.textBoxes));
  assert.deepEqual(empty.cleaningHistory.undo, []);
  assert.deepEqual(empty.textHistory.undo, []);
  assert.equal(rep.cleaningBoxes, 0);
  // partial region missing text/style fields
  const partial = { id: 'partial', regions: [{ id: 'rp', box: { x: 1, y: 1, w: 10, h: 10 } }], cleans: [{}] };
  assert.doesNotThrow(() => migratePageModel(partial));
  assert.equal(partial.textBoxes.length, 1);
  assert.equal(partial.textBoxes[0].content, '');
  assert.equal(partial.cleaningBoxes.length, 1, 'empty legacy cleans entry is skipped');
  // missing property in history object
  const withHist = { id: 'h', cleaningHistory: { undo: [] }, textHistory: {} };
  assert.doesNotThrow(() => migratePageModel(withHist));
  assert.ok(Array.isArray(withHist.textHistory.undo));
  // non-object
  assert.doesNotThrow(() => migratePageModel(null));
});

test('[M-06] Independent histories: Undo Text does not change Cleaning; Undo Cleaning does not change Text', () => {
  const region = sampleRegion('r1');
  const page = { id: 'p6', width: 200, height: 200, img: null, imgClean: null, regions: [region], cleans: [] };
  migratePageModel(page);
  // baseline
  historyPush(page.textHistory, snapshotTextState(page), 40);
  historyPush(page.cleaningHistory, snapshotCleaningState(page), 25);

  // edit text only
  page.regions[0].translation = 'แก้ข้อความ';
  page.regions[0].color = '#ff0000';
  historyPush(page.textHistory, snapshotTextState(page), 40);
  // edit cleaning only
  const cb = page.cleaningBoxes.find((b) => b.legacyRegionId === 'r1');
  updateCleaningBox(page, cb.id, { geometry: { x: 30, y: 30, w: 80, h: 60 } });
  historyPush(page.cleaningHistory, snapshotCleaningState(page), 25);

  assert.equal(historyCanUndo(page.textHistory), true);
  assert.equal(historyCanUndo(page.cleaningHistory), true);

  // Undo Text: text goes back, cleaning stays at x=30
  const tTarget = historyUndo(page.textHistory, snapshotTextState(page));
  assert.ok(tTarget);
  restoreTextState(page, tTarget);
  assert.equal(page.regions[0].translation, 'แปลแล้ว');
  assert.equal(page.regions[0].color, '#141414');
  const cbAfterTextUndo = page.cleaningBoxes.find((b) => b.legacyRegionId === 'r1');
  assert.equal(cbAfterTextUndo.box.x, 30, 'Undo Text must not change cleaning geometry');

  // Undo Cleaning: cleaning goes back, text stays restored
  const cTarget = historyUndo(page.cleaningHistory, snapshotCleaningState(page));
  assert.ok(cTarget);
  restoreCleaningState(page, cTarget);
  const cbAfterCleanUndo = page.cleaningBoxes.find((b) => b.legacyRegionId === 'r1');
  assert.equal(cbAfterCleanUndo.box.x, 20, 'Undo Cleaning must restore cleaning geometry');
  assert.equal(page.regions[0].translation, 'แปลแล้ว');
  assert.equal(page.regions[0].color, '#141414');

  // Redo both
  const cRedo = historyRedo(page.cleaningHistory, snapshotCleaningState(page));
  assert.ok(cRedo);
  restoreCleaningState(page, cRedo);
  assert.equal(page.cleaningBoxes.find((b) => b.legacyRegionId === 'r1').box.x, 30);
  assert.equal(page.regions[0].translation, 'แปลแล้ว');
  const tRedo = historyRedo(page.textHistory, snapshotTextState(page));
  assert.ok(tRedo);
  restoreTextState(page, tRedo);
  assert.equal(page.regions[0].translation, 'แก้ข้อความ');
  assert.equal(page.regions[0].color, '#ff0000');
  assert.equal(page.cleaningBoxes.find((b) => b.legacyRegionId === 'r1').box.x, 30);
});

test('[M-07] Undo Cleaning keeps text boxes that were created after the clean', () => {
  const region = sampleRegion('r1');
  const page = { id: 'p7', width: 200, height: 200, img: null, imgClean: null, regions: [region], cleans: [] };
  migratePageModel(page);
  historyPush(page.textHistory, snapshotTextState(page), 40);
  historyPush(page.cleaningHistory, snapshotCleaningState(page), 25);
  // cleanup + push
  const cb = page.cleaningBoxes.find((b) => b.legacyRegionId === 'r1');
  updateCleaningBox(page, cb.id, { settings: { place: 'shape' } });
  historyPush(page.cleaningHistory, snapshotCleaningState(page), 25);
  // create a new text box and commit text
  const region2 = sampleRegion('r2', { translation: 'ข้อความใหม่' });
  page.regions.push(region2);
  historyPush(page.textHistory, snapshotTextState(page), 40);
  // Undo cleaning -> only cleaning restored
  const target = historyUndo(page.cleaningHistory, snapshotCleaningState(page));
  restoreCleaningState(page, target);
  assert.equal(page.regions.length, 2, 'Undo Cleaning must not delete text boxes');
  assert.equal(page.regions[1].translation, 'ข้อความใหม่');
  assert.equal(page.textBoxes.length, 2, 'Undo Cleaning must not delete TextBoxes');
  assert.equal(page.cleaningBoxes.find((b) => b.legacyRegionId === 'r1').settings.place, 'auto');
});

test('[M-08] Cleaning snapshots keep canvas references (no big canvas copies) and restore cached patches', () => {
  const page = { id: 'p8', regions: [], cleans: [] };
  const patchCanvas = { width: 4, height: 4, mark: 'patch' };
  const cb = addCleaningBox(page, { x: 1, y: 2, w: 30, h: 40 }, {
    status: CLEAN_STATUS.APPLIED,
    result: { patch: patchCanvas, modeKey: 'auto:50', rot: 0 },
  });
  cb._spec = { ...cleaningSpecFor(cb), _patch: patchCanvas, _patchModeKey: 'auto:50', _patchRot: 0 };
  const snap = snapshotCleaningState(page);
  assert.equal(snap.cleaningBoxes.length, 1);
  assert.equal(snap.cleaningBoxes[0]._patch, patchCanvas, 'patch canvas must be stored by reference');
  restoreCleaningState(page, snap);
  const restored = page.cleaningBoxes[0];
  assert.equal(restored.result.patch, patchCanvas);
  assert.equal(restored._spec._patch, patchCanvas, 'restored spec reuses the cached patch');
  assert.equal(restored.status, CLEAN_STATUS.APPLIED);
  assert.notEqual(restored.id, cb.id === restored.id ? 'x' : restored.id);
});

test('[M-09] History is bounded and never pushes past the limit; redo clears on new push', () => {
  const h = createHistory(3);
  for (let i = 0; i < 10; i++) historyPush(h, { i }, 3);
  assert.equal(h.undo.length, 3);
  assert.deepEqual(h.undo.map((x) => x.i), [7, 8, 9]);
  const cur = { i: 9 };
  const target = historyUndo(h, cur);
  assert.deepEqual(target, { i: 8 });
  assert.equal(historyCanRedo(h), true);
  historyPush(h, { i: 11 }, 3);
  assert.equal(historyCanRedo(h), false, 'new change clears redo');
  assert.equal(h.undo[h.undo.length - 1].i, 11);
});

test('[M-10] Page isolation: histories and boxes are per page', () => {
  const p1 = { id: 'pa', regions: [sampleRegion('a1')], cleans: [] };
  const p2 = { id: 'pb', regions: [sampleRegion('b1')], cleans: [] };
  migratePageModel(p1);
  migratePageModel(p2);
  assert.notEqual(p1.textHistory, p2.textHistory);
  assert.notEqual(p1.cleaningHistory, p2.cleaningHistory);
  historyPush(p1.textHistory, snapshotTextState(p1), 40);
  p1.regions[0].translation = 'เปลี่ยน A';
  historyPush(p1.textHistory, snapshotTextState(p1), 40);
  p2.regions[0].translation = 'เปลี่ยน B';
  historyPush(p2.textHistory, snapshotTextState(p2), 40);
  assert.equal(p1.textHistory.undo.length, 2);
  assert.equal(p2.textHistory.undo.length, 1);
  const t = historyUndo(p1.textHistory, snapshotTextState(p1));
  restoreTextState(p1, t);
  assert.equal(p1.regions[0].translation, 'แปลแล้ว');
  assert.equal(p2.regions[0].translation, 'เปลี่ยน B', 'undo on page A must not change page B');
  assert.equal(p1.cleaningBoxes.length, 1);
  assert.equal(p2.cleaningBoxes.length, 1);
});

test('[M-11] createCleaningBox/TextBox validation keeps status enum and safe defaults', () => {
  const cb = createCleaningBox({ x: NaN, y: 5, w: -3, h: 10 }, { status: 'bogus' });
  assert.deepEqual(cb.box, { x: 0, y: 5, w: 0, h: 10 });
  assert.equal(cb.status, CLEAN_STATUS.PENDING);
  assert.equal(cb.settings.place, 'auto');
  assert.equal(cb.settings.shapeStyle, 'auto');
  const tb = createTextBox({ x: 1, y: 2, w: 3, h: 4 });
  assert.equal(tb.content, '');
  assert.equal(tb.alignment, 'center');
  assert.equal(tb.wrapping, TEXT_WRAPPING.WRAP);
  assert.equal(tb.lineHeight, 1.3);
  assert.equal(tb.geometry, tb.box);
});
