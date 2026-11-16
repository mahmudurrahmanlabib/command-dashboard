"use client";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { authClient } from "@/lib/auth-client";

/**
 * Username and password, then an authenticator code when the account has
 * two-factor on. Also serves as the OAuth login page: when an AI client
 * starts sign-in, the query carries its authorization request, and we resume
 * it once signed in.
 */
export function LoginForm({ isOAuth }: { isOAuth: boolean }) {
  const [pending, start] = useTransition();
  const [step, setStep] = useState<"password" | "code">("password");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [useBackup, setUseBackup] = useState(false);
  const [trustDevice, setTrustDevice] = useState(false);

  const done = (url?: string) => {
    if (isOAuth) {
      // Resume the AI client's authorization request now that there's a session.
      window.location.href = url ?? `/api/auth/oauth2/authorize${window.location.search}`;
      return;
    }
    window.location.href = "/";
  };

  if (step === "code") {
    return (
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          start(async () => {
            const res = useBackup
              ? await authClient.twoFactor.verifyBackupCode({ code: code.trim(), trustDevice })
              : await authClient.twoFactor.verifyTotp({ code: code.replace(/\s/g, ""), trustDevice });
            if (res.error) return void toast.error(res.error.message ?? "That code didn't work");
            done();
          });
        }}
      >
        <div className="grid gap-2">
          <Label htmlFor="code">{useBackup ? "Backup code" : "Code from your authenticator app"}</Label>
          <Input
            id="code"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            inputMode={useBackup ? "text" : "numeric"}
            autoComplete="one-time-code"
            pattern={useBackup ? undefined : "[0-9 ]{6,7}"}
            placeholder={useBackup ? "xxxxx-xxxxx" : "123 456"}
            className="font-mono tracking-widest"
            required
            autoFocus
          />
        </div>
        <label className="flex items-center gap-2 text-sm text-muted-foreground">
          <input type="checkbox" checked={trustDevice} onChange={(e) => setTrustDevice(e.target.checked)} className="size-4" />
          Don't ask again on this device for 30 days
        </label>
        <Button type="submit" disabled={pending}>{pending ? "Checking…" : "Verify"}</Button>
        <button type="button" className="text-center text-xs text-muted-foreground underline" onClick={() => { setUseBackup(!useBackup); setCode(""); }}>
          {useBackup ? "Use your authenticator app instead" : "Lost your device? Use a backup code"}
        </button>
      </form>
    );
  }

  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const res = await authClient.signIn.username({ username: username.trim().toLowerCase(), password });
          if (res.error) return void toast.error(res.error.message ?? "Couldn't sign in");
          const data = res.data as { url?: string; twoFactorRedirect?: boolean } | null;
          if (data?.twoFactorRedirect) return void setStep("code");
          done(data?.url);
        });
      }}
    >
      <div className="grid gap-2">
        <Label htmlFor="username">Username</Label>
        <Input id="username" autoComplete="username" autoCapitalize="none" spellCheck={false} value={username} onChange={(e) => setUsername(e.target.value)} required autoFocus />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="password">Password</Label>
        <Input id="password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
      </div>
      <Button type="submit" disabled={pending}>{pending ? "Signing in…" : isOAuth ? "Sign in and continue" : "Sign in"}</Button>
      <p className="text-center text-xs text-muted-foreground">Accounts are set up in command.yaml by whoever runs Command.</p>
    </form>
  );
}
