import { TriangleAlertIcon } from "lucide-react";
import { AUTH_COL } from "@/components/auth/auth-bits";
import { configStatus } from "@/lib/config-status";
import { LoginForm } from "./login-form";

export const metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const params = await searchParams;
  const isOAuth = Boolean(params.client_id);
  const status = configStatus();
  return (
    <div className={AUTH_COL}>
      {status?.state === "missing" && (
        <ConfigProblem title="No command.yaml yet">
          Command reads its users and organizations from <span className="mono" style={{ color: "var(--text)" }}>command.yaml</span>. Copy{" "}
          <span className="mono" style={{ color: "var(--text)" }}>command.example.yaml</span>, add yourself, and restart.
        </ConfigProblem>
      )}
      {status?.state === "invalid" && (
        <ConfigProblem title="command.yaml wasn’t applied">The previous settings are still in effect. Details are in the server log.</ConfigProblem>
      )}
      <LoginForm isOAuth={isOAuth} />
    </div>
  );
}

function ConfigProblem({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div role="alert" className="flex gap-3 rounded-[18px] border p-4" style={{ background: "var(--amber-soft)", borderColor: "var(--line2)", fontSize: 13 }}>
      <TriangleAlertIcon className="i mt-px" style={{ color: "var(--amber-tx)" }} aria-hidden="true" />
      <div className="flex min-w-0 flex-col gap-0.5">
        <p className="m-0 font-semibold">{title}</p>
        <p className="m-0" style={{ color: "var(--muted)" }}>{children}</p>
      </div>
    </div>
  );
}
