// Agent-editable rules. Pure functions only. See guard script for banned APIs.
//
// GAME: "Runner Hunt", a massive multiplayer maze chase. Everyone is in one top-down tile maze.
// A few players are RUNNERS (1 per 25 players, at least 1); everyone else is a HUNTER.
//  - Only runners score: +1 per pellet they run over, +10 per scared hunter they eat.
//  - A hunter that touches a runner BECOMES the runner (and is credited with a catch). The old runner
//    turns into a hunter at a random spot away from the runners. The new runner is moved to a random
//    spot far from the hunters and is protected for 3 s (blinking, hunters pass through it).
//  - Runners are faster than hunters (config.runnerSpeed vs hunterSpeed), so a lone hunter rarely
//    catches one from behind: hunters must cut it off at junctions and surround it.
//  - Power-ups (POWER_UPS, day one: the power orb) sit on a few fixed spots. A runner that takes one
//    scares every active hunter for 5 s: scared hunters turn pale, slow down, cannot catch, and the
//    runner eats them on contact (+10). An eaten hunter waits 3 s in the central pen, then walks out.
//    An eaten power-up grows back at its spot after 20 s. Eaten pellets slowly grow back, never right
//    next to a runner, so the maze never empties.
//  - Controls are {dx, dy, action}. Movement is on the grid: you keep moving in your direction; a
//    pressed direction is buffered and taken at the next corridor that allows it (press before the
//    corner), reversing is instant. Holding a diagonal takes the next turn on the other axis.
//    Action: runner = short dash (fast burst, 3 s cooldown); hunter = sprint (as fast as a runner for
//    1 s, 7 s cooldown). One field `cd` per player: action sets it to the cooldown, the boost runs
//    while cd > cooldown - boostTicks.
//  - A runner that disconnects hands its role to the nearest hunter. When players join or leave,
//    the number of runners follows the player count.
//  - ROUND: 180 s of play, then 5 s of results (most points wins, shown with a crown), then a new
//    maze. Scores and roles reset every round.
//
// THE MAZE is generated from the seeded RNG at every round start, mirrored left/right, braided (no
// dead ends) and sized by the number of players. It lives in the round entity as compact strings:
//   walls   bitmask, 6 cells per char (base64 alphabet, bit set = wall), row-major cols x rows
//   pellets hex bitmask, same layout (bit set = pellet)
//   marks   maze pieces: "<char><cell>" entries joined by ",", e.g. "=243,=269" (PIECE_TYPES)
//   pen     the hunters' pen interior [x0, y0, x1, y1] in cells; door = the pen's door cell
// Power-ups are "orb" entities on fixed spots (data.wait > 0 while growing back).
//
// EXTENSIBLE LISTS for chat features: POWER_UPS (what a runner can pick up) and PIECE_TYPES (maze
// pieces: placed by the generator, may link cells (tunnels, teleport gates), change speed or react
// when a player reaches the middle of the cell).
import { bodies, despawn, get, random, randomInt, spawn, type Entity, type GameRules, type Input, type World } from "@tcg/shared";
import { config } from "./config.js";

const C = config.cell;

// --- entity data ---------------------------------------------------------------------------------------

export interface PlayerData {
  run: boolean; // role: runner (true) or hunter
  pts: number; // points this round (only runners earn them)
  got: number; // catches: runners this player caught this round
  dir: number; // current heading 0 up, 1 right, 2 down, 3 left, -1 none
  want: number; // buffered heading, taken at the next cell middle that allows it (-1 none)
  cd: number; // action cooldown ticks left (boost active while cd > cooldown - boostTicks)
  safe: number; // ticks of runner protection left (hunters pass through)
  out: number; // eaten hunter: ticks left in the pen (0 = in play)
  fear: number; // hunter: ticks of fright left (scared: pale, slow, can be eaten)
}

/** One power-up spot, as read from RoundData.orbs. */
export interface Orb {
  cell: number;
  type: number; // POWER_UPS index
  wait: number; // ticks until it grows back (0 = can be taken)
}

export interface RoundData {
  phase: "play" | "results";
  ticksLeft: number;
  round: number;
  winner: string; // most points at the end of the last round ("" = nobody scored)
  best: number; // the winner's score
  cols: number;
  rows: number;
  walls: string;
  pellets: string;
  marks: string;
  pen: number[]; // [x0, y0, x1, y1] interior cells
  door: number; // cell index of the pen door
  orbs: number[]; // power-up spots, flat triples [cell, POWER_UPS index, ticks until it grows back (0 = ready)]
}

// --- extensible lists -----------------------------------------------------------------------------------

/** What a runner can pick up from an orb spot. */
export interface PowerUp {
  name: string;
  weight: number; // relative share among the orb spots of a maze
  color: string; // how the orb looks (assets draw it)
  regrowTicks: number; // ticks until it grows back once taken
  apply(w: World, runner: Entity<PlayerData>): void;
}

/** Day one: the power orb scares every active hunter (they also turn around). */
export const POWER_UPS: PowerUp[] = [
  {
    name: "power orb",
    weight: 1,
    color: "#5ef2ff",
    get regrowTicks() { return config.orbRegrowTicks; },
    apply(w) {
      for (const h of bodies<PlayerData>(w, "player")) {
        if (h.data.run || h.data.out > 0) continue;
        h.data.fear = config.frightTicks;
        if (h.data.dir >= 0) { h.data.dir = opp(h.data.dir); h.data.want = -1; }
      }
    },
  },
];

/** The maze while it is generated: pieces carve and mark cells through it (always mirrored). */
export interface MazeGen {
  w: World;
  cols: number;
  rows: number;
  /** 1 = wall. Row-major. */
  grid: Uint8Array;
  /** Pen interior [x0, y0, x1, y1]: keep pieces out of it. */
  pen: number[];
  isWall(x: number, y: number): boolean;
  /** Sets (x, y) and its mirror cell to floor or wall. */
  set(x: number, y: number, wall: boolean): void;
  /** Marks (x, y) and its mirror cell with a piece char. */
  mark(x: number, y: number, char: string): void;
}

/** A maze piece: generated into the maze, stored in RoundData.marks as "<char><cell>". */
export interface MazePiece {
  name: string;
  char: string; // one char, unique among PIECE_TYPES
  place(g: MazeGen): void;
  /** Where leaving `cell` in direction d leads, when it is not the plain neighbour (-1 = not linked). */
  link?(m: Maze, cell: number, d: number): number;
  /** Speed factor for players on this cell (default 1). */
  speed?: number;
  /** Called when a player reaches the middle of a cell with this piece. */
  onCenter?(w: World, p: Entity<PlayerData>, cell: number): void;
}

