import {discoverEligible} from './data.mjs';
export const VIEW_TTL=90*24*60*60*1000;
export function pruneViews(raw,now=Date.now()){
 const entries=Object.entries(raw&&typeof raw==='object'?raw:{}).filter(([id,t])=>/^(?:(?:aic|met)_)?[0-9]{1,20}$/.test(id)&&Number.isFinite(t)&&t<=now&&t>now-VIEW_TTL);
 return new Map(entries.sort((a,b)=>b[1]-a[1]).slice(0,30000));
}
export function rememberView(views,id,now=Date.now()){
 return pruneViews({...Object.fromEntries(views),[String(id)]:now},now);
}
export function freshCount(pool,views,excluded=new Set()){return pool.reduce((n,a)=>n+Number(discoverEligible(a)&&!views.has(a.id)&&!excluded.has(a.id)),0);}
export function visibleCard(cards,root){
 let best=null,score=0;
 for(const card of cards){
  if(!visibleArtwork(card,root))continue;
  const c=card.getBoundingClientRect(),r=root.getBoundingClientRect();
  const overlap=Math.max(0,Math.min(c.bottom,r.bottom)-Math.max(c.top,r.top));
  if(overlap>score){best=card;score=overlap;}
 }
 return best;
}
export function visibleArtwork(card,root){
 if(!card||!root||!card.isConnected)return null;
 const img=card.querySelector('.painting');
 if(!img?.complete||!img.naturalWidth)return null;
 const c=card.getBoundingClientRect(),r=root.getBoundingClientRect();
 const overlap=Math.max(0,Math.min(c.bottom,r.bottom)-Math.max(c.top,r.top));
 return c.height>0&&overlap/Math.min(c.height,r.height)>=.55?card.dataset.id:null;
}
