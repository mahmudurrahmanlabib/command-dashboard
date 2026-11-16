/** Next.js runs this once when the server starts. Command applies command.yaml here. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const [{ applyConfigOnStartup }, { getDb }] = await Promise.all([import("./lib/config"), import("@command/db")]);
  await applyConfigOnStartup(getDb());
}
