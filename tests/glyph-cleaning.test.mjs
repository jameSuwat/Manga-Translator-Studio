import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildGlyphMask, inspectGlyphResidual, validateGlyphReclean, analyzeBoundary } from '../public/clean-engine.js';
import { glyphFixture } from './helpers/glyph-fixture.mjs';
import { loadApp, makeAppCanvas } from './helpers/load-app.mjs';

const app=await loadApp();
const cases=[
  ['dense Chinese bitmap',{pattern:'dense'}],['thin fragmented strokes',{pattern:'thin',scale:2}],
  ['kana-shaped strokes',{pattern:'kana'}],['Hangul-shaped strokes',{pattern:'hangul'}],
  ['latin',{pattern:'latin'}],['digits',{pattern:'number'}],['question mark and dot',{pattern:'question'}],
  ['separate ellipsis points',{pattern:'ellipsis',scale:4}],['large strokes',{scale:5}],
  ['one-pixel antialias',{fringe:true}],['two-pixel ghost',{ghost:true}],
  ['colored background with noise',{color:[145,209,238],noise:true,fringe:true}],
  ['protected narrow geometry',{narrow:true,fringe:true}],['truncated enclosure',{narrow:'truncated'}],
  ['artwork next to tail',{tail:true,artwork:true,pattern:'number'}],
  ['chroma excursion near contour',{color:[253,255,128],chroma:true,pattern:'latin'}],
  ['empty verified field',{noText:true}],['compression-like weak specks',{noText:true,noise:true}],
];
const results=[];
for(const [name, options] of cases)test('Glyph '+name,()=>{
  const f=glyphFixture(options), {width:w,height:h,original,reference,region:r}=f;
  const src=makeAppCanvas(w,h), dst=makeAppCanvas(w,h);
  for(const c of [src,dst])c.getContext('2d').putImageData({width:w,height:h,data:original},0,0);
  const read = c=>Buffer.from(c.getContext('2d').getImageData(0,0,w,h).data);
  app.cleanRegion(dst.getContext('2d'),r,src);
  assert.ok(read(src).equals(original));
  const out = read(dst);
  let tp=0,fp=0,fn=0,remaining=0,max=0,sum=0,edge=0,tail=0,art=0,outside=0;
  for(let i=0;i<w*h;i++){
    const j=i*4, changed=out.readUInt32LE(j)!==original.readUInt32LE(j);
    const truth=Boolean(f.glyph[i]||f.aa[i]);
    const diff=[0,1,2].map(c=>Math.abs(out[j+c]-reference[j+c]));
    sum+=diff.reduce((a,b)=>a+b,0);
    max=Math.max(max,...diff);
    if(truth&&diff.some(value=>value>2))remaining++;
    if(!changed){if(truth)fn++;continue;}
    if(truth)tp++;else fp++;
    edge+=f.edge[i];tail+=f.tailMask[i];art+=f.artworkMask[i];
    const x=i%w,y=Math.floor(i/w);
    if(options.narrow&&(x<44||x>=r.shape[1][0]||y<44||y>=124))outside++;
  }
  assert.deepEqual({fp,edge,tail,art,outside},{fp:0,edge:0,tail:0,art:0,outside:0});
  const recall=tp+fn?tp/(tp+fn):null, precision=tp+fp?tp/(tp+fp):null;
  if(options.narrow==='truncated'){
    assert.equal(tp,0);
    assert.deepEqual(r._cleanSafety.reasons,['boundary-uncertain']);
  } else if(options.noText){
    assert.equal(tp,0);
    assert.equal(r._glyphReview?.inside,0);
  }else{
    assert.ok(tp>0);
    assert.equal(r._cleanSafety.status,'verified');
    if(options.narrow)assert.ok(r._glyphReview.outsideGeometry>0);
    else {
      assert.ok(recall>=.95,name+' recall '+recall);
      assert.ok(precision>=.95,name+' precision '+precision);
      assert.ok(remaining/(tp+fn)<=.05);
    }
  }
  if(options.ghost){
    assert.equal(r._glyphReview.passes,1);
    assert.equal(r._glyphReview.accepted,true);
    assert.ok(r._glyphReview.initialResidual>0);
    assert.equal(r._glyphReview.inside,0);
  }
  results.push({name,tp,fp,fn,remaining,precision,recall,f1:precision&&recall?2*precision*recall/(precision+recall):null,
    edge,tail,art,outside,mae:sum/(w*h*3),max,review:r._glyphReview&&{...r._glyphReview,spans:undefined}});
});

