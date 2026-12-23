import { describe, it, expect } from "vitest";
import { createWorld, joinPlayer, leavePlayer, runTick, bodies, get, type Input, type World } from "@tcg/shared";
import {
  rules, ROUND_ID, ALIVE, FALLING, GHOST, CX, CY, PLATFORM_SHAPES, HAZARD_TYPES, DASH_TYPES,
  edgeOf, platformRadius, sinCos, pickWinner,
  type PlayerData, type RoundData,
} from "./rules.js";
import { config } from "./config.js";

const idle: Input = { dx: 0, dy: 0, action: false };
const rd = (w: World) => get<RoundData>(w, ROUND_ID)!.data;
const pl = (w: World, id: string) => get<PlayerData>(w, id)!;
const HZ = config.tickHz;

function tick(w: World, inputs: Record<string, Input> = {}, n = 1): void {
  for (let i = 0; i < n; i++) {
    const all: Record<string, Input> = {};
    for (const p of bodies(w, "player")) all[p.id] = inputs[p.id] ?? idle;
    runTick(w, rules, all);
  }
}

/** A world with these players, unprotected, at the given offsets from the centre. */
function arena(players: Record<string, [number, number]>, seed = 7): World {
  const w = createWorld(seed);
  rules.init!(w);
  for (const id of Object.keys(players)) joinPlayer(w, rules, id, id);
  for (const [id, [x, y]] of Object.entries(players)) put(w, id, x, y);
  return w;
}

function put(w: World, id: string, x: number, y: number): void {
  const p = pl(w, id);
  p.x = CX + x; p.y = CY + y; p.vx = 0; p.vy = 0;
  p.data.s = ALIVE; p.data.t = 0; p.data.c = 0; p.data.cd = 0;
}

/** Hold action for `ticks` ticks with a stick direction, then release (one tick). */
function dash(w: World, id: string, ticks: number, dx = 1, dy = 0, others: Record<string, Input> = {}): void {
  for (let i = 0; i < ticks; i++) tick(w, { ...others, [id]: { dx, dy, action: true } });
  tick(w, { ...others, [id]: { dx, dy, action: false } });
}

function runBots(w: World, ids: string[], ticks: number, onTick?: () => void): void {
  for (let t = 0; t < ticks; t++) {
    const inputs: Record<string, Input> = {};
    ids.forEach((id, i) => { if (get(w, id)) inputs[id] = rules.bot!(w, id, i + 1); });
    runTick(w, rules, inputs);
    onTick?.();
  }
}

function botWorld(n: number, seed: number): { w: World; ids: string[] } {
  const w = createWorld(seed);
  rules.init!(w);
  const ids: string[] = [];
  for (let i = 1; i <= n; i++) { ids.push(`bot:${i}`); joinPlayer(w, rules, `bot:${i}`, `bot ${i}`); }
  return { w, ids };
}

describe("platform", () => {
  it("is a circle in the middle of the arena whose radius grows with the player count", () => {
    expect(PLATFORM_SHAPES[0].name).toBe("circle");
    expect(platformRadius(10)).toBeGreaterThan(platformRadius(4));
    expect(platformRadius(100)).toBeGreaterThan(platformRadius(40));
    expect(platformRadius(100) + config.lavaRing).toBeLessThan(config.arena / 2);
    expect(rules.arena).toEqual({ w: config.arena, h: config.arena });
    const w = arena({ a: [0, 0], b: [50, 0] });
    expect(edgeOf(rd(w), CX, CY)).toBeCloseTo(rd(w).R);
    expect(edgeOf(rd(w), CX + rd(w).R + 10, CY)).toBeCloseTo(-10);
  });

  it("extensible lists: one shape, no hazards, one dash type on day one", () => {
    expect(PLATFORM_SHAPES.length).toBeGreaterThanOrEqual(1);
    expect(HAZARD_TYPES).toEqual([]);
    expect(DASH_TYPES[0].name).toBe("ram");
  });

  it("sinCos matches Math.cos/sin closely", () => {
    for (const a of [0, 0.5, 1.7, 3.1, -2.4, 9.9]) {
      const [c, s] = sinCos(a);
      expect(c).toBeCloseTo(Math.cos(a), 9);
      expect(s).toBeCloseTo(Math.sin(a), 9);
    }
  });

  it("shrinks steadily in the last 30 s, down to shrinkTo", () => {
    const w = arena({ a: [0, 0], b: [60, 0] });
    const R0 = rd(w).R0;
    rd(w).ticksLeft = config.shrinkSeconds * HZ + 1;
    tick(w);
    expect(rd(w).R).toBe(R0);
    tick(w, {}, 15 * HZ);
    expect(rd(w).R).toBeLessThan(R0 * 0.8);
    expect(rd(w).R).toBeGreaterThan(R0 * config.shrinkTo);
  });
});

