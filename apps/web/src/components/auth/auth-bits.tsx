/**
 * Building blocks for the sign-in, two-factor and consent screens (design:
 * "6 · Sign-in and two-factor"): the Command mark, the card they sit in, and
 * the inline error/notice line.
 */
/** The Command logo mark. Its inner squares take the color of the surface it sits on. */
export function CommandMark({ size = 40, surface = "var(--card)" }: { size?: number; surface?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 30 30" aria-hidden="true" style={{ flex: "none" }}>
      <rect width="30" height="30" rx="9" style={{ fill: "var(--inv)" }} />
      <rect x="8" y="8" width="6" height="6" rx="1.6" style={{ fill: surface }} />
      <rect x="16" y="8" width="6" height="6" rx="1.6" style={{ fill: surface }} />
      <rect x="8" y="16" width="6" height="6" rx="1.6" style={{ fill: surface }} />
      <rect x="16" y="16" width="6" height="6" rx="3" style={{ fill: "var(--orange)" }} />
    </svg>
  );
}

/** "[mark] Command" at the top of the sign-in card. */
export function Brand() {
  return (
    <div className="flex items-center gap-2.5">
      <CommandMark />
      <span className="disp" style={{ fontSize: 20, fontWeight: 600 }}>Command</span>
    </div>
  );
}

/** Classes for the card every access screen uses (`.box` in the design). Put them on a <form> or <div>. */
export const AUTH_BOX = "flex w-full flex-col gap-[18px] rounded-[22px] border border-line bg-card p-[22px] sm:p-[30px]";

/** Title + one line under it. */
export function AuthTitle({ id, title, children }: { id?: string; title: string; children?: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <h1 id={id} className="disp m-0" style={{ fontSize: 26, fontWeight: 500, lineHeight: 1.15 }}>{title}</h1>
      {children && <p className="m-0" style={{ color: "var(--muted)" }}>{children}</p>}
    </div>
  );
}

/** Inline problem message under a form. Announced to screen readers. */
export function FormError({ children }: { children: React.ReactNode }) {
  if (!children) return null;
  return (
    <p role="alert" className="m-0 rounded-[12px] px-3 py-2.5" style={{ background: "var(--red-soft)", color: "var(--red-tx)", fontSize: 13 }}>
      {children}
    </p>
  );
}

/** Friendly text for a Better Auth client error. */
export function authErrorText(error: { status?: number; code?: string; message?: string } | null | undefined, fallback: string): string {
  if (!error) return fallback;
  if (error.status === 429) return "Too many attempts. Wait a minute, then try again.";
  if (error.code === "BANNED_USER") return "This account is blocked in command.yaml. Ask whoever runs Command.";
  return error.message || fallback;
}

/** The column the card sits in. The design's cards are 360px wide; consent gets a little more room. */
export const AUTH_COL = "mx-auto flex w-full max-w-[360px] flex-col gap-4";
