// Phase 5.0.18 — Separated Cleaning / Text page model.
// Pure data helpers (no DOM, no canvas creation). The legacy `regions` and
// `cleans` arrays stay intact as a compatibility layer, while every page also
// owns independent `cleaningBoxes`, `textBoxes`, `cleaningHistory` and
// `textHistory` stores. Canvas references (patches / layer / imgClean) are kept
// by reference, never cloned, so snapshots stay light on memory.

export const MODEL_VERSION = 2;

// Execution success is not evidence that lettering has been removed.
export const QUALITY = Object.freeze({
  NEW: 'unreviewed', REVIEW: 'needs-review', VERIFIED: 'verified',
  APPROVED: 'manual-approved', REJECTED: 'rejected', STALE: 'stale',
});

export function geometryKey(b) {
  return JSON.stringify([b.box, b.polygon, b.shapeFrac, b.rot, b.settings,
    b.cleaningMode, b.glow, b.regionKind, b.cleanConfidence]);
}

export function invalidateReview(b) {
  b.quality = b.result || b.approval ? QUALITY.STALE : QUALITY.NEW;
  b.approval = null;
}

// Called after composition, never by the approval UI. Identity survives an
// equivalent cache rebuild, but not a new Apply, replacement or geometry.
export function registerResult(page, b, signature, mode, strength) {
  if (b.status !== CLEAN_STATUS.APPLIED || b.reverted || b.pendingApply) return;
  if (signature === 'err' || signature === 'empty') {
    b.status = CLEAN_STATUS.ERROR;
    b.reasons = ['result-unavailable'];
    invalidateReview(b);
    return;
  }
  const context = JSON.stringify([page.id, b.id, geometryKey(b), page._imgCleanRev || 0,
    b.result?.patch?.id, signature, mode, strength]);
  if (b.result?.context === context && b.result.revision &&
      b.result.owner === b.id && b.result.pageId === page.id) return;
  b.previousResult = null;
  const changed = Boolean(b.approval);
  b.result = { ...b.result, pageId: page.id, owner: b.id, revision: newId('result'),
    geometry: geometryKey(b), context, baseRevision: page._imgCleanRev || 0, mode, strength };
  b.quality = changed ? QUALITY.STALE : QUALITY.REVIEW;
  b.approval = null;
}

export function reviewable(page, b) {
  const result = b?.result;
  return Boolean(page?.id && b && page.cleaningBoxes.includes(b) && !page._maskBusy &&
    b.status === CLEAN_STATUS.APPLIED && !b.pendingApply && !b.reverted &&
    result?.revision && result.owner === b.id && result.pageId === page.id &&
    result.geometry === geometryKey(b) && result.baseRevision === (page._imgCleanRev || 0) &&
    (result.kind !== 'mask' || (result.patch?.canvas && result.patch.owner === b.id)));
}

export function reviewResult(page, b, action, revision) {
  if (!reviewable(page, b) || revision !== b.result.revision ||
      (action === QUALITY.APPROVED && b.quality === QUALITY.REJECTED) ||
      ![QUALITY.APPROVED, QUALITY.REJECTED, QUALITY.REVIEW].includes(action)) return false;
  b.quality = action;
  b.approval = action === QUALITY.APPROVED ? revision : null;
  return true;
}

export function approved(page, b) {
  return reviewable(page, b) && b.quality === QUALITY.APPROVED && b.approval === b.result.revision;
}

export function dependencies(page, region) {
  if (Array.isArray(region.cleaningIds)) return region.cleaningIds;
  return (page.cleaningBoxes || []).filter(b => b.legacyRegionId === region.id).map(b => b.id);
}

// Regions are the live edit model behind TextBoxes. Cleaning review describes
// the artwork only. A queued automatic attempt briefly holds its own text.
export function geometryNeedsReview(region) {
  return region?.geometry?.status === 'invalid' || region?.geometry?.status === 'uncertain';
}

export function canRenderTextBox(page, item, enabled = true) {
  if (!enabled || !page?.id || !item?.id) return false;
  const region = page.textBoxes?.includes(item)
    ? page.regions?.find(r => r.id === item.legacyRegionId) : item;
  if (!region || !page.regions?.includes(region) || geometryNeedsReview(region) ||
      region.visible === false || page._autoCleanPending?.has(region.id) ||
      !(region.translation?.trim() || region.image)) return false;
  if (region.source === 'ocr' && region.draftPageId !== page.id) return false;
  const { x, y, w, h } = region.box || {};
  return [x, y, w, h].every(Number.isFinite) && w > 0 && h > 0 &&
    x + w > 0 && y + h > 0 && x < page.width && y < page.height;
}

export function stageDraft(page, regions) {
  for (const r of regions) {
    r.source = 'ocr';
    r.ocrStatus = 'detected';
    r.draftPageId = page.id;
    r.translationStatus = r.translation?.trim() ? 'translated' : 'untranslated';
    r.independent = false;
    r.confirmedFree = false;
    r.cleaningIds = ['clean-' + r.id];
  }
  migratePageModel(page);
  syncTextBoxesFromRegions(page);
  const ids = new Set(regions.map(r => r.id));
  for (const b of page.cleaningBoxes) {
    if (ids.has(b.legacyRegionId)) b.pendingApply = true;
  }
}

