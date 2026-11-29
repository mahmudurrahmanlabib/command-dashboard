"use client";
/**
 * "Edit" in the top bar. Editing controls stay out of the way until
 * someone asks for them: "Add resource" and the dashboard's "Edit layout" live in this menu,
 * and logos and icons only become clickable after choosing
 * "Edit logos and icons" here.
 */
import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { CheckIcon, ImageIcon, LayoutDashboardIcon, PencilIcon, PlusIcon, WandSparklesIcon } from "lucide-react";
import { toast } from "sonner";
import { matchIconsAction } from "@/app/actions";
import { AddResourceDialog, type AddTarget } from "@/components/forms/org-forms";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

type LayoutEditor = { start: () => void };
type Customize = {
  /** True while logos and icons are outlined and clickable. */
  icons: boolean;
  setIcons: (on: boolean) => void;
  /** Set by a page that has a layout to edit (a dashboard). */
  layout: LayoutEditor | null;
  setLayout: (editor: LayoutEditor | null) => void;
};

const CustomizeContext = createContext<Customize>({ icons: false, setIcons: () => {}, layout: null, setLayout: () => {} });

export function CustomizeProvider({ children }: { children: React.ReactNode }) {
  const [icons, setIcons] = useState(false);
  const [layout, setLayout] = useState<LayoutEditor | null>(null);
  // Editing logos is for the page you're on: going elsewhere ends it.
  const pathname = usePathname();
  useEffect(() => setIcons(false), [pathname]);
  const value = useMemo(() => ({ icons, setIcons, layout, setLayout }), [icons, layout]);
  return <CustomizeContext.Provider value={value}>{children}</CustomizeContext.Provider>;
}

export const useCustomize = () => useContext(CustomizeContext);

/** A page with an editable layout offers it in the Edit menu while `available`. */
export function useLayoutEditor(start: () => void, available: boolean) {
  const { setLayout } = useCustomize();
  const latest = useRef(start);
  useEffect(() => {
    latest.current = start;
  });
  useEffect(() => {
    if (!available) return;
    setLayout({ start: () => latest.current() });
    return () => setLayout(null);
  }, [available, setLayout]);
}

const hint: React.CSSProperties = { color: "var(--faint)", fontSize: 12, lineHeight: 1.35 };

export function CustomizeMenu({ addTargets = [] }: { addTargets?: AddTarget[] }) {
  const { icons, setIcons, layout } = useCustomize();
  const [adding, setAdding] = useState(false);
  const router = useRouter();
  const matchIcons = async () => {
    const id = toast.loading("Looking up icons on dashboard-icons…");
    const res = await matchIconsAction();
    if (!res.ok) return void toast.error(res.error ?? "Couldn’t match icons", { id });
    const { matched, unmatched } = res.data!;
    toast.success(matched.length ? `Added ${matched.length} icon${matched.length === 1 ? "" : "s"}` : "No new icons found", {
      id,
      description: unmatched.length ? `No exact match for ${unmatched.slice(0, 6).join(", ")}${unmatched.length > 6 ? ` and ${unmatched.length - 6} more` : ""}. Set those by hand under “Edit logos and icons”.` : undefined,
    });
    router.refresh();
  };
  if (icons) {
    return (
      <button type="button" className="pill solid" onClick={() => setIcons(false)} aria-label="Done editing logos and icons">
        <CheckIcon aria-hidden="true" />
        Done
      </button>
    );
  }
  return (
    <>
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className="pill">
          <PencilIcon aria-hidden="true" />
          Edit
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-80 rounded-2xl p-2">
        {addTargets.length > 0 && (
          <>
            <DropdownMenuLabel>Add</DropdownMenuLabel>
            <DropdownMenuItem className="items-start gap-3 rounded-xl py-2" onSelect={() => setAdding(true)}>
              <PlusIcon className="mt-0.5" />
              <span className="flex min-w-0 flex-col">
                <span className="font-medium">Add resource</span>
                <span style={hint}>A server, app, domain, link or anything else, with its details.</span>
              </span>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        )}
        <DropdownMenuLabel>Edit</DropdownMenuLabel>
        {layout && (
          <DropdownMenuItem className="items-start gap-3 rounded-xl py-2" onSelect={() => layout.start()}>
            <LayoutDashboardIcon className="mt-0.5" />
            <span className="flex min-w-0 flex-col">
              <span className="font-medium">Edit layout</span>
              <span style={hint}>Move, resize, add or remove this dashboard’s sections and widgets.</span>
            </span>
          </DropdownMenuItem>
        )}
        <DropdownMenuItem className="items-start gap-3 rounded-xl py-2" onSelect={() => setIcons(true)}>
          <ImageIcon className="mt-0.5" />
          <span className="flex min-w-0 flex-col">
            <span className="font-medium">Edit logos and icons</span>
            <span style={hint}>Outlines every logo and icon on this page that you can change. Click one to change it.</span>
          </span>
        </DropdownMenuItem>
        <DropdownMenuItem className="items-start gap-3 rounded-xl py-2" onSelect={() => void matchIcons()}>
          <WandSparklesIcon className="mt-0.5" />
          <span className="flex min-w-0 flex-col">
            <span className="font-medium">Match icons</span>
            <span style={hint}>Finds a dashboard-icons logo for every product and resource that has none, by its name or address. Never replaces one you set.</span>
          </span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
    {addTargets.length > 0 && <AddResourceDialog open={adding} onOpenChange={setAdding} targets={addTargets} />}
    </>
  );
}
