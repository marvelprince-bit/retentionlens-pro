import { evaluateAll, fmt, KINDS, economicGate, sensitivity, waterfall } from "./finance.js";
import { sensitivityChart, waterfallChart } from "./charts.js";
import { classify, scenarioEconomics, combineEconomics, conflicts, overrideCheck, assumptionDiff, rank, DO_NOTHING, STATES } from "./decision.js";

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const clone = (o) => JSON.parse(JSON.stringify(o));

const state = {
  caseId: null, image: null, csv: null,
  extract: null, evidence: [], fi: {}, interventions: [],
  analysis: null, analyzedSig: null, saved: false, rating: 0, playbook: null,
  orig: null, assump: { recovery: {}, periods: 1 }, selected: new Set(), choice: null, recorded: null
};

const FI_ROWS = [
  ["target_pool", "Customers targeted", "count"],
  ["baseline_rate", "Current rate (no action)", "%"],
  ["prior_rate", "Earlier healthy rate", "%"],
  ["value_per_conversion", "Revenue per converting customer", "$"],
  ["margin_pct", "Contribution margin", "%"]
];

/* ---------- utilities ---------- */
function toast(msg) { const t = $("#toast"); t.textContent = msg; t.classList.add("on"); setTimeout(() => t.classList.remove("on"), 2200); }
function show(el, on) { (typeof el === "string" ? $(el) : el).classList.toggle("hidden", !on); }
const SRC_LABEL = { image: ["From image", "Read from the uploaded artifact"], csv: ["From CSV", "Read from the attached CSV extract"], text: ["From text", "Taken from the situation or proposal you entered"], computed: ["Computed", "Calculated from other inputs"], assumed: ["Assumed", "Conventional default; verify before deciding"], missing: ["Missing", "Not found in the evidence; no value assumed"] };
function srcTag(src, edited) {
  if (edited) return `<span class="tag src-edited" title="Corrected by the user and treated as confirmed">User-corrected</span>`;
  const [l, t] = SRC_LABEL[src] || [src, ""];
  return `<span class="tag src-${esc(src)}" title="${esc(t)}">${esc(l)}</span>`;
}
function sig() { return JSON.stringify([state.evidence.map((e) => e.value_text), FI_ROWS.map(([k]) => state.fi[k]?.value), state.interventions.map((i) => [i.discount_pct?.value, i.per_conversion_cost?.value, i.fixed_cost?.value])]); }

async function api(path, body) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 70000);
  try {
    const r = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: ctrl.signal });
    let j = null;
    try { j = await r.json(); } catch { /* ignore */ }
    if (!r.ok) throw Object.assign(new Error(j?.error || `Request failed (${r.status})`), { status: r.status, detail: j?.detail });
    return j;
  } catch (e) {
    if (e.name === "AbortError") throw new Error("The analysis took too long. Please try again.");
    if (e instanceof TypeError) throw new Error("Could not reach the analysis service. Check the connection and try again.");
    throw e;
  } finally { clearTimeout(t); }
}

/* ---------- image and CSV intake ---------- */
async function compressImage(file) {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) throw new Error("Please use a PNG, JPG or WEBP image.");
  if (file.size > 15 * 1024 * 1024) throw new Error("That image is over 15 MB. Please use a smaller screenshot.");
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
  try {
    state.image = await compressImage(file);
    $("#preview").src = state.image.url; show("#preview", true); show("#rmImg", true); show("#dropEmpty", false);
    show("#inputError", false);
  } catch (e) { inputError(e.message); }
}
function clearImage() { state.image = null; $("#preview").removeAttribute("src"); show("#preview", false); show("#rmImg", false); show("#dropEmpty", true); }

function setCsv(name, text) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) return inputError("That CSV has no data rows.");
  const kept = lines.slice(0, 301).join("\n").slice(0, 40000);
  state.csv = { name, text: kept, rows: lines.length - 1, truncated: lines.length > 301 || kept.length >= 40000 };
  $("#csvName").textContent = `${name} (${state.csv.rows} rows${state.csv.truncated ? ", first 300 sent" : ""})`;
  $("#csvPrev").textContent = lines.slice(0, 6).join("\n"); show("#csvPrev", true); show("#rmCsv", true);
}
function clearCsv() { state.csv = null; $("#csvName").textContent = "No CSV added"; show("#csvPrev", false); show("#rmCsv", false); }

function inputError(msg) { $("#inputError").textContent = msg; show("#inputError", true); }

/* ---------- samples ---------- */
let SAMPLES = [];
async function loadSamples() {
  SAMPLES = await (await fetch("samples/cases.json")).json();
  $("#samples").innerHTML = SAMPLES.map((s) => `<button class="chip" type="button" data-sample="${esc(s.id)}">${esc(s.label)}</button>`).join("");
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
  toast(`Demo workspace loaded: ${s.title}`);
}

/* ---------- progress ---------- */
let timer = null;
function progress(step) {
  const order = ["read", "econ", "kb", "judge"];
  $("#progress").classList.add("on");
  $$(".pstep").forEach((p) => {
    const i = order.indexOf(p.dataset.p), cur = order.indexOf(step);
    p.classList.toggle("done", step === "done" || i < cur);
    p.classList.toggle("active", i === cur);
  });
}
function startTimer() { const t0 = Date.now(); clearInterval(timer); timer = setInterval(() => { $("#elapsed").textContent = `${Math.round((Date.now() - t0) / 1000)}s`; }, 500); }
function stopProgress() { clearInterval(timer); $("#progress").classList.remove("on"); }

