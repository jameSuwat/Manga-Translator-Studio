import express from 'express';

// Fallback list shown when no API key is saved yet or the live model list
// cannot be fetched. The live list from Google replaces this once a key works.
export const STATIC_MODELS = [
  'gemini-3.8-flash',
  'gemini-3.5-flash-lite',
  'gemini-3.6-flash',
  'gemini-4-hydrogen',
  'gemini-4-neon',
  'gemini-4-carbon',
  'gemini-helium',
  'gemini-3.1-flash-lite',
  'gemini-3.1-pro-preview',
  'gemini-3-flash-preview',
  'gemini-2.5-flash',
  'gemini-2.5-pro',
  'gemini-2.5-flash-lite',
];

export const LANG_NAMES = {
  th: 'Thai',
  en: 'English',
  ja: 'Japanese',
  zh: 'Chinese (Simplified)',
  ko: 'Korean',
};

const PRESET_HINTS = {
  natural: 'The user prefers natural, casual, conversational dialogue.',
  formal: 'The user prefers a formal, literary or historical tone.',
  comedy: 'The user prefers a light, comedic tone with punchy phrasing.',
  action: 'The user prefers a terse, intense, action-packed tone.',
};

export function buildSystemPrompt(langName, preset, memory = []) {
  const tone = PRESET_HINTS[preset] ? `\nTone preference from the user: ${PRESET_HINTS[preset]}` : '';
  const glossary = memory.length
    ? `\n\nKnown glossary from earlier pages of this project. Whenever a name or term from this list appears in the original text, translate it EXACTLY as given here (same spelling, same target language):\n${memory.map((m) => `- ${m.source} => ${m.translation}`).join('\n')}`
    : '';
  return `You are an expert manga, manhwa and manhua translator and typesetter.
You receive one manga page image. Find every piece of text that belongs to a speech bubble, thought bubble, narration box, caption, sign, or large story-relevant sound effect (SFX). Ignore watermarks, page numbers, credits and tiny background text.

The page may also show text printed directly on the artwork with no bubble: game-like status text, floating captions, glowing labels, system messages, or text on an object (for example on a magic book, a scroll or a screen). Treat EACH separate text block as its own region: one region per line or per separate block of text. When two lines or blocks sit apart from each other, NEVER return one single region that covers both. Never draw a box or shape around the whole object (book, scroll, panel, emblem, page) as if the object were a bubble. A single big symbol or character inside a small emblem is its own region too. Each region gets its own tight box and shape around just its own text, its own bg colour, and its own style (glow, outline, gradient, colour, size). This way the clean step erases only that text and keeps the rest of the artwork intact.

Read the text in the proper reading order for the source language. For Japanese and Chinese panels read right to left, top to bottom, and vertical columns right to left. For Korean read left to right, top to bottom. Use the art and the context to translate the dialogue naturally into ${langName}. Keep the tone, character voice and names consistent. Make the translation short enough to fit the same bubble.${tone}${glossary}

Return ONE JSON object and nothing else, with this exact shape:
{
  "regions": [
    {
      "box": [x0, y0, x1, y1],
      "shape": [[x, y], ...],
      "original": "...",
      "translation": "...",
      "kind": "speech" | "thought" | "narration" | "sfx" | "sign",
      "bg": "#ffffff",
      "color": "#000000",
      "color2": "#d9c7ff" | null,
      "gradientAngle": 90,
      "bold": true,
      "italic": false,
      "align": "center" | "left" | "right",
      "font": "serif" | "sans" | "hand" | "display",
      "glow": false,
      "outline": "#ffffff",
      "glowColor": "#ffd166",
      "angle": 0,
      "size": 1,
      "offset": [500, 500],
      "vertical": true,
      "parts": [
        { "text": "...", "color": "#rrggbb" | null, "color2": "#rrggbb" | null, "gradientAngle": 90, "size": 1, "bold": null, "italic": null, "font": null, "glow": null, "outline": null, "glowColor": null }
      ]
    }
  ],
  "terms": [
    { "source": "...", "translation": "...", "type": "character" | "place" | "technique" | "item" | "org" | "other" }
  ]
}

Rules for the fields:
- All coordinates are integers on a 0-1000 grid relative to the image (x from the left edge, y from the top edge).
- "box": the tight rectangle around the whole bubble or text box that holds the text. "box" and "shape" must describe the SAME bubble: the box is the bounding rectangle of the shape, and the shape must sit inside the box. One region = one text block only; never merge two separate text blocks into one region. Check both against the image before you answer.
- "shape": the outline polygon of the bubble INTERIOR (4 to 10 points, in order around the shape, e.g. 4 points for a rectangle, 8 points for an ellipse). The app fills this polygon to ERASE the original text completely, so the polygon must cover ALL of the text with a small margin (about 1.5% of the image on every side) and stop just inside the bubble border. Never draw a tight polygon around the letters only; cover the whole text block. Do not cross the bubble outline, the tail of the bubble, or background art. When the bubble is round or irregular, use a polygon that follows the inner edge of the bubble. For narration boxes use the full inner rectangle. For text on artwork with no bubble, use a polygon that tightly wraps just that text block (about 2% wider than the letters to include their glow) - do not include surrounding artwork, the whole book, or other text blocks.
- "original": the exact source text. Join the lines of one bubble into one string with single spaces. Do not translate here.
- "translation": the natural ${langName} translation. Use "..." for trailing off. No notes, no romaji, no source text.
- "kind": the text type.
- "bg": the fill colour directly behind the text inside the bubble, as "#rrggbb" (for example "#ffffff" for a white bubble, "#000000" for a black narration box). This colour is painted over the erased text, so it must match the bubble interior exactly, not the ink colour of the letters.
- "color": the colour of the ORIGINAL letters (the text ink) inside the bubble, as "#rrggbb" (for example "#000000" for black letters, "#ffffff" for white letters on a dark box, or the actual colour for coloured lettering). When the letters fade from one colour into another (gradient fill), give the colour at the START of the fade here (usually the colour at the TOP of the letters).
- "color2": the colour at the END of the fade when the ORIGINAL letters have a gradient fill, as "#rrggbb" (for example white at the top that fades to lavender, blue, gold or grey at the bottom; or a lighter top fading to a darker bottom). Use null when the letters are one solid colour.
- "gradientAngle": the direction of that colour fade, in degrees: 0 = color on the left and color2 on the right, 90 = color on the top and color2 on the bottom (most common for lettering), 180 = color on the right and color2 on the left, 270 = color on the bottom and color2 on the top. Use 90 when there is no gradient.
- "bold": true when the original letters are thick / bold, false when they are thin / light.
- "italic": true when the original letters are slanted / italic, otherwise false.
- "align": horizontal alignment of the original text inside its box: "center" for almost all speech and thought bubbles, "left" or "right" for narration boxes, captions, signs and sound effects that sit against one side.
- "font": the lettering style of the ORIGINAL text: "serif" for classic printed or calligraphic lettering with small strokes at the ends, "hand" for handwriting or brush strokes, "display" for thick decorative title lettering, "sans" for plain modern lettering.
- "glow": true when the original letters have a glow, halo, soft outer shadow or blurred aura around them (common for glowing lettering on dark artwork, over translucent panels and game-like UI text), otherwise false.
- "outline": the colour of the outline or stroke drawn around the ORIGINAL letters as "#rrggbb", or null when the letters have no outline (plain black letters in a white bubble usually have none; glowing or styled text on artwork often has a bright or dark thin outline).
- "glowColor": when "glow" is true, the colour of the glow or halo around the ORIGINAL letters as "#rrggbb" (for example "#ffd166" for a golden glow or "#ffffff" for a white glow), otherwise null.
- "angle": the tilt of the ORIGINAL line of text in degrees, from -90 to 90. 0 = level horizontal text. Positive = the line goes DOWN toward the right (clockwise). Negative = the line goes UP toward the right (counterclockwise). Common for floating captions, titles, slanted speech and sound effects. Measure the slant of the whole line of text, not of single letters.
- "size": the relative size of the ORIGINAL text block compared with the space of its box. 1 = normal (the text fills its box the usual way). Stay between 0.8 and 1.2 for almost all speech bubbles; use 1.3 to 1.8 only for oversized lettering (big SFX, titles, game-like status text) that nearly touches the box edges.
- "offset": where the CENTRE of the original text block sits inside the box, as [x, y] on the 0-1000 grid measured against the BOX (not the page). [500, 500] = exactly in the centre of the box. Change it when the text sits toward one side or one corner of its box, for example [500, 380] when the text is in the upper part of the box, or [350, 500] when it is on the left side.
- Text placed directly on artwork with no bubble (titles, game-like status text, floating captions): still create a region, choose kind "sign" or "sfx", give the shape that covers only that text block, and set bg to the colour that best matches the area behind the letters. One block = one region. If the artwork has several separate blocks (for example one line at the top and one line at the bottom), return one region for each block, each with its own box and shape.
- "vertical": true if the original text is written vertically, otherwise false.
- "parts": use ONLY when the blocks of text inside the SAME bubble or box do not share one style — for example a big coloured heading line with smaller plain body lines, a coloured name or a UI label inside a different colour of text, a large number such as "+100" set apart from the sentence, or a quoted line in another colour. Each part is one continuous block of the translation in reading order, laid out as its own paragraph (line block). The "text" values joined in order MUST spell exactly the same text as "translation" (line breaks are allowed). For each part give only the fields that differ from the bubble-level values and use null for every field that matches the bubble: "color", "color2" and "gradientAngle" (same colour rules as above), "size" (relative to the other parts of this bubble: 1 = normal body text, 1.3 to 1.8 = big heading or emphasis, 0.6 to 0.8 = small print), "bold", "italic", "font", "glow", "outline", "glowColor". When the whole bubble uses one colour, size and font, set "parts" to null. Never split a single line that has one style; keep the number of parts small (2 to 6).
- For SFX include only large, important sound effects, with a short translated sound effect.
- "terms": store every proper noun that appears on this page so later pages stay consistent: character names, place names, technique or skill names, organization names and special items. "source" is the name exactly as written in the original text; "translation" is the name exactly as you wrote it in the translated text on this page. Include a term again even if it is in the known glossary (use the glossary translation). Do not add common words, titles or pronouns. If there are none, return [].
- Order regions in reading order. If the page has no text, return {"regions": [], "terms": []}.`;
}

