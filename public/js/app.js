import { evaluateAll, evaluateIntervention, fmt, KINDS, economicGate, sensitivity, waterfall } from "./finance.js";
import { sensitivityChart, waterfallChart } from "./charts.js";
import { classify, scenarioEconomics, combineEconomics, conflicts, overrideCheck, assumptionDiff, rank, DO_NOTHING, LABEL } from "./decision.js";
import { scenarios, optimize, constraintCheck, mde, pilotCost, validateOutcome, investment } from "./portfolio.js";

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const clone = (o) => JSON.parse(JSON.stringify(o));
const VERSION = "2.0";

const state = {
  caseId: null, image: null, csv: null, caseInfo: null,
  extract: null, evidence: [], fi: {}, interventions: [], order: [],
  analysis: null, analyzedSig: null, saved: false, playbook: null, orig: null,
  assump: { recovery: {}, plan: 50, periods: 1, budget: null, minRoi: null },
  selected: new Set(), choice: null, recorded: null, ack: false, open: new Set(),
  outcome: null, outcomeIn: {}, outcomeExample: false
};

const FI_ROWS = [
  ["target_pool", "Customers targeted", "count"],
  ["baseline_rate", "Current rate (no action)", "%"],
  ["prior_rate", "Earlier healthy rate", "%"],
  ["value_per_conversion", "Revenue per converting customer", "$"],
  ["margin_pct", "Contribution margin", "%"]
];
const SRC = { image: "Image", csv: "CSV", text: "Text", computed: "Computed", assumed: "Assumed", missing: "Missing" };

/* ---------- utilities ---------- */
function toast(msg) { const t = $("#toast"); t.textContent = msg; t.classList.add("on"); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove("on"), 2400); }
function show(el, on) { (typeof el === "string" ? $(el) : el).classList.toggle("hidden", !on); }
function parseNum(v) { if (v === null || v === undefined) return null; const s = String(v).replace(/[$,%\s]/g, ""); if (s === "") return null; const n = Number(s); return Number.isFinite(n) ? n : null; }
const fmtRoi = (r) => (r === null || r === undefined || !isFinite(r) ? "n/a" : `${r >= 0 ? "+" : ""}${(r * 100).toFixed(0)}%`);
const money0 = (v) => (v === null || v === undefined || !isFinite(v) ? "n/a" : (v < 0 ? "-$" : "$") + Math.round(Math.abs(v)).toLocaleString("en-US"));
const TONE = { Approve: "g", "Approve pilot": "g", Consider: "a", Revise: "a", Reject: "r", Abstain: "n", Baseline: "n" };
const ICON = { Approve: "✓", "Approve pilot": "✓", Consider: "?", Revise: "↺", Reject: "✕", Abstain: "–", Baseline: "○" };
const pill = (st) => `<span class="pill ${TONE[st] || "n"}"><i aria-hidden="true">${ICON[st] || ""}</i>${esc(LABEL[st] || st)}</span>`;
const OTONE = { Scale: "g", "Continue testing": "a", Revise: "a", Stop: "r", Inconclusive: "n" };
function sig() { return JSON.stringify([state.evidence.map((e) => e.value_text), FI_ROWS.map(([k]) => state.fi[k]?.value), state.interventions.map((i) => [i.discount_pct?.value, i.per_conversion_cost?.value, i.fixed_cost?.value])]); }
function fullSig() { return sig() + JSON.stringify(state.assump); }
const effRec = (id) => (state.assump.recovery[id] ?? state.assump.plan);
const T = () => Math.max(1, state.assump.periods || 1);
function recMap() { const m = {}; state.interventions.forEach((iv) => { const r = effRec(iv.id); if (r !== null && r !== undefined) m[iv.id] = r; }); return m; }

async function api(path, body) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 70000);
  try {
    const r = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: ctrl.signal });
    let j = null;
    try { j = await r.json(); } catch { /* ignore */ }
    if (!r.ok) throw Object.assign(new Error(j?.error || `Request failed (${r.status})`), { status: r.status });
    return j;
  } catch (e) {
    if (e.name === "AbortError") throw new Error("The analysis took too long. Please try again.");
    if (e instanceof TypeError) throw new Error("Could not reach the analysis service. Check the connection and try again.");
    throw e;
  } finally { clearTimeout(t); }
}

/* ---------- intake ---------- */
async function compressImage(file) {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) throw new Error("Use a PNG, JPG or WEBP image.");
  if (file.size > 15 * 1024 * 1024) throw new Error("That image is over 15 MB.");
  const url = URL.createObjectURL(file);
  const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error("That file could not be read as an image.")); i.src = url; });
  const max = 1800, scale = Math.min(1, max / Math.max(img.width, img.height));
  const cv = document.createElement("canvas");
  cv.width = Math.round(img.width * scale); cv.height = Math.round(img.height * scale);
  const ctx = cv.getContext("2d"); ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, cv.width, cv.height); ctx.drawImage(img, 0, 0, cv.width, cv.height);
  const dataUrl = cv.toDataURL("image/jpeg", 0.86);
  URL.revokeObjectURL(url);
  return { mimeType: "image/jpeg", data: dataUrl.split(",")[1], url: dataUrl, name: file.name || "pasted image" };
}
async function setImage(file) {
  try { state.image = await compressImage(file); $("#preview").src = state.image.url; show("#preview", true); show("#rmImg", true); show("#dropEmpty", false); show("#inputError", false); }
  catch (e) { inputError(e.message); }
}
function clearImage() { state.image = null; $("#preview").removeAttribute("src"); show("#preview", false); show("#rmImg", false); show("#dropEmpty", true); }
function setCsv(name, text) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) return inputError("That CSV has no data rows.");
  const kept = lines.slice(0, 301).join("\n").slice(0, 40000);
  state.csv = { name, text: kept, rows: lines.length - 1 };
  $("#csvName").textContent = `${name} · ${state.csv.rows} rows`; show("#rmCsv", true);
}
function clearCsv() { state.csv = null; $("#csvName").textContent = ""; show("#rmCsv", false); }
function inputError(msg) { $("#inputError").textContent = msg; show("#inputError", true); }

let SAMPLES = [];
async function loadSamples() {
  SAMPLES = await (await fetch("samples/cases.json")).json();
  $("#samples").insertAdjacentHTML("beforeend", SAMPLES.map((s) => `<button class="chip" type="button" data-sample="${esc(s.id)}">${esc(s.label)}</button>`).join(""));
  $$("#samples .chip").forEach((b) => b.addEventListener("click", () => useSample(b.dataset.sample)));
}
async function useSample(id) {
  const s = SAMPLES.find((x) => x.id === id); if (!s) return;
  resetResults();
  state.caseId = id;
  $$("#samples .chip").forEach((c) => c.classList.toggle("active", c.dataset.sample === id));
  $("#situation").value = s.situation; $("#proposal").value = s.proposal;
  clearImage(); clearCsv();
  if (s.image) { const b = await (await fetch(s.image)).blob(); await setImage(new File([b], s.image.split("/").pop(), { type: b.type || "image/jpeg" })); }
  if (s.csv) { const t = await (await fetch(s.csv)).text(); setCsv(s.csv.split("/").pop(), t); }
  toast(`Demo loaded: ${s.title}`);
}

/* ---------- progress ---------- */
let timer = null;
const PSTEP = { read: [22, "Reading evidence"], econ: [48, "Pricing every option"], kb: [64, "Searching the knowledge base"], judge: [86, "Challenging the proposal"], done: [100, "Done"] };
function progress(step) { $("#progress").classList.add("on"); const [w, l] = PSTEP[step]; $("#pfill").style.width = w + "%"; $("#plabel").textContent = l; }
function startTimer() { const t0 = Date.now(); clearInterval(timer); timer = setInterval(() => { $("#elapsed").textContent = `${Math.round((Date.now() - t0) / 1000)}s`; }, 500); }
function stopProgress() { clearInterval(timer); setTimeout(() => $("#progress").classList.remove("on"), 400); }

/* ---------- advanced assumptions ---------- */
function readAdvanced() {
  const b = parseNum($("#aBudget").value), m = parseNum($("#aMinRoi").value), r = parseNum($("#aRecovery").value), p = parseNum($("#aPeriods").value);
  state.assump.budget = b !== null && b >= 0 ? b : null;
  state.assump.minRoi = m;
  state.assump.plan = r === null ? 50 : Math.min(100, Math.max(0, r));
  state.assump.periods = p === null ? 1 : Math.min(60, Math.max(1, Math.round(p)));
}
function writeAdvanced() {
  $("#aBudget").value = state.assump.budget ?? ""; $("#aMinRoi").value = state.assump.minRoi ?? "";
  $("#aRecovery").value = state.assump.plan; $("#aPeriods").value = state.assump.periods;
}

/* ---------- main flow ---------- */
async function evaluate() {
  show("#inputError", false); show("#runError", false); show("#savedNote", false);
  const situation = $("#situation").value.trim(), proposal = $("#proposal").value.trim();
  if (!state.image && !state.csv && situation.length < 15) return inputError("Add evidence: a screenshot, a CSV, or a short description of what changed.");
  if (proposal.length < 5) return inputError("Name the proposed intervention: offer, audience and budget.");
  readAdvanced();
  $("#evaluate").disabled = true; startTimer(); progress("read");
  try {
    const ex = await api("/api/extract", { image: state.image && { mimeType: state.image.mimeType, data: state.image.data }, csv: state.csv?.text, situation, proposal });
    applyExtract(ex, { situation, proposal });
    progress("econ"); await new Promise((r) => setTimeout(r, 200)); progress("kb");
    const an = await analyzeNow();
    progress("done");
    applyAnalysis(an);
    $("#s-eval").scrollIntoView({ behavior: "smooth", block: "start" });
  } catch (e) {
    const loaded = state.caseId && (await tryLoadSaved(state.caseId, e.message));
    if (!loaded) {
      $("#runError").innerHTML = `${esc(e.message)} <button class="btn sm" id="retryBtn" type="button">Try again</button>`;
      show("#runError", true); $("#retryBtn").onclick = evaluate;
    }
  } finally { stopProgress(); $("#evaluate").disabled = false; }
}
function applyExtract(ex, typed) {
  state.extract = ex;
  state.evidence = ex.evidence.map((e) => ({ ...e }));
  state.fi = clone(ex.finance_inputs);
  state.interventions = [ex.proposed_intervention, ...ex.alternatives].map(clone);
  state.caseInfo = { title: ex.case_title, business_type: ex.business_type, management_belief: ex.management_belief, situation: typed.situation, proposal: typed.proposal };
  state.orig = { fi: clone(state.fi), ivs: clone(state.interventions), assump: clone(state.assump) };
  state.assump.recovery = {}; state.selected = new Set(); state.choice = null; state.recorded = null; state.ack = false; state.open = new Set(); state.outcome = null; state.outcomeIn = {}; state.outcomeExample = false;
  const h = ex.finance_inputs?.horizon || "";
  state.periodUnit = /month/i.test(h) ? "month" : /year|annual/i.test(h) ? "year" : /quarter/i.test(h) ? "quarter" : "period";
  $("#periodUnit").textContent = state.periodUnit + "s";
}
async function analyzeNow() {
  setTimeout(() => { if ($("#progress").classList.contains("on")) progress("judge"); }, 2500);
  const body = { caseInfo: state.caseInfo, evidence: state.evidence, finance_inputs: state.fi, interventions: state.interventions };
  try { return await api("/api/analyze", body); }
  catch (e) { if (e.status === 429 || e.status === 400) throw e; return api("/api/analyze", body); }
}
function applyAnalysis(an) {
  state.analysis = an;
  state.analyzedSig = sig();
  const cl = classesNow();
  state.order = rank(allOptions().map((iv) => ({ iv, cls: cl[iv.id] }))).map((x) => x.iv.id);
  $("#results").classList.add("on");
  $$(".stepper a").forEach((a) => a.classList.remove("off"));
  renderAll();
}
async function reassess() {
  const b = $("#reassess"); b.disabled = true; b.textContent = "Re-running...";
  try { const an = await analyzeNow(); state.analysis = an; state.analyzedSig = sig(); renderAll(); toast("AI assessment updated"); }
  catch (e) { toast(e.message); }
  finally { b.disabled = false; b.textContent = "Re-run AI"; }
}
async function tryLoadSaved(id, why) {
  try {
    const r = await fetch(`samples/saved/${id}.json`, { cache: "no-store" });
    if (!r.ok) return false;
    const s = await r.json();
    applyExtract(s.extract, s.typed);
    state.saved = true;
    applyAnalysis(s.analysis);
    $("#savedNote").innerHTML = `The AI service did not respond (${esc(why)}). Showing the last verified evaluation of this demo from ${esc(s.saved_at)}. All numbers and controls are live. <button class="btn sm" id="retryLive" type="button">Retry live</button>`;
    show("#savedNote", true); $("#retryLive").onclick = evaluate;
    $("#s-eval").scrollIntoView({ behavior: "smooth", block: "start" });
    return true;
  } catch { return false; }
}

