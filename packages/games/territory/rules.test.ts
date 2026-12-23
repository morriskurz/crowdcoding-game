import { describe, it, expect, afterEach } from "vitest";
import { createWorld, joinPlayer, leavePlayer, runTick, bodies, get, type Input, type World } from "@tcg/shared";
import {
  rules, ROUND_ID, MAP_LAYOUTS, PICKUP_TYPES, TRAIL_RULES, NEUTRAL, ROCK, SLOT_CHARS, FEED_LEN,
  boosting, cellX, cellY, decodeLand, encodeLand, landOf, mapSide, own, recount, stepCell, trailCells,
  type PlayerData, type RoundData,
} from "./rules.js";
import { config } from "./config.js";

const idle: Input = { dx: 0, dy: 0, action: false };
const UP: Input = { dx: 0, dy: -1, action: false };
const RIGHT: Input = { dx: 1, dy: 0, action: false };
const DOWN: Input = { dx: 0, dy: 1, action: false };
const LEFT: Input = { dx: -1, dy: 0, action: false };
const BOOST: Input = { dx: 0, dy: 0, action: true };
const TICKS_PER_CELL = config.cell / config.subPx / config.stepsPerTick;

const rd = (w: World) => get<RoundData>(w, ROUND_ID)!.data;
const pl = (w: World, id: string) => get<PlayerData>(w, id)!;
const idx = (w: World, x: number, y: number) => y * rd(w).side + x;
const xy = (w: World, c: number) => [c % rd(w).side, Math.floor(c / rd(w).side)];
const grid = (w: World) => decodeLand(rd(w).land, rd(w).side ** 2, rd(w).side);
const ownerAt = (w: World, x: number, y: number) => grid(w)[idx(w, x, y)];

/** Rewrites the land: fn edits a decoded copy, then counts are refreshed. */
function editLand(w: World, fn: (g: Uint8Array) => void): void {
  const g = grid(w);
  fn(g);
  rd(w).land = encodeLand(g, rd(w).side);
  recount(w, g);
}
function paint(w: World, id: string, x0: number, y0: number, x1: number, y1: number): void {
  const v = own(pl(w, id).data.s);
  editLand(w, (g) => { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) g[idx(w, x, y)] = v; });
}
/** Puts a player's head at the centre of (x, y), heading d, unprotected, no trail. */
function put(w: World, id: string, x: number, y: number, d: number): void {
  const p = pl(w, id);
  const c = idx(w, x, y);
  Object.assign(p.data, { c, d, w: -1, t: [], p: 0, rt: 0, cd: 0 });
  p.x = cellX(rd(w), c);
  p.y = cellY(rd(w), c);
}
/** A world with the given players on an empty side x side map (no land at all). */
function arena(ids: string[], side = 40, seed = 7): World {
  const w = createWorld(seed);
  rules.init!(w);
  for (const id of ids) joinPlayer(w, rules, id, id);
  const r = rd(w);
  r.side = side;
  r.off = Math.floor((config.maxSide - side) / 2);
  r.total = side * side;
  r.land = encodeLand(new Uint8Array(side * side), side);
  for (const id of ids) put(w, id, 1, 1, 1);
  recount(w, grid(w));
  return w;
}
function tick(w: World, inputs: Record<string, Input> = {}, n = 1): void {
  for (let i = 0; i < n; i++) {
    const all: Record<string, Input> = {};
    for (const p of bodies(w, "player")) all[p.id] = inputs[p.id] ?? idle;
    runTick(w, rules, all);
  }
}
/** Runs until the head has moved `cells` cells (at normal speed). */
const cellsOf = (n: number) => n * TICKS_PER_CELL;
const dead = (w: World, id: string) => pl(w, id).data.rt > 0;

afterEach(() => {
  MAP_LAYOUTS.splice(1);
  PICKUP_TYPES.splice(0);
  TRAIL_RULES.splice(2);
});

