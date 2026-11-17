"use client";
import { useState, useTransition } from "react";
import { FormError, authErrorText } from "@/components/auth/auth-bits";
import { authClient } from "@/lib/auth-client";

export function ConsentForm() {
  const [pending, start] = useTransition();
  const [choice, setChoice] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const decide = (accept: boolean) => {
    setChoice(accept);
    setError(null);
    start(async () => {
      // The client plugin attaches the signed authorization request from this page's URL.
      const res = await authClient.oauth2.consent({ accept });
      if (res.error) return void setError(authErrorText(res.error, "Couldn’t finish this request. It may have expired: start connecting again from your AI app."));
      const url = (res.data as { url?: string } | null)?.url;
      if (url) window.location.href = url;
    });
  };
  return (
    <div className="flex flex-col gap-3">
      <FormError>{error}</FormError>
      <div className="grid grid-cols-2 gap-2.5">
        <button
          type="button"
          className="btn"
          style={{ background: "transparent", color: "var(--text)", borderColor: "var(--line2)" }}
          disabled={pending}
          onClick={() => decide(false)}
        >
          {pending && choice === false ? "Denying…" : "Deny"}
        </button>
        <button type="button" className="btn" disabled={pending} onClick={() => decide(true)}>
          {pending && choice === true ? "Connecting…" : "Allow"}
        </button>
      </div>
    </div>
  );
}
