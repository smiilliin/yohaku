// Keyword search uses only public artwork metadata, no user records or embedding payloads.
import {normalize,unique} from './data.mjs';
import {museumPage} from './hosting-catalog.mjs';
import {artistQuery} from './recommendation.mjs';
const MAX_BYTES=12*1024*1024;
const aliases={
 '\uc0ac\uacfc':['apple'],'\ubc30':['pear','boat'],'\ubc14\uad6c\ub2c8':['basket'],'\uacfc\uc77c':['fruit'],'\uaf43':['flower'],'\ud574\ubc14\ub77c\uae30':['sunflower'],'\uc7a5\ubbf8':['rose'],'\uc218\ub828':['water lily','water lilies'],'\ud2a4\ub9bd':['tulip'],
 '\uc815\ubb3c':['still life'],'\ud48d\uacbd':['landscape','scenery'],'\ubc14\ub2e4':['sea','ocean','seascape'],'\uc0b0':['mountain'],'\uac15':['river'],'\uc22f':['forest','woodland'],'\uc232':['forest','woodland'],'\ub098\ubb34':['tree'],'\ud558\ub298':['sky'],'\ub208':['snow'],'\uaca8\uc6b8':['winter'],'\ubd04':['spring'],'\uc5ec\ub984':['summer'],'\uac00\uc744':['autumn','fall'],
 '\uace0\uc591\uc774':['cat'],'\uac1c':['dog'],'\ub9d0':['horse'],'\uc0c8':['bird'],'\ub3d9\ubb3c':['animal'],'\ucd08\uc0c1\ud654':['portrait'],'\uc790\ud654\uc0c1':['self portrait'],'\uc5ec\uc131':['woman','women','female'],'\ub0a8\uc131':['man','men','male'],'\uc544\uc774':['child','children'],'\ubaa9\ud310\ud654':['woodblock'],'\uc6b0\ud0a4\uc694\uc5d0':['ukiyo e','woodblock'],'\uadf8\ub9bc':['painting'],
 '\uc778\ub3c4':['india','indian'],'\ubd88\uad50':['buddha','buddhist','buddhism'],'\ud2f0\ubca0\ud2b8':['tibet','tibetan'],'\uc77c\ubcf8':['japan','japanese'],'\uc911\uad6d':['china','chinese'],'\ud55c\uad6d':['korea','korean'],'\ud504\ub791\uc2a4':['france','french'],'\uc774\ud0c8\ub9ac\uc544':['italy','italian'],'\uc720\ud654':['oil'],'\uc218\ucc44\ud654':['watercolor','watercolour']
};
export const searchText=value=>String(value??'').normalize('NFKD').replace(/\p{Diacritic}/gu,'').normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
function words(value){return searchText(value).split(/\s+/).filter(Boolean);}
function singular(word){if(word.length>4&&word.endsWith('ies'))return word.slice(0,-3)+'y';if(word.length>3&&word.endsWith('s')&&!word.endsWith('ss'))return word.slice(0,-1);return word;}
export function keywordGroups(query){
 return words(String(query).slice(0,120)).map(w=>[...new Set((aliases[w]||[artistQuery(w)]).map(searchText).filter(Boolean))]).filter(g=>g.length).slice(0,12);
}
export function remoteKeyword(query){return keywordGroups(query).map(group=>group[0]).join(' ').slice(0,120);}
function matchesField(field,query){
 if(!field||!query)return false;
 const tokens=words(field),needle=words(query);
 // Exact tokens, simple regular plurals and prefix for the last incomplete word.
 const hit=(token,w)=>singular(token)===singular(w)||(w.length>=5&&token.startsWith(w));
 if(!needle.length)return false;
 return tokens.some((_,i)=>needle.every((w,j)=>tokens[i+j]&&hit(tokens[i+j],w)));
}
function metadata(art){const m=art.sourceMetadata||{};return [art.kind,art.museum,art.date,...(art.tags||[]),...Object.values(m).flatMap(v=>Array.isArray(v)?v.map(String):typeof v==='string'||typeof v==='number'?[String(v)]:[])].join(' ');}
export function rankKeyword(arts,query,limit=Infinity){
 const groups=keywordGroups(query);if(!groups.length)return [];
 const phrase=groups.map(g=>g[0]).join(' '),results=[];
 for(const art of unique(arts)){
  if(!art?.id||!art.image)continue;
  const title=searchText(art.title),artist=searchText(art.artist),meta=searchText(metadata(art));
  let score=0,all=true;
  for(const options of groups){
   let best=0;
   for(const q of options)best=Math.max(best,matchesField(title,q)?5:0,matchesField(artist,q)?4:0,matchesField(meta,q)?2:0);
   if(!best){all=false;break;}score+=best;
  }
  if(all)results.push({art,score:score+(title===phrase?8:matchesField(title,phrase)?3:0)});
 }
 return results.sort((a,b)=>b.score-a.score||String(a.art.title).localeCompare(String(b.art.title))||String(a.art.id).localeCompare(String(b.art.id))).slice(0,limit).map(x=>x.art);
}
let indexPromise,indexAt=0,indexCache;
async function json(url,maxBytes,fetcher=fetch){
 const response=await fetcher(url,{signal:AbortSignal.timeout(15000),headers:{Accept:'application/json'}});
 if(!response.ok||Number(response.headers.get('Content-Length'))>maxBytes)throw Error('search index unavailable');
 if(!response.body)return response.json();
 const reader=response.body.getReader(),parts=[];let size=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>maxBytes){await reader.cancel();throw Error('search index too large');}parts.push(value);}}
 finally{reader.releaseLock();}
 const bytes=new Uint8Array(size);let cursor=0;for(const part of parts){bytes.set(part,cursor);cursor+=part.byteLength;}
 return JSON.parse(new TextDecoder().decode(bytes));
}
export async function catalogSearchIndex(fetcher=fetch){
 if(indexCache&&Date.now()-indexAt<300000)return indexCache;
 if(!indexPromise)indexPromise=json('./catalog/manifest.json',2*1024*1024,fetcher).then(async m=>{
  if(m.version!==1||!/^search-[0-9a-f]{16}\.json$/.test(m.searchFile))throw Error('search index unavailable');
  const p=await json('./catalog/'+m.searchFile,MAX_BYTES,fetcher);
  if(p.version!==1||!Array.isArray(p.items)||p.items.length!==m.count)throw Error('invalid search index');
  indexCache=unique(p.items.map(normalize).filter(Boolean));indexAt=Date.now();return indexCache;
 }).catch(e=>{if(indexCache)return indexCache;throw e;}).finally(()=>{indexPromise=null;});
 return indexPromise;
}
export async function searchMuseum(query,offsets={painting:0,woodblock:0},signal){
 const q=remoteKeyword(query);if(q.length<2)return {arts:[],offsets,hasMore:false,partial:false};
 const kinds=['painting','woodblock'].filter(k=>Number.isInteger(offsets[k])&&offsets[k]>=0&&offsets[k]<=1000);
 const results=await Promise.allSettled(kinds.map(kind=>museumPage(offsets[kind],24,undefined,{kind,q,signal})));
 if(signal?.aborted)throw new DOMException('aborted','AbortError');
 if(kinds.length&&results.every(r=>r.status==='rejected'))throw results[0].reason;
 const next={...offsets},arts=[];let partial=false;
 results.forEach((r,i)=>{
  const k=kinds[i],skip=offsets[k];
  if(r.status==='rejected'){partial=true;return;}
  arts.push(...r.value.arts);
  const total=Number(r.value.info?.total)||0;
  next[k]=skip+24<Math.min(1000,total)?skip+24:null;
 });
 return {arts:unique(arts),offsets:next,hasMore:Object.values(next).some(v=>Number.isInteger(v)),partial};
}
