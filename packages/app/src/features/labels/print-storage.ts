"use client";
/** A queue, frozen plans and lightweight handoff checkpoints per station/operator. */
import { stableJson } from "@labebal/core";
import type { QueueItem } from "./store";
import type { StoppedRun } from "./print-recovery";
import type { FrozenCopy } from "./print-jobs";
import type { PrintOutcome } from "./print";

const connections = new Map<string, Promise<IDBDatabase>>();
function open(scope: string) {
  let connection = connections.get(scope);
  if (!connection) {
    connection = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(`labebal.print:${scope}`, 3);
      request.onupgradeneeded = () => {
        for (const name of ["queue", "runs", "progress", "claims", "pages"]) {
          if (!request.result.objectStoreNames.contains(name)) request.result.createObjectStore(name);
        }
      };
      request.onblocked = () => reject(new Error("Close older print tabs and reload to upgrade the queue."));
      request.onsuccess = () => {
        request.result.onversionchange = () => request.result.close();
        resolve(request.result);
      };
      request.onerror = () => reject(request.error);
    });
    connections.set(scope, connection);
    connection.catch(() => connections.delete(scope));
  }
  return connection;
}

function complete(tx: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error("Local storage was not updated."));
  });
}

// v2 stored one array at "lines". Reading all arrays also handles that format
// until the first edit splits it into ordered, bounded records.
function writeLines(store: IDBObjectStore, lines: QueueItem[]) {
  store.clear();
  for (let i = 0; i < lines.length;) {
    const start = i;
    let bytes = 0;
    while (i < lines.length && i - start < 500 && bytes < 2_000_000) {
      bytes += JSON.stringify(lines[i++]).length;
    }
    store.put(lines.slice(start, i), start);
  }
}

type Checkpoint = { id: string; outcome: PrintOutcome };
export async function readStation(scope: string) {
  const db = await open(scope);
  const tx = db.transaction(["queue", "runs", "progress", "pages"]);
  const queue = tx.objectStore("queue").getAll();
  const runs = tx.objectStore("runs").getAll();
  const steps = tx.objectStore("progress").getAll();
  const pages = tx.objectStore("pages").openCursor();
  const byId = new Map<string, FrozenCopy[]>();
  pages.onsuccess = () => {
    const cursor = pages.result;
    if (!cursor) return;
    const [id] = cursor.key as [string, number];
    const copies = byId.get(id) ?? [];
    copies.push(...cursor.value as FrozenCopy[]);
    byId.set(id, copies);
    cursor.continue();
  };
  await complete(tx);
  const progress = new Map((steps.result as Checkpoint[]).map((r) => [r.id, r.outcome]));
  return {
    queue: queue.result.flat() as QueueItem[],
    stopped: (runs.result as StoppedRun[]).map((run) => {
      const pages = byId.get(run.id) ?? run.plan.pages;
      if (pages.length !== run.outcome.total) throw new Error("Incomplete recovery data. Check History before printing.");
      return { ...run, plan: { ...run.plan, pages }, outcome: progress.get(run.id) ?? run.outcome };
    }),
  };
}

/** Apply only this tab's edits, in one transaction, preserving unrelated arrivals. */
export async function saveQueue(scope: string, before: QueueItem[], after: QueueItem[]) {
  const old = new Map(before.map((q) => [q.id, q]));
  const next = new Map(after.map((q) => [q.id, q]));
  const db = await open(scope);
  const tx = db.transaction(["queue", "claims"], "readwrite");
  const store = tx.objectStore("queue");
  const claims = tx.objectStore("claims").getAll();
  const request = store.getAll();
  let conflict = false;
  request.onsuccess = () => {
    const lines = new Map((request.result.flat() as QueueItem[]).map((q) => [q.id, q]));
    const locked = new Set(claims.result.flat());
    for (const [id, prior] of old) {
      const change = next.get(id);
      const current = lines.get(id);
      // A completed run already deleted its lines in finishRun.
      if (change === prior || (!change && !current)) continue;
      if (locked.has(id) || !current || stableJson(current) !== stableJson(prior)) {
        conflict = true;
        return;
      }
      if (change) lines.set(id, change);
      else lines.delete(id);
    }
    for (const [id, q] of next) if (!old.has(id) && !lines.has(id)) lines.set(id, q);
    writeLines(store, [...lines.values()]);
  };
  await complete(tx);
  if (conflict) throw new Error("Queue changed or printing in another tab. Reload before editing.");
}

