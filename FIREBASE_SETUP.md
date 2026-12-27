# Yohaku Firestore integration
The existing local prototype still functions without Firebase. No cloud service is provisioned by this code. Preferences remain in browser localStorage. Use a dedicated Yohaku Firebase project, Firestore Standard / Native mode, production (locked) rules. No Storage bucket. No credentials in repository or browser.

1. Set YOHAKU_FIREBASE_PROJECT to the project ID. Authenticate on your own computer with Application Default Credentials (gcloud auth application-default login, or a dedicated service account using an authorized local credential file kept outside this repository). Give the worker only Cloud Datastore User / required Firestore read-write permissions. For deployed reader use a separate read-only identity. Never grant browser access to service credentials.
2. Install into existing Python environment:
   .\.venv-embed\Scripts\python.exe -m pip install google-cloud-firestore
   Or use uv pip install --python .venv-embed\Scripts\python.exe google-cloud-firestore.
3. Create the vector index in the dedicated project:
   gcloud firestore indexes composite create --project=YOUR_PROJECT_ID --collection-group=yohaku_artworks_v1 --query-scope=COLLECTION --field-config='field-path=embedding,vector-config={"dimension":"768","flat":{}}'
   Alternatively use the included firestore.indexes.json in Firebase CLI configuration for a new project. Do not overwrite rules/indexes of another project.
4. Import existing real embeddings once:
   $env:YOHAKU_FIREBASE_PROJECT="YOUR_PROJECT_ID"
   .\.venv-embed\Scripts\python.exe firestore_worker.py --import-local
   Existing ready records are skipped. A fresh scan can be smoke tested:
   .\.venv-embed\Scripts\python.exe firestore_worker.py --pages 1 --limit 8
5. To use remote recommendations:
   $env:YOHAKU_FIRESTORE_PYTHON=(Resolve-Path .\.venv-embed\Scripts\python.exe).Path
   node server.mjs
   This is a loopback prototype, not a production-authenticated API. The server only fetches bounded candidates (nearest to up to six liked works, followed artists and random samples). Browser reranks with its existing recommendation policy. If cloud isn't configured or fails it falls back to the existing embeddings.json. No private keys are served.
6. For scheduled ingestion: create a private GitHub repository for Yohaku, commit the source (not embeddings, env or key files) and the workflow. Configure Workload Identity Federation restricted to this repository and default branch, and a dedicated Firestore worker identity. Set repository variables YOHAKU_FIREBASE_PROJECT, GCP_WORKLOAD_IDENTITY_PROVIDER and GCP_SERVICE_ACCOUNT. Enable Actions and run the workflow manually first. The daily cron is 04:19 KST; scheduling may be delayed. Cache model weights. The workflow is disabled until all variables are configured.
   https://docs.cloud.google.com/iam/docs/workload-identity-federation-with-deployment-pipelines
   https://firebase.google.com/docs/firestore/vector-search

Schema: yohaku_artworks_v1/cma_ID holds public CC0 artwork, embedding, model, status, attempts, artistKey and sampleKey; yohaku_ingest_v1/cma holds cursor. Worker reads at most 3 pages (240 records), tries up to 200 pending images per day, checkpoints metadata/cursor atomically, writes successful vector batches, retries failed downloads on later runs up to 3 times. Weekly rescans after source exhaustion discover new published artworks. The only current provider is Cleveland Museum of Art (~4,000 source paintings); expansion to other open-access museums needs separate adapters. No artwork-specific on-demand priority yet. If a workflow times out, completed batches remain in Firestore. User preferences are not stored in Firestore.

Artwork metadata: source_metadata keeps museum-provided culture, creation-date bounds, technique, department, collection and support materials. tags normalizes fields without inventing genres. Existing ready artworks are enriched during discovery with no vector recalculation. A future ranking experiment can use these tags; current feed ranker remains image-based.

Windows shortcut (after installing Firestore SDK): run .\connect-firebase.ps1 -Import -Index once. Then .\connect-firebase.ps1 -Serve to launch the local backend. Run .\connect-firebase.ps1 -RunWorker to manually test the daily batch. This shortcut checks the dedicated project ID and uses the local JSON without exposing its content. For a different project, use ADC instructions above. Prefer keeping keys outside the repo and never commit them.
\nFor this dedicated project, setup-gcp-wif.sh creates a keyless CI identity with read/list/create/update permissions only, restricted to owner ID 121614843, smiilliin/yohaku, main and the collection workflow. Run it once using the project owner's Cloud Shell. The script prints the 3 non-secret variables. The separate keepalive workflow runs weekly; it creates a marker commit only when the repository is public and the latest main commit is at least 40 days old.\n