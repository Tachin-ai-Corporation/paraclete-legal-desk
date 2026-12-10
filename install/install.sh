#!/usr/bin/env bash
# install/install.sh — Provision & deploy paraclete-legal-desk onto a host Paraclete GCP project.
set -euo pipefail

PROJECT="$(gcloud config get-value project 2>/dev/null | tr -d '\r' || true)"
REGION="us-central1"
CUSTOM_DOMAIN=""
ADMIN_EMAIL=""
INTAKE_OVERRIDE=""
REPO="Tachin-ai-Corporation/paraclete-legal-desk"
REF="main"
SKIP_BUILD=0
DEV_IMPERSONATION=0

usage() {
  cat <<'EOF'
Usage: install/install.sh --project <gcp-project> [options]

Options:
  --project <id>        Target GCP project (default: gcloud's configured project)
  --region <region>     Cloud Run & Firestore region (default: us-central1)
  --domain <domain>     Optional custom domain for Legal Desk UI
  --admin <email>       Admin user email (default: active gcloud account)
  --intake <email>      Public @legal intake/group address (default: existing setting or legal@<domain>)
  --repo <owner/name>   GitHub repository to build from (default: Tachin-ai-Corporation/paraclete-legal-desk)
  --ref <ref>           Git ref or commit SHA to build (default: main)
  --skip-build          Skip Cloud Build and deploy existing image tag
  --dev-impersonation   Grant caller token-creator & worker invoker bindings (for local dev only)
  -h, --help            Show this help message
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --project) PROJECT="$2"; shift 2 ;;
    --region) REGION="$2"; shift 2 ;;
    --domain) CUSTOM_DOMAIN="$2"; shift 2 ;;
    --admin) ADMIN_EMAIL="$2"; shift 2 ;;
    --intake) INTAKE_OVERRIDE="$2"; shift 2 ;;
    --repo) REPO="$2"; shift 2 ;;
    --ref) REF="$2"; shift 2 ;;
    --skip-build) SKIP_BUILD=1; shift ;;
    --dev-impersonation) DEV_IMPERSONATION=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown flag: $1" >&2; usage; exit 2 ;;
  esac
done

if [[ -z "$PROJECT" ]]; then
  usage >&2
  exit 2
fi

export CLOUDSDK_CORE_DISABLE_PROMPTS=1

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PROJECT_NUMBER="$(gcloud projects describe "$PROJECT" --format='value(projectNumber)' | tr -d '\r')"
COMMIT="$(git -C "$ROOT_DIR" rev-parse HEAD 2>/dev/null | tr -d '\r' || echo "$REF")"
if [[ "$REF" != "main" ]]; then
  COMMIT="$REF"
fi

DB_NAME="legal-desk"
BUCKET_NAME="${PROJECT}-legal-desk"
AR_REPO="legal-desk"
IMAGE="${REGION}-docker.pkg.dev/${PROJECT}/${AR_REPO}/app:${COMMIT}"
DESK_SA="legal-desk@${PROJECT}.iam.gserviceaccount.com"
AGENT_SA="paraclete-agent@${PROJECT}.iam.gserviceaccount.com"
DWD_SA="paraclete-dwd@${PROJECT}.iam.gserviceaccount.com"
PUBSUB_SA="service-${PROJECT_NUMBER}@gcp-sa-pubsub.iam.gserviceaccount.com"
IAP_SA="service-${PROJECT_NUMBER}@gcp-sa-iap.iam.gserviceaccount.com"
TOPIC="legal-desk-gmail-push"
SUB="legal-desk-gmail-push-sub"
UI_SERVICE="legal-desk"
WORKER_SERVICE="legal-desk-worker"
ACTIVE_USER="${ADMIN_EMAIL:-$(gcloud config get-value account 2>/dev/null | tr -d '\r' || true)}"

echo "=== Installing paraclete-legal-desk on ${PROJECT} (${REGION}) at ${COMMIT} ==="

