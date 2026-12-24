// Agent-editable rules. Pure functions only. See guard script for banned APIs.
// Game: multiplayer grid bomber. Walk the grid, drop a bomb (action), blow up bricks and rivals.
// A dropped bomb lies still on the tile where it was placed and blasts exactly 3 s later, whenever in the round and
// whoever dropped it: a cross that stops at pillars and breaks the first brick it meets. Nothing moves a bomb. It
// blocks everybody like a wall; only the player standing on it when it drops can walk off, and not back on.
// Bombs caught in a blast go off in the same tick (chain reaction); every knockout in a chain is
// credited to the player whose bomb started it and scores them 1 point, however long the chain.
// Knocked-out players wait 3 s as ghosts, then respawn with 2 s of protection. A round lasts 180 s, then 5 s of results and a fresh arena.
// A speed pickup appears on a timer on a random free cell: 30% faster for 6 s.
// A player starts with one bomb; 20 s after a bomb of theirs blasts they hold a second one until the round ends
// (a knockout neither takes it away nor stops the countdown).
// The island shrinks: every 25 s the outermost ring of land sinks into the sea for the rest of the round (at
// most 3 rings) and drowns everyone on it, protected or not. For the last 3 s before that the ring is a warning.
// Shockwave: a blast arm that reaches its full range over open floor shoves a player standing just beyond its tip
// one cell further away. Shoved into the sea they drown: a knockout for the chain's owner, whose chain grows by 1.
// A player's chain count is their longest chain of the round: a finished chain counts when it is at least as long, a
// shorter one changes nothing. Only being knocked out as the leader or a new round takes it away.
// Chain leader: the player with the longest chain (at least 1; a tie never steals the lead). Whoever knocks the
// leader out gets 5 points on top of the 1 for the knockout. Any knockout costs the leader their chain, and so the
// lead; nobody else loses theirs to one. Nothing else changes a score.
// Revenge bomb: a ghost drifts over everything and may drop one bomb on a free floor cell (a fresh press). It burns
// only its own cell, and its knockouts go to the rival who knocked the ghost out. It is no part of any chain: no
// chain length, extra bomb or shockwave comes from it, and it does not use up a bomb of the ghost's.
// Bots do it too: their ghosts chase the nearest rival and drop the bomb as soon as one is on or next to their cell.
// Knockout streak: a credited knockout refills the scorer's bombs at once and adds a cell of blast range (up to 5).
// The cells earned this way are lost on the scorer's own next knockout; range from pickups stays.
// Spilled bombs: the bombs a knocked-out player holds but has not placed fall onto their cell, then onto free cells next
// to it, and blast 0.25 s later at full range; only their own fuse sets them off. Each one, and every bomb it sets off,
// adds 1 to the chain of whoever scored the knockout. The victim keeps their bomb count; the drowned spill nothing.
// Shield: a broken brick may leave one (20%); uncollected it is gone after 10 s. A player holds at most one, and it takes
// the next blast for them, whoever's it is: no knockout, only the shield is lost. The sea drowns its carrier all the
// same. A knockout or a new round takes an unused shield away.
//
// Craters: 90 s into a round, and then every 15 s, a random floor tile cracks for 1 s and falls in: a hole for the rest of
// the round. Whoever still stands on it falls, protected or shielded or not, and nobody scores; bombs and items on it are
// gone without a blast, and the fallen spill nothing. Nobody can walk or be shoved into a crater, and nothing lands in one;
// ghosts drift over it. It gives no cover: blasts pass over it. A tile that would cut the island in two falls in only when
// there is no other. The reactor's cell and tiles with a bomb or the golden tile on them are never picked.
//
// Longer blasts: 110 s into a round, and again every 20 s, every normal bomb reaches a cell further. Bombs already
// lying grow along; revenge and spilled bombs do not, and the reactor grows on its own clock. Fuses stay the same.
//
// Reactor: a neutral bomb on the centre cell, with open floor left and right of it. It has no running fuse; its range
// grows by a cell every 12 s (2 up to 6). Any chain's blast sets it off as one more bomb of that chain, so its
// knockouts and shockwaves belong to the player who started the chain. A new one appears 25 s later.
// Set off by a blast of nobody's (golden tile), it is nobody's too.
// Bots set it off on rivals standing in its cross, and only when they can get out of that cross first.
//
// Golden tile: 4 s into a round, and then 15 s after the last one appeared, a golden cell lights up at least 4 steps from
// every living player (while there is no such cell it waits), for up to 15 s. It is plain floor. Whoever stands on it for
// 1 s without a break claims it: for 10 s the bombs they drop reach a cell further, and every bomb added to their chain
// counts twice. A second claim starts the 10 s anew; a knockout ends them. Points stay the same.
// Unclaimed it detonates after those 15 s: a cross blast of 2 cells per arm, late in the round too, that belongs to nobody,
// so nobody scores its knockouts. A player's bomb it sets off starts that player's own chain, as if its fuse had run out;
// the reactor it sets off is nobody's either. For the last 3 s its cross counts as danger: bots keep out, nobody spawns there.
// Bots race for the tile while there is time to claim it before that.
//
// The arena lives in the round entity as a tile string (cols x rows, row-major):
// '#' wall / pillar, '.' floor, '~' water, 'o' crater, any other char a block from BLOCK_TYPES.
import { bodies, despawn, get, random, randomInt, spawn, type Entity, type GameRules, type Input, type World } from "@tcg/shared";
import { config } from "./config.js";

// --- extensible lists --------------------------------------------------------------------------------

export interface BlockType {
  name: string;
  char: string; // its char in the tile string (never '#', '.', '~' or 'o')
  weight: number; // relative share among generated blocks
  breakable: boolean;
}

export interface PlayerData {
  ko: number; // knockouts scored this round
  score: number; // points this round (decides the winner): 1 per knockout, plus the leader bounty
  deaths: number; // times knocked out this round
  dead: boolean; // ghost waiting to respawn
  respawn: number; // ticks until respawn while dead
  protect: number; // ticks of protection left after a (re)spawn or an absorbed blast (blasts do not hurt)
  range: number; // blast arm length in cells
  koRange: number; // cells of range earned by knockouts since this player's last own knockout (0 = none)
  bombs: number; // bombs held: live bombs allowed at once
  extraIn: number; // ticks until the extra bomb is earned (0 = no countdown running)
  bomb: string; // bomb type name (BOMB_TYPES)
  held: boolean; // action held last tick (a bomb needs a fresh press)
  killer: string; // who knocked this player out last ("" = nobody / self)
  home: number; // cell index of the last (re)spawn
  born: number; // tick of the last (re)spawn
  chain: number; // bomb count of this player's longest chain of the round, extensions included; lost only when knocked out as the leader; decides the lead
  chainCx: number; // cell of the first bomb of that chain (-1/-1 = no chain); extending the chain keeps it
  chainCy: number;
  chainSeq: number; // increments each time chain is recorded or extended, not for a shorter chain (client popup trigger)
  lead: boolean; // the current chain leader (at most one player)
  bountySeq: number; // increments each time this player collects the leader bounty (client popup trigger)
  boost: number; // ticks of speed boost left (0 = none)
  shield: boolean; // holds a shield: the next blast takes it instead of knocking the player out
  shieldSeq: number; // increments each time a shield absorbs a blast (client effect trigger)
  drowned: boolean; // the last knockout was the sea (sinking ring or shove) or a crater, not a blast (cleared on respawn)
  shoved: number; // ticks left of the push effect after a shockwave moved this player (0 = none)
  revenge: number; // ticks left in which this ghost may place its revenge bomb (0 = none or used)
  revengeSeq: number; // increments each time this player places a revenge bomb (client popup trigger)
  gold: number; // ticks left of the golden tile's bonus: longer bombs, chain bombs count double (0 = none)
  goldHold: number; // ticks in a row this player has stood on the golden tile (claimed at goldCaptureTicks)
  goldSeq: number; // increments each time this player claims a golden tile (client effect trigger)
  fx: number; // facing, for the client's eyes: unit grid direction of the last movement input (exactly one of fx, fy is not 0)
  fy: number;
}

export interface PickupType {
  name: string;
  weight: number;
  apply(d: PlayerData): void;
}

export interface BombType {
  name: string;
  weight: number;
  fuse: number; // ticks
  rangeBonus: number; // extra cells on top of the owner's range
}

// Day one: plain bricks, one pickup, one bomb. Add entries here; the arena and drops pick from them.
export const BLOCK_TYPES: BlockType[] = [{ name: "brick", char: "b", weight: 1, breakable: true }];

export const PICKUP_TYPES: PickupType[] = [
  { name: "blast+1", weight: 1, apply: (d) => { d.range = Math.min(config.maxBlastRange, d.range + 1); } },
];

/** Appears on the round timer (RoundData.speedIn). Not in PICKUP_TYPES, so bricks never drop it. */
export const SPEED_PICKUP = "speed";

/** Dropped by bricks with its own chance (shieldChance). Not in PICKUP_TYPES: it expires, and a carrier leaves it lying. */
export const SHIELD_PICKUP = "shield";

export const BOMB_TYPES: BombType[] = [{ name: "normal", weight: 1, fuse: config.fuseTicks, rangeBonus: 0 }];

/** Dropped by a ghost. Not in BOMB_TYPES, so no living player ever holds it. */
export const REVENGE_BOMB = "revenge";

/** Falls from a knocked-out player who had bombs left. Not in BOMB_TYPES, so no player ever places one. */
export const SPILL_BOMB = "spill";

/** The neutral bomb on the centre cell. Not in BOMB_TYPES, so no player ever holds it. */
export const REACTOR_BOMB = "reactor";
/** Entity id of the reactor: at most one stands at a time. */
export const REACTOR_ID = "reactor";

