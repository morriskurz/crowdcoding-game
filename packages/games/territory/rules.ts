// Agent-editable rules. Pure functions only. See guard script for banned APIs.
//
// GAME: massive multiplayer territory capture (Paper.io / splix.io style).
// - The map is a square grid of cells. Every player owns some land (cells in their colour) and is a
//   head that ALWAYS moves forward at constant speed on the grid. dx/dy steer (4 directions; going
//   straight back is never allowed). Action = short speed boost (0.8 s, 5 s cooldown).
// - On your own land you are safe. As soon as you leave it you draw a TRAIL behind you. Coming back
//   to your land CLAIMS the trail plus everything it encloses: a flood fill from the map border marks
//   every cell that cannot be reached without crossing your land; those cells become yours, even if
//   they belonged to someone else (land can be stolen).
// - A trail is deadly for its owner: if ANYONE (you included) moves onto a cell of your trail, you
//   die. The toucher gets a kill (touching your own trail kills you and credits nobody). Heads are
//   the tip of their trail: two heads that meet outside their land kill each other; a head on its
//   own land is safe. If all your land is taken from you, you die too (credited to the taker).
//   The map border and rocks are not deadly: you turn along them.
// - Dead: your trail vanishes, your land fades for 1 s and turns neutral, after 3 s you respawn on
//   a free spot with a small 5x5 square and 2 s of protection (others cannot cut your trail).
//   Late joiners spawn the same way.
// - ROUND: 180 s, then 5 s of results ("<name> wins with 23%!"), then a fresh map whose size is
//   picked from the player count (bigger with more players). SCORE = share of the map you own at
//   the end (%), kills are the secondary stat. No roles: everyone is equal.
// - TENSION: bigger loops claim more but expose a longer trail for longer, so any newcomer can end
//   the biggest empire with one touch.
//
// STATE (kept tiny: the whole world goes to every client every tick):
// - The round entity ("round") holds the map: `land` is the ownership grid (side x side, row-major)
//   run-length encoded: one char per run (see SLOT_CHARS; '.' neutral, '#' rock, '^' = same as the
//   cell above) followed by the run length in decimal when > 1, e.g. ".120A5.64^69".
// - Each player's trail is its own `t`: [exit cell, turn cells...]; the trail runs from the exit
//   cell (the last own cell, itself not part of the trail) through the turn cells to the head `c`.
//
// BOTS (rules.bot, pure function of the world): at home they head out where there is free room and
// no enemy close; outside they draw rectangles (out, sideways, shortest way home) sized by how empty
// the area is, go home early when an enemy head could reach their trail first, and hunt enemy trails
// that come close (boosting for the last cells).
//
// EXTENSIBLE LISTS (chat features add entries here): MAP_LAYOUTS (rocks / map shapes),
// PICKUP_TYPES (spawned on neutral cells, collected by heads), TRAIL_RULES (when a touch cuts).
import { bodies, despawn, get, random, spawn, type Entity, type GameRules, type Input, type World } from "@tcg/shared";
import { config } from "./config.js";

// --- extensible lists --------------------------------------------------------------------------------

export interface MapLayout {
  name: string;
  weight: number; // relative chance to be picked at round start
  /** Rock cells (map-local indices, row-major) for a map of side x side; rand() is the seeded RNG. */
  rocks(side: number, rand: () => number): number[];
}

export interface PickupType {
  name: string;
  weight: number;
  color: string; // CSS colour the renderer uses for it
  apply(w: World, p: Entity<PlayerData>): void;
}

export interface TrailRule {
  name: string;
  /** false: this touch does not cut `owner`'s trail. A touch cuts when no rule says false. */
  cuts?(toucher: Entity<PlayerData>, owner: Entity<PlayerData>): boolean;
  /** Called every tick for every living player that is outside its land (trail drawn). */
  onTick?(w: World, p: Entity<PlayerData>): void;
}

// Day one: an open square map, no pickups, classic trails with spawn protection.
export const MAP_LAYOUTS: MapLayout[] = [{ name: "open", weight: 1, rocks: () => [] }];

export const PICKUP_TYPES: PickupType[] = [];

export const TRAIL_RULES: TrailRule[] = [
  { name: "cut", cuts: () => true },
  // Spawn protection: for 2 s after a (re)spawn nobody else can cut your trail.
  { name: "spawn guard", cuts: (t, o) => t === o || o.data.p <= 0 },
];

// --- entity data ---------------------------------------------------------------------------------------

/** Short keys: every byte goes to every client 15 times a second. */
export interface PlayerData {
  s: number; // slot: land char + colour, unique among players in the room
  d: number; // direction 0 up, 1 right, 2 down, 3 left
  w: number; // wanted direction, applied at the next cell centre (-1 none)
  c: number; // current cell (map-local index): the last cell centre reached
  t: number[]; // trail [exit cell, turn cells...] (empty = on own land)
  n: number; // cells owned
  k: number; // kills this round
  rt: number; // respawn ticks left (> 0 = dead; the land fades while rt > respawnTicks - fadeTicks)
  p: number; // spawn protection ticks left
  cd: number; // boost cooldown ticks left (boosting while cd > boostCooldown - boostTicks)
  cap: number; // captures this round
}

/** Boosting right now. */
export const boosting = (d: PlayerData) => d.cd > config.boostCooldown - config.boostTicks;

export interface PickupData {
  type: string;
  c: number;
}

