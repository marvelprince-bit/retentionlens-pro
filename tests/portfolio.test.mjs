// Portfolio, scenario and outcome tests. Expected values were computed independently in Python
// (math.erf for the normal distribution), not by calling the engine.
import { scenarios, optimize, constraintCheck, mde, validateOutcome, normCdf, investment, pilotCost } from "../public/js/portfolio.js";
import { evaluateIntervention } from "../public/js/finance.js";
let pass = 0, fail = 0;
const near = (a, b, t = 0.01) => Math.abs(a - b) <= t;
const check = (n, c) => { if (c) pass++; else { fail++; console.log("FAIL:", n); } };

const fc = { target_pool: { value: 6000 }, baseline_rate: { value: 71 }, prior_rate: { value: 86 }, value_per_conversion: { value: 240 }, margin_pct: { value: 32 } };
const P = { id: "P", name: "20% discount", kind: "discount_pct", is_proposed: true, discount_pct: { value: 20, status: "stated" }, per_conversion_cost: { value: 0, status: "stated" }, fixed_cost: { value: 2500, status: "stated" } };
const A1 = { id: "A1", name: "Revert carrier", kind: "per_conversion_cost", discount_pct: { value: 0, status: "stated" }, per_conversion_cost: { value: 7, status: "stated" }, fixed_cost: { value: 0, status: "stated" } };
const A2 = { id: "A2", name: "Ops fix", kind: "fixed_only", discount_pct: { value: 0, status: "stated" }, per_conversion_cost: { value: 0, status: "stated" }, fixed_cost: { value: 10000, status: "stated" } };
const D2 = { id: "A3", name: "10% discount", kind: "discount_pct", discount_pct: { value: 10, status: "stated" }, per_conversion_cost: { value: 0, status: "stated" }, fixed_cost: { value: 0, status: "stated" } };
const N = { id: "N", name: "Do nothing", is_baseline: true, kind: "fixed_only" };
const ok = (s) => ({ state: s });

// Scenarios: A1 at 50% assumed recovery -> conservative 25%, base 50%, optimistic 75%
const sc = scenarios(fc, A1, 50, 1);
check("conservative net", near(sc.conservative.net, -14115)); check("base net", near(sc.base.net, 1590)); check("optimistic net", near(sc.optimistic.net, 17295));
check("optimistic capped at 100%", scenarios(fc, A1, 80, 1).optimistic.recoveryPct === 100);
check("no assumption, no scenario", scenarios(fc, A1, null, 1) === null);
check("investment = spend at risk", near(investment(evaluateIntervention(fc, P), 1), 206980));

// Constraints
check("budget violation flagged", constraintCheck({ cost: 39820, roi: 0.2, budget: 30000, minRoi: null }).ok === false);
check("min ROI violation flagged", constraintCheck({ cost: 10000, roi: 0.1, budget: null, minRoi: 20 }).ok === false);
check("within constraints", constraintCheck({ cost: 10000, roi: 1.07, budget: 20000, minRoi: 50 }).ok === true);

