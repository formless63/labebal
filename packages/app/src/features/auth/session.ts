import { apiRoot } from "../../lib/base";
import { getWho } from "../history/who";
import { roleAtLeast, ROLES, type Identity } from "./identity";

const listeners = new Set<() => void>();
let current: Identity | null = null;
let scope: string | null = null;
let expires = 0;
let initialized: string | null = null;
let attempt = 0;
const lifetime = 8 * 60 * 60_000;
export const activeKey = () => "labebal.active:" + apiRoot();
const key = () => "labebal.session:" + apiRoot();

/** Browser storage is already partitioned by station (browser profile + origin). */
function scopeOf(me: Identity) {
  return JSON.stringify([apiRoot(), me.enabled, me.signedIn ? me.user : null, me.signedIn ? "" : getWho()]);
}

export const getScope = () => scope;
export const getOperator = () => current?.signedIn ? current.user : null;
export const getSession = () => current;
export const canPrint = () => !!current && Date.now() < expires && roleAtLeast(current.role, "printer") && scopeOf(current) === scope;
export function subscribeScope(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function valid(me: Identity) {
  return me && ROLES.includes(me.role) && typeof me.enabled === "boolean" && typeof me.signedIn === "boolean"
    && typeof me.user === "string" && (!me.signedIn || !!me.user) && typeof me.display === "string" && Array.isArray(me.groups);
}

export function clearSession() {
  attempt++;
  current = null;
  scope = null;
  expires = 0;
  try { sessionStorage.removeItem(key()); } catch {}
  listeners.forEach((fn) => fn());
}

/** Only transport failures may use a same-tab offline grant. Never restore editing or administration. */
export async function verifySession(): Promise<Identity | null> {
  const ticket = ++attempt;
  let me: Identity;
  let response: Response | undefined;
  try {
    // An older installed service worker may still serve /me by URL during the upgrade.
    response = await fetch(apiRoot() + "/me?check=" + Date.now() + "-" + ticket, { cache: "no-store", signal: AbortSignal.timeout(10000) });
    if (!response.ok || response.redirected) throw new Error("Identity unavailable");
    me = await response.json();
    if (ticket !== attempt) return current;
    if (!valid(me)) throw new Error("Invalid identity");
    expires = Date.now() + lifetime;
    try {
      sessionStorage.setItem(key(), JSON.stringify({ me, scope: scopeOf(me), expires }));
    } catch { /* Online only when session storage is unavailable. */ }
  } catch {
    if (ticket !== attempt) return current;
    try {
      if (response) throw new Error("Identity refused");
      const saved = JSON.parse(sessionStorage.getItem(key()) ?? "null");
      if (!saved || saved.scope !== localStorage.getItem(activeKey()) || !valid(saved.me) || saved.scope !== scopeOf(saved.me) || !(Date.now() < saved.expires)) throw new Error("No offline grant");
      expires = saved.expires;
      me = { ...saved.me, role: roleAtLeast(saved.me.role, "printer") ? "printer" : "viewer" };
    } catch {
      if (response) {
        try { localStorage.removeItem(activeKey()); } catch {}
      }
      clearSession();
      return null;
    }
  }
  const next = scopeOf(me);
  if (initialized && initialized !== next) {
    clearSession();
    location.reload();
    return null;
  }
  initialized = next;
  try { localStorage.setItem(activeKey(), next); } catch {}
  current = me;
  scope = next;
  listeners.forEach((fn) => fn());
  return me;
}