export interface RoundData {
  phase: "play" | "results";
  ticksLeft: number;
  round: number;
  winner: string; // id of the last round's winner ("" = none)
  winPct: number; // their share of the map, %
  side: number; // map side in cells
  off: number; // map offset inside the world, cells (the map is centred)
  layout: string;
  total: number; // playable (non-rock) cells
  land: string; // RLE ownership grid
  deaths: number; // deaths this round (the client diffs it to read new feed entries)
  feed: number[]; // last kills as pairs [killer slot (-1 = self), victim slot, ...], oldest first
}

/** Kill feed length (pairs). */
export const FEED_LEN = 4;

export const ROUND_ID = "round";
const C = config.cell;
export const WORLD_PX = config.maxSide * C;
export const ARENA = { w: WORLD_PX, h: WORLD_PX };
export const DIRS: ReadonlyArray<readonly [number, number]> = [[0, -1], [1, 0], [0, 1], [-1, 0]];
export const rev = (d: number) => (d + 2) % 4;

// --- land encoding -------------------------------------------------------------------------------------

export const NEUTRAL = 0;
export const ROCK = 255;
/** Land char per slot: printable, never a digit, '.', '#', '^', '"' or '\\'. */
export const SLOT_CHARS =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz!$%&'()*+,-/:;<=>?@[]_`{|}~ÀÁÂÃÄÅÆÇÈÉÊËÌÍÎÏÐÑÒÓÔÕÖØÙÚÛÜÝÞ";
export const MAX_SLOTS = SLOT_CHARS.length;
const CODE_OF: Record<string, number> = { ".": NEUTRAL, "#": ROCK };
for (let i = 0; i < SLOT_CHARS.length; i++) CODE_OF[SLOT_CHARS[i]] = i + 1;
const charOf = (v: number) => (v === NEUTRAL ? "." : v === ROCK ? "#" : SLOT_CHARS[v - 1] ?? ".");
/** Grid value of a slot's land. */
export const own = (slot: number) => slot + 1;

/** '^' = copy the cell above (rows of blocky land repeat, so whole rows collapse into one run). */
export const UP = "^";

export function encodeLand(a: Uint8Array, side: number): string {
  let out = "";
  let i = 0;
  while (i < a.length) {
    const v = a[i];
    let j = i + 1;
    while (j < a.length && a[j] === v) j++;
    let u = i;
    if (i >= side) while (u < a.length && a[u] === a[u - side]) u++;
    if (u - i > j - i) { out += UP; j = u; } else out += charOf(v);
    if (j - i > 1) out += String(j - i);
    i = j;
  }
  return out;
}

export function decodeLand(s: string, size: number, side: number): Uint8Array {
  const a = new Uint8Array(size);
  let i = 0, k = 0;
  while (k < s.length && i < size) {
    const ch0 = s[k++];
    let n = 0;
    while (k < s.length) {
      const ch = s.charCodeAt(k);
      if (ch < 48 || ch > 57) break;
      n = n * 10 + (ch - 48);
      k++;
    }
    const len = Math.min(size - i, n || 1);
    if (ch0 === UP) {
      for (let e = i + len; i < e; i++) a[i] = i >= side ? a[i - side] : NEUTRAL;
      continue;
    }
    const v = CODE_OF[ch0] ?? NEUTRAL;
    if (v !== NEUTRAL) a.fill(v, i, i + len);
    i += len;
  }
  return a;
}

// Decoded grid cache: a pure function of the string, so it never affects determinism.
let cache: { s: string; a: Uint8Array | null } = { s: "", a: null };

/** The decoded ownership grid of a round (shared cache: do not mutate outside step). */
export function landOf(r: RoundData): Uint8Array {
  const size = r.side * r.side;
  if (cache.a && cache.s === r.land && cache.a.length === size) return cache.a;
  const a = decodeLand(r.land, size, r.side);
  cache = { s: r.land, a };
  return a;
}

// --- grid helpers --------------------------------------------------------------------------------------

/** Map side (cells) for a round with this many players. */
export function mapSide(players: number): number {
  const s = Math.round(config.sideBase + config.sidePerSqrt * Math.sqrt(Math.max(1, players)));
  return Math.max(config.minSide, Math.min(config.maxSide, s));
}

/** World px of a map-local cell's centre. */
export const cellX = (r: RoundData, c: number) => (r.off + (c % r.side)) * C + C / 2;
export const cellY = (r: RoundData, c: number) => (r.off + Math.floor(c / r.side)) * C + C / 2;

/** The neighbour of cell c in direction d, or -1 off the map. */
export function stepCell(side: number, c: number, d: number): number {
  const x = (c % side) + DIRS[d][0], y = Math.floor(c / side) + DIRS[d][1];
  return x < 0 || y < 0 || x >= side || y >= side ? -1 : y * side + x;
}

function dirBetween(side: number, a: number, b: number): number {
  const ax = a % side, ay = Math.floor(a / side), bx = b % side, by = Math.floor(b / side);
  if (bx === ax) return by < ay ? 0 : 2;
  return bx > ax ? 1 : 3;
}

export const manhattan = (side: number, a: number, b: number) =>
  Math.abs((a % side) - (b % side)) + Math.abs(Math.floor(a / side) - Math.floor(b / side));

