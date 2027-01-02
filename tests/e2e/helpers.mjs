// Phase 5.0.19 — shared helpers for the browser E2E tests.
// All assertions go through real UI interactions; window.__mts is only read
// to inspect state (fixture seeding via addFixtureRegions is clearly marked).
import { expect } from '@playwright/test';
import { FIXTURES, SYNTH } from './fixtures.mjs';

export const PAGE_W = SYNTH.W;
export const PAGE_H = SYNTH.H;

export function collectErrors(page) {
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  page.on('pageerror', (e) => errors.push('pageerror: ' + String(e)));
  return errors;
}

export async function boot(page, files = [FIXTURES.page]) {
  await page.addInitScript(() => {
    const confirm = window.confirm.bind(window);
    window.confirm = message => {
      if (!message.includes('กล่องที่ควรตรวจสอบผลคลีน')) return confirm(message);
      window.lastExportWarning = message;
      return window.allowReviewExport !== false;
    };
  });
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.click('#newProjectBtn');
  await page.fill('#projectNameInput', 'E2E Synth');
  await page.click('#projectCreateBtn');
  await page.fill('#chapterNameInput', 'EP1');
  await page.click('#createChapterBtn');
  await page.setInputFiles('#fileInput', files);
  await page.waitForFunction((n) => Boolean(window.__mts && window.__mts.state.pages.length === n && window.__mts.currentPage()), files.length);
  await expect(page.locator('.page-sheet.active canvas')).toBeVisible();
  // Zoom out so the whole synthetic page fits the viewport for pointer drags.
  await page.click('#zoomOut');
  await page.click('#zoomOut');
  await page.click('#zoomOut');
}

export async function overlayBox(page, sheetIndex = 0) {
  const overlay = page.locator('.page-sheet').nth(sheetIndex).locator('.overlay');
  await overlay.scrollIntoViewIfNeeded();
  const b = await overlay.boundingBox();
  if (!b) throw new Error('overlay not visible');
  return b;
}

export function pagePoint(b, x, y, W = PAGE_W, H = PAGE_H) {
  return { x: b.x + (x / W) * b.width, y: b.y + (y / H) * b.height };
}

export async function dragPage(page, from, to, steps = 8, sheetIndex = 0) {
  const b = await overlayBox(page, sheetIndex);
  const a = pagePoint(b, from[0], from[1]);
  const c = pagePoint(b, to[0], to[1]);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(c.x, c.y, { steps });
  await page.mouse.up();
}

export async function clickPage(page, x, y, sheetIndex = 0) {
  const b = await overlayBox(page, sheetIndex);
  const p = pagePoint(b, x, y);
  await page.mouse.click(p.x, p.y);
}

export async function dragLocator(page, locator, dx, dy) {
  await locator.scrollIntoViewIfNeeded();
  const bb = await locator.boundingBox();
  if (!bb) throw new Error('drag target not visible');
  const cx = bb.x + bb.width / 2;
  const cy = bb.y + bb.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + dx, cy + dy, { steps: 8 });
  await page.mouse.up();
}

export async function getPage(page) {
  return page.evaluate(() => {
    const p = window.__mts.currentPage();
    if (!p) return null;
    return {
      id: p.id,
      width: p.width,
      height: p.height,
      editorMode: window.__mts.state.editorMode,
      selectedId: window.__mts.state.selectedId,
      selectedCleanId: window.__mts.state.selectedCleanId,
      polyEdit: window.__mts.state.polyEdit,
      layerKey: p._cleaningLayerKey,
      imgClean: Boolean(p.imgClean),
      cleaningBoxes: (p.cleaningBoxes || []).map((b) => ({
        id: b.id, kind: b.kind, box: { ...b.box }, polygon: b.polygon, status: b.status,
        reverted: Boolean(b.reverted), pendingApply: Boolean(b.pendingApply),
        reasons: b.reasons || [], result: b.result ? { verified: Boolean(b.result.verified), kind: b.result.kind || null } : null,
      })),
      regions: (p.regions || []).map((r) => ({
        id: r.id, box: { ...r.box }, translation: r.translation, fontSize: r.fontSize, align: r.align, color: r.color,
        wrapping: r.wrapping, lineHeight: r.lineHeight, autoFit: Boolean(r.autoFit),
      })),
      textBoxes: (p.textBoxes || []).length,
      textHistory: { undo: p.textHistory.undo.length, redo: p.textHistory.redo.length },
      cleaningHistory: { undo: p.cleaningHistory.undo.length, redo: p.cleaningHistory.redo.length },
    };
  });
}

