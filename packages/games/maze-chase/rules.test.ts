import { describe, it, expect } from "vitest";
import { createWorld, joinPlayer, leavePlayer, runTick, bodies, get, type Input, type World } from "@tcg/shared";
import {
  rules, buildMaze, mazeOf, mazeDims, packBits, bitGet, bitSet, centre, cellOf, orbList, runnerTarget, POWER_UPS, PIECE_TYPES, ROUND_ID,
  type PlayerData, type RoundData,
} from "./rules.js";
import { config } from "./config.js";

const idle: Input = { dx: 0, dy: 0, action: false };
const R: Input = { dx: 1, dy: 0, action: false };
const L: Input = { dx: -1, dy: 0, action: false };
const U: Input = { dx: 0, dy: -1, action: false };
const D: Input = { dx: 0, dy: 1, action: false };

const rd = (w: World) => get<RoundData>(w, ROUND_ID)!.data;
const pl = (w: World, id: string) => get<PlayerData>(w, id)!;
const cellXY = (w: World, id: string) => [cellOf(pl(w, id).x), cellOf(pl(w, id).y)];

/**
 * A hand-made maze. '#' wall, '.' floor with a pellet, ' ' empty floor, '=' tunnel mouth, 'P' pen
 * (the first P is also the door), 'o' power orb spot.
 */
const TEST_MAZE = [
  "###############",
  "#o............#",
  "#.###.###.###.#",
  "=......#......=",
  "#.###.#P#.###.#",
  "#.............#",
  "#.###.###.###.#",
  "#.............#",
  "###############",
];

function setMaze(w: World, rows: string[] = TEST_MAZE): void {
  const r = rd(w);
  const cols = rows[0].length, n = rows.length;
  const wall: number[] = [], pel: number[] = [], marks: string[] = [], orbs: number[] = [];
  let pen = -1;
  rows.forEach((row, y) => [...row].forEach((ch, x) => {
    const c = y * cols + x;
    wall.push(ch === "#" ? 1 : 0);
    pel.push(ch === "." ? 1 : 0);
    if (ch === "=") marks.push(`=${c}`);
    if (ch === "P" && pen < 0) pen = c;
    if (ch === "o") orbs.push(c, 0, 0);
  }));
  r.cols = cols;
  r.rows = n;
  r.walls = packBits(wall);
  r.pellets = packBits(pel);
  r.marks = marks.join(",");
  r.pen = [pen % cols, Math.floor(pen / cols), pen % cols, Math.floor(pen / cols)];
  r.door = pen;
  r.orbs = orbs;
}

/** A world on the test maze with the given players: [cx, cy, runner?]. Nobody protected. */
function arena(ps: Record<string, [number, number, boolean?]>, seed = 7): World {
  const w = createWorld(seed);
  rules.init!(w);
  for (const id of Object.keys(ps)) joinPlayer(w, rules, id, id);
  setMaze(w);
  for (const [id, [cx, cy, run]] of Object.entries(ps)) put(w, id, cx, cy, run === true);
  return w;
}

function put(w: World, id: string, cx: number, cy: number, run = false): void {
  const p = pl(w, id);
  p.x = centre(cx);
  p.y = centre(cy);
  p.data.run = run;
  p.data.safe = 0;
  p.data.dir = -1;
  p.data.want = -1;
  p.data.fear = 0;
  p.data.out = 0;
}

function tick(w: World, inputs: Record<string, Input> = {}, n = 1): void {
  for (let i = 0; i < n; i++) {
    const all: Record<string, Input> = {};
    for (const p of bodies(w, "player")) all[p.id] = inputs[p.id] ?? idle;
    runTick(w, rules, all);
  }
}

function botTick(w: World): void {
  const all: Record<string, Input> = {};
  bodies(w, "player").forEach((p, i) => { all[p.id] = rules.bot!(w, p.id, i + 1); });
  runTick(w, rules, all);
}

function fill(n: number, seed = 1): World {
  const w = createWorld(seed);
  rules.init!(w);
  for (let i = 1; i <= n; i++) joinPlayer(w, rules, `bot:${i}`, `bot ${i}`);
  return w;
}

