"use client";
/**
 * Click a logo to change it: upload an image or pick one from the
 * dashboard-icons catalog. Shown only to people allowed to change it
 * (core decides; this component just hides the affordance otherwise).
 */
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { SearchIcon, UploadIcon } from "lucide-react";
import { toast } from "sonner";
import type { LogoTarget } from "@command/core";
import { applyIconLogoAction, removeLogoAction, searchIconsAction, uploadLogoAction } from "@/app/actions";
import { EntityLogo, monogram } from "@/components/logo";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

type Hit = { name: string; previewUrl: string };
type Staged = { kind: "file"; file: File; url: string } | { kind: "icon"; name: string; url: string } | { kind: "remove" } | null;

const ACCEPT = "image/svg+xml,image/png,image/webp,image/jpeg";

function Preview({ name, staged, logo, size, shape = "circle" }: { name: string; staged: Staged; logo: string | null; size: number; shape?: "circle" | "rounded" }) {
  const url = staged && staged.kind !== "remove" ? staged.url : null;
  if (url) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={url} alt="" className={cn("shrink-0 bg-white object-contain p-[10%]", shape === "circle" ? "rounded-full" : "rounded-[28%]")} style={{ width: size, height: size }} />
    );
  }
  return <EntityLogo name={name} logo={staged?.kind === "remove" ? null : logo} size={size} shape={shape} />;
}

