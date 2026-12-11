#!/usr/bin/env bash
set -euo pipefail
: "${GCP_PROJECT_ID:?Set GCP_PROJECT_ID}"
: "${SMTP_HOST:?Set SMTP_HOST to the university SMTP server}"
: "${SMTP_USER:?Set SMTP_USER to the SMTP login user}"
SMTP_PORT=${SMTP_PORT:-587}
MAIL_FROM=${MAIL_FROM:-$SMTP_USER}
if [[ -n "$(git status --porcelain)" ]]; then
  echo "Commit the reviewed changes before deploying a SHA-tagged build." >&2
  exit 1
fi
GCP_REGION=${GCP_REGION:-asia-northeast1}
PUBLIC_SITE_URL=${PUBLIC_SITE_URL:-https://www.geijutsu.tsukuba.ac.jp/~bicycleparty/}
service=bicycleparty-api
runtime="bicycleparty-runtime@$GCP_PROJECT_ID.iam.gserviceaccount.com"
initializer="bicycleparty-init@$GCP_PROJECT_ID.iam.gserviceaccount.com"
builder="bicycleparty-build@$GCP_PROJECT_ID.iam.gserviceaccount.com"
connection="$GCP_PROJECT_ID:$GCP_REGION:bicycleparty-db"
bucket="$GCP_PROJECT_ID-bicycleparty-images"
revision=$(git rev-parse HEAD)
image="$GCP_REGION-docker.pkg.dev/$GCP_PROJECT_ID/bicycleparty/api:$revision"
# Public settings only; passwords are injected from Secret Manager.
settings="NODE_ENV=production,AUTO_INITIALIZE_DB=false,MYSQL_ENGINE=InnoDB,MYSQL_SOCKET_PATH=/cloudsql/$connection,MYSQL_USER=bicycleparty,MYSQL_DATABASE=bicycleparty,GCS_BUCKET=$bucket,PUBLIC_SITE_URL=$PUBLIC_SITE_URL,SMTP_HOST=$SMTP_HOST,SMTP_PORT=$SMTP_PORT,SMTP_USER=$SMTP_USER,MAIL_FROM=$MAIL_FROM"
if [[ -n "${SMTP_SECURE:-}" ]]; then settings="$settings,SMTP_SECURE=$SMTP_SECURE"; fi
secrets='MYSQL_PASSWORD=bicycleparty-db-password:latest,SMTP_PASS=bicycleparty-smtp-pass:latest'
for secret in bicycleparty-db-password bicycleparty-smtp-pass; do
  gcloud secrets describe "$secret" --project "$GCP_PROJECT_ID" >/dev/null
done
# SHA tags make the source revision traceable; Cloud Run records the resolved digest.
if [[ "${SKIP_BUILD:-false}" != 'true' ]]; then
gcloud builds submit . --project "$GCP_PROJECT_ID" --region "$GCP_REGION" \
  --gcs-source-staging-dir "gs://$GCP_PROJECT_ID-bicycleparty-build-source/source" \
  --config deploy/gcp/cloudbuild.yaml --substitutions "_IMAGE=$image" \
  --service-account "projects/$GCP_PROJECT_ID/serviceAccounts/$builder"
fi
if [[ "${BUILD_ONLY:-false}" == 'true' ]]; then exit 0; fi
gcloud run jobs deploy bicycleparty-init --project "$GCP_PROJECT_ID" --region "$GCP_REGION" \
  --image "$image" --service-account "$initializer" --set-cloudsql-instances "$connection" \
  --set-env-vars "$settings" --set-secrets "$secrets" \
  --command node --args gcp/init-db.js --max-retries 0 --task-timeout 300s
# Only initialize missing tables; never clear existing data.
gcloud run jobs execute bicycleparty-init --project "$GCP_PROJECT_ID" --region "$GCP_REGION" --wait
old_url=$(gcloud run services describe "$service" --project "$GCP_PROJECT_ID" --region "$GCP_REGION" --format='value(status.url)' 2>/dev/null || true)
# First deploy obtains Google's stable service URL. It is set on the next revision.
api_url=${old_url:-https://bootstrap.invalid}
traffic_flags=()
if [[ -n "$old_url" ]]; then traffic_flags+=(--no-traffic); fi
gcloud run deploy "$service" --project "$GCP_PROJECT_ID" --region "$GCP_REGION" \
  --image "$image" --service-account "$runtime" --add-cloudsql-instances "$connection" \
  --set-env-vars "$settings,PUBLIC_API_URL=$api_url/api/" --set-secrets "$secrets" \
  --port 8080 --cpu 1 --memory 512Mi --min-instances 0 --max-instances 2 \
  --concurrency 10 --timeout 60s --ingress all --quiet "${traffic_flags[@]}" --tag candidate
api_url=$(gcloud run services describe "$service" --project "$GCP_PROJECT_ID" --region "$GCP_REGION" --format='value(status.url)')
if [[ -z "$old_url" ]]; then
  gcloud run services update "$service" --project "$GCP_PROJECT_ID" --region "$GCP_REGION" \
    --update-env-vars "PUBLIC_API_URL=$api_url/api/" --no-traffic --tag candidate
fi
candidate=$(gcloud run services describe "$service" --project "$GCP_PROJECT_ID" --region "$GCP_REGION" --format='value(status.latestReadyRevisionName)')
candidate_url=$(gcloud run services describe "$service" --project "$GCP_PROJECT_ID" --region "$GCP_REGION" --format=json | python3 -c 'import json,sys; d=json.load(sys.stdin); print(next(x["url"] for x in d["status"]["traffic"] if x.get("tag")=="candidate"))')
# First-time public IAM binding is done by the bootstrap operator, not CI.
# Deploy identity needs run.invoker; public runtime access is a service-level binding.
auth_header=()
if [[ "${GITHUB_ACTIONS:-false}" == 'true' ]]; then
  token=$(gcloud auth print-identity-token --audiences="$api_url" 2>/dev/null || true)
else
  token=$(gcloud auth print-identity-token 2>/dev/null || true)
fi
if [[ -n "$token" ]]; then
  auth_header=(-H "Authorization: Bearer $token")
fi
curl --fail --silent --show-error --retry 5 --retry-delay 3 \
  "${auth_header[@]}" "$candidate_url/health"
gcloud run services update-traffic "$service" --project "$GCP_PROJECT_ID" --region "$GCP_REGION" --to-revisions "$candidate=100"
printf '\nAPI deployed: %s\n' "$api_url"
