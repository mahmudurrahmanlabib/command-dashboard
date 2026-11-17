"use client";
import { useEffect, useRef } from "react";

export const CODE_LENGTH = 6;
export const emptyCode = () => Array.from({ length: CODE_LENGTH }, () => "");

/**
 * Six separate digit boxes for an authenticator code. Typing moves to the next
 * box, Backspace on an empty box goes back, arrows move, and pasting (or the
 * browser autofilling) a whole code fills every box.
 */
export function CodeInput({
  digits,
  onChange,
  autoFocus,
  disabled,
  label = "6-digit code",
}: {
  digits: string[];
  onChange: (digits: string[]) => void;
  autoFocus?: boolean;
  disabled?: boolean;
  label?: string;
}) {
  const refs = useRef<(HTMLInputElement | null)[]>([]);
  const focus = (i: number) => {
    const el = refs.current[Math.max(0, Math.min(CODE_LENGTH - 1, i))];
    el?.focus();
    el?.select();
  };

  // Focus the first box on mount, and again whenever the boxes come back after a check (e.g. a wrong code cleared them).
  useEffect(() => {
    if (autoFocus && !disabled) {
      const first = digits.findIndex((d) => !d);
      focus(first === -1 ? 0 : first);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoFocus, disabled]);

  /** Put a run of digits in starting at box `from`; a full-length run always starts at the first box. */
  const fill = (from: number, raw: string) => {
    const incoming = raw.replace(/\D/g, "");
    if (!incoming) return;
    const start = incoming.length >= CODE_LENGTH ? 0 : from;
    const next = digits.slice();
    for (let k = 0; k < incoming.length && start + k < CODE_LENGTH; k++) next[start + k] = incoming[k]!;
    onChange(next);
    const firstEmpty = next.findIndex((d) => !d);
    focus(firstEmpty === -1 ? CODE_LENGTH - 1 : firstEmpty);
  };

  return (
    <div role="group" aria-label={label} className="flex justify-between gap-1.5">
      {digits.map((d, i) => (
        <input
          key={i}
          ref={(el) => {
            refs.current[i] = el;
          }}
          className="digit"
          style={{ width: "auto", flex: "1 1 0", minWidth: 0, maxWidth: 44 }}
          aria-label={`Digit ${i + 1}`}
          value={d}
          inputMode="numeric"
          pattern="[0-9]*"
          autoComplete={i === 0 ? "one-time-code" : "off"}
          disabled={disabled}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => {
            const v = e.target.value.replace(/\D/g, "");
            if (v.length > 1) return fill(i, v);
            const next = digits.slice();
            next[i] = v;
            onChange(next);
            if (v) focus(i + 1);
          }}
          onPaste={(e) => {
            e.preventDefault();
            fill(i, e.clipboardData.getData("text"));
          }}
          onKeyDown={(e) => {
            if (e.key === "Backspace" && !d && i > 0) {
              e.preventDefault();
              const next = digits.slice();
              next[i - 1] = "";
              onChange(next);
              focus(i - 1);
            } else if (e.key === "ArrowLeft") {
              e.preventDefault();
              focus(i - 1);
            } else if (e.key === "ArrowRight") {
              e.preventDefault();
              focus(i + 1);
            } else if (/^\d$/.test(e.key) && d && e.currentTarget.selectionStart === e.currentTarget.selectionEnd) {
              // Box already full and nothing selected: replace its digit instead of ignoring the key.
              e.preventDefault();
              const next = digits.slice();
              next[i] = e.key;
              onChange(next);
              focus(i + 1);
            }
          }}
        />
      ))}
    </div>
  );
}
