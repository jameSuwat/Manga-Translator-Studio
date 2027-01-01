// Phase 5.0.19 — Export PNG / ZIP + F-07 Strict PNG Pixel Verification.
// Every exported file is a real download captured by Playwright and decoded
// with pngjs. The expected composite is computed independently from the
// synthetic source fixture (no reuse of app rendering code).
import test, { expect } from '@playwright/test';
import fs from 'node:fs';
import {
  boot, collectErrors, getPage, createCleaningBox, addTextBox, clickPage, dragLocator,
  pagePoint, overlayBox, decodePng, expectedCleanedPage, comparePixels, regionStats,
  FIXTURES, SYNTH, PAGE_W, PAGE_H,
} from './helpers.mjs';

const CLEAN_RECT = { x: 58, y: 64, w: 156, h: 60 };
const METRICS_FILE = '.freebuff/phase5/e2e-results/f07-metrics.json';

async function setAutoTrimOff(page) {
  await page.click('[data-tab="style"]');
  const cb = page.locator('#styleAutoTrim');
  if (await cb.isChecked()) {
    await page.locator('label.switch:has(#styleAutoTrim)').click();
  }
  expect(await page.evaluate(() => window.__mts.state.style.autoTrim)).toBe(false);
  await page.click('[data-tab="clean"]');
}

async function exportPng(page, withText) {
  await page.click('#downloadPageBtn');
  const chk = page.locator('#exportTextChk');
  if ((await chk.isChecked()) !== withText) {
    await page.locator('.export-check').click();
  }
  expect(await chk.isChecked()).toBe(withText);
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.click('#exportPngBtn'),
  ]);
  const p = await download.path();
  const buf = fs.readFileSync(p);
  const safe = `.freebuff/phase5/e2e-results/${download.suggestedFilename()}`;
  try { fs.mkdirSync('.freebuff/phase5/e2e-results', { recursive: true }); fs.writeFileSync(safe, buf); } catch {}
  return { buf, suggested: download.suggestedFilename(), saved: safe };
}

async function imageHash(page) {
  return page.evaluate(() => {
    const p = window.__mts.currentPage();
    const img = p.img;
    const w = img.naturalWidth || img.width;
    const hgt = img.naturalHeight || img.height;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = hgt;
    const cx = c.getContext('2d', { willReadFrequently: true });
    cx.drawImage(img, 0, 0);
    const d = cx.getImageData(0, 0, w, hgt).data;
    let h = 2166136261;
    for (let i = 0; i < d.length; i++) { h ^= d[i]; h = Math.imul(h, 16777619) >>> 0; }
    return h.toString(16);
  });
}

function diffBbox(list) {
  if (!list || !list.length) return null;
  let minX = Infinity; let minY = Infinity; let maxX = -1; let maxY = -1;
  for (const [x, y] of list) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
}

// Text is clipped to the bubble outline grown by 2% around the box centre
// (traceShapePath grow = 1.02), so the allowed text area is the Text Box plus
// that documented margin.
function textClipRect(box) {
  const gx = Math.ceil(box.w * 0.01) + 1;
  const gy = Math.ceil(box.h * 0.01) + 1;
  return { x: box.x - gx, y: box.y - gy, w: box.w + gx * 2, h: box.h + gy * 2 };
}

