import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Camera } from "@tcg/kit";
import { createWorld, joinPlayer, runTick, type Entity } from "@tcg/shared";
import { bombSlot, chargeShare, closeUpFor, drawBackground, drawEntity, drawOverlay, GOAL_TEXT, heavyRing, hudLayout, nameStyle, onSnapshot, placeText, playerColor, reactorCharge, reactorReach, spectateTarget, spillRing, spillScale, statusLine, type Box, type Obstacle } from "./assets.js";
import { config } from "./config.js";
import { CRATER, HEAVY_BOMB, REACTOR_BOMB, REACTOR_CX, REACTOR_CY, REACTOR_ID, REVENGE_BOMB, ringOf, rules, SHIELD_PICKUP, SPEED_PICKUP, SPILL_BOMB, WATER } from "./rules.js";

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

  it("puts a bubble around a living carrier only, outside the leader's ring, and lifts the bomb icon and name over it", () => {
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

const ICON_R = 6.5; // the radius of the bomb icon above the head and of its recharge ring

describe("bomb icon", () => {
  const T = config.extraBombTicks;
  const ORANGE = "#ff9a1f", WHITE = "#f4f7ff", DARK = "#0b0e14", DIM = "#8b94a8";
  type Arc = { op: string; style: string; x: number; y: number; r: number; w: number; alpha: number; from: number; share: number };

  beforeEach(() => { vi.stubGlobal("document", { createElement: () => ({ width: 0, height: 0, getContext: () => recorder().ctx }) }); });
  afterEach(() => { vi.unstubAllGlobals(); });

  /** Records every arc painted with a plain colour. */
  function recorder() {
    const arcs: Arc[] = [];
    let last = { x: 0, y: 0, r: 0, from: 0, share: 0 };
    const add = (op: string, style: unknown, w: number, alpha: unknown) => { if (last.r) arcs.push({ op, style: String(style), w, alpha: Number(alpha), ...last }); };
    const ctx: any = new Proxy({ globalAlpha: 1 } as Record<string, unknown>, {
      get(t, prop) {
        if (prop === "beginPath") return () => { last = { x: 0, y: 0, r: 0, from: 0, share: 0 }; };
        if (prop === "arc") return (x: number, y: number, r: number, from: number, to: number) => { last = { x, y, r, from, share: (to - from) / (Math.PI * 2) }; };
        if (prop === "fill") return () => add("fill", t.fillStyle, 0, t.globalAlpha);
        if (prop === "stroke") return () => add("stroke", t.strokeStyle, Number(t.lineWidth), t.globalAlpha);
        if (prop === "createRadialGradient") return () => ({ addColorStop() {} });
        if (prop === "globalAlpha") return t.globalAlpha;
        return () => undefined;
      },
    });
    return { ctx, arcs };
  }
  const bomb = (id: string, owner: string, type = "normal") => ent(id, "bomb", { owner, type }, 380, 380);
  /** What player "a" wears above the head after a snapshot with these data and bombs. */
  function icon(data: Record<string, unknown>, bombs: Entity[] = []): Arc[] {
    const a = ent("a", "player", data);
    onSnapshot(null, { round: roundEnt(), a, ...Object.fromEntries(bombs.map((b) => [b.id, b])) }, mockFx(900));
    const c = recorder();
    drawEntity(c.ctx, a, mockFx(900));
    return c.arcs.filter((k) => k.y < a.y - a.r - 3);
  }
  const READY = { bombs: 1, extraIn: 0 };
  const charging = (extraIn: number) => ({ bombs: 0, extraIn });
  const STATES: Array<[string, Record<string, unknown>, Entity[]]> = [
    ["ready", READY, []], ["out", READY, [bomb("b1", "a")]],
    ["charging, 0 %", charging(T), []], ["charging, 75 %", charging(T / 4), []],
  ];

  it("is ready, out or charging", () => {
    expect(bombSlot(1, false, 0).state).toBe("ready");
    expect(bombSlot(1, true, 0).state).toBe("out");
    for (const [left, share] of [[T, 0], [T * 0.75, 0.25], [T / 4, 0.75], [1, 1 - 1 / T]]) {
      const slot = bombSlot(0, false, left);
      expect(slot.state).toBe("charging");
      expect(slot.share).toBeCloseTo(share);
    }
    expect(bombSlot(0, false, 2 * T).share).toBe(0);
  });

  it("is exactly one icon, centred over the head at the same place in every state", () => {
    const places = STATES.map(([name, data, bombs]) => {
      const arcs = icon(data, bombs), body = arcs.filter((k) => k.r === ICON_R);
      expect(body.length, name).toBeGreaterThan(0);
      for (const k of arcs) {
        expect(Math.abs(k.x - 100) + k.r, name).toBeLessThan(9); // nothing beside it, only the spark sticks out a little
        expect(k.y + k.r + k.w / 2, name).toBeLessThanOrEqual(100 - 14 - 3 + 1e-6); // clear of the head
      }
      const at = new Set(body.map((k) => `${k.x},${k.y}`));
      expect(at.size, name).toBe(1);
      expect(body[0].x, name).toBe(100);
      return [...at][0];
    });
    expect(new Set(places).size).toBe(1);
  });

  it("shows a solid dark bomb with a lit fuse when ready", () => {
    const arcs = icon(READY);
    expect(arcs.every((k) => k.alpha === 1)).toBe(true);
    expect(arcs).toContainEqual(expect.objectContaining({ op: "fill", style: DARK, r: ICON_R }));
    expect(arcs).toContainEqual(expect.objectContaining({ op: "stroke", style: WHITE, r: ICON_R, share: 1 }));
    expect(arcs.filter((k) => k.op === "fill" && k.style === ORANGE)).toHaveLength(1);
  });

  it("shows only a faint outline while the bomb lies on the field, also when a knockout filled the slot meanwhile", () => {
    expect(icon(READY, [bomb("b1", "a")])).toEqual([expect.objectContaining({ op: "stroke", style: WHITE, r: ICON_R, alpha: 0.5, share: 1 })]);
  });

  it("stays ready for the bombs of others and for the owner's revenge and spilled bombs", () => {
    const ready = icon(READY);
    expect(icon(READY, [bomb("b1", "z"), bomb("b2", "a", REVENGE_BOMB), bomb("b3", "a", SPILL_BOMB)])).toEqual(ready);
  });

  it("fills an orange arc clockwise from the top around a dim bomb without a fuse", () => {
    const arc = (left: number) => icon(charging(left)).filter((k) => k.style === ORANGE);
    expect(arc(T)).toEqual([]);
    for (const [left, share] of [[T * 0.75, 0.25], [T / 4, 0.75]]) {
      const [k, ...more] = arc(left);
      expect(more).toEqual([]);
      expect(k).toMatchObject({ op: "stroke", r: ICON_R, alpha: 1 });
      expect(k.w).toBeGreaterThan(2.5);
      expect(k.from).toBeCloseTo(-Math.PI / 2);
      expect(k.share).toBeCloseTo(share);
      const rest = icon(charging(left)).filter((q) => q.style !== ORANGE);
      expect(rest.every((q) => q.alpha <= (q.style === DARK ? 0.8 : 0.6))).toBe(true); // only the dark backing is stronger
      expect(rest).toContainEqual(expect.objectContaining({ op: "stroke", style: WHITE, r: ICON_R, share: 1 })); // the track
      expect(rest).toContainEqual(expect.objectContaining({ op: "fill", style: DIM }));
    }
  });

  it("never flashes ready right after the blast, while the drawn player lags behind the snapshots", () => {
    icon(charging(T - 1)); // the last snapshot: the bomb is gone and the slot empty
    const c = recorder();
    drawEntity(c.ctx, ent("a", "player", READY), mockFx(900.05));
    expect(c.arcs.filter((k) => k.y < 80 && k.op === "fill" && k.style === ORANGE)).toEqual([]);
  });

  it("is not there on a ghost", () => {
    for (const [name, data, bombs] of STATES) {
      expect(icon({ ...data, dead: true, respawn: 40 }, bombs).filter((k) => k.r === ICON_R || k.style === ORANGE || k.style === DIM), name).toEqual([]);
    }
  });

  it("lifts the name above the icon, and higher over the leader ring", () => {
    const dy = (data: Record<string, unknown>) => nameStyle(ent("a", "player", data), "a", mockFx(1)).dy ?? 0;
    expect(dy({})).toBeLessThan(-2 * ICON_R);
    expect(dy({ lead: true })).toBeLessThan(dy({}) - 8);
    expect(dy({ crown: 75 })).toBe(dy({})); // the crown is gone, so is its room
    expect(dy({ dead: true })).toBeGreaterThan(dy({})); // a ghost has no bomb icon
    expect(-6 + dy({ dead: true })).toBeLessThan(-9); // but the name stays clear of its head
  });

});

describe("crates", () => {
  const LIT = "#ff9a4d";
  /** Records texts and stroked circles and arcs. */
  function recCtx() {
    const texts: string[] = [], rings: { x: number; y: number; r: number; from: number; to: number; w: number; style: string }[] = [];
    let at = { x: 0, y: 0 }, arc = { x: 0, y: 0, r: 0, from: 0, to: 0 };
    const ctx: any = new Proxy({ globalAlpha: 1 } as Record<string, unknown>, {
      get(t, prop) {
        if (prop === "globalAlpha") return t.globalAlpha;
        if (prop === "translate") return (x: number, y: number) => { at = { x, y }; };
        if (prop === "restore") return () => { at = { x: 0, y: 0 }; };
        if (prop === "beginPath") return () => { arc = { x: 0, y: 0, r: 0, from: 0, to: 0 }; };
        if (prop === "arc") return (x: number, y: number, r: number, from: number, to: number) => { arc = { x: at.x + x, y: at.y + y, r, from, to }; };
        if (prop === "stroke") return () => { if (arc.r) rings.push({ ...arc, w: Number(t.lineWidth), style: String(t.strokeStyle) }); };
        if (prop === "fillText") return (s: string) => { texts.push(s); };
        if (prop === "measureText") return () => ({ width: 50 });
        if (prop === "createRadialGradient") return () => ({ addColorStop() {} });
        return () => undefined;
      },
    });
    return { ctx, texts, rings };
  }
  beforeEach(() => { vi.stubGlobal("document", { createElement: () => ({ width: 0, height: 0, getContext: () => recCtx().ctx }) }); });
  afterEach(() => { vi.unstubAllGlobals(); });

  const player = (data: Record<string, unknown>) => ent("a", "player", { bombs: 1, extraIn: 0, ...data });
  const bomb = (id = "b1") => ent(id, "bomb", { owner: "a", type: "normal", fuse: 20, fuseMax: 45 }, 380, 380);
  function draw(data: Record<string, unknown>, time = 50000) {
    const a = player(data);
    onSnapshot(null, { round: roundEnt(), a }, mockFx(time));
    const c = recCtx();
    drawEntity(c.ctx, a, mockFx(time));
    return c;
  }

  const SEG = "#ff6a3d", SEG_R = 10.5;
  it("lights one of five separate segments per crate since the last refund, clockwise from the top; none at 0 or on a ghost", () => {
    const segments = (c: ReturnType<typeof recCtx>) => c.rings.filter((r) => r.r === SEG_R);
    const count = (data: Record<string, unknown>) => {
      const all = segments(draw(data));
      return [all.filter((r) => r.style === SEG).length, all.length];
    };
    expect([0, 3, 5, 6, 9].map((crates) => count({ crates }))).toEqual([[0, 0], [3, 5], [0, 0], [1, 5], [4, 5]]);
    expect(count({})).toEqual([0, 0]);
    expect(count({ crates: 3, dead: true })).toEqual([0, 0]);
    const all = segments(draw({ crates: 3 }));
    expect(all.map((r) => r.style === SEG)).toEqual([true, true, true, false, false]);
    expect(all[0].from).toBeGreaterThan(-Math.PI / 2);
    expect(all[0].from).toBeLessThan(-Math.PI / 2 + 0.3);
    all.forEach((r, i) => {
      const next = i < 4 ? all[i + 1].from : all[0].from + 2 * Math.PI;
      expect((next - r.to) * SEG_R).toBeGreaterThan(2.5); // px of a break
      expect(r.to - r.from).toBeGreaterThan(0.8);
    });
    // From the last snapshot, as the icon: the drawn player lags behind.
    const late = recCtx();
    onSnapshot(null, { round: roundEnt(), a: player({ crates: 2 }) }, mockFx(50000));
    drawEntity(late.ctx, player({ crates: 1 }), mockFx(50000));
    expect(segments(late).filter((r) => r.style === SEG)).toHaveLength(2);
  });

  it("puts the segments around the icon, apart from its recharge arc and clear of every ring, and the name on top", () => {
    for (const more of [{}, { shield: true }, { lead: true }, { lead: true, shield: true }, { boost: 60 }, { charge: 9 }, { protect: 20 }, { bombs: 0, extraIn: 30 }]) {
      const where = JSON.stringify(more), { rings } = draw({ crates: 3, ...more });
      const seg = rings.find((r) => r.r === SEG_R)!, reach = SEG_R + seg.w / 2;
      expect(seg.x, where).toBe(100);
      for (const r of rings) {
        if (r.y === 100 && r.w !== 9) expect(100 - seg.y - reach, where).toBeGreaterThanOrEqual(r.r + r.w / 2 - 1); // around the body; not the wide faint glow of the leader
        if (r.y === seg.y && r.r < 7) expect(SEG_R - seg.w / 2 - r.r - r.w / 2, where).toBeGreaterThan(1); // the icon's own
      }
      const styled = (crates: number) => { draw({ crates, ...more }); return nameStyle(player({ crates, ...more }), "a", mockFx(50000)); };
      // Far from the top edge: the name rests on the segments, a few px higher than on the bare icon.
      const low = (crates: number) => {
        const a = { ...player({ crates, ...more }), y: 300 } as Entity, fx = mockFx(50100 + crates);
        onSnapshot(null, { round: roundEnt(), a }, fx);
        const c = recCtx();
        drawEntity(c.ctx, a, fx);
        const { dy, size } = nameStyle(a, "a", fx);
        return { bottom: 300 - 14 - 6 + dy! + size! * 0.35, icon: c.rings.find((r) => r.r === SEG_R)?.y ?? 0 };
      };
      expect(styled(3).alpha, where).toBe(1);
      const with3 = low(3), with0 = low(0);
      expect(with3.bottom, where).toBeLessThanOrEqual(with3.icon - reach);
      expect(with0.bottom - with3.bottom, where).toBeGreaterThan(0);
      expect(with0.bottom - with3.bottom, where).toBeLessThan(10);
    }
  });

  it("keeps the name of a top-row player inside the arena, with a shield and crates too", () => {
    let time = 50500;
    for (const zoom of [1, 0.64]) for (const more of [{}, { shield: true }, { lead: true }, { lead: true, shield: true }, { shield: true, bombs: 0, extraIn: 30 }]) for (const crates of [0, 3]) {
      const where = JSON.stringify({ zoom, crates, ...more });
      const a = { ...player({ crates, ...more }), y: 1.5 * config.cell, r: config.playerR } as Entity, fx = mockFx(time += 10);
      fx.camera.zoom = zoom;
      onSnapshot(null, { round: roundEnt(), a }, fx);
      drawEntity(recCtx().ctx, a, fx);
      const st = nameStyle(a, "Adelaide", fx), px = Math.max(st.size!, 12 / zoom), line = a.y - a.r - 6 + st.dy!;
      expect(st.alpha, where).toBe(1);
      expect(line - px * 0.95, where).toBeGreaterThanOrEqual(-0.001); // with its outline
      expect(line + px * 0.35, where).toBeLessThan(a.y - a.r); // nor over the face
    }
  });

  let now = 51000;
  /** Player "a" goes from one state to the next. */
  function step(from: Record<string, unknown>, to: Record<string, unknown>, o: { me?: string; prev?: Ents; next?: Ents; round?: number } = {}) {
    now += 10;
    onSnapshot({ round: ent("round", "round", { phase: "results", round: 0 }) }, { round: roundEnt() }, mockFx(now)); // clears the text
    const fx = Object.assign(mockFx(now), { me: o.me ?? "a" });
    const round = roundEnt(), a = player(to);
    Object.assign(round.data as object, { round: o.round ?? 1 });
    onSnapshot({ round: roundEnt(), a: player(from), ...o.prev }, { round, a, ...o.next }, fx);
    const rings = (after: number) => {
      const f = Object.assign(mockFx(now + after), { me: fx.me });
      drawEntity(recCtx().ctx, a, f);
      const c = recCtx();
      drawOverlay(c.ctx, f);
      return { rings: c.rings.filter((r) => r.style === LIT), texts: c.texts.filter((s) => /BOMB|CRATES/.test(s)) };
    };
    const first = rings(0.05), late = rings(0.3), over = rings(0.45);
    return {
      texts: first.texts, pop: first.rings, late: late.rings, over: over.rings,
      bursts: fx.particles.emit.mock.calls.map(([p]: any[]) => p).filter((p: any) => p.color === LIT),
      sounds: fx.sfx.play.mock.calls.map(([n]: any[]) => n),
    };
  }
  const EMPTY = { bombs: 0, extraIn: 50 };

  it("says 5 CRATES: BOMB! in place of BOMB READY, with one sound and a short pop at the icon", () => {
    const cases: Array<[string, ReturnType<typeof step>]> = [
      ["recharging", step({ ...EMPTY, crates: 4 }, { crates: 5 })],
      ["its own blast in the same snapshot: the slot looks full throughout", step({ crates: 3 }, { crates: 6 }, { prev: { b1: bomb() } })],
    ];
    for (const [name, r] of cases) {
      expect(r.texts, name).toEqual(["5 CRATES: BOMB!"]);
      expect(r.sounds, name).toEqual(["powerup"]);
      expect(r.bursts, name).toHaveLength(1);
      expect(r.pop, name).toHaveLength(1);
      expect(r.pop[0].x, name).toBe(100);
      expect(r.pop[0].y, name).toBeCloseTo(r.bursts[0].y);
      expect(r.pop[0].y, name).toBeLessThan(100 - 14 - 3);
      expect(r.late[0].r, name).toBeGreaterThan(r.pop[0].r + 5);
      expect(r.over, name).toEqual([]);
    }
    expect(step({ ...EMPTY, crates: 3 }, { crates: 4 }).texts).toEqual(["BOMB READY"]); // recharged in the usual way
  });

  it("shows the pop to every viewer, the text and the sound to the player only", () => {
    const r = step({ ...EMPTY, crates: 4 }, { crates: 5 }, { me: "" });
    expect(r.pop).toHaveLength(1);
    expect(r.bursts).toHaveLength(1);
    expect(r.texts).toEqual([]);
    expect(r.sounds).toEqual([]);
  });

  it("leaves the text to a knockout in the same snapshot", () => {
    const r = step({ ...EMPTY, crates: 4 }, { crates: 5, ko: 1 }); // banked at once
    expect(r.texts).toEqual([]);
    expect(r.pop).toHaveLength(1);
  });

  it("does nothing where nothing was refunded: a full slot, a bomb still on the field, a new round", () => {
    const b1 = bomb();
    for (const [name, r] of [
      ["full", step({ crates: 4 }, { crates: 5 })],
      ["on the field", step({ crates: 4 }, { crates: 5 }, { prev: { b1 }, next: { b1 } })],
      ["not the 5th", step({ ...EMPTY, crates: 1 }, { ...EMPTY, crates: 3 })],
      ["reset", step({ ...EMPTY, crates: 7 }, { crates: 0 }, { round: 2 })],
      ["another round", step({ ...EMPTY, crates: 0 }, { crates: 5 }, { round: 2 })],
    ] as const) {
      expect([r.texts, r.pop, r.bursts, r.sounds], name).toEqual([[], [], [], []]);
    }
  });
});

describe("crate shards", () => {
  const LIT = "#ff9a4d";
  type At = { x: number; y: number };
  /** Where the overlay draws shards, and the circles it strokes. */
  function overlay(time: number) {
    const shards: At[] = [], rings: At[] = [];
    let at = { x: 0, y: 0 };
    const ctx: any = new Proxy({} as Record<string, unknown>, {
      get(t, prop) {
        if (prop === "translate") return (x: number, y: number) => { at = { x, y }; };
        if (prop === "fillRect") return (_x: number, _y: number, w: number, h: number) => { if (t.fillStyle === LIT && w === h) shards.push(at); };
        if (prop === "arc") return (x: number, y: number) => { if (t.strokeStyle === "#ffe3c2") rings.push({ x, y }); };
        if (prop === "measureText") return () => ({ width: 50 });
        return () => undefined;
      },
    });
    drawOverlay(ctx, mockFx(time));
    return { shards, rings };
  }

  const CELL = { x: 7 * config.cell + config.cell / 2, y: 5 * config.cell + config.cell / 2 };
  const CELL_I = 5 * config.cols + 7;
  const ICON_Y = 14 + 3 + 12.3; // above the player's middle, with crate segments
  const round = (bricks: number[], n = 1): Entity => {
    const tiles = [...".".repeat(config.cols * config.rows)];
    for (const i of bricks) tiles[i] = "b";
    return ent("round", "round", { phase: "play", round: n, tiles: tiles.join("") });
  };
  const player = (id: string, crates: number, more: Record<string, unknown> = {}, x = 100, y = 420) => ent(id, "player", { bombs: 1, extraIn: 0, crates, ...more }, x, y);
  const blast = (owner: string, cy = 5, more: Record<string, unknown> = {}) => ent(`x-${owner}-${cy}`, "blast", { owner, ticksLeft: 6, cx: 5, cy, up: 0, down: 0, left: 0, right: 2, ...more });
  const mean = (l: At[]) => ({ x: l.reduce((s, p) => s + p.x, 0) / l.length, y: l.reduce((s, p) => s + p.y, 0) / l.length });
  const far = (l: At[], to: At) => Math.max(...l.map((p) => Math.hypot(p.x - to.x, p.y - to.y)));

  let now = 70000;
  /** The crate at CELL breaks. Everything about the snapshots can be replaced. */
  function breakCrate(o: { prev?: Ents; next?: Ents } = {}): number {
    now += 10;
    onSnapshot(null, { round: round([CELL_I]) }, mockFx(now)); // nothing left over
    onSnapshot({ round: round([CELL_I]), a: player("a", 0), ...o.prev }, { round: round([]), a: player("a", 1), x: blast("a"), ...o.next }, mockFx(now));
    return now;
  }

  it("fly from the crate's cell to the icon of the player who broke it, light it up and are gone", () => {
    const t = breakCrate(), icon = { x: 100, y: 420 - ICON_Y };
    const first = overlay(t).shards;
    expect(first).toHaveLength(4);
    expect(far(first, CELL)).toBeLessThan(config.cell / 2);
    const way = [0, 0.15, 0.25, 0.35, 0.44].map((s) => mean(overlay(t + s).shards.map((p) => ({ x: Math.hypot(p.x - icon.x, p.y - icon.y), y: 0 }))).x);
    for (let i = 1; i < way.length; i++) expect(way[i]).toBeLessThan(way[i - 1]);
    const landing = overlay(t + 0.5);
    expect(landing.rings).toHaveLength(1);
    expect(Math.hypot(landing.rings[0].x - icon.x, landing.rings[0].y - icon.y)).toBeLessThan(2);
    expect(far(landing.shards, icon)).toBeLessThan(60);
    expect(overlay(t + 0.75)).toEqual({ shards: [], rings: [] });
  });

  it("follow the player to where they are now", () => {
    const t = breakCrate();
    const moved = { round: round([]), a: player("a", 1, {}, 500, 100) };
    onSnapshot(moved, moved, mockFx(t + 0.2));
    const end = mean(overlay(t + 0.44).shards);
    expect(Math.hypot(end.x - 500, end.y - (100 - ICON_Y))).toBeLessThan(40);
  });

  it("go to the player with the credit when another blast covers the cell too", () => {
    const b = player("b", 0, {}, 500, 100);
    const t = breakCrate({ prev: { a: player("a", 0), b }, next: { x: blast("b"), y: blast("a"), b } });
    expect(mean(overlay(t + 0.44).shards).x).toBeLessThan(200);
  });

  it("do not fly without a living player who got the credit, nor on a round change", () => {
    for (const [name, o] of [
      ["no blast", { next: { x: player("z", 0) } }],
      ["a blast elsewhere", { next: { x: blast("a", 6) } }],
      ["an old blast", { prev: { "x-a-5": blast("a") } }],
      ["no owner", { next: { x: blast("") } }],
      ["no credit", { next: { a: player("a", 0) } }],
      ["dead", { next: { a: player("a", 1, { dead: true }) } }],
      ["another round", { next: { round: round([], 2) } }],
    ] as Array<[string, { prev?: Ents; next?: Ents }]>) {
      expect(overlay(breakCrate(o)).shards, name).toEqual([]);
    }
  });

  it("vanish when their player dies or leaves, or the round changes", () => {
    const was = { round: round([]), a: player("a", 1) };
    for (const [name, next] of [
      ["same", was], ["dead", { ...was, a: player("a", 1, { dead: true }) }], ["left", { round: was.round }], ["round", { ...was, round: round([], 2) }],
    ] as Array<[string, Ents]>) {
      const t = breakCrate();
      onSnapshot(was, next, mockFx(t + 0.1));
      expect(overlay(t + 0.1).shards, name).toHaveLength(name === "same" ? 4 : 0);
    }
  });

  it("are never more than 60, and fly again afterwards", () => {
    const all = Array.from({ length: 40 }, (_, i) => config.cols + i);
    const t = breakCrate({
      prev: { round: round(all) },
      next: { a: player("a", 40), ...Object.fromEntries(Array.from({ length: config.rows }, (_, y) => [`x${y}`, blast("a", y, { left: 5, right: config.cols })])) },
    });
    expect(overlay(t).shards).toHaveLength(60);
    expect(overlay(t + 1).shards).toEqual([]);
    expect(overlay(breakCrate()).shards).toHaveLength(4);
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

  /** Records every shoe print (a sole and a heel in one path), and the white circles around bomb icons. */
  function recorder() {
    const prints: Print[] = [], glows: Array<{ x: number; y: number }> = [];
    let at = { x: 0, y: 0 }, turn = 0, tips: number[] = [], rx = 0;
    const ctx: any = new Proxy({ globalAlpha: 1 } as Record<string, unknown>, {
      get(t, prop) {
        if (prop === "translate") return (x: number, y: number) => { at = { x, y }; turn = 0; };
        if (prop === "rotate") return (a: number) => { turn = a; };
        if (prop === "beginPath") return () => { tips = []; };
        if (prop === "ellipse") return (x: number, _y: number, r: number) => { if (!tips.length) rx = r; tips.push(x - r, x + r); };
        // The last of the layers, without an edge around it.
        if (prop === "fill") return () => { if (tips.length === 4 && rx === 4.8) prints.push({ ...at, turn, alpha: Number(t.globalAlpha), lit: t.fillStyle === WHITE, long: Math.max(...tips) - Math.min(...tips) }); };
        if (prop === "arc") return (x: number, y: number, r: number) => { if (t.strokeStyle === WHITE && r >= ICON_R && r < 14) glows.push({ x, y }); };
        if (prop === "measureText") return () => ({ width: 50 });
        if (prop === "createRadialGradient" || prop === "createLinearGradient") return () => ({ addColorStop() {} });
        return prop in t ? t[prop as string] : () => undefined;
      },
    });
    return { ctx, prints, glows };
  }
  const floor = (time: number) => { const c = recorder(); drawBackground(c.ctx, mockFx(time)); return c.prints; };
  const air = (time: number) => { const c = recorder(); drawOverlay(c.ctx, mockFx(time)); return { prints: c.prints, glows: c.glows }; };

  const round = (tick = 0, more: Record<string, unknown> = {}): Entity => {
    const e = roundEnt();
    Object.assign(e.data as object, { ticksLeft: 2000 - tick, ...more });
    return e;
  };
  const walker = (x: number, d: Record<string, unknown>, id = "a", y = 60): Entity => {
    const e = ent(id, "player", { bombs: 0, extraIn: 0, walked: 0, walkCut: 0, steps: 0, crates: 0, fx: 1, fy: 0, ...d }, x, y);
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
      expect(air(now + 0.3).prints).toEqual([]);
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
      expect(air(now + 0.3).prints, name).toEqual([]);
    }
  });

  it("light up when their tile pays, fly to the icon once, and leave a ghost that fades", () => {
    for (const step of [1, 3]) {
      const w = walk(TILE - 1, step);
      expect(floor(now + 0.1).some((p) => p.lit)).toBe(false);
      w.go();
      const t = now, a = w.last().a, icon = { x: a.x, y: a.y - 14 - 3 - ICON_R - 1.4 - 0.6 };
      expect(floor(t + 0.15).map((p) => [p.lit, p.alpha])).toEqual([[true, 1], [true, 1]]);
      expect(air(t + 0.15).prints).toEqual([]);
      expect(air(t + 0.4).prints.map((p) => p.lit)).toEqual([true, true]);
      const far = (s: number) => { const [p] = air(t + s).prints; return Math.hypot(p.x - icon.x, p.y - icon.y); };
      expect(far(0.55)).toBeLessThan(far(0.4));
      const ghosts = floor(t + 0.5);
      expect(ghosts).toHaveLength(2);
      expect(ghosts.every((p) => !p.lit && p.alpha > 0.1 && p.alpha < 0.5)).toBe(true);
      const glow = air(t + 0.7).glows;
      expect(glow).toHaveLength(1);
      expect(Math.hypot(glow[0].x - icon.x, glow[0].y - icon.y)).toBeLessThan(1);
      w.go({ ...after(w.tick()), extraIn: 40 }); // no further tile: no second flight
      expect(air(t + 0.4).prints).toHaveLength(2);
      expect(floor(t + 1.2)).toEqual([]);
      expect(air(t + 1.2)).toEqual({ prints: [], glows: [] });
    }
  });

  it("fly once per paid tile, several tiles in one snapshot one after the other", () => {
    const w = walk(0, 3 * TILE);
    w.go();
    const t = now;
    expect(floor(t + 0.1).filter((p) => p.lit)).toHaveLength(6);
    expect([...new Set(floor(t + 0.1).map((p) => Math.floor((p.x - 60) / C)))]).toHaveLength(3); // each in its own tile
    expect(air(t + 0.25).prints).toHaveLength(1);
    expect(air(t + 0.55).prints).toHaveLength(6);
    expect(air(t + 0.8).prints.length).toBeLessThan(4);
    expect(air(t + 1.4)).toEqual({ prints: [], glows: [] });
  });

  /** As many ticks more or less at the start that `left` remain after `ticks` ticks of walking. */
  const extraFor = (ticks: number, left: number) => left - after(ticks).extraIn;

  it("fly too when the tile itself fills the slot", () => {
    for (const step of [1, 3]) {
      const at = step === 1 ? TILE - 1 : 6;
      const w = walk(at, step, extraFor(TILE - 1, 3)); // 2 ticks left when the tile pays 3
      w.go(full);
      const t = now;
      w.go(full);
      expect(floor(t + 0.15).every((p) => p.lit), `${step}`).toBe(true);
      expect(air(t + 0.4).prints, `${step}`).toHaveLength(2);
      expect(floor(t + 1.2), `${step}`).toEqual([]);
      expect(air(t + 1.2).prints, `${step}`).toEqual([]);
    }
  });

  it("fly for the tiles paid before the slot filled in the same snapshot, not for the one under way", () => {
    const w = walk(6, 1, extraFor(6, 10)); // pays 3 at the 8th tick, runs out by time 5 ticks later
    w.go(full, 8);
    expect(air(now + 0.4).prints).toHaveLength(2);
  });

  it("fade without a flight when something else fills the slot, or the player is knocked out", () => {
    const near = TILE - 1; // one tick before the tile pays
    for (const [name, extra, next] of [
      ["time", extraFor(near, 1), full],
      ["crates", extraFor(near, 25), { ...full, crates: 1 }],
      ["the 5th crate", 0, { ...full, crates: 5 }],
      ["a knockout", 0, { ...full, pend: 1 }],
      ["knocked out", 0, { extraIn: 20, dead: true, deaths: 1 }],
    ] as Array<[string, number, Record<string, unknown>]>) {
      const w = walk(near, 1, extra);
      w.go(next);
      const fading = floor(now + 0.2);
      expect(fading, name).toHaveLength(2);
      expect(fading.every((p) => !p.lit && p.alpha > 0 && p.alpha < 1), name).toBe(true);
      expect(air(now + 0.4).prints, name).toEqual([]);
      expect(floor(now + 0.45), name).toEqual([]);
    }
  });

  it("drop a flight that has not begun when the player is knocked out or a new round starts", () => {
    for (const [d, r] of [[{ extraIn: 20, dead: true, deaths: 1 }, {}], [full, { round: 2 }]] as const) {
      const w = walk(TILE);
      w.go(d, 1, {}, r);
      expect(floor(now + 0.1).map((p) => p.lit)).toEqual([false, false]);
      for (const s of [0.2, 0.4, 0.7]) expect(air(now + s)).toEqual({ prints: [], glows: [] });
      expect(floor(now + 0.45)).toEqual([]);
    }
  });

  it("start anew with every recharge", () => {
    const w = walk(TILE - 2);
    w.go({ extraIn: T, walked: 0 }, 1); // left > was: a new one
    expect(floor(now + 0.1).every((p) => p.alpha < 1)).toBe(true);
    w.go({ extraIn: T - 5, walked: 25 }, 5);
    expect(floor(now + 0.3).filter((p) => p.alpha === 1)).toHaveLength(2);
    expect(air(now + 0.4).prints).toEqual([]);
  });

  it("are gone at once on water, craters, or when the player left, lit or not", () => {
    for (const ticks of [TILE - 2, TILE]) {
      for (const tile of [WATER, CRATER]) {
        const w = walk(ticks);
        const tiles = [...".".repeat(config.cols * config.rows)];
        tiles[config.cols + 1] = tiles[config.cols + 2] = tile;
        w.go(undefined, 1, {}, { tiles: tiles.join("") });
        expect(floor(now + 0.1), tile).toEqual([]);
        expect(air(now + 0.4).prints, tile).toEqual([]);
      }
      const w = walk(ticks);
      onSnapshot(w.last(), { round: round() }, mockFx(now));
      expect(floor(now)).toEqual([]);
      expect(air(now + 0.4).prints).toEqual([]);
    }
  });

  /** The orange arc and its bright part around the icon of `e`, as shares of the ring. */
  function arcs(e: Entity, time: number) {
    const out: Array<{ style: string; share: number }> = [];
    const ctx: any = new Proxy({ globalAlpha: 1 } as Record<string, unknown>, {
      get(t, prop) {
        if (prop === "arc") return (_x: number, _y: number, r: number, from: number, to: number) => { if (r === ICON_R) out.push({ style: String(t.strokeStyle), share: (to - from) / (2 * Math.PI) }); };
        if (prop === "createRadialGradient") return () => ({ addColorStop() {} });
        return prop in t ? t[prop as string] : () => undefined;
      },
    });
    drawEntity(ctx, e, mockFx(time));
    const share = (style: string) => out.filter((a) => a.style === style).map((a) => a.share);
    return { orange: share("#ff9a1f")[0], flash: share(WHITE) };
  }

  it("make the icon's arc jump by what the tile paid, with a flash, when they land", () => {
    const w = walk(TILE);
    const a = w.last().a, left = after(TILE).extraIn;
    const before = arcs(a, now + 0.55), landed = arcs(a, now + 0.65);
    expect(before.orange).toBeCloseTo(1 - (left + 3) / T);
    expect(before.flash).toEqual([]);
    expect(landed.orange).toBeCloseTo(1 - left / T);
    expect(landed.flash).toHaveLength(1);
    expect(landed.flash[0]).toBeCloseTo(3 / T);
    expect(arcs(a, now + 1.1).flash).toEqual([]);
    const two = walk(0, 2 * TILE);
    two.go(); // two tiles at once: two jumps
    const b = two.last().a, end = after(2 * TILE).extraIn;
    expect([0.55, 0.65, 0.75].map((s) => Math.round((1 - arcs(b, now + s).orange) * T))).toEqual([end + 7, end + 4, end]);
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

  it("follow the real rules: one flight per tile walked, until the slot is full", () => {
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
      onSnapshot(null, last, f);
      while (at().data.bombs === 0 || ticks % every) {
        runTick(w, rules, { a: { dx: 1, dy: 0, action: false } });
        if (++ticks % every) continue;
        const next = snap();
        f.time = now + ticks / config.tickHz;
        onSnapshot(last, next, f);
        last = next;
      }
      const filled = extraIn === T ? 42 : 23, tiles = Math.floor(filled / TILE); // the ticks rules.test.ts expects
      expect(ticks, `${every}`).toBe(Math.ceil(filled / every) * every);
      expect(f.sfx.play.mock.calls.filter(([n]: string[]) => n === "blip"), `${every} ${extraIn}`).toHaveLength(tiles);
      expect(air(f.time + 0.21).prints.length, `${every} ${extraIn}`).toBeGreaterThan(0); // the last pair is on its way
    }
  });

  it("are never more than 320 on the floor and 120 in the air", () => {
    now += 10;
    const N = 200;
    const crowd = (tick: number): Ents => ({
      round: round(tick), ...Object.fromEntries(Array.from({ length: N }, (_, i) => [`p${i}`, walker(60 + tick * STEP, after(tick), `p${i}`, 60 + (i % 11) * C)])),
    });
    onSnapshot(null, { round: round() }, mockFx(now));
    onSnapshot(crowd(0), crowd(TILE - 1), mockFx(now));
    expect(floor(now + 0.3)).toHaveLength(320);
    onSnapshot(crowd(TILE - 1), crowd(TILE), mockFx(now + 0.1));
    expect(floor(now + 0.2).filter((p) => p.lit)).toHaveLength(120);
    expect(air(now + 0.5).prints).toHaveLength(120);
    expect(air(now + 3).prints).toEqual([]);
    walk(TILE);
    expect(air(now + 0.4).prints).toHaveLength(2);
  });
});

describe("HUD layout", () => {
  /** One frame with a real camera following a corner player: the arena on screen, the HUD's panels and its texts. */
  function frame(W: number, H: number, over: Record<string, unknown> = {}, me = "p1", mine: Record<string, unknown> = {}, time = 100, others: Record<string, Record<string, unknown>> = {}) {
    const boxes: Box[] = [], texts: { s: string; x: number; y: number; px: number; box: Box }[] = [];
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
    boxes.length = texts.length = 0;
    drawOverlay(ctx, fx);
    vi.unstubAllGlobals();
    const a = camera.worldToScreen(0, 0), b = camera.worldToScreen(config.cols * config.cell, config.rows * config.cell);
    return { arena: { x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y }, boxes, texts };
  }
  const hit = (a: Box, b: Box) => a.x < b.x + b.w - 0.01 && b.x < a.x + a.w - 0.01 && a.y < b.y + b.h - 0.01 && b.y < a.y + a.h - 0.01;

  const REPEATS = /^score$|^score \d|^round \d/i; // what the goal line and the ranking already say

  it("keeps the whole arena on screen and the timer and scoreboard off it and off each other", () => {
    for (const [W, H] of SCREENS) for (const phase of ["play", "results"]) {
      const { arena, boxes, texts } = frame(W, H, { phase });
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

  it("always says how to win in one whole line, clear of the arena, the panels and what the host draws", () => {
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
      const host: Record<string, Box> = {
        "status line": { x: 0, y: 0, w: 400, h: 24 },
        "watch chip": { x: W - 210, y: 0, w: 210, h: 36 },
        "watch chip on touch": { x: 0, y: 0, w: 218, h: 36 },
        "Watch button on touch": { x: W - 108, y: 12, w: 96, h: 34 },
      };
      if (W < 700 && hudLayout(W, H).mode === "stack") host.controls = { x: 0, y: 0, w: W, h: 62 };
      for (const [k, b] of Object.entries(host)) expect(hit(b, box), `${where} ${k}`).toBe(false);
    }
  });

  it("says how to win before the first snapshot has a round", () => {
    onSnapshot(null, {}, mockFx(200));
    const { ctx, texts } = badgeCtx();
    drawOverlay(ctx, mockFx(200));
    expect(texts.filter((t) => t.s === GOAL_TEXT)).toHaveLength(1);
  });

  const STATUS = /next round|revenge bomb|back in|ring sinks|KO x|SPEED|longer blasts|reactor in/i;
  it("writes nothing over the arena and exactly one status line, in the timer panel, on every screen", () => {
    const calm = { level: 0, nextIn: 400, ticksLeft: 1500, reactorIn: 200 };
    const cases: Array<[string, Record<string, unknown>, Record<string, unknown>]> = [
      ["Reactor in 14s", calm, {}],
      ["RING SINKS 3", { ...calm, sinkIn: 45 }, {}],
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
      ["RING SINKS 3", { sinkIn: config.sinkWarnTicks }, {}],
      ["BACK IN 2", {}, { dead: true, respawn: 2 * T }],
      ["DROP REVENGE BOMB · 2", {}, { revenge: 2 * T }],
      ["Next round in 5", { phase: "results", ticksLeft: 5 * T }, {}],
    ];
    const rd = {}, me = {};
    for (const [want, r, m] of steps) expect(text(Object.assign(rd, r), Object.assign(me, m))).toBe(want);
  });

  it("shows the sooner of the calm countdowns, and none that would only end after the round", () => {
    expect(text({ sinkIn: 300, nextIn: 400, reactorIn: 350 }, {})).toBe("Ring sinks in 20s");
    expect(text({ sinkIn: 300, nextIn: 200, reactorIn: 350 }, {})).toBe("Longer blasts in 14s");
    expect(text({ sinkIn: 300, nextIn: 200, level: 2 }, {})).toBe("Longer blasts in 14s");
    expect(text({ nextIn: 60, level: 1 }, {})).toBe("LONGER BLASTS IN 4");
    expect(text({ sinkIn: 300, reactorIn: 150 }, {})).toBe("Reactor in 10s");
    expect(text({ sinkIn: 300, reactorIn: 150 }, {}, true)).toBe("Ring sinks in 20s");
    expect(text({ sunk: config.sinkMaxRings, sinkIn: 20 }, {})).toBe("");
    expect(text({ nextIn: 100, reactorIn: 200, ticksLeft: 90 }, {})).toBe("");
    expect(text({ crater: -1, craterIn: 150, reactorIn: 350 }, {})).toBe("Crater in 10s");
    expect(text({ crater: -1, craterIn: 400, reactorIn: 350 }, {})).toBe("Reactor in 24s");
    expect(text({ crater: -1, craterIn: 0 }, {})).toBe("");
    expect(text({ crater: -1, craterIn: 150, ticksLeft: 90 }, {})).toBe("");
  });

  it("is empty for spectators too when nothing counts down, and marks what is urgent", () => {
    expect(text({})).toBe("");
    const urgent = (rd: Record<string, unknown>, me?: Record<string, unknown>) => statusLine({ ...calm, ...rd }, me, false).urgent;
    expect([urgent({ sinkIn: 20 }), urgent({ nextIn: 20 }), urgent({}, { dead: true, revenge: 20 })]).toEqual([true, true, true]);
    expect([urgent({}), urgent({ sinkIn: 300 }), urgent({}, { boost: 20 }), urgent({}, { dead: true })]).toEqual([false, false, false, false]);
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
    ["BOMB READY", seq("m", { bombs: 0, extraIn: 1 }, { bombs: 1, extraIn: 0 })],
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

  it("says BOMB READY for a recharged bomb only, not for the one a knockout hands over", () => {
    const FULL = config.bankTicks;
    const bomb = (t: number, from: Record<string, unknown>, to: Record<string, unknown>) => {
      reset(t);
      happen(t, [seq("m", { bombs: 0, ko: 2, deaths: 0, ...from }, { bombs: 1, ko: 2, deaths: 0, ...to })]);
      return words(t).includes("BOMB READY");
    };
    // Recharged, while the pot rests, runs down or is banked.
    expect(bomb(20271, {}, {})).toBe(true);
    expect(bomb(20272, { pend: 2, pendIn: 9 }, { pend: 2, pendIn: 8 })).toBe(true);
    expect(bomb(20273, { pend: 2, pendIn: 1 }, { pend: 0, pendIn: 0, ko: 4 })).toBe(true);
    // Handed over: into an empty pot, a full one, and banked at once by the end of the round.
    expect(bomb(20274, {}, { pend: 1, pendIn: FULL })).toBe(false);
    expect(bomb(20275, { pend: 2, pendIn: FULL }, { pend: 3, pendIn: FULL })).toBe(false);
    expect(bomb(20276, { pend: 2, pendIn: 9 }, { pend: 0, pendIn: 0, ko: 5 })).toBe(false);
  });

  it("shows pickups and recharged bombs to the local player only", () => {
    reset(20270);
    happen(20270, [event("BOMB READY"), event("SPEED +30%")], "k");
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

  /** A canvas that keeps its transform and records on-screen boxes of all circles (bodies, rings, bomb icons, pips, bombs) and texts. */
  function screenCtx() {
    type S = Record<string, any>;
    let t: S = { globalAlpha: 1, ox: 0, oy: 0, k: 1 };
    const stack: S[] = [];
    const circles: Box[] = [], texts: Array<{ s: string; box: Box }> = [];
    const px = () => Number(/([\d.]+)px/.exec(String(t.font))?.[1]);
    let path: Box[] = [];
    const draw = (stroke: boolean) => () => {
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
    return { ctx, circles, texts };
  }

  it("overlaps no body, ring, pip, bomb or name on any screen, while everything moves and shakes", () => {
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
            dead, revenge: dead && i % 2 ? 40 : 0, respawn: 40, lead: i === 1 || i === 9, shield: i % 6 === 1, koRange: dead ? 0 : i % 5, crates: i % 7, bombs: i % 2, extraIn: i % 2 ? 0 : 100,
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
          // Only at the arena's top edge, where there is no room for both, does a name lie on its own player's icon.
          const atEdge = e.y - e.r - 6 + st.dy! - Math.max(st.size!, 12 / camera.zoom) * 0.95 < 0.01;
          expect(shapes.filter((b) => overlap(b, box) && !(atEdge && b.id === e.id)), at).toEqual([]);
          expect(c.texts.slice(0, -1).filter((t) => overlap(t.box, box)).map((t) => t.s), at).toEqual([]);
        }
        camera.reset(c.ctx);
        const solid = c.texts.length; // names and marks on the players
        drawOverlay(c.ctx, fx);
        const where = `${W}x${H} ${n} players frame ${f}`;
        const texts = c.texts.slice(solid).filter((t) => t.s.includes(" +1 KO"));
        expect(texts.length, where).toBeLessThanOrEqual(1);
        expect(c.texts.slice(solid).filter((t) => overlap(t.box, layout.arena) && !texts.includes(t)).map((t) => t.s), where).toEqual([]);
        if (!texts.length) continue;
        drawn[`${W}x${H} ${n}`] = (drawn[`${W}x${H} ${n}`] ?? 0) + 1;
        const { s, box } = texts[0];
        expect(s, where).toBe(label);
        expect(c.circles.filter((b) => overlap(b, box)), where).toEqual([]);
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
      ...[{}, { lead: true }, { lead: true, shield: true }, { shield: true }, { boost: 60 }, { protect: 20 }, { shoved: 4 }, { charge: 9 }, { charge: 9, lead: true }, { koRange: 5 }, { crates: 3 }, { bombs: 0, extraIn: 100 },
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
      return draw(a).fills.filter((f) => f.style === "#ff9a1f").length; // the burning fuse of a ready bomb icon
    };
    expect(ready(REVENGE_BOMB)).toBe(1);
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

  it("leaves the owner's bomb icon ready", () => {
    const a = ent("a", "player", { bombs: 1 });
    const ready = (e: Entity) => {
      onSnapshot(null, { round: roundEnt(), a, s: e }, mockFx(9600));
      return draw(a, 9600, "a").arcs.filter((p) => p.op === "fill" && p.style === "#0b0e14" && p.r === ICON_R).length;
    };
    expect(ready(spill({}, 380, 380))).toBe(1);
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

  /** Records rects, fills, strokes, images, scales and the length of each stroked path. */
  function recCtx() {
    const rects: { style: string; alpha: number; x: number; y: number }[] = [];
    const fills: string[] = [], strokes: { style: string; len: number }[] = [], scales: number[] = [], texts: string[] = [];
    const images: { img: unknown; x: number; y: number }[] = [];
    let len = 0, px = 0, py = 0;
    const ctx: any = new Proxy({ globalAlpha: 1 } as Record<string, unknown>, {
      get(t, prop) {
        if (prop === "globalAlpha") return t.globalAlpha;
        if (prop === "beginPath") return () => { len = 0; };
        if (prop === "moveTo") return (x: number, y: number) => { px = x; py = y; };
        if (prop === "lineTo") return (x: number, y: number) => { len += Math.hypot(x - px, y - py); px = x; py = y; };
        if (prop === "fillRect") return (x: number, y: number) => { rects.push({ style: String(t.fillStyle), alpha: Number(t.globalAlpha), x, y }); };
        if (prop === "fill") return () => { fills.push(String(t.fillStyle)); };
        if (prop === "stroke") return () => { strokes.push({ style: String(t.strokeStyle), len }); };
        if (prop === "scale") return (k: number) => { scales.push(k); };
        if (prop === "drawImage") return (img: unknown, x: number, y: number) => { images.push({ img, x, y }); };
        if (prop === "fillText" || prop === "strokeText") return (s: string) => { texts.push(s); };
        if (prop === "measureText") return () => ({ width: 50 });
        if (prop === "createRadialGradient" || prop === "createLinearGradient") return () => ({ addColorStop() {} });
        return () => undefined;
      },
    });
    return { ctx, rects, fills, strokes, scales, texts, images };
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

  it("draws a crater as a picture of its own: no brick, floor, pillar or sea", () => {
    const pillar = AT + 1, brick = AT + 2, floor = AT + 3, floor2 = AT + 4;
    const c = background(round({ tiles: tiles({ [AT]: CRATER, [pillar]: "#", [brick]: "b" }) }));
    const at = (i: number) => c.images.find((m) => m.x === (i % cols) * cell && m.y === Math.floor(i / cols) * cell)?.img;
    expect(at(AT)).toBeDefined();
    for (const other of [pillar, brick, floor, floor2]) expect(at(AT)).not.toBe(at(other));
    expect(c.rects.some((q) => q.style === "#123f78" || q.style === "#f1dfa9")).toBe(false);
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
  /** What the overlay adds after `e` was drawn: the charge ring lies over bombs and bodies. */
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

  it("fills a ring of the same size clockwise from the top while a player charges", () => {
    let was = -Infinity;
    for (let charge = 3; charge < FULL; charge++) {
      const arcs = pink(overlay(player({ charge })));
      expect(arcs, `charge ${charge}`).toHaveLength(1);
      const { r, from, to } = arcs[0];
      expect(r * 2).toBe(config.heavyRingPx);
      expect(from).toBeCloseTo(-Math.PI / 2);
      expect((to - from) / (Math.PI * 2)).toBeCloseTo(charge / FULL);
      expect(to).toBeGreaterThan(was);
      was = to;
    }
  });

  it("shows no charge ring at 0, in the first ticks of a tap, or on a ghost", () => {
    for (const data of [{}, { charge: 0 }, { charge: 1 }, { charge: 2 }, { charge: 9, dead: true }]) {
      expect(chargeShare(data)).toBe(0);
      expect(pink(overlay(player(data))), JSON.stringify(data)).toEqual([]);
    }
    overlay(player({ charge: 9 }));
    expect(pink(overlay(player({ charge: 0 }), 1))).toEqual([]); // gone in the next frame
  });

  it("lifts the bomb icon over the charge ring", () => {
    const e = player({ charge: 9 });
    const ys: number[] = [];
    const base = recCtx().ctx;
    const ctx: any = new Proxy(base, {
      get: (t, prop) => (prop === "arc" ? (_x: number, y: number, r: number) => { if (r === ICON_R) ys.push(y); } : t[prop]),
    });
    drawEntity(ctx, e, mockFx(0));
    expect(ys.length).toBeGreaterThan(0);
    for (const y of ys) expect(y + ICON_R).toBeLessThan(e.y - config.heavyRingPx / 2 - 2);
  });

  it("is its owner's bomb out on the field", () => {
    const icon = (list: Ents) => {
      onSnapshot(null, { round: roundEnt(), a: player(), ...list }, mockFx(1));
      return draw(player(), 1).ops.filter((o) => o.r === ICON_R).map((o) => [o.op, o.alpha]);
    };
    expect(icon({})).toEqual([["fill", 1], ["stroke", 1]]);
    expect(icon({ h: heavy() })).toEqual([["stroke", 0.5]]);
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
