"use client";
/**
 * The fields for adding or editing a resource by hand, and the Edit and
 * Remove buttons on a resource's page. A server gets fields for how to reach
 * it and the cloud account it's billed to; a domain gets its registrar and DNS
 * accounts, name servers and auto-renew; a cloud account gets its sign-in name
 * and plan; everything gets hosting, cost, tags and notes. Core validates and
 * decides who may; this only collects the values.
 */
import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import { PencilIcon, Trash2Icon } from "lucide-react";
import { toast } from "sonner";
import type { ResourceDetails, UpdateResourceInput } from "@command/core";
import { deleteResourceAction, updateResourceAction } from "@/app/actions";
import { TYPE_LABEL } from "@/components/resource-bits";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";

/** A cloud account to pick for a domain's registrar or DNS, or a server's hosting. */
export type AccountChoice = { id: string; displayName: string; hostingProvider: string | null };

export type ResourceFormValues = {
  displayName: string;
  type: string;
  url: string;
  description: string;
  hostingProvider: string;
  hostingRegion: string;
  /** YYYY-MM-DD, or empty. */
  expiresAt: string;
  details: ResourceDetails;
};

const text = (fd: FormData, key: string) => String(fd.get(key) ?? "").trim();

/** Read the fields below back out of a submitted form. Empty inputs become absent values. */
export function readResourceForm(fd: FormData): ResourceFormValues {
  const details: ResourceDetails = {};
  const put = (key: "address" | "sshUser" | "sshKeyName" | "os" | "currency" | "notes" | "login" | "plan" | "registrarAccountId" | "dnsAccountId" | "hostingAccountId") => {
    const v = text(fd, key);
    if (v) details[key] = v;
  };
  (["address", "sshUser", "sshKeyName", "os", "notes", "login", "plan", "registrarAccountId", "dnsAccountId", "hostingAccountId"] as const).forEach(put);
  const nameservers = text(fd, "nameservers")
    .split(/[\s,]+/)
    .map((n) => n.trim().toLowerCase().replace(/\.$/, ""))
    .filter(Boolean);
  if (nameservers.length) details.nameservers = nameservers;
  const renew = text(fd, "autoRenew");
  if (renew === "on") details.autoRenew = true;
  else if (renew === "off") details.autoRenew = false;
  const port = Number(text(fd, "sshPort"));
  if (text(fd, "sshPort") && Number.isFinite(port)) details.sshPort = port;
  const cost = Number(text(fd, "cost"));
  if (text(fd, "cost") && Number.isFinite(cost)) {
    details.cost = cost;
    details.billingPeriod = text(fd, "billingPeriod") === "yearly" ? "yearly" : "monthly";
    put("currency");
  }
  const tags = text(fd, "tags")
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);
  if (tags.length) details.tags = tags;
  return {
    displayName: text(fd, "displayName"),
    type: text(fd, "type") || "application",
    url: text(fd, "url"),
    description: text(fd, "description"),
    hostingProvider: text(fd, "hostingProvider"),
    hostingRegion: text(fd, "hostingRegion"),
    expiresAt: text(fd, "expiresAt"),
    details,
  };
}

const optional = <span style={{ color: "var(--faint)", fontWeight: 400 }}>(optional)</span>;
const group: React.CSSProperties = { margin: "6px 0 0", fontSize: 12, fontWeight: 500, color: "var(--faint)", textTransform: "uppercase", letterSpacing: ".06em" };

function AccountSelect({ id, name, label, value, accounts, exclude }: { id: string; name: string; label: string; value?: string; accounts: AccountChoice[]; exclude?: string }) {
  const list = accounts.filter((a) => a.id !== exclude);
  return (
    <div className="field">
      <label htmlFor={id}>
        {label} {optional}
      </label>
      <select id={id} name={name} className="inp" defaultValue={value ?? ""}>
        <option value="">None</option>
        {list.map((a) => (
          <option key={a.id} value={a.id}>
            {a.displayName}
            {a.hostingProvider && !a.displayName.toLowerCase().includes(a.hostingProvider.toLowerCase()) ? ` (${a.hostingProvider})` : ""}
          </option>
        ))}
      </select>
      {!list.length && <span style={{ fontSize: 12, color: "var(--faint)" }}>Add a resource of type Cloud account first, then pick it here.</span>}
    </div>
  );
}

