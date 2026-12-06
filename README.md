# RetentionLens Pro

Decide before you discount. RetentionLens Pro checks whether a customer retention intervention is worth funding: it extracts evidence from screenshots, CSVs and text, computes break-even economics for the proposal and alternatives, retrieves cited causes from a versioned Retention Playbook, and returns a verdict with a pilot plan.

## Architecture
- `public/` static web app (vanilla JS). `public/js/finance.js` is the deterministic finance engine, shared by browser and server.
- `api/extract.js` Stage 1: Gemini structured extraction (image, CSV, text).
- `api/analyze.js` Stage 2: hybrid retrieval over `lib/playbook.json`, Gemini structured reasoning, citation hygiene, economic verdict check.
- `lib/gemini.js` model fallback chain, retries, timeouts, JSON schema validation.
- `lib/guard.js` body limits and rate limiting (persistent when Upstash Redis env vars are set).

## Environment variables
- `GEMINI_API_KEY` (required)
- `GEMINI_MODELS` optional, comma list, default `gemini-3.8-flash,gemini-3.6-flash,gemini-3.5-flash-lite`
- `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` optional, persistent rate limits
- `RL_PER_IP_LIMIT`, `RL_WINDOW_SEC`, `RL_DAILY_CAP` optional

## Local
`RL_MOCK=1 node scripts/dev.mjs` serves the app with fixture responses.
