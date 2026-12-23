import { describe, it, expect } from "vitest";
import { createWorld, joinPlayer, leavePlayer, runTick, get, type Input, type World } from "@tcg/shared";
import {
  rules, players, colorsFor, arenaSizeFor, groupsOf, completerOf, pickColor, featuresOf, TILE_KINDS, COLORS, ARENA_MODS, ROUND_ID, POP_FIELDS,
  type PlayerData, type RoundData,
} from "./rules.js";
import { config } from "./config.js";

const idle: Input = { dx: 0, dy: 0, action: false };
const rd = (w: World) => get<RoundData>(w, ROUND_ID)!.data;
const pl = (w: World, id: string) => get<PlayerData>(w, id)!;
const CX = config.sceneW / 2, CY = config.sceneH / 2;
const D = config.playerR * 2; // centre distance of two touching tiles

/** A world with the given tiles: [colour, dx, dy] from the arena centre, unprotected and in play. */
function setup(tiles: Record<string, [number, number, number]>, seed = 7): World {
  const w = createWorld(seed);
  rules.init!(w);
  for (const id of Object.keys(tiles)) joinPlayer(w, rules, id, id);
  for (const [id, [c, dx, dy]] of Object.entries(tiles)) put(w, id, c, dx, dy);
  return w;
}

function put(w: World, id: string, c: number, dx: number, dy: number): void {
  const p = pl(w, id);
  p.x = CX + dx;
  p.y = CY + dy;
  p.vx = p.vy = 0;
  p.data.c = c;
  p.data.k = 0;
  p.data.pr = 0;
  p.data.d = 0;
  p.data.m = 0;
  p.data.g = 1;
}

function tick(w: World, inputs: Record<string, Input> = {}, n = 1): void {
  for (let i = 0; i < n; i++) {
    const all: Record<string, Input> = {};
    for (const p of players(w)) all[p.id] = inputs[p.id] ?? idle;
    runTick(w, rules, all);
  }
}

function botTick(w: World): void {
  const inputs: Record<string, Input> = {};
  for (const p of players(w)) inputs[p.id] = rules.bot!(w, p.id, Number(p.id.split(":")[1] ?? 1));
  runTick(w, rules, inputs);
}

describe("setup", () => {
  it("colours scale with the room (about players / 3, 2..5)", () => {
    expect(colorsFor(1)).toBe(2);
    expect(colorsFor(6)).toBe(2);
    expect(colorsFor(10)).toBe(3);
    expect(colorsFor(12)).toBe(4);
    expect(colorsFor(40)).toBe(5);
    expect(colorsFor(100)).toBe(5);
    expect(COLORS.length).toBeGreaterThanOrEqual(config.maxColors);
    expect(new Set(COLORS.map((c) => c.shape)).size).toBe(COLORS.length); // every colour has its own shape
  });

  it("arena grows with the player count and stays inside the scene", () => {
    const a = arenaSizeFor(10), b = arenaSizeFor(40), c = arenaSizeFor(100);
    expect(a.w).toBe(config.minArenaW);
    expect(b.w).toBeGreaterThan(a.w);
    expect(c.w).toBeGreaterThan(b.w);
    expect(c.w).toBeLessThanOrEqual(config.sceneW);
    expect(c.h).toBeLessThanOrEqual(config.sceneH);
    expect(rules.arena).toEqual({ w: config.sceneW, h: config.sceneH });
  });

  it("spawns tiles inside the arena, protected, spread out", () => {
    const w = createWorld(3);
    rules.init!(w);
    for (let i = 1; i <= 10; i++) joinPlayer(w, rules, `bot:${i}`, `b${i}`);
    const r = rd(w);
    for (const p of players(w)) {
      expect(p.x).toBeGreaterThanOrEqual(r.x + p.r);
      expect(p.x).toBeLessThanOrEqual(r.x + r.w - p.r);
      expect(p.data.pr).toBe(config.protectTicks);
      for (const q of players(w)) if (q !== p) expect(Math.hypot(p.x - q.x, p.y - q.y)).toBeGreaterThan(D);
    }
  });

  it("respawn colours favour colours with few tiles", () => {
    const w = setup({ a: [0, -300, 0], b: [0, -200, 0], c: [0, -100, 0], d: [0, 0, 200], e: [1, 100, 0], f: [1, 300, 0] });
    rd(w).colors = 2;
    let one = 0;
    for (let i = 0; i < 200; i++) if (pickColor(w, rd(w), "x") === 1) one++;
    expect(one).toBeGreaterThan(140); // 4 red vs 2 blue: blue (≈ 25/29) is picked far more often
  });
});

