"use client";
/**
 * Create a product, a resource or a dashboard in an organization. Each is a
 * pill that opens a dialog in the design's style; core checks permissions.
 */
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useOrgScope } from "@/components/shell/org-scope";
import { LayoutDashboardIcon, PackagePlusIcon, PlusIcon, XIcon } from "lucide-react";
import { toast } from "sonner";
import { ResourceFields, readResourceForm, type AccountChoice } from "@/components/catalog/resource-form";
import { createDashboardAction, createProductAction, createResourceAction } from "@/app/actions";
import { TYPE_LABEL } from "@/components/dashboard/resource-type";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";

function useAction() {
  const [pending, start] = useTransition();
  const router = useRouter();
  return {
    pending,
    run: (fn: () => Promise<{ ok: boolean; error?: string } | undefined>, onOk?: () => void) =>
      start(async () => {
        const res = await fn();
        if (res && !res.ok) return void toast.error(res.error);
        onOk?.();
        router.refresh();
      }),
  };
}

type TriggerStyle = "pill" | "solid" | "sm";
const triggerClass = (style: TriggerStyle) => cn("pill", style === "solid" && "solid", style === "sm" && "sm");

/** The design's dialog frame: a rounded card with a title row and a round close button. */
export function Frame({ title, description, children }: { title: string; description: string; children: React.ReactNode }) {
  return (
    <DialogContent
      showCloseButton={false}
      className="max-h-[calc(100dvh-2rem)] gap-5 overflow-y-auto border bg-[var(--card)] text-[var(--text)] ring-0 sm:max-w-[540px]"
      style={{ borderRadius: 26, padding: 26, borderColor: "var(--line2)", boxShadow: "0 30px 80px rgba(0,0,0,.45)", fontSize: 14 }}
    >
      <div className="flex items-start gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <DialogTitle className="disp m-0" style={{ fontSize: 22, fontWeight: 500 }}>{title}</DialogTitle>
          <DialogDescription className="m-0 text-[13px]" style={{ color: "var(--muted)" }}>{description}</DialogDescription>
        </div>
        <DialogClose className="cbtn" aria-label="Close" style={{ width: 38, height: 38 }}>
          <XIcon className="i" aria-hidden="true" />
        </DialogClose>
      </div>
      {children}
    </DialogContent>
  );
}

export function Field({ id, label, children }: { id?: string; label: string; children: React.ReactNode }) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {children}
    </div>
  );
}

export function Actions({ pending, label, busy }: { pending: boolean; label: string; busy: string }) {
  return (
    <div className="flex flex-wrap justify-end gap-2 pt-1">
      <DialogClose className="pill" type="button">Cancel</DialogClose>
      <button type="submit" className="pill solid" disabled={pending}>{pending ? busy : label}</button>
    </div>
  );
}

export function CreateProductButton({ organizationId, style = "pill" }: { organizationId: string; style?: TriggerStyle }) {
  const [open, setOpen] = useState(false);
  const { pending, run } = useAction();
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger className={triggerClass(style)}><PackagePlusIcon aria-hidden="true" />New product</DialogTrigger>
      <Frame title="New product" description="Products group an organization's resources: its domains, apps, servers and repositories.">
        <form
          className="flex flex-col gap-4"
          action={(fd) => run(() => createProductAction(organizationId, String(fd.get("name")), String(fd.get("description") || "") || undefined, String(fd.get("url") || "").trim() || undefined), () => { setOpen(false); toast.success("Product created"); })}
        >
          <Field id="p-name" label="Name"><input id="p-name" name="name" className="inp" placeholder="e.g. AtlasAgents" required autoFocus /></Field>
          <Field id="p-desc" label="Description"><textarea id="p-desc" name="description" rows={2} className="inp" style={{ height: "auto", padding: "12px 14px" }} /></Field>
          <Field id="p-url" label="App address (optional)"><input id="p-url" name="url" type="url" className="inp" placeholder="https://app.example.com" maxLength={2000} /></Field>
          <Actions pending={pending} label="Create product" busy="Creating…" />
        </form>
      </Frame>
    </Dialog>
  );
}

export function AddResourceButton({ organizationId, products, style = "pill", accounts }: { organizationId: string; products: { id: string; name: string }[]; style?: TriggerStyle; accounts?: AccountChoice[] }) {
  const [open, setOpen] = useState(false);
  const [productId, setProductId] = useState<string>("none");
  const { pending, run } = useAction();
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger className={triggerClass(style)}><PlusIcon aria-hidden="true" />Add resource</DialogTrigger>
      <Frame title="Add a resource" description="Register a server, app, link or anything else by hand. Connections add resources automatically.">
        <form
          className="flex flex-col gap-4"
          action={(fd) =>
            run(
              () => createResourceAction({ organizationId, productId: productId === "none" ? null : productId, ...readResourceForm(fd) }),
              () => { setOpen(false); toast.success("Resource added"); },
            )
          }
        >
          <ResourceFields namePlaceholder="e.g. AtlasAgents Console" accounts={accounts} />
          <Field label="Product">
            <Select value={productId} onValueChange={setProductId}>
              <SelectTrigger className="w-full" aria-label="Product"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">No product</SelectItem>
                {products.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </Field>
          <Actions pending={pending} label="Add resource" busy="Adding…" />
        </form>
      </Frame>
    </Dialog>
  );
}

