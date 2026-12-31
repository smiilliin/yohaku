// Public artwork data only; no Firebase credentials or user data sent to catalog.
import {shuffle,artistKey,normalize} from './data.mjs';
import {HOSTED} from './runtime.mjs';
import {extraArtists} from './museum-extra.mjs';
const BASE='https://openaccess-api.clevelandart.org/api/';
const MODEL='google/siglip2-base-patch16-224',DIM=768;
let manifestPromise,manifestAt=0,lastManifest,cache=new Map();
export function requestBudget(max=24,windowMs=60000,clock=Date.now){
 let times=[],blockedUntil=0;
 return {
  take(){const now=clock();times=times.filter(t=>t>now-windowMs);if(now<blockedUntil||times.length>=max)return false;times.push(now);return true;},
  backoff(ms){blockedUntil=Math.max(blockedUntil,clock()+Math.min(600000,Math.max(30000,ms||60000)));},
 };
}
export function retryDelay(value,now=Date.now()){
 if(!value)return 60000;const n=Number(value);
 return Number.isFinite(n)?Math.max(0,n*1000):Math.max(0,Date.parse(value)-now)||60000;
}
const museumBudget=requestBudget(),museumCache=new Map();
async function json(url,signal){
 const deadline=AbortSignal.timeout(12000),combined=signal?AbortSignal.any([signal,deadline]):deadline;
 const r=await fetch(url,{signal:combined,headers:{Accept:'application/json'}});
 if(!r.ok){const e=Error('catalog unavailable');e.status=r.status;e.retryAfter=r.headers.get('Retry-After');throw e;}
 const limit=2*1024*1024;
 if(Number(r.headers.get('Content-Length'))>limit)throw Error('catalog response too large');
 if(!r.body)return r.json();
 const reader=r.body.getReader(),parts=[];let size=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>limit){await reader.cancel();throw Error('catalog response too large');}parts.push(value);}}
 finally{reader.releaseLock();}
 const bytes=new Uint8Array(size);let offset=0;for(const part of parts){bytes.set(part,offset);offset+=part.length;}
 return JSON.parse(new TextDecoder().decode(bytes));
}
async function museumJSON(url,signal){
 const key=String(url),cached=museumCache.get(key),now=Date.now();
 if(cached&&now-cached.at<300000)return cached.data;
 for(let i=0;i<2;i++){
  if(signal?.aborted)throw new DOMException('aborted','AbortError');
  if(!museumBudget.take()){if(cached)return cached.data;throw Error('museum request cooldown');}
  try{
   const data=await json(url,signal);
   if(museumCache.size>=128)museumCache.delete(museumCache.keys().next().value);
   museumCache.set(key,{data,at:Date.now()});return data;
  }catch(e){
   if(e.status===429||e.status===503){museumBudget.backoff(retryDelay(e.retryAfter));if(cached)return cached.data;throw e;}
   if(signal?.aborted||i===1||e.status&&e.status<500){if(cached&&!signal?.aborted)return cached.data;throw e;}
  }
 }
}
export async function museumArtists(name,signal){
 name=String(name||'').trim();if(name.length<2||name.length>160)throw Error('invalid artist name');
 const u=new URL('creators/',BASE);u.searchParams.set('name',name);u.searchParams.set('limit','30');
 const [cma,extra]=await Promise.allSettled([museumJSON(u,signal),extraArtists(name,signal)]);
 if(signal?.aborted)throw new DOMException('aborted','AbortError');
 if(cma.status==='rejected'&&extra.status==='rejected')throw cma.reason;
 const entries=cma.status==='fulfilled'?(cma.value.data||[]).filter(x=>x.name).map(({id,name,nationality,birth_year,death_year})=>({id,name,nationality,birth_year,death_year})):[];
 return {data:[...entries,...(extra.status==='fulfilled'?extra.value:[])]};
}
export async function museumPage(skip,limit,artist,kind){
 const signal=kind.signal,q=String(kind.q||'').trim();kind=kind.kind||(artist?'all':'painting');
 if(!Number.isInteger(skip)||skip<0||skip>50000||!Number.isInteger(limit)||limit<1||limit>48||String(artist||'').length>160||q.length>120||!['painting','woodblock','all'].includes(kind))throw Error('invalid catalog request');
 async function part(type,offset,count){
  const u=new URL('artworks/',BASE);
  for(const [k,v] of Object.entries({cc0:1,has_image:1,type:type==='painting'?'Painting':'Print',skip:offset,limit:Math.max(1,count),fields:'id,title,type,share_license_status,url,images,creators,creation_date,department,technique,culture'}))u.searchParams.set(k,v);
  if(type==='woodblock'){u.searchParams.set('department','Japanese Art');u.searchParams.set('technique','woodblock');}
  if(artist)u.searchParams.set('artists',artist);
  if(q)u.searchParams.set('q',q);
  return museumJSON(u,signal);
 }
 if(kind!=='all'){const r=await part(kind,skip,limit);return {info:r.info,arts:r.data.map(normalize).filter(Boolean)};}
 const a=await part('painting',skip,limit),n=Number(a.info.total)||0,first=skip<n?a.data:[],remaining=limit-first.length;
 const b=await part('woodblock',Math.max(0,skip-n),remaining);
 return {info:{total:n+(Number(b.info.total)||0)},arts:[...first,...(remaining>0?b.data.slice(0,remaining):[])].map(normalize).filter(Boolean)};
}
export function decodeVector(encoded){
 const raw=atob(encoded);if(raw.length!==DIM)throw Error('invalid embedding');
 return Array.from(raw,c=>{const x=c.charCodeAt(0);return x>127?x-256:x;});
}
async function manifest(){
 if(lastManifest&&Date.now()-manifestAt<300000)return lastManifest;
 if(!manifestPromise)manifestPromise=json('./catalog/manifest.json').then(m=>{
  if(m.version!==1||m.model!==MODEL||m.dimension!==DIM||!Array.isArray(m.shards))throw Error('invalid catalog');
  lastManifest=m;manifestAt=Date.now();return m;
 }).catch(e=>{if(lastManifest)return lastManifest;throw e;}).finally(()=>{manifestPromise=null;});
 return manifestPromise;
}
export function chooseShards(m,likes,artists,random=Math.random,{negative=[],excluded=new Set()}={}){
 const anchors=new Set([...likes.slice(0,6),...negative.slice(0,4)].map(String)),fold=n=>artistKey(n).normalize('NFD').replace(/\p{Diacritic}/gu,''),names=new Set(artists.slice(0,3).map(fold));
 const valid=m.shards.filter(s=>/^shard-[0-9a-f]{2}-[0-9a-f]{16}\.json$/.test(s.file)&&Array.isArray(s.ids)&&Array.isArray(s.artists));
 const preferred=valid.filter(s=>s.ids.some(id=>anchors.has(id)));
 const unseen=s=>(Array.isArray(s.discoverIds)?s.discoverIds:s.ids).some(id=>!excluded.has(String(id)));
 const follows=shuffle(valid.filter(s=>unseen(s)&&s.artists.some(a=>names.has(fold(a)))&&!preferred.includes(s)),random).slice(0,2);
 const randoms=shuffle(valid.filter(s=>unseen(s)&&!preferred.includes(s)&&!follows.includes(s)),random).slice(0,3);
 return [...preferred,...follows,...randoms];
}
export async function hostedCandidates(likes,artists,signal,options={}){
 const m=await manifest(),selected=chooseShards(m,likes,artists,Math.random,options);
 const all=await Promise.allSettled(selected.map(s=>{
  if(!cache.has(s.file))cache.set(s.file,json('./catalog/'+s.file).catch(e=>{cache.delete(s.file);throw e;}));return cache.get(s.file);
 }));
 if(signal?.aborted)throw new DOMException('aborted','AbortError');
 const failures=all.filter(r=>r.status==='rejected');
 if(selected.length&&failures.length===selected.length)throw failures[0].reason;
 const items=[];
 for(const r of all)if(r.status==='fulfilled'&&Array.isArray(r.value.items))for(const item of r.value.items){
  try{if(normalize(item.art))items.push({art:item.art,vector:decodeVector(item.q)});}catch{}
 }
 const exhausted=!m.shards.some(s=>(s.discoverIds??s.ids??[]).some(id=>!options.excluded?.has(String(id))));
 return {version:1,dimension:DIM,model:MODEL,items,partialFailure:failures.length>0,exhausted};
}
export {HOSTED};

