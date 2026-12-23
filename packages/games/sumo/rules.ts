// Agent-editable rules. Pure functions only. See guard script for banned APIs.
//
// GAME: massive multiplayer lava sumo, seen from above.
// A round platform floats in a lava sea. Everyone is the same size; what decides a hit is SPEED.
// - Move with the stick / WASD (quick acceleration, a little slide, snappy reversing).
// - Hold action to charge a dash (a ring grows around you, up to 1 s; you walk slowly while charging),
//   release to ram in the stick direction (or the way you face). Longer charge = faster, farther ram.
//   After a dash there is a short cooldown.
// - Collisions between living players exchange speed along the contact line (equal masses). A dasher
//   who rams a standing player stops and the victim flies; two dashers head-on bounce both ways.
//   Walking into someone only shoves softly.
// - When your centre leaves the platform you fall into the lava (a short sink) and become a LAVA GHOST.
//   The knockout goes to whoever hit (or pulled) you in the last 3 s, else to nobody.
// - Lava ghosts swim in the lava ring around the platform, faster than the living walk, and may reach
//   one body length onto the edge. A ghost touching a living player pulls them toward the lava (a strong
//   outward impulse) and, if they fall, scores the knockout. Ghosts can dash too. Nobody sits out:
//   the more players are out, the deadlier the edge. Players joining mid-round start as ghosts.
//
// ROUND: platform radius scales with the player count at round start. A round ends when one living
// player is left (if it started with two or more) or after 90 s; the platform shrinks steadily in the
// last 30 s. Final duel: when only two are left (of 4+), the clock jumps to 33 s so the shrink starts soon. On time-out the living player with the most knockouts wins (tie: the most knockouts overall
// if that player is strictly ahead, else the tied survivor closest to the centre). 5 s of results, then
// everyone is back on the platform at evenly spaced spawn points with 1.5 s of spawn protection
// (no collisions, ghosts cannot pull; dashing ends it early).
// SCORE: knockouts this round (`k`, living and ghost alike). `w` counts round wins in this session.
// ROLES: none. Everyone is a sumo; the knocked-out are ghosts until the next round.
//
// State: one "round" entity holds the round (phase, timer, platform shape + radius). Players are
// kind "player" with short data keys (the whole world goes to every client every tick).
// Extensible lists for chat: PLATFORM_SHAPES (circle on day one), HAZARD_TYPES (empty: bumpers, holes...),
// DASH_TYPES (one "ram" on day one).
import { bodies, despawn, get, random, randomInt, spawn, type Entity, type GameRules, type Input, type World } from "@tcg/shared";
import { config } from "./config.js";

// --- math (no trig in the sim: Taylor series with + - * / only, bit-identical everywhere) ---------------

const TAU = 6.283185307179586;
export function sinCos(a: number): [number, number] {
  a = a - TAU * Math.floor(a / TAU + 0.5);
  const x2 = a * a;
  let s = a, c = 1, ts = a, tc = 1;
  for (let k = 1; k <= 10; k++) {
    ts *= -x2 / ((2 * k) * (2 * k + 1));
    tc *= -x2 / ((2 * k - 1) * (2 * k));
    s += ts;
    c += tc;
  }
  return [c, s];
}

const q = (v: number) => Math.round(v * 100) / 100;
const q1 = (v: number) => Math.round(v * 10) / 10;
const len = (x: number, y: number) => Math.sqrt(x * x + y * y);

export function hash(...n: number[]): number {
  let h = 2166136261;
  for (const v of n) h = Math.imul(h ^ (v | 0), 16777619) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, 0x5bd1e995) >>> 0;
  return (h ^ (h >>> 15)) >>> 0;
}

// --- extensible lists --------------------------------------------------------------------------------------

export interface PlatformShape {
  name: string;
  /** Signed distance from the edge for a point (dx, dy) relative to the platform centre: > 0 on the platform. */
  edge(dx: number, dy: number, R: number): number;
  /** Unit vector pointing out of the platform (toward the lava) at (dx, dy). */
  outward(dx: number, dy: number, R: number): [number, number];
  /** Spawn point i of n, relative to the centre, evenly spread over the platform. */
  spawnAt(i: number, n: number, R: number, turn: number): [number, number];
}

/** Evenly spaced: one ring when there is room for it, else a sunflower (golden angle) over the disc. */
function discSpawn(i: number, n: number, R: number, turn: number): [number, number] {
  const ringR = R * 0.5;
  if ((TAU * ringR) / Math.max(1, n) >= 70) {
    const [c, s] = sinCos(turn + (TAU * i) / n);
    return [c * ringR, s * ringR];
  }
  const rr = R * 0.8 * Math.sqrt((i + 0.5) / n);
  const [c, s] = sinCos(turn + i * 2.399963229728653);
  return [c * rr, s * rr];
}

