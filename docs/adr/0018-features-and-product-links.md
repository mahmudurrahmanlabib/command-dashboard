# ADR-0018: Features people switch on or off, and a product's app address

- **Status:** Accepted (2026-12-02). Builds on ADR-0007 (command.yaml) and ADR-0017 (dashboards).

## Context

Not every team uses every part of Command. A team that runs internal tools has no revenue or traffic to show and no shared calendar, but does want uptime, issues, recent activity and the state of its sources. Empty Money and Growth sections and a Calendar nobody uses are noise. Products also need a way back to the thing they are: the CRM, the desk app, the automation server.

## Decision

1. **Eight features** (ADR-0019 adds a ninth, content)**:** money, growth, operations, schedule (and activity), sources, products, resources (not in a product), calendar. `packages/core/src/features.ts` is the only place that knows them.
2. **Instance defaults** come from `features:` in command.yaml (`{ calendar: false, money: false }`); keys left out are on. The sync stores them in `instance_settings`.
3. **Each person's choices** live in `user_preferences.features` and win over the defaults key by key. A new person chooses on `/welcome` the first time they sign in (starting from the defaults). People who used Command before this change are marked done by the migration and never see it. Everyone changes their choices in Settings → Features. AI clients and share links have no preferences.
4. **Switching off only hides.** Dashboards keep every widget: `hiddenWidgetIds` decides what the viewer doesn't see, the canvas hides those widgets (and sections left empty) while viewing, and shows everything while editing, so saving a layout never drops a hidden widget. A widget of numbers hides only when every number in it belongs to a switched-off feature; numbers of no feature (AI cost, custom metrics) always show. Calendar off also removes the Calendar menu item, the Today agenda and meetings on Home, and the Calendar pages (which say how to turn it back on).
5. **Products have an app address** (`product.url`, http or https only, checked in core). Cards and the product page link straight to it in a new tab. `updateProduct` changes name, description and address; the slug stays.

## Consequences

- A person who switched something off can still reach its data by turning it back on; nothing is deleted.
- New features need a key here, a rule in `isWidgetHidden` if they own widgets, and a check where their pages render.