export type AddTarget = { id: string; name: string; personal: boolean; products: { id: string; name: string }[] };

/**
 * "Add resource" from the top bar's Edit menu: works from any page, so the
 * organization is a choice too. Starts in the organization you're in.
 */
export function AddResourceDialog({ open, onOpenChange, targets }: { open: boolean; onOpenChange: (open: boolean) => void; targets: AddTarget[] }) {
  const { orgId: scoped } = useOrgScope();
  const initial = targets.find((t) => t.id === scoped)?.id ?? targets[0]?.id ?? "";
  const [orgId, setOrgId] = useState(initial);
  const [productId, setProductId] = useState<string>("none");
  const [pending, start] = useTransition();
  const router = useRouter();
  const target = targets.find((t) => t.id === orgId);
  const change = (next: boolean) => {
    if (next) {
      setOrgId(initial);
      setProductId("none");
    }
    onOpenChange(next);
  };
  return (
    <Dialog open={open} onOpenChange={change}>
      <Frame title="Add a resource" description="Register a server, app, link or anything else by hand. Connections add resources automatically.">
        <form
          className="flex flex-col gap-4"
          action={(fd) =>
            start(async () => {
              const values = readResourceForm(fd);
              const res = await createResourceAction({ organizationId: orgId, productId: productId === "none" ? null : productId, ...values });
              if (!res.ok) return void toast.error(res.error);
              toast.success(`Added ${values.displayName}.`);
              onOpenChange(false);
              if (res.data?.id) router.push(`/r/${res.data.id}`);
              else router.refresh();
            })
          }
        >
          {targets.length > 1 && (
            <Field label="Add to">
              <Select value={orgId} onValueChange={(v) => { setOrgId(v); setProductId("none"); }}>
                <SelectTrigger className="w-full" aria-label="Organization"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {targets.map((t) => <SelectItem key={t.id} value={t.id}>{t.personal ? "Personal (only you)" : t.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </Field>
          )}
          <Field label="Product">
            <Select value={productId} onValueChange={setProductId}>
              <SelectTrigger className="w-full" aria-label="Product"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">No product</SelectItem>
                {target?.products.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </Field>
          <ResourceFields namePlaceholder="e.g. AtlasAgents Console" />
          <Actions pending={pending} label="Add resource" busy="Adding…" />
        </form>
      </Frame>
    </Dialog>
  );
}

const TEMPLATES = [
  { id: "products", title: "Product overview", description: "Health charts, then a section per product with its summary, apps and domains." },
  { id: "launcher", title: "App launcher", description: "A tile for every application and service." },
  { id: "blank", title: "Blank", description: "Start from an empty canvas." },
] as const;

export function CreateDashboardButton({
  organizationId,
  organizationName,
  style = "pill",
  label = "New dashboard",
  defaultTitle = "Overview",
}: {
  organizationId: string;
  organizationName?: string;
  style?: TriggerStyle;
  label?: string;
  defaultTitle?: string;
}) {
  const [open, setOpen] = useState(false);
  const [template, setTemplate] = useState<(typeof TEMPLATES)[number]["id"]>("products");
  const { pending, run } = useAction();
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger className={triggerClass(style)}><LayoutDashboardIcon aria-hidden="true" />{label}</DialogTrigger>
      <Frame
        title={organizationName ? `New dashboard for ${organizationName}` : "New dashboard"}
        description="Start from a template built from this organization's catalog, then arrange it however you like."
      >
        <form className="flex flex-col gap-4" action={(fd) => run(() => createDashboardAction(organizationId, String(fd.get("title")), template))}>
          <Field id="d-title" label="Title"><input id="d-title" name="title" className="inp" defaultValue={defaultTitle} required /></Field>
          <div className="flex flex-col gap-2" role="radiogroup" aria-label="Template">
            <span className="lbl">Template</span>
            {TEMPLATES.map((t) => (
              <button
                type="button"
                role="radio"
                aria-checked={template === t.id}
                key={t.id}
                onClick={() => setTemplate(t.id)}
                className="flex flex-col gap-0.5 text-left"
                style={{
                  padding: "14px 16px",
                  borderRadius: 16,
                  border: `1px solid ${template === t.id ? "var(--orange-line)" : "var(--line2)"}`,
                  background: template === t.id ? "var(--orange-soft)" : "transparent",
                  color: "var(--text)",
                }}
              >
                <span style={{ fontWeight: 500 }}>{t.title}</span>
                <span className="text-[12.5px]" style={{ color: "var(--muted)" }}>{t.description}</span>
              </button>
            ))}
          </div>
          <Actions pending={pending} label="Create dashboard" busy="Creating…" />
        </form>
      </Frame>
    </Dialog>
  );
}
