"use client";
/**
 * The catalog's interactive bits: Move…, New product, Add resource and the
 * copy-id button. Core does all permission checks; these only hide buttons
 * the viewer couldn't use anyway.
 */
import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import { CheckIcon, CopyIcon, PencilIcon, PlusIcon } from "lucide-react";
import { toast } from "sonner";
import type { MoveTargets } from "@command/core";
import { createProductAction, createResourceAction, updateProductAction } from "@/app/actions";
import { moveResourceAction } from "@/app/(app)/resources/actions";
import { ResourceFields, readResourceForm, type AccountChoice } from "@/components/catalog/resource-form";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

const DIALOG_STYLE: React.CSSProperties = { background: "var(--card)", borderRadius: 22, border: "1px solid var(--line2)", color: "var(--text)" };

function DialogHead({ title, description }: { title: string; description: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1 pr-8">
      <DialogTitle className="disp" style={{ fontSize: 21, fontWeight: 500 }}>
        {title}
      </DialogTitle>
      <DialogDescription style={{ color: "var(--muted)", fontSize: 13 }}>{description}</DialogDescription>
    </div>
  );
}

function Actions({ onCancel, pending, label, pendingLabel, disabled }: { onCancel: () => void; pending: boolean; label: string; pendingLabel: string; disabled?: boolean }) {
  return (
    <div className="flex flex-wrap justify-end gap-2 pt-1">
      <button type="button" className="pill" onClick={onCancel}>
        Cancel
      </button>
      <button type="submit" className="pill solid" disabled={disabled || pending}>
        {pending ? pendingLabel : label}
      </button>
    </div>
  );
}

/* ---- Move… ----------------------------------------------------------------- */

export function MoveButton({
  resource,
  move,
}: {
  resource: { id: string; displayName: string; organizationId: string | null; productId: string | null };
  move: MoveTargets;
}) {
  const [open, setOpen] = useState(false);
  const [orgId, setOrgId] = useState(resource.organizationId ?? "");
  const [productId, setProductId] = useState(resource.productId ?? "");
  const [pending, start] = useTransition();
  const router = useRouter();
  const orgField = useId();
  const productField = useId();
  const target = move.targets.find((t) => t.id === orgId);
  const unchanged = orgId === (resource.organizationId ?? "") && productId === (resource.productId ?? "");

  if (!move.canMove) return <DisabledPill label="Move…" reason={move.reason ?? "You can't move this resource."} />;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!orgId) return;
    start(async () => {
      const res = await moveResourceAction({ resourceId: resource.id, organizationId: orgId, productId: productId || null });
      if (!res.ok) return void toast.error(res.error);
      const where = [target?.name, target?.products.find((p) => p.id === productId)?.name].filter(Boolean).join(" › ");
      toast.success(res.data?.changed ? `Moved to ${where}.` : `It's already in ${where}.`);
      setOpen(false);
      router.refresh();
    });
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) {
          setOrgId(resource.organizationId ?? (move.targets.length === 1 ? move.targets[0]!.id : ""));
          setProductId(resource.productId ?? "");
        }
      }}
    >
      <DialogTrigger asChild>
        <button type="button" className="pill">
          Move…
        </button>
      </DialogTrigger>
      <DialogContent className="gap-5 p-5 sm:max-w-md" style={DIALOG_STYLE}>
        <DialogHead
          title={`Move ${resource.displayName}`}
          description={
            resource.organizationId
              ? "Pick where it belongs. It’s marked as placed by you, so rules won’t move it again."
              : "Place it in an organization. It leaves Unassigned now, and rules won’t move it again."
          }
        />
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
              <option value="" disabled>
                Choose an organization
              </option>
              {move.targets.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor={productField}>
              Product <span style={{ color: "var(--faint)", fontWeight: 400 }}>(optional)</span>
            </label>
            <select id={productField} className="inp" value={productId} onChange={(e) => setProductId(e.target.value)} disabled={!target}>
              <option value="">No product, just the organization</option>
              {target?.products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
          <Actions onCancel={() => setOpen(false)} pending={pending} label="Move" pendingLabel="Moving…" disabled={!orgId || unchanged} />
        </form>
      </DialogContent>
    </Dialog>
  );
}

