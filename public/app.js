import { readProviderGeometry, mapOcrGeometry } from './ocr-geometry.js';
import { peelFill, fillInpaint, dilateMask, euclidColor, adaptiveTolerance, ringMedianColor, analyzeRing,
  CLEAN_SAFETY, validateCleaningPolygon, insetPolygon, clipMaskToPolygon, checkMaskCoverage, polygonArea, polygonsOverlap,
  polygonSelfIntersects, analyzeBoundary, boundaryIndex, buildGlyphMask, inspectGlyphResidual, validateGlyphReclean } from './clean-engine.js';
import { QUALITY, approved, canRenderTextBox, dependencies, geometryKey, invalidateReview,
  registerResult, reviewable, reviewResult, stageDraft, CLEAN_STATUS, migratePageModel, cleaningSpecFor, createCleaningBox,
  updateCleaningBox, deleteCleaningBox, setCleaningBoxStatus,
  snapshotTextState, restoreTextState, snapshotCleaningState, restoreCleaningState,
  historyPush, historyUndo, historyRedo, historyCanUndo, historyCanRedo,
  sanitizeGeometry, sanitizePolygon, syncTextBoxesFromRegions,
  sanitizeLineHeight, sanitizeWrapping, sanitizeFontSize, geometryNeedsReview, LINE_HEIGHT, AUTO_FIT_LIMITS, TEXT_WRAPPING } from './page-model.js';

const FONT_STACK = '"Noto Sans Thai", "Leelawadee UI", "Sarabun", "Segoe UI", Tahoma, sans-serif';
const FONT_STACKS = {
  sans: FONT_STACK,
  serif: '"Noto Serif Thai", "Angsana New", "Browallia New", Georgia, serif',
  hand: '"Mali", "Itim", "Leelawadee UI", cursive',
  display: '"Kanit", "Leelawadee UI", "Segoe UI", sans-serif',
};
const LINE_H = 1.3;
// Extra room (in em) above the first line for Thai top vowels and tone marks
// (ิ ี ึ ื ั ่ ้ ๊ ๋ ำ), which rise above the normal line box.
const TOP_MARK = 0.3;
const LANG_TAG = { th: 'th', en: 'en', ja: 'ja', zh: 'zh', ko: 'ko' };
const TERM_TYPES = {
  character: 'ตัวละคร',
  place: 'สถานที่',
  technique: 'วิชา / ท่าไม้ตาย',
  item: 'ไอเทม',
  org: 'องค์กร',
  other: 'อื่น ๆ',
};

const $ = (sel, root = document) => root.querySelector(sel);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const uid = () => Math.random().toString(36).slice(2, 10);
const pad2 = (n) => String(n).padStart(2, '0');

const state = {
  view: 'home',
  projects: [],
  currentProjectId: null,
  currentChapterId: null,
  pages: [],
  currentId: null,
  lang: 'th',
  config: null,
  settings: null,
  tempApiKey: '',
  selectedModel: '',
  modelLoadError: false,
  models: null,
  modelSource: 'static',
  translatingAll: false,
  showOriginal: false,
  zoom: 1,
  activeTab: 'boxes',
  selectedId: null,
  pickColor: false,
  cleanMode: false,
  pickTextMode: false,
  // Phase 5.0.19: independent editor modes. 'clean' = cleaning boxes only,
  // 'text' = text boxes only. Switching mode never deletes data.
  editorMode: 'text',
  selectedCleanId: null,
  polyEdit: false,
  selectedVertex: null,
  // Browser cleaning engine settings (no API cost).
  clean: { mode: 'auto', strength: 50 },
  exportSel: null,
  exportText: true,
  job: null,
  style: {
    preset: 'auto',
    autoTrim: true,
    fontSize: 14,
    textColor: '#000000',
    boxColor: '#ffffff',
    opacity: 100,
    outline: true,
    strokeColor: '#ffffff',
    colorTouched: false,
    boxTouched: false,
  },
};

const els = {
  homeView: $('#homeView'),
  chaptersView: $('#chaptersView'),
  shell: $('#shell'),
  chBackBtn: $('#chBackBtn'),
  chaptersProjectName: $('#chaptersProjectName'),
  chaptersCountLabel: $('#chaptersCountLabel'),
  chapterNameInput: $('#chapterNameInput'),
  createChapterBtn: $('#createChapterBtn'),
  chapterGrid: $('#chapterGrid'),
  chapterEmpty: $('#chapterEmpty'),
  projectCount: $('#projectCount'),
  projectGrid: $('#projectGrid'),
  projectEmpty: $('#projectEmpty'),
  newProjectBtn: $('#newProjectBtn'),
  projectModal: $('#projectModal'),
  projectNameInput: $('#projectNameInput'),
  projectCreateBtn: $('#projectCreateBtn'),
  projectCancelBtn: $('#projectCancelBtn'),
  settingsBtn: $('#settingsBtn'),
  bannerSettingsBtn: $('#bannerSettingsBtn'),
  settingsModal: $('#settingsModal'),
  settingsCloseBtn: $('#settingsCloseBtn'),
  settingsDoneBtn: $('#settingsDoneBtn'),
  keyList: $('#keyList'),
  keyCount: $('#keyCount'),
  rotateKeys: $('#rotateKeys'),
  keyLabelInput: $('#keyLabelInput'),
  keyValueInput: $('#keyValueInput'),
  addKeyBtn: $('#addKeyBtn'),
  modelSelect: $('#modelSelect'),
  modelHint: $('#modelHint'),
  modelInput: $('#modelInput'),
  modelSource: $('#modelSource'),
  modelReloadBtn: $('#modelReloadBtn'),
  envModelLabel: $('#envModelLabel'),
  settingsBaseUrl: $('#settingsBaseUrl'),
  tempKeyInput: $('#tempKeyInput'),
  tempKeyShowBtn: $('#tempKeyShowBtn'),
  tempKeySaveBtn: $('#tempKeySaveBtn'),
  tempKeyClearBtn: $('#tempKeyClearBtn'),
  tempKeyTestBtn: $('#tempKeyTestBtn'),
  tempKeyRefreshModelsBtn: $('#tempKeyRefreshModelsBtn'),
  tempKeyStatus: $('#tempKeyStatus'),
  setupBanner: $('#setupBanner'),
  bannerModel: $('#bannerModel'),
  langSelect: $('#langSelect'),
  dropzone: $('#dropzone'),
  fileInput: $('#fileInput'),
  pageCount: $('#pageCount'),
  deletePageBtn: $('#deletePageBtn'),
  mergeNextBtn: $('#mergeNextBtn'),
  translateAllBtn: $('#translateAllBtn'),
  translateAllLabel: $('#translateAllLabel'),
  downloadAllBtn: $('#downloadAllBtn'),
  emptyState: $('#emptyState'),
  editor: $('#editor'),
  chapterTitle: $('#chapterTitle'),
  boxTabCount: $('#boxTabCount'),
  retranslateBtn: $('#retranslateBtn'),
  retranslateLabel: $('#retranslateLabel'),
  addBoxBtn: $('#addBoxBtn'),
  cleanToolBtn: $('#cleanToolBtn'),
  cleanBubbleBtn: $('#cleanBubbleBtn'),
  pickTextBtn: $('#pickTextBtn'),
  downloadPageBtn: $('#downloadPageBtn'),
  exportPngBtn: $('#exportPngBtn'),
  exportLongBtn: $('#exportLongBtn'),
  exportMenu: $('#exportMenu'),
  bubbleList: $('#bubbleList'),
  bubbleTools: $('#bubbleTools'),
  btTitle: $('#btTitle'),
  bubbleShape: $('#bubbleShape'),
  bubbleFont: $('#bubbleFont'),
  rotRange: $('#rotRange'),
  rotVal: $('#rotVal'),
  skewXRange: $('#skewXRange'),
  skewXVal: $('#skewXVal'),
  skewYRange: $('#skewYRange'),
  skewYVal: $('#skewYVal'),
  angleRange: $('#angleRange'),
  angleVal: $('#angleVal'),
  sizeRange: $('#sizeRange'),
  sizeVal: $('#sizeVal'),
  offXRange: $('#offXRange'),
  offXVal: $('#offXVal'),
  offYRange: $('#offYRange'),
  offYVal: $('#offYVal'),
  pickColorBtn: $('#pickColorBtn'),
  bubbleImgBtn: $('#bubbleImgBtn'),
  bubbleImgClearBtn: $('#bubbleImgClearBtn'),
  bubbleResetBtn: $('#bubbleResetBtn'),
  bubbleRecleanBtn: $('#bubbleRecleanBtn'),
  selColor: $('#selColor'),
  selSize: $('#selSize'),
  selFont: $('#selFont'),
  selBold: $('#selBold'),
  selItalic: $('#selItalic'),
  selReset: $('#selReset'),
  bubbleImgInput: $('#bubbleImgInput'),
  stylePreset: $('#stylePreset'),
  styleAutoTrim: $('#styleAutoTrim'),
  styleFont: $('#styleFont'),
  styleFontVal: $('#styleFontVal'),
  styleTextColor: $('#styleTextColor'),
  styleTextHex: $('#styleTextHex'),
  styleBoxColor: $('#styleBoxColor'),
  styleBoxHex: $('#styleBoxHex'),
  styleOpacity: $('#styleOpacity'),
  styleOpacityVal: $('#styleOpacityVal'),
  styleOutline: $('#styleOutline'),
  styleStrokeColor: $('#styleStrokeColor'),
  styleStrokeHex: $('#styleStrokeHex'),
  memCount: $('#memCount'),
  memStats: $('#memStats'),
  memEmpty: $('#memEmpty'),
  clearMemoryBtn: $('#clearMemoryBtn'),
  addTermBtn: $('#addTermBtn'),
  termForm: $('#termForm'),
  termSource: $('#termSource'),
  termTarget: $('#termTarget'),
  termType: $('#termType'),
  termCancelBtn: $('#termCancelBtn'),
  termSearch: $('#termSearch'),
  glossaryList: $('#glossaryList'),
  showOriginal: $('#showOriginal'),
  zoomOut: $('#zoomOut'),
  zoomIn: $('#zoomIn'),
  zoomFit: $('#zoomFit'),
  zoomLabel: $('#zoomLabel'),
  backBtn: $('#backBtn'),
  canvasScroll: $('#canvasScroll'),
  stage: $('#stage'),
  canvas: null,
  overlay: null,
  jobBar: $('#jobBar'),
  jobLabel: $('#jobLabel'),
  jobFill: $('#jobFill'),
  jobCancelBtn: $('#jobCancelBtn'),
  undoBtn: $('#undoBtn'),
  redoBtn: $('#redoBtn'),
  modeCleanBtn: $('#modeCleanBtn'),
  modeTextBtn: $('#modeTextBtn'),
  cleanBoxPanel: $('#cleanBoxPanel'),
  cleanBoxStatus: $('#cleanBoxStatus'),
  cleanBoxInfo: $('#cleanBoxInfo'),
  applySelectedCleanBtn: $('#applySelectedCleanBtn'),
  revertSelectedCleanBtn: $('#revertSelectedCleanBtn'),
  editCleanPolyBtn: $('#editCleanPolyBtn'),
  resetCleanPolyBtn: $('#resetCleanPolyBtn'),
  editCleanMaskBtn: $('#editCleanMaskBtn'),
  previewSelectedCleanBtn: $('#previewSelectedCleanBtn'),
  deleteSelectedCleanBtn: $('#deleteSelectedCleanBtn'),
  cleanPreviewWrap: $('#cleanPreviewWrap'),
  cleanPreviewCanvas: $('#cleanPreviewCanvas'),
  bubbleFontSize: $('#bubbleFontSize'),
  bubbleFontSizeVal: $('#bubbleFontSizeVal'),
  bubbleAlign: $('#bubbleAlign'),
  bubbleWrap: $('#bubbleWrap'),
  bubbleLineHeight: $('#bubbleLineHeight'),
  bubbleLineHeightVal: $('#bubbleLineHeightVal'),
  bubbleLineHeightReset: $('#bubbleLineHeightReset'),
  bubbleAutoFit: $('#bubbleAutoFit'),
  textOverflowWarn: $('#textOverflowWarn'),
  addCleanVertexBtn: $('#addCleanVertexBtn'),
  removeCleanVertexBtn: $('#removeCleanVertexBtn'),
  textUndoBtn: $('#textUndoBtn'),
  textRedoBtn: $('#textRedoBtn'),
  cleanUndoBtn: $('#cleanUndoBtn'),
  cleanRedoBtn: $('#cleanRedoBtn'),
  bannerHelp: $('#bannerHelp'),
  cleanModeSel: $('#cleanModeSel'),
  cleanStrength: $('#cleanStrength'),
  cleanStrengthVal: $('#cleanStrengthVal'),
  openMaskBtn: $('#openMaskBtn'),
  openCompareBtn: $('#openCompareBtn'),
  recleanPageBtn: $('#recleanPageBtn'),
  revertCleanBtn: $('#revertCleanBtn'),
  cleanPageList: $('#cleanPageList'),
  cleanPageCount: $('#cleanPageCount'),
  exportTextChk: $('#exportTextChk'),
  exportPageList: $('#exportPageList'),
  settingsNote: $('#settingsNote'),
  keyAddRow: $('#keyAddRow'),
  maskModal: $('#maskModal'),
  maskCanvas: $('#maskCanvas'),
  maskViewport: $('#maskViewport'),
  maskBrushBtn: $('#maskBrushBtn'),
  maskEraserBtn: $('#maskEraserBtn'),
  maskPanBtn: $('#maskPanBtn'),
  maskSize: $('#maskSize'),
  maskSizeVal: $('#maskSizeVal'),
  maskHard: $('#maskHard'),
  maskHardVal: $('#maskHardVal'),
  maskMode: $('#maskMode'),
  maskUndoBtn: $('#maskUndoBtn'),
  maskRedoBtn: $('#maskRedoBtn'),
  maskClearBtn: $('#maskClearBtn'),
  maskPreviewBtn: $('#maskPreviewBtn'),
  maskZoomIn: $('#maskZoomIn'),
  maskZoomOut: $('#maskZoomOut'),
  maskZoomFit: $('#maskZoomFit'),
  maskZoomLabel: $('#maskZoomLabel'),
  maskCloseBtn: $('#maskCloseBtn'),
  maskCancelBtn: $('#maskCancelBtn'),
  maskApplyBtn: $('#maskApplyBtn'),
  maskInfo: $('#maskInfo'),
  compareModal: $('#compareModal'),
  compareCanvas: $('#compareCanvas'),
  compareViewport: $('#compareViewport'),
  compareMode: $('#compareMode'),
  compareSlider: $('#compareSlider'),
  compareZoomIn: $('#compareZoomIn'),
  compareZoomOut: $('#compareZoomOut'),
  compareZoomFit: $('#compareZoomFit'),
  compareZoomLabel: $('#compareZoomLabel'),
  compareCloseBtn: $('#compareCloseBtn'),
  toast: $('#toast'),
  tabs: [...document.querySelectorAll('.tab')],
  panes: [...document.querySelectorAll('.tabpane')],
};

/* =========================================================
   Small utilities
   ========================================================= */

let toastTimer = null;
function toast(message, isError = false) {
  els.toast.textContent = message;
  els.toast.className = 'toast' + (isError ? ' error' : '');
  els.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { els.toast.hidden = true; }, isError ? 6000 : 3200);
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('อ่านไฟล์ไม่สำเร็จ'));
    reader.readAsDataURL(file);
  });
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('โหลดรูปไม่สำเร็จ'));
    img.src = src;
  });
}

function safeName(name) {
  return (String(name || 'page').replace(/[\\/:*?"<>|]+/g, '_').trim() || 'page').slice(0, 60);
}

function hexToRgb(hex) {
  let h = hex.replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = parseInt(h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgbToHex(r, g, b) {
  return '#' + [r, g, b].map((v) => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, '0')).join('');
}

function luminance(hex) {
  const [r, g, b] = hexToRgb(hex);
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

/* =========================================================
   Text measuring / wrapping / fitting (shared by DOM overlay and canvas export)
   ========================================================= */

const measureCanvas = document.createElement('canvas');
const mctx = measureCanvas.getContext('2d');
const segCache = new Map();

function tokenize(text, lang) {
  try {
    const tag = LANG_TAG[lang] || lang || 'th';
    let seg = segCache.get(tag);
    if (!seg) {
      seg = new Intl.Segmenter(tag, { granularity: 'word' });
      segCache.set(tag, seg);
    }
    return [...seg.segment(text)].map((s) => s.segment);
  } catch {
    return Array.from(text);
  }
}

// Phase 5.0.18 — Thai text integrity: break lines on grapheme clusters so a
// base letter is never separated from its vowel/tone mark. Safe fallback when
// Intl.Segmenter (grapheme) is unavailable is Array.from (code points).
const graphemeCache = new Map();
function splitGraphemes(text) {
  try {
    if (typeof Intl !== 'undefined' && Intl.Segmenter) {
      let seg = graphemeCache.get('grapheme');
      if (!seg) {
        seg = new Intl.Segmenter('th', { granularity: 'grapheme' });
        graphemeCache.set('grapheme', seg);
      }
      return [...seg.segment(String(text))].map((s) => s.segment);
    }
  } catch {}
  return Array.from(String(text));
}

function breakLongLine(ctx, line, maxW) {
  if (ctx.measureText(line).width <= maxW) return [line];
  const out = [];
  let cur = '';
  for (const ch of splitGraphemes(line)) {
    const test = cur + ch;
    if (cur && ctx.measureText(test).width > maxW) {
      out.push(cur);
      cur = ch.trimStart();
    } else {
      cur = test;
    }
  }
  if (cur) out.push(cur);
  return out;
}

function wrapText(ctx, text, maxW, lang) {
  const out = [];
  for (const para of String(text).split(/\n+/)) {
    const tokens = tokenize(para, lang);
    let line = '';
    for (const tok of tokens) {
      if (!line && !tok.trim()) continue;
      const test = line + tok;
      if (line.trim() && ctx.measureText(test.trimEnd()).width > maxW) {
        out.push(...breakLongLine(ctx, line.trim(), maxW));
        line = tok.trimStart();
      } else {
        line = test;
      }
    }
    out.push(...breakLongLine(ctx, line.trim(), maxW));
  }
  return out.length ? out : [''];
}

function fontStackFor(region) {
  return FONT_STACKS[region?.fontPick || region?.font] || FONT_STACK;
}

// Outline / glow colours: the AI can read them from the original lettering;
// otherwise fall back to the global style setting.
function strokeColorFor(r) {
  return r.outlineColor || state.style.strokeColor;
}
function glowColorFor(r) {
  return r.glowColor || r.outlineColor || state.style.strokeColor;
}

// Gradient lettering: color -> color2 along gradientAngle (canvas degrees:
// 0 = left to right, 90 = top to bottom).
function color2For(r) {
  return parseHex(r?.color2);
}
function gradientAngleOf(r) {
  const a = Number(r?.gradientAngle);
  return Number.isFinite(a) ? a : 90;
}
function hexToRgba(hex, alpha) {
  const [r, g, b] = hexToRgb(hex || '#000000');
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}
// Fill for the translated text: a solid colour, or a gradient across the block.
function textFill(ctx, r, cx, cy, w, h) {
  const c2 = color2For(r);
  if (!c2) return r.color;
  const a = degRad(gradientAngleOf(r));
  const dx = Math.cos(a);
  const dy = Math.sin(a);
  const len = Math.abs((w / 2) * dx) + Math.abs((h / 2) * dy);
  if (len < 0.5) return r.color;
  const g = ctx.createLinearGradient(cx - dx * len, cy - dy * len, cx + dx * len, cy + dy * len);
  g.addColorStop(0, r.color);
  g.addColorStop(1, c2);
  return g;
}

// Per-bubble text layout read by the AI from the original lettering:
// tilt angle (degrees), relative size, and where the text sits in its box
// (offset on the 0-1000 grid relative to the box, [500, 500] = centre).
function regionTextAngle(r) {
  return clamp(Number(r?.angle) || 0, -90, 90);
}
function regionTextOffsetFrac(r) {
  const off = Array.isArray(r?.offset) ? r.offset : [500, 500];
  return {
    fx: clamp((Number(off[0]) - 500) / 1000, -0.35, 0.35),
    fy: clamp((Number(off[1]) - 500) / 1000, -0.35, 0.35),
  };
}
function regionTextOffset(r) {
  const { fx, fy } = regionTextOffsetFrac(r);
  const b = r?.box || { w: 0, h: 0 };
  return { dx: fx * b.w, dy: fy * b.h };
}

function fontString(size, region) {
  const style = region?.italic ? 'italic ' : '';
  const weight = region?.bold === false ? '500' : '700';
  return `${style}${weight} ${size}px ${fontStackFor(region)}`;
}

// One bubble can hold several blocks of text with different styles (a big
// heading line, smaller body lines, a coloured name...). Each part is one
// paragraph block with its own colour, gradient, size, weight, font and glow.
function partStyleFor(r, p) {
  const o = p && typeof p === 'object' ? p : {};
  const color = parseHex(o.color) || r.color;
  let color2 = o.color2 !== undefined && o.color2 !== null ? parseHex(o.color2) : null;
  // A part that keeps the bubble ink colour also keeps the bubble gradient.
  if (!color2 && color === r.color && parseHex(r.color2)) color2 = parseHex(r.color2);
  return {
    color,
    color2,
    gradientAngle: Number.isFinite(+o.gradientAngle) ? clamp(Math.round(+o.gradientAngle), 0, 359) : gradientAngleOf(r),
    bold: typeof o.bold === 'boolean' ? o.bold : r.bold !== false,
    italic: typeof o.italic === 'boolean' ? o.italic : Boolean(r.italic),
    fontPick: r.fontPick || (FONT_STACKS[o.font] ? o.font : ''),
    partFont: FONT_STACKS[o.font] ? o.font : '',
    ownFont: r.fontPick || '',
    font: r.font,
    outlineColor: parseHex(o.outline) || r.outlineColor,
    glowColor: parseHex(o.glowColor) || r.glowColor,
    glow: typeof o.glow === 'boolean' ? o.glow : Boolean(r.glow),
  };
}

function normalizeParts(list, base) {
  if (!Array.isArray(list)) return null;
  const parts = [];
  for (const p of list.slice(0, 12)) {
    const text = String(p?.text ?? '').replace(/\r/g, '').trim();
    if (!text) continue;
    parts.push({
      text,
      color: parseHex(p.color) || base.color,
      color2: parseHex(p.color2),
      gradientAngle: Number.isFinite(+p.gradientAngle) ? clamp(Math.round(+p.gradientAngle), 0, 359) : base.gradientAngle,
      size: clamp(Number(p.size) || 1, 0.4, 2),
      bold: typeof p.bold === 'boolean' ? p.bold : null,
      italic: typeof p.italic === 'boolean' ? p.italic : null,
      font: FONT_STACKS[p.font] ? p.font : null,
      glow: typeof p.glow === 'boolean' ? p.glow : null,
      outlineColor: parseHex(p.outline),
      glowColor: parseHex(p.glowColor),
    });
  }
  return parts.length >= 2 ? parts : null;
}

// Style of one inline run. A run with no override key inherits the part style.
function runStyleFor(r, baseSt, partSize, run) {
  const o = run || {};
  const color = o.color !== undefined ? (parseHex(o.color) || baseSt.color) : baseSt.color;
  let color2;
  if (o.color2 !== undefined) color2 = parseHex(o.color2);
  else if (o.color !== undefined) color2 = null;
  else color2 = baseSt.color2;
  const runFont = FONT_STACKS[o.font] ? o.font : '';
  const st = {
    ...baseSt,
    color,
    color2,
    gradientAngle: Number.isFinite(+o.gradientAngle) ? clamp(Math.round(+o.gradientAngle), 0, 359) : baseSt.gradientAngle,
    bold: typeof o.bold === 'boolean' ? o.bold : baseSt.bold,
    italic: typeof o.italic === 'boolean' ? o.italic : baseSt.italic,
    fontPick: baseSt.ownFont || runFont || baseSt.partFont,
    partFont: runFont || baseSt.partFont,
    outlineColor: o.outlineColor !== undefined ? parseHex(o.outlineColor) : baseSt.outlineColor,
    glowColor: o.glowColor !== undefined ? parseHex(o.glowColor) : baseSt.glowColor,
    glow: typeof o.glow === 'boolean' ? o.glow : baseSt.glow,
  };
  const size = Number.isFinite(+o.size) && +o.size > 0 ? clamp(+o.size, 0.3, 2.5) : partSize;
  return { st, size };
}

// Inline runs of one part: letters with their own colour/size/font, or the
// whole part as a single run in the part style.
function partRuns(r, p, baseSt) {
  const partSize = clamp(Number(p.size) || 1, 0.4, 2);
  const text = String(p.text ?? '').trim();
  const raw = Array.isArray(p.runs) ? p.runs.filter((x) => x && typeof x.text === 'string') : null;
  if (raw && raw.length && raw.map((x) => x.text).join('') === text) {
    return raw.map((x) => {
      const { st, size } = runStyleFor(r, baseSt, partSize, x);
      return { text: x.text, size, style: st };
    });
  }
  return [{ text, size: partSize, style: baseSt }];
}

// Text block list to lay out for one region: its styled parts, or the whole
// translation as one block with the bubble style.
function regionParts(r) {
  if (Array.isArray(r.parts) && r.parts.length) {
    const out = [];
    for (const p of r.parts) {
      const t = String(p?.text ?? '').trim();
      if (!t) continue;
      const style = partStyleFor(r, p);
      out.push({ text: t, size: clamp(Number(p.size) || 1, 0.4, 2), style, runs: partRuns(r, p, style) });
    }
    if (out.length) return out;
  }
  const style = partStyleFor(r, null);
  const text = String(r.translation || '').trim();
  return [{ text, size: 1, style, runs: [{ text, size: 1, style }] }];
}

function lineHeightFor(r) {
  return sanitizeLineHeight(r && r.lineHeight, LINE_HEIGHT.DEFAULT);
}

function wrapModeFor(r) {
  return sanitizeWrapping(r && r.wrapping);
}

// Measure one atom and keep the real ink bounds when the browser reports them
// (actualBoundingBox*); otherwise fall back to the advance width.
function inkMetrics(ctx, text) {
  const m = ctx.measureText(text);
  const w = Number.isFinite(m.width) ? m.width : 0;
  const hasInk = Number.isFinite(m.actualBoundingBoxLeft) && Number.isFinite(m.actualBoundingBoxRight);
  const inkW = hasInk ? Math.max(w, m.actualBoundingBoxLeft + m.actualBoundingBoxRight) : w;
  const asc = Number.isFinite(m.actualBoundingBoxAscent) ? m.actualBoundingBoxAscent : null;
  const desc = Number.isFinite(m.actualBoundingBoxDescent) ? m.actualBoundingBoxDescent : null;
  return { w, inkW, asc, desc };
}

// Greedy wrap over styled runs. opts: { lh, wrap } where wrap is
// 'word' (default) | 'grapheme' | 'nowrap'. Returns lines of the shape
// { items: [{ text, fs, style, width }], width, h, fs, inkW, asc, desc }.
function wrapRunsAsLines(ctx, runs, base, maxW, lang, opts = {}) {
  const lh = Number.isFinite(+opts.lh) ? clamp(+opts.lh, LINE_HEIGHT.MIN, LINE_HEIGHT.MAX) : LINE_H;
  const mode = sanitizeWrapping(opts.wrap);
  const lines = [];
  let cur = { items: [], width: 0, fs: 0, inkW: 0, asc: 0, desc: 0 };
  const endLine = () => {
    if (cur.items.length) {
      cur.h = Math.max(1, cur.fs) * lh;
      lines.push(cur);
    }
    cur = { items: [], width: 0, fs: 0, inkW: 0, asc: 0, desc: 0 };
  };
  const addAtom = (text, fs, st, m) => {
    if (!text) return;
    const w = m.w;
    const last = cur.items[cur.items.length - 1];
    if (last && last.style === st && last.fs === fs) {
      last.text += text;
      last.width += w;
    } else {
      cur.items.push({ text, fs, style: st, width: w });
    }
    cur.width += w;
    cur.inkW += m.inkW;
    if (m.asc !== null) cur.asc = Math.max(cur.asc, m.asc);
    if (m.desc !== null) cur.desc = Math.max(cur.desc, m.desc);
    if (fs > cur.fs) cur.fs = fs;
  };
  for (const run of runs) {
    const fs = Math.max(1, base * (run.size || 1));
    const st = run.style;
    ctx.font = fontString(fs, st);
    String(run.text || '').split('\n').forEach((para, pi) => {
      if (pi > 0) endLine();
      // manual line break: an empty paragraph still keeps its own line
      if (!para) { cur.fs = Math.max(cur.fs, 1); return; }
      const tokens = mode === 'grapheme' ? splitGraphemes(para) : tokenize(para, lang);
      for (const tokRaw of tokens) {
        if (!cur.items.length && !tokRaw.trim() && mode === 'word') continue;
        let tok = cur.items.length ? tokRaw : (mode === 'word' ? tokRaw.trimStart() : tokRaw);
        if (!tok) continue;
        let m = inkMetrics(ctx, tok);
        if (mode !== 'nowrap' && cur.items.length && cur.width + m.w > maxW) {
          endLine();
          tok = mode === 'word' ? tokRaw.trimStart() : tokRaw;
          if (!tok) continue;
          m = inkMetrics(ctx, tok);
        }
        if (mode === 'word' && m.w > maxW) {
          // One long token wider than the line: split it by grapheme clusters
          // (never mid Thai vowel/tone mark).
          let chunk = '';
          for (const ch of splitGraphemes(tok)) {
            const test = chunk + ch;
            if (chunk && ctx.measureText(test).width > maxW) {
              addAtom(chunk, fs, st, inkMetrics(ctx, chunk));
              endLine();
              chunk = ch;
            } else {
              chunk = test;
            }
          }
          if (chunk) addAtom(chunk, fs, st, inkMetrics(ctx, chunk));
        } else {
          addAtom(tok, fs, st, m);
        }
      }
    });
  }
  endLine();
  if (!lines.length) {
    const fs = Math.max(1, base * ((runs[0] && runs[0].size) || 1));
    lines.push({ items: [], width: 0, h: fs * lh, fs, inkW: 0, asc: 0, desc: 0 });
  }
  return lines;
}

// Measure every block at base font size `base`: wrapped lines, per-block font
// size and the total height of the text block.
function measureParts(ctx, parts, base, maxW, lang, opts = {}) {
  const lh = Number.isFinite(+opts.lh) ? clamp(+opts.lh, LINE_HEIGHT.MIN, LINE_HEIGHT.MAX) : LINE_H;
  let totalH = 0;
  let widest = 0;
  const out = [];
  parts.forEach((p, i) => {
    const runs = Array.isArray(p.runs) && p.runs.length ? p.runs : [{ text: p.text, size: p.size, style: p.style }];
    const lines = wrapRunsAsLines(ctx, runs, base, maxW, lang, opts);
    const firstFs = (lines[0] && lines[0].items[0] && lines[0].items[0].fs) || Math.max(1, base * (runs[0].size || p.size || 1));
    const top = i === 0 ? firstFs * TOP_MARK : 0;
    const blockH = lines.reduce((s, l) => s + l.h, 0);
    const blockW = Math.max(0, ...lines.map((l) => l.width));
    const blockInkW = Math.max(0, ...lines.map((l) => l.inkW || l.width));
    widest = Math.max(widest, blockW);
    totalH += top + blockH;
    out.push({
      ...p,
      runs: runs.map((run) => ({ ...run, fontSize: Math.max(1, base * (run.size || 1)) })),
      lines,
      lineH: Math.max(1, base * (p.size || 1)) * lh,
      fontSize: firstFs,
      top,
      widest: blockW,
      blockInkW,
      blockH,
    });
  });
  return { parts: out, totalH, widest, base, lh };
}

function fitText(ctx, parts, maxW, maxH, lang, region, opts = {}) {
  const content = parts.map((p) => p.text).join('').trim();
  const minSize = opts.minSize || 4;
  if (!content) {
    return measureParts(ctx, parts, Math.max(8, Math.min(maxH, 40)), maxW, lang, opts);
  }
  // Allow the search to go a little below minSize so a long translation can
  // always fit instead of overflowing the bubble.
  let lo = Math.max(3, minSize - 1);
  let hi = Math.max(minSize, Math.min(maxH * 1.15, maxW * 1.8));
  let best = null;
  for (let i = 0; i < 16; i++) {
    const mid = (lo + hi) / 2;
    const m = measureParts(ctx, parts, mid, maxW, lang, opts);
    // Tilted text (slanted SFX / captions) must fit with its rotated bounding box.
    const ang = Math.abs(degRad(regionTextAngle(region)));
    const bbW = m.widest * Math.cos(ang) + m.totalH * Math.sin(ang);
    const bbH = m.widest * Math.sin(ang) + m.totalH * Math.cos(ang);
    // Keep a small width margin (2%), so the browser's own line wrapping inside
    // the editable box never adds a line that the canvas fitting did not count.
    if (m.totalH <= maxH && bbH <= maxH && bbW <= maxW * (opts.widthRatio ?? 0.98)) {
      best = m;
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return best || measureParts(ctx, parts, lo, maxW, lang, opts);
}

/* =========================================================
   Page helpers
   ========================================================= */

function currentPage() {
  return state.pages.find((p) => p.id === state.currentId) || null;
}

function currentProject() {
  return state.projects.find((p) => p.id === state.currentProjectId) || null;
}

function currentChapter() {
  const project = currentProject();
  if (!project) return null;
  return (project.chapters || []).find((c) => c.id === state.currentChapterId) || null;
}

function statusText(page) {
  if (page.status === 'translating') return page.progress || 'กำลังแปล...';
  if (page.status === 'done') return `แปลแล้ว ${page.regions.length} กล่อง`;
  if (page.status === 'error') return `ผิดพลาด: ${page.error || ''}`;
  return 'รอแปล';
}

const sourceIds = new WeakMap();
let nextSourceId = 0;

function sourceIdentity(image) {
  if (!image || typeof image !== 'object') return 0;
  if (!sourceIds.has(image)) sourceIds.set(image,++nextSourceId);
  return sourceIds.get(image);
}

function getSrcCanvas(page) {
  if (!page._src || page._srcIdentity !== page.img ||
      page._src.width !== page.width || page._src.height !== page.height) {
    const c = document.createElement('canvas');
    c.width = page.width;
    c.height = page.height;
    c.getContext('2d').drawImage(page.img, 0, 0);
    page._src = c;
    page._srcIdentity = page.img;
  }
  return page._src;
}

function autoBg(page, box, shape = null) {
  const ctx = getSrcCanvas(page).getContext('2d', { willReadFrequently: true });
  const pts = [];
  if (shape && shape.length >= 3) {
    // Sample a ring just inside the bubble outline. That band holds the bubble
    // colour, not the letters, so the fill matches the artwork.
    let cx = 0;
    let cy = 0;
    for (const [x, y] of shape) { cx += x; cy += y; }
    cx /= shape.length;
    cy /= shape.length;
    const k = 0.86;
    shape.forEach(([x, y], i) => {
      const [nx, ny] = shape[(i + 1) % shape.length];
      for (let s = 0; s < 5; s++) {
        const t = s / 5;
        const ex = x + (nx - x) * t;
        const ey = y + (ny - y) * t;
        pts.push([cx + (ex - cx) * k, cy + (ey - cy) * k]);
      }
    });
    pts.push([cx, cy]);
  } else {
    const x0 = box.x + box.w * 0.08;
    const x1 = box.x + box.w * 0.92;
    const y0 = box.y + box.h * 0.08;
    const y1 = box.y + box.h * 0.92;
    for (let i = 0; i <= 6; i++) {
      const t = i / 6;
      pts.push([x0 + (x1 - x0) * t, y0], [x0 + (x1 - x0) * t, y1], [x0, y0 + (y1 - y0) * t], [x1, y0 + (y1 - y0) * t]);
    }
    pts.push([box.x + box.w / 2, box.y + box.h / 2]);
  }
  const buckets = new Map();
  let total = 0;
  for (const [fx, fy] of pts) {
    const x = clamp(Math.round(fx), 0, page.width - 1);
    const y = clamp(Math.round(fy), 0, page.height - 1);
    const d = ctx.getImageData(x, y, 1, 1).data;
    const key = ((d[0] >> 4) << 8) | ((d[1] >> 4) << 4) | (d[2] >> 4);
    const e = buckets.get(key) || { n: 0, r: 0, g: 0, b: 0 };
    e.n++; e.r += d[0]; e.g += d[1]; e.b += d[2];
    buckets.set(key, e);
    total++;
  }
  let best = null;
  for (const e of buckets.values()) if (!best || e.n > best.n) best = e;
  if (!best) return { hex: '#ffffff', uniform: true };
  // If most samples share one colour the area is a solid bubble fill. Otherwise
  // the text sits on artwork and the area must be inpainted, not painted over.
  if (best.n / total >= 0.8) {
    return { hex: rgbToHex(best.r / best.n, best.g / best.n, best.b / best.n), uniform: true };
  }
  let light = best;
  let bestLight = -1;
  for (const e of buckets.values()) {
    if (e.n < 2) continue;
    const lum = (0.2126 * e.r + 0.7152 * e.g + 0.0722 * e.b) / e.n;
    if (lum > bestLight) { bestLight = lum; light = e; }
  }
  return { hex: rgbToHex(light.r / light.n, light.g / light.n, light.b / light.n), uniform: false };
}

function pointInPoly(px, py, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (((yi > py) !== (yj > py)) && (px < ((xj - xi) * (py - yi)) / (yj - yi) + xi)) inside = !inside;
  }
  return inside;
}

/* ---------- text must stay inside the original bubble ---------- */

// Bubble outline as fractions of the box, so the outline follows the bubble
// when the box is moved or resized (text size, text area and clean all stay
// the same shape).
function shapeFractions(shape, box) {
  if (!Array.isArray(shape) || shape.length < 3 || !box || box.w < 1 || box.h < 1) return null;
  return shape.map(([x, y]) => [(x - box.x) / box.w, (y - box.y) / box.h]);
}
function polyArea(poly) {
  let a = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    a += poly[j][0] * poly[i][1] - poly[i][0] * poly[j][1];
  }
  return Math.abs(a) / 2;
}

// The detected bubble outline mapped into the current box, or null when the
// region has no outline (then the box rectangle is used).
function bubblePoly(r) {
  const b = r.box;
  const shapeStyle = r.shapeStyle || 'auto';
  if (shapeStyle !== 'auto') return boxShapePoly(b, shapeStyle);
  if (Array.isArray(r.shapeFrac) && r.shapeFrac.length >= 3) {
    return r.shapeFrac.map(([fx, fy]) => [b.x + fx * b.w, b.y + fy * b.h]);
  }
  if (Array.isArray(r.shape) && r.shape.length >= 3 && !r.moved) return r.shape;
  return null;
}

function regionShape(r) {
  const poly = bubblePoly(r);
  const b = r.box;
  return poly || [[b.x, b.y], [b.x + b.w, b.y], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h]];
}

function polyCenter(poly) {
  let x = 0, y = 0;
  for (const [px, py] of poly) { x += px; y += py; }
  return [x / poly.length, y / poly.length];
}

function distToPolyEdge(px, py, poly) {
  let best = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [x1, y1] = poly[j];
    const [x2, y2] = poly[i];
    const dx = x2 - x1, dy = y2 - y1;
    const len2 = dx * dx + dy * dy || 1;
    const t = clamp(((px - x1) * dx + (py - y1) * dy) / len2, 0, 1);
    const d = Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
    if (d < best) best = d;
  }
  return best;
}

// Largest rectangle centred in the box that sits fully inside the bubble outline,
// with at least padFrac*min(w,h) px of clearance from the edge. Text is fitted
// into this rectangle, so it never leaves the bubble.
function textAreaFor(r, padFrac = 0) {
  const b = r.box;
  const poly = regionShape(r);
  // A broken or tiny outline would shrink the text too much: fit inside the box.
  if (polyArea(poly) < 0.3 * b.w * b.h) {
    const w = b.w * 0.82;
    const h = b.h * 0.82;
    return { x: b.x + (b.w - w) / 2, y: b.y + (b.h - h) / 2, w, h };
  }
  const [cx, cy] = polyCenter(poly);
  const pad = Math.max(2, Math.min(b.w, b.h) * padFrac);
  const fits = (k) => {
    const hw = (b.w * k) / 2;
    const hh = (b.h * k) / 2;
    const pts = [
      [cx - hw, cy - hh], [cx + hw, cy - hh], [cx + hw, cy + hh], [cx - hw, cy + hh],
    ];
    for (let i = 0; i < 4; i++) {
      const t = (i + 0.5) / 4;
      pts.push([cx - hw + 2 * hw * t, cy - hh], [cx - hw + 2 * hw * t, cy + hh]);
      pts.push([cx - hw, cy - hh + 2 * hh * t], [cx + hw, cy - hh + 2 * hh * t]);
    }
    return pts.every(([x, y]) => pointInPoly(x, y, poly) && distToPolyEdge(x, y, poly) >= pad);
  };
  let lo = 0.12;
  let hi = 1;
  if (fits(1)) lo = 1;
  else if (!fits(lo)) hi = lo;
  else {
    for (let i = 0; i < 14; i++) {
      const mid = (lo + hi) / 2;
      if (fits(mid)) lo = mid; else hi = mid;
    }
  }
  const w = b.w * lo;
  const h = b.h * lo;
  return { x: cx - w / 2, y: cy - h / 2, w, h };
}

function traceShapePath(ctx, r, grow = 1.02) {
  const poly = regionShape(r);
  const [cx, cy] = polyCenter(poly);
  ctx.beginPath();
  poly.forEach(([x, y], i) => {
    const gx = cx + (x - cx) * grow;
    const gy = cy + (y - cy) * grow;
    if (i === 0) ctx.moveTo(gx, gy); else ctx.lineTo(gx, gy);
  });
  ctx.closePath();
}

// The fitted text block uses the whole inner bubble area (as before): size
// 100% fills the bubble as much as the text allows.
const FIT_FILL = 1;

// Final text layout for one region: size and lines fitted inside the bubble.
// Auto Fit OFF (default): the user Font Size controls the scale and the text
// can overflow (reported by lay.overflow). Auto Fit ON: the layout picks the
// largest size that fits the box within [AUTO_FIT_LIMITS.MIN_PX, MAX_PX]; if
// even the minimum size does not fit, it stays at the minimum and reports
// overflow. Preview and export both call this same function.
function layoutText(ctx, text, r, lang, inspectInk = false) {
  const soft = textAreaFor(r, 0.02);
  const parts = regionParts(r);
  const lh = lineHeightFor(r);
  const wrap = wrapModeFor(r);
  const opts = { lh, wrap };
  const autoFit = Boolean(r && r.autoFit);
  const fitW = Math.max(6, soft.w * FIT_FILL);
  const fitH = Math.max(6, soft.h * FIT_FILL);
  const base = autoFit ? fitText(ctx, parts, fitW, fitH, lang, r, { minSize: 4, ...opts }) : null;
  const size = clamp(Number(r.size) || 1, 1, 2);
  const shownFont = Number(r.fontSize) ? clamp(Number(r.fontSize), AUTO_FIT_LIMITS.MIN_PX, AUTO_FIT_LIMITS.MAX_PX)
    : (Number(state.style.fontSize) || 14);
  let m = base;
  const area = soft;
  let targetPx;
  let autoFitClamped = false;
  const fontCapped = false; // fixed-size text is never silently capped
  if (autoFit) {
    targetPx = base.base * size;
    if (targetPx < AUTO_FIT_LIMITS.MIN_PX) {
      targetPx = AUTO_FIT_LIMITS.MIN_PX;
      autoFitClamped = true;
    } else if (targetPx > AUTO_FIT_LIMITS.MAX_PX) {
      targetPx = AUTO_FIT_LIMITS.MAX_PX;
    }
    m = measureParts(ctx, parts, targetPx, fitW, lang, opts);
  } else {
    // Fixed size is independent of string length, review status and available space.
    targetPx = shownFont * size;
    m = measureParts(ctx, parts, targetPx, fitW, lang, opts);
  }
  let wrapW = fitW;
  if (r.layoutSource && wrap === 'word' && parts.length === 1 && parts[0].runs.length === 1 &&
      m.parts[0].lines.length > 1 && m.totalH <= fitH) {
    // Keep the existing Thai segmentation and explicit breaks. Tighten the
    // wrapping width only when the same number of lines becomes more balanced.
    const spread = lines => Math.max(...lines.map(l => l.width)) - Math.min(...lines.map(l => l.width));
    let bestSpread = spread(m.parts[0].lines);
    for (const ratio of [0.9, 0.8]) {
      const width = fitW * ratio;
      const candidate = measureParts(ctx, parts, m.base, width, lang, opts);
      const lines = candidate.parts[0].lines;
      if (lines.length !== m.parts[0].lines.length || candidate.widest > width) continue;
      const variation = spread(lines);
      if (variation < bestSpread) {
        bestSpread = variation;
        wrapW = width;
        m = candidate;
      }
    }
  }
  const lines = m.parts.flatMap((p) => p.lines);
  const widest = m.widest || 0;
  const inkWidest = Math.max(0, ...m.parts.map((p) => p.blockInkW || 0));
  const overX = widest > fitW + 1;
  const overInk = inkWidest > fitW + 1;
  const overY = m.totalH > fitH + 1;
  const overflow = {
    x: overX || overInk,
    y: overY,
    ink: overInk,
    any: overX || overInk || overY || autoFitClamped || fontCapped,
    autoFitClamped,
    fontCapped,
  };
  const layout = {
    fontSize: m.parts[0] ? m.parts[0].fontSize : m.base,
    base: m.base,
    fitW: wrapW,
    fitH,
    lines,
    area,
    totalH: m.totalH,
    topPad: m.parts[0] ? m.parts[0].top : 0,
    parts: m.parts,
    lh,
    wrap,
    autoFit,
    userFontSize: shownFont,
    effectiveFontSize: Math.round(m.base * 100) / 100,
    overflow,
  };
  if (inspectInk || r.layoutSource) {
    const ink = measureLayoutInk(ctx, r, layout);
    layout.ink = ink;
    overflow.x ||= ink.outsideX;
    overflow.y ||= ink.outsideY;
    overflow.ink ||= ink.outsideX || ink.outsideY;
    overflow.any ||= overflow.ink;
  }
  return layout;
}

// Content-aware clean for text sitting directly on artwork: fill the text area
// by diffusing the colours that surround it inward, so the artwork blends softly
// instead of getting a flat colour patch.
function rotPoint(x, y, cx, cy, deg) {
  const a = degRad(deg);
  if (!a) return [x, y];
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  const dx = x - cx;
  const dy = y - cy;
  return [cx + dx * cos - dy * sin, cy + dx * sin + dy * cos];
}

function boxCenter(b) {
  return [b.x + b.w / 2, b.y + b.h / 2];
}

/* =========================================================
   Phase 5.0.11 — P0 Cleaning Safety gate

   The only bubble boundary data in the app is the AI outline
   (r.shape / r.shapeFrac) or the shape the user picked. There is no
   separate verified bubble-metadata source, and the AI response carries
   no per-bubble confidence value; r.cleanConfidence can be set later.
   The outline is validated first and inset by a safe margin. Invalid or
   uncertain boundaries are never cleaned automatically.
   ========================================================= */

// Conservative distance from the bubble outline (px). Proposed, not yet
// verified against real page originals.
function cleanSafeMarginFor(box, poly) {
  const minSide = Math.min(Number(box?.w) || 0, Number(box?.h) || 0);
  if (!(minSide > 0)) return CLEAN_SAFETY.minSafeMarginPx;
  return Math.max(CLEAN_SAFETY.minSafeMarginPx, Math.min(12, Math.round(minSide * 0.05)));
}

function evaluateCleanSafety(r, pageW, pageH) {
  const basePoly = bubblePoly(r);
  // Phase 5.0.14 (F-05): confidence has no producer in the app/AI response.
  // It is reported as 'unavailable' and never invented; when a caller sets
  // r.cleanConfidence explicitly, the normal threshold check applies.
  const res = { status: 'invalid', reasons: [], basePoly, safePoly: null, margin: 0, safeArea: 0, area: 0, confidence: 'unavailable' };
  if (!basePoly) {
    res.reasons.push('no-bubble-boundary');
    return res;
  }
  const hasConfidence = Boolean(r) && r.cleanConfidence !== undefined && r.cleanConfidence !== null;
  const v = validateCleaningPolygon(basePoly, pageW, pageH, {
    confidence: hasConfidence ? r.cleanConfidence : undefined,
  });
  if (hasConfidence) res.confidence = v.confidence !== null ? v.confidence : r.cleanConfidence;
  res.area = v.area || 0;
  if (v.status !== 'verified') {
    res.status = v.status;
    res.reasons = v.reasons.slice();
    return res;
  }
  const margin = cleanSafeMarginFor(r.box, basePoly);
  const safePoly = insetPolygon(basePoly, margin);
  if (!safePoly) {
    res.status = 'uncertain';
    res.reasons = ['safe-interior-unavailable'];
    return res;
  }
  res.status = 'verified';
  res.safePoly = safePoly;
  res.margin = margin;
  res.safeArea = polygonArea(safePoly);
  return res;
}

function cleaningAdvice(reasons) {
  const codes = Array.isArray(reasons) ? reasons : [reasons];
  if (codes.some(code=>['mask-too-small','mask-empty','no-pixel-change'].includes(code)))
    return 'ตรวจจับตัวอักษรไม่ครบ ลองแก้ Mask หรือปรับกรอบให้ครอบข้อความ';
  if (codes.some(code=>['unsafe-sampling','ring-sample-unavailable','mask-too-large'].includes(code)))
    return 'พื้นหลังหรือลายภาพแยกจากตัวอักษรได้ยาก แนะนำให้ใช้แปรงระบายเฉพาะข้อความ';
  if (codes.some(code=>['boundary-uncertain','interior-not-found','insufficient-safe-interior','boundary-conflict','safe-interior-unavailable','no-bubble-boundary'].includes(code)))
    return 'ยืนยันขอบบับเบิลไม่ได้ ลองปรับกรอบหรือใช้แปรงในพื้นที่ที่เลือก';
  if (codes.includes('overlap-region')) return 'กรอบคลีนซ้อนกัน กรุณาปรับกรอบก่อนคลีน';
  return 'คลีนอัตโนมัติไม่สำเร็จ กรุณาตรวจกรอบคลีนหรือแก้ Mask';
}

function recordCleanSafety(r, res) {
  if (!r || !res) return;
  const reasons = Array.isArray(res.reasons) ? res.reasons.slice() : [];
  r._cleanSafety = { status: res.status, reasons, margin: res.margin || 0, confidence: res.confidence !== undefined ? res.confidence : 'unavailable' };
  const key = res.status + ':' + reasons.join(',');
  if (r._cleanSafetyKey !== key) {
    r._cleanSafetyKey = key;
    if (res.status !== 'verified') {
      try { console.warn('Cleaning Safety: ไม่คลีนอัตโนมัติ', r.id, res.status, reasons.join(',') || 'unsafe'); } catch {}
    }
  }
  if (res.status !== 'verified' && !r._safetyNotified) {
    r._safetyNotified = true;
    try {
      toast(cleaningAdvice(reasons), true);
    } catch {}
  }
}

function inpaintRegion(ctx, r, srcCanvas = null) {
  try {
    const W = ctx.canvas.width;
    const H = ctx.canvas.height;
    // Glowing letters, SFX and floating captions sit on artwork with a wide
    // halo, so erase a wider area and pull a bigger margin of art around it.
    const glowLike = Boolean(r.glow) || r.kind === 'sfx' || r.kind === 'sign';
    const _strengthNum = Number(state.clean.strength);
    const strength = clamp(Number.isFinite(_strengthNum) ? _strengthNum : 50, 0, 100);
    const extraDil = Math.round(((strength - 50) / 50) * 2);
    const dil = Math.max(1, (glowLike ? Math.max(5, Math.min(10, Math.round(Math.min(r.box.w, r.box.h) * 0.05))) : 2) + extraDil);
    // The colour-mask search reaches 6 px outside the box and the mask then
    // grows by `dil` px, so the window needs that margin plus 2 px of known
    // artwork for edge mode to see what continues into the erased area.
    const pad = Math.max(glowLike ? 10 : 4, Math.round(Math.min(r.box.w, r.box.h) * (glowLike ? 0.3 : 0.06)), 8 + dil);
    const [rcx, rcy] = boxCenter(r.box);
    const rot = Number(r.rot) || 0;
    // Phase 5.0.11 (P0.1/P0.2/P0.7): validate the boundary and build the Safe
    // Interior before any pixel is read or written. No verified boundary means
    // no automatic cleaning: the original artwork stays untouched.
    const safety = evaluateCleanSafety(r, W, H);
    recordCleanSafety(r, safety);
    if (safety.status !== 'verified' || !safety.safePoly) return;
    const basePoly = safety.safePoly; // already inset from the bubble outline
    let cx = 0;
    let cy = 0;
    for (const [x, y] of basePoly) { cx += x; cy += y; }
    cx /= basePoly.length;
    cy /= basePoly.length;
    // Rotate the safe polygon with the bubble (around the box centre). The
    // old outward grow is removed: the mask must never leave the Safe Interior.
    const polyPage = basePoly.map(([x, y]) => rotPoint(x, y, rcx, rcy, rot));
    const pxs = polyPage.map((p) => p[0]);
    const pys = polyPage.map((p) => p[1]);
    const x0 = clamp(Math.floor(Math.min(r.box.x, ...pxs) - pad), 0, W - 1);
    const y0 = clamp(Math.floor(Math.min(r.box.y, ...pys) - pad), 0, H - 1);
    const x1 = clamp(Math.ceil(Math.max(r.box.x + r.box.w, ...pxs) + pad), 0, W - 1);
    const y1 = clamp(Math.ceil(Math.max(r.box.y + r.box.h, ...pys) + pad), 0, H - 1);
    const w = x1 - x0 + 1;
    const h = y1 - y0 + 1;
    if (w < 5 || h < 5) return;
    // Sample the background from the original artwork when it is available,
    // so cleaning the same page again starts from the same pixels (no quality
    // loss from cleaning an already-cleaned canvas).
    const srcCtx = srcCanvas && srcCanvas !== ctx.canvas ? srcCanvas.getContext('2d', { willReadFrequently: true }) : ctx;
    const img = srcCtx.getImageData(x0, y0, w, h);
    const d = img.data;
    // Read the current destination before writing, so cleaning one area does
    // not overwrite pixels cleaned earlier in neighbouring areas.
    const destImg = ctx.getImageData(x0, y0, w, h);
    const dest = destImg.data;
    const poly = polyPage.map(([x, y]) => [x - x0, y - y0]);

    let mask = new Uint8Array(w * h);
    let masked = 0;
    // Collect every colour the original letters can have, so the mask follows
    // the letter shapes instead of covering the whole bubble at once.
    const inkColors = [];
    const addInk = (hex) => { const c = parseHex(hex); if (c) inkColors.push(hexToRgb(c)); };
    addInk(r.color || '#000000');
    const c2 = color2For(r); if (c2) addInk(c2);
    if (r.glow) addInk(glowColorFor(r));
    if (r.outlineColor) addInk(r.outlineColor);
    if (Array.isArray(r.parts)) {
      for (const p of r.parts) {
        if (p && p.color) addInk(p.color);
        if (p && p.color2) addInk(p.color2);
        if (p && p.glow) addInk(p.glowColor || r.glowColor);
        if (p && p.outline) addInk(p.outline);
      }
    }
    if (!inkColors.length) addInk('#000000');
    // --- Phase 4.2 Smart Mask Detection ---
    // Build temporary source arrays from the window so background statistics
    // can be computed before the mask exists.
    const _n = w * h;
    const _srcR = new Float32Array(_n);
    const _srcG = new Float32Array(_n);
    const _srcB = new Float32Array(_n);
    for (let i = 0; i < _n; i++) { const j = i * 4; _srcR[i] = d[j]; _srcG[i] = d[j + 1]; _srcB[i] = d[j + 2]; }
    // Poly mask = the text area; ring around it is the background.
    const guard = boundaryFor(srcCtx.canvas, r, safety);
    if (guard.status === 'uncertain' && !guard.openField && guard.reason !== 'unsafe-sampling')
      return recordCleanSafety(r, { ...safety, status:'uncertain', reasons:[guard.reason] });
    if (guard.status === 'invalid') return recordCleanSafety(r, { ...safety, status:'invalid', reasons:[guard.reason] });
    const _polyMask = new Uint8Array(_n);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if ((!guard.safe || guard.safe[boundaryIndex(guard,x+x0,y+y0)]) &&
            pointInPoly(x + 0.5, y + 0.5, poly)) _polyMask[y * w + x] = 1;
      }
    }
    // Phase 5.0.14 (F-04): ring / background samples come only from pixels
    // inside the Safe Interior (`_polyMask`), never from the border band or
    // outside the bubble. A preliminary ink mask keeps letter pixels out of
    // the first statistics pass; if no safe background sample exists, the
    // region fails safe and is not cleaned.
    const buildInkSpecs = (ringStd, ringMedian) => {
      const specs = [];
      const baseTol = adaptiveTolerance(ringStd, 40, 0.6);
      for (const c of inkColors) specs.push({ color: c, tol: baseTol });
      const shadowTol = adaptiveTolerance(ringStd, 45, 0.7);
      const glowTol = adaptiveTolerance(ringStd, 45, 0.7);
      for (const c of inkColors) {
        // shadow colour = ink*0.45 + bg*0.55
        const sh = [Math.round(c[0] * 0.45 + ringMedian[0] * 0.55), Math.round(c[1] * 0.45 + ringMedian[1] * 0.55), Math.round(c[2] * 0.45 + ringMedian[2] * 0.55)];
        specs.push({ color: sh, tol: shadowTol });
        // glow colour = ink + 0.35*(255-ink)
        const gl = [Math.round(c[0] + 0.35 * (255 - c[0])), Math.round(c[1] + 0.35 * (255 - c[1])), Math.round(c[2] + 0.35 * (255 - c[2]))];
        specs.push({ color: gl, tol: glowTol });
      }
      return specs;
    };
    const _preSpecs = buildInkSpecs(40, [128, 128, 128]);
    const _preMask = new Uint8Array(_n);
    for (let i = 0; i < _n; i++) {
      if (!_polyMask[i]) continue;
      const j = i * 4;
      if (_preSpecs.some((spec) => euclidColor([d[j], d[j + 1], d[j + 2]], spec.color) <= spec.tol)) _preMask[i] = 1;
    }
    let _ringStd = 40;
    let _ringInfo = null;
    // Phase 5.0.14: analyzeRing was used here before but missing from the import
    // list, so the old try/catch silently kept the default std. It is imported
    // now and the statistics really come from the Safe Interior only.
    try { _ringInfo = analyzeRing(_srcR, _srcG, _srcB, _preMask, w, h, _polyMask); } catch { _ringInfo = null; }
    if (!_ringInfo) {
      recordCleanSafety(r, { ...safety, status: 'uncertain', reasons: ['ring-sample-unavailable'] });
      return;
    }
    _ringStd = _ringInfo.std || _ringStd;
    const _ringMedian = ringMedianColor(_srcR, _srcG, _srcB, _preMask, w, h, _polyMask);
    const _ringMedLum = (_ringMedian[0] + _ringMedian[1] + _ringMedian[2]) / 3;
    // Ink specs: each ink colour with its own tolerance. Shadow and glow
    // colours are added so their pixels are also masked.
    const _inkSpecs = buildInkSpecs(_ringStd, _ringMedian);
    const nearAny = (j) => _inkSpecs.some((spec) => euclidColor([d[j], d[j + 1], d[j + 2]], spec.color) <= spec.tol);
    const corners = [
      [r.box.x, r.box.y], [r.box.x + r.box.w, r.box.y],
      [r.box.x + r.box.w, r.box.y + r.box.h], [r.box.x, r.box.y + r.box.h],
    ].map(([x, y]) => rotPoint(x, y, rcx, rcy, rot));
    const bx0 = Math.min(...corners.map((p) => p[0])) - x0 - 6;
    const bx1 = Math.max(...corners.map((p) => p[0])) - x0 + 6;
    const by0 = Math.min(...corners.map((p) => p[1])) - y0 - 6;
    const by1 = Math.max(...corners.map((p) => p[1])) - y0 + 6;
    let polyAreaPx = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const inPoly = pointInPoly(x + 0.5, y + 0.5, poly);
        if (inPoly) polyAreaPx++;
        // Mask only pixels that look like the original letters (ink/glow/
        // outline), so the background between and around letters stays
        // untouched and the clean result blends in smoothly.
        let m = false;
        if (inPoly) {
          const j = (y * w + x) * 4;
          if (nearAny(j)) m = true;
        }
        if (!m && x >= bx0 && x <= bx1 && y >= by0 && y <= by1) {
          const j = (y * w + x) * 4;
          if (nearAny(j)) m = true;
        }
        if (m && (!guard.safe || _polyMask[y*w+x])) { mask[y * w + x] = 1; masked++; }
      }
    }
    // Phase 4.2: Anti-aliasing edge band. Mask pixels within 2 px of an
    // already-masked pixel whose luminance differs from the ring median by
    // more than the adaptive tolerance.
    const _aaTol = adaptiveTolerance(_ringStd, 30, 0.5);
    const _edgeBand = new Uint8Array(_n);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (mask[i]) continue;
        // within 2px of a masked pixel?
        let near = false;
        for (let dy = -2; dy <= 2 && !near; dy++) {
          for (let dx = -2; dx <= 2; dx++) {
            const xx = x + dx, yy = y + dy;
            if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
            if (mask[yy * w + xx]) { near = true; break; }
          }
        }
        if (!near) continue;
        const j = i * 4;
        const lum = (d[j] + d[j + 1] + d[j + 2]) / 3;
        if (Math.abs(lum - _ringMedLum) > _aaTol) { _edgeBand[i] = 1; }
      }
    }
    for (let i = 0; i < _n; i++) { if (_edgeBand[i]) { mask[i] = 1; masked++; } }
    // Phase 4.2: remove connected components that are mostly outside the text
    // polygon, or that touch the working-window border (artwork/bubble lines).
    // Keep components that lie fully inside the polygon, even near the edge.
    const _ccVisited = new Uint8Array(_n);
    for (let i = 0; i < _n; i++) {
      if (!mask[i] || _ccVisited[i]) continue;
      const stack = [i];
      const comp = [];
      _ccVisited[i] = 1;
      let outside = 0;
      let touchesBorder = false;
      while (stack.length) {
        const idx = stack.pop();
        comp.push(idx);
        const cx = idx % w;
        const cy = (idx - cx) / w;
        if (cx === 0 || cy === 0 || cx === w - 1 || cy === h - 1) touchesBorder = true;
        if (!pointInPoly(cx + 0.5, cy + 0.5, poly)) outside++;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (!dx && !dy) continue;
            const nx = cx + dx;
            const ny = cy + dy;
            if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
            const nidx = ny * w + nx;
            if (!mask[nidx] || _ccVisited[nidx]) continue;
            _ccVisited[nidx] = 1;
            stack.push(nidx);
          }
        }
      }
      const remove = touchesBorder && outside > 0
        ? true
        : (comp.length > 0 && outside / comp.length > 0.3);
      if (remove) {
        for (const idx of comp) { mask[idx] = 0; masked--; }
      }
    }
    // Phase 5.0.11 (P0.6): the whole-polygon fallback is removed. When the
    // colour mask is too small to trust, stop and keep the original pixels.
    const minimumInk = Math.max(10, Math.round(polyAreaPx * CLEAN_SAFETY.minMaskCoverage));
    if (masked < minimumInk) {
      // A colour hint can miss warm or light ink. Retry only on a verified
      // flat field, with the original minimum enforced on glyph cores.
      if (guard.safe) {
        const minimumCore = Math.max(minimumInk, Math.ceil(guard.area * CLEAN_SAFETY.minMaskCoverage));
        applyVerifiedInpaintGlyph(ctx,r,guard,safety,srcCanvas,strength,minimumCore);
      } else {
        recordCleanSafety(r, { ...safety, status: 'uncertain', reasons: ['mask-too-small'] });
      }
      return;
    }
    if (!masked) return;
    // Grow the mask a little to swallow anti-aliased edges and glow halos.
    // The strength slider adds or removes a few extra pixels around letters.
    // Two-buffer dilation instead of copying the mask on every pass.
    mask = dilateMask(mask, w, h, dil);
    // Phase 5.0.11 (P0.4): every grow/dilate pass is clipped to the Safe Interior.
    clipMaskToPolygon(mask, w, h, poly);
    if (guard.safe) for (let i=0; i<mask.length; i++) mask[i] &= _polyMask[i];
    masked = 0;
    for (let i = 0; i < mask.length; i++) if (mask[i]) masked++;
    // Phase 5.0.11 (P0.7): an empty or abnormal mask is not cleaned.
    const coverageCheck = checkMaskCoverage(mask, w, h, polyAreaPx);
    if (!coverageCheck.ok) {
      recordCleanSafety(r, {
        ...safety,
        status: coverageCheck.reason === 'mask-empty' ? 'invalid' : 'uncertain',
        reasons: [coverageCheck.reason],
      });
      return;
    }

    if (guard.safe) {
      applyVerifiedInpaintGlyph(ctx,r,guard,safety,srcCanvas,strength);
      return;
    }
    r._glyphReview={status:'unsupported-background'};
    const n = w * h;
    const R = new Float32Array(n);
    const G = new Float32Array(n);
    const B = new Float32Array(n);
    let sr = 0;
    let sg = 0;
    let sb = 0;
    let cnt = 0;
    for (let i = 0; i < n; i++) {
      const j = i * 4;
      if (!mask[i]) { sr += d[j]; sg += d[j + 1]; sb += d[j + 2]; cnt++; }
    }
    if (!cnt) return;
    const ar = sr / cnt;
    const ag = sg / cnt;
    const ab = sb / cnt;
    for (let i = 0; i < n; i++) {
      const j = i * 4;
      if (mask[i]) { R[i] = ar; G[i] = ag; B[i] = ab; }
      else { R[i] = d[j]; G[i] = d[j + 1]; B[i] = d[j + 2]; }
    }
    // Phase 4.1: keep the original (pre-fill) pixel data so source-aware
    // line detection can run for the 'lineart' mode.
    const srcR = new Float32Array(n), srcG = new Float32Array(n), srcB = new Float32Array(n);
    for (let i = 0; i < n; i++) { const j = i * 4; srcR[i] = d[j]; srcG[i] = d[j + 1]; srcB[i] = d[j + 2]; }
    // Fill the erased pixels with the mode picked in the Cleaning settings
    // (auto / flat / gradient / texture / edge / adaptive).
    // Phase 5.0.14 (F-04): the inpaint ring is sampled inside the Safe Interior only.
    if (guard.safe) {
      R.fill(guard.color[0]); G.fill(guard.color[1]); B.fill(guard.color[2]);
    } else fillInpaint(R, G, B, mask, w, h, state.clean.mode, strength, glowLike ? 7 : 4, srcR, srcG, srcB, _polyMask);
    // Phase 5.0.11 (P0.4/P0.5): keep a copy of the destination window and
    // verify after writing that only mask pixels inside the Safe Interior changed.
    const destBefore = Uint8ClampedArray.from(dest);
    for (let i = 0; i < n; i++) {
      if (!mask[i] || (guard.safe && !_polyMask[i])) continue;
      const j = i * 4;
      dest[j] = Math.round(clamp(R[i], 0, 255));
      dest[j + 1] = Math.round(clamp(G[i], 0, 255));
      dest[j + 2] = Math.round(clamp(B[i], 0, 255));
      dest[j + 3] = 255;
    }
    let outsideMaskChanged = 0;
    for (let i = 0; i < n; i++) {
      if (mask[i]) continue;
      const j = i * 4;
      if (dest[j] !== destBefore[j] || dest[j + 1] !== destBefore[j + 1]
        || dest[j + 2] !== destBefore[j + 2] || dest[j + 3] !== destBefore[j + 3]) outsideMaskChanged++;
    }
    if (outsideMaskChanged > 0) {
      recordCleanSafety(r, { ...safety, status: 'rejected', reasons: ['outside-mask-changed'] });
      return;
    }
    ctx.putImageData(destImg, x0, y0);
    // Remember the cleaned result, so a moved or resized bubble keeps the same
    // cleaned background instead of a flat colour patch.
    const curRot = Number(r.rot) || 0;
    const modeKey = state.clean.mode + ':' + strength;
    if (!r.moved && !r._noPatch && (!r._patch || r._patchRot !== curRot || r._patchModeKey !== modeKey)) {
      capturePatch(ctx, r, mask, x0, y0, w, h, safety.safePoly);
      if (r._patch && srcCanvas) patchSources.set(r._patch.canvas,srcCanvas);
      r._patchRot = curRot;
      r._patchModeKey = modeKey;
    }
  } catch (err) {
    // Phase 5.0.11 (P0.6/P0.7): no whole-box or whole-polygon paint on
    // failure. The original pixels stay untouched and the failure is reported.
    if (r) {
      r._cleanSafety = { status: 'rejected', reasons: ['inpaint-error'], margin: 0 };
      r._cleanSafetyKey = 'rejected:inpaint-error';
    }
    if (!inpaintRegion._warned) {
      inpaintRegion._warned = true;
      console.warn('inpaintRegion: ซ่อมพื้นไม่สำเร็จ จึงคงภาพต้นฉบับบริเวณนั้นไว้', err);
    }
  }
}

// Save the cleaned pixels of one region into a small canvas stored on the
// region. Offsets are relative to the region box at the time of cleaning.
const patchSources = new WeakMap();
function capturePatch(ctx, r, mask, x0, y0, w, h, safeShape = null) {
  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!mask[y * w + x]) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (maxX < minX || maxY < minY) return;
  const pw = maxX - minX + 1;
  const ph = maxY - minY + 1;
  const c = document.createElement('canvas');
  c.width = pw;
  c.height = ph;
  c.getContext('2d').drawImage(ctx.canvas, x0 + minX, y0 + minY, pw, ph, 0, 0, pw, ph);
  const patchCtx = c.getContext('2d');
  const pixels = patchCtx.getImageData(0,0,pw,ph);
  for (let y=0; y<ph; y++) for (let x=0; x<pw; x++) {
    if (!mask[(minY+y)*w+minX+x]) pixels.data[(y*pw+x)*4+3] = 0;
  }
  patchCtx.putImageData(pixels,0,0);
  // Phase 5.0.14 (F-06): no fallback to the full bubble polygon. Without a
  // verified Safe Interior outline there is nothing safe to capture, so skip.
  if (!Array.isArray(safeShape) || safeShape.length < 3) return;
  r._patch = {
    canvas: c,
    x: x0 + minX,
    y: y0 + minY,
    ox: (x0 + minX) - r.box.x,
    oy: (y0 + minY) - r.box.y,
    w: pw,
    h: ph,
    // Geometry at the time of cleaning, so the patch can follow the bubble.
    box: { ...r.box },
    // Phase 5.0.11 (P0.4): the patch outline is the Safe Interior, never the
    // full bubble polygon.
    shape: safeShape.map(([x, y]) => [x, y]),
    rot: Number(r.rot) || 0,
  };
}

// Outline polygon of a patch, mapped into the bubble's current box (scaled,
// then rotated with the bubble). Page coordinates.
function patchPoly(p, r) {
  if (!p || !p.box || !Array.isArray(p.shape) || p.shape.length < 3) return null;
  const base = p.box;
  const b = r.box;
  const bc = boxCenter(base);
  const nc = boxCenter(b);
  const sx = b.w / base.w;
  const sy = b.h / base.h;
  const prot = Number(p.rot) || 0;
  const drot = (Number(r.rot) || 0) - prot;
  return p.shape.map(([x, y]) => {
    const [px, py] = rotPoint(x, y, bc[0], bc[1], prot);
    const qx = nc[0] + (px - bc[0]) * sx;
    const qy = nc[1] + (py - bc[1]) * sy;
    return rotPoint(qx, qy, nc[0], nc[1], drot);
  });
}

// Draw the saved cleaned background at the bubble's current position, scaled
// and rotated with the bubble and clipped to the bubble outline.
function drawPatch(ctx, r) {
  const p = r._patch;
  if (!p || !p.canvas || !p.box || p.box.w < 1 || p.box.h < 1) return;
  const W = ctx.canvas.width;
  const H = ctx.canvas.height;
  // Phase 5.0.14 (F-01): re-validate the CURRENT geometry before any pixel is
  // written. A stale validation result from the original capture is never
  // trusted: the mapped patch outline and the current bubble boundary must
  // both pass the Safety Gate, otherwise nothing is drawn.
  const poly = patchPoly(p, r);
  const pv = poly ? validateCleaningPolygon(poly, W, H) : null;
  if (!pv || pv.status !== 'verified') {
    recordCleanSafety(r, { status: 'invalid', reasons: ['invalid-patch-boundary'], margin: 0 });
    return;
  }
  const safety = evaluateCleanSafety(r, W, H);
  recordCleanSafety(r, safety);
  if (safety.status !== 'verified' || !safety.safePoly) return;
  if (r.moved || p.rot !== (Number(r.rot)||0) || JSON.stringify(p.box) !== JSON.stringify(r.box) ||
      JSON.stringify(p.shape) !== JSON.stringify(safety.safePoly)) {
    recordCleanSafety(r,{...safety,status:'uncertain',reasons:['boundary-conflict']});
    return;
  }
  if (!Number.isInteger(p.x) || !Number.isInteger(p.y) ||
      p.x < 0 || p.y < 0 || p.x + p.w > W || p.y + p.h > H ||
      p.canvas.width !== p.w || p.canvas.height !== p.h) {
    recordCleanSafety(r,{...safety,status:'invalid',reasons:['invalid-patch-boundary']});
    return;
  }
  ctx.save();
  const clipTo = (pts) => {
    ctx.beginPath();
    pts.forEach(([x, y], i) => {
      if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
    });
    ctx.closePath();
    ctx.clip();
  };
  // Clip to the current Safe Interior AND to the mapped patch outline. Both
  // must pass; the old safe shape alone is not trusted.
  clipTo(safety.safePoly);
  clipTo(poly);
  // Reuse only the original integer-aligned patch at its capture size.
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(p.canvas, p.x, p.y);
  ctx.restore();
  if (p.glyphReview) r._glyphReview=p.glyphReview;
}

function shiftGhost(g, dy) {
  return {
    ...g,
    box: { ...g.box, y: g.box.y + dy },
    shape: Array.isArray(g.shape) ? g.shape.map(([x, y]) => [x, y + dy]) : null,
    rot: Number(g.rot) || 0,
  };
}

// Manual clean for a rectangle the user draws on the page. If the area is one
// solid colour (text left inside a bubble) it is filled with that colour;
// otherwise the surrounding artwork is diffused inward so leftover text blends.
function inpaintRect(ctx, box, srcCanvas = null) {
  try {
    const W = ctx.canvas.width;
    const H = ctx.canvas.height;
    // Phase 5.0.11 (P0.4/P0.7): validate the manual box first. Invalid or
    // oversized boxes are ignored; the artwork stays untouched.
    if (!box || !Number.isFinite(box.x) || !Number.isFinite(box.y)
      || !Number.isFinite(box.w) || !Number.isFinite(box.h)) return;
    // Phase 5.0.14 (F-02): a manual box is an explicit user selection, not a
    // bubble boundary. It must still pass polygon/box validation and the
    // write is verified to stay inside the box before it is committed.
    const boxPoly = [[box.x, box.y], [box.x + box.w, box.y], [box.x + box.w, box.y + box.h], [box.x, box.y + box.h]];
    const boxCheck = validateCleaningPolygon(boxPoly, W, H, { minAreaPx: 9, minFillRatio: 0.99 });
    if (!boxCheck || boxCheck.status !== 'verified' || !(box.w >= 3 && box.h >= 3)
      || box.w * box.h > W * H * CLEAN_SAFETY.maxBoxPageRatio) {
      if (!inpaintRect._warnedBox) {
        inpaintRect._warnedBox = true;
        console.warn('inpaintRect: กรอบคลีนไม่ผ่านการตรวจสอบ (ขนาด/พิกัดผิดปกติ) จึงข้ามกรอบนี้');
      }
      return;
    }
    // Half-open pixel-centre bounds, identical to the polygon rasterizer.
    const bx0 = clamp(Math.ceil(box.x - .5), 0, W - 1);
    const by0 = clamp(Math.ceil(box.y - .5), 0, H - 1);
    const bx1 = clamp(Math.ceil(box.x + box.w - .5) - 1, 0, W - 1);
    const by1 = clamp(Math.ceil(box.y + box.h - .5) - 1, 0, H - 1);
    // Phase 5.0.11 (P0.4): the repair mask stays inside the manual box. The
    // old grow (expand 1-2 px beyond the box at high strength) is removed.
    const rw = bx1 - bx0 + 1;
    const rh = by1 - by0 + 1;
    if (rw < 3 || rh < 3) return;
    const pad = Math.max(8, Math.round(Math.min(rw, rh) * 0.35));
    const x0 = clamp(bx0 - pad, 0, W - 1);
    const y0 = clamp(by0 - pad, 0, H - 1);
    const x1 = clamp(bx1 + pad, 0, W - 1);
    const y1 = clamp(by1 + pad, 0, H - 1);
    const w = x1 - x0 + 1;
    const h = y1 - y0 + 1;
    const srcCtx = srcCanvas && srcCanvas !== ctx.canvas ? srcCanvas.getContext('2d', { willReadFrequently: true }) : ctx;
    const img = srcCtx.getImageData(x0, y0, w, h);
    const d = img.data;
    // Read the current destination before writing, so cleaning one area does
    // not overwrite pixels cleaned earlier in neighbouring areas.
    const destImg = ctx.getImageData(x0, y0, w, h);
    const dest = destImg.data;
    const rx = bx0 - x0;
    const ry = by0 - y0;

    // Sample a ring just outside the box to check for one solid colour.
    const buckets = new Map();
    let total = 0;
    const sample = (px, py) => {
      if (px < 0 || py < 0 || px >= w || py >= h) return;
      const j = (py * w + px) * 4;
      const key = ((d[j] >> 4) << 8) | ((d[j + 1] >> 4) << 4) | (d[j + 2] >> 4);
      const e = buckets.get(key) || { n: 0, r: 0, g: 0, b: 0 };
      e.n++; e.r += d[j]; e.g += d[j + 1]; e.b += d[j + 2];
      buckets.set(key, e);
      total++;
    };
    const off = 2;
    const stepX = Math.max(1, Math.round(rw / 24));
    const stepY = Math.max(1, Math.round(rh / 24));
    for (let x = bx0; x <= bx1; x += stepX) {
      for (const o of [off, off + 1]) {
        sample(x - x0, by0 - y0 - o);
        sample(x - x0, by1 - y0 + o);
      }
    }
    for (let y = by0; y <= by1; y += stepY) {
      for (const o of [off, off + 1]) {
        sample(bx0 - x0 - o, y - y0);
        sample(bx1 - x0 + o, y - y0);
      }
    }
    let best = null;
    for (const e of buckets.values()) if (!best || e.n > best.n) best = e;
    const cmode = state.clean.mode || 'auto';
    if (best && total >= 8 && best.n / total >= 0.8 && (cmode === 'auto' || cmode === 'flat' || cmode === 'adaptive')) {
      // Phase 5.0.14 (F-02): verify after the flat fill that no pixel outside
      // the user box changed; restore the previous pixels if anything leaked.
      const beforeFlat = Uint8ClampedArray.from(dest);
      ctx.fillStyle = rgbToHex(best.r / best.n, best.g / best.n, best.b / best.n);
      ctx.fillRect(bx0, by0, rw, rh);
      const afterFlat = ctx.getImageData(x0, y0, w, h).data;
      let leaked = 0;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          if (x >= rx && x < rx + rw && y >= ry && y < ry + rh) continue;
          const j = (y * w + x) * 4;
          if (afterFlat[j] !== beforeFlat[j] || afterFlat[j + 1] !== beforeFlat[j + 1]
            || afterFlat[j + 2] !== beforeFlat[j + 2] || afterFlat[j + 3] !== beforeFlat[j + 3]) leaked++;
        }
      }
      if (leaked > 0) {
        ctx.putImageData(destImg, x0, y0);
        console.warn('inpaintRect: พิกเซลนอกกรอบเปลี่ยน จึงคืนภาพเดิม (' + leaked + ' px)');
      }
      return;
    }

    // Heat-diffusion fill over the whole rectangle.
    const n = w * h;
    const R = new Float32Array(n);
    const G = new Float32Array(n);
    const B = new Float32Array(n);
    const mask = new Uint8Array(n);
    for (let y = ry; y < ry + rh; y++) {
      for (let x = rx; x < rx + rw; x++) mask[y * w + x] = 1;
    }
    let sr = 0;
    let sg = 0;
    let sb = 0;
    let cnt = 0;
    for (let i = 0; i < n; i++) {
      const j = i * 4;
      if (!mask[i]) { sr += d[j]; sg += d[j + 1]; sb += d[j + 2]; cnt++; }
    }
    if (!cnt) return;
    const ar = sr / cnt;
    const ag = sg / cnt;
    const ab = sb / cnt;
    for (let i = 0; i < n; i++) {
      const j = i * 4;
      if (mask[i]) { R[i] = ar; G[i] = ag; B[i] = ab; }
      else { R[i] = d[j]; G[i] = d[j + 1]; B[i] = d[j + 2]; }
    }
    const srcR2 = new Float32Array(n), srcG2 = new Float32Array(n), srcB2 = new Float32Array(n);
    for (let i = 0; i < n; i++) { const j = i * 4; srcR2[i] = d[j]; srcG2[i] = d[j + 1]; srcB2[i] = d[j + 2]; }
    fillInpaint(R, G, B, mask, w, h, state.clean.mode, state.clean.strength, 4, srcR2, srcG2, srcB2);
    // Phase 5.0.14 (F-02): keep a copy and verify only box pixels change
    // before the result is committed to the canvas.
    const destBeforeDiff = Uint8ClampedArray.from(dest);
    for (let y = ry; y < ry + rh; y++) {
      for (let x = rx; x < rx + rw; x++) {
        const i = y * w + x;
        const j = i * 4;
        if (!mask[i]) continue;
        dest[j] = Math.round(clamp(R[i], 0, 255));
        dest[j + 1] = Math.round(clamp(G[i], 0, 255));
        dest[j + 2] = Math.round(clamp(B[i], 0, 255));
        dest[j + 3] = 255;
      }
    }
    let outsideBoxChanged = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (x >= rx && x < rx + rw && y >= ry && y < ry + rh) continue;
        const j = (y * w + x) * 4;
        if (dest[j] !== destBeforeDiff[j] || dest[j + 1] !== destBeforeDiff[j + 1]
          || dest[j + 2] !== destBeforeDiff[j + 2] || dest[j + 3] !== destBeforeDiff[j + 3]) outsideBoxChanged++;
      }
    }
    if (outsideBoxChanged > 0) {
      console.warn('inpaintRect: พิกเซลนอกกรอบเปลี่ยน จึงไม่เขียนผล (' + outsideBoxChanged + ' px)');
      return;
    }
    ctx.putImageData(destImg, x0, y0);
  } catch (err) {
    // No flat paint fallback: leave the artwork untouched and report it.
    if (!inpaintRect._warned) {
      inpaintRect._warned = true;
      console.warn('inpaintRect: ซ่อมพื้นไม่สำเร็จ จึงคงภาพต้นฉบับบริเวณนั้นไว้', err);
    }
  }
}

function parseHex(value) {
  if (typeof value !== 'string') return null;
  const s = value.trim();
  if (/^#[0-9a-f]{6}$/i.test(s)) return s.toLowerCase();
  if (/^#[0-9a-f]{3}$/i.test(s)) return '#' + s.slice(1).split('').map((c) => c + c).join('').toLowerCase();
  return null;
}

function planChunks(page) {
  const W = page.width;
  const H = page.height;
  if (H <= W * 2.2) return [{ index: 0, x: 0, y: 0, w: W, h: H }];
  let chunkH = Math.round(W * 1.35);
  const overlap = Math.round(chunkH * 0.1);
  const maxChunks = 10;
  if (H / (chunkH - overlap) > maxChunks) chunkH = Math.ceil(H / maxChunks) + overlap;
  const step = chunkH - overlap;
  const chunks = [];
  let y = 0;
  let i = 0;
  while (y < H && i < maxChunks + 2) {
    const h = Math.min(chunkH, H - y);
    chunks.push({ index: i, x: 0, y, w: W, h });
    if (y + h >= H) break;
    y += step;
    i++;
  }
  return chunks;
}

// JPEG data URL kept under `maxChars` so the request stays inside the Vercel
// Function body limit (about 4.5 MB). Quality drops first, then the size.
function jpegUnderLimit(canvas, maxChars = 3200000, dimensions = null) {
  let c = canvas;
  let url = '';
  for (let attempt = 0; attempt < 6; attempt++) {
    for (let q = 0.9; q >= 0.55; q -= 0.1) {
      url = c.toDataURL('image/jpeg', q);
      if (dimensions) Object.assign(dimensions,{w:c.width,h:c.height});
      if (url.length <= maxChars) {
        return url;
      }
    }
    const nc = document.createElement('canvas');
    nc.width = Math.max(1, Math.round(c.width * 0.8));
    nc.height = Math.max(1, Math.round(c.height * 0.8));
    const xctx = nc.getContext('2d');
    xctx.fillStyle = '#ffffff';
    xctx.fillRect(0, 0, nc.width, nc.height);
    xctx.drawImage(c, 0, 0, nc.width, nc.height);
    c = nc;
  }
  return url;
}

function chunkToDataUrl(page, chunk) {
  const c = document.createElement('canvas');
  const scale = Math.min(1, 1600 / Math.max(chunk.w, chunk.h));
  c.width = Math.max(1, Math.round(chunk.w * scale));
  c.height = Math.max(1, Math.round(chunk.h * scale));
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(page.img, chunk.x, chunk.y, chunk.w, chunk.h, 0, 0, c.width, c.height);
  chunk.ocrImage = {};
  return jpegUnderLimit(c,3200000,chunk.ocrImage);
}

function mapRegion(raw, chunk, page) {
  if (!raw || typeof raw !== 'object') return null;
  const num = v => Number.isFinite(+v) ? +v : 0;
  const coordinateInput = raw.coordinateInput || readProviderGeometry(raw);
  const geometry = mapOcrGeometry(coordinateInput, chunk, page, {
    isPolygonValid: p => polygonArea(p) >= 4 && !polygonSelfIntersects(p),
    verifyAlternative: (box, shape) => {
      if (raw.glow || ['sfx','sign'].includes(raw.kind)) return false;
      const candidate = {box,shape,kind:raw.kind};
      const safety = evaluateCleanSafety(candidate,page.width,page.height);
      return boundaryFor(getSrcCanvas(page),candidate,safety).status === 'verified';
    },
  });
  const box = geometry.box ? {...geometry.box} : {x:0,y:0,w:0,h:0};
  const ocrBox = {...box};
  const usable = geometry.status === 'verified' || geometry.status === 'corrected';
  const ocrSource = {
    pageId: page.id, slice: { index: chunk.index, x: chunk.x, y: chunk.y, w: chunk.w, h: chunk.h },
    inputBox: coordinateInput.rawBox, rawPolygon: coordinateInput.rawPolygon,
    order: coordinateInput.order, units: coordinateInput.units, ocrImage:chunk.ocrImage ?? null,
  };
  const shape = usable ? geometry.polygon : null;
  const mappingIssue = usable ? null : geometry.reasons[0];
  // Refine the box with the outline after the adapter validates their relationship.
  if (shape) {
    const xs = shape.map((p) => p[0]);
    const ys = shape.map((p) => p[1]);
    const sb = { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
    const scx = (sb.x0 + sb.x1) / 2;
    const scy = (sb.y0 + sb.y1) / 2;
    const bcx = box.x + box.w / 2;
    const bcy = box.y + box.h / 2;
    const far = Math.abs(scx - bcx) > box.w * 0.25 || Math.abs(scy - bcy) > box.h * 0.25
      || (sb.x1 - sb.x0) > box.w * 1.8 || (sb.y1 - sb.y0) > box.h * 1.8
      || (sb.x1 - sb.x0) < box.w * 0.5 || (sb.y1 - sb.y0) < box.h * 0.5;
    if (far) {
      const m = Math.min(page.width, page.height) * 0.004;
      box.x = Math.max(0, sb.x0 - m);
      box.y = Math.max(0, sb.y0 - m);
      box.w = Math.max(4, Math.min(page.width, sb.x1 + m) - box.x);
      box.h = Math.max(4, Math.min(page.height, sb.y1 + m) - box.y);
    }
  }
  const shapeFrac = shape ? shapeFractions(shape, box) : null;
  const original = String(raw.original ?? '').trim();
  const translation = String(raw.translation ?? '').trim();
  if (!original && !translation) return null;

  let fill = parseHex(raw.bg);
  // Sample the real bubble colour from the artwork that sits just inside the
  // bubble outline; that matches the page better than the model's colour guess.
  const sampled = shape && shape.length >= 3 ? autoBg(page, box, shape) : null;
  if (sampled) fill = sampled.hex;
  if (!fill) fill = usable ? autoBg(page, box).hex : '#ffffff';
  const artBg = Boolean(sampled && !sampled.uniform);
  if (state.style.boxTouched) fill = state.style.boxColor;
  const ink = state.style.colorTouched ? state.style.textColor : (parseHex(raw.color) || (luminance(fill) < 0.45 ? '#ffffff' : '#141414'));
  const color2 = state.style.colorTouched ? null : parseHex(raw.color2);
  const gradientAngle = Number.isFinite(+raw.gradientAngle) ? clamp(Math.round(+raw.gradientAngle), 0, 359) : 90;
  const outlineColor = parseHex(raw.outline);
  const glowColor = parseHex(raw.glowColor);
  let parts = normalizeParts(raw.parts, {
    color: ink,
    color2,
    gradientAngle,
    font: FONT_STACKS[raw.font] ? raw.font : 'sans',
    bold: raw.bold !== false,
    italic: Boolean(raw.italic),
  });
  // A forced global text colour wins over the per-part colours.
  if (parts && state.style.colorTouched) parts = parts.map((p) => ({ ...p, color: ink, color2: null }));
  // Keep the model's relative sizes close to the original lettering; the user
  // can still change the size with the sliders.
  if (parts) parts = parts.map((p) => ({ ...p, size: clamp(Number(p.size) || 1, 1, 1.8) }));

  return {
    id: uid(),
    box,
    ocrBox,
    ocrSource,
    mappingIssue,
    geometry,
    shape,
    shapeFrac,
    shapeStyle: 'auto',
    place: 'auto',
    original,
    translation,
    kind: raw.kind || 'speech',
    fill,
    color: ink,
    color2,
    gradientAngle,
    bold: raw.bold !== false,
    italic: Boolean(raw.italic),
    align: ['left', 'center', 'right'].includes(raw.align) ? raw.align : 'center',
    font: FONT_STACKS[raw.font] ? raw.font : 'sans',
    fontPick: '',
    fontSize: null,
    outlineColor,
    glowColor,
    glow: Boolean(raw.glow),
    parts,
    angle: regionTextAngle(raw),
    size: clamp(Number(raw.size) || 1, 1, 1.8),
    offset: Array.isArray(raw.offset) && raw.offset.length >= 2
      ? [clamp(Math.round(num(raw.offset[0])), 0, 1000), clamp(Math.round(num(raw.offset[1])), 0, 1000)]
      : [500, 500],
    artBg,
    moved: false,
    visible: true,
    rot: 0,
    skewX: 0,
    skewY: 0,
    image: null,
    _img: null,
    opacity: null,
  };
}


/* =========================================================
   Drawing
   ========================================================= */

function roundRectPath(ctx, x, y, w, h, r) {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.arcTo(x + w, y, x + w, y + rr, rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.arcTo(x + w, y + h, x + w - rr, y + h, rr);
  ctx.lineTo(x + rr, y + h);
  ctx.arcTo(x, y + h, x, y + h - rr, rr);
  ctx.lineTo(x, y + rr);
  ctx.arcTo(x, y, x + rr, y, rr);
  ctx.closePath();
}

// Polygon outline for a box, for the shape picker (bubble shapes that are not
// taken from the original artwork). 'auto' returns null (handled elsewhere).
function boxShapePoly(b, style) {
  const { x, y, w, h } = b;
  const cx = x + w / 2;
  const cy = y + h / 2;
  const pts = [];
  if (style === 'ellipse') {
    for (let i = 0; i < 28; i++) {
      const a = (i / 28) * Math.PI * 2;
      pts.push([cx + Math.cos(a) * (w / 2), cy + Math.sin(a) * (h / 2)]);
    }
    return pts;
  }
  if (style === 'cloud') {
    // Puffy thought-bubble: round bumps around an ellipse (quadratic arcs).
    const bumps = 12;
    const per = 6;
    for (let k = 0; k < bumps; k++) {
      const a0 = (k / bumps) * Math.PI * 2;
      const a1 = ((k + 1) / bumps) * Math.PI * 2;
      const p0 = [cx + Math.cos(a0) * (w / 2) * 0.86, cy + Math.sin(a0) * (h / 2) * 0.86];
      const p1 = [cx + Math.cos(a1) * (w / 2) * 0.86, cy + Math.sin(a1) * (h / 2) * 0.86];
      const mx = (p0[0] + p1[0]) / 2;
      const my = (p0[1] + p1[1]) / 2;
      const nx = mx - cx;
      const ny = my - cy;
      const nl = Math.hypot(nx, ny) || 1;
      const chord = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
      const ctrl = [mx + (nx / nl) * chord * 0.62, my + (ny / nl) * chord * 0.62];
      for (let s = 0; s < per; s++) {
        const t = s / per;
        const u = 1 - t;
        pts.push([
          u * u * p0[0] + 2 * u * t * ctrl[0] + t * t * p1[0],
          u * u * p0[1] + 2 * u * t * ctrl[1] + t * t * p1[1],
        ]);
      }
    }
    return pts;
  }
  if (style === 'burst') {
    const n = 16;
    for (let i = 0; i < n * 2; i++) {
      const a = (i / (n * 2)) * Math.PI * 2 - Math.PI / 2;
      const k = i % 2 ? 0.76 : 1;
      pts.push([cx + Math.cos(a) * (w / 2) * k, cy + Math.sin(a) * (h / 2) * k]);
    }
    return pts;
  }
  if (style === 'round' || style === 'pill' || style === 'rect' || style === 'auto') {
    const r = style === 'pill' ? Math.min(w, h) / 2
      : style === 'rect' || style === 'auto' ? 0 : Math.min(w, h) * 0.32;
    const rr = Math.max(0, Math.min(r, w / 2, h / 2));
    if (rr < 0.5) return [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
    const corners = [
      [x + w - rr, y + rr, -Math.PI / 2, 0],
      [x + w - rr, y + h - rr, 0, Math.PI / 2],
      [x + rr, y + h - rr, Math.PI / 2, Math.PI],
      [x + rr, y + rr, Math.PI, Math.PI * 1.5],
    ];
    for (const [ccx, ccy, a0, a1] of corners) {
      for (let s = 0; s <= 4; s++) {
        const a = a0 + (a1 - a0) * (s / 4);
        pts.push([ccx + Math.cos(a) * rr, ccy + Math.sin(a) * rr]);
      }
    }
    return pts;
  }
  return [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
}

function erasePath(ctx, r) {
  ctx.beginPath();
  // The outline (AI shape or picked shape) follows the box when moved/resized,
  // so the cleaned area always sits on the bubble at its current position.
  const poly = bubblePoly(r);
  if (poly) {
    poly.forEach(([x, y], i) => { if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); });
    ctx.closePath();
    return;
  }
  const radius = r.kind === 'narration' || r.kind === 'sign'
    ? Math.min(r.box.w, r.box.h) * 0.06
    : Math.min(r.box.w, r.box.h) * 0.32;
  roundRectPath(ctx, r.box.x + 1, r.box.y + 1, Math.max(1, r.box.w - 2), Math.max(1, r.box.h - 2), radius);
}

// Fill the erase shape, then stroke its edge with the same colour so the
// anti-aliased rim of the old letters is covered too (clean in one pass).
function boundaryFor(canvas, r, safety) {
  if (!safety.safePoly) return { status: 'invalid', reason: 'invalid-polygon' };
  if ((r.glow && r.artBg) || ['sfx','sign'].includes(r.kind)) return { status: 'not-applicable', reason: 'boundary-uncertain' };
  const center = boxCenter(r.box);
  const poly = safety.safePoly.map(([x,y]) => rotPoint(x,y,...center,Number(r.rot)||0));
  const xs = poly.map(p => p[0]), ys = poly.map(p => p[1]);
  const left = Math.floor(Math.min(...xs)), right = Math.ceil(Math.max(...xs));
  const top = Math.floor(Math.min(...ys)), bottom = Math.ceil(Math.max(...ys));
  const windowFor = pad => {
    const x = Math.max(0, left-pad), y = Math.max(0, top-pad);
    return { x, y, w: Math.min(canvas.width, right+pad)-x, h: Math.min(canvas.height, bottom+pad)-y };
  };
  const maxPixels = 2000000;
  const pad = Math.max(56, Math.ceil(Math.max(r.box.w,r.box.h)*.4));
  let window = windowFor(pad);
  const bounded = window.w * window.h > maxPixels;
  // Shrink only the context, never the polygon or the verification budget.
  // Keep at least the normal minimum context for a high-resolution crop.
  if (bounded) {
    let lo = 56, hi = pad;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      const roi = windowFor(mid);
      if (roi.w * roi.h <= maxPixels) lo = mid;
      else hi = mid - 1;
    }
    window = windowFor(lo);
  }
  const {x,y,w,h} = window;
  if (w*h > maxPixels || w <= 0 || h <= 0) return { status:'invalid', reason:'invalid-boundary-window' };
  const img = canvas.getContext('2d').getImageData(x,y,w,h);
  const analysis = analyzeBoundary(img.data,w,h,poly.map(([u,v]) => [u-x,v-y]));
  // A reduced context is only useful when it proves an enclosed field.
  // Do not enter the legacy open-artwork path from a crop that used to fail.
  if (bounded && analysis.status !== 'verified') return { status:'invalid', reason:'invalid-boundary-window' };
  return { x, y, sourcePixels: img.data, ...analysis };
}

function inspectBox(page, b) {
  const spec = cleaningSpecFor(b);
  return boundaryFor(getSrcCanvas(page),spec,evaluateCleanSafety(spec,page.width,page.height));
}

// Display only. Never attach the overlay to a page, result or export.
let boundaryPreviewStamp = null;

function showBoundary(page,b) {
  const panel = $('#boundaryPreview');
  if (!panel) return;
  const cv = $('#boundaryMap');
  panel.ontoggle = () => {
    if (!panel.open || !page || !b) {
      if (boundaryPreviewStamp) {
        boundaryPreviewStamp=null;
        cv.width=0;
        cv.height=0;
      }
      return;
    }
    const key = JSON.stringify([page.id,sourceIdentity(page.img),page.width,page.height,
      b.id,geometryKey(b),b.result?.revision]);
    const review = b.result?.glyphReview;
    if (boundaryPreviewStamp?.key===key && boundaryPreviewStamp.review===review) return;
    const g = inspectBox(page,b);
    boundaryPreviewStamp={key,review};
    const msg = $('#boundaryMessage');
    cv.hidden = !g.geometry;
    msg.textContent = g.safe ? (g.method === 'bounded-gap' ? 'ตรวจพบขอบรูปทรงซับซ้อน · ' : 'ตรวจพบขอบ · ') + ' แดง ป้องกันขอบและหาง · เขียว พื้นที่ปลอดภัย · น้ำเงิน จุดที่อาจเป็นข้อความ · หาก Polygon แคบอาจคลีนไม่ครบ กรุณาตรวจสอบ Mask'
      : 'ยังไม่สามารถยืนยันขอบบับเบิล · สีส้มคือพื้นที่ไม่แน่ใจ กรุณาปรับ Polygon หรือตรวจ Mask';
    if (!g.geometry) {
      cv.width=0;
      cv.height=0;
      return;
    }
    cv.width = g.w;
    cv.height = g.h;
    const ctx = cv.getContext('2d');
    ctx.drawImage(getSrcCanvas(page),-g.x,-g.y);
    const img = ctx.getImageData(0,0,g.w,g.h);
    for (let i=0; i<g.geometry.length; i++) {
      if (!g.geometry[i]) continue;
      const rgb = !g.safe ? [255,145,0] : !g.safe[i] ? [255,20,30] :
        g.candidate[i] ? [30,120,255] : [10,210,80];
      for (let c=0;c<3;c++) img.data[i*4+c] = (img.data[i*4+c]+rgb[c])/2;
    }
    ctx.putImageData(img,0,0);
    const marks=b.result?.glyphReview?.spans;
    if (marks?.length) {
      ctx.fillStyle='rgba(224,26,125,.85)';
      for(const [x,y,width] of marks) ctx.fillRect(x-g.x,y-g.y,width,1);
      msg.textContent += ' · ชมพู จุดที่ควรตรวจหลังคลีน';
    }
  };
  if (panel.open || boundaryPreviewStamp) panel.ontoggle();
}

function paintInterior(ctx, g, alpha) {
  ctx.save();
  try {
    ctx.globalAlpha = alpha;
    ctx.fillStyle = 'rgb(' + g.color.join(',') + ')';
    for (let y = 0; y < g.h; y++) {
      let start = -1;
      for (let x = 0; x <= g.w; x++) {
        const i = y*g.w+x;
        if (x < g.w && g.candidate[i] && g.safe[i] && !g.protectedMask[i]) {
          if (start === -1) start = x;
        } else if (start !== -1) {
          ctx.beginPath();
          ctx.rect(g.x+start,g.y+y,x-start,1);
          ctx.fill();
          start = -1;
        }
      }
    }
  } finally { ctx.restore(); }
}

function applyVerifiedInpaintGlyph(ctx,r,guard,safety,source,strength,minimumCore=0) {
  const capture = !r.moved && !r._noPatch ? (pixels,x,y,w,h) => {
    capturePatch(ctx,r,pixels,x,y,w,h,safety.safePoly);
    if (r._patch && source) patchSources.set(r._patch.canvas,source);
    r._patchRot = Number(r.rot) || 0;
    r._patchModeKey = state.clean.mode + ':' + strength;
  } : null;
  const result = cleanGlyphInterior(ctx,r,guard,1,capture,minimumCore);
  if (!result.ok) recordCleanSafety(r,{...safety,status:'uncertain',reasons:[result.reason]});
}

function cleanGlyphInterior(ctx, r, g, alpha, capture = null, minimumCore = 0) {
  const {x,y,w,h} = g;
  const corners = [[r.box.x,r.box.y],[r.box.x+r.box.w,r.box.y],
    [r.box.x+r.box.w,r.box.y+r.box.h],[r.box.x,r.box.y+r.box.h]]
    .map(([u,v])=>rotPoint(u,v,...boxCenter(r.box),Number(r.rot)||0));
  const xs=corners.map(p=>p[0]),ys=corners.map(p=>p[1]);
  const left=Math.min(...xs),top=Math.min(...ys);
  const text = {x:left-x,y:top-y,w:Math.max(...xs)-left,h:Math.max(...ys)-top};
  const glyph = buildGlyphMask(g.sourcePixels,g,text);
  if (!glyph) return {ok:false, reason:'unsafe-sampling'};
  const coverage = glyph.corePixels < minimumCore
    ? { ok:false, reason:'mask-too-small' }
    : checkMaskCoverage(glyph.initial,w,h,g.area);
  const toSummary = (inspection, passes, accepted, finalMask, changed) => {
    const spans = [];
    // Keep review coordinates with this result without persisting ROI bitmaps.
    for (let row=0; row<h && spans.length<1024; row++) {
      let start=-1;
      for(let col=0;col<=w && spans.length<1024;col++){
        if (col<w && inspection.residual[row*w+col]) {
          if (start<0) start=col;
        } else if (start>=0) {
          spans.push([x+start,y+row,col-start]);
          start=-1;
        }
      }
    }
    return {status:inspection.inside?'residual-detected':inspection.outsideGeometry?'possible-residual':'no-residual-detected',
      inside:inspection.inside,outsideGeometry:inspection.outsideGeometry,
      originalGlyphPixels:glyph.originalGlyphPixels, initialPixels:glyph.initialPixels,
      finalPixels:finalMask.reduce((sum,value)=>sum+value,0), components:glyph.components,
      changed, backgroundDistance:inspection.meanDistance, passes, accepted, spans};
  };
  if (!coverage.ok) {
    const residual = inspectGlyphResidual(g.sourcePixels,glyph,g.color);
    r._glyphReview=toSummary(residual,0,false,glyph.initial,0);
    return {ok:false, reason:coverage.reason};
  }
  const before = ctx.getImageData(x,y,w,h);
  const finalMask = glyph.initial.slice();
  try {
    paintInterior(ctx,{...g,candidate:glyph.initial},alpha);
    const initial = ctx.getImageData(x,y,w,h);
    const initialInspection = inspectGlyphResidual(initial.data,glyph,g.color);
    let inspection = initialInspection, final = initial, passes=0, accepted=false;
    if (alpha===1 && inspection.inside) {
      const proposed = initial.data.slice();
      const added = new Uint8Array(w*h);
      for(let i=0;i<added.length;i++){
        if (!glyph.target[i] || glyph.initial[i] || !inspection.residual[i] || !g.safe[i] || g.protectedMask[i]) continue;
        added[i]=1;
        proposed.set(g.color,i*4);
      }
      passes=1;
      const next = inspectGlyphResidual(proposed,glyph,g.color);
      const union = finalMask.map((value,i)=>value|added[i]);
      if (checkMaskCoverage(union,w,h,g.area).ok &&
          validateGlyphReclean(initial.data,proposed,added,g,inspection,next)) {
        final.data.set(proposed);
        finalMask.set(union);
        inspection=next;
        accepted=true;
      }
    }
    let changed=0;
    for(let i=0;i<finalMask.length;i++){
      const j=i*4;
      if (before.data[j]===final.data[j] && before.data[j+1]===final.data[j+1] &&
          before.data[j+2]===final.data[j+2] && before.data[j+3]===final.data[j+3]) continue;
      if (!finalMask[i] || !g.safe[i] || g.protectedMask[i]) {
        ctx.putImageData(before,x,y);
        return {ok:false, reason:'outside-mask-changed'};
      }
      changed++;
    }
    if (accepted) ctx.putImageData(final,x,y);
    if (capture) capture(finalMask,x,y,w,h);
    r._glyphReview={...toSummary(inspection,passes,accepted,finalMask,changed),
      adaptiveMask:minimumCore>0,
      initialResidual:initialInspection.inside,
      initialBackgroundDistance:initialInspection.meanDistance,
      recleanReason:passes ? accepted ? 'residual-reduced' : 'candidate-not-improved' : 'not-attempted'};
    if (r._patch) r._patch.glyphReview=r._glyphReview;
    return {ok:true};
  } catch (err) {
    ctx.putImageData(before,x,y);
    throw err;
  }
}

function fillErase(ctx, r, cover = false, srcCanvas = null) {
  const alpha = fillAlpha(r);
  const W = ctx.canvas.width;
  const H = ctx.canvas.height;
  const b = r && r.box;
  const validBox = Boolean(b) && Number.isFinite(b.x) && Number.isFinite(b.y)
    && Number.isFinite(b.w) && Number.isFinite(b.h) && b.w >= 3 && b.h >= 3
    && b.w * b.h <= W * H * CLEAN_SAFETY.maxBoxPageRatio
    && b.x >= 0 && b.y >= 0 && b.x + b.w <= W && b.y + b.h <= H;
  if (!validBox) {
    recordCleanSafety(r, { status: 'invalid', reasons: ['invalid-box'], margin: 0 });
    return;
  }
  const [ecx, ecy] = boxCenter(b);
  const rot = Number(r.rot) || 0;
  if (cover) {
    // Explicit user selection. Protect enclosed fields when detectable.
    // Phase 5.0.14 (F-02): the box must pass polygon/page validation and the
    // fill is clipped to the box outline (including when it is rotated), so no
    // pixel outside the user selection can change.
    const coverPoly = [[b.x, b.y], [b.x + b.w, b.y], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h]];
    const coverCheck = validateCleaningPolygon(coverPoly, W, H, { minAreaPx: 9, minFillRatio: 0.99 });
    if (!coverCheck || coverCheck.status !== 'verified' || b.w * b.h > W * H * CLEAN_SAFETY.maxBoxPageRatio) {
      recordCleanSafety(r, { status: 'invalid', reasons: ['invalid-box'], margin: 0 });
      return;
    }
    const selected = { ...r, shape:coverPoly, shapeFrac:null, shapeStyle:'auto', moved:false };
    const safety = evaluateCleanSafety(selected,W,H);
    if (safety.status === 'verified') {
      const g = boundaryFor(srcCanvas || ctx.canvas,selected,safety);
      if (g.safe) {
        recordCleanSafety(r,safety);
        paintInterior(ctx,g,alpha);
        return;
      }
      if (g.outlineEvidence || g.status === 'invalid') {
        recordCleanSafety(r,{...safety,status:'uncertain',reasons:[g.reason]});
        return;
      }
    }
    // Explicit artwork override still respects the rotated pixel-centre
    // selection. Canvas antialiasing must not paint partial outside pixels.
    const polygon = coverPoly.map(([x,y]) => rotPoint(x,y,ecx,ecy,rot));
    const rotated = validateCleaningPolygon(polygon,W,H,{minAreaPx:9,minFillRatio:.30});
    if (rotated?.status !== 'verified') {
      recordCleanSafety(r,{status:'invalid',reasons:['invalid-box'],margin:0});
      return;
    }
    const xs = polygon.map(([x])=>x), ys = polygon.map(([,y])=>y);
    const left = Math.ceil(Math.min(...xs)-.5), right = Math.ceil(Math.max(...xs)-.5);
    const top = Math.ceil(Math.min(...ys)-.5), bottom = Math.ceil(Math.max(...ys)-.5);
    ctx.save();
    try {
      ctx.globalAlpha = alpha;
      ctx.fillStyle = r.fill;
      for (let y=top; y<bottom; y++) {
        let start = -1;
        for (let x=left; x<=right; x++) {
          if (x<right && pointInPoly(x+.5,y+.5,polygon)) {
            if (start<0) start = x;
          } else if (start>=0) {
            ctx.fillRect(start,y,x-start,1);
            start = -1;
          }
        }
      }
    } finally { ctx.restore(); }
    return;
  }
  // Phase 5.0.11 (P0.2/P0.3/P0.5/P0.6): the automatic/shape fill uses only the
  // validated Safe Interior. No stroke on the outline (it used to paint over
  // the bubble border) and no whole-polygon inset fallback. If the boundary
  // is not verified, nothing is painted and the original stays untouched.
  const safety = evaluateCleanSafety(r, W, H);
  recordCleanSafety(r, safety);
  if (safety.status !== 'verified' || !safety.safePoly) return;
  const g = boundaryFor(srcCanvas || ctx.canvas, r, safety);
  if (!g.safe) return recordCleanSafety(r, { ...safety, status:'uncertain', reasons:[g.reason] });
  const result = cleanGlyphInterior(ctx,r,g,alpha);
  if (!result.ok) recordCleanSafety(r,{...safety,status:'uncertain',reasons:[result.reason]});
}

function hasContent(r) {
  return Boolean((r.translation || '').trim() || r.image);
}

// A page can be exported when it has translated text, manual cleaning, or a
// real applied cleaning box result (so cleaning can be done before text).
function pageHasOutput(page) {
  if (!page) return false;
  if ((page.regions || []).some((r) => r && hasContent(r))) return true;
  if ((page.cleans || []).length) return true;
  if (page.imgClean) return true;
  return Array.isArray(page.cleaningBoxes) && page.cleaningBoxes.some((b) => b && b.status === CLEAN_STATUS.APPLIED);
}

function fillAlpha(r = null) {
  const v = (r && r.opacity != null) ? r.opacity : state.style.opacity;
  return clamp(Number(v) || 0, 0, 100) / 100;
}

function fontScale() {
  return (Number(state.style.fontSize) || 14) / 14;
}

// "เริ่มคลีนใหม่": clean the bubble's current position fresh from the artwork
// around it and resample the background colour, so the colours match where the
// bubble sits now. Every old spot stays clean.
function recleanRegion(page, r, silent = false) {
  if (!page || !r) return;
  r.ghosts = null;
  // Older regions may not have the outline in box-relative form yet; keep the
  // outline the bubble had, moved/scaled with the box.
  if (!Array.isArray(r.shapeFrac) || r.shapeFrac.length < 3) {
    const p = r._patch;
    if (p && p.box && p.box.w > 0 && p.box.h > 0 && Array.isArray(p.shape) && p.shape.length >= 3) {
      r.shapeFrac = shapeFractions(p.shape, p.box);
    } else if (Array.isArray(r.shape) && r.shape.length >= 3 && !r.moved) {
      r.shapeFrac = shapeFractions(r.shape, r.box);
    } else if (r.moved) {
      // Absolute outline coordinates are stale after a move; drop them so the
      // bubble falls back to its box instead of cleaning the wrong spot.
      r.shape = null;
    }
  }
  r._patch = null;
  r._patchRot = null;
  r.moved = false;
  // Sample the artwork at the new spot for the fill colour / art background.
  // The outline does not change here, so the text size stays the same.
  const sampled = autoBg(page, r.box, bubblePoly(r));
  if (sampled) {
    r.artBg = !sampled.uniform;
    if (!state.style.boxTouched) r.fill = sampled.hex;
  }
  // Sync the linked CleaningBox to the current text geometry (explicit user
  // re-clean). A normal text edit/move never does this.
  ensurePageModel(page);
  const cb = (page.cleaningBoxes || []).find((b) => b && b.legacyRegionId === r.id);
  if (cb) {
    updateCleaningBox(page, cb.id, {
      geometry: r.box,
      polygon: bubblePoly(r),
      shapeFrac: r.shapeFrac,
      place: r.place || 'auto',
      shapeStyle: r.shapeStyle || 'auto',
      fill: r.fill,
      artBg: r.artBg,
      settings: { place: r.place || 'auto', shapeStyle: r.shapeStyle || 'auto', fill: r.fill, artBg: r.artBg },
      resetResult: true,
      status: CLEAN_STATUS.PENDING,
    });
  }
  page._cleaningLayerKey = null;
  drawBase(page);
  applyOverlayFonts(page);
  updateBubbleTools(page);
  if (!silent) {
    commitHistory(page);
    toast('เริ่มคลีนพื้นหลังใหม่แล้ว');
  }
}

function cleanRegion(ctx, r, srcCanvas = null, page = null) {
  r._glyphReview=null;
  const place = r.place || 'auto';
  if (place === 'none') return; // keep the original artwork, text is drawn on top
  // Phase 5.0.14 (F-03): overlap guard. There is no separate bubble-ID
  // metadata, so a region whose boundary overlaps another visible region with
  // content fails safe instead of letting one bubble clean across another.
  if (page && Array.isArray(page.regions) && r && r.box) {
    const rectOf = (reg) => [[reg.box.x, reg.box.y], [reg.box.x + reg.box.w, reg.box.y], [reg.box.x + reg.box.w, reg.box.y + reg.box.h], [reg.box.x, reg.box.y + reg.box.h]];
    let myPoly = null;
    try { myPoly = bubblePoly(r); } catch {}
    if (!myPoly) myPoly = rectOf(r);
    for (const o of page.regions) {
      if (!o || o === r || o.visible === false || !o.box || !hasContent(o)) continue;
      let oPoly = null;
      try { oPoly = bubblePoly(o); } catch {}
      if (!oPoly) oPoly = rectOf(o);
      if (polygonsOverlap(myPoly, oPoly)) {
        recordCleanSafety(r, { status: 'uncertain', reasons: ['overlap-region'], margin: 0 });
        return;
      }
    }
  }
  if (r.moved && place === 'auto' && (r.shapeStyle || 'auto') === 'auto' && r._patch && !state.style.boxTouched) {
    // Validate patch geometry before allowing any reuse.
    drawPatch(ctx, r);
    return;
  }
  if (place === 'box') {
    // Explicit box override remains available for non-bubble art.
    fillErase(ctx, r, true, srcCanvas);
    return;
  }
  if (place === 'shape') {
    // Erase the original text following the bubble outline (never inpaint).
    fillErase(ctx, r, false, srcCanvas);
    return;
  }
  if ((r.shapeStyle || 'auto') !== 'auto') {
    // The user picked a bubble shape: paint the patch in that shape.
    fillErase(ctx, r, false, srcCanvas);
    return;
  }
  if (r.artBg && !r.moved && !state.style.boxTouched && bubblePoly(r)) {
    // Reuse the cleaned background captured for this bubble when nothing
    // changed (same box, rotation, mode and strength) instead of running the
    // inpaint again on every redraw.
    const p = r._patch;
    const sameBox = Boolean(p && p.box && p.box.x === r.box.x && p.box.y === r.box.y && p.box.w === r.box.w && p.box.h === r.box.h);
    if (p && patchSources.get(p.canvas) !== srcCanvas) r._patch = null;
    if (sameBox && r._patch && r._patchModeKey === state.clean.mode + ':' + state.clean.strength && r._patchRot === (Number(r.rot) || 0)) {
      drawPatch(ctx, r);
      return;
    }
    inpaintRegion(ctx, r, srcCanvas);
    return;
  }
  fillErase(ctx, r, false, srcCanvas);
}

function foreignRegionsFor(page) {
  const pageIndex = state.pages.indexOf(page);
  if (pageIndex < 0) return [];
  const cumBefore = (idx) => { let h = 0; for (let i = 0; i < idx; i++) h += state.pages[i].height; return h; };
  const dstTop = cumBefore(pageIndex);
  const out = [];
  for (let k = 0; k < state.pages.length; k++) {
    if (k === pageIndex) continue;
    const srcPage = state.pages[k];
    if (srcPage.width !== page.width || srcPage.height !== page.height) continue;
    const srcTop = cumBefore(k);
    const shift = srcTop - dstTop;
    for (const r of srcPage.regions) {
      if ((r.source === 'ocr' && !r.moved) || !canRenderTextBox(srcPage, r)) continue;
      const cTop = srcTop + r.box.y;
      const cBottom = cTop + r.box.h;
      if (cBottom <= dstTop || cTop >= dstTop + page.height) continue;
      out.push(cloneRegionShifted(r, shift));
    }
  }
  return out;
}

/* =========================================================
   Phase 5.0.18 — separated page model + persistent cleaning layer

   Original image (page.img / page.originalImage)
        -> persistent Cleaning Layer (page.cleaningLayer)
        -> Text Layer (page.regions / page.textBoxes)
        -> Display / Export

   The cleaning layer is built from page.cleaningBoxes + page.cleans once and
   cached. Its cache key contains no text fields, so editing text never
   re-runs cleaning. The original image is never written to.
   ========================================================= */

function ensurePageModel(page) {
  if (!page) return page;
  migratePageModel(page);
  if (!page.originalImage) page.originalImage = page.img;
  if (page.cleaningLayer === undefined) page.cleaningLayer = page.imgClean || null;
  return page;
}

function cleaningInputKey(page) {
  ensurePageModel(page);
  const boxes = (page.cleaningBoxes || [])
    .filter((b) => b && b.kind === 'region')
    .map((b) => [
      b.id, b.box.x, b.box.y, b.box.w, b.box.h, b.settings.place, b.settings.shapeStyle,
      b.settings.fill, b.settings.artBg ? 1 : 0, b.cleaningMode, b.rot || 0, b.glow ? 1 : 0,
      b.cleanConfidence === undefined ? '' : b.cleanConfidence, b.regionKind,
      b.polygon ? JSON.stringify(b.polygon) : '',
      b.shapeFrac ? JSON.stringify(b.shapeFrac) : '',
      b.reverted ? 'reverted' : '',
      b.pendingApply ? 'pendingApply' : '',
      b.result && b.result.kind === 'mask' && b.result.patch ? (b.result.patch.id || 'mask-patch') : '',
      b.status,
    ]);
  const skippedManual = new Set((page.cleaningBoxes || [])
    .filter((b) => b && b.kind === 'manual' && (b.reverted || b.pendingApply) && b.legacyCleanId)
    .map((b) => b.legacyCleanId));
  const cleans = (page.cleans || [])
    .filter((c) => c && !skippedManual.has(c.id))
    .map((c) => [c.id, c.box.x, c.box.y, c.box.w, c.box.h]);
  const maskInputs = (page.cleaningBoxes || []).filter(b=>b?.result?.kind==='mask')
    .map(b=>[b.id,b.result.patch?.id,b.result.patch?.owner,b.result.patch?.pageId,b.result.patch?.geometry,
      geometryKey(b),b.pendingApply,b.reverted]);
  return JSON.stringify({
    v: 3, page:page.id, source:sourceIdentity(page.img), width:page.width, height:page.height,
    mode: state.clean.mode, strength: state.clean.strength, opacity:state.style.opacity,
    boxTouched: Boolean(state.style.boxTouched), boxes, cleans, maskInputs,
    imgClean: page._imgCleanRev || 0,
  });
}

// Cheap content hash of one box rectangle, used to prove a cleaning result
// really changed pixels before a box is marked Applied.
function boxSignature(ctx, box, W, H) {
  try {
    const x0 = clamp(Math.floor(box.x), 0, W - 1);
    const y0 = clamp(Math.floor(box.y), 0, H - 1);
    const x1 = clamp(Math.ceil(box.x + box.w), 1, W);
    const y1 = clamp(Math.ceil(box.y + box.h), 1, H);
    const w = x1 - x0;
    const h = y1 - y0;
    if (w < 1 || h < 1) return 'empty';
    const d = ctx.getImageData(x0, y0, w, h).data;
    let hsh = 2166136261;
    const step = Math.max(1, Math.floor(d.length / 16384));
    for (let i = 0; i < d.length; i += step) hsh = Math.imul(hsh ^ d[i], 16777619);
    return hsh >>> 0;
  } catch {
    return 'err';
  }
}

// Keep CleaningBox settings in sync with legacy region settings that the
// existing UI still edits (place / shapeStyle / fill / artBg). Text content,
// font, colour and geometry are intentionally NOT copied.
function syncCleaningBoxSettings(page) {
  ensurePageModel(page);
  const byId = new Map((page.regions || []).map((r) => [r && r.id, r]));
  for (const b of page.cleaningBoxes || []) {
    if (!b || b.kind !== 'region') continue;
    const r = byId.get(b.legacyRegionId);
    if (!r || !b.settings) continue;
    const next = { place: r.place || 'auto', shapeStyle: r.shapeStyle || 'auto', fill: r.fill || '#ffffff', artBg: Boolean(r.artBg) };
    if (b.settings.place !== next.place || b.settings.shapeStyle !== next.shapeStyle
      || b.settings.fill !== next.fill || Boolean(b.settings.artBg) !== next.artBg) {
      updateCleaningBox(page, b.id, { settings: next });
    }
  }
}

function ensureCleaningLayer(page) {
  if (page?._autoCleanPending) return page.cleaningLayer;
  return composeCleaningLayer(page).next().value;
}

function* composeCleaningLayer(page, auto) {
  ensurePageModel(page);
  if (!page || !(page.width > 0) || !(page.height > 0)) return null;
  syncCleaningBoxSettings(page);
  const key = cleaningInputKey(page);
  if (page._cleaningLayerKey === key && page.cleaningLayer !== undefined) {
    return page.cleaningLayer;
  }
  const boxes = (page.cleaningBoxes || []).filter((b) => b && b.kind === 'region' && b.settings.place !== 'none' && !b.reverted && !b.pendingApply);
  const skippedManual = new Set((page.cleaningBoxes || [])
    .filter((b) => b && b.kind === 'manual' && (b.reverted || b.pendingApply) && b.legacyCleanId)
    .map((b) => b.legacyCleanId));
  const manualCleans = (page.cleans || []).filter((c) => c && c.box && !skippedManual.has(c.id));
  const hasBaseClean = Boolean(page.imgClean);
  const activeMaskPatches = (b) => Boolean(b && !b.reverted && !b.pendingApply
    && b.result?.kind === 'mask' && b.result.patch?.canvas
    && b.result.patch.owner === b.id && b.result.patch.pageId === page.id
    && b.result.patch.geometry === geometryKey(b)
    && Number.isInteger(b.result.patch.x) && Number.isInteger(b.result.patch.y)
    && b.result.patch.x >= 0 && b.result.patch.y >= 0
    && b.result.patch.w === b.result.patch.canvas.width && b.result.patch.h === b.result.patch.canvas.height
    && b.result.patch.x + b.result.patch.w <= page.width && b.result.patch.y + b.result.patch.h <= page.height);
  const hasMaskResults = (page.cleaningBoxes || []).some(activeMaskPatches);
  if (!boxes.length && !manualCleans.length && !hasBaseClean && !hasMaskResults) {
    page.cleaningLayer = null;
    page._cleaningLayerKey = key;
    for (const b of page.cleaningBoxes || []) {
      if (b && b.reverted && b.status !== CLEAN_STATUS.PENDING) {
        setCleaningBoxStatus(page, b.id, CLEAN_STATUS.PENDING, { reasons: ['reverted'] });
      } else if (b && b.pendingApply && b.status !== CLEAN_STATUS.PENDING) {
        setCleaningBoxStatus(page, b.id, CLEAN_STATUS.PENDING, { reasons: ['needs-apply'] });
      }
    }
    return null;
  }
  const layer = document.createElement('canvas');
  layer.width = page.width;
  layer.height = page.height;
  const ctx = layer.getContext('2d', { willReadFrequently: true });
  // Original image is the base and is never written to.
  ctx.drawImage(page.img, 0, 0);
  if (page.imgClean) ctx.drawImage(page.imgClean, 0, 0);
  const orig = boxes.length || manualCleans.length ? getSrcCanvas(page) : null;
  // Manual cleaning boxes (page.cleans + matching manual CleaningBox status).
  for (const c of manualCleans) {
    const before = boxSignature(ctx, c.box, page.width, page.height);
    try { inpaintRect(ctx, c.box, orig); } catch { /* keep the original pixels */ }
    const after = boxSignature(ctx, c.box, page.width, page.height);
    const cb = (page.cleaningBoxes || []).find((b) => b && b.kind === 'manual' && b.legacyCleanId === c.id);
    if (cb && !activeMaskPatches(cb)) {
      setCleaningBoxStatus(page, cb.id, before !== after ? CLEAN_STATUS.APPLIED : CLEAN_STATUS.PENDING, { reasons: [] });
    }
  }
  // Region cleaning boxes. Safety Gate inside cleanRegion is unchanged.
  const specs = boxes.map((b) => cleaningSpecFor(b));
  // Pending drafts also protect their outlines against a neighbouring Apply.
  const protectedSpecs = page.cleaningBoxes.filter(b => b.kind === 'region' && b.pendingApply && !b.reverted)
    .map(cleaningSpecFor);
  const safetyPage = { id: page.id, width: page.width, height: page.height, regions: [...specs, ...protectedSpecs], cleans: [] };
  for (let i = 0; i < boxes.length; i++) {
    const b = boxes[i];
    const spec = specs[i];
    if (!spec) continue;
    const queued = auto && page._autoCleanPending.has(b.legacyRegionId);
    if (queued) {
      yield;
      page._autoCleanPending.delete(b.legacyRegionId);
      if (auto.cancelled()) {
        b.pendingApply = true;
        setCleaningBoxStatus(page, b.id, CLEAN_STATUS.PENDING, { reasons: ['auto-cancelled'] });
        continue;
      }
    }
    if (b.status === CLEAN_STATUS.BLOCKED || b.status === CLEAN_STATUS.ERROR) continue;
    setCleaningBoxStatus(page, b.id, CLEAN_STATUS.PROCESSING, { reasons: [] });
    const before = boxSignature(ctx, spec.box, page.width, page.height);
    try {
      cleanRegion(ctx, spec, orig, safetyPage);
    } catch {
      setCleaningBoxStatus(page, b.id, CLEAN_STATUS.ERROR, { reasons: ['clean-exception'] });
      continue;
    }
    const safety = spec._cleanSafety;
    const reasons = safety && Array.isArray(safety.reasons) ? safety.reasons.slice() : [];
    const patchResult = spec._patch ? { patch: spec._patch, modeKey: spec._patchModeKey || null, rot: spec._patchRot ?? null } : null;
    if (patchResult) b.result = { ...(b.result || {}), ...patchResult };
    if (safety && safety.status && safety.status !== 'verified') {
      setCleaningBoxStatus(page, b.id, reasons.includes('inpaint-error') ? CLEAN_STATUS.ERROR : CLEAN_STATUS.BLOCKED, { reasons });
      continue;
    }
    const after = boxSignature(ctx, spec.box, page.width, page.height);
    if (before !== after) {
      setCleaningBoxStatus(page, b.id, CLEAN_STATUS.APPLIED, {
        reasons: [],
        result: { ...(b.result || {}), glyphReview:spec._glyphReview, mode: state.clean.mode, strength: state.clean.strength, verified: true },
      });
    } else {
      // No pixel change = no real result yet. Never report Applied without one.
      setCleaningBoxStatus(page, b.id, CLEAN_STATUS.PENDING, {
        reasons: queued ? ['no-pixel-change'] : [],
        result: patchResult ? { ...(b.result || {}) } : null,
      });
    }
  }
  // Per-box Mask results (Phase 5.0.20): each CleaningBox owns its own mask
  // patch (transparent outside the painted mask). Patches are composited on
  // top of the shared base, so reverting/deleting one box never touches the
  // pixels of another box. Reverted or pending boxes are skipped.
  // Legacy result.verified records execution only, never quality approval.
  const maskOwners = new Set();
  for (const b of page.cleaningBoxes || []) {
    if (!activeMaskPatches(b)) continue;
    const p = b.result.patch;
    ctx.save();
    if (Array.isArray(b.polygon) && b.polygon.length >= 3) {
      ctx.beginPath();
      b.polygon.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.closePath();
      ctx.clip();
    } else {
      ctx.beginPath();
      ctx.rect(b.box.x, b.box.y, b.box.w, b.box.h);
      ctx.clip();
    }
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(p.canvas, p.x, p.y);
    ctx.restore();
    maskOwners.add(b.id);
    setCleaningBoxStatus(page, b.id, CLEAN_STATUS.APPLIED, { reasons: [], result: { ...(b.result || {}), verified: true } });
  }
  for (const b of page.cleaningBoxes) {
    if (b.status === CLEAN_STATUS.APPLIED) {
      registerResult(page, b, boxSignature(ctx, b.box, page.width, page.height), state.clean.mode, state.clean.strength);
    } else if (b.approval) invalidateReview(b);
  }
  page.cleaningLayer = layer;
  // Recompute the key after the box statuses settled (pending -> applied/etc.)
  page._cleaningLayerKey = cleaningInputKey(page);
  return layer;
}

// The artwork used as the base for drawing: the persistent cleaning layer,
// then the legacy manual mask result, then the untouched original image.
function artSource(page) {
  if (!page) return page;
  ensurePageModel(page);
  if (page.cleaningLayer) return page.cleaningLayer;
  return page.imgClean || page.img;
}

function drawBase(page) {
  if (!page) return;
  const v = pageViews.get(page.id);
  if (!v) return;
  const ctx = v.canvas.getContext('2d');
  const source = state.showOriginal ? page.img : ensureCleaningLayer(page) || page.img;
  const foreign = state.showOriginal || state.editorMode === 'clean' ? [] :
    foreignRegionsFor(page).filter(r=>r.visible && r.image && r._img);
  // The live overlay owns this page's text. Text-only changes need no
  // new copy of the full page bitmap. Foreign image overlays are baked in.
  if (v.baseSource !== source || v.baseHadForeign || foreign.length) {
    ctx.clearRect(0,0,page.width,page.height);
    ctx.drawImage(source,0,0);
    v.baseSource=source;
    v.baseHadForeign=Boolean(foreign.length);
  }
  if (state.showOriginal) return;
  // Some controls update just the base. Remove stale DOM immediately too.
  for (const node of v.overlay.querySelectorAll('.bubble')) {
    const r = page.regions.find(item => item.id === node.dataset.id);
    if (!r || (hasContent(r) && !canRenderTextBox(page, r))) node.remove();
  }
  // Foreign bubbles that overflow into this page (cross-page) are baked here,
  // since this page's own text is handled by the live overlay.
  // Cross-page overlap is NOT checked (their coordinates live on another page).
  for (const r of foreign) {
    const iw = r._img.naturalWidth || 1;
    const ih = r._img.naturalHeight || 1;
    const s = Math.min((r.box.w * 0.9) / iw, (r.box.h * 0.9) / ih);
    const w = iw * s;
    const h = ih * s;
    ctx.save();
    ctx.translate(r.box.x + r.box.w / 2, r.box.y + r.box.h / 2);
    ctx.rotate(degRad(r.rot));
    ctx.transform(1, Math.tan(degRad(r.skewY)), Math.tan(degRad(r.skewX)), 1, 0, 0);
    ctx.drawImage(r._img, -w / 2, -h / 2, w, h);
    ctx.restore();
  }
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const r of foreign) {
    const text = (r.translation || '').trim();
    if (!r.visible || !text || r.image) continue;
    const lay = layoutText(ctx, text, r, state.lang);
    drawRegionText(ctx, r, lay);
  }
}

function degRad(d) {
  return (Number(d) || 0) * Math.PI / 180;
}

// Draw one run of text at (x, cy) with its own colour, gradient, outline and glow.
function drawStyledText(ctx, text, x, cy, fsize, st, fill) {
  if (!text) return;
  const glowC = glowColorFor(st);
  const wantOutline = state.style.outline || Boolean(st.outlineColor);
  // Soft halo first (wide blur in the glow colour), then the main text.
  if (st.glow) {
    ctx.save();
    ctx.fillStyle = glowC;
    ctx.shadowColor = glowC;
    ctx.shadowBlur = fsize * 0.55;
    ctx.fillText(text, x, cy);
    ctx.restore();
  }
  ctx.save();
  ctx.fillStyle = fill;
  if (st.glow) {
    ctx.shadowColor = glowC;
    ctx.shadowBlur = fsize * 0.2;
  }
  if (wantOutline) {
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(1.5, fsize * 0.12);
    ctx.strokeStyle = strokeColorFor(st);
    ctx.strokeText(text, x, cy);
  }
  ctx.fillText(text, x, cy);
  ctx.restore();
}

// Draw the translated text of one region: bubble rotation, tilt angle, offset,
// skew, outline and glow all follow the region settings. Each block (part) and
// each inline run inside it uses its own style.
function drawRegionText(ctx, r, lay) {
  const off = regionTextOffset(r);
  const angle = regionTextAngle(r);
  ctx.save();
  const tcx = r.box.x + r.box.w / 2;
  const tcy = r.box.y + r.box.h / 2;
  // Rotate the whole bubble (clip shape + text) around the box centre.
  ctx.translate(tcx, tcy);
  ctx.rotate(degRad(r.rot));
  ctx.translate(-tcx, -tcy);
  // Hard clip to the bubble outline, so no glyph can spill outside it.
  traceShapePath(ctx, r, 1.02);
  ctx.clip();
  ctx.textAlign = 'left';
  ctx.translate(tcx + off.dx, lay.area.y + lay.area.h / 2 + off.dy);
  if (angle) ctx.rotate(degRad(angle));
  ctx.transform(1, Math.tan(degRad(r.skewY)), Math.tan(degRad(r.skewX)), 1, 0, 0);
  visitTextRuns(r, lay, (item, x, cy, block) => {
    const st = item.style;
    ctx.font = fontString(item.fs, st);
    const fill = textFill(ctx, st, block.x, block.y, block.w, block.h);
    drawStyledText(ctx, item.text, x, cy, item.fs, st, fill);
  });
  ctx.restore();
}

function visitTextRuns(r, lay, visit) {
  const fitW = lay.fitW || lay.area.w;
  const align = r.align === 'left' || r.align === 'right' ? r.align : 'center';
  let y = -lay.totalH / 2;
  for (const part of lay.parts) {
    const multiRun = part.runs && part.runs.length > 1;
    const blockH = Math.max(1, part.blockH);
    const widest = Math.max(1, part.widest);
    const gx = align === 'left' ? -fitW / 2 + widest / 2 : align === 'right' ? fitW / 2 - widest / 2 : 0;
    const gy = y + part.top + blockH / 2;
    let ly = y + part.top;
    for (const line of part.lines) {
      const lfs = line.items.length ? line.fs : part.fontSize;
      const cy = ly + line.h / 2 + lfs * 0.03;
      let x = align === 'left' ? -fitW / 2 : align === 'right' ? fitW / 2 - line.width : -line.width / 2;
      for (const item of line.items) {
        const block = multiRun
          ? { x: x + item.width / 2, y: cy, w: Math.max(1, item.width), h: line.h }
          : { x: gx, y: gy, w: widest, h: blockH };
        visit(item, x, cy, block);
        x += item.width;
      }
      ly += line.h;
    }
    y += part.top + blockH;
  }

}

function measureLayoutInk(ctx, r, lay) {
  const [cx, cy] = boxCenter(r.box);
  const off = regionTextOffset(r);
  const baseX = cx + off.dx, baseY = lay.area.y + lay.area.h / 2 + off.dy;
  const shape = regionShape(r);
  const skewX = Math.tan(degRad(r.skewX)), skewY = Math.tan(degRad(r.skewY));
  const angle = regionTextAngle(r);
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  let outsideX = false, outsideY = false;
  ctx.save();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  visitTextRuns(r, lay, (item, x, y) => {
    if (!item.text.trim()) return;
    ctx.font = fontString(item.fs, item.style);
    const m = ctx.measureText(item.text);
    const outline = state.style.outline || item.style.outlineColor ? Math.max(1.5, item.fs * 0.12) / 2 : 0;
    const pad = outline + (item.style.glow ? item.fs * 0.55 : 0);
    const x0 = x - (m.actualBoundingBoxLeft ?? 0) - pad;
    const x1 = x + (m.actualBoundingBoxRight ?? m.width) + pad;
    const y0 = y - (m.actualBoundingBoxAscent ?? item.fs / 2) - pad;
    const y1 = y + (m.actualBoundingBoxDescent ?? item.fs / 2) + pad;
    for (const [u,v] of [[x0,y0],[x1,y0],[x1,y1],[x0,y1]]) {
      const [dx,dy] = rotPoint(u + skewX*v, v + skewY*u, 0, 0, angle);
      const px = baseX + dx, py = baseY + dy;
      outsideX ||= px < r.box.x || px > r.box.x+r.box.w;
      outsideY ||= py < r.box.y || py > r.box.y+r.box.h;
      if (!pointInPoly(px,py,shape)) outsideX = true;
      const [fx,fy] = rotPoint(px,py,cx,cy,Number(r.rot)||0);
      left = Math.min(left,fx); right = Math.max(right,fx);
      top = Math.min(top,fy); bottom = Math.max(bottom,fy);
    }
  });
  ctx.restore();
  return { bounds: Number.isFinite(left) ? {x:left,y:top,w:right-left,h:bottom-top} : null, outsideX, outsideY };
}

// One part of the bubble text rendered as styled HTML (editor overlay).
function stylePartNode(node, st, scale, fsize, lh = LINE_H) {
  const align = st.align === 'left' || st.align === 'right' ? st.align : 'center';
  node.style.fontSize = (fsize * scale) + 'px';
  node.style.fontFamily = fontStackFor(st);
  node.style.fontWeight = st.bold === false ? '500' : '700';
  node.style.fontStyle = st.italic ? 'italic' : 'normal';
  node.style.textAlign = align;
  node.style.lineHeight = String(lh);
  const c = strokeColorFor(st);
  const wantOutline = state.style.outline || Boolean(st.outlineColor);
  const gc = glowColorFor(st);
  const g = Math.max(1.2, fsize * scale * 0.16);
  const c2 = color2For(st);
  if (c2) {
    node.style.color = 'transparent';
    node.style.webkitTextFillColor = 'transparent';
    node.style.backgroundImage = `linear-gradient(${gradientAngleOf(st) + 90}deg, ${st.color} 0%, ${c2} 100%)`;
    node.style.webkitBackgroundClip = 'text';
    node.style.backgroundClip = 'text';
    node.style.textShadow = 'none';
    const filters = [];
    if (wantOutline) filters.push(`drop-shadow(0 0 ${Math.max(0.5, fsize * scale * 0.05).toFixed(2)}px ${c})`);
    if (st.glow) filters.push(`drop-shadow(0 0 ${g.toFixed(2)}px ${gc})`, `drop-shadow(0 0 ${(g * 1.8).toFixed(2)}px ${gc})`);
    node.style.filter = filters.join(' ');
  } else {
    node.style.color = st.color;
    node.style.webkitTextFillColor = '';
    node.style.backgroundImage = '';
    node.style.webkitBackgroundClip = '';
    node.style.backgroundClip = '';
    node.style.filter = '';
    const shadows = [];
    if (wantOutline) {
      const d = Math.max(0.6, fsize * scale * 0.07);
      [[-d, 0], [d, 0], [0, -d], [0, d], [-d, -d], [d, d], [-d, d], [d, -d]]
        .forEach(([x, y]) => shadows.push(`${x.toFixed(2)}px ${y.toFixed(2)}px 0 ${c}`));
    }
    if (st.glow) {
      shadows.push(`0 0 ${g.toFixed(2)}px ${gc}`, `0 0 ${(g * 1.8).toFixed(2)}px ${gc}`, `0 0 ${(g * 3.2).toFixed(2)}px ${hexToRgba(gc, 0.5)}`);
    }
    node.style.textShadow = shadows.length ? shadows.join(', ') : 'none';
  }
}

// Inline styles for a part: the user can select a few letters inside a bubble
// and change only their colour, size, font, weight or slant. A run with no
// override key inherits the part style.
const RUN_KEYS = ['color', 'color2', 'gradientAngle', 'size', 'bold', 'italic', 'font', 'glow', 'outlineColor', 'glowColor'];

function runStyleKey(run) {
  return RUN_KEYS.map((k) => (run[k] === undefined ? '\u0000' : String(run[k]))).join('\u0001');
}

function mergeRuns(list) {
  const out = [];
  for (const r of list || []) {
    if (!r || typeof r.text !== 'string' || !r.text) continue;
    const clean = { text: r.text };
    for (const k of RUN_KEYS) if (r[k] !== undefined) clean[k] = r[k];
    const last = out[out.length - 1];
    if (last && runStyleKey(last) === runStyleKey(clean)) last.text += clean.text;
    else out.push(clean);
  }
  return out;
}

function splitRunsAt(runs, offset) {
  const before = [];
  const after = [];
  let pos = 0;
  for (const run of runs) {
    const t = String(run.text || '');
    const start = pos;
    const end = pos + t.length;
    pos = end;
    if (end <= offset) before.push({ ...run });
    else if (start >= offset) after.push({ ...run });
    else {
      const cut = offset - start;
      const a = t.slice(0, cut);
      const b = t.slice(cut);
      if (a) before.push({ ...run, text: a });
      if (b) after.push({ ...run, text: b });
    }
  }
  return [before, after];
}

function getEditRuns(p) {
  const text = String(p.text || '');
  const raw = Array.isArray(p.runs) ? p.runs : null;
  if (raw && raw.length && raw.map((x) => String(x.text || '')).join('') === text) return raw.map((x) => ({ ...x }));
  return [{ text }];
}

// Store runs back on a part: trim the outer edges, merge equal neighbours and
// collapse a single run into the part style itself.
function setPartRuns(p, runs) {
  let clean = mergeRuns(runs);
  if (clean.length) {
    clean[0] = { ...clean[0], text: clean[0].text.replace(/^\s+/, '') };
    const last = clean[clean.length - 1];
    clean[clean.length - 1] = { ...last, text: last.text.replace(/\s+$/, '') };
  }
  clean = clean.filter((r) => r.text);
  if (!clean.length) {
    p.text = '';
    p.runs = null;
    return;
  }
  if (clean.length === 1) {
    const only = clean[0];
    p.text = only.text;
    for (const k of RUN_KEYS) if (only[k] !== undefined) p[k] = only[k];
    p.runs = null;
    return;
  }
  p.text = clean.map((r) => r.text).join('');
  p.runs = clean;
}

function applyRunPatch(run, patch, reset) {
  const out = { text: run.text };
  if (reset) return out;
  for (const k of RUN_KEYS) if (run[k] !== undefined) out[k] = run[k];
  for (const [k, v] of Object.entries(patch || {})) {
    if (!RUN_KEYS.includes(k)) continue;
    if (v === undefined) delete out[k];
    else out[k] = v;
  }
  return out;
}

// Read the styled block back from the editor DOM into runs.
function readSegRuns(seg, part) {
  const out = [];
  const baseRuns = getEditRuns(part);
  const push = (text, src) => {
    if (!text) return;
    const run = { text };
    if (src) for (const k of RUN_KEYS) if (src[k] !== undefined) run[k] = src[k];
    out.push(run);
  };
  const walk = (node) => {
    for (const ch of node.childNodes) {
      if (ch.nodeType === 3) {
        push(ch.nodeValue.replace(/\u00a0/g, ' '), null);
      } else if (ch.nodeType === 1) {
        if (ch.tagName === 'BR') { push('\n', null); continue; }
        if (ch.classList.contains('brun') && ch.dataset.ri !== undefined) {
          push((ch.innerText || '').replace(/\u00a0/g, ' '), baseRuns[+ch.dataset.ri] || null);
          continue;
        }
        if (ch.tagName === 'DIV' || ch.tagName === 'P') {
          if (out.length) push('\n', null);
          walk(ch);
          continue;
        }
        walk(ch);
      }
    }
  };
  walk(seg);
  return mergeRuns(out);
}

function partSnapshot(r) {
  return {
    text: String(r.translation || '').trim(),
    color: r.color,
    color2: r.color2 ?? null,
    gradientAngle: gradientAngleOf(r),
    size: 1,
    bold: r.bold !== false,
    italic: Boolean(r.italic),
    font: r.font || 'sans',
    glow: Boolean(r.glow),
    outlineColor: r.outlineColor || null,
    glowColor: r.glowColor || null,
    runs: null,
  };
}

/* ---------- text selection inside a bubble ---------- */

let lastSel = null;

function domTextLen(node) {
  if (!node) return 0;
  if (node.nodeType === 3) return node.nodeValue.replace(/\u00a0/g, ' ').length;
  if (node.nodeType === 11) {
    let n = 0;
    for (const ch of node.childNodes) n += domTextLen(ch);
    return n;
  }
  if (node.nodeType !== 1) return 0;
  if (node.tagName === 'BR') return 1;
  let n = 0;
  for (const ch of node.childNodes) n += domTextLen(ch);
  return n;
}

function offsetInSeg(seg, container, offset) {
  if (container === seg) {
    let n = 0;
    const kids = seg.childNodes;
    for (let i = 0; i < offset && i < kids.length; i++) n += domTextLen(kids[i]);
    return n;
  }
  const rng = document.createRange();
  rng.selectNodeContents(seg);
  try { rng.setEnd(container, offset); } catch { return 0; }
  return domTextLen(rng.cloneContents());
}

// Character ranges of the current selection, one per styled block (part).
function selectionRangesFor(r, t) {
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount) return null;
  const range = sel.getRangeAt(0);
  if (range.collapsed) return null;
  if (!t.contains(range.startContainer) || !t.contains(range.endContainer)) return null;
  let segs = [...t.querySelectorAll('.bseg')];
  let implicit = false;
  if (!segs.length) { segs = [t]; implicit = true; }
  if (!implicit && Array.isArray(r.parts) && r.parts.length && segs.length !== r.parts.length) return null;
  const out = [];
  segs.forEach((seg, i) => {
    if (range.intersectsNode && !range.intersectsNode(seg)) return;
    const full = domTextLen(seg);
    const s = seg.contains(range.startContainer) ? offsetInSeg(seg, range.startContainer, range.startOffset) : 0;
    const e = seg.contains(range.endContainer) ? offsetInSeg(seg, range.endContainer, range.endOffset) : full;
    if (e > s) out.push({ i, s, e });
  });
  return out.length ? out : null;
}

document.addEventListener('selectionchange', () => {
  const r = selectedRegion(currentPage());
  if (!r) return;
  const el = els.overlay && els.overlay.querySelector(`.bubble[data-id="${r.id}"]`);
  const t = el && el.querySelector('.bubble-edit');
  if (!t) return;
  const ranges = selectionRangesFor(r, t);
  if (ranges) lastSel = { regionId: r.id, ranges };
});

function currentBubbleSelection(r) {
  if (!r) return null;
  const el = els.overlay && els.overlay.querySelector(`.bubble[data-id="${r.id}"]`);
  const t = el && el.querySelector('.bubble-edit');
  if (!t) return null;
  const live = selectionRangesFor(r, t);
  if (live) return { regionId: r.id, ranges: live };
  if (lastSel && lastSel.regionId === r.id) return lastSel;
  return null;
}

// Apply a style patch (colour, size, font, bold, italic) only to the selected
// letters, or clear those overrides with reset = true.
function applySelectionPatch(r, patch, reset = false) {
  const page = currentPage();
  if (!page || !r) return false;
  const sel = currentBubbleSelection(r);
  if (!sel) {
    toast('คลุมดำตัวอักษรในกล่องก่อน แล้วค่อยแก้สี/ขนาด/ฟอนต์เฉพาะส่วนนั้น');
    return false;
  }
  if (!Array.isArray(r.parts) || !r.parts.length) r.parts = [partSnapshot(r)];
  let changed = false;
  for (const rg of sel.ranges) {
    const p = r.parts[rg.i];
    if (!p) continue;
    const text = String(p.text || '');
    if (!text) continue;
    const s = clamp(rg.s, 0, text.length);
    const e = clamp(rg.e, 0, text.length);
    if (e <= s) continue;
    const runs = getEditRuns(p);
    const [left, rest] = splitRunsAt(runs, s);
    const [mid, right] = splitRunsAt(rest, e - s);
    if (!mid.length) continue;
    const styled = mid.map((run) => applyRunPatch(run, patch, reset));
    setPartRuns(p, mergeRuns([...left, ...styled, ...right]));
    changed = true;
  }
  if (!changed) {
    toast('ไม่พบตัวอักษรที่คลุมดำ');
    return false;
  }
  r.translation = r.parts.map((p) => p.text).filter(Boolean).join('\n');
  lastSel = null;
  const el = els.overlay && els.overlay.querySelector(`.bubble[data-id="${r.id}"]`);
  const t = el && el.querySelector('.bubble-edit');
  if (t) {
    delete t.dataset.parts;
    applyFontSize(page, r, el);
  }
  drawBase(page);
  const inp = els.bubbleList.querySelector(`.bl-item[data-id="${r.id}"] .bl-text-input`);
  if (inp && inp.value !== r.translation) inp.value = r.translation;
  syncEditorMeta(page);
  return true;
}

// Effective style at the start of the current selection (for bold/italic toggles).
function selectionStyleAt(r, sel) {
  const rg = sel && sel.ranges && sel.ranges[0];
  if (!rg) return null;
  const parts = Array.isArray(r.parts) && r.parts.length ? r.parts : [partSnapshot(r)];
  const p = parts[rg.i];
  if (!p) return null;
  const baseSt = partStyleFor(r, p);
  const partSize = clamp(Number(p.size) || 1, 0.4, 2);
  const runs = getEditRuns(p);
  let pos = 0;
  for (const run of runs) {
    const end = pos + run.text.length;
    if (rg.s < end || rg.s === pos) {
      const { st, size } = runStyleFor(r, baseSt, partSize, run);
      return { st, size };
    }
    pos = end;
  }
  return { st: partStyleFor(r, null), size: partSize };
}

function runKeyOf(run) {
  return RUN_KEYS.map((k) => (run[k] === undefined ? '' : run[k])).join(',') + ':' + run.text;
}

function partsKey(parts) {
  return (parts || []).map((p) => [
    p.text, p.color, p.color2, p.gradientAngle, p.size, p.bold, p.italic, p.font, p.glow, p.outlineColor, p.glowColor,
    Array.isArray(p.runs) ? p.runs.map(runKeyOf).join('\u0002') : '',
  ].join('\u0001')).join('\u2029');
}

function textTransform(r) {
  // Bubble rotation lives on .bubble; the text itself gets its own tilt angle,
  // then the skew. CSS applies the right-most transform first, like the canvas.
  const angle = regionTextAngle(r);
  const skew = `skew(${Number(r.skewX) || 0}deg, ${Number(r.skewY) || 0}deg)`;
  return angle ? `rotate(${angle}deg) ${skew}` : skew;
}

function cloneRegionShifted(r, dy) {
  const nr = { ...r };
  nr.box = { ...r.box, y: r.box.y + dy };
  if (Array.isArray(r.shape)) nr.shape = r.shape.map(([x, y]) => [x, y + dy]);
  if (Array.isArray(r.ghosts)) nr.ghosts = r.ghosts.map((g) => shiftGhost(g, dy));
  nr.moved = true;
  return nr;
}

// Draw the full result of one page (cleaned art + pictures + translated text).
// When a bubble extends past its page (cross-page), the overflowing part is
// also drawn here, shifted into this page's coordinate space, so the text
// stays continuous across the seam. `forExport` forces every region to be
// baked (used by PNG/ZIP/long-strip export); in the editor, the currently
// edited page's bubbles are left to the live overlay instead (avoid double).
function paintPage(ctx, page, forExport = false, opts = {}) {
  const withText = opts.text !== false && (forExport || state.editorMode !== 'clean');
  // Original -> persistent Cleaning Layer -> Text. The cleaning layer already
  // includes this page's cleaning boxes and manual cleans, so it is not
  // recomputed here.
  const layer = ensureCleaningLayer(page);
  ctx.drawImage(layer || page.img, 0, 0);
  if (!withText) {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    return;
  }

  const pageIndex = state.pages.indexOf(page);
  const cumBefore = (idx) => { let h = 0; for (let i = 0; i < idx; i++) h += state.pages[i].height; return h; };
  const dstTop = cumBefore(pageIndex);

  // Own page text is drawn on export and on non-active sheets (the active page
  // shows its text in the live overlay).
  const includeOwn = forExport || page.id !== state.currentId;
  const ownRegions = includeOwn ? page.regions.filter((r) => canRenderTextBox(page, r)) : [];

  // Foreign pages' bubbles that overflow into this page (same dimensions only).
  const foreignRegions = [];
  for (let k = 0; k < state.pages.length; k++) {
    if (k === pageIndex) continue;
    const srcPage = state.pages[k];
    if (srcPage.width !== page.width || srcPage.height !== page.height) continue;
    const srcTop = cumBefore(k);
    const shift = srcTop - dstTop;
    for (const r of srcPage.regions) {
      if ((r.source === 'ocr' && !r.moved) || !canRenderTextBox(srcPage, r)) continue;
      const cTop = srcTop + r.box.y;
      const cBottom = cTop + r.box.h;
      if (cBottom <= dstTop || cTop >= dstTop + page.height) continue;
      foreignRegions.push(cloneRegionShifted(r, shift));
    }
  }
  // Overflow is text only. A translated region cannot authorize erasing a neighbouring page.
  const renderRegions = [...foreignRegions, ...ownRegions];

  for (const r of renderRegions) {
    if (!r.visible || !r.image || !r._img) continue;
    const iw = r._img.naturalWidth || 1;
    const ih = r._img.naturalHeight || 1;
    const s = Math.min((r.box.w * 0.9) / iw, (r.box.h * 0.9) / ih);
    const w = iw * s;
    const h = ih * s;
    ctx.save();
    ctx.translate(r.box.x + r.box.w / 2, r.box.y + r.box.h / 2);
    ctx.rotate(degRad(r.rot));
    ctx.transform(1, Math.tan(degRad(r.skewY)), Math.tan(degRad(r.skewX)), 1, 0, 0);
    ctx.drawImage(r._img, -w / 2, -h / 2, w, h);
    ctx.restore();
  }

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const r of renderRegions) {
    const text = (r.translation || '').trim();
    if (!r.visible || !text || r.image) continue;
    const lay = layoutText(ctx, text, r, state.lang);
    drawRegionText(ctx, r, lay);
  }
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
}

function renderPageCanvas(page, opts = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = page.width;
  canvas.height = page.height;
  paintPage(canvas.getContext('2d'), page, true, opts);
  const output = autoTrimBottom(canvas);
  if (output !== canvas) {
    canvas.width=0;
    canvas.height=0;
  }
  return output;
}

function exportPage(page) {
  // Phase 5.0.19: single-page PNG export also honors the "ใส่ข้อความแปล"
  // toggle (off = cleaned artwork only), like ZIP and long-strip export.
  return renderPageCanvas(page, { text: state.exportText !== false }).toDataURL('image/png');
}

// One tall webtoon image: every translated page stacked top to bottom.
// Pages are rendered one at a time with a progress bar and a cancel button so
// the browser is not overloaded by a long chapter.
async function exportLongStrip() {
  await ensureFontsReady();
  if (state.job) return;
  const pages = exportablePages();
  if (!pages.length) {
    toast('ยังไม่มีข้อความที่แปลแล้ว', true);
    return;
  }
  if (!warnExport(pages)) return;
  jobStart(`กำลังสร้างภาพยาว (${pages.length} หน้า)`);
  try {
    const canvases = [];
    let width = 0;
    let totalH = 0;
    for (let i = 0; i < pages.length; i++) {
      if (jobCancelled()) {
        toast('ยกเลิกการสร้างภาพยาวแล้ว');
        return;
      }
      jobSet(`กำลังรวมภาพยาว หน้า ${i + 1}/${pages.length}`, (i / pages.length) * 60);
      await tick(0);
      const c = renderPageCanvas(pages[i], { text: state.exportText });
      canvases.push(c);
      width = Math.max(width, c.width);
      totalH += Math.max(1, Math.round(c.height * width / c.width));
    }
    // Compute again with the final width so every page has the same scale.
    totalH = canvases.reduce((s, c) => s + Math.max(1, Math.round(c.height * width / c.width)), 0);
    const MAX_H = 30000;
    const scale = totalH > MAX_H ? MAX_H / totalH : 1;
    const outW = Math.max(1, Math.round(width * scale));
    const outH = Math.max(1, Math.round(totalH * scale));
    if (outW * outH > 200000000) {
      toast('ภาพยาวเกินไปสำหรับเบราว์เซอร์ ลองลดจำนวนหน้า หรือส่งออกเป็นรายภาพ', true);
      return;
    }
    const out = document.createElement('canvas');
    out.width = outW;
    out.height = outH;
    const ctx = out.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, outW, outH);
    let y = 0;
    for (let i = 0; i < canvases.length; i++) {
      if (jobCancelled()) {
        toast('ยกเลิกการสร้างภาพยาวแล้ว');
        return;
      }
      const c = canvases[i];
      const h = Math.max(1, Math.round(c.height * outW / c.width));
      ctx.drawImage(c, 0, y, outW, h);
      c.width = 0;
      c.height = 0; // release each page bitmap after it is stitched
      canvases[i] = null;
      y += h;
      jobSet(`กำลังรวมภาพยาว หน้า ${i + 1}/${canvases.length}`, 60 + ((i + 1) / canvases.length) * 35);
      await tick(0);
    }
    jobSet('กำลังบันทึกไฟล์ภาพยาว...', 98);
    await tick(0);
    const project = currentProject();
    const base = safeName(project?.name || 'manga');
    triggerDownload(out.toDataURL('image/png'), `${base}-${state.lang}-long.png`);
    out.width = 0;
    out.height = 0;
    toast((scale < 1
      ? `รวม ${pages.length} หน้าเป็นภาพยาวแล้ว (ย่อขนาดลงเพื่อให้พอดี)`
      : `รวม ${pages.length} หน้าเป็นภาพยาวแล้ว`));
  } catch (err) {
    toast('สร้างภาพยาวไม่สำเร็จ: ' + (err?.message || err), true);
  } finally {
    jobEnd();
  }
}

function autoTrimBottom(canvas) {
  if (!state.style.autoTrim) return canvas;
  try {
    const w = canvas.width;
    const h = canvas.height;
    const data = canvas.getContext('2d').getImageData(0, 0, w, h).data;
    const isBlankRow = (y) => {
      const row = y * w * 4;
      for (let x = 0; x < w; x++) {
        const i = row + x * 4;
        if (data[i + 3] > 16 && (data[i] < 245 || data[i + 1] < 245 || data[i + 2] < 245)) return false;
      }
      return true;
    };
    let last = h - 1;
    while (last > 0 && isBlankRow(last)) last--;
    const pad = 16;
    const newH = Math.min(h, last + 1 + pad);
    if (h - newH < 24) return canvas;
    const out = document.createElement('canvas');
    out.width = w;
    out.height = Math.max(1, newH);
    out.getContext('2d').drawImage(canvas, 0, 0);
    return out;
  } catch {
    return canvas;
  }
}

/* =========================================================
   Overlay bubbles (editor)
   ========================================================= */

const supportsPlainText = (() => {
  try {
    const d = document.createElement('div');
    d.contentEditable = 'plaintext-only';
    return d.contentEditable === 'plaintext-only';
  } catch {
    return false;
  }
})();

function positionBubble(page, r, el) {
  el.style.left = (r.box.x / page.width * 100) + '%';
  el.style.top = (r.box.y / page.height * 100) + '%';
  el.style.width = (r.box.w / page.width * 100) + '%';
  el.style.height = (r.box.h / page.height * 100) + '%';
  el.style.transform = Number(r.rot) ? `rotate(${Number(r.rot)}deg)` : '';
  el.style.transformOrigin = 'center';
}

function textOverflowMessage(r, lay) {
  if (!lay || !lay.overflow || !lay.overflow.any) return '';
  const parts = [];
  if (lay.overflow.x) parts.push('ข้อความล้นแนวนอน');
  if (lay.overflow.y) parts.push('ข้อความล้นแนวตั้ง');
  if (lay.autoFit && lay.overflow.autoFitClamped) parts.push('ย่อได้ไม่พอดีในขนาดต่ำสุดที่อ่านได้');
  if (!lay.autoFit && lay.overflow.fontCapped) parts.push('ขนาดตัวอักษรที่ตั้งไว้ใหญ่กว่ากล่อง');
  return 'คำเตือน: ' + parts.join(' · ') + ' — ปรับขนาดกล่อง ข้อความ หรือ Font Size (ระบบไม่ลดขนาดให้อัตโนมัติ)';
}

// Text Overflow Warning UI. Lives only in the editor overlay (never exported).
function updateOverflowUi(el, region, lay) {
  if (!el) return;
  const on = Boolean(lay && lay.overflow && lay.overflow.any);
  el.classList.toggle('text-overflow', on);
  let badge = el.querySelector('.overflow-badge');
  if (on) {
    if (!badge) {
      badge = document.createElement('span');
      badge.className = 'overflow-badge';
      el.append(badge);
    }
    badge.textContent = 'ข้อความล้นกล่อง';
    badge.hidden = false;
    badge.title = textOverflowMessage(region, lay);
  } else if (badge) {
    badge.hidden = true;
  }
  el.dataset.overflow = on ? '1' : '0';
  if (lay) {
    el.dataset.effectiveFontSize = String(lay.effectiveFontSize);
    el.dataset.autoFit = lay.autoFit ? '1' : '0';
  }
  if (els.textOverflowWarn) {
    const sel = selectedRegion(currentPage());
    if (sel && region && sel.id === region.id) {
      const msg = textOverflowMessage(region, lay);
      els.textOverflowWarn.hidden = !msg;
      els.textOverflowWarn.textContent = msg;
    }
  }
}

function applyFontSize(page, region, el) {
  const overlayW = els.overlay.clientWidth;
  if (!overlayW) return;
  const scale = overlayW / page.width;
  const text = region.translation.trim() || 'A';
  const lay = layoutText(mctx, text, region, state.lang);
  const area = lay.area;
  const t = el.querySelector('.bubble-edit');
  if (!t) return;
  const fsize = lay.fontSize;
  const angle = regionTextAngle(region);
  const off = regionTextOffset(region);
  const wrap = el.querySelector('.bubble-text');
  if (wrap) {
    // Tilted text gets the whole bubble as its box, so its corners are not cut.
    const wb = angle ? { x: region.box.x, y: region.box.y, w: region.box.w, h: region.box.h } : area;
    // Keep the editable text inside the fitted area, clipped to the bubble outline.
    wrap.style.inset = 'auto';
    wrap.style.left = ((wb.x + off.dx - region.box.x) / region.box.w * 100) + '%';
    wrap.style.top = ((wb.y + off.dy - region.box.y) / region.box.h * 100) + '%';
    wrap.style.width = (wb.w / region.box.w * 100) + '%';
    wrap.style.height = (wb.h / region.box.h * 100) + '%';
    const poly = regionShape(region);
    const [ccx, ccy] = polyCenter(poly);
    const pts = poly.map(([x, y]) => {
      const gx = ccx + (x - ccx) * 1.02;
      const gy = ccy + (y - ccy) * 1.02;
      return `${(((gx - wb.x) / wb.w) * 100).toFixed(2)}% ${(((gy - wb.y) / wb.h) * 100).toFixed(2)}%`;
    });
    wrap.style.clipPath = `polygon(${pts.join(', ')})`;
    // Same wrap width as the canvas fitting, so the preview lines match the export.
    t.style.width = angle ? (area.w * scale) + 'px' : ((lay.fitW || area.w) * scale) + 'px';
  }
  t.style.fontSize = (fsize * scale) + 'px';
  t.style.transform = textTransform(region);
  t.style.transformOrigin = 'center';
  t.style.overflow = 'visible';
  t.style.lineHeight = String(lay.lh || LINE_H);
  // Text Wrapping: 'nowrap' keeps manual line breaks only; 'grapheme' can break
  // between grapheme clusters; 'word' uses normal CSS wrapping (same tokens as
  // the canvas layout).
  t.style.whiteSpace = lay.wrap === 'nowrap' ? 'pre' : 'pre-wrap';
  t.style.textWrap = region.layoutSource && lay.wrap === 'word' ? 'balance' : '';
  t.style.overflowWrap = lay.wrap === 'grapheme' ? 'anywhere' : 'normal';
  t.style.wordBreak = lay.wrap === 'grapheme' ? 'break-all' : 'normal';
  // Same top room as the canvas draw, so Thai top vowels/tones are not clipped.
  t.style.boxSizing = 'border-box';
  t.style.paddingTop = ((lay.topPad || fsize * TOP_MARK) * scale) + 'px';
  const align = region.align === 'left' || region.align === 'right' ? region.align : 'center';
  const st = lay.parts[0] ? lay.parts[0].style : partStyleFor(region, null);
  t.style.fontFamily = fontStackFor(st);
  t.style.fontWeight = st.bold === false ? '500' : '700';
  t.style.fontStyle = st.italic ? 'italic' : 'normal';
  t.style.textAlign = align;
  const c = strokeColorFor(st);
  const gc = glowColorFor(st);
  const g = Math.max(1.2, fsize * scale * 0.16);
  const multi = lay.parts.length > 1 || lay.parts.some((p) => p.runs && p.runs.length > 1);
  if (multi) {
    // Mixed styles in one bubble: each part is its own block, and letters with
    // their own inline style are spans inside that block.
    const key = partsKey(region.parts);
    let segs = [...t.querySelectorAll('.bseg')];
    const runsOf = (p) => (p.runs && p.runs.length ? p.runs : [{ text: p.text, fontSize: p.fontSize, style: p.style }]);
    if (t.dataset.parts !== key || segs.length !== lay.parts.length) {
      t.textContent = '';
      t.dataset.parts = key;
      lay.parts.forEach((p) => {
        const seg = document.createElement('div');
        seg.className = 'bseg';
        seg.style.textAlign = align;
        seg.style.lineHeight = String(lay.lh || LINE_H);
        const runs = runsOf(p);
        if (runs.length > 1) {
          runs.forEach((run, ri) => {
            if (!run.text) return;
            const span = document.createElement('span');
            span.className = 'brun';
            span.dataset.ri = String(ri);
            span.textContent = run.text;
            stylePartNode(span, run.style, scale, run.fontSize, lay.lh || LINE_H);
            seg.append(span);
          });
        } else {
          seg.textContent = p.text;
          stylePartNode(seg, runs[0].style, scale, runs[0].fontSize, lay.lh || LINE_H);
        }
        t.append(seg);
      });
      segs = [...t.querySelectorAll('.bseg')];
    }
    lay.parts.forEach((p, i) => {
      const seg = segs[i];
      if (!seg) return;
      const runs = runsOf(p);
      if (runs.length > 1) {
        const spans = [...seg.querySelectorAll('.brun')];
        if (spans.length !== runs.length) return;
        runs.forEach((run, ri) => stylePartNode(spans[ri], run.style, scale, run.fontSize, lay.lh || LINE_H));
      } else {
        stylePartNode(seg, runs[0].style, scale, runs[0].fontSize, lay.lh || LINE_H);
      }
    });
    // Only the parts and runs carry colour, gradient, outline and glow.
    t.style.color = '';
    t.style.webkitTextFillColor = '';
    t.style.backgroundImage = '';
    t.style.webkitBackgroundClip = '';
    t.style.backgroundClip = '';
    t.style.textShadow = 'none';
    t.style.filter = '';
    updateOverflowUi(el, region, lay);
    return;
  }
  // Back to one plain block: drop any styled blocks left in the DOM.
  if (t.querySelector('.bseg')) {
    t.textContent = region.translation;
    delete t.dataset.parts;
    t.contentEditable = supportsPlainText ? 'plaintext-only' : 'true';
  }
  // Gradient lettering in the editor: background clipped to the glyphs, and the
  // outline/glow come from drop-shadow filters so they sit behind the gradient.
  const c2 = region.translation.trim() ? color2For(st) : null;
  if (c2) {
    t.style.color = 'transparent';
    t.style.webkitTextFillColor = 'transparent';
    t.style.backgroundImage = `linear-gradient(${gradientAngleOf(st) + 90}deg, ${st.color} 0%, ${c2} 100%)`;
    t.style.webkitBackgroundClip = 'text';
    t.style.backgroundClip = 'text';
    t.style.textShadow = 'none';
    const filters = [];
    if (state.style.outline || st.outlineColor) filters.push(`drop-shadow(0 0 ${Math.max(0.5, fsize * scale * 0.05).toFixed(2)}px ${c})`);
    if (st.glow) filters.push(`drop-shadow(0 0 ${g.toFixed(2)}px ${gc})`, `drop-shadow(0 0 ${(g * 1.8).toFixed(2)}px ${gc})`);
    t.style.filter = filters.join(' ');
  } else {
    t.style.color = st.color;
    t.style.webkitTextFillColor = '';
    t.style.backgroundImage = '';
    t.style.webkitBackgroundClip = '';
    t.style.backgroundClip = '';
    t.style.filter = '';
    const shadows = [];
    if (state.style.outline || st.outlineColor) {
      const d = Math.max(0.6, fsize * scale * 0.07);
      [[-d, 0], [d, 0], [0, -d], [0, d], [-d, -d], [d, d], [-d, d], [d, -d]]
        .forEach(([x, y]) => shadows.push(`${x.toFixed(2)}px ${y.toFixed(2)}px 0 ${c}`));
    }
    if (st.glow) {
      shadows.push(`0 0 ${g.toFixed(2)}px ${gc}`, `0 0 ${(g * 1.8).toFixed(2)}px ${gc}`, `0 0 ${(g * 3.2).toFixed(2)}px ${hexToRgba(gc, 0.5)}`);
    }
    t.style.textShadow = shadows.length ? shadows.join(', ') : 'none';
  }
  updateOverflowUi(el, region, lay);
}

function applyOverlayFonts(page) {
  if (!page) return;
  const map = new Map(page.regions.map((r) => [r.id, r]));
  els.overlay.querySelectorAll('.bubble').forEach((el) => {
    const r = map.get(el.dataset.id);
    if (r) applyFontSize(page, r, el);
  });
}

// Render only the most recent pointer position per frame; release flushes
// a queued move before history or geometry validation can read the result.
function pointerFrame(update) {
  let last=null, frame=null;
  function flush() {
    if (frame!==null) cancelAnimationFrame(frame);
    frame=null;
    const event=last;
    last=null;
    if (event) update(event);
  }
  function move(event) {
    last=event;
    if (frame===null) frame=requestAnimationFrame(flush);
  }
  return {move,flush};
}

function startPointer(e, page, region, el, mode) {
  if (e.button !== undefined && e.button !== 0) return;
  e.preventDefault();
  e.stopPropagation();
  const rect = els.overlay.getBoundingClientRect();
  if (!rect.width) return;
  const sx = page.width / rect.width;
  const sy = page.height / rect.height;
  const startX = e.clientX;
  const startY = e.clientY;
  const b0 = { ...region.box };
  // Pivot (box centre on screen) and start angle for the rotate handle.
  const pivX = rect.left + ((b0.x + b0.w / 2) / page.width) * rect.width;
  const pivY = rect.top + ((b0.y + b0.h / 2) / page.height) * rect.height;
  const startAng = Math.atan2(e.clientY - pivY, e.clientX - pivX);
  const rot0 = Number(region.rot) || 0;

  const drag = pointerFrame((ev) => {
    const dx = (ev.clientX - startX) * sx;
    const dy = (ev.clientY - startY) * sy;
    if (mode === 'rotate') {
      const ang = Math.atan2(ev.clientY - pivY, ev.clientX - pivX);
      let deg = Math.round(rot0 + ((ang - startAng) * 180) / Math.PI);
      if (deg > 180) deg -= 360;
      if (deg < -180) deg += 360;
      region.rot = deg;
      positionBubble(page, region, el);
      drawBase(page);
      updateBubbleTools(page);
      return;
    }
    if (mode === 'move') {
      // Allow the bubble to be dragged past the page edge so it can cross
      // into a neighbouring page (migration happens on release).
      region.box.x = clamp(b0.x + dx, -b0.w + 14, page.width - 14);
      region.box.y = clamp(b0.y + dy, -b0.h + 14, page.height + b0.h);
    } else {
      // Resize from the dragged corner: 'resize-nw' / 'ne' / 'sw' / 'se'.
      const corner = mode.slice(-2);
      const west = corner[1] === 'w';
      const north = corner[0] === 'n';
      const w = clamp(b0.w + (west ? -dx : dx), 14, page.width * 2);
      const h = clamp(b0.h + (north ? -dy : dy), 14, page.height * 2);
      region.box.w = w;
      region.box.h = h;
      if (west) region.box.x = b0.x + (b0.w - w);
      if (north) region.box.y = b0.y + (b0.h - h);
    }
    if (!region.moved && (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5)) {
      // The old spot is NOT cleaned: it goes back to the original artwork, so a
      // wrong clean is never left behind when a bubble is moved away.
      region.ghosts = null;
      region.moved = true;
      drawBase(page);
    }
    positionBubble(page, region, el);
    applyFontSize(page, region, el);
  });
  const onMove = drag.move;
  const onUp = () => {
    drag.flush();
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);
    if (mode === 'rotate') { commitHistory(page); drawBase(page); return; }
    if (!region.moved) return;
    // Only drags (moves) can carry a bubble to another page; resizing stays on
    // its own page so the bubble can span the seam.
    const migrated = (mode === 'move') ? migrateRegion(page, region) : false;
    if (migrated) {
      const np = state.pages.find((p) => p.regions.some((r) => r.id === region.id));
      if (np) state.currentId = np.id;
      state.selectedId = region.id;
      renderAll();
    } else {
      drawBase(page);
    }
    commitHistory(page);
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);
}

function cumulativePageHeight(idx) {
  let h = 0;
  for (let i = 0; i < idx; i++) h += state.pages[i].height;
  return h;
}

// If a dragged bubble's centre has crossed into another page, move the region
// to that page and convert its coordinates. Returns true when moved.
function migrateRegion(page, region) {
  const idx = state.pages.indexOf(page);
  if (idx < 0) return false;
  const sumBefore = cumulativePageHeight(idx);
  const cy = region.box.y + region.box.h / 2;
  const cY = sumBefore + cy;
  let targetIdx = idx;
  let acc = 0;
  for (let i = 0; i < state.pages.length; i++) {
    const h = state.pages[i].height;
    if (cY >= acc && cY < acc + h) { targetIdx = i; break; }
    if (i === state.pages.length - 1) targetIdx = i;
    acc += h;
  }
  if (targetIdx === idx) return false;
  const targetPage = state.pages[targetIdx];
  if (targetPage.width !== page.width || targetPage.height !== page.height) return false;
  const sumBeforeTarget = cumulativePageHeight(targetIdx);
  const newTop = cY - sumBeforeTarget - region.box.h / 2;
  region.box.x = clamp(region.box.x, 0, Math.max(0, targetPage.width - region.box.w));
  region.box.y = newTop;
  // Keep the remembered old spots in the new page's coordinates.
  const geomShift = sumBefore - sumBeforeTarget;
  if (Array.isArray(region.ghosts)) region.ghosts = region.ghosts.map((g) => shiftGhost(g, geomShift));
  // Moving lettering never copies a cleaning result or a page-local approval.
  ensurePageModel(targetPage);
  if (targetPage.regions.some(r => r.id === region.id)) return false;
  page.regions = page.regions.filter((r) => r.id !== region.id);
  page.textBoxes = page.textBoxes.filter(t => t.legacyRegionId !== region.id);
  targetPage.regions.push(region);
  targetPage._migratedRegionIds.add(region.id);
  if (region.source !== 'manual') {
    region.cleaningIds = [];
    region.confirmedFree = region.independent = false;
  }
  syncTextBoxesFromRegions(targetPage);
  commitHistory(targetPage);
  return true;
}

function buildBubble(page, region) {
  const el = document.createElement('div');
  el.className = 'bubble' + (region.id === state.selectedId ? ' sel' : '');
  el.dataset.id = region.id;
  el.addEventListener('pointerdown', () => { selectBubble(region.id); });
  positionBubble(page, region, el);

  const bar = document.createElement('div');
  bar.className = 'bubble-bar';
  bar.title = 'ลากเพื่อย้ายกล่อง';
  bar.textContent = '⠿ ย้าย';

  // Rotate handle at the middle-right edge, next to the move bar above.
  const rot = document.createElement('div');
  rot.className = 'bubble-rot';
  rot.title = 'ลากเพื่อหมุนบับเบิล';
  rot.textContent = '⟳ หมุน';

  const del = document.createElement('button');
  del.type = 'button';
  del.className = 'bubble-del';
  del.title = 'ลบกล่องนี้ (คืนข้อความเดิม)';
  del.textContent = '×';

  const wrap = document.createElement('div');
  wrap.className = 'bubble-text';
  const text = document.createElement('div');
  text.className = 'bubble-edit';
  text.contentEditable = region.parts && region.parts.length
    ? 'true'
    : (supportsPlainText ? 'plaintext-only' : 'true');
  text.spellcheck = false;
  text.setAttribute('role', 'textbox');
  text.setAttribute('aria-multiline', 'true');
  text.setAttribute('aria-label', 'ข้อความแปล');
  text.textContent = region.translation || '';
  text.style.color = region.color;
  wrap.append(text);
  if (region.image) {
    const img = new Image();
    img.className = 'bubble-img';
    img.src = region.image;
    img.alt = '';
    img.draggable = false;
    img.style.transform = textTransform(region);
    text.hidden = true;
    wrap.append(img);
  }
  text.style.transform = textTransform(region);

  // Resize handles on all four corners.
  const handles = ['nw', 'ne', 'sw', 'se'].map((c) => {
    const h = document.createElement('div');
    h.className = 'bubble-handle h-' + c;
    h.title = 'ลากเพื่อขยายกล่อง';
    h.addEventListener('pointerdown', (e) => startPointer(e, page, region, el, 'resize-' + c));
    return h;
  });

  el.append(bar, del, wrap, rot, ...handles);

  text.addEventListener('paste', (e) => {
    e.preventDefault();
    const plain = (e.clipboardData || window.clipboardData)?.getData('text/plain') || '';
    if (supportsPlainText) {
      document.execCommand('insertText', false, plain.replace(/\r?\n/g, ' '));
    } else {
      document.execCommand('insertText', false, plain.replace(/\r?\n/g, ' '));
    }
  });

  text.addEventListener('input', () => {
    lastSel = null;
    let value;
    if (region.parts && region.parts.length && text.querySelector('.bseg')) {
      // Mixed-style bubble: read each styled block (with its inline runs) back.
      const segs = [...text.querySelectorAll('.bseg')];
      region.parts.forEach((p, i) => {
        const seg = segs[i];
        if (seg) setPartRuns(p, readSegRuns(seg, p));
      });
      region.parts = region.parts.filter((p) => p.text || (p.runs && p.runs.length));
      if (!region.parts.length) region.parts = null;
      value = (region.parts || []).map((p) => p.text).filter(Boolean).join('\n');
      text.dataset.parts = partsKey(region.parts);
    } else {
      value = text.innerText.replace(/\u00a0/g, ' ').replace(/[ \t]+\n/g, '\n').replace(/\s+$/, '');
      if (Array.isArray(region.parts) && region.parts.length) {
        if (region.parts.length === 1 && !region.parts[0].runs) region.parts[0].text = value.trim();
        else region.parts = null;
      }
    }
    region.translation = value;
    applyFontSize(page, region, el);
    drawBase(page);
    const item = els.bubbleList.querySelector(`.bl-item[data-id="${region.id}"] .bl-text-input`);
    if (item && item.value !== value) item.value = value;
    syncEditorMeta(page);
    toggleButtons();
    // Typing commits once the user pauses (debounced), so one edit is one
    // history entry (never one entry per keystroke).
    scheduleHistory(page);
  });

  text.addEventListener('blur', () => {
    if (page._histTimer) {
      clearTimeout(page._histTimer);
      page._histTimer = null;
      commitHistory(page);
    }
  });

  text.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      text.blur();
    } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      text.blur();
    } else if (e.key === 'Enter' && region.parts && region.parts.length) {
      // Keep Enter inside the current styled block as a plain line break.
      e.preventDefault();
      document.execCommand('insertLineBreak');
    }
  });

  del.addEventListener('click', (e) => {
    e.stopPropagation();
    removeRegion(page, region);
  });

  text.addEventListener('focus', () => selectBubble(region.id));

  bar.addEventListener('pointerdown', (e) => startPointer(e, page, region, el, 'move'));
  rot.addEventListener('pointerdown', (e) => startPointer(e, page, region, el, 'rotate'));

  el.addEventListener('pointerdown', (e) => {
    if (e.target === text || wrap.contains(e.target) || e.target === del || e.target === bar || e.target === rot || handles.includes(e.target)) return;
    startPointer(e, page, region, el, 'move');
  });

  return el;
}

function stopPickColor() {
  state.pickColor = false;
  if (els.pickColorBtn) els.pickColorBtn.classList.remove('active');
  if (els.overlay) els.overlay.classList.remove('picking');
  if (els.stage) els.stage.querySelectorAll('.overlay.picking').forEach((o) => o.classList.remove('picking'));
}

/* Manual clean: the user drags boxes on the artwork to remove text the AI
   did not catch. Boxes are saved on the page and cleaned on edit and export. */
function setCleanMode(on) {
  if (on) {
    const page = currentPage();
    if (!page) return;
    setEditorMode('clean');
  } else {
    stopCleanMode();
  }
}

function stopCleanMode() {
  stopPickTextMode();
  if (state.editorMode === 'clean') {
    setEditorMode('text');
    return;
  }
  if (!state.cleanMode) return;
  state.cleanMode = false;
  if (els.cleanToolBtn) els.cleanToolBtn.classList.remove('active');
  if (els.cleanBubbleBtn) els.cleanBubbleBtn.classList.remove('active');
  for (const v of pageViews.values()) v.overlay.classList.remove('cleaning');
  state.selectedCleanId = null;
  state.polyEdit = false;
  updateModeButtons();
  const page = currentPage();
  if (page) renderOverlays(page);
}

function startCleanDrag(e, page, overlay) {
  if (page._autoCleanPending) return;
  if (e.button !== undefined && e.button !== 0) return;
  if (e.target && e.target.closest && e.target.closest('.clean-box')) return;
  e.preventDefault();
  e.stopPropagation();
  const startRect = overlay.getBoundingClientRect();
  if (!startRect.width || !startRect.height) return;
  const toPage = (ev) => {
    const rect = overlay.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    return {
      x: clamp((ev.clientX - rect.left) / rect.width * page.width, 0, page.width),
      y: clamp((ev.clientY - rect.top) / rect.height * page.height, 0, page.height),
    };
  };
  const start = toPage(e);
  if (!start) return;
  let last = start;
  const box = document.createElement('div');
  box.className = 'clean-drag';
  overlay.append(box);
  const paint = () => {
    const x = Math.min(start.x, last.x);
    const y = Math.min(start.y, last.y);
    const w = Math.abs(last.x - start.x);
    const h = Math.abs(last.y - start.y);
    box.style.left = (x / page.width * 100) + '%';
    box.style.top = (y / page.height * 100) + '%';
    box.style.width = (w / page.width * 100) + '%';
    box.style.height = (h / page.height * 100) + '%';
  };
  paint();
  const onMove = (ev) => {
    const p = toPage(ev);
    if (!p) return;
    last = p;
    paint();
  };
  const onUp = () => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);
    box.remove();
    const x = Math.min(start.x, last.x);
    const y = Math.min(start.y, last.y);
    const w = Math.abs(last.x - start.x);
    const h = Math.abs(last.y - start.y);
    if (w < 6 || h < 6) {
      // A click on empty artwork deselects the current Cleaning Box.
      deselectCleanBox();
      return;
    }
    if (!Array.isArray(page.cleans)) page.cleans = [];
    const cleanId = uid();
    ensurePageModel(page);
    // Mark the new manual clean as migrated before it enters page.cleans, so
    // migratePageModel does not create a second CleaningBox for it.
    if (!(page._migratedCleanIds instanceof Set)) page._migratedCleanIds = new Set();
    page._migratedCleanIds.add(cleanId);
    page.cleans.push({ id: cleanId, box: { x, y, w, h } });
    const boxId = 'clean-manual-' + cleanId;
    page.cleaningBoxes.push(createCleaningBox({ x, y, w, h }, {
      id: boxId, kind: 'manual', legacyCleanId: cleanId, place: 'box',
      status: CLEAN_STATUS.PENDING, result: { kind: 'manual' },
    }));
    state.selectedCleanId = boxId;
    state.cleanMode = true;
    state.editorMode = 'clean';
    if (state.activeTab !== 'clean') setTab('clean');
    page._cleaningLayerKey = null;
    drawBase(page);
    commitHistory(page);
    updateModeButtons();
    renderOverlays(page);
    renderCleanPanel();
    syncEditorMeta(page);
    toggleButtons();
    updateUndoButtons();
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);
}

/* Create a bubble from a drawn box: the AI reads the text in that part of the
   artwork and translates it, so text the page translator missed still gets a
   bubble. */
function setPickTextMode(on) {
  if (on) {
    const page = currentPage();
    if (!page || page.status === 'translating') return;
    if (state.pickColor) stopPickColor();
    if (state.cleanMode) { state.cleanMode = false; els.cleanToolBtn?.classList.remove('active'); els.cleanBubbleBtn?.classList.remove('active'); for (const v of pageViews.values()) v.overlay.classList.remove('cleaning'); }
    state.pickTextMode = true;
    if (els.pickTextBtn) els.pickTextBtn.classList.add('active');
    if (els.overlay) els.overlay.classList.add('textpicking');
    renderOverlays(page);
    toast('ลากกรอบรอบข้อความบนรูปที่ AI จับไม่ครบ ระบบจะอ่านข้อความและแปลให้');
  } else {
    stopPickTextMode();
  }
}

function stopPickTextMode() {
  state.geometryPlacement = null;
  if (!state.pickTextMode) return;
  state.pickTextMode = false;
  if (els.pickTextBtn) els.pickTextBtn.classList.remove('active');
  for (const v of pageViews.values()) v.overlay.classList.remove('textpicking');
  const page = currentPage();
  if (page) renderOverlays(page);
}

// The crop sent to the AI for one drawn box, in page coordinates.
function cropRectFor(page, box) {
  const x = clamp(Math.round(box.x), 0, page.width - 1);
  const y = clamp(Math.round(box.y), 0, page.height - 1);
  const w = Math.max(1, Math.min(Math.round(box.w), page.width - x));
  const h = Math.max(1, Math.min(Math.round(box.h), page.height - y));
  // Add some surrounding art so the model can read the text in context.
  const pad = Math.round(Math.min(w, h) * 0.2) + 10;
  const sx = Math.max(0, x - pad);
  const sy = Math.max(0, y - pad);
  const sw = Math.min(page.width - sx, x - sx + w + pad);
  const sh = Math.min(page.height - sy, y - sy + h + pad);
  return { x: sx, y: sy, w: sw, h: sh };
}

function cropBoxDataUrl(page, box) {
  const { x: sx, y: sy, w: sw, h: sh } = cropRectFor(page, box);
  const scale = Math.min(3, Math.max(1, 1200 / Math.max(sw, sh)));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(sw * scale));
  c.height = Math.max(1, Math.round(sh * scale));
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(page.img, sx, sy, sw, sh, 0, 0, c.width, c.height);
  return jpegUnderLimit(c);
}

function translationGuard(page) {
  const run = page._translationRun = uid();
  const version = () => JSON.stringify([page.width, page.height, snapshotTextState(page).key, snapshotCleaningState(page).key]);
  const start = version();
  return () => state.pages.includes(page) && page._translationRun === run && version() === start;
}

async function translatePickedBox(page, box) {
  const current = translationGuard(page);
  if (!state.config?.configured) {
    els.setupBanner.hidden = false;
    toast('ยังไม่ได้ตั้งค่า API key — ดูวิธีตั้งค่าด้านบน', true);
    return;
  }
  toast('กำลังอ่านข้อความและแปล...');
  jobSet('กำลังอ่านข้อความในกรอบและแปล...', 30);
  const ctrl = new AbortController();
  if (state.job) state.job.ctrl = ctrl;
  let data = null;
  try {
    const res = await fetch('/api/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...keyHeaders() },
      signal: ctrl.signal,
      body: JSON.stringify({
        image: cropBoxDataUrl(page, box),
        targetLang: state.lang,
        preset: state.style.preset,
        memory: memoryForLang(state.lang),
        model: state.selectedModel || '',
      }),
    });
    try { data = await res.json(); } catch {}
    if (!res.ok) {
      if (res.status === 400 && data && data.code === 'UNSUPPORTED_MODEL') {
        revertSelectedModelToDefault();
        toast(data.error || 'ไม่อนุญาตให้ใช้โมเดลนี้', true);
        return;
      }
      throw new Error(data?.error || `เซิร์ฟเวอร์ตอบกลับ ${res.status}`);
    }
  } catch (err) {
    if (err?.name === 'AbortError') toast('ยกเลิกแล้ว');
    else toast(err?.message || 'อ่านข้อความไม่สำเร็จ', true);
    return;
  }
  if (!current() || currentPage() !== page) return;
  const added = mergeTerms(data?.terms, state.lang);
  if (added) { renderMemory(); renderGlossary(); }
  const list = (data?.regions || []).filter(r => String(r.translation || '').trim());
  const cr = {index:0,...cropRectFor(page,box)};
  let best = null;
  for (const raw of list) {
    const input = raw.coordinateInput || readProviderGeometry(raw);
    const geometry = mapOcrGeometry(input,cr,page,{
      isPolygonValid: p => polygonArea(p) >= 4 && !polygonSelfIntersects(p),
    });
    const area = geometry.selected ? geometry.box.w * geometry.box.h : 0;
    if (!best || area > best.area) best = {raw,input,geometry,area};
  }
  if (!best) {
    toast('AI อ่านข้อความในกรอบนี้ไม่พบ ลองลากกรอบให้ชิดข้อความมากขึ้น', true);
    return;
  }
  const {raw,input,geometry} = best;
  const ocrBox = geometry.box || {...box};
  const ocrSource = {pageId:page.id,slice:cr,inputBox:input.rawBox,rawPolygon:input.rawPolygon,
    order:input.order,units:input.units};
  const shape = geometry.selected && geometry.polygon?.every(([x,y])=>
    x>=box.x && x<=box.x+box.w && y>=box.y && y<=box.y+box.h) ? geometry.polygon : null;
  // Same steps as the first page translation: sample the bubble fill from the
  // outline; a non-uniform area means the text sits on artwork and is inpainted.
  const sampled = shape ? autoBg(page, box, shape) : autoBg(page, box);
  let fill = sampled ? sampled.hex : parseHex(raw.bg);
  if (!fill) fill = '#ffffff';
  const artBg = Boolean(sampled && !sampled.uniform);
  if (state.style.boxTouched) fill = state.style.boxColor;
  const color = state.style.colorTouched ? state.style.textColor : (parseHex(raw.color) || (luminance(fill) < 0.45 ? '#ffffff' : '#141414'));
  const pickedColor2 = state.style.colorTouched ? null : parseHex(raw.color2);
  const pickedAngle = Number.isFinite(+raw.gradientAngle) ? clamp(Math.round(+raw.gradientAngle), 0, 359) : 90;
  const pickedFont = FONT_STACKS[raw.font] ? raw.font : 'sans';
  let pickedParts = normalizeParts(raw.parts, {
    color,
    color2: pickedColor2,
    gradientAngle: pickedAngle,
    font: pickedFont,
    bold: raw.bold !== false,
    italic: Boolean(raw.italic),
  });
  if (pickedParts && state.style.colorTouched) pickedParts = pickedParts.map((p) => ({ ...p, color, color2: null }));
  if (pickedParts) pickedParts = pickedParts.map((p) => ({ ...p, size: clamp(Number(p.size) || 1, 1, 1.8) }));
  const region = {
    id: uid(),
    box: { ...box },
    ocrBox,
    ocrSource,
    geometry: {...geometry,status:'manual'},
    shape,
    shapeFrac: shape ? shapeFractions(shape, box) : null,
    shapeStyle: 'auto',
    place: 'auto',
    original: String(raw.original || '').trim(),
    translation: String(raw.translation || '').trim(),
    kind: ['speech', 'thought', 'narration', 'sfx', 'sign'].includes(raw.kind) ? raw.kind : 'speech',
    fill,
    color,
    color2: pickedColor2,
    gradientAngle: pickedAngle,
    bold: raw.bold !== false,
    italic: Boolean(raw.italic),
    align: ['left', 'center', 'right'].includes(raw.align) ? raw.align : 'center',
    font: pickedFont,
    fontPick: '',
    fontSize: null,
    outlineColor: parseHex(raw.outline),
    glowColor: parseHex(raw.glowColor),
    glow: Boolean(raw.glow),
    parts: pickedParts,
    angle: regionTextAngle(raw),
    size: clamp(Number(raw.size) || 1, 1, 1.8),
    offset: Array.isArray(raw.offset) && raw.offset.length >= 2
      ? [clamp(Math.round(Number(raw.offset[0]) || 500), 0, 1000), clamp(Math.round(Number(raw.offset[1]) || 500), 0, 1000)]
      : [500, 500],
    artBg,
    moved: false,
    visible: true,
    rot: 0,
    skewX: 0,
    skewY: 0,
    image: null,
    _img: null,
    opacity: null,
  };
  page.regions.push(region);
  stageDraft(page, [region]);
  ensurePageModel(page);
  page._cleaningLayerKey = null;
  commitHistory(page);
  drawBase(page);
  renderOverlays(page);
  syncEditorMeta(page);
  renderBubbleList(page);
  selectBubble(region.id);
  toast('สร้างบับเบิลและแปลข้อความแล้ว · คลิกในกล่องเพื่อแก้ข้อความต่อได้');
}

function startPickTextDrag(e, page, overlay) {
  if (e.button !== undefined && e.button !== 0) return;
  e.preventDefault();
  e.stopPropagation();
  if (!overlay.getBoundingClientRect().width) return;
  const toPage = (ev) => {
    const rect = overlay.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    return {
      x: clamp((ev.clientX - rect.left) / rect.width * page.width, 0, page.width),
      y: clamp((ev.clientY - rect.top) / rect.height * page.height, 0, page.height),
    };
  };
  const start = toPage(e);
  if (!start) return;
  let last = start;
  const box = document.createElement('div');
  box.className = 'clean-drag';
  overlay.append(box);
  const paint = () => {
    const x = Math.min(start.x, last.x);
    const y = Math.min(start.y, last.y);
    const w = Math.abs(last.x - start.x);
    const h = Math.abs(last.y - start.y);
    box.style.left = (x / page.width * 100) + '%';
    box.style.top = (y / page.height * 100) + '%';
    box.style.width = (w / page.width * 100) + '%';
    box.style.height = (h / page.height * 100) + '%';
  };
  paint();
  const onMove = (ev) => {
    const p = toPage(ev);
    if (!p) return;
    last = p;
    paint();
  };
  const onUp = () => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);
    box.remove();
    const x = Math.min(start.x, last.x);
    const y = Math.min(start.y, last.y);
    const w = Math.abs(last.x - start.x);
    const h = Math.abs(last.y - start.y);
    if (w < 8 || h < 8) return;
    const placement = state.geometryPlacement;
    stopPickTextMode();
    if (placement) {
      const r = placement.pageId === page.id && page.regions.find(r => r.id === placement.regionId);
      if (!r || currentPage() !== page) return;
      r.box = {x,y,w,h};
      r.shape = r.shapeFrac = null;
      r.layoutSource = 'manual-placement';
      r.geometry = {...r.geometry,status:'manual'};
      r.mappingIssue = null;
      commitHistory(page);
      renderEditor(page.id);
      return;
    }
    const ownJob = !state.job;
    if (ownJob) { state.job = { label: 'กำลังอ่านข้อความ...', pct: 0, cancel: false, ctrl: null }; els.jobBar.hidden = false; }
    translatePickedBox(page, { x, y, w, h }).finally(() => { if (ownJob) jobEnd(); });
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);
}

// Eyedropper: click the artwork of the open page to use that colour for the box.
function onOverlayClick(e) {
  if (!state.pickColor) return;
  const page = currentPage();
  const r = page ? selectedRegion(page) : null;
  if (!page || !r) return stopPickColor();
  e.preventDefault();
  e.stopPropagation();
  const rect = e.currentTarget.getBoundingClientRect();
  if (!rect.width || !rect.height) return stopPickColor();
  const px = clamp(Math.round((e.clientX - rect.left) / rect.width * page.width), 0, page.width - 1);
  const py = clamp(Math.round((e.clientY - rect.top) / rect.height * page.height), 0, page.height - 1);
  const d = getSrcCanvas(page).getContext('2d', { willReadFrequently: true }).getImageData(px, py, 1, 1).data;
  r.fill = rgbToHex(d[0], d[1], d[2]);
  stopPickColor();
  drawBase(page);
  toast('ใช้สี ' + r.fill + ' เป็นพื้นหลังกล่องแล้ว');
}

/* =========================================================
   Phase 5.0.19 — Independent Cleaning Box UI

   Cleaning boxes are edited only in Cleaning Mode. Text boxes are edited
   only in Typesetting Mode. Switching mode never deletes data.
   ========================================================= */

const CLEAN_STATUS_LABEL = {
  [CLEAN_STATUS.PENDING]: 'ยังไม่คลีน (ต้องกดคลีน)',
  [CLEAN_STATUS.PROCESSING]: 'กำลังคลีน',
  [CLEAN_STATUS.APPLIED]: 'คลีนแล้ว',
  [CLEAN_STATUS.BLOCKED]: 'ถูกบล็อกโดย Safety Gate',
  [CLEAN_STATUS.ERROR]: 'คลีนผิดพลาด',
};

function selectedCleanBox(page = currentPage()) {
  if (!page || !state.selectedCleanId) return null;
  return (page.cleaningBoxes || []).find((b) => b && b.id === state.selectedCleanId) || null;
}

function cleanBoxCorners(b) {
  const g = b.box;
  return [[g.x, g.y], [g.x + g.w, g.y], [g.x + g.w, g.y + g.h], [g.x, g.y + g.h]];
}

function cleanBoxPoly(b) {
  if (Array.isArray(b.polygon) && b.polygon.length >= 3) return b.polygon;
  return cleanBoxCorners(b);
}

// The legacy manual-clean array (page.cleans) still feeds the cleaning layer,
// so a moved/resized manual CleaningBox writes its geometry back there.
function syncManualCleanBox(page, b) {
  if (!b || b.kind !== 'manual' || !b.legacyCleanId) return;
  const c = (page.cleans || []).find((x) => x && x.id === b.legacyCleanId);
  if (c) c.box = { x: b.box.x, y: b.box.y, w: b.box.w, h: b.box.h };
}

function updateModeButtons() {
  const clean = state.editorMode === 'clean';
  if (els.modeCleanBtn) {
    els.modeCleanBtn.classList.toggle('active', clean);
    els.modeCleanBtn.setAttribute('aria-pressed', String(clean));
  }
  if (els.modeTextBtn) {
    els.modeTextBtn.classList.toggle('active', !clean);
    els.modeTextBtn.setAttribute('aria-pressed', String(!clean));
  }
}

function setEditorMode(mode) {
  const next = mode === 'clean' ? 'clean' : 'text';
  if (state.editorMode === next) return;
  state.editorMode = next;
  state.polyEdit = false;
  state.selectedCleanId = null;
  if (next === 'clean') {
    state.selectedId = null;
    if (state.pickColor) stopPickColor();
    if (state.pickTextMode) stopPickTextMode();
    state.cleanMode = true;
    els.cleanToolBtn?.classList.add('active');
    els.cleanBubbleBtn?.classList.add('active');
    const page = currentPage();
    if (els.overlay) els.overlay.classList.add('cleaning');
    if (state.activeTab === 'boxes') setTab('clean');
    updateModeButtons();
    if (page) {
      renderOverlays(page);
      renderBubbleList(page);
      drawBase(page);
    }
    toast('โหมดคลีน: ลากบนรูปเพื่อสร้าง Cleaning Box · คลิกเลือก · ลาก⠿เพื่อย้าย · ลากมุมเพื่อปรับขนาด');
  } else {
    state.cleanMode = false;
    state.pickTextMode = false;
    els.cleanToolBtn?.classList.remove('active');
    els.cleanBubbleBtn?.classList.remove('active');
    els.pickTextBtn?.classList.remove('active');
    for (const v of pageViews.values()) v.overlay.classList.remove('cleaning', 'textpicking');
    if (state.activeTab === 'clean') setTab('boxes');
    updateModeButtons();
    const page = currentPage();
    if (page) {
      renderOverlays(page);
      renderBubbleList(page);
    }
    toast('โหมดจัดข้อความ: กด "เพิ่มกล่อง" เพื่อสร้าง Text Box แล้วพิมพ์ข้อความ');
  }
  for (const p of state.pages) {
    if (p === currentPage() && next === 'clean') continue;
    if (p === currentPage() || p.regions.length || foreignRegionsFor(p).length) refreshSheet(p);
  }
  updateCleanBoxPanel(currentPage());
  updateUndoButtons();
}

function deselectCleanBox() {
  if (!state.selectedCleanId && !state.polyEdit) return;
  state.selectedCleanId = null;
  state.polyEdit = false;
  state.selectedVertex = null;
  const page = currentPage();
  if (page) renderOverlays(page);
  updateCleanBoxPanel(page);
}

function selectCleanBox(id) {
  const page = currentPage();
  if (!page) return;
  const b = (page.cleaningBoxes || []).find((x) => x && x.id === id);
  if (!b) return;
  if (state.selectedCleanId === id) return;
  const wasEditingPolygon = state.polyEdit;
  state.selectedCleanId = id;
  state.polyEdit = false;
  state.selectedVertex = null;
  const view = viewFor(page);
  const nodes = view && view.overlay === els.overlay && !wasEditingPolygon
    ? [...view.overlay.querySelectorAll('.clean-box')] : [];
  if (nodes.some(node=>node.dataset.id===id)) {
    for (const node of nodes) node.classList.toggle('sel',node.dataset.id===id);
    updateCleanBoxPanel(page);
  } else renderOverlays(page);
}

function reviewLabel(page, b) {
  if (!b) return 'ไม่มีกรอบคลีนที่เชื่อมไว้';
  if (page._maskTarget === b.id) return CLEAN_STATUS_LABEL.processing;
  if (b.reverted) return 'คืนค่าแล้ว';
  if (page._autoCleanPending?.has(b.legacyRegionId)) return 'กำลังคลีน';
  if (b.reasons?.includes('auto-cancelled')) return 'ยกเลิกการคลีน';
  if (b.settings?.place === 'none') return 'ข้ามการคลีน';
  if (b.status === CLEAN_STATUS.ERROR || b.reasons?.includes('no-pixel-change')) return 'คลีนไม่สำเร็จ';
  if (b.status === CLEAN_STATUS.BLOCKED) return 'ไม่ผ่านการตรวจสอบความปลอดภัย';
  if (b.quality === QUALITY.STALE) return 'ต้องตรวจสอบใหม่';
  if (b.status !== CLEAN_STATUS.APPLIED) return CLEAN_STATUS_LABEL[b.status] || 'ยังไม่ได้คลีน';
  if (approved(page, b)) return 'ยืนยันผลคลีนแล้ว';
  if (b.result?.glyphReview?.inside || b.result?.glyphReview?.outsideGeometry) return 'คลีนแล้ว — ควรตรวจตัวอักษรตกค้าง';
  return b.quality === QUALITY.REJECTED ? 'ไม่ผ่าน · คลีนใหม่' : 'คลีนแล้ว — รอตรวจสอบ';
}

function reviewPanel(page, b) {
  const list = page?.cleaningBoxes || [];
  const totals = new Map([
    [CLEAN_STATUS_LABEL.pending, 0], [CLEAN_STATUS_LABEL.processing, 0],
    ['คลีนแล้ว — รอตรวจสอบ', 0], ['คลีนไม่สำเร็จ', 0], ['ยืนยันผลคลีนแล้ว', 0],
  ]);
  for (const box of list) {
    const label = reviewLabel(page, box);
    totals.set(label, (totals.get(label) || 0) + 1);
  }
  $('#reviewSummary').textContent = ['ทั้งหมด ' + list.length, ...Array.from(totals, ([k,v]) => k + ' ' + v)].join(' · ');
  if (!b) return;
  const ready = !state.showOriginal && state.editorMode === 'clean' && reviewable(page, b) &&
    page._cleaningLayerKey === cleaningInputKey(page);
  const revision = b.result?.revision;
  for (const [selector, action] of [['#approveClean', QUALITY.APPROVED], ['#rejectClean', QUALITY.REJECTED], ['#revokeClean', QUALITY.REVIEW]]) {
    const btn = $(selector);
    btn.disabled = !ready || (action === QUALITY.REVIEW ? !approved(page, b) :
      b.quality === action || (action === QUALITY.APPROVED && b.quality === QUALITY.REJECTED));
    btn.onclick = () => {
      if (currentPage() !== page || selectedCleanBox(page) !== b || state.showOriginal ||
          state.editorMode !== 'clean' || page._cleaningLayerKey !== cleaningInputKey(page) ||
          !reviewResult(page, b, action, revision)) return;
      commitHistory(page);
      updateCleanBoxPanel(page);
      renderBubbleList(page);
      renderOverlays(page);
      toast(reviewLabel(page, b));
    };
  }
}

function draftControls(page, r, container) {
  const status = document.createElement('div');
  status.className = 'cb-info';
  if (geometryNeedsReview(r)) {
    status.textContent = 'ต้องตรวจตำแหน่ง · ' + (r.mappingIssue === 'outline-ocr-disjoint'
      ? 'กรอบ OCR ไม่ตรงกับเส้นขอบ' : 'กรอบ OCR ยังยืนยันไม่ได้');
    const place = document.createElement('button');
    place.type = 'button';
    place.className = 'btn ghost geometry-place';
    place.textContent = 'กำหนดตำแหน่งคำแปล';
    place.onclick = () => {
      if (page._maskBusy || page.status === 'translating') return;
      setEditorMode('text');
      setPickTextMode(true);
      state.geometryPlacement = { pageId: page.id, regionId: r.id };
      toast('ลากกรอบคำแปลบนภาพ');
    };
    container.append(status, place);
    return;
  }
  const boxes = dependencies(page, r).map(id => page.cleaningBoxes.find(b => b.id === id));
  status.textContent = boxes.filter(Boolean).map(b => reviewLabel(page, b)).join(' / ')
    || (r.independent ? 'ข้อความอิสระ' : 'ยังไม่ได้คลีน');
  container.append(status);
  if (r.mappingIssue || r.layoutSource === 'ocr-fallback') {
    const hint = document.createElement('div');
    hint.className = 'cb-info';
    hint.textContent = r.mappingIssue === 'outline-ocr-disjoint'
      ? 'กรอบ OCR ไม่ตรงกับเส้นขอบ · ตรวจตำแหน่งก่อนแก้กรอบคลีน'
      : 'ใช้กรอบ OCR · ตรวจตำแหน่งและขนาดข้อความ';
    container.append(hint);
  }
  for (const b of boxes.filter(Boolean)) {
    const edit = document.createElement('button');
    edit.type = 'button';
    edit.className = 'btn ghost review-link';
    edit.textContent = 'ตรวจสอบผลคลีน' + (boxes.length > 1 ? ' ' + b.id : '');
    edit.onclick = () => {
      setEditorMode('clean');
      setTab('clean');
      selectCleanBox(b.id);
      els.cleanBoxPanel.scrollIntoView({ block: 'nearest' });
    };
    container.append(edit);
  }
  // Explicit links only. A manual caption can depend on one or more results.
  if (r.source === 'manual') {
    const choices = document.createElement('details');
    const summary = document.createElement('summary');
    summary.textContent = 'ผูกข้อความกับกรอบคลีน';
    choices.append(summary);
    for (const [i, b] of page.cleaningBoxes.entries()) {
      const label = document.createElement('label');
      label.className = 'pane-row';
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.checked = r.cleaningIds?.includes(b.id) || false;
      label.append(input, 'กรอบ ' + (i + 1) + ' · ' + Math.round(b.box.x) + ', ' + Math.round(b.box.y));
      input.onchange = () => {
        const ids = new Set(r.cleaningIds);
        if (input.checked) ids.add(b.id);
        else ids.delete(b.id);
        if (!ids.size && !window.confirm('ใช้ข้อความอิสระโดยไม่รอผลคลีนหรือไม่?')) {
          input.checked = true;
          return;
        }
        r.cleaningIds = [...ids];
        r.independent = ids.size === 0;
        commitHistory(page);
        renderOverlays(page);
        renderBubbleList(page);
        refreshOverflow(page);
      };
      choices.append(label);
    }
    if (page.cleaningBoxes.length) container.append(choices);
    if (r.independent) return;
  }
  const free = document.createElement('button');
  free.type = 'button';
  free.className = 'btn ghost independent-text';
  free.textContent = r.independent ? 'กลับไปใช้ผลคลีน' : 'ข้อความอิสระ — ไม่ต้องคลีน';
  free.onclick = () => {
    if (!r.independent && !window.confirm('ข้อความต้นฉบับอาจยังอยู่บนภาพ ยืนยันให้แสดงข้อความนี้โดยไม่ต้องคลีนหรือไม่?')) return;
    r.confirmedFree = r.independent = !r.independent;
    if (r.source === 'manual' && r.independent) r.cleaningIds = [];
    commitHistory(page);
    renderOverlays(page);
    renderBubbleList(page);
    refreshOverflow(page);
  };
  container.append(free);
}

function refreshOverflow(page) {
  const index = state.pages.indexOf(page);
  for (const i of [index - 1, index + 1]) if (state.pages[i]) refreshSheet(state.pages[i]);
}

function changeCleaningSettings() {
  for (const p of state.pages) {
    for (const b of p.cleaningBoxes || []) if (b.result) invalidateReview(b);
    if (p !== currentPage() && p.regions.length) refreshSheet(p);
  }
  const page = currentPage();
  if (page) {
    renderOverlays(page);
    renderBubbleList(page);
    updateCleanBoxPanel(page);
  }
}

function warnExport(pages) {
  if (!state.exportText) return true;
  let count = 0;
  let unplaced = 0;
  for (const page of pages) {
    ensureCleaningLayer(page);
    unplaced += page.regions.filter(r => r.visible && r.translation && geometryNeedsReview(r)).length;
    count += page.regions.filter(r => {
      if (!canRenderTextBox(page, r) || r.independent) return false;
      const ids = dependencies(page, r);
      return !ids.length || ids.some(id => !approved(page, page.cleaningBoxes.find(b => b.id === id)));
    }).length;
  }
  if (!count && !unplaced) return true;
  const placement = unplaced ? ' · คำแปล ' + unplaced + ' กล่องยังไม่ได้กำหนดตำแหน่งและจะไม่อยู่ในภาพ' : '';
  return window.confirm('มี ' + count + ' กล่องที่ควรตรวจสอบผลคลีน' + placement + ' ต้องการส่งออกต่อหรือไม่?');
}

function updateCleanBoxPanel(page = currentPage()) {
  if (!els.cleanBoxPanel) return;
  const b = selectedCleanBox(page);
  reviewPanel(page, b);
  els.cleanBoxPanel.hidden = !b;
  showBoundary(page,b);
  if (els.cleanPreviewWrap) els.cleanPreviewWrap.hidden = true;
  const glyphInfo = $('#glyphReviewInfo');
  if (glyphInfo) {
    const review = b?.result?.glyphReview || b?._spec?._glyphReview;
    glyphInfo.hidden = !review;
    if (review) {
      glyphInfo.textContent = review.status==='unsupported-background'
        ? 'ยังตรวจเศษตัวอักษรบนพื้นหลังชนิดนี้ไม่ได้ กรุณาตรวจผลคลีนด้วยตนเอง'
        : [
          review.inside ? 'พบจุดที่อาจเป็นเศษตัวอักษร ' + review.inside + ' พิกเซล'
            : 'ไม่พบเศษตัวอักษรในพื้นที่คลีนจากการตรวจเบื้องต้น',
          review.outsideGeometry ? 'พบจุดที่อาจอยู่เลยพื้นที่คลีน ' + review.outsideGeometry + ' พิกเซล กรุณาตรวจกรอบหรือ Mask' : '',
          review.accepted ? 'คลีนซ้ำเฉพาะจุดแล้ว' : '',
          'กรุณาตรวจผลคลีนด้วยตนเอง',
        ].filter(Boolean).join(' · ');
    }
  }
  if (!b) return;
  els.applySelectedCleanBtn.textContent = b.status === CLEAN_STATUS.APPLIED ? 'คลีนใหม่' : 'คลีนกล่องนี้';
  if (els.cleanBoxStatus) {
    els.cleanBoxStatus.textContent = reviewLabel(page, b);
    els.cleanBoxStatus.className = 'bl-tag cs-' + (b.status || 'pending');
  }
  if (els.cleanBoxInfo) {
    const reasons = b.reasons?.length
      ? ' · ' + cleaningAdvice(b.reasons) + ' (' + b.reasons.join(', ') + ')' : '';
    const reverted = b.reverted ? ' · คืนค่าแล้ว (ยังไม่คลีน)' : '';
    els.cleanBoxInfo.textContent = (b.kind === 'manual' ? 'คลีนเอง (กรอบสี่เหลี่ยม)' : 'จากกล่องข้อความ')
      + ` · ${Math.round(b.box.x)},${Math.round(b.box.y)} · ${Math.round(b.box.w)}×${Math.round(b.box.h)}${reasons}${reverted}`;
  }
  if (els.applySelectedCleanBtn) els.applySelectedCleanBtn.disabled = false;
  if (els.revertSelectedCleanBtn) els.revertSelectedCleanBtn.disabled = Boolean(b.reverted);
  if (els.editCleanPolyBtn) {
    els.editCleanPolyBtn.classList.toggle('active', state.polyEdit);
    els.editCleanPolyBtn.textContent = state.polyEdit ? 'เสร็จแก้ Polygon' : 'แก้ Polygon';
    els.editCleanPolyBtn.disabled = b.kind === 'manual';
  }
  if (els.resetCleanPolyBtn) els.resetCleanPolyBtn.disabled = b.kind === 'manual';
  if (els.addCleanVertexBtn) els.addCleanVertexBtn.disabled = b.kind === 'manual' || !state.polyEdit;
  if (els.removeCleanVertexBtn) els.removeCleanVertexBtn.disabled = b.kind === 'manual' || !state.polyEdit || state.selectedVertex === null;
}

function commitCleanChange(page, message) {
  commitHistory(page);
  drawBase(page);
  renderOverlays(page);
  updateCleanBoxPanel(page);
  renderCleanPanel();
  syncEditorMeta(page);
  toggleButtons();
  updateUndoButtons();
  if (message) toast(message);
}

// Yields the box to the persistent layer: the layer recomputes and records the
// real status (pending / applied / blocked / error).
function finishCleanBoxGeometry(page, box, mode) {
  updateCleaningBox(page, box.id, {
    geometry: { ...box.box },
    polygon: Array.isArray(box.polygon) ? box.polygon : null,
    resetResult: true,
    reverted: false,
    pendingApply: true,
    status: CLEAN_STATUS.PENDING,
    reasons: ['needs-apply'],
  });
  syncManualCleanBox(page, box);
  page._cleaningLayerKey = null;
  page.cleaningLayer = null;
  const msg = mode === 'move'
    ? 'ย้าย Cleaning Box แล้ว — ผลคลีนเดิมถูกล้าง กด "คลีนกล่องนี้" เพื่อคลีนใหม่'
    : 'ปรับขนาด Cleaning Box แล้ว — ผลคลีนเดิมถูกล้าง กด "คลีนกล่องนี้" เพื่อคลีนใหม่';
  commitCleanChange(page, msg);
}

function startCleanBoxDrag(e, page, box, el, mode) {
  if (page._autoCleanPending) return;
  if (e.button !== undefined && e.button !== 0) return;
  e.preventDefault();
  e.stopPropagation();
  const rect = els.overlay.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const sx = page.width / rect.width;
  const sy = page.height / rect.height;
  const startX = e.clientX;
  const startY = e.clientY;
  const b0 = { ...box.box };
  const p0 = Array.isArray(box.polygon) && box.polygon.length >= 3 ? box.polygon.map(([x, y]) => [x, y]) : null;
  const pointerId = e.pointerId;
  let moved = false;
  const applyEl = () => {
    el.style.left = (box.box.x / page.width * 100) + '%';
    el.style.top = (box.box.y / page.height * 100) + '%';
    el.style.width = (box.box.w / page.width * 100) + '%';
    el.style.height = (box.box.h / page.height * 100) + '%';
    // Polygon follows the box (translated on move, scaled on resize).
    if (p0) {
      box.polygon = p0.map(([x, y]) => [
        box.box.x + ((x - b0.x) / b0.w) * box.box.w,
        box.box.y + ((y - b0.y) / b0.h) * box.box.h,
      ]);
    }
  };
  const drag = pointerFrame((ev) => {
    const dx = (ev.clientX - startX) * sx;
    const dy = (ev.clientY - startY) * sy;
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
    if (mode === 'move') {
      const g = sanitizeGeometry({ x: b0.x + dx, y: b0.y + dy, w: b0.w, h: b0.h }, page.width, page.height, 6);
      if (!g) return;
      box.box.x = g.x;
      box.box.y = g.y;
    } else {
      const corner = mode.slice(-2);
      const west = corner[1] === 'w';
      const north = corner[0] === 'n';
      let w = west ? b0.w - dx : b0.w + dx;
      let h = north ? b0.h - dy : b0.h + dy;
      w = clamp(w, 6, page.width);
      h = clamp(h, 6, page.height);
      if (west) w = Math.min(w, b0.x + b0.w);
      else w = Math.min(w, page.width - b0.x);
      if (north) h = Math.min(h, b0.y + b0.h);
      else h = Math.min(h, page.height - b0.y);
      const g = sanitizeGeometry({ x: west ? b0.x + b0.w - w : b0.x, y: north ? b0.y + b0.h - h : b0.y, w, h }, page.width, page.height, 6);
      if (!g) return;
      box.box.x = g.x;
      box.box.y = g.y;
      box.box.w = g.w;
      box.box.h = g.h;
    }
    box.geometry = box.box;
    if (!moved) moved = true;
    applyEl();
  });
  const matches = ev=>pointerId === undefined || ev.pointerId === undefined || ev.pointerId === pointerId;
  const onMove = ev=>{ if (matches(ev)) drag.move(ev); };
  const onUp = (ev) => {
    if (!matches(ev)) return;
    drag.flush();
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);
    if (!moved) return;
    if (!sanitizeGeometry(box.box, page.width, page.height, 6)) {
      box.box.x = b0.x;
      box.box.y = b0.y;
      box.box.w = b0.w;
      box.box.h = b0.h;
      renderOverlays(page);
      toast('ตำแหน่ง Cleaning Box ไม่ถูกต้อง ยกเลิกการเปลี่ยนแปลง', true);
      return;
    }
    finishCleanBoxGeometry(page, box, mode === 'move' ? 'move' : 'resize');
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);
}

function startPolyDrag(e, page, box, vertexEl, index) {
  if (page._autoCleanPending) return;
  if (e.button !== undefined && e.button !== 0) return;
  e.preventDefault();
  e.stopPropagation();
  const rect = els.overlay.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const pts = cleanBoxPoly(box).map(([x, y]) => [x, y]);
  const pointerId = e.pointerId;
  let changed = false;
  const svg = els.overlay.querySelector('.clean-poly-svg polygon');
  const refresh = () => {
    vertexEl.style.left = (((pts[index][0] - box.box.x) / Math.max(1, box.box.w)) * 100) + '%';
    vertexEl.style.top = (((pts[index][1] - box.box.y) / Math.max(1, box.box.h)) * 100) + '%';
    if (svg) svg.setAttribute('points', pts.map(([x, y]) => `${x},${y}`).join(' '));
  };
  const drag = pointerFrame((ev) => {
    const px = (ev.clientX - rect.left) / rect.width * page.width;
    const py = (ev.clientY - rect.top) / rect.height * page.height;
    if (!Number.isFinite(px) || !Number.isFinite(py)) return;
    pts[index] = [clamp(px, 0, page.width), clamp(py, 0, page.height)];
    changed = true;
    refresh();
  });
  const matches = ev=>pointerId === undefined || ev.pointerId === undefined || ev.pointerId === pointerId;
  const onMove = ev=>{ if (matches(ev)) drag.move(ev); };
  const onUp = (ev) => {
    if (!matches(ev)) return;
    drag.flush();
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);
    if (!changed) return;
    commitEditedPolygon(page, box, pts, 'แก้ Polygon ของ Cleaning Box แล้ว — กด "คลีนกล่องนี้" เพื่อคลีนใหม่');
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);
}

// Validates an edited polygon and, only when safe, saves it as the box polygon
// (absolute page coordinates, shapeFrac dropped, result marked pending Apply).
// On rejection the previous valid polygon is kept and the reason is shown.
function commitEditedPolygon(page, box, pts, message) {
  if (page._autoCleanPending) return false;
  if (!page || !box) return false;
  const v = validateEditedPolygon(pts, page);
  if (!v.ok) {
    renderOverlays(page);
    toast('Polygon ไม่ถูกต้อง: ' + v.reason + ' — คงรูป Polygon เดิมไว้', true);
    return false;
  }
  updateCleaningBox(page, box.id, {
    polygon: v.polygon,
    shapeFrac: null,
    resetResult: true,
    reverted: false,
    pendingApply: true,
    status: CLEAN_STATUS.PENDING,
    reasons: ['needs-apply'],
  });
  page._cleaningLayerKey = null;
  page.cleaningLayer = null;
  commitCleanChange(page, message);
  return true;
}

function addSelectedPolyVertex(page = currentPage(), atPoint = null) {
  const b = selectedCleanBox(page);
  if (!page || !b) {
    toast('เลือก Cleaning Box ก่อนเพิ่มจุด Polygon', true);
    return false;
  }
  if (b.kind === 'manual') {
    toast('Cleaning Box ชนิดคลีนเองใช้กรอบสี่เหลี่ยม', true);
    return false;
  }
  if (!state.polyEdit) {
    toast('กด "แก้ Polygon" ก่อนเพิ่มจุด', true);
    return false;
  }
  const pts = cleanBoxPoly(b).map(([x, y]) => [x, y]);
  let edgeIndex = 0;
  let insertAt = null;
  if (atPoint) {
    // Nearest point on the nearest polygon edge.
    let best = Infinity;
    let bi = -1;
    let bp = null;
    for (let i = 0; i < pts.length; i++) {
      const [x1, y1] = pts[i];
      const [x2, y2] = pts[(i + 1) % pts.length];
      const dx = x2 - x1;
      const dy = y2 - y1;
      const len2 = dx * dx + dy * dy || 1;
      const t = clamp(((atPoint[0] - x1) * dx + (atPoint[1] - y1) * dy) / len2, 0, 1);
      const px = x1 + t * dx;
      const py = y1 + t * dy;
      const d = Math.hypot(atPoint[0] - px, atPoint[1] - py);
      if (d < best) { best = d; bi = i; bp = [px, py]; }
    }
    if (bi < 0 || best > 28) {
      toast('คลิกใกล้ขอบ Polygon เพื่อเพิ่มจุด', true);
      return false;
    }
    edgeIndex = bi;
    insertAt = bp;
  } else {
    // Button: midpoint of the longest edge.
    let longest = -1;
    for (let i = 0; i < pts.length; i++) {
      const [x1, y1] = pts[i];
      const [x2, y2] = pts[(i + 1) % pts.length];
      const d = Math.hypot(x2 - x1, y2 - y1);
      if (d > longest) { longest = d; edgeIndex = i; }
    }
    const [x1, y1] = pts[edgeIndex];
    const [x2, y2] = pts[(edgeIndex + 1) % pts.length];
    insertAt = [(x1 + x2) / 2, (y1 + y2) / 2];
  }
  if (!insertAt || !Number.isFinite(insertAt[0]) || !Number.isFinite(insertAt[1])) {
    toast('เพิ่มจุดไม่สำเร็จ: ตำแหน่งไม่ถูกต้อง', true);
    return false;
  }
  const next = pts.slice();
  next.splice(edgeIndex + 1, 0, [insertAt[0], insertAt[1]]);
  state.selectedVertex = edgeIndex + 1;
  return commitEditedPolygon(page, b, next, 'เพิ่มจุดบน Polygon แล้ว — กด "คลีนกล่องนี้" เพื่อคลีนใหม่');
}

function removeSelectedPolyVertex(page = currentPage()) {
  const b = selectedCleanBox(page);
  if (!page || !b) {
    toast('เลือก Cleaning Box ก่อนลบจุด Polygon', true);
    return false;
  }
  if (!state.polyEdit) {
    toast('กด "แก้ Polygon" ก่อนลบจุด', true);
    return false;
  }
  const idx = state.selectedVertex;
  if (idx === null || idx === undefined) {
    toast('คลิกเลือกจุดบน Polygon ที่ต้องการลบก่อน', true);
    return false;
  }
  const pts = cleanBoxPoly(b).map(([x, y]) => [x, y]);
  if (idx < 0 || idx >= pts.length) {
    toast('ไม่พบจุดที่เลือก', true);
    return false;
  }
  if (pts.length <= 3) {
    toast('Polygon ต้องมีอย่างน้อย 3 จุด — ลบจุดนี้ไม่ได้', true);
    return false;
  }
  const next = pts.filter((_, i) => i !== idx);
  if (commitEditedPolygon(page, b, next, 'ลบจุดบน Polygon แล้ว — กด "คลีนกล่องนี้" เพื่อคลีนใหม่')) {
    state.selectedVertex = null;
    renderOverlays(page);
    return true;
  }
  return false;
}

function applySelectedCleanBox(page = currentPage(), id = state.selectedCleanId) {
  if (!page || page._maskBusy) return false;
  ensurePageModel(page);
  const b = (page.cleaningBoxes || []).find((x) => x && x.id === id);
  if (!b) return false;
  const g = sanitizeGeometry(b.box, page.width, page.height, 6);
  if (!g) {
    toast('Cleaning Box มีตำแหน่งหรือขนาดไม่ถูกต้อง', true);
    return false;
  }
  boxAssign(b, g);
  // Atomic-ish apply: keep the previous geometry/result so a failed apply can
  // restore it instead of losing the user's earlier result.
  const backup = {
    box: { ...b.box }, polygon: Array.isArray(b.polygon) ? b.polygon.map((p) => [...p]) : null,
    shapeFrac: Array.isArray(b.shapeFrac) ? b.shapeFrac.map((p) => [...p]) : null,
    result: b.result ? { ...b.result } : null,
    approval: b.approval, quality: b.quality,
    status: b.status, reasons: (b.reasons || []).slice(),
    reverted: Boolean(b.reverted), pendingApply: Boolean(b.pendingApply),
  };
  updateCleaningBox(page, b.id, { reverted: false, pendingApply: false, resetResult: true, status: CLEAN_STATUS.PENDING, reasons: [] });
  syncManualCleanBox(page, b);
  page._cleaningLayerKey = null;
  page.cleaningLayer = null;
  ensureCleaningLayer(page);
  drawBase(page);
  const fresh = (page.cleaningBoxes || []).find((x) => x && x.id === id) || b;
  if (fresh.status === CLEAN_STATUS.APPLIED) {
    commitHistory(page);
    renderOverlays(page);
    updateCleanBoxPanel(page);
    renderCleanPanel();
    syncEditorMeta(page);
    toggleButtons();
    updateUndoButtons();
    toast('คลีน Cleaning Box นี้แล้ว');
    return true;
  }
  if (!backup.result && fresh.status === CLEAN_STATUS.PENDING) {
    fresh.pendingApply = true;
    fresh.result = null;
    fresh.reasons = ['no-pixel-change'];
  }
  const failedReason = fresh.reasons && fresh.reasons.length ? fresh.reasons.join(', ') : fresh.status;
  // Roll back to the previous result so a failed apply keeps the old cleaning.
  if (backup.pendingApply && fresh.status === CLEAN_STATUS.BLOCKED) fresh.pendingApply = true;
  if (backup.result) {
    boxAssign(b, backup.box);
    b.polygon = backup.polygon ? backup.polygon.map((p) => [...p]) : null;
    b.shapeFrac = backup.shapeFrac ? backup.shapeFrac.map((p) => [...p]) : null;
    b.result = backup.result;
    b.approval = backup.approval;
    b.quality = backup.quality;
    b.status = backup.status;
    b.reasons = backup.reasons;
    b.reverted = backup.reverted;
    b.pendingApply = backup.pendingApply;
    b._spec = null;
    syncManualCleanBox(page, b);
    page._cleaningLayerKey = null;
    page.cleaningLayer = null;
    drawBase(page);
  }
  commitHistory(page);
  renderOverlays(page);
  updateCleanBoxPanel(page);
  renderCleanPanel();
  syncEditorMeta(page);
  toggleButtons();
  updateUndoButtons();
  if (fresh.status === CLEAN_STATUS.BLOCKED || fresh.status === CLEAN_STATUS.ERROR) {
    toast(cleaningAdvice(failedReason.split(', ')) + (backup.result ? ' · คงผลคลีนเดิมไว้' : ''), true);
    return false;
  }
  toast(`ไม่พบการเปลี่ยนแปลงพิกเซล — ยังไม่ถือว่าคลีนแล้ว${backup.result ? ' (คงผลคลีนเดิมไว้)' : ''}`, true);
  return false;
}

function boxAssign(b, g) {
  b.box.x = g.x;
  b.box.y = g.y;
  b.box.w = g.w;
  b.box.h = g.h;
  b.geometry = b.box;
}

function revertSelectedCleanBox(page = currentPage(), id = state.selectedCleanId) {
  if (!page || page._maskBusy) return false;
  ensurePageModel(page);
  const b = (page.cleaningBoxes || []).find((x) => x && x.id === id);
  if (!b) return false;
  updateCleaningBox(page, b.id, { reverted: true, pendingApply: false, resetResult: true, status: CLEAN_STATUS.PENDING, reasons: ['reverted'] });
  page._cleaningLayerKey = null;
  page.cleaningLayer = null;
  commitCleanChange(page, 'คืนค่า Cleaning Box นี้แล้ว (Cleaning Box อื่นและข้อความไม่เปลี่ยน)');
  return true;
}

function deleteSelectedCleanBox(page = currentPage(), id = state.selectedCleanId) {
  if (!page || page._maskBusy) return false;
  ensurePageModel(page);
  const b = (page.cleaningBoxes || []).find((x) => x && x.id === id);
  if (!b) return false;
  deleteCleaningBox(page, b.id);
  if (state.selectedCleanId === b.id) {
    state.selectedCleanId = null;
    state.polyEdit = false;
  }
  page._cleaningLayerKey = null;
  page.cleaningLayer = null;
  commitCleanChange(page, 'ลบ Cleaning Box แล้ว (ข้อความไม่ถูกลบ)');
  return true;
}

function togglePolyEdit(page = currentPage()) {
  const b = selectedCleanBox(page);
  if (!b) {
    toast('เลือก Cleaning Box ก่อนแก้ Polygon', true);
    return;
  }
  if (b.kind === 'manual') {
    toast('Cleaning Box ชนิดคลีนเองใช้กรอบสี่เหลี่ยม — ลากจุดมุมเพื่อปรับขนาดแทน', true);
    return;
  }
  state.polyEdit = !state.polyEdit;
  state.selectedVertex = null;
  renderOverlays(page);
  updateCleanBoxPanel(page);
  toast(state.polyEdit ? 'ลากจุดมุมเพื่อย้าย · คลิกขอบเพื่อเพิ่มจุด · คลิกจุดแล้วกด "ลบจุดที่เลือก"' : 'ออกจากโหมดแก้ Polygon แล้ว');
}

function resetSelectedCleanPoly(page = currentPage(), id = state.selectedCleanId) {
  if (page?._autoCleanPending) return false;
  const b = (page && page.cleaningBoxes || []).find((x) => x && x.id === id);
  if (!page || !b) return;
  updateCleaningBox(page, b.id, { polygon: null, shapeFrac: null, resetResult: true, reverted: false, pendingApply: true, status: CLEAN_STATUS.PENDING, reasons: ['needs-apply'] });
  state.polyEdit = false;
  page._cleaningLayerKey = null;
  page.cleaningLayer = null;
  commitCleanChange(page, 'รีเซ็ต Polygon ของ Cleaning Box เป็นสี่เหลี่ยมแล้ว');
}

// Preview one Cleaning Box without touching the persistent layer or its result.
function renderCleanPreview(page = currentPage()) {
  const b = selectedCleanBox(page);
  const cv = els.cleanPreviewCanvas;
  if (!page || !b || !cv) {
    toast('เลือก Cleaning Box ก่อนดูตัวอย่าง', true);
    return false;
  }
  const base = artSource(page);
  const orig = getSrcCanvas(page);
  const reviewing = reviewable(page, b);
  const tmp = reviewing ? base : document.createElement('canvas');
  if (!reviewing) tmp.width = page.width;
  if (!reviewing) tmp.height = page.height;
  const spec = cleaningSpecFor(b);
  const temp = { ...spec, box: { ...b.box }, _patch: null, _cleanSafety: null, _cleanSafetyKey: '', _specOwner: 'preview', id: 'preview:' + b.id };
  const safetyPage = { id: page.id, width: page.width, height: page.height, regions: [temp], cleans: [] };
  if (!reviewing) {
    const tctx = tmp.getContext('2d', { willReadFrequently: true });
    tctx.drawImage(base, 0, 0);
    try { cleanRegion(tctx, temp, orig, safetyPage); } catch {}
  }
  const pad = Math.max(8, Math.round(Math.min(b.box.w, b.box.h) * 0.15));
  const x0 = clamp(Math.floor(b.box.x - pad), 0, page.width - 1);
  const y0 = clamp(Math.floor(b.box.y - pad), 0, page.height - 1);
  const x1 = clamp(Math.ceil(b.box.x + b.box.w + pad), 1, page.width);
  const y1 = clamp(Math.ceil(b.box.y + b.box.h + pad), 1, page.height);
  const cw = Math.max(1, x1 - x0);
  const ch = Math.max(1, y1 - y0);
  const scale = Math.min(1, 260 / (cw * 2), 200 / ch);
  cv.width = Math.max(2, Math.round(cw * 2 * scale));
  cv.height = Math.max(1, Math.round(ch * scale));
  const c = cv.getContext('2d');
  const halfW = cv.width / 2;
  c.drawImage(reviewing ? orig : base, x0, y0, cw, ch, 0, 0, halfW, cv.height);
  c.drawImage(tmp, x0, y0, cw, ch, halfW, 0, halfW, cv.height);
  c.fillStyle = '#7c3aed';
  c.fillRect(halfW - 1, 0, 2, cv.height);
  if (els.cleanPreviewWrap) els.cleanPreviewWrap.hidden = false;
  const safety = temp._cleanSafety;
  if (safety && safety.status && safety.status !== 'verified') {
    toast(`ตัวอย่าง: Safety Gate บล็อก Cleaning Box นี้ (${(safety.reasons || []).join(', ')})`, true);
  } else {
    toast(reviewing ? 'ต้นฉบับทางซ้าย · ผลคลีนปัจจุบันทางขวา' : 'ตัวอย่างก่อน/หลังของ Cleaning Box นี้ (ยังไม่บันทึก)');
  }
  return true;
}

function renderOverlays(page) {
  if (!els.overlay) return;
  els.overlay.innerHTML = '';
  els.overlay.classList.toggle('mode-clean', state.editorMode === 'clean');
  els.overlay.classList.toggle('cleaning', state.editorMode === 'clean');
  if (state.showOriginal) {
    updateCleanBoxPanel(page);
    return;
  }
  for (const r of page.regions) {
    if (state.editorMode === 'clean' || !r.visible) continue;
    const emptyEditor = !hasContent(r) && r.source === 'manual' && r.independent;
    if (emptyEditor || canRenderTextBox(page, r)) els.overlay.append(buildBubble(page, r));
  }
  applyOverlayFonts(page);
  // Cleaning boxes are shown and editable only in Cleaning Mode, so the
  // Typesetting Mode can never change them by accident.
  if (state.editorMode !== 'clean') {
    updateCleanBoxPanel(page);
    return;
  }
  ensurePageModel(page);
  const boxes = (page.cleaningBoxes || []).filter((b) => b && b.box
    && !(b.kind === 'region' && b.settings && b.settings.place === 'none'));
  const selBox = boxes.find((b) => b.id === state.selectedCleanId) || null;
  const polyPts = selBox && state.polyEdit ? cleanBoxPoly(selBox) : null;
  if (selBox && polyPts) {
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('class', 'clean-poly-svg');
    svg.setAttribute('viewBox', `0 0 ${page.width} ${page.height}`);
    svg.setAttribute('preserveAspectRatio', 'none');
    const poly = document.createElementNS(NS, 'polygon');
    poly.setAttribute('points', polyPts.map(([x, y]) => `${x},${y}`).join(' '));
    svg.append(poly);
    // Click near the polygon edge adds a new vertex at the nearest edge point.
    svg.addEventListener('pointerdown', (e) => {
      if (e.button !== undefined && e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      const rect = els.overlay.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const px = (e.clientX - rect.left) / rect.width * page.width;
      const py = (e.clientY - rect.top) / rect.height * page.height;
      addSelectedPolyVertex(page, [px, py]);
    });
    els.overlay.append(svg);
  }
  for (const b of boxes) {
    const el = document.createElement('div');
    el.className = `clean-box status-${b.status || 'pending'}${b.id === state.selectedCleanId ? ' sel' : ''}${b.reverted ? ' reverted' : ''}`;
    el.dataset.id = b.id;
    el.dataset.status = b.status || 'pending';
    el.style.left = (b.box.x / page.width * 100) + '%';
    el.style.top = (b.box.y / page.height * 100) + '%';
    el.style.width = (b.box.w / page.width * 100) + '%';
    el.style.height = (b.box.h / page.height * 100) + '%';

    const badge = document.createElement('span');
    badge.className = 'clean-badge';
    badge.textContent = 'Cleaning Box — ' + reviewLabel(page, b);
    badge.title = Array.isArray(b.reasons) && b.reasons.length ? b.reasons.join(', ') : '';

    const move = document.createElement('div');
    move.className = 'clean-move';
    move.textContent = '⠿ ย้าย';
    move.title = 'ลากเพื่อย้าย Cleaning Box';
    move.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      if (state.selectedCleanId !== b.id) selectCleanBox(b.id);
      startCleanBoxDrag(e, page, b, el, 'move');
    });

    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'clean-del';
    del.textContent = '×';
    del.title = 'ลบ Cleaning Box นี้ (ไม่ลบข้อความ)';
    del.addEventListener('click', (e) => {
      e.stopPropagation();
      deleteSelectedCleanBox(page, b.id);
    });

    el.append(badge, move, del);
    for (const c of ['nw', 'ne', 'sw', 'se']) {
      const h = document.createElement('div');
      h.className = 'clean-handle h-' + c;
      h.title = 'ลากเพื่อปรับขนาด Cleaning Box';
      h.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        if (state.selectedCleanId !== b.id) selectCleanBox(b.id);
        startCleanBoxDrag(e, page, b, el, 'resize-' + c);
      });
      el.append(h);
    }
    if (polyPts && b.id === state.selectedCleanId) {
      polyPts.forEach(([px, py], i) => {
        const v = document.createElement('div');
        v.className = 'poly-vertex' + (state.selectedVertex === i ? ' sel' : '');
        v.dataset.index = String(i);
        // Vertex positions are relative to the Cleaning Box element.
        v.style.left = (((px - b.box.x) / Math.max(1, b.box.w)) * 100) + '%';
        v.style.top = (((py - b.box.y) / Math.max(1, b.box.h)) * 100) + '%';
        v.title = 'ลากเพื่อย้ายจุด · คลิกเพื่อเลือกจุดนี้';
        v.addEventListener('pointerdown', (e) => {
          e.stopPropagation();
          if (e.button !== undefined && e.button !== 0) return;
          state.selectedVertex = i;
          els.overlay.querySelectorAll('.poly-vertex').forEach((n) => n.classList.toggle('sel', n === v));
          updateCleanBoxPanel(page);
          startPolyDrag(e, page, b, v, i);
        });
        el.append(v);
      });
    }
    el.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      // In polygon edit mode a click near a polygon edge adds a vertex there.
      // The SVG edge layer sits behind the selected box, so the box handles it.
      if (state.polyEdit && state.selectedCleanId === b.id && e.button === 0) {
        const rect = els.overlay.getBoundingClientRect();
        if (rect.width && rect.height) {
          const px = (e.clientX - rect.left) / rect.width * page.width;
          const py = (e.clientY - rect.top) / rect.height * page.height;
          if (addSelectedPolyVertex(page, [px, py])) return;
        }
      }
      if (state.selectedCleanId !== b.id) selectCleanBox(b.id);
    });
    els.overlay.append(el);
  }
  updateCleanBoxPanel(page);
}

function removeRegion(page, region) {
  // Deleting a Text Box removes only the text region/TextBox. The linked
  // CleaningBox and its result stay intact (Phase 5.0.18).
  page.regions = page.regions.filter((r) => r.id !== region.id);
  page.textBoxes = (page.textBoxes || []).filter((t) => t && t.legacyRegionId !== region.id && t.id !== region.id);
  if (state.selectedId === region.id) state.selectedId = null;
  commitHistory(page);
  drawBase(page);
  renderOverlays(page);
  renderBubbleList(page);
  syncEditorMeta(page);
  toggleButtons();
}

function selectBubble(id, focusText = false) {
  // Make sure the page that owns this bubble is the active page, so the side
  // panel (which reflects the current page) jumps to the right bubble.
  const ownerPage = state.pages.find((p) => Array.isArray(p.regions) && p.regions.some((r) => r.id === id));
  if (ownerPage && state.currentId !== ownerPage.id) {
    selectPage(ownerPage.id, false);
  }
  const page = currentPage();
  if (!page) return;
  if (state.pickColor) stopPickColor();
  if (state.cleanMode) stopCleanMode();
  if (state.pickTextMode) stopPickTextMode();
  state.selectedId = id;
  state.selectedCleanId = null;
  state.polyEdit = false;
  lastSel = null;
  els.overlay.querySelectorAll('.bubble').forEach((b) => b.classList.toggle('sel', b.dataset.id === id));
  els.bubbleList.querySelectorAll('.bl-item').forEach((b) => b.classList.toggle('active', b.dataset.id === id));
  // Jump the side panel list to the chosen bubble immediately.
  const listItem = els.bubbleList.querySelector(`.bl-item[data-id="${id}"]`);
  if (listItem) listItem.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  const picked = page.regions.find((r) => r.id === id);
  if (picked) {
    els.styleTextColor.value = picked.color;
    els.styleTextHex.textContent = picked.color.toUpperCase();
    els.styleBoxColor.value = picked.fill;
    els.styleBoxHex.textContent = picked.fill.toUpperCase();
    const fv = clamp(Number(picked.fontSize) || state.style.fontSize || 14, AUTO_FIT_LIMITS.MIN_PX, AUTO_FIT_LIMITS.MAX_PX);
    els.styleFont.value = String(fv);
    els.styleFontVal.textContent = fv + 'px';
    const ov = clamp(Number(picked.opacity != null ? picked.opacity : state.style.opacity) || 0, 0, 100);
    els.styleOpacity.value = String(ov);
    els.styleOpacityVal.textContent = ov + '%';
  }
  updateBubbleTools(page);
  const pickedEl = picked ? els.overlay.querySelector(`.bubble[data-id="${id}"]`) : null;
  if (picked && pickedEl) applyFontSize(page, picked, pickedEl);
  // Show the bubble list tab when a bubble is picked from the page.
  if (state.activeTab !== 'boxes') setTab('boxes');
  if (!focusText) return;
  const el = els.overlay.querySelector(`.bubble[data-id="${id}"]`);
  if (!el) return;
  el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'smooth' });
  const t = el.querySelector('.bubble-edit');
  if (t) t.focus();
}

/* =========================================================
   UI rendering
   ========================================================= */

function syncEditorMeta(page) {
  if (!page || page.id !== state.currentId) return;
  if (!els.chapterTitle) return;
  const project = currentProject();
  const chapter = currentChapter();
  els.chapterTitle.textContent = [project?.name, chapter?.name].filter(Boolean).join(' › ') + ' · ' + page.name;
  els.chapterTitle.title = els.chapterTitle.textContent;
  const label = statusText(page);
  els.retranslateLabel.textContent = page.regions.length ? 'แปลหน้านี้ใหม่' : 'แปลเฉพาะหน้านี้';
  els.retranslateBtn.title = label;
  const busy = page.status === 'translating';
  els.retranslateBtn.disabled = busy;
  els.addBoxBtn.disabled = busy;
  if (els.cleanToolBtn) els.cleanToolBtn.disabled = busy;
  if (els.cleanBubbleBtn) els.cleanBubbleBtn.disabled = busy;
  if (els.pickTextBtn) els.pickTextBtn.disabled = busy;
  if (els.mergeNextBtn) {
    const pidx = state.pages.indexOf(page);
    els.mergeNextBtn.disabled = busy || pidx < 0 || pidx >= state.pages.length - 1;
  }
  const canExport = !busy && pageHasOutput(page);
  const anyExportable = state.pages.some(pageHasOutput);
  els.downloadPageBtn.disabled = !page && !anyExportable;
  els.exportPngBtn.disabled = !canExport;
  els.boxTabCount.textContent = String(page.regions.filter((r) => r.visible).length);
  els.pageCount.textContent = String(state.pages.length);
}

function statusShort(page) {
  if (page.status === 'translating') return page.progress || 'กำลังแปล...';
  if (page.status === 'done') return `${page.regions.length} บับเบิ้ล`;
  if (page.status === 'error') return 'ผิดพลาด';
  return 'รอแปล';
}

function renderBubbleList(page) {
  if (!els.bubbleList) return;
  els.bubbleList.innerHTML = '';
  if (!page) return;
  const list = page.regions.filter((r) => r.visible);
  if (!list.length) {
    const e = document.createElement('div');
    e.className = 'bl-empty';
    e.textContent = page.status === 'translating'
      ? 'กำลังแปล...'
      : 'ยังไม่มีกล่องในหน้านี้ กด "แปลเฉพาะหน้านี้" หรือ "เพิ่มกล่อง"';
    els.bubbleList.append(e);
    updateBubbleTools(page);
    return;
  }
  list.forEach((r, i) => {
    const item = document.createElement('div');
    item.className = 'bl-item' + (r.id === state.selectedId ? ' active' : '');
    item.dataset.id = r.id;

    const head = document.createElement('div');
    head.className = 'bl-head';
    const tag = document.createElement('span');
    tag.className = 'bl-tag';
    tag.textContent = `บับเบิ้ล #${i + 1}`;
    const icons = document.createElement('span');
    icons.className = 'bl-icons';
    const locate = document.createElement('button');
    locate.type = 'button';
    locate.className = 'bl-icon-btn';
    locate.title = 'ไปที่บับเบิ้ลนี้ในรูป';
    locate.innerHTML = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 2v14a2 2 0 002 2h14"/><path d="M18 22V8a2 2 0 00-2-2H2"/></svg>';
    locate.addEventListener('click', (e) => {
      e.stopPropagation();
      selectBubble(r.id, true);
    });
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'bl-icon-btn bl-del';
    del.title = 'ลบกล่องนี้ (คืนข้อความเดิม)';
    del.innerHTML = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6"/></svg>';
    del.addEventListener('click', (e) => {
      e.stopPropagation();
      removeRegion(page, r);
    });
    icons.append(locate, del);
    head.append(tag, icons);

    const origField = document.createElement('label');
    origField.className = 'bl-field';
    origField.append('ข้อความต้นฉบับ:');
    const origInput = document.createElement('textarea');
    origInput.className = 'bl-orig-input';
    origInput.rows = 2;
    origInput.placeholder = 'ข้อความในภาพ';
    origInput.value = r.original || '';
    origInput.addEventListener('focus', () => selectBubble(r.id));
    origInput.addEventListener('input', () => { r.original = origInput.value; scheduleHistory(page); });
    origField.append(origInput);

    const textField = document.createElement('label');
    textField.className = 'bl-field';
    textField.append('ข้อความแปล:');
    const textInput = document.createElement('textarea');
    textInput.className = 'bl-text-input';
    textInput.rows = 2;
    textInput.placeholder = 'ข้อความแปล';
    textInput.value = r.translation || '';
    textInput.addEventListener('focus', () => selectBubble(r.id));
    textInput.addEventListener('input', () => {
      // Keep the bubble on the page in sync with the sidebar text box.
      lastSel = null;
      r.translation = textInput.value;
      // Editing the full text in the sidebar replaces the styled blocks with
      // one plain block in the bubble style.
      if (Array.isArray(r.parts) && r.parts.length) r.parts = null;
      scheduleHistory(page);
      const el = els.overlay.querySelector(`.bubble[data-id="${r.id}"]`);
      if (!el && canRenderTextBox(page, r) && state.editorMode === 'text') renderOverlays(page);
      if (el) {
        const t = el.querySelector('.bubble-edit');
        if (t) {
          delete t.dataset.parts;
          t.textContent = textInput.value;
          t.contentEditable = supportsPlainText ? 'plaintext-only' : 'true';
          applyFontSize(page, r, el);
        }
        drawBase(page);
      }
      syncEditorMeta(page);
      toggleButtons();
    });
    textField.append(textInput);

    const placeField = document.createElement('label');
    placeField.className = 'bl-field';
    placeField.append('การวางคำแปล:');
    const placeSel = document.createElement('select');
    placeSel.className = 'bl-place';
    [
      ['auto', 'อัตโนมัติ (ลบข้อความเดิมในบอลลูน)'],
      ['shape', 'ลบข้อความเดิมตามรูปบอลลูน'],
      ['box', 'แผ่นทึบทับทั้งกล่อง'],
      ['none', 'ไม่ทับ (คงภาพต้นฉบับ)'],
    ].forEach(([v, label]) => {
      const o = document.createElement('option');
      o.value = v;
      o.textContent = label;
      placeSel.append(o);
    });
    placeSel.value = r.place || 'auto';
    placeSel.addEventListener('focus', () => selectBubble(r.id));
    placeSel.addEventListener('change', () => {
      r.place = placeSel.value;
      drawBase(page);
      renderOverlays(page);
      commitHistory(page);
    });
    placeField.append(placeSel);

    item.append(head, origField, textField, placeField);
    draftControls(page, r, item);
    item.addEventListener('click', (e) => {
      if (e.target.closest('textarea, select, button, details')) return;
      selectBubble(r.id, true);
    });
    els.bubbleList.append(item);
  });
  updateBubbleTools(page);
}

function selectedRegion(page) {
  if (!page || !state.selectedId) return null;
  return page.regions.find((r) => r.id === state.selectedId) || null;
}

function updateBubbleTools(page) {
  const r = selectedRegion(page);
  if (!r) {
    els.bubbleTools.hidden = true;
    if (els.textOverflowWarn) els.textOverflowWarn.hidden = true;
    const ov = clamp(Number(state.style.opacity) || 0, 0, 100);
    els.styleOpacity.value = String(ov);
    els.styleOpacityVal.textContent = ov + '%';
    return;
  }
  els.bubbleTools.hidden = false;
  const idx = page.regions.filter((x) => x.visible).indexOf(r);
  els.btTitle.textContent = idx >= 0 ? `#${idx + 1}` : '';
  if (els.bubbleShape) els.bubbleShape.value = r.shapeStyle || 'auto';
  if (els.bubbleFont) els.bubbleFont.value = r.fontPick || '';
  els.rotRange.value = String(Number(r.rot) || 0);
  els.skewXRange.value = String(Number(r.skewX) || 0);
  els.skewYRange.value = String(Number(r.skewY) || 0);
  els.rotVal.textContent = `${Number(r.rot) || 0}°`;
  els.skewXVal.textContent = `${Number(r.skewX) || 0}°`;
  els.skewYVal.textContent = `${Number(r.skewY) || 0}°`;
  if (els.angleRange) {
    const angle = regionTextAngle(r);
    const sizePct = Math.round(clamp(Number(r.size) || 1, 0.4, 2) * 100);
    const { fx, fy } = regionTextOffsetFrac(r);
    els.angleRange.value = String(angle);
    els.angleVal.textContent = `${angle}°`;
    els.sizeRange.value = String(sizePct);
    els.sizeVal.textContent = `${sizePct}%`;
    els.offXRange.value = String(Math.round(fx * 100));
    els.offXVal.textContent = String(Math.round(fx * 100));
    els.offYRange.value = String(Math.round(fy * 100));
    els.offYVal.textContent = String(Math.round(fy * 100));
  }
  els.bubbleImgBtn.textContent = r.image ? 'เปลี่ยนรูป' : '＋ ใส่รูปในกล่อง';
  els.bubbleImgClearBtn.hidden = !r.image;
  // Font size and alignment show the stored value only; they never change it.
  if (els.bubbleFontSize) {
    const fsz = clamp(Number(r.fontSize) || state.style.fontSize || 14, AUTO_FIT_LIMITS.MIN_PX, AUTO_FIT_LIMITS.MAX_PX);
    els.bubbleFontSize.value = String(fsz);
    if (els.bubbleFontSizeVal) els.bubbleFontSizeVal.textContent = fsz + 'px';
  }
  if (els.bubbleAlign) {
    els.bubbleAlign.value = r.align === 'left' || r.align === 'right' ? r.align : 'center';
  }
  if (els.bubbleWrap) els.bubbleWrap.value = wrapModeFor(r);
  if (els.bubbleLineHeight) {
    const lh = lineHeightFor(r);
    els.bubbleLineHeight.value = String(lh);
    if (els.bubbleLineHeightVal) els.bubbleLineHeightVal.textContent = String(Math.round(lh * 100) / 100);
  }
  if (els.bubbleAutoFit) els.bubbleAutoFit.checked = Boolean(r.autoFit);
}

function updateBubbleVisual(page, r) {
  const el = els.overlay.querySelector(`.bubble[data-id="${r.id}"]`);
  if (!el) return;
  positionBubble(page, r, el);
  el.querySelectorAll('.bubble-edit, .bubble-img').forEach((n) => {
    n.style.transform = textTransform(r);
  });
  applyFontSize(page, r, el);
}

function toggleButtons() {
  if (!els.translateAllBtn) return;
  const pages = state.pages;
  const anyToTranslate = pages.some((p) => p.status === 'idle' || p.status === 'error');
  els.translateAllBtn.disabled = state.translatingAll || !pages.length || !anyToTranslate;
  els.translateAllLabel.textContent = state.translatingAll ? 'กำลังแปล...' : 'แปลทั้งตอน';
  const hasOut = pageHasOutput;
  els.downloadAllBtn.disabled = state.translatingAll || !pages.some(hasOut);
  els.exportLongBtn.disabled = els.downloadAllBtn.disabled
    || !(currentChapter()?.pages || []).some(hasOut);
}

function applyZoom() {
  els.stage.style.width = Math.round(state.zoom * 100) + '%';
  els.zoomLabel.textContent = Math.round(state.zoom * 100) + '%';
  applyOverlayFonts(currentPage());
}

function setZoom(z) {
  state.zoom = clamp(Math.round(z * 100) / 100, 0.4, 3);
  applyZoom();
}

function setTab(name) {
  state.activeTab = name;
  els.tabs.forEach((t) => t.classList.toggle('active', t.dataset.tab === name));
  els.panes.forEach((p) => { p.hidden = p.dataset.pane !== name; });
  if (name === 'glossary') renderGlossary();
  if (name === 'memory') renderMemory();
}

/* =========================================================
   Glossary / project memory (proper nouns saved while translating)
   ========================================================= */

function currentGlossary() {
  const project = currentProject();
  if (!project) return [];
  if (!Array.isArray(project.glossary)) project.glossary = [];
  return project.glossary;
}

function termTranslation(term) {
  if (!term || !term.translations) return '';
  return term.translations[state.lang] || Object.values(term.translations).find(Boolean) || '';
}

function memoryForLang(lang) {
  return currentGlossary()
    .map((t) => ({ source: t.source, translation: t.translations?.[lang] || '', type: t.type || 'other' }))
    .filter((t) => t.translation);
}

function mergeTerms(list, lang) {
  const glossary = currentGlossary();
  if (!Array.isArray(list)) return 0;
  let added = 0;
  for (const t of list) {
    const source = String(t?.source || '').trim();
    const translation = String(t?.translation || '').trim();
    if (!source || !translation) continue;
    const type = TERM_TYPES[t?.type] ? t.type : 'other';
    const key = source.toLowerCase();
    const existing = glossary.find((g) => g.source.toLowerCase() === key);
    if (existing) {
      if (!existing.translations) existing.translations = {};
      existing.translations[lang] = translation;
      if (existing.type === 'other' && type !== 'other') existing.type = type;
    } else {
      glossary.push({ id: uid(), source, translations: { [lang]: translation }, type });
      added++;
    }
  }
  return added;
}

function addTerm(source, target, type) {
  const glossary = currentGlossary();
  const key = source.toLowerCase();
  const existing = glossary.find((g) => g.source.toLowerCase() === key);
  if (existing) {
    if (!existing.translations) existing.translations = {};
    existing.translations[state.lang] = target;
    existing.type = type;
  } else {
    glossary.push({ id: uid(), source, translations: { [state.lang]: target }, type });
  }
}

function renderMemory() {
  const glossary = currentGlossary();
  els.memCount.textContent = `${glossary.length} คำ`;
  els.memEmpty.hidden = glossary.length > 0;
  els.memStats.innerHTML = '';
  const counts = {};
  glossary.forEach((t) => { const k = TERM_TYPES[t.type] ? t.type : 'other'; counts[k] = (counts[k] || 0) + 1; });
  Object.entries(counts).forEach(([type, n]) => {
    const span = document.createElement('span');
    span.className = 'mem-stat';
    span.textContent = `${TERM_TYPES[type]} ${n}`;
    els.memStats.append(span);
  });
  els.clearMemoryBtn.disabled = glossary.length === 0;
}

function renderGlossary() {
  const q = (els.termSearch.value || '').trim().toLowerCase();
  const list = currentGlossary().filter((t) => !q
    || t.source.toLowerCase().includes(q)
    || termTranslation(t).toLowerCase().includes(q));
  els.glossaryList.innerHTML = '';
  if (!list.length) {
    const e = document.createElement('div');
    e.className = 'bl-empty';
    e.textContent = q
      ? 'ไม่พบคำศัพท์ที่ค้นหา'
      : 'ยังไม่มีคำศัพท์ ระบบจะเก็บคำเฉพาะให้อัตโนมัติเมื่อแปล หรือกด "＋ เพิ่มคำศัพท์ใหม่"';
    els.glossaryList.append(e);
    return;
  }
  list.forEach((t) => {
    const item = document.createElement('div');
    item.className = 'bl-item';
    item.dataset.id = t.id;

    const head = document.createElement('div');
    head.className = 'bl-head';
    const tag = document.createElement('span');
    tag.className = 'bl-tag';
    tag.textContent = TERM_TYPES[t.type] || TERM_TYPES.other;
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'icon-btn';
    del.textContent = '×';
    del.title = 'ลบคำศัพท์นี้';
    del.addEventListener('click', (e) => {
      e.stopPropagation();
      const project = currentProject();
      if (!project) return;
      project.glossary = currentGlossary().filter((g) => g.id !== t.id);
      renderGlossary();
      renderMemory();
    });
    head.append(tag, del);

    const src = document.createElement('div');
    src.className = 'bl-source';
    const sName = document.createElement('span');
    sName.textContent = 'Original: ' + t.source;
    sName.title = t.source;
    src.append(sName);

    const text = document.createElement('div');
    text.className = 'bl-text';
    text.textContent = termTranslation(t) || '—';

    item.append(head, src, text);
    els.glossaryList.append(item);
  });
}

// Each page of the chapter is one sheet inside the single scrolling stage,
// stacked edge to edge with no gap (like a webtoon). The sheet you click is
// the page you edit; its bubbles sit in an overlay on top of its canvas.
const pageViews = new Map();

function ensureStage() {
  const ids = new Set(state.pages.map((p) => p.id));
  for (const [id, v] of [...pageViews]) {
    if (!ids.has(id)) {
      v.wrap.remove();
      v.canvas.width=0;
      v.canvas.height=0;
      pageViews.delete(id);
    }
  }
  for (const page of state.pages) {
    if (pageViews.has(page.id)) continue;
    const wrap = document.createElement('div');
    wrap.className = 'page-sheet';
    wrap.dataset.id = page.id;
    wrap.title = page.name;
    const canvas = document.createElement('canvas');
    canvas.width = page.width;
    canvas.height = page.height;
    const overlay = document.createElement('div');
    overlay.className = 'overlay';
    wrap.append(canvas, overlay);
    // Click a page to open it for editing. The scroll position stays the same.
    wrap.addEventListener('click', (e) => {
      const bubbleId = e.target && e.target.closest ? e.target.closest('.bubble')?.dataset?.id : null;
      if (state.pickColor) return;
      if (state.currentId !== page.id) {
        selectPage(page.id, false);
        if (bubbleId) selectBubble(bubbleId);
        return;
      }
      if (bubbleId) selectBubble(bubbleId);
    });
    overlay.addEventListener('click', onOverlayClick, true);
    overlay.addEventListener('pointerdown', (e) => {
      if (state.currentId !== page.id) return;
      if (state.cleanMode) startCleanDrag(e, page, overlay);
      else if (state.pickTextMode) startPickTextDrag(e, page, overlay);
    });
    const v = { wrap, canvas, overlay };
    pageViews.set(page.id, v);
    els.stage.append(wrap);
  }
}

function viewFor(page) {
  return page ? pageViews.get(page.id) || null : null;
}

// Paint one page the same way the PNG export does (cleaned art + translated text).
function paintSheet(page, canvas) {
  const view=pageViews.get(page.id);
  if (view?.canvas===canvas) {
    view.baseSource=null;
    view.baseHadForeign=false;
  }
  const ctx=canvas.getContext('2d');
  ctx.clearRect(0,0,canvas.width,canvas.height);
  if (state.showOriginal) {
    ctx.drawImage(page.img,0,0);
    return;
  }
  paintPage(ctx,page);
}

// Redraw one page in the stage after its content changed.
function refreshSheet(page) {
  const v = viewFor(page);
  if (!v) return;
  if (page.id === state.currentId) drawBase(page);
  else paintSheet(page, v.canvas);
}

function renderEditor(previousPageId = null) {
  const page = currentPage();
  const has = Boolean(page);
  els.emptyState.hidden = has;
  els.editor.hidden = !has;
  els.pageCount.textContent = String(state.pages.length);
  ensureStage();
  if (!has) {
    showBoundary(null,null);
    const project = currentProject();
    const chapter = currentChapter();
    els.chapterTitle.textContent = chapter ? chapter.name : (project ? project.name : 'ตอนที่ 1');
    els.chapterTitle.title = els.chapterTitle.textContent;
    els.boxTabCount.textContent = '0';
    if (els.cleanToolBtn) els.cleanToolBtn.disabled = true;
    if (els.cleanBubbleBtn) els.cleanBubbleBtn.disabled = true;
    if (els.pickTextBtn) els.pickTextBtn.disabled = true;
    if (els.mergeNextBtn) els.mergeNextBtn.disabled = true;
    renderBubbleList(null);
    renderCleanPanel();
    updateUndoButtons();
    return;
  }

  els.showOriginal.checked = state.showOriginal;
  for (const p of state.pages) {
    const v = viewFor(p);
    if (!v) continue;
    const active = p.id === state.currentId;
    if (previousPageId && !active && p.id !== previousPageId && v.hasPainted) continue;
    v.wrap.classList.toggle('active', active);
    v.hasPainted=true;
    if (active) {
      els.canvas = v.canvas;
      els.overlay = v.overlay;
      drawBase(p);
    } else {
      v.overlay.innerHTML = '';
      v.overlay.classList.remove('picking', 'cleaning', 'textpicking');
      paintSheet(p, v.canvas);
    }
  }
  renderOverlays(page);
  syncEditorMeta(page);
  renderBubbleList(page);
  renderCleanPanel();
  updateModeButtons();
  updateCleanBoxPanel(page);
  updateUndoButtons();
  applyZoom();
}

function renderAll() {
  renderEditor();
  toggleButtons();
}

function selectPage(id, scroll = true) {
  const previousPageId = state.currentId;
  const changed = previousPageId !== id;
  const keepOtherSheets = changed && !state.showOriginal;
  state.selectedCleanId = null;
  state.polyEdit = false;
  lastSel = null;
  state.currentId = id;
  state.showOriginal = false;
  state.selectedId = null;
  if (state.pickColor) stopPickColor();
  renderEditor(keepOtherSheets ? previousPageId : null);
  toggleButtons();
  const v = viewFor(currentPage());
  if (!v) return;
  if (scroll) v.wrap.scrollIntoView({ block: 'start' });
  else if (changed) v.wrap.scrollIntoView({ block: 'nearest' });
}

function removePage(id) {
  const idx = state.pages.findIndex((p) => p.id === id);
  if (idx < 0) return;
  const [page] = state.pages.splice(idx, 1);
  if (page) URL.revokeObjectURL(page.src);
  if (state.currentId === id) {
    const next = state.pages[idx] || state.pages[idx - 1] || null;
    state.currentId = next ? next.id : null;
    state.showOriginal = false;
    state.selectedId = null;
  }
  renderAll();
}

// "รวมกับหน้าถัดไป": join this page and the next page into one long page, so a
// bubble that is split across the page seam becomes one continuous picture.
function mergeNextPage(page) {
  if (!page) return;
  const idx = state.pages.indexOf(page);
  if (idx < 0 || idx >= state.pages.length - 1) {
    toast('ไม่มีหน้าถัดไปให้รวม', true);
    return;
  }
  if (page.status === 'translating' || page._maskBusy) return;
  const next = state.pages[idx + 1];
  if (next._maskBusy) return;
  if (next.status === 'translating') {
    toast('หน้าถัดไปกำลังแปลอยู่ รอสักครู่แล้วลองใหม่', true);
    return;
  }
  const W = Math.max(page.width, next.width);
  const H = page.height + next.height;
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const ctx = cv.getContext('2d');
  const dx1 = Math.round((W - page.width) / 2);
  const dx2 = Math.round((W - next.width) / 2);
  ctx.drawImage(page.img, dx1, 0);
  ctx.drawImage(next.img, dx2, page.height);
  const shiftRegion = (r, dx, dy) => {
    if (!dx && !dy) return;
    r.box.x += dx;
    r.box.y += dy;
    if (r.ocrBox) r.ocrBox = { ...r.ocrBox, x: r.ocrBox.x + dx, y: r.ocrBox.y + dy };
    if (Array.isArray(r.shape)) r.shape = r.shape.map(([x, y]) => [x + dx, y + dy]);
    if (r._patch && r._patch.box) {
      r._patch.box.x += dx;
      r._patch.box.y += dy;
    }
  };
  for (const r of page.regions) shiftRegion(r, dx1, 0);
  for (const r of next.regions) shiftRegion(r, dx2, page.height);
  for (const c of page.cleans || []) c.box.x += dx1;
  for (const c of next.cleans || []) {
    c.box.x += dx2;
    c.box.y += page.height;
  }
  ensurePageModel(page);
  ensurePageModel(next);
  page.regions = [...page.regions, ...next.regions];
  page.cleans = [...(page.cleans || []), ...(next.cleans || [])];
  // Migrate before concatenation to avoid duplicate associations.
  for (const r of page.regions) if (r.source === 'ocr') r.draftPageId = page.id;
  page._migratedRegionIds = new Set(page.regions.map(r => r.id));
  page._migratedCleanIds = new Set(page.cleans.map(c => c.id));
  page.textHistory = { undo: [], redo: [], limit: 40 };
  page.cleaningHistory = { undo: [], redo: [], limit: 25 };
  const shiftCleanBox = (b, dx, dy) => {
    const box = { x: b.box.x + dx, y: b.box.y + dy, w: b.box.w, h: b.box.h };
    const nb = {
      ...b,
      geometry: box,
      box,
      polygon: Array.isArray(b.polygon) ? b.polygon.map(([x, y]) => [x + dx, y + dy]) : null,
      shapeFrac: b.shapeFrac,
      settings: { ...b.settings },
      reasons: [],
      result: null,
      status: CLEAN_STATUS.PENDING,
    };
    nb.approval = null;
    nb.quality = QUALITY.STALE;
    nb.pendingApply = true;
    delete nb._spec;
    return nb;
  };
  page.cleaningBoxes = [
    ...(page.cleaningBoxes || []).map((b) => shiftCleanBox(b, dx1, 0)),
    ...(next.cleaningBoxes || []).map((b) => shiftCleanBox(b, dx2, page.height)),
  ];
  const shiftTextBox = (t, dx, dy) => {
    const box = { x: t.box.x + dx, y: t.box.y + dy, w: t.box.w, h: t.box.h };
    return { ...t, geometry: box, box, style: { ...t.style } };
  };
  page.textBoxes = [
    ...(page.textBoxes || []).map((t) => shiftTextBox(t, dx1, 0)),
    ...(next.textBoxes || []).map((t) => shiftTextBox(t, dx2, page.height)),
  ];
  const hadContent = page.regions.length > 0 || page.cleans.length > 0;
  // Manual mask cleaning result follows the merged artwork too.
  if (page.imgClean || next.imgClean) {
    const cc = document.createElement('canvas');
    cc.width = W;
    cc.height = H;
    const cctx = cc.getContext('2d');
    cctx.drawImage(page.imgClean || page.img, dx1, 0);
    cctx.drawImage(next.imgClean || next.img, dx2, page.height);
    page.imgClean = cc;
    page.cleanHistory = [];
    page._imgCleanRev = (page._imgCleanRev || 0) + 1;
  }
  page._cleaningLayerKey = null;
  page.cleaningLayer = null;
  page._lastCleanSnapKey = null;
  page._lastTextKey = null;
  page.originalImage = page.img = cv;
  page.width = W;
  page.height = H;
  page._src = null;
  page.status = hadContent ? 'done' : 'idle';
  page.error = null;
  page.progress = '';
  page.name = `${page.name}+${next.name}`;
  state.pages.splice(idx + 1, 1);
  URL.revokeObjectURL(next.src);
  URL.revokeObjectURL(page.src);
  page.src = '';
  // Rebuild this page's sheet with the new size.
  const oldView = pageViews.get(page.id);
  if (oldView) {
    oldView.wrap.remove();
    oldView.canvas.width=0;
    oldView.canvas.height=0;
    pageViews.delete(page.id);
  }
  state.currentId = page.id;
  state.selectedId = null;
  state.showOriginal = false;
  commitHistory(page);
  renderAll();
  toast(`รวมกับหน้า "${next.name}" แล้ว (เหลือ ${state.pages.length} หน้า)`);
}

/* =========================================================
   Adding pages
   ========================================================= */

async function loadFiles(fileList) {
  const files = [...fileList].filter((f) => /^image\/(png|jpeg|webp)$/i.test(f.type) || /\.(png|jpe?g|webp)$/i.test(f.name));
  if (!files.length) {
    toast('รองรับเฉพาะไฟล์ JPG, PNG และ WebP', true);
    return;
  }
  let firstId = null;
  for (const file of files) {
    let url = null;
    let img = null;
    try {
      url = URL.createObjectURL(file);
      img = await loadImage(url);
    } catch {
      if (url) URL.revokeObjectURL(url);
      toast(`เปิดไฟล์ ${file.name} ไม่ได้`, true);
      continue;
    }
    const page = {
      id: uid(),
      name: file.name.replace(/\.[^.]+$/, '') || 'page',
      src: url,
      img,
      width: img.naturalWidth,
      height: img.naturalHeight,
      regions: [],
      cleans: [],
      originalImage: img,
      cleaningLayer: null,
      cleaningBoxes: [],
      textBoxes: [],
      cleaningHistory: { undo: [], redo: [], limit: 25 },
      textHistory: { undo: [], redo: [], limit: 40 },
      status: 'idle',
      error: null,
      progress: '',
    };
    ensurePageModel(page);
    state.pages.push(page);
    commitHistory(page);
    if (!firstId) firstId = page.id;
  }
  if (firstId) {
    selectPage(firstId);
    toast(`เพิ่มแล้ว ${files.length} หน้า`);
  } else {
    renderAll();
  }
}

/* =========================================================
   Translation
   ========================================================= */

// The verified pixel interior is read-only evidence for layout. The rectangles
// found here are never fed back into the cleaning engine.
function interiorTextBox(g, bubbleBox) {
  const heights = new Uint32Array(g.w);
  const stack = new Int32Array(g.w);
  let best = null;
  let bestArea = 0;
  for (let y = 0; y < g.h; y++) {
    let depth = 0;
    for (let x = 0; x <= g.w; x++) {
      if (x < g.w) heights[x] = g.safe[y * g.w + x] ? heights[x] + 1 : 0;
      const height = x < g.w ? heights[x] : 0;
      while (depth && heights[stack[depth - 1]] > height) {
        const h = heights[stack[--depth]];
        const left = depth ? stack[depth - 1] + 1 : 0;
        const w = x - left;
        // Prefer a horizontal text area over a tall, narrow tail.
        const usableH = Math.min(w, h);
        if (w * usableH <= bestArea) continue;
        bestArea = w * usableH;
        best = { x: g.x + left, y: g.y + y + 1 - h + (h - usableH) / 2, w, h: usableH };
      }
      if (x < g.w) stack[depth++] = x;
    }
  }
  if (!best) return null;
  const pad = Math.max(2, Math.min(best.w, best.h) * 0.05);
  // Keep proportional breathing room even when the pixel guard uses its
  // maximum fixed-radius protection on a high-resolution image.
  const w = Math.min(best.w - 2 * pad, bubbleBox.w * 0.8);
  const h = Math.min(best.h - 2 * pad, bubbleBox.h * 0.8);
  return { x: best.x + (best.w - w) / 2, y: best.y + (best.h - h) / 2, w, h };
}

function initializeOcrTypography(page, r, cleaningBox) {
  if (!r.translation?.trim() || r.fontSize != null || geometryNeedsReview(r)) return;
  const dialogue = !['sfx', 'sign'].includes(r.kind) && !r.glow;
  if (dialogue) {
    r.angle = 0;
    r.offset = [500, 500];
    r.align = 'center';
  }
  let interior = null;
  if (dialogue && cleaningBox?.polygon) {
    const g = inspectBox(page, cleaningBox);
    if (g.status === 'verified') interior = interiorTextBox(g, cleaningBox.box);
  }
  if (interior && interior.w >= 16 && interior.h >= 12 &&
      !page.regions.some(other => other !== r && hasContent(other) &&
        pointInPoly(...boxCenter(other.ocrBox || other.box), regionShape({ box: interior })))) {
    r.box = interior;
    r.shape = r.shapeFrac = null;
    r.layoutSource = 'bubble-interior';
  } else {
    // Do not use an unverified contour to widen the box over artwork.
    r.box = { ...(r.ocrBox || r.box) };
    r.shape = r.shapeFrac = null;
    r.layoutSource = 'ocr-fallback';
    if (r.box.w < 6 * AUTO_FIT_LIMITS.MIN_PX && r.box.h > r.box.w) r.wrapping = 'nowrap';
  }
  const area = textAreaFor(r, 0.02);
  const size = clamp(Number(r.size) || 1, 1, 2);
  // Apply the width margin before wrapping. Rejecting almost-full lines
  // after wrapping makes the fit predicate jump at line breaks.
  const fitted = fitText(mctx, regionParts(r), area.w * 0.98, area.h, state.lang, r, {
    lh: lineHeightFor(r), wrap: wrapModeFor(r), minSize: AUTO_FIT_LIMITS.MIN_PX, widthRatio: 1,
  });
  // Extremely tight fallback regions keep a readable floor and use the
  // existing overflow warning rather than silently shrinking the text.
  const min = r.layoutSource === 'ocr-fallback' ? Math.max(AUTO_FIT_LIMITS.MIN_PX, state.style.fontSize)
    : AUTO_FIT_LIMITS.MIN_PX;
  // Prefer a dialogue size that leaves room for two lines in this bubble.
  // This avoids inflating one-word replies just because the bubble is large.
  const ceiling = dialogue ? area.h / (2 * lineHeightFor(r) + TOP_MARK) : Infinity;
  r.fontSize = clamp(Math.floor(Math.min(fitted.base, ceiling) / size), min, AUTO_FIT_LIMITS.MAX_PX);
  for (let attempt = 0; attempt < 4 && r.fontSize > min; attempt++) {
    if (!layoutText(mctx, r.translation, r, state.lang).overflow.any) break;
    r.fontSize = Math.max(min, Math.floor(r.fontSize * 0.9));
  }
}

function retryUnoutlinedWhiteBubble(page, old, incoming) {
  if (!incoming.shape || incoming.glow || incoming.kind !== 'speech') return;
  const b = page.cleaningBoxes.find(box => box.legacyRegionId === old.id);
  if (!b || b.status !== CLEAN_STATUS.BLOCKED || !b.reasons.includes('no-bubble-boundary') ||
      b.polygon || b.result || b.reverted || b.settings.place !== 'auto' || b.settings.shapeStyle !== 'auto') return;
  const oldBox = old.ocrBox;
  if (!oldBox || ['x','y','w','h'].some(key => Math.abs(b.box[key] - oldBox[key]) > 0.01)) return;
  // New OCR geometry may recover a missed white bubble, but a translated
  // text layout can never enlarge the area authorized for this retry.
  const {x,y,w,h} = b.box;
  if (!incoming.shape.every(([u,v]) => u >= x-1e-6 && u <= x+w+1e-6 && v >= y-1e-6 && v <= y+h+1e-6)) return;
  const probe = { ...b, polygon:incoming.shape, shapeFrac:shapeFractions(incoming.shape,b.box), _spec:null };
  const guard = inspectBox(page,probe);
  if (guard.status !== 'verified' || Math.min(...guard.color) < 210 || Math.max(...guard.color) - Math.min(...guard.color) > 15) return;
  updateCleaningBox(page,b.id,{polygon:probe.polygon,shapeFrac:probe.shapeFrac,pendingApply:true,
    status:CLEAN_STATUS.PENDING,reasons:[]});
}

function storeTranslation(page, regions, partial) {
  const previous = page.regions.filter(r => r.source !== 'manual');
  const sameRegion = (old, incoming) => {
    if (!old.original || normalizeOcrIdentity(old.original) !== normalizeOcrIdentity(incoming.original)) return false;
    const a = old.ocrBox || old.box;
    const b = incoming.ocrBox;
    const w = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
    const h = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
    return w * h / (a.w * a.h + b.w * b.h - w * h) >= 0.7;
  };
  const matched = new Set();
  const fresh = [];
  const incoming = regions.map(region => {
    const matches = previous.filter(old => sameRegion(old, region));
    const old = matches.length === 1 ? matches[0] : null;
    if (!old || regions.filter(r => sameRegion(old, r)).length !== 1) {
      fresh.push(region);
      return region;
    }
    matched.add(old.id);
    if (region.translation) retryUnoutlinedWhiteBubble(page, old, region);
    if (region.translation) {
      if (old.translation !== region.translation) old.parts = null;
      old.translation = region.translation;
      old.translationStatus = 'translated';
    }
    old.ocrBox = region.ocrBox;
    // A suspicious new reading cannot silently invalidate a placement the user set.
    if (old.geometry?.status !== 'manual') {
      old.geometry = region.geometry;
      old.mappingIssue = region.mappingIssue;
    }
    old.ocrSource = region.ocrSource;
    return old;
  });
  page.regions = [...page.regions.filter(r => r.source === 'manual' || partial && !matched.has(r.id)), ...incoming];
  const ids = new Set(page.regions.map(r => r.id));
  page.cleaningBoxes = page.cleaningBoxes.filter(b => b.kind !== 'region' || ids.has(b.legacyRegionId));
  page.textBoxes = page.textBoxes.filter(t => ids.has(t.legacyRegionId));
  stageDraft(page, fresh);
  const cleaningByRegion = new Map(page.cleaningBoxes.map(b => [b.legacyRegionId, b]));
  for (const r of fresh) initializeOcrTypography(page, r, cleaningByRegion.get(r.id));
  page._cleaningLayerKey = null;
  const translated = new Set(incoming.filter(r => r.translation?.trim() && !geometryNeedsReview(r)).map(r => r.id));
  return page.cleaningBoxes.filter(b => translated.has(b.legacyRegionId) && b.pendingApply &&
    !b.reverted && b.status === CLEAN_STATUS.PENDING && !b.result && b.settings?.place !== 'none' &&
    b.box.w >= 6 && b.box.h >= 6 && b.box.x >= 0 && b.box.y >= 0 &&
    b.box.x + b.box.w <= page.width + 1e-6 && b.box.y + b.box.h <= page.height + 1e-6);
}

async function cleanAfterTranslation(page, boxes) {
  if (!boxes.length) return;
  const cancelled = () => jobCancelled() || !state.pages.includes(page);
  page._autoCleanPending = new Set(boxes.map(b => b.legacyRegionId));
  page._maskBusy = true;
  for (const box of boxes) box.pendingApply = false;
  if (page.id === state.currentId) {
    renderOverlays(page);
    renderBubbleList(page);
  }
  try {
    const total = boxes.length;
    for (const _ of composeCleaningLayer(page, { cancelled })) {
      const done = total - page._autoCleanPending.size;
      if (cancelled()) continue;
      page.progress = 'กำลังคลีน ' + (done + 1) + '/' + total;
      jobSet(page.progress + ' · ' + page.name, 50 + done / total * 50);
      syncEditorMeta(page);
      if (page.id === state.currentId && done > 0 && state.editorMode === 'text' && !state.showOriginal) {
        const r = page.regions.find(region => region.id === boxes[done - 1].legacyRegionId);
        if (canRenderTextBox(page, r) && !els.overlay.querySelector('.bubble[data-id="' + r.id + '"]')) {
          els.overlay.append(buildBubble(page, r));
        }
      }
      await tick();
    }
  } catch {
    for (const box of boxes) {
      if (box.status === CLEAN_STATUS.APPLIED) continue;
      box.pendingApply = true;
      setCleaningBoxStatus(page, box.id, CLEAN_STATUS.ERROR, { reasons: ['clean-exception'] });
    }
    page._cleaningLayerKey = null;
  } finally {
    page._autoCleanPending = null;
    page._maskBusy = false;
  }
}

// Overlap crops can contain a partial bubble and then a complete observation
// of the same text. Keep the stronger observation without combining outlines.
function normalizeOcrIdentity(text) {
  return text.normalize('NFC').replace(/\s+/gu, '');
}

function collectChunkRegion(regions, region, chunk, pageHeight) {
  const ocr = region.ocrBox;
  const top = chunk.y > 0 ? region.box.y - chunk.y : Infinity;
  const bottom = chunk.y + chunk.h < pageHeight
    ? chunk.y + chunk.h - region.box.y - region.box.h : Infinity;
  const candidate = { region, index: chunk.index, clearance: Math.min(top, bottom) };
  const source = geometryNeedsReview(region) ? '' : normalizeOcrIdentity(region.original);
  const matches = source && chunk.index > 0 ? regions.filter(old => {
    if (old.index !== chunk.index - 1 || geometryNeedsReview(old.region) ||
        normalizeOcrIdentity(old.region.original) !== source) return false;
    const b = old.region.ocrBox;
    const w = Math.min(b.x + b.w, ocr.x + ocr.w) - Math.max(b.x, ocr.x);
    const h = Math.min(b.y + b.h, ocr.y + ocr.h) - Math.max(b.y, ocr.y);
    return w > 0 && h > 0 && w * h >= 0.8 * Math.min(b.w * b.h, ocr.w * ocr.h);
  }) : [];
  if (matches.length !== 1) {
    if (matches.length > 1) region.mappingIssue = 'ambiguous-slice-match';
    regions.push(candidate);
    return;
  }
  const old = matches[0];
  if (candidate.clearance <= old.clearance) {
    if (!old.region.translation && region.translation) {
      old.region.translation = region.translation;
      old.region.parts = region.parts;
    }
    return;
  }
  if (!region.translation && old.region.translation) {
    region.translation = old.region.translation;
    region.parts = old.region.parts;
  }
  Object.assign(old, candidate);
}

async function translatePage(page) {
  if (!state.pages.includes(page) || page._maskBusy || page.status === 'translating') return;
  const current = translationGuard(page);
  const ownJob = !state.job;
  if (ownJob) jobStart('กำลังแปล...');
  page.status = 'translating';
  page.error = null;
  page.progress = '';
  syncEditorMeta(page);
  toggleButtons();
  renderCleanPanel();

  let ok = false;
  let cancelled = false;
  let newTerms = 0;
  try {
    const chunks = planChunks(page);
    const observations = [];
    const pageIdx = state.pages.indexOf(page);
    for (let i = 0; i < chunks.length; i++) {
      if (jobCancelled()) { cancelled = true; break; }
      const chunk = chunks[i];
      const pct = ((i + 0.35) / chunks.length) * 50;
      jobSet(`กำลังแปลหน้า ${pageIdx + 1}/${state.pages.length} · ${page.name}`, pct);
      page.progress = chunks.length > 1 ? `กำลังแปล ${i + 1}/${chunks.length}` : 'กำลังแปล...';
      syncEditorMeta(page);
      renderCleanPanel();

      const image = chunkToDataUrl(page, chunk);
      const ctrl = new AbortController();
      if (state.job) state.job.ctrl = ctrl;
      let res;
      try {
        res = await fetch('/api/translate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...keyHeaders() },
          signal: ctrl.signal,
          body: JSON.stringify({
            image,
            targetLang: state.lang,
            preset: state.style.preset,
            memory: memoryForLang(state.lang),
            model: state.selectedModel || '',
          }),
        });
      } catch (err) {
        if (err?.name === 'AbortError' || jobCancelled()) { cancelled = true; break; }
        throw new Error('เชื่อมต่อเซิร์ฟเวอร์ไม่ได้');
      }
      let data = null;
      try { data = await res.json(); } catch {}
      if (!res.ok) {
        if (res.status === 400 && data && data.code === 'UNSUPPORTED_MODEL') {
          revertSelectedModelToDefault();
        }
        throw new Error(data?.error || `เซิร์ฟเวอร์ตอบกลับ ${res.status}`);
      }

      if (!current()) { cancelled = true; break; }
      newTerms += mergeTerms(data.terms, state.lang);
      renderMemory();
      renderGlossary();

      for (const raw of data.regions || []) {
        const r = mapRegion(raw, chunk, page);
        if (!r) continue;
        collectChunkRegion(observations, r, chunk, page.height);
      }
      jobSet(`กำลังแปลหน้า ${pageIdx + 1}/${state.pages.length} · ${page.name}`, ((i + 1) / chunks.length) * 50);
    }
    const regions = observations.map(({ region }) => region);
    if (!cancelled && !regions.some(r => r.translation) && page.regions.some(r => r.source !== 'manual')) {
      throw new Error('ไม่พบคำแปลใหม่ จึงเก็บฉบับร่างเดิมไว้');
    }
    if (regions.length && current()) await ensureFontsReady();
    cancelled ||= jobCancelled() || !current();
    if (regions.length && current()) {
      const fresh = storeTranslation(page, regions, cancelled);
      commitHistory(page);
      await cleanAfterTranslation(page, fresh);
      cancelled ||= jobCancelled();
      commitHistory(page);
      ok = true;
    }
    page.status = page.regions.length || !cancelled ? 'done' : 'idle';
  } catch (err) {
    page.status = 'error';
    page.error = err?.message || String(err);
  }
  page.progress = '';
  if (ownJob) jobEnd();
  toggleButtons();
  renderCleanPanel();

  if (page.id === state.currentId) {
    if (ok) {
      state.showOriginal = false;
      els.showOriginal.checked = false;
    }
    renderEditor(page.id);
    toggleButtons();
  } else if (state.pages.includes(page)) {
    refreshSheet(page);
  }
  if (cancelled) {
    toast('ยกเลิกการแปลแล้ว');
  } else if (!ok) {
    toast(page.error || 'แปลไม่สำเร็จ', true);
  } else if (newTerms > 0) {
    toast(`แปลแล้ว · เก็บคำเฉพาะใหม่ ${newTerms} คำ ไว้ในความจำ`);
  }
}

async function retranslateCurrent() {
  const page = currentPage();
  if (!page || state.job || page._maskBusy || page.status === 'translating') return;
  if (!state.config?.configured) {
    els.setupBanner.hidden = false;
    toast('ยังไม่ได้ใส่ API key — ดูวิธีตั้งค่าด้านบน', true);
    return;
  }
  // Keep current drafts/results until a successful, current response arrives.
  state.showOriginal = false;
  els.showOriginal.checked = false;
  renderEditor();
  await translatePage(page);
}

async function translateAll() {
  if (state.translatingAll || state.job) return;
  if (!state.config?.configured) {
    els.setupBanner.hidden = false;
    toast('ยังไม่ได้ใส่ API key — ดูวิธีตั้งค่าด้านบน', true);
    return;
  }
  const todo = state.pages.filter((p) => p.status === 'idle' || p.status === 'error');
  if (!todo.length) {
    toast('ทุกหน้าแปลแล้ว');
    return;
  }
  state.translatingAll = true;
  jobStart(`กำลังแปลทั้งตอน (${todo.length} หน้า)`);
  try {
    for (let i = 0; i < todo.length; i++) {
      if (jobCancelled()) break;
      jobSet(`กำลังแปลทั้งตอน หน้า ${i + 1}/${todo.length}`, (i / todo.length) * 100);
      await translatePage(todo[i]);
      jobSet(`กำลังแปลทั้งตอน หน้า ${i + 1}/${todo.length}`, ((i + 1) / todo.length) * 100);
      await tick(30);
    }
  } finally {
    state.translatingAll = false;
    jobEnd();
  }
  toggleButtons();
  renderEditor(state.currentId);
  renderCleanPanel();
  toggleButtons();
}

/* =========================================================
   Downloads
   ========================================================= */

function exportDiagnostics() {
  const includeText = $('#diagnosticIncludeText').checked;
  const safeText = value => {
    let text = String(value || '');
    if (state.tempApiKey) text = text.split(state.tempApiKey).join('[REDACTED]');
    return text.replace(/data:image\/[^;,\s]+;base64,[A-Za-z0-9+/=\s]+|AIza[\w-]{35}|\b(?:Bearer|Basic)\s+\S+|\b(?:api[ _-]?key|secret|token|authorization)\s*[:=]\s*\S+/gi,'[REDACTED]');
  };
  const numericBox = b => b && [b.x,b.y,b.w,b.h].every(Number.isFinite)
    ? {x:b.x,y:b.y,w:b.w,h:b.h} : null;
  const pages = state.pages.map(page => {
    const textBoxes = new Map(page.textBoxes.map(box => [box.legacyRegionId, box]));
    return {
      pageId: page.id, width: page.width, height: page.height,
      regions: page.regions.map(r => {
        const layout = layoutText(mctx, r.translation, r, state.lang, true);
        const cleaning = page.cleaningBoxes.filter(b => dependencies(page,r).includes(b.id));
        const source = r.ocrSource;
        const slice = source?.slice;
        return {
          regionId: r.id,
          slice: slice ? {index:slice.index,...numericBox(slice),sourcePageId:source.pageId} : null,
          rawOcrGeometry: source?.inputBox?.every(Number.isFinite) ? source.inputBox.slice(0,4) : null,
          normalizedOcrGeometry: numericBox(r.ocrBox),
          rawPolygon: source?.rawPolygon ?? null,
          coordinateContract: source ? {
            adapter:'slice-normalized-to-original-pixels',order:source.order ?? 'legacy-xyxy',
            units:source.units ?? 'normalized-1000',ocrResize:source.ocrImage ?? null,
            steps:['interpret-field-order','validate-grid','scale-by-slice','add-slice-offset'],
          } : null,
          geometryValidation: r.geometry ?? null,
          geometryStatus: r.geometry?.status ?? 'legacy',
          sourceTextDirection:'unknown',
          targetTextDirection: state.lang === 'th' ? 'horizontal' : 'unspecified',
          textBoxGeometrySource: r.layoutSource ?? 'legacy',
          cleaningBoxGeometrySource: cleaning.length ? 'independent-cleaning-box' : null,
          ...(includeText ? {ocrText:safeText(r.original),translation:safeText(r.translation)} : {}),
          mapping: {textBoxId:textBoxes.get(r.id)?.id ?? null, hasTranslation:Boolean(r.translation?.trim()),
            issue:r.mappingIssue ?? null},
          bubbleGeometry: cleaning[0]?.polygon?.map(([x,y]) => [x,y]) ?? null,
          cleaningBoxes: cleaning.map(b => ({
            id:b.id, box:numericBox(b.box), status:b.status, quality:b.quality,
            failureReasons:(b.reasons || []).filter(reason => /^[a-z][a-z-]{2,40}$/.test(reason)),
            residual:b.result?.glyphReview ? {
              inside:b.result.glyphReview.inside, outsideGeometry:b.result.glyphReview.outsideGeometry,
            } : null,
          })),
          textBoxGeometry: numericBox(r.box),
          fontSize:layout.userFontSize, effectiveFontSize:layout.effectiveFontSize,
          // Record the wrap decisions without duplicating dialogue or any
          // free-text input. All values are measured in original pixels.
          wrappedLines:layout.lines.map(line => ({width:line.width, height:line.h,
            graphemes:splitGraphemes(line.items.map(item => item.text).join('')).length})),
          textBounds:layout.ink.bounds, overflow:layout.overflow.any,
          layoutStatus:geometryNeedsReview(r) ? 'needs-geometry-review' :
            r.mappingIssue || layout.overflow.any ? 'needs-layout-review' : 'fits',
        };
      }),
    };
  });
  downloadBlob(new Blob([JSON.stringify({applicationVersion:'1.0.0 / 5.0.26',schemaVersion:2,pages},null,2)],
    {type:'application/json'}),'manga-layout-diagnostics.json');
}

function triggerDownload(href, filename) {
  const a = document.createElement('a');
  a.href = href;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
}

// Font Loading: wait for webfonts (Thai + CJK stacks) before any render/export.
const FONT_FAMILIES_TO_LOAD = ['Noto Sans Thai', 'Noto Serif Thai', 'Mali', 'Kanit'];
async function ensureFontsReady() {
  try {
    if (!document.fonts) return;
    if (document.fonts.ready) await document.fonts.ready;
    if (document.fonts.load) {
      await Promise.all(FONT_FAMILIES_TO_LOAD.map((f) =>
        Promise.resolve(document.fonts.load(`16px "${f}"`)).catch(() => null)));
    }
  } catch {}
}

function downloadBlob(blob, file) {
  const url = URL.createObjectURL(blob);
  try { triggerDownload(url,file); }
  finally { setTimeout(()=>URL.revokeObjectURL(url),1000); }
}

async function encodePagePng(page, text) {
  const canvas=renderPageCanvas(page,{text});
  try {
    return await new Promise((resolve,reject)=>{
      canvas.toBlob(blob=>{
        if (blob) resolve(blob);
        else reject(new Error('เข้ารหัสภาพ PNG ไม่สำเร็จ'));
      },'image/png');
    });
  } finally {
    canvas.width=0;
    canvas.height=0;
  }
}

async function runExportJob(pages, work) {
  if (state.job) return;
  const lang=state.lang, text=state.exportText!==false;
  const multiple=pages.length>1;
  jobStart(multiple ? `กำลังสร้าง ZIP (${pages.length} หน้า)` : 'กำลังเตรียมภาพ PNG');
  const job=state.job;
  const alive=()=>state.job===job && !job.cancel && pages.every(page=>state.pages.includes(page));
  try {
    await tick(0);
    await ensureFontsReady();
    if (alive()) await work({alive,lang,text});
    if (!alive() && state.job===job) toast('ยกเลิกการส่งออกแล้ว');
  } catch (err) {
    if (alive()) toast('ส่งออกไม่สำเร็จ กรุณาลองใหม่',true);
  } finally {
    if (state.job===job) jobEnd();
  }
}

async function downloadCurrent() {
  const page=currentPage();
  if (!page) return;
  return runExportJob([page],async({alive,lang,text})=>{
    if (!warnExport([page])) return;
    jobSet('กำลังเข้ารหัสภาพ PNG',50);
    const blob=await encodePagePng(page,text);
    if (!alive()) return;
    downloadBlob(blob,`${safeName(page.name)}-${lang}.png`);
    toast('ส่งออก PNG แล้ว');
  });
}

// Export pages that have translated text or manual clean marks.
function exportablePages() {
  return state.pages.filter(pageHasOutput);
}

// Snapshot the selected pages and output options. Render one page at a
// time and keep only the compressed PNG entries until the ZIP is ready.
async function downloadAll() {
  let pages=exportablePages();
  if (state.exportSel && state.exportSel.size) {
    const chosen=pages.filter(p=>!state.exportSel.has(p.id));
    if (chosen.length) pages=chosen;
  }
  if (!pages.length) {
    toast('ยังไม่มีข้อความที่แปลแล้ว',true);
    return;
  }
  if (pages.length>1 && typeof JSZip==='undefined') {
    toast('โหลดตัวสร้าง ZIP ไม่สำเร็จ',true);
    return;
  }
  return runExportJob(pages,async({alive,lang,text})=>{
    if (!warnExport(pages)) return;
    if (pages.length===1) {
      const page=pages[0];
      const blob=await encodePagePng(page,text);
      if (alive()) downloadBlob(blob,`${safeName(page.name)}-${lang}.png`);
      return;
    }
    const zip=new JSZip();
    for(let i=0;i<pages.length;i++) {
      if (!alive()) return;
      const page=pages[i];
      jobSet(`กำลังส่งออกหน้า ${i+1}/${pages.length} · ${page.name}`,i/pages.length*85);
      const png=await encodePagePng(page,text);
      if (!alive()) return;
      zip.file(`${pad2(i+1)}-${safeName(page.name)}-${lang}.png`,png);
    }
    const blob=await zip.generateAsync({type:'blob'},progress=>{
      if (alive()) jobSet('กำลังรวมไฟล์ ZIP',85+progress.percent*.15);
    });
    if (!alive()) return;
    downloadBlob(blob,`manga-${lang}-${pages.length}p.zip`);
    toast(`ส่งออก ${pages.length} หน้าเป็น ZIP แล้ว`);
  });
}

/* =========================================================
   Misc actions
   ========================================================= */

function addManualBox() {
  const page = currentPage();
  if (!page || page._maskBusy || page.status === 'translating') return;
  // A Text Box is created in Typesetting Mode and never creates a CleaningBox.
  if (state.editorMode === 'clean') setEditorMode('text');
  ensurePageModel(page);
  const w = Math.min(page.width * 0.34, page.width - 4);
  const h = Math.min(Math.max(page.height * 0.1, 40), page.height * 0.4);
  const region = {
    source: 'manual', independent: true,
    id: uid(),
    box: { x: (page.width - w) / 2, y: Math.max(0, page.height * 0.4 - h / 2), w, h },
    shape: null,
    shapeFrac: null,
    shapeStyle: 'auto',
    place: 'auto',
    original: '',
    translation: '',
    kind: 'speech',
    fill: state.style.boxTouched ? state.style.boxColor : '#ffffff',
    color: state.style.colorTouched ? state.style.textColor : (luminance(state.style.boxTouched ? state.style.boxColor : '#ffffff') < 0.45 ? '#ffffff' : '#141414'),
    color2: null,
    gradientAngle: 90,
    bold: true,
    italic: false,
    align: 'center',
    font: 'sans',
    fontPick: '',
    fontSize: clamp(Number(state.style.fontSize) || 14, 8, 36),
    lineHeight: LINE_HEIGHT.DEFAULT,
    wrapping: TEXT_WRAPPING.WORD,
    autoFit: false,
    outlineColor: null,
    glowColor: null,
    glow: false,
    parts: null,
    angle: 0,
    size: 1,
    offset: [500, 500],
    artBg: false,
    moved: false,
    visible: true,
    rot: 0,
    skewX: 0,
    skewY: 0,
    image: null,
    _img: null,
    opacity: null,
  };
  // Mark the new region as already migrated so the model creates only a
  // TextBox for it (no automatic CleaningBox, no automatic cleaning).
  if (!(page._migratedRegionIds instanceof Set)) page._migratedRegionIds = new Set();
  page._migratedRegionIds.add(region.id);
  page.regions.push(region);
  syncTextBoxesFromRegions(page);
  drawBase(page);
  renderOverlays(page);
  syncEditorMeta(page);
  renderBubbleList(page);
  selectBubble(region.id, true);
  commitHistory(page);
  toggleButtons();
}

function setShowOriginal(value) {
  state.showOriginal = value;
  if (!currentPage()) return;
  renderEditor();
}

function renderConfig() {
  const cfg = state.config;
  const configured = Boolean(cfg?.configured);
  els.setupBanner.hidden = configured;
  const shownModel = state.selectedModel || cfg?.model;
  if (shownModel) els.bannerModel.textContent = shownModel;
  if (els.bannerHelp) {
    els.bannerHelp.innerHTML = cfg?.serverless
      ? 'เพิ่ม Environment Variable ชื่อ <code>AI_API_KEY</code> (และ <code>AI_MODEL</code> ถ้าต้องการ) ในโปรเจกต์ Vercel แล้ว Redeploy'
      : 'กดปุ่ม <b>ตั้งค่า AI</b> ด้านบนขวาเพื่อเพิ่มคีย์ (ขอคีย์ฟรีได้ที่ <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener">Google AI Studio</a>) หรือจะใส่ <code>AI_API_KEY</code> ในไฟล์ <code>.env</code> แล้วรีสตาร์ตเซิร์ฟเวอร์ก็ได้';
  }
  if (state.settings && cfg?.serverless) {
    state.settings.serverless = true;
    state.settings.manageKeys = false;
  }
}

const SELECTED_MODEL_KEY = 'manga-translator:selected-model';
function readSelectedModel() {
  try {
    const value = localStorage.getItem(SELECTED_MODEL_KEY);
    return typeof value === 'string' ? value.trim().slice(0, 100) : '';
  } catch {
    return '';
  }
}
function writeSelectedModel(model) {
  try {
    const value = String(model || '').trim().slice(0, 100);
    if (value) localStorage.setItem(SELECTED_MODEL_KEY, value);
    else localStorage.removeItem(SELECTED_MODEL_KEY);
  } catch {}
}
function defaultModelName() {
  const envModel = state.settings && typeof state.settings.envModel === 'string' ? state.settings.envModel.trim() : '';
  const models = Array.isArray(state.models) ? state.models : [];
  if (envModel && models.includes(envModel)) return envModel;
  if (models.length) return models[0];
  return envModel || 'gemini-3.8-flash';
}
function revertSelectedModelToDefault() {
  const next = defaultModelName();
  state.selectedModel = next;
  writeSelectedModel(next);
  renderModelOptions();
  if (els.modelSelect) els.modelSelect.value = next;
  if (els.modelInput) els.modelInput.value = next;
  toast(`เปลี่ยนโมเดลเป็น ${next} แล้ว`);
}

/* =========================================================
   AI settings: API keys + model
   ========================================================= */

function keyHeaders() {
  const h = {};
  if (state.tempApiKey) h['X-Gemini-Api-Key'] = state.tempApiKey;
  return h;
}

function setTempKeyStatus(text, isError) {
  if (!els.tempKeyStatus) return;
  els.tempKeyStatus.textContent = text || '';
  els.tempKeyStatus.style.color = isError ? 'var(--err)' : 'var(--ok)';
}

function saveTempKey() {
  const key = String(els.tempKeyInput?.value || '').trim();
  if (!key) { setTempKeyStatus('กรุณากรอก API Key', true); return; }
  if (key.length < 8 || /\s/.test(key)) { setTempKeyStatus('คีย์ API ไม่ถูกต้อง', true); return; }
  state.tempApiKey = key;
  if (els.tempKeyInput) els.tempKeyInput.value = key;
  setTempKeyStatus('บันทึกคีย์ชั่วคราวแล้ว (เก็บในหน่วยความจำเท่านั้น)', false);
  refreshConfig();
}

function clearTempKey() {
  state.tempApiKey = '';
  if (els.tempKeyInput) { els.tempKeyInput.value = ''; els.tempKeyInput.type = 'password'; }
  if (els.tempKeyShowBtn) els.tempKeyShowBtn.textContent = 'แสดง';
  setTempKeyStatus('ล้างคีย์แล้ว', false);
  refreshConfig();
}

function toggleTempKeyVisibility() {
  if (!els.tempKeyInput) return;
  if (els.tempKeyInput.type === 'password') {
    els.tempKeyInput.type = 'text';
    if (els.tempKeyShowBtn) els.tempKeyShowBtn.textContent = 'ซ่อน';
  } else {
    els.tempKeyInput.type = 'password';
    if (els.tempKeyShowBtn) els.tempKeyShowBtn.textContent = 'แสดง';
  }
}

async function testTempKeyConnection() {
  const key = String(els.tempKeyInput?.value || '').trim() || state.tempApiKey;
  if (!key) { setTempKeyStatus('กรุณากรอก API Key', true); return; }
  setTempKeyStatus('กำลังทดสอบการเชื่อมต่อ...', false);
  try {
    const res = await fetch('/api/models', { headers: { 'X-Gemini-Api-Key': key } });
    const data = await res.json().catch(() => null);
    if (res.ok && Array.isArray(data?.models)) {
      state.tempApiKey = key;
      if (els.tempKeyInput) els.tempKeyInput.value = key;
      state.models = data.models;
      state.modelSource = data.source || state.modelSource;
      renderModelOptions();
      setTempKeyStatus(`เชื่อมต่อสำเร็จ · พบ ${data.models.length} โมเดล`, false);
    } else {
      setTempKeyStatus((data && data.error) || 'เชื่อมต่อไม่สำเร็จ', true);
    }
  } catch {
    setTempKeyStatus('ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ได้', true);
  }
}

async function refreshAvailableModels() {
  const key = String(els.tempKeyInput?.value || '').trim() || state.tempApiKey;
  if (key && !state.tempApiKey) state.tempApiKey = key;
  state.modelLoadError = false;
  await loadModels();
  const ok = Array.isArray(state.models) && state.models.length > 0;
  setTempKeyStatus(ok ? `โหลดโมเดลสำเร็จ · ${state.models.length} โมเดล` : 'โหลดโมเดลไม่สำเร็จ', !ok);
}

async function refreshConfig() {
  try {
    const res = await fetch('/api/config', { headers: keyHeaders() });
    if (res.ok) state.config = await res.json();
  } catch {}
  renderConfig();
}

function openSettings() {
  els.settingsModal.hidden = false;
  renderSettings();
  loadModels();
}

async function loadModels() {
  state.modelLoadError = false;
  try {
    const res = await fetch('/api/models', { headers: keyHeaders() });
    if (!res.ok) throw new Error('โหลดรายการโมเดลไม่สำเร็จ');
    const data = await res.json();
    state.models = Array.isArray(data.models) ? data.models : [];
    state.modelSource = data.source || 'static';
    validateSelectedModel();
    renderModelOptions();
  } catch {
    state.modelLoadError = true;
    if (!Array.isArray(state.models) || !state.models.length) {
      state.models = Array.isArray(state.settings && state.settings.models) ? state.settings.models : state.models || [];
    }
    renderModelOptions();
    toast('โหลดรายการโมเดลไม่สำเร็จ — กดปุ่มโหลดใหม่', true);
  }
}

function validateSelectedModel() {
  const models = state.models && state.models.length ? state.models : (state.settings && Array.isArray(state.settings.models) ? state.settings.models : []);
  if (!models.length) return;
  const selected = state.selectedModel || '';
  if (!selected) return;
  if (models.includes(selected)) return;
  revertSelectedModelToDefault();
}

function renderModelOptions() {
  const s = state.settings;
  if (!s) return;
  const models = state.models && state.models.length ? state.models : (s.models || []);
  const current = state.selectedModel || '';
  const list = [...models];
  if (current && current !== '__custom__' && !list.includes(current)) list.unshift(current);
  els.modelSelect.innerHTML = '';
  const addOpt = (value, label) => {
    const o = document.createElement('option');
    o.value = value;
    o.textContent = label;
    els.modelSelect.append(o);
  };
  list.forEach((m) => addOpt(m, m + (m === (s.envModel || '') ? ' (ค่าเริ่มต้น)' : '')));
  addOpt('', 'ใช้ค่าเริ่มต้นจาก Vercel/ไฟล์ .env (' + (s.envModel || '-') + ')');
  addOpt('__custom__', 'กำหนดเอง...');
  els.modelSelect.value = current || '';
  els.modelInput.value = current || '';
  els.modelInput.hidden = true;
  els.modelSource.hidden = false;
  els.modelSource.textContent = state.modelSource === 'live' ? 'รายการสดจาก Google' : 'รายการสำรอง';
  if (els.modelReloadBtn) els.modelReloadBtn.hidden = !state.modelLoadError;
}

function closeSettings() {
  els.settingsModal.hidden = true;
}

function renderSettings() {
  const s = state.settings;
  if (!s) return;
  // On Vercel the key lives only in Environment Variables: hide the key editor.
  const manage = s.manageKeys !== false;
  if (els.keyAddRow) els.keyAddRow.hidden = !manage;
  const firstSec = els.settingsModal ? els.settingsModal.querySelector('.sm-section') : null;
  if (firstSec) firstSec.querySelectorAll('.switch-row, .sm-hint').forEach((el) => { el.hidden = !manage; });
  if (els.settingsNote) {
    const base = escapeHtml(s.baseUrl || '');
    els.settingsNote.innerHTML = manage
      ? `คีย์ถูกเก็บไว้ในเครื่องที่ไฟล์ <code>data/settings.json</code> ไม่ได้ส่งไปที่อื่น · เซิร์ฟเวอร์: <code>${base}</code>`
      : `คีย์ถูกเก็บไว้ใน Environment Variables ของ Vercel (<code>AI_API_KEY</code>) เท่านั้น ไม่ส่งไปที่เบราว์เซอร์ และแก้จากหน้านี้ไม่ได้ · เซิร์ฟเวอร์: <code>${base}</code>`;
  }
  // The model is chosen per browser and saved in localStorage. API keys stay
  // env-only on Vercel, but the model picker remains usable there.
  els.modelSelect.disabled = false;
  els.modelInput.disabled = false;
  if (els.modelHint) {
    els.modelHint.innerHTML = manage
      ? 'เลือกจากรายการ หรือเลือก "กำหนดเอง" เพื่อพิมพ์ชื่อโมเดลเอง · ค่าเริ่มต้นในไฟล์ .env: <span id="envModelLabel"></span>'
      : 'เลือกโมเดลสำหรับ Browser นี้ (บันทึกเฉพาะเครื่องนี้) · ค่าเริ่มต้นจาก Vercel: <span id="envModelLabel"></span>';
    els.envModelLabel = $('#envModelLabel');
  }
  els.keyCount.textContent = `${s.keys.length} คีย์`;
  els.settingsBaseUrl.textContent = s.baseUrl || '';
  els.rotateKeys.checked = Boolean(s.rotate);
  els.modelInput.value = state.selectedModel || '';
  els.envModelLabel.textContent = s.envModel || '-';
  if (!state.models || !state.models.length) state.models = s.models || [];
  renderModelOptions();
  els.keyList.innerHTML = '';
  if (!s.keys.length) {
    const e = document.createElement('div');
    e.className = 'bl-empty';
    e.textContent = 'ยังไม่มีคีย์ เพิ่มคีย์แรกด้านล่างได้เลย';
    els.keyList.append(e);
    return;
  }
  s.keys.forEach((k) => {
    const row = document.createElement('div');
    row.className = 'key-item' + (k.active ? ' active' : '');

    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'activeKey';
    radio.checked = Boolean(k.active);
    radio.title = 'ใช้คีย์นี้เป็นคีย์หลัก';
    radio.addEventListener('change', () => updateSettings({ activeKeyId: k.id }));

    const meta = document.createElement('div');
    meta.className = 'key-meta';
    const name = document.createElement('strong');
    name.textContent = k.label;
    name.title = k.label;
    const mask = document.createElement('span');
    mask.className = 'key-mask';
    mask.textContent = k.masked + (k.source === 'env' ? ' · ไฟล์ .env' : '');
    meta.append(name, mask);

    row.append(radio, meta);
    if (k.source !== 'env') {
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'icon-btn';
      del.textContent = '×';
      del.title = 'ลบคีย์นี้';
      del.addEventListener('click', () => deleteKey(k.id));
      row.append(del);
    }
    els.keyList.append(row);
  });
}

async function updateSettings(patch) {
  try {
    const res = await fetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...keyHeaders() },
      body: JSON.stringify(patch),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error(data?.error || `เซิร์ฟเวอร์ตอบกลับ ${res.status}`);
    state.settings = data;
    renderSettings();
    await refreshConfig();
  } catch (err) {
    toast(err?.message || 'บันทึกการตั้งค่าไม่สำเร็จ', true);
  }
}

async function addKey() {
  const key = els.keyValueInput.value.trim();
  const label = els.keyLabelInput.value.trim();
  if (!key) {
    toast('วางคีย์ API ก่อน', true);
    els.keyValueInput.focus();
    return;
  }
  els.addKeyBtn.disabled = true;
  try {
    const res = await fetch('/api/settings/keys', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...keyHeaders() },
      body: JSON.stringify({ label, key }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error(data?.error || `เซิร์ฟเวอร์ตอบกลับ ${res.status}`);
    state.settings = data;
    els.keyLabelInput.value = '';
    els.keyValueInput.value = '';
    renderSettings();
    await refreshConfig();
    toast('เพิ่มคีย์แล้ว');
  } catch (err) {
    toast(err?.message || 'เพิ่มคีย์ไม่สำเร็จ', true);
  } finally {
    els.addKeyBtn.disabled = false;
  }
}

async function deleteKey(id) {
  try {
    const res = await fetch(`/api/settings/keys/${encodeURIComponent(id)}`, { method: 'DELETE', headers: keyHeaders() });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error(data?.error || `เซิร์ฟเวอร์ตอบกลับ ${res.status}`);
    state.settings = data;
    renderSettings();
    await refreshConfig();
    toast('ลบคีย์แล้ว');
  } catch (err) {
    toast(err?.message || 'ลบคีย์ไม่สำเร็จ', true);
  }
}

/* =========================================================
   Events + init
   ========================================================= */

function bindEvents() {
  els.fileInput.addEventListener('change', async () => {
    const files = [...els.fileInput.files];
    els.fileInput.value = '';
    if (files.length) await loadFiles(files);
  });

  els.dropzone.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      els.fileInput.click();
    }
  });

  window.addEventListener('dragover', (e) => {
    if (![...(e.dataTransfer?.types || [])].includes('Files')) return;
    e.preventDefault();
    els.dropzone.classList.add('dragover');
  });
  window.addEventListener('dragleave', (e) => {
    if (e.relatedTarget === null) els.dropzone.classList.remove('dragover');
  });
  window.addEventListener('drop', async (e) => {
    if (!e.dataTransfer?.files?.length) return;
    e.preventDefault();
    els.dropzone.classList.remove('dragover');
    await loadFiles(e.dataTransfer.files);
  });

  document.addEventListener('paste', async (e) => {
    const target = e.target;
    if (target && (target.isContentEditable || /INPUT|TEXTAREA|SELECT/.test(target.tagName || ''))) return;
    const files = [...(e.clipboardData?.files || [])].filter((f) => f.type.startsWith('image/'));
    if (files.length) {
      e.preventDefault();
      await loadFiles(files);
    }
  });

  els.translateAllBtn.addEventListener('click', translateAll);
  els.retranslateBtn.addEventListener('click', retranslateCurrent);
  els.addBoxBtn.addEventListener('click', addManualBox);
  $('#originalExport').onclick = () => {
    const p = currentPage();
    if (p) triggerDownload(getSrcCanvas(p).toDataURL('image/png'), safeName(p.name) + '-original.png');
    els.exportMenu.hidden = true;
  };
  if (els.pickTextBtn) els.pickTextBtn.addEventListener('click', () => setPickTextMode(!state.pickTextMode));
  const onCleanBtn = () => setCleanMode(!state.cleanMode);
  if (els.cleanToolBtn) els.cleanToolBtn.addEventListener('click', onCleanBtn);
  if (els.cleanBubbleBtn) els.cleanBubbleBtn.addEventListener('click', onCleanBtn);
  els.deletePageBtn.addEventListener('click', () => {
    const page = currentPage();
    if (page) removePage(page.id);
  });
  if (els.mergeNextBtn) {
    els.mergeNextBtn.addEventListener('click', () => {
      const page = currentPage();
      if (page) mergeNextPage(page);
    });
  }

  els.downloadPageBtn.addEventListener('click', () => {
    els.exportMenu.hidden = !els.exportMenu.hidden;
    if (!els.exportMenu.hidden) renderExportPageList();
  });
  $('#exportDiagnosticsBtn').addEventListener('click', () => {
    els.exportMenu.hidden = true;
    if (state.pages.length) exportDiagnostics();
  });
  els.exportPngBtn.addEventListener('click', () => {
    els.exportMenu.hidden = true;
    downloadCurrent();
  });
  els.downloadAllBtn.addEventListener('click', () => {
    els.exportMenu.hidden = true;
    downloadAll();
  });
  els.exportLongBtn.addEventListener('click', () => {
    els.exportMenu.hidden = true;
    exportLongStrip();
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest || !e.target.closest('.export-wrap')) els.exportMenu.hidden = true;
  });

  els.zoomIn.addEventListener('click', () => setZoom(state.zoom + 0.15));
  els.zoomOut.addEventListener('click', () => setZoom(state.zoom - 0.15));
  els.zoomFit.addEventListener('click', () => setZoom(1));
  els.backBtn.addEventListener('click', () => leaveChapter());
  els.chBackBtn.addEventListener('click', () => goHome());
  els.createChapterBtn.addEventListener('click', createChapter);
  els.chapterNameInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      createChapter();
    }
  });

  els.addTermBtn.addEventListener('click', () => {
    els.termForm.hidden = !els.termForm.hidden;
    if (!els.termForm.hidden) els.termSource.focus();
  });
  els.termCancelBtn.addEventListener('click', () => { els.termForm.hidden = true; });
  els.termForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const source = els.termSource.value.trim();
    const target = els.termTarget.value.trim();
    if (!source || !target) {
      toast('ใส่ทั้งคำในต้นฉบับและคำแปล', true);
      return;
    }
    addTerm(source, target, TERM_TYPES[els.termType.value] ? els.termType.value : 'other');
    els.termSource.value = '';
    els.termTarget.value = '';
    els.termForm.hidden = true;
    renderGlossary();
    renderMemory();
    toast(`บันทึกคำศัพท์ "${source}" แล้ว`);
  });
  els.termSearch.addEventListener('input', renderGlossary);
  els.clearMemoryBtn.addEventListener('click', () => {
    const project = currentProject();
    if (!project) return;
    project.glossary = [];
    renderMemory();
    renderGlossary();
    toast('ล้างความจำของโปรเจกต์แล้ว');
  });

  if (els.tempKeyShowBtn) els.tempKeyShowBtn.addEventListener('click', toggleTempKeyVisibility);
  if (els.tempKeySaveBtn) els.tempKeySaveBtn.addEventListener('click', saveTempKey);
  if (els.tempKeyClearBtn) els.tempKeyClearBtn.addEventListener('click', clearTempKey);
  if (els.tempKeyTestBtn) els.tempKeyTestBtn.addEventListener('click', testTempKeyConnection);
  if (els.tempKeyRefreshModelsBtn) els.tempKeyRefreshModelsBtn.addEventListener('click', refreshAvailableModels);
  if (els.tempKeyInput) els.tempKeyInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); saveTempKey(); } });

  els.settingsBtn.addEventListener('click', openSettings);
  els.bannerSettingsBtn.addEventListener('click', openSettings);
  els.settingsCloseBtn.addEventListener('click', closeSettings);
  els.settingsDoneBtn.addEventListener('click', closeSettings);
  els.settingsModal.addEventListener('click', (e) => {
    if (e.target === els.settingsModal) closeSettings();
  });
  els.rotateKeys.addEventListener('change', () => updateSettings({ rotate: els.rotateKeys.checked }));
  els.addKeyBtn.addEventListener('click', addKey);
  els.keyValueInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); addKey(); }
  });
  els.modelSelect.addEventListener('change', () => {
    const value = els.modelSelect.value;
    if (value === '__custom__') {
      els.modelInput.hidden = false;
      els.modelInput.value = state.selectedModel || '';
      els.modelInput.focus();
      return;
    }
    els.modelInput.hidden = true;
    state.selectedModel = value;
    writeSelectedModel(value);
    toast(value ? `เปลี่ยนโมเดลเป็น ${value} แล้ว` : 'เปลี่ยนเป็นค่าเริ่มต้นแล้ว');
    renderModelOptions();
  });
  els.modelInput.addEventListener('change', () => {
    const value = els.modelInput.value.trim().slice(0, 100);
    state.selectedModel = value;
    writeSelectedModel(value);
    els.modelInput.hidden = true;
    toast(value ? `เปลี่ยนโมเดลเป็น ${value} แล้ว` : 'เปลี่ยนเป็นค่าเริ่มต้นแล้ว');
    renderModelOptions();
  });
  if (els.modelReloadBtn) els.modelReloadBtn.addEventListener('click', () => loadModels());

  els.newProjectBtn.addEventListener('click', openProjectModal);
  els.projectCreateBtn.addEventListener('click', createProject);
  els.projectCancelBtn.addEventListener('click', closeProjectModal);
  els.projectModal.addEventListener('click', (e) => {
    if (e.target === els.projectModal) closeProjectModal();
  });
  els.projectNameInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      createProject();
    } else if (e.key === 'Escape') {
      closeProjectModal();
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!els.settingsModal.hidden) closeSettings();
    else if (!els.projectModal.hidden) closeProjectModal();
    else if (state.cleanMode) stopCleanMode();
    else if (state.pickTextMode) stopPickTextMode();
  });

  els.tabs.forEach((t) => t.addEventListener('click', () => setTab(t.dataset.tab)));

  const bindRange = (input, out, key) => {
    input.addEventListener('input', () => {
      const page = currentPage();
      const r = selectedRegion(page);
      if (!r) return;
      r[key] = Number(input.value);
      out.textContent = `${r[key]}°`;
      updateBubbleVisual(page, r);
      drawBase(page);
    });
  };
  bindRange(els.rotRange, els.rotVal, 'rot');
  bindRange(els.skewXRange, els.skewXVal, 'skewX');
  bindRange(els.skewYRange, els.skewYVal, 'skewY');

  // Text layout sliders: tilt angle, size, and up/down/left/right offset.
  const setTextOffset = (fx, fy) => {
    const page = currentPage();
    const r = selectedRegion(page);
    if (!r) return;
    r.offset = [Math.round(500 + fx * 1000), Math.round(500 + fy * 1000)];
    els.offXRange.value = String(Math.round(fx * 100));
    els.offYRange.value = String(Math.round(fy * 100));
    els.offXVal.textContent = String(Math.round(fx * 100));
    els.offYVal.textContent = String(Math.round(fy * 100));
    updateBubbleVisual(page, r);
    drawBase(page);
  };
  if (els.angleRange) {
    els.angleRange.addEventListener('input', () => {
      const page = currentPage();
      const r = selectedRegion(page);
      if (!r) return;
      r.angle = Number(els.angleRange.value);
      els.angleVal.textContent = `${r.angle}°`;
      updateBubbleVisual(page, r);
      drawBase(page);
    });
    els.sizeRange.addEventListener('input', () => {
      const page = currentPage();
      const r = selectedRegion(page);
      if (!r) return;
      r.size = clamp(Number(els.sizeRange.value) / 100, 0.4, 2);
      els.sizeVal.textContent = `${Math.round(r.size * 100)}%`;
      updateBubbleVisual(page, r);
      drawBase(page);
    });
    els.offXRange.addEventListener('input', () => {
      const page = currentPage();
      const r = selectedRegion(page);
      if (!r) return;
      setTextOffset(Number(els.offXRange.value) / 100, regionTextOffsetFrac(r).fy);
    });
    els.offYRange.addEventListener('input', () => {
      const page = currentPage();
      const r = selectedRegion(page);
      if (!r) return;
      setTextOffset(regionTextOffsetFrac(r).fx, Number(els.offYRange.value) / 100);
    });
  }

  if (els.bubbleShape) {
    els.bubbleShape.addEventListener('change', () => {
      const page = currentPage();
      const r = selectedRegion(page);
      if (!r) return;
      r.shapeStyle = els.bubbleShape.value;
      drawBase(page);
      applyOverlayFonts(page);
    });
  }

  if (els.bubbleFont) {
    els.bubbleFont.addEventListener('change', () => {
      const page = currentPage();
      const r = selectedRegion(page);
      if (!r) return;
      r.fontPick = els.bubbleFont.value;
      applyOverlayFonts(page);
      drawBase(page);
    });
  }

  // Per-Text-Box font size: the value the user sets is stored on the region and
  // kept through cleaning edits, selection changes, zoom and export.
  if (els.bubbleFontSize) {
    els.bubbleFontSize.addEventListener('input', () => {
      const page = currentPage();
      const r = selectedRegion(page);
      if (!r) return;
      const size = clamp(Math.round(Number(els.bubbleFontSize.value) || 14), AUTO_FIT_LIMITS.MIN_PX, AUTO_FIT_LIMITS.MAX_PX);
      r.fontSize = size;
      if (els.bubbleFontSizeVal) els.bubbleFontSizeVal.textContent = size + 'px';
      els.styleFont.value = String(size);
      els.styleFontVal.textContent = size + 'px';
      updateBubbleVisual(page, r);
      drawBase(page);
      scheduleHistory(page);
    });
  }
  if (els.bubbleAlign) {
    els.bubbleAlign.addEventListener('change', () => {
      const page = currentPage();
      const r = selectedRegion(page);
      if (!r) return;
      r.align = els.bubbleAlign.value === 'left' || els.bubbleAlign.value === 'right' ? els.bubbleAlign.value : 'center';
      updateBubbleVisual(page, r);
      drawBase(page);
      scheduleHistory(page);
    });
  }

  // Phase 5.0.20 — Text Wrapping, Line Height and Auto Fit. These change only
  // the text layout; the cleaning layer is never recomputed.
  const refreshTextLayout = (page, r) => {
    updateBubbleVisual(page, r);
    drawBase(page);
    updateBubbleTools(page);
    scheduleHistory(page);
  };
  if (els.bubbleWrap) {
    els.bubbleWrap.addEventListener('change', () => {
      const page = currentPage();
      const r = selectedRegion(page);
      if (!r) return;
      r.wrapping = sanitizeWrapping(els.bubbleWrap.value);
      refreshTextLayout(page, r);
    });
  }
  if (els.bubbleLineHeight) {
    els.bubbleLineHeight.addEventListener('input', () => {
      const page = currentPage();
      const r = selectedRegion(page);
      if (!r) return;
      r.lineHeight = sanitizeLineHeight(els.bubbleLineHeight.value);
      if (els.bubbleLineHeightVal) els.bubbleLineHeightVal.textContent = String(Math.round(r.lineHeight * 100) / 100);
      refreshTextLayout(page, r);
    });
  }
  if (els.bubbleLineHeightReset) {
    els.bubbleLineHeightReset.addEventListener('click', () => {
      const page = currentPage();
      const r = selectedRegion(page);
      if (!r) return;
      r.lineHeight = LINE_HEIGHT.DEFAULT;
      if (els.bubbleLineHeight) els.bubbleLineHeight.value = String(LINE_HEIGHT.DEFAULT);
      if (els.bubbleLineHeightVal) els.bubbleLineHeightVal.textContent = '1.3';
      refreshTextLayout(page, r);
    });
  }
  if (els.bubbleAutoFit) {
    els.bubbleAutoFit.addEventListener('change', () => {
      const page = currentPage();
      const r = selectedRegion(page);
      if (!r) return;
      r.autoFit = Boolean(els.bubbleAutoFit.checked);
      refreshTextLayout(page, r);
      toast(r.autoFit ? 'Auto Fit: เปิด — ระบบจะหาขนาดตัวอักษรที่พอดีกล่อง' : 'Auto Fit: ปิด — ใช้ขนาดตัวอักษรที่ผู้ใช้กำหนด (ค่าเดิมยังอยู่)');
    });
  }

  // Style only the selected letters inside the bubble (colour, size, font...).
  if (els.selColor) {
    const selRegion = () => selectedRegion(currentPage());
    els.selColor.addEventListener('input', () => {
      const r = selRegion();
      if (!r) return;
      applySelectionPatch(r, { color: els.selColor.value.toLowerCase(), color2: null });
    });
    els.selSize.addEventListener('change', () => {
      const r = selRegion();
      if (!r) return;
      const v = els.selSize.value;
      applySelectionPatch(r, { size: v === '' ? undefined : Number(v) / 100 });
    });
    els.selFont.addEventListener('change', () => {
      const r = selRegion();
      if (!r) return;
      const v = els.selFont.value;
      applySelectionPatch(r, { font: v === '' ? undefined : v });
    });
    els.selBold.addEventListener('click', () => {
      const r = selRegion();
      if (!r) return;
      const cur = selectionStyleAt(r, currentBubbleSelection(r));
      applySelectionPatch(r, { bold: !(cur && cur.st.bold) });
    });
    els.selItalic.addEventListener('click', () => {
      const r = selRegion();
      if (!r) return;
      const cur = selectionStyleAt(r, currentBubbleSelection(r));
      applySelectionPatch(r, { italic: !(cur && cur.st.italic) });
    });
    els.selReset.addEventListener('click', () => {
      const r = selRegion();
      if (!r) return;
      applySelectionPatch(r, null, true);
    });
  }

  els.bubbleResetBtn.addEventListener('click', () => {
    const page = currentPage();
    const r = selectedRegion(page);
    if (!r) return;
    r.rot = 0;
    r.skewX = 0;
    r.skewY = 0;
    r.angle = 0;
    updateBubbleVisual(page, r);
    updateBubbleTools(page);
    drawBase(page);
  });

  if (els.bubbleRecleanBtn) {
    els.bubbleRecleanBtn.addEventListener('click', () => {
      const page = currentPage();
      const r = selectedRegion(page);
      if (!r) return;
      const [id] = dependencies(page, r);
      if (id) applySelectedCleanBox(page, id);
    });
  }

  els.pickColorBtn.addEventListener('click', () => {
    const page = currentPage();
    if (!page || !selectedRegion(page)) return;
    state.pickColor = !state.pickColor;
    if (state.pickColor) stopCleanMode();
    els.pickColorBtn.classList.toggle('active', state.pickColor);
    els.overlay.classList.toggle('picking', state.pickColor);
    if (state.pickColor) toast('คลิกบนรูปเพื่อดูดสีพื้นหลังมาใช้กับกล่องนี้');
  });

  els.bubbleImgBtn.addEventListener('click', () => els.bubbleImgInput.click());
  els.bubbleImgInput.addEventListener('change', async () => {
    const file = els.bubbleImgInput.files[0];
    els.bubbleImgInput.value = '';
    const page = currentPage();
    const r = selectedRegion(page);
    if (!file || !r) return;
    try {
      const url = await fileToDataUrl(file);
      const img = await loadImage(url);
      r.image = url;
      r._img = img;
      drawBase(page);
      renderOverlays(page);
      renderBubbleList(page);
      syncEditorMeta(page);
      toggleButtons();
      toast('ใส่รูปในกล่องแล้ว');
    } catch {
      toast('เปิดไฟล์รูปไม่สำเร็จ', true);
    }
  });
  const st = state.style;
  els.stylePreset.addEventListener('change', () => { st.preset = els.stylePreset.value; });
  els.styleAutoTrim.addEventListener('change', () => { st.autoTrim = els.styleAutoTrim.checked; });
  els.styleFont.addEventListener('input', () => {
    const size = clamp(Number(els.styleFont.value) || 14, AUTO_FIT_LIMITS.MIN_PX, AUTO_FIT_LIMITS.MAX_PX);
    els.styleFontVal.textContent = size + 'px';
    const page = currentPage();
    const r = page ? selectedRegion(page) : null;
    if (r) {
      // Change only the selected bubble's text size; other bubbles keep theirs.
      r.fontSize = size;
      updateBubbleVisual(page, r);
      drawBase(page);
      return;
    }
    // No bubble selected: put the slider back and tell the user to pick one.
    els.styleFont.value = String(st.fontSize);
    els.styleFontVal.textContent = st.fontSize + 'px';
    toast('เลือกบับเบิลก่อน แล้วจึงเปลี่ยนขนาดตัวอักษรของบับเบิลนั้น');
  });
  els.styleTextColor.addEventListener('input', () => {
    const color = els.styleTextColor.value.toLowerCase();
    els.styleTextHex.textContent = color.toUpperCase();
    const page = currentPage();
    const r = page ? selectedRegion(page) : null;
    if (r) {
      // Change only the selected bubble. Other bubbles keep their own colour.
      r.color = color;
      const el = els.overlay.querySelector(`.bubble[data-id="${r.id}"] .bubble-edit`);
      if (el) el.style.color = color;
      drawBase(page);
      return;
    }
    st.textColor = color;
    st.colorTouched = true;
    toast('เลือกบับเบิลก่อน แล้วจึงเปลี่ยนสีตัวอักษรของบับเบิลนั้น');
  });
  els.styleBoxColor.addEventListener('input', () => {
    const color = els.styleBoxColor.value.toLowerCase();
    els.styleBoxHex.textContent = color.toUpperCase();
    const page = currentPage();
    const r = page ? selectedRegion(page) : null;
    if (r) {
      // Change only the selected bubble. Other bubbles keep their own colour.
      r.fill = color;
      drawBase(page);
      return;
    }
    st.boxColor = color;
    st.boxTouched = true;
    toast('เลือกบับเบิลก่อน แล้วจึงเปลี่ยนสีพื้นหลังของบับเบิลนั้น');
  });
  els.styleOpacity.addEventListener('input', () => {
    const page = currentPage();
    const r = page ? selectedRegion(page) : null;
    const v = clamp(Number(els.styleOpacity.value) || 0, 0, 100);
    els.styleOpacityVal.textContent = v + '%';
    if (r) {
      r.opacity = v;
    } else {
      st.opacity = v;
    }
    drawBase(page);
  });
  els.styleOutline.addEventListener('change', () => {
    st.outline = els.styleOutline.checked;
    applyOverlayFonts(currentPage());
    const cp = currentPage();
    if (cp) drawBase(cp);
  });
  els.styleStrokeColor.addEventListener('input', () => {
    st.strokeColor = els.styleStrokeColor.value.toLowerCase();
    els.styleStrokeHex.textContent = st.strokeColor.toUpperCase();
    applyOverlayFonts(currentPage());
    const cp = currentPage();
    if (cp) drawBase(cp);
  });

  els.bubbleImgClearBtn.addEventListener('click', () => {
    const page = currentPage();
    const r = selectedRegion(page);
    if (!r) return;
    r.image = null;
    r._img = null;
    drawBase(page);
    renderOverlays(page);
    renderBubbleList(page);
    syncEditorMeta(page);
    toggleButtons();
  });

  els.showOriginal.addEventListener('change', () => setShowOriginal(els.showOriginal.checked));

  els.langSelect.addEventListener('change', () => {
    state.lang = els.langSelect.value;
    applyOverlayFonts(currentPage());
    const cp = currentPage();
    if (cp) drawBase(cp);
  });

  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(() => applyOverlayFonts(currentPage()));
    ro.observe(els.stage);
  } else {
    window.addEventListener('resize', () => applyOverlayFonts(currentPage()));
  }
}

/* =========================================================
   Project home
   ========================================================= */

const ICON_IMG = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="M21 15l-5-5-8 8"/></svg>';
const ICON_PAGES = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 00-2 2v14a2 2 0 002 2h10a2 2 0 002-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/></svg>';
const ICON_CLOCK = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>';

function formatThaiDate(ts) {
  const d = new Date(ts);
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear() + 543}`;
}

function renderRoute() {
  els.homeView.hidden = state.view !== 'home';
  els.chaptersView.hidden = state.view !== 'chapters';
  els.shell.hidden = state.view !== 'workspace';
}

function renderHome() {
  els.projectCount.textContent = String(state.projects.length);
  els.projectEmpty.hidden = state.projects.length > 0;
  els.projectGrid.innerHTML = '';
  state.projects.forEach((p) => {
    const card = document.createElement('div');
    card.className = 'project-card';
    card.tabIndex = 0;
    card.dataset.id = p.id;

    const icon = document.createElement('div');
    icon.className = 'pc-icon';
    icon.innerHTML = ICON_IMG;

    const name = document.createElement('div');
    name.className = 'pc-name';
    name.textContent = p.name;
    name.title = p.name;

    const divider = document.createElement('div');
    divider.className = 'pc-divider';

    const meta = document.createElement('div');
    meta.className = 'pc-meta';
    const pages = document.createElement('span');
    pages.className = 'pc-meta-item';
    pages.innerHTML = ICON_PAGES;
    const chapterCount = (p.chapters || []).length;
    const pageCount = (p.chapters || []).reduce((sum, c) => sum + c.pages.length, 0);
    pages.append(`${chapterCount} ตอน · ${pageCount} หน้า`);
    const date = document.createElement('span');
    date.className = 'pc-meta-item';
    date.innerHTML = ICON_CLOCK;
    date.append(formatThaiDate(p.createdAt));
    meta.append(pages, date);

    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'icon-btn pc-del';
    del.textContent = '×';
    del.title = 'ลบโปรเจกต์นี้';
    del.addEventListener('click', (e) => {
      e.stopPropagation();
      deleteProject(p.id);
    });

    card.append(icon, name, divider, meta, del);
    card.addEventListener('click', () => openProject(p.id));
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openProject(p.id);
      }
    });
    els.projectGrid.append(card);
  });
}

function openProjectModal() {
  els.projectNameInput.value = '';
  els.projectModal.hidden = false;
  setTimeout(() => els.projectNameInput.focus(), 20);
}

function closeProjectModal() {
  els.projectModal.hidden = true;
}

function createProject() {
  const name = els.projectNameInput.value.trim() || `เรื่องที่ ${state.projects.length + 1}`;
  const project = { id: uid(), name, createdAt: Date.now(), chapters: [], glossary: [] };
  state.projects.unshift(project);
  closeProjectModal();
  openProject(project.id);
}

function deleteProject(id) {
  const idx = state.projects.findIndex((p) => p.id === id);
  if (idx < 0) return;
  const [project] = state.projects.splice(idx, 1);
  if (project) {
    (project.chapters || []).forEach((c) => c.pages.forEach((p) => URL.revokeObjectURL(p.src)));
  }
  renderHome();
}

// Open a project: show its chapter (episode) list first.
function openProject(id) {
  const project = state.projects.find((p) => p.id === id);
  if (!project) return;
  stopCleanMode();
  state.currentProjectId = id;
  state.currentChapterId = null;
  state.pages = [];
  state.currentId = null;
  state.selectedId = null;
  state.showOriginal = false;
  state.view = 'chapters';
  els.exportMenu.hidden = true;
  renderRoute();
  renderChapters();
  setTimeout(() => els.chapterNameInput.focus(), 30);
}

function renderChapters() {
  const project = currentProject();
  if (!project) return;
  const chapters = project.chapters || [];
  els.chaptersProjectName.textContent = project.name;
  els.chaptersCountLabel.textContent = String(chapters.length);
  els.chapterEmpty.hidden = chapters.length > 0;
  els.chapterGrid.innerHTML = '';
  chapters.forEach((ch, i) => {
    const card = document.createElement('div');
    card.className = 'chapter-card';
    card.tabIndex = 0;
    card.dataset.id = ch.id;

    const num = document.createElement('div');
    num.className = 'cc-num';
    num.textContent = String(i + 1);

    const body = document.createElement('div');
    body.className = 'cc-body';
    const name = document.createElement('div');
    name.className = 'cc-name';
    name.textContent = ch.name;
    name.title = ch.name;
    const meta = document.createElement('div');
    meta.className = 'cc-meta';
    meta.innerHTML = ICON_PAGES;
    meta.append(`${ch.pages.length} หน้า`);
    meta.insertAdjacentHTML('beforeend', ICON_CLOCK);
    meta.append(formatThaiDate(ch.createdAt));
    body.append(name, meta);

    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'icon-btn pc-del';
    del.textContent = '×';
    del.title = 'ลบตอนนี้';
    del.addEventListener('click', (e) => {
      e.stopPropagation();
      deleteChapter(ch.id);
    });

    card.append(num, body, del);
    card.addEventListener('click', () => openChapter(ch.id));
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openChapter(ch.id);
      }
    });
    els.chapterGrid.append(card);
  });
}

function createChapter() {
  const project = currentProject();
  if (!project) return;
  if (!Array.isArray(project.chapters)) project.chapters = [];
  const name = els.chapterNameInput.value.trim() || `ตอนที่ ${project.chapters.length + 1}`;
  const chapter = { id: uid(), name, createdAt: Date.now(), pages: [] };
  project.chapters.push(chapter);
  els.chapterNameInput.value = '';
  openChapter(chapter.id);
  toast(`สร้าง "${name}" แล้ว — อัปโหลดหน้ามังงะเพื่อเริ่มแปล`);
}

function deleteChapter(id) {
  const project = currentProject();
  if (!project) return;
  const idx = (project.chapters || []).findIndex((c) => c.id === id);
  if (idx < 0) return;
  const [chapter] = project.chapters.splice(idx, 1);
  if (chapter) chapter.pages.forEach((p) => URL.revokeObjectURL(p.src));
  renderChapters();
}

function openChapter(id) {
  const project = currentProject();
  const chapter = project && (project.chapters || []).find((c) => c.id === id);
  if (!chapter) return;
  state.currentChapterId = id;
  state.view = 'workspace';
  state.pages = chapter.pages;
  state.currentId = state.pages[0]?.id || null;
  state.showOriginal = false;
  state.selectedId = null;
  els.exportMenu.hidden = true;
  els.termForm.hidden = true;
  renderRoute();
  renderAll();
  renderMemory();
  renderGlossary();
}

// Back from the editor: return to the chapter list of the same project.
function leaveChapter() {
  if (state.view !== 'workspace') return;
  stopCleanMode();
  state.view = 'chapters';
  state.currentChapterId = null;
  state.pages = [];
  state.currentId = null;
  state.selectedId = null;
  state.showOriginal = false;
  els.exportMenu.hidden = true;
  renderRoute();
  renderChapters();
}

function goHome() {
  stopCleanMode();
  state.view = 'home';
  state.currentProjectId = null;
  state.currentChapterId = null;
  state.pages = [];
  state.currentId = null;
  state.selectedId = null;
  state.showOriginal = false;
  els.exportMenu.hidden = true;
  renderRoute();
  renderHome();
  renderAll();
}

/* =========================================================
   Job progress + cancel
   ========================================================= */

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

function escapeHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function jobStart(label) {
  state.job = { label, pct: 0, cancel: false, ctrl: null };
  els.jobBar.hidden = false;
  els.jobLabel.textContent = label;
  els.jobFill.style.width = '0%';
  els.jobCancelBtn.disabled = false;
  els.jobCancelBtn.textContent = 'ยกเลิก';
}

function jobSet(label, pct) {
  if (!state.job) return;
  if (label) {
    state.job.label = label;
    els.jobLabel.textContent = label;
  }
  if (Number.isFinite(pct)) {
    state.job.pct = pct;
    els.jobFill.style.width = clamp(Math.round(pct), 0, 100) + '%';
  }
}

function jobEnd() {
  state.job = null;
  if (els.jobBar) els.jobBar.hidden = true;
}

function jobCancelled() {
  return Boolean(state.job && state.job.cancel);
}

function cancelJob() {
  if (!state.job) return;
  state.job.cancel = true;
  try { state.job.ctrl?.abort(); } catch {}
  els.jobLabel.textContent = 'กำลังยกเลิก...';
  els.jobCancelBtn.disabled = true;
}

/* =========================================================
   Undo / Redo (per page)
   ========================================================= */

function cloneSnapRegion(r) {
  const c = { ...r, box: { ...r.box } };
  if (Array.isArray(r.shapeFrac)) c.shapeFrac = r.shapeFrac.map((p) => [...p]);
  if (Array.isArray(r.shape)) c.shape = r.shape.map((p) => [...p]);
  if (Array.isArray(r.parts)) {
    c.parts = r.parts.map((p) => ({
      ...p,
      runs: Array.isArray(p.runs) ? p.runs.map((x) => ({ ...x, style: x && x.style ? { ...x.style } : x && x.style })) : p.runs,
    }));
  }
  if (Array.isArray(r.offset)) c.offset = [...r.offset];
  return c;
}

function snapshotPage(page) {
  return {
    regions: page.regions.map(cloneSnapRegion),
    cleans: (page.cleans || []).map((c) => ({ ...c, box: { ...c.box } })),
    selectedId: state.selectedId,
  };
}

function cloneSnapshot(snap) {
  return {
    regions: snap.regions.map(cloneSnapRegion),
    cleans: snap.cleans.map((c) => ({ ...c, box: { ...c.box } })),
    selectedId: snap.selectedId,
  };
}

function commitHistory(page) {
  if (!page) return;
  ensurePageModel(page);
  // Legacy combined stack kept for compatibility (snapshotPage/restoreSnapshot).
  if (!Array.isArray(page._undo)) page._undo = [];
  if (!Array.isArray(page._redo)) page._redo = [];
  page._undo.push(snapshotPage(page));
  if (page._undo.length > 40) page._undo.shift();
  page._redo = [];
  // Separated histories. Duplicate consecutive states are skipped.
  const ts = snapshotTextState(page);
  if (ts && ts.key !== page._lastTextKey) {
    historyPush(page.textHistory, ts, 40);
    page._lastTextKey = ts.key;
  }
  const cs = snapshotCleaningState(page);
  if (cs && cs.key !== page._lastCleanSnapKey) {
    historyPush(page.cleaningHistory, cs, 25);
    page._lastCleanSnapKey = cs.key;
  }
  updateUndoButtons();
}

function scheduleHistory(page) {
  if (!page) return;
  clearTimeout(page._histTimer);
  page._histTimer = setTimeout(() => commitHistory(page), 600);
}

function restoreSnapshot(page, snap) {
  page.regions = snap.regions.map(cloneSnapRegion);
  page.cleans = snap.cleans.map((c) => ({ ...c, box: { ...c.box } }));
  state.selectedId = snap.selectedId && page.regions.some((r) => r.id === snap.selectedId) ? snap.selectedId : null;
}

function updateUndoButtons() {
  const page = currentPage();
  const textCan = Boolean(page && historyCanUndo(page.textHistory));
  const textRedo = Boolean(page && historyCanRedo(page.textHistory));
  const cleanCan = Boolean(page && historyCanUndo(page.cleaningHistory));
  const cleanRedo = Boolean(page && historyCanRedo(page.cleaningHistory));
  const onClean = state.activeTab === 'clean';
  if (els.undoBtn) els.undoBtn.disabled = !(onClean ? cleanCan : textCan);
  if (els.redoBtn) els.redoBtn.disabled = !(onClean ? cleanRedo : textRedo);
  if (els.textUndoBtn) els.textUndoBtn.disabled = !textCan;
  if (els.textRedoBtn) els.textRedoBtn.disabled = !textRedo;
  if (els.cleanUndoBtn) els.cleanUndoBtn.disabled = !cleanCan;
  if (els.cleanRedoBtn) els.cleanRedoBtn.disabled = !cleanRedo;
}

function afterHistory(page) {
  drawBase(page);
  if (els.overlay && els.bubbleList) {
    renderOverlays(page);
    renderBubbleList(page);
    syncEditorMeta(page);
    renderCleanPanel();
    toggleButtons();
  }
  updateUndoButtons();
}

// Text-only undo/redo: restores text content, style and text geometry only.
function undoText(page = currentPage()) {
  if (!page || page._maskBusy) return false;
  ensurePageModel(page);
  const target = historyUndo(page.textHistory, snapshotTextState(page));
  if (!target) {
    toast('ไม่มีรายการ Undo ข้อความ');
    return false;
  }
  restoreTextState(page, target);
  page._lastTextKey = null;
  afterHistory(page);
  return true;
}

function redoText(page = currentPage()) {
  if (!page || page._maskBusy) return false;
  ensurePageModel(page);
  const target = historyRedo(page.textHistory, snapshotTextState(page));
  if (!target) {
    toast('ไม่มีรายการ Redo ข้อความ');
    return false;
  }
  restoreTextState(page, target);
  page._lastTextKey = null;
  afterHistory(page);
  return true;
}

// Cleaning-only undo/redo: restores CleaningBoxes, manual cleans, imgClean
// reference and cleaning flags. Text is not touched.
function undoCleaning(page = currentPage()) {
  if (!page || page._maskBusy) return false;
  ensurePageModel(page);
  const target = historyUndo(page.cleaningHistory, snapshotCleaningState(page));
  if (!target) {
    toast('ไม่มีรายการ Undo คลีน');
    return false;
  }
  restoreCleaningState(page, target);
  page._lastCleanSnapKey = target.key;
  afterHistory(page);
  return true;
}

function redoCleaning(page = currentPage()) {
  if (!page || page._maskBusy) return false;
  ensurePageModel(page);
  const target = historyRedo(page.cleaningHistory, snapshotCleaningState(page));
  if (!target) {
    toast('ไม่มีรายการ Redo คลีน');
    return false;
  }
  restoreCleaningState(page, target);
  page._lastCleanSnapKey = target.key;
  afterHistory(page);
  return true;
}

// Global Undo/Redo follow the active tab: cleaning tab -> cleaning history,
// otherwise text history. The two histories never mix.
function undoPage() {
  const page = currentPage();
  if (!page) return;
  if (state.activeTab === 'clean') undoCleaning(page);
  else undoText(page);
}

function redoPage() {
  const page = currentPage();
  if (!page) return;
  if (state.activeTab === 'clean') redoCleaning(page);
  else redoText(page);
}

/* =========================================================
   Browser cleaning engine
   Runs fully in the browser (Canvas + ImageData + JS inpainting).
   No AI call and no API cost. Existing peelFill() is kept and reused.
   ========================================================= */

const CLEAN_MODE_LABELS = {
  auto: 'อัตโนมัติ',
  flat: 'Flat Color Fill',
  gradient: 'Gradient Fill',
  texture: 'Texture Inpainting',
  edge: 'Edge Preservation',
  adaptive: 'Adaptive Inpainting',
};

// Manual Mask cleaning: erase the painted mask on the page artwork. The page
// is processed in 512 px tiles with a 24 px margin, one tile at a time, so a
// very tall webtoon page does not need one huge pixel buffer.
let maskPatchSeq = 0;

async function applyMaskClean(page, maskCanvas, onProgress, isCancelled, opts = {}) {
  const W = page.width;
  const H = page.height;
  const base = page.imgClean || (() => {
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    c.getContext('2d').drawImage(page.img, 0, 0);
    return c;
  })();
  const mctx = maskCanvas.getContext('2d', { willReadFrequently: true });

  // Scan the mask alpha in strips (no full-page ImageData at once, so tall
  // webtoon pages stay light on memory) to find the area that was painted.
  let minX = W;
  let minY = H;
  let maxX = -1;
  let maxY = -1;
  let count = 0;
  const STRIP = 256;
  for (let sy = 0; sy < H; sy += STRIP) {
    const sh = Math.min(STRIP, H - sy);
    const strip = mctx.getImageData(0, sy, W, sh).data;
    for (let y = 0; y < sh; y++) {
      const row = y * W * 4;
      for (let x = 0; x < W; x++) {
        if (strip[row + x * 4 + 3] <= 128) continue;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        const yy = sy + y;
        if (yy < minY) minY = yy;
        if (yy > maxY) maxY = yy;
        count++;
      }
    }
  }
  if (!count) return { ok: false, error: 'ยังไม่ได้ระบาย Mask บนภาพ' };
  // Phase 5.0.14 (F-02): the painted mask is an explicit user selection with
  // no bubble boundary. It must still be finite and bounded to the page
  // (reject a mask that covers almost the whole page).
  if (!Number.isFinite(count) || count > W * H * CLEAN_SAFETY.maxBoxPageRatio) {
    return { ok: false, error: 'Mask ใหญ่เกินพื้นที่ที่ปลอดภัย (เกิน ' + Math.round(CLEAN_SAFETY.maxBoxPageRatio * 100) + '% ของหน้า)' };
  }

  // Strength controls the smoothing of the repair only. Phase 5.0.11 (P0.4):
  // the painted mask is no longer expanded, so the repair cannot creep past
  // the area the user painted.
  const strength = clamp(Number(state.clean.strength) || 0, 0, 100);
  const dil = 0;
  minX = Math.max(0, minX - dil);
  minY = Math.max(0, minY - dil);
  maxX = Math.min(W - 1, maxX + dil);
  maxY = Math.min(H - 1, maxY + dil);

  const out = document.createElement('canvas');
  out.width = W;
  out.height = H;
  const octx = out.getContext('2d', { willReadFrequently: true });
  octx.drawImage(base, 0, 0);
  const pad = 24;
  const TILE = 512;
  const cols = Math.ceil((maxX - minX + 1) / TILE);
  const rows = Math.ceil((maxY - minY + 1) / TILE);
  const total = cols * rows;
  let done = 0;
  for (let ty = 0; ty < rows; ty++) {
    for (let tx = 0; tx < cols; tx++) {
      if (jobCancelled() || (isCancelled && isCancelled())) return { ok: false, cancelled: true };
      const cx0 = minX + tx * TILE;
      const cy0 = minY + ty * TILE;
      const cx1 = Math.min(W - 1, cx0 + TILE - 1);
      const cy1 = Math.min(H - 1, cy0 + TILE - 1);
      const x0 = Math.max(0, cx0 - pad);
      const y0 = Math.max(0, cy0 - pad);
      const x1 = Math.min(W - 1, cx1 + pad);
      const y1 = Math.min(H - 1, cy1 + pad);
      const w = x1 - x0 + 1;
      const h = y1 - y0 + 1;
      // The mask is read for the whole padded window, so masked pixels in the
      // margin are never used as colour sources (that used to bleed old text
      // ink into the repair). Only the tile core is written back.
      const mimg = mctx.getImageData(x0, y0, w, h).data;
      let mask = new Uint8Array(w * h);
      let mc = 0;
      for (let i = 0; i < w * h; i++) {
        if (mimg[i * 4 + 3] > 128) { mask[i] = 1; mc++; }
      }
      if (mc && dil) {
        mask = dilateMask(mask, w, h, dil);
        mc = 0;
        for (let i = 0; i < mask.length; i++) if (mask[i]) mc++;
      }
      if (mc) {
        const img = octx.getImageData(x0, y0, w, h);
        const d = img.data;
        const n = w * h;
        const R = new Float32Array(n);
        const G = new Float32Array(n);
        const B = new Float32Array(n);
        let sr = 0;
        let sg = 0;
        let sb = 0;
        let cnt = 0;
        for (let i = 0; i < n; i++) {
          const j = i * 4;
          if (!mask[i]) { sr += d[j]; sg += d[j + 1]; sb += d[j + 2]; cnt++; }
        }
        const ar = cnt ? sr / cnt : 128;
        const ag = cnt ? sg / cnt : 128;
        const ab = cnt ? sb / cnt : 128;
        for (let i = 0; i < n; i++) {
          const j = i * 4;
          if (mask[i]) { R[i] = ar; G[i] = ag; B[i] = ab; }
          else { R[i] = d[j]; G[i] = d[j + 1]; B[i] = d[j + 2]; }
        }
        const srcR3 = new Float32Array(n), srcG3 = new Float32Array(n), srcB3 = new Float32Array(n);
        for (let i = 0; i < n; i++) { const j = i * 4; srcR3[i] = d[j]; srcG3[i] = d[j + 1]; srcB3[i] = d[j + 2]; }
        if (opts.guard?.safe) {
          R.fill(opts.guard.color[0]); G.fill(opts.guard.color[1]); B.fill(opts.guard.color[2]);
        } else fillInpaint(R, G, B, mask, w, h, state.clean.mode, strength, 4, srcR3, srcG3, srcB3);
        // Write back the tile core only; margin pixels stay as they were.
        const rx0 = cx0 - x0;
        const ry0 = cy0 - y0;
        const rx1 = cx1 - x0;
        const ry1 = cy1 - y0;
        for (let y = ry0; y <= ry1; y++) {
          const row = y * w;
          for (let x = rx0; x <= rx1; x++) {
            const i = row + x;
            if (!mask[i]) continue;
            const j = i * 4;
            d[j] = Math.round(clamp(R[i], 0, 255));
            d[j + 1] = Math.round(clamp(G[i], 0, 255));
            d[j + 2] = Math.round(clamp(B[i], 0, 255));
            d[j + 3] = 255;
          }
        }
        octx.putImageData(img, x0, y0);
      }
      done++;
      if (onProgress) onProgress(done / total);
      await tick(0);
    }
  }
  // Phase 5.0.20 — per-box ownership: when a CleaningBox owns this mask, only
  // the masked pixels are stored as an immutable patch on that box. The shared
  // page.imgClean / cleanHistory are NOT touched, so reverting or deleting this
  // box cannot change any other box's result.
  if (opts.ownerBoxId) {
    const pw = maxX - minX + 1;
    const ph = maxY - minY + 1;
    if (pw < 1 || ph < 1) return { ok: false, error: 'ไม่พบพิกเซลที่ถูก Mask' };
    const patchCanvas = document.createElement('canvas');
    patchCanvas.width = pw;
    patchCanvas.height = ph;
    const pctx = patchCanvas.getContext('2d', { willReadFrequently: true });
    const pimg = pctx.createImageData(pw, ph);
    const pd = pimg.data;
    const md = mctx.getImageData(minX, minY, pw, ph).data;
    const od = octx.getImageData(minX, minY, pw, ph).data;
    let copied = 0;
    for (let i = 0; i < pw * ph; i++) {
      if (md[i * 4 + 3] <= 128) continue;
      const j = i * 4;
      const x = minX + i % pw, y = minY + Math.floor(i / pw);
      if (opts.polygon && !pointInPoly(x+.5,y+.5,opts.polygon)) continue;
      if (opts.guard?.safe && !opts.guard.safe[boundaryIndex(opts.guard,x,y)]) continue;
      pd[j] = od[j];
      pd[j + 1] = od[j + 1];
      pd[j + 2] = od[j + 2];
      pd[j + 3] = 255;
      copied++;
    }
    if (!copied) return { ok: false, error: 'ไม่พบพิกเซลที่ถูก Mask' };
    pctx.putImageData(pimg, 0, 0);
    maskPatchSeq += 1;
    const patch = {
      id: 'maskpatch-' + maskPatchSeq,
      owner: opts.ownerBoxId,
      pageId: page.id,
      geometry: opts.geometry,
      canvas: patchCanvas,
      x: minX,
      y: minY,
      w: pw,
      h: ph,
      mode: state.clean.mode,
      strength,
      createdAt: Date.now(),
    };
    return { ok: true, patch };
  }
  // Legacy page-level Mask result (no CleaningBox owner): kept for backward
  // compatibility. The Mask Editor opened from the Clean tab uses this path.
  // Keep the previous cleaned image (or null on the first apply) so the user
  // can restore step by step. Do not store the base canvas instead.
  if (!Array.isArray(page.cleanHistory)) page.cleanHistory = [];
  page.cleanHistory.push(page.imgClean || null);
  page.imgClean = out;
  page._imgCleanRev = (page._imgCleanRev || 0) + 1;
  page.cleaningLayer = null;
  page._cleaningLayerKey = null;
  return { ok: true };
}

// Active (visible) CleaningBox whose result currently paints on the layer.
function cleanBoxIsActive(b) {
  if (!b || b.reverted || b.pendingApply) return false;
  if (b.kind === 'region' && b.settings && b.settings.place === 'none') return false;
  return Boolean(b.status === CLEAN_STATUS.APPLIED
    || (b.result && (b.result.patch || b.result.kind === 'manual'))
    || (b.kind === 'manual' && b.legacyCleanId));
}

// Apply a painted mask to ONE CleaningBox. The mask is clipped to the box
// outline (never outside), an overlap fail-safe blocks boxes that overlap
// another active box, and the previous result of this box stays untouched
// until the new result is ready (atomic replace).
async function applyMaskToBox(page, boxId, maskCanvas, onProgress, isCancelled) {
  if (!page) return { ok: false, error: 'ไม่พบหน้า' };
  ensurePageModel(page);
  const b = (page.cleaningBoxes || []).find((x) => x && x.id === boxId);
  if (!b) return { ok: false, error: 'ไม่พบ Cleaning Box' };
  // Overlap fail-safe: a mask result may never change pixels of another active
  // cleaning box. If boxes overlap, refuse and keep every result as it was.
  const myPoly = cleanBoxPoly(b);
  for (const o of page.cleaningBoxes || []) {
    if (!o || o === b || !cleanBoxIsActive(o)) continue;
    if (polygonsOverlap(myPoly, cleanBoxPoly(o))) {
      return { ok: false, error: 'Cleaning Box ซ้อนกับ Cleaning Box อื่น จึงไม่คลีนเพื่อความปลอดภัย (Overlap Fail-Safe)' };
    }
  }
  // Clip the painted mask to the selected box outline.
  const clipped = document.createElement('canvas');
  clipped.width = page.width;
  clipped.height = page.height;
  const cctx = clipped.getContext('2d');
  cctx.drawImage(maskCanvas, 0, 0);
  cctx.globalCompositeOperation = 'destination-in';
  cctx.fillStyle = '#000';
  cctx.beginPath();
  myPoly.forEach(([x, y], i) => (i ? cctx.lineTo(x, y) : cctx.moveTo(x, y)));
  cctx.closePath();
  cctx.fill();
  cctx.globalCompositeOperation = 'source-over';
  const geometry = geometryKey(b);
  const oldResult = b.result;
  const guard = inspectBox(page,b);
  let trimmed = false;
  if (guard.safe) {
    const {x,y,w,h,safe} = guard;
    const original = getSrcCanvas(page).getContext('2d').getImageData(x,y,w,h).data;
    const paint = cctx.getImageData(x,y,w,h);
    for (let i=0;i<safe.length;i++) {
      if (safe[i] && guard.color.some((v,c)=>v!==original[4*i+c])) continue;
      if (!safe[i] && paint.data[4*i+3]) trimmed = true;
      paint.data[4*i+3] = 0;
    }
    cctx.clearRect(0,0,page.width,page.height);
    cctx.putImageData(paint,x,y);
    if (trimmed && !paint.data.some((v,i)=>i%4===3 && v>128))
      return {ok:false,error:'พื้นที่คลีนชนขอบบับเบิล ไม่พบพื้นที่คลีนที่ปลอดภัย'};
    if (trimmed) toast('พื้นที่คลีนถูกจำกัดเพื่อรักษาขอบ กรุณาตรวจสอบ Mask');
  }
  if (guard.reason === 'invalid-boundary-window' || guard.outlineEvidence)
    return {ok:false,error:'ไม่สามารถยืนยันขอบ กรุณาปรับ Polygon หรือ Mask'};
  const res = await applyMaskClean(page, clipped, onProgress, isCancelled, {
    ownerBoxId: b.id, guard, polygon: myPoly, geometry,
  });
  if (isCancelled?.() || !page.cleaningBoxes.includes(b) || geometryKey(b) !== geometry || b.result !== oldResult)
    return { ok: false, cancelled: true };

  if (!res || !res.ok) return res || { ok: false, error: 'คลีนไม่สำเร็จ' };
  // Atomic replace: only now does the box point at the new patch.
  invalidateReview(b);
  b.result = {
    kind: 'mask',
    verified: true,
    owner: b.id,
    mode: state.clean.mode,
    strength: state.clean.strength,
    patch: res.patch,
  };
  b.status = CLEAN_STATUS.APPLIED;
  b.reverted = false;
  b.pendingApply = false;
  b.reasons = [];
  b._spec = null;
  b.updatedAt = Date.now();
  page.cleaningLayer = null;
  page._cleaningLayerKey = null;
  return { ok: true, patch: res.patch };
}

// Validate a polygon edited by the user (drag / add / remove vertex).
// Returns { ok: true, polygon } or { ok: false, reason }.
function validateEditedPolygon(pts, page, box = null) {
  const W = page?.width || 0;
  const H = page?.height || 0;
  const clean = sanitizePolygon(pts, W, H);
  if (!clean) {
    if (!Array.isArray(pts) || pts.length < 3) return { ok: false, reason: 'ต้องมีอย่างน้อย 3 จุด' };
    for (const [x, y] of pts || []) {
      if (!Number.isFinite(x) || !Number.isFinite(y)) return { ok: false, reason: 'พิกัดไม่เป็นจำนวนจริง' };
      if (x < 0 || x > W || y < 0 || y > H) return { ok: false, reason: 'พิกัดออกนอกภาพ' };
    }
    return { ok: false, reason: 'พื้นที่ Polygon เป็นศูนย์หรือรูปทรงใช้ไม่ได้' };
  }
  for (let i = 0; i < clean.length; i++) {
    for (let j = i + 1; j < clean.length; j++) {
      if (Math.hypot(clean[i][0] - clean[j][0], clean[i][1] - clean[j][1]) < 1.5) {
        return { ok: false, reason: 'มีจุดซ้ำกัน (Duplicate Vertex)' };
      }
    }
  }
  if (polygonSelfIntersects(clean)) return { ok: false, reason: 'รูป Polygon ตัดกันเอง (Self-intersection)' };
  const v = validateCleaningPolygon(clean, W, H);
  if (!v || v.status === 'invalid') return { ok: false, reason: 'Polygon ไม่ผ่านการตรวจสอบความปลอดภัย' };
  if (box) {
    // Keep the polygon tied to its box bounds for the overlay handles.
    const xs = clean.map((p) => p[0]);
    const ys = clean.map((p) => p[1]);
    void xs; void ys;
  }
  return { ok: true, polygon: clean };
}

// Redraw every page after the artwork changed (mask cleaning / restore).
function refreshAfterArt() {
  for (const p of state.pages) refreshSheet(p);
  const page = currentPage();
  if (!page) return;
  renderOverlays(page);
  renderBubbleList(page);
  syncEditorMeta(page);
  renderCleanPanel();
  updateUndoButtons();
  toggleButtons();
}

function revertClean(page) {
  if (page?._autoCleanPending) return;
  if (!page || !Array.isArray(page.cleanHistory) || !page.cleanHistory.length) {
    toast('ไม่มีภาพก่อนคลีนให้คืนค่า', true);
    return;
  }
  const prev = page.cleanHistory.pop();
  // Restore the exact previous cleaned image. null means the original page.
  page.imgClean = prev || null;
  page._imgCleanRev = (page._imgCleanRev || 0) + 1;
  page.cleaningLayer = null;
  page._cleaningLayerKey = null;
  refreshAfterArt();
  drawBase(page);
  renderCleanPanel();
  toast('คืนค่าภาพก่อนคลีนแล้ว');
}

// "เริ่มคลีนหน้าใหม่": re-clean every bubble of this page with the current mode.
function recleanPage() {
  const page = currentPage();
  if (!page || page._maskBusy || page.status === 'translating') return;
  const list = page.regions.filter(r => r.visible && !r.independent && (r.place || 'auto') === 'auto'
    && page.cleaningBoxes.some(b => b.legacyRegionId === r.id && b.result?.kind !== 'mask'));
  if (!list.length) {
    toast('ไม่มีกล่องข้อความในหน้านี้ให้คลีนใหม่', true);
    return;
  }
  ensurePageModel(page);
  const previous = new Map();
  for (const b of page.cleaningBoxes) {
    if (b.result?.kind === 'mask' || !list.some(r => r.id === b.legacyRegionId)) continue;
    if (b.result) previous.set(b.id, { ...b });
    updateCleaningBox(page, b.id, { pendingApply: false, reverted: false, resetResult: true, status: CLEAN_STATUS.PENDING });
  }
  page._cleaningLayerKey = null;
  ensureCleaningLayer(page);
  for (const b of page.cleaningBoxes) {
    if (b.status !== CLEAN_STATUS.APPLIED && previous.has(b.id)) {
      Object.assign(b, previous.get(b.id));
      page._cleaningLayerKey = null;
    }
  }
  drawBase(page);
  commitHistory(page);
  renderOverlays(page);
  renderBubbleList(page);
  applyOverlayFonts(page);
  updateBubbleTools(page);
  renderCleanPanel();
  toast(`เริ่มคลีนใหม่ ${list.length} กล่อง ด้วยโหมด ${CLEAN_MODE_LABELS[state.clean.mode] || state.clean.mode}`);
}

function renderCleanPanel() {
  if (els.cleanModeSel) els.cleanModeSel.value = state.clean.mode;
  if (els.cleanStrength) els.cleanStrength.value = String(state.clean.strength);
  if (els.cleanStrengthVal) els.cleanStrengthVal.textContent = String(state.clean.strength);
  const page = currentPage();
  if (els.revertCleanBtn) els.revertCleanBtn.disabled = !(page && Array.isArray(page.cleanHistory) && page.cleanHistory.length);
  if (els.recleanPageBtn) els.recleanPageBtn.disabled = !page || page.status === 'translating';
  if (els.openMaskBtn) els.openMaskBtn.disabled = !page || page.status === 'translating';
  if (els.openCompareBtn) els.openCompareBtn.disabled = !page;
  if (!els.cleanPageList) return;
  els.cleanPageList.innerHTML = '';
  if (els.cleanPageCount) els.cleanPageCount.textContent = `${state.pages.length} หน้า`;
  if (!state.pages.length) {
    const e = document.createElement('div');
    e.className = 'bl-empty';
    e.textContent = 'ยังไม่มีหน้าในตอนนี้';
    els.cleanPageList.append(e);
    return;
  }
  state.pages.forEach((p, i) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'cp-item' + (p.id === state.currentId ? ' active' : '');
    btn.title = 'คลิกเพื่อไปหน้านี้';
    const name = document.createElement('span');
    name.className = 'cp-name';
    name.textContent = `${i + 1}. ${p.name}`;
    const st = document.createElement('span');
    let cls = '';
    let label = 'รอแปล';
    const cleaned = Boolean(p.imgClean || (p.cleans || []).length
      || (p.cleaningBoxes || []).some((b) => b && b.status === CLEAN_STATUS.APPLIED));
    if (p.status === 'translating') { cls = 'busy'; label = p.progress || 'กำลังแปล...'; }
    else if (p.status === 'error') { cls = 'err'; label = 'ผิดพลาด'; }
    else if (p.status === 'done' || (p.regions || []).some((r) => hasContent(r))) { cls = cleaned ? 'cleaned' : 'done'; label = cleaned ? 'แปล+คลีนแล้ว' : 'แปลแล้ว'; }
    else if (cleaned) { cls = 'cleaned'; label = 'คลีนแล้ว'; }
    st.className = 'cp-state ' + cls;
    st.textContent = label;
    btn.append(name, st);
    btn.addEventListener('click', () => selectPage(p.id));
    els.cleanPageList.append(btn);
  });
  // Phase 5.0.11 (P0.7): show how many bubbles were not cleaned automatically
  // because their boundary failed the safety check.
  const blockedRegions = (page && page.regions ? page.regions : [])
    .filter((r) => r.visible && r._cleanSafety && r._cleanSafety.status !== 'verified').length;
  const blockedBoxes = (page && Array.isArray(page.cleaningBoxes) ? page.cleaningBoxes : [])
    .filter((b) => b && (b.status === CLEAN_STATUS.BLOCKED || b.status === CLEAN_STATUS.ERROR)).length;
  const blocked = Math.max(blockedRegions, blockedBoxes);
  if (blocked > 0) {
    const note = document.createElement('div');
    note.className = 'bl-empty';
    note.textContent = `มี ${blocked} รายการที่ระบบไม่คลีนอัตโนมัติ (ขอบเขตไม่ผ่านการตรวจสอบ) — ใช้กรอบคลีนหรือ Mask Editor แก้เอง`;
    els.cleanPageList.append(note);
  }
}

// Export page checklist (the unchecked pages go into state.exportSel).
function renderExportPageList() {
  if (!els.exportPageList) return;
  els.exportPageList.innerHTML = '';
  if (els.exportTextChk) els.exportTextChk.checked = state.exportText !== false;
  const pages = exportablePages();
  if (!state.exportSel) state.exportSel = new Set();
  if (!pages.length) return;
  pages.forEach((p, i) => {
    const label = document.createElement('label');
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = !state.exportSel.has(p.id);
    cb.addEventListener('change', () => {
      if (cb.checked) state.exportSel.delete(p.id);
      else state.exportSel.add(p.id);
    });
    const name = document.createElement('span');
    name.className = 'ep-name';
    name.textContent = `${i + 1}. ${p.name}`;
    label.title = p.name;
    label.append(cb, name);
    els.exportPageList.append(label);
  });
}

/* =========================================================
   Manual Mask Editor
   ========================================================= */

const maskEd = {
  applyRunId: 0,
  pageId: null,
  tool: 'brush',
  size: 24,
  hard: 85,
  zoom: 1,
  showMask: true,
  strokes: [],
  redo: [],
  drawing: null,
  panStart: null,
  spaceDown: false,
  layer: null,
  cancelApply: false,
  // Phase 5.0.19: when the Mask Editor was opened from a CleaningBox, the
  // painted mask is clipped to that box and the result is reported on it.
  targetCleanId: null,
  // Phase 3.1: track whether an Apply is running, so the close button can stay
  // enabled (to cancel) without tearing down the editor mid-run.
  applying: false,
  closeRequested: false,
};

function maskZoomFitValue(page) {
  const vw = Math.max(200, (els.maskViewport?.clientWidth || 800) - 24);
  const vh = Math.max(200, Math.min(window.innerHeight * 0.6, 640));
  return clamp(Math.min(vw / page.width, vh / page.height), 0.05, 4);
}

function setMaskInfo(text) {
  if (els.maskInfo) els.maskInfo.textContent = text;
}

function maskApplyZoom() {
  const page = currentPage();
  if (!page) return;
  els.maskCanvas.style.width = Math.max(1, Math.round(page.width * maskEd.zoom)) + 'px';
  els.maskCanvas.style.height = 'auto';
  els.maskZoomLabel.textContent = Math.round(maskEd.zoom * 100) + '%';
}

function maskToolUi() {
  els.maskBrushBtn.classList.toggle('active', maskEd.tool === 'brush');
  els.maskEraserBtn.classList.toggle('active', maskEd.tool === 'eraser');
  els.maskPanBtn.classList.toggle('active', maskEd.tool === 'pan');
  els.maskCanvas.classList.toggle('panning', maskEd.tool === 'pan');
  els.maskUndoBtn.disabled = !maskEd.strokes.length;
  els.maskRedoBtn.disabled = !maskEd.redo.length;
  els.maskPreviewBtn.classList.toggle('active', maskEd.showMask);
  els.maskPreviewBtn.textContent = maskEd.showMask ? 'ซ่อน Mask' : 'แสดง Mask';
}

function maskDrawStroke(ctx, s) {
  ctx.save();
  ctx.globalCompositeOperation = s.tool === 'eraser' ? 'destination-out' : 'source-over';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const r = Math.max(1, s.size / 2);
  const hard = clamp(s.hard / 100, 0, 1);
  const stamp = (x, y) => {
    if (hard >= 0.99) {
      ctx.fillStyle = 'rgba(255,48,48,1)';
    } else {
      const g = ctx.createRadialGradient(x, y, Math.max(0, r * hard), x, y, r);
      g.addColorStop(0, 'rgba(255,48,48,1)');
      g.addColorStop(1, 'rgba(255,48,48,0)');
      ctx.fillStyle = g;
    }
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  };
  const pts = s.points;
  if (pts.length === 1) {
    stamp(pts[0][0], pts[0][1]);
  } else {
    const step = Math.max(1, r * 0.35);
    for (let i = 1; i < pts.length; i++) {
      const [x0, y0] = pts[i - 1];
      const [x1, y1] = pts[i];
      const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / step));
      for (let k = 0; k <= n; k++) stamp(x0 + (x1 - x0) * (k / n), y0 + (y1 - y0) * (k / n));
    }
  }
  ctx.restore();
}

function maskReplay() {
  const layer = maskEd.layer;
  if (!layer) return;
  const lctx = layer.getContext('2d');
  lctx.clearRect(0, 0, layer.width, layer.height);
  for (const s of maskEd.strokes) maskDrawStroke(lctx, s);
}

function maskRender() {
  const page = currentPage();
  if (!page || !maskEd.layer || maskEd.pageId !== page.id) return;
  const cv = els.maskCanvas;
  const ctx = cv.getContext('2d');
  ctx.clearRect(0, 0, cv.width, cv.height);
  ctx.drawImage(artSource(page), 0, 0, cv.width, cv.height);
  if (maskEd.showMask) ctx.drawImage(maskEd.layer, 0, 0);
  if (maskEd.showMask && maskEd.residual?.length) {
    ctx.save();
    ctx.fillStyle='rgba(224,26,125,.85)';
    for(const [x,y,width] of maskEd.residual) ctx.fillRect(x,y,width,1);
    ctx.restore();
  }
  if (maskEd.showMask && maskEd.protection) {
    const {overlay,x,y} = maskEd.protection;
    ctx.drawImage(overlay,x,y);
  }
  // Show which CleaningBox the painted mask is clipped to.
  if (maskEd.targetCleanId) {
    const tb = (page.cleaningBoxes || []).find((b) => b && b.id === maskEd.targetCleanId);
    if (tb) {
      ctx.save();
      ctx.strokeStyle = '#7c3aed';
      ctx.lineWidth = Math.max(2, Math.round(Math.min(cv.width, cv.height) * 0.004));
      ctx.setLineDash([8, 6]);
      const poly = cleanBoxPoly(tb);
      ctx.beginPath();
      poly.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.closePath();
      ctx.stroke();
      ctx.restore();
    }
  }
}

function maskPointFromEvent(e) {
  const cv = els.maskCanvas;
  const rect = cv.getBoundingClientRect();
  if (!rect.width || !rect.height) return null;
  return {
    x: clamp((e.clientX - rect.left) / rect.width * cv.width, 0, cv.width),
    y: clamp((e.clientY - rect.top) / rect.height * cv.height, 0, cv.height),
  };
}

function maskOpen(targetCleanId = null) {
  const page = currentPage();
  if (!page) return;
  if (page.status === 'translating') {
    toast('หน้านี้กำลังแปลอยู่ รอสักครู่', true);
    return;
  }
  maskEd.targetCleanId = targetCleanId || null;
  maskEd.pageId = page.id;
  maskEd.protection = null;
  const target = targetCleanId && page.cleaningBoxes.find(b=>b.id===targetCleanId);
  maskEd.residual = target?.result?.glyphReview?.spans || null;
  if (target) {
    const guard = inspectBox(page,target);
    if (guard.safe) {
      const overlay = document.createElement('canvas');
      overlay.width = guard.w;
      overlay.height = guard.h;
      const ctx = overlay.getContext('2d');
      const pixels = ctx.createImageData(guard.w,guard.h);
      for (let i=0;i<guard.safe.length;i++) {
        if (guard.geometry[i] && !guard.safe[i]) pixels.data.set([255,30,30,115],4*i);
      }
      ctx.putImageData(pixels,0,0);
      maskEd.protection = {overlay,x:guard.x,y:guard.y};
      toast('สีแดงคือพื้นที่ป้องกันขอบและหางบับเบิล');
    } else toast('ยังไม่สามารถยืนยันขอบบับเบิล กรุณาตรวจสอบ Mask');
  }
  maskEd.tool = 'brush';
  maskEd.showMask = true;
  maskEd.strokes = [];
  maskEd.redo = [];
  maskEd.drawing = null;
  maskEd.panStart = null;
  maskEd.cancelApply = false;
  const cv = els.maskCanvas;
  cv.width = page.width;
  cv.height = page.height;
  maskEd.layer = document.createElement('canvas');
  maskEd.layer.width = page.width;
  maskEd.layer.height = page.height;
  els.maskModal.hidden = false;
  els.maskMode.value = state.clean.mode;
  els.maskSize.value = String(maskEd.size);
  els.maskSizeVal.textContent = String(maskEd.size);
  els.maskHard.value = String(maskEd.hard);
  els.maskHardVal.textContent = String(maskEd.hard);
  maskEd.zoom = maskZoomFitValue(page);
  maskToolUi();
  maskApplyZoom();
  maskRender();
  setMaskInfo(targetCleanId
    ? 'ใช้แปรงเล็กระบายเฉพาะตัวอักษรในกรอบที่เลือก เลี่ยงเส้นขอบและลายภาพ แล้วกด Apply Cleaning เพื่อแทนผลของกล่องนี้'
    : 'ระบายเฉพาะตัวอักษรที่ต้องการลบ แล้วกด Apply Cleaning');
}

function maskClose() {
  // While an Apply is running, the close button only requests a cancel; the
  // modal and its mask layer stay alive until the run finishes safely.
  if (maskEd.applying) {
    maskEd.cancelApply = true;
    maskEd.closeRequested = true;
    setMaskInfo('กำลังยกเลิก... (รอสักครู่)');
    return;
  }
  maskEd.cancelApply = true;
  maskEd.applyRunId = (maskEd.applyRunId || 0) + 1;
  maskEd.drawing = null;
  maskEd.panStart = null;
  els.maskModal.hidden = true;
  maskEd.pageId = null;
  maskEd.layer = null;
  maskEd.strokes = [];
  maskEd.redo = [];
  maskEd.closeRequested = false;
  maskEd.protection = null;
  maskEd.residual = null;
  maskEd.targetCleanId = null;
}

/* =========================================================
   Before / After Preview
   ========================================================= */

const compareState = { pageId: null, zoom: 1, mode: 'split', split: 50, before: null, after: null, dragging: false };

function compareBaseWidth() {
  const before = compareState.before;
  if (!before) return 1;
  return compareState.mode === 'side' ? before.width * 2 : before.width;
}

function compareApplyZoom() {
  if (!compareState.before) return;
  const baseW = compareBaseWidth();
  els.compareCanvas.style.width = Math.max(1, Math.round(baseW * compareState.zoom)) + 'px';
  els.compareCanvas.style.height = 'auto';
  els.compareZoomLabel.textContent = Math.round(compareState.zoom * 100) + '%';
}

function compareFit() {
  if (!compareState.before) return;
  const vw = Math.max(200, (els.compareViewport?.clientWidth || 900) - 26);
  compareState.zoom = clamp(vw / compareBaseWidth(), 0.05, 4);
  compareApplyZoom();
}

function compareRender() {
  const { before, after } = compareState;
  if (!before || !after) return;
  const W = before.width;
  const H = before.height;
  const cv = els.compareCanvas;
  const mode = compareState.mode;
  cv.width = mode === 'side' ? W * 2 : W;
  cv.height = H;
  const ctx = cv.getContext('2d');
  ctx.clearRect(0, 0, cv.width, cv.height);
  const fontSize = Math.max(14, Math.round(Math.min(W, 2000) * 0.018));
  const tag = (text, x, y, align) => {
    ctx.save();
    ctx.font = `bold ${fontSize}px sans-serif`;
    ctx.textAlign = align;
    ctx.textBaseline = 'top';
    const tw = ctx.measureText(text).width;
    const pad = Math.round(fontSize * 0.45);
    const tx = align === 'right' ? x - tw - pad * 2 : x;
    ctx.fillStyle = 'rgba(24,18,52,0.72)';
    ctx.fillRect(tx, y, tw + pad * 2, fontSize + pad * 1.4);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(text, align === 'right' ? x - pad : x + pad, y + pad * 0.7);
    ctx.restore();
  };
  if (mode === 'side') {
    ctx.drawImage(before, 0, 0);
    ctx.drawImage(after, W, 0);
    ctx.fillStyle = '#7c3aed';
    ctx.fillRect(W - 2, 0, 4, H);
    tag('ก่อนคลีน (ต้นฉบับ)', 10, 10, 'left');
    tag('หลังคลีน + ข้อความแปล', W + 10, 10, 'left');
  } else if (mode === 'before') {
    ctx.drawImage(before, 0, 0);
    tag('ก่อนคลีน (ต้นฉบับ)', 10, 10, 'left');
  } else if (mode === 'after') {
    ctx.drawImage(after, 0, 0);
    tag('หลังคลีน + ข้อความแปล', W - 10, 10, 'right');
  } else {
    ctx.drawImage(before, 0, 0);
    const sx = Math.round((clamp(compareState.split, 0, 100) / 100) * W);
    ctx.save();
    ctx.beginPath();
    ctx.rect(sx, 0, W - sx, H);
    ctx.clip();
    ctx.drawImage(after, 0, 0);
    ctx.restore();
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(sx - 2, 0, 4, H);
    ctx.fillStyle = '#7c3aed';
    ctx.fillRect(sx - 1, 0, 2, H);
    const rr = Math.max(12, Math.min(24, W * 0.03));
    ctx.beginPath();
    ctx.arc(sx, H / 2, rr, 0, Math.PI * 2);
    ctx.fillStyle = '#7c3aed';
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.font = `bold ${Math.round(rr * 1.05)}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('⇔', sx, H / 2 + 1);
    tag('ก่อนคลีน (ต้นฉบับ)', 10, 10, 'left');
    tag('หลังคลีน + ข้อความแปล', W - 10, 10, 'right');
  }
}

function compareOpen() {
  const page = currentPage();
  if (!page) {
    toast('ยังไม่มีหน้าให้เปรียบเทียบ', true);
    return;
  }
  compareState.pageId = page.id;
  compareState.split = 50;
  const W = page.width;
  const H = page.height;
  try {
    const before = document.createElement('canvas');
    before.width = W;
    before.height = H;
    before.getContext('2d').drawImage(page.img, 0, 0);
    const after = document.createElement('canvas');
    after.width = W;
    after.height = H;
    paintPage(after.getContext('2d'), page, true, { text: state.editorMode !== 'clean' });
    compareState.before = before;
    compareState.after = after;
  } catch (err) {
    toast('สร้างภาพเปรียบเทียบไม่สำเร็จ: ' + (err?.message || err), true);
    return;
  }
  els.compareSlider.value = '50';
  els.compareMode.value = compareState.mode;
  els.compareModal.hidden = false;
  compareFit();
  compareRender();
}

/* =========================================================
   Events for cleaning UI, mask editor, compare, undo and jobs
   ========================================================= */

function bindExtraEvents() {
  if (els.jobCancelBtn) els.jobCancelBtn.addEventListener('click', cancelJob);
  if (els.undoBtn) els.undoBtn.addEventListener('click', undoPage);
  if (els.redoBtn) els.redoBtn.addEventListener('click', redoPage);

  const typing = (t) => t && (t.isContentEditable || /INPUT|TEXTAREA|SELECT/.test(t.tagName || ''));
  window.addEventListener('keydown', (e) => {
    if (!els.maskModal.hidden) {
      if (e.key === 'Escape') { e.preventDefault(); maskClose(); return; }
      if (e.code === 'Space') { maskEd.spaceDown = true; }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) maskRedo(); else maskUndo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); maskRedo(); return; }
      return;
    }
    if (!els.compareModal.hidden && e.key === 'Escape') { compareClose(); return; }
    if (!(e.ctrlKey || e.metaKey) || typing(e.target) || state.view !== 'workspace' || !currentPage()) return;
    const key = e.key.toLowerCase();
    if (key === 'z') { e.preventDefault(); if (e.shiftKey) redoPage(); else undoPage(); }
    else if (key === 'y') { e.preventDefault(); redoPage(); }
  });
  window.addEventListener('keyup', (e) => { if (e.code === 'Space') maskEd.spaceDown = false; });

  if (els.cleanModeSel) els.cleanModeSel.addEventListener('change', () => {
    if (state.pages.some(p => p._autoCleanPending)) {
      els.cleanModeSel.value = state.clean.mode;
      return;
    }
    state.clean.mode = els.cleanModeSel.value;
    changeCleaningSettings();
    if (els.maskMode) els.maskMode.value = state.clean.mode;
    toast(`โหมดคลีน: ${CLEAN_MODE_LABELS[state.clean.mode] || state.clean.mode} · กด "เริ่มคลีนหน้าใหม่" เพื่อใช้กับหน้านี้`);
  });
  if (els.cleanStrength) els.cleanStrength.addEventListener('input', () => {
    if (state.pages.some(p => p._autoCleanPending)) {
      els.cleanStrength.value = String(state.clean.strength);
      return;
    }
    state.clean.strength = clamp(Math.round(Number(els.cleanStrength.value) || 0), 0, 100);
    els.cleanStrengthVal.textContent = String(state.clean.strength);
    changeCleaningSettings();
  });
  if (els.recleanPageBtn) els.recleanPageBtn.addEventListener('click', recleanPage);
  if (els.revertCleanBtn) els.revertCleanBtn.addEventListener('click', () => revertClean(currentPage()));
  if (els.textUndoBtn) els.textUndoBtn.addEventListener('click', () => undoText(currentPage()));
  if (els.textRedoBtn) els.textRedoBtn.addEventListener('click', () => redoText(currentPage()));
  if (els.cleanUndoBtn) els.cleanUndoBtn.addEventListener('click', () => undoCleaning(currentPage()));
  if (els.cleanRedoBtn) els.cleanRedoBtn.addEventListener('click', () => redoCleaning(currentPage()));
  if (els.openMaskBtn) els.openMaskBtn.addEventListener('click', () => maskOpen());
  if (els.openCompareBtn) els.openCompareBtn.addEventListener('click', compareOpen);

  // Phase 5.0.19 — independent editor modes + Cleaning Box panel.
  if (els.modeCleanBtn) els.modeCleanBtn.addEventListener('click', () => setEditorMode('clean'));
  if (els.modeTextBtn) els.modeTextBtn.addEventListener('click', () => setEditorMode('text'));
  if (els.applySelectedCleanBtn) els.applySelectedCleanBtn.addEventListener('click', () => applySelectedCleanBox());
  if (els.revertSelectedCleanBtn) els.revertSelectedCleanBtn.addEventListener('click', () => revertSelectedCleanBox());
  if (els.deleteSelectedCleanBtn) els.deleteSelectedCleanBtn.addEventListener('click', () => deleteSelectedCleanBox());
  if (els.editCleanPolyBtn) els.editCleanPolyBtn.addEventListener('click', () => togglePolyEdit());
  if (els.resetCleanPolyBtn) els.resetCleanPolyBtn.addEventListener('click', () => resetSelectedCleanPoly());
  if (els.addCleanVertexBtn) els.addCleanVertexBtn.addEventListener('click', () => addSelectedPolyVertex());
  if (els.removeCleanVertexBtn) els.removeCleanVertexBtn.addEventListener('click', () => removeSelectedPolyVertex());
  if (els.previewSelectedCleanBtn) els.previewSelectedCleanBtn.addEventListener('click', () => renderCleanPreview());
  if (els.editCleanMaskBtn) els.editCleanMaskBtn.addEventListener('click', () => {
    const b = selectedCleanBox(currentPage());
    if (!b) {
      toast('เลือก Cleaning Box ก่อนแก้ Mask', true);
      return;
    }
    maskOpen(b.id);
  });

  if (els.exportTextChk) els.exportTextChk.addEventListener('change', () => { state.exportText = els.exportTextChk.checked; });

  /* ---------- mask editor events ---------- */
  if (els.maskModal) {
    els.maskBrushBtn.addEventListener('click', () => { maskEd.tool = 'brush'; maskToolUi(); });
    els.maskEraserBtn.addEventListener('click', () => { maskEd.tool = 'eraser'; maskToolUi(); });
    els.maskPanBtn.addEventListener('click', () => { maskEd.tool = 'pan'; maskToolUi(); });
    els.maskSize.addEventListener('input', () => {
      maskEd.size = clamp(Number(els.maskSize.value) || 24, 4, 160);
      els.maskSizeVal.textContent = String(maskEd.size);
    });
    els.maskHard.addEventListener('input', () => {
      maskEd.hard = clamp(Number(els.maskHard.value) || 0, 0, 100);
      els.maskHardVal.textContent = String(maskEd.hard);
    });
    els.maskMode.addEventListener('change', () => {
      state.clean.mode = els.maskMode.value;
      changeCleaningSettings();
      if (els.cleanModeSel) els.cleanModeSel.value = state.clean.mode;
    });
    const maskUndoBtn = els.maskUndoBtn;
    maskUndoBtn.addEventListener('click', maskUndo);
    els.maskRedoBtn.addEventListener('click', maskRedo);
    els.maskClearBtn.addEventListener('click', () => {
      maskEd.strokes = [];
      maskEd.redo = [];
      maskReplay();
      maskRender();
      maskToolUi();
      setMaskInfo('ล้าง Mask แล้ว');
    });
    els.maskPreviewBtn.addEventListener('click', () => {
      maskEd.showMask = !maskEd.showMask;
      maskToolUi();
      maskRender();
    });
    const zoomBy = (f) => {
      const page = currentPage();
      if (!page) return;
      maskEd.zoom = clamp(maskEd.zoom * f, 0.05, 6);
      maskApplyZoom();
    };
    els.maskZoomIn.addEventListener('click', () => zoomBy(1.25));
    els.maskZoomOut.addEventListener('click', () => zoomBy(1 / 1.25));
    els.maskZoomFit.addEventListener('click', () => {
      const page = currentPage();
      if (!page) return;
      maskEd.zoom = maskZoomFitValue(page);
      maskApplyZoom();
    });
    els.maskCloseBtn.addEventListener('click', maskClose);
    els.maskCancelBtn.addEventListener('click', maskClose);
    els.maskModal.addEventListener('click', (e) => { if (e.target === els.maskModal) maskClose(); });

    const cv = els.maskCanvas;
    cv.addEventListener('pointerdown', (e) => {
      if (maskEd.pageId !== state.currentId) return;
      const vp = els.maskViewport;
      if (e.button === 1 || e.button === 2 || maskEd.tool === 'pan' || maskEd.spaceDown) {
        maskEd.panStart = { x: e.clientX, y: e.clientY, left: vp.scrollLeft, top: vp.scrollTop };
        try { cv.setPointerCapture(e.pointerId); } catch {}
        e.preventDefault();
        return;
      }
      if (e.button !== 0) return;
      const p = maskPointFromEvent(e);
      if (!p) return;
      e.preventDefault();
      try { cv.setPointerCapture(e.pointerId); } catch {}
      const stroke = { tool: maskEd.tool === 'eraser' ? 'eraser' : 'brush', size: maskEd.size, hard: maskEd.hard, points: [[p.x, p.y]] };
      maskEd.drawing = stroke;
      maskDrawStroke(maskEd.layer.getContext('2d'), stroke);
      maskRender();
    });
    cv.addEventListener('pointermove', (e) => {
      if (maskEd.panStart) {
        const vp = els.maskViewport;
        vp.scrollLeft = maskEd.panStart.left - (e.clientX - maskEd.panStart.x);
        vp.scrollTop = maskEd.panStart.top - (e.clientY - maskEd.panStart.y);
        return;
      }
      const s = maskEd.drawing;
      if (!s || !maskEd.layer) return;
      const p = maskPointFromEvent(e);
      if (!p) return;
      const last = s.points[s.points.length - 1];
      if (Math.hypot(p.x - last[0], p.y - last[1]) < Math.max(0.6, s.size * 0.08)) return;
      maskDrawStroke(maskEd.layer.getContext('2d'), { tool: s.tool, size: s.size, hard: s.hard, points: [last, [p.x, p.y]] });
      s.points.push([p.x, p.y]);
      maskRender();
    });
    const endMaskStroke = () => {
      if (maskEd.panStart) { maskEd.panStart = null; return; }
      const s = maskEd.drawing;
      if (!s) return;
      maskEd.drawing = null;
      maskEd.strokes.push(s);
      maskEd.redo = [];
      maskToolUi();
    };
    cv.addEventListener('pointerup', endMaskStroke);
    cv.addEventListener('pointercancel', endMaskStroke);
    cv.addEventListener('contextmenu', (e) => e.preventDefault());

    els.maskApplyBtn.addEventListener('click', async () => {
      const page = currentPage();
      if (!page || !maskEd.layer || maskEd.pageId !== page.id) return;
      // Do not start a second Apply while one is still running.
      if (maskEd.applying) return;
      if (!maskEd.strokes.length) {
        toast('ยังไม่ได้ระบาย Mask บนภาพ', true);
        return;
      }
      maskEd.applying = true;
      maskEd.closeRequested = false;
      maskEd.cancelApply = false;
      maskEd.applyRunId = (maskEd.applyRunId || 0) + 1;
      const runId = maskEd.applyRunId;
      const pageId = page.id;
      els.maskApplyBtn.disabled = true;
      // Keep the close button enabled so the user can cancel by clicking it.
      els.maskCloseBtn.disabled = false;
      setMaskInfo('กำลังคลีนตาม Mask... 0%');
      const targetId = maskEd.targetCleanId;
      const onProgress = (frac) => {
        // Stop updating the UI once the user has asked to cancel.
        if (maskEd.cancelApply) return;
        const pct = Math.round(frac * 100);
        els.maskApplyBtn.textContent = `กำลังคลีน ${pct}%`;
        setMaskInfo(`กำลังคลีนตาม Mask... ${pct}% · กดปิดเพื่อยกเลิกได้`);
      };
      // Cancel / page switch race: stop the run when the editor closed, the
      // user cancelled, or the active page changed while the run was working.
      const isCancelled = () => maskEd.cancelApply || maskEd.applyRunId !== runId || state.currentId !== pageId;
      let res;
      page._maskBusy = true;
      page._maskTarget = targetId;
      renderOverlays(page);
      try {
        res = targetId
          ? await applyMaskToBox(page, targetId, maskEd.layer, onProgress, isCancelled)
          : await applyMaskClean(page, maskEd.layer, onProgress, isCancelled);
      } catch {
        res = { ok: false, error: 'คลีนไม่สำเร็จ' };
      } finally {
        page._maskBusy = false;
        page._maskTarget = null;
        if (currentPage() === page) renderOverlays(page);
      }
      maskEd.applying = false;
      els.maskApplyBtn.disabled = false;
      els.maskCloseBtn.disabled = false;
      els.maskApplyBtn.textContent = 'Apply Cleaning';
      const stale = maskEd.applyRunId !== runId || state.currentId !== pageId;
      if (stale) {
        // Editor was closed or page changed during the run: never touch state.
        if (maskEd.closeRequested) { maskEd.closeRequested = false; maskClose(); }
        return;
      }
      if (!res?.ok) {
        if (res?.cancelled) {
          setMaskInfo('ยกเลิกการคลีนแล้ว');
          toast('ยกเลิกการคลีนแล้ว');
          // Close the editor now if the user asked to close during the run.
          if (maskEd.closeRequested) {
            maskEd.closeRequested = false;
            maskClose();
          }
        } else {
          setMaskInfo(res?.error || 'คลีนไม่สำเร็จ');
          toast(res?.error || 'คลีนไม่สำเร็จ', true);
        }
        return;
      }
      // Applied: clear the mask and show the cleaned artwork.
      maskEd.strokes = [];
      maskEd.redo = [];
      maskReplay();
      maskRender();
      maskToolUi();
      if (targetId) {
        // Per-box result: redraw and record cleaning history (text untouched).
        page._cleaningLayerKey = null;
        page.cleaningLayer = null;
        drawBase(page);
        refreshAfterArt();
        drawBase(page);
        commitHistory(page);
        renderOverlays(page);
        updateCleanBoxPanel(page);
        renderCleanPanel();
        syncEditorMeta(page);
        toggleButtons();
        updateUndoButtons();
      } else {
        // Phase 5.0.21 — Legacy page-level mask: record the cleaning history
        // snapshot too, so a later box revert followed by Undo/Redo keeps the
        // legacy mask result instead of silently dropping it.
        commitHistory(page);
        refreshAfterArt();
        drawBase(page);
      }
      setMaskInfo('คลีนตาม Mask แล้ว · ระบายทับต่อได้เลย หรือกดปิด');
      toast('คลีนข้อความตาม Mask แล้ว');
    });
  }

  /* ---------- before / after preview events ---------- */
  if (els.compareModal) {
    els.compareCloseBtn.addEventListener('click', compareClose);
    els.compareModal.addEventListener('click', (e) => { if (e.target === els.compareModal) compareClose(); });
    els.compareMode.addEventListener('change', () => {
      compareState.mode = els.compareMode.value;
      compareFit();
      compareRender();
    });
    els.compareSlider.addEventListener('input', () => {
      compareState.split = clamp(Number(els.compareSlider.value) || 0, 0, 100);
      compareRender();
    });
    const zoomBy = (f) => {
      if (!compareState.before) return;
      compareState.zoom = clamp(compareState.zoom * f, 0.05, 6);
      compareApplyZoom();
    };
    els.compareZoomIn.addEventListener('click', () => zoomBy(1.25));
    els.compareZoomOut.addEventListener('click', () => zoomBy(1 / 1.25));
    els.compareZoomFit.addEventListener('click', compareFit);
    const cv = els.compareCanvas;
    const setSplitFromEvent = (e) => {
      if (compareState.mode !== 'split' || !compareState.before) return;
      const rect = cv.getBoundingClientRect();
      if (!rect.width) return;
      compareState.split = clamp(Math.round(((e.clientX - rect.left) / rect.width) * 100), 0, 100);
      els.compareSlider.value = String(compareState.split);
      compareRender();
    };
    cv.addEventListener('pointerdown', (e) => {
      if (compareState.mode !== 'split') return;
      compareState.dragging = true;
      try { cv.setPointerCapture(e.pointerId); } catch {}
      setSplitFromEvent(e);
    });
    cv.addEventListener('pointermove', (e) => { if (compareState.dragging) setSplitFromEvent(e); });
    const endDrag = () => { compareState.dragging = false; };
    cv.addEventListener('pointerup', endDrag);
    cv.addEventListener('pointercancel', endDrag);
  }
}

function maskUndo() {
  if (!maskEd.strokes.length) return;
  maskEd.redo.push(maskEd.strokes.pop());
  maskReplay();
  maskRender();
  maskToolUi();
}

function maskRedo() {
  if (!maskEd.redo.length) return;
  maskEd.strokes.push(maskEd.redo.pop());
  maskReplay();
  maskRender();
  maskToolUi();
}

function compareClose() {
  els.compareModal.hidden = true;
  compareState.pageId = null;
  compareState.before = null;
  compareState.after = null;
  compareState.dragging = false;
  els.compareCanvas.width = 0;
  els.compareCanvas.height = 0;
}

// Debug hook for the browser E2E tests. State is read-only for assertions;
// addFixtureRegions() only seeds fixture data (same shape as AI translation
// output) and then runs the normal render pipeline.
if (typeof window !== 'undefined') {
  window.__mts = {
    state,
    setTempApiKey(key) { state.tempApiKey = String(key || ''); },
    clearTempApiKey() { state.tempApiKey = ''; },
    getTempApiKey() { return state.tempApiKey; },
    currentPage: () => currentPage(),
    model: { CLEAN_STATUS },
    splitGraphemes(text) { return splitGraphemes(String(text ?? '')); },
    addFixtureRegions(regions) {
      const page = currentPage();
      if (!page || !Array.isArray(regions)) return false;
      ensurePageModel(page);
      page.regions.push(...regions);
      page._cleaningLayerKey = null;
      page.cleaningLayer = null;
      renderEditor();
      commitHistory(page);
      return true;
    },
  };
}

async function init() {
  bindEvents();
  bindExtraEvents();
  state.selectedModel = readSelectedModel();
  try {
    const res = await fetch('/api/config');
    if (res.ok) state.config = await res.json();
  } catch {}
  try {
    const res = await fetch('/api/settings');
    if (res.ok) state.settings = await res.json();
  } catch {}
  renderConfig();
  loadModels();
  renderHome();
  renderRoute();
  renderAll();
  // Re-check text overflow after webfonts finish loading.
  try {
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => { try { applyOverlayFonts(currentPage()); } catch {} });
    }
    if (document.fonts && document.fonts.addEventListener) {
      document.fonts.addEventListener('loadingdone', () => { try { applyOverlayFonts(currentPage()); } catch {} });
    }
  } catch {}
}

init();
