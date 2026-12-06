// Request guards: method, body size, rate limits (in-memory, plus persistent Upstash when configured).

const MAX_BODY = 4 * 1024 * 1024;
const PER_IP_LIMIT = Number(process.env.RL_PER_IP_LIMIT || 30);   // requests per IP per window
const WINDOW_SEC = Number(process.env.RL_WINDOW_SEC || 600);
const DAILY_CAP = Number(process.env.RL_DAILY_CAP || 1500);        // total model-backed requests per day

const mem = new Map();

function ipOf(req) {
  const xf = req.headers["x-forwarded-for"];
  return (Array.isArray(xf) ? xf[0] : (xf || "")).split(",")[0].trim() || req.socket?.remoteAddress || "unknown";
}

async function upstash(cmds) {
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (!url || !token) return null;
  const r = await fetch(`${url}/pipeline`, { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify(cmds) });
  if (!r.ok) return null;
  return r.json();
}

async function hit(key, ttl) {
  try {
    const res = await upstash([["INCR", key], ["EXPIRE", key, String(ttl), "NX"]]);
    if (res && res[0] && typeof res[0].result === "number") return { count: res[0].result, store: "persistent" };
  } catch { /* fall through to memory */ }
  const now = Date.now();
  const e = mem.get(key);
  if (!e || e.exp < now) { mem.set(key, { n: 1, exp: now + ttl * 1000 }); return { count: 1, store: "memory" }; }
  e.n++;
  return { count: e.n, store: "memory" };
}

export async function guard(req, res) {
  if (req.method !== "POST") { res.status(405).json({ error: "Use POST." }); return false; }
  const len = Number(req.headers["content-length"] || 0);
  if (len > MAX_BODY) { res.status(413).json({ error: "Upload too large. Use an image under 4 MB." }); return false; }
  if (!req.body || typeof req.body !== "object") { res.status(400).json({ error: "Request body must be JSON." }); return false; }

  const ip = ipOf(req);
  const slot = Math.floor(Date.now() / (WINDOW_SEC * 1000));
  const day = new Date().toISOString().slice(0, 10);
  const perIp = await hit(`rl:ip:${ip}:${slot}`, WINDOW_SEC);
  if (perIp.count > PER_IP_LIMIT) { res.status(429).json({ error: "Too many requests from this network. Please wait a few minutes and try again." }); return false; }
  const daily = await hit(`rl:day:${day}`, 90000);
  if (daily.count > DAILY_CAP) { res.status(429).json({ error: "Daily analysis limit reached for this pilot. Sample cases still open from saved runs." }); return false; }
  return true;
}

export function failure(res, e) {
  const status = e.code === "NO_KEY" ? 503 : e.status && e.status >= 400 && e.status < 600 ? e.status : 500;
  const friendly = e.code === "NO_KEY" ? "The analysis service is not configured yet." :
    status === 429 ? "The AI service is busy. Please try again in a moment." :
    status === 504 ? "The AI took too long to answer. Please try again." :
    "The analysis could not be completed. Please try again.";
  res.status(status).json({ error: friendly, detail: e.message, attempts: e.attempts || [] });
}

// Neutralize text that tries to close our evidence delimiters.
export const clean = (s, max) => String(s || "").replace(/<\/?\s*(evidence|instructions|system)[^>]*>/gi, "[tag removed]").slice(0, max);