// Day one: a circle. Add a ring/square/donut here (assets.ts draws shapes by name, circle as fallback).
export const PLATFORM_SHAPES: PlatformShape[] = [
  {
    name: "circle",
    edge: (dx, dy, R) => R - len(dx, dy),
    outward: (dx, dy) => {
      const d = len(dx, dy);
      return d > 0.0001 ? [dx / d, dy / d] : [1, 0];
    },
    spawnAt: discSpawn,
  },
];

export interface HazardData { type: string; [k: string]: unknown }

export interface HazardType {
  name: string;
  /** Hazards of this type spawned at round start (all are cleared at round end). */
  count(players: number, w: World): number;
  /** Spawn one hazard entity (kind "hazard", data.type = name) on the platform. */
  spawn(w: World, round: Entity<RoundData>): void;
  /** Every play tick: move the hazard, push or hurt players (use hitPlayer to credit knockouts). */
  step(w: World, hazard: Entity<HazardData>, round: Entity<RoundData>, players: Entity<PlayerData>[]): void;
}

// Day one: no hazards. Bumpers, holes, rolling boulders... go here.
export const HAZARD_TYPES: HazardType[] = [];

export interface DashType {
  name: string;
  min: number; // px/tick at the shortest charge
  max: number; // px/tick at full charge
  ticks: number; // ticks that count as dashing
  cooldown: number; // ticks after the dash
}

// Day one: one ram. A player's dash type is data.dt (index into this list).
export const DASH_TYPES: DashType[] = [
  { name: "ram", min: config.dashMin, max: config.dashMax, ticks: config.dashTicks, cooldown: config.dashCooldown },
];

const dashOf = (d: PlayerData) => DASH_TYPES[d.dt ?? 0] ?? DASH_TYPES[0];
/** True while the player's ram is still on (the first ticks of its cooldown). */
export const dashing = (d: PlayerData) => d.cd > dashOf(d).cooldown;
function endDash(d: PlayerData): void { d.cd = Math.min(d.cd, dashOf(d).cooldown); }

// --- entity data -------------------------------------------------------------------------------------------

export const ALIVE = 0;
export const FALLING = 1;
export const GHOST = 2;

export interface PlayerData {
  s: number; // ALIVE, FALLING or GHOST
  c: number; // charge ticks while action is held (0 = not charging)
  cd: number; // ticks until the next charge; above the dash type's cooldown = still dashing (see dashing())
  fx: number; // facing (unit vector): dash direction when the stick is idle
  fy: number;
  k: number; // knockouts this round
  h?: string; // last player who hit or pulled me (absent = nobody)
  ht?: number; // tick of that hit
  n: number; // hit counter (rises on every hit taken or given: client juice)
  t: number; // timer: spawn protection (alive), sink (falling), pull cooldown (ghost)
  w?: number; // round wins this session (absent = 0)
  o?: number; // tick I was knocked out this round (absent = still in)
  dt?: number; // dash type index into DASH_TYPES (absent = 0)
  cl: number; // colour index (0..config.colors-1), the least used one at join
}
// Optional fields stay absent while at their default: the world goes to every client every tick.

export interface RoundData {
  phase: "play" | "results";
  ticksLeft: number;
  round: number;
  winner: string; // during results: who won ("" = nobody)
  shape: string; // PLATFORM_SHAPES name
  R0: number; // platform radius at round start
  R: number; // current radius (shrinks in the last seconds)
  start: number; // living players at round start
}

export const ROUND_ID = "round";
export const ARENA = { w: config.arena, h: config.arena };
export const CX = config.arena / 2;
export const CY = config.arena / 2;
const HZ = config.tickHz;
const ROUND_TICKS = config.roundSeconds * HZ;
const SHRINK_TICKS = config.shrinkSeconds * HZ;

export function shapeOf(r: RoundData): PlatformShape {
  return PLATFORM_SHAPES.find((s) => s.name === r.shape) ?? PLATFORM_SHAPES[0];
}

export function platformRadius(players: number): number {
  return Math.min(config.platformMax, Math.round(config.platformBase + config.platformPerPlayer * Math.sqrt(Math.max(2, players))));
}

export function edgeOf(r: RoundData, x: number, y: number): number {
  return shapeOf(r).edge(x - CX, y - CY, r.R);
}