/** Day one: wrap-around tunnels at the left and right edge (leave one side, come out at the other). */
export const PIECE_TYPES: MazePiece[] = [
  {
    name: "tunnel",
    char: "=",
    place(g) {
      const n = config.tunnelRows + Math.floor(g.rows / 20);
      const cand: number[] = [];
      for (let y = 3; y < g.rows - 3; y += 2) {
        if (y >= g.pen[1] - 3 && y <= g.pen[3] + 3) continue;
        if (!g.isWall(1, y)) cand.push(y);
      }
      for (let k = 0; k < n && cand.length; k++) {
        const y = cand.splice(randomInt(g.w, cand.length), 1)[0];
        g.set(0, y, false);
        g.mark(0, y, "=");
        // Keep tunnels apart.
        for (let i = cand.length - 1; i >= 0; i--) if (Math.abs(cand[i] - y) < 4) cand.splice(i, 1);
      }
    },
    link(m, cell, d) {
      const x = cell % m.cols;
      if (x === 0 && d === 3) return cell + m.cols - 1;
      if (x === m.cols - 1 && d === 1) return cell - m.cols + 1;
      return -1;
    },
  },
];

// --- grid helpers ---------------------------------------------------------------------------------------

export const ROUND_ID = "round";
export const DX: readonly number[] = [0, 1, 0, -1];
export const DY: readonly number[] = [-1, 0, 1, 0];
export const opp = (d: number) => (d + 2) & 3;
export const centre = (c: number) => c * C + C / 2;
export const cellOf = (v: number) => Math.floor(v / C);
export const ARENA = { w: config.maxCols * C, h: config.maxRows * C };

// Bitmask strings: 6 cells per char, URL-safe base64 alphabet (bit k of char i = cell 6 * i + k).
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const B64_VAL = new Int8Array(128).fill(0);
for (let i = 0; i < 64; i++) B64_VAL[B64.charCodeAt(i)] = i;

export function bitGet(bits: string, i: number): boolean {
  const k = (i / 6) | 0;
  return k < bits.length && ((B64_VAL[bits.charCodeAt(k) & 127] >> (i - k * 6)) & 1) === 1;
}

export function bitSet(bits: string, i: number, on: boolean): string {
  const k = (i / 6) | 0;
  if (k >= bits.length) return bits;
  const v = B64_VAL[bits.charCodeAt(k) & 127];
  const b = 1 << (i - k * 6);
  const nv = on ? v | b : v & ~b;
  return nv === v ? bits : bits.slice(0, k) + B64[nv] + bits.slice(k + 1);
}

export function packBits(bits: ArrayLike<number>): string {
  let s = "";
  for (let k = 0; k < bits.length; k += 6) {
    let v = 0;
    for (let b = 0; b < 6; b++) if (bits[k + b]) v |= 1 << b;
    s += B64[v];
  }
  return s;
}

/** The parsed maze of a round (cached: every caller in a tick shares it). */
export interface Maze {
  cols: number;
  rows: number;
  wall: Uint8Array;
  piece: Int8Array; // PIECE_TYPES index per cell, -1 none
  pen: Uint8Array; // 1 = pen interior or door
  /** Next cell per (cell * 4 + dir), -1 = blocked. Includes piece links. */
  next: Int32Array;
  /** Floor cells where players may (re)spawn and pellets grow: not pen, door or pieces. */
  open: number[];
  penCentre: number;
  door: number;
}

let mazeCache: { walls: string; marks: string; cols: number; m: Maze } | null = null;

export function mazeOf(r: RoundData): Maze {
  const c = mazeCache;
  if (c && c.cols === r.cols && c.walls === r.walls && c.marks === r.marks) return c.m;
  const cols = r.cols, rows = r.rows, n = cols * rows;
  const wall = new Uint8Array(n);
  for (let i = 0; i < n; i++) wall[i] = bitGet(r.walls, i) ? 1 : 0;
  const piece = new Int8Array(n).fill(-1);
  for (const e of r.marks ? r.marks.split(",") : []) {
    const k = PIECE_TYPES.findIndex((p) => p.char === e[0]);
    const cell = Number(e.slice(1));
    if (k >= 0 && cell >= 0 && cell < n) piece[cell] = k;
  }
  const pen = new Uint8Array(n);
  const [x0, y0, x1, y1] = r.pen;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) pen[y * cols + x] = 1;
  if (r.door >= 0 && r.door < n) pen[r.door] = 1;
  const m: Maze = { cols, rows, wall, piece, pen, next: new Int32Array(n * 4), open: [], penCentre: Math.floor((y0 + y1) / 2) * cols + Math.floor((x0 + x1) / 2), door: r.door };
  for (let i = 0; i < n; i++) {
    const x = i % cols, y = (i - x) / cols;
    for (let d = 0; d < 4; d++) {
      let to = -1;
      if (!wall[i]) {
        const pk = piece[i];
        const l = pk >= 0 ? PIECE_TYPES[pk].link?.(m, i, d) ?? -1 : -1;
        if (l >= 0 && !wall[l]) to = l;
        else {
          const nx = x + DX[d], ny = y + DY[d];
          if (nx >= 0 && ny >= 0 && nx < cols && ny < rows && !wall[ny * cols + nx]) to = ny * cols + nx;
        }
      }
      m.next[i * 4 + d] = to;
    }
    if (!wall[i] && !pen[i] && piece[i] < 0) m.open.push(i);
  }
  mazeCache = { walls: r.walls, marks: r.marks, cols, m };
  return m;
}

export function isWallCell(m: Maze, cx: number, cy: number): boolean {
  return cx < 0 || cy < 0 || cx >= m.cols || cy >= m.rows || m.wall[cy * m.cols + cx] === 1;
}

/** Maze size for a player count: [cols, rows]. cols is 3 mod 4, rows odd. */
export function mazeDims(players: number): [number, number] {
  const area = config.mazeBaseCells + config.mazeCellsPerPlayer * Math.max(1, players);
  let rows = Math.round(Math.sqrt(area / config.mazeAspect));
  if (rows % 2 === 0) rows++;
  rows = Math.max(config.minRows, Math.min(config.maxRows, rows));
  let cols = Math.round(rows * config.mazeAspect);
  const down = cols - ((((cols - 3) % 4) + 4) % 4);
  cols = cols - down >= 2 ? down + 4 : down;
  cols = Math.max(config.minCols, Math.min(config.maxCols, cols));
  return [cols, rows];
}