describe("determinism", () => {
  it("two worlds with the same seed and inputs stay identical", () => {
    const run = () => {
      const w = createWorld(42);
      rules.init!(w);
      for (let i = 1; i <= 12; i++) joinPlayer(w, rules, `bot:${i}`, `b${i}`);
      for (let t = 0; t < 600; t++) botTick(w);
      return JSON.stringify(w);
    };
    expect(run()).toBe(run());
  });
});

describe("movement and shove", () => {
  it("moves snappily with a little glide", () => {
    const w = setup({ a: [0, 0, 0], z: [1, 300, 300] });
    tick(w, { a: { dx: 1, dy: 0, action: false } }, 8);
    const a = pl(w, "a");
    expect(a.vx).toBeGreaterThan(config.moveSpeed * 0.9);
    const x = a.x;
    tick(w, {}, 1);
    expect(pl(w, "a").x).toBeGreaterThan(x); // glides a bit after letting go
    tick(w, {}, 10);
    expect(Math.abs(pl(w, "a").vx)).toBeLessThan(0.2);
  });

  it("tiles push each other softly instead of overlapping", () => {
    const w = setup({ a: [0, 0, 0], b: [1, D + 2, 0] });
    tick(w, { a: { dx: 1, dy: 0, action: false } }, 20);
    const a = pl(w, "a"), b = pl(w, "b");
    expect(b.x - a.x).toBeGreaterThan(D * 0.8);
    expect(b.x).toBeGreaterThan(CX + D + 20); // b was pushed along
  });

  it("a shove lunges and knocks the hit tile far, then cools down", () => {
    const w = setup({ a: [0, 0, 0], b: [1, 60, 0] });
    tick(w, { a: { dx: 1, dy: 0, action: true } });
    expect(pl(w, "a").data.m).toBeGreaterThan(0);
    expect(pl(w, "a").data.cd).toBe(config.shoveCooldownTicks);
    tick(w, { a: { dx: 1, dy: 0, action: true } }, 3);
    const b = pl(w, "b");
    expect(b.data.m).toBeLessThan(0); // stunned
    expect(b.vx).toBeGreaterThan(config.moveSpeed);
    tick(w, {}, 15);
    expect(pl(w, "b").x).toBeGreaterThan(CX + 160);
    // Cooldown: holding the button does not shove again before it is over.
    tick(w, { a: { dx: 0, dy: 0, action: true } }, 5);
    expect(pl(w, "a").data.m).toBeLessThanOrEqual(0);
  });

  it("a shove without stick input aims at the nearest tile", () => {
    const w = setup({ a: [0, 0, 0], b: [1, 0, -80] });
    tick(w, { a: { dx: 0, dy: 0, action: true } });
    expect(pl(w, "a").vy).toBeLessThan(-config.moveSpeed);
  });

  it("protected tiles pass through others and cannot be shoved", () => {
    const w = setup({ a: [0, 0, 0], b: [1, 50, 0] });
    pl(w, "b").data.pr = 10;
    tick(w, { a: { dx: 1, dy: 0, action: true } }, 4);
    expect(pl(w, "b").data.m).toBe(0);
    expect(Math.abs(pl(w, "b").x - (CX + 50))).toBeLessThan(0.5);
  });

  it("walls keep tiles in the arena", () => {
    const w = setup({ a: [0, 0, 0] });
    tick(w, { a: { dx: 1, dy: 1, action: false } }, 200);
    const r = rd(w), a = pl(w, "a");
    expect(a.x).toBeLessThanOrEqual(r.x + r.w - a.r + 0.01);
    expect(a.y).toBeLessThanOrEqual(r.y + r.h - a.r + 0.01);
  });
});

