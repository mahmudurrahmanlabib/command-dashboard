/**
 * The effective command.yaml as a syntax-highlighted excerpt (`.yaml .k/.s/.c/.v`).
 * It's rebuilt from what was applied, so it never contains passwords, password
 * hashes, ${ENV} values or connection credentials: those show as a redacted
 * placeholder.
 */
import type { EffectiveConfig } from "@command/core";
import { Chip } from "@/components/cmd/primitives";
import type { ConfigStatus } from "@/lib/config-status";

/** k key, s string, v value/enum, c comment, b punctuation shown faint, p plain. */
type Tok = { t: "k" | "s" | "v" | "c" | "b" | "p"; x: string };
type Line = Tok[];

const RESERVED = /^(true|false|null|yes|no|on|off|~|-?\d+(\.\d+)?)$/i;
// Plain YAML scalars can't start with an indicator, contain ": " or " #", or (in flow maps) commas and brackets.
const NEEDS_QUOTES = /^[-?:,[\]{}#&*!|>'"%@`\s]|: |\s#|:$|[,[\]{}]|\s$/;

const k = (x: string): Tok => ({ t: "k", x });
const p = (x: string): Tok => ({ t: "p", x });
const v = (x: string | boolean): Tok => ({ t: "v", x: String(x) });
const c = (x: string): Tok => ({ t: "c", x: `# ${x}` });
const b = (x: string): Tok => ({ t: "b", x });
/** A string scalar, quoted only when YAML needs it. */
const s = (x: string): Tok => ({ t: "s", x: NEEDS_QUOTES.test(x) || RESERVED.test(x) || x === "" ? JSON.stringify(x) : x });
const REDACTED: Tok = { t: "c", x: "••••••••" };

function field(indent: number, first: boolean, key: string, value: Tok[], comment?: string): Line {
  const lead = first ? `${" ".repeat(indent)}- ` : " ".repeat(indent + 2);
  return [p(lead), k(key), p(": "), ...value, ...(comment ? [p("   "), c(comment)] : [])];
}

/** Flow map "{ a: b, c: d }" with keys as strings and values as enums. */
function flow(entries: [string, string][]): Tok[] {
  if (!entries.length) return [b("{}")];
  const out: Tok[] = [b("{"), p(" ")];
  entries.forEach(([key, val], i) => {
    out.push(s(key), p(": "), v(val));
    out.push(i < entries.length - 1 ? p(", ") : p(" "));
  });
  out.push(b("}"));
  return out;
}

function toLines(config: EffectiveConfig, scoped: boolean): Line[] {
  const lines: Line[] = [];
  if (scoped) lines.push([c("Only the organizations you manage, and their people")]);
  lines.push([k("version"), p(": "), v("1")], []);

  lines.push(config.users.length ? [k("users"), p(":")] : [k("users"), p(": "), b("[]")]);
  for (const u of config.users) {
    lines.push(field(2, true, "username", [s(u.username)]));
    lines.push(field(2, false, "name", [s(u.name)]));
    if (u.email) lines.push(field(2, false, "email", [s(u.email)]));
    if (u.hasPassword) lines.push(field(2, false, "password", [REDACTED], "redacted: never shown"));
    if (u.instanceAdmin) lines.push(field(2, false, "instance_admin", [v(true)]));
    if (u.twoFactor === "required") lines.push(field(2, false, "two_factor", [v("required")]));
    if (u.disabled) lines.push(field(2, false, "disabled", [v(true)], "blocked, history kept"));
  }

  lines.push([], config.organizations.length ? [k("organizations"), p(":")] : [k("organizations"), p(": "), b("[]")]);
  for (const o of config.organizations) {
    lines.push(field(2, true, "slug", [s(o.slug)]));
    lines.push(field(2, false, "name", [s(o.name)]));
    lines.push(field(2, false, "ai_access", [v(o.aiAccess)]));
    const members = o.members.map((m) => [m.username, m.role] as [string, string]);
    if (members.length <= 3) {
      lines.push(field(2, false, "members", flow(members)));
    } else {
      lines.push(field(2, false, "members", []));
      for (const [name, role] of members) lines.push([p("      "), s(name), p(": "), v(role)]);
    }
  }

  if (config.connections.length) {
    lines.push([], [k("connections"), p(":")]);
    for (const x of config.connections) {
      lines.push(field(2, true, "id", [s(x.id)]));
      lines.push(field(2, false, "provider", [v(x.provider)]));
      lines.push(field(2, false, "name", [s(x.name)]));
      if (x.organization) lines.push(field(2, false, "organization", [s(x.organization)]));
      else lines.push([p("    "), c("no organization: shared, its resources can go to any organization")]);
      if (!x.enabled) lines.push(field(2, false, "enabled", [v(false)]));
      const cfg = x.config;
      const keys = (["accountId", "accountName", "host", "endpoint"] as const).filter((key) => cfg[key]);
      if (keys.length || cfg.hosting || cfg.accountIds) {
        lines.push(field(2, false, "config", []));
        for (const key of keys) lines.push([p("      "), k(key), p(": "), s(cfg[key]!)]);
        if (cfg.accountIds) lines.push([p("      "), k("accountIds"), p(": "), b("["), ...cfg.accountIds.flatMap((id, i) => [s(id), ...(i < cfg.accountIds!.length - 1 ? [p(", ")] : [])]), b("]")]);
        if (cfg.hosting) {
          const h = Object.entries(cfg.hosting).filter((e): e is [string, string] => Boolean(e[1]));
          lines.push([p("      "), k("hosting"), p(": "), b("{"), p(" "), ...h.flatMap(([key, val], i) => [k(key), p(": "), s(val), p(i < h.length - 1 ? ", " : " ")]), b("}")]);
        }
      }
      if (x.hasCredentials) lines.push(field(2, false, "credentials", [REDACTED], "encrypted at rest, never shown"));
    }
  }
  return lines;
}

export function ConfigYaml({ config, scoped, label }: { config: EffectiveConfig; scoped: boolean; label: string }) {
  const lines = toLines(config, scoped);
  return (
    <pre
      className="yaml mono m-0 overflow-x-auto"
      aria-label={label}
      tabIndex={0}
      style={{ padding: "18px 20px", borderRadius: 16, background: "var(--page)", border: "1px solid var(--line)", lineHeight: 1.7, fontSize: 13 }}
    >
      {lines.map((line, i) => (
        <span key={i}>
          {line.map((tok, j) => (tok.t === "p" ? tok.x : <span key={j} className={tok.t === "b" ? "c" : tok.t}>{tok.x}</span>))}
          {"\n"}
        </span>
      ))}
    </pre>
  );
}

function when(at: Date) {
  const today = new Date().toDateString() === at.toDateString();
  const time = at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  return today ? time : `${at.toLocaleDateString("en-US", { month: "short", day: "numeric" })}, ${time}`;
}

/** "Applied 10:31 · no problems", or what went wrong. */
export function ConfigStatusChip({ status, lastAppliedAt }: { status: ConfigStatus | undefined; lastAppliedAt: Date | null }) {
  if (status?.state === "applied") {
    const n = status.result.warnings.length;
    return n ? (
      <Chip tone="warn">Applied {when(new Date(status.at))} · {n} warning{n === 1 ? "" : "s"}</Chip>
    ) : (
      <Chip tone="ok">Applied {when(new Date(status.at))} · no problems</Chip>
    );
  }
  if (status?.state === "invalid") return <Chip tone="bad">Not applied · it has a problem</Chip>;
  if (status?.state === "missing") return <Chip tone="bad">No command.yaml found</Chip>;
  return lastAppliedAt ? <Chip>Applied {when(lastAppliedAt)}</Chip> : <Chip>Not applied yet</Chip>;
}
