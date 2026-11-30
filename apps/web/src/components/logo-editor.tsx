"use client";
/**
 * Click a logo to change it (design: the round logo with an upload badge).
 * The dialog previews the logo at the three sizes it's shown at, takes an
 * uploaded image or an icon from the chosen catalogs (dashboard-icons,
 * selfh.st, LobeHub, Simple Icons), and saves
 * through the logo actions (core checks who may change it; this component
 * only hides the affordance from people who can't).
 */
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { PencilIcon, SearchIcon, UploadIcon, XIcon } from "lucide-react";
import { toast } from "sonner";
import type { LogoTarget } from "@command/core";
import { applyIconLogoAction, removeLogoAction, searchIconsAction, uploadLogoAction } from "@/app/actions";
import { IconSourceChips, sourceLabel, useIconSources } from "@/components/icon-sources";
import { EntityLogo, monogram } from "@/components/logo";
import { useCustomize } from "@/components/shell/customize";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

type Hit = { ref: string; source: string; name: string; title: string; previewUrl: string };
type Staged = { kind: "file"; file: File; url: string } | { kind: "icon"; name: string; url: string } | { kind: "remove" } | null;

const ACCEPT = "image/svg+xml,image/png,image/webp,image/jpeg";

function Preview({ name, staged, logo, size, radius }: { name: string; staged: Staged; logo: string | null; size: number; radius?: number }) {
  const url = staged && staged.kind !== "remove" ? staged.url : null;
  if (url) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={url} alt="" className="shrink-0 bg-white object-contain p-[10%]" style={{ width: size, height: size, borderRadius: radius ?? "50%" }} />
    );
  }
  return <EntityLogo name={name} logo={staged?.kind === "remove" ? null : logo} size={size} shape={radius ? "rounded" : "circle"} />;
}