export function outwardOf(r: RoundData, x: number, y: number): [number, number] {
  return shapeOf(r).outward(x - CX, y - CY, r.R);
}

export function newPlayerData(): PlayerData {
  return { s: ALIVE, c: 0, cd: 0, fx: 1, fy: 0, k: 0, n: 0, t: 0, cl: 0 };
}

const players = (w: World) => bodies<PlayerData>(w, "player");
export const living = (w: World) => players(w).filter((p) => p.data.s === ALIVE);

// --- round -------------------------------------------------------------------------------------------------

export function round(w: World): Entity<RoundData> {
  let r = get<RoundData>(w, ROUND_ID);
  if (!r) {
    const R = platformRadius(2);
    r = spawn<RoundData>(w, {
      id: ROUND_ID,
      kind: "round",
      x: CX,
      y: CY,
      r: 1,
      data: { phase: "play", ticksLeft: ROUND_TICKS, round: 1, winner: "", shape: PLATFORM_SHAPES[0].name, R0: R, R, start: 0 },
    });
  }
  return r;
}

function resetPlayer(p: Entity<PlayerData>): void {
  const d = p.data;
  d.c = 0; d.cd = 0;
  delete d.h; delete d.ht; delete d.o;
  p.vx = 0; p.vy = 0;
}

function placeAlive(p: Entity<PlayerData>, x: number, y: number): void {
  resetPlayer(p);
  p.x = x; p.y = y;
  p.data.s = ALIVE;
  p.data.t = config.protectTicks;
  // Face the centre.
  const dx = CX - x, dy = CY - y, l = len(dx, dy);
  if (l > 1) { p.data.fx = q1(dx / l); p.data.fy = q1(dy / l); }
}

function placeGhost(w: World, r: RoundData, p: Entity<PlayerData>): void {
  resetPlayer(p);
  p.data.s = GHOST;
  p.data.t = 0;
  p.data.o = w.tick;
  const [c, s] = sinCos(random(w) * TAU);
  const rr = r.R + config.lavaRing * 0.5;
  p.x = CX + c * rr; p.y = CY + s * rr;
  clampGhost(r, p);
}

export function startRound(w: World, re: Entity<RoundData>): void {
  const r = re.data;
  for (const h of bodies(w, "hazard")) despawn(w, h.id);
  const all = players(w);
  r.phase = "play";
  r.ticksLeft = ROUND_TICKS;
  r.round++;
  r.winner = "";
  r.shape = PLATFORM_SHAPES[(r.round - 1) % PLATFORM_SHAPES.length].name;
  r.R0 = r.R = platformRadius(all.length);
  r.start = all.length;
  const shape = shapeOf(r);
  const turn = random(w) * TAU;
  const offset = all.length ? randomInt(w, all.length) : 0;
  all.forEach((p, i) => {
    const [x, y] = shape.spawnAt((i + offset) % all.length, all.length, r.R, turn);
    p.data.k = 0;
    placeAlive(p, CX + x, CY + y);
  });
  for (const t of HAZARD_TYPES) {
    const n = t.count(all.length, w);
    for (let i = 0; i < n; i++) t.spawn(w, re);
  }
}

/** The round's winner: the last one standing, else (time-out) most knockouts among the living. */
export function pickWinner(w: World, r: RoundData): string {
  const all = players(w);
  const alive = all.filter((p) => p.data.s === ALIVE);
  if (alive.length === 1) return alive[0].id;
  if (alive.length === 0) {
    // Everyone fell: the last to go, most knockouts first.
    let best: Entity<PlayerData> | null = null;
    for (const p of all) {
      const o = p.data.o ?? 0, bo = best ? best.data.o ?? 0 : 0;
      if (!best || o > bo || (o === bo && p.data.k > best.data.k)) best = p;
    }
    return best ? best.id : "";
  }
  let top = -1;
  for (const p of alive) top = Math.max(top, p.data.k);
  const tied = alive.filter((p) => p.data.k === top);
  if (tied.length === 1) return tied[0].id;
  // Tie: a player (ghost included) strictly ahead on knockouts overall takes it.
  let overall: Entity<PlayerData> | null = null, unique = false;
  for (const p of all) {
    if (!overall || p.data.k > overall.data.k) { overall = p; unique = true; }
    else if (p.data.k === overall.data.k) unique = false;
  }
  if (overall && unique && overall.data.k > top) return overall.id;
  // Still tied: the survivor closest to the centre (king of the ring).
  let best = tied[0], bd = Infinity;
  for (const p of tied) {
    const e = -edgeOf(r, p.x, p.y);
    if (e < bd) { bd = e; best = p; }
  }
  return best.id;
}

