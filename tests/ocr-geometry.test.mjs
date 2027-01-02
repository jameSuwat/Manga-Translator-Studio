import assert from 'node:assert/strict';
import test from 'node:test';
import { mapOcrGeometry,readProviderGeometry } from '../public/ocr-geometry.js';

const page={width:970,height:1724};
const slice={x:0,y:0,w:970,h:1724};
const map = (region, part=slice, extra) => mapOcrGeometry(readProviderGeometry(region),part,page,extra);
const rectangle=(x,y,w,h)=>[[x,y],[x+w,y],[x+w,y+h],[x,y+h]];

test('G01 actual diagnostic right-edge strip is not eligible for layout', () => {
  const p=map({box:[915,81,1000,1000],shape:rectangle(938,938,54,62)});
  assert.equal(p.status,'uncertain');
  assert.deepEqual(p.reasons,['extreme-page-height']);
  assert.ok(p.candidates.declared.box.h>1584);
});

test('G02 alternative order needs independent confirmation, even with strong overlap', () => {
  const p={box:[232,230,327,760],shape:rectangle(232,230,528,97)};
  assert.equal(map(p).reasons[0],'coordinate-order-unconfirmed');
  const validated=map(p,slice,{verifyAlternative:()=>true});
  assert.equal(validated.selected,'alternative');
  assert.equal(validated.box.x,223.1);
});

test('G03–G06 disjoint, extreme, degenerate and ambiguous outlines cannot authorize placement', () => {
  assert.equal(map({box:[386,320,442,769],shape:rectangle(320,386,449,56)}).status,'uncertain');
  assert.equal(map({box:[468,355,513,545],shape:rectangle(355,468,190,45)}).status,'uncertain');
  assert.equal(map({box:[561,626,629,868],shape:rectangle(561,626,310,3)}).status,'uncertain');
  assert.equal(map({box:[908,372,984,604],shape:rectangle(600,372,308,616)}).status,'uncertain');
});

test('G07–G10 explicit contracts, one slice offset, and legitimate vertical source geometry', () => {
  const part={x:20,y:1000,w:1000,h:500};
  const expected={x:220,y:1050,w:400,h:100};
  assert.deepEqual(map({box:[200,100,600,300]},part).box,expected);
  assert.deepEqual(map({box_2d:[100,200,300,600]},part).box,expected);
  assert.deepEqual(map({bounds:{xMin:200,yMin:100,xMax:600,yMax:300}},part).box,expected);
  assert.equal(map({box:[100,200,160,460]}).status,'verified');
});

test('G11 invalid input is diagnosed without clamping or guessing units', () => {
  for(const box of [[0,0,0,100],[-1,0,200,300],[1,4,3,2],[0,null,100,200]]) {
    assert.equal(map({box}).status,'invalid');
  }
});