/** Cells of a trail polyline from its exit cell (excluded) through the turn cells to the head. */
export function trailCells(side: number, t: readonly number[], head: number): number[] {
  if (!t.length) return [];
  const out: number[] = [];
  const pts = [...t, head];
  for (let k = 0; k + 1 < pts.length; k++) {
    const a = pts[k], b = pts[k + 1];
    if (a === b) continue;
    const ax = a % side, ay = Math.floor(a / side), bx = b % side, by = Math.floor(b / side);
    const sx = Math.sign(bx - ax), sy = Math.sign(by - ay);
    let x = ax, y = ay;
    // Segments are axis-aligned by construction; guard against a malformed one anyway.
    for (let guard = 0; (x !== bx || y !== by) && guard < side * 2; guard++) {
      if (x !== bx) x += sx;
      else y += sy;
      out.push(y * side + x);
    }
  }
  return out;
}

function pickWeighted<T extends { weight: number }>(w: World, list: readonly T[]): T | undefined {
  let total = 0;
  for (const t of list) total += Math.max(0, t.weight);
  if (!list.length) return undefined;
  let roll = random(w) * total;
  for (const t of list) {
    roll -= Math.max(0, t.weight);
    if (roll < 0) return t;
  }
  return list[list.length - 1];
}

const alive = (p: Entity<PlayerData>) => p.data.rt <= 0;
export const players = (w: World) => bodies<PlayerData>(w, "player");

// --- round -----------------------------------------------------------------------------------------------

function freshMap(w: World, r: RoundData, count: number): Uint8Array {
  const side = mapSide(count);
  r.side = side;
  r.off = Math.floor((config.maxSide - side) / 2);
  const layout = pickWeighted(w, MAP_LAYOUTS);
  r.layout = layout?.name ?? "open";
  const a = new Uint8Array(side * side);
  for (const c of layout?.rocks(side, () => random(w)) ?? []) if (c >= 0 && c < a.length) a[c] = ROCK;
  let rocks = 0;
  for (let i = 0; i < a.length; i++) if (a[i] === ROCK) rocks++;
  r.total = a.length - rocks;
  r.land = encodeLand(a, side);
  cache = { s: r.land, a };
  return a;
}

function round(w: World): Entity<RoundData> {
  let r = get<RoundData>(w, ROUND_ID);
  if (!r) {
    const data: RoundData = { phase: "play", ticksLeft: config.roundSeconds * config.tickHz, round: 1, winner: "", winPct: 0, side: 0, off: 0, layout: "", total: 1, land: "", deaths: 0, feed: [] };
    freshMap(w, data, Math.max(1, players(w).length));
    r = spawn<RoundData>(w, { id: ROUND_ID, kind: "round", x: WORLD_PX / 2, y: WORLD_PX / 2, r: 1, data });
  }
  return r;
}

/** Recount every player's land from the grid. */
export function recount(w: World, grid: Uint8Array): void {
  const counts = new Int32Array(MAX_SLOTS + 2);
  for (let i = 0; i < grid.length; i++) if (grid[i] !== ROCK) counts[grid[i]]++;
  for (const p of players(w)) p.data.n = counts[own(p.data.s)] ?? 0;
}

/** Every cell covered by a living player's trail (head included while outside) -> owners. */
type TrailMap = Map<number, Entity<PlayerData>[]>;

function trailMap(w: World, r: RoundData, grid: Uint8Array): TrailMap {
  const m = new Map<number, Entity<PlayerData>[]>();
  for (const p of players(w)) {
    if (!alive(p) || !p.data.t.length) continue;
    const home = grid[p.data.c] === own(p.data.s);
    for (const c of trailCells(r.side, p.data.t, p.data.c)) {
      if (home && c === p.data.c) continue;
      const l = m.get(c);
      if (l) { if (!l.includes(p)) l.push(p); } else m.set(c, [p]);
    }
  }
  return m;
}

/**
 * A spawn spot: the centre of a (2R+1)^2 square on free (neutral, trail-free) cells, as far from other
 * heads as possible. Falls back to the least crowded spot (it then takes land from someone).
 */
export function findSpot(w: World, r: RoundData, grid: Uint8Array, self?: Entity<PlayerData>): number {
  const side = r.side, R = config.spawnR, m = R + 1;
  const trails = trailMap(w, r, grid);
  const heads: number[] = [];
  for (const p of players(w)) if (p !== self && alive(p) && p.data.c >= 0) heads.push(p.data.c);
  let best = -1, bestScore = -Infinity;
  for (let k = 0; k < 40; k++) {
    const cx = m + Math.floor(random(w) * (side - 2 * m)), cy = m + Math.floor(random(w) * (side - 2 * m));
    let taken = 0;
    for (let y = cy - m; y <= cy + m; y++) {
      for (let x = cx - m; x <= cx + m; x++) {
        const i = y * side + x;
        if (grid[i] !== NEUTRAL || trails.has(i)) taken++;
      }
    }
    const c = cy * side + cx;
    let near = 40;
    for (const h of heads) near = Math.min(near, manhattan(side, c, h));
    const score = near - taken * 6 + (taken === 0 ? 100 : 0);
    if (score > bestScore) { bestScore = score; best = c; }
  }
  return best;
}

function placePlayer(w: World, r: RoundData, grid: Uint8Array, p: Entity<PlayerData>): void {
  const side = r.side, R = config.spawnR;
  const c = findSpot(w, r, grid, p);
  const cx = c % side, cy = Math.floor(c / side);
  for (let y = cy - R; y <= cy + R; y++) for (let x = cx - R; x <= cx + R; x++) if (grid[y * side + x] !== ROCK) grid[y * side + x] = own(p.data.s);
  const d = p.data;
  d.c = c;
  d.t = [];
  // Face the map's long way: away from the nearest border.
  const dx = cx - side / 2, dy = cy - side / 2;
  d.d = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 3 : 1) : dy > 0 ? 0 : 2;
  d.w = -1;
  d.rt = 0;
  d.p = config.protectTicks;
  d.cd = 0;
  p.x = cellX(r, c);
  p.y = cellY(r, c);
  p.vx = 0;
  p.vy = 0;
}

