/**
 * Where the app's root address leads. The team's start page (`startPage` in
 * the shared settings): unset = Print, "boards", or "board:<id>".
 */
const BOARD = "board:";

export const boardStart = (id: string) => BOARD + id;

/** The board a start page names, or null. */
export const startBoard = (startPage: string | undefined) => (startPage?.startsWith(BOARD) ? startPage.slice(BOARD.length) : null);

export interface StartState {
  startPage?: string;
  /** Ids of the boards that exist; undefined when the list could not be read (offline). */
  boards?: string[];
  phone: boolean;
  /** This phone's last pick between Print ("workspace") and Boards. */
  last: string | null;
}

/** The team's choice goes first. Without one, phones open Boards unless they last used Print. */
export function startPath({ startPage, boards, phone, last }: StartState): string {
  const board = startBoard(startPage);
  if (board !== null) return !boards || boards.includes(board) ? `/boards/${encodeURIComponent(board)}` : "/boards?all";
  if (startPage === "boards") return "/boards";
  return phone && last !== "workspace" ? "/boards" : "/print";
}