/** Entity id of the golden tile: at most one lies on the field. */
export const GOLD_ID = "gold";
/** The type an unclaimed golden tile goes off as. Never a bomb entity: it exists only inside explodeBombs and burnTimes. */
export const GOLD_BOMB = "gold";

// --- entity data ---------------------------------------------------------------------------------------

export interface BombData {
  owner: string;
  rootOwner: string; // owner of the bomb that started the chain this bomb goes off in ("" = nobody)
  fuse: number; // ticks left
  fuseMax: number;
  range: number;
  type: string;
  cx: number; // the cell it lies on
  cy: number;
  grow?: number; // reactor only: ticks until its range next grows (0 = at its maximum)
}

export interface BlastData {
  owner: string; // the chain's root owner: credited with knockouts ("" = nobody)
  ticksLeft: number;
  cx: number;
  cy: number;
  up: number; // arm lengths in cells
  down: number;
  left: number;
  right: number;
  revenge?: boolean; // from a revenge bomb: burns its own cell only and belongs to no chain
  spill?: string; // from a spilled bomb: id of the knocked-out player who dropped it (for the client; burns as any other)
  gold?: boolean; // from an unclaimed golden tile (for the client; burns as any other)
}

export interface PickupData {
  type: string;
  cx: number;
  cy: number;
  ttl?: number; // shields only: ticks until it disappears
}

/** The golden tile (kind "gold"): floor that blocks nothing. */
export interface GoldData {
  cx: number;
  cy: number;
  ttl: number; // ticks left before it detonates unclaimed
}

export interface RoundData {
  phase: "play" | "results";
  ticksLeft: number;
  round: number;
  winner: string; // most knockouts at the end of the last round ("" = nobody scored)
  cols: number;
  rows: number;
  tiles: string;
  speedIn: number; // ticks until the next speed pickup appears
  sunk: number; // rings of land sunk so far this round
  sinkIn: number; // ticks until the next ring sinks (0 once sinkMaxRings have sunk)
  level: number; // steps of longer blasts so far: normal bombs reach level * blastGrowCells further (0 = none yet, or outside play)
  nextIn: number; // ticks until the next step (0 = none left this round, or outside play)
  reactorIn: number; // ticks until a new reactor appears (0 while one stands, or outside play)
  goldIn: number; // ticks until the next golden tile is due; stays at 1 while no cell is far enough from everyone (0 outside play)
  craterIn: number; // ticks until the next crater opens (0 = none left this round, or outside play)
  crater: number; // cell index of the tile about to fall in, marked for the last craterWarnTicks (-1 = none)
}

export const ROUND_ID = "round";
/** Ticks PlayerData.shoved starts at when a shockwave moves a player. */
export const SHOVE_TICKS = 6;
/** Tile char of sunk land: nobody walks or spawns there, and blasts stop at it like at a wall. */
export const WATER = "~";
/** Tile char of a crater: nobody walks or spawns there and nothing lands on it, but blasts pass over it. */
export const CRATER = "o";
const COLS = config.cols;
const ROWS = config.rows;
const C = config.cell;
/** The reactor's cell: the middle of the arena, which never sinks. */
export const REACTOR_CX = Math.floor(COLS / 2);
export const REACTOR_CY = Math.floor(ROWS / 2);
/** The reactor's fuse stays at this value: long enough that nothing takes it for a bomb about to go off. */
const REACTOR_FUSE = 1_000_000;
export const ARENA = { w: COLS * C, h: ROWS * C };
const DIRS: ReadonlyArray<readonly [number, number, "up" | "down" | "left" | "right"]> = [
  [0, -1, "up"], [0, 1, "down"], [-1, 0, "left"], [1, 0, "right"],
];

// --- grid helpers --------------------------------------------------------------------------------------

export const cellOf = (v: number) => Math.floor(v / C);
export const centre = (c: number) => c * C + C / 2;
export const idx = (cx: number, cy: number) => cy * COLS + cx;
const inside = (cx: number, cy: number) => cx >= 0 && cy >= 0 && cx < COLS && cy < ROWS;

export function tileAt(r: RoundData, cx: number, cy: number): string {
  return inside(cx, cy) ? r.tiles[idx(cx, cy)] : "#";
}

export function blockOf(ch: string): BlockType | undefined {
  return BLOCK_TYPES.find((b) => b.char === ch);
}

/** Floor, craters and blocks; false for walls, pillars and water, which stop a blast. */
const burnable = (ch: string) => ch !== "#" && ch !== WATER;

/** Floor and craters: nothing stands there that a blast would hit or stop at. */
const flat = (ch: string) => ch === "." || ch === CRATER;

/** Rings count inward from the border wall (ring 0). */
export function ringOf(cx: number, cy: number): number {
  return Math.min(cx, cy, COLS - 1 - cx, ROWS - 1 - cy);
}

/** The ring that sinks within sinkWarnTicks, or -1 when none is about to. */
export function warnedRing(r: RoundData): number {
  return r.sunk < config.sinkMaxRings && r.sinkIn > 0 && r.sinkIn <= config.sinkWarnTicks ? r.sunk + 1 : -1;
}

function setTile(r: RoundData, i: number, ch: string): void {
  r.tiles = r.tiles.slice(0, i) + ch + r.tiles.slice(i + 1);
}

function pickWeighted<T extends { weight: number }>(w: World, list: readonly T[]): T {
  let total = 0;
  for (const t of list) total += t.weight;
  let roll = random(w) * total;
  for (const t of list) {
    roll -= t.weight;
    if (roll < 0) return t;
  }
  return list[list.length - 1];
}

const isWall = (cx: number, cy: number) =>
  cx === 0 || cy === 0 || cx === COLS - 1 || cy === ROWS - 1 || (cx % 2 === 0 && cy % 2 === 0);

/** The reactor's cell and its left and right neighbours: always open floor, so its side arms get out. */
const reactorPlaza = (cx: number, cy: number) => cy === REACTOR_CY && Math.abs(cx - REACTOR_CX) <= 1;

/** The four corners stay free so the arena always has open ground. */
const spawnZone = (cx: number, cy: number) => (cx <= 2 || cx >= COLS - 3) && (cy <= 2 || cy >= ROWS - 3);

/** A fresh arena from the world's seeded RNG: border walls, pillars on even cells, random blocks, the reactor's plaza. */
export function buildTiles(w: World): string {
  let out = "";
  for (let cy = 0; cy < ROWS; cy++) {
    for (let cx = 0; cx < COLS; cx++) {
      if (reactorPlaza(cx, cy)) out += ".";
      else if (isWall(cx, cy)) out += "#";
      else if (spawnZone(cx, cy)) out += ".";
      else out += random(w) < config.brickChance ? pickWeighted(w, BLOCK_TYPES).char : ".";
    }
  }
  return out;
}

function bombMap(w: World): Map<number, Entity<BombData>> {
  const m = new Map<number, Entity<BombData>>();
  for (const b of bodies<BombData>(w, "bomb")) m.set(idx(b.data.cx, b.data.cy), b);
  return m;
}

export function blastCovers(b: BlastData, cx: number, cy: number): boolean {
  if (cy === b.cy && cx >= b.cx - b.left && cx <= b.cx + b.right) return true;
  return cx === b.cx && cy >= b.cy - b.up && cy <= b.cy + b.down;
}

/** The blast burning this cell; where several do, the first one that belongs to somebody. */
function blastAt(w: World, cx: number, cy: number): Entity<BlastData> | undefined {
  const all = bodies<BlastData>(w, "blast").filter((b) => blastCovers(b.data, cx, cy));
  return all.find((b) => b.data.owner) ?? all[0];
}

/** Cells a bomb at (cx, cy) with this range would hit, as the grid stands now. */
export function crossCells(r: RoundData, cx: number, cy: number, range: number): number[] {
  const out = [idx(cx, cy)];
  for (const [dx, dy] of DIRS) {
    for (let k = 1; k <= range; k++) {
      const x = cx + dx * k, y = cy + dy * k;
      const t = tileAt(r, x, y);
      if (!burnable(t)) break;
      out.push(idx(x, y));
      if (!flat(t)) break;
    }
  }
  return out;
}

/**
 * Ticks until each cell burns, sinks or falls in, as things stand now (0 = burning, Infinity = safe). A bomb in reach of an
 * earlier one goes off along with it; that is the only way the reactor does, while a spilled bomb waits for its own fuse.
 * So does a golden tile, which counts only for its last goldWarnTicks.
 */
function burnTimes(w: World, r: RoundData): Float64Array {
  const times = new Float64Array(COLS * ROWS).fill(Infinity);
  for (const b of bodies<BlastData>(w, "blast")) for (const i of blastCells(b.data)) times[i] = 0;
  const left = bodies<BombData>(w, "bomb").map((b) => b.data);
  const g = get<GoldData>(w, GOLD_ID)?.data;
  if (g && g.ttl <= config.goldWarnTicks) left.push(goldBomb(g));
  const due = (b: BombData) => {
    if (b.type === SPILL_BOMB || b.type === GOLD_BOMB) return b.fuse;
    return Math.min(b.type === REACTOR_BOMB ? Infinity : b.fuse, times[idx(b.cx, b.cy)]);
  };
  while (left.length) {
    let k = 0;
    for (let i = 1; i < left.length; i++) if (due(left[i]) < due(left[k])) k = i;
    const [b] = left.splice(k, 1);
    const at = due(b);
    if (at === Infinity) break; // only an untouched reactor is left
    for (const i of crossCells(r, b.cx, b.cy, b.range)) times[i] = Math.min(times[i], at);
  }
  const ring = warnedRing(r); // last: the sea takes bombs without setting them off
  if (ring >= 0) for (let i = 0; i < times.length; i++) if (ringOf(i % COLS, Math.floor(i / COLS)) === ring) times[i] = Math.min(times[i], r.sinkIn);
  if (r.crater >= 0) times[r.crater] = Math.min(times[r.crater], r.craterIn);
  return times;
}