function startRound(w: World, re: Entity<RoundData>): void {
  const r = re.data;
  for (const e of bodies(w, "pickup")) despawn(w, e.id);
  const list = players(w);
  const grid = freshMap(w, r, list.length);
  r.phase = "play";
  r.ticksLeft = config.roundSeconds * config.tickHz;
  r.winner = "";
  r.winPct = 0;
  r.deaths = 0;
  r.feed = [];
  r.round++;
  for (const p of list) {
    Object.assign(p.data, { k: 0, cap: 0, n: 0 });
    placePlayer(w, r, grid, p);
  }
  r.land = encodeLand(grid, r.side);
  cache = { s: r.land, a: grid };
  recount(w, grid);
}

function endRound(w: World, re: Entity<RoundData>): void {
  const r = re.data;
  let best: Entity<PlayerData> | null = null;
  for (const p of players(w)) if (p.data.n > 0 && (!best || p.data.n > best.data.n || (p.data.n === best.data.n && p.data.k > best.data.k))) best = p;
  r.winner = best ? best.id : "";
  r.winPct = best ? Math.round((best.data.n / Math.max(1, r.total)) * 1000) / 10 : 0;
  r.phase = "results";
  r.ticksLeft = config.resultsSeconds * config.tickHz;
  for (const p of players(w)) { p.vx = 0; p.vy = 0; p.data.t = []; if (boosting(p.data)) p.data.cd = config.boostCooldown - config.boostTicks; }
}

// --- deaths and captures -------------------------------------------------------------------------------

function kill(w: World, q: Entity<PlayerData>, killerSlot: number): void {
  const d = q.data;
  d.rt = config.respawnTicks;
  d.t = [];
  if (boosting(d)) d.cd = config.boostCooldown - config.boostTicks;
  d.w = -1;
  q.vx = 0;
  q.vy = 0;
  const by = killerSlot === d.s ? -1 : killerSlot;
  if (by >= 0) for (const k of players(w)) if (k.data.s === by) k.data.k++;
  const r = get<RoundData>(w, ROUND_ID)?.data;
  if (r) {
    r.deaths++;
    r.feed.push(by, d.s);
    if (r.feed.length > FEED_LEN * 2) r.feed.splice(0, r.feed.length - FEED_LEN * 2);
  }
}

const cuts = (toucher: Entity<PlayerData>, owner: Entity<PlayerData>) => TRAIL_RULES.every((rule) => rule.cuts?.(toucher, owner) !== false);

let floodSeen = new Uint8Array(0);
let floodQ = new Int32Array(0);

/**
 * Claims p's trail and everything it encloses: flood fill from the border over cells that are not
 * p's; every cell it cannot reach (and is not a rock) becomes p's. The fill only runs inside the
 * bounding box of p's land + trail (everything outside it is reachable anyway). Cells taken from
 * others are counted into `lost[grid value]`. Returns cells gained.
 */
