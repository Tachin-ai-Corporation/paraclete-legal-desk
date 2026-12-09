#!/usr/bin/env bash
# install/install.sh — Provision & deploy paraclete-legal-desk onto a host Paraclete GCP project.
set -euo pipefail

PROJECT=""
REGION="us-central1"
ADMIN_EMAIL=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --project) PROJECT="$2"; shift 2 ;;
    --region) REGION="$2"; shift 2 ;;
    --admin) ADMIN_EMAIL="$2"; shift 2 ;;
    *) echo "Unknown flag: $1" >&2; exit 1 ;;
  esac
done

if [[ -z "$PROJECT" ]]; then
  echo "Usage: install.sh --project <gcp-project> [--region <region>] [--admin <email>]" >&2
  exit 1
fi

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PROJECT_NUMBER="$(gcloud projects describe "$PROJECT" --format='value(projectNumber)')"
DB_NAME="legal-desk"
BUCKET_NAME="${PROJECT}-legal-desk"
DESK_SA="legal-desk@${PROJECT}.iam.gserviceaccount.com"
AGENT_SA="paraclete-agent@${PROJECT}.iam.gserviceaccount.com"
DWD_SA="paraclete-dwd@${PROJECT}.iam.gserviceaccount.com"
UI_SERVICE="legal-desk"
WORKER_SERVICE="legal-desk-worker"
IMAGE_REPO="gcr.io/${PROJECT}/legal-desk"
COMMIT_TAG="$(git -C "$ROOT_DIR" rev-parse --short HEAD 2>/dev/null || echo latest)"
IMAGE="${IMAGE_REPO}:${COMMIT_TAG}"

echo "=== Installing paraclete-legal-desk on ${PROJECT} (${REGION}) ==="

# 1. Enable required APIs
gcloud services enable run.googleapis.com cloudbuild.googleapis.com firestore.googleapis.com \
  iap.googleapis.com iamcredentials.googleapis.com cloudscheduler.googleapis.com \
  --project "$PROJECT" --quiet

# 2. Named Firestore database (`legal-desk`)
if ! gcloud firestore databases describe --database="$DB_NAME" --project="$PROJECT" >/dev/null 2>&1; then
  gcloud firestore databases create --database="$DB_NAME" --location="nam5" --type="firestore-native" --project="$PROJECT" --quiet
fi

# 3. GCS Bucket for compliance audit exports
if ! gcloud storage buckets describe "gs://${BUCKET_NAME}" --project="$PROJECT" >/dev/null 2>&1; then
  gcloud storage buckets create "gs://${BUCKET_NAME}" --project="$PROJECT" --location="$REGION" --uniform-bucket-level-access --quiet
fi

# 4. Service account + IAM bindings
if ! gcloud iam service-accounts describe "$DESK_SA" --project="$PROJECT" >/dev/null 2>&1; then
  gcloud iam service-accounts create legal-desk --display-name="Paraclete Legal Desk" --project="$PROJECT" --quiet
fi

gcloud projects add-iam-policy-binding "$PROJECT" --member="serviceAccount:${DESK_SA}" --role="roles/datastore.user" --quiet >/dev/null
gcloud storage buckets add-iam-policy-binding "gs://${BUCKET_NAME}" --member="serviceAccount:${DESK_SA}" --role="roles/storage.objectAdmin" --quiet >/dev/null || true
gcloud iam service-accounts add-iam-policy-binding "$DWD_SA" --member="serviceAccount:${DESK_SA}" --role="roles/iam.serviceAccountTokenCreator" --project="$PROJECT" --quiet >/dev/null

# 5. Build container image from local directory
gcloud builds submit "$ROOT_DIR" --config="$ROOT_DIR/cloudbuild.json" --substitutions="_IMAGE=${IMAGE_REPO},_COMMIT=${COMMIT_TAG}" --project="$PROJECT" --quiet

