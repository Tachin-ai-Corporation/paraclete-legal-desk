# paraclete-legal-desk

Optional unified `@legal` intake, counsel decision cockpit (<=5% human oversight), obligations & litigation-hold registry, AI copilot, and tamper-evident legal governance add-on for [Paraclete](https://github.com/Tachin-ai-Corporation/paraclete).

## Architecture

- **Co-hosted & isolated:** Installs into an existing Paraclete GCP project using its own Cloud Run services (`legal-desk` behind Direct IAP for org users, and `legal-desk-worker` behind OIDC IAM auth for the agent VM, Pub/Sub push, and Cloud Scheduler), a dedicated Firestore named database (`legal-desk`), and a dedicated GCS bucket (`<project>-legal-desk`).
- **Reusable `lib/desk-core/` + `lib/legal/`:** Separates shared departmental add-on plumbing (Firestore REST, GCS signed URLs, Direct IAP + OIDC auth, SHA-256 hash-chained audit ledger, `(default)/intake` wakeups, DWD Workspace client, and Copilot drawer) from Legal domain rules.
- **Single unified `@legal` intake:** All inbound legal mail, forwarded aliases, portal matters, and Drive documents route into one `@legal` queue where the Legal Advisor agent prepares 95% of the review, redline, obligations, and draft package before surfacing crisp counsel decision buttons (`needs_counsel`).
- **Legal governance & non-commitment guardrails:** Code-enforced guardrails block autonomous external commitments (`--auto`) on contracts, DPAs, DSARs, subpoenas, and legal opinions, and verify active litigation-hold conflicts before any deletion proceeds.

## Install into a Paraclete project

```bash
./install/install.sh --project <gcp-project> --region us-central1
```
