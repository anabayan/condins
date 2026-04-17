# Condition Engine

Versioned `ruleSpec` schema + evaluator for the Condition ontology object type.

## Contents

- `src/ruleSpec.schema.json` — JSON Schema (Draft-07), the versioned contract.
- `src/types.ts` — TypeScript mirror of the schema + evaluator I/O types.
- `src/validator.ts` — AJV-based validator (`parseRuleSpec`, `validateRuleSpec`).
- `src/evaluator.ts` — `evaluate()`: takes conditions + answers + resolver, returns resolved state.
- `test/schema.test.ts` — schema validation tests.
- `test/evaluator.test.ts` — evaluator tests covering all 6 scenarios + edge cases.

## Run tests

```bash
npm install
npm test
```

## How to wire it into a Foundry Function

The evaluator is transport-agnostic — it asks for an `OntologyResolver`. In Foundry
TypeScript Functions, implement the resolver against the Objects API:

```ts
import { Function } from "@foundry/functions-api";
import { Objects } from "@foundry/ontology-api";
import { evaluate, parseRuleSpec, OntologyResolver } from "./condition-engine";

const resolver: OntologyResolver = {
  async getObjectProperty(objectType, primaryKey, property) {
    // Replace with the ontology's actual getter for your object types.
    const obj = await Objects.search()
      .objectType(objectType)
      .where({ primaryKey: { eq: primaryKey } })
      .first();
    return obj?.[property];
  },
  async searchObjects(objectType, filter, property) {
    const results = await Objects.search()
      .objectType(objectType)
      .where(filter)
      .take(1000);
    return results.map((r) => r[property]);
  },
};

export class ConditionFunctions {
  @Function()
  public async evaluateConditions(
    conditions: Array<{ targetId: string; ruleSpecJson: string }>,
    answers: Record<string, unknown>,
  ) {
    const ruleSpecs = conditions.map((c) => ({
      targetId: c.targetId,
      ruleSpec: parseRuleSpec(JSON.parse(c.ruleSpecJson)),
    }));
    return evaluate({ ruleSpecs, answers, resolver });
  }
}
```

The function loads Conditions from your ontology (filtered by `formInstanceId` or
similar), parses each `ruleSpec` string column, and calls `evaluate()`. The returned
`ResolvedState` map is what your React app consumes.

## Schema semantics worth knowing

- `LITERAL_TRUE` is the explicit "no gating" marker. Null/missing expressions are
  not allowed by the schema.
- `defaultValue` effects are **one-shot**: they only fire when the current answer
  is null/undefined. Documented and enforced in `evaluator.ts`.
- `AllowedOptionsEffect` supports either a literal list or a filtered ontology
  search. Filter values are themselves operands, so you can filter by
  another answer.
- When the condition's expression evaluates **false**, no effects apply — the
  target keeps whatever defaults you pass in via `evaluate(..., defaults)`.
- Lookups are memoized per `evaluate()` call via `EvalContext`, so repeated
  references to the same `objectType|key|property` hit the ontology once.

## Versioning

`version: 1` is locked in via `"const": 1` in the schema. When you need to
evolve the schema:

1. Copy `ruleSpec.schema.json` to `v2.schema.json`, bump `const` to 2.
2. Add a migrator: `migrateV1ToV2(rs): RuleSpecV2`.
3. In `parseRuleSpec`, route by `version` field.

This keeps existing stored `ruleSpec` JSON valid forever.