const dangerOf = (times: Float64Array): Set<number> => {
  const out = new Set<number>();
  times.forEach((t, i) => { if (t < Infinity) out.add(i); });
  return out;
};

/** Every cell that burns now, will burn when a live bomb goes off, or is about to sink or fall in. */
export const dangerCells = (w: World, r: RoundData): Set<number> => dangerOf(burnTimes(w, r));

/** Cells a blast burns. */
export function blastCells(d: BlastData): number[] {
  const out: number[] = [];
  for (let k = -d.left; k <= d.right; k++) out.push(idx(d.cx + k, d.cy));
  for (let k = -d.up; k <= d.down; k++) if (k !== 0) out.push(idx(d.cx, d.cy + k));
  return out;
}

// --- longer blasts ---------------------------------------------------------------------------------------

const ROUND_TICKS = config.roundSeconds * config.tickHz;
const GROW_START = config.blastGrowStartSeconds * config.tickHz;
const GROW_EVERY = config.blastGrowEverySeconds * config.tickHz;
const CRATER_START = config.craterStartSeconds * config.tickHz;

/** Longer blasts after this many ticks of play: the one source of RoundData.level and nextIn. */
export function blastGrowthAt(elapsedTicks: number): { level: number; nextIn: number } {
  const level = elapsedTicks < GROW_START ? 0 : 1 + Math.floor((elapsedTicks - GROW_START) / GROW_EVERY);
  const next = GROW_START + level * GROW_EVERY; // tick of the next step
  return { level, nextIn: next < ROUND_TICKS ? next - elapsedTicks : 0 };
}

/** Updates the round's level; when it rises, the normal bombs on the field reach further too. */
function tickBlastGrowth(w: World, r: RoundData): void {
  const { level, nextIn } = blastGrowthAt(ROUND_TICKS - r.ticksLeft);
  if (level > r.level) {
    for (const { data: b } of bodies<BombData>(w, "bomb")) {
      if (b.type === REVENGE_BOMB || b.type === REACTOR_BOMB || b.type === SPILL_BOMB) continue;
      b.range += (level - r.level) * config.blastGrowCells;
    }
  }
  r.level = level;
  r.nextIn = nextIn;
}

// --- reactor ---------------------------------------------------------------------------------------------

function spawnReactor(w: World): void {
  spawn<BombData>(w, {
    id: REACTOR_ID,
    kind: "bomb",
    x: centre(REACTOR_CX),
    y: centre(REACTOR_CY),
    r: C * 0.38,
    data: { owner: "", rootOwner: "", fuse: REACTOR_FUSE, fuseMax: REACTOR_FUSE, range: config.reactorRange, type: REACTOR_BOMB, cx: REACTOR_CX, cy: REACTOR_CY, grow: config.reactorGrowTicks },
  });
}

/** Grows the standing reactor, or counts down to a new one; a bomb on the centre cell holds it back at 1. */
function tickReactor(w: World, r: RoundData): void {
  const b = get<BombData>(w, REACTOR_ID)?.data;
  if (b) {
    if (!b.grow || --b.grow > 0) return;
    b.range++;
    b.grow = b.range < config.reactorMaxRange ? config.reactorGrowTicks : 0;
    return;
  }
  if (r.reactorIn > 1) r.reactorIn--;
  else if (!bombMap(w).has(idx(REACTOR_CX, REACTOR_CY))) {
    r.reactorIn = 0;
    spawnReactor(w);
  }
}

// --- round -----------------------------------------------------------------------------------------------

function round(w: World): Entity<RoundData> {
  let r = get<RoundData>(w, ROUND_ID);
  if (!r) {
    r = spawn<RoundData>(w, {
      id: ROUND_ID,
      kind: "round",
      x: ARENA.w / 2,
      y: ARENA.h / 2,
      r: 1,
      data: { phase: "play", ticksLeft: ROUND_TICKS, round: 1, winner: "", cols: COLS, rows: ROWS, tiles: buildTiles(w), speedIn: config.speedPickupFirstTicks, sunk: 0, sinkIn: config.sinkEveryTicks, ...blastGrowthAt(0), reactorIn: 0, goldIn: config.goldFirstTicks, craterIn: nextCrater(0, CRATER_START), crater: -1 },
    });
    spawnReactor(w);
  }
  return r;
}

/**
 * Floor cells without a block or bomb that are not about to fall in. ok: any of them; good: also safe from blasts, with room to move;
 * best: also nobody there.
 */
function freeCells(w: World, r: RoundData): { best: number[]; good: number[]; ok: number[] } {
  const bombs = bombMap(w);
  const danger = dangerCells(w, r);
  const floor = (x: number, y: number) => tileAt(r, x, y) === "." && !bombs.has(idx(x, y)) && idx(x, y) !== r.crater;
  const taken = new Set<number>();
  for (const p of bodies<PlayerData>(w, "player")) if (!p.data.dead) taken.add(idx(cellOf(p.x), cellOf(p.y)));
  const best: number[] = [];
  const good: number[] = [];
  const ok: number[] = [];
  for (let cy = 1; cy < ROWS - 1; cy++) {
    for (let cx = 1; cx < COLS - 1; cx++) {
      if (!floor(cx, cy)) continue;
      const i = idx(cx, cy);
      ok.push(i);
      if (danger.has(i)) continue;
      let open = 0;
      for (const [dx, dy] of DIRS) if (floor(cx + dx, cy + dy)) open++;
      if (open < 1) continue;
      good.push(i);
      if (!taken.has(i)) best.push(i);
    }
  }
  return { best, good, ok };
}

/** A random free floor cell: no block, bomb, blast or pending danger, with room to move. */
export function freeCell(w: World, r: RoundData): [number, number] {
  const { best, good, ok } = freeCells(w, r);
  const list = best.length ? best : good.length ? good : ok;
  if (!list.length) return [Math.floor(COLS / 2), Math.floor(ROWS / 2)]; // no free floor left: the middle never sinks or falls in
  const i = list[randomInt(w, list.length)];
  return [i % COLS, Math.floor(i / COLS)];
}

/** Counts down to the next speed pickup and puts it on a safe free cell without another pickup. */
function tickSpeedPickup(w: World, r: RoundData): void {
  if (--r.speedIn > 0) return;
  r.speedIn = config.speedPickupEveryTicks;
  const pickups = bodies<PickupData>(w, "pickup");
  if (pickups.filter((k) => k.data.type === SPEED_PICKUP).length >= config.speedPickupMax) return;
  const used = new Set(pickups.map((k) => idx(k.data.cx, k.data.cy)));
  const { best, good } = freeCells(w, r);
  let list = best.filter((i) => !used.has(i));
  if (!list.length) list = good.filter((i) => !used.has(i));
  if (!list.length) return; // the whole floor is taken or about to burn: skip this one
  const i = list[randomInt(w, list.length)];
  const cx = i % COLS, cy = Math.floor(i / COLS);
  spawn<PickupData>(w, { kind: "pickup", x: centre(cx), y: centre(cy), r: C * 0.3, data: { type: SPEED_PICKUP, cx, cy } });
}

// --- golden tile -----------------------------------------------------------------------------------------

/** The bomb an unclaimed golden tile goes off as: nobody's, and without the late-round bonus. */
const goldBomb = (g: GoldData): BombData =>
  ({ owner: "", rootOwner: "", fuse: g.ttl, fuseMax: config.goldLifeTicks, range: config.goldBlastRange, type: GOLD_BOMB, cx: g.cx, cy: g.cy });

/** Counts down the golden tile's life; at 0 nobody claimed it: it is gone, and returned for explodeBombs to set off. */
function ageGold(w: World): Entity<GoldData> | undefined {
  const g = get<GoldData>(w, GOLD_ID);
  if (!g || --g.data.ttl > 0) return undefined;
  despawn(w, GOLD_ID);
  return g;
}

/** Runs the claimers' bonus down and counts who stands on the tile; the first to hold it long enough claims it. */
function claimGold(w: World): void {
  const g = get<GoldData>(w, GOLD_ID)?.data;
  const players = bodies<PlayerData>(w, "player");
  const claimers: Entity<PlayerData>[] = [];
  for (const p of players) {
    const d = p.data;
    if (d.gold > 0) d.gold--;
    d.goldHold = g && !d.dead && cellOf(p.x) === g.cx && cellOf(p.y) === g.cy ? d.goldHold + 1 : 0;
    if (d.goldHold >= config.goldCaptureTicks) claimers.push(p);
  }
  if (!claimers.length) return;
  const { data } = claimers[claimers.length > 1 ? randomInt(w, claimers.length) : 0]; // a tie is a draw of lots, not join order
  data.gold = config.goldBuffTicks;
  data.goldSeq++;
  for (const p of players) p.data.goldHold = 0;
  despawn(w, GOLD_ID);
}

/** Cells a golden tile may appear on: safe, empty, far from every living player, and above water all its life. */
function goldCells(w: World, r: RoundData): number[] {
  const used = new Set(bodies<PickupData>(w, "pickup").map((k) => idx(k.data.cx, k.data.cy)));
  used.add(idx(REACTOR_CX, REACTOR_CY)); // a new reactor would land on it and block it
  const alive = bodies<PlayerData>(w, "player").filter((p) => !p.data.dead);
  const sinking = r.sunk < config.sinkMaxRings && r.sinkIn <= config.goldLifeTicks ? r.sunk + 1 : -1;
  return freeCells(w, r).good.filter((i) => {
    const cx = i % COLS, cy = Math.floor(i / COLS);
    if (used.has(i) || ringOf(cx, cy) === sinking) return false;
    return alive.every((p) => Math.abs(cellOf(p.x) - cx) + Math.abs(cellOf(p.y) - cy) >= config.goldMinCells);
  });
}

