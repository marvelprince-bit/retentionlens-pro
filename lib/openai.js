// OpenAI adapter: Chat Completions with strict JSON-schema structured output, image input, embeddings.
const BASE = "https://api.openai.com/v1";
export const OPENAI_EMBED_MODEL = process.env.OPENAI_EMBED_MODEL || "text-embedding-3-small";

export const hasOpenAI = () => Boolean(process.env.OPENAI_API_KEY);

async function post(path, body, timeoutMs, outer) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  if (outer) outer.addEventListener("abort", () => ctrl.abort(), { once: true });
  try {
    const r = await fetch(`${BASE}/${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
      body: JSON.stringify(body),
      signal: ctrl.signal
    });
    const text = await r.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* non JSON error body */ }
    if (!r.ok) {
      const msg = json?.error?.message || text.slice(0, 300);
      throw Object.assign(new Error(msg), { status: r.status, param: json?.error?.param });
    }
    return json;
  } catch (e) {
    if (e.name === "AbortError") throw Object.assign(new Error("Model call timed out."), { status: 504 });
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

const TYPE = { STRING: "string", NUMBER: "number", INTEGER: "integer", BOOLEAN: "boolean", ARRAY: "array", OBJECT: "object" };

// Convert the internal (OpenAPI-subset) schema to an OpenAI strict JSON schema.
// Strict mode requires every property to be listed in "required"; properties that were optional become nullable.
export function toStrict(s, forceNullable = false) {
  const nullable = Boolean(s.nullable) || forceNullable;
  const base = TYPE[s.type];
  const out = { type: nullable ? [base, "null"] : base };
  if (s.enum) out.enum = nullable ? [...s.enum, null] : [...s.enum];
  if (s.type === "OBJECT") {
    const req = new Set(s.required || []);
    out.properties = {};
    for (const [k, sub] of Object.entries(s.properties || {})) out.properties[k] = toStrict(sub, !req.has(k));
    out.required = Object.keys(s.properties || {});
    out.additionalProperties = false;
  }
  if (s.type === "ARRAY") out.items = toStrict(s.items);
  return out;
}

// Remove nulls that strict mode forced onto originally optional properties.
export function stripOptionalNulls(s, v) {
  if (v === null || typeof v !== "object") return v;
  if (s.type === "ARRAY") return v.map((x) => stripOptionalNulls(s.items, x));
  if (s.type === "OBJECT") {
    const req = new Set(s.required || []);
    for (const [k, sub] of Object.entries(s.properties || {})) {
      if (v[k] === null && !req.has(k) && !sub.nullable) delete v[k];
      else if (k in v) v[k] = stripOptionalNulls(sub, v[k]);
    }
  }
  return v;
}

function toMessages(system, parts) {
  const content = parts.map((p) => p.inlineData
    ? { type: "image_url", image_url: { url: `data:${p.inlineData.mimeType};base64,${p.inlineData.data}`, detail: "high" } }
    : { type: "text", text: p.text });
  return [{ role: "system", content: system }, { role: "user", content }];
}

// Reasoning effort per call. Extraction needs reading, not reasoning, so it runs with effort "none".
// If a model rejects an effort level, step down the ladder and remember it for that model.
const LADDER = { none: ["none", "minimal", null], minimal: ["minimal", null], low: ["low", null] };
const rejected = new Map(); // model -> Set of rejected effort values

export async function openaiJson({ model, system, parts, schema, timeoutMs, signal, effort = "low" }) {
  const bad = rejected.get(model) || new Set();
  const choice = (LADDER[effort] || [effort, null]).find((e) => !bad.has(e));
  const body = {
    model,
    messages: toMessages(system, parts),
    response_format: { type: "json_schema", json_schema: { name: "result", strict: true, schema: toStrict(schema) } },
    max_completion_tokens: 16000
  };
  if (choice) body.reasoning_effort = choice;
  let resp;
  try {
    resp = await post("chat/completions", body, timeoutMs, signal);
  } catch (e) {
    if (e.status === 400 && choice && /reasoning/i.test(String(e.message) + (e.param || ""))) {
      bad.add(choice); rejected.set(model, bad);
      return openaiJson({ model, system, parts, schema, timeoutMs, signal, effort });
    }
    throw e;
  }
  const c = resp?.choices?.[0];
  const msg = c?.message;
  if (msg?.refusal) throw Object.assign(new Error("Model refused: " + String(msg.refusal).slice(0, 160)), { status: 502 });
  if (!msg?.content) throw Object.assign(new Error(`Model returned no text (finish: ${c?.finish_reason || "unknown"})`), { status: 502 });
  return stripOptionalNulls(schema, JSON.parse(msg.content));
}

export async function openaiEmbed(texts, timeoutMs = 12000) {
  const resp = await post("embeddings", { model: OPENAI_EMBED_MODEL, input: texts, dimensions: 768 }, timeoutMs);
  const out = (resp.data || []).sort((a, b) => a.index - b.index).map((d) => d.embedding);
  if (out.length !== texts.length) throw new Error("Embedding count mismatch");
  return out;
}
