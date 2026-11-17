import { redirect } from "next/navigation";
import { AUTH_BOX, AUTH_COL, AuthTitle } from "@/components/auth/auth-bits";
import { requireSignedIn } from "@/lib/session";
import { ContinueHome } from "./continue-home";

export const metadata = { title: "Set up two-factor" };

/** Where people land when their command.yaml entry has `two_factor: required` and they haven't enrolled yet. */
export default async function TwoFactorPage() {
  const { session } = await requireSignedIn();
  const user = session.user as { twoFactorEnabled?: boolean | null; twoFactorRequired?: boolean | null };
  if (user.twoFactorEnabled) redirect("/");
  return (
    <div className={AUTH_COL}>
      <section className={AUTH_BOX} aria-labelledby="tf-h">
        <AuthTitle id="tf-h" title="Set up two-factor">
          {user.twoFactorRequired ? "Your account requires it. It takes a minute." : "Add a second step at sign-in. It takes a minute."}
        </AuthTitle>
        <ContinueHome required={Boolean(user.twoFactorRequired)} />
      </section>
    </div>
  );
}
