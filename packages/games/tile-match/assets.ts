// Tile match visuals, sound and HUD. Client only: everything here is drawn from the snapshots, never game state.
import { isNarrow, clamp, drawCrown, drawGlow, ease, hudBoard, hudTimer, outlined, panel, pulse, roundRect, tween, type Fx, type GameAssets, type NameStyle, type Scene } from "@tcg/kit";
import type { Entity } from "@tcg/shared";
import { config } from "./config.js";
import { COLORS, FEATURE_TYPES, FEAT_FIELDS, POP_FIELDS, RELOCATE_AT, ROUND_ID, TILE_KINDS, groupSizes, groupsOf, type PlayerData, type RoundData, type TileColor } from "./rules.js";

export const scene: Scene = { width: config.sceneW, height: config.sceneH, background: "#08090f", zoom: 1 };

type Ents = Record<string, Entity>;

// --- client-only effect state (fed by snapshots) -----------------------------------------------------------

let latest: Ents = {};
let sizes = new Map<string, number>(); // same-colour group size per tile, from the latest snapshot
let lastPopSeq = -1;
let roundSeen = -1;
let roundStartAt = -100; // fx.time when the current round (or my first snapshot) started: goal line
interface Popup { x: number; y: number; text: string; color: string; t0: number; life: number; size: number }
const popups: Popup[] = [];
interface Ring { x: number; y: number; color: string; t0: number; life: number; r0: number; r1: number; width: number }
const rings: Ring[] = [];
const squash = new Map<string, number>(); // id -> fx.time of the last squash (joined a group / landed a shove)
let lastPop: { x: number; y: number; t: number; members: string[] } | null = null;
let shownBanner = "";
let bannerAt = -100;

const RAINBOW = ["#ff4f64", "#ffc928", "#36d67e", "#3a9bff", "#b06cff"];

function num(v: unknown, d: number): number {
  return typeof v === "number" && Number.isFinite(v) ? v : d;
}
function str(v: unknown, d: string): string {
  return typeof v === "string" ? v : d;
}
function dataOf(e: Entity | undefined): Record<string, unknown> {
  return (e?.data as Record<string, unknown> | undefined) ?? {};
}
function roundOf(): RoundData | null {
  const r = latest[ROUND_ID];
  return r ? (r.data as unknown as RoundData) : null;
}
function pd(e: Entity): PlayerData {
  return e.data as unknown as PlayerData;
}
const wildOf = (e: Entity) => TILE_KINDS[num(dataOf(e).k, 0)]?.wild === true;
function colorOf(e: Entity): TileColor {
  return COLORS[clamp(num(dataOf(e).c, 0), 0, COLORS.length - 1)];
}
function hexOf(e: Entity): string {
  return wildOf(e) ? "#ffffff" : colorOf(e).hex;
}
const isPlayer = (e: Entity | undefined): e is Entity => !!e && e.kind === "player";
const popped = (e: Entity) => num(dataOf(e).d, 0) > 0;

/** The shape icon of a colour, centred at (x, y), `s` = half size. */
function shapePath(ctx: CanvasRenderingContext2D, shape: TileColor["shape"] | "spark", x: number, y: number, s: number): void {
  ctx.beginPath();
  if (shape === "circle") ctx.arc(x, y, s * 0.82, 0, Math.PI * 2);
  else if (shape === "diamond") { ctx.moveTo(x, y - s); ctx.lineTo(x + s * 0.8, y); ctx.lineTo(x, y + s); ctx.lineTo(x - s * 0.8, y); ctx.closePath(); }
  else if (shape === "triangle") { ctx.moveTo(x, y - s * 0.95); ctx.lineTo(x + s * 0.95, y + s * 0.72); ctx.lineTo(x - s * 0.95, y + s * 0.72); ctx.closePath(); }
  else if (shape === "square") ctx.rect(x - s * 0.72, y - s * 0.72, s * 1.44, s * 1.44);
  else if (shape === "hex") { for (let i = 0; i < 6; i++) { const a = Math.PI / 3 * i; ctx.lineTo(x + Math.cos(a) * s * 0.9, y + Math.sin(a) * s * 0.9); } ctx.closePath(); }
  else {
    const spikes = shape === "star" ? 5 : 4;
    const inner = shape === "star" ? 0.45 : 0.3;
    for (let i = 0; i < spikes * 2; i++) {
      const a = -Math.PI / 2 + (Math.PI / spikes) * i;
      const rr = i % 2 === 0 ? s : s * inner;
      ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
    }
    ctx.closePath();
  }
}

/**
 * A tile: a chunky block with its colour's shape as an inlay. `size` = half the side.
 * `face` gives players a pair of eyes inside the shape, looking along (lx, ly); HUD icons go without.
 */
function drawTile(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, col: TileColor, wild: boolean, time: number, face?: { lx: number; ly: number; shut: boolean; wide: boolean }): void {
  const rad = size * 0.42;
  const paint = (): string | CanvasGradient => {
    if (!wild) return col.hex;
    const g = ctx.createLinearGradient(x - size, y - size, x + size, y + size);
    const shift = (time * 0.4) % 1;
    RAINBOW.forEach((c, i) => g.addColorStop((i / RAINBOW.length + shift) % 1, c));
    return g;
  };
  // Side of the block (darker), then its top face.
  const depth = size * 0.26;
  roundRect(ctx, x - size, y - size, size * 2, size * 2 + depth, rad);
  ctx.fillStyle = paint();
  ctx.fill();
  ctx.fillStyle = "rgba(10,6,40,0.5)";
  ctx.fill();
  ctx.lineWidth = Math.max(1.5, size * 0.14);
  ctx.strokeStyle = "#0a0c18";
  ctx.stroke();
  roundRect(ctx, x - size, y - size, size * 2, size * 2, rad);
  ctx.fillStyle = paint();
  ctx.fill();
  // Light top edge.
  ctx.save();
  ctx.clip();
  ctx.fillStyle = "rgba(255,255,255,0.35)";
  ctx.fillRect(x - size, y - size, size * 2, size * 0.18);
  ctx.restore();
  // The shape, pale so it reads on every colour (and for colour-blind viewers).
  shapePath(ctx, wild ? "spark" : col.shape, x, y + size * 0.04, size * (face ? 0.78 : 0.62));
  ctx.fillStyle = "rgba(255,255,255,0.9)";
  ctx.fill();
  if (!face) return;
  const ey = y + size * (col.shape === "triangle" && !wild ? 0.26 : 0.06) + face.ly * size * 0.09;
  ctx.fillStyle = "#12142a";
  for (const s of [-1, 1]) {
    const ex = x + s * size * 0.22 + face.lx * size * 0.12;
    ctx.beginPath();
    ctx.ellipse(ex, ey, size * 0.115 * (face.wide ? 1.3 : 1), face.shut ? size * 0.03 : size * 0.18 * (face.wide ? 1.2 : 1), 0, 0, Math.PI * 2);
    ctx.fill();
  }
}

