// Gemini REST client with model fallback, retries, timeouts and schema validation.
import { validate } from "./schemas.js";

const BASE = "https://generativelanguage.googleapis.com/v1beta";
const DEFAULT_MODELS = "gemini-3.8-flash,gemini-3.6-flash,gemini-3.5-flash-lite";
const EMBED_MODEL = process.env.GEMINI_EMBED_MODEL || "gemini-embedding-001";

export function models() {
  return (process.env.GEMINI_MODELS || DEFAULT_MODELS).split(",").map((s) => s.trim()).filter(Boolean);
}

function key() {
  const k = process.env.GEMINI_API_KEY;
  if (!k) throw Object.assign(new Error("Server is missing its Gemini API key."), { code: "NO_KEY" });
  return k;
}

async function post(path, body, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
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

// Calls the model chain until a response passes schema validation or the deadline is reached.
export async function generateJson({ system, parts, schema, deadline, temperature = 0.2, postCheck }) {
  const attempts = [];
  const chain = models();
  for (const model of chain) {
    for (let tryNo = 1; tryNo <= 2; tryNo++) {
      const left = deadline - Date.now();
      if (left < 6000) {
        const err = new Error("Ran out of time before the model answered.");
        err.attempts = attempts;
        err.status = 504;
        throw err;
      }
      const generationConfig = { temperature, responseMimeType: "application/json", responseSchema: schema };
      if (!thinkingUnsupported) generationConfig.thinkingConfig = { thinkingLevel: "low" };
      const body = {
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: "user", parts }],
        generationConfig
      };
      try {
        const resp = await post(`models/${model}:generateContent`, body, Math.min(left - 2000, 45000));
        const data = parseJson(extractText(resp));
        const errs = validate(schema, data);
        if (postCheck) errs.push(...postCheck(data));
        if (errs.length) {
          attempts.push({ model, tryNo, error: "schema: " + errs.slice(0, 4).join("; ") });
          continue;
        }
        return { data, model, attempts };
      } catch (e) {
        const msg = String(e.message || e);
        if (e.status === 400 && /thinking/i.test(msg) && !thinkingUnsupported) {
          thinkingUnsupported = true;
          tryNo--; // retry same model without the thinking setting
          continue;
        }
        attempts.push({ model, tryNo, status: e.status, error: msg.slice(0, 200) });
        if (e.code === "NO_KEY") throw e;
        if (e.status === 404 || e.status === 403) break; // model not available for this key: next model
        if (e.status === 400) break;
        if (e.status === 429) await new Promise((r) => setTimeout(r, 1200));
      }
    }
  }
  const err = new Error("All model attempts failed.");
  err.attempts = attempts;
  err.status = 502;
  throw err;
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