describe("movement", () => {
  it("accelerates quickly to walking speed, slides a little, reverses snappily", () => {
    const w = arena({ a: [0, 0], b: [0, 150] });
    tick(w, { a: { dx: 1, dy: 0, action: false } }, 4);
    expect(pl(w, "a").vx).toBeCloseTo(config.walkSpeed, 0);
    tick(w, { a: { dx: 1, dy: 0, action: false } }, 4);
    const x = pl(w, "a").x;
    tick(w, {}, 2);
    expect(pl(w, "a").x).toBeGreaterThan(x + 3); // slide
    put(w, "a", 0, 0);
    tick(w, { a: { dx: 1, dy: 0, action: false } }, 6);
    tick(w, { a: { dx: -1, dy: 0, action: false } }, 4);
    expect(pl(w, "a").vx).toBeLessThan(0); // reversed within 4 ticks
  });

  it("charging slows walking down", () => {
    const w = arena({ a: [0, 0], b: [0, 150] });
    tick(w, { a: { dx: 1, dy: 0, action: true } }, 8);
    expect(pl(w, "a").data.c).toBe(8);
    expect(Math.abs(pl(w, "a").vx)).toBeLessThanOrEqual(config.walkSpeed * config.chargeWalk + 0.1);
  });
});

describe("dash", () => {
  it("longer charge = faster ram, in the stick direction; then a cooldown", () => {
    const w = arena({ a: [-100, 0], b: [0, 150] });
    dash(w, "a", 1, 0, -1);
    const short = Math.hypot(pl(w, "a").vx, pl(w, "a").vy);
    expect(pl(w, "a").vy).toBeLessThan(0);
    expect(short).toBeGreaterThan(config.dashMin * 0.8);
    expect(pl(w, "a").data.cd).toBeGreaterThan(0);
    // No new charge during the cooldown.
    tick(w, { a: { dx: 0, dy: 0, action: true } });
    expect(pl(w, "a").data.c).toBe(0);
    put(w, "a", -100, 0);
    dash(w, "a", config.chargeMax, 0, 1);
    const full = Math.hypot(pl(w, "a").vx, pl(w, "a").vy);
    expect(full).toBeGreaterThan(short + 8);
    expect(pl(w, "a").vy).toBeGreaterThan(0);
  });

  it("with the stick idle the dash goes the way the player faces", () => {
    const w = arena({ a: [0, 0], b: [0, 150] });
    tick(w, { a: { dx: -1, dy: 0, action: false } });
    dash(w, "a", 5, 0, 0);
    expect(pl(w, "a").vx).toBeLessThan(-config.dashMin * 0.8);
  });
});

