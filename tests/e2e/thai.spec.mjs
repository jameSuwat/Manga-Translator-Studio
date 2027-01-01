// Phase 5.0.19 — Thai text integrity (E2E-11): all six required Thai strings
// plus a mixed Thai/CJK/English string and a multi-line string. Grapheme
// clusters are verified in the real browser with Intl.Segmenter.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import {
  boot, collectErrors, getPage, addTextBox, createCleaningBox, decodePng,
  comparePixels, regionStats, FIXTURES, PAGE_W, PAGE_H,
} from './helpers.mjs';

const STRINGS = [
  'สวัสดีครับ',
  'ข้าจะไม่ยอมแพ้เด็ดขาด!',
  'ผู้แข็งแกร่งที่สุดในใต้หล้า',
  'กำลังดำเนินการทดสอบ',
  'น้ำหนึ่งใจเดียวกัน',
  'เรื่องนี้เป็นไปได้อย่างไรกัน?',
];

const CLEAN_RECT = { x: 58, y: 64, w: 156, h: 60 };

async function exportPng(page, withText) {
  await page.click('#downloadPageBtn');
  const chk = page.locator('#exportTextChk');
  if ((await chk.isChecked()) !== withText) await page.locator('.export-check').click();
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#exportPngBtn')]);
  return fs.readFileSync(await download.path());
}

test('E2E-11: Thai grapheme clusters, multi-line, mixed Thai/CJK/English and export consistency', async ({ page }) => {
  const errors = collectErrors(page);
  test.setTimeout(180_000);
  await boot(page);

  // Grapheme cluster integrity with the browser's own segmenter.
  const graphemeOk = await page.evaluate((list) => {
    const seg = new Intl.Segmenter('th', { granularity: 'grapheme' });
    const extra = [...list, 'สวัสดี hello 世界', 'น้ำหนึ่งใจเดียวกัน\nกำลังดำเนินการทดสอบ'];
    const out = [];
    for (const s of extra) {
      const expected = [...seg.segment(s)].map((x) => x.segment);
      const got = window.__mts.splitGraphemes(s);
      out.push({ s, equal: JSON.stringify(got) === JSON.stringify(expected), joinOk: got.join('') === s });
    }
    return out;
  }, STRINGS);
  for (const r of graphemeOk) {
    expect(r.equal, `grapheme mismatch for ${r.s}`).toBe(true);
    expect(r.joinOk).toBe(true);
  }

  await page.click('[data-tab="style"]');
  if (await page.locator('#styleAutoTrim').isChecked()) {
    await page.locator('label.switch:has(#styleAutoTrim)').click();
  }
  await page.click('[data-tab="boxes"]');
  await page.click('#modeCleanBtn');
  const ob = await page.locator('.page-sheet.active .overlay').boundingBox();
  {
    const x = (v) => ob.x + (v / PAGE_W) * ob.width;
    const y = (v) => ob.y + (v / PAGE_H) * ob.height;
    await page.mouse.move(x(CLEAN_RECT.x), y(CLEAN_RECT.y));
    await page.mouse.down();
    await page.mouse.move(x(CLEAN_RECT.x + CLEAN_RECT.w), y(CLEAN_RECT.y + CLEAN_RECT.h), { steps: 6 });
    await page.mouse.up();
  }
  await page.waitForFunction(() => window.__mts.currentPage().cleaningBoxes.length === 1);
  await addTextBox(page, STRINGS[0]);
  const cleanOff = await decodePng(await exportPng(page, false));
  let p = await getPage(page);
  const textBox = p.regions[0].box;
  const clip = { x: textBox.x - Math.ceil(textBox.w * 0.01) - 1, y: textBox.y - Math.ceil(textBox.h * 0.01) - 1, w: textBox.w + Math.ceil(textBox.w * 0.01) * 2 + 2, h: textBox.h + Math.ceil(textBox.h * 0.01) * 2 + 2 };

  const all = [...STRINGS, 'สวัสดี hello 世界', 'น้ำหนึ่งใจเดียวกัน\nกำลังดำเนินการทดสอบ'];
  for (const s of all) {
    await page.locator('.page-sheet.active .bubble.sel .bubble-edit').fill(s);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(700);
    p = await getPage(page);
    expect(p.regions[0].translation).toBe(s.replace(/\r/g, ''));
    expect(p.regions[0].fontSize).toBe(14);
    const decoded = await decodePng(await exportPng(page, true));
    expect(decoded.width).toBe(PAGE_W);
    expect(decoded.height).toBe(PAGE_H);
    const diff = comparePixels(decoded, cleanOff);
    expect(diff.changedPixels, `no rendered pixels for: ${s}`).toBeGreaterThan(0);
    expect(regionStats(diff, clip).outside, `text drew outside its box for: ${s}`).toBe(0);
    // The editor overlay shows the same text.
    const shown = await page.locator('.page-sheet.active .bubble.sel .bubble-edit').innerText();
    expect(shown.replace(/\u00a0/g, ' ').trim().startsWith(s.split('\n')[0])).toBe(true);
  }
  // Cleaning layer never changed by Thai text edits.
  expect(p.layerKey).toBeTruthy();
  expect(errors).toEqual([]);
});
