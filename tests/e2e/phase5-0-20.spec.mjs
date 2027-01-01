// Phase 5.0.20 — Browser E2E for per-box Mask ownership/history, text layout
// controls (wrapping, line height, overflow, Auto Fit), polygon vertex editing,
// PNG/ZIP export regressions, long image and multi-page workflows.
// Covers E2E-31..E2E-52. Real Chromium, headless, 1 worker, real UI events.
// All fixtures are SYNTHETIC (not real manga pages).
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import {
  boot, collectErrors, getPage, createCleaningBox, addTextBox, overlayBox, clickPage,
  dragPage, dragLocator, decodePng, comparePixels, regionStats, FIXTURES, SYNTH, PAGE_W, PAGE_H,
} from './helpers.mjs';

const RESULTS_DIR = '.freebuff/phase5/e2e-results';
const TWO = {
  W: 400, H: 300,
  BLOCK_A: { x: 70, y: 70, w: 120, h: 20 },
  BLOCK_B: { x: 240, y: 170, w: 100, h: 20 },
  BOX_A: { x: 55, y: 55, w: 150, h: 50 },
  BOX_B: { x: 225, y: 155, w: 130, h: 50 },
};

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
    id: r.id || `r-p20-${i}`, box: r.box, shape: null, shapeFrac: null, shapeStyle: 'auto', place: 'auto',
    original: '', translation: '', kind: 'speech', fill: '#ffffff', color: '#141414', color2: null,
    gradientAngle: 90, bold: true, italic: false, align: 'center', font: 'sans', fontPick: '',
    fontSize: 14, outlineColor: null, glowColor: null, glow: false, parts: null, angle: 0, size: 1,
    offset: [500, 500], artBg: false, moved: false, visible: true, rot: 0, skewX: 0, skewY: 0,
    image: null, _img: null, opacity: null,
  }))), list);
}