echo "=== [1/8] Enabling required APIs ==="
gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com \
  firestore.googleapis.com iap.googleapis.com iamcredentials.googleapis.com cloudscheduler.googleapis.com \
  pubsub.googleapis.com --project "$PROJECT" --quiet

echo "=== [2/8] Ensuring Firestore (${DB_NAME}) & GCS (${BUCKET_NAME}) ==="
if ! gcloud firestore databases describe --database="$DB_NAME" --project="$PROJECT" >/dev/null 2>&1; then
  gcloud firestore databases create --database="$DB_NAME" --location="$REGION" \
    --type="firestore-native" --delete-protection --project="$PROJECT" --quiet
fi

if ! gcloud storage buckets describe "gs://${BUCKET_NAME}" --project="$PROJECT" >/dev/null 2>&1; then
  gcloud storage buckets create "gs://${BUCKET_NAME}" --project="$PROJECT" --location="$REGION" \
    --uniform-bucket-level-access --public-access-prevention --quiet
fi

echo "=== [3/8] Configuring service account & least-privilege IAM ==="
if ! gcloud iam service-accounts describe "$DESK_SA" --project="$PROJECT" >/dev/null 2>&1; then
  gcloud iam service-accounts create legal-desk --display-name="Paraclete Legal Desk" \
    --description="Runtime service account for Paraclete Legal Desk" --project="$PROJECT" --quiet
fi

for role in roles/datastore.user roles/logging.logWriter roles/artifactregistry.writer roles/cloudbuild.builds.editor; do
  gcloud projects add-iam-policy-binding "$PROJECT" \
    --member="serviceAccount:${DESK_SA}" --role="$role" --condition=None --quiet >/dev/null
done
gcloud storage buckets add-iam-policy-binding "gs://${BUCKET_NAME}" \
  --member="serviceAccount:${DESK_SA}" --role="roles/storage.objectAdmin" --quiet >/dev/null
gcloud iam service-accounts add-iam-policy-binding "$DWD_SA" \
  --member="serviceAccount:${DESK_SA}" --role="roles/iam.serviceAccountTokenCreator" --project="$PROJECT" --quiet >/dev/null
gcloud iam service-accounts add-iam-policy-binding "$DESK_SA" \
  --member="serviceAccount:${DESK_SA}" --role="roles/iam.serviceAccountTokenCreator" --project="$PROJECT" --quiet >/dev/null
gcloud iam service-accounts add-iam-policy-binding "$DESK_SA" \
  --member="serviceAccount:${DESK_SA}" --role="roles/iam.serviceAccountUser" --project="$PROJECT" --quiet >/dev/null

if [[ "$DEV_IMPERSONATION" == "1" && -n "$ACTIVE_USER" && "$ACTIVE_USER" == *@* ]]; then
  echo "Granting --dev-impersonation token creator bindings to ${ACTIVE_USER}"
  gcloud iam service-accounts add-iam-policy-binding "$DESK_SA" \
    --member="user:${ACTIVE_USER}" --role="roles/iam.serviceAccountTokenCreator" --project="$PROJECT" --quiet >/dev/null || true
  gcloud iam service-accounts add-iam-policy-binding "$DWD_SA" \
    --member="user:${ACTIVE_USER}" --role="roles/iam.serviceAccountTokenCreator" --project="$PROJECT" --quiet >/dev/null || true
fi

echo "=== [4/8] Ensuring Artifact Registry & Cloud Build image ==="
if ! gcloud artifacts repositories describe "$AR_REPO" --location="$REGION" --project="$PROJECT" >/dev/null 2>&1; then
  gcloud artifacts repositories create "$AR_REPO" --repository-format=docker --location="$REGION" \
    --description="Paraclete Legal Desk container images" --project="$PROJECT" --quiet
fi

