"use client";
import { useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { authClient } from "@/lib/auth-client";

export function ConsentForm() {
  const [pending, start] = useTransition();
  const decide = (accept: boolean) =>
    start(async () => {
      // The client plugin attaches the signed authorization request from this page's URL.
      const res = await authClient.oauth2.consent({ accept });
      if (res.error) return void toast.error(res.error.message ?? "Something went wrong");
      const url = (res.data as { url?: string } | null)?.url;
      if (url) window.location.href = url;
    });
  return (
    <div className="grid grid-cols-2 gap-3">
      <Button variant="outline" disabled={pending} onClick={() => decide(false)}>Deny</Button>
      <Button disabled={pending} onClick={() => decide(true)}>{pending ? "Connecting…" : "Allow"}</Button>
    </div>
  );
}
