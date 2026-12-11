#!/usr/bin/env bash
set -euo pipefail
: "${GCP_PROJECT_ID:?Set GCP_PROJECT_ID to a billing-enabled project}"
GCP_REGION=${GCP_REGION:-asia-northeast1}
project=$GCP_PROJECT_ID
# Run once as the project administrator. Reruns skip existing resources.
gcloud services enable run.googleapis.com sqladmin.googleapis.com storage.googleapis.com \
  artifactregistry.googleapis.com cloudbuild.googleapis.com secretmanager.googleapis.com \
  iam.googleapis.com iamcredentials.googleapis.com sts.googleapis.com --project "$project"
for name in runtime init deploy build; do
  sa="bicycleparty-$name@$project.iam.gserviceaccount.com"
  if ! gcloud iam service-accounts describe "$sa" --project "$project" >/dev/null 2>&1; then
    gcloud iam service-accounts create "bicycleparty-$name" --project "$project"
  fi
done
if ! gcloud artifacts repositories describe bicycleparty --location "$GCP_REGION" --project "$project" >/dev/null 2>&1; then
  gcloud artifacts repositories create bicycleparty --repository-format docker --location "$GCP_REGION" --project "$project"
fi
if ! gcloud sql instances describe bicycleparty-db --project "$project" >/dev/null 2>&1; then
  gcloud sql instances create bicycleparty-db --project "$project" --region "$GCP_REGION" \
    --database-version MYSQL_8_4 --edition ENTERPRISE --tier "${SQL_TIER:-db-f1-micro}" \
    --storage-type SSD --storage-size 10GB --availability-type ZONAL \
    --backup-start-time 18:00 --enable-bin-log --retained-backups-count 7 --deletion-protection
fi
if ! gcloud sql databases describe bicycleparty --instance bicycleparty-db --project "$project" >/dev/null 2>&1; then
  gcloud sql databases create bicycleparty --instance bicycleparty-db --project "$project" --charset utf8mb4 --collation utf8mb4_unicode_ci
fi
bucket="gs://$project-bicycleparty-images"
if ! gcloud storage buckets describe "$bucket" --project "$project" >/dev/null 2>&1; then
  gcloud storage buckets create "$bucket" --project "$project" --location "$GCP_REGION" \
    --uniform-bucket-level-access --public-access-prevention
fi
gcloud storage buckets update "$bucket" --versioning
lifecycle=$(mktemp)
trap 'rm -f "$lifecycle"' EXIT
printf '%s\n' '{"rule":[{"action":{"type":"Delete"},"condition":{"daysSinceNoncurrentTime":30,"isLive":false}}]}' > "$lifecycle"
gcloud storage buckets update "$bucket" --lifecycle-file "$lifecycle"
source_bucket="gs://$project-bicycleparty-build-source"
if ! gcloud storage buckets describe "$source_bucket" --project "$project" >/dev/null 2>&1; then
  gcloud storage buckets create "$source_bucket" --project "$project" --location "$GCP_REGION" \
    --uniform-bucket-level-access --public-access-prevention
fi
for name in runtime init; do
  sa="bicycleparty-$name@$project.iam.gserviceaccount.com"
  gcloud projects add-iam-policy-binding "$project" --member "serviceAccount:$sa" --role roles/cloudsql.client --condition=None >/dev/null
  for secret in bicycleparty-db-password bicycleparty-smtp-pass; do
    if ! gcloud secrets describe "$secret" --project "$project" >/dev/null 2>&1; then
      gcloud secrets create "$secret" --replication-policy automatic --project "$project"
    fi
    gcloud secrets add-iam-policy-binding "$secret" --project "$project" --member "serviceAccount:$sa" --role roles/secretmanager.secretAccessor >/dev/null
  done
done
gcloud storage buckets add-iam-policy-binding "$bucket" --member "serviceAccount:bicycleparty-runtime@$project.iam.gserviceaccount.com" --role roles/storage.objectUser >/dev/null
builder="serviceAccount:bicycleparty-build@$project.iam.gserviceaccount.com"
gcloud artifacts repositories add-iam-policy-binding bicycleparty --location "$GCP_REGION" --project "$project" --member "$builder" --role roles/artifactregistry.writer >/dev/null
for role in roles/logging.logWriter roles/storage.objectAdmin; do
  gcloud projects add-iam-policy-binding "$project" --member "$builder" --role "$role" --condition=None >/dev/null
done
deployer="serviceAccount:bicycleparty-deploy@$project.iam.gserviceaccount.com"
for role in roles/run.developer roles/run.invoker roles/cloudbuild.builds.editor roles/serviceusage.serviceUsageConsumer roles/logging.viewer; do
  gcloud projects add-iam-policy-binding "$project" --member "$deployer" --role "$role" --condition=None >/dev/null
done
gcloud storage buckets add-iam-policy-binding "$source_bucket" --member "$deployer" --role roles/storage.objectAdmin >/dev/null
for name in runtime init build; do
  gcloud iam service-accounts add-iam-policy-binding "bicycleparty-$name@$project.iam.gserviceaccount.com" \
    --project "$project" --member "$deployer" --role roles/iam.serviceAccountUser >/dev/null
done
gcloud artifacts repositories add-iam-policy-binding bicycleparty --location "$GCP_REGION" --project "$project" --member "$deployer" --role roles/artifactregistry.reader >/dev/null
# Reading secret metadata is sufficient for the pre-deployment checks.
for secret in bicycleparty-db-password bicycleparty-smtp-pass; do
  gcloud secrets add-iam-policy-binding "$secret" --project "$project" --member "$deployer" --role roles/secretmanager.viewer >/dev/null
done
printf '\nInfrastructure ready. Create the SQL user and secret versions as documented before deploying.\n'
