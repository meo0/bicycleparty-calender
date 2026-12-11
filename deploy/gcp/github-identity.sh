#!/usr/bin/env bash
set -euo pipefail
: "${GCP_PROJECT_ID:?}"
: "${GITHUB_REPOSITORY:?owner/repository}"
: "${GITHUB_REPOSITORY_ID:?Numeric GitHub repository ID}"
: "${GITHUB_OWNER_ID:?Numeric GitHub owner ID}"
project=$GCP_PROJECT_ID
number=$(gcloud projects describe "$project" --format='value(projectNumber)')
if ! gcloud iam workload-identity-pools describe github --location global --project "$project" >/dev/null 2>&1; then
  gcloud iam workload-identity-pools create github --location global --project "$project"
fi
condition="assertion.repository_id=='$GITHUB_REPOSITORY_ID' && assertion.repository_owner_id=='$GITHUB_OWNER_ID' && (assertion.ref=='refs/heads/main' || assertion.ref=='refs/heads/feature/gcp-cloud-run')"
if ! gcloud iam workload-identity-pools providers describe github --workload-identity-pool github --location global --project "$project" >/dev/null 2>&1; then
  gcloud iam workload-identity-pools providers create-oidc github --workload-identity-pool github --location global \
    --project "$project" --issuer-uri https://token.actions.githubusercontent.com \
    --attribute-mapping 'google.subject=assertion.sub,attribute.repository_id=assertion.repository_id' \
    --attribute-condition "$condition"
else
  gcloud iam workload-identity-pools providers update-oidc github --workload-identity-pool github --location global \
    --project "$project" --attribute-condition "$condition"
fi
gcloud iam service-accounts add-iam-policy-binding "bicycleparty-deploy@$project.iam.gserviceaccount.com" --project "$project" \
  --role roles/iam.workloadIdentityUser \
  --member "principalSet://iam.googleapis.com/projects/$number/locations/global/workloadIdentityPools/github/attribute.repository_id/$GITHUB_REPOSITORY_ID" >/dev/null
printf '\nGCP_WORKLOAD_IDENTITY_PROVIDER=projects/%s/locations/global/workloadIdentityPools/github/providers/github\n' "$number"
printf 'GCP_DEPLOY_SERVICE_ACCOUNT=bicycleparty-deploy@%s.iam.gserviceaccount.com\n' "$project"
