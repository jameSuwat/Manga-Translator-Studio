// Phase 5.0.19 — Synthetic Test Fixtures for browser E2E.
// These are NOT real manga images. They are generated flat-color pages used
// only to exercise the editor workflow, export and pixel comparisons.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PNG } from 'pngjs';

function pngFromPixels(W, H, paint) {
  const png = new PNG({ width: W, height: H });
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const [r, g, b, a = 255] = paint(x, y);
      const i = (y * W + x) * 4;
      png.data[i] = r;
      png.data[i + 1] = g;
      png.data[i + 2] = b;
      png.data[i + 3] = a;
    }
  }
  return PNG.sync.write(png);
}

function inRect(x, y, r) {
  return x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;
}

// Synthetic page spec (all coordinates in pixels):
//  - flat white background
//  - one black "text" block inside CLEAN_BOX (the text the cleaning removes)
//  - one thin border rectangle around the bubble area
export const SYNTH = {
  W: 400,
  H: 300,
  CLEAN_BOX: { x: 60, y: 60, w: 160, h: 70 },
  TEXT_BLOCKS: [
    { x: 72, y: 72, w: 136, h: 10 },
    { x: 80, y: 90, w: 120, h: 10 },
    { x: 96, y: 108, w: 88, h: 10 },
  ],
  BORDER: { x: 40, y: 40, w: 200, h: 110 },
  TEXTBOX: { x: 70, y: 170, w: 200, h: 80 },
};

export function syntheticPagePng() {
  const { W, H, TEXT_BLOCKS, BORDER, CLEAN_BOX } = SYNTH;
  return pngFromPixels(W, H, (x, y) => {
    // Border of the fake bubble: a 2px frame around BORDER.
    if (inRect(x, y, BORDER)) {
      const inner = inRect(x, y, { x: BORDER.x + 2, y: BORDER.y + 2, w: BORDER.w - 4, h: BORDER.h - 4 });
      if (!inner) return [20, 20, 20];
    }
    if (TEXT_BLOCKS.some((r) => inRect(x, y, r))) return [16, 16, 16];
    // A pale colored panel below the bubble, so text-on-color is also covered.
    if (inRect(x, y, { x: 300, y: 40, w: 70, h: 110 })) return [210, 225, 245];
    if (CLEAN_BOX && inRect(x, y, { x: 300, y: 170, w: 70, h: 60 })) return [250, 240, 200];
    return [255, 255, 255];
  });
}

// Extra synthetic pages for multi-page switching and long-page performance.
export function syntheticAltPng(seed = 1) {
  const W = 400;
  const H = 300;
  return pngFromPixels(W, H, (x, y) => {
    if (x >= 80 && x < 300 && y >= 100 && y < 140) return [10, 10, 10];
    if (seed % 2 === 1 && x >= 30 && x < 90 && y >= 30 && y < 90) return [180, 60, 60];
    return [245, 245, 250];
  });
}

// Phase 5.0.20 — synthetic page with two separate black text blocks (A and B)
// for per-box Mask ownership / revert pixel tests. NOT a real manga image.
export const TWO = {
  W: 400, H: 300,
  BLOCK_A: { x: 70, y: 70, w: 120, h: 20 },
  BLOCK_B: { x: 240, y: 170, w: 100, h: 20 },
  BOX_A: { x: 55, y: 55, w: 150, h: 50 },
  BOX_B: { x: 225, y: 155, w: 130, h: 50 },
};

export function syntheticTwoTextPng() {
  const { W, H, BLOCK_A, BLOCK_B } = TWO;
  return pngFromPixels(W, H, (x, y) => {
    if (inRect(x, y, BLOCK_A)) return [16, 16, 16];
    if (inRect(x, y, BLOCK_B)) return [16, 16, 16];
    return [255, 255, 255];
  });
}

export function syntheticLongPng(W, H) {
  return pngFromPixels(W, H, (x, y) => {
    // Repeated black text bars on a flat white background.
    const band = y % 160;
    if (band >= 60 && band < 80 && x >= 40 && x < W - 40) return [15, 15, 15];
    if (band >= 90 && band < 110 && x >= 70 && x < W - 70) return [15, 15, 15];
    return [255, 255, 255];
  });
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mts-e2e-fixtures-'));

function write(name, buf) {
  const p = path.join(dir, name);
  fs.writeFileSync(p, buf);
  return p;
}

export const FIXTURES = {
  dir,
  page: write('synthetic-page.png', syntheticPagePng()),
  two: write('synthetic-two.png', syntheticTwoTextPng()),
  long800: write('synthetic-long-800x4000.png', syntheticLongPng(800, 4000)),
  long1080: write('synthetic-long-1080x6000.png', syntheticLongPng(1080, 6000)),
  alt: write('synthetic-alt.png', syntheticAltPng(1)),
  long304: write('synthetic-long-304x2048.png', syntheticLongPng(304, 2048)),
  long559: write('synthetic-long-559x2048.png', syntheticLongPng(559, 2048)),
};

export function cleanupFixtures() {
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
}