test('E2E-26 F-07: Strict PNG pixel verification (decode real download, independent expected composite)', async ({ page }) => {
  const errors = collectErrors(page);
  test.setTimeout(180_000);
  await boot(page);
  await setAutoTrimOff(page);
  const originalHash = await imageHash(page);
  const original = await decodePng(fs.readFileSync(FIXTURES.page));
  expect(original.width).toBe(PAGE_W);
  expect(original.height).toBe(PAGE_H);

  // 1) Clean through the UI.
  await createCleaningBox(page, CLEAN_RECT);
  await page.waitForFunction(() => window.__mts.currentPage().cleaningBoxes[0].status === 'applied');

  // 2) Export "cleaning only" PNG (no text) from the real download.
  const cleanOnly = await exportPng(page, false);
  const cleanDecoded = await decodePng(cleanOnly.buf);
  const expectedClean = await expectedCleanedPage([CLEAN_RECT]);
  const cleanDiff = comparePixels(cleanDecoded, expectedClean);
  expect(cleanDiff.sameSize).toBe(true);
  expect(cleanDecoded.width).toBe(PAGE_W);
  expect(cleanDecoded.height).toBe(PAGE_H);
  expect(cleanDiff.changedPixels).toBe(0);
  expect(cleanDiff.maxChannelDiff).toBe(0);

  // 3) Create Text Box + Thai text, set font size, wait for fonts and export with text.
  await addTextBox(page, 'สวัสดีครับ');
  const slider = page.locator('#bubbleFontSize');
  await slider.focus();
  for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowRight');
  let p = await getPage(page);
  expect(p.regions[0].fontSize).toBe(20);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(200);
  const textBox = p.regions[0].box;

  const withText = await exportPng(page, true);
  const textDecoded = await decodePng(withText.buf);
  expect(textDecoded.width).toBe(PAGE_W);
  expect(textDecoded.height).toBe(PAGE_H);

  // 4) Text-on PNG vs text-off PNG: differences must be only inside the Text Box.
  const textClip = textClipRect(textBox);
  const textVsClean = comparePixels(textDecoded, cleanDecoded);
  const textReg = regionStats(textVsClean, textClip);
  expect(textVsClean.changedPixels).toBeGreaterThan(0);
  expect(textReg.inside).toBe(textVsClean.changedPixels);
  expect(textReg.outside).toBe(0);

  // 5) Outside the Text Box (+ clip margin) the exported PNG equals the independent expected composite.
  const textVsExpected = comparePixels(textDecoded, expectedClean);
  const outsideStats = regionStats(textVsExpected, textClip);
  expect(outsideStats.outside).toBe(0);

  // 6) Cleaning region: changed vs original only inside the cleaning rectangle,
  //    and every changed pixel is a non-white original pixel turned white.
  const cleanVsOriginal = comparePixels(cleanDecoded, original);
  const cleanReg = regionStats(cleanVsOriginal, CLEAN_RECT);
  expect(cleanReg.outside).toBe(0);
  let nonWhiteInside = 0;
  for (let y = CLEAN_RECT.y; y < CLEAN_RECT.y + CLEAN_RECT.h; y++) {
    for (let x = CLEAN_RECT.x; x < CLEAN_RECT.x + CLEAN_RECT.w; x++) {
      const i = (y * PAGE_W + x) * 4;
      if (original.data[i] !== 255 || original.data[i + 1] !== 255 || original.data[i + 2] !== 255) nonWhiteInside++;
    }
  }
  expect(nonWhiteInside).toBeGreaterThan(0);
  expect(cleanReg.inside).toBe(nonWhiteInside);
  // 7) Outside all allowed regions, the original artwork is byte-identical.
  const outsideClean = cleanVsOriginal.totalPixels - cleanReg.inside;
  expect(outsideClean).toBeGreaterThan(0);

  // 8) Original Image Integrity: the in-memory original image never changed.
  expect(await imageHash(page)).toBe(originalHash);

  const metrics = {
    fixture: 'synthetic-page.png (400x300, NOT a real manga image)',
    exportedCleanPng: cleanOnly.saved,
    exportedTextPng: withText.saved,
    dimensions: { width: cleanDecoded.width, height: cleanDecoded.height },
    cleanOnlyVsExpected: {
      totalPixels: cleanDiff.totalPixels,
      changedPixels: cleanDiff.changedPixels,
      changedRatio: cleanDiff.changedRatio,
      maxChannelDiff: cleanDiff.maxChannelDiff,
      mae: cleanDiff.mae,
    },
    cleaningRegion: { rect: CLEAN_RECT, insideChanged: cleanReg.inside, outsideChanged: cleanReg.outside },
    textOnVsTextOff: {
      totalPixels: textVsClean.totalPixels,
      changedPixels: textVsClean.changedPixels,
      changedRatio: textVsClean.changedRatio,
      maxChannelDiff: textVsClean.maxChannelDiff,
      mae: textVsClean.mae,
      textBox,
      textClipRect: textClip,
      textChangedBbox: diffBbox(textVsClean.changedList),
      textRegionChanged: textReg.inside,
      outsideTextBoxChanged: textReg.outside,
    },
    textOnVsExpectedOutsideTextBox: outsideStats.outside,
    originalImageIntegrity: 'unchanged (canvas hash equal)',
  };
  fs.mkdirSync('.freebuff/phase5/e2e-results', { recursive: true });
  fs.writeFileSync(METRICS_FILE, JSON.stringify(metrics, null, 2));
  console.log('F-07 METRICS', JSON.stringify(metrics));
  expect(errors).toEqual([]);
});

