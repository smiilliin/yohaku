import argparse,base64,hashlib,json,os,shutil,re
from pathlib import Path
from firestore_common import MODEL,DIM,COLLECTION,db_client,vector_values,artist_key
from catalog_policy import eligible,compact,discover_allowed
ROOT=Path(__file__).resolve().parent
PUBLIC=ROOT/'hosting-public'
ASSETS=('index.html','styles.css','app.js','pwa-update.mjs','data.mjs','gestures.mjs','recommendation.mjs','account.mjs','navigation.mjs','view-history.mjs','hosting-catalog.mjs','museum-extra.mjs','artwork-search.mjs','aic-111436.jpg','seed.json','print-seed.json','manifest.webmanifest','icon.svg','icon-180.png','icon-192.png','icon-512.png','sw.js')
def encoded(v):
 v=vector_values(v);scale=max(abs(x) for x in v)/127
 return base64.b64encode(bytes(round(x/scale)%256 for x in v)).decode('ascii')
def clean_art(a):
 # Only museum CC0 fields; exclude internal document fields and arbitrary metadata.
 a=compact(a);a['creators']=[{'name':str(c.get('name') or '')[:200],'role':str(c.get('role') or '')[:80]} for c in a['creators']]
 web=a['images']['web'];a['images']={'web':{k:web[k] for k in ('url','width','height') if k in web}}
 meta=a.get('source_metadata') or {};a['source_metadata']={k:meta[k] for k in ('culture','technique','department','collection','creation_date_earliest','creation_date_latest','support_materials') if k in meta}
 a['tags']=[x for x in a.get('tags',[]) if isinstance(x,str)]
 return a
def dumps(x):return json.dumps(x,ensure_ascii=False,separators=(',',':'),allow_nan=False).encode('utf-8')
def export_catalog(records,target):
 shards={};seen=set();extra_names={};search=[]
 for d in records:
  if d.get('status')!='ready' or d.get('model')!=MODEL:continue
  a=d.get('art') or {}
  if not eligible(a) or str(a['id']) in seen:continue
  try:q=encoded(d['embedding'])
  except (ValueError,TypeError,KeyError):continue
  id=str(a['id']);seen.add(id)
  if id.startswith(('aic_','met_')):
   key=artist_key(a)
   if key:extra_names[key]=next((c.get('name') for c in a.get('creators',[]) if c.get('name')),key)
  b=hashlib.sha256(id.encode()).hexdigest()[:2][:1]+'0'
  clean=clean_art(a)
  shards.setdefault(b,[]).append({'art':clean,'q':q})
  search.append(clean)
 if not seen:raise RuntimeError('no real, eligible embeddings; refusing empty deploy')
 target.mkdir(parents=True,exist_ok=True);out=[]
 for b,items in sorted(shards.items()):
  items.sort(key=lambda x:str(x['art']['id']));raw=dumps({'items':items});name=f'shard-{b}-{hashlib.sha256(raw).hexdigest()[:16]}.json'
  (target/name).write_bytes(raw);out.append({'file':name,'ids':[str(x['art']['id']) for x in items],'discoverIds':[str(x['art']['id']) for x in items if discover_allowed(x['art'])],'artists':sorted({artist_key(x['art']) for x in items if artist_key(x['art'])})})
 # Vector-free, immutable and allowlisted metadata for keyword search.
 search.sort(key=lambda a:str(a['id']))
 search_raw=dumps({'version':1,'items':search})
 search_name=f'search-{hashlib.sha256(search_raw).hexdigest()[:16]}.json'
 (target/search_name).write_bytes(search_raw)
 (target/'manifest.json').write_bytes(dumps({'version':1,'model':MODEL,'dimension':DIM,'count':len(seen),'shards':out,'extraArtistNames':extra_names,'searchFile':search_name}))
 return len(seen)
