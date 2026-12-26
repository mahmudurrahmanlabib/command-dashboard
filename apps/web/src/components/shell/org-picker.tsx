"use client";
/**
 * The organization picker at the top of every page: Everything, Personal, or
 * one organization. Picking one opens its home; the choice is where "Home"
 * leads until you pick another. Nothing else changes it.
 */
import { usePathname, useRouter } from "next/navigation";
import { ChevronsUpDownIcon, LayersIcon } from "lucide-react";
import { EntityLogo } from "@/components/logo";
import { PersonalMark } from "@/components/shell/personal-mark";
import { useOrgScope } from "@/components/shell/org-scope";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

export type PickerOrg = { id: string; name: string; logo: string | null; role: string; personal: boolean };
type ShellOrg = PickerOrg;

const roleLabel = (r: string) => r.slice(0, 1).toUpperCase() + r.slice(1);

/** A personal space shows a person, unless someone gave it a logo. */
function OrgMark({ org, size }: { org: ShellOrg; size: number }) {
  if (org.personal && !org.logo) return <PersonalMark size={size} />;
  return <EntityLogo name={org.name} logo={org.logo} size={size} />;
}

export function OrgPicker({ orgs }: { orgs: PickerOrg[] }) {
  const router = useRouter();
  const pathname = usePathname();
  const { orgId, setOrgId } = useOrgScope();
  const current = orgs.find((o) => o.id === orgId) ?? null;
  const go = (org: PickerOrg | null) => {
    setOrgId(org?.id ?? null, true);
    // The resource views follow the picked organization: stay and reload.
    if (pathname.startsWith("/resources")) {
      router.replace(pathname);
      router.refresh();
    }
    else router.push(org ? `/o/${org.id}` : "/");
  };
  const mine = orgs.find((o) => o.personal) ?? null;
  const teams = orgs.filter((o) => !o.personal);
  const name = current ? (current.personal ? "Personal" : current.name) : "Everything";
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className="pill shrink-0" aria-label={`Choose an organization. Current: ${name}`} style={{ paddingLeft: 6 }}>
          {current ? <OrgMark org={current} size={26} /> : <AllOrgsMark size={26} />}
          <span className="max-w-[200px] truncate font-semibold">{name}</span>
          <ChevronsUpDownIcon aria-hidden="true" style={{ color: "var(--faint)" }} />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        <DropdownMenuItem onSelect={() => go(null)}>
          <AllOrgsMark size={22} /> Everything
        </DropdownMenuItem>
        {mine && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>Just you</DropdownMenuLabel>
            <DropdownMenuItem onSelect={() => go(mine)}>
              <OrgMark org={mine} size={22} />
              <span className="min-w-0 flex-1 truncate">Personal</span>
              <span className="text-xs" style={{ color: "var(--faint)" }}>Private</span>
            </DropdownMenuItem>
          </>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuLabel>Organizations</DropdownMenuLabel>
        {teams.map((o) => (
          <DropdownMenuItem key={o.id} onSelect={() => go(o)}>
            <OrgMark org={o} size={22} />
            <span className="min-w-0 flex-1 truncate">{o.name}</span>
            <span className="text-xs" style={{ color: "var(--faint)" }}>{roleLabel(o.role)}</span>
          </DropdownMenuItem>
        ))}
        {teams.length === 0 && <p className="px-2 py-1.5 text-sm" style={{ color: "var(--muted)" }}>You're not in any organization yet. Ask whoever runs Command to add you in command.yaml.</p>}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function AllOrgsMark({ size }: { size: number }) {
  return (
    <span aria-hidden="true" className="grid shrink-0 place-items-center rounded-full" style={{ width: size, height: size, background: "var(--card2)", color: "var(--muted)" }}>
      <LayersIcon className="i" style={{ width: size * 0.45, height: size * 0.45 }} />
    </span>
  );
}

