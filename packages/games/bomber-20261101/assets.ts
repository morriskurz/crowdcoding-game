import { ColorSlots, PLAYER_COLORS, clamp, drawGlow, hudBoard, hudTimer, fitText, makeSprite, outlined, panel, pulse, roundRect, type Fx, type GameAssets, type NameStyle, type Scene } from "@tcg/kit";
import type { Entity } from "@tcg/shared";
import { config } from "./config.js";
import { REACTOR_BOMB, REACTOR_CX, REACTOR_CY, REACTOR_ID, REVENGE_BOMB, ringOf, SHIELD_PICKUP, SHOVE_TICKS, SPEED_PICKUP, SPILL_BOMB, warnedRing, WATER, type RoundData } from "./rules.js";

const C = config.cell;
const COLS = config.cols;
const ROWS = config.rows;
const SPEED_COLOR = "#35e0ff";
const BOOST_ENDING_TICKS = 15; // the aura blinks for the last second
const PIP_R = 4.2; // bomb pips above the head
const PIP_GAP = 12.5;
const STREAK_COLOR = "#ffc21a"; // knockout streak: pips under the player
const STREAK_CORE = "#ff3b0a";
const STREAK_TEXT = "#ffd23a"; // its popup
const STREAK_LOST_COLOR = "#c98a84";
const STREAK_PIP_R = 7;
const STREAK_PIP_GAP = 17;
const WATER_COLOR = "#123f78";
const WARN_COLOR = "#ff3d14";
const DOOMED_COLOR = "#2f8fea"; // wash over the ring that sinks next: the sea's blue, lit up to read on grass and walls
const DOOMED_FOAM = "#ffffff";
const FOAM_W = 4; // px
const LEADER_COLOR = "#ff2d2d"; // the chain leader is the bounty target: ring, hunt badge, popups
const LEADER_ARC_COLOR = "#ffe3ea"; // progress to the survival bonus, on the red ring
const HUNT_ENDING_TICKS = 30; // the x2 badge blinks for the last 2 s
const REVENGE_COLOR = "#b45cff"; // everything about the ghost's revenge bomb
const REVENGE_DARK = "#2a0a4a";
const REVENGE_TEXT = "#d9a6ff"; // popup: lighter, to read over its dark outline
const REVENGE_LIGHT = "#f3e4ff";
const REVENGE_RING_GAP = 8; // px between the ghost's body and its timer ring; more when it also wears the leader's ring
const REVENGE_RING_GAP_LEAD = 14;
const REVENGE_ICON_R = 12; // the bomb over the head of a ghost that still has one
const REVENGE_FUSE_H = 15; // its fuse and spark reach this far above the body
const REVENGE_SPARK = "#ffd21f";
const SPILL_DARK = "#0b0e14"; // backing and edges: spilled bombs and their blasts lie in the fire of the knockout
const SPILL_HOT = "#ff2a12"; // the rim of its body on a flash
const SPILL_RING_R = C * 0.95; // px, the ring on a full fuse
const SPILL_FLASHES = 14; // per second
const SPILL_HALF_W = C * 0.36; // px, half the width of the blast's cross
const SPILL_GLOW_SECS = 0.6; // its cross and shockwave last this long; the blast itself is gone a little sooner
const SPILL_TEXT_LIFT = 30; // screen px: "SPILL +N" stays this far over the "+1 name" popup of the same knockout
const TRAIL_GAP = 3; // px between a sliding bomb and its speed streaks
const TRAIL_LEN = 28; // px, the middle streak at its longest
const GUIDE_ALPHA = 0.32; // the local player's "a bomb would slide here" marks
const DUST_COLOR = "#d5d9e0"; // puff where a sliding bomb is stopped
const BADGE_FADE_SECS = 0.4; // the chain number is solid until this long before it goes
const PRESSURE_COLOR = "#ff7a2e"; // the "new level" announcement of the fuse pressure
const PRESSURE_URGENT_COLOR = "#fca5a5"; // its digits in the last seconds before a step, like the round clock
const PRESSURE_URGENT_SECS = 10;
const PRESSURE_FADE_SECS = 0.4; // the announcement fades out this long
const PRESSURE_NEWS_ALPHA = 0.6; // the announcement stays see-through
const REACTOR_COLOR = "#7cff3a"; // the neutral bomb in the middle: glow, charge ring, reach hint, respawn marker
const REACTOR_HOT = "#ffb020"; // its ring and glow once it is fully charged
const REACTOR_R = 18; // px, its metal casing: always bigger than a bomb
const REACTOR_RING_R = 14.5; // px, the charge ring on the casing
const REACTOR_NUMBER_PX = 21; // its range, in arena px
const REACTOR_PULSE_SECS = 1.6; // slow and steady: it has no fuse
const SPLASH_SECS = 1; // a drowned player splashes this long, then only bubbles rise

const SHIELD_COLOR = "#7dffc4"; // shield: mint, for the pickup's accent, the carrier's bubble and its shards
const SHIELD_STEEL = "#f2f8fb";
const SHIELD_SHADE = "#b4c7d2"; // its right half
const SHIELD_DARK = "#0b0e14";
const SHIELD_H = 26; // px, the pickup's height
const SHIELD_BLINK_TICKS = 45; // the pickup blinks for its last 3 s
const SHIELD_BLINK_HZ = 2;
const SHIELD_GAP = 8; // px between a carrier's body and its bubble; more when it also wears the leader's ring
const SHIELD_GAP_LEAD = 14;
const SHATTER_SECS = 0.55; // a broken bubble's ring and shards
const SHATTER_SHARDS = 9;

export const scene: Scene = {
  width: COLS * C,
  height: ROWS * C,
  background: "#08090f",
  zoom: 1.2,
};

type Ents = Record<string, Entity>;

// Client-only effect state, fed by snapshots (never game state).
let latest: Ents = {};
interface Popup { x: number; y: number; text: string; color: string; t0: number; life?: number; size?: number; outline?: boolean; layer?: Layer; lift?: number; push?: number; rank?: number }
type Layer = "top" | "spill"; // `top` popups stay put, over the ghost markers and the rising ones; `spill` ones rise, over everything in the arena
const POPUP_RISE = 28; // px per second
const popupFont = (p: Popup): string => `bold ${p.size ?? 17}px Geist, system-ui, sans-serif`;
const popups: Popup[] = [];
interface SpillBlast { x: number; y: number; up: number; down: number; left: number; right: number; color: string }
const spillGlows = new Map<string, SpillBlast & { t0: number; shown: boolean }>(); // by blast id; outlives the blast. Starts when the blast is first drawn: entities lag behind the snapshots
const spillBlastMarks: Array<{ blast: SpillBlast; t: number }> = []; // spill blasts of this frame without a glow (seen only after joining), t = 0..1
const spillBombMarks: Entity[] = []; // spilled bombs of this frame; the overlay draws them and their blasts over fire, ghosts and chain numbers
const ghostMarks: Array<{ x: number; y: number }> = []; // armed ghosts drawn this frame; the overlay puts their bombs over particles and popups
const streakMarks: Array<{ x: number; y: number; n: number }> = []; // streak pips of this frame; the overlay draws them over bombs, blasts and particles
const reactorMarks: number[] = []; // range of the reactor drawn this frame; the overlay puts the number over the pressure timer
const liveBombs = new Map<string, number>(); // bombs on the field by owner id, rebuilt every snapshot
let leader: string | null = null; // the spectator camera's top scorer
let chainLeadId: string | null = null; // the chain leader (the bounty target), from the last snapshot: their bombs carry a red mark
let flashStart = -Infinity;
let pressureStart = -Infinity; // fx.time when the fuse pressure level last rose
const chainHits: Array<{ killer: string; t: number }> = []; // recent chain knockouts: 5 within a second flash the screen
const chainBadges = new Map<string, { x: number; y: number; n: number; t0: number }>(); // by origin cell: a longer chain from there replaces its number
let latestAt = 0; // fx.time of the last snapshot
const shoveDirs = new Map<string, { dx: number; dy: number }>(); // unit direction of each player's last push
const splashStart = new Map<string, { t: number; x: number; y: number }>(); // when (fx.time) and where each drowned player hit the water
interface Shatter { x: number; y: number; r: number; seq: number; t0: number; shown: boolean }
const shatters = new Map<string, Shatter>(); // broken bubbles by player id. Starts when the player is first drawn without it: entities lag behind the snapshots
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

const HUD_COL = 208; // px, the HUD column left of the arena
const HUD_ROW = 91; // px, a compact scoreboard of three rows; the timer (54) and the sink line (32) beside it fit too
const HUD_STATUS_W = 400; // px, the host's status line for keyboard players at the top left ends before this
const TOUCH_H = 170; // px, the touch controls at the bottom of a phone

export interface HudLayout {
  mode: "column" | "stack";
  zoom: number;
  bounds: { x: number; y: number; w: number; h: number }; // for the camera: puts the arena at `arena`
  arena: { x: number; y: number; w: number; h: number }; // on screen, without shake
  board: { x: number; y: number; w: number; rows: number };
  timer: { x: number; y: number; w: number }; // the room it has; the panel is centred in it
}

/**
 * Where the arena and the HUD go on a W x H screen, never over each other: the HUD in a column left of the
 * arena, or in a band above it (scoreboard left, timer right). Whichever leaves the arena larger.
 */
export function hudLayout(W: number, H: number): HudLayout {
  const top = W < 700 ? 62 : 30; // below the host's status line, on phones also below its Watch button
  const band = top + HUD_ROW + 6;
  const column = Math.min((H - 16) / scene.height, (W - HUD_COL - 8) / scene.width);
  const stack = Math.min((W - 8) / scene.width, (H - band - 8) / scene.height);
  const zoom = clamp(Math.max(column, stack), 0.4, 3);
  const w = scene.width * zoom, h = scene.height * zoom;
  if (column >= stack) {
    const x = HUD_COL + Math.max(0, (W - HUD_COL - w) / 2);
    const left = x - HUD_COL + 4; // the column sits right against the arena's left wall
    const y = left < HUD_STATUS_W ? 30 : 8;
    return {
      mode: "column", zoom,
      bounds: { x: -HUD_COL / zoom, y: 0, w: scene.width + HUD_COL / zoom, h: scene.height },
      arena: { x, y: (H - h) / 2, w, h },
      board: { x: left, y: y + 64, w: HUD_COL - 14, rows: 5 },
      timer: { x: left, y, w: HUD_COL - 14 },
    };
  }
  // Close under the band where the touch controls need the room at the bottom.
  const y = band + clamp((H - band - h - TOUCH_H) / 2, 0, Infinity);
  const group = Math.min(W - 16, 396);
  const x = (W - group) / 2, bw = Math.floor((group - 8) * 0.47);
  return {
    mode: "stack", zoom,
    bounds: { x: 0, y: -y / zoom, w: scene.width, h: H / zoom },
    arena: { x: (W - w) / 2, y, w, h },
    board: { x, y: top, w: bw, rows: 3 },
    timer: { x: x + bw + 8, y: top, w: group - bw - 8 },
  };
}
const wideLayout = (W: number, H: number): boolean => hudLayout(W, H).mode === "column";

/** The sea: one flat colour, a slow swell per cell and two drifting wave strokes per cell. */
function drawWater(ctx: CanvasRenderingContext2D, cells: ReadonlyArray<readonly [number, number]>, time: number): void {
  ctx.fillStyle = WATER_COLOR;
  for (const [cx, cy] of cells) ctx.fillRect(cx * C, cy * C, C + 1, C + 1); // overlap: no seams (the sand covers the rest)
  ctx.save();
  ctx.fillStyle = "#2f74bd";
  for (const [cx, cy] of cells) {
    ctx.globalAlpha = 0.13 + 0.13 * Math.sin(time * 1.3 + cx * 0.9 + cy * 1.4);
    ctx.fillRect(cx * C, cy * C, C, C);
  }
  ctx.globalAlpha = 0.32;
  ctx.strokeStyle = "#a9d8ff";
  ctx.lineWidth = 2;
  ctx.lineCap = "round";
  ctx.beginPath();
  for (const [cx, cy] of cells) {
    for (let k = 0; k < 2; k++) {
      const x = cx * C + 6 + k * 13 + Math.sin(time * 1.1 + cy * 1.7 + k * 2.4) * 4;
      const y = cy * C + 12 + k * 17 + Math.sin(time * 1.7 + cx * 1.3 + k) * 2;
      ctx.moveTo(x, y);
      ctx.quadraticCurveTo(x + 3.5, y - 5, x + 7, y);
      ctx.quadraticCurveTo(x + 10.5, y + 4, x + 14, y);
    }
  }
  ctx.stroke();
  ctx.restore();
}

/** Outline of the island: sand on the rim of each land cell next to water, foam lapping at it from the sea. */
function drawShore(ctx: CanvasRenderingContext2D, tiles: string, time: number): void {
  const foam = 3 + Math.sin(time * 2.2);
  const water = (cx: number, cy: number) => cx >= 0 && cy >= 0 && cx < COLS && cy < ROWS && tiles[cy * COLS + cx] === WATER;
  for (const [color, from, to] of [["#f1dfa9", -4, 0], ["rgba(236,250,255,0.85)", 0, foam]] as const) {
    ctx.fillStyle = color; // from..to: px from the coast line, negative = on land
    const w = to - from;
    for (let cy = 0; cy < ROWS; cy++) {
      for (let cx = 0; cx < COLS; cx++) {
        if (water(cx, cy)) continue;
        const x = cx * C, y = cy * C;
        if (water(cx, cy - 1)) ctx.fillRect(x, y - to, C, w);
        if (water(cx, cy + 1)) ctx.fillRect(x, y + C + from, C, w);
        if (water(cx - 1, cy)) ctx.fillRect(x - to, y, w, C);
        if (water(cx + 1, cy)) ctx.fillRect(x + C + from, y, w, C);
      }
    }
  }
}

/** The round as the rules see it, or null outside play (nothing sinks during results). */
function playing(): RoundData | null {
  const rd = dataOf(latest["round"]);
  return rd.phase === "play" ? (rd as unknown as RoundData) : null;
}

/** The ring that sinks next, during the whole countdown, or -1 (all sunk, or no play). */
function nextRing(): number {
  const rd = playing();
  return rd && rd.sunk < config.sinkMaxRings && rd.sinkIn > 0 ? rd.sunk + 1 : -1;
}

/** Whether a cell goes under when `ring` sinks. The first sink takes the border along. */
function sinksWith(cx: number, cy: number, ring: number): boolean {
  const at = ringOf(cx, cy);
  return at === ring || (ring === 1 && at === 0);
}

