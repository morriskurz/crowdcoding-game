// Agent-editable rules. Pure functions only. See guard script for banned APIs.
// Game: multiplayer grid bomber. Walk the grid, drop a bomb (action), blow up bricks and rivals.
// A bomb burns for 3 s, then blasts a cross that stops at pillars and breaks the first brick it meets.
// Bombs caught in a blast go off in the same tick (chain reaction); every knockout in a chain is
// credited to the player whose bomb started it. Knocked-out players wait 3 s as ghosts, then respawn
// with 2 s of protection. A round lasts 180 s, then 5 s of results and a fresh arena.
// A speed pickup appears on a timer on a random free cell: 30% faster for 6 s.
// A player starts with one bomb; 20 s after a bomb of theirs blasts they hold a second one until the round ends
// (a knockout neither takes it away nor stops the countdown).
// The island shrinks: every 25 s the outermost ring of land sinks into the sea for the rest of the round (at
// most 3 rings) and drowns everyone on it, protected or not. For the last 3 s before that the ring is a warning.
// Shockwave: a blast arm that reaches its full range over open floor shoves a player standing just beyond its tip
// one cell further away. Shoved into the sea they drown: a knockout for the chain's owner, whose chain grows by 1.
// Chain leader: the player with the longest chain (at least 1; a tie never steals the lead). Whoever knocks the
// leader out gets 5 flat points and doubled knockout points for 10 s. Any knockout costs the leader their chain,
// and so the lead. Every 45 s as leader without a knockout is worth 2 points.
// Chain torch: a chain leaves a torch on the cell of its first bomb for 6 s (at most 3 lie on the field at once).
// Whoever grabs it holds the maximum of bombs at once and carries the lit torch, also through a knockout.
// Nobody can take a torch while a blast burns on its cell. The holder's next knockout of a rival uses the torch up:
// its points count double (not the leader bounty), then the holder's chain length doubles (a chain of 0 becomes 1).
// Revenge bomb: a ghost drifts over everything and may drop one bomb on a free floor cell (a fresh press). It burns
// only its own cell, and its knockouts go to the rival who knocked the ghost out. It is no part of any chain: no
// chain length, torch, extra bomb or shockwave comes from it, and it does not use up a bomb of the ghost's.
// Bots do it too: their ghosts chase the nearest rival and bomb one who stands still or cannot get out in time.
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
  bonus: number; // percent extra per knockout from the last chain (0..100)
  score: number; // weighted knockout points this round (decides the winner)
  deaths: number; // times knocked out this round
  dead: boolean; // ghost waiting to respawn
  respawn: number; // ticks until respawn while dead
  protect: number; // ticks of spawn protection left (blasts do not hurt)
  range: number; // blast arm length in cells
  bombs: number; // bombs held: live bombs allowed at once
  extraIn: number; // ticks until the extra bomb is earned (0 = no countdown running)
  bomb: string; // bomb type name (BOMB_TYPES)
  held: boolean; // action held last tick (a bomb needs a fresh press)
  killer: string; // who knocked this player out last ("" = nobody / self)
  home: number; // cell index of the last (re)spawn
  born: number; // tick of the last (re)spawn
  chain: number; // bomb count of the last chain this player started
  crown: number; // ticks of gold crown left (0 = none)
  mult: number; // ticks of chain score multiplier left (0 = none)
  chainSeq: number; // increments each time a chain this player started finishes (client popup trigger)
  lead: boolean; // the current chain leader (at most one player)
  leadTicks: number; // ticks as leader since taking the lead or since the last un-hit bonus (0 = not leading)
  hunt: number; // ticks of the leader-hunt score multiplier left (0 = none)
  bountySeq: number; // increments each time this player collects the leader bounty (client popup trigger)
  unhitSeq: number; // increments each time this player earns the un-hit bonus (client popup trigger)
  boost: number; // ticks of speed boost left (0 = none)
  drowned: boolean; // the last knockout was the sea (sinking ring or shove), not a blast (cleared on respawn)
  torch: boolean; // carries a lit chain torch (a knockout does not take it away)
  torchSeq: number; // increments each time this player grabs a torch (client popup trigger)
  torchKoSeq: number; // increments each time a knockout by this player uses up the lit torch (client popup trigger)
  shoved: number; // ticks left of the push effect after a shockwave moved this player (0 = none)
  revenge: number; // ticks left in which this ghost may place its revenge bomb (0 = none or used)
  revengeSeq: number; // increments each time this player places a revenge bomb (client popup trigger)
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

