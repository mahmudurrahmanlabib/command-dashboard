"use client";
/**
 * Adding and running integrations. The forms are built from each connector's
 * own field list (connector-registry.ts), so a new integration needs no new
 * screen. Accounts that sign in at the provider (Google, Microsoft) use
 * "Connect", which sends the browser to the provider and back. Every action
 * calls a server action; core decides who may.
 */
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { ArrowLeftIcon, ExternalLinkIcon, FlaskConicalIcon, KeyRoundIcon, LogInIcon, MoreHorizontalIcon, PencilIcon, PlusIcon, PowerIcon, RefreshCwIcon, SearchIcon, ShieldCheckIcon, Trash2Icon } from "lucide-react";
import { toast } from "sonner";
import type { ConnectorField, ConnectorInfo } from "@command/core";
import { createConnectionAction, deleteConnectionAction, setConnectionEnabledAction, updateConnectionAction } from "@/app/admin-actions";
import { startOAuthAction, syncNowAction, testConnectionAction } from "@/app/integration-actions";
import { Chip } from "@/components/cmd/primitives";
import { ProviderLogo } from "@/components/cmd/provider-logo";
import { Actions, Field, Frame } from "@/components/forms/org-forms";
import { Dialog, DialogClose } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

export type ConnectionOwner = { id: string | null; name: string };
export type OwnerProduct = { id: string; name: string; organizationId: string };
export type ConnectionEdit = {
  id: string;
  provider: string;
  name: string;
  organizationId: string | null;
  productId: string | null;
  config: Record<string, string | boolean>;
  hostingProvider: string;
  hostingRegion: string;
  credentialFields: string[];
  enabled: boolean;
  fromConfig: boolean;
  oauth: boolean;
};

const CAPABILITY_LABEL: Record<string, string> = {
  resources: "Resources",
  health: "Health",
  metrics: "Metrics",
  activity: "Activity",
  calendar: "Calendar",
  calendar_write: "Edit events",
  ai: "AI",
};

type Result = { ok: true; data?: unknown } | { ok: false; error: string };

function useRun() {
  const [pending, start] = useTransition();
  const router = useRouter();
  return {
    pending,
    run: (fn: () => Promise<Result>, done?: (data: unknown) => void) =>
      start(async () => {
        const res = await fn();
        if (!res.ok) return void toast.error(res.error);
        done?.(res.data);
        router.refresh();
      }),
  };
}

/* Fields ------------------------------------------------------------------------------- */

function FieldInput({ field, value, isSet, prefix }: { field: ConnectorField; value?: string | boolean; isSet?: boolean; prefix: string }) {
  const id = `${prefix}-${field.key}`;
  const name = field.kind === "secret" || field.kind === "secret-multiline" ? `cred-${field.key}` : `cfg-${field.key}`;
  const placeholder = isSet ? "Saved. Leave empty to keep it" : field.placeholder;
  let input: React.ReactNode;
  switch (field.kind) {
    case "boolean":
      return (
        <label className="flex cursor-pointer items-start gap-3 rounded-[14px] p-3" style={{ background: "var(--card2)" }}>
          <input type="checkbox" name={name} defaultChecked={value === true} className="mt-1 size-4 accent-[var(--orange)]" />
          <span className="flex flex-col">
            <span className="font-medium">{field.label}</span>
            {field.help && <span style={{ color: "var(--faint)", fontSize: 12.5 }}>{field.help}</span>}
          </span>
        </label>
      );
    case "secret-multiline":
      input = <textarea id={id} name={name} rows={3} className="inp mono" style={{ height: "auto", padding: "10px 14px", fontSize: 12 }} placeholder={placeholder || "-----BEGIN …"} autoComplete="off" spellCheck={false} />;
      break;
    case "secret":
      input = <input id={id} name={name} type="password" className="inp mono" placeholder={placeholder} autoComplete="off" required={field.required && !isSet} />;
      break;
    case "textarea":
      input = <textarea id={id} name={name} rows={4} className="inp mono" style={{ height: "auto", padding: "10px 14px", fontSize: 12 }} defaultValue={typeof value === "string" ? value : ""} placeholder={placeholder} spellCheck={false} />;
      break;
    case "select":
      input = (
        <select id={id} name={name} className="inp" defaultValue={typeof value === "string" ? value : ""}>
          {(field.options ?? []).map((o) => (
            <option key={o.value} value={o.value}>{o.label}</option>
          ))}
        </select>
      );
      break;
    default:
      input = <input id={id} name={name} type={field.kind === "number" ? "number" : field.kind === "url" ? "url" : "text"} className={cn("inp", field.kind !== "text" && "mono")} defaultValue={typeof value === "string" ? value : ""} placeholder={placeholder} required={field.required} />;
  }
  return (
    <Field id={id} label={field.label}>
      {input}
      {field.help && <span style={{ color: "var(--faint)", fontSize: 12.5 }}>{field.help}</span>}
    </Field>
  );
}

