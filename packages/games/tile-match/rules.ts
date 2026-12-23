// Agent-editable rules. Pure functions only. See guard script for banned APIs.
//
// GAME: TILE MATCH. Massive multiplayer tile-matching where the players are the tiles.
// - Top-down open arena (a rectangle centred in the scene; its size scales with the player count).
// - Every player is a tile with one colour (and a matching shape icon: COLORS). The number of colours in
//   play scales with the player count (about players / 3, clamped to 2..5), so a trio is always possible.
// - POP: when 3 or more tiles of one colour touch each other (a connected group through contact), they pop.
//   The tile whose contact completed the group (the newest arrival: the member whose own group was the
//   smallest the tick before) scores 3, plus 1 per member beyond 3; every other member scores 1.
//   A pop sends a shockwave that knocks nearby tiles away (which can knock a third into another pair!).
// - Popped tiles are out for 1 s (halfway through they move to their respawn spot, where the client shows a
//   marker in the new colour), then respawn with a NEW colour (weighted toward colours with few tiles, so every
//   colour keeps enough tiles for trios) and 1 s of protection (ghost: cannot be pushed, cannot pop, passes
//   through tiles).
// - Controls: move (dx/dy, snappy with a little glide; tiles push each other softly). Action = SHOVE: a short
//   lunge (~75 px) that knocks whoever it hits far away (stunned, no control for a moment). 2 s cooldown.
//   Without stick input the shove aims at the nearest tile. Use it to split another colour's pair, to knock a
//   rival away from a pair, or to dash in and steal a trio.
// - Degenerate play is handled: standing still or hugging a wall scores little (others complete you for 1 point
//   at most, the completer takes 3); pairs can be shoved apart; colours rebalance on respawn; the final squeeze
//   pushes everyone together. Headless: idle / wall-hugging tiles score ~5 vs a median of ~20.
// - Tension: a pair waits for a third and ANYONE of that colour can close it and take the 3; other colours
//   shove pairs apart. No sizes, levels or upgrades: a newcomer is exactly as strong as the leader.
// - Round: 120 s (the walls close in during the last 20 s: the final squeeze), then 5 s of results
//   ("<name> wins with 21!"), then a new round. Most points wins. No roles.
// - Extensible lists for chat features: COLORS (tile colours + shapes), TILE_KINDS (special tiles, e.g. the
//   rainbow tile that matches any colour), ARENA_MODS (arena layouts / modifiers) built from FEATURE_TYPES
//   (static arena features such as bumpers).
//
// State: the round entity (id "round") holds the arena rect, colour count, features and a short feed of
// recent pops (flat int arrays, so the world stays small). Players are kind "player", entity id === player id.
import { bodies, despawn, get, random, spawn, type Entity, type GameRules, type Input, type World } from "@tcg/shared";
import { config } from "./config.js";

// --- extensible lists --------------------------------------------------------------------------------

export interface TileColor {
  name: string; // shown in the HUD ("You are BLUE")
  hex: string; // fill colour
  shape: "circle" | "diamond" | "triangle" | "star" | "square" | "hex"; // icon drawn on the tile (colour-blind safe)
  glyph: string; // text form of the shape for HUD lines
}

/** Tile colours, in the order they come into play as the room grows (up to config.maxColors). */
export const COLORS: TileColor[] = [
  { name: "RED", hex: "#ff4f64", shape: "circle", glyph: "●" },
  { name: "BLUE", hex: "#3a9bff", shape: "diamond", glyph: "◆" },
  { name: "GREEN", hex: "#36d67e", shape: "triangle", glyph: "▲" },
  { name: "YELLOW", hex: "#ffc928", shape: "star", glyph: "★" },
  { name: "PURPLE", hex: "#b06cff", shape: "square", glyph: "■" },
];

export interface TileKind {
  name: string;
  weight: number; // relative chance at a respawn (the plain tile has weight 1)
  minPlayers: number; // only handed out in rooms at least this big
  maxShare: number; // at most this share of the room (but at least 1 tile) holds this kind at once (0..1)
  wild: boolean; // matches every colour: links with any tile and completes any group
  points: number; // extra points when this tile is the completer of a pop
}

/** Special tiles. Index 0 must stay the plain tile. Day one: plain + a rare rainbow tile. */
export const TILE_KINDS: TileKind[] = [
  { name: "plain", weight: 1, minPlayers: 0, maxShare: 1, wild: false, points: 0 },
  { name: "rainbow", weight: 0.05, minPlayers: 8, maxShare: 0.08, wild: true, points: 0 },
];

export interface FeatureType {
  name: string;
  solid: boolean; // tiles bounce off it
  kick: number; // px per tick a tile leaves it with after touching (solid features)
  stun: number; // ticks without control after a kick
  /** Optional effect while a tile overlaps it (non-solid zones, e.g. a colour-swap zone). */
  touch?(w: World, p: Entity<PlayerData>, r: RoundData): void;
}