if [[ "$SKIP_BUILD" != "1" ]] && ! gcloud artifacts docker images describe "$IMAGE" --project="$PROJECT" >/dev/null 2>&1; then
  gcloud builds submit "https://github.com/${REPO}" \
    --git-source-revision="${COMMIT}" \
    --config="$ROOT_DIR/cloudbuild.json" \
    --substitutions="_IMAGE=${REGION}-docker.pkg.dev/${PROJECT}/${AR_REPO}/app,_COMMIT=${COMMIT}" \
    --service-account="projects/${PROJECT}/serviceAccounts/${DESK_SA}" \
    --region="$REGION" --project="$PROJECT" --quiet
fi

echo "=== [5/8] Discovering host Paraclete metadata & attachment bucket ==="
ACCESS_TOKEN="$(gcloud auth print-access-token | tr -d '\r\n')"
WS_DOC="$(curl -sS -H "Authorization: Bearer ${ACCESS_TOKEN}" \
  "https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents/config/workspace_account" || true)"
WS_EMAIL="$(node -e "try{const d=JSON.parse(process.argv[1]||'{}');console.log(d?.fields?.account?.stringValue||'');}catch{}" "$WS_DOC" 2>/dev/null | tr -d '\r\n' || true)"
WS_DOMAIN="${WS_EMAIL#*@}"
if [[ -z "$WS_EMAIL" ]]; then
  WS_DOMAIN=""
fi

PARACLETE_SVC_JSON="$(gcloud run services describe paraclete --region="$REGION" --project="$PROJECT" --format=json 2>/dev/null || true)"
PARACLETE_AGENT_NAME="$(node -e "try{const s=JSON.parse(process.argv[1]||'{}');const e=s?.spec?.template?.spec?.containers?.[0]?.env||[];console.log(e.find(x=>x.name==='PARACLETE_AGENT_NAME')?.value||'');}catch{}" "$PARACLETE_SVC_JSON" 2>/dev/null | tr -d '\r\n' || true)"
PARACLETE_DASHBOARD_URL="$(node -e "try{const s=JSON.parse(process.argv[1]||'{}');console.log(s?.status?.url||'');}catch{}" "$PARACLETE_SVC_JSON" 2>/dev/null | tr -d '\r\n' || true)"
PARACLETE_BUCKET="$(node -e "try{const s=JSON.parse(process.argv[1]||'{}');const e=s?.spec?.template?.spec?.containers?.[0]?.env||[];console.log(e.find(x=>x.name==='PARACLETE_BUCKET')?.value||(process.argv[2]?process.argv[2]+'-paraclete':''));}catch{console.log(process.argv[2]?process.argv[2]+'-paraclete':'');}" "$PARACLETE_SVC_JSON" "$PROJECT" 2>/dev/null | tr -d '\r\n' || true)"
PARACLETE_BUCKET="${PARACLETE_BUCKET:-${PROJECT}-paraclete}"

if gcloud storage buckets describe "gs://${PARACLETE_BUCKET}" --project="$PROJECT" >/dev/null 2>&1; then
  gcloud storage buckets add-iam-policy-binding "gs://${PARACLETE_BUCKET}" \
    --member="serviceAccount:${DESK_SA}" --role="roles/storage.objectViewer" --quiet >/dev/null || true
fi

COMMON_ENV="LEGAL_DESK_PROJECT=${PROJECT},LEGAL_DESK_PROJECT_NUMBER=${PROJECT_NUMBER},LEGAL_DESK_REGION=${REGION},LEGAL_DESK_DB=${DB_NAME},LEGAL_DESK_BUCKET=${BUCKET_NAME},LEGAL_DESK_SA=${DESK_SA},PARACLETE_AGENT_SA=${AGENT_SA},LEGAL_DESK_DWD_SA=${DWD_SA},PARACLETE_BUCKET=${PARACLETE_BUCKET},LEGAL_DESK_PUBSUB_TOPIC=projects/${PROJECT}/topics/${TOPIC},LEGAL_DESK_GMAIL_WATCH_TOPIC=projects/${PROJECT}/topics/${TOPIC}"
if [[ -n "$PARACLETE_AGENT_NAME" ]]; then
  COMMON_ENV="${COMMON_ENV},PARACLETE_AGENT_NAME=${PARACLETE_AGENT_NAME}"
