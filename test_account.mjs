import test from 'node:test';import assert from 'node:assert/strict';
import {cleanArtwork,followId} from './account.mjs';
const art={id:'123',title:'Untitled',artist:'Claude Monet',date:'1890',image:'https://openaccess-cdn.clevelandart.org/a.jpg',source:'https://www.clevelandart.org/art/123',width:20,height:30};
test('account stores only public artwork fields and rejects unsafe URLs',()=>{const result=cleanArtwork({...art,email:'private@example.test',vector:[1,2]});assert.equal(result.id,'123');assert.equal(result.email,undefined);assert.equal(result.vector,undefined);assert.equal(cleanArtwork({...art,id:'../bad'}),null);assert.equal(cleanArtwork({...art,image:'https://evil.example/a'}),null);});
test('artist IDs are normalized and cannot create arbitrary document paths',()=>{assert.equal(followId(' Claude Monet '),followId('claude monet'));assert.equal(followId('Unknown artist'),null);assert.ok(!followId('A/B').includes('/'));});

test('account accepts museum-qualified artwork identity without collisions or unsafe links',()=>{const chicago={...art,id:'aic_111436',image:'https://www.artic.edu/iiif/2/01234567-abcd-1234-abcd-0123456789ab/full/843,/0/default.jpg',source:'https://www.artic.edu/artworks/111436'};const met={...art,id:'met_435883',image:'https://images.metmuseum.org/CRDImages/ep/web-large/example.jpg',source:'https://www.metmuseum.org/art/collection/search/435883'};assert.equal(cleanArtwork(chicago).museum,'Art Institute of Chicago');assert.equal(cleanArtwork({...chicago,image:'https://yohaku-2964c.web.app/aic-111436.jpg'}).museum,'Art Institute of Chicago');assert.equal(cleanArtwork(met).museum,'The Metropolitan Museum of Art');assert.equal(cleanArtwork({...chicago,image:art.image}),null);assert.equal(cleanArtwork({...met,source:chicago.source}),null);assert.equal(cleanArtwork({...art,id:'museum_123'}),null);assert.equal(cleanArtwork(art).museum,'Cleveland Museum of Art');});

import {cleanAccountNegative,readAccountLess,accountPreferencesSession} from './account.mjs';
const neg=(id,at=Date.now())=>({id,at,title:'Red apples',artist:'Paul Cezanne',tags:['medium:oil']});
test('account-negative metadata is bounded and only accepts valid IDs and dates',()=>{
 const now=Date.now(),clean=cleanAccountNegative({...neg('met_435883',now),title:'a'.repeat(600),artist:'b'.repeat(300),tags:Array.from({length:30},(_,i)=>String(i).repeat(200)),image:'private',embedding:[1,2]},now);
 assert.deepEqual(Object.keys(clean).sort(),['artist','at','id','tags','title']);
 assert.equal(clean.title.length,500);assert.equal(clean.artist.length,200);assert.equal(clean.tags.length,12);
 assert.ok(clean.tags.every(t=>t.length<=120));assert.equal(cleanAccountNegative(neg('other_123',now),now),null);
 assert.equal(cleanAccountNegative(neg('123',now+1),now),null);
 assert.equal(cleanAccountNegative(neg('123',now-366*86400000),now),null);
 assert.equal(cleanAccountNegative(neg('123',now-.5),now),null);
});
test('account-negative snapshots are scoped to exact document IDs, valid recency, and 100 records',()=>{
 const now=Date.now(),doc=(id,value)=>({id,data:()=>value});
 const raw=[doc('met_1',neg('met_2',now)),doc('aic_1',neg('aic_1',now+600000)),doc('3',neg('3',now-400*86400000)),doc('4',neg('4',now+1200)),...Array.from({length:120},(_,i)=>doc(String(100+i),neg(String(100+i),now-i)))];
 const out=readAccountLess({docs:raw},now);
 assert.equal(Object.keys(out).length,100);
 assert.ok(!out.met_2&&!out.aic_1&&!out['3']);
 assert.equal(out['4'].at,now);assert.ok(!out['219']);
});

