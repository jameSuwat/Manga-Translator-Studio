import express from 'express';
import { createApiRouter, expressJson, parseEnvAi } from './ai.js';

// One Express app shared by every Vercel Function file. On Vercel the API key
// and model come only from Environment Variables; key management routes are
// read-only, so visitors cannot change the owner's settings.
let app = null;

function getApp() {
  if (app) return app;
  app = express();
  // Vercel limits the request body of a Node Function to about 4.5 MB.
  app.use(expressJson('4.2mb'));
  app.use('/api', createApiRouter({ serverless: true, ...parseEnvAi(process.env) }));
  app.use((err, req, res, next) => {
    if (err && (err.type === 'entity.too.large' || err.status === 413)) {
      return res.status(413).json({ error: 'ข้อมูลที่ส่งใหญ่เกินไป (เกินขีดจำกัดของ Vercel) ลองใช้ภาพความละเอียดต่ำลง' });
    }
    if (err && err.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'ข้อมูลที่ส่งไม่ใช่ JSON ที่ถูกต้อง' });
    }
    next(err);
  });
  // Unknown API route -> JSON 404.
  app.use('/api', (req, res) => res.status(404).json({ error: 'ไม่พบ API นี้' }));
  return app;
}

// Run one router path inside a Vercel Function. `path` uses the same form as
// the Express routes in lib/ai.js (for example '/translate' or '/settings/keys/:id').
export function runRoute(path, paramMap = {}) {
  return (req, res) => {
    let target = '/api' + path;
    for (const [key, value] of Object.entries(paramMap)) {
      target = target.replace(':' + key, encodeURIComponent(String(value ?? '')));
    }
    req.url = target;
    return getApp()(req, res);
  };
}
