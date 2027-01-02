import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { analyzeBoundary, boundaryIndex, pointInPolygon } from '../public/clean-engine.js';
import { loadApp, makeAppCanvas } from './helpers/load-app.mjs';
import { burstFixture } from './helpers/burst-fixture.mjs';

const app = await loadApp();
const results = [];
const variants = [
  ['radial', {}], ['asymmetric', {uneven:true}], ['tail', {tail:true}],
  ['thin', {thickness:1.25}], ['fragmented thin', {thickness:1}], ['thick', {thickness:4}], ['antialias', {antialias:true}],
  ['colour', {colored:true}], ['near contour', {near:true}],
  ['oversized', {oversize:24}], ['offset', {shift:18}], ['adjacent artwork', {artwork:true}],
  ['hairline gap', {gap:3}], ['open gap', {gap:12}], ['neighbour', {neighbor:true}],
  ['narrow', {narrow:true}], ['chroma outlier', {colored:true,speck:true}],
];
for (const [name, options] of variants) {
  test('Burst: '+name, () => {
    const f = burstFixture(options);
    if (name==='open gap') f.r.artBg = true;
    const source = makeAppCanvas(f.width,f.height), dest = makeAppCanvas(f.width,f.height);
    const pixels = {data:f.data,width:f.width,height:f.height};
    for (const c of [source,dest]) c.getContext('2d').putImageData(pixels,0,0);
    const read = c => Buffer.from(c.getContext('2d').getImageData(0,0,f.width,f.height).data);
    const saf = app.evaluateCleanSafety(f.r,f.width,f.height);
    const boundary = analyzeBoundary(f.data,f.width,f.height,saf.safePoly);
    app.cleanRegion(dest.getContext('2d'),f.r,source);
    const out = read(dest);
    assert.ok(read(source).equals(f.data));
    let changed = 0, remaining = 0, outside = 0, edge = 0, tail = 0, art = 0, covered = 0, inside = 0;
    for(let i=0; i<f.ink.length; i++) {
      inside += f.interior[i];
      if (boundary.safe?.[i] && f.interior[i]) covered++;
      if(out.readUInt32LE(4*i) === f.data.readUInt32LE(4*i)) { remaining += f.ink[i]; continue; }
      changed++;
      outside += 1 - f.ink[i];
      edge += f.edge[i];
      tail += f.tails[i];
      art += f.art[i];
      assert.equal(boundary.safe?.[i],1);
      assert.equal(boundary.protectedMask[i],0);
    }
    assert.deepEqual({outside,edge,tail,art},{outside:0,edge:0,tail:0,art:0});
    if(['open gap','narrow','fragmented thin'].includes(name)) {
      assert.equal(boundary.status,'uncertain');
      assert.equal(changed,0);
      if(name==='open gap') assert.equal(boundary.outlineEvidence,true);
    } else {
      assert.equal(boundary.status,'verified');
      if (name==='hairline gap') assert.equal(boundary.method,'bounded-gap');
      else if (name!=='thin') assert.equal(boundary.method,'enclosed-field');
      assert.ok(changed>400);
    }
    results.push({name,changed,remaining,outside,edge,tail,art,precision:changed?1:null,
      recall:changed/(changed+remaining),safeInteriorCoverage:covered/inside,
      method:boundary.method,status:changed?'applied':'blocked',reason:f.r._cleanSafety?.reasons});
  });
}
test('ROI indices reject non-pixels and nonzero offsets preserve half-open polygon centres',()=>{
  const x=121,y=17,w=13,h=8;
  const window={x,y,w,h};
  for(const [a,b] of [[120,18],[134,18],[121,25],[122.5,18],[123,NaN]])assert.equal(boundaryIndex(window,a,b),-1);
  assert.equal(boundaryIndex(window,133,24),103);
  const p=[[1.5,2.5],[10.5,1.5],[10.5,5.5],[1.5,6.5]];
  const data = new Uint8Array(w*h*4).fill(255);
  const {geometry}=analyzeBoundary(data,w,h,p);
  for(let j=0;j<h;j++)for(let i=0;i<w;i++)assert.equal(geometry[boundaryIndex(window,x+i,y+j)],+pointInPolygon(i+.5,j+.5,p));
});
test('Manual rectangle uses half-open pixel centres without feathering outside',()=>{
  const source=makeAppCanvas(70,50), target=makeAppCanvas(70,50);
  for(const c of [source,target]){
    const ctx=c.getContext('2d');
    ctx.fillStyle='#fff';ctx.fillRect(0,0,70,50);
    ctx.fillStyle='#000';ctx.fillRect(9,9,12,10);
  }
  app.inpaintRect(target.getContext('2d'),{x:9.75,y:9.75,w:10,h:8},source);
  const src=source.getContext('2d').getImageData(0,0,70,50).data;
  const dst=target.getContext('2d').getImageData(0,0,70,50).data;
  for(let y=0;y<50;y++)for(let x=0;x<70;x++){
    const j=(y*70+x)*4;
    if(x>=10&&x<20&&y>=10&&y<18)assert.equal(dst[j],255);
    else assert.deepEqual(dst.slice(j,j+4),src.slice(j,j+4));
  }
});
test('Burst diagnostics', () => {
  assert.equal(results.length, variants.length);
  if (process.env.MTS_EVIDENCE_ROOT) {
    const dir=process.env.MTS_EVIDENCE_ROOT+'/diag-5223-1';
    fs.mkdirSync(dir,{recursive:true});
    fs.writeFileSync(dir+'/synthetic-new.json',JSON.stringify(results,null,2));
  }
});
