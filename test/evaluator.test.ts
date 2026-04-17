import { describe, it, expect } from "vitest";
import { evaluate } from "../src/evaluator.js";
import { parseRuleSpec } from "../src/validator.js";
import { makeResolver } from "./helpers.js";
import type { RuleSpec } from "../src/types.js";

// Validates every ruleSpec through the schema on the way in, so the tests
// exercise the full pipeline users will hit.
const rs = (r: unknown): RuleSpec => parseRuleSpec(r);

describe("evaluator — scenario 1: simple visibility", () => {
  const ruleSpec = rs({
    version: 1,
    expression: {
      op: "EQ",
      left: { source: "answer", questionId: "Q_HAS_EMPLOYEES" },
      right: { source: "literal", value: "yes" },
    },
    effects: [{ type: "visibility", value: "show" }],
  });

  it("shows target when answer matches", async () => {
    const res = await evaluate({
      ruleSpecs: [{ targetId: "Q_EMPLOYEE_COUNT", ruleSpec }],
      answers: { Q_HAS_EMPLOYEES: "yes" },
      resolver: makeResolver({}),
      defaults: { visible: false },
    });
    expect(res.Q_EMPLOYEE_COUNT.visible).toBe(true);
  });

  it("leaves target at default when answer does not match", async () => {
    const res = await evaluate({
      ruleSpecs: [{ targetId: "Q_EMPLOYEE_COUNT", ruleSpec }],
      answers: { Q_HAS_EMPLOYEES: "no" },
      resolver: makeResolver({}),
      defaults: { visible: false },
    });
    expect(res.Q_EMPLOYEE_COUNT.visible).toBe(false);
  });

  it("leaves target at default when answer is missing", async () => {
    const res = await evaluate({
      ruleSpecs: [{ targetId: "Q_EMPLOYEE_COUNT", ruleSpec }],
      answers: {},
      resolver: makeResolver({}),
      defaults: { visible: false },
    });
    expect(res.Q_EMPLOYEE_COUNT.visible).toBe(false);
  });

  it("tracks questionId dependency", async () => {
    const res = await evaluate({
      ruleSpecs: [{ targetId: "Q_EMPLOYEE_COUNT", ruleSpec }],
      answers: { Q_HAS_EMPLOYEES: "yes" },
      resolver: makeResolver({}),
    });
    expect(res.Q_EMPLOYEE_COUNT.dependsOnQuestions).toContain("Q_HAS_EMPLOYEES");
  });
});

