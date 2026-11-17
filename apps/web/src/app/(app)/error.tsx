"use client";
import Link from "next/link";
import { TriangleAlertIcon } from "lucide-react";

/** Unexpected errors inside the app. The shell stays; only the page area shows this. */
export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="grid flex-1 place-items-center px-[14px] py-20">
      <div className="card flex max-w-md flex-col items-center gap-4 p-8 text-center" role="alert">
        <span className="tile" style={{ background: "var(--red-soft)", color: "var(--red-tx)" }} aria-hidden="true">
          <TriangleAlertIcon />
        </span>
        <h1 className="disp m-0 text-2xl font-medium">Something went wrong</h1>
        <p className="m-0" style={{ color: "var(--muted)" }}>
          This page couldn’t load. Try again, and if it keeps happening, check the server log
          {error.digest ? (
            <>
              {" "}for <span className="mono">{error.digest}</span>
            </>
          ) : null}
          .
        </p>
        <div className="flex flex-wrap justify-center gap-2">
          <button type="button" className="pill solid" onClick={reset}>Try again</button>
          <Link href="/" className="pill">Go to Home</Link>
        </div>
      </div>
    </div>
  );
}
