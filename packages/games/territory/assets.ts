// Territory renderer: land grid (pre-rendered to a 1 px/cell canvas, drawn scaled), trails, heads,
// capture waves, kill feed, HUD and the spectator camera. Client-only state lives here and is fed by
// snapshots; it never feeds back into the game.
import { isNarrow, clamp, drawCrown, drawGlow, hudBoard, hudTimer, makeCanvas, outlined, panel, pulse, roundRect, type Fx, type GameAssets, type NameStyle, type Scene } from "@tcg/kit";
import type { Entity } from "@tcg/shared";
import { config } from "./config.js";
import { DIRS, MAX_SLOTS, NEUTRAL, PICKUP_TYPES, ROCK, ROUND_ID, WORLD_PX, boosting, decodeLand, own, trailCells, type PlayerData, type RoundData } from "./rules.js";

const C = config.cell;
const GOAL = "Leave your land, loop back to claim. Touch a trail to kill its owner.";

export const scene: Scene = { width: WORLD_PX, height: WORLD_PX, background: "#08090f", zoom: 1.5 };

type Ents = Record<string, Entity>;
type P = Entity<PlayerData>;

// --- colours -------------------------------------------------------------------------------------------

// The first 12 slots get hand-spread hues (neighbours in join order far apart, alternating lightness);
// later slots continue by the golden angle.
const HUES = [355, 185, 55, 235, 120, 295, 25, 205, 85, 265, 150, 325];
const LIGHT = [0.55, 0.45, 0.5, 0.6, 0.42, 0.58, 0.52, 0.4, 0.48, 0.65, 0.5, 0.45];
function hueOf(slot: number): number {
  return slot < HUES.length ? HUES[slot] : (HUES[slot % HUES.length] + 137.5 * Math.floor(slot / HUES.length)) % 360;
}
function hslRgb(h: number, s: number, l: number): [number, number, number] {
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [Math.round(f(0) * 255), Math.round(f(8) * 255), Math.round(f(4) * 255)];
}
interface Colors { land: [number, number, number]; lip: [number, number, number]; css: string; edge: string; head: string; trail: string; dark: string; name: string }
const COLORS: Colors[] = [];
for (let s = 0; s < MAX_SLOTS; s++) {
  const h = hueOf(s);
  const l = LIGHT[s % LIGHT.length];
  COLORS.push({
    land: hslRgb(h, 0.72, l * 0.88),
    lip: hslRgb(h, 0.6, l * 0.4),
    css: `hsl(${h} 72% ${Math.round(l * 100)}%)`,
    edge: `hsl(${h} 95% ${Math.round(58 + l * 24)}%)`,
    head: `hsl(${h} 85% 62%)`,
    trail: `hsl(${h} 90% 72%)`,
    dark: `hsl(${h} 55% 26%)`,
    name: `hsl(${h} 95% 80%)`,
  });
}
export const colorOf = (slot: number): Colors => COLORS[((slot % MAX_SLOTS) + MAX_SLOTS) % MAX_SLOTS];

// --- client state ----------------------------------------------------------------------------------------

let latest: Ents = {};
let round: RoundData | null = null;
let grid: Uint8Array = new Uint8Array(0);
let gridKey = "";
let landCanvas: HTMLCanvasElement | OffscreenCanvas | null = null;
let lipCanvas: HTMLCanvasElement | OffscreenCanvas | null = null;
let landKey = "";
const slotToId = new Map<number, string>();
let leader = "";
// Interpolated / predicted heads seen in the last frame (trails are drawn before entities).
const heads = new Map<string, { x: number; y: number; t: number[]; c: number; time: number }>();

interface Flash { cells: Int32Array; dist: Float32Array; t0: number; speed: number; maxD: number; color: string }
const flashes: Flash[] = [];
interface Popup { x: number; y: number; text: string; color: string; t0: number; life: number; size: number }
const popups: Popup[] = [];
interface Feed { killer: number; victim: number; t0: number; killerName: string; victimName: string }
const feed: Feed[] = [];
interface Ghost { cells: number[]; color: string; t0: number }
let ghost: Ghost | null = null;
let myLast: { cap: number; t: number[]; c: number; alive: boolean } | null = null;
let lastKill: { x: number; y: number; t0: number; id: string } | null = null;
let roundStartTime = -99;
let mySpawnTime = -99;
let camTarget: { id: string; since: number } | null = null;

const num = (v: unknown, d = 0) => (typeof v === "number" && Number.isFinite(v) ? v : d);
const pd = (e: Entity | undefined): PlayerData | null => (e && e.kind === "player" ? (e.data as unknown as PlayerData) : null);
const isAlive = (d: PlayerData | null) => !!d && num(d.rt) <= 0;
const rdOf = (ents: Readonly<Ents> | null): RoundData | null => {
  const e = ents?.[ROUND_ID];
  const d = e?.data as unknown as RoundData | undefined;
  return d && typeof d.land === "string" && num(d.side) > 0 ? d : null;
};
const cx = (r: RoundData, c: number) => (r.off + (c % r.side)) * C + C / 2;
const cy = (r: RoundData, c: number) => (r.off + Math.floor(c / r.side)) * C + C / 2;
const pct = (n: number) => (round ? (n / Math.max(1, round.total)) * 100 : 0);
const fmtPct = (v: number) => (v >= 10 ? v.toFixed(0) : v.toFixed(1)) + "%";
function nameOf(fx: Fx, id: string | undefined): string {
  return (id && fx.names?.[id]) || "player";
}
function playersOf(ents: Readonly<Ents>): P[] {
  const out: P[] = [];
  for (const id in ents) if (ents[id].kind === "player") out.push(ents[id] as unknown as P);
  return out;
}

function decodeFor(r: RoundData): Uint8Array {
  const key = `${r.round}|${r.side}|${r.land}`;
  if (key !== gridKey) {
    grid = decodeLand(r.land, r.side * r.side, r.side);
    gridKey = key;
  }
  return grid;
}

// --- land canvases ---------------------------------------------------------------------------------------

