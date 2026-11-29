"use client";
/**
 * Share a dashboard: read-only links and embeds. A new link is shown once
 * (only its hash is stored); existing links can be revoked at any time.
 * Financial data is left out unless the link includes it, and shared meetings
 * never carry their links, places, notes or attendees.
 */
import { useEffect, useState, useTransition } from "react";
import { CopyIcon, LinkIcon, Share2Icon, Trash2Icon } from "lucide-react";
import { toast } from "sonner";
import type { DashboardShareView } from "@command/core";
import { createShareAction, listSharesAction, revokeShareAction } from "@/app/integration-actions";
import { Chip, ago } from "@/components/cmd/primitives";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

const EXPIRY = [
  ["7", "7 days"],
  ["30", "30 days"],
  ["90", "90 days"],
  ["365", "1 year"],
  ["never", "Until revoked"],
] as const;

function CopyField({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid gap-1.5">
      <Label>{label}</Label>
      <div className="flex gap-2">
        <input readOnly value={value} className="inp mono min-w-0 flex-1" style={{ height: 38, fontSize: 12 }} onFocus={(e) => e.currentTarget.select()} />
        <button
          type="button"
          className="pill"
          onClick={() => navigator.clipboard.writeText(value).then(() => toast.success("Copied"), () => toast.error("Couldn't copy. Select the text and copy it."))}
        >
          <CopyIcon aria-hidden="true" />
          Copy
        </button>
      </div>
    </div>
  );
}

