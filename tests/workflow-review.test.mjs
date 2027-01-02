import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CLEAN_STATUS, QUALITY, approved, canRenderTextBox, registerResult, reviewResult,
  stageDraft, migratePageModel, updateCleaningBox, deleteCleaningBox,
  snapshotTextState, restoreTextState, snapshotCleaningState, restoreCleaningState,
  historyPush, historyUndo, historyRedo,
} from '../public/page-model.js';

function fixture(id = 'page') {
  const regions = ['a', 'b'].map((key, i) => ({
    id: key, translation: 'ร่าง', original: '原', visible: true, fontSize: 19,
    box: { x: 20 + 80 * i, y: 10, w: 60, h: 50 },
  }));
  const p = { id, regions, width: 200, height: 150 };
  stageDraft(p, regions);
  return p;
}

function apply(p, b = p.cleaningBoxes[0]) {
  b.pendingApply = false;
  b.status = CLEAN_STATUS.APPLIED;
  registerResult(p, b, 123, 'auto', 50);
  return b;
}

function approve(p, b = apply(p)) {
  assert.ok(reviewResult(p, b, QUALITY.APPROVED, b.result.revision));
  return b;
}

test('WF-U01 OCR draft retains metadata and migrates once', () => {
  const p = fixture();
  migratePageModel(p);
  assert.equal(p.cleaningBoxes.length, 2);
  assert.equal(p.textBoxes.length, 2);
  assert.equal(p.textBoxes[0].content, 'ร่าง');
  assert.equal(p.textBoxes[0].translationStatus, 'translated');
  assert.equal(p.textBoxes[0].ocrStatus, 'detected');
  assert.equal(p.cleaningBoxes[0].pendingApply, true);
  assert.equal(p.cleaningBoxes[0].quality, 'unreviewed');
  assert.equal(canRenderTextBox(p, p.regions[0]), true);
  p._autoCleanPending = new Set([p.regions[0].id]);
  assert.equal(canRenderTextBox(p, p.regions[0]), false);
  assert.equal(canRenderTextBox(p, p.regions[1]), true);
});

for (const status of ['pending', 'processing', 'blocked', 'error', 'reverted']) {
  test('WF-U02-' + status + ' allows text but denies invalid review', () => {
    const p = fixture(), b = approve(p);
    if (status === 'reverted') b.reverted = true;
    else b.status = status;
    assert.equal(canRenderTextBox(p, p.regions[0]), true);
    assert.equal(reviewResult(p, b, QUALITY.APPROVED, b.result.revision), false);
    assert.equal(p.regions[0].translation, 'ร่าง');
  });
}

test('WF-U03 unreviewed, rejection, revoke and revision mismatch fail closed', () => {
  const p = fixture(), b = apply(p), r = p.regions[0];
  const rev = b.result.revision;
  assert.equal(b.quality, 'needs-review');
  assert.equal(canRenderTextBox(p, r), true);
  assert.equal(reviewResult(p, b, QUALITY.VERIFIED, rev), false);
  approve(p, b);
  assert.equal(canRenderTextBox(p, r), true);
  assert.equal(canRenderTextBox(p, p.textBoxes[0]), true);
  p._maskBusy = true;
  assert.equal(canRenderTextBox(p, r), true);
  assert.equal(reviewResult(p, b, QUALITY.APPROVED, rev), false);
  p._maskBusy = false;
  assert.equal(canRenderTextBox(p, r, false), false);
  for (const action of [QUALITY.REVIEW, QUALITY.REJECTED]) {
    assert.ok(reviewResult(p, b, action, rev));
    assert.equal(canRenderTextBox(p, r), true);
  }
  assert.equal(reviewResult(p, b, QUALITY.APPROVED, rev), false);
  assert.ok(reviewResult(p, b, QUALITY.REVIEW, rev));
  approve(p, b);
  registerResult(p, b, 456, 'auto', 50);
  assert.equal(b.quality, 'stale');
  assert.equal(reviewResult(p, b, QUALITY.APPROVED, rev), false);
  assert.equal(approved(p, b), false);
  approve(p, b);
  b.result.revision = 'replacement';
  assert.equal(canRenderTextBox(p, r), true);
});

