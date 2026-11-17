import Link from "next/link";

/** Unknown URLs outside the app shell. */
export default function NotFound() {
  return (
    <main className="grid min-h-dvh place-items-center p-6" style={{ background: "var(--page)" }}>
      <div className="card flex max-w-md flex-col items-center gap-4 p-8 text-center">
        <h1 className="disp m-0 text-2xl font-medium">Not found</h1>
        <p className="m-0" style={{ color: "var(--muted)" }}>There’s nothing at this address.</p>
        <Link href="/" className="pill solid">Go to Command</Link>
      </div>
    </main>
  );
}