/* ---------- model helpers ---------- */
function noteFor(id) { return (state.analysis?.intervention_notes || []).find((n) => n.intervention_id === id) || null; }
function allOptions() { return [...state.interventions, DO_NOTHING]; }
function orderedOptions() { const all = allOptions(); const o = state.order.map((id) => all.find((x) => x.id === id)).filter(Boolean); all.forEach((x) => { if (!o.includes(x)) o.push(x); }); return o; }
function classesNow() {
  const out = {}; const ins = !!state.analysis?.insufficient_evidence;
  allOptions().forEach((iv) => { out[iv.id] = classify({ fi: state.fi, iv, note: noteFor(iv.id), insufficient: ins }); });
  return out;
}
function ivName(id) { return allOptions().find((x) => x.id === id)?.name || id; }
// The option the system can stand behind: never one the rules reject or cannot judge.
function recommendedId() {
  const id = state.analysis?.verdict?.recommended_intervention_id;
  const cl = classesNow();
  if (id && allOptions().some((iv) => iv.id === id) && !["Reject", "Abstain"].includes(cl[id]?.state)) return id;
  const top = rank(allOptions().map((iv) => ({ iv, cls: cl[iv.id] }))).find((x) => !x.iv.is_baseline && !["Reject", "Abstain"].includes(x.cls.state));
  return top ? top.iv.id : null;
}
function leadId() { const id = state.analysis?.verdict?.recommended_intervention_id; return id && state.interventions.some((x) => x.id === id) ? id : null; }
function econ(iv) {
  if (iv.is_baseline) return { ev: null, cost: 0, net: 0, roi: null, sc: null };
  const ev = evaluateIntervention(state.fi, iv);
  const cost = investment(ev, T());
  const sc = scenarioEconomics(state.fi, iv, effRec(iv.id), T());
  return { ev, cost, net: sc.status === "ok" ? sc.net : null, roi: sc.status === "ok" ? sc.roi : null, sc };
}
function modified(iv) {
  const o = state.orig?.ivs.find((x) => x.id === iv.id); if (!o) return false;
  return ["discount_pct", "per_conversion_cost", "fixed_cost"].some((f) => (o[f]?.value ?? null) !== (iv[f]?.value ?? null)) || state.assump.recovery[iv.id] !== undefined;
}
function selectedOptions() { return allOptions().filter((iv) => state.selected.has(iv.id)); }
function effectiveSelection() { const s = selectedOptions(); if (s.length) return s; const r = recommendedId(); return r ? allOptions().filter((x) => x.id === r) : []; }

/* ---------- render ---------- */
function renderAll() {
  if (!state.analysis) return;
  $("#caseTitle").textContent = state.caseInfo?.title || "";
  renderFlags(); renderVerdict(); renderKpis(); renderCharts(); renderWhy(); renderAudit();
  renderTable(); renderAlloc(); renderAuth(); renderReceipt(); renderPilot(); renderOutcome(); renderMeta(); updateStale();
}
// Light refresh after an assumption changes: never rebuilds inputs the user is typing in.
function refresh() {
  if (!state.analysis) return;
  renderVerdict(); renderKpis(); renderCharts(); updateTableNumbers(); updateAllocOut(); updateAuthOut(); renderReceipt(); renderPilot(); if (state.outcome) runOutcome(true); renderAuditCalc(); updateStale();
}

function renderFlags() {
  const a = state.analysis; const out = [];
  const inj = (state.extract?.instructions_in_evidence || []).filter((x) => typeof x === "string" && x.trim().length > 2 && !/^\s*((none|n\/?a|nil|null|nothing)\b[^a-z]*(detected|found|present|identified)?|no\b[a-z ]{0,40}\b(detected|found|present|identified))[.\s]*$/i.test(x.trim()));
  if (inj.length) out.push(`<div class="alert warn"><b>Hidden instructions ignored.</b> The evidence contained text trying to steer the result ("${esc(inj[0].slice(0, 110))}"). It was treated as data only.</div>`);
  if (a.insufficient_evidence) out.push(`<div class="alert warn"><b>Insufficient evidence.</b> To decide responsibly, provide: ${esc((a.sharpening_questions || []).slice(0, 3).join(" · ") || "the missing figures")}</div>`);
  $("#flags").innerHTML = out.join("");
}

function renderVerdict() {
  const a = state.analysis, v = a.verdict, cl = classesNow();
  const st = cl.P?.state || "Abstain";
  const rid = recommendedId();
  const constrained = cl.P?.constrained ? `<p class="muted sm">AI proposed ${esc(LABEL[cl.P.ai] || cl.P.ai)}. ${esc(cl.P.ceiling?.reason || "")}</p>` : "";
  $("#verdict").innerHTML = `<div class="vbadge ${TONE[st] || "n"}"><small>Proposal</small><b><span aria-hidden="true">${ICON[st]}</span>${esc(LABEL[st])}</b></div>
    <div class="vtext"><h3>${esc(shorten(v.headline, 130))}</h3>
    <p>${rid && rid !== "P" ? `Recommended instead: <b>${esc(ivName(rid))}</b> ${pill(cl[rid]?.state)}` : rid === "P" ? `Recommended: <b>${esc(ivName(rid))}</b>` : `No option can be funded on this evidence yet.${leadId() && leadId() !== "P" ? ` Worth investigating: <b>${esc(ivName(leadId()))}</b>.` : ""}`}</p>${constrained}</div>`;
}

function renderKpis() {
  const rid = recommendedId(); const cl = classesNow();
  const iv = rid ? allOptions().find((x) => x.id === rid) : null;
  const e = iv ? econ(iv) : null;
  const ev = e?.ev;
  const be = !ev ? "n/a" : ev.status === "ok" ? fmt.int(ev.break_even_rounded) : ev.status === "cannot_break_even" ? "Never" : "Input needed";
  const tiles = [
    ["Recommended action", iv ? `${esc(LABEL[cl[rid].state])}: ${esc(shorten(iv.name, 34))}` : "Gather evidence", iv ? "AI view, capped by rules" : "answer the open questions first", "t"],
    ["Investment", e?.cost !== null && e?.cost !== undefined ? money0(e.cost) : "Input needed", T() > 1 ? `over ${T()} ${state.periodUnit}s` : "cost at risk"],
    ["Projected profit", e?.net !== null && e?.net !== undefined ? `<span class="${e.net >= 0 ? "pos" : "neg"}">${money0(e.net)}</span>` : "n/a", `at ${effRec(rid)}% recovery (assumption)`],
    ["ROI", e?.roi !== null && e?.roi !== undefined ? `<span class="${e.roi >= 0 ? "pos" : "neg"}">${fmtRoi(e.roi)}</span>` : "n/a", "same assumption"],
    ["Break-even", be, ev?.headroom !== undefined && ev?.status === "ok" ? `customers of ${fmt.int(ev.headroom)} lost` : "extra customers needed"]
  ];
  $("#kpis").innerHTML = tiles.map(([l, v, s, t]) => `<div class="kpi"><span>${l}</span><b class="${t || ""}">${v}</b><em>${esc(s)}</em></div>`).join("");
}

function renderCharts() {
  const opts = orderedOptions().filter((x) => !x.is_baseline);
  const rows = opts.map((iv) => ({ iv, e: econ(iv) }));
  const lost = rows.find((r) => r.e.ev?.headroom !== undefined)?.e.ev.headroom;
  const ok = rows.filter((r) => r.e.ev?.status === "ok");
  const max = Math.max(lost || 0, ...ok.map((r) => Math.min(r.e.ev.break_even_rounded, (lost || 1) * 3))) * 1.08 || 1;
  const pct = (x) => Math.max(0.8, Math.min(100, (x / max) * 100));
  $("#paybackChart").innerHTML = rows.length ? rows.map(({ iv, e }) => {
    const ev = e.ev; let bar = "", val = "";
    if (ev?.status === "ok") { const pays = lost === undefined ? null : ev.break_even_rounded <= lost; bar = `<i style="width:${pct(ev.break_even_rounded)}%"></i>`; val = `${fmt.int(ev.break_even_rounded)}<small class="${pays === null ? "muted" : pays ? "pos" : "neg"}">${pays === null ? "" : pays ? "✓ can pay back" : "✕ cannot"}</small>`; }
    else if (ev?.status === "cannot_break_even") val = `Never<small class="neg">✕ cannot</small>`;
    else val = `<small class="muted">input needed</small>`;
    return `<div class="brow"><span class="nm" title="${esc(iv.name)}">${esc(iv.name)}</span><div class="btrack">${bar}${lost !== undefined ? `<u style="left:${pct(lost)}%"></u>` : ""}</div><span class="v">${val}</span></div>`;
  }).join("") + (lost !== undefined ? `<div class="ckey"><span class="dash"></span>${fmt.int(lost)} customers lost: the most any option can win back</div>` : "") : `<p class="empty">No options to compare.</p>`;

  const sc = rows.map(({ iv }) => ({ iv, s: scenarios(state.fi, iv, effRec(iv.id), T()) }));
  const vals = sc.filter((x) => x.s).flatMap((x) => [x.s.conservative.net, x.s.optimistic.net, 0]);
  if (!vals.length) { $("#rangeChart").innerHTML = `<p class="empty">Enter missing costs to see profit ranges.</p>`; return; }
  const lo = Math.min(...vals), hi = Math.max(...vals), span = hi - lo || 1;
  const X = (v) => ((v - lo) / span) * 100;
  $("#rangeChart").innerHTML = sc.map(({ iv, s }) => `<div class="brow"><span class="nm" title="${esc(iv.name)}">${esc(iv.name)}</span>
    <div class="rtrack"><span class="z" style="left:${X(0)}%"></span>${s ? `<i style="left:${Math.min(X(s.conservative.net), X(s.optimistic.net))}%;width:${Math.max(1, Math.abs(X(s.optimistic.net) - X(s.conservative.net)))}%"></i><b style="left:${X(s.base.net)}%"></b>` : ""}</div>
    <span class="v ${s ? (s.base.net >= 0 ? "pos" : "neg") : ""}">${s ? money0(s.base.net) : `<small class="muted">input needed</small>`}</span></div>`).join("")
    + `<div class="ckey"><span class="sw" style="background:#a9c9ef"></span>${state.assump.plan / 2}% to ${Math.min(100, state.assump.plan * 1.5)}% recovery <span class="sw" style="background:var(--s1);width:3px"></span>at ${state.assump.plan}% · line marks $0</div>`;
}

