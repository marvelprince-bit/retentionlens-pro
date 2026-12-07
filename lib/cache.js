// Short-term memory of identical requests (per server instance) so repeated demo runs do not spend model quota.
import { createHash } from "node:crypto";
const store = new Map();
const TTL = 6 * 3600 * 1000, MAX = 60;
export const keyOf = (kind, body) => kind + ":" + createHash("sha256").update(JSON.stringify(body)).digest("hex");
export function getCached(k) {
  const e = store.get(k);
  if (!e) return null;
  if (Date.now() - e.at > TTL) { store.delete(k); return null; }
  return JSON.parse(e.v);
}
export function setCached(k, v) {
  if (store.size >= MAX) store.delete(store.keys().next().value);
  store.set(k, { at: Date.now(), v: JSON.stringify(v) });
}
