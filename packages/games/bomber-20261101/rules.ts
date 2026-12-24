// Agent-editable rules. Pure functions only. See guard script for banned APIs.
// Game: multiplayer grid bomber. Walk the grid, drop a bomb (action), blow up bricks and rivals.
// A dropped bomb slides away in the direction its placer faces (their last movement input), one cell per second for
// its whole fuse; a wall, brick, water, another bomb or a living player on the next cell stops it for good.
// Kick: a living player who walks into a bomb (anyone's, lying or sliding; only the reactor is bolted down) kicks it 3
// cells ahead, fast, stopped by the same things. Its fuse starts again at 2 s and nobody can kick it again for 8 ticks. It
// still scores for its owner. With the cell behind it closed there is no kick: the fuse runs on.
// Bots kick on purpose only: a bomb next to them away when they cannot walk off about as fast, or onto a rival it would
// otherwise miss, and only when they can get to safety afterwards.
// A bomb burns for 3 s (less late in a round, see fuse pressure), then blasts a cross that stops at pillars and breaks the first brick it meets.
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
// Chain leader: the player with the longest chain (at least 1; a tie never steals the lead). Whoever knocks the
// leader out gets 5 points on top of the 1 for the knockout. Any knockout costs the leader their chain, and so the
// lead. Nothing else changes a score.
// Chain decay: 15 s after a player's last credited knockout their chain is halved (odd counts round down), and again
// every further 15 s until it is 0. Only a knockout restarts the countdown; a chain without one just starts it if none runs.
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
// Fuse pressure: from 90 s into a round every normal bomb has a 2 s fuse; every 20 s after that all blasts reach a
// cell further and fuses lose another 0.25 s (at least 0.5 s stay). Bombs already lying follow; revenge bombs do not.
//
// Reactor: a neutral bomb on the centre cell, with open floor left and right of it. It has no running fuse; its range
// grows by a cell every 12 s (2 up to 6). Any chain's blast sets it off as one more bomb of that chain, so its
// knockouts and shockwaves belong to the player who started the chain. A new one appears 25 s later.
// Bots set it off on rivals standing in its cross, and only when they can get out of that cross first.
//
// The arena lives in the round entity as a tile string (cols x rows, row-major):
// '#' wall / pillar, '.' floor, '~' water, any other char a block from BLOCK_TYPES.
import { bodies, despawn, get, random, randomInt, spawn, type Entity, type GameRules, type Input, type World } from "@tcg/shared";
import { config } from "./config.js";

// --- extensible lists --------------------------------------------------------------------------------

export interface BlockType {
  name: string;
  char: string; // its char in the tile string (never '#', '.' or '~')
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
  chain: number; // bomb count of the last chain this player started, halved whenever chainIn runs out; decides the lead
  chainIn: number; // ticks until the chain is halved (0 = no chain, no countdown)
  chainCx: number; // cell of the first bomb of that chain (-1/-1 = no chain); growing or halving the chain keeps it
  chainCy: number;
  chainSeq: number; // increments each time a chain this player started finishes (client popup trigger)
  lead: boolean; // the current chain leader (at most one player)
  bountySeq: number; // increments each time this player collects the leader bounty (client popup trigger)
  boost: number; // ticks of speed boost left (0 = none)
  shield: boolean; // holds a shield: the next blast takes it instead of knocking the player out
  shieldSeq: number; // increments each time a shield absorbs a blast (client effect trigger)
  drowned: boolean; // the last knockout was the sea (sinking ring or shove), not a blast (cleared on respawn)
  shoved: number; // ticks left of the push effect after a shockwave moved this player (0 = none)
  revenge: number; // ticks left in which this ghost may place its revenge bomb (0 = none or used)
  revengeSeq: number; // increments each time this player places a revenge bomb (client popup trigger)
  fx: number; // facing: unit grid direction of the last movement input (exactly one of fx, fy is not 0)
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

// --- entity data ---------------------------------------------------------------------------------------

export interface BombData {
  owner: string;
  rootOwner: string; // owner of the bomb that started the chain this bomb goes off in
  fuse: number; // ticks left
  fuseMax: number;
  range: number;
  type: string;
  cx: number; // the cell the bomb counts for (blast, blocking); while gliding x/y trail behind it
  cy: number;
  dx: number; // slide direction (0/0 = not sliding)
  dy: number;
  slide: number; // ticks of sliding left (0 = at rest)
  per?: number; // ticks per cell of the current slide, set by a kick (none = bombSlideTicksPerCell)
  kickIn?: number; // ticks until this bomb can be kicked again (0 or none = now)
  kickSeq?: number; // increments each time this bomb is kicked (client effect trigger)
  grow?: number; // reactor only: ticks until its range next grows (0 = at its maximum)
}

export interface BlastData {
  owner: string; // the chain's root owner: credited with knockouts
  ticksLeft: number;
  cx: number;
  cy: number;
  up: number; // arm lengths in cells
  down: number;
  left: number;
  right: number;
  revenge?: boolean; // from a revenge bomb: burns its own cell only and belongs to no chain
  spill?: string; // from a spilled bomb: id of the knocked-out player who dropped it (for the client; burns as any other)
}

export interface PickupData {
  type: string;
  cx: number;
  cy: number;
  ttl?: number; // shields only: ticks until it disappears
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
  level: number; // fuse pressure level (0 = none yet, or outside play)
  fuse: number; // ticks of fuse a normal bomb placed now gets
  nextIn: number; // ticks until the level next rises (0 = never again, or outside play)
  reactorIn: number; // ticks until a new reactor appears (0 while one stands, or outside play)
}

export const ROUND_ID = "round";
/** Ticks PlayerData.shoved starts at when a shockwave moves a player. */
export const SHOVE_TICKS = 6;
/** Tile char of sunk land: nobody walks or spawns there, and blasts stop at it like at a wall. */
export const WATER = "~";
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

/** Floor and blocks; false for walls, pillars and water, which stop a blast. */
const burnable = (ch: string) => ch !== "#" && ch !== WATER;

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

function blastAt(w: World, cx: number, cy: number): Entity<BlastData> | undefined {
  for (const b of bodies<BlastData>(w, "blast")) if (blastCovers(b.data, cx, cy)) return b;
  return undefined;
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
      if (t !== ".") break;
    }
  }
  return out;
}

