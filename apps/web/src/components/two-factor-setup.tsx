"use client";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import QRCode from "react-qr-code";
import { CopyIcon, DownloadIcon, ShieldCheckIcon } from "lucide-react";
import { toast } from "sonner";
import { FormError, authErrorText } from "@/components/auth/auth-bits";
import { authClient } from "@/lib/auth-client";

/** "KZXW6YTBOI3DCNRT" → "KZXW 6YTB OI3D CNRT", easier to type into an app by hand. */
function groupKey(secret: string) {
  return secret.replace(/(.{4})(?=.)/g, "$1 ");
}

/**
 * Turn TOTP two-factor on (or off, when command.yaml doesn't require it).
 * Flow: confirm password → scan the QR code → enter a code to prove it works →
 * save the backup codes (shown once).
 */
export function TwoFactorSetup({ enabled, required, onDone }: { enabled: boolean; required: boolean; onDone?: () => void }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [password, setPassword] = useState("");
  const [setup, setSetup] = useState<{ uri: string; backupCodes: string[] } | null>(null);
  const [code, setCode] = useState("");
  const [finished, setFinished] = useState<string[] | null>(null);
  const [isOn, setIsOn] = useState(enabled);
  const [error, setError] = useState<string | null>(null);

  if (finished) {
    return (
      <div className="flex flex-col gap-4">
        <p className="m-0 flex items-center gap-2 font-semibold">
          <span className="chip ok"><ShieldCheckIcon aria-hidden="true" />Two-factor is on</span>
        </p>
        <p className="m-0" style={{ color: "var(--muted)", fontSize: 13.5 }}>
          Save these 10 backup codes somewhere safe, like your password manager. Each one works once if you lose your device. They won’t be shown again.
        </p>
        <BackupCodes codes={finished} />
        <button
          className="btn"
          type="button"
          onClick={() => {
            if (onDone) return onDone();
            setFinished(null);
            setIsOn(true);
            router.refresh();
          }}
        >
          {onDone ? "Continue to Command" : "I’ve saved them"}
        </button>
      </div>
    );
  }

  if (isOn) {
    return (
      <div className="flex flex-col gap-4">
        <p className="m-0" style={{ color: "var(--muted)", fontSize: 13.5 }}>
          You’re asked for a code from your authenticator app when you sign in. Lost your device? Use one of your backup codes.
        </p>
        {required ? (
          <p className="m-0" style={{ color: "var(--faint)", fontSize: 13 }}>Your command.yaml entry requires two-factor, so it can’t be turned off here.</p>
        ) : (
          <form
            className="flex flex-wrap items-end gap-2.5"
            onSubmit={(e) => {
              e.preventDefault();
              setError(null);
              start(async () => {
                const res = await authClient.twoFactor.disable({ password });
                if (res.error) return void setError(authErrorText(res.error, "Couldn’t turn it off."));
                setIsOn(false);
                setPassword("");
                toast.success("Two-factor is off");
                router.refresh();
              });
            }}
          >
            <div className="field min-w-0 flex-[1_1_200px]">
              <label htmlFor="tf-off-pw">Password, to turn it off</label>
              <input id="tf-off-pw" className="inp" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
            </div>
            <button className="pill bad" type="submit" disabled={pending} style={{ minHeight: 48 }}>
              {pending ? "Turning off…" : "Turn off two-factor"}
            </button>
            <div className="basis-full empty:hidden">{error && <FormError>{error}</FormError>}</div>
          </form>
        )}
      </div>
    );
  }

  if (!setup) {
    return (
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          setError(null);
          start(async () => {
            const res = await authClient.twoFactor.enable({ password });
            if (res.error) return void setError(authErrorText(res.error, "Couldn’t start setup."));
            if (!res.data || !("totpURI" in res.data)) return void setError("Couldn’t start authenticator-app setup.");
            setSetup({ uri: res.data.totpURI, backupCodes: res.data.backupCodes });
            setPassword("");
          });
        }}
      >
        <p className="m-0" style={{ color: "var(--muted)", fontSize: 13.5 }}>
          You’ll need an authenticator app such as 1Password, Bitwarden, Google Authenticator or Authy. Confirm your password to begin.
        </p>
        <div className="field">
          <label htmlFor="tf-pw">Password</label>
          <input id="tf-pw" className="inp" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </div>
        <FormError>{error}</FormError>
        <button className="btn" type="submit" disabled={pending}>{pending ? "Starting…" : "Continue"}</button>
      </form>
    );
  }

  const secret = new URL(setup.uri).searchParams.get("secret") ?? "";
  return (
    <form
      className="flex flex-col gap-[18px]"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        start(async () => {
          const res = await authClient.twoFactor.verifyTotp({ code: code.replace(/\s/g, "") });
          if (res.error) return void setError(authErrorText(res.error, "That code didn’t work. Check the time on your device."));
          setFinished(setup.backupCodes);
          // Update the page's status. Not on the setup page: it would redirect before the codes are saved.
          if (!onDone) router.refresh();
        });
      }}
    >
      <div className="flex items-center gap-3.5">
        <div role="img" aria-label="QR code for your authenticator app" className="flex-none" style={{ width: 128, height: 128, borderRadius: 14, background: "#FFFFFF", padding: 10 }}>
          <QRCode value={setup.uri} size={108} bgColor="#FFFFFF" fgColor="#111113" style={{ display: "block", width: "100%", height: "100%" }} aria-hidden="true" />
        </div>
        <div className="flex min-w-0 flex-col gap-1.5">
          <span style={{ fontSize: 13 }}>Scan with 1Password, Bitwarden, Google Authenticator or Authy.</span>
          <span style={{ fontSize: 12, color: "var(--faint)" }}>Can’t scan? Enter this key:</span>
          <span className="mono select-all" style={{ fontSize: 12, padding: "6px 8px", borderRadius: 8, background: "var(--card2)", overflowWrap: "anywhere" }}>
            {groupKey(secret)}
          </span>
        </div>
      </div>
      <div className="field">
        <label htmlFor="tf-code">6-digit code</label>
        <input
          id="tf-code"
          className="inp mono"
          style={{ letterSpacing: ".2em", fontSize: 15 }}
          placeholder="123 456"
          inputMode="numeric"
          autoComplete="one-time-code"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          required
          autoFocus
        />
      </div>
      <FormError>{error}</FormError>
      <button className="btn" type="submit" disabled={pending}>{pending ? "Checking…" : "Verify and turn on"}</button>
      <p className="m-0" style={{ fontSize: 12.5, color: "var(--faint)" }}>Next you’ll see 10 backup codes, once.</p>
    </form>
  );
}

