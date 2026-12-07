// RetentionLens Pro decision engine.
// Layer 1: the model proposes a state and an evidence assessment for each option.
// Layer 2: deterministic rules cap that proposal (economics and evidence gates).
// Layer 3: management decides; overrides require written justification and are recorded.
// No forecast is invented here: ROI exists only when a person sets an expected recovery.
import { evaluateIntervention, economicGate } from "./finance.js";

export const STATES = ["Approve", "Approve pilot", "Consider", "Revise", "Reject", "Abstain"];
// Plain-language labels shown to people. Internal keys stay stable for records and tests.
export const LABEL = { Approve: "Approve", "Approve pilot": "Pilot", Consider: "Consider", Revise: "Revise", Reject: "Reject", Abstain: "Insufficient evidence", Baseline: "Baseline" };
// Higher rank = more permissive. Abstain and Reject are both non-approvals; Abstain means "cannot judge".
const RANK = { Approve: 5, "Approve pilot": 4, Consider: 3, Revise: 2, Reject: 1, Abstain: 0 };
const STRENGTH = ["None", "Weak", "Moderate", "Strong"];

export const DO_NOTHING = {
  id: "N", name: "Do nothing (baseline)", kind: "fixed_only", is_baseline: true, is_proposed: false,
  description: "Take no action. The reference every option is measured against.",
  discount_pct: { value: 0, status: "stated", basis: "Not applicable" },
  per_conversion_cost: { value: 0, status: "stated", basis: "Not applicable" },
  fixed_cost: { value: 0, status: "stated", basis: "No spend" }
};

const num = (v) => (v === null || v === undefined || v === "" || Number.isNaN(Number(v)) ? null : Number(v));

// Evidence strength the rules will accept. The model's label is capped by what it actually cites.
export function boundedStrength(note) {
  if (!note) return "None";
  const sup = (note.supporting_evidence_ids || []).length;
  const con = (note.contradicting_evidence_ids || []).length;
  let s = STRENGTH.includes(note.evidence_strength) ? note.evidence_strength : "None";
  const cap = sup === 0 ? "None" : sup === 1 ? "Weak" : sup === 2 ? "Moderate" : "Strong";
  if (STRENGTH.indexOf(s) > STRENGTH.indexOf(cap)) s = cap;
  if (con > sup && STRENGTH.indexOf(s) > 1) s = "Weak"; // contradicted more than supported
  return s;
}

// Economic outcome under a person's stated assumption. Returns null if no assumption is set.
// recoveryPct: share of lost customers the option wins back (0-100). periods: how many horizons the effect and any
// per-customer cost last. Fixed cost is paid once.
export function scenarioEconomics(fi, iv, recoveryPct, periods = 1) {
  const ev = evaluateIntervention(fi, iv);
  if (ev.status !== "ok" && ev.status !== "cannot_break_even") return { ev, status: ev.status };
  const r = num(recoveryPct), T = Math.max(1, num(periods) || 1);
  if (r === null || ev.headroom === undefined) return { ev, status: ev.headroom === undefined ? "no_headroom" : "no_assumption" };
  const recovered = ev.headroom * Math.min(Math.max(r, 0), 100) / 100;
  const contribution = recovered * ev.unit_margin_after * T;      // margin from customers won back, net of their own per-customer cost
  const cost = ev.leakage * T + ev.fixed_cost;                     // paid to customers who stay anyway, plus one-off cost
  const net = contribution - cost;
  return { ev, status: "ok", recovered, contribution, cost, net, roi: cost > 0 ? net / cost : null, periods: T, recoveryPct: r };
}

// Combine options without double counting: costs add, per-customer costs stack on the same customers,
// and total recovery is capped at the customers actually lost.
export function combineEconomics(fi, ivs, recoveryPcts, periods = 1) {
  const real = ivs.filter((i) => !i.is_baseline);
  if (!real.length) return { status: "baseline", net: 0, cost: 0, contribution: 0, recovered: 0 };
  const evs = real.map((iv) => evaluateIntervention(fi, iv));
  if (evs.some((e) => e.status !== "ok" && e.status !== "cannot_break_even")) return { status: "incomplete" };
  const base = evs[0].base, headroom = evs[0].headroom;
  const c = evs.reduce((s, e) => s + e.per_conversion_cost, 0);
  const F = evs.reduce((s, e) => s + e.fixed_cost, 0);
  const T = Math.max(1, num(periods) || 1);
  const unit = base.P * base.m / 100 - c;
  const leakage = base.B * c;
  const out = { status: "ok", per_conversion_cost: c, fixed_cost: F, leakage, unit_margin_after: unit, headroom, conflicts: conflicts(real) };
  out.break_even = unit > 0 ? (leakage + F) / unit : Infinity;
  if (headroom === undefined) return { ...out, status: "no_headroom" };
  const rs = real.map((iv) => num(recoveryPcts?.[iv.id]));
  if (rs.some((r) => r === null)) return { ...out, status: "no_assumption" };
  const rawRecovered = rs.reduce((s, r) => s + headroom * Math.min(Math.max(r, 0), 100) / 100, 0);
  out.capped = rawRecovered > headroom;
  out.recovered = Math.min(rawRecovered, headroom);
  out.contribution = out.recovered * unit * T;
  out.cost = leakage * T + F;
  out.net = out.contribution - out.cost;
  out.roi = out.cost > 0 ? out.net / out.cost : null;
  return out;
}