function endRound(w: World, re: Entity<RoundData>): void {
  const r = re.data;
  r.winner = pickWinner(w, r);
  const win = r.winner ? get<PlayerData>(w, r.winner) : undefined;
  if (win) win.data.w = (win.data.w ?? 0) + 1;
  r.phase = "results";
  r.ticksLeft = config.resultsSeconds * HZ;
  for (const p of players(w)) { p.vx = 0; p.vy = 0; p.data.c = 0; p.data.cd = 0; }
}

// --- movement ------------------------------------------------------------------------------------------------

function stick(inp: Input | undefined): [number, number] {
  let dx = inp?.dx ?? 0, dy = inp?.dy ?? 0;
  if (!Number.isFinite(dx)) dx = 0;
  if (!Number.isFinite(dy)) dy = 0;
  const l = len(dx, dy);
  if (l < config.stickDeadZone) return [0, 0];
  return l > 1 ? [dx / l, dy / l] : [dx, dy];
}

/** Charge while action is held, ram on release. Works for the living and for ghosts. */
function dashInput(p: Entity<PlayerData>, inp: Input | undefined, sx: number, sy: number): void {
  const d = p.data;
  const action = inp?.action === true;
  if (action) {
    if (d.cd <= 0) d.c = Math.min(config.chargeMax, d.c + 1);
    return;
  }
  if (d.c <= 0) return;
  const type = DASH_TYPES[d.dt ?? 0] ?? DASH_TYPES[0];
  const charge = Math.max(config.chargeMin, d.c);
  const power = (charge - config.chargeMin) / Math.max(1, config.chargeMax - config.chargeMin);
  const speed = type.min + (type.max - type.min) * power;
  let dx = sx, dy = sy;
  const l = len(dx, dy);
  if (l > 0) { dx /= l; dy /= l; } else {
    const fl = len(d.fx, d.fy) || 1;
    dx = d.fx / fl; dy = d.fy / fl;
  }
  p.vx = dx * speed;
  p.vy = dy * speed;
  d.c = 0;
  d.cd = type.cooldown + type.ticks;
  if (d.s === ALIVE) d.t = 0; // dashing ends spawn protection
}

/** Walk physics: quick acceleration, a little slide, snappy reversing; flying (after hits) has drag. */
function walk(p: Entity<PlayerData>, sx: number, sy: number, top: number, accel: number, friction: number): void {
  const d = p.data;
  const speed = len(p.vx, p.vy);
  const dash = dashing(d);
  if (dash || speed > top + 0.5) {
    const drag = dash ? config.dashDrag : config.knockDrag;
    p.vx = p.vx * (1 - drag) + sx * config.airControl;
    p.vy = p.vy * (1 - drag) + sy * config.airControl;
    return;
  }
  if (sx || sy) {
    const tx = sx * top, ty = sy * top;
    let a = accel;
    if (p.vx * tx + p.vy * ty < 0) a *= 2; // reversing
    const ex = tx - p.vx, ey = ty - p.vy, el = len(ex, ey);
    if (el <= a) { p.vx = tx; p.vy = ty; }
    else { p.vx += (ex / el) * a; p.vy += (ey / el) * a; }
  } else if (speed > 0) {
    const k = Math.max(0, speed - friction) / speed;
    p.vx *= k; p.vy *= k;
  }
}

export function clampGhost<D extends object>(r: RoundData, p: Entity<D>): void {
  const e = edgeOf(r, p.x, p.y);
  const [ox, oy] = outwardOf(r, p.x, p.y);
  let move = 0;
  if (e > config.ghostReach) move = e - config.ghostReach;
  else if (e < -config.lavaRing) move = e + config.lavaRing;
  if (move !== 0) {
    p.x += ox * move; p.y += oy * move;
    const vn = p.vx * ox + p.vy * oy;
    if ((move > 0 && vn < 0) || (move < 0 && vn > 0)) { p.vx -= ox * vn; p.vy -= oy * vn; }
  }
  p.x = Math.max(1, Math.min(ARENA.w - 1, p.x));
  p.y = Math.max(1, Math.min(ARENA.h - 1, p.y));
}

/** Credit a hit on `victim` to `by` (used by collisions, ghosts and hazards). */
export function hitPlayer(w: World, victim: Entity<PlayerData>, by: string): void {
  if (by && by !== victim.id) { victim.data.h = by; victim.data.ht = w.tick; }
  victim.data.n++;
}