// --- camera ---------------------------------------------------------------------------------------------

function spectating(fx: Fx): boolean {
  return !fx.me || !latest[fx.me];
}

/** Zoom at which the whole arena fits on screen, leaving room for the top-3 panel and the bottom line. */
function arenaFit(fx: Fx, r: RoundData): number {
  const W = fx.camera.viewW;
  const side = isNarrow(W, fx.camera.viewH) ? 0 : 200;
  return Math.min((W - side) / (r.w + 20), (fx.camera.viewH - 104) / (r.h + 24));
}

function setCamera(fx: Fx, r: RoundData): void {
  const W = fx.camera.viewW, H = fx.camera.viewH;
  let zoom: number;
  if (spectating(fx)) {
    // Stream: the whole arena when it fits at a readable size, else a close follow of the action.
    const fit = arenaFit(fx, r);
    zoom = fit >= 0.5 ? Math.min(fit, 1.5) : clamp(Math.min(W / 1100, H / 680), 0.6, 1.2);
  } else if (isNarrow(W, H)) {
    // Phone portrait: tiles big enough to read and touch; the arena scrolls, arrows point to tiles off screen.
    zoom = clamp(W / 480, 0.7, 0.9);
  } else zoom = clamp(Math.min(W / 900, H / 600), 0.6, 1.3);
  fx.camera.zoom = zoom;
  // Let the camera scroll far enough that the arena edges clear the HUD (top bar, bottom panel / touch controls).
  const pad = 40 / zoom;
  const narrow = isNarrow(W, H);
  const top = (narrow ? 190 : 70) / zoom;
  const bottom = (spectating(fx) ? 60 : narrow ? 250 : 120) / zoom;
  // Wide screens: the arena moves right when that keeps it clear of the top-3 board.
  const left = !narrow && r.w * zoom + 210 <= W ? 200 / zoom : 0;
  fx.camera.bounds = { x: r.x - pad - left, y: r.y - top, w: r.w + pad * 2 + left, h: r.h + top + bottom };
}

// --- world ----------------------------------------------------------------------------------------------

/** Adds one rounded square to the current path (no beginPath, so a whole board is one fill). */
function slotPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, k: number): void {
  ctx.moveTo(x + k, y);
  ctx.arcTo(x + w, y, x + w, y + w, k);
  ctx.arcTo(x + w, y + w, x, y + w, k);
  ctx.arcTo(x, y + w, x, y, k);
  ctx.arcTo(x, y, x + w, y, k);
  ctx.closePath();
}

