import test from 'node:test';
import assert from 'node:assert/strict';
import {VIEW_TTL,pruneViews,rememberView,freshCount,visibleArtwork} from './view-history.mjs';
import {recommendBatch} from './recommendation.mjs';
const now=Date.now(),a={id:'1',artist:'a'},b={id:'2',artist:'b'},c={id:'3',artist:'c'};
test('views expire after seven days and persist only valid IDs and times',()=>{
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