function fadeOf(slot: number): number {
  const id = slotToId.get(slot);
  const d = id ? pd(latest[id]) : null;
  if (!d || num(d.rt) <= 0) return 1;
  // Dead: the land fades out over fadeTicks, then the server clears it.
  const fading = num(d.rt) - (config.respawnTicks - config.fadeTicks);
  return clamp(fading / config.fadeTicks, 0, 1) * 0.6;
}

function rebuildLand(r: RoundData): void {
  const side = r.side;
  const g = decodeFor(r);
  const fades = new Float32Array(MAX_SLOTS + 1).fill(1);
  let anyFade = false;
  for (const [slot] of slotToId) { const f = fadeOf(slot); fades[slot] = f; if (f < 1) anyFade = true; }
  const key = `${gridKey}|${anyFade ? Array.from(fades).join(",") : ""}`;
  if (key === landKey && landCanvas) return;
  landKey = key;
  if (!landCanvas || landCanvas.width !== side) { landCanvas = makeCanvas(side, side); lipCanvas = makeCanvas(side, side); }
  const lctx = landCanvas.getContext("2d") as CanvasRenderingContext2D;
  const sctx = lipCanvas!.getContext("2d") as CanvasRenderingContext2D;
  const img = lctx.createImageData(side, side);
  const lip = sctx.createImageData(side, side);
  for (let i = 0; i < g.length; i++) {
    const v = g[i];
    if (v === NEUTRAL) continue;
    const o = i * 4;
    if (v === ROCK) {
      img.data[o] = 70; img.data[o + 1] = 78; img.data[o + 2] = 96; img.data[o + 3] = 255;
      lip.data[o] = 30; lip.data[o + 1] = 34; lip.data[o + 2] = 44; lip.data[o + 3] = 255;
      continue;
    }
    const col = colorOf(v - 1);
    const a = Math.round(255 * (fades[v - 1] ?? 1));
    img.data[o] = col.land[0]; img.data[o + 1] = col.land[1]; img.data[o + 2] = col.land[2]; img.data[o + 3] = a;
    lip.data[o] = col.lip[0]; lip.data[o + 1] = col.lip[1]; lip.data[o + 2] = col.lip[2]; lip.data[o + 3] = a;
  }
  lctx.putImageData(img, 0, 0);
  sctx.putImageData(lip, 0, 0);
}

// --- background: floor, land, trails ---------------------------------------------------------------------

function wantZoom(fx: Fx): number {
  const W = fx.camera.viewW, H = fx.camera.viewH;
  const watching = !(fx.me && latest[fx.me]);
  // About 34 cells across the screen's mean side (46 when watching), never fewer than 28 on the short side.
  const cells = watching ? 46 : 34;
  return clamp(Math.min(Math.sqrt(W * H) / (C * cells), Math.min(W, H) / (C * 28)), 0.5, 3);
}

export function drawBackground(ctx: CanvasRenderingContext2D, fx: Fx): void {
  const z = wantZoom(fx);
  fx.camera.zoom += (z - fx.camera.zoom) * Math.min(1, fx.dt * 3);
  const r = round;
  if (!r) return;
  const x0 = r.off * C, y0 = r.off * C, S = r.side * C;
  // Keep the camera on the map: only a thin margin of the outside is ever visible.
  const pad = C * 3;
  const topPad = Math.max(pad, 74 / fx.camera.zoom);
  const left = isNarrow(fx.camera.viewW, fx.camera.viewH) ? pad : 210 / fx.camera.zoom; // room for the board
  fx.camera.bounds = { x: x0 - left, y: y0 - topPad, w: S + left + pad, h: S + topPad + pad };
  const tl = fx.camera.screenToWorld(0, 0), br = fx.camera.screenToWorld(fx.camera.viewW, fx.camera.viewH);
  // Outside: faint diagonal hatching, so the edge of the map reads as an edge.
  ctx.strokeStyle = "rgba(139,140,255,0.07)";
  ctx.lineWidth = 5;
  ctx.beginPath();
  const hh = br.y - tl.y;
  for (let x = Math.floor((tl.x - hh) / 22) * 22; x < br.x; x += 22) { ctx.moveTo(x, br.y); ctx.lineTo(x + hh, tl.y); }
  ctx.stroke();
  // Floor with a subtle grid (only the visible part).
  ctx.fillStyle = "#10131f";
  ctx.fillRect(x0, y0, S, S);
  const gx0 = Math.max(0, Math.floor((tl.x - x0) / C)), gx1 = Math.min(r.side, Math.ceil((br.x - x0) / C));
  const gy0 = Math.max(0, Math.floor((tl.y - y0) / C)), gy1 = Math.min(r.side, Math.ceil((br.y - y0) / C));
  ctx.fillStyle = "#363d63";
  for (let y = gy0; y <= gy1; y++) for (let x = gx0; x <= gx1; x++) {
    const d = x % 4 === 0 && y % 4 === 0 ? 3 : 1.5;
    ctx.fillRect(x0 + x * C - d / 2, y0 + y * C - d / 2, d, d);
  }
  // Land: lip (3D edge), the top surface, then a checker sheen and a bright neon border per owner.
  rebuildLand(r);
  if (landCanvas && lipCanvas) {
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(lipCanvas as CanvasImageSource, x0, y0 + 6, S, S);
    ctx.drawImage(landCanvas as CanvasImageSource, x0, y0, S, S);
    ctx.imageSmoothingEnabled = true;
    drawLandDetail(ctx, r, x0, y0, gx0, gx1, gy0, gy1);
  }
  // Own capture waiting for the server: the claimed cells already show.
  if (ghost) {
    if (fx.time - ghost.t0 > 0.6) ghost = null;
    else {
      ctx.fillStyle = ghost.color;
      for (const c of ghost.cells) ctx.fillRect(cx(r, c) - C / 2, cy(r, c) - C / 2, C, C);
    }
  }
  // Capture waves: a bright front sweeps out from where the loop closed.
  for (let k = flashes.length - 1; k >= 0; k--) {
    const f = flashes[k];
    const age = fx.time - f.t0;
    if (age > f.maxD / f.speed + 0.45) { flashes.splice(k, 1); continue; }
    for (let i = 0; i < f.cells.length; i++) {
      const local = age - f.dist[i] / f.speed;
      if (local < 0 || local > 0.45) continue;
      const a = (1 - local / 0.45);
      const c = f.cells[i];
      ctx.globalAlpha = a * 0.75;
      ctx.fillStyle = "#ffffff";
      const grow = (1 - a) * 2;
      ctx.fillRect(cx(r, c) - C / 2 - grow, cy(r, c) - C / 2 - grow, C + grow * 2, C + grow * 2);
    }
    ctx.globalAlpha = 1;
  }
  // Map border.
  ctx.strokeStyle = "rgba(139,140,255,0.14)";
  ctx.lineWidth = 14;
  ctx.strokeRect(x0 - 4, y0 - 4, S + 8, S + 8);
  ctx.strokeStyle = "#8b8cff";
  ctx.lineWidth = 3;
  ctx.strokeRect(x0 - 2, y0 - 2, S + 4, S + 4);
  // Trails of every living player (heads are drawn as entities on top).
  for (const p of playersOf(latest)) {
    const d = p.data;
    if (!isAlive(d)) continue;
    const h = heads.get(p.id);
    const fresh = h && fx.time - h.time < 0.25;
    const t = fresh ? h!.t : d.t;
    if (!Array.isArray(t) || !t.length) continue;
    drawTrail(ctx, r, t, fresh ? h!.c : d.c, fresh ? h!.x : p.x, fresh ? h!.y : p.y, colorOf(d.s), fx, p.id === fx.me);
  }
}

