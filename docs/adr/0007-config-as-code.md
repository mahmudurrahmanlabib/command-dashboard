# ADR-0007: People, organizations and accounts are declared in command.yaml

- **Status:** Accepted (2026-11-16). Replaces the sign-up, invitation and setup-wizard parts of ADR-0003. Amended by ADR-0012: the same things can also be changed in Command, and what's changed there wins.

## Context

Command is self-hosted by the person or team that runs it. Self-service sign-up and email invitations add flows (and attack surface) that a small, internal deployment doesn't need, and they need SMTP to work well. The owner asked for "fully internal" access: whoever sets Command up decides who gets in and which workspaces they see, in a file.

## Decision

1. `command.yaml` (path from `COMMAND_CONFIG`, else `./command.yaml`) declares `users`, `organizations` (with `members: { username: role }` and `ai_access`) and `connections` (provider accounts).
2. `@command/core` validates it with Zod (`commandConfigSchema`) and `syncCommandConfig` makes the database match, in one transaction. It runs on server start (`instrumentation.ts`), from `pnpm command apply`, and from the demo seed.
3. **Nothing is hard-deleted.** People who leave the file are banned and signed out (history kept). Organizations that leave it lose all memberships (data kept). Connections that leave it are disabled.
4. Passwords: `password_hash` (from `pnpm command hash-password`, Better Auth's scrypt format) is preferred. `password: ${ENV}` is allowed and hashed at apply time. A changed password deletes that user's sessions.
5. Any string may reference `${ENV_VAR}`. Missing variables fail validation. Connection credentials are encrypted with `COMMAND_ENCRYPTION_KEY`, bound to the connection id.
6. Better Auth still runs sessions, TOTP two-factor and the OAuth server for MCP. Endpoints that would change identity behind the file's back are rejected in a `before` hook: sign-up, email sign-in, password and email changes, organization create/invite/member changes, admin user management.
7. `two_factor: required` sets `user.two_factor_required`. `requireContext` sends such users to `/two-factor` until they enroll, and the hook refuses to disable it.
8. Existing rows are adopted, not duplicated: users by email on first match, connections by provider and name when they have no `config_key` yet.

## Consequences

- Adding a person or changing a role means editing the file and restarting (or `pnpm command apply`). That's deliberate: access changes are reviewable in git or wherever the file lives.
- The file can hold password hashes and `${ENV}` references, so it is git-ignored by default (`command.example.yaml` and `command.demo.yaml` are committed).
- A broken file doesn't apply. The last good state stays in effect, and the login page shows a warning.
- There is no in-app password reset. Lost passwords are fixed by whoever edits the file. Lost 2FA devices: backup codes, or the operator removes the user's `two_factor` row (documented in deploy.md).
