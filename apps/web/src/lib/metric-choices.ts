import { METRICS } from "@command/core";
import type { MetricChoice } from "@/components/business/business-forms";

const NOT_FOR_ENTRY = ["cpu_usage", "memory_usage", "disk_usage", "dns_queries", "dns_blocked", "email_unread", "messages"];

/** The metrics a person can enter by hand ("Enter a value"). */
export function metricChoices(): MetricChoice[] {
  return METRICS.filter((m) => !m.key.startsWith("ai_") && !m.key.startsWith("agent_") && !NOT_FOR_ENTRY.includes(m.key)).map((m) => ({ key: m.key, label: m.label, unit: m.unit, sensitive: m.sensitive, category: m.category }));
}