test('explicit login merges only missing guest negative records; passive login and account switch remain isolated',async()=>{
 const store=new Map(),events=[],writes=[],listeners=new Map(),errors=[],guest={likes:{},follows:{},less:{'aic_1':neg('aic_1'),'met_1':neg('met_1')}};
 const serverTime=()=>Date.now();
 store.set('users/A/less/aic_1',{...neg('aic_1'),title:'Existing account choice',updatedAt:serverTime()});
 store.set('users/B/less/88',{...neg('88'),updatedAt:serverTime()});
 const doc=(ref,...segments)=>typeof ref==='string'?ref+'/'+segments.join('/'):segments.join('/');
 const snapshot=q=>{
  const path=typeof q==='string'?q:q.path;
  let items=[...store].filter(([k])=>k.startsWith(path+'/')&&!k.slice(path.length+1).includes('/'));
  if(typeof q==='object')items=items.sort((a,b)=>b[1].updatedAt-a[1].updatedAt).slice(0,q.limit);
  return {docs:items.map(([key,value])=>({id:key.split('/').at(-1),data:()=>value}))};
 };
 const emit=ref=>{const path=ref.slice(0,ref.lastIndexOf('/'));for(const {q,cb} of listeners.values())if((typeof q==='string'?q:q.path)===path)cb(snapshot(q));};
 const set=(ref,value)=>{store.set(ref,value);writes.push(ref);emit(ref);};
 const fs={
  collection:(_db,...segments)=>segments.join('/'),doc,
  orderBy:()=>null,limit:n=>n,query:(path,_order,limit)=>({path,limit}),
  getDocs:async q=>snapshot(q),getDoc:async ref=>({exists:()=>store.has(ref)}),
  serverTimestamp:serverTime,setDoc:async(ref,value)=>set(ref,value),
  deleteDoc:async ref=>{store.delete(ref);writes.push(ref);emit(ref);},
  onSnapshot:(q,cb)=>{const key=Symbol();listeners.set(key,{q,cb});cb(snapshot(q));return()=>listeners.delete(key);},
  writeBatch:()=>{const ops=[];return {set:(ref,value)=>ops.push([ref,value]),commit:async()=>{for(const [ref,value] of ops)set(ref,value);}};}
 };
 let changeAuth,loginUID='A';
 const authSDK={
  onAuthStateChanged:(_a,cb)=>{changeAuth=cb;},
  signInWithPopup:async()=>changeAuth({uid:loginUID,displayName:loginUID}),
  signOut:async()=>changeAuth(null),
  GoogleAuthProvider:class {}
 };
 const auth={};
 const session=accountPreferencesSession({onState:s=>events.push({state:s.phase}),onData:(l,f,n)=>events.push({l,f,n}),guestData:()=>guest,onError:e=>errors.push(e)},{authSDK,fs,auth,db:{}});
 const data=()=>events.filter(e=>'n' in e).at(-1).n;
 await changeAuth({uid:'A',displayName:'A'}); // restored account: no migration
 assert.deepEqual(Object.keys(data()),['aic_1']);assert.ok(!store.has('users/A/less/met_1'));
 await session.signOut();assert.equal(data(),null);
 await session.signIn();
 assert.equal(data().aic_1.title,'Existing account choice');
 assert.ok(data().met_1);assert.ok(!writes.includes('users/A/less/aic_1'));
 await session.setLess(neg('met_435883'),true);
 assert.ok(data().met_435883);assert.ok(!guest.less.met_435883);
 await session.setLess({id:'met_435883'},false);assert.ok(!data().met_435883);
 await session.signOut();assert.equal(data(),null);
 await changeAuth({uid:'B',displayName:'B'}); // separate restored account
 assert.deepEqual(Object.keys(data()),['88']);assert.ok(!store.has('users/B/less/met_1'));assert.equal(errors.length,0);
});

import {recentLikes,readAccountLikes} from './account.mjs';
test('liked artwork order uses actual server times, not numeric IDs or document order',()=>{
 const doc=(id,ms)=>({id,data:options=>{assert.equal(options.serverTimestamps,'estimate');return {art:{...art,id},updatedAt:{toMillis:()=>ms}};}});
 const received=readAccountLikes({docs:[doc('2',200),doc('999',100),doc('1',300),doc('aic_1',400)]});
 assert.deepEqual(recentLikes(received).map(a=>a.id),['1','2','999']);
 assert.equal(received['1'].likedAt,300);
 assert.equal(cleanArtwork(received['1']).likedAt,undefined);
});
test('guest likes use local timestamps; legacy records remain after dated ones',()=>{
 const records={'999':{...art,id:'999',likedAt:10},'1':{...art,id:'1'},'2':{...art,id:'2',likedAt:50}};
 assert.deepEqual(recentLikes(records).map(a=>a.id),['2','999','1']);
});