describe("evaluator — scenario 2: HCO lookup with multiple effects", () => {
  const ruleSpec = rs({
    version: 1,
    expression: {
      op: "AND",
      clauses: [
        {
          op: "EQ",
          left: {
            source: "objectLookup",
            objectType: "HCO",
            lookupBy: { source: "answer", questionId: "Q_HCO_ID" },
            property: "orgType",
          },
          right: { source: "literal", value: "non_profit" },
        },
        {
          op: "CONTAINS",
          left: {
            source: "objectLookup",
            objectType: "HCO",
            lookupBy: { source: "answer", questionId: "Q_HCO_ID" },
            property: "servicesProvided",
          },
          right: { source: "literal", value: "home_care" },
        },
      ],
    },
    effects: [
      { type: "visibility", value: "show" },
      { type: "required", value: true },
      {
        type: "allowedOptions",
        source: {
          source: "objectLookup",
          objectType: "ServiceCatalog",
          property: "serviceCode",
          filter: { tier: { source: "literal", value: "standard" } },
        },
      },
    ],
  });

  const ontology = {
    HCO: {
      HCO_1: {
        orgType: "non_profit",
        servicesProvided: ["home_care", "clinic"],
      },
      HCO_2: { orgType: "for_profit", servicesProvided: ["clinic"] },
    },
    ServiceCatalog: {
      SVC_A: { serviceCode: "A", tier: "standard" },
      SVC_B: { serviceCode: "B", tier: "standard" },
      SVC_C: { serviceCode: "C", tier: "premium" },
    },
  };

  it("applies all effects when both clauses pass", async () => {
    const res = await evaluate({
      ruleSpecs: [{ targetId: "Q_SERVICE_B", ruleSpec }],
      answers: { Q_HCO_ID: "HCO_1" },
      resolver: makeResolver(ontology),
      defaults: { visible: false, required: false },
    });
    expect(res.Q_SERVICE_B.visible).toBe(true);
    expect(res.Q_SERVICE_B.required).toBe(true);
    expect(res.Q_SERVICE_B.allowedOptions).toEqual(["A", "B"]);
  });

  it("skips all effects when HCO is not non_profit", async () => {
    const res = await evaluate({
      ruleSpecs: [{ targetId: "Q_SERVICE_B", ruleSpec }],
      answers: { Q_HCO_ID: "HCO_2" },
      resolver: makeResolver(ontology),
      defaults: { visible: false, required: false },
    });
    expect(res.Q_SERVICE_B.visible).toBe(false);
    expect(res.Q_SERVICE_B.required).toBe(false);
  });

  it("memoizes repeated HCO lookups", async () => {
    const resolver = makeResolver(ontology);
    await evaluate({
      ruleSpecs: [{ targetId: "Q_SERVICE_B", ruleSpec }],
      answers: { Q_HCO_ID: "HCO_1" },
      resolver,
    });
    // Two distinct (HCO_1, orgType) and (HCO_1, servicesProvided) lookups = 2 calls,
    // not 4, even though each appears twice in the expression.
    expect(resolver.calls.getObjectProperty).toBe(2);
  });
});

describe("evaluator — scenario 3: numeric validation with computed max", () => {
  const ruleSpec = rs({
    version: 1,
    expression: { op: "LITERAL_TRUE" },
    effects: [
      { type: "required", value: true },
      {
        type: "validation",
        rules: [
          { kind: "min", value: { source: "literal", value: 0 } },
          {
            kind: "max",
            value: {
              source: "computed",
              fn: "SUBTRACT",
              args: [
                { source: "answer", questionId: "Q_TOTAL_VOLUME" },
                { source: "answer", questionId: "Q_USED_VOLUME" },
              ],
            },
          },
        ],
      },
    ],
  });

  it("computes max from two other answers", async () => {
    const res = await evaluate({
      ruleSpecs: [{ targetId: "Q_ADDITIONAL_VOLUME", ruleSpec }],
      answers: { Q_TOTAL_VOLUME: 100, Q_USED_VOLUME: 30 },
      resolver: makeResolver({}),
    });
    expect(res.Q_ADDITIONAL_VOLUME.required).toBe(true);
    expect(res.Q_ADDITIONAL_VOLUME.validation).toEqual([
      { kind: "min", value: 0, message: undefined },
      { kind: "max", value: 70, message: undefined },
    ]);
  });
});

describe("evaluator — scenario 4: default from HCO (one-shot)", () => {
  const ruleSpec = rs({
    version: 1,
    expression: {
      op: "IS_NULL",
      clause: { source: "answer", questionId: "Q_BILLING_REGION" },
    },
    effects: [
      {
        type: "defaultValue",
        value: {
          source: "objectLookup",
          objectType: "HCO",
          lookupBy: { source: "answer", questionId: "Q_HCO_ID" },
          property: "primaryRegion",
        },
      },
    ],
  });

  const ontology = { HCO: { HCO_1: { primaryRegion: "EU-WEST" } } };

  it("sets default when target is unanswered", async () => {
    const res = await evaluate({
      ruleSpecs: [{ targetId: "Q_BILLING_REGION", ruleSpec }],
      answers: { Q_HCO_ID: "HCO_1" },
      resolver: makeResolver(ontology),
    });
    expect(res.Q_BILLING_REGION.defaultValue).toBe("EU-WEST");
  });

  it("does not overwrite an existing answer", async () => {
    const res = await evaluate({
      ruleSpecs: [{ targetId: "Q_BILLING_REGION", ruleSpec }],
      answers: { Q_HCO_ID: "HCO_1", Q_BILLING_REGION: "US-EAST" },
      resolver: makeResolver(ontology),
    });
    // Expression is IS_NULL on current answer; existing answer means expression is false,
    // so defaultValue effect should never fire.
    expect(res.Q_BILLING_REGION.defaultValue).toBeUndefined();
  });
});

