"use client";
import { useSyncExternalStore } from "react";
import { getScope } from "../auth/session";

const change = "labebal:station";
function key(name: string) {
  const scope = getScope();
  return scope && `labebal:station:${name}:${scope}`;
}

export function readLocal(name: string) {
  const id = key(name);
  try { return id ? localStorage.getItem(id) : null; } catch { return null; }
}

export function writeLocal(name: string, value: string) {
  const id = key(name);
  if (!id) return;
  try {
    localStorage.setItem(id, value);
    window.dispatchEvent(new Event(change));
  } catch { /* Station preferences are optional. */ }
}

function subscribe(listener: () => void) {
  window.addEventListener(change, listener);
  window.addEventListener("storage", listener);
  return () => {
    window.removeEventListener(change, listener);
    window.removeEventListener("storage", listener);
  };
}
export function useLocal(name: string) {
  return useSyncExternalStore(subscribe, () => readLocal(name), () => null);
}
