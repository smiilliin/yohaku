import test from 'node:test';
import assert from 'node:assert/strict';
import {VIEW_TTL,pruneViews,rememberView,freshCount,visibleArtwork,visibleCard} from './view-history.mjs';
import {recommendBatch} from './recommendation.mjs';
const shape={width:100,height:100};const now=Date.now(),a={id:'1',artist:'a',...shape},b={id:'2',artist:'b',...shape},c={id:'3',artist:'c',...shape};
test('views expire after 90 days and persist only valid IDs and times',()=>{
 const v=pruneViews({'1':now-100,'2':now-VIEW_TTL,'3':now+1,bad:now},now);
 assert.deepEqual([...v],[['1',now-100]]);
 assert.equal(rememberView(v,'3',now).get('3'),now);
});
test('fresh artworks outrank viewed, oldest viewed used only after fresh',()=>{
 const views=new Map([['1',now-100],['2',now-200]]);
 assert.equal(freshCount([a,b,c],views),1);
 assert.deepEqual(recommendBatch([a,b,c],3,{viewed:views,random:()=>0}).map(x=>x.id),['3','2','1']);
 assert.equal(recommendBatch([a,b,c],1,{viewed:views,previous:new Set(['3']),random:()=>0})[0].id,'3');
});
test('only loaded artwork visible in viewport counts, not preloaded cards',()=>{
 const root={getBoundingClientRect:()=>({top:0,bottom:600,height:600})};
 const card=(top,loaded=true)=>({isConnected:true,dataset:{id:'1'},querySelector:()=>({complete:loaded,naturalWidth:loaded?100:0}),getBoundingClientRect:()=>({top,bottom:top+600,height:600})});
 assert.equal(visibleArtwork(card(0),root),'1');
 assert.equal(visibleArtwork(card(600),root),null);
 assert.equal(visibleArtwork(card(300),root),null);
 assert.equal(visibleArtwork(card(0,false),root),null);
});

test('history accepts source-qualified IDs and retains 30-day-old impressions',()=>{
 const v=pruneViews({'123':now-30*86400000,aic_111436:now-100,met_435883:now-10,'evil/111':now},now);
 assert.equal(v.size,3);assert.equal(v.has('aic_111436'),true);
 assert.equal(rememberView(v,'met_2',now).get('met_2'),now);
 assert.equal(freshCount([{id:'aic_1',...shape},{id:'met_2',...shape},{id:'3',...shape}],v,new Set(['aic_1'])),2);
});
test('strict feed does not recycle seen works even when supply runs out',()=>{
 const views=new Map([['1',now-100],['2',now-200]]);
 assert.deepEqual(recommendBatch([a,b,c],6,{viewed:views,allowViewed:false,random:()=>0}).map(x=>x.id),['3']);
 assert.deepEqual(recommendBatch([a,b],6,{viewed:views,allowViewed:false,random:()=>0}),[]);
});
test('geometry picks visible loaded card without relying on center hit-testing',()=>{
 const root={getBoundingClientRect:()=>({top:0,bottom:600,height:600})};
 const card=(id,top,loaded=true)=>({isConnected:true,dataset:{id},querySelector:()=>({complete:loaded,naturalWidth:loaded?100:0}),getBoundingClientRect:()=>({top,bottom:top+600,height:600})});
 const visible=card('aic_111436',0),offscreen=card('met_1',600),partial=card('2',-400);
 assert.equal(visibleCard([partial,visible,offscreen],root),visible);
 assert.equal(visibleCard([offscreen,card('1',0,false)],root),null);
});
