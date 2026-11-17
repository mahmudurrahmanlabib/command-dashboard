"use client";
/**
 * Assign one or more Unassigned resources to an organization (and optionally
 * a product). Core checks that the viewer manages the resources' connection
 * and may organize in the target organization.
 */
import { useRouter } from "next/navigation";
import { useEffect, useId, useState, useTransition } from "react";
import { toast } from "sonner";
import { assignResourcesAction } from "@/app/(app)/inbox/actions";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { plural } from "@/components/organize/bits";

export type AssignTargetOption = { id: string; name: string; products: { id: string; name: string }[] };

export function AssignDialog({
  open,
  onOpenChange,
  resources,
  targets,
  initial,
  note,
  onDone,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  resources: { id: string; displayName: string }[];
  targets: AssignTargetOption[];
  initial?: { organizationId: string; productId: string | null } | null;
  /** Shown above the form, e.g. why the proposed product can't be picked yet. */
  note?: string | null;
  onDone?: () => void;
}) {
  const [orgId, setOrgId] = useState("");
  const [productId, setProductId] = useState("");
  const [pending, start] = useTransition();
  const router = useRouter();
  const orgField = useId();
  const productField = useId();

  const initialKey = initial ? `${initial.organizationId}:${initial.productId ?? ""}` : "";
  useEffect(() => {
    if (!open) return;
    const org = initial && targets.some((t) => t.id === initial.organizationId) ? initial.organizationId : (targets.length === 1 ? targets[0]!.id : "");
    setOrgId(org);
    const products = targets.find((t) => t.id === org)?.products ?? [];
    setProductId(initial?.productId && products.some((p) => p.id === initial.productId) ? initial.productId : "");
    // Reset only when the dialog opens or its suggestion changes, not on every parent render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialKey]);

  const target = targets.find((t) => t.id === orgId);
  const shown = resources.slice(0, 6);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!orgId) return;
    start(async () => {
      const res = await assignResourcesAction({ resourceIds: resources.map((r) => r.id), organizationId: orgId, productId: productId || null });
      if (!res.ok) return void toast.error(res.error);
      const where = [target?.name, target?.products.find((p) => p.id === productId)?.name].filter(Boolean).join(" › ");
      toast.success(`Assigned ${plural(res.data?.assigned ?? resources.length, "resource")} to ${where}.`);
      onOpenChange(false);
      onDone?.();
      router.refresh();
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-5 p-5 sm:max-w-md" style={{ background: "var(--card)", borderRadius: 22, border: "1px solid var(--line2)", color: "var(--text)" }}>
        <div className="flex flex-col gap-1 pr-8">
          <DialogTitle className="disp" style={{ fontSize: 21, fontWeight: 500 }}>
            Assign {resources.length === 1 ? resources[0]!.displayName : plural(resources.length, "resource")}
          </DialogTitle>
          <DialogDescription style={{ color: "var(--muted)", fontSize: 13 }}>
            It moves out of Unassigned now. Rules and your AI won’t touch it after that.
          </DialogDescription>
        </div>
        {resources.length > 1 && (
          <ul className="m-0 flex list-none flex-wrap gap-1.5 p-0">
            {shown.map((r) => (
              <li key={r.id} className="chip">{r.displayName}</li>
            ))}
            {resources.length > shown.length && <li className="chip">and {resources.length - shown.length} more</li>}
          </ul>
        )}
        {note && <p className="m-0" style={{ fontSize: 13, color: "var(--orange-tx)" }}>{note}</p>}
        {targets.length === 0 ? (
          <p className="m-0" style={{ color: "var(--muted)" }}>You can’t organize resources in any organization. Ask an owner or admin of one to give you the editor role.</p>
        ) : (
          <form onSubmit={submit} className="flex flex-col gap-4">
            <div className="field">
              <label htmlFor={orgField}>Organization</label>
              <select
                id={orgField}
                className="inp"
                required
                value={orgId}
                onChange={(e) => {
                  setOrgId(e.target.value);
                  setProductId("");
                }}
              >
                <option value="" disabled>Choose an organization</option>
                {targets.map((t) => (
                  <option key={t.id} value={t.id}>{t.name}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor={productField}>Product <span style={{ color: "var(--faint)", fontWeight: 400 }}>(optional)</span></label>
              <select id={productField} className="inp" value={productId} onChange={(e) => setProductId(e.target.value)} disabled={!target}>
                <option value="">No product, just the organization</option>
                {target?.products.map((p) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </select>
            </div>
            <div className="flex flex-wrap justify-end gap-2 pt-1">
              <button type="button" className="pill" onClick={() => onOpenChange(false)}>Cancel</button>
              <button type="submit" className="pill solid" disabled={!orgId || pending}>
                {pending ? "Assigning…" : `Assign ${resources.length === 1 ? "" : plural(resources.length, "resource")}`.trim()}
              </button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
