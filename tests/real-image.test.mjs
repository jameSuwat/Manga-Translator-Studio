// Real-image tests — Phase 5.0.14.
// There are no original PNG pages + Region JSON in the repository yet, so these
// tests are intentionally NOT TESTED (skipped) and never replaced by synthetic
// data. Required inputs are listed in each skip reason.
import test from 'node:test';

test('[R-01] Real Image Test: Bubble Boundary Protection on original PNG + Region JSON', { skip: 'NOT TESTED — ต้องมีภาพต้นฉบับ PNG (S1–S3 + screentone/gradient/ภาพสี), Region JSON (shape/polygon), Before/After, Mask overlay, Mode/Strength, DPI; ยังไม่มีใน repo' }, () => {});

test('[R-02] Real Image Test: Residual/Ghosting (TC-10) on real pages', { skip: 'NOT TESTED — ต้องมีภาพต้นฉบับจริงและผลลัพธ์ 100% ให้ตรวจด้วยตา/OCR; ภาพแนบเดิมเป็น WebP/JPEG re-encoded และไม่มี Region JSON' }, () => {});

test('[R-03] Real Image Test: Screentone/Gradient quality after Ring Sampling fix', { skip: 'NOT TESTED — ต้องมีภาพ screentone/gradient ต้นฉบับจริง; S4 synthetic ถูก Safety Gate บล็อก (mask-too-large) ตาม Fail-Safe' }, () => {});

test('[R-04] Real Image Test: UI click flow (upload → AI/mock → Clean → Undo/Redo → Export PNG/ZIP)', { skip: 'NOT TESTED — ต้องทดสอบผ่าน UI จริงในเบราว์เซอร์ (init()/event handlers) ไม่ใช่การเรียกฟังก์ชันตรงแบบ Node test' }, () => {});