/** A fresh maze from the world's seeded RNG, as the RoundData fields it lives in. */
export function buildMaze(w: World, players: number): Pick<RoundData, "cols" | "rows" | "walls" | "pellets" | "marks" | "pen" | "door" | "orbs"> {
  const [cols, rows] = mazeDims(players);
  const n = cols * rows;
  const grid = new Uint8Array(n).fill(1);
  const at = (x: number, y: number) => y * cols + x;
  const set = (x: number, y: number, isWall: boolean) => { grid[at(x, y)] = isWall ? 1 : 0; grid[at(cols - 1 - x, y)] = isWall ? 1 : 0; };
  const isWall = (x: number, y: number) => x < 0 || y < 0 || x >= cols || y >= rows || grid[at(x, y)] === 1;
  const xc = (cols - 1) / 2;
  // 1. Perfect maze on the left half (nodes on odd cells), mirrored to the right half.
  const node = (x: number, y: number) => x >= 1 && x <= xc && y >= 1 && y <= rows - 2;
  const seen = new Uint8Array(n);
  const sy = 1 + 2 * randomInt(w, (rows - 1) / 2);
  const stack: Array<[number, number]> = [[xc, sy]];
  seen[at(xc, sy)] = 1;
  set(xc, sy, false);
  while (stack.length) {
    const [x, y] = stack[stack.length - 1];
    const opts: number[] = [];
    for (let d = 0; d < 4; d++) {
      const nx = x + DX[d] * 2, ny = y + DY[d] * 2;
      if (node(nx, ny) && !seen[at(nx, ny)]) opts.push(d);
    }
    if (!opts.length) { stack.pop(); continue; }
    const d = opts[randomInt(w, opts.length)];
    const nx = x + DX[d] * 2, ny = y + DY[d] * 2;
    set(x + DX[d], y + DY[d], false);
    set(nx, ny, false);
    seen[at(nx, ny)] = 1;
    stack.push([nx, ny]);
  }
  // 2. Loops: knock out some inner walls between two nodes.
  for (let y = 1; y < rows - 1; y++) {
    for (let x = 1; x <= xc; x++) {
      const between = (x % 2 === 0 && y % 2 === 1) || (x % 2 === 1 && y % 2 === 0);
      if (between && isWall(x, y) && random(w) < config.loopChance) set(x, y, false);
    }
  }
  // 3. The pen: an open ring around a walled box with a door on top, in the middle of the maze.
  const py = Math.floor(rows / 2) - 1;
  const pen = [xc - 2, py, xc + 2, py + 1];
  for (let y = py - 2; y <= py + 3; y++) for (let x = xc - 4; x <= xc; x++) set(x, y, false);
  for (let y = py - 1; y <= py + 2; y++) for (let x = xc - 3; x <= xc; x++) set(x, y, true);
  for (let y = py; y <= py + 1; y++) for (let x = xc - 2; x <= xc; x++) set(x, y, false);
  set(xc, py - 1, false);
  const door = at(xc, py - 1);
  const inPen = (x: number, y: number) => (x >= pen[0] && x <= pen[2] && y >= pen[1] && y <= pen[3]) || at(x, y) === door;
  // 4. Braid: no dead ends (a dead end is a trap in a chase).
  for (let pass = 0; pass < 3; pass++) {
    for (let y = 1; y < rows - 1; y++) {
      for (let x = 1; x <= xc; x++) {
        if (isWall(x, y) || inPen(x, y)) continue;
        let openN = 0;
        const fix: number[] = [];
        for (let d = 0; d < 4; d++) {
          const nx = x + DX[d], ny = y + DY[d];
          if (!isWall(nx, ny)) openN++;
          else if (nx > 0 && ny > 0 && nx < cols - 1 && ny < rows - 1 && !inPen(nx, ny) && !isWall(x + DX[d] * 2, y + DY[d] * 2) && !inPen(x + DX[d] * 2, y + DY[d] * 2)) fix.push(d);
        }
        if (openN <= 1 && fix.length) { const d = fix[randomInt(w, fix.length)]; set(x + DX[d], y + DY[d], false); }
      }
    }
  }
  // 5. Maze pieces.
  const marks = new Map<number, string>();
  const g: MazeGen = {
    w, cols, rows, grid, pen,
    isWall,
    set,
    mark(x, y, char) { marks.set(at(x, y), char); marks.set(at(cols - 1 - x, y), char); },
  };
  for (const p of PIECE_TYPES) p.place(g);
  // 6. Everything reachable from the pen door (safety net; the steps above keep it connected).
  for (let guard = 0; guard < 50; guard++) {
    const reach = new Uint8Array(n);
    const q = [door];
    reach[door] = 1;
    for (let h = 0; h < q.length; h++) {
      const c = q[h], x = c % cols, y = (c - x) / cols;
      for (let d = 0; d < 4; d++) {
        const nx = x + DX[d], ny = y + DY[d];
        if (!isWall(nx, ny) && !reach[at(nx, ny)]) { reach[at(nx, ny)] = 1; q.push(at(nx, ny)); }
      }
    }
    let fixed = false;
    for (let c = 0; c < n && !fixed; c++) {
      const x = c % cols, y = (c - x) / cols;
      if (!grid[c] || x === 0 || y === 0 || x === cols - 1 || y === rows - 1) continue;
      for (let d = 0; d < 2 && !fixed; d++) {
        const ax = x + DX[d], ay = y + DY[d], bx = x - DX[d], by = y - DY[d];
        if (isWall(ax, ay) || isWall(bx, by)) continue;
        if (reach[at(ax, ay)] !== reach[at(bx, by)]) { set(x, y, false); fixed = true; }
      }
    }
    if (!fixed) break;
  }
  // 7. Power-up spots near the corners (+2 at the sides per 40 players), pellets everywhere else.
  const orbSpots: number[] = [];
  const nearest = (tx: number, ty: number): number => {
    let best = -1, bd = Infinity;
    for (let y = 1; y < rows - 1; y++) for (let x = 1; x <= xc; x++) {
      if (isWall(x, y) || inPen(x, y) || marks.has(at(x, y))) continue;
      const dd = (x - tx) ** 2 + (y - ty) ** 2;
      if (dd < bd) { bd = dd; best = at(x, y); }
    }
    return best;
  };
  // Pairs of spots (mirrored): top corners, bottom corners, then the left/right sides.
  const targets: Array<[number, number]> = [[2, 2], [2, rows - 3], [Math.floor(xc / 2), Math.floor(rows / 2)], [Math.floor(xc / 2), 3], [Math.floor(xc / 2), rows - 4], [1, Math.floor(rows / 2)]];
  const pairs = Math.min(targets.length, config.orbPairs + Math.floor(players / config.playersPerOrbPair));
  for (const [tx, ty] of targets.slice(0, pairs)) {
    const c = nearest(tx, ty);
    if (c < 0 || orbSpots.includes(c)) continue;
    const x = c % cols, y = (c - x) / cols;
    orbSpots.push(c, at(cols - 1 - x, y));
  }
  const pel = new Uint8Array(n);
  for (let c = 0; c < n; c++) {
    const x = c % cols, y = (c - x) / cols;
    if (!grid[c] && !inPen(x, y) && !marks.has(c) && !orbSpots.includes(c)) pel[c] = 1;
  }
  const markStr = [...marks.entries()].sort((a, b) => a[0] - b[0]).map(([c, ch]) => ch + c).join(",");
  const orbs: number[] = [];
  for (const c of orbSpots) orbs.push(c, POWER_UPS.length ? POWER_UPS.indexOf(pickWeighted(w, POWER_UPS)) : 0, 0);
  return { cols, rows, walls: packBits(grid), pellets: packBits(pel), marks: markStr, pen, door, orbs: POWER_UPS.length ? orbs : [] };
}