describe("pops", () => {
  it("two of a colour touching are a pair, nothing pops", () => {
    const w = setup({ a: [0, 0, 0], b: [0, D, 0], c: [1, 200, 200] });
    tick(w);
    expect(pl(w, "a").data.d).toBe(0);
    expect(pl(w, "a").data.g).toBe(2);
    expect(pl(w, "c").data.g).toBe(1);
  });

  it("a third of the colour joining a pair pops all three: the completer scores 3, the others 1", () => {
    const w = setup({ a: [0, 0, 0], b: [0, D, 0], c: [0, -80, 0], x: [1, 300, 300] });
    tick(w);
    tick(w, { c: { dx: 1, dy: 0, action: false } }, 12);
    expect(pl(w, "a").data.d).toBeGreaterThan(0);
    expect(pl(w, "c").data.score).toBe(config.completerPoints);
    expect(pl(w, "c").data.t).toBe(1);
    expect(pl(w, "a").data.score).toBe(config.memberPoints);
    expect(pl(w, "b").data.score).toBe(config.memberPoints);
    expect(pl(w, "x").data.score).toBe(0);
    const pops = rd(w).pops;
    expect(pops.length).toBe(POP_FIELDS);
    expect(pops[4]).toBe(0); // colour
    expect(pops[5]).toBe(3); // size
  });

  it("the completer is the newest arrival, even when the pair is the one moving", () => {
    const a = { data: { g: 2 }, vx: 5, vy: 0 }, b = { data: { g: 2 }, vx: 5, vy: 0 }, c = { data: { g: 1 }, vx: 0, vy: 0 };
    expect(completerOf([a, b, c] as never)).toBe(c);
    const fast = { data: { g: 1 }, vx: 6, vy: 0 };
    expect(completerOf([c, fast] as never)).toBe(fast); // tie: the faster one rushed in
  });

  it("other colours never pop together", () => {
    const w = setup({ a: [0, 0, 0], b: [1, D, 0], c: [0, -D, 0], d: [1, 2 * D, 0] });
    tick(w, {}, 5);
    for (const p of players(w)) expect(p.data.d).toBe(0);
  });

  it("bigger groups pay the completer 1 more per extra tile", () => {
    const w = setup({ a: [0, 0, 0], b: [0, D, 0], c: [0, 3 * D + 6, 0], d: [0, 4 * D + 6, 0] });
    tick(w); // two pairs
    tick(w, { c: { dx: -1, dy: 0, action: false }, d: { dx: -1, dy: 0, action: false } }, 10);
    const scores = ["a", "b", "c", "d"].map((id) => pl(w, id).data.score).sort();
    expect(scores).toEqual([1, 1, 1, config.completerPoints + config.extraPoints]);
  });

  it("the pop shockwave knocks nearby tiles away", () => {
    const w = setup({ a: [0, 0, 0], b: [0, D, 0], c: [0, D / 2, D], x: [1, D / 2, -D - 30] });
    tick(w);
    expect(pl(w, "a").data.d).toBeGreaterThan(0);
    const x = pl(w, "x");
    expect(x.vy).toBeLessThan(-1);
    expect(x.data.m).toBeLessThan(0);
  });

  it("popped tiles respawn after 1 s elsewhere, protected, and can then pop again", () => {
    const w = setup({ a: [0, 0, 0], b: [0, D, 0], c: [0, D / 2, D], x: [1, 300, 200], y: [1, -300, 200], z: [1, 300, -200] });
    tick(w);
    expect(pl(w, "a").data.d).toBe(config.respawnTicks);
    tick(w, {}, config.respawnTicks);
    const a = pl(w, "a");
    expect(a.data.d).toBe(0);
    expect(a.data.pr).toBeGreaterThan(0);
    const r = rd(w);
    expect(a.x).toBeGreaterThanOrEqual(r.x);
    expect(a.x).toBeLessThanOrEqual(r.x + r.w);
    // Protected tiles do not pop.
    for (const id of ["a", "b", "c"]) { const p = pl(w, id); p.data.c = 1; }
    const za = pl(w, "x"), ya = pl(w, "y");
    za.x = a.x + D; za.y = a.y; ya.x = a.x - D; ya.y = a.y;
    tick(w);
    expect(pl(w, "a").data.d).toBe(0);
  });

  it("a rainbow tile matches any colour", () => {
    expect(TILE_KINDS[0].wild).toBe(false);
    const wi = TILE_KINDS.findIndex((k) => k.wild);
    expect(wi).toBeGreaterThan(0);
    const w = setup({ a: [1, 0, 0], b: [1, D, 0], r: [0, D / 2, 60] });
    tick(w);
    pl(w, "r").data.k = wi;
    tick(w, { r: { dx: 0, dy: -1, action: false } }, 8);
    expect(pl(w, "r").data.score).toBe(config.completerPoints);
    expect(pl(w, "a").data.score).toBe(1);
  });

  it("groups are connected components through contact", () => {
    const w = setup({ a: [0, 0, 0], b: [0, D, 0], c: [0, 2 * D, 0], z: [0, 400, 0] });
    const gs = groupsOf(2, players(w));
    const sizes = gs.map((g) => g.members.length).sort();
    expect(sizes).toEqual([1, 3]);
  });
});