/** Left by a bomb chain on its first bomb's cell. Not in PICKUP_TYPES, so bricks never drop it. */
export const TORCH_PICKUP = "torch";

export const BOMB_TYPES: BombType[] = [{ name: "normal", weight: 1, fuse: config.fuseTicks, rangeBonus: 0 }];

/** Dropped by a ghost. Not in BOMB_TYPES, so no living player ever holds it. */
export const REVENGE_BOMB = "revenge";

// --- entity data ---------------------------------------------------------------------------------------

export interface BombData {
  owner: string;
  rootOwner: string; // owner of the bomb that started the chain this bomb goes off in
  fuse: number; // ticks left
  fuseMax: number;
  range: number;
  type: string;
  cx: number;
  cy: number;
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
}

export interface PickupData {
  type: string;
  cx: number;
  cy: number;
  ttl: number; // ticks left before the pickup goes out (0 = stays forever)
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
}

export const ROUND_ID = "round";
/** Ticks PlayerData.shoved starts at when a shockwave moves a player. */
export const SHOVE_TICKS = 6;
/** Tile char of sunk land: nobody walks or spawns there, and blasts stop at it like at a wall. */
export const WATER = "~";
const COLS = config.cols;
const ROWS = config.rows;
const C = config.cell;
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

/** The four corners stay free so the arena always has open ground. */
const spawnZone = (cx: number, cy: number) => (cx <= 2 || cx >= COLS - 3) && (cy <= 2 || cy >= ROWS - 3);

