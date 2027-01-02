import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {loadApp,makeAppCanvas} from './helpers/load-app.mjs';
import {fixture} from './helpers/boundary-fixture.mjs';
import {analyzeBoundary,boundaryIndex} from '../public/clean-engine.js';

const app=await loadApp(), results=[];
for(let k=1;k<=22;k++) test('BP-'+k+' independent contour and write bounds',()=>{
  const f=fixture(k),{width:w,height:h,data,r}=f;
  const source=makeAppCanvas(w,h), dest=makeAppCanvas(w,h);
  for(const c of [source,dest]) c.getContext('2d').putImageData({width:w,height:h,data},0,0);
  const safety=app.evaluateCleanSafety(r,w,h);
  const g=analyzeBoundary(data,w,h,safety.safePoly);
  assert.equal(boundaryIndex(g,-1,1),-1);
  app.cleanRegion(dest.getContext('2d'),r,source);
  const read=c=>Buffer.from(c.getContext('2d').getImageData(0,0,w,h).data);
  assert.ok(data.equals(read(source)));
  const out=read(dest);
  let changed=0,edge=0,tail=0,art=0,outside=0,remaining=0,covered=0,total=0;
  for(let i=0;i<w*h;i++){
    total+=f.interior[i];
    covered+=f.interior[i]&&g.safe?.[i]?1:0;
    if(out.readUInt32LE(i*4)===data.readUInt32LE(i*4)){remaining+=f.text[i];continue;}
    changed++;edge+=f.boundary[i];tail+=f.tail[i];art+=f.art[i];outside+=1-f.allowed[i];
    assert.deepEqual(Array.from(out.subarray(i*4,i*4+3)),f.field);
    assert.equal(g.safe?.[i],1);
  }
  assert.deepEqual([edge,tail,art,outside],[0,0,0,0]);
  if([14,19,20,21,22].includes(k)){
    assert.equal(changed,0);
    assert.equal(g.status,'uncertain');
    assert.equal(r._cleanSafety.status,'uncertain');
  }else{
    assert.equal(g.status,'verified');
    assert.ok(changed>0);
    if(k<=9)assert.equal(remaining,0);
  }
  results.push({k,changed,edge,tail,art,outside,remaining,precision:changed?1:null,
    recall:changed/(changed+remaining),coverage:covered/total,reason:r._cleanSafety.reasons,radius:g.radius});
});
test('BP adaptive margin and integrity summary',()=>{
  assert.equal(results.length,22);
  assert.ok(new Set(results.map(row=>row.radius).filter(Boolean)).size>1);
  if(process.env.MTS_EVIDENCE_ROOT)fs.writeFileSync(process.env.MTS_EVIDENCE_ROOT+'/diag-5223/synthetic.json',JSON.stringify(results,null,2));
});