/** Ticks this bomb takes to cross a cell. */
const perCell = (b: BombData) => b.per ?? config.bombSlideTicksPerCell;

/** A sliding bomb is at the start of a cell step: now it looks at the next cell. Every slide is a whole number of steps. */
const stepDue = (slide: number, per: number) => slide % per === 0;

/** The cells from (cx, cy) on along (dx, dy), up to `steps` further and ending before the first closed one. */
function slidePath(cx: number, cy: number, dx: number, dy: number, steps: number, open: (cx: number, cy: number) => boolean): number[] {
  const out = [idx(cx, cy)];
  for (let k = 1; k <= steps && (dx || dy) && open(cx + dx * k, cy + dy * k); k++) out.push(idx(cx + dx * k, cy + dy * k));
  return out;
}

/** Cell steps a bomb still tries before it blasts. */
function stepsLeft(slide: number, fuse: number, per: number): number {
  let n = 0;
  for (let k = 0; k < slide && k + 1 < fuse; k++) if (stepDue(slide - k, per)) n++;
  return n;
}

/**
 * Every cell a live bomb may still blast from, as tiles and bombs stand now: its own cell first, its predicted
 * resting cell last. A player on the way may stop it on any of them.
 */
export function bombPath(w: World, r: RoundData, b: BombData, bombs = bombMap(w)): number[] {
  return slidePath(b.cx, b.cy, b.dx, b.dy, stepsLeft(b.slide, b.fuse, perCell(b)), (x, y) => tileAt(r, x, y) === "." && !bombs.has(idx(x, y)));
}

/** Cells hit by a bomb of this range going off on any of the given cells. */
function pathCross(r: RoundData, path: number[], range: number): Set<number> {
  const out = new Set<number>();
  for (const c of path) for (const i of crossCells(r, c % COLS, Math.floor(c / COLS), range)) out.add(i);
  return out;
}

/**
 * Every cell that burns now, may burn when a live bomb goes off (wherever it stops), or is about to sink. The reactor
 * never goes off by itself: its cross counts only while its own cell is one of those that burn or may burn.
 */
export function dangerCells(w: World, r: RoundData): Set<number> {
  const out = new Set<number>();
  const bombs = bombMap(w);
  let reactor: BombData | undefined;
  for (const { data: b } of bombs.values()) {
    if (b.type === REACTOR_BOMB) reactor = b;
    else for (const i of pathCross(r, bombPath(w, r, b, bombs), b.range)) out.add(i);
  }
  for (const b of bodies<BlastData>(w, "blast")) for (const i of blastCells(b.data)) out.add(i);
  if (reactor && out.has(idx(reactor.cx, reactor.cy))) for (const i of crossCells(r, reactor.cx, reactor.cy, reactor.range)) out.add(i);
  const ring = warnedRing(r);
  if (ring >= 0) for (let i = 0; i < COLS * ROWS; i++) if (ringOf(i % COLS, Math.floor(i / COLS)) === ring) out.add(i);
  return out;
}

/** Cells a blast burns. */
export function blastCells(d: BlastData): number[] {
  const out: number[] = [];
  for (let k = -d.left; k <= d.right; k++) out.push(idx(d.cx + k, d.cy));
  for (let k = -d.up; k <= d.down; k++) if (k !== 0) out.push(idx(d.cx, d.cy + k));
  return out;
}

// --- fuse pressure ---------------------------------------------------------------------------------------

const ROUND_TICKS = config.roundSeconds * config.tickHz;
const PRESSURE_START = config.pressureStartSeconds * config.tickHz;
const PRESSURE_STEP = config.pressureStepSeconds * config.tickHz;
/** The level whose fuse is the shortest: nothing changes after it. */
const PRESSURE_MAX_LEVEL = 1 + Math.ceil((config.pressureFuseSeconds - config.pressureFuseMinSeconds) / config.pressureFuseStepSeconds);

/** Cells added to the blast range of every normal bomb at this level. */
const pressureRange = (level: number) => Math.max(0, level - 1) * config.pressureRangeStep;

/** Fuse pressure after this many ticks of play: the one source of RoundData.level, fuse and nextIn. */
export function pressureAt(elapsedTicks: number): { level: number; fuse: number; rangeBonus: number; nextIn: number } {
  if (elapsedTicks < PRESSURE_START) return { level: 0, fuse: BOMB_TYPES[0].fuse, rangeBonus: 0, nextIn: PRESSURE_START - elapsedTicks };
  const since = elapsedTicks - PRESSURE_START;
  const level = Math.min(PRESSURE_MAX_LEVEL, 1 + Math.floor(since / PRESSURE_STEP));
  const secs = Math.max(config.pressureFuseMinSeconds, config.pressureFuseSeconds - (level - 1) * config.pressureFuseStepSeconds);
  return {
    level,
    fuse: Math.round(secs * config.tickHz),
    rangeBonus: pressureRange(level),
    nextIn: level < PRESSURE_MAX_LEVEL ? PRESSURE_STEP - (since % PRESSURE_STEP) : 0,
  };
}

