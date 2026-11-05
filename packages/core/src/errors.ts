export type CommandErrorCode =
  | "unauthenticated"
  | "forbidden"
  | "not_found"
  | "invalid"
  | "conflict"
  | "ai_access_disabled";

/**
 * Domain error. Messages are safe to show to users and AI clients: they never
 * contain secrets, and for inaccessible objects they say "not found" rather
 * than confirming the object exists (no cross-tenant probing).
 */
export class CommandError extends Error {
  constructor(
    public readonly code: CommandErrorCode,
    message: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "CommandError";
  }
}

export const notFound = (what: string) => new CommandError("not_found", `${what} not found`);
export const forbidden = (message = "You don't have permission to do that") => new CommandError("forbidden", message);