describe("maze", () => {
  it("is sized by the player count (cols 3 mod 4, rows odd)", () => {
    for (const n of [1, 10, 40, 100]) {
      const [c, r] = mazeDims(n);
      expect((c - 3) % 4).toBe(0);
      expect(r % 2).toBe(1);
      expect(c).toBeGreaterThanOrEqual(config.minCols);
      expect(c).toBeLessThanOrEqual(config.maxCols);
    }
    expect(mazeDims(100)[0] * mazeDims(100)[1]).toBeGreaterThan(mazeDims(10)[0] * mazeDims(10)[1] * 2);
    expect(rules.arena).toEqual({ w: config.maxCols * config.cell, h: config.maxRows * config.cell });
  });

  it("is mirrored, braided (no dead ends), connected, with a pen, tunnels, orbs and pellets", () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      for (const n of [10, 40]) {
        const w = createWorld(seed);
        const mz = buildMaze(w, n);
        const r = { ...mz, phase: "play", ticksLeft: 1, round: 1, winner: "", best: 0 } as RoundData;
        const m = mazeOf(r);
        for (let y = 0; y < m.rows; y++) for (let x = 0; x < m.cols; x++) expect(m.wall[y * m.cols + x]).toBe(m.wall[y * m.cols + m.cols - 1 - x]);
        // Every floor cell is reachable from the pen door.
        const seen = new Set([r.door]);
        const q = [r.door];
        for (let h = 0; h < q.length; h++) for (let d = 0; d < 4; d++) { const nx = m.next[q[h] * 4 + d]; if (nx >= 0 && !seen.has(nx)) { seen.add(nx); q.push(nx); } }
        let floor = 0;
        for (let c = 0; c < m.wall.length; c++) if (!m.wall[c]) floor++;
        expect(seen.size).toBe(floor);
        // No dead ends outside the pen.
        for (const c of m.open) {
          let exits = 0;
          for (let d = 0; d < 4; d++) if (m.next[c * 4 + d] >= 0) exits++;
          expect(exits).toBeGreaterThanOrEqual(2);
        }
        expect(r.marks.split(",").length).toBeGreaterThanOrEqual(2); // a tunnel = two mouths
        expect(orbList(r).length).toBe(2 * (config.orbPairs + Math.floor(n / config.playersPerOrbPair)));
        let pellets = 0;
        for (let c = 0; c < m.wall.length; c++) if (bitGet(r.pellets, c)) { pellets++; expect(m.wall[c]).toBe(0); expect(m.pen[c]).toBe(0); }
        expect(pellets).toBeGreaterThan(m.open.length * 0.8);
      }
    }
  });

  it("is the same for the same seed and different for another", () => {
    expect(buildMaze(createWorld(11), 10)).toEqual(buildMaze(createWorld(11), 10));
    expect(buildMaze(createWorld(11), 10).walls).not.toBe(buildMaze(createWorld(12), 10).walls);
  });

  it("bitmask strings read and write single cells", () => {
    let s = packBits([1, 0, 0, 1, 0, 0, 0, 1]);
    expect(s.length).toBe(2);
    expect([0, 1, 2, 3, 7].map((i) => bitGet(s, i))).toEqual([true, false, false, true, true]);
    s = bitSet(s, 2, true);
    s = bitSet(s, 0, false);
    expect([0, 2, 3].map((i) => bitGet(s, i))).toEqual([false, true, true]);
  });

  it("day one lists: the power orb and the tunnel", () => {
    expect(POWER_UPS.map((p) => p.name)).toEqual(["power orb"]);
    expect(PIECE_TYPES.map((p) => p.name)).toEqual(["tunnel"]);
  });
});

