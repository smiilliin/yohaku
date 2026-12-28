import http from 'node:http';
import {normalize} from './data.mjs';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {readFile,stat} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
const root=path.dirname(fileURLToPath(import.meta.url));
const port=Number(process.env.PORT||4173);
const host=process.env.HOST||'127.0.0.1';
const mime={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'application/javascript; charset=utf-8','.mjs':'application/javascript; charset=utf-8','.json':'application/json; charset=utf-8','.webmanifest':'application/manifest+json','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg'};
const cache=new Map(), ttl=60*60*1000;
let priorityTimes=[],priorityDone=new Set(); const run=promisify(execFile);let cloudBusy=false;const recommendationCache=new Map(),recommendationTTL=5*60*1000;
const server=http.createServer(async(req,res)=>{
  try{
    const url=new URL(req.url,'http://localhost');
    if(url.pathname==='/api/user-config'&&req.method==='GET'){
      try{const config=JSON.parse(await readFile(path.join(root,'firebase.user-config.json'),'utf8'));if(!config.projectId||config.projectId==='yohaku-2964c'||!config.apiKey||!config.authDomain||!config.appId)throw Error('bad config');const safe=Object.fromEntries(['apiKey','authDomain','projectId','appId','messagingSenderId','storageBucket','appCheckSiteKey'].filter(k=>typeof config[k]==='string').map(k=>[k,config[k]]));res.writeHead(200,{'Content-Type':mime['.json'],'Cache-Control':'no-store'});return res.end(JSON.stringify(safe));}catch{res.writeHead(404);return res.end();}
    }
    if(url.pathname==='/api/priority'&&req.method==='POST'){
      if(!process.env.YOHAKU_FIREBASE_PROJECT||!process.env.YOHAKU_FIRESTORE_PYTHON){res.writeHead(404);return res.end();}
      if(!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress)||req.headers.origin!=='http://'+req.headers.host){res.writeHead(403);return res.end();}
      const id=url.searchParams.get('id')||'';if(!/^\d{1,20}$/.test(id)){res.writeHead(400);return res.end();}
      if(priorityDone.has(id)){res.writeHead(200,{'Content-Type':mime['.json']});return res.end('{"status":"known"}');}
      priorityTimes=priorityTimes.filter(t=>Date.now()-t<60000);if(priorityTimes.length>=12){res.writeHead(429);return res.end();}priorityTimes.push(Date.now());
      const {stdout}=await run(process.env.YOHAKU_FIRESTORE_PYTHON,['-B',path.join(root,'firestore_priority.py'),id],{timeout:20000,maxBuffer:65536,windowsHide:true});const data=JSON.parse(stdout);if(priorityDone.size>=1000)priorityDone.clear();priorityDone.add(id);res.writeHead(200,{'Content-Type':mime['.json']});return res.end(JSON.stringify(data));
    }
    if(req.method!=='GET'&&req.method!=='HEAD'){res.writeHead(405);return res.end();}
    if(url.pathname==='/api/recommendations'){
      if(!process.env.YOHAKU_FIREBASE_PROJECT||!process.env.YOHAKU_FIRESTORE_PYTHON){res.writeHead(404);return res.end();}

      const likes=url.searchParams.getAll('like').filter(x=>/^(?:(?:aic|met)_)?\d{1,20}$/.test(x)).slice(0,6);
      const artists=url.searchParams.getAll('artist').filter(x=>x.length>0&&x.length<=160).slice(0,3);
      const cloudKey=JSON.stringify([likes.slice().sort(),artists.slice().sort()]);
      const cached=recommendationCache.get(cloudKey);
      if(cached&&Date.now()-cached.time<recommendationTTL){res.writeHead(200,{'Content-Type':mime['.json'],'Cache-Control':'no-store'});return res.end(cached.data);}
      if(cloudBusy){res.writeHead(429);return res.end();}
      cloudBusy=true;
      try{
        const {stdout}=await run(process.env.YOHAKU_FIRESTORE_PYTHON,['-B',path.join(root,'firestore_candidates.py'),'--likes',JSON.stringify(likes),'--artists',JSON.stringify(artists)],{timeout:20000,maxBuffer:8*1024*1024,windowsHide:true});
        const data=JSON.parse(stdout), serialized=JSON.stringify(data);
        if(recommendationCache.size>=5)recommendationCache.delete(recommendationCache.keys().next().value);
        recommendationCache.set(cloudKey,{time:Date.now(),data:serialized});
        res.writeHead(200,{'Content-Type':mime['.json'],'Cache-Control':'no-store'});return res.end(JSON.stringify(data));
      }finally{cloudBusy=false;}
    }
    if(url.pathname==='/api/artists'){
      const name=(url.searchParams.get('name')||'').trim();if(name.length<2||name.length>160){res.writeHead(400);return res.end('invalid artist name');}
      const key='artists:'+name.toLowerCase();if(cache.has(key)&&Date.now()-cache.get(key).time<ttl){res.writeHead(200,{'Content-Type':mime['.json']});return res.end(cache.get(key).data);}
      const u=new URL('https://openaccess-api.clevelandart.org/api/creators/');u.searchParams.set('name',name);u.searchParams.set('limit','30');
      const upstream=await fetch(u,{signal:AbortSignal.timeout(12000),headers:{Accept:'application/json','User-Agent':'Yohaku/0.1 prototype'}});
      if(!upstream.ok)throw Error('museum unavailable');const json=await upstream.json();
      const data=JSON.stringify({data:(json.data||[]).filter(x=>x.name).map(x=>({id:x.id,name:x.name,nationality:x.nationality,birth_year:x.birth_year,death_year:x.death_year}))});if(cache.size>=100)cache.delete(cache.keys().next().value);cache.set(key,{data,time:Date.now()});res.writeHead(200,{'Content-Type':mime['.json']});return res.end(data);
    }
    if(url.pathname==='/api/paintings'){
      const skip=Number(url.searchParams.get('skip')||0),limit=Number(url.searchParams.get('limit')||24);
      if(!Number.isInteger(skip)||skip<0||skip>50000||!Number.isInteger(limit)||limit<1||limit>48){res.writeHead(400);return res.end('invalid pagination');}
      const artist=(url.searchParams.get('artist')||'').trim(),kind=url.searchParams.get('kind')||(artist?'all':'painting');
      if(artist.length>160||!['painting','woodblock','all'].includes(kind)){res.writeHead(400);return res.end('invalid filters');}
      const key='art:'+kind+':'+skip+':'+limit+':'+artist;
      if(cache.has(key)&&Date.now()-cache.get(key).time<ttl){res.writeHead(200,{'Content-Type':mime['.json']});return res.end(cache.get(key).data);}
      async function page(type,offset,count){
       const u=new URL('https://openaccess-api.clevelandart.org/api/artworks/');
       for(const [k,v] of Object.entries({cc0:1,has_image:1,type:type==='painting'?'Painting':'Print',skip:offset,limit:Math.max(1,count)}))u.searchParams.set(k,v);
       if(type==='woodblock'){u.searchParams.set('department','Japanese Art');u.searchParams.set('technique','woodblock');}
       if(artist)u.searchParams.set('artists',artist);
       const upstream=await fetch(u,{signal:AbortSignal.timeout(12000),headers:{Accept:'application/json','User-Agent':'Yohaku/0.1 prototype'}});
       if(!upstream.ok)throw Error('museum unavailable');
       return upstream.json();
      }
      let raw,total;
      if(kind==='all'){
       const a=await page('painting',skip,limit),n=Number(a.info.total)||0;
       const slice=skip<n?a.data:[], remaining=limit-slice.length;
       const b=await page('woodblock',Math.max(0,skip-n),remaining);
       raw=[...slice,...(remaining>0?b.data.slice(0,remaining):[])];total=n+(Number(b.info.total)||0);
      }else{const j=await page(kind,skip,limit);raw=j.data;total=Number(j.info.total)||0;}
      const data=JSON.stringify({info:{total},data:raw.filter(normalize).map(x=>({id:x.id,title:x.title,creation_date:x.creation_date,creators:x.creators?.map(c=>({name:c.name,role:c.role})),images:{web:x.images?.web},url:x.url,share_license_status:x.share_license_status,type:x.type,department:x.department,technique:x.technique,culture:x.culture}))});
      if(cache.size>=100)cache.delete(cache.keys().next().value);cache.set(key,{data,time:Date.now()});
      res.writeHead(200,{'Content-Type':mime['.json']});return res.end(data);
    }
    let rel=decodeURIComponent(url.pathname).replace(/^\/+/, '')||'index.html';
    const allowed=new Set(['index.html','styles.css','app.js','data.mjs','gestures.mjs','recommendation.mjs','account.mjs','navigation.mjs','view-history.mjs','runtime.mjs','hosting-catalog.mjs','museum-extra.mjs','artwork-search.mjs','aic-111436.jpg','embeddings.json','seed.json','print-seed.json','manifest.webmanifest','icon.svg','icon-192.png','icon-512.png','icon-180.png','sw.js']);
    const catalog=/^catalog\/(?:manifest\.json|shard-[0-9a-f]{2}-[0-9a-f]{16}\.json|search-[0-9a-f]{16}\.json)$/.test(rel);
    if(catalog)rel='hosting-public/'+rel;
    if(!catalog&&!allowed.has(rel)){res.writeHead(404);return res.end('Not found');}
    let body;try{body=await readFile(path.join(root,rel));}catch(e){if(e.code==='ENOENT'){res.writeHead(404);return res.end('Not found');}throw e;}
    res.writeHead(200,{'Content-Type':mime[path.extname(rel)]||'application/octet-stream','Cache-Control':'no-cache'});res.end(req.method==='HEAD'?undefined:body);
  }catch{res.writeHead(502,{'Content-Type':'application/json'});res.end(JSON.stringify({error:'Temporarily unavailable'}));}
});
server.listen(port,host,()=>console.log('Yohaku: http://'+host+':'+port));