describe("collisions", () => {
  it("a dasher ramming a standing player stops and the victim flies (hit credited)", () => {
    const w = arena({ a: [-120, 0], b: [0, 0] });
    dash(w, "a", config.chargeMax, 1, 0);
    let hit = false;
    for (let i = 0; i < 12 && !hit; i++) { tick(w); hit = pl(w, "b").vx > 10; }
    expect(hit).toBe(true);
    expect(pl(w, "b").vx).toBeGreaterThan(config.dashMax * 0.8);
    expect(Math.abs(pl(w, "a").vx)).toBeLessThan(5);
    expect(pl(w, "b").data.h).toBe("a");
  });

  it("hits depend on speed: a walking bump only shoves softly", () => {
    const w = arena({ a: [-60, 0], b: [0, 0] });
    for (let i = 0; i < 20; i++) tick(w, { a: { dx: 1, dy: 0, action: false } });
    expect(pl(w, "b").vx).toBeLessThan(config.walkSpeed + 1);
    expect(pl(w, "b").data.h).toBeUndefined();
  });

  it("two dashers colliding head-on both bounce back", () => {
    const w = arena({ a: [-100, 0], b: [100, 0] });
    for (let i = 0; i < 8; i++) tick(w, { a: { dx: 1, dy: 0, action: true }, b: { dx: -1, dy: 0, action: true } });
    tick(w, { a: { dx: 1, dy: 0, action: false }, b: { dx: -1, dy: 0, action: false } });
    for (let i = 0; i < 10; i++) tick(w);
    expect(pl(w, "a").vx).toBeLessThan(-3);
    expect(pl(w, "b").vx).toBeGreaterThan(3);
    expect(pl(w, "a").data.h).toBe("b");
    expect(pl(w, "b").data.h).toBe("a");
  });

  it("spawn protection: protected players pass through and cannot be rammed", () => {
    const w = arena({ a: [-120, 0], b: [0, 0] });
    pl(w, "b").data.t = 40;
    dash(w, "a", config.chargeMax, 1, 0);
    tick(w, {}, 8);
    expect(Math.abs(pl(w, "b").vx)).toBeLessThan(1);
  });
});

describe("falling and knockouts", () => {
  it("leaving the platform makes you fall, then a lava ghost; the knockout goes to the hitter within 3 s", () => {
    const w = arena({ a: [0, 0], b: [0, 0], c: [0, 200] });
    const R = rd(w).R;
    put(w, "a", R - 140, 0);
    put(w, "b", R - 100, 0);
    dash(w, "a", config.chargeMax, 1, 0);
    let fell = false;
    for (let i = 0; i < 40 && !fell; i++) { tick(w); fell = pl(w, "b").data.s === FALLING; }
    expect(fell).toBe(true);
    expect(pl(w, "a").data.k).toBe(1);
    tick(w, {}, config.fallTicks + 1);
    expect(pl(w, "b").data.s).toBe(GHOST);
  });

  it("an old hit (more than 3 s ago) earns nothing; walking off yourself scores nobody", () => {
    const w = arena({ a: [0, 0], b: [0, 0], c: [0, -150] });
    const R = rd(w).R;
    put(w, "b", R - 10, 0);
    pl(w, "b").data.h = "a";
    pl(w, "b").data.ht = w.tick - config.creditTicks - 5;
    tick(w, { b: { dx: 1, dy: 0, action: false } }, 10);
    expect(pl(w, "b").data.s).not.toBe(ALIVE);
    expect(pl(w, "a").data.k).toBe(0);
    expect(pl(w, "b").data.h).toBeUndefined();
  });

  it("ghosts stay in the lava ring, reaching one body length onto the platform", () => {
    const w = arena({ a: [0, 0], b: [0, 0], g: [0, 0] });
    const g = pl(w, "g");
    g.data.s = GHOST;
    g.x = CX; g.y = CY;
    tick(w, { g: { dx: -1, dy: 0, action: false } });
    expect(edgeOf(rd(w), g.x, g.y)).toBeLessThanOrEqual(config.ghostReach + 0.1);
    for (let i = 0; i < 60; i++) tick(w, { g: { dx: 1, dy: 0, action: false } });
    expect(edgeOf(rd(w), g.x, g.y)).toBeGreaterThanOrEqual(-config.lavaRing - 0.1);
    // Faster than walking.
    expect(config.ghostSpeed).toBeGreaterThan(config.walkSpeed);
  });

  it("a ghost touching a living player on the edge pulls them in and scores the knockout", () => {
    const w = arena({ a: [0, 0], b: [0, -100], g: [0, 0] });
    const R = rd(w).R;
    put(w, "a", R - 40, 0);
    const g = pl(w, "g");
    g.data.s = GHOST; g.data.t = 0;
    g.x = CX + R + 30; g.y = CY;
    let pulled = false;
    for (let i = 0; i < 20 && !pulled; i++) { tick(w, { g: { dx: -1, dy: 0, action: false } }); pulled = pl(w, "a").data.h === "g"; }
    expect(pulled).toBe(true);
    for (let i = 0; i < 20; i++) tick(w);
    expect(pl(w, "a").data.s).not.toBe(ALIVE);
    expect(pl(w, "g").data.k).toBe(1);
  });

  it("every joiner gets the least used colour: 12 players, 12 different colours", () => {
    const { w } = botWorld(12, 2);
    const cols = new Set(bodies<PlayerData>(w, "player").map((p) => p.data.cl));
    expect(cols.size).toBe(config.colors);
  });

  it("a player joining mid-round starts as a ghost", () => {
    const w = arena({ a: [0, 0], b: [100, 0], c: [-100, 0] });
    tick(w, {}, config.lateJoinTicks + 5);
    joinPlayer(w, rules, "late", "late");
    expect(pl(w, "late").data.s).toBe(GHOST);
  });
});

