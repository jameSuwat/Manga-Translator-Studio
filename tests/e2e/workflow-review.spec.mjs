import { test, expect } from '@playwright/test';
import { PNG } from 'pngjs';
import JSZip from 'jszip';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { boot, collectErrors, FIXTURES, SYNTH, addTextBox, comparePixels, dragLocator } from './helpers.mjs';

import { fixture } from '../helpers/boundary-fixture.mjs';
import { glyphFixture } from '../helpers/glyph-fixture.mjs';
import { burstFixture } from '../helpers/burst-fixture.mjs';

for (const gap of [3,12]) test('Burst bubble UI and PNG, aperture '+gap,async({page})=>{
  const f=burstFixture({gap,uneven:true,tail:true});
  const {api,errors}=await setup(page,[{
    name:'burst.png',mimeType:'image/png',buffer:PNG.sync.write(f),
  }]);
  const norm=([x,y])=>[1000*x/f.width,1000*y/f.height];
  const {x,y,w,h}=f.r.box;
  api.regions=[{...sample,shape:f.r.shape.map(norm),box:[...norm([x,y]),...norm([x+w,y+h])]}];
  await translate(page);
  await clean(page);
  await page.click('#boundaryPreview summary');
  await expect(page.locator('#boundaryMessage')).toContainText(gap===3?'ตรวจพบขอบ':'ไม่สามารถ');
  expect((await info(page)).status).toBe(gap===3?'applied':'blocked');
  const expected={...f,data:Buffer.from(f.data)};
  if(gap===3)for(let i=0;i<f.ink.length;i++)if(f.ink[i])expected.data.fill(255,i*4,i*4+4);
  equalPixels(await png(page),expected);
  equalPixels(PNG.sync.read(await download(page,'#originalExport')),f);
  if(gap===3){
    await page.click('#editCleanMaskBtn');
    const box=await page.locator('#maskCanvas').boundingBox();
    const point=(px,py)=>[box.x+px*box.width/f.width,box.y+py*box.height/f.height];
    await page.mouse.move(...point(133,106));
    await page.mouse.down();
    await page.mouse.move(...point(223,107),{steps:12});
    await page.mouse.up();
    await page.click('#maskApplyBtn');
    await page.waitForFunction(()=>window.__mts.currentPage().cleaningBoxes[0].result?.kind==='mask');
    await page.click('#maskCloseBtn');
    const manual=await png(page);
    let changed=0;
    for(let i=0;i<f.ink.length;i++){
      if(manual.data.readUInt32LE(i*4)===f.data.readUInt32LE(i*4))continue;
      if(!f.ink[i])throw Error('manual brush changed a non-text reference pixel '+i);
      changed++;
    }
    expect(changed).toBeGreaterThan(0);
  }
  expect(errors).toEqual([]);
});

for (const k of [4,16,14,20]) test('BP browser boundary '+k,async({page})=>{
  const f=fixture(k);
  const file={name:'boundary.png',mimeType:'image/png',buffer:PNG.sync.write(f)};
  const {api,errors}=await setup(page,k===4?[file,{...file,name:'other.png'}]:[file]);
  const norm=([x,y])=>[1000*x/f.width,1000*y/f.height];
  const shape=f.r.shape.map(norm);
  api.regions=[{...sample,shape,box:[...shape[0],...shape[2]]}];
  await translate(page);
  await clean(page);
  await page.click('#boundaryPreview summary');
  await expect(page.locator('#boundaryMessage')).toContainText(k===14||k===20?'ไม่สามารถ':'ตรวจพบ');
  const b=await info(page);
  console.log('boundary',k,b.status,b.reasons);
  const expected={...f,data:Buffer.from(f.data)};
  if(k===14||k===20) expect(b.status).toBe('blocked');
  else {
    expect(b.status).toBe('applied');
    for(let i=0;i<f.text.length;i++)if(f.text[i])expected.data.fill(255,i*4,i*4+4);
  }
  equalPixels(await png(page),expected);
  equalPixels(PNG.sync.read(await download(page,'#originalExport')),f);
  if(k===4){
    const selectPage=async index=>{
      await page.locator('.page-sheet').nth(index).locator('canvas').click({position:{x:10,y:10},force:true});
      await page.waitForFunction(i=>window.__mts.currentPage()===window.__mts.state.pages[i],index);
    };
    await selectPage(1);
    await translate(page);
    const zip=await JSZip.loadAsync(await download(page,'#downloadAllBtn',false));
    const items=Object.values(zip.files).filter(entry=>entry.name.endsWith('.png'));
    expect(items).toHaveLength(2);
    const pages=await Promise.all(items.map(async item=>PNG.sync.read(await item.async('nodebuffer'))));
    expect(pages.map(img=>comparePixels(img,expected).changedPixels)).toEqual([0,0]);
    await selectPage(0);
    await page.click('#modeTextBtn');
    await page.click('[data-tab="boxes"]');
    await page.locator('.review-link').first().click();
    await page.click('#editCleanMaskBtn');
    const box=await page.locator('#maskCanvas').boundingBox();
    const point=(x,y)=>[box.x+x*box.width/f.width,box.y+y*box.height/f.height];
    await page.mouse.move(...point(135,105));
    await page.mouse.down();
    await page.mouse.move(...point(205,182),{steps:10});
    await page.mouse.up();
    await page.click('#maskApplyBtn');
    await page.waitForFunction(()=>window.__mts.currentPage().cleaningBoxes[0].result?.kind==='mask');
    await page.click('#maskCloseBtn');
    const manual=await png(page);
    for(let i=0;i<f.text.length;i++)if(!f.allowed[i]&&manual.data.readUInt32LE(4*i)!==f.data.readUInt32LE(4*i))throw Error('outside manual area '+i);
    expect(comparePixels(manual,f).changedPixels).toBeGreaterThan(0);
  }
  expect(errors).toEqual([]);
});