export const CLEAN_STATUS = Object.freeze({
  PENDING: 'pending',
  PROCESSING: 'processing',
  APPLIED: 'applied',
  BLOCKED: 'blocked',
  ERROR: 'error',
});

// Phase 5.0.20 — Text Wrapping modes. 'word' is the legacy default (wrap at
// word boundaries, fall back to grapheme clusters); 'grapheme' wraps between
// grapheme clusters only; 'nowrap' keeps manual line breaks only.
export const TEXT_WRAPPING = Object.freeze({
  WORD: 'word',
  WRAP: 'word', // legacy alias of WORD (same value keeps old data compatible)
  GRAPHEME: 'grapheme',
  NOWRAP: 'nowrap',
});

// Line height bounds (multiplier of the font size). The legacy layout used
// 1.3, so 1.3 stays the default to keep existing text layout unchanged.
export const LINE_HEIGHT = Object.freeze({
  MIN: 0.8,
  DEFAULT: 1.3,
  MAX: 2.5,
});

export const AUTO_FIT_LIMITS = Object.freeze({
  MIN_PX: 8,
  MAX_PX: 160,
});

export function sanitizeLineHeight(value, fallback = LINE_HEIGHT.DEFAULT) {
  if (value === null || value === undefined || value === '') return fallback;
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.round(Math.min(LINE_HEIGHT.MAX, Math.max(LINE_HEIGHT.MIN, n)) * 100) / 100;
}

export function sanitizeWrapping(value) {
  if (value === TEXT_WRAPPING.GRAPHEME) return TEXT_WRAPPING.GRAPHEME;
  if (value === TEXT_WRAPPING.NOWRAP) return TEXT_WRAPPING.NOWRAP;
  return TEXT_WRAPPING.WORD;
}

export function sanitizeFontSize(value, fallback = null) {
  if (value === null || value === undefined || value === '') return fallback;
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(160, Math.max(6, Math.round(n * 100) / 100));
}

const STATUS_VALUES = new Set(Object.values(CLEAN_STATUS));

let idSeq = 0;

