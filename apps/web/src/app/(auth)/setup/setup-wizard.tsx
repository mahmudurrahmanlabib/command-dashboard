"use client";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { CheckIcon, PlusIcon, XIcon } from "lucide-react";
import { toast } from "sonner";
import { createOrganizationAction } from "@/app/actions";
import { CopyField } from "@/components/copy-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { authClient } from "@/lib/auth-client";
import { cn } from "@/lib/utils";

const STEPS = ["Your account", "Organizations", "Connect your AI", "Done"] as const;

export function SetupWizard({ initialStep, mcpUrl }: { initialStep: 0 | 1; mcpUrl: string }) {
  const [step, setStep] = useState<number>(initialStep);
  const [pending, start] = useTransition();
  const router = useRouter();
  const [account, setAccount] = useState({ name: "", email: "", password: "" });
  const [orgNames, setOrgNames] = useState<string[]>([""]);
  const [created, setCreated] = useState<string[]>([]);

  return (
    <div className="rounded-2xl border bg-card p-8 shadow-sm">
      <ol className="mb-8 flex items-center gap-2" aria-label="Setup progress">
        {STEPS.map((label, i) => (
          <li key={label} className="flex flex-1 flex-col gap-1.5" aria-current={i === step ? "step" : undefined}>
            <span className={cn("h-1 rounded-full bg-muted", i <= step && "bg-brand")} />
            <span className={cn("text-[11px] text-muted-foreground", i === step && "font-medium text-foreground")}>{label}</span>
          </li>
        ))}
      </ol>

      {step === 0 && (
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            start(async () => {
              const res = await authClient.signUp.email(account);
              if (res.error) return void toast.error(res.error.message ?? "Couldn't create the account");
              router.refresh();
              setStep(1);
            });
          }}
        >
          <div>
            <h1 className="text-xl font-semibold tracking-tight">Welcome to Command</h1>
            <p className="mt-1 text-sm text-muted-foreground">Create the administrator account for this instance.</p>
          </div>
          <div className="grid gap-2"><Label htmlFor="name">Your name</Label><Input id="name" value={account.name} onChange={(e) => setAccount({ ...account, name: e.target.value })} required autoFocus /></div>
          <div className="grid gap-2"><Label htmlFor="email">Email</Label><Input id="email" type="email" autoComplete="email" value={account.email} onChange={(e) => setAccount({ ...account, email: e.target.value })} required /></div>
          <div className="grid gap-2">
            <Label htmlFor="password">Password</Label>
            <Input id="password" type="password" autoComplete="new-password" minLength={10} value={account.password} onChange={(e) => setAccount({ ...account, password: e.target.value })} required />
            <p className="text-xs text-muted-foreground">At least 10 characters.</p>
          </div>
          <Button type="submit" disabled={pending}>{pending ? "Creating…" : "Create account"}</Button>
        </form>
      )}

      {step === 1 && (
        <div className="grid gap-4">
          <div>
            <h1 className="text-xl font-semibold tracking-tight">Your organizations</h1>
            <p className="mt-1 text-sm text-muted-foreground">One per company or venture. Members of one never see another's resources. You can add more later.</p>
          </div>
          {orgNames.map((n, i) => (
            <div key={i} className="flex gap-2">
              <Input
                aria-label={`Organization ${i + 1}`}
                placeholder={["e.g. SovereignML", "e.g. HackersHostel", "e.g. XynosLab"][i % 3]}
                value={n}
                onChange={(e) => setOrgNames(orgNames.map((x, j) => (j === i ? e.target.value : x)))}
                disabled={created.includes(n) && !!n}
              />
              {orgNames.length > 1 && (
                <Button variant="ghost" size="icon" aria-label="Remove" onClick={() => setOrgNames(orgNames.filter((_, j) => j !== i))}><XIcon /></Button>
              )}
            </div>
          ))}
          <Button variant="outline" className="justify-self-start" onClick={() => setOrgNames([...orgNames, ""])}><PlusIcon /> Another</Button>
          <div className="flex justify-between gap-2">
            <Button variant="ghost" onClick={() => setStep(2)}>Skip</Button>
            <Button
              disabled={pending || !orgNames.some((n) => n.trim())}
              onClick={() =>
                start(async () => {
                  for (const name of orgNames.map((n) => n.trim()).filter(Boolean)) {
                    if (created.includes(name)) continue;
                    const res = await createOrganizationAction(name);
                    if (!res.ok) return void toast.error(`${name}: ${res.error}`);
                    setCreated((c) => [...c, name]);
                  }
                  setStep(2);
                })
              }
            >
              {pending ? "Creating…" : "Continue"}
            </Button>
          </div>
        </div>
      )}

      {step === 2 && (
        <div className="grid gap-4">
          <div>
            <h1 className="text-xl font-semibold tracking-tight">Connect your AI</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Add this URL as a custom connector in Claude or ChatGPT, or run the command in Claude Code. Your AI can then organize everything into dashboards, and you approve each change.
            </p>
          </div>
          <CopyField value={mcpUrl} />
          <CopyField value={`claude mcp add --transport http command ${mcpUrl}`} />
          <p className="text-xs text-muted-foreground">Optional. You can do this later from “Connect your AI” in the sidebar.</p>
          <div className="flex justify-between gap-2">
            <Button variant="ghost" onClick={() => setStep(3)}>Skip</Button>
            <Button onClick={() => setStep(3)}>Continue</Button>
          </div>
        </div>
      )}

      {step === 3 && (
        <div className="grid gap-4 text-center">
          <CheckIcon className="mx-auto size-10 rounded-full bg-success/15 p-2 text-success" />
          <h1 className="text-xl font-semibold tracking-tight">You're set</h1>
          <p className="text-sm text-muted-foreground">
            {created.length ? `Created ${created.join(", ")}. ` : ""}Add applications, invite your team, or ask your AI to build your first dashboard.
          </p>
          <Button onClick={() => { router.push("/"); router.refresh(); }}>Open Command</Button>
        </div>
      )}
    </div>
  );
}
