// Gemini adapter: structured JSON generation and embeddings.

const BASE = "https://generativelanguage.googleapis.com/v1beta";
const DEFAULT_MODELS = "gemini-3.6-flash,gemini-3.5-flash,gemini-3.5-flash-lite";
const EMBED_MODEL = process.env.GEMINI_EMBED_MODEL || "gemini-embedding-001";

export function geminiModels() {
  return (process.env.GEMINI_MODELS || DEFAULT_MODELS).split(",").map((s) => s.trim()).filter(Boolean);
}

function key() {
  const k = process.env.GEMINI_API_KEY;
  if (!k) throw Object.assign(new Error("Server is missing its Gemini API key."), { status: 401 });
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

export const hasGemini = () => Boolean(process.env.GEMINI_API_KEY);

export async function geminiJson({ model, system, parts, schema, temperature, timeoutMs, signal }) {
  const generationConfig = { temperature, responseMimeType: "application/json", responseSchema: schema };
  if (!thinkingUnsupported) generationConfig.thinkingConfig = { thinkingLevel: "low" };
  const body = { systemInstruction: { parts: [{ text: system }] }, contents: [{ role: "user", parts }], generationConfig };
  try {
    const resp = await post(`models/${model}:generateContent`, body, timeoutMs, signal);
    return parseJson(extractText(resp));
  } catch (e) {
    if (e.status === 400 && /thinking/i.test(String(e.message)) && !thinkingUnsupported) {
      thinkingUnsupported = true;
      return geminiJson({ model, system, parts, schema, temperature, timeoutMs, signal });
    }
    throw e;
  }
}

export async function geminiEmbed(texts, taskType, timeoutMs = 12000) {
  const body = {
    requests: texts.map((t) => ({ model: `models/${EMBED_MODEL}`, content: { parts: [{ text: t }] }, taskType, outputDimensionality: 768 }))
  };
  const resp = await post(`models/${EMBED_MODEL}:batchEmbedContents`, body, timeoutMs);
  const out = (resp.embeddings || []).map((e) => e.values);
  if (out.length !== texts.length) throw new Error("Embedding count mismatch");
  return out;
}