for (const narrow of [false,true]) test('Glyph review '+(narrow?'outside geometry':'local re-clean'),async({page})=>{
  const f=glyphFixture({ghost:true,narrow:narrow?'ui':false});
  const {api,errors}=await setup(page,[{name:'glyph.png',mimeType:'image/png',
    buffer:PNG.sync.write({width:f.width,height:f.height,data:f.original})}]);
  const {x,y,w,h}=f.region.box;
  const norm=([px,py])=>[px*1000/f.width,py*1000/f.height];
  api.regions=[{...sample,shape:f.region.shape.map(norm),box:[...norm([x,y]),...norm([x+w,y+h])]}];
  await translate(page);
  await clean(page);
  await expect(page.locator('#glyphReviewInfo')).toContainText(narrow?'เลยพื้นที่คลีน':'คลีนซ้ำเฉพาะจุดแล้ว');
  const review=await page.evaluate(()=>__mts.currentPage().cleaningBoxes[0].result.glyphReview);
  expect(review.passes).toBe(1);
  expect(review.accepted).toBe(true);
  expect(review.initialResidual).toBeGreaterThan(0);
  expect((await info(page)).quality).toBe('needs-review');
  await page.click('#boundaryPreview summary');
  const exported=await png(page);
  if(narrow){
    let changed=0,unchanged=0;
    for(let i=0;i<f.glyph.length;i++){
      if(!(f.glyph[i]||f.aa[i])){
        if(exported.data.readUInt32LE(i*4)!==f.original.readUInt32LE(i*4))throw Error('non-glyph pixel changed '+i);
      }
      else if(exported.data.readUInt32LE(i*4)!==f.original.readUInt32LE(i*4)){
        if(i%f.width>=f.region.shape[1][0])throw Error('glyph outside the polygon changed '+i);
        changed++;
      }
      else unchanged++;
    }
    expect(changed).toBeGreaterThan(0);
    expect(unchanged).toBeGreaterThan(0);
    expect(review.outsideGeometry).toBeGreaterThan(0);
  }else equalPixels(exported,{width:f.width,height:f.height,data:f.reference});
  equalPixels(PNG.sync.read(await download(page,'#originalExport')),{width:f.width,height:f.height,data:f.original});
  await page.click('#approveClean');
  await page.click('#modeTextBtn');
  await expect(page.locator(overlay)).toHaveText('ทดสอบ');
  expect(errors).toEqual([]);
});

const root = process.env.MTS_EVIDENCE_ROOT || path.resolve('.freebuff/phase5');
const dataset = path.join(root, 'real-image-dataset');
const manual = path.join(root, 'diag-5221/manual.json');
const registry = path.join(dataset, 'dataset-registry.json');
const output = '.freebuff/phase5/e2e-results/review';
const draft = '.bl-text-input';
const overlay = '.page-sheet.active .bubble-edit';
const sha = data => crypto.createHash('sha256').update(data).digest('hex');
const read = name => JSON.parse(fs.readFileSync(name, 'utf8'));
const sample = {
  box: [150, 200, 550, 433.3333333333333],
  shape: [[150, 200], [550, 200], [550, 433.3333333333333], [150, 433.3333333333333]],
  original: '原文', translation: 'ทดสอบ', color: '#141414',
};

async function setup(page, files = [FIXTURES.page]) {
  const errors = collectErrors(page);
  const api = { regions: [sample], count: 0 };
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url());
    const data = { configured: true, serverless: true, models: [], keys: [] };
    if (url.pathname === '/api/translate') {
      const index = api.count++;
      if (api.wait) await api.wait;
      const regions = typeof api.regions === 'function' ? api.regions(index) : api.regions;
      return route.fulfill({ json: { regions, terms: [] } });
    }
    return route.fulfill({ json: data });
  });
  await boot(page, files);
  await page.click('[data-tab="style"]');
  if (await page.isChecked('#styleAutoTrim')) await page.click('label.switch:has(#styleAutoTrim)');
  await page.click('[data-tab="boxes"]');
  return { errors, api };
}

async function translate(page) {
  await Promise.all([page.waitForResponse(r => r.url().endsWith('/api/translate')), page.click('#retranslateBtn')]);
  await page.waitForFunction(() => window.__mts.currentPage().status === 'done');
  await expect(page.locator(draft).first()).toHaveValue('ทดสอบ');
  await page.click('#modeTextBtn');
  await expect(page.locator(overlay).first()).toHaveText('ทดสอบ');
}

async function clean(page) {
  await page.locator('.review-link').first().click();
  await page.click('#applySelectedCleanBtn');
  await expect(page.locator(overlay)).toHaveCount(0);
}

async function download(page, selector = '#exportPngBtn', text = true) {
  await page.click('#downloadPageBtn');
  if ((await page.isChecked('#exportTextChk')) !== text) await page.click('.export-check');
  const [file] = await Promise.all([page.waitForEvent('download'), page.click(selector)]);
  return fs.readFileSync(await file.path());
}

async function png(page, name, text = false) {
  const buf = await download(page, '#exportPngBtn', text);
  if (name) {
    fs.mkdirSync(output, { recursive: true });
    fs.writeFileSync(path.join(output, name + '.png'), buf);
  }
  return PNG.sync.read(buf);
}

function equalPixels(actual, expected) {
  expect([actual.width, actual.height]).toEqual([expected.width, expected.height]);
  expect(Buffer.compare(actual.data, expected.data)).toBe(0);
}

// Construct expected pixels directly from fixture geometry, without application gates.
function cleanFixture() {
  const expected = PNG.sync.read(fs.readFileSync(FIXTURES.page));
  for (const { x,y,w,h } of SYNTH.TEXT_BLOCKS) {
    for (let row = y; row < y+h; row++) expected.data.fill(255, (row*400+x)*4, (row*400+x+w)*4);
  }
  return expected;
}

async function info(page) {
  return page.evaluate(() => {
    const p = window.__mts.currentPage();
    const b = p.cleaningBoxes[0];
    return { status: b.status, quality: b.quality, revision: b.result?.revision,
      reasons: b.reasons, text: p.regions[0].translation, approval: b.approval };
  });
}