/** Static arena features. A feature in the round entity is [type index, u, v, radius] with u, v in 0..1000
 *  of the arena rect, so features move with the arena when it grows or squeezes. */
export const FEATURE_TYPES: FeatureType[] = [{ name: "bumper", solid: true, kick: 11, stun: 5 }];

export interface ArenaMod {
  name: string;
  weight: number;
  minPlayers: number;
  /** Features for a fresh round, flat [type, u, v, r]*. May use random(w). */
  build(w: World, players: number): number[];
}

/** Arena layouts, one picked per round. */
export const ARENA_MODS: ArenaMod[] = [
  { name: "open", weight: 1, minPlayers: 0, build: () => [] },
  {
    name: "bumpers",
    weight: 1,
    minPlayers: 0,
    build: (w, n) => {
      // A few round bumpers: pinball kicks, cover for pairs, and something to shove rivals into.
      const out: number[] = [];
      const count = Math.min(9, 3 + Math.floor(n / 12));
      const pts: Array<[number, number]> = [[500, 500], [250, 300], [750, 700], [250, 700], [750, 300], [500, 200], [500, 800], [120, 500], [880, 500]];
      const flip = random(w) < 0.5;
      for (let i = 0; i < count; i++) {
        const [u, v] = pts[i];
        out.push(0, flip ? 1000 - u : u, v, 26);
      }
      return out;
    },
  },
];

// --- entity data ---------------------------------------------------------------------------------------

export interface PlayerData {
  // Short keys: the whole world goes to every client every tick (budget: < 8 KB at 40 players).
  c: number; // colour index into COLORS (ignored for wild kinds)
  k: number; // tile kind index into TILE_KINDS
  score: number; // points this round
  t: number; // trios: pops this tile completed this round
  cd: number; // ticks until the next shove
  m: number; // motion: > 0 = lunging (shove dash) for m more ticks, < 0 = stunned (knocked back, no control) for -m ticks
  pr: number; // ticks of spawn protection left (ghost: no push, no pop)
  d: number; // ticks until respawn while popped (0 = in play)
  g: number; // size of the own same-colour group last tick (1 = alone)
}

export interface RoundData {
  phase: "play" | "results";
  ticksLeft: number;
  round: number;
  winner: string; // most points at the end of the last round ("" = nobody scored)
  winScore: number;
  bw: number; // base arena size for this round (before the squeeze)
  bh: number;
  x: number; // current arena rect (scene coordinates)
  y: number;
  w: number;
  h: number;
  colors: number; // colours in play
  mod: number; // ARENA_MODS index
  feats: number[]; // flat [type, u, v, r]*
  pops: number[]; // recent pops, flat [seq, tick, x, y, col, size, completer score]*
  popSeq: number;
}

export const ROUND_ID = "round";
export const POP_FIELDS = 7;
export const FEAT_FIELDS = 4;
export const ARENA = { w: config.sceneW, h: config.sceneH };

// --- helpers -------------------------------------------------------------------------------------------

const snap = (v: number) => Math.round(v * 10) / 10;
const clampN = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

function pickWeighted<T extends { weight: number }>(w: World, list: readonly T[]): number {
  let total = 0;
  for (const t of list) total += t.weight;
  let roll = random(w) * total;
  for (let i = 0; i < list.length; i++) {
    roll -= list[i].weight;
    if (roll < 0) return i;
  }
  return list.length - 1;
}

export function players(w: World): Entity<PlayerData>[] {
  return bodies<PlayerData>(w, "player");
}

export const isWild = (d: PlayerData) => TILE_KINDS[d.k]?.wild === true;
/** In play and linkable: not popped, not protected. */
export const live = (p: Entity<PlayerData>) => p.data.d <= 0 && p.data.pr <= 0;

/** Colours in play for this many players. */
export function colorsFor(n: number): number {
  return clampN(Math.floor(n / config.playersPerColor), config.minColors, Math.min(config.maxColors, COLORS.length));
}

/** Arena size (before the squeeze) for this many players. */
export function arenaSizeFor(n: number): { w: number; h: number } {
  const area = Math.max(1, n) * config.areaPerPlayer;
  const w = clampN(Math.sqrt(area * config.aspect), config.minArenaW, config.sceneW - 40);
  const h = clampN(w / config.aspect, config.minArenaH, config.sceneH - 40);
  return { w: Math.round(w), h: Math.round(h) };
}

function squeezeOf(r: RoundData): number {
  const t = config.squeezeSeconds * config.tickHz;
  if (r.phase !== "play" || r.ticksLeft >= t) return 1;
  return 1 - (1 - config.squeezeTo) * (1 - r.ticksLeft / t);
}

