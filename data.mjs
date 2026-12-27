export function shuffle(items, random = Math.random) {const a=[...items];for(let i=a.length-1;i>0;i--){const j=Math.floor(random()*(i+1));[a[i],a[j]]=[a[j],a[i]];}return a;}
export function safeURL(value,hosts){try{const u=new URL(value);return u.protocol==='https:'&&hosts.includes(u.hostname)?u.href:null;}catch{return null;}}
export function isJapaneseWoodblock(record){return record?.type==='Print'&&(record.department??record.source_metadata?.department)==='Japanese Art'&&String(record.technique??record.source_metadata?.technique??'').toLowerCase().includes('woodblock');}
export function normalize(record){
 if(record?.share_license_status!=='CC0'||(record.type!=='Painting'&&!isJapaneseWoodblock(record))||!record.id)return null;
 if(/\b(?:text page|blank page|calligraphy|manuscript|tuti[- ]nama|tales of a parrot|folio|page from|leaf\s+\d+)\b/i.test(record.title||''))return null;
 const web=record.images?.web,image=safeURL(web?.url,['openaccess-cdn.clevelandart.org']),source=safeURL(record.url,['clevelandart.org','www.clevelandart.org']);if(!image||!source)return null;
 return {id:String(record.id),title:record.title||'Untitled',artist:record.creators?.find(c=>c.role==='artist')?.name||record.creators?.[0]?.name||'Unknown artist',date:record.creation_date||'',image,source,width:Number(web.width)||0,height:Number(web.height)||0,museum:'Cleveland Museum of Art',license:'CC0',kind:isJapaneseWoodblock(record)?'woodblock':'painting',tags:Array.isArray(record.tags)?record.tags.filter(x=>typeof x==='string'):[],sourceMetadata:record.source_metadata??{}};
}
export function unique(items,seen=new Set()){return items.filter(x=>{if(!x||seen.has(x.id))return false;seen.add(x.id);return true;});}
export function isDoubleTap(a,b){return b.t-a.t>=0&&b.t-a.t<=340&&Math.hypot(b.x-a.x,b.y-a.y)<=32;}
export function artistKey(name){const n=String(name||'').trim().normalize('NFKC');return n&&n.toLowerCase()!=='unknown artist'?n.toLocaleLowerCase('en-US'):'';}
