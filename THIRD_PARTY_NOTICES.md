# Third-party notices

## Borrowed source code

**None so far.**

The Phase 0 audit of Homarr (`docs/research/homarr-audit.md`, commit `8d3ba4e8`, Apache-2.0) found nothing worth copying. Its UI is Mantine-based and its permission model is single-tenant. Command uses react-grid-layout directly, and implements its own widget registry and connector contract. Those were *informed by* Homarr's design patterns, but no Homarr code was copied.

If Homarr code is borrowed later, follow the audit's attribution steps:
1. Pin the upstream commit here.
2. Keep Homarr's copyright line: `Copyright (c) 2024 Meier Lukas, Thomas Camlong and Homarr Labs`.
3. Include the Apache-2.0 license text.
4. Add a header to each modified file saying it was changed.
5. Don't use Homarr's name or logo.

## Dependencies

Command depends on open-source packages under their own licenses. These are mostly MIT, plus Apache-2.0 for `@modelcontextprotocol/*` and `drizzle-orm`, and ISC for `lucide-react`. Run `pnpm licenses list` for the full list. Notable runtime dependencies: Next.js, React, Better Auth, Drizzle ORM, node-postgres, the MCP TypeScript SDK, react-grid-layout, Radix UI, Tailwind CSS, Zod, sonner and lucide-react.

## Icons

The UI uses lucide icons. The logo picker lets people choose icons from [homarr-labs/dashboard-icons](https://github.com/homarr-labs/dashboard-icons) (Apache-2.0), fetched at runtime from jsDelivr and stored with the organization or product that picked them. Command doesn't bundle them. The logos remain their owners' trademarks.
