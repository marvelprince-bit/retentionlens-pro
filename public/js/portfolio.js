// RetentionLens Pro portfolio, scenario and outcome engine.
// Everything here is deterministic arithmetic on the inputs shown to the user. No language model is involved.
import { evaluateIntervention } from "./finance.js";
import { scenarioEconomics, combineEconomics, conflicts } from "./decision.js";

const num = (v) => (v === null || v === undefined || v === "" || Number.isNaN(Number(v)) ? null : Number(v));
const Z95 = 1.959964, Z80 = 0.841621;

// Standard normal CDF (Abramowitz and Stegun 7.1.26, error below 1.5e-7).
export function normCdf(x) {
  const t = 1 / (1 + 0.3275911 * Math.abs(x) / Math.SQRT2);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(x * x) / 2);
  return x >= 0 ? (1 + y) / 2 : (1 - y) / 2;
}

// Conservative, base and optimistic outcomes around the manager's recovery assumption.
// Conservative halves the assumed recovery; optimistic raises it by half, capped at every lost customer returning.
export function scenarios(fi, iv, recoveryPct, periods = 1) {
  const r = num(recoveryPct);
  if (r === null) return null;
  const pts = { conservative: r * 0.5, base: r, optimistic: Math.min(100, r * 1.5) };
  const out = {};
  for (const [k, v] of Object.entries(pts)) {
    const sc = scenarioEconomics(fi, iv, v, periods);
    if (sc.status !== "ok") return null;
    out[k] = { recoveryPct: v, net: sc.net, roi: sc.roi, cost: sc.cost, contribution: sc.contribution, recovered: sc.recovered };
  }
  return out;
}

// Investment an option commits: per-customer cost paid to everyone who converts (leakage) over the horizon, plus fixed cost.
export function investment(ev, periods = 1) {
  if (!ev || (ev.status !== "ok" && ev.status !== "cannot_break_even")) return null;
  return ev.leakage * Math.max(1, num(periods) || 1) + ev.fixed_cost;
}

// Budget, minimum ROI and evidence constraints for one option or a set of options.
export function constraintCheck({ cost, roi, budget, minRoi }) {
  const reasons = [];
  const b = num(budget), m = num(minRoi);
  if (b !== null && cost !== null && cost > b + 1e-9) reasons.push(`Costs ${Math.round(cost).toLocaleString("en-US")} against a budget of ${Math.round(b).toLocaleString("en-US")}.`);
  if (m !== null && roi !== null && roi !== undefined && roi * 100 < m - 1e-9) reasons.push(`ROI ${(roi * 100).toFixed(0)}% is below the ${m}% minimum.`);
  return { ok: reasons.length === 0, reasons };
}

// Every subset of the candidate options, priced together without double counting, filtered by constraints,
// ranked by expected net contribution. With at most a handful of options, full enumeration is exact and transparent.
// classes: system classification per option id. Options the rules class as Reject or Insufficient evidence are excluded
// unless includeIneligible is set, so the optimizer never recommends spend the evidence does not support.
export function optimize({ fi, options, recovery, periods = 1, budget = null, minRoi = null, classes = {}, includeIneligible = false }) {
  const T = Math.max(1, num(periods) || 1);
  const excluded = [];
  const cands = [];
  for (const iv of options) {
    if (iv.is_baseline) continue;
    const ev = evaluateIntervention(fi, iv);
    const st = classes[iv.id]?.state;
    if (ev.status === "missing_base" || ev.status === "missing_cost") { excluded.push({ id: iv.id, name: iv.name, reason: "Cost or base inputs missing." }); continue; }
    if (!includeIneligible && (st === "Reject" || st === "Abstain")) { excluded.push({ id: iv.id, name: iv.name, reason: st === "Reject" ? "Rejected by the economic or evidence rules." : "Insufficient evidence to fund." }); continue; }
    if (num(recovery?.[iv.id]) === null) { excluded.push({ id: iv.id, name: iv.name, reason: "No expected recovery set." }); continue; }
    cands.push(iv);
  }
  const portfolios = [];
  const n = cands.length;
  for (let mask = 1; mask < (1 << n); mask++) {
    const set = cands.filter((_, i) => mask & (1 << i));
    const cf = conflicts(set);
    const c = combineEconomics(fi, set, recovery, T);
    if (c.status !== "ok") continue;
    const chk = constraintCheck({ cost: c.cost, roi: c.roi, budget, minRoi });
    portfolios.push({ ids: set.map((x) => x.id), names: set.map((x) => x.name), cost: c.cost, net: c.net, roi: c.roi, contribution: c.contribution, recovered: c.recovered, capped: !!c.capped, conflicts: cf, feasible: chk.ok && cf.length === 0 && c.net > 0, reasons: [...cf, ...chk.reasons, ...(c.net <= 0 ? ["Expected net contribution is not positive."] : [])] });
  }
  portfolios.sort((a, b) => b.net - a.net || a.cost - b.cost);
  const feasible = portfolios.filter((p) => p.feasible);
  const best = feasible[0] || null;
  const b = num(budget);
  return {
    best, feasible, all: portfolios, excluded, candidates: cands.map((x) => x.id),
    baseline: { net: 0, cost: 0 },
    remaining: best && b !== null ? b - best.cost : null,
    note: cands.length > 1 ? "Combined recovery is capped at the customers actually lost, and per-customer costs stack on the same customers. Interaction effects between options are unknown, so combined figures are planning estimates, not forecasts." : null
  };
}