describe("round loop", () => {
  it("last one standing wins, 5 s of results, then everyone is back on the platform protected", () => {
    const w = arena({ a: [0, 0], b: [0, 0], c: [0, 0] });
    const R = rd(w).R;
    put(w, "a", 0, 0);
    put(w, "b", R + 5, 0);
    put(w, "c", -R - 5, 0);
    pl(w, "b").data.h = "a"; pl(w, "b").data.ht = w.tick;
    tick(w);
    expect(rd(w).phase).toBe("results");
    expect(rd(w).winner).toBe("a");
    expect(pl(w, "a").data.w).toBe(1);
    tick(w, {}, config.resultsSeconds * HZ);
    expect(rd(w).phase).toBe("play");
    for (const id of ["a", "b", "c"]) {
      const p = pl(w, id);
      expect(p.data.s).toBe(ALIVE);
      expect(p.data.k).toBe(0);
      expect(p.data.t).toBeGreaterThan(0);
      expect(edgeOf(rd(w), p.x, p.y)).toBeGreaterThan(30);
    }
    // Evenly spaced: nobody overlaps.
    const ps = bodies<PlayerData>(w, "player");
    for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++) expect(Math.hypot(ps[i].x - ps[j].x, ps[i].y - ps[j].y)).toBeGreaterThan(40);
  });

  it("final duel: when two of four or more are left, the clock jumps to just before the shrink", () => {
    const w = arena({ a: [0, 0], b: [0, 0], c: [0, 0], d: [0, 0] });
    const R = rd(w).R;
    put(w, "a", -40, 0); put(w, "b", 40, 0); put(w, "c", R + 5, 0); put(w, "d", -R - 5, 0);
    rd(w).start = 4;
    tick(w);
    expect(rd(w).phase).toBe("play");
    expect(rd(w).ticksLeft).toBe((config.shrinkSeconds + config.duelLeadSeconds) * HZ);
  });

  it("time-out: most knockouts among the living wins; a tie goes to the survivor nearest the centre", () => {
    const w = arena({ a: [0, 0], b: [0, 0], c: [0, 0] });
    put(w, "a", 40, 0); put(w, "b", 10, 0); put(w, "c", -40, 0);
    pl(w, "a").data.k = 2; pl(w, "b").data.k = 1;
    rd(w).ticksLeft = 1;
    tick(w);
    expect(rd(w).phase).toBe("results");
    expect(rd(w).winner).toBe("a");
    const w2 = arena({ a: [100, 0], b: [10, 0], c: [-50, 50] });
    put(w2, "a", 100, 0); put(w2, "b", 10, 0); put(w2, "c", -50, 50);
    expect(pickWinner(w2, rd(w2))).toBe("b");
  });

  it("time-out tie among the living: a ghost strictly ahead on knockouts takes it", () => {
    const w = arena({ a: [100, 0], b: [10, 0], g: [0, 0] });
    put(w, "a", 100, 0); put(w, "b", 10, 0);
    pl(w, "a").data.k = 1; pl(w, "b").data.k = 1;
    pl(w, "g").data.s = GHOST; pl(w, "g").data.k = 3;
    expect(pickWinner(w, rd(w))).toBe("g");
  });

  it("a solo player keeps playing; a second player starts a fresh round", () => {
    const w = createWorld(3);
    rules.init!(w);
    joinPlayer(w, rules, "a", "a");
    tick(w, {}, 30);
    expect(rd(w).phase).toBe("play");
    const r0 = rd(w).round;
    joinPlayer(w, rules, "b", "b");
    expect(rd(w).round).toBe(r0 + 1);
    expect(pl(w, "b").data.s).toBe(ALIVE);
    leavePlayer(w, rules, "b");
    tick(w);
    expect(rd(w).phase).toBe("results");
  });
});