// --- round -------------------------------------------------------------------------------------------------

function newRoundData(w: World, players: number): RoundData {
  return { phase: "play", ticksLeft: config.roundSeconds * config.tickHz, round: 1, winner: "", best: 0, ...buildMaze(w, players) };
}

function pickWeighted<T extends { weight: number }>(w: World, list: readonly T[]): T {
  let total = 0;
  for (const t of list) total += t.weight;
  let roll = random(w) * total;
  for (const t of list) { roll -= t.weight; if (roll < 0) return t; }
  return list[list.length - 1];
}

export function orbList(r: RoundData): Orb[] {
  const out: Orb[] = [];
  for (let k = 0; k + 2 < r.orbs.length; k += 3) out.push({ cell: r.orbs[k], type: r.orbs[k + 1], wait: r.orbs[k + 2] });
  return out;
}

function round(w: World): Entity<RoundData> {
  let r = get<RoundData>(w, ROUND_ID);
  if (!r) {
    const n = bodies(w, "player").length;
    const data = newRoundData(w, n);
    r = spawn<RoundData>(w, { id: ROUND_ID, kind: "round", x: (data.cols * C) / 2, y: (data.rows * C) / 2, r: 1, data });
  }
  return r;
}

export const players = (w: World) => bodies<PlayerData>(w, "player");
export const runnerTarget = (n: number) => Math.max(1, Math.round(n / config.playersPerRunner));

