import Link from "next/link";
import { ArrowRightIcon, TriangleAlertIcon } from "lucide-react";
import { getConnectionForEdit, listConnectionDetails } from "@command/core";
import { AddConnectionButton, ConnectionMenu, type ConnectionEdit, type ConnectionOwner } from "@/components/admin/manage";
import { Chip, Crumbs, PageBody, PageHeader, PageTitle, SectionHead, Stat, ago, hhmm } from "@/components/cmd/primitives";
import { ProviderLogo } from "@/components/cmd/provider-logo";
import { EntityLogo } from "@/components/logo";
import { OrgScope } from "@/components/shell/org-scope";
import { TopBar } from "@/components/shell/top-bar";
import { Step, Steps } from "@/components/admin/steps";
import { getCurrentOrgId, getShellData } from "@/lib/shell-data";

export const metadata = { title: "Connections" };

type Connection = Awaited<ReturnType<typeof listConnectionDetails>>[number];
type Org = { id: string; name: string; logo: string | null };

/** A sync older than this is flagged as stale. */
const STALE_AFTER_MS = 24 * 3_600_000;

const isStale = (at: Date | string | null) => (at ? Date.now() - new Date(at).getTime() > STALE_AFTER_MS : false);

/** "10:31 · 3 min ago" today, "Nov 5, 13:20" before. */
function syncedAt(d: Date | string) {
  const date = new Date(d);
  return new Date().toDateString() === date.toDateString() ? `${hhmm(date)} · ${ago(date)}` : `${date.toLocaleDateString("en-US", { month: "short", day: "numeric" })}, ${hhmm(date)}`;
}

const PROVIDER_LABEL: Record<string, string> = { cloudflare: "Cloudflare", docker: "Docker" };

