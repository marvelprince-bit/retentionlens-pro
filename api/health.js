import { models } from "../lib/gemini.js";
import { playbook } from "../lib/retrieval.js";

export default function handler(req, res) {
  res.status(200).json({
    ok: true,
    key_configured: Boolean(process.env.GEMINI_API_KEY),
    models: models(),
    persistent_rate_limit: Boolean(process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL),
    playbook_version: playbook.version,
    playbook_entries: playbook.entries.length
  });
}