test('WF-B01 automatic cleaning, optional approval, fixed font, undo/redo and revert', async ({page}) => {
  // Expose only the existing glyph painter for a separate, explicit expected
  // composite. Neither the production gate nor paintPage chooses its inputs.
  await page.route('**/app.js', async route=>{
    const response=await route.fetch();
    await route.fulfill({response,body:(await response.text())+
      '\nwindow.paintExpected = (ctx,r) => drawRegionText(ctx,r,layoutText(ctx,r.translation,r,state.lang));'});
  });
  const { errors, api } = await setup(page);
  await translate(page);
  expect(await info(page)).toMatchObject({ status:'applied', quality:'needs-review', approval:null });
  const firstText = await png(page, 'unapproved-text', true);
  expect(await page.evaluate(() => window.lastExportWarning)).toContain('1 กล่อง');
  expect(comparePixels(firstText, cleanFixture()).changedPixels).toBeGreaterThan(0);
  await page.locator(draft).fill('ข้อความ');
  await page.locator('.review-link').first().click();
  await page.click('#cleanUndoBtn');
  equalPixels(await png(page, 'automatic-undo'), PNG.sync.read(fs.readFileSync(FIXTURES.page)));
  await page.click('#modeTextBtn');
  await expect(page.locator(overlay)).toHaveText('ข้อความ');
  await page.locator('.review-link').first().click();
  await page.click('#cleanRedoBtn');
  expect(await info(page)).toMatchObject({ status:'applied', quality:'needs-review', text:'ข้อความ' });
  const expected = cleanFixture();
  equalPixels(await png(page, 'review'), expected);
  await page.evaluate(() => { window.layerBefore = window.__mts.currentPage().cleaningLayer; });
  await page.click('#approveClean');
  const initial = await info(page);
  expect(initial.approval).toBe(initial.revision);
  await expect(page.locator(overlay)).toHaveCount(0);
  await page.click('#modeTextBtn');
  await expect(page.locator(overlay)).toHaveText('ข้อความ');
  const size = await page.locator('.bubble').first().getAttribute('data-effective-font-size');
  await page.locator(draft).fill('ข้อความยาวมาก'.repeat(8));
  await expect(page.locator('.bubble').first()).toHaveAttribute('data-effective-font-size', size);
  await page.locator(draft).fill('ข้อความ');
  await page.waitForTimeout(750);
  expect(await page.evaluate(() => window.layerBefore === window.__mts.currentPage().cleaningLayer)).toBe(true);
  const marked = await png(page, 'approved', true);
  expect(comparePixels(marked, expected).changedPixels).toBeGreaterThan(0);
  const reference = await page.evaluate(async src => {
    const c=document.createElement('canvas'), img=new Image();
    img.src=src;
    await img.decode();
    c.width=400; c.height=300;
    const ctx=c.getContext('2d');
    ctx.drawImage(img,0,0);
    ctx.textBaseline='middle';
    window.paintExpected(ctx,window.__mts.currentPage().regions[0]);
    return c.toDataURL().split(',')[1];
  },'data:image/png;base64,'+PNG.sync.write(expected).toString('base64'));
  equalPixels(marked,PNG.sync.read(Buffer.from(reference,'base64')));
  for (let i=0; i<400*300; i++) {
    const x=i%400, y=Math.floor(i/400);
    if (x>=58 && x<=222 && y>=58 && y<=132) continue;
    if (marked.data.readUInt32LE(i*4) !== expected.data.readUInt32LE(i*4)) throw Error('unexpected mark at '+i);
  }
  equalPixels(await png(page, null, false), expected);
  await page.click('.review-link');
  await page.click('#revokeClean');
  equalPixels(await png(page, 'revoked'), expected);
  await page.click('#cleanUndoBtn');
  expect((await info(page)).approval).toBe(initial.revision);
  await page.click('#cleanRedoBtn');
  expect((await info(page)).approval).toBeNull();
  await page.click('#approveClean');
  await page.click('#applySelectedCleanBtn');
  expect((await info(page)).revision).not.toBe(initial.revision);
  await expect(page.locator('#approveClean')).toBeEnabled();
  await page.click('#revertSelectedCleanBtn');
  equalPixels(await png(page), PNG.sync.read(fs.readFileSync(FIXTURES.page)));
  expect(api.count).toBe(1);
  expect(errors).toEqual([]);
});

test('WF-B02 two owners, error state injection, explicit free text, mixed ZIP', async ({page}) => {
  const {api,errors} = await setup(page,[FIXTURES.page,FIXTURES.alt]);
  api.regions = [sample, {...sample, box:[700,550,950,800], shape:null}];
  await translate(page);
  await expect(page.locator(draft)).toHaveCount(2);
  await clean(page);
  await page.click('#approveClean');
  await page.click('#modeTextBtn');
  await expect(page.locator(overlay)).toHaveCount(2);
  await page.evaluate(() => {
    const b = window.__mts.currentPage().cleaningBoxes[1];
    b.status = 'error';
    b.pendingApply = false;
    b.reasons = ['inpaint-error'];
  });
  await page.click('#modeCleanBtn');
  await page.click('#modeTextBtn');
  await expect(page.locator(overlay)).toHaveCount(2);
  await expect(page.locator('.bl-item').last()).toContainText('คลีนไม่สำเร็จ');
  const first = await png(page, null, true);
  await page.locator('.page-sheet').nth(1).locator('canvas').click({position:{x:20,y:20},force:true});
  await addTextBox(page,'เครดิต');
  const second = await png(page, null, true);
  expect(comparePixels(second,PNG.sync.read(fs.readFileSync(FIXTURES.alt))).changedPixels).toBeGreaterThan(0);
  const zip = await JSZip.loadAsync(await download(page,'#downloadAllBtn'));
  const files = Object.values(zip.files).filter(f=>f.name.endsWith('.png'));
  expect(files).toHaveLength(2);
  const all = await Promise.all(files.map(async f=>PNG.sync.read(await f.async('nodebuffer'))));
  for (const expected of [first,second]) expect(all.some(img=>img.data.equals(expected.data))).toBe(true);
  expect(errors).toEqual([]);
});

test('WF-B04 error, rollback, geometry invalidation, confirmed exemption', async ({page}) => {
  const {errors} = await setup(page);
  await translate(page);
  // Fault injection is confined to this browser context. Throw inside fillErase.
  const failNextFill = () => page.evaluate(() => {
    const proto = CanvasRenderingContext2D.prototype;
    const fill = proto.fill;
    proto.fill = function(...args) {
      if (this.canvas.width === 400 && this.canvas.height === 300) {
        proto.fill = fill;
        throw new Error('controlled canvas failure');
      }
      return fill.apply(this,args);
    };
  });
  await page.locator('.review-link').first().click();
  await page.click('#revertSelectedCleanBtn');
  await failNextFill();
  await page.click('#applySelectedCleanBtn');
  expect((await info(page)).status).toBe('error');
  await expect(page.locator('#approveClean')).toBeDisabled();
  equalPixels(await png(page),PNG.sync.read(fs.readFileSync(FIXTURES.page)));
  await page.click('#applySelectedCleanBtn');
  await page.click('#approveClean');
  const old = await info(page);
  await failNextFill();
  await page.click('#applySelectedCleanBtn');
  expect(await info(page)).toEqual(old);
  await dragLocator(page,page.locator('.clean-box.sel .clean-move'),10,8);
  expect(await info(page)).toMatchObject({quality:'stale',status:'pending',approval:null});
  await expect(page.locator('#approveClean')).toBeDisabled();
  await page.click('#modeTextBtn');
  await expect(page.locator(overlay)).toHaveText('ทดสอบ');
  page.once('dialog', d => d.dismiss());
  await page.click('.independent-text');
  await expect(page.locator(overlay)).toHaveText('ทดสอบ');
  page.once('dialog', d => d.accept());
  await page.click('.independent-text');
  await expect(page.locator(overlay)).toHaveText('ทดสอบ');
  await page.click('#undoBtn');
  await expect(page.locator(overlay)).toHaveText('ทดสอบ');
  expect(errors).toEqual([]);
});

