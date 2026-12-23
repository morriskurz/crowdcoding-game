import { ColorSlots, PLAYER_COLORS, clamp, drawCrown, drawGlow, hudBoard, hudTimer, isNarrow, makeSprite, panel, pulse, roundRect, type Fx, type GameAssets, type NameStyle, type Scene } from "@tcg/kit";
import type { Entity } from "@tcg/shared";
import { config } from "./config.js";

const C = config.cell;
const COLS = config.cols;
const ROWS = config.rows;

export const scene: Scene = {
  width: COLS * C,
  height: ROWS * C,
  background: "#08090f",
  zoom: 1.2,
};

type Ents = Record<string, Entity>;

// Client-only effect state, fed by snapshots (never game state).
let latest: Ents = {};
interface Popup { x: number; y: number; text: string; color: string; t0: number; life?: number; size?: number; outline?: boolean }
const popups: Popup[] = [];
let leader: string | null = null;
let flashStart = -Infinity;
const chainHits: Array<{ killer: string; t: number }> = [];
const trails = new Map<string, { x: number; y: number; t: number }[]>();

function num(v: unknown, d: number): number {
  return typeof v === "number" && Number.isFinite(v) ? v : d;
}

function str(v: unknown, d: string): string {
  return typeof v === "string" ? v : d;
}

function dataOf(e: Entity | undefined): Record<string, unknown> {
  return (e?.data as Record<string, unknown> | undefined) ?? {};
}

// Everyone in the room gets a different color (while there are enough).
// No oranges: those are bricks and fire.
const slots = new ColorSlots(PLAYER_COLORS.filter((c) => c !== "#ffb02e" && c !== "#ff7a45" && c !== "#e2a878"));
export const playerColor = (id: string): string => slots.of(id);

const centre = (c: number) => c * C + C / 2;

function tilesOf(round: Entity | undefined): string {
  const t = dataOf(round).tiles;
  return typeof t === "string" && t.length === COLS * ROWS ? t : "";
}

// --- world -----------------------------------------------------------------------------------------------

// Blocks are sprites, rendered once at 2x: a top face, its side below it (light comes from above).
const SPRITE = 2;
type Sprite = ReturnType<typeof makeSprite>;
const LIFT = 7; // px of side face under a block's top

function sprite(draw: (g: CanvasRenderingContext2D) => void): Sprite {
  return makeSprite(C * SPRITE, C * SPRITE, (g) => { g.scale(SPRITE, SPRITE); draw(g as CanvasRenderingContext2D); });
}

function block(g: CanvasRenderingContext2D, side: string, top0: string, top1: string, rad: number): void {
  roundRect(g, 1, 1, C - 2, C - 2, rad);
  g.fillStyle = side;
  g.fill();
  roundRect(g, 1, 1, C - 2, C - 2 - LIFT, rad);
  const grad = g.createLinearGradient(0, 0, 0, C - LIFT);
  grad.addColorStop(0, top0);
  grad.addColorStop(1, top1);
  g.fillStyle = grad;
  g.fill();
}

let art: { floor: Sprite[]; wall: Sprite; pillar: Sprite; brick: Sprite } | null = null;
function tileArt(): NonNullable<typeof art> {
  if (art) return art;
  const floor = ["#222b52", "#1e2649"].map((c) => sprite((g) => {
    g.fillStyle = "#161c38";
    g.fillRect(0, 0, C, C);
    roundRect(g, 1, 1, C - 2, C - 2, 5);
    g.fillStyle = c;
    g.fill();
  }));
  const wall = sprite((g) => {
    g.fillStyle = "#0e1126";
    g.fillRect(0, 0, C, C);
    block(g, "#1b1f42", "#3d4488", "#30366f", 5);
  });
  const pillar = sprite((g) => {
    g.fillStyle = "#161c38";
    g.fillRect(0, 0, C, C);
    block(g, "#2c2f6b", "#8b90e8", "#6a70cc", 8);
    // Inset plate and a light top edge.
    roundRect(g, 8, 7, C - 16, C - 16 - LIFT, 5);
    g.fillStyle = "rgba(24,22,80,0.28)";
    g.fill();
    g.fillStyle = "rgba(255,255,255,0.4)";
    roundRect(g, 7, 2.5, C - 14, 2, 1);
    g.fill();
  });
  const brick = sprite((g) => {
    g.fillStyle = "#161c38";
    g.fillRect(0, 0, C, C);
    block(g, "#8a3212", "#ff9a4d", "#e87430", 6);
    // Mortar lines on the top face, joints staggered.
    g.strokeStyle = "rgba(110,34,8,0.6)";
    g.lineWidth = 2;
    const h = (C - 2 - LIFT) / 3;
    g.beginPath();
    for (let r = 1; r < 3; r++) { g.moveTo(1, 1 + r * h); g.lineTo(C - 1, 1 + r * h); }
    for (let r = 0; r < 3; r++) for (const u of r % 2 ? [0.28, 0.72] : [0.5]) { g.moveTo(C * u, 1 + r * h); g.lineTo(C * u, 1 + (r + 1) * h); }
    g.stroke();
    g.fillStyle = "rgba(255,240,210,0.5)";
    roundRect(g, 6, 2.5, C - 12, 2, 1);
    g.fill();
  });
  art = { floor, wall, pillar, brick };
  return art;
}

