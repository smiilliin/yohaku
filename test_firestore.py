import unittest
from firestore_common import DIM, doc_id, sample_key, vector_values, source_metadata, metadata_tags, enriched_art
class SchemaTests(unittest.TestCase):
    def test_document_identity(self):
        self.assertEqual(doc_id({"id":123}),"cma_123")
        with self.assertRaises(ValueError): doc_id({"id":"../secret"})
        self.assertEqual(sample_key("cma_123"),sample_key("cma_123"))
        self.assertLess(sample_key("cma_123"),1)
    def test_real_vector_validation(self):
        self.assertEqual(len(vector_values([1]+[0]*(DIM-1))),DIM)
        for bad in ([0]*DIM,[1]*DIM,[1], [float("nan")]*DIM):
            with self.assertRaises(ValueError): vector_values(bad)
    def test_museum_metadata(self):
        result=enriched_art({"id":1},{"culture":["France, 19th century"],"creation_date_earliest":1880,
            "creation_date_latest":1885,"technique":"oil on canvas","collection":"Modern European Painting"})
        self.assertEqual(result["id"],1)
        self.assertIn("medium:oil",result["tags"])
        self.assertIn("culture:france",result["tags"])
        self.assertIn("century:19",result["tags"])
        self.assertNotIn("genre:landscape",result["tags"])
        self.assertNotIn("century:19",metadata_tags({"creation_date_earliest":1890,"creation_date_latest":1910}))
        self.assertEqual(metadata_tags(source_metadata({})),[])
if __name__=="__main__": unittest.main()