// Options that cannot sensibly run together.
export function conflicts(ivs) {
  const list = [];
  const discounts = ivs.filter((i) => i.kind === "discount_pct" && !i.is_baseline);
  if (discounts.length > 1) list.push(`${discounts.map((d) => d.name).join(" and ")} are both discounts to the same customers; choose one.`);
  return list;
}

// Ceiling the rules allow, independent of the model and of any ROI assumption.
export function ruleCeiling({ ev, strength, insufficient, costStatus, contradicted = false }) {
  if (insufficient) return { state: "Abstain", reason: "The evidence is insufficient for any judgment." };
  if (!ev || ev.status === "missing_base" || ev.status === "missing_cost") return { state: "Abstain", reason: "Required inputs are missing; no value is assumed." };
  const gate = economicGate(ev);
  if (gate.ok === false) return { state: "Reject", reason: gate.reason };
  if (strength === "None" && contradicted) return { state: "Reject", reason: "The evidence contradicts this option and none supports it." };
  if (strength === "None") return { state: "Abstain", reason: "No cited evidence links this option to the problem." };
  const share = ev.share_of_headroom;
  if (strength === "Weak") return share !== undefined && share !== null && share > 0.6
    ? { state: "Revise", reason: "Weak evidence and a demanding break-even: redesign the scope or cost before committing spend." }
    : { state: "Consider", reason: "The economics can work, but the evidence is weak: investigate further before committing spend." };
  if (strength === "Strong" && costStatus === "complete" && share !== undefined && share !== null && share <= 0.3)
    return { state: "Approve", reason: "Strong evidence, confirmed costs and a low break-even bar." };
  if (share !== undefined && share !== null && share > 0.6 && strength !== "Strong") return { state: "Revise", reason: "Break-even needs over 60% of lost customers on moderate evidence." };
  return { state: "Approve pilot", reason: "Promising but unproven: test it against a holdout before scaling." };
}

// Final system recommendation: the more conservative of the model's proposal and the rule ceiling.
export function classify({ fi, iv, note, insufficient }) {
  if (iv.is_baseline) return { state: "Baseline", ai: null, ceiling: null, constrained: false, strength: null };
  const ev = evaluateIntervention(fi, iv);
  const strength = boundedStrength(note);
  const contradicted = (note?.contradicting_evidence_ids || []).length > 0 && (note?.supporting_evidence_ids || []).length === 0;
  const ceiling = ruleCeiling({ ev, strength, insufficient, costStatus: ev.cost_status, contradicted });
  const ai = STATES.includes(note?.recommended_state) ? note.recommended_state : null;
  let state = ceiling.state;
  // A rule-determined Reject or Abstain is final. Otherwise the model may be stricter than the rules, never looser.
  if (ceiling.state !== "Reject" && ceiling.state !== "Abstain" && ai && RANK[ai] < RANK[ceiling.state]) state = ai;
  return { state, ai, ceiling, constrained: !!ai && ai !== state, strength, ev };
}

const ORDER = { Approve: 0, "Approve pilot": 1, Consider: 2, Revise: 3, Abstain: 4, Reject: 5, Baseline: 6 };
export function rank(rows) {
  return [...rows].sort((a, b) => (ORDER[a.cls.state] - ORDER[b.cls.state])
    || ((a.cls.ev?.share_of_headroom ?? 9) - (b.cls.ev?.share_of_headroom ?? 9))
    || ((a.cls.ev?.spend_at_risk ?? 0) - (b.cls.ev?.spend_at_risk ?? 0)));
}

// Human decision check: what must be justified or acknowledged before the decision can be recorded.
// Any decision that differs from the system recommendation for a selected option is an override and needs a
// written justification. Approving an option that fails the economic gate additionally needs an explicit acknowledgment.
export function overrideCheck(decision, selected, classes) {
  const out = { override: false, hardGate: false, reasons: [] };
  if (!decision || !selected.length) return out;
  const approving = decision === "Approve" || decision === "Approve pilot";
  for (const s of selected) {
    if (s.is_baseline) {
      if (approving) { out.override = true; out.reasons.push("Approving the do-nothing baseline: record why no action is preferred."); }
      continue;
    }
    const c = classes[s.id]; if (!c) continue;
    if (c.state !== decision) { out.override = true; out.reasons.push(`${s.name}: system recommends ${c.state}, management chose ${decision}.`); }
    if (approving && c.ev && economicGate(c.ev).ok === false) { out.hardGate = true; out.reasons.push(`${s.name} fails the economic gate: ${economicGate(c.ev).reason}`); }
  }
  return out;
}

// Inputs a person changed relative to what was extracted.
export function assumptionDiff(origFi, curFi, origIvs, curIvs) {
  const rows = [];
  const label = { target_pool: "Customers targeted", baseline_rate: "Current rate (%)", prior_rate: "Earlier healthy rate (%)", value_per_conversion: "Revenue per converting customer ($)", margin_pct: "Contribution margin (%)" };
  Object.keys(label).forEach((k) => { const a = num(origFi?.[k]?.value), b = num(curFi?.[k]?.value); if (a !== b) rows.push({ item: label[k], from: a, to: b }); });
  (curIvs || []).forEach((iv) => {
    const o = (origIvs || []).find((x) => x.id === iv.id); if (!o) return;
    [["discount_pct", "discount (%)"], ["per_conversion_cost", "cost per customer ($)"], ["fixed_cost", "fixed cost ($)"]].forEach(([f, l]) => {
      const a = num(o[f]?.value), b = num(iv[f]?.value); if (a !== b) rows.push({ item: `${o.name}: ${l}`, from: a, to: b });
    });
  });
  return rows;
}