describe("movement", () => {
  it("keeps moving in the pressed direction and stops at a wall", () => {
    const w = arena({ a: [1, 5], r: [13, 1, true] });
    tick(w, { a: R });
    expect(pl(w, "a").x).toBe(centre(1) + config.hunterSpeed);
    tick(w, {}, 80); // released: keeps going until the wall
    expect(cellXY(w, "a")).toEqual([13, 5]);
    expect(pl(w, "a").x).toBe(centre(13));
    expect(pl(w, "a").y).toBe(centre(5));
  });

  it("buffers a turn pressed before the corner and takes it there", () => {
    const w = arena({ a: [1, 5], r: [13, 1, true] });
    tick(w, { a: R }, 2);
    tick(w, { a: U }); // (2,4) is a wall: the turn waits for the opening at column 5
    expect(pl(w, "a").y).toBe(centre(5));
    tick(w, {}, 40);
    const [cx, cy] = cellXY(w, "a");
    expect(cx).toBe(5);
    expect(cy).toBeLessThan(5);
  });

  it("reverses at once and turns with a diagonal on the other axis", () => {
    const w = arena({ a: [3, 5], r: [13, 1, true] });
    tick(w, { a: R }, 2);
    const x = pl(w, "a").x;
    tick(w, { a: L });
    expect(pl(w, "a").x).toBe(x - config.hunterSpeed);
    const w2 = arena({ a: [1, 7], r: [13, 1, true] });
    tick(w2, { a: R }, 2);
    tick(w2, { a: { dx: 0.8, dy: -0.8, action: false } }, 30);
    expect(cellXY(w2, "a")[0]).toBe(5);
    expect(cellXY(w2, "a")[1]).toBeLessThan(7);
  });

  it("tunnels wrap from one edge to the other", () => {
    const w = arena({ a: [2, 3], r: [13, 7, true] });
    tick(w, { a: L }, 20);
    expect(cellXY(w, "a")[0]).toBeGreaterThan(9);
    expect(cellXY(w, "a")[1]).toBe(3);
  });

  it("runners are faster than hunters; dash and sprint boost speed, then cool down", () => {
    const w = arena({ a: [1, 5], r: [3, 7, true] });
    tick(w, { a: R, r: R });
    expect(pl(w, "r").x - centre(3)).toBe(config.runnerSpeed);
    expect(pl(w, "a").x - centre(1)).toBe(config.hunterSpeed);
    const x0 = pl(w, "r").x, h0 = pl(w, "a").x;
    tick(w, { a: { ...R, action: true }, r: { ...R, action: true } });
    expect(pl(w, "r").x - x0).toBe(config.dashSpeed);
    expect(pl(w, "a").x - h0).toBe(config.sprintSpeed);
    expect(pl(w, "r").data.cd).toBe(config.dashCooldown);
    expect(pl(w, "a").data.cd).toBe(config.sprintCooldown);
    tick(w, { a: L, r: L }, config.dashTicks);
    const x1 = pl(w, "r").x;
    tick(w, { r: { ...L, action: true } });
    expect(x1 - pl(w, "r").x).toBe(config.runnerSpeed); // still cooling down: no dash
  });
});

describe("roles", () => {
  it("one runner per 25 players, at least one", () => {
    expect([1, 10, 30, 40, 100].map(runnerTarget)).toEqual([1, 1, 1, 2, 4]);
    for (const n of [10, 40]) {
      const w = fill(n);
      tick(w);
      expect(bodies<PlayerData>(w, "player").filter((p) => p.data.run).length).toBe(runnerTarget(n));
    }
  });

  it("a hunter that touches the runner becomes the runner; the old runner turns hunter", () => {
    const w = arena({ r: [5, 5, true], h: [7, 5], far: [13, 1] });
    tick(w, { r: R, h: L }, 4);
    const r = pl(w, "r"), h = pl(w, "h");
    expect(h.data.run).toBe(true);
    expect(r.data.run).toBe(false);
    expect(h.data.caught).toBe(1);
    expect(h.data.safe).toBeGreaterThan(config.protectTicks - 3);
    // The new runner is moved away from the hunters, the old runner away from the new runner.
    const d = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y) / config.cell;
    expect(Math.min(d(h, r), d(h, pl(w, "far")))).toBeGreaterThanOrEqual(2);
    expect(d(r, h)).toBeGreaterThanOrEqual(2);
  });

  it("catches happen head-on at full dash and sprint", () => {
    const w = arena({ r: [5, 5, true], h: [7, 5] });
    tick(w, { r: { ...R, action: true }, h: { ...L, action: true } }, 2);
    expect(pl(w, "h").data.run).toBe(true);
  });

  it("a protected runner cannot be caught; hunters pass through", () => {
    const w = arena({ r: [5, 5, true], h: [7, 5] });
    pl(w, "r").data.safe = 30;
    tick(w, { r: R, h: L }, 6);
    expect(pl(w, "r").data.run).toBe(true);
    expect(pl(w, "h").data.run).toBe(false);
  });

  it("a runner that leaves hands the role to the nearest hunter", () => {
    const w = arena({ r: [5, 5, true], near: [7, 5], far: [13, 1] });
    leavePlayer(w, rules, "r");
    expect(pl(w, "near").data.run).toBe(true);
    expect(pl(w, "near").data.safe).toBe(config.protectTicks);
    expect(pl(w, "far").data.run).toBe(false);
  });

  it("joining players keep the runner count right", () => {
    const w = arena({ a: [1, 5], b: [3, 5] });
    tick(w);
    expect(bodies<PlayerData>(w, "player").filter((p) => p.data.run).length).toBe(1);
  });
});

