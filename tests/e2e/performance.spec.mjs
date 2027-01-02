// Phase 5.0.19 — Performance & Memory check on synthetic long pages.
// 304x2048 and 559x2048 are SYNTHETIC performance fixtures, not real pages.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import { boot, collectErrors, getPage, dragLocator, decodePng, addTextBox, FIXTURES, SYNTH } from './helpers.mjs';

const RESULTS = [];

async function measure(page, name, fixture) {
  const errors = collectErrors(page);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await boot(page, [fixture]);
  // Force the page's own dimensions for coordinate math.
  const dims = await page.evaluate(() => {
    const p = window.__mts.currentPage();
    return { w: p.width, h: p.height };
  });
  const W = dims.w; const H = dims.h;
  await page.click('[data-tab="style"]');
  if (await page.locator('#styleAutoTrim').isChecked()) {
    await page.locator('label.switch:has(#styleAutoTrim)').click();
  }
  // Scroll the canvas to the top so the first band is visible.
  await page.evaluate(() => { document.querySelector('#canvasScroll').scrollTop = 0; });
  await page.waitForTimeout(150);
  const ob = await page.locator('.page-sheet.active .overlay').boundingBox();
  // First black band starts at y=60; pick a rect fully inside the visible top area.
  const rect = { x: 40, y: 55, w: W - 80, h: 65 };
  const sx = (v) => ob.x + (v / W) * ob.width;
  const sy = (v) => ob.y + (v / H) * ob.height;
  const memBefore = await page.evaluate(() => (performance.memory ? performance.memory.usedJSHeapSize : null));

  await page.click('#modeCleanBtn');
  const t0 = Date.now();
  await page.mouse.move(sx(rect.x), sy(rect.y));
  await page.mouse.down();
  await page.mouse.move(sx(rect.x + rect.w), sy(rect.y + rect.h), { steps: 6 });
  await page.mouse.up();
  await page.waitForFunction(() => {
    const b = window.__mts.currentPage().cleaningBoxes[0];
    return b && b.status === 'applied';
  }, null, { timeout: 20000 });
  const applyMs = Date.now() - t0;

  // Text editing latency: create a Text Box and type.
  await page.click('#modeTextBtn');
  const t1 = Date.now();
  await page.click('#addBoxBtn');
  await page.locator('.page-sheet.active .bubble.sel .bubble-edit').fill('น้ำหนึ่งใจเดียวกัน กำลังทดสอบ');
  await page.keyboard.press('Escape');
  const textEditMs = Date.now() - t1;
  await page.waitForTimeout(750);

  // Export time (real PNG download).
  await page.click('#downloadPageBtn');
  const chk = page.locator('#exportTextChk');
  if (!(await chk.isChecked())) await page.locator('.export-check').click();
  const t2 = Date.now();
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#exportPngBtn')]);
  const exportMs = Date.now() - t2;
  const buf = fs.readFileSync(await download.path());
  const decoded = await decodePng(buf);
  expect(decoded.width).toBe(W);
  expect(decoded.height).toBe(H);
  const memAfter = await page.evaluate(() => (performance.memory ? performance.memory.usedJSHeapSize : null));
  const p = await getPage(page);
  expect(p.cleaningBoxes[0].status).toBe('applied');
  expect(p.regions[0].translation).toBe('น้ำหนึ่งใจเดียวกัน กำลังทดสอบ');
  expect(errors).toEqual([]);

  const res = {
    fixture: name,
    size: `${W}x${H}`,
    kind: 'SYNTHETIC performance fixture (NOT a real page)',
    createAndApplyCleanMs: applyMs,
    createTextBoxAndTypeMs: textEditMs,
    exportPngMs: exportMs,
    pngBytes: buf.length,
    heapBeforeBytes: memBefore,
    heapAfterBytes: memAfter,
  };
  RESULTS.push(res);
  console.log('PERF', JSON.stringify(res));
}

test('PERF: synthetic long pages 304x2048 and 559x2048', async ({ page }) => {
  test.setTimeout(180_000);
  await measure(page, 'synthetic-long-304x2048', FIXTURES.long304);
  await measure(page, 'synthetic-long-559x2048', FIXTURES.long559);
  fs.mkdirSync('.freebuff/phase5/e2e-results', { recursive: true });
  fs.writeFileSync('.freebuff/phase5/e2e-results/perf-results.json', JSON.stringify(RESULTS, null, 2));
});

