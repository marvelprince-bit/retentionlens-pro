// SVG charts drawn only from finance-engine output. No simulated or decorative data.
import { fmt } from "./finance.js";

const C = { line: "#338ced", cost: "#e76624", gain: "#00a888", grid: "rgba(148,163,184,.16)", axis: "#8b9ab3", text: "#c9d4e5", ref: "#cbd5e1", good: "#0aac23", critical: "#dc3c3d" };
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// Round axis: a step of 1, 2, 2.5 or 5 x 10^k giving at most 5 intervals.
function niceScale(v) {
  if (!(v > 0)) return { max: 1, step: 0.25 };
  const raw = v / 5, p = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * p).find((st) => st >= raw);
  return { max: Math.ceil(v / step) * step, step };
}
const compact = (v) => (Math.abs(v) >= 1e6 ? (v / 1e6).toFixed(1).replace(/\.0$/, "") + "M" : Math.abs(v) >= 1e3 ? (v / 1e3).toFixed(Math.abs(v) >= 1e4 ? 0 : 1).replace(/\.0$/, "") + "k" : String(Math.round(v)));

// Break-even customers required at each discount level, with the lost-customer ceiling.
export function sensitivityChart(host, s) {
  if (!s || !s.points.length) { host.innerHTML = ""; return; }
  const W = 620, H = 270, m = { l: 58, r: 20, t: 20, b: 40 };
  const pw = W - m.l - m.r, ph = H - m.t - m.b;
  const xs = s.points.map((p) => p.x), xMax = Math.max(...xs);
  const cur = s.points.find((p) => p.x === Math.round(s.current));
  const finite = s.points.filter((p) => p.y !== null).map((p) => p.y);
  const anchor = Math.max(s.headroom ? s.headroom * 2 : 0, cur?.y ? cur.y * 1.12 : 0, finite.length ? Math.min(...finite) * 4 : 0);
  const sc = niceScale(anchor || (finite.length ? Math.max(...finite) : 1)), yMax = sc.max;
  const X = (x) => m.l + (x / xMax) * pw, Y = (y) => m.t + ph - (Math.min(y, yMax) / yMax) * ph;

  // Line segments only where the value is on scale; points beyond are clipped at the top edge.
  let d = "", open = false, clippedAt = null;
  for (const p of s.points) {
    if (p.y === null) { open = false; continue; }
    if (p.y > yMax) { if (open) { d += ` L${X(p.x).toFixed(1)},${Y(yMax).toFixed(1)}`; clippedAt ??= p.x; } open = false; continue; }
    d += `${open ? " L" : " M"}${X(p.x).toFixed(1)},${Y(p.y).toFixed(1)}`; open = true;
  }
  const neverFrom = s.points.find((p) => p.never)?.x;
  const ticks = []; for (let v = 0; v <= yMax + 1e-9; v += sc.step) ticks.push(v);
  const xt = []; for (let x = 0; x <= xMax; x += xMax > 40 ? 10 : 5) xt.push(x);

  let svg = `<svg viewBox="0 0 ${W} ${H}" class="chart" role="img" aria-label="Break-even customers required at each discount level${s.headroom ? `, against ${fmt.int(s.headroom)} customers lost` : ""}">`;
  ticks.forEach((t) => { svg += `<line x1="${m.l}" x2="${W - m.r}" y1="${Y(t)}" y2="${Y(t)}" stroke="${C.grid}"/><text x="${m.l - 8}" y="${Y(t) + 4}" text-anchor="end" class="ax">${compact(t)}</text>`; });
  xt.forEach((x) => { svg += `<text x="${X(x)}" y="${H - m.b + 18}" text-anchor="middle" class="ax">${x}%</text>`; });
  svg += `<text x="${m.l + pw / 2}" y="${H - 4}" text-anchor="middle" class="ax">Discount offered</text>`;
  if (s.headroom && s.headroom <= yMax) {
    svg += `<line x1="${m.l}" x2="${W - m.r}" y1="${Y(s.headroom)}" y2="${Y(s.headroom)}" stroke="${C.ref}" stroke-width="1.5" stroke-dasharray="5 4"/>`;
    svg += `<text x="${W - m.r}" y="${Y(s.headroom) - 7}" text-anchor="end" class="lbl">All lost customers: ${fmt.int(s.headroom)}</text>`;
  }
  if (neverFrom !== undefined && neverFrom <= xMax) svg += `<rect x="${X(neverFrom)}" y="${m.t}" width="${W - m.r - X(neverFrom)}" height="${ph}" fill="rgba(148,163,184,.07)"/><text x="${(X(neverFrom) + W - m.r) / 2}" y="${m.t + 16}" text-anchor="middle" class="ax">never pays back</text>`;
  svg += `<path d="${d}" fill="none" stroke="${C.line}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
  if (clippedAt !== null) svg += `<text x="${X(clippedAt) + 4}" y="${m.t + 12}" class="ax">off scale ↑</text>`;
  if (s.maxPayback !== null && s.maxPayback !== undefined) {
    const p = s.points.find((q) => q.x === s.maxPayback);
    if (p?.y !== null && p.y <= yMax) svg += `<circle cx="${X(p.x)}" cy="${Y(p.y)}" r="5" fill="${C.gain}" stroke="#0e1522" stroke-width="2"/>`;
  }
  if (cur) {
    const cy = cur.y !== null ? Y(Math.min(cur.y, yMax)) : m.t;
    svg += `<line x1="${X(cur.x)}" x2="${X(cur.x)}" y1="${m.t}" y2="${m.t + ph}" stroke="${C.cost}" stroke-width="1.5"/>`;
    svg += `<circle cx="${X(cur.x)}" cy="${cy}" r="5.5" fill="${C.cost}" stroke="#0e1522" stroke-width="2"/>`;
    const right = X(cur.x) < m.l + pw * 0.62;
    svg += `<text x="${X(cur.x) + (right ? 9 : -9)}" y="${Math.max(cy - 9, m.t + 28)}" text-anchor="${right ? "start" : "end"}" class="lbl strong">Proposal ${cur.x}%: ${cur.y === null ? "never" : fmt.int(cur.y)}</text>`;
  }
  svg += `<line class="xh" x1="0" x2="0" y1="${m.t}" y2="${m.t + ph}" stroke="${C.ref}" stroke-width="1" opacity="0"/>`;
  svg += `<rect class="hit" x="${m.l}" y="${m.t}" width="${pw}" height="${ph}" fill="transparent"/></svg>`;
  const verdict = s.maxPayback === null ? `<span class="cflag bad">✕ No discount level pays back from the customers lost</span>`
    : s.current > s.maxPayback ? `<span class="cflag bad">✕ Proposal ${s.current}% exceeds the ${s.maxPayback}% maximum that can pay back</span>`
    : `<span class="cflag ok">✓ Proposal ${s.current}% is within the ${s.maxPayback}% maximum that can pay back</span>`;
  host.innerHTML = `${svg}<div class="ctip" hidden></div><div class="cfoot">${verdict}</div>`;

  const el = host.querySelector("svg"), tip = host.querySelector(".ctip"), xh = host.querySelector(".xh");
  const move = (ev) => {
    const r = el.getBoundingClientRect(), sx = ((ev.clientX - r.left) / r.width) * W;
    const x = Math.max(0, Math.min(xMax, Math.round(((sx - m.l) / pw) * xMax)));
    const p = s.points.find((q) => q.x === x); if (!p) return;
    xh.setAttribute("x1", X(x)); xh.setAttribute("x2", X(x)); xh.setAttribute("opacity", ".6");
    tip.hidden = false;
    tip.innerHTML = `<b>${x}% discount</b><br>${p.y === null ? "Never breaks even" : `${fmt.int(p.y)} extra customers to break even`}${p.rate ? `<br>Needs ${fmt.pct(p.rate)} conversion` : ""}${s.headroom ? `<br><span>${fmt.int(s.headroom)} were lost</span>` : ""}`;
    const px = (X(x) / W) * r.width; tip.style.left = `${Math.min(Math.max(px + 12, 0), r.width - 190)}px`; tip.style.top = `12px`;
  };
  const hit = host.querySelector(".hit");
  hit.addEventListener("mousemove", move); hit.addEventListener("touchstart", (e) => move(e.touches[0]), { passive: true });
  hit.addEventListener("mouseleave", () => { tip.hidden = true; xh.setAttribute("opacity", "0"); });
}

// What the option puts at risk against the most margin it could ever recover.
export function waterfallChart(host, w, name) {
  if (!w) { host.innerHTML = ""; return; }
  const W = 620, H = 270, m = { l: 58, r: 20, t: 28, b: 52 };
  const pw = W - m.l - m.r, ph = H - m.t - m.b;
  const steps = [{ k: "Paid to customers who stay anyway", v: w.leakage, base: 0, c: C.cost }];
  if (w.fixed > 0) steps.push({ k: "Campaign and fixed cost", v: w.fixed, base: w.leakage, c: C.cost });
  steps.push({ k: "Total exposure", v: w.exposure, base: 0, c: C.cost, total: true });
  steps.push({ k: `Max margin back (all ${fmt.int(w.headroom)} return)`, v: w.recoverable, base: 0, c: C.gain });
  const sc = niceScale(Math.max(w.exposure, w.recoverable) * 1.08), yMax = sc.max;
  const Y = (v) => m.t + ph - (v / yMax) * ph;
  const bw = Math.min(92, (pw / steps.length) * 0.56), gap = pw / steps.length;
  let svg = `<svg viewBox="0 0 ${W} ${H}" class="chart" role="img" aria-label="${esc(name)}: exposure ${fmt.money(w.exposure)} against at most ${fmt.money(w.recoverable)} recoverable">`;
  for (let v = 0; v <= yMax + 1e-9; v += sc.step) { svg += `<line x1="${m.l}" x2="${W - m.r}" y1="${Y(v)}" y2="${Y(v)}" stroke="${C.grid}"/><text x="${m.l - 8}" y="${Y(v) + 4}" text-anchor="end" class="ax">$${compact(v)}</text>`; }
  steps.forEach((s, i) => {
    const cx = m.l + gap * i + gap / 2, x = cx - bw / 2, y = Y(s.base + s.v), h = Math.max(1.5, Y(s.base) - Y(s.base + s.v));
    svg += `<g class="bar" data-tip="${esc(s.k)}: ${esc(fmt.money(s.v))}"><rect x="${x}" y="${y}" width="${bw}" height="${h}" rx="4" fill="${s.c}" ${s.total ? "" : 'opacity=".92"'}/>`;
    svg += `<text x="${cx}" y="${y - 7}" text-anchor="middle" class="lbl strong">${fmt.money(s.v)}</text>`;
    const words = s.k.split(" "), lines = []; let cur = "";
    words.forEach((wd) => { if ((cur + " " + wd).trim().length > 18) { lines.push(cur.trim()); cur = wd; } else cur += " " + wd; }); lines.push(cur.trim());
    lines.slice(0, 3).forEach((ln, j) => { svg += `<text x="${cx}" y="${H - m.b + 16 + j * 13}" text-anchor="middle" class="ax">${esc(ln)}</text>`; });
    svg += `<rect x="${cx - gap / 2}" y="${m.t}" width="${gap}" height="${ph}" fill="transparent"/></g>`;
    if (i < steps.length - 1 && !steps[i + 1].total && steps[i + 1].base > 0) svg += `<line x1="${x + bw}" x2="${x + gap}" y1="${Y(s.base + s.v)}" y2="${Y(s.base + s.v)}" stroke="${C.axis}" stroke-dasharray="3 3"/>`;
  });
  svg += `</svg>`;
  const short = w.gap < 0;
  host.innerHTML = `${svg}<div class="ctip" hidden></div><div class="cfoot"><span class="cflag ${short ? "bad" : "ok"}">${short ? "✕" : "✓"} ${short ? `Even if every lost customer returns, ${fmt.money(-w.gap)} short` : `Recovers its exposure with ${fmt.money(w.gap)} to spare at full recovery`}</span></div>`;
  const tip = host.querySelector(".ctip"), el = host.querySelector("svg");
  host.querySelectorAll(".bar").forEach((g) => {
    g.addEventListener("mouseenter", () => { tip.hidden = false; tip.textContent = g.dataset.tip; });
    g.addEventListener("mousemove", (ev) => { const r = el.getBoundingClientRect(); tip.style.left = `${Math.min(ev.clientX - r.left + 12, r.width - 200)}px`; tip.style.top = `12px`; });
    g.addEventListener("mouseleave", () => { tip.hidden = true; });
  });
}
