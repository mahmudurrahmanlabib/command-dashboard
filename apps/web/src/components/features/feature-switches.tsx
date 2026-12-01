"use client";
/**
 * On/off switches for the parts of Command a person wants (ADR-0018). Used in
 * Settings → Features (saves each change at once) and on the first-sign-in
 * screen (saves when they continue). Switching off only hides things.
 */
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { setMyFeaturesAction } from "@/app/actions";

export type FeatureOption = { key: string; label: string; description: string };

function Switch({ on, label, onChange, disabled }: { on: boolean; label: string; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!on)}
      className="relative shrink-0 cursor-pointer transition-colors disabled:cursor-default disabled:opacity-60"
      style={{ width: 44, height: 26, borderRadius: 999, border: `1px solid ${on ? "var(--orange-line)" : "var(--line2)"}`, background: on ? "var(--orange)" : "var(--line)" }}
    >
      <span
        aria-hidden="true"
        className="absolute top-[3px] block transition-[left]"
        style={{ left: on ? 21 : 3, width: 18, height: 18, borderRadius: 999, background: "var(--panel)", boxShadow: "0 1px 2px rgb(0 0 0 / 0.25)" }}
      />
    </button>
  );
}

export function FeatureSwitches({
  options,
  initial,
  defaults,
  mode,
}: {
  options: FeatureOption[];
  initial: Record<string, boolean>;
  /** The instance defaults, shown as a hint when a choice differs from them. */
  defaults: Record<string, boolean>;
  mode: "settings" | "welcome";
}) {
  const [values, setValues] = useState(initial);
  const [pending, start] = useTransition();
  const router = useRouter();

  const save = (next: Record<string, boolean>, onboarded: boolean, after?: () => void) =>
    start(async () => {
      const res = await setMyFeaturesAction(next, onboarded);
      if (!res.ok) {
        toast.error(res.error);
        if (mode === "settings") setValues(values);
        return;
      }
      after?.();
      router.refresh();
    });

  const change = (key: string, on: boolean) => {
    const next = { ...values, [key]: on };
    setValues(next);
    if (mode === "settings") save(next, false, () => toast.success(`${options.find((o) => o.key === key)?.label ?? "Feature"} ${on ? "on" : "off"}`));
  };

  return (
    <div className="flex flex-col gap-4">
      <ul className="m-0 flex list-none flex-col p-0" style={{ border: "1px solid var(--line2)", borderRadius: 18 }}>
        {options.map((o, i) => (
          <li key={o.key} className="flex items-center gap-4 px-4 py-3.5 sm:px-5" style={{ borderTop: i ? "1px solid var(--line)" : undefined }}>
            <div className="min-w-0 flex-1">
              <div className="font-medium" id={`feat-${o.key}`}>{o.label}</div>
              <div className="text-[13px]" style={{ color: "var(--muted)" }}>
                {o.description}
                {mode === "settings" && values[o.key] !== defaults[o.key] && <span style={{ color: "var(--faint)" }}> · {defaults[o.key] ? "on" : "off"} by default here</span>}
              </div>
            </div>
            <Switch on={!!values[o.key]} label={o.label} onChange={(v) => change(o.key, v)} disabled={pending && mode === "settings"} />
          </li>
        ))}
      </ul>
      {mode === "welcome" && (
        <div className="flex flex-wrap items-center justify-end gap-2">
          <span className="mr-auto text-[13px]" style={{ color: "var(--muted)" }}>You can change these any time in Settings → Features.</span>
          <button type="button" className="pill solid" disabled={pending} onClick={() => save(values, true, () => router.push("/"))}>
            {pending ? "Saving…" : "Continue"}
          </button>
        </div>
      )}
    </div>
  );
}
