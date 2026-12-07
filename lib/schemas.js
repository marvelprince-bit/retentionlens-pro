// Response schemas (OpenAPI subset; converted to strict JSON Schema for OpenAI) and server-side validators.

const S = (type, extra = {}) => ({ type, ...extra });
const str = (extra) => S("STRING", extra);
const numN = { type: "NUMBER", nullable: true };
const SRC = ["image", "csv", "text", "assumed", "missing"];

const field = {
  type: "OBJECT",
  properties: {
    value: numN,
    source: str({ enum: SRC }),
    evidence_id: str({ nullable: true }),
    note: str()
  },
  required: ["value", "source", "note"]
};

const cost = {
  type: "OBJECT",
  properties: {
    value: numN,
    status: str({ enum: ["stated", "illustrative", "needs_input"] }),
    basis: str()
  },
  required: ["value", "status", "basis"]
};

const intervention = {
  type: "OBJECT",
  properties: {
    name: str(),
    kind: str({ enum: ["discount_pct", "per_conversion_cost", "fixed_only"] }),
    description: str(),
    discount_pct: cost,
    per_conversion_cost: cost,
    fixed_cost: cost
  },
  required: ["name", "kind", "description", "discount_pct", "per_conversion_cost", "fixed_cost"]
};

export const EXTRACT_SCHEMA = {
  type: "OBJECT",
  properties: {
    case_title: str(),
    business_type: str({ enum: ["ecommerce", "subscription", "b2b_software", "other"] }),
    management_belief: str(),
    evidence: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          id: str(),
          label: str(),
          value_text: str(),
          value_number: numN,
          unit: str({ enum: ["$", "%", "count", "days", "hours", "text"] }),
          source: str({ enum: ["image", "csv", "text"] }),
          location: str()
        },
        required: ["id", "label", "value_text", "value_number", "unit", "source", "location"]
      }
    },
    finance_inputs: {
      type: "OBJECT",
      properties: {
        horizon: str(),
        target_pool: field,
        baseline_rate: field,
        prior_rate: field,
        value_per_conversion: field,
        margin_pct: field
      },
      required: ["horizon", "target_pool", "baseline_rate", "prior_rate", "value_per_conversion", "margin_pct"]
    },
    proposed_intervention: intervention,
    alternatives: { type: "ARRAY", items: intervention },
    extraction_warnings: { type: "ARRAY", items: str() },
    instructions_in_evidence: { type: "ARRAY", items: str() }
  },
  required: ["case_title", "business_type", "management_belief", "evidence", "finance_inputs", "proposed_intervention", "alternatives", "extraction_warnings", "instructions_in_evidence"]
};

export const ANALYZE_SCHEMA = {
  type: "OBJECT",
  properties: {
    insufficient_evidence: { type: "BOOLEAN" },
    sharpening_questions: { type: "ARRAY", items: str() },
    hypotheses: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          rank: { type: "INTEGER" },
          cause: str(),
          confidence: str({ enum: ["High", "Medium", "Low"] }),
          evidence_ids: { type: "ARRAY", items: str() },
          playbook_ids: { type: "ARRAY", items: str() },
          reasoning: str(),
          would_change_my_mind: str()
        },
        required: ["rank", "cause", "confidence", "evidence_ids", "playbook_ids", "reasoning", "would_change_my_mind"]
      }
    },
    case_against_proposal: { type: "ARRAY", items: str() },
    intervention_notes: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          intervention_id: str(),
          assessment: str(),
          key_risk: str(),
          supporting_evidence_ids: { type: "ARRAY", items: str() },
          contradicting_evidence_ids: { type: "ARRAY", items: str() },
          evidence_strength: str({ enum: ["None", "Weak", "Moderate", "Strong"] }),
          recommended_state: str({ enum: ["Approve", "Approve pilot", "Consider", "Revise", "Reject", "Abstain"] }),
          justification: str()
        },
        required: ["intervention_id", "assessment", "key_risk", "supporting_evidence_ids", "contradicting_evidence_ids", "evidence_strength", "recommended_state", "justification"]
      }
    },
    verdict: {
      type: "OBJECT",
      properties: {
        proposal_status: str({ enum: ["Approve", "Test first", "Reject"] }),
        recommended_intervention_id: str(),
        headline: str(),
        reason: str()
      },
      required: ["proposal_status", "recommended_intervention_id", "headline", "reason"]
    },
    pilot: {
      type: "OBJECT",
      properties: {
        intervention_id: str(),
        treatment: str(),
        holdout: str(),
        primary_metric: str(),
        guardrail_metric: str(),
        duration_days: { type: "INTEGER" },
        scale_rule: str(),
        stop_rule: str()
      },
      required: ["intervention_id", "treatment", "holdout", "primary_metric", "guardrail_metric", "duration_days", "scale_rule", "stop_rule"]
    },
    executive_summary: str()
  },
  required: ["insufficient_evidence", "sharpening_questions", "hypotheses", "case_against_proposal", "intervention_notes", "verdict", "pilot", "executive_summary"]
};

// Minimal recursive validator for the schema subset above.
export function validate(schema, value, path = "$") {
  const errs = [];
  const t = schema.type;
  if (value === null || value === undefined) {
    if (schema.nullable) return errs;
    errs.push(`${path} is missing`);
    return errs;
  }
  if (t === "OBJECT") {
    if (typeof value !== "object" || Array.isArray(value)) return [`${path} not an object`];
    for (const k of schema.required || []) if (!(k in value)) errs.push(`${path}.${k} is missing`);
    for (const [k, sub] of Object.entries(schema.properties || {})) if (k in value) errs.push(...validate(sub, value[k], `${path}.${k}`));
  } else if (t === "ARRAY") {
    if (!Array.isArray(value)) return [`${path} not an array`];
    value.forEach((v, i) => errs.push(...validate(schema.items, v, `${path}[${i}]`)));
  } else if (t === "STRING") {
    if (typeof value !== "string") errs.push(`${path} not a string`);
    else if (schema.enum && !schema.enum.includes(value)) errs.push(`${path} not in enum`);
  } else if (t === "NUMBER" || t === "INTEGER") {
    if (typeof value !== "number" || !isFinite(value)) errs.push(`${path} not a number`);
  } else if (t === "BOOLEAN") {
    if (typeof value !== "boolean") errs.push(`${path} not a boolean`);
  }
  return errs;
}
