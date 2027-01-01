// Phase 5.0.21 — Legacy page-level Mask audit (E2E steps 1..8).
// Applies per-box masks on Cleaning Box A and B, then a legacy page-level mask
// (Mask Editor opened from the Clean tab with no selected box), reverts A,
// checks B, runs Undo/Redo, exports PNG and checks the original image hash.
// The fixture is SYNTHETIC (three flat-colour text blocks), not a real page.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PNG } from 'pngjs';
import {
  boot, collectErrors, addTextBox, decodePng, FIXTURES,
} from './helpers.mjs';

const RESULTS_DIR = '.freebuff/phase5/e2e-results';
const W = 400;
const H = 300;
const BLOCK_A = { x: 70, y: 70, w: 120, h: 20 };
const BLOCK_B = { x: 240, y: 170, w: 100, h: 20 };
const BLOCK_C = { x: 90, y: 230, w: 120, h: 20 };
const BOX_A = { x: 55, y: 55, w: 150, h: 50 };
const BOX_B = { x: 225, y: 155, w: 130, h: 50 };

function makeFixture() {
  const png = new PNG({ width: W, height: H });
  const inRect = (x, y, r) => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const dark = inRect(x, y, BLOCK_A) || inRect(x, y, BLOCK_B) || inRect(x, y, BLOCK_C);
      png.data[i] = dark ? 16 : 255;
      png.data[i + 1] = dark ? 16 : 255;
      png.data[i + 2] = dark ? 16 : 255;
      png.data[i + 3] = 255;
    }
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mts-e2e-legacy-'));
  const file = path.join(dir, 'legacy-three-blocks.png');
  fs.writeFileSync(file, PNG.sync.write(png));
  return file;
}

async function setAutoTrimOff(page) {
  await page.click('[data-tab="style"]');
  const cb = page.locator('#styleAutoTrim');
  if (await cb.isChecked()) await page.locator('label.switch:has(#styleAutoTrim)').click();
  expect(await page.evaluate(() => window.__mts.state.style.autoTrim)).toBe(false);
  await page.click('[data-tab="clean"]');
}

async function exportPng(page, withText, saveAs = null) {
  await page.click('#downloadPageBtn');
  const chk = page.locator('#exportTextChk');
  if ((await chk.isChecked()) !== withText) await page.locator('.export-check').click();
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#exportPngBtn')]);
  const buf = fs.readFileSync(await download.path());
  if (saveAs) {
    fs.mkdirSync(RESULTS_DIR, { recursive: true });
    fs.writeFileSync(`${RESULTS_DIR}/${saveAs}`, buf);
  }
  return buf;
}

async function imageHash(page) {
  return page.evaluate(() => {
    const p = window.__mts.currentPage();
    const img = p.img;
    const c = document.createElement('canvas');
    c.width = img.naturalWidth || img.width;
    c.height = img.naturalHeight || img.height;
    const cx = c.getContext('2d', { willReadFrequently: true });
    cx.drawImage(img, 0, 0);
    const d = cx.getImageData(0, 0, c.width, c.height).data;
    let h = 2166136261;
    for (let i = 0; i < d.length; i++) { h ^= d[i]; h = Math.imul(h, 16777619) >>> 0; }
    return h.toString(16);
  });
}

function pix(img, x, y) {
  const i = (y * img.width + x) * 4;
  return [img.data[i], img.data[i + 1], img.data[i + 2], img.data[i + 3]];
}

function subHash(img, r) {
  let h = 2166136261;
  for (let y = r.y; y < r.y + r.h; y++) {
    for (let x = r.x; x < r.x + r.w; x++) {
      const i = (y * img.width + x) * 4;
      for (let k = 0; k < 4; k++) { h ^= img.data[i + k]; h = Math.imul(h, 16777619) >>> 0; }
    }
  }
  return h.toString(16);
}

async function seedRegionBoxes(page, list) {
  return page.evaluate((regions) => window.__mts.addFixtureRegions(regions.map((r, i) => ({
    id: r.id || `r-p21-${i}`, box: r.box, shape: null, shapeFrac: null, shapeStyle: 'auto', place: 'auto',
    original: '', translation: '', kind: 'speech', fill: '#ffffff', color: '#141414', color2: null,
    gradientAngle: 90, bold: true, italic: false, align: 'center', font: 'sans', fontPick: '',
    fontSize: 14, outlineColor: null, glowColor: null, glow: false, parts: null, angle: 0, size: 1,
    offset: [500, 500], artBg: false, moved: false, visible: true, rot: 0, skewX: 0, skewY: 0,
    image: null, _img: null, opacity: null,
  }))), list);
}

async function maskStroke(page, from, to) {
  const mb = await page.locator('#maskCanvas').boundingBox();
  const x = (v) => mb.x + (v / W) * mb.width;
  const y = (v) => mb.y + (v / H) * mb.height;
  await page.mouse.move(x(from[0]), y(from[1]));
  await page.mouse.down();
  await page.mouse.move(x(to[0]), y(to[1]), { steps: 8 });
  await page.mouse.up();
}

