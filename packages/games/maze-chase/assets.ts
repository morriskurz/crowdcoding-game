// Look and feel of Runner Hunt: a night hedge maze. Gold seeds in the corridors, the RUNNER is a
// glowing gold star, HUNTERS are coloured rounded blocks with eyes. Scared hunters turn pale and
// shiver. All effect state here is client-only (fed by snapshots), never game state.
import { Trail, clamp, drawGlow, makeCanvas, pulse, type Fx, type GameAssets, type NameStyle, type Scene } from "@tcg/kit";
import type { Entity } from "@tcg/shared";
import { config } from "./config.js";
import { ARENA, DX, DY, POWER_UPS, ROUND_ID, bitGet, mazeOf, orbList, type Maze, type RoundData } from "./rules.js";

const C = config.cell;

export const scene: Scene = {
  width: ARENA.w,
  height: ARENA.h,
  background: "#050a10",
  zoom: 1.5,
};

type Ents = Record<string, Entity>;

const GOLD = "#ffd23f";
const GOLD_DEEP = "#ff9f1c";
const SCARED = "#e4defa";
const FLOOR = "#0a1520";
const HEDGE = "#1f6b52";
const HEDGE_TOP = "#46c495";
const HEDGE_DARK = "#08291f";
const SEED = "#ffe08a";

// --- client-only state -----------------------------------------------------------------------------------

let latest: Ents = {};
interface Popup { x: number; y: number; text: string; color: string; t0: number; life: number; size: number }
const popups: Popup[] = [];
interface FeedLine { text: string; color: string; t0: number }
const feed: FeedLine[] = [];
const trails = new Map<string, Trail>();
let roleFlash = 0; // fx.time when my role last changed
let roundStart = -10; // fx.time when the current round started (for the goal line)
let lastRunner: string | null = null; // spectate focus (sticky)
let lastCatch = { x: 0, y: 0, t: -10 }; // where and when the last catch happened (spectate lingers there)

function num(v: unknown, d: number): number {
  return typeof v === "number" && Number.isFinite(v) ? v : d;
}

function dataOf(e: Entity | undefined): Record<string, unknown> {
  return (e?.data as Record<string, unknown> | undefined) ?? {};
}

function roundOf(): RoundData | null {
  const r = latest[ROUND_ID];
  const d = dataOf(r) as unknown as RoundData;
  if (!r || typeof d.walls !== "string" || typeof d.pellets !== "string" || !Array.isArray(d.pen)) return null;
  return d;
}

function hashId(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  h ^= h >>> 13;
  h = Math.imul(h, 0x5bd1e995);
  h ^= h >>> 15;
  return h >>> 0;
}

/** Hunter colours: any hue except the runner's gold band. */
function hue(id: string): number {
  const h = hashId(id) % 290;
  return h < 30 ? h : h + 70; // skip 30..100 (gold / olive)
}

const hunterColor = (id: string) => `hsl(${hue(id)} 80% 62%)`;
const isRunner = (e: Entity | undefined) => dataOf(e).run === true;
const players = (): Entity[] => Object.values(latest).filter((e) => e.kind === "player");

function roundRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

// --- maze art (pre-rendered once per maze) ------------------------------------------------------------------

type AnyCanvas = ReturnType<typeof makeCanvas>;
let mazeArt: { key: string; canvas: AnyCanvas } | null = null;

function renderMaze(r: RoundData, m: Maze): AnyCanvas {
  const W = m.cols * C, H = m.rows * C;
  const cv = makeCanvas(W, H);
  const g = cv.getContext("2d") as CanvasRenderingContext2D;
  // Floor with a faint tile pattern.
  g.fillStyle = FLOOR;
  g.fillRect(0, 0, W, H);
  g.fillStyle = "rgba(120,180,255,0.035)";
  for (let y = 0; y < m.rows; y++) for (let x = 0; x < m.cols; x++) if ((x + y) % 2 === 0) g.fillRect(x * C, y * C, C, C);
  const wall = (x: number, y: number) => x < 0 || y < 0 || x >= m.cols || y >= m.rows || m.wall[y * m.cols + x] === 1;
  const inset = 5;
  // Hedge blocks: each wall cell is a rounded block that merges with its wall neighbours.
  const shape = (g2: CanvasRenderingContext2D, dy: number, grow: number) => {
    for (let y = 0; y < m.rows; y++) {
      for (let x = 0; x < m.cols; x++) {
        if (!wall(x, y)) continue;
        const x0 = x * C + (wall(x - 1, y) ? 0 : inset - grow);
        const x1 = (x + 1) * C - (wall(x + 1, y) ? 0 : inset - grow);
        const y0 = y * C + (wall(x, y - 1) ? 0 : inset - grow) + dy;
        const y1 = (y + 1) * C - (wall(x, y + 1) ? 0 : inset - grow) + dy;
        roundRectPath(g2, x0, y0, x1 - x0, y1 - y0, 6);
        g2.fill();
      }
    }
  };
  g.fillStyle = HEDGE_DARK;
  shape(g, 4, 0);
  g.fillStyle = HEDGE_TOP;
  shape(g, 0, 1);
  g.fillStyle = HEDGE;
  shape(g, 2, -1);
  // Leafy speckles.
  g.fillStyle = "rgba(140,255,200,0.12)";
  for (let y = 0; y < m.rows; y++) for (let x = 0; x < m.cols; x++) {
    if (!wall(x, y)) continue;
    const h = (x * 73856093) ^ (y * 19349663);
    for (let k = 0; k < 3; k++) {
      const px = x * C + 8 + (((h >> (k * 4)) & 15) / 15) * (C - 16);
      const py = y * C + 8 + (((h >> (k * 4 + 12)) & 15) / 15) * (C - 16);
      g.fillRect(px, py, 2, 2);
    }
  }
  // The pen: a dim purple room with a gate on top.
  const [px0, py0, px1, py1] = r.pen;
  g.fillStyle = "#1a1233";
  g.fillRect(px0 * C, py0 * C, (px1 - px0 + 1) * C, (py1 - py0 + 1) * C);
  g.strokeStyle = "rgba(200,160,255,0.25)";
  g.lineWidth = 1;
  for (let x = px0 * C; x < (px1 + 1) * C; x += 8) { g.beginPath(); g.moveTo(x, py0 * C); g.lineTo(x + 8, (py1 + 1) * C); g.stroke(); }
  g.font = "bold 13px system-ui, sans-serif";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillStyle = "rgba(220,200,255,0.55)";
  g.fillText("HUNTER PEN", ((px0 + px1 + 1) / 2) * C, ((py0 + py1 + 1) / 2) * C);
  const dx = (r.door % m.cols) * C, dy = Math.floor(r.door / m.cols) * C;
  g.fillStyle = "#c58cff";
  g.fillRect(dx + 2, dy + C - 6, C - 4, 4);
  return cv;
}

