import unittest, tempfile, json, hashlib, re
from pathlib import Path
from catalog_policy import eligible, BASKET_URL, BASKET_PROVENANCE
from firestore_common import doc_id, MODEL, DIM
from museum_sources import aic_art, met_art
from export_hosting import export_catalog, ASSETS

def sample_aic(id=111436):
    return dict(id=id,title="The Basket of Apples",artist_title="Paul Cezanne",date_display="c. 1893",
                artwork_type_title="Painting",is_public_domain=True,
                image_id="52ac8996-3460-cf71-cb42-5c4d0aa29b74",iiif_url="https://www.artic.edu/iiif/2")
def sample_met():
    return dict(objectID=435883,title="Still Life with Apples and Pears",artistDisplayName="Paul Cezanne",
                objectDate="1891-92",objectName="Painting",classification="Paintings",isPublicDomain=True,
                primaryImageSmall="https://images.metmuseum.org/CRDImages/ep/web-large/DP-14936-049.jpg")

class SourceTests(unittest.TestCase):
    def test_identity_and_policy(self):
        a=aic_art(sample_aic())
        self.assertEqual(doc_id(a),"aic_111436")
        self.assertEqual(a["images"]["web"]["url"],BASKET_URL)
        self.assertEqual(a["image_provenance"],BASKET_PROVENANCE)
        self.assertTrue(eligible(a))
        self.assertIsNone(aic_art(dict(sample_aic(),is_public_domain=False)))
        self.assertIsNone(aic_art(dict(sample_aic(),iiif_url="https://evil.example/iiif")))
        self.assertFalse(eligible(dict(a,id="aic_2")))
        self.assertFalse(eligible(dict(a,images={"web":{"url":"https://yohaku-2964c.web.app/not-basket.jpg"}})))
        b=aic_art(sample_aic(2));self.assertTrue(eligible(b))
        m=met_art(sample_met())
        self.assertEqual(doc_id(m),"met_435883")
        self.assertIsNotNone(met_art(dict(sample_met(),primaryImageSmall="https://images2.metmuseum.org/CRDImages/ep/web-large/test.jpg")))
        self.assertIsNone(met_art(dict(sample_met(),isPublicDomain=False)))
        self.assertIsNone(met_art(dict(sample_met(),primaryImageSmall="https://evil.example/image.jpg")))
        self.assertEqual(doc_id({"id":111436}),"cma_111436")
    def test_export_different_museums(self):
        a=aic_art(sample_aic());m=met_art(sample_met())
        c=dict(id=111436,title="CMA artwork",type="Painting",share_license_status="CC0",creators=[dict(name="Other",role="artist")],url="https://clevelandart.org/art/1",images={"web":{"url":"https://openaccess-cdn.clevelandart.org/1/a.jpg"}})
        docs=[dict(art=x,status="ready",model=MODEL,embedding=[1]+[0]*(DIM-1)) for x in (a,m,c)]
        with tempfile.TemporaryDirectory() as d:
            target=Path(d);self.assertEqual(export_catalog(docs,target),3)
            manifest=json.loads((target/"manifest.json").read_text(encoding="utf-8"))
            self.assertEqual(manifest["extraArtistNames"],{"paul cezanne":"Paul Cezanne"})
            ids=[i for shard in manifest["shards"] for i in shard["ids"]]
            self.assertCountEqual(ids,["111436","aic_111436","met_435883"])
            items=[x for s in manifest["shards"] for x in json.loads((target/s["file"]).read_text(encoding="utf-8"))["items"]]
            self.assertEqual(next(x for x in items if x["art"]["id"]=="aic_111436")["art"]["image_provenance"],BASKET_PROVENANCE)
            search_file=manifest["searchFile"]
            self.assertRegex(search_file,r"^search-[0-9a-f]{16}\.json$")
            raw=(target/search_file).read_bytes()
            self.assertEqual(search_file,f"search-{hashlib.sha256(raw).hexdigest()[:16]}.json")
            search=json.loads(raw)
            self.assertEqual(search["version"],1)
            self.assertCountEqual([str(x["id"]) for x in search["items"]],ids)
            self.assertTrue(all("q" not in x and "embedding" not in x for x in search["items"]))
            self.assertEqual({p.name for p in target.iterdir()}, {"manifest.json", search_file, *(s["file"] for s in manifest["shards"])})
        self.assertIn("aic-111436.jpg",ASSETS)
        self.assertIn("museum-extra.mjs",ASSETS)
        self.assertIn("artwork-search.mjs",ASSETS)

if __name__=="__main__":unittest.main()
