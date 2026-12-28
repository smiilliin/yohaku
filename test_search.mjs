import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {normalize} from './data.mjs';
import {keywordGroups,remoteKeyword,rankKeyword,catalogSearchIndex,searchMuseum,hasMovementKeyword} from './artwork-search.mjs';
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

test('movement aliases and longest phrases separate Impressionism and Post-/Neo-Impressionism',()=>{
 const make=(id,title,artist,extra={})=>({id,title,artist,image:'https://example.test/art.jpg',...extra});
 const monet=make('1','Low Tide at Pourville','Claude Monet'),degas=make('2','Frieze of Dancers','Edgar Degas'),cezanne=make('3','The Basket of Apples','Paul C\u00e9zanne'),vanGogh=make('4','Two Poplars','Vincent van Gogh'),seurat=make('5','Landscape','Georges Seurat'),other=make('6','Impressionism','Other');
 const list=[monet,degas,cezanne,vanGogh,seurat,other];
 assert.equal(hasMovementKeyword('\uc778\uc0c1\uc8fc\uc758'),true);
 assert.equal(keywordGroups('post-impressionism landscape')[0][0],'post impressionism');
 assert.equal(keywordGroups('post-impressionism landscape')[1][0],'landscape');
 assert.deepEqual(keywordGroups('\ud6c4\uae30 \uc778\uc0c1\uc8fc\uc758 \uc0ac\uacfc'),[['post impressionism'],['apple']]);
 for(const q of ['\uc778\uc0c1\uc8fc\uc758','impressionism','Impressionist'])assert.deepEqual(new Set(rankKeyword(list,q).map(a=>a.id)),new Set(['1','2']));
 for(const q of ['\ud6c4\uae30\uc778\uc0c1\ud30c','post-impressionism','Post Impressionist'])assert.deepEqual(new Set(rankKeyword(list,q).map(a=>a.id)),new Set(['3','4','5']));
 assert.deepEqual(rankKeyword(list,'neo-impressionism').map(a=>a.id),['5']);
 assert.deepEqual(rankKeyword(list,'\uc778\uc0c1\uc8fc\uc758 \ud48d\uacbd').map(a=>a.id),['1']);
 assert.deepEqual(rankKeyword(list,'impressionism landscape').map(a=>a.id),['1']);
 assert.deepEqual(rankKeyword(list,'\ud6c4\uae30 \uc778\uc0c1\uc8fc\uc758 \uc0ac\uacfc').map(a=>a.id),['3']);
 const explicit=make('7','Unknown canvas','Claude Monet',{tags:['style:post-impressionism']});
 assert.deepEqual(rankKeyword([explicit],'impressionism'),[]);
 assert.deepEqual(rankKeyword([explicit],'post-impressionism').map(a=>a.id),['7']);
 const unclassified=make('8','Portrait','Unknown artist',{sourceMetadata:{style:'Post-Impressionism'}});
 assert.deepEqual(rankKeyword([unclassified],'impressionism'),[]);
 assert.deepEqual(rankKeyword([unclassified],'\ud6c4\uae30\uc778\uc0c1\uc8fc\uc758').map(a=>a.id),['8']);
 assert.equal(monet.tags,undefined); // Associations never mutate museum records.
});
test('other movement and period aliases have distinct lookup paths',()=>{
 const make=(id,artist,sourceMetadata={})=>({id,artist,title:'Painting',image:'x',sourceMetadata});
 const items=[make('1','Fran\u00e7ois Boucher'),make('2','Joseph Mallord William Turner'),make('3','Charles Meynier'),make('4','Unknown artist',{culture:'Japan, Edo period (1615–1868)'})];
 for(const [q,id] of [['\ub85c\ucf54\ucf54','1'],['\ub0ad\ub9cc\uc8fc\uc758','2'],['\uc2e0\uace0\uc804\uc8fc\uc758','3'],['\uc5d0\ub3c4 \uc2dc\ub300','4']])assert.deepEqual(rankKeyword(items,q).map(a=>a.id),[id]);
});
test('remote broad style keyword results are filtered to the requested movement',async()=>{
 const old=globalThis.fetch;
 try{
  const rec=(id,artist,title)=>({...c,id,title,creators:[{name:artist,role:'artist'}],url:'https://clevelandart.org/art/'+id,images:{web:{url:'https://openaccess-cdn.clevelandart.org/'+id+'/a.jpg'}}});
  globalThis.fetch=async url=>Response.json({info:{total:2},data:new URL(url).searchParams.get('type')==='Painting'?[rec('200','Claude Monet','Low Tide'),rec('201','Vincent van Gogh','Adeline Ravoux')]:[]});
  const imp=await searchMuseum('\uc778\uc0c1\uc8fc\uc758');
  assert.deepEqual(imp.arts.map(a=>a.id),['200']);
  const post=await searchMuseum('\ud6c4\uae30\uc778\uc0c1\uc8fc\uc758');
  assert.deepEqual(post.arts.map(a=>a.id),['201']);
 }finally{globalThis.fetch=old;}
});