fi
if [[ -n "$PARACLETE_DASHBOARD_URL" ]]; then
  COMMON_ENV="${COMMON_ENV},PARACLETE_DASHBOARD_URL=${PARACLETE_DASHBOARD_URL}"
fi

echo "=== [6/8] Deploying Cloud Run worker (${WORKER_SERVICE}) & IAP UI (${UI_SERVICE}) ==="
gcloud run deploy "$WORKER_SERVICE" \
  --image="$IMAGE" \
  --region="$REGION" \
  --project="$PROJECT" \
  --service-account="$DESK_SA" \
  --no-allow-unauthenticated \
  --ingress=all \
  --set-env-vars="${COMMON_ENV},LEGAL_DESK_SERVICE=${WORKER_SERVICE}" \
  --memory=1Gi --cpu=1 --min-instances=0 --max-instances=3 --quiet

WORKER_URL="$(gcloud run services describe "$WORKER_SERVICE" --region="$REGION" --project="$PROJECT" --format='value(status.url)' | tr -d '\r')"

for member in "serviceAccount:${AGENT_SA}" "serviceAccount:${DESK_SA}"; do
  gcloud run services add-iam-policy-binding "$WORKER_SERVICE" --region="$REGION" --project="$PROJECT" \
    --member="$member" --role="roles/run.invoker" --quiet >/dev/null
done
if [[ "$DEV_IMPERSONATION" == "1" && -n "$ACTIVE_USER" && "$ACTIVE_USER" == *@* ]]; then
  gcloud run services add-iam-policy-binding "$WORKER_SERVICE" --region="$REGION" --project="$PROJECT" \
    --member="user:${ACTIVE_USER}" --role="roles/run.invoker" --quiet >/dev/null || true
fi

gcloud beta services identity create --service=iap.googleapis.com --project="$PROJECT" --quiet >/dev/null 2>&1 || true
if ! gcloud run deploy "$UI_SERVICE" \
  --image="$IMAGE" \
  --region="$REGION" \
  --project="$PROJECT" \
  --service-account="$DESK_SA" \
  --no-allow-unauthenticated \
  --iap \
  --ingress=all \
  --set-env-vars="${COMMON_ENV},LEGAL_DESK_SERVICE=${UI_SERVICE},LEGAL_DESK_WORKER_URL=${WORKER_URL}" \
  --memory=1Gi --cpu=1 --min-instances=0 --max-instances=3 --quiet; then
  echo "Note: Retrying Cloud Run UI deploy without --iap"
  gcloud run deploy "$UI_SERVICE" \
    --image="$IMAGE" \
    --region="$REGION" \
    --project="$PROJECT" \
    --service-account="$DESK_SA" \
    --no-allow-unauthenticated \
    --ingress=all \
    --set-env-vars="${COMMON_ENV},LEGAL_DESK_SERVICE=${UI_SERVICE},LEGAL_DESK_WORKER_URL=${WORKER_URL}" \
    --memory=1Gi --cpu=1 --min-instances=0 --max-instances=3 --quiet
fi

UI_URL="$(gcloud run services describe "$UI_SERVICE" --region="$REGION" --project="$PROJECT" --format='value(status.url)' | tr -d '\r')"

gcloud run services update "$WORKER_SERVICE" --region="$REGION" --project="$PROJECT" \
  --update-env-vars="LEGAL_DESK_WORKER_URL=${WORKER_URL},LEGAL_DESK_URL=${UI_URL}" --quiet >/dev/null
gcloud run services update "$UI_SERVICE" --region="$REGION" --project="$PROJECT" \
  --update-env-vars="LEGAL_DESK_WORKER_URL=${WORKER_URL},LEGAL_DESK_URL=${UI_URL}" --quiet >/dev/null

