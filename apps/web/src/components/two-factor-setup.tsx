"use client";
import { useState, useTransition } from "react";
import QRCode from "react-qr-code";
import { CheckCircle2Icon, ShieldCheckIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { authClient } from "@/lib/auth-client";

/**
 * Turn TOTP two-factor on (or off, when command.yaml doesn't require it).
 * Flow: confirm password → scan the QR code → enter a code to prove it works →
 * save the backup codes.
 */
export function TwoFactorSetup({ enabled, required, onDone }: { enabled: boolean; required: boolean; onDone?: () => void }) {
  const [pending, start] = useTransition();
  const [password, setPassword] = useState("");
  const [setup, setSetup] = useState<{ uri: string; backupCodes: string[] } | null>(null);
  const [code, setCode] = useState("");
  const [finished, setFinished] = useState<string[] | null>(null);
  const [isOn, setIsOn] = useState(enabled);

  if (finished) {
    return (
      <div className="grid gap-4">
        <p className="flex items-center gap-2 font-medium"><CheckCircle2Icon className="size-5 text-success" /> Two-factor is on</p>
        <div className="grid gap-2">
          <p className="text-sm text-muted-foreground">Save these backup codes somewhere safe. Each one works once if you lose your device. They won't be shown again.</p>
          <ul className="grid grid-cols-2 gap-1 rounded-lg border bg-muted/40 p-3 font-mono text-sm">
            {finished.map((c) => <li key={c}>{c}</li>)}
          </ul>
        </div>
        {onDone && <Button onClick={onDone}>Continue to Command</Button>}
      </div>
    );
  }

  if (isOn) {
    return (
      <div className="grid gap-3">
        <p className="flex items-center gap-2 text-sm"><ShieldCheckIcon className="size-4 text-success" /> Two-factor is on for your account.</p>
        {required ? (
          <p className="text-sm text-muted-foreground">Your command.yaml entry requires it, so it can't be turned off here.</p>
        ) : (
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              start(async () => {
                const res = await authClient.twoFactor.disable({ password });
                if (res.error) return void toast.error(res.error.message ?? "Couldn't turn it off");
                setIsOn(false);
                setPassword("");
                toast.success("Two-factor is off");
              });
            }}
          >
            <div className="grid gap-1.5">
              <Label htmlFor="tf-off-pw" className="text-xs">Password</Label>
              <Input id="tf-off-pw" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required className="w-56" />
            </div>
            <Button variant="outline" type="submit" disabled={pending}>Turn off</Button>
          </form>
        )}
      </div>
    );
  }

  if (!setup) {
    return (
      <form
        className="grid gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          start(async () => {
            const res = await authClient.twoFactor.enable({ password });
            if (res.error) return void toast.error(res.error.message ?? "Couldn't start setup");
            if (!res.data || !("totpURI" in res.data)) return void toast.error("Couldn't start authenticator-app setup");
            setSetup({ uri: res.data.totpURI, backupCodes: res.data.backupCodes });
          });
        }}
      >
        <p className="text-sm text-muted-foreground">Use an authenticator app such as 1Password, Bitwarden, Google Authenticator or Authy. Confirm your password to begin.</p>
        <div className="flex flex-wrap items-end gap-2">
          <div className="grid gap-1.5">
            <Label htmlFor="tf-pw" className="text-xs">Password</Label>
            <Input id="tf-pw" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required className="w-56" />
          </div>
          <Button type="submit" disabled={pending}>Set up two-factor</Button>
        </div>
      </form>
    );
  }

  const secret = new URL(setup.uri).searchParams.get("secret") ?? "";
  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const res = await authClient.twoFactor.verifyTotp({ code: code.replace(/\s/g, "") });
          if (res.error) return void toast.error(res.error.message ?? "That code didn't work. Check the time on your device.");
          setFinished(setup.backupCodes);
        });
      }}
    >
      <div className="flex flex-wrap items-center gap-5">
        <div className="rounded-xl bg-white p-3">
          <QRCode value={setup.uri} size={148} />
        </div>
        <div className="grid min-w-0 flex-1 gap-1.5 text-sm">
          <p>Scan the code with your authenticator app.</p>
          <p className="text-muted-foreground">Can't scan? Enter this key:</p>
          <code className="break-all rounded-md bg-muted px-2 py-1 font-mono text-xs">{secret}</code>
        </div>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <div className="grid gap-1.5">
          <Label htmlFor="tf-code" className="text-xs">6-digit code</Label>
          <Input id="tf-code" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} required className="w-40 font-mono tracking-widest" />
        </div>
        <Button type="submit" disabled={pending}>Verify and turn on</Button>
      </div>
    </form>
  );
}
