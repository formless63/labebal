import { and, asc, eq, gt } from "drizzle-orm";
import type { DB } from "../db";
import { automationJobs as jobs, automationRules as rules } from "../db/schema";
import type { Offer } from "../features/automation/model";
import { inputs, RuleError } from "./automation-inputs";

export async function nextOffer(tx: DB, stationId: string, pin: string, index?: number): Promise<Offer | undefined> {
  const [job] = await tx.select({ id: jobs.id, name: jobs.name, index: jobs.tile, automatic: jobs.automatic, expiresAt: jobs.expiresAt })
    .from(jobs).innerJoin(rules, and(eq(rules.id, jobs.ruleId), eq(rules.revision, jobs.revision), eq(rules.enabled, true)))
    .where(and(eq(jobs.stationId, stationId), index === undefined ? undefined : eq(jobs.tile, index), eq(jobs.pin, pin), eq(jobs.status, "queued"), gt(jobs.expiresAt, new Date())))
    .orderBy(asc(jobs.createdAt), asc(jobs.id)).limit(1);
  return job && { ...job, expiresAt: job.expiresAt.toISOString() };
}

type Job = typeof jobs.$inferSelect;

/** Take the rule lock before the job lock, matching the scheduler and admin.
 * Recheck the data row on both sides of the browser-to-network relay. */
async function authorized(tx: DB, job: Job, pin: string) {
  if (job.pin !== pin || job.expiresAt.getTime() <= Date.now()) return false;
  const [rule] = await tx.select().from(rules).where(eq(rules.id, job.ruleId)).for("share");
  if (!rule?.enabled || !rule.state || rule.revision !== job.revision || rule.spec.automatic !== job.automatic) return false;
  if (!job.sourceKey) return true;
  if (rule.state.seen[job.sourceKey] !== job.sourceValue) return false;
  try {
    const data = await inputs(tx, rule.spec, rule.state.source);
    return !data || data.rows.some((r) => r.key === job.sourceKey && r.value === job.sourceValue);
  } catch (e) {
    if (e instanceof RuleError) return false;
    throw e;
  }
}

export async function checkOffer(tx: DB, id: string, stationId: string, index: number, automatic: boolean, pin: string) {
  const [job] = await tx.select().from(jobs).where(eq(jobs.id, id));
  if (!job || job.stationId !== stationId || job.tile !== index || job.automatic !== automatic || !await authorized(tx, job, pin)) return false;
  const [waiting] = await tx.select({ id: jobs.id }).from(jobs)
    .where(and(eq(jobs.id, id), eq(jobs.status, "queued"), gt(jobs.expiresAt, new Date()))).for("update");
  return !!waiting;
}

export async function allowDispatch(tx: DB, eventId: string, pin: string) {
  const [job] = await tx.select().from(jobs).where(eq(jobs.eventId, eventId));
  return !job || (job.status === "claimed" && await authorized(tx, job, pin));
}
