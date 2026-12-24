// The shared look of every game's HUD, so all games feel like one channel (brand guide: dark, precise
// stage; Geist; the chaos happens in the game). Screen-space helpers for drawOverlay, plus the crown and
// the color slots games use in the world.
//   panel(ctx, x, y, w, h); label(ctx, "TOP SCORES", x, y);
//   hudTimer(ctx, W / 2, 8, "1:23", "Round 3 · 10 players", { urgent });
//   hudBoard(ctx, 8, 44, 200, "SCORE", rows);
import { drawGlow } from "./glow.js";

type Ctx = CanvasRenderingContext2D;

/** Font stack of all canvas text. The client bundles Geist; the rest is the fallback. */
export const FONT = "Geist, system-ui, sans-serif";
/** `font(16)`, `font(16, 700)`: a ctx.font value in the shared stack. */
export const font = (size: number, weight = 500): string => `${weight} ${size}px ${FONT}`;

/** Shared HUD colors (the stream overlay's tokens). */
export const HUD = {
  bg: "13,14,18",
  text: "#f4f5f7",
  dim: "#a4a9b6",
  accent: "#8b8cff",
  gold: "#ffd23f",
  danger: "#ff6b6b",
  ok: "#7dffb0",
} as const;

/** Phone portrait layout. The vertical stream canvas shows the game at 688x387: small, but not a phone. */
export const isNarrow = (viewW: number, viewH: number): boolean => viewW < 700 && viewH > viewW;

/** Rounded rectangle path (no fill). Works without ctx.roundRect (Safari < 16). */
export function roundRect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number): void {
  const k = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + k, y);
  ctx.arcTo(x + w, y, x + w, y + h, k);
  ctx.arcTo(x + w, y + h, x, y + h, k);
  ctx.arcTo(x, y + h, x, y, k);
  ctx.arcTo(x, y, x + w, y, k);
  ctx.closePath();
}

/** HUD panel: near-black, a hairline border. `accent` colors the border. */
export function panel(ctx: Ctx, x: number, y: number, w: number, h: number, alpha = 0.78, accent?: string): void {
  roundRect(ctx, x + 0.5, y + 0.5, w - 1, h - 1, 10);
  ctx.fillStyle = `rgba(${HUD.bg},${alpha})`;
  ctx.fill();
  ctx.lineWidth = accent ? 1.5 : 1;
  ctx.strokeStyle = accent ?? "rgba(255,255,255,0.12)";
  ctx.stroke();
}

/** Text with a dark outline: readable on any ground. Uses the current ctx.font and alignment. */
export function outlined(ctx: Ctx, text: string, x: number, y: number, color: string, width = 5, maxW?: number): void {
  ctx.lineJoin = "round";
  ctx.lineWidth = width;
  ctx.strokeStyle = "rgba(8,9,13,0.9)";
  ctx.strokeText(text, x, y, maxW);
  ctx.fillStyle = color;
  ctx.fillText(text, x, y, maxW);
}

/** The one crown of the channel: center (x, y) is the middle of its base, `s` its half width. */
export function drawCrown(ctx: Ctx, x: number, y: number, s: number, glow = 0.5): void {
  if (glow > 0) drawGlow(ctx, x, y - s * 0.5, s * 2.1, "#ffb300", glow);
  const path = () => {
    ctx.beginPath();
    ctx.moveTo(x - s * 0.86, y);
    ctx.lineTo(x - s, y - s * 0.92);
    ctx.lineTo(x - s * 0.44, y - s * 0.46);
    ctx.lineTo(x, y - s * 1.24);
    ctx.lineTo(x + s * 0.44, y - s * 0.46);
    ctx.lineTo(x + s, y - s * 0.92);
    ctx.lineTo(x + s * 0.86, y);
    ctx.closePath();
  };
  ctx.lineJoin = "round";
  path();
  ctx.strokeStyle = "#5a3500";
  ctx.lineWidth = Math.max(1.5, s * 0.3);
  ctx.stroke();
  ctx.fillStyle = "#ffcf33";
  ctx.fill();
  // Shaded band at the base, a light edge on the left points.
  ctx.fillStyle = "#f09a12";
  ctx.beginPath();
  ctx.moveTo(x - s * 0.86, y);
  ctx.lineTo(x - s * 0.9, y - s * 0.26);
  ctx.lineTo(x + s * 0.9, y - s * 0.26);
  ctx.lineTo(x + s * 0.86, y);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = "#fff3b8";
  for (const [px, py] of [[-1, -0.92], [0, -1.24], [1, -0.92]]) {
    ctx.beginPath();
    ctx.arc(x + px * s, y + py * s, s * 0.15, 0, Math.PI * 2);
    ctx.fill();
  }
}

export interface TimerOpts { urgent?: boolean; accent?: string; subColor?: string }

