import test from 'node:test';import assert from 'node:assert/strict';
import {cleanArtwork,followId} from './account.mjs';
const art={id:'123',title:'Untitled',artist:'Claude Monet',date:'1890',image:'https://openaccess-cdn.clevelandart.org/a.jpg',source:'https://www.clevelandart.org/art/123',width:20,height:30};
test('account stores only public artwork fields and rejects unsafe URLs',()=>{const result=cleanArtwork({...art,email:'private@example.test',vector:[1,2]});assert.equal(result.id,'123');assert.equal(result.email,undefined);assert.equal(result.vector,undefined);assert.equal(cleanArtwork({...art,id:'../bad'}),null);assert.equal(cleanArtwork({...art,image:'https://evil.example/a'}),null);});
test('artist IDs are normalized and cannot create arbitrary document paths',()=>{assert.equal(followId(' Claude Monet '),followId('claude monet'));assert.equal(followId('Unknown artist'),null);assert.ok(!followId('A/B').includes('/'));});