/** Counts down to the next golden tile; when it is due it waits at 1 for a cell that qualifies and for the old one to go. */
function tickGoldSpawn(w: World, r: RoundData): void {
  if (r.goldIn > 1) {
    r.goldIn--;
    return;
  }
  if (get(w, GOLD_ID)) return;
  const list = goldCells(w, r);
  if (!list.length) return;
  const i = list[randomInt(w, list.length)];
  const cx = i % COLS, cy = Math.floor(i / COLS);
  spawn<GoldData>(w, { id: GOLD_ID, kind: "gold", x: centre(cx), y: centre(cy), r: C * 0.45, data: { cx, cy, ttl: config.goldLifeTicks } });
  r.goldIn = config.goldEveryTicks;
}

/** Ends the player's bonus and their stand on the tile. */
function clearGold(d: PlayerData): void {
  d.gold = 0;
  d.goldHold = 0;
}

/** What each bomb newly added to this player's chain counts right now. */
const chainWorth = (d: PlayerData) => (d.gold > 0 ? config.goldChainFactor : 1);

// --- placing players and rounds --------------------------------------------------------------------------

function placePlayer(w: World, r: RoundData, p: Entity<PlayerData>): void {
  const [cx, cy] = freeCell(w, r);
  p.x = centre(cx);
  p.y = centre(cy);
  p.vx = 0;
  p.vy = 0;
  if (p.data.dead) p.data.held = false; // a button held through the respawn drops a bomb on the next tick
  p.data.dead = false;
  p.data.drowned = false;
  p.data.respawn = 0;
  p.data.revenge = 0;
  p.data.protect = config.protectTicks;
  p.data.home = idx(cx, cy);
  p.data.born = w.tick;
}

function clearKind(w: World, kind: string): void {
  for (const e of bodies(w, kind)) despawn(w, e.id);
}

function startRound(w: World, r: Entity<RoundData>): void {
  clearKind(w, "bomb");
  clearKind(w, "blast");
  clearKind(w, "pickup");
  clearKind(w, "gold");
  r.data.tiles = buildTiles(w);
  r.data.phase = "play";
  r.data.ticksLeft = ROUND_TICKS;
  r.data.winner = "";
  r.data.speedIn = config.speedPickupFirstTicks;
  r.data.sunk = 0;
  r.data.sinkIn = config.sinkEveryTicks;
  r.data.level = 0; // the bombs are gone: nothing to adjust
  tickBlastGrowth(w, r.data);
  r.data.goldIn = config.goldFirstTicks;
  r.data.craterIn = nextCrater(0, CRATER_START);
  r.data.crater = -1;
  r.data.reactorIn = 0;
  spawnReactor(w);
  r.data.round++;
  for (const p of bodies<PlayerData>(w, "player")) {
    const d = p.data;
    d.ko = 0;
    d.score = 0;
    d.deaths = 0;
    d.range = config.blastRange;
    d.koRange = 0;
    d.bombs = config.bombsPerPlayer;
    d.extraIn = 0;
    d.bomb = BOMB_TYPES[0].name;
    d.killer = "";
    clearChain(d);
    d.lead = false;
    d.boost = 0;
    d.shield = false;
    clearGold(d);
    d.fx = 0;
    d.fy = 1;
    placePlayer(w, r.data, p);
  }
}

function endRound(w: World, r: Entity<RoundData>): void {
  clearKind(w, "bomb");
  clearKind(w, "blast");
  clearKind(w, "gold");
  let best: Entity<PlayerData> | null = null;
  for (const p of bodies<PlayerData>(w, "player")) if (p.data.score > 0 && (!best || p.data.score > best.data.score)) best = p;
  r.data.winner = best ? best.id : "";
  r.data.phase = "results";
  r.data.ticksLeft = config.resultsSeconds * config.tickHz;
  r.data.level = 0;
  r.data.nextIn = 0;
  r.data.goldIn = 0;
  r.data.craterIn = 0;
  r.data.crater = -1;
  r.data.reactorIn = 0; // cleared with the bombs; the next one comes with the new round
  for (const p of bodies<PlayerData>(w, "player")) { p.vx = 0; p.vy = 0; p.data.shoved = 0; clearGold(p.data); }
}

// --- movement --------------------------------------------------------------------------------------------

/** Px per tick this player moves right now. */
const speedOf = (d: PlayerData) => (d.boost > 0 ? config.moveSpeed * config.speedBoostFactor : config.moveSpeed);

/** Moves along one axis by up to `budget` px; returns px moved. Perpendicular misalignment is fixed first. */
function slide(r: RoundData, bombs: Map<number, Entity<BombData>>, p: Entity<PlayerData>, horizontal: boolean, s: number, budget: number): number {
  const cx = cellOf(p.x), cy = cellOf(p.y);
  const tx = horizontal ? cx + s : cx;
  const ty = horizontal ? cy : cy + s;
  const open = tileAt(r, tx, ty) === "." && !bombs.has(idx(tx, ty));
  let used = 0;
  // Corner assist: line up with the row / column first, but only toward an open cell.
  const perp = horizontal ? p.y - centre(cy) : p.x - centre(cx);
  if (perp !== 0) {
    if (!open) return 0;
    const step = Math.min(Math.abs(perp), budget);
    if (horizontal) p.y -= Math.sign(perp) * step;
    else p.x -= Math.sign(perp) * step;
    used = step;
    if (Math.abs(perp) > step) return used;
  }
  const left = budget - used;
  if (left <= 0) return used;
  const pos = horizontal ? p.x : p.y;
  const mid = horizontal ? centre(cx) : centre(cy);
  let next = pos + s * left;
  // A closed cell ahead: stop at the middle of this one (never pushed back).
  if (!open) next = s > 0 ? Math.max(pos, Math.min(next, mid)) : Math.min(pos, Math.max(next, mid));
  if (horizontal) p.x = next;
  else p.y = next;
  return used + Math.abs(next - pos);
}

/** Moves a living player by their input and turns them that way. */
function movePlayer(r: RoundData, bombs: Map<number, Entity<BombData>>, p: Entity<PlayerData>, inp: Input | undefined): void {
  const x0 = p.x, y0 = p.y;
  const dx = inp?.dx ?? 0, dy = inp?.dy ?? 0;
  const sx = Math.abs(dx) > config.stickDeadZone ? Math.sign(dx) : 0;
  const sy = Math.abs(dy) > config.stickDeadZone ? Math.sign(dy) : 0;
  if (sx || sy) {
    const speed = speedOf(p.data);
    const horizontalFirst = sx !== 0 && (sy === 0 || Math.abs(dx) >= Math.abs(dy));
    const moved = horizontalFirst ? slide(r, bombs, p, true, sx, speed) : slide(r, bombs, p, false, sy, speed);
    let faceX = horizontalFirst;
    // Pushing diagonally into a wall: take the other axis (turning corners feels natural).
    if (moved === 0 && sx && sy) {
      const other = horizontalFirst ? slide(r, bombs, p, false, sy, speed) : slide(r, bombs, p, true, sx, speed);
      if (other > 0) faceX = !horizontalFirst;
    }
    // Also when nothing moved: pushing against a wall turns the player toward it.
    p.data.fx = faceX ? sx : 0;
    p.data.fy = faceX ? 0 : sy;
  }
  p.vx = p.x - x0;
  p.vy = p.y - y0;
}

/** A ghost drifts over walls, bricks, bombs, craters and water; only the arena's edge stops it. */
function moveGhost(p: Entity<PlayerData>, inp: Input | undefined): void {
  const x0 = p.x, y0 = p.y;
  const axis = (v: number) => (Math.abs(v) > config.stickDeadZone ? Math.sign(v) * config.ghostSpeed : 0);
  const clamp = (v: number, size: number) => Math.min(size - config.playerR, Math.max(config.playerR, v));
  p.x = clamp(x0 + axis(inp?.dx ?? 0), ARENA.w);
  p.y = clamp(y0 + axis(inp?.dy ?? 0), ARENA.h);
  p.vx = p.x - x0;
  p.vy = p.y - y0;
}

/** Live bombs that count toward the owner's limit: revenge and spilled bombs do not. */
function liveBombs(w: World, owner: string): number {
  let n = 0;
  for (const b of bodies<BombData>(w, "bomb")) if (b.data.owner === owner && b.data.type !== REVENGE_BOMB && b.data.type !== SPILL_BOMB) n++;
  return n;
}

/** The type of the bombs this player holds. */
const bombTypeOf = (d: PlayerData) => BOMB_TYPES.find((t) => t.name === d.bomb) ?? BOMB_TYPES[0];

/** Range of a bomb leaving this player now. The late-round and golden tile bonuses may exceed maxBlastRange on purpose, and never touch the player's own range. */
const bombRange = (r: RoundData, d: PlayerData) =>
  d.range + bombTypeOf(d).rangeBonus + r.level * config.blastGrowCells + (d.gold > 0 ? config.goldRangeBonus : 0);

function dropBomb(w: World, r: RoundData, bombs: Map<number, Entity<BombData>>, p: Entity<PlayerData>): void {
  const cx = cellOf(p.x), cy = cellOf(p.y);
  const i = idx(cx, cy);
  if (bombs.has(i) || liveBombs(w, p.id) >= p.data.bombs) return;
  const type = bombTypeOf(p.data);
  const b = spawn<BombData>(w, {
    kind: "bomb",
    x: centre(cx),
    y: centre(cy),
    r: C * 0.38,
    data: { owner: p.id, rootOwner: p.id, fuse: type.fuse, fuseMax: type.fuse, range: bombRange(r, p.data), type: type.name, cx, cy },
  });
  bombs.set(i, b);
}

