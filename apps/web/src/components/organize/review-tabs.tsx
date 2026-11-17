"use client";
import { useState } from "react";

/** "Changes N" / "Raw proposal" pills from the review screen. Both panels are rendered on the server. */
export function ReviewTabs({ changes, count, raw }: { changes: React.ReactNode; count: number; raw: React.ReactNode }) {
  const [view, setView] = useState<"changes" | "raw">("changes");
  return (
    <>
      <div role="tablist" aria-label="View" className="flex flex-wrap gap-2">
        <button className="pill" role="tab" type="button" id="tab-changes" aria-controls="panel-changes" aria-selected={view === "changes"} onClick={() => setView("changes")}>
          Changes<span className="cn">{count}</span>
        </button>
        <button className="pill" role="tab" type="button" id="tab-raw" aria-controls="panel-raw" aria-selected={view === "raw"} onClick={() => setView("raw")}>
          Raw proposal
        </button>
      </div>
      <div role="tabpanel" id="panel-changes" aria-labelledby="tab-changes" hidden={view !== "changes"}>
        {changes}
      </div>
      <div role="tabpanel" id="panel-raw" aria-labelledby="tab-raw" hidden={view !== "raw"}>
        {raw}
      </div>
    </>
  );
}
