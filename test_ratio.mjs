import test from 'node:test';
import assert from 'node:assert/strict';
import {discoverEligible,normalize} from './data.mjs';
import {recommendBatch,makeIndex} from './recommendation.mjs';
import {freshCount} from './view-history.mjs';
import {chooseShards,hostedCandidates} from './hosting-catalog.mjs';
const record=(id,width,height)=>({id,title:`Work ${id}`,type:'Painting',share_license_status:'CC0',url:`https://clevelandart.org/art/${id}`,images:{web:{url:`https://openaccess-cdn.clevelandart.org/${id}/web.jpg`,width,height}},creators:[{role:'artist',name:'Artist'}]});
test('Discover aspect ratio is asymmetric and inclusive at exact boundaries',()=>{
 for(const [width,height,accepted] of [[220,100,true],[221,100,false],[100,400,true],[100,401,false],[269,1004,true],[678,374,true],[100,100,true],[0,100,false],[Infinity,100,false],[undefined,100,false],[-1,100,false]]){
  assert.equal(discoverEligible({width,height}),accepted,`${width} x ${height}`);
 }
});
test('all collections retain valid art, but ranking and fresh pool reject oversized and unknown',()=>{
 const raw=[record(1,220,100),record(2,100,400),record(3,221,100),record(4,100,401),record(5,undefined,undefined)];
 const arts=raw.map(normalize);assert.ok(arts.every(Boolean));
 const index=makeIndex({version:1,dimension:2,model:'test',items:raw.map(art=>({art,vector:[1,0]}))});
 assert.equal(index.arts.length,5);assert.equal(index.vectors.size,5);
 assert.deepEqual(recommendBatch(arts,12,{index,random:()=>0,allowViewed:false}).map(a=>a.id),['1','2']);
 assert.equal(freshCount(arts,new Map([['1',Date.now()]])),1);
});
test('shard filtering preserves disallowed anchors but skips ineligible-only fresh shards',()=>{
 const file=i=>`shard-0${i}-0123456789abcdef.json`;
 const shards=[{file:file(1),ids:['1'],discoverIds:[],artists:['Artist']},{file:file(2),ids:['2','3'],discoverIds:['3'],artists:['Other']},{file:file(3),ids:['4'],artists:['Unknown']}];
 assert.deepEqual(chooseShards({shards},[],[],()=>0,{excluded:new Set(['3'])}).map(s=>s.file),[file(3)]);
 assert.deepEqual(chooseShards({shards},['1'],[],()=>0,{excluded:new Set(['3'])}).map(s=>s.file),[file(1),file(3)]);
});
test('hosted shard failures explicitly distinguish partial or full failure from exhaustion',async()=>{
 const prior=globalThis.fetch;
 const shard=i=>({file:`shard-0${i}-0123456789abcdef.json`,ids:[String(i)],discoverIds:[String(i)],artists:[]});
 const manifest={version:1,model:'google/siglip2-base-patch16-224',dimension:768,shards:[shard(1),shard(2)]};
 let succeed=false;
 globalThis.fetch=async url=>{
  if(String(url).endsWith('manifest.json'))return Response.json(manifest);
  if(succeed&&String(url).includes('shard-01'))return Response.json({items:[{art:record(1,100,100),q:Buffer.alloc(768,127).toString('base64')}]});
  throw Error('network failure');
 };
 try{
  await assert.rejects(hostedCandidates([],[],undefined),/network failure/);
  succeed=true;const partial=await hostedCandidates([],[],undefined);assert.equal(partial.partialFailure,true);assert.equal(partial.items.length,1);
  const empty=await hostedCandidates([],[],undefined,{excluded:new Set(['1','2'])});assert.equal(empty.partialFailure,false);assert.equal(empty.items.length,0);
 }finally{globalThis.fetch=prior;}
});
