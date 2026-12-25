# ADR-0019: The content calendar, and direct AI writes to it

- **Status:** Proposed (2026-12-26). Builds on ADR-0004 (MCP), ADR-0005 (change sets) and ADR-0015 (unified calendar).

## Context

People who run several brands plan what they publish: posts per platform, who does what on which day, and ideas for later. That plan belongs beside their meetings, shared with the people who help. They also plan it in conversation with their AI, many small edits at a time. Approving each one in Review would make the plan lag behind the conversation.

## Decision

1. **One model.** A `content_item` is a post, a task or an idea, in one organization, with a brand label, a day and a brief. A `content_post` is its version for one platform: text, time, status. Brands and assignees are labels, not products or accounts, so a helper needs no sign-in.
2. **Access is membership.** `content:read` for every role, `content:write` for owners, admins and editors. To share only the content calendar, keep it in an organization that holds nothing else. A Personal space can't be shared (ADR-0011).
3. **AI clients write to it directly.** This is the one exception to ADR-0005. `save_content` needs its own scope (`content:write`), which the person grants on the consent page; tokens granted earlier don't have it. The organization's AI access must be *Read and write*. Everything else still goes through change sets.
4. **What makes that safe.** Each change keeps the version before it, and people restore any of them. AI clients must send the revision they read, so they can't write over an edit they haven't seen. Nothing is deleted, only archived. One item per call. Every write is audited with the client id. Command never publishes to a social account.
5. **On the main calendar** dated items appear as two calendars, Posts and Tasks, that anyone can hide. Posts show at their first post's time. They never count as meetings or conflicts, and open on the Content page.
6. **On dashboards** the Content schedule widget lists upcoming posts, and works in share links: day, title, brand, stage and platforms, without texts or people. Tasks and ideas are never shared this way.
7. **Import** takes a `command-content/1` JSON file. Each item carries an `externalId`; importing again adds only new ones and never changes what's there.

## Consequences

- The organization setting *Read and propose* is now *Read and write*, since it covers both.
- Days and times are wall-clock values with no time zone. A viewer in another zone sees the same "18:00".
- An AI client connected before this must be disconnected and connected again to get the new scopes.
- Text from posts reaches AI clients, so it's marked untrusted like provider metadata. An injected instruction could at worst change content items, which can be undone.
