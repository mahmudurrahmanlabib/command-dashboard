import { newId, schema, type Tx } from "@command/db";

export type AuditInput = {
  actorUserId?: string | null;
  actorClientId?: string | null;
  via: "ui" | "api" | "mcp" | "system";
  organizationId?: string | null;
  action: string;
  targetType?: string;
  targetId?: string;
  result: "success" | "denied" | "failed";
  details?: Record<string, unknown>;
};

const SECRET_KEYS = /secret|token|password|credential|apikey|api_key|authorization/i;

/** Remove secret-looking keys anywhere in the payload before it's stored. */
export function redact(value: unknown, depth = 0): unknown {
  if (depth > 6) return "[truncated]";
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => redact(v, depth + 1));
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [
        k,
        SECRET_KEYS.test(k) ? "[redacted]" : redact(v, depth + 1),
      ]),
    );
  }
  if (typeof value === "string" && value.length > 500) return `${value.slice(0, 500)}…`;
  return value;
}

export async function recordAudit(db: Tx, event: AuditInput) {
  await db.insert(schema.auditEvent).values({
    id: newId("audit"),
    actorUserId: event.actorUserId ?? null,
    actorClientId: event.actorClientId ?? null,
    via: event.via,
    organizationId: event.organizationId ?? null,
    action: event.action,
    targetType: event.targetType,
    targetId: event.targetId,
    result: event.result,
    details: (redact(event.details ?? {}) as Record<string, unknown>) ?? {},
  });
}