const TERM_TYPES = ['character', 'place', 'technique', 'item', 'org', 'other'];

export function normalizeTerms(payload) {
  const list = Array.isArray(payload) ? payload : [];
  const out = [];
  const seen = new Set();
  for (const t of list) {
    if (!t || typeof t !== 'object') continue;
    const source = String(t.source ?? '').trim().slice(0, 120);
    const translation = String(t.translation ?? '').trim().slice(0, 160);
    if (!source || !translation) continue;
    const key = source.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      source,
      translation,
      type: TERM_TYPES.includes(t.type) ? t.type : 'other',
    });
    if (out.length >= 30) break;
  }
  return out;
}

export function parseMemory(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  const seen = new Set();
  for (const m of raw) {
    if (!m || typeof m !== 'object') continue;
    const source = String(m.source ?? '').trim().slice(0, 120);
    const translation = String(m.translation ?? '').trim().slice(0, 160);
    if (!source || !translation) continue;
    const key = source.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ source, translation, type: TERM_TYPES.includes(m.type) ? m.type : 'other' });
    if (out.length >= 150) break;
  }
  return out;
}

export function extractText(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map((part) => (typeof part === 'string' ? part : part?.text || '')).join('');
  }
  return '';
}

export function extractJson(text) {
  if (!text || !text.trim()) throw new Error('โมเดลไม่ส่งคำตอบกลับมา');
  const t = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
  try {
    return JSON.parse(t);
  } catch {}
  const start = t.indexOf('{');
  const end = t.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try {
      return JSON.parse(t.slice(start, end + 1));
    } catch {}
  }
  throw new Error('อ่านคำตอบจากโมเดลไม่ได้: ' + t.slice(0, 160));
}