function setRect(r: RoundData): void {
  const s = squeezeOf(r);
  r.w = Math.round(r.bw * s);
  r.h = Math.round(r.bh * s);
  r.x = Math.round((config.sceneW - r.w) / 2);
  r.y = Math.round((config.sceneH - r.h) / 2);
}

/** Features in scene coordinates: [type, x, y, r]. */
export function featuresOf(r: RoundData): Array<{ type: number; x: number; y: number; r: number }> {
  const out: Array<{ type: number; x: number; y: number; r: number }> = [];
  for (let i = 0; i + FEAT_FIELDS <= r.feats.length; i += FEAT_FIELDS) {
    out.push({ type: r.feats[i], x: r.x + (r.feats[i + 1] / 1000) * r.w, y: r.y + (r.feats[i + 2] / 1000) * r.h, r: r.feats[i + 3] });
  }
  return out;
}

export function touching(a: { x: number; y: number; r: number }, b: { x: number; y: number; r: number }): boolean {
  const dx = b.x - a.x, dy = b.y - a.y, rr = a.r + b.r + config.touchSlop;
  return dx * dx + dy * dy < rr * rr;
}

/** Do these two tiles link (same colour, or one is wild)? */
export function links(a: PlayerData, b: PlayerData): boolean {
  return isWild(a) || isWild(b) || a.c === b.c;
}

export interface Group {
  col: number;
  members: Entity<PlayerData>[];
}

/**
 * Same-colour groups as they stand now: for every colour in play, the connected components of live
 * tiles of that colour (wild tiles count for every colour) that touch. A component needs at least one
 * tile of the colour itself. Pure: used by the rules and by the bots.
 */
export function groupsOf(colors: number, list: Entity<PlayerData>[]): Group[] {
  const out: Group[] = [];
  const wild = list.filter((p) => live(p) && isWild(p.data));
  for (let c = 0; c < colors; c++) {
    const nodes = list.filter((p) => live(p) && !isWild(p.data) && p.data.c === c);
    if (!nodes.length) continue;
    const all = wild.length ? nodes.concat(wild) : nodes;
    const parent = all.map((_, i) => i);
    const find = (i: number): number => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
    for (let i = 0; i < all.length; i++) {
      for (let j = i + 1; j < all.length; j++) {
        if (touching(all[i], all[j])) { const a = find(i), b = find(j); if (a !== b) parent[b < a ? a : b] = b < a ? b : a; }
      }
    }
    const comps = new Map<number, Entity<PlayerData>[]>();
    for (let i = 0; i < all.length; i++) {
      const root = find(i);
      const g = comps.get(root);
      if (g) g.push(all[i]);
      else comps.set(root, [all[i]]);
    }
    for (const members of comps.values()) if (members.some((m) => !isWild(m.data))) out.push({ col: c, members });
  }
  return out;
}

/** Size of the biggest group each player is in (1 = alone). */
export function groupSizes(groups: Group[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const g of groups) for (const p of g.members) m.set(p.id, Math.max(m.get(p.id) ?? 1, g.members.length));
  return m;
}

// --- round ---------------------------------------------------------------------------------------------

function round(w: World): Entity<RoundData> {
  let r = get<RoundData>(w, ROUND_ID);
  if (!r) {
    const size = arenaSizeFor(0);
    r = spawn<RoundData>(w, {
      id: ROUND_ID,
      kind: "round",
      x: config.sceneW / 2,
      y: config.sceneH / 2,
      r: 1,
      data: {
        phase: "play", ticksLeft: config.roundSeconds * config.tickHz, round: 1, winner: "", winScore: 0,
        bw: size.w, bh: size.h, x: 0, y: 0, w: size.w, h: size.h, colors: config.minColors, mod: 0, feats: [], pops: [], popSeq: 0,
      },
    });
    setRect(r.data);
  }
  return r;
}

/** A colour for a (re)spawning tile: colours with few tiles are much more likely, so trios stay possible. */
export function pickColor(w: World, r: RoundData, me: string): number {
  const counts = new Array<number>(r.colors).fill(0);
  for (const p of players(w)) if (p.id !== me && !isWild(p.data) && p.data.c < r.colors) counts[p.data.c]++;
  const weights = counts.map((c) => ({ weight: 1 / ((1 + c) * (1 + c)) }));
  return pickWeighted(w, weights);
}

function pickKind(w: World, me: string): number {
  const all = players(w);
  const n = all.length;
  const avail = TILE_KINDS.map((k, i) => {
    if (i === 0) return { weight: k.weight };
    if (n < k.minPlayers || k.weight <= 0) return { weight: 0 };
    const have = all.filter((p) => p.id !== me && p.data.k === i).length;
    return { weight: have + 1 > Math.max(1, Math.floor(n * k.maxShare)) ? 0 : k.weight };
  });
  return pickWeighted(w, avail);
}

