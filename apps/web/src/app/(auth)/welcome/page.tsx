import { redirect } from "next/navigation";
import { FEATURES, getMyFeatures } from "@command/core";
import { AUTH_BOX, AuthTitle } from "@/components/auth/auth-bits";
import { FeatureSwitches } from "@/components/features/feature-switches";
import { requireContext } from "@/lib/session";

export const metadata = { title: "Choose what you need" };

/**
 * First sign-in (ADR-0018): a new person picks the parts of Command they need,
 * starting from this instance's defaults. People who already used Command
 * never see it; everyone changes it later in Settings → Features.
 */
export default async function WelcomePage() {
  const { ctx, db } = await requireContext();
  const state = await getMyFeatures(db, ctx);
  if (!state.needsOnboarding) redirect("/");
  return (
    <div className="mx-auto flex w-full max-w-[560px] flex-col gap-4">
      <section className={AUTH_BOX} aria-labelledby="welcome-h">
        <AuthTitle id="welcome-h" title="What do you need?">
          Turn on the parts you'll use. Everything else stays out of your way.
        </AuthTitle>
        <FeatureSwitches options={FEATURES.map((f) => ({ ...f }))} initial={state.features} defaults={state.defaults} mode="welcome" />
      </section>
    </div>
  );
}