/** Equal-mass collision between two living players: exchange speed along the contact line. */
function collide(w: World, a: Entity<PlayerData>, b: Entity<PlayerData>): void {
  let dx = b.x - a.x, dy = b.y - a.y;
  const rr = a.r + b.r;
  const d2 = dx * dx + dy * dy;
  if (d2 >= rr * rr) return;
  let d = Math.sqrt(d2);
  if (d < 0.0001) { dx = 1; dy = 0; d = 1; }
  const nx = dx / d, ny = dy / d;
  const depth = rr - (d2 < 0.00000001 ? 0 : d);
  a.x -= nx * depth / 2; a.y -= ny * depth / 2;
  b.x += nx * depth / 2; b.y += ny * depth / 2;
  const van = a.vx * nx + a.vy * ny;
  const vbn = b.vx * nx + b.vy * ny;
  const approach = van - vbn;
  if (approach <= 0) return;
  // Speed decides: slow bumps are soft shoves, fast impacts (rams, flying bodies) bounce hard.
  const fast = Math.max(0, Math.min(1, (approach - config.walkSpeed) / (config.walkSpeed * 1.5)));
  const e = config.bumpBounce + (config.dashBounce - config.bumpBounce) * fast;
  const j = ((1 + e) / 2) * approach;
  a.vx -= nx * j; a.vy -= ny * j;
  b.vx += nx * j; b.vy += ny * j;
  if (j < config.hitMin) return;
  // The faster one toward the other is the attacker; head-on dashers credit each other.
  const aTo = van, bTo = -vbn;
  if (aTo >= bTo * 0.7) hitPlayer(w, b, a.id);
  if (bTo >= aTo * 0.7) hitPlayer(w, a, b.id);
  endDash(a.data); endDash(b.data); // a ram ends on impact
}

function ghostPull(w: World, r: RoundData, g: Entity<PlayerData>, p: Entity<PlayerData>): void {
  const dx = p.x - g.x, dy = p.y - g.y, rr = g.r + p.r;
  if (dx * dx + dy * dy >= rr * rr) return;
  const [ox, oy] = outwardOf(r, p.x, p.y);
  // Cancel inward speed, then yank outward.
  const vn = p.vx * ox + p.vy * oy;
  if (vn < 0) { p.vx -= ox * vn; p.vy -= oy * vn; }
  p.vx += ox * config.ghostPull;
  p.vy += oy * config.ghostPull;
  p.data.c = 0;
  // A player already flying off from a living rival's ram keeps that credit (the ghost only assists).
  const by = p.data.h;
  const rammed = by !== undefined && by !== g.id && w.tick - (p.data.ht ?? 0) <= config.assistTicks && get<PlayerData>(w, by)?.data.s === ALIVE;
  if (rammed) p.data.n++;
  else hitPlayer(w, p, g.id);
  g.data.n++;
  g.data.t = config.ghostCooldown;
  g.vx *= 0.2; g.vy *= 0.2;
}

function fall(w: World, p: Entity<PlayerData>): void {
  const d = p.data;
  d.s = FALLING;
  d.t = config.fallTicks;
  d.c = 0; endDash(d);
  d.o = w.tick;
  const by = d.h && w.tick - (d.ht ?? 0) <= config.creditTicks ? d.h : "";
  if (by) d.h = by;
  else { delete d.h; delete d.ht; }
  const k = by ? get<PlayerData>(w, by) : undefined;
  if (k && k.kind === "player") k.data.k++;
}

// --- join / leave ----------------------------------------------------------------------------------------

function join(w: World, playerId: string): void {
  const re = round(w);
  const r = re.data;
  const used = new Array<number>(config.colors).fill(0);
  for (const o of players(w)) used[o.data.cl % config.colors]++;
  let cl = 0;
  for (let i = 1; i < config.colors; i++) if (used[i] < used[cl]) cl = i;
  const p = spawn<PlayerData>(w, { id: playerId, kind: "player", x: CX, y: CY, r: config.playerR, data: { ...newPlayerData(), cl } });
  if (r.phase === "results") {
    placeGhost(w, r, p); // on the platform with everyone at the next round
    return;
  }
  // Fewer than two on the platform: a new challenger, start a fresh round with everyone.
  if (living(w).filter((o) => o.id !== p.id).length < 2) { startRound(w, re); return; }
  if (ROUND_TICKS - r.ticksLeft < config.lateJoinTicks) {
    const [c, s] = sinCos(random(w) * TAU);
    const rr = r.R * (0.3 + 0.4 * random(w));
    placeAlive(p, CX + c * rr, CY + s * rr);
    r.start++;
    r.R0 = r.R = platformRadius(players(w).length);
    return;
  }
  placeGhost(w, r, p);
}

