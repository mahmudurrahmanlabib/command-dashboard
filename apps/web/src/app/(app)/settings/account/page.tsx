import { SessionsList } from "@/components/sessions-list";
import { requireContext } from "@/lib/session";

export const metadata = { title: "Account" };

export default async function AccountPage() {
  const { session, ctx } = await requireContext();
  return (
    <div className="grid max-w-3xl gap-10">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">Account</h1>
        <p className="mt-1 text-muted-foreground">{session.user.name} · {session.user.email}{ctx.principal.isInstanceAdmin ? " · Instance admin" : ""}</p>
      </header>
      <section className="grid gap-3">
        <h2 className="font-medium">Active sessions</h2>
        <p className="text-sm text-muted-foreground">Devices signed in to your account. Revoke any you don't recognize.</p>
        <SessionsList currentSessionId={session.session.id} />
      </section>
    </div>
  );
}
