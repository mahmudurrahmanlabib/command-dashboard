// Every page reads the session or the database per request. Never prerender (images build without a DB).
export const dynamic = "force-dynamic";

/** Sign-in, two-factor and consent: one card centered on a panel, as on the design's access screens. */
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-dvh p-2.5 sm:p-[14px]" style={{ background: "var(--page)" }}>
      <main className="grid min-h-full flex-1 place-items-center rounded-[24px] border border-line bg-panel px-3 py-8 sm:p-7">
        <div className="w-full">{children}</div>
      </main>
    </div>
  );
}
