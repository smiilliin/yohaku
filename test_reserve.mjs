import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {chooseReserveShard,reserveCandidates} from './hosting-catalog.mjs';
import {normalize,discoverEligible} from './data.mjs';
import vm from 'node:vm';
const manifest=JSON.parse(readFileSync(new URL('./reserve/manifest.json',import.meta.url)));
const files=manifest.shards,allIds=new Set(files.flatMap(s=>s.ids));
test('reserve has unique and valid CC0 ratio-filtered works',()=>{
 let n=0; assert.equal(allIds.size,manifest.count);
 for(const s of files){
  const arts=JSON.parse(readFileSync(new URL('./reserve/'+s.file,import.meta.url))).data.map(normalize);
  assert.equal(arts.length,s.ids.length);
  for(const a of arts){assert.ok(a&&discoverEligible(a));assert.ok(s.ids.includes(a.id));n++;}
 }
 assert.equal(n,2963);
});
test('all viewed or excluded means exhausted; last unseen shard can still be selected',()=>{
 const excluded=new Set(allIds);assert.equal(chooseReserveShard(manifest,excluded),null);
 const id=files.at(-1).ids.at(-1);excluded.delete(id);
 assert.equal(chooseReserveShard(manifest,excluded).file,files.at(-1).file);
});
test('reserve fetches only same-host manifest and one eligible shard',async()=>{
 const original=globalThis.fetch,seen=new Set(allIds);const target=files.at(-1).ids.at(-1);seen.delete(target);const calls=[];
 globalThis.fetch=async(url)=>{calls.push(String(url));return new Response(readFileSync(new URL(url,import.meta.url)),{status:200});};
 try{const r=await reserveCandidates(seen,new AbortController().signal);assert.deepEqual(r.arts.map(a=>a.id),[target]);assert.equal(r.exhausted,false);seen.add(target);assert.deepEqual(await reserveCandidates(seen),{arts:[],exhausted:true});assert.deepEqual(calls,['./reserve/manifest.json','./reserve/'+files.at(-1).file]);}
 finally{globalThis.fetch=original;}
});
const source=readFileSync(new URL('./app.js',import.meta.url),'utf8');
const block=source.slice(source.indexOf('const FEED_RESERVE_TARGET='),source.indexOf('async function refreshIndex('));
const tick=()=>new Promise(r=>setImmediate(r));
function supplyHarness({initial=0,near=true}={}){
 let rendered=0,remote=0,indexRequests=0,reserveRequests=0;
 const index=[],reserve=[],museum=[],timers=[];
 const s={pool:Array.from({length:initial},(_,i)=>({id:String(i+1)})),seen:new Set(),offsets:[{skip:0},{skip:24}],controller:new AbortController(),loading:false,cloud:true,indexStarted:true,shown:[]};
 const env={state:s,generation:1,tab:'discover',refreshing:false,restoringView:false,HOSTED:true,BATCH:6,navigator:{onLine:true},more:{},cancelFeedRetry(){},feedNotice(){},scheduleFeedRetry(s,ms){timers.push(ms);},closeToTail:()=>near,availablePool:s=>s.pool.length,currentViews:()=>new Map(),excluded:()=>new Set(),discoverEligible:()=>true,remember:a=>a,unique:(a,seen)=>a.filter(x=>!seen.has(x.id)&&(seen.add(x.id),true)),shuffle:a=>a,
 appendDiscover(s,n=6){const out=s.pool.splice(0,n);rendered+=out.length;return out.length;},
 refreshIndex:()=>{indexRequests++;return new Promise(r=>index.push(r));},reserveCandidates:()=>{reserveRequests++;return new Promise(r=>reserve.push(r));},requestPage:()=>{remote++;return new Promise(r=>museum.push(r));},Date,clearTimeout,setTimeout};
 const c=vm.createContext(env);vm.runInContext(block+';globalThis.run=loadMore;',c);
 return {s,c,index,reserve,museum,timers,stats:()=>({rendered,remote,indexRequests,reserveRequests}),run:()=>c.run(),setNear:x=>near=x};
}
test('ready reserve keeps rendering while embedding refresh is still pending',async()=>{
 const h=supplyHarness();await h.run();await tick();
 assert.equal(h.stats().indexRequests,1);assert.equal(h.stats().reserveRequests,1);
 h.reserve[0]({arts:Array.from({length:30},(_,i)=>({id:String(i+1)})),exhausted:false});
 await tick();assert.equal(h.stats().rendered,6);assert.equal(h.s.pool.length,24);
 await h.run();await tick();assert.equal(h.stats().rendered,12);
 assert.equal(h.stats().remote,0);assert.equal(h.stats().indexRequests,1);assert.equal(h.stats().reserveRequests,2);
 assert.equal(h.s.loading,true); // Background refresh must not block foreground supply.
 h.setNear(false);h.index[0](true);h.reserve[1]({arts:[],exhausted:true});await tick();
});
test('static reserve ranks shards by usable works when history is nearly full',()=>{
 const tiny={file:'reserve-1111111111111111.json',ids:['1']},rich={file:'reserve-2222222222222222.json',ids:Array.from({length:30},(_,i)=>String(i+2))};
 assert.equal(chooseReserveShard({shards:[tiny,rich]},new Set(),()=>.99).file,rich.file);
 const excluded=new Set(rich.ids.slice(0,27));assert.equal(chooseReserveShard({shards:[tiny,rich]},excluded,()=>.99).file,rich.file);
});
test('museum fallback only starts after both static suppliers are exhausted; publishes first page independently',async()=>{
 const h=supplyHarness();await h.run();await tick();
 h.s.indexDone=true;h.index[0](true);await tick();assert.equal(h.stats().remote,0);
 h.reserve[0]({arts:[],exhausted:true});await tick();assert.equal(h.stats().remote,2);
 h.museum[0]({info:{total:100},arts:Array.from({length:24},(_,i)=>({id:String(i+1)}))});await tick();
 assert.equal(h.stats().rendered,6);await h.run();assert.equal(h.stats().rendered,12);assert.equal(h.stats().remote,2);
 h.setNear(false);h.museum[1]({info:{total:100},arts:[]});await tick();
});
test('stale generation never renders a late reserve result',async()=>{
 const h=supplyHarness();await h.run();await tick();h.s.controller.abort();h.c.generation++;
 h.reserve[0]({arts:[{id:'1'}],exhausted:false});h.index[0](true);await tick();
 assert.equal(h.stats().rendered,0);assert.equal(h.s.pool.length,0);assert.equal(h.stats().remote,0);
});
test('bulk creator descriptions retain real artist names and genuinely unknown records',()=>{
 const arts=files.flatMap(s=>JSON.parse(readFileSync(new URL('./reserve/'+s.file,import.meta.url))).data.map(normalize));
 assert.equal(arts.filter(a=>a.artist!=='Unknown artist').length,2157);
 for(const [id,name] of [['135173','Paul Cezanne'],['136510','Claude Monet'],['103244','Utagawa Hiroshige'],['111654','Katsushika Hokusai']])assert.equal(arts.find(a=>a.id===id).artist,name);
});
