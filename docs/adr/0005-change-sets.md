# ADR-0005: Change sets: AI proposes, a human approves in Command

- **Status:** Accepted (Phase 0)
- **Date:** 2026-11-05

## Context

PRD 8.5 requires every AI modification to go through understand → plan → validate → preview → apply → confirm, with RBAC, idempotency, concurrency checks, audit and reversibility. AI clients differ in how (and whether) they show confirmations.

## Decision

1. **A single write path for AI:** `propose_changes(title, summary, idempotencyKey, operations[])`. Operations are typed and versioned (`schemaVersion: 1`, `core/changesets/operations.ts`):
   - `create_product`
   - `assign_resource` (with a `reason`)
   - `register_resource`
   - `create_dashboard`
   - `update_dashboard` (full layout plus `baseRevision`)
   - `create_rule`

   `$refs` let later operations point at objects created earlier in the same set.
2. **Validation runs at proposal time** and **again at approval time** (`core/changesets/validate.ts`). It simulates the operations in order and checks:
   - Schema, and `$ref` resolution. Real ids are pre-allocated, so the preview and the result match.
   - Authorization per operation and per organization.
   - That resources and products are in the same organization as the dashboard or assignment, so nothing references across tenants.
   - Visibility. An inaccessible id reads as "not found", so it can't be used to probe other tenants.
   - Widget config schemas and grid bounds.
   - `baseRevision` against the current dashboard revision.
   - For rules, a preview of the unassigned resources the rule would claim right now.

   The report holds a human-readable line per operation, warnings (removals, moves between organizations, AI-provided facts) and errors.
3. **Approval is human-only and happens in Command** (`/inbox/[id]`). It works the same with every AI client, and the approval itself is audited. AI principals can't approve.
4. **Approval never widens access.** The change set is re-validated with the **proposer's** principal as it was: same AI client, same scopes, and the current org AI-access settings. If the user turned AI access off in the meantime, or the dashboard changed, the set doesn't apply and becomes `conflict` or `invalid`.
5. **Apply is one transaction.** The change-set row is locked (`FOR UPDATE`). Each `update_dashboard` uses compare-and-swap on `revision`. Every operation writes an audit event and every dashboard change writes a `dashboard_version`. After apply, any newly created rules run against Unassigned.
6. **Idempotency:** `(created_by_user_id, idempotency_key)` is unique. A retry returns the existing change set.
7. **Phase 0 approval policy:** only the user whose AI proposed a change set can approve it. Org admins approving a teammate's AI proposals, and auto-approving low-risk changes (PRD open decision 8), are deliberately deferred.

## Consequences

- Humans editing in the UI save directly, with the same revision check and version history. The change-set flow is for AI-originated writes, which keeps the editor fast.
- Undo is implemented as data (`dashboard_version`). Phase 0 has no "restore version" UI yet.
