import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import 'dotenv/config';
import { createApiRouter, expressJson, parseEnvAi } from './lib/ai.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const PORT = Number(process.env.PORT) || 3000;

/* ---------- saved settings: multiple API keys + model (local use only) ---------- */
const SETTINGS_FILE = path.join(__dirname, 'data', 'settings.json');

function readSettings() {
  try {
    const raw = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'));
    const keys = Array.isArray(raw.keys)
      ? raw.keys
        .filter((k) => k && typeof k.key === 'string' && k.key && k.id)
        .map((k) => ({ id: String(k.id), label: String(k.label || ''), key: String(k.key) }))
      : [];
    return {
      keys,
      activeKeyId: typeof raw.activeKeyId === 'string' ? raw.activeKeyId : null,
      rotate: Boolean(raw.rotate),
      model: typeof raw.model === 'string' ? raw.model.slice(0, 100) : '',
    };
  } catch {
    return { keys: [], activeKeyId: null, rotate: false, model: '' };
  }
}

function writeSettings(s) {
  try {
    fs.mkdirSync(path.dirname(SETTINGS_FILE), { recursive: true });
    fs.writeFileSync(SETTINGS_FILE, JSON.stringify(s, null, 2), 'utf8');
  } catch (err) {
    console.error('บันทึกการตั้งค่าไม่สำเร็จ:', err.message);
  }
}

const envAi = parseEnvAi(process.env);
const apiRouter = createApiRouter({
  serverless: false,
  ...envAi,
  getSettings: readSettings,
  saveSettings: writeSettings,
});

const app = express();
app.use(expressJson('30mb'));
app.use(express.static(path.join(__dirname, 'public')));
// Vendor fallbacks for local runs without the build step (public/vendor is
// created by `npm run build`; on Vercel that folder is the static output).
app.get('/vendor/jszip.min.js', (req, res) => {
  res.sendFile(path.join(__dirname, 'node_modules', 'jszip', 'dist', 'jszip.min.js'));
});
app.use('/vendor/fontsource', express.static(path.join(__dirname, 'node_modules', '@fontsource')));
app.use('/api', apiRouter);
// Body too large or bad JSON -> JSON error instead of an HTML page.
app.use((err, req, res, next) => {
  if (err && (err.type === 'entity.too.large' || err.status === 413)) {
    return res.status(413).json({ error: 'ข้อมูลที่ส่งใหญ่เกินไป ลองใช้ภาพความละเอียดต่ำลง' });
  }
  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'ข้อมูลที่ส่งไม่ใช่ JSON ที่ถูกต้อง' });
  }
  next(err);
});

app.listen(PORT, '127.0.0.1', () => {
  console.log(`แปลมังงะ กำลังทำงานที่ http://127.0.0.1:${PORT}`);
  const configured = readSettings().keys.length > 0 || Boolean(envAi.envKey);
  if (!configured) {
    console.log('ยังไม่ได้ใส่ API key — เปิดหน้าเว็บแล้วกดปุ่ม "ตั้งค่า AI" เพื่อเพิ่มคีย์');
  }
  console.log(`โมเดล: ${readSettings().model || envAi.defaultModel} | ${envAi.baseUrl}`);
});