/** Places a ghost's one revenge bomb; on a closed cell nothing happens and the ghost keeps it. */
function dropRevengeBomb(w: World, r: RoundData, bombs: Map<number, Entity<BombData>>, p: Entity<PlayerData>): void {
  const cx = cellOf(p.x), cy = cellOf(p.y);
  const i = idx(cx, cy);
  if (p.data.revenge <= 0 || bombs.has(i) || tileAt(r, cx, cy) !== ".") return;
  const b = spawn<BombData>(w, {
    kind: "bomb",
    x: centre(cx),
    y: centre(cy),
    r: C * 0.38,
    data: { owner: p.id, rootOwner: p.data.killer || p.id, fuse: config.revengeFuseTicks, fuseMax: config.revengeFuseTicks, range: config.revengeRange, type: REVENGE_BOMB, cx, cy },
  });
  bombs.set(i, b);
  p.data.revenge = 0;
  p.data.revengeSeq++;
}

/**
 * Spills the unplaced bombs of a player being knocked out: one on their own cell, the others next to it. A bomb
 * without open floor to fall on is lost. Call it before the knockout takes the range earned by knockouts and the golden bonus away.
 */
function spillBombs(w: World, r: RoundData, p: Entity<PlayerData>, killer: string): void {
  const px = cellOf(p.x), py = cellOf(p.y);
  let left = p.data.bombs - liveBombs(w, p.id);
  const here = tileAt(r, px, py);
  if (left <= 0 || here === WATER || here === CRATER) return; // gone along with the drowned and the fallen
  const bombs = bombMap(w);
  const range = bombRange(r, p.data);
  for (const [dx, dy] of [[0, 0], ...DIRS]) {
    if (left <= 0) return;
    const cx = px + dx, cy = py + dy;
    if (tileAt(r, cx, cy) !== "." || bombs.has(idx(cx, cy))) continue;
    spawn<BombData>(w, {
      kind: "bomb",
      x: centre(cx),
      y: centre(cy),
      r: C * 0.38,
      data: { owner: p.id, rootOwner: killer, fuse: config.spillFuseTicks, fuseMax: config.spillFuseTicks, range, type: SPILL_BOMB, cx, cy },
    });
    left--;
  }
}

// --- explosions ----------------------------------------------------------------------------------------

/** A bomb of this player went off: start the countdown to the extra bomb, unless one runs or they hold the max.
 *  Ghosts count too: a bomb may outlive its owner. */
function startExtraBomb(w: World, owner: string): void {
  const p = get<PlayerData>(w, owner);
  if (!p || p.kind !== "player") return;
  if (p.data.bombs < config.maxBombsHeld && p.data.extraIn === 0) p.data.extraIn = config.extraBombTicks;
}

/** Counts down to the extra bomb of every player, ghosts included, and hands it over at 0. */
function tickExtraBombs(w: World): void {
  for (const p of bodies<PlayerData>(w, "player")) {
    const d = p.data;
    if (d.extraIn <= 0) continue;
    if (--d.extraIn === 0) d.bombs = Math.min(config.maxBombsHeld, d.bombs + 1);
  }
}

/** Counts down the pickups that expire (shields) and removes those at 0. */
function agePickups(w: World): void {
  for (const k of bodies<PickupData>(w, "pickup")) if (k.data.ttl !== undefined && --k.data.ttl <= 0) despawn(w, k.id);
}

/** Turns a block into floor. One roll decides its drop: a shield, a pickup from PICKUP_TYPES, or nothing. */
function breakBlock(w: World, r: RoundData, cx: number, cy: number): void {
  setTile(r, idx(cx, cy), ".");
  const drop = (data: PickupData) => spawn<PickupData>(w, { kind: "pickup", x: centre(cx), y: centre(cy), r: C * 0.3, data });
  const roll = random(w);
  if (roll < config.shieldChance) drop({ type: SHIELD_PICKUP, cx, cy, ttl: config.shieldTicks });
  else if (PICKUP_TYPES.length && roll < config.shieldChance + config.pickupChance) drop({ type: pickWeighted(w, PICKUP_TYPES).name, cx, cy });
}

/** Records a finished (or extended) chain that now counts n on its owner; the caller weighs new bombs with chainWorth. */
function recordChain(d: PlayerData, n: number): void {
  d.chain = n;
  d.chainSeq++;
}

function clearChain(d: PlayerData): void {
  d.chain = 0;
  d.chainCx = -1;
  d.chainCy = -1;
}

/**
 * Hands the lead to the longest chain (at least 1 bomb). The holder keeps it on a tie; otherwise the first
 * player with the max gets it.
 */
function tickLeader(w: World): void {
  const all = bodies<PlayerData>(w, "player");
  let max = 0;
  for (const p of all) if (p.data.chain > max) max = p.data.chain;
  const leader = max < 1 ? undefined : all.find((p) => p.data.lead && p.data.chain === max) ?? all.find((p) => p.data.chain === max);
  for (const p of all) p.data.lead = p === leader;
}

/** The push of one full-range blast arm: hits players on the cell just beyond the arm's tip. */
interface Shockwave {
  cx: number;
  cy: number;
  dx: number;
  dy: number;
  owner: string; // the chain's root owner ("" = nobody)
}

/** Shoves every living player hit by a shockwave, at most once per tick (the first wave that can move them). */
function shovePlayers(w: World, r: RoundData, bombs: Map<number, Entity<BombData>>, waves: Shockwave[]): void {
  if (!waves.length) return;
  for (const p of bodies<PlayerData>(w, "player")) {
    if (p.data.dead) continue;
    const cx = cellOf(p.x), cy = cellOf(p.y);
    if (p.data.protect <= 0 && blastAt(w, cx, cy)) continue; // burns where they stand
    for (const s of waves) if (s.cx === cx && s.cy === cy && shove(w, r, bombs, p, s)) break;
  }
}

/** Pushes a player along a shockwave, cell by cell; false when the first cell already stops them. */
function shove(w: World, r: RoundData, bombs: Map<number, Entity<BombData>>, p: Entity<PlayerData>, s: Shockwave): boolean {
  let moved = false;
  for (let k = 1; k <= config.shoveCells; k++) {
    const x = s.cx + s.dx * k, y = s.cy + s.dy * k;
    const t = tileAt(r, x, y);
    const drowns = t === WATER && p.data.protect <= 0;
    if (!drowns && (t !== "." || bombs.has(idx(x, y)))) break;
    p.x = centre(x);
    p.y = centre(y);
    moved = true;
    if (drowns) {
      knockOut(w, r, p, s.owner);
      p.data.drowned = true;
      const bomber = s.owner !== p.id ? get<PlayerData>(w, s.owner) : undefined;
      if (bomber && bomber.kind === "player") recordChain(bomber.data, bomber.data.chain + chainWorth(bomber.data));
      return true;
    }
    p.data.shoved = SHOVE_TICKS;
  }
  return moved;
}

/**
 * Burns down fuses and sets off due bombs. A bomb inside a blast (new or still burning) goes off in the
 * same tick and inherits the chain's root owner; this repeats until no bomb is left to trigger.
 * Revenge bombs go off here too but stay out of the chain bookkeeping. A bomb dropped into a revenge blast goes
 * off as its owner's own chain: credited to the blast's owner, it could replace that player's own chain.
 * The reactor has no fuse to burn down and no owner to fall back on: only a chain's blast sets it off.
 * A spilled bomb is the opposite: only its own fuse sets it off, and its blast extends its root owner's current count.
 * `gold` is a golden tile that detonates now. Its blast is nobody's, and so are the reactor it sets off and the spilled
 * bombs of its victims. A bomb set off by a blast of nobody's goes off as if its own fuse had run out.
 */
