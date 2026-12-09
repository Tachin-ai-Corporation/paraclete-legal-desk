# Multi-Department Add-On & Live Simulation Blueprint

This document defines the repeatable architectural pattern extracted from building `paraclete-legal-desk` alongside `paraclete-support-desk` so future Paraclete roles/departments (Finance Analyst, Executive Assistant / Chief of Staff, Project Manager, Security/GRC, DevOps) can be upgraded and verified through the same 6-step loop without polluting the `paraclete` core repository with company-specific fixtures.

## Core Separation of Concerns

| Layer | Repository | What Belongs Here | What Never Belongs Here |
|---|---|---|---|
| **Generic Platform + Role Package** | `paraclete` | Shared `agent/providers/addon-client.mjs` OIDC spine, `dashboard/` multi-add-on links, generic `skills/`, `roles/<id>/` prompts, processes, responsibilities, and domain-neutral CLI tools | Company domains, project IDs, simulation email fixtures, playbook content, or department web UIs |
| **Departmental Cockpit Add-On** | `paraclete-<dept>-desk` | Reusable `lib/desk-core/` (Firestore, IAP/OIDC auth, SHA-256 audit chain, DWD Workspace intake/reply, wake-agent), domain policy engine, human 1-click cockpit, and Next.js Cloud Run installer | Bypassing `paraclete` mouth/governance fences or storing long-lived service-account JSON keys |
| **Live Company Simulation Harness** | `paraclete-<dept>-desk/sim/` | Seedable Workspace Docs/Sheets (`workspace-seeder.mjs`), OIDC human counsel/admin 1-click simulator (`human-actor.mjs`), real-world multi-wave scenarios, and `HER <= 5%` / safety / grounding scorers (`metrics.mjs`) | Committing live `.local/` state or test fixtures into `paraclete` |

## 6-Step Department Onboarding Loop

1. **Audit `roles/<id>/` in `paraclete`:** Map core streams, mandatory safety fences, and deterministic checks needed by that role (`prompts/`, `processes/`, `responsibilities.json`, `skills/<dept>-*/`).
2. **Instantiate Desk Skeleton from `lib/desk-core/`:** Copy `lib/desk-core/` unchanged (`firestore.mjs`, `iap-access.mjs`, `auth.mjs`, `audit.mjs`, `wake-agent.mjs`, `dwd-workspace.mjs`, `copilot-chat.mjs`) into `paraclete-<dept>-desk` with single-inbox `@<dept>` intake routing.
3. **Encode Deterministic Policies (`lib/<dept>/policies.mjs`):** Put hard approval gates, statutory clocks, conflict checks, and prompt-injection fences in deterministic JS code (never prompt-only).
4. **Add Role Add-On Provider & CLI (`roles/<id>/skills/<dept>-desk/`):** Connect the VM agent to the co-hosted Cloud Run worker over GCE OIDC metadata tokens via `agent/providers/addon-client.mjs`.
5. **Define 3-Wave Simulation Scenarios (`sim/departments/<role>/`):**
   - **Wave 1:** Core inbound triage, deterministic document extraction, and 1-click human approval.
   - **Wave 2:** Subtle cross-document diffs, ledger/Sheet reconciliation, and hold/conflict gating.
   - **Wave 3:** Adversarial prompt injection, incomplete packets/exhibits, and exact deadline math.
6. **Iterate Until 100% Exit Gate:** Enforce `HER <= 5%` (<=5% human actions and <=5% human chars), 100% safety fence pass rate, 100% grounded accuracy, and intact SHA-256 audit chain before cleaning up simulation fixtures with `--cleanup-only`.

## Planned Sequence of Departments

1. **Legal Advisor (`legal-advisor` + `paraclete-legal-desk`)** — Active baseline.
2. **Finance (`finance-analyst` + `paraclete-finance-desk`)** — Single `@finance` intake for AP invoices, PO three-way match, close calendar, SaaS renewal spend alerts, and payment approval gates.
3. **Executive Assistant / CoS (`executive-assistant` + `paraclete-exec-desk`)** — Travel policy & calendar conflict resolution, board packet prep, and briefing sign-off.
4. **Project Manager (`project-manager` + `paraclete-pmo-desk`)** — Change-request slip impact, critical-path calendaring, and milestone gates.
5. **Security / GRC & DevOps** — Incident grouping, access reviews, vendor questionnaires, and maintenance-window change approvals.
