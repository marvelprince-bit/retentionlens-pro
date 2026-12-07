// Hand-verified reliability tests for the deterministic finance engine.
import { evaluateIntervention, sampleSizePerArm, economicGate, sensitivity, waterfall } from "../public/js/finance.js";
let pass = 0, fail = 0;
const near = (a, b, tol = 0.01) => Math.abs(a - b) <= tol;
function check(name, cond) { if (cond) pass++; else { fail++; console.log("FAIL:", name); } }

// RoastCraft: 4,800 buyers, 9% baseline, 17.5% prior, $68 AOV, 58% margin, 20% coupon + $1,200
// Hand math: c = 13.60; B = 432; leakage = 5,875.20; spend = 7,075.20; unit = 39.44 - 13.60 = 25.84; BE = 273.81 -> 274
// headroom = 4,800 x 8.5% = 408; share = 0.6711
const rc = { target_pool: { value: 4800 }, baseline_rate: { value: 9 }, prior_rate: { value: 17.5 }, value_per_conversion: { value: 68 }, margin_pct: { value: 58 } };
const r1 = evaluateIntervention(rc, { id: "P", kind: "discount_pct", discount_pct: { value: 20, status: "stated" }, fixed_cost: { value: 1200, status: "stated" } });
check("RC leakage", near(r1.leakage, 5875.2)); check("RC spend", near(r1.spend_at_risk, 7075.2));
check("RC break-even", near(r1.break_even, 273.808, 0.001) && r1.break_even_rounded === 274);
check("RC headroom", near(r1.headroom, 408)); check("RC share", near(r1.share_of_headroom, 0.67110, 0.0001));
check("RC feasibility", r1.feasibility === "Demanding");

// FreshCrate: 6,000 subs, 71% -> 86% prior, $240, 32% margin, 20% + $2,500
// c = 48; B = 4,260; leakage = 204,480; spend = 206,980; unit = 76.80 - 48 = 28.80; BE = 7,186.81 -> 7,187; required rate 190.78%
const fc = { target_pool: { value: 6000 }, baseline_rate: { value: 71 }, prior_rate: { value: 86 }, value_per_conversion: { value: 240 }, margin_pct: { value: 32 } };
const f1 = evaluateIntervention(fc, { id: "P", kind: "discount_pct", discount_pct: { value: 20, status: "stated" }, fixed_cost: { value: 2500, status: "stated" } });
check("FC leakage", near(f1.leakage, 204480)); check("FC BE", f1.break_even_rounded === 7187);
check("FC required rate", near(f1.required_rate, 190.78, 0.01)); check("FC gate rejects", economicGate(f1).ok === false);
// Carrier fix: $7 per retained subscriber: leakage 29,820; unit 69.80; BE 427.22 -> 428; share 0.4747
const f2 = evaluateIntervention(fc, { id: "A1", kind: "per_conversion_cost", per_conversion_cost: { value: 7, status: "stated" }, fixed_cost: { value: 0, status: "stated" } });
check("FC A1 BE", f2.break_even_rounded === 428 && near(f2.share_of_headroom, 0.47468, 0.0001) && f2.feasibility === "Plausible");

// LedgerLoop: 45 accounts, 62% vs 88%, ACV 24,000, 80% GM; 15% renewal discount; hotfix 18,000 fixed
// c = 3,600; B = 27.9; leakage = 100,440; unit = 19,200 - 3,600 = 15,600; BE = 6.4385 -> 7; headroom 11.7
const ll = { target_pool: { value: 45 }, baseline_rate: { value: 62 }, prior_rate: { value: 88 }, value_per_conversion: { value: 24000 }, margin_pct: { value: 80 } };
const l1 = evaluateIntervention(ll, { id: "P", kind: "discount_pct", discount_pct: { value: 15, status: "stated" }, fixed_cost: { value: 0, status: "stated" } });
check("LL BE", l1.break_even_rounded === 7 && near(l1.leakage, 100440));
const l2 = evaluateIntervention(ll, { id: "A1", kind: "fixed_only", fixed_cost: { value: 18000, status: "stated" } });
check("LL hotfix BE", near(l2.break_even, 0.9375) && l2.break_even_rounded === 1 && l2.leakage === 0);
check("LL small pool note", l2.notes.length > 0 || l1.notes.length > 0);