/** Checker sheen on owned cells and a glowing line where an owner's land ends (visible cells only, one path per owner). */
function drawLandDetail(ctx: CanvasRenderingContext2D, r: RoundData, x0: number, y0: number, gx0: number, gx1: number, gy0: number, gy1: number): void {
  const side = r.side;
  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= side || y >= side ? NEUTRAL : grid[y * side + x]);
  const edges = new Map<number, number[]>();
  ctx.beginPath();
  for (let y = gy0; y < gy1; y++) {
    for (let x = gx0; x < gx1; x++) {
      const v = grid[y * side + x];
      if (v === NEUTRAL || v === ROCK) continue;
      const px = x0 + x * C, py = y0 + y * C;
      if ((x + y) & 1) ctx.rect(px, py, C, C);
      const t = at(x, y - 1) !== v, b = at(x, y + 1) !== v, l = at(x - 1, y) !== v, rr = at(x + 1, y) !== v;
      if (!t && !b && !l && !rr) continue;
      let e = edges.get(v);
      if (!e) { e = []; edges.set(v, e); }
      // Inset by the line's half width, so neighbours' borders sit side by side.
      const i = 1.25;
      if (t) e.push(px + (l ? i : -i), py + i, px + C - (rr ? i : -i), py + i);
      if (b) e.push(px + (l ? i : -i), py + C - i, px + C - (rr ? i : -i), py + C - i);
      if (l) e.push(px + i, py + (t ? i : -i), px + i, py + C - (b ? i : -i));
      if (rr) e.push(px + C - i, py + (t ? i : -i), px + C - i, py + C - (b ? i : -i));
    }
  }
  ctx.fillStyle = "rgba(255,255,255,0.055)";
  ctx.fill();
  ctx.lineCap = "round";
  for (const [v, e] of edges) {
    const fade = fadeOf(v - 1);
    ctx.beginPath();
    for (let k = 0; k < e.length; k += 4) { ctx.moveTo(e[k], e[k + 1]); ctx.lineTo(e[k + 2], e[k + 3]); }
    ctx.strokeStyle = colorOf(v - 1).edge;
    ctx.globalAlpha = 0.16 * fade;
    ctx.lineWidth = 9;
    ctx.stroke();
    ctx.globalAlpha = fade;
    ctx.lineWidth = 2.5;
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  ctx.lineCap = "butt";
}

/** Trail polyline: exit cell, turn cells, the head's cell, then the head itself (it may be between cells). */
function drawTrail(ctx: CanvasRenderingContext2D, r: RoundData, t: readonly number[], head: number, hx: number, hy: number, col: Colors, fx: Fx, mine: boolean): void {
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(cx(r, t[0]), cy(r, t[0]));
  for (let i = 1; i < t.length; i++) ctx.lineTo(cx(r, t[i]), cy(r, t[i]));
  const hcx = cx(r, head), hcy = cy(r, head);
  ctx.lineTo(hcx, hcy);
  // The head is on the line from its cell along its heading; snap tiny interpolation drift onto it.
  if (Math.abs(hx - hcx) < 0.5 || Math.abs(hy - hcy) < 0.5) ctx.lineTo(hx, hy);
  ctx.strokeStyle = col.trail;
  ctx.globalAlpha = 0.2;
  ctx.lineWidth = C * 1.15;
  ctx.stroke();
  ctx.globalAlpha = 1;
  ctx.strokeStyle = col.dark;
  ctx.lineWidth = C * 0.62;
  ctx.stroke();
  ctx.strokeStyle = col.trail;
  ctx.lineWidth = C * 0.42;
  ctx.stroke();
  // Marching dashes: this line is alive (and deadly for its owner).
  ctx.setLineDash([C * 0.5, C * 0.5]);
  ctx.lineDashOffset = -fx.time * C * 3;
  ctx.strokeStyle = mine ? "rgba(255,255,255,0.8)" : "rgba(255,255,255,0.45)";
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.restore();
}

// --- entities --------------------------------------------------------------------------------------------

