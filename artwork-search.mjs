// Keyword search uses only public artwork metadata, no user records or embedding payloads.
import {normalize,unique} from './data.mjs';
import {museumPage} from './hosting-catalog.mjs';
import {artistQuery} from './recommendation.mjs';
const MAX_BYTES=12*1024*1024;
const aliases={
 '\uc0ac\uacfc':['apple'],'\ubc30':['pear','boat'],'\ubc14\uad6c\ub2c8':['basket'],'\uacfc\uc77c':['fruit'],'\uaf43':['flower'],'\ud574\ubc14\ub77c\uae30':['sunflower'],'\uc7a5\ubbf8':['rose'],'\uc218\ub828':['water lily','water lilies'],'\ud2a4\ub9bd':['tulip'],
 '\uc815\ubb3c':['still life'],'\ud48d\uacbd':['landscape','scenery','seascape','woods','woodland','forest','mountain','mount','river','valley','meadow','brook','coast','cliff','tide','countryside','garden','field'],'\ubc14\ub2e4':['sea','ocean','seascape'],'\uc0b0':['mountain'],'\uac15':['river'],'\uc22f':['forest','woodland'],'\uc232':['forest','woodland'],'\ub098\ubb34':['tree'],'\ud558\ub298':['sky'],'\ub208':['snow'],'\uaca8\uc6b8':['winter'],'\ubd04':['spring'],'\uc5ec\ub984':['summer'],'\uac00\uc744':['autumn','fall'],
 '\uace0\uc591\uc774':['cat'],'\uac1c':['dog'],'\ub9d0':['horse'],'\uc0c8':['bird'],'\ub3d9\ubb3c':['animal'],'\ucd08\uc0c1\ud654':['portrait'],'\uc790\ud654\uc0c1':['self portrait'],'\uc5ec\uc131':['woman','women','female'],'\ub0a8\uc131':['man','men','male'],'\uc544\uc774':['child','children'],'\ubaa9\ud310\ud654':['woodblock'],'\uc6b0\ud0a4\uc694\uc5d0':['ukiyo e','woodblock'],'\uadf8\ub9bc':['painting'],
 '\uc778\ub3c4':['india','indian'],'\ubd88\uad50':['buddha','buddhist','buddhism'],'\ud2f0\ubca0\ud2b8':['tibet','tibetan'],'\uc77c\ubcf8':['japan','japanese'],'\uc911\uad6d':['china','chinese'],'\ud55c\uad6d':['korea','korean'],'\ud504\ub791\uc2a4':['france','french'],'\uc774\ud0c8\ub9ac\uc544':['italy','italian'],'\uc720\ud654':['oil'],'\uc218\ucc44\ud654':['watercolor','watercolour']
};
// Keep equivalent Korean and English landscape queries on the same title-keyword expansion.
aliases.landscape=aliases["\ud48d\uacbd"];
export const searchText=value=>String(value??'').normalize('NFKD').replace(/\p{Diacritic}/gu,'').normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
function words(value){return searchText(value).split(/\s+/).filter(Boolean);}
function singular(word){if(word.length>4&&word.endsWith('ies'))return word.slice(0,-3)+'y';if(word.length>3&&word.endsWith('s')&&!word.endsWith('ss'))return word.slice(0,-1);return word;}
// Curated artist associations are search hints, not a claim that every artwork by
// an artist belongs to the movement. No data is written back to museum metadata.
// References identify artists in each group; spellings are folded, not fuzzy matched.
const movements=[
 {id:'post impressionism',aliases:['postimpressionism','post impressionist','postimpressionist','\ud6c4\uae30\uc778\uc0c1\uc8fc\uc758','\ud6c4\uae30 \uc778\uc0c1\uc8fc\uc758','\ud6c4\uae30\uc778\uc0c1\ud30c','\ud6c4\uae30 \uc778\uc0c1\ud30c'],artists:['Paul Cezanne','Vincent van Gogh','Paul Gauguin','Georges Seurat'],reference:'https://www.metmuseum.org/ko/essays/post-impressionism'},
 {id:'neo impressionism',aliases:['neoimpressionism','neo impressionist','neoimpressionist','\uc2e0\uc778\uc0c1\uc8fc\uc758','\uc2e0 \uc778\uc0c1\uc8fc\uc758','\uc2e0\uc778\uc0c1\ud30c','\uc2e0 \uc778\uc0c1\ud30c'],artists:['Georges Seurat','Paul Signac','Camille Pissarro','Lucien Pissarro','Henri Edmond Cross','Theo van Rysselberghe'],reference:'https://www.metmuseum.org/essays/georges-seurat-1859-1891-and-neo-impressionism'},
 {id:'impressionism',aliases:['impressionist','impressionists','\uc778\uc0c1\uc8fc\uc758','\uc778\uc0c1 \uc8fc\uc758','\uc778\uc0c1\ud30c','\uc778\uc0c1 \ud30c'],artists:['Claude Monet','Edgar Degas','Pierre Auguste Renoir','Auguste Renoir','Berthe Morisot','Alfred Sisley','Camille Pissarro','Gustave Caillebotte','Mary Cassatt','Armand Guillaumin','Frederic Bazille'],reference:'https://www.metmuseum.org/zh/essays/impressionism-art-and-modernity'},
 {id:'rococo',aliases:['\ub85c\ucf54\ucf54','\ub85c\ucf54\ucf54 \ubbf8\uc220'],artists:['Francois Boucher','Antoine Watteau','Jean Honoré Fragonard','Nicolas Lancret'],reference:'https://www.metmuseum.org/pt/essays/jean-honore-fragonard',additionalReference:'https://www.clevelandart.org/art/1974.94'},
 {id:'romanticism',aliases:['romantic art','\ub0ad\ub9cc\uc8fc\uc758','\ub0ad\ub9cc \uc8fc\uc758','\ub0ad\ub9cc\ud30c'],artists:['Eugene Delacroix','Joseph Mallord William Turner','J M W Turner','Theodore Gericault','John Constable','Richard Parkes Bonington'],reference:'https://www.metmuseum.org/fr/essays/romanticism',additionalReference:'https://www.metmuseum.org/exhibitions/listings/2003/british-and-french-painting/photo-gallery'},
 {id:'realism',aliases:['realist','realists','\uc0ac\uc2e4\uc8fc\uc758','\uc0ac\uc2e4 \uc8fc\uc758','\uc0ac\uc2e4\ud30c'],artists:['Gustave Courbet','Jean Francois Millet','Honore Daumier'],reference:'https://www.metmuseum.org/essays/nineteenth-century-french-realism'},
 {id:'baroque',aliases:['\ubc14\ub85c\ud06c','\ubc14\ub85c\ud06c \ubbf8\uc220'],artists:['Caravaggio','Michelangelo Merisi da Caravaggio','Peter Paul Rubens','Anthony van Dyck','Annibale Carracci','Pietro da Cortona','Andrea Sacchi'],reference:'https://www.metmuseum.org/fr/essays/baroque-rome',additionalReference:'https://www.metmuseum.org/toah/ht/09/euwl.html'},
 {id:'renaissance',aliases:['\ub974\ub124\uc0c1\uc2a4','\ub974\ub124\uc0c1\uc2a4 \ubbf8\uc220'],artists:['Fra Filippo Lippi','Filippino Lippi','Sandro Botticelli','Masaccio','Fra Carnevale','Paolo Veronese','Titian','Tintoretto','Giovanni Bellini','Andrea Mantegna','Albrecht Durer','Lorenzo Lotto','Raphael','Michelangelo'],reference:'https://artistproject.metmuseum.org/toah/ht/08/eustn.html',additionalReference:'https://resources.metmuseum.org/resources/metpublications/pdf/Italian_Paintings_A_Catalogue_of_the_Collection_of_The_Metropolitan_Museum_of_Art_Vol_2_Venetian_School.pdf'},
 {id:'neoclassicism',aliases:['neo classicism','neoclassical','neo classical','\uc2e0\uace0\uc804\uc8fc\uc758','\uc2e0\uace0\uc804 \uc8fc\uc758','\uc2e0\uace0\uc804\ud30c'],artists:['Jacques Louis David','Jean Auguste Dominique Ingres','Charles Meynier'],reference:'https://www.metmuseum.org/ko/essays/the-legacy-of-jacques-louis-david-1748-1825',additionalReference:'https://www.clevelandart.org/articles/acquisition-highlights-2014'},
 {id:'barbizon school',aliases:['barbizon','\ubc14\ub974\ube44\uc885\ud30c','\ubc14\ub974\ube44\uc885 \ud30c','\ubc14\ub974\ube44\uc885'],artists:['Camille Corot','Jean Baptiste Camille Corot','Charles Francois Daubigny','Theodore Rousseau','Jean Francois Millet','Narcisse Virgile Diaz de la Pena','Jules Dupre','Henri Harpignies','Constant Troyon'],reference:'https://www.metmuseum.org/ru/essays/the-barbizon-school-french-painters-of-nature'},
 {id:'hudson river school',aliases:['\ud5c8\ub4dc\uc2a8\uac15\ud30c','\ud5c8\ub4dc\uc2a8 \uac15\ud30c','\ud5c8\ub4dc\uc2a8\uac15 \ud30c'],artists:['Thomas Cole','Frederic Edwin Church','Asher Brown Durand','Jasper Francis Cropsey','Jasper F Cropsey','Sanford Robinson Gifford','John Frederick Kensett','Martin Johnson Heade','Worthington Whittredge','Jervis McEntee'],reference:'https://www.metmuseum.org/essays/the-hudson-river-school'},
 {id:'nabis',aliases:['les nabis','\ub098\ube44\ud30c','\ub098\ube44 \ud30c'],artists:['Edouard Vuillard','Pierre Bonnard','Maurice Denis','Paul Serusier','Ker Xavier Roussel','Paul Ranson'],reference:'https://www.metmuseum.org/ko/toah/ht/10/euwf'},
 {id:'fauvism',aliases:['fauvist','fauves','\uc57c\uc218\uc8fc\uc758','\uc57c\uc218 \uc8fc\uc758','\uc57c\uc218\ud30c'],artists:['Henri Matisse','Andre Derain','Maurice de Vlaminck'],reference:'https://www.metmuseum.org/ko/essays/fauvism'},
 {id:'symbolism',aliases:['symbolist','symbolists','\uc0c1\uc9d5\uc8fc\uc758','\uc0c1\uc9d5 \uc8fc\uc758','\uc0c1\uc9d5\ud30c'],artists:['Gustave Moreau','Odilon Redon'],reference:'https://www.metmuseum.org/ko/toah/ht/10/euwf'},
 {id:'cubism',aliases:['cubist','cubists','\uc785\uccb4\uc8fc\uc758','\uc785\uccb4 \uc8fc\uc758','\uc785\uccb4\ud30c'],artists:['Pablo Picasso','Georges Braque','Juan Gris','Fernand Leger','Robert Delaunay','Sonia Delaunay','Albert Gleizes','Jean Metzinger'],reference:'https://www.metmuseum.org/es/essays/cubism'},
 {id:'expressionism',aliases:['expressionist','expressionists','\ud45c\ud604\uc8fc\uc758','\ud45c\ud604 \uc8fc\uc758','\ud45c\ud604\ud30c'],artists:['Ernst Ludwig Kirchner','Erich Heckel','Max Pechstein','Vasily Kandinsky','Wassily Kandinsky','Max Beckmann','Oskar Kokoschka','Franz Marc','Karl Schmidt Rottluff','Otto Dix','George Grosz'],reference:'https://www.moma.org/momaorg/shared/flattened_pages/moma_learning/themes/expressionism/'},
 {id:'surrealism',aliases:['surrealist','surrealists','\ucd08\ud604\uc2e4\uc8fc\uc758','\ucd08\ud604\uc2e4 \uc8fc\uc758','\ucd08\ud604\uc2e4\ud30c'],artists:['Rene Magritte','Salvador Dali','Max Ernst','Joan Miro','Yves Tanguy','Andre Masson'],reference:'https://www.moma.org/magazine/articles/1018'}
];
const movementById=new Map(movements.map(m=>[m.id,{...m,artists:new Set(m.artists.map(searchText))}]));
const movementAliases=new Map(movements.flatMap(m=>[m.id,...m.aliases].map(a=>[searchText(a),m.id])));
const periodAliases=new Map([
 ['\uc5d0\ub3c4',['edo period','edo']],['\uc5d0\ub3c4\uc2dc\ub300',['edo period','edo']],['\uc5d0\ub3c4 \uc2dc\ub300',['edo period','edo']],
 ['\uba54\uc774\uc9c0',['meiji period','meiji']],['\uba54\uc774\uc9c0 \uc2dc\ub300',['meiji period','meiji']],
 ['\uc870\uc120',['joseon','choson']],['\uc870\uc120\uc2dc\ub300',['joseon','choson']],['\uc870\uc120 \uc2dc\ub300',['joseon','choson']],
 ['\uba85\ub098\ub77c',['ming dynasty','ming period']],['\uba85\ub098\ub77c \uc2dc\ub300',['ming dynasty','ming period']],['\uccad\ub098\ub77c',['qing dynasty','qing period']],['\uc1a1\ub098\ub77c',['song dynasty','song period']],['\uc6d0\ub098\ub77c',['yuan dynasty','yuan period']],['\ub2f9\ub098\ub77c',['tang dynasty','tang period']],
 ['\ubb34\uad74',['mughal period','mughal']],['\ubb34\uad74 \uc81c\uad6d',['mughal period','mughal']],
 ['\uc911\uc138',['medieval','middle ages']],['\uc911\uc138 \ubbf8\uc220',['medieval','middle ages']]
]);
const longestAlias=Math.max(...[...movementAliases.keys(),...periodAliases.keys()].map(k=>words(k).length));
function parsedGroups(query){
 const tokens=words(String(query).slice(0,120)),out=[];
 for(let i=0;i<tokens.length&&out.length<12;){
  let found=null,size=0;
  for(let n=Math.min(longestAlias,tokens.length-i);n>0;n--){
   const phrase=tokens.slice(i,i+n).join(' '),movement=movementAliases.get(phrase),period=periodAliases.get(phrase);
   if(movement||period){found=movement?{options:[movement],movement}:{options:period};size=n;break;}
  }
  if(found){out.push(found);i+=size;continue;}
  const w=tokens[i++],options=[...new Set((aliases[w]||[artistQuery(w)]).map(searchText).filter(Boolean))];
  if(options.length)out.push({options});
 }
 return out;
}
export function keywordGroups(query){return parsedGroups(query).map(g=>g.options);}
export function hasMovementKeyword(query){return parsedGroups(query).some(g=>Boolean(g.movement));}
export function remoteKeyword(query){return keywordGroups(query).map(group=>group[0]).join(' ').slice(0,120);}
function metadataMovements(values){
 return new Set(values.flatMap(v=>parsedGroups(v).map(g=>g.movement).filter(Boolean)));
}
function movementScore(art,id){
 const m=movementById.get(id);if(!m)return 0;
 const source=art.sourceMetadata||{},tags=Array.isArray(art.tags)?art.tags:[];
 const explicit=metadataMovements([...tags.filter(t=>/^style\s*:|^movement\s*:/i.test(t)),source.style,source.movement,source.style_title,...(Array.isArray(source.style_titles)?source.style_titles:[])].filter(Boolean).map(String));
 if(explicit.size)return explicit.has(id)?5:0; // Explicit movement metadata outranks a broad artist hint.
 const hints=metadataMovements([...tags,source.collection,source.department,source.classification].filter(Boolean).map(String));
 if(hints.has(id))return 4;
 return m.artists.has(searchText(art.artist))?3:0;
}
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
 const groups=parsedGroups(query);if(!groups.length)return [];
 const phrase=groups.map(g=>g.options[0]).join(' '),results=[];
 for(const art of unique(arts)){
  if(!art?.id||!art.image)continue;
  const title=searchText(art.title),artist=searchText(art.artist),meta=searchText(metadata(art));
  let score=0,all=true;
  for(const group of groups){
   let best=group.movement?movementScore(art,group.movement):0;
   if(!group.movement)for(const q of group.options)best=Math.max(best,matchesField(title,q)?5:0,matchesField(artist,q)?4:0,matchesField(meta,q)?2:0);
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
 // CMA keyword search can conflate Post-Impressionism and Impressionism.
 // For style queries, apply the same precise local association + subject matcher.
 return {arts:hasMovementKeyword(query)?rankKeyword(arts,query):unique(arts),offsets:next,hasMore:Object.values(next).some(v=>Number.isInteger(v)),partial};
}
