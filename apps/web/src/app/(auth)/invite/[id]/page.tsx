import { eq } from "drizzle-orm";
import { getDb, schema } from "@command/db";
import { getSession } from "@/lib/session";
import { AcceptInvite } from "./accept-invite";

export const metadata = { title: "Invitation" };

export default async function InvitePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [inv] = await getDb()
    .select({ id: schema.invitation.id, email: schema.invitation.email, role: schema.invitation.role, status: schema.invitation.status, expiresAt: schema.invitation.expiresAt, orgName: schema.organization.name })
    .from(schema.invitation)
    .innerJoin(schema.organization, eq(schema.organization.id, schema.invitation.organizationId))
    .where(eq(schema.invitation.id, id));
  const session = await getSession();
  const valid = inv && inv.status === "pending" && inv.expiresAt > new Date();

  return (
    <div className="rounded-2xl border bg-card p-8 shadow-sm">
      {valid ? (
        <>
          <h1 className="text-xl font-semibold tracking-tight">Join {inv.orgName}</h1>
          <p className="mb-6 mt-1 text-sm text-muted-foreground">You've been invited as <span className="capitalize">{inv.role}</span>.</p>
          <AcceptInvite invitationId={inv.id} email={inv.email} signedInAs={session?.user.email ?? null} />
        </>
      ) : (
        <>
          <h1 className="text-xl font-semibold tracking-tight">This invitation isn't valid</h1>
          <p className="mt-1 text-sm text-muted-foreground">It may have expired or already been used. Ask the person who invited you for a new one.</p>
        </>
      )}
    </div>
  );
}