export function ResourceFields({
  defaults,
  synced = false,
  namePlaceholder = "e.g. Support server",
  accounts = [],
  selfId,
}: {
  defaults?: Partial<ResourceFormValues>;
  /** A synced resource: the provider owns its name, link, type, hosting and renewal. */
  synced?: boolean;
  namePlaceholder?: string;
  /** Cloud accounts the person can see, for the registrar, DNS and hosting pickers. */
  accounts?: AccountChoice[];
  /** The resource being edited, so it isn't offered as its own account. */
  selfId?: string;
}) {
  const id = useId();
  const d = defaults?.details ?? {};
  const [type, setType] = useState(defaults?.type ?? "application");
  const isServer = type === "server";
  const isDomain = type === "domain";
  const isAccount = type === "account";
  return (
    <>
      {synced && (
        <p className="m-0" style={{ fontSize: 13, color: "var(--muted)" }}>
          Its connection keeps the name, link, type, hosting and renewal date up to date. You can add your own details below.
        </p>
      )}
      <div className="field">
        <label htmlFor={`${id}-name`}>Name</label>
        <input id={`${id}-name`} name="displayName" className="inp" required maxLength={120} defaultValue={defaults?.displayName} placeholder={namePlaceholder} autoFocus={!synced} autoComplete="off" disabled={synced} />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="field">
          <label htmlFor={`${id}-type`}>Type</label>
          <select id={`${id}-type`} name="type" className="inp" value={type} onChange={(e) => setType(e.target.value)} disabled={synced}>
            {Object.entries(TYPE_LABEL).filter(([k]) => k !== "agent" || type === "agent").map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor={`${id}-url`}>Link {optional}</label>
          <input id={`${id}-url`} name="url" type="url" className="inp" placeholder="https://" defaultValue={defaults?.url} autoComplete="off" disabled={synced} />
        </div>
      </div>

      {isServer && (
        <>
          <p style={group}>How to reach it</p>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="field">
              <label htmlFor={`${id}-addr`}>IP address or host name {optional}</label>
              <input id={`${id}-addr`} name="address" className="inp mono" maxLength={253} defaultValue={d.address} placeholder="203.0.113.10" autoComplete="off" autoCapitalize="none" spellCheck={false} />
            </div>
            <div className="field">
              <label htmlFor={`${id}-os`}>Operating system {optional}</label>
              <input id={`${id}-os`} name="os" className="inp" maxLength={40} defaultValue={d.os} placeholder="Ubuntu" autoComplete="off" list={`${id}-oses`} />
              <datalist id={`${id}-oses`}>
                {["Ubuntu", "Debian", "Kali Linux", "Rocky Linux", "AlmaLinux", "CentOS", "Fedora", "Alpine", "Arch Linux", "Windows", "macOS", "FreeBSD"].map((o) => (
                  <option key={o} value={o} />
                ))}
              </datalist>
            </div>
            <div className="field">
              <label htmlFor={`${id}-user`}>SSH user {optional}</label>
              <input id={`${id}-user`} name="sshUser" className="inp mono" maxLength={64} defaultValue={d.sshUser} placeholder="ubuntu" autoComplete="off" autoCapitalize="none" spellCheck={false} />
            </div>
            <div className="field">
              <label htmlFor={`${id}-port`}>SSH port {optional}</label>
              <input id={`${id}-port`} name="sshPort" className="inp mono" type="number" min={1} max={65535} defaultValue={d.sshPort} placeholder="22" />
            </div>
          </div>
          <div className="field">
            <label htmlFor={`${id}-key`}>SSH key name {optional}</label>
            <input id={`${id}-key`} name="sshKeyName" className="inp" maxLength={80} defaultValue={d.sshKeyName} placeholder="e.g. laptop-2026" autoComplete="off" />
            <span style={{ fontSize: 12, color: "var(--faint)" }}>Only the key’s name. Command never stores keys.</span>
          </div>
          <AccountSelect id={`${id}-hacct`} name="hostingAccountId" label="Cloud account" value={d.hostingAccountId} accounts={accounts} exclude={selfId} />
        </>
      )}

      {isDomain && (
        <>
          <p style={group}>Registration and DNS</p>
          <div className="grid gap-4 sm:grid-cols-2">
            <AccountSelect id={`${id}-racct`} name="registrarAccountId" label="Registered at" value={d.registrarAccountId} accounts={accounts} exclude={selfId} />
            <AccountSelect id={`${id}-dacct`} name="dnsAccountId" label="DNS hosted at" value={d.dnsAccountId} accounts={accounts} exclude={selfId} />
            <div className="field sm:col-span-2">
              <label htmlFor={`${id}-ns`}>Name servers {optional}</label>
              <textarea id={`${id}-ns`} name="nameservers" rows={2} className="inp mono" defaultValue={d.nameservers?.join("\n")} placeholder={"ns1.example.com\nns2.example.com"} style={{ height: "auto", padding: "12px 14px" }} autoCapitalize="none" spellCheck={false} />
              <span style={{ fontSize: 12, color: "var(--faint)" }}>One per line, or separated by commas.</span>
            </div>
            <div className="field">
              <label htmlFor={`${id}-auto`}>Auto-renew {optional}</label>
              <select id={`${id}-auto`} name="autoRenew" className="inp" defaultValue={d.autoRenew === true ? "on" : d.autoRenew === false ? "off" : ""}>
                <option value="">Not recorded</option>
                <option value="on">On</option>
                <option value="off">Off</option>
              </select>
            </div>
          </div>
        </>
      )}

      {isAccount && (
        <>
          <p style={group}>Sign-in</p>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="field">
              <label htmlFor={`${id}-login`}>Email or username {optional}</label>
              <input id={`${id}-login`} name="login" className="inp mono" maxLength={120} defaultValue={d.login} placeholder="you@example.com" autoComplete="off" autoCapitalize="none" spellCheck={false} />
              <span style={{ fontSize: 12, color: "var(--faint)" }}>Never a password. Not shared with AI assistants.</span>
            </div>
            <div className="field">
              <label htmlFor={`${id}-plan`}>Plan {optional}</label>
              <input id={`${id}-plan`} name="plan" className="inp" maxLength={40} defaultValue={d.plan} placeholder="Free" autoComplete="off" />
            </div>
          </div>
        </>
      )}

      <p style={group}>Hosting and cost</p>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="field">
          <label htmlFor={`${id}-prov`}>{isDomain ? "Registrar" : "Provider"} {optional}</label>
          <input id={`${id}-prov`} name="hostingProvider" className="inp" maxLength={80} defaultValue={defaults?.hostingProvider} placeholder={isDomain ? "Cloudflare Registrar" : isAccount ? "Cloudflare" : "Azure"} autoComplete="off" disabled={synced} />
        </div>
        <div className="field">
          <label htmlFor={`${id}-region`}>Region {optional}</label>
          <input id={`${id}-region`} name="hostingRegion" className="inp" maxLength={80} defaultValue={defaults?.hostingRegion} placeholder="israelcentral" autoComplete="off" disabled={synced} />
        </div>
        <div className="field sm:col-span-2">
          <label htmlFor={`${id}-cost`}>Cost {optional}</label>
          <div className="flex gap-2">
            <input id={`${id}-cost`} name="cost" className="inp" type="number" min={0} step="0.01" defaultValue={d.cost} placeholder="0.00" style={{ flex: "1 1 0", minWidth: 0 }} />
            <input name="currency" className="inp mono" maxLength={3} defaultValue={d.currency ?? "USD"} aria-label="Currency" style={{ width: 84, textTransform: "uppercase" }} autoComplete="off" />
            <select name="billingPeriod" className="inp" defaultValue={d.billingPeriod ?? "monthly"} aria-label="Billing period" style={{ width: 130 }}>
              <option value="monthly">Monthly</option>
              <option value="yearly">Yearly</option>
            </select>
          </div>
        </div>
        <div className="field">
          <label htmlFor={`${id}-renew`}>{isDomain ? "Expires on" : "Renews on"} {optional}</label>
          <input id={`${id}-renew`} name="expiresAt" className="inp" type="date" defaultValue={defaults?.expiresAt} disabled={synced} />
        </div>
      </div>
      <div className="field">
        <label htmlFor={`${id}-tags`}>Tags {optional}</label>
        <input id={`${id}-tags`} name="tags" className="inp" defaultValue={d.tags?.join(", ")} placeholder="production, chatwoot" autoComplete="off" />
        <span style={{ fontSize: 12, color: "var(--faint)" }}>Separate tags with commas.</span>
      </div>
      <div className="field">
        <label htmlFor={`${id}-desc`}>Description {optional}</label>
        <input id={`${id}-desc`} name="description" className="inp" maxLength={500} defaultValue={defaults?.description} autoComplete="off" disabled={synced} />
      </div>
      <div className="field">
        <label htmlFor={`${id}-notes`}>Notes {optional}</label>
        <textarea id={`${id}-notes`} name="notes" rows={2} className="inp" maxLength={1000} defaultValue={d.notes} style={{ height: "auto", padding: "12px 14px" }} />
      </div>
    </>
  );
}

const DIALOG_STYLE: React.CSSProperties = { background: "var(--card)", borderRadius: 22, border: "1px solid var(--line2)", color: "var(--text)" };

function Head({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1 pr-8">
      <DialogTitle className="disp" style={{ fontSize: 21, fontWeight: 500 }}>
        {title}
      </DialogTitle>
      <DialogDescription style={{ color: "var(--muted)", fontSize: 13 }}>{children}</DialogDescription>
    </div>
  );
}

/** "Edit details" on a resource's page. */
export function EditResourceButton({ id, name, synced, defaults, accounts }: { id: string; name: string; synced: boolean; defaults: ResourceFormValues; accounts?: AccountChoice[] }) {
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const router = useRouter();
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <button type="button" className="pill">
          <PencilIcon aria-hidden="true" />
          Edit details
        </button>
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] gap-5 overflow-y-auto p-5 sm:max-w-xl" style={DIALOG_STYLE}>
        <Head title={`Edit ${name}`}>What you write here is yours: a sync never overwrites it, and addresses, sign-in details and costs are not shared with AI assistants.</Head>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            const values = readResourceForm(new FormData(e.currentTarget));
            start(async () => {
              // Disabled inputs are not submitted, so a synced resource keeps what the provider says.
              const res = await updateResourceAction(id, (synced ? { ...defaults, details: values.details } : values) as UpdateResourceInput);
              if (!res.ok) return void toast.error(res.error);
              toast.success("Saved.");
              setOpen(false);
              router.refresh();
            });
          }}
        >
          <ResourceFields defaults={defaults} synced={synced} accounts={accounts} selfId={id} />
          <div className="flex flex-wrap justify-end gap-2 pt-1">
            <button type="button" className="pill" onClick={() => setOpen(false)}>
              Cancel
            </button>
            <button type="submit" className="pill solid" disabled={pending}>
              {pending ? "Saving…" : "Save"}
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** "Remove" on a resource's page: asks first, then removes it for good and goes back. */
export function RemoveResourceButton({ id, name, synced, dashboards, backHref }: { id: string; name: string; synced: boolean; dashboards: number; backHref: string }) {
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const router = useRouter();
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <button type="button" className="pill bad">
          <Trash2Icon aria-hidden="true" />
          Remove
        </button>
      </DialogTrigger>
      <DialogContent className="gap-5 p-5 sm:max-w-md" style={DIALOG_STYLE}>
        <Head title={`Remove ${name}?`}>
          This removes it from Command for good, with its details, icon, uptime checks and issues.
          {dashboards > 0 && " It also comes off the dashboards that show it."}
          {synced ? " If its connection still reports it, the next sync brings it back as new, in Unassigned." : " This can’t be undone."}
        </Head>
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className="pill" onClick={() => setOpen(false)}>
            Keep it
          </button>
          <button
            type="button"
            className="pill bad"
            disabled={pending}
            onClick={() =>
              start(async () => {
                const res = await deleteResourceAction(id);
                if (!res.ok) return void toast.error(res.error);
                toast.success(`Removed ${name}.`);
                setOpen(false);
                router.push(backHref);
                router.refresh();
              })
            }
          >
            {pending ? "Removing…" : "Remove for good"}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