/** The backup codes in a two-column grid, with copy and download. */
function BackupCodes({ codes }: { codes: string[] }) {
  const text = codes.join("\n");
  return (
    <div className="flex flex-col gap-3">
      <ol aria-label="Backup codes" className="m-0 grid list-none grid-cols-2 gap-x-4 gap-y-1.5 rounded-[16px] border border-line p-4" style={{ background: "var(--page)" }}>
        {codes.map((c) => (
          <li key={c} className="mono" style={{ fontSize: 13.5 }}>{c}</li>
        ))}
      </ol>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className="pill sm"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(text);
              toast.success("Backup codes copied");
            } catch {
              toast.error("Couldn’t copy. Select the codes instead.");
            }
          }}
        >
          <CopyIcon aria-hidden="true" />
          Copy
        </button>
        <button
          type="button"
          className="pill sm"
          onClick={() => {
            const body = `Command backup codes\nEach code works once. Keep them somewhere safe.\n\n${text}\n`;
            const url = URL.createObjectURL(new Blob([body], { type: "text/plain" }));
            const a = document.createElement("a");
            a.href = url;
            a.download = "command-backup-codes.txt";
            a.click();
            URL.revokeObjectURL(url);
          }}
        >
          <DownloadIcon aria-hidden="true" />
          Download
        </button>
      </div>
    </div>
  );
}
