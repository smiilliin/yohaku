# Private user accounts
Use a separate Firebase project for Firebase Authentication and the private user Firestore. Do not use yohaku-2964c: its GitHub worker has permission to read artwork project documents through IAM, which bypasses Firestore security rules. The user project receives no collector service account or GitHub WIF binding.

1. Create a dedicated user Firebase project and Standard Firestore in production/locked mode.
2. Authentication > Sign-in methods > Google, enable provider. Register a Web app.
3. In Authentication > Settings > Authorized domains add localhost and 127.0.0.1 for local development (only use localhost if 127.0.0.1 is not supported); add your actual HTTPS domain before deployment.
4. In user project's Firestore Rules, paste and publish firestore.users.rules. Verify exact project ID before publishing. Do not deploy these rules into the artworks project.
5. Copy firebase.user-config.example.json to firebase.user-config.json and fill the user's web app Firebase config. This is browser-public config, not a service account key. Local config is ignored by Git. The server returns only approved fields, and explicitly rejects the artwork project.
6. Launch node server.mjs or connect-firebase.ps1 -Serve. Tap profile icon to sign in. Explicit login merges current guest favorites with the account; signed-in favorites remain separate from local guest preferences.

Artwork IDs are source-qualified for AIC and Met (aic_ID and met_ID); legacy Cleveland numeric IDs remain unchanged. The rules validate the provider and official artwork URLs, with a single explicit exception for the CC0 hosted Basket of Apples image. Existing accounts and favorites need no migration. Viewed and less-recommended histories remain device-local.

Collections: users/{uid}, users/{uid}/likes/{artId}, users/{uid}/follows/{encodedName}. Rules deny anonymous and cross-user reads/writes. A signed-out browser never uses another account's cached favorites. Artwork-priority is a boolean on the artwork document in the separate public-art Firestore, not a user identifier. The loopback local server validates and rate-limits priority requests; do not expose this write endpoint publicly until real server-side user authorization and distributed rate limiting are implemented.
