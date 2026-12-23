// Lava sumo visuals: lava sea, clay platform (dohyo), sumo blobs with a charge ring, lava ghosts, HUD.
// Client-only effect state lives here (popups, flashes, confetti); game state comes from snapshots.
import { Trail, clamp, damp, drawGlow, pulse, type Fx, type GameAssets, type NameStyle, type Scene } from "@tcg/kit";
import type { Entity } from "@tcg/shared";
import { config } from "./config.js";

const HZ = config.tickHz;
const CX = config.arena / 2;
const CY = config.arena / 2;
const ALIVE = 0, FALLING = 1, GHOST = 2;
const GOAL = "Ram everyone off the platform. Last one standing wins.";

export const scene: Scene = { width: config.arena, height: config.arena, background: "#3b0c05", zoom: 1 };

type Ents = Record<string, Entity>;

// --- client-only effect state ------------------------------------------------------------------------------
let latest: Ents = {};
let roundStartAt = -10; // fx.time when the current round's play phase began
let resultsAt = -10;
let shrinkAt = -10;
let duelAt = -10;
const popups: { x: number; y: number; text: string; color: string; t0: number; life: number; size: number }[] = [];
const flashes = new Map<string, { t: number; pow: number }>();
const trails = new Map<string, Trail>();
let lastBig: { id: string; t: number; x: number; y: number } | null = null;
let specFocus: string | null = null;
let specFrame = { x: CX, y: CY, r: 400, close: false };
let zoomNow = 0;
const confetti: { x: number; y: number; vx: number; vy: number; rot: number; vr: number; color: string; t0: number }[] = [];
let seed = 12345;
const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };

// --- helpers -------------------------------------------------------------------------------------------------
const num = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : d);
const str = (v: unknown, d: string) => (typeof v === "string" ? v : d);
const dataOf = (e: Entity | undefined) => (e?.data as Record<string, unknown> | undefined) ?? {};
const roundData = () => dataOf(latest["round"]);
const stateOf = (e: Entity) => num(dataOf(e).s, ALIVE);
const isPlayer = (e: Entity) => e.kind === "player";

// Player colours: bright, never lava orange/red (those mean lava and ghosts).
const PALETTE = ["#22d3ee", "#3b82f6", "#a3e635", "#d946ef", "#f8fafc", "#22c55e", "#8b5cf6", "#facc15", "#f472b6", "#14b8a6", "#6366f1", "#94a3b8"];
export function playerColor(id: string): string {
  const cl = dataOf(latest[id]).cl;
  if (typeof cl === "number" && cl >= 0) return PALETTE[Math.floor(cl) % PALETTE.length];
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  return PALETTE[(h >>> 0) % PALETTE.length];
}

function radiusNow(): number { return num(roundData().R, 300); }
function radiusStart(): number { return num(roundData().R0, radiusNow()); }

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function panel(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, a = 0.55): void {
  ctx.fillStyle = `rgba(20,6,2,${a})`;
  roundRect(ctx, x, y, w, h, 10);
  ctx.fill();
}

function outlined(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, color: string, width = 5, maxW?: number): void {
  ctx.lineJoin = "round";
  ctx.lineWidth = width;
  ctx.strokeStyle = "rgba(0,0,0,0.85)";
  ctx.strokeText(text, x, y, maxW);
  ctx.fillStyle = color;
  ctx.fillText(text, x, y, maxW);
}

// --- background: lava + platform ----------------------------------------------------------------------------

// Fixed lava blobs (positions in world space), drifting slowly.
const BLOBS: { x: number; y: number; r: number; sp: number; ph: number }[] = [];
for (let i = 0; i < 70; i++) BLOBS.push({ x: rnd() * config.arena, y: rnd() * config.arena, r: 40 + rnd() * 110, sp: 0.2 + rnd() * 0.5, ph: rnd() * 6.28 });
const CRUST: { x: number; y: number; r: number; ph: number }[] = [];
for (let i = 0; i < 90; i++) CRUST.push({ x: rnd() * config.arena, y: rnd() * config.arena, r: 10 + rnd() * 34, ph: rnd() * 6.28 });

// Platform shapes by name (rules.ts PLATFORM_SHAPES). Unknown names draw as a circle.
const SHAPE_PATHS: Record<string, (ctx: CanvasRenderingContext2D, R: number) => void> = {
  circle: (ctx, R) => { ctx.beginPath(); ctx.arc(CX, CY, Math.max(1, R), 0, Math.PI * 2); },
};
function shapePath(ctx: CanvasRenderingContext2D, R: number): void {
  (SHAPE_PATHS[str(roundData().shape, "circle")] ?? SHAPE_PATHS.circle)(ctx, R);
}

function spectating(fx: Fx): boolean {
  return !(fx.me && latest[fx.me]);
}

/** Zoom that shows the whole platform (and a bit of lava) below the HUD. */
function fitAllZoom(fx: Fx): number {
  return Math.min(fx.camera.viewW, fx.camera.viewH - 70) / (2 * (radiusStart() + 30));
}