export function LogoButton({
  target,
  name,
  logo,
  size = 56,
  canEdit,
  iconSearch = true,
  scope,
  placeholder,
  shape = "circle",
}: {
  target: LogoTarget;
  name: string;
  logo: string | null;
  size?: number;
  canEdit: boolean;
  iconSearch?: boolean;
  /** Where the logo shows, for "Your logo replaces it everywhere in weDevs". Defaults to the name. */
  scope?: string;
  /** Shown instead of the monogram when there is no logo yet (a resource shows its type icon). */
  placeholder?: React.ReactNode;
  /** Resources use a rounded square; organizations and products a circle. */
  shape?: "circle" | "rounded";
}) {
  const router = useRouter();
  // Logos only become clickable after "Edit logos and icons" in the top bar's Edit menu.
  const { icons: changing } = useCustomize();
  const [open, setOpen] = useState(false);
  const [staged, setStaged] = useState<Staged>(null);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<Hit[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [sources, setSources] = useIconSources();
  const [dragging, setDragging] = useState(false);
  const [saving, start] = useTransition();
  const fileInput = useRef<HTMLInputElement>(null);
  // With nothing typed, suggest icons for the name itself.
  const effective = (query.trim() || name).trim();

  useEffect(() => {
    if (!open || !iconSearch) return;
    if (effective.length < 2) return void setHits([]);
    setSearching(true);
    setSearchError(null);
    let live = true;
    const t = setTimeout(async () => {
      const res = await searchIconsAction(effective, sources);
      if (!live) return;
      setSearching(false);
      if (res.ok) setHits((res.data ?? []).slice(0, 24));
      else setSearchError("Couldn't reach the icon catalogs. Upload a file instead, or try again.");
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [effective, open, iconSearch, sources]);

  useEffect(() => {
    if (!open) {
      setStaged((s) => {
        if (s?.kind === "file") URL.revokeObjectURL(s.url);
        return null;
      });
      setQuery("");
      setHits([]);
      setSearchError(null);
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

  const radius = shape === "circle" ? "50%" : Math.round(size * 0.3);
  const face = !logo && placeholder ? placeholder : shape === "rounded" && logo ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={logo} alt="" width={size} height={size} className="shrink-0 object-contain" style={{ width: size, height: size, borderRadius: radius, background: "var(--card2)" }} />
  ) : (
    <EntityLogo name={name} logo={logo} size={size} />
  );
  if (!canEdit || !changing) return face;
  const where = scope ?? name;
  const note =
    staged?.kind === "file"
      ? staged.file.name
      : staged?.kind === "icon"
        ? `dashboard-icons: ${staged.name}`
        : staged?.kind === "remove"
          ? `Back to “${monogram(name)}” everywhere in ${where}.`
          : logo
            ? `Your logo shows everywhere in ${where}.`
            : `Today it’s the first letter. Your logo replaces it everywhere in ${where}.`;

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} aria-label={`Edit the ${name} logo`} className="logo-edit no-drag" style={{ width: size, height: size, borderRadius: radius }}>
        {face}
        <span className="ov" aria-hidden="true" style={{ borderRadius: radius, fontSize: size >= 48 ? 12 : 10 }}>
          <PencilIcon style={{ width: size >= 48 ? 16 : 12, height: size >= 48 ? 16 : 12 }} />
          {size >= 40 && "Edit"}
        </span>
      </button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          showCloseButton={false}
          className="max-h-[calc(100dvh-2rem)] gap-5 overflow-y-auto border bg-[var(--card)] text-[var(--text)] ring-0 sm:max-w-[540px]"
          style={{ borderRadius: 26, padding: 26, borderColor: "var(--line2)", boxShadow: "0 30px 80px rgba(0,0,0,.45)", fontSize: 14 }}
        >
          <div className="flex items-center gap-3">
            <DialogTitle className="disp m-0 flex-1" style={{ fontSize: 22, fontWeight: 500 }}>Logo for {name}</DialogTitle>
            <DialogClose className="cbtn" aria-label="Close" style={{ width: 38, height: 38 }}>
              <XIcon className="i" aria-hidden="true" />
            </DialogClose>
          </div>
          <DialogDescription className="sr-only">Upload an image or pick an icon. It replaces the letter in the header, the sidebar and the browser tab.</DialogDescription>

          <div className="flex flex-wrap items-end gap-[22px]" style={{ padding: "18px 20px", borderRadius: 18, background: "var(--page)" }}>
            {[
              { size: 56, label: "Header" },
              { size: 34, label: "Sidebar" },
              { size: 18, label: "Browser tab", radius: 5 },
            ].map((p) => (
              <div key={p.label} className="flex flex-col items-center gap-2">
                <Preview name={name} staged={staged} logo={logo} size={p.size} radius={p.radius} />
                <span className="lbl">{p.label}</span>
              </div>
            ))}
            <span className="ml-auto max-w-[190px] text-right" style={{ fontSize: 12.5, color: "var(--faint)" }}>{note}</span>
          </div>

          <label
            onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => { e.preventDefault(); setDragging(false); pickFile(e.dataTransfer.files[0]); }}
            className="flex cursor-pointer flex-col items-center gap-2 text-center focus-within:outline-2 focus-within:outline-[var(--orange)]"
            style={{ padding: 26, borderRadius: 18, border: `1.5px dashed ${dragging ? "var(--orange)" : "var(--line2)"}`, background: dragging ? "var(--orange-soft)" : undefined }}
          >
            <span className="grid place-items-center" style={{ width: 46, height: 46, borderRadius: 14, background: "var(--orange-soft)", color: "var(--orange-tx)" }}>
              <UploadIcon className="i" aria-hidden="true" />
            </span>
            <span style={{ fontWeight: 500 }}>Drop an image here, or <span style={{ color: "var(--orange-tx)" }}>browse</span></span>
            <span style={{ fontSize: 12.5, color: "var(--faint)" }}>SVG, PNG, WebP or JPEG · square works best · up to 1 MB</span>
            <input ref={fileInput} type="file" accept={ACCEPT} className="sr-only" onChange={(e) => pickFile(e.target.files?.[0])} />
          </label>

          {iconSearch && (
            <div className="flex flex-col gap-2.5">
              <span className="lbl">Or use an icon from</span>
              <IconSourceChips value={sources} onChange={setSources} />
              <label className="flex items-center gap-2.5" style={{ minHeight: 46, padding: "0 14px", borderRadius: 14, border: "1px solid var(--line2)", background: "var(--page)", color: "var(--faint)" }}>
                <SearchIcon className="i" aria-hidden="true" />
                <span className="sr-only">Search icons</span>
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search app and service icons"
                  className="min-w-0 flex-1 border-0 bg-transparent outline-none"
                  style={{ font: "inherit", color: "var(--text)" }}
                />
              </label>
              <div className="flex max-h-[176px] flex-wrap gap-2 overflow-auto" aria-live="polite">
                {hits.map((h) => (
                  <button
                    key={h.ref}
                    type="button"
                    title={`${h.title} · ${sourceLabel(h.source)}`}
                    onClick={() => setStaged({ kind: "icon", name: h.ref, url: h.previewUrl })}
                    aria-pressed={staged?.kind === "icon" && staged.name === h.ref}
                    className="pill"
                    style={{ minHeight: 38, padding: "0 12px 0 6px" }}
                  >
                    <span className="grid place-items-center rounded-full bg-white" style={{ width: 26, height: 26 }}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={h.previewUrl} alt="" className="logo" style={{ width: 16, height: 16 }} loading="lazy" />
                    </span>
                    {h.title}
                    <span style={{ color: "var(--faint)", fontSize: 11.5 }}>{sourceLabel(h.source)}</span>
                  </button>
                ))}
                {searchError && <p className="m-0 text-[12.5px]" style={{ color: "var(--red-tx)" }}>{searchError}</p>}
                {!searching && !searchError && hits.length === 0 && query.trim().length >= 2 && (
                  <p className="m-0 text-[12.5px]" style={{ color: "var(--faint)" }}>No icons match “{query.trim()}”.</p>
                )}
                {searching && hits.length === 0 && <p className="m-0 text-[12.5px]" style={{ color: "var(--faint)" }}>Searching…</p>}
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <span style={{ fontSize: 12.5, color: "var(--faint)" }}>{target.kind === "organization" ? "Owners and admins can change this." : "Editors can change this."}</span>
            <span className="flex-1" />
            {logo && (
              <button type="button" className={cn("pill bad")} aria-pressed={staged?.kind === "remove"} onClick={() => setStaged({ kind: "remove" })} disabled={saving}>
                Remove
              </button>
            )}
            <DialogClose className="pill" disabled={saving}>Cancel</DialogClose>
            <button type="button" className="pill solid" onClick={save} disabled={saving || !staged}>
              {saving ? "Saving…" : staged?.kind === "remove" ? "Remove logo" : "Save logo"}
            </button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