gcloud run services add-iam-policy-binding "$UI_SERVICE" --region="$REGION" --project="$PROJECT" \
  --member="serviceAccount:${IAP_SA}" --role="roles/run.invoker" --quiet >/dev/null || true
gcloud iap web add-iam-policy-binding --resource-type=cloud-run --region="$REGION" --service="$UI_SERVICE" \
  --project="$PROJECT" --member="serviceAccount:${DESK_SA}" --role="roles/iap.admin" --quiet >/dev/null 2>&1 || true

if [[ -n "$ACTIVE_USER" && "$ACTIVE_USER" == *@* ]]; then
  gcloud iap web add-iam-policy-binding --resource-type=cloud-run --service="$UI_SERVICE" --region="$REGION" \
    --member="user:${ACTIVE_USER}" --role="roles/iap.httpsResourceAccessor" --project="$PROJECT" --quiet >/dev/null 2>&1 || true
fi

DOMAIN_PART="${ACTIVE_USER##*@}"
IAP_DOMAIN="${WS_DOMAIN:-$DOMAIN_PART}"
if [[ -n "$IAP_DOMAIN" && "$IAP_DOMAIN" == *.* ]]; then
  if ! gcloud iap web add-iam-policy-binding --resource-type=cloud-run --region="$REGION" --service="$UI_SERVICE" \
    --project="$PROJECT" --member="domain:${IAP_DOMAIN}" --role="roles/iap.httpsResourceAccessor" --quiet >/dev/null 2>&1; then
    echo "Notice: domain:${IAP_DOMAIN} IAP binding failed; granting individual staff emails from host config."
    STAFF_EMAILS="$(node -e "
      try {
        const ws = JSON.parse(process.argv[1]||'{}');
        const apis = ws?.fields?.last_check?.mapValue?.fields?.apis?.arrayValue?.values || [];
        const g = apis.find(a => a?.mapValue?.fields?.api?.stringValue === 'gmail')?.mapValue?.fields;
        const ma = g?.mail_access?.arrayValue?.values || [];
        for (const u of ma) { const e = u?.mapValue?.fields?.email?.stringValue; if (e) console.log(e); }
      } catch {}
    " "$WS_DOC" 2>/dev/null | tr -d '\r' || true)"
    for staff in $STAFF_EMAILS; do
      gcloud iap web add-iam-policy-binding --resource-type=cloud-run --region="$REGION" --service="$UI_SERVICE" \
        --project="$PROJECT" --member="user:${staff}" --role="roles/iap.httpsResourceAccessor" --quiet >/dev/null 2>&1 || true
    done
  fi
fi

echo "=== [7/8] Configuring Pub/Sub Gmail push & Cloud Scheduler crons ==="
if ! gcloud pubsub topics describe "$TOPIC" --project="$PROJECT" >/dev/null 2>&1; then
  gcloud pubsub topics create "$TOPIC" --project="$PROJECT" --quiet
fi
gcloud pubsub topics add-iam-policy-binding "$TOPIC" --project="$PROJECT" \
  --member="serviceAccount:gmail-api-push@system.gserviceaccount.com" --role="roles/pubsub.publisher" --quiet >/dev/null
gcloud iam service-accounts add-iam-policy-binding "$DESK_SA" --project="$PROJECT" \
  --member="serviceAccount:${PUBSUB_SA}" --role="roles/iam.serviceAccountTokenCreator" --quiet >/dev/null || true

if ! gcloud pubsub subscriptions describe "$SUB" --project="$PROJECT" >/dev/null 2>&1; then
  gcloud pubsub subscriptions create "$SUB" --topic="$TOPIC" --project="$PROJECT" \
    --push-endpoint="${WORKER_URL}/api/internal/webhooks/gmail" \
    --push-auth-service-account="$DESK_SA" --push-auth-token-audience="$WORKER_URL" --quiet
else
  gcloud pubsub subscriptions modify-push-config "$SUB" --project="$PROJECT" \
    --push-endpoint="${WORKER_URL}/api/internal/webhooks/gmail" \
    --push-auth-service-account="$DESK_SA" --push-auth-token-audience="$WORKER_URL" --quiet
