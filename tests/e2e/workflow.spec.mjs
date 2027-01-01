// Phase 5.0.19 — Browser E2E workflow suite (real Chromium + real UI events).
// Covers E2E-01..E2E-25, E2E-29, E2E-30. Export / F-07 pixel checks live in
// export.spec.mjs. The synthetic fixture is NOT a real manga image.
import { test, expect } from '@playwright/test';
import {
  boot, collectErrors, getPage, createCleaningBox, addTextBox, overlayBox, clickPage,
  dragPage, dragLocator, PAGE_W, PAGE_H, FIXTURES,
} from './helpers.mjs';

const CLEAN_RECT = { x: 58, y: 64, w: 156, h: 60 };

test('E2E-01 E2E-02 E2E-30: app opens, uploads a synthetic page, console stays clean', async ({ page }) => {
  const errors = collectErrors(page);
  await boot(page);
  const p = await getPage(page);
  expect(p.width).toBe(PAGE_W);
  expect(p.height).toBe(PAGE_H);
  expect(await page.title()).toContain('แปลมังงะ');
  await expect(page.locator('#pageCount')).toHaveText('1');
  await expect(page.locator('.page-sheet')).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('E2E-03 E2E-04 E2E-05 E2E-06: create, select, deselect, move, resize a Cleaning Box', async ({ page }) => {
  const errors = collectErrors(page);
  await boot(page);
  await createCleaningBox(page, CLEAN_RECT);
  let p = await getPage(page);
  expect(p.editorMode).toBe('clean');
  expect(p.cleaningBoxes.length).toBe(1);
  const cb = p.cleaningBoxes[0];
  expect(cb.kind).toBe('manual');
  expect(cb.status).toBe('applied');
  expect(Math.abs(cb.box.x - CLEAN_RECT.x)).toBeLessThanOrEqual(2);
  expect(Math.abs(cb.box.y - CLEAN_RECT.y)).toBeLessThanOrEqual(2);
  expect(Math.abs(cb.box.w - CLEAN_RECT.w)).toBeLessThanOrEqual(2);
  expect(p.selectedCleanId).toBe(cb.id);
  await expect(page.locator('.page-sheet.active .clean-box.sel')).toHaveCount(1);

  // Deselect: click empty artwork.
  await clickPage(page, 340, 260);
  p = await getPage(page);
  expect(p.selectedCleanId).toBeNull();
  await expect(page.locator('.page-sheet.active .clean-box.sel')).toHaveCount(0);

  // Select: click the box.
  await clickPage(page, CLEAN_RECT.x + CLEAN_RECT.w / 2, CLEAN_RECT.y + CLEAN_RECT.h / 2);
  p = await getPage(page);
  expect(p.selectedCleanId).toBe(cb.id);

  // Move with the handle: old result is cleared, status becomes pending.
  const ob = await overlayBox(page);
  const scaleX = PAGE_W / ob.width;
  const scaleY = PAGE_H / ob.height;
  await dragLocator(page, page.locator('.page-sheet.active .clean-box.sel .clean-move'), 18, 12);
  p = await getPage(page);
  const moved = p.cleaningBoxes[0];
  expect(moved.box.x - cb.box.x).toBeGreaterThan(10 * scaleX);
  expect(moved.box.y - cb.box.y).toBeGreaterThan(6 * scaleY);
  expect(moved.box.w).toBeCloseTo(cb.box.w, 0);
  expect(moved.status).toBe('pending');
  expect(moved.pendingApply).toBe(true);
  expect(moved.result).toBeNull();
  expect(p.regions.length).toBe(0);

  // Apply the moved box again.
  await page.click('#applySelectedCleanBtn');
  await page.waitForFunction(() => window.__mts.currentPage().cleaningBoxes[0].status === 'applied');
  p = await getPage(page);
  expect(p.cleaningBoxes[0].pendingApply).toBe(false);

  // Resize from the SE corner.
  await dragLocator(page, page.locator('.page-sheet.active .clean-box.sel .clean-handle.h-se'), 16, 10);
  p = await getPage(page);
  const resized = p.cleaningBoxes[0];
  expect(resized.box.w).toBeGreaterThan(moved.box.w);
  expect(resized.box.h).toBeGreaterThan(moved.box.h);
  expect(resized.box.x).toBeCloseTo(moved.box.x, 0);
  expect(resized.status).toBe('pending');
  expect(resized.pendingApply).toBe(true);
  expect(resized.result).toBeNull();
  expect(errors).toEqual([]);
});

test('E2E-07 E2E-08: edit Polygon (region CleaningBox), edit Mask (clipped to box), preview without saving', async ({ page }) => {
  const errors = collectErrors(page);
  await boot(page);
  await createCleaningBox(page, CLEAN_RECT);

  // Preview must not change the persistent layer or the box status.
  let before = await getPage(page);
  await page.click('#previewSelectedCleanBtn');
  await expect(page.locator('#cleanPreviewWrap')).toBeVisible();
  const previewSize = await page.evaluate(() => {
    const c = document.querySelector('#cleanPreviewCanvas');
    return { w: c.width, h: c.height };
  });
  expect(previewSize.w).toBeGreaterThan(10);
  expect(previewSize.h).toBeGreaterThan(5);
  let after = await getPage(page);
  expect(after.layerKey).toBe(before.layerKey);
  expect(after.cleaningBoxes[0].status).toBe(before.cleaningBoxes[0].status);
  expect(after.cleaningBoxes[0].box).toEqual(before.cleaningBoxes[0].box);

  // Mask editor linked to the selected Cleaning Box.
  await page.click('#editCleanMaskBtn');
  await expect(page.locator('#maskModal')).toBeVisible();
  const mc = page.locator('#maskCanvas');
  const mb = await mc.boundingBox();
  const mx = (x) => mb.x + (x / PAGE_W) * mb.width;
  const my = (y) => mb.y + (y / PAGE_H) * mb.height;
  await page.mouse.move(mx(100), my(90));
  await page.mouse.down();
  await page.mouse.move(mx(160), my(95), { steps: 6 });
  await page.mouse.up();
  await page.click('#maskApplyBtn');
  await page.waitForFunction(() => {
    const btn = document.querySelector('#maskApplyBtn');
    return btn && !btn.disabled && btn.textContent === 'Apply Cleaning';
  });
  await page.click('#maskCloseBtn');
  after = await getPage(page);
  // Phase 5.0.20: a mask applied from a CleaningBox is owned by that box
  // (per-box patch), so the shared page-level imgClean layer stays untouched.
  expect(after.imgClean).toBe(false);
  expect(after.cleaningBoxes[0].status).toBe('applied');
  expect(after.cleaningBoxes[0].result).toEqual({ verified: true, kind: 'mask' });

  // Polygon editing needs a region CleaningBox (same shape the AI translation
  // produces). Fixture seeding only; all edits below go through the UI.
  await page.click('#modeTextBtn');
  await page.evaluate(() => {
    const cx = 200; const cy = 225; const rx = 85; const ry = 34;
    const shape = [];
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      shape.push([cx + Math.cos(a) * rx, cy + Math.sin(a) * ry]);
    }
    const box = { x: cx - rx, y: cy - ry, w: rx * 2, h: ry * 2 };
    return window.__mts.addFixtureRegions([{
      id: 'r-fix-1', box, shape, shapeFrac: null, shapeStyle: 'auto', place: 'auto',
      original: '', translation: '', kind: 'speech', fill: '#ffffff', color: '#141414',
      color2: null, gradientAngle: 90, bold: true, italic: false, align: 'center', font: 'sans',
      fontPick: '', fontSize: 14, outlineColor: null, glowColor: null, glow: false, parts: null,
      angle: 0, size: 1, offset: [500, 500], artBg: false, moved: false, visible: true,
      rot: 0, skewX: 0, skewY: 0, image: null, _img: null, opacity: null,
    }]);
  });
  await page.click('#modeCleanBtn');
  const regionBox = page.locator('.page-sheet.active .clean-box[data-id="clean-r-fix-1"]');
  await expect(regionBox).toHaveCount(1);
  await regionBox.click({ position: { x: 20, y: 10 } });
  let p = await getPage(page);
  expect(p.selectedCleanId).toBe('clean-r-fix-1');
  await page.click('#editCleanPolyBtn');
  p = await getPage(page);
  expect(p.polyEdit).toBe(true);
  await expect(page.locator('.page-sheet.active .poly-vertex')).toHaveCount(16);
  const polyBefore = (await getPage(page)).cleaningBoxes.find((b) => b.id === 'clean-r-fix-1');
  await dragLocator(page, page.locator('.page-sheet.active .poly-vertex[data-index="0"]'), -12, -6);
  p = await getPage(page);
  const edited = p.cleaningBoxes.find((b) => b.id === 'clean-r-fix-1');
  expect(edited.polygon).toBeTruthy();
  expect(edited.polygon.length).toBe(16);
  expect(edited.polygon[0]).not.toEqual(polyBefore.polygon[0]);
  expect(edited.polygon[0][0]).toBeLessThan(polyBefore.polygon[0][0] - 2);
  expect(edited.polygon[0][1]).toBeLessThan(polyBefore.polygon[0][1] - 1);
  expect(edited.status).toBe('pending');
  expect(edited.pendingApply).toBe(true);
  expect(edited.result).toBeNull();

  // Apply the edited polygon; it must end in a real status (never a fake one).
  await page.click('#applySelectedCleanBtn');
  p = await getPage(page);
  const applied = p.cleaningBoxes.find((b) => b.id === 'clean-r-fix-1');
  expect(['applied', 'blocked', 'pending']).toContain(applied.status);
  // Phase 5.0.20: a failed re-apply rolls back to the pre-apply state instead of
  // dropping the edited polygon, so the box keeps pendingApply=true.
  if (applied.status !== 'applied') {
    expect(applied.pendingApply).toBe(true);
    expect(applied.result).toBeNull();
  }

  // Reset polygon back to the rectangle.
  await page.click('#resetCleanPolyBtn');
  p = await getPage(page);
  const reset = p.cleaningBoxes.find((b) => b.id === 'clean-r-fix-1');
  expect(reset.polygon).toBeNull();
  expect(reset.pendingApply).toBe(true);
  expect(errors).toEqual([]);
});

test('E2E-09 E2E-20 E2E-21 E2E-23: multiple Cleaning Boxes, per-box revert, per-box delete', async ({ page }) => {
  const errors = collectErrors(page);
  await boot(page);
  await createCleaningBox(page, CLEAN_RECT);
  // Second manual box over the black border corner (so it has real pixels to clean).
  await dragPage(page, [30, 35], [90, 51]);
  await page.waitForFunction(() => window.__mts.currentPage().cleaningBoxes.length === 2);
  let p = await getPage(page);
  expect(p.cleaningBoxes.length).toBe(2);
  const [a, b] = p.cleaningBoxes;
  expect(a.status).toBe('applied');
  expect(b.status).toBe('applied');

  // Select box A, revert only it.
  await clickPage(page, CLEAN_RECT.x + 30, CLEAN_RECT.y + 20);
  p = await getPage(page);
  expect(p.selectedCleanId).toBe(a.id);
  await page.click('#revertSelectedCleanBtn');
  p = await getPage(page);
  const a2 = p.cleaningBoxes.find((x) => x.id === a.id);
  const b2 = p.cleaningBoxes.find((x) => x.id === b.id);
  expect(a2.reverted).toBe(true);
  expect(a2.status).toBe('pending');
  expect(a2.result).toBeNull();
  expect(b2.reverted).toBe(false);
  expect(b2.status).toBe('applied');
  await expect(page.locator(`.page-sheet.active .clean-box[data-id="${a.id}"]`)).toHaveClass(/reverted/);

  // Delete only box A; box B stays.
  await page.click('#deleteSelectedCleanBtn');
  p = await getPage(page);
  expect(p.cleaningBoxes.length).toBe(1);
  expect(p.cleaningBoxes[0].id).toBe(b.id);
  expect(p.cleaningBoxes[0].status).toBe('applied');
  expect(p.regions.length).toBe(0);
  expect(errors).toEqual([]);
});

test('E2E-10 E2E-11 E2E-12 E2E-13 E2E-22 E2E-24: Text Box after cleaning, Thai text, Font Size stability, move/resize, delete', async ({ page }) => {
  const errors = collectErrors(page);
  await boot(page);
  await createCleaningBox(page, CLEAN_RECT);
  let p = await getPage(page);
  const cleanBefore = p.cleaningBoxes[0];

  await page.click('#modeTextBtn');
  p = await getPage(page);
  expect(p.editorMode).toBe('text');
  // Typesetting mode never creates or changes cleaning boxes.
  expect(p.cleaningBoxes.length).toBe(1);
  expect(p.cleaningBoxes[0].box).toEqual(cleanBefore.box);

  await addTextBox(page, 'สวัสดีครับ');
  p = await getPage(page);
  expect(p.regions.length).toBe(1);
  expect(p.textBoxes).toBe(1);
  expect(p.regions[0].translation).toBe('สวัสดีครับ');
  expect(p.regions[0].fontSize).toBe(14);
  expect(p.cleaningBoxes.length).toBe(1);
  expect(p.cleaningBoxes[0].box).toEqual(cleanBefore.box);
  expect(p.cleaningBoxes[0].status).toBe(cleanBefore.status);

  // Font size: user-set value via the Font Size slider (real keyboard input).
  const slider = page.locator('#bubbleFontSize');
  await slider.focus();
  for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowRight');
  p = await getPage(page);
  expect(p.regions[0].fontSize).toBe(20);
  await expect(page.locator('#bubbleFontSizeVal')).toHaveText('20px');

  // Move the Text Box: cleaning box and cleaning layer are untouched.
  const layerKeyBefore = p.layerKey;
  await dragLocator(page, page.locator('.page-sheet.active .bubble.sel .bubble-bar'), 26, 14);
  await page.waitForTimeout(150);
  p = await getPage(page);
  expect(p.regions[0].box.x).not.toBe(0);
  expect(p.regions[0].fontSize).toBe(20);
  expect(p.cleaningBoxes[0].box).toEqual(cleanBefore.box);
  expect(p.cleaningBoxes[0].status).toBe(cleanBefore.status);
  expect(p.layerKey).toBe(layerKeyBefore);

  // Resize the Text Box from the SE handle: font size stays 20.
  const w0 = p.regions[0].box.w;
  await dragLocator(page, page.locator('.page-sheet.active .bubble.sel .bubble-handle.h-se'), 20, 12);
  await page.waitForTimeout(150);
  p = await getPage(page);
  expect(p.regions[0].box.w).toBeGreaterThan(w0);
  expect(p.regions[0].fontSize).toBe(20);
  // Changing selection keeps the stored font size.
  await page.click('#addBoxBtn');
  await page.waitForFunction(() => window.__mts.currentPage().regions.length === 2);
  p = await getPage(page);
  expect(p.regions[0].fontSize).toBe(20);
  expect(p.textBoxes).toBe(2);

  // Delete the second Text Box via its × button; the other box and cleaning stay.
  await page.locator('.page-sheet.active .bubble.sel .bubble-del').click();
  p = await getPage(page);
  expect(p.regions.length).toBe(1);
  expect(p.textBoxes).toBe(1);
  expect(p.regions[0].translation).toBe('สวัสดีครับ');
  expect(p.cleaningBoxes.length).toBe(1);
  expect(errors).toEqual([]);
});

test('E2E-14 E2E-15: text edits never change cleaning; cleaning edits never lose text', async ({ page }) => {
  const errors = collectErrors(page);
  await boot(page);
  await createCleaningBox(page, CLEAN_RECT);
  await addTextBox(page, 'ข้อความเดิม');
  let p = await getPage(page);
  const cleanKey = p.layerKey;
  const cleanBox = p.cleaningBoxes[0];
  const textBox0 = p.regions[0];

  // E2E-14: edit text multiple times.
  await page.locator('.page-sheet.active .bubble.sel .bubble-edit').fill('ผู้แข็งแกร่งที่สุดในใต้หล้า');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(750);
  p = await getPage(page);
  expect(p.regions[0].translation).toBe('ผู้แข็งแกร่งที่สุดในใต้หล้า');
  expect(p.layerKey).toBe(cleanKey);
  expect(p.cleaningBoxes[0].box).toEqual(cleanBox.box);
  expect(p.cleaningBoxes[0].status).toBe(cleanBox.status);

  // E2E-15: switch to cleaning mode, create a second box and move it.
  await page.click('#modeCleanBtn');
  await dragPage(page, [30, 35], [90, 51]);
  await page.waitForFunction(() => window.__mts.currentPage().cleaningBoxes.length === 2);
  await clickPage(page, 60, 43);
  await dragLocator(page, page.locator('.page-sheet.active .clean-box.sel .clean-move'), 10, 6);
  p = await getPage(page);
  expect(p.cleaningBoxes.length).toBe(2);
  expect(p.regions.length).toBe(1);
  expect(p.regions[0].translation).toBe('ผู้แข็งแกร่งที่สุดในใต้หล้า');
  expect(p.regions[0].box).toEqual(textBox0.box);
  expect(p.textBoxes).toBe(1);
  expect(errors).toEqual([]);
});

test('E2E-16 E2E-17 E2E-18 E2E-19: independent Text Undo/Redo and Cleaning Undo/Redo', async ({ page }) => {
  const errors = collectErrors(page);
  await boot(page);
  await createCleaningBox(page, CLEAN_RECT);
  await addTextBox(page, 'ข้อความหนึ่ง');
  let p = await getPage(page);
  const clean0 = p.cleaningBoxes[0];
  const cleanKey0 = p.layerKey;

  // Second text edit.
  await page.locator('.page-sheet.active .bubble.sel .bubble-edit').fill('ข้อความสอง');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(750);
  p = await getPage(page);
  expect(p.regions[0].translation).toBe('ข้อความสอง');

  // E2E-16 Undo Text.
  await page.click('#textUndoBtn');
  p = await getPage(page);
  expect(p.regions[0].translation).toBe('ข้อความหนึ่ง');
  expect(p.cleaningBoxes[0].box).toEqual(clean0.box);
  expect(p.cleaningBoxes[0].status).toBe(clean0.status);
  expect(p.layerKey).toBe(cleanKey0);

  // E2E-17 Redo Text.
  await page.click('#textRedoBtn');
  p = await getPage(page);
  expect(p.regions[0].translation).toBe('ข้อความสอง');
  expect(p.cleaningBoxes[0].box).toEqual(clean0.box);

  // New action after Undo clears the redo stack for that history only.
  await page.click('#textUndoBtn');
  await page.locator('.page-sheet.active .bubble.sel .bubble-edit').fill('ข้อความสาม');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(750);
  p = await getPage(page);
  expect(p.regions[0].translation).toBe('ข้อความสาม');
  expect(p.textHistory.redo).toBe(0);
  await expect(page.locator('#textRedoBtn')).toBeDisabled();
  expect(p.cleaningHistory.redo).toBe(0);

  // E2E-18 Undo Cleaning: move a cleaning box, then undo only cleaning.
  await page.click('#modeCleanBtn');
  await clickPage(page, CLEAN_RECT.x + 30, CLEAN_RECT.y + 20);
  await dragLocator(page, page.locator('.page-sheet.active .clean-box.sel .clean-move'), 20, 10);
  p = await getPage(page);
  const movedX = p.cleaningBoxes[0].box.x;
  expect(movedX).not.toBeCloseTo(clean0.box.x, 1);
  expect(p.regions[0].translation).toBe('ข้อความสาม');
  await page.click('[data-tab="clean"]');
  await page.click('#cleanUndoBtn');
  p = await getPage(page);
  expect(p.cleaningBoxes[0].box.x).toBeCloseTo(clean0.box.x, 1);
  expect(p.cleaningBoxes[0].box.y).toBeCloseTo(clean0.box.y, 1);
  expect(p.regions[0].translation).toBe('ข้อความสาม');
  expect(p.regions[0].fontSize).toBe(14);

  // E2E-19 Redo Cleaning.
  await page.click('#cleanRedoBtn');
  p = await getPage(page);
  expect(p.cleaningBoxes[0].box.x).toBeCloseTo(movedX, 1);
  expect(p.regions[0].translation).toBe('ข้อความสาม');
  expect(errors).toEqual([]);
});

test('E2E-25: page switching keeps per-page boxes and histories isolated', async ({ page }) => {
  const errors = collectErrors(page);
  await boot(page, [FIXTURES.page, FIXTURES.alt]);
  let p = await getPage(page);
  expect(await page.locator('.page-sheet').count()).toBe(2);
  const firstId = p.id;
  await createCleaningBox(page, CLEAN_RECT);
  await addTextBox(page, 'หน้าแรก');

  // Switch to page 2 by clicking its sheet.
  await page.locator('.page-sheet').nth(1).locator('canvas').click({ position: { x: 30, y: 30 }, force: true });
  await page.waitForFunction((id) => window.__mts.state.currentId !== id, firstId);
  p = await getPage(page);
  const secondId = p.id;
  expect(p.cleaningBoxes.length).toBe(0);
  expect(p.regions.length).toBe(0);
  expect(p.textHistory.undo).toBe(1);

  // Select Cleaning Mode again (adding text switched to Typesetting Mode),
  // then draw on sheet index 1 (page 2).
  await page.click('#modeCleanBtn');
  await expect(page.locator('#modeCleanBtn')).toHaveClass(/active/);
  await dragPage(page, [100, 100], [220, 160], 8, 1);
  await page.waitForFunction(() => window.__mts.currentPage().cleaningBoxes.length === 1);
  p = await getPage(page);
  expect(p.cleaningBoxes.length).toBe(1);

  // Back to page 1: its boxes and text are intact.
  await page.locator('.page-sheet').nth(0).locator('canvas').click({ position: { x: 30, y: 30 }, force: true });
  await page.waitForFunction((id) => window.__mts.state.currentId === id, firstId);
  p = await getPage(page);
  expect(p.id).toBe(firstId);
  expect(p.cleaningBoxes.length).toBe(1);
  expect(p.regions.length).toBe(1);
  expect(p.regions[0].translation).toBe('หน้าแรก');
  expect(p.cleaningBoxes[0].box.x).toBeCloseTo(CLEAN_RECT.x, 0);

  // And page 2 still has its own box.
  await page.locator('.page-sheet').nth(1).locator('canvas').click({ position: { x: 30, y: 30 }, force: true });
  await page.waitForFunction((id) => window.__mts.state.currentId === id, secondId);
  p = await getPage(page);
  expect(p.cleaningBoxes.length).toBe(1);
  expect(p.regions.length).toBe(0);
  expect(errors).toEqual([]);
});

test('E2E-29: zoom changes display only; pointer mapping stays accurate', async ({ page }) => {
  const errors = collectErrors(page);
  await boot(page);
  const ob0 = await overlayBox(page);
  await page.click('#zoomIn'); // 0.55 -> 0.70
  const ob = await overlayBox(page);
  expect(ob.width).toBeGreaterThan(ob0.width); // display is scaled; page coords are not
  const p0 = await getPage(page);
  expect(p0.width).toBe(PAGE_W);
  expect(p0.height).toBe(PAGE_H);

  await createCleaningBox(page, { x: 100, y: 100, w: 100, h: 60 });
  let p = await getPage(page);
  const cb = p.cleaningBoxes[0];
  expect(Math.abs(cb.box.x - 100)).toBeLessThanOrEqual(2);
  expect(Math.abs(cb.box.y - 100)).toBeLessThanOrEqual(2);
  expect(Math.abs(cb.box.w - 100)).toBeLessThanOrEqual(2);
  expect(Math.abs(cb.box.h - 60)).toBeLessThanOrEqual(2);

  // Zoom in again, then move; the delta is converted with the new scale.
  await page.click('#zoomIn'); // 0.70 -> 0.85
  const ob2 = await overlayBox(page);
  const scaleX = PAGE_W / ob2.width;
  await clickPage(page, 150, 130);
  await dragLocator(page, page.locator('.page-sheet.active .clean-box.sel .clean-move'), 20, 0);
  p = await getPage(page);
  const moved = p.cleaningBoxes[0];
  expect(moved.box.x - cb.box.x).toBeGreaterThan(14 * scaleX);
  expect(moved.box.x - cb.box.x).toBeLessThan(26 * scaleX);
  expect(errors).toEqual([]);
});
