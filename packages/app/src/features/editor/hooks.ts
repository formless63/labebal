"use client";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { findParent } from "@labebal/core";
import { flushDocument, subscribeWrites, writeStatus } from "../labels/documents";
import { useLibrary, useLibraryActions } from "../labels/api";
import { templateToComponent } from "./library";
import { isTyping } from "./Canvas";
import { getGeo } from "./geometry";
import {
  copySelection,
  deleteSelection,
  duplicateSelection,
  nodeById,
  nudge,
  paste,
  selectFirstChild,
  selectParent,
  unwrapSelection,
  wrapSelection,
} from "./ops";
import { openShortcuts } from "./Shortcuts";
import { useEditor } from "./store";

/** Keyboard shortcuts (ignored while typing in a field). */
export function useEditorShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e.target) || e.defaultPrevented) return;
      // Leave keys alone while a menu / dialog has focus.
      if ((e.target as HTMLElement | null)?.closest?.("[role=menu],[role=dialog],[role=listbox]")) return;
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      const st = useEditor.getState();
      const t = st.template;
      if (!t) return;
      const handled = () => e.preventDefault();

      if (mod && (k === "0" || k === "=" || k === "+" || k === "-")) {
        handled();
        window.dispatchEvent(new CustomEvent("editor:zoom", { detail: k === "0" ? "fit" : k === "-" ? "out" : "in" }));
        return;
      }
      if (!mod && e.key === "?") return handled(), openShortcuts();
      if (mod && k === "z") return handled(), e.shiftKey ? st.redo() : st.undo();
      if (mod && k === "y") return handled(), st.redo();
      if (mod && k === "c") {
        if (copySelection()) handled();
        return;
      }
      if (mod && k === "x") {
        if (copySelection()) {
          handled();
          deleteSelection();
        }
        return;
      }
      if (mod && k === "v") {
        if (paste()) handled();
        return;
      }
      if (mod && k === "d") return handled(), duplicateSelection();
      if (mod && k === "g") {
        handled();
        if (e.shiftKey) unwrapSelection();
        else {
          const first = st.selection.find((id) => id !== t.root.id);
          const parent = first ? findParent(t.root, first) : null;
          if (!wrapSelection(parent?.layout === "free" ? "free" : "row")) toast.error("Select elements in the same group to group them.");
        }
        return;
      }
      if (mod && k === "a") {
        handled();
        const first = st.selection[0];
        const parent = first && first !== t.root.id ? findParent(t.root, first) : t.root;
        st.select((parent ?? t.root).children.map((c) => c.id));
        return;
      }
      if (k === "delete" || k === "backspace") return handled(), deleteSelection();
      if (k === "escape") return handled(), selectParent();
      if (k === "enter") {
        const n = st.selection[0] ? nodeById(t, st.selection[0]) : undefined;
        if (n?.type === "frame") return handled(), selectFirstChild();
        if (n) return handled(), window.dispatchEvent(new CustomEvent("editor:focus-content"));
        return;
      }
      if (k.startsWith("arrow") && st.selection.length) {
        handled();
        const dot = 1 / (getGeo()?.view.dpmm ?? 8);
        const step = e.shiftKey ? 1 : dot;
        const dx = k === "arrowleft" ? -step : k === "arrowright" ? step : 0;
        const dy = k === "arrowup" ? -step : k === "arrowdown" ? step : 0;
        nudge(dx, dy);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}

export type SaveStatus = "saved" | "pending" | "saving" | "error";

function editedDocument() {
  const { mode, template } = useEditor.getState();
  return mode.kind === "component" ? ["components", mode.id] as const : ["templates", template!.id] as const;
}

export function retryEdit() {
  const [kind, id] = editedDocument();
  void flushDocument(kind, id);
}

/** Capture each edit before the debounce window. The document queue owns
 * retries and survives leaving this editor. Keep the original revision even
 * if a library refresh arrives while this editor is open. */
export function useAutosave(): SaveStatus {
  const actions = useLibraryActions();
  const { data: lib } = useLibrary();
  const [kind, id] = editedDocument();
  const initial = useRef({ template: useEditor.getState().template!, component: lib?.components?.find((c) => c.id === id) });
  const status = () => writeStatus(kind, id);
  useEffect(() => {
    const unsubscribe = useEditor.subscribe((state, prev) => {
      const t = state.template;
      if (!t || !state.revision || state.revision === prev.revision || t.id !== initial.current.template.id) return;
      const base = initial.current;
      if (kind === "components" && base.component) {
        const component = templateToComponent(t, base.component);
        actions.saveComponent(component, { base: base.component });
        base.component = component;
      } else if (kind === "templates") {
        if (!state.committed) actions.saveTemplate(t, { base: base.template });
        base.template = t;
      }
    });
    const onUnload = (event: BeforeUnloadEvent) => {
      if (status() !== "saved") event.preventDefault();
    };
    window.addEventListener("beforeunload", onUnload);
    return () => {
      unsubscribe();
      window.removeEventListener("beforeunload", onUnload);
      if (status() === "pending") void flushDocument(kind, id);
    };
  }, [kind, id]);
  return useSyncExternalStore(subscribeWrites, status, () => "saved");
}
