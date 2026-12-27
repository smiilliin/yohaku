"""Incremental CMA ingestion: bounded pages and embedding jobs, resumed from Firestore."""
import argparse, concurrent.futures, json, os, time
from datetime import datetime, timezone, timedelta
from firestore_common import ROOT, MODEL, DIM, COLLECTION, STATE, db_client, doc_id, ready_fields, vector_values, enriched_art

def import_local(db, file):
    from build_embeddings import eligible
    payload = json.loads(file.read_text(encoding="utf-8"))
    if payload.get("model") != MODEL or payload.get("dimension") != DIM:
        raise ValueError("incompatible local embeddings")
    col = db.collection(COLLECTION)
    items = [x for x in payload["items"] if eligible(x["art"])]
    # Validate the entire input before writes.
    for x in items:
        doc_id(x["art"])
        vector_values(x["vector"])
    imported = 0
    for start in range(0, len(items), 100):
        group = items[start:start+100]
        refs = [col.document(doc_id(x["art"])) for x in group]
        existing = {s.id:s.to_dict() for s in db.get_all(refs) if s.exists}
        batch = db.batch()
        count = 0
        for x, ref in zip(group, refs):
            if existing.get(ref.id, {}).get("status") == "ready":
                continue
            prior=existing.get(ref.id, {}).get("art",{})
            art={**x["art"],**prior}
            batch.set(ref, ready_fields(art, x["vector"], x.get("image_sha256")), merge=True)
            count += 1
        if count:
            batch.commit()
            imported += count
    print("imported", imported, "ready documents; existing vectors untouched", flush=True)

def discover(db, pages, kind="painting"):
    from build_embeddings import API, HEAD, eligible, compact, requests
    from google.cloud import firestore
    state = db.collection(STATE).document("cma" if kind=="painting" else "cma_japanese_woodblocks")
    previous = state.get().to_dict() or {}
    resume = previous.get("resumeAfter")
    if resume and resume > datetime.now(timezone.utc):
        print("catalog scan complete; waiting until next weekly rescan", flush=True)
        return
    offset = int(previous.get("offset", 0))
    col = db.collection(COLLECTION)
    for _ in range(pages):
        params=dict(cc0=1,has_image=1,type="Painting" if kind=="painting" else "Print",skip=offset,limit=80)
        if kind!="painting":params.update(department="Japanese Art",technique="woodblock")
        params["fields"]="id,title,type,share_license_status,url,images,creators,creation_date,creation_date_earliest,creation_date_latest,culture,technique,department,collection,support_materials"
        if kind!="painting":params["limit"]=48
        for attempt in range(3):
            try:
                r=requests.get(API,params=params,headers=HEAD,timeout=(8,25))
                r.raise_for_status()
                break
            except requests.RequestException:
                if attempt==2:raise
                time.sleep(2**attempt)
        payload = r.json()
        raw = payload["data"]
        arts = {doc_id(a):enriched_art(compact(a),a) for a in raw if eligible(a)}
        refs = [col.document(i) for i in arts]
        existing = {s.id:s.to_dict() for s in db.get_all(refs,field_paths=["art.source_metadata","art.tags","status"]) if s.exists} if refs else {}
        batch = db.batch()
        for ref in refs:
            if ref.id not in existing:
                batch.set(ref, dict(art=arts[ref.id], tags=arts[ref.id]["tags"], status="pending", woodblockPending=kind!="painting", attempts=0,
                                    discoveredAt=firestore.SERVER_TIMESTAMP))
            elif existing[ref.id].get("art",{}).get("source_metadata") != arts[ref.id]["source_metadata"]:
                batch.set(ref,dict(art=arts[ref.id],tags=arts[ref.id]["tags"]),merge=True)
        next_offset = offset + len(raw)
        done = not raw or next_offset >= int(payload["info"]["total"])
        batch.set(state, dict(offset=0 if done else next_offset,
                              resumeAfter=datetime.now(timezone.utc)+timedelta(days=7) if done else None,
                              updatedAt=firestore.SERVER_TIMESTAMP), merge=True)
        batch.commit()
        print("catalog offset", offset, "new", len(refs)-len(existing), flush=True)
        if done:
            break
        offset = next_offset
        time.sleep(.3)