function renderWhy() {
  const a = state.analysis;
  const hs = a.hypotheses || [];
  $("#whySum").textContent = hs[0] ? `${hs[0].cause} · ${hs[0].confidence} confidence` : "";
  $("#why").innerHTML = `<div class="sub">Likely causes</div>${hs.slice(0, 3).map((h) => `<div class="hyp"><div class="h"><span>${h.rank}. ${esc(h.cause)}</span><span class="pill ${h.confidence === "High" ? "g" : h.confidence === "Medium" ? "a" : "n"}">${esc(h.confidence)}</span></div>
      <p>${esc(h.reasoning)}</p><p class="sm"><b>Would change the view:</b> ${esc(h.would_change_my_mind)}</p>${cites(h.evidence_ids, [], h.playbook_ids)}</div>`).join("") || `<p class="muted">No cause could be identified from the evidence.</p>`}
    <div class="sub">Case against the proposal</div><ul class="clean">${(a.case_against_proposal || []).map((x) => `<li>${esc(x)}</li>`).join("")}</ul>`;
  bindCites($("#why"));
}
function cites(sup, con, kb) {
  return `<div class="cites">${(sup || []).map((id) => `<button class="cite sup" type="button" data-ev="${esc(id)}" title="${esc(state.evidence.find((e) => e.id === id)?.label || "Supports")}">${esc(id)}</button>`).join("")}${(con || []).map((id) => `<button class="cite con" type="button" data-ev="${esc(id)}" title="Contradicts: ${esc(state.evidence.find((e) => e.id === id)?.label || "")}">✕ ${esc(id)}</button>`).join("")}${(kb || []).map((id) => `<button class="cite kb" type="button" data-kb="${esc(id)}">${esc(id)} ${esc(kbTitle(id))}</button>`).join("")}</div>`;
}
function bindCites(root) {
  $$("[data-ev]", root).forEach((b) => b.onclick = (e) => { e.stopPropagation(); $("#auditBox").open = true; const r = document.getElementById(`ev-${b.dataset.ev}`); if (r) { r.scrollIntoView({ behavior: "smooth", block: "center" }); r.classList.add("hl"); setTimeout(() => r.classList.remove("hl"), 1800); } });
  $$("[data-kb]", root).forEach((b) => b.onclick = (e) => { e.stopPropagation(); openKb(b.dataset.kb); });
}
function kbTitle(id) { return state.playbook?.entries.find((e) => e.id === id)?.title || ""; }

function renderAudit() {
  const r = state.analysis.retrieval || { ranked: [], version: "" };
  $("#audit").innerHTML = `<div class="sub">Model inputs</div><div class="tablewrap"><table class="t" id="fiTable"></table></div>
    <div class="sub">Evidence <span class="muted">${state.evidence.length} figures</span></div><div class="tablewrap"><table class="t" id="evTable"></table></div>
    <div id="extractWarn"></div>
    <div class="sub">Knowledge base retrieved <span class="muted">v${esc(r.version)} · ${r.mode === "hybrid" ? "semantic + keyword" : "keyword only"}</span></div>
    <div>${r.ranked.map((x) => `<div class="kbr"><div class="top2"><span><button class="cite kb" type="button" data-kb="${esc(x.id)}">${esc(x.id)}</button> ${esc(x.title)} ${x.cited ? `<span class="tag ed">cited</span>` : `<span class="tag">retrieved</span>`}</span><span class="muted sm">${x.score.toFixed(2)}<span class="score"><i style="width:${Math.max(4, Math.min(100, x.score * 100))}%"></i></span></span></div></div>`).join("")}</div>
    <div class="sub">Calculations</div><div id="auditCalc"></div>
    <div class="charts2"><figure class="chartcard" id="sensCard"><figcaption>Proposal break-even by discount level</figcaption><div id="sensChart" class="chost"></div></figure><figure class="chartcard" id="wfCard"><figcaption>Proposal exposure vs recoverable margin</figcaption><div id="wfChart" class="chost"></div></figure></div>
    <div class="sub">Assumption changes</div><div id="diffBox"></div>`;
  renderEvidenceTables(); renderAuditCalc(); bindCites($("#audit"));
}
function renderEvidenceTables() {
  $("#fiTable").innerHTML = `<tr><th>Input</th><th>Value</th><th>Source</th></tr>` + FI_ROWS.map(([k, label, unit]) => {
    const f = state.fi[k] || { value: null, source: "missing" }; const miss = f.value === null || f.value === "";
    return `<tr><td>${esc(label)}<div class="muted sm">${esc(f.note || "")}</div></td><td><input class="num ${miss && k !== "prior_rate" ? "need" : ""} ${f.edited ? "mod" : ""}" inputmode="decimal" data-fi="${k}" data-k="fi-${k}" value="${esc(f.value ?? "")}" aria-label="${esc(label)}"> <span class="muted sm">${unit}</span></td><td><span class="tag ${f.edited ? "ed" : miss ? "miss" : ""}">${f.edited ? "Edited" : SRC[miss ? "missing" : f.source] || f.source}</span></td></tr>`;
  }).join("");
  $("#evTable").innerHTML = `<tr><th>ID</th><th>Fact</th><th>Value</th><th>Source</th></tr>` + state.evidence.map((e, i) => `<tr id="ev-${esc(e.id)}"><td>${esc(e.id)}</td><td>${esc(e.label)}</td><td><input data-evi="${i}" data-k="ev-${i}" value="${esc(e.value_text)}" aria-label="Value for ${esc(e.label)}"></td><td title="${esc(e.location)}"><span class="tag ${e.edited ? "ed" : ""}">${e.edited ? "Edited" : SRC[e.source] || e.source}</span></td></tr>`).join("");
  const w = state.extract?.extraction_warnings || [];
  $("#extractWarn").innerHTML = w.length ? `<div class="alert warn">${w.map(esc).join(" ")}</div>` : "";
  $$("#fiTable input").forEach((inp) => inp.addEventListener("input", (e) => {
    const k = e.target.dataset.fi, v = parseNum(e.target.value);
    state.fi[k] = { ...(state.fi[k] || {}), value: v, source: v === null ? "missing" : (state.fi[k]?.source === "missing" ? "text" : state.fi[k]?.source), edited: true };
    e.target.classList.add("mod"); refresh();
  }));
  $$("#evTable input").forEach((inp) => inp.addEventListener("input", (e) => {
    const ev = state.evidence[Number(e.target.dataset.evi)]; ev.value_text = e.target.value; ev.value_number = parseNum(e.target.value); ev.edited = true; updateStale();
  }));
}
function renderAuditCalc() {
  if (!$("#auditCalc")) return;
  const rows = state.interventions.map((iv) => ({ iv, ev: evaluateIntervention(state.fi, iv) }));
  $("#auditCalc").innerHTML = `<div class="tablewrap"><table class="t"><tr><th>Option</th><th>Cost per converting customer</th><th>Leakage</th><th>Fixed</th><th>Investment</th><th>Margin per extra customer</th><th>Break-even</th><th>Pilot per group</th></tr>${rows.map(({ iv, ev }) => ev.status === "ok" || ev.status === "cannot_break_even"
    ? `<tr><td>${esc(iv.name)}</td><td>${fmt.money(ev.per_conversion_cost)}</td><td>${money0(ev.leakage)}</td><td>${money0(ev.fixed_cost)}</td><td>${money0(investment(ev, T()))}</td><td>${fmt.money(ev.unit_margin_after)}</td><td>${ev.status === "ok" ? fmt.int(ev.break_even_rounded) : "Never"}</td><td>${ev.pilot ? fmt.int(ev.pilot.n_per_arm) : "n/a"}</td></tr>`
    : `<tr><td>${esc(iv.name)}</td><td colspan="7" class="muted">${ev.status === "missing_cost" ? "Cost not provided; no value assumed" : "Base inputs missing"}</td></tr>`).join("")}</table></div>`;
  const P = state.interventions.find((i) => i.id === "P");
  const s = P ? sensitivity(state.fi, P, 30) : null; const w = waterfall(P ? evaluateIntervention(state.fi, P) : null);
  show("#sensCard", !!s); show("#wfCard", !!w);
  if (s) sensitivityChart($("#sensChart"), s);
  if (w) waterfallChart($("#wfChart"), w, P.name);
  const d = assumptionDiff(state.orig?.fi, state.fi, state.orig?.ivs, state.interventions);
  const extra = [];
  Object.entries(state.assump.recovery).forEach(([id, v]) => extra.push({ item: `${ivName(id)}: expected recovery`, from: `${state.assump.plan}% (plan)`, to: `${v}%` }));
  ["budget", "minRoi", "plan", "periods"].forEach((k) => { if ((state.orig?.assump?.[k] ?? null) !== (state.assump[k] ?? null)) extra.push({ item: { budget: "Budget", minRoi: "Minimum ROI", plan: "Expected recovery (plan)", periods: "Effect duration" }[k], from: state.orig?.assump?.[k] ?? "none", to: state.assump[k] ?? "none" }); });
  const all = [...d, ...extra];
  if ($("#diffBox")) $("#diffBox").innerHTML = all.length ? `<table class="t"><tr><th>Item</th><th>Original</th><th>Now</th></tr>${all.map((r) => `<tr><td>${esc(r.item)}</td><td>${esc(r.from ?? "missing")}</td><td><span class="tag ed">${esc(r.to ?? "cleared")}</span></td></tr>`).join("")}</table><p class="muted sm">Changing assumptions never changes evidence strength or the AI assessment.</p>` : `<p class="muted sm">No changes from the extracted evidence.</p>`;
}