// Optimizer: P rejected by rules, A1 at 50%, A2 at 30%
const classes = { P: ok("Reject"), A1: ok("Approve pilot"), A2: ok("Approve pilot") };
const rec = { P: 100, A1: 50, A2: 30 };
const o1 = optimize({ fi: fc, options: [P, A1, A2, N], recovery: rec, classes });
check("rejected option excluded with reason", o1.excluded.some((e) => e.id === "P" && /Rejected/.test(e.reason)));
check("baseline never a candidate", !o1.candidates.includes("N"));
check("best is A2 alone (10,736 > combo 10,436 > A1 1,590)", o1.best && o1.best.ids.join() === "A2" && near(o1.best.net, 10736));
const combo = o1.all.find((p) => p.ids.length === 2);
check("combo priced without double counting", combo && near(combo.net, 10436) && near(combo.cost, 39820));
check("feasible list ranked by net", o1.feasible.map((p) => p.ids.join("+")).join(",") === "A2,A1+A2,A1");
const o2 = optimize({ fi: fc, options: [P, A1, A2], recovery: rec, classes, budget: 5000 });
check("budget too small: no feasible portfolio", o2.best === null && o2.all.every((p) => !p.feasible));
const o3 = optimize({ fi: fc, options: [A1, A2], recovery: rec, classes, budget: 15000 });
check("remaining budget", o3.best && near(o3.remaining, 5000));
const o4 = optimize({ fi: fc, options: [A1, A2], recovery: { A1: 80, A2: 50 }, classes });
const capped = o4.all.find((p) => p.ids.length === 2);
check("overlap capped at customers lost", capped.capped === true && near(capped.recovered, 900) && near(capped.net, 23000));
const o5 = optimize({ fi: fc, options: [P, D2], recovery: { P: 50, A3: 50 }, classes: { P: ok("Approve pilot"), A3: ok("Approve pilot") }, includeIneligible: true });
const both = o5.all.find((p) => p.ids.length === 2);
check("two discounts are mutually exclusive", both && both.feasible === false && both.conflicts.length === 1);
check("missing recovery excluded", optimize({ fi: fc, options: [A1], recovery: {}, classes }).excluded[0].reason === "No expected recovery set.");
const o6 = optimize({ fi: fc, options: [A1, A2], recovery: rec, classes, minRoi: 50 });
check("min ROI removes A1 (5%)", o6.feasible.every((p) => p.ids.join() !== "A1"));

// Statistics
check("normCdf(1.96)", near(normCdf(1.959964), 0.975, 1e-6));
check("MDE p=0.71 n=587", near(mde(0.71, 587), 0.0742041, 1e-6));
check("MDE invalid input", mde(0, 100) === null);
check("pilot cost estimate positive", pilotCost(evaluateIntervention(fc, A1), 587) > 0);

// Outcome validation on A1 (break-even lift 0.071203)
const v = (xT) => validateOutcome({ fi: fc, iv: A1, observed: { nT: 600, xT, nC: 600, xC: 426, cost: 3000 }, recoveryPct: 50 });
const r1 = v(468);
check("lift", near(r1.lift, 0.07, 1e-9)); check("z", near(r1.z, 2.7817, 1e-3)); check("p value", near(r1.p, 0.005407, 1e-5));
check("significant but below break-even -> Revise", r1.verdict === "Revise" && r1.significant && !r1.economic);
const r2 = v(480);
check("above break-even -> Scale", r2.verdict === "Scale" && near(r2.p, 0.0002895, 1e-5));
check("scale economics", near(r2.atScale.net, 7872, 0.5));
check("CI upper below break-even -> Stop", v(430).verdict === "Stop" && near(v(430).ci[1], 0.057836, 1e-5));
check("not significant, break-even plausible -> Continue", v(445).verdict === "Continue testing" && near(v(445).p, 0.218875, 1e-4));
check("forecast error", near(r2.forecast.lift, 0.075, 1e-9) && near(r2.forecast.error, (0.09 - 0.075) / 0.075, 1e-9));
check("small groups -> Inconclusive", validateOutcome({ fi: fc, iv: A1, observed: { nT: 20, xT: 18, nC: 20, xC: 12 } }).verdict === "Inconclusive");
check("conversions above group size rejected", validateOutcome({ fi: fc, iv: A1, observed: { nT: 100, xT: 120, nC: 100, xC: 50 } }).status === "invalid");
check("negative inputs rejected", validateOutcome({ fi: fc, iv: A1, observed: { nT: -5, xT: 1, nC: 100, xC: 50 } }).status === "invalid");
check("negative cost rejected", validateOutcome({ fi: fc, iv: A1, observed: { nT: 100, xT: 60, nC: 100, xC: 50, cost: -1 } }).status === "invalid");

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