export async function createCleaningBox(page, rect, sheetIndex = 0) {
  await page.click('#modeCleanBtn');
  await dragPage(page, [rect.x, rect.y], [rect.x + rect.w, rect.y + rect.h], 8, sheetIndex);
  await page.waitForFunction(() => window.__mts.currentPage().cleaningBoxes.length >= 1);
}

export async function addTextBox(page, text) {
  if ((await page.evaluate(() => window.__mts.state.editorMode)) !== 'text') {
    await page.click('#modeTextBtn');
  }
  // The "เพิ่มกล่อง" button lives in the boxes tab; make sure that pane is visible.
  await page.click('[data-tab="boxes"]');
  await page.click('#addBoxBtn');
  await page.waitForFunction(() => {
    const p = window.__mts.currentPage();
    return p.regions.length > 0 && Boolean(window.__mts.state.selectedId);
  });
  if (text !== undefined) {
    await page.locator('.page-sheet.active .bubble.sel .bubble-edit').fill(text);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(750);
  }
}

export async function pngFromDownload(download) {
  const path = await download.path();
  const fs = await import('node:fs');
  return { path, buf: fs.readFileSync(path) };
}

export { FIXTURES, SYNTH };

// Decodes a PNG buffer to { width, height, data } (RGBA) using pngjs.
export async function decodePng(buf) {
  const { PNG } = await import('pngjs');
  const png = PNG.sync.read(buf);
  return { width: png.width, height: png.height, data: png.data };
}

// Independent expected composite for the synthetic page: the original fixture
// pixels with one cleaning rectangle replaced by flat white (the ring around
// that rectangle is pure white in the fixture, so a flat fill is expected).
export async function expectedCleanedPage(cleanRects) {
  const { PNG } = await import('pngjs');
  const fs = await import('node:fs');
  const src = PNG.sync.read(fs.readFileSync(FIXTURES.page));
  const out = Buffer.from(src.data);
  for (const r of cleanRects) {
    for (let y = r.y; y < r.y + r.h; y++) {
      for (let x = r.x; x < r.x + r.w; x++) {
        const i = (y * src.width + x) * 4;
        out[i] = 255;
        out[i + 1] = 255;
        out[i + 2] = 255;
        out[i + 3] = 255;
      }
    }
  }
  return { width: src.width, height: src.height, data: out };
}

export function comparePixels(actual, expected, opts = {}) {
  const W = actual.width;
  const H = actual.height;
  if (expected.width !== W || expected.height !== H) {
    return { sameSize: false, actualSize: [W, H], expectedSize: [expected.width, expected.height] };
  }
  const A = actual.data;
  const E = expected.data;
  let changed = 0;
  let maxDiff = 0;
  let sumAbs = 0;
  const changedList = [];
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const dr = Math.abs(A[i] - E[i]);
      const dg = Math.abs(A[i + 1] - E[i + 1]);
      const db = Math.abs(A[i + 2] - E[i + 2]);
      const da = Math.abs(A[i + 3] - E[i + 3]);
      const d = Math.max(dr, dg, db, da);
      if (d > 0) {
        changed++;
        changedList.push([x, y]);
      }
      if (d > maxDiff) maxDiff = d;
      sumAbs += dr + dg + db + da;
    }
  }
  return {
    sameSize: true,
    width: W,
    height: H,
    totalPixels: W * H,
    changedPixels: changed,
    changedRatio: changed / (W * H),
    maxChannelDiff: maxDiff,
    mae: sumAbs / (W * H * 4),
    changedList,
  };
}

export function regionStats(diff, rect) {
  if (!diff.changedList) return { changed: 0 };
  let inside = 0;
  let outside = 0;
  for (const [x, y] of diff.changedList) {
    const inRect = x >= rect.x && x < rect.x + rect.w && y >= rect.y && y < rect.y + rect.h;
    if (inRect) inside++;
    else outside++;
  }
  return { inside, outside };
}