/** A free spot: the best of a few random candidates, far from everyone and further from its own colour. */
export function freeSpot(w: World, r: RoundData, me: string, col: number): { x: number; y: number } {
  const m = config.playerR + 12;
  const others = players(w).filter((p) => p.id !== me && p.data.d <= RELOCATE_AT);
  const feats = featuresOf(r);
  let best = { x: r.x + r.w / 2, y: r.y + r.h / 2 }, bestScore = -Infinity;
  for (let k = 0; k < 14; k++) {
    const x = r.x + m + random(w) * (r.w - 2 * m);
    const y = r.y + m + random(w) * (r.h - 2 * m);
    let s = 1e9;
    for (const o of others) {
      const d = Math.sqrt((o.x - x) * (o.x - x) + (o.y - y) * (o.y - y));
      s = Math.min(s, !isWild(o.data) && o.data.c === col ? d * 0.5 : d);
    }
    for (const f of feats) s = Math.min(s, Math.sqrt((f.x - x) * (f.x - x) + (f.y - y) * (f.y - y)) - f.r);
    if (s > bestScore) { bestScore = s; best = { x, y }; }
  }
  return { x: snap(best.x), y: snap(best.y) };
}

/** Popped tiles move to their respawn spot halfway through the respawn wait (the client shows a marker). */
export const RELOCATE_AT = Math.ceil(config.respawnTicks / 2);

/** New colour, kind and spot for a tile. It stays popped (if it is) until its respawn wait is over. */
function relocate(w: World, r: RoundData, p: Entity<PlayerData>, col?: number): void {
  const d = p.data;
  d.k = col === undefined ? pickKind(w, p.id) : 0;
  d.c = col ?? pickColor(w, r, p.id);
  const s = freeSpot(w, r, p.id, d.c);
  p.x = s.x;
  p.y = s.y;
  p.vx = 0;
  p.vy = 0;
  d.m = 0;
  d.g = 1;
}

/** Into play: protected for a moment. */
function respawn(p: Entity<PlayerData>): void {
  p.data.d = 0;
  p.data.pr = config.protectTicks;
  p.data.m = 0;
  p.data.g = 1;
}

function placePlayer(w: World, r: RoundData, p: Entity<PlayerData>, col?: number): void {
  relocate(w, r, p, col);
  respawn(p);
}

function targetCount(w: World): number {
  return players(w).length;
}

function startRound(w: World, re: Entity<RoundData>): void {
  const r = re.data;
  const list = players(w);
  const n = list.length;
  const size = arenaSizeFor(n);
  r.phase = "play";
  r.ticksLeft = config.roundSeconds * config.tickHz;
  r.round++;
  r.winner = "";
  r.winScore = 0;
  r.bw = size.w;
  r.bh = size.h;
  r.colors = colorsFor(n);
  const mods = ARENA_MODS.map((m) => ({ weight: n >= m.minPlayers ? m.weight : 0 }));
  r.mod = pickWeighted(w, mods);
  r.feats = ARENA_MODS[r.mod].build(w, n);
  r.pops = [];
  setRect(r);
  // Balanced colours to start: deal them round-robin in a shuffled order.
  const order = list.map((p) => ({ p, k: random(w) })).sort((a, b) => a.k - b.k || (a.p.id < b.p.id ? -1 : 1));
  order.forEach(({ p }, i) => {
    const d = p.data;
    d.score = 0;
    d.t = 0;
    d.cd = 0;
    placePlayer(w, r, p, i % r.colors);
  });
}

function endRound(w: World, re: Entity<RoundData>): void {
  const r = re.data;
  let best: Entity<PlayerData> | null = null;
  for (const p of players(w)) {
    if (p.data.score <= 0) continue;
    if (!best || p.data.score > best.data.score || (p.data.score === best.data.score && p.data.t > best.data.t)) best = p;
  }
  r.winner = best ? best.id : "";
  r.winScore = best ? best.data.score : 0;
  r.phase = "results";
  r.ticksLeft = config.resultsSeconds * config.tickHz;
  r.pops = [];
  for (const p of players(w)) { p.vx = 0; p.vy = 0; p.data.m = 0; }
}

// --- movement ------------------------------------------------------------------------------------------

function stick(inp: Input | undefined): { x: number; y: number; m: number } {
  let x = Number.isFinite(inp?.dx) ? (inp!.dx as number) : 0;
  let y = Number.isFinite(inp?.dy) ? (inp!.dy as number) : 0;
  let m = Math.sqrt(x * x + y * y);
  if (m < config.stickDeadZone) return { x: 0, y: 0, m: 0 };
  if (m > 1) { x /= m; y /= m; m = 1; }
  return { x, y, m };
}