function readForm(fd: FormData, info: ConnectorInfo) {
  const config: Record<string, unknown> = {};
  for (const f of info.configFields) config[f.key] = f.kind === "boolean" ? fd.get(`cfg-${f.key}`) === "on" : String(fd.get(`cfg-${f.key}`) ?? "").trim();
  const credentials: Record<string, string> = {};
  for (const f of info.credentialFields) credentials[f.key] = String(fd.get(`cred-${f.key}`) ?? "");
  return { config, credentials };
}

function OwnerAndProduct({ owners, products, owner, setOwner, productId }: { owners: ConnectionOwner[]; products: OwnerProduct[]; owner: string; setOwner: (v: string) => void; productId?: string | null }) {
  const choices = products.filter((p) => p.organizationId === owner);
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field id="in-owner" label="Belongs to">
        <select id="in-owner" name="owner" className="inp" value={owner} onChange={(e) => setOwner(e.target.value)}>
          {owners.map((o) => (
            <option key={o.id ?? "shared"} value={o.id ?? ""}>{o.name}</option>
          ))}
        </select>
      </Field>
      <Field id="in-product" label="Product (optional)">
        <select id="in-product" name="product" className="inp" defaultValue={productId ?? ""} disabled={!owner || !choices.length}>
          <option value="">The whole organization</option>
          {choices.map((p) => (
            <option key={p.id} value={p.id}>{p.name}</option>
          ))}
        </select>
      </Field>
    </div>
  );
}

function ProviderIntro({ info }: { info: ConnectorInfo }) {
  return (
    <div className="flex flex-col gap-2.5 rounded-[16px] p-3.5" style={{ background: "var(--card2)" }}>
      <div className="flex flex-wrap gap-1.5">
        {info.capabilities.map((c) => (
          <Chip key={c} size="xs">{CAPABILITY_LABEL[c] ?? c}</Chip>
        ))}
        {info.privateNetwork && <Chip size="xs" tone="conn">Works on your network</Chip>}
      </div>
      {info.requiredPermissions.length > 0 && (
        <p className="m-0 flex gap-2" style={{ fontSize: 12.5, color: "var(--muted)" }}>
          <ShieldCheckIcon className="i mt-px flex-none" style={{ width: 15, height: 15 }} aria-hidden="true" />
          <span>Grant only: {info.requiredPermissions.join(", ")}.</span>
        </p>
      )}
      {info.docsUrl && (
        <a className="lnk inline-flex items-center gap-1 self-start" href={info.docsUrl} target="_blank" rel="noreferrer noopener" style={{ fontSize: 12.5 }}>
          How to get these details <ExternalLinkIcon style={{ width: 13, height: 13 }} aria-hidden="true" />
        </a>
      )}
    </div>
  );
}

/* Forms ------------------------------------------------------------------------------- */