/** Timer panel, top-centered at (cx, y). Returns its height, so the caller can stack below it. */
export function hudTimer(ctx: Ctx, cx: number, y: number, time: string, sub: string, o: TimerOpts = {}): number {
  ctx.save();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = font(13, 600);
  const w = Math.max(116, ctx.measureText(sub).width + 28);
  const h = sub ? 54 : 38;
  panel(ctx, cx - w / 2, y, w, h, 0.82, o.accent);
  ctx.font = font(27, 800);
  ctx.fillStyle = o.urgent ? HUD.danger : HUD.text;
  ctx.fillText(time, cx, y + 20);
  if (sub) {
    ctx.font = font(13, 600);
    ctx.fillStyle = o.subColor ?? HUD.dim;
    ctx.fillText(sub, cx, y + 41);
  }
  ctx.restore();
  return h;
}

export interface BoardRow {
  name: string;
  value: string;
  // Marker color; `icon` draws its own marker instead, centered at (x, y) with half size s.
  color: string;
  icon?: (ctx: Ctx, x: number, y: number, s: number) => void;
  me?: boolean;
  dim?: boolean;
  leader?: boolean;
}

/** Leaderboard panel with its top left corner at (x, y). Returns its height. An empty `title` leaves out the title row. */
export function hudBoard(ctx: Ctx, x: number, y: number, w: number, title: string, rows: readonly BoardRow[], compact = false): number {
  const rowH = compact ? 20 : 24;
  const size = compact ? 13 : 15;
  const top = title ? 26 : 5;
  const h = top + rows.length * rowH + 5;
  ctx.save();
  ctx.textBaseline = "middle";
  panel(ctx, x, y, w, h, 0.82);
  ctx.textAlign = "left";
  if (title) {
    ctx.font = font(11, 700);
    ctx.fillStyle = HUD.dim;
    ctx.fillText(title, x + 12, y + 15);
  }
  rows.forEach((r, i) => {
    const cy = y + top + rowH * (i + 0.5);
    if (r.me) {
      roundRect(ctx, x + 5, cy - rowH / 2 + 1, w - 10, rowH - 2, 6);
      ctx.fillStyle = "rgba(255,255,255,0.1)";
      ctx.fill();
    }
    ctx.globalAlpha = r.dim ? 0.6 : 1;
    if (r.icon) r.icon(ctx, x + 19, cy, 7);
    else {
      ctx.fillStyle = r.color;
      ctx.beginPath();
      ctx.arc(x + 19, cy, 5.5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.font = font(size, 700);
    const vw = ctx.measureText(r.value).width;
    ctx.textAlign = "right";
    ctx.fillStyle = i === 0 ? HUD.gold : HUD.text;
    ctx.fillText(r.value, x + w - 12, cy);
    ctx.textAlign = "left";
    ctx.font = font(size, r.me ? 700 : 500);
    ctx.fillStyle = HUD.text;
    const label = fitText(ctx, r.name, w - 32 - vw - (r.leader ? 44 : 22));
    ctx.fillText(label, x + 32, cy);
    if (r.leader) drawCrown(ctx, x + 32 + ctx.measureText(label).width + 13, cy + 5, 7, 0);
    ctx.globalAlpha = 1;
  });
  ctx.restore();
  return h;
}

/** `text` cut with an ellipsis so it fits `maxW` in the current font. */
export function fitText(ctx: Ctx, text: string, maxW: number): string {
  if (ctx.measureText(text).width <= maxW) return text;
  let n = text.length;
  while (n > 1 && ctx.measureText(text.slice(0, n) + "…").width > maxW) n--;
  return text.slice(0, n).trimEnd() + "…";
}

/** Player colors that stay apart on a dark ground, in the order they are easiest to tell apart. */
export const PLAYER_COLORS: readonly string[] = [
  "#3fd0ff", "#ff5d8f", "#a6f04a", "#ffb02e", "#a879ff", "#2fe0a5", "#ff7a45", "#5b8cff",
  "#ffe45c", "#f277ff", "#8fd3c8", "#ff9ec4", "#c4d25a", "#b9c4ff", "#e2a878", "#e8eaf2",
];

/**
 * Colors by entity id: everyone present gets a different color while there are enough. The first pick
 * comes from the id, so an id mostly keeps its color between viewers and visits.
 */
export class ColorSlots {
  private slots = new Map<string, number>();
  constructor(readonly palette: readonly string[] = PLAYER_COLORS) {}

  /** Call with the ids present (once per snapshot): frees colors of those who left, assigns new ones. */
  sync(ids: readonly string[]): void {
    const here = new Set(ids);
    for (const id of this.slots.keys()) if (!here.has(id)) this.slots.delete(id);
    for (const id of [...ids].sort()) if (!this.slots.has(id)) this.assign(id);
  }

  of(id: string): string {
    return this.palette[this.slots.get(id) ?? hash(id) % this.palette.length];
  }

  private assign(id: string): void {
    const n = this.palette.length;
    const used = new Array<number>(n).fill(0);
    for (const s of this.slots.values()) used[s]++;
    const least = Math.min(...used);
    const start = hash(id) % n;
    for (let k = 0; k < n; k++) {
      const s = (start + k) % n;
      if (used[s] === least) { this.slots.set(id, s); return; }
    }
  }
}

function hash(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  h ^= h >>> 15;
  return h >>> 0;
}