/* ---------- decide: comparison table ---------- */
const KIND_LABEL = { discount_pct: "Discount", per_conversion_cost: "Per-customer cost", fixed_only: "One-off fix" };
function renderTable() {
  const rid = recommendedId();
  const rows = orderedOptions().map((iv) => {
    const sel = state.selected.has(iv.id), open = state.open.has(iv.id);
    const ty = iv.is_baseline ? "Reference" : `${iv.is_proposed ? "Management proposal · " : ""}${KIND_LABEL[iv.kind] || ""}`;
    return `<tr class="row ${sel ? "sel" : ""} ${open ? "open" : ""} ${iv.id === rid ? "airec" : ""}" data-row="${esc(iv.id)}">
      <td><input type="checkbox" data-sel="${esc(iv.id)}" ${sel ? "checked" : ""} aria-label="Select ${esc(iv.name)}"></td>
      <td><span class="nm">${esc(iv.name)}</span><span class="mod-dot ${modified(iv) ? "" : "hidden"}" id="md-${esc(iv.id)}" title="Assumptions modified"></span><span class="ty">${esc(ty)}</span></td>
      <td class="n" id="cc-${esc(iv.id)}"></td><td class="n" id="cp-${esc(iv.id)}"></td><td class="n" id="cr-${esc(iv.id)}"></td><td id="cs-${esc(iv.id)}"></td>
      <td><button class="xbtn" type="button" data-x="${esc(iv.id)}" aria-expanded="${open}" aria-label="Details for ${esc(iv.name)}">›</button></td></tr>
      ${open ? `<tr class="det" data-det="${esc(iv.id)}"><td colspan="7">${detailHtml(iv)}</td></tr>` : ""}`;
  }).join("");
  $("#cmp").innerHTML = `<thead><tr><th></th><th>Intervention</th><th class="n">Cost</th><th class="n">Projected profit</th><th class="n">ROI</th><th>Recommendation</th><th></th></tr></thead><tbody>${rows}</tbody>`;
  $$("#cmp [data-sel]").forEach((cb) => cb.addEventListener("click", (e) => e.stopPropagation()));
  $$("#cmp [data-sel]").forEach((cb) => cb.onchange = () => { if (cb.checked) state.selected.add(cb.dataset.sel); else state.selected.delete(cb.dataset.sel); state.ack = false; cb.closest("tr").classList.toggle("sel", cb.checked); updateAuthOut(); updateSelCount(); });
  $$("#cmp tr.row").forEach((tr) => tr.onclick = () => toggleRow(tr.dataset.row));
  $$("#cmp [data-det]").forEach(bindDetail);
  updateTableNumbers(); updateSelCount();
}
function toggleRow(id) { if (state.open.has(id)) state.open.delete(id); else state.open.add(id); renderTable(); }
function updateSelCount() { const n = state.selected.size; $("#selCount").textContent = n ? `${n} selected` : "Nothing selected: decisions apply to the recommended option"; }
function updateTableNumbers() {
  const cl = classesNow();
  allOptions().forEach((iv) => {
    const e = econ(iv); const c = cl[iv.id];
    const cc = $(`#cc-${CSS.escape(iv.id)}`); if (!cc) return;
    cc.innerHTML = iv.is_baseline ? "$0" : e.cost !== null ? money0(e.cost) : `<span class="muted">input needed</span>`;
    $(`#cp-${CSS.escape(iv.id)}`).innerHTML = iv.is_baseline ? "$0" : e.net !== null ? `<span class="${e.net >= 0 ? "pos" : "neg"}">${money0(e.net)}</span>` : `<span class="muted">n/a</span>`;
    $(`#cr-${CSS.escape(iv.id)}`).innerHTML = iv.is_baseline ? `<span class="muted">reference</span>` : e.roi !== null ? `<span class="${e.roi >= 0 ? "pos" : "neg"}">${fmtRoi(e.roi)}</span>` : `<span class="muted">n/a</span>`;
    $(`#cs-${CSS.escape(iv.id)}`).innerHTML = pill(c.state);
    const md = $(`#md-${CSS.escape(iv.id)}`); if (md) md.classList.toggle("hidden", !modified(iv));
    const out = $(`#do-${CSS.escape(iv.id)}`); if (out) out.innerHTML = detailOut(iv);
    const lay = $(`#dl-${CSS.escape(iv.id)}`); if (lay) lay.innerHTML = layersHtml(iv);
  });
}
function costField(iv, f, label, unit) {
  const c = iv[f]; const need = c?.status === "needs_input" || c?.value === null || c?.value === undefined;
  return `<div class="fld"><span>${label} ${c?.status === "illustrative" ? `<span class="tip" tabindex="0" data-tip="${esc(c.basis || "Illustrative estimate")}">est.</span>` : ""}</span><input class="num ${need ? "need" : ""}" inputmode="decimal" data-cost="${f}" data-iv="${esc(iv.id)}" data-k="c-${esc(iv.id)}-${f}" value="${esc(c?.value ?? "")}" placeholder="${unit}"></div>`;
}
function detailHtml(iv) {
  if (iv.is_baseline) return `<div class="detg"><div><h5>Do nothing</h5><p class="why2">No spend. The rate stays at ${esc(state.fi.baseline_rate?.value ?? "n/a")}%. Every option is measured against this.</p></div><div></div><div></div></div>`;
  const r = effRec(iv.id);
  return `<div class="detg">
    <div><h5>Assumptions</h5>
      ${iv.kind === "discount_pct" ? costField(iv, "discount_pct", "Discount", "%") : ""}${iv.kind === "per_conversion_cost" ? costField(iv, "per_conversion_cost", "Cost per customer", "$") : ""}${costField(iv, "fixed_cost", "Fixed cost", "$")}
      <div class="fld"><span>Expected recovery <span class="muted">% of lost</span></span><input class="num ${state.assump.recovery[iv.id] !== undefined ? "mod" : ""}" inputmode="decimal" data-rec="${esc(iv.id)}" data-k="r-${esc(iv.id)}" value="${esc(r)}"></div>
      <input type="range" class="rng" min="0" max="100" step="5" value="${esc(r)}" data-recr="${esc(iv.id)}" aria-label="Expected recovery for ${esc(iv.name)}">
      <div class="resetrow"><button class="btn sm ghost" type="button" data-reset="${esc(iv.id)}">Reset</button></div></div>
    <div><h5>Economics</h5><div id="do-${esc(iv.id)}">${detailOut(iv)}</div></div>
    <div><h5>Assessment</h5><div id="dl-${esc(iv.id)}">${layersHtml(iv)}</div></div></div>`;
}
function detailOut(iv) {
  const e = econ(iv), ev = e.ev;
  if (!ev || (ev.status !== "ok" && ev.status !== "cannot_break_even")) return `<p class="${ev?.invalid ? "neg" : "muted"} sm">${ev?.invalid ? esc(ev.notes.join(" ")) : ev?.status === "missing_cost" ? "Enter the cost to price this option. No value is assumed." : "Base inputs missing."}</p>`;
  const s = scenarios(state.fi, iv, effRec(iv.id), T());
  return `<div class="line"><span>Investment</span><b>${money0(e.cost)}</b></div>
    <div class="line"><span>Paid to customers who stay anyway</span><b>${money0(ev.leakage * T())}</b></div>
    <div class="line"><span>Break-even</span><b>${ev.status === "ok" ? `${fmt.int(ev.break_even_rounded)}${ev.headroom !== undefined ? ` of ${fmt.int(ev.headroom)} lost` : ""}` : "Never"}</b></div>
    ${ev.share_of_headroom != null ? `<div class="line"><span>Recovery needed</span><b>${fmt.ratio(ev.share_of_headroom)}</b></div>` : ""}
    ${s ? `<div class="line"><span>Profit: low · base · high</span><b>${money0(s.conservative.net)} · ${money0(s.base.net)} · ${money0(s.optimistic.net)}</b></div>` : ""}
    <div class="line"><span>Pilot size</span><b>${ev.pilot ? `${fmt.int(ev.pilot.n_per_arm)} per group` : "n/a"}</b></div>`;
}
function layersHtml(iv) {
  if (iv.is_baseline) return "";
  const c = classesNow()[iv.id], n = noteFor(iv.id), e = econ(iv);
  const gate = c.ev ? economicGate(c.ev) : { ok: null };
  const cons = constraintCheck({ cost: e.cost, roi: e.roi, budget: state.assump.budget, minRoi: state.assump.minRoi });
  return `<div class="layers"><div><span>AI</span>${c.ai ? pill(c.ai) : `<span class="muted sm">not assessed</span>`}</div>
    <div><span>Math</span><span class="pill ${gate.ok === true ? "g" : gate.ok === false ? "r" : "n"}">${gate.ok === true ? "✓ can pay back" : gate.ok === false ? "✕ cannot pay back" : "incomplete"}</span></div>
    ${state.assump.budget !== null || state.assump.minRoi !== null ? `<div><span>Limits</span><span class="pill ${cons.ok ? "g" : "a"}">${cons.ok ? "✓ within limits" : "! outside limits"}</span></div>` : ""}
    <div><span>System</span>${pill(c.state)}</div></div>
    ${c.constrained || (c.ceiling && c.state === c.ceiling.state) ? `<p class="why2">${esc(c.ceiling?.reason || "")}</p>` : ""}
    ${n ? `<p class="why2">${esc(shorten(n.justification || n.assessment, 180))}</p><p class="why2"><b>Evidence:</b> ${esc(c.strength || "None")}</p>${cites(n.supporting_evidence_ids, n.contradicting_evidence_ids, [])}` : ""}`;
}
function bindDetail(tr) {
  const id = tr.dataset.det; const iv = state.interventions.find((x) => x.id === id); if (!iv) return;
  $$("[data-cost]", tr).forEach((inp) => inp.addEventListener("input", () => { setCost(iv, inp.dataset.cost, parseNum(inp.value)); inp.classList.toggle("need", parseNum(inp.value) === null); inp.classList.add("mod"); refresh(); }));
  const num = $("[data-rec]", tr), rng = $("[data-recr]", tr);
  const setR = (v, from) => { if (v === null) delete state.assump.recovery[id]; else state.assump.recovery[id] = Math.min(100, Math.max(0, v)); if (from !== num) num.value = v ?? state.assump.plan; if (from !== rng) rng.value = v ?? state.assump.plan; num.classList.toggle("mod", state.assump.recovery[id] !== undefined); refresh(); };
  if (num) num.addEventListener("input", () => setR(parseNum(num.value), num));
  if (rng) rng.addEventListener("input", () => setR(Number(rng.value), rng));
  const rb = $("[data-reset]", tr); if (rb) rb.onclick = () => { const o = state.orig.ivs.find((x) => x.id === id); Object.assign(iv, clone(o)); delete state.assump.recovery[id]; renderTable(); refresh(); toast("Option reset"); };
  bindCites(tr);
}
function setCost(iv, f, v) {
  iv[f] = { value: v, status: v === null ? "needs_input" : "stated", basis: v === null ? "Needs input" : "Entered by user" };
  if (f === "discount_pct" && v !== null) { const re = /\d+(\.\d+)?\s?%/; if (re.test(iv.name)) iv.name = iv.name.replace(re, `${v}%`); }
}
function selectEligible() {
  const cl = classesNow();
  const elig = state.interventions.filter((iv) => ["Approve", "Approve pilot", "Consider"].includes(cl[iv.id].state)).filter((iv) => { const e = econ(iv); return constraintCheck({ cost: e.cost, roi: e.roi, budget: state.assump.budget, minRoi: state.assump.minRoi }).ok; });
  // Never select two discounts together: keep the one with the better projected profit.
  const disc = elig.filter((x) => x.kind === "discount_pct").sort((a, b) => (econ(b).net ?? -Infinity) - (econ(a).net ?? -Infinity));
  const keep = elig.filter((x) => x.kind !== "discount_pct" || x === disc[0]);
  state.selected = new Set(keep.map((x) => x.id)); state.ack = false;
  renderTable(); updateAuthOut();
  toast(keep.length ? `${keep.length} eligible option${keep.length === 1 ? "" : "s"} selected` : "No option is eligible under the current rules and limits");
}

/* ---------- decide: capital allocation ---------- */
function renderAlloc() {
  $("#alloc").innerHTML = `<h3>Capital allocation</h3>
    <div class="cgrid"><label>Budget ($)<input class="num" id="cBudget" data-k="cBudget" inputmode="decimal" placeholder="no limit" value="${esc(state.assump.budget ?? "")}"></label><label>Minimum ROI (%)<input class="num" id="cMinRoi" data-k="cMinRoi" inputmode="decimal" placeholder="none" value="${esc(state.assump.minRoi ?? "")}"></label></div>
    <div id="allocOut"></div>`;
  $("#cBudget").addEventListener("input", (e) => { const v = parseNum(e.target.value); state.assump.budget = v !== null && v >= 0 ? v : null; $("#aBudget").value = e.target.value; refresh(); });
  $("#cMinRoi").addEventListener("input", (e) => { state.assump.minRoi = parseNum(e.target.value); $("#aMinRoi").value = e.target.value; refresh(); });
  updateAllocOut();
}
function currentOpt() { return optimize({ fi: state.fi, options: state.interventions, recovery: recMap(), periods: T(), budget: state.assump.budget, minRoi: state.assump.minRoi, classes: classesNow() }); }
function updateAllocOut() {
  const host = $("#allocOut"); if (!host) return;
  const o = currentOpt(); const b = o.best; const B = state.assump.budget;
  const exc = o.excluded.map((x) => `<li>${esc(x.name)}: ${esc(x.reason)}</li>`).join("");
  const others = o.all.filter((p) => p !== b).slice(0, 6).map((p) => `<tr><td>${esc(p.names.join(" + "))}</td><td class="n">${money0(p.cost)}</td><td class="n ${p.net >= 0 ? "pos" : "neg"}">${money0(p.net)}</td><td>${p.feasible ? `<span class="pill g">feasible</span>` : `<span class="muted sm">${esc(p.reasons[0] || "")}</span>`}</td></tr>`).join("");
  host.innerHTML = b ? `<div class="alloc-best">Best: <b>${esc(b.names.join(" + "))}</b></div>
      <div class="big3"><div><span>Investment</span><b>${money0(b.cost)}</b></div><div><span>Net profit</span><b class="${b.net >= 0 ? "pos" : "neg"}">${money0(b.net)}</b></div><div><span>ROI</span><b>${fmtRoi(b.roi)}</b></div></div>
      ${B !== null ? `<div class="budget" title="Budget used"><i style="width:${Math.min(100, (b.cost / (B || 1)) * 100)}%"></i></div><div class="line"><span>${money0(b.cost)} of ${money0(B)}</span><b>${money0(o.remaining)} left</b></div>` : ""}
      <div class="line"><span>Do nothing</span><b>$0</b></div>
      <div class="go" style="margin-top:8px"><span class="muted sm">${esc(o.note || "Planning estimate at your recovery assumptions.")}</span><button class="btn sm" type="button" id="useAlloc">Use this allocation</button></div>`
    : `<p class="hint">No option or combination clears the rules${B !== null || state.assump.minRoi !== null ? " and limits" : ""} with a positive return. Doing nothing ($0) is the best financial choice on current assumptions.</p>`;
  host.insertAdjacentHTML("beforeend", (others || exc) ? `<details class="more" style="margin-top:10px"><summary><span class="muted">Compare ${o.all.length} combination${o.all.length === 1 ? "" : "s"} · ${o.excluded.length} excluded</span></summary>
      ${others ? `<table class="t"><tr><th>Combination</th><th>Investment</th><th>Net</th><th></th></tr>${others}</table>` : ""}${exc ? `<ul class="clean" style="margin-top:8px">${exc}</ul>` : ""}</details>` : "");
  const u = $("#useAlloc"); if (u) u.onclick = () => { state.selected = new Set(b.ids); state.ack = false; renderTable(); updateAuthOut(); toast("Allocation selected. Authorize it below."); };
}

