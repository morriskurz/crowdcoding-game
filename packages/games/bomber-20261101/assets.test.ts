import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Camera } from "@tcg/kit";
import { createWorld, joinPlayer, runTick, type Entity } from "@tcg/shared";
import type * as Assets from "./assets.js";
import { barAlphas, barFill, barLabel, bombSlot, chargeShare, closeUpFor, crumbleGlow, crumbleStage, drawBackground, drawEntity, drawOverlay, GOAL_TEXT, heavyRing, hudLayout, nameStyle, onSnapshot, placeText, playerColor, potatoFuse, potatoScale, reactorCharge, reactorReach, sealing, sinkBar, spectateTarget, spillRing, spillScale, statusLine, type Box, type Obstacle } from "./assets.js";
import { config } from "./config.js";
import { CRATER, HEAVY_BOMB, PILLAR, POTATO_BOMB, REACTOR_BOMB, REACTOR_CX, REACTOR_CY, REACTOR_ID, REVENGE_BOMB, ringOf, rules, SHIELD_PICKUP, SPEED_PICKUP, SPILL_BOMB, SWAP_ID, SWAP_PICKUP, TRIGGER_COST_TICKS, WATER } from "./rules.js";

type Ents = Record<string, Entity>;

const SCREENS = [[390, 844], [360, 640], [800, 600], [1024, 768], [1280, 720], [1920, 1080], [844, 390], [853, 480], [688, 387], [768, 1024], [600, 600]];
const MORE_SCREENS = [[375, 667], [390, 664], [412, 915], [667, 375], [932, 430], [2560, 1080]];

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

