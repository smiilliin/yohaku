"""Firestore catalog schema. Credentials are exclusively Application Default Credentials."""
import hashlib, math, os, unicodedata
from pathlib import Path

ROOT = Path(__file__).resolve().parent
MODEL = "google/siglip2-base-patch16-224"
DIM = 768
COLLECTION = "yohaku_artworks_v1"
STATE = "yohaku_ingest_v1"

def db_client():
    from google.cloud import firestore
    project = os.environ.get("YOHAKU_FIREBASE_PROJECT", "").strip()
    if not project:
        raise RuntimeError("Set YOHAKU_FIREBASE_PROJECT explicitly")
    return firestore.Client(project=project)

def artist_key(art):
    names = art.get("creators") or []
    creator = next((c for c in names if c.get("role") == "artist"), names[0] if names else {})
    return unicodedata.normalize("NFKC", creator.get("name") or "").strip().lower()

def doc_id(art):
    value = str(art["id"])
    if not value.isascii() or not value.isdecimal() or len(value) > 20:
        raise ValueError("invalid CMA artwork ID")
    return "cma_" + value

def sample_key(ref):
    return int(hashlib.sha256(ref.encode()).hexdigest()[:12], 16) / 2**48

def vector_values(vector):
    values = [float(x) for x in vector]
    if len(values) != DIM or not all(math.isfinite(x) for x in values):
        raise ValueError("invalid vector dimension or value")
    norm = math.sqrt(sum(x*x for x in values))
    if not 0.98 <= norm <= 1.02:
        raise ValueError("expected normalized SigLIP2 vector")
    return values

def ready_fields(art, values, sha):
    from google.cloud.firestore_v1.vector import Vector
    from google.cloud import firestore
    return dict(art=art, embedding=Vector(vector_values(values)), image_sha256=sha,
                model=MODEL, status="ready", priority=False, woodblockPending=False, artistKey=artist_key(art), tags=art.get("tags",[]),
                sampleKey=sample_key(doc_id(art)), updatedAt=firestore.SERVER_TIMESTAMP)

def source_metadata(record):
    """Museum-provided metadata only; no invented genre or art movement."""
    fields = ("culture", "technique", "department", "collection", "creation_date_earliest",
              "creation_date_latest", "support_materials")
    return {k:record[k] for k in fields if record.get(k) is not None and record.get(k)!=[]}

def metadata_tags(meta):
    tags = set()
    for value in meta.get("culture") or []:
        if isinstance(value,str) and value.strip():
            tags.add("culture:" + value.split(",")[0].strip().lower())
    technique = str(meta.get("technique") or "").lower()
    for word,tag in (("oil","oil"),("watercolor","watercolor"),("watercolour","watercolor"),
                     ("ink","ink"),("tempera","tempera"),("gouache","gouache"),("acrylic","acrylic"),
                     ("pastel","pastel"),("fresco","fresco"),("woodblock","woodblock")):
        if word in technique: tags.add("medium:"+tag)
    for key in ("department","collection"):
        value=meta.get(key)
        if isinstance(value,str) and value.strip(): tags.add(key+":"+value.strip().lower())
    lo,hi=meta.get("creation_date_earliest"),meta.get("creation_date_latest")
    if isinstance(lo,int) and isinstance(hi,int) and 0<lo<=hi:
        first,last=(lo-1)//100+1,(hi-1)//100+1
        if first==last: tags.add("century:"+str(first))
    return sorted(tags)

def enriched_art(art, source):
    meta=source_metadata(source)
    return dict(art,source_metadata=meta,tags=metadata_tags(meta))