function updateZoom(fx: Fx): void {
  const W = fx.camera.viewW, H = fx.camera.viewH;
  const short = Math.min(W, H - 70);
  const fitAll = fitAllZoom(fx);
  let z: number;
  if (spectating(fx)) {
    // Stream: the whole platform when it is readable (zooming in on the finale), else the frame
    // spectateTarget picked.
    const frame = short / (2 * Math.max(150, specFrame.r));
    z = fitAll >= 0.75 ? (specFrame.close ? clamp(frame, fitAll, 1.4) : fitAll) : clamp(frame, Math.max(fitAll, 0.55), 1.4);
  } else {
    const ghost = stateOf(latest[fx.me!]) !== ALIVE;
    z = clamp(Math.max(fitAll, Math.min(W, H) / (ghost ? 760 : 640)), 0.45, 1.4);
  }
  zoomNow = zoomNow ? damp(zoomNow, z, 3, fx.dt) : z;
  fx.camera.zoom = zoomNow;
}

export function drawBackground(ctx: CanvasRenderingContext2D, fx: Fx): void {
  updateZoom(fx);
  const t = fx.time;
  const cam = fx.camera;
  const hw = cam.viewW / 2 / cam.zoom + 40, hh = cam.viewH / 2 / cam.zoom + 40;
  const x0 = cam.x - hw, y0 = cam.y - hh;
  // Lava base
  ctx.fillStyle = "#8a1f06";
  ctx.fillRect(x0, y0, hw * 2, hh * 2);
  for (const b of BLOBS) {
    const bx = b.x + Math.sin(t * b.sp + b.ph) * 30, by = b.y + Math.cos(t * b.sp * 0.8 + b.ph) * 30;
    if (!cam.visible(bx, by, b.r)) continue;
    drawGlow(ctx, bx, by, b.r, b.r > 100 ? "#ff8a1f" : "#ffb03a", 0.35 + 0.2 * Math.sin(t * 1.3 + b.ph), 0.6);
  }
  ctx.fillStyle = "rgba(60,10,2,0.55)";
  for (const c of CRUST) {
    const cx = c.x + Math.sin(t * 0.3 + c.ph) * 12, cy = c.y + Math.cos(t * 0.25 + c.ph) * 12;
    if (!cam.visible(cx, cy, c.r)) continue;
    ctx.beginPath();
    ctx.ellipse(cx, cy, c.r, c.r * 0.6, c.ph, 0, Math.PI * 2);
    ctx.fill();
  }

  const R = radiusNow(), R0 = radiusStart();
  const shrinking = R < R0 - 0.5;
  // Heat glow around the platform.
  ctx.save();
  ctx.strokeStyle = "rgba(255,180,60,0.35)";
  ctx.lineWidth = 26;
  shapePath(ctx, R + 14);
  ctx.stroke();
  // Where the platform used to be (crumbled away): a faint outline.
  if (shrinking) {
    ctx.setLineDash([14, 12]);
    ctx.strokeStyle = "rgba(255,230,200,0.35)";
    ctx.lineWidth = 3;
    shapePath(ctx, R0);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  // Rock rim + clay top
  ctx.fillStyle = "#3a2a20";
  shapePath(ctx, R + 5);
  ctx.fill();
  const g = ctx.createRadialGradient(CX - R * 0.2, CY - R * 0.25, R * 0.1, CX, CY, R);
  g.addColorStop(0, "#f0d7a6");
  g.addColorStop(0.75, "#dcb57c");
  g.addColorStop(1, "#b98a52");
  ctx.fillStyle = g;
  shapePath(ctx, R);
  ctx.fill();
  // Danger band: how far ghosts reach onto the platform (+ a body), reddish.
  ctx.save();
  shapePath(ctx, R);
  ctx.clip();
  ctx.strokeStyle = shrinking ? `rgba(225,45,20,${0.34 + 0.16 * pulse(t, 0.6)})` : "rgba(215,60,30,0.3)";
  ctx.lineWidth = (config.ghostReach + config.playerR) * 2;
  shapePath(ctx, R);
  ctx.stroke();
  ctx.restore();
  // Straw rope ring (tawara) and the two start lines in the middle.
  ctx.strokeStyle = "#f6e7b8";
  ctx.lineWidth = 5;
  shapePath(ctx, Math.max(4, R - 3));
  ctx.stroke();
  ctx.strokeStyle = "rgba(255,255,255,0.75)";
  ctx.lineWidth = 4;
  const sl = Math.min(R * 0.12, 34);
  for (const s of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(CX + s * sl * 0.9, CY - sl * 0.45);
    ctx.lineTo(CX + s * sl * 0.9, CY + sl * 0.45);
    ctx.stroke();
  }
  ctx.restore();
}

// --- entities ------------------------------------------------------------------------------------------------

function trailOf(id: string): Trail {
  let tr = trails.get(id);
  if (!tr) { tr = new Trail(10, 3); trails.set(id, tr); }
  return tr;
}

function drawFace(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, fxv: number, fyv: number, angry: boolean): void {
  // Local frame: +x = facing.
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(Math.atan2(fyv, fxv));
  for (const s of [-1, 1]) {
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(r * 0.3, s * r * 0.36, r * 0.24, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#111";
    ctx.beginPath();
    ctx.arc(r * 0.4, s * r * 0.34, r * 0.12, 0, Math.PI * 2);
    ctx.fill();
    if (angry) {
      ctx.strokeStyle = "#111";
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(r * 0.62, s * r * 0.12);
      ctx.lineTo(r * 0.38, s * r * 0.62);
      ctx.stroke();
    }
  }
  ctx.restore();
}

function drawAlive(ctx: CanvasRenderingContext2D, e: Entity, fx: Fx): void {
  const d = dataOf(e);
  const color = playerColor(e.id);
  const r = e.r;
  const speed = Math.hypot(e.vx, e.vy);
  const charge = num(d.c, 0);
  const dashing = num(d.cd, 0) > config.dashCooldown;
  const protect = num(d.t, 0);
  const fl = flashes.get(e.id);
  const flashK = fl ? clamp(1 - (fx.time - fl.t) / 0.18, 0, 1) : 0;
  const tr = trailOf(e.id);
  if (speed > config.walkSpeed + 1.5) tr.push(e.x, e.y); else tr.shrink();
  tr.draw(ctx, { color, width: r * 1.6, alpha: 0.45, additive: false });

  // You: a pulsing white ground ring.
  if (e.id === fx.me) {
    ctx.strokeStyle = `rgba(255,255,255,${0.35 + 0.3 * pulse(fx.time, 1.2)})`;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.ellipse(e.x, e.y + 4, r * 1.6, r * 1.25, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
  // Shadow
  ctx.fillStyle = "rgba(60,30,10,0.35)";
  ctx.beginPath();
  ctx.ellipse(e.x + 3, e.y + r * 0.55, r * 1.05, r * 0.6, 0, 0, Math.PI * 2);
  ctx.fill();

  // Charge ring: grows with the charge, a pointer shows where the ram goes.
  if (charge > 0) {
    const k = clamp(charge / config.chargeMax, 0, 1);
    const full = k >= 1;
    const ringR = r + 6 + k * 14;
    const col = full ? (pulse(fx.time, 0.15) > 0.5 ? "#ffffff" : "#ffe14a") : k > 0.6 ? "#ffb02e" : "#fff3c4";
    if (full) drawGlow(ctx, e.x, e.y, ringR * 1.8, "#ffe14a", 0.5);
    ctx.strokeStyle = "rgba(0,0,0,0.35)";
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.arc(e.x, e.y, ringR, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = col;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(e.x, e.y, ringR, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * k);
    ctx.stroke();
    const fxv = num(d.fx, 1), fyv = num(d.fy, 0), l = Math.hypot(fxv, fyv) || 1;
    const ux = fxv / l, uy = fyv / l;
    const tip = ringR + 10 + k * 10;
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.moveTo(e.x + ux * tip, e.y + uy * tip);
    ctx.lineTo(e.x + ux * (ringR + 2) - uy * 7, e.y + uy * (ringR + 2) + ux * 7);
    ctx.lineTo(e.x + ux * (ringR + 2) + uy * 7, e.y + uy * (ringR + 2) - ux * 7);
    ctx.closePath();
    ctx.fill();
  }

  // Body: squash and stretch along the motion, swell on a hit.
  ctx.save();
  ctx.translate(e.x, e.y);
  const ang = Math.atan2(e.vy, e.vx);
  const st = clamp(speed / 50, 0, 0.35);
  const sq = charge > 0 ? 1 - clamp(charge / config.chargeMax, 0, 1) * 0.12 : 1;
  ctx.rotate(ang);
  ctx.scale((1 + st) * (1 + flashK * 0.25), (1 - st * 0.6) * sq * (1 + flashK * 0.25));
  ctx.rotate(-ang);
  if (dashing) drawGlow(ctx, 0, 0, r * 2.6, color, 0.55);
  const g = ctx.createRadialGradient(-r * 0.35, -r * 0.4, r * 0.15, 0, 0, r);
  g.addColorStop(0, "#ffffff");
  g.addColorStop(0.3, color);
  g.addColorStop(1, color);
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fill();
  // Belt (mawashi)
  ctx.strokeStyle = "rgba(30,20,60,0.55)";
  ctx.lineWidth = r * 0.28;
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.72, Math.PI * 0.15, Math.PI * 0.85);
  ctx.stroke();
  ctx.strokeStyle = e.id === fx.me ? "#ffffff" : "rgba(0,0,0,0.45)";
  ctx.lineWidth = e.id === fx.me ? 3 : 1.5;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.stroke();
  if (flashK > 0) {
    ctx.globalAlpha = flashK;
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  }
  ctx.restore();
  // Knocked flying (not ramming): spin comically.
  let fxv = num(d.fx, 1), fyv = num(d.fy, 0);
  if (!dashing && speed > config.walkSpeed + 3) {
    const a = fx.time * (8 + speed * 0.6) + e.x * 0.01;
    fxv = Math.cos(a); fyv = Math.sin(a);
  }
  drawFace(ctx, e.x, e.y, r, fxv, fyv, charge > 0 || dashing);

  // Spawn protection: a blinking bubble.
  if (protect > 0) {
    ctx.globalAlpha = 0.5 + 0.4 * Math.sin(fx.time * 20);
    ctx.strokeStyle = "#bff3ff";
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(e.x, e.y, r + 5, 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
  // Winner's crown during results.
  const rd = roundData();
  if (rd.phase === "results" && rd.winner === e.id) drawCrown(ctx, e.x, e.y - r - 24 + Math.sin(fx.time * 5) * 2, 1);
}

function drawCrown(ctx: CanvasRenderingContext2D, x: number, y: number, s: number): void {
  drawGlow(ctx, x, y - 8 * s, 26 * s, "#ffd23a", 0.6);
  ctx.fillStyle = "#ffd23a";
  ctx.strokeStyle = "#8a5a00";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x - 15 * s, y);
  ctx.lineTo(x - 15 * s, y - 14 * s);
  ctx.lineTo(x - 7 * s, y - 6 * s);
  ctx.lineTo(x, y - 18 * s);
  ctx.lineTo(x + 7 * s, y - 6 * s);
  ctx.lineTo(x + 15 * s, y - 14 * s);
  ctx.lineTo(x + 15 * s, y);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
}

function drawFalling(ctx: CanvasRenderingContext2D, e: Entity, fx: Fx): void {
  const k = clamp(num(dataOf(e).t, 0) / config.fallTicks, 0, 1); // 1 = just fell, 0 = gone
  const r = e.r * (0.35 + 0.65 * k);
  // Splash rings
  ctx.strokeStyle = `rgba(255,220,120,${0.8 * (1 - k)})`;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(e.x, e.y, e.r * (1 + (1 - k) * 1.6), 0, Math.PI * 2);
  ctx.stroke();
  ctx.globalAlpha = 0.4 + 0.6 * k;
  ctx.fillStyle = playerColor(e.id);
  ctx.beginPath();
  ctx.arc(e.x, e.y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = `rgba(255,120,20,${1 - k})`;
  ctx.fill();
  ctx.globalAlpha = 1;
  drawGlow(ctx, e.x, e.y, e.r * 2.5, "#ffb03a", 0.6 * (1 - k));
  void fx;
}

function drawGhost(ctx: CanvasRenderingContext2D, e: Entity, fx: Fx): void {
  const d = dataOf(e);
  const r = e.r;
  const cool = num(d.t, 0) > 0;
  const bob = Math.sin(fx.time * 5 + e.x * 0.05) * 2;
  const x = e.x, y = e.y + bob;
  const tr = trailOf(e.id);
  tr.push(e.x, e.y);
  tr.draw(ctx, { color: "#ff7a1a", width: r * 1.3, alpha: 0.35, additive: true });
  drawGlow(ctx, x, y, r * 2.6, "#ff5a10", cool ? 0.3 : 0.7);
  ctx.save();
  ctx.globalAlpha = cool ? 0.45 : 0.78;
  const g = ctx.createRadialGradient(x, y - r * 0.3, r * 0.1, x, y, r * 1.1);
  g.addColorStop(0, "#fff1a8");
  g.addColorStop(0.45, "#ff9a1f");
  g.addColorStop(1, "rgba(220,40,0,0.6)");
  ctx.fillStyle = g;
  // Blobby ghost: round top, wavy skirt.
  ctx.beginPath();
  ctx.arc(x, y - r * 0.15, r, Math.PI, 0);
  const waves = 4;
  for (let i = 0; i <= waves * 2; i++) {
    const px = x + r - (i / (waves * 2)) * 2 * r;
    const py = y + r * 0.75 + (i % 2 ? -1 : 1) * r * 0.18 * Math.sin(fx.time * 8 + i);
    ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
  // Hollow glowing eyes and an open mouth.
  ctx.fillStyle = "#3a0700";
  for (const s of [-1, 1]) {
    ctx.beginPath();
    ctx.ellipse(x + s * r * 0.36, y - r * 0.25, r * 0.17, r * 0.24, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.beginPath();
  ctx.ellipse(x, y + r * 0.22, r * 0.2, r * 0.14 + 0.06 * r * Math.sin(fx.time * 6), 0, 0, Math.PI * 2);
  ctx.fill();
  // Reaching hands when a living player is close.
  if (!cool) {
    let near = false;
    for (const o of Object.values(latest)) {
      if (o.kind === "player" && stateOf(o) === ALIVE && Math.hypot(o.x - e.x, o.y - e.y) < 70) { near = true; break; }
    }
    if (near) {
      ctx.strokeStyle = "#ffcf5a";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(x, y, r + 6 + 3 * pulse(fx.time, 0.3), 0, Math.PI * 2);
      ctx.stroke();
    }
  }
}

export function drawEntity(ctx: CanvasRenderingContext2D, e: Entity, fx: Fx): void {
  if (e.kind !== "player") return; // round: drawn by drawBackground; hazards: add a drawer per type here
  const s = stateOf(e);
  if (s === GHOST) drawGhost(ctx, e, fx);
  else if (s === FALLING) drawFalling(ctx, e, fx);
  else drawAlive(ctx, e, fx);
}

export function nameStyle(e: Entity, _name: string, fx: Fx): NameStyle {
  const s = stateOf(e);
  if (s === GHOST) return { color: "#fff0b0", alpha: 0.85, size: 11, dy: 2 };
  if (s === FALLING) return { color: "#ffd0a0", alpha: 0.4, size: 11 };
  const me = e.id === fx.me;
  return { color: me ? "#ffffff" : "#fff6e0", alpha: 1, size: me ? 14 : 12, dy: num(dataOf(e).c, 0) > 0 ? -12 : -2 };
}

// --- snapshot effects ---------------------------------------------------------------------------------------

function popup(x: number, y: number, text: string, color: string, fx: Fx, life = 1.4, size = 18): void {
  // One popup per spot: both sides of a collision report the same hit.
  if (popups.some((p) => p.text === text && fx.time - p.t0 < 0.3 && Math.hypot(p.x - x, p.y - y) < 60)) return;
  popups.push({ x, y, text, color, t0: fx.time, life, size });
  if (popups.length > 30) popups.shift();
}

function audible(next: Readonly<Ents>, x: number, y: number, fx: Fx): number {
  const me = fx.me ? next[fx.me] : undefined;
  if (!me) return 0.55;
  return clamp(1 - Math.hypot(me.x - x, me.y - y) / 800, 0.15, 1);
}

function spawnConfetti(fx: Fx): void {
  confetti.length = 0;
  const W = fx.camera.viewW;
  for (let i = 0; i < 140; i++) {
    confetti.push({ x: rnd() * W, y: -20 - rnd() * 200, vx: (rnd() - 0.5) * 80, vy: 80 + rnd() * 160, rot: rnd() * 6, vr: (rnd() - 0.5) * 10, color: PALETTE[i % PALETTE.length], t0: fx.time });
  }
}

export function onSnapshot(prev: Readonly<Ents> | null, next: Readonly<Ents>, fx: Fx): void {
  latest = next as Ents;
  const nr = dataOf(next["round"]);
  if (!prev) {
    if (nr.phase === "play") roundStartAt = fx.time; // just arrived: show the goal once
    return;
  }
  const pr = dataOf(prev["round"]);
  if (nr.phase === "play" && (pr.phase === "results" || pr.round !== nr.round)) {
    roundStartAt = fx.time;
    popups.length = 0;
    confetti.length = 0;
    lastBig = null;
    fx.sfx.play("powerup", { volume: 0.5 });
  }
  if (pr.phase === "play" && nr.phase === "results") {
    resultsAt = fx.time;
    const wid = str(nr.winner, "");
    const w = next[wid];
    if (w) fx.particles.emit({ x: w.x, y: w.y, count: 60, color: "#ffd23a", speed: 260, life: 1.2, size: 3, drag: 2 });
    spawnConfetti(fx);
    fx.sfx.play(fx.me && wid === fx.me ? "win" : fx.me && next[fx.me] ? "lose" : "win", { volume: 0.7 });
  }
  const shrinkTicks = config.shrinkSeconds * HZ;
  if (nr.phase === "play" && pr.round === nr.round && num(pr.ticksLeft, 0) - num(nr.ticksLeft, 0) > HZ) {
    duelAt = fx.time;
    fx.sfx.play("powerup", { volume: 0.6, pitch: 0.7 });
  }
  if (nr.phase === "play" && num(pr.ticksLeft, 0) >= shrinkTicks && num(nr.ticksLeft, 0) < shrinkTicks) {
    shrinkAt = fx.time;
    fx.sfx.play("explode", { volume: 0.4, pitch: 0.5 });
  }

  for (const p of Object.values(next)) {
    if (!isPlayer(p)) continue;
    const q = prev[p.id];
    if (!q) continue;
    const a = dataOf(q), b = dataOf(p);
    const mine = p.id === fx.me;
    const vol = mine ? 1 : audible(next, p.x, p.y, fx);
    // Hits: the hit counter rose. Impact = change of velocity.
    if (num(b.n, 0) > num(a.n, 0)) {
      const pow = Math.hypot(p.vx - q.vx, p.vy - q.vy);
      flashes.set(p.id, { t: fx.time, pow });
      if (pow > 3) {
        const big = pow > 14;
        fx.particles.emit({ x: p.x, y: p.y, count: big ? 26 : 10, color: big ? "#ffffff" : "#ffe9b0", speed: 90 + pow * 9, life: 0.4, size: big ? 4 : 3, drag: 4 });
        fx.particles.emit({ x: p.x, y: p.y + 8, count: 8, color: "#c9a06a", speed: 60 + pow * 4, life: 0.6, size: 3, drag: 3, additive: false });
        fx.sfx.play("hit", { volume: clamp(0.25 + pow / 25, 0.2, 1) * vol, pitch: big ? 0.8 : 1.1 });
        const meInvolved = mine || str(b.h, "") === fx.me;
        if (meInvolved) fx.camera.shake(clamp(pow * 0.7, 3, 16), 0.3);
        else if (big && spectating(fx)) fx.camera.shake(5, 0.25);
        if (big) {
          lastBig = { id: p.id, t: fx.time, x: p.x, y: p.y };
          if (stateOf(p) === ALIVE && pow > 18) popup(p.x, p.y - 26, pow > 26 ? "SMASH!" : "WHAM!", "#ffffff", fx, 0.7, pow > 26 ? 24 : 20);
        }
      }
    }
    // Dash start
    if (num(b.cd, 0) > config.dashCooldown && num(a.cd, 0) <= config.dashCooldown) {
      fx.sfx.play("whoosh", { volume: 0.6 * vol, pitch: stateOf(p) === GHOST ? 0.7 : 1 });
      fx.particles.emit({ x: p.x, y: p.y + 6, count: 8, color: stateOf(p) === GHOST ? "#ff9a1f" : "#e8cfa0", speed: 70, life: 0.4, size: 3, drag: 3, additive: stateOf(p) === GHOST });
    }
    if (mine && num(b.c, 0) >= config.chargeMax && num(a.c, 0) < config.chargeMax) fx.sfx.play("blip", { volume: 0.5, pitch: 1.4 });
    if (mine && num(b.c, 0) > 0 && num(a.c, 0) === 0) fx.sfx.play("click", { volume: 0.4 });
    // Fell into the lava
    if (num(a.s, 0) === ALIVE && num(b.s, 0) === FALLING) {
      fx.particles.emit({ x: p.x, y: p.y, count: 34, color: "#ffb03a", speed: 200, life: 0.8, size: 4, drag: 2, gravity: -40 });
      fx.particles.emit({ x: p.x, y: p.y, count: 16, color: playerColor(p.id), speed: 140, life: 0.6, size: 3, drag: 2 });
      fx.sfx.play(mine ? "die" : "explode", { volume: (mine ? 1 : 0.5) * vol, pitch: mine ? 1 : 0.6 });
      if (mine) fx.camera.shake(14, 0.5);
      const by = str(b.h, "");
      const name = by ? fx.names[by] ?? "someone" : "";
      const ghostKill = by && next[by] && stateOf(next[by]) === GHOST;
      popup(p.x, p.y - 30, by ? (ghostKill ? `pulled in by ${name}` : `KO by ${name}`) : "fell in!", by ? (ghostKill ? "#ffb36b" : "#ffffff") : "#ffd0a0", fx, 1.8, 17);
    }
    if (mine && num(b.k, 0) > num(a.k, 0)) { fx.sfx.play("coin"); popup(p.x, p.y - 44, "+1 KO", "#ffe14a", fx, 1.2, 22); }
  }
  for (const id of flashes.keys()) if (!next[id]) flashes.delete(id);
  for (const id of trails.keys()) if (!next[id]) trails.delete(id);
}

// --- spectator camera ------------------------------------------------------------------------------------------

/**
 * Stream camera: the winner during results; the survivors when 3 or fewer are left or in the last 10 s;
 * a big hit for 1.5 s; else the biggest cluster of living players (sticky).
 */
export function spectateTarget(list: readonly Entity[], _names: Readonly<Record<string, string>>, fx: Fx): { x: number; y: number; focus?: string } | null {
  const rd = roundData();
  const alive = list.filter((e) => isPlayer(e) && stateOf(e) === ALIVE);
  const R = radiusNow();
  const whole = fitAllZoom(fx) >= 0.75; // small platform: keep all of it in view, lean toward the action
  const aim = (x: number, y: number, r: number, close: boolean, focus?: string) => {
    specFrame = { x, y, r, close };
    if (whole && !close) return { x: CX + (x - CX) * 0.3, y: CY + (y - CY) * 0.3, focus };
    return { x, y, focus };
  };
  if (rd.phase === "results") {
    const w = list.find((e) => e.id === rd.winner);
    if (w) return aim(w.x, w.y - 40, 230, true, w.id);
    return aim(CX, CY, R + 40, false);
  }
  if (!alive.length) return aim(CX, CY, R + 60, false);
  if (alive.length <= 3 || num(rd.ticksLeft, 9999) <= 10 * HZ) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of alive) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
    const r = Math.max(230, Math.hypot(x1 - x0, y1 - y0) / 2 + 130);
    return aim((x0 + x1) / 2, (y0 + y1) / 2, r, true, alive.length === 1 ? alive[0].id : undefined);
  }
  if (lastBig && fx.time - lastBig.t < 1.5) {
    const e = list.find((o) => o.id === lastBig!.id);
    const x = e ? (e.x + lastBig.x) / 2 : lastBig.x, y = e ? (e.y + lastBig.y) / 2 : lastBig.y;
    return aim(x, y, 280, false, lastBig.id);
  }
  // Biggest cluster: the living player with the most living neighbours within 200 px (sticky).
  const count = (p: Entity) => alive.filter((o) => Math.hypot(o.x - p.x, o.y - p.y) < 200).length;
  let best = alive.find((p) => p.id === specFocus) ?? alive[0];
  let bc = count(best);
  for (const p of alive) { const c = count(p); if (c > bc + 1) { best = p; bc = c; } }
  specFocus = best.id;
  let sx = 0, sy = 0, n = 0;
  for (const o of alive) if (Math.hypot(o.x - best.x, o.y - best.y) < 200) { sx += o.x; sy += o.y; n++; }
  return aim(sx / n, sy / n, 300, false, best.id);
}

// --- HUD -----------------------------------------------------------------------------------------------------

export function drawOverlay(ctx: CanvasRenderingContext2D, fx: Fx): void {
  const W = fx.camera.viewW, H = fx.camera.viewH;
  const rd = roundData();
  const all = Object.values(latest).filter(isPlayer);
  const alive = all.filter((p) => stateOf(p) === ALIVE);
  const name = (id: string) => fx.names[id] ?? "player";
  const ko = (e: Entity) => num(dataOf(e).k, 0);
  const me = fx.me ? latest[fx.me] : undefined;
  const play = rd.phase !== "results";
  const narrow = W < 700;
  ctx.save();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  // Popups float up from where they happened.
  for (let i = popups.length - 1; i >= 0; i--) {
    const p = popups[i];
    const age = fx.time - p.t0;
    if (age > p.life) { popups.splice(i, 1); continue; }
    const s = fx.camera.worldToScreen(p.x, p.y);
    ctx.globalAlpha = clamp(1.4 - age / p.life, 0, 1);
    const pop = 1 + Math.max(0, 0.25 - age) * 1.5;
    ctx.font = `bold ${Math.round(p.size * pop)}px system-ui, sans-serif`;
    outlined(ctx, p.text, s.x, s.y - age * 30, p.color, 4);
  }
  ctx.globalAlpha = 1;

  // Timer + living count (top centre).
  const py = narrow ? 58 : 8;
  const secs = Math.max(0, Math.ceil(num(rd.ticksLeft, 0) / HZ));
  const shrinking = play && num(rd.ticksLeft, 0) < config.shrinkSeconds * HZ;
  const timer = play ? `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}` : "RESULTS";
  const sub = me ? `${alive.length}/${all.length} alive · your KOs ${ko(me)}` : `round ${num(rd.round, 1)} · ${alive.length}/${all.length} alive`;
  ctx.font = "bold 15px system-ui, sans-serif";
  const pw = Math.max(150, ctx.measureText(sub).width + 30);
  panel(ctx, W / 2 - pw / 2, py, pw, 60);
  ctx.font = "bold 28px system-ui, sans-serif";
  ctx.fillStyle = play && secs <= 10 ? "#ff8a7a" : "#ffffff";
  ctx.fillText(timer, W / 2, py + 21);
  ctx.font = "bold 15px system-ui, sans-serif";
  ctx.fillStyle = "#ffe0b8";
  ctx.fillText(sub, W / 2, py + 46);
  if (shrinking) {
    ctx.font = "bold 13px system-ui, sans-serif";
    ctx.globalAlpha = 0.6 + 0.4 * pulse(fx.time, 0.8);
    outlined(ctx, "PLATFORM SHRINKING", W / 2, py + 74, "#ff9a7a", 4);
    ctx.globalAlpha = 1;
  }

  // Top 3 knockouts (top left; below the timer on phones).
  const ranked = [...all].sort((a, b) => ko(b) - ko(a) || (stateOf(a) === ALIVE ? 0 : 1) - (stateOf(b) === ALIVE ? 0 : 1) || (a.id < b.id ? -1 : 1));
  const top = ranked.slice(0, 3).filter((p) => ko(p) > 0);
  if (play && top.length) {
    const bw = narrow ? 168 : 210, bx = 8, by = narrow ? py + 92 : 36;
    panel(ctx, bx, by, bw, 26 + top.length * 22);
    ctx.textAlign = "left";
    ctx.font = "bold 11px system-ui, sans-serif";
    ctx.fillStyle = "rgba(255,230,200,0.7)";
    ctx.fillText("MOST KNOCKOUTS", bx + 10, by + 13);
    ctx.font = "14px system-ui, sans-serif";
    top.forEach((p, i) => {
      const y = by + 34 + i * 22;
      const out = stateOf(p) !== ALIVE;
      ctx.fillStyle = out ? "#ff8a3a" : playerColor(p.id);
      ctx.beginPath();
      ctx.arc(bx + 16, y, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = p.id === fx.me ? "#9be7ff" : out ? "rgba(255,210,170,0.75)" : "#ffffff";
      ctx.textAlign = "left";
      ctx.fillText(`${name(p.id)}${out ? " (lava)" : ""}`, bx + 28, y, bw - 66);
      ctx.textAlign = "right";
      ctx.fillStyle = "#ffe14a";
      ctx.fillText(String(ko(p)), bx + bw - 10, y);
    });
  }
  ctx.textAlign = "center";

  // Round start: the goal, big; and the controls for players.
  const since = fx.time - roundStartAt;
  if (play && since < 4.5) {
    ctx.globalAlpha = clamp(4.5 - since, 0, 1);
    ctx.font = `bold ${narrow ? 18 : 26}px system-ui, sans-serif`;
    const y = H * (narrow ? 0.3 : 0.24);
    const maxW = W - 24;
    if (narrow) {
      outlined(ctx, "Ram everyone off the platform.", W / 2, y, "#ffffff", 5, maxW);
      outlined(ctx, "Last one standing wins.", W / 2, y + 26, "#ffe14a", 5, maxW);
    } else outlined(ctx, GOAL, W / 2, y, "#ffffff", 6, maxW);
    if (me) {
      ctx.font = `bold ${narrow ? 14 : 17}px system-ui, sans-serif`;
      outlined(ctx, narrow ? "Hold the button to charge, let go to ram" : "Move: WASD / arrows · Hold SPACE to charge, release to ram", W / 2, y + (narrow ? 54 : 36), "#ffe0b8", 4, maxW);
    }
    ctx.globalAlpha = 1;
  }
  if (play && fx.time - duelAt < 2.6) {
    ctx.font = `bold ${narrow ? 26 : 40}px system-ui, sans-serif`;
    ctx.globalAlpha = clamp(2.6 - (fx.time - duelAt), 0, 1);
    const s = 1 + Math.max(0, 0.3 - (fx.time - duelAt)) * 2;
    ctx.font = `bold ${Math.round((narrow ? 26 : 40) * s)}px system-ui, sans-serif`;
    outlined(ctx, "FINAL DUEL!", W / 2, H * 0.22, "#ffe14a", 7, W - 24);
    ctx.font = `bold ${narrow ? 15 : 19}px system-ui, sans-serif`;
    outlined(ctx, "The platform starts shrinking", W / 2, H * 0.22 + (narrow ? 28 : 38), "#ffffff", 4, W - 24);
    ctx.globalAlpha = 1;
  }
  if (play && fx.time - shrinkAt < 2.5) {
    ctx.font = `bold ${narrow ? 20 : 28}px system-ui, sans-serif`;
    ctx.globalAlpha = clamp(2.5 - (fx.time - shrinkAt), 0, 1);
    outlined(ctx, "The platform is shrinking!", W / 2, H * 0.3, "#ff9a7a", 6, W - 24);
    ctx.globalAlpha = 1;
  }

  // I am lava: what to do now.
  if (me && play && stateOf(me) !== ALIVE) {
    ctx.font = `bold ${narrow ? 15 : 18}px system-ui, sans-serif`;
    const line = narrow ? "You're lava! Touch players on the edge to pull them in" : "You're lava! Swim to players on the edge and touch them to pull them in. Their fall is your KO.";
    const by = str(dataOf(me).h, "");
    const y = narrow ? H * 0.62 : H - 40;
    const tw = Math.min(W - 16, ctx.measureText(line).width + 30);
    panel(ctx, W / 2 - tw / 2, y - 18, tw, by ? 56 : 36, 0.6);
    outlined(ctx, line, W / 2, y, "#ffb36b", 3, W - 30);
    if (by) {
      ctx.font = "14px system-ui, sans-serif";
      ctx.fillStyle = "rgba(255,230,210,0.85)";
      ctx.fillText(`knocked out by ${name(by)}`, W / 2, y + 22, W - 30);
    }
  }

  // Results: winner, crown, confetti, the top of the table.
  if (!play) {
    const wid = str(rd.winner, "");
    const t = fx.time - resultsAt;
    for (const c of confetti) {
      const a = fx.time - c.t0;
      const x = c.x + c.vx * a, y = c.y + c.vy * a + 40 * a * a;
      if (y > H + 20) continue;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(c.rot + c.vr * a);
      ctx.fillStyle = c.color;
      ctx.fillRect(-5, -3, 10, 6);
      ctx.restore();
    }
    const by = H * (narrow ? 0.27 : 0.2);
    const s = 1 + Math.max(0, 0.4 - t) * 1.5;
    if (wid) {
      drawCrown(ctx, W / 2, by - 34 * s, 2 * s);
      ctx.font = `bold ${Math.round((narrow ? 30 : 46) * s)}px system-ui, sans-serif`;
      outlined(ctx, `${name(wid)} wins!`, W / 2, by + 8, "#ffe14a", 7, W - 20);
      const wEnt = latest[wid];
      const how = wEnt && stateOf(wEnt) === ALIVE && alive.length === 1 ? "last one standing" : "most knockouts";
      ctx.font = `bold ${narrow ? 15 : 18}px system-ui, sans-serif`;
      outlined(ctx, `${how} · ${wEnt ? ko(wEnt) : 0} KOs`, W / 2, by + (narrow ? 38 : 48), "#ffffff", 4, W - 20);
    } else {
      ctx.font = `bold ${narrow ? 28 : 40}px system-ui, sans-serif`;
      outlined(ctx, "Nobody wins!", W / 2, by, "#ffe14a", 7);
    }
    // The table sits off-centre: the camera shows the winner (with its crown) in the middle.
    const rows = ranked.slice(0, narrow ? 3 : 5);
    const bw = Math.min(W - 24, narrow ? 300 : 280);
    const bx = narrow ? W / 2 - bw / 2 : W - bw - 16;
    const ty = narrow ? H * 0.6 : 84;
    panel(ctx, bx, ty, bw, 30 + rows.length * 24, 0.6);
    ctx.font = "bold 11px system-ui, sans-serif";
    ctx.fillStyle = "rgba(255,230,200,0.7)";
    ctx.textAlign = "right";
    ctx.fillText("KO", bx + bw - 14, ty + 14);
    ctx.font = "15px system-ui, sans-serif";
    rows.forEach((p, i) => {
      const y = ty + 36 + i * 24;
      ctx.textAlign = "left";
      ctx.fillStyle = playerColor(p.id);
      ctx.beginPath();
      ctx.arc(bx + 18, y, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = p.id === fx.me ? "#9be7ff" : "#ffffff";
      ctx.fillText(`${i + 1}. ${name(p.id)}`, bx + 32, y, bw - 80);
      ctx.textAlign = "right";
      ctx.fillStyle = "#ffe14a";
      ctx.fillText(String(ko(p)), bx + bw - 14, y);
    });
    ctx.textAlign = "center";
    ctx.font = "bold 14px system-ui, sans-serif";
    outlined(ctx, `next round in ${secs}…`, narrow ? W / 2 : bx + bw / 2, ty + 48 + rows.length * 24, "#fff0dc", 4);
  }
  ctx.restore();
}

export const assets = { scene, drawBackground, drawEntity, drawOverlay, onSnapshot, spectateTarget, nameStyle } satisfies GameAssets<Entity>;
