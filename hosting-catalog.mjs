// Public artwork data only; no Firebase credentials or user data sent to catalog.
import {shuffle,artistKey,normalize} from './data.mjs';
import {HOSTED} from './runtime.mjs';
const BASE='https://openaccess-api.clevelandart.org/api/';
const MODEL='google/siglip2-base-patch16-224',DIM=768;
let manifestPromise,manifestAt=0,lastManifest,cache=new Map();
async function json(url,signal){
 const deadline=AbortSignal.timeout(12000),combined=signal?AbortSignal.any([signal,deadline]):deadline;
 const r=await fetch(url,{signal:combined,headers:{Accept:'application/json'}});if(!r.ok)throw Error('catalog unavailable');return r.json();
}
async function museumJSON(url,signal){
 for(let i=0;i<2;i++){try{return await json(url,signal);}catch(e){if(signal?.aborted||i===1)throw e;}}
}
export async function museumArtists(name,signal){
 const u=new URL('creators/',BASE);u.searchParams.set('name',name);u.searchParams.set('limit','30');
 const j=await museumJSON(u,signal);return {data:(j.data||[]).filter(x=>x.name).map(({id,name,nationality,birth_year,death_year})=>({id,name,nationality,birth_year,death_year}))};
}
export async function museumPage(skip,limit,artist,kind){
 const signal=kind.signal;kind=kind.kind||(artist?'all':'painting');
 async function part(type,offset,count){
  const u=new URL('artworks/',BASE);
  for(const [k,v] of Object.entries({cc0:1,has_image:1,type:type==='painting'?'Painting':'Print',skip:offset,limit:Math.max(1,count),fields:'id,title,type,share_license_status,url,images,creators,creation_date,department,technique,culture'}))u.searchParams.set(k,v);
  if(type==='woodblock'){u.searchParams.set('department','Japanese Art');u.searchParams.set('technique','woodblock');}
  if(artist)u.searchParams.set('artists',artist);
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
export function chooseShards(m,likes,artists,random=Math.random){
 const anchors=new Set(likes.map(String)),names=new Set(artists.map(artistKey));
 const valid=m.shards.filter(s=>/^shard-[0-9a-f]{2}-[0-9a-f]{16}\.json$/.test(s.file)&&Array.isArray(s.ids)&&Array.isArray(s.artists));
 const preferred=valid.filter(s=>s.ids.some(id=>anchors.has(id)));
 const follows=shuffle(valid.filter(s=>s.artists.some(a=>names.has(a))&&!preferred.includes(s)),random).slice(0,2);
 const randoms=shuffle(valid.filter(s=>!preferred.includes(s)&&!follows.includes(s)),random).slice(0,3);
 return [...preferred,...follows,...randoms];
}
export async function hostedCandidates(likes,artists,signal){
 const m=await manifest(),selected=chooseShards(m,likes,artists);
 const all=await Promise.allSettled(selected.map(s=>{
  if(!cache.has(s.file))cache.set(s.file,json('./catalog/'+s.file).catch(e=>{cache.delete(s.file);throw e;}));return cache.get(s.file);
 }));
 if(signal?.aborted)throw new DOMException('aborted','AbortError');
 const items=[];
 for(const r of all)if(r.status==='fulfilled'&&Array.isArray(r.value.items))for(const item of r.value.items){
  try{if(normalize(item.art))items.push({art:item.art,vector:decodeVector(item.q)});}catch{}
 }
 return {version:1,dimension:DIM,model:MODEL,items};
}
export {HOSTED};
