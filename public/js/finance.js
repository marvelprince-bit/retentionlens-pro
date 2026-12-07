// RetentionLens Pro finance engine.
// Deterministic economics: the language model never computes these numbers.
// Percent inputs are given as percent values (9 means 9%).

export const KINDS = {
  discount_pct: "Discount (% off each order or renewal)",
  per_conversion_cost: "Cost per converting customer (e.g. shipping subsidy, credit)",
  fixed_only: "Fixed cost only (e.g. fix, staffing, process change)"
};

const num = (v) => (v === null || v === undefined || v === "" || Number.isNaN(Number(v)) ? null : Number(v));

export function costStatus(iv) {
  // Returns 'complete', 'illustrative' or 'missing' for the cost inputs an intervention needs.
  const need = [];
  if (iv.kind === "discount_pct") need.push(iv.discount_pct);
  if (iv.kind === "per_conversion_cost") need.push(iv.per_conversion_cost);
  need.push(iv.fixed_cost);
  if (need.some((c) => !c || num(c.value) === null || c.status === "needs_input")) return "missing";
  if (need.some((c) => c.status === "illustrative")) return "illustrative";
  return "complete";
}

export function baseInputsStatus(fi) {
  const req = ["target_pool", "baseline_rate", "value_per_conversion", "margin_pct"];
  const missing = req.filter((k) => !fi[k] || num(fi[k].value) === null);
  const assumed = req.filter((k) => fi[k] && fi[k].source === "assumed");
  return { missing, assumed, complete: missing.length === 0 };
}

export function evaluateIntervention(fi, iv) {
  const N = num(fi.target_pool?.value);
  const b = num(fi.baseline_rate?.value);
  const prior = num(fi.prior_rate?.value);
  const P = num(fi.value_per_conversion?.value);
  const m = num(fi.margin_pct?.value);
  const out = { id: iv.id, name: iv.name, kind: iv.kind, is_proposed: !!iv.is_proposed, cost_status: costStatus(iv), status: "ok", notes: [] };

  if ([N, b, P, m].some((x) => x === null)) { out.status = "missing_base"; return out; }
  // Reject impossible values instead of computing with them.
  const badBase = [];
  if (N <= 0) badBase.push("Customers targeted must be above zero.");
  if (b < 0 || b > 100) badBase.push("Current rate must be between 0% and 100%.");
  if (prior !== null && (prior < 0 || prior > 100)) badBase.push("Earlier rate must be between 0% and 100%.");
  if (P <= 0) badBase.push("Revenue per customer must be above zero.");
  if (m < 0 || m > 100) badBase.push("Margin must be between 0% and 100%.");
  if (badBase.length) { out.status = "missing_base"; out.invalid = true; out.notes.push(...badBase); return out; }
  if (out.cost_status === "missing") { out.status = "missing_cost"; return out; }
  const badCost = [];
  const dv = num(iv.discount_pct?.value), cv = num(iv.per_conversion_cost?.value), fv = num(iv.fixed_cost?.value);
  if (iv.kind === "discount_pct" && dv !== null && (dv < 0 || dv > 100)) badCost.push("Discount must be between 0% and 100%.");
  if (iv.kind === "per_conversion_cost" && cv !== null && cv < 0) badCost.push("Cost per customer cannot be negative.");
  if (fv !== null && fv < 0) badCost.push("Fixed cost cannot be negative.");
  if (badCost.length) { out.status = "missing_cost"; out.invalid = true; out.notes.push(...badCost); return out; }

  const F = num(iv.fixed_cost?.value) || 0;
  let c = 0;
  if (iv.kind === "discount_pct") c = P * (num(iv.discount_pct.value) / 100);
  if (iv.kind === "per_conversion_cost") c = num(iv.per_conversion_cost.value);

  const B = N * (b / 100);                      // conversions expected without any intervention
  const marginPerConv = P * (m / 100);          // contribution margin per conversion today
  const unitMargin = marginPerConv - c;         // margin per incremental conversion after the intervention cost
  const leakage = B * c;                        // cost paid to customers who would have converted anyway
  const spendAtRisk = leakage + F;

  Object.assign(out, {
    base: { N, b, prior, P, m, B },
    per_conversion_cost: c,
    margin_per_conversion: marginPerConv,
    unit_margin_after: unitMargin,
    leakage,
    fixed_cost: F,
    spend_at_risk: spendAtRisk
  });

  if (unitMargin <= 0) {
    out.status = "cannot_break_even";
    out.break_even = Infinity;
    out.notes.push("Each extra customer won costs more than the margin they bring, so no volume of new conversions pays this back.");
    out.feasibility = "Cannot break even";
    return out;
  }

  const BE = spendAtRisk / unitMargin;
  out.break_even = BE;
  out.break_even_rounded = Math.ceil(BE - 1e-9);
  out.required_rate = ((B + BE) / N) * 100;
  out.lift_vs_baseline = B > 0 ? BE / B : null;

  if (prior !== null && prior > b) {
    const headroom = N * ((prior - b) / 100);
    out.headroom = headroom;
    out.share_of_headroom = headroom > 0 ? BE / headroom : null;
  }

  // Feasibility judged against the customers actually lost when a prior rate is known.
  if (out.required_rate > 100) out.feasibility = "Impossible (needs over 100% conversion)";
  else if (out.share_of_headroom !== undefined && out.share_of_headroom > 1) out.feasibility = "Exceeds all customers lost";
  else if (out.share_of_headroom !== undefined && out.share_of_headroom > 0.6) out.feasibility = "Demanding";
  else if (out.share_of_headroom !== undefined && out.share_of_headroom > 0.3) out.feasibility = "Plausible";
  else if (out.share_of_headroom !== undefined) out.feasibility = "Low bar";
  else out.feasibility = "No prior baseline to judge";

  out.pilot = sampleSizePerArm(b / 100, Math.min(out.required_rate / 100, 0.999));
  if (out.pilot && out.pilot.n_per_arm * 2 > N) out.notes.push("The target pool is too small to detect the break-even lift with 80% power; run longer or pool more customers.");
  return out;
}

