import { describe, expect, it } from "vitest";
import { settingsPlace } from "./tabs";

describe("settings addresses", () => {
  it("sends links from before the tabs to the right one", () => {
    expect(settingsPlace(undefined, null, "icons").moveTo).toBe("/settings/library#icons");
    expect(settingsPlace(undefined, null, "counters").moveTo).toBe("/settings/library#counters");
    expect(settingsPlace(undefined, null, "github").moveTo).toBe("/settings/library#github");
    expect(settingsPlace(undefined, "packs", "").moveTo).toBe("/settings/library#packs");
    expect(settingsPlace(undefined, "network", "")).toEqual({ tab: "printers", anchor: "network" });
    expect(settingsPlace(undefined, "guide", "")).toEqual({ tab: "printers", anchor: "getting-started" });
    expect(settingsPlace(undefined, "printer", "")).toEqual({ tab: "printers", anchor: "getting-started" });
  });

  it("keeps a tab's own address, and ignores what it doesn't know", () => {
    expect(settingsPlace("library", null, "icons")).toEqual({ tab: "library", anchor: "icons" });
    expect(settingsPlace("backup", null, "main")).toEqual({ tab: "backup", anchor: undefined });
    expect(settingsPlace(undefined, null, "main")).toEqual({ tab: "printers", anchor: undefined });
    expect(settingsPlace("nope", null, "").moveTo).toBe("/settings");
  });
});