/* ---------- decide: authorization ---------- */
const ACTIONS = [["Approve", "Approve"], ["Approve pilot", "Approve pilot"], ["Revise", "Request revision"], ["Consider", "Consider later"], ["Reject", "Reject"]];
const ACT_ICON = { Approve: "✓", "Approve pilot": "✓", Revise: "↺", Consider: "?", Reject: "✕" };
function renderAuth() {
  $("#authorize").innerHTML = `<h3>Authorize</h3><div id="authSum"></div>
    <div class="acts" id="acts" role="radiogroup" aria-label="Management decision">${ACTIONS.map(([k, l]) => `<button type="button" class="act ${TONE[k]}" role="radio" data-act="${esc(k)}"><i aria-hidden="true">${ACT_ICON[k]}</i>${esc(l)}<span class="ai"></span></button>`).join("")}</div>
    <div class="authf"><input id="reason" data-k="reason" placeholder="Reason (at least 2 words)" aria-label="Reason for the decision"><input id="who" data-k="who" placeholder="Your name (optional)" aria-label="Decision maker"></div>
    <div id="ackBox"></div>
    <div class="go"><span class="hint" id="authHint"></span><button class="btn primary" id="record" type="button" disabled>Record decision</button></div>`;
  $$("#acts .act").forEach((b) => b.onclick = () => { state.choice = b.dataset.act; if (!state.selected.size) { const r = recommendedId(); if (r) { state.selected = new Set([r]); renderTable(); } } updateAuthOut(); });
  $("#reason").addEventListener("input", updateAuthOut); $("#who").addEventListener("input", updateAuthOut);
  $("#record").onclick = recordDecision;
  updateAuthOut();
}
function selectionEconomics(sel) {
  const real = sel.filter((x) => !x.is_baseline);
  if (!real.length) return { cost: 0, net: 0, roi: null, status: "baseline" };
  const c = combineEconomics(state.fi, real, recMap(), T());
  return c.status === "incomplete" ? { status: "incomplete" } : { ...c, cost: c.cost ?? (c.leakage * T() + c.fixed_cost) };
}
function authCheck() {
  const sel = effectiveSelection(); const cl = classesNow();
  const chk = overrideCheck(state.choice, sel, cl);
  const real = sel.filter((x) => !x.is_baseline);
  const cf = conflicts(real);
  const se = selectionEconomics(sel);
  const warns = [];
  cf.forEach((c) => warns.push(["bad", c]));
  real.forEach((iv) => { const c = cl[iv.id]; if (c.ev && economicGate(c.ev).ok === false) warns.push(["bad", `${iv.name}: ${economicGate(c.ev).reason}`]); if (evaluateIntervention(state.fi, iv).cost_status === "illustrative") warns.push(["", `${iv.name} uses an estimated cost.`]); });
  if (se.status !== "incomplete" && se.status !== "baseline") {
    const cons = constraintCheck({ cost: se.cost, roi: se.roi, budget: state.assump.budget, minRoi: state.assump.minRoi });
    cons.reasons.forEach((r) => warns.push(["", r]));
    if (se.capped) warns.push(["", "Combined recovery capped at the customers actually lost."]);
  }
  if (se.status === "incomplete") warns.push(["", "Some costs are missing, so totals are incomplete."]);
  if (state.analysis && sig() !== state.analyzedSig) warns.push(["", "Inputs changed since the AI assessment."]);
  const why = ($("#reason")?.value || "").trim();
  const words = why.split(/\s+/).filter((w) => /[A-Za-z0-9]/.test(w)).length;
  const missing = [];
  if (!sel.length) missing.push("select an option");
  if (!state.choice) missing.push("choose a decision");
  if (words < 2) missing.push("give a reason of at least 2 words");
  if (chk.hardGate && !state.ack) missing.push("tick the acknowledgment");
  if (cf.length && (state.choice === "Approve" || state.choice === "Approve pilot")) missing.push("remove conflicting options");
  return { sel, cl, chk, se, warns, missing, why };
}
function updateAuthOut() {
  if (!$("#authSum")) return;
  const a = authCheck(); const B = state.assump.budget;
  const names = a.sel.map((x) => x.name);
  const single = a.sel.length === 1 ? a.cl[a.sel[0].id]?.state : null;
  $("#authSum").innerHTML = `<div class="alloc-best">${state.selected.size ? "" : `<span class="muted sm">Recommended option · </span>`}<b>${esc(names.join(" + ") || "Nothing selected")}</b></div>
    ${a.se.status === "incomplete" ? `<p class="muted sm">Totals incomplete until missing costs are entered.</p>` : `<div class="big3"><div><span>Investment</span><b>${money0(a.se.cost)}</b></div><div><span>Net profit</span><b class="${(a.se.net ?? 0) >= 0 ? "pos" : "neg"}">${a.se.net !== undefined && a.se.net !== null ? money0(a.se.net) : "n/a"}</b></div><div><span>${B !== null ? "Budget left" : "ROI"}</span><b>${B !== null ? money0(B - (a.se.cost || 0)) : fmtRoi(a.se.roi)}</b></div></div>`}
    ${a.warns.length ? `<ul class="warns">${a.warns.map(([c, t]) => `<li class="${c}">${esc(t)}</li>`).join("")}</ul>` : ""}`;
  $$("#acts .act").forEach((b) => { b.classList.toggle("on", state.choice === b.dataset.act); b.setAttribute("aria-checked", String(state.choice === b.dataset.act)); $(".ai", b).textContent = single && single === b.dataset.act ? "system" : ""; });
  $("#ackBox").innerHTML = a.chk.hardGate ? `<label class="ack"><input type="checkbox" id="ack" ${state.ack ? "checked" : ""}> I acknowledge a selected option cannot pay back under current inputs and accept accountability.</label>` : "";
  const ack = $("#ack"); if (ack) ack.onchange = () => { state.ack = ack.checked; updateAuthOut(); };
  $("#record").disabled = a.missing.length > 0;
  $("#authHint").textContent = a.missing.length ? `To record: ${a.missing.join(", ")}.` : a.chk.override ? "Override: differs from the system. It will be flagged." : "Ready to record.";
}
function newId() { const d = new Date(); const p = (n) => String(n).padStart(2, "0"); const r = Math.random().toString(16).slice(2, 6).toUpperCase(); return `RL-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${r}`; }
function recordDecision() {
  const a = authCheck(); if (a.missing.length) return;
  const real = a.sel.filter((x) => !x.is_baseline);
  state.recorded = {
    id: newId(), at: new Date().toISOString(), decision: state.choice, by: ($("#who").value || "").trim() || "Reviewer", justification: a.why,
    options: a.sel.map((iv) => ({ id: iv.id, name: iv.name, system: a.cl[iv.id].state, ai: a.cl[iv.id].ai })),
    override: a.chk.override, hardGate: a.chk.hardGate, reasons: a.chk.reasons, warnings: a.warns.map((w) => w[1]),
    economics: a.se.status === "incomplete" ? null : { investment: a.se.cost, net: a.se.net ?? null, roi: a.se.roi ?? null },
    rejected: state.interventions.filter((iv) => !real.includes(iv)).map((iv) => ({ id: iv.id, name: iv.name, system: a.cl[iv.id].state })),
    sig: fullSig(), simulated: true
  };
  try { const log = JSON.parse(localStorage.getItem("rlpro_decisions") || "[]"); log.push({ ...state.recorded, case: state.caseInfo?.title }); localStorage.setItem("rlpro_decisions", JSON.stringify(log.slice(-50))); } catch { /* storage unavailable */ }
  renderReceipt(); renderPilot(); if (state.outcomeExample) { state.outcomeIn = {}; state.outcome = null; } renderOutcome(); toast("Decision recorded");
  $("#receipt").scrollIntoView({ behavior: "smooth", block: "center" });
}
function renderReceipt() {
  const r = state.recorded; const host = $("#receipt"); if (!host) return;
  if (!r) { host.innerHTML = ""; return; }
  const old = r.sig !== fullSig();
  host.innerHTML = `<div class="card receipt ${old ? "old" : r.override ? "ov" : ""}"><div class="rt"><span class="rid">${esc(r.id)} · simulated decision</span><br>
    <b>${pill(r.decision)} ${esc(r.options.map((o) => o.name).join(" + "))}</b>
    <p>${esc(r.by)} · ${esc(new Date(r.at).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" }))} · ${r.override ? "override of the system" : "follows the system"}${r.hardGate ? " · gate acknowledged" : ""}${r.justification ? ` · “${esc(shorten(r.justification, 90))}”` : ""}</p>
    ${old ? `<p class="neg"><b>Outdated:</b> assumptions changed after this decision. Record again to update.</p>` : ""}</div>
    <div class="rbtns"><button class="btn primary sm" type="button" id="dlPdf">Download PDF</button><button class="btn sm" type="button" id="dlJson">Export JSON</button></div></div>`;
  $("#dlPdf").onclick = () => downloadReport($("#dlPdf"));
  $("#dlJson").onclick = () => downloadJson(receiptJson(), `RetentionLens Decision Receipt ${r.id}.json`);
}

