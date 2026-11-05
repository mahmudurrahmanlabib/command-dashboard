"use client";
import Link from "next/link";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { authClient } from "@/lib/auth-client";

/** Also serves as the OAuth login page: when an AI client starts sign-in, the query carries the authorization request and Better Auth resumes it after login. */
export function LoginForm({ isOAuth }: { isOAuth: boolean }) {
  const [pending, start] = useTransition();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const res = await authClient.signIn.email({ email, password });
          if (res.error) return void toast.error(res.error.message ?? "Couldn't sign in");
          const data = res.data as { url?: string; redirect?: boolean } | null;
          window.location.href = data?.url && isOAuth ? data.url : "/";
        });
      }}
    >
      <div className="grid gap-2">
        <Label htmlFor="email">Email</Label>
        <Input id="email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="password">Password</Label>
        <Input id="password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
      </div>
      <Button type="submit" disabled={pending}>{pending ? "Signing in…" : isOAuth ? "Sign in and continue" : "Sign in"}</Button>
      <p className="text-center text-xs text-muted-foreground">
        New here? Ask an admin for an invitation. <Link href="/setup" className="underline">First-time setup</Link>
      </p>
    </form>
  );
}