/** Commit the plan before device I/O. A stale tab cannot claim already handled lines. */
export async function beginRun(scope: string, run: StoppedRun, previous?: PrintOutcome, expected?: QueueItem[]) {
  const db = await open(scope);
  const tx = db.transaction(["queue", "runs", "progress", "claims", "pages"], "readwrite");
  const store = tx.objectStore("progress");
  const lines = tx.objectStore("queue").getAll();
  const claims = tx.objectStore("claims");
  const ids = claims.getAll();
  const active = store.getAll();
  let conflict = false;
  active.onsuccess = () => {
    const available = new Map((lines.result.flat() as QueueItem[]).map((q) => [q.id, q]));
    const checkpoints = active.result as Checkpoint[];
    for (const list of ids.result as string[][]) for (const id of list) available.delete(id);
    const existing = checkpoints.find((r) => r.id === run.id);
    const stale = !previous && run.queueIds?.some((id, i) => {
      const actual = available.get(id);
      const line = expected?.[i];
      return !actual || !line || line.id !== id || stableJson(actual) !== stableJson(line);
    });
    if (previous ? JSON.stringify(existing?.outcome) !== JSON.stringify(previous) : !!existing || stale) {
      conflict = true;
      return;
    }
    if (previous) return;
    // Stage bounded records in the same transaction as the claim. Large PNG
    // collections can exceed browser limits on a single structured clone.
    const pageStore = tx.objectStore("pages");
    const pages = run.plan.pages;
    for (let pos = 0; pos < pages.length;) {
      const start = pos;
      let bytes = 0;
      while (pos < pages.length && pos - start < 500 && bytes < 2_000_000) {
        const page = pages[pos++];
        bytes += page.dots.length + (page.thumb?.length ?? 0) + JSON.stringify(page.values ?? {}).length;
      }
      pageStore.put(pages.slice(start, pos), [run.id, start]);
    }
    tx.objectStore("runs").put({ ...run, plan: { ...run.plan, pages: [], issues: [] } }, run.id);
    if (run.queueIds) claims.put(run.queueIds, run.id);
    store.put({ id: run.id, outcome: run.outcome }, run.id);
  };
  await complete(tx);
  if (conflict) throw new Error("Work changed in another tab. Reload the queue.");
}

/** Before handoff, classify only the next chunk as uncertain in case the tab closes. */
export async function checkpoint(scope: string, id: string, outcome: PrintOutcome) {
  const db = await open(scope);
  const tx = db.transaction("progress", "readwrite");
  const store = tx.objectStore("progress");
  const request = store.get(id);
  request.onsuccess = () => {
    if (!request.result) return tx.abort();
    store.put({ ...request.result, outcome }, id);
  };
  await complete(tx);
}

export async function finishRun(scope: string, id: string, remove?: string[]) {
  const db = await open(scope);
  const tx = db.transaction(["queue", "runs", "progress", "claims", "pages"], "readwrite");
  tx.objectStore("runs").delete(id);
  tx.objectStore("progress").delete(id);
  tx.objectStore("claims").delete(id);
  tx.objectStore("pages").delete(IDBKeyRange.bound([id, 0], [id, Number.MAX_SAFE_INTEGER]));
  if (remove?.length) {
    const ids = new Set(remove);
    const store = tx.objectStore("queue");
    const request = store.getAll();
    request.onsuccess = () => writeLines(store, (request.result.flat() as QueueItem[]).filter((q) => !ids.has(q.id)));
  }
  await complete(tx);
}

/** Serialize resumes and dismissals even when two tabs restored the same job. */
export async function withRunLock<T>(id: string, perform: () => Promise<T>): Promise<T> {
  return await navigator.locks.request(`labebal:print:${id}`, { ifAvailable: true }, (lock) => {
    if (!lock) throw new Error("This print is in progress in another tab.");
    return perform();
  });
}
