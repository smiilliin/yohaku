"""Source-specific ingestion adapters for verified Open Access paintings.

The Art Institute's own Hugging Face bulk dataset avoids heavy API scraping.
The Met's public API is paginated, throttled, and each object is rights-checked.
All records are normalized into the existing catalog schema before writes.
"""
import json, re, time
from urllib.parse import urlparse
import requests
from catalog_policy import eligible, BASKET_URL, BASKET_PROVENANCE
from firestore_common import enriched_art

AIC_DATASET = "art-institute-of-chicago/api-data"
AIC_SEEDS = (111436,)
MET_SEEDS = (435883, 435882, 435884, 437989)
MET_API = "https://collectionapi.metmuseum.org/public/collection/"
HEAD = {"User-Agent":"Yohaku artwork catalog/1.0", "Accept":"application/json"}
AIC_COLUMNS = ["id", "title", "artist_title", "date_display", "date_start", "date_end",
               "artwork_type_title", "department_title", "medium_display", "place_of_origin",
               "is_public_domain", "image_id", "thumbnail", "iiif_url", "credit_line"]

def _art(prefix, raw_id, title, artist, dates, image, source, meta, credit=None, dimensions=None):
    if not isinstance(raw_id, int) or raw_id <= 0 or not title or not artist or not image:
        return None
    web = {"url":image}
    if dimensions:
        for field in ("width","height"):
            val=dimensions.get(field)
            if isinstance(val, int) and val > 0: web[field]=val
    result = enriched_art(dict(id=f"{prefix}_{raw_id}", title=title, creation_date=dates or "",
                          creators=[{"name":artist,"role":"artist"}], images={"web":web},
                          url=source, share_license_status="CC0", type="Painting",
                          credit_line=credit or ""), meta)
    return result if eligible(result) else None

def aic_art(r):
    if r.get("is_public_domain") is not True or r.get("artwork_type_title") != "Painting":
        return None
    image_id=str(r.get("image_id") or "")
    if not re.fullmatch(r"[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}", image_id):
        return None
    if r.get("iiif_url") != "https://www.artic.edu/iiif/2":
        return None
    i=r.get("id")
    art = _art("aic",i,r.get("title"),r.get("artist_title"),r.get("date_display"),
                BASKET_URL if i==111436 else f"https://www.artic.edu/iiif/2/{image_id}/full/843,/0/default.jpg",
                f"https://www.artic.edu/artworks/{i}",
                dict(culture=[r["place_of_origin"]] if r.get("place_of_origin") else [],
                     technique=r.get("medium_display"),department=r.get("department_title"),
                     creation_date_earliest=r.get("date_start"),creation_date_latest=r.get("date_end")),
                r.get("credit_line"),r.get("thumbnail"))
    if art and i==111436:
        art["image_provenance"]=BASKET_PROVENANCE
        art["images"]["web"].update(width=843,height=674)
    return art

def aic_inventory():
    """Museum-published, cached parquet; filter the explicit public domain flag."""
    from huggingface_hub import hf_hub_download
    import pyarrow.parquet as pq
    path = hf_hub_download(AIC_DATASET, "artworks.parquet", repo_type="dataset",token=False)
    table = pq.read_table(path, columns=AIC_COLUMNS,
                          filters=[("is_public_domain","=",True),("artwork_type_title","=","Painting")])
    return sorted((a for r in table.to_pylist() if (a:=aic_art(r))),key=lambda a:int(a["id"].split("_")[1]))

def aic_cdn_available(art):
    """Do not consume discovery/embedding attempts while the IIIF origin blocks requests."""
    try:
        with requests.get(art["images"]["web"]["url"],headers=HEAD,timeout=(8,15),stream=True) as r:
            return r.status_code==200 and r.headers.get("Content-Type","").lower().startswith("image/")
    except requests.RequestException:
        return False

def met_art(r):
    if r.get("isPublicDomain") is not True or r.get("objectName") != "Painting" or r.get("classification") != "Paintings":
        return None
    i=r.get("objectID")
    return _art("met",i,r.get("title"),r.get("artistDisplayName"),r.get("objectDate"),
                r.get("primaryImageSmall"),f"https://www.metmuseum.org/art/collection/search/{i}",
                dict(culture=[r["culture"]] if r.get("culture") else [],
                     technique=r.get("medium"),department=r.get("department"),
                     creation_date_earliest=r.get("objectBeginDate"),creation_date_latest=r.get("objectEndDate")),
                r.get("creditLine"))

def met_json(path, params=None):
    time.sleep(.2)
    r=requests.get(MET_API+path,params=params,headers=HEAD,timeout=(8,25))
    if r.status_code==404 and path.startswith("v1/objects/"):
        return {}
    r.raise_for_status()
    if urlparse(r.url).hostname!="collectionapi.metmuseum.org":
        raise RuntimeError("unexpected Met API host")
    return r.json()

def met_page(offset, limit):
    j = met_json("v1.1/search",dict(departmentId=11,hasImages="true",q="painting",offset=offset,limit=limit))
    ids = j.get("objectIDs") or []
    if not isinstance(ids,list) or not isinstance(j.get("total"),int): raise ValueError("Invalid Met page")
    arts=[]
    for i in ids:
        if isinstance(i,int) and i>0:
            a=met_art(met_json(f"v1/objects/{i}"))
            if a: arts.append(a)
    return arts,len(ids),min(10000,j["total"])

def featured(source):
    if source=="aic":
        return [a for a in aic_inventory() if int(a["id"].split("_")[1]) in AIC_SEEDS]
    if source=="met":
        return [a for i in MET_SEEDS if (a:=met_art(met_json(f"v1/objects/{i}")))]
    raise ValueError("unknown source")