test('Selection, text styling and page switches preserve unchanged canvas work', async ({page})=>{
  const errors=collectErrors(page);
  await boot(page,[FIXTURES.page,FIXTURES.alt,FIXTURES.page,FIXTURES.alt]);
  await page.evaluate(()=>{
    __mts.addFixtureRegions([0,1].map(i=>({
      id:'perf-selection-'+i,box:{x:45+i*155,y:45,w:115,h:80},
      shape:null,place:'auto',original:'',translation:'',color:'#141414',fill:'#ffffff',visible:true,
    })));
  });
  await page.click('#modeCleanBtn');
  const boxes=page.locator('.page-sheet.active .clean-box');
  await expect(boxes).toHaveCount(2);
  await page.evaluate(()=>{
    window.testNodes=[...document.querySelectorAll('.page-sheet.active .clean-box')];
  });
  await boxes.first().click();
  await boxes.last().click();
  await expect(boxes.last()).toHaveClass(/\bsel\b/);
  expect(await page.evaluate(()=>testNodes.every((node,i)=>node===document.querySelectorAll('.page-sheet.active .clean-box')[i]))).toBe(true);
  await page.click('#modeTextBtn');
  await page.click('#addBoxBtn');
  await page.locator('.page-sheet.active .bubble.sel .bubble-edit').fill('ทดสอบตัวอักษร');
  await page.keyboard.press('Escape');
  await page.evaluate(()=>{
    const draw=CanvasRenderingContext2D.prototype.drawImage;
    window.stageDraws=[];
    window.savedLayer=__mts.currentPage().cleaningLayer;
    window.savedCleaningKey=__mts.currentPage()._cleaningLayerKey;
    CanvasRenderingContext2D.prototype.drawImage=function(...args){
      const wrap=this.canvas.parentElement;
      if(wrap?.classList.contains('page-sheet'))stageDraws.push(wrap.dataset.id);
      return draw.apply(this,args);
    };
    const input=document.querySelector('#bubbleFontSize');
    input.value='21';
    input.dispatchEvent(new Event('input',{bubbles:true}));
  });
  expect(await page.evaluate(()=>({draws:stageDraws.length,
    stable:savedLayer===__mts.currentPage().cleaningLayer && savedCleaningKey===__mts.currentPage()._cleaningLayerKey})))
    .toEqual({draws:0,stable:true});
  await page.locator('.page-sheet').nth(1).locator('canvas').click({position:{x:10,y:10},force:true});
  await page.waitForFunction(()=>__mts.currentPage()===__mts.state.pages[1]);
  expect(await page.evaluate(()=>stageDraws.sort())).toEqual(await page.evaluate(()=>__mts.state.pages.slice(0,2).map(p=>p.id).sort()));
  expect(errors).toEqual([]);
});

test('PNG export ignores a duplicate click and discards an encode cancelled in progress',async({page})=>{
  await boot(page);
  await page.click('[data-tab="style"]');
  if(await page.locator('#styleAutoTrim').isChecked()) await page.locator('label.switch:has(#styleAutoTrim)').click();
  await addTextBox(page,'ทดสอบส่งออก');
  await page.evaluate(()=>{
    const encode=HTMLCanvasElement.prototype.toBlob;
    window.pngEncodes=0;
    HTMLCanvasElement.prototype.toBlob=function(...args){
      pngEncodes++;
      if(pngEncodes===1) window.finishFirstPng=()=>encode.apply(this,args);
      else return encode.apply(this,args);
    };
  });
  const downloads=[];
  page.on('download',file=>downloads.push(file));
  await page.click('#downloadPageBtn');
  await page.evaluate(()=>{
    const button=document.querySelector('#exportPngBtn');
    button.click();
    button.click();
  });
  await page.waitForFunction(()=>pngEncodes===1 && Boolean(window.finishFirstPng),null,{timeout:10000});
  await page.click('#jobCancelBtn');
  await page.evaluate(()=>window.finishFirstPng());
  await expect(page.locator('#jobBar')).toBeHidden();
  expect(downloads).toHaveLength(0);
  expect(await page.evaluate(()=>pngEncodes)).toBe(1);
  await page.click('#downloadPageBtn');
  const [file]=await Promise.all([page.waitForEvent('download'),page.click('#exportPngBtn')]);
  const img=await decodePng(fs.readFileSync(await file.path()));
  expect([img.width,img.height]).toEqual([SYNTH.W,SYNTH.H]);
});