/* ---------- validate: pilot ---------- */
function pilotOption() {
  const r = state.recorded?.options?.find((o) => o.id !== "N");
  const id = r?.id || state.analysis?.pilot?.intervention_id || recommendedId();
  return state.interventions.find((x) => x.id === id) || null;
}
function renderPilot() {
  const iv = pilotOption(); const p = state.analysis?.pilot; const host = $("#pilot");
  if (!iv || !p) { host.innerHTML = `<h3>Pilot plan</h3><p class="hint">No option needs a pilot on this evidence.</p>`; return; }
  const ev = evaluateIntervention(state.fi, iv);
  if (ev.status === "missing_base" || ev.status === "missing_cost") { host.innerHTML = `<h3>Pilot plan</h3><p class="hint">A pilot can be sized once the missing figures are in: ${ev.status === "missing_cost" ? `the cost of ${esc(iv.name)}` : "customer counts, rates, revenue and margin"}.</p>`; return; }
  const n = ev.pilot?.n_per_arm; const base = state.fi.baseline_rate?.value;
  const need = ev.status === "ok" ? ev.required_rate : null;
  const md = n ? mde((base ?? 0) / 100, n) : null;
  const pc = n ? pilotCost(ev, n) : null;
  const h1 = state.analysis.hypotheses?.[0];
  const same = p.intervention_id === iv.id;
  host.innerHTML = `<h3>Pilot plan ${pill(classesNow()[iv.id]?.state)}</h3>
    <p class="why2" style="margin-top:0"><b>Hypothesis:</b> ${esc(iv.name)} lifts the rate from ${base != null ? fmt.pct(Number(base)) : "n/a"} to at least ${need != null ? fmt.pct(need) : "break-even"}${h1 ? `, because ${esc(h1.cause.charAt(0).toLowerCase() + h1.cause.slice(1).replace(/\.$/, ""))}` : ""}.</p>
    <div class="arms"><div class="arm"><span>Control</span><b>${n ? fmt.int(n) : "n/a"}</b><em>no change</em></div><div class="vs">vs</div><div class="arm t"><span>Treatment</span><b>${n ? fmt.int(n) : "n/a"}</b><em>${esc(shorten(iv.name, 34))}</em></div></div>
    <div class="line"><span>Success threshold</span><b>${need != null ? `${fmt.pct(need)} or higher` : "n/a"}</b></div>
    <div class="line"><span>Pilot cost (estimate)</span><b>${pc != null ? money0(pc) : "n/a"}</b></div>
    <div class="line"><span>Duration</span><b>${same ? `${p.duration_days} days` : "one full cycle"}</b></div>
    <details class="more" style="margin-top:10px"><summary><span class="muted">Method and rules</span></summary>
      <div class="line"><span>Test</span><b>two-proportion, alpha 0.05, power 0.80</b></div>
      <div class="line"><span>Smallest detectable lift</span><b>${md != null ? `${(md * 100).toFixed(1)} pts` : "n/a"}</b></div>
      <div class="line"><span>Break-even lift</span><b>${ev.status === "ok" && base != null ? `${(need - base).toFixed(1)} pts` : "n/a"}</b></div>
      ${same ? `<p class="why2"><b>Metric:</b> ${esc(p.primary_metric)} · <b>Guardrail:</b> ${esc(p.guardrail_metric)}</p><p class="why2"><b>Scale if:</b> ${esc(p.scale_rule)}</p><p class="why2"><b>Stop if:</b> ${esc(p.stop_rule)}</p>` : ""}
      ${ev.notes?.length ? `<p class="why2">${esc(ev.notes.join(" "))}</p>` : ""}
      <p class="why2">Statistical significance shows the effect is real; it must also clear break-even to be worth scaling.</p></details>`;
}

/* ---------- validate: outcome ---------- */
function renderOutcome() {
  const iv = pilotOption();
  $("#outcome").innerHTML = `<h3>Record outcome</h3>${iv ? `<p class="muted sm" style="margin:-6px 0 10px">${esc(iv.name)}</p>` : ""}
    <div class="ogrid">
      <label>Treatment customers<input class="num" data-o="nT" data-k="o-nT" inputmode="numeric" value="${esc(state.outcomeIn.nT ?? "")}"></label>
      <label>Treatment conversions<input class="num" data-o="xT" data-k="o-xT" inputmode="numeric" value="${esc(state.outcomeIn.xT ?? "")}"></label>
      <label>Control customers<input class="num" data-o="nC" data-k="o-nC" inputmode="numeric" value="${esc(state.outcomeIn.nC ?? "")}"></label>
      <label>Control conversions<input class="num" data-o="xC" data-k="o-xC" inputmode="numeric" value="${esc(state.outcomeIn.xC ?? "")}"></label>
      <label class="w">Actual pilot cost ($)<input class="num" data-o="cost" data-k="o-cost" inputmode="decimal" value="${esc(state.outcomeIn.cost ?? "")}"></label>
    </div>
    <div class="go"><button class="btn sm ghost" type="button" id="oExample">Use example numbers</button><button class="btn sm primary" type="button" id="oRun" ${iv ? "" : "disabled"}>Validate</button></div>
    <div id="oRes"></div>`;
  $$("#outcome [data-o]").forEach((inp) => inp.addEventListener("input", () => { state.outcomeIn[inp.dataset.o] = inp.value; state.outcomeExample = false; }));
  $("#oRun").onclick = () => runOutcome(false);
  $("#oExample").onclick = () => { if (fillExample()) { state.outcome = null; renderOutcome(); } };
  // Demo cases open with labeled example numbers so the full workflow is visible; real users start blank.
  const empty = !Object.values(state.outcomeIn).some((v) => v !== "" && v !== null && v !== undefined);
  if (empty && state.caseId && iv) { const ev = evaluateIntervention(state.fi, iv); if (ev.status === "ok" && fillExample()) { renderOutcome(); return; } }
  if (state.outcome) runOutcome(true);
  else if (state.outcomeExample) $("#oRes").innerHTML = `<p class="muted sm" style="margin-top:10px">Example numbers filled in for this demo, not real results. Click Validate to check them.</p>`;
}
function fillExample() {
  const ivx = pilotOption(); if (!ivx) return false;
  const ev = evaluateIntervention(state.fi, ivx); if (ev.status !== "ok") return false;
  const n = Math.max(ev.pilot?.n_per_arm || 600, 200); const b = (state.fi.baseline_rate?.value ?? 50) / 100;
  const need = ev.required_rate / 100;
  const pT = Math.min(0.99, b + (need - b) * 1.25);
  state.outcomeIn = { nT: n, xT: Math.round(n * pT), nC: n, xC: Math.round(n * b), cost: Math.round(pilotCost(ev, n) || 0) };
  state.outcomeExample = true; return true;
}
function runOutcome(silent) {
  const iv = pilotOption(); if (!iv) return;
  const o = validateOutcome({ fi: state.fi, iv, observed: state.outcomeIn, recoveryPct: effRec(iv.id), periods: T() });
  const host = $("#oRes"); if (!host) return;
  if (o.status !== "ok") { host.innerHTML = silent ? "" : `<div class="alert err">${esc(o.errors.join(" "))}</div>`; state.outcome = null; return; }
  state.outcome = { ...o, option: iv.id, optionName: iv.name, input: { ...state.outcomeIn }, example: state.outcomeExample, at: new Date().toISOString() };
  const pts = (x) => `${x >= 0 ? "+" : ""}${(x * 100).toFixed(1)} pts`;
  const rows = [["Needed to break even", o.needLift, "#8b97a7"], ...(o.forecast ? [["Forecast", o.forecast.lift, "#a9c9ef"]] : []), ["Observed", o.lift, "var(--s1)"]];
  const mx = Math.max(...rows.map((r) => Math.abs(isFinite(r[1]) ? r[1] : 0)), Math.abs(o.ci[1]), 0.0001) * 1.1;
  host.innerHTML = `<div class="ores">${state.outcomeExample ? `<p class="alert info" style="margin:0 0 10px">Example numbers for demonstration, not real results.</p>` : ""}
    <div class="vb"><span class="pill ${OTONE[o.verdict]}">${esc(o.verdict)}</span><span class="sm">${esc(o.why)}</span></div>
    <div class="fva">${rows.map(([l, v, c]) => `<div class="brow"><span class="nm">${l}</span><div class="btrack"><i style="width:${Math.max(0.8, Math.min(100, (Math.max(0, isFinite(v) ? v : 0) / mx) * 100))}%;background:${c}"></i></div><span class="v">${isFinite(v) ? pts(v) : "n/a"}</span></div>`).join("")}</div>
    <div class="line"><span>Treatment vs control</span><b>${fmt.pct(o.pT * 100)} vs ${fmt.pct(o.pC * 100)}</b></div>
    <div class="line"><span>95% range of the lift</span><b>${pts(o.ci[0])} to ${pts(o.ci[1])}</b></div>
    <div class="line"><span>p-value</span><b>${o.p < 0.001 ? "< 0.001" : o.p.toFixed(3)} ${o.significant ? "· significant" : "· not significant"}</b></div>
    <div class="line"><span>Net profit at full scale</span><b class="${o.atScale.net >= 0 ? "pos" : "neg"}">${money0(o.atScale.net)}</b></div>
    ${o.forecast?.error != null ? `<div class="line"><span>Forecast error on lift</span><b>${o.forecast.error >= 0 ? "+" : ""}${(o.forecast.error * 100).toFixed(0)}%</b></div>` : ""}
    <div class="go"><span class="muted sm">Measured lift from a randomized holdout.</span><button class="btn sm" type="button" id="oJson">Export outcome</button></div></div>`;
  $("#oJson").onclick = () => downloadJson(outcomeJson(), `RetentionLens Outcome Receipt ${state.recorded?.id || "unlinked"}.json`);
}

function renderMeta() {
  const a = state.analysis;
  $("#meta").textContent = `Audit: ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC · extraction ${state.extract?.meta?.model || "n/a"} · assessment ${a.meta?.model || "n/a"}${a.meta?.cached ? " (cached)" : ""} · knowledge base v${a.retrieval?.version || "n/a"}${a.checks?.removed_citations?.length ? ` · ${a.checks.removed_citations.length} unsupported citation(s) removed` : ""}${state.saved ? " · last verified evaluation" : ""} · app v${VERSION}`;
}
function updateStale() { $("#stale").classList.toggle("on", !!state.analysis && sig() !== state.analyzedSig); }

