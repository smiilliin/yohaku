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
const block=source.slice(source.indexOf('async function loadMore(){'),source.indexOf('async function refreshIndex('));
test('unseen reserve fills a depleted feed before stalled embedding index, without museum requests',async()=>{
 let releaseIndex,releaseReserve,remote=0,rendered=0;
 const s={pool:[],seen:new Set(),offsets:[{}],controller:new AbortController(),loading:false,cloud:true,indexStarted:true,shown:[]};
 const env={state:s,generation:1,tab:'discover',refreshing:false,restoringView:false,HOSTED:true,BATCH:6,navigator:{onLine:true},more:{},cancelFeedRetry(){},feedNotice(){},scheduleFeedRetry(){},closeToTail:()=>false,availablePool:s=>s.pool.length,currentViews:()=>new Map(),excluded:()=>new Set(),discoverEligible:()=>true,remember:a=>a,unique:(a,seen)=>a.filter(x=>!seen.has(x.id)&&(seen.add(x.id),true)),shuffle:a=>a,
 appendDiscover(s,n=6){const out=s.pool.splice(0,n);rendered+=out.length;return out.length;},
 refreshIndex:()=>new Promise(r=>releaseIndex=r),reserveCandidates:()=>new Promise(r=>releaseReserve=r),requestPage:async()=>{remote++;throw Error('slow museum');},Date,clearTimeout,setTimeout};
 const c=vm.createContext(env);vm.runInContext(block+';globalThis.run=loadMore;',c);
 const pending=c.run();releaseReserve({arts:Array.from({length:10},(_,i)=>({id:String(i)})),exhausted:false});
 await new Promise(r=>setImmediate(r));assert.equal(rendered,6);assert.equal(remote,0);releaseIndex(true);await pending;assert.equal(remote,0);assert.equal(s.pool.length,4);
});

test('bulk creator descriptions retain real artist names and genuinely unknown records',()=>{
 const arts=files.flatMap(s=>JSON.parse(readFileSync(new URL('./reserve/'+s.file,import.meta.url))).data.map(normalize));
 assert.equal(arts.filter(a=>a.artist!=='Unknown artist').length,2157);
 for(const [id,name] of [['135173','Paul Cezanne'],['136510','Claude Monet'],['103244','Utagawa Hiroshige'],['111654','Katsushika Hokusai']])assert.equal(arts.find(a=>a.id===id).artist,name);
});
