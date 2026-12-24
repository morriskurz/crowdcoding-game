import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Camera } from "@tcg/kit";
import type { Entity } from "@tcg/shared";
import { bombPips, bombTrail, drawBackground, drawEntity, drawOverlay, hudLayout, nameStyle, onSnapshot, playerColor, pressureTimer, reactorCharge, reactorReach, slideGuide, spectateTarget, spillRing, spillScale } from "./assets.js";
import { config } from "./config.js";
import { REACTOR_BOMB, REACTOR_CX, REACTOR_CY, REACTOR_ID, REVENGE_BOMB, ringOf, SHIELD_PICKUP, SPEED_PICKUP, SPILL_BOMB, WATER } from "./rules.js";

type Ents = Record<string, Entity>;

function ent(id: string, kind: string, data: Record<string, unknown>, x = 100, y = 100): Entity {
  return { id, kind, x, y, vx: 0, vy: 0, r: 14, data } as unknown as Entity;
}

function roundEnt(): Entity {
  return ent("round", "round", { phase: "play", round: 1, tiles: ".".repeat(config.cols * config.rows) });
}

function mockFx(time: number) {
  return {
    time,
    me: "",
    names: {},
    camera: { shake() {}, viewW: 800, viewH: 1000, zoom: 1, worldToScreen: (x: number, y: number) => ({ x, y }) },
    particles: { emit: vi.fn() },
    sfx: { play: vi.fn() },
  } as any;
}

function mockCtx() {
  const fills: number[][] = [];
  const ctx: any = new Proxy({}, {
    get(_t, prop) {
      if (prop === "fillRect") return (...a: number[]) => { fills.push(a); };
      if (prop === "measureText") return () => ({ width: 50 });
      return () => undefined;
    },
    set() { return true; },
  });
  return { ctx, fills };
}

/** prev/next maps where `n` victims die to killer `k` whose chain is `chain`. */
function scenario(n: number, chain: number): { prev: Ents; next: Ents } {
  const prev: Ents = { round: roundEnt(), k: ent("k", "player", { deaths: 0, chain, ko: 0 }, 300, 300) };
  const next: Ents = { round: roundEnt(), k: ent("k", "player", { deaths: 0, chain, ko: n }, 300, 300) };
  for (let i = 0; i < n; i++) {
    const id = `v${i}`;
    prev[id] = ent(id, "player", { deaths: 0, killer: "", ko: 0 }, 100 + i * 10, 100);
    next[id] = ent(id, "player", { deaths: 1, killer: "k", ko: 0 }, 100 + i * 10, 100);
  }
  return { prev, next };
}

const fullFlash = (fills: number[][]) => fills.some((a) => a[0] === 0 && a[1] === 0 && a[2] === 800 && a[3] === 1000);

/** Records every text with its place, font, fill and alpha. */
function badgeCtx() {
  const texts: { s: string; x: number; y: number; font: string; style: string; alpha: number }[] = [];
  const ctx: any = new Proxy({} as Record<string, unknown>, {
    get(t, prop) {
      if (prop === "fillText") return (s: string, x: number, y: number) => {
        texts.push({ s, x, y, font: String(t.font), style: String(t.fillStyle), alpha: Number(t.globalAlpha) });
      };
      if (prop === "measureText") return () => ({ width: 50 });
      return () => undefined;
    },
  });
  return { ctx, texts };
}

describe("chain badge", () => {
  const later = () => ent("round", "round", { phase: "play", round: 2 });
  /** Player "a" finishes chain number `seq` of `chain` bombs that started on cell (cx, cy). */
  function finish(time: number, chain: number, cx: number, cy: number, seq = 1, round = roundEnt()) {
    const a = (chainSeq: number) => ent("a", "player", { chainSeq, chain, chainCx: cx, chainCy: cy }, 300, 300);
    onSnapshot({ round: roundEnt(), a: a(seq - 1) }, { round, a: a(seq) }, mockFx(time));
  }
  /** The big numbers on screen at `time`. */
  function badges(time: number) {
    const c = badgeCtx();
    drawOverlay(c.ctx, mockFx(time));
    return c.texts.filter((t) => t.font.includes("32px"));
  }

  it("shows the count in white on the centre of the first bomb's cell for 3 s, without moving", () => {
    finish(7000, 4, 6, 3);
    const at = { s: "4", x: 6.5 * config.cell, y: 3.5 * config.cell, style: "#ffffff" };
    expect(badges(7000)).toEqual([expect.objectContaining({ ...at, alpha: 1 })]);
    expect(badges(7002.5)).toEqual([expect.objectContaining({ ...at, alpha: 1 })]);
    const fading = badges(7002.9);
    expect(fading).toEqual([expect.objectContaining(at)]);
    expect(fading[0].alpha).toBeLessThan(0.5);
    expect(badges(7003.1)).toHaveLength(0);
  });

  it("replaces the number of the same cell and restarts its time, and keeps other cells", () => {
    finish(7100, 4, 6, 3);
    finish(7102, 8, 6, 3, 2);
    finish(7102, 2, 1, 1, 3);
    expect(badges(7104).map((t) => t.s)).toEqual(["8", "2"]);
    expect(badges(7105.1)).toHaveLength(0);
  });

  it("shows no number for a lone bomb, only for a chain of 2 or more", () => {
    finish(7150, 1, 6, 3);
    expect(badges(7150)).toHaveLength(0);
    finish(7151, 2, 6, 3, 2);
    expect(badges(7151).map((t) => t.s)).toEqual(["2"]);
    finish(7152, 1, 6, 3, 3); // a lone bomb on that cell leaves no old number behind
    expect(badges(7152)).toHaveLength(0);
  });

  it("shows none without an origin, across a round reset, or when no chain finished", () => {
    finish(7200, 4, -1, -1);
    finish(7200, 4, 6, 3, 1, later());
    const a = ent("a", "player", { chainSeq: 2, chain: 4, chainCx: 6, chainCy: 3 });
    onSnapshot({ round: roundEnt(), a }, { round: roundEnt(), a }, mockFx(7200));
    expect(badges(7200)).toHaveLength(0);
  });

  it("shows no number for a single bomb", () => {
    finish(7250, 1, 6, 3);
    expect(badges(7250)).toHaveLength(0);
  });

  it("clears the numbers when the next round starts", () => {
    finish(7300, 4, 6, 3);
    expect(badges(7300)).toHaveLength(1);
    onSnapshot({ round: ent("round", "round", { phase: "results", round: 1 }) }, { round: later() }, mockFx(7301));
    expect(badges(7301)).toHaveLength(0);
  });
});

describe("removed chain visuals", () => {
  it("draws no expanding ring around a fresh bomb and no crown", () => {
    const styles: string[] = [];
    const radii: number[] = [];
    const ctx: any = new Proxy({} as Record<string, unknown>, {
      get(_t, prop) {
        if (prop === "arc") return (_x: number, _y: number, r: number) => { radii.push(r); };
        if (prop === "createRadialGradient") return () => ({ addColorStop() {} });
        return () => undefined;
      },
      set(t, prop, v) { t[String(prop)] = v; styles.push(String(v)); return true; },
    });
    vi.stubGlobal("document", { createElement: () => ({ width: 0, height: 0, getContext: () => ctx }) });
    drawEntity(ctx, ent("b", "bomb", { owner: "a", fuse: config.fuseTicks - 15, fuseMax: config.fuseTicks }), mockFx(1));
    expect(styles).not.toContain("#ff7a1a");
    expect(Math.max(...radii)).toBeLessThan(config.cell);
    drawEntity(ctx, ent("a", "player", { crown: 75 }), mockFx(1));
    expect(styles).not.toContain("#ffd23a");
    vi.unstubAllGlobals();
  });
});

describe("chain KO effects", () => {
  it("adds no gold sparkles, CHAIN KO! or chain-count popup to a chain knockout", () => {
    const fx = mockFx(10);
    const { prev, next } = scenario(1, 6);
    Object.assign(prev.k.data, { chainSeq: 0 });
    Object.assign(next.k.data, { chainSeq: 1, chainCx: 4, chainCy: 5 });
    onSnapshot(prev, next, fx);
    const emits: any[] = fx.particles.emit.mock.calls.map(([o]: any[]) => o);
    expect(emits.map((o) => o.color)).toEqual([playerColor("v0")]); // only the victim's own burst
    const texts = badgeCtx();
    drawOverlay(texts.ctx, fx);
    const all = texts.texts.map((t) => t.s);
    expect(all).toContain("+1 player");
    expect(all).toContain("6");
    expect(all.join("|")).not.toMatch(/CHAIN KO|\d chain/);
  });

  it("flashes the whole screen briefly after 5 chained KOs in one snapshot", () => {
    const fx = mockFx(100);
    const { prev, next } = scenario(5, 3);
    onSnapshot(prev, next, fx);
    const early = mockCtx();
    drawOverlay(early.ctx, mockFx(100.1));
    expect(fullFlash(early.fills)).toBe(true);
    const late = mockCtx();
    drawOverlay(late.ctx, mockFx(100.4));
    expect(fullFlash(late.fills)).toBe(false);
  });

  it("does not flash with only 4 chained KOs", () => {
    const fx = mockFx(200);
    const { prev, next } = scenario(4, 3);
    onSnapshot(prev, next, fx);
    const c = mockCtx();
    drawOverlay(c.ctx, mockFx(200.1));
    expect(fullFlash(c.fills)).toBe(false);
  });
});

describe("score fountain", () => {
  /** Fountain emits after player "a" goes from score `from` to `to`, seen by a spectator. */
  function fountain(from: number, to: number): any[] {
    const fx = mockFx(300);
    onSnapshot(
      { round: roundEnt(), a: ent("a", "player", { score: from }, 220, 180) },
      { round: roundEnt(), a: ent("a", "player", { score: to }, 220, 180) },
      fx,
    );
    return fx.particles.emit.mock.calls.map(([o]: any[]) => o).filter((o: any) => o.gravity === config.scoreBurstGravity);
  }
  const total = (emits: any[]) => emits.reduce((s, o) => s + o.count, 0);

  it("bursts upward from the scorer in its colour plus gold, for spectators too", () => {
    const emits = fountain(0, 1);
    expect(total(emits)).toBe(config.scoreBurstCount);
    expect(emits.map((o) => o.color).sort()).toEqual([playerColor("a"), "#ffd54a"].sort());
    for (const o of emits) expect(o).toMatchObject({ x: 220, y: 180, angle: -Math.PI / 2 });
  });

  it("grows with the points gained, up to the cap", () => {
    expect(total(fountain(0, 3))).toBeGreaterThan(total(fountain(0, 1)));
    expect(total(fountain(0, 50))).toBe(config.scoreBurstMaxCount);
  });

  it("stays quiet when the score is unchanged or reset, but not when it rises", () => {
    expect(fountain(4, 4)).toHaveLength(0);
    expect(fountain(4, 0)).toHaveLength(0);
    expect(fountain(4, 5)).not.toHaveLength(0);
  });
});

