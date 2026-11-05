// Every page reads the session or the database per request. Never prerender (images build without a DB).
export const dynamic = "force-dynamic";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid min-h-dvh place-items-center bg-muted/30 px-4 py-10">
      <div className="w-full max-w-md">
        <div className="mb-8 flex items-center justify-center gap-2">
          <span className="grid size-8 place-items-center rounded-lg bg-foreground text-background font-semibold">C</span>
          <span className="text-lg font-semibold tracking-tight">Command</span>
        </div>
        {children}
      </div>
    </div>
  );
}
