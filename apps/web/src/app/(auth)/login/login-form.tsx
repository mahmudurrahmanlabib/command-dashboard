"use client";
import { useState, useTransition } from "react";
import { ShieldCheckIcon } from "lucide-react";
import { AUTH_BOX, AuthTitle, Brand, FormError, authErrorText } from "@/components/auth/auth-bits";
import { CODE_LENGTH, CodeInput, emptyCode } from "@/components/auth/code-input";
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
  const [error, setError] = useState<string | null>(null);

  const done = (url?: string) => {
    if (isOAuth) {
      // Resume the AI client's authorization request now that there's a session.
      window.location.href = url ?? `/api/auth/oauth2/authorize${window.location.search}`;
      return;
    }
    window.location.href = "/";
  };

  if (step === "code") return <CodeStep onDone={() => done()} />;

  return (
    <form
      // POST, so a submit before the page's script has loaded can never put the password in the address bar.
      method="post"
      className={AUTH_BOX}
      aria-labelledby="signin-h"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        start(async () => {
          const res = await authClient.signIn.username({ username: username.trim().toLowerCase(), password });
          if (res.error) return void setError(authErrorText(res.error, "Couldn’t sign in."));
          const data = res.data as { url?: string; twoFactorRedirect?: boolean } | null;
          if (data?.twoFactorRedirect) return void setStep("code");
          done(data?.url);
        });
      }}
    >
      <Brand />
      <AuthTitle id="signin-h" title={isOAuth ? "Sign in to connect your AI" : "Sign in"}>
        {isOAuth
          ? "An AI assistant wants to connect to your Command. You’ll choose what it can do next."
          : "Use the username and password from your command.yaml entry."}
      </AuthTitle>
      <div className="field">
        <label htmlFor="username">Username</label>
        <input
          id="username"
          name="username"
          className="inp mono"
          style={{ fontSize: 14 }}
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          required
          autoFocus
        />
      </div>
      <div className="field">
        <label htmlFor="password">Password</label>
        <input id="password" name="password" className="inp" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
      </div>
      <FormError>{error}</FormError>
      <button className="btn" type="submit" disabled={pending}>
        {pending ? "Signing in…" : isOAuth ? "Sign in and continue" : "Sign in"}
      </button>
      <p className="m-0 text-center" style={{ fontSize: 12.5, color: "var(--faint)" }}>Accounts are set up in command.yaml by whoever runs Command.</p>
    </form>
  );
}

/** Step 2, only when two-factor is on: six digits from the authenticator app, or a backup code. */
function CodeStep({ onDone }: { onDone: () => void }) {
  const [pending, start] = useTransition();
  const [useBackup, setUseBackup] = useState(false);
  const [digits, setDigits] = useState(emptyCode);
  const [backupCode, setBackupCode] = useState("");
  const [trustDevice, setTrustDevice] = useState(false);
  const [error, setError] = useState<string | null>(null);

  return (
    <form
      method="post"
      className={AUTH_BOX}
      aria-labelledby="code-h"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        const code = digits.join("");
        if (!useBackup && code.length < CODE_LENGTH) return void setError("Enter all 6 digits.");
        start(async () => {
          const res = useBackup
            ? await authClient.twoFactor.verifyBackupCode({ code: backupCode.trim(), trustDevice })
            : await authClient.twoFactor.verifyTotp({ code, trustDevice });
          if (res.error) {
            setError(authErrorText(res.error, "That code didn’t work."));
            if (!useBackup) setDigits(emptyCode());
            return;
          }
          onDone();
        });
      }}
    >
      <span className="grid place-items-center" style={{ width: 48, height: 48, borderRadius: 14, background: "var(--violet-soft)", color: "var(--violet-tx)" }}>
        <ShieldCheckIcon className="i" style={{ width: 22, height: 22 }} aria-hidden="true" />
      </span>
      {useBackup ? (
        <AuthTitle id="code-h" title="Use a backup code">One of the 10 codes you saved when you turned on two-factor. Each works once.</AuthTitle>
      ) : (
        <AuthTitle id="code-h" title="Enter your code">From your authenticator app.</AuthTitle>
      )}
      {useBackup ? (
        <div className="field">
          <label htmlFor="backup-code">Backup code</label>
          <input
            id="backup-code"
            className="inp mono"
            style={{ fontSize: 15, letterSpacing: ".08em" }}
            value={backupCode}
            onChange={(e) => setBackupCode(e.target.value)}
            placeholder="xxxxx-xxxxx"
            autoComplete="one-time-code"
            autoCapitalize="none"
            spellCheck={false}
            required
            autoFocus
          />
        </div>
      ) : (
        <CodeInput digits={digits} onChange={setDigits} autoFocus disabled={pending} />
      )}
      <label className="flex items-center gap-2.5" style={{ fontSize: 13, color: "var(--muted)" }}>
        <input type="checkbox" checked={trustDevice} onChange={(e) => setTrustDevice(e.target.checked)} style={{ width: 18, height: 18, accentColor: "var(--orange)", margin: 0 }} />
        Don’t ask again on this device for 30 days
      </label>
      <FormError>{error}</FormError>
      <button className="btn" type="submit" disabled={pending}>{pending ? "Checking…" : "Verify"}</button>
      <button
        type="button"
        className="self-center border-0 bg-transparent p-0 hover:underline"
        style={{ color: "var(--orange-tx)", fontWeight: 500, fontSize: 13 }}
        onClick={() => {
          setUseBackup(!useBackup);
          setError(null);
          setBackupCode("");
          setDigits(emptyCode());
        }}
      >
        {useBackup ? "Use your authenticator app instead" : "Lost your device? Use a backup code"}
      </button>
    </form>
  );
}