/** A random open cell. far(c) = distance score (bigger = better); picks among the best `share` of cells. */
function pickCell(w: World, m: Maze, far: ((c: number) => number) | null, share: number): number {
  const list = m.open;
  if (!list.length) return m.penCentre;
  if (!far) return list[randomInt(w, list.length)];
  const scored = list.map((c) => [far(c), c] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  const k = Math.max(1, Math.floor(scored.length * share));
  return scored[randomInt(w, k)][1];
}

/** Squared cell distance from cell c to the nearest of `ents` (Infinity if none). */
function nearestD2(m: Maze, c: number, ents: readonly { x: number; y: number }[]): number {
  const x = c % m.cols, y = (c - x) / m.cols;
  let best = Infinity;
  for (const e of ents) {
    const dx = cellOf(e.x) - x, dy = cellOf(e.y) - y;
    const d = dx * dx + dy * dy;
    if (d < best) best = d;
  }
  return best;
}

function putAt(p: Entity<PlayerData>, m: Maze, cell: number): void {
  p.x = centre(cell % m.cols);
  p.y = centre(Math.floor(cell / m.cols));
  p.vx = 0;
  p.vy = 0;
  p.data.dir = -1;
  p.data.want = -1;
}

const activeHunters = (w: World) => players(w).filter((p) => !p.data.run && p.data.out <= 0);

/** Make p the runner: protected, at a random spot far from the hunters. */
function makeRunner(w: World, m: Maze, p: Entity<PlayerData>): void {
  const d = p.data;
  d.run = true;
  d.safe = config.protectTicks;
  d.fear = 0;
  d.out = 0;
  d.cd = 0;
  const hunters = activeHunters(w).filter((h) => h !== p);
  putAt(p, m, pickCell(w, m, hunters.length ? (c) => nearestD2(m, c, hunters) : null, 0.12));
}

/** Make p a hunter at a random spot away from every runner. */
function makeHunter(w: World, m: Maze, p: Entity<PlayerData>): void {
  const d = p.data;
  d.run = false;
  d.safe = 0;
  d.fear = 0;
  d.out = 0;
  d.cd = 0;
  const runners = players(w).filter((q) => q.data.run && q !== p);
  const min2 = config.hunterSpawnDist * config.hunterSpawnDist;
  const ok = runners.length ? m.open.filter((c) => nearestD2(m, c, runners) >= min2) : m.open;
  if (ok.length) putAt(p, m, ok[randomInt(w, ok.length)]);
  else putAt(p, m, pickCell(w, m, (c) => nearestD2(m, c, runners), 0.2));
}

function resetPlayer(d: PlayerData): void {
  d.pts = 0;
  d.got = 0;
  d.run = false;
  d.cd = 0;
  d.safe = 0;
  d.out = 0;
  d.fear = 0;
}

function startRound(w: World, re: Entity<RoundData>): void {
  const all = players(w);
  const data = newRoundData(w, all.length);
  data.round = re.data.round + 1;
  re.data = data;
  re.x = (data.cols * C) / 2;
  re.y = (data.rows * C) / 2;
  const m = mazeOf(data);
  for (const p of all) { resetPlayer(p.data); putAt(p, m, m.open[0]); }
  // Runners first (random players), then everyone else away from them.
  const pool = [...all];
  const runners: Entity<PlayerData>[] = [];
  for (let k = 0; k < runnerTarget(all.length) && pool.length; k++) runners.push(pool.splice(randomInt(w, pool.length), 1)[0]);
  for (const p of runners) { p.data.run = true; putAt(p, m, pickCell(w, m, runners.length > 1 ? (c) => nearestD2(m, c, runners.filter((q) => q !== p && q.data.run)) : null, 0.3)); }
  for (const p of pool) makeHunter(w, m, p);
  for (const p of runners) p.data.safe = config.protectTicks;
}

function endRound(w: World, re: Entity<RoundData>): void {
  let best: Entity<PlayerData> | null = null;
  for (const p of players(w)) if (p.data.pts > 0 && (!best || p.data.pts > best.data.pts)) best = p;
  re.data.winner = best ? best.id : "";
  re.data.best = best ? best.data.pts : 0;
  re.data.phase = "results";
  re.data.ticksLeft = config.resultsSeconds * config.tickHz;
  for (const p of players(w)) { p.vx = 0; p.vy = 0; }
}

/** Keep the number of runners at runnerTarget(players). */
function balanceRunners(w: World, m: Maze): void {
  const all = players(w);
  const target = runnerTarget(all.length);
  let runners = all.filter((p) => p.data.run);
  while (runners.length < target) {
    const cand = all.filter((p) => !p.data.run && p.data.out <= 0);
    if (!cand.length) break;
    makeRunner(w, m, cand[randomInt(w, cand.length)]);
    runners = all.filter((p) => p.data.run);
  }
  while (runners.length > target) {
    // Too many (players left): the lowest scorer goes back to hunting.
    const low = runners.reduce((a, b) => (b.data.pts < a.data.pts ? b : a));
    makeHunter(w, m, low);
    runners = runners.filter((p) => p !== low);
  }
}

// --- movement --------------------------------------------------------------------------------------------

/** Turns input into a buffered heading. A diagonal while moving asks for the next turn on the other axis. */
export function applyInput(d: PlayerData, inp: Input | undefined): void {
  if (!inp) return;
  const dz = config.stickDeadZone;
  const ax = Math.abs(inp.dx), ay = Math.abs(inp.dy);
  if (ax <= dz && ay <= dz) return;
  const h = inp.dx > 0 ? 1 : 3, v = inp.dy > 0 ? 2 : 0;
  if (ax > dz && ay > dz) {
    if (d.dir === 1 || d.dir === 3) d.want = v;
    else if (d.dir === 0 || d.dir === 2) d.want = h;
    else d.want = ax >= ay ? h : v;
  } else d.want = ax >= ay ? h : v;
}

export function boostTicks(d: PlayerData): number {
  return d.run ? config.dashTicks : config.sprintTicks;
}

export function cooldownOf(d: PlayerData): number {
  return d.run ? config.dashCooldown : config.sprintCooldown;
}

export const boosting = (d: PlayerData) => d.cd > cooldownOf(d) - boostTicks(d);

export function speedOf(m: Maze, p: Entity<PlayerData>): number {
  const d = p.data;
  let s: number = d.run ? (boosting(d) ? config.dashSpeed : config.runnerSpeed) : d.fear > 0 ? config.scaredSpeed : boosting(d) ? config.sprintSpeed : config.hunterSpeed;
  const cx = cellOf(p.x), cy = cellOf(p.y);
  if (cx >= 0 && cy >= 0 && cx < m.cols && cy < m.rows) {
    const pk = m.piece[cy * m.cols + cx];
    if (pk >= 0) s = Math.max(1, Math.round(s * (PIECE_TYPES[pk].speed ?? 1)));
  }
  return s;
}

/** Moves a player along the grid by `speed` px: turns at cell middles, stops at walls, follows links. */
export function moveOne(w: World, m: Maze, p: Entity<PlayerData>, speed: number): void {
  const d = p.data;
  const x0 = p.x, y0 = p.y;
  if (d.want >= 0 && d.dir >= 0 && d.want === opp(d.dir)) d.dir = d.want;
  let budget = speed;
  for (let guard = 0; budget > 0 && guard < 16; guard++) {
    const cx = Math.max(0, Math.min(m.cols - 1, cellOf(p.x))), cy = Math.max(0, Math.min(m.rows - 1, cellOf(p.y)));
    const cell = cy * m.cols + cx;
    const mx = centre(cx), my = centre(cy);
    if (p.x === mx && p.y === my) {
      if (d.want >= 0 && d.want !== d.dir && m.next[cell * 4 + d.want] >= 0) d.dir = d.want;
      if (d.dir < 0) break;
      const nxt = m.next[cell * 4 + d.dir];
      if (nxt < 0) break;
      const nx = nxt % m.cols, ny = (nxt - nx) / m.cols;
      if (Math.abs(nx - cx) + Math.abs(ny - cy) !== 1) {
        // Linked cell (tunnel, gate): jump there.
        p.x = centre(nx);
        p.y = centre(ny);
        budget -= C;
        const pk = m.piece[nxt];
        if (pk >= 0) PIECE_TYPES[pk].onCenter?.(w, p, nxt);
        continue;
      }
      const s = Math.min(budget, C);
      p.x += DX[d.dir] * s;
      p.y += DY[d.dir] * s;
      budget -= s;
    } else {
      // Between two middles. Fix any sideways offset (never happens in normal play), then head on.
      if (d.dir < 0 || (DX[d.dir] !== 0 && p.y !== my) || (DY[d.dir] !== 0 && p.x !== mx)) { p.x = mx; p.y = my; continue; }
      const pos = DX[d.dir] !== 0 ? p.x : p.y;
      const mid = DX[d.dir] !== 0 ? mx : my;
      const sgn = DX[d.dir] + DY[d.dir];
      const ahead = (mid - pos) * sgn > 0 ? Math.abs(mid - pos) : C - Math.abs(mid - pos);
      const s = Math.min(budget, ahead);
      p.x += DX[d.dir] * s;
      p.y += DY[d.dir] * s;
      budget -= s;
      if (s === ahead) {
        const ncx = cellOf(p.x), ncy = cellOf(p.y);
        if (ncx >= 0 && ncy >= 0 && ncx < m.cols && ncy < m.rows) {
          const pk = m.piece[ncy * m.cols + ncx];
          if (pk >= 0) PIECE_TYPES[pk].onCenter?.(w, p, ncy * m.cols + ncx);
        }
      }
    }
  }
  p.vx = p.x - x0;
  p.vy = p.y - y0;
}

// --- contacts --------------------------------------------------------------------------------------------

/** Closest distance² between two bodies during this tick (straight-line motion from a to b). */
function closest2(ax0: number, ay0: number, a: { x: number; y: number }, bx0: number, by0: number, b: { x: number; y: number }): number {
  const px = bx0 - ax0, py = by0 - ay0;
  const vx = b.x - bx0 - (a.x - ax0), vy = b.y - by0 - (a.y - ay0);
  const ex = b.x - a.x, ey = b.y - a.y;
  const end = ex * ex + ey * ey;
  // A jump (tunnel, respawn) is not a straight line: use the end positions only.
  if (Math.abs(a.x - ax0) + Math.abs(a.y - ay0) > 2 * C || Math.abs(b.x - bx0) + Math.abs(b.y - by0) > 2 * C) return end;
  const vv = vx * vx + vy * vy;
  if (vv === 0) return end;
  const t = Math.max(0, Math.min(1, -(px * vx + py * vy) / vv));
  const cx = px + vx * t, cy = py + vy * t;
  return Math.min(end, cx * cx + cy * cy);
}

function penCell(m: Maze, w: World, n: number): number {
  // Spread eaten hunters over the pen interior.
  const cells: number[] = [];
  for (let i = 0; i < m.pen.length; i++) if (m.pen[i] && i !== m.door) cells.push(i);
  return cells.length ? cells[(n + randomInt(w, cells.length)) % cells.length] : m.penCentre;
}

/** Runner r catches hunter h's touch: roles swap. */
function catchRunner(w: World, m: Maze, runner: Entity<PlayerData>, hunter: Entity<PlayerData>): void {
  hunter.data.got++;
  makeHunter(w, m, runner);
  makeRunner(w, m, hunter);
}

function eatHunter(w: World, m: Maze, runner: Entity<PlayerData>, h: Entity<PlayerData>): void {
  runner.data.pts += config.eatScore;
  h.data.out = config.eatenTicks;
  h.data.fear = 0;
  h.data.cd = 0;
  putAt(h, m, penCell(m, w, 0));
}

// --- bots ------------------------------------------------------------------------------------------------

function hash(...n: number[]): number {
  let h = 2166136261;
  for (const v of n) h = Math.imul(h ^ (v | 0), 16777619) >>> 0;
  return h;
}

/** BFS distances over the maze from one or more cells (-1 = unreachable). */
export function bfs(m: Maze, from: number[], pass?: (c: number, dist: number) => boolean): Int16Array {
  const dist = new Int16Array(m.cols * m.rows).fill(-1);
  const q: number[] = [];
  for (const s of from) if (s >= 0 && s < dist.length && dist[s] < 0) { dist[s] = 0; q.push(s); }
  for (let h = 0; h < q.length; h++) {
    const c = q[h];
    for (let d = 0; d < 4; d++) {
      const n = m.next[c * 4 + d];
      if (n < 0 || dist[n] >= 0) continue;
      if (pass && !pass(n, dist[c] + 1)) continue;
      dist[n] = dist[c] + 1;
      q.push(n);
    }
  }
  return dist;
}

/** The cell whose middle the player reaches next (where its next turn happens). */
export function decisionCell(m: Maze, p: Entity<PlayerData>): number {
  const cx = Math.max(0, Math.min(m.cols - 1, cellOf(p.x))), cy = Math.max(0, Math.min(m.rows - 1, cellOf(p.y)));
  const cell = cy * m.cols + cx;
  const d = p.data.dir;
  if (d < 0) return cell;
  const mx = centre(cx), my = centre(cy);
  const before = DX[d] !== 0 ? (mx - p.x) * DX[d] >= 0 : (my - p.y) * DY[d] >= 0;
  if (before) return cell;
  const n = m.next[cell * 4 + d];
  return n >= 0 ? n : cell;
}

const cellNow = (m: Maze, e: { x: number; y: number }) => Math.max(0, Math.min(m.rows - 1, cellOf(e.y))) * m.cols + Math.max(0, Math.min(m.cols - 1, cellOf(e.x)));

interface BotView {
  key: string;
  m: Maze;
  r: RoundData;
  runners: Entity<PlayerData>[];
  hunters: Entity<PlayerData>[]; // active, not scared
  scared: Entity<PlayerData>[];
  danger: Int16Array; // distance to the nearest threatening hunter
  fromRunners: Int16Array; // distance to the nearest runner
  maps: Map<number, Int16Array>; // BFS from one cell
  plans: Map<string, number>; // per runner: chosen first-step direction
  goals: Map<string, { runner: Entity<PlayerData>; goal: number }> | null; // hunter id -> team assignment
  orbs: number[]; // cells with a ready power-up
}

let view: BotView | null = null;

function botView(w: World): BotView | null {
  const re = get<RoundData>(w, ROUND_ID);
  if (!re || re.data.phase !== "play") return null;
  const all = players(w);
  let sig = w.tick * 31 + re.data.round;
  for (const p of all) sig = (sig * 33 + p.x * 7 + p.y * 13 + (p.data.run ? 1 : 0)) % 1000000007;
  const key = `${sig}:${all.length}:${re.data.pellets.length}`;
  if (view && view.key === key && view.r === re.data) return view;
  const m = mazeOf(re.data);
  const runners = all.filter((p) => p.data.run);
  const hunters = all.filter((p) => !p.data.run && p.data.out <= 0 && p.data.fear <= 0);
  const scared = all.filter((p) => !p.data.run && p.data.out <= 0 && p.data.fear > 0);
  const orbs = orbList(re.data).filter((o) => o.wait <= 0).map((o) => o.cell);
  view = {
    key, m, r: re.data, runners, hunters, scared, orbs,
    danger: bfs(m, hunters.map((h) => cellNow(m, h))),
    fromRunners: bfs(m, runners.map((h) => cellNow(m, h))),
    maps: new Map(),
    plans: new Map(),
    goals: null,
  };
  return view;
}

function mapFrom(v: BotView, cell: number): Int16Array {
  let d = v.maps.get(cell);
  if (!d) { d = bfs(v.m, [cell]); v.maps.set(cell, d); }
  return d;
}

const dirInput = (d: number, action = false): Input => (d < 0 ? { dx: 0, dy: 0, action } : { dx: DX[d], dy: DY[d], action });

/** From cell `at`, the open direction that goes most downhill on `dist` (ties: per-bot order, keep heading). */
function downhill(m: Maze, dist: Int16Array, at: number, n: number, heading: number, uphill = false): number {
  let best = -1, bv = 0;
  for (let k = 0; k < 4; k++) {
    const d = (k + n) & 3;
    const nx = m.next[at * 4 + d];
    if (nx < 0 || dist[nx] < 0) continue;
    let v = uphill ? -dist[nx] : dist[nx];
    if (d === heading) v -= 0.5;
    if (best < 0 || v < bv) { best = d; bv = v; }
  }
  return best;
}

/** Where a runner is heading: walk straight along its direction up to `steps` cells. */
function projectAhead(m: Maze, from: number, dir: number, steps: number): number {
  let c = from;
  if (dir < 0) return c;
  for (let k = 0; k < steps; k++) {
    const n = m.next[c * 4 + dir];
    if (n < 0) break;
    c = n;
  }
  return c;
}

/** The junctions (or corridor ends) reachable from `from` along each open direction, up to 6 cells. */
function exits(m: Maze, from: number): number[] {
  const out: number[] = [];
  for (let d = 0; d < 4; d++) {
    let c = m.next[from * 4 + d];
    if (c < 0) continue;
    let dir = d;
    for (let k = 0; k < 6; k++) {
      let ways = 0, only = -1;
      for (let e = 0; e < 4; e++) if (e !== opp(dir) && m.next[c * 4 + e] >= 0) { ways++; only = e; }
      if (ways !== 1) break;
      dir = only;
      c = m.next[c * 4 + dir];
    }
    if (!out.includes(c)) out.push(c);
  }
  return out;
}

/** Runner bot: pick the direction whose safe region holds the most pellets; power-ups when cornered. */
function runnerPlan(w: World, v: BotView, me: Entity<PlayerData>, n: number): number {
  const cached = v.plans.get(me.id);
  if (cached !== undefined) return cached;
  const m = v.m;
  const at = decisionCell(m, me);
  const ratio = config.hunterSpeed / config.runnerSpeed;
  // Skill varies by bot: how far it looks and how much margin it keeps.
  const look = 7 + (n % 4) * 2;
  const margin = 1 + (n % 3) * 0.5;
  const scaredNear = v.scared.filter((h) => h.data.fear > 12);
  const mine = mapFrom(v, at);
  // Hungry for scared hunters close by.
  if (scaredNear.length) {
    let tgt = -1, td = 99;
    for (const h of scaredNear) { const c = cellNow(m, h); if (mine[c] >= 0 && mine[c] < td && mine[c] <= 10) { td = mine[c]; tgt = c; } }
    if (tgt >= 0 && (v.danger[at] < 0 || v.danger[at] > 3)) {
      const d = downhill(m, mapFrom(v, tgt), at, n, me.data.dir);
      v.plans.set(me.id, d);
      return d;
    }
  }
  const safeAt = (c: number, steps: number) => v.danger[c] < 0 || v.danger[c] - steps * ratio >= margin;
  let best = -1, bestV = -Infinity;
  for (let d = 0; d < 4; d++) {
    const first = m.next[at * 4 + d];
    if (first < 0) continue;
    let value = 0;
    if (!safeAt(first, 1)) value -= 1000;
    // Region reachable through `first` without being intercepted, up to `look` steps.
    const dist = bfs(m, [first], (c, s) => c !== at && s <= look && safeAt(c, s + 1));
    let size = 0, pel = 0, orb = 0, room = 0;
    for (let c = 0; c < dist.length; c++) {
      const s = dist[c];
      if (s < 0) continue;
      size++;
      if (bitGet(v.r.pellets, c)) pel += 1 / (1 + s * 0.35);
      if (v.orbs.includes(c)) orb = Math.max(orb, 1 / (1 + s * 0.2));
      const dg = v.danger[c] < 0 ? 30 : v.danger[c];
      room = Math.max(room, Math.min(dg, 30));
    }
    const pressure = v.danger[at] < 0 ? 0 : Math.max(0, 8 - v.danger[at]);
    value += Math.min(size, 40) * 0.6 + pel * 3 + orb * pressure * 6 + room * 0.3;
    if (d === me.data.dir) value += 1.5;
    if (me.data.dir >= 0 && d === opp(me.data.dir)) value -= 1;
    if (value > bestV) { bestV = value; best = d; }
  }
  if (best < 0) best = me.data.dir;
  v.plans.set(me.id, best);
  return best;
}

function botInput(w: World, id: string, n: number): Input {
  const idle: Input = { dx: 0, dy: 0, action: false };
  const me = get<PlayerData>(w, id);
  if (!me || me.kind !== "player") return idle;
  const v = botView(w);
  if (!v || me.data.out > 0) return idle;
  const m = v.m;
  const at = decisionCell(m, me);
  if (me.data.run) {
    const d = runnerPlan(w, v, me, n);
    const dg = v.danger[cellNow(m, me)];
    const dash = me.data.cd <= 0 && dg >= 0 && dg <= 2 + (n % 2) && me.data.safe <= 0;
    return dirInput(d, dash);
  }
  if (!v.runners.length) return idle;
  if (me.data.fear > 0) return dirInput(downhill(m, v.fromRunners, at, n, me.data.dir, true));
  const plan = teamGoals(w, v).get(me.id);
  if (!plan) return idle;
  const target = plan.runner;
  const chaseMap = mapFrom(v, cellNow(m, target));
  const dist = chaseMap[at] < 0 ? 999 : chaseMap[at];
  let map = plan.goal === cellNow(m, target) ? chaseMap : mapFrom(v, plan.goal);
  // At the goal (or close to the runner): go straight for it.
  if (map[at] <= 0 || dist <= 2) map = chaseMap;
  const d = downhill(m, map, at, n, me.data.dir);
  const sprint = me.data.cd <= 0 && target.data.safe <= 0 && dist <= 3 + (n % 3);
  return dirInput(d, sprint);
}

/**
 * Hunter teamwork, decided once per tick for all bots: every hunter goes after its nearest runner.
 * Per runner, the escape junctions around it are handed out greedily to the hunters that reach them
 * first (so the runner gets boxed in from several sides), the rest chase, ambush ahead of the runner
 * or (in big rooms) guard a power-up.
 */
function teamGoals(w: World, v: BotView): Map<string, { runner: Entity<PlayerData>; goal: number }> {
  if (v.goals) return v.goals;
  const m = v.m;
  const goals = new Map<string, { runner: Entity<PlayerData>; goal: number }>();
  const teams = new Map<string, Entity<PlayerData>[]>();
  for (const h of v.hunters) {
    const hc = cellNow(m, h);
    let best = v.runners[0], bd = Infinity;
    for (const r of v.runners) {
      const d = mapFrom(v, cellNow(m, r))[hc];
      const dd = d < 0 ? 9999 : d;
      if (dd < bd) { bd = dd; best = r; }
    }
    const t = teams.get(best.id) ?? [];
    t.push(h);
    teams.set(best.id, t);
  }
  for (const r of v.runners) {
    const team = teams.get(r.id) ?? [];
    const rcell = cellNow(m, r);
    const rmap = mapFrom(v, rcell);
    const far = (h: Entity<PlayerData>) => { const d = rmap[cellNow(m, h)]; return d < 0 ? 9999 : d; };
    team.sort((a, b) => far(a) - far(b) || (a.id < b.id ? -1 : 1));
    const free = new Set(team);
    // The closest hunter always chases.
    if (team.length) { goals.set(team[0].id, { runner: r, goal: rcell }); free.delete(team[0]); }
    // Escape junctions: greedy (hunter, junction) pairs by hunter distance.
    const ex = exits(m, decisionCell(m, r)).filter((c) => c !== rcell);
    const open = new Set(ex);
    while (open.size && free.size) {
      let bh: Entity<PlayerData> | null = null, bc = -1, bd = Infinity;
      for (const h of free) {
        const hm = mapFrom(v, cellNow(m, h));
        for (const c of open) { const d = hm[c] < 0 ? 9999 : hm[c]; if (d < bd) { bd = d; bh = h; bc = c; } }
      }
      if (!bh) break;
      goals.set(bh.id, { runner: r, goal: bc });
      free.delete(bh);
      open.delete(bc);
    }
    // Everyone else spreads around the runner: hunter k of the rest heads for the cell 4-7 steps
    // from the runner in its own compass direction, so the runner gets surrounded instead of followed
    // by a conga line. In big teams a few guard the power-ups instead.
    const rest = [...free];
    const rx = r.x / C, ry = r.y / C;
    const ring: number[] = [];
    for (let c = 0; c < rmap.length; c++) if (rmap[c] >= 4 && rmap[c] <= 7) ring.push(c);
    rest.forEach((h, k) => {
      let goal = rcell;
      if (team.length > 12 && k % 6 === 5 && v.orbs.length) goal = v.orbs[k % v.orbs.length];
      else if (ring.length) {
        const ang = (2 * Math.PI * k) / rest.length + v.r.round;
        const ax = Math.cos(ang), ay = Math.sin(ang);
        let bv = -Infinity;
        for (const c of ring) {
          const dx = (c % m.cols) + 0.5 - rx, dy = Math.floor(c / m.cols) + 0.5 - ry;
          const len = Math.sqrt(dx * dx + dy * dy) || 1;
          const val = (dx * ax + dy * ay) / len;
          if (val > bv) { bv = val; goal = c; }
        }
      }
      goals.set(h.id, { runner: r, goal });
    });
  }
  v.goals = goals;
  return goals;
}

// --- rules -----------------------------------------------------------------------------------------------

export function newPlayerData(): PlayerData {
  return { run: false, pts: 0, got: 0, dir: -1, want: -1, cd: 0, safe: 0, out: 0, fear: 0 };
}

function eatAt(w: World, r: RoundData, m: Maze, p: Entity<PlayerData>): void {
  const c = cellNow(m, p);
  if (bitGet(r.pellets, c)) { r.pellets = bitSet(r.pellets, c, false); p.data.pts += config.pelletScore; }
}

function regrow(w: World, r: RoundData, m: Maze, runners: Entity<PlayerData>[]): void {
  if (w.tick % config.regrowEvery !== 0 || !m.open.length) return;
  const away2 = config.regrowAway * config.regrowAway;
  const orbCells = new Set(orbList(r).map((o) => o.cell));
  for (let k = 0; k < Math.max(1, runners.length); k++) {
    for (let t = 0; t < 12; t++) {
      const c = m.open[randomInt(w, m.open.length)];
      if (bitGet(r.pellets, c) || orbCells.has(c) || nearestD2(m, c, runners) < away2) continue;
      r.pellets = bitSet(r.pellets, c, true);
      break;
    }
  }
}

export const rules: GameRules = {
  arena: ARENA,
  init(w) {
    round(w);
  },
  join(w, playerId) {
    const re = round(w);
    const m = mazeOf(re.data);
    const p = spawn<PlayerData>(w, { id: playerId, kind: "player", r: config.playerR, data: newPlayerData() });
    const fresh = re.data.phase === "play" && re.data.ticksLeft > config.roundSeconds * config.tickHz - config.tickHz * 2;
    const [cols, rows] = mazeDims(players(w).length);
    if (fresh && (cols !== re.data.cols || rows !== re.data.rows)) {
      // The room is filling up right at the start of a round: build the maze for the new size.
      re.data.round--;
      startRound(w, re);
      return;
    }
    makeHunter(w, m, p);
    if (re.data.phase === "play") balanceRunners(w, m);
  },
  leave(w, playerId) {
    const p = get<PlayerData>(w, playerId);
    const re = get<RoundData>(w, ROUND_ID);
    if (p && re && p.data.run) {
      // Hand the role to the nearest hunter.
      const m = mazeOf(re.data);
      let best: Entity<PlayerData> | null = null, bd = Infinity;
      for (const h of activeHunters(w)) {
        if (h === p) continue;
        const d = (h.x - p.x) ** 2 + (h.y - p.y) ** 2;
        if (d < bd) { bd = d; best = h; }
      }
      despawn(w, playerId);
      if (best) {
        best.data.run = true;
        best.data.safe = config.protectTicks;
        best.data.fear = 0;
        best.data.cd = 0;
      }
      return;
    }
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
    const m = mazeOf(r);
    balanceRunners(w, m);
    const all = players(w);
    const prev = new Map<string, [number, number]>();
    for (const p of all) {
      const d = p.data;
      const inp = inputs[p.id];
      prev.set(p.id, [p.x, p.y]);
      if (d.cd > 0) d.cd--;
      if (d.safe > 0) d.safe--;
      if (d.fear > 0) d.fear--;
      if (d.out > 0) {
        p.vx = 0;
        p.vy = 0;
        if (--d.out === 0) { d.dir = -1; d.want = 0; }
        continue;
      }
      applyInput(d, inp);
      if (inp?.action && d.cd <= 0) d.cd = cooldownOf(d);
      moveOne(w, m, p, speedOf(m, p));
    }
    // Runners eat pellets and power-ups (eaten ones grow back first).
    for (let k = 2; k < r.orbs.length; k += 3) if (r.orbs[k] > 0) r.orbs[k]--;
    const runners = all.filter((p) => p.data.run);
    for (const p of runners) {
      eatAt(w, r, m, p);
      for (let k = 0; k + 2 < r.orbs.length; k += 3) {
        if (r.orbs[k + 2] > 0 || r.orbs[k] !== cellNow(m, p)) continue;
        const t = POWER_UPS[r.orbs[k + 1]] ?? POWER_UPS[0];
        if (!t) continue;
        r.orbs[k + 2] = t.regrowTicks;
        t.apply(w, p);
      }
    }
    // Contacts: scared hunters get eaten, others catch (and become the runner).
    const swapped = new Set<string>();
    const cd2 = config.catchDist * config.catchDist;
    for (const run of runners) {
      if (!run.data.run || swapped.has(run.id)) continue;
      for (const h of all) {
        if (h.data.run || h.data.out > 0 || swapped.has(h.id)) continue;
        const [rx, ry] = prev.get(run.id)!;
        const [hx, hy] = prev.get(h.id)!;
        if (closest2(rx, ry, run, hx, hy, h) >= cd2) continue;
        if (h.data.fear > 0) { eatHunter(w, m, run, h); continue; }
        if (run.data.safe > 0) continue;
        swapped.add(run.id);
        swapped.add(h.id);
        catchRunner(w, m, run, h);
        break;
      }
    }
    regrow(w, r, m, all.filter((p) => p.data.run));
    if (--r.ticksLeft <= 0) endRound(w, re);
  },
};
