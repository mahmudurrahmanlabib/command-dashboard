"use client";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { CopyIcon, LayoutDashboardIcon, PackagePlusIcon, PlusIcon, UserPlusIcon } from "lucide-react";
import { toast } from "sonner";
import { createDashboardAction, createProductAction, createResourceAction, inviteMemberAction } from "@/app/actions";
import { TYPE_LABEL } from "@/components/resource-bits";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";

function useAction() {
  const [pending, start] = useTransition();
  const router = useRouter();
  return { pending, run: (fn: () => Promise<{ ok: boolean; error?: string } | undefined>, onOk?: () => void) =>
    start(async () => {
      const res = await fn();
      if (res && !res.ok) return void toast.error(res.error);
      onOk?.();
      router.refresh();
    }) };
}

export function CreateProductButton({ organizationId }: { organizationId: string }) {
  const [open, setOpen] = useState(false);
  const { pending, run } = useAction();
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><Button variant="outline" size="sm"><PackagePlusIcon /> New product</Button></DialogTrigger>
      <DialogContent>
        <form
          className="grid gap-4"
          action={(fd) => run(() => createProductAction(organizationId, String(fd.get("name")), String(fd.get("description") || "") || undefined), () => { setOpen(false); toast.success("Product created"); })}
        >
          <DialogHeader>
            <DialogTitle>New product</DialogTitle>
            <DialogDescription>Products group an organization's resources: its domains, apps, servers and repositories.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-2"><Label htmlFor="p-name">Name</Label><Input id="p-name" name="name" placeholder="e.g. AtlasAgents" required autoFocus /></div>
          <div className="grid gap-2"><Label htmlFor="p-desc">Description</Label><Textarea id="p-desc" name="description" rows={2} /></div>
          <DialogFooter><Button type="submit" disabled={pending}>{pending ? "Creating…" : "Create product"}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function AddResourceButton({ organizationId, products }: { organizationId: string; products: { id: string; name: string }[] }) {
  const [open, setOpen] = useState(false);
  const [type, setType] = useState("application");
  const [productId, setProductId] = useState<string>("none");
  const { pending, run } = useAction();
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><Button size="sm"><PlusIcon /> Add resource</Button></DialogTrigger>
      <DialogContent>
        <form
          className="grid gap-4"
          action={(fd) =>
            run(
              () =>
                createResourceAction({
                  organizationId,
                  productId: productId === "none" ? null : productId,
                  type,
                  displayName: String(fd.get("displayName")),
                  url: String(fd.get("url") || ""),
                  description: String(fd.get("description") || "") || undefined,
                }),
              () => { setOpen(false); toast.success("Resource added"); },
            )
          }
        >
          <DialogHeader>
            <DialogTitle>Add a resource</DialogTitle>
            <DialogDescription>Register an app, link or anything else by hand. Connectors add resources automatically.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-2"><Label htmlFor="r-name">Name</Label><Input id="r-name" name="displayName" placeholder="e.g. AtlasAgents Console" required autoFocus /></div>
          <div className="grid gap-2"><Label htmlFor="r-url">URL</Label><Input id="r-url" name="url" type="url" placeholder="https://" /></div>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-2">
              <Label>Type</Label>
              <Select value={type} onValueChange={setType}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>{Object.entries(TYPE_LABEL).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label>Product</Label>
              <Select value={productId} onValueChange={setProductId}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">No product</SelectItem>
                  {products.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="grid gap-2"><Label htmlFor="r-desc">Description</Label><Textarea id="r-desc" name="description" rows={2} /></div>
          <DialogFooter><Button type="submit" disabled={pending}>{pending ? "Adding…" : "Add resource"}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const TEMPLATES = [
  { id: "products", title: "Product overview", description: "A section per product with its summary, apps and domains." },
  { id: "launcher", title: "App launcher", description: "A tile for every application and service." },
  { id: "blank", title: "Blank", description: "Start from an empty canvas." },
] as const;

export function CreateDashboardButton({ organizationId }: { organizationId: string }) {
  const [open, setOpen] = useState(false);
  const [template, setTemplate] = useState<(typeof TEMPLATES)[number]["id"]>("products");
  const { pending, run } = useAction();
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><Button variant="outline" size="sm"><LayoutDashboardIcon /> New dashboard</Button></DialogTrigger>
      <DialogContent>
        <form className="grid gap-4" action={(fd) => run(() => createDashboardAction(organizationId, String(fd.get("title")), template))}>
          <DialogHeader>
            <DialogTitle>New dashboard</DialogTitle>
            <DialogDescription>Start from a template built from this organization's catalog, then arrange it however you like.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-2"><Label htmlFor="d-title">Title</Label><Input id="d-title" name="title" defaultValue="Overview" required /></div>
          <div className="grid gap-2" role="radiogroup" aria-label="Template">
            {TEMPLATES.map((t) => (
              <button
                type="button"
                role="radio"
                aria-checked={template === t.id}
                key={t.id}
                onClick={() => setTemplate(t.id)}
                className="rounded-lg border p-3 text-left text-sm aria-checked:border-brand aria-checked:bg-brand-soft/50"
              >
                <div className="font-medium">{t.title}</div>
                <div className="text-xs text-muted-foreground">{t.description}</div>
              </button>
            ))}
          </div>
          <DialogFooter><Button type="submit" disabled={pending}>{pending ? "Creating…" : "Create dashboard"}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function InviteMemberButton({ organizationId, publicUrl }: { organizationId: string; publicUrl: string }) {
  const [open, setOpen] = useState(false);
  const [role, setRole] = useState<"admin" | "editor" | "member" | "viewer">("member");
  const [link, setLink] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (!o) setLink(null); }}>
      <DialogTrigger asChild><Button size="sm" variant="outline"><UserPlusIcon /> Invite</Button></DialogTrigger>
      <DialogContent>
        {link ? (
          <div className="grid gap-4">
            <DialogHeader>
              <DialogTitle>Invitation created</DialogTitle>
              <DialogDescription>Email delivery isn't configured on this instance yet, so send this link yourself. It expires in 7 days.</DialogDescription>
            </DialogHeader>
            <div className="flex gap-2">
              <Input readOnly value={link} onFocus={(e) => e.currentTarget.select()} />
              <Button type="button" variant="outline" onClick={() => { navigator.clipboard.writeText(link); toast.success("Copied"); }}><CopyIcon /></Button>
            </div>
          </div>
        ) : (
          <form
            className="grid gap-4"
            action={(fd) =>
              start(async () => {
                const res = await inviteMemberAction(organizationId, String(fd.get("email")), role);
                if (!res.ok) return void toast.error(res.error);
                setLink(`${publicUrl}/invite/${res.data!.id}`);
                router.refresh();
              })
            }
          >
            <DialogHeader>
              <DialogTitle>Invite a teammate</DialogTitle>
              <DialogDescription>They'll only see this organization's resources and dashboards.</DialogDescription>
            </DialogHeader>
            <div className="grid gap-2"><Label htmlFor="i-email">Email</Label><Input id="i-email" name="email" type="email" required autoFocus /></div>
            <div className="grid gap-2">
              <Label>Role</Label>
              <Select value={role} onValueChange={(v) => setRole(v as typeof role)}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="admin">Admin: manages members and settings</SelectItem>
                  <SelectItem value="editor">Editor: edits dashboards and organizes resources</SelectItem>
                  <SelectItem value="member">Member: uses dashboards and apps</SelectItem>
                  <SelectItem value="viewer">Viewer: read-only</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <DialogFooter><Button type="submit" disabled={pending}>{pending ? "Inviting…" : "Create invitation"}</Button></DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
