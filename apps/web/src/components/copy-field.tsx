"use client";
import { useState } from "react";
import { CheckIcon, CopyIcon } from "lucide-react";
import { toast } from "sonner";

/**
 * A value to copy: a URL or command on one line, or a longer prompt
 * (multiline) in a mono box with a Copy button under it.
 */
export function CopyField({ value, multiline, label = "Copy", solid }: { value: string; multiline?: boolean; label?: string; solid?: boolean }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      toast.success("Copied");
      setTimeout(() => setCopied(false), 1600);
    } catch {
      toast.error("Couldn’t copy. Select the text instead.");
    }
  };
  const Icon = copied ? CheckIcon : CopyIcon;
  if (multiline) {
    return (
      <div className="flex min-w-0 flex-col gap-2.5">
        <pre className="mono m-0 min-w-0 select-all whitespace-pre-wrap" style={{ padding: 14, borderRadius: 14, background: "var(--page)", border: "1px solid var(--line)", lineHeight: 1.6, color: "var(--text)" }}>
          {value}
        </pre>
        <div>
          <button type="button" className={solid ? "pill solid" : "pill sm"} onClick={copy}>
            <Icon aria-hidden="true" />
            {label}
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="flex min-h-[48px] min-w-0 items-center gap-2 rounded-[14px] border border-line pl-3.5 pr-1.5" style={{ background: "var(--page)" }}>
      <code className="mono min-w-0 flex-1 select-all truncate" style={{ fontSize: 13, color: "var(--text)" }}>{value}</code>
      <button type="button" className="pill sm" onClick={copy} aria-label={`${label}: ${value}`}>
        <Icon aria-hidden="true" />
        <span className="hidden sm:inline">{copied ? "Copied" : label}</span>
      </button>
    </div>
  );
}
