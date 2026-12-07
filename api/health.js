import { models, chain, embedProvider } from "../lib/llm.js";
import { playbook } from "../lib/retrieval.js";

async function probe(model, thinking) {
  const t0 = Date.now();
  const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), 25000);
  try {
    const gc = { temperature: 0, responseMimeType: "application/json" };
    if (thinking) gc.thinkingConfig = { thinkingLevel: thinking };
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: "POST", signal: ctrl.signal,
      headers: { "Content-Type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY },
      body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: 'Return {"ok":true}' }] }], generationConfig: gc })
    });
    const txt = await r.text();
    return { model, thinking: thinking || "none", status: r.status, ms: Date.now() - t0, body: r.ok ? "" : txt.slice(0, 160) };
  } catch (e) { return { model, thinking: thinking || "none", status: "timeout/err", ms: Date.now() - t0, body: String(e).slice(0, 100) }; }
  finally { clearTimeout(t); }
}

export const config = { maxDuration: 60 };

export default async function handler(req, res) {
  const out = {
    ok: true,
    key_configured: chain().length > 0,
    providers: [...new Set(chain().map((c) => c.provider))],
    embeddings: embedProvider(),
    models: models(),
    persistent_rate_limit: Boolean(process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL),
    playbook_version: playbook.version,
    playbook_entries: playbook.entries.length
  };
  if (process.env.RL_PROBE_TOKEN && req.query?.probe === process.env.RL_PROBE_TOKEN) {
    const list = String(req.query.models || "gemini-3.8-flash,gemini-3.6-flash,gemini-3.5-flash,gemini-3.5-flash-lite,gemini-2.5-flash").split(",");
    out.probe = await Promise.all(list.flatMap((m) => [probe(m, null), probe(m, "low")]));
  }
  res.status(200).json(out);
}