// --- bots ----------------------------------------------------------------------------------------------------

const IDLE: Input = { dx: 0, dy: 0, action: false };

function toward(fromX: number, fromY: number, x: number, y: number, action = false): Input {
  const dx = x - fromX, dy = y - fromY, l = len(dx, dy);
  if (l < 2) return { dx: 0, dy: 0, action };
  return { dx: dx / l, dy: dy / l, action };
}

/** Distance a dash of this charge travels (roughly), for bots. */
function dashReach(c: number): number {
  const power = (Math.max(config.chargeMin, c) - config.chargeMin) / (config.chargeMax - config.chargeMin);
  const v = config.dashMin + (config.dashMax - config.dashMin) * power;
  return v * config.dashTicks * 0.9 + (v * (1 - config.dashDrag) ** config.dashTicks) / config.knockDrag * 0.8;
}

function ghostBot(w: World, r: RoundData, me: Entity<PlayerData>, n: number): Input {
  // Hunt the living player nearest the edge (and nearest me); else patrol the ring.
  let best: Entity<PlayerData> | null = null, bs = Infinity;
  for (const p of living(w)) {
    if (p.data.t > 0) continue;
    const e = edgeOf(r, p.x, p.y);
    if (e > 110) continue;
    const s = len(p.x - me.x, p.y - me.y) + e * 3 + (hash(n, p.id.length, Math.floor(w.tick / 45)) % 60);
    if (s < bs) { bs = s; best = p; }
  }
  if (best && me.data.t <= 0) {
    const [ox, oy] = outwardOf(r, best.x, best.y);
    const dist = len(best.x - me.x, best.y - me.y);
    // Lunge (short dash) when close; aim a little ahead of the target.
    const tx = best.x + best.vx * 3 + ox * 4, ty = best.y + best.vy * 3 + oy * 4;
    const lunge = dist < 110 && (w.tick + n) % 4 !== 0 && me.data.cd <= 0 && me.data.c < 3;
    return toward(me.x, me.y, tx, ty, lunge);
  }
  // Patrol: circle around the platform at the edge, direction by bot number, turning now and then.
  const [ox, oy] = outwardOf(r, me.x, me.y);
  const dir = (hash(n, Math.floor((w.tick + n * 37) / 120)) & 1) ? 1 : -1;
  const e = edgeOf(r, me.x, me.y);
  const radial = e < -40 ? -0.6 : e > -10 ? 0.6 : 0;
  return { dx: -oy * dir - ox * radial, dy: ox * dir - oy * radial, action: false };
}

