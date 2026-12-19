"use client";
/** Which view the label list shows (per browser: a phone may browse previews while a desktop keeps folders). */
import { create } from "zustand";
import { persist } from "zustand/middleware";

export type ListView = "folders" | "favourites" | "previews";

export const useListView = create<{ view: ListView; setView: (view: ListView) => void }>()(
  persist((set) => ({ view: "folders", setView: (view) => set({ view }) }), { name: "labebal:label-view" }),
);