describe("evaluator — scenario 5: OR with IN and boolean lookup", () => {
  const ruleSpec = rs({
    version: 1,
    expression: {
      op: "OR",
      clauses: [
        {
          op: "IN",
          left: { source: "answer", questionId: "Q_ORG_TYPE" },
          right: {
            source: "literal",
            value: ["non_profit", "charity", "religious", "educational"],
          },
        },
        {
          op: "EQ",
          left: {
            source: "objectLookup",
            objectType: "HCO",
            lookupBy: { source: "answer", questionId: "Q_HCO_ID" },
            property: "isGovernmentEntity",
          },
          right: { source: "literal", value: true },
        },
      ],
    },
    effects: [{ type: "visibility", value: "show" }],
  });

  const ontology = {
    HCO: {
      HCO_GOV: { isGovernmentEntity: true },
      HCO_COM: { isGovernmentEntity: false },
    },
  };

  it("shows when first OR clause matches", async () => {
    const res = await evaluate({
      ruleSpecs: [{ targetId: "Q_TAX_EXEMPT_CERT", ruleSpec }],
      answers: { Q_ORG_TYPE: "charity", Q_HCO_ID: "HCO_COM" },
      resolver: makeResolver(ontology),
      defaults: { visible: false },
    });
    expect(res.Q_TAX_EXEMPT_CERT.visible).toBe(true);
  });

  it("shows when second OR clause matches", async () => {
    const res = await evaluate({
      ruleSpecs: [{ targetId: "Q_TAX_EXEMPT_CERT", ruleSpec }],
      answers: { Q_ORG_TYPE: "for_profit", Q_HCO_ID: "HCO_GOV" },
      resolver: makeResolver(ontology),
      defaults: { visible: false },
    });
    expect(res.Q_TAX_EXEMPT_CERT.visible).toBe(true);
  });

  it("hides when neither clause matches", async () => {
    const res = await evaluate({
      ruleSpecs: [{ targetId: "Q_TAX_EXEMPT_CERT", ruleSpec }],
      answers: { Q_ORG_TYPE: "for_profit", Q_HCO_ID: "HCO_COM" },
      resolver: makeResolver(ontology),
      defaults: { visible: false },
    });
    expect(res.Q_TAX_EXEMPT_CERT.visible).toBe(false);
  });
});

describe("evaluator — scenario 6: SUM vs Service threshold", () => {
  const ruleSpec = rs({
    version: 1,
    expression: {
      op: "GT",
      left: {
        source: "computed",
        fn: "SUM",
        args: [
          { source: "answer", questionId: "Q_VOLUME_INPATIENT" },
          { source: "answer", questionId: "Q_VOLUME_OUTPATIENT" },
          { source: "answer", questionId: "Q_VOLUME_EMERGENCY" },
        ],
      },
      right: {
        source: "objectLookup",
        objectType: "Service",
        lookupBy: { source: "literal", value: "SVC_PRIMARY" },
        property: "volumeBreakdownThreshold",
      },
    },
    effects: [{ type: "visibility", value: "show" }],
  });

  const ontology = {
    Service: { SVC_PRIMARY: { volumeBreakdownThreshold: 500 } },
  };

  it("shows when sum exceeds threshold", async () => {
    const res = await evaluate({
      ruleSpecs: [{ targetId: "Q_VOLUME_BREAKDOWN", ruleSpec }],
      answers: {
        Q_VOLUME_INPATIENT: 200,
        Q_VOLUME_OUTPATIENT: 200,
        Q_VOLUME_EMERGENCY: 200,
      },
      resolver: makeResolver(ontology),
      defaults: { visible: false },
    });
    expect(res.Q_VOLUME_BREAKDOWN.visible).toBe(true);
  });

  it("hides when sum is below threshold", async () => {
    const res = await evaluate({
      ruleSpecs: [{ targetId: "Q_VOLUME_BREAKDOWN", ruleSpec }],
      answers: {
        Q_VOLUME_INPATIENT: 100,
        Q_VOLUME_OUTPATIENT: 100,
        Q_VOLUME_EMERGENCY: 100,
      },
      resolver: makeResolver(ontology),
      defaults: { visible: false },
    });
    expect(res.Q_VOLUME_BREAKDOWN.visible).toBe(false);
  });

  it("treats missing answers as 0 for SUM", async () => {
    const res = await evaluate({
      ruleSpecs: [{ targetId: "Q_VOLUME_BREAKDOWN", ruleSpec }],
      answers: { Q_VOLUME_INPATIENT: 600 },
      resolver: makeResolver(ontology),
      defaults: { visible: false },
    });
    expect(res.Q_VOLUME_BREAKDOWN.visible).toBe(true);
  });
});

