"""Shared CC0 artwork policy for painting and Japanese woodblock prints."""
import re
from urllib.parse import urlparse
TEXT=re.compile(r"\b(?:text page|blank page|calligraphy|manuscript|tuti[- ]nama|tales of a parrot|folio|page from|leaf\s+\d+)\b",re.I)
def woodblock(a):
    meta=a.get("source_metadata") or {}
    return a.get("type")=="Print" and (a.get("department") or meta.get("department"))=="Japanese Art" and "woodblock" in str(a.get("technique") or meta.get("technique") or "").lower()
def eligible(a):
    p=urlparse(((a.get("images") or {}).get("web") or {}).get("url") or "")
    s=urlparse(a.get("url") or "")
    return a.get("id") and (a.get("type")=="Painting" or woodblock(a)) and a.get("share_license_status")=="CC0" and not TEXT.search(a.get("title") or "") and p.scheme=="https" and p.hostname=="openaccess-cdn.clevelandart.org" and s.scheme=="https" and s.hostname in {"clevelandart.org","www.clevelandart.org"}
def compact(a):
    out=dict(id=a["id"],title=a.get("title"),creation_date=a.get("creation_date"),creators=[dict(name=c.get("name"),role=c.get("role")) for c in a.get("creators") or []],images={"web":a["images"]["web"]},url=a["url"],share_license_status="CC0",type=a["type"])
    for k in ("department","technique","culture","source_metadata","tags"):
        if k in a:out[k]=a[k]
    return out
