# ADR-0010: Design system and app shell

- **Status:** Accepted (2026-11-17)

## Context

The "Command — Core Loop" design canvas (seven screens: Home, organization dashboard, Unassigned, Review, Product, Resource, Sign-in) set a distinct look: near-black ground, large rounded cards with a cut-out corner and a round ↗ button, outlined section titles with an orange count, outlined sidebar tiles, an orange "Today" strip, and a fixed color meaning. The app was still on stock shadcn styling.

## Decision

- **Tokens use the design's names** (`--page --panel --card --card2 --line --line2 --text --muted --faint --inv --orange* --green* --amber* --blue* --violet* --teal* --red*`) in `apps/web/src/app/globals.css`. Dark is the default; `.light` on `<html>` switches (next-themes, `defaultTheme="dark"`). shadcn's semantic colors are mapped onto these tokens in `@theme`, so Radix-based dialogs, menus and selects match without restyling each component. `--muted` is a text color, as in the design; the `bg-muted` utility maps to `--card2`.
- **Color meaning:** orange = waiting for you, green = healthy or applied, violet = a rule, blue = a connector, red = missing or flagged, amber = warning.
- **Type:** Outfit for headings and numbers (`.disp`), Inter for text, JetBrains Mono for facts and ids (`.mono`), loaded with `next/font`.
- **Component classes keep the design's names** (`.nc` notched card, `.shead`, `.chip`, `.pill`, `.cbtn`, `.nav`, `.rail`, `.hc`, `.tbl`, `.fact`, …) in `@layer components`, so a screen can be checked against its artboard line by line. Small React wrappers live in `components/cmd/`.
- **Shell:** `components/shell/` holds the sidebar (General / Organize / Admin tiles with counts, organization switcher, ⌘K search, pending-proposal card, "resources organized" gauge, icon rail, phone drawer), the top bar (page content on the left, notifications and account on the right) and the Today strip. Counts and activity come from `core/overview.ts`, filtered like every other read.
- **Current organization:** a cookie (`command-org`) set by `<OrgScope>` on each page and by the switcher. Home, Unassigned and Review are "all organizations". List pages (Dashboards, Products, Resources, Rules, Connections) filter by it.
- **Provider and assistant logos** are bundled SVGs from dashboard-icons (and selfh.st for Claude) in `public/icons/`, drawn on a white disc so dark marks stay visible. Licenses are in `THIRD_PARTY_NOTICES.md`.

## Consequences

- New screens should be designed on the canvas first, then built with these tokens and classes rather than new colors.
- The shell issues a few grouped count queries per request (cached per request with React `cache`).
