"""Shared CC0 artwork policy for painting and Japanese woodblock prints."""
import math, re
from urllib.parse import urlparse
TEXT=re.compile(r"\b(?:text page|blank page|calligraphy|manuscript|tuti[- ]nama|tales of a parrot|folio|page from|leaf\s+\d+)\b",re.I)
ID=re.compile(r"(?:(?:aic|met)_)?[0-9]{1,20}\Z")
AIC_IMAGE=re.compile(r"/iiif/2/[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}/full/843,/0/default\.jpg\Z")
MET_IMAGE=re.compile(r"/CRDImages/[^/]+/web-large/[^/]+\.jpe?g\Z",re.I)
BASKET_URL="https://yohaku-2964c.web.app/aic-111436.jpg"
BASKET_PROVENANCE="https://commons.wikimedia.org/wiki/File:Paul_C%C3%A9zanne_-_The_Basket_of_Apples_-_1926.252_-_Art_Institute_of_Chicago.jpg"
def identity(value):
    value=str(value)
    if not ID.fullmatch(value): raise ValueError("invalid artwork ID")
    prefix,_,number=value.partition("_")
    return (prefix,number) if number else ("cma",prefix)
def woodblock(a):
    meta=a.get("source_metadata") or {}
    return a.get("type")=="Print" and (a.get("department") or meta.get("department"))=="Japanese Art" and "woodblock" in str(a.get("technique") or meta.get("technique") or "").lower()
def image_url_allowed(value, url):
    try:
        source,_=identity(value)
        p=urlparse(url)
        if p.scheme!="https" or p.username or p.password or p.port not in (None,443) or p.query or p.fragment:return False
        if source=="cma":return p.hostname=="openaccess-cdn.clevelandart.org"
        if source=="aic":return (str(value)=="aic_111436" and url==BASKET_URL) or (p.hostname=="www.artic.edu" and bool(AIC_IMAGE.fullmatch(p.path)))
        if source=="met":return p.hostname in {"images.metmuseum.org","images2.metmuseum.org"} and bool(MET_IMAGE.fullmatch(p.path))
    except (TypeError,ValueError):return False
    return False
def artwork_url_allowed(value,url):
    try:
        source,number=identity(value);s=urlparse(url)
        if s.scheme!="https" or s.username or s.password or s.port not in (None,443):return False
        if source=="cma":return s.hostname in {"clevelandart.org","www.clevelandart.org"}
        if s.query or s.fragment:return False
        if source=="aic":return s.hostname=="www.artic.edu" and s.path==f"/artworks/{number}"
        if source=="met":return s.hostname=="www.metmuseum.org" and s.path==f"/art/collection/search/{number}"
    except (TypeError,ValueError):return False
    return False
def eligible(a):
    return bool(a.get("id") and (a.get("type")=="Painting" or woodblock(a)) and a.get("share_license_status")=="CC0" and not TEXT.search(a.get("title") or "") and image_url_allowed(a["id"],((a.get("images") or {}).get("web") or {}).get("url") or "") and artwork_url_allowed(a["id"],a.get("url") or ""))
def image_dimensions(a):
    web=((a.get("images") or {}).get("web") or {})
    try:
        w,h=float(web.get("width",0)),float(web.get("height",0))
        return (w,h) if math.isfinite(w) and math.isfinite(h) and w>0 and h>0 else None
    except (TypeError,ValueError,OverflowError):return None

def discover_allowed(a):
    dims=image_dimensions(a)
    return bool(dims and dims[0]/dims[1]<=2.2 and dims[1]/dims[0]<=4)

def with_image_dimensions(a,width,height):
    """Keep original artwork data; record actual decoded image pixel dimensions."""
    if not isinstance(width,int) or not isinstance(height,int) or width<=0 or height<=0:
        raise ValueError("invalid pixel dimensions")
    images=a["images"]
    return {**a,"images":{**images,"web":{**images["web"],"width":width,"height":height}}}

def compact(a):
    out=dict(id=a["id"],title=a.get("title"),creation_date=a.get("creation_date"),creators=[dict(name=c.get("name"),role=c.get("role")) for c in a.get("creators") or []],images={"web":a["images"]["web"]},url=a["url"],share_license_status="CC0",type=a["type"])
    for k in ("department","technique","culture","source_metadata","tags","credit_line","image_provenance"):
        if k in a:out[k]=a[k]
    return out
