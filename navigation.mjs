// Preserve the originating view, its rendered nodes and scroll anchor across artist detail.
export function artistBackLabel(tab){return {'discover':'‹ 발견','collection':'‹ 좋아요','artists':'‹ 관심 작가'}[tab]||'‹ 뒤로';}
export function captureView({tab,main,feed,state,status,more}){
 const top=main.getBoundingClientRect().top;
 const cards=[...feed.querySelectorAll('.card[data-id]')];
 let anchor=null;
 for(const card of cards){const r=card.getBoundingClientRect();if(r.bottom<=top)continue;const offset=r.top-top;if(!anchor||Math.abs(offset)<Math.abs(anchor.offset))anchor={id:card.dataset.id,offset};}
 return {tab,state,nodes:[...feed.childNodes],scrollTop:main.scrollTop,anchor,status:status.textContent,moreHidden:more.hidden};
}
export function restoreTop(currentScroll,relativeTop,anchorOffset){return Math.max(0,currentScroll+relativeTop-anchorOffset);}
export function restoreScroll(main,feed,saved,onDone=()=>{}){
 const previousSnap=main.style.scrollSnapType;main.style.scrollSnapType='none';
 main.scrollTop=saved.scrollTop;
 const apply=()=>{
  const anchor=saved.anchor&&[...feed.querySelectorAll('.card[data-id]')].find(x=>x.dataset.id===saved.anchor.id);
  if(anchor)main.scrollTop=restoreTop(main.scrollTop,anchor.getBoundingClientRect().top-main.getBoundingClientRect().top,saved.anchor.offset);
 };
 apply();requestAnimationFrame(()=>{apply();requestAnimationFrame(()=>{main.style.scrollSnapType=previousSnap;onDone();});});
}

export function easeOutCubic(t){t=Math.max(0,Math.min(t,1));return 1-Math.pow(1-t,3);}
export function animateTop(main,duration,isCurrent=()=>true){
 const start=main.scrollTop;
 if(start<2||duration<=0){main.scrollTop=0;return Promise.resolve();}
 return new Promise(resolve=>{
  let t0;
  function frame(t){
   if(!isCurrent()){resolve();return;}
   if(t0===undefined)t0=t;
   const p=Math.min((t-t0)/duration,1);
   main.scrollTop=start*(1-easeOutCubic(p));
   if(p<1)requestAnimationFrame(frame);else{main.scrollTop=0;resolve();}
  }
  requestAnimationFrame(frame);
 });
}