/* ---------- exports ---------- */
function downloadJson(obj, name) {
  const blob = new Blob([JSON.stringify(obj, null, 2)], { type: "application/json" });
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name.replace(/[^A-Za-z0-9 ._-]+/g, " ");
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  toast("Exported");
}
function receiptJson() {
  const cl = classesNow(); const a = state.analysis; const r = state.recorded;
  return {
    receipt: "RetentionLens Pro Decision Receipt", decision_id: r?.id || null, simulated: true, app_version: VERSION, generated_at: new Date().toISOString(),
    outdated: r ? r.sig !== fullSig() : null,
    case: { title: state.caseInfo?.title, business_type: state.caseInfo?.business_type, situation: state.caseInfo?.situation, proposal: state.caseInfo?.proposal, stated_cause: state.caseInfo?.management_belief },
    evidence: state.evidence.map((e) => ({ id: e.id, label: e.label, value: e.value_text, source: e.source, location: e.location, edited: !!e.edited })),
    knowledge_base: { version: a.retrieval?.version, mode: a.retrieval?.mode, retrieved: (a.retrieval?.ranked || []).map((x) => ({ id: x.id, title: x.title, score: x.score, cited: !!x.cited })) },
    models: { extraction: state.extract?.meta?.model || null, assessment: a.meta?.model || null, reference_evaluation: state.saved },
    assumptions: { original_inputs: state.orig?.fi, current_inputs: state.fi, changes: assumptionDiff(state.orig?.fi, state.fi, state.orig?.ivs, state.interventions), planning_recovery_pct: state.assump.plan, option_recovery_pct: state.assump.recovery, periods: T(), budget: state.assump.budget, minimum_roi_pct: state.assump.minRoi },
    alternatives: allOptions().map((iv) => { const e = econ(iv); const c = cl[iv.id]; const n = noteFor(iv.id); return { id: iv.id, name: iv.name, kind: iv.kind, proposed: !!iv.is_proposed, costs: iv.is_baseline ? null : { discount_pct: iv.discount_pct, per_conversion_cost: iv.per_conversion_cost, fixed_cost: iv.fixed_cost }, economics: iv.is_baseline ? { investment: 0, net: 0 } : { investment: e.cost, leakage: e.ev?.leakage ?? null, break_even_customers: e.ev?.status === "ok" ? e.ev.break_even_rounded : e.ev?.status === "cannot_break_even" ? "never" : null, share_of_lost: e.ev?.share_of_headroom ?? null, net_at_assumption: e.net, roi_at_assumption: e.roi }, ai_recommendation: c.ai, rule_ceiling: c.ceiling?.state || null, rule_reason: c.ceiling?.reason || null, system_recommendation: c.state, evidence_strength: c.strength, supporting_evidence: n?.supporting_evidence_ids || [], contradicting_evidence: n?.contradicting_evidence_ids || [] }; }),
    allocation: (() => { const o = currentOpt(); return { best: o.best ? { options: o.best.names, investment: o.best.cost, net: o.best.net, roi: o.best.roi } : null, excluded: o.excluded, note: o.note }; })(),
    decision: r ? { decision: r.decision, options: r.options, rejected_or_unselected: r.rejected, by: r.by, at: r.at, justification: r.justification, override: r.override, economic_gate_acknowledged: r.hardGate, override_reasons: r.reasons, warnings: r.warnings, economics: r.economics } : null,
    remaining_uncertainty: { case_against_proposal: a.case_against_proposal, hypotheses: (a.hypotheses || []).map((h) => ({ cause: h.cause, confidence: h.confidence, would_change_view: h.would_change_my_mind })), open_questions: a.sharpening_questions || [] },
    pilot: a.pilot, outcome: state.outcome ? outcomeJson().outcome : null
  };
}
function outcomeJson() {
  const o = state.outcome;
  return { receipt: "RetentionLens Pro Outcome Receipt", linked_decision_id: state.recorded?.id || null, generated_at: new Date().toISOString(), example_numbers: !!o?.example,
    outcome: o ? { option: o.optionName, observed: o.input, treatment_rate: o.pT, control_rate: o.pC, lift: o.lift, lift_ci95: o.ci, z: o.z, p_value: o.p, statistically_significant: o.significant, break_even_lift: o.needLift, economically_significant: o.economic, forecast_lift: o.forecast?.lift ?? null, forecast_error: o.forecast?.error ?? null, at_full_scale: o.atScale, pilot_net: o.pilotNet, verdict: o.verdict, reason: o.why } : null };
}
const shorten = (t, n) => {
  t = String(t || "").replace(/\s+/g, " ").trim(); if (t.length <= n) return t;
  const cut = t.slice(0, n);
  const dot = cut.lastIndexOf(". "); if (dot > n * 0.5) return cut.slice(0, dot + 1);
  const br = Math.max(cut.lastIndexOf("; "), cut.lastIndexOf(", ")); if (br > n * 0.5) return cut.slice(0, br) + ".";
  return cut.slice(0, cut.lastIndexOf(" ")).replace(/[,;:]$/, "") + "...";
};
const STATE_ICON = { "Approve": ["ok", "✓"], "Approve pilot": ["ok", "✓"], "Consider": ["warn", "?"], "Revise": ["warn", "↺"], "Reject": ["no", "✕"], "Abstain": ["warn", "–"] };
function bkPill(st) { const [c, i] = STATE_ICON[st] || ["warn", "•"]; return `<span class="bk-pill ${c}"><i>${i}</i>${esc(LABEL[st] || st)}</span>`; }
function briefData() { return { a: state.analysis, evs: evaluateAll(state.fi, state.interventions), stale: sig() !== state.analyzedSig }; }
function buildBriefHtml() {
  const { a, evs, stale } = briefData(); const v = a.verdict; const p = a.pilot;
  const classes = classesNow();
  const P = evs.find((e) => e.id === "P"); const R = evs.find((e) => e.id === recommendedId());
  const h1 = a.hypotheses[0];
  const date = new Date().toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" });
  const pst = classes.P?.state || v.proposal_status;
  const [cls, icon] = STATE_ICON[pst] || ["warn", "!"];
  const hasEco = (e) => e && (e.status === "ok" || e.status === "cannot_break_even");
  const lost = evs.find((e) => e.headroom !== undefined)?.headroom;
  const tile = (l, val, sub) => `<div class="bk-tile"><div class="bk-l">${esc(l)}</div><div class="bk-v">${esc(val)}</div><div class="bk-s">${esc(sub)}</div></div>`;

  // Chart 1: customers needed to break even vs customers lost
  const opts = evs.filter((e) => !e.is_baseline);
  const beMax = Math.max(lost || 0, ...opts.filter((e) => e.status === "ok").map((e) => e.break_even_rounded)) * 1.08 || 1;
  const pct = (x) => Math.max(0.6, Math.min(100, (x / beMax) * 100));
  const chart1 = opts.map((e) => {
    const st = classes[e.id]?.state;
    let bar = "", verdict = "";
    if (e.status === "ok") {
      const pays = lost === undefined ? null : e.break_even_rounded <= lost;
      bar = `<div class="bk-bar b1" style="width:${pct(e.break_even_rounded)}%"></div>`;
      verdict = `<b>${fmt.int(e.break_even_rounded)}</b> ${pays === null ? "" : pays ? '<span class="bk-mk ok">✓</span> can pay back' : '<span class="bk-mk no">✕</span> cannot pay back'}`;
    } else if (e.status === "cannot_break_even") verdict = '<span class="bk-mk no">✕</span> never pays back';
    else verdict = "cost input needed";
    return `<div class="bk-row"><div class="bk-lab"><b>${esc(shorten(e.name, 46))}</b><span>${e.is_proposed ? "Management proposal" : "Alternative"} · ${bkPill(st || "Abstain")}</span></div>
      <div class="bk-track">${bar}${lost !== undefined ? `<div class="bk-ref" style="left:${pct(lost)}%"></div>` : ""}</div><div class="bk-val">${verdict}</div></div>`;
  }).join("");
  const refNote = lost !== undefined ? `<div class="bk-key"><span class="bk-refkey"></span> Customers lost: ${fmt.int(Math.round(lost))}. This is the most any option can win back, so a bar past this line cannot pay for itself.</div>` : "";

  // Why: top driver and its key evidence
  const cited = (h1?.evidence_ids || []).map((id) => state.evidence.find((x) => x.id === id)).filter(Boolean);
  const why = String(h1?.reasoning || "");
  const quoted = (x) => { const t = String(x.value_text || "").trim(); return t.length > 0 && t.length <= 14 && why.includes(t) ? 2 : 0; };
  const recNote = (a.intervention_notes || []).find((n) => n.intervention_id === recommendedId());
  const backs = new Set(recNote?.supporting_evidence_ids || []);
  const score = (x) => (backs.has(x.id) ? 3 : 0) + quoted(x) + (String(x.value_text).length <= 14 ? 1 : 0);
  const pick = cited.map((x, i) => ({ x, i, sc: score(x) })).sort((p1, p2) => p2.sc - p1.sc || p1.i - p2.i).slice(0, 4).sort((p1, p2) => p1.i - p2.i).map((o) => o.x);
  const evChips = pick.map((x) => `<div class="bk-chip"><div class="bk-cv${String(x.value_text).length > 12 ? " sm" : ""}">${esc(shorten(x.value_text, 30))}</div><div class="bk-cl">${esc(shorten(x.label, 52))}</div></div>`).join("");
  const counter = a.case_against_proposal[0] ? shorten(a.case_against_proposal[0], 200) : "";

  // Pilot as four steps
  const steps = [["Test", ivName(p.intervention_id), shorten(p.treatment, 70)], ["Compare with", "Holdout group", shorten(p.holdout, 70)], ["Measure", shorten(p.primary_metric, 60), "Guardrail: " + shorten(p.guardrail_metric, 60)], ["Run for", `${p.duration_days} days`, R?.pilot ? `${fmt.int(R.pilot.n_per_arm)} customers per group` : ""]];
  const pilot = steps.map(([k, t, s], i) => `<div class="bk-step"><div class="bk-n">${i + 1}</div><div class="bk-l">${esc(k)}</div><div class="bk-st">${esc(shorten(t, 60))}</div><div class="bk-s">${esc(s)}</div></div>`).join("");

  const r = state.recorded;
  const decision = r ? `<div class="bk-stamp ${r.override ? "ov" : ""}"><div class="bk-l">Management decision</div><div class="bk-sv">${bkPill(r.decision)} ${esc(shorten(r.options.map((o) => o.name).join(" + "), 90))}</div>
      <div class="bk-s">By ${esc(r.by)} · ${esc(new Date(r.at).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" }))} · ${r.override ? "Override of the system recommendation" : "Follows the system recommendation"}${r.hardGate ? " · economic gate failure acknowledged" : ""}</div>
      ${r.justification ? `<div class="bk-just">“${esc(shorten(r.justification, 220))}”</div>` : r.override ? `<div class="bk-just">Override recorded without a stated reason.</div>` : ""}</div>`
    : `<div class="bk-stamp pend"><div class="bk-l">Management decision</div><div class="bk-sv">Awaiting approval</div><div class="bk-s">This brief records the system recommendation. A manager approves or overrides it in the decision workspace.</div></div>`;

  const diff = assumptionDiff(state.orig?.fi, state.fi, state.orig?.ivs, state.interventions);
  const recs = Object.entries(state.assump.recovery);
  const adj = [...diff.map((d) => `${d.item}: ${d.from ?? "missing"} → ${d.to ?? "cleared"}`), ...recs.map(([id, x]) => `${ivName(id)}: expected recovery ${x}%`), `Planning recovery ${state.assump.plan}% of lost customers (assumption)`, ...(state.assump.budget !== null ? [`Budget ${money0(state.assump.budget)}`] : []), ...(state.assump.minRoi !== null ? [`Minimum ROI ${state.assump.minRoi}%`] : [])];

  return `<div class="bk">
  <div class="bk-top"><div><span class="bk-brand">RetentionLens Pro</span><span class="bk-doc">Decision Brief</span></div><div class="bk-meta">${esc(date)}${state.recorded ? ` · ${esc(state.recorded.id)}` : ""} · simulated decision</div></div>
  <h1>${esc(state.caseInfo.title)}</h1>
  ${stale ? '<div class="bk-warn">! Inputs changed after this evaluation. Re-run before relying on the verdict.</div>' : ""}
  <div class="bk-ban ${cls}"><div class="bk-ic">${icon}</div><div class="bk-bt"><div class="bk-l">Management proposal</div><div class="bk-big">${esc(LABEL[pst] || pst)}</div></div>
    <div class="bk-bh"><div class="bk-head">${esc(shorten(v.headline, 140))}</div><div class="bk-rec">${recommendedId() ? `Recommended instead: <b>${esc(ivName(recommendedId()))}</b>` : "No option can be funded on this evidence yet."}</div></div></div>
  <div class="bk-tiles">
    ${tile("Money at risk", hasEco(P) ? fmt.money(P.spend_at_risk) : "Input needed", "if the proposal goes ahead")}
    ${tile("Wasted on loyal customers", hasEco(P) ? fmt.money(P.leakage) : "n/a", "discount paid to customers who would stay anyway")}
    ${tile("Proposal break-even", P?.status === "ok" ? fmt.int(P.break_even_rounded) : P?.status === "cannot_break_even" ? "Never" : "n/a", lost !== undefined ? `extra customers needed; only ${fmt.int(Math.round(lost))} were lost` : "extra customers needed")}
    ${tile("Recommended break-even", R?.status === "ok" ? fmt.int(R.break_even_rounded) : "n/a", R?.share_of_headroom != null ? `extra customers, ${fmt.ratio(R.share_of_headroom)} of those lost` : "extra customers needed")}
  </div>
  <div class="bk-sec"><h2>Can each option pay for itself?</h2><div class="bk-cap">Extra customers each option must win back to cover its cost</div>${chart1}${refNote}</div>
  <div class="bk-sec"><h2>What is really driving the drop</h2>${h1 ? `<div class="bk-cause">${esc(shorten(h1.cause, 150))} <span class="bk-conf">${esc(h1.confidence)} confidence</span></div><div class="bk-chips">${evChips}</div>` : "<p>Evidence is insufficient to name a driver.</p>"}
    ${counter ? `<div class="bk-why"><span class="bk-mk no">✕</span> <b>Why not the proposal:</b> ${esc(counter)}</div>` : ""}</div>
  <div class="bk-sec"><h2>Recommended pilot</h2><div class="bk-steps">${pilot}</div>
    <div class="bk-rules"><div><span class="bk-mk ok">✓</span> <b>Scale if</b> ${esc(shorten(p.scale_rule, 150))}</div><div><span class="bk-mk no">✕</span> <b>Stop if</b> ${esc(shorten(p.stop_rule, 150))}</div></div></div>
  <div class="bk-sec">${decision}</div>
  ${outcomeBlock()}
  ${adj.length ? `<div class="bk-adj"><b>Adjusted by the user:</b> ${esc(adj.join(" · "))}</div>` : ""}
  <div class="bk-foot">Figures calculated from the inputs shown · Drivers cited to evidence · The pilot confirms cause and effect · Knowledge base v${esc(a.retrieval.version)}</div>
  </div>`;
}
async function downloadReport(btn) {
  if (!state.analysis || (btn && btn.disabled)) return;
  const name = `RetentionLens Decision Brief - ${(state.caseInfo?.title || "Evaluation").replace(/[^A-Za-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 60)}.pdf`;
  const html = buildBriefHtml();
  if (!window.html2pdf) { $("#brief").innerHTML = html; window.print(); return; }
  const label = btn ? btn.textContent : ""; if (btn) { btn.disabled = true; btn.textContent = "Preparing..."; }
  const sx = window.scrollX, sy = window.scrollY;
  try {
    window.scrollTo(0, 0);
    await window.html2pdf().set({
      margin: [0.4, 0.45, 0.4, 0.45], filename: name,
      image: { type: "jpeg", quality: 0.96 },
      html2canvas: { scale: 2, backgroundColor: "#ffffff", useCORS: true, logging: false, scrollX: 0, scrollY: 0 },
      jsPDF: { unit: "in", format: "letter", orientation: "portrait" },
      pagebreak: { mode: ["css", "legacy"], avoid: [".bk-sec", ".bk-ban", ".bk-tiles", ".bk-row", ".bk-stamp", ".bk-out"] }
    }).from(`<div class="bk-wrap">${html}</div>`, "string").save();
    toast("PDF downloaded");
  } catch (e) { toast("PDF export failed. Opening print instead."); $("#brief").innerHTML = html; window.print(); }
  finally { window.scrollTo(sx, sy); if (btn) { btn.disabled = false; btn.textContent = label; } }
}