export function capture(r: RoundData, grid: Uint8Array, p: Entity<PlayerData>, lost?: Int32Array): number {
  const side = r.side, me = own(p.data.s);
  let gained = 0;
  const take = (c: number) => { if (lost) lost[grid[c]]++; grid[c] = me; gained++; };
  for (const c of trailCells(side, p.data.t, p.data.c)) if (grid[c] !== me && grid[c] !== ROCK) take(c);
  p.data.t = [];
  let x0 = side, y0 = side, x1 = -1, y1 = -1;
  for (let i = 0; i < grid.length; i++) {
    if (grid[i] !== me) continue;
    const x = i % side, y = (i - x) / side;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  p.data.cap++;
  if (x1 < 0) return gained;
  x0 = Math.max(0, x0 - 1); y0 = Math.max(0, y0 - 1); x1 = Math.min(side - 1, x1 + 1); y1 = Math.min(side - 1, y1 + 1);
  if (floodSeen.length < grid.length) { floodSeen = new Uint8Array(grid.length); floodQ = new Int32Array(grid.length); }
  const seen = floodSeen, q = floodQ;
  for (let y = y0; y <= y1; y++) seen.fill(0, y * side + x0, y * side + x1 + 1);
  let qn = 0;
  const seed = (c: number) => { if (!seen[c] && grid[c] !== me) { seen[c] = 1; q[qn++] = c; } };
  for (let x = x0; x <= x1; x++) { seed(y0 * side + x); seed(y1 * side + x); }
  for (let y = y0; y <= y1; y++) { seed(y * side + x0); seed(y * side + x1); }
  for (let h = 0; h < qn; h++) {
    const c = q[h];
    const x = c % side, y = (c - x) / side;
    if (x > x0) seed(c - 1);
    if (x < x1) seed(c + 1);
    if (y > y0) seed(c - side);
    if (y < y1) seed(c + side);
  }
  for (let y = y0; y <= y1; y++) {
    for (let i = y * side + x0, e = y * side + x1; i <= e; i++) if (!seen[i] && grid[i] !== me && grid[i] !== ROCK) take(i);
  }
  return gained;
}

// --- movement --------------------------------------------------------------------------------------------

export function inputDir(inp: Input | undefined): number {
  const dx = inp?.dx ?? 0, dy = inp?.dy ?? 0;
  const ax = Math.abs(dx), ay = Math.abs(dy);
  if (Math.max(ax, ay) <= config.stickDeadZone) return -1;
  if (ax >= ay) return dx > 0 ? 1 : 3;
  return dy > 0 ? 2 : 0;
}

const blocked = (r: RoundData, grid: Uint8Array, c: number, d: number) => {
  const n = stepCell(r.side, c, d);
  return n < 0 || grid[n] === ROCK;
};

/** At a cell centre: take the wanted turn, then slide along the border / rocks instead of hitting them. */
function turn(r: RoundData, grid: Uint8Array, p: Entity<PlayerData>, tm: TrailMap): void {
  const d = p.data;
  if (d.w >= 0 && d.w !== rev(d.d)) d.d = d.w;
  d.w = -1;
  if (!blocked(r, grid, d.c, d.d)) return;
  const opts = [(d.d + 1) % 4, (d.d + 3) % 4].filter((o) => !blocked(r, grid, d.c, o));
  const safe = opts.filter((o) => !tm.get(stepCell(r.side, d.c, o))?.includes(p));
  d.d = safe[0] ?? opts[0] ?? rev(d.d);
}

interface Arrival { p: Entity<PlayerData>; prev: number; selfHit: boolean }

function resolve(w: World, r: RoundData, grid: Uint8Array, arrivals: Arrival[], tm: TrailMap): boolean {
  const side = r.side;
  let changed = false;
  // 1. Trails grow (heads are the tip of their trail).
  for (const a of arrivals) {
    const d = a.p.data;
    const home = grid[d.c] === own(d.s);
    if (d.t.length) {
      const last = d.t[d.t.length - 1];
      if (a.prev !== last && dirBetween(side, last, a.prev) !== dirBetween(side, a.prev, d.c)) d.t.push(a.prev);
    } else if (!home) d.t = [a.prev];
    if (!home) {
      const l = tm.get(d.c);
      if (l) { if (!l.includes(a.p)) l.push(a.p); } else tm.set(d.c, [a.p]);
    }
  }
  // 2. Touches: every arrival on a cell of someone's trail cuts it (simultaneous).
  const deaths = new Map<Entity<PlayerData>, number>();
  for (const a of arrivals) {
    if (a.selfHit && !deaths.has(a.p)) deaths.set(a.p, -1);
    for (const q of tm.get(a.p.data.c) ?? []) {
      if (q === a.p || deaths.has(q) || !alive(q) || !cuts(a.p, q)) continue;
      deaths.set(q, a.p.data.s);
    }
  }
  for (const [q, by] of deaths) kill(w, q, by);
  // 3. Survivors back on their land claim their loop.
  let bySlot: Map<number, Entity<PlayerData>> | null = null;
  for (const a of arrivals) {
    const d = a.p.data;
    if (!alive(a.p) || !d.t.length || grid[d.c] !== own(d.s)) continue;
    const lost = new Int32Array(256);
    d.n += capture(r, grid, a.p, lost);
    changed = true;
    bySlot ??= new Map(players(w).map((q) => [q.data.s, q]));
    for (let v = 1; v <= MAX_SLOTS; v++) {
      if (!lost[v]) continue;
      const q = bySlot.get(v - 1);
      if (!q) continue;
      q.data.n = Math.max(0, q.data.n - lost[v]);
      // Wiped out: a living player whose land is all gone dies, credited to the taker.
      if (q.data.n === 0 && alive(q)) kill(w, q, d.s);
    }
  }
  // 4. Pickups under heads.
  if (PICKUP_TYPES.length) {
    for (const k of bodies<PickupData>(w, "pickup")) {
      const a = arrivals.find((x) => alive(x.p) && x.p.data.c === k.data.c);
      if (!a) continue;
      PICKUP_TYPES.find((t) => t.name === k.data.type)?.apply(w, a.p);
      despawn(w, k.id);
    }
  }
  return changed;
}

function moveAll(w: World, r: RoundData, grid: Uint8Array): boolean {
  let changed = false;
  const list = players(w).filter(alive);
  for (let s = 0; s < config.boostSteps; s++) {
    const movers = list.filter((p) => alive(p) && (boosting(p.data) ? config.boostSteps : config.stepsPerTick) > s);
    if (!movers.length) continue;
    const tm = trailMap(w, r, grid);
    const arrivals: Arrival[] = [];
    for (const p of movers) {
      const d = p.data;
      const cx = cellX(r, d.c), cy = cellY(r, d.c);
      if (p.x === cx && p.y === cy) turn(r, grid, p, tm);
      p.x += DIRS[d.d][0] * config.subPx;
      p.y += DIRS[d.d][1] * config.subPx;
      if (Math.abs(p.x - cx) >= C || Math.abs(p.y - cy) >= C) {
        const next = stepCell(r.side, d.c, d.d);
        if (next < 0) { p.x = cx; p.y = cy; continue; } // cannot happen (turn() avoids the border); stay safe
        const selfHit = d.t.length > 0 && grid[next] !== own(d.s) && (tm.get(next)?.includes(p) ?? false);
        arrivals.push({ p, prev: d.c, selfHit });
        d.c = next;
        p.x = cellX(r, next);
        p.y = cellY(r, next);
      }
    }
    if (arrivals.length && resolve(w, r, grid, arrivals, tm)) changed = true;
  }
  // vx/vy stay 0: heads move on the grid (data.d is the heading); a velocity would bend the client's
  // interpolation into jump arcs (kit arcY).
  return changed;
}

function spawnPickup(w: World, r: RoundData, grid: Uint8Array): void {
  const t = pickWeighted(w, PICKUP_TYPES);
  if (!t) return;
  for (let k = 0; k < 20; k++) {
    const c = Math.floor(random(w) * grid.length);
    if (grid[c] !== NEUTRAL) continue;
    spawn<PickupData>(w, { kind: "pickup", x: cellX(r, c), y: cellY(r, c), r: C / 2, data: { type: t.name, c } });
    return;
  }
}

// --- bots ------------------------------------------------------------------------------------------------

export function hash(...n: number[]): number {
  let h = 2166136261;
  for (const v of n) h = Math.imul(h ^ (v | 0), 16777619) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, 0x5bd1e995) >>> 0;
  return (h ^ (h >>> 15)) >>> 0;
}