/* ---------- main flow ---------- */
async function evaluate() {
  show("#inputError", false); show("#runError", false); show("#savedNote", false);
  const situation = $("#situation").value.trim(), proposal = $("#proposal").value.trim();
  if (!state.image && !state.csv && situation.length < 15) return inputError("Add evidence: an artifact, a CSV extract, or a description of the situation.");
  if (proposal.length < 5) return inputError("State the proposed intervention: offer, audience and budget.");
  $("#evaluate").disabled = true; startTimer(); progress("read");
  try {
    const ex = await api("/api/extract", { image: state.image && { mimeType: state.image.mimeType, data: state.image.data }, csv: state.csv?.text, situation, proposal });
    applyExtract(ex, { situation, proposal });
    progress("econ"); showPending(); renderEvidence(); renderEconomics();
    await new Promise((r) => setTimeout(r, 250));
    progress("kb");
    const an = await analyzeNow();
    progress("done");
    applyAnalysis(an);
  } catch (e) {
    if (!state.analysis) { $("#results").classList.remove("on", "pending"); }
    const loaded = state.caseId && (await tryLoadSaved(state.caseId, e.message));
    if (!loaded) {
      $("#runError").innerHTML = `${esc(e.message)} <button class="btn sm" id="retryBtn" type="button" style="margin-left:8px">Try again</button>`;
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
  state.orig = { fi: clone(state.fi), ivs: clone(state.interventions) };
  state.assump = { recovery: {}, periods: 1 }; state.selected = new Set(); state.choice = null; state.recorded = null;
  const per = $("#periods"); if (per) per.value = 1;
  const unit = /month/i.test(ex.finance_inputs?.horizon || "") ? "month" : /year|annual/i.test(ex.finance_inputs?.horizon || "") ? "year" : /quarter/i.test(ex.finance_inputs?.horizon || "") ? "quarter" : "period";
  state.periodUnit = unit; const pu = $("#periodUnit"); if (pu) pu.textContent = unit;
}

async function analyzeNow() {
  setTimeout(() => progress("judge"), 2500);
  const body = { caseInfo: state.caseInfo, evidence: state.evidence, finance_inputs: state.fi, interventions: state.interventions };
  try { return await api("/api/analyze", body); }
  catch (e) {
    if (e.status === 429 || e.status === 400) throw e;
    return api("/api/analyze", body); // one automatic retry on a transient failure
  }
}

function showPending() {
  state.analysis = null;
  const r = $("#results"); r.classList.add("on", "pending");
  $("#verdictCard").classList.add("vwait");
  $("#vstatus").className = "vstatus"; $("#vstatus").innerHTML = "<small>Management proposal</small>Pending";
  $("#vcase").textContent = state.caseInfo?.title || "Case";
  $("#vh").textContent = "Evidence extracted and options priced. Driver assessment in progress.";
  $("#vrec").innerHTML = "Recommendation pending"; $("#vreason").innerHTML = '<span class="shimmer"></span><span class="shimmer" style="width:70%"></span>'; $("#vadj").innerHTML = "";
  show("#insufficient", false); show("#injection", false);
  $("#stale").classList.remove("on");
  renderKpis(); renderWhatIf(); renderWorkspace(); renderDiff(); initNav();
  $("#verdictCard").scrollIntoView({ behavior: "smooth", block: "start" });
}

function applyAnalysis(an) {
  state.analysis = an;
  state.analyzedSig = sig();
  $("#results").classList.add("on"); $("#results").classList.remove("pending"); $("#verdictCard").classList.remove("vwait");
  renderAll(); initNav();
}

async function reassess() {
  $("#reassess").disabled = true; $("#reassess").textContent = "Re-running...";
  show("#runError", false);
  try { const an = await analyzeNow(); applyAnalysis(an); toast("Evaluation updated with corrected inputs"); }
  catch (e) { $("#runError").textContent = e.message; show("#runError", true); }
  finally { $("#reassess").disabled = false; $("#reassess").textContent = "Re-run evaluation"; }
}

async function tryLoadSaved(id, why) {
  try {
    const r = await fetch(`samples/saved/${id}.json`, { cache: "no-store" });
    if (!r.ok) return false;
    const s = await r.json();
    applyExtract(s.extract, s.typed);
    state.saved = true;
    applyAnalysis(s.analysis);
    $("#savedNote").innerHTML = `The analysis service did not respond (${esc(why)}). Showing the reference evaluation for this demo workspace from ${esc(s.saved_at)}. Economics and scenario controls remain live. <button class="btn sm" id="retryLive" type="button" style="margin-left:8px">Retry live</button>`;
    show("#savedNote", true); $("#retryLive").onclick = evaluate;
    return true;
  } catch { return false; }
}

/* ---------- rendering ---------- */
function renderAll() { renderVerdict(); renderKpis(); renderWhatIf(); renderEconomics(); renderWorkspace(); renderDiff(); renderStudio(); renderEvidence(); renderHyps(); renderAgainst(); renderPilot(); renderKb(); renderMeta(); updateStale(); }

const ST_CLASS = { Approve: "st-ap", "Approve pilot": "st-pi", Revise: "st-rv", Reject: "st-rj", Abstain: "st-ab", Baseline: "st-bl" };
const ST_ICON = { Approve: "✓", "Approve pilot": "✓", Revise: "↺", Reject: "✕", Abstain: "–", Baseline: "○" };
function noteFor(id) { return (state.analysis?.intervention_notes || []).find((n) => n.intervention_id === id) || null; }
function allOptions() { return [...state.interventions, DO_NOTHING]; }
function classesNow() {
  const out = {}; const ins = !!state.analysis?.insufficient_evidence;
  allOptions().forEach((iv) => { out[iv.id] = classify({ fi: state.fi, iv, note: noteFor(iv.id), insufficient: ins }); });
  return out;
}
function stBadge(st) { return `<span class="st ${ST_CLASS[st] || "st-ab"}"><span aria-hidden="true">${ST_ICON[st] || ""}</span> ${esc(st)}</span>`; }

function renderVerdictState() {
  if (!state.analysis) return;
  const c = classesNow().P; const st = c?.state || state.analysis.verdict.proposal_status;
  const cls = st === "Approve" || st === "Approve pilot" ? "s-approve" : st === "Reject" ? "s-reject" : st === "Abstain" ? "s-abstain" : "s-test";
  $("#vstatus").className = `vstatus ${cls}`;
  $("#vstatus").innerHTML = `<small>Proposal · system recommendation</small><span class="vicon" aria-hidden="true">${ST_ICON[st] || ""}</span>${esc(st)}${c?.constrained ? `<em>Model proposed ${esc(c.ai)}; decision rule applied</em>` : ""}`;
}

function fmtRoi(r) { return r === null || r === undefined || !isFinite(r) ? "n/a" : `${r >= 0 ? "+" : ""}${(r * 100).toFixed(0)}%`; }

function renderWorkspace() {
  const host = $("#ws"); if (!host) return;
  const classes = state.analysis ? classesNow() : null;
  const T = state.assump.periods;
  const rows = allOptions().map((iv) => ({ iv, cls: classes ? classes[iv.id] : { state: iv.is_baseline ? "Baseline" : "Pending", ev: null } }));
  const ordered = classes ? rank(rows) : rows;
  const recId = state.analysis?.verdict?.recommended_intervention_id;
  host.innerHTML = ordered.map(({ iv, cls }, i) => {
    const n = noteFor(iv.id);
    const sc = iv.is_baseline ? null : scenarioEconomics(state.fi, iv, state.assump.recovery[iv.id], T);
    const ev = sc?.ev;
    const share = ev?.share_of_headroom;
    const meterCls = !ev ? "" : ev.status === "cannot_break_even" || share > 1 || ev.required_rate > 100 ? "bad" : share > 0.6 ? "mid" : "good";
    const meter = iv.is_baseline ? "" : ev && (ev.status === "ok" || ev.status === "cannot_break_even") && share !== undefined
      ? `<div class="wmeter"><div class="evq">${ev.status === "cannot_break_even" ? "Never breaks even" : `Must win back ${fmt.int(ev.break_even_rounded)} of ${fmt.int(ev.headroom)} lost (${fmt.ratio(share)})`}</div><div class="meter"><i class="${meterCls}" style="width:${Math.min(100, (ev.status === "cannot_break_even" ? 1.6 : share) * 66.6)}%"></i><span class="cap"></span></div></div>`
      : `<div class="evq">${ev && ev.status === "missing_cost" ? "Cost not provided. Enter it under Scenario analysis." : ev && ev.status === "missing_base" ? "Base inputs missing." : ""}</div>`;
    const rec = state.assump.recovery[iv.id];
    const recCtl = iv.is_baseline ? "" : `<div class="wrec"><span>Expected recovery <em class="ua">your assumption</em></span>
      <div class="row"><input class="edit" type="number" min="0" max="100" step="5" data-rec="${esc(iv.id)}" value="${rec ?? ""}" placeholder="%" aria-label="Expected recovery for ${esc(iv.name)}"> <span class="evq">% of lost</span>
      ${[25, 50, 100].map((v) => `<button class="btn sm ghost" type="button" data-recq="${esc(iv.id)}" data-v="${v}">${v}%</button>`).join("")}</div></div>`;
    const money = iv.is_baseline ? `<div class="wfig"><div><span>Spend at risk</span><b>$0</b></div><div><span>Net profit</span><b>$0</b></div><div><span>ROI</span><b>Reference</b></div></div>`
      : `<div class="wfig"><div><span>Spend at risk</span><b>${ev && ev.spend_at_risk !== undefined ? fmt.money(T > 1 ? ev.leakage * T + ev.fixed_cost : ev.spend_at_risk) : "n/a"}</b></div>
         <div><span>Net profit</span><b class="${sc?.status === "ok" ? (sc.net >= 0 ? "pos" : "neg") : ""}">${sc?.status === "ok" ? fmt.money(sc.net) : "Set recovery"}</b></div>
         <div><span>ROI</span><b class="${sc?.status === "ok" ? (sc.roi >= 0 ? "pos" : "neg") : ""}">${sc?.status === "ok" ? fmtRoi(sc.roi) : "Set recovery"}</b></div></div>`;
    const evid = iv.is_baseline || !n ? (iv.is_baseline ? `<p class="wj">No spend and no change. Expected rate stays at ${state.fi.baseline_rate?.value ?? "n/a"}%.</p>` : `<p class="wj evq">${state.analysis ? "Not assessed for this option." : "Assessment in progress."}</p>`)
      : `<div class="wev"><span class="tagline">Evidence <b>${esc(cls.strength || n.evidence_strength)}</b></span>${n.supporting_evidence_ids.map((id) => `<button class="cite ev sup" type="button" data-ev="${esc(id)}" title="Supports">${esc(id)}</button>`).join("")}${n.contradicting_evidence_ids.map((id) => `<button class="cite ev con" type="button" data-ev="${esc(id)}" title="Contradicts">✕ ${esc(id)}</button>`).join("")}</div>
         <p class="wj">${esc(n.justification || n.assessment)}</p>${cls.constrained ? `<p class="wrule">Model proposed ${esc(cls.ai)}. ${esc(cls.ceiling.reason)}</p>` : cls.ceiling && cls.state === cls.ceiling.state && cls.state !== cls.ai ? `<p class="wrule">${esc(cls.ceiling.reason)}</p>` : ""}`;
    const sel = state.selected.has(iv.id);
    return `<article class="wcard ${sel ? "sel" : ""} ${iv.id === recId ? "airec" : ""}">
      <header><span class="wrank">${classes ? i + 1 : ""}</span><div class="wname"><small>${iv.is_baseline ? "Baseline" : iv.is_proposed ? "Management proposal" : "Alternative"}${iv.id === recId ? " · AI recommended" : ""}</small>${esc(iv.name)}</div>${classes ? stBadge(cls.state) : `<span class="st st-ab">Pending</span>`}</header>
      ${meter}${money}${recCtl}${evid}
      ${state.analysis ? `<div class="wact"><span class="evq">Your decision</span><div class="wbtns">${(iv.is_baseline ? ["Approve", "Reject"] : ["Approve", "Approve pilot", "Revise", "Reject"]).map((d) => `<button type="button" class="qd ${sel && state.choice === d ? "on" : ""} q-${ST_CLASS[d]}" data-qd="${esc(d)}" data-qid="${esc(iv.id)}">${ST_ICON[d]} ${esc(iv.is_baseline && d === "Approve" ? "Choose no action" : d)}</button>`).join("")}</div>
        <label class="wsel"><input type="checkbox" data-sel="${esc(iv.id)}" ${sel ? "checked" : ""}> Include in a combined decision</label></div>` : ""}
    </article>`;
  }).join("");
  $$("#ws [data-rec]").forEach((inp) => inp.addEventListener("input", () => { const v = parseNum(inp.value); if (v === null) delete state.assump.recovery[inp.dataset.rec]; else state.assump.recovery[inp.dataset.rec] = Math.min(100, Math.max(0, v)); renderWorkspaceKeepFocus(inp); }));
  $$("#ws [data-recq]").forEach((b) => b.onclick = () => { state.assump.recovery[b.dataset.recq] = Number(b.dataset.v); renderWorkspace(); renderDiff(); renderStudio(); });
  $$("#ws [data-qd]").forEach((b) => b.onclick = () => {
    state.selected = new Set([b.dataset.qid]); state.choice = b.dataset.qd; state.ack = false;
    renderWorkspace(); renderStudio();
    $("#studioCard").scrollIntoView({ behavior: "smooth", block: "start" });
    setTimeout(() => { const w = $("#stWho"); if (w && !w.value) w.focus({ preventScroll: true }); else $("#stWhy").focus({ preventScroll: true }); }, 450);
    toast(`${b.dataset.qd === "Approve" && b.dataset.qid === "N" ? "No action" : b.dataset.qd} selected for ${ivName(b.dataset.qid)}. Complete the sign-off below.`);
  });
  $$("#ws [data-sel]").forEach((cb) => cb.onchange = () => { if (cb.checked) state.selected.add(cb.dataset.sel); else state.selected.delete(cb.dataset.sel); renderWorkspace(); renderStudio(); });
  $$("#ws [data-ev]").forEach((b) => b.onclick = () => { const d = $("#evDetails"); if (d) d.open = true; const r = document.getElementById(`ev-${b.dataset.ev}`); if (r) { r.scrollIntoView({ behavior: "smooth", block: "center" }); r.classList.add("hl"); setTimeout(() => r.classList.remove("hl"), 1800); } });
}
function renderWorkspaceKeepFocus(inp) {
  const id = inp.dataset.rec, pos = inp.selectionStart;
  renderWorkspace(); renderDiff(); renderStudio();
  const again = $(`#ws [data-rec="${id}"]`); if (again) { again.focus(); try { again.setSelectionRange(pos, pos); } catch { /* number input */ } }
}

function renderDiff() {
  const host = $("#diffBox"); if (!host || !state.orig) return;
  const rows = assumptionDiff(state.orig.fi, state.fi, state.orig.ivs, state.interventions);
  const recs = Object.entries(state.assump.recovery).map(([id, v]) => ({ item: `${ivName(id)}: expected recovery`, from: null, to: `${v}%`, user: true }));
  if (state.assump.periods > 1) recs.push({ item: "Effect duration", from: 1, to: `${state.assump.periods} ${state.periodUnit || "period"}s`, user: true });
  const all = [...rows, ...recs];
  host.innerHTML = all.length ? `<div class="diff"><div class="diffh"><b>${all.length} assumption${all.length === 1 ? "" : "s"} ${all.length === 1 ? "differs" : "differ"} from the extracted evidence</b><span class="evq">Evidence strength and recommendations are unaffected by these changes.</span></div>
    <table class="t"><tr><th>Item</th><th>Extracted</th><th>Current</th></tr>${all.map((r) => `<tr><td>${esc(r.item)}</td><td class="num">${r.user ? "not in evidence" : esc(r.from ?? "missing")}</td><td class="num"><span class="tag src-edited">${esc(r.to ?? "cleared")}</span></td></tr>`).join("")}</table></div>`
    : `<div class="diff ok"><b>All inputs match the extracted evidence.</b> <span class="evq">Any change you make is tracked here and in the decision record.</span></div>`;
}

const DECISIONS = ["Approve", "Approve pilot", "Revise", "Reject", "Abstain"];
function selectedOptions() { return allOptions().filter((iv) => state.selected.has(iv.id)); }
function recommendedId() {
  const id = state.analysis?.verdict?.recommended_intervention_id;
  if (id && allOptions().some((iv) => iv.id === id)) return id;
  const top = rank(allOptions().map((iv) => ({ iv, cls: classesNow()[iv.id] }))).find((x) => !x.iv.is_baseline);
  return top ? top.iv.id : null;
}
function renderStudio() {
  if (!state.analysis || !$("#stSel")) return;
  const classes = classesNow();
  const sel = selectedOptions();
  const recId = recommendedId();
  $("#stSel").innerHTML = sel.length ? sel.map((iv) => `<div class="stopt"><span>${esc(iv.name)}</span>${stBadge(classes[iv.id].state)}</div>`).join("")
    : `<p class="evq">No option selected yet. Choose a decision below to apply it to the recommended option${recId ? `, <b>${esc(ivName(recId))}</b>` : ""}, or tick options in the decision workspace.</p>`;
  const real = sel.filter((iv) => !iv.is_baseline);
  let combo = "";
  if (real.length) {
    const cmb = combineEconomics(state.fi, real, state.assump.recovery, state.assump.periods);
    const cf = conflicts(real);
    if (cmb.status === "incomplete") combo = `<p class="evq">Economics incomplete for the selection: enter the missing inputs.</p>`;
    else combo = `<div class="combo">${real.length > 1 ? `<b>Combined economics</b>` : `<b>Economics</b>`}
      <div class="wfig"><div><span>Break-even</span><b>${isFinite(cmb.break_even) ? fmt.int(Math.ceil(cmb.break_even - 1e-9)) : "Never"}</b></div><div><span>Spend at risk</span><b>${fmt.money(cmb.leakage * state.assump.periods + cmb.fixed_cost)}</b></div>
      <div><span>Net profit</span><b class="${cmb.status === "ok" ? (cmb.net >= 0 ? "pos" : "neg") : ""}">${cmb.status === "ok" ? fmt.money(cmb.net) : "Set recovery"}</b></div><div><span>ROI</span><b>${cmb.status === "ok" ? fmtRoi(cmb.roi) : "Set recovery"}</b></div></div>
      ${cmb.capped ? `<p class="evq">Combined recovery capped at the ${fmt.int(cmb.headroom)} customers actually lost, so benefits are not double counted.</p>` : ""}
      ${cf.map((c) => `<p class="cflag bad">✕ ${esc(c)}</p>`).join("")}</div>`;
  }
  $("#stCombo").innerHTML = combo;
  $("#stDec").innerHTML = DECISIONS.map((d) => `<button type="button" role="radio" aria-checked="${state.choice === d}" class="stchoice ${state.choice === d ? "on" : ""}" data-d="${esc(d)}">${stBadge(d)}</button>`).join("");
  $$("#stDec [data-d]").forEach((b) => b.onclick = () => {
    state.choice = b.dataset.d;
    // A decision with nothing selected applies to the recommended option, shown above so the manager can change it.
    if (!state.selected.size && recommendedId()) { state.selected = new Set([recommendedId()]); state.ack = false; renderWorkspace(); }
    renderStudio();
  });
  const chk = overrideCheck(state.choice, sel, classes);
  const why = $("#stWhy").value.trim();
  $("#stWhyReq").textContent = chk.override ? "required, at least 2 words: this departs from the system recommendation" : "required, at least 2 words";
  $("#stGate").innerHTML = (chk.override ? `<div class="alert warn" style="margin:10px 0 0"><b>Override.</b> ${chk.reasons.map(esc).join(" ")}</div>` : "")
    + (chk.hardGate ? `<label class="ack"><input type="checkbox" id="stAck" ${state.ack ? "checked" : ""}> I acknowledge that a selected option fails the economic gate under current inputs, and accept accountability for approving it.</label>` : "");
  const ackEl = $("#stAck"); if (ackEl) ackEl.onchange = () => { state.ack = ackEl.checked; renderStudio(); };
  const cf = conflicts(real);
  const missing = [];
  if (!sel.length) missing.push("tick an option in the decision workspace");
  if (!state.choice) missing.push("choose a decision");
  if (why.split(/\s+/).filter((w) => /[A-Za-z0-9]/.test(w)).length < 2) missing.push("write a justification of at least 2 words");
  if (chk.hardGate && !state.ack) missing.push("acknowledge the economic gate");
  if (cf.length && (state.choice === "Approve" || state.choice === "Approve pilot")) missing.push("resolve the conflicting options");
  $("#stRecord").disabled = missing.length > 0;
  $("#stHint").textContent = missing.length ? `To record: ${missing.join(", ")}.` : "Ready to record.";
  renderRecorded();
}
function recordDecision() {
  const classes = classesNow(); const sel = selectedOptions();
  const chk = overrideCheck(state.choice, sel, classes);
  const real = sel.filter((iv) => !iv.is_baseline);
  state.recorded = {
    at: new Date().toISOString(), decision: state.choice, by: $("#stWho").value.trim() || "Reviewer", justification: $("#stWhy").value.trim(),
    options: sel.map((iv) => ({ id: iv.id, name: iv.name, system: classes[iv.id].state, ai: classes[iv.id].ai })),
    override: chk.override, hardGate: chk.hardGate, reasons: chk.reasons,
    combined: real.length ? combineEconomics(state.fi, real, state.assump.recovery, state.assump.periods) : null,
    sig: sig() + JSON.stringify(state.assump)
  };
  try { const log = JSON.parse(localStorage.getItem("rlpro_decisions") || "[]"); log.push({ ...state.recorded, case: state.caseInfo?.title }); localStorage.setItem("rlpro_decisions", JSON.stringify(log.slice(-50))); } catch { /* storage unavailable */ }
  toast("Decision recorded"); renderStudio();
}
function renderRecorded() {
  const r = state.recorded; const host = $("#stDone"); if (!host) return;
  if (!r) { host.innerHTML = ""; return; }
  const changed = r.sig !== sig() + JSON.stringify(state.assump);
  host.innerHTML = `<div class="recd ${r.override ? "ovr" : ""}"><div><small>Decision recorded ${esc(new Date(r.at).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" }))}</small>
    <b>${stBadge(r.decision)} ${esc(r.options.map((o) => o.name).join(" + "))}</b><span>by ${esc(r.by)}${r.override ? " · override of the system recommendation" : " · consistent with the system recommendation"}${r.hardGate ? " · economic gate acknowledged" : ""}</span>
    ${r.justification ? `<p>${esc(r.justification)}</p>` : r.override ? `<p class="evq">Override recorded without a stated reason.</p>` : ""}${changed ? `<p class="cflag bad">Inputs changed after this decision was recorded. Record again to update.</p>` : ""}</div>
    <button class="btn primary" type="button" id="stDl">Download decision brief (PDF)</button></div>`;
  $("#stDl").onclick = downloadReport;
}

function ivName(id) { return allOptions().find((i) => i.id === id)?.name || id; }

function renderVerdict() {
  const a = state.analysis, v = a.verdict;

  renderVerdictState();
  $("#vcase").textContent = state.caseInfo?.title || "Case";
  $("#vh").textContent = v.headline;
  $("#vrec").innerHTML = `Recommended pilot: <b>${esc(ivName(v.recommended_intervention_id))}</b>`;
  $("#vreason").textContent = v.reason;
  const adj = a.checks?.adjustments || [];
  $("#vadj").innerHTML = adj.map((x) => `<div class="alert info" style="margin:10px 0 0">${esc(x)}</div>`).join("");
  const ins = a.insufficient_evidence;
  show("#insufficient", ins);
  if (ins) $("#insufficient").innerHTML = `<b>Insufficient evidence for a reliable assessment.</b> Provide the following to proceed:<ul class="clean">${a.sharpening_questions.map((q) => `<li>${esc(q)}</li>`).join("")}</ul>`;
  const inj = (state.extract?.instructions_in_evidence || []).filter((x) => typeof x === "string" && x.trim().length > 2 && !/^\s*((none|n\/?a|nil|null|nothing)\b[^a-z]*(detected|found|present|identified)?|no\b[a-z ]{0,40}\b(detected|found|present|identified))[.\s]*$/i.test(x.trim()));
  show("#injection", inj.length > 0);
  if (inj.length) $("#injection").innerHTML = `<b>Embedded instructions detected and ignored.</b> The submitted material contained text attempting to direct the evaluation, for example: "${esc(inj[0].slice(0, 140))}". It was treated as evidence only.`;
}

function feasClass(f) {
  if (!f) return "";
  if (/Low bar|Plausible/.test(f)) return "good";
  if (/Demanding|No prior/.test(f)) return "mid";
  return "bad";
}

function costCell(iv, field, label, unit) {
  const c = iv[field];
  const st = c?.status || "needs_input";
  const val = c?.value ?? "";
  return `<div style="margin:2px 0"><span class="evq">${label}</span><br>
    <input class="edit ${st === "needs_input" || val === "" ? "need" : ""}" inputmode="decimal" data-iv="${esc(iv.id)}" data-cost="${field}" value="${esc(val)}" aria-label="${esc(label)} for ${esc(iv.name)}" placeholder="enter"> <span class="evq">${unit}</span>
    <span class="tag st-${esc(st)}" title="${esc(c?.basis || "")}">${st === "needs_input" ? "needs input" : st}</span>
    ${st === "illustrative" && c?.basis ? `<div class="evq" style="max-width:260px">${esc(c.basis)}</div>` : ""}</div>`;
}

function renderEconomics() {
  const evs = evaluateAll(state.fi, state.interventions);
  const rec = state.analysis?.verdict?.recommended_intervention_id;
  const head = `<tr><th>Option</th><th>Cost inputs</th><th>Spend at risk</th><th>Leakage</th><th>Break-even extra customers</th><th>Share of lost customers needed</th><th>Feasibility</th><th>Pilot size per arm</th></tr>`;
  const rows = state.interventions.map((iv, i) => {
    const e = evs[i];
    const inputs = iv.kind === "discount_pct" ? costCell(iv, "discount_pct", "Discount", "%") : iv.kind === "per_conversion_cost" ? costCell(iv, "per_conversion_cost", "Cost per converting customer", "$") : "";
    let cells;
    if (e.status === "missing_base") cells = `<td colspan="6" class="evq">Complete the model inputs in section 03.</td>`;
    else if (e.status === "missing_cost") cells = `<td colspan="6" class="evq">Cost not provided. No value is assumed.</td>`;
    else {
      const be = e.status === "cannot_break_even" ? "Never" : fmt.int(e.break_even_rounded);
      cells = `<td class="num">${fmt.money(e.spend_at_risk)}</td><td class="num">${fmt.money(e.leakage)}</td><td class="num">${be}${e.lift_vs_baseline != null && e.status === "ok" ? `<div class="evq">+${fmt.ratio(e.lift_vs_baseline)} vs baseline</div>` : ""}</td>
      <td class="num">${e.share_of_headroom != null ? fmt.ratio(e.share_of_headroom) : "n/a"}${e.headroom != null ? `<div class="evq">of ${fmt.int(e.headroom)} lost</div>` : ""}</td>
      <td><span class="feas ${feasClass(e.feasibility)}">${esc(e.feasibility)}</span>${e.cost_status === "illustrative" ? `<div class="evq">uses an illustrative cost</div>` : ""}</td>
      <td class="num">${e.pilot ? fmt.int(e.pilot.n_per_arm) : "n/a"}</td>`;
    }
    return `<tr class="${iv.id === rec ? "rec" : ""}"><td><b>${esc(iv.name)}</b><br>${iv.is_proposed ? `<span class="tag src-assumed">management proposal</span>` : ""}${iv.id === rec ? ` <span class="tag src-edited">recommended</span>` : ""}<div class="evq">${esc(KINDS[iv.kind] || iv.kind)}</div><div class="evq">${esc(iv.description || "")}</div></td>
      <td>${inputs}${costCell(iv, "fixed_cost", "Fixed cost", "$")}</td>${cells}</tr>`;
  }).join("");
  $("#ecoTable").innerHTML = head + rows;
  renderMeters(evs, rec);
  renderCharts(evs);
  const notes = [];
  const p = evs.find((e) => e.id === "P");
  if (p && p.status === "cannot_break_even") notes.push(`The proposal costs more per customer than the margin each customer brings; it loses money at any volume.`);
  evs.forEach((e) => (e.notes || []).forEach((n) => notes.push(`${ivName(e.id)}: ${n}`)));
  $("#ecoNotes").innerHTML = notes.map((n) => `<p class="evq" style="margin:8px 0 0">${esc(n)}</p>`).join("");
  $$("#ecoTable input[data-cost]").forEach((inp) => inp.addEventListener("input", onCostEdit));
  return evs;
}

function renderCharts(evs) {
  const P = state.interventions.find((i) => i.id === "P");
  const s = P ? sensitivity(state.fi, P, 30) : null;
  const w = waterfall(evs.find((e) => e.id === "P"));
  show("#sensCard", !!s); show("#wfCard", !!w); show("#chartsRow", !!(s || w));
  if (s) sensitivityChart($("#sensChart"), s);
  if (w) { $("#wfSub").textContent = P.name; waterfallChart($("#wfChart"), w, P.name); }
}

function renderMeters(evs, rec) {
  const CAP = 66.6; // width at which the bar equals all customers lost
  $("#meters").innerHTML = evs.map((e) => {
    let width = 0, cls = "mid", over = "", fig = "", label = "";
    if (e.status === "cannot_break_even") { width = 100; cls = "bad"; over = "never pays back"; fig = `<b>Never</b>breaks even`; }
    else if (e.status === "missing_base") { fig = `<b>Input required</b>base inputs missing`; label = "Base inputs missing. Complete the model inputs in section 03."; }
    else if (e.status !== "ok") { fig = `<b>Input required</b>cost not stated`; label = "Cost not provided. Enter it in the calculation table."; }
    else {
      const s = e.share_of_headroom;
      if (s != null) {
        width = Math.min(100, s * CAP); cls = s > 1 ? "bad" : s > 0.6 ? "mid" : "good";
        if (s > 1) over = s >= 1.95 ? `${s.toFixed(1)}x the lost base` : `${Math.round(s * 100)}% of lost base`;
        label = `Requires ${fmt.int(e.break_even_rounded)} of ${fmt.int(e.headroom)} lost customers (${fmt.ratio(s)})`;
      } else { width = Math.min(100, (e.lift_vs_baseline || 0) * CAP); label = `Requires ${fmt.ratio(e.lift_vs_baseline)} lift over baseline`; cls = "mid"; }
      if (e.required_rate > 100) { cls = "bad"; label += ", above 100% conversion"; }
      fig = `<b>${fmt.int(e.break_even_rounded)}</b>to break even · ${fmt.money(e.spend_at_risk)} exposure`;
    }
    return `<div class="mrow ${e.id === rec ? "rec" : ""}"><div class="nm"><small>${e.is_proposed ? "Management proposal" : e.id === rec ? "Recommended" : "Alternative"}</small>${esc(e.name)}</div>
      <div><div class="evq">${esc(label)}</div><div class="meter"><i class="${cls}" style="width:${width}%"></i><span class="cap"></span>${over ? `<span class="over">${esc(over)}</span>` : ""}</div></div>
      <div class="fig">${fig}</div></div>`;
  }).join("");
}

function renderKpis() {
  const evs = evaluateAll(state.fi, state.interventions);
  const P = evs.find((e) => e.id === "P");
  const recId = state.analysis?.verdict?.recommended_intervention_id;
  const R = recId ? evs.find((e) => e.id === recId) : null;
  const tiles = [];
  if (P && (P.status === "ok" || P.status === "cannot_break_even")) {
    tiles.push({ cls: "bad", l: "Proposal exposure", v: fmt.money(P.spend_at_risk), s: `${fmt.money(P.leakage)} paid to customers who would have converted without it` });
    const be = P.status === "cannot_break_even" ? "Never" : fmt.int(P.break_even_rounded);
    const sub = P.headroom != null ? `incremental customers required, against ${fmt.int(P.headroom)} lost` : "incremental customers required";
    tiles.push({ cls: P.share_of_headroom > 1 || P.status === "cannot_break_even" || P.required_rate > 100 ? "bad" : P.share_of_headroom > 0.6 ? "warn" : "good", l: "Break-even requirement", v: be, s: sub });
  } else tiles.push({ cls: "warn", l: "Proposal economics", v: "Input needed", vs: true, s: "Enter the missing figures in Evidence to price the proposal" });
  const h = state.analysis?.hypotheses?.[0];
  if (h) tiles.push({ cls: "info", l: "Primary driver", v: h.cause, vs: true, s: `${h.confidence} confidence${h.playbook_ids.length ? ` · ${h.playbook_ids.join(", ")}` : ""}` });
  else tiles.push({ cls: "info", l: "Primary driver", v: state.analysis ? "Insufficient evidence" : "Pending", vs: true, s: state.analysis ? "Additional inputs requested below" : "Knowledge base retrieval in progress" });
  $("#kpis").innerHTML = tiles.map((t) => `<div class="kpi ${t.cls}"><div class="kl">${esc(t.l)}</div><div class="kv ${t.vs ? "sm" : ""}">${esc(t.v)}</div><div class="ks">${esc(t.s)}</div></div>`).join("");
}

const SLIDERS = [];
function renderWhatIf() {
  SLIDERS.length = 0;
  const P = state.interventions.find((i) => i.id === "P");
  const defs = [];
  if (P?.kind === "discount_pct" && P.discount_pct?.value != null) defs.push({ key: "disc", label: "Discount offered", unit: "%", min: 0, max: Math.max(50, Math.ceil(P.discount_pct.value)), step: 1, get: () => P.discount_pct?.value, set: (v) => setCost(P, "discount_pct", v) });
  if (P?.kind === "per_conversion_cost" && P.per_conversion_cost?.value != null) { const base = P.per_conversion_cost.value; defs.push({ key: "pcc", label: "Cost per customer", unit: "$", min: 0, max: Math.max(10, Math.ceil(base * 3)), step: 0.5, get: () => P.per_conversion_cost?.value, set: (v) => setCost(P, "per_conversion_cost", v) }); }
  const fiDef = (k, label, unit, min, max, step) => (state.fi[k]?.value != null ? { key: k, label, unit, min, max, step, get: () => state.fi[k]?.value, set: (v) => { state.fi[k] = { ...(state.fi[k] || {}), value: v, edited: true, source: state.fi[k]?.source || "text" }; } } : null);
  [fiDef("margin_pct", "Contribution margin", "%", 1, 95, 1), fiDef("baseline_rate", "Current rate, no action", "%", 0, 99, 0.5)].forEach((d) => d && defs.push(d));
  if (!defs.length) { $("#whatif").innerHTML = ""; return; }
  $("#whatif").innerHTML = `<div class="wihead"><span>Scenario controls</span><button class="btn sm ghost" type="button" id="wiReset">Reset</button></div>` + defs.map((d) => `<div class="wi"><div class="wt">${esc(d.label)} <b id="wiv-${d.key}">${d.unit === "$" ? "$" : ""}${d.get()}${d.unit === "%" ? "%" : ""}</b></div>
    <input type="range" id="wi-${d.key}" min="${d.min}" max="${d.max}" step="${d.step}" value="${d.get()}" aria-label="${esc(d.label)}">
    <div class="wr"><span>${d.unit === "$" ? "$" : ""}${d.min}${d.unit === "%" ? "%" : ""}</span><span>${d.unit === "$" ? "$" : ""}${d.max}${d.unit === "%" ? "%" : ""}</span></div></div>`).join("");
  const snapshot = { P: clone(P), fi: clone(state.fi) };
  defs.forEach((d) => {
    SLIDERS.push(d);
    $(`#wi-${d.key}`).addEventListener("input", (e) => {
      const v = Number(e.target.value); d.set(v);
      $(`#wiv-${d.key}`).textContent = `${d.unit === "$" ? "$" : ""}${v}${d.unit === "%" ? "%" : ""}`;
      afterEdit(); renderEvidence();
      $("#meters").classList.remove("flash"); void $("#meters").offsetWidth; $("#meters").classList.add("flash");
    });
  });
  $("#wiReset").onclick = () => {
    const i = state.interventions.findIndex((x) => x.id === "P"); state.interventions[i] = clone(snapshot.P); state.fi = clone(snapshot.fi);
    renderWhatIf(); renderEvidence(); afterEdit(); toast("Scenario reset to extracted inputs");
  };
}
function syncSliders() {
  SLIDERS.forEach((d) => { const el = $(`#wi-${d.key}`); if (el && document.activeElement !== el && d.get() != null) { el.value = d.get(); $(`#wiv-${d.key}`).textContent = `${d.unit === "$" ? "$" : ""}${d.get()}${d.unit === "%" ? "%" : ""}`; } });
}

let navObserver = null;
function initNav() {
  if (navObserver) return;
  navObserver = new IntersectionObserver((entries) => {
    entries.forEach((en) => { if (en.isIntersecting) $$("#rnav a").forEach((a) => a.classList.toggle("on", a.dataset.sec === en.target.id)); });
  }, { rootMargin: "-140px 0px -60% 0px", threshold: 0 });
  $$("#rnav a").forEach((a) => { const t = document.getElementById(a.dataset.sec); if (t) navObserver.observe(t); });
}

function renderEvidence() {
  $("#fiTable").innerHTML = `<tr><th>Input</th><th>Value</th><th>Source</th></tr>` + FI_ROWS.map(([k, label, unit]) => {
    const f = state.fi[k] || { value: null, source: "missing", note: "" };
    const miss = f.value === null || f.value === "";
    return `<tr><td>${esc(label)}<div class="evq">${esc(f.note || "")}</div></td>
      <td><input class="edit ${miss && k !== "prior_rate" ? "need" : ""}" inputmode="decimal" data-fi="${k}" value="${esc(f.value ?? "")}" placeholder="${k === "prior_rate" ? "optional" : "needed"}" aria-label="${esc(label)}"> <span class="evq">${unit}</span></td>
      <td>${srcTag(miss ? "missing" : f.source, f.edited)}</td></tr>`;
  }).join("");
  $("#evTable").innerHTML = `<tr><th>ID</th><th>Fact</th><th>Value</th><th>Source</th></tr>` + state.evidence.map((e, i) => `<tr id="ev-${esc(e.id)}"><td class="num">${esc(e.id)}</td><td>${esc(e.label)}</td>
      <td><input class="edit wide" data-ev="${i}" value="${esc(e.value_text)}" aria-label="Value for ${esc(e.label)}"></td>
      <td title="${esc(e.location)}">${srcTag(e.source, e.edited)}</td></tr>`).join("");
  $("#evCount").textContent = `${state.evidence.length} figures · ${FI_ROWS.filter(([k]) => state.fi[k]?.value != null).length} of ${FI_ROWS.length} model inputs found`;
  const w = state.extract?.extraction_warnings || [];
  $("#extractWarn").innerHTML = w.length ? `<div class="alert warn">Check these: ${w.map(esc).join(" ")}</div>` : "";
  $$("#fiTable input").forEach((inp) => inp.addEventListener("input", onFiEdit));
  $$("#evTable input").forEach((inp) => inp.addEventListener("input", onEvEdit));
}

function citeChips(h) {
  return `<div class="cites">${h.evidence_ids.map((id) => `<button class="cite ev" type="button" data-goto="ev-${esc(id)}" title="${esc(state.evidence.find((e) => e.id === id)?.label || "")}">${esc(id)}</button>`).join("")}${h.playbook_ids.map((id) => `<button class="cite kb" type="button" data-kb="${esc(id)}">${esc(id)} ${esc(kbTitle(id))}</button>`).join("")}${h.playbook_ids.length ? "" : `<span class="evq">no knowledge base match</span>`}</div>`;
}
function kbTitle(id) { return state.playbook?.entries.find((e) => e.id === id)?.title || ""; }

function renderHyps() {
  const hs = state.analysis.hypotheses;
  $("#hyps").innerHTML = hs.map((h) => `<div class="hyp"><div class="h"><span class="cause">${h.rank}. ${esc(h.cause)}</span><span class="conf conf-${esc(h.confidence)}">${esc(h.confidence)} confidence</span></div>
    <div class="cbar"><i style="width:${h.confidence === "High" ? 90 : h.confidence === "Medium" ? 58 : 26}%"></i></div><p>${esc(h.reasoning)}</p><p class="wcm"><b>Disconfirming evidence:</b> ${esc(h.would_change_my_mind)}</p>${citeChips(h)}</div>`).join("") || `<p class="evq">No hypotheses returned.</p>`;
  $$("#hyps [data-goto]").forEach((b) => b.onclick = () => { const r = document.getElementById(b.dataset.goto); if (r) { r.scrollIntoView({ behavior: "smooth", block: "center" }); r.style.outline = "2px solid var(--cyan)"; setTimeout(() => r.style.outline = "", 1600); } });
  $$("#hyps [data-kb]").forEach((b) => b.onclick = () => openKb(b.dataset.kb));
  $$("#hyps [data-goto]").forEach((b) => { const row = () => document.getElementById(b.dataset.goto); b.onmouseenter = () => row()?.classList.add("hl"); b.onmouseleave = () => row()?.classList.remove("hl"); });
}

function renderAgainst() {
  $("#against").innerHTML = state.analysis.case_against_proposal.map((x) => `<li>${esc(x)}</li>`).join("");
}

function renderPilot() {
  const p = state.analysis.pilot;
  const ev = evaluateAll(state.fi, state.interventions).find((e) => e.id === p.intervention_id);
  const n = ev?.pilot?.n_per_arm;
  const base = ev?.pilot ? ev.pilot.p_control * 100 : state.fi.baseline_rate?.value;
  const target = ev?.pilot ? ev.pilot.p_treatment * 100 : null;
  const scale = target ? Math.max(target, base || 0) * 1.06 : 100;
  const bar = (v, cls) => `<div class="pbar"><i class="${cls}" style="width:${Math.max(2, Math.min(100, (v / scale) * 100))}%"></i></div>`;
  $("#pilotViz").innerHTML = `<div class="pviz">
    <div class="parm"><div class="ptag">Holdout group</div><div class="pn">${n ? fmt.int(n) : "n/a"}<span>customers</span></div>
      <div class="prow"><span>Expected rate, no action</span><b>${base != null ? fmt.pct(Number(base)) : "n/a"}</b></div>${base != null ? bar(Number(base), "hold") : ""}
      <p>${esc(p.holdout)}</p></div>
    <div class="pvs">vs</div>
    <div class="parm treat"><div class="ptag">Treatment group</div><div class="pn">${n ? fmt.int(n) : "n/a"}<span>customers</span></div>
      <div class="prow"><span>Rate needed to break even</span><b>${target != null ? fmt.pct(target) : "n/a"}</b></div>${target != null ? bar(target, "treat") : ""}
      <p>${esc(p.treatment)}</p></div>
  </div>
  <div class="ptime"><span><b>${p.duration_days} days</b> · ${esc(ivName(p.intervention_id))}</span><span>Primary: ${esc(p.primary_metric)}</span><span>Guardrail: ${esc(p.guardrail_metric)}</span>${n ? `<span>${fmt.int(n)} per group detects the break-even lift at 80% power</span>` : `<span>Group size needs complete inputs</span>`}</div>`;
  $("#pilot").innerHTML = [["Scale if", p.scale_rule, "ok"], ["Stop if", p.stop_rule, "bad"]].map(([k, v, c]) => `<div class="prule ${c}"><b>${k === "Scale if" ? "✓" : "✕"} ${esc(k)}</b>${esc(v)}</div>`).join("");
}

function renderKb() {
  const r = state.analysis.retrieval;
  $("#kbHint").textContent = `Knowledge base v${r.version}. ${r.ranked.length} of ${state.playbook?.entries.length || 14} entries retrieved (${r.mode === "hybrid" ? "hybrid semantic and keyword ranking" : r.mode === "keyword_fallback" ? "keyword ranking; semantic index unavailable" : r.mode}). Only retrieved entries are available to the model. Select an entry to view it.`;
  $("#kbList").innerHTML = r.ranked.map((x) => {
    const e = r.entries.find((y) => y.id === x.id) || state.playbook?.entries.find((y) => y.id === x.id) || {};
    return `<div class="kbrow" id="kb-${esc(x.id)}"><div class="top"><span><b class="cite kb" style="cursor:default">${esc(x.id)}</b> ${esc(x.title)} ${x.cited ? `<span class="tag src-edited">cited</span>` : `<span class="tag src-computed">retrieved</span>`}</span>
      <span class="evq">match ${x.score.toFixed(2)}<span class="scorebar"><i style="width:${Math.max(4, Math.min(100, x.score * 100))}%"></i></span></span></div>
      <div class="kbbody"><b>Applies when:</b> ${esc(e.applies_when)}<br><b>Signals:</b> ${esc((e.signals || []).join("; "))}<br><b>Low-cost test:</b> ${esc(e.low_cost_test)}<br><b>Common trap:</b> ${esc(e.common_trap)}</div></div>`;
  }).join("");
  $$("#kbList .kbrow .top").forEach((t) => t.onclick = () => t.parentElement.classList.toggle("open"));
}

function renderMeta() {
  const a = state.analysis;
  const removed = a.checks?.removed_citations?.length ? ` · ${a.checks.removed_citations.length} unsupported citation(s) removed` : "";
  $("#meta").textContent = `Audit · evaluation ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC · extraction ${state.extract?.meta?.model || "n/a"} · assessment ${a.meta?.model || "n/a"}${a.meta?.cached ? " (repeat request, served from memory)" : ""} · knowledge base v${a.retrieval?.version}${removed}${state.saved ? " · reference evaluation" : ""}`;
}

function updateStale() {
  const stale = !!state.analysis && sig() !== state.analyzedSig;
  $("#stale").classList.toggle("on", stale);
  ["#verdictCard", "#hypCard", "#pilotCard"].forEach((s) => $(s).classList.toggle("isstale", stale));
}

/* ---------- edits ---------- */
function parseNum(v) { const n = Number(String(v).replace(/[$,%\s]/g, "")); return v === "" || Number.isNaN(n) ? null : n; }
function afterEdit() { renderEconomics(); renderKpis(); syncSliders(); renderWorkspace(); renderDiff(); if (state.analysis) { renderPilot(); updateStale(); renderStudio(); renderVerdictState(); } }
function onFiEdit(e) {
  const k = e.target.dataset.fi; const v = parseNum(e.target.value);
  state.fi[k] = { ...(state.fi[k] || {}), value: v, source: v === null ? "missing" : (state.fi[k]?.source === "missing" ? "text" : state.fi[k]?.source), edited: true, note: state.fi[k]?.note || "" };
  e.target.classList.toggle("need", v === null && k !== "prior_rate");
  const tag = e.target.closest("tr").lastElementChild; tag.innerHTML = srcTag("text", true);
  afterEdit();
}
function onEvEdit(e) {
  const i = Number(e.target.dataset.ev); const ev = state.evidence[i];
  ev.value_text = e.target.value; ev.value_number = parseNum(e.target.value); ev.edited = true;
  e.target.closest("tr").lastElementChild.innerHTML = srcTag(ev.source, true);
  if (state.analysis) updateStale();
}
function setCost(iv, f, v) {
  iv[f] = { value: v, status: v === null ? "needs_input" : "stated", basis: v === null ? "Needs input" : "Entered by user" };
  if (f === "discount_pct" && v !== null) {
    const re = /\d+(\.\d+)?\s?%/;
    if (re.test(iv.name)) iv.name = iv.name.replace(re, `${v}%`);
    if (iv.description && re.test(iv.description)) iv.description = iv.description.replace(re, `${v}%`);
  }
}
function onCostEdit(e) {
  const iv = state.interventions.find((x) => x.id === e.target.dataset.iv); const f = e.target.dataset.cost;
  const v = parseNum(e.target.value);
  setCost(iv, f, v);
  const pos = e.target.selectionStart, id = e.target.dataset.iv + f;
  afterEdit();
  const again = $(`#ecoTable input[data-iv="${iv.id}"][data-cost="${f}"]`); if (again) { again.focus(); try { again.setSelectionRange(pos, pos); } catch { /* number-like inputs */ } }
  void id;
}

/* ---------- brief ---------- */
function briefData() {
  const a = state.analysis, evs = evaluateAll(state.fi, state.interventions);
  return { a, evs, stale: sig() !== state.analyzedSig };
}
const shorten = (t, n) => {
  t = String(t || "").replace(/\s+/g, " ").trim(); if (t.length <= n) return t;
  const cut = t.slice(0, n);
  const dot = cut.lastIndexOf(". "); if (dot > n * 0.5) return cut.slice(0, dot + 1);
  const br = Math.max(cut.lastIndexOf("; "), cut.lastIndexOf(", ")); if (br > n * 0.5) return cut.slice(0, br) + ".";
  return cut.slice(0, cut.lastIndexOf(" ")).replace(/[,;:]$/, "") + "...";
};
const STATE_ICON = { "Approve": ["ok", "✓"], "Approve pilot": ["ok", "✓"], "Revise": ["warn", "!"], "Reject": ["no", "✕"], "Abstain": ["warn", "?"] };
function bkPill(st) { const [c, i] = STATE_ICON[st] || ["warn", "•"]; return `<span class="bk-pill ${c}"><i>${i}</i>${esc(st)}</span>`; }
function buildBriefHtml() {
  const { a, evs, stale } = briefData(); const v = a.verdict; const p = a.pilot;
  const classes = classesNow();
  const P = evs.find((e) => e.id === "P"); const R = evs.find((e) => e.id === v.recommended_intervention_id);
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
  const recNote = (a.intervention_notes || []).find((n) => n.intervention_id === v.recommended_intervention_id);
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
  const adj = [...diff.map((d) => `${d.item}: ${d.from ?? "missing"} → ${d.to ?? "cleared"}`), ...recs.map(([id, x]) => `${ivName(id)}: assumed recovery ${x}%`)];

  return `<div class="bk">
  <div class="bk-top"><div><span class="bk-brand">RetentionLens Pro</span><span class="bk-doc">Decision Brief</span></div><div class="bk-meta">${esc(date)}</div></div>
  <h1>${esc(state.caseInfo.title)}</h1>
  ${stale ? '<div class="bk-warn">! Inputs changed after this evaluation. Re-run before relying on the verdict.</div>' : ""}
  <div class="bk-ban ${cls}"><div class="bk-ic">${icon}</div><div class="bk-bt"><div class="bk-l">Management proposal</div><div class="bk-big">${esc(pst)}</div></div>
    <div class="bk-bh"><div class="bk-head">${esc(shorten(v.headline, 140))}</div><div class="bk-rec">Recommended instead: <b>${esc(ivName(v.recommended_intervention_id))}</b></div></div></div>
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
  ${adj.length ? `<div class="bk-adj"><b>Adjusted by the user:</b> ${esc(adj.join(" · "))}</div>` : ""}
  <div class="bk-foot">Figures calculated from the inputs shown · Drivers cited to evidence · The pilot confirms cause and effect · Knowledge base v${esc(a.retrieval.version)}</div>
  </div>`;
}
function briefText() {
  const { a, evs } = briefData(); const v = a.verdict; const p = a.pilot;
  const L = [`RETENTION DECISION BRIEF: ${state.caseInfo.title}`, ``, `Proposal, system recommendation: ${classesNow().P?.state || v.proposal_status}. ${v.headline}`, `Recommended pilot: ${ivName(v.recommended_intervention_id)}. ${v.reason}`, ``, `ECONOMICS`];
  evs.forEach((e) => L.push(`- ${e.name}: ${e.status === "ok" ? `spend at risk ${fmt.money(e.spend_at_risk)}, break-even ${fmt.int(e.break_even_rounded)} extra customers, ${e.feasibility}` : e.status === "cannot_break_even" ? "cannot break even" : "cost input needed"}`));
  L.push("", "HYPOTHESES"); a.hypotheses.forEach((h) => L.push(`${h.rank}. ${h.cause} (${h.confidence}; ${h.playbook_ids.join(", ") || "no playbook match"})`));
  L.push("", "CASE AGAINST THE PROPOSAL"); a.case_against_proposal.forEach((x) => L.push(`- ${x}`));
  L.push("", `PILOT: ${p.treatment} vs ${p.holdout}. Metric: ${p.primary_metric}. ${p.duration_days} days. Scale if: ${p.scale_rule} Stop if: ${p.stop_rule}`);
  if (state.recorded) L.push("", `MANAGEMENT DECISION: ${state.recorded.decision} (${state.recorded.options.map((o) => o.name).join(" + ")}) by ${state.recorded.by}.${state.recorded.override ? " Override: " + state.recorded.justification : ""}`);
  return L.join("\n");
}

async function downloadReport() {
  const btn = $("#printBrief"); if (btn.disabled) return;
  const name = `RetentionLens Decision Brief - ${(state.caseInfo?.title || "Evaluation").replace(/[^A-Za-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 60)}.pdf`;
  const html = buildBriefHtml();
  if (!window.html2pdf) { $("#brief").innerHTML = html; window.print(); return; }
  btn.disabled = true; const label = btn.textContent; btn.textContent = "Preparing PDF...";
  const sx = window.scrollX, sy = window.scrollY;
  try {
    window.scrollTo(0, 0);
    await window.html2pdf().set({
      margin: [0.4, 0.45, 0.4, 0.45], filename: name,
      image: { type: "jpeg", quality: 0.96 },
      html2canvas: { scale: 2, backgroundColor: "#ffffff", useCORS: true, logging: false, scrollX: 0, scrollY: 0 },
      jsPDF: { unit: "in", format: "letter", orientation: "portrait" },
      pagebreak: { mode: ["css", "legacy"], avoid: [".bk-sec", ".bk-ban", ".bk-tiles", ".bk-row", ".bk-stamp"] }
    }).from(`<div class="bk-wrap">${html}</div>`, "string").save();
    toast("Report downloaded");
  } catch (e) { toast("PDF export failed. Opening print instead."); $("#brief").innerHTML = html; window.print(); }
  finally { window.scrollTo(sx, sy); btn.disabled = false; btn.textContent = label; }
}

/* ---------- feedback ---------- */
function fbAll() { try { return JSON.parse(localStorage.getItem("rlpro_feedback") || "[]"); } catch { return []; } }
function fbCount() { const n = fbAll().length; $("#fbCount").textContent = n ? `${n} response${n === 1 ? "" : "s"} recorded on this device` : ""; }
function renderStars() {
  $("#stars").innerHTML = [1, 2, 3, 4, 5].map((i) => `<button class="star ${i <= state.rating ? "on" : ""}" type="button" role="radio" aria-checked="${i === state.rating}" aria-label="${i} of 5" data-r="${i}">${i <= state.rating ? "★" : "☆"}</button>`).join("");
  $$("#stars .star").forEach((b) => b.onclick = () => { state.rating = Number(b.dataset.r); renderStars(); });
}

/* ---------- playbook drawer ---------- */
async function loadPlaybook() {
  try { state.playbook = await (await fetch("/api/playbook")).json(); } catch { state.playbook = null; }
  if (!state.playbook) { $("#kbAll").innerHTML = `<p class="evq">Playbook unavailable.</p>`; return; }
  $("#kbAll").innerHTML = `<p class="evq">Version ${esc(state.playbook.version)}, updated ${esc(state.playbook.updated)}. ${state.playbook.entries.length} entries.</p>` + state.playbook.entries.map((e) => `<div class="kbrow open" id="kball-${esc(e.id)}"><div class="top"><span><b class="cite kb" style="cursor:default">${esc(e.id)}</b> ${esc(e.title)}</span></div><div class="kbbody"><b>Applies when:</b> ${esc(e.applies_when)}<br><b>Signals:</b> ${esc(e.signals.join("; "))}<br><b>Low-cost test:</b> ${esc(e.low_cost_test)}<br><b>Cost drivers:</b> ${esc(e.cost_drivers)}<br><b>Common trap:</b> ${esc(e.common_trap)}</div></div>`).join("");
}
function openKb(id) { $("#kbDrawer").classList.add("on"); const el = document.getElementById(`kball-${id}`); if (el) { el.scrollIntoView({ block: "start" }); el.style.outline = "2px solid var(--lime)"; setTimeout(() => el.style.outline = "", 1800); } }

function resetResults() {
  state.selected = new Set(); state.choice = null; state.recorded = null; state.ack = false;
  if ($("#stWhy")) { $("#stWhy").value = ""; }
  state.extract = null; state.analysis = null; state.analyzedSig = null; state.saved = false; state.rating = 0;
  $("#results").classList.remove("on", "pending"); show("#runError", false); show("#savedNote", false); show("#inputError", false);
  renderStars();
}

/* ---------- wiring ---------- */
function wire() {
  const drop = $("#drop"), fi = $("#fileInput");
  drop.onclick = (e) => { if (e.target.id !== "rmImg") fi.click(); };
  drop.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fi.click(); } };
  fi.onchange = () => { if (fi.files[0]) setImage(fi.files[0]); fi.value = ""; };
  ["dragenter", "dragover"].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add("drag"); }));
  ["dragleave", "drop"].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.remove("drag"); }));
  drop.addEventListener("drop", (e) => { const f = e.dataTransfer.files[0]; if (f) setImage(f); });
  document.addEventListener("paste", (e) => { const it = [...(e.clipboardData?.items || [])].find((i) => i.type.startsWith("image/")); if (it) { setImage(it.getAsFile()); toast("Image pasted"); } });
  $("#rmImg").onclick = (e) => { e.stopPropagation(); clearImage(); };
  $("#csvBtn").onclick = () => $("#csvInput").click();
  $("#csvInput").onchange = async () => { const f = $("#csvInput").files[0]; if (!f) return; if (f.size > 5 * 1024 * 1024) return inputError("CSV is over 5 MB. Export a summary or the relevant rows."); setCsv(f.name, await f.text()); $("#csvInput").value = ""; };
  $("#rmCsv").onclick = clearCsv;
  $("#evaluate").onclick = evaluate;
  $("#periods").addEventListener("input", () => { const v = Math.max(1, Math.min(36, Math.round(parseNum($("#periods").value) || 1))); state.assump.periods = v; renderWorkspace(); renderDiff(); renderStudio(); });
  $("#stRecord").onclick = recordDecision;
  $("#stWhy").addEventListener("input", () => renderStudio());
  $("#stWho").addEventListener("input", () => renderStudio());
  $("#presentBtn").onclick = () => { const on = document.body.classList.toggle("present"); $("#presentBtn").setAttribute("aria-pressed", on); $("#presentBtn").textContent = on ? "Exit presentation view" : "Presentation view"; if (on && $("#results").classList.contains("on")) $("#verdictCard").scrollIntoView({ block: "start" }); };
  $("#reassess").onclick = reassess;
  $("#newCase").onclick = () => { resetResults(); clearImage(); clearCsv(); $("#situation").value = ""; $("#proposal").value = ""; state.caseId = null; $$("#samples .chip").forEach((c) => c.classList.remove("active")); window.scrollTo({ top: 0, behavior: "smooth" }); };
  $("#situation").addEventListener("input", () => { state.caseId = state.caseId && SAMPLES.find((s) => s.id === state.caseId)?.situation === $("#situation").value ? state.caseId : null; });
  $("#printBrief").onclick = downloadReport;
  $("#copyBrief").onclick = async () => { try { await navigator.clipboard.writeText(briefText()); toast("Summary copied"); } catch { toast("Copy blocked by the browser"); } };
  $("#fbSave").onclick = () => {
    if (!state.rating) return toast("Select a rating");
    const all = fbAll(); all.push({ at: new Date().toISOString(), case: state.caseInfo?.title, verdict: state.analysis?.verdict?.proposal_status, rating: state.rating, comment: $("#fbText").value.trim() });
    try { localStorage.setItem("rlpro_feedback", JSON.stringify(all)); } catch { /* storage unavailable */ }
    $("#fbText").value = ""; state.rating = 0; renderStars(); fbCount(); toast("Rating submitted");
  };
  $("#fbCopy").onclick = async () => { const all = fbAll(); if (!all.length) return toast("No responses recorded on this device"); try { await navigator.clipboard.writeText(all.map((f) => `${f.at} | ${f.case} | verdict ${f.verdict} | ${f.rating}/5 | ${f.comment}`).join("\n")); toast("Responses copied"); } catch { toast("Copy blocked by the browser"); } };
  $$("[data-open]").forEach((b) => b.onclick = () => $("#" + b.dataset.open).classList.add("on"));
  $$(".drawer").forEach((d) => d.addEventListener("click", (e) => { if (e.target === d || e.target.hasAttribute("data-close")) d.classList.remove("on"); }));
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") $$(".drawer.on").forEach((d) => d.classList.remove("on")); });
}

// Export the current run (used to create saved sample runs).
window.__rlExport = () => JSON.stringify({ saved_at: new Date().toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" }), typed: { situation: state.caseInfo?.situation, proposal: state.caseInfo?.proposal }, extract: state.extract, analysis: state.analysis });

wire(); renderStars(); fbCount(); loadSamples(); loadPlaybook();
void economicGate;
