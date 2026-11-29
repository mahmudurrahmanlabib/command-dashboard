# ADR-0015: The unified calendar

- **Status:** Accepted (2026-11-29).

## Context

People run several businesses with calendars across Google, Microsoft, Cal.com, CalDAV servers and ICS feeds, often several accounts per provider, with the same meeting appearing in more than one. They want one calendar, meeting numbers, and the ability to act on events without the providers losing their role as the source of truth.

## Decision

1. **Mirror, don't replace.** Calendar connectors sync calendars and events inside a window (default 60 days back, 180 ahead) into `calendar` and `calendar_event`, keeping each provider's ids (`external_id`, iCalendar UID, series id). Events the provider no longer returns inside the window are marked removed and pruned 90 days later; the provider stays the source of truth.
2. **Copies are merged on read.** Events group by iCalendar UID and start time, else by normalized title and times; the view lists every copy (`sources`). Overlapping busy meetings are flagged as conflicts.
3. **Visibility follows the calendar's owner.** An organization's calendars are visible with `calendar:read` there; a Personal space's only to its owner; instance-wide ones to their managers. Context tags (business, product, category: personal, professional, business) can be set per calendar and per event, and filters use them. AI clients can't read calendars.
4. **Analytics in the viewer's time zone.** The browser sends its zone in a cookie; meeting counts, hours, free and busy time within working hours, conflicts, and splits by provider, calendar, business and category are computed for that zone. Only meeting-like events count (busy, not declined or cancelled, 5 minutes to 12 hours, with other attendees, a video link or a booking).
5. **Writes go to the provider.** Create, change and cancel use the provider's API where the connector supports it (Google, Outlook, CalDAV; cancel for Cal.com bookings), with an idempotency key, by people only (`calendar:write`), audited. ICS feeds are read-only.

## Consequences

- Recurring events are expanded by providers (Google, Microsoft) or by our iCalendar parser (RRULE, EXDATE, RECURRENCE-ID, Windows time zone names) for CalDAV and ICS.
- Free/busy is computed from synced events, not from provider free/busy APIs, so it reflects only connected calendars.
