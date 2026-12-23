import { describe, expect, it } from "vitest";
import { isPlayerName, playerNameFor, randomPlayerName, safePlayerName } from "./names.js";

describe("player names", () => {
  it("accepts only generated names", () => {
    expect(isPlayerName("Brave Otter")).toBe(true);
    expect(isPlayerName("brave otter")).toBe(false);
    expect(isPlayerName("anon")).toBe(false);
    expect(isPlayerName("Brave  Otter")).toBe(false);
    expect(isPlayerName("Brave Otter x")).toBe(false);
    expect(isPlayerName(null)).toBe(false);
  });

  it("replaces free text with a stable generated name", () => {
    const n = safePlayerName("<anything typed>", "conn-1");
    expect(isPlayerName(n)).toBe(true);
    expect(safePlayerName("whatever", "conn-1")).toBe(n);
    expect(safePlayerName("Lucky Gecko", "conn-1")).toBe("Lucky Gecko");
    expect(playerNameFor("a")).not.toBe(playerNameFor("b"));
  });

  it("random names are valid and fit the 16-char name slot", () => {
    for (let i = 0; i < 200; i++) {
      const n = randomPlayerName();
      expect(isPlayerName(n)).toBe(true);
      expect(n.length).toBeLessThanOrEqual(16);
    }
  });
});
