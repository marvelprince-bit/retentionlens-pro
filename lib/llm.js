// Provider-neutral model layer: an ordered chain of (provider, model) pairs with hedged calls,
// immediate hand-off on failure, schema validation and a post-check. OpenAI is primary when its key is set;
// Gemini follows as an automatic backup when its key is set.
import { validate } from "./schemas.js";
import { hasOpenAI, openaiJson, openaiEmbed } from "./openai.js";
import { hasGemini, geminiJson, geminiEmbed, geminiModels } from "./gemini.js";

const OPENAI_DEFAULT = "gpt-5.4-mini,gpt-5-mini";

export function chain() {
  // Alternate providers so one slow or failing provider is bypassed quickly: OpenAI, Gemini, OpenAI, Gemini...
  const o = hasOpenAI() ? (process.env.OPENAI_MODELS || OPENAI_DEFAULT).split(",").map((s) => s.trim()).filter(Boolean).map((m) => ({ provider: "openai", model: m })) : [];
  const g = hasGemini() ? geminiModels().map((m) => ({ provider: "gemini", model: m })) : [];
  const out = [];
  for (let i = 0; i < Math.max(o.length, g.length); i++) { if (o[i]) out.push(o[i]); if (g[i]) out.push(g[i]); }
  return out;
}

export const models = () => chain().map((c) => c.model);

async function attemptOnce({ provider, model, system, parts, schema, temperature, postCheck, timeoutMs, signal, effort }) {
  const call = provider === "openai" ? openaiJson : geminiJson;
  const data = await call({ model, system, parts, schema, temperature, timeoutMs, signal, effort });
  const errs = validate(schema, data);
  if (postCheck) errs.push(...postCheck(data));
  if (errs.length) throw Object.assign(new Error("schema: " + errs.slice(0, 4).join("; ")), { status: 422 });
  return data;
}

export async function generateJson({ system, parts, schema, deadline, temperature = 0.2, postCheck, hedgeMs = 12000, effort = "low" }) {
  const list = chain();
  if (!list.length) throw Object.assign(new Error("Server is missing its AI provider key."), { code: "NO_KEY" });
  const attempts = [];
  const ctrls = [];
  return await new Promise((resolve, reject) => {
    let next = 0, running = 0, settled = false, hedgeTimer = null; const retried = new Set();
    const finish = (fn, v) => { if (settled) return; settled = true; clearTimeout(hedgeTimer); ctrls.forEach((c) => c.abort()); fn(v); };
    const launch = () => {
      if (settled) return;
      if (next >= list.length) { if (running === 0) finish(reject, Object.assign(new Error("All model attempts failed."), { attempts, status: attempts.some((a) => a.status === 504) ? 504 : 502 })); return; }
      const left = deadline - Date.now();
      if (left < 5000) { if (running === 0) finish(reject, Object.assign(new Error("Ran out of time before the model answered."), { attempts, status: 504 })); return; }
      const { provider, model } = list[next++];
      const ctrl = new AbortController(); ctrls.push(ctrl);
      running++;
      const t0 = Date.now();
      attemptOnce({ provider, model, system, parts, schema, temperature, postCheck, timeoutMs: left - 1500, signal: ctrl.signal, effort })
        .then((data) => finish(resolve, { data, model, provider, attempts: [...attempts, { model, status: 200, ms: Date.now() - t0, won: true }], ms: Date.now() - t0 }))
        .catch((e) => {
          running--;
          if (settled) return;
          attempts.push({ model, status: e.status, error: String(e.message).slice(0, 200), ms: Date.now() - t0 });
          // Last model reported temporary overload: wait briefly and try it once more if time allows.
          if (next >= list.length && (e.status === 503 || e.status === 500) && !retried.has(model) && deadline - Date.now() > 12000) {
            retried.add(model); next--; setTimeout(launch, 2000); return;
          }
          launch(); // failure: hand off immediately
        });
      clearTimeout(hedgeTimer);
      hedgeTimer = setTimeout(launch, hedgeMs); // slow: start a parallel hedge
    };
    launch();
  });
}

// Embeddings come from one provider per process so document and query vectors always share a space.
export function embedProvider() { return hasOpenAI() ? "openai" : hasGemini() ? "gemini" : null; }

export async function embed(texts, taskType) {
  const p = embedProvider();
  if (p === "openai") return openaiEmbed(texts);
  if (p === "gemini") return geminiEmbed(texts, taskType);
  throw new Error("No embedding provider configured");
}