test('WF-B05 review invalidation after settings, batch and pending export', async ({page}) => {
  const {errors}=await setup(page);
  await translate(page);
  await page.click('#modeCleanBtn');
  await page.click('#recleanPageBtn');
  await expect(page.locator('#reviewSummary')).toContainText('รอตรวจสอบ');
  await page.locator('.clean-box').first().click();
  await page.click('#approveClean');
  await page.locator('#cleanStrength').evaluate(el=>{
    el.value='60'; el.dispatchEvent(new Event('input',{bubbles:true}));
  });
  expect((await info(page)).approval).toBeNull();
  equalPixels(await png(page),cleanFixture());
  await page.click('#modeTextBtn');
  await expect(page.locator(overlay)).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('WF-B03 late mock response cannot overwrite edited draft', async ({page}) => {
  const {api,errors} = await setup(page);
  await translate(page);
  let release;
  api.wait = new Promise(done=>{release=done;});
  await Promise.all([page.waitForRequest(r=>r.url().endsWith('/api/translate')),page.click('#retranslateBtn')]);
  try { await page.locator(draft).fill('ฉบับล่าสุด'); } finally { release(); }
  await page.waitForFunction(()=>window.__mts.currentPage().status !== 'translating');
  expect((await info(page)).text).toBe('ฉบับล่าสุด');
  await expect(page.locator(overlay)).toHaveText('ฉบับล่าสุด');
  expect(errors).toEqual([]);
});

test('WF-B06 explicit caption dependency and invalidation across modes', async ({page}) => {
  const {errors}=await setup(page);
  await translate(page);
  await addTextBox(page,'หมายเหตุ');
  await expect(page.locator(overlay)).toHaveCount(2);
  const link = page.locator('.bl-item details');
  await link.locator('summary').click();
  await link.locator('input').check();
  await expect(page.locator(overlay)).toHaveCount(2);
  await clean(page);
  await page.click('#approveClean');
  await page.click('#modeTextBtn');
  await expect(page.locator(overlay)).toHaveCount(2);
  await page.locator('.review-link').first().click();
  await page.click('#revertSelectedCleanBtn');
  await page.click('#modeTextBtn');
  await expect(page.locator(overlay)).toHaveCount(2);
  await expect(page.locator(draft).last()).toHaveValue('หมายเหตุ');
  expect(errors).toEqual([]);
});

test('WF-B07 automatic batch preserves page identity, typography and export choice', async ({page}) => {
  const blocked = { ...sample, original:'別', translation:'กล่องสอง', box:[700,550,950,800], shape:null };
  const {api,errors} = await setup(page,[FIXTURES.page,FIXTURES.alt,FIXTURES.page].map((file,i) => ({
    name:'page-' + i + '.png', mimeType:'image/png', buffer:fs.readFileSync(file),
  })));
  api.regions = [sample, blocked];
  await page.click('#translateAllBtn');
  await page.waitForFunction(() => window.__mts.state.pages.every(p => p.status === 'done') &&
    !window.__mts.state.translatingAll);
  expect(api.count).toBe(3);
  const pages = await page.evaluate(() => __mts.state.pages.map(p => ({
    ids:p.textBoxes.map(t => t.id),
    owners:p.regions.map(r => r.draftPageId),
    pageId:p.id,
    boxes:p.cleaningBoxes.map(b => ({status:b.status, approval:b.approval})),
  })));
  expect(new Set(pages.flatMap(p => p.ids)).size).toBe(6);
  for (const p of pages) {
    expect(p.owners).toEqual([p.pageId,p.pageId]);
    expect(p.boxes).toHaveLength(2);
    expect(p.boxes.every(b => b.approval === null)).toBe(true);
  }
  expect(pages[0].boxes.map(b => b.status)).toEqual(['applied','blocked']);
  await expect(page.locator(overlay)).toHaveText(['ทดสอบ','กล่องสอง']);

  await page.evaluate(() => { window.allowReviewExport = false; });
  const downloads = [];
  page.on('download', file => downloads.push(file));
  await page.click('#downloadPageBtn');
  await page.click('#exportPngBtn');
  await expect(page.locator('#jobBar')).toBeHidden();
  expect(await page.evaluate(() => window.lastExportWarning)).toContain('2 กล่อง');
  expect(downloads).toHaveLength(0);
  await page.evaluate(() => { window.allowReviewExport = true; });
  const withText = await png(page,null,true);
  const cleanOnly = await png(page);
  expect(comparePixels(withText,cleanOnly).changedPixels).toBeGreaterThan(0);
  const zip = await JSZip.loadAsync(await download(page,'#downloadAllBtn',true));
  const pngs = Object.values(zip.files).filter(f => f.name.endsWith('.png'));
  expect(pngs).toHaveLength(3);
  equalPixels(PNG.sync.read(await pngs[0].async('nodebuffer')),withText);

  await page.locator('.bubble').first().click();
  await page.locator('#bubbleFontSize').evaluate(el => {
    el.value = '28';
    el.dispatchEvent(new Event('input', {bubbles:true}));
  });
  const typography = () => page.evaluate(() => {
    const p = __mts.currentPage();
    const r = p.regions[0];
    return {id:p.textBoxes[0].id, fontSize:r.fontSize, font:r.font, box:r.box, rot:r.rot};
  });
  const before = await typography();
  api.regions = [{...sample, translation:'คำใหม่'},blocked];
  await Promise.all([page.waitForResponse(r => r.url().endsWith('/api/translate')),page.click('#retranslateBtn')]);
  await expect(page.locator(overlay).first()).toHaveText('คำใหม่');
  expect(await typography()).toEqual(before);
  expect(errors).toEqual([]);
});

test('WF-B08 cancelling automatic cleaning retains received text and stops the next page', async ({page}) => {
  const {api,errors}=await setup(page,[FIXTURES.page,FIXTURES.alt]);
  api.regions=[sample,{...sample,original:'別',translation:'กล่องสอง',box:[700,550,950,800],shape:null}];
  await page.evaluate(() => {
    const label=document.querySelector('#jobLabel');
    const observer=new MutationObserver(() => {
      if (!label.textContent.includes('กำลังคลีน 2/2')) return;
      observer.disconnect();
      document.querySelector('#jobCancelBtn').click();
    });
    observer.observe(label,{childList:true});
  });
  await page.click('#translateAllBtn');
  await expect(page.locator('#jobBar')).toBeHidden();
  await expect(page.locator(overlay)).toHaveText(['ทดสอบ','กล่องสอง']);
  expect(await page.evaluate(() => __mts.state.pages.map(p => p.status))).toEqual(['done','idle']);
  expect(await page.evaluate(() => __mts.currentPage().cleaningBoxes.map(b=>[b.status,b.reasons]))).toEqual([
    ['applied',[]],['pending',['auto-cancelled']],
  ]);
  expect(api.count).toBe(1);
  await expect(page.locator('#translateAllBtn')).toBeEnabled();
  await expect(page.locator('#retranslateBtn')).toBeEnabled();
  expect(errors).toEqual([]);
});

function layoutFixture(w, h, bubble, ink) {
  const pixels = new PNG({width:w,height:h});
  const paint = (rect, rgb) => {
    const color = Buffer.from([...rgb,255]);
    for (let y=rect[1]; y<rect[3]; y++) pixels.data.fill(color,(y*w+rect[0])*4,(y*w+rect[2])*4);
  };
  paint([0,0,w,h],[110,130,150]);
  paint(bubble,[15,15,15]);
  const rim = Math.max(3,Math.round(w/150));
  paint([bubble[0]+rim,bubble[1]+rim,bubble[2]-rim,bubble[3]-rim],[255,255,255]);
  paint(ink,[20,20,20]);
  return pixels;
}

function mockOcr(w, h, box, outline, translation, y=0) {
  const point = ([x,v]) => [1000*x/w,1000*(v-y)/h];
  return {...sample, box:[...point(box.slice(0,2)),...point(box.slice(2))],
    shape: outline ? [point(outline.slice(0,2)),point([outline[2],outline[1]]),
      point(outline.slice(2)),point([outline[0],outline[3]])] : null, translation};
}

test('P24 readable Thai layout scales in image units and stays fixed after zoom, edits and reclean', async ({page}) => {
  const sizes = [[480,320],[1080,720],[2160,1440]];
  const translation = 'ทดสอบภาษาไทย 25% และ English!';
  const pages = sizes.map(([w,h],i) => {
    const rect = f => f.map((v,j) => Math.round(v*(j%2?h:w)));
    const bubble = rect([.18,.18,.82,.82]);
    const ink = rect([.49,.42,.53,.58]);
    const shape = rect([.21,.21,.79,.79]);
    const input = layoutFixture(w,h,bubble,ink);
    return { mock:mockOcr(w,h,ink,shape,translation), original: input, ink,
      file:{name:'layout-'+i+'.png',mimeType:'image/png',buffer:PNG.sync.write(input)} };
  });
  const {api,errors}=await setup(page,pages.map(p=>p.file));
  api.regions = index => [pages[index].mock];
  await page.click('#translateAllBtn');
  await page.waitForFunction(() => __mts.state.pages.every(p => p.status === 'done') && !__mts.state.translatingAll);
  const metrics = await page.evaluate(() => __mts.state.pages.map(p => {
    const r=p.regions[0], b=p.cleaningBoxes[0];
    return {width:p.width, box:r.box, ocr:r.ocrBox, font:r.fontSize, angle:r.angle,
      source:r.layoutSource, clean:b.status, reasons:b.reasons, glyph:b.result?.glyphReview?.inside};
  }));
  for(const m of metrics) {
    expect(m.source,JSON.stringify(m)).toBe('bubble-interior');
    expect(m.box.w).toBeGreaterThan(m.ocr.w*5);
    expect(m.font).toBeGreaterThan(14);
    expect(m.angle).toBe(0);
    expect(m.clean).toBe('applied');
    expect(m.glyph).toBe(0);
  }
  for(const m of metrics) {
    const proportional = Math.min(160, metrics[0].font*m.width/480);
    expect(Math.abs(m.font-proportional)/m.width,JSON.stringify(metrics)).toBeLessThan(.01);
    expect(Math.abs(m.box.w/m.width-metrics[0].box.w/480)).toBeLessThan(.02);
  }
  await expect(page.locator(overlay)).toHaveText(translation);
  const before = await png(page,null,true);
  const cleanOnly = await png(page,'p24-layout-clean-only');
  const box=metrics[0].box;
  for(let y=0;y<before.height;y++) for(let x=0;x<before.width;x++) {
    if(x>=Math.floor(box.x)-1 && x<=Math.ceil(box.x+box.w)+1 && y>=Math.floor(box.y)-1 && y<=Math.ceil(box.y+box.h)+1) continue;
    const j=(y*before.width+x)*4;
    if (before.data.readUInt32LE(j) !== cleanOnly.data.readUInt32LE(j)) throw Error('text escaped layout box');
  }
  expect(comparePixels(before,cleanOnly).changedPixels).toBeGreaterThan(0);
  await page.click('#zoomIn');
  await page.click('#zoomOut');
  await page.click('#zoomFit');
  await page.setViewportSize({width:1080,height:780});
  await page.locator('.page-sheet').nth(1).locator('canvas').click({position:{x:4,y:4},force:true});
  await page.locator('.page-sheet').first().locator('canvas').click({position:{x:4,y:4},force:true});
  await page.locator(draft).first().fill('ข้อความใหม่ที่ยาวขึ้น '.repeat(20));
  await expect(page.locator('.page-sheet.active .bubble')).toHaveAttribute('data-overflow','1');
  await clean(page);
  await page.click('#modeTextBtn');
  expect(await page.evaluate(() => {
    const r=__mts.currentPage().regions[0];
    return {box:r.box,font:r.fontSize};
  })).toEqual({box,font:metrics[0].font});
  expect(errors).toEqual([]);
  fs.mkdirSync(output,{recursive:true});
  fs.writeFileSync(path.join(output,'p24-layout.json'),JSON.stringify(metrics,null,2));
  fs.writeFileSync(path.join(output,'p24-layout-after.png'),PNG.sync.write(before));
  fs.writeFileSync(path.join(output,'p24-layout-original.png'),PNG.sync.write(pages[0].original));
});

test('P24 uncertain OCR geometry stays horizontal, visible and marked for review', async ({page}) => {
  const {api,errors}=await setup(page);
  api.regions=[{...sample,box:[480,200,525,700],shape:null,angle:90,translation:'ทั้งหมด 35% และ English'}];
  await page.click('#retranslateBtn');
  await page.waitForFunction(() => __mts.currentPage().status === 'done');
  await expect(page.locator(overlay)).toHaveText('ทั้งหมด 35% และ English');
  await expect(page.locator('.bl-item').first()).toContainText('ใช้กรอบ OCR');
  await expect(page.locator('.page-sheet.active .bubble')).toHaveAttribute('data-overflow','1');
  const state = await page.evaluate(() => {
    const p=__mts.currentPage(), r=p.regions[0];
    return {angle:r.angle, box:r.box, ocr:r.ocrBox, wrap:r.wrapping, status:p.cleaningBoxes[0].status};
  });
  expect(state).toMatchObject({angle:0,wrap:'nowrap',status:'blocked'});
  expect(state.box).toEqual(state.ocr);
  equalPixels(await png(page),PNG.sync.read(fs.readFileSync(FIXTURES.page)));
  expect(errors).toEqual([]);
});

test('P24 keeps the complete bubble at a long-page OCR seam', async ({page}) => {
  const w=1080,h=6000, chunkH=1458, nextY=1312;
  const bubble=[210,1325,870,1515], ink=[450,1380,630,1440];
  const pixels=layoutFixture(w,h,bubble,ink);
  const {api,errors}=await setup(page,[{name:'seam.png',mimeType:'image/png',buffer:PNG.sync.write(pixels)}]);
  const mock = (outline,y) => mockOcr(w,chunkH,ink,outline,'แปลข้ามช่วงภาพ',y);
  api.regions = i => i===0 ? [mock([229,1338,851,1458],0)] : i===1 ? [mock([229,1338,851,1500],nextY)] : [];
  await page.click('#retranslateBtn');
  await page.waitForFunction(() => __mts.currentPage().status === 'done');
  await expect(page.locator(overlay)).toHaveText('แปลข้ามช่วงภาพ');
  expect(await page.evaluate(() => {
    const p=__mts.currentPage(), r=p.regions[0], b=p.cleaningBoxes[0];
    return {count:p.regions.length, bottom:Math.round(Math.max(...b.polygon.map(pt=>pt[1]))), status:b.status, font:r.fontSize};
  })).toMatchObject({count:1,bottom:1500,status:'applied',font:expect.any(Number)});
  const after=await png(page,'p24-seam-after');
  expect([after.width,after.height]).toEqual([w,h]);
  let changed=0;
  for(let y=0;y<h;y++) for(let x=0;x<w;x++) {
    const pos=(y*w+x)*4;
    if(after.data.readUInt32LE(pos)===pixels.data.readUInt32LE(pos)) continue;
    if(x<ink[0] || x>=ink[2] || y<ink[1] || y>=ink[3]) throw Error('outside glyph '+x+','+y);
    changed++;
  }
  expect(changed).toBe((ink[2]-ink[0])*(ink[3]-ink[1]));
  expect(errors).toEqual([]);
});

test('P25 keeps translation ownership on reordered OCR and exports only diagnostic fields', async ({page}) => {
  const {api,errors}=await setup(page);
  const first = {...sample, original:'同じ', translation:'ข้อความกล่องแรก',
    box:[160,210,250,330], shape:[[690,510],[920,510],[920,770],[690,770]]};
  const second = {...sample, original:'同じ', translation:'ข้อความกล่องสอง',
    box:[700,530,910,790], shape:null};
  api.regions=[first,second];
  const run=async()=>{
    await page.click('#retranslateBtn');
    await page.waitForFunction(()=>__mts.currentPage().status === 'done');
  };
  await run();
  await expect(page.locator(overlay)).toHaveText([second.translation]);
  await expect(page.locator(draft).first()).toHaveValue(first.translation);
  const idByX = () => page.evaluate(() => Object.fromEntries(__mts.currentPage().regions.map(r=>[r.ocrBox.x,r.id])));
  const ids=await idByX();
  await expect(page.locator('.bl-item').first()).toContainText('กรอบ OCR ไม่ตรงกับเส้นขอบ');
  expect(await page.evaluate(() => __mts.currentPage().cleaningBoxes
    .some(b=>b.legacyRegionId===__mts.currentPage().regions[0].id))).toBe(false);
  equalPixels(await png(page),PNG.sync.read(fs.readFileSync(FIXTURES.page)));
  api.regions=[{...second, translation:'สองใหม่'},{...first, translation:'หนึ่งใหม่'}];
  await run();
  await expect(page.locator(overlay)).toHaveText(['สองใหม่']);
  await expect(page.locator(draft).last()).toHaveValue('หนึ่งใหม่');
  expect(await idByX()).toEqual(ids);
  await page.evaluate(() => { __mts.state.tempApiKey = 'secret-test-value-for-export'; });
  const data=(await download(page,'#exportDiagnosticsBtn')).toString();
  expect(data).not.toContain('secret-test-value-for-export');
  expect(data).not.toMatch(/api.?key|authorization|data:image|providererror|envVar/i);
  const diagnostic=JSON.parse(data);
  expect(diagnostic.pages[0].regions).toEqual([
    expect.objectContaining({regionId:ids[280],rawOcrGeometry:second.box,
      mapping:expect.objectContaining({hasTranslation:true}),slice:expect.objectContaining({y:0,w:400,h:300})}),
    expect.objectContaining({regionId:ids[64],rawOcrGeometry:first.box,
      mapping:expect.objectContaining({issue:'outline-ocr-disjoint'}),layoutStatus:'needs-geometry-review',
      wrappedLines:expect.any(Array),textBounds:expect.objectContaining({x:expect.any(Number)})}),
  ]);
  expect(diagnostic.schemaVersion).toBe(2);
  expect(diagnostic.pages[0].regions.every(r=>!('ocrText' in r))).toBe(true);
  await page.evaluate(() => {
    __mts.currentPage().regions[0].original = 'OCR secret-test-value-for-export data:image/png;base64,AAAA';
  });
  await page.click('#downloadPageBtn');
  await page.locator('#diagnosticIncludeText').check();
  const [withText] = await Promise.all([page.waitForEvent('download'), page.click('#exportDiagnosticsBtn')]);
  const optedIn = fs.readFileSync(await withText.path(), 'utf8');
  expect(optedIn).not.toMatch(/secret-test-value-for-export|data:image/i);
  expect(JSON.parse(optedIn).pages[0].regions[0]).toMatchObject({ocrText:'OCR [REDACTED] [REDACTED]',translation:'สองใหม่'});
  await page.locator('.geometry-place').click();
  const surface=await page.locator('.page-sheet.active .overlay').boundingBox();
  await page.mouse.move(surface.x+surface.width*.25,surface.y+surface.height*.25);
  await page.mouse.down();
  await page.mouse.move(surface.x+surface.width*.55,surface.y+surface.height*.45,{steps:5});
  await page.mouse.up();
  await expect(page.locator(overlay)).toHaveText(['สองใหม่','หนึ่งใหม่']);
  expect(await idByX()).toEqual(ids);
  expect(errors).toEqual([]);
});

test('P25 retries a previously blocked white bubble only after OCR supplies a verified outline', async ({page}) => {
  const {api,errors}=await setup(page);
  const run=async()=>{
    await page.click('#retranslateBtn');
    await page.waitForFunction(()=>__mts.currentPage().status === 'done');
  };
  api.regions=[{...sample,shape:null}];
  await run();
  expect(await info(page)).toMatchObject({status:'blocked',reasons:['no-bubble-boundary']});
  equalPixels(await png(page),PNG.sync.read(fs.readFileSync(FIXTURES.page)));
  const typography=()=>page.evaluate(()=>{
    const p=__mts.currentPage(), r=p.regions[0];
    return {id:r.id,box:r.box,font:r.fontSize};
  });
  const before=await typography();
  api.regions=[sample];
  await run();
  expect(await info(page)).toMatchObject({status:'applied',approval:null});
  expect(await typography()).toEqual(before);
  equalPixels(await png(page),cleanFixture());
  expect(errors).toEqual([]);
});

function annotation(name, file = manual) {
  const {region:r} = read(file).find(t=>t.name===name);
  const {x,y,w,h}=r.box;
  const norm=([a,b])=>[a*1000/970,b*1000/1724];
  return {...sample, box:[...norm([x,y]),...norm([x+w,y+h])],shape:r.shape.map(norm),glow:r.glow,color:r.color};
}
function fileFor(id) {
  const item=read(registry).cases.find(r=>r.id===id);
  const f=path.join(dataset,item.path);
  expect(sha(fs.readFileSync(f))).toBe(item.sha256);
  return f;
}

test.describe('Local dataset only',()=>{
  test.skip(!fs.existsSync(registry)||!fs.existsSync(manual),'Local annotations and user images required');

  test('R-07 original chroma pixel stays unchanged in downloaded PNG',async({page})=>{
    const {api,errors}=await setup(page,[fileFor('R-07')]);
    const annotated=JSON.parse(fs.readFileSync(path.join(root,'diag-5223','annotations.json'),'utf8'))
      .find(row=>row.name==='R-07').region;
    const {x,y,w,h}=annotated.box;
    const norm=([u,v])=>[1000*u/640,1000*v/500];
    api.regions=[{...sample,box:[...norm([x,y]),...norm([x+w,y+h])],shape:annotated.shape.map(norm)}];
    const before=PNG.sync.read(await download(page,'#originalExport'));
    await translate(page);
    await clean(page);
    expect((await info(page)).status).toBe('applied');
    const result=await png(page);
    const target=(291*640+576)*4;
    expect([...before.data.subarray(target,target+4)]).toEqual([252,255,105,255]);
    expect(result.data.readUInt32LE(target)).toBe(before.data.readUInt32LE(target));
    expect(comparePixels(before,result).changedPixels).toBeGreaterThan(3000);
    for(let i=0;i<640*500;i++){
      const u=i%640,v=Math.floor(i/640);
      if(u>=247&&u<480&&v>=171&&v<373)continue;
      if(before.data.readUInt32LE(4*i)!==result.data.readUInt32LE(4*i))
        throw Error('changed a pixel outside the original R-07 annotation at '+u+','+v);
    }
    expect(errors).toEqual([]);
  });

  test('BP local R-12 offset preserves tail and watch area',async({page})=>{
    const {api,errors}=await setup(page,[fileFor('R-12')]);
    api.regions=[annotation('offset')];
    const original=PNG.sync.read(await download(page,'#originalExport'));
    await translate(page);
    await clean(page);
    expect((await info(page)).status).toBe('applied');
    const out=await png(page);
    let changed=0;
    for(let i=0;i<970*1724;i++){
      const x=i%970,y=Math.floor(i/970);
      if(original.data.readUInt32LE(4*i)===out.data.readUInt32LE(4*i))continue;
      if(!((x>=111&&x<409&&y>=278&&y<334)||(x>=110&&x<430&&y>=345&&y<402)))
        throw Error('outside manual text bounds '+x+','+y);
      changed++;
    }
    expect(changed).toBeGreaterThan(7000);
    expect(errors).toEqual([]);
  });

  test('MVP R-22 brush repairs a gold stroke without changing surrounding book artwork',async({page})=>{
    const {api,errors}=await setup(page,[fileFor('R-22')]);
    api.regions=[annotation('book')];
    const original=PNG.sync.read(await download(page,'#originalExport'));
    await translate(page);
    await clean(page);
    expect((await info(page)).status).toBe('blocked');
    await expect(page.locator('#cleanBoxInfo')).toContainText('ตรวจจับตัวอักษรไม่ครบ');
    await page.click('#editCleanMaskBtn');
    await expect(page.locator('#maskInfo')).toContainText('เลี่ยงเส้นขอบและลายภาพ');
    await page.locator('#maskSize').fill('8');
    const view=await page.locator('#maskCanvas').boundingBox();
    const px=x=>view.x+x*view.width/original.width;
    const py=y=>view.y+y*view.height/original.height;
    // The upper stem of the gold plus, marked on the original book image.
    await page.mouse.move(px(660),py(687));
    await page.mouse.down();
    await page.mouse.move(px(660),py(693),{steps:5});
    await page.mouse.up();
    await page.click('#maskApplyBtn');
    await page.waitForFunction(()=>__mts.currentPage().cleaningBoxes[0].result?.kind==='mask');
    await page.click('#maskCloseBtn');
    expect((await info(page)).quality).toBe('needs-review');
    const composite=await png(page,'book-manual-mvp',false);
    equalPixels(await png(page),composite);
    expect([composite.width,composite.height]).toEqual([original.width,original.height]);
    let changed=0, brightBefore=0, brightAfter=0;
    for(let i=0;i<original.width*original.height;i++){
      const x=i%original.width,y=Math.floor(i/original.width);
      const inBrush=x>=654&&x<667&&y>=680&&y<700;
      if(inBrush&&original.data[i*4+1]>228)brightBefore++;
      if(inBrush&&composite.data[i*4+1]>228)brightAfter++;
      if(original.data.readUInt32LE(i*4)===composite.data.readUInt32LE(i*4))continue;
      if(!inBrush)throw Error('outside the marked book stroke '+x+','+y);
      changed++;
    }
    expect(changed).toBeGreaterThan(15);
    expect(brightAfter).toBeLessThan(brightBefore);
    await page.click('#cleanUndoBtn');
    equalPixels(await png(page),original);
    await page.click('#cleanRedoBtn');
    equalPixels(await png(page),composite);
    equalPixels(PNG.sync.read(await download(page,'#originalExport')),original);
    await page.click('#modeTextBtn');
    await expect(page.locator(overlay)).toHaveText('ทดสอบ');
    await expect(page.locator(draft)).toHaveValue('ทดสอบ');
    expect(errors).toEqual([]);
  });

  for (const [id,name] of [['R-22','book'],['R-22','glow'],['R-12','fill']]) {
    test('WF-REAL-'+name+' mock translation and review',async({page})=>{
      const f=fileFor(id);
      const {api,errors}=await setup(page,[f]);
      api.regions=[annotation(name)];
      const original=PNG.sync.read(await download(page,'#originalExport'));
      expect([original.width,original.height]).toEqual([970,1724]);
      await translate(page);
      expect((await info(page)).status).toBe(name === 'book' ? 'blocked' : 'applied');
      const start=Date.now();
      await clean(page);
      const b=await info(page);
      console.log('WF',id,name,Date.now()-start,b.status,b.quality,b.reasons);
      const composite=await png(page,name,false);
      equalPixels(await png(page),composite);
      if(name==='book'){
        expect(b.status).toBe('blocked');
        expect(b.reasons).toContain('mask-too-small');
        await expect(page.locator('#cleanBoxInfo')).toContainText('mask-too-small');
        await expect(page.locator('#approveClean')).toBeDisabled();
        equalPixels(composite,original);
      } else {
        expect(b).toMatchObject({status:'applied',quality:'needs-review'});
        expect(comparePixels(composite,original).changedPixels).toBeGreaterThan(0);
        if(name==='glow'){
          await page.click('#rejectClean');
          expect((await info(page)).quality).toBe('rejected');
          await expect(page.locator('#approveClean')).toBeDisabled();
          await expect(page.locator('#applySelectedCleanBtn')).toBeEnabled();
        } else {
          // The manually inspected white fill must preserve the boundary and erase dark ink.
          for(let i=0;i<970*1724;i++){
            const x=i%970,y=Math.floor(i/970);
            if(x>=113&&x<427&&y>=279&&y<400&&composite.data[i*4]<100)throw Error('residual ink');
            if(((x-263)/200)**2+((y-342)/143)**2>1 && original.data.readUInt32LE(4*i)!==composite.data.readUInt32LE(4*i))throw Error('border changed');
          }
          await page.click('#approveClean');
          await page.click('#modeTextBtn');
          await expect(page.locator(overlay)).toHaveText('ทดสอบ');
          expect(comparePixels(await png(page,'fill-typeset',true),composite).changedPixels).toBeGreaterThan(0);
          await page.click('.review-link');
          await page.click('#revertSelectedCleanBtn');
          equalPixels(await png(page),original);
          await page.click('#cleanUndoBtn');
          expect((await info(page)).quality).toBe('manual-approved');
          await page.click('#cleanRedoBtn');
          equalPixels(await png(page),original);
        }
      }
      await page.click('#modeTextBtn');
      await expect(page.locator(overlay)).toHaveText('ทดสอบ');
      await expect(page.locator(draft)).toHaveValue('ทดสอบ');
      equalPixels(PNG.sync.read(await download(page,'#originalExport')),original);
      expect(fileFor(id)).toBe(f);
      expect(errors).toEqual([]);
    });
  }

  test('R-32 to R-35 keep the source pixels when automatic cleaning is blocked', async ({page}) => {
    const ids = ['R-32','R-33','R-34','R-35'];
    const {api,errors} = await setup(page, ids.map(fileFor));
    for (const [i,id] of ids.entries()) {
      await page.locator('.page-sheet').nth(i).locator('canvas').click({position:{x:10,y:10},force:true});
      await page.waitForFunction(n => __mts.currentPage() === __mts.state.pages[n],i);
      api.regions = [annotation(id, path.join(root,'diag-5224','annotations.json'))];
      await translate(page);
      expect(await info(page)).toMatchObject({status:'blocked', approval:null});
      const original = PNG.sync.read(await download(page,'#originalExport'));
      equalPixels(await png(page),original);
      expect(comparePixels(await png(page,id === 'R-35' ? 'p24-burst-after' : null,true),original).changedPixels).toBeGreaterThan(0);
    }
    expect(errors).toEqual([]);
  });

  test('WF-SMOKE-01 coloured, irregular, small and outside text render after safe processing',async({page})=>{
    const ids=['R-07','R-19','R-20','R-29','R-30'];
    const {errors}=await setup(page,ids.map(id=>({name:path.basename(fileFor(id)),mimeType:'image/jpeg',buffer:fs.readFileSync(fileFor(id))})));
    for(let i=0;i<ids.length;i++){
      await page.locator('.page-sheet').nth(i).locator('canvas').click({position:{x:10,y:10},force:true});
      await page.waitForFunction(i=>window.__mts.currentPage()===window.__mts.state.pages[i],i);
      await translate(page);
      const before = PNG.sync.read(await download(page,'#originalExport'));
      const after = await png(page);
      const state = await info(page);
      expect(state.approval).toBeNull();
      if (state.status !== 'applied') {
        equalPixels(after,before);
      } else {
        const [x0,y0,x1,y1] = sample.box.map((v,j) => v * (j % 2 ? before.height : before.width) / 1000);
        for (let y=0;y<before.height;y++) for (let x=0;x<before.width;x++) {
          if (x >= Math.floor(x0) && x < Math.ceil(x1) && y >= Math.floor(y0) && y < Math.ceil(y1)) continue;
          const offset=(y*before.width+x)*4;
          if (before.data.readUInt32LE(offset)!==after.data.readUInt32LE(offset)) throw Error('outside mock OCR polygon');
        }
      }
    }
    ids.forEach(fileFor);
    expect(errors).toEqual([]);
  });
});
