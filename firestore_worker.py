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
        existing = {s.id:s.to_dict() for s in db.get_all(refs,field_paths=["art.source_metadata","art.tags","art.images.web","status"]) if s.exists} if refs else {}
        batch = db.batch()
        for ref in refs:
            if ref.id not in existing:
                batch.set(ref, dict(art=arts[ref.id], tags=arts[ref.id]["tags"], status="pending", woodblockPending=kind!="painting", attempts=0,
                                    discoveredAt=firestore.SERVER_TIMESTAMP))
            elif existing[ref.id].get("art",{}).get("source_metadata") != arts[ref.id]["source_metadata"]:
                # Preserve actual pixel dimensions of the same previously embedded image.
                from catalog_policy import image_dimensions
                old=existing[ref.id].get("art",{})
                old_web=(old.get("images") or {}).get("web") or {}
                new_web=arts[ref.id]["images"]["web"]
                if image_dimensions(old) and old_web.get("url")==new_web.get("url"):
                    new_web.update(width=old_web["width"],height=old_web["height"])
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

def store_extra(db, arts, state=None, state_update=None, featured=False):
    """Batch only public artwork fields; do not overwrite existing ready embeddings."""
    from google.cloud import firestore
    col=db.collection(COLLECTION)
    records={doc_id(a):a for a in arts}
    refs=[col.document(k) for k in records]
    existing={snap.id:snap.to_dict() for snap in db.get_all(refs) if snap.exists} if refs else {}
    write=db.batch()
    added=0
    for ref in refs:
        a=records[ref.id]
        old=existing.get(ref.id)
        if old is None:
            prefix=ref.id.split("_",1)[0]
            write.set(ref,dict(art=a,tags=a.get("tags",[]),status="pending",priority=featured,
                               aicPending=prefix=="aic",metPending=prefix=="met",attempts=0,
                               discoveredAt=firestore.SERVER_TIMESTAMP))
            added+=1
        elif featured and old.get("status")=="pending" and not old.get("priority"):
            write.update(ref,{"priority":True})
    if state is not None:
        write.set(state,dict(state_update,updatedAt=firestore.SERVER_TIMESTAMP),merge=True)
    if refs or state is not None:write.commit()
    print("new museum records",added,"of",len(refs),flush=True)
    return list(records)

def discover_extra(db, source, pages, featured_only=False):
    """Bounded independent cursor for each museum, with weekly rescan allowance."""
    from museum_sources import aic_inventory, met_page, featured, aic_cdn_available
    from google.cloud import firestore
    state=db.collection(STATE).document(source)
    prior=state.get().to_dict() or {}
    if featured_only or not prior.get("seeded"):
        seeds=featured(source)
        ids=store_extra(db,seeds,state,{"seeded":True},featured=True)
        print(source,"featured records",ids,flush=True)
        if featured_only: return ids
    if not pages:return []
    if prior.get("resumeAfter") and prior["resumeAfter"]>datetime.now(timezone.utc):return []
    page_size=48 if source=="aic" else 24
    cursor=int(prior.get("offset",0))
    if source=="aic":
        inventory=aic_inventory()
        # Stable source IDs (not row offsets) avoid shifts when monthly dumps change.
        remaining=[a for a in inventory if int(a["id"].split("_")[1])>cursor]
        probe=next((a for a in remaining if a["id"]!="aic_111436"),None)
        if probe is not None and not aic_cdn_available(probe):
            print("AIC IIIF currently unavailable; cursor preserved, no pending jobs queued",flush=True)
            return []
        for p in range(pages):
            arts=remaining[p*page_size:(p+1)*page_size]
            done=len(remaining)<=(p+1)*page_size
            if arts:cursor=int(arts[-1]["id"].split("_")[1])
            store_extra(db,arts,state,dict(offset=0 if done else cursor,
                resumeAfter=datetime.now(timezone.utc)+timedelta(days=7) if done else None))
            if done:break
    elif source=="met":
        for _ in range(pages):
            arts,count,total=met_page(cursor,page_size)
            nxt=cursor+count
            done=not count or nxt>=total
            store_extra(db,arts,state,dict(offset=0 if done else nxt,
                resumeAfter=datetime.now(timezone.utc)+timedelta(days=7) if done else None))
            if done:break
            cursor=nxt
    return []