describe("bots and determinism", () => {
  function run(seed: number): string {
    const { w, ids } = botWorld(10, seed);
    runBots(w, ids, 900);
    return JSON.stringify(w);
  }

  it("same seed and inputs give the same world", () => {
    expect(run(5)).toBe(run(5));
    expect(run(5)).not.toBe(run(6));
  });

  it("10 bots play 2+ full rounds: knockouts, ghost pulls, last-one-standing winners, nobody stuck", () => {
    for (const seed of [1, 2]) {
      const { w, ids } = botWorld(10, seed);
      const results: { secs: number; winner: string; alive: number }[] = [];
      let start = w.tick, kos = 0, ghostKos = 0;
      const prevS: Record<string, number> = {};
      const still: Record<string, number> = {};
      let maxStill = 0;
      const last: Record<string, [number, number]> = {};
      runBots(w, ids, 15 * 60 * 4, () => {
        const r = rd(w);
        for (const p of bodies<PlayerData>(w, "player")) {
          if (prevS[p.id] === ALIVE && p.data.s === FALLING && p.data.h) {
            kos++;
            if (get<PlayerData>(w, p.data.h)?.data.s === GHOST) ghostKos++;
          }
          prevS[p.id] = p.data.s;
          const [lx, ly] = last[p.id] ?? [0, 0];
          if (r.phase === "play" && p.data.s !== FALLING && Math.hypot(p.x - lx, p.y - ly) < 0.5) still[p.id] = (still[p.id] ?? 0) + 1;
          else still[p.id] = 0;
          maxStill = Math.max(maxStill, still[p.id]);
          last[p.id] = [p.x, p.y];
        }
        if (r.phase === "results" && r.ticksLeft === config.resultsSeconds * HZ) {
          results.push({ secs: (w.tick - start) / HZ, winner: r.winner, alive: bodies<PlayerData>(w, "player").filter((p) => p.data.s === ALIVE).length });
        }
        if (r.phase === "play" && r.ticksLeft === config.roundSeconds * HZ) start = w.tick;
      });
      expect(results.length).toBeGreaterThanOrEqual(2);
      expect(kos).toBeGreaterThan(results.length * 4);
      expect(ghostKos).toBeGreaterThan(0);
      const lastStanding = results.filter((r) => r.alive === 1).length;
      expect(lastStanding).toBeGreaterThanOrEqual(Math.ceil(results.length / 2));
      for (const r of results) expect(r.winner).not.toBe("");
      expect(maxStill).toBeLessThan(3 * HZ);
      for (const p of bodies(w, "player")) {
        expect(p.x).toBeGreaterThan(0); expect(p.y).toBeGreaterThan(0);
        expect(p.x).toBeLessThan(config.arena); expect(p.y).toBeLessThan(config.arena);
      }
    }
  });

  it("world JSON stays under 8 KB with 40 players", () => {
    const { w, ids } = botWorld(40, 3);
    let max = 0;
    runBots(w, ids, 900, () => { if (w.tick % 10 === 0) max = Math.max(max, JSON.stringify(w.entities).length); });
    expect(max).toBeLessThan(8192);
  });

  it("100 players: a tick takes well under 20 ms", () => {
    const { w, ids } = botWorld(100, 4);
    runBots(w, ids, 30);
    const t0 = performance.now();
    runBots(w, ids, 150);
    const per = (performance.now() - t0) / 150;
    expect(per).toBeLessThan(20);
    expect(bodies(w, "player").length).toBe(100);
  });
});
