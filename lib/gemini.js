// Gemini REST client with model fallback, retries, timeouts and schema validation.
import { validate } from "./schemas.js";

const BASE = "https://generativelanguage.googleapis.com/v1beta";
const DEFAULT_MODELS = "gemini-3.6-flash,gemini-3.5-flash,gemini-3.5-flash-lite";
const EMBED_MODEL = process.env.GEMINI_EMBED_MODEL || "gemini-embedding-001";

export function models() {
  return (process.env.GEMINI_MODELS || DEFAULT_MODELS).split(",").map((s) => s.trim()).filter(Boolean);
}

function key() {
  const k = process.env.GEMINI_API_KEY;
  if (!k) throw Object.assign(new Error("Server is missing its Gemini API key."), { code: "NO_KEY" });
  return k;
}

async function post(path, body, timeoutMs, outer) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  if (outer) outer.addEventListener("abort", () => ctrl.abort(), { once: true });
  try {
    const r = await fetch(`${BASE}/${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key() },
      body: JSON.stringify(body),
      signal: ctrl.signal
    });
    const text = await r.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* non JSON error body */ }
    if (!r.ok) {
      const msg = json?.error?.message || text.slice(0, 300);
      throw Object.assign(new Error(msg), { status: r.status });
    }
    return json;
  } catch (e) {
    if (e.name === "AbortError") throw Object.assign(new Error("Model call timed out."), { status: 504 });
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

function extractText(resp) {
  const c = resp?.candidates?.[0];
  if (!c) throw Object.assign(new Error("Empty model response" + (resp?.promptFeedback?.blockReason ? ` (blocked: ${resp.promptFeedback.blockReason})` : "")), { status: 502 });
  const parts = c.content?.parts || [];
  const text = parts.filter((p) => typeof p.text === "string" && !p.thought).map((p) => p.text).join("");
  if (!text) throw Object.assign(new Error(`Model returned no text (finish: ${c.finishReason || "unknown"})`), { status: 502 });
  return text;
}

function parseJson(text) {
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/i, "");
  return JSON.parse(cleaned);
}

let thinkingUnsupported = false;

// Hedged model calls: start the first model; if it has not produced a valid answer within hedgeMs,
// or fails, start the next model in parallel. The first schema-valid answer wins; the rest are aborted.
async function attemptOnce({ model, system, parts, schema, temperature, postCheck, timeoutMs, signal }) {
  const generationConfig = { temperature, responseMimeType: "application/json", responseSchema: schema };
  if (!thinkingUnsupported) generationConfig.thinkingConfig = { thinkingLevel: "low" };
  const body = { systemInstruction: { parts: [{ text: system }] }, contents: [{ role: "user", parts }], generationConfig };
  try {
    const resp = await post(`models/${model}:generateContent`, body, timeoutMs, signal);
    const data = parseJson(extractText(resp));
    const errs = validate(schema, data);
    if (postCheck) errs.push(...postCheck(data));
    if (errs.length) throw Object.assign(new Error("schema: " + errs.slice(0, 4).join("; ")), { status: 422 });
    return data;
  } catch (e) {
    if (e.status === 400 && /thinking/i.test(String(e.message)) && !thinkingUnsupported) {
      thinkingUnsupported = true;
      return attemptOnce({ model, system, parts, schema, temperature, postCheck, timeoutMs, signal });
    }
    throw e;
  }
}

export async function generateJson({ system, parts, schema, deadline, temperature = 0.2, postCheck, hedgeMs = 12000 }) {
  const chain = models();
  const attempts = [];
  const ctrls = [];
  return await new Promise((resolve, reject) => {
    let next = 0, running = 0, settled = false, hedgeTimer = null; const retried = new Set();
    const finish = (fn, v) => { if (settled) return; settled = true; clearTimeout(hedgeTimer); ctrls.forEach((c) => c.abort()); fn(v); };
    const launch = () => {
      if (settled) return;
      if (next >= chain.length) { if (running === 0) finish(reject, Object.assign(new Error("All model attempts failed."), { attempts, status: attempts.some((a) => a.status === 504) ? 504 : 502 })); return; }
      const left = deadline - Date.now();
      if (left < 5000) { if (running === 0) finish(reject, Object.assign(new Error("Ran out of time before the model answered."), { attempts, status: 504 })); return; }
      const model = chain[next++];
      const ctrl = new AbortController(); ctrls.push(ctrl);
      running++;
      const t0 = Date.now();
      attemptOnce({ model, system, parts, schema, temperature, postCheck, timeoutMs: left - 1500, signal: ctrl.signal })
        .then((data) => finish(resolve, { data, model, attempts, ms: Date.now() - t0 }))
        .catch((e) => {
          running--;
          if (settled) return;
          attempts.push({ model, status: e.status, error: String(e.message).slice(0, 200), ms: Date.now() - t0 });
          if (e.code === "NO_KEY") return finish(reject, e);
          // Last model reported temporary overload: wait briefly and try it once more if time allows.
          if (next >= chain.length && (e.status === 503 || e.status === 500) && !retried.has(model) && deadline - Date.now() > 12000) {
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

export async function embed(texts, taskType, timeoutMs = 12000) {
  const body = {
    requests: texts.map((t) => ({ model: `models/${EMBED_MODEL}`, content: { parts: [{ text: t }] }, taskType, outputDimensionality: 768 }))
  };
  const resp = await post(`models/${EMBED_MODEL}:batchEmbedContents`, body, timeoutMs);
  const out = (resp.embeddings || []).map((e) => e.values);
  if (out.length !== texts.length) throw new Error("Embedding count mismatch");
  return out;
}
