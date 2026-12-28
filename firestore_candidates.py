"""Bounded, read-only candidate search using Firestore's server-side vector index."""
import argparse, json, random, sys, unicodedata
from firestore_common import MODEL, DIM, COLLECTION, db_client, vector_values, doc_id

def candidates(db, likes, artists, rng=random):
    from google.cloud.firestore_v1.base_query import FieldFilter
    from google.cloud.firestore_v1.base_vector_query import DistanceMeasure
    from google.cloud.firestore_v1.vector import Vector
    col = db.collection(COLLECTION)
    items = {}
    def add(s):
        if not s.exists or s.id in items:
            return
        d = s.to_dict()
        if d.get("status") != "ready" or d.get("model") != MODEL:
            return
        try:
            v = vector_values(d["embedding"])
            art = d["art"]
            if not art.get("id"): return
        except (KeyError, TypeError, ValueError):
            return
        items[s.id] = dict(art=art, vector=v)
    refs=[]
    for i in likes[:6]:
        try:refs.append(col.document(doc_id({"id":i})))
        except ValueError:continue
    anchors = list(db.get_all(refs)) if refs else []
    for s in anchors:
        add(s)
        if s.id in items:
            q = col.find_nearest(vector_field="embedding", query_vector=Vector(items[s.id]["vector"]),
                                 distance_measure=DistanceMeasure.DOT_PRODUCT, limit=12)
            for d in q.stream(): add(d)
    for name in artists[:3]:
        name = unicodedata.normalize("NFKC",name).strip().lower()
        if not name: continue
        for s in col.where(filter=FieldFilter("artistKey","==",name)).limit(10).stream(): add(s)
    pivot = rng.random()
    query = col.order_by("sampleKey")
    random_docs = list(query.start_at({"sampleKey":pivot}).limit(36).stream())
    if len(random_docs)<36:
        random_docs += list(query.limit(36-len(random_docs)).stream())
    for s in random_docs: add(s)
    return dict(version=1,model=MODEL,dimension=DIM,items=list(items.values()))

def main():
    p=argparse.ArgumentParser()
    p.add_argument("--likes",default="[]")
    p.add_argument("--artists",default="[]")
    a=p.parse_args()
    likes=json.loads(a.likes); artists=json.loads(a.artists)
    if not isinstance(likes,list) or not isinstance(artists,list) or not all(isinstance(x,str) for x in likes+artists):
        p.error("invalid preferences")
    # ASCII JSON keeps Windows subprocess output portable.
    print(json.dumps(candidates(db_client(),likes,artists), separators=(",",":"),allow_nan=False))

if __name__ == "__main__":
    main()