export default async function ConnectionsPage() {
  const [{ ctx, db, orgs }, orgId] = await Promise.all([getShellData(), getCurrentOrgId()]);
  const org = orgs.find((o) => o.id === orgId) ?? null;
  const all = await listConnectionDetails(db, ctx);
  // In one organization: its own connections, plus the shared ones that can feed it.
  const owned = org ? all.filter((c) => c.ownerOrganizationId === org.id) : all;
  const shared = org ? all.filter((c) => c.ownerOrganizationId === null) : [];
  const shown = [...owned, ...shared];
  const enabled = shown.filter((c) => c.enabled).length;
  const resources = shown.reduce((n, c) => n + c.resources, 0);
  const unassigned = shown.reduce((n, c) => n + c.unassigned, 0);
  const failing = shown.filter((c) => c.enabled && c.lastError).length;
  const stale = shown.filter((c) => c.enabled && !c.lastError && isStale(c.lastSyncAt)).length;
  const orgById = new Map<string, Org>(orgs.map((o) => [o.id, o]));
  // Where the viewer may put a connection: organizations they manage connections in, and Shared for instance admins.
  const owners: ConnectionOwner[] = [
    ...orgs.filter((o) => ctx.can("connection:manage", o.id)).map((o) => ({ id: o.id, name: o.personal ? "Personal (only you)" : o.name })),
    ...(ctx.principal.isInstanceAdmin ? [{ id: null, name: "Shared (any organization)" }] : []),
  ];
  if (org) owners.sort((a, b) => Number(b.id === org.id) - Number(a.id === org.id));
  const edits = new Map<string, ConnectionEdit>(
    await Promise.all(shown.filter((c) => c.manageable).map(async (c) => [c.id, (await getConnectionForEdit(db, ctx, c.id)) as ConnectionEdit] as const)),
  );

  return (
    <>
      <OrgScope orgId={org?.id ?? null} />
      <TopBar>
        <Crumbs items={org ? [{ label: org.name, href: `/o/${org.id}` }, { label: "Connections" }] : [{ label: "Admin" }, { label: "Connections" }]} />
      </TopBar>
      <PageHeader
        stats={
          <>
            <Stat value={shown.length} badge={`${enabled} on`} tone={enabled ? "conn" : "default"} label={shown.length === 1 ? "Connection" : "Connections"} />
            <Stat value={resources} badge={`${unassigned} unassigned`} tone={unassigned ? "hot" : "default"} label="Resources" />
            <Stat
              value={failing + stale}
              badge={failing ? "sync failing" : stale ? `${stale} stale` : "all syncing"}
              tone={failing ? "bad" : stale ? "warn" : "ok"}
              label="Problems"
            />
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
        <div className="flex flex-wrap items-start gap-5">
          <div className="flex min-w-0 flex-[999_1_640px] flex-col gap-[30px]">
            <section aria-labelledby="conn-h" className="flex flex-col gap-4">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <SectionHead id="conn-h" count={owned.length}>{org ? `${org.name}’s connections` : "Connections"}</SectionHead>
                <span className="sm:ml-auto" style={{ color: "var(--muted)", fontSize: 13 }}>Connectors report facts. Rules and you decide where things go.</span>
                <AddConnectionButton owners={owners} />
              </div>
              {owned.length ? (
                <div className="g12">
                  {owned.map((c) => (
                    <ConnectionCard key={c.id} c={c} owner={c.ownerOrganizationId ? orgById.get(c.ownerOrganizationId) ?? null : null} edit={edits.get(c.id)} owners={owners} />
                  ))}
                </div>
              ) : (
                <div className="nc dashed flex flex-col gap-2 p-6">
                  <h3 className="disp m-0" style={{ fontSize: 22, fontWeight: 500 }}>{org ? `${org.name} has no connections of its own` : "No connections to show"}</h3>
                  <p className="m-0 max-w-[620px]" style={{ color: "var(--muted)" }}>
                    Add one here, or declare it in <span className="mono" style={{ color: "var(--text)" }}>command.yaml</span>. Owners and admins see their organization’s connections, and instance admins see the shared ones.
                    {org && shared.length > 0 && " Shared connections below can still feed this organization."}
                  </p>
                </div>
              )}
            </section>

            {shared.length > 0 && (
              <section aria-labelledby="shared-h" className="flex flex-col gap-4">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                  <SectionHead id="shared-h" count={shared.length}>Shared</SectionHead>
                  <span style={{ color: "var(--muted)", fontSize: 13 }}>No owner: their resources can go to any organization</span>
                </div>
                <div className="g12">
                  {shared.map((c) => (
                    <ConnectionCard key={c.id} c={c} owner={null} edit={edits.get(c.id)} owners={owners} />
                  ))}
                </div>
              </section>
            )}
          </div>

          <aside aria-label="About connections" className="flex min-w-0 flex-[1_1_300px] flex-col gap-[18px]">
            <section className="card flex flex-col gap-3.5 p-5" aria-labelledby="yaml-h">
              <div className="flex flex-wrap items-center gap-2">
                <h2 id="yaml-h" className="disp m-0" style={{ fontSize: 21, fontWeight: 500 }}>Here or in command.yaml</h2>
              </div>
              <Chip className="self-start">Changes made here stick</Chip>
              <p className="m-0" style={{ color: "var(--muted)" }}>
                Add and edit connections here, or declare them in the file. Once you change one here, the file stops managing it. Credentials are encrypted at rest and never shown, here or to your AI.
              </p>
              <pre className="yaml mono m-0 overflow-x-auto" style={{ padding: "14px 16px", borderRadius: 14, background: "var(--page)", border: "1px solid var(--line)", lineHeight: 1.7, fontSize: 12 }}>
                <span className="k">connections</span>:{"\n"}
                {"  - "}<span className="k">id</span>: <span className="s">cloudflare-main</span>{"\n"}
                {"    "}<span className="k">provider</span>: <span className="v">cloudflare</span>{"\n"}
                {"    "}<span className="k">name</span>: <span className="s">Cloudflare</span>{"\n"}
                {"    "}<span className="c"># organization: wedevs</span>{"\n"}
                {"    "}<span className="c"># leave it out to share</span>{"\n"}
                {"    "}<span className="k">credentials</span>:{"\n"}
                {"      "}<span className="k">apiToken</span>: <span className="v">{"${CF_TOKEN}"}</span>
              </pre>
              <Link className="lnk" href="/settings#people-h" style={{ fontSize: 13 }}>See what’s applied in Settings</Link>
            </section>
            <section className="card flex flex-col gap-4 p-5" aria-labelledby="sync-h">
              <h2 id="sync-h" className="disp m-0" style={{ fontSize: 21, fontWeight: 500 }}>On every sync</h2>
              <Steps>
                <Step n={1} tone="conn" title="New resources arrive unassigned">With their facts: accounts, hosts, images, labels.</Step>
                <Step n={2} tone="rule" title="Rules place what they match">
                  <Link className="lnk" href="/rules">Your rules</Link> run right after the sync.
                </Step>
                <Step n={3} tone="hot" title="Gone resources are marked missing">Never deleted, so their history stays.</Step>
              </Steps>
            </section>
          </aside>
        </div>
      </PageBody>
    </>
  );
}

function ConnectionCard({ c, owner, edit, owners }: { c: Connection; owner: Org | null; edit?: ConnectionEdit; owners: ConnectionOwner[] }) {
  const d = c.details;
  const account = d.accountName ?? d.accountId ?? d.accountIds?.join(", ");
  const target = d.host ?? d.endpoint;
  const stale = isStale(c.lastSyncAt);
  const status = !c.enabled
    ? { dot: "", chip: <Chip>Off</Chip>, text: c.managedInUi ? "Turned off" : "Turned off in command.yaml" }
    : c.lastError
      ? { dot: "bad", chip: <Chip tone="bad">Sync failing</Chip>, text: c.lastSyncAt ? `Last good sync ${syncedAt(c.lastSyncAt)}` : "Never synced" }
      : !c.lastSyncAt
        ? { dot: "warn", chip: <Chip tone="warn">Waiting</Chip>, text: "Not synced yet" }
        : stale
          ? { dot: "warn", chip: <Chip tone="warn">Stale</Chip>, text: `Last sync ${syncedAt(c.lastSyncAt)}` }
          : { dot: "ok", chip: <Chip tone="ok">Synced</Chip>, text: `Synced ${syncedAt(c.lastSyncAt)}` };
  const id = `conn-${c.id}`;
  return (
    <article className="hc" style={{ gridColumn: "span 6", opacity: c.enabled ? 1 : 0.75 }} aria-labelledby={id}>
      <div className="flex items-center gap-3">
        <ProviderLogo name={c.provider} size={44} />
        <div className="flex min-w-0 flex-1 flex-col">
          {/* Names come from command.yaml; render as text. */}
          <h3 id={id} className="disp m-0" style={{ fontSize: 19, fontWeight: 500, lineHeight: 1.2, overflowWrap: "anywhere" }}>{c.name}</h3>
          <span className="truncate" style={{ fontSize: 12.5, color: "var(--muted)" }}>
            {PROVIDER_LABEL[c.provider] ?? c.provider}
            {d.hosting?.provider && ` · ${d.hosting.provider}${d.hosting.region ? ` ${d.hosting.region}` : ""}`}
          </span>
        </div>
        {status.chip}
        {edit && <ConnectionMenu connection={edit} owners={owners} />}
      </div>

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
        {account && (
          <>
            <dt>Account</dt>
            <dd className="mono">{account}</dd>
          </>
        )}
        {target && (
          <>
            <dt>{d.host ? "Host" : "Endpoint"}</dt>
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

      {c.enabled && c.lastError && (
        <div className="flex gap-2.5 rounded-[14px] p-3" style={{ background: "var(--red-soft)", color: "var(--red-tx)" }}>
          <TriangleAlertIcon className="i mt-px flex-none" style={{ width: 16, height: 16 }} aria-hidden="true" />
          {/* Provider error text: shown as text, never as markup. */}
          <span className="mono min-w-0" style={{ fontSize: 12, overflowWrap: "anywhere" }}>{c.lastError}</span>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2.5" style={{ fontSize: 13, color: "var(--muted)" }}>
        <span className={`dot ${status.dot}`} aria-hidden="true" />
        <span>{status.text}</span>
        {c.manageable && c.unassigned > 0 && (
          <Link className="lnk ml-auto inline-flex items-center gap-1" href="/inbox">
            Place {c.unassigned} unassigned <ArrowRightIcon style={{ width: 14, height: 14 }} aria-hidden="true" />
          </Link>
        )}
      </div>
    </article>
  );
}
