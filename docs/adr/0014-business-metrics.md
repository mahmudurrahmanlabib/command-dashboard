# ADR-0014: Business metrics and activity, never invented

- **Status:** Accepted (2026-11-29).

## Context

Each organization is a business with products. People want revenue, MRR, customers, churn, traffic and operational numbers per business and per product, from Stripe, analytics and the like, plus numbers no connector provides. Showing a zero for "we don't know" would be a fabricated number.

## Decision

1. **Daily series** (`metric_series`, `metric_point`): one series per scope (organization, optionally product), metric key, dimension (for example a model or a currency) and source (a connection or manual entry). Points are one value per day. The catalog (`core/metrics.ts`, `METRICS`) defines each key's unit, whether days are summed or the last value is taken, its category (financial, growth, operational, communication, AI, infrastructure) and whether it is **sensitive**. Connectors can also report `custom:<sum|last>:<name>` series.
2. **Absent is not zero.** A KPI exists only if some source reported the metric in the period. Widgets and pages show *Not connected* or *unavailable* otherwise. Connectors write explicit zeros only for days the provider itself reports as zero (for example Stripe days without payments).
3. **Currencies are never added together.** A KPI reports the business's currency and lists other currencies apart.
4. **Derived numbers say how.** ARR (MRR × 12), profit (revenue − expenses), ARPU and lifetime value are computed only from reported inputs and carry a `derived` explanation that the UI shows.
5. **Financial data is a permission.** Sensitive series (revenue, MRR, expenses, costs, AI cost) and payment activity need `finance:read` (owners, admins, editors). Members and viewers see growth and operational numbers. AI clients never get financial data.
6. **Manual values** (`metrics:write`) fill gaps such as expenses or leads; they're audited and can be deleted per day.
7. **Activity** (`activity_item`) is a normalized feed of what happened (payments, deployments, releases, agent sessions, messages, alerts), unique per connection and external id, with payment-like items marked sensitive. Titles are provider text.
8. Business and product overviews and the metric widgets use the same read model (`getMetricKpis`, `getBusinessOverview`), so a dashboard widget and the business page always agree.

## Consequences

- Without connections a business page is honest and mostly empty. That's intended.
- Figures are daily; intraday revenue or real-time traffic aren't modeled.