fi

ensure_cron() {
  local name="$1" sched="$2" uri="$3"
  if gcloud scheduler jobs describe "$name" --location="$REGION" --project="$PROJECT" >/dev/null 2>&1; then
    gcloud scheduler jobs update http "$name" --location="$REGION" --project="$PROJECT" \
      --schedule="$sched" --uri="$uri" --http-method=POST \
      --oidc-service-account-email="$DESK_SA" --oidc-token-audience="$WORKER_URL" --quiet
  else
    gcloud scheduler jobs create http "$name" --location="$REGION" --project="$PROJECT" \
      --schedule="$sched" --uri="$uri" --http-method=POST \
      --oidc-service-account-email="$DESK_SA" --oidc-token-audience="$WORKER_URL" --quiet
  fi
}
ensure_cron "legal-desk-reconcile" "*/5 * * * *" "${WORKER_URL}/api/internal/cron/reconcile"
ensure_cron "legal-desk-watch-renew" "0 6 * * *" "${WORKER_URL}/api/internal/cron/renew-watch"

echo "=== [8/8] Seeding Firestore settings, admin user & host config/addons ==="
ACTIVE_URL="$UI_URL"
if [[ -n "$CUSTOM_DOMAIN" ]]; then
  ACTIVE_URL="https://${CUSTOM_DOMAIN}"
fi

ACCESS_TOKEN="$(gcloud auth print-access-token | tr -d '\r\n')"
SEEDED_OUT="$(ACCESS_TOKEN="$ACCESS_TOKEN" PROJECT="$PROJECT" UI_URL="$UI_URL" WORKER_URL="$WORKER_URL" \
  ACTIVE_URL="$ACTIVE_URL" CUSTOM_DOMAIN="$CUSTOM_DOMAIN" ACTIVE_USER="$ACTIVE_USER" \
  IAP_DOMAIN="$IAP_DOMAIN" WS_EMAIL="$WS_EMAIL" INTAKE_OVERRIDE="$INTAKE_OVERRIDE" \
  PARACLETE_AGENT_NAME="$PARACLETE_AGENT_NAME" PARACLETE_DASHBOARD_URL="$PARACLETE_DASHBOARD_URL" \
  node -e '
