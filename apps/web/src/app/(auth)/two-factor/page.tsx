import { redirect } from "next/navigation";
import { ShieldCheckIcon } from "lucide-react";
import { requireSignedIn } from "@/lib/session";
import { ContinueHome } from "./continue-home";

export const metadata = { title: "Set up two-factor" };

/** Where people land when their command.yaml entry has `two_factor: required` and they haven't enrolled yet. */
export default async function TwoFactorPage() {
  const { session } = await requireSignedIn();
  const user = session.user as { twoFactorEnabled?: boolean | null; twoFactorRequired?: boolean | null };
  if (user.twoFactorEnabled) redirect("/");
  return (
    <div className="rounded-2xl border bg-card p-8 shadow-sm">
      <ShieldCheckIcon className="mb-4 size-8 text-brand" />
      <h1 className="text-xl font-semibold tracking-tight">Set up two-factor authentication</h1>
      <p className="mb-6 mt-1 text-sm text-muted-foreground">
        {user.twoFactorRequired ? "Your account requires a second step at sign-in. It takes a minute." : "Add a second step at sign-in."}
      </p>
      <ContinueHome required={Boolean(user.twoFactorRequired)} />
    </div>
  );
}