export function ShareButton({ dashboardId, canShareFinancial }: { dashboardId: string; canShareFinancial: boolean }) {
  const [open, setOpen] = useState(false);
  const [shares, setShares] = useState<DashboardShareView[] | null>(null);
  const [label, setLabel] = useState("");
  const [expiry, setExpiry] = useState<string>("30");
  const [financial, setFinancial] = useState(false);
  const [embed, setEmbed] = useState(false);
  const [created, setCreated] = useState<{ url: string; embedUrl: string | null } | null>(null);
  const [busy, start] = useTransition();

  const load = () =>
    start(async () => {
      const r = await listSharesAction(dashboardId);
      if (r.ok) setShares(r.data ?? []);
      else toast.error(r.error);
    });
  useEffect(() => {
    if (open) load();
    else setCreated(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const create = () =>
    start(async () => {
      const r = await createShareAction({
        dashboardId,
        label: label.trim() || undefined,
        allowEmbed: embed,
        includeFinancial: financial,
        expiresInDays: expiry === "never" ? undefined : (Number(expiry) as 7 | 30 | 90 | 365),
      });
      if (!r.ok) return void toast.error(r.error);
      setCreated({ url: r.data!.url, embedUrl: r.data!.embedUrl });
      setLabel("");
      const list = await listSharesAction(dashboardId);
      if (list.ok) setShares(list.data ?? []);
    });

  const revoke = (id: string) =>
    start(async () => {
      const r = await revokeShareAction(id);
      if (!r.ok) return void toast.error(r.error);
      toast.success("Link revoked. It stopped working.");
      const list = await listSharesAction(dashboardId);
      if (list.ok) setShares(list.data ?? []);
    });

  const active = (shares ?? []).filter((s) => s.status === "active");
  return (
    <>
      <button type="button" className="cbtn" style={{ width: 38, height: 38 }} onClick={() => setOpen(true)} aria-label="Share" title="Share">
        <Share2Icon className="i" aria-hidden="true" />
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-[560px]">
          <DialogHeader>
            <DialogTitle>Share this dashboard</DialogTitle>
          </DialogHeader>
          <div className="grid gap-4">
            <p className="m-0 text-[13px]" style={{ color: "var(--muted)" }}>
              Anyone with a link sees this dashboard read-only, as it is now and as it changes, without signing in. Meetings show times and titles only; links, places, notes and attendees are never shared.
            </p>
            {created ? (
              <div className="grid gap-3 rounded-[16px] p-3" style={{ background: "var(--green-soft)" }}>
                <p className="m-0 text-[13px] font-medium" style={{ color: "var(--green-tx)" }}>Link created. Copy it now: it won’t be shown again.</p>
                <CopyField label="Link" value={created.url} />
                {created.embedUrl && (
                  <CopyField label="Embed code" value={`<iframe src="${created.embedUrl}" width="100%" height="800" style="border:0" loading="lazy" referrerpolicy="no-referrer"></iframe>`} />
                )}
                {created.embedUrl && (
                  <p className="m-0 text-[12px]" style={{ color: "var(--muted)" }}>Embeds load only on sites listed in COMMAND_EMBED_ORIGINS on the server.</p>
                )}
              </div>
            ) : (
              <div className="grid gap-3">
                <div className="grid gap-1.5">
                  <Label htmlFor="share-label">Name (optional)</Label>
                  <input id="share-label" className="inp" value={label} maxLength={80} placeholder="For example, Investors or Office TV" onChange={(e) => setLabel(e.target.value)} />
                </div>
                <div className="grid gap-1.5">
                  <Label>Works for</Label>
                  <Select value={expiry} onValueChange={setExpiry}>
                    <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                    <SelectContent>{EXPIRY.map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <label className="flex items-start gap-2 text-sm">
                  <input type="checkbox" className="mt-0.5" checked={embed} onChange={(e) => setEmbed(e.target.checked)} style={{ accentColor: "var(--orange)" }} />
                  <span>Allow embedding in other sites <span style={{ color: "var(--faint)" }}>(only sites the server allows)</span></span>
                </label>
                {canShareFinancial && (
                  <label className="flex items-start gap-2 text-sm">
                    <input type="checkbox" className="mt-0.5" checked={financial} onChange={(e) => setFinancial(e.target.checked)} style={{ accentColor: "var(--orange)" }} />
                    <span>Include financial data <span style={{ color: "var(--faint)" }}>(revenue, MRR, costs and payments; left out otherwise)</span></span>
                  </label>
                )}
              </div>
            )}

            <div className="grid gap-2">
              <span className="lbl">Active links{shares ? ` · ${active.length}` : ""}</span>
              {shares === null ? (
                <p className="m-0 text-[13px]" style={{ color: "var(--faint)" }}>Loading…</p>
              ) : active.length === 0 ? (
                <p className="m-0 text-[13px]" style={{ color: "var(--faint)" }}>No links yet.</p>
              ) : (
                <ul className="m-0 flex max-h-56 list-none flex-col gap-2 overflow-auto p-0">
                  {active.map((s) => (
                    <li key={s.id} className="flex min-w-0 items-center gap-2.5 rounded-[14px] px-3 py-2" style={{ background: "var(--card2)" }}>
                      <LinkIcon className="i flex-none" style={{ width: 15, height: 15, color: "var(--muted)" }} aria-hidden="true" />
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="truncate text-[13.5px] font-medium">{s.label ?? "Share link"}</span>
                        <span className="truncate text-[12px]" style={{ color: "var(--faint)" }} suppressHydrationWarning>
                          {s.createdBy ? `By ${s.createdBy} · ` : ""}
                          {s.expiresAt ? `until ${new Date(s.expiresAt).toLocaleDateString()}` : "until revoked"}
                          {s.lastViewedAt ? ` · viewed ${ago(s.lastViewedAt)}` : " · not opened yet"}
                        </span>
                      </span>
                      {s.allowEmbed && <Chip size="xs">Embed</Chip>}
                      {s.includeFinancial && <Chip size="xs" tone="warn">Financial</Chip>}
                      <button type="button" className="cbtn" style={{ width: 32, height: 32 }} onClick={() => revoke(s.id)} disabled={busy} aria-label={`Revoke ${s.label ?? "share link"}`} title="Revoke">
                        <Trash2Icon className="i" style={{ width: 15, height: 15 }} aria-hidden="true" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
          <DialogFooter>
            {created ? (
              <button type="button" className="pill" onClick={() => setCreated(null)}>Make another link</button>
            ) : (
              <button type="button" className="pill solid" onClick={create} disabled={busy}>
                <LinkIcon aria-hidden="true" />
                {busy ? "Working…" : "Create link"}
              </button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
