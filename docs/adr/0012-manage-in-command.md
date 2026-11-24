# ADR-0012: People, organizations and connections can be managed in Command too

- **Status:** Accepted (2026-11-21). Amends ADR-0007.

## Context

ADR-0007 made `command.yaml` the only way to change people, organizations, memberships and connections. The owner asked to edit their own profile and the instance's data in the UI as well, without giving up the file.

## Decision

1. **Both work, and the UI wins.** Whatever is changed in Command is marked, and `syncCommandConfig` stops overwriting that part:
   - `person_settings` (one row per person, none = all from the file): `profile_in_ui` (name, email, password), `access_in_ui` (instance admin, two-factor requirement, blocked), `created_in_ui` (added or let back in here; leaving the file doesn't block them).
   - `organization_settings`: `details_in_ui` (name, slug, AI access), `members_in_ui` (members and roles), `created_in_ui` (never detached).
   - `connection.managed_in_ui`: the file's entry is ignored and the file never disables it.
   Each apply lists what it skipped as warnings, so the operator sees where the file and Command differ.
2. **Handing back.** Instance admins can choose "Let command.yaml manage" on a person or organization, which clears the marks. The next apply takes over again.
3. **Who may (all in `packages/core`, never over MCP):**
   - Everyone: their own name, email and password (`people-admin.ts`). A password change needs the current one and signs out every other session.
   - Instance admins: add people (with a Personal space), edit anyone's details and access, set passwords, block and unblock, create organizations.
   - Organization owners and admins: rename the organization, add and remove members and change roles. Only owners make or unmake owners; someone must always be left who can manage members. Personal spaces take no members and keep their name.
   - Connection owners (`connection:manage`) and instance admins for shared ones: add, edit, turn off and remove connections (`connections-admin.ts`). Credentials are write-only, encrypted as before; leaving a field empty keeps the stored value. Removing is refused while Unassigned resources still point at it.
   - At least one unblocked instance admin always remains.
4. Better Auth's own endpoints for these changes stay closed (ADR-0007, point 6). Command's server actions do the writes through core, with an audit event for each (field names only, never values or secrets).
5. Still not here: self sign-up, invitations by email, password reset by email, and hard-deleting people (blocking keeps their history).

## Consequences

- The file is no longer the complete record of access. The Settings page shows where each person and organization is managed, and the apply warnings list the differences.
- A connection removed here but still in the file comes back on the next apply; the UI says so.
