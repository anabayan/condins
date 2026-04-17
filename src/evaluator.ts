import type {
    RuleSpec,
    Expression,
    Operand,
    Effect,
    ValidationRule,
    OntologyResolver,
    AnswerMap,
    ResolvedState,
    ResolvedValidationRule,
    ObjectLookupOperand,
    ComputedOperand,
    AllowedOptionsEffect,
    AllowedOptionsLookup,
  } from "./types.js";
  
  /**
   * Per-evaluation context. Created fresh for each evaluate() call so the
   * lookup cache doesn't leak stale data between evaluations.
   */
  class EvalContext {
    readonly dependsOnQuestions = new Set<string>();
    readonly dependsOnObjects = new Set<string>();
    private readonly lookupCache = new Map<string, unknown>();
    private readonly searchCache = new Map<string, unknown[]>();
  
    constructor(
      public readonly answers: AnswerMap,
      public readonly resolver: OntologyResolver
    ) {}
  
    async cachedLookup(
      objectType: string,
      key: unknown,
      property: string
    ): Promise<unknown> {
      const cacheKey = `${objectType}|${JSON.stringify(key)}|${property}`;
      if (this.lookupCache.has(cacheKey)) return this.lookupCache.get(cacheKey);
      const v = await this.resolver.getObjectProperty(objectType, key, property);
      this.lookupCache.set(cacheKey, v);
      this.dependsOnObjects.add(`${objectType}.${property}`);
      return v;
    }
  
    async cachedSearch(
      objectType: string,
      filter: Record<string, unknown>,
      property: string
    ): Promise<unknown[]> {
      const cacheKey = `${objectType}|${JSON.stringify(filter)}|${property}`;
      if (this.searchCache.has(cacheKey)) return this.searchCache.get(cacheKey)!;
      const v = await this.resolver.searchObjects(objectType, filter, property);
      this.searchCache.set(cacheKey, v);
      this.dependsOnObjects.add(`${objectType}.${property}`);
      return v;
    }
  }
  
  // ----- Operand resolution -----
  
  async function resolveOperand(op: Operand, ctx: EvalContext): Promise<unknown> {
    switch (op.source) {
      case "literal":
        return op.value;
  
      case "answer":
        ctx.dependsOnQuestions.add(op.questionId);
        return ctx.answers[op.questionId];
  
      case "objectLookup":
        return resolveObjectLookup(op, ctx);
  
      case "computed":
        return resolveComputed(op, ctx);
  
      default: {
        const _exhaustive: never = op;
        throw new Error(`Unknown operand source: ${JSON.stringify(_exhaustive)}`);
      }
    }
  }
  
  async function resolveObjectLookup(
    op: ObjectLookupOperand,
    ctx: EvalContext
  ): Promise<unknown> {
    const key = await resolveOperand(op.lookupBy, ctx);
    if (key === undefined || key === null) return undefined;
    return ctx.cachedLookup(op.objectType, key, op.property);
  }
  
  async function resolveComputed(
    op: ComputedOperand,
    ctx: EvalContext
  ): Promise<unknown> {
    const args = await Promise.all(op.args.map((a) => resolveOperand(a, ctx)));
  
    switch (op.fn) {
      case "SUM":
        return args.reduce<number>((acc, v) => acc + toNumberOr0(v), 0);
      case "SUBTRACT":
        if (args.length < 2) return toNumberOr0(args[0]);
        return args.slice(1).reduce<number>(
          (acc, v) => acc - toNumberOr0(v),
          toNumberOr0(args[0])
        );
      case "MULTIPLY":
        return args.reduce<number>((acc, v) => acc * toNumberOr0(v), 1);
      case "DIVIDE":
        if (args.length < 2) return toNumberOr0(args[0]);
        return args.slice(1).reduce<number>(
          (acc, v) => {
            const n = toNumberOr0(v);
            return n === 0 ? NaN : acc / n;
          },
          toNumberOr0(args[0])
        );
      case "MIN":
        return Math.min(...args.map(toNumberOr0));
      case "MAX":
        return Math.max(...args.map(toNumberOr0));
      case "COUNT":
        return args.filter((v) => v !== null && v !== undefined).length;
      case "CONCAT":
        return args.map((v) => (v == null ? "" : String(v))).join("");
      default: {
        const _exhaustive: never = op.fn;
        throw new Error(`Unknown computed fn: ${_exhaustive}`);
      }
    }
  }
  
  function toNumberOr0(v: unknown): number {
    if (typeof v === "number") return v;
    if (typeof v === "string" && v.trim() !== "" && !isNaN(Number(v)))
      return Number(v);
    return 0;
  }
  
  // ----- Expression evaluation -----
  
  async function evaluateExpression(
    expr: Expression,
    ctx: EvalContext
  ): Promise<boolean> {
    switch (expr.op) {
      case "LITERAL_TRUE":
        return true;
  
      case "AND": {
        for (const c of expr.clauses) {
          if (!(await evaluateExpression(c, ctx))) return false;
        }
        return true;
      }
  
      case "OR": {
        for (const c of expr.clauses) {
          if (await evaluateExpression(c, ctx)) return true;
        }
        return false;
      }
  
      case "NOT":
        return !(await evaluateExpression(expr.clause as Expression, ctx));
  
      case "IS_NULL": {
        const v = await resolveOperand(expr.clause as Operand, ctx);
        return v === null || v === undefined;
      }
  
      case "IS_NOT_NULL": {
        const v = await resolveOperand(expr.clause as Operand, ctx);
        return v !== null && v !== undefined;
      }
  
      case "EQ":
      case "NEQ":
      case "GT":
      case "LT":
      case "GTE":
      case "LTE":
      case "IN":
      case "NOT_IN":
      case "CONTAINS":
        return evaluateComparison(expr.op, expr.left, expr.right, ctx);
  
      default: {
        const _exhaustive: never = expr;
        throw new Error(`Unknown expr op: ${JSON.stringify(_exhaustive)}`);
      }
    }
  }
  
  async function evaluateComparison(
    op:
      | "EQ" | "NEQ" | "GT" | "LT" | "GTE" | "LTE"
      | "IN" | "NOT_IN" | "CONTAINS",
    left: Operand,
    right: Operand,
    ctx: EvalContext
  ): Promise<boolean> {
    const l = await resolveOperand(left, ctx);
    const r = await resolveOperand(right, ctx);
  
    switch (op) {
      case "EQ":  return looseEq(l, r);
      case "NEQ": return !looseEq(l, r);
      case "GT":  return toNumberOr0(l) >  toNumberOr0(r);
      case "LT":  return toNumberOr0(l) <  toNumberOr0(r);
      case "GTE": return toNumberOr0(l) >= toNumberOr0(r);
      case "LTE": return toNumberOr0(l) <= toNumberOr0(r);
      case "IN":
        return Array.isArray(r) && r.some((x) => looseEq(l, x));
      case "NOT_IN":
        return !(Array.isArray(r) && r.some((x) => looseEq(l, x)));
      case "CONTAINS":
        if (Array.isArray(l)) return l.some((x) => looseEq(x, r));
        if (typeof l === "string" && typeof r === "string") return l.includes(r);
        return false;
    }
  }
  
  function looseEq(a: unknown, b: unknown): boolean {
    if (a === b) return true;
    if (a == null || b == null) return false;
    if (typeof a === "number" || typeof b === "number") {
      return toNumberOr0(a) === toNumberOr0(b);
    }
    return String(a) === String(b);
  }
  
  // ----- Effect application -----
  
  async function applyEffects(
    effects: Effect[],
    targetId: string,
    answers: AnswerMap,
    ctx: EvalContext,
    state: ResolvedState
  ): Promise<void> {
    for (const effect of effects) {
      switch (effect.type) {
        case "visibility":
          state.visible = effect.value === "show";
          break;
  
        case "enablement":
          state.enabled = effect.value === "enable";
          break;
  
        case "required":
          state.required = effect.value;
          break;
  
        case "validation": {
          const resolved = await Promise.all(
            effect.rules.map(async (r) => resolveValidationRule(r, ctx))
          );
          state.validation.push(...resolved);
          break;
        }
  
        case "defaultValue": {
          // One-shot: only apply if the target's current answer is null/undefined.
          const current = answers[targetId];
          if (current === null || current === undefined) {
            state.defaultValue = await resolveOperand(effect.value, ctx);
          }
          break;
        }
  
        case "allowedOptions":
          state.allowedOptions = await resolveAllowedOptions(effect, ctx);
          break;
  
        default: {
          const _exhaustive: never = effect;
          throw new Error(`Unknown effect: ${JSON.stringify(_exhaustive)}`);
        }
      }
    }
  }
  
  async function resolveValidationRule(
    rule: ValidationRule,
    ctx: EvalContext
  ): Promise<ResolvedValidationRule> {
    return {
      kind: rule.kind,
      value: await resolveOperand(rule.value, ctx),
      message: rule.message,
    };
  }
  
  async function resolveAllowedOptions(
    effect: AllowedOptionsEffect,
    ctx: EvalContext
  ): Promise<unknown[]> {
    if (effect.source.source === "literal") {
      const v = effect.source.value;
      return Array.isArray(v) ? v : [v];
    }
    const lookup = effect.source as AllowedOptionsLookup;
    const resolvedFilter: Record<string, unknown> = {};
    if (lookup.filter) {
      for (const [k, operand] of Object.entries(lookup.filter)) {
        resolvedFilter[k] = await resolveOperand(operand, ctx);
      }
    }
    return ctx.cachedSearch(lookup.objectType, resolvedFilter, lookup.property);
  }
  
  // ----- Public API -----
  
  export type EvaluateInput = {
    ruleSpecs: Array<{ targetId: string; ruleSpec: RuleSpec }>;
    answers: AnswerMap;
    resolver: OntologyResolver;
    /** Defaults applied when no condition overrides them. */
    defaults?: Partial<Pick<ResolvedState, "visible" | "enabled" | "required">>;
  };
  
  export type EvaluateOutput = Record<string, ResolvedState>;
  
  /**
   * Evaluates a batch of conditions and returns resolved state per target.
   * - Conditions whose expression evaluates false apply NO effects.
   * - If multiple Conditions (future) target the same id, later ones override
   *   scalar fields; validation arrays concatenate.
   */
  export async function evaluate(input: EvaluateInput): Promise<EvaluateOutput> {
    const { ruleSpecs, answers, resolver } = input;
    const defaults = {
      visible: input.defaults?.visible ?? true,
      enabled: input.defaults?.enabled ?? true,
      required: input.defaults?.required ?? false,
    };
  
    const ctx = new EvalContext(answers, resolver);
    const out: EvaluateOutput = {};
  
    for (const { targetId, ruleSpec } of ruleSpecs) {
      const state: ResolvedState =
        out[targetId] ??
        (out[targetId] = {
          visible: defaults.visible,
          enabled: defaults.enabled,
          required: defaults.required,
          validation: [],
          dependsOnQuestions: [],
          dependsOnObjects: [],
        });
  
      const passed = await evaluateExpression(ruleSpec.expression, ctx);
      if (passed) {
        await applyEffects(ruleSpec.effects, targetId, answers, ctx, state);
      }
    }
  
    // Copy dependency info into every target's state (coarse-grained is fine;
    // for finer-grained you'd track per-condition ctx and merge).
    const deps = {
      q: Array.from(ctx.dependsOnQuestions),
      o: Array.from(ctx.dependsOnObjects),
    };
    for (const s of Object.values(out)) {
      s.dependsOnQuestions = deps.q;
      s.dependsOnObjects = deps.o;
    }
  
    return out;
  }