/** prev/next maps where `n` victims die to killer `k` for `n` credited knockouts. */
function scenario(n: number): { prev: Ents; next: Ents } {
  const prev: Ents = { round: roundEnt(), k: ent("k", "player", { deaths: 0, ko: 0 }, 300, 300) };
  const next: Ents = { round: roundEnt(), k: ent("k", "player", { deaths: 0, ko: 0, pend: n }, 300, 300) };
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

describe("mass knockout flash", () => {
  it("flashes the whole screen briefly after 5 knockouts by one player in one snapshot", () => {
    const fx = mockFx(100);
    const { prev, next } = scenario(5);
    onSnapshot(prev, next, fx);
    const early = mockCtx();
    drawOverlay(early.ctx, mockFx(100.1));
    expect(fullFlash(early.fills)).toBe(true);
    const late = mockCtx();
    drawOverlay(late.ctx, mockFx(100.4));
    expect(fullFlash(late.fills)).toBe(false);
  });

  it("does not flash with only 4 knockouts", () => {
    const fx = mockFx(200);
    const { prev, next } = scenario(4);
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
    const rects: { style: string; w: number; h: number }[] = [];
    const state: Record<string, unknown> = {};
    const ctx: any = new Proxy(state, {
      get(t, prop) {
        if (prop === "fillText") return (s: string) => { texts.push(s); };
        if (prop === "fillRect") return (_x: number, _y: number, w: number, h: number) => { rects.push({ style: String(t.fillStyle), w, h }); };
        if (prop === "stroke") return () => { strokes.push(String(t.strokeStyle)); };
        if (prop === "measureText") return () => ({ width: 50 });
        if (prop === "createRadialGradient") return () => ({ addColorStop() {} });
        return () => undefined;
      },
    });
    return { ctx, texts, strokes, rects };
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
    expect(blast.texts).toEqual([]); // its plus is a shape: a white upright and a white crossbar
    expect(blast.rects.filter((r) => r.style === "#ffffff").map((r) => r.w > r.h)).toEqual([true, false]);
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

  it("puts a bubble around a living carrier only, outside the leader's ring, and lifts the bomb bar and name over it", () => {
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

const BAR = { w: 48, h: 13, pad: 1.5, back: "#080b12", dim: "#38445e", lit: "#b4d4ff", gold: "#ffc21a", flash: "#ffffff", price: "#ff5a1f", debt: "#ff1f3d", saved: "#24e845", refund: "#a6ffb4" };
const BAR_IN = BAR.w - 2 * BAR.pad;
type Rect = { style: string; x: number; y: number; w: number; h: number; alpha: number };
type Bar = { x: number; y: number; rects: Rect[]; glows: number[]; labels: string[]; outlines: string[]; textAt: number[]; font: string };

/** The bars the overlay draws for the entities drawn in the same frame; x, y: the upper left corner on screen. */
function barsOf(list: Entity[], time: number, me = ""): Bar[] {
  const bars: Bar[] = [];
  let at = { x: 0, y: 0 }, open: Bar | null = null, glows: number[] = [];
  const ctx: any = new Proxy({ globalAlpha: 1 } as Record<string, unknown>, {
    get(t, prop) {
      if (prop === "save") return () => { glows = []; at = { x: 0, y: 0 }; };
      if (prop === "restore") return () => { open = null; };
      if (prop === "translate") return (x: number, y: number) => { at = { x, y }; };
      if (prop === "fill") return () => { if (t.fillStyle === BAR.back) bars.push(open = { ...at, rects: [], glows, labels: [], outlines: [], textAt: [], font: "" }); };
      if (prop === "fillRect") return (x: number, y: number, w: number, h: number) => { open?.rects.push({ style: String(t.fillStyle), x, y, w, h, alpha: Number(t.globalAlpha) }); };
      if (prop === "drawImage") return (_i: unknown, x: number, _y: number, w: number) => { glows.push(x + w / 2); }; // also those under the plate
      if (prop === "strokeText") return (s: string) => { open?.outlines.push(`${s} ${t.strokeStyle}`); };
      if (prop === "fillText") return (s: string, x: number) => { if (open) { open.labels.push(`${s} ${t.fillStyle}`); open.textAt.push(x); open.font = String(t.font); } };
      if (prop === "measureText") return () => ({ width: 50 });
      if (prop === "createRadialGradient" || prop === "createLinearGradient") return () => ({ addColorStop() {} });
      return prop in t ? t[prop as string] : () => undefined;
    },
  });
  const sprite: any = new Proxy({}, { get: () => () => ({ addColorStop() {} }), set: () => true }); // apart from the screen
  vi.stubGlobal("document", { createElement: () => ({ width: 0, height: 0, getContext: () => sprite }) });
  const fx = Object.assign(mockFx(time), { me });
  for (const e of list) drawEntity(ctx, e, fx);
  bars.length = 0;
  drawOverlay(ctx, fx);
  return bars;
}
/** The rects of a colour, without empty ones. */
const painted = (bar: Bar, style: string) => bar.rects.filter((k) => k.style === style && Math.abs(k.w) > 1e-6);
/** How much of the bar is painted in a colour, in ticks of a recharge. */
const ticksOf = (bar: Bar, style: string) => (painted(bar, style).reduce((n, k) => n + k.w, 0) / BAR_IN) * config.extraBombTicks;

describe("bomb bar", () => {
  const T = config.extraBombTicks, HZ = config.tickHz, COST = TRIGGER_COST_TICKS;
  afterEach(() => { vi.unstubAllGlobals(); });

  const bomb = (id: string, owner: string, type = "normal", x = 380) => ent(id, "bomb", { owner, type }, x, 380);
  const player = (data: Record<string, unknown>) => ent("a", "player", data);
  const READY = { bombs: 1, extraIn: 0 };
  const charging = (extraIn: number, more = {}) => ({ bombs: 0, extraIn, walked: 0, walkCut: 0, steps: 0, ...more });
  let now = 120000;
  const round = (tick = 0, more: Record<string, unknown> = {}) => ent("round", "round", { ...(roundEnt().data as object), ticksLeft: 2000 - tick, ...more });
  const byId = (list: Entity[]) => Object.fromEntries(list.map((b) => [b.id, b]));
  /** The one bar of player "a" after a snapshot with these data and bombs. */
  function bar(data: Record<string, unknown>, bombs: Entity[] = []): Bar {
    now += 10;
    const a = player(data);
    onSnapshot(null, { round: round(), a, ...byId(bombs) }, mockFx(now));
    const bars = barsOf([a], now);
    expect(bars).toHaveLength(1);
    return bars[0];
  }
  const fill = (b: Bar) => ticksOf(b, BAR.lit);
  const flash = (b: Bar) => ticksOf(b, BAR.flash);
  const text = (b: Bar) => b.labels.map((l) => l.split(" ")[0]);
  /** From one snapshot to the next, `ticks` later. Returns the bar `s` seconds after it. */
  function change(from: Record<string, unknown>, to: Record<string, unknown>, ticks = 1, before: Entity[] = [], after: Entity[] = [], more: Record<string, unknown> = {}) {
    now += 10;
    onSnapshot(null, { round: round(), a: player(from), ...byId(before) }, mockFx(now));
    onSnapshot({ round: round(), a: player(from), ...byId(before) }, { round: round(ticks, more), a: player(to), ...byId(after) }, mockFx(now));
    const t = now;
    return (s: number) => barsOf([player(to)], t + s)[0];
  }
  const boom = ent("x", "blast", { owner: "a", ticksLeft: 8, up: 0, down: 0, left: 0, right: 0 }, 380, 380);

  it("knows how much of the bar each state fills, and with what", () => {
    expect(barFill("ready", 1)).toEqual({ lit: 1, gold: 0, green: 0 });
    expect(barFill("out", 1)).toEqual({ lit: 0, gold: 0, green: 0 });
    expect(barFill("out", 1, 0.4)).toEqual({ lit: 0, gold: 0.4, green: 0 });
    expect(barFill("out", 1, 1)).toEqual({ lit: 0, gold: 1, green: 0 });
    for (const [share, lit] of [[-1, 0], [0, 0], [0.05, 0.05], [0.975, 0.975], [1, 1], [2, 1]]) expect(barFill("charging", share, 1, 0.5)).toEqual({ lit, gold: 0, green: 0 });
    for (const [saved, green] of [[-1, 0], [0.25, 0.25], [1, 1], [2, 1]]) {
      expect(barFill("ready", 1, 0, saved)).toEqual({ lit: 1, gold: 0, green });
      expect(barFill("out", 1, 0.4, saved)).toEqual({ lit: 0, gold: 0.4, green });
    }
  });

  it("is ready, out or charging", () => {
    expect(bombSlot(1, false, 0).state).toBe("ready");
    expect(bombSlot(1, true, 0).state).toBe("out");
    expect(bombSlot(0, false, T / 4)).toEqual({ state: "charging", share: 0.75 });
    expect(bombSlot(0, false, 2 * T).share).toBe(0);
  });

  it("is one plain bar per living player at one place in every state, with a mark at every whole second", () => {
    const states: Array<[Record<string, unknown>, Entity[]]> = [
      [READY, []], [READY, [bomb("b", "a")]], [{ ...READY, charge: 9 }, [bomb("b", "a")]], [READY, [bomb("b", "a", HEAVY_BOMB)]],
      [charging(T + COST), []], [charging(T), []], [charging(T / 4), []], [charging(1), []],
    ];
    for (const [data, bombs] of states) {
      const b = bar(data, bombs), name = JSON.stringify(data);
      expect([b.x, b.y], name).toEqual([100 - BAR.w / 2, 100 - 14 - 3 - BAR.h]);
      expect(painted(b, BAR.dim).map((k) => [k.x, k.w]), name).toEqual([[BAR.pad, BAR_IN]]);
      for (const style of [BAR.lit, BAR.gold, BAR.price, BAR.debt]) {
        const parts = painted(b, style);
        expect(parts.length, name).toBeLessThanOrEqual(1); // no gaps
        for (const k of parts) expect([k.x, k.w > 0]).toEqual([BAR.pad, true]);
      }
      const marks = painted(b, BAR.back);
      expect(marks).toHaveLength(Math.ceil(T / HZ) - 1);
      const at = marks.map((k) => ((k.x + k.w / 2 - BAR.pad) / BAR_IN) * T).sort((p, q) => p - q);
      for (const [i, m] of at.reverse().entries()) expect(m, name).toBeCloseTo(T - (i + 1) * HZ);
      expect(b.rects.slice(-marks.length), name).toEqual(marks); // over the fill
      now += 1;
      onSnapshot(null, { round: round(), a: player({ ...data, dead: true }), ...byId(bombs) }, mockFx(now));
      expect(barsOf([player({ ...data, dead: true, respawn: 40 })], now)).toEqual([]); // a ghost has none, so no label either
    }
    expect(barsOf(["p", "q", "r"].map((id, i) => ent(id, "player", READY, 100 + 100 * i)), now + 1)).toHaveLength(3);
    expect(barsOf([], now + 2)).toEqual([]);
  });

  it("tells the whole seconds left while it recharges, in one outlined label in its middle", () => {
    for (const left of [T, 46, 45, 16, 15, 1, T + 1, T + COST]) {
      const b = bar(charging(left)), s = `${Math.ceil(left / HZ)}s`;
      expect([b.labels, b.outlines, b.textAt], `${left}`).toEqual([[`${s} #ffffff`], [`${s} ${BAR.back}`], [BAR.w / 2]]);
      expect(Number(/(\d+)px/.exec(b.font)![1])).toBeGreaterThanOrEqual(12);
    }
    expect([60, 46, 45, 16, 15, 1, 0].map((n) => barLabel("charging", n))).toEqual(["4s", "4s", "3s", "2s", "1s", "1s", ""]);
  });

  it("has no label when the bomb is ready, out, being charged or heavy", () => {
    for (const [data, bombs] of [
      [READY, []], [READY, [bomb("b", "a")]], [{ ...READY, charge: 9 }, [bomb("b", "a")]], [READY, [bomb("b", "a", HEAVY_BOMB)]],
    ] as Array<[Record<string, unknown>, Entity[]]>) {
      const b = bar(data, bombs);
      expect([b.labels, b.outlines], JSON.stringify(data)).toEqual([[], []]);
    }
    expect(barLabel("ready", 9) + barLabel("out", 9)).toBe("");
  });

  it("shows the real time left at once after every cut, in fill and label", () => {
    for (const [from, to] of [
      [charging(T - 1), charging(T - 2 - config.crateCutTicks)], // a crate
      [charging(T - 7, { walked: 35 }), charging(T - 11, { steps: 1, walkCut: 3 })], // a tile
      [charging(T + 10, { walked: 35 }), charging(T - 24, { steps: 1, walkCut: 3 })], // both, out of debt
    ]) {
      const at = change(from, to), left = Number(to.extraIn);
      for (const s of [0, 0.3, 0.7]) {
        expect(fill(at(s))).toBeCloseTo(T - left);
        expect(text(at(s))).toEqual([`${Math.ceil(left / HZ)}s`]);
      }
    }
  });

  it("is all lit when ready, also for the bombs of others and the owner's revenge and spilled bombs", () => {
    for (const bombs of [[], [bomb("b1", "z"), bomb("b2", "a", REVENGE_BOMB), bomb("b3", "a", SPILL_BOMB)]]) {
      const b = bar(READY, bombs);
      expect(fill(b)).toBeCloseTo(T);
      expect(b.rects.every((k) => k.alpha === 1 && k.style !== BAR.flash)).toBe(true);
    }
  });

  it("fades a bar that others cover, so that a crowd shows no pile of half labels", () => {
    const at = (x: number, y = 0) => ({ x, y });
    expect(barAlphas([])).toEqual([]);
    expect(barAlphas([at(0), at(60), at(120)])).toEqual([1, 1, 1]);
    expect(barAlphas([at(0), at(40)])).toEqual([1, 1]); // neighbours on the grid keep both
    expect(barAlphas([at(0), at(0), at(2)])).toEqual([1, 0, 0]); // on one tile: one bar
    expect(barAlphas([at(0), at(30)])[1]).toBeCloseTo(0.4); // 30 of its 48 px are free, but the edge of the label is hidden
    expect(barAlphas([at(0), at(4), at(44)])[2]).toBe(1); // a bar that is not drawn hides nobody
    // One above the other, 13 px high: edge to edge both stay, but no digit shows only its upper or lower half.
    expect(barAlphas([at(0), at(0, 13)])).toEqual([1, 1]);
    expect(barAlphas([at(0), at(0, 11)])).toEqual([1, 1]);
    for (const y of [-8, -5, 5, 8]) expect(barAlphas([at(0), at(0, y)]), `${y}`).toEqual([1, 0]);
    const crowd = (list: Entity[], me = "") => barsOf(list, now + 1, me);
    const three = ["p", "q", "r"].map((id, i) => ent(id, "player", READY, 100 + 3 * i));
    expect(crowd(three)).toHaveLength(1);
    expect(crowd(three, "r")).toHaveLength(1);
    expect(crowd(three, "r")[0].x).toBeGreaterThan(crowd(three)[0].x); // the local player's own bar always stays
  });

  it("fills evenly while it recharges, and never shows a full bar right after the blast", () => {
    for (const left of [T, T - 1, T / 2, T / 4, 1]) expect(fill(bar(charging(left))), `${left}`).toBeCloseTo(T - left);
    bar(charging(T)); // the last snapshot; the drawn player lags behind it
    const lagging = barsOf([player(READY)], now + 0.05)[0];
    expect([fill(lagging), text(lagging)]).toEqual([0, [`${Math.ceil(T / HZ)}s`]]);
  });

  it("jumps and flashes at once by what crates took off, and by no more", () => {
    const left = T - 10 - config.crateCutTicks;
    if (left > 0) {
      const at = change(charging(T - 9), charging(left));
      expect(fill(at(0))).toBeCloseTo(T - left);
      expect(flash(at(0))).toBeCloseTo(config.crateCutTicks);
      expect(at(0).glows).toHaveLength(1);
      expect(painted(at(0.3), BAR.flash)[0].alpha).toBeLessThan(painted(at(0.1), BAR.flash)[0].alpha);
      expect(flash(at(0.41))).toBe(0);
    }
    // The blast that starts the recharge; the snapshot may come a little later.
    for (const ran of [0, 2]) {
      const at = change(READY, charging(T - config.crateCutTicks - ran), 3, [bomb("b", "a")], [boom]);
      expect(fill(at(0))).toBeCloseTo(config.crateCutTicks + ran);
      expect(flash(at(0))).toBeCloseTo(config.crateCutTicks);
    }
  });

  it("does not flash for time, a blast without crates, a step's own cut, or the end of a round", () => {
    const none = [
      () => change(charging(40), charging(37), 3), () => change(READY, charging(T - 2), 3, [bomb("b", "a")], [boom]),
      () => change(charging(50, { walked: 35 }), charging(46, { steps: 1, walkCut: 3 })), () => change(charging(50), charging(48), 1, [], [], { phase: "results", ticksLeft: 75 }),
    ];
    for (const [i, go] of none.entries()) expect(flash(go()(0)), `${i}`).toBe(0);
  });

  it("flashes as a whole once when it is full again, also when the crates of the blast itself filled it", () => {
    for (const go of [() => change(charging(1), READY), () => change(charging(20), READY), () => change(READY, READY, 1, [bomb("b", "a")], [boom])]) {
      const at = go();
      expect(flash(at(0))).toBeCloseTo(T);
      expect(fill(at(0))).toBeCloseTo(T);
      expect(flash(at(0.4))).toBe(0);
    }
    // Nothing recharged: a bomb lost in the sea, a new round.
    for (const go of [() => change(READY, READY, 1, [bomb("b", "a")]), () => change(charging(9), READY, 1, [], [], { round: 2 })]) expect(flash(go()(0))).toBe(0);
  });

  it("fills gold from end to end while the bomb is charged, stays gold while it is heavy, and empties on release and blast", () => {
    let was = 0;
    for (let charge = 3; charge < config.heavyChargeTicks; charge++) {
      const b = bar({ ...READY, charge }, [bomb("b", "a")]), gold = ticksOf(b, BAR.gold);
      expect(fill(b)).toBe(0);
      expect(gold / T).toBeCloseTo(charge / config.heavyChargeTicks);
      expect(gold).toBeGreaterThan(was);
      expect(b.glows).toHaveLength(1);
      was = gold;
    }
    for (const charge of [0, 1, 2]) {
      const b = bar({ ...READY, charge }, [bomb("b", "a")]);
      expect([fill(b), ticksOf(b, BAR.gold), b.glows]).toEqual([0, 0, []]);
    }
    const heavy = bar(READY, [bomb("b", "a", HEAVY_BOMB), bomb("c", "z")]);
    expect(fill(heavy)).toBe(0);
    expect(ticksOf(heavy, BAR.gold)).toBeCloseTo(T);
    expect(heavy.glows.length).toBeGreaterThan(0);
    const gone = bar(charging(T), [bomb("c", "z", HEAVY_BOMB)]);
    expect([fill(gone), ticksOf(gone, BAR.gold), gone.glows]).toEqual([0, 0, []]);
  });

  it("shows the price of a remote trigger while the bomb can be blown, and only then", () => {
    for (const type of ["normal", HEAVY_BOMB]) {
      const b = bar(READY, [bomb("b", "a", type)]);
      expect(ticksOf(b, BAR.price)).toBeCloseTo(COST);
      expect([fill(b), ticksOf(b, BAR.gold)]).toEqual([0, type === HEAVY_BOMB ? expect.closeTo(T) : 0]);
      if (type === HEAVY_BOMB) expect(b.rects.findIndex((k) => k.style === BAR.price)).toBeGreaterThan(b.rects.findIndex((k) => k.style === BAR.gold)); // over it
    }
    const none: Array<[string, Record<string, unknown>, Entity[]]> = [
      ["on its cell", READY, [ent("b", "bomb", { owner: "a", type: "normal" }, 100, 100)]], ["charging it", { ...READY, charge: 9 }, [bomb("b", "a")]],
      ["no bomb out", READY, []], ["somebody else's", READY, [bomb("b", "z")]], ["a revenge bomb", READY, [bomb("b", "a", REVENGE_BOMB)]], ["recharging", charging(T), []], ["in debt", charging(T + 9), []],
    ];
    for (const [name, data, bombs] of none) expect(ticksOf(bar(data, bombs), BAR.price), name).toBe(0);
    now += 10;
    onSnapshot(null, { round: round(0, { phase: "results" }), a: player(READY), b: bomb("b", "a") }, mockFx(now));
    expect(ticksOf(barsOf([player(READY)], now)[0], BAR.price)).toBe(0);
  });

  it("drains the debt from right to left, then fills as usual", () => {
    for (const [left, debt] of [[T + COST, COST], [T + 9, 9], [T + 1, 1], [T, 0], [T - 3, 0], [T / 4, 0]]) {
      const b = bar(charging(left));
      expect(ticksOf(b, BAR.debt), `${left}`).toBeCloseTo(debt);
      expect(fill(b), `${left}`).toBeCloseTo(Math.max(0, T - left));
    }
  });

  const shot = ent("x", "blast", { owner: "z", remote: "a", ticksLeft: 8, up: 0, down: 0, left: 0, right: 0 }, 380, 380);
  it("a remote trigger starts in debt without a jump, unless its blast broke crates", () => {
    const START = T + COST;
    for (const ran of [0, 2]) {
      const quiet = change(READY, charging(START - ran), 3, [bomb("b", "a")], [shot]);
      expect(flash(quiet(0))).toBe(0);
      expect(ticksOf(quiet(0), BAR.debt)).toBeCloseTo(COST - ran);
      // One crate pays the whole debt and lights the rest.
      const left = START - config.crateCutTicks - ran;
      const crate = change(READY, charging(left), 3, [bomb("b", "a")], [shot]);
      expect(ticksOf(crate(0), BAR.debt)).toBe(0);
      expect(fill(crate(0))).toBeCloseTo(T - left);
      expect(flash(crate(0))).toBeGreaterThan(0);
      expect(flash(crate(0.41))).toBe(0);
    }
    // Later: time alone, then a crate in the middle of the debt.
    expect(flash(change(charging(T + 12), charging(T + 9), 3)(0))).toBe(0);
    const paid = change(charging(T + 12), charging(T + 11 - config.crateCutTicks))(0);
    expect([ticksOf(paid, BAR.debt), flash(paid) > 0]).toEqual([0, true]);
  });

  const FULL_H = BAR.h - 2 * BAR.pad;
  const SAVED_ALL = config.koSaveMaxTicks;
  const saving = (saved: number, more = {}) => ({ ...READY, saved, ...more });
  const onIt = ent("b", "bomb", { owner: "a", type: "normal" }, 100, 100); // no price: its owner stands on it
  const green = (b: Bar) => ticksOf(b, BAR.saved);

  it("shows the saved time in green from the left end, as long as the head start of the next recharge", () => {
    for (const saved of [15, SAVED_ALL]) {
      for (const [name, bombs] of [["ready", []], ["out", [onIt]]] as Array<[string, Entity[]]>) {
        const b = bar(saving(saved), bombs), parts = painted(b, BAR.saved);
        expect(green(b), name).toBeCloseTo(saved);
        expect(parts.map((k) => [k.x, k.y, k.h, k.alpha]), name).toEqual([[BAR.pad, BAR.pad, FULL_H, 1]]);
        expect(b.rects.slice(b.rects.indexOf(parts[0]) + 1).every((k) => k.style === BAR.back), name).toBe(true); // only the marks lie on it
        expect([flash(b), b.glows, b.labels], name).toEqual([0, [], []]);
      }
      // The blast turns it into as much blue.
      const spent = bar(charging(T - saved, { saved: 0 }));
      expect([green(spent), fill(spent)]).toEqual([0, expect.closeTo(saved)]);
    }
    expect(green(bar(charging(T, { saved: 30 })))).toBe(0);
  });

  it("never invents green, and never more than the bar", () => {
    for (const data of [READY, saving(0), saving(NaN), { ...READY, saved: "9" }, { ...READY, saved: null }]) {
      for (const bombs of [[], [bomb("b", "a")]]) expect(green(bar(data, bombs)), JSON.stringify(data)).toBe(0);
    }
    expect(green(bar(saving(3 * T)))).toBeCloseTo(T);
  });

  it("takes 70% of the height where the price or the charge need the same place, and all of it beyond them", () => {
    for (const saved of [15, SAVED_ALL]) {
      for (const [data, bombs, style, ticks] of [
        [saving(saved), [bomb("b", "a")], BAR.price, COST], [saving(saved), [bomb("b", "a", HEAVY_BOMB)], BAR.price, COST],
        [saving(saved), [bomb("b", "a", HEAVY_BOMB)], BAR.gold, T], [saving(saved, { charge: 9 }), [onIt], BAR.gold, (9 / config.heavyChargeTicks) * T],
      ] as Array<[Record<string, unknown>, Entity[], string, number]>) {
        const b = bar(data, bombs), [g, beyond] = painted(b, BAR.saved);
        const over = Math.max(ticksOf(b, BAR.price), ticksOf(b, BAR.gold));
        expect([green(b), ticksOf(b, style)], style).toEqual([expect.closeTo(saved), expect.closeTo(ticks)]);
        expect([g.h / FULL_H, g.y + g.h, (g.w / BAR_IN) * T], style).toEqual([expect.closeTo(0.7), expect.closeTo(BAR.h - BAR.pad), expect.closeTo(Math.min(saved, over))]);
        expect(beyond?.h, style).toBe(saved > over ? FULL_H : undefined);
        expect(painted(b, style)[0].y, style).toBe(BAR.pad); // seen above the green
      }
    }
  });

  const refund = (b: Bar) => ticksOf(b, BAR.refund);
  it("flashes the part a knockout saved for a moment, in green-white", () => {
    for (const bombs of [[], [onIt], [bomb("b", "a")]]) {
      const some = change(saving(0), saving(15), 1, bombs, bombs);
      expect(refund(some(0))).toBeCloseTo(15);
      expect(painted(some(0), BAR.refund)[0]).toMatchObject({ x: BAR.pad, y: painted(some(0), BAR.saved)[0].y });
      expect(painted(some(0.4), BAR.refund)[0].alpha).toBeLessThan(painted(some(0.1), BAR.refund)[0].alpha);
      const over = (at: typeof some, saved: number) => expect([refund(at(0.61)), at(0.61).glows, green(at(0.61))]).toEqual([0, [], expect.closeTo(saved)]);
      over(some, 15);
      const all = change(saving(15), saving(SAVED_ALL), 1, bombs, bombs);
      expect(refund(all(0))).toBeCloseTo(SAVED_ALL - 15); // only what is new
      over(all, SAVED_ALL);
      expect(refund(change(saving(SAVED_ALL), saving(SAVED_ALL), 1, bombs, bombs)(0))).toBe(0);
    }
  });

  it("flashes all that is saved after a blast: the bomb's own knockout refilled the slot in the same step", () => {
    for (const [was, saved] of [[0, 15], [15, 30], [SAVED_ALL, SAVED_ALL]]) {
      const at = change(saving(was), saving(saved, { ko: 1 }), 1, [bomb("b", "a")], [boom]);
      expect([refund(at(0)), flash(at(0))]).toEqual([expect.closeTo(T + saved), 0]); // the full bar, then on it the green part
      expect(refund(at(0.45))).toBeCloseTo(saved); // which outlasts it
      expect([fill(at(0.7)), green(at(0.7)), refund(at(0.7))]).toEqual([expect.closeTo(T), expect.closeTo(saved), 0]);
    }
    // A knockout with another bomb during the recharge.
    const later = change(charging(20, { saved: 0 }), saving(55, { ko: 1 }));
    expect([refund(later(0)), refund(later(0.45))]).toEqual([expect.closeTo(T + 55), expect.closeTo(55)]);
  });

  it("flashes as a whole when saved time covers the recharge and the slot stays full", () => {
    const at = change(saving(SAVED_ALL), saving(0), 1, [bomb("b", "a")], [boom]);
    expect([flash(at(0)), fill(at(0)), green(at(0)), flash(at(0.4))]).toEqual([expect.closeTo(T), expect.closeTo(T), 0, 0]);
  });

  it("does not take saved time for broken crates when a recharge starts", () => {
    const start = (was: number, left: number, blast: Entity, more = {}, ticks = 3) => change(saving(was), charging(left, { saved: 0, ...more }), ticks, [bomb("b", "a")], [blast])(0);
    for (const ran of [0, 2]) {
      for (const was of [15, 30, 45]) {
        const quiet = start(was, T - was - ran, boom);
        expect([flash(quiet), fill(quiet)], `${was}`).toEqual([0, expect.closeTo(was + ran)]);
        expect(flash(start(was, T + COST - was - ran, shot)), `${was} remote`).toBe(0);
        expect(flash(start(was, T + COST - was - ran, boom)), `${was} remote, not told`).toBe(0);
      }
      expect(flash(start(SAVED_ALL, T + COST - SAVED_ALL - ran, shot))).toBe(0);
      expect(flash(start(0, T + COST - SAVED_ALL - ran, shot, { ko: 1 })), "saved and spent in one step").toBe(0);
    }
    // Crates on top of it still flash, by no more than they paid.
    expect(flash(start(15, T - 15 - config.crateCutTicks - 2, boom))).toBeCloseTo(config.crateCutTicks);
  });

  it("follows the real rules: saved time starts the next recharge without a flash", () => {
    for (const every of [1, 3]) {
      now += 10;
      const w = createWorld(7);
      rules.init!(w);
      joinPlayer(w, rules, "a", "a");
      const a = w.entities["a"] as unknown as Entity & { data: Record<string, unknown> };
      Object.assign(w.entities["round"].data as object, { tiles: ".".repeat(config.cols * config.rows), sinkIn: 1e9, craterIn: 1e9, speedIn: 1e9 });
      Object.assign(a, { x: 60, y: 60 });
      Object.assign(a.data, { protect: 1e6, saved: 30 });
      const snap = () => structuredClone(w.entities) as unknown as Ents;
      const see = () => barsOf([w.entities["a"] as unknown as Entity], now)[0];
      let last = snap(), ticks = 0;
      onSnapshot(null, last, mockFx(now));
      expect(green(see())).toBeCloseTo(30);
      while ((a.data.bombs !== 0 || ticks % every) && ticks < 200) {
        runTick(w, rules, { a: { dx: 0, dy: 0, action: ticks === 0 } });
        if (++ticks % every) continue;
        const next = snap();
        now += every / config.tickHz;
        onSnapshot(last, next, mockFx(now));
        last = next;
        if (a.data.bombs !== 0) expect(green(see())).toBeCloseTo(30);
      }
      expect(a.data.bombs).toBe(0);
      expect([green(see()), flash(see()), fill(see())]).toEqual([0, 0, expect.closeTo(T - Number(a.data.extraIn))]);
      expect(fill(see())).toBeGreaterThanOrEqual(30 - 1e-6);
    }
  });

  it("forgets the flash of saved time once it is spent, and in a new round", () => {
    const grow = () => change(saving(0), saving(SAVED_ALL));
    for (const [to, more] of [[saving(0), { round: 2 }], [saving(SAVED_ALL), { round: 2 }], [saving(0), {}], [saving(15), {}]] as const) {
      grow();
      onSnapshot({ round: round(), a: player(saving(SAVED_ALL)) }, { round: round(1, more), a: player(to) }, mockFx(now + 0.1));
      const b = barsOf([player(to)], now + 0.1)[0];
      expect([flash(b), b.glows, green(b)], JSON.stringify([to, more])).toEqual([0, [], expect.closeTo(to.saved)]);
    }
  });

  describe("refund of a knockout", () => {
    /** As drawn: without the pot, whose glow is kept from its first drawing on and would be one of this stubbed document. */
    const bare = (data: Record<string, unknown>) => ({ ...data, pend: 0 });
    /** The green rings the overlay draws `s` seconds after the change, around player "a" drawn at x. */
    function rings(to: Record<string, unknown>, time: number, x = 100) {
      const got: Array<{ x: number; y: number; r: number; w: number; alpha: number }> = [];
      let arc = [0, 0, 0];
      const ctx: any = new Proxy({ globalAlpha: 1 } as Record<string, unknown>, {
        get(t, prop) {
          if (prop === "arc") return (...a: number[]) => { arc = a; };
          if (prop === "stroke") return () => { if (t.strokeStyle === BAR.saved) got.push({ x: arc[0], y: arc[1], r: arc[2], w: Number(t.lineWidth), alpha: Number(t.globalAlpha) }); };
          if (prop === "measureText") return () => ({ width: 50 });
          if (prop === "createRadialGradient" || prop === "createLinearGradient") return () => ({ addColorStop() {} });
          return prop in t ? t[prop as string] : () => undefined;
        },
      });
      const sprite: any = new Proxy({}, { get: () => () => ({ addColorStop() {} }), set: () => true });
      vi.stubGlobal("document", { createElement: () => ({ width: 0, height: 0, getContext: () => sprite }) });
      const fx = mockFx(time);
      drawEntity(ctx, ent("a", "player", bare(to), x), fx);
      got.length = 0;
      drawOverlay(ctx, fx);
      return got;
    }
    const victim = (id: string, deaths: number, pend = 0) => ent(id, "player", { deaths, killer: deaths ? "a" : "", dead: deaths > 0, pend: deaths ? 0 : pend }, 300, 300);
    /** Player "a" knocks out `n` others, whose pots hold `loot`. */
    function score(from: Record<string, unknown>, to: Record<string, unknown>, n = 1, loot = 0) {
      now += 10;
      const ids = Array.from({ length: n }, (_, i) => `v${i}`);
      onSnapshot({ round: round(), a: player(from), ...byId(ids.map((id) => victim(id, 0, loot))) }, { round: round(1), a: player(to), ...byId(ids.map((id) => victim(id, 1))) }, mockFx(now));
      const t = now;
      return (s: number, x?: number) => rings(to, t + s, x);
    }
    const FULL = saving(SAVED_ALL);

    it("sends one green ring from the scorer's body outward, which follows them and fades out", () => {
      const at = score(saving(0, { pend: 0 }), saving(15, { pend: 1 }));
      const seen = [0, 0.15, 0.3, 0.45, 0.59].map((s) => at(s));
      expect(seen.map((l) => l.length)).toEqual([1, 1, 1, 1, 1]);
      const [first, ...later] = seen.map((l) => l[0]);
      expect([first.x, first.y, first.r, first.alpha]).toEqual([100, 100, 14, 1]);
      let was = first;
      for (const k of later) {
        expect(k.r).toBeGreaterThan(was.r);
        expect(k.alpha).toBeLessThan(was.alpha);
        was = k;
      }
      expect(was.r).toBeGreaterThan(config.cell);
      expect(was.alpha).toBeLessThan(0.1);
      expect(at(0.3, 130)[0].x).toBe(130);
      expect(at(0.61)).toEqual([]);
    });

    it("shows a chained refund distinctly bigger than a single one, and several at once as one ring", () => {
      const single = score(saving(0, { pend: 0 }), saving(15, { pend: 1 }))(0.5)[0];
      const chained = score(saving(0, { pend: 1 }), saving(SAVED_ALL, { pend: 2 }))(0.5)[0];
      expect(chained.r / single.r).toBeGreaterThan(1.2);
      expect(chained.w / single.w).toBeGreaterThan(1.4);
      const many = score(saving(0, { pend: 0 }), saving(SAVED_ALL, { pend: 3 }), 3)(0.5);
      expect(many).toHaveLength(1);
      expect(many[0].r).toBeGreaterThan(chained.r);
      expect(many[0].r).toBeLessThan(2 * config.cell);
      // What the victim had in the pot goes to the scorer, but pays nothing.
      expect(score(saving(0, { pend: 0 }), saving(15, { pend: 3 }), 1, 4)(0.5)[0].r).toBeCloseTo(single.r);
    });

    it("shows when nothing more can be saved, or the running recharge took all of it", () => {
      const cases: Array<[string, Record<string, unknown>, Record<string, unknown>]> = [
        ["saved is full", { ...FULL, pend: 0 }, { ...FULL, pend: 1 }], ["nothing left to save", charging(T + COST, { saved: 0, pend: 0 }), saving(0, { pend: 1 })],
        ["spent at once", saving(0, { pend: 0 }), charging(T - 15, { saved: 0, pend: 1 })],
      ];
      for (const [name, from, to] of cases) {
        expect(score(from, to)(0.2), name).toHaveLength(1);
        const glows = (s: number) => barsOf([player(bare(to))], now + s)[0].glows.length;
        expect(glows(0.45), name).toBeGreaterThan(glows(0.61)); // around the bar, too
      }
    });

    it("does not show for a recharge that ran out, a crate, a sealed crater, a bank or time that was spent", () => {
      const pot = { pend: 2, pendIn: 1, ko: 0 };
      const cases: Array<[string, Record<string, unknown>, Record<string, unknown>]> = [
        ["ran out", charging(1, pot), { ...READY, ...pot }], ["a crate filled it", charging(20, pot), { ...READY, ...pot }], ["a crate", charging(50, pot), charging(49 - config.crateCutTicks, pot)],
        ["a sealed crater", charging(50, pot), charging(10, pot)], ["banked", { ...FULL, ...pot }, { ...FULL, pend: 0, ko: 2 }], ["spent", saving(30, pot), charging(T - 30, { saved: 0, ...pot })],
      ];
      for (const [name, from, to] of cases) {
        expect(score(from, to, 0)(0.1), name).toEqual([]);
        expect(refund(barsOf([player(bare(to))], now)[0]), name).toBe(0);
      }
      const ranOut = change(charging(1), READY)(0);
      expect([flash(ranOut), refund(ranOut)]).toEqual([expect.closeTo(T), 0]);
    });

    it("is gone in a new round, on the scorer's death and when they left", () => {
      const to = saving(15, { pend: 1, deaths: 0 });
      const gone: Array<[string, Ents]> = [
        ["round", { round: round(2, { round: 2 }), a: player(to) }], ["death", { round: round(2), a: player({ ...to, dead: true, deaths: 1, pend: 0 }) }], ["left", { round: round(2) }],
      ];
      for (const [name, next] of gone) {
        const at = score(saving(0, { pend: 0, deaths: 0 }), to);
        expect(at(0.1), name).toHaveLength(1);
        onSnapshot({ round: round(1), a: player(to) }, next, mockFx(now + 0.1));
        expect(at(0.1), name).toEqual([]); // drawn alive: they lag behind the snapshot
      }
      const ghost = score(saving(0, { pend: 0 }), saving(15, { pend: 1, dead: true }));
      expect(ghost(0.1)).toEqual([]);
    });
  });

  it("lies over a neighbour's bar with its right end, and the local player's over all", () => {
    const list = [ent("a", "player", READY, 100), ent("b", "player", READY, 140), ent("c", "player", READY, 180)];
    const order = (me: string) => { now += 1; return barsOf(list, now, me).map((b) => b.x + BAR.w / 2); };
    expect(order("")).toEqual([180, 140, 100]);
    expect(order("c")).toEqual([140, 100, 180]);
  });

  it("lifts the name above the bar, and higher over the leader ring", () => {
    const dy = (data: Record<string, unknown>) => nameStyle(ent("a", "player", data), "a", mockFx(1)).dy ?? 0;
    expect(-6 + dy({})).toBeLessThan(-3 - BAR.h);
    expect(dy({ lead: true })).toBeLessThan(dy({}) - 8);
    expect(dy({ charge: 9 })).toBe(dy({})); // charging needs no room
    expect(dy({ dead: true })).toBeGreaterThan(dy({})); // a ghost has no bar
    expect(-6 + dy({ dead: true })).toBeLessThan(-9); // but the name stays clear of its head
  });
});

describe("the spark of a remote trigger", () => {
  const blast = (more: Record<string, unknown>, id = "x", x = 380) => ent(id, "blast", { owner: "z", ticksLeft: 8, up: 0, down: 0, left: 0, right: 0, ...more }, x, 100);
  const bomb = ent("b", "bomb", { owner: "a", type: "normal" }, 380, 100);
  const a = ent("a", "player", { bombs: 1 });
  type Line = { style: string; w: number; pts: Array<[number, number]>; r: number };
  /** What is stroked with these entities drawn, in the arena; `over`: by the overlay. */
  function strokes(list: Entity[], time: number, over = false): Line[] {
    const got: Line[] = [];
    let pts: Array<[number, number]> = [], r = 0;
    const ctx: any = new Proxy({} as Record<string, unknown>, {
      get(t, prop) {
        if (prop === "beginPath") return () => { pts = []; r = 0; };
        if (prop === "moveTo" || prop === "lineTo") return (x: number, y: number) => { pts.push([x, y]); };
        if (prop === "arc") return (x: number, y: number, rad: number) => { pts = [[x, y]]; r = rad; };
        if (prop === "stroke") return () => { got.push({ style: String(t.strokeStyle), w: Number(t.lineWidth), pts, r }); };
        if (prop === "measureText") return () => ({ width: 50 });
        if (prop === "createRadialGradient" || prop === "createLinearGradient") return () => ({ addColorStop() {} });
        return prop in t ? t[prop as string] : () => undefined;
      },
    });
    vi.stubGlobal("document", { createElement: () => ({ width: 0, height: 0, getContext: () => ctx }) });
    for (const e of list) drawEntity(ctx, e, mockFx(time));
    if (over) { got.length = 0; drawOverlay(ctx, mockFx(time)); }
    return got;
  }
  const color = () => playerColor("a");
  const beams = (l: Line[]) => l.filter((k) => k.style === color() && k.r === 0 && k.pts.length > 3);
  let now = 160000;
  function fire(next: Entity[], me = "", round = roundEnt()) {
    now += 10;
    const fx = Object.assign(mockFx(now), { me });
    onSnapshot(null, { round: roundEnt(), a, b: bomb }, fx);
    onSnapshot({ round: roundEnt(), a, b: bomb }, { round, a, ...Object.fromEntries(next.map((e) => [e.id, e])) }, fx);
    return fx;
  }
  afterEach(() => { vi.unstubAllGlobals(); });

  it("zigzags from who pressed to the bomb's cell in their colour, with a white core, a dark edge and a ring, for 0.35 s", () => {
    const x = blast({ remote: "a" });
    fire([x]);
    const t = now + 0.13; // when the blast is first drawn
    const all = strokes([x], t), [beam] = beams(all);
    expect(beams(all)).toHaveLength(1);
    expect(beam.pts[0]).toEqual([expect.closeTo(114), expect.closeTo(100)]); // the edge of the body
    expect(beam.pts.at(-1)).toEqual([expect.closeTo(380), expect.closeTo(100)]);
    expect(new Set(beam.pts.slice(1, -1).map(([, y]) => Math.sign(y - 100)))).toEqual(new Set([1, -1]));
    expect(beam.w).toBeGreaterThanOrEqual(3);
    const layers = all.filter((k) => k.pts === beam.pts);
    expect(layers.map((k) => k.style)).toEqual(["#0b0e14", color(), "#ffffff"]);
    expect(layers[0].w).toBeGreaterThan(layers[1].w);
    expect(layers[1].w).toBeGreaterThan(layers[2].w);
    const ring = (l: Line[]) => l.find((k) => k.style === color() && k.r > 0)!;
    expect(ring(all).pts).toEqual([[100, 100]]);
    expect(ring(strokes([x], t + 0.1)).r).toBeGreaterThan(ring(all).r);
    expect(strokes([x], t + 0.34).length).toBeGreaterThan(0);
    expect(strokes([x], t + 0.36)).toEqual([]);
    expect(strokes([x], t + 0.4)).toEqual([]); // once only
  });

  it("lies over the later blasts of a chain", () => {
    const x = blast({ remote: "a" }), y = blast({}, "y", 340);
    fire([x, y]);
    expect(beams(strokes([x, y], now + 0.1))).toHaveLength(2);
    expect(beams(strokes([y, x], now + 0.15))).toHaveLength(1);
  });

  it("shows while its blast is off screen, too, and is gone after it", () => {
    fire([blast({ remote: "a" })]);
    expect(beams(strokes([], now + 0.1, true))).toEqual([]);
    expect(beams(strokes([], now + 0.25, true))).toHaveLength(1);
    expect(beams(strokes([], now + 0.65, true))).toEqual([]);
  });

  it("comes with no other blast, and does not outlive its round", () => {
    for (const more of [{}, { owner: "a" }, { spill: "a" }, { revenge: true }, { remote: "gone" }]) {
      const x = blast(more);
      fire([x]);
      expect(beams([...strokes([x], now + 0.1), ...strokes([], now + 0.3, more.spill === undefined)]), JSON.stringify(more)).toEqual([]);
    }
    fire([blast({ remote: "a" })]);
    const next = roundEnt();
    Object.assign(next.data as object, { round: 2 });
    onSnapshot({ round: roundEnt(), a }, { round: next, a }, mockFx(now + 0.1));
    expect(beams(strokes([], now + 0.3, true))).toEqual([]);
  });

  it("has a sound of its own beside the explosion, for who pressed only", () => {
    const sounds = (me: string, more: Record<string, unknown>) => fire([blast(more)], me).sfx.play.mock.calls.map(([n]: string[]) => n);
    expect(sounds("a", { remote: "a" })).toEqual(["laser", "explode"]);
    expect(sounds("a", { owner: "a" })).toEqual(["explode"]);
    expect(sounds("z", { remote: "a" })).toEqual(["explode"]);
  });
});

describe("a crate break and a refilled slot", () => {
  const CELL = 5 * config.cols + 7;
  const player = (data: Record<string, unknown>) => ent("a", "player", { bombs: 1, extraIn: 0, ...data }, 100, 420);
  const round = (tile: string) => {
    const tiles = [...".".repeat(config.cols * config.rows)];
    tiles[CELL] = tile;
    return ent("round", "round", { phase: "play", round: 1, tiles: tiles.join("") });
  };
  /** Everything the overlay does on the canvas, with the arguments. */
  function overlay(time: number): string[] {
    const calls: string[] = [];
    const ctx: any = new Proxy({} as Record<string, unknown>, {
      get: (_t, prop) => (...a: unknown[]) => { calls.push(`${String(prop)} ${a.join()}`); return prop === "measureText" ? { width: 50 } : { addColorStop() {} }; },
    });
    drawOverlay(ctx, Object.assign(mockFx(time), { me: "a" }));
    return calls;
  }

  let now = 50000;
  /** One snapshot; `drawn`: whether the overlay shows anything afterwards that a quiet snapshot would not. */
  function step(from: Ents, to: Ents) {
    now += 10;
    const looks = (prev: Ents, fx: any) => {
      onSnapshot({ round: ent("round", "round", { phase: "results", round: 0 }) }, { round: roundEnt() }, mockFx(now)); // nothing left over
      onSnapshot(prev, to, fx);
      return [0, 0.05, 0.2, 0.4, 0.6].map((s) => overlay(now + s));
    };
    const fx = Object.assign(mockFx(now), { me: "a" });
    const got = looks(from, fx);
    expect(got[0].length).toBeGreaterThan(0);
    return {
      drawn: JSON.stringify(got) !== JSON.stringify(looks(to, mockFx(now))),
      bursts: fx.particles.emit.mock.calls.map(([p]: any[]) => p),
      sounds: fx.sfx.play.mock.calls,
    };
  }

  it("a crate leaves only its debris: no text, nothing flying", () => {
    const x = ent("x", "blast", { owner: "a", ticksLeft: 6, cx: 5, cy: 5, up: 0, down: 0, left: 0, right: 2 });
    const r = step({ round: round("b"), a: player({ crates: 4 }) }, { round: round("."), x, a: player({ crates: 5 }) });
    expect(r.drawn).toBe(false);
    expect(r.bursts.filter((p: any) => p.color === "#ff9a4d")).toEqual([expect.objectContaining({ x: 7.5 * config.cell, y: 5.5 * config.cell })]);
    expect(r.sounds.map(([n]: string[]) => n)).toEqual(["explode"]);
  });

  it("a slot that recharged plays one soft sound for its player only: no text, nothing flying", () => {
    const go = (from: Record<string, unknown>, to: Record<string, unknown>, id = "a") =>
      step({ round: round("."), [id]: { ...player({ bombs: 0, extraIn: 1, ...from }), id } }, { round: round("."), [id]: { ...player(to), id } });
    for (const crates of [0, 1]) { // by time, or by the 5th crate
      const r = go({ crates: 4 }, { crates: 4 + crates });
      expect([r.drawn, r.bursts, r.sounds]).toEqual([false, [], [["blip", { volume: 0.5 }]]]);
    }
    expect(go({}, {}, "b").sounds).toEqual([]);
  });

  it("a slot that a knockout filled does not play that sound, whatever the pot", () => {
    const blips = (from: Record<string, unknown>, to: Record<string, unknown>) =>
      step({ round: round("."), a: player({ bombs: 0, extraIn: 30, ko: 2, ...from }) }, { round: round("."), a: player({ ko: 2, ...to }) }).sounds.filter(([n]: string[]) => n === "blip").length;
    const FULL = config.bankTicks;
    // Recharged, while the pot runs down or is banked.
    expect(blips({ pend: 2, pendIn: 9 }, { pend: 2, pendIn: 8 })).toBe(1);
    expect(blips({ pend: 2, pendIn: 1 }, { pend: 0, pendIn: 0, ko: 4 })).toBe(1);
    // Handed over: into an empty pot, a full one, and banked at once by the end of the round.
    expect(blips({}, { pend: 1, pendIn: FULL })).toBe(0);
    expect(blips({ pend: 2, pendIn: FULL }, { pend: 3, pendIn: FULL })).toBe(0);
    expect(blips({ pend: 2, pendIn: 9 }, { pend: 0, pendIn: 0, ko: 5 })).toBe(0);
  });
});

describe("footprints", () => {
  const C = config.cell, T = config.extraBombTicks, STEP = config.moveSpeed, TILE = C / STEP; // TILE: ticks per tile
  /** Ticks the first n tiles took off. */
  const cutOf = (n: number) => Math.floor((n * config.walkCutTicks) / config.walkCutTiles);
  const WHITE = "#ffffff";
  type Print = { x: number; y: number; turn: number; alpha: number; lit: boolean; long: number };
  beforeEach(() => { vi.stubGlobal("document", { createElement: () => ({ width: 0, height: 0, getContext: () => recorder().ctx }) }); });
  afterEach(() => { vi.unstubAllGlobals(); });

  /** Records every shoe print (a sole and a heel in one path). */
  function recorder() {
    const prints: Print[] = [];
    let at = { x: 0, y: 0 }, turn = 0, tips: number[] = [], rx = 0;
    const ctx: any = new Proxy({ globalAlpha: 1 } as Record<string, unknown>, {
      get(t, prop) {
        if (prop === "translate") return (x: number, y: number) => { at = { x, y }; turn = 0; };
        if (prop === "rotate") return (a: number) => { turn = a; };
        if (prop === "beginPath") return () => { tips = []; };
        if (prop === "ellipse") return (x: number, _y: number, r: number) => { if (!tips.length) rx = r; tips.push(x - r, x + r); };
        // The last of the layers, without an edge around it.
        if (prop === "fill") return () => { if (tips.length === 4 && rx === 4.8) prints.push({ ...at, turn, alpha: Number(t.globalAlpha), lit: t.fillStyle === WHITE, long: Math.max(...tips) - Math.min(...tips) }); };
        if (prop === "measureText") return () => ({ width: 50 });
        if (prop === "createRadialGradient" || prop === "createLinearGradient") return () => ({ addColorStop() {} });
        return prop in t ? t[prop as string] : () => undefined;
      },
    });
    return { ctx, prints };
  }
  const floor = (time: number) => { const c = recorder(); drawBackground(c.ctx, mockFx(time)); return c.prints; };
  /** Those over the field, where none belong. */
  const air = (time: number) => { const c = recorder(); drawOverlay(c.ctx, mockFx(time)); return c.prints; };

  const round = (tick = 0, more: Record<string, unknown> = {}): Entity => {
    const e = roundEnt();
    Object.assign(e.data as object, { ticksLeft: 2000 - tick, ...more });
    return e;
  };
  const walker = (x: number, d: Record<string, unknown>, id = "a", y = 60): Entity => {
    const e = ent(id, "player", { bombs: 0, extraIn: 0, walked: 0, walkCut: 0, steps: 0, fx: 1, fy: 0, ...d }, x, y);
    e.vx = config.moveSpeed;
    return e;
  };
  const full = { bombs: 1, extraIn: 0 };
  /** The data after `tick` ticks of walking since the start of a recharge of T + extra ticks, as in the rules. */
  const after = (tick: number, extra = 0) => {
    const steps = Math.floor(tick / TILE), walkCut = cutOf(steps);
    return { extraIn: T + extra - tick - walkCut, walked: (tick % TILE) * STEP, steps, walkCut };
  };

  let now = 90000;
  /** Player "a" walks right along a row from x = 60 while recharging, for `ticks` ticks, `step` per snapshot. */
  function walk(ticks: number, step = 1, extra = 0, fx: Record<string, unknown> = {}) {
    now += 10;
    onSnapshot(null, { round: round() }, mockFx(now)); // nothing left over
    let tick = 0, last: Ents = { round: round(), a: walker(60, { extraIn: T + extra }) };
    onSnapshot(null, last, mockFx(now));
    const go = (d: Record<string, unknown> = after(tick + step, extra), ticks = step, more: Ents = {}, r: Record<string, unknown> = {}) => {
      tick += ticks;
      now += ticks / config.tickHz;
      const next: Ents = { round: round(tick, r), a: walker(60 + tick * config.moveSpeed, d), ...more };
      const f = Object.assign(mockFx(now), fx);
      onSnapshot(last, next, f);
      last = next;
      return f;
    };
    while (tick + step <= ticks) go();
    return { go, tick: () => tick, last: () => last };
  }

  it("lie in pairs of 16 px prints in the middle of each tile, across the walking line and pointing along it", () => {
    walk(3);
    expect(floor(now + 0.3)).toEqual([]);
    for (const step of [1, 3]) {
      walk(6, step);
      const [l, r, ...more] = floor(now + 0.3);
      expect(more).toEqual([]);
      for (const p of [l, r]) expect(p).toMatchObject({ alpha: 1, turn: 0, lit: false });
      expect(l.long).toBeCloseTo(16);
      expect((l.x + r.x) / 2).toBeCloseTo(60 + C / 2);
      expect((l.y + r.y) / 2).toBeCloseTo(60);
      expect(Math.abs(l.y - r.y)).toBeGreaterThan(12);
      expect(floor(now + 30)).toHaveLength(2); // they stay until the tile pays
      expect(air(now + 0.3)).toEqual([]);
    }
  });

  it("go around a corner, not across the pillar in it", () => {
    now += 10;
    const q = walker(100, { extraIn: 50, walked: 0 }), p = walker(110, { extraIn: 45, walked: 35 }, "a", 85);
    onSnapshot(null, { round: round() }, mockFx(now));
    onSnapshot({ round: round(), a: q }, { round: round(7), a: p }, mockFx(now));
    const [l, r] = floor(now + 0.3);
    expect((l.x + r.x) / 2).toBeCloseTo(110);
    expect((l.y + r.y) / 2).toBeCloseTo(70);
  });

  it("are not there with a full slot, standing still, or for a ghost", () => {
    for (const [name, d] of [["full", full], ["still", { extraIn: 30 }], ["ghost", { extraIn: 30, dead: true }], ["ghost with progress", { extraIn: 30, walked: 30, dead: true }]] as const) {
      const w = walk(0);
      for (let i = 0; i < 12; i++) w.go(d);
      expect(floor(now + 0.3), name).toEqual([]);
      expect(air(now + 0.3), name).toEqual([]);
    }
  });

  it("light up where they are when their tile pays, then fade there, and never travel to the bar", () => {
    for (const step of [1, 3]) {
      const w = walk(TILE - 1, step);
      const at = (time: number) => floor(time).map((p) => [p.x, p.y]);
      expect(floor(now + 0.1).some((p) => p.lit)).toBe(false);
      const spots = at(now + 0.1);
      w.go();
      const t = now;
      for (const s of [0, 0.15, 0.28]) expect(floor(t + s).map((p) => [p.lit, p.alpha])).toEqual([[true, 1], [true, 1]]);
      w.go({ ...after(w.tick()), extraIn: 40 }); // no further tile: they do not light up again
      let alpha = 0.51;
      for (const s of [0.35, 0.6, 0.9, 1.15]) {
        const ghosts = floor(t + s);
        expect(ghosts).toHaveLength(2);
        expect(ghosts.every((p) => !p.lit && p.alpha > 0 && p.alpha < alpha)).toBe(true);
        alpha = ghosts[0].alpha;
      }
      if (step === 1) expect(spots).toHaveLength(2);
      for (const s of [0, 0.15, 0.35, 0.6, 1.15]) expect(at(t + s)).toEqual(step === 1 ? spots : at(t));
      for (let s = 0; s < 1.3; s += 0.05) expect(air(t + s)).toEqual([]);
      expect(floor(t + 1.25)).toEqual([]);
    }
  });

  it("light up for every tile paid in one snapshot, at once, each in its own tile", () => {
    const w = walk(0, 3 * TILE);
    w.go();
    const lit = floor(now + 0.1).filter((p) => p.lit);
    expect(lit).toHaveLength(6);
    expect([...new Set(lit.map((p) => Math.floor((p.x - 60) / C)))]).toHaveLength(3);
    expect(floor(now + 0.35).some((p) => p.lit)).toBe(false);
    expect(floor(now + 1.25)).toEqual([]);
  });

  /** As many ticks more or less at the start that `left` remain after `ticks` ticks of walking. */
  const extraFor = (ticks: number, left: number) => left - after(ticks).extraIn;

  it("light up too when the tile itself fills the slot", () => {
    for (const step of [1, 3]) {
      const at = step === 1 ? TILE - 1 : 6;
      const w = walk(at, step, extraFor(TILE - 1, 3)); // 2 ticks left when the tile pays 3
      w.go(full);
      const t = now;
      w.go(full);
      expect(floor(t + 0.15).every((p) => p.lit), `${step}`).toBe(true);
      expect(floor(t + 0.15), `${step}`).toHaveLength(2);
      expect(floor(t + 1.25), `${step}`).toEqual([]);
    }
  });

  it("light up for the tiles paid before the slot filled in the same snapshot, not for the one under way", () => {
    const w = walk(6, 1, extraFor(6, 10)); // pays 3 at the 8th tick, runs out by time 5 ticks later
    w.go(full, 8);
    expect(floor(now + 0.2).map((p) => p.lit)).toEqual([true, true]);
  });

  it("fade without lighting up when something else fills the slot, or the player is knocked out", () => {
    const near = TILE - 1; // one tick before the tile pays
    for (const [name, extra, next] of [
      ["time", extraFor(near, 1), full],
      ["crates", extraFor(near, 25), full],
      ["a knockout", 0, { ...full, pend: 1 }],
      ["knocked out", 0, { extraIn: 20, dead: true, deaths: 1 }],
    ] as Array<[string, number, Record<string, unknown>]>) {
      const w = walk(near, 1, extra);
      w.go(next);
      const fading = floor(now + 0.2);
      expect(fading, name).toHaveLength(2);
      expect(fading.every((p) => !p.lit && p.alpha > 0 && p.alpha < 1), name).toBe(true);
      expect(floor(now + 0.45), name).toEqual([]);
    }
  });

  it("fade in place, once lit, when the player is knocked out or a new round starts", () => {
    for (const [d, r] of [[{ extraIn: 20, dead: true, deaths: 1 }, {}], [full, { round: 2 }]] as const) {
      const w = walk(TILE), spots = floor(now).map((p) => [p.x, p.y]);
      const t = now;
      w.go(d, 1, {}, r);
      expect(floor(t + 0.2).map((p) => p.lit)).toEqual([true, true]);
      expect(floor(t + 0.5).map((p) => [p.x, p.y, p.lit])).toEqual(spots.map((s) => [...s, false]));
      expect(floor(t + 1.25)).toEqual([]);
    }
  });

  it("start anew with every recharge", () => {
    const w = walk(TILE - 2);
    w.go({ extraIn: T, walked: 0 }, 1); // left > was: a new one
    expect(floor(now + 0.1).every((p) => p.alpha < 1)).toBe(true);
    w.go({ extraIn: T - 5, walked: 25 }, 5);
    expect(floor(now + 0.3).filter((p) => p.alpha === 1)).toHaveLength(2);
  });

  it("are gone at once on water, craters, or when the player left, lit or not", () => {
    for (const ticks of [TILE - 2, TILE]) {
      for (const tile of [WATER, CRATER]) {
        const w = walk(ticks);
        const tiles = [...".".repeat(config.cols * config.rows)];
        tiles[config.cols + 1] = tiles[config.cols + 2] = tile;
        w.go(undefined, 1, {}, { tiles: tiles.join("") });
        expect(floor(now + 0.1), tile).toEqual([]);
      }
      const w = walk(ticks);
      onSnapshot(w.last(), { round: round() }, mockFx(now));
      expect(floor(now)).toEqual([]);
    }
  });

  it("the bar tells the real time at once when a tile pays, without a flash", () => {
    const w = walk(TILE), a = w.last().a;
    for (const s of [0, 0.55, 0.65]) {
      const [b] = barsOf([a], now + s);
      expect(ticksOf(b, BAR.lit)).toBeCloseTo(T - after(TILE).extraIn);
      expect([ticksOf(b, BAR.flash), b.glows]).toEqual([0, []]);
    }
  });

  it("play one soft sound per paid tile, for the local player only", () => {
    for (const me of ["a", "b"]) {
      const f = { me, sfx: { play: vi.fn() } };
      walk(TILE - 1, 1, 0, f);
      expect(f.sfx.play).not.toHaveBeenCalled();
      walk(3 * TILE + 2, 1, 0, f);
      expect(f.sfx.play).toHaveBeenCalledTimes(me === "a" ? 3 : 0);
      for (const [name, o] of f.sfx.play.mock.calls) expect([name, o.volume < 0.3]).toEqual(["blip", true]);
    }
  });

  it("follow the real rules: one pair lights up per tile walked, until the slot is full", () => {
    for (const [every, extraIn] of [[1, T], [3, T], [1, T - config.crateCutTicks], [3, T - config.crateCutTicks]]) {
      now += 10;
      const w = createWorld(7);
      rules.init!(w);
      joinPlayer(w, rules, "a", "a");
      const at = () => w.entities["a"] as unknown as Entity & { data: Record<string, any> };
      const board = w.entities["round"].data as Record<string, unknown>;
      const open = [...".".repeat(config.cols * config.rows)];
      for (let x = 0; x < config.cols; x++) open[x] = open[x + 2 * config.cols] = "#";
      for (const y of [0, 1, 2]) open[y * config.cols] = open[(y + 1) * config.cols - 1] = "#";
      Object.assign(board, { tiles: open.join(""), sinkIn: 1e9, craterIn: 1e9, speedIn: 1e9 });
      Object.assign(at(), { x: 60, y: 60 });
      Object.assign(at().data, { bombs: 0, extraIn, protect: 0 });
      const snap = () => structuredClone(w.entities) as unknown as Ents;
      const f = mockFx(now);
      f.me = "a";
      let last = snap(), ticks = 0;
      const lit = new Set<string>();
      onSnapshot(null, last, f);
      while (at().data.bombs === 0 || ticks % every) {
        runTick(w, rules, { a: { dx: 1, dy: 0, action: false } });
        if (++ticks % every) continue;
        const next = snap();
        f.time = now + ticks / config.tickHz;
        onSnapshot(last, next, f);
        last = next;
        for (const p of floor(f.time)) if (p.lit) lit.add(`${p.x},${p.y}`);
      }
      const filled = extraIn === T ? 42 : 23; // the ticks rules.test.ts expects
      expect(ticks, `${every}`).toBe(Math.ceil(filled / every) * every);
      const blips = f.sfx.play.mock.calls.map(([n, o]: any[]) => [n, o.volume]);
      // One per tile, then the one of the full slot, which replaces those of the tiles in the same snapshot.
      expect(blips, `${every} ${extraIn}`).toEqual([...Array(Math.floor((ticks - every) / TILE)).fill(["blip", 0.18]), ["blip", 0.5]]);
      expect(lit.size, `${every} ${extraIn}`).toBe(2 * Math.floor(filled / TILE));
    }
  });

  it("are never more than 320", () => {
    now += 10;
    const N = 200;
    const crowd = (tick: number): Ents => ({
      round: round(tick), ...Object.fromEntries(Array.from({ length: N }, (_, i) => [`p${i}`, walker(60 + tick * STEP, after(tick), `p${i}`, 60 + (i % 11) * C)])),
    });
    onSnapshot(null, { round: round() }, mockFx(now));
    onSnapshot(crowd(0), crowd(TILE - 1), mockFx(now));
    expect(floor(now + 0.3)).toHaveLength(320);
    onSnapshot(crowd(TILE - 1), crowd(TILE), mockFx(now + 0.1));
    expect(floor(now + 0.2).filter((p) => p.lit)).toHaveLength(320);
    walk(TILE);
    expect(floor(now + 0.2).map((p) => p.lit)).toEqual([true, true]);
  });
});

describe("HUD layout", () => {
  /** One frame with a real camera following a corner player: the arena on screen, the HUD's panels and its texts. */
  function frame(W: number, H: number, over: Record<string, unknown> = {}, me = "p1", mine: Record<string, unknown> = {}, time = 100, others: Record<string, Record<string, unknown>> = {}, later = 0) {
    const boxes: Box[] = [], texts: { s: string; x: number; y: number; px: number; box: Box }[] = [];
    const rects: Array<Box & { style: string }> = [], shapes: Array<Box & { style: string }> = [];
    let pts: number[][] = [];
    const t: Record<string, unknown> = {};
    const ctx: any = new Proxy(t, {
      get(_t, prop) {
        if (prop === "beginPath") return () => { pts = []; };
        if (prop === "moveTo") return (x: number, y: number) => { pts.push([x, y]); };
        if (prop === "arcTo") return (x: number, y: number, x2: number, y2: number) => { pts.push([x, y], [x2, y2]); };
        if (prop === "fill") return () => {
          const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
          const box = { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
          shapes.push({ ...box, style: String(t.fillStyle) });
          if (String(t.fillStyle).startsWith("rgba(13,14,18,")) boxes.push(box); // the kit's panel colour
        };
        if (prop === "fillRect") return (x: number, y: number, w: number, h: number) => { rects.push({ x, y, w, h, style: String(t.fillStyle) }); };
        if (prop === "fillText") return (s: string, x: number, y: number) => {
          const px = Number(/(\d+)px/.exec(String(t.font))?.[1]), w = s.length * px * 0.6;
          texts.push({ s, x, y, px, box: { x: t.textAlign === "center" ? x - w / 2 : t.textAlign === "right" ? x - w : x, y: y - px * 0.6, w, h: px * 1.2 } });
        };
        if (prop === "measureText") return (s: string) => ({ width: s.length * Number(/(\d+)px/.exec(String(t.font))?.[1]) * 0.6 });
        if (prop === "createRadialGradient" || prop === "createLinearGradient") return () => ({ addColorStop() {} });
        return () => undefined;
      },
    });
    vi.stubGlobal("document", { createElement: () => ({ width: 0, height: 0, getContext: () => ctx }) });
    const fx = mockFx(time);
    const camera = new Camera().resize(W, H);
    Object.assign(fx, { camera, me, names: Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map((i) => [`p${i}`, `Player number ${i}`])) });
    const round = roundEnt();
    Object.assign(round.data as object, { ticksLeft: 900, sunk: 0, sinkIn: 300, ...over });
    const players = [1, 2, 3, 4, 5, 6, 7].map((i) => [`p${i}`, ent(`p${i}`, "player", { score: 100 - i, ...(`p${i}` === me ? mine : others[`p${i}`]) })]);
    onSnapshot(null, { round, ...Object.fromEntries(players) }, fx);
    drawBackground(ctx, fx); // sets the zoom and bounds the camera uses from the next frame on
    camera.follow(60, 60, true).update(0.016);
    boxes.length = texts.length = rects.length = shapes.length = 0;
    fx.time += later; // seconds after the snapshot
    drawOverlay(ctx, fx);
    vi.unstubAllGlobals();
    const a = camera.worldToScreen(0, 0), b = camera.worldToScreen(config.cols * config.cell, config.rows * config.cell);
    // The countdown bar: its track lies where the goal line is, its fill is the only red-orange rect of the overlay.
    const g = hudLayout(W, H).goal, fill = rects.filter((r) => r.style === "#ff5a1f");
    const track = shapes.filter((r) => r.style === "#0b0e14" && Math.abs(r.x - g.x) < 0.01 && Math.abs(r.y - g.y) < 0.01);
    return { arena: { x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y }, boxes, texts, fill, track };
  }
  const hit = (a: Box, b: Box) => a.x < b.x + b.w - 0.01 && b.x < a.x + a.w - 0.01 && a.y < b.y + b.h - 0.01 && b.y < a.y + a.h - 0.01;

  const REPEATS = /^score$|^score \d|^round \d/i; // what the goal line and the ranking already say

  it("keeps the whole arena on screen and the timer and scoreboard off it and off each other", () => {
    for (const [W, H] of SCREENS) for (const phase of ["play", "results"]) {
      const { arena, boxes, texts } = frame(W, H, { phase, nextIn: 300 });
      const where = `${W}x${H} ${phase}`;
      const l = hudLayout(W, H);
      expect(texts.filter((t) => REPEATS.test(t.s)).map((t) => t.s), where).toEqual([]);
      const rows = texts.filter((t) => /^(?:\d\. )?Pla/.test(t.s)).length;
      expect(rows, where).toBeGreaterThanOrEqual(l.board.rows);
      expect(boxes[1].h, where).toBeCloseTo(9 + rows * (l.mode === "stack" ? 20 : 24), 0); // rows only, no title row
      for (const k of ["x", "y", "w", "h"] as const) expect(arena[k], where).toBeCloseTo(l.arena[k], 3);
      expect(boxes, where).toHaveLength(phase === "play" ? 3 : 2); // the KO chain badge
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

  it("closes in on the land that is left as rings sink, inside the arena's place on screen", () => {
    expect([0, 1, 2, 3].map(closeUpFor).map((z) => +z.toFixed(2))).toEqual([1, 1.15, 1.36, 1.67]);
    let time = 100;
    for (const [W, H] of SCREENS) for (const sunk of [1, 2, 3]) {
      // More than a second after the last frame: no easing.
      const { arena, boxes } = frame(W, H, { sunk, sinkIn: sunk < 3 ? 300 : 0 }, "p1", {}, time += 10);
      const where = `${W}x${H} ${sunk} sunk`;
      const l = hudLayout(W, H).arena;
      const cell = arena.w / config.cols;
      expect(cell, where).toBeCloseTo((l.w / config.cols) * closeUpFor(sunk), 3);
      // The land, one cell of sea around it: all of it where the arena was, clear of the HUD.
      const sea = { x: arena.x + sunk * cell, y: arena.y + sunk * cell, w: arena.w - 2 * sunk * cell, h: arena.h - 2 * sunk * cell };
      expect(sea.x, where).toBeGreaterThanOrEqual(l.x - 0.01);
      expect(sea.y, where).toBeGreaterThanOrEqual(l.y - 0.01);
      expect(sea.x + sea.w, where).toBeLessThanOrEqual(l.x + l.w + 0.01);
      expect(sea.y + sea.h, where).toBeLessThanOrEqual(l.y + l.h + 0.01);
      for (const b of boxes) expect(hit(b, sea), where).toBe(false);
    }
  });

  it("eases in within about two seconds, and back out for the next round", () => {
    const l = hudLayout(1280, 720).arena;
    const near = (sunk: number, time: number) => frame(1280, 720, { sunk }, "p1", {}, time).arena.w / l.w;
    let t = 5000;
    expect(near(0, t)).toBeCloseTo(1, 5);
    const steps: number[] = [];
    for (let i = 0; i < 20; i++) steps.push(near(1, (t += 0.1)));
    expect(steps[0]).toBeGreaterThan(1);
    expect(steps[0]).toBeLessThan(1.05); // no jump
    for (let i = 1; i < steps.length; i++) expect(steps[i]).toBeGreaterThanOrEqual(steps[i - 1]);
    expect(steps[19]).toBeCloseTo(closeUpFor(1), 1);
    for (let i = 0; i < 40; i++) near(0, (t += 0.1));
    expect(near(0, (t += 0.1))).toBeCloseTo(1, 3);
  });

  /** What the host page draws over the canvas on a W x H screen. */
  function hostBoxes(W: number, H: number): Record<string, Box> {
    const host: Record<string, Box> = {
      "status line": { x: 0, y: 0, w: 400, h: 24 },
      "watch chip": { x: W - 210, y: 0, w: 210, h: 36 },
      "watch chip on touch": { x: 0, y: 0, w: 218, h: 36 },
      "Watch button on touch": { x: W - 108, y: 12, w: 96, h: 34 },
    };
    if (W < 700 && hudLayout(W, H).mode === "stack") host.controls = { x: 0, y: 0, w: W, h: 62 };
    return host;
  }

  it("says how to win in one whole line while no ring is about to fall, clear of the arena, the panels and what the host draws", () => {
    expect(GOAL_TEXT).toBe("Blow up rivals. Most points wins!");
    expect(GOAL_TEXT.split(" ").length).toBeLessThanOrEqual(8);
    const cases: Array<[string, Record<string, unknown>, string, Record<string, unknown>]> = [];
    for (const phase of ["play", "results"]) cases.push(
      [`${phase} player`, { phase }, "p1", {}],
      [`${phase} ghost`, { phase }, "p1", { dead: true, respawn: 45, revenge: 45, killer: "p2" }],
      [`${phase} spectator`, { phase }, "", {}],
    );
    for (const [W, H] of SCREENS) for (const [who, over, me, mine] of cases) {
      const { arena, boxes, texts } = frame(W, H, over, me, mine);
      const where = `${W}x${H} ${who}`;
      const goals = texts.filter((t) => t.s === GOAL_TEXT);
      expect(goals, where).toHaveLength(1);
      const { box, px } = goals[0];
      expect(px, where).toBeGreaterThanOrEqual(W === 1280 ? 20 : 16);
      expect(box.x, where).toBeGreaterThanOrEqual(0);
      expect(box.y, where).toBeGreaterThanOrEqual(0);
      expect(box.x + box.w, where).toBeLessThanOrEqual(W);
      expect(box.y + box.h, where).toBeLessThanOrEqual(arena.y); // above the arena
      boxes.forEach((b, i) => expect(hit(b, box), `${where} panel ${i}`).toBe(false));
      expect(texts.filter((t) => t.s !== GOAL_TEXT && hit(t.box, box)).map((t) => t.s), where).toEqual([]);
      for (const [k, b] of Object.entries(hostBoxes(W, H))) expect(hit(b, box), `${where} ${k}`).toBe(false);
    }
  });

  const WHO: Array<[string, string, Record<string, unknown>]> = [
    ["player", "p1", {}],
    ["ghost", "p1", { dead: true, respawn: 45, revenge: 45, killer: "p2" }],
    ["spectator", "", {}],
  ];

  it("puts the countdown bar of the next fall in the goal line's place, clear of everything, on every screen", () => {
    let time = 9000;
    for (const [W, H] of [...SCREENS, ...MORE_SCREENS]) for (const [who, me, mine] of WHO) for (const [sunk, sinkIn, secs] of [[0, 150, "10"], [0, 60, "4"], [1, 60, "4"], [2, 1, "1"]] as const) {
      const where = `${W}x${H} ${who} ${sunk} sunk, ${sinkIn} left`;
      const { arena, boxes, texts, fill, track } = frame(W, H, { sunk, sinkIn }, me, mine, time += 10);
      const l = hudLayout(W, H);
      expect(texts.filter((t) => t.s === GOAL_TEXT), where).toEqual([]);
      expect(track, where).toHaveLength(1);
      const bar = track[0];
      expect([bar.w, bar.h], where).toEqual([expect.closeTo(l.goal.w, 3), expect.closeTo(l.goal.h, 3)]);
      expect(bar.x >= 0 && bar.y >= 0 && bar.x + bar.w <= W && bar.y + bar.h <= H, where).toBe(true);
      expect(bar.y + bar.h, where).toBeLessThanOrEqual(l.arena.y);
      if (!sunk) expect(bar.y + bar.h, where).toBeLessThanOrEqual(arena.y);
      boxes.forEach((b, i) => expect(hit(b, bar), `${where} panel ${i}`).toBe(false));
      for (const [k, b] of Object.entries(hostBoxes(W, H))) expect(hit(b, bar), `${where} ${k}`).toBe(false);
      // Just the seconds stand on it, in its middle.
      const on = texts.filter((t) => hit(t.box, bar));
      expect(on.map((t) => t.s), where).toEqual([secs]);
      expect(on[0].x, where).toBeCloseTo(bar.x + bar.w / 2, 3);
      expect(on[0].px, where).toBeGreaterThanOrEqual(16);
      expect(fill, where).toHaveLength(1);
      expect(fill[0].x - bar.x, where).toBeCloseTo(3, 3); // it shrinks towards the left
      expect(fill[0].w, where).toBeCloseTo((bar.w - 6) * (sinkIn / config.sinkBarTicks), 3);
    }
  });

  it("shows player, ghost and spectator the same bar, and the goal line again without it", () => {
    let time = 12000;
    const see = (over: Record<string, unknown>, later = 0) => WHO.map(([, me, mine]) => {
      const { fill, track, texts } = frame(1280, 720, over, me, mine, time += 10, {}, later);
      return { fill, track, goal: texts.filter((t) => t.s === GOAL_TEXT).length };
    });
    for (const [over, later] of [[{ sinkIn: 150 }, 0], [{ sinkIn: 100 }, 0.03], [{ sunk: 1, sinkIn: 60 }, 0]] as const) {
      const [player, ghost, spectator] = see(over, later);
      expect(player.track).toHaveLength(1);
      expect(player.goal).toBe(0);
      expect(ghost).toEqual(player);
      expect(spectator).toEqual(player);
    }
    for (const over of [{ sinkIn: 151 }, { sunk: config.sinkMaxRings, sinkIn: 0 }, { sinkIn: 100, ticksLeft: 90 }, { phase: "results", sinkIn: 60 }]) {
      for (const v of see(over)) expect(v).toEqual({ fill: [], track: [], goal: 1 });
    }
    const width = (sinkIn: number, later: number) => frame(1280, 720, { sinkIn }, "p1", {}, time += 10, {}, later).fill[0].w;
    const steps = [width(100, 0), width(100, 0.02), width(100, 0.04), width(99, 0)];
    for (let i = 1; i < steps.length; i++) expect(steps[i]).toBeLessThan(steps[i - 1]); // between snapshots too
  });

  it("writes no word about the crumbling edge, whatever goes on", () => {
    let time = 15000;
    for (const phase of ["play", "results"]) for (const [, me, mine] of WHO) for (const sunk of [0, 1, 2, 3]) for (const sinkIn of sunk < 3 ? [900, 300, 151, 150, 45, 1] : [0]) {
      const { texts } = frame(390, 844, { phase, sunk, sinkIn }, me, mine, time += 10);
      expect(texts.filter((t) => /crumble/i.test(t.s)).map((t) => t.s), `${phase} ${sunk} ${sinkIn}`).toEqual([]);
    }
  });

  it("says how to win before the first snapshot has a round", () => {
    onSnapshot(null, {}, mockFx(200));
    const { ctx, texts } = badgeCtx();
    drawOverlay(ctx, mockFx(200));
    expect(texts.filter((t) => t.s === GOAL_TEXT)).toHaveLength(1);
  });

  const STATUS = /next round|revenge bomb|back in|edge crumbles|KO x|SPEED|longer blasts|reactor in/i;
  it("writes nothing over the arena and exactly one status line, in the timer panel, on every screen", () => {
    const calm = { level: 0, nextIn: 400, ticksLeft: 1500, reactorIn: 200 };
    const cases: Array<[string, Record<string, unknown>, Record<string, unknown>]> = [
      ["Reactor in 14s", calm, {}],
      ["Reactor in 14s", { ...calm, sinkIn: 45 }, {}],
      ["LONGER BLASTS IN 9", { ...calm, nextIn: 135 }, {}],
      ["REVENGE BOMB · 3", { ...calm, sinkIn: 45 }, { dead: true, respawn: 45, revenge: 45, killer: "p2" }],
      ["BACK IN 2", { ...calm, sinkIn: 45 }, { dead: true, respawn: 30, revenge: 0, killer: "p2" }],
      ["Next round in 5", { phase: "results", ticksLeft: 75, winner: "p1" }, {}],
      ["Next round in 5", { phase: "results", ticksLeft: 75, winner: "p2" }, { dead: true, respawn: 30, revenge: 30 }],
    ];
    for (const [W, H] of SCREENS) for (const [want, over, mine] of cases) {
      const { texts } = frame(W, H, over, "p1", mine);
      const where = `${W}x${H} ${want}`;
      const { arena: a, timer } = hudLayout(W, H);
      expect(texts.length, where).toBeGreaterThan(3);
      expect(texts.filter((t) => t.x > a.x && t.x < a.x + a.w && t.y > a.y && t.y < a.y + a.h).map((t) => t.s), where).toEqual([]);
      const status = texts.filter((t) => STATUS.test(t.s));
      expect(status, where).toHaveLength(1);
      expect(status[0].s, where).toContain(want); // whole, never cut off before its seconds
      expect(status[0].y, where).toBe(timer.y + 41);
    }
  });

  it("shows only the clock in the timer panel, and no score or round text, when no countdown runs", () => {
    const calm = { sinkIn: 0, nextIn: 0, reactorIn: 0 };
    for (const [W, H] of SCREENS) for (const me of ["p1", ""]) {
      const { boxes, texts } = frame(W, H, calm, me);
      const where = `${W}x${H} ${me || "spectator"}`;
      expect(boxes, where).toHaveLength(me ? 3 : 2); // the KO chain badge
      expect(boxes[0].h, where).toBeCloseTo(37, 0);
      const { timer, board } = hudLayout(W, H);
      expect(texts.filter((t) => hit(t.box, boxes[0])).map((t) => [t.s, t.y]), where).toEqual([["1:00", timer.y + 20]]);
      expect(boxes[1].y, where).toBe(board.y + 0.5); // the board stays where it is
      expect(texts.filter((t) => REPEATS.test(t.s) || STATUS.test(t.s)).map((t) => t.s), where).toEqual([]);
    }
  });

  it("keeps the scoreboard in the results, with more rows where a column has the room", () => {
    const { texts } = frame(1280, 720, { phase: "results", ticksLeft: 75, winner: "p1" });
    expect(texts.map((t) => t.s)).toContain("RESULTS");
    const rows = (W: number, H: number) => frame(W, H, { phase: "results", ticksLeft: 75 }).texts.filter((t) => /^(?:\d\. )?Pla/.test(t.s)).length;
    expect([rows(1280, 720), rows(390, 844)]).toEqual([7, 3]);
  });

  it("uses the mode with the larger arena and stays clear of the host's status line and Watch button", () => {
    const mode = (W: number, H: number) => hudLayout(W, H).mode;
    expect([mode(390, 844), mode(360, 640), mode(768, 1024)]).toEqual(["stack", "stack", "stack"]);
    expect([mode(800, 600), mode(1024, 768), mode(1280, 720), mode(844, 390)]).toEqual(["column", "column", "column", "column"]);
    expect(hudLayout(390, 844).goal.y).toBe(62); // the goal line first, the timer right below it
    expect(hudLayout(390, 844).timer.y).toBe(88);
    expect(hudLayout(800, 600).timer.y).toBe(30); // the status line's text ends at y 24
    expect(hudLayout(2560, 1080).timer.y).toBe(8); // the column is far right of it
  });

  it("keeps a place for the chain badge clear of everything else, and its label inside, whole, without changing another panel", () => {
    for (const [W, H] of [...SCREENS, ...MORE_SCREENS]) {
      const where = `${W}x${H}`;
      const l = hudLayout(W, H), c = l.chain;
      expect(c.h, where).toBeGreaterThanOrEqual(config.chainBadgePx);
      expect(c.w, where).toBeGreaterThanOrEqual(144);
      expect(c.x, where).toBeGreaterThanOrEqual(0);
      expect(c.y, where).toBeGreaterThanOrEqual(0);
      expect(c.x + c.w, where).toBeLessThanOrEqual(W);
      expect(c.y + c.h, where).toBeLessThanOrEqual(H);
      const r = Math.max(34, Math.min(46, Math.min(W, H) * 0.1)), pad = Math.max(24, Math.min(W, H) * 0.06);
      const others: Record<string, Box> = {
        arena: l.arena, goal: l.goal,
        timer: { ...l.timer, h: 54 },
        board: { ...l.board, h: 10 + l.board.rows * (l.mode === "stack" ? 20 : 24) },
        "status line": { x: 0, y: 0, w: 400, h: 24 },
        "watch chip": { x: W - 210, y: 0, w: 210, h: 36 },
        "watch chip on touch": { x: 0, y: 0, w: 218, h: 36 },
        "Watch button": { x: W - 108, y: 12, w: 96, h: 34 },
        joystick: { x: pad, y: H - pad - 124, w: 112, h: 112 },
        action: { x: W - pad - 2 * r, y: H - pad - 12 - 2 * r, w: 2 * r, h: 2 * r },
      };
      for (const [k, o] of Object.entries(others)) expect(hit(c, o), `${where} ${k}`).toBe(false);
      if (l.mode === "stack" && W < 500) expect(hit(l.arena, others.joystick), `${where} arena under the joystick`).toBe(false);

      const off = frame(W, H, {}, ""), on = frame(W, H, {}, "p1", { ko: 12 }); // off: a spectator without a leader
      expect(on.boxes.slice(0, 2), where).toEqual(off.boxes);
      expect(on.arena, where).toEqual(off.arena);
      expect(on.boxes, where).toHaveLength(3);
      const b = on.boxes[2];
      expect(b.x >= c.x && b.y >= c.y && b.x + b.w <= c.x + c.w && b.y + b.h <= c.y + c.h, where).toBe(true);
      const count = on.texts.find((t) => t.s === "12")!;
      expect(count.px, where).toBeGreaterThanOrEqual(11);
      expect(count.box.w, where).toBeLessThanOrEqual(config.chainBadgePx - 8); // inside the rim
      const text = on.texts.find((t) => t.s === "Your KO chain" || t.s === "KO chain")!;
      expect(text.y, where).toBeCloseTo(c.y + c.h / 2);
      expect(text.px, where).toBeGreaterThanOrEqual(11);
      expect(text.box.x + text.box.w, where).toBeLessThanOrEqual(c.x + c.w);
      expect(text.x, where).toBeGreaterThan(c.x + config.chainBadgePx);
      // Spectators: a long name is cut, the label is not.
      const seen = frame(W, H, {}, "", {}, 100, { p2: { ko: 12, lead: true } });
      const label = seen.texts.find((t) => t.s === " KO chain" || t.s === "KO chain")!;
      expect(label.box.x + label.box.w, where).toBeLessThanOrEqual(c.x + c.w);
      expect(label.x, where).toBeGreaterThan(c.x + config.chainBadgePx);
    }
    // Phones held upright keep the arena as wide as the screen.
    for (const [W, H] of [[390, 844], [360, 640], [375, 667]]) expect(hudLayout(W, H).arena.w).toBeCloseTo(W - 8);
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

describe("status line", () => {
  const T = config.tickHz;
  const calm = { phase: "play" as const, round: 4, ticksLeft: 2000, sunk: 0, sinkIn: 0, level: 0, nextIn: 0, reactorIn: 0 };
  const text = (rd: Record<string, unknown>, me?: Record<string, unknown>, reactor = false) => statusLine({ ...calm, ...rd }, me, reactor).text;

  it("shows the most urgent thing first: each beats everything below it", () => {
    // From the least to the most urgent, each added to what is already going on.
    const steps: Array<[string, Record<string, unknown>, Record<string, unknown>]> = [
      ["", {}, {}],
      ["Reactor in 20s", { reactorIn: 20 * T }, {}],
      ["LONGER BLASTS IN 10", { nextIn: 10 * T }, {}],
      ["SPEED 5.5s", {}, { boost: 5.5 * T }],
      ["CRATER OPENS 1", { crater: 40, craterIn: config.craterWarnTicks }, {}],
      ["BACK IN 2", {}, { dead: true, respawn: 2 * T }],
      ["DROP REVENGE BOMB · 2", {}, { revenge: 2 * T }],
      ["Next round in 5", { phase: "results", ticksLeft: 5 * T }, {}],
    ];
    const rd = {}, me = {};
    for (const [want, r, m] of steps) expect(text(Object.assign(rd, r), Object.assign(me, m))).toBe(want);
  });

  it("shows the sooner of the calm countdowns, and none that would only end after the round", () => {
    expect(text({ nextIn: 400, reactorIn: 350 }, {})).toBe("Reactor in 24s");
    expect(text({ nextIn: 200, reactorIn: 350 }, {})).toBe("Longer blasts in 14s");
    expect(text({ nextIn: 200, level: 2 }, {})).toBe("Longer blasts in 14s");
    expect(text({ nextIn: 60, level: 1 }, {})).toBe("LONGER BLASTS IN 4");
    expect(text({ nextIn: 300, reactorIn: 150 }, {})).toBe("Reactor in 10s");
    expect(text({ nextIn: 300, reactorIn: 150 }, {}, true)).toBe("Longer blasts in 20s");
    expect(text({ nextIn: 100, reactorIn: 200, ticksLeft: 90 }, {})).toBe("");
    expect(text({ crater: -1, craterIn: 150, reactorIn: 350 }, {})).toBe("Crater in 10s");
    expect(text({ crater: -1, craterIn: 400, reactorIn: 350 }, {})).toBe("Reactor in 24s");
    expect(text({ crater: -1, craterIn: 0 }, {})).toBe("");
    expect(text({ crater: -1, craterIn: 150, ticksLeft: 90 }, {})).toBe("");
  });

  it("leaves the falling edge to the bar: the others keep the line, however soon the fall is", () => {
    for (const sinkIn of [900, 300, config.sinkWarnTicks, 1]) {
      expect(text({ sinkIn }, {})).toBe("");
      expect(text({ sinkIn, reactorIn: 350 }, {})).toBe("Reactor in 24s");
      expect(text({ sinkIn, crater: 40, craterIn: config.craterWarnTicks }, {})).toBe("CRATER OPENS 1");
      expect(text({ sinkIn }, { boost: 5.5 * T })).toBe("SPEED 5.5s");
    }
  });

  it("counts down to the swap token, and to no reactor that the token would keep away", () => {
    expect(text({ swapIn: 450, nextIn: 500 }, {})).toBe("Swap token in 30s");
    expect(text({ swapIn: 450, nextIn: 300 }, {})).toBe("Longer blasts in 20s");
    expect(text({ swapIn: 0 }, {})).toBe("");
    expect(text({ swapIn: 100, ticksLeft: 90 }, {})).toBe("");
    expect(text({ swapIn: 300, reactorIn: 150 }, {})).toBe("Reactor in 10s");
    expect(text({ swapIn: 1, reactorIn: 1 }, {})).toBe("Swap token in 1s");
    expect(text({ swapIn: 150, reactorIn: 150, nextIn: 160 }, {})).toBe("Swap token in 10s");
  });

  it("is empty for spectators too when nothing counts down, and marks what is urgent", () => {
    expect(text({})).toBe("");
    const urgent = (rd: Record<string, unknown>, me?: Record<string, unknown>) => statusLine({ ...calm, ...rd }, me, false).urgent;
    expect([urgent({ nextIn: 20 }), urgent({}, { dead: true, revenge: 20 })]).toEqual([true, true]);
    expect([urgent({}), urgent({ sinkIn: 20 }), urgent({}, { boost: 20 }), urgent({}, { dead: true })]).toEqual([false, false, false, false]);
  });
});

describe("event text", () => {
  const NAMES = { k: "Kim", m: "Me", a: "Ada", b: "Bo", c: "Cy" };
  type Change = (prev: Ents, next: Ents) => void;
  const seq = (id: string, from: Record<string, unknown>, to: Record<string, unknown>): Change => (prev, next) => {
    Object.assign(prev[id].data as object, from);
    Object.assign(next[id].data as object, to);
  };
  const KO: Change = seq("b", { deaths: 0 }, { deaths: 1, killer: "k", dead: true });
  /** Every event with its text, from the least to the most important. */
  const EVENTS: Array<[string, Change]> = [
    ["SPEED +30%", (prev, next) => {
      prev.p1 = ent("p1", "pickup", { type: SPEED_PICKUP }, 300, 300);
      seq("m", { boost: 0 }, { boost: 90 })(prev, next);
    }],
    ["REVENGE!", seq("a", { revengeSeq: 0 }, { revengeSeq: 1 })],
    ["Kim +1 KO", KO],
    ["SPILL!", (_prev, next) => { next.s1 = ent("s1", "bomb", { type: SPILL_BOMB, owner: "b", rootOwner: "k", fuse: 4, fuseMax: 4 }, 380, 300); }],
    [`BLAST +${2 * config.blastGrowCells}`, seq("round", { level: 1 }, { level: 2 })],
    ["+5 LEADER KO!", seq("k", { bountySeq: 0 }, { bountySeq: 1 })],
    ["Kim WINS!", seq("round", {}, { phase: "results", winner: "k" })],
  ];
  const event = (text: string) => EVENTS.find(([s]) => s === text)![1];
  const FIELD = /BOMB|^SPEED \+|^BLAST|^MAX|REVENGE!|KO|SPILL|WINS|LOST|SPLASH/;

  function at(time: number, me = "m") {
    const fx = mockFx(time);
    return Object.assign(fx, { me, names: NAMES });
  }
  /** One snapshot in which all these things happen, on top of what is running. */
  function happen(time: number, changes: Change[], me = "m") {
    const world = (): Ents => ({
      round: roundEnt(), k: ent("k", "player", {}, 100, 100), m: ent("m", "player", {}, 300, 300),
      a: ent("a", "player", {}, 420, 100), b: ent("b", "player", {}, 380, 300), c: ent("c", "player", {}, 100, 420),
    });
    const prev = world(), next = world(), fx = at(time, me);
    for (const change of changes) change(prev, next);
    onSnapshot(prev, next, fx);
    return fx;
  }
  /** The event texts drawn at `time`. */
  function shown(time: number) {
    const texts: { s: string; x: number; y: number; style: string; alpha: number; px: number }[] = [];
    const px = (t: Record<string, unknown>) => Number(/([\d.]+)px/.exec(String(t.font))?.[1]);
    const ctx: any = new Proxy({} as Record<string, unknown>, {
      get(t, prop) {
        if (prop === "measureText") return (s: string) => ({ width: s.length * px(t) * 0.6 });
        if (prop === "fillText") return (s: string, x: number, y: number) => { if (FIELD.test(s) && !s.endsWith("KO chain")) texts.push({ s, x, y, style: String(t.fillStyle), alpha: Number(t.globalAlpha), px: px(t) }); };
        return () => undefined;
      },
    });
    drawOverlay(ctx, at(time));
    return texts;
  }
  const words = (time: number) => shown(time).map((t) => t.s);
  /** A new round: an empty slot. */
  const reset = (time: number) => onSnapshot({ round: ent("round", "round", { phase: "results", round: 1 }) }, { round: roundEnt() }, at(time));

  it("shows one text for many events at once: the most important", () => {
    EVENTS.forEach(([want], i) => {
      const t = 20000 + i * 10;
      reset(t);
      happen(t, EVENTS.slice(0, i + 1).map(([, change]) => change));
      expect(words(t + 0.5), want).toEqual([want]);
      reset(t + 1);
      happen(t + 1, [event(want)]); // and each of them alone
      expect(words(t + 1.5), want).toEqual([want]);
    });
  });

  it("never replaces a text by one of the same or a lower rank, and at once by a higher one, with a fresh time", () => {
    reset(20200);
    happen(20200, [KO]);
    happen(20200.3, [seq("a", { deaths: 0 }, { deaths: 1, killer: "c" })]);
    happen(20200.6, [event("REVENGE!"), event("SPEED +30%")]);
    expect(words(20200.7)).toEqual(["Kim +1 KO"]);
    happen(20201.2, [event("+5 LEADER KO!")]);
    expect(words(20201.2)).toEqual(["+5 LEADER KO!"]);
    expect(words(20202.6)).toEqual(["+5 LEADER KO!"]);
    expect(words(20202.8)).toEqual([]);
  });

  it("never shows a dropped or replaced event later, and nothing after 1.5 s", () => {
    reset(20210);
    happen(20210, EVENTS.map(([, change]) => change));
    for (let i = 0; i < 40; i++) expect(words(20210 + i * 0.1)).toEqual(i < 15 ? ["Kim WINS!"] : []);
    reset(20220);
    happen(20220, [KO]);
    const solid = shown(20221)[0], fading = shown(20221.4)[0];
    expect([solid.alpha, solid.px]).toEqual([1, 26]);
    expect(fading.alpha).toBeLessThan(0.5);
    expect([fading.x, fading.y]).toEqual([solid.x, solid.y]); // it does not rise
    expect(words(20221.55)).toEqual([]);
  });

  it("prefers the local player's own events, as actor or victim, but only within the same rank", () => {
    const other = seq("a", { deaths: 0 }, { deaths: 1, killer: "c" });
    for (const [i, mine] of [KO, seq("k", { deaths: 0 }, { deaths: 1, killer: "b" })].entries()) {
      const t = 20230 + i * 10; // "k" is the local player: first the killer, then the victim
      reset(t);
      happen(t, [other], "k");
      expect(words(t)).toEqual(["Cy +1 KO"]);
      happen(t + 0.1, [mine], "k");
      expect(words(t + 0.1)).toEqual([i ? "Bo +1 KO" : "Kim +1 KO"]);
      happen(t + 0.2, [event("SPILL!")], "a");
      expect(words(t + 0.2)).toEqual(["SPILL!"]);
    }
  });

  it("tells a knockout in one text, without the scorer's and the lost streak", () => {
    reset(20250);
    happen(20250, [KO, seq("b", { koRange: 2 }, { koRange: 0 }), seq("k", { bombs: 0, extraIn: 90, koRange: 0 }, { pend: 1, pendIn: 120, koRange: 1, bombs: 1, extraIn: 0 })], "k");
    expect(shown(20250.5)).toEqual([expect.objectContaining({ s: "Kim +1 KO", style: playerColor("k") })]);
    reset(20260);
    happen(20260, [seq("b", { deaths: 0 }, { deaths: 1, killer: "", drowned: true, dead: true })]);
    expect(words(20260)).toEqual(["KO!"]);
  });

  it("counts what the knockout puts into the killer's pot: 1 and half of the victim's pot, rounded up", () => {
    for (const [i, [pot, n]] of [[0, 1], [1, 2], [2, 2], [3, 3], [5, 4]].entries()) {
      const t = 20261 + i;
      reset(t);
      happen(t, [seq("b", { deaths: 0, pend: pot, pendIn: 50 }, { deaths: 1, killer: "k", dead: true, pend: 0, pendIn: 0 }), seq("k", {}, { pend: n, pendIn: 120 })]);
      expect(words(t), `pot of ${pot}`).toEqual([`Kim +${n} KO`]);
    }
    reset(20267); // nobody gets it, and the loss has no text of its own
    happen(20267, [seq("b", { deaths: 0, pend: 3 }, { deaths: 1, killer: "", dead: true, pend: 0 })]);
    expect(words(20267)).toEqual(["KO!"]);
  });

  it("shows pickups to the local player only", () => {
    reset(20270);
    happen(20270, [event("SPEED +30%")], "k");
    expect(words(20270)).toEqual([]);
  });

  it("announces longer blasts when the level rises only: not to a late client, nor at the end of a round", () => {
    const rise = (time: number, from: Record<string, unknown>, to: Record<string, unknown>) => { reset(time); happen(time, [seq("round", from, to)]); return words(time); };
    expect(rise(20280, { level: 0 }, { level: 1 })).toEqual(["BLAST +1"]);
    expect(rise(20290, { level: 1 }, { level: 2 })).toEqual(["BLAST +2"]);
    expect(rise(20300, { level: 2 }, { level: 2 })).toEqual([]);
    expect(rise(20310, {}, { level: 2 })).toEqual([]);
    expect(rise(20320, { level: 2 }, { level: 0, phase: "results" })).toEqual([]);
  });

  it("keeps the winner through the switch to the results, and clears the slot when the next round starts", () => {
    reset(20330);
    happen(20330, [event("Kim WINS!"), KO]);
    expect(words(20330)).toEqual(["Kim WINS!"]);
    onSnapshot({ round: ent("round", "round", { phase: "results", round: 1 }) }, { round: ent("round", "round", { phase: "results", round: 1 }) }, at(20330.5));
    expect(words(20330.5)).toEqual(["Kim WINS!"]);
    reset(20331);
    expect(words(20331)).toEqual([]);
  });

  it("still plays the sounds and sparks of the events that get no text", () => {
    reset(20340);
    const fx = happen(20340, [event("Kim WINS!"), event("SPEED +30%"), event("SPILL!"), event("+5 LEADER KO!"), KO, seq("k", { score: 0 }, { score: 5 })]);
    const sounds = fx.sfx.play.mock.calls.map(([n]: any[]) => n), colors = fx.particles.emit.mock.calls.map(([o]: any[]) => o.color);
    for (const n of ["powerup", "pickup", "hurt"]) expect(sounds).toContain(n);
    for (const c of ["#ffd54a", "#35e0ff", "#ff2d2d", playerColor("b"), playerColor("k")]) expect(colors).toContain(c);
    expect(words(20340)).toEqual(["Kim WINS!"]);
  });

  it("forgets what earlier frames drew when the overlay was skipped", () => {
    vi.stubGlobal("document", { createElement: () => ({ width: 0, height: 0, getContext: () => glow }) });
    const glow: any = new Proxy({}, { get: (_t, p) => (p === "createRadialGradient" ? () => ({ addColorStop() {} }) : () => ({ width: 50 })), set: () => true });
    reset(20350);
    for (let i = 0; i < 20; i++) {
      const p = ent("a", "player", {}, 260, 340);
      drawEntity(glow, p, at(20349 + i * 0.01));
      nameStyle(p, "Ada", at(20349 + i * 0.01));
    }
    happen(20350, [KO, (prev, next) => { for (const w of [prev, next]) Object.assign(w.b, { x: 260, y: 340 }); }]);
    expect(shown(20350)[0]).toMatchObject({ x: 260, y: 340 }); // right where it happened
    vi.unstubAllGlobals();
  });
});

/** A small deterministic generator for layouts. */
function lcg(seed: number): (lo: number, hi: number) => number {
  let s = seed >>> 0;
  return (lo, hi) => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return lo + (s / 4294967296) * (hi - lo); };
}
const overlap = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const boxAt = (p: { x: number; y: number }, w: number, h: number): Box => ({ x: p.x - w / 2, y: p.y - h / 2, w, h });

describe("placing the event text", () => {
  const AREA: Box = { x: 100, y: 50, w: 600, h: 520 };
  const still = (x: number, y: number, w: number, h: number): Obstacle => ({ x, y, w, h, vx: 0, vy: 0 });

  it("never covers an obstacle nor leaves the area, and finds a place where the event is not walled in", () => {
    let found = 0;
    for (let seed = 1; seed <= 400; seed++) {
      const r = lcg(seed);
      const list = Array.from({ length: Math.floor(r(0, 60)) }, () => ({ x: r(60, 700), y: r(20, 570), w: r(10, 110), h: r(10, 90), vx: r(-6, 6), vy: r(-6, 6) }));
      const w = r(60, 320), h = r(20, 45);
      let prev: { x: number; y: number } | null = null;
      for (let step = 0; step < 6; step++) {
        for (const o of list) { o.x += o.vx; o.y += o.vy; }
        const at = placeText(w, h, { x: r(0, 800), y: r(0, 600) }, list, AREA, prev);
        if (at) {
          found++;
          const b = boxAt(at, w, h);
          expect(list.some((o) => overlap(b, o)), `seed ${seed}`).toBe(false);
          expect(b.x).toBeGreaterThanOrEqual(AREA.x - 1e-6);
          expect(b.y).toBeGreaterThanOrEqual(AREA.y - 1e-6);
          expect(b.x + w).toBeLessThanOrEqual(AREA.x + AREA.w + 1e-6);
          expect(b.y + h).toBeLessThanOrEqual(AREA.y + AREA.h + 1e-6);
          if (prev && !list.some((o) => overlap(boxAt(prev!, w, h), o))) expect(at).toEqual(prev); // stays put
        }
        prev = at;
      }
    }
    expect(found).toBeGreaterThan(1200);
  });

  it("goes above the event first, then below, and to the free gap far away when all is crowded", () => {
    const body = still(380, 280, 40, 40), anchor = { x: 400, y: 300 };
    const above = placeText(120, 30, anchor, [body], AREA)!;
    expect(above.x).toBe(400);
    expect(above.y).toBeLessThan(265);
    expect(above.y).toBeGreaterThan(230);
    const below = placeText(120, 30, anchor, [body, still(300, 150, 200, 130)], AREA)!;
    expect(below.x).toBe(400);
    expect(below.y).toBeGreaterThan(335);
    const gap = placeText(120, 30, anchor, [still(100, 50, 600, 420), still(100, 470, 440, 100)], AREA)!;
    expect(gap.x).toBeGreaterThan(600);
    expect(gap.y).toBeGreaterThan(484);
  });

  it("moves only as far as it must when something walks into it, and avoids what is about to come", () => {
    const at = { x: 400, y: 300 };
    expect(placeText(120, 30, at, [still(0, 0, 90, 40)], AREA, at)).toEqual(at);
    const moved = placeText(120, 30, { x: 150, y: 500 }, [still(330, 290, 40, 40)], AREA, at)!;
    expect(Math.hypot(moved.x - at.x, moved.y - at.y)).toBeLessThan(70); // near where it was, not back at the event
    const walker = { ...still(280, 285, 30, 30), vx: 8 }; // free now, reaches the text within half a second
    const safe = placeText(120, 30, at, [walker], AREA)!;
    expect(safe).not.toEqual(at);
    expect(overlap(boxAt(safe, 120, 30), { ...walker, w: 30 + 60 })).toBe(false);
  });

  it("gives up when everything is covered or the text does not fit", () => {
    expect(placeText(120, 30, { x: 400, y: 300 }, [still(0, 0, 900, 700)], AREA)).toBeNull();
    expect(placeText(601, 30, { x: 400, y: 300 }, [], AREA)).toBeNull();
  });
});

describe("the event text in a crowd", () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  /** A canvas that keeps its transform and records on-screen boxes of all circles (bodies, rings, pips, bombs), bomb bars and texts. */
  function screenCtx() {
    type S = Record<string, any>;
    let t: S = { globalAlpha: 1, ox: 0, oy: 0, k: 1 };
    const stack: S[] = [];
    const circles: Box[] = [], bars: Box[] = [], texts: Array<{ s: string; box: Box }> = [];
    const px = () => Number(/([\d.]+)px/.exec(String(t.font))?.[1]);
    let path: Box[] = [];
    const draw = (stroke: boolean) => () => {
      if (!stroke && t.fillStyle === BAR.back) bars.push({ x: t.ox, y: t.oy, w: BAR.w * t.k, h: BAR.h * t.k });
      if (t.globalAlpha === 0.32) return; // marks on the floor
      const o = stroke ? (t.lineWidth * t.k) / 2 : 0;
      for (const b of path) circles.push({ x: b.x - o, y: b.y - o, w: b.w + 2 * o, h: b.h + 2 * o });
    };
    const api: Record<string, unknown> = {
      save: () => { stack.push({ ...t }); }, restore: () => { t = stack.pop() ?? t; },
      translate: (x: number, y: number) => { t.ox += x * t.k; t.oy += y * t.k; }, scale: (k: number) => { t.k *= k; },
      beginPath: () => { path = []; },
      arc: (x: number, y: number, r: number) => { path.push({ x: t.ox + (x - r) * t.k, y: t.oy + (y - r) * t.k, w: 2 * r * t.k, h: 2 * r * t.k }); },
      fill: draw(false), stroke: draw(true),
      measureText: (s: string) => ({ width: s.length * px() * 0.6 }),
      fillText: (s: string, x: number, y: number) => {
        const w = s.length * px() * t.k * 0.6, h = px() * t.k, cx = t.ox + x * t.k, cy = t.oy + y * t.k;
        texts.push({ s, box: { x: t.textAlign === "left" ? cx : cx - w / 2, y: cy - h * (t.textBaseline === "alphabetic" ? 0.8 : 0.5), w, h } });
      },
      createRadialGradient: () => ({ addColorStop() {} }), createLinearGradient: () => ({ addColorStop() {} }),
    };
    const ctx: any = new Proxy({}, {
      get: (_t, prop) => (prop in api ? api[prop as string] : prop in t ? t[prop as string] : () => undefined),
      set: (_t, prop, v) => { t[prop as string] = v; return true; },
    });
    return { ctx, circles, bars, texts };
  }

  it("overlaps no body, ring, pip, bomb, bomb bar or name on any screen, while everything moves and shakes", () => {
    const sprite = screenCtx().ctx;
    vi.stubGlobal("document", { createElement: () => ({ width: 0, height: 0, getContext: () => sprite }) });
    const drawn: Record<string, number> = {};
    let clear = 0;
    let time = 30000;
    for (const [W, H] of [[390, 844], [844, 390], [800, 600], [853, 480], [768, 1024], [1280, 720], [1920, 1080]]) for (const [run, n] of [6, 12, 20].entries()) {
      const r = lcg(W * 31 + run);
      const cell = (count: number) => (Math.floor(r(1, count - 1)) + 0.5) * config.cell;
      const names: Record<string, string> = {};
      const ents: Ents = {};
      for (let i = 0; i < n; i++) {
        const id = `p${i}`, dead = i % 5 === 4;
        names[id] = "Longest name there is".slice(0, 3 + ((i * 5) % 17));
        ents[id] = {
          ...ent(id, "player", {
            dead, revenge: dead && i % 2 ? 40 : 0, respawn: 40, lead: i === 1 || i === 9, shield: i % 6 === 1, koRange: dead ? 0 : i % 5, bombs: i % 2, extraIn: i % 2 ? 0 : 100,
            boost: i % 6 === 3 ? 60 : 0, protect: i % 6 === 5 ? 20 : 0, charge: !dead && i % 4 === 2 ? 9 : 0,
          }, cell(config.cols), cell(config.rows)),
          r: 15, vx: i % 2 ? r(-5, 5) : 0, vy: i % 2 ? 0 : r(-5, 5),
        };
      }
      ["normal", HEAVY_BOMB, REVENGE_BOMB, SPILL_BOMB, "normal"].slice(0, n / 2).forEach((type, i) => {
        ents[`b${i}`] = { ...ent(`b${i}`, "bomb", { type, owner: `p${i}`, fuse: 10, fuseMax: 45 }, cell(config.cols), cell(config.rows)), r: 15.2 };
      });
      ents[REACTOR_ID] = { ...ent(REACTOR_ID, "bomb", { type: REACTOR_BOMB, range: 3, grow: 50, fuse: 1e6, fuseMax: 1e6 }, (REACTOR_CX + 0.5) * config.cell, (REACTOR_CY + 0.5) * config.cell), r: 15.2 };
      const round = roundEnt();
      Object.assign(round.data as object, { ticksLeft: 900, sinkIn: 300 });
      time += 100;
      const camera = new Camera().resize(W, H);
      const fx = Object.assign(mockFx(time), { camera, me: run ? "p0" : "", names });
      const layout = hudLayout(W, H);
      camera.zoom = layout.zoom;
      camera.bounds = layout.bounds;
      onSnapshot({ round: ent("round", "round", { phase: "results", round: 1 }) }, { round }, fx);
      const before = { ...ents.p0, data: { ...(ents.p0.data as object), deaths: 0 } } as Entity;
      ents.p0 = { ...before, data: { ...(before.data as object), deaths: 1, killer: "p1" } } as Entity;
      onSnapshot({ round, ...ents, p0: before }, { round, ...ents }, fx);
      camera.shake(12, 0.5);
      const label = `${names.p1} +1 KO`;
      for (let f = 0; f < 45; f++) {
        fx.time = time + f / 30;
        for (const e of Object.values(ents)) {
          e.x += e.vx / 2; // half a tick per frame
          e.y += e.vy / 2;
          if (e.x < 60 || e.x > 540) e.vx = -e.vx;
          if (e.y < 60 || e.y > 460) e.vy = -e.vy;
        }
        const c = screenCtx();
        camera.follow(300, 260).update(1 / 30);
        camera.apply(c.ctx); // the frame as apps/client/src/game/main.ts draws it
        const list = Object.values(ents);
        const shapes = list.map((e) => { const from = c.circles.length; drawEntity(c.ctx, e, fx); return c.circles.slice(from).map((b) => ({ ...b, id: e.id })); }).flat();
        Object.assign(c.ctx, { textAlign: "center", textBaseline: "alphabetic" });
        const placed: Array<{ at: string; box: Box; own: number | null }> = []; // own: the middle of the bar this name may touch
        for (const e of list) {
          if (!names[e.id]) continue;
          const st = nameStyle(e, names[e.id], fx);
          c.ctx.font = `650 ${Math.max(st.size!, 12 / camera.zoom)}px Geist`;
          c.ctx.fillText(names[e.id], e.x, e.y - e.r - 6 + st.dy!);
          const d = e.data as Record<string, unknown>;
          if (st.alpha! < (!d.dead ? 1 : d.revenge ? 0.9 : 0.4)) continue; // found no place, or has just found one
          clear++;
          const { box } = c.texts[c.texts.length - 1];
          const at = `${names[e.id]} (${e.id}) on ${W}x${H}, ${n} players, frame ${f}`;
          // Only at the arena's top edge, where there is no room for both, does a name lie on its own player's bar.
          const atEdge = e.y - e.r - 6 + st.dy! - Math.max(st.size!, 12 / camera.zoom) * 0.95 < 0.01;
          placed.push({ at, box, own: atEdge ? camera.worldToScreen(e.x, e.y).x : null });
          expect(shapes.filter((b) => overlap(b, box) && !(atEdge && b.id === e.id)), at).toEqual([]);
          expect(c.texts.slice(0, -1).filter((t) => overlap(t.box, box)).map((t) => t.s), at).toEqual([]);
        }
        camera.reset(c.ctx);
        const solid = c.texts.length; // names and marks on the players
        drawOverlay(c.ctx, fx);
        const where = `${W}x${H} ${n} players frame ${f}`;
        // Every living player has their bar, or it is gone under the bars of the others (barAlphas).
        const living = list.filter((e) => e.kind === "player" && !(e.data as Record<string, unknown>).dead);
        const mid = (e: Entity) => camera.worldToScreen(e.x, e.y).x;
        const own = living.filter((e) => c.bars.some((b) => Math.abs(b.x + b.w / 2 - mid(e)) < 2));
        expect(c.bars.length, where).toBeLessThanOrEqual(living.length);
        for (const e of living) if (!own.includes(e)) expect(c.bars.some((b) => Math.abs(b.x + b.w / 2 - mid(e)) < b.w), `${e.id}, ${where}`).toBe(true);
        for (const n of placed) expect(c.bars.filter((b) => overlap(b, n.box) && !(n.own !== null && Math.abs(b.x + b.w / 2 - n.own) < 2)), n.at).toEqual([]);
        const texts = c.texts.slice(solid).filter((t) => t.s.includes(" +1 KO"));
        expect(texts.length, where).toBeLessThanOrEqual(1);
        const onBar = (t: { s: string; box: Box }) => /^\d+s$/.test(t.s) && c.bars.some((b) => Math.abs(t.box.x + t.box.w / 2 - b.x - b.w / 2) < 0.01 && overlap(t.box, b)); // the seconds left of a recharge
        expect(c.texts.slice(solid).filter((t) => overlap(t.box, layout.arena) && !texts.includes(t) && !onBar(t)).map((t) => t.s), where).toEqual([]);
        if (!texts.length) continue;
        drawn[`${W}x${H} ${n}`] = (drawn[`${W}x${H} ${n}`] ?? 0) + 1;
        const { s, box } = texts[0];
        expect(s, where).toBe(label);
        expect([...c.circles, ...c.bars].filter((b) => overlap(b, box)), where).toEqual([]);
        expect(c.texts.slice(0, solid).filter((t) => overlap(t.box, box)).map((t) => t.s), where).toEqual([]);
        expect(box.x, where).toBeGreaterThanOrEqual(layout.arena.x);
        expect(box.y, where).toBeGreaterThanOrEqual(layout.arena.y);
        expect(box.x + box.w, where).toBeLessThanOrEqual(layout.arena.x + layout.arena.w);
        expect(box.y + box.h, where).toBeLessThanOrEqual(layout.arena.y + layout.arena.h);
      }
      if (n < 20) expect(drawn[`${W}x${H} ${n}`], `${W}x${H} ${n} players: frames with the text`).toBe(45);
    }
    expect(clear).toBeGreaterThan(5000); // of 11970: it did not skip nearly all of them
  });
});

describe("no text on the field", () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it("draws every entity in every state, and the background, without a single text", () => {
    const texts: string[] = [];
    let drawn = 0;
    const ctx: any = new Proxy({ globalAlpha: 1 } as Record<string, unknown>, {
      get(t, prop) {
        if (prop === "fillText" || prop === "strokeText") return (s: string) => { texts.push(s); };
        if (prop === "fill" || prop === "stroke") return () => { drawn++; };
        if (prop === "measureText") return () => ({ width: 50 });
        if (prop === "createRadialGradient" || prop === "createLinearGradient") return () => ({ addColorStop() {} });
        return prop in t ? t[prop as string] : () => undefined;
      },
    });
    vi.stubGlobal("document", { createElement: () => ({ width: 0, height: 0, getContext: () => ctx }) });
    const blast = { ticksLeft: 5, up: 1, down: 1, left: 1, right: 1 };
    const states: Array<[string, Record<string, unknown>]> = [
      ...[{}, { lead: true }, { lead: true, shield: true }, { shield: true }, { boost: 60 }, { protect: 20 }, { shoved: 4 }, { charge: 9 }, { charge: 9, lead: true }, { koRange: 5 }, { bombs: 0, extraIn: 100 },
        { dead: true }, { dead: true, revenge: 30 }, { dead: true, revenge: 30, lead: true }, { dead: true, drowned: true, respawn: 40 }, { dead: true, drowned: true, respawn: 10, revenge: 5 },
      ].map((d): [string, Record<string, unknown>] => ["player", d]),
      ...["normal", HEAVY_BOMB, REVENGE_BOMB, SPILL_BOMB].map((type): [string, Record<string, unknown>] => ["bomb", { type, owner: "a", fuse: 10, fuseMax: 45 }]),
      ...[2, 3, 4, 5, 6].map((range): [string, Record<string, unknown>] => ["bomb", { type: REACTOR_BOMB, range, grow: 50 }]),
      ...["blast+1", SPEED_PICKUP, SHIELD_PICKUP].map((type): [string, Record<string, unknown>] => ["pickup", { type }]),
      ["blast", blast], ["blast", { ...blast, revenge: true }], ["blast", { ...blast, spill: "a" }],
    ];
    const fx = Object.assign(mockFx(25000), { me: "a", names: { a: "Ada" } });
    const waiting = roundEnt();
    Object.assign(waiting.data as object, { reactorIn: 100, sunk: 0, sinkIn: 10 });
    onSnapshot(null, { round: waiting }, fx);
    drawBackground(ctx, fx); // with the marker of the next reactor and a ring about to sink
    for (const [kind, data] of states) {
      const e = ent("a", kind, data);
      onSnapshot(null, { round: roundEnt(), [kind === "bomb" && data.type === REACTOR_BOMB ? REACTOR_ID : "a"]: e }, fx);
      const before = drawn;
      drawBackground(ctx, fx);
      drawEntity(ctx, e, fx);
      if (kind !== "bomb" || data.type !== SPILL_BOMB) if (data.spill === undefined) expect(drawn, `${kind} ${JSON.stringify(data)}`).toBeGreaterThan(before);
    }
    expect(texts).toEqual([]);
  });
});

describe("names", () => {
  const NAMES: Record<string, string> = { a: "Adelaide", b: "Benjamin", c: "Clementine", me: "Myself" };
  let now = 40000;
  const sprite: any = new Proxy({}, { get: (_t, p) => (p === "createRadialGradient" ? () => ({ addColorStop() {} }) : p === "measureText" ? (s: string) => ({ width: s.length * 8 }) : () => undefined), set: () => true });
  beforeEach(() => { now += 100; vi.stubGlobal("document", { createElement: () => ({ width: 0, height: 0, getContext: () => sprite }) }); });
  afterEach(() => { vi.unstubAllGlobals(); });

  const at = (id: string, x: number, y: number, data: Record<string, unknown> = {}) => ({ ...ent(id, "player", data, x, y), r: 15 }) as Entity;
  /** One frame as the renderer draws it: the style of each name and the room it takes. */
  function frame(list: Entity[], dt = 1 / 30, me = "", zoom = 1) {
    now += dt;
    const fx = Object.assign(mockFx(now), { me, names: NAMES });
    fx.camera.zoom = zoom;
    for (const e of list) drawEntity(sprite, e, fx);
    const out: Record<string, { dy: number; alpha: number; box: Box }> = {};
    for (const e of list) {
      if (!NAMES[e.id]) continue;
      const st = nameStyle(e, NAMES[e.id], fx), size = Math.max(st.size!, 12 / zoom), w = (NAMES[e.id].length * 8 * size) / 13;
      expect(st.alpha).toBeGreaterThanOrEqual(0);
      expect(st.dy).toBeGreaterThanOrEqual(-60);
      expect(st.dy).toBeLessThanOrEqual(20);
      out[e.id] = { dy: st.dy!, alpha: st.alpha!, box: { x: e.x - w / 2, y: e.y - e.r - 6 + st.dy! - size * 0.8, w, h: size } };
    }
    return out;
  }
  const USUAL = () => frame([at("a", 300, 300)], 100).a.dy;
  /** Bombs all over the reach of a name at (300, 300). */
  const wall = [[265, 215], [300, 215], [335, 215], [265, 250], [300, 250], [335, 250]].map(([x, y], i) => ({ ...ent(`w${i}`, "bomb", { fuse: 30, fuseMax: 45 }, x, y), r: 15.2 }) as Entity);

  it("puts two players' names side by side on two rows, on phones too", () => {
    for (const zoom of [1, 0.64]) {
      const f = frame([at("a", 300, 300), at("b", 340, 300)], 100, "", zoom);
      expect(overlap(f.a.box, f.b.box)).toBe(false);
      expect([f.a.alpha, f.b.alpha]).toEqual([1, 1]);
      expect(f.b.dy).toBeLessThan(f.a.dy);
    }
  });

  it("moves a name up over a player or a bomb above", () => {
    for (const above of [at("b", 300, 260), { ...ent("w", "bomb", { fuse: 30, fuseMax: 45 }, 300, 262), r: 15.2 } as Entity]) {
      const usual = USUAL();
      const a = frame([at("a", 300, 300), above], 100).a;
      expect(a.dy).toBeLessThan(usual - 10);
      expect(a.alpha).toBe(1);
      expect(overlap(a.box, { x: above.x - 19, y: above.y - 19, w: 38, h: 38 })).toBe(false);
    }
  });

  it("stays at the usual place, invisible, when everything is taken, and fades there and back", () => {
    const usual = USUAL(), a = at("a", 300, 300);
    expect(frame([a, ...wall], 100).a).toMatchObject({ dy: usual, alpha: 0 });
    const alphas = [frame([a], 100).a, ...Array.from({ length: 8 }, () => frame([a, ...wall]).a)].map((s) => s.alpha);
    expect(alphas[0]).toBe(1);
    expect(alphas[1]).toBeGreaterThan(0.6);
    expect(alphas.at(-1)).toBeCloseTo(0);
    for (let i = 1; i < alphas.length; i++) expect(alphas[i]).toBeLessThanOrEqual(alphas[i - 1]);
    const back = frame([a]).a;
    expect(back.dy).toBe(usual);
    expect(back.alpha).toBeLessThan(0.6);
  });

  it("never moves while the neighbours stand still, nor for one who only passes by", () => {
    const still = [at("a", 300, 300), at("b", 340, 300), at("c", 320, 260), at("me", 280, 260)];
    const first = frame(still, 100, "me");
    for (let i = 0; i < 60; i++) expect(frame(still, 1 / 30, "me")).toEqual(first);

    const a = at("a", 300, 300), b = at("b", 300, 260), usual = USUAL();
    const up = frame([a, b], 100).a.dy;
    for (let i = 0; i < 8; i++) expect(frame([a]).a.dy).toBe(up); // free again, but not for long enough
    expect(frame([a, b]).a.dy).toBe(up);
    const after = Array.from({ length: 15 }, () => frame([a]).a.dy);
    expect(after[5]).toBe(up);
    expect(after.at(-1)).toBe(usual);
    expect(new Set(after).size).toBe(2);
  });

  it("gives the local player's name its usual place, wherever they are in the list", () => {
    const me = at("me", 320, 300), usual = USUAL();
    const f = frame([at("a", 300, 300), at("b", 340, 300), me], 100, "me");
    expect(f.me).toMatchObject({ dy: usual, alpha: 1 });
    expect(f.a.dy).toBeLessThan(usual);
    expect(overlap(f.a.box, f.b.box)).toBe(false);
  });

  it("keeps the name of a top-row player inside the arena and off the face, with a shield too", () => {
    for (const zoom of [1, 0.64]) for (const more of [{}, { shield: true }, { lead: true }, { lead: true, shield: true }, { shield: true, bombs: 0, extraIn: 30 }]) {
      const where = JSON.stringify({ zoom, ...more }), a = at("a", 100, 1.5 * config.cell, more);
      const { dy, alpha } = frame([a], 100, "", zoom).a, px = Math.max(nameStyle(a, NAMES.a, mockFx(now)).size!, 12 / zoom), line = a.y - a.r - 6 + dy;
      expect(alpha, where).toBe(1);
      expect(line - px * 0.95, where).toBeGreaterThanOrEqual(-0.001); // with its outline
      expect(line + px * 0.35, where).toBeLessThan(a.y - a.r);
    }
  });

  it("does not rise out of the arena into the HUD", () => {
    const top = frame([at("a", 300, 60), at("b", 310, 60), at("c", 320, 60)], 100);
    for (const { box } of Object.values(top)) expect(box.y).toBeGreaterThanOrEqual(0);
    expect(top.c.alpha).toBe(0);
  });
});

describe("sinking rings", () => {
  const { cols, rows, cell } = config;
  const SEA = "#123f78";
  const BRICK = "#b8612e";
  const HOT = "#ff5a1f", DARK = "#0b0709", CHIP = "#d8c3a4"; // glow, cracks, broken edge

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

  /** How each cell is drawn: the place and size of its picture, and the length and widths of the dark cracks in it. */
  function crumble(round: Entity, time = 2000) {
    const made = new Map<unknown, { len: number; width: number }>(), images: Array<{ img: unknown; x: number; y: number; w: number }> = [];
    const canvas = (keep: boolean) => {
      const own = { len: 0, width: 0 }, lines: Array<{ style: string; width: number; pts: number[][] }> = [];
      let len = 0, at = [0, 0], pts: number[][] = [];
      const ctx: any = new Proxy({ globalAlpha: 1 } as Record<string, unknown>, {
        get(t, prop) {
          if (prop === "beginPath") return () => { len = 0; pts = []; };
          if (prop === "moveTo") return (...p: number[]) => { at = p; pts.push(p); };
          if (prop === "lineTo") return (...p: number[]) => { len += Math.hypot(p[0] - at[0], p[1] - at[1]); at = p; pts.push(p); };
          if (prop === "stroke") return () => {
            lines.push({ style: String(t.strokeStyle), width: Number(t.lineWidth), pts });
            if (t.strokeStyle === DARK && t.globalCompositeOperation !== "destination-out") { own.len += len; own.width = Number(t.lineWidth); }
          };
          if (prop === "drawImage" && keep) return (img: unknown, x: number, y: number, w: number) => { images.push({ img, x, y, w }); };
          if (prop === "createRadialGradient" || prop === "createLinearGradient") return () => ({ addColorStop() {} });
          return prop in t ? t[prop as string] : () => undefined;
        },
      });
      return { ctx, own, lines };
    };
    vi.stubGlobal("document", { createElement: () => { const c = canvas(false), el = { width: 0, height: 0, getContext: () => c.ctx }; made.set(el, c.own); return el; } });
    const draw = (r: Entity) => {
      onSnapshot(null, { round: r }, mockFx(time));
      images.length = 0;
      const c = canvas(true);
      drawBackground(c.ctx, mockFx(time));
      return c.lines;
    };
    draw(island(0, 0, "results")); // forgets the art of the test before
    made.clear();
    const lines = draw(round);
    const cells = images.filter((m) => m.w <= cell + 1).map((m) => {
      const cx = Math.floor((m.x + cell / 2) / cell), cy = Math.floor((m.y + cell / 2) / cell);
      return { cx, cy, ring: ringOf(cx, cy), dx: m.x + m.w / 2 - (cx + 0.5) * cell, dy: m.y + m.w / 2 - (cy + 0.5) * cell, w: m.w, len: 0, width: 0, ...made.get(m.img) };
    });
    return { cells, cracked: cells.filter((c) => c.len > 0), edge: lines.filter((l) => l.style === DARK || l.style === CHIP), sprites: made.size };
  }
  const inRings = (rings: number[]) => Array.from({ length: cols * rows }, (_, i) => ringOf(i % cols, Math.floor(i / cols))).filter((r) => rings.includes(r)).length;
  const START = config.sinkStartSeconds * config.tickHz, WARNED = config.sinkWarnTicks;

  it("cracks every cell of the ring that falls next, from the first second, and no other", () => {
    for (const [sunk, sinkIn, rings] of [[0, START, [0, 1]], [0, 300, [0, 1]], [0, WARNED + 1, [0, 1]]] as Array<[number, number, number[]]>) {
      const { cracked, cells } = crumble(island(sunk, sinkIn));
      expect(cells).toHaveLength(cols * rows);
      expect(cracked).toHaveLength(inRings(rings));
      expect(new Set(cracked.map((c) => c.ring))).toEqual(new Set(rings));
      for (const c of cracked) expect(c.len).toBeGreaterThan(8);
    }
    for (const round of [island(config.sinkMaxRings, 0), island(0, 300, "results"), island(1, 20, "results")]) {
      const { cracked, edge } = crumble(round);
      expect(cracked).toEqual([]);
      expect(edge).toEqual([]);
    }
  });

  it("cracks the rings after it more lightly while the edge falls, and never the core", () => {
    for (const [sunk, sinkIn, next, later] of [[0, WARNED, [0, 1], [2, 3]], [1, config.sinkStepTicks, [2], [3]], [1, 20, [2], [3]], [2, 20, [3], []]] as Array<[number, number, number[], number[]]>) {
      const { cracked } = crumble(island(sunk, sinkIn));
      expect(new Set(cracked.map((c) => c.ring))).toEqual(new Set([...next, ...later]));
      expect(cracked).toHaveLength(inRings([...next, ...later]));
      const widths = (rings: number[]) => cracked.filter((c) => rings.includes(c.ring)).map((c) => c.width);
      for (const w of widths(later)) expect(w).toBeLessThan(Math.min(...widths(next)) * 0.6);
    }
  });

  it("breaks up more and more as the time runs down, not all cells at once", () => {
    const at = (sinkIn: number) => crumble(island(0, sinkIn)).cracked;
    const looks = [START, 600, 300, WARNED + 1, 1].map(at);
    const sum = (list: typeof looks[0], k: "len" | "width") => list.reduce((s, c) => s + c[k], 0);
    for (let i = 1; i < looks.length; i++) {
      expect(sum(looks[i], "len")).toBeGreaterThan(sum(looks[i - 1], "len"));
      expect(sum(looks[i], "width")).toBeGreaterThan(sum(looks[i - 1], "width"));
    }
    expect(sum(looks[4], "len")).toBeGreaterThan(2 * sum(looks[0], "len"));
    let most = 0;
    const stages = (sinkIn: number) => {
      onSnapshot(null, { round: island(0, sinkIn) }, mockFx(2000));
      return Array.from({ length: cols * rows }, (_, i) => crumbleStage(i % cols, Math.floor(i / cols), 2000)).filter((s) => s > 0);
    };
    let before = stages(START);
    for (let left = START - 1; left > 0; left--) {
      const now = stages(left);
      most = Math.max(most, now.filter((s, i) => s !== before[i]).length);
      expect(now.every((s, i) => s >= before[i])).toBe(true); // never heals
      before = now;
    }
    expect(most).toBeLessThan(before.length / 4); // new art comes a few cells at a time
  });

  it("makes the art of a cell once per look, not once per frame", () => {
    expect(crumble(island(0, 300)).sprites).toBeGreaterThanOrEqual(inRings([0, 1]));
    let made = 0;
    vi.stubGlobal("document", { createElement: () => { made++; return { width: 0, height: 0, getContext: () => recCtx().ctx }; } });
    for (let i = 0; i < 5; i++) background(island(0, 300), 2000 + i);
    expect(made).toBe(0);
  });

  it("breaks off along a jagged line on the falling side of the border to the land that stays", () => {
    for (const sunk of [0, 1, 2]) {
      const { edge } = crumble(island(sunk, 50));
      expect(edge.map((l) => l.style)).toEqual([CHIP, DARK]);
      const near = (sunk + 2) * cell, right = cols * cell - near, bottom = rows * cell - near;
      const out = edge[1].pts.map(([x, y]) => Math.max(near - x, x - right, near - y, y - bottom));
      expect(Math.min(...out)).toBeGreaterThan(0);
      expect(Math.max(...out)).toBeLessThan(cell / 3);
      expect(new Set(out.map((v) => v.toFixed(1))).size).toBeGreaterThan(10); // not a straight line
    }
  });

  it("opens gaps only between the tiles about to fall, and keeps every tile still on its cell", () => {
    for (const c of crumble(island(0, WARNED + 1)).cells) expect(c.w).toBeGreaterThanOrEqual(cell);
    for (const [sunk, rings] of [[0, [0, 1]], [1, [2]], [2, [3]]] as Array<[number, number[]]>) {
      for (const sinkIn of [30, 17, 5, 1]) for (const time of [2000, 2000.37]) {
        const { cells } = crumble(island(sunk, sinkIn), time);
        const loose = cells.filter((c) => c.w < cell);
        expect(loose).toHaveLength(inRings(rings));
        for (const c of loose) {
          expect(rings).toContain(c.ring);
          expect(c.dx).toBeCloseTo(0, 6);
          expect(c.dy).toBeCloseTo(0, 6);
        }
        for (const c of cells) if (c.w >= cell) expect(Math.hypot(c.dx, c.dy)).toBeLessThan(0.5);
      }
    }
  });

  it("glows only under the ring about to fall, in slow soft swells", () => {
    const hot = (round: Entity) => background(round).rects.filter((q) => q.style === HOT);
    for (const round of [island(0, START), island(1, WARNED + 1), island(config.sinkMaxRings, 0), island(1, 20, "results")]) expect(hot(round)).toEqual([]);
    for (const [sunk, rings] of [[0, [0, 1]], [1, [2]], [2, [3]]] as Array<[number, number[]]>) {
      const cells = hot(island(sunk, 20));
      expect(cells).toHaveLength(inRings(rings));
      expect(new Set(cells.map((q) => ringOf(q.x / cell, q.y / cell)))).toEqual(new Set(rings));
    }
    // The whole collapse at 60 frames a second, through all three warnings.
    const glow: number[] = [], wash: number[] = [];
    let sunk = 0, left = WARNED + 5;
    while (sunk < config.sinkMaxRings) {
      const round = island(sunk, left);
      onSnapshot(null, { round }, mockFx(3000));
      for (let f = 0; f < 4; f++) glow.push(crumbleGlow(3000 + f / 60));
      wash.push(...hot(round).slice(0, 1).map((q) => q.alpha));
      if (--left === 0) { sunk++; left = config.sinkStepTicks; }
    }
    const peaks = glow.flatMap((v, i) => (i && v > 0.05 && v > glow[i - 1] && v >= (glow[i + 1] ?? 0) ? [i] : []));
    expect(peaks).toHaveLength(9);
    for (let i = 1; i < peaks.length; i++) expect(peaks[i] - peaks[i - 1]).toBeGreaterThanOrEqual(56); // about a second, give or take the last swell's growth
    for (let i = 1; i < glow.length; i++) expect(Math.abs(glow[i] - glow[i - 1])).toBeLessThan(0.08); // no hard edge, not even when the ring falls
    expect(Math.max(...glow)).toBeGreaterThan(0.8);
    expect(Math.max(...glow)).toBeLessThanOrEqual(1);
    expect(Math.max(...wash)).toBeLessThanOrEqual(0.25); // players and bombs on it stay easy to read
  });

  it("runs its countdown bar down over the last 10 s before each fall, and has none after the last ring", () => {
    const at = (sunk: number, sinkIn: number, since = 0, over: Record<string, unknown> = {}) =>
      sinkBar({ phase: "play", ticksLeft: 900, sunk, sinkIn, ...over }, since);
    expect(at(0, 151)).toBeNull();
    expect(at(0, 150)).toEqual({ fill: 1, secs: 10 });
    expect(at(0, 75)).toEqual({ fill: 0.5, secs: 5 });
    expect(at(0, 1)!.fill).toBeCloseTo(1 / 150, 6);
    expect(at(1, config.sinkStepTicks)).toEqual({ fill: 0.4, secs: 4 }); // starts again for the next ring
    expect(at(0, 100, 0.5)!.fill).toBeCloseTo(99.5 / 150, 6); // smooth between snapshots
    expect(at(0, 100, 1)).toEqual(at(0, 99));
    expect(at(0, 1, 1)).toEqual({ fill: 0, secs: 1 });
    expect(at(config.sinkMaxRings, 0)).toBeNull();
    expect(at(config.sinkMaxRings, 20)).toBeNull();
    expect(at(0, 0)).toBeNull();
    expect(at(1, 45, 0, { phase: "results" })).toBeNull();
    expect(at(0, 100, 0, { ticksLeft: 99 })).toBeNull(); // the round ends first
    expect(at(0, 100, 0, { ticksLeft: 100 })).not.toBeNull();
    expect(sinkBar({}, 0)).toBeNull();
  });

  /** Which cells are drawn as breaking apart at `time`, by the pictures over the sea outside the land. */
  function breakingCells(time: number): Set<number> {
    const base = recCtx().ctx, found = new Set<number>(), stack: number[][] = [];
    let at = [0, 0];
    const ctx: any = new Proxy({}, {
      get(_t, prop) {
        if (prop === "save") return () => { stack.push(at); };
        if (prop === "restore") return () => { at = stack.pop() ?? [0, 0]; };
        if (prop === "translate") return (x: number, y: number) => { at = [at[0] + x, at[1] + y]; };
        if (prop === "drawImage") return (_img: unknown, x: number, y: number, w: number, h: number) => {
          // A stone lies around the origin it was moved to; a whole tile or foam has its own place.
          const moved = at[0] !== 0 || at[1] !== 0;
          const cx = Math.floor((moved ? at[0] : x + w / 2) / cell), cy = Math.floor((moved ? at[1] : y + h / 2) / cell);
          found.add(cy * cols + cx);
        };
        return base[prop];
      },
      set(_t, prop, v) { base[prop] = v; return true; },
    });
    drawBackground(ctx, mockFx(time));
    return found;
  }
  const watery = (sunk: number) => Array.from({ length: cols * rows }, (_, i) => i).filter((i) => ringOf(i % cols, Math.floor(i / cols)) <= sunk);
  const onSea = (sunk: number, time: number) => { const sea = new Set(watery(sunk)); return [...breakingCells(time)].filter((i) => sea.has(i)); };

  it("breaks up exactly the ring that fell, within a second", () => {
    let time = 2100;
    for (const sunk of [0, 1, 2]) {
      time += 10;
      onSnapshot({ round: island(sunk, 1) }, { round: island(sunk + 1, 60) }, mockFx(time));
      const at = (secs: number) => new Set(onSea(sunk + 1, time + secs).map((i) => ringOf(i % cols, Math.floor(i / cols))));
      const fell = sunk === 0 ? [0, 1] : [sunk + 1]; // the border goes with the first ring
      expect([...at(0)].sort(), `${sunk}`).toEqual(fell);
      if (sunk > 0) expect(onSea(sunk + 1, time).length).toBe(watery(sunk + 1).length - watery(sunk).length);
      expect(at(0.5).has(sunk + 1)).toBe(true);
      expect(onSea(sunk + 1, time + 1)).toEqual([]);
      expect(onSea(sunk + 1, time + 1.1)).toEqual([]);
    }
  });

  it("breaks nothing up on the first snapshot, in a new round, in the results or when no ring falls", () => {
    const fallen = island(2, 60), other = { ...fallen, data: { ...(fallen.data as object), round: 2 } } as Entity;
    const cases: Array<[string, Ents | null, Ents]> = [
      ["joined late", null, { round: fallen }],
      ["new round", { round: island(1, 1) }, { round: other }],
      ["results", { round: island(1, 1) }, { round: island(2, 0, "results") }],
      ["same ring", { round: fallen }, { round: island(2, 59) }],
    ];
    for (const [i, [name, prev, next]] of cases.entries()) {
      const fx = mockFx(2160 + i * 10);
      fx.camera.shake = vi.fn();
      onSnapshot(prev, next, fx);
      expect(onSea(2, 2160 + i * 10 + 0.3), name).toEqual([]);
      expect(fx.camera.shake, name).not.toHaveBeenCalled();
      expect(fx.sfx.play.mock.calls.filter((c: any[]) => c[0] === "explode"), name).toEqual([]);
    }
    // One that is under way stops when the round ends or the connection starts over.
    for (const [i, [name, prev, next]] of cases.slice(0, 3).entries()) {
      const t = 2210 + i * 10;
      onSnapshot({ round: island(1, 1) }, { round: fallen }, mockFx(t));
      expect(onSea(2, t + 0.1).length, name).toBeGreaterThan(0);
      onSnapshot(prev === null ? null : { round: fallen }, next, mockFx(t + 0.1));
      expect(onSea(2, t + 0.2), name).toEqual([]);
    }
    background(island(0, 300), 2245); // opens the camera again for the tests after this one
  });

  it("rumbles low and shakes once per ring, harder near the own player, with little dust", () => {
    const fall = (time: number, x?: number, y = 260) => {
      const fx = mockFx(time);
      fx.camera.shake = vi.fn();
      if (x !== undefined) fx.me = "me";
      const me: Ents = x === undefined ? {} : { me: ent("me", "player", {}, x, y) };
      onSnapshot({ round: island(0, 1), ...me }, { round: island(1, 60), ...me }, fx);
      expect(fx.camera.shake).toHaveBeenCalledTimes(1);
      expect(fx.sfx.play).toHaveBeenCalledTimes(1);
      const [name, opts] = fx.sfx.play.mock.calls[0];
      expect(name).toBe("explode");
      expect(opts.pitch).toBeLessThan(0.5);
      expect(fx.particles.emit.mock.calls.length).toBeLessThanOrEqual(6);
      // The next snapshot adds nothing.
      onSnapshot({ round: island(1, 60), ...me }, { round: island(1, 59), ...me }, fx);
      expect(fx.camera.shake).toHaveBeenCalledTimes(1);
      expect(fx.sfx.play).toHaveBeenCalledTimes(1);
      return { shake: fx.camera.shake.mock.calls[0][0] as number, volume: opts.volume as number };
    };
    const near = fall(2250, 2.5 * cell), far = fall(2260, 300), watching = fall(2270);
    expect(near.shake).toBeGreaterThan(far.shake * 1.5);
    expect(near.volume).toBeGreaterThan(far.volume);
    expect(watching.shake).toBeGreaterThan(0);
  });

  it("colours a drowned player's splash like the rival who got the knockout, with a pale edge", () => {
    onSnapshot(null, { round: island(1, 40), v: ent("v", "player", {}), k: ent("k", "player", {}) }, mockFx(2280));
    const splash = (killer: string, time: number) => {
      const c = recCtx();
      drawEntity(c.ctx, ent("v", "player", { dead: true, drowned: true, killer, respawn: config.respawnTicks - 5 }), mockFx(time));
      return c;
    };
    const RING = "#c9ecff", EDGE = "#eaf8ff", rival = playerColor("k");
    expect(rival).not.toBe(playerColor("v"));
    const credited = splash("k", 2280);
    expect(new Set(credited.strokes)).toEqual(new Set([EDGE, rival]));
    expect(new Set(credited.fills)).toEqual(new Set([rival]));
    const nobody = splash("", 2290);
    expect(new Set(nobody.strokes)).toEqual(new Set([RING]));
    expect(new Set(nobody.fills)).toEqual(new Set([EDGE]));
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
    expect(draw({ drowned: true, respawn: start - 5, killer: "k" }, 2200).texts).toEqual([]);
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
    expect(draw({ lead: false, ko: 3 }).arcs.filter((a) => a.style === RED)).toHaveLength(0);
    expect(draw({}).arcs.filter((a) => a.style === RED)).toHaveLength(0);
  });

  it("fades the ring on a ghost leader", () => {
    const red = draw({ lead: true, dead: true }).arcs.filter((a) => a.style === RED);
    expect(red.length).toBeGreaterThan(0);
    expect(Math.max(...red.map((a) => a.alpha))).toBeCloseTo(0.35);
  });

  it("pops up the leader bounty when bountySeq rises, in place of the KO text", () => {
    onSnapshot({ round: ent("round", "round", { phase: "results", round: 1 }) }, { round: roundEnt() }, mockFx(3000)); // clears what earlier tests left
    const from = { bountySeq: 0, ko: 0, pend: 0, score: 0 };
    const hit = change(from, { bountySeq: 1, pend: 1, score: 5 }, 3000, "a");
    const bounty = find(hit.texts, "+5 LEADER KO!")!;
    expect(bounty).toBeDefined();
    expect(find(hit.texts, "+1 KO")).toBeUndefined();
    expect(hit.sounds).toContain("powerup");
    const plain = change(from, { ...from, pend: 1 }, 3010, "a");
    expect(find(plain.texts, "LEADER KO")).toBeUndefined();
    expect(plain.sounds).not.toContain("powerup");
  });

  it("plays a coin when the local player's pot grows and the richer sound when it is banked", () => {
    const pot = (pend: number, ko: number, more: Record<string, unknown> = {}) => ({ pend, pendIn: pend ? 60 : 0, ko, deaths: 0, ...more });
    const sounds = (from: Record<string, unknown>, to: Record<string, unknown>, me = "a") => change(from, to, 3020, me).sounds.filter((n: string) => n === "coin" || n === "powerup");
    expect(sounds(pot(0, 2), pot(1, 2))).toEqual(["coin"]);
    expect(sounds(pot(2, 2), pot(4, 2))).toEqual(["coin"]);
    expect(sounds(pot(3, 2), pot(1, 2, { deaths: 1, dead: true }))).toEqual(["coin"]); // scored in the tick of their own knockout
    expect(sounds(pot(3, 2), pot(0, 5))).toEqual(["powerup"]);
    expect(sounds(pot(3, 2), pot(3, 2))).toEqual([]);
    expect(sounds(pot(3, 2), pot(0, 2, { deaths: 1, dead: true }))).toEqual([]); // lost
    expect(sounds(pot(0, 2), pot(1, 2), "")).toEqual([]);
    expect(sounds(pot(3, 2), pot(0, 5), "")).toEqual([]);
  });

  it("plays one sound, the round's own, when the end of the round banks the pot", () => {
    for (const [winner, want] of [["a", "win"], ["b", "powerup"]]) {
      const fx = Object.assign(mockFx(3030), { me: "a" });
      const end = ent("round", "round", { phase: "results", round: 1, winner });
      onSnapshot({ round: roundEnt(), a: player({ pend: 2, ko: 0 }), b: ent("b", "player", {}) }, { round: end, a: player({ pend: 0, ko: 2 }), b: ent("b", "player", {}) }, fx);
      expect(fx.sfx.play.mock.calls.map(([n]: any[]) => n)).toEqual([want]);
    }
  });

  it("points the spectator camera at the most knockouts, pot included, when no bomb lies", () => {
    onSnapshot(null, { round: roundEnt() }, mockFx(3035));
    const list = [player({ ko: 2, pend: 0 }), ent("b", "player", { ko: 1, pend: 2 }, 300, 300)];
    expect(spectateTarget(list, {}, mockFx(3035))!.focus).toBe("b");
  });

  it("marks the leader on the scoreboard", () => {
    const marks = (lead: boolean) => {
      onSnapshot(null, { round: roundEnt(), a: player({ lead }) }, mockFx(3040));
      const c = recCtx();
      drawOverlay(c.ctx, mockFx(3040));
      return c.arcs.filter((a) => a.style === RED && a.r < 10).length; // the badge has a red ring too
    };
    expect(marks(true)).toBe(1);
    expect(marks(false)).toBe(0);
  });

  const CIRCLE = 2 * Math.PI;

  it("keeps the leader's ring a full, steady circle, without text", () => {
    for (let i = 0; i < 100; i++) {
      const c = draw({ lead: true, ko: 3 }, 5 + i / 100);
      expect(c.arcs.filter((a) => a.style === RED)).toHaveLength(2); // the glow and the ring
      for (const a of c.arcs) if (a.r > 14 + 5) expect(a.to - a.from).toBeCloseTo(CIRCLE);
      expect(c.arcs.filter((a) => a.style === RED).at(-1)!.alpha).toBe(1);
      expect(c.texts).toHaveLength(0);
    }
  });

  it("rings only the leader's scoreboard dot, with one full red circle", () => {
    const rings = (data: Record<string, unknown>) => {
      onSnapshot(null, { round: roundEnt(), a: player(data) }, mockFx(3045));
      const c = recCtx();
      drawOverlay(c.ctx, mockFx(3045));
      return c.arcs.filter((a) => a.r === 7.5);
    };
    for (const ko of [0, 2]) expect(rings({ lead: false, ko })).toHaveLength(0);
    const [ring, ...more] = rings({ lead: true, ko: 2 });
    expect(more).toHaveLength(0);
    expect(ring.to - ring.from).toBeCloseTo(CIRCLE);
    expect(ring.style).toBe(RED);
  });

  describe("badge in the HUD", () => {
    interface Mark { x: number; y: number; r: number; span: number; w: number; style: string; scale: number }
    /** The badge's texts, discs (filled) and rings (stroked) for players a (local unless `me` says otherwise) and b. */
    function badge(a: Record<string, unknown>, o: { me?: string; b?: Record<string, unknown>; phase?: string; time?: number; size?: number[]; bob?: string } = {}) {
      const time = o.time ?? 3060;
      const fx = mockFx(time);
      Object.assign(fx, { me: o.me ?? "a", names: { a: "Ann", b: o.bob ?? "Bob" } });
      if (o.size) [fx.camera.viewW, fx.camera.viewH] = o.size;
      const round = roundEnt();
      Object.assign(round.data as object, { phase: o.phase ?? "play" });
      onSnapshot(null, { round, a: player(a), b: ent("b", "player", o.b ?? {}) }, fx);
      return overlay(fx);
    }
    function overlay(fx: any) {
      const texts: { s: string; x: number; y: number; w: number; style: string }[] = [], discs: Mark[] = [], rings: Mark[] = [];
      let arc = { x: 0, y: 0, r: 0, span: 0 }, at = { x: 0, y: 0, scale: 1 };
      const stack: typeof at[] = [];
      const ctx: any = new Proxy({} as Record<string, unknown>, {
        get(t, prop) {
          if (prop === "save") return () => { stack.push({ ...at }); };
          if (prop === "restore") return () => { at = stack.pop()!; };
          if (prop === "translate") return (x: number, y: number) => { at.x += x * at.scale; at.y += y * at.scale; };
          if (prop === "scale") return (s: number) => { at.scale *= s; };
          if (prop === "beginPath") return () => { arc = { x: 0, y: 0, r: 0, span: 0 }; };
          if (prop === "arc") return (x: number, y: number, r: number, from: number, to: number) => { arc = { x: at.x + x * at.scale, y: at.y + y * at.scale, r, span: to - from }; };
          if (prop === "fill") return () => { if (arc.r > 10) discs.push({ ...arc, w: 0, style: String(t.fillStyle), scale: at.scale }); };
          if (prop === "stroke") return () => { if (arc.r > 10) rings.push({ ...arc, w: Number(t.lineWidth), style: String(t.strokeStyle), scale: at.scale }); };
          if (prop === "fillText") return (s: string, x: number, y: number) => { texts.push({ s, x: at.x + x * at.scale, y: at.y + y * at.scale, w: s.length * 7, style: String(t.fillStyle) }); };
          if (prop === "measureText") return (s: string) => ({ width: s.length * 7 });
          return () => undefined;
        },
      });
      drawOverlay(ctx, fx);
      return { texts, said: texts.map((t) => t.s), discs, rings };
    }
    /** What the badge writes: every text the HUD does not have without it. */
    const added = (on: string[], off: string[]) => { const rest = [...off]; return on.filter((s) => { const i = rest.indexOf(s); if (i >= 0) rest.splice(i, 1); return i < 0; }); };
    const COUNTDOWN = /→|in \d+s/;

    it("is a dark disc 32 px across in one full ring, red for the leader and white for others", () => {
      for (const lead of [false, true]) {
        const { discs, rings } = badge({ ko: 4, lead });
        const { chain: box } = hudLayout(800, 1000);
        expect(discs).toHaveLength(1);
        expect(discs[0].r * 2).toBe(32);
        expect([discs[0].x - 16 >= box.x, discs[0].x + 16 <= box.x + box.w, discs[0].y - 16 >= box.y, discs[0].y + 16 <= box.y + box.h]).toEqual([true, true, true, true]);
        expect(rings).toHaveLength(1);
        expect((rings[0].r + rings[0].w / 2) * 2).toBe(32);
        expect([rings[0].x, rings[0].y]).toEqual([discs[0].x, discs[0].y]);
        expect(rings[0].span).toBeCloseTo(CIRCLE);
        expect(rings[0].style).toBe(lead ? RED : "#ffffff");
      }
    });

    it("says the local player's knockouts and one label, nothing else, from 0 on", () => {
      const off = badge({}, { phase: "play", me: "" }).said; // a spectator without a leader
      for (const ko of [0, 1, 4, 12]) {
        const { said } = badge({ ko });
        expect(added(said, off)).toEqual([String(ko), "Your KO chain"]);
        expect(said.join("|")).not.toMatch(COUNTDOWN);
      }
    });

    it("keeps the count of a player who is knocked out, ghost or leader", () => {
      for (const ko of [0, 3]) {
        const alive = { ko, deaths: 0, lead: true }, ghost = { ko, deaths: 1, dead: true, respawn: 30, revenge: 30, lead: false };
        const fx = Object.assign(mockFx(3090), { me: "a" });
        onSnapshot({ round: roundEnt(), a: player(alive) }, { round: roundEnt(), a: player(ghost) }, fx);
        const { said, discs, rings } = overlay(fx);
        expect(said).toContain(String(ko));
        expect(said).toContain("Your KO chain");
        expect(discs).toHaveLength(1);
        expect(rings.map((r) => r.style)).toEqual(["#ffffff"]);
      }
    });

    it("shows a player only their own count, and spectators the leader's, with the name in their colour", () => {
      const b = { ko: 6, lead: true };
      const own = badge({ ko: 2 }, { b }).said;
      expect(own).toContain("2");
      expect(own).toContain("Your KO chain");
      expect(own).not.toContain("6");
      const { texts, said } = badge({ ko: 2 }, { me: "", b });
      expect(said).toContain("6");
      expect(said.join("|")).not.toMatch(COUNTDOWN);
      expect(said).not.toContain("Your KO chain");
      const i = said.lastIndexOf("Bob");
      expect(texts[i].style).toBe(playerColor("b"));
      expect(said[i + 1]).toBe(" KO chain");
    });

    const GOLD = "#ffc21a";
    const POT = { ko: 4, pend: 2, pendIn: 60 };
    /** The badge over two seconds, 50 frames a second. */
    const beats = (a: Record<string, unknown>, o: Parameters<typeof badge>[1] = {}) => Array.from({ length: 100 }, (_, i) => badge(a, { ...o, time: 3070 + i / 50 }));

    it("beats while knockouts are pending, smoothly, by a fifth and three times in 2 s, and is still without", () => {
      const sizes = beats(POT).map((b) => b.discs[0].r * b.discs[0].scale);
      expect(Math.max(...sizes) / Math.min(...sizes)).toBeCloseTo(1.2, 1);
      for (let i = 1; i < sizes.length; i++) expect(Math.abs(sizes[i] - sizes[i - 1])).toBeLessThan(0.5); // px a frame
      expect(sizes.filter((v, i) => i > 0 && i < 99 && v > sizes[i - 1] && v >= sizes[i + 1])).toHaveLength(3);
      for (const lead of [false, true]) for (const pot of [{}, { pend: 0, pendIn: 0 }]) {
        const [first, ...rest] = beats({ ko: 4, lead, ...pot });
        for (const b of rest) expect(b).toEqual(first);
        expect(first.discs[0].scale).toBe(1);
        expect(first.rings.map((x) => x.style)).toEqual([lead ? RED : "#ffffff"]);
      }
    });

    it("stays inside its panel and off its label at the peak, and its label inside, on every screen", () => {
      for (const size of [...SCREENS, ...MORE_SCREENS]) for (const lead of [false, true]) for (const me of ["a", ""]) for (const bob of ["Bob", "Player number 2"]) {
        const pot = { ko: 12, pend: 12, pendIn: 60, lead };
        if (!me && !lead) continue; // no badge
        const where = `${size.join("x")} ${me || bob}`;
        const c = hudLayout(size[0], size[1]).chain;
        let peak = 0;
        for (const b of beats(me ? pot : {}, { me, b: me ? {} : pot, size, bob })) {
          const label = b.texts.filter((t) => t.y === c.y + c.h / 2 && t.x > c.x + c.h / 2 + 1 && t.x < c.x + c.w);
          expect(label.map((t) => t.s).join(""), where).toContain("+12");
          for (const m of [...b.discs, ...b.rings]) {
            const reach = (m.r + m.w / 2) * m.scale;
            peak = Math.max(peak, reach);
            expect(m.x - reach, where).toBeGreaterThanOrEqual(c.x - 0.01);
            expect(m.y - reach, where).toBeGreaterThanOrEqual(c.y - 0.01);
            expect(m.y + reach, where).toBeLessThanOrEqual(c.y + c.h + 0.01);
            expect(m.x + reach, where).toBeLessThan(label[0].x - 3);
          }
          for (const t of label) expect(t.x + t.w, where).toBeLessThanOrEqual(c.x + c.w);
        }
        expect(peak, where).toBeGreaterThanOrEqual(16.9); // never smaller than the still badge at its peak
      }
    });

    it("runs a gold ring down to the moment the pot is banked, inside the leader's whole red one", () => {
      for (const lead of [false, true]) {
        for (const share of [1, 0.75, 0.25]) {
          const { rings } = badge({ ...POT, lead, pendIn: share * config.bankTicks });
          const gold = rings.filter((x) => x.style === GOLD);
          expect(gold.map((x) => x.span / CIRCLE)).toEqual([expect.closeTo(share)]);
          const red = rings.filter((x) => x.style === RED);
          expect(red).toHaveLength(lead ? 1 : 0);
          for (const x of red) {
            expect(x.span).toBeCloseTo(CIRCLE);
            expect(x.r - x.w / 2).toBeGreaterThanOrEqual(gold[0].r + gold[0].w / 2);
          }
        }
      }
    });

    it("says in gold what is pending, for spectators after the leader's name, and the count stays the banked one", () => {
      const own = badge(POT);
      const off = badge({}, { me: "" }).said;
      expect(added(own.said, off)).toEqual(["4", "+2 pending"]);
      expect(own.texts.find((t) => t.s === "+2 pending")!.style).toBe(GOLD);
      const label = (bob: string) => badge({}, { me: "", b: { ...POT, lead: true }, bob, size: [390, 844] }).texts.slice(-2);
      expect(label("Bob").map((t) => [t.s, t.style])).toEqual([["Bob", playerColor("b")], [" +2 pending", GOLD]]);
      const [name, stake] = label("Bartholomew the Third");
      expect(name.s).toMatch(/^Barth.*…$/);
      expect([stake.s, stake.style]).toEqual([" +2", GOLD]);
    });

    it("shows spectators the biggest pot while nobody leads, beating, and the leader as soon as there is one", () => {
      const pot = (pend: number) => ({ ko: 0, pend, pendIn: 60 });
      const whose = (a: Record<string, unknown>, b: Record<string, unknown>) => {
        const r = badge(a, { me: "", b, size: [390, 844] });
        expect(r.discs.length).toBeLessThanOrEqual(1);
        return r.discs.length ? r.texts.slice(-2)[0].s : null;
      };
      expect(whose(pot(1), {})).toBe("Ann");
      expect(whose(pot(1), pot(2))).toBe("Bob");
      expect(whose(pot(1), pot(1))).toBe("Bob"); // a tie: it stays
      expect(whose(pot(2), pot(1))).toBe("Ann");
      expect(whose(pot(1), pot(1))).toBe("Ann");
      expect(whose({ ...pot(3), dead: true }, pot(1))).toBe("Bob");
      expect(whose({}, {})).toBeNull();
      expect(whose(pot(1), pot(1))).toBe("Ann"); // nobody had it: the first id
      expect(whose(pot(3), { ko: 1, lead: true })).toBe("Bob");
      const sizes = beats({}, { me: "", b: pot(1) }).map((b) => b.discs[0].scale);
      expect(Math.max(...sizes) / Math.min(...sizes)).toBeCloseTo(1.2, 1);
    });

    it("keeps showing a local player their own, whoever has a pot", () => {
      const { said } = badge({ ko: 0 }, { b: { ko: 0, pend: 3, pendIn: 60 } });
      expect(said).toContain("Your KO chain");
      expect(said.join("|")).not.toContain("pending");
    });

    it("is not there for spectators while nobody leads or carries a pot, nor in the results", () => {
      for (const r of [
        badge({ ko: 3 }, { me: "" }),
        badge({ ko: 4, lead: true }, { phase: "results" }),
        badge({}, { me: "", b: { ko: 6, lead: true }, phase: "results" }),
      ]) {
        expect(r.said.filter((s) => s.endsWith("KO chain"))).toEqual([]);
        expect(r.discs).toHaveLength(0);
      }
    });

    it("just shows the new count when it changes: no pulse", () => {
      for (const me of ["a", ""]) {
        const fx = mockFx(3100);
        fx.me = me;
        onSnapshot({ round: roundEnt(), a: player({ ko: 1, lead: true }) }, { round: roundEnt(), a: player({ ko: 2, lead: true }) }, fx);
        for (const after of [0, 0.1, 0.2, 0.5]) {
          fx.time = 3100 + after;
          const { discs, rings, said } = overlay(fx);
          expect(discs.map((d) => [d.r, d.scale])).toEqual([[16, 1]]);
          expect(rings.map((r) => r.scale)).toEqual([1]);
          expect(said).toContain("2");
        }
      }
    });
  });

  describe("glow of a player with a pot", () => {
    const GOLD = "#ffc21a";
    /** The gold glows of a player: size and brightness, and how many sprites and shapes were drawn before each. */
    function glows(data: Record<string, unknown>, time = 1, before: Entity[] = [], cuts: number[][] = []) {
      const out: { r: number; alpha: number; order: number }[] = [], texts: string[] = [];
      let order = 0, arc: number[] = [];
      const canvas = () => {
        const c: any = { width: 0, height: 0, color: "" };
        c.getContext = () => new Proxy({}, { get: (_t, prop) => prop === "createRadialGradient"
          ? () => ({ addColorStop: (at: number, color: string) => { if (at === 1 && color === "rgba(255,194,26,0)") c.color = GOLD; } }) : () => undefined });
        return c;
      };
      vi.stubGlobal("document", { createElement: canvas });
      const ctx: any = new Proxy({ globalAlpha: 1 } as Record<string, unknown>, {
        get(t, prop) {
          if (prop === "globalAlpha" || prop === "globalCompositeOperation") return t[prop];
          if (prop === "drawImage") return (img: any, x: number, _y: number, w: number) => {
            if (img.color === GOLD) { out.push({ r: w / 2, alpha: Number(t.globalAlpha), order }); expect(x + w / 2).toBe(100); }
            order++;
          };
          if (prop === "fill" || prop === "stroke") return () => { order++; };
          if (prop === "arc") return (...a: number[]) => { arc = a; };
          if (prop === "createRadialGradient") return () => ({ addColorStop() {} });
          if (prop === "clip") return (rule?: string) => { if (rule === "evenodd") cuts.push(arc); };
          if (prop === "fillText") return (s: string) => { texts.push(s); };
          if (prop === "measureText") return () => ({ width: 50 });
          return () => undefined;
        },
      });
      const fx = mockFx(time);
      drawEntity(ctx, ent("elsewhere", "bomb", {}, 500, 500), mockFx(time - 1)); // an earlier frame
      for (const e of before) drawEntity(ctx, e, fx);
      order = 0;
      drawEntity(ctx, player(data), fx);
      expect(texts).toEqual([]);
      return out;
    }

    it("is there only while knockouts are pending and the player lives, under everything else", () => {
      for (const more of [{}, { lead: true }, { shield: true }, { boost: 60 }, { protect: 20 }]) {
        const on = glows({ pend: 1, pendIn: 60, ...more });
        expect(on).toHaveLength(1);
        expect(on[0].order).toBeLessThanOrEqual(1); // only the trail lies deeper
        for (const off of [{ pend: 0 }, {}, { ko: 5, koRange: 3 }]) expect(glows({ ...off, ...more })).toEqual([]);
      }
      for (const gone of [{ dead: true }, { dead: true, revenge: 30 }, { dead: true, drowned: true }]) expect(glows({ pend: 2, ...gone })).toEqual([]);
    });

    it("leaves out the players and bombs drawn before it, and only those within its reach", () => {
      const near = [ent("n", "player", {}, 126, 100), ent("bm", "bomb", { owner: "n", fuse: 20, fuseMax: 45 }, 100, 130)];
      const cuts: number[][] = [];
      expect(glows({ pend: 3 }, 6000, [...near, ent("far", "player", {}, 200, 100)], cuts)).toHaveLength(1);
      expect(cuts.map(([x, y]) => [x, y])).toEqual([[126, 100], [100, 130]]);
      for (const c of cuts) expect(c[2]).toBeGreaterThan(14 * 1.12);
    });

    it("reaches beyond the ring its player wears", () => {
      for (const [worn, ring] of [[{ lead: true }, 26], [{ boost: 60 }, 21], [{ shield: true }, 23], [{ lead: true, shield: true }, 29]] as const) {
        expect(glows({ pend: 1, ...worn })[0].r).toBeGreaterThan(ring + 6);
      }
    });

    it("grows and brightens with the pot up to three knockouts", () => {
      const [one, two, three, many] = [1, 2, 3, 12].map((pend) => glows({ pend })[0]);
      for (const [a, b] of [[one, two], [two, three]]) {
        expect(b.r).toBeGreaterThan(a.r + 1);
        expect(b.alpha).toBeGreaterThan(a.alpha + 0.05);
      }
      expect(many).toEqual(three);
    });

    it("swells and fades smoothly, three times in 2 s, at a size a phone shows", () => {
      const list = Array.from({ length: 100 }, (_, i) => glows({ pend: 1 }, 5000 + i / 50)[0]);
      const alphas = list.map((g) => g.alpha), body = 14 * 1.12;
      expect(alphas.filter((v, i) => i > 0 && i < 99 && v > alphas[i - 1] && v >= alphas[i + 1])).toHaveLength(3);
      for (let i = 1; i < list.length; i++) expect(Math.abs(alphas[i] - alphas[i - 1])).toBeLessThan(0.05);
      expect(Math.min(...alphas)).toBeGreaterThan(0.4); // never gone
      expect(Math.max(...alphas) - Math.min(...alphas)).toBeGreaterThan(0.2);
      for (const g of list) expect([g.r > body * 1.6, g.r < body * 2.1]).toEqual([true, true]);
    });
  });

  it("draws nothing red around the leader's bombs", () => {
    onSnapshot(null, { round: roundEnt(), a: player({ lead: true }) }, mockFx(3050));
    for (const extra of [{}, { fuse: 5 }]) {
      const c = recCtx();
      drawEntity(c.ctx, ent("b1", "bomb", { owner: "a", fuse: config.fuseTicks, fuseMax: config.fuseTicks, ...extra }), mockFx(3050));
      expect(c.arcs.filter((a) => a.style === RED)).toHaveLength(0);
    }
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
    expect(name(0).alpha).toBe(0.4);
    expect(name(0).dy).toBeGreaterThan(-20);
  });

  it("draws the ghost's bomb at least 12 px big, with REVENGE! on top and clear of it", () => {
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
    const g = ghost({ revenge: FULL, revengeSeq: 1 });
    onSnapshot({ round: roundEnt(), a: ent("a", "player", { revengeSeq: 0 }) }, { round: roundEnt(), a: g }, fx);
    drawEntity(recCtx().ctx, g, fx);
    drawOverlay(ctx, fx);
    const at = (s: string) => log.findIndex((l) => l.s === s);
    expect(at("mark")).toBeGreaterThanOrEqual(0);
    expect(at("outline REVENGE!")).toBeGreaterThan(at("mark"));
    expect(at("REVENGE!")).toBeGreaterThan(at("outline REVENGE!"));
    expect(Math.abs(log[at("REVENGE!")].y - log[at("mark")].y - 12)).toBeGreaterThan(12 + 13);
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

  it("does not count a revenge bomb as one of the owner's bombs", () => {
    const a = ent("a", "player", { bombs: 1 });
    const ready = (type: string) => {
      onSnapshot(null, { round: roundEnt(), a, b: ent("b", "bomb", { owner: "a", type }) }, mockFx(4300));
      return ticksOf(barsOf([a], 4300)[0], BAR.lit);
    };
    expect(ready(REVENGE_BOMB)).toBeCloseTo(config.extraBombTicks);
    expect(ready("normal")).toBe(0);
  });
});

describe("bombs and facing", () => {
  const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;

  /** Every call and property set on the context, in order. */
  function draw(e: Entity, me = ""): string[] {
    const log: string[] = [];
    const ctx: any = new Proxy({} as Record<string, unknown>, {
      get: (_t, prop) => (...a: unknown[]) => {
        log.push(`${String(prop)}(${a.map((v) => (typeof v === "number" ? v.toFixed(3) : typeof v)).join()})`);
        return { addColorStop: (_o: number, c: string) => { log.push(c); }, width: 50 };
      },
      set: (_t, prop, v) => { log.push(`${String(prop)}=${typeof v === "object" ? "gradient" : v}`); return true; },
    });
    drawEntity(ctx, e, Object.assign(mockFx(5000), { me }));
    return log;
  }
  const bomb = (more: Record<string, unknown> = {}) => ent("b", "bomb", { type: "normal", owner: "a", fuse: 25, fuseMax: 45, cx: 2, cy: 2, ...more });

  beforeEach(() => {
    const ctx: any = new Proxy({}, { get: () => () => ({ addColorStop() {} }) });
    vi.stubGlobal("document", { createElement: () => ({ width: 0, height: 0, getContext: () => ctx }) });
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it("draws a bomb the same whichever way its owner faces, and ignores stray motion fields", () => {
    for (const type of ["normal", REVENGE_BOMB]) {
      const look = (fx: number, fy: number, more: Record<string, unknown>) => {
        onSnapshot(null, { round: roundEnt(), a: ent("a", "player", { bombs: 1, fx, fy }), b: bomb({ type, ...more }) }, mockFx(5000));
        return draw(bomb({ type, ...more }), "a");
      };
      const want = look(0, 1, {});
      expect(want.length).toBeGreaterThan(10);
      for (const [x, y] of DIRS) for (const more of [{}, { dx: x, dy: y, slide: 20 }, { dx: x, dy: y, slide: 6, per: 4 }]) {
        expect(look(x, y, more), type).toEqual(want);
      }
    }
  });

  it("glows red late in the fuse only", () => {
    const red = (fuse: number) => draw(bomb({ fuse })).includes("#ff8a7a");
    expect([45, 20, 14, 3].map(red)).toEqual([false, false, true, true]);
  });

  it("shows the facing with the eyes alone, down by default: no mark on the body or the floor", () => {
    const look = (data: Record<string, unknown>) => {
      const p = ent("facer", "player", { bombs: 1, ...data }); // an id without a trail from another test
      onSnapshot(null, { round: roundEnt(), facer: p }, mockFx(5000));
      const log = draw(p, "facer");
      const isEye = (s: string) => /^ellipse\(.*,4\.300,5\.000,/.test(s) || /^arc\(.*,2\.400,/.test(s);
      return { eyes: log.filter(isEye), rest: log.filter((s) => !isEye(s)) };
    };
    const down = look({});
    expect(down.eyes).toHaveLength(4);
    expect(look({ fx: 0, fy: 1 })).toEqual(down);
    expect(new Set(DIRS.map(([fx, fy]) => look({ fx, fy }).eyes.join())).size).toBe(4);
    for (const [fx, fy] of DIRS) expect(look({ fx, fy }).rest).toEqual(down.rest);
  });
});

describe("knockout streak", () => {
  const PIP = "#ffc21a";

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
    expect(y({})).toBeGreaterThanOrEqual(100 + 14 + 3 + 8.5); // the outline plus the pip
    expect(y({ lead: true })).toBeGreaterThanOrEqual(100 + 14 + 11 + 8.5); // ring's outer edge plus the pip
  });

});

describe("reactor", () => {
  const GREEN = "#7cff3a", HOT = "#ffb020";
  const C = config.cell;
  const X = (REACTOR_CX + 0.5) * C, Y = (REACTOR_CY + 0.5) * C;
  const FLOOR = ".".repeat(config.cols * config.rows);
  const reactor = (range: number, grow: number) =>
    ent(REACTOR_ID, "bomb", { type: REACTOR_BOMB, owner: "", range, grow, fuse: 1e6, fuseMax: 1e6, cx: REACTOR_CX, cy: REACTOR_CY }, X, Y);
  const round = (more: Record<string, unknown> = {}) => {
    const r = roundEnt();
    Object.assign(r.data as object, { reactorIn: 0, ...more });
    return r;
  };

  /** Records stroked arcs, filled circles, floor rects, and texts. */
  function recCtx() {
    const arcs: { x: number; y: number; r: number; from: number; to: number; style: string }[] = [];
    const rects: { x: number; y: number; w: number; h: number; style: string; alpha: number }[] = [];
    const discs: { x: number; y: number; r: number; style: string }[] = [];
    const texts: { s: string; x: number; y: number }[] = [];
    const images: { img: unknown; x: number; y: number }[] = [];
    let cur = { x: 0, y: 0, r: 0, from: 0, to: 0 };
    const ctx: any = new Proxy({ globalAlpha: 1 } as Record<string, unknown>, {
      get(t, prop) {
        if (prop === "globalAlpha") return t.globalAlpha;
        if (prop === "arc") return (x: number, y: number, r: number, from: number, to: number) => { cur = { x, y, r, from, to }; };
        if (prop === "stroke") return () => { arcs.push({ ...cur, style: String(t.strokeStyle) }); };
        if (prop === "fill") return () => { discs.push({ x: cur.x, y: cur.y, r: cur.r, style: String(t.fillStyle) }); };
        if (prop === "drawImage") return (img: unknown, x: number, y: number) => { images.push({ img, x, y }); };
        if (prop === "fillRect") return (x: number, y: number, w: number, h: number) => { rects.push({ x, y, w, h, style: String(t.fillStyle), alpha: Number(t.globalAlpha) }); };
        if (prop === "fillText") return (s: string, x: number, y: number) => { texts.push({ s, x, y }); };
        if (prop === "measureText") return () => ({ width: 50 });
        if (prop === "createRadialGradient") return () => ({ addColorStop() {} });
        return () => undefined;
      },
    });
    return { ctx, arcs, discs, rects, texts, images };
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
  const pips = (c: ReturnType<typeof frame>) => c.discs.filter((d) => d.style === "#ffffff" && Math.hypot(d.x - X, d.y - Y) < 15);
  /** The part of the green or orange progress ring that is filled, 0 without one. */
  const filled = (c: ReturnType<typeof frame>, color: string) =>
    Math.max(0, ...c.arcs.filter((a) => a.style === color && a.from === -Math.PI / 2).map((a) => (a.to - a.from) / (Math.PI * 2)));

  beforeEach(() => {
    vi.stubGlobal("document", { createElement: () => ({ width: 0, height: 0, getContext: () => recCtx().ctx }) });
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it("shows its range as pips, like a die, apart from each other and inside the ring", () => {
    for (let range = config.reactorRange; range <= config.reactorMaxRange; range++) {
      const c = frame({ round: round(), [REACTOR_ID]: reactor(range, 90) });
      const list = pips(c);
      expect(list).toHaveLength(range);
      for (const [i, p] of list.entries()) {
        expect(p.r).toBeGreaterThan(3);
        expect(Math.hypot(p.x - X, p.y - Y) + p.r).toBeLessThan(15);
        for (const q of list.slice(0, i)) expect(Math.hypot(p.x - q.x, p.y - q.y)).toBeGreaterThan(2 * p.r + 1);
      }
    }
  });

  it("is green, unlike a bomb, and looks the same whatever its fuse", () => {
    for (const range of [2, 5]) {
      const c = frame({ round: round(), [REACTOR_ID]: reactor(range, 90) });
      expect(pips(c)).toHaveLength(range);
      expect(c.arcs.map((a) => a.style)).toContain(GREEN);
      expect(c.arcs.map((a) => a.style)).not.toContain("#d6c7a1"); // no fuse cord
    }
    const bomb = frame({ round: round(), b: ent("b", "bomb", { owner: "a", fuse: 25, fuseMax: 45 }, X, Y) });
    expect(pips(bomb)).toEqual([]);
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
    expect(reactorReach(put(REACTOR_CX + 2, REACTOR_CY, PILLAR), 4)[0]).toHaveLength(1);
    expect(reactorReach(put(REACTOR_CX + 2, REACTOR_CY, "b"), 4)[0]).toHaveLength(4);
    expect(reactorReach(put(REACTOR_CX + 2, REACTOR_CY, CRATER), 4)[0]).toHaveLength(4); // no cover

    const wash = (ents: Ents) => frame(ents).rects.filter((r) => r.style === GREEN && r.w === C && r.h === C);
    const cells = wash({ round: round(), [REACTOR_ID]: reactor(3, 90) });
    expect(cells).toHaveLength(12);
    for (const r of cells) expect(r.alpha).toBeLessThanOrEqual(0.12);
    expect(wash({ round: round() })).toEqual([]);
  });

  it("marks where the next one appears with a filling ring and no pips, during play only", () => {
    const T = config.reactorRespawnTicks;
    const wait = (reactorIn: number, more: Record<string, unknown> = {}) => frame({ round: round({ reactorIn, ...more }) });
    for (const left of [T, 16]) {
      expect(pips(wait(left))).toEqual([]);
      expect(wait(left).arcs.map((a) => a.style)).toContain(GREEN);
    }
    expect(filled(wait(T), GREEN)).toBe(0);
    expect(filled(wait(T / 5), GREEN)).toBeCloseTo(0.8);
    for (const none of [wait(0), wait(100, { phase: "results" })]) {
      expect(pips(none)).toEqual([]);
      expect(none.arcs.map((a) => a.style)).not.toContain(GREEN);
    }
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
    ent("s", "bomb", { type: SPILL_BOMB, owner: "a", rootOwner: "k", fuse: MAX, fuseMax: MAX, cx: Math.floor(x / config.cell), cy: Math.floor(y / config.cell), ...more }, x, y);

  /** Records filled and stroked arcs and the gradient stops. */
  function recCtx() {
    const arcs: { op: string; style: string; r: number; w: number }[] = [];
    const stops: string[] = [];
    let r = 0;
    const ctx: any = new Proxy({ globalAlpha: 1 } as Record<string, unknown>, {
      get(t, prop) {
        if (prop === "globalAlpha") return t.globalAlpha;
        if (prop === "beginPath") return () => { r = 0; };
        if (prop === "arc") return (_x: number, _y: number, rr: number) => { r = rr; };
        if (prop === "fill") return () => { arcs.push({ op: "fill", style: String(t.fillStyle), r, w: 0 }); };
        if (prop === "stroke") return () => { arcs.push({ op: "stroke", style: String(t.strokeStyle), r, w: Number(t.lineWidth) }); };
        if (prop === "measureText") return () => ({ width: 50 });
        if (prop === "createRadialGradient") return () => ({ addColorStop(_o: number, c: string) { stops.push(c); }, toString: () => "gradient" });
        return () => undefined;
      },
    });
    return { ctx, arcs, stops };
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

  it("leaves the owner's bomb bar full", () => {
    const a = ent("a", "player", { bombs: 1 });
    const ready = (e: Entity) => {
      onSnapshot(null, { round: roundEnt(), a, s: e }, mockFx(9600));
      return ticksOf(barsOf([a], 9600, "a")[0], BAR.lit);
    };
    expect(ready(spill({}, 380, 380))).toBeCloseTo(config.extraBombTicks);
    expect(ready(spill({ type: "normal" }, 380, 380))).toBe(0);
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

});

describe("craters", () => {
  const { cols, rows, cell } = config;
  const HOT = "#ff2414", CRACK = "#0a0406", STONE = "#a89f92", SPLASH = "#c9ecff", BUBBLE = "#d8f2ff";
  const AT = 5 * cols + 7, X = 7.5 * cell, Y = 5.5 * cell;

  type Path = { style: string; pts: number[][]; box: number[] };
  type Line = Path & { len: number; width: number; dash: number[] };
  /** Records rects, fills, strokes, images, scales and the points and length of each path. */
  function recCtx() {
    const rects: { style: string; alpha: number; x: number; y: number }[] = [];
    const fills: string[] = [], shapes: Path[] = [], strokes: Line[] = [], scales: number[] = [], texts: string[] = [];
    const images: { img: unknown; x: number; y: number }[] = [];
    let len = 0, px = 0, py = 0, pts: number[][] = [], dash: number[] = [];
    const path = (style: unknown): Path => {
      const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
      return { style: String(style), pts, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] };
    };
    const ctx: any = new Proxy({ globalAlpha: 1 } as Record<string, unknown>, {
      get(t, prop) {
        if (prop === "globalAlpha") return t.globalAlpha;
        if (prop === "beginPath") return () => { len = 0; pts = []; };
        if (prop === "moveTo") return (x: number, y: number) => { px = x; py = y; pts.push([x, y]); };
        if (prop === "lineTo") return (x: number, y: number) => { len += Math.hypot(x - px, y - py); px = x; py = y; pts.push([x, y]); };
        if (prop === "arcTo") return (...a: number[]) => { pts.push(a.slice(0, 2), a.slice(2, 4)); };
        if (prop === "roundRect") return (x: number, y: number, w: number, h: number) => { pts.push([x, y], [x + w, y + h]); };
        if (prop === "setLineDash") return (d: number[]) => { dash = d; };
        if (prop === "fillRect") return (x: number, y: number) => { rects.push({ style: String(t.fillStyle), alpha: Number(t.globalAlpha), x, y }); };
        if (prop === "fill") return () => { fills.push(String(t.fillStyle)); shapes.push(path(t.fillStyle)); };
        if (prop === "stroke") return () => { strokes.push({ ...path(t.strokeStyle), len, width: Number(t.lineWidth), dash }); };
        if (prop === "scale") return (k: number) => { scales.push(k); };
        if (prop === "drawImage") return (img: unknown, x: number, y: number) => { images.push({ img, x, y }); };
        if (prop === "fillText" || prop === "strokeText") return (s: string) => { texts.push(s); };
        if (prop === "measureText") return () => ({ width: 50 });
        if (prop === "createRadialGradient" || prop === "createLinearGradient") return () => ({ addColorStop() {} });
        return () => undefined;
      },
    });
    return { ctx, rects, fills, shapes, strokes, scales, texts, images };
  }
  beforeEach(() => { vi.stubGlobal("document", { createElement: () => ({ width: 0, height: 0, getContext: () => recCtx().ctx }) }); });
  afterEach(() => { vi.unstubAllGlobals(); });

  const tiles = (put: Record<number, string> = {}) => [...".".repeat(cols * rows)].map((t, i) => put[i] ?? t).join("");
  const round = (over: Record<string, unknown> = {}) =>
    ent("round", "round", { phase: "play", round: 1, ticksLeft: 1200, sunk: config.sinkMaxRings, sinkIn: 0, tiles: tiles(), crater: -1, craterIn: 200, ...over });
  const marked = (craterIn: number) => round({ crater: AT, craterIn });

  function background(r: Entity, time = 80000, since = 0) {
    onSnapshot(null, { round: r }, mockFx(time));
    const c = recCtx();
    drawBackground(c.ctx, mockFx(time + since));
    return c;
  }

  const MARK = "#606168", RIM = "#ffffff";
  const imagesAt = (c: ReturnType<typeof recCtx>, i: number) =>
    c.images.filter((m) => Math.abs(m.x - (i % cols) * cell) < 15 && Math.abs(m.y - Math.floor(i / cols) * cell) < 15).map((m) => m.img);

  it("marks a crater with a cracked gray square on the floor, and a sealed one with the same square in a white rim", async () => {
    // A fresh copy of the art, to see what is drawn into its pictures.
    const made = new Map<unknown, ReturnType<typeof recCtx>>();
    vi.stubGlobal("document", { createElement: () => { const c = recCtx(), el = { width: 0, height: 0, getContext: () => c.ctx }; made.set(el, c); return el; } });
    vi.resetModules();
    const fresh = await vi.importActual<typeof Assets>("./assets.js");
    const side = config.craterMarkPx, edge = (cell - side) / 2;
    const square = [edge, edge, edge + side, edge + side];
    for (const i of [AT, AT + 1, AT + 2]) {
      const look = (tile: string) => {
        fresh.onSnapshot(null, { round: round({ tiles: tiles({ [i]: tile }) }) }, mockFx(79000));
        const c = recCtx();
        fresh.drawBackground(c.ctx, mockFx(79000));
        const [under, mark, ...more] = imagesAt(c, i);
        expect(more).toEqual([]);
        expect(under).toBe(imagesAt(c, i + (i % cols < cols - 3 ? 2 : -2))[0]); // the floor's own picture
        return made.get(mark)!;
      };
      const open = look(CRATER), sealed = look(PILLAR);
      for (const c of [open, sealed]) {
        expect(c.shapes.map(({ style, box }) => ({ style, box }))).toEqual([{ style: MARK, box: square }]);
        expect([c.rects, c.images]).toEqual([[], []]);
      }
      const cracks = (c: typeof open) => c.strokes.filter((q) => q.style === CRACK);
      expect(cracks(open)).toHaveLength(1);
      expect(cracks(sealed)).toEqual(cracks(open));
      const [x0, y0, x1, y1] = cracks(open)[0].box;
      for (const v of [x0 - edge, y0 - edge, x1 - edge - side, y1 - edge - side]) expect(Math.abs(v)).toBeLessThan(1); // to its edges
      expect(open.strokes).toHaveLength(1);
      expect(sealed.strokes).toHaveLength(2);
      // The rim lies around the square and fills the cell.
      const rim = sealed.strokes.find((q) => q.style === RIM)!, half = config.pillarRimPx / 2;
      expect(rim.width).toBe(config.pillarRimPx);
      expect(rim.dash).toEqual([]);
      expect(rim.box).toEqual([edge - half, edge - half, edge + side + half, edge + side + half]);
    }
  });

  it("warns on the marked tile only, while it is marked, with cracks that grow to its edges", () => {
    const hot = (c: ReturnType<typeof recCtx>) => c.rects.filter((q) => q.style === HOT);
    expect(hot(background(round()))).toEqual([]);
    expect(hot(background(round({ phase: "results", crater: AT, craterIn: 5 })))).toEqual([]);
    let before = 0;
    for (const left of [config.craterWarnTicks, 10, 5, 1]) {
      const c = background(marked(left));
      expect(hot(c)).toHaveLength(1);
      expect(Math.abs(hot(c)[0].x - (X - cell / 2))).toBeLessThanOrEqual(2); // it trembles
      expect(Math.abs(hot(c)[0].y - (Y - cell / 2))).toBeLessThanOrEqual(2);
      const len = c.strokes.find((q) => q.style === CRACK)!.len;
      expect(len).toBeGreaterThan(before);
      before = len;
      expect(c.texts).toEqual([]);
    }
  });

  it("flashes three times in that second, smoothly between snapshots", () => {
    const alphas = Array.from({ length: 60 }, (_, i) => {
      const c = background(marked(config.craterWarnTicks - Math.floor(i / 4)), 80100, (i % 4) / 60);
      return c.rects.find((q) => q.style === "#ffffff")!.alpha;
    });
    const peaks = alphas.filter((v, i) => i > 0 && i < 59 && v > alphas[i - 1] && v >= alphas[i + 1]);
    expect(peaks).toHaveLength(3);
    for (let i = 1; i < alphas.length; i++) expect(Math.abs(alphas[i] - alphas[i - 1])).toBeLessThan(0.15);
    expect(Math.max(...alphas) - Math.min(...alphas)).toBeGreaterThan(0.4);
  });

  it("throws up stone and dust once when it opens, not on a round change nor for who joins later", () => {
    const run = (prev: Entity | null, next: Entity) => {
      const fx = mockFx(80200);
      fx.camera.shake = vi.fn();
      onSnapshot(prev && { round: prev }, { round: next }, fx);
      return {
        stone: fx.particles.emit.mock.calls.filter(([o]: any[]) => o.color === STONE).length,
        bricks: fx.particles.emit.mock.calls.filter(([o]: any[]) => o.color === "#ff9a4d").length,
        sounds: fx.sfx.play.mock.calls.map(([s]: any[]) => s), shakes: fx.camera.shake.mock.calls.length,
      };
    };
    const open = round({ tiles: tiles({ [AT]: CRATER }) });
    expect(run(marked(1), open)).toEqual({ stone: 1, bricks: 0, sounds: ["explode"], shakes: 1 });
    const quiet = { stone: 0, bricks: 0, sounds: [], shakes: 0 };
    expect(run(open, open)).toEqual(quiet);
    expect(run(null, open)).toEqual(quiet);
    expect(run(open, round({ round: 2 }))).toEqual(quiet);
    expect(run(round({ round: 0 }), open)).toEqual(quiet);
    // The crack when it is marked: once.
    expect(run(round(), marked(15))).toEqual({ ...quiet, sounds: ["hit"] });
    expect(run(marked(15), marked(14))).toEqual(quiet);
  });

  it("lets a player fall into a crater, smaller and smaller, then shows the ghost; the sea still splashes", () => {
    const fall = (id: string, tile: string, x = X, start = 80300) => {
      const at = (secs: number) => {
        const p = ent(id, "player", { dead: true, drowned: true, killer: "", respawn: config.respawnTicks - Math.round(secs * config.tickHz) }, x, Y);
        onSnapshot(null, { round: round({ tiles: tiles({ [AT]: tile }) }), [id]: p }, mockFx(start + secs));
        const c = recCtx();
        drawEntity(c.ctx, p, mockFx(start + secs));
        return { ...c, wet: c.strokes.some((q) => q.style === SPLASH || q.style === BUBBLE), body: c.fills.includes(playerColor(id)) };
      };
      return [at(0), at(0.2), at(0.4), at(0.8), at(2)];
    };
    // Also for one who is drawn a few px short of the tile they fell from.
    for (const [id, x] of [["f", X], ["g", X - cell / 2 - 4]] as const) {
      const steps = fall(id, CRATER, x);
      expect(steps.map((s) => s.wet)).toEqual([false, false, false, false, false]);
      expect(steps.map((s) => s.body)).toEqual([true, true, true, true, true]); // the body, then the ghost
      const [a, b, c] = steps.map((s) => s.scales[0]);
      expect(a).toBe(1);
      expect(b).toBeLessThan(a);
      expect(c).toBeLessThan(b);
      expect(steps.slice(3).flatMap((s) => s.scales)).toEqual([]);
    }
    // The knockout's burst is small there: it would hide the fall.
    const burst = (tile: string) => {
      const fx = mockFx(80400), p = (over: Record<string, unknown>) => ent("i", "player", { deaths: 0, ...over }, X, Y);
      onSnapshot({ round: round(), i: p({}) }, { round: round({ tiles: tiles({ [AT]: tile }) }), i: p({ dead: true, drowned: true, deaths: 1 }) }, fx);
      return fx.particles.emit.mock.calls.map(([o]: any[]) => o).find((o: any) => o.color === playerColor("i")).count;
    };
    expect(burst(CRATER)).toBeLessThan(burst(WATER) / 2);
    const sea = fall("h", WATER);
    expect(sea.map((s) => s.scales.length)).toEqual([0, 0, 0, 0, 0]);
    expect(sea.slice(1).every((s) => s.wet)).toBe(true); // the first ring takes a frame to appear
    expect(fall("j", PILLAR).map((s) => s.wet)).toEqual([false, false, false, false, false]); // sealed while they are a ghost
  });

  const sealer = (seal: number, over: Record<string, unknown> = {}, id = "s", x = X) => ent(id, "player", { seal, dead: false, ...over }, x, Y);
  const pit = (over: Record<string, unknown> = {}) => round({ tiles: tiles({ [AT]: CRATER }), ...over });
  const pillar = (left: number, over: Record<string, unknown> = {}) => round({ tiles: tiles({ [AT]: PILLAR }), pillars: [{ i: AT, left }], ...over });

  it("builds the white rim around a crater while a living player stays in it, smoothly", () => {
    const share = (ents: Ents, since = 0) => {
      onSnapshot(null, ents, mockFx(80500));
      return sealing(80500 + since).get(AT);
    };
    expect(share({ round: pit(), s: sealer(1) })).toBe(0);
    expect(share({ round: pit(), s: sealer(8) })).toBeCloseTo(0.5);
    expect(share({ round: pit(), s: sealer(7) }, 1 / config.tickHz)).toBeCloseTo(0.5); // up to the next snapshot's
    expect(share({ round: pit(), s: sealer(config.sealTicks) }, 1)).toBe(1); // no free tile: it waits
    expect(share({ round: pit(), a: sealer(3, {}, "a"), s: sealer(8), z: sealer(5, {}, "z") })).toBeCloseTo(0.5); // the longest stay
    for (const ents of [{ round: pit() } as Ents, { round: pit(), s: sealer(0) }, { round: pit(), s: sealer(8, { dead: true }) },
      { round: pit(), s: sealer(8, {}, "s", X + cell) }, { round: pit({ phase: "results" }), s: sealer(8) }]) expect(share(ents)).toBeUndefined();

    const look = (seal: number) => {
      const p = sealer(seal), c = recCtx();
      onSnapshot(null, { round: pit(), s: p }, mockFx(80600));
      drawBackground(c.ctx, mockFx(80600));
      const under = c.fills.length + c.strokes.length + c.images.length;
      drawEntity(c.ctx, p, mockFx(80600));
      return { under, rims: c.strokes.filter((q) => q.style === RIM), texts: c.texts };
    };
    const [none, ...steps] = [0, 3, 6, 9, 12, 15].map(look);
    expect(none.rims).toEqual([]);
    const half = (config.craterMarkPx + config.pillarRimPx) / 2;
    for (const { under, rims, texts } of steps) {
      expect(under).toBe(none.under); // nothing fills the crater
      expect(rims).toHaveLength(1);
      // Where the finished pillar has its rim, and as wide: no jump.
      expect(rims[0].box).toEqual([X - half, Y - half, X + half, Y + half]);
      expect(rims[0].width).toBe(config.pillarRimPx);
      expect(texts).toEqual([]);
    }
    const built = steps.map((s) => s.rims[0].dash);
    expect(built.pop()).toEqual([]); // whole
    for (let i = 0; i < built.length; i++) expect(built[i][0]).toBeGreaterThan(i ? built[i - 1][0] : 0);
    expect(built[3][0] / built[3][1]).toBeCloseTo(11 / 14);
  });

  it("swells a pillar up when it is sealed and trembles it at the end, with no cracks growing over it", () => {
    const look = (left: number) => {
      const c = background(pillar(left), 80700);
      return { ...c, top: c.images[c.images.length - 1] };
    };
    const lefts = [150, 130, 100, 60, 30, 10, 1], looks = lefts.map(look);
    expect(looks.flatMap((c) => c.strokes.filter((q) => q.style === CRACK))).toEqual([]);
    expect(new Set(looks.map((c) => c.top.img)).size).toBe(1); // one picture all along
    expect(background(pit()).images.some((m) => m.img === looks[0].top.img)).toBe(false);
    expect(looks.flatMap((c) => c.texts)).toEqual([]);
    const off = (left: number) => Math.hypot(look(left).top.x - (X - cell / 2), look(left).top.y - (Y - cell / 2));
    expect(Math.max(...[150, 90, 40, 25].map(off))).toBe(0);
    const shakes = [18, 14, 10, 6, 2].map(off);
    expect(Math.min(...shakes)).toBeGreaterThan(0);
    expect(Math.max(...shakes)).toBeLessThan(2.5);

    // The pop: only for one that was just sealed. It starts at full size, where the arc closed.
    onSnapshot({ round: pit() }, { round: pillar(150) }, mockFx(80800));
    const x = (since: number) => {
      const c = recCtx();
      drawBackground(c.ctx, mockFx(80800 + since));
      return c.images[c.images.length - 1].x;
    };
    expect(x(0)).toBe(X - cell / 2);
    expect(x(0.075)).toBeLessThan(X - cell / 2 - 5);
    expect(x(0.2)).toBe(X - cell / 2);
  });

  it("thuds when a crater is sealed and crumbles softly afterwards: no new crater's explosion", () => {
    const run = (prev: Entity | null, next: Entity) => {
      const fx = mockFx(80900);
      fx.camera.shake = vi.fn();
      onSnapshot(prev && { round: prev }, { round: next }, fx);
      const count = fx.particles.emit.mock.calls.reduce((n: number, [o]: any[]) => n + o.count, 0);
      return { count, sounds: fx.sfx.play.mock.calls, shakes: fx.camera.shake.mock.calls.length };
    };
    const sealed = run(pit(), pillar(150)), crumbled = run(pillar(1), pit()), opened = run(marked(1), pit());
    expect(sealed.sounds.map(([s]: any[]) => s)).toEqual(["hit"]);
    expect(crumbled.sounds.map(([s]: any[]) => s)).toEqual(["hit"]);
    expect(crumbled.sounds[0][1].volume).toBeLessThan(sealed.sounds[0][1].volume);
    expect([sealed.shakes, crumbled.shakes]).toEqual([0, 0]);
    expect(sealed.count).toBeGreaterThan(0);
    expect(crumbled.count).toBeGreaterThan(0);
    expect(crumbled.count).toBeLessThan(opened.count / 2);
    const quiet = { count: 0, sounds: [], shakes: 0 };
    expect(run(pillar(9), pillar(8))).toEqual(quiet);
    expect(run(pillar(9), round({ tiles: tiles({ [AT]: WATER }) }))).toEqual(quiet);
    expect(run(pillar(9), round({ round: 2 }))).toEqual(quiet);
    expect(run(null, pillar(9))).toEqual(quiet);
  });

  it("lets who sealed it hop aside without the speed lines of a shockwave", () => {
    const look = (to: Entity) => {
      const from = sealer(14, { shoved: 0 }), p = sealer(0, { shoved: 6 }, "s", X + cell);
      onSnapshot({ round: pit(), s: from }, { round: to, s: p }, mockFx(81000));
      return [0, 0.15, 0.4].map((t) => {
        const c = recCtx();
        const ys: number[] = [];
        const ctx = new Proxy(c.ctx, { get: (o, k) => (k === "ellipse" ? (_x: number, y: number) => { ys.push(y); } : o[k]), set: (o, k, v) => { o[k] = v; return true; } });
        drawEntity(ctx, p, mockFx(81000 + t));
        return { y: ys[0], lines: c.strokes.filter((q) => q.style === "#ffffff").length };
      });
    };
    const hop = look(pillar(150));
    expect(hop.map((s) => s.lines)).toEqual([0, 0, 0]);
    expect(hop[1].y).toBeLessThan(hop[0].y - 5);
    expect(hop[2].y).toBeCloseTo(hop[0].y);
    const pushed = look(pit()); // by a blast
    expect(pushed.every((s) => s.lines > 0)).toBe(true);
    expect(pushed[1].y).toBe(pushed[0].y);
  });

  it("fills the sealer's bar at once: no jump", () => {
    const me = (d: Record<string, unknown>, x = X) => ent("s", "player", { bombs: 0, extraIn: 40, crates: 2, steps: 0, walked: 0, ...d }, x, Y);
    const fx = Object.assign(mockFx(81100), { me: "s" });
    const full = me({ bombs: 1, extraIn: 0, shoved: 6 }, X + cell);
    onSnapshot({ round: pit(), s: me({ seal: 14 }) }, { round: pillar(150, { ticksLeft: 1199 }), s: full }, fx);
    expect(fx.sfx.play.mock.calls.map(([s]: any[]) => s)).toEqual(["hit", "blip"]);
    expect(fx.particles.emit.mock.calls.every(([o]: any[]) => o.color !== "#ff9a4d")).toBe(true);
    const [bar] = barsOf([full], 81101);
    expect(ticksOf(bar, BAR.lit)).toBeCloseTo(config.extraBombTicks);
  });
});

describe("heavy bomb", () => {
  const PINK = "#ff4fd8";
  const FULL = config.heavyChargeTicks;
  const heavy = (more: Record<string, unknown> = {}) =>
    ent("h", "bomb", { type: HEAVY_BOMB, owner: "a", rootOwner: "a", fuse: config.heavyFuseTicks, fuseMax: config.heavyFuseTicks, range: 4, cx: 2, cy: 2, ...more });
  const player = (more: Record<string, unknown> = {}) => ent("a", "player", { bombs: 1, ...more });

  /** Records every arc and rectangle painted, in order, and the gradient stops. */
  function recCtx() {
    const ops: { op: string; style: string; r: number; w: number; alpha: number; from: number; to: number }[] = [];
    const stops: string[] = [];
    let last = { r: 0, from: 0, to: 0 };
    const ctx: any = new Proxy({ globalAlpha: 1 } as Record<string, unknown>, {
      get(t, prop) {
        if (prop === "globalAlpha") return t.globalAlpha;
        if (prop === "beginPath") return () => { last = { r: 0, from: 0, to: 0 }; };
        if (prop === "arc") return (_x: number, _y: number, r: number, from: number, to: number) => { last = { r, from, to }; };
        if (prop === "fill") return () => { ops.push({ op: "fill", style: String(t.fillStyle), w: 0, alpha: Number(t.globalAlpha), ...last }); };
        if (prop === "fillRect") return () => { ops.push({ op: "rect", style: String(t.fillStyle), w: 0, alpha: Number(t.globalAlpha), r: 0, from: 0, to: 0 }); };
        if (prop === "stroke") return () => { ops.push({ op: "stroke", style: String(t.strokeStyle), w: Number(t.lineWidth), alpha: Number(t.globalAlpha), ...last }); };
        if (prop === "measureText") return () => ({ width: 50 });
        if (prop === "createRadialGradient") return () => ({ addColorStop(_o: number, c: string) { stops.push(c); }, toString: () => "gradient" });
        return () => undefined;
      },
    });
    return { ctx, ops, stops };
  }
  function draw(e: Entity, time = 0) {
    const c = recCtx();
    drawEntity(c.ctx, e, mockFx(time));
    return c;
  }
  /** What the overlay adds after `e` was drawn: the bomb bar lies over bombs and bodies. */
  function overlay(e: Entity, time = 0) {
    onSnapshot(null, { round: roundEnt() }, mockFx(time));
    drawEntity(recCtx().ctx, e, mockFx(time));
    const c = recCtx();
    drawOverlay(c.ctx, mockFx(time));
    return c.ops;
  }
  const pink = (ops: ReturnType<typeof recCtx>["ops"]) => ops.filter((o) => o.op === "stroke" && o.style === PINK);

  beforeEach(() => {
    vi.stubGlobal("document", { createElement: () => ({ width: 0, height: 0, getContext: () => recCtx().ctx }) });
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it("wears one bold ring of about 40 px around its body, with a dark edge; a normal bomb has none", () => {
    for (const time of [0, 0.2, 1 / 3, 0.5]) {
      const { ops } = draw(heavy(), time);
      const rings = pink(ops);
      expect(rings).toHaveLength(1);
      expect(Math.abs(rings[0].r * 2 - config.heavyRingPx)).toBeLessThanOrEqual(4);
      expect(rings[0].w).toBeGreaterThanOrEqual(3.5);
      const edge = ops[ops.indexOf(rings[0]) - 1];
      expect(edge).toMatchObject({ op: "stroke", r: rings[0].r });
      expect(edge.w).toBeGreaterThan(rings[0].w);
      const body = ops.find((o) => o.op === "fill" && o.style === "gradient")!;
      expect(body.r).toBeLessThan(rings[0].r - rings[0].w / 2);
      expect(ops.indexOf(rings[0])).toBeGreaterThan(ops.indexOf(body));
    }
    expect(pink(draw(heavy({ type: "normal" })).ops)).toEqual([]);
  });

  it("shows its owner's colour on the band, unlike a normal bomb", () => {
    const own = (type: string) => draw(heavy({ type })).ops.some((o) => o.op === "rect" && o.style === playerColor("a"));
    expect(own(HEAVY_BOMB)).toBe(true);
    expect(own("normal")).toBe(false);
  });

  it("breathes slowly and never flashes", () => {
    let min = Infinity, max = -Infinity, peaks = 0;
    const at = (i: number) => heavyRing(i / 300);
    for (let i = 1; i <= 600; i++) { // 2 s
      const a = at(i - 1), b = at(i), c = at(i + 1);
      min = Math.min(min, b.r);
      max = Math.max(max, b.r);
      if (b.r > a.r && b.r >= c.r) peaks++;
      expect(b.alpha).toBeGreaterThanOrEqual(0.75);
      expect(b.alpha).toBeLessThanOrEqual(1);
      expect(Math.abs(b.alpha - a.alpha)).toBeLessThan(0.01);
    }
    expect(peaks).toBe(3);
    expect(min).toBeGreaterThanOrEqual(config.heavyRingPx / 2 - 2);
    expect(max).toBeLessThanOrEqual(config.heavyRingPx / 2 + 2);
    expect(max - min).toBeGreaterThan(2);
  });

  it("glows red in its last second only", () => {
    const red = (fuse: number) => draw(heavy({ fuse })).stops.includes("#ff9a7a");
    expect([config.heavyFuseTicks, 25, config.tickHz + 1, config.tickHz, 1].map(red)).toEqual([false, false, false, true, true]);
  });

  it("puts no ring around a charging player, whose name stays where it was", () => {
    for (const data of [{}, { charge: 1 }, { charge: 2 }, { charge: 9, dead: true }]) expect(chargeShare(data)).toBe(0);
    expect(chargeShare({ charge: 9 })).toBeCloseTo(9 / FULL);
    const e = player({ charge: 9 });
    expect(pink(draw(e).ops)).toEqual([]);
    expect(pink(overlay(e))).toEqual([]);
  });

  it("clunks low and puffs pink once, when it turns heavy, without a text or the click of a new bomb", () => {
    const seen = (from: string, me = "a") => {
      const fx = Object.assign(mockFx(1), { me });
      onSnapshot({ round: roundEnt(), a: player(), h: heavy({ type: from }) }, { round: roundEnt(), a: player(), h: heavy() }, fx);
      const texts = badgeCtx();
      drawOverlay(texts.ctx, fx);
      return { sounds: fx.sfx.play.mock.calls, puffs: fx.particles.emit.mock.calls.map(([o]: any[]) => o), texts: texts.texts.map((t) => t.s) };
    };
    const turned = seen("normal"), still = seen(HEAVY_BOMB);
    expect(turned.sounds).toEqual([["hit", expect.objectContaining({ pitch: 0.45 })]]);
    expect(turned.puffs).toHaveLength(1);
    expect(turned.puffs[0]).toMatchObject({ color: PINK, x: 100, y: 100 });
    expect(turned.puffs[0].count).toBeLessThanOrEqual(12);
    expect(turned.texts).toEqual(still.texts);
    expect(still.sounds).toEqual([]);
    expect(still.puffs).toEqual([]);
    expect(seen("normal", "").sounds[0][1].volume).toBeLessThan(turned.sounds[0][1].volume); // quieter for others
  });

  it("pulls the spectator camera like any bomb of its owner", () => {
    const h = { ...heavy(), x: 300, y: 260 };
    onSnapshot(null, { round: roundEnt(), a: player(), h }, mockFx(1));
    expect(spectateTarget([player(), h], {}, mockFx(1))).toEqual({ x: 300, y: 260, focus: "a" });
  });
});

describe("warp tiles", () => {
  const C = config.cell, SIDE = config.warpTilePx, CD = config.warpCooldownTicks, HZ = config.tickHz;
  const A = 3 * config.cols + 3, B = 9 * config.cols + 11, CORE = [5 * config.cols + 5, 7 * config.cols + 9];
  const mid = (i: number) => ({ x: (i % config.cols) * C + C / 2, y: Math.floor(i / config.cols) * C + C / 2 });
  let now = 95000;
  beforeEach(() => {
    vi.stubGlobal("document", { createElement: () => ({ width: 0, height: 0, getContext: () => recCtx().ctx }) });
    now += 100;
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  /** Records every picture with its size, place and opacity, how often anything was painted, and the ends of lines. */
  function recCtx() {
    const images: { x: number; y: number; w: number; alpha: number }[] = [];
    const lines: { x: number; y: number }[] = [];
    const scales: number[] = [], dashes: number[][] = [], strokes: string[] = [];
    let painted = 0, at = { x: 0, y: 0 };
    const saved: { at: typeof at; alpha: unknown }[] = [];
    const ctx: any = new Proxy({ globalAlpha: 1 } as Record<string, unknown>, {
      get(t, prop) {
        if (prop === "save") return () => { saved.push({ at, alpha: t.globalAlpha }); };
        if (prop === "restore") return () => { const s = saved.pop(); if (s) { at = s.at; t.globalAlpha = s.alpha; } };
        if (prop === "translate") return (x: number, y: number) => { at = { x: at.x + x, y: at.y + y }; };
        if (prop === "scale") return (k: number) => { scales.push(k); };
        if (prop === "setLineDash") return (d: number[]) => { if (d.length) dashes.push(d); };
        if (prop === "drawImage") return (_i: unknown, _x: number, _y: number, w: number) => { painted++; images.push({ ...at, w, alpha: Number(t.globalAlpha) }); };
        if (prop === "lineTo") return (x: number, y: number) => { lines.push({ x, y }); };
        if (prop === "fill" || prop === "stroke" || prop === "fillRect" || prop === "fillText") return () => { painted++; if (prop === "stroke") strokes.push(String(t.strokeStyle)); };
        if (prop === "measureText") return () => ({ width: 50 });
        if (prop === "createRadialGradient" || prop === "createLinearGradient") return () => ({ addColorStop() {} });
        return prop in t ? t[prop as string] : () => undefined;
      },
    });
    return { ctx, images, lines, scales, dashes, strokes, painted: () => painted };
  }
  const round = (warps: number[], more: Record<string, unknown> = {}): Entity => {
    const e = roundEnt();
    Object.assign(e.data as object, { warps, ticksLeft: 2000, ...more });
    return e;
  };
  const player = (cell: number, d: Record<string, unknown> = {}, id = "a"): Entity => {
    const { x, y } = mid(cell);
    return ent(id, "player", { bombs: 1, warp: 0, warpCd: 0, ...d }, x, y);
  };
  const as = (time: number, me = "") => Object.assign(mockFx(time), { me });
  /** The pictures of the warp tiles on the floor: a tile and its swirl each. */
  const floor = (time: number, me = "") => {
    const c = recCtx();
    drawBackground(c.ctx, as(time, me));
    return { ...c, tiles: c.images.filter((m) => m.w === SIDE) };
  };
  const draw = (e: Entity, time: number, me = "") => {
    const c = recCtx(), fx = as(time, me);
    drawEntity(c.ctx, e, fx);
    return { ...c, fx };
  };

  it("draws the same tile, 32 px wide, on both cells and nothing without a pair", () => {
    expect(SIDE).toBe(32);
    onSnapshot(null, { round: round([A, B]) }, mockFx(now));
    const { tiles } = floor(now);
    expect(tiles.map(({ x, y }) => ({ x, y }))).toEqual([mid(A), mid(A), mid(B), mid(B)]);
    expect(new Set(tiles.map((t) => t.alpha))).toEqual(new Set([1]));
    onSnapshot(null, { round: round([]) }, mockFx(now + 1));
    expect(floor(now + 1).tiles).toEqual([]);
  });

  it("shrinks a player into the tile, shows nothing of them late in transit and in the first tick out, then lets them grow", () => {
    onSnapshot(null, { round: round([A, B]), a: player(A) }, mockFx(now));
    const rich = { shield: true, lead: true, koRange: 3, pend: 2, boost: 40, protect: 9 }; // all a player can wear
    let t = now;
    /** The sizes over one tick; what the overlay adds must be gone with the player. */
    const tick = (cell: number, d: Record<string, unknown>) => {
      const e = player(cell, { ...rich, ...d }), seen: number[] = [];
      for (const part of [0.01, 0.5, 0.9]) {
        const c = draw(e, t + part / HZ);
        seen.push(c.painted() ? c.scales[0] ?? 1 : 0);
        const over = recCtx(), none = recCtx();
        drawOverlay(over.ctx, mockFx(t + part / HZ));
        drawOverlay(none.ctx, mockFx(t + part / HZ));
        expect(over.painted() > none.painted()).toBe(c.painted() > 0); // bar and pips
        const name = nameStyle(e, "ann", mockFx(t + part / HZ))!;
        if (!c.painted()) expect(name.alpha).toBe(0);
      }
      t += 1 / HZ;
      return seen;
    };
    expect(tick(A, {})).toEqual([1, 1, 1]);
    const going = [5, 4, 3].flatMap((warp) => tick(A, { warp }));
    for (let i = 1; i < going.length; i++) expect(going[i]).toBeLessThan(going[i - 1]);
    expect(going[going.length - 1]).toBeLessThan(0.2);
    for (const warp of [2, 1]) expect(tick(A, { warp })).toEqual([0, 0, 0]);
    expect(tick(B, { warpCd: CD })).toEqual([0, 0, 0]);
    const coming = [1, 2, 3].flatMap((k) => tick(B, { warpCd: CD - k }));
    expect(coming[0]).toBeLessThan(0.2);
    expect(coming[coming.length - 1]).toBeGreaterThan(0.9);
    expect(tick(B, { warpCd: CD - 4 })).toEqual([1, 1, 1]);
  });

  it("stays hidden for its first step out when the snapshot of that tick was lost", () => {
    draw(player(A, { warp: 1 }), now);
    expect(draw(player(B, { warpCd: CD - 2 }), now + 0.1).painted()).toBe(0);
    expect(draw(player(B, { warpCd: CD - 3 }), now + 0.2).painted()).toBeGreaterThan(0);
    expect(draw(player(B, { warpCd: CD }, "new"), now).painted()).toBe(0); // nor when nothing of the transit was drawn
  });

  it("links the two tiles with no trail and no footprints", () => {
    const from = mid(A), to = mid(B);
    const d = { bombs: 0, extraIn: 40, steps: 1 };
    const walk = (x: number, walked: number, more: Record<string, unknown> = {}) => {
      const e = player(A, { ...d, walked, ...more });
      e.x = x;
      return e;
    };
    /** The ellipses of the footprints on the floor. */
    const feet = (time: number) => {
      const c = recCtx();
      let n = 0;
      drawBackground(new Proxy(c.ctx, { get: (o, k) => (k === "ellipse" ? () => { n++; } : o[k]), set: (o, k, v) => { o[k] = v; return true; } }), mockFx(time));
      return n;
    };
    const field = (p: Entity, ticksLeft: number): Ents => ({ round: round([A, B], { ticksLeft }), a: p });
    for (let i = 0; i <= 6; i++) draw(walk(from.x - C + (i * C) / 6, 0), now + i * 0.11);
    const steps = [field(walk(from.x - 25, 15), 2000), field(walk(from.x - 15, 25), 1998), field(walk(from.x, 15, { warp: 5 }), 1996), field(player(B, { ...d, walked: 25, warpCd: CD - 1 }), 1989)];
    onSnapshot(null, steps[0], mockFx(now + 0.7));
    onSnapshot(steps[0], steps[1], mockFx(now + 0.75));
    expect(feet(now + 0.95)).toBeGreaterThan(0); // the pair of the tile beside
    onSnapshot(steps[1], steps[2], mockFx(now + 1));
    expect(feet(now + 1.45)).toBe(0); // gone with their player
    onSnapshot(steps[2], steps[3], mockFx(now + 1.5)); // the snapshots between were lost
    expect(feet(now + 1.7)).toBe(0);
    draw(player(A, { warp: 1 }), now + 1.4);
    draw(player(B, { warpCd: CD }), now + 1.5);
    for (const [k, cd] of [CD - 1, CD - 2, CD - 5].entries()) {
      const { lines } = draw(player(B, { warpCd: cd }), now + 1.6 + k * 0.12);
      expect(lines.filter((p) => Math.hypot(p.x - to.x, p.y - to.y) > C)).toEqual([]);
    }
  });

  it("flares both tiles while somebody is in transit and bursts around the twin once", () => {
    onSnapshot(null, { round: round([A, B]) }, mockFx(now));
    const white = (time: number) => floor(time).strokes.filter((s) => s === "#ffffff").length;
    expect(white(now)).toBe(0);
    draw(player(A, { warp: 4 }), now + 0.02);
    expect(white(now + 0.05)).toBe(2);
    const emits = [CD, CD - 1, CD - 2, CD - 3, CD - 4].flatMap((warpCd, k) =>
      [0.01, 0.04].flatMap((s) => draw(player(B, { warpCd }), now + 0.4 + k / HZ + s).fx.particles.emit.mock.calls.map(([o]: any[]) => o)));
    expect(emits.length).toBeGreaterThan(0);
    expect(emits.length).toBeLessThanOrEqual(20);
    for (const o of emits) expect(Math.hypot(o.x - mid(B).x, o.y - mid(B).y)).toBeLessThanOrEqual(C / 2);
    expect(emits.some((o) => o.color === playerColor("a"))).toBe(true);
    floor(now + 0.8);
    expect(white(now + 1.7)).toBe(0);
  });

  it("dims the tiles for the player whose cooldown runs, and only for them, while a rim fills up", () => {
    onSnapshot(null, { round: round([A, B]) }, mockFx(now));
    const look = (cd: number, me: string, time: number) => {
      draw(player(B, { warpCd: cd }), time, me);
      const { tiles, dashes } = floor(time, me);
      return { alphas: [...new Set(tiles.map((t) => t.alpha))], filled: dashes.map(([on, off]) => on / off) };
    };
    const early = look(15, "a", now), late = look(5, "a", now + 1), over = look(0, "a", now + 2);
    expect(early.alphas).toHaveLength(1);
    expect(early.alphas[0]).toBeLessThan(0.5);
    expect(early.filled).toHaveLength(2);
    expect(early.filled[0]).toBeCloseTo(1 - 15 / CD);
    expect(late.filled[0]).toBeCloseTo(1 - 5 / CD);
    expect(over).toEqual({ alphas: [1], filled: [] });
    for (const [k, me] of ["z", ""].entries()) expect(look(15, me, now + 3 + k)).toEqual({ alphas: [1], filled: [] });
  });

  it("wears a steady shell after a warp, which ends with the protection, and still blinks after a respawn", () => {
    const shell = (d: Record<string, unknown>, k: number) => {
      const c = draw(player(B, d), now + k);
      return { ring: c.strokes.includes("#e6deff"), dashed: c.dashes.length > 0 };
    };
    expect(shell({ warpCd: CD - 5, protect: config.warpGraceTicks - 5 }, 1)).toEqual({ ring: true, dashed: true });
    expect(shell({ warpCd: CD - 9, protect: 0 }, 2)).toEqual({ ring: false, dashed: false });
    expect(shell({ warpCd: CD - 5, protect: 20 }, 3)).toEqual({ ring: false, dashed: true });
    expect(shell({ protect: 20 }, 4)).toEqual({ ring: false, dashed: true });
  });

  it("puffs and unfolds when the pair moves to the core, not in a new round", () => {
    const move = (more: Record<string, unknown>, time: number) => {
      const fx = mockFx(time);
      onSnapshot({ round: round([A, B]) }, { round: round(CORE, more) }, fx);
      return { puffs: fx.particles.emit.mock.calls.map(([o]: any[]) => ({ x: o.x, y: o.y })), sounds: fx.sfx.play.mock.calls.length, cells: new Set(floor(time + 0.1).tiles.map((t) => `${t.x},${t.y}`)).size, later: floor(time + 1).tiles.length };
    };
    const moved = move({}, now);
    expect(moved.puffs).toEqual([A, B, ...CORE].map(mid));
    expect(moved).toMatchObject({ sounds: 1, cells: 4, later: 4 });
    expect(move({ round: 2 }, now + 10)).toEqual({ puffs: [], sounds: 0, cells: 2, later: 4 });
  });

  it("whooshes quietly, louder for the local player, and does not repeat it for a crowd", () => {
    const step = (id: string, was: number, warp: number, time: number, me: string) => {
      const fx = as(time, me);
      onSnapshot({ round: round([A, B]), [id]: player(A, { warp: was }, id) }, { round: round([A, B]), [id]: player(A, { warp }, id) }, fx);
      return fx.sfx.play.mock.calls.map(([s, o]: any[]) => ({ s, volume: o.volume }));
    };
    const [mine] = step("a", 0, 5, now, "a"), [other] = step("b", 0, 5, now + 2, "");
    expect([mine.s, other.s]).toEqual(["whoosh", "whoosh"]);
    expect(other.volume).toBeLessThanOrEqual(0.2);
    expect(mine.volume).toBeGreaterThan(2 * other.volume);
    expect(step("c", 0, 5, now + 2.2, "")).toEqual([]);
    expect(step("a", 5, 4, now + 5, "a")).toEqual([]);
    expect(step("a", 1, 0, now + 6, "a")).toHaveLength(1);
    expect(step("b", 1, 0, now + 7, "")).toEqual([]);
  });
});

describe("swap token", () => {
  const C = config.cell, MAGENTA = "#ff2e9f", BOX = 40;
  const X = REACTOR_CX * C + C / 2, Y = REACTOR_CY * C + C / 2, FAR = { x: 60, y: 180 };
  let now = 120000;
  beforeEach(() => {
    vi.stubGlobal("document", { createElement: () => ({ width: 0, height: 0, getContext: () => recCtx().ctx }) });
    now += 100;
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  /** Records pictures and strokes, in order, and where bodies (filled arcs) are. */
  function recCtx() {
    const images: { w: number; alpha: number; turned: boolean }[] = [];
    const strokes: string[] = [], texts: string[] = [], arcs: { x: number; y: number }[] = [], lines: { x: number; y: number }[] = [];
    const saved: { alpha: unknown; turned: boolean }[] = [];
    let turned = false;
    const ctx: any = new Proxy({ globalAlpha: 1 } as Record<string, unknown>, {
      get(t, prop) {
        if (prop === "save") return () => { saved.push({ alpha: t.globalAlpha, turned }); };
        if (prop === "restore") return () => { const o = saved.pop(); if (o) { t.globalAlpha = o.alpha; turned = o.turned; } };
        if (prop === "rotate") return () => { turned = true; };
        if (prop === "drawImage") return (_i: unknown, _x: number, _y: number, w: number) => { images.push({ w, alpha: Number(t.globalAlpha), turned }); };
        if (prop === "stroke") return () => { strokes.push(String(t.strokeStyle)); };
        if (prop === "fillText") return (text: string) => { texts.push(text); };
        if (prop === "arc") return (x: number, y: number) => { arcs.push({ x, y }); };
        if (prop === "lineTo") return (x: number, y: number) => { lines.push({ x, y }); };
        if (prop === "measureText") return () => ({ width: 50 });
        if (prop === "createRadialGradient" || prop === "createLinearGradient") return () => ({ addColorStop() {} });
        return prop in t ? t[prop as string] : () => undefined;
      },
    });
    return { ctx, images, strokes, texts, arcs, lines };
  }
  const round = (more: Record<string, unknown> = {}): Entity => {
    const e = roundEnt();
    Object.assign(e.data as object, { ticksLeft: 2000, swapIn: 0, swapped: null, warps: [], ...more });
    return e;
  };
  const player = (id: string, x: number, y: number, d: Record<string, unknown> = {}) => ent(id, "player", { bombs: 1, warp: 0, warpCd: 0, ...d }, x, y);
  const token = () => ent(SWAP_ID, "pickup", { type: SWAP_PICKUP, cx: REACTOR_CX, cy: REACTOR_CY }, X, Y);
  const as = (time: number, me = "") => Object.assign(mockFx(time), { me });
  const played = (fx: any) => fx.sfx.play.mock.calls.map(([s]: any[]) => s);

  /** The coin and its arrows on the floor, one frame after the entity was drawn. */
  const coin = (ents: Ents, time: number, me = "") => {
    onSnapshot(null, ents, as(time, me));
    drawEntity(recCtx().ctx, ents[SWAP_ID], as(time, me));
    const c = recCtx();
    drawBackground(c.ctx, as(time + 0.01, me));
    return c.images.filter((m) => m.w === BOX);
  };

  it("lies under the players, on top of a speed pickup on its cell, and is gone with its entity", () => {
    const speed = ent("s", "pickup", { type: SPEED_PICKUP }, X, Y);
    const ents: Ents = { round: round(), [SWAP_ID]: token(), s: speed };
    expect(coin(ents, now)).toHaveLength(2);
    const late = recCtx();
    drawEntity(late.ctx, ents[SWAP_ID], as(now + 0.02));
    drawEntity(late.ctx, speed, as(now + 0.02));
    expect(late.images).toEqual([]); // neither in the order of the entities
    expect(late.strokes).toEqual([]);
    const floor = recCtx();
    drawBackground(floor.ctx, as(now + 0.03));
    expect(floor.strokes).toContain("#a8f4ff"); // the speed pickup's ring
    expect(floor.images.slice(-2).map((m) => m.w)).toEqual([BOX, BOX]);
    const gone = recCtx();
    drawBackground(gone.ctx, as(now + 0.05));
    expect(gone.images.filter((m) => m.w === BOX)).toEqual([]);
  });

  it("is dim and still without a leader to trade with, and for the leader; bright for everybody else", () => {
    const look = (lead: Record<string, unknown> | null, me: string, k: number, rd: Record<string, unknown> = {}) => {
      const [disc, arrows] = coin({ round: round(rd), [SWAP_ID]: token(), a: player("a", 100, 100, lead ?? {}), b: player("b", 200, 100) }, now + k, me);
      return { alpha: disc.alpha, moves: arrows.turned };
    };
    const awake = { alpha: 1, moves: true }, asleep = { alpha: 0.4, moves: false };
    expect(look({ lead: true }, "b", 1)).toEqual(awake);
    expect(look({ lead: true }, "", 2)).toEqual(awake);
    expect(look({ lead: true }, "a", 3)).toEqual(asleep);
    expect(look(null, "b", 4)).toEqual(asleep);
    expect(look({ lead: true, dead: true }, "b", 5)).toEqual(asleep);
    expect(look({ lead: true, warp: 3 }, "b", 6)).toEqual(asleep);
    expect(look({ lead: true }, "b", 7, { phase: "results" })).toEqual(asleep);
  });

  it("pops in with sparks and a sound, and the reactor it replaces goes without an explosion", () => {
    const fx = as(now);
    const reactor = ent(REACTOR_ID, "bomb", { type: REACTOR_BOMB, range: 3, grow: 90 }, X, Y);
    onSnapshot({ round: round({ swapIn: 1 }), [REACTOR_ID]: reactor }, { round: round(), [SWAP_ID]: token() }, fx);
    expect(played(fx)).toEqual(["powerup"]);
    drawEntity(recCtx().ctx, token(), fx);
    const sparks = fx.particles.emit.mock.calls.length;
    expect(sparks).toBeGreaterThan(0);
    drawEntity(recCtx().ctx, token(), fx);
    expect(fx.particles.emit.mock.calls.length).toBe(sparks);
  });

  /** a takes the token, b leads and stood at `from`. */
  function swap(time: number, me = "", from = FAR) {
    const prev: Ents = { round: round(), [SWAP_ID]: token(), a: player("a", X - 5, Y), b: player("b", from.x, from.y, { lead: true }), c: player("c", 300, 60) };
    const next: Ents = { round: round({ swapped: { by: "a", leader: "b", ...from } }), a: player("a", from.x, from.y, { protect: 15 }), b: player("b", X, Y, { lead: true }), c: prev.c };
    onSnapshot(null, prev, as(time - 1, me));
    const fx = as(time, me);
    fx.camera.shake = vi.fn();
    onSnapshot(prev, next, fx);
    return { prev, next, fx };
  }
  const overlay = (time: number, me = "") => { const c = recCtx(); drawOverlay(c.ctx, as(time, me)); return c; };
  const linked = (time: number) => overlay(time).strokes.includes(MAGENTA);

  it("links the two places once per swap, from the first frame that shows a player there, for about 0.7 s", () => {
    const { next } = swap(now);
    expect(linked(now + 0.05)).toBe(false); // the players on screen have not traded places yet
    const fx = as(now + 0.1);
    drawEntity(recCtx().ctx, next.a, fx);
    const sparks = fx.particles.emit.mock.calls.map(([o]: any[]) => o.color);
    for (const id of ["a", "b"]) expect(sparks).toContain(playerColor(id));
    drawEntity(recCtx().ctx, next.b, fx);
    expect(fx.particles.emit.mock.calls.length).toBe(sparks.length);
    expect(linked(now + 0.15)).toBe(true);
    onSnapshot(next, { ...next }, as(now + 0.2));
    expect(linked(now + 0.6)).toBe(true);
    expect(linked(now + 0.85)).toBe(false);
    onSnapshot(next, { ...next }, as(now + 0.9));
    expect(linked(now + 1.4)).toBe(false);
  });

  it("starts the link anyway when neither player is on screen, and drops it in a new round or when one leaves", () => {
    swap(now);
    expect(linked(now + 0.5)).toBe(true);
    const left = swap(now + 10).next;
    expect(linked(now + 10.5)).toBe(true);
    const { b: _b, ...rest } = left;
    onSnapshot(left, rest, as(now + 10.55));
    expect(linked(now + 10.6)).toBe(false);
    const over = swap(now + 20).next;
    expect(linked(now + 20.5)).toBe(true);
    onSnapshot(over, { ...over, round: round({ round: 2 }) }, as(now + 20.55));
    expect(linked(now + 20.6)).toBe(false);
  });

  it("puts both where they landed at once, without sliding, a trail or footprints between the two places", () => {
    const from = { x: X - 3 * C, y: Y }; // near enough for the renderer to slide them
    for (let k = 0; k < 4; k++) drawEntity(recCtx().ctx, player("a", X - 35 + 10 * k, Y), as(now - 0.45 + 0.11 * k));
    const { prev, next } = swap(now, "", from);
    const c = recCtx();
    drawEntity(c.ctx, { ...next.a, x: X - C }, as(now + 0.1)); // a third of the way
    for (const at of c.arcs) expect(Math.abs(at.x - from.x)).toBeLessThan(C);
    expect(c.lines.filter((p) => Math.abs(p.x - from.x) > C)).toEqual([]);
    expect(nameStyle({ ...next.a, x: X - C }, "ann", as(now + 0.1))!.alpha).toBe(0);
    expect(nameStyle(next.a, "ann", as(now + 0.12))!.alpha).toBeGreaterThan(0);
    // Walking for a recharge: a tile that pays in the tick of the swap leaves no print.
    const walk = { bombs: 0, extraIn: 40, steps: 1 };
    const feet = (time: number) => {
      const r = recCtx();
      let n = 0;
      drawBackground(new Proxy(r.ctx, { get: (o, k) => (k === "ellipse" ? () => { n++; } : o[k]), set: (o, k, v) => { o[k] = v; return true; } }), as(time));
      return n;
    };
    const before = { ...prev, a: player("a", X - 5, Y, { ...walk, walked: 15 }) };
    onSnapshot(null, before, as(now + 5));
    onSnapshot(before, { ...next, a: player("a", from.x, from.y, { ...walk, walked: 25 }) }, as(now + 5.1));
    expect(feet(now + 5.3)).toBe(0);
  });

  it("whooshes for everyone, loudest for the two, whose screens alone shake, with one short text and no pickup text", () => {
    const seen = ["a", "b", "c", ""].map((me, k) => {
      const { fx } = swap(now + 10 * k, me);
      const whooshes = fx.sfx.play.mock.calls.filter(([s]: any[]) => s === "whoosh");
      return { whooshes: whooshes.length, volume: whooshes[0][1].volume, other: played(fx).length - whooshes.length, shakes: fx.camera.shake.mock.calls.length, texts: overlay(now + 10 * k + 0.1, me).texts.filter((s) => /SWAP|BLAST|SPEED/.test(s)) };
    });
    expect(seen.map((s) => [s.whooshes, s.other, s.shakes])).toEqual([[1, 0, 1], [1, 0, 1], [1, 0, 0], [1, 0, 0]]);
    expect(Math.max(seen[2].volume, seen[3].volume)).toBeLessThan(seen[0].volume);
    for (const s of seen) expect(s.texts).toEqual(["SWAPPED!"]);
    const { next } = swap(now + 50);
    const fx = as(now + 60);
    onSnapshot(next, { ...next }, fx); // still in the round's data
    onSnapshot(null, next, fx); // who joins later
    expect(played(fx)).toEqual([]);
  });

  it("copes with snapshots that know nothing of a swap", () => {
    const old = (more: Record<string, unknown> = {}): Ents => ({ round: Object.assign(roundEnt()), a: ent("a", "player", more, 100, 100), [SWAP_ID]: token() });
    const fx = as(now, "a");
    expect(() => {
      onSnapshot(null, old(), fx);
      onSnapshot(old(), old({ lead: true }), fx);
      drawBackground(recCtx().ctx, fx);
      for (const e of Object.values(old())) drawEntity(recCtx().ctx, e, fx);
      drawBackground(recCtx().ctx, fx);
      drawOverlay(recCtx().ctx, fx);
    }).not.toThrow();
    expect(played(fx)).toEqual([]);
  });
});

describe("shoulder shove", () => {
  const cell = config.cell, WHITE = "#ffffff", DIM = "#4b5874", FULL = config.shoulderCooldownTicks;
  const at = (c: number) => c * cell + cell / 2;
  type Line = { style: string; x: number; y: number; from: number; size: number };
  type Star = { style: string; x: number; y: number; r: number };

  /** Follows translate and scale. `lines`: the first point of every stroked path with a moveTo; `stars`: filled ones; `bodies`: filled discs. */
  function recCtx() {
    const lines: Line[] = [], stars: Star[] = [], discs: Star[] = [], texts: string[] = [];
    let m = { x: 0, y: 0, s: 1 };
    const stack: (typeof m)[] = [];
    let start: [number, number] | null = null, points = 0, reach = 0, arc: [number, number, number] | null = null;
    const ctx: any = new Proxy({} as Record<string, unknown>, {
      get(t, prop) {
        if (prop === "save") return () => { stack.push(m); };
        if (prop === "restore") return () => { m = stack.pop() ?? m; };
        if (prop === "translate") return (x: number, y: number) => { m = { ...m, x: m.x + x * m.s, y: m.y + y * m.s }; };
        if (prop === "scale") return (s: number) => { m = { ...m, s: m.s * s }; };
        if (prop === "beginPath") return () => { start = arc = null; points = reach = 0; };
        if (prop === "moveTo") return (x: number, y: number) => { start ??= [x, y]; points++; reach = Math.max(reach, Math.hypot(x, y)); };
        if (prop === "lineTo") return (x: number, y: number) => { points++; reach = Math.max(reach, Math.hypot(x, y)); };
        if (prop === "arc") return (x: number, y: number, r: number) => { arc = [x, y, r]; };
        if (prop === "stroke") return () => { if (start) lines.push({ style: String(t.strokeStyle), x: m.x, y: m.y, from: start[0], size: m.s }); };
        if (prop === "fill") return () => {
          if (points === 18) stars.push({ style: String(t.fillStyle), x: m.x, y: m.y, r: reach });
          if (arc) discs.push({ style: String(t.fillStyle), x: m.x + arc[0], y: m.y + arc[1], r: arc[2] });
        };
        if (prop === "fillText") return (s: string) => { texts.push(s); };
        if (prop === "measureText") return () => ({ width: 50 });
        if (prop === "createRadialGradient") return () => ({ addColorStop() {} });
        return () => undefined;
      },
    });
    return { ctx, lines, stars, discs, texts };
  }
  beforeEach(() => {
    vi.stubGlobal("document", { createElement: () => ({ width: 0, height: 0, getContext: () => recCtx().ctx }) });
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  const player = (id: string, x: number, data: Record<string, unknown> = {}, y = at(5)) => ent(id, "player", { bombs: 1, fx: 1, fy: 0, shoveCd: 0, ...data }, x, y);
  const world = (...list: Entity[]): Ents => Object.fromEntries([roundEnt(), ...list].map((e) => [e.id, e]));
  const fxAt = (time: number, me = "") => Object.assign(mockFx(time), { me });
  /** "s" shoves "v" from column 5 to column 7 at `t0`; with `drown` that is the sea. */
  function shoveNow(t0: number, me = "", drown = false) {
    const before = world(player("s", at(4)), player("v", at(5), { deaths: 0 }), player("o", at(10)));
    const v = drown ? { dead: true, drowned: true, killer: "s", deaths: 1, respawn: config.respawnTicks } : { shoved: 6, shovedBy: "s", shovedIn: config.shoulderCreditTicks, deaths: 0 };
    const after = world(player("s", at(4), { shoveCd: FULL }), player("v", at(7), v), player("o", at(10)));
    const fx = fxAt(t0, me);
    onSnapshot(null, before, fx);
    onSnapshot(before, after, fx);
    return { before, after, fx };
  }
  /** One entity as drawn, `x` where the renderer would put it. */
  function drawn(e: Entity, time: number, me = "", x = e.x) {
    const c = recCtx();
    drawEntity(c.ctx, { ...e, x }, fxAt(time, me));
    const body = c.discs.find((d) => d.style === playerColor(e.id) && Math.abs(d.r - e.r * 1.12) < 0.01);
    return { ...c, x: body?.x ?? NaN };
  }
  const overlay = (time: number, me = "") => {
    const c = recCtx();
    drawOverlay(c.ctx, fxAt(time, me));
    return c;
  };

  it("bursts between the two in the shover's colour with a white core, for a moment", () => {
    const { after } = shoveNow(7000);
    expect(overlay(7000.02).stars).toEqual([]); // its rival is not drawn there yet
    drawn(after.v, 7000.1, "", at(5));
    const { stars, texts } = overlay(7000.2);
    expect(stars.map((s) => s.style)).toEqual([playerColor("s"), WHITE]);
    expect(stars[0].x).toBeGreaterThan(at(4));
    expect(stars[0].x).toBeLessThan(at(5));
    expect(stars[0].y).toBe(at(5));
    expect(2 * stars[0].r).toBeGreaterThan(cell * 0.9);
    expect(texts.filter((s) => /KO|SHOVE|BLAST/.test(s) && !s.endsWith("KO chain"))).toEqual([]);
    expect(overlay(7000.5).stars).toEqual([]);
  });

  it("lets the shover lunge a third of a cell towards the rival and back", () => {
    const { after } = shoveNow(7010);
    expect(drawn(after.s, 7010.1).x).toBeCloseTo(at(4));
    const peak = drawn(after.s, 7010.2).x - at(4);
    expect(peak).toBeGreaterThan(cell * 0.25);
    expect(peak).toBeLessThan(cell * 0.45);
    expect(drawn(after.s, 7010.31).x).toBe(at(4));
    expect(drawn(after.s, 7010.4).x).toBe(at(4));
    expect(drawn(after.o, 7010.2).x).toBe(at(10));
  });

  it("slides the rival over both tiles instead of jumping, with speed lines in the shover's colour", () => {
    const { after } = shoveNow(7020);
    const xs = [0, 0.04, 0.08, 0.14, 0.2, 0.25].map((t) => drawn(after.v, 7020.1 + t).x);
    expect(xs[0]).toBeCloseTo(at(5));
    for (let i = 1; i < xs.length; i++) {
      expect(xs[i]).toBeGreaterThan(xs[i - 1]);
      expect(xs[i] - xs[i - 1]).toBeLessThan(cell);
    }
    expect(xs[5]).toBe(at(7));
    const mid = drawn(after.v, 7020.25);
    const streaks = mid.lines.filter((l) => l.style === playerColor("s"));
    expect(streaks).toHaveLength(1);
    expect(streaks[0].from).toBeLessThan(mid.x);
    expect(mid.lines.some((l) => l.style === WHITE)).toBe(false);
    expect(drawn(after.v, 7020.7).lines.filter((l) => l.style === playerColor("s") || l.style === WHITE)).toEqual([]);
  });

  it("finds a rival who drowned by it: they slide as they were, and the splash is where they land", () => {
    const { after } = shoveNow(7030, "", true);
    const start = drawn(after.v, 7030.1);
    expect(start.x).toBeCloseTo(at(5));
    expect(overlay(7030.12).stars[0]?.style).toBe(playerColor("s"));
    const mid = drawn(after.v, 7030.2);
    expect(mid.x).toBeGreaterThan(at(6));
    expect(mid.lines.some((l) => l.style === playerColor("s"))).toBe(true);
    const splash = drawn({ ...after.v, data: { ...(after.v.data as object), respawn: config.respawnTicks - 4 } } as Entity, 7030.38);
    expect(splash.x).toBeNaN();
    const drops = splash.discs.filter((d) => d.style === playerColor("s"));
    expect(drops).toHaveLength(9);
    expect(drops.reduce((n, d) => n + d.x, 0) / 9).toBeCloseTo(at(7), 0);
  });

  it("keeps the white lines of a shockwave, without burst or lunge, also after a shoulder shove", () => {
    const { after } = shoveNow(7040);
    drawn(after.v, 7040.1);
    const calm = world(player("s", at(4), { shoveCd: 60 }), player("v", at(7), { shoved: 0 }), player("o", at(10)));
    const wave = world(player("s", at(4), { shoveCd: 59 }), player("v", at(8), { shoved: 6 }), player("o", at(10)));
    onSnapshot(after, calm, fxAt(7040.3));
    const fx = fxAt(7040.4);
    onSnapshot(calm, wave, fx);
    const v = drawn(wave.v, 7040.5);
    expect(v.x).toBe(at(8));
    expect(v.lines.filter((l) => l.style === WHITE)).toHaveLength(1);
    expect(v.lines.some((l) => l.style === playerColor("s"))).toBe(false);
    expect(overlay(7040.5).stars).toEqual([]);
    expect(drawn(wave.s, 7040.5).x).toBe(at(4));
    expect(fx.sfx.play).not.toHaveBeenCalled();
  });

  it("thuds once per shove, low, and louder for both players it is about", () => {
    const heard = (me: string, t: number) => {
      const calls = shoveNow(t, me).fx.sfx.play.mock.calls;
      expect(calls).toHaveLength(1);
      expect(calls[0][0]).toBe("hit");
      expect(calls[0][1].pitch).toBeLessThan(0.4);
      return calls[0][1].volume;
    };
    expect(heard("s", 7050)).toBe(1);
    expect(heard("v", 7060)).toBe(1);
    expect(heard("o", 7070)).toBeLessThan(0.6);
    expect(heard("", 7080)).toBeLessThan(0.6);
  });

  it("forgets a shove with a new round or when they leave", () => {
    const { after } = shoveNow(7090);
    drawn(after.v, 7090.1);
    onSnapshot(after, world(after.s, after.o), fxAt(7090.15));
    expect(overlay(7090.2).stars).toEqual([]);
    const again = shoveNow(7095);
    drawn(again.after.v, 7095.1);
    const fresh: Ents = { ...again.after, round: ent("round", "round", { phase: "play", round: 2, tiles: ".".repeat(config.cols * config.rows) }) };
    onSnapshot(again.after, fresh, fxAt(7095.15));
    expect(overlay(7095.2).stars).toEqual([]);
    expect(drawn(fresh.s, 7095.2).x).toBe(at(4));
  });

  describe("chevrons", () => {
    /** What the overlay draws after one frame with these players, the first of them being "m". The two arrows are the only stroked path from x = -7. */
    function chevrons(t: number, data: Record<string, unknown>, { me = "m", rivals = [] as Entity[], phase = "play", tiles = ".".repeat(config.cols * config.rows) } = {}) {
      const m = player("m", at(5), data);
      const next: Ents = { ...world(m, ...rivals), round: ent("round", "round", { phase, round: 1, tiles }) };
      onSnapshot(null, next, fxAt(t, me));
      for (const e of [...rivals, m]) drawn(e, t, me);
      return overlay(t, me).lines.filter((l) => l.from === -7);
    }

    it("shows the local player's only, dim while it recharges and white when ready", () => {
      const ready = chevrons(7100, {});
      expect(ready.map((l) => l.style)).toContain(WHITE);
      expect(ready.map((l) => l.style)).not.toContain(DIM);
      const wait = chevrons(7101, { shoveCd: 40 }).map((l) => l.style);
      expect(wait).toContain(DIM);
      expect(wait).not.toContain(WHITE);
      for (const l of ready) expect(l.x).toBeGreaterThan(at(5) + 14); // on the side they face, outside the body
      expect(chevrons(7102, {}, { me: "" })).toEqual([]);
      expect(chevrons(7103, {}, { me: "r", rivals: [player("r", at(9), { dead: true, respawn: 20 })] })).toEqual([]);
    });

    it("hides them for a ghost, in transit and in the results", () => {
      expect(chevrons(7110, { dead: true, respawn: 20 })).toEqual([]);
      expect(chevrons(7111, { dead: true, drowned: true, respawn: 20 })).toEqual([]);
      expect(chevrons(7112, { warp: 5 })).toEqual([]);
      expect(chevrons(7120, {}, { phase: "results" })).toEqual([]);
    });

    it("grows while a press would shove somebody", () => {
      const size = (t: number, rivals: Entity[], data = {}, tiles?: string) => chevrons(t, data, { rivals, ...(tiles ? { tiles } : {}) })[0].size;
      expect(size(7130, [])).toBe(1);
      expect(size(7131, [player("r", at(6))])).toBeGreaterThan(1.2);
      expect(size(7132, [player("r", at(4))])).toBe(1); // behind
      expect(size(7133, [player("r", at(6), { protect: 9 })])).toBe(1);
      expect(size(7134, [player("r", at(6))], { shoveCd: 9 })).toBe(1);
      const wall = [...".".repeat(config.cols * config.rows)];
      wall[5 * config.cols + 7] = "#";
      expect(size(7135, [player("r", at(6))], {}, wall.join(""))).toBe(1);
      expect(size(7136, [player("r", at(6)), ent("b", "bomb", { type: "normal" }, at(7), at(5))])).toBe(1);
    });

    it("pops once when the shove is ready again", () => {
      const a = world(player("m", at(5), { shoveCd: 1 })), b = world(player("m", at(5)));
      onSnapshot(a, b, fxAt(7140, "m"));
      const size = (t: number) => { drawn(b.m, t, "m"); return overlay(t, "m").lines.find((l) => l.from === -7)!.size; };
      expect(size(7140.05)).toBeGreaterThan(1.3);
      expect(size(7140.6)).toBe(1);
    });
  });
});

describe("hot potato", () => {
  const cell = config.cell, MAX = config.potatoFuseTicks, CREAM = "#fff4d6";
  const at = (c: number) => c * cell + cell / 2;
  const potato = (cx: number, more: Record<string, unknown> = {}, x = at(cx)) =>
    ent("p", "bomb", { type: POTATO_BOMB, owner: "", rootOwner: "", fuse: MAX, fuseMax: MAX, range: 2, cx, cy: 5, ...more }, x, at(5));
  const player = (id: string, cx: number) => ent(id, "player", { bombs: 1, fx: 1, fy: 0 }, at(cx), at(5));
  const world = (...list: Entity[]): Ents => Object.fromEntries([roundEnt(), ...list].map((e) => [e.id, e]));
  const fxAt = (time: number, me = "") => Object.assign(mockFx(time), { me });

  /** Records gradients, texts and every stroked arc, following translate. */
  function recCtx() {
    const arcs: { style: string; x: number; y: number; r: number; w: number; share: number }[] = [], stops: string[] = [], texts: string[] = [];
    let m = { x: 0, y: 0 }, arc: number[] | null = null, curves = 0;
    const shapes: number[] = [];
    const stack: (typeof m)[] = [];
    const ctx: any = new Proxy({ globalAlpha: 1 } as Record<string, unknown>, {
      get(t, prop) {
        if (prop === "globalAlpha") return t.globalAlpha;
        if (prop === "save") return () => { stack.push(m); };
        if (prop === "restore") return () => { m = stack.pop() ?? m; };
        if (prop === "translate") return (x: number, y: number) => { m = { x: m.x + x, y: m.y + y }; };
        if (prop === "beginPath") return () => { arc = null; curves = 0; };
        if (prop === "quadraticCurveTo") return () => { curves++; };
        if (prop === "arc") return (...a: number[]) => { arc = a; };
        if (prop === "stroke") return () => { if (arc) arcs.push({ style: String(t.strokeStyle), x: m.x + arc[0], y: m.y + arc[1], r: arc[2], w: Number(t.lineWidth), share: (arc[4] - arc[3]) / (Math.PI * 2) }); };
        if (prop === "fill") return () => { if (curves) shapes.push(curves); };
        if (prop === "fillText" || prop === "strokeText") return (s: string) => { texts.push(s); };
        if (prop === "measureText") return () => ({ width: 50 });
        if (prop === "createRadialGradient") return () => ({ addColorStop(_o: number, c: string) { stops.push(c); } });
        return () => undefined;
      },
    });
    return { ctx, arcs, stops, shapes, texts };
  }
  beforeEach(() => {
    vi.stubGlobal("document", { createElement: () => ({ width: 0, height: 0, getContext: () => recCtx().ctx }) });
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  function draw(e: Entity, time: number) {
    const c = recCtx();
    drawEntity(c.ctx, e, fxAt(time));
    return { ...c, ring: c.arcs[0] };
  }

  it("is a lumpy golden body, not a round dark bomb, and reddens as the fuse burns", () => {
    const fresh = draw(potato(5), 8000), late = draw(potato(5, { fuse: 5 }), 8010);
    expect(fresh.shapes).toEqual([10, 10]); // outline and skin
    expect(draw(potato(5, { type: "normal" }), 8020).shapes).toEqual([]);
    const flesh = (c: { stops: string[] }) => c.stops.filter((s) => s.startsWith("rgb(")).map((s) => s.match(/\d+/g)!.map(Number))[1];
    expect(flesh(fresh)[0]).toBeGreaterThan(200);
    expect(flesh(fresh)[1]).toBeGreaterThan(120);
    expect(flesh(late)[1]).toBeLessThan(90);
  });

  it("burns its ring down with the fuse, smoothly between snapshots and within its own cell", () => {
    const shares = [MAX, 50, 25, 1].map((fuse, i) => draw(potato(5, { fuse }), 8100 + 10 * i).ring);
    expect(shares[0].share).toBeCloseTo(1);
    expect(shares[1].share).toBeCloseTo(50 / MAX);
    expect(shares[2].share).toBeCloseTo(25 / MAX);
    expect(shares[3].share).toBeLessThan(0.02);
    for (const ring of shares) expect(ring.r + ring.w / 2).toBeLessThanOrEqual(21);
    draw(potato(5, { fuse: 30 }), 8150);
    expect(draw(potato(5, { fuse: 30 }), 8150 + 0.5 / config.tickHz).ring.share).toBeCloseTo(29.5 / MAX);
    expect(potatoFuse(30, MAX, 9).share).toBeCloseTo(29 / MAX); // it waits for the next snapshot
    expect(potatoFuse(0, MAX, 1)).toEqual({ secs: 0, share: 0, heat: 1 });
  });

  it("has a cream ring until somebody shoves it, then the last shover's", () => {
    expect(draw(potato(5), 8200).ring.style).toBe(CREAM);
    onSnapshot(null, world(player("s", 4), player("o", 9)), fxAt(8201));
    expect(playerColor("s")).not.toBe(playerColor("o"));
    for (const id of ["s", "o"]) expect(draw(potato(5, { rootOwner: id, shoves: 1 }), 8202).ring.style).toBe(playerColor(id));
  });

  it("throbs gently, faster in its last second, without a jump between the two", () => {
    const peaks = (from: number, to: number) => {
      let n = 0;
      for (let s = from; s > to; s -= 0.005) {
        const [a, b, c] = [s + 0.005, s, s - 0.005].map(potatoScale);
        if (b > a && b >= c) n++;
        expect(Math.abs(b - 1)).toBeLessThan(0.09);
        expect(Math.abs(b - a)).toBeLessThan(0.02);
      }
      return n;
    };
    expect(peaks(3, 1)).toBe(2);
    expect(peaks(1.005, 0.01)).toBe(3);
  });

  it("rolls from the old cell to the new one in a quarter of a second, whatever the renderer does meanwhile", () => {
    draw(potato(5), 8300);
    const there = { rootOwner: "s", shoves: 1 };
    const xs = [[0, 5], [0.03, 6.5], [0.07, 8], [0.13, 8], [0.2, 8], [0.25, 8], [0.4, 8]].map(([t, x]) => draw(potato(8, there, at(x)), 8300.05 + t).ring.x);
    expect(xs[0]).toBe(at(5));
    for (let i = 1; i < 6; i++) expect(xs[i]).toBeGreaterThan(xs[i - 1]);
    expect(xs[1] - xs[0]).toBeGreaterThan(xs[4] - xs[3]); // eases out
    expect(xs[5]).toBeCloseTo(at(8));
    expect(xs[6]).toBeCloseTo(at(8));
  });

  it("starts a second shove from where it is drawn", () => {
    draw(potato(5), 8400);
    draw(potato(8, { shoves: 1 }), 8400.05);
    const mid = draw(potato(8, { shoves: 1 }), 8400.12).ring.x;
    expect(mid).toBeGreaterThan(at(5));
    expect(mid).toBeLessThan(at(8));
    expect(draw(potato(5, { shoves: 2 }, at(8)), 8400.12).ring.x).toBeCloseTo(mid);
    expect(draw(potato(5, { shoves: 2 }), 8400.4).ring.x).toBeCloseTo(at(5));
  });

  it("lies still for who joins after a shove", () => {
    expect(draw(potato(8, { shoves: 3, rootOwner: "s" }), 8450).ring.x).toBe(at(8));
  });

  it("is not a bomb out of a player's slot, whoever the data names, and makes no click", () => {
    // With an owner filled in, only the type tells it from a slot bomb, which takes the labels off its owner's bar and fills it differently.
    const bar = (type: string, t: number) => {
      const a = player("a", 3), b = potato(8, { type, owner: "a" });
      onSnapshot(null, world(a, b), fxAt(t));
      drawEntity(recCtx().ctx, a, fxAt(t));
      const fills: string[] = [], { ctx } = recCtx();
      drawOverlay(new Proxy(ctx, { set(o, k, v) { if (k === "fillStyle") fills.push(String(v)); o[k] = v; return true; } }), fxAt(t));
      return fills;
    };
    expect(bar(POTATO_BOMB, 8500)).toEqual(bar(REACTOR_BOMB, 8500));
    expect(bar("normal", 8500)).not.toEqual(bar(REACTOR_BOMB, 8500));
    const fx = fxAt(8501); // a spectator: `me` is "", like the potato's owner
    onSnapshot(world(player("a", 3)), world(player("a", 3), potato(5)), fx);
    expect(fx.sfx.play.mock.calls.map(([n]: any[]) => n)).not.toContain("click");
  });

  it("pops softly when it appears and thuds when shoved, loudest for the shover, who lunges; no text either time", () => {
    const heard = (me: string, t: number) => {
      const s = player("s", 4), o = player("o", 12);
      const before = world(s, o), lies = world(s, o, potato(5)), shoved = world(s, o, potato(8, { rootOwner: "s", shoves: 1 }));
      const a = fxAt(t, me), b = fxAt(t + 0.1, me), c = fxAt(t + 0.2, me);
      onSnapshot(before, lies, a);
      onSnapshot(lies, shoved, b);
      onSnapshot(shoved, { ...shoved }, c);
      expect(c.sfx.play).not.toHaveBeenCalled();
      expect(a.particles.emit).toHaveBeenCalledTimes(1);
      const xs: number[] = []; // discs of the shover as they lunge
      for (const dt of [0.1, 0.2]) {
        const { ctx } = recCtx();
        drawEntity(new Proxy(ctx, { get: (o, k) => (k === "ellipse" ? (x: number) => { xs.push(x); } : o[k]) }), shoved.s, fxAt(t + 0.1 + dt, me));
      }
      expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(18); // the eyes alone are 10 px apart
      const body = recCtx();
      drawEntity(body.ctx, shoved.p, c);
      const over = recCtx(), bare = recCtx();
      drawOverlay(over.ctx, c);
      onSnapshot(null, before, c);
      drawOverlay(bare.ctx, c);
      expect(body.texts).toEqual([]);
      expect(over.texts).toEqual(bare.texts);
      expect(a.sfx.play.mock.calls).toEqual([["pickup", expect.objectContaining({ pitch: 0.5 })]]);
      expect(b.sfx.play.mock.calls).toEqual([["hit", expect.objectContaining({ pitch: 0.5 })]]);
      return { pop: a.sfx.play.mock.calls[0][1].volume, thud: b.sfx.play.mock.calls[0][1].volume };
    };
    expect(heard("s", 8600).thud).toBe(1);
    expect(heard("o", 8610).thud).toBeLessThan(0.6);
    expect(heard("", 8620).thud).toBeLessThan(0.6);
    expect(heard("s", 8630).pop).toBeLessThanOrEqual(0.5);
  });
});

describe("conveyor tiles", () => {
  const C = config.cell, COLS = config.cols, SIDE = config.conveyorTilePx, HZ = config.tickHz;
  const mid = (i: number) => ({ x: (i % COLS) * C + C / 2, y: Math.floor(i / COLS) * C + C / 2 });
  const RIGHT = { i: 5 * COLS + 5, dx: 1, dy: 0 }, DOWN = { i: 3 * COLS + 9, dx: 0, dy: 1 }, LEFT = { i: 9 * COLS + 9, dx: -1, dy: 0 }, UP = { i: 9 * COLS + 5, dx: 0, dy: -1 };
  const ALL = [RIGHT, DOWN, LEFT, UP];
  let now = 105000;
  beforeEach(() => {
    vi.stubGlobal("document", { createElement: () => ({ width: 0, height: 0, getContext: () => recCtx().ctx }) });
    now += 100;
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  /** Records pictures cut from a larger one (`from`: where the cut starts), other pictures, every disc and washes, with place, turn and opacity. */
  function recCtx() {
    const cuts: { x: number; y: number; w: number; h: number; turn: number; from: number }[] = [];
    const images: { x: number; y: number; w: number; turn: number }[] = [], discs: { x: number; y: number; r: number }[] = [], washes: { x: number; y: number; w: number; style: string }[] = [];
    let m = { x: 0, y: 0, turn: 0 };
    const stack: (typeof m)[] = [];
    const ctx: any = new Proxy({ globalAlpha: 1 } as Record<string, unknown>, {
      get(t, prop) {
        if (prop === "save") return () => { stack.push(m); };
        if (prop === "restore") return () => { m = stack.pop() ?? m; };
        if (prop === "translate") return (x: number, y: number) => { m = { ...m, x: m.x + x, y: m.y + y }; };
        if (prop === "rotate") return (a: number) => { m = { ...m, turn: m.turn + a }; };
        if (prop === "drawImage") return (_i: unknown, ...a: number[]) => {
          if (a.length === 8) cuts.push({ x: m.x, y: m.y, w: a[6], h: a[7], turn: m.turn, from: a[0] });
          else images.push({ x: m.x, y: m.y, w: a[2], turn: m.turn });
        };
        if (prop === "arc") return (x: number, y: number, r: number) => { discs.push({ x: m.x + x, y: m.y + y, r }); };
        if (prop === "fillRect") return (x: number, y: number, w: number) => { washes.push({ x: m.x + x, y: m.y + y, w, style: String(t.fillStyle) }); };
        if (prop === "measureText") return () => ({ width: 50 });
        if (prop === "createRadialGradient" || prop === "createLinearGradient") return () => ({ addColorStop() {} });
        return prop in t ? t[prop as string] : () => undefined;
      },
    });
    return { ctx, cuts, images, discs, washes };
  }
  const round = (belts: unknown, more: Record<string, unknown> = {}): Entity => {
    const e = roundEnt();
    Object.assign(e.data as object, { ticksLeft: 2000, ...(belts === undefined ? {} : { belts }), ...more });
    return e;
  };
  const floor = (time: number) => {
    const c = recCtx();
    drawBackground(c.ctx, mockFx(time));
    return c;
  };
  const draw = (e: Entity, time: number, me = "") => {
    const c = recCtx(), fx = Object.assign(mockFx(time), { me });
    drawEntity(c.ctx, e, fx);
    return { ...c, fx };
  };
  const bomb = (type: string, x: number, y: number, d: Record<string, unknown> = {}) =>
    ent("b", "bomb", { type, owner: "a", rootOwner: "a", fuse: 40, fuseMax: 45, cx: Math.floor(x / C), cy: Math.floor(y / C), ...d }, x, y);

  it("draws one tile per belt, in the middle of its cell, 32 px wide and turned the way it carries", () => {
    expect(SIDE).toBe(32);
    onSnapshot(null, { round: round(ALL) }, mockFx(now));
    const { cuts, images } = floor(now);
    const turns = [0, Math.PI / 2, Math.PI, -Math.PI / 2];
    expect(cuts.map(({ x, y, w, h, turn }) => ({ x, y, w, h, turn }))).toEqual(ALL.map((b, k) => ({ ...mid(b.i), w: SIDE, h: SIDE, turn: turns[k] })));
    expect(images.filter((q) => q.w === SIDE).map(({ x, y, turn }) => ({ x, y, turn }))).toEqual(ALL.map((b, k) => ({ ...mid(b.i), turn: turns[k] }))); // the frame
  });

  it("draws nothing on the floor of a round without them", () => {
    for (const belts of [[], undefined, null]) {
      onSnapshot(null, { round: round(belts) }, mockFx(now));
      expect(floor(now).cuts).toEqual([]);
    }
    onSnapshot(null, { round: round(ALL.slice(0, 1)) }, mockFx(now + 1)); // the others sank with their ring
    expect(floor(now + 1).cuts).toHaveLength(1);
  });

  it("scrolls the arrow way without a jump, slowly enough for 30 frames a second", () => {
    onSnapshot(null, { round: round([RIGHT]) }, mockFx(now));
    const pitch = SIDE / 2, froms = Array.from({ length: 61 }, (_, k) => floor(now + k / 60).cuts[0].from / 2); // the sprites are twice as large
    let wraps = 0, gone = 0;
    for (let k = 1; k < froms.length; k++) {
      let on = froms[k - 1] - froms[k]; // the cut moves back: what it shows moves ahead
      if (on < 0) { on += pitch; wraps++; }
      expect(on).toBeGreaterThan(0.4);
      expect(on).toBeLessThan(pitch / 4); // twice that a frame, at 30, is still clearly ahead
      gone += on;
    }
    for (const f of froms) { expect(f).toBeGreaterThanOrEqual(0); expect(f).toBeLessThanOrEqual(pitch); } // inside the strip, which is one pitch longer
    expect(wraps).toBeGreaterThanOrEqual(2);
    expect(gone).toBeGreaterThan(C); // in a second
    expect(gone).toBeLessThanOrEqual((C * HZ) / config.conveyorTileTicks + 1e-6); // never faster than it carries
  });

  it("belongs to the floor: players and bombs draw none of it, so it lies under them", () => {
    onSnapshot(null, { round: round(ALL) }, mockFx(now));
    expect(floor(now).cuts).toHaveLength(4);
    const { x, y } = mid(RIGHT.i);
    for (const e of [ent("a", "player", { bombs: 1 }, x, y), bomb("normal", x, y), bomb(HEAVY_BOMB, x, y)]) expect(draw(e, now).cuts).toEqual([]);
  });

  it("shows the warning of its ring: cracks at first, then the glow, too", () => {
    const edge = { i: COLS + 5, dx: 1, dy: 0 }, warm = "#ff5a1f";
    const seen = (sinkIn: number, time: number) => {
      onSnapshot(null, { round: round([edge, RIGHT], { sunk: 0, sinkIn }) }, mockFx(time));
      const c = floor(time), at = mid(edge.i), core = mid(RIGHT.i);
      const on = (p: { x: number; y: number }) => c.images.filter((q) => q.x === p.x && q.y === p.y && q.w === C).length;
      return { cracks: on(at), core: on(core), glow: c.washes.filter((q) => q.style === warm && q.w === SIDE).length };
    };
    expect(seen(400, now)).toEqual({ cracks: 1, core: 0, glow: 0 });
    expect(seen(10, now + 1)).toEqual({ cracks: 1, core: 0, glow: 1 });
  });

  it("draws a riding bomb of any type where it is, across the border of its cell, with all that belongs to it", () => {
    const { x, y } = mid(RIGHT.i);
    onSnapshot(null, { round: round(ALL) }, mockFx(now));
    for (const type of ["normal", HEAVY_BOMB, REVENGE_BOMB, POTATO_BOMB]) {
      now += 10;
      const shape = (off: number, k: number) => draw(bomb(type, x + off, y, type === POTATO_BOMB ? { owner: "", rootOwner: "" } : {}), now + (k + 1) * 1e-6).discs.map((d) => ({ x: d.x - off, y: d.y }));
      const still = shape(0, 0);
      expect(still.length).toBeGreaterThan(0);
      for (const [k, off] of [5, 15, 21, 30, 40].entries()) shape(off, k + 1).forEach((d, j) => {
        expect(Math.abs(d.x - still[j].x)).toBeLessThan(1); // the spark flickers
        expect(Math.abs(d.y - still[j].y)).toBeLessThan(1);
      });
    }
  });

  it("does not take a ride for a shove, a drop or a warp", () => {
    const { x, y } = mid(RIGHT.i), step = C / config.conveyorTileTicks;
    const player = (px: number) => ent("a", "player", { bombs: 0, fx: 1, fy: 0, warp: 0, warpCd: 0, shoved: 0, shoveCd: 0 }, px, y);
    for (const type of ["normal", HEAVY_BOMB, POTATO_BOMB]) {
      now += 10;
      let prev: Ents | null = null;
      for (let k = 0; k <= 8; k++) {
        const time = now + k / HZ, px = Math.min(x + C, x + k * step);
        const next: Ents = { round: round(ALL), a: player(px), b: bomb(type, px, y, { fuse: 40 - k, shoves: 0 }) };
        const fx = Object.assign(mockFx(time), { me: "a" });
        onSnapshot(prev, next, fx);
        if (prev) expect([fx.sfx.play.mock.calls, fx.particles.emit.mock.calls]).toEqual([[], []]);
        for (const id of ["a", "b"]) {
          const c = draw(next[id], time, "a");
          expect(c.fx.particles.emit).not.toHaveBeenCalled();
          expect(c.discs.some((d) => Math.abs(d.x - px) < 1e-6)).toBe(true); // no lunge, slide or roll
        }
        prev = next;
      }
    }
  });

  it("lets a hot potato shoved onto a tile roll there and then ride on, without a jump", () => {
    const { x, y } = mid(RIGHT.i), from = x - 3 * C, step = C / config.conveyorTileTicks;
    const at = (time: number, px: number, d: Record<string, unknown>) => draw(bomb(POTATO_BOMB, px, y, { owner: "", cx: Math.floor(x / C), ...d }), time).discs.find((c) => c.r === 18.8)!.x; // its fuse ring, not a puff
    onSnapshot(null, { round: round(ALL) }, mockFx(now));
    let was = at(now, from, { shoves: 0, fuse: 40, cx: Math.floor(from / C) });
    for (let f = 1; f <= 40; f++) {
      const tick = Math.floor(f / 4), part = (f % 4) / 4; // 60 frames a second, 15 snapshots
      const px = tick === 0 ? from + (x - from) * part : Math.min(x + C, x + (tick - 1 + part) * step);
      const seen = at(now + f / 60, px, { shoves: 1, fuse: 39 - tick, cx: Math.floor((px < x ? x : px) / C) });
      expect(seen).toBeGreaterThanOrEqual(was - 1e-6);
      expect(seen - was).toBeLessThan(20);
      was = seen;
    }
    expect(was).toBeCloseTo(x + C);
  });

  it("sends the shover of a riding hot potato straight at it, not aside", () => {
    const { x, y } = mid(DOWN.i);
    const s = ent("s", "player", { bombs: 1, fx: 1, fy: 0 }, x - C, y);
    const before = { round: round(ALL), s, b: bomb(POTATO_BOMB, x, y + 12, { owner: "", shoves: 0 }) };
    const after = { round: round(ALL), s, b: bomb(POTATO_BOMB, x + 3 * C, y, { owner: "", rootOwner: "s", shoves: 1 }) };
    onSnapshot(null, before, mockFx(now));
    onSnapshot(before, after, Object.assign(mockFx(now + 0.1), { me: "s" }));
    const [rest, out] = [0.1, 0.23].map((t) => draw(s, now + t, "s").discs[0]);
    expect(out.x - rest.x).toBeGreaterThan(5);
    expect(out.y).toBeCloseTo(rest.y);
  });

  it("flashes the full bar of an owner whose bomb crossed to the next cell in the tick it went off", () => {
    const { x, y } = mid(RIGHT.i);
    const lit = (blastAt: number, t: number) => {
      const a = ent("a", "player", { bombs: 0, extraIn: 0, saved: 0 }, 100, 100), b = bomb("normal", x + 18, y);
      const full = { ...a, data: { bombs: 1, extraIn: 0, saved: 0 } } as unknown as Entity;
      const blast = ent("x", "blast", { owner: "a", cx: blastAt % COLS, cy: Math.floor(blastAt / COLS), up: 0, down: 0, left: 0, right: 0, ticksLeft: 5 }, mid(blastAt).x, mid(blastAt).y);
      const next = { round: round(ALL), a: full, x: blast };
      onSnapshot({ round: round(ALL), a, b }, next, mockFx(t));
      const c = recCtx(), fills: string[] = [];
      drawEntity(c.ctx, full, mockFx(t + 0.01));
      drawOverlay(new Proxy(c.ctx, { set(o, k, v) { if (k === "fillStyle") fills.push(String(v)); o[k] = v; return true; } }), mockFx(t + 0.01));
      return fills.filter((f) => f === "#ffffff").length;
    };
    const elsewhere = lit(UP.i, now);
    expect(lit(RIGHT.i, now + 10)).toBeGreaterThan(elsewhere);
    expect(lit(RIGHT.i + 1, now + 20)).toBeGreaterThan(elsewhere);
  });
});
