import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {normalize} from './data.mjs';
import {keywordGroups,remoteKeyword,rankKeyword,catalogSearchIndex,searchMuseum} from './artwork-search.mjs';
const a={id:'aic_111436',title:'The Basket of Apples',type:'Painting',share_license_status:'CC0',creators:[{name:'Paul C\u00e9zanne',role:'artist'}],url:'https://www.artic.edu/artworks/111436',images:{web:{url:'https://yohaku-2964c.web.app/aic-111436.jpg'}},tags:['genre:still life']};
const c={id:'123',title:'Indian Buddhist Landscape',type:'Painting',share_license_status:'CC0',creators:[{name:'Other',role:'artist'}],url:'https://clevelandart.org/art/123',images:{web:{url:'https://openaccess-cdn.clevelandart.org/123/a.jpg'}},source_metadata:{culture:'Tibetan',technique:'oil'}};
const p={...c,id:'124',title:'Mountain View',type:'Print',department:'Japanese Art',technique:'woodblock',images:{web:{url:'https://openaccess-cdn.clevelandart.org/124/a.jpg'}}};
const arts=[a,c,p].map(normalize);
test('Korean keyword aliases recompose Hangul and match accented artist names',()=>{
 for(const [ko,en] of [['\uc0ac\uacfc','apple'],['\ud48d\uacbd','landscape'],['\ubaa9\ud310\ud654','woodblock'],['\uc778\ub3c4','india'],['\ubd88\uad50','buddha'],['\ud2f0\ubca0\ud2b8','tibet']])assert.equal(remoteKeyword(ko),en);
 assert.deepEqual(keywordGroups('\uc138\uc794 \uc0ac\uacfc'),[['cezanne'],['apple']]);
 assert.equal(rankKeyword(arts,'\uc138\uc794 \uc0ac\uacfc')[0].id,'aic_111436');
 assert.equal(rankKeyword(arts,'\uc0ac\uacfc')[0].id,'aic_111436');
 assert.equal(rankKeyword(arts,'\ud48d\uacbd')[0].id,'123');
 assert.equal(rankKeyword(arts,'\ubaa9\ud310\ud654')[0].id,'124');
 assert.equal(rankKeyword(arts,'\uc778\ub3c4 \ubd88\uad50 \ud2f0\ubca0\ud2b8')[0].id,'123');
 assert.equal(rankKeyword(arts,'C\u00e9zanne apples')[0].id,'aic_111436');
 assert.deepEqual(rankKeyword(arts,'not-real'),[]);
});
test('static search metadata fetched once and unsafe artwork rejected, no vector shards',async()=>{
 const calls=[];
 const fetcher=async url=>{calls.push(url);return Response.json(url.endsWith('/manifest.json')?{version:1,count:3,searchFile:'search-0123456789abcdef.json'}:{version:1,items:[a,c,{...p,share_license_status:'no'}]});};
 const x=await catalogSearchIndex(fetcher);assert.equal(x.length,2);assert.ok(x.every(art=>!art.vector));
 assert.equal((await catalogSearchIndex(fetcher)).length,2);assert.deepEqual(calls,['./catalog/manifest.json','./catalog/search-0123456789abcdef.json']);
});
test('explicit remote keyword request uses bounded official CC0 search and advances each category',async()=>{
 const old=globalThis.fetch,calls=[];
 try{
  globalThis.fetch=async url=>{calls.push(new URL(url));const type=new URL(url).searchParams.get('type');return Response.json({info:{total:type==='Painting'?30:1},data:type==='Painting'?[c,{...c,id:'999',share_license_status:'copyrighted'}]:[p]});};
  const page=await searchMuseum('\uc778\ub3c4');assert.deepEqual(page.arts.map(x=>x.id),['123','124']);
  assert.deepEqual(page.offsets,{painting:24,woodblock:null});assert.equal(page.hasMore,true);assert.equal(calls.length,2);
  for(const u of calls){assert.equal(u.hostname,'openaccess-api.clevelandart.org');assert.equal(u.searchParams.get('q'),'india');assert.equal(u.searchParams.get('cc0'),'1');assert.equal(u.searchParams.get('has_image'),'1');assert.equal(u.searchParams.get('limit'),'24');}
  assert.equal(calls[1].searchParams.get('department'),'Japanese Art');
  await searchMuseum('\uc778\ub3c4',page.offsets);assert.equal(calls.length,3);assert.equal(calls[2].searchParams.get('skip'),'24');
 }finally{globalThis.fetch=old;}
});
test('search input remains at least 16px and viewport pinch zoom is not disabled',async()=>{
 const css=await readFile(new URL('./styles.css',import.meta.url),'utf8'),html=await readFile(new URL('./index.html',import.meta.url),'utf8');
 const sizes=[...css.matchAll(/\.artist-search input\s*\{[^}]*?font-size:(\d+)px/g)].map(m=>Number(m[1]));
 assert.ok(sizes.length>=2&&sizes.every(n=>n>=16));assert.doesNotMatch(html,/(?:user-scalable\s*=\s*no|maximum-scale\s*=\s*1(?:\.0)?\b)/i);
});
