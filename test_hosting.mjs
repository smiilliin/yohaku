import test from 'node:test';import assert from 'node:assert/strict';
import {decodeVector,chooseShards,requestBudget,retryDelay,museumArtists,museumPage} from './hosting-catalog.mjs';
test('signed int8 embedding preserves sign and dimension',()=>{const b=Buffer.alloc(768,255);b[0]=127;const v=decodeVector(b.toString('base64'));assert.equal(v[0],127);assert.equal(v[1],-1);assert.throws(()=>decodeVector('AA=='));});
test('anchor and followed artist shards are preferred without duplicate shards',()=>{const file=i=>'shard-0'+i+'-0123456789abcdef.json';const shards=Array.from({length:7},(_,i)=>({file:file(i),ids:[String(i)],artists:[i===2?'monet':'other']}));const x=chooseShards({shards},['1'],['Monet'],()=>0);assert.equal(x[0].file,file(1));assert.equal(x[1].file,file(2));assert.equal(new Set(x.map(y=>y.file)).size,x.length);assert.equal(x.length,5);});

test('request budget blocks bursts and honors server cooldown',()=>{let now=1000;const b=requestBudget(3,60000,()=>now);assert.equal(b.take(),true);assert.equal(b.take(),true);assert.equal(b.take(),true);assert.equal(b.take(),false);now+=60001;assert.equal(b.take(),true);b.backoff(120000);now+=60001;assert.equal(b.take(),false);now+=60000;assert.equal(b.take(),true);assert.equal(retryDelay('90'),90000);});
test('invalid museum request parameters rejected before network',async()=>{await assert.rejects(museumArtists('x'.repeat(161)));await assert.rejects(museumPage(1,500,undefined,{kind:'all'}));await assert.rejects(museumPage(-1,24,undefined,{kind:'painting'}));});

test('fresh shards preferred and negative anchor loaded without recycling exhausted shards',()=>{
 const shards=Array.from({length:8},(_,i)=>({file:'shard-0'+i+'-0123456789abcdef.json',ids:[String(i)],artists:['other']}));
 const selected=chooseShards({shards},[],[],()=>0,{negative:['1'],excluded:new Set(['0','1','2','3','4','5','6'])});
 assert.deepEqual(selected.map(s=>s.ids[0]),['1','7']);
});