/** Updates the round's pressure; when the level rises, normal bombs on the field get the shorter fuse and longer range. */
function tickPressure(w: World, r: RoundData): void {
  const { level, fuse, rangeBonus, nextIn } = pressureAt(ROUND_TICKS - r.ticksLeft);
  if (level > r.level) {
    const grow = rangeBonus - pressureRange(r.level);
    for (const { data: b } of bodies<BombData>(w, "bomb")) {
      if (b.type === REVENGE_BOMB || b.type === REACTOR_BOMB || b.type === SPILL_BOMB) continue;
      b.range += grow;
      if (b.fuse > fuse) b.fuse = b.fuseMax = fuse;
    }
  }
  r.level = level;
  r.fuse = fuse;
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
    data: { owner: "", rootOwner: "", fuse: REACTOR_FUSE, fuseMax: REACTOR_FUSE, range: config.reactorRange, type: REACTOR_BOMB, cx: REACTOR_CX, cy: REACTOR_CY, dx: 0, dy: 0, slide: 0, grow: config.reactorGrowTicks },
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
    const { level, fuse, nextIn } = pressureAt(0);
    r = spawn<RoundData>(w, {
      id: ROUND_ID,
      kind: "round",
      x: ARENA.w / 2,
      y: ARENA.h / 2,
      r: 1,
      data: { phase: "play", ticksLeft: ROUND_TICKS, round: 1, winner: "", cols: COLS, rows: ROWS, tiles: buildTiles(w), speedIn: config.speedPickupFirstTicks, sunk: 0, sinkIn: config.sinkEveryTicks, level, fuse, nextIn, reactorIn: 0 },
    });
    spawnReactor(w);
  }
  return r;
}

/**
 * Floor cells without a block or bomb. ok: any of them; good: also safe from blasts, with room to move;
 * best: also nobody there.
 */
function freeCells(w: World, r: RoundData): { best: number[]; good: number[]; ok: number[] } {
  const bombs = bombMap(w);
  const danger = dangerCells(w, r);
  const floor = (x: number, y: number) => tileAt(r, x, y) === "." && !bombs.has(idx(x, y));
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
  if (!list.length) return [Math.floor(COLS / 2), Math.floor(ROWS / 2)]; // no free floor left: the middle never sinks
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
  r.data.tiles = buildTiles(w);
  r.data.phase = "play";
  r.data.ticksLeft = ROUND_TICKS;
  r.data.winner = "";
  r.data.speedIn = config.speedPickupFirstTicks;
  r.data.sunk = 0;
  r.data.sinkIn = config.sinkEveryTicks;
  r.data.level = 0; // the bombs are gone: nothing to adjust
  tickPressure(w, r.data);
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
    d.fx = 0;
    d.fy = 1;
    placePlayer(w, r.data, p);
  }
}