function ConnectionForm({ info, owners, products, initial, onDone, redirectUri }: { info: ConnectorInfo; owners: ConnectionOwner[]; products: OwnerProduct[]; initial?: ConnectionEdit; onDone: () => void; redirectUri: string }) {
  const { pending, run } = useRun();
  const [owner, setOwner] = useState<string>(initial ? (initial.organizationId ?? "") : (owners[0]?.id ?? ""));
  const infra = info.category === "infrastructure";

  if (info.auth === "oauth2" && !initial) {
    const oauth = info.oauth!;
    return (
      <form
        className="flex flex-col gap-4"
        action={(fd) =>
          run(
            () => startOAuthAction({ provider: info.provider, organizationId: owner || null, productId: String(fd.get("product") ?? "") || null, name: String(fd.get("name") ?? "").trim() || undefined }),
            (data) => {
              const url = (data as { url?: string } | undefined)?.url;
              if (url) window.location.assign(url);
            },
          )
        }
      >
        <ProviderIntro info={info} />
        <OwnerAndProduct owners={owners} products={products} owner={owner} setOwner={setOwner} />
        <Field id="in-name" label="Name (optional)"><input id="in-name" name="name" className="inp" maxLength={120} placeholder={`${info.displayName} · you@example.com`} /></Field>
        {!oauth.configured ? (
          <div className="flex flex-col gap-2 rounded-[14px] p-3.5" style={{ background: "var(--amber-soft)", color: "var(--amber-tx)", fontSize: 13 }}>
            <b>{oauth.label} sign-in isn’t set up on this instance yet.</b>
            <span>
              Create an OAuth client in the{" "}
              <a className="underline" href={oauth.consoleUrl} target="_blank" rel="noreferrer noopener">{oauth.label} console</a>, add this redirect URI, then set <span className="mono">{oauth.env.join(", ")}</span> in <span className="mono">.env</span> and restart Command.
            </span>
            <span className="mono break-all" style={{ color: "var(--text)" }}>{redirectUri}</span>
          </div>
        ) : (
          <p className="m-0" style={{ color: "var(--faint)", fontSize: 12.5 }}>You’ll sign in at {oauth.label} and choose what to allow. Command stores the sign-in encrypted and never shows it again.</p>
        )}
        <div className="flex flex-wrap justify-end gap-2 pt-1">
          <DialogClose className="pill" type="button">Cancel</DialogClose>
          <button type="submit" className="pill solid" disabled={pending || !oauth.configured}><LogInIcon aria-hidden="true" />{pending ? "Opening…" : `Connect with ${oauth.label}`}</button>
        </div>
      </form>
    );
  }

  return (
    <form
      className="flex flex-col gap-4"
      action={(fd) => {
        const { config, credentials } = readForm(fd, info);
        const input = {
          provider: info.provider,
          name: String(fd.get("name") ?? "").trim(),
          organizationId: owner || null,
          productId: String(fd.get("product") ?? "") || null,
          config,
          hostingProvider: String(fd.get("hostingProvider") ?? ""),
          hostingRegion: String(fd.get("hostingRegion") ?? ""),
          credentials,
        };
        run(() => (initial ? updateConnectionAction(initial.id, input) : createConnectionAction(input)), () => {
          onDone();
          toast.success(initial ? "Saved" : `${info.displayName} added. It syncs within a minute, or press Sync now`);
        });
      }}
    >
      {!initial && <ProviderIntro info={info} />}
      <OwnerAndProduct owners={owners} products={products} owner={owner} setOwner={setOwner} productId={initial?.productId} />
      <Field id="in-name" label="Name"><input id="in-name" name="name" className="inp" required maxLength={120} defaultValue={initial?.name} placeholder={info.displayName} autoFocus={!initial} /></Field>
      {info.configFields.map((f) => (
        <FieldInput key={f.key} field={f} value={initial?.config[f.key]} prefix="cfg" />
      ))}
      {infra && (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="in-hp" label="Hosted at (optional)"><input id="in-hp" name="hostingProvider" className="inp" defaultValue={initial?.hostingProvider} placeholder="Hetzner" /></Field>
          <Field id="in-hr" label="Region (optional)"><input id="in-hr" name="hostingRegion" className="inp" defaultValue={initial?.hostingRegion} placeholder="fsn1" /></Field>
        </div>
      )}
      {info.credentialFields.length > 0 && !info.oauth && (
        <>
          <p className="disp m-0 mt-1 text-[11px] tracking-[0.12em] uppercase" style={{ color: "var(--faint)" }}>Credentials</p>
          {info.credentialFields.map((f) => (
            <FieldInput key={f.key} field={f} isSet={initial?.credentialFields.includes(f.key)} prefix="cred" />
          ))}
          <p className="m-0 flex gap-2" style={{ color: "var(--faint)", fontSize: 12.5 }}>
            <KeyRoundIcon className="i flex-none" style={{ width: 14, height: 14 }} aria-hidden="true" /> Encrypted at rest and never shown again, here or to your AI.
          </p>
        </>
      )}
      <Actions pending={pending} label={initial ? "Save" : "Add integration"} busy={initial ? "Saving…" : "Adding…"} />
    </form>
  );
}

/* Catalog ------------------------------------------------------------------------------- */

