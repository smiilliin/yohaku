\
'''Deploy an explicitly allowlisted static package to Firebase Hosting using ADC.'''
import gzip,hashlib,json,os,re
from pathlib import Path
from urllib.parse import urlparse
import google.auth
from google.auth.transport.requests import AuthorizedSession
from export_hosting import ASSETS,PUBLIC,public_config,reserve_files
SITE='yohaku-2964c'
BASE='https://firebasehosting.googleapis.com/v1beta1'
def package():
 expected=set(ASSETS)|{'runtime.mjs','user-config.json','catalog/manifest.json'}
 m=json.loads((PUBLIC/'catalog/manifest.json').read_text(encoding='utf-8'))
 if m.get('count',0)<1:raise ValueError('empty catalog')
 if not re.fullmatch(r'search-[0-9a-f]{16}\.json',m.get('searchFile','')):raise ValueError('invalid search index')
 expected.add('catalog/'+m['searchFile'])
 for s in m['shards']:
  if not re.fullmatch(r'shard-[0-9a-f]{2}-[0-9a-f]{16}\.json',s['file']):raise ValueError('invalid shard')
  expected.add('catalog/'+s['file'])
 expected.update(reserve_files(PUBLIC))
 actual={p.relative_to(PUBLIC).as_posix() for p in PUBLIC.rglob('*') if p.is_file()}
 if actual!=expected:raise ValueError('unexpected or missing public files')
 public_config(json.loads((PUBLIC/'user-config.json').read_text(encoding='utf-8')))
 if (PUBLIC/'runtime.mjs').read_text().strip()!='export const HOSTED=true;':raise ValueError('not hosted mode')
 files={};payload={}
 for name in sorted(actual):
  raw=gzip.compress((PUBLIC/name).read_bytes(),mtime=0)
  h=hashlib.sha256(raw).hexdigest();files['/'+name]=h;payload[h]=raw
 return files,payload
def main():
 if os.environ.get('YOHAKU_FIREBASE_PROJECT')!=SITE:raise ValueError('incorrect Hosting project')
 files,payload=package()
 creds,_=google.auth.default(scopes=['https://www.googleapis.com/auth/cloud-platform','https://www.googleapis.com/auth/firebase'])
 session=AuthorizedSession(creds)
 def req(method,url,**kwargs):
  r=session.request(method,url,timeout=45,**kwargs)
  if not r.ok:raise RuntimeError(f'Hosting {method} {r.status_code}: {r.json().get("error",{}).get("message","request rejected")[:300]}')
  return r.json() if r.content else {}
 cfg=json.loads((PUBLIC.parent/'firebase.json').read_text())['hosting']
 headers=[{'glob':x['source'].lstrip('/'),'headers':{h['key']:h['value'] for h in x['headers']}} for x in cfg['headers']]
 version=req('POST',f'{BASE}/sites/{SITE}/versions',json={'config':{'headers':headers}})['name']
 print('Created Hosting version',version,flush=True)
 result=req('POST',f'{BASE}/{version}:populateFiles',json={'files':files})
 upload=result['uploadUrl'];u=urlparse(upload)
 if u.scheme!='https' or u.hostname!='upload-firebasehosting.googleapis.com' or not u.path.startswith('/upload/'+version+'/files'):raise RuntimeError('invalid upload endpoint')
 for h in result.get('uploadRequiredHashes',[]):
  r=session.post(upload+'/'+h,data=payload[h],headers={'Content-Type':'application/octet-stream'},timeout=45);r.raise_for_status()
 print('Uploaded',len(result.get('uploadRequiredHashes',[])),'changed assets',flush=True)
 req('PATCH',f'{BASE}/{version}',params={'updateMask':'status'},json={'status':'FINALIZED'})
 release=req('POST',f'{BASE}/sites/{SITE}/releases',params={'versionName':version})
 print('Released',release['name'],'https://'+SITE+'.web.app',flush=True)
if __name__=='__main__':main()