function aliveBot(w: World, r: RoundData, me: Entity<PlayerData>, n: number): Input {
  const d = me.data;
  const e = edgeOf(r, me.x, me.y);
  const [ox, oy] = outwardOf(r, me.x, me.y);
  const bucket = Math.floor((w.tick + n * 13) / 45);
  // Personality: how much room a bot keeps from the edge; now and then it gets careless (falls sometimes).
  const careless = hash(n, bucket, r.round) % 100 < 7;
  const caution = careless ? 12 : 26 + (hash(n, 7) % 4) * 10;
  const vOut = me.vx * ox + me.vy * oy;
  const projected = e - Math.max(0, vOut) * 7;
  if (projected < caution && d.c <= 0) {
    // Back off the edge (a rescue dash inward when flying out fast).
    const panic = vOut > 6 && d.cd <= 0 && !careless && hash(n, 5) % 3 !== 0;
    return { dx: -ox, dy: -oy, action: panic };
  }
  if (projected < caution * 0.6 && d.c > 0) return { dx: -ox, dy: -oy, action: false }; // release inward

  // Target: rivals near the edge and near me, re-picked every 3 s (with a per-bot bias).
  let target: Entity<PlayerData> | null = null, ts = Infinity;
  for (const p of living(w)) {
    if (p.id === me.id || p.data.t > 0) continue;
    const dist = len(p.x - me.x, p.y - me.y);
    const pe = edgeOf(r, p.x, p.y);
    const s = dist + pe * 0.9 + (hash(n, bucket, p.id.charCodeAt(p.id.length - 1), p.id.length) % 90);
    if (s < ts) { ts = s; target = p; }
  }
  if (!target) return toward(me.x, me.y, CX, CY);

  // Dodge: a nearby rival charging at me -> side-step (or counter-charge if brave).
  const alert = hash(n, bucket, 4) % 100 < 45; // bots only sometimes notice
  for (const p of living(w)) {
    if (!alert) break;
    if (p.id === me.id || p.data.c < 4) continue;
    const dx = me.x - p.x, dy = me.y - p.y, dist = len(dx, dy);
    if (dist > 170 || dist < 1) continue;
    if ((p.data.fx * dx + p.data.fy * dy) / dist < 0.85) continue;
    if (hash(n, 3) % 3 === 0 && d.cd <= 0 && d.c < config.chargeMax) return toward(me.x, me.y, p.x, p.y, true);
    if (d.c > 0) break;
    const side = hash(n, bucket) & 1 ? 1 : -1;
    let sx = -dy / dist * side, sy = dx / dist * side;
    if (edgeOf(r, me.x + sx * 40, me.y + sy * 40) < caution) { sx = -sx; sy = -sy; }
    return { dx: sx, dy: sy, action: false };
  }

  const [tox, toy] = outwardOf(r, target.x, target.y);
  const dx = target.x - me.x, dy = target.y - me.y, dist = len(dx, dy);
  // Am I between the target and the centre (so a ram sends it outward)?
  const behind = dist > 1 ? (dx * tox + dy * toy) / dist : 0;
  const aimX = target.x + target.vx * 4, aimY = target.y + target.vy * 4;
  if (d.c > 0) {
    // Charging: enough power to send the target over its edge (more the farther it is from it), and
    // the reach to get there. Too close for a run-up: back off while charging.
    const te = edgeOf(r, target.x, target.y);
    const want = Math.min(config.chargeMax, Math.max(config.chargeMin + 3, Math.round((te / r.R) * config.chargeMax * 1.3)));
    const ready = (d.c >= want && dashReach(d.c) >= dist + 30) || d.c >= config.chargeMax;
    const tooFar = dist > dashReach(config.chargeMax) + 60;
    if (!ready && !tooFar && dist < 55) {
      const back = toward(me.x, me.y, me.x - dx + tox * 0, me.y - dy, true);
      if (edgeOf(r, me.x - dx / Math.max(1, dist) * 40, me.y - dy / Math.max(1, dist) * 40) > caution) return back;
    }
    return toward(me.x, me.y, aimX, aimY, !(ready || tooFar));
  }
  const gap = 60 + (hash(n, 11) % 40);
  // Near the edge: get to its inner side first. In the middle: just go for it.
  const nearEdge = edgeOf(r, target.x, target.y) < r.R * 0.5;
  if (nearEdge && behind < 0.35 && dist > 50) {
    // Walk around to the inner side of the target.
    return toward(me.x, me.y, target.x - tox * gap, target.y - toy * gap);
  }
  // Size each other up for a moment at round start (a different moment per bot).
  const warm = config.roundSeconds * HZ - r.ticksLeft < config.protectTicks + 30 + (hash(n, 9) % 45);
  if (!warm && dist < dashReach(config.chargeMax) - 20 && d.cd <= 0 && d.t <= 0) {
    // Charging slows me: only start when it will not carry me over the edge on a miss (unless careless).
    const ux = dx / Math.max(1, dist), uy = dy / Math.max(1, dist);
    const land = edgeOf(r, me.x + ux * (dist + 60), me.y + uy * (dist + 60));
    if (careless || land > -20 || behind > 0.6) return toward(me.x, me.y, aimX, aimY, true);
  }
  return toward(me.x, me.y, target.x - tox * gap * 0.6, target.y - toy * gap * 0.6);
}

/** Bot input: a pure function of the world (no RNG): the living hunt rivals near the edge, ghosts hunt the edge. */
export function botInput(w: World, id: string, n: number): Input {
  const me = get<PlayerData>(w, id);
  const re = get<RoundData>(w, ROUND_ID);
  if (!me || !re || re.data.phase !== "play") return IDLE;
  if (me.data.s === GHOST) return ghostBot(w, re.data, me, n);
  if (me.data.s !== ALIVE) return IDLE;
  if (me.data.t > 0) {
    // Spawn protection: drift a little so the crowd starts moving.
    const [c, s] = sinCos(hash(n, re.data.round) % 628 / 100);
    return { dx: c * 0.6, dy: s * 0.6, action: false };
  }
  return aliveBot(w, re.data, me, n);
}

// --- step ------------------------------------------------------------------------------------------------------

