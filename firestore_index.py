"""Create the required vector index in the explicitly selected project, if absent."""
import os
from firestore_common import COLLECTION, DIM
def main():
    from google.cloud.firestore_admin_v1 import FirestoreAdminClient
    from google.api_core.exceptions import AlreadyExists
    project=os.environ.get("YOHAKU_FIREBASE_PROJECT","").strip()
    if not project: raise RuntimeError("Set YOHAKU_FIREBASE_PROJECT")
    parent=f"projects/{project}/databases/(default)/collectionGroups/{COLLECTION}"
    admin=FirestoreAdminClient()
    for index in admin.list_indexes(parent=parent):
        if any(f.field_path=="embedding" and f.vector_config.dimension==DIM for f in index.fields):
            print("index exists:",index.state.name)
            return
    try:
        op=admin.create_index(parent=parent,index={"query_scope":"COLLECTION",
                     "fields":[{"field_path":"embedding","vector_config":{"dimension":DIM,"flat":{}}}]})
        print("Index creation requested. Waiting up to 5 minutes.",flush=True)
        print("index:",op.result(timeout=300).state.name)
    except AlreadyExists:
        print("index already requested")
if __name__=="__main__":
    main()
