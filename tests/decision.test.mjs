// Decision-gate and scenario tests. Expected values are hand-calculated.
import { classify, boundedStrength, scenarioEconomics, combineEconomics, conflicts, overrideCheck, assumptionDiff, rank, DO_NOTHING } from "../public/js/decision.js";
let pass = 0, fail = 0;
const near = (a, b, t = 0.01) => Math.abs(a - b) <= t;
const check = (n, c) => { if (c) pass++; else { fail++; console.log("FAIL:", n); } };

const fc = { target_pool: { value: 6000 }, baseline_rate: { value: 71 }, prior_rate: { value: 86 }, value_per_conversion: { value: 240 }, margin_pct: { value: 32 } };
const P = { id: "P", name: "20% discount", kind: "discount_pct", is_proposed: true, discount_pct: { value: 20, status: "stated" }, per_conversion_cost: { value: 0, status: "stated" }, fixed_cost: { value: 2500, status: "stated" } };
const A1 = { id: "A1", name: "Revert carrier", kind: "per_conversion_cost", discount_pct: { value: 0, status: "stated" }, per_conversion_cost: { value: 7, status: "stated" }, fixed_cost: { value: 0, status: "stated" } };
const note = (ids, strength, state, con = []) => ({ supporting_evidence_ids: ids, contradicting_evidence_ids: con, evidence_strength: strength, recommended_state: state });

// 1. Negative ROI: P at 100% recovery. contribution 900 x 28.80 = 25,920; cost 204,480 + 2,500 = 206,980; net -181,060
const s1 = scenarioEconomics(fc, P, 100, 1);
check("negative ROI net", near(s1.net, -181060)); check("negative ROI ratio", near(s1.roi, -181060 / 206980, 1e-6));
check("negative ROI option rejected by gate", classify({ fi: fc, iv: P, note: note(["E1", "E2", "E3"], "Strong", "Approve") }).state === "Reject");

// 2. Positive ROI with weak evidence: A1 at 100%: 900 x 69.80 = 62,820; cost 29,820; net 33,000
const s2 = scenarioEconomics(fc, A1, 100, 1);
check("positive ROI net", near(s2.net, 33000)); check("positive ROI ratio", near(s2.roi, 33000 / 29820, 1e-6));
const c2 = classify({ fi: fc, iv: A1, note: note(["E4"], "Strong", "Approve") });
check("weak evidence, workable economics caps model's Approve to Consider", c2.state === "Consider" && c2.constrained === true && c2.strength === "Weak");

// 3. Strength label is bounded by citations; contradiction lowers it
check("strength capped by citations", boundedStrength(note(["E1"], "Strong")) === "Weak");
check("three citations allow Strong", boundedStrength(note(["E1", "E2", "E3"], "Strong")) === "Strong");
check("contradicted more than supported", boundedStrength(note(["E1", "E2"], "Moderate", null, ["E3", "E4", "E5"])) === "Weak");
check("no note means no evidence", boundedStrength(null) === "None");

// 4. Moderate evidence, plausible economics (share 47.5%) -> Approve pilot, even if the model says Approve
check("moderate evidence -> pilot", classify({ fi: fc, iv: A1, note: note(["E4", "E7"], "Moderate", "Approve") }).state === "Approve pilot");
// The model may be stricter than the rules
check("model stricter wins", classify({ fi: fc, iv: A1, note: note(["E4", "E7", "E9"], "Strong", "Revise") }).state === "Revise");

// 5. Strong evidence, confirmed cost, low bar -> Approve (LedgerLoop hotfix: break-even 1 of 11.7 lost = 8%)
const ll = { target_pool: { value: 45 }, baseline_rate: { value: 62 }, prior_rate: { value: 88 }, value_per_conversion: { value: 24000 }, margin_pct: { value: 80 } };
const H = { id: "A1", name: "Hotfix", kind: "fixed_only", fixed_cost: { value: 18000, status: "stated" } };
check("strong + low bar -> Approve", classify({ fi: ll, iv: H, note: note(["E1", "E2", "E3"], "Strong", "Approve") }).state === "Approve");
const Hi = { ...H, fixed_cost: { value: 18000, status: "illustrative" } };
check("illustrative cost blocks full approval", classify({ fi: ll, iv: Hi, note: note(["E1", "E2", "E3"], "Strong", "Approve") }).state === "Approve pilot");

