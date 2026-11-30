import Link from "next/link";
import { ArrowRightIcon, CircleCheckIcon, TriangleAlertIcon } from "lucide-react";
import { CONNECTOR_CATEGORIES, connectorCatalog, getConnectionForEdit, getConnector, integrationStatus, listConnectionDetails, listProducts, oauthRedirectUri } from "@command/core";
import { AddIntegrationButton, ConnectionMenu, SyncNowButton, type ConnectionEdit, type ConnectionOwner, type OwnerProduct } from "@/components/admin/integrations";
import { Step, Steps } from "@/components/admin/steps";
import { Chip, Crumbs, PageBody, PageHeader, PageTitle, SectionHead, Stat, ago, hhmm } from "@/components/cmd/primitives";
import { ProviderLogo } from "@/components/cmd/provider-logo";
import { EntityLogo } from "@/components/logo";
import { OrgScope } from "@/components/shell/org-scope";
import { OrgFilterChip } from "@/components/shell/org-tabs";
import { TopBar } from "@/components/shell/top-bar";
import { env } from "@/lib/env";
import { formatDuration } from "@/lib/format";
import { getOrgFilter, getShellData } from "@/lib/shell-data";

export const metadata = { title: "Connections" };

type Connection = Awaited<ReturnType<typeof listConnectionDetails>>[number];
type Org = { id: string; name: string; logo: string | null };

/** "10:31 · 3 min ago" today, "Nov 5, 13:20" before. */
function syncedAt(d: Date | string) {
  const date = new Date(d);
  return new Date().toDateString() === date.toDateString() ? `${hhmm(date)} · ${ago(date)}` : `${date.toLocaleDateString("en-US", { month: "short", day: "numeric" })}, ${hhmm(date)}`;
}

const CAPABILITY_LABEL: Record<string, string> = { resources: "Resources", health: "Health", metrics: "Metrics", activity: "Activity", calendar: "Calendar", calendar_write: "Edit events", ai: "AI" };