test('Residual identifies original stroke and fringe without classifying protected pixels or empty result',()=>{
  const f=glyphFixture({ghost:true,tail:true,artwork:true});
  const g=analyzeBoundary(f.original,f.width,f.height,f.region.shape);
  const masks=buildGlyphMask(f.original,g,f.region.box);
  const dirty=inspectGlyphResidual(f.original,masks,g.color);
  const clean=inspectGlyphResidual(f.reference,masks,g.color);
  assert.ok(dirty.inside>0);
  assert.equal(clean.inside,0);
  for(let i=0;i<dirty.residual.length;i++){
    if(dirty.residual[i])assert.equal(Boolean(f.glyph[i]||f.aa[i]),true);
    if(f.edge[i]||f.tailMask[i]||f.artworkMask[i])assert.equal(dirty.residual[i],0);
  }
  const i=masks.target.findIndex(Boolean);
  const unsafe=Buffer.from(f.reference);
  unsafe[0]=0;
  assert.equal(validateGlyphReclean(f.original,unsafe,masks.target,g,dirty,clean),false);
  assert.equal(validateGlyphReclean(f.original,f.original,masks.target,g,dirty,dirty),false);
  const allowed=new Uint8Array(masks.target.length);
  allowed[i]=1;
  const repaired=Buffer.from(f.original);
  repaired.set(f.reference.subarray(4*i,4*i+4),4*i);
  assert.equal(validateGlyphReclean(f.original,repaired,allowed,g,dirty,inspectGlyphResidual(repaired,masks,g.color)),true);
});

test('Glyph safety threshold still refuses a tiny mark',()=>{
  const f=glyphFixture({noText:true});
  for(let y=80;y<84;y++)for(let x=112;x<116;x++)f.original.set([15,15,15,255],4*(y*f.width+x));
  const src=makeAppCanvas(f.width,f.height),dst=makeAppCanvas(f.width,f.height);
  for(const c of [src,dst])c.getContext('2d').putImageData({width:f.width,height:f.height,data:f.original},0,0);
  app.cleanRegion(dst.getContext('2d'),f.region,src);
  assert.deepEqual(f.region._cleanSafety.reasons,['mask-too-small']);
  assert.ok(Buffer.from(dst.getContext('2d').getImageData(0,0,f.width,f.height).data).equals(f.original));
});
test('ROI transaction restores pixels after a partially painted initial pass',()=>{
  const f=glyphFixture({ghost:true});
  const src=makeAppCanvas(f.width,f.height),dst=makeAppCanvas(f.width,f.height);
  for(const c of [src,dst]) c.getContext('2d').putImageData({width:f.width,height:f.height,data:f.original},0,0);
  const ctx=dst.getContext('2d');
  const fill=ctx.fill.bind(ctx);
  let calls=0;
  ctx.fill=(...args)=>{
    fill(...args);
    if(++calls===3) throw Error('injected partial initial write');
  };
  assert.throws(()=>app.cleanRegion(ctx,f.region,src),/injected partial initial write/);
  assert.equal(calls,3);
  assert.ok(Buffer.from(ctx.getImageData(0,0,f.width,f.height).data).equals(f.original));
  assert.equal(f.region._glyphReview,null);
});

test('Glyph diagnostics ledger',()=>{
  assert.equal(results.length,cases.length);
  if(process.env.MTS_EVIDENCE_ROOT){
    const dir=process.env.MTS_EVIDENCE_ROOT+'/diag-5224';
    fs.mkdirSync(dir,{recursive:true});
    fs.writeFileSync(dir+'/synthetic.json',JSON.stringify(results,null,2));
  }
});
