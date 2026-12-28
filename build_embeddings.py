"""Offline CC0 paintings -> normalized SigLIP2 vectors. No account or preference data."""
import argparse, concurrent.futures, hashlib, io, json, os, random, re, time, threading
from pathlib import Path
from urllib.parse import urlparse
import numpy as np
from PIL import Image, ImageOps
import requests, torch
from transformers import AutoModel, AutoProcessor
ROOT=Path(__file__).resolve().parent
MODEL="google/siglip2-base-patch16-224"
API="https://openaccess-api.clevelandart.org/api/artworks/"
TEXT=re.compile(r"\b(?:text page|blank page|calligraphy|manuscript|tuti[- ]nama|tales of a parrot|folio|page from|leaf\s+\d+)\b",re.I)
HEAD={"User-Agent":"Yohaku research prototype/0.1"}
from catalog_policy import eligible, compact, image_url_allowed, identity, BASKET_URL, with_image_dimensions
AIC_LOCK=threading.Lock()
AIC_LAST_REQUEST=0.0
def atomic(path,data):
    tmp=path.with_suffix(path.suffix+".tmp");tmp.write_text(json.dumps(data,ensure_ascii=False,separators=(",",":"),allow_nan=False),encoding="utf-8");os.replace(tmp,path)
def catalog(target):
    seed=json.loads((ROOT/"seed.json").read_text(encoding="utf-8"));records={str(a["id"]):compact(a) for a in seed["data"] if eligible(a)}
    path=ROOT/"embedding-catalog.json"
    if path.exists():records.update({str(a["id"]):compact(a) for a in json.loads(path.read_text(encoding="utf-8"))["data"] if eligible(a)})
    offsets=list(range(0,int(seed["info"]["total"]),80)); random.Random(817).shuffle(offsets)
    for offset in offsets:
        if len(records)>=target+24:break
        try:
            r=requests.get(API,params=dict(cc0=1,has_image=1,type="Painting",skip=offset,limit=80),headers=HEAD,timeout=25);r.raise_for_status()
            for a in r.json()["data"]:
                if eligible(a):records.setdefault(str(a["id"]),compact(a))
            print("catalog",len(records),flush=True);time.sleep(.3)
        except requests.RequestException as e:print("catalog skip",offset,type(e).__name__,flush=True)
    atomic(path,{"data":list(records.values()),"source":API});return list(records.values())
def fetch(a):
    if str(a.get("id"))=="aic_111436" and a["images"]["web"]["url"]==BASKET_URL:
        data=(ROOT/"aic-111436.jpg").read_bytes()
        img=ImageOps.exif_transpose(Image.open(io.BytesIO(data)));img.load()
        return with_image_dimensions(a,*img.size),img.convert("RGB"),hashlib.sha256(data).hexdigest()
    # The Art Institute requests single-thread, self-throttled image access.
    if identity(a["id"])[0]=="aic":
        global AIC_LAST_REQUEST
        with AIC_LOCK:
            time.sleep(max(0,1-(time.monotonic()-AIC_LAST_REQUEST)))
            AIC_LAST_REQUEST=time.monotonic()
            return _fetch(a)
    return _fetch(a)
def _fetch(a):
    try:
        with requests.get(a["images"]["web"]["url"],headers=HEAD,timeout=(8,25),stream=True) as r:
            r.raise_for_status()
            if not image_url_allowed(a["id"],r.url):return None
            data=bytearray()
            for chunk in r.iter_content(65536):
                data.extend(chunk)
                if len(data)>8*1024*1024:return None
        img=ImageOps.exif_transpose(Image.open(io.BytesIO(data)));img.load()
        return with_image_dimensions(a,*img.size),img.convert("RGB"),hashlib.sha256(data).hexdigest()
    except Exception as e: print("image skip",a["id"],type(e).__name__,flush=True);return None
def main():
    p=argparse.ArgumentParser();p.add_argument("--limit",type=int,default=500);p.add_argument("--batch",type=int,default=8);args=p.parse_args()
    if not 1<=args.limit<=4000 or not 1<=args.batch<=32:raise ValueError("invalid limits")
    out=ROOT/"embeddings.json";existing={}
    if out.exists():
        old=json.loads(out.read_text(encoding="utf-8"))
        if old.get("model")!=MODEL:raise ValueError("different model")
        existing={str(x["art"]["id"]):x for x in old["items"] if eligible(x["art"])}
    if len(existing)>=args.limit:print("already embedded",len(existing));return
    arts=catalog(args.limit);print("loading",MODEL,flush=True)
    torch.set_num_threads(min(8,os.cpu_count() or 4));device=torch.device("cuda" if torch.cuda.is_available() else "cpu")
    model=AutoModel.from_pretrained(MODEL,trust_remote_code=False,use_safetensors=True).to(device).eval()
    proc=AutoProcessor.from_pretrained(MODEL,trust_remote_code=False)
    pending=[a for a in arts if str(a["id"]) not in existing]
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as threads:
        for i in range(0,len(pending),args.batch):
            if len(existing)>=args.limit:break
            batch=[x for x in threads.map(fetch,pending[i:i+args.batch]) if x]
            if not batch:continue
            inputs={k:v.to(device) for k,v in proc(images=[x[1] for x in batch],return_tensors="pt").items()}
            with torch.inference_mode():
                features=model.get_image_features(**inputs)
                if not isinstance(features,torch.Tensor):features=features.pooler_output
                features=torch.nn.functional.normalize(features.float(),dim=-1)
            matrix=features.cpu().numpy()
            if not np.isfinite(matrix).all() or matrix.ndim!=2 or len(matrix)!=len(batch):raise RuntimeError("invalid embedding")
            for (art,_,sha),v in zip(batch,matrix):
                if len(existing)>=args.limit:break
                existing[str(art["id"])]=dict(art=art,vector=np.round(v,7).tolist(),image_sha256=sha)
            atomic(out,dict(version=1,model=MODEL,dimension=int(matrix.shape[1]),source=API,items=list(existing.values())))
            print(f"embedded {len(existing)}/{args.limit} dim={matrix.shape[1]} device={device}",flush=True);time.sleep(.1)
    print("COMPLETE",len(existing),flush=True)
    if len(existing)<min(args.limit,24):raise RuntimeError("too few embeddings")
if __name__=="__main__":main()