function outcomeBlock() {
  const o = state.outcome; if (!o) return "";
  const pts = (x) => `${x >= 0 ? "+" : ""}${(x * 100).toFixed(1)} pts`;
  const tone = { Scale: "ok", "Continue testing": "warn", Revise: "warn", Stop: "no", Inconclusive: "warn" }[o.verdict];
  return `<div class="bk-sec bk-out"><h2>Pilot outcome</h2>${o.example ? '<div class="bk-cap">Example numbers for demonstration, not real results</div>' : ""}
    <div class="bk-stamp"><div class="bk-sv"><span class="bk-pill ${tone}"><i>${o.verdict === "Scale" ? "✓" : o.verdict === "Stop" ? "✕" : "!"}</i>${esc(o.verdict)}</span> ${esc(o.optionName)}</div>
    <div class="bk-s">Observed lift ${pts(o.lift)} (95% range ${pts(o.ci[0])} to ${pts(o.ci[1])}), p ${o.p < 0.001 ? "< 0.001" : o.p.toFixed(3)} · break-even needs ${isFinite(o.needLift) ? pts(o.needLift) : "n/a"}${o.forecast ? ` · forecast ${pts(o.forecast.lift)}` : ""} · net at full scale ${money0(o.atScale.net)}</div>
    <div class="bk-just">${esc(o.why)}</div></div></div>`;
}

/* ---------- feedback ---------- */
const FB_Q = [["ease", "Ease of use"], ["clarity", "Clarity of recommendation"], ["useful", "Decision usefulness"], ["finance", "Financial credibility"], ["evidence", "Evidence quality"], ["trust", "Trust"]];
const fb = {};
function fbAll() { try { return JSON.parse(localStorage.getItem("rlpro_feedback_v2") || "[]"); } catch { return []; } }
function renderFb() {
  $("#fbForm").innerHTML = FB_Q.map(([k, l]) => `<div class="fbq"><span>${l}</span><span class="sc" role="radiogroup" aria-label="${l}">${[1, 2, 3, 4, 5].map((i) => `<button type="button" role="radio" aria-checked="${fb[k] === i}" class="${fb[k] === i ? "on" : ""}" data-fq="${k}" data-fv="${i}">${i}</button>`).join("")}</span></div>`).join("");
  $$("#fbForm [data-fq]").forEach((b) => b.onclick = () => { fb[b.dataset.fq] = Number(b.dataset.fv); renderFb(); });
  const n = fbAll().length; $("#fbCount").textContent = n ? `${n} response${n === 1 ? "" : "s"} on this device` : "";
}
function saveFb() {
  if (!Object.keys(fb).length && !$("#fbLimits").value.trim() && !$("#fbImprove").value.trim()) return toast("Add at least one rating or comment");
  const all = fbAll(); all.push({ at: new Date().toISOString(), case: state.caseInfo?.title || null, ...fb, limitations: $("#fbLimits").value.trim(), improvements: $("#fbImprove").value.trim() });
  try { localStorage.setItem("rlpro_feedback_v2", JSON.stringify(all)); } catch { /* storage unavailable */ }
  FB_Q.forEach(([k]) => delete fb[k]); $("#fbLimits").value = ""; $("#fbImprove").value = ""; renderFb(); toast("Thank you. Feedback saved.");
}
function exportFb() {
  const all = fbAll(); if (!all.length) return toast("No responses yet");
  const cols = ["at", "case", ...FB_Q.map(([k]) => k), "limitations", "improvements"];
  const q = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const csv = [cols.join(","), ...all.map((r) => cols.map((c) => q(r[c])).join(","))].join("\n");
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" })); a.download = "RetentionLens stakeholder feedback.csv"; document.body.appendChild(a); a.click(); setTimeout(() => a.remove(), 500);
}

/* ---------- knowledge base ---------- */
async function loadPlaybook() {
  try { state.playbook = await (await fetch("/api/playbook")).json(); } catch { state.playbook = null; }
  if (!state.playbook) { $("#kbAll").innerHTML = `<p class="muted">Knowledge base unavailable.</p>`; return; }
  const pb = state.playbook;
  $("#footKb").textContent = `Knowledge base v${pb.version} · ${pb.entries.length} entries`;
  $("#kbAll").innerHTML = `<p class="muted sm">Version ${esc(pb.version)} · updated ${esc(pb.updated)} · ${pb.entries.length} entries. Retrieved selectively per case; only retrieved entries can be cited.</p>` + pb.entries.map((e) => `<details class="kbr" id="kball-${esc(e.id)}"><summary class="top2" style="cursor:pointer"><span><span class="cite kb">${esc(e.id)}</span> ${esc(e.title)}</span><span class="muted sm">${esc(e.category || "")}</span></summary>
    <p><b>Applies when:</b> ${esc(e.applies_when)}</p><p><b>Signals:</b> ${esc((e.signals || []).join("; "))}</p><p><b>Low-cost test:</b> ${esc(e.low_cost_test)}</p><p><b>Common trap:</b> ${esc(e.common_trap)}</p>
    ${e.sources?.length ? `<p><b>Grounded in:</b> ${e.sources.map(esc).join("; ")}</p>` : ""}<p class="muted sm">Entry v${esc(e.version || pb.version)}${e.reviewed ? ` · reviewed ${esc(e.reviewed)}` : ""}</p></details>`).join("");
}
function openKb(id) { openDrawer("kbDrawer"); const el = document.getElementById(`kball-${id}`); if (el) { el.open = true; el.scrollIntoView({ block: "start" }); } }
function openDrawer(id) { $(`#${id}`).classList.add("on"); $("#menuPop").classList.remove("on"); $("#menuBtn").setAttribute("aria-expanded", "false"); if (id === "fbDrawer") renderFb(); }

function resetResults() {
  state.extract = null; state.analysis = null; state.analyzedSig = null; state.saved = false; state.recorded = null; state.outcome = null; state.outcomeIn = {};
  state.selected = new Set(); state.choice = null; state.ack = false; state.open = new Set();
  $("#results").classList.remove("on"); show("#runError", false); show("#savedNote", false); show("#inputError", false);
  $$(".stepper a").forEach((a, i) => a.classList.toggle("off", i > 0));
}

/* ---------- wiring ---------- */
function initStepper() {
  const obs = new IntersectionObserver((ents) => ents.forEach((en) => { if (en.isIntersecting) $$(".stepper a").forEach((a) => a.classList.toggle("on", a.dataset.stage === en.target.id)); }), { rootMargin: "-45% 0px -50% 0px" });
  ["s-input", "s-eval", "s-decide", "s-validate"].forEach((id) => obs.observe(document.getElementById(id)));
}
function wire() {
  const drop = $("#drop"), fi = $("#fileInput");
  drop.onclick = (e) => { if (e.target.id !== "rmImg") fi.click(); };
  drop.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fi.click(); } };
  fi.onchange = () => { if (fi.files[0]) setImage(fi.files[0]); fi.value = ""; };
  ["dragenter", "dragover"].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add("drag"); }));
  ["dragleave", "drop"].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.remove("drag"); }));
  drop.addEventListener("drop", (e) => { const f = e.dataTransfer.files[0]; if (f) setImage(f); });
  document.addEventListener("paste", (e) => { const it = [...(e.clipboardData?.items || [])].find((i) => i.type.startsWith("image/")); if (it) setImage(it.getAsFile()); });
  $("#rmImg").onclick = (e) => { e.stopPropagation(); clearImage(); };
  $("#csvBtn").onclick = () => $("#csvInput").click();
  $("#csvInput").onchange = async (e) => { const f = e.target.files[0]; if (f) setCsv(f.name, await f.text()); e.target.value = ""; };
  $("#rmCsv").onclick = clearCsv;
  $("#evaluate").onclick = evaluate;
  $("#reassess").onclick = reassess;
  $("#startBtn").onclick = () => { $("#s-input").scrollIntoView({ behavior: "smooth" }); setTimeout(() => $("#situation").focus({ preventScroll: true }), 500); };
  $("#demoBtn").onclick = async () => { $("#s-input").scrollIntoView({ behavior: "smooth" }); await useSample("freshcrate"); $("#evaluate").focus({ preventScroll: true }); toast("Demo loaded. Click Evaluate to run it."); };
  $("#home").onclick = (e) => { e.preventDefault(); window.scrollTo({ top: 0, behavior: "smooth" }); };
  $("#selElig").onclick = selectEligible;
  $("#selClear").onclick = () => { state.selected = new Set(); state.ack = false; renderTable(); updateAuthOut(); };
  $("#resetAll").onclick = () => { if (!state.orig) return; state.interventions = clone(state.orig.ivs); state.fi = clone(state.orig.fi); state.assump = { ...clone(state.orig.assump), recovery: {} }; writeAdvanced(); renderAll(); toast("All assumptions reset"); };
  ["aBudget", "aMinRoi", "aRecovery", "aPeriods"].forEach((id) => $(`#${id}`).addEventListener("input", () => { readAdvanced(); if (state.analysis) { const cb = $("#cBudget"), cm = $("#cMinRoi"); if (cb) cb.value = state.assump.budget ?? ""; if (cm) cm.value = state.assump.minRoi ?? ""; renderTable(); refresh(); } }));
  $("#menuBtn").onclick = (e) => { e.stopPropagation(); const on = $("#menuPop").classList.toggle("on"); $("#menuBtn").setAttribute("aria-expanded", String(on)); };
  document.addEventListener("click", (e) => { if (!e.target.closest(".menu")) $("#menuPop").classList.remove("on"); });
  $$("[data-open]").forEach((b) => b.onclick = () => openDrawer(b.dataset.open));
  $$("[data-close]").forEach((b) => b.onclick = () => b.closest(".drawer").classList.remove("on"));
  $$(".drawer").forEach((d) => d.addEventListener("click", (e) => { if (e.target === d) d.classList.remove("on"); }));
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") { $$(".drawer.on").forEach((d) => d.classList.remove("on")); $("#menuPop").classList.remove("on"); } });
  $("#newCase").onclick = () => { $("#menuPop").classList.remove("on"); resetResults(); clearImage(); clearCsv(); $("#situation").value = ""; $("#proposal").value = ""; $$("#samples .chip").forEach((c) => c.classList.remove("active")); state.caseId = null; $("#s-input").scrollIntoView({ behavior: "smooth" }); };
  $("#fbSave").onclick = saveFb; $("#fbExport").onclick = exportFb;
}

wire(); initStepper(); loadSamples(); loadPlaybook();
