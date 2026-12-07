// Deterministic repair of extracted interventions: the cost type is derived from the costs actually filled in,
// never trusted from the model's label, so the finance engine always prices what the evidence states.
const num = (v) => (v === null || v === undefined || v === "" || Number.isNaN(Number(v)) ? null : Number(v));
const pos = (c) => c && num(c.value) !== null && num(c.value) > 0;
const NA = () => ({ value: 0, status: "stated", basis: "Not applicable" });

export function normalizeIntervention(iv) {
  for (const f of ["discount_pct", "per_conversion_cost", "fixed_cost"]) {
    const c = iv[f];
    if (!c) { iv[f] = f === "fixed_cost" ? { value: null, status: "needs_input", basis: "Needs input" } : NA(); continue; }
    if (c.status === "needs_input") c.value = null;
  }
  const before = iv.kind;
  if (pos(iv.discount_pct)) iv.kind = "discount_pct";
  else if (pos(iv.per_conversion_cost)) iv.kind = "per_conversion_cost";
  else if (iv.kind === "discount_pct" && iv.discount_pct.status === "needs_input") iv.kind = "discount_pct";
  else if (iv.kind === "per_conversion_cost" && iv.per_conversion_cost.status === "needs_input") iv.kind = "per_conversion_cost";
  else iv.kind = "fixed_only";
  // Costs that do not apply to the final kind are cleared so they can never be counted twice or ignored silently.
  if (iv.kind !== "discount_pct" && !pos(iv.discount_pct)) iv.discount_pct = NA();
  if (iv.kind !== "per_conversion_cost" && !pos(iv.per_conversion_cost)) iv.per_conversion_cost = NA();
  // A one-off option with no fixed cost at all has nothing to price: ask for it instead of assuming it is free.
  if (iv.kind === "fixed_only" && num(iv.fixed_cost.value) === 0 && /not applicable/i.test(iv.fixed_cost.basis || "")) {
    iv.fixed_cost = { value: null, status: "needs_input", basis: "Needs input: cost of this change is not in the evidence" };
  }
  return before !== iv.kind;
}
