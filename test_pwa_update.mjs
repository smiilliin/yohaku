import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {createPwaUpdater} from './pwa-update.mjs';
function harness({first=false,online=true,fail=false,stalled=false}={}){
 const sw=new EventTarget();sw.controller=first?null:{name:'old'};
 let count=0,reloads=0,messages=0;
 const r={waiting:null,installing:null,async update(){count++;if(fail)throw Error('offline');}};
 sw.register=async(path,options)=>{assert.equal(path,'./sw.js');assert.equal(options.updateViaCache,'none');return r;};
 function switchTo(){sw.controller={name:'new'};sw.dispatchEvent(new Event('controllerchange'));}
 function pending(){r.waiting={postMessage(message){assert.equal(message.type,'YOH_AKU_ACTIVATE');messages++;if(!stalled){r.waiting=null;switchTo();}}};}
 const updater=createPwaUpdater(sw,{reload:()=>reloads++,online:()=>online,activationTimeout:20});
 return {sw,r,updater,pending,switchTo,stats:()=>({count,reloads,messages})};
}
test('background update check never reloads or activates a waiting worker',async()=>{
 const h=harness();h.pending();await h.updater.check();assert.deepEqual(h.stats(),{count:1,reloads:0,messages:0});
 assert.equal(await h.updater.refresh(),true);assert.deepEqual(h.stats(),{count:1,reloads:1,messages:1});
 assert.equal(await h.updater.refresh(),true);assert.equal(h.stats().reloads,1);
});
test('first installation controller claim does not reload',async()=>{
 const h=harness({first:true});await h.updater.check();h.switchTo();
 assert.equal(await h.updater.refresh(),false);assert.equal(h.stats().reloads,0);
});
test('another tab activation waits for a valid refresh before reloading',async()=>{
 const h=harness();await h.updater.check();h.switchTo();
 assert.equal(h.stats().reloads,0);assert.equal(await h.updater.refresh(()=>false),false);
 assert.equal(await h.updater.refresh(),true);assert.equal(h.stats().reloads,1);
});
test('failed update and offline conditions do not block normal refresh',async()=>{
 const fail=harness({fail:true});await fail.updater.check();assert.equal(await fail.updater.refresh(),false);
 const offline=harness({online:false});offline.pending();assert.equal(await offline.updater.refresh(),false);assert.equal(offline.stats().messages,0);
});
test('slow activation timeout returns to normal feed and later controller change waits for refresh',async()=>{
 const h=harness({stalled:true});await h.updater.check();h.pending();assert.equal(await h.updater.refresh(),false);
 h.switchTo();assert.equal(h.stats().reloads,0);assert.equal(await h.updater.refresh(),true);assert.equal(h.stats().reloads,1);
});
const worker=readFileSync(new URL('./sw.js',import.meta.url),'utf8');
function workerHarness(keys,{fail=false}={}){
 const handlers={},deleted=[],cached=[];let skips=0,claims=0;
 const self={location:{href:'https://yohaku.example/sw.js'},addEventListener:(name,handler)=>handlers[name]=handler,skipWaiting:async()=>skips++,clients:{claim:async()=>claims++}};
 const caches={keys:async()=>keys,open:async()=>({addAll:async reqs=>{if(fail)throw Error('incomplete shell');cached.push(...reqs);}}),delete:async k=>deleted.push(k)};
 vm.runInNewContext(worker,{self,caches,URL,Request,location:self.location,fetch:()=>{}});
 const trigger=(name,data)=>{let promise;handlers[name]({data,waitUntil:p=>{promise=p;}});return promise;};
 return {trigger,cached,deleted,stats:()=>({skips,claims})};
}
test('migration from legacy cache activates only after full fresh shell install',async()=>{
 const h=workerHarness(['yohaku-shell-v24','other-cache']);await h.trigger('install');
 assert.equal(h.stats().skips,1);assert.ok(h.cached.every(r=>r.cache==='reload'));
 assert.ok(h.cached.some(r=>r.url.endsWith('app.js?v=24')));assert.ok(h.cached.some(r=>r.url.endsWith('pwa-update.mjs?v=1')));
 await h.trigger('activate');assert.deepEqual(h.deleted,['yohaku-shell-v24']);assert.equal(h.stats().claims,1);
});
test('future install waits for explicit activation message; failed cache install does not activate',async()=>{
 const h=workerHarness(['yohaku-shell-v25']);await h.trigger('install');assert.equal(h.stats().skips,0);
 await h.trigger('message',{type:'YOH_AKU_ACTIVATE'});assert.equal(h.stats().skips,1);
 const bad=workerHarness(['yohaku-shell-v24'],{fail:true});await assert.rejects(bad.trigger('install'));assert.equal(bad.stats().skips,0);
});
test('page and Hosting exporter include the versioned update helper',()=>{
 const html=readFileSync(new URL('./index.html',import.meta.url),'utf8'),app=readFileSync(new URL('./app.js',import.meta.url),'utf8'),exporter=readFileSync(new URL('./export_hosting.py',import.meta.url),'utf8');
 assert.ok(html.includes('app.js?v=24'));assert.ok(app.includes('pwa-update.mjs?v=1'));assert.ok(exporter.includes("'pwa-update.mjs'"));
});