describe("points and power-ups", () => {
  it("runners eat pellets (+1); hunters do not", () => {
    const w = arena({ r: [1, 5, true], h: [1, 7] });
    tick(w, { r: R, h: R }, 8);
    expect(pl(w, "r").data.pts).toBeGreaterThanOrEqual(2);
    expect(pl(w, "h").data.pts).toBe(0);
    expect(bitGet(rd(w).pellets, 5 * 15 + 2)).toBe(false);
    expect(bitGet(rd(w).pellets, 7 * 15 + 2)).toBe(true);
  });

  it("a power orb scares the hunters; the runner eats them (+10); they wait in the pen, then return", () => {
    const w = arena({ r: [2, 1, true], h: [5, 1], k: [13, 7] });
    tick(w, { r: L }, 3);
    expect(orbList(rd(w))[0].wait).toBeGreaterThan(0);
    expect(pl(w, "h").data.fear).toBeGreaterThan(config.frightTicks - 3);
    expect(pl(w, "k").data.fear).toBeGreaterThan(0);
    // A scared hunter touching the runner gets eaten instead of catching it.
    put(w, "r", 3, 1, true);
    put(w, "h", 4, 1);
    pl(w, "h").data.fear = 30;
    const before = pl(w, "r").data.pts;
    tick(w, { r: R }, 2);
    expect(pl(w, "r").data.run).toBe(true);
    expect(pl(w, "r").data.pts - before).toBeGreaterThanOrEqual(config.eatScore);
    const h = pl(w, "h");
    expect(h.data.out).toBe(config.eatenTicks);
    expect(cellOf(h.y) * 15 + cellOf(h.x)).toBe(rd(w).door);
    tick(w, {}, config.eatenTicks);
    expect(pl(w, "h").data.out).toBe(0);
  });

  it("an eaten power-up grows back after its regrow time", () => {
    const w = arena({ r: [2, 1, true] });
    tick(w, { r: L }, 3);
    const t = orbList(rd(w))[0].wait;
    expect(t).toBe(POWER_UPS[0].regrowTicks);
    put(w, "r", 13, 7, true);
    tick(w, {}, t);
    expect(orbList(rd(w))[0].wait).toBe(0);
  });

  it("eaten pellets grow back, never next to a runner", () => {
    const w = arena({ r: [13, 7, true] });
    rd(w).pellets = packBits(new Array(15 * 9).fill(0));
    tick(w, {}, config.regrowEvery * 20);
    let n = 0;
    for (let c = 0; c < 15 * 9; c++) if (bitGet(rd(w).pellets, c)) {
      n++;
      const dx = (c % 15) - 13, dy = Math.floor(c / 15) - 7;
      expect(dx * dx + dy * dy).toBeGreaterThanOrEqual(config.regrowAway * config.regrowAway);
    }
    expect(n).toBeGreaterThan(5);
  });
});

