import json, tempfile, unittest
from pathlib import Path
from catalog_policy import eligible, discover_allowed, image_dimensions, with_image_dimensions
from export_hosting import export_catalog
from firestore_common import DIM, MODEL

def art(i,w=None,h=None):
    return dict(id=i,title=f"Work {i}",type="Painting",share_license_status="CC0",
                creators=[{"name":"Artist","role":"artist"}],url=f"https://clevelandart.org/art/{i}",
                images={"web":{"url":f"https://openaccess-cdn.clevelandart.org/{i}/web.jpg","width":w,"height":h}})

class RatioTests(unittest.TestCase):
    def test_asymmetric_inclusive(self):
        for w,h,accepted in [(220,100,True),(221,100,False),(100,400,True),(100,401,False),(269,1004,True),(678,374,True),(0,100,False),(None,None,False),(float('inf'),1,False),('220','100',True)]:
            a=art(1,w,h)
            self.assertTrue(eligible(a))
            self.assertEqual(discover_allowed(a),accepted)
    def test_record_decoded_dimensions_preserves_original(self):
        original=art(1)
        updated=with_image_dimensions(original,400,200)
        self.assertIsNone(image_dimensions(original))
        self.assertEqual(image_dimensions(updated),(400,200))
        self.assertEqual(updated['images']['web']['url'],original['images']['web']['url'])
    def test_export_search_and_vectors_stay_complete(self):
        artwork=[art(1,220,100),art(2,221,100),art(3,100,400),art(4,100,401),art(5)]
        records=[dict(art=a,status="ready",model=MODEL,embedding=[1]+[0]*(DIM-1)) for a in artwork]
        with tempfile.TemporaryDirectory() as folder:
            p=Path(folder);self.assertEqual(export_catalog(records,p),5)
            manifest=json.loads((p/'manifest.json').read_bytes())
            self.assertEqual(manifest['count'],5)
            self.assertEqual({i for s in manifest['shards'] for i in s['ids']},{'1','2','3','4','5'})
            self.assertEqual({i for s in manifest['shards'] for i in s['discoverIds']},{'1','3'})
            search=json.loads((p/manifest['searchFile']).read_bytes())
            self.assertEqual(len(search['items']),5)
            self.assertEqual(sum(len(json.loads((p/s['file']).read_bytes())['items']) for s in manifest['shards']),5)

if __name__=='__main__':unittest.main()