function mazeCanvas(r: RoundData, m: Maze): AnyCanvas {
  const key = `${r.cols}x${r.rows}:${r.walls}:${r.door}`;
  if (!mazeArt || mazeArt.key !== key) mazeArt = { key, canvas: renderMaze(r, m) };
  return mazeArt.canvas;
}

export function drawBackground(ctx: CanvasRenderingContext2D, fx: Fx): void {
  const r = roundOf();
  if (!r) return;
  const m = mazeOf(r);
  const W = m.cols * C, H = m.rows * C;
  // Camera: the maze is the world; show ~300 cells to a player, more to a spectator.
  // A little room above and below the maze, so the HUD never hides the top and bottom corridors.
  const top = 110 / fx.camera.zoom;
  fx.camera.bounds = { x: 0, y: -top, w: W, h: H + top + 40 / fx.camera.zoom };
  const cells = fx.me && latest[fx.me] ? 300 : 430;
  fx.camera.zoom = clamp(Math.sqrt((fx.camera.viewW * fx.camera.viewH) / (C * C * cells)), 0.45, 3);
  ctx.drawImage(mazeCanvas(r, m) as CanvasImageSource, 0, 0);

  // Pellets (only the visible ones).
  const hw = fx.camera.viewW / 2 / fx.camera.zoom + C, hh = fx.camera.viewH / 2 / fx.camera.zoom + C;
  const x0 = Math.max(0, Math.floor((fx.camera.x - hw) / C)), x1 = Math.min(m.cols - 1, Math.floor((fx.camera.x + hw) / C));
  const y0 = Math.max(0, Math.floor((fx.camera.y - hh) / C)), y1 = Math.min(m.rows - 1, Math.floor((fx.camera.y + hh) / C));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const c = y * m.cols + x;
      if (!bitGet(r.pellets, c)) continue;
      const cx = x * C + C / 2, cy = y * C + C / 2;
      const s = 3 + 0.6 * Math.sin(fx.time * 3 + x * 0.7 + y * 1.3);
      ctx.fillStyle = "rgba(255,200,80,0.18)";
      ctx.fillRect(cx - s - 2, cy - s - 2, (s + 2) * 2, (s + 2) * 2);
      ctx.fillStyle = SEED;
      ctx.beginPath();
      ctx.arc(cx, cy, s, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Tunnels: chevrons at the edge pointing out.
  for (let c = 0; c < m.piece.length; c++) {
    if (m.piece[c] < 0) continue;
    const x = c % m.cols, y = Math.floor(c / m.cols);
    const out = x === 0 ? -1 : 1;
    const cx = x * C + C / 2, cy = y * C + C / 2;
    ctx.strokeStyle = `rgba(120,220,255,${0.35 + 0.4 * pulse(fx.time, 1)})`;
    ctx.lineWidth = 3;
    for (let k = 0; k < 2; k++) {
      const ox = cx + out * (k * 7 - 2);
      ctx.beginPath();
      ctx.moveTo(ox - out * 4, cy - 7);
      ctx.lineTo(ox + out * 3, cy);
      ctx.lineTo(ox - out * 4, cy + 7);
      ctx.stroke();
    }
  }

  // Power-ups.
  for (const o of orbList(r)) {
    const x = (o.cell % m.cols) * C + C / 2, y = Math.floor(o.cell / m.cols) * C + C / 2;
    const color = POWER_UPS[o.type]?.color ?? "#5ef2ff";
    if (o.wait > 0) {
      // Growing back: a faint ring that fills up.
      const total = POWER_UPS[o.type]?.regrowTicks ?? config.orbRegrowTicks;
      ctx.strokeStyle = "rgba(94,242,255,0.18)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(x, y, 9, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = "rgba(94,242,255,0.5)";
      ctx.beginPath();
      ctx.arc(x, y, 9, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (1 - o.wait / total));
      ctx.stroke();
      continue;
    }
    const s = 1 + 0.15 * Math.sin(fx.time * 5);
    drawGlow(ctx, x, y, 30 * s, color, 0.7);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, 9 * s, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(x - 3, y - 3, 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.globalAlpha = 0.6;
    ctx.beginPath();
    ctx.arc(x, y, 14 + 4 * pulse(fx.time, 0.8), 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
}

// --- players -------------------------------------------------------------------------------------------------

function trailOf(id: string): Trail {
  let t = trails.get(id);
  if (!t) { t = new Trail(14, 3); trails.set(id, t); }
  return t;
}

function facing(e: Entity): [number, number] {
  const d = num(dataOf(e).dir, -1);
  return d >= 0 && d < 4 ? [DX[d], DY[d]] : [0, 0];
}

function drawStar(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, spin: number): void {
  ctx.beginPath();
  for (let k = 0; k < 8; k++) {
    const a = spin + (k * Math.PI) / 4;
    const rr = k % 2 === 0 ? r : r * 0.52;
    const px = x + Math.cos(a) * rr, py = y + Math.sin(a) * rr;
    if (k === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

function drawRunner(ctx: CanvasRenderingContext2D, e: Entity, fx: Fx): void {
  const d = dataOf(e);
  const safe = num(d.safe, 0);
  const boost = num(d.cd, 0) > config.dashCooldown - config.dashTicks;
  const t = trailOf(e.id);
  if (Math.abs(e.vx) + Math.abs(e.vy) > C * 2) t.clear();
  t.push(e.x, e.y);
  t.draw(ctx, { color: boost ? "#ffffff" : GOLD, width: boost ? 16 : 11, alpha: 0.55, additive: true });
  ctx.save();
  if (safe > 0) ctx.globalAlpha = Math.sin(fx.time * 26) > 0 ? 1 : 0.35;
  drawGlow(ctx, e.x, e.y, 46 + 6 * pulse(fx.time, 0.6), GOLD_DEEP, 0.75);
  // Squash along the heading when moving.
  const [fxd, fyd] = facing(e);
  const moving = Math.abs(e.vx) + Math.abs(e.vy) > 0;
  const sq = moving ? 0.1 * Math.sin(fx.time * 18) : 0;
  ctx.translate(e.x, e.y);
  ctx.scale(1 + (fxd ? sq : -sq), 1 + (fyd ? sq : -sq));
  const r = 14;
  ctx.fillStyle = GOLD_DEEP;
  drawStar(ctx, 0, 1.5, r, fx.time * 2);
  ctx.fill();
  ctx.fillStyle = GOLD;
  drawStar(ctx, 0, 0, r, fx.time * 2);
  ctx.fill();
  ctx.fillStyle = "#fffbe6";
  ctx.beginPath();
  ctx.arc(0, 0, 6, 0, Math.PI * 2);
  ctx.fill();
  // Eyes look where it runs.
  ctx.fillStyle = "#3a2200";
  for (const ex of [-2.6, 2.6]) {
    ctx.beginPath();
    ctx.arc(ex + fxd * 2, -1 + fyd * 2, 1.6, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
  if (safe > 0) {
    ctx.strokeStyle = "rgba(255,255,255,0.8)";
    ctx.lineWidth = 2;
    ctx.setLineDash([5, 4]);
    ctx.lineDashOffset = -fx.time * 30;
    ctx.beginPath();
    ctx.arc(e.x, e.y, 21, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }
}

function drawHunter(ctx: CanvasRenderingContext2D, e: Entity, fx: Fx): void {
  const d = dataOf(e);
  const out = num(d.out, 0);
  const fear = num(d.fear, 0);
  const sprint = num(d.cd, 0) > config.sprintCooldown - config.sprintTicks && num(d.fear, 0) <= 0;
  const color = hunterColor(e.id);
  const scared = fear > 0 && (fear > 30 || Math.sin(fx.time * 20) > 0);
  const body = scared ? SCARED : color;
  ctx.save();
  if (out > 0) {
    // Eaten: a ghostly outline in the pen with a countdown ring.
    ctx.globalAlpha = 0.45;
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    roundRectPath(ctx, e.x - 10, e.y - 10, 20, 20, 6);
    ctx.stroke();
    ctx.globalAlpha = 0.9;
    ctx.strokeStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(e.x, e.y, 14, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (out / config.eatenTicks));
    ctx.stroke();
    ctx.restore();
    return;
  }
  if (sprint) {
    const t = trailOf(e.id);
    t.push(e.x, e.y);
    t.draw(ctx, { color, width: 12, alpha: 0.5, additive: true });
  } else trails.get(e.id)?.clear();
  const [fxd, fyd] = facing(e);
  const moving = Math.abs(e.vx) + Math.abs(e.vy) > 0;
  const bob = moving ? Math.abs(Math.sin(fx.time * 14 + hashId(e.id))) * 2 : 0;
  const shake = fear > 0 ? Math.sin(fx.time * 60 + e.x) * 1.5 : 0;
  const x = e.x + shake, y = e.y - bob;
  const s = 12;
  drawGlow(ctx, x, y, 26, scared ? "#b9a8ff" : color, 0.3);
  // Shadow, body, visor.
  ctx.fillStyle = "rgba(0,0,0,0.35)";
  ctx.beginPath();
  ctx.ellipse(e.x, e.y + s - 1, s * 0.85, 3.5, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = body;
  roundRectPath(ctx, x - s, y - s, s * 2, s * 2, 7);
  ctx.fill();
  ctx.fillStyle = "rgba(255,255,255,0.25)";
  roundRectPath(ctx, x - s + 3, y - s + 2, s * 2 - 6, 5, 3);
  ctx.fill();
  // Little antennae: the hunter's "ears".
  ctx.strokeStyle = body;
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(x - 6, y - s);
  ctx.lineTo(x - 8, y - s - 5);
  ctx.moveTo(x + 6, y - s);
  ctx.lineTo(x + 8, y - s - 5);
  ctx.stroke();
  if (fear > 0) {
    // Scared face: wide eyes and a wobbly mouth.
    ctx.fillStyle = "#3b2d6b";
    for (const ex of [-4.5, 4.5]) { ctx.beginPath(); ctx.arc(x + ex, y - 3, 2.2, 0, Math.PI * 2); ctx.fill(); }
    ctx.strokeStyle = "#3b2d6b";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (let k = 0; k <= 6; k++) { const px = x - 6 + k * 2, py = y + 5 + (k % 2 ? -1.5 : 1.5); if (k === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py); }
    ctx.stroke();
  } else {
    // Determined eyes looking where it goes.
    ctx.fillStyle = "#ffffff";
    for (const ex of [-4.5, 4.5]) { ctx.beginPath(); ctx.ellipse(x + ex + fxd * 1.5, y - 2 + fyd * 1.5, 3.6, 4, 0, 0, Math.PI * 2); ctx.fill(); }
    ctx.fillStyle = "#0b0e14";
    for (const ex of [-4.5, 4.5]) { ctx.beginPath(); ctx.arc(x + ex + fxd * 3, y - 2 + fyd * 3, 1.9, 0, Math.PI * 2); ctx.fill(); }
    // Brows.
    ctx.strokeStyle = "rgba(0,0,0,0.55)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x - 8, y - 8); ctx.lineTo(x - 2, y - 6.5);
    ctx.moveTo(x + 8, y - 8); ctx.lineTo(x + 2, y - 6.5);
    ctx.stroke();
  }
  ctx.restore();
}

function drawCooldownRing(ctx: CanvasRenderingContext2D, e: Entity): void {
  const d = dataOf(e);
  const run = d.run === true;
  const total = run ? config.dashCooldown : config.sprintCooldown;
  const cd = num(d.cd, 0);
  if (cd <= 0) return;
  ctx.strokeStyle = "rgba(255,255,255,0.65)";
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.arc(e.x, e.y, run ? 25 : 19, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (1 - cd / total));
  ctx.stroke();
}

export function drawEntity(ctx: CanvasRenderingContext2D, e: Entity, fx: Fx): void {
  if (e.kind !== "player") return;
  if (isRunner(e)) drawRunner(ctx, e, fx);
  else drawHunter(ctx, e, fx);
  const r = roundOf();
  if (r?.phase === "results" && r.winner === e.id) {
    drawGlow(ctx, e.x, e.y - 30, 30, GOLD, 0.6);
    crown(ctx, e.x, e.y - 30 + Math.sin(fx.time * 4) * 2, 11);
  }
  if (e.id === fx.me) {
    // You: a white ring and your action cooldown around you.
    ctx.strokeStyle = "rgba(255,255,255,0.9)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(e.x, e.y + 17, 5, 0, Math.PI * 2);
    ctx.stroke();
    drawCooldownRing(ctx, e);
  }
}

export function nameStyle(e: Entity, _name: string, fx: Fx): NameStyle {
  const d = dataOf(e);
  if (d.run === true) return { color: GOLD, size: 14, dy: -8, alpha: 1 };
  const out = num(d.out, 0) > 0;
  return { color: e.id === fx.me ? "#ffffff" : hunterColor(e.id), size: 11, dy: -4, alpha: out ? 0.35 : 0.85 };
}

// --- snapshot effects ------------------------------------------------------------------------------------------

function popup(x: number, y: number, text: string, color: string, fx: Fx, size = 18, life = 1.3): void {
  popups.push({ x, y, text, color, t0: fx.time, life, size });
  if (popups.length > 40) popups.shift();
}

function say(text: string, color: string, fx: Fx): void {
  feed.push({ text, color, t0: fx.time });
  if (feed.length > 5) feed.shift();
}

function closeness(next: Readonly<Ents>, x: number, y: number, fx: Fx): number {
  const me = fx.me ? next[fx.me] : undefined;
  if (!me) return 0.6;
  return clamp(1 - Math.hypot(me.x - x, me.y - y) / 600, 0.15, 1);
}

export function onSnapshot(prev: Readonly<Ents> | null, next: Readonly<Ents>, fx: Fx): void {
  latest = next as Ents;
  const name = (id: string) => fx.names?.[id] ?? "someone";
  const pr = dataOf(prev?.[ROUND_ID]) as unknown as RoundData;
  const nr = dataOf(next[ROUND_ID]) as unknown as RoundData;
  if (!prev) { roundStart = fx.time; return; }
  if (pr.phase !== "results" && nr.phase === "results") {
    const wEnt = next[nr.winner];
    if (wEnt) fx.particles.emit({ x: wEnt.x, y: wEnt.y, count: 90, color: GOLD, speed: 260, life: 1.4, size: 3, drag: 2 });
    fx.sfx.play(nr.winner && nr.winner === fx.me ? "win" : "powerup");
  }
  if (pr.round !== nr.round) { popups.length = 0; feed.length = 0; trails.clear(); roundStart = fx.time; }
  const sameRound = pr.round === nr.round && typeof pr.pellets === "string" && typeof nr.pellets === "string" && pr.cols === nr.cols;

  // Seeds eaten: sparkle where they were.
  if (sameRound && pr.pellets !== nr.pellets) {
    for (let k = 0; k < nr.pellets.length; k++) {
      if (pr.pellets.charCodeAt(k) === nr.pellets.charCodeAt(k)) continue;
      for (let b = 0; b < 6; b++) {
        const c = k * 6 + b;
        if (!bitGet(pr.pellets, c) || bitGet(nr.pellets, c)) continue;
        const x = (c % nr.cols) * C + C / 2, y = Math.floor(c / nr.cols) * C + C / 2;
        fx.particles.emit({ x, y, count: 5, color: SEED, speed: 70, life: 0.35, size: 2, drag: 4 });
        const mine = fx.me ? next[fx.me] : undefined;
        if (mine && isRunner(mine) && Math.abs(mine.x - x) + Math.abs(mine.y - y) < C * 2) fx.sfx.play("blip", { volume: 0.25, pitch: 1.4 + 0.1 * (c % 5) });
      }
    }
  }
  // Power-ups taken.
  if (sameRound && Array.isArray(pr.orbs) && Array.isArray(nr.orbs)) {
    for (let k = 2; k < nr.orbs.length; k += 3) {
      if (!(num(pr.orbs[k], 0) <= 0 && num(nr.orbs[k], 0) > 0)) continue;
      const c = nr.orbs[k - 2];
      const x = (c % nr.cols) * C + C / 2, y = Math.floor(c / nr.cols) * C + C / 2;
      fx.particles.emit({ x, y, count: 60, color: "#5ef2ff", speed: 320, life: 0.8, size: 4, drag: 2 });
      fx.sfx.play("powerup", { volume: 0.4 + 0.6 * closeness(next, x, y, fx) });
      fx.camera.shake(8, 0.4);
      let taker = "";
      for (const p of Object.values(next)) if (isRunner(p) && Math.abs(p.x - x) + Math.abs(p.y - y) < C * 2) taker = p.id;
      say(`${taker ? name(taker) : "The runner"} took a power orb: hunters flee!`, "#5ef2ff", fx);
      popup(x, y - 20, "HUNTERS SCARED!", "#5ef2ff", fx, 20, 1.6);
    }
  }

  for (const p of Object.values(next)) {
    if (p.kind !== "player") continue;
    const q = prev[p.id];
    if (!q) continue;
    const a = dataOf(q), b = dataOf(p);
    const mine = p.id === fx.me;
    // A catch: this hunter became the runner.
    if (num(b.got, 0) > num(a.got, 0)) {
      let victim = "";
      for (const o of Object.values(next)) {
        if (o.kind === "player" && o.id !== p.id && isRunner(prev[o.id]) && !isRunner(o)) victim = o.id;
      }
      const vx = victim && prev[victim] ? prev[victim].x : q.x, vy = victim && prev[victim] ? prev[victim].y : q.y;
      fx.particles.emit({ x: vx, y: vy, count: 70, color: GOLD, speed: 300, life: 0.9, size: 4, drag: 2.5 });
      fx.particles.emit({ x: vx, y: vy, count: 30, color: hunterColor(p.id), speed: 200, life: 0.7, size: 3, drag: 2 });
      fx.particles.emit({ x: p.x, y: p.y, count: 40, color: "#ffffff", speed: 160, life: 0.6, size: 3, drag: 3 });
      const vol = closeness(next, vx, vy, fx);
      fx.sfx.play("hit", { volume: 0.5 + 0.5 * vol });
      fx.camera.shake(6 + 8 * vol, 0.45);
      popup(vx, vy - 24, "CAUGHT!", "#ff6b8b", fx, 24, 1.5);
      lastCatch = { x: vx, y: vy, t: fx.time };
      say(`${name(p.id)} caught ${victim ? name(victim) : "the runner"}`, GOLD, fx);
    }
    if (mine && (a.run === true) !== (b.run === true)) {
      roleFlash = fx.time;
      fx.sfx.play(b.run === true ? "win" : "lose", { volume: 0.8 });
    }
    // Eaten by a runner.
    if (num(b.out, 0) > 0 && num(a.out, 0) <= 0) {
      fx.particles.emit({ x: q.x, y: q.y, count: 40, color: SCARED, speed: 220, life: 0.7, size: 3, drag: 2.5 });
      fx.sfx.play("coin", { volume: 0.4 + 0.6 * closeness(next, q.x, q.y, fx) });
      let eater = "";
      for (const o of Object.values(next)) if (isRunner(o) && Math.abs(o.x - q.x) + Math.abs(o.y - q.y) < C * 2) eater = o.id;
      popup(q.x, q.y - 16, "+10", GOLD, fx, 22);
      if (eater) say(`${name(eater)} ate ${name(p.id)} +10`, "#ffe08a", fx);
      if (mine) fx.camera.shake(8, 0.3);
    }
    // Dash / sprint start.
    if (num(b.cd, 0) > num(a.cd, 0)) {
      fx.particles.emit({ x: p.x, y: p.y, count: 14, color: isRunner(p) ? "#ffffff" : hunterColor(p.id), speed: 140, life: 0.35, size: 2.5, drag: 3 });
      if (mine) fx.sfx.play("whoosh", { volume: 0.7 });
    }
    // Tunnel jumps.
    if (Math.abs(p.x - q.x) > C * 4 && num(b.out, 0) <= 0 && num(b.got, 0) === num(a.got, 0) && (a.run === true) === (b.run === true)) {
      fx.particles.emit({ x: p.x, y: p.y, count: 16, color: "#78dcff", speed: 120, life: 0.4, size: 2.5, drag: 3 });
      if (mine) fx.sfx.play("whoosh", { volume: 0.5, pitch: 1.4 });
    }
  }
}

// --- spectator camera ------------------------------------------------------------------------------------

/** Follow the runner (with several: the one with the most hunters close by); the winner during results. */
export function spectateTarget(list: readonly Entity[], _names: Readonly<Record<string, string>>, fx: Fx): { x: number; y: number; focus?: string } | null {
  const r = roundOf();
  const ps = list.filter((e) => e.kind === "player");
  // A catch just happened: stay on the spot for a moment, then fly to the new runner.
  if (fx.time - lastCatch.t < 1.3 && r?.phase === "play") return { x: lastCatch.x, y: lastCatch.y };
  if (r?.phase === "results") {
    const w = ps.find((p) => p.id === r.winner);
    if (w) return { x: w.x, y: w.y, focus: w.id };
  }
  const runners = ps.filter((p) => isRunner(p));
  if (!runners.length) return null;
  const heat = (p: Entity) => ps.filter((h) => !isRunner(h) && Math.abs(h.x - p.x) + Math.abs(h.y - p.y) < C * 7).length;
  let best = runners.find((p) => p.id === lastRunner) ?? runners[0];
  for (const p of runners) if (heat(p) > heat(best) + 1) best = p;
  lastRunner = best.id;
  // Frame the runner and pull a little toward the nearest hunters, so the chase is in shot.
  let sx = 0, sy = 0, n = 0;
  for (const h of ps) if (!isRunner(h) && Math.abs(h.x - best.x) + Math.abs(h.y - best.y) < C * 6) { sx += h.x; sy += h.y; n++; }
  const k = n ? 0.25 : 0;
  return { x: best.x * (1 - k) + (n ? sx / n : 0) * k, y: best.y * (1 - k) + (n ? sy / n : 0) * k, focus: best.id };
}

// --- HUD (CSS px) ----------------------------------------------------------------------------------------------

function panel(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, alpha = 0.62): void {
  ctx.fillStyle = `rgba(4,8,14,${alpha})`;
  roundRectPath(ctx, x, y, w, h, 9);
  ctx.fill();
}

function crown(ctx: CanvasRenderingContext2D, x: number, y: number, s: number): void {
  ctx.fillStyle = GOLD;
  ctx.strokeStyle = "#8a5a00";
  ctx.lineWidth = Math.max(1, s / 8);
  ctx.beginPath();
  ctx.moveTo(x - s, y + s * 0.5);
  ctx.lineTo(x - s, y - s * 0.4);
  ctx.lineTo(x - s * 0.5, y + s * 0.05);
  ctx.lineTo(x, y - s * 0.7);
  ctx.lineTo(x + s * 0.5, y + s * 0.05);
  ctx.lineTo(x + s, y - s * 0.4);
  ctx.lineTo(x + s, y + s * 0.5);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
}

function outlined(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, color: string, maxW?: number): void {
  ctx.lineJoin = "round";
  ctx.lineWidth = 5;
  ctx.strokeStyle = "rgba(0,0,0,0.85)";
  ctx.strokeText(text, x, y, maxW);
  ctx.fillStyle = color;
  ctx.fillText(text, x, y, maxW);
}

export function drawOverlay(ctx: CanvasRenderingContext2D, fx: Fx): void {
  const W = fx.camera.viewW, H = fx.camera.viewH;
  const r = roundOf();
  if (!r) return;
  const ps = players();
  const name = (id: string) => fx.names?.[id] ?? "player";
  const pts = (e: Entity) => num(dataOf(e).pts, 0);
  const ranked = [...ps].sort((a, b) => pts(b) - pts(a) || (a.id < b.id ? -1 : 1));
  const me = fx.me ? latest[fx.me] : undefined;
  const narrow = W < 700;
  const play = r.phase !== "results";
  const secs = Math.max(0, Math.ceil(num(r.ticksLeft, 0) / config.tickHz));
  ctx.save();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  // World popups.
  for (let i = popups.length - 1; i >= 0; i--) {
    const p = popups[i];
    const age = fx.time - p.t0;
    if (age > p.life) { popups.splice(i, 1); continue; }
    const s = fx.camera.worldToScreen(p.x, p.y);
    ctx.globalAlpha = clamp(1.4 - age / p.life, 0, 1);
    ctx.font = `900 ${p.size}px system-ui, sans-serif`;
    const tw = ctx.measureText(p.text).width / 2 + 6;
    outlined(ctx, p.text, clamp(s.x, tw, W - tw), s.y - age * 30, p.color);
  }
  ctx.globalAlpha = 1;

  // Off-screen runners: an arrow at the screen edge.
  if (play) {
    for (const p of ps) {
      if (!isRunner(p) || p.id === fx.me) continue;
      const s = fx.camera.worldToScreen(p.x, p.y);
      const m = 30;
      if (s.x > m && s.x < W - m && s.y > m && s.y < H - m) continue;
      const cx = W / 2, cy = H / 2;
      const dx = s.x - cx, dy = s.y - cy;
      const k = Math.min((W / 2 - m) / Math.max(1, Math.abs(dx)), (H / 2 - m - 40) / Math.max(1, Math.abs(dy)));
      const ax = cx + dx * k, ay = cy + dy * k;
      const ang = Math.atan2(dy, dx);
      ctx.save();
      ctx.translate(ax, ay);
      ctx.rotate(ang);
      ctx.fillStyle = GOLD;
      ctx.strokeStyle = "rgba(0,0,0,0.7)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(14, 0);
      ctx.lineTo(-8, -10);
      ctx.lineTo(-4, 0);
      ctx.lineTo(-8, 10);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
      ctx.font = "bold 12px system-ui, sans-serif";
      outlined(ctx, `RUNNER ${name(p.id)}`, clamp(ax - Math.cos(ang) * 26, 50, W - 50), clamp(ay - Math.sin(ang) * 22, 20, H - 20), GOLD);
    }
  }

  // Timer.
  const ty = narrow ? 50 : 10;
  const timer = play ? `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}` : "RESULTS";
  panel(ctx, W / 2 - 62, ty, 124, 40);
  ctx.font = "bold 26px system-ui, sans-serif";
  ctx.fillStyle = play && secs <= 10 ? "#ff8a8a" : "#ffffff";
  ctx.fillText(timer, W / 2, ty + 21);

  // Role banner (what to do), right under the timer.
  if (play) {
    let line1 = "", line2 = "", color = "#ffffff";
    if (me && isRunner(me)) { line1 = "YOU ARE THE RUNNER"; line2 = "eat seeds, don't get caught"; color = GOLD; }
    else if (me && num(dataOf(me).fear, 0) > 0) { line1 = "RUN! THE RUNNER CAN EAT YOU"; line2 = `scared for ${Math.ceil(num(dataOf(me).fear, 0) / config.tickHz)} s`; color = SCARED; }
    else if (me && num(dataOf(me).out, 0) > 0) { line1 = "EATEN!"; line2 = "back in a moment"; color = "#c58cff"; }
    else if (me) { line1 = "HUNT THE RUNNER"; line2 = "catch it to become it"; color = hunterColor(me.id); }
    else { line1 = "CATCH THE RUNNER TO BECOME IT"; line2 = "only the runner scores"; color = GOLD; }
    const flash = fx.time - roleFlash < 2.5 ? 1 + 0.25 * Math.max(0, 1 - (fx.time - roleFlash) / 0.5) : 1;
    const size = Math.round((narrow ? 17 : 21) * flash);
    ctx.font = `900 ${size}px system-ui, sans-serif`;
    const bw = Math.min(W - 16, Math.max(ctx.measureText(line1).width, 200) + 40);
    const by = ty + (narrow ? 42 : 46);
    panel(ctx, W / 2 - bw / 2, by, bw, size + 26, 0.55);
    outlined(ctx, line1, W / 2, by + size / 2 + 5, color, bw - 16);
    ctx.font = `${narrow ? 12 : 14}px system-ui, sans-serif`;
    ctx.fillStyle = "rgba(255,255,255,0.85)";
    ctx.fillText(line2, W / 2, by + size + 15, bw - 16);
  }

  // Goal line at round start (big, centre).
  if (play && fx.time - roundStart < 4.5 && num(r.ticksLeft, 0) > (config.roundSeconds - 6) * config.tickHz) {
    const a = clamp(4.5 - (fx.time - roundStart), 0, 1);
    ctx.globalAlpha = a;
    ctx.font = `900 ${narrow ? 18 : 28}px system-ui, sans-serif`;
    outlined(ctx, "Only the RUNNER scores. Catch it to become it!", W / 2, H * 0.62, "#ffffff", W - 20);
    ctx.globalAlpha = 1;
  }

  // Scared hunters notice.
  const fearLeft = Math.max(0, ...ps.map((p) => num(dataOf(p).fear, 0)));
  if (play && fearLeft > 0 && !(me && num(dataOf(me).fear, 0) > 0)) {
    ctx.font = `bold ${narrow ? 14 : 17}px system-ui, sans-serif`;
    const t = `HUNTERS SCARED ${Math.ceil(fearLeft / config.tickHz)} s: the runner can eat them (+10)`;
    outlined(ctx, t, W / 2, H - (narrow ? 175 : 70), "#5ef2ff", W - 20);
  }

  // Top 3 (top left, under the host's status line).
  const top = ranked.slice(0, 3);
  if (play && top.length) {
    ctx.textAlign = "left";
    // Compact on phones so it hides as little of the maze as possible.
    const rh = narrow ? 17 : 22, fs = narrow ? 12 : 14, hh = narrow ? 24 : 32;
    const bx = 8, by = narrow ? ty + 98 : 30;
    const bw = narrow ? Math.min(150, W * 0.4) : 230;
    panel(ctx, bx, by, bw, hh - 4 + top.length * rh + (me ? rh + 6 : 0), narrow ? 0.42 : 0.62);
    ctx.fillStyle = "rgba(255,255,255,0.6)";
    ctx.font = `bold ${narrow ? 9 : 11}px system-ui, sans-serif`;
    ctx.fillText("TOP POINTS", bx + 10, by + (narrow ? 10 : 13));
    ctx.font = `${fs}px system-ui, sans-serif`;
    top.forEach((p, i) => {
      const y = by + hh + i * rh;
      if (i === 0 && pts(p) > 0) crown(ctx, bx + 15, y, narrow ? 5 : 7);
      else { ctx.fillStyle = "rgba(255,255,255,0.6)"; ctx.fillText(`${i + 1}`, bx + 12, y); }
      ctx.fillStyle = isRunner(p) ? GOLD : p.id === fx.me ? "#ffffff" : hunterColor(p.id);
      ctx.textAlign = "left";
      ctx.fillText(`${name(p.id)}${isRunner(p) ? " ★" : ""}`, bx + 28, y, bw - 70);
      ctx.textAlign = "right";
      ctx.fillStyle = "#ffe08a";
      ctx.fillText(String(pts(p)), bx + bw - 10, y);
      ctx.textAlign = "left";
    });
    if (me) {
      const y = by + hh + top.length * rh + 3;
      ctx.fillStyle = "rgba(255,255,255,0.15)";
      ctx.fillRect(bx + 8, y - rh / 2 - 1, bw - 16, 1);
      const rank = ranked.findIndex((p) => p.id === me.id) + 1;
      ctx.fillStyle = "#ffffff";
      ctx.font = `bold ${fs}px system-ui, sans-serif`;
      ctx.fillText(`You #${rank}`, bx + 10, y + 2, bw - 60);
      ctx.textAlign = "right";
      ctx.fillStyle = "#ffe08a";
      ctx.fillText(String(pts(me)), bx + bw - 10, y + 2);
    }
    ctx.textAlign = "center";
  }

  // Event feed (right side, under the play/watch button).
  if (play && feed.length) {
    ctx.textAlign = "right";
    ctx.font = `${narrow ? 12 : 14}px system-ui, sans-serif`;
    let y = narrow ? ty + 108 : 64;
    const fx0 = W - 10;
    for (const f of feed.slice(narrow ? -2 : -4)) {
      const age = fx.time - f.t0;
      if (age > 8) continue;
      ctx.globalAlpha = clamp(8 - age, 0, 1);
      const maxW = narrow ? W * 0.46 : W * 0.4;
      const tw = Math.min(maxW, ctx.measureText(f.text).width);
      panel(ctx, fx0 - tw - 12, y - 11, tw + 16, 22, 0.5);
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, fx0 - 2, y + 1, maxW);
      y += 26;
    }
    ctx.globalAlpha = 1;
    ctx.textAlign = "center";
  }

  // Action cooldown (bottom centre).
  if (play && me && num(dataOf(me).out, 0) <= 0) {
    const run = isRunner(me);
    const total = run ? config.dashCooldown : config.sprintCooldown;
    const cd = num(dataOf(me).cd, 0);
    const label = run ? "DASH" : "SPRINT";
    const bw = narrow ? 120 : 150, bh = 26, bx = W / 2 - bw / 2, by = H - (narrow ? 52 : 44);
    panel(ctx, bx, by, bw, bh, 0.6);
    ctx.fillStyle = run ? "rgba(255,210,63,0.85)" : "rgba(120,220,255,0.8)";
    roundRectPath(ctx, bx + 3, by + 3, (bw - 6) * (1 - cd / total), bh - 6, 6);
    ctx.fill();
    ctx.font = "bold 13px system-ui, sans-serif";
    ctx.fillStyle = cd > 0 ? "#ffffff" : "#0b0e14";
    ctx.fillText(cd > 0 ? `${label} ${Math.ceil(cd / config.tickHz)} s` : `${label} READY${narrow ? "" : " (SPACE)"}`, W / 2, by + bh / 2 + 1);
  }

  // Results: the winner, big, with a crown.
  if (!play) {
    const wid = r.winner;
    const title = wid ? `${name(wid)} wins with ${r.best}!` : "Nobody scored this round";
    ctx.fillStyle = "rgba(0,0,0,0.45)";
    ctx.fillRect(0, 0, W, H);
    const s = narrow ? 26 : 44;
    if (wid) crown(ctx, W / 2, H * 0.3 - s * 0.4 + pulse(fx.time, 1.2) * 4, s * 0.9);
    ctx.font = `900 ${s}px system-ui, sans-serif`;
    outlined(ctx, title, W / 2, H * 0.3 + s, GOLD, W - 20);
    const rows = ranked.slice(0, 5);
    ctx.font = `${narrow ? 15 : 18}px system-ui, sans-serif`;
    const bw = Math.min(W - 24, 380);
    const by = H * 0.3 + s * 2;
    panel(ctx, W / 2 - bw / 2, by, bw, rows.length * 28 + 44, 0.7);
    ctx.font = "bold 11px system-ui, sans-serif";
    ctx.fillStyle = "rgba(255,255,255,0.6)";
    ctx.textAlign = "right";
    ctx.fillText("POINTS", W / 2 + bw / 2 - 70, by + 16);
    ctx.fillText("CATCHES", W / 2 + bw / 2 - 12, by + 16);
    rows.forEach((p, i) => {
      const y = by + 40 + i * 28;
      ctx.font = `${narrow ? 15 : 17}px system-ui, sans-serif`;
      ctx.textAlign = "left";
      ctx.fillStyle = p.id === fx.me ? "#ffffff" : hunterColor(p.id);
      ctx.fillText(`${i + 1}. ${name(p.id)}`, W / 2 - bw / 2 + 14, y, bw - 170);
      ctx.textAlign = "right";
      ctx.fillStyle = "#ffe08a";
      ctx.fillText(String(pts(p)), W / 2 + bw / 2 - 70, y);
      ctx.fillStyle = "rgba(255,255,255,0.75)";
      ctx.fillText(String(num(dataOf(p).got, 0)), W / 2 + bw / 2 - 12, y);
    });
    ctx.textAlign = "center";
    ctx.font = "14px system-ui, sans-serif";
    ctx.fillStyle = "rgba(255,255,255,0.75)";
    ctx.fillText(`New maze in ${secs}…`, W / 2, by + rows.length * 28 + 62);
  }
  ctx.restore();
}

export const assets = { scene, drawBackground, drawEntity, drawOverlay, onSnapshot, spectateTarget, nameStyle } satisfies GameAssets<Entity>;