// Pilot statistics: minimum detectable effect for a given group size (two-sided alpha 0.05, power 0.80).
export function mde(pControl, nPerArm) {
  const p = num(pControl), n = num(nPerArm);
  if (p === null || n === null || n <= 0 || p <= 0 || p >= 1) return null;
  return (Z95 + Z80) * Math.sqrt(2 * p * (1 - p) / n);
}

// Estimated cost of running the pilot: per-customer cost on converting treatment customers plus a proportional share
// of any fixed cost. An estimate from the same inputs, labeled as such.
export function pilotCost(ev, nPerArm) {
  if (!ev || ev.status !== "ok" || !nPerArm) return null;
  const N = ev.base.N, pT = Math.min(ev.required_rate / 100, 1);
  return ev.per_conversion_cost * nPerArm * pT + ev.fixed_cost * Math.min(1, nPerArm / N);
}

// Outcome validation: compare an observed pilot with the forecast and the break-even threshold.
// observed: { nT, xT, nC, xC, cost } treatment and control sizes and conversions, and the actual pilot cost.
export function validateOutcome({ fi, iv, observed, recoveryPct, periods = 1 }) {
  const ev = evaluateIntervention(fi, iv);
  const nT = num(observed?.nT), xT = num(observed?.xT), nC = num(observed?.nC), xC = num(observed?.xC), cost = num(observed?.cost);
  const errors = [];
  if ([nT, xT, nC, xC].some((v) => v === null)) errors.push("Enter group sizes and conversions for both groups.");
  else {
    if (nT <= 0 || nC <= 0) errors.push("Group sizes must be above zero.");
    if (xT < 0 || xC < 0 || xT > nT || xC > nC) errors.push("Conversions must be between zero and the group size.");
  }
  if (cost !== null && cost < 0) errors.push("Pilot cost cannot be negative.");
  if (errors.length) return { status: "invalid", errors };
  if (ev.status !== "ok" && ev.status !== "cannot_break_even") return { status: "invalid", errors: ["Complete the option's economics first."] };

  const pT = xT / nT, pC = xC / nC, lift = pT - pC;
  const pool = (xT + xC) / (nT + nC);
  const sePooled = Math.sqrt(pool * (1 - pool) * (1 / nT + 1 / nC));
  const z = sePooled > 0 ? lift / sePooled : 0;
  const p = sePooled > 0 ? 2 * (1 - normCdf(Math.abs(z))) : 1;
  const seUn = Math.sqrt(pT * (1 - pT) / nT + pC * (1 - pC) / nC);
  const ci = [lift - Z95 * seUn, lift + Z95 * seUn];
  const N = ev.base.N;
  const needLift = ev.status === "ok" ? ev.break_even / N : Infinity; // extra conversion rate needed to break even
  const T = Math.max(1, num(periods) || 1);
  const incremental = lift * N;                                   // extra customers at full scale implied by the observed lift
  const atScale = { incremental, contribution: incremental * ev.unit_margin_after * T, cost: ev.leakage * T + ev.fixed_cost };
  atScale.net = atScale.contribution - atScale.cost;
  atScale.roi = atScale.cost > 0 ? atScale.net / atScale.cost : null;
  const pilotIncremental = lift * nT;
  const pilotNet = cost !== null ? pilotIncremental * ev.unit_margin_after - cost : null;

  // Forecast comparison: the manager's recovery assumption implies an expected lift.
  let forecast = null;
  const r = num(recoveryPct);
  if (r !== null && ev.headroom !== undefined) {
    const fLift = (ev.headroom * r / 100) / N;
    forecast = { lift: fLift, error: fLift !== 0 ? (lift - fLift) / fLift : null };
  }
  const small = nT < 30 || nC < 30;
  let verdict, why;
  if (small) { verdict = "Inconclusive"; why = "Groups are too small to judge."; }
  else if (p < 0.05 && lift >= needLift) { verdict = "Scale"; why = "Significant lift at or above break-even."; }
  else if (p < 0.05 && lift > 0) { verdict = "Revise"; why = "The effect is real but below break-even: it does not pay back as designed."; }
  else if (p < 0.05) { verdict = "Stop"; why = "The treatment group did worse than control."; }
  else if (ci[1] < needLift) { verdict = "Stop"; why = "Even the top of the confidence range is below break-even."; }
  else { verdict = "Continue testing"; why = "Not significant yet, and break-even is still within the plausible range."; }
  return { status: "ok", pT, pC, lift, ci, z, p, needLift, significant: p < 0.05, economic: lift >= needLift, atScale, pilotIncremental, pilotNet, forecast, verdict, why };
}