function explodeBombs(w: World, r: RoundData, gold?: Entity<GoldData>): void {
  const bombs = bombMap(w);
  const queue: Entity<BombData>[] = [];
  const going = new Set<string>();
  const first = new Set<string>(); // bombs set off by their own fuse or a blast of nobody's: each starts a chain
  const spilled = new Map<string, "scored" | "own">(); // spilled bombs and all they set off; "own": the victim's own fault
  for (const b of bodies<BombData>(w, "bomb")) {
    const reactor = b.data.type === REACTOR_BOMB;
    if (!reactor) b.data.fuse--;
    if (b.data.type === SPILL_BOMB) {
      if (b.data.fuse > 0) continue; // the blast that knocked its owner out still burns here
      spilled.set(b.id, b.data.rootOwner === b.data.owner ? "own" : "scored");
      queue.push(b);
      going.add(b.id);
      continue;
    }
    const lit = bodies<BlastData>(w, "blast").filter((e) => blastCovers(e.data, b.data.cx, b.data.cy));
    const chains = lit.filter((e) => !e.data.revenge);
    const chain = chains.find((e) => e.data.owner) ?? chains[0];
    const burning = reactor ? chain !== undefined : lit.length > 0;
    if (chain?.data.owner) b.data.rootOwner = chain.data.owner;
    const alone = chain ? !chain.data.owner : b.data.fuse <= 0 && !burning;
    if (alone && b.data.type !== REVENGE_BOMB) first.add(b.id);
    if (b.data.fuse <= 0 || burning) { queue.push(b); going.add(b.id); }
  }
  // Last: a bomb that a player's blast reaches in the same tick is part of that player's chain.
  if (gold) queue.push({ ...gold, kind: "bomb", data: goldBomb(gold.data) });
  /** Bomb `b` reaches `other`, which goes off too, unless it already does or waits for its own fuse. */
  const setOff = (b: Entity<BombData>, other: Entity<BombData>): void => {
    if (going.has(other.id) || other.data.type === SPILL_BOMB) return;
    if (b.data.rootOwner) {
      other.data.rootOwner = b.data.rootOwner;
      const spill = spilled.get(b.id);
      if (spill) spilled.set(other.id, spill);
    } else first.add(other.id); // nobody's blast: `other` keeps its own root owner
    going.add(other.id);
    queue.push(other);
  };
  const broken = new Set<number>(); // blocks broken this tick still stop later arms
  const waves: Shockwave[] = [];
  for (let q = 0; q < queue.length; q++) {
    const b = queue[q];
    const revenge = b.data.type === REVENGE_BOMB;
    const golden = b.data.type === GOLD_BOMB;
    const own = idx(b.data.cx, b.data.cy);
    const under = golden ? bombs.get(own) : undefined; // the tile is floor: a bomb may lie on it
    if (under) setOff(b, under);
    const arms = { up: 0, down: 0, left: 0, right: 0 };
    for (const [dx, dy, name] of DIRS) {
      const reach = b.data.range + 1;
      let k = 1;
      for (; k < reach; k++) {
        const x = b.data.cx + dx * k, y = b.data.cy + dy * k;
        const i = idx(x, y);
        const t = tileAt(r, x, y);
        if (!burnable(t)) break;
        arms[name] = k;
        if (broken.has(i)) break;
        if (!flat(t)) {
          if (blockOf(t)?.breakable !== false) { broken.add(i); breakBlock(w, r, x, y); }
          break;
        }
        const other = bombs.get(i);
        if (other) {
          setOff(b, other);
          break;
        }
      }
      // Never cut short: the shockwave goes one cell past the tip. A bomb without arms has none.
      if (b.data.range > 0 && k === reach) waves.push({ cx: b.data.cx + dx * k, cy: b.data.cy + dy * k, dx, dy, owner: b.data.rootOwner });
    }
    if (!golden) { // which is no entity, and not what lies on its cell
      despawn(w, b.id);
      bombs.delete(own);
    }
    if (b.data.type === REACTOR_BOMB) r.reactorIn = config.reactorRespawnTicks;
    if (b.data.owner && !revenge && b.data.type !== SPILL_BOMB) startExtraBomb(w, b.data.owner); // the bomb's own owner, also when someone else's chain set it off
    spawn<BlastData>(w, {
      kind: "blast",
      x: centre(b.data.cx),
      y: centre(b.data.cy),
      r: C / 2,
      data: { owner: b.data.rootOwner, ticksLeft: config.blastTicks, cx: b.data.cx, cy: b.data.cy, ...arms, ...(revenge ? { revenge } : {}), ...(b.data.type === SPILL_BOMB ? { spill: b.data.owner } : {}), ...(golden ? { gold: true } : {}) },
    });
  }
  // Chain finished: if it is at least as long as the root owner's count, record its size and first bomb's cell (Map keeps insertion order: deterministic).
  // Bombs that spilled bombs set off count apart (`spill`): they extend the count, whatever it is.
  const chains = new Map<string, { n: number; cx: number; cy: number; fused: boolean; spill: number; sx: number; sy: number }>();
  for (const { id, data: b } of queue) {
    const spill = spilled.get(id);
    if (!b.rootOwner || b.type === REVENGE_BOMB || spill === "own") continue;
    let c = chains.get(b.rootOwner);
    if (!c) chains.set(b.rootOwner, (c = { n: 0, cx: b.cx, cy: b.cy, fused: false, spill: 0, sx: b.cx, sy: b.cy }));
    if (spill) {
      if (c.spill++ === 0) { c.sx = b.cx; c.sy = b.cy; }
      continue;
    }
    if (c.n++ === 0) { c.cx = b.cx; c.cy = b.cy; }
    if (first.has(id)) c.fused = true;
  }
  for (const [owner, c] of chains) {
    const p = get<PlayerData>(w, owner);
    if (!p || p.kind !== "player") continue;
    const d = p.data;
    // Next to a spilled bomb, a bomb caught in an old blast starts no chain of its own: it extends the count too.
    const finished = c.spill === 0 || c.fused;
    const n = c.n * chainWorth(d);
    if (finished && n >= d.chain) {
      recordChain(d, n);
      d.chainCx = c.cx;
      d.chainCy = c.cy;
    }
    if (c.spill === 0) continue;
    recordChain(d, d.chain + (c.spill + (finished ? 0 : c.n)) * chainWorth(d)); // only what is new
    if (d.chainCx < 0) { d.chainCx = c.sx; d.chainCy = c.sy; }
  }
  // After the bookkeeping: a player shoved into the sea extends the count as it stands now.
  shovePlayers(w, r, bombs, waves);
}

function ageBlasts(w: World): void {
  for (const b of bodies<BlastData>(w, "blast")) if (--b.data.ticksLeft <= 0) despawn(w, b.id);
}

/** Knocks a player out; `killer` scores, unless it is the player's own id or "" (nobody). */
function knockOut(w: World, r: RoundData, p: Entity<PlayerData>, killer: string): void {
  const d = p.data;
  spillBombs(w, r, p, killer); // first: the bombs keep the range the player had
  d.dead = true;
  d.drowned = false;
  d.respawn = config.respawnTicks;
  d.revenge = config.revengeWindowTicks;
  d.protect = 0;
  d.deaths++;
  // d.held stays: a button held through the knockout must not waste the revenge bomb on the death cell.
  d.boost = 0;
  d.shield = false; // still held when the sea took them
  d.shoved = 0;
  clearGold(d);
  d.range -= d.koRange;
  d.koRange = 0;
  d.killer = killer === p.id ? "" : killer;
  p.vx = 0;
  p.vy = 0;
  const k = killer !== p.id ? get<PlayerData>(w, killer) : undefined;
  if (k && k.kind === "player") {
    k.data.ko++;
    k.data.score++; // the length of the chain does not matter
    if (d.lead) {
      k.data.score += config.leaderBountyPoints;
      k.data.bountySeq++;
    }
    // Knockout streak. Also for a ghost whose bomb outlived them: it starts their next streak.
    k.data.bombs = config.maxBombsHeld;
    k.data.extraIn = 0;
    if (k.data.range < config.koRangeMax) {
      k.data.range++;
      k.data.koRange++;
    }
  }
  if (d.lead) {
    clearChain(d);
    d.lead = false;
  }
}

// --- sinking rings ---------------------------------------------------------------------------------------

/** Counts down to the next sink; at 0 the outermost ring of land turns to water with everything on it. */
function tickSink(w: World, r: RoundData): void {
  if (r.sunk >= config.sinkMaxRings || --r.sinkIn > 0) return;
  const ring = ++r.sunk;
  r.sinkIn = ring < config.sinkMaxRings ? config.sinkEveryTicks : 0;
  // "<=": the first sink takes the border wall (ring 0) along.
  r.tiles = [...r.tiles].map((t, i) => (ringOf(i % COLS, Math.floor(i / COLS)) <= ring ? WATER : t)).join("");
  for (const b of bodies<BombData>(w, "bomb")) if (ringOf(b.data.cx, b.data.cy) <= ring) despawn(w, b.id);
  for (const k of bodies<PickupData>(w, "pickup")) if (ringOf(k.data.cx, k.data.cy) <= ring) despawn(w, k.id);
  for (const p of bodies<PlayerData>(w, "player")) {
    if (p.data.dead || ringOf(cellOf(p.x), cellOf(p.y)) > ring) continue;
    knockOut(w, r, p, p.id); // nobody scores
    p.data.drowned = true;
  }
}

// --- craters ---------------------------------------------------------------------------------------------

/** The countdown to a crater due `wait` ticks after `elapsed` ticks of play; 0 when the round is over by then. */
const nextCrater = (elapsed: number, wait: number) => (elapsed + wait < ROUND_TICKS ? wait : 0);

/** True when losing cell `gone` cuts no land apart: its land neighbours still reach each other. Bricks are land: they can be broken. */
function landHolds(r: RoundData, gone: number): boolean {
  const land = (i: number) => i !== gone && r.tiles[i] !== "#" && r.tiles[i] !== WATER && r.tiles[i] !== CRATER;
  const cx = gone % COLS, cy = Math.floor(gone / COLS);
  const beside = DIRS.filter(([dx, dy]) => inside(cx + dx, cy + dy)).map(([dx, dy]) => idx(cx + dx, cy + dy)).filter(land);
  if (beside.length < 2) return true;
  const { dist } = bfs(beside[0], land);
  return beside.every((i) => dist[i] >= 0);
}

/** The tile that falls in next: a random one that cuts no land apart, else any candidate; -1 without one. */
function pickCrater(w: World, r: RoundData): number {
  const taken = new Set(bombMap(w).keys());
  taken.add(idx(REACTOR_CX, REACTOR_CY));
  const g = get<GoldData>(w, GOLD_ID)?.data;
  if (g) taken.add(idx(g.cx, g.cy));
  const sinking = warnedRing(r);
  const all: number[] = [];
  for (let i = 0; i < r.tiles.length; i++) {
    if (r.tiles[i] === "." && !taken.has(i) && ringOf(i % COLS, Math.floor(i / COLS)) !== sinking) all.push(i);
  }
  const keep = all.filter((i) => landHolds(r, i));
  const list = keep.length ? keep : all;
  return list.length ? list[randomInt(w, list.length)] : -1;
}