/** Beams between touching tiles of one colour: a pair reads as one thing waiting for a third. */
function drawLinks(ctx: CanvasRenderingContext2D, fx: Fx): void {
  const ps = Object.values(latest).filter((e) => isPlayer(e) && !popped(e) && (sizes.get(e.id) ?? 1) >= 2);
  ctx.lineCap = "round";
  for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++) {
    const a = ps[i], b = ps[j];
    if (!wildOf(a) && !wildOf(b) && num(dataOf(a).c, 0) !== num(dataOf(b).c, 0)) continue;
    if (Math.hypot(a.x - b.x, a.y - b.y) > a.r + b.r + config.touchSlop + 6) continue;
    const hex = wildOf(a) ? hexOf(b) : hexOf(a);
    ctx.strokeStyle = hex;
    ctx.globalAlpha = 0.3 + 0.25 * pulse(fx.time, 0.7);
    ctx.lineWidth = a.r * 2.7;
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

export function drawBackground(ctx: CanvasRenderingContext2D, fx: Fx): void {
  const r = roundOf();
  if (!r) return;
  setCamera(fx, r);
  const squeeze = r.phase === "play" && r.ticksLeft < config.squeezeSeconds * config.tickHz;
  // Floor: a board of inset slots, lighter toward the middle.
  const g0 = ctx.createRadialGradient(r.x + r.w / 2, r.y + r.h / 2, 20, r.x + r.w / 2, r.y + r.h / 2, r.w * 0.62);
  g0.addColorStop(0, "#1f2450");
  g0.addColorStop(1, "#121530");
  ctx.fillStyle = g0;
  ctx.fillRect(r.x, r.y, r.w, r.h);
  ctx.save();
  ctx.beginPath();
  ctx.rect(r.x, r.y, r.w, r.h);
  ctx.clip();
  const cell = 55;
  const mx = r.x + r.w / 2, my = r.y + r.h / 2;
  const nx = Math.ceil(r.w / 2 / cell), ny = Math.ceil(r.h / 2 / cell);
  ctx.beginPath();
  for (let cy = -ny; cy < ny; cy++) for (let cx = -nx; cx < nx; cx++) {
    const x = mx + cx * cell, y = my + cy * cell;
    if (!fx.camera.visible(x + cell / 2, y + cell / 2, cell)) continue;
    slotPath(ctx, x + 3, y + 3, cell - 6, 10);
  }
  ctx.fillStyle = "rgba(8,10,28,0.42)";
  ctx.fill();
  ctx.strokeStyle = "rgba(139,140,255,0.1)";
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.restore();
  // Walls.
  const wallColor = squeeze ? (pulse(fx.time, 0.6) > 0.5 ? "#ff5a5a" : "#ff9a5a") : "#8b8cff";
  ctx.strokeStyle = wallColor;
  for (const [w, al] of [[squeeze ? 40 : 28, 0.1], [16, 0.2], [6, 1]]) {
    ctx.globalAlpha = al;
    ctx.lineWidth = w;
    roundRect(ctx, r.x - 3, r.y - 3, r.w + 6, r.h + 6, 14);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  drawLinks(ctx, fx);
  // Features (bumpers).
  for (let i = 0; i + FEAT_FIELDS <= r.feats.length; i += FEAT_FIELDS) {
    const t = FEATURE_TYPES[r.feats[i]];
    const x = r.x + (r.feats[i + 1] / 1000) * r.w, y = r.y + (r.feats[i + 2] / 1000) * r.h, fr = r.feats[i + 3];
    if (!t) continue;
    const hit = clamp(1 - (fx.time - (bumperHit.get(i) ?? -10)) / 0.3, 0, 1);
    drawGlow(ctx, x, y, fr * (2 + hit), "#ff7ad9", 0.35 + 0.15 * pulse(fx.time, 1.2) + hit * 0.5);
    if (hit > 0) { ctx.save(); ctx.translate(x, y); ctx.scale(1 + hit * 0.15, 1 + hit * 0.15); ctx.translate(-x, -y); }
    const g = ctx.createRadialGradient(x - fr * 0.3, y - fr * 0.3, fr * 0.1, x, y, fr);
    g.addColorStop(0, "#ffd6f4");
    g.addColorStop(0.5, "#ff5cc8");
    g.addColorStop(1, "#7a1c66");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, fr, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#ffe3f7";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(x, y, fr * 0.62, 0, Math.PI * 2);
    ctx.stroke();
    if (hit > 0) ctx.restore();
  }
}

function drawPlayer(ctx: CanvasRenderingContext2D, e: Entity, fx: Fx): void {
  const d = pd(e);
  if (num(d.d, 0) > 0) {
    // Popped. Once moved to its respawn spot: a marker in the new colour that closes in until it appears.
    const left = num(d.d, 0);
    if (left >= RELOCATE_AT) return;
    const t = left / RELOCATE_AT;
    ctx.save();
    ctx.globalAlpha = 0.6;
    ctx.strokeStyle = hexOf(e);
    ctx.lineWidth = 3;
    ctx.setLineDash([6, 5]);
    ctx.beginPath();
    ctx.arc(e.x, e.y, e.r + 4 + t * 26, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 0.3;
    drawTile(ctx, e.x, e.y, e.r * 0.6, colorOf(e), wildOf(e), fx.time);
    ctx.restore();
    return;
  }
  const me = e.id === fx.me;
  const col = colorOf(e);
  const wild = wildOf(e);
  const hex = hexOf(e);
  const r = e.r;
  const g = sizes.get(e.id) ?? 1;
  const prot = num(d.pr, 0) > 0;
  const m = num(d.m, 0);
  ctx.save();
  if (prot) ctx.globalAlpha = 0.35 + 0.35 * (Math.sin(fx.time * 30) > 0 ? 1 : 0);
  // Group glow: a pair glows and pulses (waiting for a third).
  if (g >= 2) drawGlow(ctx, e.x, e.y, r * (2.6 + 0.4 * pulse(fx.time, 0.7)), wild ? "#ffffff" : col.hex, 0.55);
  else drawGlow(ctx, e.x, e.y, r * 1.7, wild ? "#ffffff" : col.hex, 0.18);
  // Shadow.
  ctx.fillStyle = "rgba(0,0,0,0.35)";
  ctx.beginPath();
  ctx.ellipse(e.x, e.y + r * 1.25, r * 1.05, r * 0.4, 0, 0, Math.PI * 2);
  ctx.fill();
  // Squash and stretch: stretch along a lunge, wobble while stunned, a bounce after joining a group.
  ctx.translate(e.x, e.y);
  const sp = Math.hypot(e.vx, e.vy);
  if (m > 0 && sp > 1) {
    ctx.rotate(Math.atan2(e.vy, e.vx));
    ctx.scale(1.25, 0.82);
    ctx.rotate(-Math.atan2(e.vy, e.vx));
  } else if (m < 0) {
    ctx.rotate(Math.sin(fx.time * 26) * 0.25);
  }
  const sq = squash.get(e.id);
  if (sq !== undefined && fx.time - sq < 0.35) {
    const t = (fx.time - sq) / 0.35;
    const k = Math.sin(t * Math.PI * 2) * 0.16 * (1 - t);
    ctx.scale(1 + k, 1 - k);
  }
  const blink = (fx.time * 0.6 + (e.id.charCodeAt(e.id.length - 1) % 17) / 17 * 4) % 4 < 0.12;
  drawTile(ctx, 0, 0, r * 1.02, col, wild, fx.time, { lx: clamp(e.vx / 5, -1, 1), ly: clamp(e.vy / 5, -1, 1), shut: blink || m < 0, wide: g >= 2 || m > 0 });
  if (me) {
    ctx.lineWidth = 3;
    ctx.strokeStyle = "#ffffff";
    roundRect(ctx, -r - 4, -r - 4, r * 2 + 8, r * 2 + 13, r * 0.55);
    ctx.stroke();
  }
  ctx.restore();
  ctx.save();
  // Stunned: little stars circling.
  if (m < 0) {
    ctx.fillStyle = "#fff6b0";
    for (let k = 0; k < 3; k++) {
      const a = fx.time * 8 + (k * Math.PI * 2) / 3;
      shapePath(ctx, "star", e.x + Math.cos(a) * r * 0.9, e.y - r - 4 + Math.sin(a) * 4, 4);
      ctx.fill();
    }
  }
  // Rainbow (wild) tiles say what they are.
  if (wild && !prot) {
    ctx.font = "900 10px Geist, system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineWidth = 3;
    ctx.strokeStyle = "rgba(0,0,0,0.8)";
    ctx.strokeText("MATCHES ANY", e.x, e.y + r + (g >= 2 ? 26 : 15));
    ctx.fillStyle = "#ffffff";
    ctx.fillText("MATCHES ANY", e.x, e.y + r + (g >= 2 ? 26 : 15));
  }
  // Group pips under the tile: ●●○ = two of three, one more pops it.
  if (g >= 2 && !prot) {
    const n = Math.max(config.popMin, g);
    const gap = 9;
    for (let i = 0; i < n; i++) {
      const px = e.x + (i - (n - 1) / 2) * gap, py = e.y + r + 14;
      ctx.beginPath();
      ctx.arc(px, py, 3.4, 0, Math.PI * 2);
      ctx.fillStyle = i < g ? hex : "rgba(0,0,0,0.5)";
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = i < g ? "rgba(0,0,0,0.6)" : hex;
      ctx.stroke();
    }
  }
  // Own shove cooldown: a ring that fills up; bright when ready.
  if (me && !prot) {
    const cd = num(d.cd, 0);
    const rr = r + 8;
    if (cd > 0) {
      ctx.strokeStyle = "rgba(255,255,255,0.18)";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(e.x, e.y, rr, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = "#ffffff";
      ctx.beginPath();
      ctx.arc(e.x, e.y, rr, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (1 - cd / config.shoveCooldownTicks));
      ctx.stroke();
    }
  }
  // Protection: dashed ring.
  if (prot) {
    ctx.strokeStyle = "#bdf4ff";
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 4]);
    ctx.lineDashOffset = -fx.time * 20;
    ctx.beginPath();
    ctx.arc(e.x, e.y, r + 6, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  // Leader crown.
  if (e.id === leaderId && num(d.score, 0) > 0) drawCrown(ctx, e.x, e.y - r - 1 + Math.sin(fx.time * 4) * 1.5, 13, 0.3);
  ctx.restore();
}

export function drawEntity(ctx: CanvasRenderingContext2D, e: Entity, fx: Fx): void {
  if (e.kind === "player") drawPlayer(ctx, e, fx);
}

export function nameStyle(e: Entity, _name: string, fx: Fx): NameStyle {
  const d = dataOf(e);
  if (num(d.d, 0) > 0) return { alpha: 0.3, size: 11, dy: 0 };
  const lead = e.id === leaderId && num(d.score, 0) > 0;
  return { color: e.id === fx.me ? "#ffffff" : "#ffffff", alpha: 1, dy: lead ? -20 : -2, size: e.id === fx.me ? 14 : 12 };
}

// --- snapshot effects -----------------------------------------------------------------------------------

let leaderId = "";
const bumperHit = new Map<number, number>(); // feature index -> fx.time of the last kick

function popup(x: number, y: number, text: string, color: string, fx: Fx, life = 1.3, size = 22): void {
  popups.push({ x, y, text, color, t0: fx.time, life, size });
  if (popups.length > 60) popups.shift();
}

function nearMe(next: Readonly<Ents>, x: number, y: number, fx: Fx): number {
  const me = fx.me ? next[fx.me] : undefined;
  if (!me) return 0.55;
  return clamp(1 - Math.hypot(me.x - x, me.y - y) / 800, 0.15, 1);
}

export function onSnapshot(prev: Readonly<Ents> | null, next: Readonly<Ents>, fx: Fx): void {
  latest = next as Ents;
  const r = roundOf();
  if (!r) return;
  const list = Object.values(next).filter(isPlayer);
  sizes = groupSizes(groupsOf(r.colors, list as unknown as Entity<PlayerData>[]));
  // Leader: most points, the current holder keeps it on a tie.
  let lead = leaderId && next[leaderId] ? next[leaderId] : undefined;
  for (const p of list) if (!lead || num(dataOf(p).score, 0) > num(dataOf(lead).score, 0)) lead = p;
  leaderId = r.phase === "results" ? r.winner : lead ? lead.id : "";

  if (r.round !== roundSeen) {
    roundStartAt = fx.time; // a new round, or my first snapshot: show the goal line
    roundSeen = r.round;
    if (prev) { popups.length = 0; rings.length = 0; }
  }
  const pr = prev?.[ROUND_ID] ? (prev[ROUND_ID].data as unknown as RoundData) : null;
  if (pr && pr.phase !== "results" && r.phase === "results") {
    const w = next[r.winner];
    if (w) {
      fx.particles.emit({ x: w.x, y: w.y, count: 90, color: "#ffd54a", speed: 260, life: 1.4, size: 4, drag: 2 });
      rings.push({ x: w.x, y: w.y, color: "#ffd54a", t0: fx.time, life: 1, r0: 20, r1: 260, width: 8 });
    }
    fx.sfx.play(r.winner && r.winner === fx.me ? "win" : "powerup");
  }
  // Squeeze warning.
  const sqT = config.squeezeSeconds * config.tickHz;
  if (pr && pr.phase === "play" && pr.ticksLeft >= sqT && r.ticksLeft < sqT) fx.sfx.play("laser", { volume: 0.6, pitch: 0.6 });

  // Pops.
  for (let i = 0; i + POP_FIELDS <= r.pops.length; i += POP_FIELDS) {
    const seq = r.pops[i];
    if (seq <= lastPopSeq) continue;
    lastPopSeq = seq;
    if (!prev) continue; // first snapshot: old events, no effects
    const x = r.pops[i + 2], y = r.pops[i + 3], c = COLORS[r.pops[i + 4]] ?? COLORS[0], n = r.pops[i + 5];
    const big = n > config.popMin;
    fx.particles.emit({ x, y, count: big ? 110 : 70, color: c.hex, speed: big ? 340 : 260, speedJitter: 0.6, life: 0.9, lifeJitter: 0.4, size: 5, drag: 2.2 });
    fx.particles.emit({ x, y, count: 30, color: "#ffffff", speed: 160, life: 0.5, size: 3, drag: 3 });
    rings.push({ x, y, color: c.hex, t0: fx.time, life: 0.55, r0: 18, r1: config.shockRadius, width: 10 });
    rings.push({ x, y, color: "#ffffff", t0: fx.time + 0.05, life: 0.4, r0: 10, r1: config.shockRadius * 0.7, width: 3 });
    const vol = nearMe(next, x, y, fx);
    fx.sfx.play("explode", { volume: 0.35 * vol, pitch: 1.6 });
    fx.sfx.play("pickup", { volume: 0.7 * vol, pitch: 0.9 + (r.pops[i + 4] % 5) * 0.08 });
    if (big) popup(x, y - 40, `${n}-COMBO!`, c.hex, fx, 1.6, 26);
    lastPop = { x, y, t: fx.time, members: [] };
    if (vol > 0.8) fx.camera.shake(5 * vol, 0.25);
  }

  if (!prev) return;
  for (const p of list) {
    const q = prev[p.id];
    if (!isPlayer(q)) continue;
    const a = pd(q), b = pd(p);
    const mine = p.id === fx.me;
    const gained = num(b.score, 0) - num(a.score, 0);
    if (num(a.d, 0) <= 0 && num(b.d, 0) > 0) {
      // Popped: score popup over the tile.
      const done = gained > config.memberPoints;
      popup(q.x, q.y - 10, `+${gained}`, done ? "#ffe066" : "#ffffff", fx, done ? 1.6 : 1.2, done ? 30 : 20);
      if (lastPop) lastPop.members.push(p.id);
      if (mine) {
        fx.sfx.play(done ? "coin" : "powerup", { volume: 1 });
        if (done) fx.sfx.play("coin", { volume: 0.8, pitch: 1.5 });
        fx.camera.shake(done ? 14 : 9, 0.45);
      }
    }
    if (num(a.d, 0) > 0 && num(b.d, 0) <= 0) {
      // Respawned somewhere else with a new colour.
      rings.push({ x: p.x, y: p.y, color: hexOf(p), t0: fx.time, life: 0.5, r0: 60, r1: 18, width: 4 });
      if (mine) { fx.sfx.play("jump", { volume: 0.6 }); shownBanner = ""; }
    }
    const am = num(a.m, 0), bm = num(b.m, 0);
    if (bm > 0 && am <= 0) {
      fx.sfx.play("whoosh", { volume: mine ? 0.9 : 0.3 * nearMe(next, p.x, p.y, fx) });
      fx.particles.emit({ x: p.x, y: p.y, count: 12, color: "#dfe6ff", speed: 80, vx: -p.vx * 6, vy: -p.vy * 6, life: 0.4, size: 3, drag: 4, additive: false });
    }
    if (bm <= -config.shoveStunTicks + 1 && am > -config.shoveStunTicks + 1 && num(b.d, 0) <= 0) {
      // Shoved.
      fx.particles.emit({ x: p.x, y: p.y, count: 16, color: "#fff6b0", speed: 200, life: 0.4, size: 3, drag: 3 });
      fx.sfx.play("hit", { volume: mine ? 1 : 0.4 * nearMe(next, p.x, p.y, fx) });
      squash.set(p.id, fx.time);
      if (mine) fx.camera.shake(8, 0.3);
    }
    if (bm < 0 && am >= 0 && bm > -config.shoveStunTicks + 1) {
      // Kicked by a bumper?
      for (let i = 0; i + FEAT_FIELDS <= r.feats.length; i += FEAT_FIELDS) {
        const x = r.x + (r.feats[i + 1] / 1000) * r.w, y = r.y + (r.feats[i + 2] / 1000) * r.h;
        if (Math.hypot(p.x - x, p.y - y) > r.feats[i + 3] + p.r + 30) continue;
        bumperHit.set(i, fx.time);
        fx.sfx.play("jump", { volume: (mine ? 0.8 : 0.3) * nearMe(next, x, y, fx), pitch: 1.4 });
        fx.particles.emit({ x: (x + p.x) / 2, y: (y + p.y) / 2, count: 10, color: "#ff9be6", speed: 150, life: 0.35, size: 3, drag: 3 });
      }
    }
    const ga = num(a.g, 1), gb = num(b.g, 1);
    if (gb > ga && gb >= 2 && num(b.d, 0) <= 0) {
      squash.set(p.id, fx.time);
      if (gb === 2 && (mine || nearMe(next, p.x, p.y, fx) > 0.6)) fx.sfx.play("blip", { volume: mine ? 0.7 : 0.25, pitch: 1.2 });
    }
  }
  if (squash.size > 300) squash.clear();
}

// --- spectator camera -----------------------------------------------------------------------------------

let specFocus: { ids: string[]; since: number } | null = null;

/** Spectator: the winner in results, a fresh pop, else the pair with a third of its colour closest to it. */
export function spectateTarget(list: readonly Entity[], _names: Readonly<Record<string, string>>, fx: Fx): { x: number; y: number; focus?: string } | null {
  const r = roundOf();
  if (!r) return null;
  const tiles = list.filter((e) => isPlayer(e) && !popped(e));
  if (r.phase === "results") {
    const w = list.find((e) => e.id === r.winner);
    if (w) return { x: w.x, y: w.y, focus: w.id };
    return { x: r.x + r.w / 2, y: r.y + r.h / 2 };
  }
  const t = actionTarget(tiles, r, fx);
  // The whole arena fits on screen: keep it all in view (every pop is visible), name who is in the action.
  if (arenaFit(fx, r) >= 0.5) return { x: r.x + r.w / 2, y: r.y + r.h / 2, focus: t?.focus };
  return t;
}

/** Where the action is: a fresh pop, else (kept for 2.5 s) the biggest pair with a third of its colour closest. */
function actionTarget(tiles: Entity[], r: RoundData, fx: Fx): { x: number; y: number; focus?: string } | null {
  if (lastPop && fx.time - lastPop.t < 1.2) return { x: lastPop.x, y: lastPop.y, focus: lastPop.members[0] };
  const byId = new Map(tiles.map((e) => [e.id, e]));
  if (specFocus && fx.time - specFocus.since < 2.5) {
    const ms = specFocus.ids.map((id) => byId.get(id)).filter((e): e is Entity => !!e);
    if (ms.length) return centreOf(ms, specFocus.ids[0]);
  }
  const groups = groupsOf(r.colors, tiles as unknown as Entity<PlayerData>[]);
  let best: { ids: string[]; score: number } | null = null;
  for (const g of groups) {
    if (g.members.length < 2) continue;
    let near = 1e9, who = "";
    for (const o of tiles) {
      if (g.members.some((m) => m.id === o.id)) continue;
      if (!wildOf(o) && num(dataOf(o).c, -1) !== g.col) continue;
      for (const m of g.members) { const dd = Math.hypot(m.x - o.x, m.y - o.y); if (dd < near) { near = dd; who = o.id; } }
    }
    const score = g.members.length * 120 - near;
    if (!best || score > best.score) best = { ids: [...g.members.map((m) => m.id), ...(who && near < 400 ? [who] : [])], score };
  }
  if (best) {
    specFocus = { ids: best.ids, since: fx.time };
    const ms = best.ids.map((id) => byId.get(id)).filter((e): e is Entity => !!e);
    return centreOf(ms, best.ids[0]);
  }
  return null;
}

function centreOf(ms: Entity[], focus: string): { x: number; y: number; focus: string } {
  let x = 0, y = 0;
  for (const m of ms) { x += m.x; y += m.y; }
  return { x: x / ms.length, y: y / ms.length, focus };
}

// --- HUD ------------------------------------------------------------------------------------------------

export function drawOverlay(ctx: CanvasRenderingContext2D, fx: Fx): void {
  const r = roundOf();
  if (!r) return;
  const W = fx.camera.viewW, H = fx.camera.viewH;
  const narrow = isNarrow(W, H);
  const name = (id: string) => fx.names?.[id] ?? "player";
  const list = Object.values(latest).filter(isPlayer);
  const score = (e: Entity) => num(dataOf(e).score, 0);
  const ranked = [...list].sort((a, b) => score(b) - score(a) || num(dataOf(b).t, 0) - num(dataOf(a).t, 0) || (a.id < b.id ? -1 : 1));
  const me = fx.me ? latest[fx.me] : undefined;
  const play = r.phase === "play";
  const cam = fx.camera;
  ctx.save();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  // World-space rings and popups (drawn here so they sit above the tiles).
  for (let i = rings.length - 1; i >= 0; i--) {
    const g = rings[i];
    const t = (fx.time - g.t0) / g.life;
    if (t > 1) { rings.splice(i, 1); continue; }
    if (t < 0) continue;
    const s = cam.worldToScreen(g.x, g.y);
    ctx.globalAlpha = 1 - t;
    ctx.strokeStyle = g.color;
    ctx.lineWidth = g.width * (1 - t * 0.6) * cam.zoom;
    ctx.beginPath();
    ctx.arc(s.x, s.y, tween(g.r0, g.r1, t, 1, ease.outCubic) * cam.zoom, 0, Math.PI * 2);
    ctx.stroke();
  }
  for (let i = popups.length - 1; i >= 0; i--) {
    const p = popups[i];
    const age = fx.time - p.t0;
    if (age > p.life) { popups.splice(i, 1); continue; }
    const s = cam.worldToScreen(p.x, p.y);
    const pop = age < 0.15 ? 0.6 + (age / 0.15) * 0.6 : 1.2 - Math.min(0.2, (age - 0.15) * 0.8);
    ctx.globalAlpha = clamp((p.life - age) / 0.4, 0, 1);
    ctx.font = `900 ${Math.round(p.size * pop)}px Geist, system-ui, sans-serif`;
    outlined(ctx, p.text, s.x, s.y - age * 34, p.color);
  }
  ctx.globalAlpha = 1;

  // Off-screen arrows: where the nearest tiles of my colour are (pairs first).
  if (me && play && !popped(me)) drawArrows(ctx, fx, me, list);

  // Timer (top centre).
  const top = narrow ? 44 : 8;
  const secs = Math.max(0, Math.ceil(r.ticksLeft / config.tickHz));
  const squeeze = play && r.ticksLeft < config.squeezeSeconds * config.tickHz;
  const timer = play ? `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}` : "ROUND OVER";
  const sub = squeeze ? "WALLS CLOSING IN!" : `Round ${r.round} · ${list.length} tiles · ${r.colors} colours`;
  hudTimer(ctx, W / 2, top, timer, sub, { urgent: play && secs <= 10, accent: squeeze ? "#ff7a45" : undefined, subColor: squeeze ? (pulse(fx.time, 0.5) > 0.5 ? "#ff6b6b" : "#ffb36b") : undefined });

  // Top 3 (top left; below the timer on phones).
  if (play && ranked.length) {
    hudBoard(ctx, 8, narrow ? top + 62 : 44, narrow ? 168 : 180, "TOP SCORES", ranked.slice(0, 3).map((p) => ({
      name: name(p.id), value: String(score(p)), color: hexOf(p), me: p.id === fx.me, dim: popped(p),
      icon: (c: CanvasRenderingContext2D, x: number, y: number, k: number) => drawTile(c, x, y - 1, k + 0.5, colorOf(p), wildOf(p), fx.time),
    })), narrow);
  }

  if (play) {
    if (me) drawMePanel(ctx, fx, me, ranked, narrow, top);
    else drawLegend(ctx, fx, r, narrow);
    // Goal line at round start.
    const age = fx.time - roundStartAt;
    ctx.textAlign = "center";
    if (age < 6) {
      ctx.globalAlpha = clamp(Math.min(age / 0.3, (6 - age) / 0.6), 0, 1);
      const y = narrow ? Math.min(H / 2 + 80, H - 270) : H * 0.3; // phone: between my tile (centre) and my panel
      const l1 = "Touch 2 other tiles of YOUR colour to POP them!";
      const l2 = "Whoever completes the trio scores 3 · Shove others away";
      ctx.font = `900 ${narrow ? 18 : 30}px Geist, system-ui, sans-serif`;
      const bw = Math.min(W - 16, ctx.measureText(l1).width + 40);
      panel(ctx, W / 2 - bw / 2, y - 30, bw, narrow ? 64 : 78, 0.72);
      outlined(ctx, l1, W / 2, y - 6, "#ffffff", 5, W - 30);
      ctx.font = `bold ${narrow ? 13 : 18}px Geist, system-ui, sans-serif`;
      outlined(ctx, l2, W / 2, y + (narrow ? 20 : 28), "#ffe066", 5, W - 30);
      ctx.globalAlpha = 1;
    }
  } else drawResults(ctx, fx, r, ranked, narrow, top);
  ctx.restore();
}

function drawArrows(ctx: CanvasRenderingContext2D, fx: Fx, me: Entity, list: Entity[]): void {
  const cam = fx.camera;
  const W = cam.viewW, H = cam.viewH;
  const wild = wildOf(me);
  const myCol = num(dataOf(me).c, 0);
  const cands = list
    .filter((o) => o.id !== me.id && !popped(o) && (wild || wildOf(o) || num(dataOf(o).c, -1) === myCol))
    .map((o) => ({ o, s: Math.hypot(o.x - me.x, o.y - me.y) - ((sizes.get(o.id) ?? 1) >= 2 ? 400 : 0) }))
    .sort((a, b) => a.s - b.s)
    .slice(0, 3);
  for (const { o } of cands) {
    if (cam.visible(o.x, o.y, -o.r)) continue;
    const s = cam.worldToScreen(o.x, o.y);
    const cx = W / 2, cy = H / 2;
    const dx = s.x - cx, dy = s.y - cy;
    const m = 40;
    const k = Math.min((W / 2 - m) / Math.abs(dx || 1e-6), (H / 2 - m) / Math.abs(dy || 1e-6));
    const ax = cx + dx * k, ay = cy + dy * k;
    const ang = Math.atan2(dy, dx);
    const pair = (sizes.get(o.id) ?? 1) >= 2;
    ctx.save();
    ctx.translate(ax, ay);
    ctx.globalAlpha = 0.75 + 0.25 * pulse(fx.time, pair ? 0.5 : 1);
    ctx.rotate(ang);
    ctx.fillStyle = hexOf(o);
    ctx.strokeStyle = "rgba(0,0,0,0.7)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(18, 0);
    ctx.lineTo(4, -10);
    ctx.lineTo(4, 10);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.rotate(-ang);
    drawTile(ctx, -Math.cos(ang) * 8, -Math.sin(ang) * 8, 9, colorOf(o), wildOf(o), fx.time);
    if (pair) {
      ctx.font = "bold 11px Geist, system-ui, sans-serif";
      ctx.textAlign = "center";
      outlined(ctx, "PAIR", -Math.cos(ang) * 8, -Math.sin(ang) * 8 + 18, "#ffffff");
    }
    ctx.restore();
  }
}

function drawMePanel(ctx: CanvasRenderingContext2D, fx: Fx, me: Entity, ranked: Entity[], narrow: boolean, top: number): void {
  const W = fx.camera.viewW, H = fx.camera.viewH;
  const d = dataOf(me);
  const col = colorOf(me);
  const wild = wildOf(me);
  const cname = wild ? "RAINBOW" : col.name;
  const hex = wild ? "#ffffff" : col.hex;
  const g = sizes.get(me.id) ?? 1;
  const out = num(d.d, 0) > 0;
  const rank = ranked.findIndex((p) => p.id === me.id) + 1;
  let line1 = `You are ${cname}`;
  let line2: string;
  if (out) { line1 = "POP!"; line2 = "respawning with a new colour…"; }
  else if (wild) line2 = "you match every colour: complete any pair!";
  else if (g >= 2) line2 = `PAIR! a 3rd ${cname} pops you · or shove rivals away`;
  else line2 = `touch two other ${cname} ${col.glyph} tiles · be the 3rd: +3`;
  // Flash when the colour changes.
  const key = `${cname}|${out}`;
  if (key !== shownBanner) { shownBanner = key; bannerAt = fx.time; }
  const flash = clamp(1 - (fx.time - bannerAt) / 0.6, 0, 1);
  const bw = Math.min(W - 16, narrow ? W - 16 : 520);
  const bh = narrow ? 62 : 74;
  const bx = W / 2 - bw / 2;
  const by = narrow ? H - 162 - bh : H - bh - 12;
  panel(ctx, bx, by, bw, bh, 0.7);
  ctx.strokeStyle = hex;
  ctx.globalAlpha = 0.6 + 0.4 * flash;
  ctx.lineWidth = 2 + flash * 3;
  roundRect(ctx, bx, by, bw, bh, 10);
  ctx.stroke();
  ctx.globalAlpha = 1;
  const icon = narrow ? 20 : 25;
  const ix = bx + 12 + icon;
  const iy = by + bh / 2;
  if (!out) drawTile(ctx, ix, iy, icon * (1 + flash * 0.25), col, wild, fx.time);
  ctx.textAlign = "left";
  ctx.font = `900 ${narrow ? 20 : 26}px Geist, system-ui, sans-serif`;
  outlined(ctx, out ? line1 : `${line1} ${wild ? "✦" : col.glyph}`, ix + icon + 12, by + bh * 0.34, out ? "#ffe066" : hex, 5, bw - icon * 2 - 120);
  ctx.font = `bold ${narrow ? 12 : 14}px Geist, system-ui, sans-serif`;
  ctx.fillStyle = "rgba(255,255,255,0.9)";
  ctx.fillText(line2, ix + icon + 12, by + bh * 0.72, bw - icon * 2 - 40 - (narrow ? 0 : 90));
  // Score + shove readiness on the right.
  if (!narrow) {
    ctx.textAlign = "right";
    ctx.font = "900 26px Geist, system-ui, sans-serif";
    ctx.fillStyle = "#ffe066";
    ctx.fillText(String(num(d.score, 0)), bx + bw - 14, by + 26);
    ctx.font = "bold 12px Geist, system-ui, sans-serif";
    ctx.fillStyle = "rgba(255,255,255,0.7)";
    ctx.fillText(`#${rank} of ${ranked.length}`, bx + bw - 14, by + 48);
  }
  // Shove cooldown bar.
  const cd = num(d.cd, 0);
  const ready = cd <= 0 && !out && num(d.pr, 0) <= 0;
  const sw = narrow ? 124 : 170;
  const sx = W / 2 - sw / 2;
  const sy = narrow ? H - 88 : by - 30;
  panel(ctx, sx, sy, sw, 22, 0.6);
  ctx.fillStyle = ready ? "#7dffb0" : "rgba(255,255,255,0.35)";
  roundRect(ctx, sx + 3, sy + 3, (sw - 6) * (1 - cd / config.shoveCooldownTicks), 16, 6);
  ctx.fill();
  ctx.textAlign = "center";
  ctx.font = "bold 12px Geist, system-ui, sans-serif";
  ctx.fillStyle = ready ? "#06210f" : "#ffffff";
  ctx.fillText(ready ? (narrow ? "SHOVE READY" : "SHOVE READY (Space)") : "recharging…", W / 2, sy + 11.5);
  if (narrow) {
    ctx.textAlign = "right";
    ctx.font = "900 20px Geist, system-ui, sans-serif";
    outlined(ctx, `${num(d.score, 0)} pts`, W - 12, top + 62 + 14, "#ffe066");
    ctx.font = "bold 11px Geist, system-ui, sans-serif";
    outlined(ctx, `#${rank} of ${ranked.length}`, W - 12, top + 62 + 34, "#ffffff");
  }
}

function drawLegend(ctx: CanvasRenderingContext2D, fx: Fx, r: RoundData, narrow: boolean): void {
  const W = fx.camera.viewW, H = fx.camera.viewH;
  // On stream-sized screens a vote chip sits at the bottom left: a short text at the right edge stays clear of it.
  const aside = !narrow && W < 1000;
  const text = aside ? "3 of a colour touching = POP" : "3 of a colour touching = POP · completing it scores 3";
  ctx.font = `bold ${narrow ? 12 : 15}px Geist, system-ui, sans-serif`;
  const tw = ctx.measureText(text).width;
  const chips = r.colors * 30;
  const bw = Math.min(W - 16, tw + chips + 50);
  const bh = 40;
  const bx = aside ? W - bw - 8 : W / 2 - bw / 2, by = H - bh - 10;
  panel(ctx, bx, by, bw, bh, 0.7);
  for (let i = 0; i < r.colors; i++) drawTile(ctx, bx + 22 + i * 30, by + bh / 2, 11, COLORS[i], false, fx.time);
  ctx.textAlign = "left";
  ctx.fillStyle = "#ffffff";
  ctx.fillText(text, bx + 22 + r.colors * 30, by + bh / 2, bw - chips - 34);
  ctx.textAlign = "center";
}

function drawResults(ctx: CanvasRenderingContext2D, fx: Fx, r: RoundData, ranked: Entity[], narrow: boolean, top: number): void {
  const W = fx.camera.viewW, H = fx.camera.viewH;
  const name = (id: string) => fx.names?.[id] ?? "player";
  const rows = ranked.slice(0, 5);
  const title = r.winner ? `${name(r.winner)} wins with ${r.winScore}!` : "No pops this round";
  const bw = Math.min(W - 16, 460);
  const bh = 130 + rows.length * 28;
  const bx = W / 2 - bw / 2, by = Math.max(top + 64, H / 2 - bh / 2);
  panel(ctx, bx, by, bw, bh, 0.82);
  if (r.winner) drawCrown(ctx, W / 2, by + 36 + Math.sin(fx.time * 3) * 2, 22);
  ctx.textAlign = "center";
  ctx.font = `900 ${narrow ? 24 : 32}px Geist, system-ui, sans-serif`;
  outlined(ctx, title, W / 2, by + 62 + pulse(fx.time, 1.2) * 2, "#ffd54a", 5, bw - 24);
  ctx.font = "bold 12px Geist, system-ui, sans-serif";
  ctx.fillStyle = "rgba(255,255,255,0.6)";
  ctx.textAlign = "right";
  ctx.fillText("POINTS", bx + bw - 80, by + 92);
  ctx.fillText("TRIOS", bx + bw - 18, by + 92);
  rows.forEach((p, i) => {
    const y = by + 116 + i * 28;
    ctx.textAlign = "left";
    ctx.font = "16px Geist, system-ui, sans-serif";
    ctx.fillStyle = p.id === fx.me ? "#ffe066" : "#ffffff";
    ctx.fillText(`${i + 1}. ${name(p.id)}`, bx + 20, y, bw - 170);
    ctx.textAlign = "right";
    ctx.font = "bold 16px Geist, system-ui, sans-serif";
    ctx.fillStyle = "#ffe066";
    ctx.fillText(String(num(dataOf(p).score, 0)), bx + bw - 80, y);
    ctx.fillStyle = "rgba(255,255,255,0.8)";
    ctx.fillText(String(num(dataOf(p).t, 0)), bx + bw - 18, y);
  });
  ctx.textAlign = "center";
  ctx.font = "13px Geist, system-ui, sans-serif";
  ctx.fillStyle = "rgba(255,255,255,0.7)";
  ctx.fillText(`Next round in ${Math.max(1, Math.ceil(r.ticksLeft / config.tickHz))}…`, W / 2, by + bh - 14);
}

export const assets = { scene, drawBackground, drawEntity, drawOverlay, onSnapshot, spectateTarget, nameStyle } satisfies GameAssets<Entity>;
