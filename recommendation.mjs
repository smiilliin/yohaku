import {normalize,artistKey} from './data.mjs';
export function dot(a,b){let s=0;for(let i=0;i<a.length;i++)s+=a[i]*b[i];return s;}
export function normalized(v){const n=Math.sqrt(v.reduce((s,x)=>s+x*x,0));return n>0&&Number.isFinite(n)?Float32Array.from(v,x=>x/n):null;}
export function makeIndex(payload){
 if(payload?.version!==1||!Number.isInteger(payload.dimension)||!Array.isArray(payload.items))return null;
 const vectors=new Map(),arts=[];for(const r of payload.items){const a=normalize(r.art);if(!a||vectors.has(a.id)||!Array.isArray(r.vector)||r.vector.length!==payload.dimension||!r.vector.every(Number.isFinite))continue;const v=normalized(r.vector);if(v){vectors.set(a.id,v);arts.push(a);}}
 return arts.length?{model:payload.model,dimension:payload.dimension,vectors,arts}:null;
}
export function topKSimilarity(v,positives,k=3){if(!v||!positives.length)return null;const scores=positives.map(p=>dot(v,p)).sort((a,b)=>b-a).slice(0,k);return scores.reduce((a,b)=>a+b,0)/scores.length;}
export const MIX=['visual','follow','visual','explore','visual','random','visual','follow','explore','visual'];
export function recommendBatch(pool,count,{index=null,liked=[],followed=[],recent=[],previous=new Set(),viewed=new Map(),cursor=0,random=Math.random}={}){
 const vectors=index?.vectors??new Map(),likeIds=new Set(liked.map(a=>String(a.id))),positives=liked.map(a=>vectors.get(String(a.id))).filter(Boolean),names=new Set(followed.map(artistKey).filter(Boolean));
 const followVectors=(index?.arts??[]).filter(a=>names.has(artistKey(a.artist))).map(a=>vectors.get(a.id)).filter(Boolean);
 let remaining=pool.filter(a=>!likeIds.has(a.id));if(remaining.length<count)remaining=pool.slice();
 const picked=[],last=[...recent].slice(-5);
 for(let i=0;i<count&&remaining.length;i++){
  let slot=MIX[(cursor+i)%MIX.length];let list=remaining.filter(a=>!viewed.has(a.id));
  if(!list.length){const oldest=Math.min(...remaining.map(a=>viewed.get(a.id)));list=remaining.filter(a=>viewed.get(a.id)===oldest);}
  const notPrevious=list.filter(a=>!previous.has(a.id));if(notPrevious.length)list=notPrevious;
  if(slot==='visual'&&positives.length) {const v=list.filter(a=>vectors.has(a.id));if(v.length)list=v;else slot='explore';}
  else if(slot==='visual')slot='explore';
  if(slot==='follow'){const exact=list.filter(a=>names.has(artistKey(a.artist)));if(exact.length)list=exact;else if(followVectors.length){const v=list.filter(a=>vectors.has(a.id));if(v.length)list=v;else slot='explore';}else slot='explore';}
  if(slot==='explore'){const n=list.filter(a=>!names.has(artistKey(a.artist))&&!last.some(x=>artistKey(x.artist)===artistKey(a.artist)));if(n.length)list=n;}
  if(slot==='random'||(!positives.length&&!names.size)){const a=list[Math.floor(random()*list.length)];picked.push(a);last.push(a);remaining=remaining.filter(x=>x.id!==a.id);continue;}
  const recentVectors=last.slice(-5).map(x=>vectors.get(x.id)).filter(Boolean);
  let best=null,bestScore=-Infinity;
  for(const a of list){const v=vectors.get(a.id);let relevance=slot==='visual'?topKSimilarity(v,positives):slot==='follow'?topKSimilarity(v,followVectors):0;if(relevance==null)relevance=0;
   const redundancy=v&&recentVectors.length?Math.max(0,...recentVectors.map(x=>dot(v,x))):0;const sameArtist=last.slice(-2).some(x=>artistKey(x.artist)===artistKey(a.artist));
   const score=relevance-.18*redundancy-(sameArtist ? .12 : 0)+random()*(slot==='explore'?.65:.025);if(score>bestScore){best=a;bestScore=score;}}
  if(!best)break;picked.push(best);last.push(best);remaining=remaining.filter(x=>x.id!==best.id);
 }return picked;
}
export const artistQuery=value=>{const q=String(value||'').trim();const aliases={'호쿠사이':'Hokusai','가쓰시카 호쿠사이':'Hokusai','카츠시카 호쿠사이':'Hokusai','葛飾北斎':'Hokusai','히로시게':'Hiroshige','우타가와 히로시게':'Hiroshige','歌川広重':'Hiroshige','우타마로':'Utamaro','기타가와 우타마로':'Utamaro','喜多川歌麿':'Utamaro','모네':'Monet','반고흐':'Van Gogh','반 고흐':'Van Gogh','고흐':'Van Gogh','르누아르':'Renoir','마네':'Manet','고갱':'Gauguin','세잔':'Cezanne','렘브란트':'Rembrandt','히르젠베르크':'Hirszenberg','드가':'Degas','밀레':'Millet','베르메르':'Vermeer','클림트':'Klimt'};return aliases[q]??q;};

export const isUkiyoeQuery=q=>/^(우키요에|浮世絵|ukiyo[- ]?e)$/i.test(String(q).trim());