export default async function ConnectionsPage({ searchParams }: { searchParams: Promise<{ connected?: string; oauth?: string; message?: string; add?: string }> }) {
  const params = await searchParams;
  const [{ ctx, db, orgs }, orgId] = await Promise.all([getShellData(), getOrgFilter(params)]);
  const org = orgs.find((o) => o.id === orgId) ?? null;
  const all = await listConnectionDetails(db, ctx);
  const owned = org ? all.filter((c) => c.ownerOrganizationId === org.id) : all;
  const shared = org ? all.filter((c) => c.ownerOrganizationId === null) : [];
  const shown = [...owned, ...shared];
  const statuses = shown.map((c) => integrationStatus(c));
  const healthy = statuses.filter((s) => s === "healthy").length;
  const failing = statuses.filter((s) => s === "failing").length;
  const stale = statuses.filter((s) => s === "stale").length;
  const resources = shown.reduce((n, c) => n + c.resources, 0);
  const unassigned = shown.reduce((n, c) => n + c.unassigned, 0);
  const orgById = new Map<string, Org>(orgs.map((o) => [o.id, o]));
  const catalog = connectorCatalog();
  const owners: ConnectionOwner[] = [
    ...orgs.filter((o) => ctx.can("connection:manage", o.id)).map((o) => ({ id: o.id, name: o.personal ? "Personal (only you)" : o.name })),
    ...(ctx.principal.isInstanceAdmin ? [{ id: null, name: "Shared (any organization)" }] : []),
  ];
  if (org) owners.sort((a, b) => Number(b.id === org.id) - Number(a.id === org.id));
  const products: OwnerProduct[] = (await listProducts(db, ctx)).map((p) => ({ id: p.id, name: p.name, organizationId: p.organizationId }));
  const edits = new Map<string, ConnectionEdit>(await Promise.all(shown.filter((c) => c.manageable).map(async (c) => [c.id, (await getConnectionForEdit(db, ctx, c.id)) as ConnectionEdit] as const)));
  const redirectUri = oauthRedirectUri(env.publicUrl);
  const byCategory = CONNECTOR_CATEGORIES.map((cat) => ({ ...cat, items: owned.filter((c) => getConnector(c.provider)?.category === cat.id) })).filter((g) => g.items.length);
  const unknown = owned.filter((c) => !getConnector(c.provider));
  const card = (c: Connection) => <ConnectionCard key={c.id} c={c} owner={c.ownerOrganizationId ? orgById.get(c.ownerOrganizationId) ?? null : null} edit={edits.get(c.id)} owners={owners} products={products} redirectUri={redirectUri} catalogInfo={catalog.find((x) => x.provider === c.provider) ?? null} />;

  return (
    <>
      <OrgScope orgId={org?.id ?? null} />
      <TopBar>
        <Crumbs items={org ? [{ label: org.name, href: `/o/${org.id}` }, { label: "Connections" }] : [{ label: "Admin" }, { label: "Connections" }]} />
      </TopBar>
      <PageHeader
        stats={
          <>
            <Stat value={shown.length} badge={`${healthy} healthy`} tone={healthy ? "ok" : "default"} label={shown.length === 1 ? "Integration" : "Integrations"} />
            <Stat value={resources} badge={`${unassigned} unassigned`} tone={unassigned ? "hot" : "default"} label="Resources" />
            <Stat value={failing + stale} badge={failing ? `${failing} failing` : stale ? `${stale} stale` : "all syncing"} tone={failing ? "bad" : stale ? "warn" : "ok"} label="Problems" />
          </>
        }
      >
        <PageTitle>Connections</PageTitle>
        <Chip size="lg">
          {org ? <EntityLogo name={org.name} logo={org.logo} size={20} /> : null}
          {org ? org.name : "All organizations"}
        </Chip>
      </PageHeader>

      <PageBody>
        {org && <OrgFilterChip org={org} clearHref="/connections" />}
        {params.connected && (
          <p className="card m-0 flex items-center gap-2.5 p-4" style={{ color: "var(--green-tx)" }}>
            <CircleCheckIcon className="i" aria-hidden="true" /> {params.connected === "again" ? "Reconnected." : "Connected."} The first sync is running; it shows up here in a moment.
          </p>
        )}
        {params.oauth === "error" && (
          <p className="card m-0 flex items-center gap-2.5 p-4" style={{ color: "var(--red-tx)" }}>
            <TriangleAlertIcon className="i" aria-hidden="true" />
            {/* Text only: it can include a provider's error code. */}
            {params.message ?? "Connecting didn't finish."}
          </p>
        )}
        <div className="flex flex-wrap items-start gap-5">
          <div className="flex min-w-0 flex-[999_1_640px] flex-col gap-[30px]">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <SectionHead count={owned.length}>{org ? `${org.name}’s integrations` : "Integrations"}</SectionHead>
              <span className="sm:ml-auto" style={{ color: "var(--muted)", fontSize: 13 }}>Each one syncs on its own; one failing never stops the others.</span>
              <AddIntegrationButton catalog={catalog} owners={owners} products={products} redirectUri={redirectUri} initialProvider={params.add && catalog.some((c) => c.provider === params.add) ? params.add : undefined} solid />
            </div>
            {owned.length === 0 && (
              <div className="nc dashed flex flex-col gap-2 p-6">
                <h3 className="disp m-0" style={{ fontSize: 22, fontWeight: 500 }}>{org ? `${org.name} has no integrations of its own` : "Nothing connected yet"}</h3>
                <p className="m-0 max-w-[640px]" style={{ color: "var(--muted)" }}>
                  Connect calendars, Stripe, analytics, AI providers, Hermes, monitoring and infrastructure. Command shows what they report and links back to each app. You can also declare connections in <span className="mono" style={{ color: "var(--text)" }}>command.yaml</span>.
                </p>
              </div>
            )}
            {byCategory.map((g) => (
              <section key={g.id} aria-labelledby={`cat-${g.id}`} className="flex flex-col gap-4">
                <SectionHead id={`cat-${g.id}`} count={g.items.length} as="h3">{g.label}</SectionHead>
                <div className="g12">{g.items.map(card)}</div>
              </section>
            ))}
            {unknown.length > 0 && (
              <section aria-labelledby="cat-unknown" className="flex flex-col gap-4">
                <SectionHead id="cat-unknown" count={unknown.length} as="h3">Other</SectionHead>
                <div className="g12">{unknown.map(card)}</div>
              </section>
            )}
            {shared.length > 0 && (
              <section aria-labelledby="shared-h" className="flex flex-col gap-4">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                  <SectionHead id="shared-h" count={shared.length}>Shared</SectionHead>
                  <span style={{ color: "var(--muted)", fontSize: 13 }}>No owner: their resources can go to any organization</span>
                </div>
                <div className="g12">{shared.map(card)}</div>
              </section>
            )}
          </div>

          <aside aria-label="About connections" className="flex min-w-0 flex-[1_1_300px] flex-col gap-[18px]">
            <section className="card flex flex-col gap-4 p-5" aria-labelledby="sync-h">
              <h2 id="sync-h" className="disp m-0" style={{ fontSize: 21, fontWeight: 500 }}>On every sync</h2>
              <Steps>
                <Step n={1} tone="conn" title="Each integration reports what it knows">Resources, uptime, metrics, events, activity and models, each applied on its own.</Step>
                <Step n={2} tone="rule" title="Rules place new resources">
                  <Link className="lnk" href="/rules">Your rules</Link> run right after; the rest wait in Unassigned.
                </Step>
                <Step n={3} tone="hot" title="Nothing is deleted">Gone resources are marked missing and removed events kept as cancelled.</Step>
              </Steps>
              <p className="m-0" style={{ color: "var(--faint)", fontSize: 12.5 }}>Credentials are encrypted at rest, never shown again, and never sent to your AI.</p>
            </section>
            <section className="card flex flex-col gap-3.5 p-5" aria-labelledby="yaml-h">
              <h2 id="yaml-h" className="disp m-0" style={{ fontSize: 21, fontWeight: 500 }}>Here or in command.yaml</h2>
              <p className="m-0" style={{ color: "var(--muted)" }}>Add and edit integrations here, or declare them in the file. Once you change one here, the file stops managing it. Calendars and Gmail sign in with OAuth, so they’re connected here.</p>
              <pre className="yaml mono m-0 overflow-x-auto" style={{ padding: "14px 16px", borderRadius: 14, background: "var(--page)", border: "1px solid var(--line)", lineHeight: 1.7, fontSize: 12 }}>
                <span className="k">connections</span>:{"\n"}
                {"  - "}<span className="k">id</span>: <span className="s">kuma</span>{"\n"}
                {"    "}<span className="k">provider</span>: <span className="v">uptime-kuma</span>{"\n"}
                {"    "}<span className="k">name</span>: <span className="s">Uptime Kuma</span>{"\n"}
                {"    "}<span className="k">organization</span>: <span className="s">wedevs</span>{"\n"}
                {"    "}<span className="k">config</span>: {"{ "}<span className="k">baseUrl</span>: <span className="s">http://kuma:3001</span>{" }"}{"\n"}
                {"    "}<span className="k">credentials</span>:{"\n"}
                {"      "}<span className="k">apiKey</span>: <span className="v">{"${KUMA_API_KEY}"}</span>
              </pre>
              <Link className="lnk" href="/settings#people-h" style={{ fontSize: 13 }}>See what’s applied in Settings</Link>
            </section>
          </aside>
        </div>
      </PageBody>
    </>
  );
}

