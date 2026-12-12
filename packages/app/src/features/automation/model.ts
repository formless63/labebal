import { z } from "zod";

const id = z.string().trim().min(1).max(200);
const uuid = z.uuidv4();
export const operators = {
  equals: "is", contains: "contains", startsWith: "starts with", isEmpty: "is empty",
  below: "is below", above: "is above", atMost: "is at most", atLeast: "is at least",
} as const;
const condition = z.object({
  column: id, op: z.enum(operatorsKeys()), value: z.string().trim().max(500), not: z.boolean(),
}).refine((c) => c.op === "isEmpty" || (c.value !== "" && (!numeric(c.op) || Number.isFinite(Number(c.value)))),
  "Every comparison needs a valid value.");
function operatorsKeys() {
  return Object.keys(operators) as [keyof typeof operators, ...(keyof typeof operators)[]];
}
export const numeric = (op: string) => ["below", "above", "atMost", "atLeast"].includes(op);
const route = z.object({
  stationId: uuid, index: z.number().int().min(0).max(499),
  conditions: z.array(condition).max(8),
});
export const triggers = {
  manual: "On demand", interval: "On a schedule", change: "New or changed rows", restock: "Low stock",
};
export const usesRows = (trigger: string) => trigger === "change" || trigger === "restock";
export const specification = z.object({
  name: id, trigger: z.enum(["manual", "interval", "change", "restock"]),
  automatic: z.boolean(),
  datasetId: z.string().max(200), key: z.string().max(200), stock: z.string().max(200),
  threshold: z.number().finite(),
  every: z.number().int().min(5).max(525600), firstAt: z.iso.datetime(),
  routes: z.array(route).min(1).max(8),
}).refine((s) => usesRows(s.trigger) ? !!s.datasetId && !!s.key && (s.trigger !== "restock" || !!s.stock)
  : s.routes.length === 1 && !s.routes[0].conditions.length, "Check the dataset, key and trigger.")
  .refine((s) => s.routes.slice(0, -1).every((r) => r.conditions.length), "Only the last destination can be unconditional.");

const existing = { id: uuid, revision: uuid };
export const command = z.discriminatedUnion("action", [
  z.object({ action: z.literal("preview"), spec: specification }),
  z.object({ action: z.literal("create"), spec: specification }),
  z.object({ action: z.literal("edit"), ...existing, spec: specification }),
  z.object({ action: z.literal("enable"), ...existing, preview: z.string().length(64), automatic: z.boolean() }),
  z.object({ action: z.literal("pause"), ...existing }),
  z.object({ action: z.literal("remove"), ...existing }),
  z.object({ action: z.literal("run"), ...existing, requestId: uuid }),
  z.object({ action: z.literal("cancel"), id: uuid }),
]);
export type Command = z.infer<typeof command>;
export type RuleSpec = z.infer<typeof specification>;
export type Condition = z.infer<typeof condition>;
export type Rule = { id: string; revision: string; enabled: boolean; spec: RuleSpec; issue: string; next: number | null; checked: number | null };
export type Preview = { token: string; matches: number[]; examined: number; destinations: string[] };
export type Job = { id: string; name: string; destination: string; createdAt: string; status: string; printed: number; stationId: string };
export type Dashboard = { rules: Rule[]; jobs: Job[] };
export type Offer = { id: string; index: number; name: string; automatic: boolean; expiresAt: string };
