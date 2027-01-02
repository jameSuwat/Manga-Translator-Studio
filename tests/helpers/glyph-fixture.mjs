// Independent bitmap strokes, drawn over a separate reference image.
const patterns = {
  dense: ['0111110','0101010','1111111','0101010','1111111','0101010','0111110'],
  thin: ['0001000','0111110','0101010','0101010','0111110','0001000','0001000'],
  kana: ['0010000','1111110','0010100','0010010','0010001','0010101','0001110'],
  hangul: ['0111000','0101001','0111001','0000111','1111001','0000001','0011101'],
  latin: ['01110','10001','10001','11111','10001','10001','10001'],
  number: ['01110','10001','00001','00110','01000','10000','11111'],
  question: ['01110','10001','00001','00110','00100','00000','00100'],
  ellipsis: ['1001001'],
};

export function glyphFixture(options = {}) {
  const {pattern='dense', scale=3, color=[255,255,255], fringe=false,
    ghost=false, noise=false, noText=false, narrow=false, near=false,
    chroma=false, tail=false, artwork=false, boxShift=0} = options;
  const width=250,height=178,n=width*height;
  const reference=Buffer.alloc(n*4), glyph=new Uint8Array(n), aa=new Uint8Array(n);
  const edge=new Uint8Array(n), tailMask=new Uint8Array(n), artworkMask=new Uint8Array(n);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const d=Math.hypot((x+.5-120)/94,(y+.5-86)/61);
    const td=tail&&y>123&&y<161?Math.abs(x-155-(y-123)*.8)-(161-y)*.35:Infinity;
    const i=y*width+x;
    const inside=d<.965||td<-1.7;
    const stroke=!inside&&(d<=1||td<1.7);
    edge[i]=+stroke;
    tailMask[i]=+(td<3&&d>.94);
    artworkMask[i]=+(artwork&&!inside&&x>206&&x<238&&y>107&&y<154);
    const rgb=inside?color:stroke?[52,44,68]:artworkMask[i]?[26,24,29]:[150,105,140];
    reference.set([...rgb,255],4*i);
  }
  if(noise)for(let x=36;x<194;x+=17){
    const i=(86+(x%3))*width+x;
    reference.set([...color.map(value=>value-5),255],4*i);
  }
  if(chroma){
    for(const x of [203,204]) reference.set([252,255,105,255],4*(86*width+x));
  }
  const original=Buffer.from(reference);
  const bits=patterns[pattern];
  if(!noText)for(const offset of (pattern==='ellipsis'?[58,76,94,113,132]:[58,93,128,163])){
    const origin=near?39:offset;
    for(let row=0;row<bits.length;row++)for(let col=0;col<bits[row].length;col++){
      if(bits[row][col]!=='1')continue;
      for(let j=0;j<scale;j++)for(let k=0;k<scale;k++){
        const i=(76+row*scale+j)*width+origin+col*scale+k;
        glyph[i]=1;
        original.set([24,20,29,255],4*i);
      }
    }
  }
  if(fringe||ghost)for(let i=0;i<n;i++){
    if(glyph[i])continue;
    const x=i%width;
    if(x<2||x>=width-2||i<width*2||i>=n-width*2)continue;
    const near=Math.min(...[-2,-1,0,1,2].flatMap(dy=>[-2,-1,0,1,2]
      .filter(dx=>glyph[i+dy*width+dx]).map(dx=>Math.max(Math.abs(dx),Math.abs(dy)))));
    if(near===1 || (ghost&&near===2)){
      aa[i]=1;
      original.set([...color.map(c=>c-(near===1?17:11)),255],4*i);
    }
  }
  const right = narrow==='truncated' ? 140 : narrow==='ui' ? 162 : 151;
  const shape=narrow?[[44,44],[right,44],[right,124],[44,124]]:
    [[31+boxShift,30],[211+boxShift,30],[211+boxShift,141],[31+boxShift,141]];
  const region={shape,box:{x:33,y:67,w:170,h:42},kind:'speech',place:'auto',fill:'#ffffff',
    color:'#141414',translation:'ทดสอบ',visible:true};
  return {width,height,original,reference,glyph,aa,edge,tailMask,artworkMask,region};
}