function endRound(w: World, r: Entity<RoundData>): void {
  clearKind(w, "bomb");
  clearKind(w, "blast");
  let best: Entity<PlayerData> | null = null;
  for (const p of bodies<PlayerData>(w, "player")) if (p.data.score > 0 && (!best || p.data.score > best.data.score)) best = p;
  r.data.winner = best ? best.id : "";
  r.data.phase = "results";
  r.data.ticksLeft = config.resultsSeconds * config.tickHz;
  r.data.level = 0;
  r.data.fuse = pressureAt(0).fuse;
  r.data.nextIn = 0;
  r.data.reactorIn = 0; // cleared with the bombs; the next one comes with the new round
  for (const p of bodies<PlayerData>(w, "player")) { p.vx = 0; p.vy = 0; p.data.shoved = 0; }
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

/** Moves a living player by their input; true when the input pushes them (then along their facing). */
function movePlayer(r: RoundData, bombs: Map<number, Entity<BombData>>, p: Entity<PlayerData>, inp: Input | undefined): boolean {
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
  return sx !== 0 || sy !== 0;
}

/** Cells of the living players. */
function livingCells(w: World): Set<number> {
  const out = new Set<number>();
  for (const p of bodies<PlayerData>(w, "player")) if (!p.data.dead) out.add(idx(cellOf(p.x), cellOf(p.y)));
  return out;
}

/** A push along (dx, dy) can kick this bomb: not the reactor, not kicked just now, and the cell behind it is open. */
function kickable(w: World, r: RoundData, bombs: Map<number, Entity<BombData>>, b: BombData, dx: number, dy: number): boolean {
  if (b.type === REACTOR_BOMB || (b.kickIn ?? 0) > 0) return false;
  const x = b.cx + dx, y = b.cy + dy;
  return tileAt(r, x, y) === "." && !bombs.has(idx(x, y)) && !livingCells(w).has(idx(x, y));
}

/** Px a player still has to walk along (dx, dy) to the middle of their cell, where a kick that way happens (0 = there or past it). */
const toMiddle = (p: Entity<PlayerData>, dx: number, dy: number) =>
  Math.max(0, (centre(cellOf(p.x)) - p.x) * dx + (centre(cellOf(p.y)) - p.y) * dy);

/**
 * Kicks the bomb a player pushes against: on the next cell they face, once they reached the middle of their own cell on
 * that axis. With the cell behind the bomb closed nothing changes, or holding against it would keep the bomb alive.
 */
function kickBomb(w: World, r: RoundData, bombs: Map<number, Entity<BombData>>, p: Entity<PlayerData>): void {
  const { fx, fy } = p.data;
  const b = bombs.get(idx(cellOf(p.x) + fx, cellOf(p.y) + fy))?.data;
  if (!b || toMiddle(p, fx, fy) > 0 || !kickable(w, r, bombs, b, fx, fy)) return;
  b.dx = fx;
  b.dy = fy;
  b.per = config.kickTicksPerCell;
  b.slide = config.kickCells * config.kickTicksPerCell;
  b.fuse = b.fuseMax = config.kickFuseTicks; // players move after explodeBombs: the fuse first burns down next tick
  b.kickIn = config.kickCooldownTicks;
  b.kickSeq = (b.kickSeq ?? 0) + 1;
}

/** A ghost drifts over walls, bricks, bombs and water; only the arena's edge stops it. */
function moveGhost(p: Entity<PlayerData>, inp: Input | undefined): void {
  const x0 = p.x, y0 = p.y;
  const axis = (v: number) => (Math.abs(v) > config.stickDeadZone ? Math.sign(v) * config.ghostSpeed : 0);
  const clamp = (v: number, size: number) => Math.min(size - config.playerR, Math.max(config.playerR, v));
  p.x = clamp(x0 + axis(inp?.dx ?? 0), ARENA.w);
  p.y = clamp(y0 + axis(inp?.dy ?? 0), ARENA.h);
  p.vx = p.x - x0;
  p.vy = p.y - y0;
}

/**
 * Slides the bombs dropped or kicked on earlier ticks, in entity order. At the start of each cell step (the first tick
 * after the drop or kick, then every perCell ticks) a bomb claims the next cell at once, or stops for good when that
 * cell is closed: no floor, a bomb, or a living player. x/y then glide to the claimed cell's centre, which they
 * reach on the step's last tick. Also counts down the time until a kicked bomb can be kicked again.
 */
function slideBombs(w: World, r: RoundData): void {
  const bombs = bombMap(w);
  const taken = livingCells(w);
  for (const b of bodies<BombData>(w, "bomb")) {
    const d = b.data;
    if (d.kickIn) d.kickIn--;
    if (d.slide <= 0) continue;
    const per = perCell(d);
    if (stepDue(d.slide, per)) {
      const x = d.cx + d.dx, y = d.cy + d.dy;
      const next = idx(x, y);
      if (tileAt(r, x, y) === "." && !bombs.has(next) && !taken.has(next)) {
        bombs.delete(idx(d.cx, d.cy));
        bombs.set(next, b);
        d.cx = x;
        d.cy = y;
      } else {
        // This is its last tick, unless it was kicked mid-glide: then it still glides to the centre of its own cell.
        d.slide = b.x === centre(d.cx) && b.y === centre(d.cy) ? 1 : per;
        d.dx = 0;
        d.dy = 0;
      }
    }
    d.slide--;
    // From wherever it is drawn (a kick may catch it between two cells) in equal parts over the ticks left of this step.
    const left = (d.slide % per) + 1;
    b.x = left > 1 ? b.x + (centre(d.cx) - b.x) / left : centre(d.cx);
    b.y = left > 1 ? b.y + (centre(d.cy) - b.y) / left : centre(d.cy);
    if (d.slide === 0) { d.dx = 0; d.dy = 0; }
  }
}

/** Live bombs that count toward the owner's limit: revenge and spilled bombs do not. */
function liveBombs(w: World, owner: string): number {
  let n = 0;
  for (const b of bodies<BombData>(w, "bomb")) if (b.data.owner === owner && b.data.type !== REVENGE_BOMB && b.data.type !== SPILL_BOMB) n++;
  return n;
}

/** The type of the bombs this player holds. */
const bombTypeOf = (d: PlayerData) => BOMB_TYPES.find((t) => t.name === d.bomb) ?? BOMB_TYPES[0];

/** Range of a bomb leaving this player now. The pressure bonus may exceed maxBlastRange on purpose, and never touches the player's own range. */
const bombRange = (r: RoundData, d: PlayerData) => d.range + bombTypeOf(d).rangeBonus + pressureRange(r.level);

function dropBomb(w: World, r: RoundData, bombs: Map<number, Entity<BombData>>, p: Entity<PlayerData>): void {
  const cx = cellOf(p.x), cy = cellOf(p.y);
  const i = idx(cx, cy);
  if (bombs.has(i) || liveBombs(w, p.id) >= p.data.bombs) return;
  const type = bombTypeOf(p.data);
  const fuse = r.level > 0 ? r.fuse : type.fuse;
  const range = bombRange(r, p.data);
  const b = spawn<BombData>(w, {
    kind: "bomb",
    x: centre(cx),
    y: centre(cy),
    r: C * 0.38,
    data: { owner: p.id, rootOwner: p.id, fuse, fuseMax: fuse, range, type: type.name, cx, cy, dx: p.data.fx, dy: p.data.fy, slide: config.bombSlideTicks },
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
    data: { owner: p.id, rootOwner: p.data.killer || p.id, fuse: config.revengeFuseTicks, fuseMax: config.revengeFuseTicks, range: config.revengeRange, type: REVENGE_BOMB, cx, cy, dx: 0, dy: 0, slide: 0 },
  });
  bombs.set(i, b);
  p.data.revenge = 0;
  p.data.revengeSeq++;
}

/**
 * Spills the unplaced bombs of a player being knocked out: one on their own cell, the others next to it. A bomb
 * without open floor to fall on is lost. Call it before the knockout takes the range earned by knockouts away.
 */
function spillBombs(w: World, r: RoundData, p: Entity<PlayerData>, killer: string): void {
  const px = cellOf(p.x), py = cellOf(p.y);
  let left = p.data.bombs - liveBombs(w, p.id);
  if (left <= 0 || tileAt(r, px, py) === WATER) return; // the sea takes the bombs of the drowned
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
      data: { owner: p.id, rootOwner: killer, fuse: config.spillFuseTicks, fuseMax: config.spillFuseTicks, range, type: SPILL_BOMB, cx, cy, dx: 0, dy: 0, slide: 0 },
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

/** Records a finished (or extended) chain of n bombs on its owner. A running countdown goes on: only a knockout restarts it. */
function recordChain(d: PlayerData, n: number): void {
  d.chain = n;
  d.chainSeq++;
  if (d.chainIn === 0) d.chainIn = config.chainHalveTicks;
}

function clearChain(d: PlayerData): void {
  d.chain = 0;
  d.chainIn = 0;
  d.chainCx = -1;
  d.chainCy = -1;
}

/** Counts down to the halving of every player's chain, ghosts included. chainSeq stays: no chain was finished. */
function tickChains(w: World): void {
  for (const p of bodies<PlayerData>(w, "player")) {
    const d = p.data;
    if (d.chain > 0) {
      if (d.chainIn > 0) {
        if (--d.chainIn > 0) continue;
        d.chain = Math.floor(d.chain / 2);
      }
      if (d.chain > 0) d.chainIn = config.chainHalveTicks;
      else clearChain(d);
    } else d.chainIn = 0;
  }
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
  owner: string; // the chain's root owner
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
      if (bomber && bomber.kind === "player") recordChain(bomber.data, bomber.data.chain + 1);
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
 * off as its owner's own chain: credited to the blast's owner, it would overwrite that player's chain length.
 * The reactor has no fuse to burn down and no owner to fall back on: only a chain's blast sets it off.
 * A spilled bomb is the opposite: only its own fuse sets it off, and its blast extends its root owner's last chain.
 */
function explodeBombs(w: World, r: RoundData): void {
  const bombs = bombMap(w);
  const queue: Entity<BombData>[] = [];
  const going = new Set<string>();
  const first = new Set<string>(); // bombs set off by their own fuse: each starts a chain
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
    const chain = lit.find((e) => !e.data.revenge);
    const burning = reactor ? chain !== undefined : lit.length > 0;
    if (chain) b.data.rootOwner = chain.data.owner;
    if (b.data.fuse <= 0 && !burning && b.data.type !== REVENGE_BOMB) first.add(b.id);
    if (b.data.fuse <= 0 || burning) { queue.push(b); going.add(b.id); }
  }
  const broken = new Set<number>(); // blocks broken this tick still stop later arms
  const waves: Shockwave[] = [];
  for (let q = 0; q < queue.length; q++) {
    const b = queue[q];
    const revenge = b.data.type === REVENGE_BOMB;
    const spill = spilled.get(b.id);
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
        if (t !== ".") {
          if (blockOf(t)?.breakable !== false) { broken.add(i); breakBlock(w, r, x, y); }
          break;
        }
        const other = bombs.get(i);
        if (other) {
          if (!going.has(other.id) && other.data.type !== SPILL_BOMB) {
            if (spill) spilled.set(other.id, spill);
            other.data.rootOwner = b.data.rootOwner;
            going.add(other.id);
            queue.push(other);
          }
          break;
        }
      }
      // Never cut short: the shockwave goes one cell past the tip. A bomb without arms has none.
      if (b.data.range > 0 && k === reach) waves.push({ cx: b.data.cx + dx * k, cy: b.data.cy + dy * k, dx, dy, owner: b.data.rootOwner });
    }
    despawn(w, b.id);
    bombs.delete(idx(b.data.cx, b.data.cy));
    if (b.data.type === REACTOR_BOMB) r.reactorIn = config.reactorRespawnTicks;
    if (!revenge && b.data.type !== SPILL_BOMB) startExtraBomb(w, b.data.owner); // the bomb's own owner, also when someone else's chain set it off
    spawn<BlastData>(w, {
      kind: "blast",
      x: centre(b.data.cx), // not b.x / b.y: a gliding bomb is still short of its cell
      y: centre(b.data.cy),
      r: C / 2,
      data: { owner: b.data.rootOwner, ticksLeft: config.blastTicks, cx: b.data.cx, cy: b.data.cy, ...arms, ...(revenge ? { revenge } : {}), ...(b.data.type === SPILL_BOMB ? { spill: b.data.owner } : {}) },
    });
  }
  // Chain finished: record its size and first bomb's cell on each root owner (Map keeps insertion order: deterministic).
  // Bombs that spilled bombs set off count apart (`spill`): they extend a chain instead of replacing it.
  const chains = new Map<string, { n: number; cx: number; cy: number; fused: boolean; spill: number; sx: number; sy: number }>();
  for (const { id, data: b } of queue) {
    const spill = spilled.get(id);
    if (b.type === REVENGE_BOMB || spill === "own") continue;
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
    // Next to a spilled bomb, a bomb caught in an old blast starts no chain of its own: it extends the last one too.
    const replaces = c.spill === 0 || c.fused;
    if (replaces) {
      recordChain(d, c.n);
      d.chainCx = c.cx;
      d.chainCy = c.cy;
    }
    if (c.spill === 0) continue;
    recordChain(d, d.chain + c.spill + (replaces ? 0 : c.n));
    if (d.chainCx < 0) { d.chainCx = c.sx; d.chainCy = c.sy; }
  }
  // After the bookkeeping: a player shoved into the sea extends the chain just recorded.
  shovePlayers(w, r, bombs, waves);
}

