import { describe, expect, it } from "vitest";
import { ColorSlots, PLAYER_COLORS, fitText, font, hudBoard } from "./hud.js";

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

describe("hudBoard", () => {
  const rows = ["amy", "bob", "zed"].map((name, i) => ({ name, value: String(30 - i), color: "#fff" }));
  const draw = (title: string, compact: boolean) => {
    const texts: { text: string; x: number; y: number }[] = [];
    const noop = () => {};
    const ctx = {
      save: noop, restore: noop, beginPath: noop, closePath: noop, moveTo: noop, arcTo: noop, arc: noop, fill: noop, stroke: noop,
      measureText: (t: string) => ({ width: t.length * 6 }),
      fillText: (text: string, x: number, y: number) => { texts.push({ text, x, y }); },
    } as unknown as CanvasRenderingContext2D;
    const h = hudBoard(ctx, 8, 40, 200, title, rows, compact);
    return { h, texts, rowYs: rows.map((r) => texts.find((t) => t.text === r.name)?.y) };
  };

  for (const [compact, rowH] of [[false, 24], [true, 20]] as const) {
    it(`keeps the title row with a title (compact: ${compact})`, () => {
      const { h, texts, rowYs } = draw("SCORE", compact);
      expect(h).toBe(26 + 3 * rowH + 5);
      expect(texts[0]).toEqual({ text: "SCORE", x: 20, y: 55 });
      expect(rowYs).toEqual([0, 1, 2].map((i) => 40 + 26 + rowH * (i + 0.5)));
    });

    it(`reserves no title row for an empty title (compact: ${compact})`, () => {
      const { h, texts, rowYs } = draw("", compact);
      expect(h).toBe(10 + 3 * rowH);
      expect(rowYs).toEqual([0, 1, 2].map((i) => 40 + 5 + rowH * (i + 0.5)));
      expect(texts.map((t) => t.text)).not.toContain("");
      expect(texts).toHaveLength(6);
    });
  }
});