export function AddIntegrationButton({ catalog, owners, products, redirectUri, initialProvider, label = "Add integration", solid }: { catalog: ConnectorInfo[]; owners: ConnectionOwner[]; products: OwnerProduct[]; redirectUri: string; initialProvider?: string; label?: string; solid?: boolean }) {
  const [open, setOpen] = useState(!!initialProvider);
  const [chosen, setChosen] = useState<string | null>(initialProvider ?? null);
  const [category, setCategory] = useState<string>("all");
  const [query, setQuery] = useState("");
  const info = catalog.find((c) => c.provider === chosen) ?? null;
  const categories = useMemo(() => [...new Map(catalog.map((c) => [c.category, c.categoryLabel])).entries()], [catalog]);
  const shown = catalog.filter((c) => (category === "all" || c.category === category) && (!query || `${c.displayName} ${c.description}`.toLowerCase().includes(query.toLowerCase())));
  if (!owners.length) return null;
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setChosen(null);
      }}
    >
      <button type="button" className={cn("pill", solid && "solid")} onClick={() => setOpen(true)}><PlusIcon aria-hidden="true" />{label}</button>
      <Frame
        title={info ? `Connect ${info.displayName}` : "Add an integration"}
        description={info ? info.description : "Command reads from these services and shows what they report. Their own apps stay where you manage them."}
      >
        {info ? (
          <div className="flex flex-col gap-4">
            <button type="button" className="pill sm self-start" onClick={() => setChosen(null)}><ArrowLeftIcon aria-hidden="true" />All integrations</button>
            <ConnectionForm info={info} owners={owners} products={products} onDone={() => setOpen(false)} redirectUri={redirectUri} />
          </div>
        ) : (
          <div className="flex flex-col gap-3.5">
            <label className="flex min-h-11 items-center gap-2.5 rounded-xl border px-3" style={{ borderColor: "var(--line2)", background: "var(--page)" }}>
              <SearchIcon className="i" style={{ color: "var(--faint)" }} aria-hidden="true" />
              <span className="sr-only">Search integrations</span>
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search" className="h-10 flex-1 bg-transparent outline-none" autoFocus />
            </label>
            <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Category">
              {[["all", "All"] as const, ...categories].map(([id, lbl]) => (
                <button key={id} type="button" role="tab" aria-selected={category === id} className="pill sm" onClick={() => setCategory(id)}>{lbl}</button>
              ))}
            </div>
            <ul className="m-0 grid max-h-[52vh] list-none gap-2 overflow-y-auto p-0 sm:grid-cols-2">
              {shown.map((c) => (
                <li key={c.provider}>
                  <button type="button" onClick={() => setChosen(c.provider)} className="flex h-full w-full items-start gap-3 rounded-[16px] border p-3 text-left hover:border-[var(--on-line)]" style={{ borderColor: "var(--line2)", background: "var(--card)" }}>
                    <ProviderLogo name={c.logo ?? c.provider} size={36} />
                    <span className="flex min-w-0 flex-col gap-0.5">
                      <span className="font-semibold">{c.displayName}</span>
                      <span className="line-clamp-2" style={{ color: "var(--faint)", fontSize: 12.5 }}>{c.description}</span>
                      <span className="mt-1 flex flex-wrap gap-1">
                        <Chip size="xs">{c.categoryLabel}</Chip>
                        {c.auth === "oauth2" && <Chip size="xs" tone="conn">Sign in</Chip>}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
              {!shown.length && <li className="p-4 text-center" style={{ color: "var(--muted)" }}>No integration matches.</li>}
            </ul>
          </div>
        )}
      </Frame>
    </Dialog>
  );
}

/* Per connection -------------------------------------------------------------------------- */

export function SyncNowButton({ connectionId, small }: { connectionId: string; small?: boolean }) {
  const { pending, run } = useRun();
  return (
    <button
      type="button"
      className={cn("pill", small && "sm")}
      disabled={pending}
      onClick={() =>
        run(
          () => syncNowAction(connectionId),
          (data) => {
            const outcome = data as { ok: boolean; error?: string; result?: { durationMs: number; failedParts: string[]; resources?: { created: number; updated: number; missing: number; assignedByRules: number }; calendars?: { events: number }; metrics?: { points: number }; activity?: { written: number }; models?: { models: number } } } | undefined;
            if (!outcome) return;
            if (!outcome.ok) return void toast.error(outcome.error ?? "Sync failed");
            const r = outcome.result!;
            const bits = [
              r.resources && `${r.resources.created} new, ${r.resources.updated} updated, ${r.resources.missing} missing${r.resources.assignedByRules ? `, rules placed ${r.resources.assignedByRules}` : ""}`,
              r.calendars && `${r.calendars.events} events`,
              r.metrics && `${r.metrics.points} metric values`,
              r.activity && `${r.activity.written} activity items`,
              r.models && `${r.models.models} models`,
            ].filter(Boolean);
            if (r.failedParts.length) toast.warning(`Synced, but ${r.failedParts.join(", ")} failed. See the card for details`);
            else toast.success(`Synced in ${(r.durationMs / 1000).toFixed(1)} s${bits.length ? `: ${bits.join(" · ")}` : ""}`);
          },
        )
      }
    >
      <RefreshCwIcon aria-hidden="true" className={pending ? "animate-spin" : undefined} />
      {pending ? "Syncing…" : "Sync now"}
    </button>
  );
}

export function ConnectionMenu({ connection, info, owners, products, redirectUri }: { connection: ConnectionEdit; info: ConnectorInfo | null; owners: ConnectionOwner[]; products: OwnerProduct[]; redirectUri: string }) {
  const [dialog, setDialog] = useState<null | "edit" | "remove">(null);
  const { pending, run } = useRun();
  const close = (next: boolean) => !next && setDialog(null);
  const choices = owners.some((o) => o.id === connection.organizationId) ? owners : [{ id: connection.organizationId, name: "Current owner" }, ...owners];
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button" className="cbtn" style={{ width: 36, height: 36 }} aria-label={`Manage ${connection.name}`}><MoreHorizontalIcon className="i" aria-hidden="true" /></button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56 rounded-2xl p-2">
          {info && <DropdownMenuItem onSelect={() => setDialog("edit")}><PencilIcon />Edit</DropdownMenuItem>}
          {info && (
            <DropdownMenuItem
              onSelect={() =>
                run(
                  () => testConnectionAction(connection.id),
                  (data) => {
                    const r = data as { ok: boolean; detail?: string; error?: string };
                    if (r.ok) toast.success(`Works: ${r.detail}`);
                    else toast.error(r.error ?? "The test failed");
                  },
                )
              }
            >
              <FlaskConicalIcon />Test connection
            </DropdownMenuItem>
          )}
          {info?.auth === "oauth2" && (
            <DropdownMenuItem
              onSelect={() =>
                run(
                  () => startOAuthAction({ provider: info.provider, organizationId: connection.organizationId, connectionId: connection.id }),
                  (data) => {
                    const url = (data as { url?: string } | undefined)?.url;
                    if (url) window.location.assign(url);
                  },
                )
              }
            >
              <LogInIcon />Reconnect
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onSelect={() => run(() => setConnectionEnabledAction(connection.id, !connection.enabled), () => toast.success(connection.enabled ? "Turned off" : "Turned on"))}>
            <PowerIcon />{connection.enabled ? "Turn off" : "Turn on"}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={() => setDialog("remove")}><Trash2Icon />Remove…</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      {info && (
        <Dialog open={dialog === "edit"} onOpenChange={close}>
          <Frame title={`Edit ${connection.name}`} description={info.auth === "oauth2" ? "To change the account, use Reconnect." : "Leave a credential empty to keep the saved one."}>
            <ConnectionForm info={info} initial={connection} owners={choices} products={products} onDone={() => setDialog(null)} redirectUri={redirectUri} />
          </Frame>
        </Dialog>
      )}

      <Dialog open={dialog === "remove"} onOpenChange={close}>
        <Frame
          title={`Remove ${connection.name}?`}
          description={`Resources already in an organization stay there; calendars and their events from it are removed. It must have no unassigned resources left.${connection.fromConfig ? " It’s still in command.yaml, so remove it there too or it comes back on the next apply." : ""}`}
        >
          <div className="flex flex-wrap justify-end gap-2">
            <DialogClose className="pill" type="button">Cancel</DialogClose>
            <button type="button" className="pill solid" disabled={pending} onClick={() => run(() => deleteConnectionAction(connection.id), () => { setDialog(null); toast.success("Connection removed"); })}>
              {pending ? "Removing…" : "Remove"}
            </button>
          </div>
        </Frame>
      </Dialog>
    </>
  );
}
