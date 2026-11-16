import { TriangleAlertIcon } from "lucide-react";
import { configStatus } from "@/lib/config-status";
import { LoginForm } from "./login-form";

export const metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const params = await searchParams;
  const isOAuth = Boolean(params.client_id);
  const status = configStatus();
  return (
    <div className="grid gap-4">
      {status?.state === "missing" && (
        <ConfigProblem title="No command.yaml yet">
          Command reads its users and organizations from <code className="font-mono">command.yaml</code>. Copy <code className="font-mono">command.example.yaml</code>, add yourself, and restart.
        </ConfigProblem>
      )}
      {status?.state === "invalid" && (
        <ConfigProblem title="command.yaml wasn't applied">
          The previous settings are still in effect. Details are in the server log.
        </ConfigProblem>
      )}
      <div className="rounded-2xl border bg-card p-8 shadow-sm">
        <h1 className="text-xl font-semibold tracking-tight">{isOAuth ? "Sign in to connect your AI" : "Sign in"}</h1>
        <p className="mb-6 mt-1 text-sm text-muted-foreground">
          {isOAuth ? "An AI assistant wants to connect to your Command. You'll choose what it can do next." : "Use the username and password from your command.yaml entry."}
        </p>
        <LoginForm isOAuth={isOAuth} />
      </div>
    </div>
  );
}

function ConfigProblem({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div role="alert" className="flex gap-3 rounded-xl border border-warning/40 bg-warning/10 p-4 text-sm">
      <TriangleAlertIcon className="mt-0.5 size-4 shrink-0 text-warning" />
      <div>
        <p className="font-medium">{title}</p>
        <p className="mt-0.5 text-muted-foreground">{children}</p>
      </div>
    </div>
  );
}
