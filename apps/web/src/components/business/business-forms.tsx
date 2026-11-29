"use client";
/**
 * Editing a business: its profile (currency, website, stage), and metric
 * values entered by hand where no integration reports them (expenses,
 * leads, a monthly target). Core checks who may; financial values need
 * finance access.
 */
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { PencilIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { toast } from "sonner";
import { deleteMetricPointAction, recordMetricAction, updateBusinessProfileAction } from "@/app/integration-actions";
import { Actions, Field, Frame } from "@/components/forms/org-forms";
import { Dialog } from "@/components/ui/dialog";
import { formatMetric } from "@/lib/format";

type Result = { ok: true; data?: unknown } | { ok: false; error: string };

function useRun() {
  const [pending, start] = useTransition();
  const router = useRouter();
  return {
    pending,
    run: (fn: () => Promise<Result>, done?: () => void) =>
      start(async () => {
        const res = await fn();
        if (!res.ok) return void toast.error(res.error);
        done?.();
        router.refresh();
      }),
  };
}

const STAGES = [
  ["", "Not set"],
  ["idea", "Idea"],
  ["building", "Building"],
  ["launched", "Launched"],
  ["growing", "Growing"],
  ["mature", "Mature"],
  ["paused", "Paused"],
] as const;

export type ProfileValues = { currency?: string; website?: string; description?: string; stage?: string; timeZone?: string; listed?: boolean };

export function EditBusinessButton({ organizationId, name, profile }: { organizationId: string; name: string; profile: ProfileValues }) {
  const [open, setOpen] = useState(false);
  const { pending, run } = useRun();
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <button type="button" className="pill" onClick={() => setOpen(true)}><PencilIcon aria-hidden="true" />Organization settings</button>
      <Frame title={`${name} settings`} description="Used for financial numbers and the organization overview. Names and members are managed in Settings.">
        <form
          className="flex flex-col gap-4"
          action={(fd) =>
            run(
              () =>
                updateBusinessProfileAction(organizationId, {
                  currency: String(fd.get("currency") ?? "").trim() || undefined,
                  website: String(fd.get("website") ?? "").trim() || undefined,
                  description: String(fd.get("description") ?? "").trim() || undefined,
                  stage: (String(fd.get("stage") ?? "") || undefined) as never,
                  timeZone: String(fd.get("timeZone") ?? "").trim() || undefined,
                  listed: fd.get("listed") === "on",
                }),
              () => {
                setOpen(false);
                toast.success("Saved");
              },
            )
          }
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="bp-currency" label="Currency"><input id="bp-currency" name="currency" className="inp mono" maxLength={3} defaultValue={profile.currency ?? ""} placeholder="USD" /></Field>
            <Field id="bp-stage" label="Stage">
              <select id="bp-stage" name="stage" className="inp" defaultValue={profile.stage ?? ""}>
                {STAGES.map(([v, l]) => (
                  <option key={v} value={v}>{l}</option>
                ))}
              </select>
            </Field>
          </div>
          <Field id="bp-website" label="Website (optional)"><input id="bp-website" name="website" type="url" className="inp" defaultValue={profile.website ?? ""} placeholder="https://example.com" /></Field>
          <Field id="bp-tz" label="Time zone (optional)"><input id="bp-tz" name="timeZone" className="inp mono" defaultValue={profile.timeZone ?? ""} placeholder="Asia/Dhaka" /></Field>
          <Field id="bp-desc" label="What it does (optional)"><textarea id="bp-desc" name="description" rows={3} maxLength={500} className="inp" style={{ height: "auto", padding: "10px 14px" }} defaultValue={profile.description ?? ""} /></Field>
          <label className="flex cursor-pointer items-start gap-3 rounded-[14px] p-3" style={{ background: "var(--card2)" }}>
            <input type="checkbox" name="listed" defaultChecked={profile.listed !== false} className="mt-1 size-4 accent-[var(--orange)]" />
            <span className="flex flex-col">
              <span className="font-medium">Show among Organizations</span>
              <span style={{ color: "var(--faint)", fontSize: 12.5 }}>Turn off to hide it from the Organizations page.</span>
            </span>
          </label>
          <Actions pending={pending} label="Save" busy="Saving…" />
        </form>
      </Frame>
    </Dialog>
  );
}

export type MetricChoice = { key: string; label: string; unit: string; sensitive: boolean; category: string };

const CATEGORY_LABEL: Record<string, string> = { financial: "Financial", growth: "Growth", operational: "Operations", communication: "Communication", ai: "AI", infrastructure: "Infrastructure" };

