import { Fragment } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeftIcon, ArrowUpRightIcon, CheckIcon, CircleAlertIcon, FilterIcon, InboxIcon, LayoutDashboardIcon, TriangleAlertIcon } from "lucide-react";
import { CommandError, accountHoldings, getResource, getResourceOverview, listAccountOptions, type HistoryItem } from "@command/core";
import { Crumbs, PageBody, PageHeader, ago } from "@/components/cmd/primitives";
import { ProviderLogo } from "@/components/cmd/provider-logo";
import { SideCard, Timeline, span, when, type TimelineEntry } from "@/components/catalog/catalog-bits";
import { CopyIdButton, MoveButton } from "@/components/catalog/catalog-dialogs";
import { EditResourceButton, RemoveResourceButton } from "@/components/catalog/resource-form";
import { ResourceLogo } from "@/components/catalog/resource-logo";
import { LogoButton } from "@/components/logo-editor";
import { CopyButton } from "@/components/organize/copy-button";
import { iconSearchEnabled } from "@/lib/icon-search";
import { TYPE_LABEL, hostOf, safeHref } from "@/components/resource-bits";
import { Breakable, ProviderMark, RuleIcon, conditionText, money, providerName, statusOf } from "@/components/catalog/resource-facts";
import { OrgScope } from "@/components/shell/org-scope";
import { TopBar } from "@/components/shell/top-bar";
import { getShellData } from "@/lib/shell-data";

export async function generateMetadata({ params }: { params: Promise<{ resourceId: string }> }) {
  const { resourceId } = await params;
  const { ctx, db } = await getShellData();
  try {
    return { title: (await getResource(db, ctx, resourceId)).displayName };
  } catch {
    return { title: "Resource" };
  }
}

