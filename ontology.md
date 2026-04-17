Condition
├── conditionId: string (PK)
├── targetType: enum ["Question", "Service", "Volume"]
├── targetId: string              // FK to the target object
├── ruleSpec: string (JSON)       // the expression + effects, see below
├── priority: integer             // for deterministic ordering if ever needed
├── isActive: boolean
├── description: string           // human-readable, for your admin UI
├── createdAt / updatedAt / createdBy