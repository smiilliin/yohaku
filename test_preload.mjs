import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
const s=readFileSync(new URL('./app.js',import.meta.url),'utf8');
const block=s.slice(s.indexOf('const discoverImageLoaders='),s.indexOf('function card(art,'));
function harness(){
 let pos=0;const requests=[],cancels=[],active=new Set(),nodes=Array.from({length:20},(_,i)=>({i,isConnected:true,classList:{contains:n=>n==='card'},getBoundingClientRect:()=>({top:(i-pos)*600,height:600})}));
 const sandbox={tab:'discover',refreshing:false,restoringView:false,document:{hidden:false},navigator:{onLine:true},feed:{children:nodes,firstElementChild:nodes[0]},main:{getBoundingClientRect:()=>({top:0})}};
 const context=vm.createContext(sandbox);vm.runInContext(block+';globalThis.loaders=discoverImageLoaders;globalThis.active=discoverImageActive;globalThis.run=preloadDiscoverImages;',context);
 for(const n of nodes){let finished=false;context.loaders.set(n,{start(priority){if(finished)return;if(!context.active.has(n)){context.active.add(n);requests.push([n.i,priority]);}},pause(){context.active.delete(n);cancels.push(n.i);},done(){finished=true;context.active.delete(n);}})}
 return {run:context.run,requests,cancels,active:context.active,nodes,context,move:n=>{pos=n},complete(i){context.loaders.get(nodes[i]).done();}};
}
test('visible first and bounded forward prefetch',()=>{const h=harness();h.run();assert.deepEqual(h.requests,[[0,'high'],[1,'low'],[2,'low'],[3,'low']]);h.complete(1);h.run();assert.deepEqual(h.requests.at(-1),[4,'low']);assert.equal(h.active.size,4);});
test('fast scrolling prioritizes new artwork and abandons distant ones',()=>{const h=harness();h.run();h.move(10);h.run();assert.equal(h.cancels.length,4);assert.deepEqual(h.requests.slice(4),[[10,'high'],[11,'low'],[12,'low'],[13,'low']]);assert.equal(h.active.size,4);});
test('hidden or non-discover pauses new prefetch; offline only visible',()=>{const h=harness();h.context.document.hidden=true;h.run();assert.equal(h.requests.length,0);h.context.document.hidden=false;h.context.navigator.onLine=false;h.run();assert.deepEqual(h.requests,[[0,'high']]);});
