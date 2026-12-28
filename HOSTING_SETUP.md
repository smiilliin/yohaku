# Yohaku — Firebase Hosting (Spark)

Production: https://yohaku-2964c.web.app/

No Node/Python server runs on Hosting. The app queries Cleveland Museum's public CC0 API directly and searches the additional museums' exported public catalog for artist lookup and galleries. Artwork keyword search uses a separate immutable content-hashed vector-free metadata index across all three harvested collections, with title, artist, category and tags plus common Korean aliases. Explicit Search submits bounded CC0 keyword requests to Cleveland Museum's official API; ordinary typing searches the cached public metadata locally and does not issue museum API requests. The scheduled collector keeps the Firestore vector catalog, then exports only validated public artwork records and int8 vectors into 16 content-hashed shards, with the manifest identifying artwork IDs and artist names. The browser ranks locally, prioritizing liked and negative anchor shards, followed-artist shards, and shards with previously unseen works. Viewed artworks are suppressed for 90 days; confirmed negative feedback reduces visually or semantically similar recommendations. Viewing history remains device-local. Negative preferences sync through the private per-UID user project when signed in, otherwise remain device-local; guest preferences merge only on explicit sign-in. No preference IDs are sent to a recommendation server. Likes without embeddings join recommendations as the collector completes those artworks; the local-only priority endpoint is deliberately disabled in static production. User data remains UID-restricted in the separate yohaku-users project. The daily export contains public artwork data only, never account preference records.

## Build / deploy

Run from the checkout root with the existing authorized artwork project ADC (never add credentials to Git):
- set YOHAKU_FIREBASE_PROJECT=yohaku-2964c
- python export_hosting.py
- python deploy_hosting.py

The build uses an explicit asset allowlist. The public Firebase Web SDK configuration comes from the ignored local firebase.user-config.json, or the deployed public user-config.json. It verifies the user project; it never reads personal Firestore documents or copies service account JSON. hosting-public/ is ignored. The deploy script validates the exact manifest and asset list and uses the documented Hosting API. It uploads only new compressed file hashes and finalizes a version before releasing it. firebase.json documents the corresponding Hosting config and is also compatible with Firebase CLI.

The scheduled workflow auto-publishes if YOHAKU_HOSTING_ENABLED=true. The existing restricted WIF identity needs Firebase Hosting Admin only in the artwork project (in addition to the existing narrow catalog permissions). No service account key or access to the user project is required. The Google sign-in domain yohaku-2964c.web.app is authorized in the user project. Keep both projects on Spark. Firebase Hosting quotas apply; images are normally loaded from the museum CDN; an explicitly allowlisted CC0 featured image may be served directly for reliability. For a PWA install, open the live URL in Safari and use Share → Add to Home Screen.

Local development remains supported: use connect-firebase.ps1 -Serve. runtime.mjs defaults to local mode; the Hosting build sets it to true only in the output folder.

## Request protection

The browser limits museum API calls to 24 per rolling minute, caches repeated requests for five minutes, bounds request parameters and response size, and backs off after 429/503. These are cooperative client safeguards, not IP/DDoS protection. The static catalog files are content-hashed and cached; no public server or Firestore artwork-read endpoint exists. User Firebase rules default-deny and permit individual account data only. The separate Spark project may suspend service when the free quota is reached; it does not automatically bill. App Check is the next server-side attestation layer; enable enforcement only after testing real browsers and reviewing valid/invalid request metrics. Public Hosting itself is not protected by App Check.

App Check: production domain only, score-based reCAPTCHA Enterprise provider, 6-hour token TTL. The public site key is included only in the generated Web SDK configuration, not a private key. Monitor valid/invalid requests before enabling enforcement; local development does not request production tokens.
