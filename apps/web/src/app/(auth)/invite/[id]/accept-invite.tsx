"use client";
import Link from "next/link";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { authClient } from "@/lib/auth-client";

export function AcceptInvite({ invitationId, email, signedInAs }: { invitationId: string; email: string; signedInAs: string | null }) {
  const [pending, start] = useTransition();
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");

  const accept = async () => {
    const res = await authClient.organization.acceptInvitation({ invitationId });
    if (res.error) return void toast.error(res.error.message ?? "Couldn't accept the invitation");
    window.location.href = "/";
  };

  if (signedInAs) {
    if (signedInAs.toLowerCase() !== email.toLowerCase()) {
      return <p className="text-sm text-destructive">You're signed in as {signedInAs}, but this invitation is for {email}. Sign out and open the link again.</p>;
    }
    return <Button className="w-full" disabled={pending} onClick={() => start(accept)}>Accept invitation</Button>;
  }

  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const res = await authClient.signUp.email({ email, password, name });
          if (res.error) return void toast.error(res.error.message ?? "Couldn't create your account");
          await accept();
        });
      }}
    >
      <div className="grid gap-2"><Label>Email</Label><Input value={email} readOnly /></div>
      <div className="grid gap-2"><Label htmlFor="name">Your name</Label><Input id="name" value={name} onChange={(e) => setName(e.target.value)} required autoFocus /></div>
      <div className="grid gap-2"><Label htmlFor="password">Choose a password</Label><Input id="password" type="password" minLength={10} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} required /></div>
      <Button type="submit" disabled={pending}>{pending ? "Joining…" : "Create account and join"}</Button>
      <p className="text-center text-xs text-muted-foreground">Already have an account? <Link href={`/login`} className="underline">Sign in</Link>, then open this link again.</p>
    </form>
  );
}
