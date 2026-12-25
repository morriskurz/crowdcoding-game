import { describe, it, expect } from "vitest";
import { createWorld, joinPlayer, leavePlayer, runTick, bodies, get, spawn, type Entity, type Input, type World } from "@tcg/shared";
import {
  rules, buildTiles, centre, cellOf, idx, tileAt, freeCell, BLOCK_TYPES, BOMB_TYPES, PICKUP_TYPES, ROUND_ID, SHIELD_PICKUP, SPEED_PICKUP,
  REACTOR_BOMB, REACTOR_CX, REACTOR_CY, REACTOR_ID, REVENGE_BOMB, HEAVY_BOMB, POTATO_BOMB, SHOVE_TICKS, SPILL_BOMB, SWAP_ID, SWAP_PICKUP, swapPartner, TRIGGER_COST_TICKS, CRATER, PILLAR, WATER, NEIGHBOURS, armReach, blastCells, crossCells, dangerCells, ringOf, warnedRing, warpTwin, blastGrowthAt,
  type BlastData, type BombData, type PickupData, type PlayerData, type RoundData,
} from "./rules.js";
import { config } from "./config.js";

const idle: Input = { dx: 0, dy: 0, action: false };
const bomb: Input = { dx: 0, dy: 0, action: true };
const right: Input = { dx: 1, dy: 0, action: false };
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;

const rd = (w: World) => get<RoundData>(w, ROUND_ID)!.data;
const pl = (w: World, id: string) => get<PlayerData>(w, id)!;
/** The bombs of players and ghosts, without the neutral ones: the reactor and hot potatoes. */
const bombs = (w: World) => bodies<BombData>(w, "bomb").filter((b) => b.data.type !== REACTOR_BOMB && b.data.type !== POTATO_BOMB);
const potatoes = (w: World) => bodies<BombData>(w, "bomb").filter((b) => b.data.type === POTATO_BOMB);
const reactor = (w: World) => get<BombData>(w, REACTOR_ID);
const blasts = (w: World) => bodies<BlastData>(w, "blast");

/** Walls, pillars and the open cells around the reactor only: no bricks, so tests place what they need. */
function openTiles(): string {
  let s = "";
  for (let y = 0; y < config.rows; y++) {
    for (let x = 0; x < config.cols; x++) {
      const wall = x === 0 || y === 0 || x === config.cols - 1 || y === config.rows - 1 || (x % 2 === 0 && y % 2 === 0);
      const plaza = y === REACTOR_CY && Math.abs(x - REACTOR_CX) <= 1;
      s += wall && !plaza ? "#" : ".";
    }
  }
  return s;
}

function setTile(w: World, cx: number, cy: number, ch: string): void {
  const r = rd(w);
  const i = idx(cx, cy);
  r.tiles = r.tiles.slice(0, i) + ch + r.tiles.slice(i + 1);
}

/** An open arena with the given players, unprotected, at the given cells. */
function arena(players: Record<string, [number, number]>, seed = 7): World {
  const w = createWorld(seed);
  rules.init!(w);
  rd(w).tiles = openTiles();
  rd(w).warps = []; // tests about the warp tiles place their own
  rd(w).grates = []; // likewise
  for (const [id, [cx, cy]] of Object.entries(players)) {
    joinPlayer(w, rules, id, id);
    put(w, id, cx, cy);
  }
  return w;
}

/** Holds back the sinking rings, for long tests about something else. */
function noSink(w: World): void {
  rd(w).sinkIn = 1e9;
}

/** Holds back the craters, for long tests about something else. */
function noCraters(w: World): void {
  rd(w).craterIn = 1e9;
}

/** Holds back the hot potatoes, for tests about something else. */
function noPotato(w: World): void {
  rd(w).potatoIn = 1e9;
}

/** No swap token this round, for long tests about the reactor. */
function noSwap(w: World): void {
  rd(w).swapIn = 0;
}

function put(w: World, id: string, cx: number, cy: number): void {
  const p = pl(w, id);
  p.x = centre(cx);
  p.y = centre(cy);
  p.data.protect = 0;
}

/** [banked knockouts, points, pending knockouts] */
const tally = (w: World, id: string) => { const d = pl(w, id).data; return [d.ko, d.score, d.pend]; };

/** Runs one tick in which the pot of this living player is banked. */
function bank(w: World, id: string): void {
  const d = pl(w, id).data;
  expect([d.dead, d.pend > 0]).toEqual([false, true]);
  d.pendIn = 1;
  tick(w);
  expect([d.pend, d.pendIn]).toEqual([0, 0]);
}

function tick(w: World, inputs: Record<string, Input> = {}, n = 1): void {
  for (let i = 0; i < n; i++) {
    const all: Record<string, Input> = {};
    for (const p of bodies(w, "player")) all[p.id] = inputs[p.id] ?? idle;
    runTick(w, rules, all);
  }
}

describe("arena", () => {
  it("has border walls, pillars on even cells, free corners and seeded bricks", () => {
    const w = createWorld(3);
    rules.init!(w);
    const r = rd(w);
    expect(r.tiles.length).toBe(config.cols * config.rows);
    for (let x = 0; x < config.cols; x++) { expect(tileAt(r, x, 0)).toBe("#"); expect(tileAt(r, x, config.rows - 1)).toBe("#"); }
    expect(tileAt(r, 2, 2)).toBe("#");
    expect(tileAt(r, 4, 6)).toBe("#");
    for (const [x, y] of [[1, 1], [2, 1], [1, 2], [13, 11], [12, 11], [13, 10]]) expect(tileAt(r, x, y)).toBe(".");
    const bricks = [...r.tiles].filter((c) => c === BLOCK_TYPES[0].char).length;
    expect(bricks).toBeGreaterThan(20);
    expect(rules.arena).toEqual({ w: config.cols * config.cell, h: config.rows * config.cell });
  });

  it("is the same for the same seed and different for another", () => {
    const a = createWorld(11), b = createWorld(11), c = createWorld(12);
    expect(buildTiles(a)).toBe(buildTiles(b));
    expect(buildTiles(a)).not.toBe(buildTiles(c));
  });

  it("day one lists: brick blocks, a normal bomb, a blast+1 pickup", () => {
    expect(BLOCK_TYPES.map((b) => b.name)).toEqual(["brick"]);
    expect(BOMB_TYPES.map((b) => b.name)).toEqual(["normal"]);
    expect(PICKUP_TYPES.map((p) => p.name)).toEqual(["blast+1"]);
  });
});

describe("lookups", () => {
  it("NEIGHBOURS has the up to four cells beside each cell and never wraps round the edge: up, down, left, right", () => {
    const cells = config.cols * config.rows;
    expect(NEIGHBOURS).toHaveLength(cells);
    expect(NEIGHBOURS[idx(5, 5)]).toEqual([idx(5, 4), idx(5, 6), idx(4, 5), idx(6, 5)]);
    for (let i = 0; i < cells; i++) {
      const beside = (j: number) => Math.abs((i % config.cols) - (j % config.cols)) + Math.abs(Math.floor(i / config.cols) - Math.floor(j / config.cols)) === 1;
      expect([...NEIGHBOURS[i]].sort((a, b) => a - b)).toEqual(Array.from({ length: cells }, (_, j) => j).filter(beside));
    }
  });

  it("a bot asked again after the world changed within the tick sees the change", () => {
    const w = arena({ a: [5, 1] });
    noPotato(w);
    pl(w, "a").data.bombs = 0; // nothing to drop: it could stay
    const calm = rules.bot!(w, "a", 1);
    const lit = spawn<BombData>(w, { kind: "bomb", x: centre(5), y: centre(1), data: { owner: "x", rootOwner: "x", fuse: 30, fuseMax: 45, range: 2, type: BOMB_TYPES[0].name, cx: 5, cy: 1 } });
    const flees = rules.bot!(w, "a", 1);
    expect(Math.abs(flees.dx) + Math.abs(flees.dy)).toBe(1);
    // The same bomb moved (as a shoved potato is) and gone again: each answer is that of a fresh copy of the world.
    const fresh = () => rules.bot!(structuredClone(w), "a", 1);
    expect(flees).toEqual(fresh());
    lit.data.cx = 7;
    lit.x = centre(7);
    expect(rules.bot!(w, "a", 1)).toEqual(fresh());
    delete w.entities[lit.id];
    expect(rules.bot!(w, "a", 1)).toEqual(calm);
  });
});

describe("players", () => {
  it("spawn on a free floor cell inside the arena, protected, with a numeric size", () => {
    const w = createWorld(5);
    rules.init!(w);
    for (let i = 0; i < 30; i++) joinPlayer(w, rules, `p${i}`, `p${i}`);
    for (const p of bodies<PlayerData>(w, "player")) {
      expect(p.x).toBeGreaterThan(0);
      expect(p.x).toBeLessThan(rules.arena!.w);
      expect(p.y).toBeGreaterThan(0);
      expect(p.y).toBeLessThan(rules.arena!.h);
      expect(typeof p.r).toBe("number");
      expect(tileAt(rd(w), cellOf(p.x), cellOf(p.y))).toBe(".");
      expect(p.data.protect).toBe(config.protectTicks);
    }
  });

  it("move with input and stop at walls and bricks", () => {
    const w = arena({ a: [1, 1] });
    tick(w, { a: right }, 4);
    expect(pl(w, "a").x).toBe(centre(1) + 4 * config.moveSpeed);
    tick(w, { a: { dx: -1, dy: 0, action: false } }, 20);
    expect(pl(w, "a").x).toBe(centre(1)); // wall at column 0
    setTile(w, 2, 1, "b");
    tick(w, { a: right }, 20);
    expect(pl(w, "a").x).toBe(centre(1)); // brick at (2,1)
  });

  it("line up with the row before turning a corner", () => {
    const w = arena({ a: [1, 1] });
    pl(w, "a").y = centre(1) + 6; // slightly into (1,2)'s direction but still in row 1
    tick(w, { a: right });
    expect(pl(w, "a").y).toBe(centre(1) + 1);
    tick(w, { a: right });
    expect(pl(w, "a").y).toBe(centre(1));
    expect(pl(w, "a").x).toBeGreaterThan(centre(1));
  });
});

describe("bombs", () => {
  it("one live bomb per player, one per fresh press", () => {
    const w = arena({ a: [1, 1] });
    tick(w, { a: bomb }, 5); // held: still one
    expect(bombs(w).length).toBe(1);
    tick(w, { a: right }, 8); // walk off it
    tick(w, { a: bomb });
    expect(bombs(w).length).toBe(1);
    expect(bombs(w)[0].data.cx).toBe(1);
  });

  it("go off exactly 3 s after they are dropped", () => {
    const w = arena({ a: [1, 1], z: [13, 11] });
    tick(w, { a: bomb });
    put(w, "a", 5, 5);
    tick(w, {}, config.fuseTicks - 1);
    expect(bombs(w).length).toBe(1);
    expect(blasts(w).length).toBe(0);
    tick(w);
    expect(bombs(w).length).toBe(0);
    expect(blasts(w).length).toBe(1);
    expect(config.fuseTicks).toBe(3 * config.tickHz);
  });

  it("blast cross stops at pillars and breaks only the first brick", () => {
    const w = arena({ a: [2, 1] });
    setTile(w, 3, 1, "b");
    setTile(w, 4, 1, "b");
    tick(w, { a: bomb });
    put(w, "a", 9, 9);
    bombs(w)[0].data.fuse = 1;
    tick(w);
    const r = rd(w);
    expect(tileAt(r, 3, 1)).toBe(".");
    expect(tileAt(r, 4, 1)).toBe("b");
    const b = blasts(w)[0].data;
    expect(b.right).toBe(1); // first brick
    expect(b.left).toBe(1); // border wall after (1,1)
    expect(b.up).toBe(0); // border wall
    expect(b.down).toBe(0); // pillar at (2,2)
  });

  it("players cannot walk onto someone's bomb but can leave their own", () => {
    const w = arena({ a: [1, 1], b: [3, 1] });
    tick(w, { b: bomb });
    tick(w, { a: right }, 20);
    expect(cellOf(pl(w, "a").x)).toBe(2);
    expect(pl(w, "a").x).toBe(centre(2));
    tick(w, { b: right }, 8);
    expect(cellOf(pl(w, "b").x)).toBe(4);
  });
});

describe("facing", () => {
  const go = (dx: number, dy: number): Input => ({ dx, dy, action: false });
  const facing = (w: World, id: string) => [pl(w, id).data.fx, pl(w, id).data.fy];

  it("players face their last movement input, down at first and in a new round", () => {
    const w = arena({ a: [3, 3] });
    expect(facing(w, "a")).toEqual([0, 1]);
    for (const [dx, dy] of DIRS) {
      put(w, "a", 3, 3);
      tick(w, { a: go(dx, dy) });
      expect(facing(w, "a")).toEqual([dx, dy]);
      tick(w, {}, 5);
      expect(facing(w, "a")).toEqual([dx, dy]);
    }
    put(w, "a", 1, 3);
    tick(w, { a: go(-1, 0) });
    expect([facing(w, "a"), pl(w, "a").x]).toEqual([[-1, 0], centre(1)]); // turned to the wall without moving
    tick(w, { a: go(-1, -1) });
    expect(facing(w, "a")).toEqual([0, -1]); // the wall is closed: the other axis moved
    put(w, "a", 3, 3);
    tick(w, { a: go(1, 0.6) });
    expect(facing(w, "a")).toEqual([1, 0]);
    rd(w).ticksLeft = 1;
    tick(w, {}, 1 + config.resultsSeconds * config.tickHz);
    expect(facing(w, "a")).toEqual([0, 1]);
  });
});

describe("bombs lie still", () => {
  const go = (dx: number, dy: number): Input => ({ dx, dy, action: false });
  const lie = (b: Entity<BombData>) => [b.data.cx, b.data.cy, b.x, b.y];
  const at = (cx: number, cy: number) => [cx, cy, centre(cx), centre(cy)];

  it("whatever way the player faces or walks at the drop: same cell, same x/y, until it blasts fuseTicks later", () => {
    for (const walking of [false, true]) {
      for (const [dx, dy] of DIRS) {
        const w = arena({ a: [5, 5] });
        tick(w, { a: go(dx, dy) }); // faces that way, a step off the middle
        tick(w, { a: { ...(walking ? go(dx, dy) : idle), action: true } });
        expect([pl(w, "a").data.fx, pl(w, "a").data.fy]).toEqual([dx, dy]);
        const b = bombs(w)[0];
        for (let t = 0; t < config.fuseTicks; t++) {
          expect({ t, lie: lie(b), fuse: b.data.fuse }).toEqual({ t, lie: at(5, 5), fuse: config.fuseTicks - t });
          expect(blasts(w)).toEqual([]);
          tick(w, t < 20 ? { a: go(dx, dy) } : {}); // walks on the way it faces
        }
        expect(bombs(w)).toEqual([]);
        expect(blasts(w).map((x) => [x.data.cx, x.data.cy, x.x, x.y])).toEqual([at(5, 5)]);
      }
    }
  });

  it("a push for a second, by its owner or a rival, from any side, moves neither the bomb nor its fuse and gets nobody past", () => {
    for (const owner of ["a", "b"]) {
      for (const [dx, dy] of DIRS) {
        const w = arena({ a: [9, 9], b: [13, 11] }); // nobody else at the drop: that press would shove them
        put(w, owner, 5, 5);
        tick(w, { [owner]: bomb });
        put(w, owner, 13, 11);
        put(w, "a", 5 - dx, 5 - dy);
        const b = bombs(w)[0];
        for (let t = 1; t <= config.tickHz; t++) {
          tick(w, { a: go(dx, dy) });
          expect({ owner, t, lie: lie(b), fuse: b.data.fuse }).toEqual({ owner, t, lie: at(5, 5), fuse: config.fuseTicks - t });
          expect([pl(w, "a").x, pl(w, "a").y]).toEqual([centre(5 - dx), centre(5 - dy)]);
        }
      }
    }
  });

  it("the owner walks off it once, and not back on", () => {
    const w = arena({ a: [5, 5] });
    tick(w, { a: { ...right, action: true } });
    tick(w, { a: right }, 7);
    expect(pl(w, "a").x).toBe(centre(6));
    tick(w, { a: go(-1, 0) }, 10);
    expect(pl(w, "a").x).toBe(centre(6));
  });

  it("dropped early, at 95 s or at 170 s into the round, it blasts exactly fuseTicks later", () => {
    for (const secs of [1, 95, 170]) {
      const w = arena({ a: [3, 7] });
      noSink(w);
      rd(w).ticksLeft = (config.roundSeconds - secs) * config.tickHz;
      tick(w);
      tick(w, { a: bomb });
      put(w, "a", 11, 9);
      expect({ secs, ...bombs(w)[0].data }).toMatchObject({ secs, fuse: config.fuseTicks, fuseMax: config.fuseTicks });
      tick(w, {}, config.fuseTicks - 1);
      expect({ secs, bombs: bombs(w).length, blasts: blasts(w).length }).toEqual({ secs, bombs: 1, blasts: 0 });
      tick(w);
      expect({ secs, bombs: bombs(w).length, blasts: blasts(w).length }).toEqual({ secs, bombs: 0, blasts: 1 });
    }
  });

  it("in reach of an earlier bomb it goes off with it: its knockouts go to the first bomb's owner", () => {
    const w = arena({ a: [4, 5], b: [6, 5], v: [11, 11] });
    tick(w, { a: bomb });
    put(w, "a", 1, 11);
    tick(w, {}, 5);
    tick(w, { b: bomb });
    put(w, "b", 13, 11);
    put(w, "v", 8, 5); // in reach of b's bomb only
    pl(w, "v").data.bombs = 0; // nothing to spill
    tick(w, {}, config.fuseTicks - 7);
    expect(bombs(w).length).toBe(2);
    tick(w);
    expect(bombs(w)).toEqual([]);
    expect(blasts(w).map((b) => [b.data.owner, b.data.cx])).toEqual([["a", 4], ["a", 6]]);
    expect([pl(w, "v").data.dead, pl(w, "v").data.killer]).toEqual([true, "a"]);
    expect([tally(w, "a"), tally(w, "b")]).toEqual([[0, 0, 1], [0, 0, 0]]);
  });
});

describe("heavy bombs", () => {
  const N = config.heavyChargeTicks;
  const press = (dx = 0, dy = 0): Input => ({ dx, dy, action: true });
  const charge = (w: World, id = "a") => pl(w, id).data.charge;
  /** The bomb is still the normal one dropped `age` ticks ago. */
  const plain = (b: Entity<BombData>, age: number) =>
    expect(b.data).toMatchObject({ type: "normal", range: config.blastRange, fuse: config.fuseTicks - age, fuseMax: config.fuseTicks });

  it("the button held for 1 s, standing still, makes the bomb just dropped heavy: 2 cells more, blast exactly heavyFuseTicks later", () => {
    const w = arena({ a: [5, 5], z: [13, 11] });
    noSink(w);
    noPotato(w);
    delete w.entities[REACTOR_ID];
    for (let t = 1; t < N; t++) {
      tick(w, { a: bomb });
      expect(charge(w)).toBe(t);
      plain(bombs(w)[0], t - 1); // there from the first tick on
    }
    const id = bombs(w)[0].id;
    tick(w, { a: bomb });
    expect(bombs(w).map((b) => b.id)).toEqual([id]);
    expect(bombs(w)[0].data).toMatchObject({ type: HEAVY_BOMB, owner: "a", range: config.blastRange + 2, fuse: 75, fuseMax: 75, cx: 5, cy: 5 });
    expect([charge(w), pl(w, "a").data.range]).toEqual([0, config.blastRange]);
    tick(w, { a: bomb }, N + 5); // held on: nothing more happens
    expect([charge(w), bombs(w).length, bombs(w)[0].data.range]).toEqual([0, 1, config.blastRange + 2]);
    put(w, "a", 9, 9);
    tick(w, {}, config.heavyFuseTicks - N - 6);
    expect([bombs(w).length, blasts(w).length]).toEqual([1, 0]);
    expect(pl(w, "a").data.extraIn).toBe(0);
    tick(w);
    expect(bombs(w).length).toBe(0);
    expect(blasts(w)[0].data).toMatchObject({ owner: "a", up: 4, down: 4, left: 4, right: 4 });
    expect(pl(w, "a").data.extraIn).toBe(config.extraBombTicks); // recharges the slot like any other
    expect(BOMB_TYPES.map((t) => t.name)).not.toContain(HEAVY_BOMB);
  });

  it("a tap drops a normal bomb at once, and so does letting go one tick too early; another press does not resume", () => {
    for (const held of [1, N - 1]) {
      const w = arena({ a: [5, 5] });
      tick(w, { a: bomb });
      plain(bombs(w)[0], 0);
      tick(w, { a: bomb }, held - 1);
      tick(w);
      expect(charge(w)).toBe(0);
      tick(w, { a: bomb }, N); // the bomb lies there already: this press drops none
      expect(charge(w)).toBe(0);
      plain(bombs(w)[0], held + N);
      put(w, "a", 9, 9);
      tick(w, {}, config.fuseTicks - held - N - 1);
      expect(blasts(w).length).toBe(0);
      tick(w);
      expect(blasts(w)[0].data.right).toBe(config.blastRange);
    }
  });

  it("movement input ends the charge, even into a wall; a stick inside its dead zone does not", () => {
    for (const [dx, dy] of [[-1, 0], [0, -1], [1, 0], [0.31, 0]]) {
      const w = arena({ a: [1, 1] });
      tick(w, { a: bomb }, 5);
      tick(w, { a: press(dx, dy) });
      expect(charge(w)).toBe(0);
      expect(cellOf(pl(w, "a").x)).toBe(1); // still on the bomb
      tick(w, { a: bomb }, N);
      expect(charge(w)).toBe(0);
      plain(bombs(w)[0], 5 + N);
    }
    const w = arena({ a: [1, 1] });
    tick(w, { a: press(config.stickDeadZone, -0.2) }, N);
    expect(bombs(w)[0].data.type).toBe(HEAVY_BOMB);
  });

  it("a press while moving drops a normal bomb that cannot be charged", () => {
    const w = arena({ a: [1, 1] });
    tick(w, { a: press(-1, 0) });
    expect([bombs(w).length, charge(w)]).toEqual([1, 0]);
    tick(w, { a: bomb }, N);
    plain(bombs(w)[0], N);
  });

  it("no charge without a bomb dropped: the own one is out, or someone else's lies there already", () => {
    const w = arena({ a: [5, 5] });
    tick(w, { a: bomb });
    put(w, "a", 9, 9);
    tick(w);
    tick(w, { a: bomb }, N);
    expect([charge(w), bombs(w).length]).toEqual([0, 0]); // the press blew the bomb instead

    const taken = arena({ a: [9, 9], b: [5, 5] });
    tick(taken, { b: bomb });
    put(taken, "b", 1, 1);
    put(taken, "a", 5, 5);
    tick(taken, { a: bomb }, N);
    expect([charge(taken), bombs(taken).map((b) => b.data.owner)]).toEqual([0, ["b"]]);
    plain(bombs(taken)[0], N);
  });

  /** b's bomb at (5,5) goes off on the next tick, with a in mid-charge at the given cell; both keep their inputs. */
  function hit(cell: [number, number], prepare: (w: World) => void = () => {}): World {
    const w = arena({ a: cell, b: [5, 5] });
    tick(w, { b: bomb });
    put(w, "b", 9, 9);
    tick(w, { a: bomb }, 5);
    prepare(w);
    bombs(w).find((b) => b.data.owner === "b")!.data.fuse = 1;
    tick(w, { a: bomb });
    return w;
  }

  it("a shove ends the charge and leaves the bomb behind as a normal one", () => {
    const w = hit([8, 5]); // just beyond the arm's tip
    expect([cellOf(pl(w, "a").x), charge(w)]).toEqual([9, 0]);
    tick(w, { a: bomb }, N);
    expect([charge(w), bombs(w).length]).toEqual([0, 1]);
    expect(bombs(w)[0].data.cx).toBe(8);
    plain(bombs(w)[0], 5 + N);
  });

  it("a knockout ends it, and neither the ghost nor its revenge bomb can charge", () => {
    const w = hit([8, 5], (w) => setTile(w, 9, 5, WATER));
    expect([pl(w, "a").data.drowned, charge(w)]).toEqual([true, 0]);
    tick(w, { a: bomb }, N);
    plain(bombs(w)[0], 5 + N);
    put(w, "a", 3, 9);
    tick(w);
    for (let t = 0; t < config.revengeFuseTicks; t++) {
      tick(w, { a: bomb });
      expect(charge(w)).toBe(0);
      expect(bombs(w).map((b) => b.data.type)).toEqual(["normal", REVENGE_BOMB]);
    }
  });

  it("the bomb blown up under a protected player ends it, as do the end of the round, a new round and a respawn", () => {
    const w = hit([7, 5], (w) => { pl(w, "a").data.protect = 100; });
    expect([pl(w, "a").data.dead, bombs(w).length, charge(w)]).toEqual([false, 0, 0]);
    tick(w, { a: bomb }, N);
    expect([bombs(w).length, charge(w)]).toEqual([0, 0]);

    const end = arena({ a: [5, 5] });
    tick(end, { a: bomb }, 5);
    rd(end).ticksLeft = 1;
    tick(end, { a: bomb });
    expect([rd(end).phase, charge(end)]).toEqual(["results", 0]);
    for (const next of [(w: World) => { rd(w).ticksLeft = 1; }, (w: World) => { Object.assign(rd(w), { phase: "play" }); Object.assign(pl(w, "a").data, { dead: true, respawn: 1 }); }]) {
      pl(end, "a").data.charge = 5;
      next(end);
      tick(end);
      expect(charge(end)).toBe(0);
    }
  });

  it("uses up the bomb slot, grows late in the round past maxBlastRange, and goes off in a chain", () => {
    const w = arena({ a: [5, 5], b: [5, 9] });
    noSink(w);
    noCraters(w);
    delete w.entities[REACTOR_ID];
    pl(w, "a").data.range = config.maxBlastRange;
    rd(w).ticksLeft = (config.roundSeconds - config.blastGrowStartSeconds) * config.tickHz + N + 5;
    tick(w, { a: bomb }, N);
    expect(bombs(w)[0].data.range).toBe(config.maxBlastRange + 2);
    put(w, "a", 9, 9);
    tick(w, {}, 5);
    expect([rd(w).level, bombs(w)[0].data.range, pl(w, "a").data.range]).toEqual([1, config.maxBlastRange + 3, config.maxBlastRange]);
    put(w, "b", 5, 3);
    tick(w, { b: bomb });
    put(w, "b", 1, 11);
    bombs(w).find((b) => b.data.owner === "b")!.data.fuse = 1;
    tick(w);
    expect(bombs(w).length).toBe(0);
    expect(blasts(w).map((b) => b.data.owner)).toEqual(["b", "b"]);
    expect(pl(w, "a").data.bombs).toBe(0);
  });

  describe("bots", () => {
    /** Runs a lone bot next to a brick until its first bomb is gone; returns the types that bomb had. */
    const types = (n: number, during: (w: World, t: number) => void = () => {}, tiles: [number, number, string][] = []) => {
      const w = arena({ bot: [5, 5], v: [13, 11] });
      noSink(w);
      delete w.entities[REACTOR_ID];
      rd(w).reactorIn = 1e9;
      rd(w).speedIn = 1e9;
      pl(w, "bot").data.home = -1; // no spawn cell to keep off
      setTile(w, 5, 3, "b");
      for (const t of tiles) setTile(w, ...t);
      const seen = new Set<string>();
      for (let t = 0, age = 0; t < 120; t++) {
        const inp = rules.bot!(w, "bot", n);
        if (charge(w, "bot") > 0 && inp.action) expect([inp.dx, inp.dy]).toEqual([0, 0]);
        tick(w, { bot: inp });
        const own = bombs(w).find((b) => b.data.owner === "bot");
        if (own) { seen.add(own.data.type); during(w, age++); }
        else if (seen.size) break;
      }
      expect(pl(w, "bot").data.deaths).toBe(0);
      return [...seen];
    };
    const ns = Array.from({ length: 40 }, (_, n) => n);
    const heavies = ns.filter((n) => types(n).includes(HEAVY_BOMB));

    it("charge some bombs and tap others, and get away from both", () => {
      expect(heavies.length).toBeGreaterThan(10);
      expect(heavies.length).toBeLessThan(30);
    });

    it("tap where the heavier reach leaves no way out", () => {
      // A straight dead-end lane down to (5,8): out of a normal bomb's reach, within a heavy one's.
      const lane = [[4, 5], [6, 5], [6, 6], [4, 7], [6, 7], [5, 9]].map(([x, y]) => [x, y, "#"] as [number, number, string]);
      for (const n of heavies) expect({ n, types: types(n, undefined, lane) }).toEqual({ n, types: ["normal"] });
    });

    it("let go and flee when something else is about to burn or swallow their cell", () => {
      for (const n of heavies) {
        const late = types(n, (w, age) => {
          if (age === 4) spawn<BombData>(w, { kind: "bomb", x: centre(7), y: centre(5), r: 1, data: { owner: "v", rootOwner: "v", fuse: 25, fuseMax: 45, range: 2, type: "normal", cx: 7, cy: 5 } });
        });
        expect({ n, late }).toEqual({ n, late: ["normal"] });
        const crater = types(n, (w, age) => { if (age === 4) Object.assign(rd(w), { crater: idx(5, 5), craterIn: config.craterWarnTicks }); });
        expect({ n, crater }).toEqual({ n, crater: ["normal"] });
      }
    });

    it("in full rounds a good part of their bombs is heavy, and few die to their own", () => {
      let all = 0, heavy = 0, self = 0, deaths = 0, ownHeavy = 0;
      for (const seed of [1, 2, 3, 4]) {
        const w = createWorld(seed);
        rules.init!(w);
        const ids = Array.from({ length: 8 }, (_, i) => `bot:${i + 1}`);
        for (const id of ids) joinPlayer(w, rules, id, id);
        const kind = new Map<string, string>(); // bomb id -> type
        const last = new Map<string, string>(); // owner -> type of their bomb that went off last
        const dead = new Map<string, number>();
        while (rd(w).phase === "play") {
          const lying = bombs(w).map((b) => ({ id: b.id, ...b.data }));
          const inputs: Record<string, Input> = {};
          ids.forEach((id, i) => { inputs[id] = rules.bot!(w, id, i + 1); });
          runTick(w, rules, inputs);
          for (const b of lying) if (!get(w, b.id)) last.set(b.owner, b.type);
          for (const b of bombs(w)) if (b.data.type === "normal" || b.data.type === HEAVY_BOMB) kind.set(b.id, b.data.type);
          for (const id of ids) {
            const p = pl(w, id);
            if (p.data.deaths === (dead.get(id) ?? 0)) continue;
            dead.set(id, p.data.deaths);
            deaths++;
            if (p.data.drowned || p.data.killer) continue;
            self++;
            if (last.get(id) === HEAVY_BOMB) ownHeavy++;
          }
        }
        for (const t of kind.values()) { all++; if (t === HEAVY_BOMB) heavy++; }
      }
      expect(heavy / all).toBeGreaterThan(0.25);
      expect(heavy / all).toBeLessThan(0.55);
      expect(self).toBeLessThan(0.3 * deaths);
      expect(ownHeavy).toBeLessThan(0.15 * heavy); // measured: 111 heavies of 249 bombs, 8 of 54 deaths by the own hand, 3 of them after a heavy
    });
  });
});

describe("bots and resting bombs", () => {
  /** Whether the bot presses on one of its turns: it takes one every 7th tick. */
  const presses = (w: World): boolean => {
    for (let t = 0; t < 7; t++) {
      w.tick = 700 + t;
      const inp = rules.bot!(w, "bot", 0);
      if (inp.action) return inp.dx === 0 && inp.dy === 0; // bombs where it stands
    }
    return false;
  };
  function field(bot: [number, number], v: [number, number]): World {
    const w = arena({ bot, v });
    noSink(w);
    delete w.entities[REACTOR_ID];
    rd(w).reactorIn = 1e9;
    return w;
  }
  const lay = (w: World, cx: number, cy: number, fuse: number) =>
    spawn<BombData>(w, { kind: "bomb", x: centre(cx), y: centre(cy), r: 1, data: { owner: "v", rootOwner: "v", fuse, fuseMax: config.fuseTicks, range: 2, type: "normal", cx, cy } });

  it("bomb a brick or rival in the cross of their own cell, whatever way they face", () => {
    for (const [fx, fy] of DIRS) {
      const set = (w: World) => { Object.assign(pl(w, "bot").data, { fx, fy }); return w; };
      expect(presses(set(field([5, 5], [7, 5])))).toBe(true);
      expect(presses(set(field([5, 5], [8, 5])))).toBe(false); // one cell too far
      const brick = set(field([5, 5], [13, 11]));
      expect(presses(brick)).toBe(false);
      setTile(brick, 5, 3, "b"); // two cells away
      expect(presses(brick)).toBe(true);
    }
  });

  it("do not bomb when their own bomb closes the only way out", () => {
    const w = field([2, 1], [1, 1]);
    setTile(w, 1, 2, "#"); // the rival's cell is a dead end; the way out is to the right, through (3,1)
    expect(presses(w)).toBe(true);
    setTile(w, 3, 1, "#");
    expect(presses(w)).toBe(false);
  });

  it("do not count on a way out across a line that burns before they are through", () => {
    // In a shaft around (5,3): the only safe cells lie beyond (5,5), which the other bomb burns.
    const at = (fuse: number) => {
      const w = field([5, 3], [5, 1]);
      for (const [x, y] of [[4, 3], [6, 3], [4, 1], [6, 1]]) setTile(w, x, y, "#");
      lay(w, 7, 5, fuse);
      return presses(w);
    };
    expect(at(40)).toBe(true);
    expect(at(10)).toBe(false);
  });

  it("wait in front of a line of fire instead of walking in and out", () => {
    const w = field([5, 7], [13, 11]);
    setTile(w, 5, 2, "b"); // worth a walk up the column, across (5,5)
    lay(w, 7, 5, 40);
    for (let t = 0; t < 20 * config.tickHz && tileAt(rd(w), 5, 2) === "b"; t++) {
      tick(w, { bot: rules.bot!(w, "bot", 0) });
      const p = pl(w, "bot");
      if (t < 39) expect(dangerCells(w, rd(w)).has(idx(cellOf(p.x), cellOf(p.y)))).toBe(false);
    }
    expect([tileAt(rd(w), 5, 2), pl(w, "bot").data.deaths]).toEqual([".", 0]); // then it goes and bombs the brick
  });
});

describe("bomb slot", () => {
  const slot = (w: World, id = "a") => [pl(w, id).data.bombs, pl(w, id).data.extraIn];
  const bombOf = (w: World, id: string) => bombs(w).find((b) => b.data.owner === id)!;

  /** a drops a bomb at (1,1), steps away to (5,5) and the bomb goes off in the last of these two ticks. */
  function blastOnce(w: World): void {
    put(w, "a", 1, 1);
    tick(w, { a: bomb });
    put(w, "a", 5, 5);
    bombOf(w, "a").data.fuse = 1;
    tick(w);
    expect(blasts(w).length).toBeGreaterThan(0);
  }

  /** `victim`, alive and unprotected at (7,9), burns in a one-cell blast of `owner` for one tick. */
  function hit(w: World, victim: string, owner: string): void {
    put(w, victim, 7, 9);
    const b = spawn<BlastData>(w, { kind: "blast", x: centre(7), y: centre(9), r: 1, data: { owner, ticksLeft: 2, cx: 7, cy: 9, up: 0, down: 0, left: 0, right: 0 } });
    tick(w);
    expect(pl(w, victim).data.dead).toBe(true);
    b.data.ticksLeft = 1; // gone at the start of the next tick
  }

  it("is full while the bomb is in hand or on the field, empty from its blast on, and full again exactly 60 ticks (4 s) later", () => {
    const w = arena({ a: [1, 1] });
    expect(slot(w)).toEqual([1, 0]);
    tick(w, { a: bomb });
    put(w, "a", 5, 5);
    tick(w, {}, config.fuseTicks - 1);
    expect([bombs(w).length, slot(w)]).toEqual([1, [1, 0]]);
    tick(w);
    expect([blasts(w).length, slot(w)]).toEqual([1, [0, 60]]);
    for (let left = 59; left > 0; left--) {
      tick(w);
      expect(slot(w)).toEqual([0, left]);
    }
    tick(w);
    expect(slot(w)).toEqual([1, 0]);
    tick(w, {}, 400); // no second one, however long the wait
    expect(slot(w)).toEqual([1, 0]);
    expect([config.extraBombTicks, config.bombsPerPlayer]).toEqual([60, 1]);
  });

  it("a press drops nothing 59 ticks after the blast, and a bomb 60 ticks after it", () => {
    for (const wait of [1, 30, 59, 60]) {
      const w = arena({ a: [1, 1] });
      blastOnce(w);
      tick(w, {}, wait - 1);
      tick(w, { a: bomb });
      expect({ wait, dropped: bombs(w).length }).toEqual({ wait, dropped: wait === 60 ? 1 : 0 });
    }
  });

  it("every later bomb empties it just the same", () => {
    const w = arena({ a: [1, 1] });
    noSink(w);
    noCraters(w);
    for (let i = 0; i < 3; i++) {
      blastOnce(w);
      expect(slot(w)).toEqual([0, config.extraBombTicks]);
      tick(w, {}, config.extraBombTicks);
      expect(slot(w)).toEqual([1, 0]);
    }
  });

  it("a bomb set off by someone else's recharges its own owner's slot", () => {
    const w = arena({ a: [1, 1], b: [3, 1], c: [9, 9] });
    tick(w, { a: bomb, b: bomb });
    put(w, "a", 5, 5);
    put(w, "b", 7, 7);
    bombOf(w, "a").data.fuse = 1;
    tick(w);
    expect(blasts(w).map((b) => b.data.owner)).toEqual(["a", "a"]);
    expect(["a", "b", "c"].map((id) => slot(w, id))).toEqual([[0, config.extraBombTicks], [0, config.extraBombTicks], [1, 0]]);
  });

  it("the own knockout neither refills it nor stops the recharge, which runs on as a ghost and after", () => {
    const w = arena({ a: [1, 1], b: [13, 11] });
    noSink(w);
    tick(w, { a: bomb });
    bombOf(w, "a").data.fuse = 1; // a stands on it
    tick(w);
    expect([pl(w, "a").data.dead, bombs(w).length, slot(w)]).toEqual([true, 0, [0, config.extraBombTicks]]);
    tick(w, {}, config.respawnTicks);
    expect([pl(w, "a").data.dead, slot(w)]).toEqual([false, [0, config.extraBombTicks - config.respawnTicks]]);
    pl(w, "a").data.extraIn = 11;
    hit(w, "a", "b");
    expect([bombs(w).length, slot(w)]).toEqual([0, [0, 10]]);
    tick(w, {}, 9);
    expect(slot(w)).toEqual([0, 1]);
    tick(w);
    expect([pl(w, "a").data.dead, slot(w)]).toEqual([true, [1, 0]]);
  });

  it("a bomb that blasts while its owner is a ghost starts the recharge", () => {
    const w = arena({ a: [1, 1], b: [9, 9] });
    tick(w, { a: bomb });
    hit(w, "a", "b");
    expect([bombs(w).length, slot(w)]).toEqual([1, [1, 0]]);
    bombOf(w, "a").data.fuse = 1;
    tick(w);
    expect([pl(w, "a").data.dead, slot(w)]).toEqual([true, [0, config.extraBombTicks]]);
  });

  it("a credited knockout pays more than a usual recharge: the slot is full at once and the next bomb can be dropped in the next tick", () => {
    const w = arena({ a: [1, 1], b: [13, 11] });
    blastOnce(w);
    tick(w, {}, 20);
    tick(w, { a: bomb });
    expect([bombs(w).length, slot(w)]).toEqual([0, [0, config.extraBombTicks - 21]]);
    pl(w, "b").data.bombs = 0; // nothing to spill
    hit(w, "b", "a");
    expect(slot(w)).toEqual([1, 0]);
    tick(w, { a: bomb });
    expect(bombs(w).map((b) => b.data.owner)).toEqual(["a"]);
  });

  it("a knockout while the own bomb lies on the field gives no second one", () => {
    const w = arena({ a: [1, 1], b: [13, 11] });
    tick(w, { a: bomb });
    pl(w, "b").data.bombs = 0; // nothing to spill
    hit(w, "b", "a");
    expect(slot(w)).toEqual([1, 0]);
    put(w, "a", 5, 5);
    tick(w, { a: bomb });
    expect(bombs(w).map((b) => [b.data.cx, b.data.cy])).toEqual([[1, 1]]);
    expect(pl(w, "a").data.saved).toBe(config.koSaveMaxTicks);
    tick(w); // that press blew the bomb, and the recharge is shorter by what the knockout saved
    expect([bombs(w).length, slot(w)]).toEqual([0, [0, config.extraBombTicks + TRIGGER_COST_TICKS - config.koSaveMaxTicks]]);
  });

  it("a bomb lost to the sea or a crater leaves it full: the player can drop again at once", () => {
    const ways: Record<string, (w: World) => void> = {
      sea: (w) => { rd(w).sinkIn = 1; },
      crater: (w) => { Object.assign(rd(w), { crater: idx(1, 1), craterIn: 1 }); },
    };
    for (const [way, lose] of Object.entries(ways)) {
      const w = arena({ a: [1, 1] });
      tick(w, { a: bomb });
      put(w, "a", 5, 5);
      lose(w);
      tick(w);
      expect({ way, bombs: bombs(w).length, blasts: blasts(w).length, slot: slot(w) }).toEqual({ way, bombs: 0, blasts: 0, slot: [1, 0] });
      tick(w, { a: bomb });
      expect({ way, bombs: bombs(w).length }).toEqual({ way, bombs: 1 });
    }
  });

  it("a new round starts with a full one", () => {
    const w = arena({ a: [1, 1] });
    blastOnce(w);
    rd(w).ticksLeft = 1;
    tick(w, {}, config.resultsSeconds * config.tickHz);
    expect([rd(w).round, pl(w, "a").data.bombs]).toEqual([1, 0]);
    tick(w);
    expect([rd(w).round, slot(w)]).toEqual([2, [1, 0]]);
  });

  describe("crates", () => {
    const brick = (w: World, ...cells: [number, number][]) => { for (const [x, y] of cells) setTile(w, x, y, "b"); };

    it("a blast without crates leaves the full recharge", () => {
      const w = arena({ a: [1, 1] });
      blastOnce(w);
      expect(slot(w)).toEqual([0, 60]);
      expect(config.crateCutTicks).toBe(30);
    });

    it("one crate takes 30 ticks (2 s) off the recharge that its own blast started", () => {
      const w = arena({ a: [1, 1] });
      brick(w, [2, 1]);
      blastOnce(w);
      expect([tileAt(rd(w), 2, 1), slot(w)]).toEqual([".", [0, 30]]);
      tick(w, {}, 29);
      expect(slot(w)).toEqual([0, 1]);
      tick(w);
      expect(slot(w)).toEqual([1, 0]);
    });

    it("two crates fill the slot at once: the next press drops a bomb", () => {
      const w = arena({ a: [1, 1] });
      brick(w, [2, 1], [1, 2]);
      blastOnce(w);
      expect(slot(w)).toEqual([1, 0]);
      tick(w, { a: bomb });
      expect(bombs(w).map((b) => b.data.owner)).toEqual(["a"]);
    });

    it("each crate takes exactly 30 ticks off, however many the player broke before: none fills the slot beyond that", () => {
      const w = arena({ a: [1, 1] });
      noSink(w);
      noCraters(w);
      noPotato(w);
      for (let nth = 1; nth <= 12; nth++) { // one crate per recharge
        put(w, "a", 1, 1);
        brick(w, [2, 1]);
        blastOnce(w);
        expect({ nth, tile: tileAt(rd(w), 2, 1), slot: slot(w) }).toEqual({ nth, tile: ".", slot: [0, config.extraBombTicks - config.crateCutTicks] });
        tick(w, {}, config.extraBombTicks - config.crateCutTicks);
        expect({ nth, slot: slot(w) }).toEqual({ nth, slot: [1, 0] });
      }
    });

    it("crates broken by someone else's bomb count for whoever set it off", () => {
      const w = arena({ a: [1, 1], b: [3, 1] });
      brick(w, [4, 1]); // only b's bomb reaches it
      tick(w, { a: bomb, b: bomb });
      put(w, "a", 5, 5);
      put(w, "b", 7, 7);
      bombOf(w, "a").data.fuse = 1;
      tick(w);
      expect([tileAt(rd(w), 4, 1), blasts(w).length]).toEqual([".", 2]);
      expect(slot(w, "a")).toEqual([0, 30]);
      expect(slot(w, "b")).toEqual([0, 60]);
    });

    it("a crate whose chain nobody started counts for nobody", () => {
      for (const root of ["", "gone"]) {
        const w = arena({ a: [1, 1] });
        brick(w, [2, 1]);
        tick(w, { a: bomb });
        put(w, "a", 5, 5);
        Object.assign(bombOf(w, "a").data, { fuse: 1, rootOwner: root });
        tick(w);
        expect([tileAt(rd(w), 2, 1), slot(w)]).toEqual([".", [0, 60]]);
      }
    });

    it("broken while the own bomb still lies on the field, they gain nothing: no second bomb", () => {
      const w = arena({ a: [9, 9], b: [1, 1] });
      brick(w, [2, 1]);
      tick(w, { a: bomb, b: bomb });
      put(w, "a", 5, 5);
      put(w, "b", 7, 7);
      Object.assign(bombOf(w, "b").data, { fuse: 1, rootOwner: "a" });
      tick(w);
      expect([tileAt(rd(w), 2, 1), slot(w), bombs(w).length]).toEqual([".", [1, 0], 1]);
      tick(w, { a: bomb });
      expect(bombs(w).map((b) => [b.data.cx, b.data.cy])).toEqual([[9, 9]]);
    });

    it("a ghost's bomb earns the cut too, and the recharge runs on from there", () => {
      const w = arena({ a: [1, 1], b: [13, 11] });
      brick(w, [2, 1]);
      tick(w, { a: bomb });
      hit(w, "a", "b");
      bombOf(w, "a").data.fuse = 1;
      tick(w);
      expect([pl(w, "a").data.dead, tileAt(rd(w), 2, 1), slot(w)]).toEqual([true, ".", [0, 30]]);
      tick(w, {}, 29);
      expect(slot(w)).toEqual([0, 1]);
      tick(w);
      expect([pl(w, "a").data.dead, slot(w)]).toEqual([true, [1, 0]]);
    });
  });

  describe("walking", () => {
    const go = (dx: number, dy = 0): Input => ({ dx, dy, action: false });
    /** [px towards the next tile, ticks cut so far, tiles paid so far] */
    const walk = (w: World, id = "a") => [pl(w, id).data.walked, pl(w, id).data.walkCut, pl(w, id).data.steps];

    /** a at (1,1) with an empty slot, and nothing coming up that could disturb a long walk. */
    function recharging(extraIn: number = config.extraBombTicks): World {
      const w = arena({ a: [1, 1] });
      noSink(w);
      noCraters(w);
      rd(w).speedIn = 1e9;
      Object.assign(pl(w, "a").data, { bombs: 0, extraIn });
      return w;
    }

    /** a walks without a pause, back and forth along the free top row. */
    function pace(w: World, n: number): void {
      const a = pl(w, "a");
      let dir = 1;
      for (let i = 0; i < n; i++) {
        if (a.x >= centre(config.cols - 2)) dir = -1;
        else if (a.x <= centre(1)) dir = 1;
        tick(w, { a: go(dir) });
      }
    }

    it("every tile takes 3 or 4 ticks off at once, so the slot is full after 42 ticks instead of 60", () => {
      const w = recharging();
      pace(w, 7);
      expect([slot(w), walk(w)]).toEqual([[0, 53], [35, 0, 0]]);
      for (const [left, cut, steps] of [[49, 3, 1], [37, 7, 2], [25, 11, 3], [13, 15, 4], [2, 18, 5]]) {
        pace(w, steps === 1 ? 1 : 8); // 8 ticks per tile
        expect([slot(w), walk(w)]).toEqual([[0, left], [0, cut, steps]]);
      }
      pace(w, 1);
      expect([slot(w), walk(w)]).toEqual([[0, 1], [5, 18, 5]]);
      pace(w, 1);
      expect([slot(w), walk(w)]).toEqual([[1, 0], [0, 0, 0]]);
      const still = recharging();
      tick(still, {}, 59);
      expect([slot(still), walk(still)]).toEqual([[0, 1], [0, 0, 0]]);
      expect([config.walkCutTiles, config.walkCutTicks, config.walkCutMaxTicks]).toEqual([4, 15, 150]);
    });

    it("after a bomb that broke a crate walking fills the slot after 23 ticks, standing still after 30", () => {
      const ticksToFill = (walks: boolean) => {
        const w = arena({ a: [1, 1] });
        noSink(w);
        noCraters(w);
        spawn<BombData>(w, { kind: "bomb", x: centre(8), y: centre(1), r: 1, data: { owner: "a", rootOwner: "a", fuse: 1, fuseMax: 1, range: 1, type: "normal", cx: 8, cy: 1 } });
        setTile(w, 9, 1, "b");
        tick(w);
        expect([slot(w), walk(w)]).toEqual([[0, config.extraBombTicks - config.crateCutTicks], [0, 0, 0]]);
        let n = 0;
        for (; slot(w)[0] === 0; n++) if (walks) pace(w, 1); else tick(w);
        return n;
      };
      expect([ticksToFill(true), ticksToFill(false)]).toEqual([23, 30]);
    });

    it("4 tiles take exactly 15 ticks off, 8 tiles exactly 30", () => {
      const w = recharging(1000);
      pace(w, 32);
      expect([slot(w), walk(w)]).toEqual([[0, 1000 - 32 - 15], [0, 15, 4]]);
      pace(w, 32);
      expect([slot(w), walk(w)]).toEqual([[0, 1000 - 64 - 30], [0, 30, 8]]);
    });

    it("a cut that takes the rest fills the slot at once: the next press drops a bomb", () => {
      const w = recharging(10);
      pace(w, 7);
      expect(slot(w)).toEqual([0, 3]);
      pace(w, 1); // 2 left, and the tile is worth 3
      expect([slot(w), walk(w)]).toEqual([[1, 0], [0, 0, 0]]);
      tick(w, { a: bomb });
      expect(bombs(w).map((b) => b.data.owner)).toEqual(["a"]);
    });

    it("px beyond a tile count towards the next one, and rounding never costs a step", () => {
      const fast = recharging(1000);
      pl(fast, "a").data.boost = 1000;
      pace(fast, 25); // 6.5 px each
      expect(walk(fast)[0]).toBeCloseTo(25 * 6.5 - 4 * config.cell);
      expect([walk(fast).slice(1), slot(fast)]).toEqual([[15, 4], [0, 1000 - 25 - 15]]);
      const short = recharging(1000);
      pl(short, "a").data.walked = config.cell - config.moveSpeed - 1e-9;
      pace(short, 1);
      expect(walk(short)).toEqual([0, 3, 1]);
    });

    it("pushing against a wall, a brick or a bomb counts nothing", () => {
      for (const what of ["wall", "brick", "bomb"]) {
        const w = recharging(1000);
        if (what === "brick") setTile(w, 2, 1, "b");
        if (what === "bomb") spawn<BombData>(w, { kind: "bomb", x: centre(2), y: centre(1), r: 1, data: { owner: "x", rootOwner: "x", fuse: 500, fuseMax: 500, range: 1, type: "normal", cx: 2, cy: 1 } });
        tick(w, { a: go(what === "wall" ? -1 : 1) }, 100);
        expect({ what, walk: walk(w), slot: slot(w) }).toEqual({ what, walk: [0, 0, 0], slot: [0, 900] });
      }
    });

    it("lining up at a corner counts the px it moves the player", () => {
      const w = recharging();
      pl(w, "a").x += 10;
      tick(w, { a: go(0, 1) }, 3); // 10 px back to the column, then 5 px down
      expect([pl(w, "a").x, pl(w, "a").y, walk(w)]).toEqual([centre(1), centre(1) + 5, [15, 0, 0]]);
    });

    it("jitter over a cell border counts only the px moved", () => {
      const w = recharging(1000);
      const a = pl(w, "a");
      a.x = 2 * config.cell - 5;
      const cells = new Set<number>();
      for (let i = 0; i < 31; i++) {
        tick(w, { a: go(i % 2 ? -1 : 1) });
        cells.add(cellOf(a.x));
      }
      expect([[...cells].sort(), walk(w)]).toEqual([[1, 2], [35, 11, 3]]);
      tick(w, { a: go(-1) });
      expect(walk(w)).toEqual([0, 15, 4]);
    });

    it("with a full slot nothing is saved up", () => {
      const w = recharging();
      Object.assign(pl(w, "a").data, { bombs: 1, extraIn: 0 });
      pace(w, 100);
      expect([slot(w), walk(w)]).toEqual([[1, 0], [0, 0, 0]]);
      Object.assign(pl(w, "a").data, { bombs: 0, extraIn: 60 });
      pace(w, 1);
      expect(walk(w)).toEqual([5, 0, 0]);
    });

    it("a new recharge starts without progress, and so does every way the slot gets full", () => {
      const w = arena({ a: [1, 1] });
      Object.assign(pl(w, "a").data, { walked: 20, walkCut: 30, steps: 8 });
      blastOnce(w);
      expect([slot(w), walk(w)]).toEqual([[0, 60], [0, 0, 0]]);

      const ways: Record<string, (w: World) => void> = {
        time: (w) => { pl(w, "a").data.extraIn = 1; tick(w); },
        crates: (w) => {
          pl(w, "a").data.extraIn = config.crateCutTicks;
          setTile(w, 9, 1, "b");
          spawn<BombData>(w, { kind: "bomb", x: centre(8), y: centre(1), r: 1, data: { owner: "b", rootOwner: "a", fuse: 1, fuseMax: 1, range: 1, type: "normal", cx: 8, cy: 1 } });
          tick(w);
        },
        knockout: (w) => { pl(w, "a").data.extraIn = config.koRefundTicks; pl(w, "b").data.bombs = 0; hit(w, "b", "a"); },
        round: (w) => { rd(w).ticksLeft = 1; tick(w, {}, config.resultsSeconds * config.tickHz + 1); },
      };
      for (const [way, fill] of Object.entries(ways)) {
        const w = arena({ a: [1, 1], b: [13, 11] });
        Object.assign(pl(w, "a").data, { bombs: 0, extraIn: 500, walked: 20, walkCut: 30, steps: 8 });
        fill(w);
        expect({ way, slot: slot(w), walk: walk(w) }).toEqual({ way, slot: [1, 0], walk: [0, 0, 0] });
      }
    });

    it("a shove counts nothing", () => {
      const w = recharging();
      put(w, "a", 8, 5);
      spawn<BombData>(w, { kind: "bomb", x: centre(5), y: centre(5), r: 1, data: { owner: "x", rootOwner: "x", fuse: 1, fuseMax: 1, range: 2, type: "normal", cx: 5, cy: 5 } });
      tick(w);
      expect([cellOf(pl(w, "a").x), slot(w), walk(w)]).toEqual([9, [0, 59], [0, 0, 0]]);
    });

    it("the own knockout loses the px but not the tiles and cuts made; drifting as a ghost and the respawn count nothing", () => {
      const w = recharging(1000);
      pace(w, 44);
      expect([slot(w), walk(w)]).toEqual([[0, 938], [20, 18, 5]]);
      hit(w, "a", "x");
      expect([slot(w), walk(w)]).toEqual([[0, 937], [0, 18, 5]]);
      const x = pl(w, "a").x;
      tick(w, { a: go(-1) }, config.respawnTicks - 1);
      expect([pl(w, "a").data.dead, pl(w, "a").x < x - 2 * config.cell, walk(w)]).toEqual([true, true, [0, 18, 5]]);
      tick(w);
      expect([pl(w, "a").data.dead, slot(w), walk(w)]).toEqual([false, [0, 937 - config.respawnTicks], [0, 18, 5]]);
      put(w, "a", 1, 1);
      pace(w, 8);
      expect(walk(w)).toEqual([0, 22, 6]); // the sum goes on where it was
    });

    it("takes at most 150 ticks (10 s) off one recharge, then counts no further", () => {
      const w = recharging(1000);
      pace(w, 319);
      expect([slot(w), walk(w)]).toEqual([[0, 1000 - 319 - 146], [35, 146, 39]]);
      pace(w, 1);
      expect([slot(w), walk(w)]).toEqual([[0, 1000 - 320 - 150], [0, 150, 40]]);
      pace(w, 200);
      expect([slot(w), walk(w)]).toEqual([[0, 1000 - 520 - 150], [0, 150, 40]]);
    });
  });

  it("over a whole bot round nobody has more than one bomb, an empty slot always recharges, and ticks are saved only while none does", () => {
    const w = createWorld(5);
    rules.init!(w);
    const ids = Array.from({ length: 8 }, (_, i) => `bot:${i + 1}`);
    for (const id of ids) joinPlayer(w, rules, id, id);
    const wrong: unknown[] = [];
    let empty = 0, saving = 0, kept = 0;
    const own = (id: string) => bombs(w).filter((b) => b.data.owner === id && (b.data.type === "normal" || b.data.type === HEAVY_BOMB));
    while (rd(w).phase === "play") {
      const before = new Map(ids.map((id) => [id, { saved: pl(w, id).data.saved, live: own(id).length }]));
      tick(w, Object.fromEntries(ids.map((id, i) => [id, rules.bot!(w, id, i + 1)])));
      for (const id of ids) {
        const [held, left] = slot(w, id);
        const { saved, kos } = pl(w, id).data;
        const live = own(id).length;
        if (kos !== 0 || saved < 0 || saved > config.koSaveMaxTicks || (saved > 0 && left > 0)) wrong.push([w.tick, id, "saved", kos, saved, left]);
        if (saved > 0) saving++;
        const was = before.get(id)!;
        if (was.live && !live && held && saved < was.saved) kept++; // its bomb went off, and the slot is full
        if (!(held === 1 && left === 0 && live <= 1) && !(held === 0 && left > 0 && left <= config.extraBombTicks + TRIGGER_COST_TICKS && live === 0)) wrong.push([w.tick, id, held, left, live]);
        if (!held) empty++;
      }
    }
    expect(wrong).toEqual([]);
    expect(empty).toBeGreaterThan(1000);
    expect(saving).toBeGreaterThan(100);
    expect(kept).toBeGreaterThan(0); // the bots went on playing after such a blast too
  });

  it("a recharging bot does not press, keeps walking and stays out of danger", () => {
    const w = arena({ a: [1, 1], bot: [5, 5] });
    noSink(w);
    setTile(w, 5, 2, "b"); // worth a bomb, had it one
    Object.assign(pl(w, "bot").data, { bombs: 0, extraIn: 90 }); // long enough to recharge through the whole loop
    const seen = new Set<number>();
    for (let t = 1; t < config.extraBombTicks; t++) {
      const inp = rules.bot!(w, "bot", 1);
      expect(inp.action).toBe(false);
      tick(w, { bot: inp, a: t % 60 === 1 ? bomb : idle });
      expect(pl(w, "bot").data.bombs).toBe(0);
      seen.add(idx(cellOf(pl(w, "bot").x), cellOf(pl(w, "bot").y)));
    }
    expect(seen.size).toBeGreaterThan(5);
    expect(pl(w, "bot").data.deaths).toBe(0);
  });
});

describe("remote trigger", () => {
  const slot = (w: World, id: string) => [pl(w, id).data.bombs, pl(w, id).data.extraIn];
  const bombOf = (w: World, id: string) => bombs(w).find((b) => b.data.owner === id)!;
  const fired = (w: World) => blasts(w).map((b) => [b.data.cx, b.data.cy, b.data.owner, b.data.remote]);

  /** a's bomb lies at (3,1), 5 ticks old, and a stands far away at (9,9) with the button up. */
  function out(players: Record<string, [number, number]> = {}): World {
    const w = arena({ a: [3, 1], ...players });
    tick(w, { a: bomb });
    put(w, "a", 9, 9);
    tick(w, {}, 4);
    return w;
  }

  /** a, knocked out by b, respawns in this tick while their bomb still lies at (3,1); `inp` is a's input before and in it. */
  function respawned(before: Input, during: Input): World {
    const w = out({ b: [13, 11] });
    Object.assign(pl(w, "a").data, { dead: true, respawn: 3, revenge: 0 });
    tick(w, { a: before }, 2);
    tick(w, { a: during });
    expect([pl(w, "a").data.dead, bombs(w).length]).toEqual([false, 1]);
    put(w, "a", 9, 9);
    return w;
  }

  it("a fresh press blows the own bomb on the next tick, and neither drops another nor starts a charge", () => {
    const w = out();
    tick(w, { a: bomb });
    expect([bombs(w).length, blasts(w).length, pl(w, "a").data.charge]).toEqual([1, 0, 0]);
    tick(w, { a: bomb });
    expect([bombs(w).length, fired(w), pl(w, "a").data.charge]).toEqual([0, [[3, 1, "a", "a"]], 0]);
  });

  it("works on a heavy bomb too, with its longer reach", () => {
    const w = arena({ a: [5, 5] });
    tick(w, { a: bomb }, config.heavyChargeTicks);
    expect(bombOf(w, "a").data.type).toBe(HEAVY_BOMB);
    put(w, "a", 9, 9);
    tick(w);
    tick(w, { a: bomb });
    tick(w);
    expect(fired(w)).toEqual([[5, 5, "a", "a"]]);
    expect(blasts(w)[0].data.up).toBe(config.blastRange + config.heavyRangeBonus);
  });

  it("not by the button held since the drop, nor by a double tap on the bomb's own cell", () => {
    const held = arena({ a: [3, 1] });
    tick(held, { a: { ...right, action: true } }, 20); // walks off, button down
    expect(cellOf(pl(held, "a").x)).toBeGreaterThan(3);
    const tapped = arena({ a: [3, 1] });
    for (let i = 0; i < 10; i++) tick(tapped, { a: i % 2 ? idle : bomb });
    for (const [w, age] of [[held, 20], [tapped, 10]] as const) {
      expect([bombs(w).length, bombOf(w, "a").data.fuse, bombOf(w, "a").data.remote]).toEqual([1, config.fuseTicks - age + 1, undefined]);
    }
  });

  it("costs exactly 1 s: the next bomb drops 75 ticks after the blast, 60 after one that went off by itself", () => {
    expect(TRIGGER_COST_TICKS).toBe(15);
    for (const [press, ticks] of [[true, 75], [false, 60]] as const) {
      for (const wait of [ticks - 1, ticks]) {
        const w = out();
        if (press) tick(w, { a: bomb });
        else bombOf(w, "a").data.fuse = 1;
        tick(w);
        expect([blasts(w).length, slot(w, "a")]).toEqual([1, [0, ticks]]);
        tick(w, {}, wait - 1);
        tick(w, { a: bomb });
        expect({ press, wait, dropped: bombs(w).length }).toEqual({ press, wait, dropped: wait === ticks ? 1 : 0 });
      }
    }
  });

  it("sets off a rival's bomb for whoever pressed: they get the knockout and a full slot, the rival pays the usual 60", () => {
    const w = arena({ a: [3, 1], b: [5, 1], v: [7, 1] });
    tick(w, { a: bomb, b: bomb });
    put(w, "a", 9, 9);
    put(w, "b", 1, 11);
    tick(w);
    pl(w, "v").data.bombs = 0; // nothing to spill
    tick(w, { a: bomb });
    tick(w);
    expect(fired(w)).toEqual([[3, 1, "a", "a"], [5, 1, "a", undefined]]);
    expect([pl(w, "v").data.dead, pl(w, "v").data.killer]).toEqual([true, "a"]);
    expect([tally(w, "a"), tally(w, "b")]).toEqual([[0, 0, 1], [0, 0, 0]]);
    expect([slot(w, "a"), slot(w, "b")]).toEqual([[1, 0], [0, config.extraBombTicks]]);
  });

  it("never touches a rival's bomb: a press drops the own one as ever", () => {
    const w = out({ b: [13, 11] });
    tick(w, { b: bomb });
    expect(bombs(w).map((b) => [b.data.owner, b.data.fuse, b.data.remote])).toEqual([["a", config.fuseTicks - 5, undefined], ["b", config.fuseTicks, undefined]]);
  });

  it("not for ghosts: their press is the revenge bomb, and nothing once that is used", () => {
    const w = out();
    Object.assign(pl(w, "a").data, { dead: true, respawn: config.respawnTicks, revenge: config.revengeWindowTicks });
    tick(w, { a: bomb });
    expect(pl(w, "a").data.revengeSeq).toBe(1);
    tick(w);
    tick(w, { a: bomb });
    tick(w);
    const normal = bombs(w).find((b) => b.data.type !== REVENGE_BOMB)!.data;
    expect([blasts(w).length, normal.fuse, normal.remote]).toEqual([0, config.fuseTicks - 8, undefined]);
  });

  it("not by a button held through the respawn, or first pressed in its tick, but by the next press", () => {
    for (const before of [bomb, idle]) {
      const w = respawned(before, bomb);
      tick(w, { a: bomb }, 5);
      expect([bombs(w).length, bombOf(w, "a").data.remote]).toEqual([1, undefined]);
      tick(w);
      tick(w, { a: bomb });
      tick(w);
      expect(fired(w)).toEqual([[3, 1, "a", "a"]]);
    }
    const w = respawned(bomb, idle); // let go just in time
    tick(w, { a: bomb });
    tick(w);
    expect(fired(w)).toEqual([[3, 1, "a", "a"]]);
  });

  it("is free when the bomb goes off on the next tick anyway", () => {
    for (const [fuse, cost] of [[2, 0], [3, TRIGGER_COST_TICKS]]) { // it burns down by one before the press counts
      const w = out();
      bombOf(w, "a").data.fuse = fuse;
      tick(w, { a: bomb });
      tick(w);
      expect({ fuse, slot: slot(w, "a"), remote: blasts(w)[0].data.remote }).toEqual({ fuse, slot: [0, config.extraBombTicks + cost], remote: cost ? "a" : undefined });
    }
  });

  it("costs nothing when the sea takes the bomb first", () => {
    const w = out();
    rd(w).sinkIn = 1;
    tick(w, { a: bomb });
    expect([bombs(w).length, slot(w, "a")]).toEqual([0, [1, 0]]);
    tick(w);
    expect([blasts(w).length, slot(w, "a")]).toEqual([0, [1, 0]]);
  });

  describe("bots", () => {
    /** bot's bomb lies at (3,1), `age` ticks old, its arms reaching (1,1), (5,1) and (3,3); v has no bomb in hand to spill. */
    function lain(bot: [number, number], v: [number, number], age = 20): World {
      const w = arena({ bot: [3, 1], v: [13, 11] });
      noSink(w);
      noCraters(w);
      rd(w).speedIn = 1e9;
      tick(w, { bot: bomb });
      put(w, "bot", ...bot);
      put(w, "v", ...v);
      tick(w); // lets go of the button
      Object.assign(pl(w, "v").data, { bombs: 0, extraIn: 1e9 });
      bombOf(w, "bot").data.fuse = config.fuseTicks - age;
      w.tick = 700; // the turn of every n below
      return w;
    }
    const NS = Array.from({ length: 40 }, (_, i) => 4 * i);
    /** The bot numbers that would press now: only a share of them, by the bomb's cell. */
    const pressing = (w: World) => NS.filter((n) => rules.bot!(w, "bot", n).action);

    it("blow it on a rival in its cross from round the corner, standing still, and survive; not every bot does", () => {
      const w = lain([5, 3], [1, 1]);
      const ns = pressing(w);
      expect(ns.length).toBeGreaterThan(NS.length / 2);
      expect(ns.length).toBeLessThan(NS.length);
      const press = rules.bot!(w, "bot", ns[0]);
      expect(press).toEqual(bomb);
      tick(w, { bot: press });
      tick(w, { bot: rules.bot!(w, "bot", ns[0]) });
      expect(fired(w)).toEqual([[3, 1, "bot", "bot"]]);
      expect([pl(w, "v").data.dead, pl(w, "v").data.killer, pl(w, "bot").data.dead]).toEqual([true, "bot", false]);
    });

    it("not while they stand in its cross or on it, nor with the button still down", () => {
      for (const at of [[3, 1], [3, 3], [5, 1]] as const) expect(pressing(lain([...at], [1, 1]))).toEqual([]);
      const held = lain([5, 3], [1, 1]);
      pl(held, "bot").data.held = true;
      expect(pressing(held)).toEqual([]);
    });

    it("not for a rival outside it, a protected, a shielded or a dead one", () => {
      expect(pressing(lain([5, 3], [1, 5]))).toEqual([]);
      for (const spared of [{ protect: 20 }, { shield: true }, { dead: true, respawn: 20 }]) {
        const w = lain([5, 3], [1, 1]);
        Object.assign(pl(w, "v").data, spared);
        expect(pressing(w)).toEqual([]);
      }
    });

    it("only once it has lain for 1 s, and not in its last ticks", () => {
      expect(config.botTriggerWaitTicks).toBe(15);
      const at = (age: number) => pressing(lain([5, 3], [1, 1], age)).length > 0;
      expect([14, 15, 35, 36].map(at)).toEqual([false, true, true, false]);
    });

    it("count what it sets off: a rival in the chain's reach, themselves in the reach of a bomb the rival spills", () => {
      const chain = lain([5, 5], [7, 1]);
      expect(pressing(chain)).toEqual([]);
      spawn<BombData>(chain, { kind: "bomb", x: centre(5), y: centre(1), r: 1, data: { owner: "v", rootOwner: "v", fuse: 40, fuseMax: 45, range: 2, type: "normal", cx: 5, cy: 1 } });
      expect(pressing(chain).length).toBeGreaterThan(0);
      const spill = lain([5, 2], [5, 1]);
      expect(pressing(spill).length).toBeGreaterThan(0);
      Object.assign(pl(spill, "v").data, { bombs: 1, extraIn: 0 });
      expect(pressing(spill)).toEqual([]);
    });

    it("not when its shockwave would shove them into the sea", () => {
      const w = lain([6, 1], [1, 1]);
      expect(pressing(w).length).toBeGreaterThan(0);
      setTile(w, 7, 1, WATER);
      expect(pressing(w)).toEqual([]);
    });

    it("nor when that shockwave reaches them past a grate", () => {
      for (const grate of [false, true]) {
        const w = lain([7, 1], [1, 1]);
        setTile(w, 8, 1, WATER);
        if (grate) rd(w).grates = [idx(4, 1)];
        expect({ grate, presses: pressing(w).length > 0 }).toEqual({ grate, presses: !grate });
        tick(w, { bot: bomb });
        tick(w);
        expect({ grate, drowned: pl(w, "bot").data.drowned }).toEqual({ grate, drowned: grate }); // as it would have been
      }
    });

    it("in ordinary play one goes off every 10 s or so, mostly on a rival and hardly ever on themselves", () => {
      const ids = Array.from({ length: 8 }, (_, i) => `bot:${i + 1}`);
      const seeds = [1, 2, 3, 4, 5, 6];
      let blown = 0, hit = 0, self = 0;
      for (const seed of seeds) {
        const w = createWorld(seed);
        rules.init!(w);
        for (const id of ids) joinPlayer(w, rules, id, id);
        const seen = new Set<string>(), hits = new Set<string>();
        const dead = new Set<string>();
        for (let t = 0; t < config.roundSeconds * config.tickHz; t++) {
          runTick(w, rules, Object.fromEntries(ids.map((id, i) => [id, rules.bot!(w, id, i + 1)])));
          const remote = blasts(w).filter((b) => b.data.remote);
          for (const b of remote) seen.add(b.id);
          for (const p of bodies<PlayerData>(w, "player")) {
            if (!p.data.dead) { dead.delete(p.id); continue; }
            if (dead.has(p.id)) continue;
            dead.add(p.id);
            for (const b of remote) {
              if (p.data.killer === b.data.remote) hits.add(b.id);
              else if (p.data.killer === "" && p.id === b.data.remote) self++; // by whatever, while it burns
            }
          }
        }
        blown += seen.size;
        hit += hits.size;
      }
      // Measured over 40 rounds: 5.9 a minute (single sets of six 4.8 to 6.4), 4% of them with the bot itself knocked out (by a spilled bomb or a shove).
      expect(blown / (seeds.length * config.roundSeconds / 60)).toBeGreaterThan(4);
      expect(hit).toBeGreaterThan(0.6 * blown);
      expect(self).toBeLessThan(0.06 * blown);
    }, 20000);
  });
});

describe("bots walk their recharge shorter", () => {
  /** A bot alone with an empty slot, and nothing coming up that could disturb it. */
  function lone(cx: number, cy: number): World {
    const w = arena({ bot: [cx, cy] });
    noSink(w);
    noCraters(w);
    rd(w).speedIn = 1e9;
    delete w.entities[REACTOR_ID];
    rd(w).reactorIn = 1e9;
    Object.assign(pl(w, "bot").data, { bombs: 0, extraIn: config.extraBombTicks });
    return w;
  }
  /** Lets bot n play until its slot is full; returns the ticks that took and the cells it was on, one entry per change. */
  function refill(w: World, n: number): { ticks: number; path: number[] } {
    const at = () => idx(cellOf(pl(w, "bot").x), cellOf(pl(w, "bot").y));
    const path = [at()];
    let ticks = 0;
    while (pl(w, "bot").data.bombs === 0) {
      tick(w, { bot: rules.bot!(w, "bot", n) });
      ticks++;
      if (at() !== path[path.length - 1]) path.push(at());
    }
    return { ticks, path };
  }
  const EARLY = 42; // 5 tiles of 8 ticks take 18 of the 60 off; the 6th would need 48 ticks of walking

  it("in the open they never pause or turn back, so the slot is full 18 ticks early", () => {
    for (let n = 0; n < 12; n++) {
      for (const [cx, cy] of [[5, 5], [1, 1], [13, 6], [7, 11]] as const) {
        const { ticks, path } = refill(lone(cx, cy), n);
        expect({ n, cx, cy, ticks }).toEqual({ n, cx, cy, ticks: EARLY });
        expect(path.some((c, i) => i > 1 && c === path[i - 2])).toBe(false);
      }
    }
  });

  it("in a pocket of two cells they go to and fro between the middles, in one of a single cell they stay", () => {
    const w = lone(1, 1);
    setTile(w, 1, 2, "#");
    setTile(w, 3, 1, "#");
    const xs: number[] = [];
    for (let t = 0; t < EARLY; t++) {
      tick(w, { bot: rules.bot!(w, "bot", 1) });
      xs.push(pl(w, "bot").x);
    }
    expect(pl(w, "bot").data.bombs).toBe(1);
    const turns = xs.filter((x, i) => i > 0 && i < xs.length - 1 && (x - xs[i - 1]) * (xs[i + 1] - x) < 0);
    expect(turns.length).toBeGreaterThanOrEqual(4);
    expect(turns.every((x) => x === centre(1) || x === centre(2))).toBe(true);

    const cell = lone(1, 1);
    setTile(cell, 1, 2, "#");
    setTile(cell, 2, 1, "#");
    expect(refill(cell, 1)).toEqual({ ticks: config.extraBombTicks, path: [idx(1, 1)] });
  });

  it("fleeing without a bomb to drop, they go two steps further for a safe place with room to walk", () => {
    // The bomb burns the top row up to (6,1). One step down from the bot is a dead end of one cell; right of the fire is room.
    const flee = (bombsHeld: number) => {
      const w = lone(5, 1);
      setTile(w, 5, 2, ".");
      setTile(w, 5, 3, "#");
      for (const x of [1, 2, 3]) setTile(w, x, 1, "#");
      Object.assign(pl(w, "bot").data, bombsHeld ? { bombs: 1, extraIn: 0 } : {});
      spawn<BombData>(w, { kind: "bomb", x: centre(4), y: centre(1), r: 1, data: { owner: "x", rootOwner: "x", fuse: 45, fuseMax: 45, range: 2, type: "normal", cx: 4, cy: 1 } });
      const { dx, dy } = rules.bot!(w, "bot", 1);
      return [dx, dy];
    };
    expect(flee(0)).toEqual([1, 0]);
    expect(flee(1)).toEqual([0, 1]); // armed: the nearest safe cell, as ever
  });

  it("over whole rounds they walk nearly whenever a safe step exists, and never step from safety into danger but to shove a hot potato", () => {
    let could = 0, moved = 0;
    const wrong: unknown[] = [];
    for (const seed of [1, 2, 3, 4, 5, 6]) { // enough rounds: single ones vary from 0.92 to 0.99, mostly by how often bots stand in a crater to seal it
      const w = createWorld(seed);
      rules.init!(w);
      const ids = Array.from({ length: 8 }, (_, i) => `bot:${i + 1}`);
      for (const id of ids) joinPlayer(w, rules, id, id);
      while (rd(w).phase === "play") {
        const danger = dangerCells(w, rd(w));
        // They do step into the cross of a potato close by that they did not shove last, to shove it, but into no other danger that is near.
        const hot = potatoes(w).map((b) => ({ by: b.data.rootOwner, cx: b.data.cx, cy: b.data.cy }));
        // On the way there they may cross another bomb's cross, with more than the 2 steps (16 ticks) left that it takes to get in and out.
        const later = ({ type, fuse }: Partial<BombData>) => type === POTATO_BOMB || (type !== REACTOR_BOMB && fuse !== undefined && fuse > 16);
        const other = dangerCells({ ...w, entities: Object.fromEntries(Object.entries(w.entities).filter(([, e]) => !later(e.data as Partial<BombData>))) }, rd(w));
        const lured = (id: string, c: number) => !other.has(c) && hot.some((b) => b.by !== id && Math.abs(b.cx - (c % config.cols)) + Math.abs(b.cy - Math.floor(c / config.cols)) <= 5);
        // From 10 s before the collapse on, all land that is going to fall is danger to bots: they leave it for the core.
        const { sunk, sinkIn } = rd(w);
        if (sunk < config.sinkMaxRings && (sunk > 0 || sinkIn <= 10 * config.tickHz)) {
          for (let i = 0; i < rd(w).tiles.length; i++) if (ringOf(i % config.cols, Math.floor(i / config.cols)) <= config.sinkMaxRings) { danger.add(i); other.add(i); }
        }
        const laid = new Set(bodies<BombData>(w, "bomb").map((b) => idx(b.data.cx, b.data.cy)));
        const safe = (i: number) => rd(w).tiles[i] === "." && !laid.has(i) && !danger.has(i) && !rd(w).warps.includes(i); // a warp tile is no step to walk on
        // Whoever stands in a crater is left out: they stay to seal it, and knocked pillars leave many of those.
        const free = ids.filter((id) => {
          const { x, y, data: d } = pl(w, id);
          const c = idx(cellOf(x), cellOf(y));
          return !d.dead && d.warp === 0 && d.extraIn > 1 && rd(w).tiles[c] !== CRATER && !danger.has(c) && DIRS.some(([dx, dy]) => safe(c + dx + dy * config.cols));
        });
        const was = new Map(free.map((id) => [id, idx(cellOf(pl(w, id).x), cellOf(pl(w, id).y))]));
        const inputs = Object.fromEntries(ids.map((id, i) => [id, rules.bot!(w, id, i + 1)]));
        const swap = rd(w).swapped;
        tick(w, inputs);
        const traded = rd(w).swapped !== swap ? [rd(w).swapped!.by, rd(w).swapped!.leader] : [];
        for (const id of free) {
          const p = pl(w, id);
          if (traded.includes(id)) continue; // the swap token put them there, they did not walk
          if (p.data.dead || p.data.shoved >= SHOVE_TICKS - 1) continue; // knocked out or pushed this tick (also twice in a row), not walked
          could++;
          if (p.vx || p.vy) moved++;
          const c = idx(cellOf(p.x), cellOf(p.y));
          if (c !== was.get(id) && danger.has(c) && !lured(id, c)) wrong.push([seed, w.tick, id, c]);
        }
      }
    }
    expect(wrong).toEqual([]);
    expect(could).toBeGreaterThan(3000);
    expect(moved / could).toBeGreaterThan(0.95); // measured 0.989, and 0.79 when they walked to a target and waited there
  });
});

describe("knockouts", () => {
  it("chain reaction: every knockout goes to the owner of the bomb that started it", () => {
    const w = arena({ a: [1, 1], b: [3, 1], c: [5, 1] });
    tick(w, { a: bomb, b: bomb });
    put(w, "a", 1, 5); // safe
    put(w, "b", 3, 3); // in the blast of b's own bomb
    // c stays at (5,1): in reach of b's bomb only
    pl(w, "b").data.bombs = pl(w, "c").data.bombs = 0; // nothing to spill
    const [ba, bb] = bombs(w);
    ba.data.fuse = 1;
    bb.data.fuse = 40;
    tick(w);
    expect(bombs(w).length).toBe(0);
    expect(blasts(w).every((b) => b.data.owner === "a")).toBe(true);
    expect(pl(w, "c").data.dead).toBe(true);
    expect(pl(w, "b").data.dead).toBe(true);
    expect(pl(w, "a").data.dead).toBe(false);
    expect([tally(w, "a"), tally(w, "b")]).toEqual([[0, 0, 2], [0, 0, 0]]);
    expect(pl(w, "c").data.killer).toBe("a");
  });

  it("a bomb dropped into a burning blast goes off at once, credited to the blast's owner", () => {
    const w = arena({ a: [1, 1], b: [3, 1], c: [3, 3] });
    tick(w, { a: bomb });
    put(w, "a", 1, 5);
    bombs(w)[0].data.fuse = 1;
    pl(w, "b").data.protect = 99; // b stands in the blast, protected, and drops a bomb there
    tick(w);
    tick(w, { b: bomb });
    tick(w);
    expect(pl(w, "c").data.dead).toBe(true);
    expect(tally(w, "a")).toEqual([0, 0, 1]);
  });

  it("a chain reaction adds 1 per victim to its starter's knockouts, not 1 per bomb; bombs that hit nobody add nothing", () => {
    for (const victims of [0, 2]) {
      const w = arena({ a: [1, 1], b: [3, 1], c: [5, 1], u: [11, 9], v: [13, 9] });
      tick(w, { a: bomb, b: bomb, c: bomb });
      ["a", "b", "c"].forEach((id, i) => put(w, id, 1 + 2 * i, 11));
      if (victims) { put(w, "u", 3, 2); put(w, "v", 5, 3); } // in b's and in c's cross
      pl(w, "u").data.bombs = pl(w, "v").data.bombs = 0; // nothing to spill
      for (const b of bombs(w)) b.data.fuse = b.data.owner === "a" ? 1 : 40;
      tick(w);
      expect([bombs(w).length, blasts(w).map((b) => b.data.owner)]).toEqual([0, ["a", "a", "a"]]);
      tick(w, {}, config.blastTicks);
      expect(["a", "b", "c", "u", "v"].map((id) => pl(w, id).data.pend)).toEqual([victims, 0, 0, 0, 0]);
      if (victims) bank(w, "a");
      expect(["a", "b", "c", "u", "v"].map((id) => tally(w, id))).toEqual([[victims, victims, 0], ...Array(4).fill([0, 0, 0])]);
      expect(pl(w, "a").data.lead).toBe(victims > 0);
    }
  });

  it("a knockout scores exactly 1 point, however many bombs went off", () => {
    // a's bomb at (1,1) sets off the seven others; v stands between the first two.
    const cells: [number, number][] = [[1, 1], [3, 1], [5, 1], [7, 1], [9, 1], [11, 1], [13, 1], [1, 3]];
    const ids = ["a", "b", "c", "d", "e", "f", "g", "h"];
    const w = arena({ ...Object.fromEntries(ids.map((id, i) => [id, cells[i]])), v: [9, 9] });
    tick(w, Object.fromEntries(ids.map((id) => [id, bomb])));
    put(w, "v", 1, 2); // only now: next to a, that press would shove them
    ids.forEach((id, i) => put(w, id, 1 + i, 11));
    const a = pl(w, "a").data, v = pl(w, "v").data;
    v.bombs = 0; // nothing to spill
    for (const b of bombs(w)) b.data.fuse = b.data.owner === "a" ? 1 : 40;
    tick(w);
    expect(bombs(w)).toEqual([]);
    expect([v.dead, blasts(w).length, a.pend]).toEqual([true, 8, 1]);
    // The next one, right after that, counts the same.
    tick(w, {}, config.blastTicks);
    v.dead = false;
    put(w, "v", 5, 5);
    spawn<BlastData>(w, { kind: "blast", x: centre(5), y: centre(5), r: 1, data: { owner: "a", ticksLeft: 5, cx: 5, cy: 5, up: 0, down: 0, left: 0, right: 0 } });
    tick(w);
    expect([v.dead, a.pend]).toEqual([true, 2]);
    bank(w, "a");
    expect([a.ko, a.score]).toEqual([2, 2]);
  });

  it("a chain reaction leaves no pickup behind", () => {
    const w = arena({ a: [1, 1], b: [3, 1] });
    tick(w, { a: bomb, b: bomb });
    put(w, "a", 9, 9);
    put(w, "b", 11, 9);
    bombs(w).find((b) => b.data.owner === "a")!.data.fuse = 1;
    tick(w);
    expect(blasts(w).length).toBe(2);
    expect(bodies<PickupData>(w, "pickup")).toEqual([]);
  });

  it("the round winner is the highest score, not the most knockouts", () => {
    const w = arena({ a: [1, 1], b: [3, 1] });
    Object.assign(pl(w, "a").data, { ko: 3, score: 3 });
    Object.assign(pl(w, "b").data, { ko: 2, score: 7 }); // with a leader bounty
    tick(w, {}, 180 * config.tickHz);
    expect(rd(w).phase).toBe("results");
    expect(rd(w).winner).toBe("b");
  });

  it("self knockouts score nothing", () => {
    const w = arena({ a: [1, 1] });
    tick(w, { a: bomb });
    bombs(w)[0].data.fuse = 1;
    tick(w);
    expect(pl(w, "a").data.dead).toBe(true);
    expect(pl(w, "a").data.deaths).toBe(1);
    expect(tally(w, "a")).toEqual([0, 0, 0]);
  });

  it("respawn after 3 s on a free cell with 2 s of protection", () => {
    const w = arena({ a: [1, 1], b: [7, 7] });
    tick(w, { a: bomb });
    bombs(w)[0].data.fuse = 1;
    tick(w);
    expect(pl(w, "a").data.dead).toBe(true);
    tick(w, {}, config.respawnTicks - 1);
    expect(pl(w, "a").data.dead).toBe(true);
    tick(w);
    const a = pl(w, "a");
    expect(a.data.dead).toBe(false);
    expect(a.data.protect).toBe(config.protectTicks);
    expect(tileAt(rd(w), cellOf(a.x), cellOf(a.y))).toBe(".");
    expect(config.respawnTicks).toBe(3 * config.tickHz);
    expect(config.protectTicks).toBe(2 * config.tickHz);
  });

  it("protected players survive blasts until protection runs out", () => {
    const w = arena({ a: [1, 1], b: [3, 1] });
    pl(w, "b").data.protect = config.protectTicks;
    tick(w, { a: bomb });
    put(w, "a", 1, 5);
    bombs(w)[0].data.fuse = 1;
    tick(w);
    expect(pl(w, "b").data.dead).toBe(false);
    const w2 = arena({ a: [1, 1], b: [3, 1] });
    tick(w2, { a: bomb });
    put(w2, "a", 1, 5);
    bombs(w2)[0].data.fuse = 1;
    tick(w2);
    expect(pl(w2, "b").data.dead).toBe(true);
  });

  it("free cells avoid bombs and their blast lines", () => {
    const w = arena({ a: [7, 5] });
    tick(w, { a: bomb });
    for (let i = 0; i < 50; i++) {
      const [cx, cy] = freeCell(w, rd(w));
      expect(cx === 7 && Math.abs(cy - 5) <= 2).toBe(false);
      expect(cy === 5 && Math.abs(cx - 7) <= 2).toBe(false);
    }
  });
});

describe("knockout streak", () => {
  const data = (w: World, id: string) => pl(w, id).data;

  function field(): World {
    const w = arena({ a: [1, 1], b: [13, 1], c: [1, 11] });
    noSink(w);
    return w;
  }

  /** The victim, alive and unprotected at (7,7), burns in a one-cell blast of `owner` for one tick. */
  function hit(w: World, victim: string, owner: string): void {
    put(w, victim, 7, 7);
    data(w, victim).dead = false;
    const deaths = data(w, victim).deaths;
    const b = spawn<BlastData>(w, { kind: "blast", x: centre(7), y: centre(7), r: 1, data: { owner, ticksLeft: 2, cx: 7, cy: 7, up: 0, down: 0, left: 0, right: 0 } });
    tick(w);
    expect(data(w, victim).deaths).toBe(deaths + 1);
    b.data.ticksLeft = 1; // gone at the start of the next tick
  }

  it("a credited knockout takes 75 ticks (5 s) off the recharge and adds a cell of range", () => {
    const w = field();
    const a = data(w, "a");
    Object.assign(a, { bombs: 0, extraIn: config.koRefundTicks + 1 }); // 1 passes in the tick of the hit
    expect([a.range, a.koRange]).toEqual([config.blastRange, 0]);
    hit(w, "b", "a");
    expect([a.bombs, a.extraIn, a.range, a.koRange]).toEqual([config.bombsPerPlayer, 0, config.blastRange + 1, 1]);
    const b = data(w, "b");
    expect([b.bombs, b.range, b.koRange]).toEqual([1, config.blastRange, 0]);
  });

  it("the next bomb has the longer range, one already lying keeps its own", () => {
    const w = field();
    tick(w, { a: bomb });
    data(w, "b").bombs = 0; // nothing to spill
    hit(w, "b", "a");
    expect(bombs(w).map((b) => b.data.range)).toEqual([config.blastRange]);
    delete w.entities[bombs(w)[0].id]; // lost without a blast: the slot stays full
    tick(w, { a: bomb });
    expect(bombs(w).map((b) => b.data.range)).toEqual([config.blastRange + 1]);
  });

  it("knockouts never push the range past koRangeMax; koRange counts only the cells added", () => {
    const w = field();
    const a = data(w, "a");
    for (let i = 0; i < config.koRangeMax + 1; i++) {
      hit(w, "b", "a");
      expect(a.range).toBe(Math.min(config.koRangeMax, config.blastRange + 1 + i));
    }
    expect(a.koRange).toBe(config.koRangeMax - config.blastRange);
  });

  it("a range above koRangeMax from pickups stays untouched", () => {
    const w = field();
    const a = data(w, "a");
    for (let i = 0; i < 10; i++) PICKUP_TYPES[0].apply(a);
    expect(a.range).toBeGreaterThan(config.koRangeMax);
    Object.assign(a, { bombs: 0, extraIn: config.koRefundTicks });
    hit(w, "b", "a");
    expect([a.bombs, a.range, a.koRange]).toEqual([config.bombsPerPlayer, config.maxBlastRange, 0]);
  });

  it("the scorer's own knockout takes the earned cells away, not those from pickups", () => {
    for (const killer of ["c", "a"]) { // by a rival and by their own bomb
      const w = field();
      const a = data(w, "a");
      hit(w, "b", "a");
      PICKUP_TYPES[0].apply(a);
      hit(w, "b", "a");
      expect([a.range, a.koRange]).toEqual([config.blastRange + 3, 2]);
      hit(w, "a", killer);
      expect([a.range, a.koRange]).toEqual([config.blastRange + 1, 0]);
      expect([a.bombs, a.extraIn]).toEqual([config.bombsPerPlayer, 0]); // the slot stays full
    }
  });

  it("drowning in a sinking ring takes the earned cells away too", () => {
    const w = field();
    hit(w, "b", "a"); // a stands on ring 1
    expect(data(w, "a").koRange).toBe(1);
    rd(w).sinkIn = 1;
    tick(w);
    expect([data(w, "a").drowned, data(w, "a").range, data(w, "a").koRange]).toEqual([true, config.blastRange, 0]);
  });

  it("a shove into the sea rewards the bomber and ends the victim's streak", () => {
    const w = arena({ a: [5, 5], v: [8, 5] });
    Object.assign(data(w, "v"), { range: config.blastRange + 2, koRange: 2 });
    tick(w, { a: bomb });
    put(w, "a", 9, 9);
    setTile(w, 9, 5, WATER);
    bombs(w)[0].data.fuse = 1;
    tick(w);
    const a = data(w, "a"), v = data(w, "v");
    expect([v.drowned, v.range, v.koRange]).toEqual([true, config.blastRange, 0]);
    expect([a.bombs, a.extraIn, a.range, a.koRange]).toEqual([config.bombsPerPlayer, 0, config.blastRange + 1, 1]);
  });

  it("a ghost whose bomb scores starts the next streak", () => {
    const w = field();
    hit(w, "a", "c");
    const a = data(w, "a");
    Object.assign(a, { bombs: 0, extraIn: config.koRefundTicks });
    hit(w, "b", "a");
    expect([a.dead, a.bombs, a.range, a.koRange]).toEqual([true, config.bombsPerPlayer, config.blastRange + 1, 1]);
  });

  it("a self-knockout rewards nobody", () => {
    const w = field();
    hit(w, "b", "a");
    Object.assign(data(w, "c"), { bombs: 0, extraIn: 100 });
    hit(w, "c", "c");
    const state = (id: string) => [data(w, id).bombs, data(w, id).range, data(w, id).koRange];
    expect([...state("c"), data(w, "c").extraIn]).toEqual([0, config.blastRange, 0, 99]);
    expect(state("b")).toEqual([config.bombsPerPlayer, config.blastRange, 0]);
    expect(state("a")).toEqual([config.bombsPerPlayer, config.blastRange + 1, 1]); // from b only
  });

  it("a new round starts without earned range", () => {
    const w = field();
    hit(w, "b", "a");
    expect(data(w, "a").koRange).toBe(1);
    rd(w).ticksLeft = 1;
    tick(w, {}, 1 + config.resultsSeconds * config.tickHz);
    expect(rd(w).round).toBe(2);
    expect([data(w, "a").bombs, data(w, "a").range, data(w, "a").koRange]).toEqual([config.bombsPerPlayer, config.blastRange, 0]);
  });
});

describe("knockout refunds", () => {
  const data = (w: World, id: string) => pl(w, id).data;
  /** [slot, ticks of recharge left, ticks saved] */
  const slot = (w: World, id = "a") => { const d = data(w, id); return [d.bombs, d.extraIn, d.saved]; };

  /** Everybody alive in corners of their own; b, c and d have nothing to spill. */
  function field(a: Partial<PlayerData> = {}, order = ["a", "b", "c", "d"]): World {
    const cells: Record<string, [number, number]> = { a: [1, 1], b: [13, 1], c: [1, 11], d: [13, 11] };
    const w = arena(Object.fromEntries(order.map((id) => [id, cells[id]])));
    noSink(w);
    noCraters(w);
    for (const id of ["b", "c", "d"]) data(w, id).bombs = 0;
    Object.assign(data(w, "a"), a);
    return w;
  }

  /** One tick in which each victim, alive and unprotected, burns in a one-cell blast of their killer. */
  function hit(w: World, victims: Record<string, string>): void {
    Object.entries(victims).forEach(([victim, owner], i) => {
      const cx = 5 + 2 * i;
      put(w, victim, cx, 9);
      data(w, victim).dead = false;
      spawn<BlastData>(w, { kind: "blast", x: centre(cx), y: centre(9), r: 1, data: { owner, ticksLeft: 2, cx, cy: 9, up: 0, down: 0, left: 0, right: 0 } });
    });
    tick(w);
    for (const id of Object.keys(victims)) expect(data(w, id).dead).toBe(true);
    for (const b of blasts(w)) b.data.ticksLeft = 1; // gone at the start of the next tick
  }

  /** a drops a real bomb at (1,1) and walks off to (9,5); it blasts by its fuse, with the victim (if any) at (3,1). */
  function bombing(w: World, victim?: string): void {
    put(w, "a", 1, 1);
    tick(w, { a: bomb });
    expect(bombs(w).map((b) => b.data.owner)).toEqual(["a"]);
    put(w, "a", 9, 5);
    if (victim) {
      put(w, victim, 3, 1);
      data(w, victim).dead = false;
    }
    bombs(w)[0].data.fuse = 1;
    tick(w);
    expect(bombs(w)).toEqual([]);
    if (victim) expect(data(w, victim).dead).toBe(true);
    for (const b of blasts(w)) b.data.ticksLeft = 1;
  }

  it("one knockout by the own bomb fills the slot in the same tick and makes the next recharge 45 ticks", () => {
    expect([config.koRefundTicks, config.koChainRefundTicks, config.koSaveMaxTicks]).toEqual([75, 120, 60]);
    const w = field();
    bombing(w, "b");
    expect(slot(w)).toEqual([1, 0, 15]);
    tick(w);
    bombing(w);
    expect(slot(w)).toEqual([0, 45, 0]);
    tick(w, {}, 44);
    expect(slot(w)).toEqual([0, 1, 0]);
    tick(w);
    expect(slot(w)).toEqual([1, 0, 0]);
    bombing(w);
    expect(slot(w)).toEqual([0, 60, 0]); // used up
  });

  it("a chained one saves 60, and the next blast by fuse starts no recharge at all", () => {
    const w = field();
    bombing(w, "b");
    tick(w);
    bombing(w, "c");
    expect([slot(w), data(w, "a").pend]).toEqual([[1, 0, 60], 2]);
    Object.assign(data(w, "a"), { walked: 20, walkCut: 3, steps: 1 });
    tick(w);
    bombing(w);
    expect(data(w, "a")).toMatchObject({ bombs: 1, extraIn: 0, saved: 0, walked: 0, walkCut: 0, steps: 0 });
    tick(w, { a: bomb });
    expect(bombs(w).length).toBe(1);
  });

  it("after a remote trigger 60 saved ticks leave 15 to wait", () => {
    const w = field({ saved: 60 });
    tick(w, { a: bomb });
    put(w, "a", 9, 5);
    tick(w);
    tick(w, { a: bomb });
    tick(w);
    expect([blasts(w)[0].data.remote, slot(w)]).toEqual(["a", [0, 15, 0]]);
  });

  it("a knockout pays 75, one on top of a waiting pot 120; once the pot is banked it is 75 again", () => {
    const w = field({ bombs: 0, extraIn: 1000 });
    hit(w, { b: "a" });
    expect(slot(w)).toEqual([0, 1000 - 1 - 75, 0]);
    hit(w, { c: "a" });
    expect(slot(w)).toEqual([0, 924 - 1 - 120, 0]);
    bank(w, "a");
    hit(w, { d: "a" });
    expect(slot(w)).toEqual([0, 803 - 2 - 75, 0]);
  });

  it("two victims in one tick: the second counts as chained", () => {
    const w = field({ bombs: 0, extraIn: 1000 });
    hit(w, { b: "a", c: "a" });
    expect(slot(w)).toEqual([0, 999 - 75 - 120, 0]);
    const waiting = field({ bombs: 0, extraIn: 1000, pend: 1, pendIn: 50 });
    hit(waiting, { b: "a", c: "a" });
    expect(slot(waiting)).toEqual([0, 999 - 240, 0]);
  });

  it("an inherited pot does not make one knockout count as several, but the next one is chained", () => {
    const w = field({ bombs: 0, extraIn: 1000 });
    Object.assign(data(w, "b"), { pend: 4, pendIn: 50 });
    hit(w, { b: "a" });
    expect([data(w, "a").pend, slot(w)]).toEqual([3, [0, 999 - 75, 0]]);
    hit(w, { c: "a" });
    expect(slot(w)).toEqual([0, 923 - 120, 0]);
  });

  it("a scorer knocked out in the same tick has lost the pot: 75, whoever comes first", () => {
    for (const order of [["a", "b", "c", "d"], ["b", "a", "c", "d"]]) {
      const w = field({ bombs: 0, extraIn: 1000, pend: 2, pendIn: 50 }, order);
      Object.assign(data(w, "b"), { bombs: 0, extraIn: 1000 });
      hit(w, { a: "b", b: "a" });
      expect({ order, a: slot(w), b: slot(w, "b") }).toEqual({ order, a: [0, 924, 0], b: [0, 924, 0] });
      expect([data(w, "a").pend, data(w, "b").pend]).toEqual([1, 2]);
    }
  });

  it("with a full slot, in hand or on the field, everything is saved, up to 60 and never as a second bomb", () => {
    const hand = field();
    hit(hand, { b: "a" });
    expect(slot(hand)).toEqual([1, 0, 60]);
    hit(hand, { c: "a" });
    expect(slot(hand)).toEqual([1, 0, 60]);
    tick(hand, {}, 100);
    expect(slot(hand)).toEqual([1, 0, 60]); // it does not run out

    const out = field();
    tick(out, { a: bomb });
    hit(out, { b: "a" });
    expect(slot(out)).toEqual([1, 0, 60]);
    put(out, "a", 5, 5);
    tick(out);
    tick(out, { a: bomb });
    expect(bombs(out).length).toBe(1); // that press blew it
  });

  it("only what the running recharge does not need is saved, on top of what already is", () => {
    for (const [left, want] of [[76, [1, 0, 0]], [77, [0, 1, 0]], [66, [1, 0, 10]], [2, [1, 0, 60]]] as const) {
      const w = field({ bombs: 0, extraIn: left });
      hit(w, { b: "a" });
      expect({ left, slot: slot(w) }).toEqual({ left, slot: want });
    }
    const w = field({ saved: 15 });
    hit(w, { b: "a" });
    expect(slot(w)).toEqual([1, 0, 60]);
  });

  it("crates and walking save nothing", () => {
    for (const recharge of [{ bombs: 1, extraIn: 0 }, { bombs: 0, extraIn: 10 }]) {
      const w = field(recharge);
      setTile(w, 9, 1, "b");
      setTile(w, 7, 1, "b");
      spawn<BombData>(w, { kind: "bomb", x: centre(8), y: centre(1), r: 1, data: { owner: "z", rootOwner: "a", fuse: 1, fuseMax: 1, range: 1, type: "normal", cx: 8, cy: 1 } });
      tick(w);
      expect([tileAt(rd(w), 9, 1), tileAt(rd(w), 7, 1), slot(w)]).toEqual([".", ".", [1, 0, 0]]);
    }
    const w = field({ bombs: 0, extraIn: 9 });
    tick(w, { a: right }, 40);
    expect(slot(w)).toEqual([1, 0, 0]);
  });

  it("the own knockout leaves the saved ticks alone, and a ghost gets refunds too", () => {
    const w = field({ saved: 15 });
    data(w, "a").bombs = 1;
    hit(w, { a: "a" });
    expect(slot(w)).toEqual([1, 0, 15]);
    Object.assign(data(w, "a"), { bombs: 0, extraIn: 86, saved: 0 });
    hit(w, { b: "a" });
    expect([data(w, "a").dead, slot(w)]).toEqual([true, [0, 10, 0]]);
  });

  it("a new round starts with nothing saved", () => {
    const w = field();
    hit(w, { b: "a" });
    expect(data(w, "a").saved).toBe(60);
    rd(w).ticksLeft = 1;
    tick(w, {}, 1 + config.resultsSeconds * config.tickHz);
    expect([rd(w).round, slot(w)]).toEqual([2, [1, 0, 0]]);
  });

  it("a bot whose slot stays full after its blast bombs on, without harm to itself", () => {
    const w = arena({ bot: [5, 5] });
    noSink(w);
    noCraters(w);
    for (const [x, y] of [[5, 2], [9, 5], [5, 9], [1, 5]]) setTile(w, x, y, "b");
    data(w, "bot").saved = 60;
    let drops = 0, had = 0, recharged = 0;
    for (let t = 0; t < 400 && drops < 2; t++) {
      tick(w, { bot: rules.bot!(w, "bot", 1) });
      const has = bombs(w).length;
      if (has > had) drops++;
      had = has;
      if (data(w, "bot").extraIn > 0) recharged++;
    }
    expect([drops, recharged, data(w, "bot").deaths, data(w, "bot").saved]).toEqual([2, 0, 0, 0]);
  });
});

describe("spilled bomb", () => {
  const data = (w: World, id: string) => pl(w, id).data;
  const spills = (w: World) => bombs(w).filter((b) => b.data.type === SPILL_BOMB);
  const cells = (w: World) => spills(w).map((b) => [b.data.cx, b.data.cy]);

  function lay(w: World, owner: string, cx: number, cy: number, fuse: number): Entity<BombData> {
    return spawn<BombData>(w, { kind: "bomb", x: centre(cx), y: centre(cy), r: 1, data: { owner, rootOwner: owner, fuse, fuseMax: config.fuseTicks, range: 2, type: "normal", cx, cy } });
  }

  /** v at (5,1) is knocked out this tick by the arm of a bomb at (3,1), owned by a (far away). */
  function knock(prepare: (w: World) => void = () => {}): World {
    const w = arena({ a: [1, 11], v: [5, 1], c: [13, 11] });
    noSink(w);
    prepare(w);
    lay(w, "a", 3, 1, 1);
    tick(w);
    expect(data(w, "v").dead).toBe(true);
    return w;
  }

  it("a bomb still in hand falls on the death cell and blasts spillFuseTicks later for the scorer, not earlier", () => {
    const w = knock((w) => Object.assign(data(w, "v"), { range: 4, koRange: 1 }));
    expect(data(w, "v").range).toBe(3);
    expect(spills(w).map((b) => b.data)).toEqual([{
      owner: "v", rootOwner: "a", fuse: config.spillFuseTicks, fuseMax: config.spillFuseTicks,
      range: 4, type: SPILL_BOMB, cx: 5, cy: 1,
    }]);
    for (let left = config.spillFuseTicks - 1; left > 0; left--) {
      tick(w);
      expect(blasts(w).length).toBe(1); // the knockout's blast still burns on the bomb's cell
      expect(spills(w).map((b) => [b.data.fuse, b.data.rootOwner])).toEqual([[left, "a"]]);
    }
    tick(w);
    expect(spills(w)).toEqual([]);
    expect(blasts(w).map((b) => [b.data.owner, b.data.cx, b.data.cy, b.data.right, b.data.down])).toEqual([["a", 3, 1, 2, 2], ["a", 5, 1, 4, 4]]);
    expect(BOMB_TYPES.some((t) => t.name === SPILL_BOMB)).toBe(false);
  });

  it("a blast that hits nobody adds no knockout", () => {
    const w = knock();
    expect(cells(w)).toEqual([[5, 1]]);
    tick(w, {}, config.spillFuseTicks + config.blastTicks);
    expect([spills(w).length, tally(w, "a")]).toEqual([0, [0, 0, 1]]); // the one for v
  });

  it("sets other bombs off for the scorer; starts no recharge", () => {
    const w = knock();
    lay(w, "c", 5, 3, 40);
    put(w, "c", 5, 4);
    tick(w, {}, config.spillFuseTicks);
    expect(blasts(w).slice(1).map((b) => b.data.owner)).toEqual(["a", "a"]);
    expect([data(w, "a").pend, data(w, "c").pend, data(w, "c").killer]).toEqual([2, 0, "a"]);
    expect([data(w, "v").bombs, data(w, "v").extraIn]).toEqual([1, 0]);
    expect([data(w, "c").bombs, data(w, "c").extraIn]).toEqual([0, config.extraBombTicks]); // c's own bomb counts for c as ever
  });

  it("only the spilled bomb's own blast names the victim, not the knockout's or that of a bomb it sets off", () => {
    const w = knock();
    lay(w, "c", 5, 3, 40);
    tick(w, {}, config.spillFuseTicks);
    expect(blasts(w).map((b) => [b.data.cx, b.data.cy, b.data.owner, b.data.spill])).toEqual([[3, 1, "a", undefined], [5, 1, "a", "v"], [5, 3, "a", undefined]]);
    expect(blasts(w).map((b) => "spill" in b.data)).toEqual([false, true, false]);
  });

  it("another bomb's arm stops at it without setting it off", () => {
    const w = knock();
    lay(w, "c", 5, 3, 1);
    tick(w);
    expect(blasts(w).map((b) => [b.data.owner, b.data.up])).toEqual([["a", 0], ["c", 2]]);
    expect(spills(w).map((b) => [b.data.fuse, b.data.rootOwner])).toEqual([[config.spillFuseTicks - 1, "a"]]);
  });

  it("falls on open floor without a bomb: the own cell, else the first free one next to it; what finds none is lost", () => {
    /** u and v burn on the same cell (5,3): u's bomb takes the cell, v's has to look further. */
    const both = (prepare: (w: World) => void = () => {}) => {
      const w = arena({ a: [1, 11], u: [5, 3], v: [5, 3], c: [13, 11] });
      prepare(w);
      spawn<BlastData>(w, { kind: "blast", x: centre(5), y: centre(3), r: 1, data: { owner: "a", ticksLeft: 2, cx: 5, cy: 3, up: 0, down: 0, left: 0, right: 0 } });
      tick(w);
      expect([data(w, "u").dead, data(w, "v").dead]).toEqual([true, true]);
      return spills(w).map((b) => [b.data.owner, b.data.cx, b.data.cy]);
    };
    expect(both()).toEqual([["u", 5, 3], ["v", 5, 2]]);
    expect(both((w) => setTile(w, 5, 2, "b"))).toEqual([["u", 5, 3], ["v", 5, 4]]);
    expect(both((w) => { lay(w, "c", 5, 2, 40); setTile(w, 5, 4, "b"); })).toEqual([["u", 5, 3], ["v", 4, 3]]);
    expect(both((w) => { for (const [x, y] of [[6, 3], [4, 3], [5, 2], [5, 4]]) setTile(w, x, y, "b"); })).toEqual([["u", 5, 3]]);
  });

  it("only a bomb in hand spills: none when it lies on the field or the slot is recharging", () => {
    expect(spills(knock()).length).toBe(1);
    expect(spills(knock((w) => { lay(w, "v", 11, 9, 40); })).length).toBe(0);
    const empty = knock((w) => Object.assign(data(w, "v"), { bombs: 0, extraIn: 100 }));
    expect([spills(empty).length, data(empty, "v").bombs, data(empty, "v").extraIn]).toEqual([0, 0, 99]);
  });

  it("the drowned spill nothing, shoved or on a sinking ring", () => {
    for (const [cx, drowned] of [[8, true], [7, false]] as const) { // just beyond the blast, or burnt in it
      const w = arena({ a: [1, 11], v: [cx, 5] });
      setTile(w, 9, 5, WATER);
      lay(w, "a", 5, 5, 1);
      tick(w);
      expect([data(w, "v").dead, data(w, "v").drowned, spills(w).length]).toEqual([true, drowned, drowned ? 0 : 1]);
    }

    const ring = arena({ v: [1, 3] }); // (2,3) next to it stays land
    rd(ring).sinkIn = 1;
    tick(ring);
    expect([data(ring, "v").drowned, tileAt(rd(ring), 2, 3), spills(ring).length]).toEqual([true, ".", 0]);
  });

  it("the victim keeps a full slot: the spilled bomb neither uses it up nor starts a recharge", () => {
    const w = knock();
    const v = data(w, "v");
    expect([v.bombs, v.extraIn, spills(w).length]).toEqual([1, 0, 1]);
    v.dead = false; // back at once, with the spilled bomb still burning down
    put(w, "v", 11, 9);
    tick(w, { v: bomb });
    expect([spills(w).length, bombs(w).filter((b) => b.data.type === "normal").length]).toEqual([1, 1]);

    const later = knock();
    tick(later, {}, config.respawnTicks);
    expect([data(later, "v").dead, data(later, "v").bombs, data(later, "v").extraIn]).toEqual([false, 1, 0]);
  });

  it("after a self-knockout it blasts for the victim, as does what it sets off", () => {
    // v's own bomb is gone, but a knockout has filled the slot again when v walks into the fire it left.
    const w = arena({ a: [1, 11], v: [5, 1], c: [13, 11] });
    noSink(w);
    spawn<BlastData>(w, { kind: "blast", x: centre(3), y: centre(1), r: 1, data: { owner: "v", ticksLeft: 8, cx: 3, cy: 1, up: 0, down: 0, left: 0, right: 2 } });
    tick(w);
    expect([data(w, "v").dead, data(w, "v").killer]).toEqual([true, ""]);
    expect(spills(w).map((b) => [b.data.owner, b.data.rootOwner])).toEqual([["v", "v"]]);
    lay(w, "c", 5, 3, 40);
    tick(w, {}, config.spillFuseTicks);
    expect(blasts(w).map((b) => b.data.owner)).toEqual(["v", "v", "v"]);
    expect(["a", "v", "c"].map((id) => data(w, id).pend)).toEqual([0, 0, 0]);
  });

  it("has the late-round longer range from the start and does not grow with the next step", () => {
    const w = knock((w) => {
      rd(w).ticksLeft = (config.roundSeconds - config.blastGrowStartSeconds - config.blastGrowEverySeconds) * config.tickHz + 2;
      rd(w).level = 1;
    });
    expect([rd(w).level, spills(w)[0].data.range]).toEqual([1, config.blastRange + config.blastGrowCells]);
    tick(w);
    expect(rd(w).level).toBe(2);
    expect([spills(w)[0].data.range, spills(w)[0].data.fuse]).toEqual([config.blastRange + config.blastGrowCells, config.spillFuseTicks - 1]);
  });

  it("its cross is danger for bots", () => {
    const w = knock();
    for (const b of blasts(w)) b.data.ticksLeft = 1;
    tick(w);
    expect(blasts(w)).toEqual([]);
    const danger = dangerCells(w, rd(w));
    for (const i of crossCells(rd(w), 5, 1, config.blastRange)) expect(danger.has(i)).toBe(true);
  });
});

describe("pickups", () => {
  it("blast+1 adds a cell of range, capped", () => {
    const w = arena({ a: [1, 1] });
    const k = { kind: "pickup", x: centre(2), y: centre(1), r: 10, data: { type: "blast+1", cx: 2, cy: 1 } satisfies PickupData };
    w.entities.k1 = { id: "k1", vx: 0, vy: 0, ...k };
    tick(w, { a: right }, 6);
    expect(pl(w, "a").data.range).toBe(config.blastRange + 1);
    expect(get(w, "k1")).toBeUndefined();
    const d = pl(w, "a").data;
    for (let i = 0; i < 20; i++) PICKUP_TYPES[0].apply(d);
    expect(d.range).toBe(config.maxBlastRange);
  });
});

describe("speed pickup", () => {
  const speeds = (w: World) => bodies<PickupData>(w, "pickup").filter((k) => k.data.type === SPEED_PICKUP);
  const left: Input = { dx: -1, dy: 0, action: false };
  const speedAt = (w: World, cx: number, cy: number) =>
    spawn<PickupData>(w, { kind: "pickup", x: centre(cx), y: centre(cy), r: 12, data: { type: SPEED_PICKUP, cx, cy } });
  const fast = config.moveSpeed * config.speedBoostFactor;

  it("appears after 3 s on a free floor cell, then every 20 s, at most speedPickupMax at once", () => {
    for (let seed = 1; seed <= 20; seed++) {
      const w = createWorld(seed); // real arena with bricks, nobody there to collect
      rules.init!(w);
      noSink(w); // a sinking ring would take pickups along
      tick(w, {}, config.speedPickupFirstTicks - 1);
      expect(speeds(w).length).toBe(0);
      tick(w);
      expect(speeds(w).length).toBe(1);
      tick(w, {}, config.speedPickupEveryTicks - 1);
      expect(speeds(w).length).toBe(1);
      tick(w);
      expect(speeds(w).length).toBe(2);
      tick(w, {}, config.speedPickupEveryTicks * 4);
      const all = speeds(w);
      expect(all.length).toBe(config.speedPickupMax);
      expect(new Set(all.map((k) => idx(k.data.cx, k.data.cy))).size).toBe(all.length);
      for (const k of all) {
        expect(tileAt(rd(w), k.data.cx, k.data.cy)).toBe(".");
        expect([k.x, k.y]).toEqual([centre(k.data.cx), centre(k.data.cy)]);
      }
    }
  });

  it("never appears on a bomb's line, another pickup or a player while another cell is free", () => {
    for (let seed = 1; seed <= 20; seed++) {
      const w = arena({ a: [1, 1], b: [5, 1] }, seed);
      // Only row 1, columns 1..8 is floor: a on 1, b on 5 with a bomb hitting 3..7, a pickup on 2.
      rd(w).tiles = [...openTiles()].map((c, i) => (i > config.cols && i < config.cols + 9 ? c : "#")).join("");
      tick(w, { b: bomb });
      spawn<PickupData>(w, { kind: "pickup", x: centre(2), y: centre(1), r: 12, data: { type: "blast+1", cx: 2, cy: 1 } });
      rd(w).speedIn = 1;
      tick(w);
      expect(speeds(w).map((k) => k.data.cx)).toEqual([8]);
    }
  });

  it("makes the player 30% faster for 90 ticks, then normal again", () => {
    const w = arena({ a: [1, 1] });
    speedAt(w, 2, 1);
    tick(w, { a: right }, 4); // 20 px: into cell 2
    expect(pl(w, "a").data.boost).toBe(config.speedBoostTicks);
    expect(speeds(w).length).toBe(0);
    let dir = right;
    for (let t = 0; t < config.speedBoostTicks; t++) {
      const x = pl(w, "a").x;
      if (x > centre(11)) dir = left;
      else if (x < centre(3)) dir = right;
      tick(w, { a: dir });
      expect(Math.abs(pl(w, "a").x - x)).toBeCloseTo(fast, 9);
      for (const k of speeds(w)) delete w.entities[k.id]; // the timer's own pickup would refresh the boost
    }
    expect(pl(w, "a").data.boost).toBe(0);
    const x = pl(w, "a").x;
    tick(w, { a: x > centre(7) ? left : right });
    expect(Math.abs(pl(w, "a").x - x)).toBeCloseTo(config.moveSpeed, 9);
  });

  it("a second pickup refreshes the boost instead of adding to it", () => {
    const w = arena({ a: [1, 1] });
    pl(w, "a").data.boost = 50;
    speedAt(w, 1, 1);
    tick(w);
    expect(pl(w, "a").data.boost).toBe(config.speedBoostTicks);
  });

  it("a boosted player stops at walls, bricks and bombs and lines up at corners", () => {
    const w = arena({ a: [1, 1], b: [1, 5] });
    const a = pl(w, "a");
    a.data.boost = 1000;
    setTile(w, 4, 1, "b");
    tick(w, { a: right });
    expect(a.x).toBeCloseTo(centre(1) + fast, 9);
    tick(w, { a: right }, 30);
    expect(a.x).toBe(centre(3)); // brick at (4,1)
    tick(w, { a: left }, 30);
    expect(a.x).toBe(centre(1)); // border wall
    a.x += 6; // off the column: line up, then go down
    tick(w, { b: bomb });
    tick(w, { a: { dx: 0, dy: 1, action: false } }, 30);
    expect(a.x).toBe(centre(1));
    expect(a.y).toBe(centre(4)); // b's bomb at (1,5)
  });

  it("boosted players never enter a closed cell, whatever they press", () => {
    const w = createWorld(4);
    rules.init!(w);
    noSink(w);
    joinPlayer(w, rules, "a", "a");
    const a = pl(w, "a");
    put(w, "a", 1, 1);
    const x0 = a.x;
    let far = 0;
    for (let t = 0; t < 1500; t++) {
      a.data.boost = 1 + (t % 40); // sometimes leaves the boost with a fractional position
      if (t % 60 > 40) a.data.boost = 0;
      const h = Math.imul((t >> 2) + 1, 2654435761) >>> 0;
      tick(w, { a: { dx: ((h >>> 8) % 3) - 1, dy: ((h >>> 16) % 3) - 1, action: false } });
      expect(tileAt(rd(w), cellOf(a.x), cellOf(a.y))).toBe(".");
      // Never off both centre lines: that would cut through a corner.
      expect(Math.abs(a.x - centre(cellOf(a.x))) < 1e-6 || Math.abs(a.y - centre(cellOf(a.y))) < 1e-6).toBe(true);
      far = Math.max(far, Math.abs(a.x - x0));
    }
    expect(far).toBeGreaterThan(config.cell); // it did get around
  });

  it("ends with a knockout and with the round; a new round restarts the timer", () => {
    const w = arena({ a: [1, 1] });
    pl(w, "a").data.boost = 80;
    tick(w, { a: bomb });
    bombs(w)[0].data.fuse = 1;
    tick(w);
    expect(pl(w, "a").data.dead).toBe(true);
    expect(pl(w, "a").data.boost).toBe(0);
    rd(w).ticksLeft = 1;
    tick(w);
    pl(w, "a").data.boost = 80;
    speedAt(w, 5, 5);
    tick(w, {}, config.resultsSeconds * config.tickHz);
    expect(rd(w).round).toBe(2);
    expect(pl(w, "a").data.boost).toBe(0);
    expect(speeds(w).length).toBe(0);
    expect(rd(w).speedIn).toBe(config.speedPickupFirstTicks);
  });

  it("never drops from a brick", () => {
    const names = new Set<string>();
    for (let seed = 1; seed <= 300; seed++) {
      const w = arena({ a: [3, 3] }, seed);
      for (const [x, y] of [[2, 3], [4, 3], [3, 2], [3, 4]]) setTile(w, x, y, "b");
      tick(w, { a: bomb });
      bombs(w)[0].data.fuse = 1;
      tick(w);
      for (const k of bodies<PickupData>(w, "pickup")) names.add(k.data.type);
    }
    expect([...names].sort()).toEqual([...PICKUP_TYPES.map((t) => t.name), SHIELD_PICKUP].sort());
    expect(names.has(SPEED_PICKUP)).toBe(false);
  });

  const botTick = (w: World, id = "bot") => tick(w, { [id]: rules.bot!(w, id, 1) });

  it("a bot walks to a speed pickup nearby, past a brick it could bomb", () => {
    const w = arena({ bot: [1, 1] });
    setTile(w, 1, 2, "b"); // a bomb spot right where it stands
    speedAt(w, 6, 3); // 7 steps away
    for (let t = 0; t < 7 * 8 + 4 && speeds(w).length; t++) {
      rd(w).speedIn = 999;
      botTick(w);
    }
    expect(speeds(w).length).toBe(0);
    expect(pl(w, "bot").data.boost).toBe(config.speedBoostTicks);
    expect(bombs(w).length).toBe(0);
  });

  it("a bot in danger flees before it goes for the pickup", () => {
    const w = arena({ bot: [3, 1] });
    setTile(w, 1, 2, "b"); // (1,1) is a dead end in the bomb's line, and holds the pickup
    speedAt(w, 1, 1);
    put(w, "bot", 5, 1);
    tick(w, { bot: bomb });
    put(w, "bot", 2, 1); // one step from the pickup; safety is (3,2), two steps the other way
    bombs(w)[0].data.range = 4; // its line reaches (1,1)
    for (let t = 0; t < config.fuseTicks + config.blastTicks - 2; t++) {
      botTick(w);
      expect(speeds(w).some((k) => k.data.cx === 1 && k.data.cy === 1)).toBe(true);
    }
    expect(pl(w, "bot").data.deaths).toBe(0);
    for (let t = 0; t < 60 && !pl(w, "bot").data.boost; t++) botTick(w);
    expect(pl(w, "bot").data.boost).toBe(config.speedBoostTicks); // once the line is clear it goes
  });

  it("a boosted bot turns corners and comes to rest without jitter", () => {
    for (const off of [0, 1.5, 3, 3.5, 6, 9.5, 13]) {
      for (const boost of [0, 1000]) {
        // Turn: the way to the pickup is down from (3,1), the bot starts off centre with open floor both sides.
        const w = arena({ bot: [3, 1] });
        pl(w, "bot").x += off;
        pl(w, "bot").data.boost = boost;
        speedAt(w, 3, 4);
        let t = 0;
        for (; t < 40 && speeds(w).length; t++) botTick(w);
        expect({ off, boost, got: speeds(w).length }).toEqual({ off, boost, got: 0 });
        // Rest: the only floor is its own cell and one that burns, so it waits at its centre.
        const w2 = arena({ bot: [3, 1] });
        rd(w2).tiles = [...openTiles()].map((c, i) => (i === idx(3, 1) || i === idx(4, 1) ? c : "#")).join("");
        spawn<BlastData>(w2, { kind: "blast", x: centre(4), y: centre(1), r: 1, data: { owner: "", ticksLeft: 99, cx: 4, cy: 1, up: 0, down: 0, left: 0, right: 0 } });
        pl(w2, "bot").x += off;
        pl(w2, "bot").data.boost = boost;
        for (let k = 0; k < 6; k++) botTick(w2);
        const x = pl(w2, "bot").x;
        expect(Math.abs(x - centre(3))).toBeLessThanOrEqual(fast / 2);
        for (let k = 0; k < 6; k++) { botTick(w2); expect(pl(w2, "bot").x).toBe(x); }
      }
    }
  });
});

describe("shield", () => {
  const data = (w: World, id: string) => pl(w, id).data;
  const pickups = (w: World) => bodies<PickupData>(w, "pickup");
  const shields = (w: World) => pickups(w).filter((k) => k.data.type === SHIELD_PICKUP);
  const shieldAt = (w: World, cx: number, cy: number, ttl: number = config.shieldTicks) =>
    spawn<PickupData>(w, { kind: "pickup", x: centre(cx), y: centre(cy), r: 12, data: { type: SHIELD_PICKUP, cx, cy, ttl } });
  const lay = (w: World, owner: string, cx: number, cy: number, extra: Partial<BombData> = {}) =>
    spawn<BombData>(w, { kind: "bomb", x: centre(cx), y: centre(cy), r: 1, data: { owner, rootOwner: owner, fuse: 1, fuseMax: config.fuseTicks, range: 2, type: "normal", cx, cy, ...extra } });

  /** A bomb at (3,3) breaks the four bricks around it this tick. */
  function breakFour(seed: number): World {
    const w = arena({ a: [13, 11] }, seed);
    for (const [x, y] of [[2, 3], [4, 3], [3, 2], [3, 4]]) setTile(w, x, y, "b");
    lay(w, "a", 3, 3);
    tick(w);
    return w;
  }

  it("20% of the bricks drop one, blast+1 keeps its 12%, and no brick drops two items", () => {
    const worlds = 1500;
    const count: Record<string, number> = {};
    for (let seed = 1; seed <= worlds; seed++) {
      const w = breakFour(seed);
      const all = pickups(w);
      expect(new Set(all.map((k) => idx(k.data.cx, k.data.cy))).size).toBe(all.length);
      for (const k of all) {
        count[k.data.type] = (count[k.data.type] ?? 0) + 1;
        expect(k.data.ttl).toBe(k.data.type === SHIELD_PICKUP ? config.shieldTicks : undefined);
      }
    }
    const share = (type: string) => count[type] / (worlds * 4);
    expect(Math.abs(share(SHIELD_PICKUP) - 0.2)).toBeLessThan(0.02);
    expect(Math.abs(share("blast+1") - 0.12)).toBeLessThan(0.02);
    expect(PICKUP_TYPES.some((t) => t.name === SHIELD_PICKUP)).toBe(false);
  });

  it("disappears exactly shieldTicks after it dropped; blast+1 stays", () => {
    let seed = 1;
    while (shields(breakFour(seed)).length === 0) seed++;
    const w = breakFour(seed);
    noSink(w);
    const id = shields(w)[0].id;
    const other = spawn<PickupData>(w, { kind: "pickup", x: centre(7), y: centre(3), r: 12, data: { type: "blast+1", cx: 7, cy: 3 } });
    tick(w, {}, config.shieldTicks - 1);
    expect(get<PickupData>(w, id)?.data.ttl).toBe(1);
    tick(w);
    expect(get(w, id)).toBeUndefined();
    tick(w, {}, config.shieldTicks);
    expect(get(w, other.id)).toBeDefined();
  });

  it("a player takes one; a second stays on the floor for others", () => {
    const w = arena({ a: [5, 5], b: [9, 9] });
    expect([data(w, "a").shield, data(w, "a").shieldSeq]).toEqual([false, 0]);
    shieldAt(w, 5, 5);
    tick(w);
    expect([data(w, "a").shield, shields(w).length]).toEqual([true, 0]);
    shieldAt(w, 5, 5);
    tick(w, {}, 3);
    expect([data(w, "a").shield, shields(w).length]).toEqual([true, 1]);
    put(w, "b", 5, 5);
    tick(w);
    expect([data(w, "b").shield, shields(w).length]).toEqual([true, 0]);
  });

  it("absorbs one whole blast without any knockout effect; a separate later blast knocks out", () => {
    const w = arena({ a: [1, 11], v: [5, 1], c: [13, 11] });
    noSink(w);
    Object.assign(data(w, "v"), { shield: true, range: 4, koRange: 1, ko: 3, lead: true, pend: 2, pendIn: 100 });
    lay(w, "a", 3, 1);
    tick(w);
    expect(data(w, "v").protect).toBe(config.shieldGraceTicks);
    for (let t = 0; t < config.blastTicks + 4; t++) {
      expect([data(w, "v").dead, data(w, "v").shield, data(w, "v").shieldSeq]).toEqual([false, false, 1]);
      expect(blasts(w).length).toBe(t < config.blastTicks ? 1 : 0);
      tick(w);
    }
    const v = data(w, "v"), a = data(w, "a");
    expect([v.deaths, v.range, v.koRange, v.ko, v.lead, v.protect]).toEqual([0, 4, 1, 3, true, 0]);
    expect([v.pend, v.pendIn]).toEqual([2, 100 - 1 - config.blastTicks - 4]); // the pot's clock runs on
    expect([a.score, a.pend, a.bombs, a.range]).toEqual([0, 0, 0, config.blastRange]); // no refill either
    expect(bombs(w)).toEqual([]); // nothing spilled
    lay(w, "a", 3, 1);
    tick(w);
    expect([v.dead, v.deaths, v.shieldSeq, v.pend, a.pend]).toEqual([true, 1, 1, 0, 2]); // 1, and half of v's pot
  });

  it("works against the own bomb, a revenge bomb, a spilled bomb and the reactor", () => {
    const kinds: Record<string, (w: World) => void> = {
      own: (w) => lay(w, "v", 5, 5),
      revenge: (w) => lay(w, "a", 5, 5, { type: REVENGE_BOMB, range: 0 }),
      spilled: (w) => lay(w, "a", 5, 5, { type: SPILL_BOMB }),
      reactor: (w) => { put(w, "v", REACTOR_CX + 2, REACTOR_CY); lay(w, "a", REACTOR_CX - 1, REACTOR_CY); },
    };
    for (const [kind, set] of Object.entries(kinds)) {
      for (const shield of [true, false]) {
        const w = arena({ a: [1, 11], v: [5, 5] });
        data(w, "v").shield = shield;
        set(w);
        tick(w);
        expect({ kind, shield, dead: data(w, "v").dead, seq: data(w, "v").shieldSeq }).toEqual({ kind, shield, dead: !shield, seq: shield ? 1 : 0 });
      }
    }
  });

  it("does not help against the sea, which takes it along: sinking ring and shove", () => {
    const w = arena({ v: [1, 1] });
    data(w, "v").shield = true;
    rd(w).sinkIn = 1;
    tick(w);
    expect([data(w, "v").dead, data(w, "v").drowned, data(w, "v").shield, data(w, "v").shieldSeq]).toEqual([true, true, false, 0]);

    const w2 = arena({ a: [1, 11], v: [8, 5] });
    data(w2, "v").shield = true;
    setTile(w2, 9, 5, WATER);
    lay(w2, "a", 5, 5); // its arm ends at (7,5): the shockwave pushes v from (8,5) into (9,5)
    tick(w2);
    expect([data(w2, "v").dead, data(w2, "v").drowned, data(w2, "v").shield, data(w2, "v").shieldSeq]).toEqual([true, true, false, 0]);
    expect(data(w2, "a").pend).toBe(1);
    tick(w2, {}, config.respawnTicks);
    expect([data(w2, "v").dead, data(w2, "v").shield]).toEqual([false, false]);
  });

  it("a new round takes it away, and those on the floor", () => {
    const w = arena({ a: [5, 5] });
    data(w, "a").shield = true;
    shieldAt(w, 9, 9);
    rd(w).ticksLeft = 1;
    tick(w);
    expect(data(w, "a").shield).toBe(true);
    tick(w, {}, config.resultsSeconds * config.tickHz);
    expect(rd(w).round).toBe(2);
    expect([data(w, "a").shield, shields(w).length]).toEqual([false, 0]);
  });

  it("a bot fetches one nearby, and ignores it while it carries one", () => {
    for (const carries of [false, true]) {
      const w = arena({ bot: [1, 1] });
      setTile(w, 1, 2, "b"); // a bomb spot right where it stands
      shieldAt(w, 6, 3); // 7 steps away
      data(w, "bot").shield = carries;
      let bombed = false;
      for (let t = 0; t < 7 * 8 + 4 && shields(w).length; t++) {
        rd(w).speedIn = 999;
        tick(w, { bot: rules.bot!(w, "bot", 1) });
        if (bombs(w).length) bombed = true;
      }
      expect({ carries, left: shields(w).length, bombed }).toEqual({ carries, left: carries ? 1 : 0, bombed: carries });
      expect(data(w, "bot").shield).toBe(true);
    }
  });
});

describe("round loop", () => {
  it("180 s of play, 5 s of results, then a fresh arena with scores reset", () => {
    const w = arena({ a: [1, 1] });
    pl(w, "a").data.ko = 4;
    pl(w, "a").data.score = 4;
    const before = rd(w).tiles;
    expect(rd(w).ticksLeft).toBe(180 * config.tickHz);
    tick(w, {}, 180 * config.tickHz - 1);
    expect(rd(w).phase).toBe("play");
    tick(w);
    expect(rd(w).phase).toBe("results");
    expect(rd(w).winner).toBe("a");
    tick(w, {}, 5 * config.tickHz - 1);
    expect(rd(w).phase).toBe("results");
    tick(w);
    expect(rd(w).phase).toBe("play");
    expect(rd(w).round).toBe(2);
    expect(pl(w, "a").data.ko).toBe(0);
    expect(rd(w).tiles).not.toBe(before);
    expect(rd(w).ticksLeft).toBe(180 * config.tickHz);
  });
});

describe("longer blasts late in a round", () => {
  const hz = config.tickHz;
  const normal = (w: World) => bombs(w).filter((b) => b.data.type !== REVENGE_BOMB);

  /** Ends the next tick at this many seconds into the round. */
  function tickTo(w: World, secs: number, inputs: Record<string, Input> = {}): void {
    rd(w).ticksLeft = (config.roundSeconds - secs) * hz + 1;
    tick(w, inputs);
  }

  it("blastGrowthAt: a step at 110, 130, 150 and 170 s, none before, and no countdown to one after the round", () => {
    expect(blastGrowthAt(0)).toEqual({ level: 0, nextIn: 110 * hz });
    expect(blastGrowthAt(90 * hz)).toEqual({ level: 0, nextIn: 20 * hz });
    [110, 130, 150, 170].forEach((secs, i) => {
      expect(blastGrowthAt(secs * hz - 1)).toEqual({ level: i, nextIn: 1 });
      expect(blastGrowthAt(secs * hz)).toEqual({ level: i + 1, nextIn: secs < 170 ? 20 * hz : 0 });
    });
  });

  it("the round entity follows blastGrowthAt on every tick of play and shows none in the results", () => {
    const w = arena({ a: [7, 5] });
    const shown = () => ({ level: rd(w).level, nextIn: rd(w).nextIn });
    for (let t = 0; t < config.roundSeconds * hz; t++) {
      expect(shown()).toEqual(blastGrowthAt(t));
      tick(w);
    }
    expect(rd(w).phase).toBe("results");
    expect(shown()).toEqual({ level: 0, nextIn: 0 });
  });

  it("lying and new bombs reach a cell further at 110, 130, 150 and 170 s, not before; fuses run on", () => {
    const w = arena({ a: [1, 1], b: [9, 9] });
    noSink(w);
    for (const id of ["a", "b"]) Object.assign(pl(w, id).data, { protect: 1e9 });
    tickTo(w, 90, { a: bomb });
    expect(normal(w)[0].data).toMatchObject({ fuse: config.fuseTicks, range: config.blastRange });
    [110, 130, 150, 170].forEach((secs, i) => {
      tick(w); // lets go of the button
      for (const b of bombs(w)) delete w.entities[b.id];
      tickTo(w, secs - 1, { a: bomb });
      tick(w, {}, hz - 1);
      expect(normal(w)[0].data).toMatchObject({ fuse: config.fuseTicks - hz + 1, range: config.blastRange + i });
      tick(w, { b: bomb }); // dropped in the tick of the step: grows once too
      tick(w, {}, 3);
      expect(normal(w).map((b) => [b.data.fuse, b.data.fuseMax, b.data.range])).toEqual([
        [config.fuseTicks - hz - 3, config.fuseTicks, config.blastRange + i + 1],
        [config.fuseTicks - 3, config.fuseTicks, config.blastRange + i + 1],
      ]);
    });
  });

  it("goes past maxBlastRange too; the player's own range stays", () => {
    const w = arena({ b: [9, 9] });
    noSink(w);
    pl(w, "b").data.range = config.maxBlastRange;
    tickTo(w, 110);
    tick(w, { b: bomb });
    expect(normal(w)[0].data.range).toBe(config.maxBlastRange + 1);
    expect(pl(w, "b").data.range).toBe(config.maxBlastRange);
  });

  it("revenge bombs keep their own fuse and range", () => {
    const w = arena({ a: [1, 1], g: [5, 5] });
    noSink(w);
    tickTo(w, 129);
    Object.assign(pl(w, "g").data, { dead: true, respawn: 40, revenge: 40 });
    tick(w, { g: bomb, a: bomb });
    const revenge = bombs(w).find((b) => b.data.type === REVENGE_BOMB)!.data;
    expect(revenge).toMatchObject({ fuse: config.revengeFuseTicks, fuseMax: config.revengeFuseTicks, range: config.revengeRange });
    tickTo(w, 130);
    expect(revenge).toMatchObject({ fuse: config.revengeFuseTicks - 1, range: config.revengeRange });
    expect(normal(w)[0].data).toMatchObject({ fuse: config.fuseTicks - 1, range: config.blastRange + 2 });
  });

  it("a new round starts with the normal range", () => {
    const w = arena({ a: [1, 1] });
    tickTo(w, 150);
    expect(rd(w).level).toBe(3);
    rd(w).ticksLeft = 1;
    tick(w, {}, 1 + config.resultsSeconds * hz);
    expect(rd(w)).toMatchObject({ phase: "play", round: 2, level: 0, nextIn: 110 * hz });
    tick(w, { a: bomb });
    expect(normal(w)[0].data).toMatchObject({ fuse: config.fuseTicks, fuseMax: config.fuseTicks, range: config.blastRange });
  });

  it("a bot counts on the longer blast of its next bomb", () => {
    const presses = (secs: number, v: [number, number], shut: Array<[number, number]> = []): boolean => {
      const w = arena({ bot: [5, 3], v });
      noSink(w);
      for (const [x, y] of shut) setTile(w, x, y, "#");
      tickTo(w, secs);
      for (let t = 0; t < 7; t++) {
        w.tick = 700 + t;
        if (rules.bot!(w, "bot", 0).action) return true;
      }
      return false;
    };
    // A rival 4 cells away is in reach with 2 extra cells only.
    expect(presses(80, [9, 3])).toBe(false);
    expect(presses(130, [9, 3])).toBe(true);
    // A lane with its end 3 steps away: out of reach at first, burnt through later.
    const lane: Array<[number, number]> = [[5, 2], [5, 4], [4, 3], [9, 3], [7, 2], [7, 4]];
    expect(presses(80, [7, 3], lane)).toBe(true);
    expect(presses(110, [7, 3], lane)).toBe(false);
  });
});

describe("sinking rings", () => {
  const { sinkStepTicks, sinkWarnTicks, sinkMaxRings }: Record<string, number> = config;
  const START = config.sinkStartSeconds * config.tickHz;
  /** The rings that are all water, and a check that no other ring has any. */
  function sunkRings(w: World): number[] {
    const water = new Map<number, Set<boolean>>();
    [...rd(w).tiles].forEach((t, i) => {
      const ring = ringOf(i % config.cols, Math.floor(i / config.cols));
      water.set(ring, (water.get(ring) ?? new Set()).add(t === WATER));
    });
    for (const [ring, kinds] of water) expect({ ring, kinds: kinds.size }).toEqual({ ring, kinds: 1 });
    return [...water].filter(([, kinds]) => kinds.has(true)).map(([ring]) => ring);
  }

  it("the border and ring 1 sink 60 s into the round and stay water until the next round", () => {
    const w = createWorld(3); // real arena: bricks and pillars sink too
    rules.init!(w);
    noPotato(w); // one may crush a brick
    const ring2 = () => [...rd(w).tiles].filter((_, i) => ringOf(i % config.cols, Math.floor(i / config.cols)) >= 2).join("");
    const before = ring2();
    tick(w, {}, START - 1);
    expect([rd(w).sunk, sunkRings(w)]).toEqual([0, []]);
    tick(w);
    expect([rd(w).sunk, sunkRings(w)]).toEqual([1, [0, 1]]);
    expect(ring2()).toBe(before);
    rd(w).ticksLeft = 10;
    tick(w, {}, 10);
    expect(rd(w).phase).toBe("results");
    tick(w, {}, config.resultsSeconds * config.tickHz - 1);
    expect(sunkRings(w)).toEqual([0, 1]);
    tick(w);
    expect(rd(w).round).toBe(2);
    expect([rd(w).sunk, rd(w).sinkIn, sunkRings(w)]).toEqual([0, START, []]);
    tick(w, {}, START - 1);
    expect([rd(w).sunk, sunkRings(w)]).toEqual([0, []]);
    tick(w);
    expect([rd(w).sunk, sunkRings(w)]).toEqual([1, [0, 1]]);
  });

  it("the edge collapses in one go: rings fall at exactly 60, 64 and 68 s, and nothing more after", () => {
    const w = arena({});
    noCraters(w);
    const falls: Array<[number, number]> = [];
    for (let t = 1; rd(w).phase === "play"; t++) {
      const before = rd(w).sunk;
      tick(w);
      if (rd(w).sunk !== before) falls.push([t, rd(w).sunk]);
    }
    expect(falls).toEqual([[60 * 15, 1], [64 * 15, 2], [68 * 15, 3]]);
    expect(sunkRings(w)).toEqual([0, 1, 2, 3]);
  });

  describe("placing during the collapse", () => {
    const CORE = config.sinkMaxRings + 1;
    const ringUnder = (w: World, id: string) => ringOf(cellOf(pl(w, id).x), cellOf(pl(w, id).y));
    /** From the first warning to the last tick before the last ring falls. */
    const moments: Array<[number, number]> = [[0, sinkWarnTicks], [0, 1], [1, sinkStepTicks], [1, 10], [2, sinkStepTicks], [2, 1]];
    /** An arena at such a moment, with the rings that are gone by then under water. */
    function at([sunk, sinkIn]: [number, number], seed = 7): World {
      const w = arena({}, seed);
      Object.assign(rd(w), { sunk, sinkIn });
      if (sunk) rd(w).tiles = [...rd(w).tiles].map((t, i) => (ringOf(i % config.cols, Math.floor(i / config.cols)) <= sunk ? WATER : t)).join("");
      return w;
    }
    /** Bricks on all floor of the core. */
    function closeCore(w: World): void {
      rd(w).tiles = [...rd(w).tiles].map((t, i) => (t === "." && ringOf(i % config.cols, Math.floor(i / config.cols)) >= CORE ? "b" : t)).join("");
    }

    it("joins, respawns and speed pickups land on the core", () => {
      for (const moment of moments) for (let seed = 1; seed <= 15; seed++) {
        const w = at(moment, seed);
        joinPlayer(w, rules, "a", "a");
        expect({ moment, ring: Math.min(CORE, ringUnder(w, "a")) }).toEqual({ moment, ring: CORE });
        if (moment[1] === 1) continue; // the tick below would end the moment
        Object.assign(pl(w, "a").data, { dead: true, respawn: 1 });
        rd(w).speedIn = 1;
        tick(w);
        expect(pl(w, "a").data.dead).toBe(false);
        expect(ringUnder(w, "a")).toBeGreaterThanOrEqual(CORE);
        const [k] = bodies<PickupData>(w, "pickup");
        expect(ringOf(k.data.cx, k.data.cy)).toBeGreaterThanOrEqual(CORE);
      }
    });

    it("a core cell in a bomb's reach still comes before land that is going to fall", () => {
      const w = at([1, 30]);
      closeCore(w);
      setTile(w, 5, 5, ".");
      setTile(w, 5, 6, ".");
      spawn<BombData>(w, { kind: "bomb", x: centre(5), y: centre(6), r: 10, data: { owner: "z", rootOwner: "z", fuse: 40, fuseMax: 45, range: 2, type: "normal", cx: 5, cy: 6 } });
      for (let i = 0; i < 40; i++) expect(freeCell(w, rd(w))).toEqual([5, 5]);
    });

    it("without free floor on the core the ring that falls last comes next, and the one that falls next only when there is no other", () => {
      const w = at([0, 30]);
      closeCore(w);
      for (let i = 0; i < 40; i++) expect(ringOf(...freeCell(w, rd(w)))).toBe(3);
      rd(w).tiles = rd(w).tiles.replace(/\./g, "#");
      setTile(w, 1, 5, ".");
      setTile(w, 2, 5, ".");
      for (let i = 0; i < 40; i++) expect(freeCell(w, rd(w))).toEqual([2, 5]);
      setTile(w, 2, 5, "#");
      rd(w).speedIn = 1;
      tick(w);
      expect(bodies(w, "pickup")).toEqual([]); // no bait on the ring that falls next
      expect(freeCell(w, rd(w))).toEqual([1, 5]);
    });

    it("before the first warning and after the last ring everything is as ever", () => {
      const early = at([0, sinkWarnTicks + 1]);
      const rings = new Set(Array.from({ length: 200 }, () => ringOf(...freeCell(early, rd(early)))));
      expect([...rings].sort()).toEqual([1, 2, 3, 4, 5, 6]);
      const late = at([3, 0]);
      const cells = new Set(Array.from({ length: 300 }, () => freeCell(late, rd(late)).join()));
      expect(cells.size).toBe([...rd(late).tiles].filter((t) => t === ".").length - 1); // all but the reactor's
    });
  });

  it("drowns players on the ring, even protected ones, and nobody scores without an earlier hit", () => {
    const w = arena({ a: [1, 1], b: [3, 2], c: [13, 5], d: [7, 7] });
    rd(w).sinkIn = 1;
    pl(w, "c").data.protect = 20;
    tick(w);
    const state = (id: string) => { const d = pl(w, id).data; return [d.dead, d.drowned, d.deaths, d.pend, d.score, d.killer]; };
    expect(state("a")).toEqual([true, true, 1, 0, 0, ""]);
    expect(state("c")).toEqual([true, true, 1, 0, 0, ""]);
    expect(state("b")).toEqual([false, false, 0, 0, 0, ""]);
    expect(state("d")).toEqual([false, false, 0, 0, 0, ""]);
    tick(w, {}, config.respawnTicks);
    for (const id of ["a", "c"]) {
      const p = pl(w, id);
      expect([p.data.dead, p.data.drowned]).toEqual([false, false]);
      expect(tileAt(rd(w), cellOf(p.x), cellOf(p.y))).toBe(".");
    }
  });

  describe("credit the last rival who hit the fallen", () => {
    const data = (w: World, id: string) => pl(w, id).data;
    /** a, b and c on the core, v on ring 1, nothing in hand to spill; the players join in this order. */
    function field(order = "abcv"): World {
      const HOME: Record<string, [number, number]> = { a: [5, 5], b: [9, 5], c: [5, 7], v: [1, 5] };
      const w = arena(Object.fromEntries([...order].map((id) => [id, HOME[id]])));
      noSink(w);
      noCraters(w);
      for (const id of order) data(w, id).bombs = 0;
      return w;
    }
    /** One tick in which v burns where they stand in a one-cell blast of `owner`. */
    function burn(w: World, owner: string): void {
      const v = pl(w, "v");
      v.data.protect = 0;
      const b = spawn<BlastData>(w, { kind: "blast", x: v.x, y: v.y, r: 1, data: { owner, ticksLeft: 2, cx: cellOf(v.x), cy: cellOf(v.y), up: 0, down: 0, left: 0, right: 0 } });
      tick(w);
      b.data.ticksLeft = 1; // gone at the start of the next tick
    }
    const breakShield = (w: World, owner: string) => { data(w, "v").shield = true; burn(w, owner); expect(data(w, "v")).toMatchObject({ dead: false, shield: false }); };
    /** v at (8,5) is shoved to (9,5) by a bomb of `owner` at (5,5). */
    function shoveV(w: World, owner: string, protect = 0): void {
      for (const id of ["a", "b", "c"]) put(w, id, 9, 9); // out of reach
      put(w, "v", 8, 5);
      data(w, "v").protect = protect;
      spawn<BombData>(w, { kind: "bomb", x: centre(5), y: centre(5), r: 1, data: { owner, rootOwner: owner, fuse: 1, fuseMax: 1, range: 2, type: "normal", cx: 5, cy: 5 } });
      tick(w);
    }
    /** The ring falls with v on it. */
    function fall(w: World): void {
      put(w, "v", 1, 5);
      rd(w).sunk = 0;
      rd(w).sinkIn = 1;
      tick(w);
      expect(data(w, "v")).toMatchObject({ dead: true, drowned: true });
      expect(spills(w)).toEqual([]);
    }
    const spills = (w: World) => bombs(w).filter((b) => b.data.type === SPILL_BOMB);
    const pots = (w: World) => ["a", "b", "c"].map((id) => get<PlayerData>(w, id)?.data.pend ?? -1);

    it("after a shove, a shove under protection and a broken shield, however long ago", () => {
      const ways: Record<string, (w: World) => void> = {
        shove: (w) => { shoveV(w, "a"); expect(pl(w, "v").x).toBe(centre(9)); },
        protectedShove: (w) => { shoveV(w, "a", 20); expect(pl(w, "v").x).toBe(centre(9)); },
        shield: (w) => breakShield(w, "a"),
      };
      for (const [way, hurt] of Object.entries(ways)) {
        const w = field();
        hurt(w);
        expect({ way, pots: pots(w), hitBy: data(w, "v").hitBy }).toEqual({ way, pots: [0, 0, 0], hitBy: "a" });
        tick(w, {}, 20 * config.tickHz);
        Object.assign(data(w, "v"), { pend: 3, pendIn: 50 });
        fall(w);
        // Everything a normal knockout pays: 1 + half the pot, rounded up, a cell of range and saved recharge time.
        expect({ way, pots: pots(w), killer: data(w, "v").killer }).toEqual({ way, pots: [3, 0, 0], killer: "a" });
        expect(data(w, "a")).toMatchObject({ koRange: 1, range: config.blastRange + 1, kos: 0, gain: 0 });
      }
    });

    it("a shockwave that cannot move the player is no hit", () => {
      const w = field();
      setTile(w, 9, 5, "#");
      shoveV(w, "a");
      expect(pl(w, "v").x).toBe(centre(8));
      fall(w);
      expect([pots(w), data(w, "v").killer]).toEqual([[0, 0, 0], ""]);
    });

    it("after an earlier knockout, by blast or by a shove into the sea, through respawn and one fall after another", () => {
      const ways: Record<string, (w: World) => void> = {
        blast: (w) => burn(w, "a"),
        sea: (w) => { setTile(w, 9, 5, WATER); shoveV(w, "a"); },
      };
      for (const [way, knock] of Object.entries(ways)) {
        const w = field();
        knock(w);
        expect({ way, dead: data(w, "v").dead, pots: pots(w) }).toEqual({ way, dead: true, pots: [1, 0, 0] });
        for (const n of [2, 3]) {
          tick(w, {}, config.respawnTicks);
          expect(data(w, "v").dead).toBe(false);
          fall(w);
          expect({ way, n, pots: pots(w), killer: data(w, "v").killer }).toEqual({ way, n, pots: [n, 0, 0], killer: "a" });
          noSink(w);
        }
      }
    });

    it("the last of two rivals gets it, also when both hit in the same tick", () => {
      const w = field();
      breakShield(w, "a");
      breakShield(w, "b");
      fall(w);
      expect([pots(w), data(w, "v").killer]).toEqual([[0, 1, 0], "b"]);

      const both = field();
      data(both, "v").shield = true;
      spawn<BlastData>(both, { kind: "blast", x: centre(9), y: centre(5), r: 1, data: { owner: "b", ticksLeft: 2, cx: 9, cy: 5, up: 0, down: 0, left: 0, right: 0 } });
      shoveV(both, "a"); // into b's fire
      expect(data(both, "v")).toMatchObject({ shield: false, hitBy: "b" });
    });

    it("own and ownerless blasts neither count nor wipe out a rival's hit; without a hit nobody scores", () => {
      for (const owner of ["v", ""]) {
        for (const rival of ["", "a"]) {
          const w = field();
          if (rival) breakShield(w, rival);
          breakShield(w, owner);
          shoveV(w, owner);
          fall(w);
          expect({ owner, rival, pots: pots(w), killer: data(w, "v").killer }).toEqual({ owner, rival, pots: [rival ? 1 : 0, 0, 0], killer: rival });
        }
      }
    });

    it("a new round forgets the hit", () => {
      const w = field();
      breakShield(w, "a");
      expect(data(w, "v").hitBy).toBe("a");
      rd(w).ticksLeft = 1;
      tick(w, {}, 1 + config.resultsSeconds * config.tickHz);
      expect([rd(w).phase, rd(w).round, data(w, "v").hitBy]).toEqual(["play", 2, ""]);
      rd(w).tiles = openTiles();
      fall(w);
      expect([pots(w), data(w, "v").killer]).toEqual([[0, 0, 0], ""]);
    });

    it("a rival who has left gets nothing and is not named, nor does an earlier one step in", () => {
      const w = field();
      breakShield(w, "b");
      breakShield(w, "a");
      leavePlayer(w, rules, "a");
      expect(data(w, "v").hitBy).toBe("a");
      fall(w);
      expect([pots(w), data(w, "v").killer]).toEqual([[-1, 0, 0], ""]);
    });

    it("the leader going down pays the bounty", () => {
      const w = field();
      data(w, "v").ko = 3;
      tick(w);
      expect(data(w, "v").lead).toBe(true);
      breakShield(w, "a");
      fall(w);
      expect([...tally(w, "a"), data(w, "a").bountySeq]).toEqual([0, config.leaderBountyPoints, 1, 1]);
    });

    it("two who hit each other and go down together both score the same in either player order", () => {
      for (const order of ["abcv", "vcba"]) {
        const w = field(order);
        data(w, "a").hitBy = "v";
        data(w, "v").hitBy = "a";
        for (const [id, pend] of [["a", 3], ["v", 1]] as const) Object.assign(data(w, id), { pend, pendIn: 50, range: config.blastRange + 1, koRange: 1 });
        put(w, "a", 1, 7);
        fall(w);
        for (const [id, killer, pend] of [["a", "v", 1 + 1], ["v", "a", 1 + 2]] as const) {
          expect({ order, id, ...data(w, id) }).toMatchObject({ order, id, dead: true, drowned: true, killer, pend, koRange: 1, range: config.blastRange + 1 });
        }
      }
    });

    it("the revenge bomb of the fallen burns for that rival", () => {
      const w = field();
      breakShield(w, "a");
      fall(w);
      put(w, "v", 7, 7);
      tick(w, { v: bomb });
      expect(bombs(w).map((b) => [b.data.type, b.data.rootOwner])).toEqual([[REVENGE_BOMB, "a"]]);
    });

    it("a crater opening under someone hit before still credits nobody", () => {
      const w = field();
      breakShield(w, "a");
      put(w, "v", 7, 7);
      Object.assign(rd(w), { crater: idx(7, 7), craterIn: 1 });
      tick(w);
      expect(data(w, "v")).toMatchObject({ dead: true, drowned: true, killer: "", hitBy: "a" });
      expect(pots(w)).toEqual([0, 0, 0]);
    });
  });

  it("a blast knockout is not a drowning", () => {
    const w = arena({ a: [5, 5] });
    pl(w, "a").data.drowned = true;
    tick(w, { a: bomb });
    bombs(w)[0].data.fuse = 1;
    tick(w);
    expect([pl(w, "a").data.dead, pl(w, "a").data.drowned]).toEqual([true, false]);
  });

  it("takes bombs and pickups on the ring along, not those further in", () => {
    const w = arena({ a: [1, 1], b: [5, 5] });
    tick(w, { a: bomb, b: bomb });
    for (const [cx, cy] of [[1, 7], [5, 7]]) spawn<PickupData>(w, { kind: "pickup", x: centre(cx), y: centre(cy), r: 12, data: { type: "blast+1", cx, cy } });
    rd(w).sinkIn = 1;
    tick(w);
    expect(bombs(w).map((b) => b.data.cx)).toEqual([5]);
    expect(bodies<PickupData>(w, "pickup").map((k) => k.data.cx)).toEqual([5]);
  });

  it("warns for the last sinkWarnTicks before each sink, and the warned ring is danger", () => {
    const w = arena({});
    noPotato(w);
    for (let ring = 1; ring <= sinkMaxRings; ring++) {
      for (let left: number = ring === 1 ? START : sinkStepTicks; left > 0; left--) {
        expect({ left, ring: warnedRing(rd(w)) }).toEqual({ left, ring: left <= sinkWarnTicks ? ring : -1 });
        if (left === sinkWarnTicks + 1) expect(dangerCells(w, rd(w)).size).toBe(0);
        if (left === sinkWarnTicks) {
          const danger = dangerCells(w, rd(w));
          expect([danger.has(idx(ring, 7)), danger.has(idx(ring + 1, 7))]).toEqual([true, false]);
          for (let i = 0; i < 40; i++) expect(ringOf(...freeCell(w, rd(w)))).toBeGreaterThan(ring);
        }
        tick(w);
      }
    }
    expect(warnedRing(rd(w))).toBe(-1);
  });

  it("no more than sinkMaxRings rings sink in a round", () => {
    const w = arena({ a: [7, 7] });
    noCraters(w);
    noPotato(w);
    let most = 0;
    for (let t = 0; t < config.roundSeconds * config.tickHz; t++) {
      tick(w);
      most = Math.max(most, rd(w).sunk);
    }
    expect(rd(w).phase).toBe("results");
    expect([most, rd(w).sinkIn, sunkRings(w)]).toEqual([sinkMaxRings, 0, [0, 1, 2, 3]]);
    expect([pl(w, "a").data.dead, pl(w, "a").data.deaths]).toEqual([false, 0]); // the core is dry
  });

  it("stops blasts and walkers like a wall", () => {
    const w = arena({ a: [3, 3] });
    rd(w).sinkIn = 1;
    tick(w);
    tick(w, { a: bomb });
    expect(crossCells(rd(w), 3, 3, 6)).not.toContain(idx(1, 3));
    bombs(w)[0].data.range = 6;
    bombs(w)[0].data.fuse = 1;
    const sea = rd(w).tiles;
    put(w, "a", 3, 5);
    pl(w, "a").data.protect = 99;
    tick(w);
    expect([blasts(w)[0].data.left, blasts(w)[0].data.up]).toEqual([1, 1]);
    expect(rd(w).tiles).toBe(sea); // no water "broke"
    tick(w, { a: { dx: -1, dy: 0, action: false } }, 40);
    expect(pl(w, "a").x).toBe(centre(2));
  });

  it("a bot on the warned ring walks inward in time and stays off it", () => {
    for (const [cx, cy] of [[1, 1], [1, 7], [13, 11], [7, 1], [6, 11]] as [number, number][]) {
      const w = arena({ bot: [cx, cy] });
      rd(w).sinkIn = sinkWarnTicks;
      let turns = 0, on = true;
      for (let t = 0; t < sinkWarnTicks; t++) {
        tick(w, { bot: rules.bot!(w, "bot", 1) });
        const now = ringOf(cellOf(pl(w, "bot").x), cellOf(pl(w, "bot").y)) === 1;
        if (now !== on) turns++;
        on = now;
      }
      expect({ cx, cy, turns, deaths: pl(w, "bot").data.deaths }).toEqual({ cx, cy, turns: 1, deaths: 0 });
    }
  });

  describe("bots and the collapse", () => {
    const onCore = (w: World, id: string) => ringOf(cellOf(pl(w, id).x), cellOf(pl(w, id).y)) > sinkMaxRings;
    /** Runs a lone bot from 10 s before the first ring falls, when bots set off, until after the last one; returns how often it turned round on the spot. */
    function collapse(w: World, each: (sinkIn: number) => void = () => {}): number {
      rd(w).sinkIn = 10 * config.tickHz;
      let turns = 0, vx = 0, vy = 0;
      while (rd(w).sunk < sinkMaxRings) {
        tick(w, { bot: rules.bot!(w, "bot", 1) });
        const p = pl(w, "bot");
        if (vx * p.vx < 0 || vy * p.vy < 0) turns++;
        [vx, vy] = [p.vx, p.vy];
        each(rd(w).sunk ? 0 : rd(w).sinkIn);
      }
      return turns;
    }

    it("out on ring 1 or 2 of an open arena they are on the core before the first ring falls, and stay there", () => {
      for (const [cx, cy] of [[1, 1], [13, 11], [1, 7], [7, 1], [2, 5], [12, 3], [5, 10]] as [number, number][]) {
        const w = arena({ bot: [cx, cy] });
        const off: number[] = [];
        collapse(w, (left) => { if (left <= sinkWarnTicks && !onCore(w, "bot")) off.push(left); });
        expect({ cx, cy, off, deaths: pl(w, "bot").data.deaths }).toEqual({ cx, cy, off: [], deaths: 0 });
      }
    });

    it("bomb their way in through bricks", () => {
      for (const [cx, cy] of [[1, 5], [13, 7]] as [number, number][]) {
        const w = arena({ bot: [cx, cy] });
        // A wall of bricks round the core and the ring beside it: no way in without a bomb.
        rd(w).tiles = [...rd(w).tiles].map((t, i) => (t === "." && ringOf(i % config.cols, Math.floor(i / config.cols)) === 3 ? "b" : t)).join("");
        const turns = collapse(w);
        expect({ cx, cy, core: onCore(w, "bot"), deaths: pl(w, "bot").data.deaths }).toEqual({ cx, cy, core: true, deaths: 0 });
        expect(turns).toBeLessThan(8);
      }
    });

    it("time their way between the blasts, instead of running to the cell that burns last", () => {
      const w = arena({ bot: [3, 7] });
      pl(w, "bot").data.home = -1;
      delete w.entities[REACTOR_ID];
      // Right: (4,7), and (5,7) behind it, which burns first and is safe after that. Up and round: (4,5), a dead end that burns last.
      const lane = [[3, 7], [4, 7], [4, 8], [5, 7], [5, 6], [3, 6], [3, 5], [4, 5], [4, 4]].map(([x, y]) => idx(x, y));
      Object.assign(rd(w), { sunk: 2, sinkIn: 34, tiles: [...rd(w).tiles].map((_, i) => (lane.includes(i) ? "." : "#")).join("") });
      for (const [cx, cy, fuse] of [[5, 6, 8], [4, 8, 50], [4, 4, 60]]) {
        spawn<BombData>(w, { kind: "bomb", x: centre(cx), y: centre(cy), r: 10, data: { owner: "z", rootOwner: "z", fuse, fuseMax: 60, range: 1, type: "normal", cx, cy } });
      }
      for (let t = 0; t < 70; t++) tick(w, { bot: rules.bot!(w, "bot", 1) });
      expect([rd(w).sunk, pl(w, "bot").data.deaths, onCore(w, "bot")]).toEqual([3, 0, true]);
    });

    it("a crowd of 12 mostly makes it: few drown in the collapse", () => {
      let drowned = 0, living = 0;
      for (let seed = 1; seed <= 6; seed++) {
        const w = createWorld(seed * 101);
        rules.init!(w);
        const ids = Array.from({ length: 12 }, (_, i) => `bot:${i + 1}`);
        for (const id of ids) joinPlayer(w, rules, id, id);
        while (rd(w).sunk < sinkMaxRings) {
          const { sunk, sinkIn } = rd(w);
          const alive = ids.filter((id) => !pl(w, id).data.dead);
          if (sunk === 0 && sinkIn === 1) living += alive.length;
          runTick(w, rules, Object.fromEntries(ids.map((id, i) => [id, rules.bot!(w, id, i + 1)])));
          if (rd(w).sunk > sunk) drowned += alive.filter((id) => pl(w, id).data.drowned).length;
        }
      }
      expect(living).toBeGreaterThan(36);
      expect(drowned / living).toBeLessThan(0.2); // measured over 60 rounds: 5.5%, single sets of six up to 16%
    });
  });
});

describe("craters", () => {
  const { craterEveryTicks, craterWarnTicks }: Record<string, number> = config;
  const START = config.craterStartSeconds * config.tickHz;
  const ROUND = config.roundSeconds * config.tickHz;
  const holes = (w: World) => [...rd(w).tiles].flatMap((t, i) => (t === CRATER ? [i] : []));
  const on = (w: World, id: string) => idx(cellOf(pl(w, id).x), cellOf(pl(w, id).y));

  /** Marks a tile that falls in `left` ticks from now. */
  function mark(w: World, cx: number, cy: number, left = 1): void {
    rd(w).crater = idx(cx, cy);
    rd(w).craterIn = left;
  }

  /** Walls everywhere but for these cells; no speed pickups come. */
  function only(w: World, cells: Array<[number, number, string]>): void {
    rd(w).tiles = "#".repeat(config.cols * config.rows);
    for (const [cx, cy, ch] of cells) setTile(w, cx, cy, ch);
    rd(w).speedIn = 1e9;
  }

  /** Runs to the tick the next tile gets marked and returns it. */
  function nextMark(w: World): number {
    rd(w).craterIn = craterWarnTicks + 1;
    tick(w);
    return rd(w).crater;
  }

  /** Connected areas of floor and bricks. */
  function pieces(tiles: string): number {
    const left = new Set([...tiles].flatMap((t, i) => (t === "." || t === "b" ? [i] : [])));
    let n = 0;
    for (const first of left) {
      n++;
      left.delete(first);
      const todo = [first];
      while (todo.length) {
        const i = todo.pop()!;
        for (const j of [i - 1, i + 1, i - config.cols, i + config.cols]) if (left.delete(j)) todo.push(j);
      }
    }
    return n;
  }

  const lay = (w: World, cx: number, cy: number, data: Partial<BombData> = {}) => spawn<BombData>(w, {
    kind: "bomb", x: centre(cx), y: centre(cy), r: 15,
    data: { owner: "a", rootOwner: "a", fuse: 45, fuseMax: 45, range: 2, type: "normal", cx, cy, ...data },
  });
  const layPickup = (w: World, cx: number, cy: number) => spawn<PickupData>(w, { kind: "pickup", x: centre(cx), y: centre(cy), r: 12, data: { type: "blast+1", cx, cy } });

  it("open at 90, 105, ... 165 s and at no other tick, each marked for exactly the 15 ticks before", () => {
    const w = createWorld(4);
    rules.init!(w);
    const opened: number[] = [];
    let marked: number[] = [];
    for (let t = 1; t <= ROUND; t++) {
      const before = holes(w);
      tick(w);
      const fresh = holes(w).filter((i) => !before.includes(i));
      if (fresh.length) {
        opened.push(t / config.tickHz);
        expect(marked).toEqual(Array(15).fill(fresh[0]));
        expect(fresh.length).toBe(1);
        marked = [];
      }
      const r = rd(w);
      if (r.crater >= 0) marked.push(r.crater);
      expect({ t, marked: r.crater >= 0 }).toEqual({ t, marked: r.craterIn > 0 && r.craterIn <= 15 });
      if (t < START) expect(r.craterIn).toBe(START - t);
      if (t >= 165 * config.tickHz) expect([r.craterIn, r.crater]).toEqual([0, -1]);
    }
    expect(opened).toEqual([90, 105, 120, 135, 150, 165]);
    expect(marked).toEqual([]);
    expect([rd(w).phase, holes(w).length]).toEqual(["results", 6]);
  });

  it("a new round has none and starts the countdown anew; a mark ends with the round", () => {
    const w = arena({ a: [5, 5] });
    setTile(w, 9, 5, CRATER);
    mark(w, 5, 7, 10);
    rd(w).ticksLeft = 1;
    tick(w);
    expect([rd(w).phase, rd(w).craterIn, rd(w).crater]).toEqual(["results", 0, -1]);
    tick(w, {}, config.resultsSeconds * config.tickHz);
    expect([rd(w).phase, rd(w).craterIn, rd(w).crater, holes(w)]).toEqual(["play", START, -1, []]);
  });

  it("pick a floor tile without bomb or reactor, also under a player or a pickup", () => {
    for (let seed = 1; seed <= 25; seed++) {
      const w = arena({ a: [7, 5] }, seed);
      only(w, [[REACTOR_CX, REACTOR_CY, "."], [6, 6, "."], [7, 5, "."], [7, 7, "b"]]);
      lay(w, 6, 6);
      layPickup(w, 7, 5);
      expect(nextMark(w)).toBe(idx(7, 5));
    }
  });

  it("never pick the reactor's cell, not even as the last one without a reactor: that crater is skipped", () => {
    const w = arena({});
    only(w, [[REACTOR_CX, REACTOR_CY, "."]]);
    delete w.entities[REACTOR_ID];
    rd(w).reactorIn = 1e9;
    expect(nextMark(w)).toBe(-1);
    tick(w, {}, craterWarnTicks);
    expect([holes(w), rd(w).craterIn]).toEqual([[], craterEveryTicks]);
  });

  it("never pick a tile on the ring about to sink", () => {
    for (let seed = 1; seed <= 25; seed++) {
      const w = arena({}, seed);
      only(w, [[1, 5, "."], [2, 5, "."], [1, 7, "."]]);
      rd(w).sinkIn = 30;
      expect(nextMark(w)).toBe(idx(2, 5));
    }
  });

  it("never pick a tile that cuts the land in two: without another one that crater is skipped, the next comes 15 s later", () => {
    for (let seed = 1; seed <= 25; seed++) {
      const w = arena({}, seed);
      only(w, [[7, 6, "."], [7, 5, "."], [6, 5, "."], [5, 5, "."]]);
      expect(nextMark(w)).toBe(idx(5, 5));
      lay(w, 5, 5);
      // Only (6, 5) and (7, 5) are left, and both cut the land.
      expect(nextMark(w)).toBe(-1);
      for (let t = 1; t <= craterWarnTicks; t++) {
        tick(w);
        expect([rd(w).crater, holes(w)]).toEqual([-1, []]);
      }
      expect(rd(w).craterIn).toBe(craterEveryTicks);
      // By the next mark the bomb is gone, so the end of the land is free again.
      tick(w, {}, craterEveryTicks - craterWarnTicks);
      expect([rd(w).craterIn, rd(w).crater, holes(w)]).toEqual([craterWarnTicks, idx(5, 5), []]);
      tick(w, {}, craterWarnTicks);
      expect(holes(w)).toEqual([idx(5, 5)]);
      // Land already in two pieces is not cut any further.
      only(w, [[7, 6, "."], [3, 9, "."], [4, 9, "."], [5, 9, "."]]);
      expect(nextMark(w)).not.toBe(idx(4, 9));
    }
  });

  it("leave the land in one piece all round long", () => {
    for (let seed = 1; seed <= 60; seed++) {
      const w = arena({}, seed); // without bricks: with many left a crater may be skipped
      while (rd(w).phase === "play") {
        const n = holes(w).length;
        tick(w);
        if (holes(w).length > n) expect({ seed, pieces: pieces(rd(w).tiles) }).toEqual({ seed, pieces: 1 });
      }
      expect(holes(w).length).toBe(6);
    }
  });

  it("everyone still on the tile falls, protected and shielded too; nobody scores and nothing spills", () => {
    const w = arena({ a: [5, 5], b: [5, 5], c: [5, 5], d: [6, 5] });
    pl(w, "b").data.protect = 20;
    pl(w, "c").data.shield = true;
    pl(w, "d").data.shield = true;
    mark(w, 5, 5, 2);
    tick(w);
    expect(["a", "b", "c", "d"].map((id) => pl(w, id).data.dead)).toEqual([false, false, false, false]);
    tick(w);
    expect(holes(w)).toEqual([idx(5, 5)]);
    for (const id of ["a", "b", "c"]) expect(pl(w, id).data).toMatchObject({ dead: true, drowned: true, deaths: 1, killer: "", shield: false });
    expect(pl(w, "d").data).toMatchObject({ dead: false, deaths: 0, shield: true });
    for (const p of bodies<PlayerData>(w, "player")) expect([p.data.score, p.data.pend]).toEqual([0, 0]);
    expect(bombs(w)).toEqual([]);
  });

  it("who leaves the tile in its last tick is safe, who enters it then falls", () => {
    const w = arena({ off: [5, 5], onto: [4, 5] });
    pl(w, "off").x = centre(5) + config.cell / 2 - 2;
    pl(w, "onto").x = centre(4) + config.cell / 2 - 2;
    mark(w, 5, 5);
    tick(w, { off: right, onto: right });
    expect([on(w, "off"), pl(w, "off").data.dead]).toEqual([idx(6, 5), false]);
    expect([on(w, "onto"), pl(w, "onto").data.dead]).toEqual([idx(5, 5), true]);
  });

  it("swallow bomb and pickup without a blast", () => {
    const w = arena({ a: [9, 7] });
    lay(w, 5, 5, { fuse: 5 });
    layPickup(w, 5, 5);
    lay(w, 9, 5);
    layPickup(w, 9, 5);
    mark(w, 5, 5);
    tick(w);
    expect(bombs(w).map((b) => b.data.cx)).toEqual([9]);
    expect(bodies<PickupData>(w, "pickup").map((k) => k.data.cx)).toEqual([9]);
    for (let t = 0; t < 10; t++) { tick(w); expect(blasts(w)).toEqual([]); }
    expect(pl(w, "a").data).toMatchObject({ extraIn: 0, ko: 0, pend: 0 });
  });

  it("do nothing when the marked tile is no floor any more", () => {
    const w = arena({});
    mark(w, 5, 5);
    setTile(w, 5, 5, WATER);
    tick(w);
    expect([tileAt(rd(w), 5, 5), rd(w).crater]).toEqual([WATER, -1]);
  });

  it("let walkers through unharmed and take shoved players in", () => {
    const w = arena({ a: [5, 5], b: [9, 7] });
    setTile(w, 6, 5, CRATER);
    tick(w, { a: right }, 8);
    expect([pl(w, "a").x, pl(w, "a").data.dead]).toEqual([centre(6), false]);
    tick(w, { a: right }, 8);
    expect([pl(w, "a").x, pl(w, "a").data.dead, tileAt(rd(w), 6, 5)]).toEqual([centre(7), false, CRATER]);
    // The arm from (6,7) ends at (8,7): b stands just beyond it, with a crater behind.
    const blow = () => { put(w, "b", 9, 7); lay(w, 6, 7, { fuse: 1 }); tick(w); return on(w, "b"); };
    expect(blow()).toBe(idx(10, 7));
    tick(w, {}, config.blastTicks);
    setTile(w, 10, 7, CRATER);
    expect(blow()).toBe(idx(10, 7));
    expect(pl(w, "b").data.dead).toBe(false);
  });

  it("give no cover: blast and shockwave pass over one, which stays", () => {
    const w = arena({ a: [1, 11], b: [6, 5], c: [8, 7] });
    setTile(w, 4, 5, CRATER);
    setTile(w, 5, 7, CRATER);
    setTile(w, 6, 7, "b");
    expect(crossCells(rd(w), 3, 5, 2)).toEqual(expect.arrayContaining([idx(4, 5), idx(5, 5)]));
    lay(w, 3, 5, { fuse: 1 });
    lay(w, 4, 7, { fuse: 1 });
    tick(w);
    expect(blasts(w).map((b) => b.data.right)).toEqual([2, 2]);
    expect(on(w, "b")).toBe(idx(7, 5)); // shoved
    expect(tileAt(rd(w), 6, 7)).toBe("."); // the brick behind the crater broke
    expect(holes(w)).toEqual([idx(4, 5), idx(5, 7)]);
    expect(bodies<PickupData>(w, "pickup").every((k) => k.data.cx === 6)).toBe(true);
    put(w, "c", 5, 5);
    tick(w);
    expect(pl(w, "c").data.dead).toBe(true);
  });

  it("ghosts drift over one but cannot bomb it, and bombs spill beside it", () => {
    const w = arena({ g: [5, 5], u: [9, 5], v: [9, 5], z: [1, 11] });
    setTile(w, 6, 5, CRATER);
    Object.assign(pl(w, "g").data, { dead: true, respawn: 40, revenge: 40 });
    tick(w, { g: right }, 7);
    expect(on(w, "g")).toBe(idx(6, 5));
    tick(w, { g: bomb });
    expect([bombs(w).length, pl(w, "g").data.revengeSeq]).toEqual([0, 0]);
    setTile(w, 9, 4, CRATER);
    lay(w, 9, 5, { owner: "z", rootOwner: "z", fuse: 1, range: 0 });
    tick(w);
    const spilt = bombs(w).filter((b) => b.data.type === SPILL_BOMB).map((b) => idx(b.data.cx, b.data.cy));
    expect(spilt).toEqual([idx(9, 5), idx(9, 6)]); // u's on their cell, v's below it: above is the crater
  });

  it("the marked tile is danger and nobody is placed on it, even when all else burns", () => {
    const w = arena({});
    only(w, [[5, 5, "."], [6, 5, "."], [7, 5, "."]]);
    mark(w, 5, 5, 15);
    expect([...dangerCells(w, rd(w))]).toEqual([idx(5, 5)]);
    for (let i = 0; i < 40; i++) expect(freeCell(w, rd(w))[0]).toBeGreaterThan(5);
    lay(w, 7, 5);
    for (let i = 0; i < 40; i++) expect(freeCell(w, rd(w))).toEqual([6, 5]);
    setTile(w, 5, 5, CRATER);
    mark(w, 0, 0, 0);
    rd(w).crater = -1;
    for (let i = 0; i < 40; i++) expect(freeCell(w, rd(w))).toEqual([6, 5]);
  });

  it("a bot leaves the marked tile in time and does not come back", () => {
    for (const [cx, cy] of [[5, 5], [7, 5], [5, 6], [9, 8], [8, 7]] as [number, number][]) {
      for (const fresh of [0, config.protectTicks]) {
        const w = arena({ bot: [cx, cy] });
        Object.assign(pl(w, "bot").data, { protect: fresh, home: idx(cx, cy) });
        mark(w, cx, cy, craterWarnTicks);
        let off = false;
        for (let t = 0; t < 60; t++) {
          tick(w, { bot: rules.bot!(w, "bot", 1) });
          if (on(w, "bot") !== idx(cx, cy)) off = true;
          else expect({ cx, cy, fresh, t, off }).toEqual({ cx, cy, fresh, t, off: false });
        }
        expect([off, pl(w, "bot").data.deaths, tileAt(rd(w), cx, cy)]).toEqual([true, 0, CRATER]);
      }
    }
  });

  it("a fresh bot's first step is not onto the marked tile", () => {
    for (let n = 0; n < 12; n++) {
      const w = arena({ bot: [5, 5] });
      Object.assign(pl(w, "bot").data, { protect: config.protectTicks, home: idx(5, 5) });
      mark(w, 6, 5, craterWarnTicks);
      expect(rules.bot!(w, "bot", n).dx).not.toBe(1);
    }
  });

  it("a fresh bot that is round the corner from its first cell does not cut that corner through a crater", () => {
    for (let n = 0; n < 24; n++) {
      const w = arena({ bot: [5, 4] });
      Object.assign(pl(w, "bot").data, { protect: config.protectTicks - 3, home: idx(5, 5) }); // it fled (5,5), whose neighbours are open
      setTile(w, 6, 4, CRATER);
      setTile(w, 4, 4, CRATER);
      for (let t = 0; t < 10; t++) {
        tick(w, { bot: rules.bot!(w, "bot", n) });
        expect({ n, t, tile: rd(w).tiles[on(w, "bot")] }).toEqual({ n, t, tile: "." });
      }
    }
  });

  it("a crater is no target for a bot, what lies behind it is", () => {
    const presses = (brick: boolean): boolean => {
      const w = arena({ bot: [5, 5] });
      setTile(w, 6, 5, CRATER);
      if (brick) setTile(w, 7, 5, "b");
      for (let t = 0; t < 7; t++) {
        w.tick = 700 + t;
        if (rules.bot!(w, "bot", 0).action) return true;
      }
      return false;
    };
    expect([presses(false), presses(true)]).toEqual([false, true]);
  });

  it("in full bot rounds nothing ever lies on one, only a shove or a running recharge brings a bot in, none presses in there but to shove or to blow its bomb, the land holds, and bots keep moving without jitter", () => {
    let alive = 0, back = 0, moving = 0;
    for (const seed of [1, 2, 3, 5]) {
      const w = createWorld(seed);
      rules.init!(w);
      const ids = Array.from({ length: 8 }, (_, i) => `bot:${i + 1}`);
      for (const id of ids) joinPlayer(w, rules, id, id);
      const last = new Map<string, [number, number]>();
      let before = new Map<string, number>();
      while (rd(w).phase === "play") {
        const n = holes(w).length;
        const inputs: Record<string, Input> = {};
        ids.forEach((id, i) => { inputs[id] = rules.bot!(w, id, i + 1); });
        const out = new Set(bombs(w).map((b) => b.data.owner));
        const pressed: string[] = [];
        for (const id of ids) if (!pl(w, id).data.dead && tileAt(rd(w), cellOf(pl(w, id).x), cellOf(pl(w, id).y)) === CRATER && inputs[id].action) pressed.push(id);
        const recharging = new Set(ids.filter((id) => pl(w, id).data.extraIn > 0));
        const swapped = rd(w).swapped;
        runTick(w, rules, inputs);
        if (rd(w).phase !== "play") break; // the end of the round wipes the marks of who was shoved
        for (const id of pressed) if (!out.has(id)) expect(pl(w, id).data.shoveCd).toBe(config.shoulderCooldownTicks);
        const now = holes(w);
        if (!now.length) continue;
        if (now.length > n) expect({ seed, pieces: pieces(rd(w).tiles) }).toEqual({ seed, pieces: 1 });
        const cells = new Map(ids.map((id) => [id, on(w, id)]));
        const things = [...bodies<BombData>(w, "bomb"), ...bodies<PickupData>(w, "pickup")].map((e) => idx(e.data.cx, e.data.cy));
        for (const id of ids) {
          const p = pl(w, id);
          if (p.data.dead) { last.delete(id); continue; }
          // Fresh in a crater without a recharge to shorten: thrown there this tick, by a shockwave or out of a crater just sealed, or traded places with whoever was in it.
          const swap = rd(w).swapped !== swapped ? rd(w).swapped : null;
          const traded = swap?.by === id || swap?.leader === id;
          if (!traded && now.includes(on(w, id)) && before.get(id) !== on(w, id) && !recharging.has(id)) expect(p.data.shoved).toBeGreaterThanOrEqual(SHOVE_TICKS - 1);
          const [vx, vy] = last.get(id) ?? [0, 0];
          alive++;
          if (p.vx || p.vy) moving++;
          if (vx * p.vx < 0 || vy * p.vy < 0) back++;
          last.set(id, [p.vx, p.vy]);
        }
        before = cells;
        expect(things.filter((i) => now.includes(i))).toEqual([]);
      }
    }
    expect(back / alive).toBeLessThan(0.03);
    expect(moving / alive).toBeGreaterThan(0.3);
  });
});

describe("sealed craters", () => {
  const { sealTicks, sealedTicks, sealRefundTicks }: Record<string, number> = config;
  const on = (w: World, id: string) => [cellOf(pl(w, id).x), cellOf(pl(w, id).y)];
  const seal = (w: World, id = "a") => pl(w, id).data.seal;
  const slot = (w: World, id = "a") => [pl(w, id).data.bombs, pl(w, id).data.extraIn];
  const lay = (w: World, cx: number, cy: number, data: Partial<BombData> = {}) => spawn<BombData>(w, {
    kind: "bomb", x: centre(cx), y: centre(cy), r: 15,
    data: { owner: "z", rootOwner: "z", fuse: 45, fuseMax: 45, range: 2, type: "normal", cx, cy, ...data },
  });
  /** A one-cell fire. */
  const burn = (w: World, cx: number, cy: number, ticksLeft: number) => spawn<BlastData>(w, {
    kind: "blast", x: centre(cx), y: centre(cy), r: 1, data: { owner: "z", ticksLeft, cx, cy, up: 0, down: 0, left: 0, right: 0 },
  });

  /** Players in a crater at (5,5), which has four open neighbours. */
  function pit(ids: string[] = ["a"]): World {
    const w = arena(Object.fromEntries(ids.map((id) => [id, [5, 5]])));
    setTile(w, 5, 5, CRATER);
    return w;
  }

  it("a stay of exactly 15 ticks seals one, 14 do not; the player ends on the centre of a free cell beside it", () => {
    expect([sealTicks, sealedTicks, sealRefundTicks]).toEqual([15, 150, 75]);
    const w = pit();
    pl(w, "a").x += 7;
    for (let t = 1; t < sealTicks; t++) {
      tick(w);
      expect([seal(w), tileAt(rd(w), 5, 5), rd(w).pillars]).toEqual([t, CRATER, []]);
    }
    tick(w);
    expect([tileAt(rd(w), 5, 5), rd(w).pillars]).toEqual([PILLAR, [{ i: idx(5, 5), left: sealedTicks }]]);
    expect([pl(w, "a").x, pl(w, "a").y]).toEqual([centre(5), centre(4)]); // facing down, so they came from above
    expect(pl(w, "a").data).toMatchObject({ dead: false, seal: 0, shoved: SHOVE_TICKS });
    tick(w, {}, 30);
    expect([on(w, "a"), seal(w)]).toEqual([[5, 4], 0]);
  });

  it("leaving starts the count anew, also straight into the next crater", () => {
    const w = arena({ a: [5, 5], b: [9, 9] });
    setTile(w, 6, 5, CRATER);
    setTile(w, 7, 5, CRATER);
    tick(w, { a: right }, 3);
    expect(seal(w)).toBe(0);
    tick(w, { a: right }); // the first tick inside counts
    expect([on(w, "a"), seal(w)]).toEqual([[6, 5], 1]);
    tick(w, { a: right }, 7);
    expect([on(w, "a"), seal(w)]).toEqual([[6, 5], 8]);
    tick(w, { a: right });
    expect([on(w, "a"), seal(w)]).toEqual([[7, 5], 1]);
    tick(w, { a: right }, 8);
    expect([on(w, "a"), seal(w)]).toEqual([[8, 5], 0]);
    tick(w, { a: { dx: -1, dy: 0, action: false } });
    expect([on(w, "a"), seal(w), rd(w).pillars]).toEqual([[7, 5], 1, []]);
  });

  it("puts the player on a safe cell before an endangered one, floor before crater, and back to the side they entered by", () => {
    const end = (prepare: (w: World) => void) => {
      const w = pit();
      Object.assign(pl(w, "a").data, { fx: 1, fy: 0 }); // came from (4,5)
      prepare(w);
      tick(w, {}, sealTicks);
      expect(tileAt(rd(w), 5, 5)).toBe(PILLAR);
      return on(w, "a");
    };
    const danger = (w: World, cx: number, cy: number) => lay(w, cx, cy, { range: 0, type: SPILL_BOMB, fuse: 1e6 });
    expect(end(() => {})).toEqual([4, 5]);
    expect(end((w) => setTile(w, 4, 5, "b"))).toEqual([5, 4]);
    expect(end((w) => { danger(w, 4, 5); })).toEqual([5, 4]); // a bomb lies there
    expect(end((w) => { burn(w, 4, 5, 100); })).toEqual([5, 4]);
    expect(end((w) => setTile(w, 4, 5, CRATER))).toEqual([5, 4]); // floor first
    // Only the way back is floor, but it is in the reach of a bomb: the crater is safe.
    const reach = (w: World) => { lay(w, 3, 5, { range: 1, fuse: 1e6 }); setTile(w, 5, 4, "b"); setTile(w, 5, 6, "b"); };
    expect(end((w) => { reach(w); setTile(w, 6, 5, CRATER); })).toEqual([6, 5]);
    expect(end((w) => { reach(w); setTile(w, 6, 5, "b"); })).toEqual([4, 5]); // endangered is better than nothing
  });

  it("waits while no neighbour is free, and seals as soon as one is", () => {
    const frees: Record<string, [(w: World) => void, (w: World) => void]> = {
      brick: [(w) => setTile(w, 7, 3, "b"), (w) => setTile(w, 7, 3, ".")],
      bomb: [(w) => { lay(w, 7, 3, { fuse: 1e6 }); }, (w) => { for (const b of bombs(w)) if (b.data.cx === 7) delete w.entities[b.id]; }],
      fire: [(w) => { burn(w, 7, 3, 1e6); }, (w) => { blasts(w)[0].data.ticksLeft = 1; }],
    };
    for (const [name, [close, open]] of Object.entries(frees)) {
      const w = arena({ a: [6, 3] });
      setTile(w, 6, 3, CRATER);
      setTile(w, 5, 3, WATER);
      close(w);
      tick(w, {}, sealTicks + 10);
      expect({ name, seal: seal(w), at: on(w, "a"), tile: tileAt(rd(w), 6, 3) }).toEqual({ name, seal: sealTicks, at: [6, 3], tile: CRATER });
      open(w);
      tick(w);
      expect({ name, seal: seal(w), at: on(w, "a"), tile: tileAt(rd(w), 6, 3) }).toEqual({ name, seal: 0, at: [7, 3], tile: PILLAR });
    }
  });

  it("knocked out in the last tick, a player seals nothing and spills nothing", () => {
    const w = pit();
    tick(w, {}, sealTicks - 1);
    burn(w, 5, 5, 5);
    tick(w);
    expect(pl(w, "a").data).toMatchObject({ dead: true, seal: 0, bombs: 1 });
    expect([tileAt(rd(w), 5, 5), rd(w).pillars, bombs(w)]).toEqual([CRATER, [], []]);
    tick(w, {}, 20); // nor does the ghost
    expect([seal(w), tileAt(rd(w), 5, 5)]).toEqual([0, CRATER]);
  });

  it("no bomb is dropped inside an open one, and no charge starts", () => {
    const w = pit();
    tick(w, { a: bomb }, 5);
    expect([bombs(w), pl(w, "a").data.charge, slot(w)]).toEqual([[], 0, [1, 0]]);
    put(w, "a", 9, 9);
    tick(w);
    tick(w, { a: bomb });
    expect(bombs(w).length).toBe(1);
  });

  it("a pillar stops walkers, shoves, arms, shockwaves and the chain reaction; a crater does not", () => {
    for (const ch of [CRATER, PILLAR]) {
      const stops = ch === PILLAR;
      const w = arena({ a: [5, 9], b: [7, 5], c: [9, 7], z: [1, 11] });
      setTile(w, 6, 5, ch);
      lay(w, 4, 5, { fuse: 1, range: 4 });
      const behind = lay(w, 8, 5, { fuse: 1e6 });
      tick(w);
      expect({ ch, arm: blasts(w)[0].data.right }).toEqual({ ch, arm: stops ? 1 : 4 });
      expect({ ch, dead: pl(w, "b").data.dead, chained: !w.entities[behind.id] }).toEqual({ ch, dead: !stops, chained: !stops });
      expect(tileAt(rd(w), 6, 5)).toBe(ch);
      expect(crossCells(rd(w), 4, 5, 2).includes(idx(6, 5))).toBe(!stops);

      const s = arena({ a: [5, 9], c: [9, 7], d: [9, 9], z: [1, 11] });
      setTile(s, 6, 9, ch);
      tick(s, { a: right }, 8);
      expect({ ch, a: on(s, "a") }).toEqual({ ch, a: stops ? [5, 9] : [6, 9] });
      setTile(s, 10, 7, ch); // behind c
      setTile(s, 8, 9, ch); // at the tip of the arm that would shove d
      lay(s, 6, 7, { fuse: 1 });
      lay(s, 7, 9, { fuse: 1, range: 1 });
      tick(s);
      expect({ ch, c: on(s, "c"), d: on(s, "d") }).toEqual({ ch, c: stops ? [9, 7] : [10, 7], d: stops ? [9, 9] : [10, 9] });
    }
  });

  it("breaking none: a blast at a pillar shortens no recharge", () => {
    const w = arena({ a: [1, 11] });
    setTile(w, 6, 5, PILLAR);
    lay(w, 5, 5, { owner: "a", rootOwner: "a", fuse: 1 });
    tick(w);
    expect([slot(w), tileAt(rd(w), 6, 5)]).toEqual([[0, config.extraBombTicks], PILLAR]);
  });

  it("nobody is placed on a pillar, no revenge bomb lands on one, and it counts as lost land for the next crater", () => {
    const w = arena({});
    rd(w).tiles = "#".repeat(config.cols * config.rows);
    setTile(w, 5, 5, PILLAR);
    setTile(w, 6, 5, ".");
    for (let i = 0; i < 20; i++) expect(freeCell(w, rd(w))).toEqual([6, 5]);
    // (6,5) and (6,7) touch only through (6,6) or the pillar: were that land, (6,6) could fall in.
    for (const [cx, cy, ch] of [[6, 6, "."], [6, 7, "."], [5, 6, PILLAR], [5, 7, PILLAR]] as [number, number, string][]) setTile(w, cx, cy, ch);
    for (let i = 0; i < 20; i++) {
      Object.assign(rd(w), { craterIn: config.craterWarnTicks + 1, speedIn: 1e9 });
      tick(w);
      expect([idx(6, 5), idx(6, 7)]).toContain(rd(w).crater);
    }
    const g = arena({ g: [5, 5] });
    setTile(g, 5, 5, PILLAR);
    Object.assign(pl(g, "g").data, { dead: true, respawn: 40, revenge: 40 });
    tick(g, { g: bomb });
    expect(bombs(g)).toEqual([]);
  });

  it("stops blasts for exactly 150 ticks, then it is a crater that can be sealed again", () => {
    for (const [after, arm] of [[1, 0], [sealedTicks, 0], [sealedTicks + 1, 2]]) {
      const w = pit();
      tick(w, {}, sealTicks);
      put(w, "a", 11, 11);
      lay(w, 4, 5, { fuse: after });
      tick(w, {}, after - 1);
      expect({ after, tile: tileAt(rd(w), 5, 5) }).toEqual({ after, tile: after > sealedTicks ? CRATER : PILLAR });
      tick(w);
      expect({ after, arm: blasts(w)[0].data.right }).toEqual({ after, arm });
      if (after < sealedTicks) continue;
      expect([tileAt(rd(w), 5, 5), rd(w).pillars]).toEqual([CRATER, []]);
      tick(w, {}, config.blastTicks);
      put(w, "a", 5, 5);
      tick(w, {}, sealTicks + 1);
      expect(rd(w).pillars.length).toBe(1);
    }
  });

  it("takes 75 ticks off a running recharge: today's 4 s are done at once, a longer one drops by exactly that", () => {
    const refund = (data: Partial<PlayerData>, prepare: (w: World) => void = () => {}) => {
      const w = pit();
      Object.assign(pl(w, "a").data, data);
      prepare(w);
      tick(w, {}, sealTicks);
      expect(tileAt(rd(w), 5, 5)).toBe(PILLAR);
      return w;
    };
    const full = refund({ bombs: 0, extraIn: config.extraBombTicks, walkCut: 3, steps: 1, walked: 5 });
    expect(pl(full, "a").data).toMatchObject({ bombs: 1, extraIn: 0, saved: 0, walkCut: 0, steps: 0, walked: 0 }); // the rest of the 75 is lost
    expect(slot(refund({ bombs: 0, extraIn: 120 }))).toEqual([0, 120 - sealTicks - sealRefundTicks]);
    expect(slot(refund({}))).toEqual([1, 0]);
    const out = refund({}, (w) => { lay(w, 11, 11, { owner: "a", rootOwner: "a" }); });
    expect(slot(out)).toEqual([1, 0]);
    tick(out, { a: bomb }); // the one bomb is still out
    expect(bombs(out).length).toBe(1);
  });

  it("two in one crater: both are put out, only who completed it is paid, the first of them on a tie", () => {
    for (const [ahead, paid] of [["", "a"], ["b", "b"], ["a", "a"]]) {
      const w = pit(["a", "b"]);
      for (const id of ["a", "b"]) Object.assign(pl(w, id).data, { bombs: 0, extraIn: 120 });
      Object.assign(pl(w, "b").data, { fx: -1, fy: 0 });
      if (ahead) pl(w, ahead).data.seal = 1;
      const n = ahead ? sealTicks - 1 : sealTicks;
      tick(w, {}, n);
      expect(["a", "b"].map((id) => on(w, id))).toEqual([[5, 4], [6, 5]]);
      for (const id of ["a", "b"]) expect({ ahead, id, left: pl(w, id).data.extraIn, seal: seal(w, id) }).toEqual({ ahead, id, left: 120 - n - (id === paid ? sealRefundTicks : 0), seal: 0 });
      expect(rd(w).pillars.length).toBe(1);
    }
  });

  it("the sea takes a pillar for good", () => {
    const w = arena({ a: [1, 5] });
    setTile(w, 1, 5, CRATER);
    tick(w, {}, sealTicks);
    expect(tileAt(rd(w), 1, 5)).toBe(PILLAR);
    rd(w).sinkIn = 1;
    tick(w);
    expect([tileAt(rd(w), 1, 5), rd(w).pillars]).toEqual([WATER, []]);
    tick(w, {}, sealedTicks + 5);
    expect(tileAt(rd(w), 1, 5)).toBe(WATER);
  });

  it("stands still in the results; a new round starts clean", () => {
    const w = arena({ a: [5, 5], b: [9, 5] });
    setTile(w, 5, 5, CRATER);
    setTile(w, 9, 5, CRATER);
    pl(w, "a").data.seal = 5;
    rd(w).ticksLeft = 12;
    tick(w, {}, 11);
    expect([seal(w), seal(w, "b")]).toEqual([0, 11]);
    tick(w);
    const [before] = rd(w).pillars;
    expect([rd(w).phase, seal(w, "b"), before.left]).toEqual(["results", 0, sealedTicks - 2]);
    tick(w, {}, 20);
    expect([seal(w, "b"), rd(w).pillars]).toEqual([0, [{ i: idx(5, 5), left: sealedTicks - 2 }]]);
    tick(w, {}, config.resultsSeconds * config.tickHz - 20);
    expect([rd(w).phase, rd(w).pillars, rd(w).tiles.includes(PILLAR), rd(w).tiles.includes(CRATER)]).toEqual(["play", [], false, false]);
  });

  describe("bots", () => {
    const step = (w: World): Input => { const input = rules.bot!(w, "bot", 1); tick(w, { bot: input }); return input; };
    /** A bot at (5,5), and a crater three steps to its right. */
    function near(data: Partial<PlayerData>): World {
      const w = arena({ bot: [5, 5], far: [13, 11] });
      setTile(w, 8, 5, CRATER);
      rd(w).speedIn = 1e9;
      Object.assign(pl(w, "bot").data, { home: -1, ...data }); // no spawn cell to keep off
      return w;
    }

    it("one whose recharge runs walks to a crater three steps away and seals it, then carries on", () => {
      const w = near({ bombs: 0, extraIn: 200 });
      let t = 0;
      while (!rd(w).pillars.length && t < 60) { step(w); t++; }
      expect([tileAt(rd(w), 8, 5), t]).toEqual([PILLAR, 20 + sealTicks - 1]); // straight there: inside after 20 ticks, and that one counts
      expect(pl(w, "bot").data.extraIn).toBe(200 - t - sealRefundTicks - pl(w, "bot").data.walkCut);
      const cells = new Set<string>();
      for (let k = 0; k < 40; k++) { step(w); cells.add(String(on(w, "bot"))); }
      expect(cells.size).toBeGreaterThan(3);
    });

    it("stays in there when the recharge ends meanwhile", () => {
      const w = near({ bombs: 0, extraIn: 30 });
      for (let t = 0; t < 45 && !rd(w).pillars.length; t++) step(w);
      expect(tileAt(rd(w), 8, 5)).toBe(PILLAR);
      expect(slot(w, "bot")).toEqual([1, 0]);
    });

    it("does not go there with a full slot, when it is too far, taken, in danger, or only behind another crater", () => {
      const visits = (prepare: (w: World) => void, data: Partial<PlayerData> = { bombs: 0, extraIn: 1000 }) => {
        const w = near(data);
        for (const x of [4, 5, 6, 7]) for (const y of [4, 6]) setTile(w, x, y, "#"); // a corridor
        prepare(w);
        let inside = false;
        for (let t = 0; t < 80; t++) { step(w); if (tileAt(rd(w), ...(on(w, "bot") as [number, number])) === CRATER) inside = true; }
        return inside;
      };
      expect(visits(() => {})).toBe(true);
      expect(visits(() => {}, {})).toBe(false);
      expect(visits((w) => { setTile(w, 8, 5, "."); setTile(w, 11, 5, CRATER); setTile(w, 4, 5, "#"); put(w, "bot", 1, 5); })).toBe(false);
      expect(visits((w) => { put(w, "far", 8, 5); pl(w, "far").data.seal = -1e6; })).toBe(false);
      expect(visits((w) => { lay(w, 10, 5, { fuse: 1e6 }); })).toBe(false);
      const w = near({ bombs: 0, extraIn: 1000 });
      setTile(w, 7, 5, CRATER);
      step(w);
      while (rd(w).pillars.length === 0) step(w);
      expect(rd(w).pillars[0].i).toBe(idx(7, 5)); // the nearer one, not the one behind it
    });

    it("one in a crater never presses, whatever is in reach, and seals it", () => {
      for (let n = 0; n < 7; n++) {
        const w = arena({ bot: [5, 5] });
        w.tick = n;
        setTile(w, 5, 5, CRATER);
        setTile(w, 6, 5, "b");
        for (let t = 0; t < sealTicks; t++) expect({ n, t, action: step(w).action }).toEqual({ n, t, action: false });
        expect(tileAt(rd(w), 5, 5)).toBe(PILLAR);
      }
    });

    it("one in a crater leaves it when a bomb's cross covers it", () => {
      const w = arena({ bot: [5, 5] });
      setTile(w, 5, 5, CRATER);
      for (let t = 0; t < 5; t++) step(w);
      expect(on(w, "bot")).toEqual([5, 5]);
      lay(w, 5, 7, { fuse: 30 });
      for (let t = 0; t < 31; t++) step(w);
      expect([pl(w, "bot").data.dead, tileAt(rd(w), 5, 5), blasts(w).length]).toEqual([false, CRATER, 1]);
    });

    it("late in a round pillars do appear", () => {
      let seals = 0;
      for (const seed of [1, 2, 3, 4]) {
        const w = createWorld(seed);
        rules.init!(w);
        const ids = Array.from({ length: 12 }, (_, i) => `bot:${i + 1}`);
        for (let ring = 0; ring < config.sinkMaxRings; ring++) { rd(w).sinkIn = 1; tick(w); }
        for (const id of ids) joinPlayer(w, rules, id, id);
        Object.assign(rd(w), { ticksLeft: 90 * config.tickHz, craterIn: config.craterWarnTicks + 1 });
        while (rd(w).phase === "play") {
          runTick(w, rules, Object.fromEntries(ids.map((id, i) => [id, rules.bot!(w, id, i + 1)])));
          seals += rd(w).pillars.filter((s) => s.left === sealedTicks).length;
        }
      }
      expect(seals).toBeGreaterThanOrEqual(4);
    });
  });

  it("is deterministic and uses no random number", () => {
    const run = (prepare: (w: World) => void) => { const w = pit(["a", "b"]); prepare(w); tick(w, {}, 30); return w; };
    expect(JSON.stringify(run(() => {}))).toBe(JSON.stringify(run(() => {})));
    expect(run(() => {}).rng).toBe(run((w) => setTile(w, 5, 5, ".")).rng);
  });
});

describe("knocked pillars", () => {
  type Cell = [number, number];
  const lay = (w: World, cx: number, cy: number, data: Partial<BombData> = {}) => spawn<BombData>(w, {
    kind: "bomb", x: centre(cx), y: centre(cy), r: 15,
    data: { owner: "a", rootOwner: "a", fuse: 1, fuseMax: 45, range: 1, type: "normal", cx, cy, ...data },
  });
  const item = (w: World, cx: number, cy: number) => spawn<PickupData>(w, { kind: "pickup", x: centre(cx), y: centre(cy), r: 12, data: { type: SPEED_PICKUP, cx, cy } });
  const row = (w: World, cy: number, from: number, to: number) => rd(w).tiles.slice(idx(from, cy), idx(to, cy) + 1);
  const cracked = (w: World) => rd(w).cracked;
  const knocks = (w: World) => rd(w).knocks;
  const data = (w: World, id: string) => pl(w, id).data;
  const spills = (w: World) => bombs(w).filter((b) => b.data.type === SPILL_BOMB).map((b) => [b.data.cx, b.data.cy, b.data.rootOwner]);

  /** Nothing but walls, the reactor and the players: a far away at (1,11), others where given. The pillar at `at` is cracked. */
  function yard(players: Record<string, Cell> = {}, at: Cell | null = [4, 4]): World {
    const w = arena({ a: [1, 11], ...players });
    noSink(w);
    noCraters(w);
    noPotato(w);
    noSwap(w);
    rd(w).speedIn = 1e9;
    setTile(w, 2, 4, "."); // so that strike() hits one pillar only
    if (at) rd(w).cracked = [idx(...at)];
    return w;
  }

  /** A blast of a's from (3,4) hits the pillar at (4,4) from the left. */
  function strike(w: World): World {
    lay(w, 3, 4);
    tick(w);
    return w;
  }

  it("the first blast is blocked and cracks it, the next one knocks it 2 cells on: a crater behind, a whole pillar there", () => {
    expect([config.pillarBlocks, config.pillarKnockCells, config.pillarKnockTicks]).toEqual([1, 2, 8]);
    const w = yard({}, null);
    const tiles = rd(w).tiles;
    strike(w);
    expect([rd(w).tiles, cracked(w), knocks(w), blasts(w)[0].data.right]).toEqual([tiles, [idx(4, 4)], [], 0]);
    tick(w, {}, 60);
    expect([rd(w).tiles, cracked(w)]).toEqual([tiles, [idx(4, 4)]]); // one blast is one hit, and the crack stays
    strike(w);
    expect(blasts(w)[0].data.right).toBe(0); // that arm stops there too
    expect([row(w, 4, 4, 6), cracked(w)]).toEqual([`${CRATER}.#`, []]);
    for (let left = config.pillarKnockTicks; left > 0; left--) {
      expect(knocks(w)).toEqual([{ from: idx(4, 4), to: idx(6, 4), left, by: "a", hit: [] }]);
      tick(w);
    }
    expect(knocks(w)).toEqual([]);
    lay(w, 5, 4);
    tick(w);
    expect([row(w, 4, 4, 6), cracked(w)]).toEqual([`${CRATER}.#`, [idx(6, 4)]]); // whole: it blocks again
  });

  it("goes the way the arm goes, in all four directions", () => {
    for (const [dx, dy] of DIRS) {
      const w = yard();
      lay(w, 4 - dx, 4 - dy);
      tick(w);
      expect(knocks(w)).toMatchObject([{ from: idx(4, 4), to: idx(4 + 2 * dx, 4 + 2 * dy) }]);
      expect([tileAt(rd(w), 4, 4), tileAt(rd(w), 4 + dx, 4 + dy), tileAt(rd(w), 4 + 2 * dx, 4 + 2 * dy)]).toEqual([CRATER, ".", "#"]);
    }
  });

  it("only arms that reach its cell count, and a revenge bomb has none; other bombs count like normal ones", () => {
    const hit = (cx: number, over: Partial<BombData>) => {
      const w = yard({}, null);
      setTile(w, 5, 9, "#");
      lay(w, cx, 9, over);
      tick(w);
      return cracked(w).includes(idx(5, 9));
    };
    expect(hit(3, { range: 1 })).toBe(false);
    expect(hit(3, { range: 2 })).toBe(true);
    expect(hit(4, { type: REVENGE_BOMB, range: 0 })).toBe(false);
    for (const type of [HEAVY_BOMB, SPILL_BOMB, POTATO_BOMB]) expect(hit(4, { type })).toBe(true);
    const w = yard({}, null);
    setTile(w, 9, 6, "#");
    lay(w, 7, 5); // sets off the reactor
    tick(w);
    expect(cracked(w)).toContain(idx(9, 6));
  });

  it("the border wall neither cracks nor moves, and stops a pillar after 1 cell or at once", () => {
    const w = yard({}, null);
    const tiles = rd(w).tiles;
    for (let i = 0; i < 3; i++) {
      lay(w, 1, 1);
      tick(w, {}, 10);
    }
    expect([rd(w).tiles, cracked(w)]).toEqual([tiles, []]);
    setTile(w, 2, 4, "#");
    rd(w).cracked = [idx(2, 4)];
    lay(w, 3, 4);
    tick(w, {}, 10);
    expect([row(w, 4, 0, 2), cracked(w)]).toEqual([`##${CRATER}`, [idx(4, 4)]]);
    rd(w).cracked = [idx(1, 4)];
    setTile(w, 2, 4, ".");
    lay(w, 2, 4);
    tick(w);
    expect([row(w, 4, 0, 2), knocks(w)]).toEqual(["##.", []]);
    expect(cracked(w)).toContain(idx(1, 4)); // no room: it stays, cracked
  });

  it("stops before a bomb, a warp tile, the centre cell and a protected player; without room it stays cracked", () => {
    const ways: Record<string, (w: World, cx: number) => void> = {
      bomb: (w, cx) => { lay(w, cx, 4, { fuse: 40 }); },
      warp: (w, cx) => { rd(w).warps = [idx(cx, 4), idx(14 - cx, 8)]; },
      protected: (w, cx) => { put(w, "v", cx, 4); data(w, "v").protect = 20; },
    };
    for (const [way, block] of Object.entries(ways)) for (const cx of [5, 6]) {
      const w = yard({ v: [13, 11] });
      setTile(w, 6, 4, ".");
      block(w, cx);
      strike(w);
      expect({ way, cx, row: row(w, 4, 4, 6), cracked: cracked(w), dead: data(w, "v").dead })
        .toEqual({ way, cx, row: cx === 5 ? "#.." : `${CRATER}#.`, cracked: cx === 5 ? [idx(4, 4)] : [], dead: false });
    }
    const w = yard({}, [5, 6]);
    delete w.entities[REACTOR_ID];
    rd(w).reactorIn = 1e9;
    setTile(w, 5, 6, "#");
    setTile(w, 4, 6, ".");
    lay(w, 4, 6);
    tick(w);
    expect(row(w, 6, 5, 7)).toBe(`${CRATER}#.`); // nothing lies on the centre cell, and still
  });

  it("smashes bricks without drop or crate credit, other pillars and items on its way", () => {
    for (let i = 0; i < 20; i++) {
      const w = yard();
      w.rng += i * 7919;
      Object.assign(data(w, "a"), { bombs: 0, extraIn: 40 });
      setTile(w, 5, 4, "b");
      const rng = w.rng;
      lay(w, 3, 4, { owner: "z" });
      tick(w);
      expect([row(w, 4, 4, 6), bodies(w, "pickup").length, data(w, "a").extraIn, w.rng]).toEqual([`${CRATER}.#`, 0, 39, rng]);
    }
    const w = yard({}, [4, 5]);
    for (const cx of [4, 5]) setTile(w, cx, 5, "#");
    rd(w).cracked.push(idx(5, 5));
    item(w, 6, 5);
    const kept = item(w, 7, 5);
    lay(w, 3, 5);
    tick(w);
    expect([row(w, 5, 4, 7), cracked(w)]).toEqual([`${CRATER}.#.`, []]);
    expect(bodies(w, "pickup").map((k) => k.id)).toEqual([kept.id]);
  });

  it("a sealed crater is knocked away like any pillar and never opens again where it lands; one it smashes is an open crater, one it lands on is gone", () => {
    const w = yard({}, [5, 5]);
    setTile(w, 5, 5, PILLAR);
    rd(w).pillars = [{ i: idx(5, 5), left: 10 }];
    lay(w, 4, 5);
    tick(w);
    expect([row(w, 5, 5, 7), rd(w).pillars]).toEqual([`${CRATER}.#`, []]);
    tick(w, {}, config.sealedTicks);
    expect(row(w, 5, 5, 7)).toBe(`${CRATER}.#`);

    const over = yard();
    setTile(over, 5, 4, PILLAR);
    setTile(over, 6, 4, PILLAR);
    rd(over).pillars = [{ i: idx(5, 4), left: 50 }, { i: idx(6, 4), left: 50 }];
    strike(over);
    expect([row(over, 4, 4, 6), rd(over).pillars]).toEqual([`${CRATER}${CRATER}#`, []]);
    tick(over, {}, 60);
    expect(row(over, 4, 4, 6)).toBe(`${CRATER}${CRATER}#`);
  });

  it("a sealed crater cracks too, and is whole when it is sealed again", () => {
    const w = yard({ s: [13, 11] }, null);
    setTile(w, 5, 5, PILLAR);
    rd(w).pillars = [{ i: idx(5, 5), left: 12 }];
    lay(w, 4, 5);
    tick(w);
    expect(cracked(w)).toContain(idx(5, 5));
    tick(w, {}, 11);
    expect([tileAt(rd(w), 5, 5), cracked(w).includes(idx(5, 5))]).toEqual([CRATER, false]);
    put(w, "s", 5, 5);
    tick(w, {}, config.sealTicks);
    expect([tileAt(rd(w), 5, 5), cracked(w).includes(idx(5, 5))]).toEqual([PILLAR, false]);
  });

  it("the sea swallows it, and a sunk pillar's crack is forgotten", () => {
    const w = yard({ v: [2, 4] }, [3, 4]);
    rd(w).tiles = [...rd(w).tiles].map((t, i) => (ringOf(i % config.cols, Math.floor(i / config.cols)) <= 1 ? WATER : t)).join("");
    rd(w).sunk = 1;
    put(w, "a", 11, 9);
    setTile(w, 3, 4, "#");
    setTile(w, 2, 4, ".");
    setTile(w, 4, 4, ".");
    lay(w, 4, 4);
    tick(w);
    expect(row(w, 4, 0, 3)).toBe(`${WATER}${WATER}.${CRATER}`);
    expect(knocks(w)).toMatchObject([{ from: idx(3, 4), to: idx(1, 4), hit: ["v"] }]);
    expect(data(w, "v")).toMatchObject({ dead: true, drowned: false });
    rd(w).cracked = [idx(2, 2), idx(4, 6)];
    rd(w).sinkIn = 1;
    tick(w);
    expect(cracked(w)).toEqual([idx(4, 6)]);
  });

  it("several hits in one tick: the first cracks, the second knocks, and any more are ignored", () => {
    const w = yard({}, null);
    lay(w, 3, 4);
    lay(w, 4, 3);
    lay(w, 5, 4);
    tick(w);
    expect(knocks(w)).toMatchObject([{ from: idx(4, 4), to: idx(4, 6) }]);
    expect([tileAt(rd(w), 4, 4), tileAt(rd(w), 4, 5), tileAt(rd(w), 4, 6)]).toEqual([CRATER, ".", "#"]);
    expect(cracked(w)).toEqual([idx(4, 2), idx(6, 4)]); // from the other arms of (4,3) and (5,4)

    const landed = yard(); // the pillar that was hit at (6,4) is smashed by the one that lands there, which nobody hit
    lay(landed, 3, 4);
    lay(landed, 6, 3);
    tick(landed);
    expect([row(landed, 4, 4, 6), cracked(landed)]).toEqual([`${CRATER}.#`, [idx(6, 2)]]); // (6,3)'s other arm
  });

  describe("crushes", () => {
    it("everybody on its way for the bomber, shield or not; their bombs land beside the pillar", () => {
      const w = yard({ v: [5, 4], u: [6, 4], n: [7, 4] });
      setTile(w, 6, 4, ".");
      delete w.entities[REACTOR_ID];
      rd(w).reactorIn = 1e9;
      for (const id of ["v", "u"]) data(w, id).shield = true;
      strike(w);
      expect(["v", "u", "n"].map((id) => data(w, id).dead)).toEqual([true, true, false]);
      for (const id of ["v", "u"]) expect(data(w, id)).toMatchObject({ killer: "a", hitBy: "a", drowned: false, shield: false, shieldSeq: 0, deaths: 1 });
      expect(tally(w, "a")).toEqual([0, 0, 2]);
      expect(knocks(w)[0].hit.sort()).toEqual(["u", "v"]);
      expect(spills(w).sort()).toEqual([[5, 4, "a"], [6, 3, "a"]]);
      expect(tileAt(rd(w), 6, 4)).toBe("#");
    });

    it("for whoever started the chain reaction, even if a rival has just shoved the victim", () => {
      const w = yard({ v: [5, 4], c: [13, 11], s: [13, 1] });
      Object.assign(data(w, "v"), { shovedBy: "s", shovedIn: 10 });
      lay(w, 3, 4, { owner: "c", rootOwner: "c", fuse: 40 });
      lay(w, 3, 3);
      tick(w);
      expect([data(w, "v").killer, knocks(w)[0].by]).toEqual(["a", "a"]);
      expect(["a", "c", "s"].map((id) => data(w, id).pend)).toEqual([1, 0, 0]);
    });

    it("the bomber too, and then nobody scores, as with a blast that counts for nobody", () => {
      for (const owner of ["a", ""]) {
        const w = yard({ c: [13, 11] });
        put(w, "a", 5, 4);
        lay(w, 3, 4, { owner, rootOwner: owner });
        tick(w);
        expect(data(w, "a")).toMatchObject({ dead: true, killer: "", hitBy: "", pend: 0 });
        expect([data(w, "c").pend, knocks(w)[0]]).toMatchObject([0, { by: owner, hit: ["a"] }]);
      }
    });

    it("no ghosts and nobody in transit; whoever is in a crater spills nothing", () => {
      const w = yard({ g: [5, 4], t: [5, 4] });
      Object.assign(data(w, "g"), { dead: true, respawn: 40 });
      data(w, "t").warp = 4;
      strike(w);
      expect(knocks(w)).toMatchObject([{ to: idx(6, 4), hit: [] }]);
      expect([data(w, "g").deaths, data(w, "t").dead]).toEqual([0, false]);
      for (const cx of [5, 6]) {
        const pit = yard({ v: [cx, 4] });
        setTile(pit, cx, 4, CRATER);
        strike(pit);
        expect([data(pit, "v").dead, spills(pit), row(pit, 4, 4, 6)]).toEqual([true, [], `${CRATER}${cx === 5 ? CRATER : "."}#`]);
      }
    });
  });

  it("on the tile about to fall in it stands on, and that crater is skipped", () => {
    const w = yard();
    setTile(w, 6, 4, ".");
    Object.assign(rd(w), { crater: idx(6, 4), craterIn: 5 });
    strike(w);
    expect([rd(w).crater, tileAt(rd(w), 6, 4)]).toEqual([-1, "#"]);
    tick(w, {}, 10);
    expect(tileAt(rd(w), 6, 4)).toBe("#");
  });

  it("the end of a round clears the knocks, a new round the cracks too", () => {
    const w = yard();
    rd(w).cracked.push(idx(10, 10));
    rd(w).ticksLeft = 1;
    strike(w);
    expect([rd(w).phase, knocks(w), tileAt(rd(w), 4, 4)]).toEqual(["results", [], CRATER]);
    tick(w, {}, config.resultsSeconds * config.tickHz);
    expect([rd(w).phase, knocks(w), cracked(w), tileAt(rd(w), 4, 4)]).toEqual(["play", [], [], "#"]);
  });

  describe("forecast", () => {
    const danger = (w: World) => dangerCells(w, rd(w));
    /** Which of these cells are in danger. */
    const among = (w: World, cells: Cell[]) => cells.filter(([x, y]) => danger(w).has(idx(x, y)));
    const RIGHT: Cell[] = [[5, 4], [6, 4]], DOWN: Cell[] = [[4, 5], [4, 6]];

    it("the lane behind a cracked pillar in a bomb's reach is in danger, behind a whole one or out of reach it is not", () => {
      const lane = (at: Cell | null, bombs: Partial<BombData> = {}, change?: (w: World) => void) => {
        const w = yard({}, at);
        change?.(w);
        lay(w, 3, 4, { fuse: 30, ...bombs });
        return among(w, [...RIGHT, [7, 4], ...DOWN]);
      };
      expect(lane([4, 4])).toEqual(RIGHT);
      expect(lane(null)).toEqual([]);
      expect(lane([4, 4], { range: 0 })).toEqual([]);
      // It ends where the slide does.
      expect(lane([4, 4], {}, (w) => { rd(w).warps = [idx(6, 4), idx(8, 8)]; })).toEqual([[5, 4]]);
      expect(lane([4, 4], {}, (w) => setTile(w, 5, 4, WATER))).toEqual([]);
      const w = yard();
      const { tiles } = rd(w);
      lay(w, 3, 4);
      danger(w);
      expect([rd(w).tiles, cracked(w)]).toEqual([tiles, [idx(4, 4)]]); // only a look
    });

    it("of two bombs on a whole pillar the later one knocks it", () => {
      const lanes = (left: number, above: number) => {
        const w = yard({}, null);
        lay(w, 3, 4, { fuse: left });
        lay(w, 4, 3, { fuse: above });
        return among(w, [...RIGHT, ...DOWN]);
      };
      expect(lanes(10, 20)).toEqual(DOWN);
      expect(lanes(20, 10)).toEqual(RIGHT);
    });

    it("an arm does not reach a pillar behind another bomb: that one hits it just once", () => {
      const w = yard({}, null);
      setTile(w, 2, 4, ".");
      lay(w, 2, 4, { fuse: 10, range: 3 });
      lay(w, 3, 4, { fuse: 30 });
      expect(among(w, RIGHT)).toEqual([]);
      tick(w, {}, 10);
      expect([cracked(w).includes(idx(4, 4)), knocks(w)]).toEqual([true, []]);
    });

    it("the pillar stops before a bomb and does not set it off, nor the reactor", () => {
      const w = yard();
      setTile(w, 6, 4, ".");
      lay(w, 3, 4, { fuse: 10 });
      lay(w, 8, 3, { fuse: 15 }); // cracks (8,4) from above ...
      lay(w, 6, 4, { fuse: 20, range: 2 }); // ... before this one knocks it to the right: set off at 10 it would be the other way round
      expect(among(w, [[9, 4], [10, 4], [8, 5], [8, 6]])).toEqual([[9, 4], [10, 4]]);

      const core = yard({}, [REACTOR_CX - 2, REACTOR_CY]);
      setTile(core, REACTOR_CX - 2, REACTOR_CY, "#");
      setTile(core, REACTOR_CX - 3, REACTOR_CY, ".");
      tick(core);
      expect(reactor(core)).toBeDefined();
      lay(core, REACTOR_CX - 3, REACTOR_CY, { fuse: 10 });
      expect(among(core, [[REACTOR_CX - 1, REACTOR_CY], [REACTOR_CX, REACTOR_CY], [REACTOR_CX + 1, REACTOR_CY]])).toEqual([[REACTOR_CX - 1, REACTOR_CY]]);
    });

    it("in bot games nearly every cell a pillar slides over was in danger the tick before", () => {
      let slid = 0, seen = 0; // not every one: the order of hits within a chain reaction is a guess, and a reactor may appear in a blast
      for (const seed of [1, 2]) {
        const w = createWorld(seed);
        rules.init!(w);
        const ids = Array.from({ length: 12 }, (_, i) => `b${i}`);
        for (const id of ids) joinPlayer(w, rules, id, id);
        for (let t = 0; t < 1200; t++) {
          const before = danger(w);
          tick(w, Object.fromEntries(ids.map((id, n) => [id, rules.bot!(w, id, n)])));
          for (const k of knocks(w)) {
            if (k.left < config.pillarKnockTicks) continue;
            const step = Math.abs(k.to - k.from) >= config.cols ? Math.sign(k.to - k.from) * config.cols : Math.sign(k.to - k.from);
            for (let i = k.from + step; ; i += step) {
              if (rd(w).tiles[i] !== WATER) { slid++; if (before.has(i)) seen++; }
              if (i === k.to) break;
            }
          }
        }
      }
      expect(slid).toBeGreaterThan(50);
      expect(seen / slid).toBeGreaterThan(0.95);
    });

    /**
     * Rock everywhere but on row 3 from (1,3) to (6,3), and on (3,4) and (5,4) below it, left and right of the pillar at (4,4).
     * A bomb at (6,3) reaches (3,3): of the cells on the right only (5,4), behind the pillar, is out of its cross.
     */
    function mine(players: Record<string, Cell>, loose: boolean, fuse = 300): World {
      const w = yard(players, loose ? [4, 4] : null);
      rd(w).tiles = "#".repeat(rd(w).tiles.length);
      for (let x = 1; x <= 6; x++) setTile(w, x, 3, ".");
      setTile(w, 3, 4, ".");
      setTile(w, 5, 4, ".");
      lay(w, 6, 3, { fuse, range: 3 });
      return w;
    }
    const NS = Array.from({ length: 21 }, (_, n) => n);

    it("nobody is placed in a lane", () => {
      const spots = (loose: boolean) => {
        const w = mine({}, loose);
        lay(w, 3, 4, { fuse: 30 });
        return new Set(Array.from({ length: 60 }, () => idx(...freeCell(w, rd(w)))));
      };
      expect(spots(false).has(idx(5, 4))).toBe(true);
      expect([...spots(true)].sort((a, b) => a - b)).toEqual([idx(1, 3), idx(2, 3)]);
    });

    it("a bot walks out of a lane, and does not flee into one", () => {
      for (const from of [[5, 4], [5, 3]] as Cell[]) {
        const start = (loose: boolean) => {
          const w = mine({ bot: from }, loose, 60);
          lay(w, 3, 4, { fuse: 50 });
          return w;
        };
        const safe = start(false);
        for (let t = 0; t < 45; t++) tick(safe, { bot: rules.bot!(safe, "bot", 0) });
        expect([cellOf(pl(safe, "bot").x), cellOf(pl(safe, "bot").y)]).toEqual([5, 4]);
        const w = start(true);
        for (let t = 0; t < 45; t++) tick(w, { bot: rules.bot!(w, "bot", 0) });
        expect(danger(w).has(idx(cellOf(pl(w, "bot").x), cellOf(pl(w, "bot").y)))).toBe(false);
        tick(w, { bot: rules.bot!(w, "bot", 0) }, 5);
        expect([knocks(w).length, data(w, "bot").dead]).toEqual([1, false]);
      }
    });

    it("a bot neither drops nor charges a bomb when its only way out is the lane of that bomb", () => {
      const dead = (loose: boolean) => {
        const w = mine({ bot: [3, 4] }, loose);
        setTile(w, 2, 3, "#"); // no way out to the left
        setTile(w, 2, 4, "b");
        return w;
      };
      const drops = (loose: boolean) => { const w = dead(loose); return NS.filter((n) => rules.bot!(w, "bot", n).action).length; };
      expect(drops(false)).toBeGreaterThan(0);
      expect(drops(true)).toBe(0);
      const holds = (loose: boolean) => {
        const w = dead(loose);
        tick(w, { bot: bomb });
        expect(data(w, "bot").charge).toBeGreaterThan(0);
        return NS.filter((n) => rules.bot!(w, "bot", n).action).length;
      };
      expect(holds(false)).toBeGreaterThan(0);
      expect(holds(true)).toBe(0);
    });

    it("a bot blows its bomb to crush a rival behind a cracked pillar, shield or not, but not when their spilled bomb would reach it", () => {
      const presses = (loose: boolean, v: Partial<PlayerData>) => {
        const w = yard({ bot: [5, 1], v: [5, 4] }, loose ? [4, 4] : null);
        lay(w, 3, 4, { owner: "bot", rootOwner: "bot", fuse: config.fuseTicks - 20 });
        Object.assign(data(w, "v"), { bombs: 0, extraIn: 1e9, ...v });
        w.tick = 700; // the turn of every n below
        return NS.filter((n) => rules.bot!(w, "bot", 4 * n).action).length;
      };
      expect(presses(true, {})).toBeGreaterThan(0);
      expect(presses(true, { shield: true })).toBeGreaterThan(0);
      expect(presses(false, {})).toBe(0);
      expect(presses(true, { protect: 20 })).toBe(0);
      expect(presses(true, { bombs: 1, extraIn: 0, range: 3 })).toBe(0);
    });
  });
});

describe("grates", () => {
  type Cell = [number, number];
  const cells = config.cols * config.rows;
  const ringAt = (i: number) => ringOf(i % config.cols, Math.floor(i / config.cols));
  const on = (w: World, id: string) => idx(cellOf(pl(w, id).x), cellOf(pl(w, id).y));
  /** Grates on these cells, whatever was there. */
  function grate(w: World, ...at: Cell[]): World {
    for (const [cx, cy] of at) {
      setTile(w, cx, cy, ".");
      rd(w).grates.push(idx(cx, cy));
    }
    return w;
  }
  const lay = (w: World, cx: number, cy: number, over: Partial<BombData> = {}) => spawn<BombData>(w, {
    kind: "bomb", x: centre(cx), y: centre(cy), r: 1,
    data: { owner: "z", rootOwner: "z", fuse: 1, fuseMax: 45, range: 2, type: "normal", cx, cy, ...over },
  });
  /** An open arena in which nothing comes up by itself. */
  function field(players: Record<string, Cell> = { a: [1, 11] }): World {
    const w = arena(players);
    noSink(w);
    noCraters(w);
    noPotato(w);
    noSwap(w);
    rd(w).speedIn = 1e9;
    delete w.entities[REACTOR_ID];
    rd(w).reactorIn = 1e9;
    return w;
  }

  describe("at the start of a round", () => {
    const check = (w: World, seed: number): string => {
      const r = rd(w), g = r.grates;
      expect({ seed, n: g.length, distinct: new Set(g).size }).toEqual({ seed, n: 2 * config.grateLanes, distinct: 8 });
      for (const i of g) {
        const cx = i % config.cols, cy = Math.floor(i / config.cols);
        expect([cx % 2, cy % 2, ringAt(i) > 0, r.tiles[i]]).toEqual([0, 0, true, "."]);
        expect(cy === REACTOR_CY && Math.abs(cx - REACTOR_CX) <= 1).toBe(false); // that floor is no pillar
        expect(g).toContain(cells - 1 - i); // point-symmetric
      }
      expect(g.filter((i) => ringAt(i) > config.sinkMaxRings)).toHaveLength(4);
      // They pair up into lanes: two in one row or column, two cells apart, both on the core or both off it.
      for (let k = 0; k < g.length; k += 2) {
        expect([2, 2 * config.cols]).toContain(Math.abs(g[k] - g[k + 1]));
        expect(ringAt(g[k]) > config.sinkMaxRings).toBe(ringAt(g[k + 1]) > config.sinkMaxRings);
      }
      // All other pillars stand.
      expect([...openTiles()].flatMap((t, i) => (t === "#" && r.tiles[i] !== "#" ? [i] : []))).toEqual([...g].sort((a, b) => a - b));
      for (const p of bodies<PlayerData>(w, "player")) expect(g).not.toContain(on(w, p.id));
      return String([...g].sort((a, b) => a - b));
    };

    it("eight inner pillars are grates: four symmetric lanes, half of them on the core, others in every round", () => {
      const seen = new Set<string>();
      for (let seed = 1; seed <= 60; seed++) {
        const w = createWorld(seed);
        rules.init!(w);
        for (let i = 0; i < 12; i++) joinPlayer(w, rules, `p${i}`, `p${i}`);
        seen.add(check(w, seed));
        Object.assign(rd(w), { phase: "results", ticksLeft: 1 });
        tick(w);
        expect(rd(w).round).toBe(2);
        seen.add(check(w, seed));
      }
      expect(seen.size).toBeGreaterThan(30);
    });
  });

  it("players walk across one, and are shoved onto it", () => {
    const w = grate(field({ a: [3, 4] }), [4, 4]);
    tick(w, { a: right }, 16);
    expect([pl(w, "a").x, pl(w, "a").y]).toEqual([centre(5), centre(4)]);
    // a pushes b off (3,4): over the grate, 2 cells on. A shockwave from the left pushes v just onto it.
    const s = grate(field({ a: [2, 5], b: [3, 5] }), [4, 5], [5, 5]);
    tick(s, { a: { ...right, action: true } });
    expect(on(s, "b")).toBe(idx(5, 5));
    const v = grate(field({ a: [1, 11], v: [6, 5] }), [7, 5]);
    lay(v, 3, 5);
    tick(v);
    expect([on(v, "v"), pl(v, "v").data.dead]).toEqual([idx(7, 5), false]);
  });

  describe("blasts", () => {
    /** The arm to the right of a bomb on (3,4), with grates in these columns; the pillar at (6,4) is plain floor. */
    const arm = (range: number, columns: number[], v: Cell = [13, 11]) => {
      const w = field({ a: [1, 11], v });
      setTile(w, 4, 4, ".");
      setTile(w, 6, 4, ".");
      grate(w, ...columns.map((x): Cell => [x, 4]));
      lay(w, 3, 4, { range });
      tick(w);
      return w;
    };
    const reach = (range: number, columns: number[]) => blasts(arm(range, columns))[0].data.right;

    it("burn a grate and reach as many other cells beyond it as without; two in a line are both free", () => {
      expect(reach(2, [])).toBe(2);
      expect(reach(2, [4])).toBe(3);
      expect(reach(2, [4, 6])).toBe(4);
      expect(reach(1, [4])).toBe(2);
      expect(reach(2, [4, 5])).toBe(4); // side by side too
      expect([pl(arm(2, [4], [4, 4]), "v"), pl(arm(2, [4], [6, 4]), "v"), pl(arm(2, [4], [7, 4]), "v")].map((v) => v.data.dead)).toEqual([true, true, false]);
    });

    it("end on the last cell they pay for, even before a grate; a bomb of range 0 burns its own cell only", () => {
      expect(reach(2, [6])).toBe(2);
      expect(reach(1, [5])).toBe(1);
      const own = field();
      grate(own, [4, 4], [2, 4]);
      lay(own, 3, 4, { range: 0, type: REVENGE_BOMB });
      tick(own);
      expect(blasts(own)[0].data).toMatchObject({ up: 0, down: 0, left: 0, right: 0 });
    });

    it("crack the pillar at the end of a lane while they have reach left, and end at the border", () => {
      const w = grate(field(), [4, 4]);
      lay(w, 3, 4);
      tick(w);
      expect([blasts(w)[0].data.right, rd(w).cracked.includes(idx(6, 4))]).toEqual([2, true]);
      const spent = grate(field(), [4, 4]);
      lay(spent, 3, 4, { range: 1 });
      tick(spent);
      expect([blasts(spent)[0].data.right, rd(spent).cracked.includes(idx(6, 4))]).toEqual([2, false]);
      const edge = grate(field(), [2, 4], [12, 4]);
      for (const x of [3, 11]) lay(edge, x, 4, { range: 9 });
      tick(edge);
      expect(blasts(edge).map((b) => [b.data.cx, b.data.left, b.data.right])).toEqual([[3, 2, 0], [11, 0, 2]]);
      for (const range of [1, 5, 50]) for (const [dx, dy] of DIRS) expect(armReach(rd(edge), 3, 4, dx, dy, range)).toBeLessThan(config.cols + 1);
    });

    it("shove whoever stands one cell past the real tip", () => {
      const w = arm(2, [4], [7, 4]);
      expect([on(w, "v"), pl(w, "v").data.dead]).toEqual([idx(7, 4), false]); // the pillar at (8,4) is behind them
      const open = field({ a: [1, 11], v: [7, 5] });
      grate(open, [4, 5]);
      lay(open, 3, 5);
      tick(open);
      expect(on(open, "v")).toBe(idx(8, 5));
      const onto = field({ a: [1, 11], v: [6, 5] }); // standing on a grate just past the tip
      grate(onto, [6, 5]);
      lay(onto, 3, 5);
      tick(onto);
      expect([blasts(onto)[0].data.right, on(onto, "v")]).toEqual([2, idx(7, 5)]);
    });

    it("burn exactly what crossCells says, in real arenas and at any range", () => {
      let across = 0;
      for (let seed = 1; seed <= 40; seed++) for (const range of [0, 1, 2, 3, 6, 12]) {
        const w = createWorld(seed);
        rules.init!(w);
        delete w.entities[REACTOR_ID];
        rd(w).reactorIn = 1e9;
        const r = rd(w);
        const g = r.grates[(seed + range) % 8]; // beside a grate, where the arms go over it
        const cell = NEIGHBOURS[g][seed % 4];
        const [cx, cy] = [cell % config.cols, Math.floor(cell / config.cols)];
        if (r.warps.includes(cell)) continue;
        setTile(w, cx, cy, ".");
        const cross = crossCells(r, cx, cy, range);
        lay(w, cx, cy, { range });
        tick(w);
        const b = blasts(w)[0].data;
        expect({ seed, range, cells: blastCells(b).sort((x, y) => x - y) }).toEqual({ seed, range, cells: [...cross].sort((x, y) => x - y) });
        if (cross.some((i) => r.grates.includes(i))) across++;
      }
      expect(across).toBeGreaterThan(150);
    });

    it("set off a bomb behind a grate, for whoever started it, and bots and spawns see that coming", () => {
      for (const open of [false, true]) {
        const w = field({ a: [1, 11], b: [13, 11] });
        if (open) grate(w, [4, 4]);
        lay(w, 3, 4, { owner: "a", rootOwner: "a", range: 1 });
        lay(w, 5, 4, { owner: "b", rootOwner: "b", fuse: 40 });
        expect(dangerCells(w, rd(w)).has(idx(4, 4))).toBe(open);
        tick(w);
        expect(blasts(w).map((b) => [b.data.cx, b.data.owner])).toEqual(open ? [[3, "a"], [5, "a"]] : [[3, "a"]]);
      }
    });
  });

  it("a shoved hot potato runs over them for free and never stops on one", () => {
    const push = (columns: number[], change: (w: World) => void = () => {}) => {
      const w = field({ a: [3, 5], v: [13, 11] });
      grate(w, ...columns.map((x): Cell => [x, 5]));
      const b = lay(w, 4, 5, { owner: "", rootOwner: "", type: POTATO_BOMB, fuse: 60, fuseMax: 75 });
      change(w);
      tick(w, { a: { ...right, action: true } });
      expect([b.x, b.data.cy]).toEqual([centre(b.data.cx), 5]);
      return b.data.cx;
    };
    expect([[], [5], [6], [7], [5, 7], [8]].map((g) => push(g))).toEqual([7, 8, 8, 8, 9, 7]);
    // Something in the way: it stays on the last floor before the grate, or where it is.
    expect(push([7], (w) => setTile(w, 8, 5, "#"))).toBe(6);
    expect(push([7], (w) => put(w, "v", 8, 5))).toBe(6);
    expect(push([5], (w) => setTile(w, 6, 5, "b"))).toBe(4);
    expect(push([5], (w) => { lay(w, 6, 5, { fuse: 40 }); })).toBe(4);
    // Fire on a grate does not stop it, fire on the floor behind it does.
    const fire = (cx: number) => (w: World) => { spawn<BlastData>(w, { kind: "blast", x: 0, y: 0, r: 1, data: { owner: "z", ticksLeft: 5, cx, cy: 5, up: 0, down: 0, left: 0, right: 0 } }); };
    expect([push([5], fire(5)), push([5], fire(6))]).toEqual([8, 6]);
  });

  describe("nothing lands on one", () => {
    it("a press there drops no bomb, nor does a ghost's; a step further it does", () => {
      const w = grate(field({ a: [4, 4], g: [6, 4] }), [4, 4], [6, 4]);
      Object.assign(pl(w, "g").data, { dead: true, respawn: 40, revenge: 40 });
      tick(w, { a: bomb, g: bomb });
      expect([bombs(w), pl(w, "a").data.bombs, pl(w, "a").data.charge, pl(w, "g").data.revenge]).toEqual([[], 1, 0, 39]);
      put(w, "a", 5, 4);
      tick(w);
      tick(w, { a: bomb });
      expect(bombs(w).map((b) => b.data.cx)).toEqual([5]);
    });

    it("the bomb of a player knocked out on one falls next to it", () => {
      const w = grate(field({ a: [1, 11], v: [4, 4] }), [4, 4]);
      lay(w, 3, 4, { owner: "a", rootOwner: "a" });
      tick(w);
      expect(pl(w, "v").data.dead).toBe(true);
      expect(bombs(w).map((b) => [b.data.type, b.data.cx, b.data.cy])).toEqual([[SPILL_BOMB, 4, 3]]);
    });

    it("nobody is placed there", () => {
      const w = field();
      rd(w).tiles = openTiles().replace(/\./g, "#");
      setTile(w, 5, 5, ".");
      setTile(w, 6, 5, ".");
      grate(w, [7, 5], [8, 5]);
      const got = new Set(Array.from({ length: 60 }, () => String(freeCell(w, rd(w)))));
      expect([...got].sort()).toEqual(["5,5", "6,5"]);
    });

    it("no crater opens there, and grates hold the land together", () => {
      const marked = (floor: Cell[], grates: Cell[], seed: number) => {
        const w = field();
        w.rng += seed * 7919;
        rd(w).tiles = openTiles().replace(/\./g, "#");
        for (const [x, y] of floor) setTile(w, x, y, ".");
        grate(w, ...grates);
        rd(w).craterIn = config.craterWarnTicks + 1;
        tick(w);
        return rd(w).crater;
      };
      for (let seed = 0; seed < 20; seed++) {
        expect(marked([[3, 4]], [[4, 4]], seed)).toBe(idx(3, 4));
        expect(marked([], [[4, 4], [5, 4]], seed)).toBe(-1);
        expect(marked([[5, 4]], [[4, 4], [6, 4]], seed)).toBe(-1); // it would cut the two apart
      }
    });

    it("a knocked pillar stops in front of one, or stays, cracked", () => {
      for (const [cx, row] of [[6, `${CRATER}#.`], [5, "#.."]] as const) {
        const w = field();
        setTile(w, 6, 4, ".");
        grate(w, [cx, 4]);
        rd(w).cracked = [idx(4, 4)];
        lay(w, 3, 4, { range: 1 });
        tick(w);
        expect({ cx, row: rd(w).tiles.slice(idx(4, 4), idx(6, 4) + 1), cracked: rd(w).cracked.includes(idx(4, 4)) }).toEqual({ cx, row, cracked: cx === 5 });
      }
    });
  });

  it("those further out sink with their rings, those on the core stay", () => {
    for (let seed = 1; seed <= 10; seed++) {
      const w = createWorld(seed);
      rules.init!(w);
      const all = [...rd(w).grates];
      for (let ring = 1; ring <= config.sinkMaxRings; ring++) {
        rd(w).sinkIn = 1;
        tick(w);
        expect(rd(w).grates).toEqual(all.filter((i) => ringAt(i) > ring));
        expect(rd(w).grates.every((i) => rd(w).tiles[i] === ".")).toBe(true);
      }
      expect(rd(w).grates).toHaveLength(4);
    }
  });

  describe("bots", () => {
    it("on one with a rival in reach go elsewhere to bomb, and never press on it", () => {
      for (let n = 0; n < 12; n++) {
        const w = grate(field({ bot: [4, 4], v: [5, 6] }), [4, 4], [6, 4]);
        setTile(w, 5, 5, "b");
        let dropped = -1;
        for (let t = 0; t < 60 && dropped < 0; t++) {
          const inp = rules.bot!(w, "bot", n);
          if (rd(w).grates.includes(on(w, "bot"))) expect({ n, t, action: inp.action }).toEqual({ n, t, action: false });
          tick(w, { bot: inp });
          if (bombs(w).length) dropped = t;
        }
        expect({ n, dropped: dropped >= 0 }).toEqual({ n, dropped: true });
      }
    });

    it("flee across one when it is the only way out", () => {
      for (const open of [false, true]) {
        const w = field({ bot: [3, 4] });
        for (const [x, y] of [[3, 3], [3, 5], [2, 4]]) setTile(w, x, y, "#");
        if (open) grate(w, [4, 4]);
        lay(w, 3, 4, { fuse: 40 });
        for (let t = 0; t < 45; t++) tick(w, { bot: rules.bot!(w, "bot", 1) });
        expect(pl(w, "bot").data.deaths).toBe(open ? 0 : 1);
      }
    });

    it("over whole rounds they walk over them, and nothing ever lies, opens or stands on one", () => {
      for (const seed of [1, 2, 3, 4]) {
        const w = createWorld(seed);
        rules.init!(w);
        const ids = Array.from({ length: 10 }, (_, i) => `bot:${i + 1}`);
        for (const id of ids) joinPlayer(w, rules, id, id);
        const wrong: unknown[] = [];
        const still = new Map<string, number>();
        let crossed = 0, across = 0, longest = 0;
        while (rd(w).phase === "play") {
          runTick(w, rules, Object.fromEntries(ids.map((id, i) => [id, rules.bot!(w, id, i + 1)])));
          const r = rd(w);
          if (r.grates.some((i) => r.tiles[i] !== "." || i === r.crater)) wrong.push([w.tick, "tile"]);
          for (const e of [...bodies<BombData>(w, "bomb"), ...bodies<PickupData>(w, "pickup")]) if (r.grates.includes(idx(e.data.cx, e.data.cy))) wrong.push([w.tick, e.kind, e.data.type]);
          for (const b of blasts(w)) if (blastCells(b.data).some((i) => r.grates.includes(i))) across++;
          for (const id of ids) {
            const p = pl(w, id);
            const there = !p.data.dead && r.grates.includes(on(w, id));
            if (there) crossed++;
            // Shut in by fire to come, craters or bombs a bot waits, on a grate as on floor; with a way off it goes.
            const out = () => NEIGHBOURS[on(w, id)].some((i) => r.tiles[i] === "." && !r.warps.includes(i) && !dangerCells(w, r).has(i) && !bodies<BombData>(w, "bomb").some((b) => idx(b.data.cx, b.data.cy) === i));
            still.set(id, there && !p.vx && !p.vy && out() ? (still.get(id) ?? 0) + 1 : 0);
            longest = Math.max(longest, still.get(id)!);
          }
        }
        expect({ seed, wrong }).toEqual({ seed, wrong: [] });
        expect(crossed).toBeGreaterThan(200);
        expect(across).toBeGreaterThan(50);
        expect(longest).toBeLessThan(5 * config.tickHz); // nobody gets stuck there
      }
    }, 20000);
  });
});

describe("warp tiles", () => {
  const { warpTransitTicks: TRANSIT, warpGraceTicks: GRACE, warpCooldownTicks: COOLDOWN }: Record<string, number> = config;
  const A = [3, 5] as const, B = [11, 7] as const; // the pair of most tests below
  const left: Input = { dx: -1, dy: 0, action: false };
  const data = (w: World, id = "a") => pl(w, id).data;
  const at = (w: World, id = "a") => [pl(w, id).x, pl(w, id).y];
  const mid = ([cx, cy]: readonly [number, number]) => [centre(cx), centre(cy)];
  const cells = (w: World) => rd(w).warps.map((i) => [i % config.cols, Math.floor(i / config.cols)]);
  const lay = (w: World, cx: number, cy: number, over: Partial<BombData> = {}) => spawn<BombData>(w, {
    kind: "bomb", x: centre(cx), y: centre(cy), r: 1,
    data: { owner: "z", rootOwner: "z", fuse: 1e6, fuseMax: 1e6, range: 2, type: "normal", cx, cy, ...over },
  });
  const layPickup = (w: World, cx: number, cy: number) => spawn<PickupData>(w, { kind: "pickup", x: centre(cx), y: centre(cy), r: 1, data: { type: SPEED_PICKUP, cx, cy } });
  /** A one-cell fire. */
  const burn = (w: World, [cx, cy]: readonly [number, number], ticksLeft = 1e6) => spawn<BlastData>(w, {
    kind: "blast", x: centre(cx), y: centre(cy), r: 1, data: { owner: "z", ticksLeft, cx, cy, up: 0, down: 0, left: 0, right: 0 },
  });
  /** An open arena with the pair A and B, and nothing coming up that could disturb. */
  function field(players: Record<string, [number, number]> = { a: [...A] }): World {
    const w = arena(players);
    noSink(w);
    noCraters(w);
    rd(w).speedIn = 1e9;
    rd(w).warps = [idx(...A), idx(...B)];
    return w;
  }
  /** a has just come out on B, in the last tick run. */
  function arrived(players: Record<string, [number, number]> = {}): World {
    const w = field({ a: [...A], ...players });
    tick(w, {}, 1 + TRANSIT);
    expect([at(w), data(w).warp]).toEqual([mid(B), 0]);
    return w;
  }

  it("every round has exactly two, linked and symmetric, on floor with floor beside them; walls stay, nobody spawns there", () => {
    const rows = new Set<number>();
    const check = (w: World) => {
      const r = rd(w);
      expect(r.warps.length).toBe(2);
      const [[ax, ay], [bx, by]] = cells(w);
      expect([ax, bx, ax + bx, ay + by, ay % 2]).toEqual([3, 11, config.cols - 1, config.rows - 1, 1]);
      rows.add(ay);
      for (const [x, y] of [[ax, ay], [bx, by]]) expect([tileAt(r, x - 1, y), tileAt(r, x, y), tileAt(r, x + 1, y)]).toEqual([".", ".", "."]);
      expect(r.warps.map((i) => warpTwin(r, i))).toEqual([r.warps[1], r.warps[0]]);
      expect(warpTwin(r, idx(7, 7))).toBe(-1);
      for (const p of bodies<PlayerData>(w, "player")) expect(r.warps).not.toContain(idx(cellOf(p.x), cellOf(p.y)));
    };
    for (let seed = 1; seed <= 100; seed++) {
      const w = createWorld(seed);
      rules.init!(w);
      const plain = buildTiles(createWorld(seed));
      const grates = rd(w).grates;
      const cleared = [...plain].flatMap((t, i) => (t !== rd(w).tiles[i] && !grates.includes(i) ? [t + rd(w).tiles[i]] : []));
      expect(grates.map((i) => plain[i] + rd(w).tiles[i])).toEqual(grates.map(() => "#."));
      expect(cleared.every((c) => c === "b.")).toBe(true); // the same arena, less some bricks and the pillars that are grates
      for (let i = 0; i < 12; i++) joinPlayer(w, rules, `p${i}`, `p${i}`);
      check(w);
      Object.assign(rd(w), { phase: "results", ticksLeft: 1 });
      tick(w);
      expect(rd(w).round).toBe(2);
      check(w);
    }
    expect([...rows].sort((a, b) => a - b)).toEqual([1, 3, 5, 7, 9, 11]);
  });

  it("stepping on one takes a player to the other exactly 5 ticks later, both ways; they walk on from the next tick", () => {
    expect([TRANSIT, GRACE, COOLDOWN, config.warpTilePx]).toEqual([5, 9, 23, 32]);
    for (const [from, to] of [[A, B], [B, A]]) {
      const w = field({ a: [from[0] - 1, from[1]] });
      tick(w, { a: right }, 4);
      expect([at(w), data(w).warp]).toEqual([[centre(from[0]) - 20, centre(from[1])], 0]);
      tick(w, { a: right }); // 15 px off the middle
      const a = pl(w, "a");
      for (let left = TRANSIT; left > 0; left--) {
        expect([at(w), a.vx, a.vy, a.data.warp]).toEqual([mid(from), 0, 0, left]);
        tick(w, { a: right });
      }
      expect([at(w), a.vx, a.vy, a.data.warp, a.data.warpCd, a.data.onWarp]).toEqual([mid(to), 0, 0, 0, COOLDOWN, true]);
      tick(w, { a: right });
      expect(at(w)).toEqual([centre(to[0]) + config.moveSpeed, centre(to[1])]);
    }
  });

  it("takes whoever is within 16 px of its middle on both axes, nobody further out", () => {
    for (const [dx, dy, taken] of [[16, 0, true], [17, 0, false], [0, -16, true], [0, -17, false]] as const) {
      const w = field();
      pl(w, "a").x += dx;
      pl(w, "a").y += dy;
      tick(w);
      expect({ dx, dy, taken: data(w).warp > 0 }).toEqual({ dx, dy, taken });
    }
  });

  it("a shove onto one counts as stepping on it, and only the px really walked shorten the recharge", () => {
    const w = field({ a: [2, 5] });
    setTile(w, 1, 5, ".");
    rd(w).warps = [idx(9, 5), idx(5, 7)];
    put(w, "a", 8, 5);
    lay(w, 5, 5, { fuse: 1 });
    tick(w);
    expect([at(w), data(w).warp]).toEqual([mid([9, 5]), TRANSIT]);

    const walk = field({ a: [2, 5] });
    Object.assign(data(walk), { bombs: 0, extraIn: 1000 });
    tick(walk, { a: right }, 5 + TRANSIT);
    expect([at(walk), data(walk).walked, data(walk).steps, data(walk).extraIn]).toEqual([mid(B), 25, 0, 1000 - 5 - TRANSIT]);
  });

  describe("in transit", () => {
    it("neither blast nor shockwave nor sea reaches the player, and the shield stays", () => {
      const w = field({ a: [...A], b: [...A] });
      burn(w, A, 4); // from the tick they step on it to two before they come out
      data(w).shield = true;
      tick(w);
      lay(w, 6, 5, { fuse: 1 }); // its left arm ends beside them: the shockwave goes over their tile
      tick(w);
      expect(blasts(w).length).toBe(2);
      for (const id of ["a", "b"]) expect({ id, at: at(w, id), ...data(w, id) }).toMatchObject({ id, at: mid(A), dead: false, shoved: 0, hitBy: "", warp: TRANSIT - 1 });
      rd(w).warps = [idx(1, 5), idx(13, 7)];
      for (const id of ["a", "b"]) put(w, id, 1, 5);
      Object.assign(rd(w), { sunk: 0, sinkIn: 1 });
      tick(w);
      expect(tileAt(rd(w), 1, 5)).toBe(WATER);
      tick(w, {}, TRANSIT - 2);
      for (const id of ["a", "b"]) {
        expect(data(w, id)).toMatchObject({ dead: false, warp: 0, warpCd: COOLDOWN, shield: id === "a", shieldSeq: 0 });
        expect(tileAt(rd(w), cellOf(pl(w, id).x), cellOf(pl(w, id).y))).toBe("."); // out on the core
      }
    });

    it("no input counts: no step, no turn, no bomb, no trigger, no pickup; a button held through it is no fresh press after", () => {
      const w = field();
      tick(w, { a: { ...right, action: true } }); // the press comes with the step
      layPickup(w, ...A);
      const own = lay(w, 7, 9, { owner: "a", rootOwner: "a" });
      for (let t = 1; t < TRANSIT; t++) {
        tick(w, { a: { ...right, action: t % 2 === 0 } }); // fresh presses among them
        expect([at(w), data(w).fx, data(w).boost, own.data.remote, bombs(w).length]).toEqual([mid(A), 1, 0, undefined, 1]);
      }
      tick(w, { a: { ...left, action: true } });
      expect([at(w), data(w).fx]).toEqual([mid(B), 1]);
      tick(w, { a: bomb }, 3);
      expect(own.data.remote).toBeUndefined();
      tick(w);
      tick(w, { a: bomb });
      expect(own.data.remote).toBe(true);
    });

    it("recharge, pot and boost run on", () => {
      const w = field();
      Object.assign(data(w), { bombs: 0, extraIn: 50, pend: 2, pendIn: 40, boost: 30 });
      tick(w, {}, 1 + TRANSIT);
      const n = 1 + TRANSIT;
      expect(data(w)).toMatchObject({ extraIn: 50 - n, pendIn: 40 - n, boost: 30 - n });
      const bank = field();
      Object.assign(data(bank), { pend: 2, pendIn: 3 });
      tick(bank, {}, 3);
      expect([tally(bank, "a"), data(bank).warp]).toEqual([[2, 2, 0], TRANSIT - 2]);
    });
  });

  it("coming out, a blast on that cell cannot hurt them for exactly 9 ticks; longer protection stays", () => {
    const w = field();
    burn(w, B);
    tick(w, {}, 1 + TRANSIT);
    for (let t = 0; t < GRACE; t++) {
      expect({ t, dead: data(w).dead, protect: data(w).protect }).toEqual({ t, dead: false, protect: GRACE - t });
      tick(w);
    }
    expect(data(w).dead).toBe(true);
    const long = field();
    data(long).protect = 50;
    tick(long, {}, 1 + TRANSIT);
    expect(data(long).protect).toBe(50 - 1 - TRANSIT);
  });

  it("the next warp comes exactly 23 ticks after coming out, for whoever stepped off and on again; others warp meanwhile", () => {
    const w = arrived({ b: [9, 9] });
    tick(w, { a: right }, 4); // 20 px: off the tile
    expect(data(w).onWarp).toBe(false);
    tick(w, { a: left }, 4);
    expect(at(w)).toEqual(mid(B));
    put(w, "b", ...B);
    tick(w);
    expect([data(w, "b").warp, data(w).warp]).toEqual([TRANSIT, 0]);
    tick(w, {}, COOLDOWN - 10);
    expect([data(w).warp, data(w).warpCd]).toEqual([0, 1]);
    tick(w);
    expect(data(w).warp).toBe(TRANSIT);
    tick(w, {}, TRANSIT);
    expect([at(w), data(w).warpCd]).toEqual([mid(A), COOLDOWN]); // counts from coming out
  });

  it("standing still, or shifting about on the tile, never warps back; stepping off and on does", () => {
    const w = arrived();
    for (let t = 0; t < 120; t++) {
      tick(w, { a: t % 4 === 0 ? right : t % 4 === 2 ? left : idle });
      expect({ t, warp: data(w).warp, on: data(w).onWarp }).toEqual({ t, warp: 0, on: true });
    }
    tick(w, { a: right }, 4);
    tick(w, { a: left });
    expect(data(w).warp).toBe(TRANSIT);
  });

  describe("nothing lands on one", () => {
    it("no bomb of a player, who keeps it and can still blow one that is out; no revenge bomb", () => {
      const w = arrived();
      tick(w, { a: bomb }, 20);
      expect([bombs(w), data(w).charge, data(w).bombs]).toEqual([[], 0, 1]);
      const own = lay(w, 7, 9, { owner: "a", rootOwner: "a" });
      tick(w);
      tick(w, { a: bomb });
      expect(own.data.remote).toBe(true);

      const g = field({ g: [...A] });
      Object.assign(data(g, "g"), { dead: true, respawn: 40, revenge: 40 });
      tick(g, { g: bomb });
      expect([bombs(g), data(g, "g").revengeSeq]).toEqual([[], 0]);
      tick(g);
      put(g, "g", 5, 5);
      tick(g, { g: bomb });
      expect(bombs(g).length).toBe(1);
    });

    it("a spilled bomb falls beside it", () => {
      const w = arrived();
      data(w).protect = 0;
      burn(w, B, 3);
      tick(w);
      expect(data(w).dead).toBe(true);
      expect(bombs(w).map((b) => [b.data.type, b.data.cx, b.data.cy])).toEqual([[SPILL_BOMB, B[0], B[1] - 1]]);
    });

    it("no spawn, speed pickup or crater, even with little other floor", () => {
      for (let seed = 1; seed <= 20; seed++) {
        const w = arena({}, seed);
        noSink(w);
        rd(w).tiles = "#".repeat(config.cols * config.rows);
        for (const x of [3, 4, 5]) setTile(w, x, 5, ".");
        rd(w).warps = [idx(...A), idx(...B)];
        for (let i = 0; i < 10; i++) expect(freeCell(w, rd(w))[0]).toBeGreaterThan(3);
        rd(w).speedIn = 1;
        tick(w);
        expect(bodies<PickupData>(w, "pickup").map((k) => k.data.cx > 3)).toEqual([true]);
        rd(w).craterIn = config.craterWarnTicks + 1;
        tick(w);
        expect(rd(w).crater).toBe(idx(5, 5)); // (4,5) would cut the land
        setTile(w, 5, 5, "#");
        setTile(w, 4, 5, "#");
        rd(w).craterIn = config.craterWarnTicks + 1;
        tick(w);
        expect(rd(w).crater).toBe(-1);
      }
    });

    it("over whole bot rounds: always two on floor, on the core from the collapse on, nothing on them, no ghost in transit; same seed, same world", () => {
      const run = (seed: number) => {
        const w = createWorld(seed);
        rules.init!(w);
        const ids = Array.from({ length: 10 }, (_, i) => `bot:${i + 1}`);
        for (const id of ids) joinPlayer(w, rules, id, id);
        const wrong: unknown[] = [];
        while (rd(w).phase === "play") {
          runTick(w, rules, Object.fromEntries(ids.map((id, i) => [id, rules.bot!(w, id, i + 1)])));
          const r = rd(w);
          const [a, b] = r.warps;
          if (r.warps.length !== 2 || a + b !== config.cols * config.rows - 1 || r.tiles[a] !== "." || r.tiles[b] !== ".") wrong.push([w.tick, "pair", a, b]);
          if (r.sunk > 0 && r.warps.some((i) => ringOf(i % config.cols, Math.floor(i / config.cols)) <= config.sinkMaxRings)) wrong.push([w.tick, "edge", a, b]);
          for (const e of [...bodies<BombData>(w, "bomb"), ...bodies<PickupData>(w, "pickup")]) if (r.warps.includes(idx(e.data.cx, e.data.cy))) wrong.push([w.tick, e.kind]);
          if (r.warps.includes(r.crater)) wrong.push([w.tick, "crater"]);
          for (const p of bodies<PlayerData>(w, "player")) if (p.data.dead && (p.data.warp || p.data.warpCd || p.data.onWarp)) wrong.push([w.tick, p.id, "ghost"]);
        }
        expect({ seed, wrong }).toEqual({ seed, wrong: [] });
        return JSON.stringify(w);
      };
      for (const seed of [1, 2, 3, 4]) run(seed);
      expect(run(5)).toBe(run(5));
    });
  });

  describe("move to the core", () => {
    const PAIRS = [[[5, 5], [9, 7]], [[5, 7], [9, 5]]];
    /** A field on which the first warning starts with the next tick. */
    function warned(players: Record<string, [number, number]> = {}): World {
      const w = field(players);
      rd(w).sinkIn = config.sinkWarnTicks + 1;
      return w;
    }

    it("with the first warning, onto one of two pairs cleared of bricks, and stay there; the next round starts outside again", () => {
      const seen = new Set<string>();
      for (let seed = 1; seed <= 20; seed++) {
        const w = createWorld(seed);
        rules.init!(w);
        rd(w).tiles = rd(w).tiles.replace(/\./g, "b");
        rd(w).sinkIn = config.sinkWarnTicks + 2;
        const before = cells(w);
        tick(w);
        expect(cells(w)).toEqual(before);
        tick(w);
        expect(rd(w).sinkIn).toBe(config.sinkWarnTicks);
        const now = cells(w);
        expect(PAIRS).toContainEqual(now);
        seen.add(String(now));
        for (const [x, y] of now) for (const d of [-1, 0, 1]) expect(tileAt(rd(w), x + d, y)).toBe(".");
        tick(w, {}, config.sinkWarnTicks + 2 * config.sinkStepTicks + 100);
        expect([rd(w).sunk, cells(w)]).toEqual([config.sinkMaxRings, now]);
        Object.assign(rd(w), { phase: "results", ticksLeft: 1 });
        tick(w);
        expect(cells(w).map(([x]) => x)).toEqual([3, 11]);
      }
      expect(seen.size).toBe(2);
    });

    it("take the pair without a bomb or pickup, and rather the one without a player", () => {
      const ways: Record<string, (w: World) => void> = {
        bomb: (w) => { lay(w, 9, 7); },
        pickup: (w) => { layPickup(w, 5, 5); },
        player: (w) => put(w, "p", 9, 7),
      };
      for (const [way, block] of Object.entries(ways)) for (let i = 0; i < 12; i++) {
        const w = warned({ p: [1, 11] });
        w.rng += i * 7919;
        block(w);
        tick(w);
        expect({ way, now: cells(w) }).toEqual({ way, now: PAIRS[1] });
      }
    });

    it("rather take the pair without a pillar; when both have one to the end, those are removed", () => {
      for (const ch of ["#", PILLAR]) {
        for (let i = 0; i < 12; i++) {
          const w = warned();
          w.rng += i * 7919;
          setTile(w, 9, 7, ch);
          tick(w);
          expect(cells(w)).toEqual(PAIRS[1]);
        }
        const w = warned();
        for (const [x, y] of PAIRS.flat()) setTile(w, x, y, ch);
        rd(w).cracked = PAIRS.flat().map(([x, y]) => idx(x, y));
        if (ch === PILLAR) rd(w).pillars = rd(w).cracked.map((i) => ({ i, left: 1000 }));
        for (const x of [4, 6]) for (const y of [5, 7]) setTile(w, x, y, "#");
        tick(w, {}, config.sinkWarnTicks);
        expect(cells(w)).toEqual([[...A], [...B]]);
        tick(w);
        const now = cells(w);
        expect(PAIRS).toContainEqual(now);
        for (const [x, y] of now) for (const d of [-1, 0, 1]) expect(tileAt(rd(w), x + d, y)).toBe(".");
        expect(rd(w).cracked.length).toBe(2); // the other pair's
        tick(w, {}, 200);
        expect(cells(w).map(([x, y]) => tileAt(rd(w), x, y))).toEqual([".", "."]);
      }
    });

    it("wait while both are blocked, go as soon as one is free", () => {
      const w = warned();
      layPickup(w, 5, 5);
      const b = lay(w, 9, 5);
      tick(w, {}, 20);
      expect(cells(w)).toEqual([[...A], [...B]]);
      delete w.entities[b.id];
      tick(w);
      expect([cells(w), bodies(w, "pickup").length]).toEqual([PAIRS[1], 1]);
    });

    it("blocked to the end, they are there in the last tick before the first ring falls: the bomb is gone without a blast, its slot full", () => {
      const w = warned({ a: [7, 8] });
      const things = [lay(w, 5, 5, { owner: "a", rootOwner: "a" }), lay(w, 5, 7), layPickup(w, 9, 7), layPickup(w, 9, 5)];
      tick(w, {}, config.sinkWarnTicks);
      expect([rd(w).sinkIn, rd(w).sunk, cells(w)]).toEqual([1, 0, [[...A], [...B]]]);
      expect(things.every((e) => w.entities[e.id])).toBe(true);
      tick(w);
      expect(rd(w).sunk).toBe(1);
      const now = cells(w);
      expect(PAIRS).toContainEqual(now);
      expect(things.map((e) => !w.entities[e.id])).toEqual(things.map((e) => now.some(([x, y]) => x === e.data.cx && y === e.data.cy)));
      expect([blasts(w), data(w).bombs, data(w).extraIn]).toEqual([[], 1, 0]);
      tick(w, {}, 200);
      expect(cells(w)).toEqual(now);
    });

    it("do not take a player who stands where one appears, until they have stepped off", () => {
      const w = warned({ p: [5, 5], q: [5, 7] });
      tick(w);
      const id = cells(w)[0][1] === 5 ? "p" : "q";
      tick(w, {}, 40);
      expect(data(w, id)).toMatchObject({ warp: 0, onWarp: true });
      tick(w, { [id]: right }, 4);
      tick(w, { [id]: left });
      expect(data(w, id).warp).toBe(TRANSIT);
    });

    it("a player in transit comes out on the new twin, on time", () => {
      for (const from of [A, B]) {
        const w = warned({ a: [...from] });
        rd(w).sinkIn += 2;
        tick(w, {}, 3);
        expect([PAIRS.some((p) => String(p) === String(cells(w))), data(w).warp]).toEqual([true, TRANSIT - 2]);
        tick(w, {}, 3 - 1);
        expect(data(w).warp).toBe(1);
        tick(w);
        expect([at(w), data(w).warp]).toEqual([mid(cells(w)[from === A ? 1 : 0] as [number, number]), 0]);
      }
    });
  });

  it("knockout, end of round, new round and respawn clear it all; ghosts never warp", () => {
    const clean = { warp: 0, warpCd: 0, onWarp: false };
    const w = arrived();
    data(w).protect = 0;
    burn(w, B, 2);
    tick(w);
    expect(data(w)).toMatchObject({ dead: true, ...clean });
    tick(w, {}, 10); // the ghost stays over the tile
    expect([at(w), data(w).warp]).toEqual([mid(B), 0]);
    Object.assign(data(w), { warpCd: 5, onWarp: true, respawn: 1 });
    tick(w);
    expect(data(w)).toMatchObject({ dead: false, ...clean });

    const end = field();
    tick(end);
    expect(data(end).warp).toBe(TRANSIT);
    rd(end).ticksLeft = 1;
    tick(end);
    expect([rd(end).phase, data(end)]).toMatchObject(["results", clean]);
    Object.assign(data(end), { warp: 3, warpCd: 5, onWarp: true });
    rd(end).ticksLeft = 1;
    tick(end);
    expect([rd(end).phase, data(end)]).toMatchObject(["play", clean]);
  });

  describe("bots", () => {
    it("idle in transit, and then walk on; on a tile with a brick in reach they do not press but leave", () => {
      for (let n = 0; n < 14; n++) {
        const w = field({ bot: [...A] });
        setTile(w, 5, 5, "b");
        setTile(w, 9, 7, "b");
        const seen = new Set<string>();
        for (let t = 0; t < 60; t++) {
          const inp = rules.bot!(w, "bot", n);
          if (data(w, "bot").warp > 0) expect(inp).toEqual(idle);
          if (rd(w).warps.includes(idx(cellOf(pl(w, "bot").x), cellOf(pl(w, "bot").y)))) expect(inp.action).toBe(false);
          tick(w, { bot: inp });
          seen.add(String([cellOf(pl(w, "bot").x), cellOf(pl(w, "bot").y)]));
        }
        expect(seen.size).toBeGreaterThan(2);
        expect(data(w, "bot").deaths).toBe(0);
      }
    });

    it("do not aim at a rival in transit, alive or as ghosts, nor hold a revenge bomb over a tile", () => {
      const w = field({ bot: [5, 5], v: [...A] });
      const presses = () => Array.from({ length: 7 }, (_, t) => { w.tick = 700 + t; return rules.bot!(w, "bot", 0).action; }).includes(true);
      rd(w).warps = [idx(9, 9), idx(5, 3)];
      put(w, "v", 5, 3);
      expect(presses()).toBe(true);
      data(w, "v").warp = 3;
      expect(presses()).toBe(false);
      Object.assign(data(w, "bot"), { dead: true, respawn: 40, revenge: 40 });
      put(w, "bot", 5, 4);
      expect(rules.bot!(w, "bot", 0).action).toBe(false);
      data(w, "v").warp = 0;
      expect(rules.bot!(w, "bot", 0).action).toBe(true);
      put(w, "bot", 5, 3); // over the tile
      const inp = rules.bot!(w, "bot", 0);
      expect([inp.action, inp.dx !== 0 || inp.dy !== 0]).toEqual([false, true]);
    });

    it("on land that sinks, on a tile, one does not press in vain but gets to the core", () => {
      const w = field({ bot: [...A] });
      Object.assign(data(w, "bot"), { onWarp: true, home: -1 });
      rd(w).tiles = [...rd(w).tiles].map((t, i) => (t === "." && ringOf(i % config.cols, Math.floor(i / config.cols)) === 4 ? "b" : t)).join("");
      rd(w).sinkIn = 10 * config.tickHz;
      while (rd(w).sunk < config.sinkMaxRings) {
        const inp = rules.bot!(w, "bot", 1);
        if (rd(w).warps.includes(idx(cellOf(pl(w, "bot").x), cellOf(pl(w, "bot").y)))) expect(inp.action).toBe(false);
        tick(w, { bot: inp });
      }
      expect(data(w, "bot").deaths).toBe(0);
    });

    const go = (w: World, n = 1) => { const inp = rules.bot!(w, "bot", n); tick(w, { bot: inp }); return inp; };
    /** The bot at the end of a corridor of two cells, whose only way out is the tile A; `end` closes it behind the bot. */
    function corridor(end: string): World {
      const w = field({ bot: [5, 5] });
      for (const [x, y] of [[2, 5], [3, 4], [3, 6], [5, 4], [5, 6]]) setTile(w, x, y, "#");
      setTile(w, 6, 5, end);
      Object.assign(data(w, "bot"), { home: -1 });
      return w;
    }

    it("flee over a tile when that is the only way out of the fire, and get off the twin", () => {
      const run = (over: (w: World) => void) => {
        const w = corridor(".");
        lay(w, 6, 5, { fuse: 40 });
        over(w);
        let warped = false;
        for (let t = 0; t < 60; t++) { go(w); warped ||= data(w, "bot").warp > 0; }
        return [warped, data(w, "bot").deaths];
      };
      expect(run(() => {})).toEqual([true, 0]);
      expect(run((w) => { rd(w).warps = []; setTile(w, ...A, "#"); })).toEqual([false, 1]); // there is no other way
    });

    it("do not warp into a fire that outlasts the grace, whether they flee or not", () => {
      const round = [B, ...DIRS.map(([dx, dy]) => [B[0] + dx, B[1] + dy] as const)]; // the twin and all around it
      const first = (burning: number) => {
        const w = corridor(".");
        lay(w, 6, 5, { fuse: 40 });
        for (const c of round) burn(w, c, burning);
        return rules.bot!(w, "bot", 1).dx;
      };
      // Two steps and the transit: out after 21 ticks, safe until tick 30.
      expect([first(1), first(28), first(32), first(1e6)]).toEqual([-1, -1, 0, 0]);
      for (let n = 0; n < 8; n++) {
        const w = corridor("#");
        for (const c of round) burn(w, c);
        for (let t = 0; t < 200; t++) { go(w, n); expect(data(w, "bot").warp).toBe(0); }
      }
    });

    it("bomb where a warp tile is the way out, and only when they can take it by then", () => {
      const presses = (over: (w: World) => void = () => {}) => {
        const w = corridor("b");
        over(w);
        return Array.from({ length: 7 }, (_, t) => { w.tick = 700 + t; return rules.bot!(w, "bot", 0).action; }).includes(true);
      };
      expect(presses()).toBe(true);
      expect(presses((w) => { data(w, "bot").warpCd = COOLDOWN; })).toBe(false);
      expect(presses((w) => { for (const [dx, dy] of DIRS) setTile(w, B[0] + dx, B[1] + dy, "#"); })).toBe(false);
      const w = corridor("b");
      while (rd(w).tiles[idx(6, 5)] === "b" && w.tick < 200) go(w, 0);
      expect([tileAt(rd(w), 6, 5), data(w, "bot").deaths]).toEqual([".", 0]);
    });

    it("walk straight off the tile they come out on, not into a dead end, and do not go back", () => {
      const ways = new Set<string>();
      for (const extraIn of [0, 60]) for (let n = 0; n < 12; n++) {
        const w = field({ bot: [...A] });
        setTile(w, 9, 7, "#"); // (10,7), left of the twin, is a dead end now
        tick(w, {}, 1 + TRANSIT);
        expect(at(w, "bot")).toEqual(mid(B));
        Object.assign(data(w, "bot"), { bombs: extraIn ? 0 : 1, extraIn });
        const { dx, dy } = go(w, n);
        expect(Math.abs(dx) + Math.abs(dy)).toBe(1);
        expect(dx).not.toBe(-1);
        ways.add(String([dx, dy]));
        for (let t = 1; t < 5; t++) { const inp = go(w, n); if (t < 4) expect([inp.dx, inp.dy]).toEqual([dx, dy]); }
        for (let t = 5; t < COOLDOWN + 20; t++) {
          expect([cellOf(pl(w, "bot").x), cellOf(pl(w, "bot").y)]).not.toEqual([...B]);
          go(w, n);
        }
      }
      expect(ways.size).toBeGreaterThan(1); // not all the same way
    });

    it("get out of a dead end behind a tile, as soon as they may warp", () => {
      for (const over of [{}, { warpCd: 20 }, { bombs: 0, extraIn: 60 }]) for (let n = 0; n < 7; n++) {
        const w = field({ bot: [4, 5] });
        rd(w).warps = [idx(5, 5), idx(9, 7)];
        setTile(w, 3, 5, WATER);
        w.tick = 500;
        Object.assign(data(w, "bot"), { home: -1, warpedAt: 499, ...over });
        let t = 0;
        while (data(w, "bot").warp === 0 && t < 100) { go(w, n); t++; }
        expect(t).toBeLessThan(30);
        for (let k = 0; k < 20; k++) go(w, n);
        expect([cellOf(pl(w, "bot").x), cellOf(pl(w, "bot").y)]).not.toEqual([10, 7]); // the dead end on the other side
      }
    });

    it("left in peace they warp now and then, with a rest of 4 s or more in between", () => {
      let warps = 0;
      const rests: number[] = [];
      for (let n = 0; n < 6; n++) {
        const w = field({ bot: [5, 5] });
        noPotato(w);
        for (let t = 0; t < 60 * config.tickHz; t++) {
          const { warpedAt } = data(w, "bot");
          go(w, n);
          if (data(w, "bot").warp !== TRANSIT) continue;
          warps++;
          if (warpedAt) rests.push(w.tick - warpedAt);
        }
      }
      expect(warps).toBeGreaterThan(6);
      expect(Math.min(...rests)).toBeGreaterThanOrEqual(4 * config.tickHz);
    });

    it("twelve of them warp all through a round, and none that lives stands still for long", () => {
      const ids = Array.from({ length: 12 }, (_, i) => `bot:${i + 1}`);
      const seeds = [1, 2, 3];
      let early = 0, late = 0, longest = 0;
      for (const seed of seeds) {
        const w = createWorld(seed);
        rules.init!(w);
        for (const id of ids) joinPlayer(w, rules, id, id);
        const still = new Map<string, number>();
        while (rd(w).phase === "play") {
          const inputs = Object.fromEntries(ids.map((id, i) => [id, rules.bot!(w, id, i + 1)]));
          tick(w, inputs);
          for (const p of bodies<PlayerData>(w, "player")) {
            if (p.data.warp === TRANSIT) rd(w).sunk > 0 ? late++ : early++;
            still.set(p.id, p.data.dead || p.data.warp || p.vx || p.vy ? 0 : (still.get(p.id) ?? 0) + 1);
            longest = Math.max(longest, still.get(p.id)!);
          }
        }
      }
      // Measured over 40 rounds: 23 in the minute before the collapse, 63 in the two after; longest standstill 9.9 s, 75 s when bots kept off the tiles.
      expect(early / seeds.length).toBeGreaterThan(10);
      expect(late / seeds.length).toBeGreaterThan(20);
      expect(longest).toBeLessThan(12 * config.tickHz);
    }, 20000);
  });
});

describe("shockwave", () => {
  /** a's bomb at (5,5), range 2, goes off with a at (9,9) and v at (8,5), just beyond the right arm's tip. */
  function shock(prepare: (w: World) => void = () => {}): World {
    const w = arena({ a: [5, 5], v: [8, 5] });
    tick(w, { a: bomb });
    put(w, "a", 9, 9);
    prepare(w);
    bombs(w)[0].data.fuse = 1;
    tick(w);
    expect(blasts(w).length).toBeGreaterThan(0);
    return w;
  }
  const at = (w: World, id: string) => [pl(w, id).x, pl(w, id).y];
  const cell = (cx: number, cy: number) => [centre(cx), centre(cy)];

  it("shoves a player just beyond a full-range arm one cell away, then the effect runs out", () => {
    const w = shock((w) => { pl(w, "v").x += 7; }); // off centre: ends on the centre
    const v = pl(w, "v");
    expect(at(w, "v")).toEqual(cell(9, 5));
    expect([v.data.dead, v.data.shoved]).toEqual([false, SHOVE_TICKS - 1]); // counted down once already
    tick(w, {}, SHOVE_TICKS);
    expect(v.data.shoved).toBe(0);
    expect(at(w, "v")).toEqual(cell(9, 5)); // one push per blast
  });

  it("works in all four directions and not for players further out", () => {
    for (const [from, to] of [[[2, 5], [1, 5]], [[5, 2], [5, 1]], [[5, 8], [5, 9]], [[9, 5], [9, 5]]] as [number, number][][]) {
      const w = shock((w) => put(w, "v", ...from));
      expect({ from, at: at(w, "v") }).toEqual({ from, at: cell(...to) });
    }
  });

  it("into water: drowned, one knockout for the bomber", () => {
    const w = shock((w) => setTile(w, 9, 5, WATER));
    const v = pl(w, "v").data, a = pl(w, "a").data;
    expect([v.dead, v.drowned, v.deaths, v.killer, v.shoved]).toEqual([true, true, 1, "a", 0]);
    expect(a.pend).toBe(1);
    bank(w, "a");
    expect([a.ko, a.score]).toEqual([1, 1]);
  });

  it("in a chain reaction the drowning is the starter's knockout, whoever's bomb shoves", () => {
    const w = arena({ a: [3, 5], b: [5, 5], v: [8, 5] });
    tick(w, { a: bomb, b: bomb });
    put(w, "a", 9, 9);
    put(w, "b", 11, 9);
    setTile(w, 9, 5, WATER);
    bombs(w).find((x) => x.data.owner === "a")!.data.fuse = 1;
    tick(w); // b's bomb does the shoving
    expect(pl(w, "v").data.drowned).toBe(true);
    expect([tally(w, "a"), tally(w, "b")]).toEqual([[0, 0, 1], [0, 0, 0]]);
  });

  it("an arm cut short has no shockwave", () => {
    const cut: [string, (w: World) => void][] = [
      ["brick at the tip", (w) => setTile(w, 7, 5, "b")],
      ["brick before the tip", (w) => setTile(w, 6, 5, "b")],
      ["pillar", (w) => setTile(w, 7, 5, "#")],
      ["water", (w) => setTile(w, 7, 5, WATER)],
    ];
    for (const [name, prepare] of cut) {
      const w = shock(prepare);
      expect({ name, at: at(w, "v"), shoved: pl(w, "v").data.shoved }).toEqual({ name, at: cell(8, 5), shoved: 0 });
    }
  });

  it("a wall, brick or bomb behind the player holds them in place", () => {
    const block: [string, (w: World) => void][] = [
      ["wall", (w) => setTile(w, 9, 5, "#")],
      ["brick", (w) => setTile(w, 9, 5, "b")],
      ["bomb", (w) => { put(w, "v", 9, 5); tick(w, { v: bomb }); put(w, "v", 8, 5); }],
    ];
    for (const [name, prepare] of block) {
      const w = shock(prepare);
      const v = pl(w, "v");
      expect({ name, at: at(w, "v"), shoved: v.data.shoved, dead: v.data.dead }).toEqual({ name, at: cell(8, 5), shoved: 0, dead: false });
    }
  });

  it("shoved into water by the own bomb: drowned without credit", () => {
    const w = shock((w) => { put(w, "v", 11, 11); put(w, "a", 8, 5); setTile(w, 9, 5, WATER); });
    const a = pl(w, "a").data;
    expect([a.dead, a.drowned, a.killer]).toEqual([true, true, ""]);
    expect(tally(w, "a")).toEqual([0, 0, 0]);
  });

  it("spawn-protected players are shoved over land but not into water", () => {
    const land = shock((w) => { pl(w, "v").data.protect = 20; });
    expect(at(land, "v")).toEqual(cell(9, 5));
    const sea = shock((w) => { pl(w, "v").data.protect = 20; setTile(w, 9, 5, WATER); });
    expect(at(sea, "v")).toEqual(cell(8, 5));
    expect([pl(sea, "v").data.dead, pl(sea, "v").data.shoved, pl(sea, "a").data.pend]).toEqual([false, 0, 0]);
  });

  it("a player inside another blast of the chain reaction burns there instead of being shoved", () => {
    const w = arena({ a: [5, 3], b: [7, 3], v: [8, 3] });
    tick(w, { a: bomb, b: bomb });
    put(w, "a", 9, 9);
    put(w, "b", 11, 9);
    bombs(w).find((x) => x.data.owner === "b")!.data.fuse = 1; // b's first, so a's arm then runs its full range
    setTile(w, 9, 3, WATER);
    tick(w);
    expect([pl(w, "v").data.dead, pl(w, "v").data.drowned, pl(w, "b").data.pend]).toEqual([true, false, 1]);
  });
});

describe("shoulder shove", () => {
  const COOLDOWN = config.shoulderCooldownTicks;
  const WINDOW = config.shoulderCreditTicks;
  const press: Input = { ...right, action: true };
  const pressLeft: Input = { dx: -1, dy: 0, action: true };
  const data = (w: World, id: string) => pl(w, id).data;
  const cell = (w: World, id: string) => [cellOf(pl(w, id).x), cellOf(pl(w, id).y)];
  const mid = (w: World, id: string) => [pl(w, id).x, pl(w, id).y];

  /** a at (3,5) with v right of them, c far away; nobody spills a bomb. */
  function face(more: Record<string, [number, number]> = {}): World {
    const w = arena({ a: [3, 5], v: [4, 5], c: [13, 11], ...more });
    data(w, "v").bombs = 0;
    return w;
  }
  /** A blast of `owner` that burns one cell in the next `ticks` ticks. */
  const fire = (w: World, owner: string, cx: number, cy: number, ticks = 1) =>
    spawn<BlastData>(w, { kind: "blast", x: centre(cx), y: centre(cy), r: 1, data: { owner, ticksLeft: ticks + 1, cx, cy, up: 0, down: 0, left: 0, right: 0 } });
  const lay = (w: World, owner: string, cx: number, cy: number, fuse: number) =>
    spawn<BombData>(w, { kind: "bomb", x: centre(cx), y: centre(cy), r: 1, data: { owner, rootOwner: owner, fuse, fuseMax: config.fuseTicks, range: 2, type: "normal", cx, cy } });

  it("a fresh press pushes the rival right in front 2 tiles straight ahead, and drops no bomb", () => {
    for (const [dx, dy] of DIRS) {
      for (const moving of [true, false]) {
        const w = arena({ a: [5, 5], v: [5 + dx, 5 + dy] });
        if (dx === 0) for (const y of [2, 8]) expect(tileAt(rd(w), 5, y)).toBe("."); // column 5 is open all the way
        Object.assign(data(w, "a"), moving ? { fx: -dx, fy: -dy } : { fx: dx, fy: dy }); // input comes before facing
        data(w, "v").charge = 5;
        pl(w, "v").x += 3;
        tick(w, { a: { dx: moving ? dx : 0, dy: moving ? dy : 0, action: true } });
        expect({ dx, dy, moving, v: mid(w, "v") }).toEqual({ dx, dy, moving, v: [centre(5 + 3 * dx), centre(5 + 3 * dy)] });
        expect(bombs(w)).toEqual([]);
        expect(data(w, "v")).toMatchObject({ dead: false, charge: 0, shoved: SHOVE_TICKS - 1, shovedBy: "a", shovedIn: WINDOW, hitBy: "a" });
        expect(data(w, "a")).toMatchObject({ shoveCd: COOLDOWN, shovedBy: "", bombs: 1, charge: 0 });
        while (data(w, "v").shoved > 0) { expect(data(w, "v").shovedBy).toBe("a"); tick(w); }
      }
    }
  });

  it("with a diagonal input the longer axis counts", () => {
    const w = arena({ a: [5, 5], v: [6, 5], u: [5, 6] });
    tick(w, { a: { dx: 0.5, dy: 0.8, action: true } });
    expect([cell(w, "v"), cell(w, "u")]).toEqual([[6, 5], [5, 8]]);
  });

  it("also a rival on the same tile, and only the nearest of several; on a tie the one with the lower id", () => {
    const w = arena({ a: [5, 5], u: [6, 5], v: [5, 5] });
    tick(w, { a: press });
    expect([cell(w, "v"), cell(w, "u")]).toEqual([[7, 5], [6, 5]]);
    for (const order of ["auv", "vua"]) {
      const at: Record<string, [number, number]> = { a: [5, 5], u: [6, 5], v: [6, 5] };
      const tie = arena(Object.fromEntries([...order].map((id) => [id, at[id]])));
      tick(tie, { a: press });
      expect({ order, u: cell(tie, "u"), v: cell(tie, "v") }).toEqual({ order, u: [8, 5], v: [6, 5] });
    }
  });

  it("a wall, pillar, brick or bomb behind the first tile stops them after 1; an open crater does not", () => {
    const things: [string, (w: World) => void, number][] = [
      ["wall", (w) => setTile(w, 6, 5, "#"), 5],
      ["sealed crater", (w) => setTile(w, 6, 5, PILLAR), 5],
      ["brick", (w) => setTile(w, 6, 5, "b"), 5],
      ["bomb", (w) => { lay(w, "c", 6, 5, 40); }, 5],
      ["crater", (w) => setTile(w, 5, 5, CRATER), 6],
    ];
    for (const [name, prepare, x] of things) {
      const w = face();
      prepare(w);
      tick(w, { a: press });
      expect({ name, v: cell(w, "v"), cd: data(w, "a").shoveCd }).toEqual({ name, v: [x, 5], cd: COOLDOWN });
    }
  });

  it("with no room for the first tile the press drops the bomb and costs no cooldown", () => {
    const things: [string, (w: World) => void][] = [
      ["wall", (w) => setTile(w, 5, 5, "#")],
      ["sealed crater", (w) => setTile(w, 5, 5, PILLAR)],
      ["brick", (w) => setTile(w, 5, 5, "b")],
      ["bomb", (w) => { lay(w, "c", 5, 5, 40); }],
    ];
    for (const [name, prepare] of things) {
      const w = face();
      prepare(w);
      tick(w, { a: press });
      expect({ name, v: cell(w, "v"), cd: data(w, "a").shoveCd, by: data(w, "v").shovedBy }).toEqual({ name, v: [4, 5], cd: 0, by: "" });
      expect(bombs(w).filter((b) => b.data.owner === "a").length).toBe(1);
    }
  });

  it("a rival elsewhere, a ghost, one under protection or in transit: an ordinary press", () => {
    const cases: [string, (w: World) => void][] = [
      ["behind", (w) => put(w, "v", 2, 5)],
      ["beside", (w) => put(w, "v", 3, 4)],
      ["two tiles ahead", (w) => put(w, "v", 5, 5)],
      ["ghost", (w) => Object.assign(data(w, "v"), { dead: true, respawn: 30 })],
      ["protected", (w) => { data(w, "v").protect = 1; }],
      ["in transit", (w) => { data(w, "v").warp = 3; }],
    ];
    for (const [name, prepare] of cases) {
      const w = face();
      prepare(w);
      const before = mid(w, "v");
      tick(w, { a: press });
      expect({ name, v: mid(w, "v"), bombs: bombs(w).length, cd: data(w, "a").shoveCd }).toEqual({ name, v: before, bombs: 1, cd: 0 });
    }
    const w = face(); // the same scene without any of that is a shove
    tick(w, { a: press });
    expect([cell(w, "v"), bombs(w).length]).toEqual([[6, 5], 0]);
  });

  it("neither a ghost nor a player in transit shoves", () => {
    const ghost = face();
    Object.assign(data(ghost, "a"), { dead: true, respawn: 30, revenge: 20 });
    tick(ghost, { a: press });
    expect([cell(ghost, "v"), bombs(ghost).map((b) => b.data.type)]).toEqual([[4, 5], [REVENGE_BOMB]]);
    const transit = face();
    data(transit, "a").warp = 3;
    tick(transit, { a: press });
    expect([cell(transit, "v"), bombs(transit).length, data(transit, "a").shoveCd]).toEqual([[4, 5], 0, 0]);
  });

  it("the next one is possible exactly 75 ticks later; until then a press is a bomb", () => {
    expect(COOLDOWN).toBe(75);
    for (const [wait, shoves] of [[COOLDOWN - 1, false], [COOLDOWN, true]] as const) {
      const w = face();
      tick(w, { a: press }); // tick 0
      tick(w, {}, wait - 1);
      put(w, "a", 3, 5);
      put(w, "v", 4, 5);
      tick(w, { a: press }); // tick `wait`
      expect({ wait, v: cell(w, "v"), bombs: bombs(w).length }).toEqual({ wait, v: [shoves ? 6 : 4, 5], bombs: shoves ? 0 : 1 });
    }
  });

  it("the cooldown runs down as a ghost, through the respawn and in transit", () => {
    const w = face();
    tick(w, { a: press });
    Object.assign(data(w, "a"), { dead: true, respawn: 10 });
    tick(w, {}, 20);
    expect(data(w, "a")).toMatchObject({ dead: false, shoveCd: COOLDOWN - 20 });
    data(w, "a").warp = 3;
    tick(w, {}, 3);
    expect(data(w, "a").shoveCd).toBe(COOLDOWN - 23);
  });

  it("while the own bomb lies on the field the press shoves first, and the next one blows the bomb", () => {
    const w = face();
    const own = lay(w, "a", 9, 9, 40);
    tick(w, { a: press });
    expect([cell(w, "v"), own.data.fuse, own.data.remote]).toEqual([[6, 5], 39, undefined]);
    tick(w);
    tick(w, { a: bomb });
    expect([own.data.fuse, own.data.remote]).toEqual([1, true]);
  });

  it("holding the button after it neither drops nor charges nor blows anything; a new press does", () => {
    const w = face();
    tick(w, { a: press });
    for (let t = 0; t < 2 * config.heavyChargeTicks; t++) {
      tick(w, { a: bomb });
      expect([bombs(w).length, data(w, "a").charge]).toEqual([0, 0]);
    }
    tick(w);
    tick(w, { a: bomb });
    expect([bombs(w).length, data(w, "a").charge]).toEqual([1, 1]);
  });

  it("two players facing each other shove each other in the same tick, whoever joined first", () => {
    for (const order of ["av", "va"]) {
      const at: Record<string, [number, number]> = { a: [5, 5], v: [6, 5] };
      const w = arena(Object.fromEntries([...order].map((id) => [id, at[id]])));
      tick(w, { a: press, v: pressLeft });
      expect({ order, a: cell(w, "a"), v: cell(w, "v") }).toEqual({ order, a: [3, 5], v: [8, 5] });
      expect([data(w, "a").shovedBy, data(w, "v").shovedBy, bombs(w).length]).toEqual(["v", "a", 0]);
      // Both into the sea: a knockout each, and the consumed press drops no revenge bomb.
      const sea = arena(Object.fromEntries([...order].map((id) => [id, at[id]])));
      setTile(sea, 4, 5, WATER);
      setTile(sea, 7, 5, WATER);
      tick(sea, { a: press, v: pressLeft });
      for (const id of ["a", "v"]) expect(data(sea, id)).toMatchObject({ dead: true, drowned: true, pend: 1, held: true });
      expect(bombs(sea)).toEqual([]);
    }
  });

  it("two shovers of one player: the nearer one shoves, the other's press is an ordinary one, whoever joined first", () => {
    for (const order of ["abv", "vba"]) {
      const at: Record<string, [number, number]> = { a: [4, 5], b: [6, 5], v: [5, 5] };
      const w = arena(Object.fromEntries([...order].map((id) => [id, at[id]])));
      pl(w, "b").x -= 5;
      tick(w, { a: press, b: pressLeft });
      expect({ order, v: cell(w, "v"), by: data(w, "v").shovedBy }).toEqual({ order, v: [3, 5], by: "b" });
      expect([data(w, "a").shoveCd, data(w, "b").shoveCd, bombs(w).map((b) => b.data.owner)]).toEqual([0, COOLDOWN, ["a"]]);
      const tie = arena(Object.fromEntries([...order].map((id) => [id, at[id]])));
      tick(tie, { a: press, b: pressLeft }); // equally near: the lower id
      expect({ order, v: cell(tie, "v"), by: data(tie, "v").shovedBy }).toEqual({ order, v: [7, 5], by: "a" });
    }
  });

  it("into the sea: drowned, a knockout for the shover", () => {
    for (const x of [5, 6]) {
      const w = face();
      setTile(w, x, 5, WATER);
      tick(w, { a: press });
      expect(data(w, "v")).toMatchObject({ dead: true, drowned: true, killer: "a", hitBy: "a", shoved: 0, shovedBy: "", shovedIn: 0 });
      expect([cell(w, "v"), data(w, "a").pend, data(w, "a").koRange]).toEqual([[x, 5], 1, 1]);
    }
  });

  it("into a blast: they stop in the first burning tile and burn for the shover, pot, range and refund included, whoever's blast it is", () => {
    for (const owner of ["c", "v", "a"]) {
      const w = face();
      fire(w, owner, 5, 5);
      Object.assign(data(w, "v"), { pend: 3, pendIn: 50 });
      Object.assign(data(w, "a"), { bombs: 0, extraIn: 100 });
      tick(w, { a: press });
      expect({ owner, v: cell(w, "v") }).toEqual({ owner, v: [5, 5] });
      expect(data(w, "v")).toMatchObject({ dead: true, drowned: false, killer: "a", hitBy: "a", pend: 0, shovedBy: "", shovedIn: 0 });
      expect(data(w, "a")).toMatchObject({ pend: 3, koRange: 1, extraIn: 100 - 1 - config.koRefundTicks });
      expect([data(w, "c").pend, data(w, "c").koRange]).toEqual([0, 0]);
    }
  });

  it("a blast 14 ticks after the shove still counts for the shover, one 15 ticks after it for its owner", () => {
    expect(WINDOW).toBe(15);
    for (const owner of ["c", "v"]) {
      for (const [after, scorer] of [[WINDOW - 1, "a"], [WINDOW, owner]] as const) {
        const w = face();
        const b = lay(w, owner, 6, 4, 99); // beside where v ends up
        setTile(w, 6, 4, ".");
        tick(w, { a: press });
        tick(w, {}, after - 1);
        expect([cell(w, "v"), data(w, "v").shovedIn]).toEqual([[6, 5], WINDOW - after + 1]);
        b.data.fuse = 1;
        tick(w);
        expect({ owner, after, dead: data(w, "v").dead, killer: data(w, "v").killer }).toEqual({ owner, after, dead: true, killer: scorer === "v" ? "" : scorer });
        expect([data(w, "a").pend, data(w, "c").pend]).toEqual([scorer === "a" ? 1 : 0, scorer === "c" ? 1 : 0]);
      }
    }
  });

  it("a shield broken, or a shockwave's push, within that time is the shover's hit too", () => {
    const w = face();
    data(w, "v").shield = true;
    tick(w, { a: press });
    data(w, "v").hitBy = "";
    fire(w, "c", 6, 5);
    tick(w);
    expect(data(w, "v")).toMatchObject({ dead: false, shield: false, hitBy: "a" });

    for (const [wait, scorer] of [[1, "a"], [WINDOW, "c"]] as const) {
      const wave = face();
      tick(wave, { a: press });
      tick(wave, {}, wait - 1);
      put(wave, "a", 1, 9);
      setTile(wave, 7, 5, WATER);
      lay(wave, "c", 3, 5, 1); // its right arm ends at (5,5), beside v
      tick(wave);
      expect({ wait, killer: data(wave, "v").killer, drowned: data(wave, "v").drowned }).toEqual({ wait, killer: scorer, drowned: true });
    }
  });

  it("when the shover has left, the blast counts for its owner", () => {
    const w = face();
    tick(w, { a: press });
    leavePlayer(w, rules, "a");
    fire(w, "c", 6, 5);
    tick(w);
    expect([data(w, "v").killer, data(w, "c").pend]).toEqual(["c", 1]);
  });

  it("counts as a hit when the ring sinks later; a crater that opens under them scores for nobody", () => {
    const ring = face();
    noCraters(ring);
    tick(ring, { a: press });
    tick(ring, {}, 5 * WINDOW);
    put(ring, "a", 5, 5);
    put(ring, "v", 1, 5);
    rd(ring).sinkIn = 1;
    tick(ring);
    expect([data(ring, "v").drowned, data(ring, "v").killer, data(ring, "a").pend]).toEqual([true, "a", 1]);

    const pit = face();
    tick(pit, { a: press });
    Object.assign(rd(pit), { crater: idx(6, 5), craterIn: 1 });
    tick(pit);
    expect([data(pit, "v").dead, data(pit, "v").killer, data(pit, "a").pend]).toEqual([true, "", 0]);
  });

  it("a swap ends the shover's claim, and so do the results; a new round starts ready to shove", () => {
    const swap = face();
    tick(swap, { a: press });
    Object.assign(data(swap, "c"), { lead: true, ko: 1 });
    spawn<PickupData>(swap, { id: SWAP_ID, kind: "pickup", x: centre(6), y: centre(5), r: 12, data: { type: SWAP_PICKUP, cx: 6, cy: 5 } });
    tick(swap);
    expect(cell(swap, "v")).toEqual([13, 11]);
    expect(data(swap, "v")).toMatchObject({ shovedBy: "", shovedIn: 0, shoved: 0 });

    const w = face();
    rd(w).ticksLeft = 2;
    tick(w, { a: press });
    expect(data(w, "v")).toMatchObject({ shovedBy: "a", shovedIn: WINDOW });
    tick(w);
    expect(rd(w).phase).toBe("results");
    expect(data(w, "v")).toMatchObject({ shovedBy: "", shovedIn: 0, shoved: 0 });
    put(w, "a", 3, 5);
    put(w, "v", 4, 5);
    tick(w, { a: press }); // nobody shoves during the results
    expect(cell(w, "v")).toEqual([4, 5]);
    expect(data(w, "a").shoveCd).toBeGreaterThan(0);
    rd(w).ticksLeft = 1;
    tick(w);
    expect([rd(w).phase, data(w, "a").shoveCd]).toEqual(["play", 0]);
  });

  it("a rival in a burning blast is not saved by a shove: the press is an ordinary one; under protection they never were a target", () => {
    const w = face();
    fire(w, "c", 4, 5);
    tick(w, { a: press });
    expect(data(w, "v")).toMatchObject({ dead: true, killer: "c", shovedBy: "" });
    expect([cell(w, "v"), data(w, "a").shoveCd, bombs(w).map((b) => b.data.owner)]).toEqual([[4, 5], 0, ["a"]]);
    // Someone else within reach still is one.
    const two = arena({ a: [3, 5], v: [4, 5], u: [3, 5] });
    data(two, "v").bombs = 0;
    data(two, "u").bombs = 0;
    pl(two, "a").x += 5;
    pl(two, "v").x -= 20; // nearer than u, but burning
    pl(two, "u").x -= 20;
    fire(two, "c", 4, 5);
    tick(two, { a: press });
    expect([data(two, "v").killer, cell(two, "u"), data(two, "u").killer]).toEqual(["c", [4, 5], "a"]);
  });

  describe("bots", () => {
    const NS = Array.from({ length: 60 }, (_, i) => i);
    /** What the bot does when it is its turn for any kind of shove. */
    const ask = (w: World, n = 1) => { w.tick = 1200 - 7 * n; return rules.bot!(w, "a", n); };
    const play = (w: World, n = 1) => { const inp = ask(w, n); tick(w, { a: inp }); return inp; };
    /** The bot a at (5,5), facing `f`, with v beside it on the right; nothing else is going on. */
    function meet(f: readonly [number, number] = [1, 0]): World {
      const w = arena({ a: [5, 5], v: [6, 5], c: [13, 11] });
      noSink(w);
      noCraters(w);
      rd(w).speedIn = 1e9;
      Object.assign(data(w, "a"), { fx: f[0], fy: f[1] });
      Object.assign(data(w, "v"), { bombs: 0, extraIn: 1e9 });
      return w;
    }

    it("shove a rival into the sea, whichever way they face, and stand still if it is the right one", () => {
      for (const [dx, dy] of DIRS) {
        for (const [fx, fy] of DIRS) {
          const w = meet([fx, fy]);
          put(w, "v", 5 + dx, 5 + dy);
          setTile(w, 5 + 2 * dx, 5 + 2 * dy, WATER);
          for (const n of NS) expect(ask(w, n)).toEqual(dx === fx && dy === fy ? bomb : { dx, dy, action: true });
          play(w);
          expect(data(w, "v")).toMatchObject({ dead: true, drowned: true, killer: "a" });
        }
      }
    });

    it("into a burning cell and into one that burns within the second, for the credit; a tick later than that it is no reason", () => {
      const now = meet();
      fire(now, "c", 8, 5);
      for (const n of NS) expect(ask(now, n).action).toBe(true);
      play(now);
      expect(data(now, "v")).toMatchObject({ dead: true, killer: "a" });
      const out = meet(); // its last tick: nobody burns there any more
      fire(out, "c", 8, 5, 0);
      expect(NS.some((n) => !ask(out, n).action)).toBe(true);

      for (const [fuse, always] of [[WINDOW, true], [WINDOW + 1, false]] as const) {
        const w = meet();
        lay(w, "c", 8, 3, fuse); // its arm ends at (8,5), if (8,4) is open
        setTile(w, 8, 4, ".");
        expect({ fuse, always: NS.every((n) => ask(w, n).action) }).toEqual({ fuse, always });
        if (!always) continue;
        play(w);
        for (let t = 1; t < WINDOW; t++) play(w);
        expect(data(w, "v")).toMatchObject({ dead: true, killer: "a" });
        expect(data(w, "a").dead).toBe(false);
      }
    });

    it("into the cross of their own bomb, nearly due or not, which they then blow themselves", () => {
      for (const fuse of [12, 28]) {
        const w = meet();
        setTile(w, 8, 4, ".");
        const own = lay(w, "a", 8, 3, fuse);
        for (const n of NS) expect(ask(w, n)).toEqual(bomb);
        play(w);
        expect([cell(w, "v"), own.data.remote]).toEqual([[8, 5], undefined]);
        expect(play(w)).toEqual(idle); // lets go of the button
        expect(play(w)).toEqual(bomb);
        expect(own.data.remote).toBe(true);
        play(w);
        expect([data(w, "v").dead, data(w, "v").killer, data(w, "a").dead]).toEqual([true, "a", false]);
      }
      const young = meet(); // it has to lie there for 1 s first
      setTile(young, 8, 4, ".");
      lay(young, "a", 8, 3, config.fuseTicks - config.botTriggerWaitTicks + 1);
      expect(NS.some((n) => !ask(young, n).action)).toBe(true);
    });

    it("not when the bomb the rival spills in the fire would reach them", () => {
      const w = meet();
      fire(w, "c", 7, 5);
      expect(ask(w).action).toBe(true);
      Object.assign(data(w, "v"), { bombs: 1, extraIn: 0 });
      for (const n of NS) expect(ask(w, n)).toEqual(idle); // nor by accident, with a press meant to drop their bomb
    });

    it("do not step into fire or a crater for it, but shove from the middle of their tile, or without a step", () => {
      const things: [string, (w: World) => void][] = [
        ["fire", (w) => { fire(w, "c", 6, 5, 5); data(w, "u").protect = 0; }],
        ["crater", (w) => setTile(w, 6, 5, CRATER)],
      ];
      for (const [name, prepare] of things) {
        // u shares the bot's tile and would drown at (7,5); a step to the right from the tile's edge ends on (6,5).
        const at = (px: number, f: readonly [number, number]) => {
          const w = meet(f);
          put(w, "v", 13, 1);
          joinPlayer(w, rules, "u", "u");
          put(w, "u", 5, 5);
          Object.assign(data(w, "u"), { bombs: 0, extraIn: 1e9 });
          setTile(w, 7, 5, WATER);
          prepare(w);
          pl(w, "a").x += px;
          return w;
        };
        const edge = at(18, [0, 1]);
        for (const n of NS) expect({ name, right: ask(edge, n).action && ask(edge, n).dx > 0 }).toEqual({ name, right: false });
        expect({ name, inp: ask(at(18, [1, 0])) }).toEqual({ name, inp: bomb });
        expect({ name, inp: ask(at(0, [0, 1])) }).toEqual({ name, inp: press });
      }
    });

    it("in danger they flee, and press only if the way they run anyway shoves", () => {
      const w = meet();
      lay(w, "c", 5, 3, 20); // its cross reaches the bot, which has several ways out; behind v is the sea
      setTile(w, 5, 4, ".");
      setTile(w, 8, 5, WATER);
      const calmly = ask(w);
      expect(calmly.dx || calmly.dy).not.toBe(0); // it runs: no standing shove
      expect(calmly.action).toBe(calmly.dx === 1);
      const ahead = meet(); // past v is the only way out
      lay(ahead, "c", 5, 3, 20);
      setTile(ahead, 5, 4, ".");
      setTile(ahead, 5, 6, "#");
      setTile(ahead, 4, 5, "#");
      setTile(ahead, 7, 5, WATER);
      expect(ask(ahead)).toEqual(press);
    });

    it("elsewhere only now and then, and never out of a tile about to burn; not under a cooldown or with the button down", () => {
      const often = (w: World) => {
        let k = 0;
        for (const n of NS) for (let t = 0; t < 20; t++) { w.tick = 1200 - 7 * n + 240 * t; if (rules.bot!(w, "a", n).action) k++; }
        return k / NS.length / 20;
      };
      const plain = () => { const w = meet(); Object.assign(data(w, "a"), { bombs: 0, extraIn: 1000 }); return w; }; // no bomb: every press is a shove
      expect(often(plain())).toBeGreaterThan(0.1);
      expect(often(plain())).toBeLessThan(0.3);
      const doomed = plain();
      setTile(doomed, 6, 4, ".");
      lay(doomed, "c", 6, 3, 20);
      expect(often(doomed)).toBe(0);
      const sea = plain();
      setTile(sea, 7, 5, WATER);
      expect(often(sea)).toBe(1);
      data(sea, "a").shoveCd = 2;
      expect(often(sea)).toBe(0);
      data(sea, "a").shoveCd = 1; // over by the time the press counts
      expect(often(sea)).toBe(1);
      data(sea, "a").held = true;
      expect(often(sea)).toBe(0);
    });

    it("look for a shove into the sea on one tick in 240 only, into fire or their own bomb's cross on one in 12, each bot on ticks of its own", () => {
      const turns = (prepare: (w: World) => void, n: number) => {
        const w = meet();
        Object.assign(data(w, "a"), { bombs: 0, extraIn: 1000 }); // no bomb to drop: every press is a shove
        prepare(w);
        const out: number[] = [];
        for (let t = 0; t < 480; t++) { w.tick = 1200 + t; if (rules.bot!(w, "a", n).action) out.push(t); }
        return out;
      };
      const kinds: [string, (w: World) => void, number][] = [
        ["sea", (w) => setTile(w, 7, 5, WATER), 240],
        ["fire", (w) => { fire(w, "c", 8, 5); }, 12],
        ["own bomb", (w) => { setTile(w, 8, 4, "."); lay(w, "a", 8, 3, 28); }, 12],
      ];
      for (const [name, prepare, every] of kinds) {
        const [one, two] = [1, 2].map((n) => turns(prepare, n).filter((t, _, all) => all.includes((t + every) % 480))); // without those for the fun of it
        expect({ name, n: one.length }).toEqual({ name, n: 480 / every });
        expect(one.every((t) => t % every === one[0])).toBe(true);
        expect(two[0]).not.toBe(one[0]);
      }
    });

    it("shove only with a way off their own cell, for the ghost of whoever burns comes and bombs it", () => {
      for (const [shut, action] of [[false, true], [true, false]] as const) {
        const w = meet();
        Object.assign(data(w, "a"), { bombs: 0, extraIn: 1000 });
        setTile(w, 7, 5, WATER);
        for (const [dx, dy] of DIRS) if (dx !== 1) setTile(w, 5 + dx, 5 + dy, "#");
        if (shut) lay(w, "c", 6, 7, 40); // its arm closes (6,5), the only way out
        setTile(w, 6, 6, ".");
        expect({ shut, action: ask(w).action }).toEqual({ shut, action });
      }
    });

    it("a press for their bomb drops or blows it and shoves nobody: they turn away first, and never throw a rival into the sea with it", () => {
      const bombTurn = (n: number) => { for (let t = 1201; ; t++) if ((t + n * 5) % 7 === 0 && [12, 30].every((k) => (t + n * 7) % k !== 0)) return t; };
      for (const n of [1, 2, 3, 4]) {
        const w = meet();
        setTile(w, 7, 5, WATER);
        w.tick = bombTurn(n);
        const inp = rules.bot!(w, "a", n);
        expect(inp.action && inp.dx !== 1 && (inp.dx !== 0 || inp.dy !== 0)).toBe(true);
        tick(w, { a: inp });
        expect([bombs(w).map((b) => [b.data.owner, b.data.cx, b.data.cy]), cell(w, "v"), data(w, "a").shoveCd]).toEqual([[["a", 5, 5]], [6, 5], 0]);

        const same = meet(); // a rival on the same cell is in the way whichever way they turn, and the sea on every side
        put(same, "v", 5, 5);
        for (const [dx, dy] of DIRS) setTile(same, 5 + 2 * dx, 5 + 2 * dy, WATER);
        same.tick = bombTurn(n);
        expect(rules.bot!(same, "a", n)).toEqual(idle);
        for (const [dx, dy] of DIRS) setTile(same, 5 + 2 * dx, 5 + 2 * dy, "."); // no sea: a shove, and the bomb next time
        expect(rules.bot!(same, "a", n).action).toBe(true);
      }
    });

    it("in a dead end with a bomb on them and no cell in reach that stays safe, they slip out between the blasts", () => {
      const w = meet();
      put(w, "v", 13, 1);
      for (const [dx, dy] of DIRS) if (dx !== 1) setTile(w, 5 + dx, 5 + dy, "#");
      setTile(w, 6, 4, ".");
      lay(w, "c", 6, 3, 15); // burns the way out, (6,5)
      fire(w, "c", 7, 5, 4); // out by the time they get there
      const b = lay(w, "c", 5, 5, 12);
      Object.assign(b.data, { type: REVENGE_BOMB, range: 0 });
      for (let t = 0; t < 30; t++) tick(w, { a: rules.bot!(w, "a", 1) });
      expect([data(w, "a").deaths, cell(w, "a")[0] > 5]).toEqual([0, true]);
    });

    it("about to stop where a rival next to them could shove them into the sea, they stop beside it", () => {
      const at = (sea: boolean, cd = 0) => {
        const w = meet();
        if (sea) setTile(w, 3, 5, WATER); // v on the right would shove the bot into it
        data(w, "v").shoveCd = cd;
        w.tick = 1201; // nobody's turn for anything
        const inp = rules.bot!(w, "a", 1);
        return [inp.dx, inp.dy, inp.action];
      };
      expect(at(false)).toEqual([0, 0, false]);
      expect(at(true)).toEqual([0, -1, false]);
      expect(at(true, 60)).toEqual([0, 0, false]);
    });

    it("in ordinary play they shove, some of it kills, and they still bomb and mostly spare themselves", () => {
      const ids = Array.from({ length: 8 }, (_, i) => `bot:${i + 1}`);
      const rounds = 3;
      let shoves = 0, viaShove = 0, credited = 0, self = 0, drowned = 0, banked = 0;
      const dropped = new Set<string>();
      for (let seed = 1; seed <= rounds; seed++) {
        const w = createWorld(seed);
        rules.init!(w);
        for (const id of ids) joinPlayer(w, rules, id, id);
        for (let t = 0; t < config.roundSeconds * config.tickHz; t++) {
          const was = new Map(bodies<PlayerData>(w, "player").map((p) => [p.id, { ...p.data }]));
          runTick(w, rules, Object.fromEntries(ids.map((id, i) => [id, rules.bot!(w, id, i + 1)])));
          for (const b of bombs(w)) if (b.data.type !== REVENGE_BOMB && b.data.type !== SPILL_BOMB) dropped.add(`${seed} ${b.id}`);
          for (const { id, data: d } of bodies<PlayerData>(w, "player")) {
            if (d.shoveCd === COOLDOWN) shoves++;
            const before = was.get(id)!;
            if (d.deaths === before.deaths) continue;
            if (d.drowned) drowned++;
            if (d.killer) credited++;
            else if (!d.drowned) self++;
            if (d.killer && (before.shovedBy === d.killer || data(w, d.killer).shoveCd === COOLDOWN)) viaShove++;
          }
        }
        for (const p of bodies<PlayerData>(w, "player")) banked += p.data.ko; // the round is over, the pots are settled
      }
      // Measured over 40 rounds of 8 bots, per round (in brackets: the range of 16 other sets of three): 47 shoves (41 to 54), 17 knockouts
      // by them, 83 knockouts (73 to 88), 9 of them drownings (4 to 10), 6 by themselves (5 to 10), 37 banked (29 to 43), 128 bombs (124 to 134).
      const per = (n: number) => n / rounds;
      expect(per(shoves)).toBeGreaterThan(24);
      expect(per(shoves)).toBeLessThan(80);
      expect(per(viaShove)).toBeGreaterThan(8);
      expect(per(dropped.size)).toBeGreaterThan(105);
      expect(per(credited + self)).toBeLessThan(105);
      expect(per(drowned)).toBeLessThan(16);
      expect(per(self)).toBeLessThan(14);
      expect(per(banked)).toBeGreaterThan(22);
    }, 20000);
  });
});

describe("leader", () => {
  const data = (w: World, id: string) => pl(w, id).data;
  const leaders = (w: World) => bodies<PlayerData>(w, "player").filter((p) => p.data.lead).map((p) => p.id);

  /** Four players apart from each other, with the given knockouts; one tick later the leader is known. */
  function field(kos: Record<string, number>): World {
    const w = arena({ a: [3, 3], b: [11, 3], c: [3, 9], d: [11, 9] });
    noSink(w);
    for (const [id, n] of Object.entries(kos)) data(w, id).ko = n;
    tick(w);
    return w;
  }

  /** The victim, alive and unprotected at (7,7), burns in a one-cell blast of `owner` for one tick. */
  function hit(w: World, victim: string, owner: string): void {
    put(w, victim, 7, 7);
    data(w, victim).dead = false;
    const deaths = data(w, victim).deaths;
    spawn<BlastData>(w, { kind: "blast", x: centre(7), y: centre(7), r: 1, data: { owner, ticksLeft: 2, cx: 7, cy: 7, up: 0, down: 0, left: 0, right: 0 } });
    tick(w);
    expect(data(w, victim).deaths).toBe(deaths + 1);
  }

  /** A normal bomb that goes off next tick. */
  function lay(w: World, owner: string, cx: number, cy: number): void {
    spawn<BombData>(w, { kind: "bomb", x: centre(cx), y: centre(cy), r: 1, data: { owner, rootOwner: owner, fuse: 1, fuseMax: config.fuseTicks, range: 2, type: "normal", cx, cy } });
  }

  it("has the most banked knockouts; a tie does not steal the lead, one more banked knockout does, a pending one not", () => {
    const w = field({});
    expect(leaders(w)).toEqual([]); // no knockouts, no leader
    data(w, "b").ko = 2;
    data(w, "c").ko = 1;
    tick(w, {}, 5);
    expect(leaders(w)).toEqual(["b"]);
    data(w, "a").ko = 2; // comes before b in player order
    tick(w);
    expect(leaders(w)).toEqual(["b"]);
    hit(w, "d", "a");
    expect([tally(w, "a"), leaders(w)]).toEqual([[2, 0, 1], ["b"]]);
    bank(w, "a");
    expect([tally(w, "a"), leaders(w)]).toEqual([[3, 1, 0], ["a"]]);
    delete w.entities.a;
    data(w, "c").ko = data(w, "d").ko = 4;
    tick(w);
    expect(leaders(w)).toEqual(["c"]); // no holder among the tied: the first
  });

  it("a knockout takes the lead in the tick it is banked; bombs that hit nobody never do", () => {
    const w = field({});
    for (const victim of [false, true]) {
      Object.assign(data(w, "a"), { bombs: 1, extraIn: 0 });
      put(w, "a", 3, 3);
      if (victim) put(w, "d", 5, 3);
      tick(w, { a: bomb });
      put(w, "a", 1, 11);
      bombs(w)[0].data.fuse = 1;
      tick(w);
      expect([tally(w, "a"), leaders(w)]).toEqual([[0, 0, victim ? 1 : 0], []]);
      if (victim) {
        bank(w, "a");
        expect([tally(w, "a"), leaders(w)]).toEqual([[1, 1, 0], ["a"]]);
      }
      tick(w, {}, config.blastTicks);
    }
  });

  it("knocked out by a rival, by themselves or by the sea, the leader keeps knockouts and lead, as a ghost and after", () => {
    const ways: Record<string, (w: World) => void> = {
      rival: (w) => hit(w, "a", "c"),
      self: (w) => hit(w, "a", "a"),
      ring: (w) => {
        put(w, "a", 1, 5);
        rd(w).sinkIn = 1;
        tick(w);
        noSink(w);
      },
      shove: (w) => {
        put(w, "a", 8, 5);
        setTile(w, 9, 5, WATER);
        lay(w, "c", 5, 5);
        tick(w);
      },
    };
    for (const [way, knock] of Object.entries(ways)) {
      const w = field({ a: 6, b: 2 });
      noCraters(w);
      data(w, "a").bombs = 0; // nothing to spill
      knock(w);
      const paid = way === "rival" || way === "shove";
      expect({ way, dead: data(w, "a").dead, drowned: data(w, "a").drowned }).toEqual({ way, dead: true, drowned: way === "ring" || way === "shove" });
      expect({ way, c: [...tally(w, "c"), data(w, "c").bountySeq] }).toEqual({ way, c: paid ? [0, 5, 1, 1] : [0, 0, 0, 0] }); // the bounty at once, the knockout into the pot
      expect([data(w, "a").score, data(w, "a").bountySeq]).toEqual([0, 0]);
      for (let t = 0; t < config.respawnTicks + 5; t++) {
        expect({ way, t, ko: data(w, "a").ko, leaders: leaders(w) }).toEqual({ way, t, ko: 6, leaders: ["a"] });
        tick(w);
      }
      expect(data(w, "a").dead).toBe(false);
      data(w, "b").ko = 7; // only more knockouts take the lead
      tick(w);
      expect(leaders(w)).toEqual(["b"]);
    }
  });

  it("knocking out the same leader twice pays the bounty twice; any other knockout gives exactly 1 once banked", () => {
    const w = field({ a: 6, b: 2 });
    const c = data(w, "c");
    hit(w, "a", "c");
    expect([c.pend, c.score, c.bountySeq]).toEqual([1, 5, 1]);
    hit(w, "d", "c");
    expect([c.pend, c.score, c.bountySeq]).toEqual([2, 5, 1]);
    bank(w, "c");
    expect([c.ko, c.score, c.bountySeq]).toEqual([2, 7, 1]);
    hit(w, "a", "c");
    expect([c.pend, c.score, c.bountySeq]).toEqual([1, 12, 2]);
    bank(w, "c");
    expect([c.ko, c.score, c.bountySeq]).toEqual([3, 13, 2]);
    expect(leaders(w)).toEqual(["a"]);
  });

  it("the bounty goes by who leads when the blast hits, even if someone's pot is banked past them in the same tick", () => {
    const w = field({ d: 1 });
    Object.assign(data(w, "a"), { pend: 2, pendIn: 1 }); // a overtakes d in the tick of c's blast
    put(w, "b", 7, 7);
    put(w, "d", 8, 7);
    spawn<BlastData>(w, { kind: "blast", x: centre(7), y: centre(7), r: 1, data: { owner: "c", ticksLeft: 2, cx: 7, cy: 7, up: 0, down: 0, left: 1, right: 1 } });
    tick(w);
    expect([...tally(w, "c"), data(w, "c").bountySeq]).toEqual([0, 5, 2, 1]);
    expect([data(w, "d").ko, tally(w, "a"), leaders(w)]).toEqual([1, [2, 2, 0], ["a"]]);
  });

  it("blast, shove into the sea, spilled bomb and revenge bomb: each knockout counts exactly 1 once banked", () => {
    const ways: Record<string, (w: World) => void> = {
      blast: (w) => { put(w, "v", 5, 1); lay(w, "a", 3, 1); },
      shove: (w) => { put(w, "v", 8, 5); setTile(w, 9, 5, WATER); lay(w, "a", 5, 5); },
      spill: (w) => {
        put(w, "u", 5, 1);
        put(w, "v", 5, 3); // out of the first blast, in the spilled bomb's
        data(w, "u").bombs = config.bombsPerPlayer;
        lay(w, "a", 3, 1);
        tick(w);
        expect([data(w, "u").dead, data(w, "v").dead, bombs(w).map((b) => b.data.type)]).toEqual([true, false, [SPILL_BOMB]]);
      },
      revenge: (w) => {
        put(w, "u", 5, 5);
        lay(w, "a", 5, 3);
        tick(w);
        tick(w, {}, config.blastTicks);
        put(w, "v", 5, 5);
        tick(w, { u: bomb });
        expect(bombs(w).map((b) => b.data.type)).toEqual([REVENGE_BOMB]);
      },
    };
    for (const [way, start] of Object.entries(ways)) {
      const w = arena({ a: [1, 11], r: [13, 11], u: [13, 9], v: [11, 11] });
      noSink(w);
      data(w, "u").bombs = data(w, "v").bombs = 0; // nothing to spill
      start(w);
      if (data(w, "a").pend) bank(w, "a"); // what the setup scored
      const { ko, score } = data(w, "a");
      data(w, "r").ko = ko; // r leads until a has one more
      data(w, "a").lead = false;
      data(w, "r").lead = true;
      tick(w, {}, config.revengeFuseTicks + config.blastTicks);
      expect({ way, dead: data(w, "v").dead, killer: data(w, "v").killer }).toEqual({ way, dead: true, killer: "a" });
      expect({ way, pend: data(w, "a").pend, leaders: leaders(w) }).toEqual({ way, pend: 1, leaders: ko ? ["r"] : [] });
      bank(w, "a");
      expect({ way, ko: data(w, "a").ko - ko, score: data(w, "a").score - score, leaders: leaders(w) }).toEqual({ way, ko: 1, score: 1, leaders: ["a"] });
      expect([tally(w, "u"), tally(w, "v")]).toEqual([[0, 0, 0], [0, 0, 0]]);
    }
  });

  it("surviving as leader is worth nothing, however long", () => {
    const w = field({ a: 6 });
    tick(w, {}, 120 * config.tickHz);
    expect([data(w, "a").lead, data(w, "a").deaths]).toEqual([true, 0]);
    for (const p of bodies<PlayerData>(w, "player")) expect(p.data.score).toBe(0);
  });

  it("a new round starts without a leader", () => {
    const w = field({ a: 6, b: 2 });
    expect(leaders(w)).toEqual(["a"]);
    rd(w).ticksLeft = 1;
    tick(w, {}, 1 + config.resultsSeconds * config.tickHz);
    expect(rd(w).round).toBe(2);
    expect(leaders(w)).toEqual([]);
    expect([data(w, "a").ko, data(w, "b").ko]).toEqual([0, 0]);
  });
});

describe("pots", () => {
  const data = (w: World, id: string) => pl(w, id).data;
  const leaders = (w: World) => bodies<PlayerData>(w, "player").filter((p) => p.data.lead).map((p) => p.id);
  const HOME: Record<string, [number, number]> = { a: [3, 3], b: [11, 3], c: [3, 9], d: [11, 9] };

  /** Players apart from each other, joined in this order, holding no bombs that could spill; nothing sinks or falls in. */
  function field(order = "abcd"): World {
    const w = arena(Object.fromEntries([...order].map((id) => [id, HOME[id]])));
    noSink(w);
    noCraters(w);
    for (const id of order) data(w, id).bombs = 0;
    return w;
  }

  const pot = (w: World, id: string, pend: number, pendIn: number = config.bankTicks) => Object.assign(data(w, id), { pend, pendIn });

  /** One tick in which each victim, alive and unprotected at home, burns in a one-cell blast of its killer. */
  function hit(w: World, killers: Record<string, string>): void {
    const fires = Object.entries(killers).map(([victim, owner]) => {
      const [cx, cy] = HOME[victim];
      put(w, victim, cx, cy);
      Object.assign(data(w, victim), { dead: false, bombs: 0 });
      return spawn<BlastData>(w, { kind: "blast", x: centre(cx), y: centre(cy), r: 1, data: { owner, ticksLeft: 2, cx, cy, up: 0, down: 0, left: 0, right: 0 } });
    });
    tick(w);
    for (const id of Object.keys(killers)) expect({ id, dead: data(w, id).dead }).toEqual({ id, dead: true });
    for (const f of fires) f.data.ticksLeft = 1; // gone at the start of the next tick
  }

  it("a knockout waits in the pot and is banked exactly bankTicks ticks later", () => {
    const w = field();
    hit(w, { d: "a" });
    for (let left: number = config.bankTicks; left > 0; left--) {
      expect([...tally(w, "a"), data(w, "a").pendIn, leaders(w)]).toEqual([0, 0, 1, left, []]);
      tick(w);
    }
    expect([...tally(w, "a"), data(w, "a").pendIn, leaders(w)]).toEqual([1, 1, 0, 0, ["a"]]);
    tick(w, {}, config.bankTicks + 5);
    expect([...tally(w, "a"), data(w, "a").pendIn]).toEqual([1, 1, 0, 0]); // once only
  });

  it("a second knockout restarts the clock for the whole pot, even in the tick it would run out", () => {
    for (const wait of [50, config.bankTicks - 1]) {
      const w = field();
      hit(w, { d: "a" });
      tick(w, {}, wait);
      hit(w, { c: "a" });
      expect([...tally(w, "a"), data(w, "a").pendIn]).toEqual([0, 0, 2, config.bankTicks]);
      tick(w, {}, config.bankTicks - 1);
      expect(tally(w, "a")).toEqual([0, 0, 2]);
      tick(w);
      expect(tally(w, "a")).toEqual([2, 2, 0]);
    }
  });

  it("the clock of a ghost's pot stands still until the respawn", () => {
    const w = field();
    hit(w, { a: "a" });
    hit(w, { d: "a" });
    const a = data(w, "a");
    for (let n = 0; a.dead; n++) {
      expect(n).toBeLessThan(config.respawnTicks);
      expect([...tally(w, "a"), a.pendIn]).toEqual([0, 0, 1, config.bankTicks]);
      tick(w);
    }
    // The respawn's own tick is the first one alive.
    tick(w, {}, config.bankTicks - 2);
    expect([...tally(w, "a"), a.pendIn]).toEqual([0, 0, 1, 1]);
    tick(w);
    expect([...tally(w, "a"), a.pendIn]).toEqual([1, 1, 0, 0]);
  });

  it("a rival inherits half the pot, rounded up, on top of the 1 for the knockout, and their clock restarts", () => {
    for (const [pend, share] of [[0, 0], [1, 1], [2, 1], [3, 2]]) {
      const w = field();
      if (pend) pot(w, "a", pend);
      pot(w, "b", 4, 30);
      hit(w, { a: "b" });
      expect({ pend, a: [...tally(w, "a"), data(w, "a").pendIn] }).toEqual({ pend, a: [0, 0, 0, 0] });
      expect({ pend, b: [...tally(w, "b"), data(w, "b").pendIn] }).toEqual({ pend, b: [0, 0, 4 + 1 + share, config.bankTicks] });
    }
  });

  it("without a rival who scores the pot is lost: own bomb, sinking ring, crater, a scorer who has left", () => {
    const ways: Record<string, (w: World) => void> = {
      own: (w) => hit(w, { a: "a" }),
      ring: (w) => { put(w, "a", 1, 5); rd(w).sinkIn = 1; tick(w); },
      crater: (w) => { rd(w).crater = idx(...HOME.a); rd(w).craterIn = 1; tick(w); },
      left: (w) => { leavePlayer(w, rules, "b"); hit(w, { a: "b" }); },
    };
    for (const [way, knock] of Object.entries(ways)) {
      const w = field();
      pot(w, "a", 3);
      knock(w);
      expect({ way, dead: data(w, "a").dead, a: [...tally(w, "a"), data(w, "a").pendIn] }).toEqual({ way, dead: true, a: [0, 0, 0, 0] });
      for (const p of bodies<PlayerData>(w, "player")) expect({ way, id: p.id, tally: tally(w, p.id) }).toEqual({ way, id: p.id, tally: [0, 0, 0] });
    }
  });

  it("a knockout takes the pot only: what is banked stays", () => {
    const w = field();
    hit(w, { d: "a" });
    bank(w, "a");
    hit(w, { d: "a" });
    expect(tally(w, "a")).toEqual([1, 1, 1]);
    hit(w, { a: "c" });
    expect([tally(w, "a"), leaders(w)]).toEqual([[1, 1, 0], ["a"]]);
    tick(w, {}, config.respawnTicks + config.bankTicks);
    expect(tally(w, "a")).toEqual([1, 1, 0]);
  });

  it("knocked out in the very tick the clock would run out: the pot is gone", () => {
    const w = field();
    pot(w, "a", 2, 1);
    hit(w, { a: "b" });
    expect([tally(w, "a"), tally(w, "b")]).toEqual([[0, 0, 0], [0, 0, 2]]);
  });

  it("two players knocking each other out get the same pots in either player order", () => {
    for (const order of ["abcd", "bacd"]) {
      const w = field(order);
      pot(w, "a", 3, 1);
      pot(w, "b", 1, 50);
      hit(w, { a: "b", b: "a" });
      expect({ order, a: [...tally(w, "a"), data(w, "a").pendIn] }).toEqual({ order, a: [0, 0, 1 + 1, config.bankTicks] });
      expect({ order, b: [...tally(w, "b"), data(w, "b").pendIn] }).toEqual({ order, b: [0, 0, 1 + 2, config.bankTicks] });
    }
  });

  it("a knockout scored in a tick is neither stolen nor lost in that tick, in any player order", () => {
    for (const order of ["abcd", "dcba", "badc", "cadb"]) {
      for (const killer of ["c", "a"]) { // a knocks b out, and is knocked out by c or by their own bomb
        const w = field(order);
        pot(w, "a", 3);
        hit(w, { b: "a", a: killer });
        expect({ order, killer, a: tally(w, "a"), c: tally(w, "c") }).toEqual({ order, killer, a: [0, 0, 1], c: [0, 0, killer === "c" ? 3 : 0] });
      }
    }
  });

  it("the end of a round banks the pots of the living before the winner is picked; ghosts lose theirs", () => {
    const w = field();
    Object.assign(data(w, "b"), { ko: 1, score: 1 });
    hit(w, { c: "c" });
    pot(w, "a", 1, 70);
    pot(w, "c", 9);
    rd(w).ticksLeft = 1;
    hit(w, { d: "a" }); // in the last tick
    expect([rd(w).phase, rd(w).winner, leaders(w)]).toEqual(["results", "a", ["a"]]);
    for (let t = 0; t < 10; t++) {
      expect(["a", "b", "c", "d"].map((id) => [...tally(w, id), data(w, id).pendIn])).toEqual([[2, 2, 0, 0], [1, 1, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]]);
      tick(w);
    }
  });

  it("a new round and a new player start with an empty pot", () => {
    const w = field();
    rd(w).ticksLeft = 1;
    tick(w);
    Object.assign(data(w, "a"), { pend: 2, pendIn: 40, gain: 1 });
    tick(w, {}, config.resultsSeconds * config.tickHz);
    expect(rd(w).round).toBe(2);
    leavePlayer(w, rules, "b");
    joinPlayer(w, rules, "b", "b");
    for (const id of ["a", "b"]) expect(data(w, id)).toMatchObject({ ko: 0, score: 0, pend: 0, pendIn: 0, gain: 0 });
  });
});

describe("revenge bomb", () => {
  const data = (w: World, id: string) => pl(w, id).data;

  /** Burns `victim` where they stand with a one-tick, one-cell blast of `owner`. */
  function hit(w: World, victim: string, owner: string): void {
    const p = pl(w, victim);
    const cx = cellOf(p.x), cy = cellOf(p.y);
    const b = spawn<BlastData>(w, { kind: "blast", x: p.x, y: p.y, r: 1, data: { owner, ticksLeft: 2, cx, cy, up: 0, down: 0, left: 0, right: 0 } });
    tick(w);
    expect(p.data.dead).toBe(true);
    b.data.ticksLeft = 1; // gone at the start of the next tick
  }

  /** "g" is a ghost at (5,5), knocked out by "k" at (1,1); "v" stands at (9,9). */
  function haunted(): World {
    const w = arena({ k: [1, 1], g: [5, 5], v: [9, 9] });
    noSink(w);
    data(w, "g").bombs = 0; // nothing to spill
    hit(w, "g", "k");
    data(w, "g").bombs = config.bombsPerPlayer;
    return w;
  }

  /** A normal bomb of `owner` about to go off next tick. */
  function due(w: World, owner: string, cx: number, cy: number, fuse = 1): void {
    spawn<BombData>(w, { kind: "bomb", x: centre(cx), y: centre(cy), r: 1, data: { owner, rootOwner: owner, fuse, fuseMax: config.fuseTicks, range: 2, type: "normal", cx, cy } });
  }

  it("every knockout opens the window: blast, shove and sinking ring", () => {
    expect(data(haunted(), "g").revenge).toBe(config.revengeWindowTicks);

    const ring = arena({ a: [1, 1] });
    rd(ring).sinkIn = 1;
    tick(ring);
    expect([data(ring, "a").drowned, data(ring, "a").revenge]).toEqual([true, config.revengeWindowTicks]);

    const shoved = arena({ a: [1, 1], v: [8, 5] });
    setTile(shoved, 9, 5, WATER);
    due(shoved, "a", 5, 5);
    tick(shoved); // shoved before the players' turn: the ghost already spends this tick
    expect([data(shoved, "v").drowned, data(shoved, "v").revenge]).toEqual([true, config.revengeWindowTicks - 1]);
  });

  it("the window counts down, and is closed after the respawn with the bomb unplaced", () => {
    const w = haunted();
    tick(w, {}, 5);
    expect(data(w, "g").revenge).toBe(config.revengeWindowTicks - 5);
    tick(w, {}, config.respawnTicks - 5);
    expect([data(w, "g").dead, data(w, "g").revenge, data(w, "g").revengeSeq]).toEqual([false, 0, 0]);
    tick(w, { g: bomb });
    expect(bombs(w).map((b) => b.data.type)).toEqual(["normal"]);
  });

  it("a new round closes the window", () => {
    const w = haunted();
    rd(w).ticksLeft = 1;
    tick(w);
    expect(rd(w).phase).toBe("results");
    expect(data(w, "g").revenge).toBeGreaterThan(0);
    rd(w).ticksLeft = 1;
    tick(w);
    expect([rd(w).phase, data(w, "g").revenge]).toEqual(["play", 0]);
  });

  it("a ghost drifts at ghostSpeed over bricks, pillars, bombs and water, picking up nothing", () => {
    const w = haunted();
    setTile(w, 6, 5, "b");
    setTile(w, 7, 5, WATER);
    due(w, "k", 8, 5, 99);
    spawn<PickupData>(w, { kind: "pickup", x: centre(5), y: centre(5), r: 1, data: { type: SPEED_PICKUP, cx: 5, cy: 5 } });
    const g = pl(w, "g");
    tick(w, { g: right });
    expect([g.x, g.y, g.vx, g.vy]).toEqual([centre(5) + config.ghostSpeed, centre(5), config.ghostSpeed, 0]);
    tick(w, { g: right }, 24);
    expect([g.x, g.y]).toEqual([centre(5) + 25 * config.ghostSpeed, centre(5)]);
    expect(cellOf(g.x)).toBeGreaterThan(8);
    expect([g.data.boost, bodies(w, "pickup").length]).toEqual([0, 1]);
    tick(w, { g: { dx: 0.2, dy: -1, action: false } }); // dx is inside the dead zone
    expect([g.vx, g.vy]).toEqual([0, -config.ghostSpeed]);
  });

  it("a ghost stays inside the arena, and stops there", () => {
    for (const s of [-1, 1]) {
      const w = haunted();
      const g = pl(w, "g");
      g.x = centre(s < 0 ? 1 : config.cols - 2);
      g.y = centre(s < 0 ? 1 : config.rows - 2);
      tick(w, { g: { dx: s, dy: s, action: false } }, 20);
      const { w: aw, h: ah } = rules.arena!;
      expect([g.x, g.y]).toEqual(s < 0 ? [config.playerR, config.playerR] : [aw - config.playerR, ah - config.playerR]);
      expect([g.vx, g.vy]).toEqual([0, 0]);
      expect(g.data.dead).toBe(true);
    }
  });

  it("a fresh press places exactly one", () => {
    const w = haunted();
    data(w, "g").fx = 1;
    tick(w, { g: bomb });
    expect(bombs(w).length).toBe(1);
    expect(bombs(w)[0].data).toEqual({
      owner: "g", rootOwner: "k", fuse: config.revengeFuseTicks, fuseMax: config.revengeFuseTicks,
      range: config.revengeRange, type: REVENGE_BOMB, cx: 5, cy: 5,
    });
    expect([data(w, "g").revenge, data(w, "g").revengeSeq]).toEqual([0, 1]);
    pl(w, "g").x = centre(7);
    tick(w);
    tick(w, { g: bomb });
    expect([bombs(w).length, data(w, "g").revengeSeq]).toEqual([1, 1]);
    expect(BOMB_TYPES.some((t) => t.name === REVENGE_BOMB)).toBe(false);
  });

  it("not on a brick, pillar, water or bomb: the ghost keeps it, and needs a new press elsewhere", () => {
    const w = haunted();
    const g = pl(w, "g");
    setTile(w, 7, 5, "b");
    setTile(w, 9, 5, WATER);
    due(w, "k", 11, 5, 99);
    for (const [cx, cy] of [[7, 5], [4, 4], [9, 5], [11, 5]]) {
      g.x = centre(cx);
      g.y = centre(cy);
      tick(w, { g: bomb });
      expect({ cx, cy, n: bombs(w).length, open: g.data.revenge > 0 }).toEqual({ cx, cy, n: 1, open: true });
      tick(w);
    }
    g.x = centre(4);
    g.y = centre(4);
    tick(w, { g: bomb });
    g.x = centre(5);
    g.y = centre(5);
    tick(w, { g: bomb }); // still held
    expect(bombs(w).length).toBe(1);
    tick(w);
    tick(w, { g: bomb });
    expect(bombs(w).filter((b) => b.data.type === REVENGE_BOMB).length).toBe(1);
  });

  it("burns only its own cell, without a shockwave, and the ghost's killer scores", () => {
    const w = haunted();
    joinPlayer(w, rules, "n", "n");
    joinPlayer(w, rules, "s", "s");
    put(w, "v", 5, 5);
    data(w, "v").bombs = 0; // nothing to spill
    put(w, "n", 6, 5);
    put(w, "s", 5, 6);
    setTile(w, 4, 5, "b");
    expect(tally(w, "k")).toEqual([0, 0, 1]); // for the ghost
    tick(w, { g: bomb });
    tick(w, {}, config.revengeFuseTicks - 1);
    expect([blasts(w).length, data(w, "v").dead]).toEqual([0, false]);
    tick(w);
    expect(blasts(w).map((b) => b.data)).toEqual([
      { owner: "k", ticksLeft: config.blastTicks, cx: 5, cy: 5, up: 0, down: 0, left: 0, right: 0, revenge: true },
    ]);
    tick(w, {}, config.blastTicks);
    expect([data(w, "v").dead, data(w, "v").killer]).toEqual([true, "k"]);
    for (const [id, cx, cy] of [["n", 6, 5], ["s", 5, 6]] as const) {
      expect([data(w, id).dead, data(w, id).shoved, pl(w, id).x, pl(w, id).y]).toEqual([false, 0, centre(cx), centre(cy)]);
    }
    expect(tileAt(rd(w), 4, 5)).toBe("b");
    expect([tally(w, "k"), tally(w, "g")]).toEqual([[0, 0, 2], [0, 0, 0]]);
    bank(w, "k");
    expect(tally(w, "k")).toEqual([2, 2, 0]);
  });

  it("the killer caught by it scores nothing; a protected player survives it", () => {
    const w = haunted();
    put(w, "k", 5, 5);
    put(w, "v", 5, 5);
    data(w, "v").protect = 99;
    bank(w, "k"); // the knockout of the ghost
    tick(w, { g: bomb });
    tick(w, {}, config.revengeFuseTicks);
    expect([data(w, "k").dead, tally(w, "k")]).toEqual([true, [1, 1, 0]]);
    expect([data(w, "v").dead, tally(w, "g")]).toEqual([false, [0, 0, 0]]);
  });

  it("after a knockout nobody scored, it counts for the ghost", () => {
    const w = arena({ g: [5, 5], v: [9, 9] });
    hit(w, "g", "g");
    put(w, "v", 5, 5);
    tick(w, { g: bomb });
    tick(w, {}, config.revengeFuseTicks);
    expect([data(w, "v").dead, data(w, "v").killer, data(w, "g").pend]).toEqual([true, "g", 1]);
  });

  it("leaves knockouts, lead, pickups and the ghost's bomb slot alone", () => {
    const w = haunted();
    data(w, "k").ko = 4;
    tick(w, { g: bomb });
    tick(w, {}, config.revengeFuseTicks);
    expect(blasts(w).length).toBe(1);
    const k = data(w, "k");
    expect([k.ko, k.pend, k.lead]).toEqual([4, 1, true]); // it hit nobody: only the ghost is in the pot
    expect([data(w, "g").ko, data(w, "g").pend, data(w, "g").bombs, data(w, "g").extraIn]).toEqual([0, 0, 1, 0]);
    expect(bodies<PickupData>(w, "pickup")).toEqual([]);

    const limit = haunted();
    tick(limit, { g: bomb });
    data(limit, "g").dead = false; // back at once, with the revenge bomb still burning down
    put(limit, "g", 9, 5);
    tick(limit);
    tick(limit, { g: bomb });
    expect(bombs(limit).map((b) => b.data.type).sort()).toEqual(["normal", REVENGE_BOMB]);
  });

  it("a blast that reaches it sets it off for that blast's owner", () => {
    const w = haunted();
    tick(w, { g: bomb });
    due(w, "v", 5, 7);
    tick(w);
    expect(bombs(w).length).toBe(0);
    expect(blasts(w).map((b) => [b.data.owner, b.data.revenge ?? false])).toEqual([["v", false], ["v", true]]);
  });

  it("a bomb dropped into its fire goes off for its owner, not the killer", () => {
    const w = haunted();
    tick(w, { g: bomb });
    tick(w, {}, config.revengeFuseTicks);
    due(w, "v", 5, 5, 40);
    tick(w);
    expect(bombs(w).length).toBe(0);
    expect(blasts(w).map((b) => [b.data.owner, b.data.revenge ?? false])).toEqual([["k", true], ["v", false]]);
  });

  it("a button held through the knockout places nothing until it is released and pressed again", () => {
    const w = arena({ k: [1, 1], g: [5, 5] });
    due(w, "k", 5, 5);
    tick(w, { g: bomb }); // pressed in the tick of the knockout
    const g = data(w, "g");
    expect(g.dead).toBe(true);
    tick(w, { g: bomb }, 12); // the death cell has stopped burning
    expect([bombs(w).filter((b) => b.data.type === REVENGE_BOMB).length, g.revengeSeq, g.revenge]).toEqual([0, 0, config.revengeWindowTicks - 12]);
    tick(w);
    tick(w, { g: bomb });
    expect(g.revengeSeq).toBe(1);
  });

  it("a button held through the respawn, or into a new round, drops a normal bomb right after it", () => {
    for (const newRound of [false, true]) {
      const w = haunted();
      const g = data(w, "g");
      tick(w, { g: bomb }, 5);
      g.revenge = 0;
      if (newRound) {
        rd(w).phase = "results";
        rd(w).ticksLeft = 1;
      } else g.respawn = 1;
      tick(w, { g: bomb });
      expect([newRound, g.dead]).toEqual([newRound, false]);
      tick(w, { g: bomb });
      expect(bombs(w).filter((b) => b.data.owner === "g" && b.data.type === "normal").length).toBe(1);
    }
  });

  describe("bot ghosts", () => {
    const ghost = (w: World) => rules.bot!(w, "g", 1);

    it("steer toward the nearest living, unprotected rival, rather not the killer", () => {
      const w = haunted(); // k is nearer, by less than the detour
      put(w, "k", 3, 5);
      put(w, "v", 5, 8);
      expect(ghost(w)).toEqual({ dx: 0, dy: 1, action: false });
      data(w, "v").protect = 9;
      expect(ghost(w)).toEqual({ dx: -1, dy: 0, action: false }); // only the killer is left
      data(w, "v").protect = 0;
      put(w, "v", 13, 11);
      expect(ghost(w).dx).toBe(-1); // the other rival is far away
      data(w, "k").dead = true;
      expect(ghost(w)).toEqual({ dx: 1, dy: 1, action: false });
    });

    it("drift to the middle without a rival, and idle once the bomb is gone", () => {
      const w = haunted();
      data(w, "k").protect = data(w, "v").protect = 99;
      expect(ghost(w)).toEqual({ dx: 1, dy: 1, action: false });
      data(w, "k").protect = data(w, "v").protect = 0;
      expect(ghost(w)).not.toEqual(idle);
      data(w, "g").revenge = 0;
      expect(ghost(w)).toEqual(idle);
    });

    it("chase a standing rival over the bricks and bomb the first cell next to them", () => {
      const w = haunted();
      setTile(w, 7, 7, "b");
      for (let t = 0; t < config.revengeWindowTicks && !data(w, "g").revengeSeq; t++) tick(w, { g: ghost(w) });
      const b = bombs(w)[0].data;
      expect([b.type, b.rootOwner, Math.abs(b.cx - 9) + Math.abs(b.cy - 9)]).toEqual([REVENGE_BOMB, "k", 1]);
    });

    it("press on a free floor cell only, and release a held button first", () => {
      const w = haunted();
      put(w, "v", 5, 5);
      expect(ghost(w).action).toBe(true);
      data(w, "g").held = true;
      expect(ghost(w).action).toBe(false);
      data(w, "g").held = false;
      for (const ch of ["b", "#", WATER]) {
        setTile(w, 5, 5, ch);
        expect({ ch, action: ghost(w).action }).toEqual({ ch, action: false });
      }
      setTile(w, 5, 5, ".");
      due(w, "k", 5, 5, 40);
      expect(ghost(w)).toMatchObject({ action: false });
      expect(ghost(w)).not.toEqual(idle); // off to a free cell next to the rival
    });

    it("press at once next to a rival who walks, but not further away or for a protected one", () => {
      const w = haunted();
      put(w, "v", 6, 5);
      pl(w, "v").vx = config.moveSpeed; // on the move, with open exits
      expect(data(w, "g").revenge).toBe(config.revengeWindowTicks);
      expect(ghost(w).action).toBe(true);
      data(w, "v").protect = 9;
      expect(ghost(w).action).toBe(false);
      data(w, "v").protect = 0;
      put(w, "v", 7, 5);
      expect(ghost(w).action).toBe(false);
    });

    it("hold the bomb while a blast covers the cell, and drop it on the first tick after", () => {
      const w = arena({ k: [1, 1], g: [5, 5], v: [5, 6] });
      noSink(w);
      const p = pl(w, "g");
      p.data.bombs = 0; // nothing to spill
      const b = spawn<BlastData>(w, { kind: "blast", x: p.x, y: p.y, r: 1, data: { owner: "k", ticksLeft: 4, cx: 5, cy: 5, up: 0, down: 0, left: 0, right: 0 } });
      for (const [cx, cy] of [[4, 6], [6, 6], [5, 7]]) setTile(w, cx, cy, "#");
      due(w, "k", 5, 6, 90); // the rival stands on a bomb: the ghost's own cell is the only one left
      tick(w);
      expect(p.data.dead).toBe(true);
      while (b.data.ticksLeft > 1) { // in its last tick it is gone before the bomb lands
        expect(ghost(w).action).toBe(false);
        tick(w, { g: ghost(w) });
        expect(p.data.revengeSeq).toBe(0);
      }
      expect(ghost(w).action).toBe(true);
      tick(w, { g: ghost(w) });
      expect(get(w, b.id)).toBeUndefined();
      tick(w); // still there a tick later: no blast set it off
      expect(bombs(w).filter((x) => x.data.type === REVENGE_BOMB).map((x) => [x.data.cx, x.data.cy])).toEqual([[5, 5]]);
    });

    it("lose one tick only to a button held through the knockout", () => {
      const w = haunted();
      put(w, "v", 5, 6);
      data(w, "g").held = true;
      tick(w, { g: ghost(w) });
      expect(data(w, "g").revengeSeq).toBe(0);
      tick(w, { g: ghost(w) });
      expect(data(w, "g").revengeSeq).toBe(1);
    });
  });
});

describe("reactor", () => {
  const CX = REACTOR_CX, CY = REACTOR_CY;

  /** a's bomb at (7,4), in reach of the reactor, goes off in the last tick run; a is far away by then. */
  function trigger(w: World): void {
    put(w, "a", CX, CY - 2);
    tick(w, { a: bomb });
    put(w, "a", 1, 1);
    bombs(w)[0].data.fuse = 1;
    tick(w);
  }

  it("a new round has one on open floor in the centre, with range 2", () => {
    const fresh = (w: World) => {
      expect([CX, CY]).toEqual([7, 6]);
      expect(reactor(w)).toMatchObject({ kind: "bomb", x: centre(CX), y: centre(CY) });
      expect(reactor(w)!.data).toMatchObject({ type: REACTOR_BOMB, owner: "", rootOwner: "", range: config.reactorRange, cx: CX, cy: CY, grow: config.reactorGrowTicks });
      expect(config.reactorRange).toBe(2);
      for (const x of [CX - 1, CX, CX + 1]) expect(tileAt(rd(w), x, CY)).toBe(".");
      expect(rd(w).reactorIn).toBe(0);
    };
    for (let seed = 1; seed <= 20; seed++) {
      const w = createWorld(seed);
      rules.init!(w);
      fresh(w);
      tick(w, {}, 200);
      expect(reactor(w)!.data.range).toBe(3);
      rd(w).ticksLeft = 1;
      tick(w);
      expect([rd(w).phase, rd(w).reactorIn]).toEqual(["results", 0]);
      for (let t = 1; t < config.resultsSeconds * config.tickHz; t++) {
        tick(w);
        expect(reactor(w)).toBeUndefined();
      }
      tick(w);
      expect(rd(w).round).toBe(2);
      fresh(w);
    }
    expect(BOMB_TYPES.some((t) => t.name === REACTOR_BOMB)).toBe(false);
  });

  it("never goes off by itself; its range grows every 180 ticks up to 6, however late in the round", () => {
    const w = arena({});
    noCraters(w);
    noSwap(w); // the token would take its place
    const { fuse, fuseMax } = reactor(w)!.data;
    for (let t = 1; t < config.roundSeconds * config.tickHz; t++) {
      tick(w);
      const range = Math.min(6, 2 + Math.floor(t / 180));
      const grow = range < 6 ? 180 - (t % 180) : 0;
      const d = reactor(w)!.data;
      expect({ t, range: d.range, grow: d.grow, fuse: d.fuse, fuseMax: d.fuseMax }).toEqual({ t, range, grow, fuse, fuseMax });
    }
    expect(rd(w).level).toBeGreaterThan(1);
    expect(blasts(w)).toEqual([]);
  });

  it("blocks walkers", () => {
    const w = arena({ a: [5, 6] });
    tick(w, { a: right }, 30);
    expect(pl(w, "a").x).toBe(centre(CX - 1));
  });

  it("a blast sets it off in the same tick, for the player whose blast it was", () => {
    const w = arena({ a: [1, 1], v: [9, 6] }); // v: in the reactor's cross only
    trigger(w);
    expect(reactor(w)).toBeUndefined();
    expect(blasts(w).map((b) => [b.data.owner, b.data.cx, b.data.cy])).toEqual([["a", CX, CY - 2], ["a", CX, CY]]);
    expect(blasts(w)[1].data).toMatchObject({ left: 2, right: 2, down: 2 });
    const a = pl(w, "a").data, v = pl(w, "v").data;
    expect([v.dead, v.killer, a.pend]).toEqual([true, "a", 1]);
  });

  it("its shockwave belongs to that player too", () => {
    const w = arena({ a: [1, 1], v: [CX, CY + 3] });
    setTile(w, CX, CY + 4, WATER);
    trigger(w);
    const a = pl(w, "a").data;
    expect([pl(w, "v").data.drowned, pl(w, "v").data.killer, a.pend]).toEqual([true, "a", 1]);
  });

  it("a new one stands 375 play ticks after the old one blew up, also under a player, who can walk off", () => {
    const w = arena({ a: [1, 1], v: [13, 11] });
    noSink(w);
    trigger(w);
    expect(config.reactorRespawnTicks).toBe(375);
    expect([rd(w).reactorIn, reactor(w)]).toEqual([375, undefined]);
    tick(w, {}, 374);
    expect([rd(w).reactorIn, reactor(w)]).toEqual([1, undefined]);
    put(w, "v", CX, CY);
    tick(w);
    expect(rd(w).reactorIn).toBe(0);
    expect(reactor(w)!.data).toMatchObject({ range: 2, cx: CX, cy: CY, grow: 180 });
    tick(w, { v: right }, 8);
    expect(pl(w, "v").x).toBe(centre(CX + 1));
  });

  it("waits for another bomb to leave the centre cell", () => {
    const w = arena({ a: [1, 1], b: [1, 11] });
    trigger(w);
    tick(w, {}, config.blastTicks);
    put(w, "b", CX, CY);
    tick(w, { b: bomb });
    put(w, "b", 1, 11);
    rd(w).reactorIn = 1;
    tick(w, {}, 5);
    expect([rd(w).reactorIn, reactor(w), bombs(w).length]).toEqual([1, undefined, 1]);
    delete w.entities[bombs(w)[0].id];
    tick(w);
    expect([rd(w).reactorIn, reactor(w)?.data.range]).toEqual([0, 2]);
  });

  it("a revenge blast leaves it alone", () => {
    const w = arena({ a: [1, 1] });
    spawn<BlastData>(w, { kind: "blast", x: centre(CX), y: centre(CY), r: 1, data: { owner: "a", ticksLeft: 3, cx: CX, cy: CY, up: 0, down: 0, left: 0, right: 0, revenge: true } });
    tick(w, {}, 5);
    expect(reactor(w)?.data.rootOwner).toBe("");
  });

  it("its cross is danger only while something may set it off", () => {
    const w = arena({ a: [1, 1] });
    expect(dangerCells(w, rd(w)).size).toBe(0);
    tick(w, { a: bomb }); // out of reach
    expect(dangerCells(w, rd(w)).has(idx(CX, CY))).toBe(false);
    expect(dangerCells(w, rd(w)).has(idx(CX + 2, CY))).toBe(false);
    delete w.entities[bombs(w)[0].id];
    tick(w);
    put(w, "a", CX, CY - 2);
    tick(w, { a: bomb });
    const danger = dangerCells(w, rd(w));
    for (const i of crossCells(rd(w), CX, CY, 2)) expect(danger.has(i)).toBe(true);
    expect(danger.has(idx(CX + 2, CY))).toBe(true);
  });

  describe("bots", () => {
    /** The bot's input on its bombing turn (every 7th tick for n = 0), at (7,4). */
    const turn = (w: World): Input => {
      noSink(w);
      w.tick = 700;
      return rules.bot!(w, "bot", 0);
    };

    it("set it off on an unprotected rival in its cross, not without one", () => {
      const at = (v: [number, number]) => arena({ bot: [CX, CY - 2], v });
      const own = crossCells(rd(at([1, 1])), CX, CY - 2, config.blastRange);
      expect([own.includes(idx(CX, CY)), own.includes(idx(CX + 2, CY))]).toEqual([true, false]);
      expect(turn(at([CX + 2, CY]))).toEqual({ dx: 0, dy: 0, action: true });
      expect(turn(at([13, 11])).action).toBe(false); // nobody in its cross: let it grow
      const safe = at([CX + 2, CY]);
      pl(safe, "v").data.protect = 10;
      expect(turn(safe).action).toBe(false);
      const gone = at([CX + 2, CY]);
      delete gone.entities[REACTOR_ID];
      expect(turn(gone).action).toBe(false);
    });

    it("do not drop a bomb when the only cell out of its reach lies in the reactor's cross", () => {
      const drops = (range: number): boolean => {
        const w = arena({ bot: [CX, CY - 2], v: [CX, CY - 4] }); // v: in reach of the bot's own bomb
        // A dead-end lane up to (7,1), 3 cells away: the one cell the bomb itself does not reach.
        for (const y of [1, 3, 5]) for (const x of [CX - 1, CX + 1]) setTile(w, x, y, "#");
        reactor(w)!.data.range = range;
        return turn(w).action;
      };
      expect(drops(4)).toBe(true); // the reactor's arm ends at (7,2)
      expect(drops(5)).toBe(false);
    });
  });
});

describe("hot potato", () => {
  const FUSE = config.potatoFuseTicks;
  const CX = REACTOR_CX, CY = REACTOR_CY;
  const press = (dx = 0, dy = 0): Input => ({ dx, dy, action: true });
  const data = (w: World, id: string) => pl(w, id).data;
  const cells = (w: World) => potatoes(w).map((b) => [b.data.cx, b.data.cy]);
  const own = (w: World, id: string) => bombs(w).find((b) => b.data.owner === id)!;
  /** An arena in which no potato appears by itself. */
  function quiet(players: Record<string, [number, number]> = {}): World {
    const w = arena(players);
    noPotato(w);
    return w;
  }
  const lay = (w: World, cx: number, cy: number, more: Partial<BombData> = {}) =>
    spawn<BombData>(w, { kind: "bomb", x: centre(cx), y: centre(cy), r: 1, data: { owner: "", rootOwner: "", fuse: FUSE, fuseMax: FUSE, range: config.blastRange, type: POTATO_BOMB, cx, cy, ...more } });
  /** a on (3,5) next to a potato on (4,5), in the open corridor of row 5, facing it. */
  function beside(more: Record<string, [number, number]> = {}): World {
    const w = quiet({ a: [3, 5], ...more });
    Object.assign(data(w, "a"), { fx: 1, fy: 0 });
    lay(w, 4, 5);
    return w;
  }

  it("config: 4 s, 12 s, 2 at once, a 5 s fuse, 3 cells; nobody ever holds one", () => {
    const s = config.tickHz;
    expect([config.potatoFirstTicks, config.potatoEveryTicks, config.potatoMax, FUSE, config.potatoShoveCells]).toEqual([4 * s, 12 * s, 2, 5 * s, 3]);
    expect(BOMB_TYPES.map((t) => t.name)).not.toContain(POTATO_BOMB);
  });

  describe("appears", () => {
    it("4 s into the round and every 12 s after that, each blasting exactly 5 s later", () => {
      const w = arena({});
      const came: number[] = [], went: number[] = [];
      let n = 0;
      for (let t = 1; t <= 60 + 2 * 180 + FUSE; t++) {
        const first = t === 60 || t === 240 || t === 420;
        tick(w);
        if (potatoes(w).length > n) came.push(t);
        if (potatoes(w).length < n) { went.push(t); expect(blasts(w).filter((b) => b.data.ticksLeft === config.blastTicks).length).toBe(1); }
        n = potatoes(w).length;
        if (first) expect(potatoes(w)[0].data).toMatchObject({ owner: "", rootOwner: "", fuse: FUSE, fuseMax: FUSE, range: config.blastRange });
      }
      expect(came).toEqual([60, 240, 420]);
      expect(went).toEqual([60 + FUSE, 240 + FUSE, 420 + FUSE]);
    });

    it("on the centre cell when nothing is there, with x and y in its middle", () => {
      const w = arena({});
      delete w.entities[REACTOR_ID];
      rd(w).reactorIn = 300;
      rd(w).potatoIn = 1;
      tick(w);
      expect(potatoes(w).map((b) => [b.data.cx, b.data.cy, b.x, b.y])).toEqual([[CX, CY, centre(CX), centre(CY)]]);
      rd(w).reactorIn = 1; // the reactor is due: it waits for the cell
      tick(w, {}, FUSE - 1);
      expect([reactor(w), cells(w)]).toEqual([undefined, [[CX, CY]]]);
      tick(w, {}, 2);
      expect([reactor(w)?.data.cx, cells(w)]).toEqual([CX, []]);
    });

    it("the swap token waits for one on the centre cell", () => {
      const w = quiet();
      delete w.entities[REACTOR_ID];
      rd(w).reactorIn = 300;
      lay(w, CX, CY, { fuse: 10 });
      rd(w).swapIn = 1;
      tick(w, {}, 10);
      expect([get(w, SWAP_ID), rd(w).swapIn]).toEqual([undefined, 1]);
      tick(w);
      expect(get(w, SWAP_ID)?.kind).toBe("pickup");
    });

    it("beside the reactor, the swap token or a player's bomb: above, below, left, right, the first that is free", () => {
      const order = [[CX, CY - 1], [CX, CY + 1], [CX - 1, CY], [CX + 1, CY]];
      const scenes: Array<(w: World) => void> = [
        () => {},
        (w) => { rd(w).swapIn = 1; tick(w); expect(get(w, SWAP_ID)?.kind).toBe("pickup"); },
        (w) => { delete w.entities[REACTOR_ID]; rd(w).reactorIn = 300; lay(w, CX, CY, { owner: "x", rootOwner: "x", type: "normal" }); },
      ];
      for (const scene of scenes) for (let k = 0; k <= order.length; k++) {
        const w = quiet();
        noSink(w);
        scene(w);
        // The ones before the k-th: a wall, a warp tile, the tile about to fall in, a burning one.
        if (k > 0) setTile(w, CX, CY - 1, "#");
        if (k > 1) rd(w).warps = [idx(CX, CY + 1), idx(1, 1)];
        if (k > 2) Object.assign(rd(w), { crater: idx(CX - 1, CY), craterIn: 10 });
        if (k > 3) spawn<BlastData>(w, { kind: "blast", x: 0, y: 0, r: 1, data: { owner: "x", ticksLeft: 3, cx: CX + 1, cy: CY, up: 0, down: 0, left: 0, right: 0 } });
        rd(w).potatoIn = 1;
        tick(w);
        expect({ k, at: cells(w) }).toEqual({ k, at: k < 4 ? [order[k]] : [] });
        if (k < 4) continue;
        expect(rd(w).potatoIn).toBe(1); // no place: it waits until the fire is out
        tick(w, {}, 2);
        expect(cells(w)).toEqual([order[3]]);
      }
    });

    it("not in a cell that goes up in that very tick", () => {
      const w = quiet();
      lay(w, CX - 1, CY - 1, { owner: "x", rootOwner: "x", type: "normal", fuse: 1 });
      rd(w).potatoIn = 1;
      tick(w);
      expect([cells(w), blasts(w).length]).toEqual([[[CX, CY + 1]], 1]);
    });

    it("crushes a brick there without a drop, whatever the seed; whoever stands there walks off", () => {
      for (let seed = 1; seed <= 20; seed++) {
        const w = arena({}, seed);
        setTile(w, CX, CY - 1, "b");
        rd(w).potatoIn = 1;
        const { rng } = w;
        tick(w);
        expect([cells(w), tileAt(rd(w), CX, CY - 1), bodies(w, "pickup"), w.rng]).toEqual([[[CX, CY - 1]], ".", [], rng]);
      }
      const w = quiet({ a: [CX, CY - 1] });
      rd(w).potatoIn = 1;
      tick(w);
      expect([cells(w), data(w, "a").dead]).toEqual([[[CX, CY - 1]], false]);
      tick(w, { a: right }, 8);
      expect(cellOf(pl(w, "a").x)).toBe(CX + 1);
    });

    it("never more than 2 at once: a third waits, and comes when one is gone", () => {
      const w = quiet();
      const [one] = [lay(w, 1, 1), lay(w, 13, 11)];
      rd(w).potatoIn = 1;
      tick(w, {}, 20);
      expect([potatoes(w).length, rd(w).potatoIn]).toEqual([2, 1]);
      delete w.entities[one.id];
      tick(w);
      expect([potatoes(w).length, rd(w).potatoIn]).toEqual([2, config.potatoEveryTicks]);
      expect(cells(w)).toContainEqual([CX, CY - 1]);
    });

    it("reaches as far as the late round makes a normal bomb reach, and grows while it lies there", () => {
      const w = arena({});
      noSink(w); noCraters(w); noSwap(w);
      rd(w).ticksLeft = (config.roundSeconds - config.blastGrowStartSeconds) * config.tickHz + 2; // the first step two ticks from now
      rd(w).potatoIn = 1;
      tick(w);
      const [b] = potatoes(w);
      expect([rd(w).level, b.data.range]).toEqual([0, config.blastRange]);
      tick(w);
      expect([rd(w).level, b.data.range]).toEqual([1, config.blastRange + config.blastGrowCells]);
      rd(w).potatoIn = 1;
      tick(w);
      expect(potatoes(w).map((p) => p.data.range)).toEqual([b.data.range, b.data.range]);
    });

    it("none outside play: gone with the end of the round, and the clock starts anew with the next one", () => {
      const w = arena({});
      lay(w, 1, 1);
      rd(w).ticksLeft = 1;
      tick(w);
      expect([rd(w).phase, potatoes(w), rd(w).potatoIn]).toEqual(["results", [], 0]);
      tick(w, {}, config.resultsSeconds * config.tickHz - 1);
      expect([rd(w).phase, potatoes(w)]).toEqual(["results", []]);
      tick(w);
      expect([rd(w).phase, rd(w).potatoIn]).toEqual(["play", config.potatoFirstTicks]);
      tick(w, {}, config.potatoFirstTicks - 1);
      expect(potatoes(w)).toEqual([]);
      tick(w);
      expect(potatoes(w).length).toBe(1);
    });
  });

  describe("shove", () => {
    it("a press moves it 3 cells straight ahead at once, the way the stick points or else the player faces; its fuse runs on", () => {
      for (const [dx, dy] of DIRS) for (const walking of [true, false]) {
        const w = quiet({ a: [5, 5] });
        delete w.entities[REACTOR_ID];
        rd(w).tiles = openTiles().replace(/#/g, "."); // room in every direction
        Object.assign(data(w, "a"), walking ? { fx: -dx, fy: -dy } : { fx: dx, fy: dy });
        const b = lay(w, 5 + dx, 5 + dy);
        tick(w, {}, 10);
        tick(w, { a: walking ? press(dx, dy) : press() });
        const [x, y] = [5 + 4 * dx, 5 + 4 * dy];
        expect(b.data).toMatchObject({ cx: x, cy: y, owner: "", rootOwner: "a", shoves: 1, fuse: FUSE - 11, fuseMax: FUSE });
        expect([b.x, b.y]).toEqual([centre(x), centre(y)]);
        tick(w, {}, FUSE - 12);
        expect(potatoes(w).length).toBe(1);
        tick(w);
        expect([potatoes(w).length, blasts(w).map((e) => [e.data.owner, e.data.cx, e.data.cy])]).toEqual([0, [["a", x, y]]]);
      }
    });

    it("one that appeared in the round blasts exactly 5 s later when shoved, too", () => {
      const w = arena({ a: [CX - 1, CY - 1] });
      rd(w).potatoIn = 1;
      tick(w);
      tick(w, { a: press(1) });
      expect(cells(w)).toEqual([[CX + 3, CY - 1]]);
      tick(w, {}, FUSE - 2);
      expect(potatoes(w).length).toBe(1);
      tick(w);
      expect([potatoes(w).length, blasts(w).length]).toEqual([0, 1]);
    });

    it("stops before a wall, pillar, sealed crater, brick, the sea, a bomb and a living player", () => {
      const tile = (ch: string) => (w: World) => setTile(w, 6, 5, ch);
      const scenes: Record<string, (w: World) => void> = {
        wall: tile("#"), sealed: tile(PILLAR), brick: tile("b"), sea: tile(WATER),
        bomb: (w) => lay(w, 6, 5, { owner: "x", rootOwner: "x", type: "normal" }),
        potato: (w) => lay(w, 6, 5),
        player: (w) => put(w, "v", 6, 5),
      };
      for (const [name, prepare] of Object.entries(scenes)) {
        const w = beside({ v: [13, 11] });
        prepare(w);
        tick(w, { a: press() });
        expect({ name, at: cells(w)[0] }).toEqual({ name, at: [5, 5] });
        expect(bombs(w).filter((b) => b.data.owner === "a")).toEqual([]);
      }
      for (const off of [{ dead: true, respawn: 30 }, { warp: 3 }]) { // a ghost or a player in transit is not in the way
        const w = beside({ v: [6, 5] });
        Object.assign(data(w, "v"), off);
        tick(w, { a: press() });
        expect(cells(w)).toEqual([[7, 5]]);
      }
    });

    it("passes over craters, the tile about to fall in, warp tiles and the swap token, and never stops there", () => {
      const over: Record<string, (w: World, x: number) => void> = {
        crater: (w, x) => setTile(w, x, 5, CRATER),
        marked: (w, x) => { Object.assign(rd(w), { crater: idx(x, 5), craterIn: 10 }); },
        warp: (w, x) => { rd(w).warps = [idx(x, 5), idx(1, 1)]; },
      };
      for (const [name, prepare] of Object.entries(over)) for (const [x, end] of [[5, 7], [6, 7], [7, 6]]) {
        const w = beside();
        prepare(w, x);
        tick(w, { a: press() });
        expect({ name, x, at: cells(w) }).toEqual({ name, x, at: [[end, 5]] });
      }
      for (const [from, end] of [[CX - 2, CX + 1], [CX - 3, CX - 1]]) {
        const w = quiet({ a: [from - 1, CY] });
        noSink(w);
        rd(w).swapIn = 1;
        tick(w);
        for (let x = 1; x < config.cols - 1; x++) setTile(w, x, CY, "."); // the row of the token
        lay(w, from, CY);
        tick(w, { a: press(1) });
        expect({ from, at: cells(w), token: get(w, SWAP_ID)?.kind }).toEqual({ from, at: [[end, CY]], token: "pickup" });
      }
    });

    it("with no cell to stop on nothing moves, and the press is an ordinary one", () => {
      const closed = beside();
      setTile(closed, 5, 5, "b");
      const holes = beside();
      for (const x of [5, 6, 7]) setTile(holes, x, 5, CRATER);
      for (const w of [closed, holes]) {
        tick(w, { a: press() });
        expect([cells(w), potatoes(w)[0].data.rootOwner, own(w, "a")?.data.cx]).toEqual([[[4, 5]], "", 3]);
      }
    });

    it("ends in the first cell that burns and goes off there on the next tick, for the shover", () => {
      const w = beside();
      spawn<BlastData>(w, { kind: "blast", x: 0, y: 0, r: 1, data: { owner: "x", ticksLeft: 5, cx: 6, cy: 5, up: 0, down: 0, left: 0, right: 0 } });
      tick(w, { a: press() });
      expect(cells(w)).toEqual([[6, 5]]);
      tick(w);
      expect([cells(w), blasts(w).map((b) => b.data.owner)]).toEqual([[], ["x", "a"]]);
    });

    it("that press drops nothing, triggers nothing and charges nothing, however long it is held", () => {
      const w = beside();
      tick(w, { a: press() }, 30);
      expect([cells(w), bombs(w), data(w, "a").charge]).toEqual([[[7, 5]], [], 0]);
      const t = quiet({ a: [11, 11] });
      tick(t, { a: bomb });
      put(t, "a", 3, 5);
      tick(t);
      lay(t, 4, 5);
      tick(t, { a: press(1) });
      expect([cells(t), own(t, "a").data.remote, own(t, "a").data.fuse]).toEqual([[[7, 5]], undefined, config.fuseTicks - 2]);
      tick(t);
      tick(t, { a: press(-1) }); // facing away from it: an ordinary press again
      expect(own(t, "a").data.remote).toBe(true);
    });

    it("needs a fresh press, by a living player on the field, on the cell next to it", () => {
      const held = beside();
      data(held, "a").held = true;
      const ghost = beside();
      Object.assign(data(ghost, "a"), { dead: true, respawn: 30 });
      const transit = beside();
      data(transit, "a").warp = 3;
      const far = beside();
      put(far, "a", 2, 5);
      const on = beside();
      put(on, "a", 4, 5);
      const away = beside();
      for (const [name, w, inp] of [["held", held, press()], ["ghost", ghost, press()], ["transit", transit, press()], ["far", far, press()], ["on", on, press()], ["away", away, press(0, 1)], ["no press", beside(), right]] as const) {
        tick(w, { a: inp });
        expect({ name, at: cells(w), root: potatoes(w)[0].data.rootOwner }).toEqual({ name, at: [[4, 5]], root: "" });
      }
    });

    it("neither needs the shoulder's cooldown nor starts it", () => {
      const w = beside();
      data(w, "a").shoveCd = 40;
      tick(w, { a: press() });
      expect([cells(w), data(w, "a").shoveCd]).toEqual([[[7, 5]], 39]);
      put(w, "a", 6, 5);
      data(w, "a").shoveCd = 0;
      tick(w);
      tick(w, { a: press() });
      expect([cells(w), data(w, "a").shoveCd, potatoes(w)[0].data.shoves]).toEqual([[[10, 5]], 0, 2]);
    });

    it("a rival who can be shoved comes first, and the potato stays", () => {
      const w = beside({ v: [3, 5] });
      put(w, "v", 4, 5); // stands on it, as it appeared under them
      tick(w, { a: press() });
      expect([cells(w), cellOf(pl(w, "v").x), data(w, "a").shoveCd]).toEqual([[[4, 5]], 6, config.shoulderCooldownTicks]);
    });

    it("of two who press at once the nearest shoves it, on a tie the lowest id; the other's press does nothing", () => {
      for (const [back, winner, end] of [[0, "a", [8, 5]], [3, "b", [5, 2]]] as const) {
        const w = quiet({ b: [5, 6], a: [4, 5] }); // a shoves it right, b up
        lay(w, 5, 5);
        pl(w, "a").x -= back;
        tick(w, { a: press(1), b: press(0, -1) });
        const [p] = potatoes(w);
        expect({ winner, at: cells(w), root: p.data.rootOwner, shoves: p.data.shoves, bombs: bombs(w).length }).toEqual({ winner, at: [end], root: winner, shoves: 1, bombs: 0 });
      }
    });

    it("nobody walks into it where it lands, and its old cell is open in the same tick", () => {
      const w = beside({ v: [8, 5] });
      pl(w, "a").x = centre(4) - config.cell / 2 - 1;
      pl(w, "v").x = centre(7) + config.cell / 2 + 1;
      tick(w, { a: press(1), v: { dx: -1, dy: 0, action: false } });
      expect([cells(w), cellOf(pl(w, "a").x), cellOf(pl(w, "v").x)]).toEqual([[[7, 5]], 4, 8]);
    });
  });

  describe("credit", () => {
    const pots = (w: World, ...ids: string[]) => ids.map((id) => data(w, id).pend);

    it("goes to the last player who shoved it, also when another player's blast sets it off", () => {
      for (const lit of [false, true]) {
        const w = beside({ b: [10, 5], v: [13, 11], c: [13, 1] });
        tick(w, { a: press() }); // to (7,5)
        put(w, "b", 8, 5);
        tick(w, { b: press(-1) }); // back to (4,5), next to a
        expect([cells(w), potatoes(w)[0].data.rootOwner]).toEqual([[[4, 5]], "b"]);
        put(w, "a", 1, 11);
        put(w, "b", 13, 9);
        put(w, "v", 3, 5);
        data(w, "v").bombs = 0;
        if (lit) lay(w, 5, 5, { owner: "c", rootOwner: "c", type: "normal", fuse: 1 });
        else potatoes(w)[0].data.fuse = 1;
        tick(w);
        expect([data(w, "v").dead, data(w, "v").killer, pots(w, "a", "b", "c")]).toEqual([true, "b", [0, 1, 0]]);
      }
    });

    it("goes to nobody while no one has shoved it, for knockouts, hits, crates and shockwaves", () => {
      const w = quiet({ a: [3, 5], v: [5, 5], s: [4, 7], o: [13, 11] });
      data(w, "s").shield = true;
      setTile(w, 4, 6, ".");
      setTile(w, 2, 5, "b");
      lay(w, 4, 5, { fuse: 1 });
      tick(w);
      expect(["a", "v"].map((id) => [data(w, id).dead, data(w, id).killer, data(w, id).hitBy])).toEqual([[true, "", ""], [true, "", ""]]);
      expect([data(w, "s").shield, data(w, "s").dead, data(w, "s").hitBy]).toEqual([false, false, ""]);
      expect(tileAt(rd(w), 2, 5)).toBe(".");
      expect(pots(w, "a", "v", "s", "o")).toEqual([0, 0, 0, 0]);
      tick(w, {}, 10); // the bombs they spilled count for nobody either
      expect(bodies<PlayerData>(w, "player").map((p) => [p.data.pend, p.data.kos, p.data.hitBy])).toEqual([[0, 0, ""], [0, 0, ""], [0, 0, ""], [0, 0, ""]]);
    });

    it("drowned by its shockwave: nobody's, unless somebody shoved it", () => {
      for (const root of ["", "a", "gone"]) {
        const w = quiet({ a: [13, 11], v: [4, 5] });
        for (const x of [2, 3]) setTile(w, x, 5, WATER);
        lay(w, 7, 5, { fuse: 1, rootOwner: root });
        tick(w);
        expect([data(w, "v").drowned, data(w, "v").killer, pots(w, "a")]).toEqual([true, root, [root === "a" ? 1 : 0]]);
      }
    });

    it("the shover burned by it scores nothing", () => {
      const w = beside();
      tick(w, { a: press() });
      put(w, "a", 6, 5);
      potatoes(w)[0].data.fuse = 1;
      tick(w);
      expect([data(w, "a").dead, data(w, "a").killer, tally(w, "a")]).toEqual([true, "", [0, 0, 0]]);
    });

    it("a shover who has left is no trouble", () => {
      const w = beside({ v: [8, 5] });
      setTile(w, 7, 4, "b");
      tick(w, { a: press() });
      leavePlayer(w, rules, "a");
      tick(w, {}, FUSE + 5);
      expect([cells(w), data(w, "v").dead, pots(w, "v")]).toEqual([[], true, [0]]);
    });

    it("everything a shoved one sets off counts for its shover; an unshoved one passes on whose blast lit it", () => {
      for (const [root, by] of [["a", "a"], ["", "b"]]) {
        const w = quiet({ a: [13, 11], b: [1, 11], c: [13, 1], v: [9, 5] });
        delete w.entities[REACTOR_ID];
        rd(w).reactorIn = 300;
        lay(w, 3, 5, { owner: "b", rootOwner: "b", type: "normal", fuse: 1 });
        lay(w, 5, 5, { rootOwner: root });
        lay(w, 7, 5, { owner: "c", rootOwner: "c", type: "normal" });
        tick(w);
        expect(blasts(w).map((e) => [e.data.cx, e.data.owner])).toEqual([[3, "b"], [5, by], [7, by]]);
        expect([data(w, "v").killer, pots(w, "a", "b", "c")]).toEqual([by, [root ? 1 : 0, root ? 0 : 1, 0]]);
        expect([data(w, "c").extraIn, data(w, "a").extraIn]).toEqual([config.extraBombTicks, 0]); // the slot of the bomb's own owner only
      }
    });

    it("a blast that counts for nobody sets bombs off for their own owners, on its first tick and while it burns", () => {
      for (const late of [false, true]) {
        const w = quiet({ a: [13, 11], v: [7, 9] });
        delete w.entities[REACTOR_ID];
        rd(w).reactorIn = 300;
        const mine = () => lay(w, 5, 9, { owner: "a", rootOwner: "a", type: "normal" });
        lay(w, 3, 9, { fuse: 1 });
        if (!late) mine();
        tick(w);
        if (late) {
          expect(blasts(w).length).toBe(1);
          mine();
          tick(w);
        }
        expect(blasts(w).map((b) => b.data.owner).sort()).toEqual(["", "a"]);
        expect([data(w, "v").killer, pots(w, "a")]).toEqual(["a", [1]]);
        expect(data(w, "a").saved).toBe(config.koRefundTicks - config.extraBombTicks); // the refund had a's recharge to pay
      }
    });

    it("where such a blast and a player's burn the same cell, the knockout is the player's", () => {
      const w = quiet({ a: [13, 11], v: [5, 5] });
      lay(w, 4, 5, { fuse: 1 });
      lay(w, 7, 5, { owner: "a", rootOwner: "a", type: "normal", fuse: 1 });
      tick(w);
      expect([data(w, "v").killer, pots(w, "a")]).toEqual(["a", [1]]);
    });

    it("one nobody shoved does not set the reactor off, neither at once nor while it burns; a shoved one does, for the shover", () => {
      const cell = idx(CX, CY);
      for (const root of ["", "a"]) {
        const w = quiet({ a: [13, 11], v: [CX, CY + 1] });
        lay(w, CX, CY - 1, { rootOwner: root, fuse: 3 });
        const times = dangerCells(w, rd(w)); // bots see the same coming
        expect([times.has(cell), times.has(idx(CX + 2, CY))]).toEqual([true, root !== ""]);
        tick(w, {}, 3);
        expect(blasts(w)[0].data.down).toBe(1); // the arm ends there
        tick(w, {}, config.blastTicks - 1);
        expect(reactor(w) !== undefined).toBe(root === "");
        expect([data(w, "v").dead, data(w, "v").killer, pots(w, "a")]).toEqual(root ? [true, "a", [1]] : [false, "", [0]]);
      }
      const w = quiet({ a: [13, 11] }); // lit by a player's blast it passes it on
      lay(w, CX, CY - 1);
      lay(w, CX - 2, CY - 1, { owner: "a", rootOwner: "a", type: "normal", fuse: 1 });
      expect(dangerCells(w, rd(w)).has(idx(CX + 2, CY))).toBe(true);
      tick(w);
      expect(reactor(w)).toBeUndefined();
    });

    it("whoever a shoulder shoved into it is the shover's, even out of a blast that counts for nobody", () => {
      const w = quiet({ a: [13, 11], v: [5, 5] });
      Object.assign(data(w, "v"), { shovedBy: "a", shovedIn: 10 });
      lay(w, 4, 5, { fuse: 1 });
      tick(w);
      expect([data(w, "v").killer, pots(w, "a")]).toEqual(["a", [1]]);
    });

    it("touches no bomb slot: the shover can drop a bomb while it lies there, and after its blast without a wait", () => {
      const w = beside();
      tick(w, { a: press() });
      put(w, "a", 1, 11);
      tick(w);
      tick(w, { a: bomb });
      expect([own(w, "a").data.cx, own(w, "a").data.type]).toEqual([1, "normal"]);
      const v = beside();
      tick(v, { a: press() });
      put(v, "a", 1, 11);
      potatoes(v)[0].data.fuse = 1;
      tick(v);
      expect([data(v, "a").bombs, data(v, "a").extraIn, blasts(v)[0].data.remote]).toEqual([1, 0, undefined]);
      const c = beside(); // but crates it breaks shorten a recharge that runs
      Object.assign(data(c, "a"), { bombs: 0, extraIn: 50 });
      tick(c, { a: press() });
      setTile(c, 8, 5, "b");
      put(c, "a", 1, 11);
      potatoes(c)[0].data.fuse = 1;
      tick(c);
      expect(data(c, "a").extraIn).toBe(50 - 2 - config.crateCutTicks);
    });
  });

  it("goes without a blast with a sinking ring", () => {
    const w = quiet();
    lay(w, 1, 5);
    rd(w).sinkIn = 1;
    tick(w);
    expect([potatoes(w), blasts(w)]).toEqual([[], []]);
  });

  it("bots do not blow their bomb for a hit that would count for the rival who shoved a potato in its reach", () => {
    /** On how many of the first 10 bots' ticks one presses; its bomb reaches the potato, and only that reaches v. */
    const presses = (root: string): number => {
      let count = 0;
      for (let n = 0; n < 10; n++) for (let t = 0; t < 4; t++) {
        const w = quiet({ bot: [13, 1], v: [7, 9], c: [1, 1] });
        delete w.entities[REACTOR_ID];
        rd(w).reactorIn = 300;
        data(w, "v").bombs = 0;
        lay(w, 3, 9, { owner: "bot", rootOwner: "bot", type: "normal", fuse: 20, fuseMax: config.fuseTicks });
        lay(w, 5, 9, { rootOwner: root });
        w.tick = 700 + t;
        if (rules.bot!(w, "bot", n).action) count++;
      }
      return count;
    };
    expect([presses("") > 0, presses("bot") > 0, presses("c")]).toEqual([true, true, 0]);
  });

  it("same seed and inputs, shoves included: the same world", () => {
    const run = () => {
      const w = createWorld(4);
      rules.init!(w);
      for (const id of ["a", "b", "bot:1", "bot:2"]) joinPlayer(w, rules, id, id);
      const shoved = new Set<string>();
      for (let t = 0; t < 1200; t++) {
        const inputs: Record<string, Input> = {};
        ["bot:1", "bot:2"].forEach((id, i) => { inputs[id] = rules.bot!(w, id, i + 1); });
        const [p] = potatoes(w);
        const [id, side] = t % 20 < 10 ? ["a", -1] as const : ["b", 1] as const; // they take turns: put beside it, they shove it past each other
        if (p && t % 10 === 0 && tileAt(rd(w), p.data.cx + side, p.data.cy) === ".") {
          put(w, id, p.data.cx + side, p.data.cy);
          inputs[id] = press(-side);
        }
        runTick(w, rules, inputs);
        for (const b of potatoes(w)) if (b.data.shoves) shoved.add(b.id + b.data.shoves);
      }
      expect(shoved.size).toBeGreaterThan(3);
      return JSON.stringify(w);
    };
    expect(run()).toBe(run());
  });

  describe("bots", () => {
    const AGED = FUSE - 20; // fuse of a potato that has lain there for more than a second, on a tick on which bots shove one
    const N = 1; // the bot number of a
    const alone = (more: Record<string, [number, number]> = {}, fuse = AGED): World => {
      const w = beside(more);
      potatoes(w)[0].data.fuse = fuse;
      return w;
    };
    /** a in a dead end that only the potato on (4,5) leaves open. */
    const trap = (more: Record<string, [number, number]> = {}): World => {
      const w = alone(more);
      for (const [x, y] of [[2, 5], [3, 4], [3, 6]]) setTile(w, x, y, "b");
      return w;
    };
    /** Plays a as bot n for so many ticks; the others stand still. */
    const play = (w: World, n: number, ticks: number, each: (inp: Input) => void = () => {}) => {
      for (let t = 0; t < ticks; t++) {
        const inp = rules.bot!(w, "a", n);
        each(inp);
        tick(w, { a: inp });
      }
    };

    it("shove one beside them at a rival, who is knocked out for them", () => {
      const w = alone({ v: [8, 5] });
      play(w, N, 1);
      expect([cells(w), potatoes(w)[0].data.rootOwner]).toEqual([[[7, 5]], "a"]);
      play(w, N, AGED);
      expect([data(w, "a").deaths, data(w, "v").deaths, data(w, "v").killer]).toEqual([0, 1, "a"]);
    });

    it("of two beside them shove the one that hits a rival", () => {
      for (const flip of [false, true]) {
        const w = quiet({ a: [5, 5], v: flip ? [9, 5] : [1, 5] });
        lay(w, 4, 5, { fuse: AGED });
        lay(w, 6, 5, { fuse: AGED });
          expect(rules.bot!(w, "a", N)).toEqual(press(flip ? 1 : -1));
      }
    });

    it("leave a new one alone for its first second, but not one that another bomb is about to set off", () => {
      const w = alone({}, FUSE);
      expect(rules.bot!(w, "a", N).action).toBe(false);
      potatoes(w)[0].data.fuse = FUSE - 16;
      expect(rules.bot!(w, "a", N)).toEqual(press(1));
      potatoes(w)[0].data.fuse = FUSE;
      const { data: other } = spawn<BombData>(w, { kind: "bomb", x: centre(6), y: centre(5), r: 1, data: { owner: "x", rootOwner: "x", fuse: 40, fuseMax: 45, range: 2, type: "normal", cx: 6, cy: 5 } });
      expect(rules.bot!(w, "a", N)).toEqual(press(1));
      other.range = 1; // does not reach it
      expect(rules.bot!(w, "a", N).action).toBe(false);
    });

    it("shove it away to save themselves, and let go of the button first", () => {
      for (const held of [false, true]) {
        const w = trap();
        data(w, "a").held = held;
        potatoes(w)[0].data.fuse = AGED + 1;
        const pressed: boolean[] = [];
        play(w, N, 3, (inp) => pressed.push(inp.action));
        expect([pressed, cells(w)]).toEqual([[false, true, false], [[7, 5]]]);
        play(w, N, AGED);
        expect([data(w, "a").deaths, potatoes(w)]).toEqual([0, []]);
      }
    });

    it("do not shove it where it would burn them", () => {
      const presses = (change: (w: World) => void): boolean => {
        const w = trap();
        change(w);
        return rules.bot!(w, "a", N).action;
      };
      expect(presses(() => {})).toBe(true);
      expect(presses((w) => setTile(w, 6, 5, "b"))).toBe(false); // one cell on it still reaches into the dead end
      const fire = (cx: number) => (w: World) => {
        spawn<BlastData>(w, { kind: "blast", x: centre(cx), y: centre(5), r: 1, data: { owner: "v", ticksLeft: 6, cx, cy: 5, up: 0, down: 0, left: 0, right: 0 } });
      };
      expect(presses(fire(5))).toBe(false); // goes off right there
      expect(presses(fire(7))).toBe(true); // out of reach
    });

    /** Which of 30 bots, one at a time, shove a potato on (7,5) from three cells off its cross, and the deaths on the way. */
    const walkers = (more: Partial<BombData> = {}) => {
      const shovers: number[] = [];
      let deaths = 0;
      for (let n = 1; n <= 30; n++) {
        const w = quiet({ a: [4, 5], v: [1, 11] });
          data(w, "a").extraIn = 200; // no bomb of its own, so only a walk brings it there
        data(w, "a").bombs = 0;
        lay(w, 7, 5, { fuse: FUSE - 5, ...more });
        const before = potatoes(w)[0].data.shoves ?? 0;
        let done = false;
        play(w, n, FUSE + 5, () => { done ||= (potatoes(w)[0]?.data.shoves ?? 0) > before; });
        if (done) shovers.push(n);
        deaths += data(w, "a").deaths;
      }
      return { shovers, deaths };
    };

    it("about one in three walks up to a potato, shoves it and gets away; nobody chases one they shoved last", () => {
      const fresh = walkers();
      expect(fresh.shovers.length).toBeGreaterThanOrEqual(6);
      expect(fresh.shovers.length).toBeLessThanOrEqual(18);
      expect(fresh.deaths).toBe(0);
      expect(walkers({ rootOwner: "v", shoves: 1 }).shovers).toEqual(fresh.shovers);
      expect(walkers({ rootOwner: "a", shoves: 1 }).shovers.length).toBeLessThan(fresh.shovers.length / 2); // these only stroll into it
      expect(walkers({ fuse: 30 }).shovers.length).toBeLessThan(fresh.shovers.length / 2); // no time to get clear again
    });

    it("over whole rounds they bat potatoes around, and rarely burn in their own", () => {
      const seen = new Map<string, Set<string>>(); // who shoved each potato
      let own = 0;
      for (const seed of [101, 202, 303, 404]) {
        const w = createWorld(seed);
        rules.init!(w);
        const ids = Array.from({ length: 8 }, (_, i) => `bot:${i + 1}`);
        for (const id of ids) joinPlayer(w, rules, id, id);
        const last = new Map<string, Entity<BombData>>();
        const deaths = new Map<string, number>();
        while (rd(w).phase === "play") {
          const inputs: Record<string, Input> = {};
          ids.forEach((id, i) => { inputs[id] = rules.bot!(w, id, i + 1); });
          runTick(w, rules, inputs);
          for (const b of potatoes(w)) {
            const by = seen.get(seed + b.id) ?? new Set();
            if (b.data.shoves) by.add(b.data.rootOwner);
            seen.set(seed + b.id, by);
            last.set(b.id, b);
          }
          for (const p of bodies<PlayerData>(w, "player")) {
            const died = p.data.deaths > (deaths.get(p.id) ?? 0);
            deaths.set(p.id, p.data.deaths);
            if (!died || p.data.drowned) continue;
            // In a blast that began where a potato it had shoved last lay.
            if (blasts(w).some((e) => e.data.owner === p.id && [...last.values()].some((b) => b.data.shoves && b.data.rootOwner === p.id && b.data.cx === e.data.cx && b.data.cy === e.data.cy)
              && (e.data.cx === cellOf(p.x) || e.data.cy === cellOf(p.y)))) own++;
          }
        }
      }
      const by = [...seen.values()];
      // Measured over 24 rounds: a good half shoved, one in six by two bots or more, 0.2 of a round's 80 knockouts by the own shove.
      expect(by.filter((s) => s.size > 0).length / by.length).toBeGreaterThan(0.35);
      expect(by.filter((s) => s.size > 1).length).toBeGreaterThan(2);
      expect(own).toBeLessThanOrEqual(6);
    });
  });
});

describe("swap token", () => {
  const CX = REACTOR_CX, CY = REACTOR_CY;
  const token = (w: World) => get<PickupData>(w, SWAP_ID);
  const at = (w: World, id: string) => [pl(w, id).x, pl(w, id).y];
  const cell = (cx: number, cy: number) => [centre(cx), centre(cy)];
  const quiet = (w: World) => { noSink(w); noCraters(w); rd(w).speedIn = 1e9; };
  const lead = (w: World, id: string) => { pl(w, id).data.ko = 3; pl(w, id).data.lead = true; };
  const lay = (w: World, cx: number, cy: number, data: Partial<BombData> = {}) =>
    spawn<BombData>(w, { kind: "bomb", x: centre(cx), y: centre(cy), r: 1, data: { owner: "x", rootOwner: "x", fuse: 45, fuseMax: 45, range: 2, type: "normal", cx, cy, ...data } });

  /** The token lies there, nobody has taken it. */
  function ready(players: Record<string, [number, number]>, leader = ""): World {
    const w = arena(players);
    quiet(w);
    rd(w).swapIn = 1;
    tick(w);
    expect(token(w)).toBeDefined();
    if (leader) lead(w, leader);
    return w;
  }

  it("appears on the centre cell exactly 30 s into the round, once per round, and never from a brick", () => {
    const w = createWorld(2); // nobody there to take it
    rules.init!(w);
    quiet(w);
    expect(config.swapTokenTicks).toBe(450);
    for (let round = 1; round <= 2; round++) {
      expect([rd(w).round, rd(w).swapIn, rd(w).swapped, token(w)]).toEqual([round, 450, null, undefined]);
      tick(w, {}, 449);
      expect([rd(w).swapIn, token(w)]).toEqual([1, undefined]);
      tick(w);
      expect(rd(w).swapIn).toBe(0);
      expect(token(w)).toMatchObject({ kind: "pickup", x: centre(CX), y: centre(CY), data: { type: SWAP_PICKUP, cx: CX, cy: CY } });
      expect(token(w)!.data.ttl).toBeUndefined();
      tick(w, {}, 1000);
      expect(token(w)).toBeDefined(); // it does not expire
      delete w.entities[SWAP_ID];
      rd(w).swapped = { by: "x", leader: "y", x: 0, y: 0 };
      while (rd(w).phase === "play") { tick(w); expect(token(w)).toBeUndefined(); }
      expect(rd(w).swapIn).toBe(0);
      tick(w, {}, config.resultsSeconds * config.tickHz);
      quiet(w);
    }
    expect(PICKUP_TYPES.some((t) => t.name === SWAP_PICKUP)).toBe(false);
  });

  it("one left lying is gone with the round", () => {
    const w = ready({ a: [1, 1] });
    rd(w).ticksLeft = 1;
    tick(w, {}, 1 + config.resultsSeconds * config.tickHz);
    expect([rd(w).round, token(w), rd(w).swapIn]).toEqual([2, undefined, 450]);
  });

  it("the reactor gives way without a blast, stays away while it lies there, and returns 375 ticks after it was taken", () => {
    const w = arena({ a: [1, 1], b: [13, 11] });
    quiet(w);
    rd(w).swapIn = 2;
    tick(w);
    expect(reactor(w)).toBeDefined();
    tick(w);
    expect([reactor(w), rd(w).reactorIn, blasts(w)]).toEqual([undefined, 0, []]);
    for (let t = 0; t < 500; t++) { tick(w); expect([reactor(w), rd(w).reactorIn]).toEqual([undefined, 0]); }
    lead(w, "b");
    put(w, "a", CX, CY);
    tick(w);
    expect([token(w), rd(w).reactorIn]).toEqual([undefined, 375]);
    put(w, "b", 13, 11); // off the centre
    tick(w, {}, 374);
    expect(reactor(w)).toBeUndefined();
    tick(w);
    expect(reactor(w)!.data).toMatchObject({ range: config.reactorRange, cx: CX, cy: CY });
  });

  it("a reactor on its way does not come once the token is due", () => {
    const w = arena({});
    quiet(w);
    delete w.entities[REACTOR_ID];
    Object.assign(rd(w), { reactorIn: 5, swapIn: 3 });
    for (let t = 0; t < 20; t++) { tick(w); expect(reactor(w)).toBeUndefined(); }
    expect([rd(w).reactorIn, token(w) !== undefined]).toEqual([0, true]);
  });

  it("waits for any other bomb on the cell to be gone, and no reactor takes its place meanwhile", () => {
    const w = arena({ a: [1, 1] });
    quiet(w);
    delete w.entities[REACTOR_ID];
    lay(w, CX, CY, { fuse: 20 });
    rd(w).swapIn = 3;
    for (let t = 1; t <= 20; t++) {
      tick(w);
      expect({ t, token: token(w), reactor: reactor(w), swapIn: rd(w).swapIn }).toEqual({ t, token: undefined, reactor: undefined, swapIn: Math.max(1, 3 - t) });
    }
    expect(bombs(w)).toEqual([]);
    tick(w); // the blast still burns there: it does not mind
    expect([token(w) !== undefined, rd(w).swapIn, reactor(w)]).toEqual([true, 0, undefined]);
    tick(w, {}, 20);
    expect(token(w)).toBeDefined();
  });

  it("whoever steps on its cell trades places with the leader, to the pixel, and nothing else changes hands", () => {
    const w = ready({ a: [CX - 1, CY], b: [11, 9] }, "b");
    const a = pl(w, "a"), b = pl(w, "b");
    b.x += 7;
    b.data.pend = 2;
    b.data.pendIn = 50;
    a.data.score = 1;
    a.data.shoved = b.data.shoved = 9;
    tick(w, { a: right }, 3);
    expect([token(w) !== undefined, rd(w).swapped]).toEqual([true, null]); // not on the cell yet
    tick(w, { a: right });
    expect(at(w, "a")).toEqual([centre(11) + 7, centre(9)]);
    expect(at(w, "b")).toEqual([centre(CX - 1) + 4 * config.moveSpeed, centre(CY)]);
    expect([token(w), rd(w).swapped]).toEqual([undefined, { by: "a", leader: "b", x: centre(11) + 7, y: centre(9) }]);
    for (const p of [a, b]) expect([p.vx, p.vy, p.data.charge, p.data.seal, p.data.shoved, p.data.onWarp]).toEqual([0, 0, 0, 0, 0, false]);
    expect([a.data.protect, b.data.protect]).toEqual([config.swapImmunityTicks, 0]);
    expect([a.data.ko, a.data.score, a.data.lead, a.data.pend]).toEqual([0, 1, false, 0]);
    expect([b.data.ko, b.data.lead, b.data.pend, b.data.pendIn]).toEqual([3, true, 2, 46]);
    tick(w, {}, 50);
    expect(rd(w).swapped).toEqual({ by: "a", leader: "b", x: centre(11) + 7, y: centre(9) }); // the client can still tell
  });

  it("a charge ends with the swap, and the leader's bomb stays where it lies", () => {
    const w = ready({ a: [1, 1], b: [11, 9] }, "b");
    tick(w, { b: bomb }, 5);
    expect(pl(w, "b").data.charge).toBe(5);
    put(w, "a", CX, CY);
    tick(w, { b: bomb });
    expect(at(w, "b")).toEqual(cell(CX, CY));
    expect([pl(w, "b").data.charge, bombs(w).map((b) => [b.data.owner, b.data.cx, b.data.cy, b.data.type])]).toEqual([0, [["b", 11, 9, "normal"]]]);
    tick(w, { a: right }, 8);
    expect(at(w, "a")).toEqual(cell(12, 9)); // walks off it
  });

  it("the taker is safe from blasts for exactly 1 s, the leader not at all", () => {
    expect(config.swapImmunityTicks).toBe(config.tickHz);
    const burn = (w: World, cx: number, cy: number) =>
      spawn<BlastData>(w, { kind: "blast", x: centre(cx), y: centre(cy), r: 1, data: { owner: "", ticksLeft: 99, cx, cy, up: 0, down: 0, left: 0, right: 0 } });
    const w = ready({ a: [1, 1], b: [11, 9] }, "b");
    put(w, "a", CX, CY);
    burn(w, 11, 9);
    pl(w, "b").data.protect = 1; // runs out in this tick: only the swap saves b from the fire
    tick(w);
    for (let t = 1; t < 15; t++) {
      expect({ t, at: at(w, "a"), dead: pl(w, "a").data.dead }).toEqual({ t, at: cell(11, 9), dead: false });
      tick(w);
    }
    expect([pl(w, "a").data.dead, pl(w, "b").data.dead]).toEqual([false, false]);
    tick(w);
    expect(pl(w, "a").data.dead).toBe(true);

    const v = ready({ a: [1, 1], b: [11, 9] }, "b");
    burn(v, CX, CY);
    put(v, "a", CX, CY);
    tick(v);
    expect([pl(v, "a").data.dead, pl(v, "b").data.dead]).toEqual([false, true]); // the leader lands in the fire a stood in
  });

  it("longer protection the taker already has is kept", () => {
    const w = ready({ a: [1, 1], b: [11, 9] }, "b");
    put(w, "a", CX, CY);
    pl(w, "a").data.protect = 25;
    tick(w);
    expect([rd(w).swapped?.by, pl(w, "a").data.protect]).toEqual(["a", 24]);
  });

  it("stays for the leader, without a leader, for a ghost leader, one in transit, and for ghosts and players in transit; taken as soon as it can be", () => {
    const cases: Record<string, { on: string; set: (w: World) => void }> = {
      "the leader": { on: "b", set: () => {} },
      "no leader": { on: "a", set: (w) => { pl(w, "b").data.ko = 0; pl(w, "b").data.lead = false; } },
      "leader is a ghost": { on: "a", set: (w) => { Object.assign(pl(w, "b").data, { dead: true, respawn: 99 }); } },
      "leader in transit": { on: "a", set: (w) => { pl(w, "b").data.warp = 9; } },
      "a ghost": { on: "a", set: (w) => { Object.assign(pl(w, "a").data, { dead: true, respawn: 99 }); } },
      "in transit": { on: "a", set: (w) => { pl(w, "a").data.warp = 9; } },
    };
    for (const [name, { on, set }] of Object.entries(cases)) {
      const w = ready({ a: [1, 1], b: [11, 9] }, "b");
      put(w, on, CX, CY);
      set(w);
      const was = [at(w, "a"), at(w, "b")];
      tick(w, {}, 5);
      expect({ name, token: token(w) !== undefined, swapped: rd(w).swapped, at: [at(w, "a"), at(w, "b")] }).toEqual({ name, token: true, swapped: null, at: was });
      put(w, "b", 11, 9);
      put(w, "a", CX, CY);
      for (const id of ["a", "b"]) Object.assign(pl(w, id).data, { dead: false, warp: 0, respawn: 0 });
      lead(w, "b");
      tick(w);
      expect({ name, by: rd(w).swapped?.by, at: at(w, "a") }).toEqual({ name, by: "a", at: cell(11, 9) });
    }
  });

  it("of several on the cell the nearest to its middle takes it, then the first to have joined", () => {
    const by = (offs: number[]): string => {
      const w = ready({ a: [1, 1], b: [1, 3], c: [1, 5], l: [11, 9] }, "l");
      ["a", "b", "c"].forEach((id, i) => { put(w, id, CX, CY); pl(w, id).x += offs[i]; });
      tick(w);
      return rd(w).swapped!.by;
    };
    expect([by([9, -3, 5]), by([9, 5, -5]), by([0, 0, 0])]).toEqual(["b", "b", "a"]);
  });

  it("put on a warp tile the taker is not whisked away before stepping off it", () => {
    const w = ready({ a: [1, 1], b: [3, 7] }, "b");
    rd(w).warps = [idx(3, 7), idx(11, 5)];
    pl(w, "b").data.onWarp = true;
    put(w, "a", CX, CY);
    tick(w);
    expect([pl(w, "a").data.onWarp, pl(w, "b").data.onWarp]).toEqual([true, false]);
    tick(w, {}, 5);
    expect([at(w, "a"), pl(w, "a").data.warp]).toEqual([cell(3, 7), 0]);
  });

  it("put in the leader's crater the taker starts the sealing anew", () => {
    const w = ready({ a: [1, 1], b: [11, 9] }, "b");
    setTile(w, 11, 9, CRATER);
    tick(w, {}, 10);
    expect(pl(w, "b").data.seal).toBe(10);
    put(w, "a", CX, CY);
    tick(w);
    expect([pl(w, "a").data.seal, pl(w, "b").data.seal]).toEqual([1, 0]);

    const v = ready({ a: [CX - 1, CY], b: [CX - 1, CY] }, "b"); // both in one crater: a steps out of it and is put back in the same tick
    setTile(v, CX - 1, CY, CRATER);
    pl(v, "a").x += 19;
    tick(v, {}, 10);
    tick(v, { a: right });
    expect([rd(v).swapped?.by, pl(v, "a").data.seal, pl(v, "b").data.seal]).toEqual(["a", 1, 0]);
  });

  it("nobody spawns on its cell and no speed pickup lands there while it lies there", () => {
    /** Only the plaza is floor: three cells, the token on the middle one. */
    const narrow = (w: World) => { rd(w).tiles = openTiles().replace(/\./g, "#"); for (const x of [CX - 1, CX, CX + 1]) setTile(w, x, CY, "."); };
    const w = ready({});
    narrow(w);
    const cells = new Set<number>();
    for (let k = 0; k < 60; k++) cells.add(freeCell(w, rd(w))[0]);
    expect([...cells].sort()).toEqual([CX - 1, CX + 1]);
    for (let k = 0; k < 3; k++) { rd(w).speedIn = 1; tick(w); }
    const speeds = bodies<PickupData>(w, "pickup").filter((k) => k.data.type === SPEED_PICKUP);
    expect(speeds.map((k) => k.data.cx).sort()).toEqual([CX - 1, CX + 1]);
    delete w.entities[SWAP_ID];
    for (let k = 0; k < 60; k++) cells.add(freeCell(w, rd(w))[0]);
    expect(cells.size).toBe(3); // the cell itself is a fine one
  });

  it("swapPartner is the leader while they are on the field, from any list of entities", () => {
    const w = ready({ a: [1, 1], b: [11, 9] });
    const partner = () => swapPartner(Object.values(w.entities))?.id;
    expect(partner()).toBeUndefined();
    lead(w, "b");
    expect(partner()).toBe("b");
    pl(w, "b").data.warp = 1;
    expect(partner()).toBeUndefined();
    Object.assign(pl(w, "b").data, { warp: 0, dead: true });
    expect(partner()).toBeUndefined();
  });

  describe("bots", () => {
    const run = (w: World, n: number, each: () => boolean | void) => {
      for (let t = 0; t < n; t++) { tick(w, { bot: rules.bot!(w, "bot", 1) }); if (each()) return; }
    };

    it("walk to it past a brick they could bomb, and swap", () => {
      const w = ready({ bot: [CX - 4, CY - 1], b: [13, 11] }, "b");
      setTile(w, CX - 4, CY - 2, "b");
      run(w, 5 * 8 + 4, () => rd(w).swapped !== null);
      expect(rd(w).swapped).toMatchObject({ by: "bot", leader: "b" });
      expect([at(w, "bot"), bombs(w)]).toEqual([cell(13, 11), []]);
    });

    it("leave it alone when they lead themselves or there is nobody to trade places with", () => {
      const first = (leader: string): Input => {
        const w = ready({ bot: [CX - 1, CY], b: [13, 11] }, leader);
        setTile(w, CX - 1, CY - 1, "b"); // a brick to bomb from where it stands
        w.tick = 700;
        return rules.bot!(w, "bot", 0);
      };
      expect(first("b")).toEqual(right);
      expect(first("bot")).toEqual(bomb);
      expect(first("")).toEqual(bomb);
    });
  });
});

describe("bots and determinism", () => {
  function botRun(seed: number, ticks: number, each: (w: World) => void = () => {}): World {
    const w = createWorld(seed);
    rules.init!(w);
    for (let i = 1; i <= 8; i++) joinPlayer(w, rules, `bot:${i}`, `bot${i}`);
    for (let t = 0; t < ticks; t++) {
      const inputs: Record<string, Input> = {};
      for (let i = 1; i <= 8; i++) inputs[`bot:${i}`] = rules.bot!(w, `bot:${i}`, i);
      runTick(w, rules, inputs);
      each(w);
    }
    return w;
  }

  it("same seed and inputs give the same world", () => {
    expect(JSON.stringify(botRun(9, 600))).toBe(JSON.stringify(botRun(9, 600)));
    const swapped = botRun(1, 1200); // the swap token included
    expect(rd(swapped).swapped).not.toBeNull();
    expect(JSON.stringify(botRun(1, 1200))).toBe(JSON.stringify(swapped));
  });

  it("over a whole bot round nothing exists but players, bombs, blasts, pickups and the round", () => {
    const kinds = new Set<string>();
    botRun(9, config.roundSeconds * config.tickHz, (w) => { for (const e of Object.values(w.entities)) kinds.add(e.kind); });
    expect([...kinds].sort()).toEqual(["blast", "bomb", "pickup", "player", "round"]);
  });

  it("ghosts of a full bot round place revenge bombs and knock rivals out with them", () => {
    const w = createWorld(3);
    rules.init!(w);
    const ids = Array.from({ length: 12 }, (_, i) => `bot:${i + 1}`);
    for (const id of ids) joinPlayer(w, rules, id, id);
    let burnt = 0;
    const alive = new Set<string>();
    for (let t = 0; t < config.roundSeconds * config.tickHz; t++) {
      const inputs: Record<string, Input> = {};
      ids.forEach((id, i) => { inputs[id] = rules.bot!(w, id, i + 1); });
      runTick(w, rules, inputs);
      const fires = blasts(w).filter((b) => b.data.revenge);
      for (const p of bodies<PlayerData>(w, "player")) {
        if (!p.data.dead) alive.add(p.id);
        else if (alive.delete(p.id) && !p.data.drowned && fires.some((b) => b.data.cx === cellOf(p.x) && b.data.cy === cellOf(p.y))) burnt++;
      }
    }
    expect(rd(w).phase).toBe("results");
    const placed = bodies<PlayerData>(w, "player").reduce((n, p) => n + p.data.revengeSeq, 0);
    expect(placed).toBeGreaterThan(0);
    expect(burnt).toBeGreaterThan(0);
  });

  it("at most one leader at any tick, always with the most knockouts", () => {
    let led = 0;
    const holders = new Set<string>();
    botRun(3, 1500, (w) => {
      const all = bodies<PlayerData>(w, "player");
      const max = Math.max(...all.map((p) => p.data.ko));
      const leaders = all.filter((p) => p.data.lead);
      expect({ tick: w.tick, leaders: leaders.length }).toEqual({ tick: w.tick, leaders: max >= 1 ? 1 : 0 });
      for (const p of leaders) { expect(p.data.ko).toBe(max); holders.add(p.id); led++; }
    });
    expect(led).toBeGreaterThan(100);
    expect(holders.size).toBeGreaterThan(1); // the lead changes hands
  });

  it("over whole rounds every pot is banked, lost or inherited by the book, and ko never drops; a new round starts at 0", () => {
    const wrong: unknown[] = [];
    let resets = 0, kept = 0, banked = 0, lost = 0, inherited = 0; // lost: by the victims, inherited shares included
    type Was = Pick<PlayerData, "ko" | "pend" | "pendIn" | "lead" | "deaths"> & { round: number; phase: string };
    const last = new Map<string, Was>();
    botRun(8, (config.roundSeconds + config.resultsSeconds + 20) * config.tickHz, (w) => {
      const { round, phase } = rd(w);
      const all = bodies<PlayerData>(w, "player");
      const max = Math.max(...all.map((p) => p.data.ko));
      const out = all.filter((p) => { const was = last.get(p.id); return was?.round === round && p.data.deaths > was.deaths; });
      for (const { id, data: d } of all) {
        if (d.gain !== 0) wrong.push([w.tick, id, "gain", d.gain]);
        const was = last.get(id);
        if (!was) continue;
        if (was.round !== round) {
          if (was.ko > 0) resets++;
          if (d.ko !== 0 || d.pend !== 0 || d.pendIn !== 0 || d.lead) wrong.push([w.tick, id, "new round", d.ko, d.pend, d.pendIn, d.lead]);
          continue;
        }
        // The pot as it must be now, from the one a tick ago.
        const victims = out.filter((p) => p.data.killer === id);
        const share = victims.reduce((n, p) => n + Math.ceil(last.get(p.id)!.pend / 2), 0);
        let { ko, pend, pendIn } = was;
        if (out.some((p) => p.id === id)) { lost += pend; pend = pendIn = 0; }
        inherited += share;
        if (victims.length) { pend += victims.length + share; pendIn = config.bankTicks; }
        else if (pend > 0 && !d.dead) pendIn--;
        const over = phase === "results" && was.phase === "play";
        if (over && d.dead) { lost += pend; pend = pendIn = 0; }
        else if (over || pendIn === 0) { banked += pend; ko += pend; pend = pendIn = 0; }
        if (d.ko !== ko || d.pend !== pend || d.pendIn !== pendIn) wrong.push([w.tick, id, was, { ko, pend, pendIn }, { ko: d.ko, pend: d.pend, pendIn: d.pendIn }]);
        if (was.lead && d.ko === max && !d.lead) wrong.push([w.tick, id, "lost the lead"]);
        if (was.lead && d.lead && d.deaths > was.deaths) kept++;
      }
      for (const { id, data: d } of all) last.set(id, { round, phase, ko: d.ko, pend: d.pend, pendIn: d.pendIn, lead: d.lead, deaths: d.deaths });
    });
    expect(wrong).toEqual([]);
    expect(resets).toBeGreaterThan(0);
    expect(banked).toBeGreaterThan(0);
    expect(inherited).toBeGreaterThan(0);
    expect(lost).toBeGreaterThan(inherited);
    expect(kept).toBeGreaterThan(0); // a leader was knocked out and still leads
  });

  it("over a whole round every score is 1 per banked knockout plus 5 per leader bounty, at every tick", () => {
    const wrong: unknown[] = [];
    const w = botRun(5, config.roundSeconds * config.tickHz, (now) => {
      for (const { id, data: d } of bodies<PlayerData>(now, "player")) {
        if (!Number.isInteger(d.score) || d.score !== d.ko + 5 * d.bountySeq) wrong.push([now.tick, id, d.score, d.ko, d.bountySeq]);
      }
    });
    expect(wrong).toEqual([]);
    const all = bodies<PlayerData>(w, "player").map((p) => p.data);
    expect(all.some((d) => d.bountySeq > 0)).toBe(true); // both kinds of points were scored
    expect(all.some((d) => d.ko > d.bountySeq)).toBe(true);
  });

  it("every bot gets moving within 3 s of joining, whatever the seed", () => {
    for (let seed = 1; seed <= 100; seed++) {
      const w = createWorld(seed * 7919);
      rules.init!(w);
      joinPlayer(w, rules, "human", "human");
      const ids = [1, 2, 3, 4, 5].map((i) => `bot:${i}`);
      for (const id of ids) joinPlayer(w, rules, id, id);
      const start = ids.map((id) => [pl(w, id).x, pl(w, id).y]);
      const moved = new Set<string>(); // at any time: some are back where they started by the end
      for (let t = 0; t < 3 * config.tickHz; t++) {
        const inputs: Record<string, Input> = { human: idle };
        ids.forEach((id, i) => { inputs[id] = rules.bot!(w, id, i + 1); });
        runTick(w, rules, inputs);
        ids.forEach((id, i) => { if (pl(w, id).x !== start[i][0] || pl(w, id).y !== start[i][1]) moved.add(id); });
      }
      const still = ids.filter((id) => !moved.has(id));
      expect({ seed, still }).toEqual({ seed, still: [] });
    }
  });

  it("bots bomb, break bricks and hit rivals more often than themselves", () => {
    let placed = 0, broken = 0, self = 0, rival = 0, alive = 0, back = 0;
    const seeds = Array.from({ length: 12 }, (_, i) => i + 1);
    for (const seed of seeds) {
      const seen = new Set<string>();
      const walks = new Map<string, [number, number]>();
      const deaths = new Map<string, number>();
      let tiles = "", sunk = 0;
      botRun(seed, 90 * config.tickHz, (w) => {
        const r = rd(w);
        if (r.sunk === sunk) for (let i = 0; i < tiles.length; i++) if (tiles[i] === "b" && r.tiles[i] === ".") broken++;
        tiles = r.tiles;
        sunk = r.sunk;
        for (const b of bombs(w)) if (b.data.type !== REVENGE_BOMB) seen.add(b.id);
        for (const p of bodies<PlayerData>(w, "player")) {
          if (p.data.dead) { walks.delete(p.id); continue; }
          const [vx, vy] = walks.get(p.id) ?? [0, 0];
          alive++;
          if (vx * p.vx < 0 || vy * p.vy < 0) back++;
          walks.set(p.id, [p.vx, p.vy]);
        }
        for (const p of bodies<PlayerData>(w, "player")) {
          if (p.data.deaths === (deaths.get(p.id) ?? 0)) continue;
          deaths.set(p.id, p.data.deaths);
          if (!p.data.drowned) p.data.killer ? rival++ : self++;
        }
      });
      placed += seen.size;
    }
    // Per 90 s run with 8 bots, each bombing about once in 23 s: measured 32 bombs, 28 bricks, 2.6 rivals.
    const n = seeds.length;
    expect(placed / n).toBeGreaterThan(24);
    expect(broken / n).toBeGreaterThan(20);
    expect(rival / n).toBeGreaterThan(1.5);
    expect(self).toBeLessThan(0.4 * (self + rival));
    expect(self).toBeLessThan(0.2 * placed);
    expect(back / alive).toBeLessThan(0.03); // turning on the spot from one tick to the next: no jitter
  });

  it("bots bomb bricks and stay inside the arena", () => {
    const w0 = createWorld(9);
    rules.init!(w0);
    const start = [...rd(w0).tiles].filter((c) => c === "b").length;
    const w = botRun(9, 900);
    const now = [...rd(w).tiles].filter((c) => c === "b").length;
    expect(now).toBeLessThan(start - 5);
    for (const p of bodies(w, "player")) {
      expect(p.x).toBeGreaterThan(0);
      expect(p.x).toBeLessThan(rules.arena!.w);
      expect(p.y).toBeGreaterThan(0);
      expect(p.y).toBeLessThan(rules.arena!.h);
    }
  });
});