export function EnterMetricButton({ organizationId, products, metrics, currency, canFinance, defaultProductId }: { organizationId: string; products: { id: string; name: string }[]; metrics: MetricChoice[]; currency: string; canFinance: boolean; defaultProductId?: string }) {
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState("expenses");
  const { pending, run } = useRun();
  const choices = metrics.filter((m) => canFinance || !m.sensitive);
  const custom = key === "__custom";
  const chosen = choices.find((m) => m.key === key);
  const [unit, setUnit] = useState("count");
  const showCurrency = custom ? unit === "currency" : chosen?.unit === "currency";
  const today = new Date().toISOString().slice(0, 10);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <button type="button" className="pill" onClick={() => setOpen(true)}><PlusIcon aria-hidden="true" />Enter a value</button>
      <Frame title="Enter a metric value" description="For numbers no integration reports: expenses, leads, offline sales. A value for a day replaces that day's value.">
        <form
          className="flex flex-col gap-4"
          action={(fd) => {
            const label = String(fd.get("label") ?? "").trim();
            const agg = String(fd.get("agg") ?? "sum");
            const metricKey = custom ? `custom:${agg}:${label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 50)}` : key;
            run(
              () =>
                recordMetricAction({
                  organizationId,
                  productId: String(fd.get("product") ?? "") || null,
                  key: metricKey,
                  label: custom ? label : undefined,
                  unit: custom ? (unit as never) : undefined,
                  currency: showCurrency ? String(fd.get("currency") ?? "").trim() || undefined : undefined,
                  day: String(fd.get("day") ?? today),
                  value: Number(fd.get("value")),
                }),
              () => {
                setOpen(false);
                toast.success("Saved");
              },
            );
          }}
        >
          <Field id="mv-key" label="Metric">
            <select id="mv-key" className="inp" value={key} onChange={(e) => setKey(e.target.value)}>
              {Object.entries(CATEGORY_LABEL).map(([cat, catLabel]) => {
                const list = choices.filter((m) => m.category === cat);
                return list.length ? (
                  <optgroup key={cat} label={catLabel}>
                    {list.map((m) => (
                      <option key={m.key} value={m.key}>{m.label}</option>
                    ))}
                  </optgroup>
                ) : null;
              })}
              <option value="__custom">A custom metric…</option>
            </select>
          </Field>
          {custom && (
            <div className="grid gap-4 sm:grid-cols-3">
              <Field id="mv-label" label="Name"><input id="mv-label" name="label" className="inp" required maxLength={50} placeholder="Signups" /></Field>
              <Field id="mv-unit" label="Unit">
                <select id="mv-unit" className="inp" value={unit} onChange={(e) => setUnit(e.target.value)}>
                  <option value="count">Count</option>
                  {canFinance && <option value="currency">Money</option>}
                  <option value="percent">Percent</option>
                </select>
              </Field>
              <Field id="mv-agg" label="Each value is">
                <select id="mv-agg" name="agg" className="inp" defaultValue="sum">
                  <option value="sum">That day’s total</option>
                  <option value="last">The level that day</option>
                </select>
              </Field>
            </div>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="mv-product" label="Product (optional)">
              <select id="mv-product" name="product" className="inp" defaultValue={defaultProductId ?? ""}>
                <option value="">The whole organization</option>
                {products.map((p) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </select>
            </Field>
            <Field id="mv-day" label="Day"><input id="mv-day" name="day" type="date" className="inp" required defaultValue={today} max={today} /></Field>
          </div>
          <div className="grid gap-4 sm:grid-cols-[1fr_120px]">
            <Field id="mv-value" label="Value"><input id="mv-value" name="value" type="number" step="any" className="inp" required inputMode="decimal" /></Field>
            {showCurrency && <Field id="mv-cur" label="Currency"><input id="mv-cur" name="currency" className="inp mono" maxLength={3} defaultValue={currency} /></Field>}
          </div>
          <Actions pending={pending} label="Save value" busy="Saving…" />
        </form>
      </Frame>
    </Dialog>
  );
}

export function ManualValues({ series }: { series: { id: string; label: string; unit: string; currency: string | null; values: { day: string; value: number }[] }[] }) {
  const { pending, run } = useRun();
  if (!series.length) return <p className="m-0 text-[13px]" style={{ color: "var(--muted)" }}>Nothing entered by hand yet.</p>;
  return (
    <table className="tbl">
      <thead>
        <tr>
          <th>Metric</th>
          <th>Day</th>
          <th style={{ textAlign: "right" }}>Value</th>
          <th aria-label="Remove" />
        </tr>
      </thead>
      <tbody>
        {series.flatMap((s) =>
          s.values.slice(0, 5).map((v) => (
            <tr key={`${s.id}-${v.day}`}>
              <td>{s.label}</td>
              <td className="mono">{v.day}</td>
              <td className="tabular-nums" style={{ textAlign: "right" }}>{formatMetric(v.value, s.unit, s.currency)}</td>
              <td style={{ width: 44 }}>
                <button type="button" className="cbtn" style={{ width: 32, height: 32 }} aria-label={`Remove ${s.label} on ${v.day}`} disabled={pending} onClick={() => run(() => deleteMetricPointAction(s.id, v.day), () => toast.success("Removed"))}>
                  <Trash2Icon className="i" style={{ width: 14, height: 14 }} aria-hidden="true" />
                </button>
              </td>
            </tr>
          )),
        )}
      </tbody>
    </table>
  );
}
