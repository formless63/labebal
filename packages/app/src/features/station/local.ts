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

/** A phone-sized screen. Those remember whether they last used Print or Boards ("phone": "workspace" or "boards"). */
export const onPhone = () => window.matchMedia("(max-width: 767px)").matches;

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
