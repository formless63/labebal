import { afterEach, expect, it, vi } from "vitest";
import { OPEN_IDENTITY } from "./identity";
import { activeKey, canPrint, clearSession, verifySession } from "./session";

function storage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  };
}

afterEach(() => {
  clearSession();
  vi.unstubAllGlobals();
});

it("allows only a verified printer to continue offline and revokes access on refusal or station change", async () => {
  vi.stubGlobal("localStorage", storage());
  vi.stubGlobal("sessionStorage", storage());
  const fetch = vi.fn().mockRejectedValue(new TypeError("Offline"));
  vi.stubGlobal("fetch", fetch);
  expect(await verifySession()).toBeNull();
  expect(canPrint()).toBe(false);

  const online = async (role: "viewer" | "admin") => {
    fetch.mockResolvedValueOnce(Response.json({ ...OPEN_IDENTITY, enabled: true, signedIn: true, user: "operator", role }));
    expect((await verifySession())?.role).toBe(role);
  };
  await online("viewer");
  expect((await verifySession())?.role).toBe("viewer");
  expect(canPrint()).toBe(false);
  await online("admin");
  expect((await verifySession())?.role).toBe("printer");
  expect(canPrint()).toBe(true);

  fetch.mockResolvedValueOnce(new Response(null, { status: 403 }));
  expect(await verifySession()).toBeNull();
  expect(await verifySession()).toBeNull();
  expect(canPrint()).toBe(false);
  await online("admin");
  localStorage.setItem(activeKey(), "another operator");
  expect(await verifySession()).toBeNull();
  expect(canPrint()).toBe(false);
});