// Two-sided test for two proportions, alpha 0.05, power 0.80.
export function sampleSizePerArm(p1, p2) {
  if (!(p1 >= 0 && p2 > 0 && p2 < 1) || p2 === p1) return null;
  const za = 1.959964, zb = 0.841621;
  const pbar = (p1 + p2) / 2;
  const n = Math.pow(za * Math.sqrt(2 * pbar * (1 - pbar)) + zb * Math.sqrt(p1 * (1 - p1) + p2 * (1 - p2)), 2) / Math.pow(p2 - p1, 2);
  return { n_per_arm: Math.ceil(n), p_control: p1, p_treatment: p2, alpha: 0.05, power: 0.8 };
}

export function evaluateAll(fi, interventions) {
  return interventions.map((iv) => evaluateIntervention(fi, iv));
}

// Economic consistency rule used to check the model's verdict.
export function economicGate(ev) {
  if (!ev || ev.status !== "ok") {
    if (ev && ev.status === "cannot_break_even") return { ok: false, reason: "The proposal cannot break even at any volume." };
    return { ok: null, reason: "Economics incomplete until missing figures are entered." };
  }
  if (ev.required_rate > 100) return { ok: false, reason: "Break-even needs more than 100% conversion." };
  if (ev.share_of_headroom !== undefined && ev.share_of_headroom > 1) return { ok: false, reason: "Break-even needs more extra customers than were lost in total." };
  return { ok: true, reason: "" };
}

export const fmt = {
  money: (v) => (v === null || v === undefined || !isFinite(v) ? "n/a" : (v < 0 ? "-$" : "$") + Math.abs(v).toLocaleString("en-US", { maximumFractionDigits: v !== 0 && Math.abs(v) < 100 ? 2 : 0, minimumFractionDigits: v !== 0 && Math.abs(v) < 100 ? 2 : 0 })),
  int: (v) => (v === null || v === undefined || !isFinite(v) ? "n/a" : Math.round(v).toLocaleString("en-US")),
  pct: (v, d = 1) => (v === null || v === undefined || !isFinite(v) ? "n/a" : v.toFixed(d) + "%"),
  ratio: (v) => (v === null || v === undefined || !isFinite(v) ? "n/a" : (v * 100).toFixed(1) + "%")
};

// Break-even at each discount level, computed by the same engine (no interpolation).
export function sensitivity(fi, iv, maxPct = 30) {
  if (iv.kind !== "discount_pct") return null;
  const hi = Math.max(maxPct, Math.ceil((Number(iv.discount_pct?.value) || 0) * 1.5));
  const points = [];
  let ref = null, maxPayback = null;
  for (let x = 0; x <= hi; x++) {
    const ev = evaluateIntervention(fi, { ...iv, discount_pct: { value: x, status: "stated" } });
    if (ev.status === "missing_base" || ev.status === "missing_cost") return null;
    if (ref === null) ref = ev.headroom ?? null;
    const ok = ev.status === "ok";
    points.push({ x, y: ok ? ev.break_even_rounded : null, never: ev.status === "cannot_break_even", rate: ok ? ev.required_rate : null });
    if (ok && ev.required_rate <= 100 && (ev.headroom === undefined || ev.break_even <= ev.headroom)) maxPayback = x;
  }
  return { points, headroom: ref, current: Number(iv.discount_pct?.value), maxPayback };
}

// What the option costs against the most margin it could ever recover (every lost customer returning).
export function waterfall(ev) {
  if (!ev || (ev.status !== "ok" && ev.status !== "cannot_break_even") || ev.headroom === undefined) return null;
  const recoverable = ev.headroom * Math.max(ev.unit_margin_after, 0);
  return { leakage: ev.leakage, fixed: ev.fixed_cost, exposure: ev.spend_at_risk, recoverable, gap: recoverable - ev.spend_at_risk, headroom: ev.headroom };
}
