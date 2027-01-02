// Reference in image coordinates with independent radial and tail equations.
// The background has the same RGB as the interior to exercise leakage.
export function burstFixture({
  gap = 0, uneven = false, tail = false, thickness = 2, antialias = false,
  colored = false, shift = 0, oversize = 0, artwork = false,
  neighbor = false, narrow = false, near = false, speck = false,
} = {}) {
  const width = 316, height = 238, cx = 133, cy = 106;
  const length = width * height;
  const data = Buffer.alloc(length * 4);
  const [interior, edge, tails, art, ink] = Array.from({length:5}, () => new Uint8Array(length));
  const field = colored ? [253,255,128] : [255,255,255];
  const outline = colored ? [87,52,147] : [27,25,42];
  for (let i=0; i<length; i++) {
    const x = i % width + .5, y = Math.floor(i / width) + .5;
    const u = x-cx, v = y-cy;
    const angle = Math.atan2(v / .76, u);
    const sector = Math.abs(((angle / (Math.PI/6) + 12.5) % 1) - .5);
    const radius = (narrow ? 42 : 67) + 34 * (1 - 2*sector) + (uneven ? 8*Math.cos(3*angle) : 0);
    const distance = Math.hypot(u,v/.76) - radius;
    const t = (v - 38) / 55;
    const td = tail && t >= 0 && t <= 1 ? Math.abs(u-18-35*t)-17*(1-t) : Infinity;
    const shape = Math.min(distance,td);
    let rgb = field;
    interior[i] = +(shape < -thickness);
    if (tail && td < 4 && distance >= -4) tails[i] = 1;
    if (Math.abs(shape) <= thickness && !(gap && u>0 && Math.abs(v)<gap/2)) {
      edge[i] = 1;
      rgb = antialias && Math.abs(shape) > thickness-.8
        ? field.map((c,j) => Math.round((c+outline[j])/2)) : outline;
    }
    if ((artwork && u < -65 && v > 20 && !interior[i]) ||
        (neighbor && Math.abs(Math.hypot(x-262,y-111)-23)<2)) {
      art[i] = 1;
      rgb = [91,52,34];
    }
    if (interior[i] && !tails[i] && ((Math.abs(v)<11 && Math.abs(u)<32 && Math.floor(x)%11<5)
        || (near && u>=50 && u<54 && v>=8 && v<15))) {
      ink[i] = 1;
      rgb = [18,15,27];
    }
    // A small chroma excursion at the edge of the geometry, away from text.
    if (speck && y===106.5 && (x===44.5 || x===45.5)) rgb=[252,255,105];
    data.set([...rgb,255],i*4);
  }
  const x = 43+shift-oversize/2, y = 35-oversize/2, w = 180+oversize, h = 142+oversize;
  const shape = [[x,y],[x+w,y],[x+w,y+h],[x,y+h]];
  const r = {shape,box:{x:96+shift,y:81,w:74,h:52},place:'auto',kind:'speech',visible:true,
    fill:'#ffffff',color:'#141414',translation:'test'};
  return {width,height,data,interior,edge,tails,art,ink,field,r};
}