// Compact CC0 metadata reserve, served from the same host as the app. It is
// independent of live museum APIs and only queried when the feed pool is low.
let reserveManifest,reserveCache=new Map();
export function chooseReserveShard(m,excluded,random=Math.random,target=24){
 const valid=(m.shards||[]).filter(s=>/^reserve-[0-9a-f]{16}\.json$/.test(s.file)&&Array.isArray(s.ids));
 const ranked=shuffle(valid.map(s=>({s,count:s.ids.filter(id=>!excluded.has(String(id))).length})).filter(x=>x.count>0),random);
 // Prefer shards that can actually replenish the requested reserve. If none
 // has enough survivors, take the richest remaining shard rather than a random 1-item page.
 return (ranked.find(x=>x.count>=target)||ranked.sort((a,b)=>b.count-a.count)[0])?.s||null;
}
export async function reserveCandidates(excluded,signal,target=24){
 if(!reserveManifest){
  const m=await json('./reserve/manifest.json',signal);
  if(m.version!==1||!Array.isArray(m.shards))throw Error('invalid reserve catalog');
  reserveManifest=m;
 }
 const shard=chooseReserveShard(reserveManifest,excluded,Math.random,target);
 if(!shard)return {arts:[],exhausted:true};
 let page=reserveCache.get(shard.file);
 if(!page){page=await json('./reserve/'+shard.file,signal);if(!Array.isArray(page.data))throw Error('invalid reserve page');reserveCache.set(shard.file,page);}
 if(signal?.aborted)throw new DOMException('aborted','AbortError');
 const allowed=new Set(shard.ids.map(String));
 const arts=page.data.map(normalize).filter(a=>a&&allowed.has(a.id)&&!excluded.has(a.id));
 return {arts,exhausted:false};
}
