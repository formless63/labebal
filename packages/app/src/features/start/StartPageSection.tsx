"use client";
/** Settings section (admins): what opens first for everyone. */
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "../../components/ui/select";
import { useBoards } from "../boards/api";
import { useLabelStore } from "../labels/store";
import { boardStart, startBoard } from "./start-page";

const PRINT = "print";

export function StartPageSection() {
  const startPage = useLabelStore((s) => s.settings.startPage);
  const set = useLabelStore((s) => s.setSettings);
  const { data: boards } = useBoards();
  const chosen = startBoard(startPage);
  const listed = boards?.some((b) => b.id === chosen);
  return (
    <Select value={startPage ?? PRINT} onValueChange={(v) => set({ startPage: v === PRINT ? undefined : v })}>
      <SelectTrigger className="w-full sm:w-72" aria-label="Start page" title="Without a choice here, phones open Boards.">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={PRINT}>Print</SelectItem>
        <SelectItem value="boards">Boards</SelectItem>
        {(!!boards?.length || chosen !== null) && (
          <SelectGroup>
            <SelectLabel>One board</SelectLabel>
            {boards?.map((b) => (
              <SelectItem key={b.id} value={boardStart(b.id)}>
                {b.name}
              </SelectItem>
            ))}
            {chosen !== null && !listed && <SelectItem value={boardStart(chosen)}>{boards ? "Deleted board (opens Boards)" : "Loading…"}</SelectItem>}
          </SelectGroup>
        )}
      </SelectContent>
    </Select>
  );
}