/** Water-blue wash with a slow swell over everything that sinks next. */
function drawDoomedRing(ctx: CanvasRenderingContext2D, ring: number, time: number): void {
  ctx.save();
  ctx.fillStyle = DOOMED_COLOR;
  for (let cy = 0; cy < ROWS; cy++) {
    for (let cx = 0; cx < COLS; cx++) {
      if (!sinksWith(cx, cy, ring)) continue;
      ctx.globalAlpha = 0.37 + 0.05 * Math.sin(time * 1.3 + (cx + cy) * 0.7);
      ctx.fillRect(cx * C, cy * C, C, C);
    }
  }
  ctx.restore();
}

/** White foam line on the doomed side of the border to the land that stays. */
function drawDoomedFoam(ctx: CanvasRenderingContext2D, ring: number): void {
  const x0 = (ring + 1) * C - FOAM_W, y0 = x0;
  const w = COLS * C - 2 * x0, h = ROWS * C - 2 * y0;
  ctx.fillStyle = DOOMED_FOAM;
  ctx.fillRect(x0, y0, w, FOAM_W);
  ctx.fillRect(x0, y0 + h - FOAM_W, w, FOAM_W);
  ctx.fillRect(x0, y0 + FOAM_W, FOAM_W, h - 2 * FOAM_W);
  ctx.fillRect(x0 + w - FOAM_W, y0 + FOAM_W, FOAM_W, h - 2 * FOAM_W);
}

/** Flashes the ring about to sink, 3 times a second and faster in the last one. */
function drawSinkWarning(ctx: CanvasRenderingContext2D, time: number): void {
  const rd = playing();
  const ring = rd ? warnedRing(rd) : -1;
  if (!rd || ring < 0) return;
  // Seconds into the warning, smooth between snapshots.
  const t = (config.sinkWarnTicks - rd.sinkIn) / config.tickHz + clamp(time - latestAt, 0, 1 / config.tickHz);
  const calm = config.sinkWarnTicks / config.tickHz - 1;
  const flashes = t < calm ? t * 3 : calm * 3 + (t - calm) * 4.5;
  ctx.save();
  ctx.globalAlpha = 0.425 - 0.175 * Math.cos(flashes * Math.PI * 2);
  ctx.fillStyle = WARN_COLOR;
  for (let cy = 0; cy < ROWS; cy++) {
    for (let cx = 0; cx < COLS; cx++) {
      if (sinksWith(cx, cy, ring)) ctx.fillRect(cx * C, cy * C, C, C);
    }
  }
  ctx.restore();
}

