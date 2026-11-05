import { redirect } from "next/navigation";
import { userCount } from "@/lib/auth";
import { env } from "@/lib/env";
import { getSession } from "@/lib/session";
import { SetupWizard } from "./setup-wizard";

export const metadata = { title: "Set up" };

export default async function SetupPage() {
  const users = await userCount();
  const session = await getSession();
  if (users > 0 && !session) redirect("/login");
  if (session && (session.user as { role?: string | null }).role !== "admin") redirect("/");
  return <SetupWizard initialStep={users === 0 ? 0 : 1} mcpUrl={env.mcpResource} />;
}
