const CACHE='yohaku-shell-v25';const SHELL=['./','./index.html','./styles.css?v=18','./app.js?v=24','./pwa-update.mjs?v=1','./data.mjs','./gestures.mjs','./recommendation.mjs','./account.mjs?v=18','./navigation.mjs','./view-history.mjs','./runtime.mjs','./hosting-catalog.mjs','./museum-extra.mjs','./artwork-search.mjs?v=18','./seed.json','./print-seed.json','./manifest.webmanifest','./icon.svg','./icon-192.png','./icon-512.png','./icon-180.png'];// A versioned shell is available immediately on slow networks. New versions
// install together; live catalog and search remain governed by HTTP caching.
const shellURLs=new Set(SHELL.map(path=>new URL(path,self.location.href).href));
self.addEventListener('install',e=>e.waitUntil((async()=>{
 const old=await caches.keys();
 const cache=await caches.open(CACHE);
 // Install the complete fresh shell atomically before activation.
 await cache.addAll(SHELL.map(path=>new Request(new URL(path,self.location.href),{cache:'reload'})));
 // Migration only: older releases do not understand the activate message.
 // Claim their pages without forcibly reloading mid-view; next real launch
 // gets the new shell. Later releases wait for the explicit refresh message.
 if(old.some(key=>{const m=/^yohaku-shell-v(\d+)$/.exec(key);return m&&Number(m[1])<25;}))await self.skipWaiting();
})()));
self.addEventListener('message',e=>{
 if(e.data?.type==='YOH_AKU_ACTIVATE')e.waitUntil(self.skipWaiting());
});
self.addEventListener('activate',e=>e.waitUntil((async()=>{
 const keys=await caches.keys();
 await Promise.all(keys.filter(k=>k.startsWith('yohaku-shell-')&&k!==CACHE).map(k=>caches.delete(k)));
 await self.clients.claim();
})()));
self.addEventListener('fetch',e=>{
 const u=new URL(e.request.url);
 if(e.request.method!=='GET'||u.origin!==location.origin||u.pathname.startsWith('/api/'))return;
 const route=e.request.mode==='navigate'&&u.pathname===new URL('./',self.location.href).pathname?new URL('./',self.location.href).href:u.href;
 if(shellURLs.has(route)){e.respondWith(caches.open(CACHE).then(async c=>(await c.match(route))||fetch(e.request)));return;}
 e.respondWith(fetch(e.request).catch(()=>caches.match(e.request)));
});