/** Cells in direction d from c before the border or a rock. */
function room(r: RoundData, grid: Uint8Array, c: number, d: number, cap: number): number {
  let n = 0;
  for (let x = stepCell(r.side, c, d); x >= 0 && grid[x] !== ROCK && n < cap; x = stepCell(r.side, x, d)) n++;
  return n;
}

/**
 * BFS from `from` (heading `dir`, never straight back first) over cells not in `avoid`, until `goal`.
 * Returns the first direction and the path length, or null. Neighbours are tried straight-on first,
 * so paths keep straight lines (rectangular loops).
 */
function pathTo(r: RoundData, grid: Uint8Array, from: number, dir: number, avoid: Set<number>, goal: (c: number) => boolean, limit = 2500): { dir: number; dist: number } | null {
  const side = r.side;
  if (bfsStamp.length < grid.length) { bfsStamp = new Int32Array(grid.length); bfsFirst = new Int8Array(grid.length); bfsDist = new Int32Array(grid.length); bfsQ = new Int32Array(grid.length); }
  const gen = ++bfsGen;
  const stamp = bfsStamp, first = bfsFirst, dist = bfsDist, q = bfsQ;
  stamp[from] = gen;
  let qn = 0;
  for (const d of [dir, (dir + 1) % 4, (dir + 3) % 4]) {
    const n = stepCell(side, from, d);
    if (n < 0 || stamp[n] === gen || grid[n] === ROCK || avoid.has(n)) continue;
    stamp[n] = gen;
    first[n] = d;
    dist[n] = 1;
    if (goal(n)) return { dir: d, dist: 1 };
    q[qn++] = n;
  }
  for (let h = 0; h < qn && h < limit; h++) {
    const c = q[h];
    const f = first[c], dc = dist[c];
    for (const d of [f, (f + 1) % 4, (f + 3) % 4, (f + 2) % 4]) {
      const n = stepCell(side, c, d);
      if (n < 0 || stamp[n] === gen || grid[n] === ROCK || avoid.has(n)) continue;
      stamp[n] = gen;
      first[n] = f;
      dist[n] = dc + 1;
      if (goal(n)) return { dir: f, dist: dc + 1 };
      q[qn++] = n;
    }
  }
  return null;
}

// Scratch buffers (never part of the world).
let bfsGen = 0;
let bfsStamp = new Int32Array(0), bfsFirst = new Int8Array(0), bfsDist = new Int32Array(0), bfsQ = new Int32Array(0);

interface TrailInfo { p: Entity<PlayerData>; cells: number[]; x0: number; y0: number; x1: number; y1: number }
const trailInfoCache = new WeakMap<World, { tick: number; land: string; list: TrailInfo[]; alive: Entity<PlayerData>[] }>();

