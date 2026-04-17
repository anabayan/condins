import { describe, it, expect } from "vitest";
import { validateRuleSpec, parseRuleSpec, RuleSpecValidationError } from "../src/validator.js";

describe("ruleSpec schema", () => {
  it("accepts a minimal valid spec", () => {
    const rs = {
      version: 1,
      expression: { op: "LITERAL_TRUE" },
      effects: [{ type: "visibility", value: "show" }],
    };
    expect(validateRuleSpec(rs).ok).toBe(true);
  });

  it("rejects missing version", () => {
    const rs = {
      expression: { op: "LITERAL_TRUE" },
      effects: [{ type: "visibility", value: "show" }],
    };
    expect(validateRuleSpec(rs).ok).toBe(false);
  });

  it("rejects version != 1", () => {
    const rs = {
      version: 2,
      expression: { op: "LITERAL_TRUE" },
      effects: [{ type: "visibility", value: "show" }],
    };
    expect(validateRuleSpec(rs).ok).toBe(false);
  });

  it("rejects empty effects array", () => {
    const rs = {
      version: 1,
      expression: { op: "LITERAL_TRUE" },
      effects: [],
    };
    expect(validateRuleSpec(rs).ok).toBe(false);
  });

  it("rejects unknown effect type", () => {
    const rs = {
      version: 1,
      expression: { op: "LITERAL_TRUE" },
      effects: [{ type: "teleport", value: true }],
    };
    expect(validateRuleSpec(rs).ok).toBe(false);
  });

  it("accepts a complex nested expression", () => {
    const rs = {
      version: 1,
      expression: {
        op: "AND",
        clauses: [
          {
            op: "OR",
            clauses: [
              {
                op: "EQ",
                left: { source: "answer", questionId: "Q1" },
                right: { source: "literal", value: "yes" },
              },
              {
                op: "IN",
                left: { source: "answer", questionId: "Q2" },
                right: { source: "literal", value: ["a", "b"] },
              },
            ],
          },
          {
            op: "GT",
            left: {
              source: "computed",
              fn: "SUM",
              args: [
                { source: "answer", questionId: "Q3" },
                { source: "answer", questionId: "Q4" },
              ],
            },
            right: { source: "literal", value: 10 },
          },
        ],
      },
      effects: [
        { type: "visibility", value: "show" },
        { type: "required", value: true },
        {
          type: "validation",
          rules: [
            { kind: "min", value: { source: "literal", value: 0 } },
            { kind: "max", value: { source: "answer", questionId: "Q_TOTAL" } },
          ],
        },
      ],
    };
    const res = validateRuleSpec(rs);
    if (!res.ok) console.error(res.errors);
    expect(res.ok).toBe(true);
  });

  it("accepts objectLookup operand", () => {
    const rs = {
      version: 1,
      expression: {
        op: "EQ",
        left: {
          source: "objectLookup",
          objectType: "HCO",
          lookupBy: { source: "answer", questionId: "Q_HCO_ID" },
          property: "orgType",
        },
        right: { source: "literal", value: "non_profit" },
      },
      effects: [{ type: "visibility", value: "show" }],
    };
    expect(validateRuleSpec(rs).ok).toBe(true);
  });

  it("accepts allowedOptions with filter", () => {
    const rs = {
      version: 1,
      expression: { op: "LITERAL_TRUE" },
      effects: [
        {
          type: "allowedOptions",
          source: {
            source: "objectLookup",
            objectType: "ServiceCatalog",
            property: "serviceCode",
            filter: {
              orgType: { source: "answer", questionId: "Q_ORG_TYPE" },
            },
          },
        },
      ],
    };
    expect(validateRuleSpec(rs).ok).toBe(true);
  });

  it("parseRuleSpec throws with readable errors on bad input", () => {
    expect(() => parseRuleSpec({ version: 1 })).toThrow(RuleSpecValidationError);
  });

  it("rejects additional properties at root", () => {
    const rs = {
      version: 1,
      expression: { op: "LITERAL_TRUE" },
      effects: [{ type: "visibility", value: "show" }],
      extra: "nope",
    };
    expect(validateRuleSpec(rs).ok).toBe(false);
  });
});