async function main() {
  const token = process.env.ACCESS_TOKEN;
  const project = process.env.PROJECT;
  const dbUrl = `https://firestore.googleapis.com/v1/projects/${project}/databases/legal-desk/documents`;
  const defUrl = `https://firestore.googleapis.com/v1/projects/${project}/databases/(default)/documents`;
  const hdr = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };

  const existingOrgRes = await fetch(`${dbUrl}/org_settings/default`, { headers: { Authorization: `Bearer ${token}` } });
  const existingOrgDoc = existingOrgRes.ok ? await existingOrgRes.json() : {};
  const ef = existingOrgDoc?.fields || {};

  const domain = (process.env.IAP_DOMAIN || "example.com").toLowerCase();
  const intakeAddress = (process.env.INTAKE_OVERRIDE || ef.intakeAddress?.stringValue || `legal@${domain}`).toLowerCase();
  const watchedMailbox = (ef.watchedMailbox?.stringValue || process.env.WS_EMAIL || "").toLowerCase();
  const agentName = process.env.PARACLETE_AGENT_NAME || ef.agentName?.stringValue || "Legal Advisor";
  const agentDashboardUrl = process.env.PARACLETE_DASHBOARD_URL || ef.agentDashboardUrl?.stringValue || "";
  const existingDomains = (ef.allowedDomains?.arrayValue?.values || []).map((v) => v.stringValue).filter(Boolean);
  const allowedDomains = existingDomains.length ? existingDomains : (domain ? [domain] : []);

  const orgFields = {
    intakeAddress: { stringValue: intakeAddress },
    agentName: { stringValue: agentName },
    accessMode: { stringValue: ef.accessMode?.stringValue || "domain" },
    defaultUrl: { stringValue: process.env.UI_URL },
    customDomain: process.env.CUSTOM_DOMAIN ? { stringValue: process.env.CUSTOM_DOMAIN } : { nullValue: null },
    wakeAgentOnNewMatter: { booleanValue: ef.wakeAgentOnNewMatter?.booleanValue !== undefined ? ef.wakeAgentOnNewMatter.booleanValue : true },
    allowedDomains: { arrayValue: { values: allowedDomains.map((d) => ({ stringValue: d })) } },
  };
  if (watchedMailbox) orgFields.watchedMailbox = { stringValue: watchedMailbox };
  if (agentDashboardUrl) orgFields.agentDashboardUrl = { stringValue: agentDashboardUrl };

  const orgMask = Object.keys(orgFields).map((k) => `updateMask.fieldPaths=${encodeURIComponent(k)}`).join("&");
  const orgRes = await fetch(`${dbUrl}/org_settings/default?${orgMask}`, {
    method: "PATCH",
    headers: hdr,
    body: JSON.stringify({ fields: orgFields }),
  });
  if (!orgRes.ok) throw new Error(`org_settings/default patch failed: ${orgRes.status} ${await orgRes.text()}`);

  if (process.env.ACTIVE_USER && process.env.ACTIVE_USER.includes("@")) {
    const email = process.env.ACTIVE_USER.toLowerCase();
    const userUrl = `${dbUrl}/users/${encodeURIComponent(email)}`;
    const existingUser = await fetch(userUrl, { headers: { Authorization: `Bearer ${token}` } });
    if (existingUser.status === 404) {
      const userRes = await fetch(userUrl, {
        method: "PATCH",
        headers: hdr,
        body: JSON.stringify({
          fields: {
            email: { stringValue: email },
            name: { stringValue: email.split("@")[0] },
            role: { stringValue: "admin" },
            status: { stringValue: "active" },
            active: { booleanValue: true },
          },
        }),
      });
      if (!userRes.ok) throw new Error(`admin user seed failed: ${userRes.status} ${await userRes.text()}`);
    }
  }

  const addonFields = {
    installed: { booleanValue: true },
    label: { stringValue: "Legal Desk" },
    status: { stringValue: "ready" },
    version: { stringValue: "0.2.0" },
    service: { stringValue: "legal-desk" },
    url: { stringValue: process.env.ACTIVE_URL },
    default_url: { stringValue: process.env.UI_URL },
    worker_url: { stringValue: process.env.WORKER_URL },
    api_url: { stringValue: process.env.WORKER_URL },
    custom_domain: process.env.CUSTOM_DOMAIN ? { stringValue: process.env.CUSTOM_DOMAIN } : { nullValue: null },
    updated_at: { stringValue: new Date().toISOString() },
  };
  const addonRes = await fetch(`${defUrl}/config/addons?updateMask.fieldPaths=legal_desk`, {
    method: "PATCH",
    headers: hdr,
    body: JSON.stringify({ fields: { legal_desk: { mapValue: { fields: addonFields } } } }),
  });
  if (!addonRes.ok) throw new Error(`config/addons patch failed: ${addonRes.status} ${await addonRes.text()}`);
  console.log(intakeAddress);
}
main().catch((e) => { console.error(e); process.exit(1); });
' | tr -d '\r')"

echo "=== Triggering initial Gmail Watch registration & backfill reconcile ==="
gcloud scheduler jobs run "legal-desk-watch-renew" --location="$REGION" --project="$PROJECT" --quiet || true
gcloud scheduler jobs run "legal-desk-reconcile" --location="$REGION" --project="$PROJECT" --quiet || true

echo "=== Legal Desk Deployed ==="
echo "UI URL (IAP):   ${ACTIVE_URL}"
echo "Worker (OIDC):  ${WORKER_URL}"
echo "Intake (@legal): ${SEEDED_OUT:-${INTAKE_OVERRIDE:-legal@example.com}}"