test('WF-U04 shared owner, many dependencies, missing link and page isolation', () => {
  const p = fixture(), [a, b] = p.cleaningBoxes, [r, s] = p.regions;
  approve(p);
  assert.equal(canRenderTextBox(p, s), true);
  s.cleaningIds = [a.id];
  assert.ok(canRenderTextBox(p, s));
  s.cleaningIds = [a.id, b.id];
  assert.equal(canRenderTextBox(p, s), true);
  approve(p, apply(p, b));
  assert.ok(canRenderTextBox(p, s));
  const q = fixture('other');
  q.cleaningBoxes = p.cleaningBoxes;
  assert.equal(canRenderTextBox(q, p.regions[0]), false);
  q.regions[0].draftPageId = p.id;
  assert.equal(canRenderTextBox(q, q.regions[0]), false);
  deleteCleaningBox(p, a.id);
  migratePageModel(p);
  assert.equal(canRenderTextBox(p, r), true);
  assert.equal(canRenderTextBox(p, s), true);
  assert.equal(p.cleaningBoxes.length, 1);
});

test('WF-U05 explicit exemption, legacy status and text-only history', () => {
  const p = fixture(), r = p.regions[0], b = p.cleaningBoxes[0];
  delete b.quality;
  b.result = { verified: true };
  migratePageModel(p);
  assert.equal(b.quality, 'needs-review');
  r.independent = true;
  assert.equal(canRenderTextBox(p, r), true);
  const before = snapshotTextState(p);
  r.confirmedFree = true;
  assert.ok(canRenderTextBox(p, r));
  restoreTextState(p, before);
  assert.equal(canRenderTextBox(p, r), true);
  r.source = 'manual';
  assert.ok(canRenderTextBox(p, r));
  r.visible = false;
  assert.equal(canRenderTextBox(p, r), false);
  r.visible = true;
  r.box.w = 0;
  assert.equal(canRenderTextBox(p, r), false);
  r.box.w = 60;
  r.translation = '';
  assert.equal(canRenderTextBox(p, r), false);
});

test('WF-U06 changing geometry cannot carry approval, exact rollback restores it', () => {
  const p = fixture(), b = approve(p), r = p.regions[0];
  const old = snapshotCleaningState(p);
  b.box.x++;
  assert.equal(canRenderTextBox(p, r), true);
  updateCleaningBox(p, b.id, { geometry: b.box, resetResult: true, pendingApply: true });
  assert.equal(b.quality, 'stale');
  assert.equal(b.previousResult.revision, old.cleaningBoxes[0].result.revision);
  r.translation = 'ร่างใหม่';
  restoreCleaningState(p, old);
  assert.ok(canRenderTextBox(p, r));
  assert.equal(r.translation, 'ร่างใหม่');
  assert.equal(r.fontSize, 19);
});

test('WF-U07 repeated cleaning undo and redo preserve text edits and identity', () => {
  const p = fixture(), b = apply(p), r = p.regions[0];
  const h = p.cleaningHistory;
  historyPush(h, snapshotCleaningState(p));
  approve(p, b);
  historyPush(h, snapshotCleaningState(p));
  r.translation = 'ไม่เปลี่ยน';
  for (let i = 0; i < 2; i++) {
    restoreCleaningState(p, historyUndo(h, snapshotCleaningState(p)));
    assert.equal(canRenderTextBox(p, r), true);
    restoreCleaningState(p, historyRedo(h, snapshotCleaningState(p)));
    assert.ok(canRenderTextBox(p, r));
    assert.equal(p.cleaningBoxes[0].approval, b.result.revision);
    assert.equal(r.translation, 'ไม่เปลี่ยน');
  }
});