function ageBlasts(w: World): void {
  for (const b of bodies<BlastData>(w, "blast")) if (--b.data.ticksLeft <= 0) despawn(w, b.id);
}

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
  d.range -= d.koRange;
  d.koRange = 0;
  d.killer = killer === p.id ? "" : killer;
  p.vx = 0;
  p.vy = 0;
  const k = killer !== p.id ? get<PlayerData>(w, killer) : undefined;
  if (k && k.kind === "player") {
    k.data.ko++;
    k.data.score++; // the length of the chain does not matter
    if (k.data.chain > 0) k.data.chainIn = config.chainHalveTicks;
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

// --- bots ------------------------------------------------------------------------------------------------

const BOT_CAUTION_TICKS = 20; // bots do not cross a bomb's line once its fuse is this short
const BOT_SETTLE_TICKS = 15; // bots do not bomb in their first second after a spawn
const BOT_PICKUP_CELLS = 8; // bots go for a speed pickup or shield up to this many steps away
const BOT_AWAY_TICKS = 45; // ... and do not walk back onto their spawn cell for 3 s
const BOT_MAX_KICKS = 3; // bots do not attack with a bomb kicked this often already: no endless dribbling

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
  // To a neighbour cell only push that way: the corner assist lines the bot up. Pushing sideways to the middle of its
  // cell as well would kick a bomb lying on that side, such as the one it just dropped.
  const cx = cellOf(me.x), cy = cellOf(me.y);
  if (idx(cx, cy) !== cell) {
    if (cell % COLS === cx) return { dx: 0, dy: Math.sign(ddy), action };
    if (Math.floor(cell / COLS) === cy) return { dx: Math.sign(ddx), dy: 0, action };
  }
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

/** The kicked bomb of a bot's plan and the cell it is expected to come to rest on. */
interface KickPlan {
  bomb: BombData;
  rest: number;
}

/**
 * Ticks until each cell burns or sinks, as far as bots can tell (Infinity = safe), with a planned kick already done.
 * A bomb in reach of an earlier one goes off along with it; that is the only way the reactor does.
 */
function blastTimes(w: World, r: RoundData, bombs: Map<number, Entity<BombData>>, plan?: KickPlan): Float64Array {
  const times = new Float64Array(COLS * ROWS).fill(Infinity);
  const ring = warnedRing(r);
  if (ring >= 0) for (let i = 0; i < times.length; i++) if (ringOf(i % COLS, Math.floor(i / COLS)) === ring) times[i] = r.sinkIn;
  for (const b of bodies<BlastData>(w, "blast")) for (const i of blastCells(b.data)) times[i] = 0;
  const left = [...bombs.values()].map(({ data: b }) => {
    const path = b === plan?.bomb ? [plan.rest] : bombPath(w, r, b, bombs);
    const fuse = b === plan?.bomb ? config.kickFuseTicks : b.type === REACTOR_BOMB ? Infinity : b.fuse;
    return { path, fuse, cross: pathCross(r, path, b.range), chains: b.type !== REVENGE_BOMB };
  });
  const lit = new Float64Array(COLS * ROWS).fill(Infinity); // when a blast sets off a bomb on the cell
  while (left.length) {
    let k = 0;
    const at = left.map((b) => Math.min(b.fuse, ...b.path.map((c) => lit[c])));
    for (let i = 1; i < at.length; i++) if (at[i] < at[k]) k = i;
    if (at[k] === Infinity) break;
    const [b] = left.splice(k, 1);
    for (const c of b.cross) {
      times[c] = Math.min(times[c], at[k]);
      if (b.chains) lit[c] = Math.min(lit[c], at[k]);
    }
  }
  return times;
}

/** Ticks a bot that starts walking in `wait` ticks needs to a safe cell, leaving every cell on the way before it burns (Infinity = no way). */
function escapeTicks(start: number, times: Float64Array, wait: number, perStep: number, open: (i: number) => boolean): number {
  if (times[start] === Infinity) return wait;
  if (times[start] <= wait + perStep) return Infinity;
  const { dist } = bfs(start, (i, d) => open(i) && times[i] > wait + (d + 1) * perStep);
  let best = Infinity;
  for (let i = 0; i < dist.length; i++) if (dist[i] > 0 && times[i] === Infinity) best = Math.min(best, wait + dist[i] * perStep);
  return best;
}

/**
 * A bot next to a bomb kicks it to save itself, when walking away takes clearly longer or is too late, or onto a rival
 * the bomb would miss from where it is. Either way only with a way to safety afterwards. Null = no kick.
 */
function botKick(w: World, r: RoundData, me: Entity<PlayerData>, bombs: Map<number, Entity<BombData>>, targets: Set<number>, walkable: (i: number) => boolean): Input | null {
  const cx = cellOf(me.x), cy = cellOf(me.y);
  const start = idx(cx, cy);
  const speed = speedOf(me.data), perStep = C / speed;
  const hits = (cell: number, range: number) => crossCells(r, cell % COLS, Math.floor(cell / COLS), range).filter((c) => targets.has(c)).length;
  let now: Float64Array | undefined;
  let living: Set<number> | undefined;
  let best: Input | null = null;
  let bestTicks = Infinity;
  for (const [dx, dy] of DIRS) {
    const b = bombs.get(idx(cx + dx, cy + dy))?.data;
    if (!b || !kickable(w, r, bombs, b, dx, dy)) continue;
    const short = toMiddle(me, dx, dy);
    if (short > 0 && (dx ? me.y !== centre(cy) : me.x !== centre(cx))) continue; // cannot walk straight at it from here
    const wait = Math.max(1, Math.ceil(short / speed)); // the kick happens on this tick from now
    if (b.slide > 0 && b.slide % perCell(b) < wait) continue; // it moves on (or stops) before that
    now ??= blastTimes(w, r, bombs);
    if (now[start] <= wait) continue;
    const taken = (living ??= livingCells(w));
    const path = slidePath(b.cx, b.cy, dx, dy, config.kickCells, (x, y) => tileAt(r, x, y) === "." && !bombs.has(idx(x, y)) && !taken.has(idx(x, y)));
    const rest = path[path.length - 1];
    const ticks = escapeTicks(start, blastTimes(w, r, bombs, { bomb: b, rest }), wait, perStep, (i) => walkable(i) && !path.includes(i));
    if (ticks >= bestTicks) continue;
    const saves = ticks + perStep < escapeTicks(start, now, 0, perStep, walkable);
    const way = bombPath(w, r, b, bombs);
    const attacks = (b.kickSeq ?? 0) < BOT_MAX_KICKS && hits(rest, b.range) > hits(way[way.length - 1], b.range);
    if (!saves && !attacks) continue;
    best = { dx, dy, action: false };
    bestTicks = ticks;
  }
  return best;
}

/** Bot: kick a bomb next to it if that helps, flee danger, bomb bricks and rivals when it can get away, otherwise walk to the next target. */
function botInput(w: World, id: string, n: number): Input {
  const idle: Input = { dx: 0, dy: 0, action: false };
  const me = get<PlayerData>(w, id);
  const re = get<RoundData>(w, ROUND_ID);
  if (!me || !re || re.data.phase !== "play") return idle;
  const r = re.data;
  if (me.data.dead) return me.data.revenge > 0 ? ghostBotInput(w, r, me) : idle;
  const bombs = bombMap(w);
  const danger = dangerCells(w, r);
  const burning = new Set<number>();
  for (const b of bodies<BlastData>(w, "blast")) for (const i of blastCells(b.data)) burning.add(i);
  const start = idx(cellOf(me.x), cellOf(me.y));
  // For 3 s after a spawn a bot does not go back to its spawn cell: it spreads out from the crowd.
  const away = w.tick - me.data.born < BOT_AWAY_TICKS && me.data.home !== start ? me.data.home : -1;
  const rivals = bodies<PlayerData>(w, "player").filter((p) => p.id !== id && !p.data.dead);
  const walkable = (i: number) => r.tiles[i] === "." && !bombs.has(i) && !burning.has(i) && i !== away;
  const sinking = warnedRing(r);
  const stays = (i: number) => ringOf(i % COLS, Math.floor(i / COLS)) !== sinking; // not about to sink
  const rivalCells = new Set<number>();
  const targets = new Set<number>();
  for (const p of rivals) {
    rivalCells.add(idx(cellOf(p.x), cellOf(p.y)));
    if (p.data.protect <= 0) targets.add(idx(cellOf(p.x), cellOf(p.y)));
  }

  const kick = botKick(w, r, me, bombs, targets, walkable);
  if (kick) return kick;

  if (danger.has(start)) {
    const safest = (dist: Int16Array): number => {
      let best = -1;
      for (let i = 0; i < dist.length; i++) if (dist[i] > 0 && !danger.has(i) && (best < 0 || dist[i] < dist[best])) best = i;
      return best;
    };
    // Keep out of the way of sliding bombs: they would close the path, or follow the bot. Only if need be go there.
    const ahead = new Set<number>();
    for (const b of bombs.values()) for (const i of bombPath(w, r, b.data, bombs)) ahead.add(i);
    let { dist, prev } = bfs(start, (i) => walkable(i) && !ahead.has(i));
    let best = safest(dist);
    if (best < 0) {
      ({ dist, prev } = bfs(start, walkable));
      best = safest(dist);
    }
    // No safe cell in reach: get as far away as possible and hope.
    if (best < 0) for (let i = 0; i < dist.length; i++) if (dist[i] > 0 && (best < 0 || dist[i] > dist[best])) best = i;
    return best < 0 ? steer(me, start, false) : steer(me, firstStep(prev, start, best), false);
  }

  const steps = stepsLeft(config.bombSlideTicks, r.fuse, config.bombSlideTicksPerCell);
  const range = me.data.range + pressureRange(r.level); // reach of a bomb dropped now
  // Cells the bot can walk before that bomb goes off (it only has to cross the last cell's edge), at most 4.
  const run = Math.min(4, Math.floor((r.fuse * speedOf(me.data)) / C + 0.5));
  const open = (x: number, y: number) => tileAt(r, x, y) === "." && !bombs.has(idx(x, y));
  const reactor = get<BombData>(w, REACTOR_ID)?.data;
  const reactorCell = idx(REACTOR_CX, REACTOR_CY);
  const reactorCross = reactor ? crossCells(r, reactor.cx, reactor.cy, reactor.range) : []; // empty while none stands
  const reactorHits = reactorCross.some((c) => targets.has(c));

  /** A bomb dropped on cell i facing (dx, dy) hits a brick or rival from where it ends up, itself or through the reactor. */
  const worth = (i: number, dx: number, dy: number): boolean => {
    const path = slidePath(i % COLS, Math.floor(i / COLS), dx, dy, steps, (x, y) => open(x, y) && !rivalCells.has(idx(x, y)));
    const end = path[path.length - 1];
    const cx = end % COLS, cy = Math.floor(end / COLS);
    for (const [ex, ey] of DIRS) { const t = tileAt(r, cx + ex, cy + ey); if (burnable(t) && t !== ".") return true; }
    return crossCells(r, cx, cy, range).some((c) => targets.has(c) || (reactorHits && c === reactorCell));
  };

  /** After that drop a safe cell lies within `run` steps, wherever the bomb stops and without walking after it. */
  const escapes = (i: number, dx: number, dy: number): boolean => {
    const path = slidePath(i % COLS, Math.floor(i / COLS), dx, dy, steps, open);
    const after = pathCross(r, path, range);
    if (after.has(reactorCell)) for (const c of reactorCross) after.add(c); // it goes off along with the bomb
    const { dist } = bfs(i, (c) => walkable(c) && !path.includes(c));
    for (let c = 0; c < dist.length; c++) if (dist[c] > 0 && dist[c] <= run && !danger.has(c) && !after.has(c)) return true;
    return false;
  };

  /**
   * The direction to face for a good bomb on cell i: something to hit and a way out. The bot's own facing comes
   * first, so the bomb slides if that does the job; else it turns to a closed cell next to it, where the bomb stays.
   */
  const aim = (i: number, fx: number, fy: number): readonly [number, number] | null => {
    if (danger.has(i)) return null;
    if (worth(i, fx, fy) && escapes(i, fx, fy)) return [fx, fy];
    const closed = DIRS.find(([dx, dy]) => tileAt(r, (i % COLS) + dx, Math.floor(i / COLS) + dy) !== ".");
    return closed && worth(i, closed[0], closed[1]) && escapes(i, closed[0], closed[1]) ? [closed[0], closed[1]] : null;
  };

  // Fresh spawn: first step off the spawn cell to a fixed open neighbour, so a crowd that spawns
  // together spreads out (and visibly starts moving) before anyone bombs.
  if (me.data.protect > config.protectTicks - BOT_SETTLE_TICKS && me.data.home >= 0) {
    const hx = me.data.home % COLS, hy = Math.floor(me.data.home / COLS);
    const open: number[] = [];
    for (const [dx, dy] of DIRS) {
      const i = idx(hx + dx, hy + dy);
      if (walkable(i) && stays(i)) open.push(i);
    }
    if (open.length) return steer(me, open[hash(n, me.data.home, r.round) % open.length], false);
  }
  // A speed pickup, or a shield while the bot has none, close by comes before bombing. The path keeps off every bomb's line: on one the bot would turn
  // back to flee and never arrive.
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
  const facing = armed ? aim(start, me.data.fx, me.data.fy) : null;
  if (facing) {
    const settling = me.data.protect > config.protectTicks - BOT_SETTLE_TICKS;
    if (!settling && (w.tick + n * 5) % 7 === 0 && !me.data.held) {
      // Turning to a closed cell does not move the bot; facing the right way already, it just drops the bomb.
      const turn = facing[0] !== me.data.fx || facing[1] !== me.data.fy;
      return { dx: turn ? facing[0] : 0, dy: turn ? facing[1] : 0, action: true };
    }
    return steer(me, start, false); // wait here for the turn
  }

  // Walk through lines of bombs that are still far from going off; stop only on safe cells. Never step onto a
  // ring about to sink: the bot would turn back to flee, over and over.
  const soon = new Set(burning);
  for (const b of bombs.values()) {
    if (b.data.fuse <= BOT_CAUTION_TICKS) for (const i of pathCross(r, bombPath(w, r, b.data, bombs), b.data.range)) soon.add(i);
  }
  const { dist, prev } = bfs(start, (i) => walkable(i) && !soon.has(i) && stays(i));
  const slot = Math.floor((w.tick + n * 11) / 30);
  let best = -1;
  if (armed) {
    // Nearest first (ties broken by a fixed per-bot order), so every step brings the bot closer and it
    // never ping-pongs. The escape check is costly: only the nearest few candidates get it.
    const cands: Array<[number, number, number]> = [];
    for (let i = 0; i < dist.length; i++) {
      if (dist[i] <= 0 || danger.has(i)) continue;
      cands.push([dist[i], hash(n, i, r.round), i]);
    }
    cands.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
    // The bot will face the way it walks onto the cell.
    const from = (i: number) => [(i % COLS) - (prev[i] % COLS), Math.floor(i / COLS) - Math.floor(prev[i] / COLS)] as const;
    let checks = 0;
    for (const [, , i] of cands) {
      const [dx, dy] = from(i);
      if (!worth(i, dx, dy) && !worth(i, 0, 0)) continue; // neither sliding nor staying
      if (aim(i, dx, dy)) { best = i; break; }
      if (++checks >= 8) break;
    }
  }
  if (best < 0) {
    // Nothing worth bombing in reach: wander to some reachable cell. The own cell counts too, so the
    // list (and the pick) stays the same while the bot walks: no ping-pong.
    const reach: number[] = [];
    for (let i = 0; i < dist.length; i++) if (dist[i] >= 0 && !danger.has(i)) reach.push(i);
    if (!reach.length) return steer(me, start, false);
    best = reach[hash(n, slot, r.round) % reach.length];
  }
  return steer(me, best === start ? start : firstStep(prev, start, best), false);
}

// --- rules -----------------------------------------------------------------------------------------------

export function newPlayerData(): PlayerData {
  return { ko: 0, deaths: 0, dead: false, respawn: 0, protect: 0, range: config.blastRange, koRange: 0, bombs: config.bombsPerPlayer, extraIn: 0, bomb: BOMB_TYPES[0].name, held: false, killer: "", home: -1, born: 0, chain: 0, chainIn: 0, chainCx: -1, chainCy: -1, chainSeq: 0, lead: false, bountySeq: 0, score: 0, boost: 0, shield: false, shieldSeq: 0, drowned: false, shoved: 0, revenge: 0, revengeSeq: 0, fx: 0, fy: 1 };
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
    // Before explodeBombs: a countdown set by a blast this tick first counts down next tick, so the player
    // holds the extra bomb exactly extraBombTicks ticks after the blast.
    tickExtraBombs(w);
    // Likewise: a chain is halved exactly chainHalveTicks ticks after the knockout, and a knockout in that tick starts anew.
    tickChains(w);
    // Before explodeBombs too: a new reactor stands exactly reactorRespawnTicks ticks after the old one blew up.
    tickReactor(w, r);
    explodeBombs(w, r);
    // After explodeBombs, so a bomb that blasts this tick stays put and one that slides into a burning blast goes off
    // next tick; before the players move, so a fresh bomb leaves its placer's cell first and never slides onto them.
    slideBombs(w, r);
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
      if (movePlayer(r, bombs, p, inp)) kickBomb(w, r, bombs, p);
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
    tickSpeedPickup(w, r);
    if (--r.ticksLeft <= 0) endRound(w, re);
    else tickPressure(w, r); // last: bombs dropped this tick are cut too, and the client sees matching counters
  },
};