/** Shove direction: the stick, else the nearest tile within reach (auto-aim), else where the tile glides, else down. */
function shoveDir(p: Entity<PlayerData>, s: { x: number; y: number; m: number }, list: Entity<PlayerData>[]): { x: number; y: number } {
  if (s.m > 0) return { x: s.x / s.m, y: s.y / s.m };
  let best: Entity<PlayerData> | null = null, bd = config.autoAimRange * config.autoAimRange;
  for (const o of list) {
    if (o === p || !live(o)) continue;
    const d2 = (o.x - p.x) * (o.x - p.x) + (o.y - p.y) * (o.y - p.y);
    if (d2 < bd) { bd = d2; best = o; }
  }
  if (best) { const d = Math.sqrt(bd) || 1; return { x: (best.x - p.x) / d, y: (best.y - p.y) / d }; }
  const v = Math.sqrt(p.vx * p.vx + p.vy * p.vy);
  return v > 0.5 ? { x: p.vx / v, y: p.vy / v } : { x: 0, y: 1 };
}

function movePlayer(p: Entity<PlayerData>, inp: Input | undefined, list: Entity<PlayerData>[]): void {
  const d = p.data;
  const s = stick(inp);
  if (d.cd > 0) d.cd--;
  if (d.m > 0) {
    d.m--;
  } else if (d.m < 0) {
    d.m++;
    p.vx *= 1 - config.stunDrag;
    p.vy *= 1 - config.stunDrag;
  } else {
    p.vx += (s.x * config.moveSpeed - p.vx) * config.accel;
    p.vy += (s.y * config.moveSpeed - p.vy) * config.accel;
    if (inp?.action && d.cd <= 0 && d.pr <= 0) {
      const dir = shoveDir(p, s, list);
      p.vx = dir.x * config.lungeSpeed;
      p.vy = dir.y * config.lungeSpeed;
      d.m = config.lungeTicks;
      d.cd = config.shoveCooldownTicks;
    }
  }
  p.x += p.vx;
  p.y += p.vy;
}

function confineTo(p: { x: number; y: number; r: number; vx: number; vy: number }, r: RoundData): void {
  const b = config.wallBounce;
  if (p.x - p.r < r.x) { p.x = r.x + p.r; if (p.vx < 0) p.vx = -p.vx * b; }
  else if (p.x + p.r > r.x + r.w) { p.x = r.x + r.w - p.r; if (p.vx > 0) p.vx = -p.vx * b; }
  if (p.y - p.r < r.y) { p.y = r.y + p.r; if (p.vy < 0) p.vy = -p.vy * b; }
  else if (p.y + p.r > r.y + r.h) { p.y = r.y + r.h - p.r; if (p.vy > 0) p.vy = -p.vy * b; }
}

function hitFeatures(w: World, r: RoundData, p: Entity<PlayerData>, feats: ReturnType<typeof featuresOf>): void {
  for (const f of feats) {
    const t = FEATURE_TYPES[f.type];
    if (!t) continue;
    let dx = p.x - f.x, dy = p.y - f.y;
    const rr = p.r + f.r;
    const d2 = dx * dx + dy * dy;
    if (d2 >= rr * rr) continue;
    if (t.touch) t.touch(w, p, r);
    if (!t.solid) continue;
    let dist = Math.sqrt(d2);
    if (dist < 0.001) { dx = 1; dy = 0; dist = 1; }
    const nx = dx / dist, ny = dy / dist;
    p.x = f.x + nx * rr;
    p.y = f.y + ny * rr;
    if (t.kick > 0) {
      p.vx = nx * t.kick;
      p.vy = ny * t.kick;
      p.data.m = Math.min(p.data.m, 0, -t.stun);
    }
  }
}