def embed(db, limit, batch_size, only_ids=None):
    from google.cloud.firestore_v1.base_query import FieldFilter
    from google.cloud import firestore
    from build_embeddings import fetch, torch, AutoModel, AutoProcessor, np, eligible
    col = db.collection(COLLECTION)
    if only_ids is not None:
        refs=[col.document(i) for i in only_ids]
        pending=[x for x in db.get_all(refs) if x.exists and x.to_dict().get("status")=="pending"] if refs else []
        pending=pending[:limit]
    else:
        urgent = list(col.where(filter=FieldFilter("priority", "==", True)).limit(limit).stream())
        pending = [x for x in urgent if x.to_dict().get("status")=="pending"]
        seen={x.id for x in pending}
        # Reserve one quarter of the total quota per source when inventory exists.
        for flag in ("woodblockPending","aicPending","metPending"):
            quota=min(limit-len(pending),max(1,(limit+3)//4))
            if quota<=0:break
            added=0
            for snap in col.where(filter=FieldFilter(flag,"==",True)).limit(limit).stream():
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
                write.set(snap.reference, dict(attempts=attempts, priority=False if attempts>=3 else bool(record.get("priority")), woodblockPending=False if attempts>=3 else bool(record.get("woodblockPending")), aicPending=False if attempts>=3 else bool(record.get("aicPending")), metPending=False if attempts>=3 else bool(record.get("metPending")), status="failed" if attempts>=3 else "pending",
                                             updatedAt=firestore.SERVER_TIMESTAMP), merge=True)
                failures += 1
            write.commit()
            print("embedded",successes,"failed attempts",failures,flush=True)
    if successes == 0 and failures:
        raise RuntimeError("all available image requests failed")

def backfill_dimensions(db, limit):
    """One-time bounded image-only repair of ready works missing pixel dimensions.

    This does not load the model, recompute embeddings, or change artwork eligibility.
    Fetch only existing, verified public artwork URLs and update only width/height.
    """
    from google.cloud.firestore_v1.base_query import FieldFilter
    from build_embeddings import fetch
    from catalog_policy import eligible, image_dimensions
    col=db.collection(COLLECTION)
    candidates=[]
    for snap in col.where(filter=FieldFilter("status","==","ready")).select(["art"]).stream():
        a=snap.to_dict().get("art") or {}
        if eligible(a) and not image_dimensions(a):
            candidates.append((snap,a))
            if len(candidates)>=limit:break
    count=0
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as threads:
        for (snap,_),result in zip(candidates,threads.map(fetch,[a for _,a in candidates])):
            if result is None:continue
            art,_,_=result
            web=art["images"]["web"]
            # Optimistic precondition prevents applying dimensions after a concurrent image change.
            snap.reference.update({"art.images.web.width":web["width"],"art.images.web.height":web["height"]},
                                  option=db.write_option(last_update_time=snap.update_time))
            count+=1
    print("dimension backfill",count,"of",len(candidates),"verified, embeddings untouched",flush=True)


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--import-local", action="store_true")
    p.add_argument("--backfill-dimensions", action="store_true", help="Repair missing actual image width/height only; limit controls downloads")
    p.add_argument("--pages", type=int, default=3)
    p.add_argument("--print-pages", type=int, default=0)
    p.add_argument("--aic-pages", type=int, default=0)
    p.add_argument("--met-pages", type=int, default=0)
    p.add_argument("--featured-only", action="store_true", help="Ingest and embed only verified famous paintings from the new museums")
    p.add_argument("--limit", type=int, default=200)
    p.add_argument("--batch", type=int, default=8)
    a = p.parse_args()
    if not 0<=a.pages<=10 or not 0<=a.print_pages<=10 or not 0<=a.aic_pages<=3 or not 0<=a.met_pages<=3 or not 0<=a.limit<=500 or not 1<=a.batch<=32:
        p.error("limits exceeded")
    db = db_client()
    if a.backfill_dimensions:
        if a.limit:backfill_dimensions(db,a.limit)
    elif a.import_local:
        import_local(db, ROOT/"embeddings.json")
    elif a.featured_only:
        ids=[]
        for source in ("aic","met"):
            ids.extend(discover_extra(db,source,0,featured_only=True))
        if a.limit: embed(db,a.limit,a.batch,only_ids=ids)
    else:
        if a.pages: discover(db, a.pages)
        if a.print_pages: discover(db,a.print_pages,"woodblock")
        for source,pages in (("aic",a.aic_pages),("met",a.met_pages)):
            if pages:
                try:discover_extra(db,source,pages)
                except Exception as exc:print(source,"discovery unavailable",type(exc).__name__,flush=True)
        if a.limit: embed(db, a.limit, a.batch)

if __name__ == "__main__":
    main()
