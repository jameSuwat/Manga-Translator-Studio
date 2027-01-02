import test from 'node:test';
import assert from 'node:assert/strict';
import { glyphFixture } from './helpers/glyph-fixture.mjs';
import { loadApp, makeAppCanvas } from './helpers/load-app.mjs';

test('Adaptive mask uses measured warm ink when a verified flat region has the wrong color hint',async()=>{
  const app=await loadApp();
  const f=glyphFixture({pattern:'latin'});
  const warm=[224,151,43,255];
  for(let i=0;i<f.glyph.length;i++) if(f.glyph[i]) f.original.set(warm,i*4);
  f.region.artBg=true;
  f.region.color='#141414';
  const original=makeAppCanvas(f.width,f.height);
  const cleaned=makeAppCanvas(f.width,f.height);
  for(const c of [original,cleaned])
    c.getContext('2d').putImageData({width:f.width,height:f.height,data:f.original},0,0);
  app.inpaintRegion(cleaned.getContext('2d'),f.region,original);
  assert.equal(f.region._cleanSafety.status,'verified');
  assert.equal(f.region._glyphReview?.adaptiveMask,true);
  assert.ok(Buffer.from(cleaned.getContext('2d').getImageData(0,0,f.width,f.height).data).equals(f.reference));
  assert.ok(Buffer.from(original.getContext('2d').getImageData(0,0,f.width,f.height).data).equals(f.original));
});

test('Verified flat bubble can clean warm ink and its mild glow',async()=>{
  const app=await loadApp();
  const f=glyphFixture({pattern:'latin',ghost:true});
  for(let i=0;i<f.glyph.length;i++) if(f.glyph[i])f.original.set([224,151,43,255],i*4);
  f.region.glow=true;
  f.region.artBg=false;
  const source=makeAppCanvas(f.width,f.height),target=makeAppCanvas(f.width,f.height);
  for(const c of [source,target])c.getContext('2d').putImageData({width:f.width,height:f.height,data:f.original},0,0);
  app.cleanRegion(target.getContext('2d'),f.region,source);
  assert.equal(f.region._cleanSafety.status,'verified');
  assert.equal(f.region._glyphReview?.passes,1);
  assert.ok(Buffer.from(target.getContext('2d').getImageData(0,0,f.width,f.height).data).equals(f.reference));
});