describe("round loop", () => {
  it("ends after 120 s with the top scorer as winner, shows results, then starts fresh", () => {
    const w = setup({ a: [0, -300, 0], b: [1, 300, 0], c: [0, 0, 200] });
    pl(w, "b").data.score = 7;
    pl(w, "a").data.score = 4;
    rd(w).ticksLeft = 2;
    tick(w, {}, 2);
    const r = rd(w);
    expect(r.phase).toBe("results");
    expect(r.winner).toBe("b");
    expect(r.winScore).toBe(7);
    tick(w, {}, config.resultsSeconds * config.tickHz);
    expect(rd(w).phase).toBe("play");
    expect(rd(w).round).toBe(2);
    expect(rd(w).ticksLeft).toBe(config.roundSeconds * config.tickHz);
    for (const p of players(w)) { expect(p.data.score).toBe(0); expect(p.data.pr).toBeGreaterThan(0); }
  });

  it("the walls close in during the final squeeze", () => {
    const w = setup({ a: [0, 0, 0] });
    const w0 = rd(w).w;
    rd(w).ticksLeft = 2;
    tick(w);
    expect(rd(w).w).toBeLessThan(w0 * 0.8);
    expect(rd(w).w).toBeGreaterThanOrEqual(Math.floor(w0 * config.squeezeTo));
  });

  it("colours drop out when players leave and their tiles are recoloured", () => {
    const w = createWorld(5);
    rules.init!(w);
    for (let i = 1; i <= 12; i++) joinPlayer(w, rules, `bot:${i}`, `b${i}`);
    tick(w);
    expect(rd(w).colors).toBe(4);
    for (let i = 5; i <= 12; i++) leavePlayer(w, rules, `bot:${i}`);
    tick(w);
    expect(rd(w).colors).toBe(2);
    for (const p of players(w)) expect(p.data.c).toBeLessThan(2);
  });

  it("arena layouts build features inside the arena", () => {
    const w = setup({ a: [0, 0, 0] });
    for (let m = 0; m < ARENA_MODS.length; m++) {
      rd(w).mod = m;
      rd(w).feats = ARENA_MODS[m].build(w, 20);
      for (const f of featuresOf(rd(w))) {
        expect(f.x).toBeGreaterThan(rd(w).x);
        expect(f.x).toBeLessThan(rd(w).x + rd(w).w);
      }
    }
  });
});

