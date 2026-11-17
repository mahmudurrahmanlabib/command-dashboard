import Link from "next/link";
import { SearchXIcon } from "lucide-react";
import { TopBar } from "@/components/shell/top-bar";

/** Shown when a page calls notFound(): the thing doesn't exist, or the viewer can't see it (never "forbidden"). */
export default function NotFound() {
  return (
    <>
      <TopBar />
      <div className="grid flex-1 place-items-center px-[14px] py-20">
        <div className="card flex max-w-md flex-col items-center gap-4 p-8 text-center">
          <span className="tile" style={{ background: "var(--card2)", color: "var(--muted)" }} aria-hidden="true">
            <SearchXIcon />
          </span>
          <h1 className="disp m-0 text-2xl font-medium">Not found</h1>
          <p className="m-0" style={{ color: "var(--muted)" }}>
            This page doesn’t exist, or it belongs to an organization you’re not in.
          </p>
          <Link href="/" className="pill solid">Go to Home</Link>
        </div>
      </div>
    </>
  );
}
