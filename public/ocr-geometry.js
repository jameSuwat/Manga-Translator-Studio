// Provider coordinates are normalized to the submitted image (0–1000).
// Only this adapter interprets field order. Page mapping uses slice pixels.
const GRID = 1000;
const validCoordinate = n => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= GRID;
const numericArray = (v, length) => Array.isArray(v) && v.length === length &&
  v.every(n => typeof n === 'number' && Number.isFinite(n));

export function readProviderGeometry(region) {
  const named = region.bounds;
  const order = Object.hasOwn(region,'bounds') ? 'named-xyxy' : region.box_2d != null ? 'yxyx' : 'legacy-xyxy';
  const input = order === 'named-xyxy' ? named && [named.xMin,named.yMin,named.xMax,named.yMax] :
    order === 'yxyx' ? region.box_2d : region.box;
  const rawBox = numericArray(input,4) ? [...input] : null;
  const rawPolygon = Array.isArray(region.shape) && region.shape.length <= 64 &&
    region.shape.every(p => numericArray(p,2)) ? region.shape.map(p => [...p]) : null;
  return { order, units:'normalized-1000', rawBox, rawPolygon };
}

function pixelBox(input, order, slice) {
  if (!numericArray(input,4) || !input.every(validCoordinate)) return null;
  const [a,b,c,d] = input;
  const [x0,y0,x1,y1] = order === 'yxyx' ? [b,a,d,c] : input;
  if (x1 <= x0 || y1 <= y0) return null;
  return {x:slice.x+x0*slice.w/GRID,y:slice.y+y0*slice.h/GRID,
    w:(x1-x0)*slice.w/GRID,h:(y1-y0)*slice.h/GRID};
}

function boundsFor(polygon) {
  const xs=polygon.map(p=>p[0]), ys=polygon.map(p=>p[1]);
  const x=Math.min(...xs), y=Math.min(...ys);
  return {x,y,w:Math.max(...xs)-x,h:Math.max(...ys)-y};
}

function overlap(a,b) {
  if (!a || !b) return null;
  const w=Math.max(0,Math.min(a.x+a.w,b.x+b.w)-Math.max(a.x,b.x));
  const h=Math.max(0,Math.min(a.y+a.h,b.y+b.h)-Math.max(a.y,b.y));
  const intersection=w*h, area=a.w*a.h, outline=b.w*b.h;
  return {iou:intersection/(area+outline-intersection),
    ocrContainment:intersection/area, outlineContainment:intersection/outline};
}

export function mapOcrGeometry(input, slice, page, { isPolygonValid, verifyAlternative } = {}) {
  const declared=pixelBox(input.rawBox,input.order,slice);
  const alternateOrder=input.order==='legacy-xyxy'?'yxyx':null;
  const alternative=alternateOrder ? pixelBox(input.rawBox,alternateOrder,slice) : null;
  const polygon=input.rawPolygon?.length>=3 && input.rawPolygon.every(p=>p.every(validCoordinate))
    ? input.rawPolygon.map(([x,y])=>[slice.x+x*slice.w/GRID,slice.y+y*slice.h/GRID]) : null;
  const validPolygon=polygon && (!isPolygonValid || isPolygonValid(polygon));
  const outline=validPolygon ? boundsFor(polygon) : null;
  const declaredOverlap=overlap(declared,outline);
  const alternativeOverlap=overlap(alternative,outline);
  const candidates={declared:{order:input.order,box:declared,overlap:declaredOverlap},
    alternative:alternateOrder?{order:alternateOrder,box:alternative,overlap:alternativeOverlap}:null};
  const decision=(status,reason,selected=null)=>({status,reasons:reason?[reason]:[],selected,candidates,
    box:selected==='alternative'?alternative:declared,polygon});
  if (!declared) return decision('invalid','invalid-bounding-box');
  const extreme=declared.h/page.height>=0.65 && declared.w/page.width<=0.18;
  if (extreme && (!outline || declaredOverlap.iou<0.35)) return decision('uncertain','extreme-page-height');
  if (input.rawPolygon && !validPolygon) return decision('uncertain','invalid-outline');
  if (alternativeOverlap?.iou>=0.72 && alternativeOverlap.iou-(declaredOverlap?.iou||0)>=0.45) {
    if (verifyAlternative?.(alternative,polygon)) return decision('corrected','outline-and-pixels-confirm-alternative','alternative');
    return decision('uncertain','coordinate-order-unconfirmed');
  }
  if (declaredOverlap && !declaredOverlap.iou) return decision('uncertain','outline-ocr-disjoint');
  if (outline && declaredOverlap.iou<0.14 && declaredOverlap.ocrContainment<0.7 &&
      (Math.max(declared.h/outline.h,outline.h/declared.h)>2.5 ||
       Math.max(declared.w/outline.w,outline.w/declared.w)>2.5)) {
    return decision('uncertain','outline-scale-conflict');
  }
  return decision('verified',null,'declared');
}
