// Hybrid retrieval over the versioned Retention Playbook:
// semantic similarity (Gemini embeddings) blended with keyword overlap.
// Falls back to keyword-only retrieval if the embedding call fails.
import { readFileSync } from "node:fs";
import { embed } from "./gemini.js";

const PLAYBOOK = JSON.parse(readFileSync(new URL("./playbook.json", import.meta.url), "utf8"));
export const playbook = PLAYBOOK;

const docText = (e) => `${e.title}. Applies when: ${e.applies_when} Signals: ${e.signals.join("; ")}. Trap: ${e.common_trap}`;

let docVectors = null;

const tokens = (s) => (s.toLowerCase().match(/[a-z0-9$%]+/g) || []);

function keywordScore(entry, query) {
  const q = query.toLowerCase();
  const qTokens = new Set(tokens(query));
  let hits = 0;
  for (const kw of entry.keywords) {
    if (kw.includes(" ") ? q.includes(kw) : qTokens.has(kw) || [...qTokens].some((t) => t.startsWith(kw) && kw.length > 3)) hits++;
  }
  return Math.min(1, hits / 4);
}

const cos = (a, b) => {
  let d = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) { d += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  return d / (Math.sqrt(na) * Math.sqrt(nb) || 1);
};

export async function retrieve(query, k = 5) {
  let mode = "hybrid";
  let sem = null;
  try {
    if (!docVectors) docVectors = await embed(PLAYBOOK.entries.map(docText), "RETRIEVAL_DOCUMENT");
    const [qv] = await embed([query.slice(0, 6000)], "RETRIEVAL_QUERY");
    sem = docVectors.map((dv) => cos(dv, qv));
  } catch (e) {
    mode = "keyword_fallback";
  }
  const scored = PLAYBOOK.entries.map((e, i) => {
    const kw = keywordScore(e, query);
    const s = sem ? sem[i] : null;
    const score = sem ? 0.7 * s + 0.3 * kw : kw;
    return { id: e.id, title: e.title, score: Number(score.toFixed(3)), semantic: s === null ? null : Number(s.toFixed(3)), keyword: Number(kw.toFixed(2)) };
  }).sort((a, b) => b.score - a.score);

  const top = scored.slice(0, k);
  const entries = top.map((t) => PLAYBOOK.entries.find((e) => e.id === t.id));
  return { version: PLAYBOOK.version, mode, ranked: top, entries, all_scores: scored };
}