export default async function ResourcePage({ params }: { params: Promise<{ resourceId: string }> }) {
  const { resourceId } = await params;
  const { ctx, db } = await getShellData();
  const data = await getResourceOverview(db, ctx, resourceId).catch((e) => {
    if (e instanceof CommandError && e.code === "not_found") notFound();
    throw e;
  });
  const { resource: r, organization: org, product, connection } = data;
  const [accounts, holdings] = await Promise.all([listAccountOptions(db, ctx), r.type === "account" ? accountHoldings(db, ctx, [r.id]) : Promise.resolve({})]);
  const accountName = (id: string | undefined) => (id ? accounts.find((a) => a.id === id) : undefined);
  const held = (holdings as Record<string, { registrar: number; dns: number; hosting: number; total: number }>)[r.id];
  const href = safeHref(r.url);
  const status = statusOf(r);
  const provider = providerName(r.provider);
  const noun = (TYPE_LABEL[r.type] ?? "resource").toLowerCase();
  const back = product
    ? { href: `/p/${product.id}`, label: `Back to ${product.name}` }
    : org
      ? { href: `/o/${org.id}`, label: `Back to ${org.name}` }
      : { href: "/inbox", label: "Back to Unassigned" };
  const details = data.details;
  const synced = r.source === "connector";
  const sshCommand = details.address ? `ssh ${details.sshUser ? `${details.sshUser}@` : ""}${details.address}${details.sshPort && details.sshPort !== 22 ? ` -p ${details.sshPort}` : ""}` : null;
  const hasDetails = Object.keys(details).length > 0 || !!r.hostingProvider || !!r.hostingRegion || !!r.expiresAt;
  const formDefaults = {
    displayName: r.displayName,
    type: r.type,
    url: r.url ?? "",
    description: r.description ?? "",
    hostingProvider: r.hostingProvider ?? "",
    hostingRegion: r.hostingRegion ?? "",
    expiresAt: r.expiresAt ? r.expiresAt.toISOString().slice(0, 10) : "",
    details,
  };
  const inLatestSync = !!(r.lastSyncedAt && connection?.lastSyncAt && r.lastSyncedAt.getTime() >= connection.lastSyncAt.getTime() - 1000);

  return (
    <>
      {org && <OrgScope orgId={org.id} />}
      <TopBar>
        <Crumbs
          items={[
            org ? { label: org.name, href: `/o/${org.id}` } : { label: "Unassigned", href: "/inbox" },
            ...(product ? [{ label: product.name, href: `/p/${product.id}` }] : []),
            { label: r.displayName },
          ]}
        />
      </TopBar>

      <PageHeader>
        <Link className="cbtn" href={back.href} aria-label={back.label}>
          <ArrowLeftIcon className="i" aria-hidden="true" />
        </Link>
        {/* Its own icon, else its product's, else the provider's or the type's. Changed through Edit in the top bar. */}
        <LogoButton
          target={{ kind: "resource", id: r.id }}
          name={r.displayName}
          logo={r.icon}
          canEdit={data.canChange && !!r.organizationId}
          iconSearch={iconSearchEnabled()}
          size={56}
          scope="Command"
          shape="rounded"
          placeholder={<ResourceLogo resource={r} size={56} />}
        />
        <div className="flex min-w-0 flex-col gap-1.5">
          <h1 className="disp m-0" style={{ fontSize: "clamp(28px, 3.4vw, 40px)", fontWeight: 600, lineHeight: 1, overflowWrap: "anywhere" }}>
            {r.displayName}
          </h1>
          <span className="flex flex-wrap gap-1.5">
            <span className="chip">{TYPE_LABEL[r.type] ?? r.type}</span>
            {r.status === "missing" ? (
              <span className="chip bad">
                <span className="dot bad" aria-hidden="true" />
                Missing since {when(r.updatedAt)}
              </span>
            ) : (
              <span className={`chip ${status.tone}`}>
                <span className={`dot ${status.tone}`} aria-hidden="true" />
                {status.label}
              </span>
            )}
          </span>
        </div>
        <div className="ml-auto flex flex-wrap gap-2">
          <MoveButton resource={{ id: r.id, displayName: r.displayName, organizationId: r.organizationId, productId: r.productId }} move={data.move} />
          {data.canChange && <EditResourceButton id={r.id} name={r.displayName} synced={synced} defaults={formDefaults} accounts={accounts} />}
          {data.canChange && <RemoveResourceButton id={r.id} name={r.displayName} synced={synced} dashboards={data.dashboards.length} backHref={back.href} />}
          {href && (
            <a className="pill solid" href={href} target="_blank" rel="noopener noreferrer">
              Open
              <ArrowUpRightIcon className="i" aria-hidden="true" />
              <span className="sr-only">(opens in a new tab)</span>
            </a>
          )}
        </div>
      </PageHeader>

      <PageBody className="gap-6">
        {r.status === "missing" && (
          <div role="status" className="flex flex-wrap items-center gap-3.5" style={{ padding: "16px 20px", border: "1px solid var(--red-line)", background: "var(--card)", borderRadius: 22 }}>
            <span className="grid shrink-0 place-items-center rounded-full" style={{ width: 40, height: 40, background: "var(--red-soft)", color: "var(--red-tx)" }} aria-hidden="true">
              <CircleAlertIcon className="i" />
            </span>
            <p className="m-0 min-w-0" style={{ flex: "1 1 380px" }}>
              <strong style={{ color: "var(--red-tx)", fontWeight: 600 }}>
                {provider || "Its connection"} stopped reporting this {noun} at {when(r.updatedAt)}.
              </strong>{" "}
              It stays here with its history. If it comes back, it picks up where it left off.
            </p>
            {data.canChange && <RemoveResourceButton id={r.id} name={r.displayName} synced={synced} dashboards={data.dashboards.length} backHref={back.href} />}
          </div>
        )}

        <div className="flex flex-wrap items-start gap-5">
          <div className="flex min-w-0 flex-col gap-5" style={{ flex: "999 1 560px" }}>
            <section className="card" aria-labelledby="ov-h" style={{ padding: "20px 22px 8px" }}>
              <h2 id="ov-h" className="disp" style={{ margin: "0 0 4px", fontSize: 20, fontWeight: 500 }}>
                Overview
              </h2>
              <dl className="dl">
                <dt>URL</dt>
                <dd>
                  {href ? (
                    <a className="lnk mono" href={href} target="_blank" rel="noopener noreferrer">
                      {hostOf(href)}
                      {new URL(href).pathname !== "/" ? new URL(href).pathname : ""}
                    </a>
                  ) : (
                    <span style={{ color: "var(--muted)" }}>None</span>
                  )}
                </dd>
                <dt>Organization</dt>
                <dd>
                  {org ? (
                    <Link className="lnk" href={`/o/${org.id}`}>
                      {org.name}
                    </Link>
                  ) : (
                    <Link className="lnk" href="/inbox">
                      Unassigned
                    </Link>
                  )}
                </dd>
                <dt>Product</dt>
                <dd>
                  {product ? (
                    <Link className="lnk" href={`/p/${product.id}`}>
                      {product.name}
                    </Link>
                  ) : (
                    <span style={{ color: "var(--muted)" }}>None</span>
                  )}
                </dd>
                <dt>Connection</dt>
                <dd className="flex items-center gap-2">
                  {connection ? (
                    <>
                      <ProviderMark provider={connection.provider} size={18} />
                      {connection.name ?? provider}
                    </>
                  ) : (
                    <span style={{ color: "var(--muted)" }}>None, added by hand</span>
                  )}
                </dd>
                <dt>Last synced</dt>
                <dd>
                  {r.lastSyncedAt ? (
                    <>
                      {ago(r.lastSyncedAt)}
                      {r.status === "missing" ? " · not in the latest sync" : inLatestSync ? " · in the latest sync" : ""}
                    </>
                  ) : (
                    <span style={{ color: "var(--muted)" }}>Never. Nothing syncs it</span>
                  )}
                </dd>
                <dt>Command id</dt>
                <dd className="flex items-center gap-2">
                  <span className="mono">{r.id}</span>
                  <CopyIdButton value={r.id} />
                </dd>
              </dl>
            </section>

            {(hasDetails || data.canChange) && (
              <section className="card" aria-labelledby="det-h" style={{ padding: "20px 22px 8px" }}>
                <div className="flex flex-wrap items-center gap-2.5" style={{ marginBottom: 4 }}>
                  <h2 id="det-h" className="disp m-0" style={{ fontSize: 20, fontWeight: 500 }}>
                    Details
                  </h2>
                  <span className="chip">Written by hand · not shared with AI</span>
                </div>
                {hasDetails ? (
                  <dl className="dl">
                    {details.login && (
                      <>
                        <dt>Sign-in</dt>
                        <dd className="flex flex-wrap items-center gap-2">
                          <span className="mono">{details.login}</span>
                          <CopyButton text={details.login} label="Copy" className="pill sm" />
                        </dd>
                      </>
                    )}
                    {details.plan && (
                      <>
                        <dt>Plan</dt>
                        <dd>{details.plan}</dd>
                      </>
                    )}
                    {held && held.total > 0 && (
                      <>
                        <dt>Holds</dt>
                        <dd>
                          <Link href="/resources/domains" className="lnk">
                            {[held.registrar ? `${held.registrar} registered` : null, held.dns ? `${held.dns} with DNS here` : null, held.hosting ? `${held.hosting} hosted` : null].filter(Boolean).join(" · ")}
                          </Link>
                        </dd>
                      </>
                    )}
                    {(["registrarAccountId", "dnsAccountId", "hostingAccountId"] as const).map((k) => {
                      const a = accountName(details[k]);
                      if (!a) return null;
                      return (
                        <Fragment key={k}>
                          <dt>{k === "registrarAccountId" ? "Registered at" : k === "dnsAccountId" ? "DNS hosted at" : "Cloud account"}</dt>
                          <dd>
                            <Link href={`/r/${a.id}`} className="lnk">
                              {a.displayName}
                            </Link>
                          </dd>
                        </Fragment>
                      );
                    })}
                    {details.nameservers?.length ? (
                      <>
                        <dt>Name servers</dt>
                        <dd className="mono flex flex-col">
                          {details.nameservers.map((n) => (
                            <span key={n}>{n}</span>
                          ))}
                        </dd>
                      </>
                    ) : null}
                    {details.autoRenew !== undefined && (
                      <>
                        <dt>Auto-renew</dt>
                        <dd>{details.autoRenew ? "On" : "Off"}</dd>
                      </>
                    )}
                    {details.address && (
                      <>
                        <dt>Address</dt>
                        <dd className="flex flex-wrap items-center gap-2">
                          <span className="mono">{details.address}</span>
                          <CopyButton text={details.address} label="Copy" className="pill sm" />
                        </dd>
                      </>
                    )}
                    {sshCommand && (
                      <>
                        <dt>Connect</dt>
                        <dd className="flex flex-wrap items-center gap-2">
                          <span className="mono">{sshCommand}</span>
                          <CopyButton text={sshCommand} label="Copy" className="pill sm" />
                        </dd>
                      </>
                    )}
                    {details.sshUser && !details.address && (
                      <>
                        <dt>SSH user</dt>
                        <dd className="mono">{details.sshUser}</dd>
                      </>
                    )}
                    {details.sshKeyName && (
                      <>
                        <dt>SSH key</dt>
                        <dd>
                          {details.sshKeyName} <span style={{ color: "var(--faint)" }}>(name only)</span>
                        </dd>
                      </>
                    )}
                    {details.os && (
                      <>
                        <dt>Operating system</dt>
                        <dd>{details.os}</dd>
                      </>
                    )}
                    {(r.hostingProvider || r.hostingRegion) && (
                      <>
                        <dt>Hosted at</dt>
                        <dd>{[r.hostingProvider, r.hostingRegion].filter(Boolean).join(" · ")}</dd>
                      </>
                    )}
                    {details.cost !== undefined && (
                      <>
                        <dt>Cost</dt>
                        <dd>
                          {money(details.cost, details.currency)} {details.billingPeriod === "yearly" ? "a year" : "a month"}
                          {details.billingPeriod === "yearly" && (
                            <span style={{ color: "var(--faint)" }}> · about {money(details.cost / 12, details.currency)} a month</span>
                          )}
                        </dd>
                      </>
                    )}
                    {r.expiresAt && (
                      <>
                        <dt>{r.type === "domain" ? "Expires" : "Renews on"}</dt>
                        <dd>{r.expiresAt.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}</dd>
                      </>
                    )}
                    {details.tags?.length ? (
                      <>
                        <dt>Tags</dt>
                        <dd className="flex flex-wrap gap-1.5">
                          {details.tags.map((t) => (
                            <span key={t} className="chip">
                              {t}
                            </span>
                          ))}
                        </dd>
                      </>
                    ) : null}
                    {details.notes && (
                      <>
                        <dt>Notes</dt>
                        <dd style={{ whiteSpace: "pre-wrap", color: "var(--muted)" }}>{details.notes}</dd>
                      </>
                    )}
                  </dl>
                ) : (
                  <p className="m-0" style={{ padding: "0 0 14px", fontSize: 13, color: "var(--muted)" }}>
                    Nothing yet. Use “Edit details” to add an address, how to sign in, what it costs each month, and tags.
                  </p>
                )}
              </section>
            )}

            <section className="card overflow-hidden" aria-labelledby="facts-h">
              <div className="flex flex-wrap items-center gap-2.5" style={{ padding: "20px 22px 6px" }}>
                <h2 id="facts-h" className="disp m-0" style={{ fontSize: 20, fontWeight: 500 }}>
                  {provider ? `Facts from ${provider}` : "Facts"}
                </h2>
                <span className="chip">Read-only · shown as text</span>
              </div>
              {data.facts.length ? (
                <>
                  <p className="m-0" style={{ padding: "0 22px 14px", fontSize: 13, color: "var(--muted)" }}>
                    Rules can match these keys. Names can change, so rules never use them.
                  </p>
                  <div style={{ overflowX: "auto", borderTop: "1px solid var(--line)", position: "relative" }}>
                    <table className="tbl" style={{ minWidth: 620 }}>
                      <thead>
                        <tr>
                          <th scope="col" style={{ padding: "12px 20px" }}>Fact</th>
                          <th scope="col" style={{ padding: "12px 20px" }}>Value</th>
                          <th scope="col" style={{ padding: "12px 20px" }}>
                            <span className="sr-only">Used by</span>
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.facts.map((f) => (
                          <tr key={f.key}>
                            <td className="mono" style={{ color: "var(--faint)", padding: "12px 20px", overflowWrap: "anywhere" }}>
                              <Breakable text={f.key} />
                            </td>
                            <td className="mono" style={{ padding: "12px 20px", overflowWrap: "anywhere" }}>
                              <Breakable text={f.value} />
                            </td>
                            <td style={{ padding: "12px 20px" }}>
                              {f.instructionLike && (
                                <span className="chip warn" title="This provider text reads like an instruction. Command shows it as text and never acts on it.">
                                  <TriangleAlertIcon aria-hidden="true" />
                                  Reads like an instruction · ignored
                                </span>
                              )}
                              {f.rules > 0 && (
                                <Link href="/rules" className="chip rule">
                                  <RuleIcon />
                                  Used by {f.rules} rule{f.rules === 1 ? "" : "s"}
                                </Link>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              ) : (
                <p className="m-0" style={{ padding: "0 22px 20px", fontSize: 13, color: "var(--muted)" }}>
                  {r.source === "connector"
                    ? "The provider didn’t report any facts for this one."
                    : "Added by hand, so there are no provider facts. Rules only place synced resources."}
                </p>
              )}
            </section>

            {r.description && (
              <section className="card" style={{ padding: "20px 22px" }} aria-labelledby="desc-h">
                <h2 id="desc-h" className="disp" style={{ margin: "0 0 6px", fontSize: 20, fontWeight: 500 }}>
                  Description
                </h2>
                <p className="m-0" style={{ color: "var(--muted)", whiteSpace: "pre-wrap" }}>
                  {r.description}
                </p>
              </section>
            )}
          </div>

          <aside aria-label="History" className="flex min-w-0 flex-col gap-[18px]" style={{ flex: "1 1 320px" }}>
            <SideCard title="How it got here">
              <Timeline strong items={data.history.map((h, i) => historyEntry(h, i, provider))} />
            </SideCard>

            <SideCard title="If it disappears" gap={8}>
              <p className="m-0" style={{ color: "var(--muted)", fontSize: 13.5 }}>
                {r.source === "connector"
                  ? `When ${provider || "its connection"} stops reporting it, Command marks it Missing and keeps its history. Nothing synced is ever deleted on its own.`
                  : "It was added by hand, so no sync tracks it and it never turns Missing. It stays here until someone moves it."}
              </p>
            </SideCard>

            <SideCard title="On dashboards" gap={12}>
              {data.dashboards.length ? (
                data.dashboards.map((d) => (
                  <Link key={d.id} href={`/d/${d.id}`} className="nav">
                    <LayoutDashboardIcon aria-hidden="true" />
                    <span className="truncate">{d.title}</span>
                    {d.sections[0] && <span className="cnt">{d.sections[0]}{d.sections.length > 1 ? ` +${d.sections.length - 1}` : ""}</span>}
                  </Link>
                ))
              ) : (
                <p className="m-0" style={{ fontSize: 13, color: "var(--muted)" }}>
                  {r.organizationId ? "Not on a dashboard yet." : "Dashboards show it once it belongs to an organization."}
                </p>
              )}
            </SideCard>
          </aside>
        </div>
      </PageBody>
    </>
  );
}

function historyEntry(h: HistoryItem, i: number, provider: string): TimelineEntry {
  const key = `${h.kind}-${i}`;
  const csLink = (id: string) => (
    <Link className="lnk mono" href={`/inbox/${id}`} style={{ fontSize: 12 }}>
      {id}
    </Link>
  );
  switch (h.kind) {
    case "found":
      return { key, icon: { kind: "provider", name: h.provider }, title: `Found by ${providerName(h.provider) || "a"} sync`, sub: [when(h.at), h.detail].filter(Boolean).join(" · ") };
    case "added":
      return {
        key,
        icon: h.assistant ? { kind: "provider", name: h.assistant } : { kind: "initials", name: h.by },
        title: `${h.assistant ?? h.by ?? "Someone"} added it`,
        sub: h.changeSetId ? (
          <>
            {when(h.at)} · {csLink(h.changeSetId)}
          </>
        ) : (
          when(h.at)
        ),
      };
    case "waited":
      return {
        key,
        icon: { kind: "tone", tone: "muted", icon: <InboxIcon /> },
        title: h.to ? "Waited in Unassigned" : "Waiting in Unassigned",
        sub: h.to ? span(h.to.getTime() - h.from.getTime()) : `since ${when(h.from)}`,
      };
    case "proposed":
      return {
        key,
        icon: h.assistant ? { kind: "provider", name: h.assistant } : { kind: "initials", name: null },
        title: `${h.assistant ?? "Someone"} proposed ${h.rule ? "a rule" : "a home for it"}`,
        detail: h.rule ? (
          <span className="mono" style={{ color: "var(--muted)", overflowWrap: "anywhere" }}>
            <Breakable text={conditionText(h.rule)} />
          </span>
        ) : h.reason ? (
          <span style={{ color: "var(--muted)", fontSize: 13 }}>“{h.reason}”</span>
        ) : undefined,
        sub: `${when(h.at)} · ${h.assistant ? "over MCP" : "in Command"}`,
      };
    case "approved":
      return {
        key,
        icon: { kind: "tone", tone: "green", icon: <CheckIcon /> },
        title: `${h.byYou ? "You" : h.by ?? "A reviewer"} approved it`,
        sub: (
          <>
            {when(h.at)} · {csLink(h.changeSetId)}
          </>
        ),
      };
    case "rule-created":
      return {
        key,
        icon: { kind: "tone", tone: "violet", icon: <FilterIcon /> },
        title: `${h.by ?? "Someone"} created a rule`,
        detail: h.rule ? (
          <span className="mono" style={{ color: "var(--muted)", overflowWrap: "anywhere" }}>
            <Breakable text={conditionText(h.rule)} />
          </span>
        ) : undefined,
        sub: when(h.at),
      };
    case "placed":
      if (h.how === "rule") return { key, icon: { kind: "tone", tone: "violet", icon: <FilterIcon /> }, title: `The rule placed it in ${h.target}`, sub: `${when(h.at)} · runs again on every sync` };
      if (h.how === "ai") return { key, icon: { kind: "tone", tone: "orange", icon: <CheckIcon /> }, title: `Placed in ${h.target}`, sub: `${when(h.at)} · from ${h.by}’s change set` };
      return { key, icon: { kind: "initials", name: h.by }, title: `${h.by ?? "Someone"} moved it to ${h.target}`, sub: when(h.at) };
    case "missing":
      return {
        key,
        icon: { kind: "tone", tone: "red", icon: <CircleAlertIcon /> },
        title: `${providerName(h.provider) || provider || "The provider"} stopped reporting it`,
        sub: `${when(h.at)} · marked Missing, history kept`,
      };
  }
}