// Edge cases
const never = evaluateIntervention(fc, { id: "X", kind: "discount_pct", discount_pct: { value: 40, status: "stated" }, fixed_cost: { value: 0, status: "stated" } });
check("discount above margin never breaks even", never.status === "cannot_break_even" && economicGate(never).ok === false);
const miss = evaluateIntervention(fc, { id: "Y", kind: "per_conversion_cost", per_conversion_cost: { value: null, status: "needs_input" }, fixed_cost: { value: 0, status: "stated" } });
check("missing cost computes nothing", miss.status === "missing_cost" && miss.break_even === undefined);
const noBase = evaluateIntervention({ target_pool: { value: 100 } }, { id: "Z", kind: "fixed_only", fixed_cost: { value: 10, status: "stated" } });
check("missing base computes nothing", noBase.status === "missing_base");
const illus = evaluateIntervention(fc, { id: "I", kind: "fixed_only", fixed_cost: { value: 1000, status: "illustrative" } });
check("illustrative cost flagged", illus.cost_status === "illustrative");

// Sample size: classic check p1 = 0.10, p2 = 0.15 -> about 686 per arm (two-sided 5%, 80% power)
const ss = sampleSizePerArm(0.10, 0.15);
check("sample size reference", ss.n_per_arm >= 680 && ss.n_per_arm <= 690);

// Sensitivity curve uses the same engine at each discount level
const sens = sensitivity(fc, { id: "P", kind: "discount_pct", discount_pct: { value: 20, status: "stated" }, fixed_cost: { value: 2500, status: "stated" } }, 30);
const at20 = sens.points.find((p) => p.x === 20);
check("sensitivity matches engine at 20%", at20 && at20.y === 7187);
check("sensitivity max payback discount", sens.maxPayback !== null && sens.maxPayback < 20);
// Waterfall: exposure = leakage + fixed; max recoverable = headroom x unit margin after cost
const wf = waterfall(f1);
check("waterfall exposure", near(wf.exposure, 206980));
check("waterfall recoverable", near(wf.recoverable, 900 * 28.8));
check("waterfall gap", near(wf.gap, 900 * 28.8 - 206980));

// Invalid and edge inputs are rejected or handled, never computed into nonsense.
const F = (o) => Object.fromEntries(Object.entries({ target_pool: 6000, baseline_rate: 71, prior_rate: 86, value_per_conversion: 240, margin_pct: 32, ...o }).map(([k, v]) => [k, { value: v }]));
const PC = (c, f = 0) => ({ id: "X", kind: "per_conversion_cost", per_conversion_cost: { value: c, status: "stated" }, fixed_cost: { value: f, status: "stated" } });
check("negative pool rejected", evaluateIntervention(F({ target_pool: -100 }), PC(7)).status === "missing_base");
check("rate above 100% rejected", evaluateIntervention(F({ baseline_rate: 140 }), PC(7)).status === "missing_base");
check("negative margin rejected", evaluateIntervention(F({ margin_pct: -5 }), PC(7)).status === "missing_base");
check("zero revenue rejected", evaluateIntervention(F({ value_per_conversion: 0 }), PC(7)).status === "missing_base");
check("negative per-customer cost rejected", evaluateIntervention(F({}), PC(-7)).status === "missing_cost");
check("negative fixed cost rejected", evaluateIntervention(F({}), PC(7, -100)).status === "missing_cost");
check("discount above 100% rejected", evaluateIntervention(F({}), { id: "D", kind: "discount_pct", discount_pct: { value: 150, status: "stated" }, fixed_cost: { value: 0, status: "stated" } }).status === "missing_cost");
const z0 = evaluateIntervention(F({}), PC(0, 0));
check("zero cost: break-even 0, nothing at risk", z0.status === "ok" && z0.break_even === 0 && z0.spend_at_risk === 0);
const zm = evaluateIntervention(F({ margin_pct: 0 }), PC(0, 1000));
check("zero margin: can never break even", zm.status === "cannot_break_even");

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
