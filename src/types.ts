// Types that mirror ruleSpec.schema.json v1.
// Keep these in sync with the JSON Schema; the schema is the source of truth at runtime.

export type RuleSpec = {
    version: 1;
    expression: Expression;
    effects: Effect[];
  };
  
  // ----- Expressions -----
  export type Expression =
    | LiteralTrueExpr
    | BooleanGroupExpr
    | ComparisonExpr
    | UnaryExpr;
  
  export type LiteralTrueExpr = { op: "LITERAL_TRUE" };
  
  export type BooleanGroupExpr = {
    op: "AND" | "OR";
    clauses: Expression[];
  };
  
  export type UnaryExpr = {
    op: "NOT" | "IS_NULL" | "IS_NOT_NULL";
    // NOT wraps an expression; IS_NULL / IS_NOT_NULL wrap an operand.
    // The schema accepts either; the evaluator disambiguates.
    clause: Expression | Operand;
  };
  
  export type ComparisonOp =
    | "EQ" | "NEQ" | "GT" | "LT" | "GTE" | "LTE" | "IN" | "NOT_IN" | "CONTAINS";
  
  export type ComparisonExpr = {
    op: ComparisonOp;
    left: Operand;
    right: Operand;
  };
  
  // ----- Operands -----
  export type Operand =
    | LiteralOperand
    | AnswerOperand
    | ObjectLookupOperand
    | ComputedOperand;
  
  export type LiteralOperand = { source: "literal"; value: unknown };
  
  export type AnswerOperand = { source: "answer"; questionId: string };
  
  export type ObjectLookupOperand = {
    source: "objectLookup";
    objectType: string;
    lookupBy: Operand;
    property: string;
  };
  
  export type ComputedFn =
    | "SUM" | "SUBTRACT" | "MULTIPLY" | "DIVIDE"
    | "MIN" | "MAX" | "COUNT" | "CONCAT";
  
  export type ComputedOperand = {
    source: "computed";
    fn: ComputedFn;
    args: Operand[];
  };
  
  // ----- Effects -----
  export type Effect =
    | VisibilityEffect
    | EnablementEffect
    | RequiredEffect
    | ValidationEffect
    | DefaultValueEffect
    | AllowedOptionsEffect;
  
  export type VisibilityEffect = { type: "visibility"; value: "show" | "hide" };
  export type EnablementEffect = { type: "enablement"; value: "enable" | "disable" };
  export type RequiredEffect = { type: "required"; value: boolean };
  
  export type ValidationEffect = {
    type: "validation";
    rules: ValidationRule[];
  };
  
  export type ValidationRule = {
    kind: "min" | "max" | "minLength" | "maxLength" | "regex" | "oneOf";
    value: Operand;
    message?: string;
  };
  
  export type DefaultValueEffect = { type: "defaultValue"; value: Operand };
  
  export type AllowedOptionsEffect = {
    type: "allowedOptions";
    source: LiteralOperand | AllowedOptionsLookup;
  };
  
  export type AllowedOptionsLookup = {
    source: "objectLookup";
    objectType: string;
    property: string;
    filter?: Record<string, Operand>;
  };
  
  // ----- Evaluator I/O -----
  
  // What the evaluator needs to look things up in the ontology.
  // In Foundry, you implement these against the Function API (Objects.search / .get).
  export type OntologyResolver = {
    getObjectProperty(
      objectType: string,
      primaryKey: unknown,
      property: string
    ): Promise<unknown> | unknown;
  
    searchObjects(
      objectType: string,
      filter: Record<string, unknown>,
      property: string
    ): Promise<unknown[]> | unknown[];
  };
  
  export type AnswerMap = Record<string, unknown>;
  
  // Resolved state per-target, produced by the evaluator.
  export type ResolvedState = {
    visible: boolean;
    enabled: boolean;
    required: boolean;
    validation: ResolvedValidationRule[];
    defaultValue?: unknown;
    allowedOptions?: unknown[];
    // Debug/dependency info so the client can know when to re-evaluate.
    dependsOnQuestions: string[];
    dependsOnObjects: string[];
  };
  
  export type ResolvedValidationRule = {
    kind: ValidationRule["kind"];
    value: unknown;
    message?: string;
  };