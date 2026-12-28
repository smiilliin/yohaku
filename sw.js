const CACHE='yohaku-shell-v21';const SHELL=['./','./index.html','./styles.css?v=18','./app.js?v=20','./data.mjs','./gestures.mjs','./recommendation.mjs','./account.mjs?v=17','./navigation.mjs','./view-history.mjs','./runtime.mjs','./hosting-catalog.mjs','./museum-extra.mjs','./artwork-search.mjs?v=18','./seed.json','./print-seed.json','./manifest.webmanifest','./icon.svg','./icon-192.png','./icon-512.png','./icon-180.png'];// A versioned shell is available immediately on slow networks. New versions
// install together; live catalog and search remain governed by HTTP caching.
const shellURLs=new Set(SHELL.map(path=>new URL(path,self.location.href).href));
self.addEventListener('install',e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(SHELL))));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('yohaku-shell-')&&k!==CACHE).map(k=>caches.delete(k))))));
self.addEventListener('fetch',e=>{
 const u=new URL(e.request.url);
 if(e.request.method!=='GET'||u.origin!==location.origin||u.pathname.startsWith('/api/'))return;
 const route=e.request.mode==='navigate'&&u.pathname===new URL('./',self.location.href).pathname?new URL('./',self.location.href).href:u.href;
 if(shellURLs.has(route)){e.respondWith(caches.open(CACHE).then(async c=>(await c.match(route))||fetch(e.request)));return;}
 e.respondWith(fetch(e.request).catch(()=>caches.match(e.request)));
});