function drawPlayer(ctx: CanvasRenderingContext2D, e: P, fx: Fx): void {
  const d = e.data;
  if (!d || typeof d.s !== "number") return;
  const col = colorOf(d.s);
  const mine = e.id === fx.me;
  if (mine) trackMine(e, fx);
  heads.set(e.id, { x: e.x, y: e.y, t: Array.isArray(d.t) ? d.t : [], c: d.c, time: fx.time });
  if (!isAlive(d)) return;
  const dir = DIRS[d.d] ?? DIRS[1];
  const boost = boosting(d);
  const s = C * 1.5; // drawn larger than its cell, so it reads on stream
  ctx.save();
  if (boost) {
    drawGlow(ctx, e.x, e.y, C * 2.2, col.trail, 0.7);
    fx.particles.emit({ x: e.x - dir[0] * C * 0.5, y: e.y - dir[1] * C * 0.5, count: 2, color: col.trail, speed: 40, life: 0.35, size: 3, drag: 4 });
  }
  if (num(d.p) > 0) ctx.globalAlpha = Math.sin(fx.time * 26) > 0 ? 1 : 0.45;
  // Squash along the heading: stretched when boosting.
  const sx = dir[0] ? (boost ? 1.25 : 1.08) : boost ? 0.85 : 0.95;
  const sy = dir[1] ? (boost ? 1.25 : 1.08) : boost ? 0.85 : 0.95;
  const w = s * sx, h = s * sy;
  ctx.fillStyle = "rgba(0,0,0,0.35)";
  roundRect(ctx, e.x - w / 2, e.y - h / 2 + 5, w, h, 8);
  ctx.fill();
  ctx.fillStyle = col.head;
  roundRect(ctx, e.x - w / 2, e.y - h / 2, w, h, 8);
  ctx.fill();
  ctx.save();
  ctx.clip();
  ctx.fillStyle = "rgba(10,6,40,0.28)";
  ctx.fillRect(e.x - w / 2, e.y + h * 0.24, w, h * 0.3);
  ctx.fillStyle = "rgba(255,255,255,0.45)";
  ctx.fillRect(e.x - w / 2, e.y - h / 2, w, h * 0.16);
  ctx.restore();
  roundRect(ctx, e.x - w / 2, e.y - h / 2, w, h, 8);
  ctx.lineWidth = mine ? 3 : 2.5;
  ctx.strokeStyle = mine ? "#ffffff" : "#0c0f1c";
  ctx.stroke();
  // Eyes look where it is heading.
  const ex = dir[0] * 4, ey = dir[1] * 4;
  const px = -dir[1], py = dir[0];
  for (const k of [-1, 1]) {
    const x = e.x + ex + px * k * 5.2, y = e.y + ey + py * k * 5.2;
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(x, y, 4.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#0b0e14";
    ctx.beginPath();
    ctx.arc(x + dir[0] * 1.6, y + dir[1] * 1.6, 2.3, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  if (num(d.p) > 0) {
    ctx.strokeStyle = "rgba(190,240,255,0.9)";
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 4]);
    ctx.lineDashOffset = -fx.time * 20;
    ctx.beginPath();
    ctx.arc(e.x, e.y, C * 1.3, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  if (round?.phase === "results" && e.id === round.winner) {
    drawGlow(ctx, e.x, e.y - C, 40, "#ffd23a", 0.6);
    drawCrown(ctx, e.x, e.y - h / 2 - 6 - Math.abs(Math.sin(fx.time * 3)) * 4, 13);
  } else if (e.id === leader && round?.phase === "play") {
    drawGlow(ctx, e.x, e.y - C, 16, "#ffd23a", 0.35);
    drawCrown(ctx, e.x, e.y - h / 2 - 1 + Math.sin(fx.time * 4) * 1.2, 9, 0);
  }
  ctx.restore();
}

function drawPickup(ctx: CanvasRenderingContext2D, e: Entity, fx: Fx): void {
  const t = PICKUP_TYPES.find((p) => p.name === (e.data as { type?: string }).type);
  const color = t?.color ?? "#ffffff";
  const bob = Math.sin(fx.time * 3 + e.x) * 2;
  drawGlow(ctx, e.x, e.y + bob, C * 1.4, color, 0.5 + 0.2 * pulse(fx.time, 1));
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(e.x, e.y + bob, C * 0.4, 0, Math.PI * 2);
  ctx.fill();
}

export function drawEntity(ctx: CanvasRenderingContext2D, e: Entity, fx: Fx): void {
  if (e.kind === "player") drawPlayer(ctx, e as unknown as P, fx);
  else if (e.kind === "pickup") drawPickup(ctx, e, fx);
}

export function nameStyle(e: Entity, _name: string, _fx: Fx): NameStyle {
  const d = pd(e);
  if (!d) return { alpha: 0.3 };
  return { color: "#ffffff", alpha: isAlive(d) ? 1 : 0.3, dy: e.id === leader ? -18 : -8, size: 12 };
}

/** Own (predicted) player: a capture shows at once, before the server's land arrives. */
function trackMine(e: P, fx: Fx): void {
  const d = e.data;
  const alive = isAlive(d);
  if (myLast && alive && myLast.alive && num(d.cap) > myLast.cap && myLast.t.length && round) {
    ghost = { cells: trailCells(round.side, myLast.t, d.c), color: colorOf(d.s).css, t0: fx.time };
  }
  if (myLast && !myLast.alive && alive) mySpawnTime = fx.time;
  myLast = { cap: num(d.cap), t: Array.isArray(d.t) ? [...d.t] : [], c: d.c, alive };
}

// --- snapshot effects ------------------------------------------------------------------------------------

function popup(x: number, y: number, text: string, color: string, fx: Fx, life = 1.3, size = 16): void {
  popups.push({ x, y, text, color, t0: fx.time, life, size });
  if (popups.length > 30) popups.shift();
}

function nearMe(x: number, y: number, fx: Fx): number {
  const me = fx.me ? latest[fx.me] : undefined;
  if (!me) {
    const c = fx.camera;
    return clamp(1 - Math.hypot(c.x - x, c.y - y) / 900, 0.15, 1);
  }
  return clamp(1 - Math.hypot(me.x - x, me.y - y) / 700, 0.1, 1);
}

export function onSnapshot(prev: Readonly<Ents> | null, next: Readonly<Ents>, fx: Fx): void {
  latest = next as Ents;
  const r1 = rdOf(next);
  round = r1;
  slotToId.clear();
  const list = playersOf(next);
  for (const p of list) if (p.data && typeof p.data.s === "number") slotToId.set(p.data.s, p.id);
  let best: P | null = null;
  for (const p of list) if (isAlive(p.data) && p.data.n > 0 && (!best || p.data.n > best.data.n)) best = p;
  leader = best?.id ?? "";
  if (!r1) return;
  const r0 = rdOf(prev);
  if (!prev || !r0) { roundStartTime = fx.time; return; }
  if (r0.phase === "play" && r1.phase === "results") {
    const wEnt = next[r1.winner];
    if (wEnt) for (let k = 0; k < 3; k++) fx.particles.emit({ x: wEnt.x, y: wEnt.y, count: 40, color: ["#ffd54a", "#ffffff", colorOf(pd(wEnt)!.s).trail][k], speed: 260, life: 1.4, size: 3, drag: 2 });
    fx.sfx.play(r1.winner && r1.winner === fx.me ? "win" : "powerup");
  }
  if (r0.round !== r1.round) {
    roundStartTime = fx.time;
    fx.sfx.play("whoosh", { volume: 0.6 });
    flashes.length = 0;
    popups.length = 0;
    feed.length = 0;
    ghost = null;
    return;
  }
  if (r1.phase !== "play") return;
  // Last seconds: a tick per second.
  const s0 = Math.ceil(num(r0.ticksLeft) / config.tickHz), s1 = Math.ceil(num(r1.ticksLeft) / config.tickHz);
  if (s1 < s0 && s1 <= 5 && s1 > 0) fx.sfx.play("blip", { volume: 0.5, pitch: 1 + (5 - s1) * 0.08 });
  const g0 = decodeLand(r0.land, r0.side * r0.side, r0.side);
  const g1 = decodeFor(r1);
  if (g0.length !== g1.length) return;

  // Captures: a player whose capture counter went up; its wave starts where it re-entered its land.
  for (const p of list) {
    const q = prev[p.id] as unknown as P | undefined;
    if (!q || !p.data || !q.data || num(p.data.cap) <= num(q.data.cap) || !isAlive(p.data)) continue;
    const v = own(p.data.s);
    const cells: number[] = [];
    for (let i = 0; i < g1.length; i++) if (g1[i] === v && g0[i] !== v) cells.push(i);
    if (!cells.length) continue;
    const ox = p.data.c % r1.side, oy = Math.floor(p.data.c / r1.side);
    const dist = new Float32Array(cells.length);
    let maxD = 1;
    cells.forEach((c, i) => { const dd = Math.hypot((c % r1.side) - ox, Math.floor(c / r1.side) - oy); dist[i] = dd; maxD = Math.max(maxD, dd); });
    const speed = Math.max(30, maxD / 0.45);
    if (cells.length <= 6000) flashes.push({ cells: Int32Array.from(cells), dist, t0: fx.time, speed, maxD, color: colorOf(p.data.s).trail });
    const gain = pct(cells.length);
    const mine = p.id === fx.me;
    const vol = mine ? 1 : 0.5 * nearMe(p.x, p.y, fx);
    if (cells.length >= 4) {
      popup(p.x, p.y - 22, `+${gain >= 1 ? gain.toFixed(1) : gain.toFixed(2)}%`, colorOf(p.data.s).name, fx, 1.3, mine ? 22 : 15 + Math.min(10, cells.length / 40));
      fx.sfx.play("coin", { volume: vol, pitch: clamp(0.8 + cells.length / 400, 0.8, 1.6) });
      if (cells.length > 80) { fx.sfx.play("powerup", { volume: vol * 0.7 }); if (vol > 0.5) fx.camera.shake(3 + Math.min(6, cells.length / 150), 0.25); }
      // Sparks along the closed loop.
      const step = Math.max(1, Math.floor(cells.length / 40));
      for (let i = 0; i < cells.length; i += step) {
        fx.particles.emit({ x: cx(r1, cells[i]), y: cy(r1, cells[i]), count: 1, color: colorOf(p.data.s).trail, speed: 60, life: 0.6, size: 3, drag: 3 });
      }
    }
  }

  // Deaths: burst + the trail shatters. Who did it comes from the round's kill feed.
  const newDeaths = Math.max(0, num(r1.deaths) - num(r0.deaths));
  const killerOf = new Map<number, number>();
  const fd = Array.isArray(r1.feed) ? r1.feed : [];
  for (let k = Math.max(0, fd.length - newDeaths * 2); k + 1 < fd.length; k += 2) {
    killerOf.set(fd[k + 1], fd[k]);
    const killerId = slotToId.get(fd[k]);
    const victimId = slotToId.get(fd[k + 1]);
    feed.push({ killer: fd[k], victim: fd[k + 1], t0: fx.time, killerName: killerId ? nameOf(fx, killerId) : "", victimName: nameOf(fx, victimId) });
    if (feed.length > 5) feed.shift();
  }
  for (const p of list) {
    const q = prev[p.id] as unknown as P | undefined;
    if (!q || !isAlive(q.data) || isAlive(p.data)) continue;
    const col = colorOf(p.data.s);
    const mine = p.id === fx.me;
    const vol = mine ? 1 : 0.6 * nearMe(q.x, q.y, fx);
    fx.particles.emit({ x: q.x, y: q.y, count: 45, color: col.trail, speed: 240, life: 0.9, size: 4, drag: 2 });
    fx.particles.emit({ x: q.x, y: q.y, count: 15, color: "#ffffff", speed: 160, life: 0.5, size: 3, drag: 3 });
    if (Array.isArray(q.data.t) && q.data.t.length) {
      const cells = trailCells(r0.side, q.data.t, q.data.c);
      for (let i = 0; i < cells.length; i += 2) {
        fx.particles.emit({ x: cx(r0, cells[i]), y: cy(r0, cells[i]), count: 2, color: col.trail, speed: 70, life: 0.7, size: 3, drag: 2, gravity: 120, additive: false });
      }
    }
    fx.sfx.play(mine ? "die" : "explode", { volume: vol, pitch: 0.9 + (p.data.s % 5) * 0.05 });
    if (mine) fx.camera.shake(14, 0.5);
    else if (vol > 0.5) fx.camera.shake(5, 0.25);
    const by = killerOf.get(p.data.s);
    const killerId = by !== undefined && by >= 0 ? slotToId.get(by) : undefined;
    if (killerId) {
      popup(q.x, q.y - 30, `${nameOf(fx, killerId)} cut ${nameOf(fx, p.id)}!`, colorOf(by!).name, fx, 1.8, 17);
      if (killerId === fx.me) { fx.sfx.play("laser", { volume: 0.9 }); popup(q.x, q.y - 52, "+1 KILL", "#ffd54a", fx, 1.6, 22); }
    } else popup(q.x, q.y - 30, `${nameOf(fx, p.id)} hit own trail`, "#ff9a9a", fx, 1.6, 15);
    lastKill = { x: q.x, y: q.y, t0: fx.time, id: killerId ?? p.id };
  }

  // Boost starts and respawns.
  for (const p of list) {
    const q = prev[p.id] as unknown as P | undefined;
    if (!q || !p.data || !q.data) continue;
    if (p.id === fx.me && num(p.data.cd) > num(q.data.cd) + 1) fx.sfx.play("whoosh", { volume: 0.8 });
    if (!isAlive(q.data) && isAlive(p.data)) {
      fx.particles.emit({ x: p.x, y: p.y, count: 24, color: colorOf(p.data.s).trail, speed: 120, life: 0.6, size: 3, drag: 3 });
      if (p.id === fx.me) { fx.sfx.play("powerup", { volume: 0.5 }); mySpawnTime = fx.time; }
    }
  }
}

// --- spectator camera ------------------------------------------------------------------------------------

/**
 * Results: the winner. A fresh kill: where it happened (2 s). Otherwise the player with the longest
 * trail out (the one most at risk), held at least 3 s; nobody out: the leader.
 */
export function spectateTarget(list: readonly Entity[], _names: Readonly<Record<string, string>>, fx: Fx): { x: number; y: number; focus?: string } | null {
  const r = round;
  if (!r) return null;
  const ps = list.filter((e) => e.kind === "player") as unknown as P[];
  if (r.phase === "results") {
    const w = ps.find((p) => p.id === r.winner);
    return w ? { x: w.x, y: w.y, focus: w.id } : { x: (r.off + r.side / 2) * C, y: (r.off + r.side / 2) * C };
  }
  if (lastKill && fx.time - lastKill.t0 < 2) return { x: lastKill.x, y: lastKill.y, focus: lastKill.id };
  const exposure = (p: P) => (isAlive(p.data) && Array.isArray(p.data.t) && p.data.t.length ? trailCells(r.side, p.data.t, p.data.c).length : 0);
  const cur = camTarget ? ps.find((p) => p.id === camTarget!.id) : undefined;
  const hold = cur && isAlive(cur.data) && fx.time - camTarget!.since < 3;
  if (!hold) {
    let best: P | undefined, bestE = 5;
    for (const p of ps) { const e = exposure(p); if (e > bestE) { bestE = e; best = p; } }
    if (!best) best = ps.find((p) => p.id === leader) ?? ps.find((p) => isAlive(p.data));
    // Keep the current one while it is still out and not much less exposed.
    if (cur && isAlive(cur.data) && best && exposure(cur) >= bestE * 0.7 && exposure(cur) > 0) best = cur;
    if (best && best.id !== camTarget?.id) camTarget = { id: best.id, since: fx.time };
  }
  const t = camTarget ? ps.find((p) => p.id === camTarget!.id) : undefined;
  return t ? { x: t.x, y: t.y, focus: t.id } : null;
}

// --- HUD -------------------------------------------------------------------------------------------------

const touchUI = () => typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;

function drawMinimap(ctx: CanvasRenderingContext2D, fx: Fx, x: number, y: number, size: number): void {
  const r = round;
  if (!r || !landCanvas) return;
  panel(ctx, x - 4, y - 4, size + 8, size + 8, 0.6);
  ctx.fillStyle = "#10131f";
  ctx.fillRect(x, y, size, size);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(landCanvas as CanvasImageSource, x, y, size, size);
  ctx.imageSmoothingEnabled = true;
  const k = size / (r.side * C);
  for (const p of playersOf(latest)) {
    if (!isAlive(p.data)) continue;
    const px = x + (p.x - r.off * C) * k, py = y + (p.y - r.off * C) * k;
    const mine = p.id === fx.me;
    ctx.fillStyle = mine ? "#ffffff" : colorOf(p.data.s).trail;
    ctx.fillRect(px - (mine ? 2.5 : 1.5), py - (mine ? 2.5 : 1.5), mine ? 5 : 3, mine ? 5 : 3);
  }
  // The camera's view.
  const tl = fx.camera.screenToWorld(0, 0), br = fx.camera.screenToWorld(fx.camera.viewW, fx.camera.viewH);
  ctx.strokeStyle = "rgba(255,255,255,0.5)";
  ctx.lineWidth = 1;
  const vx = clamp(x + (tl.x - r.off * C) * k, x, x + size), vy = clamp(y + (tl.y - r.off * C) * k, y, y + size);
  const vx2 = clamp(x + (br.x - r.off * C) * k, x, x + size), vy2 = clamp(y + (br.y - r.off * C) * k, y, y + size);
  ctx.strokeRect(vx, vy, vx2 - vx, vy2 - vy);
}

export function drawOverlay(ctx: CanvasRenderingContext2D, fx: Fx): void {
  const W = fx.camera.viewW, H = fx.camera.viewH;
  const r = round;
  if (!r) return;
  const narrow = isNarrow(W, H);
  const touch = touchUI();
  const list = playersOf(latest).filter((p) => p.data && typeof p.data.s === "number");
  const ranked = [...list].sort((a, b) => num(b.data.n) - num(a.data.n) || num(b.data.k) - num(a.data.k) || (a.id < b.id ? -1 : 1));
  const me = fx.me ? (latest[fx.me] as unknown as P | undefined) : undefined;
  const md = me?.data;
  const play = r.phase === "play";
  ctx.save();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  // Danger: my trail is out and an enemy head is close to it.
  if (md && isAlive(md) && play && Array.isArray(md.t) && md.t.length) {
    const cells = trailCells(r.side, md.t, md.c);
    let near = 99;
    for (const p of list) {
      if (p === me || !isAlive(p.data)) continue;
      for (let i = 0; i < cells.length; i += 2) {
        const c = cells[i];
        near = Math.min(near, Math.abs((c % r.side) - (p.data.c % r.side)) + Math.abs(Math.floor(c / r.side) - Math.floor(p.data.c / r.side)));
      }
    }
    if (near < 10) {
      const a = (1 - near / 10) * (0.35 + 0.2 * pulse(fx.time, 0.5));
      const g = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.max(W, H) * 0.7);
      g.addColorStop(0, "rgba(255,40,60,0)");
      g.addColorStop(1, `rgba(255,40,60,${a})`);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    }
  }

  // Popups float up from where they happened.
  for (let i = popups.length - 1; i >= 0; i--) {
    const p = popups[i];
    const age = fx.time - p.t0;
    if (age > p.life) { popups.splice(i, 1); continue; }
    const s = fx.camera.worldToScreen(p.x, p.y);
    const pop = age < 0.12 ? 0.6 + (age / 0.12) * 0.5 : age < 0.22 ? 1.1 - ((age - 0.12) / 0.1) * 0.1 : 1;
    ctx.globalAlpha = clamp((p.life - age) / 0.4, 0, 1);
    ctx.font = `bold ${Math.round(p.size * pop)}px Geist, system-ui, sans-serif`;
    outlined(ctx, p.text, s.x, s.y - age * 26, p.color);
  }
  ctx.globalAlpha = 1;

  // Timer + own share: top centre (below the phone's play/watch button row).
  const secs = Math.max(0, Math.ceil(num(r.ticksLeft) / config.tickHz));
  const py = narrow ? 52 : 8;
  const timer = play ? `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}` : "ROUND OVER";
  const myRank = me ? ranked.indexOf(me) + 1 : 0;
  const sub = md ? `You ${fmtPct(pct(num(md.n)))}  ·  #${myRank} of ${ranked.length}  ·  ${num(md.k)} kills` : `Round ${r.round}  ·  ${ranked.length} players`;
  hudTimer(ctx, W / 2, py, timer, sub, { urgent: play && secs <= 10 && Math.floor(fx.time * 4) % 2 === 0, subColor: md ? colorOf(md.s).name : undefined });

  // Top 3 by land.
  if (play && ranked.length) {
    hudBoard(ctx, 8, narrow ? py + 62 : 44, narrow ? Math.min(176, W * 0.45) : 196, "MOST LAND", ranked.slice(0, 3).map((p, i) => ({
      name: nameOf(fx, p.id), value: fmtPct(pct(num(p.data.n))), color: colorOf(p.data.s).css, me: p.id === fx.me, leader: i === 0,
      icon: (c: CanvasRenderingContext2D, x: number, y: number, k: number) => { c.fillStyle = colorOf(p.data.s).css; roundRect(c, x - k, y - k + 1, k * 2, k * 2, 3); c.fill(); },
    })), narrow);
  }

  // Kill feed: top right on desktop, under the top 3 on phones.
  {
    const live = feed.filter((f) => fx.time - f.t0 < 6).slice(narrow ? -2 : -4);
    const fx0 = narrow ? 8 : W - 8, fy = narrow ? py + 62 + 31 + 3 * 20 + 8 : 40;
    ctx.font = "13px Geist, system-ui, sans-serif";
    live.forEach((f, i) => {
      const text = f.killerName ? `${f.killerName} cut ${f.victimName}` : `${f.victimName} hit own trail`;
      const w = Math.min(narrow ? W * 0.6 : 300, ctx.measureText(text).width + 20);
      const y = fy + i * 26;
      ctx.globalAlpha = clamp((6 - (fx.time - f.t0)) / 0.5, 0, 1);
      panel(ctx, narrow ? fx0 : fx0 - w, y, w, 22, 0.7);
      ctx.textAlign = "center";
      ctx.fillStyle = f.killerName ? colorOf(f.killer).name : "#ff9a9a";
      ctx.fillText(text, (narrow ? fx0 : fx0 - w) + w / 2, y + 11, w - 10);
    });
    ctx.globalAlpha = 1;
  }

  // Minimap: everyone's land at a glance (bottom right on desktop, top right on phones).
  if (narrow) drawMinimap(ctx, fx, W - 94, py + 66, 86);
  else drawMinimap(ctx, fx, W - 142, H - 142, 130);

  // Boost: cooldown ring around the touch button, or a bar at the bottom on desktop.
  if (md && isAlive(md) && play) {
    const ready = num(md.cd) === 0;
    const frac = 1 - num(md.cd) / config.boostCooldown;
    if (touch) {
      const rr = Math.max(34, Math.min(46, Math.min(W, H) * 0.1));
      const pad = Math.max(24, Math.min(W, H) * 0.06);
      const ax = W - rr - pad, ay = H - rr - pad - 12;
      ctx.lineWidth = 5;
      ctx.strokeStyle = "rgba(255,255,255,0.15)";
      ctx.beginPath();
      ctx.arc(ax, ay, rr + 6, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = ready ? "#7dffb0" : "#ffd166";
      ctx.beginPath();
      ctx.arc(ax, ay, rr + 6, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * frac);
      ctx.stroke();
      ctx.font = "bold 12px Geist, system-ui, sans-serif";
      ctx.textAlign = "center";
      outlined(ctx, ready ? "BOOST" : `${Math.ceil(num(md.cd) / config.tickHz)}s`, ax, ay - rr - 18, ready ? "#7dffb0" : "#ffd166");
    } else {
      const bw = 180, bx = W / 2 - bw / 2, by = H - 34;
      panel(ctx, bx - 6, by - 8, bw + 12, 30, 0.55);
      ctx.fillStyle = "rgba(255,255,255,0.12)";
      ctx.fillRect(bx, by + 8, bw, 6);
      ctx.fillStyle = ready ? "#7dffb0" : "#ffd166";
      ctx.fillRect(bx, by + 8, bw * frac, 6);
      ctx.font = "bold 11px Geist, system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillStyle = ready ? "#7dffb0" : "rgba(255,255,255,0.7)";
      ctx.fillText(ready ? "SPACE: BOOST READY" : `BOOST IN ${Math.ceil(num(md.cd) / config.tickHz)}s`, W / 2, by + 1);
    }
  }

  // The goal: at the start of every round and after your first spawn.
  const showGoal = play && (fx.time - roundStartTime < 7 || (md && fx.time - mySpawnTime < 5 && num(md.k) === 0 && num(md.n) < 40));
  if (showGoal) {
    const age = Math.min(fx.time - roundStartTime, md ? fx.time - mySpawnTime : 99);
    ctx.globalAlpha = clamp(Math.min(age * 3, (7 - Math.max(0, Math.min(fx.time - roundStartTime, 7))) * 2 + (md && fx.time - mySpawnTime < 5 ? 1 : 0)), 0, 1);
    ctx.textAlign = "center";
    const lines = narrow ? ["Leave your land, loop back to claim.", "Touch a trail to kill its owner."] : [GOAL];
    ctx.font = `bold ${narrow ? 16 : 20}px Geist, system-ui, sans-serif`;
    const bw = Math.min(W - 16, Math.max(...lines.map((l) => ctx.measureText(l).width)) + 36);
    const by = narrow ? H * 0.4 : H * 0.22;
    panel(ctx, W / 2 - bw / 2, by - 22, bw, 22 + lines.length * 26, 0.7);
    lines.forEach((l, i) => outlined(ctx, l, W / 2, by + i * 26, "#ffffff", 4, W - 24));
    ctx.globalAlpha = 1;
  }

  // Dead: who did it and the respawn countdown.
  if (md && !isAlive(md) && play) {
    const f = feed.slice().reverse().find((x) => x.victim === md.s);
    const line = f && f.killerName ? `Cut by ${f.killerName}` : "You hit your own trail!";
    const left = Math.max(1, Math.ceil(num(md.rt) / config.tickHz));
    ctx.font = "bold 26px Geist, system-ui, sans-serif";
    const bw = Math.min(W - 16, ctx.measureText(line).width + 48);
    const dy = H * 0.68;
    panel(ctx, W / 2 - bw / 2, dy - 44, bw, 82, 0.7);
    ctx.fillStyle = "#ff8a8a";
    ctx.fillText(line, W / 2, dy - 18, W - 40);
    ctx.font = "16px Geist, system-ui, sans-serif";
    ctx.fillStyle = "#ffffff";
    ctx.fillText(`Respawn in ${left}…`, W / 2, dy + 16);
  }

  // Results: big winner line with a crown, then the table.
  if (!play) {
    const wid = r.winner;
    const wEnt = wid ? (latest[wid] as unknown as P | undefined) : undefined;
    const title = wid ? `${nameOf(fx, wid)} wins with ${fmtPct(num(r.winPct))}!` : "Round over";
    const rows = ranked.slice(0, narrow ? 5 : 6);
    const bw = Math.min(W - 16, 420);
    const bh = 128 + rows.length * 26;
    // Below the centre: the camera shows the winner there.
    const bx = W / 2 - bw / 2, by = Math.max(py + 62, Math.min(H - bh - 8, H / 2 + 34));
    panel(ctx, bx, by, bw, bh, 0.8);
    const bounce = Math.abs(Math.sin(fx.time * 3)) * 4;
    drawCrown(ctx, W / 2, by + 34 - bounce, 16);
    ctx.font = `bold ${narrow ? 22 : 28}px Geist, system-ui, sans-serif`;
    outlined(ctx, title, W / 2, by + 58, wEnt ? colorOf(wEnt.data.s).name : "#ffd54a", 5, bw - 20);
    ctx.font = "bold 11px Geist, system-ui, sans-serif";
    ctx.fillStyle = "rgba(255,255,255,0.6)";
    ctx.textAlign = "right";
    ctx.fillText("LAND", bx + bw - 70, by + 88);
    ctx.fillText("KILLS", bx + bw - 16, by + 88);
    ctx.font = "15px Geist, system-ui, sans-serif";
    rows.forEach((p, i) => {
      const y = by + 110 + i * 26;
      const col = colorOf(p.data.s);
      ctx.textAlign = "left";
      ctx.fillStyle = col.css;
      ctx.fillRect(bx + 16, y - 7, 14, 14);
      ctx.fillStyle = p.id === fx.me ? "#ffffff" : col.name;
      ctx.fillText(`${i + 1}. ${nameOf(fx, p.id)}`, bx + 38, y, bw - 160);
      ctx.textAlign = "right";
      ctx.fillStyle = "#ffffff";
      ctx.fillText(fmtPct(pct(num(p.data.n))), bx + bw - 70, y);
      ctx.fillStyle = "rgba(255,255,255,0.75)";
      ctx.fillText(String(num(p.data.k)), bx + bw - 16, y);
    });
    ctx.textAlign = "center";
    ctx.font = "13px Geist, system-ui, sans-serif";
    ctx.fillStyle = "rgba(255,255,255,0.7)";
    ctx.fillText(`New map in ${secs}…`, W / 2, by + bh - 12);
  }
  ctx.restore();
}

export const assets = { scene, drawBackground, drawEntity, drawOverlay, onSnapshot, spectateTarget, nameStyle } satisfies GameAssets<Entity>;