/** Wide screens put the HUD in a column left of the arena, so the arena can use the full height. */
const HUD_COL = 208;
const wideLayout = (W: number, H: number): boolean => !isNarrow(W, H) && W >= (H - 16) * (scene.width / scene.height) + HUD_COL;

export function drawBackground(ctx: CanvasRenderingContext2D, fx: Fx): void {
  // Fit the whole arena on screen, leaving room for the HUD at the top (or left, on wide screens).
  const W = fx.camera.viewW, H = fx.camera.viewH;
  if (wideLayout(W, H)) {
    const z = clamp((H - 16) / scene.height, 0.4, 3);
    fx.camera.zoom = z;
    fx.camera.bounds = { x: -HUD_COL / z, y: 0, w: scene.width + HUD_COL / z, h: scene.height };
  } else {
    fx.camera.zoom = clamp(Math.min(W / (scene.width + 24), (H - 90) / (scene.height + 24)), 0.4, 3);
    fx.camera.bounds = { x: 0, y: 0, w: scene.width, h: scene.height };
  }
  // A soft light behind the arena.
  drawGlow(ctx, scene.width / 2, scene.height / 2, scene.width, "#4a3fb0", 0.3, 1);
  const a = tileArt();
  const tiles = tilesOf(latest["round"]);
  for (let cy = 0; cy < ROWS; cy++) {
    for (let cx = 0; cx < COLS; cx++) {
      const x = cx * C, y = cy * C;
      const t = tiles ? tiles[cy * COLS + cx] : cx === 0 || cy === 0 || cx === COLS - 1 || cy === ROWS - 1 || (cx % 2 === 0 && cy % 2 === 0) ? "#" : ".";
      const outer = cx === 0 || cy === 0 || cx === COLS - 1 || cy === ROWS - 1;
      const img = t === "#" ? (outer ? a.wall : a.pillar) : t === "." ? a.floor[(cx + cy) % 2] : a.brick;
      ctx.drawImage(img as CanvasImageSource, x, y, C + 0.3, C + 0.3);
    }
  }
}