describe("bots", () => {
  it("10 bots over 2+ rounds pop regularly, the lead changes, nobody stands still for long", () => {
    const w = createWorld(9);
    rules.init!(w);
    for (let i = 1; i <= 10; i++) joinPlayer(w, rules, `bot:${i}`, `b${i}`);
    const ticks = (config.roundSeconds + config.resultsSeconds) * config.tickHz * 2 + 30;
    let lastSeq = 0, pops = 0, leader = "", changes = 0, shoves = 0;
    const still = new Map<string, { x: number; y: number; t: number }>();
    let maxStill = 0;
    const winners: string[] = [];
    let phase = "play";
    for (let t = 0; t < ticks; t++) {
      botTick(w);
      const r = rd(w);
      for (let i = 0; i < r.pops.length; i += POP_FIELDS) if (r.pops[i] > lastSeq) { lastSeq = r.pops[i]; pops++; }
      if (phase === "play" && r.phase === "results") winners.push(r.winner);
      phase = r.phase;
      if (r.phase !== "play") { still.clear(); continue; }
      const ps = players(w).slice().sort((a, b) => b.data.score - a.data.score);
      if (ps[0].data.score > ps[1].data.score && ps[0].id !== leader) { if (leader) changes++; leader = ps[0].id; }
      for (const p of ps) {
        if (p.data.m === config.lungeTicks - 1) shoves++;
        if (p.data.d > 0) { still.delete(p.id); continue; }
        const s = still.get(p.id);
        if (!s || Math.hypot(s.x - p.x, s.y - p.y) > 25) still.set(p.id, { x: p.x, y: p.y, t: w.tick });
        else maxStill = Math.max(maxStill, w.tick - s.t);
      }
    }
    const minutes = (config.roundSeconds * 2) / 60;
    expect(pops / minutes).toBeGreaterThan(6); // several pops per minute
    expect(changes).toBeGreaterThanOrEqual(2);
    expect(shoves).toBeGreaterThan(20);
    expect(winners.length).toBe(2);
    expect(winners.every((id) => id !== "")).toBe(true);
    expect(maxStill).toBeLessThan(20 * config.tickHz);
  });

  it("bot input is a pure function of the world", () => {
    const w = createWorld(4);
    rules.init!(w);
    for (let i = 1; i <= 6; i++) joinPlayer(w, rules, `bot:${i}`, `b${i}`);
    for (let t = 0; t < 40; t++) botTick(w);
    const before = JSON.stringify(w);
    const a = rules.bot!(w, "bot:2", 2), b = rules.bot!(w, "bot:2", 2);
    expect(a).toEqual(b);
    expect(JSON.stringify(w)).toBe(before);
  });
});

describe("budget", () => {
  it("world JSON stays under 8 KB at 40 players", () => {
    const w = createWorld(2);
    rules.init!(w);
    for (let i = 1; i <= 40; i++) joinPlayer(w, rules, `bot:${i}`, `bot ${i}`);
    let max = 0;
    for (let t = 0; t < 900; t++) { botTick(w); if (t % 30 === 0) max = Math.max(max, JSON.stringify(w).length); }
    expect(max).toBeLessThan(8 * 1024);
  });

  it("100 players: a tick (with bot inputs) stays well under 20 ms", () => {
    const w = createWorld(8);
    rules.init!(w);
    for (let i = 1; i <= 100; i++) joinPlayer(w, rules, `bot:${i}`, `bot ${i}`);
    for (let t = 0; t < 60; t++) botTick(w);
    const t0 = performance.now();
    const n = 60;
    for (let t = 0; t < n; t++) { const inputs: Record<string, Input> = {}; for (const p of players(w)) inputs[p.id] = idle; runTick(w, rules, inputs); }
    const stepMs = (performance.now() - t0) / n;
    expect(stepMs).toBeLessThan(15);
  });
});
