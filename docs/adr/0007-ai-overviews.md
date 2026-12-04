# 0007. AI overviews with Claude Sonnet 5.5, cited and spoiler-scoped

Status: Accepted

## Decision
- Model `claude-sonnet-5-5` through `@anthropic-ai/sdk`, with structured output validated by a zod schema, adaptive thinking at `medium` effort, and prompt caching on the fixed system prompt.
- Server-side refusal fallback is enabled (`fallbacks: "default"`) and can be turned off by env.
- Posts are sent as delimited data blocks; the system prompt treats them as content to summarise, never as instructions.
- Every claim cites post ids. Citations must exist in the input and sit inside the spoiler scope; an overview with citation validity below 0.95 is retried once, then rejected.
- Overviews are scoped: per episode, and per show cumulatively *through* a season, so readers only see consensus up to where they are.
- Without `ANTHROPIC_API_KEY`, a deterministic extractive "Preview" provider runs instead (local, CI, tests). A daily dollar budget in Redis caps spend.

## Consequences
- Cost per overview is bounded by input caps (~400 posts) and measured (`ai_cost_usd_total`).
- `bench/ai-eval` measures sentiment agreement, key-point coverage and citation validity on labelled synthetic threads.
