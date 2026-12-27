export const VIEW_TTL=7*24*60*60*1000;
export function pruneViews(raw,now=Date.now()){
 const entries=Object.entries(raw&&typeof raw==='object'?raw:{}).filter(([id,t])=>/^\d{1,20}$/.test(id)&&Number.isFinite(t)&&t<=now&&t>now-VIEW_TTL);
 return new Map(entries.sort((a,b)=>b[1]-a[1]).slice(0,10000));
}
export function rememberView(views,id,now=Date.now()){
 return pruneViews({...Object.fromEntries(views),[String(id)]:now},now);
}
export function freshCount(pool,views){return pool.reduce((n,a)=>n+Number(!views.has(a.id)),0);}
export function visibleArtwork(card,root){
 if(!card||!root||!card.isConnected)return null;
 const img=card.querySelector('.painting');
 if(!img?.complete||!img.naturalWidth)return null;
 const c=card.getBoundingClientRect(),r=root.getBoundingClientRect();
 const overlap=Math.max(0,Math.min(c.bottom,r.bottom)-Math.max(c.top,r.top));
 return c.height>0&&overlap/Math.min(c.height,r.height)>=.55?card.dataset.id:null;
}