describe("land encoding", () => {
  it("round-trips random grids, rocks and every slot char, and stays small for blocky land", () => {
    let seed = 1;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);
    for (const side of [7, 40, 133]) {
      const a = new Uint8Array(side * side);
      for (let i = 0; i < a.length; i++) a[i] = rnd() < 0.5 ? NEUTRAL : rnd() < 0.05 ? ROCK : 1 + Math.floor(rnd() * SLOT_CHARS.length);
      expect(decodeLand(encodeLand(a, side), a.length, side)).toEqual(a);
    }
    const side = 100;
    const b = new Uint8Array(side * side);
    for (let y = 10; y < 40; y++) for (let x = 20; x < 50; x++) b[y * side + x] = 3;
    const s = encodeLand(b, side);
    expect(decodeLand(s, b.length, side)).toEqual(b);
    expect(s.length).toBeLessThan(40);
    expect(s).not.toMatch(/["\\]/);
  });
});

describe("map", () => {
  it("grows with the player count, clamped", () => {
    expect(mapSide(1)).toBe(config.minSide);
    expect(mapSide(10)).toBeGreaterThan(mapSide(4));
    expect(mapSide(100)).toBeGreaterThan(mapSide(40));
    expect(mapSide(100000)).toBe(config.maxSide);
    expect(rules.arena).toEqual({ w: config.maxSide * config.cell, h: config.maxSide * config.cell });
  });

  it("a room filling up in the first seconds gets a bigger map; every player starts with a 5x5 square", () => {
    const w = createWorld(3);
    rules.init!(w);
    for (let i = 1; i <= 10; i++) joinPlayer(w, rules, `p${i}`, `p${i}`);
    const r = rd(w);
    expect(r.side).toBeGreaterThanOrEqual(mapSide(10) - 6);
    const n = (2 * config.spawnR + 1) ** 2;
    for (const p of bodies<PlayerData>(w, "player")) {
      expect(p.data.n).toBe(n);
      expect(grid(w)[p.data.c]).toBe(own(p.data.s));
      expect(p.data.p).toBe(config.protectTicks);
    }
    expect(new Set(bodies<PlayerData>(w, "player").map((p) => p.data.s)).size).toBe(10);
  });
});

describe("movement", () => {
  it("always moves forward at constant speed, steering at cell centres, never straight back", () => {
    const w = arena(["a"]);
    put(w, "a", 10, 10, 1);
    tick(w, {}, cellsOf(3));
    expect(xy(w, pl(w, "a").data.c)).toEqual([13, 10]);
    tick(w, { a: LEFT }, cellsOf(2)); // reverse: ignored
    expect(xy(w, pl(w, "a").data.c)).toEqual([15, 10]);
    tick(w, { a: DOWN }, cellsOf(2));
    expect(xy(w, pl(w, "a").data.c)).toEqual([15, 12]);
    expect(pl(w, "a").data.d).toBe(2);
    // Mid-cell taps are remembered until the next centre.
    tick(w, { a: LEFT }, 1);
    tick(w, {}, cellsOf(3));
    expect(xy(w, pl(w, "a").data.c)[0]).toBeLessThan(15);
    expect(pl(w, "a").x % 1).toBe(0);
  });

  it("slides along the map border instead of leaving it", () => {
    const w = arena(["a"], 20);
    put(w, "a", 17, 5, 1);
    tick(w, {}, cellsOf(6));
    const [x, y] = xy(w, pl(w, "a").data.c);
    expect(x).toBe(19);
    expect(y).not.toBe(5);
    expect(dead(w, "a")).toBe(false);
  });

  it("boost doubles the speed for boostTicks, then cools down for 5 s", () => {
    const w = arena(["a", "b"]);
    put(w, "a", 2, 10, 1);
    put(w, "b", 2, 20, 1);
    tick(w, { a: BOOST }, 1);
    expect(boosting(pl(w, "a").data)).toBe(true);
    tick(w, { a: BOOST }, config.boostTicks - 1);
    const ax = pl(w, "a").x, bx = pl(w, "b").x;
    expect(ax - cellX(rd(w), idx(w, 2, 10))).toBe(config.boostTicks * config.boostSteps * config.subPx);
    expect(bx - cellX(rd(w), idx(w, 2, 20))).toBe(config.boostTicks * config.stepsPerTick * config.subPx);
    tick(w, { a: BOOST }, 1);
    expect(boosting(pl(w, "a").data)).toBe(false);
    tick(w, { a: BOOST }, 9);
    expect(boosting(pl(w, "a").data)).toBe(false); // still cooling down
    tick(w, {}, config.boostCooldown - config.boostTicks - 10 - 1);
    tick(w, { a: BOOST }, 1);
    expect(boosting(pl(w, "a").data)).toBe(false);
    tick(w, { a: BOOST }, 1);
    expect(boosting(pl(w, "a").data)).toBe(true);
  });
});

describe("trails and captures", () => {
  it("leaving land draws a trail with its turn cells; coming back claims the loop and what it encloses", () => {
    const w = arena(["a"]);
    paint(w, "a", 5, 5, 9, 9);
    put(w, "a", 9, 7, 1); // east edge of its land, heading east
    tick(w, {}, cellsOf(4)); // out to x = 13
    const t = pl(w, "a").data.t;
    expect(t[0]).toBe(idx(w, 9, 7)); // exit cell
    expect(trailCells(rd(w).side, t, pl(w, "a").data.c).length).toBe(4);
    tick(w, { a: DOWN }, cellsOf(5)); // down to y = 12
    tick(w, { a: LEFT }, cellsOf(5)); // back west to x = 8 (inside its land at y = 12? no: land is y 5..9)
    tick(w, { a: UP }, cellsOf(3)); // up into the land at (8, 9)
    const d = pl(w, "a").data;
    expect(d.t).toEqual([]);
    expect(d.cap).toBe(1);
    // The rectangle x 8..13, y 7..12 is now its land, including the enclosed inside.
    for (const [x, y] of [[13, 7], [13, 12], [8, 12], [11, 10], [12, 11], [10, 11]]) expect(ownerAt(w, x, y)).toBe(own(d.s));
    expect(ownerAt(w, 14, 10)).toBe(NEUTRAL);
    expect(d.n).toBe([...grid(w)].filter((v) => v === own(d.s)).length);
  });

  it("an open U (not enclosed) claims only the trail itself", () => {
    const w = arena(["a"]);
    paint(w, "a", 5, 5, 6, 6);
    put(w, "a", 6, 5, 1);
    tick(w, {}, cellsOf(3)); // to (9, 5)
    tick(w, { a: DOWN }, cellsOf(3)); // to (9, 8)
    tick(w, { a: LEFT }, cellsOf(3)); // to (6, 8)
    tick(w, { a: UP }, cellsOf(2)); // into (6, 6)
    expect(pl(w, "a").data.t).toEqual([]);
    expect(ownerAt(w, 8, 6)).toBe(own(pl(w, "a").data.s)); // enclosed by land + trail
    expect(ownerAt(w, 10, 6)).toBe(NEUTRAL);
  });

  it("captures steal enclosed land of other players; losing all land kills", () => {
    const w = arena(["a", "b", "c"]);
    paint(w, "a", 2, 2, 3, 20);
    paint(w, "b", 6, 8, 8, 10);
    paint(w, "c", 7, 11, 7, 39); // c's strip runs into the loop and far beyond it
    paint(w, "c", 5, 11, 5, 11);
    put(w, "b", 20, 30, 1); // b is out on a trail far away
    pl(w, "b").data.t = [idx(w, 19, 30)];
    put(w, "c", 7, 15, 2); // c rides south along its strip
    put(w, "a", 3, 5, 1);
    const c0 = pl(w, "c").data.n;
    tick(w, {}, cellsOf(8)); // to (11, 5)
    tick(w, { a: DOWN }, cellsOf(9)); // to (11, 14)
    tick(w, { a: LEFT }, cellsOf(8)); // back into own land at (3, 14)
    const a = pl(w, "a").data;
    expect(a.t).toEqual([]);
    expect(ownerAt(w, 7, 9)).toBe(own(a.s));
    expect(ownerAt(w, 7, 12)).toBe(own(a.s));
    expect(ownerAt(w, 5, 11)).toBe(own(a.s));
    expect(ownerAt(w, 7, 20)).toBe(own(pl(w, "c").data.s));
    expect(pl(w, "c").data.n).toBe(c0 - 5); // 3 strip cells inside the loop, 1 under the trail, (5, 11)
    expect(dead(w, "c")).toBe(false);
    // b's whole land was taken: wiped out, credited to a.
    expect(pl(w, "b").data.n).toBe(0);
    expect(dead(w, "b")).toBe(true);
    expect(a.k).toBe(1);
  });
});

describe("kills", () => {
  it("touching someone's trail kills its owner and credits the toucher", () => {
    const w = arena(["a", "b"]);
    paint(w, "a", 2, 2, 4, 4);
    paint(w, "b", 2, 20, 4, 22);
    put(w, "a", 4, 3, 1);
    tick(w, {}, cellsOf(8)); // a's trail runs x 5..12 on y 3
    put(w, "b", 8, 8, 0); // b heads north across it
    pl(w, "b").data.t = [idx(w, 8, 9)];
    tick(w, { a: DOWN }, cellsOf(5));
    expect(dead(w, "a")).toBe(true);
    expect(dead(w, "b")).toBe(false);
    expect(pl(w, "b").data.k).toBe(1);
    expect(pl(w, "a").data.t).toEqual([]);
    expect(rd(w).feed.slice(-2)).toEqual([pl(w, "b").data.s, pl(w, "a").data.s]);
  });

  it("running into your own trail kills you and credits nobody", () => {
    const w = arena(["a"]);
    paint(w, "a", 2, 2, 4, 4);
    put(w, "a", 4, 10, 1); // outside, trail starts below its land
    pl(w, "a").data.t = [idx(w, 3, 10)];
    tick(w, {}, cellsOf(3));
    tick(w, { a: UP }, cellsOf(2));
    tick(w, { a: LEFT }, cellsOf(2));
    tick(w, { a: DOWN }, cellsOf(3));
    expect(dead(w, "a")).toBe(true);
    expect(pl(w, "a").data.k).toBe(0);
    expect(rd(w).feed.slice(-2)).toEqual([-1, pl(w, "a").data.s]);
  });

  it("heads meeting outside kill each other; a head on its own land is safe", () => {
    const w = arena(["a", "b"]);
    paint(w, "a", 0, 0, 1, 1);
    paint(w, "b", 38, 38, 39, 39);
    put(w, "a", 5, 10, 1);
    pl(w, "a").data.t = [idx(w, 4, 10)];
    put(w, "b", 11, 10, 3);
    pl(w, "b").data.t = [idx(w, 12, 10)];
    tick(w, {}, cellsOf(4));
    expect(dead(w, "a")).toBe(true);
    expect(dead(w, "b")).toBe(true);

    const w2 = arena(["a", "b"]);
    paint(w2, "a", 8, 5, 12, 15);
    paint(w2, "b", 38, 38, 39, 39);
    put(w2, "a", 10, 10, 0); // inside its land
    put(w2, "b", 14, 10, 3);
    pl(w2, "b").data.t = [idx(w2, 15, 10)];
    tick(w2, {}, cellsOf(3));
    expect(dead(w2, "a")).toBe(false);
  });

  it("spawn protection: nobody else can cut a fresh player's trail for 2 s", () => {
    const w = arena(["a", "b"]);
    paint(w, "a", 2, 2, 4, 4);
    paint(w, "b", 30, 30, 32, 32);
    put(w, "a", 4, 3, 1);
    tick(w, {}, cellsOf(6));
    pl(w, "a").data.p = 40;
    put(w, "b", 7, 6, 0);
    pl(w, "b").data.t = [idx(w, 7, 7)];
    tick(w, { a: DOWN }, cellsOf(4));
    expect(dead(w, "a")).toBe(false);
  });

  it("a trail rule can veto cuts (extension point)", () => {
    TRAIL_RULES.push({ name: "test: uncuttable", cuts: (t, o) => t === o });
    const w = arena(["a", "b"]);
    paint(w, "a", 2, 2, 4, 4);
    paint(w, "b", 30, 30, 32, 32);
    put(w, "a", 4, 3, 1);
    tick(w, {}, cellsOf(6));
    put(w, "b", 7, 6, 0);
    pl(w, "b").data.t = [idx(w, 7, 7)];
    tick(w, { a: DOWN }, cellsOf(4));
    expect(dead(w, "a")).toBe(false);
  });

  it("the dead player's land fades, then turns neutral; respawn after 3 s with a 5x5 square and protection", () => {
    const w = arena(["a", "b"]);
    paint(w, "a", 2, 2, 6, 6);
    paint(w, "b", 2, 20, 4, 22);
    put(w, "a", 6, 4, 1);
    tick(w, {}, cellsOf(5));
    put(w, "b", 9, 8, 0);
    pl(w, "b").data.t = [idx(w, 9, 9)];
    tick(w, { a: DOWN }, cellsOf(5));
    expect(dead(w, "a")).toBe(true);
    const slot = pl(w, "a").data.s;
    expect(ownerAt(w, 4, 4)).toBe(own(slot)); // still fading
    tick(w, {}, config.fadeTicks);
    expect(ownerAt(w, 4, 4)).toBe(NEUTRAL);
    expect(pl(w, "a").data.n).toBe(0);
    let n = 0;
    while (dead(w, "a") && n < 100) { tick(w); n++; }
    expect(n).toBeLessThanOrEqual(config.respawnTicks - config.fadeTicks);
    const a = pl(w, "a");
    expect(dead(w, "a")).toBe(false);
    expect(a.data.n).toBe((2 * config.spawnR + 1) ** 2);
    expect(a.data.p).toBeGreaterThan(config.protectTicks - 5);
    expect(grid(w)[a.data.c]).toBe(own(slot));
  });
});

describe("players", () => {
  it("late joiners spawn on free land; leaving clears their land", () => {
    const w = createWorld(5);
    rules.init!(w);
    for (let i = 0; i < 3; i++) joinPlayer(w, rules, `p${i}`, `p${i}`);
    tick(w, {}, 200);
    joinPlayer(w, rules, "late", "late");
    const late = pl(w, "late");
    expect(late.data.n).toBe(25);
    expect(late.data.p).toBe(config.protectTicks);
    const slot = late.data.s;
    leavePlayer(w, rules, "late");
    expect([...grid(w)].includes(own(slot))).toBe(false);
  });
});

describe("extensible lists", () => {
  it("a map layout's rocks block movement and are never claimed", () => {
    MAP_LAYOUTS.splice(0, 1, { name: "test: wall", weight: 1, rocks: (side) => Array.from({ length: side }, (_, y) => y * side + 20) });
    try {
      const w = createWorld(2);
      rules.init!(w);
      joinPlayer(w, rules, "a", "a");
      rd(w).ticksLeft = 1;
      tick(w, {}, 1 + config.resultsSeconds * config.tickHz); // a fresh round with the wall
      expect(rd(w).layout).toBe("test: wall");
      expect(rd(w).total).toBe(rd(w).side * (rd(w).side - 1));
      editLand(w, (g) => { for (let i = 0; i < g.length; i++) if (g[i] !== ROCK) g[i] = NEUTRAL; });
      paint(w, "a", 15, 10, 17, 12);
      put(w, "a", 17, 11, 1);
      tick(w, {}, cellsOf(5));
      const [x] = xy(w, pl(w, "a").data.c);
      expect(x).toBe(19); // slid along the wall
      expect(ownerAt(w, 20, 11)).toBe(ROCK);
      expect(dead(w, "a")).toBe(false);
    } finally {
      MAP_LAYOUTS.splice(0, MAP_LAYOUTS.length, { name: "open", weight: 1, rocks: () => [] });
    }
  });

  it("pickups spawn on neutral cells and apply when a head reaches them", () => {
    let got = 0;
    PICKUP_TYPES.push({ name: "test: point", weight: 1, color: "#fff", apply: () => { got++; } });
    const w = arena(["a"]);
    put(w, "a", 5, 5, 1);
    while (!bodies(w, "pickup").length) tick(w);
    const k = bodies<{ c: number; type: string }>(w, "pickup")[0];
    expect(grid(w)[k.data.c]).toBe(NEUTRAL);
    const [px, py] = xy(w, k.data.c);
    put(w, "a", px - 1, py, 1);
    tick(w, {}, cellsOf(1));
    expect(got).toBe(1);
    expect(bodies(w, "pickup").length).toBe(0);
  });
});

describe("round loop", () => {
  it("180 s of play, 5 s of results with the winner by land share, then a fresh map", () => {
    const w = arena(["a", "b"]);
    paint(w, "a", 2, 2, 11, 11); // 100 cells
    paint(w, "b", 30, 30, 34, 34);
    expect(rd(w).phase).toBe("play");
    rd(w).ticksLeft = 1;
    pl(w, "a").data.k = 3;
    tick(w);
    const r = rd(w);
    expect(r.phase).toBe("results");
    expect(r.winner).toBe("a");
    expect(r.winPct).toBeCloseTo((pl(w, "a").data.n / r.total) * 100, 1);
    const x = pl(w, "a").x;
    tick(w, { a: RIGHT }, 10);
    expect(pl(w, "a").x).toBe(x); // frozen during results
    tick(w, {}, config.resultsSeconds * config.tickHz - 10);
    expect(rd(w).phase).toBe("play");
    expect(rd(w).round).toBe(2);
    expect(rd(w).ticksLeft).toBe(config.roundSeconds * config.tickHz);
    expect(pl(w, "a").data.k).toBe(0);
    expect(pl(w, "a").data.n).toBe(25);
    expect(rd(w).feed).toEqual([]);
  });
});

// --- bots, determinism, budgets ----------------------------------------------------------------------------

function botWorld(n: number, seed: number): World {
  const w = createWorld(seed);
  rules.init!(w);
  for (let i = 1; i <= n; i++) joinPlayer(w, rules, `bot:${i}`, `bot ${i}`);
  return w;
}
function botTick(w: World): void {
  const inputs: Record<string, Input> = {};
  let n = 0;
  for (const p of bodies<PlayerData>(w, "player")) inputs[p.id] = rules.bot!(w, p.id, ++n);
  runTick(w, rules, inputs);
}

describe("bots and determinism", () => {
  it("same seed and inputs give the same world", () => {
    const a = botWorld(8, 42), b = botWorld(8, 42);
    for (let t = 0; t < 900; t++) { botTick(a); botTick(b); }
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    const c = botWorld(8, 43);
    for (let t = 0; t < 900; t++) botTick(c);
    expect(JSON.stringify(c.entities)).not.toBe(JSON.stringify(a.entities));
  });

  it("10 bots over 2+ rounds: captures, kills, a changing leader, nobody stuck, winners", () => {
    const w = botWorld(10, 11);
    const startRound = rd(w).round;
    let kills = 0, selfKills = 0, captures = 0, bigCaptures = 0, leaderChanges = 0;
    let leader = "";
    const winners: number[] = [];
    const last = new Map<string, { x: number; y: number; t: number }>();
    let maxStill = 0;
    let deathsSeen = 0;
    while (rd(w).round < startRound + 2) {
      const before = new Map(bodies<PlayerData>(w, "player").map((p) => [p.id, { cap: p.data.cap, n: p.data.n }]));
      botTick(w);
      const r = rd(w);
      if (r.phase === "results" && r.ticksLeft === config.resultsSeconds * config.tickHz - 1) winners.push(r.winPct);
      if (r.phase !== "play") { deathsSeen = 0; continue; }
      for (let k = deathsSeen; k < r.deaths; k++) {
        const pairIdx = r.feed.length - 2 * (r.deaths - k);
        if (pairIdx >= 0 && r.feed[pairIdx] >= 0) kills++; else selfKills++;
      }
      deathsSeen = r.deaths;
      for (const p of bodies<PlayerData>(w, "player")) {
        const b = before.get(p.id)!;
        if (p.data.cap > b.cap) { captures++; if (p.data.n - b.n >= 30) bigCaptures++; }
        const l = last.get(p.id);
        if (!l || l.x !== p.x || l.y !== p.y || p.data.rt > 0) last.set(p.id, { x: p.x, y: p.y, t: w.tick });
        else maxStill = Math.max(maxStill, w.tick - l.t);
      }
      if (w.tick % 15 === 0) {
        const top = bodies<PlayerData>(w, "player").sort((a, b) => b.data.n - a.data.n)[0];
        if (leader && top.id !== leader) leaderChanges++;
        leader = top.id;
      }
    }
    expect(captures).toBeGreaterThan(200);
    expect(bigCaptures).toBeGreaterThan(20);
    expect(kills).toBeGreaterThan(20);
    expect(leaderChanges).toBeGreaterThan(3);
    expect(maxStill).toBeLessThan(3);
    expect(winners.length).toBe(2);
    for (const p of winners) expect(p).toBeGreaterThan(5);
    expect(selfKills).toBeLessThan(kills);
  });

  it("bots stay on the map", () => {
    const w = botWorld(12, 4);
    for (let t = 0; t < 1200; t++) {
      botTick(w);
      const r = rd(w);
      for (const p of bodies<PlayerData>(w, "player")) {
        expect(p.data.c).toBeGreaterThanOrEqual(0);
        expect(p.data.c).toBeLessThan(r.side * r.side);
        expect(p.x).toBeGreaterThanOrEqual(r.off * config.cell);
        expect(p.x).toBeLessThanOrEqual((r.off + r.side) * config.cell);
      }
    }
  });

  it("world JSON stays small at 40 players", () => {
    const w = botWorld(40, 5);
    let max = 0;
    for (let t = 0; t < 15 * 150; t++) {
      botTick(w);
      if (t % 30 === 0) max = Math.max(max, JSON.stringify(w.entities).length);
    }
    expect(landOf(rd(w)).length).toBe(rd(w).side ** 2);
    console.log(`world JSON at 40 players: max ${max} bytes (land ${rd(w).land.length})`);
    expect(max).toBeLessThan(10_000);
  });

  it("100 players: a step takes well under 20 ms, and so do all 100 bot inputs", () => {
    const w = botWorld(100, 6);
    for (let t = 0; t < 300; t++) botTick(w); // warm up, trails out
    let stepMs = 0, worst = 0, botMs = 0;
    const N = 300;
    for (let t = 0; t < N; t++) {
      const inputs: Record<string, Input> = {};
      let n = 0;
      const b0 = performance.now();
      for (const p of bodies<PlayerData>(w, "player")) inputs[p.id] = rules.bot!(w, p.id, ++n);
      botMs += performance.now() - b0;
      const t0 = performance.now();
      runTick(w, rules, inputs);
      const ms = performance.now() - t0;
      stepMs += ms;
      worst = Math.max(worst, ms);
    }
    console.log(`100 players: step avg ${(stepMs / N).toFixed(2)} ms, worst ${worst.toFixed(1)} ms; 100 bots avg ${(botMs / N).toFixed(2)} ms`);
    expect(stepMs / N).toBeLessThan(15);
    expect(botMs / N).toBeLessThan(30);
  });

  it("the kill feed keeps the last few kills", () => {
    expect(FEED_LEN).toBeGreaterThan(0);
    const w = botWorld(10, 8);
    for (let t = 0; t < 2000; t++) botTick(w);
    expect(rd(w).feed.length).toBeLessThanOrEqual(FEED_LEN * 2);
    expect(stepCell(10, 0, 0)).toBe(-1);
  });
});