async function applyMask(page) {
  await page.click('#maskApplyBtn');
  await page.waitForFunction(() => {
    const b = document.querySelector('#maskApplyBtn');
    return b && !b.disabled && b.textContent === 'Apply Cleaning';
  }, null, { timeout: 30000 });
}

let legacyKeep = null;

async function boxState(page, id) {
  return page.evaluate((bid) => {
    const p = window.__mts.currentPage();
    const b = (p.cleaningBoxes || []).find((x) => x.id === bid);
    return b ? {
      status: b.status, reverted: Boolean(b.reverted), pendingApply: Boolean(b.pendingApply),
      kind: b.result ? b.result.kind : null, patchId: b.result && b.result.patch ? b.result.patch.id : null,
      owner: b.result ? b.result.owner || null : null,
    } : null;
  }, id);
}

test('E2E-53 LEGACY-01..08: legacy page-level mask keeps per-box ownership, revert, undo/redo, export and original image', async ({ page }) => {
  const errors = collectErrors(page);
  test.setTimeout(240_000);
  const fixture = makeFixture();
  await boot(page, [fixture]);
  await setAutoTrimOff(page);
  const origHash = await imageHash(page);
  const original = await decodePng(fs.readFileSync(fixture));

  await seedRegionBoxes(page, [
    { id: 'r-a', box: BOX_A },
    { id: 'r-b', box: BOX_B },
  ]);
  await page.click('#modeCleanBtn');
  const boxA = page.locator('.page-sheet.active .clean-box[data-id="clean-r-a"]');
  const boxB = page.locator('.page-sheet.active .clean-box[data-id="clean-r-b"]');
  await expect(boxA).toHaveCount(1);
  await expect(boxB).toHaveCount(1);

  // A text box exists before the legacy mask; it must survive every step.
  await addTextBox(page, 'ทดสอบเลกาซี');

  // Steps 1-2: Apply Mask on Cleaning Box A, then on Cleaning Box B.
  await page.click('#modeCleanBtn');
  await boxA.click({ position: { x: 8, y: 8 } });
  await page.click('#editCleanMaskBtn');
  await expect(page.locator('#maskModal')).toBeVisible();
  await maskStroke(page, [BLOCK_A.x + 2, BLOCK_A.y + 10], [BLOCK_A.x + BLOCK_A.w - 2, BLOCK_A.y + 10]);
  await applyMask(page);
  await page.click('#maskCloseBtn');
  const a0 = await boxState(page, 'clean-r-a');
  expect(a0.status).toBe('applied');
  expect(a0.kind).toBe('mask');
  expect(a0.owner).toBe('clean-r-a');

  await boxB.click({ position: { x: 8, y: 8 } });
  await page.click('#editCleanMaskBtn');
  await maskStroke(page, [BLOCK_B.x + 2, BLOCK_B.y + 10], [BLOCK_B.x + BLOCK_B.w - 2, BLOCK_B.y + 10]);
  await applyMask(page);
  await page.click('#maskCloseBtn');
  const b0 = await boxState(page, 'clean-r-b');
  expect(b0.status).toBe('applied');
  expect(b0.owner).toBe('clean-r-b');
  expect(b0.patchId).not.toBe(a0.patchId);

  const abPng = await decodePng(await exportPng(page, false, 'p21-legacy-ab.png'));
  const bHashBefore = subHash(abPng, BOX_B);
  expect(pix(abPng, BLOCK_A.x + 10, BLOCK_A.y + 10)).toEqual([255, 255, 255, 255]);
  expect(pix(abPng, BLOCK_B.x + 10, BLOCK_B.y + 10)).toEqual([255, 255, 255, 255]);
  expect(pix(abPng, BLOCK_C.x + 10, BLOCK_C.y + 10)).toEqual(pix(original, BLOCK_C.x + 10, BLOCK_C.y + 10));

  // Step 3: Legacy page-level Mask (opened from the Clean tab, no box target).
  await page.click('[data-tab="clean"]');
  await page.click('#openMaskBtn');
  await expect(page.locator('#maskModal')).toBeVisible();
  await maskStroke(page, [BLOCK_C.x + 2, BLOCK_C.y + 10], [BLOCK_C.x + BLOCK_C.w - 2, BLOCK_C.y + 10]);
  await applyMask(page);
  await page.click('#maskCloseBtn');
  await expect(page.locator('#maskModal')).toBeHidden();

  const legacyState = await page.evaluate(() => {
    const p = window.__mts.currentPage();
    const keep = p.regions.find((r) => String(r.translation || '').includes('ทดสอบเลกาซี'));
    return {
      imgClean: Boolean(p.imgClean),
      cleanHistory: (p.cleanHistory || []).length,
      regions: p.regions.length,
      keepId: keep ? keep.id : null,
      keepBox: keep ? { ...keep.box } : null,
    };
  });
  expect(legacyState.imgClean).toBe(true);
  expect(legacyState.cleanHistory).toBeGreaterThan(0);
  // Two seeded regions (A, B) + the added text box survive the legacy mask.
  expect(legacyState.regions).toBe(3);
  expect(legacyState.keepId).toBeTruthy();
  legacyKeep = legacyState;
  // Legacy mask never overwrites per-box ownership.
  const aAfterLegacy = await boxState(page, 'clean-r-a');
  const bAfterLegacy = await boxState(page, 'clean-r-b');
  expect(aAfterLegacy.patchId).toBe(a0.patchId);
  expect(bAfterLegacy.patchId).toBe(b0.patchId);
  expect(await imageHash(page)).toBe(origHash);

  const withLegacy = await decodePng(await exportPng(page, false, 'p21-legacy-applied.png'));
  expect(pix(withLegacy, BLOCK_A.x + 10, BLOCK_A.y + 10)).toEqual([255, 255, 255, 255]);
  expect(pix(withLegacy, BLOCK_B.x + 10, BLOCK_B.y + 10)).toEqual([255, 255, 255, 255]);
  // The legacy mask cleaned block C (dark text -> white background).
  expect(pix(withLegacy, BLOCK_C.x + 10, BLOCK_C.y + 10)).toEqual([255, 255, 255, 255]);
  expect(pix(withLegacy, BLOCK_C.x + 10, BLOCK_C.y + 10)).not.toEqual(pix(original, BLOCK_C.x + 10, BLOCK_C.y + 10));
  expect(subHash(withLegacy, BOX_B)).toBe(bHashBefore);

  // Step 4-5: Revert Cleaning Box A; B must stay byte-identical, legacy stays.
  await page.click('#modeCleanBtn');
  await boxA.click({ position: { x: 8, y: 8 } });
  await page.click('#revertSelectedCleanBtn');
  const aReverted = await boxState(page, 'clean-r-a');
  expect(aReverted.reverted).toBe(true);
  expect(aReverted.patchId).toBeNull();
  const bAfterRevert = await boxState(page, 'clean-r-b');
  expect(bAfterRevert.status).toBe('applied');
  expect(bAfterRevert.patchId).toBe(b0.patchId);

  const afterRevert = await decodePng(await exportPng(page, false, 'p21-legacy-revert-a.png'));
  expect(pix(afterRevert, BLOCK_A.x + 10, BLOCK_A.y + 10)).toEqual(pix(original, BLOCK_A.x + 10, BLOCK_A.y + 10));
  expect(pix(afterRevert, BLOCK_B.x + 10, BLOCK_B.y + 10)).toEqual([255, 255, 255, 255]);
  expect(subHash(afterRevert, BOX_B)).toBe(bHashBefore);
  // Legacy result is not lost by the per-box revert.
  expect(pix(afterRevert, BLOCK_C.x + 10, BLOCK_C.y + 10)).toEqual([255, 255, 255, 255]);

  // Step 6: Cleaning Undo/Redo (A only; legacy and B stay).
  await page.click('[data-tab="clean"]');
  await page.click('#cleanUndoBtn');
  const aUndo = await boxState(page, 'clean-r-a');
  expect(aUndo.reverted).toBe(false);
  expect(aUndo.status).toBe('applied');
  const afterUndo = await decodePng(await exportPng(page, false, 'p21-legacy-undo.png'));
  expect(pix(afterUndo, BLOCK_A.x + 10, BLOCK_A.y + 10)).toEqual([255, 255, 255, 255]);
  expect(subHash(afterUndo, BOX_B)).toBe(bHashBefore);
  expect(pix(afterUndo, BLOCK_C.x + 10, BLOCK_C.y + 10)).toEqual([255, 255, 255, 255]);

  await page.click('#cleanRedoBtn');
  const aRedo = await boxState(page, 'clean-r-a');
  expect(aRedo.reverted).toBe(true);
  const afterRedo = await decodePng(await exportPng(page, false, 'p21-legacy-redo.png'));
  expect(pix(afterRedo, BLOCK_A.x + 10, BLOCK_A.y + 10)).toEqual(pix(original, BLOCK_A.x + 10, BLOCK_A.y + 10));
  expect(subHash(afterRedo, BOX_B)).toBe(bHashBefore);
  expect(pix(afterRedo, BLOCK_C.x + 10, BLOCK_C.y + 10)).toEqual([255, 255, 255, 255]);
  const bFinal = await boxState(page, 'clean-r-b');
  expect(bFinal.patchId).toBe(b0.patchId);

  // Step 7-8: PNG export done above; original image hash unchanged.
  expect(await imageHash(page)).toBe(origHash);

  const textAfter = await page.evaluate((keepId) => {
    const p = window.__mts.currentPage();
    const keep = p.regions.find((r) => r.id === keepId);
    return { regions: p.regions.length, translation: keep ? keep.translation : '', box: keep ? { ...keep.box } : null };
  }, legacyKeep.keepId);
  expect(textAfter.regions).toBe(3);
  expect(textAfter.translation).toContain('ทดสอบเลกาซี');
  expect(textAfter.box).toEqual(legacyKeep.keepBox);
  expect(errors).toEqual([]);
});
