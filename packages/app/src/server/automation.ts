import { and, asc, count, desc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { getDb, type DB } from "../db";
import { automationJobs as jobs, automationRules as rules, stationReceipts } from "../db/schema";
import { specification, usesRows, type Command, type Dashboard, type RuleSpec } from "../features/automation/model";
import { digest } from "./label-origin";
import { destinations, inputs, inspect, lifetime, RuleError, type InputRow, type RuleRow } from "./automation-inputs";

const active = eq(jobs.status, "queued");
const stale = () => new RuleError("Rule changed. Reload and review it again.");
const cancel = (tx: DB, ruleId: string) => tx.update(jobs).set({ status: "cancelled" }).where(and(eq(jobs.ruleId, ruleId), active));

export async function dashboard(): Promise<Dashboard> {
  const db = await getDb();
  const list = await db.select().from(rules).orderBy(asc(rules.id));
  const activity = await db.select({ job: jobs, receipt: stationReceipts }).from(jobs)
    .leftJoin(stationReceipts, eq(stationReceipts.eventId, jobs.eventId))
    .orderBy(desc(jobs.createdAt), asc(jobs.id)).limit(100);
  return {
    rules: list.map(({ id, revision, enabled, spec, issue, state }) => ({
      id, revision, enabled, spec, issue, next: state?.next ?? null, checked: state?.checked ?? null,
    })),
    jobs: activity.map(({ job, receipt }) => {
      const { id, stationId, name, destination, createdAt } = job;
      const status = receipt ? (receipt.status === "pending" && Date.now() - receipt.claimedAt.getTime() >= 120_000 + (receipt.qty - 1) * 8_000
        ? "uncertain" : receipt.status) : job.status === "queued" && job.expiresAt.getTime() <= Date.now() ? "expired" : job.status;
      return { id, stationId, name, destination, createdAt: createdAt.toISOString(), status, printed: receipt?.printed ?? 0 };
    }),
  };
}

async function enqueue(tx: DB, rule: RuleRow, rows: InputRow[], event: string, at: number) {
  if (!rows.length) return;
  if (rows.length > 10) throw new RuleError("More than 10 jobs matched in one scan. Narrow the conditions.");
  const targets = await destinations(tx, rule.spec);
  if (targets.some((t, i) => t.pin !== rule.state?.pins[i])) throw new RuleError("Station or print data changed. Preview before enabling again.");
  // Serialize the shared rate check even when different workers run different rules.
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('label_automation_jobs'))`);
  const [recent] = await tx.select({ n: count() }).from(jobs).where(gte(jobs.createdAt, new Date(at - lifetime)));
  if (recent.n + rows.length > 30) throw new RuleError("The five-minute limit of 30 jobs was reached.");
  const values = rows.map((row) => {
    const route = rule.spec.routes[row.route];
    return {
      id: crypto.randomUUID(), ruleId: rule.id, revision: rule.revision, name: rule.spec.name,
      ...targets[row.route], stationId: route.stationId, tile: route.index, automatic: rule.spec.automatic,
      token: digest([rule.id, rule.revision, event, row.key]), sourceKey: row.key, sourceValue: row.value,
      expiresAt: new Date(at + lifetime),
    };
  });
  await tx.insert(jobs).values(values).onConflictDoNothing();
}

function due(spec: RuleSpec, now: number) {
  const start = Date.parse(spec.firstAt), period = spec.every * 60_000;
  return start > now ? start : start + (Math.floor((now - start) / period) + 1) * period;
}

export async function changeAutomation(cmd: Command) {
  const db = await getDb();
  return db.transaction(async (tx) => {
    if (cmd.action === "cancel") {
      const [cancelled] = await tx.update(jobs).set({ status: "cancelled" }).where(and(active, eq(jobs.id, cmd.id))).returning({ id: jobs.id });
      if (!cancelled) throw new RuleError("Job is no longer waiting.");
      return { ok: true };
    }
    if (cmd.action === "preview") return (await inspect(tx, cmd.spec)).preview;
    const revision = crypto.randomUUID();
    if (cmd.action === "create") {
      await inspect(tx, cmd.spec);
      const id = crypto.randomUUID();
      await tx.insert(rules).values({ id, revision, spec: cmd.spec });
      return { id };
    }
    const [rule] = await tx.select().from(rules).where(eq(rules.id, cmd.id)).for("update");
    if (!rule || rule.revision !== cmd.revision) throw stale();
    const now = Date.now();
    if (cmd.action === "run") {
      if (!rule.enabled || rule.spec.trigger !== "manual") throw new RuleError("Enable an on-demand rule first.");
      const token = digest([rule.id, rule.revision, cmd.requestId, ""]);
      const [prior] = await tx.select({ id: jobs.id }).from(jobs).where(eq(jobs.token, token));
      if (prior) throw new RuleError("This run was already submitted. Check activity.");
      await enqueue(tx, rule, [{ key: "", value: "", route: 0, low: false }], cmd.requestId, now);
      return { ok: true };
    }
    await cancel(tx, rule.id);
    if (cmd.action === "remove") {
      await tx.delete(rules).where(eq(rules.id, rule.id));
      return { ok: true };
    }
    if (cmd.action === "enable") {
      if (rule.enabled || rule.spec.automatic !== cmd.automatic) throw stale();
      const { preview, ...baseline } = await inspect(tx, specification.parse(rule.spec));
      if (preview.token !== cmd.preview) throw new RuleError("Inputs changed since preview. Preview again.");
      const next = rule.spec.trigger === "interval" ? due(rule.spec, now) : null;
      await tx.update(rules).set({ enabled: true, revision, issue: "", state: { ...baseline, next, checked: now } }).where(eq(rules.id, rule.id));
    } else {
      const spec = cmd.action === "edit" ? cmd.spec : rule.spec;
      if (cmd.action === "edit") await inspect(tx, spec);
      await tx.update(rules).set({ enabled: false, revision, issue: "", spec, state: null }).where(eq(rules.id, rule.id));
    }
    return { ok: true };
  });
}

/** A worker holds the rule lock until its checkpoint and every job commit.
 * Missed windows are skipped. A broken source or excessive burst pauses the
 * rule for review instead of repeatedly filling the station queue. */
async function evaluate(tx: DB, id: string, now: number) {
  const [rule] = await tx.select().from(rules).where(and(eq(rules.id, id), eq(rules.enabled, true))).for("update", { skipLocked: true });
  if (!rule?.state || rule.spec.trigger === "manual") return;
  const { spec, state } = rule;
  if (state.checked >= now) return;
  const gap = now - state.checked > lifetime;
  const next = { ...state, checked: now };
  try {
    if (usesRows(spec.trigger)) {
      const data = await inputs(tx, spec, state.source);
      if (data) {
        next.source = data.source;
        next.seen = Object.fromEntries(data.rows.map((r) => [r.key, r.value]));
        const matches = data.rows.filter((r) => r.route >= 0 && (spec.trigger === "change"
          ? state.seen[r.key] !== r.value : r.low && !state.seen[r.key]?.startsWith("low:")));
        const pending = await tx.select().from(jobs).where(and(active, eq(jobs.ruleId, rule.id)));
        const staleIds = pending.filter((j) => next.seen[j.sourceKey] !== j.sourceValue).map((j) => j.id);
        if (staleIds.length) await tx.update(jobs).set({ status: "cancelled" }).where(and(active, inArray(jobs.id, staleIds)));
        if (!gap) await enqueue(tx, rule, matches, data.source, now);
      }
    } else if (state.next !== null && now >= state.next) {
      next.next = due(spec, now);
      if (!gap && now - state.next < lifetime)
        await enqueue(tx, rule, [{ key: "", value: "", route: 0, low: false }], String(state.next), state.next);
    }
    await tx.update(rules).set({
      state: next, issue: gap ? "Missed window skipped. Monitoring resumed." : rule.issue,
    }).where(eq(rules.id, id));
  } catch (error) {
    if (!(error instanceof RuleError)) throw error;
    await cancel(tx, id);
    await tx.update(rules).set({ enabled: false, state: null, revision: crypto.randomUUID(), issue: error.message }).where(eq(rules.id, id));
  }
}

export async function evaluateRules(now = Date.now()) {
  const db = await getDb();
  await db.update(jobs).set({ status: "expired" }).where(and(active, lte(jobs.expiresAt, new Date(now))));
  const ids = await db.select({ id: rules.id }).from(rules).where(eq(rules.enabled, true));
  for (const { id } of ids) await db.transaction((tx) => evaluate(tx, id, now));
}