const clampNorm = (v) => Math.max(0, Math.min(1000, Number.isFinite(+v) ? +v : 0));

export function normalizeRegions(payload) {
  const list = Array.isArray(payload) ? payload : Array.isArray(payload?.regions) ? payload.regions : [];
  const out = [];
  for (const r of list) {
    if (!r || !Array.isArray(r.box) || r.box.length !== 4) continue;
    const xs = [clampNorm(r.box[0]), clampNorm(r.box[2])].sort((a, b) => a - b);
    const ys = [clampNorm(r.box[1]), clampNorm(r.box[3])].sort((a, b) => a - b);
    const box = [xs[0], ys[0], xs[1], ys[1]];
    if (box[2] - box[0] < 4 || box[3] - box[1] < 4) continue;
    let shape = null;
    if (Array.isArray(r.shape)) {
      const pts = r.shape
        .filter((p) => Array.isArray(p) && p.length >= 2)
        .map((p) => [clampNorm(p[0]), clampNorm(p[1])]);
      if (pts.length >= 3) shape = pts.slice(0, 20);
    }
    const original = String(r.original ?? '').trim();
    let translation = String(r.translation ?? '').trim();
    if (!original && !translation) continue;
    let bg = null;
    if (typeof r.bg === 'string') {
      const s = r.bg.trim();
      if (/^#[0-9a-f]{6}$/i.test(s)) bg = s.toLowerCase();
      else if (/^#[0-9a-f]{3}$/i.test(s)) bg = '#' + s.slice(1).split('').map((c) => c + c).join('').toLowerCase();
    }
    let color = null;
    if (typeof r.color === 'string') {
      const s = r.color.trim();
      if (/^#[0-9a-f]{6}$/i.test(s)) color = s.toLowerCase();
      else if (/^#[0-9a-f]{3}$/i.test(s)) color = '#' + s.slice(1).split('').map((c) => c + c).join('').toLowerCase();
    }
    const hexOrNull = (v) => {
      if (typeof v !== 'string') return null;
      const s = v.trim().toLowerCase();
      if (/^#[0-9a-f]{6}$/.test(s)) return s;
      if (/^#[0-9a-f]{3}$/.test(s)) return '#' + s.slice(1).split('').map((c) => c + c).join('');
      return null;
    };
    out.push({
      box,
      shape,
      original,
      translation,
      kind: ['speech', 'thought', 'narration', 'sfx', 'sign'].includes(r.kind) ? r.kind : 'speech',
      bg,
      color,
      bold: r.bold !== false,
      italic: Boolean(r.italic),
      align: ['left', 'center', 'right'].includes(r.align) ? r.align : 'center',
      font: ['serif', 'sans', 'hand', 'display'].includes(r.font) ? r.font : 'sans',
      color2: hexOrNull(r.color2),
      gradientAngle: Math.max(0, Math.min(359, Math.round(Number.isFinite(+r.gradientAngle) ? +r.gradientAngle : 90))),
      glow: Boolean(r.glow),
      outline: hexOrNull(r.outline),
      glowColor: hexOrNull(r.glowColor),
      angle: Math.max(-90, Math.min(90, Math.round(Number.isFinite(+r.angle) ? +r.angle : 0))),
      size: Math.max(0.4, Math.min(2, Math.round((Number.isFinite(+r.size) ? +r.size : 1) * 100) / 100)),
      offset: (() => {
        const o = Array.isArray(r.offset) ? r.offset : (r.offset && typeof r.offset === 'object' ? [r.offset.x, r.offset.y] : null);
        if (!o || o.length < 2) return [500, 500];
        return [Math.round(clampNorm(o[0])), Math.round(clampNorm(o[1]))];
      })(),
      vertical: Boolean(r.vertical),
      parts: (() => {
        if (!Array.isArray(r.parts)) return null;
        const parts = [];
        for (const p of r.parts.slice(0, 12)) {
          if (!p || typeof p !== 'object') continue;
          const text = String(p.text ?? '').replace(/\r/g, '').trim();
          if (!text) continue;
          parts.push({
            text,
            color: hexOrNull(p.color),
            color2: hexOrNull(p.color2),
            gradientAngle: Math.max(0, Math.min(359, Math.round(Number.isFinite(+p.gradientAngle) ? +p.gradientAngle : 90))),
            size: Math.max(0.4, Math.min(2, Math.round((Number.isFinite(+p.size) ? +p.size : 1) * 100) / 100)),
            bold: typeof p.bold === 'boolean' ? p.bold : null,
            italic: typeof p.italic === 'boolean' ? p.italic : null,
            font: ['serif', 'sans', 'hand', 'display'].includes(p.font) ? p.font : null,
            glow: typeof p.glow === 'boolean' ? p.glow : null,
            outline: hexOrNull(p.outline),
            glowColor: hexOrNull(p.glowColor),
          });
        }
        if (parts.length < 2) return null;
        const squash = (s) => String(s || '').replace(/\s+/g, '');
        const joined = squash(parts.map((p) => p.text).join(''));
        if (!joined) return null;
        // The parts must spell the same translation; otherwise drop them.
        if (!translation) translation = parts.map((p) => p.text).join('\n');
        else if (squash(translation) !== joined) return null;
        return parts;
      })(),
    });
  }
  return out;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Errors where the AI service (not the key) is the problem: busy, overloaded,
// temporary outage or no connection. These are retried and can switch model.
const TRANSIENT = [500, 502, 503, 504, 598];

const maskKey = (key) => (key.length <= 8 ? '••••' : `${key.slice(0, 4)}…${key.slice(-4)}`);

/**
 * Build the Express router that serves every /api endpoint.
 *
 * opts:
 *  - serverless: true on Vercel. Keys come only from environment variables and
 *    the key management routes are read-only, so a visitor can never change
 *    the owner's API key.
 *  - envKey, baseUrl, defaultModel: values from environment variables.
 *  - getSettings / saveSettings: local-only settings store (data/settings.json).
 */
export function createApiRouter(opts = {}) {
  const serverless = Boolean(opts.serverless);
  const BASE_URL = (opts.baseUrl || 'https://generativelanguage.googleapis.com/v1beta/openai').replace(/\/+$/, '');
  const ENV_KEY = String(opts.envKey || '').trim();
  const DEFAULT_MODEL = String(opts.defaultModel || 'gemini-3.8-flash').trim();
  const getSettings = () => {
    if (opts.getSettings) return opts.getSettings();
    return { keys: [], activeKeyId: null, rotate: false, model: '' };
  };
  const saveSettings = (s) => {
    if (opts.saveSettings) opts.saveSettings(s);
  };
  let settings = getSettings();
  let rotateCount = 0;

  function serverKeyAllowed() {
    // Production-only policy: never use the server/env key in Vercel Preview.
    const env = String(process.env.VERCEL_ENV || '').toLowerCase();
    if (env === 'preview') return false;
    return true;
  }

  function availableKeys() {
    if (!serverKeyAllowed()) return [];
    const list = settings.keys.map((k) => ({ id: k.id, label: k.label || 'คีย์', key: k.key, source: 'settings' }));
    if (ENV_KEY) list.push({ id: 'env', label: 'จากไฟล์ .env', key: ENV_KEY, source: 'env' });
    return list;
  }

  function getUserApiKey(req) {
    if (!req || !req.headers) return null;
    const raw = req.headers['x-gemini-api-key'];
    if (raw == null || String(raw).trim() === '') return null;
    const key = String(raw).trim();
    if (key.length < 8 || key.length > 300 || /\s/.test(key)) return { invalid: true };
    return { key };
  }

  function requestKeys(req) {
    const user = getUserApiKey(req);
    if (user && user.invalid) return { invalid: true, keys: [], userProvided: false };
    if (user && user.key) return { invalid: false, keys: [{ id: 'user', label: 'ผู้ใช้ (ชั่วคราว)', key: user.key, source: 'user' }], userProvided: true };
    if (serverKeyAllowed()) return { invalid: false, keys: availableKeys(), userProvided: false };
    return { invalid: false, keys: [], userProvided: false };
  }

  function effectiveModel() {
    return (settings.model || '').trim() || DEFAULT_MODEL;
  }

  function settingsPayload() {
    const keys = availableKeys();
    const hasActive = keys.some((k) => k.id === settings.activeKeyId);
    return {
      keys: keys.map((k) => ({
        id: k.id,
        label: k.label,
        masked: maskKey(k.key),
        source: k.source,
        active: hasActive ? k.id === settings.activeKeyId : k === keys[0],
      })),
      activeKeyId: hasActive ? settings.activeKeyId : (keys[0]?.id || null),
      rotate: settings.rotate,
      model: effectiveModel(),
      envModel: DEFAULT_MODEL,
      models: [...new Set([DEFAULT_MODEL, ...STATIC_MODELS])],
      baseUrl: BASE_URL,
      configured: keys.length > 0,
      serverless,
      manageKeys: !serverless,
    };
  }

  // Order in which keys are tried for one request: the active key first (or a
  // rotating key when auto-rotation is on), then the rest as fallback.
  function orderKeysForRequest() {
    const keys = availableKeys();
    if (!keys.length) return [];
    let start;
    if (settings.rotate) {
      start = rotateCount++ % keys.length;
    } else {
      const idx = keys.findIndex((k) => k.id === settings.activeKeyId);
      start = idx >= 0 ? idx : 0;
    }
    return keys.map((_, i) => keys[(start + i) % keys.length]);
  }

  /* ---------- live Gemini model list ---------- */
  let modelsCache = { at: 0, list: null };

  function nativeApiBase() {
    if (!/generativelanguage\.googleapis\.com/i.test(BASE_URL)) return null;
    return BASE_URL.replace(/\/openai\/?$/, '');
  }

  function staticModelList() {
    return [...new Set([DEFAULT_MODEL, ...STATIC_MODELS])];
  }

  async function fetchGoogleModelsResult(keys) {
    const base = nativeApiBase();
    if (!base) return { ok: false, models: staticModelList(), source: 'static', status: 0, error: 'ไม่สามารถดึงรายการโมเดลได้', code: 'MODEL_UNAVAILABLE' };
    const keyList = keys && keys.length ? keys : (serverKeyAllowed() ? availableKeys() : []);
    if (!keyList.length) return { ok: false, models: staticModelList(), source: 'static', status: 401, error: 'ยังไม่ได้ตั้งค่า API key', code: 'MISSING_KEY' };
    const useCache = !(keys && keys.length);
    if (useCache && modelsCache.list && Date.now() - modelsCache.at < 10 * 60 * 1000) {
      return { ok: true, models: modelsCache.list, source: 'live' };
    }
    let lastStatus = 0;
    let lastRaw = '';
    const iterateKeys = keys && keys.length ? keys : orderKeysForRequest();
    for (const k of iterateKeys) {
      try {
        const res = await fetch(`${base}/models?pageSize=200`, {
          headers: { 'x-goog-api-key': k.key },
          signal: AbortSignal.timeout(8000),
        });
        if (!res.ok) { lastStatus = res.status; try { lastRaw = await res.text(); } catch {} ; continue; }
        const data = await res.json();
        const list = (data.models || [])
          .filter((m) => Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent'))
          .map((m) => String(m.name || '').replace(/^models\//, ''))
          .filter((n) => n && !/(embedding|aqa|imagen|veo|lyria|tts|audio|native-audio|live|transcribe|decision|nano-banana|image)/i.test(n));
        if (!list.length) { lastStatus = 204; continue; }
        const preferred = STATIC_MODELS.filter((m) => list.includes(m));
        const rest = list.filter((m) => !preferred.includes(m)).sort();
        const merged = [...new Set([DEFAULT_MODEL, ...preferred, ...rest])].filter((m) => m === DEFAULT_MODEL || list.includes(m));
        if (useCache) modelsCache = { at: Date.now(), list: merged };
        return { ok: true, models: merged, source: 'live' };
      } catch (err) {
        lastStatus = err?.name === 'AbortError' ? 599 : 598;
        lastRaw = String(err?.message || err);
      }
    }
    let code = 'MODEL_UNAVAILABLE';
    let error = `ไม่สามารถดึงรายการโมเดลได้ (${lastStatus})`;
    if (lastStatus === 400 || lastStatus === 401 || lastStatus === 403) { code = 'INVALID_KEY'; error = 'API key ไม่ถูกต้องหรือไม่มีสิทธิ์ใช้งาน'; }
    else if (lastStatus === 429) { code = 'QUOTA_EXCEEDED'; error = 'โควตาหรือความถี่ในการเรียกโมเดลเกินกำหนด'; }
    else if (lastStatus === 598 || lastStatus === 599) { code = 'NETWORK_ERROR'; error = 'ไม่สามารถเชื่อมต่อ Gemini API ได้'; }
    else if (lastStatus === 204) { code = 'MODEL_UNAVAILABLE'; error = 'ไม่พบโมเดลที่รองรับ'; }
    return { ok: false, models: staticModelList(), source: 'static', status: lastStatus, error, code };
  }

  async function fetchGoogleModels(keys) {
    const r = await fetchGoogleModelsResult(keys);
    return r.ok ? r.models : null;
  }

  async function callModel(langName, imageDataUrl, useJsonMode, preset, memory, apiKey, model) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 55000);
    const body = {
      model: model || effectiveModel(),
      temperature: 0.2,
      messages: [
        { role: 'system', content: buildSystemPrompt(langName, preset, memory) },
        {
          role: 'user',
          content: [
            { type: 'text', text: `Translate every text element on this page into ${langName}. Put each separate text block in its own region (never merge two separate lines or blocks into one region). Return only the JSON object.` },
            { type: 'image_url', image_url: { url: imageDataUrl } },
          ],
        },
      ],
    };
    if (useJsonMode) body.response_format = { type: 'json_object' };
    try {
      const res = await fetch(`${BASE_URL}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      const raw = await res.text();
      return { ok: res.ok, status: res.status, raw };
    } catch (err) {
      if (err?.name === 'AbortError') return { ok: false, status: 599, raw: 'timeout' };
      return { ok: false, status: 598, raw: String(err?.message || err) };
    } finally {
      clearTimeout(timer);
    }
  }

  const router = express.Router();

  const denyWrite = (res) => res.status(403).json({
    error: 'เวอร์ชันออนไลน์แก้ไขคีย์ผ่านหน้าเว็บไม่ได้ — ตั้งค่า AI_API_KEY, AI_MODEL, AI_BASE_URL ใน Environment Variables ของ Vercel แทน',
  });

  router.get('/config', (req, res) => {
    const rk = requestKeys(req);
    res.json({ configured: rk.keys.length > 0, model: effectiveModel(), baseUrl: BASE_URL, serverless, userKeySupported: true });
  });

  router.get('/settings', (req, res) => {
    settings = getSettings();
    res.json(settingsPayload());
  });

  router.get('/models', async (req, res) => {
    const rk = requestKeys(req);
    if (rk.invalid) return res.status(400).json({ error: 'คีย์ API ไม่ถูกต้อง', code: 'INVALID_KEY' });
    const result = await fetchGoogleModelsResult(rk.userProvided ? rk.keys : undefined);
    if (result.ok) return res.json({ models: result.models, source: result.source });
    if (rk.userProvided) {
      return res.status(result.status && result.status >= 400 ? result.status : 502).json({ error: result.error, code: result.code, models: result.models, source: result.source });
    }
    res.json({ models: result.models, source: result.source });
  });

  router.post('/settings/keys', (req, res) => {
    if (serverless) return denyWrite(res);
    const label = String(req.body?.label || '').trim().slice(0, 40);
    const key = String(req.body?.key || '').trim();
    if (key.length < 8 || key.length > 300 || /\s/.test(key)) {
      return res.status(400).json({ error: 'คีย์ API ไม่ถูกต้อง (ต้องยาวอย่างน้อย 8 ตัวอักษร และไม่มีช่องว่าง)' });
    }
    if (availableKeys().some((k) => k.key === key)) {
      return res.status(400).json({ error: 'คีย์นี้มีอยู่แล้ว' });
    }
    const id = 'k' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    settings.keys.push({ id, label: label || `คีย์ ${settings.keys.length + 1}`, key });
    if (!settings.activeKeyId || !availableKeys().some((k) => k.id === settings.activeKeyId)) settings.activeKeyId = id;
    saveSettings(settings);
    res.json(settingsPayload());
  });

  router.delete('/settings/keys/:id', (req, res) => {
    if (serverless) return denyWrite(res);
    const id = req.params.id;
    if (id === 'env') return res.status(400).json({ error: 'ลบคีย์จากไฟล์ .env ในหน้านี้ไม่ได้' });
    const before = settings.keys.length;
    settings.keys = settings.keys.filter((k) => k.id !== id);
    if (settings.keys.length === before) return res.status(404).json({ error: 'ไม่พบคีย์นี้' });
    if (settings.activeKeyId === id) settings.activeKeyId = availableKeys()[0]?.id || null;
    saveSettings(settings);
    res.json(settingsPayload());
  });

  router.post('/settings', (req, res) => {
    if (serverless) {
      // Only the model choice is harmless to change; keys stay env-only.
      return res.json(settingsPayload());
    }
    const b = req.body || {};
    if (typeof b.activeKeyId === 'string' && availableKeys().some((k) => k.id === b.activeKeyId)) settings.activeKeyId = b.activeKeyId;
    if (typeof b.rotate === 'boolean') settings.rotate = b.rotate;
    if (typeof b.model === 'string') settings.model = b.model.trim().slice(0, 100);
    saveSettings(settings);
    res.json(settingsPayload());
  });

  router.post('/translate', async (req, res) => {
    try {
      const { image, targetLang, preset, memory: rawMemory } = req.body || {};
      const requestedModel = typeof req.body?.model === 'string' ? req.body.model.trim().slice(0, 100) : '';
      if (requestedModel && !/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(requestedModel)) {
        return res.status(400).json({ error: 'ชื่อโมเดลไม่ถูกต้อง' });
      }
      const rk = requestKeys(req);
      if (rk.invalid) return res.status(400).json({ error: 'คีย์ API ไม่ถูกต้อง', code: 'INVALID_KEY' });
      const userProvided = rk.userProvided;
      const keys = rk.keys;
      if (requestedModel) {
        const allowed = keys.length
          ? (await fetchGoogleModelsResult(userProvided ? keys : undefined)).models || staticModelList()
          : staticModelList();
        if (!allowed.includes(requestedModel)) {
          return res.status(400).json({ error: 'ไม่อนุญาตให้ใช้โมเดลนี้', code: 'UNSUPPORTED_MODEL' });
        }
      }
      if (!keys.length) {
        const missingMsg = serverKeyAllowed()
          ? (serverless
              ? 'ยังไม่ได้ตั้งค่า AI_API_KEY — เพิ่ม Environment Variable ชื่อ AI_API_KEY ในโปรเจกต์ Vercel แล้ว Redeploy'
              : 'ยังไม่ได้ตั้งค่า API key — กดปุ่มตั้งค่าด้านบนแล้วเพิ่มคีย์ หรือใส่ AI_API_KEY ในไฟล์ .env')
          : 'ยังไม่ได้ใส่ API Key — กรอก Temporary API Key ในหน้าตั้งค่า AI';
        return res.status(500).json({ error: missingMsg, code: 'MISSING_KEY' });
      }
      if (typeof image !== 'string' || !image.startsWith('data:image/')) {
        return res.status(400).json({ error: 'ไม่พบรูปภาพที่ส่งมา' });
      }
      if (image.length > 4 * 1024 * 1024) {
        return res.status(413).json({ error: 'รูปภาพใหญ่เกินไปสำหรับเซิร์ฟเวอร์ (สูงสุดประมาณ 3 MB ต่อคำขอ)' });
      }
      const langName = LANG_NAMES[targetLang] || LANG_NAMES.th;

      const memory = parseMemory(rawMemory);
      // Order of attempts for one request:
      //  - keys: active key first (or rotating key), then the rest. Invalid (401/403)
      //    or out-of-quota (429) keys are skipped automatically.
      //  - a busy or overloaded model (503/500/502/504) is retried once after a short
      //    pause, then the next Gemini model is tried when the model name is a Gemini one.
      const primaryModel = requestedModel || effectiveModel();
      const models = [primaryModel];
      if (!userProvided && /^gemini/i.test(primaryModel)) {
        for (const m of STATIC_MODELS) {
          if (models.length >= 3) break;
          if (!models.includes(m)) models.push(m);
        }
      }
      let result = null;
      let triedKeys = 0;
      let modelsTried = 0;
      let succeeded = false;
      let stopAll = false;
      const orderedKeys = userProvided ? keys : orderKeysForRequest();
      for (const model of models) {
        if (stopAll) break;
        modelsTried++;
        let nextModel = false;
        for (let attempt = 0; attempt < 2 && !succeeded && !nextModel; attempt++) {
          let keyProblem = false;
          for (const k of orderedKeys) {
            triedKeys++;
            let r = await callModel(langName, image, true, preset, memory, k.key, model);
            if (!r.ok && r.status === 400 && /response_format|json_object/i.test(r.raw)) {
              r = await callModel(langName, image, false, preset, memory, k.key, model);
            }
            result = r;
            if (r.ok) { succeeded = true; break; }
            if ([401, 403, 429].includes(r.status)) { keyProblem = true; continue; }
            break;
          }
          if (succeeded) break;
          if (userProvided && keyProblem && [401, 403, 429].includes(result?.status)) {
            stopAll = true; nextModel = true; break;
          }
          if (!keyProblem && !result.ok && TRANSIENT.includes(result.status)) {
            if (attempt === 0) await sleep(1500);
            continue; // retry the same model once after a short pause
          }
          nextModel = true;
        }
        // A busy model, an exhausted quota or a broken response can be solved by another model.
        if (stopAll) break;
        if (!succeeded && result && (TRANSIENT.includes(result.status) || result.status === 429) && !userProvided) continue;
        if (!succeeded && result && (TRANSIENT.includes(result.status) || result.status === 429) && userProvided) continue;
        if (succeeded) break;
        break;
      }
      const triedNote = triedKeys > keys.length ? ` (ลองแล้ว ${triedKeys} ครั้ง)` : '';
      const modelNote = modelsTried > 1 ? ` (ลองแล้ว ${modelsTried} โมเดล)` : '';
      if (!result || !result.ok) {
        const st = result ? result.status : 0;
        if (st === 599) {
          return res.status(504).json({ error: 'โมเดลใช้เวลานานเกินไป ลองใหม่อีกครั้ง' });
        }
        if (st === 401 || st === 403) {
          const hint = userProvided ? 'ตรวจสอบ Temporary API Key ที่กรอกไว้' : 'ตรวจสอบคีย์ในหน้าตั้งค่าหรือไฟล์ .env';
          return res.status(502).json({ error: `API key ไม่ถูกต้องหรือไม่มีสิทธิ์ใช้งาน${triedNote} — ${hint}` });
        }
        if (st === 429) {
          const hint = userProvided ? 'กรุณารอสักครู่หรือเปลี่ยน Temporary API Key' : 'กรุณารอสักครู่หรือเพิ่มคีย์อื่นแล้วลองใหม่';
          return res.status(502).json({ error: `โควตาหรือความถี่ในการเรียกโมเดลเกินกำหนด${triedNote}${modelNote} ${hint}` });
        }
        if (TRANSIENT.includes(st)) {
          return res.status(503).json({ error: `เซิร์ฟเวอร์ AI ไม่ว่างหรือขัดข้องชั่วคราว (${st})${modelNote} — ลองแปลอีกครั้งใน 1–2 นาที หรือเลือกโมเดลอื่นในหน้าตั้งค่า` });
        }
        let detail = result.raw || '';
        try {
          const parsed = JSON.parse(result.raw);
          detail = parsed?.error?.message || detail;
        } catch {}
        return res.status(502).json({ error: `โมเดลตอบกลับผิดพลาด (${st}): ${String(detail).slice(0, 300)}` });
      }

      let data;
      try {
        data = JSON.parse(result.raw);
      } catch {
        return res.status(502).json({ error: 'เซิร์ฟเวอร์ AI ตอบกลับไม่ใช่ JSON' });
      }
      const content = extractText(data?.choices?.[0]?.message?.content);
      const payload = extractJson(content);
      const regions = normalizeRegions(payload);
      const terms = normalizeTerms(payload?.terms);
      res.json({ regions, terms });
    } catch (err) {
      if (err?.name === 'AbortError') {
        return res.status(504).json({ error: 'โมเดลใช้เวลานานเกินไป ลองใหม่อีกครั้ง' });
      }
      res.status(500).json({ error: err?.message || 'เกิดข้อผิดพลาด' });
    }
  });

  return router;
}

export function parseEnvAi(env = process.env) {
  return {
    envKey: String(env.AI_API_KEY || '').trim(),
    baseUrl: env.AI_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta/openai',
    defaultModel: env.AI_MODEL || 'gemini-3.8-flash',
  };
}

export const expressJson = (limit = '30mb') => express.json({ limit });