describe("round loop", () => {
  it("180 s of play, 5 s of results with the top scorer as winner, then a fresh maze", () => {
    const w = arena({ a: [1, 5, true], b: [13, 7] });
    pl(w, "a").data.pts = 50;
    pl(w, "b").data.pts = 12;
    const walls = rd(w).walls;
    tick(w, {}, config.roundSeconds * config.tickHz - 1);
    expect(rd(w).phase).toBe("play");
    tick(w);
    expect(rd(w).phase).toBe("results");
    expect(rd(w).winner).toBe("a");
    expect(rd(w).best).toBeGreaterThanOrEqual(50);
    tick(w, {}, config.resultsSeconds * config.tickHz);
    const r = rd(w);
    expect(r.phase).toBe("play");
    expect(r.round).toBe(2);
    expect(r.walls).not.toBe(walls);
    expect(pl(w, "a").data.pts).toBe(0);
    expect(pl(w, "b").data.pts).toBe(0);
    expect(bodies<PlayerData>(w, "player").filter((p) => p.data.run).length).toBe(1);
  });

  it("nobody moves during results", () => {
    const w = arena({ a: [1, 5, true], b: [13, 7] });
    rd(w).ticksLeft = 1;
    tick(w);
    const x = pl(w, "b").x;
    tick(w, { b: L }, 5);
    expect(pl(w, "b").x).toBe(x);
  });
});

describe("bots and determinism", () => {
  it("same seed and inputs give the same world", () => {
    const a = fill(12, 5), b = fill(12, 5);
    for (let t = 0; t < 600; t++) { botTick(a); botTick(b); }
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  it("10 bots over two full rounds: regular catches, eaten hunters, nobody stuck, a clear winner", () => {
    const w = fill(10, 3);
    const still = new Map<string, number>();
    let catches = 0, eats = 0, maxStill = 0;
    const winners: string[] = [];
    const total = 2 * (config.roundSeconds + config.resultsSeconds) * config.tickHz + 30;
    for (let t = 0; t < total; t++) {
      const before = new Map(bodies<PlayerData>(w, "player").map((p) => [p.id, { x: p.x, y: p.y, caught: p.data.caught, out: p.data.out }]));
      botTick(w);
      const r = rd(w);
      if (r.phase === "results") { if (r.ticksLeft === config.resultsSeconds * config.tickHz) winners.push(r.winner); continue; }
      for (const p of bodies<PlayerData>(w, "player")) {
        const b = before.get(p.id)!;
        if (p.data.caught > b.caught) catches++;
        if (p.data.out > 0 && b.out === 0) eats++;
        const s = p.x === b.x && p.y === b.y && p.data.out === 0 ? (still.get(p.id) ?? 0) + 1 : 0;
        still.set(p.id, s);
        maxStill = Math.max(maxStill, s);
        expect(p.x).toBeGreaterThan(0);
        expect(p.x).toBeLessThan(rules.arena!.w);
      }
    }
    expect(winners.length).toBe(2);
    expect(winners.every((id) => id.startsWith("bot:"))).toBe(true);
    expect(catches).toBeGreaterThanOrEqual(8); // ~one every 20 s or better
    expect(eats).toBeGreaterThan(0);
    expect(maxStill).toBeLessThan(config.tickHz * 3);
  });

  it("world JSON stays under 8 KB with 40 players", () => {
    const w = fill(40, 2);
    let max = 0;
    for (let t = 0; t < 600; t++) { botTick(w); if (t % 50 === 0) max = Math.max(max, JSON.stringify(w).length); }
    expect(max).toBeLessThan(8192);
  });

  it("100 players: a tick of rules.step stays well under 20 ms", () => {
    const w = fill(100, 4);
    for (let t = 0; t < 30; t++) botTick(w);
    const inputs: Record<string, Input>[] = [];
    for (let t = 0; t < 60; t++) {
      const all: Record<string, Input> = {};
      bodies(w, "player").forEach((p, i) => { all[p.id] = rules.bot!(w, p.id, i + 1); });
      inputs.push(all);
    }
    const t0 = performance.now();
    for (const inp of inputs) runTick(w, rules, inp);
    const step = (performance.now() - t0) / inputs.length;
    expect(step).toBeLessThan(5);
    // Bots (server side) for 100 players, per tick.
    const b0 = performance.now();
    for (let t = 0; t < 20; t++) bodies(w, "player").forEach((p, i) => rules.bot!(w, p.id, i + 1));
    expect((performance.now() - b0) / 20).toBeLessThan(20);
    expect(bodies<PlayerData>(w, "player").filter((p) => p.data.run).length).toBe(4);
  });
});
