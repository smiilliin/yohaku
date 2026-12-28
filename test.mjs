import test from 'node:test';import assert from 'node:assert/strict';import {normalize,unique,shuffle,isDoubleTap} from './data.mjs';import {readFile} from 'node:fs/promises';
test('CC0 real paintings only, official links, manuscript excluded',()=>{const x={id:1,title:'x',type:'Painting',share_license_status:'CC0',url:'https://clevelandart.org/art/1',images:{web:{url:'https://openaccess-cdn.clevelandart.org/1/a.jpg'}}};assert.equal(normalize(x).id,'1');assert.equal(normalize({...x,type:'Sculpture'}),null);assert.equal(normalize({...x,title:'Text page (blank)'}),null);assert.equal(normalize({...x,share_license_status:'Copyrighted'}),null);assert.equal(normalize({...x,url:'javascript:alert(1)'}),null);});
test('shuffle and no duplicates',()=>{const x=[{id:'a'},{id:'b'},{id:'a'}];assert.deepEqual(unique(x).map(a=>a.id),['a','b']);assert.equal(shuffle(x,()=>0).length,3);assert.equal(x[0].id,'a');});
test('real seed filter and picture links',async()=>{const j=JSON.parse(await readFile(new URL('./seed.json',import.meta.url),'utf8'));const a=j.data.map(normalize).filter(Boolean);assert.ok(a.length>=24);assert.ok(a.every(x=>x.license==='CC0'));assert.equal(unique(a).length,a.length);console.log('Eligible seed paintings:',a.length);});
test('double tap timing, distance, swipe ignored',()=>{const a={x:100,y:100,t:1000};assert.equal(isDoubleTap(a,{x:104,y:99,t:1200}),true);assert.equal(isDoubleTap(a,{x:100,y:200,t:1200}),false);assert.equal(isDoubleTap(a,{x:100,y:100,t:1500}),false);});
import {constrainPan,zoomFrom} from './gestures.mjs';import {artistKey} from './data.mjs';test('pinch zoom anchored, bounded, reset',()=>{assert.deepEqual(zoomFrom({scale:1,x:0,y:0},2,{x:10,y:20}),{scale:2,x:-10,y:-20});assert.equal(zoomFrom({scale:1,x:0,y:0},99,{x:0,y:0}).scale,4);assert.deepEqual(constrainPan({width:400,height:600},{width:400,height:600},{scale:2,x:500,y:-500}),{scale:2,x:200,y:-300});assert.deepEqual(constrainPan({width:400,height:600},{width:200,height:600},{scale:1,x:120,y:100}),{scale:1,x:0,y:0});});test('artist key and unknown exclusion',()=>{assert.equal(artistKey(' Claude Monet '),'claude monet');assert.equal(artistKey('Unknown artist'),'');});

import {makeIndex,topKSimilarity,recommendBatch,artistQuery,normalized,MIX,negativeAffinity,pruneNegatives,artistMatchKey,effectiveNegatives} from './recommendation.mjs';
test('recommendation preserves multiple tastes, no fabricated model data',()=>{
 const a=[1,0],b=[0,1];assert.equal(topKSimilarity(a,[a,b],1),1);assert.equal(topKSimilarity(a,[],3),null);assert.equal(makeIndex({version:1,dimension:2,items:[]}),null);
 assert.equal(MIX.filter(x=>x==='visual').length,5);assert.equal(MIX.filter(x=>x==='follow').length,2);
});
test('ranking selects relevant vector and exact followed creator, unique and avoids recent',()=>{
 const shape={width:100,height:100};const a={id:'a',artist:'Monet',...shape},b={id:'b',artist:'Renoir',...shape},c={id:'c',artist:'Other',...shape},d={id:'d',artist:'Unknown',...shape};
 const index={arts:[a,b,c,d],vectors:new Map([['a',normalized([1,0])],['b',normalized([.9,.1])],['c',normalized([0,1])],['d',normalized([-.5,.5])]])};
 const output=recommendBatch([a,b,c,d],2,{index,liked:[a],followed:['Other'],random:()=>0,cursor:0});
 assert.deepEqual(output.map(x=>x.id),['b','c']);
 assert.equal(new Set(recommendBatch([a,b,c,d],4,{index,random:()=>0}).map(x=>x.id)).size,4);
 assert.equal(recommendBatch([a,b,c,d],1,{previous:new Set(['a']),random:()=>0})[0].id,'b');
});
test('artist name aliases and partial search input',()=>{assert.equal(artistQuery(' 모네 '),'Monet');assert.equal(artistQuery('Van Gogh'),'Van Gogh');assert.equal(artistQuery(' da Vinci '),'da Vinci');});

test('negative preference affects every slot and never removes saved or followed state',()=>{
 const shape={width:100,height:100};const dismissed={id:'aic_1',artist:'Monet',title:'Red apples',tags:['fruit'],...shape},similar={id:'aic_2',artist:'Monet',title:'Bowl of apples',tags:['fruit'],...shape},different={id:'met_1',artist:'Other',title:'Waves',...shape};
 const index={arts:[dismissed,similar,different],vectors:new Map([[dismissed.id,normalized([1,0])],[similar.id,normalized([.99,.01])],[different.id,normalized([0,1])]])};
 assert.ok(negativeAffinity(similar,dismissed,index.vectors)>negativeAffinity(different,dismissed,index.vectors));
 assert.ok(negativeAffinity(similar,dismissed,new Map())>0);
 for(let i=0;i<MIX.length;i++)assert.equal(recommendBatch([dismissed,similar,different],1,{index,negative:[dismissed],followed:['Monet'],cursor:i,random:()=>0,allowViewed:false})[0].id,different.id);
 assert.deepEqual(recommendBatch([dismissed],6,{index,negative:[dismissed],random:()=>0}),[]);
 assert.ok(pruneNegatives({[dismissed.id]:{...dismissed,at:Date.now()}})[dismissed.id]);
 assert.equal(artistMatchKey('Paul Cezanne'),artistMatchKey('Paul C\u00e9zanne'));
});

test('account negative preferences replace guest map and sign-out restores only guest choices',()=>{
 const now=Date.now(),guest={'1':{id:'1',at:now,title:'Guest artwork'}},alice={'aic_2':{id:'aic_2',at:now,title:'Alice artwork'}},bob={'met_3':{id:'met_3',at:now,title:'Bob artwork'}};
 assert.deepEqual(Object.keys(effectiveNegatives(guest,alice,now)),['aic_2']);
 assert.deepEqual(Object.keys(effectiveNegatives(guest,{},now)),[]);
 assert.deepEqual(Object.keys(effectiveNegatives(guest,bob,now)),['met_3']);
 assert.deepEqual(Object.keys(effectiveNegatives(guest,null,now)),['1']);
 assert.deepEqual(Object.keys(guest),['1']);
});