export function LogoButton({
  target,
  name,
  logo,
  size = 56,
  canEdit,
  iconSearch = true,
}: {
  target: LogoTarget;
  name: string;
  logo: string | null;
  size?: number;
  canEdit: boolean;
  iconSearch?: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [staged, setStaged] = useState<Staged>(null);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<Hit[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [saving, start] = useTransition();
  const fileInput = useRef<HTMLInputElement>(null);

  // Search as you type, a beat after the last keystroke.
  useEffect(() => {
    if (!open || !iconSearch) return;
    const q = query.trim();
    if (q.length < 2) return void setHits([]);
    setSearching(true);
    setSearchError(null);
    const t = setTimeout(async () => {
      const res = await searchIconsAction(q);
      setSearching(false);
      if (res.ok) setHits(res.data ?? []);
      else setSearchError("Couldn't reach dashboard-icons. Upload a file instead, or try again.");
    }, 250);
    return () => clearTimeout(t);
  }, [query, open, iconSearch]);

  useEffect(() => {
    if (!open) {
      setStaged((s) => {
        if (s?.kind === "file") URL.revokeObjectURL(s.url);
        return null;
      });
      setQuery("");
      setHits([]);
    }
  }, [open]);

  const pickFile = (file: File | undefined) => {
    if (!file) return;
    if (file.size > 1_000_000) return void toast.error("Logos can be up to 1 MB.");
    if (!ACCEPT.split(",").includes(file.type)) return void toast.error("Use an SVG, PNG, WebP or JPEG image.");
    setStaged((s) => {
      if (s?.kind === "file") URL.revokeObjectURL(s.url);
      return { kind: "file", file, url: URL.createObjectURL(file) };
    });
  };

  const save = () =>
    start(async () => {
      if (!staged) return setOpen(false);
      const res =
        staged.kind === "file"
          ? await uploadLogoAction(target, (() => { const f = new FormData(); f.set("file", staged.file); return f; })())
          : staged.kind === "icon"
            ? await applyIconLogoAction(target, staged.name)
            : await removeLogoAction(target);
      if (!res.ok) return void toast.error(res.error);
      toast.success(staged.kind === "remove" ? "Logo removed" : "Logo saved");
      setOpen(false);
      router.refresh();
    });

  const badgeSize = Math.max(18, Math.round(size * 0.4));
  if (!canEdit) return <EntityLogo name={name} logo={logo} size={size} />;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={`Change the ${name} logo`}
        className="group/logo relative shrink-0 rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
      >
        <EntityLogo name={name} logo={logo} size={size} />
        <span
          aria-hidden="true"
          className="absolute -bottom-0.5 -right-0.5 grid place-items-center rounded-full border-2 border-background bg-foreground text-background transition-colors group-hover/logo:bg-brand group-hover/logo:text-white"
          style={{ width: badgeSize, height: badgeSize }}
        >
          <UploadIcon style={{ width: badgeSize * 0.5, height: badgeSize * 0.5 }} />
        </span>
      </button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Logo for {name}</DialogTitle>
            <DialogDescription>Shown in the sidebar, on dashboards and on {target.kind === "organization" ? "the organization's" : "the product's"} page.</DialogDescription>
          </DialogHeader>

          <div className="flex flex-wrap items-end gap-6 rounded-xl bg-muted/50 p-4">
            {[
              { size: 56, label: "Header" },
              { size: 32, label: "Sidebar" },
              { size: 18, label: "Small", shape: "rounded" as const },
            ].map((p) => (
              <div key={p.label} className="flex flex-col items-center gap-1.5">
                <Preview name={name} staged={staged} logo={logo} size={p.size} shape={p.shape} />
                <span className="text-xs text-muted-foreground">{p.label}</span>
              </div>
            ))}
            <p className="ml-auto max-w-44 text-right text-xs text-muted-foreground">
              {staged?.kind === "file" ? staged.file.name : staged?.kind === "icon" ? `dashboard-icons: ${staged.name}` : logo ? "Current logo" : `No logo yet: showing “${monogram(name)}”`}
            </p>
          </div>

          <label
            onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => { e.preventDefault(); setDragging(false); pickFile(e.dataTransfer.files[0]); }}
            className={cn("flex cursor-pointer flex-col items-center gap-2 rounded-xl border-2 border-dashed p-6 text-center transition-colors hover:border-foreground/30", dragging && "border-brand bg-brand-soft/40")}
          >
            <span className="grid size-10 place-items-center rounded-xl bg-orange-soft text-orange"><UploadIcon className="size-5" /></span>
            <span className="text-sm font-medium">Drop an image here, or <span className="text-brand underline">browse</span></span>
            <span className="text-xs text-muted-foreground">SVG, PNG, WebP or JPEG · square works best · up to 1 MB</span>
            <input ref={fileInput} type="file" accept={ACCEPT} className="sr-only" onChange={(e) => pickFile(e.target.files?.[0])} />
          </label>

          {iconSearch && (
            <div className="grid gap-2">
              <label className="relative block">
                <span className="sr-only">Search dashboard-icons</span>
                <SearchIcon className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Or search dashboard-icons: n8n, cloudflare, wordpress…"
                  className="h-10 w-full rounded-lg border bg-background pl-9 pr-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
              </label>
              {query.trim().length >= 2 && (
                <div className="flex max-h-36 flex-wrap gap-2 overflow-auto">
                  {hits.map((h) => (
                    <button
                      key={h.name}
                      type="button"
                      onClick={() => setStaged({ kind: "icon", name: h.name, url: h.previewUrl })}
                      aria-pressed={staged?.kind === "icon" && staged.name === h.name}
                      className="flex items-center gap-2 rounded-full border py-1 pl-1 pr-3 text-xs hover:border-foreground/30 aria-pressed:border-brand aria-pressed:bg-brand-soft/50"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={h.previewUrl} alt="" className="size-6 rounded-full bg-white object-contain p-0.5" loading="lazy" />
                      {h.name}
                    </button>
                  ))}
                  {searchError && <p className="text-xs text-destructive">{searchError}</p>}
                  {!searching && !searchError && hits.length === 0 && <p className="text-xs text-muted-foreground">No icons match “{query.trim()}”.</p>}
                  {searching && hits.length === 0 && <p className="text-xs text-muted-foreground">Searching…</p>}
                </div>
              )}
            </div>
          )}

          <DialogFooter className="items-center gap-2 sm:justify-between">
            {logo ? (
              <Button variant="ghost" className="text-destructive" onClick={() => setStaged({ kind: "remove" })} disabled={saving}>Remove logo</Button>
            ) : (
              <span className="text-xs text-muted-foreground">{target.kind === "organization" ? "Owners and admins can change this." : "Editors can change this."}</span>
            )}
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => setOpen(false)} disabled={saving}>Cancel</Button>
              <Button onClick={save} disabled={saving || !staged}>{saving ? "Saving…" : staged?.kind === "remove" ? "Remove" : "Save logo"}</Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

