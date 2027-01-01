// Phase 5.0.19 — Performance & Memory check on synthetic long pages.
// 304x2048 and 559x2048 are SYNTHETIC performance fixtures, not real pages.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import { boot, collectErrors, getPage, dragLocator, decodePng, FIXTURES, SYNTH } from './helpers.mjs';

const RESULTS = [];

async function measure(page, name, fixture) {
  const errors = collectErrors(page);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await boot(page, [fixture]);
  // Force the page's own dimensions for coordinate math.
  const dims = await page.evaluate(() => {
    const p = window.__mts.currentPage();
    return { w: p.width, h: p.height };
  });
  const W = dims.w; const H = dims.h;
  await page.click('[data-tab="style"]');
  if (await page.locator('#styleAutoTrim').isChecked()) {
    await page.locator('label.switch:has(#styleAutoTrim)').click();
  }
  // Scroll the canvas to the top so the first band is visible.
  await page.evaluate(() => { document.querySelector('#canvasScroll').scrollTop = 0; });
  await page.waitForTimeout(150);
  const ob = await page.locator('.page-sheet.active .overlay').boundingBox();
  // First black band starts at y=60; pick a rect fully inside the visible top area.
  const rect = { x: 40, y: 55, w: W - 80, h: 65 };
  const sx = (v) => ob.x + (v / W) * ob.width;
  const sy = (v) => ob.y + (v / H) * ob.height;
  const memBefore = await page.evaluate(() => (performance.memory ? performance.memory.usedJSHeapSize : null));

  await page.click('#modeCleanBtn');
  const t0 = Date.now();
  await page.mouse.move(sx(rect.x), sy(rect.y));
  await page.mouse.down();
  await page.mouse.move(sx(rect.x + rect.w), sy(rect.y + rect.h), { steps: 6 });
  await page.mouse.up();
  await page.waitForFunction(() => {
    const b = window.__mts.currentPage().cleaningBoxes[0];
    return b && b.status === 'applied';
  }, null, { timeout: 20000 });
  const applyMs = Date.now() - t0;

  // Text editing latency: create a Text Box and type.
  await page.click('#modeTextBtn');
  const t1 = Date.now();
  await page.click('#addBoxBtn');
  await page.locator('.page-sheet.active .bubble.sel .bubble-edit').fill('น้ำหนึ่งใจเดียวกัน กำลังทดสอบ');
  await page.keyboard.press('Escape');
  const textEditMs = Date.now() - t1;
  await page.waitForTimeout(750);

  // Export time (real PNG download).
  await page.click('#downloadPageBtn');
  const chk = page.locator('#exportTextChk');
  if (!(await chk.isChecked())) await page.locator('.export-check').click();
  const t2 = Date.now();
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#exportPngBtn')]);
  const exportMs = Date.now() - t2;
  const buf = fs.readFileSync(await download.path());
  const decoded = await decodePng(buf);
  expect(decoded.width).toBe(W);
  expect(decoded.height).toBe(H);
  const memAfter = await page.evaluate(() => (performance.memory ? performance.memory.usedJSHeapSize : null));
  const p = await getPage(page);
  expect(p.cleaningBoxes[0].status).toBe('applied');
  expect(p.regions[0].translation).toBe('น้ำหนึ่งใจเดียวกัน กำลังทดสอบ');
  expect(errors).toEqual([]);

  const res = {
    fixture: name,
    size: `${W}x${H}`,
    kind: 'SYNTHETIC performance fixture (NOT a real page)',
    createAndApplyCleanMs: applyMs,
    createTextBoxAndTypeMs: textEditMs,
    exportPngMs: exportMs,
    pngBytes: buf.length,
    heapBeforeBytes: memBefore,
    heapAfterBytes: memAfter,
  };
  RESULTS.push(res);
  console.log('PERF', JSON.stringify(res));
}

test('PERF: synthetic long pages 304x2048 and 559x2048', async ({ page }) => {
  test.setTimeout(180_000);
  await measure(page, 'synthetic-long-304x2048', FIXTURES.long304);
  await measure(page, 'synthetic-long-559x2048', FIXTURES.long559);
  fs.mkdirSync('.freebuff/phase5/e2e-results', { recursive: true });
  fs.writeFileSync('.freebuff/phase5/e2e-results/perf-results.json', JSON.stringify(RESULTS, null, 2));
});
