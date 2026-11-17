import { Chip, type Tone } from "@/components/cmd/primitives";

const TONES: Record<string, { tone: Tone; label: string }> = {
  pending: { tone: "hot", label: "Waiting for your approval" },
  applied: { tone: "ok", label: "Applied" },
  rejected: { tone: "default", label: "Rejected" },
  invalid: { tone: "bad", label: "Invalid" },
  conflict: { tone: "warn", label: "Conflict" },
  failed: { tone: "bad", label: "Failed" },
};

/** A change set's status as a design chip (with a dot while pending). */
export function StatusChip({ status, label, size }: { status: string; label?: string; size?: "xs" | "lg" }) {
  const t = TONES[status] ?? { tone: "default" as Tone, label: status };
  return (
    <Chip tone={t.tone} size={size}>
      {status === "pending" && <span className="dot hot" style={{ width: 6, height: 6 }} aria-hidden="true" />}
      {label ?? t.label}
    </Chip>
  );
}
