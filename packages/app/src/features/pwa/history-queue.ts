"use client";
import { useSyncExternalStore } from "react";
import { apiRoot } from "../../lib/base";
import { canPrint, getScope, getSession } from "../auth/session";

const LEGACY = "labebal.historyQueue";
type Body = Record<string, unknown>;
interface Pending {
  eventId: string;
  scope: string;
  printedAt: string;
  body: Body;
}

let database: Promise<IDBDatabase> | undefined;
function open() {
  if (!database) {
    database = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("labebal.print-history", 1);
      request.onupgradeneeded = () => {
        const store = request.result.createObjectStore("events", { keyPath: "eventId" });
        store.createIndex("pending", ["scope", "printedAt"]);
      };
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result);
    });
    database.catch(() => { database = undefined; });
  }
  return database;
}

/** Resolve on commit, not on request success. Never hold a transaction across a network call. */
async function transact<T>(fn: (s: IDBObjectStore) => IDBRequest<T>, mode: IDBTransactionMode = "readonly") {
  const db = await open();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction("events", mode);
    tx.onabort = () => reject(tx.error);
    const req = fn(tx.objectStore("events"));
    tx.oncomplete = () => resolve(req.result);
  });
}

const listeners = new Set<() => void>();
const volatile = new Map<string, Pending>();
const initial = { count: 0, error: "" };
let status = initial;
function show(count: number, error = "") {
  status = { count, error };
  listeners.forEach((fn) => fn());
}
export const useHistoryStatus = () => useSyncExternalStore((fn) => {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}, () => status, () => initial);

const range = (scope: string) => IDBKeyRange.bound([scope, ""], [scope, []]);
const memory = (scope: string) => [...volatile.values()].filter((row) => row.scope === scope);
export async function refreshHistoryCount(error = status.error) {
  const scope = getScope();
  if (!scope) return;
  const held = memory(scope).length;
  try {
    const count = await transact((s) => s.index("pending").count(range(scope)));
    if (scope === getScope()) show(count + held, held ? "Storage full or unavailable. Keep this tab open." : error);
  } catch {
    show(Math.max(held, status.count), "History storage unavailable. Keep this tab open.");
  }
}
const channel = typeof window !== "undefined" && typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("labebal.history") : null;
if (channel) channel.onmessage = () => void refreshHistoryCount();

/** A marker in the same transaction makes import safe across tabs and crashes before removeItem. */
async function migrate() {
  const raw = localStorage.getItem(LEGACY);
  if (!raw) return "";
  const rows: { body: Body; at: string }[] = JSON.parse(raw);
  const me = getSession()!;
  if (!Array.isArray(rows) || rows.some((r) => !r.body || !Number.isFinite(Date.parse(r.at)))) throw new Error("Invalid legacy history");
  // Old records have only a browser name, never a verified proxy identity.
  if (me.enabled) return "Legacy prints need operator review before import.";
  const marker = "import:" + Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(raw)))).join("-");
  await transact((store) => {
    const seen = store.getKey(marker);
    seen.onsuccess = () => {
      if (seen.result) return;
      for (const { body, at } of rows) {
        const owner = JSON.stringify([apiRoot(), false, null, String(body.who ?? "")]);
        store.add({ scope: owner, eventId: crypto.randomUUID(), printedAt: new Date(at).toISOString(), body });
      }
      store.add({ eventId: marker });
    };
    return seen;
  }, "readwrite");
  if (localStorage.getItem(LEGACY) === raw) localStorage.removeItem(LEGACY);
  return "";
}

/** Persist before any request. A storage failure keeps the record in this tab and warns the operator. */
export async function sendHistory(input: Body): Promise<void> {
  const { scope: captured, eventId, ...body } = input;
  const scope = typeof captured === "string" ? captured : getScope();
  if (!scope) throw new Error("No operator for print history");
  const [, , operator, who] = JSON.parse(scope);
  if (operator === null) body.who = who;
  const at = body.printedAt;
  const printedAt = new Date(typeof at === "number" || typeof at === "string" ? at : Date.now()).toISOString();
  const row = { eventId: typeof eventId === "string" ? eventId : crypto.randomUUID(), scope, printedAt, body };
  try {
    // A recovered run may already have committed this exact event before the tab closed.
    await transact((s) => s.put(row), "readwrite");
    volatile.delete(row.eventId);
    channel?.postMessage("queued");
  } catch {
    volatile.set(row.eventId, row);
  }
  await refreshHistoryCount();
  if (volatile.has(row.eventId)) {
    await flushHistoryQueue();
    if (volatile.has(row.eventId)) throw new Error("History could not be saved. Keep this tab open and retry.");
  } else if (navigator.onLine) {
    // The run can be released as soon as every batch is durable, even with a slow server.
    void flushHistoryQueue();
  }
}

async function post(row: Pending) {
  const [, , operator] = JSON.parse(row.scope);
  const { body, printedAt, eventId } = row;
  const res = await fetch(apiRoot() + "/history", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...body, printedAt, eventId, operator }),
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw new Error("History refused (HTTP " + res.status + ")");
  if ((await res.json()).id !== "h-event-" + eventId) throw new Error("Missing history acknowledgment");
}

async function drain(scope: string) {
  let sent = 0;
  let error = "";
  try { error = await migrate(); } catch { error = "Legacy history import failed. Original retained."; }
  // Read only keys first. Each record may contain many full-resolution pages.
  let keys: IDBValidKey[] = [];
  try {
    keys = await transact((s) => s.index("pending").getAllKeys(range(scope)));
  } catch { error = "History storage unavailable."; }
  const rows = memory(scope);
  for (const key of [...rows.map((r) => r.eventId), ...keys]) {
    if (!navigator.onLine || scope !== getScope() || !canPrint()) break;
    const row: Pending | undefined = volatile.get(String(key)) ?? await transact((s) => s.get(key));
    if (!row || row.scope !== scope) continue;
    try {
      await post(row);
      if (!volatile.delete(row.eventId)) await transact((s) => s.delete(row.eventId), "readwrite");
      sent++;
      channel?.postMessage("sent");
    } catch (e) {
      error = e instanceof Error ? e.message : "History send failed";
      // A malformed event must not block later valid records.
      if (!error.includes("HTTP 400") && !error.includes("HTTP 413")) break;
    }
  }
  await refreshHistoryCount(error);
  return sent;
}

let flushing: Promise<number> | undefined;
let followUp: Promise<number> | undefined;
export async function flushHistoryQueue(): Promise<number> {
  if (flushing) {
    // A multi-batch run can enqueue while a request is outstanding. One more
    // pass covers all new batches without multiplying retries for a slow server.
    return followUp ??= flushing.then(() => {
      followUp = undefined;
      return flushHistoryQueue();
    });
  }
  const scope = getScope();
  if (!scope) return 0;
  // Web Locks saves duplicate traffic. ID-based server and local commits also work without it.
  const run = async () => navigator.locks ? await navigator.locks.request("labebal.history:" + scope, () => drain(scope)) : drain(scope);
  flushing = run()
    .catch(async () => { await refreshHistoryCount("History sync failed"); return 0; })
    .finally(() => { flushing = undefined; });
  return flushing;
}