/** Counts down to the next crater, marks its tile craterWarnTicks before, and at 0 opens it with everything on it. */
function tickCraters(w: World, r: RoundData): void {
  if (r.craterIn <= 0) return;
  r.craterIn--;
  if (r.craterIn === config.craterWarnTicks) r.crater = pickCrater(w, r);
  if (r.craterIn > 0) return;
  r.craterIn = nextCrater(ROUND_TICKS - r.ticksLeft + 1, config.craterEveryTicks); // + 1: this tick counts as played
  const i = r.crater;
  r.crater = -1;
  if (i < 0 || r.tiles[i] !== ".") return;
  setTile(r, i, CRATER);
  for (const b of bodies<BombData>(w, "bomb")) if (idx(b.data.cx, b.data.cy) === i) despawn(w, b.id);
  for (const k of bodies<PickupData>(w, "pickup")) if (idx(k.data.cx, k.data.cy) === i) despawn(w, k.id);
  const g = get<GoldData>(w, GOLD_ID)?.data;
  if (g && idx(g.cx, g.cy) === i) despawn(w, GOLD_ID);
  for (const p of bodies<PlayerData>(w, "player")) {
    if (p.data.dead || idx(cellOf(p.x), cellOf(p.y)) !== i) continue;
    knockOut(w, r, p, p.id); // nobody scores
    p.data.drowned = true;
  }
}

// --- bots ------------------------------------------------------------------------------------------------

const BOT_SETTLE_TICKS = 15; // bots do not bomb in their first second after a spawn
const BOT_PICKUP_CELLS = 8; // bots go for a speed pickup or shield up to this many steps away
const BOT_GOLD_CELLS = 12; // bots race for a golden tile up to this many steps away
const BOT_GOLD_SLACK = 4; // ticks to spare for getting into step and round corners on the way there
const BOT_AWAY_TICKS = 45; // ... and do not walk back onto their spawn cell for 3 s
const BOT_ESCAPE_CELLS = 4; // bots bomb only with a safe cell this many steps away: 32 ticks at normal speed, well within the fuse

function hash(...n: number[]): number {
  let h = 2166136261;
  for (const v of n) h = Math.imul(h ^ (v | 0), 16777619) >>> 0;
  return h;
}

/** Breadth-first search over cells (`open` gets a cell and its distance); returns distances (-1 = unreachable) and the previous cell on the path. */
function bfs(start: number, open: (i: number, dist: number) => boolean): { dist: Int16Array; prev: Int16Array } {
  const dist = new Int16Array(COLS * ROWS).fill(-1);
  const prev = new Int16Array(COLS * ROWS).fill(-1);
  dist[start] = 0;
  const q = [start];
  for (let h = 0; h < q.length; h++) {
    const c = q[h];
    const cx = c % COLS, cy = Math.floor(c / COLS);
    for (const [dx, dy] of DIRS) {
      const nx = cx + dx, ny = cy + dy;
      if (!inside(nx, ny)) continue;
      const n = idx(nx, ny);
      if (dist[n] >= 0 || !open(n, dist[c] + 1)) continue;
      dist[n] = dist[c] + 1;
      prev[n] = c;
      q.push(n);
    }
  }
  return { dist, prev };
}

function firstStep(prev: Int16Array, start: number, target: number): number {
  let c = target;
  while (prev[c] >= 0 && prev[c] !== start) c = prev[c];
  return c;
}

function steer(me: Entity<PlayerData>, cell: number, action: boolean): Input {
  const tx = centre(cell % COLS), ty = centre(Math.floor(cell / COLS));
  const ddx = tx - me.x, ddy = ty - me.y;
  // Closer than half a step counts as there: another step would overshoot and come back forever (a boosted
  // player leaves the 5 px lattice). The corner assist takes out the rest on the next turn.
  const near = speedOf(me.data) / 2;
  return { dx: Math.abs(ddx) > near ? Math.sign(ddx) : 0, dy: Math.abs(ddy) > near ? Math.sign(ddy) : 0, action };
}

const BOT_KILLER_DETOUR = 1.5 * C; // px a ghost bot goes further for a rival other than its killer (who scores nothing)

/**
 * A ghost bot: chase the nearest rival and drop the revenge bomb on the first free cell with a rival on or next to
 * it; without a rival drift to the middle. Burning cells are out: a bomb there goes off at once in that blast.
 */
function ghostBotInput(w: World, r: RoundData, me: Entity<PlayerData>): Input {
  const toward = (x: number, y: number, action: boolean): Input => {
    const axis = (d: number) => (Math.abs(d) > config.ghostSpeed / 2 ? Math.sign(d) : 0); // no jitter around the goal
    return { dx: axis(x - me.x), dy: axis(y - me.y), action };
  };
  let target: Entity<PlayerData> | undefined;
  let best = Infinity;
  const rivals = bodies<PlayerData>(w, "player").filter((p) => p.id !== me.id && !p.data.dead && p.data.protect <= 0);
  for (const p of rivals) {
    const d = Math.hypot(p.x - me.x, p.y - me.y) + (p.id === me.data.killer ? BOT_KILLER_DETOUR : 0);
    if (d < best) { best = d; target = p; }
  }
  if (!target) return toward(ARENA.w / 2, ARENA.h / 2, false);
  const bombs = bombMap(w);
  // Cells on fire when the bomb would land: a blast in its last tick is gone by then, a bomb on its last tick is not.
  const fire = new Set<number>();
  for (const b of bodies<BlastData>(w, "blast")) if (b.data.ticksLeft > 1) for (const i of blastCells(b.data)) fire.add(i);
  for (const b of bombs.values()) if (b.data.fuse <= 1) for (const i of crossCells(r, b.data.cx, b.data.cy, b.data.range)) fire.add(i);
  const g = get<GoldData>(w, GOLD_ID)?.data;
  if (g && g.ttl <= 1) for (const i of crossCells(r, g.cx, g.cy, config.goldBlastRange)) fire.add(i);
  const free = (cx: number, cy: number) => tileAt(r, cx, cy) === "." && !bombs.has(idx(cx, cy)) && !fire.has(idx(cx, cy));
  // Head for the nearest free cell on or next to the rival: their own may hold a bomb.
  const tx = cellOf(target.x), ty = cellOf(target.y);
  let goal = { x: target.x, y: target.y };
  let nearest = Infinity;
  for (const [dx, dy] of [[0, 0], ...DIRS]) {
    if (!free(tx + dx, ty + dy)) continue;
    const x = centre(tx + dx), y = centre(ty + dy);
    const d = Math.hypot(x - me.x, y - me.y);
    if (d < nearest) { nearest = d; goal = { x, y }; }
  }
  const go = toward(goal.x, goal.y, false);
  if (me.data.held) return go; // let go for a tick: a bomb needs a fresh press
  // The bomb lands where the ghost is after this tick's move; if that cell is no good, stay on this one.
  for (const move of [go, { dx: 0, dy: 0 }]) {
    const cx = cellOf(me.x + move.dx * config.ghostSpeed), cy = cellOf(me.y + move.dy * config.ghostSpeed);
    if (free(cx, cy) && rivals.some((p) => Math.abs(cellOf(p.x) - cx) + Math.abs(cellOf(p.y) - cy) <= 1)) {
      return { dx: move.dx, dy: move.dy, action: true };
    }
  }
  return go;
}