def reserve_files(root):
 # Only explicit content-addressed public metadata entries may be exported.
 directory=root/'reserve'
 manifest=json.loads((directory/'manifest.json').read_text(encoding='utf-8'))
 if manifest.get('version')!=1 or not isinstance(manifest.get('shards'),list):raise ValueError('invalid reserve manifest')
 files={'reserve/manifest.json'};ids=set()
 for shard in manifest['shards']:
  name=shard.get('file','')
  if not re.fullmatch(r'reserve-[0-9a-f]{16}\.json',name):raise ValueError('invalid reserve shard')
  path=directory/name
  if not path.is_file() or path.is_symlink():raise ValueError('invalid reserve path')
  raw=path.read_bytes()
  if hashlib.sha256(raw).hexdigest()[:16]!=name[8:-5]:raise ValueError('reserve hash mismatch')
  rows=json.loads(raw)['data']
  actual=[str(a['id']) for a in rows]
  if actual!=shard['ids'] or len(set(actual))!=len(actual) or ids.intersection(actual):raise ValueError('invalid reserve IDs')
  if any(a.get('share_license_status')!='CC0' or not eligible(a) or not discover_allowed(a) for a in rows):raise ValueError('invalid reserve artwork')
  ids.update(actual);files.add('reserve/'+name)
 if not ids or len(ids)!=manifest.get('count'):raise ValueError('reserve count mismatch')
 return files
def public_config(cfg):
 keys=('apiKey','authDomain','projectId','appId','messagingSenderId','storageBucket','appCheckSiteKey')
 if cfg.get('projectId')!='yohaku-users' or cfg.get('authDomain')!='yohaku-users.firebaseapp.com' or not cfg.get('apiKey') or not cfg.get('appId'):raise ValueError('incorrect user Firebase web configuration')
 return {k:cfg[k] for k in keys if isinstance(cfg.get(k),str)}
def main():
 from google.cloud.firestore_v1.base_query import FieldFilter
 if os.environ.get('YOHAKU_USER_CONFIG'):
  cfg=json.loads(os.environ['YOHAKU_USER_CONFIG'])
 elif (ROOT/'firebase.user-config.json').is_file():
  cfg=json.loads((ROOT/'firebase.user-config.json').read_text(encoding='utf-8'))
 else:
  # Public Firebase Web SDK config from the already deployed site; no secrets or user records.
  import requests
  r=requests.get('https://yohaku-2964c.web.app/user-config.json',timeout=20);r.raise_for_status();cfg=r.json()
 cfg=public_config(cfg)
 # Build into a fresh exact target; use allowlist, never copy the repository.
 PUBLIC.mkdir(exist_ok=True)
 for f in PUBLIC.iterdir():
  if f.is_file() and f.name in (*ASSETS,'runtime.mjs','user-config.json'):f.unlink()
  elif f.name=='catalog' and f.is_dir() and f.resolve().parent==PUBLIC.resolve():
   for p in f.iterdir():
    if p.is_file() and (p.name=='manifest.json' or (p.name.startswith('shard-') or p.name.startswith('search-'))):p.unlink()
    else:raise RuntimeError(f'unexpected catalog entry: {p.name}')
  elif f.name=='reserve' and f.is_dir() and f.resolve().parent==PUBLIC.resolve():
   for p in f.iterdir():
    if p.is_file() and (p.name=='manifest.json' or re.fullmatch(r'reserve-[0-9a-f]{16}\.json',p.name)):p.unlink()
    else:raise RuntimeError(f'unexpected reserve entry: {p.name}')
  else:raise RuntimeError(f'unexpected output entry: {f.name}')
 for f in ASSETS:shutil.copyfile(ROOT/f,PUBLIC/f)
 (PUBLIC/'reserve').mkdir(exist_ok=True)
 for f in reserve_files(ROOT):shutil.copyfile(ROOT/f,PUBLIC/f)
 (PUBLIC/'runtime.mjs').write_text('export const HOSTED=true;\n',encoding='utf-8')
 (PUBLIC/'user-config.json').write_bytes(dumps(cfg))
 col=db_client().collection(COLLECTION).where(filter=FieldFilter('status','==','ready'))
 n=export_catalog((s.to_dict() for s in col.stream()),PUBLIC/'catalog')
 print('Exported',n,'public CC0 vectors, total bytes',sum(p.stat().st_size for p in PUBLIC.rglob('*') if p.is_file()))
if __name__=='__main__':main()