/* ---- New product ----------------------------------------------------------- */

export function NewProductButton({ orgs, defaultOrgId, size }: { orgs: { id: string; name: string }[]; defaultOrgId?: string | null; size?: "sm" }) {
  const [open, setOpen] = useState(false);
  const [orgId, setOrgId] = useState(defaultOrgId ?? (orgs.length === 1 ? orgs[0]!.id : ""));
  const [pending, start] = useTransition();
  const router = useRouter();
  const ids = { org: useId(), name: useId(), desc: useId(), url: useId() };
  if (!orgs.length) return null;

  const submit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const name = String(fd.get("name") ?? "").trim();
    const description = String(fd.get("description") ?? "").trim() || undefined;
    const url = String(fd.get("url") ?? "").trim() || undefined;
    if (!orgId || !name) return;
    start(async () => {
      const res = await createProductAction(orgId, name, description, url);
      if (!res.ok) return void toast.error(res.error);
      toast.success(`Created ${name}.`);
      setOpen(false);
      if (res.data?.id) router.push(`/p/${res.data.id}`);
      else router.refresh();
    });
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <button type="button" className={size === "sm" ? "pill sm" : "pill"}>
          <PlusIcon aria-hidden="true" />
          New product
        </button>
      </DialogTrigger>
      <DialogContent className="gap-5 p-5 sm:max-w-md" style={DIALOG_STYLE}>
        <DialogHead title="New product" description="A product groups an organization’s apps, domains, containers and repositories." />
        <form onSubmit={submit} className="flex flex-col gap-4">
          {orgs.length > 1 && (
            <div className="field">
              <label htmlFor={ids.org}>Organization</label>
              <select id={ids.org} className="inp" required value={orgId} onChange={(e) => setOrgId(e.target.value)}>
                <option value="" disabled>
                  Choose an organization
                </option>
                {orgs.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="field">
            <label htmlFor={ids.name}>Name</label>
            <input id={ids.name} name="name" className="inp" required maxLength={80} placeholder="e.g. AtlasAgents" autoFocus autoComplete="off" />
          </div>
          <div className="field">
            <label htmlFor={ids.desc}>
              Description <span style={{ color: "var(--faint)", fontWeight: 400 }}>(optional)</span>
            </label>
            <input id={ids.desc} name="description" className="inp" maxLength={500} autoComplete="off" />
          </div>
          <ProductUrlField id={ids.url} />
          <Actions onCancel={() => setOpen(false)} pending={pending} label="Create product" pendingLabel="Creating…" disabled={!orgId} />
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ProductUrlField({ id, defaultValue }: { id: string; defaultValue?: string | null }) {
  return (
    <div className="field">
      <label htmlFor={id}>
        App address <span style={{ color: "var(--faint)", fontWeight: 400 }}>(optional)</span>
      </label>
      <input id={id} name="url" type="url" className="inp" maxLength={2000} placeholder="https://app.example.com" defaultValue={defaultValue ?? ""} autoComplete="off" />
      <span className="text-[12.5px]" style={{ color: "var(--muted)" }}>Where the product itself runs. Its card links straight there.</span>
    </div>
  );
}

/* ---- Edit product ---------------------------------------------------------- */

export function EditProductButton({ product }: { product: { id: string; name: string; description: string | null; url: string | null } }) {
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const router = useRouter();
  const ids = { name: useId(), desc: useId(), url: useId() };

  const submit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const input = {
      name: String(fd.get("name") ?? "").trim(),
      description: String(fd.get("description") ?? "").trim(),
      url: String(fd.get("url") ?? "").trim(),
    };
    if (!input.name) return;
    start(async () => {
      const res = await updateProductAction(product.id, input);
      if (!res.ok) return void toast.error(res.error);
      toast.success("Product saved.");
      setOpen(false);
      router.refresh();
    });
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <button type="button" className="pill">
          <PencilIcon aria-hidden="true" />
          Edit product
        </button>
      </DialogTrigger>
      <DialogContent className="gap-5 p-5 sm:max-w-md" style={DIALOG_STYLE}>
        <DialogHead title="Edit product" description="Its name, what it is, and where its app runs." />
        <form onSubmit={submit} className="flex flex-col gap-4">
          <div className="field">
            <label htmlFor={ids.name}>Name</label>
            <input id={ids.name} name="name" className="inp" required maxLength={120} defaultValue={product.name} autoComplete="off" />
          </div>
          <div className="field">
            <label htmlFor={ids.desc}>
              Description <span style={{ color: "var(--faint)", fontWeight: 400 }}>(optional)</span>
            </label>
            <input id={ids.desc} name="description" className="inp" maxLength={500} defaultValue={product.description ?? ""} autoComplete="off" />
          </div>
          <ProductUrlField id={ids.url} defaultValue={product.url} />
          <Actions onCancel={() => setOpen(false)} pending={pending} label="Save" pendingLabel="Saving…" />
        </form>
      </DialogContent>
    </Dialog>
  );
}

/* ---- Add resource (by hand, into a product) -------------------------------- */

export function AddResourceButton({ organizationId, productId, productName, accounts }: { organizationId: string; productId: string; productName: string; accounts?: AccountChoice[] }) {
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const router = useRouter();

  const submit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const values = readResourceForm(new FormData(e.currentTarget));
    start(async () => {
      const res = await createResourceAction({ organizationId, productId, ...values });
      if (!res.ok) return void toast.error(res.error);
      toast.success(`Added ${values.displayName}.`);
      setOpen(false);
      router.refresh();
    });
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <button type="button" className="pill" style={{ marginLeft: "auto" }}>
          <PlusIcon aria-hidden="true" />
          Add resource
        </button>
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] gap-5 overflow-y-auto p-5 sm:max-w-xl" style={DIALOG_STYLE}>
        <DialogHead title={`Add to ${productName}`} description="Register a server, app, link or anything else by hand. Connectors add the rest on every sync." />
        <form onSubmit={submit} className="flex flex-col gap-4">
          <ResourceFields namePlaceholder={`e.g. ${productName} Console`} accounts={accounts} />
          <Actions onCancel={() => setOpen(false)} pending={pending} label="Add resource" pendingLabel="Adding…" />
        </form>
      </DialogContent>
    </Dialog>
  );
}

/* ---- A design action that can't be done safely --------------------------- */

/**
 * A pill shown disabled, with the reason in a tooltip and for screen readers.
 * A disabled button can't take focus, so the tooltip hangs on a focusable wrapper.
 */
export function DisabledPill({ label, reason }: { label: string; reason: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span tabIndex={0} className="inline-flex rounded-full" aria-label={`${label} is not available. ${reason}`}>
          <button type="button" className="pill" disabled aria-hidden="true" tabIndex={-1}>
            {label}
          </button>
        </span>
      </TooltipTrigger>
      <TooltipContent className="max-w-72">{reason}</TooltipContent>
    </Tooltip>
  );
}

/* ---- Copy id ------------------------------------------------------------- */

export function CopyIdButton({ value }: { value: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="cbtn"
      aria-label="Copy id"
      style={{ width: 32, height: 32 }}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        } catch {
          toast.error("Couldn't copy. Select the id and copy it instead.");
        }
      }}
    >
      {done ? <CheckIcon className="i" style={{ width: 15, height: 15 }} aria-hidden="true" /> : <CopyIcon className="i" style={{ width: 15, height: 15 }} aria-hidden="true" />}
    </button>
  );
}
