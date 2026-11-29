# ADR-0016: The AI command center

- **Status:** Accepted (2026-11-29). Complements ADR-0004 (MCP).

## Context

People use API providers (Anthropic, OpenAI), local and OpenAI-compatible inference servers, and agent runtimes such as Hermes. They want one place showing what's connected, its health, models, usage and cost. Many figures aren't available everywhere: consumer subscriptions (ChatGPT Plus or Pro, Claude.ai) have no API and expose no usage, and provider usage and cost need admin credentials.

## Decision

1. **Four kinds, kept apart:** API providers (Anthropic, OpenAI), inference endpoints (OpenAI-compatible), local inference (Ollama), and agent runtimes (Hermes). Consumer subscriptions are not offered as integrations, and the UI says why.
2. **Usage and cost only where reported.** Each provider states whether usage and cost are available and, if not, why (for example "needs an Admin key"). The AI page shows *unavailable* with that reason, never zero. Cost is financial data (`finance:read`). Usage and cost are stored as metric series (ADR-0014) per model, so dashboards can chart them.
3. **Agent runtimes stay external.** Hermes is read through its API: health, channels, today's requests and tokens, sessions, tools and scheduled jobs. Each agent becomes a resource (type `agent`) that can be assigned to a business or product, and links go back to Hermes for anything beyond the overview. An unreachable gateway is reported as the agent being down, not as a failed sync.
4. **Separate from MCP.** These integrations watch AI systems. MCP (ADR-0004) is how people's AI assistants work *in* Command, with propose-only writes and human approval. Neither path gives AI clients credentials, financial data or calendars.

## Consequences

- Without an Admin key the AI page shows providers and models but no usage. That's the honest state.
- Admin usage APIs lag (hours); the page says so.
