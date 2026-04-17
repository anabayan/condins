import { Function, Edits } from "@foundry/functions-api";
import { Objects } from "@foundry/ontology-api";
import {
  evaluate,
  parseRuleSpec,
  RuleSpecValidationError,
  type OntologyResolver,
  type ResolvedState,
} from "./src/index.js";

export class ConditionFunctions {
  @Function()
  public async evaluateFormConditions(
    formInstanceId: string,
    answers: Record<string, unknown>
  ): Promise<Record<string, ResolvedState>> {
    // 1. Load active Conditions for this form instance.
    //    Assumes Condition has a link to FormInstance (directly or via Question/Service/Volume).
    const conditions = await Objects.search()
      .objectType("Condition")
      .where({
        isActive: { eq: true },
        formInstanceId: { eq: formInstanceId },
      })
      .take(1000);

    // 2. Parse + validate each ruleSpec. Skip (and log) any that are corrupt
    //    rather than failing the whole evaluation.
    const parsed: Array<{ targetId: string; ruleSpec: ReturnType<typeof parseRuleSpec> }> = [];
    for (const c of conditions) {
      try {
        parsed.push({
          targetId: c.targetId,
          ruleSpec: parseRuleSpec(JSON.parse(c.ruleSpec)),
        });
      } catch (err) {
        if (err instanceof RuleSpecValidationError) {
          console.warn(`Condition ${c.conditionId} has invalid ruleSpec`, err.errors);
        } else {
          console.warn(`Condition ${c.conditionId} failed to parse`, err);
        }
      }
    }

    // 3. Build the resolver with Foundry's Objects API.
    const resolver: OntologyResolver = {
      async getObjectProperty(objectType, primaryKey, property) {
        const obj = await Objects.search()
          .objectType(objectType)
          .where({ primaryKey: { eq: String(primaryKey) } })
          .first();
        return obj ? (obj as Record<string, unknown>)[property] : undefined;
      },
      async searchObjects(objectType, filter, property) {
        let q = Objects.search().objectType(objectType);
        for (const [k, v] of Object.entries(filter)) {
          q = q.where({ [k]: { eq: v } });
        }
        const results = await q.take(1000);
        return results.map((r) => (r as Record<string, unknown>)[property]);
      },
    };

    // 4. Evaluate.
    return evaluate({
      ruleSpecs: parsed,
      answers,
      resolver,
      defaults: { visible: true, enabled: true, required: false },
    });
  }
}