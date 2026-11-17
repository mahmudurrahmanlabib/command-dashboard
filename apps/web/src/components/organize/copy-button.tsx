"use client";
import { CheckIcon, CopyIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

/** A pill that copies text to the clipboard ("Copy prompt", "Copy"). */
export function CopyButton({ text, label = "Copy", className = "pill", style }: { text: string; label?: string; className?: string; style?: React.CSSProperties }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className={className}
      style={style}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setDone(true);
          toast.success("Copied");
          setTimeout(() => setDone(false), 1500);
        } catch {
          toast.error("Couldn’t copy. Select the text and copy it instead.");
        }
      }}
    >
      {done ? <CheckIcon className="i" aria-hidden="true" /> : <CopyIcon className="i" aria-hidden="true" />}
      {label}
    </button>
  );
}
