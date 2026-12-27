#!/usr/bin/env bash
# Run once in Google Cloud Shell as the owner of the dedicated Yohaku Firebase project.
set -euo pipefail
PROJECT="yohaku-2964c"
REPO="smiilliin/yohaku"
OWNER_ID="121614843"
SA_NAME="yohaku-ingest"
ROLE_ID="yohakuIngest"
POOL="yohaku-github"
PROVIDER="actions"
SA="${SA_NAME}@${PROJECT}.iam.gserviceaccount.com"
gcloud services enable iam.googleapis.com iamcredentials.googleapis.com sts.googleapis.com --project="$PROJECT"
NUMBER=$(gcloud projects describe "$PROJECT" --format='value(projectNumber)')
if ! gcloud iam service-accounts describe "$SA" --project="$PROJECT" >/dev/null 2>&1; then
  gcloud iam service-accounts create "$SA_NAME" --display-name="Yohaku daily public-art ingestion" --project="$PROJECT"
fi
if ! gcloud iam roles describe "$ROLE_ID" --project="$PROJECT" >/dev/null 2>&1; then
  gcloud iam roles create "$ROLE_ID" --project="$PROJECT" --title="Yohaku artwork ingestion" --description="Read, query, create and update Firestore documents; no delete or administration" --permissions="datastore.entities.get,datastore.entities.list,datastore.entities.create,datastore.entities.update,datastore.databases.getMetadata" --stage=GA
fi
gcloud projects add-iam-policy-binding "$PROJECT" --member="serviceAccount:$SA" --role="projects/$PROJECT/roles/$ROLE_ID" --condition=None --quiet
if ! gcloud iam workload-identity-pools describe "$POOL" --location=global --project="$PROJECT" >/dev/null 2>&1; then
  gcloud iam workload-identity-pools create "$POOL" --location=global --display-name="Yohaku GitHub" --project="$PROJECT"
fi
MAPPING="google.subject=assertion.sub,attribute.repository=assertion.repository,attribute.repository_owner_id=assertion.repository_owner_id"
CONDITION="assertion.repository_owner_id == '$OWNER_ID' && assertion.repository == '$REPO' && assertion.ref == 'refs/heads/main' && assertion.workflow_ref == '$REPO/.github/workflows/collect-artworks.yml@refs/heads/main'"
if ! gcloud iam workload-identity-pools providers describe "$PROVIDER" --workload-identity-pool="$POOL" --location=global --project="$PROJECT" >/dev/null 2>&1; then
  gcloud iam workload-identity-pools providers create-oidc "$PROVIDER" --workload-identity-pool="$POOL" --location=global --project="$PROJECT" --display-name="Yohaku collector only" --issuer-uri="https://token.actions.githubusercontent.com" --attribute-mapping="$MAPPING" --attribute-condition="$CONDITION"
else
  actual=$(gcloud iam workload-identity-pools providers describe "$PROVIDER" --workload-identity-pool="$POOL" --location=global --project="$PROJECT" --format='value(attributeCondition)')
  if [[ "$actual" != "$CONDITION" ]]; then echo "Existing provider condition differs; inspect it before continuing." >&2; exit 1; fi
fi
gcloud iam service-accounts add-iam-policy-binding "$SA" --project="$PROJECT" --role="roles/iam.workloadIdentityUser" --member="principalSet://iam.googleapis.com/projects/$NUMBER/locations/global/workloadIdentityPools/$POOL/attribute.repository/$REPO" --quiet
printf '\nGitHub Actions repository VARIABLES (not secrets):\nYOHAKU_FIREBASE_PROJECT=%s\nGCP_WORKLOAD_IDENTITY_PROVIDER=projects/%s/locations/global/workloadIdentityPools/%s/providers/%s\nGCP_SERVICE_ACCOUNT=%s\n' "$PROJECT" "$NUMBER" "$POOL" "$PROVIDER" "$SA"
printf '\nNo service account key created. No billing plan changed.\n'