COMMON_ENV="LEGAL_DESK_PROJECT=${PROJECT},LEGAL_DESK_PROJECT_NUMBER=${PROJECT_NUMBER},LEGAL_DESK_REGION=${REGION},LEGAL_DESK_DB=${DB_NAME},LEGAL_DESK_BUCKET=${BUCKET_NAME},LEGAL_DESK_SA=${DESK_SA},PARACLETE_AGENT_SA=${AGENT_SA},LEGAL_DESK_DWD_SA=${DWD_SA}"

# 6. Deploy OIDC-authenticated worker service (`legal-desk-worker`)
gcloud run deploy "$WORKER_SERVICE" \
  --image="$IMAGE" \
  --region="$REGION" \
  --project="$PROJECT" \
  --service-account="$DESK_SA" \
  --no-allow-unauthenticated \
  --set-env-vars="${COMMON_ENV},LEGAL_DESK_SERVICE=${WORKER_SERVICE}" \
  --memory=1Gi --cpu=1 --min-instances=0 --max-instances=4 --quiet

WORKER_URL="$(gcloud run services describe "$WORKER_SERVICE" --region="$REGION" --project="$PROJECT" --format='value(status.url)')"

# Grant OIDC invoker on worker to agent SA + desk SA (+ active gcloud user if Workspace/GCP admin)
gcloud run services add-iam-policy-binding "$WORKER_SERVICE" --region="$REGION" --project="$PROJECT" \
  --member="serviceAccount:${AGENT_SA}" --role="roles/run.invoker" --quiet >/dev/null
gcloud run services add-iam-policy-binding "$WORKER_SERVICE" --region="$REGION" --project="$PROJECT" \
  --member="serviceAccount:${DESK_SA}" --role="roles/run.invoker" --quiet >/dev/null

ACTIVE_USER="${ADMIN_EMAIL:-$(gcloud config get-value account 2>/dev/null || true)}"
if [[ -n "$ACTIVE_USER" ]]; then
  gcloud run services add-iam-policy-binding "$WORKER_SERVICE" --region="$REGION" --project="$PROJECT" \
    --member="user:${ACTIVE_USER}" --role="roles/run.invoker" --quiet >/dev/null || true
fi

# 7. Deploy Direct-IAP human portal (`legal-desk`)
IAP_FLAG="--iap"
if ! gcloud beta run services deploy "$UI_SERVICE" \
  --image="$IMAGE" \
  --region="$REGION" \
  --project="$PROJECT" \
  --service-account="$DESK_SA" \
  --no-allow-unauthenticated \
  $IAP_FLAG \
  --set-env-vars="${COMMON_ENV},LEGAL_DESK_SERVICE=${UI_SERVICE},LEGAL_DESK_WORKER_URL=${WORKER_URL}" \
  --memory=1Gi --cpu=1 --min-instances=0 --max-instances=4 --quiet 2>/dev/null; then
  echo "Note: Retrying Cloud Run UI deploy without --iap (domain/org IAP can be bound separately)"
  gcloud run deploy "$UI_SERVICE" \
    --image="$IMAGE" \
    --region="$REGION" \
    --project="$PROJECT" \
    --service-account="$DESK_SA" \
    --no-allow-unauthenticated \
    --set-env-vars="${COMMON_ENV},LEGAL_DESK_SERVICE=${UI_SERVICE},LEGAL_DESK_WORKER_URL=${WORKER_URL}" \
    --memory=1Gi --cpu=1 --min-instances=0 --max-instances=4 --quiet
fi

UI_URL="$(gcloud run services describe "$UI_SERVICE" --region="$REGION" --project="$PROJECT" --format='value(status.url)')"

if [[ -n "$ACTIVE_USER" ]]; then
  gcloud run services add-iam-policy-binding "$UI_SERVICE" --region="$REGION" --project="$PROJECT" \
    --member="user:${ACTIVE_USER}" --role="roles/run.invoker" --quiet >/dev/null || true
  gcloud beta iap web add-iam-policy-binding --resource-type=cloud-run --service="$UI_SERVICE" --region="$REGION" \
    --member="user:${ACTIVE_USER}" --role="roles/iap.httpsResourceAccessor" --project="$PROJECT" --quiet >/dev/null 2>&1 || true