/** Bot: flee danger, claim the golden tile if there is time, fetch pickups, bomb bricks and rivals when it can get away, otherwise walk to the next target. */
function botInput(w: World, id: string, n: number): Input {
  const idle: Input = { dx: 0, dy: 0, action: false };
  const me = get<PlayerData>(w, id);
  const re = get<RoundData>(w, ROUND_ID);
  if (!me || !re || re.data.phase !== "play") return idle;
  const r = re.data;
  if (me.data.dead) return me.data.revenge > 0 ? ghostBotInput(w, r, me) : idle;
  const bombs = bombMap(w);
  const times = burnTimes(w, r);
  const danger = dangerOf(times);
  const start = idx(cellOf(me.x), cellOf(me.y));
  // For 3 s after a spawn a bot does not go back to its spawn cell: it spreads out from the crowd.
  const away = w.tick - me.data.born < BOT_AWAY_TICKS && me.data.home !== start ? me.data.home : -1;
  const rivals = bodies<PlayerData>(w, "player").filter((p) => p.id !== id && !p.data.dead);
  const walkable = (i: number) => r.tiles[i] === "." && !bombs.has(i) && times[i] > 0 && i !== away;
  const sinking = warnedRing(r);
  const stays = (i: number) => ringOf(i % COLS, Math.floor(i / COLS)) !== sinking && i !== r.crater; // not about to sink or fall in
  const perStep = C / speedOf(me.data);
  /** Open for a walk that gets here after `d` steps: it leaves the cell again before it burns. */
  const passable = (i: number, d: number) => walkable(i) && times[i] > (d + 1) * perStep;
  const targets = new Set<number>();
  for (const p of rivals) if (p.data.protect <= 0) targets.add(idx(cellOf(p.x), cellOf(p.y)));

  if (danger.has(start)) {
    const { dist, prev } = bfs(start, passable);
    let best = -1;
    for (let i = 0; i < dist.length; i++) if (dist[i] > 0 && !danger.has(i) && (best < 0 || dist[i] < dist[best])) best = i;
    if (best < 0) {
      // No safe cell in reach: go (or stay) where it burns last, and hope.
      best = start;
      for (let i = 0; i < dist.length; i++) if (dist[i] > 0 && times[i] > times[best]) best = i;
    }
    return steer(me, best === start ? start : firstStep(prev, start, best), false);
  }

  const range = bombRange(r, me.data); // reach of a bomb dropped now
  const reactor = get<BombData>(w, REACTOR_ID)?.data;
  const reactorCell = idx(REACTOR_CX, REACTOR_CY);
  const reactorCross = reactor ? crossCells(r, reactor.cx, reactor.cy, reactor.range) : []; // empty while none stands
  const reactorHits = reactorCross.some((c) => targets.has(c));

  /** A bomb on cell i hits a brick or rival, itself or through the reactor. */
  const worth = (i: number): boolean =>
    crossCells(r, i % COLS, Math.floor(i / COLS), range).some((c) => !flat(r.tiles[c]) || targets.has(c) || (reactorHits && c === reactorCell));

  /** Good to bomb from (i is safe now): something to hit, and a cell that stays safe close by without crossing the bomb again. */
  const spot = (i: number): boolean => {
    if (!worth(i)) return false;
    const after = new Set(crossCells(r, i % COLS, Math.floor(i / COLS), range));
    if (after.has(reactorCell)) for (const c of reactorCross) after.add(c); // it goes off along with the bomb
    const { dist } = bfs(i, passable); // never leads back over i, which the bomb closes
    return dist.some((d, c) => d > 0 && d <= BOT_ESCAPE_CELLS && !danger.has(c) && !after.has(c));
  };

  // Fresh spawn: first step off the spawn cell to a fixed open neighbour, so a crowd that spawns
  // together spreads out (and visibly starts moving) before anyone bombs. Not when the spawn cell is going or gone:
  // the bot fled it, and the way to that neighbour may lead back over it.
  if (me.data.protect > config.protectTicks - BOT_SETTLE_TICKS && me.data.home >= 0 && r.tiles[me.data.home] === "." && stays(me.data.home)) {
    const hx = me.data.home % COLS, hy = Math.floor(me.data.home / COLS);
    const open: number[] = [];
    for (const [dx, dy] of DIRS) {
      const i = idx(hx + dx, hy + dy);
      if (walkable(i) && stays(i)) open.push(i);
    }
    if (open.length) return steer(me, open[hash(n, me.data.home, r.round) % open.length], false);
  }
  // The golden tile comes before everything but danger: walk there and stand still until it is claimed. Only with time
  // to finish before its cross turns into danger, or the bot would turn back to flee.
  const gold = me.data.gold > 0 ? undefined : get<GoldData>(w, GOLD_ID)?.data;
  if (gold) {
    const goal = idx(gold.cx, gold.cy);
    const calm = gold.ttl - config.goldWarnTicks; // ticks left before the warning
    if (goal === start) {
      if (config.goldCaptureTicks - me.data.goldHold <= calm) return steer(me, start, false);
    } else {
      const { dist, prev } = bfs(start, (i) => walkable(i) && !danger.has(i));
      const d = dist[goal];
      if (d > 0 && d <= BOT_GOLD_CELLS && d * perStep + BOT_GOLD_SLACK + config.goldCaptureTicks <= calm) return steer(me, firstStep(prev, start, goal), false);
    }
  }
  // A speed pickup, or a shield while the bot has none, close by comes before bombing. The path keeps off every
  // bomb's line: on one the bot would turn back to flee and never arrive.
  const wanted = bodies<PickupData>(w, "pickup").filter((k) => k.data.type === SPEED_PICKUP || (k.data.type === SHIELD_PICKUP && !me.data.shield));
  if (wanted.length) {
    const { dist, prev } = bfs(start, (i) => walkable(i) && !danger.has(i));
    let goal = -1;
    for (const k of wanted) {
      const i = idx(k.data.cx, k.data.cy);
      if (dist[i] <= 0 || dist[i] > BOT_PICKUP_CELLS || (goal >= 0 && dist[i] >= dist[goal])) continue;
      goal = i;
    }
    if (goal >= 0) return steer(me, firstStep(prev, start, goal), false);
  }
  const armed = liveBombs(w, id) < me.data.bombs;
  // A good spot with a way out: wait here for the bot's turn to bomb. Fresh spawns hold off for a second
  // and bots take turns (each on its own tick of 7), so neighbours never wall each other in at once.
  if (armed && spot(start)) {
    const settling = me.data.protect > config.protectTicks - BOT_SETTLE_TICKS;
    if (!settling && (w.tick + n * 5) % 7 === 0 && !me.data.held) return { dx: 0, dy: 0, action: true };
    return steer(me, start, false); // wait here for the turn
  }

  // Never step into a line of fire or onto land about to sink or fall in: the bot would turn back to flee, over and over.
  const { dist, prev } = bfs(start, (i) => walkable(i) && !danger.has(i));
  const slot = Math.floor((w.tick + n * 11) / 30);
  let best = -1;
  if (armed) {
    // Nearest first (ties broken by a fixed per-bot order), so every step brings the bot closer and it
    // never ping-pongs. The escape check is costly: only the nearest few candidates get it.
    const cands: Array<[number, number, number]> = [];
    for (let i = 0; i < dist.length; i++) {
      if (dist[i] <= 0 || !worth(i)) continue;
      cands.push([dist[i], hash(n, i, r.round), i]);
    }
    cands.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
    for (let k = 0; k < cands.length && k < 8 && best < 0; k++) if (spot(cands[k][2])) best = cands[k][2];
  }
  if (best < 0) {
    // Nothing worth bombing in reach: wander to some reachable cell. The own cell counts too, so the
    // list (and the pick) stays the same while the bot walks: no ping-pong.
    const reach: number[] = [];
    for (let i = 0; i < dist.length; i++) if (dist[i] >= 0) reach.push(i);
    best = reach[hash(n, slot, r.round) % reach.length];
  }
  return steer(me, best === start ? start : firstStep(prev, start, best), false);
}

// --- rules -----------------------------------------------------------------------------------------------

export function newPlayerData(): PlayerData {
  return { ko: 0, deaths: 0, dead: false, respawn: 0, protect: 0, range: config.blastRange, koRange: 0, bombs: config.bombsPerPlayer, extraIn: 0, bomb: BOMB_TYPES[0].name, held: false, killer: "", home: -1, born: 0, chain: 0, chainCx: -1, chainCy: -1, chainSeq: 0, gold: 0, goldHold: 0, goldSeq: 0, lead: false, bountySeq: 0, score: 0, boost: 0, shield: false, shieldSeq: 0, drowned: false, shoved: 0, revenge: 0, revengeSeq: 0, fx: 0, fy: 1 };
}

export const rules: GameRules = {
  arena: ARENA,
  init(w) {
    round(w);
  },
  join(w, playerId) {
    const r = round(w);
    const p = spawn<PlayerData>(w, { id: playerId, kind: "player", r: config.playerR, data: newPlayerData() });
    placePlayer(w, r.data, p);
  },
  bot: botInput,
  step(w, inputs) {
    const re = round(w);
    const r = re.data;
    if (r.phase === "results") {
      if (--r.ticksLeft <= 0) startRound(w, re);
      return;
    }
    ageBlasts(w);
    agePickups(w); // before explodeBombs: a shield lies there for exactly shieldTicks ticks after its brick broke
    const gold = ageGold(w); // likewise: an unclaimed tile lies there for exactly goldLifeTicks ticks
    // Before explodeBombs: a countdown set by a blast this tick first counts down next tick, so the player
    // holds the extra bomb exactly extraBombTicks ticks after the blast.
    tickExtraBombs(w);
    // Before explodeBombs too: a new reactor stands exactly reactorRespawnTicks ticks after the old one blew up.
    tickReactor(w, r);
    explodeBombs(w, r, gold);
    const bombs = bombMap(w);
    const players = bodies<PlayerData>(w, "player");
    for (const p of players) {
      const d = p.data;
      const inp = inputs[p.id];
      if (d.shoved > 0) d.shoved--;
      if (d.dead) {
        if (--d.respawn <= 0) {
          placePlayer(w, r, p);
          continue;
        }
        moveGhost(p, inp);
        const press = inp?.action ?? false;
        if (press && !d.held) dropRevengeBomb(w, r, bombs, p);
        d.held = press;
        if (d.revenge > 0) d.revenge--;
        continue;
      }
      if (d.protect > 0) d.protect--;
      movePlayer(r, bombs, p, inp);
      if (d.boost > 0) d.boost--; // after the move: a pickup gives exactly speedBoostTicks fast moves
      const action = inp?.action ?? false;
      if (action && !d.held) dropBomb(w, r, bombs, p);
      d.held = action;
      const cx = cellOf(p.x), cy = cellOf(p.y);
      for (const k of bodies<PickupData>(w, "pickup")) {
        if (k.data.cx !== cx || k.data.cy !== cy) continue;
        if (k.data.type === SHIELD_PICKUP) {
          if (d.shield) continue; // one at a time: it stays for others
          d.shield = true;
        } else if (k.data.type === SPEED_PICKUP) d.boost = config.speedBoostTicks;
        else PICKUP_TYPES.find((t) => t.name === k.data.type)?.apply(d);
        despawn(w, k.id);
      }
    }
    tickSink(w, r); // after the moves: a player who reached the next ring this tick is safe
    tickCraters(w, r); // likewise: so is one who just left the tile
    for (const p of players) {
      if (p.data.dead || p.data.protect > 0) continue;
      const b = blastAt(w, cellOf(p.x), cellOf(p.y));
      if (!b) continue;
      if (p.data.shield) {
        p.data.shield = false;
        p.data.shieldSeq++;
        p.data.protect = config.shieldGraceTicks; // outlasts this blast
      } else knockOut(w, r, p, b.data.owner);
    }
    tickLeader(w); // after every knockout of this tick
    claimGold(w); // after everything the bonus counts for: a claim gives exactly goldBuffTicks full ticks
    tickSpeedPickup(w, r);
    tickGoldSpawn(w, r); // after the claim and the moves: far from where everybody stands now
    if (--r.ticksLeft <= 0) endRound(w, re);
    else tickBlastGrowth(w, r); // last: bombs dropped this tick grow too, and the client sees matching counters
  },
};
