// Reference geometry is analytic, independent of production contours.
export function fixture(k) {
  const width=320,height=240, n=width*height, data=Buffer.alloc(n*4);
  const [text,interior,boundary,tail,art,allowed]=Array.from({length:6},()=>new Uint8Array(n));
  const field=k===9?[105,208,241]:[255,255,255];
  const dx=k===15?-25:k===16?25:0, dy=k===17?-19:k===18?19:0;
  const a=k===13?42:[14,19,21].includes(k)?112:85, b=k===13?32:a>90?86:65;
  const x0=135+dx-a,y0=105+dy-b;
  const box={x:x0,y:y0,w:a*2,h:b*2};
  const shape=[[x0,y0],[x0+2*a,y0],[x0+2*a,y0+2*b],[x0,y0+2*b]];
  for(let i=0;i<n;i++){
    const x=i%width,y=Math.floor(i/width),u=x-135,v=y-105;
    const t=(y-142)/56;
    const dist=k===2?Math.hypot(Math.max(0,Math.abs(u)-58),Math.max(0,Math.abs(v)-38))-20:
      (Math.hypot(u/80,v/60)-1)*60-(k===3?6*Math.cos(7*Math.atan2(v,u)):0);
    const td=[4,5,11,19].includes(k)&&t>=0&&t<=1?
      Math.abs(x-168-45*t-(k===5?15*Math.sin(t*3.14):0))-19*(1-t):100;
    const d=Math.min(dist,td), thick=k===6?.65:k===7?6:2;
    let rgb=[180,128,92];
    if(d< -thick || k===22 || (k===20&&Math.abs(v)<7&&u>0)) {
      rgb=field; interior[i]=1;
    } else if(d<=thick+1) {
      boundary[i]=1;
      rgb=k===8&&d>thick?[185,185,185]:k===9?[85,20,155]:[18,18,18];
    }
    if(td<4&&dist>=-4)tail[i]=1;
    if((k===12&&u>79&&Math.abs(v)<36)||(k===21&&Math.hypot(x-263,v)<43)){
      rgb=[40,35,37]; art[i]=1;
    }
    if(interior[i]&&!tail[i]&&!art[i]&&((Math.abs(v)<=14&&Math.abs(u)<46&&x%14<7)
      ||(k===10&&u>65&&u<77&&Math.abs(v)<5)||(k===11&&u>30&&u<39&&v>40&&v<50))){
      rgb=[15,15,15]; text[i]=allowed[i]=1;
    }
    data.set([...rgb,255],4*i);
  }
  return {width,height,data,text,interior,boundary,tail,art,allowed,field,
    r:{shape,box,place:'auto',fill:'#ffffff',color:'#141414',kind:'speech',visible:true,translation:'test'}};
}