fi

# 8. Seed Firestore settings, admin user, and register addon in host Paraclete `(default)/config/addons`
ACCESS_TOKEN="$(gcloud auth print-access-token)"
DOMAIN_PART="${ACTIVE_USER##*@}"
INTAKE_MAIL="$(curl -sS -H "Authorization: Bearer ${ACCESS_TOKEN}" "https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents/config/workspace_account" | node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8')); console.log(d.fields?.account?.stringValue || '');" 2>/dev/null || true)"
[[ -z "$INTAKE_MAIL" ]] && INTAKE_MAIL="legal@${DOMAIN_PART:-example.com}"

node -e '
const fs = require("fs");
async function main() {
  const token = process.env.ACCESS_TOKEN;
  const project = process.env.PROJECT;
  const dbUrl = `https://firestore.googleapis.com/v1/projects/${project}/databases/legal-desk/documents`;
  const defUrl = `https://firestore.googleapis.com/v1/projects/${project}/databases/(default)/documents`;
  const hdr = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };

  await fetch(`${dbUrl}/org_settings/default`, {
    method: "PATCH",
    headers: hdr,
    body: JSON.stringify({
      fields: {
        intakeAddress: { stringValue: process.env.INTAKE_MAIL },
        agentName: { stringValue: "Legal Advisor" },
        accessMode: { stringValue: "domain" },
        defaultUrl: { stringValue: process.env.UI_URL },
        wakeAgentOnNewMatter: { booleanValue: true },
        allowedDomains: { arrayValue: { values: process.env.DOMAIN_PART ? [{ stringValue: process.env.DOMAIN_PART }] : [] } }
      }
    })
  });

  if (process.env.ACTIVE_USER) {
    const email = process.env.ACTIVE_USER.toLowerCase();
    await fetch(`${dbUrl}/users/${encodeURIComponent(email)}`, {
      method: "PATCH",
      headers: hdr,
      body: JSON.stringify({
        fields: {
          email: { stringValue: email },
          name: { stringValue: email.split("@")[0] },
          role: { stringValue: "admin" },
          status: { stringValue: "active" },
          active: { booleanValue: true }
        }
      })
    });
  }

  const addonRes = await fetch(`${defUrl}/config/addons?updateMask.fieldPaths=legal_desk`, {
    method: "PATCH",
    headers: hdr,
    body: JSON.stringify({
      fields: {
        legal_desk: {
          mapValue: {
            fields: {
              installed: { booleanValue: true },
              label: { stringValue: "Legal Desk" },
              status: { stringValue: "ready" },
              version: { stringValue: "0.1.0" },
              url: { stringValue: process.env.UI_URL },
              default_url: { stringValue: process.env.UI_URL },
              worker_url: { stringValue: process.env.WORKER_URL },
              api_url: { stringValue: process.env.WORKER_URL },
              custom_domain: { nullValue: null },
              updated_at: { stringValue: new Date().toISOString() }
            }
          }
        }
      }
    })
  });
  if (!addonRes.ok) throw new Error(`config/addons patch failed: ${addonRes.status} ${await addonRes.text()}`);
}
main().catch((e) => { console.error(e); process.exit(1); });
' ACCESS_TOKEN="$ACCESS_TOKEN" PROJECT="$PROJECT" INTAKE_MAIL="$INTAKE_MAIL" UI_URL="$UI_URL" WORKER_URL="$WORKER_URL" ACTIVE_USER="$ACTIVE_USER" DOMAIN_PART="$DOMAIN_PART"

echo "=== Legal Desk Deployed ==="
echo "UI URL:     ${UI_URL}"
echo "Worker URL: ${WORKER_URL}"
echo "Intake:     ${INTAKE_MAIL}"
