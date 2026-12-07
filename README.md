# RetentionLens Pro

Decide before you discount. RetentionLens Pro checks whether a customer retention intervention is worth funding: it extracts evidence from screenshots, CSVs and text, computes break-even economics for the proposal and alternatives, retrieves cited causes from a versioned Retention Playbook, and returns a verdict with a pilot plan.

## Architecture
- `public/` static web app (vanilla JS). `public/js/finance.js` is the deterministic finance engine, shared by browser and server.
- `api/extract.js` Stage 1: structured extraction (image, CSV, text).
- `api/analyze.js` Stage 2: hybrid retrieval over `lib/playbook.json`, structured reasoning, citation hygiene, economic verdict check.
- `lib/llm.js` provider-neutral model chain (OpenAI primary, Gemini backup), hedged calls, retries, timeouts, JSON schema validation.
- `lib/openai.js`, `lib/gemini.js` provider adapters (strict structured output, image input, embeddings).
- `lib/guard.js` body limits and rate limiting (persistent when Upstash Redis env vars are set).

## Environment variables
- `OPENAI_API_KEY` (primary provider)
- `OPENAI_MODELS` optional, default `gpt-5.4-mini,gpt-5-mini`
- `GEMINI_API_KEY` (optional backup provider)
- `GEMINI_MODELS` optional, comma list, default `gemini-3.8-flash,gemini-3.6-flash,gemini-3.5-flash-lite`
- `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` optional, persistent rate limits
- `RL_PER_IP_LIMIT`, `RL_WINDOW_SEC`, `RL_DAILY_CAP` optional

## Local
`RL_MOCK=1 node scripts/dev.mjs` serves the app with fixture responses.