/** Every living player's trail cells (outside own land) with a bounding box; memoised per world tick. */
function botView(w: World, r: RoundData, grid: Uint8Array): { list: TrailInfo[]; alive: Entity<PlayerData>[] } {
  const hit = trailInfoCache.get(w);
  if (hit && hit.tick === w.tick && hit.land === r.land) return hit;
  const side = r.side;
  const list: TrailInfo[] = [];
  for (const p of players(w)) {
    if (!alive(p) || !p.data.t.length) continue;
    const cells = trailCells(side, p.data.t, p.data.c).filter((c) => grid[c] !== own(p.data.s));
    if (!cells.length) continue;
    let x0 = side, y0 = side, x1 = -1, y1 = -1;
    for (const c of cells) {
      const x = c % side, y = Math.floor(c / side);
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
    list.push({ p, cells, x0, y0, x1, y1 });
  }
  const view = { tick: w.tick, land: r.land, list, alive: players(w).filter(alive) };
  trailInfoCache.set(w, view);
  return view;
}

const dirInput = (d: number, action = false): Input => ({ dx: DIRS[d][0], dy: DIRS[d][1], action });

/**
 * Bot: a pure function of the world. Plans rectangular loops from its own trail (leg = number of
 * turns so far): out `depth` cells, sideways `width` cells, then the shortest way home. Loops are
 * bigger when no enemy is near. Goes home early when an enemy head could reach its trail first,
 * hunts enemy trails that are close, never steps on its own trail.
 */
function botInput(w: World, id: string, n: number): Input {
  const idle: Input = { dx: 0, dy: 0, action: false };
  const me = get<PlayerData>(w, id);
  const re = get<RoundData>(w, ROUND_ID);
  if (!me || !re || re.data.phase !== "play" || !alive(me) || me.data.c < 0) return idle;
  const r = re.data, side = r.side;
  const grid = landOf(r);
  if (grid.length !== side * side) return idle;
  const d = me.data;
  const mine = own(d.s);
  // Where the next decision happens: this cell if at its centre, else the cell being entered.
  const atCentre = me.x === cellX(r, d.c) && me.y === cellY(r, d.c);
  const at = atCentre ? d.c : stepCell(side, d.c, d.d);
  if (at < 0) return idle;
  const dir = d.d;
  const trail = trailCells(side, d.t, d.c);
  if (!atCentre && grid[at] !== mine) trail.push(at);
  const ownTrail = new Set(trail);
  const outside = trail.length > 0;
  const h = hash(n, d.t[0] ?? Math.floor(w.tick / 90), d.cap, r.round);
  const canBoost = d.cd === 0;

  // Enemies: heads and cuttable trail cells.
  const view = botView(w, r, grid);
  const enemies = view.alive.filter((p) => p !== me);
  let nearest = 99;
  let near: Entity<PlayerData> | null = null;
  for (const e of enemies) { const m = manhattan(side, at, e.data.c); if (m < nearest) { nearest = m; near = e; } }

  // Risk: how soon could an enemy head touch my trail?
  let risk = 99;
  if (outside) {
    for (const e of enemies) {
      const speed = e.data.cd === 0 ? 0.8 : 1; // a boost-ready enemy is effectively closer
      for (let k = 0; k < trail.length; k += 2) risk = Math.min(risk, Math.floor(manhattan(side, e.data.c, trail[k]) * speed));
      risk = Math.min(risk, Math.floor(manhattan(side, e.data.c, at) * speed));
    }
  }

  const goHome = () => pathTo(r, grid, at, dir, ownTrail, (c) => grid[c] === mine);
  const safeDir = (pref: number[]): number => {
    for (const o of pref) {
      if (o === rev(dir)) continue;
      const nb = stepCell(side, at, o);
      if (nb < 0 || grid[nb] === ROCK || ownTrail.has(nb)) continue;
      return o;
    }
    return dir;
  };

  if (outside) {
    const home = goHome();
    const homeDist = home?.dist ?? 99;
    const margin = 3 + (n % 3);
    if (home && risk <= homeDist + margin) return dirInput(home.dir, canBoost && risk <= homeDist + 1);
    // Too long out (or the round ends soon): head back.
    if (home && (trail.length > 70 + (n % 4) * 15 || r.ticksLeft < homeDist * 2 + 30)) return dirInput(home.dir, false);
  }

  // Hunt: a cuttable enemy trail close by (closer when I am exposed myself).
  const huntR = (outside ? 5 : 10) + (n % 3) * 3;
  let target = -1, tDist = huntR + 1;
  const ax0 = at % side, ay0 = Math.floor(at / side);
  for (const ti of view.list) {
    if (ti.p === me || !cuts(me, ti.p)) continue;
    const bx = Math.max(0, ti.x0 - ax0, ax0 - ti.x1), by = Math.max(0, ti.y0 - ay0, ay0 - ti.y1);
    if (bx + by >= tDist) continue;
    for (const c of ti.cells) {
      const m = manhattan(side, at, c);
      if (m < tDist && !ownTrail.has(c)) { tDist = m; target = c; }
    }
  }
  if (target >= 0) {
    const tx = target % side, ty = Math.floor(target / side), ax = at % side, ay = Math.floor(at / side);
    const pref: number[] = [];
    if (tx > ax) pref.push(1); else if (tx < ax) pref.push(3);
    if (ty > ay) pref.push(2); else if (ty < ay) pref.push(0);
    if (Math.abs(ty - ay) > Math.abs(tx - ax)) pref.reverse();
    pref.push((dir + 1) % 4, (dir + 3) % 4, dir);
    return dirInput(safeDir(pref), canBoost && tDist <= 6);
  }

  // Plan a rectangle. Bigger when nobody is near; per-bot variety from the hash.
  const greed = 0.7 + (n % 5) * 0.3;
  const space = (nearest > 22 ? 1.8 : nearest > 12 ? 1.3 : 0.9) * greed;
  const depth = Math.max(3, Math.round((5 + (h % 8)) * space));
  const width = Math.max(4, Math.round((6 + ((h >>> 4) % 10)) * space));
  const side1 = (h >>> 9) & 1 ? 1 : 3; // turn right or left

  if (!outside) {
    // At home: head out where there is room for a loop and away from the nearest enemy.
    let ex = 0, ey = 0;
    if (near && nearest < 16) {
      ex = (near.data.c % side) - (at % side);
      ey = Math.floor(near.data.c / side) - Math.floor(at / side);
    }
    const score = (o: number) => {
      // Own cells to cross before the exit, then free (not own) cells beyond it.
      let x = stepCell(side, at, o), inner = 0, beyond = 0;
      while (x >= 0 && grid[x] === mine && inner < 60) { inner++; x = stepCell(side, x, o); }
      while (x >= 0 && grid[x] !== ROCK && grid[x] !== mine && beyond < 30) { beyond++; x = stepCell(side, x, o); }
      if (beyond < Math.min(depth, 4) + 1) return -100 + beyond - inner;
      const toward = Math.sign(DIRS[o][0] * ex + DIRS[o][1] * ey); // 1: toward the enemy
      return Math.min(beyond, depth + 6) - inner * 0.6 - Math.max(0, toward) * 6 + (o === dir ? 3 : 0) + ((h >>> (o * 2)) & 3);
    };
    let best = dir, bs = -Infinity;
    for (const o of [dir, (dir + 1) % 4, (dir + 3) % 4]) {
      const sc = score(o);
      if (sc > bs) { bs = sc; best = o; }
    }
    // An enemy close to my border could cut me as soon as I step out: stay in and wait for it to
    // pass (turn inward). Not forever: every few seconds a bot dares it anyway.
    const dare = (w.tick + n * 17) % 90 < 25;
    if (near && nearest <= 7 + (n % 4) && !dare && grid[stepCell(side, at, best)] !== mine) {
      for (const o of [(dir + 1) % 4, (dir + 3) % 4, dir]) { const nb = stepCell(side, at, o); if (nb >= 0 && grid[nb] === mine) return dirInput(o); }
    }
    return dirInput(best);
  }

  // Turn cells as they will be once the head reaches `at` (a turn taken at d.c is not stored yet).
  const tv = d.t.length ? [...d.t] : [d.c];
  if (!atCentre && tv[tv.length - 1] !== d.c && dirBetween(side, tv[tv.length - 1], d.c) !== dir) tv.push(d.c);
  const turns = tv.length - 1;
  const lastV = tv[tv.length - 1];
  const legLen = manhattan(side, lastV, at);
  const ahead = room(r, grid, at, dir, 8);
  const nextCell = stepCell(side, at, dir);
  const straightOk = ahead >= 2 && nextCell >= 0 && !ownTrail.has(nextCell);
  if (turns === 0) {
    if (legLen < depth && straightOk) return dirInput(dir);
    return dirInput(safeDir([(dir + side1) % 4, (dir + 4 - side1) % 4]));
  }
  if (turns === 1) {
    if (legLen < width && straightOk) return dirInput(dir);
    return dirInput(safeDir([(dir + side1) % 4, (dir + 4 - side1) % 4]));
  }
  const home = goHome();
  if (home) return dirInput(home.dir);
  return dirInput(safeDir([dir, (dir + 1) % 4, (dir + 3) % 4]));
}

// --- rules -----------------------------------------------------------------------------------------------

export function newPlayerData(slot: number): PlayerData {
  return { s: slot, d: 1, w: -1, c: -1, t: [], n: 0, k: 0, rt: 0, p: 0, cd: 0, cap: 0 };
}

function freeSlot(w: World): number {
  const used = new Set(players(w).map((p) => p.data.s));
  for (let s = 0; s < MAX_SLOTS; s++) if (!used.has(s)) return s;
  return players(w).length % MAX_SLOTS;
}

function clearSlot(grid: Uint8Array, slot: number): boolean {
  const v = own(slot);
  let any = false;
  for (let i = 0; i < grid.length; i++) if (grid[i] === v) { grid[i] = NEUTRAL; any = true; }
  return any;
}

/** Wraps a grid change: decode, mutate, re-encode, keep the cache in step. */
function withLand(r: RoundData, fn: (grid: Uint8Array) => boolean): void {
  const grid = landOf(r);
  cache = { s: "", a: null }; // being mutated
  const changed = fn(grid);
  if (changed) r.land = encodeLand(grid, r.side);
  cache = { s: r.land, a: grid };
}

export const rules: GameRules = {
  arena: ARENA,
  init(w) {
    round(w);
  },
  join(w, playerId) {
    const re = round(w);
    const p = spawn<PlayerData>(w, { id: playerId, kind: "player", r: C / 2, data: newPlayerData(freeSlot(w)) });
    // Players arriving in the first seconds of a round (a room filling up) get a map sized for them.
    const young = config.roundSeconds * config.tickHz - re.data.ticksLeft < config.regrowTicks;
    if (re.data.phase === "play" && young && mapSide(players(w).length) >= re.data.side + 6) {
      re.data.round--;
      startRound(w, re);
      return;
    }
    withLand(re.data, (grid) => {
      placePlayer(w, re.data, grid, p);
      recount(w, grid);
      return true;
    });
  },
  leave(w, playerId) {
    const p = get<PlayerData>(w, playerId);
    const re = round(w);
    if (p) withLand(re.data, (grid) => { const ch = clearSlot(grid, p.data.s); if (ch) recount(w, grid); return ch; });
    despawn(w, playerId);
  },
  bot: botInput,
  step(w, inputs) {
    const re = round(w);
    const r = re.data;
    if (r.phase === "results") {
      if (--r.ticksLeft <= 0) startRound(w, re);
      return;
    }
    withLand(r, (grid) => {
      let changed = false;
      for (const p of players(w)) {
        const d = p.data;
        if (!alive(p)) {
          if (--d.rt === config.respawnTicks - config.fadeTicks) { if (clearSlot(grid, d.s)) changed = true; d.n = 0; }
          if (d.rt <= 0) { placePlayer(w, r, grid, p); changed = true; }
          continue;
        }
        if (d.p > 0) d.p--;
        if (d.cd > 0) d.cd--;
        const inp = inputs[p.id];
        const want = inputDir(inp);
        if (want >= 0 && want !== rev(d.d)) d.w = want;
        if (inp?.action && d.cd === 0) d.cd = config.boostCooldown;
        if (d.t.length) for (const rule of TRAIL_RULES) rule.onTick?.(w, p);
      }
      if (moveAll(w, r, grid)) changed = true;
      if (changed) recount(w, grid);
      if (PICKUP_TYPES.length && w.tick % config.pickupEveryTicks === 0 && bodies(w, "pickup").length < config.maxPickups) spawnPickup(w, r, grid);
      return changed;
    });
    if (--r.ticksLeft <= 0) endRound(w, re);
  },
};