function stateNotes(state: unknown): string[] {
  const s = (state ?? {}) as Record<string, unknown>;
  const notes: string[] = [];
  if (Array.isArray(s.notes)) notes.push(...s.notes.filter((n): n is string => typeof n === "string"));
  for (const key of ["usage", "cost"] as const) {
    const v = s[key] as { available?: boolean; reason?: string } | undefined;
    if (v && v.available === false && v.reason) notes.push(v.reason);
  }
  return [...new Set(notes)].slice(0, 3);
}

function ConnectionCard({
  c,
  owner,
  edit,
  owners,
  products,
  redirectUri,
  catalogInfo,
}: {
  c: Connection;
  owner: Org | null;
  edit?: ConnectionEdit;
  owners: ConnectionOwner[];
  products: OwnerProduct[];
  redirectUri: string;
  catalogInfo: ReturnType<typeof connectorCatalog>[number] | null;
}) {
  const d = c.details;
  const def = getConnector(c.provider);
  const status = integrationStatus(c);
  const state = (c.state ?? {}) as Record<string, unknown>;
  const account = typeof state.account === "string" ? state.account : (d.accountName ?? d.accountId ?? d.accountIds?.join(", ") ?? d.scope);
  const target = d.address ?? d.host ?? d.endpoint;
  const view = {
    off: { dot: "", chip: <Chip>Off</Chip>, text: c.managedInUi ? "Turned off" : "Turned off in command.yaml" },
    no_connector: { dot: "warn", chip: <Chip tone="warn">No connector</Chip>, text: `Command can't sync ${c.provider} accounts` },
    failing: { dot: "bad", chip: <Chip tone="bad">Failing</Chip>, text: c.lastSyncAt ? `Last good sync ${syncedAt(c.lastSyncAt)}` : "Never synced" },
    waiting: { dot: "warn", chip: <Chip tone="warn">Waiting</Chip>, text: "First sync runs within a minute" },
    stale: { dot: "warn", chip: <Chip tone="warn">Stale</Chip>, text: `Last sync ${c.lastSyncAt ? syncedAt(c.lastSyncAt) : "never"}` },
    healthy: { dot: "ok", chip: <Chip tone="ok">Synced</Chip>, text: `Synced ${c.lastSyncAt ? syncedAt(c.lastSyncAt) : ""}` },
  }[status];
  const id = `conn-${c.id}`;
  const notes = stateNotes(c.state);
  const appUrl = def?.appUrl?.(c.config as never);
  return (
    <article className="hc" style={{ gridColumn: "span 6", opacity: c.enabled ? 1 : 0.75 }} aria-labelledby={id}>
      <div className="flex items-center gap-3">
        <ProviderLogo name={def?.logo ?? c.provider} size={44} />
        <div className="flex min-w-0 flex-1 flex-col">
          {/* Names come from people or command.yaml; account names from providers. Rendered as text. */}
          <h3 id={id} className="disp m-0" style={{ fontSize: 19, fontWeight: 500, lineHeight: 1.2, overflowWrap: "anywhere" }}>{c.name}</h3>
          <span className="truncate" style={{ fontSize: 12.5, color: "var(--muted)" }}>
            {def?.displayName ?? c.provider}
            {account && ` · ${account}`}
          </span>
        </div>
        {view.chip}
        {edit && <ConnectionMenu connection={edit} info={catalogInfo} owners={owners} products={products} redirectUri={redirectUri} />}
      </div>

      {def && (
        <div className="flex flex-wrap gap-1.5">
          {def.capabilities.filter((cap) => cap !== "calendar_write").map((cap) => (
            <Chip key={cap} size="xs">{CAPABILITY_LABEL[cap]}</Chip>
          ))}
        </div>
      )}

      <dl className="dl" style={{ gridTemplateColumns: "minmax(96px, 120px) minmax(0, 1fr)" }}>
        <dt>Owner</dt>
        <dd>
          {owner ? (
            <Link href={`/o/${owner.id}`} className="inline-flex items-center gap-2 hover:underline">
              <EntityLogo name={owner.name} logo={owner.logo} size={22} />
              {owner.name}
            </Link>
          ) : (
            <span className="inline-flex items-center gap-2">
              <Chip tone="conn" size="xs">Shared</Chip>
              <span style={{ color: "var(--muted)", fontSize: 13 }}>any organization</span>
            </span>
          )}
        </dd>
        {target && (
          <>
            <dt>Address</dt>
            <dd className="mono">{target}</dd>
          </>
        )}
        <dt>Managed</dt>
        <dd>
          {c.managedInUi ? (
            <span>In Command{c.configKey && <span style={{ color: "var(--faint)" }}> · <span className="mono">{c.configKey}</span> in command.yaml is ignored</span>}</span>
          ) : c.configKey ? (
            <span>command.yaml · <span className="mono">{c.configKey}</span></span>
          ) : (
            <span style={{ color: "var(--faint)" }}>Not declared</span>
          )}
        </dd>
      </dl>

      {(def?.capabilities.includes("resources") || c.resources > 0) && (
        <div className="stats">
          <div>
            <div className="n">{c.resources}</div>
            <div className="l">Resources</div>
          </div>
          <div>
            <div className="n" style={{ color: c.unassigned ? "var(--orange-tx)" : undefined }}>{c.unassigned}</div>
            <div className="l">Unassigned</div>
          </div>
          <div>
            <div className="n" style={{ color: c.missing ? "var(--red-tx)" : undefined }}>{c.missing}</div>
            <div className="l">Missing</div>
          </div>
        </div>
      )}

      {c.enabled && c.lastError && (
        <div className="flex gap-2.5 rounded-[14px] p-3" style={{ background: "var(--red-soft)", color: "var(--red-tx)" }}>
          <TriangleAlertIcon className="i mt-px flex-none" style={{ width: 16, height: 16 }} aria-hidden="true" />
          {/* Provider error text: shown as text, never as markup. */}
          <span className="mono min-w-0" style={{ fontSize: 12, overflowWrap: "anywhere" }}>{c.lastError}</span>
        </div>
      )}
      {notes.map((n) => (
        <p key={n} className="m-0 flex gap-2 rounded-[14px] p-3" style={{ background: "var(--card2)", color: "var(--muted)", fontSize: 12.5 }}>
          <TriangleAlertIcon className="i mt-px flex-none" style={{ width: 14, height: 14, color: "var(--amber)" }} aria-hidden="true" />
          {n}
        </p>
      ))}

      <div className="flex flex-wrap items-center gap-2.5" style={{ fontSize: 13, color: "var(--muted)" }}>
        <span className={`dot ${view.dot}`} aria-hidden="true" />
        <span>{view.text}</span>
        {c.lastSyncDurationMs !== null && status !== "off" && <span style={{ color: "var(--faint)" }}>· {formatDuration(c.lastSyncDurationMs)}</span>}
        <span className="ml-auto flex flex-wrap items-center gap-2">
          {appUrl && (
            <a className="lnk inline-flex items-center gap-1" href={appUrl} target="_blank" rel="noreferrer noopener">
              Open {def?.displayName ?? "app"}
            </a>
          )}
          {c.manageable && c.unassigned > 0 && (
            <Link className="lnk inline-flex items-center gap-1" href="/inbox">
              Place {c.unassigned} <ArrowRightIcon style={{ width: 14, height: 14 }} aria-hidden="true" />
            </Link>
          )}
          {c.manageable && c.enabled && def && <SyncNowButton connectionId={c.id} small />}
        </span>
      </div>
    </article>
  );
}