/** Shove hits, then soft separation between tiles in play (protected and popped tiles pass through). */
function collide(list: Entity<PlayerData>[]): void {
  const solid = list.filter(live);
  // Shoves: a lunging tile knocks every tile it touches this tick, then its lunge ends.
  const hitters: Array<[Entity<PlayerData>, Entity<PlayerData>]> = [];
  for (const a of solid) {
    if (a.data.m <= 0) continue;
    for (const b of solid) if (b !== a && touching(a, b)) hitters.push([a, b]);
  }
  const done = new Set<string>();
  for (const [a, b] of hitters) {
    let nx = b.x - a.x, ny = b.y - a.y;
    const nm = Math.sqrt(nx * nx + ny * ny) || 1;
    nx /= nm; ny /= nm;
    const lm = Math.sqrt(a.vx * a.vx + a.vy * a.vy) || 1;
    let dx = nx * 0.6 + (a.vx / lm) * 0.4, dy = ny * 0.6 + (a.vy / lm) * 0.4;
    const dm = Math.sqrt(dx * dx + dy * dy) || 1;
    dx /= dm; dy /= dm;
    b.vx = dx * config.shovePower;
    b.vy = dy * config.shovePower;
    b.data.m = -config.shoveStunTicks;
    if (!done.has(a.id)) {
      done.add(a.id);
      a.data.m = 0;
      a.vx *= config.lungeRecoil;
      a.vy *= config.lungeRecoil;
    }
  }
  // Soft push apart.
  const k = config.pushShare;
  for (let i = 0; i < solid.length; i++) {
    const a = solid[i];
    for (let j = i + 1; j < solid.length; j++) {
      const b = solid[j];
      let dx = b.x - a.x, dy = b.y - a.y;
      const rr = a.r + b.r;
      const d2 = dx * dx + dy * dy;
      if (d2 >= rr * rr) continue;
      let d = Math.sqrt(d2);
      if (d < 0.001) { dx = 1; dy = 0; d = 1; }
      const nx = dx / d, ny = dy / d;
      const push = (rr - Math.min(d, rr)) * 0.5 * k;
      a.x -= nx * push; a.y -= ny * push;
      b.x += nx * push; b.y += ny * push;
      const vn = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
      if (vn < 0) {
        a.vx += nx * vn * 0.5; a.vy += ny * vn * 0.5;
        b.vx -= nx * vn * 0.5; b.vy -= ny * vn * 0.5;
      }
    }
  }
}

// --- pops ----------------------------------------------------------------------------------------------

/** The member that completed the group: the newest arrival (smallest own group last tick), then the fastest. */
export function completerOf(members: Entity<PlayerData>[]): Entity<PlayerData> {
  let best = members[0];
  for (const m of members) {
    const a = m.data.g, b = best.data.g;
    if (a < b || (a === b && m.vx * m.vx + m.vy * m.vy > best.vx * best.vx + best.vy * best.vy)) best = m;
  }
  return best;
}

function popGroup(w: World, r: RoundData, members: Entity<PlayerData>[], col: number, all: Entity<PlayerData>[]): void {
  const n = members.length;
  const c = completerOf(members);
  let cx = 0, cy = 0;
  for (const m of members) {
    const d = m.data;
    const pts = m === c ? config.completerPoints + config.extraPoints * (n - config.popMin) + (TILE_KINDS[d.k]?.points ?? 0) : config.memberPoints;
    d.score += pts;
    if (m === c) d.t++;
    d.d = config.respawnTicks;
    d.m = 0;
    m.vx = 0;
    m.vy = 0;
    cx += m.x;
    cy += m.y;
  }
  cx /= n;
  cy /= n;
  r.popSeq++;
  r.pops.push(r.popSeq, w.tick, Math.round(cx), Math.round(cy), col, n, config.completerPoints + config.extraPoints * (n - config.popMin) + (TILE_KINDS[c.data.k]?.points ?? 0));
  // Shockwave: knock nearby tiles away from the pop.
  for (const p of all) {
    if (!live(p) || members.includes(p)) continue;
    const dx = p.x - cx, dy = p.y - cy;
    const d = Math.sqrt(dx * dx + dy * dy);
    if (d >= config.shockRadius || d < 0.001) continue;
    const f = config.shockPower * (1 - d / config.shockRadius);
    p.vx += (dx / d) * f;
    p.vy += (dy / d) * f;
    p.data.m = Math.min(p.data.m, 0, -config.shockStunTicks);
  }
}

function resolvePops(w: World, r: RoundData, list: Entity<PlayerData>[]): void {
  const groups = groupsOf(r.colors, list);
  for (const g of groups) {
    const members = g.members.filter((m) => m.data.d <= 0);
    if (members.length >= config.popMin && members.some((m) => !isWild(m.data))) popGroup(w, r, members, g.col, list);
  }
  const sizes = groupSizes(groupsOf(r.colors, list));
  for (const p of list) p.data.g = live(p) ? sizes.get(p.id) ?? 1 : 1;
}

// --- bots ----------------------------------------------------------------------------------------------

function hash(...n: number[]): number {
  let h = 2166136261;
  for (const v of n) h = Math.imul(h ^ (v | 0), 16777619) >>> 0;
  return h;
}

function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0;
  return h;
}

const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.sqrt((a.x - b.x) * (a.x - b.x) + (a.y - b.y) * (a.y - b.y));

/**
 * Bot: four personalities by n (n % 4). 0 = hunter: hovers near lone tiles of its colour and dashes in to
 * complete pairs. 1 = pairer: pairs up eagerly. 2 = denier: shoves other colours' pairs apart when a
 * third is coming. 3 = all-rounder. Everyone joins a same-colour pair it can reach, and lunges into it
 * from close range. Pairs wait (and shove intruders). Pure function of the world.
 */
