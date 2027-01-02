// Loads the real public/app.js into Node with a minimal DOM stub.
// Only init() is removed and an export list is appended (same technique as the
// Phase 5.0.12 browser harness). No logic in public/app.js is changed on disk.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { makeCanvas } from './fake-canvas.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../..');
const appPath = path.join(repoRoot, 'public/app.js');
const enginePath = path.join(repoRoot, 'public/clean-engine.js');
const modelPath = path.join(repoRoot, 'public/page-model.js');
const geometryPath = path.join(repoRoot, 'public/ocr-geometry.js');

function stubElement(tag) {
  const el = {
    tagName: String(tag || 'div').toUpperCase(),
    style: {},
    dataset: {},
    children: [],
    hidden: false,
    textContent: '',
    innerHTML: '',
    value: '',
    contentEditable: '',
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    addEventListener() {}, removeEventListener() {}, appendChild() {}, remove() {},
    setAttribute() {}, getAttribute() { return null; }, querySelector() { return null; },
    querySelectorAll() { return []; }, getBoundingClientRect() { return { left: 0, top: 0, width: 0, height: 0 }; },
    focus() {}, blur() {}, click() {}, scrollIntoView() {},
  };
  if (String(tag).toLowerCase() === 'canvas') return makeCanvas(300, 150);
  return el;
}

export async function loadApp() {
  const prevDocument = globalThis.document;
  const prevWindow = globalThis.window;
  const prevLocation = globalThis.location;
  const prevNavigator = globalThis.navigator;
  const prevLocalStorage = globalThis.localStorage;
  const prevRAF = globalThis.requestAnimationFrame;

  globalThis.document = {
    querySelector() { return null; },
    querySelectorAll() { return []; },
    getElementById() { return null; },
    createElement(tag) { return stubElement(tag); },
    addEventListener() {}, removeEventListener() {},
    body: stubElement('body'),
    documentElement: stubElement('html'),
    fonts: { ready: Promise.resolve(), load: async () => {} },
    execCommand() { return false; },
  };
  globalThis.window = {
    addEventListener() {}, removeEventListener() {}, matchMedia() { return { matches: false, addEventListener() {} }; },
    getComputedStyle() { return {}; },
    location: { href: 'http://127.0.0.1/', pathname: '/', search: '', origin: 'http://127.0.0.1' },
    innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1,
    requestAnimationFrame(cb) { return setTimeout(() => cb(Date.now()), 0); },
    cancelAnimationFrame() {},
    ResizeObserver: class { observe() {} disconnect() {} },
  };
  globalThis.location = globalThis.window.location;
  try { Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node-test', language: 'th', languages: ['th'] }, configurable: true }); } catch {}
  if (!globalThis.localStorage) {
    const store = new Map();
    globalThis.localStorage = {
      getItem(k) { return store.has(k) ? store.get(k) : null; },
      setItem(k, v) { store.set(k, String(v)); },
      removeItem(k) { store.delete(k); },
    };
  }
  globalThis.requestAnimationFrame = globalThis.window.requestAnimationFrame;
  if (!globalThis.ResizeObserver) globalThis.ResizeObserver = globalThis.window.ResizeObserver;
  if (!globalThis.Image) globalThis.Image = class { constructor() { this.naturalWidth = 1; this.naturalHeight = 1; } decode() { return Promise.resolve(); } };
  if (!globalThis.fetch) globalThis.fetch = async () => { throw new Error('network disabled in tests'); };

  const src = fs.readFileSync(appPath, 'utf8');
  let mod = src.replace(/from '\.\/clean-engine\.js'/g, `from '${pathToFileURL(enginePath).href}'`);
  mod = mod.replace(/from '\.\/page-model\.js'/g, `from '${pathToFileURL(modelPath).href}'`);
  mod = mod.replace("from './ocr-geometry.js'", `from '${pathToFileURL(geometryPath).href}'`);
  const initRe = /\ninit\(\);\s*$/;
  if (!initRe.test(mod)) throw new Error('app.js init() marker not found');
  mod = mod.replace(initRe, '\n');
  mod += `\nexport { state, pageViews, els, inpaintRegion, inpaintRect, fillErase, cleanRegion, evaluateCleanSafety, recordCleanSafety,\n  applyMaskClean, capturePatch, drawPatch, drawBase, commitHistory, undoPage, redoPage, snapshotPage, restoreSnapshot,\n  bubblePoly, getSrcCanvas, autoBg, ensureStage, renderOverlays, afterHistory, currentPage, revertClean, recleanRegion,\n  hasContent, renderBubbleList, syncEditorMeta, toggleButtons, renderCleanPanel,\n  ensurePageModel, ensureCleaningLayer, paintPage, renderPageCanvas, exportPage, pageHasOutput,\n  undoText, redoText, undoCleaning, redoCleaning, updateUndoButtons, removeRegion, addManualBox,\n  createCleaningBox, updateCleaningBox, deleteCleaningBox,\n  selectCleanBox, deselectCleanBox, applySelectedCleanBox, revertSelectedCleanBox, deleteSelectedCleanBox,\n  setEditorMode, updateModeButtons, applyMaskToBox, validateEditedPolygon, layoutText, measureParts,
  wrapRunsAsLines, lineHeightFor, wrapModeFor, tokenize, splitGraphemes, fitText };\n`;
  const tmp = path.join(os.tmpdir(), `mts-app-under-test-${process.pid}-${Date.now()}.mjs`);
  fs.writeFileSync(tmp, mod, 'utf8');
  try {
    const app = await import(pathToFileURL(tmp).href);
    return app;
  } finally {
    try { fs.unlinkSync(tmp); } catch {}
  }
}

export function makeAppCanvas(w, h) {
  return makeCanvas(w, h);
}
