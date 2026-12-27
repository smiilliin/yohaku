"""Request one public artwork for priority embedding without storing user identity."""
import argparse, json, re
from urllib.parse import urlparse
import requests
from firestore_common import db_client, COLLECTION, enriched_art

API="https://openaccess-api.clevelandart.org/api/artworks/"
TEXT=re.compile(r"\b(?:text page|blank page|calligraphy|manuscript|tuti[- ]nama|tales of a parrot|folio|page from|leaf\s+\d+)\b",re.I)
def eligible(a):
    p=urlparse(((a.get("images") or {}).get("web") or {}).get("url") or "")
    s=urlparse(a.get("url") or "")
    return a.get("id") and a.get("type")=="Painting" and a.get("share_license_status")=="CC0" and not TEXT.search(a.get("title") or "") and p.scheme=="https" and p.hostname=="openaccess-cdn.clevelandart.org" and s.scheme=="https" and s.hostname in {"clevelandart.org","www.clevelandart.org"}
def artwork(id):
    r=requests.get(API+id,headers={"User-Agent":"Yohaku/0.1","Accept":"application/json"},timeout=10)
    r.raise_for_status()
    a=r.json()["data"]
    if str(a.get("id"))!=id or not eligible(a): raise ValueError("not eligible")
    compact=dict(id=a["id"],title=a.get("title"),creation_date=a.get("creation_date"),creators=[dict(name=c.get("name"),role=c.get("role")) for c in a.get("creators") or []],images={"web":a["images"]["web"]},url=a["url"],share_license_status="CC0",type="Painting")
    return enriched_art(compact,a)
def queue(db,id):
    from google.cloud import firestore
    if not re.fullmatch(r"[0-9]{1,20}",id):raise ValueError("bad artwork ID")
    ref=db.collection(COLLECTION).document("cma_"+id)
    existing=ref.get()
    art=None if existing.exists else artwork(id)
    @firestore.transactional
    def apply(tx):
        snap=ref.get(transaction=tx)
        if snap.exists:
            record=snap.to_dict()
            if record.get("status") in ("ready","failed"):return record["status"]
            if record.get("priority") is True:return "queued"
            tx.update(ref,{"priority":True})
        else:
            if art is None:raise RuntimeError("artwork disappeared; retry")
            tx.set(ref,dict(art=art,tags=art["tags"],status="pending",priority=True,attempts=0,discoveredAt=firestore.SERVER_TIMESTAMP))
        return "queued"
    return apply(db.transaction())
if __name__=="__main__":
    p=argparse.ArgumentParser();p.add_argument("id");a=p.parse_args()
    print(json.dumps({"status":queue(db_client(),a.id)}))
