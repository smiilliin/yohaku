export function shuffle(items, random = Math.random) {const a=[...items];for(let i=a.length-1;i>0;i--){const j=Math.floor(random()*(i+1));[a[i],a[j]]=[a[j],a[i]];}return a;}
export function safeURL(value,hosts){try{const u=new URL(value);return u.protocol==='https:'&&hosts.includes(u.hostname)&&!u.username&&!u.password&&(!u.port||u.port==='443')?u.href:null;}catch{return null;}}
export function artworkProvider(id){const m=/^(?:(aic|met)_)?([0-9]{1,20})$/.exec(String(id??''));return m?{prefix:m[1]||'cma',number:m[2]}:null;}
export const MUSEUMS={cma:'Cleveland Museum of Art',aic:'Art Institute of Chicago',met:'The Metropolitan Museum of Art'};
export function artworkURLs(id,image,source){
 const provider=artworkProvider(id);if(!provider)return null;
 const {prefix,number}=provider;
 const imageHosts={cma:['openaccess-cdn.clevelandart.org'],aic:['www.artic.edu','yohaku-2964c.web.app'],met:['images.metmuseum.org','images2.metmuseum.org']};
 const sourceHosts={cma:['clevelandart.org','www.clevelandart.org'],aic:['www.artic.edu'],met:['www.metmuseum.org']};
 image=safeURL(image,imageHosts[prefix]);source=safeURL(source,sourceHosts[prefix]);if(!image||!source)return null;
 const i=new URL(image),s=new URL(source);
 if(i.search||i.hash)return null;
 const basket=id==='aic_111436'&&image==='https://yohaku-2964c.web.app/aic-111436.jpg';
 if(prefix==='aic'&&((!basket&&(i.hostname!=='www.artic.edu'||!/^\/iiif\/2\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\/full\/843,\/0\/default\.jpg$/i.test(i.pathname)))||s.pathname!=='/artworks/'+number||s.search||s.hash))return null;
 if(prefix==='met'&&(!/^\/CRDImages\/[^/]+\/web-large\/[^/]+\.jpe?g$/i.test(i.pathname)||s.pathname!=='/art/collection/search/'+number||s.search||s.hash))return null;
 return {image,source,museum:MUSEUMS[prefix]};
}
export function isJapaneseWoodblock(record){return record?.type==='Print'&&(record.department??record.source_metadata?.department)==='Japanese Art'&&String(record.technique??record.source_metadata?.technique??'').toLowerCase().includes('woodblock');}
export function normalize(record){
 if(record?.share_license_status!=='CC0'||(record.type!=='Painting'&&!isJapaneseWoodblock(record))||!record.id)return null;
 if(/\b(?:text page|blank page|calligraphy|manuscript|tuti[- ]nama|tales of a parrot|folio|page from|leaf\s+\d+)\b/i.test(record.title||''))return null;
 const web=record.images?.web,urls=artworkURLs(record.id,web?.url,record.url);if(!urls)return null;
 return {id:String(record.id),title:record.title||'Untitled',artist:record.creators?.find(c=>c.role==='artist')?.name||record.creators?.[0]?.name||'Unknown artist',date:record.creation_date||'',...urls,width:Number(web.width)||0,height:Number(web.height)||0,license:'CC0',kind:isJapaneseWoodblock(record)?'woodblock':'painting',tags:Array.isArray(record.tags)?record.tags.filter(x=>typeof x==='string'):[],sourceMetadata:record.source_metadata??{}};
}
// Only Discover applies this display policy. Unknown or invalid dimensions must be
// verified before a work can be offered in the feed; all other views keep the art.
export function discoverEligible(art){
 const width=Number(art?.width),height=Number(art?.height);
 return Number.isFinite(width)&&Number.isFinite(height)&&width>0&&height>0&&width/height<=2.2&&height/width<=4;
}
export function unique(items,seen=new Set()){return items.filter(x=>{if(!x||seen.has(x.id))return false;seen.add(x.id);return true;});}
export function isDoubleTap(a,b){return b.t-a.t>=0&&b.t-a.t<=340&&Math.hypot(b.x-a.x,b.y-a.y)<=32;}
export function artistKey(name){const n=String(name||'').trim().normalize('NFKC');return n&&n.toLowerCase()!=='unknown artist'?n.toLocaleLowerCase('en-US'):'';}
