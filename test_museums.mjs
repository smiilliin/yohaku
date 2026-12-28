import test from 'node:test';
import assert from 'node:assert/strict';
import {normalize,artworkURLs} from './data.mjs';
import {extraArtists,extraArtistPage} from './museum-extra.mjs';
const basket={id:'aic_111436',title:'The Basket of Apples',creators:[{name:'Paul Cezanne',role:'artist'}],type:'Painting',share_license_status:'CC0',url:'https://www.artic.edu/artworks/111436',images:{web:{url:'https://yohaku-2964c.web.app/aic-111436.jpg'}}};
const met={id:'met_435883',title:'Still Life with Apples and Pears',creators:[{name:'Paul Cezanne',role:'artist'}],type:'Painting',share_license_status:'CC0',url:'https://www.metmuseum.org/art/collection/search/435883',images:{web:{url:'https://images.metmuseum.org/CRDImages/ep/web-large/DP-14936-049.jpg'}}};
test('new museum records retain exact source identity, rights, and allowlisted URLs',()=>{
 assert.equal(normalize(basket).museum,'Art Institute of Chicago');
 assert.equal(normalize(met).museum,'The Metropolitan Museum of Art');
 assert.equal(artworkURLs(met.id,met.images.web.url.replace('images.','images2.'),met.url).museum,'The Metropolitan Museum of Art');
 assert.equal(normalize({...basket,id:'aic_2'}),null);
 assert.equal(normalize({...met,share_license_status:'private'}),null);
 assert.equal(artworkURLs('met_435883',met.images.web.url,'https://www.metmuseum.org/art/collection/search/435884'),null);
 assert.equal(artworkURLs('aic_111436','https://yohaku-2964c.web.app/user-config.json',basket.url),null);
});
test('catalog artist search finds additional museum works despite accents, without duplicate IDs',async()=>{
 const original=globalThis.fetch;
 const shard='shard-a0-0123456789abcdef.json';
 globalThis.fetch=async url=>new Response(JSON.stringify(String(url).endsWith('manifest.json')?{version:1,extraArtistNames:{'paul cezanne':'Paul Cezanne'},shards:[{file:shard,ids:[basket.id,met.id],artists:['paul cezanne']}]}:{items:[{art:basket},{art:met},{art:basket}]}));
 try{
  assert.deepEqual(await extraArtists('C\u00e9zanne'),[{name:'Paul Cezanne'}]);
  assert.deepEqual((await extraArtistPage('Paul C\u00e9zanne')).map(a=>a.id),[basket.id,met.id]);
 }finally{globalThis.fetch=original;}
});