describe("speed pickup", () => {
  const CYAN = "#35e0ff";
  const pickup = (type: string) => ent("k1", "pickup", { type, cx: 2, cy: 2 });

  /** Records texts and stroke colours, and gives gradients so players can be drawn. */
  function recCtx() {
    const texts: string[] = [];
    const strokes: string[] = [];
    const state: Record<string, unknown> = {};
    const ctx: any = new Proxy(state, {
      get(t, prop) {
        if (prop === "fillText") return (s: string) => { texts.push(s); };
        if (prop === "stroke") return () => { strokes.push(String(t.strokeStyle)); };
        if (prop === "measureText") return () => ({ width: 50 });
        if (prop === "createRadialGradient") return () => ({ addColorStop() {} });
        return () => undefined;
      },
    });
    return { ctx, texts, strokes };
  }

  /** Popups on screen and the fx mock after "a" (the local player) took a pickup of this type. */
  function collect(type: string, boost: number, time: number, me = "a") {
    const fx = mockFx(time);
    fx.me = me;
    onSnapshot(
      { round: roundEnt(), a: ent("a", "player", { boost: 0 }), k1: pickup(type) },
      { round: roundEnt(), a: ent("a", "player", { boost }) },
      fx,
    );
    const c = recCtx();
    drawOverlay(c.ctx, fx);
    return { fx, texts: c.texts };
  }

  beforeEach(() => {
    // drawGlow caches its sprite on an offscreen canvas, which node does not have.
    vi.stubGlobal("document", { createElement: () => ({ width: 0, height: 0, getContext: () => recCtx().ctx }) });
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it("draws the pickup in cyan, and leaves the blast pickup as it was", () => {
    const speed = recCtx();
    drawEntity(speed.ctx, pickup(SPEED_PICKUP), mockFx(1));
    expect(speed.strokes).toContain(CYAN);
    const blast = recCtx();
    drawEntity(blast.ctx, pickup("blast+1"), mockFx(1));
    expect(blast.strokes).toEqual(["#ffcf5a"]);
    expect(blast.texts).toEqual(["+1"]);
  });

  it("draws an aura and streaks on a boosted living player only", () => {
    const strokes = (data: Record<string, unknown>, time: number, vx = 0) => {
      const c = recCtx();
      drawEntity(c.ctx, { ...ent("a", "player", data), vx }, mockFx(time));
      return c.strokes.filter((s) => s === CYAN).length;
    };
    expect(strokes({ boost: 60 }, 1)).toBe(1);
    expect(strokes({ boost: 60 }, 1, 6.5)).toBeGreaterThan(1);
    expect(strokes({ boost: 0 }, 1, 6.5)).toBe(0);
    expect(strokes({ boost: 60, dead: true }, 1, 6.5)).toBe(0);
    // Last second: on at one moment, off at another.
    expect(strokes({ boost: 10 }, Math.PI / 48)).toBe(1);
    expect(strokes({ boost: 10 }, Math.PI / 16)).toBe(0);
  });

  it("bursts cyan where a speed pickup appears", () => {
    const fx = mockFx(400);
    onSnapshot({ round: roundEnt() }, { round: roundEnt(), k1: pickup(SPEED_PICKUP) }, fx);
    expect(fx.particles.emit).toHaveBeenCalledTimes(1);
    expect(fx.particles.emit.mock.calls[0][0]).toMatchObject({ x: 100, y: 100, color: CYAN });
  });

  it("tells the local collector SPEED +30%, not BLAST +1, and counts the boost down", () => {
    const { fx, texts } = collect(SPEED_PICKUP, 63, 500);
    expect(fx.sfx.play).toHaveBeenCalledWith("pickup");
    expect(fx.particles.emit.mock.calls.map(([o]: any[]) => o.color)).toEqual([CYAN]);
    expect(texts).toContain("SPEED +30%");
    expect(texts).toContain("SPEED 4.2s");
    expect(texts).not.toContain("BLAST +1");
  });

  it("still says BLAST +1 for the blast pickup", () => {
    const { fx, texts } = collect("blast+1", 0, 600);
    expect(fx.sfx.play).toHaveBeenCalledWith("pickup");
    expect(texts).toContain("BLAST +1");
    expect(texts).not.toContain("SPEED +30%");
  });

  it("shows no popup when someone else collects it or the round reset removed it", () => {
    const other = collect(SPEED_PICKUP, 90, 700, "z");
    expect(other.fx.particles.emit).toHaveBeenCalledTimes(1);
    expect(other.fx.sfx.play).not.toHaveBeenCalled();
    expect(other.texts).not.toContain("SPEED +30%");
    const reset = collect(SPEED_PICKUP, 0, 800);
    expect(reset.fx.particles.emit).not.toHaveBeenCalled();
    expect(reset.texts).not.toContain("SPEED +30%");
  });
});

describe("shield", () => {
  const MINT = "#7dffc4";
  const pickup = (ttl: number = config.shieldTicks) => ent("s1", "pickup", { type: SHIELD_PICKUP, cx: 2, cy: 2, ttl });

  /** Records texts, stroke colours, stroked arcs and the lowest opacity anything was drawn with. */
  function recCtx() {
    const texts: string[] = [];
    const strokes: string[] = [];
    const rings: { style: string; r: number }[] = [];
    let r = 0, low = 1;
    const ctx: any = new Proxy({ globalAlpha: 1 } as Record<string, unknown>, {
      get(t, prop) {
        if (prop === "globalAlpha") return t.globalAlpha;
        if (prop === "beginPath") return () => { r = 0; };
        if (prop === "arc") return (_x: number, _y: number, rr: number) => { r = rr; };
        if (prop === "fill") return () => { low = Math.min(low, Number(t.globalAlpha)); };
        if (prop === "stroke") return () => { strokes.push(String(t.strokeStyle)); if (r) rings.push({ style: String(t.strokeStyle), r }); };
        if (prop === "fillText") return (s: string) => { texts.push(s); };
        if (prop === "measureText") return () => ({ width: 50 });
        if (prop === "createRadialGradient") return () => ({ addColorStop() {} });
        return () => undefined;
      },
    });
    return { ctx, texts, strokes, rings, low: () => low };
  }
  const draw = (e: Entity, time = 1) => {
    const c = recCtx();
    drawEntity(c.ctx, e, mockFx(time));
    return c;
  };
  const overlay = (time: number) => {
    const c = recCtx();
    drawOverlay(c.ctx, mockFx(time));
    return c;
  };
  /** "a" (local) and "b" both stand on a shield that is gone in the next snapshot. */
  function vanish(a: [boolean, boolean], b: [boolean, boolean], ttl: number, time: number, round: Record<string, unknown> = {}) {
    const fx = mockFx(time);
    fx.me = "a";
    const r1 = roundEnt();
    Object.assign(r1.data as object, round);
    onSnapshot(
      { round: roundEnt(), a: ent("a", "player", { shield: a[0] }), b: ent("b", "player", { shield: b[0] }), s1: pickup(ttl) },
      { round: r1, a: ent("a", "player", { shield: a[1] }), b: ent("b", "player", { shield: b[1] }) },
      fx,
    );
    const texts = overlay(time).texts;
    onSnapshot(null, { round: roundEnt() }, fx);
    return { fx, bursts: fx.particles.emit.mock.calls.map(([o]: any[]) => ({ color: o.color, count: o.count })), popups: texts.filter((s) => /BLAST|SPEED|SHIELD/.test(s)) };
  }

  beforeEach(() => {
    vi.stubGlobal("document", { createElement: () => ({ width: 0, height: 0, getContext: () => recCtx().ctx }) });
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it("draws the pickup in mint, without a text, unlike the other pickups", () => {
    const shield = draw(pickup());
    expect(shield.strokes).toContain(MINT);
    expect(shield.texts).toEqual([]);
    for (const type of [SPEED_PICKUP, "blast+1"]) expect(draw(ent("k", "pickup", { type })).strokes).not.toContain(MINT);
  });

  it("blinks in its last 3 s only, at most 3 times a second", () => {
    const lows = (ttl: number) => Array.from({ length: 60 }, (_, i) => draw(pickup(ttl), 10 + i / 60).low());
    expect(Math.min(...lows(150))).toBe(1);
    expect(Math.min(...lows(45))).toBe(1);
    const late = lows(20);
    expect(Math.min(...late)).toBeLessThan(0.4);
    expect(Math.max(...late)).toBeGreaterThan(0.95);
    const dips = late.filter((v, i) => v < 0.6 && late[(i + 59) % 60] >= 0.6).length;
    expect(dips).toBeGreaterThanOrEqual(1);
    expect(dips).toBeLessThanOrEqual(3);
  });

  it("puts a bubble around a living carrier only, outside the leader's ring, and lifts pips and name over it", () => {
    const bubble = (data: Record<string, unknown>) => draw(ent("a", "player", data)).rings.filter((k) => k.style === MINT).map((k) => k.r);
    expect(bubble({ shield: true })).toHaveLength(1);
    expect(bubble({ shield: false })).toEqual([]);
    expect(bubble({ shield: true, dead: true, respawn: 20 })).toEqual([]);
    expect(bubble({ shield: true, dead: true, drowned: true })).toEqual([]);
    const lead = draw(ent("a", "player", { shield: true, lead: true }));
    const red = Math.max(...lead.rings.filter((k) => k.style === "#ff2d2d").slice(1).map((k) => k.r));
    expect(lead.rings.find((k) => k.style === MINT)!.r).toBeGreaterThan(red + 3);
    const dy = (data: Record<string, unknown>) => nameStyle(ent("a", "player", data), "a", mockFx(1)).dy!;
    expect(dy({ shield: true })).toBeLessThan(dy({}));
    expect(dy({ shield: true, lead: true })).toBeLessThan(dy({ lead: true }));
  });

  it("bursts mint where it is collected, with the sound for the collector only and no text", () => {
    const mine = vanish([false, true], [false, false], 90, 9000);
    expect(mine.bursts.map((k: any) => k.color)).toEqual([MINT]);
    expect(mine.fx.sfx.play.mock.calls).toEqual([["pickup"]]);
    expect(mine.popups).toEqual([]);
    const other = vanish([true, true], [false, true], 90, 9010);
    expect(other.bursts.map((k: any) => k.color)).toEqual([MINT]);
    expect(other.fx.sfx.play).not.toHaveBeenCalled();
    expect(other.popups).toEqual([]);
  });

  it("only puffs when it runs out, also under a player who already carries one, and not on a round reset", () => {
    const gone = vanish([true, true], [false, false], 1, 9020);
    expect(gone.bursts).toHaveLength(1);
    expect(gone.bursts[0].color).not.toBe(MINT);
    expect(gone.bursts[0].count).toBeLessThan(8);
    expect(gone.fx.sfx.play).not.toHaveBeenCalled();
    expect(gone.popups).toEqual([]);
    expect(vanish([false, false], [false, false], 1, 9030, { round: 2 }).bursts).toEqual([]);
  });

  it("shatters once when shieldSeq rises, from where the player is drawn, and not on the first snapshot", () => {
    const at = (seq: number, shield = false) => ({ round: roundEnt(), a: ent("a", "player", { shield, shieldSeq: seq }) });
    const rings = (time: number) => overlay(time).rings.filter((k) => k.style === MINT).map((k) => k.r);
    const first = mockFx(9100);
    onSnapshot(null, at(3), first);
    draw(at(3).a, 9100);
    expect(rings(9100.1)).toEqual([]);

    const fx = mockFx(9101);
    fx.me = "a";
    onSnapshot(at(3, true), at(4), fx);
    expect(fx.sfx.play).toHaveBeenCalledTimes(1);
    draw(at(3, true).a, 9101.05); // entities lag: the bubble is still whole
    expect(rings(9101.05)).toEqual([]);
    draw(at(4).a, 9101.1);
    const early = rings(9101.15), late = rings(9101.4);
    expect(early).toHaveLength(1);
    expect(late[0]).toBeGreaterThan(early[0]);
    expect(rings(9101.8)).toEqual([]);

    const again = mockFx(9102);
    onSnapshot(at(4), at(4), again);
    draw(at(4).a, 9102);
    expect(rings(9102.1)).toEqual([]);
    expect(again.sfx.play).not.toHaveBeenCalled();
  });

  it("is quieter when someone else's shield breaks", () => {
    const fx = mockFx(9200);
    fx.me = "z";
    const at = (seq: number) => ({ round: roundEnt(), z: ent("z", "player", {}), a: ent("a", "player", { shieldSeq: seq }) });
    onSnapshot(at(0), at(1), fx);
    expect(fx.sfx.play).toHaveBeenCalledTimes(1);
    expect(fx.sfx.play.mock.calls[0][1].volume).toBeLessThan(0.5);
  });
});

describe("bomb pips", () => {
  const T = config.extraBombTicks;

  it("splits held bombs into ready and out", () => {
    expect(bombPips(1, 0, 0)).toEqual({ ready: 1, out: 0, charge: null });
    expect(bombPips(1, 1, 0)).toEqual({ ready: 0, out: 1, charge: null });
    expect(bombPips(2, 1, 0)).toEqual({ ready: 1, out: 1, charge: null });
    expect(bombPips(2, 2, 0)).toEqual({ ready: 0, out: 2, charge: null });
  });

  it("never goes negative with more live bombs than held", () => {
    expect(bombPips(1, 3, 0)).toEqual({ ready: 0, out: 1, charge: null });
  });

  it("charges from 0 to 1 while a bomb is being earned, never at the max", () => {
    expect(bombPips(1, 0, T).charge).toBe(0);
    expect(bombPips(1, 0, T / 4).charge).toBeCloseTo(0.75);
    expect(bombPips(config.maxBombsHeld, 0, T / 2).charge).toBeNull();
  });

  /** Arcs of pip size drawn for player "a", as [ready discs, hollow rings]. */
  function drawn(data: Record<string, unknown>): { filled: number; rings: number } {
    const out = { filled: 0, rings: 0 };
    const state: Record<string, unknown> = {};
    let r = 0;
    const ctx: any = new Proxy(state, {
      get(t, prop) {
        if (prop === "arc") return (_x: number, _y: number, rr: number) => { r = rr; };
        if (prop === "fill") return () => { if (r === 4.2 && t.fillStyle === "#0b0e14") out.filled++; };
        if (prop === "stroke") return () => { if (r === 4.2 && t.globalAlpha === 0.5) out.rings++; };
        if (prop === "createRadialGradient") return () => ({ addColorStop() {} });
        return () => undefined;
      },
    });
    drawEntity(ctx, ent("a", "player", data), mockFx(1));
    return out;
  }

  it("draws pips from the live bombs of the last snapshot, and none on a ghost", () => {
    vi.stubGlobal("document", { createElement: () => ({ width: 0, height: 0, getContext: () => mockGlow() }) });
    const a = ent("a", "player", { bombs: 2 });
    const bomb = (id: string, owner: string) => ent(id, "bomb", { owner });
    onSnapshot(null, { round: roundEnt(), a, b1: bomb("b1", "a"), b2: bomb("b2", "z") }, mockFx(900));
    expect(drawn({ bombs: 2 })).toEqual({ filled: 1, rings: 1 });
    expect(drawn({ bombs: 2, dead: true })).toEqual({ filled: 0, rings: 0 });
    onSnapshot(null, { round: roundEnt(), a }, mockFx(901));
    expect(drawn({ bombs: 2 })).toEqual({ filled: 2, rings: 0 });
    vi.unstubAllGlobals();
  });
  const mockGlow = () => new Proxy({}, {
    get: (_t, prop) => (prop === "createRadialGradient" ? () => ({ addColorStop() {} }) : () => undefined),
    set: () => true,
  });

  it("lifts the name above the pips, and higher over the leader ring", () => {
    const dy = (data: Record<string, unknown>) => nameStyle(ent("a", "player", data), "a", mockFx(1)).dy ?? 0;
    expect(dy({})).toBeLessThan(-2 * 4.2);
    expect(dy({ lead: true })).toBeLessThan(dy({}) - 8);
    expect(dy({ crown: 75 })).toBe(dy({})); // the crown is gone, so is its room
    expect(dy({ dead: true })).toBe(-2);
  });

  it("pops up +1 BOMB only when a known player earns one in the same round", () => {
    const texts = (prev: Ents, next: Ents, time: number): string[] => {
      const fx = mockFx(time);
      onSnapshot(prev, next, fx);
      const seen: string[] = [];
      const ctx: any = new Proxy({}, {
        get(_t, prop) {
          if (prop === "fillText") return (s: string) => { seen.push(s); };
          if (prop === "measureText") return () => ({ width: 50 });
          return () => undefined;
        },
        set() { return true; },
      });
      drawOverlay(ctx, fx);
      return seen;
    };
    const a = (bombs: number) => ent("a", "player", { bombs });
    const later = ent("round", "round", { phase: "play", round: 2 });
    expect(texts({ round: roundEnt(), a: a(1) }, { round: roundEnt(), a: a(2) }, 1000)).toContain("+1 BOMB");
    expect(texts({ round: roundEnt(), a: a(2) }, { round: roundEnt(), a: a(2) }, 1010)).not.toContain("+1 BOMB");
    expect(texts({ round: roundEnt() }, { round: roundEnt(), a: a(2) }, 1020)).not.toContain("+1 BOMB");
    expect(texts({ round: roundEnt(), a: a(1) }, { round: later, a: a(2) }, 1030)).not.toContain("+1 BOMB");
  });
});

describe("popups where a lot happens at once", () => {
  /** "+N KO" popups on screen after knockouts at the given times, all at (or `dx`, `dy` apart from) the same spot. */
  function shown(times: number[], at: number, dx = 0, dy = 0, y = 300, zoom = 1): string[] {
    const texts: string[] = [];
    const zoomed = (time: number) => { const fx = mockFx(time); fx.camera.zoom = zoom; return fx; };
    const ctx: any = new Proxy({} as Record<string, unknown>, {
      get(t, prop) {
        if (prop === "fillText") return (s: string) => { if (/^\+\d+ KO$/.test(s) && t.fillStyle === "#ffd54a") texts.push(s); };
        if (prop === "measureText") return () => ({ width: 50 });
        return () => undefined;
      },
    });
    // A new round clears what earlier tests left.
    const round = (phase: string) => ent("round", "round", { phase, round: 1, ticksLeft: 900 });
    onSnapshot({ round: round("results") }, { round: round("play") }, mockFx(times[0]));
    times.forEach((t, i) => {
      const id = `c${i}`;
      onSnapshot({ [id]: ent(id, "player", { ko: 0 }, 300 + i * dx, y + i * dy) }, { [id]: ent(id, "player", { ko: i + 1 }, 300 + i * dx, y + i * dy) }, mockFx(t));
      drawOverlay(ctx, zoomed(t));
    });
    texts.length = 0;
    drawOverlay(ctx, zoomed(at));
    return texts.sort();
  }

  it("lets a new popup replace an older one it would cover, and keeps those further away", () => {
    expect(shown([5000, 5000.2], 5000.3)).toEqual(["+2 KO"]);
    expect(shown([5010, 5010.2], 5010.3, 120)).toEqual(["+1 KO", "+2 KO"]);
  });

  it("keeps one text per spot, the newest, also when both come at the same moment", () => {
    expect(shown([5015, 5015], 5015.1)).toEqual(["+2 KO"]);
    expect(shown([5016, 5016], 5016.1, 1.4 * config.cell)).toEqual(["+2 KO"]);
    expect(shown([5017, 5017], 5017.1, 3 * config.cell)).toEqual(["+1 KO", "+2 KO"]);
  });

  it("never stacks a crowd of popups into a tower", () => {
    expect(shown(Array.from({ length: 15 }, () => 5020), 5020.1)).toEqual(["+15 KO"]);
    expect(shown([5030], 5030.1)).toHaveLength(1);
  });

  // Froze the stream on 2026-12-24: rounding put a popup back under the same neighbour forever.
  it("always finishes placing popups, whatever the rounding of their positions", () => {
    for (let i = 0; i < 1500; i++) {
      const t = 5040 + i * 3.37; // near the top edge and zoomed out, as on the stream: that is where the rounding shows
      expect(shown([t, t, t], t + 0.007 * (i % 90), 0, -(i % 97) * 0.21, (i % 31) - 10, 0.7115384615384616).length).toBeGreaterThan(0);
    }
  });
});

describe("HUD layout", () => {
  const SCREENS = [[390, 844], [360, 640], [800, 600], [1024, 768], [1280, 720], [1920, 1080], [844, 390], [853, 480], [688, 387], [768, 1024], [600, 600]];
  type Box = { x: number; y: number; w: number; h: number };

  /** One frame with a real camera following a corner player: the arena on screen, the HUD's panels and its texts. */
  function frame(W: number, H: number, over: Record<string, unknown> = {}, me = "p1") {
    const boxes: Box[] = [], texts: { s: string; x: number }[] = [];
    let pts: number[][] = [];
    const t: Record<string, unknown> = {};
    const ctx: any = new Proxy(t, {
      get(_t, prop) {
        if (prop === "beginPath") return () => { pts = []; };
        if (prop === "moveTo") return (x: number, y: number) => { pts.push([x, y]); };
        if (prop === "arcTo") return (x: number, y: number, x2: number, y2: number) => { pts.push([x, y], [x2, y2]); };
        if (prop === "fill") return () => {
          if (!String(t.fillStyle).startsWith("rgba(13,14,18,")) return; // the kit's panel colour
          const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
          boxes.push({ x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) });
        };
        if (prop === "fillText") return (s: string, x: number) => { texts.push({ s, x }); };
        if (prop === "measureText") return (s: string) => ({ width: s.length * Number(/(\d+)px/.exec(String(t.font))?.[1]) * 0.6 });
        if (prop === "createRadialGradient" || prop === "createLinearGradient") return () => ({ addColorStop() {} });
        return () => undefined;
      },
    });
    vi.stubGlobal("document", { createElement: () => ({ width: 0, height: 0, getContext: () => ctx }) });
    const fx = mockFx(100);
    const camera = new Camera().resize(W, H);
    Object.assign(fx, { camera, me, names: Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map((i) => [`p${i}`, `Player number ${i}`])) });
    const round = roundEnt();
    Object.assign(round.data as object, { ticksLeft: 900, sunk: 0, sinkIn: 300, ...over });
    const players = [1, 2, 3, 4, 5, 6, 7].map((i) => [`p${i}`, ent(`p${i}`, "player", { score: 100 - i })]);
    onSnapshot(null, { round, ...Object.fromEntries(players) }, fx);
    drawBackground(ctx, fx); // sets the zoom and bounds the camera uses from the next frame on
    camera.follow(60, 60, true).update(0.016);
    boxes.length = texts.length = 0;
    drawOverlay(ctx, fx);
    vi.unstubAllGlobals();
    const a = camera.worldToScreen(0, 0), b = camera.worldToScreen(config.cols * config.cell, config.rows * config.cell);
    return { arena: { x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y }, boxes, texts };
  }
  const hit = (a: Box, b: Box) => a.x < b.x + b.w - 0.01 && b.x < a.x + a.w - 0.01 && a.y < b.y + b.h - 0.01 && b.y < a.y + a.h - 0.01;

  it("keeps the whole arena on screen and the timer, scoreboard and sink line off it and off each other", () => {
    for (const [W, H] of SCREENS) for (const sinkIn of [300, 45]) {
      const { arena, boxes, texts } = frame(W, H, { sinkIn });
      const where = `${W}x${H}`;
      const l = hudLayout(W, H);
      expect(texts.map((t) => t.s), where).toContain("SCORE");
      for (const k of ["x", "y", "w", "h"] as const) expect(arena[k], where).toBeCloseTo(l.arena[k], 3);
      expect(boxes.length, where).toBeGreaterThanOrEqual(3);
      expect(boxes[0].h, where).toBeCloseTo(53, 0); // the timer
      for (const b of [arena, ...boxes]) {
        expect(b.x, where).toBeGreaterThanOrEqual(0);
        expect(b.y, where).toBeGreaterThanOrEqual(0);
        expect(b.x + b.w, where).toBeLessThanOrEqual(W);
        expect(b.y + b.h, where).toBeLessThanOrEqual(H);
      }
      boxes.forEach((b, i) => {
        expect(hit(b, arena), `${where} panel ${i} over the arena`).toBe(false);
        for (const o of boxes.slice(i + 1)) expect(hit(b, o), `${where} panel ${i} over another`).toBe(false);
      });
    }
  });

  it("uses the mode with the larger arena and stays clear of the host's status line and Watch button", () => {
    const mode = (W: number, H: number) => hudLayout(W, H).mode;
    expect([mode(390, 844), mode(360, 640), mode(768, 1024)]).toEqual(["stack", "stack", "stack"]);
    expect([mode(800, 600), mode(1024, 768), mode(1280, 720), mode(844, 390)]).toEqual(["column", "column", "column", "column"]);
    expect(hudLayout(390, 844).timer.y).toBe(62);
    expect(hudLayout(800, 600).timer.y).toBe(30); // the status line's text ends at y 24
    expect(hudLayout(2560, 1080).timer.y).toBe(8); // the column is far right of it
  });

  it("always shows the local player's own row, with the rank when it is further down", () => {
    const rows = (W: number, H: number, me: string) => frame(W, H, {}, me).texts.map((t) => /^(?:\d\. )?Pla/.exec(t.s) && t.s).filter(Boolean) as string[];
    expect(rows(1280, 720, "p7")).toHaveLength(5);
    expect(rows(1280, 720, "p7")[4]).toMatch(/^7\. Pla/);
    expect(rows(1280, 720, "p5").join()).not.toMatch(/\d\. /);
    expect(rows(390, 844, "p4")).toHaveLength(3);
    expect(rows(390, 844, "p4")[2]).toMatch(/^4\. Pla/);
    expect(rows(390, 844, "p3").join()).not.toMatch(/\d\. /);
    expect(rows(390, 844, "").join()).not.toMatch(/\d\. /); // spectators
  });
});

describe("wide screens", () => {
  const wideFx = (time: number) => {
    const fx = mockFx(time);
    const zoom = 464 / (config.rows * config.cell);
    Object.assign(fx, { names: { k: "Kim", v0: "Vic", v1: "Val" } });
    Object.assign(fx.camera, { viewW: 853, viewH: 480, zoom, shakeX: 0, worldToScreen: (x: number, y: number) => ({ x: 262 + x * zoom, y: 8 + y * zoom }) });
    return fx;
  };
  /** Texts on screen after two knockouts at once by the hunter of the chain leader, with a stolen chain. */
  function frame(time: number, at = time) {
    onSnapshot({ round: ent("round", "round", { phase: "results", round: 1 }) }, { round: roundEnt() }, wideFx(time));
    const { prev, next } = scenario(2, 6);
    Object.assign(prev.k.data as object, { koRange: 0, chainSeq: 0, bountySeq: 0, stealSeq: 0 });
    Object.assign(next.k.data as object, { koRange: 1, chainSeq: 1, chainCx: 5, chainCy: 5, bountySeq: 1, stealSeq: 1, steal: 2 });
    const pressure = { level: 1, fuse: 30, nextIn: 300, ticksLeft: 1350 };
    Object.assign(next.round.data as object, pressure);
    onSnapshot(prev, next, wideFx(time));
    const c = badgeCtx();
    drawOverlay(c.ctx, wideFx(at));
    const px = (f: string) => Number(/(\d+)px/.exec(f)![1]);
    return { column: c.texts.filter((t) => t.x < 262).map((t) => t.s), large: c.texts.filter((t) => t.x >= 262 && px(t.font) >= 20).map((t) => t.s) };
  }

  // Their times lie ahead of the other tests': a new round clears what is left.
  afterEach(() => { onSnapshot({ round: ent("round", "round", { phase: "results", round: 1 }) }, { round: roundEnt() }, wideFx(12300)); });

  it("keeps one large popup on the field and lists the events in the column", () => {
    const { column, large } = frame(12000);
    expect(large.filter((t) => t !== "6")).toEqual(["+2 CHAIN STOLEN"]);
    expect(large).toContain("6"); // the chain's number is not a popup
    for (const line of ["Kim", "KO x2", `LEADER KO +${config.leaderBountyPoints}`, "STOLE CHAIN +2"]) expect(column).toContain(line);
    expect(frame(12100, 12107).column).not.toContain("KO x2"); // gone after a while
  });

  it("counts down to shorter fuses in the column, not on the field", () => {
    const { column, large } = frame(12200);
    expect(column).toContain("FUSE 2.0s · NEXT 20");
    expect(large.join("|")).not.toMatch(/FUSE|20|NEXT/);
  });
});

describe("sinking rings", () => {
  const { cols, rows, cell } = config;
  const SEA = "#123f78";
  const BRICK = "#b8612e";
  const WARN = "#ff3d14";

  /** Records rects, strokes, line starts and texts with the style they were drawn in. */
  function recCtx() {
    const rects: Array<{ style: string; alpha: number; x: number; y: number; w: number; h: number }> = [];
    const strokes: string[] = [];
    const fills: string[] = [];
    const texts: string[] = [];
    const moves: Array<{ style: string; x: number }> = [];
    const ctx: any = new Proxy({ globalAlpha: 1 } as Record<string, unknown>, {
      get(t, prop) {
        if (prop === "globalAlpha") return t.globalAlpha;
        if (prop === "fillRect") return (x: number, y: number, w: number, h: number) => { rects.push({ style: String(t.fillStyle), alpha: Number(t.globalAlpha), x, y, w, h }); };
        if (prop === "stroke") return () => { strokes.push(String(t.strokeStyle)); };
        if (prop === "fill") return () => { fills.push(String(t.fillStyle)); };
        if (prop === "fillText") return (s: string) => { texts.push(s); };
        if (prop === "moveTo") return (x: number) => { moves.push({ style: String(t.strokeStyle), x }); };
        if (prop === "measureText") return () => ({ width: 50 });
        if (prop === "createRadialGradient" || prop === "createLinearGradient") return () => ({ addColorStop() {} });
        return () => undefined;
      },
    });
    return { ctx, rects, strokes, fills, texts, moves };
  }

  beforeEach(() => {
    vi.stubGlobal("document", { createElement: () => ({ width: 0, height: 0, getContext: () => recCtx().ctx }) });
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  /** An arena whose outer `sunk` rings (and the border) are water, the rest floor. */
  function island(sunk: number, sinkIn: number, phase = "play"): Entity {
    let tiles = "";
    for (let i = 0; i < cols * rows; i++) {
      const ring = ringOf(i % cols, Math.floor(i / cols));
      tiles += sunk > 0 && ring <= sunk ? WATER : ring === 0 ? "#" : ".";
    }
    return ent("round", "round", { phase, round: 1, ticksLeft: 900, tiles, sunk, sinkIn });
  }

  function background(round: Entity, time = 2000) {
    onSnapshot(null, { round }, mockFx(time));
    const c = recCtx();
    drawBackground(c.ctx, mockFx(time));
    return c;
  }

  it("draws sunk cells as sea, not as bricks or walls, with sand and foam along the coast", () => {
    const { rects } = background(island(1, 300));
    const sea = rects.filter((q) => q.style === SEA);
    expect(sea).toHaveLength(cols * rows - (cols - 4) * (rows - 4));
    for (const q of sea) expect(ringOf(q.x / cell, q.y / cell)).toBeLessThanOrEqual(1);
    expect(rects.some((q) => q.style === BRICK || q.style === "#1e2540")).toBe(false);
    const coast = 2 * (cols - 4 + rows - 4);
    expect(rects.filter((q) => q.style === "#f1dfa9")).toHaveLength(coast);
    expect(rects.filter((q) => q.style === "rgba(236,250,255,0.85)")).toHaveLength(coast);
    expect(background(island(0, 300)).rects.some((q) => q.style === SEA)).toBe(false);
  });

  it("flashes only the warned ring, and only while it is warned", () => {
    const flashed = (round: Entity) => background(round).rects.filter((q) => q.style === WARN);
    expect(flashed(island(1, config.sinkWarnTicks + 1))).toHaveLength(0);
    expect(flashed(island(config.sinkMaxRings, 0))).toHaveLength(0);
    expect(flashed(island(1, 20, "results"))).toHaveLength(0);
    const second = flashed(island(1, 20));
    expect(new Set(second.map((q) => ringOf(q.x / cell, q.y / cell)))).toEqual(new Set([2]));
    // The first sink takes the border wall along.
    const first = flashed(island(0, 20));
    expect(new Set(first.map((q) => ringOf(q.x / cell, q.y / cell)))).toEqual(new Set([0, 1]));
    const alphas = Array.from({ length: config.sinkWarnTicks }, (_, i) => flashed(island(0, i + 1))[0].alpha);
    expect(Math.min(...alphas)).toBeGreaterThanOrEqual(0.25);
    expect(Math.max(...alphas)).toBeLessThanOrEqual(0.6);
    expect(Math.max(...alphas) - Math.min(...alphas)).toBeGreaterThan(0.25);
  });

  it("marks the next ring in blue with a foam line for the whole countdown", () => {
    const WASH = "#2f8fea", FOAM = "#ffffff";
    const marks = (round: Entity, time?: number) => {
      const { rects } = background(round, time);
      return { wash: rects.filter((q) => q.style === WASH), foam: rects.filter((q) => q.style === FOAM) };
    };
    const count = (rings: number[]) => Array.from({ length: cols * rows }, (_, i) => ringOf(i % cols, Math.floor(i / cols))).filter((r) => rings.includes(r)).length;
    for (const [sunk, rings] of [[0, [0, 1]], [1, [2]], [2, [3]]] as Array<[number, number[]]>) {
      for (const sinkIn of [config.sinkEveryTicks, 200, 20]) {
        const { wash, foam } = marks(island(sunk, sinkIn));
        expect(wash).toHaveLength(count(rings)); // every cell once, and no inner ring
        expect(new Set(wash.map((q) => ringOf(q.x / cell, q.y / cell)))).toEqual(new Set(rings));
        // Four 4 px strips that end exactly where the land that stays begins.
        expect(foam).toHaveLength(4);
        for (const q of foam) expect(Math.min(q.w, q.h)).toBe(4);
        const edge = (sunk + 2) * cell;
        expect(Math.min(...foam.map((q) => q.x))).toBe(edge - 4);
        expect(Math.min(...foam.map((q) => q.y))).toBe(edge - 4);
        expect(Math.max(...foam.map((q) => q.x + q.w))).toBe(cols * cell - edge + 4);
        expect(Math.max(...foam.map((q) => q.y + q.h))).toBe(rows * cell - edge + 4);
      }
    }
    // Steady: a gentle shimmer, never a flash.
    const alphas = Array.from({ length: 40 }, (_, i) => marks(island(0, 300), 2000 + i * 0.2).wash.map((q) => q.alpha)).flat();
    expect(Math.min(...alphas)).toBeGreaterThanOrEqual(0.3);
    expect(Math.max(...alphas)).toBeLessThanOrEqual(0.45);
    for (const round of [island(config.sinkMaxRings, 0), island(0, 300, "results"), island(1, 20, "results")]) {
      expect(marks(round)).toEqual({ wash: [], foam: [] });
    }
  });

  it("shows the countdown large and clear of the scoreboard on a phone", () => {
    for (const [viewH, top] of [[844, 285], [664, 195]]) {
      for (const sinkIn of [300, 45]) {
        const fx = mockFx(2150);
        Object.assign(fx.camera, { viewW: 390, viewH, worldToScreen: (x: number) => ({ x, y: top }) });
        onSnapshot(null, { round: island(0, sinkIn), a: ent("a", "player", {}), b: ent("b", "player", {}), c: ent("c", "player", {}) }, fx);
        let font = 0;
        let pill = { size: 0, x: 0, y: 0, w: 0 };
        const ctx: any = new Proxy({}, {
          get(_t, prop) {
            if (prop === "measureText") return (s: string) => ({ width: s.length * font * 0.55 });
            if (prop === "fillText") return (s: string, x: number, y: number) => { if (/ring sinks/i.test(s)) pill = { size: font, x, y, w: s.length * font * 0.55 }; };
            return () => undefined;
          },
          set(_t, prop, v) { if (prop === "font") font = Number(/(\d+)px/.exec(v)?.[1]); return true; },
        });
        drawOverlay(ctx, fx);
        expect(pill.size).toBeGreaterThanOrEqual(16);
        expect(pill.x - pill.w / 2).toBeGreaterThan(0);
        expect(pill.x + pill.w / 2).toBeLessThan(390);
        const { board, timer, arena } = hudLayout(390, viewH);
        expect(pill.y - pill.size / 2).toBeGreaterThan(timer.y + 54);
        expect(pill.x - pill.w / 2).toBeGreaterThan(board.x + board.w);
        expect(pill.y + pill.size / 2).toBeLessThan(arena.y);
      }
    }
  });

  it("counts down to the next sink in the HUD until the last ring is gone", () => {
    const hud = (round: Entity) => {
      onSnapshot(null, { round }, mockFx(2100));
      const c = recCtx();
      drawOverlay(c.ctx, mockFx(2100));
      return c.texts.filter((t) => /ring sinks/i.test(t));
    };
    expect(hud(island(0, 12 * config.tickHz))).toEqual(["Ring sinks in 12s"]);
    expect(hud(island(1, 45))).toEqual(["RING SINKS 3"]);
    expect(hud(island(1, 1))).toEqual(["RING SINKS 1"]);
    expect(hud(island(config.sinkMaxRings, 0))).toEqual([]);
    expect(hud(island(1, 45, "results"))).toEqual([]);
  });

  it("shows a drowned player as a splash, then bubbles, and never as a ghost", () => {
    const draw = (data: Record<string, unknown>, time: number) => {
      const c = recCtx();
      drawEntity(c.ctx, ent("a", "player", { dead: true, killer: "", ...data }), mockFx(time));
      return c;
    };
    const RING = "#c9ecff", BUBBLE = "#d8f2ff", GHOST = playerColor("a");
    const start = config.respawnTicks;
    const wet = draw({ drowned: true, respawn: start - 5 }, 2200);
    expect(wet.strokes).toContain(RING);
    expect(wet.fills).not.toContain(GHOST);
    expect(wet.texts).toEqual([]);
    expect(draw({ drowned: true, respawn: start - 5, killer: "k" }, 2200).texts).toEqual(["SPLASH!"]);
    const later = draw({ drowned: true, respawn: start - 25, killer: "k" }, 2202);
    expect(new Set(later.strokes)).toEqual(new Set([BUBBLE]));
    expect(later.texts).toEqual([]);
    const ghost = draw({ drowned: false, respawn: start - 5 }, 2210);
    expect(ghost.fills).toContain(GHOST);
    expect(ghost.strokes).not.toContain(RING);
  });

  it("trails speed lines behind a shoved player, opposite to the push", () => {
    const at = (x: number, shoved: number) => ent("a", "player", { shoved }, x, 100);
    onSnapshot({ round: island(0, 300), a: at(100, 0) }, { round: island(0, 300), a: at(140, 5) }, mockFx(2300));
    const lines = (shoved: number) => {
      const c = recCtx();
      drawEntity(c.ctx, at(140, shoved), mockFx(2300));
      return { n: c.strokes.filter((s) => s === "#ffffff").length, moves: c.moves.filter((m) => m.style === "#ffffff") };
    };
    const pushed = lines(5);
    expect(pushed.n).toBe(1);
    expect(pushed.moves.length).toBeGreaterThanOrEqual(5);
    for (const { x } of pushed.moves) expect(x).toBeLessThan(140);
    expect(lines(0).n).toBe(0);
  });
});

describe("chain leader", () => {
  const RED = "#ff2d2d";
  const ARC = "#ffe3ea";
  type Arc = { r: number; from: number; to: number; style: string; alpha: number };

  /** Records texts and every stroked arc with its colour and alpha. */
  function recCtx() {
    const texts: { s: string; y: number; style: string }[] = [];
    const arcs: Arc[] = [];
    let cur: Omit<Arc, "style" | "alpha"> | null = null;
    const ctx: any = new Proxy({} as Record<string, unknown>, {
      get(t, prop) {
        if (prop === "beginPath") return () => { cur = null; };
        if (prop === "arc") return (_x: number, _y: number, r: number, from: number, to: number) => { cur = { r, from, to }; };
        if (prop === "stroke") return () => { if (cur) arcs.push({ ...cur, style: String(t.strokeStyle), alpha: Number(t.globalAlpha) }); };
        if (prop === "fillText") return (s: string, _x: number, y: number) => { texts.push({ s, y, style: String(t.fillStyle) }); };
        if (prop === "measureText") return () => ({ width: 50 });
        if (prop === "createRadialGradient") return () => ({ addColorStop() {} });
        return () => undefined;
      },
    });
    return { ctx, texts, arcs };
  }

  const player = (data: Record<string, unknown>) => ent("a", "player", data);
  function draw(data: Record<string, unknown>, time = 1) {
    const c = recCtx();
    drawEntity(c.ctx, player(data), mockFx(time));
    return c;
  }
  /** Popups and sounds after player "a" went from one state to the next. */
  function change(from: Record<string, unknown>, to: Record<string, unknown>, time: number, me = "") {
    const fx = mockFx(time);
    fx.me = me;
    onSnapshot({ round: roundEnt(), a: player(from) }, { round: roundEnt(), a: player(to) }, fx);
    const c = recCtx();
    drawOverlay(c.ctx, fx);
    return { texts: c.texts, sounds: fx.sfx.play.mock.calls.map(([n]: any[]) => n) };
  }
  const find = (texts: { s: string; y: number }[], part: string) => texts.find((t) => t.s.includes(part));

  beforeEach(() => {
    vi.stubGlobal("document", { createElement: () => ({ width: 0, height: 0, getContext: () => recCtx().ctx }) });
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it("draws the red ring around the leader only", () => {
    const red = draw({ lead: true }).arcs.filter((a) => a.style === RED);
    expect(red.some((a) => a.r >= 14 + 5 && a.r <= 14 + 8 && a.alpha === 1)).toBe(true);
    expect(draw({ lead: false, chain: 3 }).arcs.filter((a) => a.style === RED)).toHaveLength(0);
    expect(draw({}).arcs.filter((a) => a.style === RED)).toHaveLength(0);
  });

  it("fades the ring on a ghost leader", () => {
    const red = draw({ lead: true, dead: true }).arcs.filter((a) => a.style === RED);
    expect(red.length).toBeGreaterThan(0);
    expect(Math.max(...red.map((a) => a.alpha))).toBeCloseTo(0.35);
  });

  it("fills the progress arc clockwise from the top with the time as leader", () => {
    const arc = (leadTicks: number) => draw({ lead: true, leadTicks }).arcs.find((a) => a.style === ARC);
    expect(arc(0)).toBeUndefined();
    const third = arc(config.leaderUnhitTicks / 3)!;
    expect(third.from).toBeCloseTo(-Math.PI / 2);
    expect(third.to - third.from).toBeCloseTo((Math.PI * 2) / 3);
    const over = arc(config.leaderUnhitTicks * 2)!;
    expect(over.to - over.from).toBeCloseTo(Math.PI * 2);
  });

  it("shows the x2 badge only while the hunt runs", () => {
    const badge = (hunt: number) => draw({ hunt }).texts.find((t) => t.s === "x2");
    expect(badge(config.leaderHuntTicks)?.style).toBe(RED);
    expect(badge(1)).toBeDefined();
    expect(badge(0)).toBeUndefined();
  });

  it("pops up the leader bounty when bountySeq rises, in place of the KO popup", () => {
    onSnapshot({ round: ent("round", "round", { phase: "results", round: 1 }) }, { round: roundEnt() }, mockFx(3000)); // clears what earlier tests left
    const from = { bountySeq: 0, ko: 0, chainSeq: 0, score: 0 };
    const hit = change(from, { bountySeq: 1, ko: 1, chainSeq: 1, chain: 2, score: 6 }, 3000, "a");
    const bounty = find(hit.texts, "+5 LEADER KO! x2")!;
    expect(bounty).toBeDefined();
    expect(find(hit.texts, "+1 KO")).toBeUndefined();
    expect(find(hit.texts, "2 chain")).toBeUndefined();
    expect(hit.sounds).toContain("powerup");
    const plain = change(from, { ...from, ko: 1, score: 1 }, 3010, "a");
    expect(find(plain.texts, "LEADER KO")).toBeUndefined();
    expect(plain.sounds).not.toContain("powerup");
  });

  it("pops up the survival bonus when unhitSeq rises", () => {
    const from = { unhitSeq: 1, score: 4 };
    const paid = change(from, { unhitSeq: 2, score: 6 }, 3020);
    expect(find(paid.texts, "+2 UNTOUCHED")).toBeDefined();
    expect(find(change(from, from, 3030).texts, "UNTOUCHED")).toBeUndefined();
  });

  it("marks the leader on the scoreboard", () => {
    const marks = (lead: boolean) => {
      onSnapshot(null, { round: roundEnt(), a: player({ lead }) }, mockFx(3040));
      const c = recCtx();
      drawOverlay(c.ctx, mockFx(3040));
      return c.arcs.filter((a) => a.style === RED).length;
    };
    expect(marks(true)).toBe(1);
    expect(marks(false)).toBe(0);
  });

  /** Red rings on a bomb while the players in `leads` have or lack the lead. */
  function bombMarks(leads: Record<string, boolean>, bomb: Record<string, unknown>, time = 1) {
    const ents: Ents = { round: roundEnt() };
    for (const [id, lead] of Object.entries(leads)) ents[id] = ent(id, "player", { lead });
    onSnapshot(null, ents, mockFx(time));
    const c = recCtx();
    drawEntity(c.ctx, ent("b1", "bomb", { fuse: config.fuseTicks, fuseMax: config.fuseTicks, ...bomb }), mockFx(time));
    return c.arcs.filter((a) => a.style === RED);
  }

  it("marks the leader's bombs with a red ring outside the body, also late and while sliding", () => {
    const leads = { a: true, b: false };
    for (const extra of [{}, { fuse: 5 }, { slide: 3, dx: 1, dy: 0 }]) {
      const red = bombMarks(leads, { owner: "a", ...extra });
      expect(red).toHaveLength(1);
      expect(red[0].r).toBeGreaterThan(14);
      expect(red[0].alpha).toBe(1);
      expect(bombMarks(leads, { owner: "b", ...extra })).toHaveLength(0);
    }
  });

  it("marks no reactor, spilled or revenge bomb, and none without a leader", () => {
    for (const type of [REACTOR_BOMB, SPILL_BOMB, REVENGE_BOMB]) expect(bombMarks({ a: true }, { owner: "a", type })).toHaveLength(0);
    drawOverlay(recCtx().ctx, mockFx(1)); // takes the spilled bomb off the frame's list
    expect(bombMarks({ a: false }, { owner: "a" })).toHaveLength(0);
    expect(bombMarks({ a: false }, { owner: "" })).toHaveLength(0);
  });

  it("moves the mark when the lead changes hands", () => {
    const marks = (leads: Record<string, boolean>) => ["a", "b"].map((owner) => bombMarks(leads, { owner }).length);
    expect(marks({ a: true, b: false })).toEqual([1, 0]);
    expect(marks({ a: false, b: true })).toEqual([0, 1]);
  });

  it("pops up the stolen chain when stealSeq rises, in place of the other popups of that moment", () => {
    onSnapshot({ round: ent("round", "round", { phase: "results", round: 1 }) }, { round: roundEnt() }, mockFx(3050)); // clears what earlier tests left
    const from = { stealSeq: 0, steal: 0, bountySeq: 0, ko: 0, score: 0 };
    const to = { stealSeq: 1, steal: 2, bountySeq: 1, ko: 1, score: 6, chain: 4 };
    const { texts } = change(from, to, 3050);
    const stolen = texts.find((t) => t.s === "+2 CHAIN STOLEN")!;
    expect(stolen.style).toBe(RED);
    for (const other of ["+1 KO", "LEADER KO"]) expect(find(texts, other)).toBeUndefined();
  });

  it("pops up no stolen chain without a rise or across a round change", () => {
    const same = { stealSeq: 1, steal: 2 };
    expect(find(change(same, same, 3060).texts, "STOLEN")).toBeUndefined();
    const fx = mockFx(3070);
    const next = ent("round", "round", { phase: "play", round: 2 });
    onSnapshot({ round: roundEnt(), a: player({ stealSeq: 0 }) }, { round: next, a: player(same) }, fx);
    const c = recCtx();
    drawOverlay(c.ctx, fx);
    expect(find(c.texts, "STOLEN")).toBeUndefined();
  });
});

describe("ghost revenge", () => {
  const PURPLE = "#b45cff";
  const FULL = config.revengeWindowTicks;

  /** Records fills, stroked arcs, rects, gradient stops and texts. */
  function recCtx() {
    const fills: { style: string; alpha: number }[] = [];
    const arcs: { x: number; r: number; from: number; to: number; style: string }[] = [];
    const rects: { style: string; x: number; y: number; w: number; h: number }[] = [];
    const stops: string[] = [];
    const texts: { s: string; y: number; style: string }[] = [];
    const moves: number[][] = [];
    let cur = { x: 0, r: 0, from: 0, to: 0 };
    const ctx: any = new Proxy({ globalAlpha: 1 } as Record<string, unknown>, {
      get(t, prop) {
        if (prop === "globalAlpha") return t.globalAlpha;
        if (prop === "arc") return (x: number, _y: number, r: number, from: number, to: number) => { cur = { x, r, from, to }; };
        if (prop === "moveTo") return (x: number, y: number) => { moves.push([x, y]); };
        if (prop === "fill") return () => { fills.push({ style: String(t.fillStyle), alpha: Number(t.globalAlpha) }); };
        if (prop === "stroke") return () => { arcs.push({ ...cur, style: String(t.strokeStyle) }); };
        if (prop === "fillRect") return (x: number, y: number, w: number, h: number) => { rects.push({ style: String(t.fillStyle), x, y, w, h }); };
        if (prop === "fillText") return (s: string, _x: number, y: number) => { texts.push({ s, y, style: String(t.fillStyle) }); };
        if (prop === "measureText") return () => ({ width: 50 });
        if (prop === "createRadialGradient") return () => ({ addColorStop(_o: number, c: string) { stops.push(c); } });
        return () => undefined;
      },
    });
    return { ctx, fills, arcs, rects, stops, texts, moves };
  }
  function draw(e: Entity, time = 1) {
    const c = recCtx();
    drawEntity(c.ctx, e, mockFx(time));
    return c;
  }
  const ghost = (data: Record<string, unknown>, x = 100) => ent("a", "player", { dead: true, ...data }, x);

  beforeEach(() => {
    vi.stubGlobal("document", { createElement: () => ({ width: 0, height: 0, getContext: () => recCtx().ctx }) });
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it("draws an armed ghost bright purple, and a faint one in its own colour once the bomb is gone", () => {
    const armed = draw(ghost({ revenge: FULL })).fills;
    expect(armed.some((f) => f.style === PURPLE && f.alpha >= 0.7)).toBe(true);
    expect(armed.some((f) => f.style === playerColor("a"))).toBe(false);
    const used = draw(ghost({ revenge: 0 }));
    expect(used.fills).toEqual([{ style: playerColor("a"), alpha: 0.35 }]);
    expect(used.arcs.some((a) => a.style === PURPLE)).toBe(false);
  });

  it("empties the ghost's ring clockwise as the time runs out", () => {
    const ring = (revenge: number) => draw(ghost({ revenge })).arcs.find((a) => a.style === PURPLE)!;
    expect(ring(FULL).to - ring(FULL).from).toBeCloseTo(Math.PI * 2);
    expect(ring(FULL / 3).to - ring(FULL / 3).from).toBeCloseTo((Math.PI * 2) / 3);
    expect(ring(FULL / 3).to).toBeCloseTo(Math.PI * 1.5);
  });

  it("does not make a drifting ghost bob with its position", () => {
    const y = (x: number) => Math.max(...draw(ghost({ revenge: 0 }, x), 5).moves.map((m) => m[1]));
    expect(y(106)).toBeCloseTo(y(100));
  });

  it("lifts the name over the bomb of an armed ghost", () => {
    const name = (revenge: number) => nameStyle(ghost({ revenge }), "a", mockFx(1));
    expect(name(FULL).dy).toBeLessThan(-20);
    expect(name(FULL).alpha).toBeGreaterThan(0.8);
    expect(name(0)).toMatchObject({ dy: -2, alpha: 0.4 });
  });

  it("draws the ghost's bomb at least 12 px big, over the other popups, with REVENGE! on top and clear of them", () => {
    const fx = mockFx(4150);
    const log: { s: string; y: number }[] = [];
    let arc = { y: 0, r: 0 };
    let shift = 0;
    const t: Record<string, unknown> = {};
    const ctx: any = new Proxy(t, {
      get(_t, prop) {
        if (prop === "translate") return (_x: number, y: number) => { shift = y; };
        if (prop === "restore") return () => { shift = 0; };
        if (prop === "arc") return (_x: number, y: number, r: number) => { arc = { y: y + shift, r }; };
        if (prop === "fill") return () => { if (t.fillStyle === PURPLE && arc.r >= 12) log.push({ s: "mark", y: arc.y - arc.r }); };
        if (prop === "strokeText") return (s: string, _x: number, y: number) => { log.push({ s: `outline ${s}`, y }); };
        if (prop === "fillText") return (s: string, _x: number, y: number) => { log.push({ s, y }); };
        if (prop === "measureText") return () => ({ width: 50 });
        return () => undefined;
      },
    });
    const g = ghost({ revenge: FULL, deaths: 1, killer: "k", revengeSeq: 1 });
    onSnapshot({ round: roundEnt(), a: ent("a", "player", { deaths: 0, revengeSeq: 0 }) }, { round: roundEnt(), a: g }, fx);
    drawEntity(recCtx().ctx, g, fx);
    drawOverlay(ctx, fx);
    const at = (s: string) => log.findIndex((l) => l.s === s);
    expect(at("+1 player")).toBeGreaterThanOrEqual(0);
    expect(at("mark")).toBeGreaterThan(at("+1 player"));
    expect(at("outline REVENGE!")).toBeGreaterThan(at("mark"));
    expect(at("REVENGE!")).toBeGreaterThan(at("outline REVENGE!"));
    expect(log[at("REVENGE!")].y - log[at("+1 player")].y).toBeGreaterThan(40);
    // The name's baseline (6 px over the head, plus dy) is above the bomb.
    expect(g.y - g.r - 6 + nameStyle(g, "a", fx).dy!).toBeLessThan(log[at("mark")].y);
    // Each marker lasts one frame: a ghost that is gone leaves none behind.
    log.length = 0;
    drawOverlay(ctx, fx);
    expect(at("mark")).toBe(-1);
  });

  it("leaves the splash where a player drowned and draws the ghost where it is now", () => {
    const start = config.respawnTicks;
    draw(ghost({ drowned: true, respawn: start, revenge: FULL }, 100), 4000);
    const later = draw(ghost({ drowned: true, respawn: start - 6, revenge: FULL - 6 }, 136), 4000.4);
    const splash = later.arcs.filter((a) => a.style === "#c9ecff");
    expect(splash.length).toBeGreaterThan(0);
    for (const a of splash) expect(a.x).toBe(100);
    expect(later.arcs.find((a) => a.style === PURPLE)?.x).toBe(136);
  });

  it("draws the revenge bomb purple on one lit tile, not like a normal bomb", () => {
    const bomb = (type: string) => draw(ent("b", "bomb", { type, owner: "a", fuse: 10, fuseMax: 10 }));
    const revenge = bomb(REVENGE_BOMB);
    expect(revenge.stops).toContain(PURPLE);
    expect(revenge.rects).toContainEqual({ style: PURPLE, x: 100 - config.cell / 2, y: 100 - config.cell / 2, w: config.cell, h: config.cell });
    expect(revenge.fills.map((f) => f.style)).toContain("#ffffff"); // the skull
    const normal = bomb("normal");
    expect(normal.stops).not.toContain(PURPLE);
    expect(normal.rects.some((q) => q.style === PURPLE)).toBe(false);
  });

  it("draws the revenge blast in purple, the normal one in orange", () => {
    const blast = (more: Record<string, unknown>) =>
      draw(ent("x", "blast", { ticksLeft: config.blastTicks, up: 0, down: 0, left: 0, right: 0, ...more })).fills.map((f) => f.style);
    expect(blast({ revenge: true })).toEqual(["#8a1fe0", "#d65cff", "#f3e4ff"]);
    expect(blast({})).toContain("#ff4d1a");
    expect(blast({})).not.toContain("#8a1fe0");
  });

  it("bursts purple, without orange sparks, where a revenge bomb goes off", () => {
    const fx = mockFx(4100);
    onSnapshot({ round: roundEnt() }, { round: roundEnt(), x: ent("x", "blast", { revenge: true, up: 0, down: 0, left: 0, right: 0 }) }, fx);
    expect(fx.particles.emit.mock.calls.map(([o]: any[]) => o.color)).toEqual([PURPLE]);
  });

  it("pops up REVENGE! for everyone when revengeSeq rises", () => {
    const texts = (from: number, to: number, time: number) => {
      const fx = mockFx(time);
      onSnapshot({ round: roundEnt(), a: ghost({ revengeSeq: from }) }, { round: roundEnt(), a: ghost({ revengeSeq: to }) }, fx);
      const c = recCtx();
      drawOverlay(c.ctx, fx);
      return c.texts;
    };
    expect(texts(0, 1, 4200).find((t) => t.s === "REVENGE!")?.style).toBe("#d9a6ff");
    expect(texts(1, 1, 4210).map((t) => t.s)).not.toContain("REVENGE!");
  });

  /** The local player's HUD on a `viewW` x `viewH` screen: texts with font size and place, and the panels. */
  function hud(data: Record<string, unknown>, viewW = 800, viewH = 600, names: Record<string, string> = { k: "Kim" }) {
    const fx = mockFx(4400);
    const zoom = Math.min(viewW / (config.cols * config.cell + 24), (viewH - 90) / (config.rows * config.cell + 24));
    const top = (viewH - config.rows * config.cell * zoom) / 2;
    Object.assign(fx, { me: "a", names });
    // Wide screens have the HUD in a column (208 px) left of the arena.
    const left = viewW > viewH ? 208 + Math.max(0, (viewW - 208 - config.cols * config.cell * zoom) / 2) : 0;
    Object.assign(fx.camera, { viewW, viewH, zoom, shakeX: 0, worldToScreen: (x: number, y: number) => ({ x: left + x * zoom, y: top + y * zoom }) });
    const others = ["b", "c"].map((id) => [id, ent(id, "player", {})]);
    const round = ent("round", "round", { phase: "play", round: 1, sunk: 0, sinkIn: 300, tiles: ".".repeat(config.cols * config.rows) });
    onSnapshot(null, { round, a: ent("a", "player", data), ...Object.fromEntries(others) }, fx);
    const texts: { s: string; y: number; left: number; w: number; size: number; style: string }[] = [];
    const t: Record<string, unknown> = {};
    const size = () => Number(/(\d+)px/.exec(String(t.font))?.[1]);
    const ctx: any = new Proxy(t, {
      get(_t, prop) {
        if (prop === "measureText") return (s: string) => ({ width: s.length * size() * 0.55 });
        if (prop === "fillText") return (s: string, x: number, y: number, max = Infinity) => {
          const w = Math.min(max, s.length * size() * 0.55);
          texts.push({ s, y, left: t.textAlign === "center" ? x - w / 2 : t.textAlign === "right" ? x - w : x, w, size: size(), style: String(t.fillStyle) });
        };
        return () => undefined;
      },
    });
    drawOverlay(ctx, fx);
    return texts;
  }
  const HINT = "Move + drop your REVENGE bomb!";
  const PLACED = "Revenge bomb placed";

  it("tells the knocked-out local player to drop the revenge bomb, then that it is placed", () => {
    const armed = hud({ dead: true, killer: "k", respawn: 30, revenge: 30 });
    expect(armed.find((t) => t.s === HINT)?.style).toBe("#d9a6ff");
    expect(armed.map((t) => t.s)).toContain("Knocked out by Kim · Respawn in 2");
    expect(armed.map((t) => t.s)).not.toContain(PLACED);
    const used = hud({ dead: true, killer: "", respawn: 15, revenge: 0 });
    expect(used.map((t) => t.s)).toContain("Knocked out! · Respawn in 1");
    expect(used.map((t) => t.s)).toContain(PLACED);
    expect(used.map((t) => t.s)).not.toContain(HINT);
    expect(used.find((t) => t.s === PLACED)!.size).toBeLessThan(armed.find((t) => t.s === HINT)!.size);
    expect(hud({ dead: false, revenge: 0 }).map((t) => t.s).join("|")).not.toMatch(/revenge|knocked|respawn/i);
  });

  it("keeps the knocked-out banner in the upper arena, readable and inside its width", () => {
    for (const [w, h] of [[390, 844], [390, 664], [844, 390], [1280, 720]]) {
      const zoom = Math.min(w / (config.cols * config.cell + 24), (h - 90) / (config.rows * config.cell + 24));
      const texts = hud({ dead: true, killer: "k", respawn: 30, revenge: 30 }, w, h, { k: "A very long player name" });
      const lines = texts.filter((t) => /revenge|knocked/i.test(t.s));
      expect(lines).toHaveLength(2);
      for (const l of lines) {
        expect(l.size).toBeGreaterThanOrEqual(14);
        expect(l.w).toBeLessThan(Math.min(w, config.cols * config.cell * zoom));
        expect(l.y + 14).toBeLessThan(h / 2 - config.cell * zoom);
        const beside = (o: { left: number; w: number }) => o.left + o.w <= l.left || l.left + l.w <= o.left;
        for (const o of texts) if (!lines.includes(o) && !beside(o)) expect(Math.abs(o.y - l.y)).toBeGreaterThanOrEqual(14);
      }
    }
  });

  it("does not count a revenge bomb as one of the owner's bombs", () => {
    const a = ent("a", "player", { bombs: 1 });
    const ready = (type: string) => {
      onSnapshot(null, { round: roundEnt(), a, b: ent("b", "bomb", { owner: "a", type }) }, mockFx(4300));
      return draw(a).fills.filter((f) => f.style === "#ff9a1f").length; // the burning fuse of a ready pip
    };
    expect(ready(REVENGE_BOMB)).toBe(1);
    expect(ready("normal")).toBe(0);
  });
});

describe("sliding bombs", () => {
  const FULL = config.bombSlideTicks;
  const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;

  /** Records stroked and filled paths with their style and alpha. */
  function recCtx() {
    const paths: { op: string; style: string; alpha: number; pts: number[][] }[] = [];
    let pts: number[][] = [];
    const ctx: any = new Proxy({ globalAlpha: 1 } as Record<string, unknown>, {
      get(t, prop) {
        if (prop === "globalAlpha") return t.globalAlpha;
        if (prop === "beginPath") return () => { pts = []; };
        if (prop === "moveTo" || prop === "lineTo" || prop === "arc") return (x: number, y: number) => { pts.push([x, y]); };
        if (prop === "stroke") return () => { paths.push({ op: "stroke", style: String(t.strokeStyle), alpha: Number(t.globalAlpha), pts }); };
        if (prop === "fill") return () => { paths.push({ op: "fill", style: String(t.fillStyle), alpha: Number(t.globalAlpha), pts }); };
        if (prop === "createRadialGradient") return () => ({ addColorStop() {} });
        return () => undefined;
      },
    });
    return { ctx, paths };
  }
  function draw(e: Entity, me = "") {
    const c = recCtx();
    const fx = mockFx(5000);
    fx.me = me;
    drawEntity(c.ctx, e, fx);
    return c.paths;
  }
  const bomb = (more: Record<string, unknown>) =>
    ent("b", "bomb", { type: "normal", owner: "a", fuse: 25, fuseMax: 45, cx: 2, cy: 2, dx: 0, dy: 0, slide: 0, ...more });

  beforeEach(() => {
    vi.stubGlobal("document", { createElement: () => ({ width: 0, height: 0, getContext: () => recCtx().ctx }) });
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it("has no trail at rest, without a direction, or before the bomb has moved", () => {
    expect(bombTrail(0, 0, 0)).toBeNull();
    expect(bombTrail(1, 0, 0)).toBeNull();
    expect(bombTrail(0, 0, 20)).toBeNull();
    expect(bombTrail(1, 0, FULL)).toBeNull();
  });

  it("trails three streaks behind the bomb, opposite to the slide, outside its body", () => {
    for (const [dx, dy] of DIRS) {
      const t = bombTrail(dx, dy, 20, 15, 1.3)!;
      expect(t).toHaveLength(3);
      for (const s of t) {
        expect(Math.hypot(s.x0, s.y0)).toBeGreaterThan(15);
        expect(s.x0 * dx + s.y0 * dy).toBeLessThan(0);
        const len = (s.x1 - s.x0) * -dx + (s.y1 - s.y0) * -dy;
        expect(len).toBeGreaterThan(10);
        expect(len).toBeLessThanOrEqual(28);
      }
    }
  });

  it("draws streaks behind and a chevron ahead of a sliding bomb only", () => {
    const paths = (more: Record<string, unknown>) => draw(bomb(more));
    const sliding = paths({ dx: 1, dy: 0, slide: 20 });
    const own = sliding.filter((p) => p.style === playerColor("a"));
    expect(own.length).toBeGreaterThan(0);
    for (const p of own) for (const [x] of p.pts) expect(x).toBeLessThan(100);
    const isChevron = (p: { op: string; style: string; pts: number[][] }) => p.op === "stroke" && p.style === "#ffffff" && p.pts.length === 3;
    const chevron = sliding.find(isChevron)!;
    expect(chevron.pts[1][0]).toBeGreaterThan(114); // the tip, in front of the 14 px body
    expect(chevron.pts[1][0]).toBeGreaterThan(chevron.pts[0][0]);
    for (const rest of [paths({}), paths({ type: REVENGE_BOMB }), paths({ type: REVENGE_BOMB, dx: 1, slide: 20 })]) {
      expect(rest.some(isChevron)).toBe(false);
      expect(rest.some((p) => p.style === playerColor("a"))).toBe(false);
    }
  });

  it("puffs dust once, where a sliding bomb is stopped early", () => {
    const puff = (a: Record<string, unknown>, b: Record<string, unknown>, me = "a") => {
      const fx = mockFx(5000);
      fx.me = me;
      onSnapshot({ round: roundEnt(), b: bomb(a) }, { round: roundEnt(), b: bomb(b) }, fx);
      return { n: fx.particles.emit.mock.calls.length, sounds: fx.sfx.play.mock.calls.length, at: fx.particles.emit.mock.calls[0]?.[0] };
    };
    const hit = puff({ dx: 1, slide: 31 }, { slide: 0 });
    expect(hit).toMatchObject({ n: 1, sounds: 1, at: { x: 114, y: 100 } });
    expect(hit.at.count).toBeLessThanOrEqual(10);
    expect(puff({ dx: 1, slide: 31 }, { slide: 0 }, "z")).toMatchObject({ n: 1, sounds: 0 });
    expect(puff({ dx: 1, slide: 31 }, { dx: 1, slide: 30 }).n).toBe(0); // still sliding
    expect(puff({ slide: 0 }, { slide: 0 }).n).toBe(0); // at rest already
    expect(puff({ dx: 1, slide: FULL }, { slide: 0 }).n).toBe(0); // never moved
    expect(puff({ dx: 1, slide: 1 }, { slide: 0, fuse: 1 }).n).toBe(0); // goes off now
  });

  const at = (cx: number, cy: number) => cy * config.cols + cx;
  const floor = (put: Record<number, string> = {}) =>
    [...".".repeat(config.cols * config.rows)].map((c, i) => put[i] ?? c).join("");

  it("guides at most three cells ahead and stops at a wall, brick, water, bomb or the edge", () => {
    const none = new Set<number>();
    expect(slideGuide(floor(), none, 5, 5, 1, 0)).toEqual([[6, 5], [7, 5], [8, 5]]);
    expect(slideGuide(floor(), none, 5, 5, 0, -1)).toEqual([[5, 4], [5, 3], [5, 2]]);
    for (const t of ["#", "b", WATER]) expect(slideGuide(floor({ [at(7, 5)]: t }), none, 5, 5, 1, 0)).toEqual([[6, 5]]);
    expect(slideGuide(floor(), new Set([at(6, 5)]), 5, 5, 1, 0)).toEqual([]);
    expect(slideGuide(floor(), none, 1, 5, -1, 0)).toEqual([[0, 5]]);
    expect(slideGuide(floor(), none, 5, 5, 0, 0)).toEqual([]);
  });

  it("guides fewer cells when the fuse is shorter", () => {
    const cells = (fuse?: number) => slideGuide(floor(), new Set(), 5, 5, 1, 0, fuse).length;
    expect([undefined, 45, 30, 26, 23, 19, 15].map(cells)).toEqual([3, 3, 2, 2, 2, 2, 1]);
    // The marks on the floor follow the round's fuse.
    const a = ent("a", "player", { bombs: 1, fx: 1, fy: 0 });
    const marks = (fuse: number) => {
      const round = roundEnt();
      Object.assign(round.data as object, { fuse });
      onSnapshot(null, { round, a }, mockFx(5000));
      return draw(a, "a").filter((p) => p.op === "stroke" && p.style === "#ffffff" && p.pts.length === 3 && p.alpha > 0.2 && p.alpha < 0.4).length;
    };
    expect([45, 30, 15].map(marks)).toEqual([3, 2, 1]);
  });

  it("shows the guide to the local player only, while they hold a ready bomb", () => {
    const a = ent("a", "player", { bombs: 1, fx: 1, fy: 0 });
    const marks = (me: string, more: Ents = {}, e = a) => {
      onSnapshot(null, { round: roundEnt(), a: e, ...more }, mockFx(5000));
      return draw(e, me).filter((p) => p.op === "stroke" && p.style === "#ffffff" && p.pts.length === 3 && p.alpha > 0.2 && p.alpha < 0.4).length;
    };
    expect(marks("a")).toBe(3);
    expect(marks("z")).toBe(0);
    expect(marks("a", { b: { ...bomb({ cx: 9, cy: 9 }), x: 380, y: 380 } })).toBe(0); // the only bomb is out
    expect(marks("a", { z: ent("z", "player", {}, 180, 100) })).toBe(1); // a living player stops the bomb
    expect(marks("a", {}, ent("a", "player", { bombs: 1, dead: true }))).toBe(0);
  });

  it("puts a white notch on the rim where the player faces, down by default", () => {
    const tip = (data: Record<string, unknown>) => draw(ent("a", "player", data)).find((p) => p.op === "fill" && p.style === "#ffffff" && p.pts.length === 3)!.pts[1];
    for (const [dx, dy] of DIRS) expect(tip({ fx: dx, fy: dy })).toEqual([100 + dx * 17, 100 + dy * 17]);
    expect(tip({})).toEqual([100, 117]);
  });
});

describe("knockout streak", () => {
  const PIP = "#ffc21a";
  const TEXT = "#ffd23a";

  /** Records texts and filled arcs of pip size with their place and colour. */
  function recCtx() {
    const texts: { s: string; y: number; style: string }[] = [];
    const pips: { x: number; y: number }[] = [];
    let cur = { x: 0, y: 0, r: 0 };
    const ctx: any = new Proxy({} as Record<string, unknown>, {
      get(t, prop) {
        if (prop === "arc") return (x: number, y: number, r: number) => { cur = { x, y, r }; };
        if (prop === "fill") return () => { if (cur.r === 7 && t.fillStyle === PIP) pips.push({ x: cur.x, y: cur.y }); };
        if (prop === "fillText") return (s: string, _x: number, y: number) => { texts.push({ s, y, style: String(t.fillStyle) }); };
        if (prop === "measureText") return () => ({ width: 50 });
        if (prop === "createRadialGradient") return () => ({ addColorStop() {} });
        return () => undefined;
      },
    });
    return { ctx, texts, pips };
  }
  const player = (data: Record<string, unknown>) => ent("a", "player", data);
  function pips(data: Record<string, unknown>) {
    const c = recCtx();
    drawEntity(c.ctx, player(data), mockFx(1));
    expect(c.pips).toHaveLength(0); // left to the overlay: bombs and blasts drawn after the player must not cover them
    drawOverlay(c.ctx, mockFx(1));
    return c.pips;
  }
  /** Popups a spectator sees after player "a" went from one state to the next. */
  function change(from: Record<string, unknown>, to: Record<string, unknown>, time: number, round = roundEnt(), at = 100, later = 0) {
    const fx = mockFx(time);
    onSnapshot({ round: roundEnt(), a: ent("a", "player", from, 300, at) }, { round, a: ent("a", "player", to, 300, at) }, fx);
    fx.time += later;
    const c = recCtx();
    drawOverlay(c.ctx, fx);
    return { texts: c.texts, all: c.texts.map((t) => t.s).join("|"), find: (part: string) => c.texts.find((t) => t.s.includes(part)) };
  }

  beforeEach(() => {
    vi.stubGlobal("document", { createElement: () => ({ width: 0, height: 0, getContext: () => recCtx().ctx }) });
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it("draws one pip per earned cell under a living player, none at 0 or on a ghost", () => {
    expect(pips({ koRange: 2 })).toEqual([{ x: 91.5, y: 127 }, { x: 108.5, y: 127 }]);
    expect(pips({ koRange: 3 })).toHaveLength(3);
    expect(pips({ koRange: 0 })).toHaveLength(0);
    expect(pips({})).toHaveLength(0);
    expect(pips({ koRange: 2, dead: true })).toHaveLength(0);
    expect(pips({ koRange: 2, dead: true, drowned: true })).toHaveLength(0);
  });

  it("moves the pips out of the leader ring", () => {
    const y = (data: Record<string, unknown>) => pips({ koRange: 1, ...data })[0].y;
    expect(y({})).toBeGreaterThanOrEqual(100 + 14 + 3 + 8.5); // notch plus the outlined pip
    expect(y({ lead: true })).toBeGreaterThanOrEqual(100 + 14 + 11 + 8.5); // ring's outer edge plus the pip
  });

  it("pops up the earned cell for everyone, clear of the popups of the same moment", () => {
    const from = { ko: 0, koRange: 0, range: 2, bombs: 1, chainSeq: 0, bountySeq: 0 };
    const to = { ko: 1, koRange: 1, range: 3, bombs: 2, chainSeq: 1, chain: 3, bountySeq: 1 };
    const hit = change(from, to, 6000);
    const streak = hit.find("BLAST +1")!;
    expect(streak).toMatchObject({ s: "BLAST +1", style: TEXT });
    // Below the player and its pips; the others start above the player and rise, so none ever crosses it.
    expect(streak.y).toBeGreaterThanOrEqual(pips({ koRange: 1 })[0].y + 8.5 + 12);
    expect(streak.y - hit.find("LEADER KO")!.y).toBeGreaterThanOrEqual(24);
    expect(streak.y - change(from, { ...to, bountySeq: 0 }, 6002).find("+1 KO")!.y).toBeGreaterThanOrEqual(24);
    expect(change(from, to, 6005, roundEnt(), 100, 1).find("BLAST +1")!.y).toBe(streak.y);
    expect(change(from, { ...from, ko: 2, koRange: 2, range: 4 }, 6010).all).toContain("BLAST +2");
    expect(change(from, from, 6020).all).not.toContain("BLAST");
  });

  it("keeps the popup of a scorer in the top row below the timer panel, and in the arena in the bottom row", () => {
    const from = { ko: 0, koRange: 0, range: 2, bombs: 1 };
    const y = (row: number, more: Record<string, unknown>, time: number) =>
      change(from, { ko: 1, koRange: 1, range: 3, ...more }, time, roundEnt(), (row + 0.5) * config.cell, 1.5).find("BLAST +1")!.y;
    const panelBottom = 8 + 58;
    expect(y(1, {}, 6030) - 12).toBeGreaterThan(panelBottom);
    expect(y(config.rows - 2, { lead: true }, 6040)).toBeLessThanOrEqual(config.rows * config.cell - 10);
  });

  it("says MAX BLAST when a knockout adds no more range", () => {
    const from = { ko: 3, koRange: 3, range: config.koRangeMax, bombs: 1 };
    const hit = change(from, { ...from, ko: 4, bombs: 2 }, 6100);
    expect(hit.find("MAX BLAST")).toMatchObject({ s: "MAX BLAST", style: TEXT });
    expect(hit.all).not.toContain("BLAST +");
    expect(change(from, { ...from, bombs: 2 }, 6110).all).not.toContain("MAX BLAST");
    expect(change({ ...from, koRange: 2, range: 4 }, { ...from, ko: 4 }, 6120).all).not.toContain("MAX BLAST");
  });

  it("does not say +1 BOMB on a knockout, but still does for the timer", () => {
    const from = { ko: 0, koRange: 0, range: 2, bombs: 1 };
    expect(change(from, { ko: 1, koRange: 1, range: 3, bombs: 2 }, 6200).all).not.toContain("+1 BOMB");
    expect(change(from, { ...from, bombs: 2 }, 6210).all).toContain("+1 BOMB");
  });

  it("says STREAK LOST under the KO popup when a player with a streak is knocked out, not on a new round", () => {
    const from = { koRange: 2, range: 4, deaths: 0, dead: false };
    const out = { koRange: 0, range: 2, deaths: 1, dead: true };
    const lost = change(from, out, 6300);
    expect(lost.find("STREAK LOST")!.y).toBeGreaterThan(lost.find("KO!")!.y + 24);
    expect(change({ ...from, koRange: 0 }, out, 6310).all).not.toContain("STREAK LOST");
    const later = ent("round", "round", { phase: "play", round: 2 });
    expect(change(from, { ...out, deaths: 0, dead: false }, 6320, later).all).not.toContain("STREAK LOST");
  });
});

describe("fuse pressure timer", () => {
  const LEFT = 1350;
  const round = (more: Record<string, unknown>) => {
    const r = roundEnt();
    Object.assign(r.data as object, { ticksLeft: LEFT, level: 0, fuse: 45, nextIn: 1080, ...more });
    return r;
  };
  /** Texts in the middle of the 800 x 1000 screen. */
  function centreTexts(time: number) {
    const c = badgeCtx();
    drawOverlay(c.ctx, mockFx(time));
    return c.texts.filter((t) => t.x === 400 && Math.abs(t.y - 500) < 80);
  }
  const at = (more: Record<string, unknown>, time: number) => {
    onSnapshot(null, { round: round(more) }, mockFx(time));
    return centreTexts(time);
  };

  it("counts down to the next step and names the current one", () => {
    expect(pressureTimer(0, 45, 1080, 2430)).toEqual({ digits: "1:12", caption: "SHORT FUSES IN", sub: null, urgent: false });
    expect(pressureTimer(0, 45, 900, 2250).digits).toBe("1:00");
    expect(pressureTimer(0, 45, 885, 2235).digits).toBe("59");
    expect(pressureTimer(0, 45, 135, 1485)).toMatchObject({ digits: "9", urgent: true });
    expect(pressureTimer(0, 45, 151, 1501)).toMatchObject({ digits: "11", urgent: false });
    expect(pressureTimer(1, 30, 300, LEFT)).toEqual({ digits: "20", caption: "FUSE 2.0s", sub: "NEXT STEP", urgent: false });
    expect([26, 23, 19, 15].map((f, i) => pressureTimer(i + 2, f, 300, LEFT).caption))
      .toEqual(["FUSE 1.75s · BLAST +1", "FUSE 1.5s · BLAST +2", "FUSE 1.25s · BLAST +3", "FUSE 1.0s · BLAST +4"]);
  });

  it("has no digits when no further step comes this round", () => {
    for (const nextIn of [0, 300]) {
      expect(pressureTimer(5, 15, nextIn, 150)).toEqual({ digits: null, caption: "FUSE 1.0s · BLAST +4", sub: null, urgent: false });
    }
    expect(at({ level: 5, fuse: 15, nextIn: 300, ticksLeft: 150 }, 8000).map((t) => t.s)).toEqual(["FUSE 1.0s · BLAST +4"]);
  });

  it("draws big see-through digits in the centre during play, not in the results or without the data", () => {
    const [digits, caption] = at({}, 8100);
    expect(digits).toMatchObject({ s: "1:12", x: 400, y: 500, style: "#ffffff", alpha: config.pressureTimerAlpha });
    expect(digits.font).toContain(`${config.pressureTimerPx}px`);
    expect(caption.s).toBe("SHORT FUSES IN");
    expect(at({ phase: "results", nextIn: 0 }, 8110).map((t) => t.s).join("|")).not.toMatch(/FUSE|\d:\d\d/);
    expect(at({ level: undefined }, 8120)).toEqual([]);
  });

  it("turns red and beats in the last 10 seconds", () => {
    onSnapshot(null, { round: round({ nextIn: 135 }) }, mockFx(8200));
    const on = centreTexts(8200)[0], off = centreTexts(8200.9)[0];
    expect(on).toMatchObject({ s: "9", style: "#fca5a5" });
    expect(on.alpha).toBeCloseTo(0.6);
    expect(off.alpha).toBeLessThan(0.45);
    expect(parseInt(on.font.slice(5))).toBeGreaterThan(parseInt(off.font.slice(5)));
  });

  it("announces a level when it rises, then returns to the countdown", () => {
    const rise = (from: Record<string, unknown>, to: Record<string, unknown>, time: number) => {
      onSnapshot({ round: round(from) }, { round: round(to) }, mockFx(time));
      return centreTexts(time);
    };
    const one = { level: 1, fuse: 30, nextIn: 300 }, two = { level: 2, fuse: 26, nextIn: 300 };
    const news = (time: number) => {
      const c = badgeCtx();
      drawOverlay(c.ctx, mockFx(time));
      return c.texts.filter((t) => t.x === 400 && t.y > 121 && t.y < 333); // under the HUD band, in the upper third
    };
    expect(rise({ nextIn: 1 }, one, 8300).map((t) => t.s)).toEqual(["20", "FUSE 2.0s", "NEXT STEP"]);
    const first = news(8300);
    expect(first.map((t) => t.s)).toEqual(["SHORT FUSES!", "2.0s"]);
    for (const t of first) expect(t.alpha).toBeCloseTo(0.6);
    expect(news(8300 + config.pressureFlashSeconds - 0.05)[0].alpha).toBeLessThan(0.3);
    expect(news(8300 + config.pressureFlashSeconds + 1)).toEqual([]);
    expect(centreTexts(8300 + config.pressureFlashSeconds + 1).map((t) => t.s)).toEqual(["20", "FUSE 2.0s", "NEXT STEP"]);
    rise(one, two, 8310);
    expect(news(8310).map((t) => t.s)).toEqual(["FUSE 1.75s", "BLAST +1"]);
    // No announcement without a rise, at the end of the round, or for a client that joins late.
    expect(rise(two, two, 8320)[0].s).toBe("20");
    expect(news(8320)).toEqual([]);
    expect(rise(two, { phase: "results", level: 0, nextIn: 0 }, 8330).map((t) => t.s).join("|")).not.toMatch(/FUSE/);
    expect(news(8330)).toEqual([]);
    expect(at(two, 8340)[0].s).toBe("20");
    expect(news(8340)).toEqual([]);
    expect(rise({ level: undefined }, two, 8350)[0].s).toBe("20");
    expect(news(8350)).toEqual([]);
  });

  it("keeps the announcement off the centre and off the rest of the HUD on every screen", () => {
    type Box = { s: string; x: number; y: number; left: number; right: number; top: number; bottom: number; alpha: number };
    const shown: string[] = [];
    for (const [W, H] of [[390, 844], [390, 664], [844, 390], [768, 1024], [1280, 720]]) {
      for (const sinkIn of [0, 300, 45]) for (const dead of [false, true]) {
        const zoom = Math.min(W / (config.cols * config.cell + 24), (H - 90) / (config.rows * config.cell + 24));
        const fx = mockFx(8400);
        const top = (H - config.rows * config.cell * zoom) / 2;
        Object.assign(fx, { me: "a", names: { a: "A long player name", b: "Another long name" } });
        Object.assign(fx.camera, { viewW: W, viewH: H, zoom, worldToScreen: (x: number, y: number) => ({ x: x * zoom, y: top + y * zoom }) });
        const players = Object.fromEntries(["a", "b", "c"].map((id) => [id, ent(id, "player", id === "a" ? { dead, respawn: 30 } : {})]));
        const sink = { sunk: 0, sinkIn };
        onSnapshot({ round: round({ level: 1, fuse: 30, nextIn: 1, ...sink }), ...players }, { round: round({ level: 2, fuse: 26, nextIn: 300, ...sink }), ...players }, fx);
        const boxes: Box[] = [];
        const t: Record<string, unknown> = {};
        const size = () => Number(/(\d+)px/.exec(String(t.font))?.[1]);
        const ctx: any = new Proxy(t, {
          get(_t, prop) {
            if (prop === "measureText") return (s: string) => ({ width: s.length * size() * 0.6 });
            if (prop === "fillText") return (s: string, x: number, y: number, max = Infinity) => {
              const w = Math.min(max, s.length * size() * 0.6);
              const left = t.textAlign === "left" ? x : t.textAlign === "right" ? x - w : x - w / 2;
              boxes.push({ s, x, y, left, right: left + w, top: y - size() / 2, bottom: y + size() / 2, alpha: Number(t.globalAlpha) });
            };
            return () => undefined;
          },
        });
        drawOverlay(ctx, fx);
        const where = `${W}x${H} sinkIn ${sinkIn} dead ${dead}`;
        const news = boxes.filter((b) => /^(FUSE 1\.75s|BLAST \+1|FUSE 1\.75s BLAST \+1)$/.test(b.s));
        for (const n of news) {
          expect(n.alpha, where).toBeCloseTo(0.6);
          expect(Math.abs(n.y - H / 2), where).toBeGreaterThan(H * 0.1);
          if (!dead) expect(n.y, where).toBeLessThan(H / 3);
          expect(n.left, where).toBeGreaterThanOrEqual(0);
          expect(n.right, where).toBeLessThanOrEqual(W);
          for (const o of boxes) {
            if (news.includes(o)) continue;
            expect(n.left < o.right && o.left < n.right && n.top < o.bottom && o.top < n.bottom, `${where}: ${n.s} over ${o.s}`).toBe(false);
          }
        }
        if (news.length) shown.push(where);
        else expect(where).toMatch(/^(844x390|1280x720) /); // wide: the HUD column names the level instead
      }
    }
    expect(shown.length).toBe(18);
  });

  it("draws nothing stronger than 0.6 within 80 px of the centre during an announcement", () => {
    onSnapshot({ round: round({ nextIn: 1 }) }, { round: round({ level: 1, fuse: 30, nextIn: 300 }) }, mockFx(8500));
    const c = badgeCtx();
    drawOverlay(c.ctx, mockFx(8500));
    const near = c.texts.filter((t) => Math.hypot(t.x - 400, t.y - 500) < 80);
    expect(near.length).toBeGreaterThan(0);
    for (const t of near) expect(t.alpha).toBeLessThanOrEqual(0.6);
    expect(c.texts.find((t) => t.s === "SHORT FUSES!")!.y).toBeLessThan(333);
  });
});

describe("reactor", () => {
  const GREEN = "#7cff3a", HOT = "#ffb020";
  const C = config.cell;
  const X = (REACTOR_CX + 0.5) * C, Y = (REACTOR_CY + 0.5) * C;
  const FLOOR = ".".repeat(config.cols * config.rows);
  const reactor = (range: number, grow: number) =>
    ent(REACTOR_ID, "bomb", { type: REACTOR_BOMB, owner: "", range, grow, fuse: 1e6, fuseMax: 1e6, cx: REACTOR_CX, cy: REACTOR_CY, dx: 0, dy: 0, slide: 0 }, X, Y);
  const round = (more: Record<string, unknown> = {}) => {
    const r = roundEnt();
    Object.assign(r.data as object, { reactorIn: 0, ...more });
    return r;
  };

  /** Records stroked arcs, floor rects, texts and evenodd clips. */
  function recCtx() {
    const arcs: { x: number; y: number; r: number; from: number; to: number; style: string }[] = [];
    const rects: { x: number; y: number; w: number; h: number; style: string; alpha: number }[] = [];
    const texts: { s: string; x: number; y: number }[] = [];
    const clips: { x: number; y: number }[] = [];
    const images: { img: unknown; x: number; y: number }[] = [];
    let cur = { x: 0, y: 0, r: 0, from: 0, to: 0 };
    const ctx: any = new Proxy({ globalAlpha: 1 } as Record<string, unknown>, {
      get(t, prop) {
        if (prop === "globalAlpha") return t.globalAlpha;
        if (prop === "arc") return (x: number, y: number, r: number, from: number, to: number) => { cur = { x, y, r, from, to }; };
        if (prop === "stroke") return () => { arcs.push({ ...cur, style: String(t.strokeStyle) }); };
        if (prop === "drawImage") return (img: unknown, x: number, y: number) => { images.push({ img, x, y }); };
        if (prop === "clip") return () => { clips.push({ x: cur.x, y: cur.y }); };
        if (prop === "fillRect") return (x: number, y: number, w: number, h: number) => { rects.push({ x, y, w, h, style: String(t.fillStyle), alpha: Number(t.globalAlpha) }); };
        if (prop === "fillText") return (s: string, x: number, y: number) => { texts.push({ s, x, y }); };
        if (prop === "measureText") return () => ({ width: 50 });
        if (prop === "createRadialGradient") return () => ({ addColorStop() {} });
        return () => undefined;
      },
    });
    return { ctx, arcs, rects, texts, clips, images };
  }
  /** Draws a whole frame of these entities. */
  function frame(ents: Ents, time = 9000) {
    const c = recCtx();
    const fx = mockFx(time);
    onSnapshot(null, ents, fx);
    drawBackground(c.ctx, fx);
    for (const e of Object.values(ents)) drawEntity(c.ctx, e, fx);
    drawOverlay(c.ctx, fx);
    return c;
  }
  const inCell = (c: ReturnType<typeof frame>) => c.texts.filter((t) => Math.hypot(t.x - X, t.y - Y) < 5).map((t) => t.s);
  /** The part of the green or orange progress ring that is filled, 0 without one. */
  const filled = (c: ReturnType<typeof frame>, color: string) =>
    Math.max(0, ...c.arcs.filter((a) => a.style === color && a.from === -Math.PI / 2).map((a) => (a.to - a.from) / (Math.PI * 2)));

  beforeEach(() => {
    vi.stubGlobal("document", { createElement: () => ({ width: 0, height: 0, getContext: () => recCtx().ctx }) });
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it("is green with its range on it, unlike a bomb, and looks the same whatever its fuse", () => {
    for (const range of [2, 5]) {
      const c = frame({ round: round(), [REACTOR_ID]: reactor(range, 90) });
      expect(inCell(c)).toEqual([String(range)]);
      expect(c.arcs.map((a) => a.style)).toContain(GREEN);
      expect(c.arcs.map((a) => a.style)).not.toContain("#d6c7a1"); // no fuse cord
    }
    const bomb = frame({ round: round(), b: ent("b", "bomb", { owner: "a", fuse: 25, fuseMax: 45 }, X, Y) });
    expect(inCell(bomb)).toEqual([]);
    expect(bomb.arcs.map((a) => a.style)).not.toContain(GREEN);
    expect(bomb.arcs.map((a) => a.style)).toContain("#d6c7a1");
    const e = reactor(3, 90);
    const short = { ...e, data: { ...(e.data as object), fuse: 5 } } as Entity;
    expect(frame({ round: round(), [REACTOR_ID]: short }).arcs).toEqual(frame({ round: round(), [REACTOR_ID]: e }).arcs);
  });

  it("fills its ring as the next +1 comes closer, and shows a full orange one at the maximum", () => {
    const T = config.reactorGrowTicks, MAX = config.reactorMaxRange;
    expect(reactorCharge(2, T)).toEqual({ share: 0, full: false });
    expect(reactorCharge(2, T / 4)).toEqual({ share: 0.75, full: false });
    expect(reactorCharge(MAX, 0)).toEqual({ share: 1, full: true });
    const at = (range: number, grow: number) => frame({ round: round(), [REACTOR_ID]: reactor(range, grow) });
    expect(filled(at(2, T), GREEN)).toBe(0);
    expect(filled(at(2, T / 4), GREEN)).toBeCloseTo(0.75);
    expect(filled(at(MAX, 0), HOT)).toBeCloseTo(1);
    expect(filled(at(MAX, 0), GREEN)).toBe(0);
  });

  it("hints its reach over bricks, up to walls, water and the border", () => {
    expect(reactorReach(FLOOR, 2).map((a) => a.length)).toEqual([2, 2, 2, 2]);
    expect(reactorReach(FLOOR, 6).map((a) => a.length)).toEqual([6, 6, 5, 5]); // the last cell up and down is the border
    const put = (cx: number, cy: number, t: string) => { const i = cy * config.cols + cx; return FLOOR.slice(0, i) + t + FLOOR.slice(i + 1); };
    expect(reactorReach(put(REACTOR_CX + 2, REACTOR_CY, "#"), 4)[0]).toHaveLength(1);
    expect(reactorReach(put(REACTOR_CX + 2, REACTOR_CY, WATER), 4)[0]).toHaveLength(1);
    expect(reactorReach(put(REACTOR_CX + 2, REACTOR_CY, "b"), 4)[0]).toHaveLength(4);

    const wash = (ents: Ents) => frame(ents).rects.filter((r) => r.style === GREEN && r.w === C && r.h === C);
    const cells = wash({ round: round(), [REACTOR_ID]: reactor(3, 90) });
    expect(cells).toHaveLength(12);
    for (const r of cells) expect(r.alpha).toBeLessThanOrEqual(0.12);
    expect(wash({ round: round() })).toEqual([]);
  });

  it("counts down to the next one on its cell, during play only", () => {
    const T = config.reactorRespawnTicks;
    const wait = (reactorIn: number, more: Record<string, unknown> = {}) => frame({ round: round({ reactorIn, ...more }) });
    expect(inCell(wait(T))).toEqual([String(T / config.tickHz)]);
    expect(inCell(wait(16))).toEqual(["2"]);
    expect(inCell(wait(15))).toEqual(["1"]);
    expect(filled(wait(T), GREEN)).toBe(0);
    expect(filled(wait(T / 5), GREEN)).toBeCloseTo(0.8);
    for (const none of [wait(0), wait(100, { phase: "results" })]) {
      expect(inCell(none)).toEqual([]);
      expect(none.arcs.map((a) => a.style)).not.toContain(GREEN);
    }
  });

  it("keeps the calm pressure digits off the reactor and its respawn marker", () => {
    const pressure = { level: 0, fuse: 45, nextIn: 900, ticksLeft: 2000 };
    expect(frame({ round: round(pressure), [REACTOR_ID]: reactor(2, 90) }).clips).toEqual([{ x: X, y: Y }]);
    expect(frame({ round: round({ ...pressure, reactorIn: 60 }) }).clips).toEqual([{ x: X, y: Y }]);
    expect(frame({ round: round(pressure) }).clips).toEqual([]);
    // The last seconds before a step are shown whole.
    expect(frame({ round: round({ ...pressure, nextIn: 60 }), [REACTOR_ID]: reactor(2, 90) }).clips).toEqual([]);
  });

  it("does not draw the spectator camera, alone or next to bombs", () => {
    const p = ent("p", "player", { ko: 1 }, 60, 60);
    const near = ent("b", "bomb", { owner: "p" }, X + C, Y);
    onSnapshot(null, { round: round() }, mockFx(9100));
    expect(spectateTarget([reactor(2, 90), p], {}, mockFx(9100))).toEqual({ x: 60, y: 60, focus: "p" });
    expect(spectateTarget([reactor(2, 90), near, p], {}, mockFx(9100))).toEqual({ x: X + C, y: Y, focus: "p" });
  });

  it("appears without the click of an own bomb, for spectators too", () => {
    const fx = mockFx(9200); // me is ""
    onSnapshot({ round: round() }, { round: round(), [REACTOR_ID]: reactor(2, 90) }, fx);
    expect(fx.sfx.play).not.toHaveBeenCalled();
  });

  it("stands on open floor before the first tiles arrive", () => {
    const c = frame({ round: ent("round", "round", { phase: "play", round: 1 }) });
    const at = (cx: number, cy: number) => c.images.find((m) => m.x === cx * C && m.y === cy * C)?.img;
    const wallAt = (cx: number, cy: number) => at(cx, cy) !== at(1, 1) && at(cx, cy) !== at(1, 2); // the two floor tiles
    for (const dx of [-1, 0, 1]) expect(wallAt(REACTOR_CX + dx, REACTOR_CY)).toBe(false);
    expect(wallAt(REACTOR_CX - 3, REACTOR_CY)).toBe(true);
  });
});

describe("spilled bombs", () => {
  const MAX = config.spillFuseTicks;
  const RED = "#ff4a1a";
  const spill = (more: Record<string, unknown> = {}, x = 100, y = 100) =>
    ent("s", "bomb", { type: SPILL_BOMB, owner: "a", rootOwner: "k", fuse: MAX, fuseMax: MAX, cx: Math.floor(x / config.cell), cy: Math.floor(y / config.cell), dx: 0, dy: 0, slide: 0, ...more }, x, y);

  /** Records filled and stroked arcs, chevrons (three-point strokes) and the gradient stops. */
  function recCtx() {
    const arcs: { op: string; style: string; r: number; w: number }[] = [];
    const stops: string[] = [];
    let r = 0, pts = 0, chevrons = 0;
    const ctx: any = new Proxy({ globalAlpha: 1 } as Record<string, unknown>, {
      get(t, prop) {
        if (prop === "globalAlpha") return t.globalAlpha;
        if (prop === "beginPath") return () => { r = 0; pts = 0; };
        if (prop === "moveTo" || prop === "lineTo") return () => { pts++; };
        if (prop === "arc") return (_x: number, _y: number, rr: number) => { r = rr; };
        if (prop === "fill") return () => { arcs.push({ op: "fill", style: String(t.fillStyle), r, w: 0 }); };
        if (prop === "stroke") return () => {
          arcs.push({ op: "stroke", style: String(t.strokeStyle), r, w: Number(t.lineWidth) });
          if (pts === 3 && t.strokeStyle === "#ffffff" && Number(t.globalAlpha) < 0.4) chevrons++;
        };
        if (prop === "measureText") return () => ({ width: 50 });
        if (prop === "createRadialGradient") return () => ({ addColorStop(_o: number, c: string) { stops.push(c); }, toString: () => "gradient" });
        return () => undefined;
      },
    });
    return { ctx, arcs, stops, chevrons: () => chevrons };
  }
  function draw(e: Entity, time = 0, me = "") {
    const c = recCtx();
    const fx = mockFx(time);
    fx.me = me;
    drawEntity(c.ctx, e, fx);
    return c;
  }
  /** A whole frame with nobody on the scoreboard: spilled bombs are drawn by the overlay. */
  function frame(list: Entity[], time = 0) {
    onSnapshot(null, { round: roundEnt() }, mockFx(time));
    const c = recCtx();
    for (const e of list) drawEntity(c.ctx, e, mockFx(time));
    drawOverlay(c.ctx, mockFx(time));
    return c;
  }

  beforeEach(() => {
    vi.stubGlobal("document", { createElement: () => ({ width: 0, height: 0, getContext: () => recCtx().ctx }) });
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it("swells while its warning ring closes onto it", () => {
    expect(spillScale(MAX, MAX)).toBeCloseTo(1.15);
    expect(spillScale(0, MAX)).toBeCloseTo(1.3);
    for (let f = MAX; f > 0; f--) expect(spillRing(f - 1, MAX, 14)).toBeLessThan(spillRing(f, MAX, 14));
    expect(spillRing(0, MAX, 14)).toBeCloseTo(14 * 1.3);
    const ring = (fuse: number) => frame([spill({ fuse })]).arcs.find((a) => a.op === "stroke" && a.style === "#ffffff" && a.w === 5)!.r;
    expect(ring(MAX)).toBeCloseTo(spillRing(MAX, MAX, 14));
    expect(ring(1)).toBeCloseTo(spillRing(1, MAX, 14));
  });

  it("is drawn in the owner's colour with a thick white rim, unlike a normal bomb", () => {
    const { arcs } = frame([spill()]);
    const body = arcs.find((a) => a.op === "fill" && a.style === playerColor("a"))!;
    expect(body.r).toBeCloseTo(14 * 1.15);
    expect(arcs.some((a) => a.op === "stroke" && a.style === "#ffffff" && a.r === body.r && a.w >= 3)).toBe(true);
    const normal = frame([spill({ type: "normal" })]).arcs;
    expect(normal.some((a) => a.style === playerColor("a"))).toBe(false);
    // Without an owner: the normal bomb's dark body.
    expect(frame([spill({ owner: "" })]).arcs.some((a) => a.op === "fill" && a.style === "#1f2638")).toBe(true);
  });

  it("flashes at least 12 times a second", () => {
    let flashes = 0, was = false;
    for (let i = 0; i < 1000; i++) {
      const hot = !frame([spill()], i / 1000).arcs.some((a) => a.op === "fill" && a.style === playerColor("a"));
      if (hot && !was) flashes++;
      was = hot;
    }
    expect(flashes).toBeGreaterThanOrEqual(12);
  });

  it("bursts once in the owner's colour, without the click of a placed bomb", () => {
    const snap = (prev: Ents, e: Entity) => {
      const fx = mockFx(9500);
      fx.me = "a";
      onSnapshot({ round: roundEnt(), ...prev }, { round: roundEnt(), s: e }, fx);
      return { emits: fx.particles.emit.mock.calls.map((c: any[]) => c[0]), sounds: fx.sfx.play.mock.calls };
    };
    const fresh = snap({}, spill());
    expect(fresh.sounds).toEqual([]);
    expect(fresh.emits).toEqual([expect.objectContaining({ x: 100, y: 100, color: playerColor("a") })]);
    const { count, life, lifeJitter } = fresh.emits[0];
    expect(count).toBeGreaterThanOrEqual(10);
    expect(count).toBeLessThanOrEqual(14);
    expect(life * (1 + lifeJitter)).toBeLessThanOrEqual(0.4);
    expect(snap({ s: spill() }, spill({ fuse: MAX - 1 })).emits).toEqual([]);
    expect(snap({}, spill({ type: "normal" })).sounds).toHaveLength(1);
  });

  it("leaves the owner's pips full, but still blocks the slide guide", () => {
    const a = ent("a", "player", { bombs: 1, fx: 1, fy: 0 });
    const look = (e: Entity) => {
      onSnapshot(null, { round: roundEnt(), a, s: e }, mockFx(9600));
      const c = draw(a, 9600, "a");
      return { ready: c.arcs.filter((p) => p.op === "fill" && p.style === "#0b0e14" && p.r === 4.2).length, marks: c.chevrons() };
    };
    expect(look(spill({}, 380, 380))).toEqual({ ready: 1, marks: 3 });
    expect(look(spill({}, 180, 100))).toEqual({ ready: 1, marks: 1 }); // two cells ahead
    expect(look(spill({ type: "normal" }, 380, 380))).toEqual({ ready: 0, marks: 0 });
  });

  it("does not pull the spectator camera", () => {
    const p = ent("p", "player", { ko: 1 }, 60, 60);
    onSnapshot(null, { round: roundEnt() }, mockFx(9700));
    expect(spectateTarget([spill(), p], {}, mockFx(9700))).toEqual({ x: 60, y: 60, focus: "p" });
  });

  const boom = (more: Record<string, unknown> = {}) =>
    ent("z", "blast", { owner: "k", ticksLeft: config.blastTicks, cx: 2, cy: 2, up: 1, down: 2, left: 0, right: 3, spill: "a", ...more });
  /** The outline of the cross and the shockwave (r > 0) in the victim's colour. */
  const inColor = (c: ReturnType<typeof recCtx>) => c.arcs.filter((a) => a.op === "stroke" && a.style === playerColor("a") && a.w >= 5);

  it("warns with a white ring and the owner's colour on a dark disc, over fire and never in red", () => {
    const { arcs } = frame([spill(), boom({ spill: undefined })]);
    const ring = arcs.findIndex((a) => a.op === "stroke" && a.style === "#ffffff" && a.w === 5);
    const inner = arcs.find((a) => a.op === "stroke" && a.style === playerColor("a"))!;
    expect(arcs.some((a) => a.op === "stroke" && a.style === RED)).toBe(false);
    expect(inner.r).toBeLessThan(arcs[ring].r);
    expect(inner.w).toBeLessThan(5);
    expect(arcs.some((a) => a.op === "fill" && a.style === "#0b0e14" && a.r >= spillRing(MAX, MAX, 14) + 2.5)).toBe(true);
    // The blast comes later in the frame's entity list and is still under the bomb.
    expect(arcs.findIndex((a) => a.style === "#ff4d1a")).toBeGreaterThanOrEqual(0);
    expect(ring).toBeGreaterThan(arcs.map((a) => a.style).lastIndexOf("#fff3b0"));
  });

  it("blasts white-hot in the victim's colour over normal fire, not in orange", () => {
    const { arcs } = frame([boom(), { ...boom({ spill: undefined }), id: "n" }]);
    const core = arcs.findIndex((a) => a.op === "fill" && a.style === "#ffffff");
    const line = arcs.findIndex((a) => a.op === "stroke" && a.style === playerColor("a") && a.r === 0);
    expect(core).toBeGreaterThan(arcs.map((a) => a.style).lastIndexOf("#fff3b0"));
    expect(line).toBeGreaterThan(core);
    expect(inColor({ arcs } as ReturnType<typeof recCtx>).some((a) => a.r > 0)).toBe(true);
    expect(frame([boom()]).arcs.some((a) => a.style === "#ff4d1a")).toBe(false);
    expect(inColor(frame([boom({ spill: undefined })]))).toEqual([]);
  });

  it("leaves a fading cross and a growing shockwave after the blast is gone, for a moment, and not into the next round", () => {
    const start = (t: number) => {
      onSnapshot({ round: roundEnt() }, { round: roundEnt(), z: boom() }, mockFx(t));
      return Math.max(...inColor(frame([boom()], t + 0.13)).map((a) => a.r)); // drawn a little after its snapshot
    };
    const first = start(9800);
    const later = inColor(frame([], 9800.13 + 0.55));
    expect(later.some((a) => a.r === 0)).toBe(true);
    const wave = Math.max(...later.map((a) => a.r));
    expect(wave).toBeGreaterThan(first);
    expect(wave).toBeGreaterThan(3.5 * config.cell); // past the tip of the longest arm
    expect(inColor(frame([], 9800.13 + 0.65))).toEqual([]);

    start(9810);
    const over = ent("round", "round", { ...(roundEnt().data as object), phase: "results" });
    onSnapshot({ round: over }, { round: roundEnt() }, mockFx(9810.2));
    expect(inColor(frame([], 9810.2))).toEqual([]);
  });

  it("booms deeper than a normal blast and shakes the screen for spectators too", () => {
    const pitch = (e: Entity) => {
      const fx = mockFx(9820);
      fx.camera.shake = vi.fn();
      onSnapshot({ round: roundEnt() }, { round: roundEnt(), z: e }, fx);
      expect(fx.sfx.play).toHaveBeenCalledTimes(1);
      return { pitch: fx.sfx.play.mock.calls[0][1].pitch, shakes: fx.camera.shake.mock.calls.length };
    };
    const own = pitch(boom());
    expect(own.shakes).toBe(1);
    expect(own.pitch).toBeLessThan(pitch(boom({ spill: undefined })).pitch - 0.2);
  });

  it("names the event once per victim with the number of bombs, over the popup of the knockout", () => {
    const victim = (id: string, deaths: number, x: number) => ent(id, "player", { deaths, killer: deaths ? "k" : "", dead: deaths > 0 }, x, 300);
    const bomb = (id: string, owner: string, x: number) => ({ ...spill({ owner }, x, 300), id });
    onSnapshot(
      { round: roundEnt(), a: victim("a", 0, 300), b: victim("b", 0, 380) },
      { round: roundEnt(), a: victim("a", 1, 300), b: victim("b", 1, 380), s1: bomb("s1", "a", 300), s2: bomb("s2", "a", 260), s3: bomb("s3", "b", 380) },
      mockFx(9900),
    );
    const texts = (time: number) => {
      const c = badgeCtx();
      drawOverlay(c.ctx, mockFx(time));
      return c.texts;
    };
    const now = texts(9900);
    const spills = now.filter((t) => t.s.startsWith("SPILL"));
    expect(spills.map((t) => [t.s, t.style]).sort()).toEqual([["SPILL +1", playerColor("b")], ["SPILL +2", playerColor("a")]]);
    expect(Math.abs(spills[0].y - spills[1].y)).toBeGreaterThanOrEqual(28); // neighbours do not cover each other
    for (const t of spills) expect(Number(/(\d+)px/.exec(t.font)![1])).toBeGreaterThanOrEqual(26);
    const ko = now.find((t) => t.s === "+1 player")!;
    expect(ko.y - Math.max(...spills.map((t) => t.y))).toBeGreaterThanOrEqual(25);
    const late = texts(9901.2).filter((t) => t.s === "SPILL +2");
    expect(late).toHaveLength(1);
    expect(late[0].alpha).toBeGreaterThan(0.6);
    expect(late[0].y).toBeLessThan(spills.find((t) => t.s === "SPILL +2")!.y);
    expect(texts(9902).some((t) => t.s.startsWith("SPILL"))).toBe(false);
  });

  it("shows only the newest of them on one spot", () => {
    const fall = (id: string, x: number, time: number) => onSnapshot({ round: roundEnt() }, { round: roundEnt(), [id]: { ...spill({ owner: id }, x, 300), id } }, mockFx(time));
    onSnapshot({ round: ent("round", "round", { phase: "results", round: 1 }) }, { round: roundEnt() }, mockFx(9930));
    fall("a", 300, 9930);
    fall("b", 340, 9930.1);
    const c = badgeCtx();
    drawOverlay(c.ctx, mockFx(9930.1));
    expect(c.texts.filter((t) => t.s === "SPILL +1").map((t) => t.style)).toEqual([playerColor("b")]);
  });

  it("keeps the texts of neighbouring spills apart when many players spill at once", () => {
    const ids = ["a", "b", "c", "d", "e"];
    const spills = Object.fromEntries(ids.map((id, i) => [`s${id}`, { ...spill({ owner: id }, 180 + i * 80, 300), id: `s${id}` }]));
    onSnapshot({ round: ent("round", "round", { phase: "results", round: 1 }) }, { round: roundEnt() }, mockFx(9940));
    onSnapshot({ round: roundEnt() }, { round: roundEnt(), ...spills }, mockFx(9940));
    const c = badgeCtx();
    drawOverlay(c.ctx, mockFx(9940));
    const shown = c.texts.filter((t) => t.s === "SPILL +1").sort((a, b) => a.x - b.x);
    expect(shown.map((t) => t.x)).toEqual(ids.map((_, i) => 180 + i * 80));
    for (let i = 1; i < shown.length; i++) expect(Math.abs(shown[i].y - shown[i - 1].y)).toBeGreaterThanOrEqual(28);
  });

  it("names a spill in the top row under the bomb, clear of the timer and the sink countdown", () => {
    onSnapshot({ round: roundEnt() }, { round: roundEnt(), s: spill({}, 300, 60) }, mockFx(9950));
    for (const time of [9950, 9951.2]) {
      const c = badgeCtx();
      drawOverlay(c.ctx, mockFx(time));
      const text = c.texts.find((t) => t.s === "SPILL +1")!;
      expect(text.y).toBeGreaterThan(60 + 40);
      expect(text.y).toBeLessThan(60 + 100);
    }
  });
});