function quantize<D extends object>(e: Entity<D>): void {
  e.x = q1(e.x); e.y = q1(e.y); e.vx = q1(e.vx); e.vy = q1(e.vy);
}

export function step(w: World, inputs: Readonly<Record<string, Input>>): void {
  const re = round(w);
  const r = re.data;
  const all = players(w);
  if (r.phase === "results") {
    for (const p of all) {
      p.vx = 0; p.vy = 0;
      if (p.data.s === FALLING && --p.data.t <= 0) { p.data.s = GHOST; p.data.t = 0; clampGhost(r, p); }
    }
    if (--r.ticksLeft <= 0) startRound(w, re);
    return;
  }

  // Platform shrinks in the last seconds.
  if (r.ticksLeft < SHRINK_TICKS) {
    const k = r.ticksLeft / SHRINK_TICKS;
    r.R = q(r.R0 * (config.shrinkTo + (1 - config.shrinkTo) * k));
  } else r.R = r.R0;

  for (const p of all) {
    const d = p.data;
    const inp = inputs[p.id];
    const [sx, sy] = stick(inp);
    if (sx || sy) {
      const l = len(sx, sy);
      d.fx = q1(sx / l); d.fy = q1(sy / l);
    }
    if (d.cd > 0) d.cd--;
    if (d.s === FALLING) {
      p.vx *= 0.6; p.vy *= 0.6;
      p.x += p.vx; p.y += p.vy;
      if (--d.t <= 0) { d.s = GHOST; d.t = 0; clampGhost(r, p); }
      continue;
    }
    if (d.s === GHOST) {
      if (d.t > 0) d.t--;
      dashInput(p, inp, sx, sy);
      walk(p, sx, sy, config.ghostSpeed, config.ghostAccel, config.ghostAccel);
      p.x += p.vx; p.y += p.vy;
      clampGhost(r, p);
      continue;
    }
    // Alive
    if (d.t > 0) d.t--;
    dashInput(p, inp, sx, sy);
    const top = config.walkSpeed * (d.c > 0 ? config.chargeWalk : 1);
    walk(p, sx, sy, top, config.walkAccel, config.walkFriction);
  }

  // Move the living in substeps so fast rams never tunnel through anyone, colliding living,
  // unprotected players each substep (in insertion order: deterministic).
  const moving = all.filter((p) => p.data.s === ALIVE);
  const alive = moving.filter((p) => p.data.t <= 0);
  let fastest = 0;
  for (const p of moving) fastest = Math.max(fastest, Math.abs(p.vx), Math.abs(p.vy));
  const subs = Math.min(5, Math.max(1, Math.ceil((fastest * 2) / config.playerR)));
  for (let k = 0; k < subs; k++) {
    for (const p of moving) { p.x += p.vx / subs; p.y += p.vy / subs; }
    for (let i = 0; i < alive.length; i++) {
      const a = alive[i];
      for (let j = i + 1; j < alive.length; j++) {
        const b = alive[j];
        if (Math.abs(b.x - a.x) < a.r + b.r && Math.abs(b.y - a.y) < a.r + b.r) collide(w, a, b);
      }
    }
  }
  // Ghosts pull living players they touch on the edge.
  for (const g of all) {
    if (g.data.s !== GHOST || g.data.t > 0) continue;
    for (const p of alive) {
      if (p.data.s !== ALIVE) continue;
      ghostPull(w, r, g, p);
      if (g.data.t > 0) break;
    }
  }

  for (const h of bodies<HazardData>(w, "hazard")) HAZARD_TYPES.find((t) => t.name === h.data.type)?.step(w, h, re, all);

  // Falls: centre off the platform.
  for (const p of all) if (p.data.s === ALIVE && edgeOf(r, p.x, p.y) < 0) fall(w, p);

  for (const p of all) quantize(p);
  r.ticksLeft--;
  const left = all.filter((p) => p.data.s === ALIVE).length;
  // Final duel: with two left the clock jumps to just before the shrink, so it never drags on.
  const duelTicks = (config.shrinkSeconds + config.duelLeadSeconds) * HZ;
  if (left === 2 && r.start >= 4 && r.ticksLeft > duelTicks) r.ticksLeft = duelTicks;
  if ((r.start >= 2 && left <= 1) || r.ticksLeft <= 0) endRound(w, re);
}

export const rules: GameRules = {
  arena: ARENA,
  init(w) {
    round(w);
  },
  join(w, playerId) {
    join(w, playerId);
  },
  leave(w, playerId) {
    despawn(w, playerId);
  },
  bot: botInput,
  step,
};
