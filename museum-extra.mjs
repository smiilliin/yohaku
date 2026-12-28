// Search the additional museums' exported public catalog. No per-user API reads.
import {normalize,artworkProvider,unique} from './data.mjs';
const folder='./catalog/',MAX_BYTES=4*1024*1024;
export function artistAlias(value){return String(value||'').trim().normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase();}
let manifestCache,manifestAt=0,manifestPromise;const shardCache=new Map();
async function fetchJSON(path){
 const r=await fetch(folder+path,{signal:AbortSignal.timeout(15000)});
 if(!r.ok||Number(r.headers.get('Content-Length'))>MAX_BYTES)throw Error('catalog unavailable');
 const raw=await r.text();if(raw.length>MAX_BYTES)throw Error('catalog response too large');return JSON.parse(raw);
}
async function manifest(){
 if(manifestCache&&Date.now()-manifestAt<300000)return manifestCache;
 if(!manifestPromise)manifestPromise=fetchJSON('manifest.json').then(j=>{
  if(j.version!==1||!Array.isArray(j.shards))throw Error('invalid catalog');
  manifestCache=j;manifestAt=Date.now();return j;
 }).catch(e=>{if(manifestCache)return manifestCache;throw e;}).finally(()=>{manifestPromise=null;});
 return manifestPromise;
}
function check(signal){if(signal?.aborted)throw new DOMException('aborted','AbortError');}
function valid(shard){return /^shard-[0-9a-f]{2}-[0-9a-f]{16}\.json$/.test(shard.file)&&Array.isArray(shard.ids)&&Array.isArray(shard.artists);}
export async function extraArtists(name,signal){
 const m=await manifest();check(signal);const key=artistAlias(name);
 if(key.length<2)return [];
 return Object.entries(m.extraArtistNames||{}).filter(([artist])=>artistAlias(artist).includes(key)).map(([,name])=>({name})).slice(0,30);
}
export async function extraArtistPage(name,signal){
 const m=await manifest();check(signal);const key=artistAlias(name);if(!key)return [];
 const matching=m.shards.filter(s=>valid(s)&&s.ids.some(id=>artworkProvider(id)?.prefix!=='cma')&&s.artists.some(a=>artistAlias(a)===key));
 const all=await Promise.allSettled(matching.map(s=>{
  if(!shardCache.has(s.file)){
   if(shardCache.size>=32)shardCache.delete(shardCache.keys().next().value);
   shardCache.set(s.file,fetchJSON(s.file).catch(e=>{shardCache.delete(s.file);throw e;}));
  }
  return shardCache.get(s.file);
 }));
 check(signal);
 return unique(all.flatMap(r=>r.status==='fulfilled'?(r.value.items||[]).map(i=>normalize(i.art)).filter(a=>a&&artworkProvider(a.id)?.prefix!=='cma'&&artistAlias(a.artist)===key):[]));
}