function drawTrail(ctx: CanvasRenderingContext2D, e: Entity, fx: Fx): void {
  const id = e.id;
  let pts = trails.get(id);
  if (!pts) {
    pts = [];
    trails.set(id, pts);
  }
  if (pts.length > 0) {
    const last = pts[pts.length - 1];
    if (Math.hypot(e.x - last.x, e.y - last.y) > C) pts.length = 0;
  }
  if (pts.length === 0) {
    pts.push({ x: e.x, y: e.y, t: fx.time });
  } else {
    const last = pts[pts.length - 1];
    if (fx.time - last.t >= 0.1 && (e.x !== last.x || e.y !== last.y)) {
      pts.push({ x: e.x, y: e.y, t: fx.time });
    }
  }
  while (pts.length > 0 && fx.time - pts[0].t > 2) pts.shift();
  while (pts.length > 20) pts.shift();
  trails.set(id, pts);
  const line = [...pts, { x: e.x, y: e.y, t: fx.time }];
  if (line.length < 2) return;
  ctx.lineWidth = 5;
  ctx.lineCap = "round";
  ctx.strokeStyle = playerColor(id);
  for (let i = 0; i < line.length - 1; i++) {
    const age = fx.time - line[i].t;
    const alpha = Math.max(0, 0.35 * (1 - age / 2));
    if (alpha <= 0) continue;
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    ctx.moveTo(line[i].x, line[i].y);
    ctx.lineTo(line[i + 1].x, line[i + 1].y);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

function drawPlayer(ctx: CanvasRenderingContext2D, e: Entity, fx: Fx): void {
  const d = dataOf(e);
  const color = playerColor(e.id);
  const r = e.r;
  const dead = d.dead === true;
  const protect = num(d.protect, 0);
  ctx.save();
  drawTrail(ctx, e, fx);
  if (dead) {
    // Ghost: faded, floating, X eyes.
    const bob = Math.sin(fx.time * 4 + e.x) * 3;
    ctx.globalAlpha = 0.35;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(e.x, e.y - 6 + bob, r, Math.PI, 0);
    ctx.lineTo(e.x + r, e.y + r - 6 + bob);
    for (let i = 0; i < 4; i++) ctx.lineTo(e.x + r - (i + 0.5) * (r / 2), e.y + r - 6 + bob - (i % 2 === 0 ? 5 : 0));
    ctx.lineTo(e.x - r, e.y + r - 6 + bob);
    ctx.closePath();
    ctx.fill();
    ctx.globalAlpha = 0.7;
    ctx.strokeStyle = "#0b0e14";
    ctx.lineWidth = 2;
    for (const ex of [-5, 5]) {
      ctx.beginPath();
      ctx.moveTo(e.x + ex - 2.5, e.y - 9 + bob);
      ctx.lineTo(e.x + ex + 2.5, e.y - 4 + bob);
      ctx.moveTo(e.x + ex + 2.5, e.y - 9 + bob);
      ctx.lineTo(e.x + ex - 2.5, e.y - 4 + bob);
      ctx.stroke();
    }
    ctx.restore();
    return;
  }
  const mult = num(d.mult, 0);
  if (mult > 0) {
    if (mult < 30) ctx.globalAlpha = Math.sin(fx.time * 24) > 0 ? 1 : 0.25;
    else ctx.globalAlpha = 0.6 + 0.4 * pulse(fx.time, 0.5);
    drawGlow(ctx, e.x, e.y, r * 3.2, "#ff3bd4", 0.6);
    ctx.strokeStyle = "#ff3bd4";
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(e.x, e.y, r + 12, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = "#ffe6f5";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(e.x, e.y, r + 8, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = "#ffffff";
    for (let k = 0; k < 8; k++) {
      const a = fx.time * 1.5 + k * Math.PI / 4;
      ctx.beginPath();
      ctx.arc(e.x + Math.cos(a) * (r + 12), e.y + Math.sin(a) * (r + 12), 3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.font = "bold 12px Geist, system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "#ff3bd4";
    ctx.fillText("x1.5", e.x, e.y + r + 16);
  }
  if (protect > 0) {
    ctx.globalAlpha = Math.sin(fx.time * 28) > 0 ? 1 : 0.35;
    drawGlow(ctx, e.x, e.y, r * 2.2, "#9be7ff", 0.5);
  } else drawGlow(ctx, e.x, e.y, r * 2, color, 0.25);
  ctx.fillStyle = "rgba(0,0,0,0.3)";
  ctx.beginPath();
  ctx.ellipse(e.x, e.y + r * 0.85, r * 0.8, r * 0.3, 0, 0, Math.PI * 2);
  ctx.fill();
  // Body: flat color, shaded lower side, a highlight, a dark outline (white for you).
  const br = r * 1.12;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(e.x, e.y, br, 0, Math.PI * 2);
  ctx.fill();
  ctx.save();
  ctx.clip();
  ctx.fillStyle = "rgba(20,8,60,0.32)";
  ctx.beginPath();
  ctx.arc(e.x, e.y, br * 1.1, 0, Math.PI * 2);
  ctx.arc(e.x - br * 0.18, e.y - br * 0.24, br * 1.02, 0, Math.PI * 2, true);
  ctx.fill();
  ctx.fillStyle = "rgba(255,255,255,0.55)";
  ctx.beginPath();
  ctx.ellipse(e.x - br * 0.42, e.y - br * 0.58, br * 0.28, br * 0.14, -0.6, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  ctx.beginPath();
  ctx.arc(e.x, e.y, br, 0, Math.PI * 2);
  ctx.strokeStyle = e.id === fx.me ? "#ffffff" : "#0b0d1a";
  ctx.lineWidth = e.id === fx.me ? 3 : 2.5;
  ctx.stroke();
  if (protect > 0) {
    ctx.strokeStyle = "#bdf4ff";
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 4]);
    ctx.lineDashOffset = -fx.time * 20;
    ctx.beginPath();
    ctx.arc(e.x, e.y, r + 4, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  const bonus = num(d.bonus, 0);
  if (bonus > 0) {
    ctx.strokeStyle = "#ffd54a";
    ctx.lineWidth = 3;
    ctx.globalAlpha = 0.75 + 0.25 * Math.sin(fx.time * 5);
    ctx.beginPath();
    ctx.arc(e.x, e.y, r + 6 + Math.sin(fx.time * 5) * 1.2, 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.font = "bold 12px Geist, system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "#ffd54a";
    ctx.fillText(`x${(1 + bonus / 100).toFixed(1)}`, e.x, e.y - r - 14);
  }
  // Eyes look where the player walks.
  const lx = clamp(e.vx, -1, 1), ly = clamp(e.vy, -1, 1);
  for (const ex of [-5.2, 5.2]) {
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.ellipse(e.x + ex + lx * 3, e.y - 1.5 + ly * 3, 4.3, 5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#0b0d1a";
    ctx.beginPath();
    ctx.arc(e.x + ex + lx * 4.6, e.y - 1.5 + ly * 4.8, 2.4, 0, Math.PI * 2);
    ctx.fill();
  }
  if (num(d.crown, 0) > 0) {
    const bob = Math.sin(fx.time * 4 + e.x) * 2;
    const crownY = e.y - r - 2 + bob;
    ctx.globalAlpha = clamp(num(d.crown, 0) / 15, 0, 1);
    drawCrown(ctx, e.x, crownY - 1, 15);
    ctx.globalAlpha = 1;
  }
  ctx.restore();
}

function drawBomb(ctx: CanvasRenderingContext2D, e: Entity, fx: Fx): void {
  const d = dataOf(e);
  const fuseMax = Math.max(1, num(d.fuseMax, config.fuseTicks));
  const left = clamp(num(d.fuse, fuseMax) / fuseMax, 0, 1);
  // Pulses faster and swells as the fuse burns down; glows red in the last second.
  const rate = 4 + (1 - left) * 18;
  const s = 1 + 0.08 * Math.sin(fx.time * rate) + (1 - left) * 0.08;
  const r = e.r * s;
  const late = left < 1 / 3;
  ctx.save();
  {
    const age = fuseMax - num(d.fuse, fuseMax);
    if (age >= 0 && age <= 30) {
      const t = age / 30;
      const R = t * 3 * C;
      const alpha = 1 - t;
      ctx.globalAlpha = alpha;
      ctx.fillStyle = 'rgba(255,122,26,' + (alpha * 0.12) + ')';
      ctx.beginPath();
      ctx.arc(e.x, e.y, R, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#ff7a1a';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(e.x, e.y, R, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  ctx.restore();
  if (late) drawGlow(ctx, e.x, e.y, r * 2.4, "#ff3b1f", 0.35 + 0.35 * pulse(fx.time, 0.2));
  ctx.save();
  ctx.fillStyle = "rgba(0,0,0,0.35)";
  ctx.beginPath();
  ctx.ellipse(e.x, e.y + r * 0.9, r * 0.9, r * 0.3, 0, 0, Math.PI * 2);
  ctx.fill();
  const g = ctx.createRadialGradient(e.x - r * 0.4, e.y - r * 0.4, r * 0.1, e.x, e.y, r);
  g.addColorStop(0, late ? "#ff8a7a" : "#6b7a99");
  g.addColorStop(0.4, late ? "#5a1a14" : "#1f2638");
  g.addColorStop(1, "#05070d");
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(e.x, e.y, r, 0, Math.PI * 2);
  ctx.fill();
  // Cap and a fuse that shrinks as it burns.
  ctx.fillStyle = "#4b5563";
  ctx.fillRect(e.x + r * 0.35, e.y - r * 1.05, r * 0.45, r * 0.35);
  const fx0 = e.x + r * 0.58, fy0 = e.y - r * 1.05;
  const len = 4 + 14 * left;
  const tipX = fx0 + len * 0.6, tipY = fy0 - len * 0.8;
  ctx.strokeStyle = "#d6c7a1";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(fx0, fy0);
  ctx.quadraticCurveTo(fx0 + len * 0.1, fy0 - len * 0.7, tipX, tipY);
  ctx.stroke();
  const flick = 0.6 + 0.4 * Math.sin(fx.time * 47 + e.x);
  drawGlow(ctx, tipX, tipY, 10 + 4 * flick, "#ffb238", 0.9);
  ctx.fillStyle = "#fff6c2";
  ctx.beginPath();
  ctx.arc(tipX, tipY, 2 + flick, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawBlast(ctx: CanvasRenderingContext2D, e: Entity, fx: Fx): void {
  const d = dataOf(e);
  const life = clamp(num(d.ticksLeft, 0) / config.blastTicks, 0, 1);
  const cx = e.x, cy = e.y;
  const up = num(d.up, 0), down = num(d.down, 0), left = num(d.left, 0), right = num(d.right, 0);
  const wob = 1 + 0.06 * Math.sin(fx.time * 40 + cx);
  const layers: Array<[number, string]> = [[0.9, "#ff4d1a"], [0.62, "#ffa62b"], [0.32, "#fff3b0"]];
  ctx.save();
  ctx.globalAlpha = 0.25 + 0.75 * life;
  drawGlow(ctx, cx, cy, C * 1.6, "#ff7a1a", 0.8 * life);
  for (const [share, color] of layers) {
    const w = C * share * (0.55 + 0.45 * life) * wob;
    ctx.fillStyle = color;
    roundRect(ctx, cx - left * C - w / 2, cy - w / 2, (left + right) * C + w, w, w / 2);
    ctx.fill();
    roundRect(ctx, cx - w / 2, cy - up * C - w / 2, w, (up + down) * C + w, w / 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawPickup(ctx: CanvasRenderingContext2D, e: Entity, fx: Fx): void {
  const bob = Math.sin(fx.time * 3 + e.x) * 2;
  const s = C * 0.62;
  drawGlow(ctx, e.x, e.y + bob, s, "#ffb238", 0.4 + 0.2 * pulse(fx.time, 1));
  ctx.save();
  roundRect(ctx, e.x - s / 2, e.y - s / 2 + bob, s, s, 6);
  ctx.fillStyle = "#3b1d63";
  ctx.fill();
  ctx.strokeStyle = "#ffcf5a";
  ctx.lineWidth = 2;
  ctx.stroke();
  // Flame
  ctx.fillStyle = "#ff8a1a";
  ctx.beginPath();
  ctx.moveTo(e.x - 3, e.y + 7 + bob);
  ctx.quadraticCurveTo(e.x - 10, e.y + bob, e.x - 4, e.y - 9 + bob);
  ctx.quadraticCurveTo(e.x - 2, e.y - 2 + bob, e.x + 1, e.y - 4 + bob);
  ctx.quadraticCurveTo(e.x + 8, e.y + 1 + bob, e.x + 3, e.y + 7 + bob);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = "#ffffff";
  ctx.font = "bold 9px Geist, system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("+1", e.x + 6, e.y + 6 + bob);
  ctx.restore();
}

export function drawEntity(ctx: CanvasRenderingContext2D, e: Entity, fx: Fx): void {
  if (e.kind === "player") drawPlayer(ctx, e, fx);
  else if (e.kind === "bomb") drawBomb(ctx, e, fx);
  else if (e.kind === "blast") drawBlast(ctx, e, fx);
  else if (e.kind === "pickup") drawPickup(ctx, e, fx);
}

export function nameStyle(e: Entity, _name: string, _fx: Fx): NameStyle {
  const dead = dataOf(e).dead === true;
  return { color: "#ffffff", alpha: dead ? 0.4 : 1, dy: num(dataOf(e).crown, 0) > 0 ? -24 : -3, size: 13 };
}

// --- snapshot effects ------------------------------------------------------------------------------------

function popup(x: number, y: number, text: string, color: string, fx: Fx, life = 1.4, size?: number, outline?: boolean): void {
  popups.push({ x, y, text, color, t0: fx.time, life, size, outline });
  if (popups.length > 40) popups.shift();
}

function nearMe(next: Readonly<Ents>, x: number, y: number, fx: Fx): number {
  const me = fx.me ? next[fx.me] : undefined;
  if (!me) return 0.6;
  const dist = Math.hypot(me.x - x, me.y - y);
  return clamp(1 - dist / 700, 0.25, 1);
}

/** Upward fountain over a bomber whose score just rose by `gain`: its own colour mixed with gold sparks. */
function scoreFountain(p: Entity, gain: number, fx: Fx): void {
  const count = clamp(Math.round(config.scoreBurstCount + (gain - 1) * config.scoreBurstPerPoint), config.scoreBurstCount, config.scoreBurstMaxCount);
  const gold = Math.round(count * config.scoreBurstGoldShare);
  const jet = {
    x: p.x, y: p.y, angle: -Math.PI / 2, spread: 1.1, speedJitter: 0.4, shrink: false,
    life: config.scoreBurstLife, gravity: config.scoreBurstGravity, drag: 0.1,
  };
  fx.particles.emit({ ...jet, count: count - gold, color: playerColor(p.id), speed: config.scoreBurstSpeed, size: config.scoreBurstSize });
  fx.particles.emit({ ...jet, count: gold, color: "#ffd54a", speed: config.scoreBurstSpeed * 1.15, size: config.scoreBurstSize * 0.7 });
}

export function onSnapshot(prev: Readonly<Ents> | null, next: Readonly<Ents>, fx: Fx): void {
  latest = next as Ents;
  slots.sync(Object.values(next).filter((e) => e.kind === "player").map((e) => e.id));
  if (!prev) return;
  const pr = dataOf(prev["round"]), nr = dataOf(next["round"]);
  if (pr.phase !== "results" && nr.phase === "results") {
    const wid = str(nr.winner, "");
    const wEnt = next[wid];
    if (wEnt) fx.particles.emit({ x: wEnt.x, y: wEnt.y, count: 70, color: "#ffd54a", speed: 240, life: 1.3, size: 3, drag: 2 });
    fx.sfx.play(wid && wid === fx.me ? "win" : "powerup");
  }
  if (pr.phase === "results" && nr.phase === "play") { popups.length = 0; flashStart = -Infinity; chainHits.length = 0; }

  // Broken bricks: debris where a block turned into floor.
  const t0 = tilesOf(prev["round"]), t1 = tilesOf(next["round"]);
  if (t0 && t1 && pr.round === nr.round) {
    for (let i = 0; i < t1.length; i++) {
      if (t0[i] === t1[i] || t1[i] !== ".") continue;
      const x = centre(i % COLS), y = centre(Math.floor(i / COLS));
      fx.particles.emit({ x, y, count: 14, color: "#ff9a4d", speed: 140, life: 0.7, size: 3, drag: 3, gravity: 200, additive: false });
    }
  }

  for (const e of Object.values(next)) {
    if (prev[e.id]) continue;
    if (e.kind === "bomb" && str(dataOf(e).owner, "") === fx.me) fx.sfx.play("click", { volume: 0.6 });
    if (e.kind === "blast") {
      const d = dataOf(e);
      const vol = nearMe(next, e.x, e.y, fx);
      fx.sfx.play("explode", { volume: vol, pitch: 0.9 + ((e.x + e.y) % 7) * 0.03 });
      if (vol > 0.6) fx.camera.shake(6 + 6 * vol, 0.35);
      fx.particles.emit({ x: e.x, y: e.y, count: 30, color: "#ffb238", speed: 220, life: 0.6, size: 4, drag: 3 });
      const arms: Array<[number, number, number]> = [[0, -1, num(d.up, 0)], [0, 1, num(d.down, 0)], [-1, 0, num(d.left, 0)], [1, 0, num(d.right, 0)]];
      for (const [dx, dy, n] of arms) {
        for (let k = 1; k <= n; k++) {
          fx.particles.emit({ x: e.x + dx * k * C, y: e.y + dy * k * C, count: 8, color: k === n ? "#ff4d1a" : "#ff9a2e", speed: 90, vx: dx * 120, vy: dy * 120, life: 0.45, size: 4, drag: 3 });
        }
      }
    }
  }

  for (const e of Object.values(prev)) {
    if (e.kind !== "pickup" || next[e.id]) continue;
    // Collected (not burnt): somebody stands on it now.
    for (const p of Object.values(next)) {
      if (p.kind !== "player" || Math.abs(p.x - e.x) > C / 2 || Math.abs(p.y - e.y) > C / 2) continue;
      fx.particles.emit({ x: e.x, y: e.y, count: 16, color: "#ffcf5a", speed: 120, life: 0.5, size: 3, drag: 3 });
      if (p.id === fx.me) { fx.sfx.play("pickup"); popup(e.x, e.y - 16, "BLAST +1", "#ffcf5a", fx); }
      break;
    }
  }

  for (const p of Object.values(next)) {
    if (p.kind !== "player") continue;
    const q = prev[p.id];
    if (!q) continue;
    const a = dataOf(q), b = dataOf(p);
    const mine = p.id === fx.me;
    if (num(b.deaths, 0) > num(a.deaths, 0)) {
      fx.particles.emit({ x: p.x, y: p.y, count: 40, color: playerColor(p.id), speed: 220, life: 0.9, size: 3, drag: 2 });
      fx.sfx.play(mine ? "die" : "hurt", { volume: mine ? 1 : 0.45 * nearMe(next, p.x, p.y, fx) });
      if (mine) fx.camera.shake(12, 0.5);
      const killer = str(b.killer, "");
      if (killer) {
        popup(p.x, p.y - 48, `+1 ${fx.names?.[killer] ?? "player"}`, playerColor(killer), fx, 1.5, 22, true);
      } else {
        popup(p.x, p.y - 18, "KO!", "#ff6b6b", fx);
      }
      const killerEnt = killer ? next[killer] : undefined;
      if (killerEnt && num(dataOf(killerEnt).bonus, 0) > 0) {
        const links = Math.max(0, num(dataOf(killerEnt).chain, 0) - 3);
        for (let k = 0; k < links; k++) {
          fx.particles.emit({ x: p.x, y: p.y, count: 18, color: "#ffd54a", speed: 200 + k * 15, life: 0.8, size: 3, drag: 2 });
        }
      }
      if (killer && killerEnt && num(dataOf(killerEnt).chain, 0) >= 2) {
        fx.particles.emit({ x: p.x, y: p.y, count: 12, color: "#ffd54a", speed: 150, life: 0.6, size: 3, drag: 2 });
        fx.particles.emit({ x: p.x, y: p.y, count: 8, color: "#ffd54a", speed: 260, life: 0.6, size: 2, drag: 2 });
        popup(p.x, p.y - 40, "CHAIN KO!", "#ffd54a", fx, 1, 18, true);
        chainHits.push({ killer, t: fx.time });
        for (let i = chainHits.length - 1; i >= 0; i--) {
          if (fx.time - chainHits[i].t > 1) chainHits.splice(i, 1);
        }
        for (const h of chainHits) {
          let n = 0;
          for (const o of chainHits) if (o.killer === h.killer) n++;
          if (n >= 5) { flashStart = fx.time; break; }
        }
      }
    }
    // Every viewer sees who scored. A round reset drops scores to 0, so its gain is negative.
    const gain = num(b.score, 0) - num(a.score, 0);
    if (gain > 0) scoreFountain(p, gain, fx);
    if (num(b.ko, 0) > num(a.ko, 0)) {
      popup(p.x, p.y - 30, `+${num(b.ko, 0) - num(a.ko, 0)} KO`, "#ffd54a", fx);
      if (mine) fx.sfx.play("coin");
    }
    if (num(b.chainSeq, 0) > num(a.chainSeq, 0) && num(b.chain, 0) >= 2) {
      const bonus = num(b.bonus, 0);
      popup(p.x, p.y - 34, bonus > 0 ? `${num(b.chain, 0)} chain +${bonus}%` : `${num(b.chain, 0)} chain`, playerColor(p.id), fx, 3, 22, true);
    }
    if (a.dead === true && b.dead !== true && mine) fx.sfx.play("powerup", { volume: 0.5 });
    if (num(b.score, 0) - num(a.score, 0) >= 1.5 && num(b.mult, 0) > 0) {
      popup(p.x, p.y - 30, "+1.5 x1.5", "#ff3bd4", fx, 1.4, 18, true);
    }
  }
}

/** Spectator camera: the winner during results, else the biggest bunch of bombs, else the top scorer. */
export function spectateTarget(list: readonly Entity[], _names: Readonly<Record<string, string>>, _fx: Fx): { x: number; y: number; focus?: string } | null {
  const players = list.filter((e) => e.kind === "player");
  const rd = dataOf(latest["round"]);
  if (rd.phase === "results") {
    const w = players.find((p) => p.id === rd.winner);
    if (w) return { x: w.x, y: w.y, focus: w.id };
  }
  const bombs = list.filter((e) => e.kind === "bomb");
  if (bombs.length) {
    let best: Entity[] = [];
    for (const b of bombs) {
      const near = bombs.filter((o) => Math.abs(o.x - b.x) + Math.abs(o.y - b.y) <= 3 * C);
      if (near.length > best.length) best = near;
    }
    const x = best.reduce((s, b) => s + b.x, 0) / best.length;
    const y = best.reduce((s, b) => s + b.y, 0) / best.length;
    const owner = str(dataOf(best[0]).owner, "");
    return { x, y, focus: players.some((p) => p.id === owner) ? owner : undefined };
  }
  if (!players.length) return null;
  const ko = (e: Entity) => num(dataOf(e).ko, 0);
  let top = players.find((p) => p.id === leader) ?? players[0];
  for (const p of players) if (ko(p) > ko(top)) top = p;
  leader = top.id;
  return { x: top.x, y: top.y, focus: top.id };
}

// --- HUD -------------------------------------------------------------------------------------------------

export function drawOverlay(ctx: CanvasRenderingContext2D, fx: Fx): void {
  const W = fx.camera.viewW;
  const H = fx.camera.viewH;
  const rd = dataOf(latest["round"]);
  const players = Object.values(latest).filter((e) => e.kind === "player");
  const name = (id: string) => fx.names?.[id] ?? "player";
  const score = (e: Entity) => num(dataOf(e).score, 0);
  const fmt = (s: number) => String(Math.round(s * 10) / 10);
  const deaths = (e: Entity) => num(dataOf(e).deaths, 0);
  const ranked = [...players].sort((a, b) => score(b) - score(a) || deaths(a) - deaths(b) || (a.id < b.id ? -1 : 1));
  const me = fx.me ? latest[fx.me] : undefined;

  ctx.save();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const flashAge = fx.time - flashStart;
  if (flashAge >= 0 && flashAge < 0.3) {
    ctx.globalAlpha = 0.55 * (1 - flashAge / 0.3);
    ctx.fillStyle = "#ffd54a";
    ctx.fillRect(0, 0, W, H);
  }

  // Popups float up from where they happened.
  ctx.font = "bold 17px Geist, system-ui, sans-serif";
  for (let i = popups.length - 1; i >= 0; i--) {
    const p = popups[i];
    const age = fx.time - p.t0;
    const life = p.life ?? 1.4;
    if (age > life) { popups.splice(i, 1); continue; }
    const s = fx.camera.worldToScreen(p.x, p.y);
    ctx.globalAlpha = clamp(1 - age / life, 0, 1);
    const py = s.y - age * 28;
    if (p.size) ctx.font = `bold ${p.size}px Geist, system-ui, sans-serif`;
    if (p.outline) {
      ctx.lineJoin = "round";
      ctx.lineWidth = 5;
      ctx.strokeStyle = "rgba(0,0,0,0.85)";
      ctx.strokeText(p.text, s.x, py);
    } else {
      ctx.fillStyle = "rgba(0,0,0,0.6)";
      ctx.fillText(p.text, s.x + 1, py + 1);
    }
    ctx.fillStyle = p.color;
    ctx.fillText(p.text, s.x, py);
    if (p.size) ctx.font = "bold 17px Geist, system-ui, sans-serif";
  }
  ctx.globalAlpha = 1;

  // Timer + own knockouts: top centre (below the host's status line on narrow screens).
  const narrow = isNarrow(W, H);
  const wide = wideLayout(W, H);
  const py = narrow ? 62 : 8;
  const play = rd.phase !== "results";
  const secs = Math.max(0, Math.ceil(num(rd.ticksLeft, 0) / config.tickHz));
  const timer = play ? `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}` : "RESULTS";
  const myRank = me ? ranked.findIndex((p) => p.id === me.id) + 1 : 0;
  const sub = me ? `Your score: ${fmt(score(me))}  ·  #${myRank} of ${ranked.length}` : `Round ${num(rd.round, 1)}  ·  ${players.length} bombers`;
  // Wide: the HUD column sits right against the arena's left wall.
  const colX = wide ? Math.max(8, fx.camera.worldToScreen(0, 0).x - fx.camera.shakeX - HUD_COL + 4) : 8;
  const colW = HUD_COL - 14;
  hudTimer(ctx, wide ? colX + colW / 2 : W / 2, py, timer, sub, { urgent: play && secs <= 10 });

  // Top scoreboard: top left (five rows where there is a column for it).
  const top = ranked.slice(0, wide ? 5 : 3);
  if (top.length && play) {
    hudBoard(ctx, colX, narrow ? py + 66 : wide ? 72 : 44, narrow ? Math.min(180, W * 0.46) : colW, "SCORE", top.map((p, i) => ({
      name: name(p.id), value: fmt(score(p)), color: playerColor(p.id), me: p.id === fx.me, dim: dataOf(p).dead === true, leader: i === 0 && score(p) > 0,
    })), narrow);
  }

  // Knocked out: who did it and the respawn countdown.
  ctx.textAlign = "center";
  if (me && play && dataOf(me).dead === true) {
    const by = str(dataOf(me).killer, "");
    const left = Math.max(1, Math.ceil(num(dataOf(me).respawn, 0) / config.tickHz));
    const line1 = by ? `Knocked out by ${name(by)}` : "Knocked out!";
    ctx.font = "bold 26px Geist, system-ui, sans-serif";
    const bw = Math.min(W - 16, ctx.measureText(line1).width + 48);
    panel(ctx, W / 2 - bw / 2, H / 2 - 44, bw, 80, 0.65);
    ctx.fillStyle = "#ff8a8a";
    ctx.fillText(line1, W / 2, H / 2 - 18, W - 40);
    ctx.font = "17px Geist, system-ui, sans-serif";
    ctx.fillStyle = "#ffffff";
    ctx.fillText(`Respawn in ${left}…`, W / 2, H / 2 + 16);
  }

  // Results: the round's table.
  if (!play) {
    const rows = ranked.slice(0, 6);
    const wid = str(rd.winner, "");
    const title = wid ? `${name(wid)} wins the round!` : "Round over: no knockouts";
    const bw = Math.min(W - 16, 380);
    const bh = 96 + rows.length * 26;
    const bx = W / 2 - bw / 2, by = Math.max(py + 66, H / 2 - bh / 2);
    panel(ctx, bx, by, bw, bh, 0.78);
    ctx.font = "bold 24px Geist, system-ui, sans-serif";
    ctx.fillStyle = "#ffd54a";
    ctx.fillText(title, W / 2, by + 26 + pulse(fx.time, 1.2) * 3, bw - 20);
    ctx.font = "bold 12px Geist, system-ui, sans-serif";
    ctx.fillStyle = "rgba(255,255,255,0.6)";
    ctx.textAlign = "right";
    ctx.fillText("SCORE", bx + bw - 70, by + 56);
    ctx.fillText("OUT", bx + bw - 18, by + 56);
    ctx.font = "16px Geist, system-ui, sans-serif";
    rows.forEach((p, i) => {
      const y = by + 80 + i * 26;
      ctx.textAlign = "left";
      ctx.fillStyle = playerColor(p.id);
      ctx.beginPath();
      ctx.arc(bx + 22, y, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = p.id === fx.me ? "#7dd3fc" : "#ffffff";
      ctx.fillText(`${i + 1}. ${name(p.id)}`, bx + 36, y, bw - 150);
      ctx.textAlign = "right";
      ctx.fillStyle = "#ffd54a";
      ctx.fillText(fmt(score(p)), bx + bw - 70, y);
      ctx.fillStyle = "rgba(255,255,255,0.7)";
      ctx.fillText(String(deaths(p)), bx + bw - 18, y);
    });
    ctx.textAlign = "center";
    ctx.font = "13px Geist, system-ui, sans-serif";
    ctx.fillStyle = "rgba(255,255,255,0.7)";
    ctx.fillText(`Next round in ${secs}…`, W / 2, by + bh - 12);
  }
  ctx.restore();
}

export const assets = { scene, drawBackground, drawEntity, drawOverlay, onSnapshot, spectateTarget, nameStyle } satisfies GameAssets<Entity>;