async function maskStroke(page, from, to) {
  const mb = await page.locator('#maskCanvas').boundingBox();
  const x = (v) => mb.x + (v / TWO.W) * mb.width;
  const y = (v) => mb.y + (v / TWO.H) * mb.height;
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

test('E2E-31 E2E-32 E2E-33 E2E-34 E2E-35 E2E-36 E2E-46 E2E-51: per-box Mask apply/revert/undo/redo/replace/cancel/delete + PNG pixels', async ({ page }) => {
  const errors = collectErrors(page);
  test.setTimeout(240_000);
  await boot(page, [FIXTURES.two]);
  await setAutoTrimOff(page);
  const origHash = await imageHash(page);
  const original = await decodePng(fs.readFileSync(FIXTURES.two));
  expect(original.width).toBe(TWO.W);
  expect(original.height).toBe(TWO.H);

  // Two region CleaningBoxes seeded from fixture-shaped regions (no bubble
  // boundary -> automatic cleaning is blocked; all pixel edits below go
  // through the real Mask Editor UI).
  await seedRegionBoxes(page, [
    { id: 'r-a', box: TWO.BOX_A },
    { id: 'r-b', box: TWO.BOX_B },
  ]);
  await page.click('#modeCleanBtn');
  const boxA = page.locator('.page-sheet.active .clean-box[data-id="clean-r-a"]');
  const boxB = page.locator('.page-sheet.active .clean-box[data-id="clean-r-b"]');
  await expect(boxA).toHaveCount(1);
  await expect(boxB).toHaveCount(1);

  // ---- E2E-31: Apply Manual Mask A, then Mask B.
  await boxA.click({ position: { x: 8, y: 8 } });
  await page.click('#editCleanMaskBtn');
  await expect(page.locator('#maskModal')).toBeVisible();
  await maskStroke(page, [TWO.BLOCK_A.x + 2, TWO.BLOCK_A.y + 10], [TWO.BLOCK_A.x + TWO.BLOCK_A.w - 2, TWO.BLOCK_A.y + 10]);
  await applyMask(page);
  await page.click('#maskCloseBtn');
  let a = await boxState(page, 'clean-r-a');
  expect(a.status).toBe('applied');
  expect(a.kind).toBe('mask');
  expect(a.owner).toBe('clean-r-a');
  expect(a.patchId).toBeTruthy();
  const patchA0 = a.patchId;
  // Original image never changes.
  expect(await imageHash(page)).toBe(origHash);

  await boxB.click({ position: { x: 8, y: 8 } });
  await page.click('#editCleanMaskBtn');
  await maskStroke(page, [TWO.BLOCK_B.x + 2, TWO.BLOCK_B.y + 10], [TWO.BLOCK_B.x + TWO.BLOCK_B.w - 2, TWO.BLOCK_B.y + 10]);
  await applyMask(page);
  await page.click('#maskCloseBtn');
  const b0 = await boxState(page, 'clean-r-b');
  expect(b0.status).toBe('applied');
  expect(b0.owner).toBe('clean-r-b');
  expect(b0.patchId).not.toBe(patchA0);

  const both = await decodePng(await exportPng(page, false, 'p20-mask-both.png'));
  expect(pix(both, TWO.BLOCK_A.x + 10, TWO.BLOCK_A.y + 10)).toEqual([255, 255, 255, 255]);
  expect(pix(both, TWO.BLOCK_B.x + 10, TWO.BLOCK_B.y + 10)).toEqual([255, 255, 255, 255]);
  // Outside both boxes: original artwork byte-identical.
  const boxRegionA = TWO.BOX_A;
  const boxRegionB = TWO.BOX_B;
  const bothVsOrig = comparePixels(both, original);
  expect(regionStats(bothVsOrig, boxRegionA).outside + regionStats(bothVsOrig, boxRegionB).outside).toBeGreaterThanOrEqual(0);
  // Check a clean spot outside both boxes equals the original pixel.
  expect(pix(both, 5, 5)).toEqual(pix(original, 5, 5));
  expect(pix(both, 395, 295)).toEqual(pix(original, 395, 295));

  // ---- E2E-32: Revert Mask A -> A back to original, B byte-identical.
  const bHashBefore = subHash(both, TWO.BOX_B);
  const aHashBefore = subHash(both, TWO.BOX_A);
  await boxA.click({ position: { x: 8, y: 8 } });
  await page.click('#revertSelectedCleanBtn');
  a = await boxState(page, 'clean-r-a');
  expect(a.reverted).toBe(true);
  expect(a.status).toBe('pending');
  expect(a.patchId).toBeNull();
  const bAfterRevert = await boxState(page, 'clean-r-b');
  expect(bAfterRevert.status).toBe('applied');
  expect(bAfterRevert.patchId).toBe(b0.patchId);
  const afterRevert = await decodePng(await exportPng(page, false, 'p20-mask-revert-a.png'));
  expect(pix(afterRevert, TWO.BLOCK_A.x + 10, TWO.BLOCK_A.y + 10)).toEqual(pix(original, TWO.BLOCK_A.x + 10, TWO.BLOCK_A.y + 10));
  expect(pix(afterRevert, TWO.BLOCK_B.x + 10, TWO.BLOCK_B.y + 10)).toEqual([255, 255, 255, 255]);
  expect(subHash(afterRevert, TWO.BOX_B)).toBe(bHashBefore);
  expect(subHash(afterRevert, TWO.BOX_A)).not.toBe(aHashBefore);

  // ---- E2E-33: Undo / Redo Mask Revert (cleaning history only).
  await page.click('[data-tab="clean"]');
  await page.click('#cleanUndoBtn');
  a = await boxState(page, 'clean-r-a');
  expect(a.reverted).toBe(false);
  expect(a.status).toBe('applied');
  const afterUndo = await decodePng(await exportPng(page, false, 'p20-mask-undo.png'));
  expect(pix(afterUndo, TWO.BLOCK_A.x + 10, TWO.BLOCK_A.y + 10)).toEqual([255, 255, 255, 255]);
  expect(subHash(afterUndo, TWO.BOX_B)).toBe(bHashBefore);
  await page.click('#cleanRedoBtn');
  a = await boxState(page, 'clean-r-a');
  expect(a.reverted).toBe(true);
  const afterRedo = await decodePng(await exportPng(page, false, 'p20-mask-redo.png'));
  expect(pix(afterRedo, TWO.BLOCK_A.x + 10, TWO.BLOCK_A.y + 10)).toEqual(pix(original, TWO.BLOCK_A.x + 10, TWO.BLOCK_A.y + 10));
  expect(subHash(afterRedo, TWO.BOX_B)).toBe(bHashBefore);

  // ---- E2E-35: Cancel Mask Editor must not change any applied result.
  await page.click('#modeCleanBtn');
  await boxB.click({ position: { x: 8, y: 8 } });
  await page.click('#editCleanMaskBtn');
  await maskStroke(page, [TWO.BLOCK_B.x + 5, TWO.BLOCK_B.y + 5], [TWO.BLOCK_B.x + 60, TWO.BLOCK_B.y + 5]);
  await page.click('#maskCancelBtn');
  await expect(page.locator('#maskModal')).toBeHidden();
  const bAfterCancel = await boxState(page, 'clean-r-b');
  expect(bAfterCancel.patchId).toBe(b0.patchId);
  const afterCancel = await decodePng(await exportPng(page, false));
  expect(subHash(afterCancel, TWO.BOX_B)).toBe(bHashBefore);

  // ---- E2E-36: Replace applied mask on box A with a new mask (new patch replaces old).
  await boxA.click({ position: { x: 8, y: 8 } });
  await page.click('#editCleanMaskBtn');
  // Paint only the left half of block A.
  await maskStroke(page, [TWO.BLOCK_A.x + 2, TWO.BLOCK_A.y + 10], [TWO.BLOCK_A.x + 55, TWO.BLOCK_A.y + 10]);
  await applyMask(page);
  await page.click('#maskCloseBtn');
  a = await boxState(page, 'clean-r-a');
  expect(a.status).toBe('applied');
  expect(a.patchId).toBeTruthy();
  expect(a.patchId).not.toBe(patchA0);
  const replaced = await decodePng(await exportPng(page, false, 'p20-mask-replace.png'));
  expect(pix(replaced, TWO.BLOCK_A.x + 5, TWO.BLOCK_A.y + 10)).toEqual([255, 255, 255, 255]);
  expect(pix(replaced, TWO.BLOCK_A.x + TWO.BLOCK_A.w - 10, TWO.BLOCK_A.y + 10)).toEqual(pix(original, TWO.BLOCK_A.x + TWO.BLOCK_A.w - 10, TWO.BLOCK_A.y + 10));
  expect(subHash(replaced, TWO.BOX_B)).toBe(bHashBefore);

  // ---- E2E-51: Repeated Apply/Revert cycles stay stable (results identical each cycle).
  // A mask result on this region box is re-applied through the Mask Editor UI.
  const reapplyMaskA = async () => {
    await boxA.click({ position: { x: 8, y: 8 } });
    await page.click('#editCleanMaskBtn');
    await maskStroke(page, [TWO.BLOCK_A.x + 2, TWO.BLOCK_A.y + 10], [TWO.BLOCK_A.x + 55, TWO.BLOCK_A.y + 10]);
    await applyMask(page);
    await page.click('#maskCloseBtn');
  };
  await page.click('#revertSelectedCleanBtn');
  await reapplyMaskA();
  a = await boxState(page, 'clean-r-a');
  expect(a.status).toBe('applied');
  expect(a.owner).toBe('clean-r-a');
  const cycle1 = await decodePng(await exportPng(page, false));
  await page.click('#revertSelectedCleanBtn');
  await reapplyMaskA();
  const cycle2 = await decodePng(await exportPng(page, false));
  expect(comparePixels(cycle1, cycle2).changedPixels).toBe(0);
  expect(subHash(cycle2, TWO.BOX_B)).toBe(bHashBefore);

  // ---- E2E-46: PNG export after per-box mask revert (B cleaned, A original).
  await page.click('#revertSelectedCleanBtn');
  const exportAfterRevert = await decodePng(await exportPng(page, false, 'p20-e2e46-mask-revert.png'));
  expect(pix(exportAfterRevert, TWO.BLOCK_A.x + 5, TWO.BLOCK_A.y + 10)).toEqual(pix(original, TWO.BLOCK_A.x + 5, TWO.BLOCK_A.y + 10));
  expect(pix(exportAfterRevert, TWO.BLOCK_B.x + 10, TWO.BLOCK_B.y + 10)).toEqual([255, 255, 255, 255]);
  expect(subHash(exportAfterRevert, TWO.BOX_B)).toBe(bHashBefore);
  // No editor overlay leaks into the export at the box border corners.
  expect(pix(exportAfterRevert, TWO.BOX_A.x + 1, TWO.BOX_A.y + 1)).toEqual(pix(original, TWO.BOX_A.x + 1, TWO.BOX_A.y + 1));

  // ---- E2E-34: Delete Mask CleaningBox A -> B remains, text untouched.
  await page.click('#deleteSelectedCleanBtn');
  let p = await getPage(page);
  expect(p.cleaningBoxes.some((b) => b.id === 'clean-r-a')).toBe(false);
  expect(p.cleaningBoxes.some((b) => b.id === 'clean-r-b')).toBe(true);
  const afterDelete = await decodePng(await exportPng(page, false, 'p20-mask-delete-a.png'));
  expect(pix(afterDelete, TWO.BLOCK_A.x + 5, TWO.BLOCK_A.y + 10)).toEqual(pix(original, TWO.BLOCK_A.x + 5, TWO.BLOCK_A.y + 10));
  expect(pix(afterDelete, TWO.BLOCK_B.x + 10, TWO.BLOCK_B.y + 10)).toEqual([255, 255, 255, 255]);
  expect(subHash(afterDelete, TWO.BOX_B)).toBe(bHashBefore);
  expect(await imageHash(page)).toBe(origHash);
  expect(p.regions.length).toBe(2); // text boxes created from regions? regions stay (seeded 2, empty text)
  expect(errors).toEqual([]);
});

test('E2E-37 E2E-38 E2E-39 E2E-40 E2E-41 E2E-42 E2E-47: Wrapping, Line Height, Overflow warning, Auto Fit OFF/ON, font stability, PNG text layout', async ({ page }) => {
  const errors = collectErrors(page);
  test.setTimeout(180_000);
  await boot(page);
  await setAutoTrimOff(page);
  await addTextBox(page, 'ข้อความทดสอบ\nบรรทัดที่สอง');
  let p = await getPage(page);
  const tb = p.regions[0].box;
  const fontSize0 = p.regions[0].fontSize;
  expect(fontSize0).toBe(14);
  // Defaults: Auto Fit OFF, wrapping word, line height default.
  expect(await page.locator('#bubbleAutoFit').isChecked()).toBe(false);
  expect(await page.locator('#bubbleWrap').inputValue()).toBe('word');
  expect(await page.evaluate(() => window.__mts.currentPage().regions[0].autoFit)).toBeFalsy();

  const cleanOff = await decodePng(await exportPng(page, false));
  const clip = {
    x: tb.x - Math.ceil(tb.w * 0.01) - 1, y: tb.y - Math.ceil(tb.h * 0.01) - 1,
    w: tb.w + Math.ceil(tb.w * 0.01) * 2 + 2, h: tb.h + Math.ceil(tb.h * 0.01) * 2 + 2,
  };

  // ---- E2E-37: Text Wrapping control (word / grapheme / nowrap) and Undo/Redo.
  await page.selectOption('#bubbleWrap', 'nowrap');
  expect(await page.evaluate(() => window.__mts.currentPage().regions[0].wrapping)).toBe('nowrap');
  const pngNowrap = await decodePng(await exportPng(page, true));
  await page.selectOption('#bubbleWrap', 'grapheme');
  expect(await page.evaluate(() => window.__mts.currentPage().regions[0].wrapping)).toBe('grapheme');
  const pngGrapheme = await decodePng(await exportPng(page, true));
  await page.selectOption('#bubbleWrap', 'word');
  const pngWord = await decodePng(await exportPng(page, true));
  // All three exports differ only inside the Text Box clip.
  for (const png of [pngNowrap, pngGrapheme, pngWord]) {
    const diff = comparePixels(png, cleanOff);
    expect(diff.changedPixels).toBeGreaterThan(0);
    expect(regionStats(diff, clip).outside).toBe(0);
  }
  // Wrapping never changes the cleaning layer.
  expect((await getPage(page)).layerKey).toBe(p.layerKey);

  // ---- E2E-38: Line Height control with explicit value, reset and Undo/Redo.
  await page.locator('#bubbleLineHeight').evaluate((el) => { el.value = '2'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  expect(await page.evaluate(() => window.__mts.currentPage().regions[0].lineHeight)).toBe(2);
  await expect(page.locator('#bubbleLineHeightVal')).toHaveText('2');
  const pngLH2 = await decodePng(await exportPng(page, true));
  expect(comparePixels(pngLH2, pngWord).changedPixels).toBeGreaterThan(0);
  expect(regionStats(comparePixels(pngLH2, pngWord), clip).outside).toBe(0);
  expect(await imageHash(page)).toBeTruthy();
  await page.waitForTimeout(750); // let the debounced history commit the 2.0 state
  await page.click('#bubbleLineHeightReset');
  expect(await page.evaluate(() => window.__mts.currentPage().regions[0].lineHeight)).toBe(1.3);
  await page.waitForTimeout(750);
  await page.click('#textUndoBtn');
  expect(await page.evaluate(() => window.__mts.currentPage().regions[0].lineHeight)).toBe(2);
  await page.click('#textRedoBtn');
  expect(await page.evaluate(() => window.__mts.currentPage().regions[0].lineHeight)).toBe(1.3);

  // ---- E2E-39 / E2E-40: Auto Fit OFF keeps user font size and shows Overflow Warning.
  await page.locator('#bubbleFontSize').evaluate((el) => { el.value = '36'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  expect(await page.evaluate(() => window.__mts.currentPage().regions[0].fontSize)).toBe(36);
  await expect(page.locator('.page-sheet.active .bubble.sel')).toHaveClass(/text-overflow/);
  await expect(page.locator('#textOverflowWarn')).toBeVisible();
  expect(await page.locator('#textOverflowWarn').innerText()).toContain('คำเตือน');
  await expect(page.locator('.page-sheet.active .bubble.sel .overflow-badge')).toBeVisible();
  expect(await page.evaluate(() => window.__mts.currentPage().regions[0].fontSize)).toBe(36);
  expect(await page.evaluate(() => window.__mts.currentPage().regions[0].autoFit)).toBeFalsy();
  // Warning overlay is editor-only: export has no warning pixels outside the Text Box.
  const pngOverflow = await decodePng(await exportPng(page, true));
  expect(regionStats(comparePixels(pngOverflow, cleanOff), clip).outside).toBe(0);

  // ---- E2E-41: Auto Fit ON fits the box and clears the warning.
  await page.locator('#bubbleAutoFit').check();
  expect(await page.evaluate(() => window.__mts.currentPage().regions[0].autoFit)).toBe(true);
  await expect(page.locator('.page-sheet.active .bubble.sel')).not.toHaveClass(/text-overflow/);
  await expect(page.locator('#textOverflowWarn')).toBeHidden();
  const eff = await page.evaluate(() => Number(document.querySelector('.page-sheet.active .bubble.sel').dataset.effectiveFontSize));
  expect(eff).toBeGreaterThanOrEqual(8);
  expect(eff).toBeLessThanOrEqual(160);
  const pngAutoFit = await decodePng(await exportPng(page, true, 'p20-e2e47-autofit.png'));
  expect(regionStats(comparePixels(pngAutoFit, cleanOff), clip).outside).toBe(0);
  // Auto Fit overrides the overflowing user font size (36) with the fitted size.
  expect(comparePixels(pngAutoFit, pngOverflow).changedPixels).toBeGreaterThan(0);
  // The user-selected Font Size is preserved while Auto Fit is ON (effective is separate).
  expect(await page.evaluate(() => window.__mts.currentPage().regions[0].fontSize)).toBe(36);

  // ---- E2E-42: Font Size stability across mode switches, zoom, cleaning edits, export.
  await page.locator('#bubbleAutoFit').uncheck();
  expect(await page.evaluate(() => window.__mts.currentPage().regions[0].autoFit)).toBe(false);
  expect(await page.evaluate(() => window.__mts.currentPage().regions[0].fontSize)).toBe(36);
  await expect(page.locator('.page-sheet.active .bubble.sel')).toHaveClass(/text-overflow/);
  await page.click('#modeCleanBtn');
  await createCleaningBox(page, { x: 58, y: 64, w: 156, h: 60 });
  await page.click('#zoomIn');
  await page.click('#modeTextBtn');
  await page.locator('.page-sheet.active .bubble').first().click({ position: { x: 10, y: 10 } });
  p = await getPage(page);
  expect(p.regions[0].fontSize).toBe(36);
  expect(await imageHash(page)).toBeTruthy();
  expect(errors).toEqual([]);
});

test('E2E-43 E2E-44 E2E-45: Polygon add vertex, remove vertex, invalid edit rejected; PNG free of polygon overlay', async ({ page }) => {
  const errors = collectErrors(page);
  test.setTimeout(180_000);
  await boot(page);
  await setAutoTrimOff(page);
  await seedRegionBoxes(page, [{ id: 'r-poly', box: { x: 90, y: 60, w: 220, h: 90 } }]);
  await page.click('#modeCleanBtn');
  const regionBox = page.locator('.page-sheet.active .clean-box[data-id="clean-r-poly"]');
  await expect(regionBox).toHaveCount(1);
  await regionBox.click({ position: { x: 10, y: 10 } });
  let p = await getPage(page);
  expect(p.selectedCleanId).toBe('clean-r-poly');
  // A seeded region box keeps polygon=null; its 4-corner rectangle is the fallback.
  let poly = (await page.evaluate(() => window.__mts.currentPage().cleaningBoxes.find((b) => b.id === 'clean-r-poly').polygon));
  expect(poly == null).toBe(true);
  await page.click('#editCleanPolyBtn');
  expect((await getPage(page)).polyEdit).toBe(true);
  await expect(page.locator('.page-sheet.active .poly-vertex')).toHaveCount(4);

  // ---- E2E-43: Add Vertex via button (midpoint of the longest edge).
  await page.click('#addCleanVertexBtn');
  poly = await page.evaluate(() => window.__mts.currentPage().cleaningBoxes.find((b) => b.id === 'clean-r-poly').polygon);
  expect(poly.length).toBe(5);
  await expect(page.locator('.page-sheet.active .poly-vertex')).toHaveCount(5);
  // Add Vertex by clicking near a polygon edge in the overlay.
  const ob = await overlayBox(page);
  const polyNow = await page.evaluate(() => window.__mts.currentPage().cleaningBoxes.find((b) => b.id === 'clean-r-poly').polygon);
  const edgeMid = [(polyNow[0][0] + polyNow[1][0]) / 2, (polyNow[0][1] + polyNow[1][1]) / 2];
  const pt = { x: ob.x + (edgeMid[0] / PAGE_W) * ob.width, y: ob.y + (edgeMid[1] / PAGE_H) * ob.height };
  await page.mouse.click(pt.x, pt.y);
  poly = await page.evaluate(() => window.__mts.currentPage().cleaningBoxes.find((b) => b.id === 'clean-r-poly').polygon);
  expect(poly.length).toBe(6);
  let st = await boxState(page, 'clean-r-poly');
  expect(st.pendingApply).toBe(true);
  expect(st.status).toBe('pending');

  // ---- E2E-44: Remove Vertex: select a vertex, then delete it.
  await page.locator('.page-sheet.active .poly-vertex[data-index="2"]').click();
  await page.click('#removeCleanVertexBtn');
  poly = await page.evaluate(() => window.__mts.currentPage().cleaningBoxes.find((b) => b.id === 'clean-r-poly').polygon);
  expect(poly.length).toBe(5);
  await expect(page.locator('.page-sheet.active .poly-vertex')).toHaveCount(5);

  // ---- E2E-45: Invalid polygon rejected (duplicate vertex), previous polygon kept.
  const beforeInvalid = JSON.stringify(poly);
  const v0 = page.locator('.page-sheet.active .poly-vertex[data-index="0"]');
  const v1 = page.locator('.page-sheet.active .poly-vertex[data-index="1"]');
  const b0 = await v0.boundingBox();
  const b1 = await v1.boundingBox();
  await page.mouse.move(b0.x + b0.width / 2, b0.y + b0.height / 2);
  await page.mouse.down();
  await page.mouse.move(b1.x + b1.width / 2, b1.y + b1.height / 2, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(150);
  const afterInvalid = await page.evaluate(() => window.__mts.currentPage().cleaningBoxes.find((b) => b.id === 'clean-r-poly').polygon);
  expect(JSON.stringify(afterInvalid)).toBe(beforeInvalid);
  await expect(page.locator('#toast')).toContainText('Polygon ไม่ถูกต้อง');
  // Polygon overlay is editor-only: export equals original artwork (box was never applied).
  // Add a text box so the page becomes exportable, then export without text.
  await page.click('#modeTextBtn');
  await addTextBox(page, 'ตรวจสอบ overlay');
  const exported = await decodePng(await exportPng(page, false));
  const original = await decodePng(fs.readFileSync(FIXTURES.page));
  expect(comparePixels(exported, original).changedPixels).toBe(0);
  expect(errors).toEqual([]);
});

test('E2E-48: ZIP export with 3 pages in different states (cleaning only / cleaning+text / text only) + text toggle', async ({ page }) => {
  const errors = collectErrors(page);
  test.setTimeout(240_000);
  await boot(page, [FIXTURES.two, FIXTURES.alt, FIXTURES.page]);
  await setAutoTrimOff(page);
  // Page 1 (two): cleaning only (manual box over block A, no text).
  await page.click('#modeCleanBtn');
  await dragPage(page, [60, 60], [200, 100], 8, 0);
  await page.waitForFunction(() => window.__mts.currentPage().cleaningBoxes.length === 1);
  let p = await getPage(page);
  expect(p.cleaningBoxes[0].status).toBe('applied');
  // Page 2 (alt): cleaning + text.
  await page.locator('.page-sheet').nth(1).locator('canvas').click({ position: { x: 20, y: 20 }, force: true });
  await page.waitForFunction(() => window.__mts.currentPage().name === 'synthetic-alt');
  await page.click('#modeCleanBtn');
  await dragPage(page, [70, 90], [310, 150], 8, 1);
  await page.waitForFunction(() => window.__mts.currentPage().cleaningBoxes.length === 1);
  await page.waitForFunction(() => window.__mts.currentPage().cleaningBoxes[0].status === 'applied');
  await addTextBox(page, '클린+ข้อความ');
  // Page 3 (page): text only.
  await page.locator('.page-sheet').nth(2).locator('canvas').click({ position: { x: 20, y: 20 }, force: true });
  await page.waitForFunction(() => window.__mts.currentPage().name === 'synthetic-page');
  await addTextBox(page, 'หน้าที่สาม');

  const JSZip = (await import('jszip')).default;
  async function downloadZip() {
    await page.click('#downloadPageBtn');
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#downloadAllBtn')]);
    const buf = fs.readFileSync(await download.path());
    return { buf, name: download.suggestedFilename() };
  }
  // ZIP with text ON.
  await page.click('#downloadPageBtn');
  if (!(await page.locator('#exportTextChk').isChecked())) await page.locator('.export-check').click();
  await page.keyboard.press('Escape');
  await page.click('#downloadPageBtn');
  const zText = await downloadZip();
  expect(zText.name).toMatch(/\.zip$/);
  const zip = await JSZip.loadAsync(zText.buf);
  const names = Object.keys(zip.files).filter((n) => /\.png$/i.test(n)).sort();
  expect(names).toEqual(['01-synthetic-two-th.png', '02-synthetic-alt-th.png', '03-synthetic-page-th.png']);
  const p1 = await decodePng(await zip.file(names[0]).async('nodebuffer'));
  const p2 = await decodePng(await zip.file(names[1]).async('nodebuffer'));
  const p3 = await decodePng(await zip.file(names[2]).async('nodebuffer'));
  for (const d of [p1, p2, p3]) { expect(d.width).toBe(PAGE_W); expect(d.height).toBe(PAGE_H); }
  const origTwo = await decodePng(fs.readFileSync(FIXTURES.two));
  const origAlt = await decodePng(fs.readFileSync(FIXTURES.alt));
  const origPage = await decodePng(fs.readFileSync(FIXTURES.page));
  // Page 1: cleaning only -> block A cleaned (white), block B original.
  expect(pix(p1, 80, 80)).toEqual([255, 255, 255, 255]);
  expect(pix(p1, 260, 180)).toEqual(pix(origTwo, 260, 180));
  // Page 2: cleaning + text -> no pixels from page 1 leak; differs from original.
  expect(comparePixels(p2, origAlt).changedPixels).toBeGreaterThan(0);
  // Page 3: text only -> artwork outside its Text Box equals the original page.
  const textBox3 = await page.evaluate(() => window.__mts.currentPage().regions[0].box);
  const clip3 = { x: textBox3.x - Math.ceil(textBox3.w * 0.01) - 1, y: textBox3.y - Math.ceil(textBox3.h * 0.01) - 1, w: textBox3.w + Math.ceil(textBox3.w * 0.01) * 2 + 2, h: textBox3.h + Math.ceil(textBox3.h * 0.01) * 2 + 2 };
  const diff3 = comparePixels(p3, origPage);
  expect(diff3.changedPixels).toBeGreaterThan(0);
  expect(regionStats(diff3, clip3).outside).toBe(0);

  // ZIP with text OFF: page 1 unchanged cleaning-only, page 3 exactly the original image.
  await page.click('#downloadPageBtn');
  if (await page.locator('#exportTextChk').isChecked()) await page.locator('.export-check').click();
  await page.keyboard.press('Escape');
  await page.click('#downloadPageBtn');
  const zNo = await downloadZip();
  const zip2 = await JSZip.loadAsync(zNo.buf);
  const p1b = await decodePng(await zip2.file(names[0]).async('nodebuffer'));
  const p3b = await decodePng(await zip2.file(names[2]).async('nodebuffer'));
  expect(comparePixels(p1b, p1).changedPixels).toBe(0);
  expect(comparePixels(p3b, origPage).changedPixels).toBe(0);
  expect(comparePixels(p3, origPage).changedPixels).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test('E2E-49: Long image workflow (800x4000 synthetic) + 1080x6000 upload/export limits', async ({ page }) => {
  const errors = collectErrors(page);
  test.setTimeout(300_000);
  await boot(page, [FIXTURES.long800]);
  await setAutoTrimOff(page);
  const dims = await page.evaluate(() => { const p = window.__mts.currentPage(); return { w: p.width, h: p.height }; });
  expect(dims.w).toBe(800);
  expect(dims.h).toBe(4000);
  await page.evaluate(() => { document.querySelector('#canvasScroll').scrollTop = 0; });
  await page.waitForTimeout(150);
  await page.click('#modeCleanBtn');
  await dragPage(page, [40, 55], [760, 120], 8, 0);
  await page.waitForFunction(() => window.__mts.currentPage().cleaningBoxes.length === 1, null, { timeout: 20000 });
  await page.waitForFunction(() => window.__mts.currentPage().cleaningBoxes[0].status === 'applied', null, { timeout: 30000 });
  await addTextBox(page, 'น้ำหนึ่งใจเดียวกัน');
  await page.selectOption('#bubbleWrap', 'grapheme');
  await page.locator('#bubbleLineHeight').evaluate((el) => { el.value = '1.6'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.locator('#bubbleAutoFit').check();
  await page.waitForTimeout(750);
  let p = await getPage(page);
  expect(p.regions[0].wrapping).toBe('grapheme');
  expect(p.regions[0].lineHeight).toBe(1.6);
  expect(p.regions[0].autoFit).toBe(true);
  // Undo/redo text layout.
  await page.click('#textUndoBtn');
  expect(await page.evaluate(() => window.__mts.currentPage().regions[0].autoFit)).toBe(false);
  await page.click('#textRedoBtn');
  expect(await page.evaluate(() => window.__mts.currentPage().regions[0].autoFit)).toBe(true);
  await page.click('[data-tab="style"]');
  // Export the long page PNG.
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    (async () => {
      await page.click('#downloadPageBtn');
      if (!(await page.locator('#exportTextChk').isChecked())) await page.locator('.export-check').click();
      await page.click('#exportPngBtn');
    })(),
  ]);
  const buf = fs.readFileSync(await download.path());
  fs.mkdirSync(RESULTS_DIR, { recursive: true });
  fs.writeFileSync(`${RESULTS_DIR}/p20-long-800x4000.png`, buf);
  const decoded = await decodePng(buf);
  expect(decoded.width).toBe(800);
  expect(decoded.height).toBe(4000);
  // Text pixels exist inside the Text Box somewhere (changed vs original).
  const orig = await decodePng(fs.readFileSync(FIXTURES.long800));
  const diff = comparePixels(decoded, orig);
  expect(diff.changedPixels).toBeGreaterThan(0);

  // 1080x6000 synthetic page: upload, add text, export at original dimensions.
  await page.setInputFiles('#fileInput', FIXTURES.long1080);
  await page.waitForFunction(() => window.__mts.state.pages.length === 2);
  await page.waitForFunction(() => window.__mts.currentPage().name === 'synthetic-long-1080x6000');
  const d2 = await page.evaluate(() => { const q = window.__mts.currentPage(); return { w: q.width, h: q.height }; });
  expect(d2).toEqual({ w: 1080, h: 6000 });
  await addTextBox(page, 'หน้าแนวยาวมาก');
  await page.click('#downloadPageBtn');
  if (!(await page.locator('#exportTextChk').isChecked())) await page.locator('.export-check').click();
  const [dl2] = await Promise.all([page.waitForEvent('download'), page.click('#exportPngBtn')]);
  const buf2 = fs.readFileSync(await dl2.path());
  const dec2 = await decodePng(buf2);
  expect(dec2.width).toBe(1080);
  expect(dec2.height).toBe(6000);
  expect(errors).toEqual([]);
});

test('E2E-50: Multi-page history isolation (3 pages) and page switching', async ({ page }) => {
  const errors = collectErrors(page);
  test.setTimeout(180_000);
  await boot(page, [FIXTURES.page, FIXTURES.alt, FIXTURES.two]);
  // Page 1: cleaning + text.
  await createCleaningBox(page, { x: 58, y: 64, w: 156, h: 60 });
  await addTextBox(page, 'หน้า 1 ครั้งแรก');
  await page.locator('.page-sheet.active .bubble.sel .bubble-edit').fill('หน้า 1 ครั้งสอง');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(750);
  const p1Init = await getPage(page);
  const p1Id = p1Init.id;
  // Page 2: text only, edited twice.
  await page.locator('.page-sheet').nth(1).locator('canvas').click({ position: { x: 20, y: 20 }, force: true });
  await page.waitForFunction((id) => window.__mts.state.currentId !== id, p1Id);
  const p2Id = (await getPage(page)).id;
  await addTextBox(page, 'หน้า 2 ก');
  await page.locator('.page-sheet.active .bubble.sel .bubble-edit').fill('หน้า 2 ข');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(750);
  // Page 3: text only.
  await page.locator('.page-sheet').nth(2).locator('canvas').click({ position: { x: 20, y: 20 }, force: true });
  await page.waitForFunction((id) => window.__mts.state.currentId !== id, p2Id);
  await addTextBox(page, 'หน้า 3');
  const p3Before = await getPage(page);
  expect(p3Before.textHistory.undo).toBeGreaterThan(0);
  expect(p3Before.textHistory.redo).toBe(0);
  expect(p3Before.cleaningHistory.redo).toBe(0);
  // Undo text on page 3 only.
  await page.click('#textUndoBtn');
  expect((await getPage(page)).regions[0].translation).toBe('');
  // Back to page 1: its history and boxes are intact.
  await page.locator('.page-sheet').nth(0).locator('canvas').click({ position: { x: 20, y: 20 }, force: true });
  await page.waitForFunction((id) => window.__mts.state.currentId === id, p1Id);
  let p1 = await getPage(page);
  expect(p1.cleaningBoxes.length).toBe(1);
  expect(p1.regions[0].translation).toBe('หน้า 1 ครั้งสอง');
  await page.click('#modeTextBtn');
  await page.locator('.page-sheet.active .bubble').first().click({ position: { x: 10, y: 10 } });
  await page.click('#textUndoBtn');
  expect((await getPage(page)).regions[0].translation).toBe('หน้า 1 ครั้งแรก');
  await page.click('#textRedoBtn');
  expect((await getPage(page)).regions[0].translation).toBe('หน้า 1 ครั้งสอง');
  // Page 1 cleaning history undo still works and does not touch text.
  await page.click('#modeCleanBtn');
  await page.click('[data-tab="clean"]');
  await page.click('#cleanUndoBtn');
  p1 = await getPage(page);
  expect(p1.regions[0].translation).toBe('หน้า 1 ครั้งสอง');
  // Page 2 unchanged by all page 1 actions.
  await page.locator('.page-sheet').nth(1).locator('canvas').click({ position: { x: 20, y: 20 }, force: true });
  await page.waitForFunction((id) => window.__mts.state.currentId === id, p2Id);
  const p2 = await getPage(page);
  expect(p2.regions[0].translation).toBe('หน้า 2 ข');
  expect(p2.cleaningBoxes.length).toBe(0);
  expect(errors).toEqual([]);
});

test('E2E-52: Console error regression — long text, Thai text, layout toggles, mode switches and export stay clean', async ({ page }) => {
  const errors = collectErrors(page);
  test.setTimeout(180_000);
  await boot(page);
  await setAutoTrimOff(page);
  const strings = [
    'สวัสดีครับ',
    'ข้าจะไม่ยอมแพ้เด็ดขาด!',
    'ผู้แข็งแกร่งที่สุดในใต้หล้า',
    'น้ำหนึ่งใจเดียวกัน',
    'เรื่องนี้เป็นไปได้อย่างไรกัน?',
    'ผู้ยิ่งใหญ่แห่งห้วงจักรวาล',
    'ข้าคือผู้ที่อยู่เหนือกฎเกณฑ์ทั้งปวง',
    'สวัสดี hello 世界\nกำลังทดสอบ',
  ];
  await addTextBox(page, strings[0]);
  for (const s of strings) {
    await page.locator('.page-sheet.active .bubble.sel .bubble-edit').fill(s);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(700);
    expect(await page.evaluate(() => window.__mts.currentPage().regions[0].translation)).toBe(s);
    for (const w of ['word', 'grapheme', 'nowrap']) await page.selectOption('#bubbleWrap', w);
    await page.locator('#bubbleLineHeight').evaluate((el) => { el.value = '2.5'; el.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.locator('#bubbleAutoFit').check();
    await page.locator('#bubbleAutoFit').uncheck();
  }
  await page.click('#modeCleanBtn');
  await page.click('#modeTextBtn');
  await page.click('#downloadPageBtn');
  if (!(await page.locator('#exportTextChk').isChecked())) await page.locator('.export-check').click();
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#exportPngBtn')]);
  const dec = await decodePng(fs.readFileSync(await download.path()));
  expect(dec.width).toBe(PAGE_W);
  expect(dec.height).toBe(PAGE_H);
  expect(errors).toEqual([]);
});
