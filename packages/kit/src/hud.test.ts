import { describe, expect, it } from "vitest";
import { ColorSlots, PLAYER_COLORS, fitText, font } from "./hud.js";

describe("ColorSlots", () => {
  it("gives everyone present a different color, and keeps it while they stay", () => {
    const c = new ColorSlots();
    const ids = PLAYER_COLORS.map((_, i) => `bot ${i}`);
    c.sync(ids);
    expect(new Set(ids.map((id) => c.of(id))).size).toBe(PLAYER_COLORS.length);
    const before = c.of("bot 3");
    c.sync(["bot 3", "zed", "amy"]);
    expect(c.of("bot 3")).toBe(before);
    expect(new Set(["bot 3", "zed", "amy"].map((id) => c.of(id))).size).toBe(3);
  });

  it("shares colors evenly when there are more players than colors", () => {
    const c = new ColorSlots(["a", "b"]);
    c.sync(["1", "2", "3", "4"]);
    expect(["1", "2", "3", "4"].map((id) => c.of(id)).sort()).toEqual(["a", "a", "b", "b"]);
    expect(["a", "b"]).toContain(c.of("unknown"));
  });
});

describe("text helpers", () => {
  it("cuts text to the width with an ellipsis", () => {
    const ctx = { measureText: (t: string) => ({ width: t.length * 10 }) } as unknown as CanvasRenderingContext2D;
    expect(fitText(ctx, "short", 60)).toBe("short");
    expect(fitText(ctx, "a long name", 60)).toBe("a lon…");
  });
  it("builds a font in the shared stack", () => {
    expect(font(16, 700)).toBe("700 16px Geist, system-ui, sans-serif");
  });
});
