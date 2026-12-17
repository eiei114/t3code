import * as Schema from "effect/Schema";

export const DsUsageProviderId = Schema.Literals([
  "opendesign",
  "opencode",
  "openkodo",
  "deepseek",
]);
export type DsUsageProviderId = typeof DsUsageProviderId.Type;

export const DsUsageWindow = Schema.Struct({
  id: Schema.String,
  kind: Schema.Literals(["session", "weekly", "monthly", "other"]),
  label: Schema.String,
  usedPercent: Schema.Number,
  usedAmount: Schema.optional(Schema.Number),
  limitAmount: Schema.optional(Schema.Number),
  remainingAmount: Schema.optional(Schema.Number),
  amountUnit: Schema.optional(Schema.String),
  resetsAt: Schema.optional(Schema.String),
  status: Schema.optional(Schema.String),
});
export type DsUsageWindow = typeof DsUsageWindow.Type;

export const DsUsageBalance = Schema.Struct({
  label: Schema.String,
  amount: Schema.String,
  currency: Schema.String,
});
export type DsUsageBalance = typeof DsUsageBalance.Type;

export const DsUsageProvider = Schema.Struct({
  id: DsUsageProviderId,
  label: Schema.String,
  status: Schema.Literals(["ok", "error"]),
  checkedAt: Schema.String,
  plan: Schema.optional(Schema.String),
  available: Schema.optional(Schema.Boolean),
  windows: Schema.Array(DsUsageWindow),
  balances: Schema.Array(DsUsageBalance),
  error: Schema.optional(Schema.String),
  source: Schema.optional(Schema.String),
});
export type DsUsageProvider = typeof DsUsageProvider.Type;

export const DsUsageSnapshot = Schema.Struct({
  checkedAt: Schema.String,
  providers: Schema.Array(DsUsageProvider),
});
export type DsUsageSnapshot = typeof DsUsageSnapshot.Type;

export const DsUsageReadInput = Schema.Struct({
  fresh: Schema.optional(Schema.Boolean),
});
export type DsUsageReadInput = typeof DsUsageReadInput.Type;