export function newId(prefix = 'id') {
  idSeq += 1;
  return `${prefix}-${Date.now().toString(36)}-${idSeq.toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function num(v, d = 0) {
  return Number.isFinite(+v) ? +v : d;
}

export function cloneBox(b) {
  const src = b || {};
  return { x: num(src.x), y: num(src.y), w: Math.max(0, num(src.w)), h: Math.max(0, num(src.h)) };
}

// Phase 5.0.19 — geometry safety: finite numbers only, a minimum size, and the
// box is clamped inside the page. Returns null for unusable input.
export function sanitizeGeometry(geometry, pageW, pageH, minSize = 6) {
  if (!geometry || typeof geometry !== 'object') return null;
  const W = num(pageW);
  const H = num(pageH);
  if (!(W > 0) || !(H > 0)) return null;
  const min = Math.max(1, Math.min(num(minSize, 6), W, H));
  const rawX = geometry.x;
  const rawY = geometry.y;
  const rawW = geometry.w;
  const rawH = geometry.h;
  if (![rawX, rawY, rawW, rawH].every((v) => Number.isFinite(+v))) return null;
  let w = Math.min(Math.max(+rawW, min), W);
  let h = Math.min(Math.max(+rawH, min), H);
  let x = Math.min(Math.max(+rawX, 0), Math.max(0, W - w));
  let y = Math.min(Math.max(+rawY, 0), Math.max(0, H - h));
  w = Math.min(w, W - x);
  h = Math.min(h, H - y);
  if (!(w >= min) || !(h >= min)) return null;
  if (![x, y, w, h].every(Number.isFinite)) return null;
  return { x, y, w, h };
}

// Validates an edited polygon: at least 3 points, finite coordinates inside the
// page, and a non-zero area. Returns a clean copy or null.
export function sanitizePolygon(poly, pageW, pageH) {
  if (!Array.isArray(poly)) return null;
  const raw = [];
  for (const q of poly) {
    if (!Array.isArray(q) || q.length < 2) return null;
    const x = Number(q[0]);
    const y = Number(q[1]);
    // Reject NaN / Infinity on the raw input BEFORE any numeric coercion
    // (Number(null) or num(NaN) would otherwise silently become 0).
    if (q[0] === null || q[1] === null || q[0] === '' || q[1] === '') return null;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    raw.push([x, y]);
  }
  if (raw.length < 3) return null;
  const W = num(pageW);
  const H = num(pageH);
  for (const [x, y] of raw) {
    if (W > 0 && (x < 0 || x > W)) return null;
    if (H > 0 && (y < 0 || y > H)) return null;
  }
  const pts = raw;
  let area = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    area += pts[j][0] * pts[i][1] - pts[i][0] * pts[j][1];
  }
  if (!(Math.abs(area) / 2 > 0.5)) return null;
  return pts;
}

export function clonePoly(p) {
  if (!Array.isArray(p)) return null;
  const pts = p.filter((q) => Array.isArray(q) && q.length >= 2).map((q) => [num(q[0]), num(q[1])]);
  return pts.length >= 3 ? pts : null;
}

function cloneJson(v) {
  if (v === undefined) return undefined;
  try { return JSON.parse(JSON.stringify(v)); } catch { return v; }
}

/* ============================ Cleaning Box ============================ */

export function createCleaningBox(geometry, opts = {}) {
  const g = cloneBox(geometry);
  const now = opts.now ?? Date.now();
  const s = opts.settings || {};
  const box = {
    id: opts.id || newId('clean'),
    kind: opts.kind === 'manual' ? 'manual' : 'region',
    geometry: g,
    box: g, // alias to the same object so the cleaning engine can read/write it
    polygon: clonePoly(opts.polygon ?? opts.shape ?? null),
    shapeFrac: clonePoly(opts.shapeFrac ?? null),
    mask: opts.mask || null,
    cleaningMode: opts.cleaningMode || 'auto',
    settings: {
      place: opts.place || s.place || 'auto',
      shapeStyle: opts.shapeStyle || s.shapeStyle || 'auto',
      fill: opts.fill || s.fill || '#ffffff',
      artBg: Boolean(opts.artBg ?? s.artBg),
      strength: opts.strength ?? s.strength ?? null,
    },
    status: STATUS_VALUES.has(opts.status) ? opts.status : CLEAN_STATUS.PENDING,
    // Phase 5.0.19: a reverted box, or a box whose geometry/polygon changed
    // after Apply, is skipped by the cleaning layer until the user applies it
    // again. This keeps an old cleaning result from changing silently.
    reverted: Boolean(opts.reverted),
    pendingApply: Boolean(opts.pendingApply),
    // result is owned by this CleaningBox only. { kind: 'mask', patch } is a
    // per-box patch (absolute page coordinates, transparent outside the mask).
    quality: opts.quality || (opts.result ? QUALITY.REVIEW : QUALITY.NEW),
    approval: opts.approval || null,
    result: opts.result || null,
    reasons: Array.isArray(opts.reasons) ? opts.reasons.slice() : [],
    legacyRegionId: opts.legacyRegionId || null,
    legacyCleanId: opts.legacyCleanId || null,
    createdAt: opts.createdAt ?? now,
    updatedAt: opts.updatedAt ?? now,
  };
  if (opts.cleanConfidence !== undefined) box.cleanConfidence = opts.cleanConfidence;
  if (opts.rot !== undefined) box.rot = num(opts.rot);
  if (opts.glow !== undefined) box.glow = Boolean(opts.glow);
  if (opts.regionKind) box.regionKind = opts.regionKind;
  return box;
}

// Region-like cleaning spec stored on the box. The spec keeps the cached patch
// and safety result between renders, so a text edit never re-runs the inpaint.
export function cleaningSpecFor(box) {
  if (!box || !box.box) return null;
  if (box._spec && box._spec._specOwner === box.id) {
    box._spec.box = box.box;
    return box._spec;
  }
  const s = {
    id: 'spec:' + box.id,
    box: box.box,
    shape: box.polygon,
    shapeFrac: box.shapeFrac,
    shapeStyle: box.settings ? box.settings.shapeStyle : 'auto',
    place: box.settings ? box.settings.place : 'auto',
    fill: box.settings ? box.settings.fill : '#ffffff',
    artBg: Boolean(box.settings && box.settings.artBg),
    color: '#141414',
    translation: 'clean', // non-empty so overlap/visibility guards treat it as a content box
    original: '',
    kind: box.regionKind || 'speech',
    glow: Boolean(box.glow),
    rot: num(box.rot),
    moved: false,
    visible: true,
    align: 'center',
    font: 'sans',
    parts: null,
    image: null,
    cleanConfidence: box.cleanConfidence,
    _patch: box.result && box.result.patch ? box.result.patch : null,
    _patchModeKey: box.result && box.result.modeKey ? box.result.modeKey : null,
    _patchRot: box.result && box.result.rot !== undefined ? box.result.rot : null,
    _cleanSafety: null,
    _cleanSafetyKey: '',
    _specOwner: box.id,
  };
  box._spec = s;
  return s;
}

export function cleaningBoxFromRegion(region, opts = {}) {
  if (!region || !region.box) return null;
  const safety = region._cleanSafety;
  const reasons = [];
  let status = CLEAN_STATUS.PENDING;
  if (safety && safety.status && safety.status !== 'verified') {
    status = Array.isArray(safety.reasons) && safety.reasons.includes('inpaint-error')
      ? CLEAN_STATUS.ERROR
      : CLEAN_STATUS.BLOCKED;
    if (Array.isArray(safety.reasons)) reasons.push(...safety.reasons);
  } else if (region._patch && region._patch.canvas) {
    status = CLEAN_STATUS.APPLIED;
  }
  return createCleaningBox(region.box, {
    id: opts.id || ('clean-' + region.id),
    kind: opts.kind || 'region',
    legacyRegionId: region.id,
    polygon: region.shape || null,
    shapeFrac: region.shapeFrac || null,
    place: region.place || 'auto',
    shapeStyle: region.shapeStyle || 'auto',
    fill: region.fill || '#ffffff',
    artBg: region.artBg,
    status,
    reasons,
    result: region._patch ? { patch: region._patch, modeKey: region._patchModeKey || null, rot: region._patchRot ?? null } : null,
    cleanConfidence: region.cleanConfidence,
    rot: region.rot,
    glow: region.glow,
    regionKind: region.kind,
    createdAt: opts.createdAt,
  });
}

export function updateCleaningBox(page, id, patch = {}) {
  if (!page || !Array.isArray(page.cleaningBoxes)) return null;
  const b = page.cleaningBoxes.find((x) => x && x.id === id);
  if (!b) return null;
  let invalidate = false;
  const geom = patch.geometry || patch.box;
  if (geom) {
    Object.assign(b.box, cloneBox(geom)); // mutate in place so spec.box stays linked
    b.geometry = b.box;
    invalidate = true;
  }
  if (patch.polygon !== undefined) { b.polygon = clonePoly(patch.polygon); invalidate = true; }
  if (patch.shapeFrac !== undefined) { b.shapeFrac = clonePoly(patch.shapeFrac); invalidate = true; }
  if (patch.mask !== undefined) { b.mask = patch.mask; invalidate = true; }
  if (patch.cleaningMode !== undefined) { b.cleaningMode = patch.cleaningMode; invalidate = true; }
  if (patch.settings) {
    Object.assign(b.settings, patch.settings);
    invalidate = true;
  }
  if (patch.status !== undefined && STATUS_VALUES.has(patch.status)) b.status = patch.status;
  if (patch.reasons !== undefined) b.reasons = Array.isArray(patch.reasons) ? patch.reasons.slice() : [];
  if (patch.updatedAt !== undefined) b.updatedAt = patch.updatedAt;
  if (patch.result !== undefined) b.result = patch.result;
  if (patch.reverted !== undefined) { b.reverted = Boolean(patch.reverted); invalidate = true; }
  if (patch.pendingApply !== undefined) { b.pendingApply = Boolean(patch.pendingApply); invalidate = true; }
  // resetResult clears the box-owned result. The caller may pass keepPatch to
  // keep the owned patch while forcing a fresh spec (not used by revert/delete).
  if (patch.pendingApply && b.result) b.previousResult = b.result;
  if (patch.resetResult && !patch.keepPatch) { b.result = null; invalidate = true; }
  else if (patch.resetResult) { b._spec = null; invalidate = true; }
  if (invalidate || patch.result !== undefined || (patch.status && patch.status !== CLEAN_STATUS.APPLIED)) invalidateReview(b);
  if (invalidate) {
    b._spec = null; // force a fresh spec; the old cached patch is no longer trusted
    if (patch.status === undefined) b.status = CLEAN_STATUS.PENDING;
    if (patch.reasons === undefined) b.reasons = [];
  }
  b.updatedAt = Date.now();
  return b;
}

// Status-only update (used by the render pipeline); keeps the cached spec.
export function setCleaningBoxStatus(page, id, status, opts = {}) {
  if (!page || !Array.isArray(page.cleaningBoxes)) return null;
  const b = page.cleaningBoxes.find((x) => x && x.id === id);
  if (!b) return null;
  if (status !== undefined && STATUS_VALUES.has(status)) b.status = status;
  if (b.approval && [CLEAN_STATUS.ERROR, CLEAN_STATUS.BLOCKED, CLEAN_STATUS.PENDING].includes(status)) invalidateReview(b);
  if (opts.reasons !== undefined) b.reasons = Array.isArray(opts.reasons) ? opts.reasons.slice() : [];
  if (opts.result !== undefined) b.result = opts.result;
  b.updatedAt = Date.now();
  return b;
}

export function addCleaningBox(page, geometry, opts = {}) {
  if (!page || typeof page !== 'object') return null;
  if (!Array.isArray(page.cleaningBoxes)) page.cleaningBoxes = [];
  const box = createCleaningBox(geometry, opts);
  page.cleaningBoxes.push(box);
  return box;
}

// Deleting a cleaning box never deletes text boxes or regions.
export function deleteCleaningBox(page, id) {
  if (!page || !Array.isArray(page.cleaningBoxes)) return false;
  const b = page.cleaningBoxes.find((x) => x && x.id === id);
  if (!b) return false;
  page.cleaningBoxes = page.cleaningBoxes.filter((x) => x && x.id !== id);
  if (b.kind === 'manual' && b.legacyCleanId && Array.isArray(page.cleans)) {
    page.cleans = page.cleans.filter((c) => c && c.id !== b.legacyCleanId);
  }
  return true;
}

/* ============================== Text Box ============================== */

export function createTextBox(geometry, opts = {}) {
  const g = cloneBox(geometry);
  const now = opts.now ?? Date.now();
  const st = opts.style || {};
  const box = {
    id: opts.id || newId('text'),
    geometry: g,
    box: g,
    content: String(opts.content ?? ''),
    cleaningIds: opts.cleaningIds?.slice(),
    independent: Boolean(opts.independent),
    source: opts.source,
    ocrStatus: opts.ocrStatus,
    translationStatus: opts.translationStatus,
    fontFamily: opts.fontFamily || st.font || 'sans',
    fontSize: opts.fontSize ?? st.fontSize ?? null,
    color: opts.color || st.color || '#141414',
    alignment: opts.alignment || st.align || 'center',
    lineHeight: sanitizeLineHeight(opts.lineHeight ?? st.lineHeight, LINE_HEIGHT.DEFAULT),
    wrapping: sanitizeWrapping(opts.wrapping || st.wrapping || TEXT_WRAPPING.WORD),
    autoFit: Boolean(opts.autoFit ?? st.autoFit),
    style: {
      original: opts.original ?? st.original ?? '',
      bold: opts.bold !== undefined ? Boolean(opts.bold) : (st.bold !== false),
      italic: opts.italic !== undefined ? Boolean(opts.italic) : Boolean(st.italic),
      fontPick: opts.fontPick ?? st.fontPick ?? '',
      color2: opts.color2 ?? st.color2 ?? null,
      gradientAngle: opts.gradientAngle ?? st.gradientAngle ?? 90,
      outlineColor: opts.outlineColor ?? st.outlineColor ?? null,
      glowColor: opts.glowColor ?? st.glowColor ?? null,
      glow: opts.glow !== undefined ? Boolean(opts.glow) : Boolean(st.glow),
      parts: opts.parts !== undefined ? cloneJson(opts.parts) : cloneJson(st.parts ?? null),
      angle: num(opts.angle ?? st.angle),
      size: opts.size ?? st.size ?? 1,
      offset: Array.isArray(opts.offset ?? st.offset) ? [...(opts.offset ?? st.offset)] : [500, 500],
      rot: num(opts.rot ?? st.rot),
      skewX: num(opts.skewX ?? st.skewX),
      skewY: num(opts.skewY ?? st.skewY),
      opacity: opts.opacity ?? st.opacity ?? null,
      image: opts.image ?? st.image ?? null,
      visible: opts.visible !== undefined ? Boolean(opts.visible) : (st.visible !== false),
      kind: opts.kind || st.kind || 'speech',
    },
    legacyRegionId: opts.legacyRegionId || null,
    createdAt: opts.createdAt ?? now,
    updatedAt: opts.updatedAt ?? now,
  };
  return box;
}

export function textBoxFromRegion(region, opts = {}) {
  if (!region) return null;
  return createTextBox(region.box, {
    id: opts.id || region.id,
    legacyRegionId: region.id,
    content: region.translation || '',
    cleaningIds: region.cleaningIds,
    independent: region.independent, source: region.source,
    ocrStatus: region.ocrStatus, translationStatus: region.translationStatus,
    fontFamily: region.font || 'sans',
    fontSize: region.fontSize ?? null,
    color: region.color || '#141414',
    alignment: region.align || 'center',
    lineHeight: sanitizeLineHeight(region.lineHeight, LINE_HEIGHT.DEFAULT),
    wrapping: sanitizeWrapping(region.wrapping),
    autoFit: Boolean(region.autoFit),
    original: region.original || '',
    bold: region.bold !== false,
    italic: Boolean(region.italic),
    fontPick: region.fontPick || '',
    color2: region.color2 ?? null,
    gradientAngle: region.gradientAngle ?? 90,
    outlineColor: region.outlineColor ?? null,
    glowColor: region.glowColor ?? null,
    glow: Boolean(region.glow),
    parts: region.parts ?? null,
    angle: num(region.angle),
    size: region.size ?? 1,
    offset: Array.isArray(region.offset) ? region.offset : [500, 500],
    rot: num(region.rot),
    skewX: num(region.skewX),
    skewY: num(region.skewY),
    opacity: region.opacity ?? null,
    image: region.image ?? null,
    visible: region.visible !== false,
    kind: region.kind || 'speech',
    createdAt: opts.createdAt,
  });
}

export function updateTextBox(page, id, patch = {}) {
  if (!page || !Array.isArray(page.textBoxes)) return null;
  const t = page.textBoxes.find((x) => x && x.id === id);
  if (!t) return null;
  const geom = patch.geometry || patch.box;
  if (geom) {
    Object.assign(t.box, cloneBox(geom));
    t.geometry = t.box;
  }
  if (patch.content !== undefined) t.content = String(patch.content);
  if (patch.fontFamily !== undefined) t.fontFamily = patch.fontFamily;
  if (patch.fontSize !== undefined) t.fontSize = patch.fontSize;
  if (patch.color !== undefined) t.color = patch.color;
  if (patch.alignment !== undefined) t.alignment = patch.alignment;
  if (patch.lineHeight !== undefined) t.lineHeight = sanitizeLineHeight(patch.lineHeight);
  if (patch.wrapping !== undefined) t.wrapping = sanitizeWrapping(patch.wrapping);
  if (patch.autoFit !== undefined) t.autoFit = Boolean(patch.autoFit);
  if (patch.style) Object.assign(t.style, patch.style);
  t.updatedAt = Date.now();
  return t;
}

export function addTextBox(page, geometry, opts = {}) {
  if (!page || typeof page !== 'object') return null;
  if (!Array.isArray(page.textBoxes)) page.textBoxes = [];
  const box = createTextBox(geometry, opts);
  page.textBoxes.push(box);
  return box;
}

// Deleting a text box never deletes cleaning boxes or cleaning results.
export function deleteTextBox(page, id) {
  if (!page || !Array.isArray(page.textBoxes)) return false;
  const before = page.textBoxes.length;
  page.textBoxes = page.textBoxes.filter((x) => x && x.id !== id);
  return page.textBoxes.length !== before;
}

export function findCleaningBoxByRegion(page, regionId) {
  if (!page || !Array.isArray(page.cleaningBoxes)) return null;
  return page.cleaningBoxes.find((b) => b && b.legacyRegionId === regionId) || null;
}

export function findCleaningBoxByClean(page, cleanId) {
  if (!page || !Array.isArray(page.cleaningBoxes)) return null;
  return page.cleaningBoxes.find((b) => b && b.legacyCleanId === cleanId) || null;
}

export function findTextBoxByRegion(page, regionId) {
  if (!page || !Array.isArray(page.textBoxes)) return null;
  return page.textBoxes.find((t) => t && (t.legacyRegionId === regionId || t.id === regionId)) || null;
}

export function syncTextBoxesFromRegions(page) {
  if (!page || !Array.isArray(page.regions)) return 0;
  if (!Array.isArray(page.textBoxes)) page.textBoxes = [];
  let changed = 0;
  const byRegion = new Map(page.textBoxes.filter((t) => t && t.legacyRegionId).map((t) => [t.legacyRegionId, t]));
  for (const r of page.regions) {
    if (!r || !r.id) continue;
    const cur = byRegion.get(r.id);
    if (!cur) {
      const tb = textBoxFromRegion(r);
      page.textBoxes.push(tb);
      byRegion.set(r.id, tb);
      changed++;
      continue;
    }
    const next = textBoxFromRegion(r, { id: cur.id, createdAt: cur.createdAt });
    next.updatedAt = cur.updatedAt;
    Object.assign(cur, next);
  }
  return changed;
}

/* ============================= Migration ============================== */

export function migratePageModel(page) {
  const report = { migrated: false, cleaningBoxes: 0, textBoxes: 0, pageId: null };
  if (!page || typeof page !== 'object') return report;
  report.pageId = page.id || null;
  if (!Array.isArray(page.regions)) page.regions = [];
  if (!Array.isArray(page.cleans)) page.cleans = [];
  if (!Array.isArray(page.cleaningBoxes)) page.cleaningBoxes = [];
  if (!Array.isArray(page.textBoxes)) page.textBoxes = [];
  if (!page.cleaningHistory || !Array.isArray(page.cleaningHistory.undo)) {
    page.cleaningHistory = { undo: [], redo: [], limit: page.cleaningHistory?.limit || 25 };
  }
  if (!Array.isArray(page.cleaningHistory.redo)) page.cleaningHistory.redo = [];
  if (!page.textHistory || !Array.isArray(page.textHistory.undo)) {
    page.textHistory = { undo: [], redo: [], limit: page.textHistory?.limit || 40 };
  }
  if (!Array.isArray(page.textHistory.redo)) page.textHistory.redo = [];
  if (page.cleaningLayer === undefined) page.cleaningLayer = page.imgClean || null;
  if (page.originalImage === undefined) page.originalImage = page.img || null;
  const prevVersion = page._modelVersion || 0;
  // Tombstones: a legacy region/clean is migrated once. If the user later
  // deletes a CleaningBox, migration must not silently create it again.
  if (!(page._migratedRegionIds instanceof Set)) {
    page._migratedRegionIds = new Set(page.textBoxes.filter((t) => t && t.legacyRegionId).map((t) => t.legacyRegionId));
  }
  if (!(page._migratedCleanIds instanceof Set)) {
    page._migratedCleanIds = new Set(page.cleaningBoxes.filter((b) => b && b.legacyCleanId).map((b) => b.legacyCleanId));
  }

  const tbByRegion = new Map(page.textBoxes.filter((t) => t && t.legacyRegionId).map((t) => [t.legacyRegionId, t]));
  const cbByRegion = new Map(page.cleaningBoxes.filter((b) => b && b.legacyRegionId).map((b) => [b.legacyRegionId, b]));
  const cbByClean = new Map(page.cleaningBoxes.filter((b) => b && b.legacyCleanId).map((b) => [b.legacyCleanId, b]));
  for (const r of page.regions) {
    if (!r || !r.id) continue;
    if (!page._migratedRegionIds.has(r.id)) {
      if (!tbByRegion.has(r.id)) {
        const tb = textBoxFromRegion(r);
        page.textBoxes.push(tb);
        tbByRegion.set(r.id, tb);
        report.textBoxes++;
      }
      if (r.source !== 'manual' && !geometryNeedsReview(r) && r.box && !cbByRegion.has(r.id)) {
        const cb = cleaningBoxFromRegion(r, { id: 'clean-' + r.id });
        if (cb) {
          page.cleaningBoxes.push(cb);
          cbByRegion.set(r.id, cb);
          report.cleaningBoxes++;
        }
      }
      page._migratedRegionIds.add(r.id);
    }
  }
  for (const c of page.cleans) {
    if (!c || !c.id || !c.box) continue;
    if (!page._migratedCleanIds.has(c.id)) {
      if (!cbByClean.has(c.id)) {
        const cb = createCleaningBox(c.box, {
          id: 'clean-manual-' + c.id,
          kind: 'manual',
          legacyCleanId: c.id,
          place: 'box',
          status: CLEAN_STATUS.PENDING,
          result: { kind: 'manual' },
        });
        page.cleaningBoxes.push(cb);
        cbByClean.set(c.id, cb);
        report.cleaningBoxes++;
      }
      page._migratedCleanIds.add(c.id);
    }
  }

  for (const b of page.cleaningBoxes) b.quality ??= b.result ? QUALITY.REVIEW : QUALITY.NEW;
  page._modelVersion = MODEL_VERSION;
  report.migrated = prevVersion !== MODEL_VERSION || report.textBoxes > 0 || report.cleaningBoxes > 0;
  return report;
}

/* ======================= Independent History Stores =================== */

export function createHistory(limit = 40) {
  return { undo: [], redo: [], limit };
}

export function historyPush(history, snapshot, limit) {
  if (!history || !snapshot) return false;
  if (!Array.isArray(history.undo)) history.undo = [];
  if (!Array.isArray(history.redo)) history.redo = [];
  history.undo.push(snapshot);
  const lim = limit || history.limit || 40;
  history.limit = lim;
  while (history.undo.length > lim) history.undo.shift();
  history.redo = [];
  return true;
}

export function historyCanUndo(history) {
  return Boolean(history && Array.isArray(history.undo) && history.undo.length > 1);
}

export function historyCanRedo(history) {
  return Boolean(history && Array.isArray(history.redo) && history.redo.length > 0);
}

export function historyUndo(history, currentSnapshot) {
  if (!history || !Array.isArray(history.undo) || history.undo.length < 2) return null;
  if (!Array.isArray(history.redo)) history.redo = [];
  history.redo.push(currentSnapshot);
  history.undo.pop();
  return history.undo[history.undo.length - 1];
}

export function historyRedo(history, currentSnapshot) {
  if (!history || !Array.isArray(history.redo) || !history.redo.length) return null;
  const snap = history.redo.pop();
  if (!Array.isArray(history.undo)) history.undo = [];
  history.undo.push(snap);
  return snap;
}

/* ========================= Text State Snapshot ======================== */

const TEXT_REGION_FIELDS = [
  'translation', 'original', 'parts', 'color', 'color2', 'gradientAngle', 'bold', 'italic',
  'align', 'font', 'fontPick', 'fontSize', 'outlineColor', 'glowColor', 'glow', 'angle',
  'size', 'offset', 'opacity', 'rot', 'skewX', 'skewY', 'image', 'visible', 'kind',
  'lineHeight', 'wrapping', 'autoFit', 'source', 'independent', 'confirmedFree', 'cleaningIds', 'draftPageId', 'ocrStatus', 'translationStatus', 'ocrBox', 'layoutSource', 'ocrSource', 'mappingIssue', 'geometry',
];

function cloneTextRegion(r) {
  const out = { id: r.id };
  for (const f of TEXT_REGION_FIELDS) {
    const v = r[f];
    if (v === undefined) continue;
    if (f === 'parts' || f === 'offset' || f === 'cleaningIds' || f === 'ocrSource' || f === 'geometry') out[f] = cloneJson(v);
    else out[f] = v;
  }
  out.box = cloneBox(r.box);
  if (r._img) out._img = r._img;
  return out;
}

function emptyRegionForText(id) {
  return {
    id,
    box: { x: 0, y: 0, w: 1, h: 1 },
    shape: null,
    shapeFrac: null,
    shapeStyle: 'auto',
    place: 'auto',
    original: '',
    translation: '',
    kind: 'speech',
    fill: '#ffffff',
    color: '#141414',
    color2: null,
    gradientAngle: 90,
    bold: true,
    italic: false,
    align: 'center',
    font: 'sans',
    fontPick: '',
    fontSize: null,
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
}

export function snapshotTextState(page) {
  if (!page) return null;
  syncTextBoxesFromRegions(page);
  const regions = (page.regions || []).map(cloneTextRegion);
  const textBoxes = (page.textBoxes || []).map((tb) => cloneJson(tb));
  const keySource = regions.map(({ _img, ...rest }) => rest);
  const key = JSON.stringify({ regions: keySource, textBoxes });
  return { key, regions, textBoxes };
}

// Restores only text content, style and text geometry. Cleaning boxes, cleans,
// imgClean and the cleaning layer are left untouched.
export function restoreTextState(page, snap) {
  if (!page || !snap) return false;
  const currentById = new Map((page.regions || []).map((r) => [r && r.id, r]));
  const next = [];
  for (const s of snap.regions || []) {
    const cur = currentById.get(s.id);
    const merged = cur || emptyRegionForText(s.id);
    for (const f of TEXT_REGION_FIELDS) {
      if (f in s) merged[f] = (f === 'parts' || f === 'offset' || f === 'cleaningIds') ? cloneJson(s[f]) : s[f];
      else if (['independent', 'confirmedFree', 'cleaningIds', 'source'].includes(f)) delete merged[f];
    }
    merged.box = cloneBox(s.box);
    merged.id = s.id || merged.id;
    if ('_img' in s) merged._img = s._img;
    next.push(merged);
  }
  page.regions = next;
  page.textBoxes = (snap.textBoxes || []).map((tb) => cloneJson(tb));
  return true;
}

/* ======================= Cleaning State Snapshot ====================== */

function cloneCleaningBoxState(b) {
  const copy = {
    id: b.id,
    kind: b.kind,
    geometry: cloneBox(b.box || b.geometry),
    polygon: clonePoly(b.polygon),
    shapeFrac: clonePoly(b.shapeFrac),
    mask: b.mask || null,
    cleaningMode: b.cleaningMode,
    settings: { ...b.settings },
    status: b.status,
    quality: b.quality, approval: b.approval, previousResult: b.previousResult,
    reverted: Boolean(b.reverted),
    pendingApply: Boolean(b.pendingApply),
    reasons: Array.isArray(b.reasons) ? b.reasons.slice() : [],
    legacyRegionId: b.legacyRegionId || null,
    legacyCleanId: b.legacyCleanId || null,
    createdAt: b.createdAt,
    updatedAt: b.updatedAt,
    cleanConfidence: b.cleanConfidence,
    rot: b.rot,
    glow: b.glow,
    regionKind: b.regionKind,
    result: b.result ? { ...b.result } : null,
    _patch: b._spec && b._spec._patch ? b._spec._patch : (b.result && b.result.kind !== 'mask' && b.result.patch ? b.result.patch : null),
    _cleanSafety: b._spec && b._spec._cleanSafety ? { ...b._spec._cleanSafety } : null,
  };
  copy.box = copy.geometry;
  return copy;
}

export function snapshotCleaningState(page) {
  if (!page) return null;
  const boxes = (page.cleaningBoxes || []).map(cloneCleaningBoxState);
  const cleans = (page.cleans || []).map((c) => ({ ...c, box: cloneBox(c.box) }));
  const regionFlags = (page.regions || []).map((r) => ({
    id: r.id,
    place: r.place,
    fill: r.fill,
    shape: clonePoly(r.shape),
    shapeFrac: clonePoly(r.shapeFrac),
    shapeStyle: r.shapeStyle,
    artBg: r.artBg,
    moved: r.moved,
    _patch: r._patch ? { ...r._patch } : null,
    _patchModeKey: r._patchModeKey ?? null,
    _patchRot: r._patchRot ?? null,
    _cleanSafety: r._cleanSafety ? { ...r._cleanSafety } : null,
  }));
  const imgClean = page.imgClean || null;
  const imgCleanRev = page._imgCleanRev || 0;
  const key = JSON.stringify({
    boxes: boxes.map((b) => ({
      id: b.id, kind: b.kind, box: b.box, polygon: b.polygon, shapeFrac: b.shapeFrac,
      quality: b.quality, approval: b.approval, revision: b.result?.revision,
      settings: b.settings, status: b.status, reverted: Boolean(b.reverted), pendingApply: Boolean(b.pendingApply), reasons: b.reasons, cleaningMode: b.cleaningMode,
      legacyRegionId: b.legacyRegionId, legacyCleanId: b.legacyCleanId,
      result: b.result ? {
        kind: b.result.kind || null, mode: b.result.mode, strength: b.result.strength,
        patchId: b.result.patch ? (b.result.patch.id || 'patch') : null,
      } : null,
    })),
    cleans,
    imgCleanRev,
    imgClean: Boolean(imgClean),
  });
  return {
    key,
    cleaningBoxes: boxes,
    cleans,
    regionFlags,
    imgClean,
    imgCleanRev,
    cleanHistory: Array.isArray(page.cleanHistory) ? page.cleanHistory.slice() : [],
  };
}

// Restores only cleaning boxes, manual clean boxes, the persistent cleaning
// base (imgClean reference) and cleaning flags. Text content/style is untouched.
export function restoreCleaningState(page, snap) {
  if (!page || !snap) return false;
  page.cleaningBoxes = (snap.cleaningBoxes || []).map((s) => {
    const b = createCleaningBox(s.box || s.geometry, {
      id: s.id,
      kind: s.kind,
      polygon: s.polygon,
      shapeFrac: s.shapeFrac,
      mask: s.mask,
      cleaningMode: s.cleaningMode,
      settings: s.settings,
      status: s.status, quality: s.quality, approval: s.approval,
      reverted: Boolean(s.reverted),
      pendingApply: Boolean(s.pendingApply),
      result: s.result,
      reasons: s.reasons,
      legacyRegionId: s.legacyRegionId,
      legacyCleanId: s.legacyCleanId,
      createdAt: s.createdAt,
      cleanConfidence: s.cleanConfidence,
      rot: s.rot,
      glow: s.glow,
      regionKind: s.regionKind,
    });
    b.previousResult = s.previousResult;
    b.updatedAt = s.updatedAt ?? b.updatedAt;
    if (s._patch && !(s.result && s.result.kind === 'mask' && s.result.patch)) {
      b.result = { ...(b.result || {}), patch: s._patch };
      const spec = cleaningSpecFor(b);
      spec._patch = s._patch;
      spec._patchModeKey = s.result && s.result.modeKey ? s.result.modeKey : spec._patchModeKey;
      spec._patchRot = s.result && s.result.rot !== undefined ? s.result.rot : spec._patchRot;
      if (s._cleanSafety) {
        spec._cleanSafety = { ...s._cleanSafety };
        spec._cleanSafetyKey = (s._cleanSafety.status || '') + ':' + ((s._cleanSafety.reasons || []).join(','));
      }
    }
    return b;
  });
  page.cleans = (snap.cleans || []).map((c) => ({ ...c, box: cloneBox(c.box) }));
  page.imgClean = snap.imgClean || null;
  page._imgCleanRev = snap.imgCleanRev || 0;
  page.cleanHistory = Array.isArray(snap.cleanHistory) ? snap.cleanHistory.slice() : [];
  page.cleaningLayer = null;
  page._cleaningLayerKey = null;
  if (Array.isArray(snap.regionFlags)) {
    const byId = new Map(snap.regionFlags.map((f) => [f.id, f]));
    for (const r of page.regions || []) {
      const f = byId.get(r.id);
      if (!f) continue;
      r.place = f.place;
      r.fill = f.fill;
      r.shape = clonePoly(f.shape);
      r.shapeFrac = clonePoly(f.shapeFrac);
      r.shapeStyle = f.shapeStyle;
      r.artBg = f.artBg;
      r.moved = f.moved;
      r._patch = f._patch ? { ...f._patch } : null;
      r._patchModeKey = f._patchModeKey;
      r._patchRot = f._patchRot;
      if (f._cleanSafety) r._cleanSafety = { ...f._cleanSafety };
    }
  }
  return true;
}