/** A fresh arena from the world's seeded RNG: border walls, pillars on even cells, random blocks. */
export function buildTiles(w: World): string {
  let out = "";
  for (let cy = 0; cy < ROWS; cy++) {
    for (let cx = 0; cx < COLS; cx++) {
      if (isWall(cx, cy)) out += "#";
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

/** Every cell that burns now, will burn when a live bomb goes off, or is about to sink. */
export function dangerCells(w: World, r: RoundData): Set<number> {
  const out = new Set<number>();
  for (const b of bodies<BombData>(w, "bomb")) for (const i of crossCells(r, b.data.cx, b.data.cy, b.data.range)) out.add(i);
  for (const b of bodies<BlastData>(w, "blast")) for (const i of blastCells(b.data)) out.add(i);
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
      data: { phase: "play", ticksLeft: config.roundSeconds * config.tickHz, round: 1, winner: "", cols: COLS, rows: ROWS, tiles: buildTiles(w), speedIn: config.speedPickupFirstTicks, sunk: 0, sinkIn: config.sinkEveryTicks },
    });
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
  spawn<PickupData>(w, { kind: "pickup", x: centre(cx), y: centre(cy), r: C * 0.3, data: { type: SPEED_PICKUP, cx, cy, ttl: 0 } });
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
  r.data.ticksLeft = config.roundSeconds * config.tickHz;
  r.data.winner = "";
  r.data.speedIn = config.speedPickupFirstTicks;
  r.data.sunk = 0;
  r.data.sinkIn = config.sinkEveryTicks;
  r.data.round++;
  for (const p of bodies<PlayerData>(w, "player")) {
    const d = p.data;
    d.ko = 0;
    d.bonus = 0;
    d.score = 0;
    d.deaths = 0;
    d.range = config.blastRange;
    d.bombs = config.bombsPerPlayer;
    d.extraIn = 0;
    d.bomb = BOMB_TYPES[0].name;
    d.killer = "";
    d.chain = 0;
    d.crown = 0;
    d.mult = 0;
    d.lead = false;
    d.leadTicks = 0;
    d.hunt = 0;
    d.boost = 0;
    d.torch = false;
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

function movePlayer(r: RoundData, bombs: Map<number, Entity<BombData>>, p: Entity<PlayerData>, inp: Input | undefined): void {
  const x0 = p.x, y0 = p.y;
  const dx = inp?.dx ?? 0, dy = inp?.dy ?? 0;
  const sx = Math.abs(dx) > config.stickDeadZone ? Math.sign(dx) : 0;
  const sy = Math.abs(dy) > config.stickDeadZone ? Math.sign(dy) : 0;
  if (sx || sy) {
    const speed = speedOf(p.data);
    const horizontalFirst = sx !== 0 && (sy === 0 || Math.abs(dx) >= Math.abs(dy));
    const moved = horizontalFirst ? slide(r, bombs, p, true, sx, speed) : slide(r, bombs, p, false, sy, speed);
    // Pushing diagonally into a wall: take the other axis (turning corners feels natural).
    if (moved === 0 && sx && sy) {
      if (horizontalFirst) slide(r, bombs, p, false, sy, speed);
      else slide(r, bombs, p, true, sx, speed);
    }
  }
  p.vx = p.x - x0;
  p.vy = p.y - y0;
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

/** Live bombs that count toward the owner's limit: a revenge bomb does not. */
function liveBombs(w: World, owner: string): number {
  let n = 0;
  for (const b of bodies<BombData>(w, "bomb")) if (b.data.owner === owner && b.data.type !== REVENGE_BOMB) n++;
  return n;
}

function dropBomb(w: World, bombs: Map<number, Entity<BombData>>, p: Entity<PlayerData>): void {
  const cx = cellOf(p.x), cy = cellOf(p.y);
  const i = idx(cx, cy);
  if (bombs.has(i) || liveBombs(w, p.id) >= p.data.bombs) return;
  const type = BOMB_TYPES.find((t) => t.name === p.data.bomb) ?? BOMB_TYPES[0];
  const b = spawn<BombData>(w, {
    kind: "bomb",
    x: centre(cx),
    y: centre(cy),
    r: C * 0.38,
    data: { owner: p.id, rootOwner: p.id, fuse: type.fuse, fuseMax: type.fuse, range: p.data.range + type.rangeBonus, type: type.name, cx, cy },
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

function breakBlock(w: World, r: RoundData, cx: number, cy: number): void {
  setTile(r, idx(cx, cy), ".");
  if (PICKUP_TYPES.length && random(w) < config.pickupChance) {
    const t = pickWeighted(w, PICKUP_TYPES);
    spawn<PickupData>(w, { kind: "pickup", x: centre(cx), y: centre(cy), r: C * 0.3, data: { type: t.name, cx, cy, ttl: 0 } });
  }
}

/** Leaves a torch on the cell of a chain's first bomb, unless one lies there or torchMax lie on the field. */
function dropTorch(w: World, cx: number, cy: number): void {
  const torches = bodies<PickupData>(w, "pickup").filter((k) => k.data.type === TORCH_PICKUP);
  if (torches.length >= config.torchMax || torches.some((k) => k.data.cx === cx && k.data.cy === cy)) return;
  spawn<PickupData>(w, { kind: "pickup", x: centre(cx), y: centre(cy), r: C * 0.3, data: { type: TORCH_PICKUP, cx, cy, ttl: config.torchTicks } });
}

/** Counts down every pickup with a lifetime and removes it at 0. */
function agePickups(w: World): void {
  for (const k of bodies<PickupData>(w, "pickup")) if (k.data.ttl > 0 && --k.data.ttl === 0) despawn(w, k.id);
}

/** Records a finished (or extended) chain of n bombs on its owner, with the bonus and multiplier it earns. */
function recordChain(d: PlayerData, n: number): void {
  d.chain = n;
  d.bonus = Math.min(100, Math.max(0, n - 3) * 10);
  d.chainSeq++;
  d.mult = n >= config.chainMultMinChain ? config.chainMultTicks : 0;
}

/**
 * The longest chain (at least 1 bomb) wears the crown. A player who just finished a chain (`owners`) that
 * matches the max takes it from the holder; a shorter chain never steals it.
 */
function awardCrown(w: World, owners: Iterable<string>): void {
  const all = bodies<PlayerData>(w, "player");
  let max = 1;
  for (const p of all) if (p.data.chain > max) max = p.data.chain;
  for (const owner of owners) {
    const leader = get<PlayerData>(w, owner);
    if (!leader || leader.kind !== "player" || leader.data.chain !== max) continue;
    for (const p of all) p.data.crown = p === leader ? config.crownTicks : 0;
    return;
  }
}

/**
 * Hands the lead to the longest chain (at least 1 bomb). The holder keeps it on a tie; otherwise the first
 * player with the max gets it. Then counts the leader's time and pays the un-hit bonus.
 */
function tickLeader(w: World): void {
  const all = bodies<PlayerData>(w, "player");
  let max = 0;
  for (const p of all) if (p.data.chain > max) max = p.data.chain;
  const leader = max < 1 ? undefined : all.find((p) => p.data.lead && p.data.chain === max) ?? all.find((p) => p.data.chain === max);
  for (const p of all) {
    if (p.data.lead === (p === leader)) continue;
    p.data.lead = p === leader;
    p.data.leadTicks = 0;
  }
  if (!leader || ++leader.data.leadTicks < config.leaderUnhitTicks) return;
  leader.data.leadTicks = 0;
  leader.data.score += config.leaderUnhitPoints;
  leader.data.unhitSeq++;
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
      // A lit torch doubles the bomber's chain in here first, then the drowning adds 1: chain n becomes 2n + 1.
      knockOut(w, p, s.owner);
      p.data.drowned = true;
      const bomber = s.owner !== p.id ? get<PlayerData>(w, s.owner) : undefined;
      if (bomber && bomber.kind === "player") {
        recordChain(bomber.data, bomber.data.chain + 1);
        awardCrown(w, [bomber.id]);
      }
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
 */
function explodeBombs(w: World, r: RoundData): void {
  const bombs = bombMap(w);
  const queue: Entity<BombData>[] = [];
  const going = new Set<string>();
  const first = new Set<string>(); // bombs set off by their own fuse: each starts a chain
  for (const b of bodies<BombData>(w, "bomb")) {
    b.data.fuse--;
    const lit = bodies<BlastData>(w, "blast").filter((e) => blastCovers(e.data, b.data.cx, b.data.cy));
    const burning = lit.length > 0;
    const chain = lit.find((e) => !e.data.revenge);
    if (chain) b.data.rootOwner = chain.data.owner;
    if (b.data.fuse <= 0 && !burning && b.data.type !== REVENGE_BOMB) first.add(b.id);
    if (b.data.fuse <= 0 || burning) { queue.push(b); going.add(b.id); }
  }
  const broken = new Set<number>(); // blocks broken this tick still stop later arms
  const waves: Shockwave[] = [];
  for (let q = 0; q < queue.length; q++) {
    const b = queue[q];
    const revenge = b.data.type === REVENGE_BOMB;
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
          if (!going.has(other.id)) {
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
    if (first.has(b.id)) dropTorch(w, b.data.cx, b.data.cy);
    if (!revenge) startExtraBomb(w, b.data.owner); // the bomb's own owner, also when someone else's chain set it off
    spawn<BlastData>(w, {
      kind: "blast",
      x: b.x,
      y: b.y,
      r: C / 2,
      data: { owner: b.data.rootOwner, ticksLeft: config.blastTicks, cx: b.data.cx, cy: b.data.cy, ...arms, ...(revenge ? { revenge } : {}) },
    });
  }
  // Chain finished: record its size on each root owner (Map keeps insertion order: deterministic).
  const sizes = new Map<string, number>();
  for (const b of queue) {
    if (b.data.type !== REVENGE_BOMB) sizes.set(b.data.rootOwner, (sizes.get(b.data.rootOwner) ?? 0) + 1);
  }
  for (const [owner, n] of sizes) {
    const p = get<PlayerData>(w, owner);
    if (p && p.kind === "player") recordChain(p.data, n);
  }
  awardCrown(w, sizes.keys());
  // After the bookkeeping: a player shoved into the sea extends the chain just recorded.
  shovePlayers(w, r, bombs, waves);
}

function ageBlasts(w: World): void {
  for (const b of bodies<BlastData>(w, "blast")) if (--b.data.ticksLeft <= 0) despawn(w, b.id);
}

function knockOut(w: World, p: Entity<PlayerData>, killer: string): void {
  const d = p.data;
  d.dead = true;
  d.drowned = false;
  d.respawn = config.respawnTicks;
  d.revenge = config.revengeWindowTicks;
  d.protect = 0;
  d.deaths++;
  // d.held stays: a button held through the knockout must not waste the revenge bomb on the death cell.
  d.boost = 0;
  d.shoved = 0;
  d.killer = killer === p.id ? "" : killer;
  p.vx = 0;
  p.vy = 0;
  const k = killer !== p.id ? get<PlayerData>(w, killer) : undefined;
  const torch = k !== undefined && k.kind === "player" && k.data.torch;
  if (k && k.kind === "player") {
    k.data.ko++;
    k.data.score += (torch ? config.torchKoFactor : 1) * (1 + k.data.bonus / 100) * (k.data.mult > 0 ? config.chainMultFactor : 1) * (k.data.hunt > 0 ? config.leaderHuntFactor : 1);
    // After the line above: a fresh hunt does not double the knockout that started it.
    if (d.lead) {
      k.data.score += config.leaderBountyPoints;
      k.data.hunt = config.leaderHuntTicks;
      k.data.bountySeq++;
    }
  }
  if (d.lead) {
    d.chain = 0;
    d.bonus = 0;
    d.lead = false;
    d.leadTicks = 0;
  }
  // Last: the points above use the old chain, and the crown must not count a chain the victim just lost.
  if (k && torch) {
    k.data.torch = false;
    k.data.torchKoSeq++;
    recordChain(k.data, Math.max(1, k.data.chain * config.torchChainFactor));
    awardCrown(w, [k.id]);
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
    knockOut(w, p, p.id); // nobody scores
    p.data.drowned = true;
  }
}

// --- bots ------------------------------------------------------------------------------------------------

const BOT_CAUTION_TICKS = 20; // bots do not cross a bomb's line once its fuse is this short
const BOT_SETTLE_TICKS = 15; // bots do not bomb in their first second after a spawn
const BOT_PICKUP_CELLS = 8; // bots go for a speed pickup or torch this many steps away
const BOT_AWAY_TICKS = 45; // ... and do not walk back onto their spawn cell for 3 s

function hash(...n: number[]): number {
  let h = 2166136261;
  for (const v of n) h = Math.imul(h ^ (v | 0), 16777619) >>> 0;
  return h;
}

/** Breadth-first search over cells; returns distances (-1 = unreachable) and the previous cell on the path. */
function bfs(start: number, open: (i: number) => boolean): { dist: Int16Array; prev: Int16Array } {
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
      if (dist[n] >= 0 || !open(n)) continue;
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

const BOT_LAST_CHANCE_TICKS = 10; // a ghost bot with this little of its window left settles for a poor spot
const BOT_KILLER_DETOUR = 1.5 * C; // px a ghost bot goes further for a rival other than its killer (who scores nothing)

/** Whether a player cannot walk off their cell before a revenge bomb placed there now goes off. */
function trapped(w: World, r: RoundData, bombs: Map<number, Entity<BombData>>, p: Entity<PlayerData>): boolean {
  const cx = cellOf(p.x), cy = cellOf(p.y);
  const offX = p.x - centre(cx), offY = p.y - centre(cy);
  const speed = speedOf(p.data);
  for (const [dx, dy] of DIRS) {
    const x = cx + dx, y = cy + dy, i = idx(x, y);
    if (tileAt(r, x, y) !== "." || bombs.has(i)) continue;
    // Line up with the exit, then walk to the cell's edge.
    const walk = Math.ceil((dx ? Math.abs(offY) + C / 2 - dx * offX : Math.abs(offX) + C / 2 - dy * offY) / speed);
    let from = Infinity, until = 0; // ticks from now between which the exit burns
    for (const b of bodies<BlastData>(w, "blast")) {
      if (blastCovers(b.data, x, y)) { from = 0; until = Math.max(until, b.data.ticksLeft); }
    }
    for (const b of bombs.values()) {
      if (!crossCells(r, b.data.cx, b.data.cy, b.data.range).includes(i)) continue;
      from = Math.min(from, b.data.fuse);
      until = Math.max(until, b.data.fuse + config.blastTicks);
    }
    const before = walk + Math.ceil(C / speed) <= from; // through the exit before it burns
    if (walk < config.revengeFuseTicks && (before || until + walk < config.revengeFuseTicks)) return false;
  }
  return true;
}

/** A ghost bot: chase the nearest rival and drop the revenge bomb on them; without a rival drift to the middle. */
function ghostBotInput(w: World, r: RoundData, me: Entity<PlayerData>): Input {
  const toward = (x: number, y: number, action: boolean): Input => {
    const axis = (d: number) => (Math.abs(d) > config.ghostSpeed / 2 ? Math.sign(d) : 0); // no jitter around the goal
    return { dx: axis(x - me.x), dy: axis(y - me.y), action };
  };
  let target: Entity<PlayerData> | undefined;
  let best = Infinity;
  for (const p of bodies<PlayerData>(w, "player")) {
    if (p.id === me.id || p.data.dead || p.data.protect > 0) continue;
    const d = Math.hypot(p.x - me.x, p.y - me.y) + (p.id === me.data.killer ? BOT_KILLER_DETOUR : 0);
    if (d < best) { best = d; target = p; }
  }
  if (!target) return toward(ARENA.w / 2, ARENA.h / 2, false);
  const bombs = bombMap(w);
  // The bomb lands where the ghost is after this tick's move.
  const go = toward(target.x, target.y, false);
  const cx = cellOf(me.x + go.dx * config.ghostSpeed), cy = cellOf(me.y + go.dy * config.ghostSpeed);
  if (me.data.held || tileAt(r, cx, cy) !== "." || bombs.has(idx(cx, cy))) return go;
  const away = Math.abs(cellOf(target.x) - cx) + Math.abs(cellOf(target.y) - cy);
  const still = target.vx === 0 && target.vy === 0;
  const drop = away === 0 ? still || me.data.revenge <= BOT_LAST_CHANCE_TICKS || trapped(w, r, bombs, target) : away === 1 && me.data.revenge <= BOT_LAST_CHANCE_TICKS;
  return { ...go, action: drop };
}

/** Bot: flee danger, bomb bricks and rivals when it can get away, otherwise walk to the next target. */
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
  const walkable = (i: number) => r.tiles[i] === "." && !bombs.has(i) && !burning.has(i) && i !== away;
  const sinking = warnedRing(r);
  const stays = (i: number) => ringOf(i % COLS, Math.floor(i / COLS)) !== sinking; // not about to sink

  if (danger.has(start)) {
    const { dist, prev } = bfs(start, walkable);
    let best = -1;
    for (let i = 0; i < dist.length; i++) if (dist[i] > 0 && !danger.has(i) && (best < 0 || dist[i] < dist[best])) best = i;
    // No safe cell in reach: get as far away as possible and hope.
    if (best < 0) for (let i = 0; i < dist.length; i++) if (dist[i] > 0 && (best < 0 || dist[i] > dist[best])) best = i;
    return best < 0 ? steer(me, start, false) : steer(me, firstStep(prev, start, best), false);
  }

  const rivals = bodies<PlayerData>(w, "player").filter((p) => p.id !== id && !p.data.dead);
  const worth = (i: number): boolean => {
    const cx = i % COLS, cy = Math.floor(i / COLS);
    for (const [dx, dy] of DIRS) { const t = tileAt(r, cx + dx, cy + dy); if (burnable(t) && t !== ".") return true; }
    const hit = new Set(crossCells(r, cx, cy, me.data.range));
    return rivals.some((p) => p.data.protect <= 0 && hit.has(idx(cellOf(p.x), cellOf(p.y))));
  };

  // A good spot with a way out: wait here for the bot's turn to bomb. Fresh spawns hold off for a second
  // and bots take turns (each on its own tick of 7), so neighbours never wall each other in at once.
  /** A cell to bomb from: something to hit and a safe cell within 4 steps of it. */
  const spot = (i: number): boolean => {
    if (danger.has(i) || !worth(i)) return false;
    const after = new Set(danger);
    for (const c of crossCells(r, i % COLS, Math.floor(i / COLS), me.data.range)) after.add(c);
    const { dist } = bfs(i, walkable);
    for (let c = 0; c < dist.length; c++) if (dist[c] > 0 && dist[c] <= 4 && !after.has(c)) return true;
    return false;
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
  // A speed pickup or torch close by comes before bombing. The path keeps off every bomb's line: on one the bot
  // would turn back to flee and never arrive. So a torch on a burning cell is no goal until the blast is over.
  // A torch must also still lie there when the bot arrives, and a bot with a lit torch wants no other.
  const wanted = bodies<PickupData>(w, "pickup").filter((k) => k.data.type === SPEED_PICKUP || (k.data.type === TORCH_PICKUP && !me.data.torch));
  if (wanted.length) {
    const { dist, prev } = bfs(start, (i) => walkable(i) && !danger.has(i));
    let goal = -1;
    for (const k of wanted) {
      const i = idx(k.data.cx, k.data.cy);
      if (dist[i] <= 0 || dist[i] > BOT_PICKUP_CELLS || (goal >= 0 && dist[i] >= dist[goal])) continue;
      if (k.data.ttl > 0 && (dist[i] * C) / speedOf(me.data) >= k.data.ttl) continue;
      goal = i;
    }
    if (goal >= 0) return steer(me, firstStep(prev, start, goal), false);
  }
  const armed = liveBombs(w, id) < me.data.bombs;
  if (armed && spot(start)) {
    const settling = me.data.protect > config.protectTicks - BOT_SETTLE_TICKS;
    if (!settling && (w.tick + n * 5) % 7 === 0 && !me.data.held) return { dx: 0, dy: 0, action: true };
    return steer(me, start, false); // wait here for the turn
  }

  // Walk through lines of bombs that are still far from going off; stop only on safe cells. Never step onto a
  // ring about to sink: the bot would turn back to flee, over and over.
  const soon = new Set(burning);
  for (const b of bodies<BombData>(w, "bomb")) {
    if (b.data.fuse <= BOT_CAUTION_TICKS) for (const i of crossCells(r, b.data.cx, b.data.cy, b.data.range)) soon.add(i);
  }
  const { dist, prev } = bfs(start, (i) => walkable(i) && !soon.has(i) && stays(i));
  const slot = Math.floor((w.tick + n * 11) / 30);
  let best = -1;
  if (armed) {
    // Nearest first (ties broken by a fixed per-bot order), so every step brings the bot closer and it
    // never ping-pongs. The escape check is costly: only the nearest few candidates get it.
    const cands: Array<[number, number, number]> = [];
    for (let i = 0; i < dist.length; i++) {
      if (dist[i] <= 0 || danger.has(i) || !worth(i)) continue;
      cands.push([dist[i], hash(n, i, r.round), i]);
    }
    cands.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
    for (let k = 0; k < cands.length && k < 8 && best < 0; k++) if (spot(cands[k][2])) best = cands[k][2];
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
  return { ko: 0, deaths: 0, dead: false, respawn: 0, protect: 0, range: config.blastRange, bombs: config.bombsPerPlayer, extraIn: 0, bomb: BOMB_TYPES[0].name, held: false, killer: "", home: -1, born: 0, chain: 0, crown: 0, mult: 0, chainSeq: 0, lead: false, leadTicks: 0, hunt: 0, bountySeq: 0, unhitSeq: 0, bonus: 0, score: 0, boost: 0, drowned: false, shoved: 0, torch: false, torchSeq: 0, torchKoSeq: 0, revenge: 0, revengeSeq: 0 };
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
    agePickups(w); // before explodeBombs: a torch dropped this tick lies for exactly torchTicks ticks
    // Before explodeBombs: a countdown set by a blast this tick first counts down next tick, so the player
    // holds the extra bomb exactly extraBombTicks ticks after the blast.
    tickExtraBombs(w);
    explodeBombs(w, r);
    const bombs = bombMap(w);
    const players = bodies<PlayerData>(w, "player");
    for (const p of players) {
      const d = p.data;
      const inp = inputs[p.id];
      if (d.crown > 0) d.crown--;
      if (d.mult > 0) d.mult--;
      if (d.hunt > 0) d.hunt--;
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
      if (action && !d.held) dropBomb(w, bombs, p);
      d.held = action;
      const cx = cellOf(p.x), cy = cellOf(p.y);
      for (const k of bodies<PickupData>(w, "pickup")) {
        if (k.data.cx !== cx || k.data.cy !== cy) continue;
        if (k.data.type === TORCH_PICKUP && blastAt(w, cx, cy)) continue; // too hot, also for protected players
        if (k.data.type === SPEED_PICKUP) d.boost = config.speedBoostTicks;
        else if (k.data.type === TORCH_PICKUP) {
          d.bombs = config.maxBombsHeld;
          d.extraIn = 0;
          d.torch = true;
          d.torchSeq++;
        } else PICKUP_TYPES.find((t) => t.name === k.data.type)?.apply(d);
        despawn(w, k.id);
      }
    }
    tickSink(w, r); // after the moves: a player who reached the next ring this tick is safe
    for (const p of players) {
      if (p.data.dead || p.data.protect > 0) continue;
      const b = blastAt(w, cellOf(p.x), cellOf(p.y));
      if (b) knockOut(w, p, b.data.owner);
    }
    tickLeader(w); // after every knockout of this tick
    tickSpeedPickup(w, r);
    if (--r.ticksLeft <= 0) endRound(w, re);
  },
};