function botInput(w: World, id: string, n: number): Input {
  const idle: Input = { dx: 0, dy: 0, action: false };
  const me = get<PlayerData>(w, id);
  const re = get<RoundData>(w, ROUND_ID);
  if (!me || !re || re.data.phase !== "play" || me.data.d > 0) return idle;
  const r = re.data;
  const d = me.data;
  const persona = n % 4;
  const list = players(w);
  const groups = groupsOf(r.colors, list);
  const sizes = groupSizes(groups);
  const groupOf = new Map<string, Group>();
  for (const g of groups) for (const m of g.members) if (!groupOf.has(m.id) || g.members.length > groupOf.get(m.id)!.members.length) groupOf.set(m.id, g);
  const mySize = sizes.get(id) ?? 1;
  const wild = isWild(d);
  const mine = (p: Entity<PlayerData>) => p.id !== id && p.data.d <= 0 && (wild || isWild(p.data) || p.data.c === d.c);
  const slot = Math.floor((w.tick + n * 37) / 45); // changes every 3 s, per bot
  let tx = me.x, ty = me.y, speed = 0, action = false;
  let target: Entity<PlayerData> | null = null;

  // Denial: an other-colour pair with a third of its colour closing in nearby: knock the third away.
  const denier = persona === 2 || (persona === 3 && slot % 2 === 0) || (persona === 0 && slot % 4 === 1);
  if (denier && d.cd <= 0 && d.pr <= 0 && mySize < 2) {
    let bestD = persona === 2 ? 260 : 170;
    for (const g of groups) {
      if (g.members.length < 2 || (!wild && g.col === d.c)) continue;
      for (const o of list) {
        if (!live(o) || isWild(o.data) || o.data.c !== g.col || g.members.includes(o)) continue;
        const gap = Math.min(...g.members.map((m) => dist(m, o)));
        if (gap > 140) continue;
        const dm = dist(me, o);
        if (dm < bestD) { bestD = dm; target = o; }
      }
    }
    if (target) {
      tx = target.x + target.vx * 3;
      ty = target.y + target.vy * 3;
      speed = 1;
      if (bestD < 95) action = true;
    }
  }

  if (!target && mySize >= 2) {
    // In a pair: wait for a third. Shove other colours that come too close (they may split us).
    for (const o of list) {
      if (!live(o) || mine(o)) continue;
      const dm = dist(me, o);
      if (dm < me.r + o.r + 24 && d.cd <= 0 && d.pr <= 0 && (persona !== 1 || o.data.m > 0)) {
        tx = o.x; ty = o.y; speed = 1; action = true; target = o;
        break;
      }
    }
    if (!target) {
      // Drift gently toward the nearest lone tile of the colour if it is far, so pairs are not frozen forever.
      let best: Entity<PlayerData> | null = null, bd = 1e9;
      for (const o of list) {
        if (!mine(o) || (groupOf.get(o.id)?.members.includes(me) ?? false)) continue;
        const dm = dist(me, o);
        if (dm < bd) { bd = dm; best = o; }
      }
      if (best && (bd > 220 || slot % 3 === 0)) { tx = best.x; ty = best.y; speed = 0.35; }
      else return idle;
    }
  }

  if (!target && mySize < 2) {
    // Alone: go for the best tile of the own colour. Pairs are worth a detour (completing scores 3).
    let best: Entity<PlayerData> | null = null, bestCost = 1e9, bestIsPair = false;
    for (const o of list) {
      if (!mine(o)) continue;
      const gs = o.data.pr > 0 ? 1 : sizes.get(o.id) ?? 1;
      const cost = dist(me, o) - (gs >= 2 ? 320 : 0) + (o.data.pr > 0 ? 120 : 0) + (hash(n, hashStr(o.id), slot) % 60);
      if (cost < bestCost) { bestCost = cost; best = o; bestIsPair = gs >= 2; }
    }
    if (best) {
      target = best;
      tx = best.x; ty = best.y; speed = 1;
      const dm = dist(me, best);
      if (bestIsPair) {
        // Close enough: dash in to grab the trio before anyone else does.
        if (dm < 110 && dm > me.r + best.r + 6 && d.cd <= 0 && d.pr <= 0 && (persona !== 1 || slot % 2 === 0)) action = true;
      } else {
        // A lone tile: hunters (and patient bots for a while) hover nearby and wait for it to pair up.
        const patient = persona === 0 ? slot % 3 !== 2 : persona === 3 ? slot % 3 === 0 : false;
        if (patient && dm < 150) {
          const ax = (me.x - best.x) / (dm || 1), ay = (me.y - best.y) / (dm || 1);
          tx = best.x + ax * 110; ty = best.y + ay * 110; speed = 0.6;
        }
      }
    } else {
      // Nobody of my colour in play: wander.
      const a = hash(n, slot) % 628 / 100;
      tx = r.x + r.w / 2 + Math.cos(a) * r.w * 0.3;
      ty = r.y + r.h / 2 + Math.sin(a) * r.h * 0.3;
      speed = 0.6;
    }
  }

  let dx = tx - me.x, dy = ty - me.y;
  const dm = Math.sqrt(dx * dx + dy * dy);
  if (dm < 4 && !action) return idle;
  dx /= dm || 1; dy /= dm || 1;
  if (!action) {
    // Steer around other colours and away from walls; a little wobble so bots do not move in lockstep.
    let ax = 0, ay = 0;
    for (const o of list) {
      if (o === me || o === target || !live(o) || mine(o)) continue;
      const ox = me.x - o.x, oy = me.y - o.y;
      const od = Math.sqrt(ox * ox + oy * oy);
      const reach = o.data.m > 0 ? 120 : 60;
      if (od < reach && od > 0.01) { ax += (ox / od) * (1 - od / reach) * 1.4; ay += (oy / od) * (1 - od / reach) * 1.4; }
    }
    // Walls: keep off them, unless the target is right there (a pair in a corner still gets completed).
    const wall = dm < 160 ? 0 : 50;
    if (me.x - r.x < wall) ax += 1 - (me.x - r.x) / wall;
    if (r.x + r.w - me.x < wall) ax -= 1 - (r.x + r.w - me.x) / wall;
    if (me.y - r.y < wall) ay += 1 - (me.y - r.y) / wall;
    if (r.y + r.h - me.y < wall) ay -= 1 - (r.y + r.h - me.y) / wall;
    const wob = ((hash(n, Math.floor(w.tick / 10)) % 100) / 100 - 0.5) * 0.5;
    dx += ax - dy * wob;
    dy += ay + dx * wob;
    const m = Math.sqrt(dx * dx + dy * dy) || 1;
    dx /= m; dy /= m;
  }
  return { dx: snap(dx * speed), dy: snap(dy * speed), action };
}