def embed(db, limit, batch_size):
    from google.cloud.firestore_v1.base_query import FieldFilter
    from google.cloud import firestore
    from build_embeddings import fetch, torch, AutoModel, AutoProcessor, np, eligible
    col = db.collection(COLLECTION)
    urgent = list(col.where(filter=FieldFilter("priority", "==", True)).limit(limit).stream())
    pending = [x for x in urgent if x.to_dict().get("status")=="pending"]
    seen={x.id for x in pending}
    quota=min(limit-len(pending),max(1,(limit+3)//4))
    if quota>0:
        prints=col.where(filter=FieldFilter("woodblockPending","==",True)).limit(limit).stream()
        added=0
        for snap in prints:
            if snap.id not in seen and snap.to_dict().get("status")=="pending":
                pending.append(snap);seen.add(snap.id);added+=1
                if added>=quota:break
    if len(pending)<limit:
        ordinary=col.where(filter=FieldFilter("status","==","pending")).limit(limit).stream()
        for snap in ordinary:
            if snap.id not in seen:
                pending.append(snap);seen.add(snap.id)
                if len(pending)>=limit:break
    if not pending:
        print("no pending artworks", flush=True)
        return
    torch.set_num_threads(min(8, os.cpu_count() or 4))
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    model = AutoModel.from_pretrained(MODEL, trust_remote_code=False, use_safetensors=True).to(device).eval()
    processor = AutoProcessor.from_pretrained(MODEL, trust_remote_code=False)
    successes = failures = 0
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as threads:
        for start in range(0, len(pending), batch_size):
            group = pending[start:start+batch_size]
            records = [s.to_dict() for s in group]
            artworks = [r.get("art") for r in records]
            results = list(threads.map(lambda a: fetch(a) if a and eligible(a) else None, artworks))
            good = [(s,r) for s,r in zip(group,results) if r]
            vectors = []
            if good:
                inputs = {k:v.to(device) for k,v in processor(images=[r[1] for _,r in good], return_tensors="pt").items()}
                with torch.inference_mode():
                    features = model.get_image_features(**inputs)
                    if not isinstance(features, torch.Tensor):
                        features = features.pooler_output
                    matrix = torch.nn.functional.normalize(features.float(),dim=-1).cpu().numpy()
                if matrix.shape != (len(good), DIM) or not np.isfinite(matrix).all():
                    raise RuntimeError("invalid embedding output")
                vectors = [vector_values(v) for v in matrix]
            write = db.batch()
            for (snap,(art,_,sha)),v in zip(good,vectors):
                write.set(snap.reference, ready_fields(art, v, sha), merge=True)
                successes += 1
            for snap,record,result in zip(group,records,results):
                if result is not None:
                    continue
                attempts = int(record.get("attempts",0))+1
                write.set(snap.reference, dict(attempts=attempts, priority=False if attempts>=3 else bool(record.get("priority")), woodblockPending=False if attempts>=3 else bool(record.get("woodblockPending")), status="failed" if attempts>=3 else "pending",
                                             updatedAt=firestore.SERVER_TIMESTAMP), merge=True)
                failures += 1
            write.commit()
            print("embedded",successes,"failed attempts",failures,flush=True)
    if successes == 0 and failures:
        raise RuntimeError("all available image requests failed")

def main():
    p = argparse.ArgumentParser()
    p.add_argument("--import-local", action="store_true")
    p.add_argument("--pages", type=int, default=3)
    p.add_argument("--print-pages", type=int, default=0)
    p.add_argument("--limit", type=int, default=200)
    p.add_argument("--batch", type=int, default=8)
    a = p.parse_args()
    if not 0<=a.pages<=10 or not 0<=a.print_pages<=10 or not 0<=a.limit<=500 or not 1<=a.batch<=32:
        p.error("limits exceeded")
    db = db_client()
    if a.import_local:
        import_local(db, ROOT/"embeddings.json")
    else:
        if a.pages: discover(db, a.pages)
        if a.print_pages: discover(db,a.print_pages,"woodblock")
        if a.limit: embed(db, a.limit, a.batch)

if __name__ == "__main__":
    main()