describe("evaluator — edge cases", () => {
  it("NOT wraps an expression", async () => {
    const ruleSpec = rs({
      version: 1,
      expression: {
        op: "NOT",
        clause: {
          op: "EQ",
          left: { source: "answer", questionId: "Q1" },
          right: { source: "literal", value: "x" },
        },
      },
      effects: [{ type: "visibility", value: "show" }],
    });
    const shown = await evaluate({
      ruleSpecs: [{ targetId: "T", ruleSpec }],
      answers: { Q1: "y" },
      resolver: makeResolver({}),
      defaults: { visible: false },
    });
    expect(shown.T.visible).toBe(true);
  });

  it("IS_NOT_NULL on an answer", async () => {
    const ruleSpec = rs({
      version: 1,
      expression: {
        op: "IS_NOT_NULL",
        clause: { source: "answer", questionId: "Q1" },
      },
      effects: [{ type: "enablement", value: "enable" }],
    });
    const res = await evaluate({
      ruleSpecs: [{ targetId: "T", ruleSpec }],
      answers: { Q1: "" }, // empty string is NOT null
      resolver: makeResolver({}),
      defaults: { enabled: false },
    });
    expect(res.T.enabled).toBe(true);
  });

  it("NEQ works with number/string coercion", async () => {
    const ruleSpec = rs({
      version: 1,
      expression: {
        op: "EQ",
        left: { source: "answer", questionId: "Q_NUM" },
        right: { source: "literal", value: 5 },
      },
      effects: [{ type: "visibility", value: "show" }],
    });
    const res = await evaluate({
      ruleSpecs: [{ targetId: "T", ruleSpec }],
      answers: { Q_NUM: "5" },
      resolver: makeResolver({}),
      defaults: { visible: false },
    });
    expect(res.T.visible).toBe(true);
  });

  it("objectLookup with missing key returns undefined safely", async () => {
    const ruleSpec = rs({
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
    });
    const res = await evaluate({
      ruleSpecs: [{ targetId: "T", ruleSpec }],
      answers: {}, // no Q_HCO_ID
      resolver: makeResolver({}),
      defaults: { visible: false },
    });
    expect(res.T.visible).toBe(false);
  });

  it("produces defaults for a target with no rulespec match", async () => {
    const ruleSpec = rs({
      version: 1,
      expression: {
        op: "EQ",
        left: { source: "answer", questionId: "Q1" },
        right: { source: "literal", value: "yes" },
      },
      effects: [{ type: "visibility", value: "show" }],
    });
    const res = await evaluate({
      ruleSpecs: [{ targetId: "T", ruleSpec }],
      answers: { Q1: "no" },
      resolver: makeResolver({}),
      defaults: { visible: true, enabled: true, required: false },
    });
    expect(res.T).toMatchObject({
      visible: true,
      enabled: true,
      required: false,
    });
  });
});