// --- rules ---------------------------------------------------------------------------------------------

export function newPlayerData(): PlayerData {
  return { c: 0, k: 0, score: 0, t: 0, cd: 0, m: 0, pr: 0, d: 0, g: 1 };
}

function updateArena(w: World, r: RoundData, list: Entity<PlayerData>[]): void {
  // Grow (never shrink) toward the size the current player count needs; the squeeze runs on top.
  const want = arenaSizeFor(targetCount(w));
  if (want.w > r.bw) r.bw = Math.min(want.w, r.bw + config.growPerTick);
  if (want.h > r.bh) r.bh = Math.min(want.h, r.bh + config.growPerTick);
  setRect(r);
  // More players: more colours (new ones fill up through respawns). Fewer: recolour tiles of dropped colours.
  const k = colorsFor(list.length);
  if (k > r.colors) r.colors = k;
  else if (k < r.colors) {
    r.colors = k;
    for (const p of list) if (!isWild(p.data) && p.data.c >= k) p.data.c = pickColor(w, r, p.id);
  }
}

export const rules: GameRules = {
  arena: ARENA,
  init(w) {
    round(w);
  },
  join(w, playerId) {
    const re = round(w);
    const p = spawn<PlayerData>(w, { id: playerId, kind: "player", r: config.playerR, data: newPlayerData() });
    updateArena(w, re.data, players(w));
    placePlayer(w, re.data, p);
  },
  bot: botInput,
  step(w, inputs) {
    const re = round(w);
    const r = re.data;
    const list = players(w);
    if (r.phase === "results") {
      if (--r.ticksLeft <= 0) startRound(w, re);
      return;
    }
    updateArena(w, r, list);
    // Drop old pop events.
    let cut = 0;
    while (cut < r.pops.length && w.tick - r.pops[cut + 1] > config.popFeedTicks) cut += POP_FIELDS;
    if (cut) r.pops = r.pops.slice(cut);
    const feats = featuresOf(r);
    for (const p of list) {
      const d = p.data;
      if (d.d > 0) {
        d.d--;
        if (d.d === RELOCATE_AT) relocate(w, r, p);
        if (d.d <= 0) respawn(p);
        continue;
      }
      if (d.pr > 0) d.pr--;
      movePlayer(p, inputs[p.id], list);
      hitFeatures(w, r, p, feats);
    }
    collide(list);
    for (const p of list) {
      if (p.data.d > 0) continue;
      confineTo(p, r);
      p.x = snap(p.x); p.y = snap(p.y); p.vx = snap(p.vx); p.vy = snap(p.vy);
    }
    resolvePops(w, r, list);
    if (--r.ticksLeft <= 0) endRound(w, re);
  },
};

/** Removes every player (tests). */
export function clearPlayers(w: World): void {
  for (const p of players(w)) despawn(w, p.id);
}