export function drawBackground(ctx: CanvasRenderingContext2D, fx: Fx): void {
  // Fit the whole arena on screen, clear of the HUD.
  const layout = hudLayout(fx.camera.viewW, fx.camera.viewH);
  fx.camera.zoom = layout.zoom;
  fx.camera.bounds = layout.bounds;
  // A soft light behind the arena.
  drawGlow(ctx, scene.width / 2, scene.height / 2, scene.width, "#4a3fb0", 0.3, 1);
  const a = tileArt();
  const tiles = tilesOf(latest["round"]);
  const sea: Array<[number, number]> = [];
  for (let cy = 0; cy < ROWS; cy++) {
    for (let cx = 0; cx < COLS; cx++) {
      const x = cx * C, y = cy * C;
      const t = tiles ? tiles[cy * COLS + cx] : cx === 0 || cy === 0 || cx === COLS - 1 || cy === ROWS - 1 || (cx % 2 === 0 && cy % 2 === 0 && !(cy === REACTOR_CY && Math.abs(cx - REACTOR_CX) <= 1)) ? "#" : ".";
      if (t === WATER) { sea.push([cx, cy]); continue; }
      const outer = cx === 0 || cy === 0 || cx === COLS - 1 || cy === ROWS - 1;
      const img = t === "#" ? (outer ? a.wall : a.pillar) : t === "." ? a.floor[(cx + cy) % 2] : a.brick;
      ctx.drawImage(img as CanvasImageSource, x, y, C + 0.3, C + 0.3);
    }
  }
  if (sea.length) {
    drawWater(ctx, sea, fx.time);
    drawShore(ctx, tiles, fx.time);
  }
  const doomed = nextRing();
  if (doomed >= 0) {
    drawDoomedRing(ctx, doomed, fx.time);
    drawSinkWarning(ctx, fx.time);
    drawDoomedFoam(ctx, doomed);
  }
  drawReactorReach(ctx, tiles);
  drawReactorRespawn(ctx, fx);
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

/** Speed boost, drawn under the body: streaks behind the movement and a pulsing ring that blinks at the end. */
function drawBoost(ctx: CanvasRenderingContext2D, e: Entity, boost: number, fx: Fx): void {
  ctx.save();
  ctx.lineCap = "round";
  const v = Math.hypot(e.vx, e.vy);
  if (v > 0.5) {
    const ux = -e.vx / v, uy = -e.vy / v; // unit vector pointing backwards
    for (let i = -2; i <= 2; i++) {
      const flow = (fx.time * 3 + i * 0.37 + 1) % 1; // each streak slides back and fades
      const side = i * 6;
      const from = e.r + 3 + flow * 14 - Math.abs(i) * 2;
      const len = 20 - Math.abs(i) * 4;
      ctx.globalAlpha = 0.95 * (1 - flow * 0.7);
      ctx.strokeStyle = i % 2 === 0 ? SPEED_COLOR : "#d8fbff";
      ctx.lineWidth = i === 0 ? 4 : 3;
      ctx.beginPath();
      ctx.moveTo(e.x + ux * from - uy * side, e.y + uy * from + ux * side);
      ctx.lineTo(e.x + ux * (from + len) - uy * side, e.y + uy * (from + len) + ux * side);
      ctx.stroke();
    }
  }
  if (boost > BOOST_ENDING_TICKS || Math.sin(fx.time * 24) > 0) {
    const beat = pulse(fx.time, 0.5);
    ctx.globalAlpha = 1;
    drawGlow(ctx, e.x, e.y, e.r * 2.3, SPEED_COLOR, 0.45 + 0.25 * beat);
    ctx.strokeStyle = SPEED_COLOR;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(e.x, e.y, e.r + 4 + 2 * beat, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
}

/** Bomb slots of a player: ready to drop, out on the field, and how far the next bomb is earned (0..1, null = none coming). */
export function bombPips(bombs: number, live: number, extraIn: number): { ready: number; out: number; charge: number | null } {
  const ready = clamp(bombs - live, 0, bombs);
  const charge = bombs < config.maxBombsHeld && extraIn > 0 ? clamp(1 - extraIn / config.extraBombTicks, 0, 1) : null;
  return { ready, out: bombs - ready, charge };
}

export interface Streak { x0: number; y0: number; x1: number; y1: number; alpha: number; mid: boolean }

/**
 * Speed streaks behind a sliding bomb, relative to its centre: from the edge (x0, y0) to the tail (x1, y1).
 * Null at rest, and on the drop tick: the bomb has not moved yet and may be blocked right away.
 */
export function bombTrail(dx: number, dy: number, slide: number, r: number = C * 0.38, time = 0): Streak[] | null {
  if (slide <= 0 || slide >= config.bombSlideTicks || (dx === 0 && dy === 0)) return null;
  const travelled = ((config.bombSlideTicks - slide) * C) / config.bombSlideTicksPerCell;
  return [-1, 0, 1].map((k) => {
    const side = k * r * 0.62;
    const from = Math.sqrt(r * r - side * side) + TRAIL_GAP;
    const wave = 0.85 + 0.15 * Math.sin(time * 16 + k * 2.1); // each streak stretches and shrinks in its own beat
    const to = from + Math.min(travelled, (k === 0 ? TRAIL_LEN : TRAIL_LEN * 0.8) * wave);
    return {
      x0: -dx * from - dy * side, y0: -dy * from + dx * side,
      x1: -dx * to - dy * side, y1: -dy * to + dx * side,
      alpha: k === 0 ? 0.6 : 0.65, mid: k === 0,
    };
  });
}

/** Cells a bomb dropped at (cx, cy) with this fuse (ticks) would slide through now: open floor without a blocker, at most the fuse's worth. */
export function slideGuide(tiles: string, blocked: ReadonlySet<number>, cx: number, cy: number, dx: number, dy: number, fuse: number = config.fuseTicks): Array<[number, number]> {
  const cells: Array<[number, number]> = [];
  if (dx === 0 && dy === 0) return cells;
  const max = Math.min(Math.floor(config.bombSlideTicks / config.bombSlideTicksPerCell), Math.ceil((fuse - 1) / config.bombSlideTicksPerCell));
  for (let k = 1; k <= max; k++) {
    const x = cx + dx * k, y = cy + dy * k;
    if (x < 0 || y < 0 || x >= COLS || y >= ROWS) break;
    const i = y * COLS + x;
    if (tiles[i] !== "." || blocked.has(i)) break;
    cells.push([x, y]);
  }
  return cells;
}

/** An open arrowhead with its tip at (x, y), pointing along the unit direction (dx, dy). */
function chevronPath(ctx: CanvasRenderingContext2D, x: number, y: number, dx: number, dy: number, half: number): void {
  ctx.beginPath();
  ctx.moveTo(x - dx * half - dy * half, y - dy * half + dx * half);
  ctx.lineTo(x, y);
  ctx.lineTo(x - dx * half + dy * half, y - dy * half - dx * half);
}

/** Which way a player faces; before the first input: down, as in the rules. */
function facing(d: Record<string, unknown>): { dx: number; dy: number } {
  const dx = num(d.fx, 0), dy = num(d.fy, 0);
  return dx === 0 && dy === 0 ? { dx: 0, dy: 1 } : { dx, dy };
}

/** Faint marks on the floor where a bomb the local player drops now would slide; none without a ready bomb. */
function drawSlideGuide(ctx: CanvasRenderingContext2D, e: Entity, d: Record<string, unknown>): void {
  if (!playing() || bombPips(num(d.bombs, config.bombsPerPlayer), liveBombs.get(e.id) ?? 0, 0).ready === 0) return;
  const cx = Math.floor(e.x / C), cy = Math.floor(e.y / C);
  const blocked = new Set<number>(); // what stops a bomb: other bombs and living players
  for (const o of Object.values(latest)) {
    const od = dataOf(o);
    if (o.kind === "bomb") blocked.add(num(od.cy, Math.floor(o.y / C)) * COLS + num(od.cx, Math.floor(o.x / C)));
    else if (o.kind === "player" && o.id !== e.id && od.dead !== true) blocked.add(Math.floor(o.y / C) * COLS + Math.floor(o.x / C));
  }
  if (blocked.has(cy * COLS + cx)) return;
  const { dx, dy } = facing(d);
  ctx.save();
  ctx.globalAlpha = GUIDE_ALPHA;
  ctx.strokeStyle = "#ffffff";
  ctx.fillStyle = "#ffffff";
  ctx.lineWidth = 3;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  const fuse = num(dataOf(latest["round"]).fuse, config.fuseTicks);
  for (const [x, y] of slideGuide(tilesOf(latest["round"]), blocked, cx, cy, dx, dy, fuse)) {
    ctx.beginPath();
    ctx.arc(centre(x) - (dx * C) / 2, centre(y) - (dy * C) / 2, 2, 0, Math.PI * 2);
    ctx.fill();
    chevronPath(ctx, centre(x) + dx * 3, centre(y) + dy * 3, dx, dy, 6);
    ctx.stroke();
  }
  ctx.restore();
}

/** Space kept free above the head for whatever sits there now (rings); pips and name stack on top of it. */
function headroom(d: Record<string, unknown>): number {
  if (d.shield === true) return shieldGap(d) + 3;
  if (d.lead === true) return 12;
  if (num(d.boost, 0) > 0) return 9;
  return num(d.protect, 0) > 0 ? 6 : 3;
}

function drawPips(ctx: CanvasRenderingContext2D, e: Entity, d: Record<string, unknown>): void {
  const { ready, out, charge } = bombPips(num(d.bombs, config.bombsPerPlayer), liveBombs.get(e.id) ?? 0, num(d.extraIn, 0));
  const slots = ready + out + (charge === null ? 0 : 1);
  const y = e.y - e.r - headroom(d) - PIP_R - 1;
  ctx.save();
  for (let i = 0; i < slots; i++) {
    const x = e.x + (i - (slots - 1) / 2) * PIP_GAP;
    ctx.beginPath();
    ctx.arc(x, y, PIP_R, 0, Math.PI * 2);
    if (i < ready) {
      // Ready: a tiny bomb with a burning fuse.
      ctx.globalAlpha = 1;
      ctx.fillStyle = "#0b0e14";
      ctx.fill();
      ctx.strokeStyle = "#f4f7ff";
      ctx.lineWidth = 1.3;
      ctx.stroke();
      ctx.fillStyle = "#ff9a1f";
      ctx.beginPath();
      ctx.arc(x + 3, y - 3.6, 2.7, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#fff3b0";
      ctx.beginPath();
      ctx.arc(x + 3, y - 3.6, 1.2, 0, Math.PI * 2);
      ctx.fill();
    } else if (i < ready + out) {
      ctx.globalAlpha = 0.5;
      ctx.strokeStyle = "#f4f7ff";
      ctx.lineWidth = 1.3;
      ctx.stroke();
    } else {
      // Being earned: an orange arc fills the ring clockwise from the top.
      ctx.globalAlpha = 0.3;
      ctx.strokeStyle = "#f4f7ff";
      ctx.lineWidth = 1.3;
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.strokeStyle = "#ff9a1f";
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.arc(x, y, PIP_R, -Math.PI / 2, -Math.PI / 2 + (charge ?? 0) * Math.PI * 2);
      ctx.stroke();
    }
  }
  ctx.restore();
}

/** Distance from the body's edge to the streak pips: clear of the facing notch and the leader's ring. */
function streakDrop(d: Record<string, unknown>): number {
  if (d.shield === true) return shieldGap(d) + 11;
  if (d.lead === true) return 21;
  return 13;
}

/** Where the streak popup stays: under the pips. Every other popup of a knockout starts above its player and rises, and
 *  the timer panel covers what is above a player in the top rows. In the bottom row it ends at the arena's edge. */
function streakPopupY(p: Entity, d: Record<string, unknown>): number {
  return Math.min(p.y + p.r + streakDrop(d) + 22, ROWS * C - 10);
}

/** One hot pip under the player per cell of blast range earned by knockouts; all of them go with the next own knockout. */
function markStreak(e: Entity, d: Record<string, unknown>): void {
  const n = clamp(Math.floor(num(d.koRange, 0)), 0, config.koRangeMax);
  if (n > 0) streakMarks.push({ x: e.x, y: e.y + e.r + streakDrop(d), n });
}

/** A row of `n` streak pips around the screen point (x, y), scaled by the camera's zoom. */
function drawStreakPips(ctx: CanvasRenderingContext2D, x: number, y: number, n: number, zoom: number): void {
  ctx.strokeStyle = "#0b0e14";
  ctx.lineWidth = 3 * zoom;
  for (let i = 0; i < n; i++) {
    const px = x + (i - (n - 1) / 2) * STREAK_PIP_GAP * zoom;
    ctx.beginPath();
    ctx.arc(px, y, STREAK_PIP_R * zoom, 0, Math.PI * 2);
    ctx.stroke(); // first: only its outer half stays, so the fill keeps its full size
    ctx.fillStyle = STREAK_COLOR;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(px, y, STREAK_PIP_R * 0.45 * zoom, 0, Math.PI * 2);
    ctx.fillStyle = STREAK_CORE;
    ctx.fill();
  }
}

/** Red target ring around the chain leader; a bright arc fills it clockwise until the survival bonus is paid. */
function drawLeaderRing(ctx: CanvasRenderingContext2D, e: Entity, d: Record<string, unknown>, fx: Fx): void {
  const alpha = d.dead === true ? 0.35 : 1;
  const beat = 0.5 + 0.5 * Math.sin(fx.time * Math.PI * 3); // 1.5 Hz
  const r = e.r + 6 + 1.5 * beat;
  const ring = (radius: number, color: string, width: number, share = 1) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.arc(e.x, e.y, radius, -Math.PI / 2, -Math.PI / 2 + share * Math.PI * 2);
    ctx.stroke();
  };
  ctx.save();
  ctx.setLineDash([]);
  ctx.lineCap = "butt";
  // The glow is a wide faint band outside the ring, so it never tints the face.
  ctx.globalAlpha = alpha * (0.2 + 0.2 * beat);
  ring(r + 5, LEADER_COLOR, 9);
  ctx.globalAlpha = alpha * 0.7;
  ring(r, "#0b0e14", 7); // dark edge: keeps the red apart from bricks and fire
  ctx.globalAlpha = alpha;
  ring(r, LEADER_COLOR, 4.5);
  const share = clamp(num(d.leadTicks, 0) / config.leaderUnhitTicks, 0, 1);
  if (share > 0) ring(r, LEADER_ARC_COLOR, 2.5, share);
  ctx.restore();
}

/** Knockouts count double for this player: a red x2 on the left of the head. */
function drawHuntBadge(ctx: CanvasRenderingContext2D, e: Entity, hunt: number, fx: Fx): void {
  ctx.save();
  ctx.globalAlpha = hunt >= HUNT_ENDING_TICKS || Math.sin(fx.time * 24) > 0 ? 1 : 0.25;
  ctx.font = "bold 17px Geist, system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";
  ctx.lineWidth = 5;
  ctx.strokeStyle = "#0b0e14";
  const d = dataOf(e);
  const x = e.x - e.r - (d.shield === true && d.lead === true ? 29 : 22), y = e.y - e.r + 7; // clear of the wider bubble
  ctx.strokeText(`x${config.leaderHuntFactor}`, x, y);
  ctx.fillStyle = LEADER_COLOR;
  ctx.fillText(`x${config.leaderHuntFactor}`, x, y);
  ctx.restore();
}

/** A player in the sea: a splash for the first second, then bubbles until the respawn. Both stay where the player went
 *  under; the ghost shows while it can still take revenge and wherever it has drifted away from there. */
function drawDrowned(ctx: CanvasRenderingContext2D, e: Entity, d: Record<string, unknown>, fx: Fx): void {
  // The rules count in ticks; the start is remembered so the splash runs smoothly at the frame rate.
  const ticks = config.respawnTicks - num(d.respawn, config.respawnTicks);
  let spot = splashStart.get(e.id);
  if (!spot || Math.abs(fx.time - spot.t - ticks / config.tickHz) > 0.25) {
    spot = { t: fx.time - ticks / config.tickHz, x: e.x, y: e.y };
    splashStart.set(e.id, spot);
  }
  const { x, y } = spot;
  const age = Math.max(0, fx.time - spot.t);
  ctx.save();
  if (age < SPLASH_SECS) {
    const t = age / SPLASH_SECS;
    ctx.strokeStyle = "#c9ecff";
    for (let k = 0; k < 3; k++) {
      const grow = t * 1.3 - k * 0.18;
      if (grow <= 0 || grow >= 1) continue;
      ctx.globalAlpha = 1 - grow * grow;
      ctx.lineWidth = 5 - 2.5 * grow;
      ctx.beginPath();
      ctx.arc(x, y, 6 + grow * 32, 0, Math.PI * 2);
      ctx.stroke();
    }
    // Droplets thrown out and up, falling back into the water.
    ctx.fillStyle = "#eaf8ff";
    ctx.globalAlpha = 1 - t * t;
    for (let k = 0; k < 9; k++) {
      const a = (k / 9) * Math.PI * 2 + 0.3;
      const out = t * (18 + (k % 3) * 7);
      const up = Math.sin(Math.min(1, t * 1.2) * Math.PI) * (16 + (k % 2) * 10);
      ctx.beginPath();
      ctx.arc(x + Math.cos(a) * out, y + Math.sin(a) * out * 0.6 - up, 3.6 - t * 1.6, 0, Math.PI * 2);
      ctx.fill();
    }
    if (str(d.killer, "")) {
      ctx.globalAlpha = clamp((1 - t) * 3, 0, 1);
      ctx.font = "bold 17px Geist, system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.lineJoin = "round";
      ctx.lineWidth = 4;
      ctx.strokeStyle = "#0b2c52";
      ctx.strokeText("SPLASH!", x, y - 42);
      ctx.fillStyle = "#ffffff";
      ctx.fillText("SPLASH!", x, y - 42); // the name sits right below
    }
  } else {
    ctx.strokeStyle = "#d8f2ff";
    ctx.lineWidth = 1.8;
    for (let k = 0; k < 4; k++) {
      const rise = (age * 0.8 + k * 0.27) % 1;
      ctx.globalAlpha = 0.9 * (1 - rise);
      ctx.beginPath();
      ctx.arc(x + (k - 1.5) * 6 + Math.sin(age * 5 + k * 2) * 2, y + 9 - rise * 22, 2 + (k % 2) * 1.2 + rise * 1.5, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  ctx.restore();
  if (num(d.revenge, 0) > 0 || Math.hypot(e.x - x, e.y - y) > e.r) drawGhost(ctx, e, d, fx);
}

/** Vertical float of a ghost. The phase comes from the id: the position changes while it drifts. */
function ghostBob(id: string, time: number): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) % 628;
  return Math.sin(time * 4 + h / 100) * 3;
}

/** White skull with dark eyes, about 1.3 `r` wide: the face of a revenge bomb. */
function drawSkull(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  ctx.fillStyle = "#ffffff";
  ctx.beginPath();
  ctx.arc(x, y - r * 0.12, r * 0.62, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillRect(x - r * 0.34, y + r * 0.3, r * 0.68, r * 0.38);
  ctx.fillStyle = REVENGE_DARK;
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.arc(x + side * r * 0.26, y - r * 0.08, r * 0.19, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillRect(x + side * r * 0.12 - r * 0.04, y + r * 0.42, r * 0.08, r * 0.26);
  }
}

/** A knocked-out player: faint, or bright purple with a bomb over its head and a timer ring while it can take revenge. */
function drawGhost(ctx: CanvasRenderingContext2D, e: Entity, d: Record<string, unknown>, fx: Fx): void {
  const r = e.r;
  const y = e.y + ghostBob(e.id, fx.time);
  const share = clamp(num(d.revenge, 0) / config.revengeWindowTicks, 0, 1);
  const armed = share > 0;
  ctx.save();
  if (armed) drawGlow(ctx, e.x, e.y - 4, r * 2.6, REVENGE_COLOR, 0.65 + 0.25 * pulse(fx.time, 0.6));
  ctx.globalAlpha = armed ? 0.75 : 0.35;
  ctx.fillStyle = armed ? REVENGE_COLOR : playerColor(e.id);
  ctx.beginPath();
  ctx.arc(e.x, y - 6, r, Math.PI, 0);
  ctx.lineTo(e.x + r, y + r - 6);
  for (let i = 0; i < 4; i++) ctx.lineTo(e.x + r - (i + 0.5) * (r / 2), y + r - 6 - (i % 2 === 0 ? 5 : 0));
  ctx.lineTo(e.x - r, y + r - 6);
  ctx.closePath();
  ctx.fill();
  if (armed) {
    ctx.globalAlpha = 1;
    ctx.lineJoin = "round";
    ctx.strokeStyle = REVENGE_LIGHT;
    ctx.lineWidth = 2;
    ctx.stroke();
  }
  // X eyes.
  ctx.globalAlpha = armed ? 1 : 0.7;
  ctx.strokeStyle = "#0b0e14";
  ctx.lineWidth = armed ? 2.5 : 2;
  for (const ex of [-5, 5]) {
    ctx.beginPath();
    ctx.moveTo(e.x + ex - 2.5, y - 9);
    ctx.lineTo(e.x + ex + 2.5, y - 4);
    ctx.moveTo(e.x + ex + 2.5, y - 9);
    ctx.lineTo(e.x + ex - 2.5, y - 4);
    ctx.stroke();
  }
  if (armed) {
    // What is left of the time to drop it: the gap opens at the top and grows clockwise, over a dark track.
    const ringR = r + (d.lead === true ? REVENGE_RING_GAP_LEAD : REVENGE_RING_GAP);
    ctx.lineCap = "butt";
    ctx.strokeStyle = "rgba(20,5,40,0.55)";
    ctx.lineWidth = 4.5;
    ctx.beginPath();
    ctx.arc(e.x, e.y - 3, ringR, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = REVENGE_COLOR;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(e.x, e.y - 3, ringR, Math.PI * 1.5 - share * Math.PI * 2, Math.PI * 1.5);
    ctx.stroke();
    // The bomb it holds, clear of the ring. Drawn by the overlay: particles, names and popups would cover it here.
    ghostMarks.push({ x: e.x, y: e.y - 3 - ringR - REVENGE_ICON_R - 3 });
  }
  ctx.restore();
}

/** The bomb an armed ghost holds: purple with a dark outline, a skull and a burning fuse. (x, y) is the middle of its body. */
function drawGhostMark(ctx: CanvasRenderingContext2D, x: number, y: number, time: number): void {
  const r = REVENGE_ICON_R;
  const sx = x + r * 0.75, sy = y - r - REVENGE_FUSE_H + 9;
  ctx.lineCap = "round";
  for (const [color, w] of [[REVENGE_DARK, 6], [REVENGE_LIGHT, 2.5]] as const) {
    ctx.strokeStyle = color;
    ctx.lineWidth = w;
    ctx.beginPath();
    ctx.moveTo(x, y - r + 1);
    ctx.quadraticCurveTo(x + r * 0.1, sy, sx, sy);
    ctx.stroke();
  }
  ctx.fillStyle = REVENGE_COLOR;
  ctx.strokeStyle = REVENGE_DARK;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  drawSkull(ctx, x, y + 0.5, r * 0.8); // small enough to leave a purple rim
  const spark = 7 + pulse(time, 0.4);
  ctx.fillStyle = REVENGE_SPARK;
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4, d = i % 2 === 0 ? spark : spark * 0.5;
    ctx.lineTo(sx + Math.cos(a) * d, sy + Math.sin(a) * d);
  }
  ctx.closePath();
  ctx.lineJoin = "round";
  ctx.lineWidth = 4;
  ctx.stroke(); // dark rim: the spark must show in front of a blast too
  ctx.fill();
  ctx.fillStyle = "#ffffff";
  ctx.beginPath();
  ctx.arc(sx, sy, 2, 0, Math.PI * 2);
  ctx.fill();
}

/** Just pushed by a shockwave: white speed lines trail behind and a puff of dust stays where the push began. */
function drawShove(ctx: CanvasRenderingContext2D, e: Entity, shoved: number): void {
  const life = clamp(shoved / SHOVE_TICKS, 0, 1);
  const dir = shoveDirs.get(e.id);
  ctx.save();
  ctx.strokeStyle = "#ffffff";
  ctx.fillStyle = "#ffffff";
  ctx.lineCap = "round";
  ctx.lineWidth = 3.5;
  ctx.globalAlpha = 0.35 + 0.65 * life;
  ctx.beginPath();
  if (dir) {
    for (let i = -2; i <= 2; i++) {
      const side = i * 6.5;
      const from = e.r + 3 - Math.abs(i) * 2;
      const to = from + (34 - Math.abs(i) * 7) * (0.4 + 0.6 * life);
      ctx.moveTo(e.x - dir.dx * from - dir.dy * side, e.y - dir.dy * from + dir.dx * side);
      ctx.lineTo(e.x - dir.dx * to - dir.dy * side, e.y - dir.dy * to + dir.dx * side);
    }
  } else {
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      const from = e.r + 4 + (1 - life) * 8;
      ctx.moveTo(e.x + Math.cos(a) * from, e.y + Math.sin(a) * from);
      ctx.lineTo(e.x + Math.cos(a) * (from + 9), e.y + Math.sin(a) * (from + 9));
    }
  }
  ctx.stroke();
  if (dir) {
    ctx.globalAlpha = 0.35 * life;
    for (let i = -1; i <= 1; i++) {
      const side = i * (7 + 9 * (1 - life));
      ctx.beginPath();
      ctx.arc(e.x - dir.dx * C - dir.dy * side, e.y - dir.dy * C + dir.dx * side, 5 + 5 * (1 - life), 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

const shieldGap = (d: Record<string, unknown>): number => (d.lead === true ? SHIELD_GAP_LEAD : SHIELD_GAP);

/** Outline of a heater shield `h` px tall, centred on (x, y): flat top with a small peak, sides running into a point. */
function shieldPath(ctx: CanvasRenderingContext2D, x: number, y: number, h: number): void {
  const w = h * 0.43, top = y - h * 0.42;
  ctx.beginPath();
  ctx.moveTo(x, y - h / 2);
  ctx.quadraticCurveTo(x + w * 0.5, top, x + w, top);
  ctx.lineTo(x + w, y);
  ctx.quadraticCurveTo(x + w * 0.9, y + h * 0.3, x, y + h / 2);
  ctx.quadraticCurveTo(x - w * 0.9, y + h * 0.3, x - w, y);
  ctx.lineTo(x - w, top);
  ctx.quadraticCurveTo(x - w * 0.5, top, x, y - h / 2);
  ctx.closePath();
}

/** The glass of a carrier's bubble, drawn under the body so it never tints the face or the leader's ring. */
function drawBubble(ctx: CanvasRenderingContext2D, e: Entity, d: Record<string, unknown>, fx: Fx): void {
  const r = e.r + shieldGap(d);
  ctx.save();
  ctx.globalAlpha = 0.3 + 0.08 * pulse(fx.time, 2);
  ctx.fillStyle = SHIELD_COLOR;
  ctx.beginPath();
  ctx.arc(e.x, e.y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/** The bubble's rim, over the leader's red glow so it stays mint, with a small shield on its upper right: clear of the
 *  pips above and below and of the x2 on the left. */
function drawBubbleRim(ctx: CanvasRenderingContext2D, e: Entity, d: Record<string, unknown>): void {
  const r = e.r + shieldGap(d);
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.arc(e.x, e.y, r, 0, Math.PI * 2);
  ctx.globalAlpha = 0.75;
  ctx.strokeStyle = SHIELD_DARK; // keeps the rim apart from grass and light bricks
  ctx.lineWidth = 5;
  ctx.stroke();
  ctx.globalAlpha = 1;
  ctx.strokeStyle = SHIELD_COLOR;
  ctx.lineWidth = 2.8;
  ctx.stroke();
  // Two shines on the glass.
  ctx.strokeStyle = "#ffffff";
  for (const [from, to] of [[Math.PI * 1.02, Math.PI * 1.3], [Math.PI * 0.1, Math.PI * 0.24]]) {
    ctx.beginPath();
    ctx.arc(e.x, e.y, r, from, to);
    ctx.stroke();
  }
  shieldPath(ctx, e.x + r * 0.87, e.y - r * 0.5, 14);
  ctx.strokeStyle = SHIELD_DARK;
  ctx.lineWidth = 4;
  ctx.stroke();
  ctx.fillStyle = SHIELD_STEEL;
  ctx.fill();
  shieldPath(ctx, e.x + r * 0.87, e.y - r * 0.5, 7);
  ctx.fillStyle = "#12b877";
  ctx.fill();
  ctx.restore();
}

/** Starts a broken bubble's shatter where the player is drawn, in the first frame that shows them after the hit. */
function startShatter(e: Entity, d: Record<string, unknown>, fx: Fx): void {
  const s = shatters.get(e.id);
  if (!s || s.shown || num(d.shieldSeq, 0) < s.seq) return;
  Object.assign(s, { x: e.x, y: e.y, r: e.r + shieldGap(d), t0: fx.time, shown: true });
}

/** Broken bubbles, in arena coordinates over the fire: a ring that widens and glass shards that spin outward. */
function drawShatters(ctx: CanvasRenderingContext2D, fx: Fx): void {
  if (!shatters.size) return;
  const origin = fx.camera.worldToScreen(0, 0);
  ctx.save();
  ctx.translate(origin.x, origin.y);
  ctx.scale(fx.camera.zoom, fx.camera.zoom);
  ctx.lineJoin = "round";
  for (const [id, s] of shatters) {
    const t = Math.max(0, (fx.time - s.t0) / SHATTER_SECS);
    if (t >= (s.shown ? 1 : 2)) { shatters.delete(id); continue; } // never drawn: the player is off screen
    if (!s.shown) continue;
    const out = 1 - (1 - t) ** 2; // fast at first
    const fade = Math.min(1, (1 - t) * 2);
    ctx.beginPath();
    ctx.arc(s.x, s.y, s.r + 24 * out, 0, Math.PI * 2);
    ctx.globalAlpha = 0.6 * fade;
    ctx.strokeStyle = SHIELD_DARK;
    ctx.lineWidth = 3 + 7 * (1 - t);
    ctx.stroke();
    ctx.globalAlpha = fade;
    ctx.strokeStyle = SHIELD_COLOR;
    ctx.lineWidth = 1 + 5 * (1 - t);
    ctx.stroke();
    for (let i = 0; i < SHATTER_SHARDS; i++) {
      const a = ((i + 0.3 * Math.sin(i * 7)) / SHATTER_SHARDS) * Math.PI * 2;
      const dist = s.r + (30 + (i % 3) * 9) * out;
      const x = s.x + Math.cos(a) * dist, y = s.y + Math.sin(a) * dist;
      const turn = a + (i % 2 ? 5 : -5) * t;
      const size = (9 + (i % 3) * 2) * (1 - 0.4 * t);
      ctx.beginPath();
      ctx.moveTo(x + Math.cos(turn) * size, y + Math.sin(turn) * size);
      ctx.lineTo(x + Math.cos(turn + 2.2) * size * 0.8, y + Math.sin(turn + 2.2) * size * 0.8);
      ctx.lineTo(x + Math.cos(turn + 3.7) * size * 0.6, y + Math.sin(turn + 3.7) * size * 0.6);
      ctx.closePath();
      ctx.strokeStyle = SHIELD_DARK;
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.fillStyle = i % 2 ? SHIELD_COLOR : "#ffffff";
      ctx.fill();
    }
  }
  ctx.restore();
}

function drawPlayer(ctx: CanvasRenderingContext2D, e: Entity, fx: Fx): void {
  const d = dataOf(e);
  const color = playerColor(e.id);
  const r = e.r;
  const dead = d.dead === true;
  const protect = num(d.protect, 0);
  if (dead && d.drowned === true) {
    drawDrowned(ctx, e, d, fx);
    if (d.lead === true) drawLeaderRing(ctx, e, d, fx);
    return;
  }
  splashStart.delete(e.id);
  ctx.save();
  drawTrail(ctx, e, fx);
  if (dead) {
    drawGhost(ctx, e, d, fx);
    if (d.lead === true) drawLeaderRing(ctx, e, d, fx);
    ctx.restore();
    return;
  }
  if (e.id === fx.me) drawSlideGuide(ctx, e, d);
  startShatter(e, d, fx);
  const boost = num(d.boost, 0);
  if (boost > 0) drawBoost(ctx, e, boost, fx);
  const shoved = num(d.shoved, 0);
  if (shoved > 0) drawShove(ctx, e, shoved);
  if (d.shield === true) drawBubble(ctx, e, d, fx);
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
  if (d.lead === true) drawLeaderRing(ctx, e, d, fx);
  // Eyes and a notch on the rim show the facing: a dropped bomb slides that way.
  const face = facing(d);
  const lx = face.dx, ly = face.dy;
  const tip = r + 3, base = r - 5; // the tip ends below the bomb pips
  ctx.beginPath();
  ctx.moveTo(e.x + face.dx * base - face.dy * 6, e.y + face.dy * base + face.dx * 6);
  ctx.lineTo(e.x + face.dx * tip, e.y + face.dy * tip);
  ctx.lineTo(e.x + face.dx * base + face.dy * 6, e.y + face.dy * base - face.dx * 6);
  ctx.closePath();
  ctx.lineJoin = "round";
  ctx.strokeStyle = "#0b0e14";
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.fillStyle = "#ffffff";
  ctx.fill();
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
  const hunt = num(d.hunt, 0);
  if (hunt > 0) drawHuntBadge(ctx, e, hunt, fx);
  if (d.shield === true) drawBubbleRim(ctx, e, d);
  ctx.globalAlpha = 1; // pips stay solid while the body blinks
  drawPips(ctx, e, d);
  markStreak(e, d);
  ctx.restore();
}

/** A sliding bomb's streaks (white in the middle, the owner's colour beside it) and a chevron ahead of it. */
function drawBombSlide(ctx: CanvasRenderingContext2D, e: Entity, d: Record<string, unknown>, time: number): void {
  const dx = num(d.dx, 0), dy = num(d.dy, 0);
  const streaks = bombTrail(dx, dy, num(d.slide, 0), e.r, time);
  if (!streaks) return;
  const color = playerColor(str(d.owner, ""));
  ctx.save();
  for (const s of streaks) {
    ctx.fillStyle = s.mid ? "#ffffff" : color;
    ctx.globalAlpha = s.alpha;
    // Wedges of growing length on top of each other: solid at the bomb, thin and faint at the tail.
    for (const share of [0.4, 0.7, 1]) {
      ctx.beginPath();
      ctx.moveTo(e.x + s.x0 - dy * 3.2, e.y + s.y0 + dx * 3.2);
      ctx.lineTo(e.x + s.x0 + (s.x1 - s.x0) * share, e.y + s.y0 + (s.y1 - s.y0) * share);
      ctx.lineTo(e.x + s.x0 + dy * 3.2, e.y + s.y0 - dx * 3.2);
      ctx.closePath();
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  const ahead = e.r + 10 + Math.sin(time * 10);
  for (const [style, w] of [["#0b0e14", 5.5], ["#ffffff", 2.8]] as const) {
    ctx.strokeStyle = style;
    ctx.lineWidth = w;
    chevronPath(ctx, e.x + dx * ahead, e.y + dy * ahead, dx, dy, 5);
    ctx.stroke();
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
  drawBombSlide(ctx, e, d, fx.time);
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
  if (chainLeadId !== null && str(d.owner, "") === chainLeadId) drawLeaderBombMark(ctx, e.x, e.y, r, fx.time);
}

/** Red crosshair on a bomb of the chain leader: a ring just outside the body and four ticks pointing in. */
function drawLeaderBombMark(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, time: number): void {
  const ringR = r + 4 + Math.sin(time * Math.PI * 3); // beats with the leader's own ring
  ctx.save();
  ctx.globalAlpha = 1;
  ctx.setLineDash([]);
  ctx.lineCap = "butt";
  // Dark below, red on top: the late fuse glows red as well.
  for (const [color, width, extra] of [["#0b0e14", 6, 1.5], [LEADER_COLOR, 3, 0]] as const) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.arc(x, y, ringR, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const from = ringR + 4 + extra, to = ringR - 8 - extra;
      ctx.moveTo(x + dx * from, y + dy * from);
      ctx.lineTo(x + dx * to, y + dy * to);
    }
    ctx.stroke();
  }
  ctx.restore();
}

/** How far the reactor is on its way to the next +1 (0..1); a full ring once it has its maximum range. */
export function reactorCharge(range: number, grow: number): { share: number; full: boolean } {
  const full = range >= config.reactorMaxRange;
  return { share: full ? 1 : clamp(1 - grow / config.reactorGrowTicks, 0, 1), full };
}

/** The cells each arm of the reactor's blast covers at `range`, nearest first: up to a wall, the sea or the border, over bricks. */
export function reactorReach(tiles: string, range: number): Array<Array<[number, number]>> {
  return ([[1, 0], [-1, 0], [0, 1], [0, -1]] as const).map(([dx, dy]) => {
    const arm: Array<[number, number]> = [];
    for (let k = 1; k <= range; k++) {
      const x = REACTOR_CX + dx * k, y = REACTOR_CY + dy * k;
      const t = x > 0 && y > 0 && x < COLS - 1 && y < ROWS - 1 ? tiles[y * COLS + x] : undefined;
      if (t === undefined || t === "#" || t === WATER) break;
      arm.push([x, y]);
    }
    return arm;
  });
}

/** Faint hint on the floor of how far the reactor would blast now: a green wash, and a bar at the end of each arm. */
function drawReactorReach(ctx: CanvasRenderingContext2D, tiles: string): void {
  const reactor = latest[REACTOR_ID];
  if (!reactor || !tiles || !playing()) return;
  const range = num(dataOf(reactor).range, config.reactorRange);
  ctx.save();
  ctx.fillStyle = reactorCharge(range, 0).full ? REACTOR_HOT : REACTOR_COLOR;
  for (const arm of reactorReach(tiles, range)) {
    ctx.globalAlpha = 0.12;
    for (const [cx, cy] of arm) ctx.fillRect(cx * C, cy * C, C, C);
    const tip = arm[arm.length - 1];
    if (!tip) continue;
    const dx = Math.sign(tip[0] - REACTOR_CX), dy = Math.sign(tip[1] - REACTOR_CY);
    const w = dx !== 0 ? 3 : 22, h = dx !== 0 ? 22 : 3;
    ctx.globalAlpha = 0.5;
    ctx.fillRect(centre(tip[0]) + dx * (C / 2 - 4) - w / 2, centre(tip[1]) + dy * (C / 2 - 4) - h / 2, w, h);
  }
  ctx.restore();
}

/** A bold number with a dark outline, centred on (x, y). */
function reactorNumber(ctx: CanvasRenderingContext2D, n: number, x: number, y: number, px: number): void {
  ctx.font = `bold ${px}px Geist, system-ui, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";
  ctx.lineWidth = px * 0.2;
  ctx.strokeStyle = "#0b0e14";
  ctx.strokeText(String(n), x, y + px * 0.06);
  ctx.fillStyle = "#ffffff";
  ctx.fillText(String(n), x, y + px * 0.06);
}

/** Where the next reactor will appear: a dim dashed outline, a ring that fills as the wait runs, and the seconds left. */
function drawReactorRespawn(ctx: CanvasRenderingContext2D, fx: Fx): void {
  const left = num(playing()?.reactorIn, 0);
  if (left <= 0 || latest[REACTOR_ID]) return;
  const x = centre(REACTOR_CX), y = centre(REACTOR_CY);
  const share = clamp(1 - left / config.reactorRespawnTicks, 0, 1);
  ctx.save();
  ctx.fillStyle = "rgba(8,14,10,0.45)";
  ctx.beginPath();
  ctx.arc(x, y, REACTOR_R, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = REACTOR_COLOR;
  ctx.globalAlpha = 0.45 + 0.15 * pulse(fx.time, REACTOR_PULSE_SECS);
  ctx.lineWidth = 2;
  ctx.setLineDash([5, 4]);
  ctx.beginPath();
  ctx.arc(x, y, REACTOR_R, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);
  if (share > 0) {
    ctx.globalAlpha = 0.8;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(x, y, REACTOR_RING_R, -Math.PI / 2, -Math.PI / 2 + share * Math.PI * 2);
    ctx.stroke();
  }
  ctx.globalAlpha = 0.9;
  reactorNumber(ctx, Math.ceil(left / config.tickHz), x, y, 15);
  ctx.restore();
}

/**
 * The neutral reactor: a bolted metal casing around a glowing core, no fuse and no owner's colour. The ring fills
 * clockwise from the top until the range next grows, and turns orange at the maximum. The overlay adds the number.
 */
function drawReactor(ctx: CanvasRenderingContext2D, e: Entity, fx: Fx): void {
  const d = dataOf(e);
  const range = num(d.range, config.reactorRange);
  const { share, full } = reactorCharge(range, num(d.grow, 0));
  const power = clamp((range - config.reactorRange) / (config.reactorMaxRange - config.reactorRange), 0, 1);
  const beat = pulse(fx.time, REACTOR_PULSE_SECS);
  const color = full ? REACTOR_HOT : REACTOR_COLOR;
  const { x, y } = e;
  ctx.save();
  drawGlow(ctx, x, y, 42 + 12 * power + 5 * beat, color, 0.5 + 0.15 * power + 0.3 * beat);
  // Four lugs and the casing: not the outline of a round bomb.
  ctx.fillStyle = "#0b0e14";
  ctx.beginPath();
  ctx.arc(x, y, REACTOR_R + 1, 0, Math.PI * 2);
  ctx.fill();
  for (const [sx, sy] of [[1, 1], [1, -1], [-1, 1], [-1, -1]] as const) {
    const lx = x + sx * 13.5, ly = y + sy * 13.5;
    ctx.fillStyle = "#0b0e14";
    ctx.fillRect(lx - 4.5, ly - 4.5, 9, 9);
    ctx.fillStyle = "#c3ccd8";
    ctx.fillRect(lx - 3, ly - 3, 6, 6);
  }
  ctx.fillStyle = "#1a2029";
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(x, y, REACTOR_R, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = 0.6 + 0.4 * beat;
  ctx.stroke();
  ctx.globalAlpha = 1;
  // Core.
  const core = REACTOR_RING_R - 3;
  const g = ctx.createRadialGradient(x, y, 1, x, y, core);
  g.addColorStop(0, full ? "#ffa01a" : "#6cf02e");
  g.addColorStop(1, full ? "#a84a00" : "#1f7a10");
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(x, y, core, 0, Math.PI * 2);
  ctx.fill();
  drawGlow(ctx, x, y, core, color, 0.2 + 0.3 * beat);
  // Charge: a dark track and the part already filled.
  ctx.lineCap = "butt";
  ctx.lineWidth = 4;
  ctx.strokeStyle = full ? "#5a3000" : "#1c4a14";
  ctx.beginPath();
  ctx.arc(x, y, REACTOR_RING_R, 0, Math.PI * 2);
  ctx.stroke();
  if (share > 0) {
    ctx.strokeStyle = color;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(x, y, REACTOR_RING_R, -Math.PI / 2, -Math.PI / 2 + share * Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
  reactorMarks.push(range);
}

/** A ghost's bomb: purple with a skull, pulsing fast, on a lit tile: the only one it burns. */
function drawRevengeBomb(ctx: CanvasRenderingContext2D, e: Entity, fx: Fx): void {
  const beat = 0.5 + 0.5 * Math.sin(fx.time * 30);
  const r = e.r * (0.86 + 0.1 * beat);
  const x0 = e.x - C / 2, y0 = e.y - C / 2;
  ctx.save();
  ctx.globalAlpha = 0.55 + 0.15 * Math.sin(fx.time * 12); // slower than the bomb: a glow, not a flicker
  ctx.fillStyle = REVENGE_COLOR;
  ctx.fillRect(x0, y0, C, C);
  ctx.globalAlpha = 1;
  ctx.lineJoin = "round";
  for (const [color, w] of [[REVENGE_DARK, 8], [REVENGE_TEXT, 4]] as const) {
    ctx.strokeStyle = color;
    ctx.lineWidth = w;
    ctx.strokeRect(x0 + 1, y0 + 1, C - 2, C - 2);
  }
  drawGlow(ctx, e.x, e.y, r * 2, REVENGE_COLOR, 0.4 + 0.4 * beat);
  const g = ctx.createRadialGradient(e.x - r * 0.4, e.y - r * 0.4, r * 0.1, e.x, e.y, r);
  g.addColorStop(0, "#dcb0ff");
  g.addColorStop(0.45, REVENGE_COLOR);
  g.addColorStop(1, "#4a1580");
  ctx.fillStyle = g;
  ctx.strokeStyle = REVENGE_DARK;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(e.x, e.y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  drawSkull(ctx, e.x, e.y, r);
  ctx.restore();
}

/** Size of a spilled bomb, in bomb radii: swells as the fuse runs out. */
export function spillScale(fuse: number, fuseMax: number): number {
  return 1.3 - 0.15 * clamp(fuse / Math.max(1, fuseMax), 0, 1);
}

/** Radius (px) of the warning ring around a spilled bomb of radius `r`: closes onto the swollen bomb at fuse 0. */
export function spillRing(fuse: number, fuseMax: number, r: number = C * 0.38): number {
  const end = r * spillScale(0, fuseMax);
  return end + (SPILL_RING_R - end) * clamp(fuse / Math.max(1, fuseMax), 0, 1);
}

/** A bomb a knocked-out player spilled: in their colour with a white rim, flashing hot, inside a closing white ring. */
function drawSpillBomb(ctx: CanvasRenderingContext2D, e: Entity, fx: Fx): void {
  const d = dataOf(e);
  const fuseMax = Math.max(1, num(d.fuseMax, config.spillFuseTicks));
  const fuse = num(d.fuse, fuseMax);
  const r = e.r * spillScale(fuse, fuseMax);
  const owner = str(d.owner, "");
  const hot = (fx.time * SPILL_FLASHES) % 1 >= 0.5;
  const circle = (radius: number) => {
    ctx.beginPath();
    ctx.arc(e.x, e.y, radius, 0, Math.PI * 2);
  };
  ctx.save();
  ctx.globalAlpha = 0.6;
  ctx.fillStyle = SPILL_DARK;
  circle(SPILL_RING_R + 4);
  ctx.fill();
  ctx.globalAlpha = 1;
  const ring = spillRing(fuse, fuseMax, e.r);
  ctx.strokeStyle = spillColor(owner);
  ctx.lineWidth = 3;
  circle(Math.max(0, ring - 4));
  ctx.stroke();
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 5;
  circle(ring);
  ctx.stroke();
  if (hot) {
    const g = ctx.createRadialGradient(e.x, e.y, r * 0.35, e.x, e.y, r);
    g.addColorStop(0, "#ffffff");
    g.addColorStop(1, SPILL_HOT);
    ctx.fillStyle = g;
  } else ctx.fillStyle = owner ? playerColor(owner) : "#1f2638";
  ctx.lineWidth = 4;
  circle(r);
  ctx.fill();
  ctx.stroke();
  // The cap: still a bomb, not a ball.
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(e.x + r * 0.35, e.y - r * 1.2, r * 0.5, r * 0.4);
  ctx.restore();
}

/** The colour of everything a knocked-out player spills. */
function spillColor(victim: string): string {
  return victim ? playerColor(victim) : "#ffffff";
}

function spillBlastOf(e: Entity): SpillBlast {
  const d = dataOf(e);
  return { x: e.x, y: e.y, up: num(d.up, 0), down: num(d.down, 0), left: num(d.left, 0), right: num(d.right, 0), color: spillColor(str(d.spill, "")) };
}

/** Leaves a spilled bomb's blast to the overlay. */
function markSpillBlast(e: Entity, fx: Fx): void {
  const glow = spillGlows.get(e.id);
  if (!glow) spillBlastMarks.push({ blast: spillBlastOf(e), t: 1 - clamp(num(dataOf(e).ticksLeft, 0) / config.blastTicks, 0, 1) });
  else if (!glow.shown) {
    glow.shown = true;
    glow.t0 = fx.time;
  }
}

/** The outline of a blast's cross, all four arms in one path. */
function crossPath(ctx: CanvasRenderingContext2D, b: SpillBlast): void {
  const w = SPILL_HALF_W;
  const x0 = b.x - b.left * C - w, x1 = b.x + b.right * C + w, y0 = b.y - b.up * C - w, y1 = b.y + b.down * C + w;
  ctx.beginPath();
  ctx.moveTo(b.x - w, y0);
  for (const [x, y] of [
    [b.x + w, y0], [b.x + w, b.y - w], [x1, b.y - w], [x1, b.y + w], [b.x + w, b.y + w], [b.x + w, y1],
    [b.x - w, y1], [b.x - w, b.y + w], [x0, b.y + w], [x0, b.y - w], [b.x - w, b.y - w],
  ] as const) ctx.lineTo(x, y);
  ctx.closePath();
}

/**
 * Blasts of spilled bombs, each at its time `t` (0..1): a white-hot cross with a thick outline in the victim's colour and
 * a shockwave in that colour. The white goes first, so the players under it show again. Layer by layer, not blast by
 * blast: the bombs of one victim go off side by side, and no cross may hide the outline of the next.
 */
function drawSpillBlasts(ctx: CanvasRenderingContext2D, list: ReadonlyArray<{ blast: SpillBlast; t: number }>): void {
  ctx.save();
  ctx.lineJoin = "round";
  const line = (t: number) => clamp((1 - t) * 3, 0, 1); // solid until late: it has to stand out from fire
  for (const { blast, t } of list) {
    ctx.globalAlpha = 0.75 * line(t);
    ctx.strokeStyle = SPILL_DARK;
    ctx.lineWidth = 11;
    crossPath(ctx, blast);
    ctx.stroke();
  }
  for (const { blast, t } of list) {
    ctx.globalAlpha = clamp((0.75 - t) / 0.4, 0, 1);
    ctx.fillStyle = "#ffffff";
    crossPath(ctx, blast);
    ctx.fill();
  }
  for (const { blast, t } of list) {
    ctx.globalAlpha = line(t);
    ctx.strokeStyle = blast.color;
    ctx.lineWidth = 5;
    crossPath(ctx, blast);
    ctx.stroke();
  }
  for (const { blast, t } of list.slice(-1)) { // the newest only: several shockwaves at once hide the arena
    const end = (Math.max(blast.up, blast.down, blast.left, blast.right) + 1.2) * C; // past the tips
    const radius = C * 0.5 + (end - C * 0.5) * (1 - (1 - t) ** 2);
    for (const [color, w, alpha] of [[SPILL_DARK, 9, 0.6], [blast.color, 5, 1]] as const) {
      ctx.globalAlpha = alpha * line(t);
      ctx.strokeStyle = color;
      ctx.lineWidth = w;
      ctx.beginPath();
      ctx.arc(blast.x, blast.y, radius, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  ctx.restore();
}

/** Everything spilled, in arena coordinates over the finished frame: blasts, then bombs. */
function drawSpills(ctx: CanvasRenderingContext2D, fx: Fx): void {
  const blasts = spillBlastMarks.splice(0);
  for (const [id, glow] of spillGlows) {
    const t = (fx.time - glow.t0) / SPILL_GLOW_SECS;
    if (t >= 1) spillGlows.delete(id);
    else if (glow.shown) blasts.push({ blast: glow, t: Math.max(0, t) });
  }
  const bombs = spillBombMarks.splice(0);
  if (!blasts.length && !bombs.length) return;
  const origin = fx.camera.worldToScreen(0, 0);
  ctx.save();
  ctx.translate(origin.x, origin.y);
  ctx.scale(fx.camera.zoom, fx.camera.zoom);
  if (blasts.length) drawSpillBlasts(ctx, blasts);
  for (const e of bombs) drawSpillBomb(ctx, e, fx);
  ctx.restore();
}

/** Purple burst that fills its own cell and nothing else. */
function drawRevengeBlast(ctx: CanvasRenderingContext2D, e: Entity, fx: Fx): void {
  const life = clamp(num(dataOf(e).ticksLeft, 0) / config.blastTicks, 0, 1);
  const wob = 1 + 0.05 * Math.sin(fx.time * 40 + e.x);
  ctx.save();
  ctx.globalAlpha = 0.3 + 0.7 * life;
  drawGlow(ctx, e.x, e.y, C, REVENGE_COLOR, 0.7 * life);
  for (const [share, color] of [[1, "#8a1fe0"], [0.8, "#d65cff"], [0.52, REVENGE_LIGHT]] as const) {
    const w = share === 1 ? C : C * share * (0.5 + 0.5 * life) * wob; // the edge keeps to the cell: that is what burns
    ctx.fillStyle = color;
    roundRect(ctx, e.x - w / 2, e.y - w / 2, w, w, share === 1 ? 7 : w * 0.4);
    ctx.fill();
  }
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

/** Speed pickup: breathing cyan halo, rotating ring with sparkles, bright core and a lightning bolt. */
function drawSpeedPickup(ctx: CanvasRenderingContext2D, e: Entity, fx: Fx): void {
  const beat = pulse(fx.time, 1);
  const halo = 16 + 6 * beat;
  ctx.save();
  drawGlow(ctx, e.x, e.y, halo * 1.7, SPEED_COLOR, 0.7 + 0.3 * beat);
  ctx.fillStyle = SPEED_COLOR;
  ctx.globalAlpha = 0.3;
  ctx.beginPath();
  ctx.arc(e.x, e.y, halo, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = 1;
  // Three arcs turning around the core, a sparkle at the head of each.
  const third = (Math.PI * 2) / 3;
  ctx.strokeStyle = "#a8f4ff";
  ctx.lineWidth = 2;
  for (let k = 0; k < 3; k++) {
    const a = fx.time * 1.6 + k * third;
    ctx.beginPath();
    ctx.arc(e.x, e.y, 16, a - 1.3, a);
    ctx.stroke();
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(e.x + Math.cos(a) * 16, e.y + Math.sin(a) * 16, 2.4, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = "#0a86d8";
  ctx.beginPath();
  ctx.arc(e.x, e.y, 11.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = SPEED_COLOR;
  ctx.stroke();
  // Lightning bolt
  ctx.fillStyle = "#fffbd0";
  ctx.beginPath();
  ctx.moveTo(e.x + 3, e.y - 10);
  ctx.lineTo(e.x - 6, e.y + 1.5);
  ctx.lineTo(e.x - 0.5, e.y + 1.5);
  ctx.lineTo(e.x - 3, e.y + 10);
  ctx.lineTo(e.x + 6, e.y - 2);
  ctx.lineTo(e.x + 0.5, e.y - 2);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/** Shield pickup: a steel heater shield with a mint chevron. It blinks (slow and smooth) before it disappears. */
function drawShieldPickup(ctx: CanvasRenderingContext2D, e: Entity, fx: Fx): void {
  const ttl = num(dataOf(e).ttl, config.shieldTicks);
  const y = e.y + Math.sin(fx.time * 3 + e.x) * 2;
  // The blink deepens over its first half second, so it starts without a jump.
  const depth = 0.75 * clamp((SHIELD_BLINK_TICKS - ttl) / 8, 0, 1);
  ctx.save();
  ctx.globalAlpha = 1 - depth * (0.5 - 0.5 * Math.cos(fx.time * Math.PI * 2 * SHIELD_BLINK_HZ));
  drawGlow(ctx, e.x, y, C * 0.75, SHIELD_COLOR, 0.4 + 0.15 * pulse(fx.time, 1));
  ctx.lineJoin = "round";
  shieldPath(ctx, e.x, y, SHIELD_H);
  ctx.strokeStyle = SHIELD_DARK;
  ctx.lineWidth = 5;
  ctx.stroke();
  ctx.fillStyle = SHIELD_STEEL;
  ctx.fill();
  ctx.save();
  ctx.clip();
  ctx.fillStyle = SHIELD_SHADE;
  ctx.fillRect(e.x, y - SHIELD_H / 2, SHIELD_H, SHIELD_H);
  // Chevron across the field
  ctx.beginPath();
  ctx.moveTo(e.x - SHIELD_H / 2, y + 5);
  ctx.lineTo(e.x, y - 4);
  ctx.lineTo(e.x + SHIELD_H / 2, y + 5);
  ctx.lineJoin = "miter";
  ctx.strokeStyle = "#12b877";
  ctx.lineWidth = 6;
  ctx.stroke();
  ctx.restore();
  shieldPath(ctx, e.x, y, SHIELD_H - 2);
  ctx.strokeStyle = SHIELD_COLOR;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.restore();
}

export function drawEntity(ctx: CanvasRenderingContext2D, e: Entity, fx: Fx): void {
  if (e.kind === "player") drawPlayer(ctx, e, fx);
  else if (e.kind === "bomb") {
    if (dataOf(e).type === REVENGE_BOMB) drawRevengeBomb(ctx, e, fx);
    else if (dataOf(e).type === REACTOR_BOMB) drawReactor(ctx, e, fx);
    else if (dataOf(e).type === SPILL_BOMB) spillBombMarks.push(e);
    else drawBomb(ctx, e, fx);
  } else if (e.kind === "blast") {
    if (dataOf(e).revenge === true) drawRevengeBlast(ctx, e, fx);
    else if (dataOf(e).spill !== undefined) markSpillBlast(e, fx);
    else drawBlast(ctx, e, fx);
  }
  else if (e.kind === "pickup") {
    if (dataOf(e).type === SPEED_PICKUP) drawSpeedPickup(ctx, e, fx);
    else if (dataOf(e).type === SHIELD_PICKUP) drawShieldPickup(ctx, e, fx);
    else drawPickup(ctx, e, fx);
  }
}

export function nameStyle(e: Entity, _name: string, _fx: Fx): NameStyle {
  const d = dataOf(e);
  const dead = d.dead === true;
  if (dead && num(d.revenge, 0) > 0) {
    // Above the bomb the ghost holds.
    const gap = d.lead === true ? REVENGE_RING_GAP_LEAD : REVENGE_RING_GAP;
    return { color: "#ffffff", alpha: 0.9, dy: -(gap + 2 * REVENGE_ICON_R + REVENGE_FUSE_H + 3), size: 13 };
  }
  // The renderer's baseline is 6 px above the head; a living player's name sits on top of the bomb pips.
  return { color: "#ffffff", alpha: dead ? 0.4 : 1, dy: dead ? -2 : -(headroom(d) + 2 * PIP_R), size: 13 };
}

// --- snapshot effects ------------------------------------------------------------------------------------

const POPUP_SPOT = 1.5 * C; // one floating text per layer within this distance
const sameSpot = (p: Popup, x: number, y: number, layer?: Layer): boolean => p.layer === layer && Math.hypot(p.x - x, p.y - y) <= POPUP_SPOT;

/** A new text replaces the older ones of its layer around the same spot. */
function popup(x: number, y: number, text: string, color: string, fx: Fx, life = 1.4, size?: number, outline?: boolean, layer?: Layer): Popup {
  for (let i = popups.length - 1; i >= 0; i--) if (sameSpot(popups[i], x, y, layer)) popups.splice(i, 1);
  const p: Popup = { x, y, text, color, t0: fx.time, life, size, outline, layer };
  popups.push(p);
  if (popups.length > 40) popups.shift();
  return p;
}

/** One line of the event list in the HUD column of wide screens: who did what. */
interface News { who: string; text: string; color: string; t0: number }
const NEWS_SECS = 6;
const news: News[] = []; // newest last

function addNews(who: string, text: string, color: string, fx: Fx): void {
  news.push({ who, text, color, t0: fx.time });
  if (news.length > 12) news.shift();
}

/** "SPILL +N" over a knocked-out player whose `bombs` just fell; higher up when another one is close by (one on the same spot is replaced). */
function spillPopup(victim: Entity | undefined, bombs: readonly Entity[], color: string, fx: Fx): void {
  const at = victim ?? bombs[0];
  const x = centre(Math.floor(at.x / C)), y = centre(Math.floor(at.y / C)) - 48;
  const near = popups.filter((p) => p.layer === "spill" && !sameSpot(p, x, y, "spill") && fx.time - p.t0 < 1 && Math.abs(p.x - x) < 4 * C && Math.abs(p.y - y) < C);
  // Two heights for neighbours: when both are taken, the new text takes over from the oldest instead of growing a tower.
  let lift = [SPILL_TEXT_LIFT, SPILL_TEXT_LIFT + 32].find((l) => !near.some((p) => p.lift === l));
  if (lift === undefined) {
    lift = near[0].lift;
    popups.splice(popups.indexOf(near[0]), 1);
  }
  Object.assign(popup(x, y, `SPILL +${bombs.length}`, color, fx, 1.8, 28, true, "spill"), { lift, rank: 2 });
}

/** The bomb count of a finished chain, on the cell of its first bomb. A lone bomb is no chain: its cell shows none. */
function chainBadge(cx: number, cy: number, n: number, fx: Fx): void {
  if (cx < 0 || cy < 0) return; // no origin
  const key = `${cx},${cy}`;
  chainBadges.delete(key); // so the replacement is the newest again
  if (n < 2) return;
  chainBadges.set(key, { x: centre(cx), y: centre(cy), n, t0: fx.time });
  if (chainBadges.size > 40) for (const oldest of chainBadges.keys()) { chainBadges.delete(oldest); break; }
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

/** A shield left the field. Whoever stands there and carries one only now took it; else it ran out, or sank. */
function shieldGone(e: Entity, prev: Readonly<Ents>, next: Readonly<Ents>, fx: Fx): void {
  const taker = Object.values(next).find((p) =>
    p.kind === "player" && Math.abs(p.x - e.x) <= C / 2 && Math.abs(p.y - e.y) <= C / 2 &&
    dataOf(p).shield === true && prev[p.id] !== undefined && dataOf(prev[p.id]).shield !== true);
  if (taker) {
    fx.particles.emit({ x: e.x, y: e.y, count: 22, color: SHIELD_COLOR, speed: 170, life: 0.55, size: 4, drag: 3 });
    if (taker.id === fx.me) fx.sfx.play("pickup");
  } else if (num(dataOf(e).ttl, Infinity) <= 5) {
    fx.particles.emit({ x: e.x, y: e.y, count: 5, color: SHIELD_SHADE, speed: 35, life: 0.35, size: 2.5, drag: 2, additive: false });
  }
}

export function onSnapshot(prev: Readonly<Ents> | null, next: Readonly<Ents>, fx: Fx): void {
  latest = next as Ents;
  slots.sync(Object.values(next).filter((e) => e.kind === "player").map((e) => e.id));
  latestAt = fx.time;
  for (const m of [shoveDirs, splashStart, shatters]) for (const id of m.keys()) if (!next[id]) m.delete(id);
  liveBombs.clear();
  chainLeadId = null;
  for (const e of Object.values(next)) {
    if (e.kind === "player" && dataOf(e).lead === true) chainLeadId = e.id;
    // Revenge and spilled bombs use up none of the owner's, and the reactor has no owner.
    const type = dataOf(e).type;
    if (e.kind !== "bomb" || type === REVENGE_BOMB || type === REACTOR_BOMB || type === SPILL_BOMB) continue;
    const owner = str(dataOf(e).owner, "");
    liveBombs.set(owner, (liveBombs.get(owner) ?? 0) + 1);
  }
  if (!prev) return;
  const pr = dataOf(prev["round"]), nr = dataOf(next["round"]);
  if (pr.phase !== "results" && nr.phase === "results") {
    const wid = str(nr.winner, "");
    const wEnt = next[wid];
    if (wEnt) fx.particles.emit({ x: wEnt.x, y: wEnt.y, count: 70, color: "#ffd54a", speed: 240, life: 1.3, size: 3, drag: 2 });
    fx.sfx.play(wid && wid === fx.me ? "win" : "powerup");
  }
  if (pr.phase === "results" && nr.phase === "play") { popups.length = 0; news.length = 0; chainBadges.clear(); spillGlows.clear(); shatters.clear(); flashStart = -Infinity; pressureStart = -Infinity; chainHits.length = 0; }
  if (nr.phase === "play" && pr.round === nr.round && num(nr.level, 0) > num(pr.level, Infinity)) pressureStart = fx.time;

  // Broken bricks: debris where a block turned into floor.
  const t0 = tilesOf(prev["round"]), t1 = tilesOf(next["round"]);
  if (t0 && t1 && pr.round === nr.round) {
    for (let i = 0; i < t1.length; i++) {
      if (t0[i] === t1[i] || t1[i] !== ".") continue;
      const x = centre(i % COLS), y = centre(Math.floor(i / COLS));
      fx.particles.emit({ x, y, count: 14, color: "#ff9a4d", speed: 140, life: 0.7, size: 3, drag: 3, gravity: 200, additive: false });
    }
  }

  const spilled = new Map<string, Entity[]>(); // bombs that fell just now, by the player who held them
  for (const e of Object.values(next)) {
    if (prev[e.id]) continue;
    if (e.kind === "bomb" && dataOf(e).type === SPILL_BOMB) {
      const owner = str(dataOf(e).owner, "");
      fx.particles.emit({ x: e.x, y: e.y, count: 12, color: owner ? playerColor(owner) : DUST_COLOR, speed: 190, life: 0.3, lifeJitter: 0.3, size: 4, drag: 3 });
      spilled.set(owner, [...(spilled.get(owner) ?? []), e]);
      continue; // it fell: nobody placed it, so no click
    }
    if (e.kind === "bomb" && dataOf(e).type !== REACTOR_BOMB && str(dataOf(e).owner, "") === fx.me) fx.sfx.play("click", { volume: 0.6 });
    if (e.kind === "pickup" && dataOf(e).type === SPEED_PICKUP) {
      fx.particles.emit({ x: e.x, y: e.y, count: 28, color: SPEED_COLOR, speed: 170, life: 0.7, size: 4, drag: 3 });
    }
    if (e.kind === "blast") {
      const d = dataOf(e);
      const vol = nearMe(next, e.x, e.y, fx);
      if (d.revenge === true) {
        fx.sfx.play("explode", { volume: 0.7 * vol, pitch: 1.4 });
        fx.particles.emit({ x: e.x, y: e.y, count: 24, color: REVENGE_COLOR, speed: 130, life: 0.5, size: 4, drag: 3 });
        continue;
      }
      if (d.spill !== undefined) {
        const blast = spillBlastOf(e);
        spillGlows.set(e.id, { ...blast, t0: fx.time, shown: false });
        fx.sfx.play("explode", { volume: Math.min(1, 1.3 * vol), pitch: 0.55 }); // deeper than any other
        fx.camera.shake(5 + 3 * vol, 0.3);
        fx.particles.emit({ x: e.x, y: e.y, count: 30, color: blast.color, speed: 260, life: 0.6, size: 4, drag: 3 });
        continue;
      }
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

  for (const [owner, bombs] of spilled) spillPopup(next[owner], bombs, spillColor(owner), fx);

  // A sliding bomb ran into something: dust at the side that hit. Not for one that was blocked before it moved,
  // nor for one about to go off anyway.
  for (const e of Object.values(next)) {
    const q = e.kind === "bomb" ? prev[e.id] : undefined;
    if (!q) continue;
    const a = dataOf(q), b = dataOf(e);
    const was = num(a.slide, 0);
    if (was <= 0 || was >= config.bombSlideTicks || num(b.slide, 0) > 0 || num(b.fuse, 0) <= 1) continue;
    fx.particles.emit({
      x: e.x + num(a.dx, 0) * e.r, y: e.y + num(a.dy, 0) * e.r, count: 9, color: DUST_COLOR,
      speed: 55, life: 0.5, size: 3.5, drag: 2, additive: false,
    });
    if (str(b.owner, "") === fx.me) fx.sfx.play("click", { volume: 0.25, pitch: 0.6 });
  }

  for (const e of Object.values(prev)) {
    if (e.kind !== "pickup" || next[e.id]) continue;
    if (dataOf(e).type === SHIELD_PICKUP) {
      if (pr.round === nr.round) shieldGone(e, prev, next, fx);
      continue;
    }
    const speed = dataOf(e).type === SPEED_PICKUP;
    // Collected (not burnt): somebody stands on it now.
    for (const p of Object.values(next)) {
      if (p.kind !== "player" || Math.abs(p.x - e.x) > C / 2 || Math.abs(p.y - e.y) > C / 2) continue;
      if (speed) {
        // Only the collector is boosted; a round reset clears the pickup and every boost.
        if (num(dataOf(p).boost, 0) <= 0) continue;
        fx.particles.emit({ x: e.x, y: e.y, count: 26, color: SPEED_COLOR, speed: 200, life: 0.6, size: 4, drag: 3 });
        if (p.id === fx.me) { fx.sfx.play("pickup"); popup(e.x, e.y - 30, "SPEED +30%", SPEED_COLOR, fx, 1.4, 18, true); }
        break;
      }
      fx.particles.emit({ x: e.x, y: e.y, count: 16, color: "#ffcf5a", speed: 120, life: 0.5, size: 3, drag: 3 });
      if (p.id === fx.me) { fx.sfx.play("pickup"); popup(e.x, e.y - 30, "BLAST +1", "#ffcf5a", fx); }
      break;
    }
  }

  for (const p of Object.values(next)) {
    if (p.kind !== "player") continue;
    const q = prev[p.id];
    if (!q) continue;
    const a = dataOf(q), b = dataOf(p);
    const mine = p.id === fx.me;
    // `shoved` only counts down, so a value that did not drop is a new push.
    const push = num(b.shoved, 0);
    if (push > 0 && push >= num(a.shoved, 0)) {
      const dx = p.x - q.x, dy = p.y - q.y;
      if (dx === 0 && dy === 0) shoveDirs.delete(p.id);
      else if (Math.abs(dx) >= Math.abs(dy)) shoveDirs.set(p.id, { dx: Math.sign(dx), dy: 0 });
      else shoveDirs.set(p.id, { dx: 0, dy: Math.sign(dy) });
    }
    if (pr.round === nr.round && num(b.shieldSeq, 0) > num(a.shieldSeq, 0)) {
      shatters.set(p.id, { x: p.x, y: p.y, r: p.r + SHIELD_GAP, seq: num(b.shieldSeq, 0), t0: fx.time, shown: false });
      fx.sfx.play("hit", { volume: mine ? 1 : 0.45 * nearMe(next, p.x, p.y, fx), pitch: 1.6 });
      if (mine) fx.camera.shake(5, 0.25);
    }
    if (num(b.deaths, 0) > num(a.deaths, 0)) {
      fx.particles.emit({ x: p.x, y: p.y, count: 40, color: playerColor(p.id), speed: 220, life: 0.9, size: 3, drag: 2 });
      fx.sfx.play(mine ? "die" : "hurt", { volume: mine ? 1 : 0.45 * nearMe(next, p.x, p.y, fx) });
      if (mine) fx.camera.shake(12, 0.5);
      const killer = str(b.killer, "");
      const splash = b.drowned === true && killer !== ""; // "SPLASH!" is above the name: stack the popups over it
      if (killer) {
        popup(p.x, p.y - (splash ? 66 : 48), `+1 ${fx.names?.[killer] ?? "player"}`, playerColor(killer), fx, 1.5, 22, true);
      } else {
        popup(p.x, p.y - 30, "KO!", "#ff6b6b", fx);
      }
      const killerEnt = killer ? next[killer] : undefined;
      if (killer && killerEnt && num(dataOf(killerEnt).chain, 0) >= 2) {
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
    if (pr.round === nr.round && b.dead === true && a.dead !== true && num(a.koRange, 0) > 0 && num(b.koRange, 0) === 0) {
      popup(p.x, p.y + 32, "STREAK LOST", STREAK_LOST_COLOR, fx, 1.2, 14, true); // below the ghost: the KO popups rise above it
    }
    const koUp = num(b.ko, 0) > num(a.ko, 0);
    // A knockout hands over a bomb too, but has its own popup.
    const bombUp = !koUp && pr.round === nr.round && num(b.bombs, 0) > num(a.bombs, Infinity);
    if (bombUp) {
      popup(p.x, p.y - 52, "+1 BOMB", "#ffb02e", fx, 1.2, 18, true);
    }
    // Every viewer sees who scored. A round reset drops scores to 0, so its gain is negative.
    const gain = num(b.score, 0) - num(a.score, 0);
    if (gain > 0) scoreFountain(p, gain, fx);
    if (koUp) {
      popup(p.x, p.y - 30, `+${num(b.ko, 0) - num(a.ko, 0)} KO`, "#ffd54a", fx);
      if (mine) fx.sfx.play("coin");
      const kos = num(b.ko, 0) - num(a.ko, 0);
      const victims = Object.values(next).filter((v) => v.kind === "player" && prev[v.id] && num(dataOf(v).deaths, 0) > num(dataOf(prev[v.id]).deaths, 0) && dataOf(v).killer === p.id);
      addNews(p.id, kos > 1 ? `KO x${kos}` : victims.length === 1 ? `KO ${fx.names?.[victims[0].id] ?? "player"}` : "KO", "#ffd54a", fx);
      const cells = num(b.koRange, 0) - num(a.koRange, 0);
      if (cells > 0) popup(p.x, streakPopupY(p, b), `BLAST +${cells}`, STREAK_TEXT, fx, 2, 24, true, "top");
      else if (num(b.range, 0) >= config.koRangeMax) popup(p.x, streakPopupY(p, b), "MAX BLAST", STREAK_TEXT, fx, 2, 24, true, "top");
    }
    if (pr.round === nr.round && num(b.chainSeq, 0) > num(a.chainSeq, 0)) {
      chainBadge(num(b.chainCx, -1), num(b.chainCy, -1), num(b.chain, 0), fx);
    }
    if (a.dead === true && b.dead !== true && mine) fx.sfx.play("powerup", { volume: 0.5 });
    // The bounty takes the place of the "+N KO" popup of the same moment, and a stolen chain that of the bounty.
    if (num(b.bountySeq, 0) > num(a.bountySeq, 0)) {
      popup(p.x, p.y - 84, `+${config.leaderBountyPoints} LEADER KO! x${config.leaderHuntFactor}`, LEADER_COLOR, fx, 2, 24, true).rank = 6;
      addNews(p.id, `LEADER KO +${config.leaderBountyPoints}`, LEADER_COLOR, fx);
      fx.particles.emit({ x: p.x, y: p.y, count: 30, color: LEADER_COLOR, speed: 220, life: 0.8, size: 4, drag: 2 });
      if (mine) fx.sfx.play("powerup");
    }
    if (pr.round === nr.round && num(b.stealSeq, 0) > num(a.stealSeq, 0)) {
      popup(p.x, p.y - 110, `+${num(b.steal, 1)} CHAIN STOLEN`, LEADER_COLOR, fx, 2, 22, true).rank = 5;
      addNews(p.id, `STOLE CHAIN +${num(b.steal, 1)}`, LEADER_COLOR, fx);
    }
    if (num(b.revengeSeq, 0) > num(a.revengeSeq, 0)) {
      // Under the bomb's tile: the popups of the knockout a moment ago are still rising above it.
      popup(centre(Math.floor(p.x / C)), centre(Math.floor(p.y / C)) + C / 2 + 16, "REVENGE!", REVENGE_TEXT, fx, 1.4, 24, true, "top").rank = 1;
    }
    if (num(b.unhitSeq, 0) > num(a.unhitSeq, 0)) {
      popup(p.x, p.y - 84, `+${config.leaderUnhitPoints} UNTOUCHED`, "#ff6b81", fx, 2, 20, true).rank = 3;
      addNews(p.id, `UNTOUCHED +${config.leaderUnhitPoints}`, "#ff6b81", fx);
      if (mine) fx.sfx.play("powerup");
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
  const bombs = list.filter((e) => e.kind === "bomb" && dataOf(e).type !== REACTOR_BOMB && dataOf(e).type !== SPILL_BOMB); // the reactor just stands there; a spilled bomb is gone before the camera arrives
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

const POPUP_GAP = 25; // px between two popups of the same moment
const POPUP_MAX_PUSH = 80; // px a popup may move up to find a free place

const POPUP_LARGE = 20; // px font size from which a popup counts as large
const HEADLINE_SECS = 0.8; // a large popup stays at least this long before the next one takes over
let headline: Popup | null = null;

/** Wide screens list the events beside the arena, so the field keeps a single large popup: the most important one. */
function keepOneLarge(fx: Fx): void {
  const large = popups.filter((p) => (p.size ?? 0) >= POPUP_LARGE);
  if (headline && !large.includes(headline)) headline = null;
  if (!headline || fx.time - headline.t0 >= HEADLINE_SECS) {
    const newer = large.filter((p) => p !== headline).sort((a, b) => (b.rank ?? 0) - (a.rank ?? 0) || b.t0 - a.t0);
    headline = newer[0] ?? headline;
  }
  for (const p of large) if (p !== headline) popups.splice(popups.indexOf(p), 1);
}

/**
 * Keeps popups readable where many things happen at once: a new popup removes older ones it would cover,
 * and those of the same moment stack upwards.
 */
function declutterPopups(ctx: CanvasRenderingContext2D, fx: Fx): void {
  if (wideLayout(fx.camera.viewW, fx.camera.viewH)) keepOneLarge(fx);
  const z = fx.camera.zoom;
  const placed: Array<{ x: number; y: number; w: number; t0: number }> = [];
  // "SPILL +N" keeps its place: rising popups that would run into it go.
  for (const p of popups) if (p.layer === "spill") {
    ctx.font = popupFont(p);
    placed.push({ x: p.x * z, y: p.y * z - (fx.time - p.t0) * POPUP_RISE - (p.lift ?? 0), w: ctx.measureText(p.text).width, t0: -1 });
  }
  const order = popups.filter((p) => !p.layer).sort((a, b) => b.t0 - a.t0 || b.y - a.y);
  for (const p of order) {
    ctx.font = popupFont(p);
    const w = ctx.measureText(p.text).width;
    const rise = (fx.time - p.t0) * POPUP_RISE;
    const hit = () => placed.find((q) => Math.abs(q.x - p.x * z) < (q.w + w) / 2 + 4 && Math.abs(q.y - (p.y * z - rise - (p.push ?? 0))) < POPUP_GAP);
    let q = hit();
    while (q && q.t0 === p.t0 && (p.push ?? 0) < POPUP_MAX_PUSH) {
      // Always at least 1 px up: rounding or two neighbours could otherwise send it back and forth forever.
      p.push = Math.max((p.push ?? 0) + 1, p.y * z - rise - q.y + POPUP_GAP);
      q = hit();
    }
    if (q) popups.splice(popups.indexOf(p), 1);
    else placed.push({ x: p.x * z, y: p.y * z - rise - (p.push ?? 0), w, t0: p.t0 });
  }
  // The large ones: "SPILL +N" first, then "BLAST +1" and "REVENGE!". The newest one wins its place, the others go.
  const large = popups.filter((p) => p.layer).sort((a, b) => Number(b.layer === "spill") - Number(a.layer === "spill") || b.t0 - a.t0);
  const kept: Array<{ x: number; y: number; w: number }> = [];
  for (const p of large) {
    ctx.font = popupFont(p);
    const w = ctx.measureText(p.text).width;
    const x = p.x * z, y = p.y * z - (p.lift ?? 0) - (p.layer === "spill" ? (fx.time - p.t0) * POPUP_RISE : 0);
    if (kept.some((q) => Math.abs(q.x - x) < (q.w + w) / 2 && Math.abs(q.y - y) < POPUP_GAP + 3)) popups.splice(popups.indexOf(p), 1);
    else kept.push({ x, y, w });
  }
}

/** The rest of the HUD column on wide screens: the fuse countdown, then what just happened, newest first. */
function drawColumn(ctx: CanvasRenderingContext2D, rd: RoundData, fx: Fx, x: number, y: number, w: number, name: (id: string) => string): void {
  ctx.save();
  ctx.textBaseline = "middle";
  if (typeof rd.level === "number" && typeof rd.fuse === "number" && typeof rd.nextIn === "number") {
    const t = pressureTimer(rd.level, rd.fuse, rd.nextIn, rd.ticksLeft);
    const text = t.digits === null ? t.caption : rd.level > 0 ? `${t.caption} · NEXT ${t.digits}` : `${t.caption} ${t.digits}`;
    ctx.textAlign = "center";
    ctx.font = "bold 13px Geist, system-ui, sans-serif";
    panel(ctx, x, y, w, 24, 0.75);
    ctx.fillStyle = t.urgent ? PRESSURE_URGENT_COLOR : "#ffffff";
    ctx.fillText(text, x + w / 2, y + 12.5, w - 12);
    y += 32;
  }
  ctx.textAlign = "left";
  ctx.font = "bold 13px Geist, system-ui, sans-serif";
  const bottom = fx.camera.viewH - 50; // the vote chip of the overlay sits at the bottom left
  for (let i = news.length - 1; i >= 0 && y + 20 <= bottom; i--) {
    const n = news[i];
    const left = NEWS_SECS - (fx.time - n.t0);
    if (left <= 0) break;
    ctx.globalAlpha = clamp(left, 0, 1);
    const who = fitText(ctx, name(n.who), w * 0.45);
    outlined(ctx, who, x + 6, y + 10, playerColor(n.who), 3);
    const from = x + 12 + ctx.measureText(who).width;
    outlined(ctx, fitText(ctx, n.text, x + w - from), from, y + 10, n.color, 3);
    y += 20;
  }
  ctx.restore();
}

/** Popups float up from where they happened and fade; `top` ones stay where they are; those of a layer fade late. */
function drawPopups(ctx: CanvasRenderingContext2D, fx: Fx, layer?: Layer): void {
  for (let i = popups.length - 1; i >= 0; i--) {
    const p = popups[i];
    if (p.layer !== layer) continue;
    const age = fx.time - p.t0;
    const left = 1 - age / (p.life ?? 1.4);
    const s = fx.camera.worldToScreen(p.x, p.y);
    ctx.globalAlpha = clamp(layer ? left * 2.5 : left, 0, 1);
    let py = s.y - (layer === "top" ? 0 : age * POPUP_RISE + (p.push ?? 0)) - (p.lift ?? 0);
    if (layer === "spill") {
      // Never under the timer and the sink countdown nor cut off at the side: it names what just happened.
      const wide = wideLayout(fx.camera.viewW, fx.camera.viewH); // there the HUD is left of the arena
      const free = wide ? 0 : fx.camera.worldToScreen(0, C).y + 16;
      const lift = p.lift ?? 0;
      if (s.y - lift < free + 28) py = fx.camera.worldToScreen(p.x, p.y + 48).y + 74 + (lift - SPILL_TEXT_LIFT) - age * 14; // top rows: under the bomb instead
      const minX = (wide ? fx.camera.worldToScreen(0, 0).x : 0) + 72;
      s.x = clamp(s.x, minX, Math.max(minX, fx.camera.viewW - 72));
    }
    ctx.font = popupFont(p);
    if (p.outline) {
      ctx.lineJoin = "round";
      ctx.lineWidth = layer ? 6 : 5;
      ctx.strokeStyle = layer === "top" ? REVENGE_DARK : "rgba(0,0,0,0.85)";
      ctx.strokeText(p.text, s.x, py);
    } else {
      ctx.fillStyle = "rgba(0,0,0,0.6)";
      ctx.fillText(p.text, s.x + 1, py + 1);
    }
    ctx.fillStyle = p.color;
    ctx.fillText(p.text, s.x, py);
  }
}

/** Chain numbers: plain white, still, solid until they fade at the end. */
function drawChainBadges(ctx: CanvasRenderingContext2D, fx: Fx): void {
  ctx.font = `bold ${config.chainBadgePx}px Geist, system-ui, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";
  ctx.lineWidth = 5;
  ctx.strokeStyle = "#0b0e14";
  ctx.fillStyle = "#ffffff";
  for (const [key, b] of chainBadges) {
    const left = config.chainBadgeSecs - (fx.time - b.t0);
    if (left <= 0) { chainBadges.delete(key); continue; }
    const s = fx.camera.worldToScreen(b.x, b.y);
    ctx.globalAlpha = clamp(left / BADGE_FADE_SECS, 0, 1);
    ctx.strokeText(String(b.n), s.x, s.y);
    ctx.fillText(String(b.n), s.x, s.y);
  }
  ctx.globalAlpha = 1;
}

/** Fuse ticks as seconds to the nearest quarter: "2.0s", "1.75s", "1.5s". */
function fuseText(ticks: number): string {
  const quarters = Math.round((ticks / config.tickHz) * 4);
  return `${(quarters / 4).toFixed(quarters % 2 === 0 ? 1 : 2)}s`;
}

const pressureBlast = (level: number) => Math.max(0, level - 1) * config.pressureRangeStep;

/** What the centre-screen timer says. `digits` is null when no further step comes this round. */
export function pressureTimer(level: number, fuseTicks: number, nextIn: number, ticksLeft: number): { digits: string | null; caption: string; sub: string | null; urgent: boolean } {
  const blast = pressureBlast(level);
  const now = `FUSE ${fuseText(fuseTicks)}${blast > 0 ? ` · BLAST +${blast}` : ""}`;
  if (nextIn <= 0 || nextIn > ticksLeft) return { digits: null, caption: now, sub: null, urgent: false };
  const secs = Math.ceil(nextIn / config.tickHz);
  return {
    digits: secs >= 60 ? `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}` : String(secs),
    caption: level > 0 ? now : "SHORT FUSES IN",
    sub: level > 0 ? "NEXT STEP" : null,
    urgent: secs <= PRESSURE_URGENT_SECS,
  };
}

/** The font size at which `text` is at most `maxW` wide, `px` if it already is. */
function fitPx(ctx: CanvasRenderingContext2D, text: string, px: number, maxW: number): number {
  ctx.font = `bold ${px}px Geist, system-ui, sans-serif`;
  const w = ctx.measureText(text).width;
  return w > maxW ? Math.max(1, Math.floor((px * maxW) / w)) : px;
}

/** One centred, outlined line; shrunk to fit the screen. */
function centreText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, px: number, maxW: number, color: string, alpha: number): void {
  ctx.font = `bold ${fitPx(ctx, text, px, maxW)}px Geist, system-ui, sans-serif`;
  ctx.globalAlpha = clamp(alpha, 0, 1);
  ctx.lineJoin = "round";
  ctx.lineWidth = px > 30 ? 5 : 3;
  ctx.strokeStyle = "#0b0e14";
  ctx.strokeText(text, x, y);
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

const pressurePx = (W: number, H: number) => Math.round(config.pressureTimerPx * (W < 700 || H < 500 ? 2 / 3 : 1));

/**
 * Announces a new pressure level for a moment. Never in the middle of the screen: that is where the player is.
 * `area` is the free part of the upper screen: centred on x, at most maxW wide, between top and bottom, best around y.
 */
function drawPressureNews(ctx: CanvasRenderingContext2D, rd: RoundData, fx: Fx, area: { x: number; maxW: number; top: number; bottom: number; y: number }): void {
  const age = fx.time - pressureStart;
  if (!(rd.level > 0) || typeof rd.fuse !== "number" || age < 0 || age >= config.pressureFlashSeconds) return;
  const W = fx.camera.viewW, H = fx.camera.viewH;
  const bottom = Math.min(area.bottom, H / 2 - pressurePx(W, H) * 0.5 - 20); // above the centre timer's caption
  const alpha = PRESSURE_NEWS_ALPHA * clamp((config.pressureFlashSeconds - age) / PRESSURE_FADE_SECS, 0, 1);
  const blast = pressureBlast(rd.level);
  const fuse = fuseText(rd.fuse);
  const head = rd.level === 1 ? "SHORT FUSES!" : `FUSE ${fuse}`;
  const more = blast > 0 ? `BLAST +${blast}` : fuse;
  const oneLine = H < 500; // no height for two
  const text = oneLine ? `${head} ${more}` : head;
  const fit = fitPx(ctx, text, oneLine ? 28 : Math.round(pressurePx(W, H) * 0.7), area.maxW);
  const size = oneLine ? fit : Math.max(24, Math.min(fit, Math.floor((bottom - area.top) / 1.7))); // two lines in the height there is
  const height = size * (oneLine ? 1 : 1.7);
  const y = Math.max(area.top + size / 2, area.y);
  if (y - size / 2 + height > bottom) return; // no room: the centre timer's caption still names the level
  ctx.save();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  centreText(ctx, text, area.x, y, size, area.maxW, PRESSURE_COLOR, alpha);
  if (!oneLine) centreText(ctx, more, area.x, y + size * 0.9, Math.round(size * 0.6), area.maxW, "#ffffff", alpha);
  ctx.restore();
}

/** Fuse pressure in the middle of the screen: a see-through countdown to the next step. */
function drawPressureTimer(ctx: CanvasRenderingContext2D, rd: Record<string, unknown>, fx: Fx): void {
  if (rd.phase !== "play" || typeof rd.level !== "number" || typeof rd.fuse !== "number" || typeof rd.nextIn !== "number") return;
  const { level, fuse, nextIn } = rd as unknown as RoundData;
  const W = fx.camera.viewW, H = fx.camera.viewH;
  if (wideLayout(W, H)) return; // there it is a line in the HUD column
  const x = W / 2, y = H / 2, maxW = W - 32;
  const px = pressurePx(W, H);
  ctx.save();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  const t = pressureTimer(level, fuse, nextIn, num(rd.ticksLeft, 0));
  const small = 0.45;
  if (t.digits === null) {
    if (level > 0) centreText(ctx, t.caption, x, y, 18, maxW, "#ffffff", small);
    ctx.restore();
    return;
  }
  const hole = !t.urgent && (latest[REACTOR_ID] !== undefined || num(rd.reactorIn, 0) > 0);
  if (hole) {
    // The calm digits stay off the reactor, or its respawn marker: both sit in the middle of the arena.
    const s = fx.camera.worldToScreen(centre(REACTOR_CX), centre(REACTOR_CY));
    ctx.beginPath();
    ctx.rect(0, 0, W, H);
    ctx.arc(s.x, s.y, (REACTOR_R + 4) * fx.camera.zoom, 0, Math.PI * 2);
    ctx.clip("evenodd");
  }
  let size = px, alpha: number = config.pressureTimerAlpha;
  if (t.urgent) {
    // One beat per second, strongest when the number changes.
    const left = nextIn / config.tickHz - (fx.time - latestAt);
    const beat = (1 - (Math.ceil(left) - left)) ** 2;
    size = Math.round(px * (1 + 0.12 * beat));
    alpha = 0.4 + 0.2 * beat; // never as faint as the calm digits: red gets lost on brick
  }
  centreText(ctx, t.digits, x, y, size, maxW, t.urgent ? PRESSURE_URGENT_COLOR : "#ffffff", alpha);
  centreText(ctx, t.caption, x, y - px * 0.5 - 8, 18, maxW, "#ffffff", small);
  if (t.sub) centreText(ctx, t.sub, x, y + px * 0.5 + 6, 16, maxW, "#ffffff", small);
  ctx.restore();
}

export function drawOverlay(ctx: CanvasRenderingContext2D, fx: Fx): void {
  const W = fx.camera.viewW;
  const H = fx.camera.viewH;
  const rd = dataOf(latest["round"]);
  const players = Object.values(latest).filter((e) => e.kind === "player");
  const name = (id: string) => fx.names?.[id] ?? "player";
  const score = (e: Entity) => num(dataOf(e).score, 0);
  const fmt = (s: number) => String(Math.floor(s)); // half points count for the ranking, but read as noise on screen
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
  drawPressureTimer(ctx, rd, fx); // under popups, chain numbers and the rest of the HUD
  ctx.globalAlpha = 1;
  for (const range of reactorMarks) {
    const s = fx.camera.worldToScreen(centre(REACTOR_CX), centre(REACTOR_CY));
    reactorNumber(ctx, range, s.x, s.y, REACTOR_NUMBER_PX * fx.camera.zoom);
  }
  reactorMarks.length = 0;

  for (let i = popups.length - 1; i >= 0; i--) if (fx.time - popups[i].t0 > (popups[i].life ?? 1.4)) popups.splice(i, 1);
  declutterPopups(ctx, fx);
  drawShatters(ctx, fx);
  ctx.globalAlpha = 1;
  for (const m of streakMarks) {
    const s = fx.camera.worldToScreen(m.x, m.y);
    drawStreakPips(ctx, s.x, s.y, m.n, fx.camera.zoom);
  }
  streakMarks.length = 0;
  drawPopups(ctx, fx);
  // Over the other popups: the bombs of the armed ghosts, then "REVENGE!".
  ctx.globalAlpha = 1;
  for (const m of ghostMarks) {
    const s = fx.camera.worldToScreen(m.x, m.y);
    ctx.save();
    ctx.translate(s.x, s.y);
    ctx.scale(fx.camera.zoom, fx.camera.zoom);
    drawGhostMark(ctx, 0, 0, fx.time);
    ctx.restore();
  }
  ghostMarks.length = 0;
  drawPopups(ctx, fx, "top");
  drawChainBadges(ctx, fx);
  drawSpills(ctx, fx);
  drawPopups(ctx, fx, "spill");
  ctx.globalAlpha = 1;

  // Timer and scoreboard: beside or above the arena, never on it.
  const layout = hudLayout(W, H);
  const wide = layout.mode === "column";
  const py = layout.timer.y;
  const play = rd.phase !== "results";
  const secs = Math.max(0, Math.ceil(num(rd.ticksLeft, 0) / config.tickHz));
  const timer = play ? `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}` : "RESULTS";
  const myRank = me ? ranked.findIndex((p) => p.id === me.id) + 1 : 0;
  const sub = me ? `Score ${fmt(score(me))} · #${myRank} of ${ranked.length}` : `Round ${num(rd.round, 1)} · ${players.length} bombers`;
  // What the local player holds right now takes the place of the score line.
  const boost = me && play && dataOf(me).dead !== true ? num(dataOf(me).boost, 0) : 0;
  ctx.font = "600 13px Geist, system-ui, sans-serif"; // hudTimer's, whose panel grows with this line
  const line = fitText(ctx, boost > 0 ? `SPEED ${(boost / config.tickHz).toFixed(1)}s` : sub, layout.timer.w - 28);
  // The local player always sees their own row: when they are further down it takes the last place.
  const top = ranked.slice(0, layout.board.rows);
  const meBelow = me !== undefined && myRank > top.length;
  if (me && meBelow) top[top.length - 1] = me;
  const hasBoard = top.length > 0 && play;
  const timerX = wide || hasBoard ? layout.timer.x + layout.timer.w / 2 : W / 2;
  const timerH = hudTimer(ctx, timerX, py, timer, line, {
    urgent: play && secs <= 10, subColor: boost > 0 ? SPEED_COLOR : undefined,
  });

  let boardBottom = 0;
  if (hasBoard) {
    const { x: bx, y: by, w: bw } = layout.board;
    const bh = hudBoard(ctx, bx, by, bw, "SCORE", top.map((p, i) => ({
      name: meBelow && p === me ? `${myRank}. ${name(p.id)}` : name(p.id), value: fmt(score(p)), color: playerColor(p.id), me: p.id === fx.me, dim: dataOf(p).dead === true, leader: i === 0 && score(p) > 0,
      // The chain leader (the bounty target) wears the same red ring as in the arena.
      icon: dataOf(p).lead === true ? (g, x, y, r) => {
        g.fillStyle = playerColor(p.id);
        g.beginPath();
        g.arc(x, y, r - 2.5, 0, Math.PI * 2);
        g.fill();
        g.strokeStyle = LEADER_COLOR;
        g.lineWidth = 2.5;
        g.beginPath();
        g.arc(x, y, r + 0.5, 0, Math.PI * 2);
        g.stroke();
      } : undefined,
    })), !wide);
    boardBottom = by + bh;
  }

  // Whatever is centred over the arena starts at its top beside a column, else under the band.
  const midX = wide ? fx.camera.worldToScreen(scene.width / 2, 0).x : W / 2;
  const hudBottom = wide ? 8 : Math.max(py + HUD_ROW, boardBottom);
  // When the next ring sinks: under the scoreboard in a column, else under the timer beside it.
  const live = playing();
  let columnY = Math.max(boardBottom, py + timerH) + 8; // wide: next free y of the HUD column
  if (live && live.sunk < config.sinkMaxRings && live.sinkIn > 0) {
    const warn = warnedRing(live) >= 0;
    const left = Math.ceil(live.sinkIn / config.tickHz);
    const text = warn ? `RING SINKS ${left}` : `Ring sinks in ${left}s`;
    ctx.textAlign = "center";
    const px = warn && wide ? 23 : wide ? 18 : 22;
    const size = fitPx(ctx, text, px, layout.timer.w - 24);
    ctx.font = `bold ${size}px Geist, system-ui, sans-serif`;
    const w = ctx.measureText(text).width + 24, h = size + 10;
    const x = timerX, y = (wide ? columnY : py + timerH + 4) + h / 2;
    panel(ctx, x - w / 2, y - h / 2, w, h, 0.75);
    ctx.fillStyle = warn ? "#ff5a47" : "#ffffff";
    ctx.fillText(text, x, y + 1);
    if (wide) columnY = y + h / 2 + 6;
  }
  if (wide && live) drawColumn(ctx, live, fx, layout.board.x, columnY, layout.board.w, name);

  // Knocked out: a slim banner under the rest of the HUD, so the ghost stays in view while its player steers it.
  ctx.textAlign = "center";
  const knockedOut = me !== undefined && play && dataOf(me).dead === true;
  if (me && knockedOut) {
    const by = str(dataOf(me).killer, "");
    const left = Math.max(1, Math.ceil(num(dataOf(me).respawn, 0) / config.tickHz));
    const armed = num(dataOf(me).revenge, 0) > 0;
    const info = `${by ? `Knocked out by ${name(by)}` : "Knocked out!"} · Respawn in ${left}`;
    const hint = armed ? "Move + drop your REVENGE bomb!" : "Revenge bomb placed";
    const infoFont = "bold 14px Geist, system-ui, sans-serif";
    const hintFont = armed ? "bold 18px Geist, system-ui, sans-serif" : "14px Geist, system-ui, sans-serif";
    ctx.font = infoFont;
    const infoW = ctx.measureText(info).width;
    ctx.font = hintFont;
    const bw = Math.min(W - 16, scene.width * fx.camera.zoom, Math.max(infoW, ctx.measureText(hint).width) + 24);
    const y = hudBottom + 4;
    panel(ctx, midX - bw / 2, y, bw, 46, 0.5);
    ctx.fillStyle = armed ? REVENGE_TEXT : "rgba(217,166,255,0.7)";
    ctx.fillText(hint, midX, y + 32, bw - 16);
    ctx.font = infoFont;
    ctx.fillStyle = "#ffb0b0";
    ctx.fillText(info, midX, y + 12, bw - 16);
  }

  if (live && !wide) {
    const top = hudBottom + (knockedOut ? 54 : 4);
    drawPressureNews(ctx, live, fx, { x: W / 2, maxW: W - 32, top, bottom: H * 0.4, y: H * 0.22 });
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
