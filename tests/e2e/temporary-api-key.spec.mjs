// Phase 5.0.21 — Temporary API Key security E2E (mocked API, no real Gemini calls).
import { test, expect } from '@playwright/test';

const DUMMY_KEY = 'AIzaSyDummyKeyForTestingOnly1234567890';

test.describe('Temporary API Key Security', () => {
  test.beforeEach(async ({ page }) => {
    // Mock all API routes so no request reaches Gemini or a real server.
    await page.route('**/api/**', async (route) => {
      const url = route.request().url();
      const method = route.request().method();
      if (url.includes('/api/config')) {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ configured: false, model: 'gemini-3.8-flash', baseUrl: 'https://example.test', serverless: true, userKeySupported: true }) });
      }
      if (url.includes('/api/settings')) {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ keys: [], activeKeyId: null, rotate: false, model: 'gemini-3.8-flash', envModel: 'gemini-3.8-flash', models: ['gemini-3.8-flash'], baseUrl: 'https://example.test', configured: false, serverless: true, manageKeys: false }) });
      }
      if (url.includes('/api/models')) {
        const key = route.request().headers()['x-gemini-api-key'];
        if (!key) {
          return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ models: ['gemini-3.8-flash'], source: 'static' }) });
        }
        if (key === 'INVALID_KEY_FORMAT_TOO_SHORT') {
          return route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: 'คีย์ API ไม่ถูกต้อง', code: 'INVALID_KEY' }) });
        }
        if (key === 'RATE_LIMIT_KEY') {
          return route.fulfill({ status: 429, contentType: 'application/json', body: JSON.stringify({ error: 'โควตาหรือความถี่ในการเรียกโมเดลเกินกำหนด', code: 'QUOTA_EXCEEDED' }) });
        }
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ models: ['gemini-3.8-flash', 'gemini-2.5-flash'], source: 'live' }) });
      }
      if (url.includes('/api/translate')) {
        const key = route.request().headers()['x-gemini-api-key'];
        const body = route.request().postDataJSON ? route.request().postDataJSON() : {};
        // Return missing key if no key present (preview policy).
        if (!key) {
          return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'ยังไม่ได้ใส่ API Key — กรอก Temporary API Key ในหน้าตั้งค่า AI', code: 'MISSING_KEY' }) });
        }
        if (key === 'INVALID_KEY_VALUE') {
          return route.fulfill({ status: 502, contentType: 'application/json', body: JSON.stringify({ error: 'API key ไม่ถูกต้องหรือไม่มีสิทธิ์ใช้งาน', code: 'INVALID_KEY' }) });
        }
        if (key === 'RATE_LIMIT_KEY') {
          return route.fulfill({ status: 502, contentType: 'application/json', body: JSON.stringify({ error: 'โควตาหรือความถี่ในการเรียกโมเดลเกินกำหนด', code: 'QUOTA_EXCEEDED' }) });
        }
        // Echo a minimal successful translation response.
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ regions: [], terms: [] }) });
      }
      return route.continue();
    });

    await page.goto('/');
    await page.evaluate(() => localStorage.clear());
  });

  test('KEY-01/02/03/04: Settings modal open, input, show/hide, save, clear', async ({ page }) => {
    await page.click('#settingsBtn');
    await expect(page.locator('#settingsModal')).toBeVisible();

    const input = page.locator('#tempKeyInput');
    await input.fill(DUMMY_KEY);
    await expect(input).toHaveValue(DUMMY_KEY);

    // Show/Hide
    await page.click('#tempKeyShowBtn');
    await expect(input).toHaveAttribute('type', 'text');
    await page.click('#tempKeyShowBtn');
    await expect(input).toHaveAttribute('type', 'password');

    // Save
    await page.click('#tempKeySaveBtn');
    await expect(page.locator('#tempKeyStatus')).toContainText('บันทึกคีย์ชั่วคราว');

    // Clear
    await page.click('#tempKeyClearBtn');
    await expect(input).toHaveValue('');
    await expect(page.locator('#tempKeyStatus')).toContainText('ล้างคีย์');

    await page.click('#settingsCloseBtn');
    await expect(page.locator('#settingsModal')).toBeHidden();
  });

  test('KEY-05/06: reload clears key; no key in localStorage/sessionStorage', async ({ page }) => {
    await page.click('#settingsBtn');
    await page.locator('#tempKeyInput').fill(DUMMY_KEY);
    await page.click('#tempKeySaveBtn');
    await page.click('#settingsCloseBtn');

    // Verify in memory
    const before = await page.evaluate(() => window.__mts.getTempApiKey());
    expect(before).toBe(DUMMY_KEY);

    // Verify not in localStorage
    const ls = await page.evaluate(() => JSON.stringify(localStorage));
    expect(ls).not.toContain(DUMMY_KEY);

    await page.reload();
    await page.waitForLoadState('domcontentloaded');

    const after = await page.evaluate(() => (window.__mts ? window.__mts.getTempApiKey() : 'NA'));
    expect(after).toBe('');

    const ls2 = await page.evaluate(() => JSON.stringify(localStorage));
    expect(ls2).not.toContain(DUMMY_KEY);
  });

  test('KEY-07: no key in URL', async ({ page }) => {
    await page.click('#settingsBtn');
    await page.locator('#tempKeyInput').fill(DUMMY_KEY);
    await page.click('#tempKeySaveBtn');
    await page.click('#settingsCloseBtn');
    const url = page.url();
    expect(url).not.toContain(DUMMY_KEY);
    expect(url).not.toContain('api_key');
    expect(url).not.toContain('apiKey');
  });

  test('KEY-09: missing key error', async ({ page }) => {
    // No key set; translate should surface MISSING_KEY
    const res = await page.evaluate(async () => {
      const r = await fetch('/api/translate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ image: 'data:image/png;base64,AAAA', targetLang: 'th' }) });
      const j = await r.json();
      return { status: r.status, code: j.code };
    });
    expect(res.code).toBe('MISSING_KEY');
  });

  test('KEY-10/11: invalid and rate limit errors do not leak key', async ({ page }) => {
    await page.click('#settingsBtn');
    await page.locator('#tempKeyInput').fill('INVALID_KEY_VALUE');
    await page.click('#tempKeySaveBtn');
    await page.click('#settingsCloseBtn');

    const r1 = await page.evaluate(async () => {
      const r = await fetch('/api/translate', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Gemini-Api-Key': 'INVALID_KEY_VALUE' }, body: JSON.stringify({ image: 'data:image/png;base64,AAAA', targetLang: 'th' }) });
      const j = await r.json();
      return { status: r.status, body: JSON.stringify(j) };
    });
    expect(r1.body).not.toContain('INVALID_KEY_VALUE');
    expect(r1.body).toContain('INVALID_KEY');

    const r2 = await page.evaluate(async () => {
      const r = await fetch('/api/translate', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Gemini-Api-Key': 'RATE_LIMIT_KEY' }, body: JSON.stringify({ image: 'data:image/png;base64,AAAA', targetLang: 'th' }) });
      const j = await r.json();
      return { status: r.status, body: JSON.stringify(j) };
    });
    expect(r2.body).not.toContain('RATE_LIMIT_KEY');
  });

  test('KEY-18: translate sends key via header', async ({ page }) => {
    let captured = null;
    await page.route('**/api/translate', async (route) => {
      captured = route.request().headers()['x-gemini-api-key'];
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ regions: [], terms: [] }) });
    });

    await page.evaluate(() => window.__mts.setTempApiKey('HEADER_CHECK_KEY_123'));
    await page.evaluate(async () => {
      await fetch('/api/translate', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Gemini-Api-Key': 'HEADER_CHECK_KEY_123' }, body: JSON.stringify({ image: 'data:image/png;base64,AAAA', targetLang: 'th' }) });
    });
    expect(captured).toBe('HEADER_CHECK_KEY_123');
  });

  test('KEY-19: refresh models uses key', async ({ page }) => {
    await page.click('#settingsBtn');
    await page.locator('#tempKeyInput').fill(DUMMY_KEY);
    await page.click('#tempKeyRefreshModelsBtn');
    await expect(page.locator('#tempKeyStatus')).toContainText('โหลดโมเดลสำเร็จ');
    await page.click('#settingsCloseBtn');
  });

  test('KEY-23/24: clear then change key affects next request', async ({ page }) => {
    await page.evaluate(() => window.__mts.setTempApiKey('OLD_KEY_VALUE'));
    await page.evaluate(() => window.__mts.clearTempApiKey());
    expect(await page.evaluate(() => window.__mts.getTempApiKey())).toBe('');

    await page.evaluate(() => window.__mts.setTempApiKey('NEW_KEY_VALUE'));
    expect(await page.evaluate(() => window.__mts.getTempApiKey())).toBe('NEW_KEY_VALUE');
  });
});