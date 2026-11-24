# ADR-0011: A personal space for every person

- **Status:** Accepted (2026-11-20)

## Context

People run things that belong to no team: a side project, a personal domain, a test server. With organizations
only declared in `command.yaml` (ADR-0007), those had nowhere to go but an organization others can see.

## Decision

- `syncCommandConfig` gives every person in `command.yaml` an organization of their own, named "Personal".
  `organization_settings.personal_for_user_id` marks it and points at its owner (unique). Its slug is
  `personal.<username>`; file slugs can't contain dots, so the two never clash.
- The person is its only member, as `owner`, on every apply. Nothing (file, UI, AI) can add anyone else.
- It is an ordinary organization everywhere else: products, resources, dashboards, rules, logos and per-org AI
  access work the same, and every query still goes through `visibleResourceCondition`. Instance admins don't see
  other people's spaces.
- `listOrganizations` returns `personal: true` and lists it first. The sidebar shows it under "Just you" with a
  person mark. The AI's organizing context carries `personal: true` so it can tell it apart from a team.
- `personal_spaces: false` in `command.yaml` turns them off: their memberships are removed and their data is
  kept, like an organization that leaves the file. A person removed from the file loses access the same way.

## Consequences

- This is the one organization that isn't declared in the file. It doesn't widen access: only its owner is ever a
  member.
- A connection can't be owned by a personal space from `command.yaml` yet. Resources reach it by hand, by "Move",
  or from a shared connection through a rule or a change set.
