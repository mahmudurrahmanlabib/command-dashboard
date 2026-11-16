import { SessionsList } from "@/components/sessions-list";
import { TwoFactorSetup } from "@/components/two-factor-setup";
import { requireContext } from "@/lib/session";

export const metadata = { title: "Account" };

export default async function AccountPage() {
  const { session, ctx } = await requireContext();
  const user = session.user as typeof session.user & { username?: string | null; twoFactorEnabled?: boolean | null; twoFactorRequired?: boolean | null };
  return (
    <div className="grid max-w-3xl gap-10">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">Account</h1>
        <p className="mt-1 text-muted-foreground">
          {user.name} · <span className="font-mono text-sm">{user.username}</span>
          {ctx.principal.isInstanceAdmin ? " · Instance admin" : ""}
        </p>
        <p className="mt-2 text-sm text-muted-foreground">Your name, password and organizations are set in command.yaml. Ask whoever runs Command to change them.</p>
      </header>
      <section className="grid gap-3">
        <h2 className="font-medium">Two-factor authentication</h2>
        <div className="rounded-xl border bg-card p-5">
          <TwoFactorSetup enabled={Boolean(user.twoFactorEnabled)} required={Boolean(user.twoFactorRequired)} />
        </div>
      </section>
      <section className="grid gap-3">
        <h2 className="font-medium">Active sessions</h2>
        <p className="text-sm text-muted-foreground">Devices signed in to your account. Revoke any you don't recognize.</p>
        <SessionsList currentSessionId={session.session.id} />
      </section>
    </div>
  );
}
