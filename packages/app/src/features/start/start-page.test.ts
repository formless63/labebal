import { describe, expect, it } from "vitest";
import { startPath } from "./start-page";

const desktop = { phone: false, last: null };

describe("start page", () => {
  it("opens Print unless the team picked something else", () => {
    expect(startPath(desktop)).toBe("/print");
    expect(startPath({ ...desktop, startPage: "boards" })).toBe("/boards");
    expect(startPath({ ...desktop, startPage: "board:pack/1", boards: ["pack/1"] })).toBe("/boards/pack%2F1");
  });

  it("falls back to the list when the board was deleted, but not when the list is unknown", () => {
    expect(startPath({ ...desktop, startPage: "board:gone", boards: ["other"] })).toBe("/boards?all");
    expect(startPath({ ...desktop, startPage: "board:gone", boards: [] })).toBe("/boards?all");
    expect(startPath({ ...desktop, startPage: "board:gone" })).toBe("/boards/gone");
  });

  it("phones follow the team's choice first, then their own last pick", () => {
    expect(startPath({ phone: true, last: null })).toBe("/boards");
    expect(startPath({ phone: true, last: "quick" })).toBe("/boards");
    expect(startPath({ phone: true, last: "workspace" })).toBe("/print");
    expect(startPath({ phone: true, last: "workspace", startPage: "board:a", boards: ["a"] })).toBe("/boards/a");
  });
});
