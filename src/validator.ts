import Ajv, { ErrorObject, ValidateFunction } from "ajv";
import schema from "./ruleSpec.schema.json" with { type: "json" };
import type { RuleSpec } from "./types.js";

const ajv = new Ajv({ allErrors: true, strict: false });
const validateFn: ValidateFunction = ajv.compile(schema);

export class RuleSpecValidationError extends Error {
  constructor(public readonly errors: ErrorObject[]) {
    super(
      "Invalid ruleSpec:\n" +
        errors
          .map((e) => `  ${e.instancePath || "(root)"} ${e.message}`)
          .join("\n")
    );
    this.name = "RuleSpecValidationError";
  }
}

/** Throws if invalid; returns the typed object if valid. */
export function parseRuleSpec(raw: unknown): RuleSpec {
  if (!validateFn(raw)) {
    throw new RuleSpecValidationError(validateFn.errors ?? []);
  }
  return raw as RuleSpec;
}

/** Non-throwing variant. */
export function validateRuleSpec(raw: unknown): {
  ok: boolean;
  errors?: ErrorObject[];
} {
  if (validateFn(raw)) return { ok: true };
  return { ok: false, errors: validateFn.errors ?? [] };
}