// 6. Missing information -> Abstain, never a guess
const Amiss = { ...A1, per_conversion_cost: { value: null, status: "needs_input" } };
check("missing cost -> Abstain", classify({ fi: fc, iv: Amiss, note: note(["E4", "E7"], "Moderate", "Approve pilot") }).state === "Abstain");
check("insufficient evidence -> Abstain", classify({ fi: fc, iv: A1, note: note(["E4", "E7", "E9"], "Strong", "Approve"), insufficient: true }).state === "Abstain");
check("no recovery assumption -> no ROI", scenarioEconomics(fc, A1, null).status === "no_assumption");

// 7. Changed assumptions move ROI, never evidence strength or state
const n7 = note(["E4", "E7"], "Moderate", "Approve pilot");
const before = classify({ fi: fc, iv: A1, note: n7 }).state;
const r25 = scenarioEconomics(fc, A1, 25).net, r100 = scenarioEconomics(fc, A1, 100).net;
check("recovery assumption changes ROI", r25 < 0 && r100 > 0);
check("recovery assumption does not change state", classify({ fi: fc, iv: A1, note: n7 }).state === before);
// 25%: 225 x 69.80 = 15,705 - 29,820 = -14,115
check("25% scenario value", near(r25, -14115));
// Horizon: 2 periods doubles recurring cost and benefit; fixed paid once. A1 100% x2: 125,640 - 59,640 = 66,000
check("two-period horizon", near(scenarioEconomics(fc, A1, 100, 2).net, 66000));

// 8. Conflicts and combinations without double counting
check("two discounts conflict", conflicts([P, { ...P, id: "A2", name: "10% discount" }]).length === 1);
check("discount + carrier fix compatible", conflicts([P, A1]).length === 0);
// P + A1: c = 55; unit = 21.80; leakage = 4,260 x 55 = 234,300; F = 2,500; 60% + 60% = 1,080 > 900 -> capped at 900
const cmb = combineEconomics(fc, [P, A1], { P: 60, A1: 60 }, 1);
check("combination capped at lost customers", cmb.capped === true && near(cmb.recovered, 900));
check("combination net", near(cmb.contribution, 19620) && near(cmb.cost, 236800) && near(cmb.net, -217180));
check("combination break-even", near(cmb.break_even, 236800 / 21.8, 0.01));
check("baseline only", combineEconomics(fc, [DO_NOTHING], {}).status === "baseline");

// 9. Human decision gates
const classes = { P: classify({ fi: fc, iv: P, note: note(["E1"], "Weak", "Approve") }), A1: classify({ fi: fc, iv: A1, note: n7 }) };
const o1 = overrideCheck("Approve", [P], classes);
check("approving a rejected option is an override and hits the hard gate", o1.override && o1.hardGate);
check("agreeing with the system is not an override", overrideCheck("Approve pilot", [A1], classes).override === false);
check("full approval over a pilot recommendation is an override", overrideCheck("Approve", [A1], classes).override === true);
check("approving do-nothing needs a reason", overrideCheck("Approve", [DO_NOTHING], classes).override === true);
check("rejecting a rejected option is not an override", overrideCheck("Reject", [P], classes).override === false);

// 10. Assumption diff and ranking
const changed = assumptionDiff(fc, { ...fc, margin_pct: { value: 40 } }, [P], [{ ...P, discount_pct: { value: 10 } }]);
check("diff finds both changes", changed.length === 2);
const ranked = rank([{ cls: classes.P }, { cls: classes.A1 }, { cls: classify({ fi: fc, iv: DO_NOTHING }) }]);
check("ranking puts pilot first, baseline last", ranked[0].cls.state === "Approve pilot" && ranked[2].cls.state === "Baseline");

// 11. Contradicted with no support is Reject, whatever the model says; no evidence either way is Abstain
const rc = { target_pool: { value: 4800 }, baseline_rate: { value: 9 }, prior_rate: { value: 17.5 }, value_per_conversion: { value: 68 }, margin_pct: { value: 58 } };
const RP = { id: "P", name: "20% coupon", kind: "discount_pct", discount_pct: { value: 20, status: "stated" }, fixed_cost: { value: 1200, status: "stated" } };
check("contradicted, unsupported -> Reject even if model says Abstain", classify({ fi: rc, iv: RP, note: note([], "None", "Abstain", ["E9", "E10"]) }).state === "Reject");
check("contradicted, unsupported -> Reject when model says Reject", classify({ fi: rc, iv: RP, note: note([], "None", "Reject", ["E9"]) }).state === "Reject");
check("no evidence either way -> Abstain", classify({ fi: rc, iv: RP, note: note([], "None", "Approve pilot", []) }).state === "Abstain");

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
