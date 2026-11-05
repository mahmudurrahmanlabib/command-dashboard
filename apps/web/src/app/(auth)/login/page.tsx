import { redirect } from "next/navigation";
import { userCount } from "@/lib/auth";
import { LoginForm } from "./login-form";

export const metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const params = await searchParams;
  if ((await userCount()) === 0) redirect("/setup");
  const isOAuth = Boolean(params.client_id);
  return (
    <div className="rounded-2xl border bg-card p-8 shadow-sm">
      <h1 className="text-xl font-semibold tracking-tight">{isOAuth ? "Sign in to connect your AI" : "Sign in"}</h1>
      <p className="mb-6 mt-1 text-sm text-muted-foreground">
        {isOAuth ? "An AI assistant wants to connect to your Command. You'll choose what it can do next." : "Welcome back."}
      </p>
      <LoginForm isOAuth={isOAuth} />
    </div>
  );
}