test('E2E-27: export after Undo/Redo (Text and Cleaning) produces the exact expected pixels', async ({ page }) => {
  const errors = collectErrors(page);
  test.setTimeout(180_000);
  await boot(page);
  await setAutoTrimOff(page);
  await createCleaningBox(page, CLEAN_RECT);
  await addTextBox(page, 'ข้อความหนึ่ง');
  const text1 = await exportPng(page, true);
  const decoded1 = await decodePng(text1.buf);

  // Second text edit + export.
  await page.locator('.page-sheet.active .bubble.sel .bubble-edit').fill('ผู้แข็งแกร่งที่สุดในใต้หล้า');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(750);
  const text2 = await exportPng(page, true);
  const decoded2 = await decodePng(text2.buf);
  expect(comparePixels(decoded2, decoded1).changedPixels).toBeGreaterThan(0);

  // Undo Text -> export equals the first export exactly.
  await page.click('#textUndoBtn');
  const afterUndo = await decodePng((await exportPng(page, true)).buf);
  expect(comparePixels(afterUndo, decoded1).changedPixels).toBe(0);

  // Redo Text -> export equals the second export exactly.
  await page.click('#textRedoBtn');
  const afterRedo = await decodePng((await exportPng(page, true)).buf);
  expect(comparePixels(afterRedo, decoded2).changedPixels).toBe(0);

  // Cleaning Undo/Redo: move a box (pending), undo -> exact cleaned composite.
  await page.click('#modeCleanBtn');
  await clickPage(page, CLEAN_RECT.x + 30, CLEAN_RECT.y + 20);
  await dragLocator(page, page.locator('.page-sheet.active .clean-box.sel .clean-move'), 18, 10);
  const movedClean = await decodePng((await exportPng(page, false)).buf);
  const original = await decodePng(fs.readFileSync(FIXTURES.page));
  // A moved box is pending Apply: its old cleaning is gone and nothing is cleaned yet.
  expect(comparePixels(movedClean, original).changedPixels).toBe(0);

  await page.click('[data-tab="clean"]');
  await page.click('#cleanUndoBtn');
  const undoClean = await decodePng((await exportPng(page, false)).buf);
  const expectedClean = await expectedCleanedPage([CLEAN_RECT]);
  expect(comparePixels(undoClean, expectedClean).changedPixels).toBe(0);

  await page.click('#cleanRedoBtn');
  const redoClean = await decodePng((await exportPng(page, false)).buf);
  expect(comparePixels(redoClean, original).changedPixels).toBe(0);
  expect(errors).toEqual([]);
});

test('E2E-28: export after Revert Cleaning restores the original artwork; ZIP export regression', async ({ page }) => {
  const errors = collectErrors(page);
  test.setTimeout(180_000);
  await boot(page);
  await setAutoTrimOff(page);
  const original = await decodePng(fs.readFileSync(FIXTURES.page));
  await createCleaningBox(page, CLEAN_RECT);
  await addTextBox(page, 'น้ำหนึ่งใจเดียวกัน');
  const textBox = (await getPage(page)).regions[0].box;

  // Revert the cleaning box, then export with text off -> original page exactly.
  await page.click('#modeCleanBtn');
  await clickPage(page, CLEAN_RECT.x + 30, CLEAN_RECT.y + 20);
  await page.click('#revertSelectedCleanBtn');
  await page.waitForFunction(() => window.__mts.currentPage().cleaningBoxes[0].reverted === true);
  const revertedClean = await decodePng((await exportPng(page, false)).buf);
  expect(comparePixels(revertedClean, original).changedPixels).toBe(0);

  // With text on: only the Text Box area differs from the original artwork.
  const revertedText = await decodePng((await exportPng(page, true)).buf);
  const diff = comparePixels(revertedText, original);
  expect(diff.changedPixels).toBeGreaterThan(0);
  expect(regionStats(diff, textClipRect(textBox)).outside).toBe(0);

  // ZIP export regression: add a second page with text so the ZIP has 2 PNGs.
  await page.setInputFiles('#fileInput', FIXTURES.alt);
  await page.waitForFunction(() => window.__mts.state.pages.length === 2);
  await page.waitForFunction(() => window.__mts.currentPage().name === 'synthetic-alt');
  await addTextBox(page, 'หน้าที่สอง');
  await page.click('#downloadPageBtn');
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.click('#downloadAllBtn'),
  ]);
  const zipPath = await download.path();
  const zipBuf = fs.readFileSync(zipPath);
  expect(download.suggestedFilename().endsWith('.zip')).toBe(true);
  const JSZip = (await import('jszip')).default;
  const zip = await JSZip.loadAsync(zipBuf);
  const pngNames = Object.keys(zip.files).filter((n) => /\.png$/i.test(n));
  expect(pngNames.length).toBe(2);
  const decodedPages = [];
  for (const name of pngNames) {
    const pngBuf = await zip.file(name).async('nodebuffer');
    const d = await decodePng(pngBuf);
    expect(d.width).toBe(PAGE_W);
    expect(d.height).toBe(PAGE_H);
    decodedPages.push(d);
  }
  // The ZIP contains the reverted page PNG byte-equal to the single-page export.
  expect(decodedPages.some((d) => comparePixels(d, revertedText).changedPixels === 0)).toBe(true);
  expect(errors).toEqual([]);
});
