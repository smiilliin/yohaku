"""Build a compact, public CC0 discovery reserve from CMA's official open-access JSON.
No image downloads, embeddings, user records, or Firestore writes are needed.
Usage: python build_reserve.py /path/to/data.json reserve
Official source: https://github.com/ClevelandMuseumArt/openaccess
"""
import argparse, hashlib, json, math, random, re
from pathlib import Path
from urllib.parse import urlsplit

EXCLUDED = re.compile(r"\b(?:text page|blank page|calligraphy|manuscript|tuti[- ]nama|tales of a parrot|folio|page from|leaf\s+\d+)\b", re.I)

def creator_name(creator):
    """Bulk JSON uses description; the live API uses name."""
    name = creator.get("name")
    if isinstance(name, str) and name.strip():
        return name.strip()
    description = creator.get("description")
    if not isinstance(description, str):
        return None
    # Strip only the final nationality/lifetime suffix, including nested
    # uncertainty markers. Preserve alternate names inside earlier parentheses.
    name = re.sub(r"\s+\((?:[^()]|\([^()]*\))*\)$", "", description.strip())
    return name if name and name.casefold() not in {"anonymous", "unknown", "unknown artist", "workshop", "studio"} else None

def compact(record):
    if record.get("share_license_status") != "CC0":
        return
    kind = record.get("type")
    department = record.get("department") or ""
    technique = record.get("technique") or ""
    if kind != "Painting" and not (
        kind == "Print" and department == "Japanese Art" and "woodblock" in technique.lower()
    ):
        return
    title = record.get("title") or "Untitled"
    if EXCLUDED.search(title) or not isinstance(record.get("id"), int):
        return
    web = (record.get("images") or {}).get("web") or {}
    try:
        width, height = float(web["width"]), float(web["height"])
        if not (math.isfinite(width) and math.isfinite(height) and width > 0 and height > 0 and width / height <= 2.2 and height / width <= 4):
            return
        image, source = urlsplit(web["url"]), urlsplit(record["url"])
        if image.scheme != "https" or image.hostname != "openaccess-cdn.clevelandart.org" or image.query or image.fragment or image.username or image.password or image.port not in (None, 443):
            return
        if source.scheme != "https" or source.hostname not in ("clevelandart.org", "www.clevelandart.org") or source.username or source.password or source.port not in (None, 443):
            return
    except (KeyError, TypeError, ValueError, ZeroDivisionError):
        return
    creators = [{"name": name, "role": c.get("role") or ""} for c in (record.get("creators") or []) if isinstance(c, dict) and (name := creator_name(c))]
    tags = list(dict.fromkeys([*filter(None, [department, technique]), *[x for x in (record.get("culture") or []) if isinstance(x, str)]]))[:10]
    return dict(id=record["id"], title=title, share_license_status="CC0", type=kind,
                url=record["url"], images={"web":dict(url=web["url"],width=int(width),height=int(height))},
                creators=creators, creation_date=record.get("creation_date") or "",
                department=department, technique=technique, tags=tags)

def dump(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode()

def build(source, output, page_size=128):
    data = json.loads(Path(source).read_bytes())
    rows = {}
    for record in data:
        row = compact(record)
        if row:
            rows[row["id"]] = row
    items = sorted(rows.values(),key=lambda x:x["id"])
    random.Random(20261228).shuffle(items)
    output = Path(output); output.mkdir(parents=True, exist_ok=True)
    manifest = {"version":1,"source":"Cleveland Museum of Art Open Access","count":len(items),"shards":[]}
    for i in range(0,len(items),page_size):
        chunk=items[i:i+page_size]; raw=dump({"data":chunk})
        name="reserve-"+hashlib.sha256(raw).hexdigest()[:16]+".json"
        (output/name).write_bytes(raw)
        manifest["shards"].append({"file":name,"ids":[str(a["id"]) for a in chunk]})
    (output/"manifest.json").write_bytes(dump(manifest))
    print("reserve works:",len(items),"shards:",len(manifest["shards"]),"bytes:",sum(p.stat().st_size for p in output.glob("*.json")))

if __name__ == "__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source");parser.add_argument("output")
    args=parser.parse_args(); build(args.source,args.output)
