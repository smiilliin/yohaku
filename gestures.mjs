import {isDoubleTap} from './data.mjs';
export const clamp=(n,min,max)=>Math.max(min,Math.min(max,n));
export function constrainPan(frame, natural, view){
 const ratio=Math.min(frame.width/(natural.width||frame.width),frame.height/(natural.height||frame.height));
 const w=(natural.width||frame.width)*ratio*view.scale,h=(natural.height||frame.height)*ratio*view.scale;
 return {scale:clamp(view.scale,1,4),x:clamp(view.x,-Math.max(0,(w-frame.width)/2),Math.max(0,(w-frame.width)/2)),y:clamp(view.y,-Math.max(0,(h-frame.height)/2),Math.max(0,(h-frame.height)/2))};
}
export function zoomFrom(start,scale,center,nextCenter=center){const z=clamp(scale,1,4),factor=z/start.scale;return {scale:z,x:nextCenter.x-(center.x-start.x)*factor,y:nextCenter.y-(center.y-start.y)*factor};}
const pos=(t,time=performance.now())=>({x:t.clientX,y:t.clientY,t:time});
const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
const midpoint=(a,b)=>({x:(a.x+b.x)/2,y:(a.y+b.y)/2});
export function attachArtworkGestures(surface,img,resetButton,onLike){
 let view={scale:1,x:0,y:0},pinch=null,pan=null,tap=null,lastTap=null,multi=false,ignoreSyntheticClickUntil=0;
 function bounds(){const r=surface.getBoundingClientRect();return {width:r.width,height:r.height};}
 function center(p){const r=surface.getBoundingClientRect();return {x:p.x-r.left-r.width/2,y:p.y-r.top-r.height/2};}
 function render(next){view=constrainPan(bounds(),{width:img.naturalWidth,height:img.naturalHeight},next);if(view.scale<=1.001)view={scale:1,x:0,y:0};surface.classList.toggle('zoomed',view.scale>1);img.style.transform='translate('+view.x+'px,'+view.y+'px) scale('+view.scale+')';resetButton.hidden=view.scale===1;}
 const reset=()=>{render({scale:1,x:0,y:0});pinch=null;pan=null;lastTap=null;};
 function beginPinch(e){const a=pos(e.touches[0]),b=pos(e.touches[1]);pinch={distance:Math.max(1,dist(a,b)),center:center(midpoint(a,b)),view:{...view}};multi=true;tap=null;lastTap=null;pan=null;}
 surface.addEventListener('touchstart',e=>{ignoreSyntheticClickUntil=performance.now()+700;if(e.touches.length>=2){beginPinch(e);if(e.cancelable)e.preventDefault();e.stopPropagation();}else if(e.touches.length===1){const p=pos(e.touches[0]);tap=p;multi=false;pan=view.scale>1?{start:p,view:{...view}}:null;if(pan){if(e.cancelable)e.preventDefault();e.stopPropagation();}}},{passive:false});
 surface.addEventListener('touchmove',e=>{if(e.touches.length>=2){if(!pinch)beginPinch(e);const a=pos(e.touches[0]),b=pos(e.touches[1]);render(zoomFrom(pinch.view,pinch.view.scale*dist(a,b)/pinch.distance,pinch.center,center(midpoint(a,b))));if(e.cancelable)e.preventDefault();e.stopPropagation();return;}if(e.touches.length===1&&view.scale>1){const p=pos(e.touches[0]);if(!pan)pan={start:p,view:{...view}};render({...pan.view,x:pan.view.x+p.x-pan.start.x,y:pan.view.y+p.y-pan.start.y});if(e.cancelable)e.preventDefault();e.stopPropagation();}if(tap&&e.touches.length===1&&dist(tap,pos(e.touches[0]))>15)tap=null;},{passive:false});
 surface.addEventListener('touchend',e=>{ignoreSyntheticClickUntil=performance.now()+700;if(multi||pinch||pan){pinch=null;tap=null;lastTap=null;pan=e.touches.length===1&&view.scale>1?{start:pos(e.touches[0]),view:{...view}}:null;if(e.cancelable)e.preventDefault();e.stopPropagation();if(e.touches.length===0)multi=false;return;}if(e.touches.length===0&&tap&&e.changedTouches.length){const t=pos(e.changedTouches[0]);if(dist(tap,t)<15&&t.t-tap.t<320){if(lastTap&&isDoubleTap(lastTap,t)){onLike();lastTap=null;if(e.cancelable)e.preventDefault();}else lastTap=t;}}tap=null;},{passive:false});
 surface.addEventListener('touchcancel',()=>{tap=null;lastTap=null;pinch=null;pan=null;multi=false;},{passive:true});
 surface.addEventListener('dblclick',e=>{e.preventDefault();if(performance.now()>=ignoreSyntheticClickUntil)onLike();});
 surface.addEventListener('click',e=>{if(e.detail===0&&performance.now()>=ignoreSyntheticClickUntil)onLike();});
 surface.addEventListener('wheel',e=>{if(!e.ctrlKey&&!e.metaKey)return;e.preventDefault();const p=center({x:e.clientX,y:e.clientY});render(zoomFrom(view,view.scale*Math.exp(-e.deltaY*.008),p));},{passive:false});
 surface.addEventListener('keydown',e=>{if(['+','=','-','0','Escape'].includes(e.key)){e.preventDefault();e.stopPropagation();if(e.key==='0'||e.key==='Escape')reset();else render(zoomFrom(view,view.scale*(e.key==='-'?1/1.35:1.35),{x:0,y:0}));}});
 let drag=null;surface.addEventListener('pointerdown',e=>{if(e.pointerType==='mouse'&&view.scale>1&&e.button===0){drag={start:pos(e),view:{...view}};surface.setPointerCapture?.(e.pointerId);e.stopPropagation();}});
 surface.addEventListener('pointermove',e=>{if(drag&&e.pointerType==='mouse'){const p=pos(e);render({...drag.view,x:drag.view.x+p.x-drag.start.x,y:drag.view.y+p.y-drag.start.y});e.stopPropagation();}});
 surface.addEventListener('pointerup',e=>{if(drag){drag=null;e.stopPropagation();}});surface.addEventListener('pointercancel',()=>{drag=null;});
 resetButton.addEventListener('click',e=>{e.stopPropagation();reset();});
 img.addEventListener('load',()=>render(view),{once:true});
 return reset;
}