import { ColorSlots, HUD, PLAYER_COLORS, clamp, damp, drawGlow, ease, font, hudBoard, hudTimer, fitText, makeSprite, panel, pulse, roundRect, type Fx, type GameAssets, type NameStyle, type Scene } from "@tcg/kit";
import type { Entity } from "@tcg/shared";
import { config } from "./config.js";
import { blastCovers, CRATER, HEAVY_BOMB, PILLAR, POTATO_BOMB, REACTOR_BOMB, REACTOR_CX, REACTOR_CY, REACTOR_ID, REVENGE_BOMB, ringOf, SHIELD_PICKUP, SHOVE_TICKS, SPEED_PICKUP, SPILL_BOMB, SWAP_PICKUP, swapPartner, TRIGGER_COST_TICKS, warnedRing, WATER, type BlastData, type PillarKnock, type RoundData } from "./rules.js";

const C = config.cell;
const COLS = config.cols;
const ROWS = config.rows;
const SPEED_COLOR = "#35e0ff";
const BOOST_ENDING_TICKS = 15; // the aura blinks for the last second
// The bomb bar above the head, in arena px. Its full width is one recharge (extraBombTicks).
const BAR_W = 48; // below 50: neighbours on the grid stand 40 px apart
const BAR_H = 13;
const BAR_PAD = 1.5; // the dark edge around the fill
const BAR_IN = BAR_W - 2 * BAR_PAD; // px of a whole recharge
const BAR_MARK_W = 1.5; // the mark at each whole second
const BAR_LABEL_PX = 14; // the seconds left; its digits are 10 px high
const BAR_LABEL_MIN_SCREEN_PX = 9.5; // on a phone, where the whole arena is small; larger would hide the bar under it
const BAR_LABEL_EDGE = 0.2; // width of its dark outline as a share of its size, half of it outside the glyphs
const BAR_BACK = "#080b12";
const BAR_LIT = "#b4d4ff";
const BAR_DIM = "#38445e";
const BAR_GOLD = "#ffc21a";
const BAR_TEXT = "#ffffff";
const BAR_FLASH = "#ffffff";
const BAR_PRICE = "#ff5a1f"; // what blowing the own bomb now would cost, ready to spend
const BAR_DEBT = "#ff1f3d"; // the same time once spent, until time, tiles or crates have paid it back
const BAR_SAVED = "#24e845"; // time saved from knockouts: the next recharge starts with this much done
const SAVED_FLASH_SECS = 0.6; // the part a knockout added flashes this long: past the flash of the full bar that often comes with it
const BAR_SAVED_SHARE = 0.7; // of the bar's height is green where the price or the charge lies above it
const REFUND_FLASH = "#a6ffb4"; // what a knockout filled or saved flashes green-white, unlike a recharge that just ran out
const REFUND_SECS = 0.6; // the ring around a scorer and the glow of their bar, once per refund
const REFUND_RING_R = [C * 0.6, C] as const; // px the ring grows to: the first always, the second by the refund's share (1 = a chained knockout)
const REFUND_RING_W = 12; // px of its line at the start, by the same share
const REFUND_SHARE_MAX = 1.1; // several knockouts at once grow it by no more than this
const REFUND_DARK = "#04240b"; // the ring's edge, to read on bricks and fire
const BAR_LABEL_W = 20, BAR_LABEL_H = 10; // px the label takes in the middle of the bar
const BAR_FULL_SECS = 0.35; // the whole bar flashes this long when the recharge is over
const SPARK_SECS = 0.35; // the spark of a remote trigger, from the player who pressed to their bomb
const SPARK_WAIT = 0.2; // s after its snapshot it starts even if its blast is not drawn (off screen)
const SPARK_W = 5; // px, with a white core and a dark edge
const SPARK_STEP = 15; // px between two corners of its zigzag
const SPARK_SWING = 8; // px they stand off the straight line
const SPARK_HZ = 11; // it jumps to another zigzag this often
const SPARK_DARK = "#0b0e14";
const SPARKS_MAX = 40; // at once, over all players
const CRATE_COLOR = "#ff9a4d"; // a brick's top face: crate debris
const FOOT_EDGE = 1.8; // px of dark edge around a print
const FOOT_SPREAD = 8; // px from the walking line to the middle of a print: clear of the trail on that line
const FOOT_STRIDE = 5; // px one foot of a pair is ahead of the middle, and the other behind
const FOOT_DARK = "#0b0e14";
const FOOT_LIGHT = "#ffffff"; // lit prints
const FOOT_DELAY = 0.08; // s until a new print shows: the drawn player lags behind the snapshots
const FOOT_IN_SECS = 0.08;
const FOOT_OUT_SECS = 0.4; // the prints of a tile that never paid fade this long
const FOOT_LIT_SECS = 0.3; // the prints of a paid tile light up this long
const FOOT_POP = 1.35; // their size as they light up, against the usual one they shrink back to meanwhile
const FOOT_GHOST_SECS = 0.9; // then they fade this long: the walked path
const FOOT_GHOST_ALPHA = 0.5;
const CUT_FLASH_SECS = 0.4; // the part of the bar that a crate or a sealed crater added flashes this long
const PRINTS_MAX = 320; // on the floor at once, over all players
const STREAK_COLOR = "#ffc21a"; // knockout streak: pips under the player; also the pot of pending knockouts
const POT_TRACK = "#5a4310"; // under the pot's ring, where its time is used up
const POT_PULSE = 1.2; // the badge's size at the peak of a beat, against its smallest
const POT_PULSE_HZ = 1.5;
const POT_GLOW_STEPS = 3; // a carrier's glow grows and brightens up to this many pending knockouts
const STREAK_CORE = "#ff3b0a";
const STREAK_PIP_R = 7;
const STREAK_PIP_GAP = 17;
const WATER_COLOR = "#123f78";
const CRUMBLE_HOT = "#ff5a1f"; // the glow under tiles that are about to fall
const CRUMBLE_STAGES = 5; // looks of the ring that falls next, from the first cracks to the widest
const CRUMBLE_LIGHT = 0; // the lighter look of the rings after it, once the edge is falling
const CRUMBLE_OPEN = CRUMBLE_STAGES + 1; // the last seconds: its cracks are open and the glow below shines through
const CRUMBLE_DARK = "#0b0709"; // cracks and gaps
const CRUMBLE_CHIP = "#d8c3a4"; // the broken edge of the land that stays
const CRUMBLE_GAP = 1.5; // px, how far each tile shrinks from its sides
const CRUMBLE_PULSE_SECS = 1; // one slow swell of the glow
const SINK_BAR_BACK = "#0b0e14"; // the track of the countdown to the next ring's fall
const SINK_BAR_RIM = "rgba(255,255,255,0.6)";
const SINK_BAR_PAD = 3; // px of track around the fill
const BREAK_SECS = 0.7; // each cell of a ring that just fell breaks up and sinks this long
const BREAK_STAGGER = 0.22; // s, the most a cell waits before that
const BREAK_PIECES = [3, 4, 5] as const; // stones per cell, one way to break for each
const BREAK_THICK = 5; // px of underside below a stone
const BREAK_DUST_CELLS = 6; // this many cells of the ring puff dust
const LEADER_COLOR = "#ff2d2d"; // the chain leader is the bounty target: ring and event text
const REVENGE_COLOR = "#b45cff"; // everything about the ghost's revenge bomb
const REVENGE_DARK = "#2a0a4a";
const REVENGE_TEXT = "#d9a6ff"; // its text: lighter, to read over a dark outline
const REVENGE_LIGHT = "#f3e4ff";
const REVENGE_RING_GAP = 8; // px between the ghost's body and its timer ring; more when it also wears the leader's ring
const REVENGE_RING_GAP_LEAD = 14;
const REVENGE_ICON_R = 12; // the bomb over the head of a ghost that still has one
const REVENGE_FUSE_H = 15; // its fuse and spark reach this far above the body
const REVENGE_SPARK = "#ffd21f";
const HEAVY_COLOR = "#ff4fd8"; // Heavy bomb: hot pink, for its ring and the puff
const HEAVY_DARK = "#14060f";
const HEAVY_RING_R = config.heavyRingPx / 2;
const HEAVY_RING_W = 4; // px
const HEAVY_EDGE = 1.5; // px of dark edge on both sides of the ring
const HEAVY_BREATH = 1.5; // px the ring's radius swings around HEAVY_RING_R
const HEAVY_PULSE_HZ = 1.5;
const HEAVY_BODY_R = 15; // px: as big as fits inside the ring at its smallest
const HEAVY_ROOM = HEAVY_RING_R + HEAVY_BREATH + HEAVY_RING_W / 2 + HEAVY_EDGE; // px from its middle to the ring's outermost edge
const CHARGE_SHOW_TICKS = 3; // the bar starts to fill gold at this tick, not on every tap
const SPILL_DARK = "#0b0e14"; // backing and edges: spilled bombs and their blasts lie in the fire of the knockout
const SPILL_HOT = "#ff2a12"; // the rim of its body on a flash
const SPILL_RING_R = C * 0.95; // px, the ring on a full fuse
const SPILL_FLASHES = 14; // per second
const SPILL_HALF_W = C * 0.36; // px, half the width of the blast's cross
const SPILL_GLOW_SECS = 0.6; // its cross and shockwave last this long; the blast itself is gone a little sooner
const DUST_COLOR = "#d5d9e0"; // sparks of a spilled bomb without an owner
const BLAST_GROW_COLOR = "#ff7a2e"; // the announcement of longer blasts
const BLAST_GROW_URGENT_COLOR = "#fca5a5"; // the status line in the last seconds before a step, like the round clock
const BLAST_GROW_URGENT_SECS = 10;
const REACTOR_COLOR = "#7cff3a"; // the neutral bomb in the middle: glow, charge ring, reach hint, respawn marker
const REACTOR_HOT = "#ffb020"; // its ring and glow once it is fully charged
const REACTOR_R = 20; // px, its metal casing: always bigger than a bomb, as wide as its cell
const REACTOR_RING_R = 17; // px, the charge ring on the casing
const REACTOR_PIP_R = 3.4; // px, the pips on its core: one per cell of range
const REACTOR_PULSE_SECS = 1.6; // slow and steady: it has no fuse
const POTATO_HALF_W = 15.7; // px from the middle of the hot potato to its ends
const POTATO_LINE = "#2b1206"; // its outline
const POTATO_SKIN = [[255, 236, 160], [255, 205, 120]] as const; // rgb, lit side: fresh, and just before it blows
const POTATO_FLESH = [[238, 178, 66], [255, 66, 24]] as const;
const POTATO_SHADE = [[186, 112, 34], [196, 18, 10]] as const;
const POTATO_GLOW = ["#ff9a2e", "#ff5a1f", "#ff2a12"] as const; // around it, cool to hot
const POTATO_RING_R = 18.8; // px, the fuse ring
const POTATO_RING_W = 3.6;
const POTATO_RING_NEUTRAL = "#fff4d6"; // nobody has shoved it yet
const POTATO_DARK = "#0b0e14";
const POTATO_ROLL_SECS = 0.25; // from the old cell to the new one
const POTATO_TILT = -0.3; // rad, at rest
const POTATO_PUFF_SECS = 0.45; // each puff of the trail
const POTATO_PUFF_STEP = 13; // px between them
const POTATO_POP_SECS = 0.28; // it pops up to full size
const SPLASH_EDGE = "#eaf8ff"; // droplets, and the edge around a splash in a rival's colour
const SPLASH_SECS = 1; // a drowned player splashes this long, then only bubbles rise

const CRATER_HOT = "#ff2414"; // the tile about to fall in: hot red, flashing to white
const CRATER_CRACK = "#0a0406";
const CRATER_STONE = "#a89f92"; // debris: grey-brown, unlike a brick
const CRATER_DUST = "#4a443c";
const SEAL_DUST = "#b8ab98";
const CRATER_ARTS = 3; // different cracks, so that neighbours do not look stamped
const CRATER_MARK = "#606168"; // the cracked tile, open or sealed
const CRATER_MARK_RAD = 3; // px, its corners
const SEAL_RIM = "#ffffff"; // around it while it is sealed, and the arc that builds this rim
const SEAL_POP_SECS = 0.15; // the finished pillar swells up and back this fast
const SEAL_SHAKE_TICKS = 22; // it trembles for its last 1.5 s
const SEAL_HOP_SECS = 0.3; // who stood in it hops onto the tile beside it
const SEAL_HOP = 9; // px, how high
const PILLAR_CHIP = "#8b90e8"; // debris of a pillar: its top face
const CRACK_HOT = "#ff9a2e"; // the glowing edge of a cracked pillar's cracks
const CRACK_DARK = "#14060a";
const CRACK_ARTS = 2;
const CRACK_BURSTS = 8; // this many pillars that crack at once throw chips
const KNOCK_WAIT = 0.1; // s after its snapshot a knocked pillar takes off: blasts and players are drawn 2 ticks late
const KNOCK_SECS = 0.18, KNOCK_CELL_SECS = 0.08; // it slides this long, and this much longer for every cell
const KNOCK_LIFT = 0.16; // it is drawn this much larger halfway
const KNOCK_TRAIL_SECS = 0.25; // its dust streak fades this long after the stop
const KNOCK_SINK_SECS = 0.5; // in the sea it goes under this long
const KNOCK_PUFF_STEP = C / 3; // px between the puffs behind it
const KNOCK_FULL_CHIPS = 4; // more slides than this at once share the particles of so many
const CRUSH_SECS = 0.95; // a crushed player's flat body shows this long ...
const CRUSH_GHOST_SECS = 0.6; // ... and fades from here on, when the ghost comes out
const CRUSH_IN_SECS = 0.09; // the body goes flat this fast
const FALL_SECS = 0.5; // a player falls into a crater this long
const FALL_SLACK = 8; // px beside a crater that still count as in it: a walking player is drawn a little behind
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
const WARP_COLOR = "#5a35ff"; // warp tiles: electric indigo, for their swirl, their glow and what comes out of them
const WARP_LIGHT = "#e6deff"; // their rim, and the shell of a player who just came out
const WARP_DARK = "#0a0520";
const WARP_RAD = 7; // px, the tile's corners
const WARP_RIM_W = 3;
const WARP_ARMS = 3;
const WARP_TURN = 1.6; // rad/s, the swirl
const WARP_FLARE_TURN = 9; // on top while somebody is in transit
const WARP_FLARE_RATE = 16; // how fast the flare comes and goes (higher = faster)
const WARP_DIM = 0.35; // opacity of the tiles while the local player cannot use them
const WARP_IN_TICKS = 3; // a player is gone this long after stepping on, before the transit is over
const WARP_OUT_TICKS = 3; // 0.2 s: they pop out to full size
const WARP_SPIN = Math.PI * 1.5; // rad they turn meanwhile
const WARP_BURST_SECS = 0.35; // the ring around the tile they come out of
const WARP_BURST_R = [12, 34] as const; // px it grows from and to
const WARP_SPARKS = 15;
const WARP_SPARK = "#7a5cff"; // lighter: a dot of the tile's own colour is lost on the floor
const WARP_SHIFT_SECS = 0.35; // the pair unfolds on its new cells, and folds up on the old ones
const WARP_SOUND_GAP = 0.5; // s between two whooshes of others
const SWAP_COLOR = "#ff2e9f"; // swap token: magenta, for its coin, the arcs of a swap and the event text
const SWAP_DARK = "#2a0219";
const SWAP_R = 18; // px: the coin is almost as wide as its cell
const SWAP_BOX = 2 * SWAP_R + 4; // px, its picture
const SWAP_DIM = 0.4; // opacity while the local player cannot use it
const SWAP_POP_SECS = 0.35; // it pops in this fast
const SWAP_ROCK = 0.22; // rad its arrows rock to either side
const SWAP_ROCK_HZ = 0.5;
const SWAP_ARC_SECS = 0.7; // the arcs between two players who traded places: full for the first half, then thinner
const SWAP_ARC_W = 9; // px, between dark edges and with a white core
const SWAP_BULGE = 0.24; // how far an arc's control point stands off the straight line, as a share of the distance ...
const SWAP_BULGE_PX = [26, 80] as const; // ... within these px
const SWAP_SPARKS = 24; // at each end
const SWAP_LAND_SECS = 0.25; // both players grow to their full size this fast where they land
const SWAP_LAG = 0.4; // s after the snapshot the arcs start even if neither player was drawn landing

// Shoulder shove: the shover's lunge, the bump where they meet, the rival's slide and, for the local player only, the chevrons.
const LUNGE_SECS = 0.2;
const LUNGE_SECS_MINE = 0.26; // the others are drawn about 0.13 s late: so the own body is all the way out when the bump shows
const LUNGE_PX = C * 0.35;
const SLIDE_SECS = 0.24; // the rival slides this long; the snapshots alone would move them 2 tiles in one tick
const SPLASH_LATE = 0.1; // s after the start of a slide into the sea the splash begins; drawDrowned takes no more than 0.25 s off the rules' clock
const SLIDE_WAIT = 0.25; // s after its snapshot a shove starts even if its rival is not drawn (off screen)
const SLIDE_LINES_SECS = 0.5; // the speed lines, from the start of the slide
const SLIDE_LINE_PX = 74; // the longest one
const SLIDE_KEEP_SECS = 1; // past every part of the effect, also the rules' own push ticks
const BUMP_SECS = 0.32;
const BUMP_R = C * 0.58; // px from its middle to the tip of its longest spikes
const BUMP_SPIKES = 9;
const BUMP_AHEAD = 9; // px from halfway between the two towards the rival: the lunging shover stays in sight
const SHOVE_DARK = "#0b0e14";
const CHEVRON_W = 6.5; // px from the back to the tip of one
const CHEVRON_H = 7; // px from its tip to its arms' ends, sideways
const CHEVRON_STEP = 7.5; // px between the two
const CHEVRON_LINE = 4;
const CHEVRON_BESIDE = 16; // px from the end of the bomb bar: facing up, the bar and the name are over the head
const CHEVRON_READY = "#ffffff";
const CHEVRON_FILL = "#a3b1cc"; // the part that is recharged
const CHEVRON_EMPTY = "#4b5874";
const CHEVRON_READY_SECS = 0.45; // it pops when the wait is over

export const scene: Scene = {
  width: COLS * C,
  height: ROWS * C,
  background: "#08090f",
  zoom: 1.2,
};

type Ents = Record<string, Entity>;

// Client-only effect state, fed by snapshots (never game state).
let latest: Ents = {};
interface SpillBlast { x: number; y: number; up: number; down: number; left: number; right: number; color: string }
const spillGlows = new Map<string, SpillBlast & { t0: number; shown: boolean }>(); // by blast id; outlives the blast. Starts when the blast is first drawn: entities lag behind the snapshots
const spillBlastMarks: Array<{ blast: SpillBlast; t: number }> = []; // spill blasts of this frame without a glow (seen only after joining), t = 0..1
const spillBombMarks: Entity[] = []; // spilled bombs of this frame; the overlay draws them and their blasts over fire and ghosts
const ghostMarks: Array<{ x: number; y: number }> = []; // armed ghosts drawn this frame; the overlay puts their bombs over particles
const streakMarks: Array<{ x: number; y: number; n: number; size: number }> = []; // streak pips of this frame; the overlay draws them over bombs, blasts and particles
const bombsOut = new Map<string, { heavy: boolean; cell: number }>(); // the players whose own bomb lies on the field, whether it is a Heavy one, and its cell; rebuilt every snapshot
/** From (x, y), where the player who pressed stood, to their bomb. seen: when (fx.time) it was last drawn. */
interface Spark { x: number; y: number; r: number; bx: number; by: number; color: string; t0: number; shown: boolean; seen: number }
const sparks = new Map<string, Spark>(); // remote triggers by blast id. Starts when the blast is first drawn: entities lag behind the snapshots
let leader: string | null = null; // the player the spectator camera is on when no bomb lies: the most knockouts, pot included
let potHolder: string | null = null; // whose badge spectators see while nobody leads: the biggest pot
let flashStart = -Infinity;
const koHits: Array<{ killer: string; t: number }> = []; // recent knockouts: 5 by one player within a second flash the screen
let latestAt = 0; // fx.time of the last snapshot
const shoveDirs = new Map<string, { dx: number; dy: number }>(); // unit direction of each player's last push
/** The last shoulder shove a player got. from, land: where the rules moved them. x, y: the point of contact. data: theirs in that snapshot.
 *  t0: when (fx.time) it was first drawn, -1 until then. as: how they looked, if it knocked them out at once. */
interface Slide { from: Point; land: Point; x: number; y: number; dx: number; dy: number; color: string; data: unknown; at: number; t0: number; as: Record<string, unknown> | null }
const slides = new Map<string, Slide>(); // by the id of whoever was shoved
const lunges = new Map<string, { dx: number; dy: number; data: unknown; at: number; t0: number }>(); // by the id of the shover
/** A hot potato as it is drawn, told by its own data alone: so a roll starts in the frame that shows the shove. x, y: where it was last
 *  drawn. from, to, t0: its last roll. fuseAt: when (fx.time) it was first drawn with this fuse. seen: when it was last drawn. */
interface Potato { x: number; y: number; turn: number; shoves: number; from: Point & { turn: number }; to: Point; t0: number; born: number; fuse: number; fuseAt: number; seen: number; puffs: Array<Point & { t: number; r: number; color: string }> }
const potatoes = new Map<string, Potato>(); // by bomb id
const POTATO_FORGET_SECS = 0.5; // one not drawn for this long starts anew, at rest
let chevronMark: Entity | null = null; // the local player as drawn this frame, if they are on the field; the overlay draws their chevrons under the bars
let shoveReadyAt = -Infinity; // when (fx.time) the local player's wait for the next shove was over
const sealHops = new Map<string, number>(); // who was put beside the crater they stood in, and when (fx.time) the hop was first drawn (-1: not yet)
const pillarPops = new Map<number, number>(); // when (fx.time) each sealed crater became a pillar, by cell
interface Knock { from: number; to: number; dx: number; dy: number; n: number; sea: boolean; t0: number; secs: number; lane: Array<{ i: number; t: string; at: number; hit: boolean }>; puffed: number; started: boolean; landed: boolean }
const knocks: Knock[] = []; // pillars on their way, the oldest first; t0 = take-off (fx.time), lane = the land they cross: what stood there, and when (s after t0) they reach it
const crushes = new Map<string, Point & { r: number; at: number; to: number; land: number; hit: boolean }>(); // by the id of the crushed player: their spot, when the pillar hits them, and when it stops on cell `to` (-1 = in the sea)
const splashStart = new Map<string, { t: number; x: number; y: number }>(); // when (fx.time) and where each drowned player hit the water
interface Shatter { x: number; y: number; r: number; seq: number; t0: number; shown: boolean }
const shatters = new Map<string, Shatter>(); // broken bubbles by player id. Starts when the player is first drawn without it: entities lag behind the snapshots
/** turn: the walking direction, rad. paid: when (fx.time) its tile paid, Infinity until then. out: when it starts to fade because its tile never will. */
interface Footprint { owner: string; x: number; y: number; turn: number; t0: number; paid: number; out: number }
const prints: Footprint[] = [];
const barJumps = new Map<string, Array<{ t0: number; ticks: number }>>(); // what crates and sealed craters took off a recharge, and when (fx.time), by player id
const barFulls = new Map<string, number>(); // when (fx.time) each player's recharge was over
const barSaves = new Map<string, { t0: number; from: number; to: number }>(); // the last growth of each player's saved ticks, and when (fx.time)
const refunds = new Map<string, { t0: number; ticks: number }>(); // the last recharge time each living player got for knockouts, and when (fx.time)
const barSpots = new Map<string, Point & { e: Entity; size: number }>(); // the middle of each bar of this frame, by player id; the overlay draws them over bombs and fire
/** The step of a warp or its cooldown a player was last drawn in, and since when (fx.time): snapshots come 15 times a second,
 *  and drawn players lag behind them or are predicted. x, y: where. lost: they jumped or are just out, not to be shown in this step. */
interface WarpStep { warp: number; cd: number; t: number; x: number; y: number; lost: boolean }
const warpSteps = new Map<string, WarpStep>(); // by player id
const warpBursts = new Map<string, Point & { t0: number }>(); // the last time each player came out, by player id
let warpShift: { cells: number[]; t0: number } | null = null; // where the pair was until it moved to the core
let warpFlare = 0; // 0..1, eased: somebody is in transit
let warpFlareAt = -1; // fx.time it was last eased
let warpTransitAt = -Infinity; // fx.time a player in transit was last drawn
let myWarpWait = { left: 0, at: -Infinity }; // ticks until the local player may warp again, as last drawn
let warpSoundAt = -Infinity;
let swapDrawn: Entity | null = null; // the swap token of the last frame. The background draws it, so that everybody walks on top of it
let swapUnder: Entity | null = null; // the speed pickup on its cell
let swapLies = false; // the background of this frame drew the token
let swapFresh = false; // it has just appeared: it pops in from its first frame on
let swapPopAt = -Infinity;
/** The last swap. `t0` is -1 until one of the two is drawn where they landed: entities lag behind the snapshots. */
let swapArcs: { by: string; leader: string; x: number; y: number; colors: readonly [string, string]; at: number; t0: number } | null = null;
/** Where each of the two landed, by player id. `data` tells the frames in which the renderer still slides them there. */
const swapLands = new Map<string, Point & { data: unknown; at: number; t0: number }>();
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
const cellAt = (p: Point) => Math.floor(p.y / C) * COLS + Math.floor(p.x / C);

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

/** Jagged cracks from the middle of a tile to its edges, as points relative to that middle; the same for the same `seed`. */
function crackLines(seed: number): Array<Array<[number, number]>> {
  return Array.from({ length: 7 }, (_, k) => {
    const a = ((k + 0.3 * Math.sin(seed * 5 + k * 2.3)) / 7) * Math.PI * 2 + seed;
    const reach = (C / 2) / Math.max(Math.abs(Math.cos(a)), Math.abs(Math.sin(a))); // to the edge of the square
    return Array.from({ length: 6 }, (_, j): [number, number] => {
      const out = (reach * j) / 5, side = j === 0 || j === 5 ? 0 : (j % 2 ? 1 : -1) * (1.6 + 1.2 * Math.sin(seed + k * 3 + j));
      return [Math.cos(a) * out - Math.sin(a) * side, Math.sin(a) * out + Math.cos(a) * side];
    });
  });
}

/** A pillar's stone, without the floor around it. */
function drawPillarBlock(g: CanvasRenderingContext2D): void {
  block(g, "#2c2f6b", "#8b90e8", "#6a70cc", 8);
  // Inset plate and a light top edge.
  roundRect(g, 8, 7, C - 16, C - 16 - LIFT, 5);
  g.fillStyle = "rgba(24,22,80,0.28)";
  g.fill();
  g.fillStyle = "rgba(255,255,255,0.4)";
  roundRect(g, 7, 2.5, C - 14, 2, 1);
  g.fill();
}

/** What a blast leaves on a pillar, laid over its picture: wide cracks with a hot edge across all of it, and a corner broken off. */
function drawPillarCracks(g: CanvasRenderingContext2D, flip: boolean): void {
  if (flip) { g.translate(C, 0); g.scale(-1, 1); }
  roundRect(g, 1, 1, C - 2, C - 2, 6);
  g.clip();
  g.lineCap = "round";
  g.lineJoin = "miter";
  const lines = [
    [[7, 0], [15, 9], [11, 16], [23, 21], [18, 29], [28, 40]], // from edge to edge
    [[23, 21], [31, 16], [40, 19]],
    [[11, 16], [5, 22], [0, 21]],
  ];
  const corner = [[25, 0], [28, 6], [34, 7], [35, 13], [40, 14], [40, 0]];
  const trace = (list: number[][]) => list.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
  for (const [color, width] of [[CRACK_HOT, 6.6], [CRACK_DARK, 3.2]] as const) {
    g.beginPath();
    for (const line of lines) trace(line);
    trace(corner);
    g.strokeStyle = color;
    g.lineWidth = width;
    g.stroke();
  }
  g.beginPath();
  trace(corner);
  g.closePath();
  g.fillStyle = CRACK_DARK;
  g.fill();
}

/** The mark of a crater: a flat gray tile with bold cracks, and the finished rim around it once it is sealed. */
function drawCraterMark(g: CanvasRenderingContext2D, seed: number, sealed: boolean): void {
  const m = C / 2, side = config.craterMarkPx, k = side / C;
  g.save();
  roundRect(g, m - side / 2, m - side / 2, side, side, CRATER_MARK_RAD);
  g.fillStyle = CRATER_MARK;
  g.fill();
  g.clip();
  g.lineCap = "round";
  g.lineJoin = "round";
  g.strokeStyle = CRATER_CRACK;
  g.lineWidth = 2.4;
  g.beginPath();
  for (const line of crackLines(seed)) line.forEach(([x, y], i) => (i ? g.lineTo(m + x * k, m + y * k) : g.moveTo(m, m)));
  g.stroke();
  g.restore();
  if (sealed) drawSealRim(g, m, m, 1);
}

/** Outline of a rounded square around (x, y), from the middle of its top clockwise. Returns its length. */
function rimPath(ctx: CanvasRenderingContext2D, x: number, y: number, h: number, r: number): number {
  ctx.beginPath();
  ctx.moveTo(x, y - h);
  ctx.arcTo(x + h, y - h, x + h, y + h, r);
  ctx.arcTo(x + h, y + h, x - h, y + h, r);
  ctx.arcTo(x - h, y + h, x - h, y - h, r);
  ctx.arcTo(x - h, y - h, x + h, y - h, r);
  ctx.closePath();
  return 8 * h - (8 - 2 * Math.PI) * r;
}

/** The white rim around a crater's mark, built up to `share`: from the top clockwise. Whole, it is a pillar's rim. */
function drawSealRim(ctx: CanvasRenderingContext2D, x: number, y: number, share: number): void {
  const h = (config.craterMarkPx + config.pillarRimPx) / 2, r = CRATER_MARK_RAD + config.pillarRimPx / 2; // the middle of the rim
  ctx.save();
  ctx.globalAlpha = 1; // it does not blink with a protected player
  const length = rimPath(ctx, x, y, h, r);
  ctx.lineCap = "butt";
  if (share < 1) {
    ctx.setLineDash([length * share, length]);
    ctx.strokeStyle = "#0b0d1a"; // a dark edge: your own player's outline is white too
    ctx.lineWidth = config.pillarRimPx + 2.5;
    ctx.stroke();
  }
  ctx.strokeStyle = SEAL_RIM;
  ctx.lineWidth = config.pillarRimPx;
  ctx.stroke();
  ctx.restore();
}

let art: { floor: Sprite[]; wall: Sprite; pillar: Sprite; brick: Sprite; craters: Sprite[]; sealed: Sprite[]; slab: Sprite; cracks: Sprite[] } | null = null;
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
    drawPillarBlock(g);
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
  const [craters, sealed] = [false, true].map((on) => Array.from({ length: CRATER_ARTS }, (_, k) => sprite((g) => drawCraterMark(g, k + 0.5, on))));
  const slab = sprite(drawPillarBlock);
  const cracks = Array.from({ length: CRACK_ARTS }, (_, k) => sprite((g) => drawPillarCracks(g, k === 1)));
  art = { floor, wall, pillar, brick, craters, sealed, slab, cracks };
  return art;
}

/** The art of a whole tile. Under a crater's mark lies floor. */
function tileImage(t: string, cx: number, cy: number): Sprite {
  const a = tileArt();
  if (t === "#") return ringOf(cx, cy) === 0 ? a.wall : a.pillar;
  return t === "." || t === CRATER || t === PILLAR ? a.floor[(cx + cy) % 2] : a.brick;
}

const HUD_COL = 208; // px, the HUD column left of the arena
const HUD_ROW = 70; // px, a compact scoreboard of three rows; the timer beside it is lower
const HUD_STATUS_W = 400; // px, the host's status line for keyboard players at the top left ends before this
const HUD_CHIP = { w: 210, h: 36 }; // px, the host's "watching NAME" for spectators: top right corner, top left on touch
const HUD_WATCH_W = 118; // px, the host's Watch button on touch screens, in the top right corner down to y 46
const TOUCH_H = 170; // px, the touch controls at the bottom of a phone
const HUD_TIMER_H = 54; // px, the timer panel with its status line
const CHAIN_H = 40; // px, the panel of the chain badge
const CHAIN_H_MIN = config.chainBadgePx + 2;
const CHAIN_GAP = 4;
const CHAIN_W = 164; // px, where it stands in one row with the scoreboard and the timer
const CHAIN_W_MIN = 144; // px, the least that holds the badge and its label

/** How to win: the first thing a newcomer reads. Only the countdown bar of the falling edge takes its place. */
export const GOAL_TEXT = "Blow up rivals. Most points wins!";
const GOAL_EM = 0.62; // width of a letter in font sizes, on the safe side

export interface HudLayout {
  mode: "column" | "stack";
  zoom: number;
  bounds: { x: number; y: number; w: number; h: number }; // for the camera: puts the arena at `arena`
  arena: { x: number; y: number; w: number; h: number }; // on screen, without shake
  goal: { x: number; y: number; w: number; h: number; px: number }; // GOAL_TEXT, centred in it at a font size of px, or the countdown bar, which fills it
  board: { x: number; y: number; w: number; rows: number };
  timer: { x: number; y: number; w: number }; // the room it has; the panel is centred in it
  chain: Box; // the KO chain badge and its label; empty for spectators while nobody leads or carries a pot, and in the results
}

/**
 * Where the arena and the HUD go on a W x H screen, never over each other: the HUD in a column left of the
 * arena, or in a band above it (scoreboard left, timer right). Whichever leaves the arena larger.
 * The goal line stands right above the arena, or above the band.
 * The chain badge gets its room under the scoreboard; in a band right of the timer, or under it on phones.
 */
export function hudLayout(W: number, H: number): HudLayout {
  const px = clamp(Math.round(10 + Math.min(W, H) / 72), 16, 26);
  const gw = Math.ceil(GOAL_TEXT.length * px * GOAL_EM), gh = Math.ceil(px * 1.2);
  // Below the host's status line and the spectators' chip, on phones also below its Watch button.
  const goalY = W < 700 ? 62 : HUD_CHIP.h + 1;
  const top = goalY + gh + 6;
  const inRow = W - 16 >= 396 + 8 + CHAIN_W; // the chain badge fits beside the timer
  const band = top + (inRow ? HUD_ROW + 6 : HUD_TIMER_H + 3 + CHAIN_H_MIN + 4); // tight: the arena ends above the joystick
  const stack = Math.min((W - 8) / scene.width, (H - band - 8) / scene.height);
  // The rows a column's goal line can have: under the status line and the chip, under its status line and left of the
  // chip, or between the two. The one that leaves the arena largest, the lowest (centred) if it makes no difference.
  let row = { y: 0, x0: 0, x1: 0 }, column = 0;
  for (const r of [
    { y: HUD_CHIP.h + 1, x0: HUD_COL, x1: W - HUD_WATCH_W },
    { y: 25, x0: HUD_CHIP.w + 8, x1: W - HUD_CHIP.w },
    { y: 6, x0: HUD_STATUS_W, x1: W - HUD_CHIP.w },
  ]) {
    const z = Math.min((H - r.y - gh - 6 - 8) / scene.height, (W - HUD_COL - 8) / scene.width);
    if (r.x1 - r.x0 >= gw && z > column) { row = r; column = z; }
  }
  const zoom = clamp(Math.max(column, stack), 0.4, 3);
  const w = scene.width * zoom, h = scene.height * zoom;
  if (column >= stack) {
    // Centred with its column, or further left so that the goal line starts over the arena, not over the timer.
    const x = clamp(HUD_COL + (W - HUD_COL - w) / 2, HUD_COL, row.x1 - gw);
    const y = Math.max(row.y + gh + 6, (H - h) / 2);
    const left = x - HUD_COL + 4; // the column sits right against the arena's left wall
    const ty = left < HUD_STATUS_W ? 30 : 8;
    const by = ty + 64, bw = HUD_COL - 14;
    // The badge goes under the scoreboard. On a phone held sideways the joystick rests there: then right of it,
    // or, where that is too narrow, under a shorter scoreboard.
    const pad = Math.max(24, Math.min(W, H) * 0.06); // as the host places the joystick
    const stick = { x: pad + 112, y: H - pad - 124 };
    let rows = 5;
    const under = () => by + 10 + rows * 24 + CHAIN_GAP;
    let chain: Box = { x: left, y: under(), w: bw, h: CHAIN_H };
    if (chain.y + chain.h > stick.y) {
      const cx = Math.max(left, stick.x + 8);
      if (left + bw - cx >= CHAIN_W_MIN) chain = { ...chain, x: cx, w: left + bw - cx };
      else {
        while (rows > 3 && under() + CHAIN_H_MIN > stick.y) rows--;
        chain = { ...chain, y: under(), h: CHAIN_H_MIN };
      }
    }
    return {
      mode: "column", zoom,
      bounds: { x: -x / zoom, y: -y / zoom, w: W / zoom, h: H / zoom },
      arena: { x, y, w, h },
      goal: { x: clamp(x + (w - gw) / 2, row.x0, row.x1 - gw), y: y - gh - 6, w: gw, h: gh, px },
      board: { x: left, y: by, w: bw, rows },
      timer: { x: left, y: ty, w: bw },
      chain,
    };
  }
  // Close under the band where the touch controls need the room at the bottom.
  const y = band + clamp((H - band - h - TOUCH_H) / 2, 0, Infinity);
  const group = Math.min(W - 16, 396);
  const x = (W - group - (inRow ? 8 + CHAIN_W : 0)) / 2, bw = Math.floor((group - 8) * 0.47);
  return {
    mode: "stack", zoom,
    bounds: { x: 0, y: -y / zoom, w: scene.width, h: H / zoom },
    arena: { x: (W - w) / 2, y, w, h },
    goal: { x: (W - gw) / 2, y: goalY, w: gw, h: gh, px },
    board: { x, y: top, w: bw, rows: 3 },
    timer: { x: x + bw + 8, y: top, w: group - bw - 8 },
    chain: inRow
      ? { x: x + group + 8, y: top, w: CHAIN_W, h: CHAIN_H }
      : { x: x + bw + 8, y: top + HUD_TIMER_H + 3, w: group - bw - 8, h: CHAIN_H_MIN },
  };
}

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

/** How broken a cell looks: -1 = whole, CRUMBLE_LIGHT, 1..CRUMBLE_STAGES as its countdown runs, CRUMBLE_OPEN just before it falls. */
export function crumbleStage(cx: number, cy: number, time: number): number {
  const rd = playing();
  if (!rd || !(rd.sunk < config.sinkMaxRings && rd.sinkIn > 0)) return -1;
  const ring = Math.max(1, ringOf(cx, cy)); // the border falls with the first ring
  if (ring <= rd.sunk || ring > config.sinkMaxRings) return -1;
  const warned = warnedRing(rd) >= 0;
  if (ring > rd.sunk + 1) return warned || rd.sunk > 0 ? CRUMBLE_LIGHT : -1;
  // Each cell takes its steps at a time of its own: the ring does not change as one, nor is all of its art made in one frame.
  const own = noise(cx, cy, 9), left = rd.sinkIn - sinceTick(time);
  if (warned && config.sinkWarnTicks - left >= own * 0.6 * config.tickHz) return CRUMBLE_OPEN;
  const all = config.sinkStartSeconds * config.tickHz - config.sinkWarnTicks;
  const grown = clamp(1 - (left - config.sinkWarnTicks) / all, 0, 1);
  return 1 + Math.min(CRUMBLE_STAGES - 1, Math.floor(grown * (CRUMBLE_STAGES - 1) + own * 0.9));
}

/** Seconds into the warning of the ring about to fall, smooth between snapshots, or -1. */
function crumbleSecs(time: number): number {
  const rd = playing();
  return rd && warnedRing(rd) >= 0 ? (config.sinkWarnTicks - rd.sinkIn + sinceTick(time)) / config.tickHz : -1;
}

/** The glow under the ring about to fall, 0..1: slow swells from nothing, each stronger than the last. Never a flash. */
export function crumbleGlow(time: number): number {
  const secs = crumbleSecs(time);
  if (secs < 0) return 0;
  const share = clamp((secs * config.tickHz) / config.sinkWarnTicks, 0, 1);
  return (0.5 + 0.5 * share) * (0.5 - 0.5 * Math.cos((secs / CRUMBLE_PULSE_SECS) * Math.PI * 2));
}

/** 0..1, always the same for the same numbers. */
function noise(a: number, b: number, c: number): number {
  const v = Math.sin(a * 127.1 + b * 311.7 + c * 74.7) * 43758.5453;
  return v - Math.floor(v);
}

/** The cracks of a cell at `stage`. They leave it where its neighbours' come in, so they run on from tile to tile. */
function crackCell(g: CanvasRenderingContext2D, cx: number, cy: number, stage: number): void {
  const s = Math.max(1, stage);
  const nx = C * (0.34 + 0.32 * noise(cx, cy, 1)), ny = C * (0.32 + 0.3 * noise(cx, cy, 2));
  // Where a crack crosses each side, and the stage from which it does; both cells at that side get the same numbers.
  const sides = ([[cx, cy, 0], [cx + 1, cy, 0], [cx, cy, 1], [cx, cy + 1, 1]] as const).map(([x, y, flat], k) => {
    const at = C * (0.2 + 0.6 * noise(x, y, 3 + flat));
    return { x: flat ? at : k * C, y: flat ? (k - 2) * C : at, from: 1 + Math.floor(noise(x, y, 5 + flat) * 3.4) };
  });
  const first = Math.min(...sides.map((q) => q.from)); // no tile without a crack
  for (const [k, q] of sides.entries()) {
    const from = q.from === first ? 1 : q.from;
    if (s < from) continue;
    const dx = q.x - nx, dy = q.y - ny, len = Math.hypot(dx, dy) || 1;
    const bend = (j: number) => (j % 2 ? 1 : -1) * (0.3 + 3.4 * noise(cx * 4 + k, cy, 10 + j));
    const line = Array.from({ length: 6 }, (_, j): [number, number] => {
      const off = j === 0 || j === 5 ? 0 : bend(j);
      return [(dx * j) / 5 - (dy / len) * off, (dy * j) / 5 + (dx / len) * off];
    });
    crackTo(g, nx, ny, line, 5);
    // Few and long side branches: many short ones look like thorns.
    for (let b = 0; b < Math.min(2, (s - from) >> 1); b++) {
      const [px, py] = line[2 + b], a = Math.atan2(dy, dx) + (b % 2 ? -1 : 1) * (0.7 + 0.4 * noise(cx, cy, 20 + k * 3 + b));
      const reach = 9 + 6 * noise(cx, cy, 40 + k * 3 + b);
      g.moveTo(nx + px, ny + py);
      g.lineTo(nx + px + Math.cos(a + 0.35) * reach * 0.5, ny + py + Math.sin(a + 0.35) * reach * 0.5);
      g.lineTo(nx + px + Math.cos(a) * reach, ny + py + Math.sin(a) * reach);
    }
  }
}

/** A tile that is breaking up: dusty stone with cracks, more and wider with the stage. */
function drawCrumbled(g: CanvasRenderingContext2D, t: string, cx: number, cy: number, stage: number): void {
  const light = stage === CRUMBLE_LIGHT, brick = t !== "." && t !== "#";
  g.drawImage(tileImage(t, cx, cy) as CanvasImageSource, 0, 0, C, C);
  roundRect(g, 1, 1, C - 2, C - 2, 5);
  // The floor is nearly as dark as a crack: its dust is pale enough to show them. Bricks keep their colour.
  g.globalAlpha = (brick ? 0.22 : t === "." ? 0.8 : 0.62) * (light ? 0.5 : 1);
  g.fillStyle = brick ? "#3a2c2a" : t === "." ? ((cx + cy) % 2 ? "#564f56" : "#5f575d") : "#4a4350";
  g.fill();
  g.globalAlpha = 1;
  g.lineCap = "round";
  g.lineJoin = "round";
  const width = (light ? 1.3 : 1.4 + 0.36 * stage) * (brick ? 0.65 : 1);
  g.translate(0.7, 1);
  g.beginPath();
  crackCell(g, cx, cy, stage);
  g.strokeStyle = "rgba(255,236,210,0.28)"; // light on the lower lip of each crack
  g.lineWidth = width;
  g.stroke();
  g.translate(-0.7, -1);
  g.beginPath();
  crackCell(g, cx, cy, stage);
  g.strokeStyle = CRUMBLE_DARK;
  g.stroke();
  // Corners break out, one after the other.
  g.fillStyle = CRUMBLE_DARK;
  for (let k = 0; k < 4; k++) {
    if (stage < 3 + Math.floor(noise(cx, cy, 70 + k) * 6)) continue;
    const x = k % 2 ? C : 0, y = k > 1 ? C : 0, sx = k % 2 ? -1 : 1, sy = k > 1 ? -1 : 1;
    const a = 7 + 7 * noise(cx, cy, 80 + k), b = 7 + 7 * noise(cx, cy, 90 + k);
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + sx * a, y);
    g.lineTo(x + sx * a * 0.6, y + sy * b * 0.35);
    g.lineTo(x + sx * a * 0.45, y + sy * b * 0.75);
    g.lineTo(x, y + sy * b);
    g.closePath();
    g.fill();
    if (stage === CRUMBLE_OPEN) {
      g.globalCompositeOperation = "destination-out"; // the glow shows there too
      g.fill();
      g.globalCompositeOperation = "source-over";
    }
  }
  if (stage < CRUMBLE_OPEN) return;
  g.beginPath();
  crackCell(g, cx, cy, stage);
  g.globalCompositeOperation = "destination-out";
  g.lineWidth = width * 0.5;
  g.stroke();
}

const crumbled = new Map<number, { t: string; stage: number; img: Sprite }>(); // the art of each breaking tile, by cell; made again only when its look changes

function crumbledTile(t: string, cx: number, cy: number, stage: number): Sprite {
  const i = cy * COLS + cx;
  let c = crumbled.get(i);
  if (!c || c.t !== t || c.stage !== stage) crumbled.set(i, (c = { t, stage, img: sprite((g) => drawCrumbled(g, t, cx, cy, stage)) }));
  return c.img;
}

/** A tile in its last seconds: it shrinks away from its neighbours over a red-orange glow. */
function drawFallingTile(ctx: CanvasRenderingContext2D, img: Sprite, cx: number, cy: number, secs: number, glow: number): void {
  const x = cx * C, y = cy * C, gap = CRUMBLE_GAP * Math.min(1, secs * 2);
  ctx.fillStyle = `rgb(${Math.round(52 + 178 * glow)},${Math.round(16 + 74 * glow)},${Math.round(10 + 22 * glow)})`;
  ctx.fillRect(x, y, C, C);
  ctx.drawImage(img as CanvasImageSource, x + gap, y + gap, C - 2 * gap, C - 2 * gap);
  ctx.globalAlpha = 0.04 + 0.18 * glow;
  ctx.fillStyle = CRUMBLE_HOT;
  ctx.fillRect(x, y, C, C);
  ctx.globalAlpha = 1;
}

const breakLines = new Map<number, Point[]>();

/** The jagged line along which `ring` breaks off, on its side of the border to the land that stays. */
function breakLine(ring: number): Point[] {
  let pts = breakLines.get(ring);
  if (pts) return pts;
  pts = [];
  const x0 = (ring + 1) * C, y0 = x0, x1 = COLS * C - x0, y1 = ROWS * C - y0, step = C / 4;
  for (const [k, [x, y, dx, dy, n]] of ([[x0, y0, 1, 0, (x1 - x0) / step], [x1, y0, 0, 1, (y1 - y0) / step], [x1, y1, -1, 0, (x1 - x0) / step], [x0, y1, 0, -1, (y1 - y0) / step]] as const).entries()) {
    for (let j = 0; j < n; j++) {
      const out = (j % 2 ? 1.5 : 3.5) + 6 * noise(ring * 4 + k, j, 60), along = (j + (j ? 0.6 * (noise(ring * 4 + k, j, 61) - 0.5) : 0)) * step;
      pts.push({ x: x + dx * along + (j ? dy * out : -(dx - dy) * out), y: y + dy * along - (j ? dx * out : (dx + dy) * out) });
    }
  }
  breakLines.set(ring, pts);
  return pts;
}

function drawBreakLine(ctx: CanvasRenderingContext2D, ring: number, time: number): void {
  const open = clamp(crumbleSecs(time), 0, 1);
  ctx.save();
  ctx.lineJoin = "miter";
  ctx.beginPath();
  breakLine(ring).forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)));
  ctx.closePath();
  for (const [color, width] of [[CRUMBLE_CHIP, 6.5 + 2 * open], [CRUMBLE_DARK, 3.5 + 2 * open]] as const) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke();
  }
  ctx.restore();
}

/** A cell of the ring that just fell: what stood there, how it breaks, and how long it waits. */
interface BrokenCell { t: string; cx: number; cy: number; kind: number; delay: number }
let breaking: { t0: number; cells: BrokenCell[] } | null = null; // the last ring that fell, until all of it has sunk

/** Starts the break-up of every cell that turned into sea between two snapshots. One rumble and one shake for all of it. */
function breakRing(before: string, after: string, next: Readonly<Ents>, fx: Fx): void {
  const cells: BrokenCell[] = [];
  const me = fx.me ? next[fx.me] : undefined;
  let dist = Infinity;
  for (let i = 0; i < after.length; i++) {
    if (after[i] !== WATER || before[i] === WATER) continue;
    const cx = i % COLS, cy = Math.floor(i / COLS);
    if (me) dist = Math.min(dist, Math.hypot(me.x - centre(cx), me.y - centre(cy)));
    if (before[i] === CRATER) continue; // a hole: no stone left to break
    // The break runs around the ring in three waves, a little uneven.
    const wave = 0.5 + 0.5 * Math.sin(Math.atan2(cy - (ROWS - 1) / 2, cx - (COLS - 1) / 2) * 3);
    cells.push({ t: before[i], cx, cy, kind: Math.floor(noise(cx, cy, 100) ** 1.4 * BREAK_PIECES.length), delay: BREAK_STAGGER * (0.6 * wave + 0.4 * noise(cx, cy, 101)) });
  }
  if (!cells.length) return;
  breaking = { t0: fx.time, cells };
  const near = me ? clamp(1 - dist / (5 * C), 0, 1) : 0.4;
  fx.sfx.play("explode", { volume: 0.55 + 0.45 * near, pitch: 0.35 });
  fx.camera.shake(3 + 6 * near, 0.4);
  for (let k = 0; k < Math.min(BREAK_DUST_CELLS, cells.length); k++) {
    const { cx, cy } = cells[Math.floor(((k + 0.5) * cells.length) / BREAK_DUST_CELLS) % cells.length];
    fx.particles.emit({ x: centre(cx), y: centre(cy), count: 4, color: SEAL_DUST, speed: 45, life: 0.5, size: 6, drag: 3, additive: false });
  }
}

/** The outlines of the stones a tile breaks into: wedges around a point near its middle that fill it without a gap. */
function breakShapes(kind: number): Point[][] {
  const n = BREAK_PIECES[kind], hub = { x: C * (0.42 + 0.16 * noise(kind, 1, 110)), y: C * (0.42 + 0.16 * noise(kind, 2, 110)) };
  const turn = noise(kind, 3, 110) * Math.PI * 2;
  const angles = Array.from({ length: n }, (_, k) => turn + ((k + 0.35 * (noise(kind, k, 111) - 0.5)) / n) * Math.PI * 2);
  const rim = (a: number): Point => {
    const dx = Math.cos(a), dy = Math.sin(a);
    const d = Math.min((dx > 0 ? C - hub.x : -hub.x) / (dx || 1e-9), (dy > 0 ? C - hub.y : -hub.y) / (dy || 1e-9));
    return { x: hub.x + dx * d, y: hub.y + dy * d };
  };
  // Each cut has a kink; both stones beside it get the same one.
  const kinks = angles.map((a, k) => {
    const q = rim(a), off = (noise(kind, k, 112) - 0.5) * 9;
    return { x: (hub.x + q.x) / 2 - Math.sin(a) * off, y: (hub.y + q.y) / 2 + Math.cos(a) * off };
  });
  const corners = [[0, 0], [C, 0], [C, C], [0, C]].map(([x, y]) => ({ x, y, a: Math.atan2(y - hub.y, x - hub.x) }));
  return angles.map((a, k) => {
    const j = (k + 1) % n, span = angles[j] + (j ? 0 : Math.PI * 2) - a;
    const past = (b: number) => (((b - a) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
    const between = corners.filter((q) => past(q.a) < span).sort((p, q) => past(p.a) - past(q.a));
    return [hub, kinks[k], rim(a), ...between.map(({ x, y }) => ({ x, y })), rim(angles[j]), kinks[j]];
  });
}

interface Stone { img: Sprite; x: number; y: number; dx: number; dy: number; w: number; h: number } // x, y: its middle in the tile; dx, dy: from there to its picture's corner
const stones = new Map<string, Stone[]>(); // by material and way to break

/** A whole tile of the ring as it last looked. */
const brokenTile = (q: BrokenCell): Sprite => (q.t === PILLAR ? tileArt().sealed[(q.cy * COLS + q.cx) % CRATER_ARTS] : crumbledTile(q.t, q.cx, q.cy, CRUMBLE_OPEN));

/** The stones of a cell, cut from the first tile of its material that breaks this way. */
function stonesOf(q: BrokenCell): Stone[] {
  const look = q.t === "." ? (q.cx + q.cy) % 2 : q.t === "#" && ringOf(q.cx, q.cy) === 0 ? 1 : 0;
  const key = `${q.t}${look}${q.kind}`;
  let list = stones.get(key);
  if (list) return list;
  const tile = brokenTile(q);
  const [top, under] = q.t === "." ? ["#5a5259", "#2b262c"] : q.t === "#" ? ["#4a4350", "#1b1f42"] : q.t === PILLAR ? [CRATER_MARK, CRATER_CRACK] : ["#c4622a", "#6b260d"];
  list = breakShapes(q.kind).map((pts) => {
    // The picture is no larger than the stone: hundreds are drawn at once.
    const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y), left = Math.min(...xs) - 1, up = Math.min(...ys) - 1;
    const w = Math.ceil(Math.max(...xs) + 1 - left), h = Math.ceil(Math.max(...ys) + 1 + BREAK_THICK - up);
    const x = xs.reduce((s, v) => s + v, 0) / pts.length, y = ys.reduce((s, v) => s + v, 0) / pts.length;
    const img = makeSprite(w * SPRITE, h * SPRITE, (g2) => {
      const g = g2 as CanvasRenderingContext2D;
      g.scale(SPRITE, SPRITE);
      g.translate(-left, -up);
      const path = (dy: number) => {
        g.beginPath();
        pts.forEach((p, i) => (i ? g.lineTo(p.x, p.y + dy) : g.moveTo(p.x, p.y + dy)));
        g.closePath();
      };
      g.fillStyle = under;
      for (const dy of [BREAK_THICK, BREAK_THICK / 2]) { path(dy); g.fill(); }
      path(0);
      g.fillStyle = top;
      g.fill();
      g.save();
      g.clip();
      g.drawImage(tile as CanvasImageSource, 0, 0, C, C);
      g.restore();
      g.lineJoin = "round";
      g.strokeStyle = CRUMBLE_CHIP; // the fresh break: pale, to read on the sea
      g.globalAlpha = 0.75;
      g.lineWidth = 1.3;
      g.stroke();
    });
    return { img, x, y, dx: left - x, dy: up - y, w, h };
  });
  stones.set(key, list);
  return list;
}

let foamArt: Sprite | null = null;

/** A ring of foam on the water, seen at a slant. */
const foamRing = (): Sprite => (foamArt ??= sprite((g) => {
  g.translate(C / 2, C / 2);
  g.scale(1, 0.72);
  for (const [r, w, color] of [[15, 5, "rgba(169,216,255,0.45)"], [16, 2.2, "#f2fbff"]] as const) {
    g.beginPath();
    g.arc(0, 0, r, 0, Math.PI * 2);
    g.strokeStyle = color;
    g.lineWidth = w;
    g.stroke();
  }
}));

/** The ring that just fell: each cell breaks into stones that drift apart, tip over, shrink and go under, and leaves foam. */
function drawBreaking(ctx: CanvasRenderingContext2D, time: number): void {
  if (!breaking) return;
  const age = time - breaking.t0;
  if (age < 0 || age >= BREAK_SECS + BREAK_STAGGER) { breaking = null; return; }
  // As the camera closes in, the border leaves the picture.
  const seen = worldOnScreen(), cells = breaking.cells.filter((q) => (q.cx + 1.2) * C > seen.x && (q.cy + 1.2) * C > seen.y && (q.cx - 0.2) * C < seen.x + seen.w && (q.cy - 0.2) * C < seen.y + seen.h);
  ctx.save();
  const foam = foamRing() as CanvasImageSource;
  for (const { cx, cy, delay } of cells) {
    const p = (age - delay) / BREAK_SECS;
    for (let k = 0; k < 1 + ((cx + cy) % 2); k++) {
      const f = (p - 0.22 - k * 0.2) / 0.58;
      if (f <= 0 || f >= 1) continue;
      const size = C * (0.5 + 0.85 * f);
      ctx.globalAlpha = 0.85 * (1 - f);
      ctx.drawImage(foam, centre(cx) + (noise(cx, cy, 120 + k) - 0.5) * 18 - size / 2, centre(cy) + (noise(cx, cy, 122 + k) - 0.5) * 18 - size / 2, size, size);
    }
  }
  for (const q of cells) {
    const p = (age - q.delay) / BREAK_SECS, x = q.cx * C, y = q.cy * C;
    if (p >= 1) continue;
    if (p <= 0) {
      ctx.globalAlpha = 1;
      ctx.drawImage(brokenTile(q) as CanvasImageSource, x, y, C, C);
      continue;
    }
    for (const [k, s] of stonesOf(q).entries()) {
      const own = noise(q.cx * 5 + k, q.cy, 130), f = clamp((p - 0.2 * own) / 0.8, 0, 1);
      if (f >= 0.95) continue; // too faint to see
      const out = 0.42 * (1 - (1 - f) ** 2), size = 1 - 0.6 * f ** 1.4;
      ctx.save();
      ctx.globalAlpha = Math.min(1, 2.2 * (1 - f));
      ctx.translate(x + s.x + (s.x - C / 2) * out, y + s.y + (s.y - C / 2) * out + 5 * f * f);
      ctx.rotate((own < 0.5 ? -1 : 1) * (0.5 + 0.9 * noise(q.cx, q.cy * 5 + k, 131)) * f);
      ctx.scale(size, size * (1 - 0.4 * f)); // it tips: its top turns away
      ctx.drawImage(s.img as CanvasImageSource, s.dx, s.dy, s.w, s.h);
      ctx.restore();
    }
  }
  ctx.restore();
}

/** Ticks since the last snapshot, at most one: makes tick counters run smoothly. */
const sinceTick = (time: number): number => clamp((time - latestAt) * config.tickHz, 0, 1);

/** Adds the first `n` pieces of a crack around (x, y) to the path. */
function crackTo(ctx: CanvasRenderingContext2D, x: number, y: number, line: ReadonlyArray<readonly [number, number]>, n: number): void {
  ctx.moveTo(x, y);
  for (let j = 1; j < line.length && j - 1 < n; j++) {
    const k = Math.min(1, n - j + 1), [ax, ay] = line[j - 1], [bx, by] = line[j];
    ctx.lineTo(x + ax + (bx - ax) * k, y + ay + (by - ay) * k);
  }
}

/** How far each crater with a living player in it is filled (0..1), by cell; the longest stay in it counts. */
export function sealing(time: number): Map<number, number> {
  const cells = new Map<number, number>();
  const rd = playing();
  if (!rd) return cells;
  const tiles = tilesOf(latest["round"]);
  for (const p of Object.values(latest)) {
    const d = p.kind === "player" ? dataOf(p) : {};
    const seal = num(d.seal, 0);
    if (seal <= 0 || d.dead === true) continue;
    const i = Math.floor(p.y / C) * COLS + Math.floor(p.x / C);
    if (tiles[i] !== CRATER) continue;
    // From the tick they came in to the one in which it is sealed.
    cells.set(i, Math.max(cells.get(i) ?? 0, clamp((seal - 1 + sinceTick(time)) / (config.sealTicks - 1), 0, 1)));
  }
  return cells;
}

// --- knocked pillars -------------------------------------------------------------------------------------

const crackArt = (i: number): Sprite => tileArt().cracks[((i % COLS + Math.floor(i / COLS)) >> 1) % CRACK_ARTS]; // pillars stand on even cells
const crackedCells = (rd: Record<string, unknown>): readonly number[] => (Array.isArray(rd.cracked) ? rd.cracked as number[] : []);
const knocksOf = (rd: Record<string, unknown>): readonly PillarKnock[] => (Array.isArray(rd.knocks) ? rd.knocks as PillarKnock[] : []);

/** How far a sliding pillar is on its way (0..1) `age` s after take-off, and the reverse. */
const knockShare = (k: Knock, age: number): number => 1 - (1 - clamp(age / k.secs, 0, 1)) ** 2;
const knockTime = (n: number, secs: number, px: number): number => secs * (1 - Math.sqrt(1 - clamp(px / (n * C), 0, 1)));
const knockPlace = (k: Knock, share: number): Point => ({ x: centre(k.from % COLS) + k.dx * k.n * C * share, y: centre(Math.floor(k.from / COLS)) + k.dy * k.n * C * share });

/** Notes the pillars knocked away between two snapshots of a round: each slides once. Returns the cells whose change it shows by itself. */
function startKnocks(pr: Record<string, unknown>, nr: Record<string, unknown>, before: string, after: string, next: Readonly<Ents>, fx: Fx): Set<number> {
  const cells = new Set<number>(), was = knocksOf(pr);
  let loud = 0;
  for (const q of knocksOf(nr)) {
    if (was.some((o) => o.from === q.from && o.to === q.to && o.left >= q.left)) continue;
    const ax = (q.to % COLS) - (q.from % COLS), ay = Math.floor(q.to / COLS) - Math.floor(q.from / COLS);
    const n = Math.abs(ax) + Math.abs(ay), dx = Math.sign(ax), dy = Math.sign(ay);
    if (!n || (ax && ay)) continue;
    const secs = KNOCK_SECS + KNOCK_CELL_SECS * n, sea = after[q.to] === WATER, t0 = fx.time + KNOCK_WAIT;
    const lane: Knock["lane"] = [];
    cells.add(q.from);
    for (let k = 1; k <= n - (sea ? 1 : 0); k++) {
      const i = q.from + (dx + dy * COLS) * k;
      cells.add(i);
      lane.push({ i, t: before[i], at: knockTime(n, secs, (k - 0.75) * C), hit: false });
    }
    knocks.push({ from: q.from, to: q.to, dx, dy, n, sea, t0, secs, lane, puffed: 0, started: false, landed: false });
    const x0 = centre(q.from % COLS), y0 = centre(Math.floor(q.from / COLS));
    for (const id of Array.isArray(q.hit) ? q.hit : []) {
      const p = next[id];
      if (!p) continue;
      // On the pillar's way: after a lost snapshot their ghost has drifted already.
      const along = clamp((p.x - x0) * dx + (p.y - y0) * dy, C / 2, n * C), side = clamp((p.x - x0) * dy + (p.y - y0) * dx, -C / 3, C / 3);
      crushes.set(id, { x: x0 + dx * along + dy * side, y: y0 + dy * along + dx * side, r: p.r, at: t0 + knockTime(n, secs, along - C / 2), to: sea ? -1 : q.to, land: t0 + secs, hit: false });
    }
    loud = Math.max(loud, nearMe(next, x0, y0, fx));
  }
  if (loud > 0) fx.sfx.play("whoosh", { volume: loud, pitch: 0.4 }); // stone scraping over stone
  return cells;
}

/** Stone chips and a dull crack where a pillar got its cracks. */
function crackPillars(pr: Record<string, unknown>, nr: Record<string, unknown>, next: Readonly<Ents>, fx: Fx): void {
  const was = new Set(crackedCells(pr));
  let loud = 0, n = 0;
  for (const i of crackedCells(nr)) {
    if (was.has(i)) continue;
    was.add(i);
    const x = centre(i % COLS), y = centre(Math.floor(i / COLS));
    loud = Math.max(loud, nearMe(next, x, y, fx));
    if (n++ < CRACK_BURSTS) fx.particles.emit({ x, y, count: 10, color: PILLAR_CHIP, speed: 150, life: 0.5, size: 3.5, drag: 3, gravity: 220, additive: false });
  }
  if (loud > 0) fx.sfx.play("hit", { volume: 0.8 * loud, pitch: 0.65 });
}

/** Everything the sliding pillars set off on their way, each thing once: chips, dust, the thud, and what is left of whoever stood there. */
function runKnocks(fx: Fx): void {
  const share = Math.min(1, KNOCK_FULL_CHIPS / Math.max(1, knocks.length));
  const chips = (x: number, y: number, count: number, color: string, speed: number, k?: Knock) => fx.particles.emit({
    x, y, count: Math.max(1, Math.round(count * share)), color, speed, vx: (k?.dx ?? 0) * 90, vy: (k?.dy ?? 0) * 90, life: 0.6, size: 4, drag: 3, gravity: 200, additive: false,
  });
  for (let j = knocks.length - 1; j >= 0; j--) {
    const k = knocks[j], age = fx.time - k.t0;
    if (age < -KNOCK_WAIT - 0.01 || age >= k.secs + KNOCK_SINK_SECS + 1) { knocks.splice(j, 1); continue; } // the latter: no frame was drawn meanwhile
    if (age < 0) continue;
    if (!k.started) {
      k.started = true;
      const { x, y } = knockPlace(k, 0);
      chips(x, y, 10, PILLAR_CHIP, 170);
      chips(x, y, 8, CRATER_STONE, 120);
    }
    for (const c of k.lane) {
      if (c.hit || age < c.at) continue;
      c.hit = true;
      if (c.t === "." || c.t === CRATER) continue;
      chips(centre(c.i % COLS), centre(Math.floor(c.i / COLS)), 14, c.t === "#" ? PILLAR_CHIP : c.t === PILLAR ? CRATER_STONE : CRATE_COLOR, 160, k);
    }
    const way = knockShare(k, age), at = knockPlace(k, way);
    if (way * k.n * C >= k.puffed + KNOCK_PUFF_STEP) {
      k.puffed = way * k.n * C;
      fx.particles.emit({ x: at.x - k.dx * C * 0.45, y: at.y - k.dy * C * 0.45 + 6, count: Math.ceil(3 * share), color: SEAL_DUST, speed: 45, life: 0.5, size: 6, drag: 3, additive: false });
    }
    if (age >= k.secs && !k.landed) {
      k.landed = true;
      const vol = nearMe(latest, at.x, at.y, fx);
      if (k.sea) {
        fx.particles.emit({ x: at.x, y: at.y, count: Math.ceil(22 * share), color: SPLASH_EDGE, speed: 170, life: 0.6, size: 4, drag: 2, gravity: 260, additive: false });
        fx.sfx.play("hit", { volume: 0.7 * vol, pitch: 0.3 });
      } else {
        chips(at.x, at.y, 10, PILLAR_CHIP, 190);
        fx.particles.emit({ x: at.x, y: at.y + 8, count: Math.ceil(14 * share), color: SEAL_DUST, speed: 200, life: 0.45, size: 6, drag: 5, additive: false });
        fx.sfx.play("hit", { volume: vol, pitch: 0.35 });
        fx.sfx.play("explode", { volume: 0.35 * vol, pitch: 0.5 });
        fx.camera.shake(1 + 4 * vol, 0.2);
      }
    }
    if (age >= k.secs + (k.sea ? KNOCK_SINK_SECS : KNOCK_TRAIL_SECS)) knocks.splice(j, 1);
  }
  for (const [id, c] of crushes) {
    const age = fx.time - c.at;
    if (age >= CRUSH_SECS || age < -1) { crushes.delete(id); continue; }
    if (age < 0 || c.hit) continue;
    c.hit = true;
    fx.particles.emit({ x: c.x, y: c.y, count: 30, color: playerColor(id), speed: 260, life: 0.6, size: 4.5, drag: 4, additive: false });
  }
}

/** The tiles as drawn: what a sliding pillar has not reached yet still stands, and it is not at its place before it stops there. */
function shownTiles(tiles: string, time: number): string {
  if (!tiles || !knocks.some((k) => time < k.t0 + k.secs)) return tiles;
  const out = tiles.split("");
  for (const k of knocks) {
    const age = time - k.t0;
    if (age >= k.secs) continue;
    for (const c of k.lane) {
      if (tiles[c.i] === WATER) continue;
      if (age < c.at) out[c.i] = c.t;
      else if (c.i === k.to) out[c.i] = c.t === CRATER || c.t === PILLAR ? CRATER : ".";
    }
  }
  return out.join("");
}

/** The cracks of the pillars inside the border; those of sealed craters: drawCraters. */
function drawCracked(ctx: CanvasRenderingContext2D, tiles: string): void {
  for (const i of crackedCells(dataOf(latest["round"]))) {
    if (tiles[i] === "#") ctx.drawImage(crackArt(i) as CanvasImageSource, (i % COLS) * C, Math.floor(i / COLS) * C, C, C);
  }
}

/** The pillars on their way, over everybody: larger in flight, over a shadow and a streak of dust. In the sea they go under. */
function drawKnocks(ctx: CanvasRenderingContext2D, fx: Fx): void {
  if (!knocks.length) return;
  const origin = fx.camera.worldToScreen(0, 0);
  ctx.save();
  ctx.translate(origin.x, origin.y);
  ctx.scale(fx.camera.zoom, fx.camera.zoom);
  clipToArena(ctx);
  const { slab } = tileArt();
  for (const k of knocks) {
    const age = fx.time - k.t0, way = knockShare(k, age), at = knockPlace(k, way), start = knockPlace(k, 0);
    const back = way * k.n * C - C / 2; // px from its start to its rear
    if (back > 0 && age < k.secs + KNOCK_TRAIL_SECS) {
      const { dx, dy } = k, ex = start.x + dx * back, ey = start.y + dy * back;
      ctx.globalAlpha = 0.45 * clamp(1 - (age - k.secs) / KNOCK_TRAIL_SECS, 0, 1);
      ctx.fillStyle = SEAL_DUST;
      ctx.beginPath();
      ctx.moveTo(start.x + dy * 5, start.y + dx * 5);
      ctx.lineTo(ex + dy * 16, ey + dx * 16);
      ctx.lineTo(ex - dy * 16, ey - dx * 16);
      ctx.lineTo(start.x - dy * 5, start.y - dx * 5);
      ctx.closePath();
      ctx.fill();
    }
    const under = k.sea ? clamp((age - k.secs) / KNOCK_SINK_SECS, 0, 1) : 0;
    if (age >= k.secs && !k.sea) continue; // the tiles show it now
    if (under > 0) {
      const size = C * (0.8 + 1.2 * under);
      ctx.globalAlpha = 0.9 * (1 - under);
      ctx.drawImage(foamRing() as CanvasImageSource, at.x - size / 2, at.y - size / 2, size, size);
    }
    const up = Math.sin(clamp(age / k.secs, 0, 1) * Math.PI), size = C * (1 + KNOCK_LIFT * up - 0.45 * under);
    if (!under) {
      ctx.globalAlpha = 0.45;
      ctx.fillStyle = "#05060d";
      roundRect(ctx, at.x - C / 2 + 2, at.y - C / 2 + 4 + 8 * up, C, C, 9);
      ctx.fill();
    }
    ctx.globalAlpha = Math.min(1, 1.6 * (1 - under));
    for (const img of [slab, crackArt(k.from)]) ctx.drawImage(img as CanvasImageSource, at.x - size / 2, at.y - size / 2 - 5 * up + 5 * under, size, size);
  }
  ctx.restore();
}

/** A crushed player: they stand until the pillar is there, then the body is squashed flat and wide on the floor. */
function drawCrushed(ctx: CanvasRenderingContext2D, e: Entity, c: Point & { r: number; at: number; to: number; land: number }, time: number): void {
  const age = time - c.at, flat = ease.outBack(clamp(age / CRUSH_IN_SECS, 0, 1)), r = c.r * 1.12;
  ctx.save();
  if (c.to >= 0 && time >= c.land) { // it lies under the pillar: only what sticks out shows
    ctx.beginPath();
    ctx.rect(c.x - 3 * C, c.y - 3 * C, 6 * C, 6 * C);
    ctx.rect((c.to % COLS) * C, Math.floor(c.to / COLS) * C, C, C);
    ctx.clip("evenodd");
  }
  ctx.globalAlpha = clamp((CRUSH_SECS - age) / (CRUSH_SECS - CRUSH_GHOST_SECS), 0, 1);
  ctx.translate(c.x, c.y + 6 * flat);
  ctx.scale(1 + 0.95 * flat, 1 - 0.5 * flat);
  ctx.fillStyle = playerColor(e.id);
  ctx.strokeStyle = "#0b0d1a";
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  for (const side of [-1, 1]) {
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(side * 6.5, -1.5, 5.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#0b0d1a";
    ctx.beginPath();
    ctx.arc(side * 6.5, -1.5, 2, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/** The marks of all craters. A sealed one swells up once when its rim is whole and trembles before it opens again. */
function drawCraters(ctx: CanvasRenderingContext2D, tiles: string, time: number): void {
  const list = dataOf(latest["round"]).pillars;
  const left = new Map((Array.isArray(list) ? list as RoundData["pillars"] : []).map((s) => [s.i, s.left] as const));
  const { craters, sealed } = tileArt(), cracked = crackedCells(dataOf(latest["round"]));
  for (let i = 0; i < tiles.length; i++) {
    if (tiles[i] !== CRATER && tiles[i] !== PILLAR) continue;
    let x = centre(i % COLS), y = centre(Math.floor(i / COLS)), size = C;
    if (tiles[i] === PILLAR) {
      const ticks = Math.max(0, (left.get(i) ?? config.sealedTicks) - sinceTick(time)), secs = ticks / config.tickHz;
      const pop = clamp((time - (pillarPops.get(i) ?? -Infinity)) / SEAL_POP_SECS, 0, 1);
      if (pop < 1) size *= 1 + 0.3 * Math.sin(pop * Math.PI);
      const shake = ticks < SEAL_SHAKE_TICKS ? 0.7 + 1.1 * (1 - ticks / SEAL_SHAKE_TICKS) : 0;
      x += Math.sin(secs * 47) * shake;
      y += Math.cos(secs * 37) * shake * 0.6;
    }
    ctx.drawImage((tiles[i] === PILLAR ? sealed : craters)[i % CRATER_ARTS] as CanvasImageSource, x - size / 2, y - size / 2, size, size);
    if (tiles[i] === PILLAR && cracked.includes(i)) ctx.drawImage(crackArt(i) as CanvasImageSource, x - size / 2, y - size / 2, size, size);
  }
}

/** The tile about to fall in: red-hot with three white flashes in its second, trembling, while cracks run out to its edges. */
function drawCraterWarning(ctx: CanvasRenderingContext2D, time: number): void {
  const rd = playing();
  const i = rd ? num(rd.crater, -1) : -1;
  if (!rd || i < 0) return;
  const t = clamp((config.craterWarnTicks - rd.craterIn + sinceTick(time)) / config.craterWarnTicks, 0, 1);
  const secs = (t * config.craterWarnTicks) / config.tickHz;
  const flash = 0.5 - 0.5 * Math.cos(secs * 3 * Math.PI * 2);
  const shake = 0.6 + 1.4 * t;
  const x = centre(i % COLS) + Math.sin(secs * 61) * shake, y = centre(Math.floor(i / COLS)) + Math.cos(secs * 47) * shake;
  const half = C / 2;
  ctx.save();
  clipToArena(ctx);
  drawGlow(ctx, x, y, C * 1.5, CRATER_HOT, 0.75);
  ctx.globalAlpha = 1;
  ctx.fillStyle = CRATER_HOT;
  ctx.fillRect(x - half, y - half, C, C);
  ctx.globalAlpha = 0.6 * flash;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(x - half, y - half, C, C);
  ctx.globalAlpha = 1;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.strokeStyle = CRATER_CRACK;
  ctx.lineWidth = 1.5 + 1.5 * t;
  ctx.beginPath();
  // Long and forked from the first frame (short bare ones look like a stick figure), at the edges just before it opens.
  const grown = 0.6 + 0.4 * Math.min(1, t * 1.15);
  for (const [c, line] of crackLines((i % CRATER_ARTS) + 0.5).entries()) {
    const n = grown * (line.length - 1);
    crackTo(ctx, x, y, line, n);
    // Two thin side branches, one to each side.
    for (const [from, side] of [[1 + (c % 2), 1], [2 + (c % 2), -1]]) {
      const [px, py] = line[from], a = Math.atan2(py, px) + side * 0.95;
      const len = C * 0.24 * clamp((n - from + 0.6) / 2, 0, 1);
      const to = (d: number, turn: number) => ctx.lineTo(
        x + clamp(px + Math.cos(a + turn) * d, -half, half), y + clamp(py + Math.sin(a + turn) * d, -half, half));
      ctx.moveTo(x + px, y + py);
      to(len * 0.5, side * 0.35);
      to(len, 0);
    }
  }
  ctx.stroke();
  ctx.lineJoin = "miter";
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 3.5;
  ctx.strokeRect(x - half - 1, y - half - 1, C + 2, C + 2);
  ctx.restore();
}

// --- warp tiles ------------------------------------------------------------------------------------------

let warpSprites: { tile: Sprite; swirl: Sprite } | null = null;
/** A warp tile without its swirl, and the swirl, which turns: both `config.warpTilePx` wide. */
function warpArt(): NonNullable<typeof warpSprites> {
  if (warpSprites) return warpSprites;
  const side = config.warpTilePx, m = side / 2;
  const make = (draw: (g: CanvasRenderingContext2D) => void) => makeSprite(side * SPRITE, side * SPRITE, (g) => { g.scale(SPRITE, SPRITE); draw(g as CanvasRenderingContext2D); });
  const tile = make((g) => {
    roundRect(g, 0, 0, side, side, WARP_RAD + 1);
    g.fillStyle = WARP_DARK;
    g.fill();
    const glow = g.createRadialGradient(m, m, 5, m, m, m * 1.25);
    glow.addColorStop(0, "rgba(90,53,255,0)"); // WARP_COLOR
    glow.addColorStop(1, "rgba(90,53,255,1)");
    g.fillStyle = glow;
    g.fill();
    rimPath(g, m, m, m - 0.5 - WARP_RIM_W / 2, WARP_RAD - WARP_RIM_W / 2);
    g.strokeStyle = WARP_LIGHT;
    g.lineWidth = WARP_RIM_W;
    g.stroke();
  });
  const swirl = make((g) => {
    g.lineCap = "round";
    for (const [color, width] of [[WARP_SPARK, 5], ["#ffffff", 2.3]] as const) {
      g.strokeStyle = color;
      g.lineWidth = width;
      for (let arm = 0; arm < WARP_ARMS; arm++) {
        g.beginPath();
        for (let k = 0; k <= 12; k++) {
          const a = (arm / WARP_ARMS) * Math.PI * 2 + (k / 12) * 2.6, r = 2 + (k / 12) * 8.5;
          g.lineTo(m + Math.cos(a) * r, m + Math.sin(a) * r);
        }
        g.stroke();
      }
    }
  });
  warpSprites = { tile, swirl };
  return warpSprites;
}

const WHOLE = { size: 1, turn: 0 }; // the look of everyone who is not warping

/** How a player is drawn around a warp: `size` 1 = as always, 0 = not at all, and the angle they are turned by.
 *  They shrink into the tile, are gone, and grow out of its twin from the second tick on: in the first one the
 *  renderer still blends between the two tiles. */
function warpLook(e: Entity, fx: Fx): { size: number; turn: number } {
  const d = dataOf(e);
  const warp = num(d.warp, 0), cd = num(d.warpCd, 0);
  if (d.dead === true || (warp <= 0 && cd <= 0)) {
    warpSteps.delete(e.id);
    return WHOLE;
  }
  let s = warpSteps.get(e.id);
  if (!s) warpSteps.set(e.id, s = { warp, cd, t: fx.time, x: e.x, y: e.y, lost: false });
  else {
    if (s.warp !== warp || s.cd !== cd) {
      // Out after a lost snapshot is still the first step out; a jump lasts until they are out.
      s.lost = warp > 0 ? s.lost && s.warp > 0 : s.warp > 0;
      s.warp = warp;
      s.cd = cd;
      s.t = fx.time;
    }
    if (warp > 0 && Math.hypot(e.x - s.x, e.y - s.y) > C / 2) s.lost = true; // their tile moved to the core
    s.x = e.x;
    s.y = e.y;
  }
  if (s.lost || cd >= config.warpCooldownTicks) return { size: 0, turn: 0 };
  const since = clamp((fx.time - s.t) * config.tickHz, 0, 1);
  if (warp > 0) {
    const t = clamp((config.warpTransitTicks - warp + since) / WARP_IN_TICKS, 0, 1);
    return { size: 1 - t * t, turn: WARP_SPIN * t * t };
  }
  const t = clamp((config.warpCooldownTicks - 1 - cd + since) / WARP_OUT_TICKS, 0, 1);
  return t < 1 ? { size: Math.max(0, ease.outBack(t)), turn: -WARP_SPIN * (1 - t) ** 2 } : WHOLE;
}

/** What the drawn players tell the warp tiles, and the burst of one who comes out. Returns their look. */
function trackWarp(e: Entity, fx: Fx): { size: number; turn: number } {
  const look = warpLook(e, fx);
  const d = dataOf(e), s = warpSteps.get(e.id);
  if (e.id === fx.me) myWarpWait = { left: s && s.cd > 0 ? Math.max(0, s.cd - clamp((fx.time - s.t) * config.tickHz, 0, 1)) : 0, at: fx.time };
  if (!s) return look;
  if (s.warp > 0) warpTransitAt = fx.time;
  if (look.size <= 0) {
    trails.delete(e.id);
    return look;
  }
  if (s.warp <= 0 && num(d.warpCd, 0) >= config.warpCooldownTicks - WARP_OUT_TICKS && fx.time - (warpBursts.get(e.id)?.t0 ?? -Infinity) > 2 * WARP_BURST_SECS) {
    const x = centre(Math.floor(e.x / C)), y = centre(Math.floor(e.y / C));
    warpBursts.set(e.id, { x, y, t0: fx.time });
    for (let k = 0; k < WARP_SPARKS; k++) { // from around the body: over it they would hide who comes out
      const angle = (k / WARP_SPARKS) * Math.PI * 2, r = config.warpTilePx / 2;
      fx.particles.emit({ x: x + Math.cos(angle) * r, y: y + Math.sin(angle) * r, count: 1, angle, spread: 0.3, color: k % 3 ? WARP_SPARK : playerColor(e.id), speed: 130, life: 0.4, size: 4, drag: 3 });
    }
  }
  return look;
}

/** One warp tile. size: 1 = whole. ready: 0..1 of the local player's cooldown; below 1 it is dim and its rim fills up. */
function drawWarpTile(ctx: CanvasRenderingContext2D, i: number, turn: number, flare: number, ready: number, size = 1): void {
  const { tile, swirl } = warpArt();
  const side = config.warpTilePx, dim = ready < 1 ? WARP_DIM + (1 - WARP_DIM) * flare : 1;
  ctx.save();
  ctx.translate(centre(i % COLS), centre(Math.floor(i / COLS)));
  ctx.scale(size, size);
  drawGlow(ctx, 0, 0, side * (0.85 + 0.35 * flare), WARP_COLOR, (0.5 + 0.5 * flare) * dim);
  ctx.globalAlpha = dim;
  ctx.drawImage(tile as CanvasImageSource, -side / 2, -side / 2, side, side);
  ctx.save();
  ctx.rotate(turn);
  ctx.drawImage(swirl as CanvasImageSource, -side / 2, -side / 2, side, side);
  ctx.restore();
  const h = (side - 1 - WARP_RIM_W) / 2, rad = WARP_RAD - WARP_RIM_W / 2;
  if (flare > 0.01) {
    ctx.globalAlpha = flare;
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = WARP_RIM_W + 1.5 * flare;
    rimPath(ctx, 0, 0, h, rad);
    ctx.stroke();
  }
  if (ready < 1) {
    ctx.globalAlpha = 1;
    ctx.strokeStyle = WARP_LIGHT;
    ctx.lineWidth = WARP_RIM_W;
    ctx.lineCap = "butt";
    const length = rimPath(ctx, 0, 0, h, rad);
    ctx.setLineDash([length * ready, length]);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  ctx.restore();
}

/** The pair on the floor, the rings of those who came out, and the pair folding up where it was before it moved. */
function drawWarps(ctx: CanvasRenderingContext2D, fx: Fx): void {
  const list = dataOf(latest["round"]).warps;
  const cells = Array.isArray(list) ? (list as number[]) : [];
  const dt = fx.time - warpFlareAt;
  const goal = fx.time - warpTransitAt < 0.1 && fx.time >= warpTransitAt ? 1 : 0;
  warpFlare = warpFlareAt < 0 || dt < 0 || dt > 1 ? goal : damp(warpFlare, goal, WARP_FLARE_RATE, dt);
  warpFlareAt = fx.time;
  const age = warpShift ? (fx.time - warpShift.t0) / WARP_SHIFT_SECS : 1;
  if (warpShift && (age < 0 || age >= 1)) warpShift = null;
  const wait = Math.abs(fx.time - myWarpWait.at) < 0.3 ? myWarpWait.left : 0;
  const ready = 1 - wait / config.warpCooldownTicks;
  const turn = fx.time * WARP_TURN;
  if (warpShift) for (const i of warpShift.cells) drawWarpTile(ctx, i, turn - age * WARP_FLARE_TURN, 0, 1, (1 - age) ** 2);
  const size = warpShift ? Math.max(0.01, ease.outBack(age)) : 1;
  for (const i of cells) drawWarpTile(ctx, i, turn + WARP_FLARE_TURN * 0.1 * warpFlare, warpFlare, ready, size);
  for (const [id, b] of warpBursts) {
    const t = (fx.time - b.t0) / WARP_BURST_SECS;
    if (t < 0 || t >= 2) { warpBursts.delete(id); continue; }
    if (t >= 1) continue;
    const out = 1 - (1 - t) ** 2;
    ctx.beginPath();
    ctx.arc(b.x, b.y, WARP_BURST_R[0] + (WARP_BURST_R[1] - WARP_BURST_R[0]) * out, 0, Math.PI * 2);
    ctx.globalAlpha = 1 - t;
    ctx.strokeStyle = WARP_COLOR;
    ctx.lineWidth = 2 + 6 * (1 - t);
    ctx.stroke();
    ctx.strokeStyle = WARP_LIGHT;
    ctx.lineWidth = 1 + 2 * (1 - t);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

const ZOOM_SPEED = 2.5; // how fast the camera closes in after a ring sank (higher = faster)

/** How much closer the camera is than at the start of a round, eased. */
let closeUp = 1;
let closeUpAt = -1;

/** The zoom for `sunk` rings: the island and one cell of sea around it fill the arena's place on screen. */
export function closeUpFor(sunk: number): number {
  return Math.min(COLS / (COLS - 2 * sunk), ROWS / (ROWS - 2 * sunk));
}

/** Eases the camera towards the land that is left. Returns the part of the world in the arena's place on screen. */
function closeIn(fx: Fx): { x: number; y: number; w: number; h: number } {
  const goal = closeUpFor(clamp(num(dataOf(latest["round"]).sunk, 0), 0, config.sinkMaxRings));
  // The first frame, and one after a long pause, starts where it belongs.
  const dt = fx.time - closeUpAt;
  closeUp = closeUpAt < 0 || dt < 0 || dt > 1 ? goal : damp(closeUp, goal, ZOOM_SPEED, dt);
  if (Math.abs(closeUp - goal) < 0.001) closeUp = goal;
  closeUpAt = fx.time;
  return worldOnScreen();
}

function worldOnScreen(): { x: number; y: number; w: number; h: number } {
  const w = scene.width / closeUp, h = scene.height / closeUp;
  return { x: (scene.width - w) / 2, y: (scene.height - h) / 2, w, h };
}

/** Closed in, the sea and the shockwaves reach past the arena's place, under the HUD: cut them off there. */
function clipToArena(ctx: CanvasRenderingContext2D): void {
  if (closeUp <= 1) return;
  const { x, y, w, h } = worldOnScreen();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
}

export function drawBackground(ctx: CanvasRenderingContext2D, fx: Fx): void {
  // Fit the arena on screen, clear of the HUD; as rings sink, the land that is left.
  const { viewW, viewH } = fx.camera;
  const layout = hudLayout(viewW, viewH);
  const part = closeIn(fx);
  const zoom = layout.zoom * closeUp;
  fx.camera.zoom = zoom;
  fx.camera.bounds = { x: part.x - layout.arena.x / zoom, y: part.y - layout.arena.y / zoom, w: viewW / zoom, h: viewH / zoom };
  // A soft light behind the arena.
  drawGlow(ctx, scene.width / 2, scene.height / 2, scene.width, "#4a3fb0", 0.3, 1);
  ctx.save();
  clipToArena(ctx);
  runKnocks(fx);
  const real = tilesOf(latest["round"]), tiles = shownTiles(real, fx.time);
  const sea: Array<[number, number]> = [];
  const secs = crumbleSecs(fx.time), glow = crumbleGlow(fx.time);
  if (!playing()) crumbled.clear();
  for (let cy = 0; cy < ROWS; cy++) {
    for (let cx = 0; cx < COLS; cx++) {
      const x = cx * C, y = cy * C;
      const t = tiles ? tiles[cy * COLS + cx] : cx === 0 || cy === 0 || cx === COLS - 1 || cy === ROWS - 1 || (cx % 2 === 0 && cy % 2 === 0 && !(cy === REACTOR_CY && Math.abs(cx - REACTOR_CX) <= 1)) ? "#" : ".";
      if (t === WATER) { sea.push([cx, cy]); continue; }
      const stage = t === CRATER || t === PILLAR ? -1 : crumbleStage(cx, cy, fx.time);
      const img = stage < 0 ? tileImage(t, cx, cy) : crumbledTile(t, cx, cy, stage);
      if (secs >= 0 && stage > CRUMBLE_LIGHT) drawFallingTile(ctx, img, cx, cy, secs, glow);
      else ctx.drawImage(img as CanvasImageSource, x, y, C + 0.3, C + 0.3);
    }
  }
  if (sea.length) {
    drawWater(ctx, sea, fx.time);
    drawShore(ctx, tiles, fx.time);
    drawBreaking(ctx, fx.time);
  }
  drawCracked(ctx, tiles);
  drawCraters(ctx, tiles, fx.time);
  const rd = playing();
  if (rd && rd.sunk < config.sinkMaxRings && rd.sinkIn > 0) drawBreakLine(ctx, rd.sunk + 1, fx.time);
  drawWarps(ctx, fx); // over that line, which runs along the edge of some
  ctx.restore();
  drawPrints(ctx, fx.time);
  drawReactorReach(ctx, real);
  drawReactorRespawn(ctx, fx);
  drawCraterWarning(ctx, fx.time);
  drawSwapPickup(ctx, fx);
}

function drawTrail(ctx: CanvasRenderingContext2D, e: Entity, fx: Fx, strength = 1): void {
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
    const alpha = Math.max(0, 0.35 * (1 - age / 2)) * strength;
    if (alpha <= 0) continue;
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    ctx.moveTo(line[i].x, line[i].y);
    ctx.lineTo(line[i + 1].x, line[i + 1].y);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

/** The beat of everything that shows a pot of pending knockouts, 0..1: the badge and the carrier's glow swell together. */
const potBeat = (time: number): number => pulse(time, 1 / POT_PULSE_HZ);

const discs: Array<{ id: string; x: number; y: number; r: number }> = []; // the players and bombs drawn so far this frame, without their rings
const potGlows = new Map<number, Sprite>(); // by the share of the radius that lies under the player

/** A gold disc, solid up to `share` of its radius and fading to nothing at the rim. Not additive: that turns grey on the sea's blue. */
function potGlow(share: number): Sprite {
  let s = potGlows.get(share);
  if (!s) {
    s = makeSprite(128, 128, (g) => {
      const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
      for (const [at, alpha] of [[0, 1], [share, 1], [share + (1 - share) * 0.5, 0.55], [1, 0]]) grad.addColorStop(at, `rgba(255,194,26,${alpha})`); // STREAK_COLOR
      g.fillStyle = grad;
      g.fillRect(0, 0, 128, 128);
    });
    potGlows.set(share, s);
  }
  return s;
}

/** Gold glow under a living player who carries pending knockouts, around whatever ring they wear. It leaves out the players
 *  and bombs drawn before this one, so it lies under them too. */
function drawPotGlow(ctx: CanvasRenderingContext2D, e: Entity, d: Record<string, unknown>, fx: Fx, size: number): void {
  const pend = num(d.pend, 0);
  if (pend <= 0) return;
  const step = clamp(pend, 1, POT_GLOW_STEPS) - 1, beat = potBeat(fx.time);
  const inner = d.shield === true ? e.r + shieldGap(d) + 2 : d.lead === true ? e.r + 12 : num(d.boost, 0) > 0 ? e.r + 6 : e.r * 1.12;
  const radius = inner + 10 + 2 * step + 3.5 * beat;
  ctx.save();
  for (const o of discs) {
    if (size !== 1) break; // the canvas is turned and scaled
    if (o.id === e.id || Math.hypot(o.x - e.x, o.y - e.y) >= radius + o.r) continue;
    ctx.beginPath();
    ctx.rect(e.x - radius, e.y - radius, radius * 2, radius * 2);
    ctx.arc(o.x, o.y, o.r, 0, Math.PI * 2);
    ctx.clip("evenodd");
  }
  ctx.globalAlpha = 0.55 + 0.1 * step + 0.25 * beat;
  ctx.drawImage(potGlow(Math.round((inner / (inner + 14)) * 20) / 20) as CanvasImageSource, e.x - radius, e.y - radius, radius * 2, radius * 2);
  ctx.restore();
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

/** The one bomb slot of a player: ready to drop, out on the field, or empty and recharging. `share` (0..1) of the recharge is done. */
export function bombSlot(bombs: number, out: boolean, extraIn: number): { state: "ready" | "out" | "charging"; share: number } {
  if (bombs <= 0) return { state: "charging", share: clamp(1 - extraIn / config.extraBombTicks, 0, 1) };
  return { state: out ? "out" : "ready", share: 1 };
}

/** Which way a player faces; before the first input: down, as in the rules. */
function facing(d: Record<string, unknown>): { dx: number; dy: number } {
  const dx = num(d.fx, 0), dy = num(d.fy, 0);
  return dx === 0 && dy === 0 ? { dx: 0, dy: 1 } : { dx, dy };
}

/** How far a player is with charging their bomb (0..1); 0 also in the first ticks of a press. */
export function chargeShare(d: Record<string, unknown>): number {
  const charge = num(d.charge, 0);
  return d.dead === true || charge < CHARGE_SHOW_TICKS ? 0 : clamp(charge / config.heavyChargeTicks, 0, 1);
}

/** Space kept free above the head for whatever sits there now (rings); the bomb bar and the name stack on top of it. */
function headroom(d: Record<string, unknown>): number {
  if (d.shield === true) return shieldGap(d) + 3;
  if (d.lead === true) return 12;
  if (num(d.boost, 0) > 0) return 9;
  return num(d.protect, 0) > 0 ? 6 : 3;
}

/** The middle of a living player's bomb bar in the arena. */
function barAt(e: Entity): Point {
  return { x: e.x, y: e.y - e.r - headroom(dataOf(e)) - BAR_H / 2 };
}

/** Shares (0..1) of the bar's width that are lit, gold and green, each from the left end. `share` counts while the slot recharges,
 *  `charge` (1 = heavy) while the bomb lies on the field, `saved` (of a recharge) whenever none runs. */
export function barFill(state: "ready" | "out" | "charging", share: number, charge = 0, saved = 0): { lit: number; gold: number; green: number } {
  const green = clamp(saved, 0, 1);
  if (state === "ready") return { lit: 1, gold: 0, green };
  if (state === "out") return { lit: 0, gold: clamp(charge, 0, 1), green };
  return { lit: clamp(share, 0, 1), gold: 0, green: 0 };
}

/** The text on the bar: the whole seconds left of a recharge, else nothing. */
export function barLabel(state: "ready" | "out" | "charging", extraIn: number): string {
  return state === "charging" && extraIn > 0 ? `${Math.ceil(extraIn / config.tickHz)}s` : "";
}

/** What the bar of a player shows now, lengths as shares of its width. From the last snapshot: the drawn entity lags behind it and
 *  would show a ready bomb right after the blast. `price`: what a press now would cost, 0 if it would not blow their bomb. `debt`:
 *  what is still owed for that, before the recharge itself lights any. `flashes`: the parts just added or paid back, with their opacity.
 *  `save`: the same for the green part. `refund`: a knockout just paid; `share` is 1 for a chained one. */
function barNow(e: Entity, time: number): { state: "ready" | "out" | "charging"; lit: number; gold: number; green: number; heavy: boolean; price: number; debt: number; label: string; flashes: Array<{ from: number; to: number; alpha: number }>; flashColor: string; save?: { from: number; to: number; alpha: number }; refund?: { share: number; alpha: number } } {
  const d = dataOf(latest[e.id] ?? e);
  const extraIn = num(d.extraIn, 0);
  const part = (ticks: number) => ticks / config.extraBombTicks;
  const { state } = bombSlot(num(d.bombs, config.bombsPerPlayer), bombsOut.has(e.id), extraIn);
  const bomb = state === "out" ? bombsOut.get(e.id) : undefined;
  const heavy = bomb?.heavy === true;
  const price = bomb !== undefined && cellAt(latest[e.id] ?? e) !== bomb.cell && num(d.charge, 0) <= 0 && dataOf(latest["round"]).phase !== "results" ? part(TRIGGER_COST_TICKS) : 0;
  const flashes: Array<{ from: number; to: number; alpha: number }> = [];
  let flashColor = BAR_FLASH;
  const paid = refunds.get(e.id), paidAge = paid ? time - paid.t0 : -1;
  const fade = (age: number, secs: number) => 1 - (age / secs) ** 2;
  const share = 1 - part(extraIn); // below 0: in debt
  if (state === "charging") {
    let later = 0; // ticks added by the jumps after this one
    for (const j of [...(barJumps.get(e.id) ?? [])].reverse()) {
      const age = time - j.t0;
      if (age >= CUT_FLASH_SECS) break;
      // Time has gone on since: that part is not the jump's.
      const to = share - part(later + (latestAt - j.t0) * config.tickHz);
      const from = to - part(j.ticks);
      // Debt lies left to right too, so what it lost sits between its old end (-from) and its new one (-to); a jump over 0 flashes both.
      flashes.push({ from: from < 0 ? Math.max(0, -to) : from, to: Math.min(1, Math.max(-from, to)), alpha: fade(age, CUT_FLASH_SECS) });
      later += j.ticks;
    }
  } else if (state === "ready") {
    const fullAt = barFulls.get(e.id) ?? -Infinity, age = time - fullAt;
    if (paid?.t0 === fullAt) flashColor = REFUND_FLASH;
    if (age >= 0 && age < BAR_FULL_SECS) flashes.push({ from: 0, to: 1, alpha: fade(age, BAR_FULL_SECS) });
  }
  const debt = state === "charging" ? clamp(-share, 0, part(TRIGGER_COST_TICKS)) : 0;
  const grown = barSaves.get(e.id), age = grown ? time - grown.t0 : -1;
  const save = grown && state !== "charging" && age >= 0 && age < SAVED_FLASH_SECS
    ? { from: part(grown.from), to: Math.min(1, part(grown.to)), alpha: fade(age, SAVED_FLASH_SECS) } : undefined;
  const refund = paid && paidAge >= 0 && paidAge < REFUND_SECS ? { share: refundShare(paid.ticks), alpha: fade(paidAge, REFUND_SECS) } : undefined;
  return { state, ...barFill(state, share, heavy ? 1 : chargeShare(d), part(num(d.saved, 0))), heavy, price, debt, label: barLabel(state, extraIn), flashes, flashColor, save, refund };
}

/** px from the bar's left end to a share of its width. */
const barX = (share: number): number => BAR_PAD + share * BAR_IN;

/** The bomb bar of a living player, the only sign of their bomb, with its upper left corner at (0, 0) and the canvas scaled by `zoom`. */
function drawBar(ctx: CanvasRenderingContext2D, e: Entity, time: number, zoom: number, alpha = 1): void {
  const { state, lit, gold, green, heavy, price, debt, label, flashes, flashColor, save, refund } = barNow(e, time);
  const part = (from: number, to: number, color: string, top = BAR_PAD) => {
    if (to <= from) return;
    ctx.fillStyle = color;
    ctx.fillRect(barX(from), top, (to - from) * BAR_IN, BAR_H - BAR_PAD - top);
  };
  // Green has the whole height, but leaves the price and the charge a strip above it as far as they reach.
  const shared = Math.max(price, gold);
  const greenPart = (from: number, to: number, color: string) => {
    part(from, Math.min(to, shared), color, BAR_H - BAR_PAD - BAR_SAVED_SHARE * (BAR_H - 2 * BAR_PAD));
    part(Math.max(from, shared), to, color);
  };
  ctx.globalAlpha = alpha;
  if (heavy) for (const at of [0.15, 0.5, 0.85]) drawGlow(ctx, barX(at), BAR_H / 2, 15, BAR_GOLD, 0.6 + 0.2 * pulse(time, 1 / HEAVY_PULSE_HZ));
  else if (gold > 0) drawGlow(ctx, barX(gold), BAR_H / 2, 15, BAR_GOLD, 0.9);
  if (refund) for (const at of [0.15, 0.5, 0.85]) drawGlow(ctx, barX(at), BAR_H / 2, 20 + 14 * refund.share, BAR_SAVED, refund.alpha);
  ctx.fillStyle = BAR_BACK; // over the glow, which would hide how far the charge is
  roundRect(ctx, 0, 0, BAR_W, BAR_H, 3);
  ctx.fill();
  part(0, 1, BAR_DIM);
  part(0, lit, BAR_LIT);
  part(0, gold, BAR_GOLD);
  part(0, price, BAR_PRICE);
  part(0, debt, BAR_DEBT);
  greenPart(0, green, BAR_SAVED);
  for (const f of flashes) {
    ctx.globalAlpha = f.alpha * alpha;
    part(f.from, f.to, flashColor);
    if (state === "charging") drawGlow(ctx, barX(f.to), BAR_H / 2, 10, BAR_FLASH, 0.8);
  }
  if (save) {
    ctx.globalAlpha = save.alpha * alpha;
    greenPart(save.from, save.to, REFUND_FLASH);
    drawGlow(ctx, barX(save.to), BAR_H / 2, 10, REFUND_FLASH, 0.8);
  }
  ctx.globalAlpha = alpha;
  // Counted from the right end, like the time left: the label changes as the fill passes a mark.
  ctx.fillStyle = BAR_BACK;
  for (let left = config.tickHz; left < config.extraBombTicks; left += config.tickHz) {
    ctx.fillRect(barX(1 - left / config.extraBombTicks) - BAR_MARK_W / 2, BAR_PAD, BAR_MARK_W, BAR_H - 2 * BAR_PAD);
  }
  if (!label) return;
  const px = Math.max(BAR_LABEL_PX, BAR_LABEL_MIN_SCREEN_PX / zoom);
  ctx.font = font(px, 800);
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  ctx.lineJoin = "round";
  ctx.lineWidth = px * BAR_LABEL_EDGE;
  ctx.strokeStyle = BAR_BACK;
  const y = BAR_H / 2 + px * 0.355; // half the height of its digits
  ctx.strokeText(label, BAR_W / 2, y);
  ctx.fillStyle = BAR_TEXT;
  ctx.fillText(label, BAR_W / 2, y);
}

/** How strong a refund shows: 1 for a single chained knockout. */
const refundShare = (ticks: number): number => Math.min(REFUND_SHARE_MAX, ticks / config.koChainRefundTicks);

/** A green ring from each scorer's body outward when knockouts pay back recharge time. Needs the players drawn in this frame (`barSpots`). */
function drawRefunds(ctx: CanvasRenderingContext2D, fx: Fx): void {
  const z = fx.camera.zoom;
  for (const [id, f] of refunds) {
    const t = (fx.time - f.t0) / REFUND_SECS;
    if (t >= 1) refunds.delete(id);
    const spot = barSpots.get(id), e = spot?.e;
    if (!e || spot.size < 1 || t < 0 || t >= 1) continue;
    const share = refundShare(f.ticks);
    const s = fx.camera.worldToScreen(e.x, e.y);
    const w = REFUND_RING_W * share * (1 - 0.5 * t);
    ctx.beginPath();
    ctx.arc(s.x, s.y, (e.r + (REFUND_RING_R[0] + REFUND_RING_R[1] * share - e.r) * (1 - (1 - t) ** 2)) * z, 0, Math.PI * 2); // fast at first
    ctx.globalAlpha = 0.6 * (1 - t); // gone early: it would turn the fading green dark
    ctx.strokeStyle = REFUND_DARK;
    ctx.lineWidth = (w + 3) * z;
    ctx.stroke();
    ctx.globalAlpha = 1 - t * t;
    ctx.strokeStyle = BAR_SAVED;
    ctx.lineWidth = w * z;
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

/** How strong each bar shows, given from the topmost down: a bar fades as bars above cover it and is gone once half of it or 30 % of
 *  its label is hidden, so that a crowd is no pile of half labels. A faded bar hides others less. Without a clock: it only follows where
 *  the players stand. */
export function barAlphas(spots: Point[]): number[] {
  const out: number[] = [];
  for (const p of spots) {
    let bar = 0, label = 0; // the hidden share of each
    out.forEach((a, k) => {
      const dx = Math.abs(p.x - spots[k].x), dy = Math.abs(p.y - spots[k].y);
      const under = (w: number, h: number) => (a * clamp((w + BAR_W) / 2 - dx, 0, w) * clamp((h + BAR_H) / 2 - dy, 0, h)) / (w * h);
      bar += under(BAR_W, BAR_H);
      label += under(BAR_LABEL_W, BAR_LABEL_H);
    });
    const strength = (hidden: number, whole: number, gone: number) => clamp((gone - hidden) / (gone - whole), 0, 1);
    out.push(Math.min(strength(bar, 0.25, 0.5), strength(label, 0.05, 0.3)));
  }
  return out;
}

/** The bars of this frame. Where two overlap the left one lies on top, so that its end shows whether it is full; the local player's always does. */
function drawBars(ctx: CanvasRenderingContext2D, fx: Fx): void {
  const z = fx.camera.zoom;
  const order = [...barSpots].sort(([a, p], [b, q]) => Number(a === fx.me) - Number(b === fx.me) || q.x - p.x);
  const alphas = barAlphas(order.map(([, at]) => at).reverse()).reverse();
  for (const [i, [, at]] of order.entries()) {
    if (alphas[i] <= 0) continue;
    const s = fx.camera.worldToScreen(at.x - (BAR_W / 2) * at.size, at.y - (BAR_H / 2) * at.size);
    ctx.save();
    ctx.translate(Math.round(s.x), Math.round(s.y)); // whole px: marks and label do not shimmer while the player walks
    ctx.scale(z * at.size, z * at.size);
    drawBar(ctx, at.e, fx.time, z, alphas[i]);
    ctx.restore();
  }
}

/** One shoe print around (0, 0), pointing to +x: 16 px long, a sole and a heel. Lit: white with an edge in `color`. */
function drawFoot(ctx: CanvasRenderingContext2D, color: string, lit: boolean): void {
  const layers: Array<[string, number]> = lit ? [[FOOT_DARK, FOOT_EDGE + 1.4], [color, FOOT_EDGE], [FOOT_LIGHT, 0]] : [[FOOT_DARK, FOOT_EDGE], [color, 0]];
  for (const [fill, grow] of layers) {
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.ellipse(3.2, 0, 4.8 + grow, 4 + grow, 0, 0, Math.PI * 2);
    ctx.moveTo(-5.7 + 2.3 + grow, 0);
    ctx.ellipse(-5.7, 0, 2.3 + grow, 2.9 + grow, 0, 0, Math.PI * 2);
    ctx.fill();
  }
}

/** The footprints on the floor, in their players' colours: lit for a moment when their tile pays, then a fading ghost. */
function drawPrints(ctx: CanvasRenderingContext2D, time: number): void {
  for (const p of prints) {
    const age = time - p.paid; // -Infinity until then
    const lit = age >= 0 && age < FOOT_LIT_SECS;
    const ghost = age >= FOOT_LIT_SECS ? FOOT_GHOST_ALPHA * clamp(1 - (age - FOOT_LIT_SECS) / FOOT_GHOST_SECS, 0, 1) : 1;
    const shown = lit ? 1 : clamp((time - p.t0 - FOOT_DELAY) / FOOT_IN_SECS, 0, 1);
    const alpha = shown * ghost * clamp(1 - (time - p.out) / FOOT_OUT_SECS, 0, 1);
    if (alpha <= 0) continue;
    const scale = lit ? FOOT_POP + (1 - FOOT_POP) * (age / FOOT_LIT_SECS) : 1;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(p.x, p.y);
    ctx.rotate(p.turn);
    ctx.scale(scale, scale);
    drawFoot(ctx, playerColor(p.owner), lit);
    ctx.restore();
  }
}

/** Where a player who walked from `q` to `p` was `back` px before `p`, and the direction they walked in there. */
function stepAt(q: Entity, p: Entity, back: number): { x: number; y: number; turn: number } {
  const dx = p.x - q.x, dy = p.y - q.y, ax = Math.abs(dx), ay = Math.abs(dy);
  if (ax + ay === 0) {
    const f = facing(dataOf(p));
    return { x: p.x, y: p.y, turn: Math.atan2(f.dy, f.dx) };
  }
  const alongX = dx >= 0 ? 0 : Math.PI, alongY = dy >= 0 ? Math.PI / 2 : -Math.PI / 2;
  if (Math.min(ax, ay) <= config.moveSpeed) { // straight on, give or take lining up at a corner
    const k = clamp(back / (ax + ay), 0, 1);
    return { x: p.x - dx * k, y: p.y - dy * k, turn: ax > ay ? alongX : alongY };
  }
  // Around a corner, not across the pillar in it: first on in the old direction.
  const xLast = Math.abs(q.vx) < Math.abs(q.vy);
  const last = xLast ? ax : ay;
  const b2 = clamp(back - last, 0, ax + ay - last), b1 = Math.min(back, last);
  return xLast
    ? { x: p.x - Math.sign(dx) * b1, y: p.y - Math.sign(dy) * b2, turn: back <= last ? alongX : alongY }
    : { x: p.x - Math.sign(dx) * b2, y: p.y - Math.sign(dy) * b1, turn: back <= last ? alongY : alongX };
}

/** Ticks the first `tiles` tiles of a recharge take off it, as in the rules. */
function walkCutOf(tiles: number): number {
  return Math.min(Math.floor((tiles * config.walkCutTicks) / config.walkCutTiles), config.walkCutMaxTicks);
}

/** The slot of `q` was full again in `p`, `ticks` later: how many tiles paid before that, and the px walked since the last of them.
 *  The slot itself no longer tells (its walking progress is 0 again), so this replays the ticks. No tile if something else filled it. */
function tilesUntilFull(q: Entity, p: Entity, ticks: number): { paid: number; rest: number } {
  const a = dataOf(q), b = dataOf(p);
  const speed = config.moveSpeed * (num(a.boost, 0) > 0 || num(b.boost, 0) > 0 ? config.speedBoostFactor : 1);
  // One tick: the move is known. More: the way between the two places, as far as legs carry.
  const moved = ticks <= 1 ? Math.abs(p.vx) + Math.abs(p.vy) : Math.min(ticks * speed, Math.abs(p.x - q.x) + Math.abs(p.y - q.y));
  const steps = num(a.steps, 0);
  let left = num(a.extraIn, 0); // the recharge itself counts before the walk of a tick
  let walked = num(a.walked, 0), paid = 0;
  for (let t = 1; t <= ticks; t++) {
    if (--left <= 0) return { paid, rest: walked + (moved * (ticks - t + 1)) / ticks };
    walked += moved / ticks;
    if (walked < C - 1e-6) continue;
    walked = Math.max(0, walked - C);
    paid++;
    left -= walkCutOf(steps + paid) - walkCutOf(steps + paid - 1);
    if (left <= 0) return { paid, rest: walked + (moved * (ticks - t)) / ticks };
  }
  return { paid: 0, rest: 0 }; // time was left: crates or a knockout filled it
}

/** Leaves the pair of prints of one tile, whose middle the player passed `back` px before `p`. */
function leavePair(q: Entity, p: Entity, back: number, time: number): void {
  if (prints.length + 2 > PRINTS_MAX) return;
  const { x, y, turn } = stepAt(q, p, back);
  const dx = Math.cos(turn), dy = Math.sin(turn);
  for (const side of [-1, 1]) {
    prints.push({ owner: p.id, x: x + dx * FOOT_STRIDE * side - dy * FOOT_SPREAD * side, y: y + dy * FOOT_STRIDE * side + dx * FOOT_SPREAD * side, turn, t0: time, paid: Infinity, out: Infinity });
  }
}

/** The tile under way of this player paid: its pair lights up. */
function lightPair(id: string, time: number): void {
  for (const p of prints) if (p.owner === id && p.paid === Infinity && p.out === Infinity) p.paid = time;
}

/** Whether a bomb came out of its owner's slot: revenge and spilled bombs did not, and the reactor and hot potatoes have no owner. */
function isSlotBomb(e: Entity): boolean {
  const type = dataOf(e).type;
  return e.kind === "bomb" && type !== REVENGE_BOMB && type !== REACTOR_BOMB && type !== SPILL_BOMB && type !== POTATO_BOMB;
}

/** The swap that happened between two snapshots of a round, if one did. */
function swapBetween(prev: Readonly<Ents> | null, next: Readonly<Ents>): NonNullable<RoundData["swapped"]> | null {
  const s = dataOf(next["round"]).swapped as RoundData["swapped"] | undefined;
  return s && prev && !dataOf(prev["round"]).swapped && Number.isFinite(s.x) && Number.isFinite(s.y) ? s : null;
}

/** What shortens the recharges, from the change between two snapshots. Footprints of everyone who walks meanwhile: a pair in the
 *  middle of each tile, which lights up when the tile pays. Crates and a sealed crater: the part of the bar they added flashes. */
function trackSteps(prev: Readonly<Ents> | null, next: Readonly<Ents>, sameRound: boolean, fx: Fx): void {
  const traded = sameRound ? swapBetween(prev, next) : null;
  const time = fx.time;
  const fade = (id: string) => { for (const p of prints) if (p.owner === id && p.paid === Infinity) p.out = Math.min(p.out, time); };
  const ticks = Math.max(1, num(dataOf(prev?.["round"]).ticksLeft, 0) - num(dataOf(next["round"]).ticksLeft, 0));
  const samePhase = dataOf(prev?.["round"]).phase === dataOf(next["round"]).phase; // else ticksLeft starts anew
  const triggered = new Set<string>(); // who just blew their own bomb: their recharge starts longer
  for (const e of Object.values(next)) if (e.kind === "blast" && !prev?.[e.id]) triggered.add(str(dataOf(e).remote, ""));
  const blasted = new Set<string>(); // whose own bomb went off, and was not lost to water or a crater
  for (const e of Object.values(prev ?? {})) {
    if (isSlotBomb(e) && !next[e.id] && Object.values(next).some((o) => o.kind === "blast" && o.x === e.x && o.y === e.y)) blasted.add(str(dataOf(e).owner, ""));
  }
  for (const p of Object.values(next)) {
    if (p.kind !== "player") continue;
    const q = prev?.[p.id];
    const a = dataOf(q), b = dataOf(p);
    if (!q || !sameRound || a.dead === true || b.dead === true) {
      fade(p.id);
      barJumps.delete(p.id);
      barFulls.delete(p.id);
      barSaves.delete(p.id);
      refunds.delete(p.id);
      continue;
    }
    // No prints lead from one warp tile to the other, nor between two players who traded places.
    const warping = num(a.warp, 0) > 0 || num(b.warp, 0) > 0 || p.id === traded?.by || p.id === traded?.leader;
    if (warping) for (const f of prints) if (f.owner === p.id) f.out = Math.min(f.out, time);
    const was = num(a.extraIn, 0), left = num(b.extraIn, 0);
    const full = left <= 0;
    const refunded = refundTicks(p.id, a, b, prev, next);
    if (refunded > 0) refunds.set(p.id, { t0: time, ticks: refunded });
    // The latter: the crates or knockouts of the blast itself filled it, or saved time covered all of the recharge.
    if (full && (was > 0 || blasted.has(p.id))) barFulls.set(p.id, time);
    // A blast spends all that was saved, so what is there after it is new.
    const before = num(a.saved, 0), saved = num(b.saved, 0), kept = blasted.has(p.id) ? 0 : before;
    if (saved > kept) barSaves.set(p.id, { t0: time, from: kept, to: saved });
    else if (saved < before || blasted.has(p.id)) barSaves.delete(p.id);
    if (full && was <= 0) { // nothing to walk for
      fade(p.id);
      continue;
    }
    const fresh = !full && (was <= 0 || left > was || num(b.steps, 0) < num(a.steps, 0)); // a new recharge
    if (fresh) {
      fade(p.id);
      barJumps.delete(p.id);
    }
    const from = fresh ? 0 : num(a.walked, 0), first = fresh ? 0 : num(a.steps, 0);
    const { paid, rest } = full ? tilesUntilFull(q, p, ticks) : { paid: num(b.steps, 0) - first, rest: num(b.walked, 0) };
    const jumps = (barJumps.get(p.id) ?? []).filter((j) => time < j.t0 + CUT_FLASH_SECS);
    for (let i = 0; i <= paid; i++) {
      const mark = (i + 0.5) * C, end = paid * C + rest;
      if (!warping && mark > from && mark <= end && (i < paid || !full)) leavePair(q, p, end - mark, time);
      if (i === paid) break; // the tile under way
      lightPair(p.id, time);
    }
    // What neither time nor tiles explain, crates did, or a sealed crater. How long a new recharge has run is unknown: less than one crate's worth.
    // It started shorter by what was saved. A knockout between the two snapshots came before the blast and was saved, too: later it would have filled the slot.
    const refund = Math.max(0, refunded - was);
    const usual = config.extraBombTicks - Math.min(config.koSaveMaxTicks, before + refund);
    const start = usual + (triggered.has(p.id) || left > usual ? TRIGGER_COST_TICKS : 0); // of a new recharge
    const extra = (fresh ? start : was - ticks) - left - walkCutOf(first + paid) + walkCutOf(first);
    if (!full && samePhase && extra >= config.crateCutTicks) jumps.push({ t0: time, ticks: fresh ? extra - (extra % config.crateCutTicks) : extra });
    // Soft: it comes with every tile. When the slot is full, the louder one of the refill plays instead (onSnapshot).
    if (paid > 0 && !full && p.id === fx.me) fx.sfx.play("blip", { volume: 0.18 });
    if (full) {
      fade(p.id);
      barJumps.delete(p.id);
    } else if (jumps.length) barJumps.set(p.id, jumps);
    else barJumps.delete(p.id);
  }
  // Gone: faded prints, those of players who left, and whatever lay on a tile that is no floor any more.
  const tiles = tilesOf(next["round"]);
  const onFloor = (s: Point) => tiles === "" || tiles[Math.floor(s.y / C) * COLS + Math.floor(s.x / C)] === ".";
  for (let i = prints.length - 1; i >= 0; i--) {
    const s = prints[i];
    if (prev === null || !next[s.owner] || time - s.out >= FOOT_OUT_SECS || time - s.paid >= FOOT_LIT_SECS + FOOT_GHOST_SECS || !onFloor(s)) prints.splice(i, 1);
  }
}

/** Distance from the body's edge to the streak pips: clear of the body's outline and the leader's ring. */
function streakDrop(d: Record<string, unknown>): number {
  if (d.shield === true) return shieldGap(d) + 11;
  if (d.lead === true) return 21;
  return 13;
}

/** One hot pip under the player per cell of blast range earned by knockouts; all of them go with the next own knockout. */
function markStreak(e: Entity, d: Record<string, unknown>, size: number): void {
  const n = clamp(Math.floor(num(d.koRange, 0)), 0, config.koRangeMax);
  if (n > 0) streakMarks.push({ x: e.x, y: e.y + (e.r + streakDrop(d)) * size, n, size });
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

/** Red target ring around the chain leader. */
function drawLeaderRing(ctx: CanvasRenderingContext2D, e: Entity, d: Record<string, unknown>, fx: Fx): void {
  const alpha = d.dead === true ? 0.35 : 1;
  const beat = 0.5 + 0.5 * Math.sin(fx.time * Math.PI * 3); // 1.5 Hz
  const r = e.r + 6 + 1.5 * beat;
  const ring = (radius: number, color: string, width: number) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.arc(e.x, e.y, radius, 0, Math.PI * 2);
    ctx.stroke();
  };
  ctx.save();
  ctx.setLineDash([]);
  // The glow is a wide faint band outside the ring, so it never tints the face.
  ctx.globalAlpha = alpha * (0.2 + 0.2 * beat);
  ring(r + 5, LEADER_COLOR, 9);
  ctx.globalAlpha = alpha * 0.7;
  ring(r, "#0b0e14", 7); // dark edge: keeps the red apart from bricks and fire
  ctx.globalAlpha = alpha;
  ring(r, LEADER_COLOR, 4.5);
  ctx.restore();
}

/** The leader's scoreboard dot: in a small red ring, as in the arena. */
function drawLeaderDot(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string): void {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, r - 2.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = LEADER_COLOR;
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.arc(x, y, r + 0.5, 0, Math.PI * 2);
  ctx.stroke();
}

/** The middle of the crater at a place in the world, or null. Also when it was sealed since: whoever fell in there did not drown. */
function craterAt(x: number, y: number): { x: number; y: number } | null {
  const tiles = tilesOf(latest["round"]);
  for (const dx of [0, -FALL_SLACK, FALL_SLACK]) {
    for (const dy of [0, -FALL_SLACK, FALL_SLACK]) {
      const cx = Math.floor((x + dx) / C), cy = Math.floor((y + dy) / C);
      if (cx < 0 || cy < 0 || cx >= COLS || cy >= ROWS) continue;
      const t = tiles[cy * COLS + cx];
      if (t === CRATER || t === PILLAR) return { x: centre(cx), y: centre(cy) };
      if (t === WATER && dx === 0 && dy === 0) return null;
    }
  }
  return null;
}

/** A player falling into a crater, t = 0..1: the body slides to the middle, turning, and gets smaller and darker. */
function drawFall(ctx: CanvasRenderingContext2D, e: Entity, from: Point, pit: Point, t: number): void {
  const slide = 1 - (1 - t) ** 2;
  const r = e.r * 1.12;
  ctx.save();
  ctx.translate(from.x + (pit.x - from.x) * slide, from.y + (pit.y - from.y) * slide);
  ctx.rotate(t * Math.PI * 2.5);
  const size = 1 - 0.88 * t ** 1.7;
  ctx.scale(size, size);
  ctx.fillStyle = playerColor(e.id);
  ctx.strokeStyle = "#0b0d1a";
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  for (const side of [-1, 1]) {
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(side * 5.6, -1.5, 5.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#0b0d1a";
    ctx.beginPath();
    ctx.arc(side * 5.6, -1.5, 2, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 0.85 * t;
  ctx.fillStyle = "#000000";
  ctx.beginPath();
  ctx.arc(0, 0, r + 1.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/** A player in the sea: a splash for the first second, then bubbles until the respawn. Both stay where the player went
 *  under. The splash has the colour of the rival who got the knockout, if any. The ghost shows while it can still take revenge and wherever it has drifted away from there.
 *  The rules call who fell into a crater drowned too: they fall instead, then their ghost shows. */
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
  const pit = craterAt(x, y);
  if (pit) {
    if (age < FALL_SECS) drawFall(ctx, e, spot, pit, age / FALL_SECS);
    if (age >= FALL_SECS || Math.hypot(e.x - x, e.y - y) > e.r) drawGhost(ctx, e, d, fx); // nothing else marks the place
    return;
  }
  ctx.save();
  if (age < SPLASH_SECS) {
    const t = age / SPLASH_SECS;
    const killer = str(d.killer, ""), color = killer ? playerColor(killer) : "";
    for (let k = 0; k < 3; k++) {
      const grow = t * 1.3 - k * 0.18;
      if (grow <= 0 || grow >= 1) continue;
      if (!color) {
        ctx.globalAlpha = 1 - grow * grow;
        ctx.strokeStyle = "#c9ecff";
        ctx.lineWidth = 5 - 2.5 * grow;
        ctx.beginPath();
        ctx.arc(x, y, 6 + grow * 32, 0, Math.PI * 2);
        ctx.stroke();
      } else if (k !== 1) {
        // Two broad rings that stay strong until they are past the ghost: whose knockout it is.
        ctx.globalAlpha = Math.min(1, 2.5 * (1 - grow));
        ctx.beginPath();
        ctx.arc(x, y, 8 + grow * 38, 0, Math.PI * 2);
        for (const [style, w] of [[SPLASH_EDGE, 9.5 - 2.5 * grow], [color, 7 - 2.5 * grow]] as const) {
          ctx.strokeStyle = style;
          ctx.lineWidth = w;
          ctx.stroke();
        }
      }
    }
    // Droplets thrown out and up, falling back into the water.
    ctx.fillStyle = color || SPLASH_EDGE;
    ctx.strokeStyle = SPLASH_EDGE;
    ctx.lineWidth = 2.4;
    ctx.globalAlpha = 1 - t * t;
    for (let k = 0; k < 9; k++) {
      const a = (k / 9) * Math.PI * 2 + 0.3;
      const out = t * (18 + (k % 3) * 7);
      const up = Math.sin(Math.min(1, t * 1.2) * Math.PI) * (16 + (k % 2) * 10);
      ctx.beginPath();
      ctx.arc(x + Math.cos(a) * out, y + Math.sin(a) * out * 0.6 - up, (color ? 4.6 : 3.6) - t * 1.6, 0, Math.PI * 2);
      if (color) ctx.stroke(); // under the fill: a thin pale edge
      ctx.fill();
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
    // The bomb it holds, clear of the ring. Drawn by the overlay: particles and names would cover it here.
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

// --- shoulder shove ---------------------------------------------------------------------------------------

/** Notes every shoulder shove since the last snapshot: a rise of a player's shoveCd. One thud for all of them, the loudest. */
function trackShoves(prev: Readonly<Ents>, next: Readonly<Ents>, fx: Fx): void {
  let loud = 0;
  const hit = new Set<string>();
  for (const by of Object.values(next)) {
    const was = prev[by.id];
    if (by.kind !== "player" || !was || num(dataOf(by).shoveCd, 0) <= num(dataOf(was).shoveCd, 0)) continue;
    let { dx, dy } = facing(dataOf(by));
    const to = shovedBy(by, was, dx, dy, prev, next);
    if (to) {
      const q = prev[to.id], mx = to.x - q.x, my = to.y - q.y;
      if (Math.abs(mx) >= C / 2 || Math.abs(my) >= C / 2) {
        dx = Math.abs(mx) >= Math.abs(my) ? Math.sign(mx) : 0;
        dy = dx ? 0 : Math.sign(my);
      }
      hit.add(to.id);
      const dies = dataOf(to).dead === true;
      slides.set(to.id, {
        from: { x: q.x, y: q.y }, land: { x: to.x, y: to.y }, x: (was.x + q.x) / 2 + dx * BUMP_AHEAD, y: (was.y + q.y) / 2 + dy * BUMP_AHEAD, dx, dy,
        color: playerColor(by.id), data: to.data, at: fx.time, t0: -1, as: dies ? { ...dataOf(q), shoved: 0, seal: 0, charge: 0, protect: 0 } : null,
      });
    }
    lunges.set(by.id, { dx, dy, data: by.data, at: fx.time, t0: -1 });
    loud = Math.max(loud, by.id === fx.me || to?.id === fx.me ? 1 : 0.5 * nearMe(next, by.x, by.y, fx));
  }
  for (const id of slides.keys()) {
    // A shockwave or a sealed crater has pushed them since: that one has its own look.
    const push = num(dataOf(next[id]).shoved, 0);
    if (!hit.has(id) && push > 0 && push >= num(dataOf(prev[id]).shoved, 0)) slides.delete(id);
  }
  if (loud > 0) fx.sfx.play("hit", { volume: loud, pitch: 0.32 });
}

/** Whom `by` has just shoved along (dx, dy). Whoever was knocked out by it no longer says so: then the nearest one they knocked out that way. */
function shovedBy(by: Entity, was: Entity, dx: number, dy: number, prev: Readonly<Ents>, next: Readonly<Ents>): Entity | undefined {
  let best: Entity | undefined, dist = 2 * C;
  for (const p of Object.values(next)) {
    const q = prev[p.id];
    if (p.kind !== "player" || !q || p.id === by.id) continue;
    const a = dataOf(q), b = dataOf(p);
    if (b.shovedBy === by.id && (a.shovedBy !== by.id || num(b.shovedIn, 0) > num(a.shovedIn, 0))) return p;
    if (b.killer !== by.id || num(b.deaths, 0) <= num(a.deaths, 0) || (p.x - q.x) * dx + (p.y - q.y) * dy < C / 2) continue;
    const d = Math.hypot(q.x - was.x, q.y - was.y);
    if (d < dist) { best = p; dist = d; }
  }
  return best;
}

/** Seconds since a shove or lunge was first drawn, below 0 before that: entities lag behind the snapshots, but the local player does not. */
function shoveAge(s: { data: unknown; at: number; t0: number }, e: Entity | null, fx: Fx): number {
  if (s.t0 < 0) {
    if (e && e.id === fx.me) s.t0 = s.at;
    else if ((e && e.data === s.data) || fx.time - s.at >= SLIDE_WAIT) s.t0 = fx.time;
    else return -1;
  }
  return fx.time - s.t0;
}

/** px a player is drawn off their place, back towards where they were shoved from. */
function slideLeft(s: Slide, age: number): Point {
  const k = age < 0 || age >= SLIDE_SECS ? 0 : (1 - age / SLIDE_SECS) ** 2;
  return { x: (s.from.x - s.land.x) * k, y: (s.from.y - s.land.y) * k };
}

/** A player as they are drawn during a shove. The renderer already smooths a jump of the local player, unless it knocked them out. */
function shoveBody(e: Entity, fx: Fx): Entity {
  const mine = e.id === fx.me;
  const s = slides.get(e.id);
  if (s) {
    const age = shoveAge(s, e, fx), dead = dataOf(e).dead === true;
    if (fx.time < s.at || age >= SLIDE_KEEP_SECS) slides.delete(e.id);
    else if (age >= 0 && age < SLIDE_SECS && dead === (s.as !== null) && (!mine || dead) && num(dataOf(e).warp, 0) <= 0) {
      const off = slideLeft(s, age);
      const at = mine || e.data === s.data ? s.land : e; // in its first tick the renderer slides them, too
      e = { ...e, x: at.x + off.x, y: at.y + off.y, data: s.as ?? e.data } as Entity;
    }
  }
  const l = lunges.get(e.id);
  if (l) {
    const age = shoveAge(l, e, fx), t = age / (mine ? LUNGE_SECS_MINE : LUNGE_SECS);
    if (fx.time < l.at || t >= 1) lunges.delete(e.id);
    else if (age >= 0 && dataOf(e).dead !== true) {
      const out = LUNGE_PX * Math.sin(t * Math.PI);
      e = { ...e, x: e.x + l.dx * out, y: e.y + l.dy * out };
    }
  }
  return e;
}

/** Shoved by a rival's shoulder: long speed lines in that rival's colour back to where it began, and a puff of dust there. */
function drawSlide(ctx: CanvasRenderingContext2D, e: Entity, s: Slide, age: number): void {
  if (age < 0 || age >= SLIDE_LINES_SECS) return;
  const life = 1 - age / SLIDE_LINES_SECS;
  const gone = Math.max(0, (e.x - s.from.x) * s.dx + (e.y - s.from.y) * s.dy);
  const long = Math.min(SLIDE_LINE_PX, gone + 8) * Math.min(1, life * 1.7);
  ctx.save();
  ctx.lineCap = "round";
  ctx.beginPath();
  for (let i = -2; i <= 2; i++) {
    const side = i * 7, from = e.r + 1 - Math.abs(i) * 2;
    const to = from + long * (1 - Math.abs(i) * 0.17);
    ctx.moveTo(e.x - s.dx * from - s.dy * side, e.y - s.dy * from + s.dx * side);
    ctx.lineTo(e.x - s.dx * to - s.dy * side, e.y - s.dy * to + s.dx * side);
  }
  ctx.globalAlpha = Math.min(1, life * 2);
  ctx.strokeStyle = SHOVE_DARK; // keeps the colour apart from grass and bricks
  ctx.lineWidth = 7.5;
  ctx.stroke();
  ctx.strokeStyle = s.color;
  ctx.lineWidth = 4.5;
  ctx.stroke();
  ctx.globalAlpha = 0.5 * life;
  ctx.fillStyle = s.color;
  for (let i = -1; i <= 1; i++) {
    const side = i * (8 + 12 * (1 - life));
    ctx.beginPath();
    ctx.arc(s.from.x - s.dy * side, s.from.y + s.dx * side, 6 + 6 * (1 - life), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/** Outline of a comic star around (0, 0): spikes of uneven length. */
function starPath(ctx: CanvasRenderingContext2D, r: number): void {
  ctx.beginPath();
  for (let i = 0; i < BUMP_SPIKES * 2; i++) {
    const a = (i * Math.PI) / BUMP_SPIKES - Math.PI / 2;
    const d = r * (i % 2 ? 0.52 : i % 4 ? 0.8 : 1);
    if (i) ctx.lineTo(Math.cos(a) * d, Math.sin(a) * d);
    else ctx.moveTo(Math.cos(a) * d, Math.sin(a) * d);
  }
  ctx.closePath();
}

/** The bumps, in arena coordinates over the players: a star in the shover's colour with a white core, and two arcs that run ahead of it. */
function drawBumps(ctx: CanvasRenderingContext2D, fx: Fx): void {
  if (!slides.size) return;
  const origin = fx.camera.worldToScreen(0, 0), z = fx.camera.zoom;
  for (const s of slides.values()) {
    const age = shoveAge(s, null, fx), t = age / BUMP_SECS;
    if (age < 0 || t >= 1) continue;
    const size = t < 0.25 ? 0.6 + 0.4 * ease.outBack(t / 0.25) : 1 + 0.1 * t;
    ctx.save();
    ctx.translate(origin.x, origin.y);
    ctx.scale(z, z);
    ctx.translate(s.x, s.y);
    ctx.rotate(Math.atan2(s.dy, s.dx));
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.globalAlpha = Math.min(1, (1 - t) * 2.5);
    for (const [style, w] of [[SHOVE_DARK, 7], [s.color, 4]] as const) {
      ctx.strokeStyle = style;
      ctx.lineWidth = w;
      for (const side of [-1, 1]) { // to both sides of the push, where neither player is
        ctx.beginPath();
        ctx.arc(0, 0, BUMP_R * (1.1 + 0.35 * t), side * Math.PI / 2 - 0.42, side * Math.PI / 2 + 0.42);
        ctx.stroke();
      }
    }
    starPath(ctx, BUMP_R * size);
    ctx.strokeStyle = SHOVE_DARK;
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.fillStyle = s.color;
    ctx.fill();
    starPath(ctx, BUMP_R * size * 0.6);
    ctx.fillStyle = "#ffffff";
    ctx.fill();
    ctx.restore();
  }
}

/** Is there a rival right in front of the local player whom a press would shove? As in the rules, from what the client knows. */
function rivalAhead(e: Entity): boolean {
  const tiles = tilesOf(latest["round"]);
  const { dx, dy } = facing(dataOf(e));
  const x = Math.floor(e.x / C), y = Math.floor(e.y / C);
  const all = Object.values(latest);
  for (const p of all) {
    if (p.kind !== "player" || p.id === e.id) continue;
    const d = dataOf(p), px = Math.floor(p.x / C), py = Math.floor(p.y / C);
    if (d.dead === true || num(d.protect, 0) > 0 || num(d.warp, 0) > 0) continue;
    if (!(px === x && py === y) && !(px === x + dx && py === y + dy)) continue;
    const nx = px + dx, ny = py + dy;
    if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) continue;
    const t = tiles[ny * COLS + nx];
    if (t !== "." && t !== CRATER && t !== WATER) continue;
    if (all.some((o) => (o.kind === "bomb" && cellAt(o) === ny * COLS + nx) || (o.kind === "blast" && blastCovers(o.data as unknown as BlastData, px, py)))) continue;
    return true;
  }
  return false;
}

/** The middle of the local player's chevrons: outside everything a player can wear on the side they face. Facing up, beside the bomb bar. */
function chevronAt(e: Entity, d: Record<string, unknown>, dx: number, dy: number): Point {
  if (dy < 0) return { x: e.x + BAR_W / 2 + CHEVRON_BESIDE, y: barAt(e).y };
  const half = (CHEVRON_W + CHEVRON_STEP) / 2;
  const worn = d.shield === true ? shieldGap(d) + 9 : d.lead === true ? 13 : num(d.boost, 0) > 0 || num(d.protect, 0) > 0 ? 10 : 6;
  const out = e.r + half + (dy > 0 && num(d.koRange, 0) >= 1 ? streakDrop(d) + STREAK_PIP_R + 5 : worn);
  return { x: e.x + dx * out, y: e.y + dy * out };
}

/** The local player's shove: two chevrons that fill up while it recharges, white when it is ready, larger while it would hit somebody. */
function drawChevrons(ctx: CanvasRenderingContext2D, fx: Fx): void {
  const e = chevronMark;
  chevronMark = null;
  if (!e || !playing()) return;
  const d = dataOf(e);
  const { dx, dy } = facing(d);
  const left = num(dataOf(latest[e.id] ?? e).shoveCd, 0);
  const share = left > 0 ? clamp(1 - (left - clamp(fx.time - latestAt, 0, 0.2) * config.tickHz) / config.shoulderCooldownTicks, 0, 1) : 1;
  const ready = left <= 0;
  const since = (fx.time - shoveReadyAt) / CHEVRON_READY_SECS;
  const pop = ready && since >= 0 && since < 1 ? 1 - since : 0;
  const size = (ready && rivalAhead(e) ? 1.4 + 0.12 * Math.sin(fx.time * Math.PI * 3) : 1) + 0.6 * pop;
  const { x, y } = chevronAt(e, d, dx, dy);
  const origin = fx.camera.worldToScreen(0, 0);
  ctx.save();
  ctx.translate(origin.x, origin.y);
  ctx.scale(fx.camera.zoom, fx.camera.zoom);
  if (pop > 0) drawGlow(ctx, x, y, 26, "#ffffff", 0.7 * pop);
  const half = (CHEVRON_W + CHEVRON_STEP) / 2;
  const lines = () => {
    ctx.beginPath();
    for (const back of [-half, -half + CHEVRON_STEP]) {
      ctx.moveTo(back, -CHEVRON_H);
      ctx.lineTo(back + CHEVRON_W, 0);
      ctx.lineTo(back, CHEVRON_H);
    }
  };
  ctx.translate(x, y);
  ctx.rotate(Math.atan2(dy, dx));
  ctx.translate(-half * (1 - size), 0); // it grows forward only, away from what the player wears
  ctx.scale(size, size);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.globalAlpha = ready ? 1 : 0.8;
  lines();
  ctx.strokeStyle = SHOVE_DARK;
  ctx.lineWidth = CHEVRON_LINE + 3.5;
  ctx.stroke();
  ctx.strokeStyle = ready ? CHEVRON_READY : CHEVRON_EMPTY;
  ctx.lineWidth = CHEVRON_LINE;
  ctx.stroke();
  if (!ready && share > 0) {
    const from = -half - CHEVRON_LINE / 2;
    ctx.beginPath();
    ctx.rect(from, -CHEVRON_H - CHEVRON_LINE, (2 * half + CHEVRON_LINE) * share, 2 * (CHEVRON_H + CHEVRON_LINE));
    ctx.clip();
    lines();
    ctx.strokeStyle = CHEVRON_FILL;
    ctx.stroke();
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
 *  bomb bar above, the streak pips below and the x2 on the left. */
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

function drawPlayer(ctx: CanvasRenderingContext2D, e: Entity, fx: Fx, look: { size: number; turn: number }): void {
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
  const crush = crushes.get(e.id);
  if (crush && (dead || fx.time >= crush.at)) {
    const age = fx.time - crush.at;
    drawCrushed(ctx, e, crush, fx.time);
    if (dead && (age >= CRUSH_GHOST_SECS || Math.hypot(e.x - crush.x, e.y - crush.y) > C)) {
      drawGhost(ctx, e, d, fx);
      if (d.lead === true) drawLeaderRing(ctx, e, d, fx);
    }
    return;
  }
  ctx.save();
  drawTrail(ctx, e, fx, Math.min(1, look.size));
  if (dead) {
    drawGhost(ctx, e, d, fx);
    if (d.lead === true) drawLeaderRing(ctx, e, d, fx);
    ctx.restore();
    return;
  }
  if (look.size !== 1) { // in or out of a warp tile, with everything they wear
    ctx.translate(e.x, e.y);
    ctx.rotate(look.turn);
    ctx.scale(look.size, look.size);
    ctx.translate(-e.x, -e.y);
  }
  const shoved = num(d.shoved, 0);
  const hop = sealHops.get(e.id);
  if (hop !== undefined && (shoved > 0 || hop >= 0)) {
    // From its first frame on: entities lag behind the snapshots.
    const t = hop < 0 ? 0 : (fx.time - hop) / SEAL_HOP_SECS;
    if (hop < 0) sealHops.set(e.id, fx.time);
    if (t < 1) e = { ...e, y: e.y - SEAL_HOP * Math.sin(Math.max(0, t) * Math.PI) };
  }
  startShatter(e, d, fx);
  drawPotGlow(ctx, e, d, fx, look.size);
  const boost = num(d.boost, 0);
  if (boost > 0) drawBoost(ctx, e, boost, fx);
  const slide = slides.get(e.id);
  if (slide) drawSlide(ctx, e, slide, shoveAge(slide, null, fx));
  else if (shoved > 0 && hop === undefined) drawShove(ctx, e, shoved);
  if (d.shield === true) drawBubble(ctx, e, d, fx);
  // Safe because they came out of a warp tile: a steady shell, not the blinking of a respawn.
  const warped = protect > 0 && protect <= num(d.warpCd, 0) - (config.warpCooldownTicks - config.warpGraceTicks);
  if (protect > 0 && !warped) {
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
    ctx.strokeStyle = warped ? WARP_LIGHT : "#bdf4ff";
    ctx.lineWidth = warped ? 2.5 : 2;
    ctx.setLineDash([4, 4]);
    ctx.lineDashOffset = -fx.time * 20;
    ctx.beginPath();
    ctx.arc(e.x, e.y, r + (warped ? 6.5 : 4), 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  if (d.lead === true) drawLeaderRing(ctx, e, d, fx);
  // The eyes look the way the player faces.
  const { dx: lx, dy: ly } = facing(d);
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
  const seat = latest[e.id];
  if (seat && num(d.seal, 0) > 0) {
    const i = Math.floor(seat.y / C) * COLS + Math.floor(seat.x / C);
    const share = sealing(fx.time).get(i);
    if (share !== undefined) drawSealRim(ctx, centre(i % COLS), centre(Math.floor(i / COLS)), share);
  }
  if (d.shield === true) drawBubbleRim(ctx, e, d);
  const bar = barAt(e);
  barSpots.set(e.id, { x: bar.x, y: e.y + (bar.y - e.y) * look.size, e, size: look.size });
  markStreak(e, d, look.size);
  if (e.id === fx.me && look.size === 1 && num(d.warp, 0) <= 0) chevronMark = e;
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

/** The breathing ring around a Heavy bomb: radius in px, and alpha. Slow and shallow, so that it never flashes. */
export function heavyRing(time: number): { r: number; alpha: number } {
  const beat = pulse(time, 1 / HEAVY_PULSE_HZ);
  return { r: HEAVY_RING_R + HEAVY_BREATH * (2 * beat - 1), alpha: 0.8 + 0.2 * beat };
}

/** A Heavy bomb: a ball of iron with a studded band in its owner's colour, inside a breathing pink ring. */
function drawHeavyBomb(ctx: CanvasRenderingContext2D, e: Entity, fx: Fx): void {
  const d = dataOf(e);
  const fuseMax = Math.max(1, num(d.fuseMax, config.heavyFuseTicks));
  const fuse = clamp(num(d.fuse, fuseMax), 0, fuseMax);
  const r = HEAVY_BODY_R;
  const late = fuse <= config.tickHz; // the last second
  const disc = (radius: number) => {
    ctx.beginPath();
    ctx.arc(e.x, e.y, radius, 0, Math.PI * 2);
  };
  if (late) drawGlow(ctx, e.x, e.y, r * 2.6, "#ff3b1f", 0.55 + 0.25 * pulse(fx.time, 1 / HEAVY_PULSE_HZ));
  ctx.save();
  const g = ctx.createRadialGradient(e.x - r * 0.4, e.y - r * 0.5, r * 0.1, e.x, e.y, r);
  g.addColorStop(0, late ? "#ff9a7a" : "#8d96a6");
  g.addColorStop(0.45, late ? "#a32a18" : "#363d4b");
  g.addColorStop(1, late ? "#3a0a06" : "#12151d");
  ctx.fillStyle = g;
  disc(r);
  ctx.fill();
  // The band, bolted on.
  ctx.save();
  ctx.clip();
  ctx.fillStyle = HEAVY_DARK;
  ctx.fillRect(e.x - r, e.y - 4.5, r * 2, 11);
  ctx.fillStyle = playerColor(str(d.owner, ""));
  ctx.fillRect(e.x - r, e.y - 3, r * 2, 8);
  ctx.restore();
  ctx.fillStyle = HEAVY_DARK;
  for (const dx of [-9, 0, 9]) {
    ctx.beginPath();
    ctx.arc(e.x + dx, e.y + 1, 2, 0, Math.PI * 2);
    ctx.fill();
  }
  const ring = heavyRing(fx.time);
  ctx.strokeStyle = HEAVY_DARK;
  ctx.lineWidth = HEAVY_RING_W + 2 * HEAVY_EDGE;
  disc(ring.r);
  ctx.stroke();
  ctx.globalAlpha = ring.alpha;
  ctx.strokeStyle = HEAVY_COLOR;
  ctx.lineWidth = HEAVY_RING_W;
  disc(ring.r);
  ctx.stroke();
  ctx.globalAlpha = 1;
  // The fuse hangs out over the ring and shrinks as it burns.
  const x0 = e.x + r * 0.5, y0 = e.y - r * 0.8;
  const len = 6 + 16 * (fuse / fuseMax);
  const tipX = x0 + len * 0.6, tipY = y0 - len * 0.8;
  for (const [color, w] of [[HEAVY_DARK, 5], ["#d6c7a1", 2.5]] as const) {
    ctx.strokeStyle = color;
    ctx.lineWidth = w;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.quadraticCurveTo(x0 + len * 0.1, y0 - len * 0.7, tipX, tipY);
    ctx.stroke();
  }
  drawGlow(ctx, tipX, tipY, 12, "#ffb238", 0.9);
  ctx.fillStyle = "#fff6c2";
  ctx.beginPath();
  ctx.arc(tipX, tipY, 2.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/** How far the reactor is on its way to the next +1 (0..1); a full ring once it has its maximum range. */
export function reactorCharge(range: number, grow: number): { share: number; full: boolean } {
  const full = range >= config.reactorMaxRange;
  return { share: full ? 1 : clamp(1 - grow / config.reactorGrowTicks, 0, 1), full };
}

/** The cells each arm of the reactor's blast covers at `range`, nearest first: up to a wall, a sealed crater, the sea or the border, over bricks. */
export function reactorReach(tiles: string, range: number): Array<Array<[number, number]>> {
  return ([[1, 0], [-1, 0], [0, 1], [0, -1]] as const).map(([dx, dy]) => {
    const arm: Array<[number, number]> = [];
    for (let k = 1; k <= range; k++) {
      const x = REACTOR_CX + dx * k, y = REACTOR_CY + dy * k;
      const t = x > 0 && y > 0 && x < COLS - 1 && y < ROWS - 1 ? tiles[y * COLS + x] : undefined;
      if (t === undefined || t === "#" || t === WATER || t === PILLAR) break;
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

/** Where the pips of the reactor's range sit on its core, like the face of a die. */
function diePips(n: number): Array<[number, number]> {
  if (n >= 6) return [-8.2, 0, 8.2].flatMap((y): Array<[number, number]> => [[-5.2, y], [5.2, y]]);
  const pips: Array<[number, number]> = n % 2 ? [[0, 0]] : [];
  if (n >= 2) pips.push([-6.2, 6.2], [6.2, -6.2]);
  if (n >= 4) pips.push([-6.2, -6.2], [6.2, 6.2]);
  return pips;
}

/** Ticks until the next reactor, 0 if none is on its way: the swap token comes first and keeps it away. */
function reactorWait(rd: Partial<RoundData>): number {
  const left = num(rd.reactorIn, 0), swap = num(rd.swapIn, 0);
  return swap > 0 && left >= swap ? 0 : left;
}

/** Where the next reactor will appear: a dim dashed outline and a ring that fills as the wait runs. */
function drawReactorRespawn(ctx: CanvasRenderingContext2D, fx: Fx): void {
  const left = reactorWait(playing() ?? {});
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
  ctx.restore();
}

/**
 * The neutral reactor: a bolted metal casing around a glowing core, no fuse and no owner's colour. The ring fills
 * clockwise from the top until the range next grows, and turns orange at the maximum. The pips on the core are its range in cells.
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
    const lx = x + sx * 14.5, ly = y + sy * 14.5;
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
  const core = REACTOR_RING_R - 2;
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
  for (const [dx, dy] of diePips(range)) {
    ctx.beginPath();
    ctx.arc(x + dx, y + dy, REACTOR_PIP_R, 0, Math.PI * 2);
    ctx.strokeStyle = "#0b0e14";
    ctx.lineWidth = 2.4;
    ctx.stroke(); // first: only its outer half stays
    ctx.fillStyle = "#ffffff";
    ctx.fill();
  }
  ctx.restore();
}

// --- hot potato -------------------------------------------------------------------------------------------

/** Seconds a hot potato has left, how much of its fuse ring is still lit, and how hot it is (both 0..1). `since`: s since this fuse was first drawn. */
export function potatoFuse(fuse: number, fuseMax: number, since = 0): { secs: number; share: number; heat: number } {
  const left = Math.max(0, Math.min(fuse, fuseMax) - clamp(since * config.tickHz, 0, 1));
  const share = clamp(left / Math.max(1, fuseMax), 0, 1);
  return { secs: left / config.tickHz, share, heat: 1 - share };
}

/** Its size with `secs` left: a slow throb, three times as fast and deeper in the last second. */
export function potatoScale(secs: number): number {
  const late = secs < 1;
  return 1 + (late ? 0.03 + 0.05 * (1 - secs) : 0.03) * Math.sin(-2 * Math.PI * secs * (late ? 3 : 1)); // both in phase at 1 s
}

/** The colour of its fuse ring: cream until somebody shoves it, then the last shover's. */
export const potatoRingColor = (shover: string): string => (shover ? playerColor(shover) : POTATO_RING_NEUTRAL);

/** Moves a hot potato to where it is drawn: rolling from its last place to the cell it was shoved to. The renderer's own slide of one tick is left out. */
function potatoBody(e: Entity, fx: Fx): Entity {
  const d = dataOf(e), time = fx.time;
  const shoves = num(d.shoves, 0), fuse = num(d.fuse, config.potatoFuseTicks);
  const to = { x: typeof d.cx === "number" ? centre(d.cx) : e.x, y: typeof d.cy === "number" ? centre(d.cy) : e.y };
  let p = potatoes.get(e.id);
  if (!p || time < p.seen || time - p.seen > POTATO_FORGET_SECS) {
    const fresh = shoves === 0 && num(d.fuseMax, config.potatoFuseTicks) - fuse <= 3; // not for who joins later
    p = { ...to, turn: POTATO_TILT, shoves, from: { ...to, turn: POTATO_TILT }, to, t0: -Infinity, born: fresh ? time : -Infinity, fuse, fuseAt: time, seen: time, puffs: [] };
    potatoes.set(e.id, p);
  }
  p.seen = time;
  if (fuse < p.fuse) { p.fuse = fuse; p.fuseAt = time; }
  if (shoves > p.shoves) {
    p.shoves = shoves;
    p.from = { x: p.x, y: p.y, turn: p.turn };
    p.to = to;
    p.t0 = time;
    p.puffs = p.puffs.filter((q) => q.t <= time); // the roll before this one never got to the others
    const dx = to.x - p.x, dy = to.y - p.y, dist = Math.hypot(dx, dy), color = potatoRingColor(str(d.rootOwner, ""));
    for (let at = 0, k = 0; at < dist - POTATO_PUFF_STEP / 2; at += POTATO_PUFF_STEP, k++) {
      const share = at / dist, side = k % 2 ? 3.5 : -3.5;
      // When an ease-out roll gets there.
      p.puffs.push({ x: p.x + dx * share - (dy / dist) * side, y: p.y + dy * share + (dx / dist) * side, t: time + POTATO_ROLL_SECS * (1 - Math.sqrt(1 - share)), r: 6 + 3 * share, color });
    }
    if (dist > 0) fx.particles.emit({ x: p.x - (dx / dist) * C * 0.45, y: p.y - (dy / dist) * C * 0.45, count: 8, angle: Math.atan2(-dy, -dx), spread: 2.2, color, speed: 170, life: 0.4, size: 3, drag: 3 });
  }
  const t = clamp((time - p.t0) / POTATO_ROLL_SECS, 0, 1), k = 1 - (1 - t) ** 2;
  const mx = p.to.x - p.from.x, my = p.to.y - p.from.y;
  p.x = p.from.x + mx * k;
  p.y = p.from.y + my * k;
  p.turn = p.from.turn + (POTATO_TILT - p.from.turn) * k + 0.7 * Math.sin(t * Math.PI) * (Math.sign(mx) || Math.sign(my));
  return { ...e, x: p.x, y: p.y };
}

/** Its outline around (0, 0), lumpy and closed, `grow` px larger than the potato. */
function potatoPath(ctx: CanvasRenderingContext2D, grow = 0): void {
  const at = POTATO_OUTLINE.map(([x, y]) => [x * (POTATO_HALF_W + grow), y * (POTATO_HALF_W + grow)]);
  const mid = (i: number) => { const a = at[i % at.length], b = at[(i + 1) % at.length]; return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] as const; };
  ctx.beginPath();
  ctx.moveTo(...mid(0));
  for (let i = 1; i <= at.length; i++) ctx.quadraticCurveTo(at[i % at.length][0], at[i % at.length][1], ...mid(i));
  ctx.closePath();
}
const POTATO_OUTLINE = [[1.08, -0.3], [0.72, -0.78], [0.1, -0.66], [-0.5, -0.76], [-1.1, -0.42], [-1.06, 0.34], [-0.55, 0.78], [0.1, 0.72], [0.6, 0.78], [1.1, 0.3]] as const;
const POTATO_EYES = [[-9, 2, 1.7], [-2.5, 5, 1.4], [4, 0.5, 1.8], [10, 2.5, 1.3], [7, -5.5, 1.2]] as const; // x, y, r in px

/** The hot potato: golden and steaming, redder and redder, inside a fuse ring in the colour of whoever shoved it last. */
function drawPotato(ctx: CanvasRenderingContext2D, e: Entity, fx: Fx): void {
  const d = dataOf(e), p = potatoes.get(e.id)!;
  const { secs, share, heat } = potatoFuse(p.fuse, num(d.fuseMax, config.potatoFuseTicks), fx.time - p.fuseAt);
  const pop = clamp((fx.time - p.born) / POTATO_POP_SECS, 0, 1);
  const size = pop < 1 ? 0.3 + 0.7 * ease.outBack(pop) : 1;
  const mix = ([a, b]: readonly [readonly number[], readonly number[]]) => `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * heat)).join(",")})`;
  const { x, y } = e;
  ctx.save();
  ctx.setLineDash([]);
  p.puffs = p.puffs.filter((q) => fx.time - q.t < POTATO_PUFF_SECS);
  for (const q of p.puffs) {
    const t = (fx.time - q.t) / POTATO_PUFF_SECS;
    if (t < 0) continue;
    ctx.globalAlpha = 0.95 * (1 - t * t);
    for (const [style, r] of [[POTATO_DARK, q.r + 1.5], [q.color, q.r]] as const) {
      ctx.fillStyle = style;
      ctx.beginPath();
      ctx.arc(q.x, q.y, r * (1 - 0.5 * t), 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;
  ctx.translate(x, y);
  ctx.scale(size, size);
  drawGlow(ctx, 0, 0, 32 + 8 * heat, POTATO_GLOW[Math.min(2, Math.floor(heat * 3))], 0.5 + 0.3 * heat);
  // A dark plate: the ring and the potato stand out from any floor.
  ctx.fillStyle = "rgba(11,14,20,0.72)";
  ctx.beginPath();
  ctx.arc(0, 0, POTATO_RING_R + POTATO_RING_W / 2 + 0.8, 0, Math.PI * 2);
  ctx.fill();
  drawGlow(ctx, 0, 0, POTATO_RING_R, POTATO_GLOW[Math.min(2, Math.floor(heat * 3))], 0.55 + 0.35 * heat); // the plate glows, too
  ctx.save();
  const s = potatoScale(secs);
  ctx.rotate(p.turn);
  ctx.scale(s, s);
  potatoPath(ctx, 1);
  ctx.fillStyle = POTATO_LINE;
  ctx.fill();
  const g = ctx.createRadialGradient(-5, -5, 1, 0, 0, POTATO_HALF_W);
  g.addColorStop(0, mix(POTATO_SKIN));
  g.addColorStop(0.5, mix(POTATO_FLESH));
  g.addColorStop(1, mix(POTATO_SHADE));
  potatoPath(ctx, -1);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.fillStyle = "rgba(70,24,6,0.75)";
  for (const [ex, ey, r] of POTATO_EYES) {
    ctx.beginPath();
    ctx.ellipse(ex, ey, r * 1.25, r * 0.8, 0.3, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = "rgba(255,250,225,0.8)";
  ctx.beginPath();
  ctx.ellipse(-6.5, -4.6, 4.2, 1.6, -0.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  if (share > 0) {
    ctx.strokeStyle = potatoRingColor(str(d.rootOwner, ""));
    ctx.lineWidth = POTATO_RING_W;
    ctx.lineCap = "butt";
    ctx.beginPath();
    ctx.arc(0, 0, POTATO_RING_R, -Math.PI / 2, -Math.PI / 2 + share * Math.PI * 2);
    ctx.stroke();
  }
  // Steam, rising and fading.
  ctx.strokeStyle = "#ffffff";
  ctx.lineCap = "round";
  ctx.lineWidth = 2.4;
  for (const [sx, late] of [[-5, 0], [4, 0.5]]) {
    const t = (fx.time * 0.8 + late) % 1, bend = 2.5 * Math.sin(fx.time * 3 + late * 6), sy = -9 - 9 * t;
    ctx.globalAlpha = 0.9 * Math.sin(t * Math.PI);
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.bezierCurveTo(sx + 3 + bend, sy - 3, sx - 3 + bend, sy - 6, sx + bend, sy - 9);
    ctx.stroke();
  }
  ctx.restore();
}

/** A shove of a hot potato between two snapshots: a thud, loud for who did it, who also lunges at it. */
function potatoShoved(was: Entity, e: Entity, next: Readonly<Ents>, fx: Fx): void {
  const a = dataOf(was), d = dataOf(e), id = str(d.rootOwner, "");
  if (num(d.shoves, 0) <= num(a.shoves, 0)) return;
  fx.sfx.play("hit", { volume: id !== "" && id === fx.me ? 1 : 0.5 * nearMe(next, e.x, e.y, fx), pitch: 0.5 });
  const by = next[id];
  if (by) lunges.set(id, { dx: Math.sign(e.x - was.x), dy: Math.sign(e.y - was.y), data: by.data, at: fx.time, t0: -1 });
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
 * blast: the bombs of several victims may go off side by side, and no cross may hide the outline of the next.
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
  clipToArena(ctx);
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
  ctx.save();
  ctx.globalAlpha = 0.25 + 0.75 * life;
  drawGlow(ctx, cx, cy, C * 1.6, "#ff7a1a", 0.8 * life);
  for (const [share, color] of [[0.9, "#ff4d1a"], [0.62, "#ffa62b"], [0.32, "#fff3b0"]] as const) {
    const w = C * share * (0.55 + 0.45 * life) * wob;
    ctx.fillStyle = color;
    roundRect(ctx, cx - left * C - w / 2, cy - w / 2, (left + right) * C + w, w, w / 2);
    ctx.fill();
    roundRect(ctx, cx - w / 2, cy - up * C - w / 2, w, (up + down) * C + w, w / 2);
    ctx.fill();
  }
  ctx.restore();
}

/** A remote trigger, `t` = 0..1: a zigzag spark from the player who pressed to the middle of their bomb's cell, and a ring
 *  that pops around that player. It gets thinner, never fainter: one may be drawn twice in a frame. */
function drawSpark(ctx: CanvasRenderingContext2D, s: Spark, t: number): void {
  const dx = s.bx - s.x, dy = s.by - s.y, dist = Math.hypot(dx, dy) || 1;
  const ux = dx / dist, uy = dy / dist;
  const from = Math.min(s.r, dist / 2); // the edge of the body: the face stays clear
  const n = Math.max(2, Math.round((dist - from) / SPARK_STEP));
  const jolt = Math.floor(t * SPARK_SECS * SPARK_HZ);
  const thin = 0.45 + 0.55 * clamp((1 - t) / 0.5, 0, 1); // full for the first half, and no hairline before it is gone
  ctx.save();
  ctx.globalAlpha = 1;
  ctx.setLineDash([]);
  ctx.lineCap = "round";
  ctx.lineJoin = "miter";
  const line = (color: string, w: number) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = w * thin;
    ctx.stroke();
  };
  ctx.beginPath();
  ctx.arc(s.x, s.y, s.r + 3 + 18 * (1 - (1 - t) ** 2), 0, Math.PI * 2);
  line(SPARK_DARK, 7);
  line(s.color, 4);
  ctx.beginPath();
  for (let i = 0; i <= n; i++) {
    const along = from + ((dist - from) * i) / n;
    const side = i === 0 || i === n ? 0 : ((i + jolt) % 2 ? 1 : -1) * SPARK_SWING * (0.75 + 0.25 * Math.sin(i * 5 + jolt * 3));
    const x = s.x + ux * along - uy * side, y = s.y + uy * along + ux * side;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  line(SPARK_DARK, SPARK_W + 4);
  line(s.color, SPARK_W);
  line("#ffffff", 2);
  ctx.restore();
}

/** The spark of the blast just drawn, over it, and again those this frame drew before: that blast may have covered them.
 *  Without a blast: those whose own blast is off screen, for the overlay. */
function drawSparks(ctx: CanvasRenderingContext2D, blast: string | null, fx: Fx): void {
  for (const [id, s] of sparks) {
    if (blast === null ? s.seen === fx.time : id !== blast && s.seen !== fx.time) continue;
    if (!s.shown) {
      if (blast === null && fx.time - s.t0 < SPARK_WAIT) continue;
      s.shown = true;
      s.t0 = fx.time;
    }
    const t = (fx.time - s.t0) / SPARK_SECS;
    if (t >= 1) { sparks.delete(id); continue; }
    s.seen = fx.time;
    drawSpark(ctx, s, Math.max(0, t));
  }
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
  // Plus sign: a dark edge under white bars.
  const px = e.x + 6.5, py = e.y + 5.5 + bob;
  for (const [color, half, thick] of [["#1b0b33", 6.2, 3], ["#ffffff", 5, 1.7]] as const) {
    ctx.fillStyle = color;
    ctx.fillRect(px - half, py - thick, 2 * half, 2 * thick);
    ctx.fillRect(px - thick, py - half, 2 * thick, 2 * half);
  }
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

// --- swap token ------------------------------------------------------------------------------------------

let swapSprites: { coin: Sprite; arrows: Sprite } | null = null;
/** The token's coin, and its two arrows, which rock: both SWAP_BOX wide. */
function swapArt(): NonNullable<typeof swapSprites> {
  if (swapSprites) return swapSprites;
  const m = SWAP_BOX / 2;
  // Twice as fine as the tiles: the pop-in and the camera closing in enlarge it.
  const make = (draw: (g: CanvasRenderingContext2D) => void) => makeSprite(SWAP_BOX * 2 * SPRITE, SWAP_BOX * 2 * SPRITE, (g) => { g.scale(2 * SPRITE, 2 * SPRITE); g.translate(m, m); draw(g as CanvasRenderingContext2D); });
  const coin = make((g) => {
    for (const [color, r] of [[SWAP_DARK, SWAP_R + 1.5], ["#ff9ad2", SWAP_R - 1], [SWAP_COLOR, SWAP_R - 3]] as const) {
      g.fillStyle = color;
      g.beginPath();
      g.arc(0, 0, r, 0, Math.PI * 2);
      g.fill();
    }
  });
  const arrows = make((g) => {
    g.lineJoin = "round";
    for (const turn of [0, Math.PI]) { // the upper one points right, the lower one left
      g.save();
      g.rotate(turn);
      g.beginPath();
      for (const [x, y] of [[-11, -7.4], [2, -7.4], [2, -12], [12, -5], [2, 1.2], [2, -2.8], [-11, -2.8]]) g.lineTo(x, y);
      g.closePath();
      g.strokeStyle = SWAP_DARK;
      g.lineWidth = 3;
      g.stroke();
      g.fillStyle = "#ffffff";
      g.fill();
      g.restore();
    }
  });
  swapSprites = { coin, arrows };
  return swapSprites;
}

/** Whether taking the token would do anything for the local player: somebody else leads and could be moved now. Spectators see it as anybody but the leader does. */
function swapUsable(fx: Fx): boolean {
  if (!playing()) return false;
  const partner = swapPartner(Object.values(latest));
  return partner !== undefined && partner.id !== fx.me;
}

/** The swap token as the last frame showed it, over the floor and a speed pickup on its cell but under everybody. Asleep (dim, flat and still) while the local player cannot use it. */
function drawSwapPickup(ctx: CanvasRenderingContext2D, fx: Fx): void {
  const e = swapDrawn, under = swapUnder;
  swapDrawn = swapUnder = null;
  swapLies = e !== null;
  if (!e) return;
  if (under) drawSpeedPickup(ctx, under, fx);
  const { coin, arrows } = swapArt();
  const awake = swapUsable(fx);
  const t = (fx.time - swapPopAt) / SWAP_POP_SECS;
  const pop = t >= 0 && t < 1 ? Math.max(0.01, ease.outBack(t)) : 1;
  const beat = pulse(fx.time, 1.6);
  const size = pop * (awake ? 0.97 + 0.07 * beat : 0.95);
  ctx.save();
  ctx.translate(e.x, e.y);
  ctx.scale(size, size);
  if (awake) drawGlow(ctx, 0, 0, C * (0.95 + 0.15 * beat), SWAP_COLOR, 0.75 + 0.25 * beat);
  ctx.globalAlpha = awake ? 1 : SWAP_DIM;
  ctx.drawImage(coin as CanvasImageSource, -SWAP_BOX / 2, -SWAP_BOX / 2, SWAP_BOX, SWAP_BOX);
  if (awake) ctx.rotate(SWAP_ROCK * Math.sin(fx.time * Math.PI * 2 * SWAP_ROCK_HZ));
  ctx.drawImage(arrows as CanvasImageSource, -SWAP_BOX / 2, -SWAP_BOX / 2, SWAP_BOX, SWAP_BOX);
  ctx.restore();
}

/** Two players traded places: starts what shows it. x, y: where the leader stood; the token's cell is the other end. */
function startSwap(s: NonNullable<RoundData["swapped"]>, next: Readonly<Ents>, fx: Fx): void {
  const by = next[s.by], lead = next[s.leader];
  const cx = centre(REACTOR_CX), cy = centre(REACTOR_CY);
  const involved = fx.me !== null && fx.me !== "" && (s.by === fx.me || s.leader === fx.me);
  fx.sfx.play("whoosh", { volume: involved ? 1 : 0.6 * Math.max(nearMe(next, cx, cy, fx), nearMe(next, s.x, s.y, fx)), pitch: 0.8 });
  if (involved) fx.camera.shake(5, 0.25);
  offerText(fx, RANK.swap, "SWAPPED!", SWAP_COLOR, s.x, s.y, involved);
  if (!by || !lead) return; // one of them left at once: nobody to link
  swapArcs = { by: s.by, leader: s.leader, x: s.x, y: s.y, colors: [playerColor(s.by), playerColor(s.leader)], at: fx.time, t0: -1 };
  swapLands.clear();
  for (const p of [by, lead]) {
    swapLands.set(p.id, { x: p.x, y: p.y, data: p.data, at: fx.time, t0: -1 });
    sealHops.delete(p.id);
  }
}

/** A player as they are drawn after a swap: at once where they landed, not sliding there, and popping up to full size. */
function landed(e: Entity, fx: Fx): { e: Entity; size: number } {
  const l = swapLands.get(e.id);
  const age = l ? fx.time - l.at : 0;
  if (!l || age < 0 || age > 2 * SWAP_LAG + SWAP_LAND_SECS) {
    swapLands.delete(e.id);
    return { e, size: 1 };
  }
  // The local player is ahead of the snapshots; a short correction of their place would slide, too.
  const mine = e.id === fx.me;
  const to = mine ? latest[e.id] ?? l : l;
  const off = Math.hypot(e.x - to.x, e.y - to.y);
  const sliding = off > 0 && (e.data === l.data || (mine && age < SWAP_LAG && off > C * 0.4));
  if (l.t0 < 0) {
    if (!mine && e.data !== l.data && off > C / 2 && age < SWAP_LAG) return { e, size: 1 }; // not there yet
    l.t0 = fx.time;
    trails.delete(e.id);
    if (swapArcs && swapArcs.t0 < 0) igniteSwap(swapArcs, fx);
  }
  const t = (fx.time - l.t0) / SWAP_LAND_SECS;
  return { e: sliding ? { ...e, x: to.x, y: to.y } : e, size: t < 1 ? 0.45 + 0.55 * ease.outBack(Math.max(0, t)) : 1 };
}

/** Sparks from a ring around a cell: from its middle they would hide in one white dot what appears there. */
function swapSparks(x: number, y: number, colors: readonly string[], fx: Fx): void {
  for (let k = 0; k < SWAP_SPARKS; k++) {
    const angle = (k / SWAP_SPARKS) * Math.PI * 2;
    fx.particles.emit({ x: x + Math.cos(angle) * SWAP_R, y: y + Math.sin(angle) * SWAP_R, count: 1, angle, spread: 0.4, color: colors[k % colors.length], speed: 230, life: 0.55, size: 5, drag: 3 });
  }
}

/** The first frame of a swap: sparks in both players' colours fly from both ends. */
function igniteSwap(s: NonNullable<typeof swapArcs>, fx: Fx): void {
  s.t0 = fx.time;
  for (const [x, y] of [[s.x, s.y], [centre(REACTOR_CX), centre(REACTOR_CY)]]) {
    swapSparks(x, y, s.colors, fx);
  }
}

/**
 * The swap, in arena coordinates over blocks and fire: two bent arrows between the token's cell and where the leader
 * stood, one for each way, with a head in the colour of the player who went there, and a ring that bursts at both ends.
 */
function drawSwapArcs(ctx: CanvasRenderingContext2D, fx: Fx): void {
  const s = swapArcs;
  if (!s) return;
  if (s.t0 < 0) {
    if (fx.time >= s.at && fx.time - s.at < SWAP_LAG) return;
    igniteSwap(s, fx);
  }
  const t = (fx.time - s.t0) / SWAP_ARC_SECS;
  if (t < 0 || t >= 1) { swapArcs = null; return; }
  const cx = centre(REACTOR_CX), cy = centre(REACTOR_CY);
  const out = 1 - (1 - t) ** 3; // fast at first
  const thin = clamp((1 - t) * 2, 0, 1);
  const origin = fx.camera.worldToScreen(0, 0);
  ctx.save();
  ctx.translate(origin.x, origin.y);
  ctx.scale(fx.camera.zoom, fx.camera.zoom);
  ctx.setLineDash([]);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.globalAlpha = Math.min(1, 1.5 * thin);
  const line = (color: string, width: number) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(0.5, width);
    ctx.stroke();
  };
  const w = SWAP_ARC_W * (0.35 + 0.65 * thin);
  arrow(cx, cy, s.x, s.y, s.colors[0]);
  arrow(s.x, s.y, cx, cy, s.colors[1]);
  for (const [x, y] of [[cx, cy], [s.x, s.y]]) {
    ctx.beginPath();
    ctx.arc(x, y, 20 + 30 * out, 0, Math.PI * 2);
    line(SWAP_DARK, 9 * (1 - t) + 2);
    line(SWAP_COLOR, 6 * (1 - t) + 1);
    line("#ffffff", 2 * (1 - t));
  }
  ctx.restore();

  function arrow(x0: number, y0: number, x1: number, y1: number, color: string): void {
    const dx = x1 - x0, dy = y1 - y0, dist = Math.hypot(dx, dy);
    if (dist < C) return; // side by side: the rings tell it
    const bulge = 2 * clamp(dist * SWAP_BULGE, SWAP_BULGE_PX[0], SWAP_BULGE_PX[1]) / dist;
    const mx = (x0 + x1) / 2 - dy * bulge / 2, my = (y0 + y1) / 2 + dx * bulge / 2;
    // Clear of both bodies: from the edge of one to the edge of the other.
    const a0 = Math.atan2(my - y0, mx - x0), a1 = Math.atan2(y1 - my, x1 - mx);
    const gap = Math.min(24, dist / 4), head = Math.min(17, dist / 4);
    const tipX = x1 - Math.cos(a1) * gap, tipY = y1 - Math.sin(a1) * gap;
    ctx.beginPath();
    ctx.moveTo(x0 + Math.cos(a0) * gap, y0 + Math.sin(a0) * gap);
    ctx.quadraticCurveTo(mx, my, tipX - Math.cos(a1) * head, tipY - Math.sin(a1) * head);
    line(SWAP_DARK, w + 5);
    line(SWAP_COLOR, w);
    line("#ffffff", w * 0.36);
    ctx.beginPath();
    ctx.moveTo(tipX, tipY);
    for (const side of [2.55, -2.55]) ctx.lineTo(tipX + Math.cos(a1 + side) * head * 1.5, tipY + Math.sin(a1 + side) * head * 1.5);
    ctx.closePath();
    line(SWAP_DARK, 7);
    line("#ffffff", 3);
    ctx.fillStyle = color;
    ctx.fill();
  }
}

/** The token is drawn with the next background: under the players, whatever the order of the entities. */
function markSwapPickup(e: Entity, fx: Fx): void {
  swapDrawn = e;
  if (!swapFresh) return;
  swapFresh = false;
  swapPopAt = fx.time;
  swapSparks(e.x, e.y, [SWAP_COLOR], fx);
}

export function drawEntity(ctx: CanvasRenderingContext2D, e: Entity, fx: Fx): void {
  const land = e.kind === "player" && swapLands.size ? landed(e, fx) : null;
  if (land) e = land.e;
  let look = e.kind === "player" ? trackWarp(e, fx) : WHOLE;
  if (land && land.size !== 1 && look === WHOLE) look = { size: land.size, turn: 0 };
  if (look.size <= 0) return; // in a warp tile: nothing of them is left on the field
  const drowns = e.kind === "player" && dataOf(e).drowned === true;
  if (e.kind === "player" && (slides.size || lunges.size)) e = shoveBody(e, fx);
  if (e.kind === "bomb" && dataOf(e).type === POTATO_BOMB) e = potatoBody(e, fx);
  if (e.kind === "player" || e.kind === "bomb") recordBody(e, fx, look.size);
  if (e.kind === "player") measureName(ctx, e, fx);
  if (e.kind === "player") {
    drawPlayer(ctx, e, fx, look);
    // Still sliding into the sea: the splash comes where they land.
    const s = drowns && dataOf(e).dead !== true ? slides.get(e.id) : undefined;
    if (s) splashStart.set(e.id, { t: s.t0 + SPLASH_LATE, ...s.land });
  }
  else if (e.kind === "bomb") {
    if (dataOf(e).type === REVENGE_BOMB) drawRevengeBomb(ctx, e, fx);
    else if (dataOf(e).type === REACTOR_BOMB) drawReactor(ctx, e, fx);
    else if (dataOf(e).type === SPILL_BOMB) spillBombMarks.push(e);
    else if (dataOf(e).type === HEAVY_BOMB) drawHeavyBomb(ctx, e, fx);
    else if (dataOf(e).type === POTATO_BOMB) drawPotato(ctx, e, fx);
    else drawBomb(ctx, e, fx);
  } else if (e.kind === "blast") {
    if (dataOf(e).revenge === true) drawRevengeBlast(ctx, e, fx);
    else if (dataOf(e).spill !== undefined) markSpillBlast(e, fx);
    else {
      drawBlast(ctx, e, fx);
      drawSparks(ctx, e.id, fx);
    }
  }
  else if (e.kind === "pickup") {
    if (dataOf(e).type === SWAP_PICKUP) markSwapPickup(e, fx);
    else if (dataOf(e).type === SPEED_PICKUP && swapLies && cellAt(e) === REACTOR_CY * COLS + REACTOR_CX) swapUnder = e;
    else if (dataOf(e).type === SPEED_PICKUP) drawSpeedPickup(ctx, e, fx);
    else if (dataOf(e).type === SHIELD_PICKUP) drawShieldPickup(ctx, e, fx);
    else drawPickup(ctx, e, fx);
  }
}

// --- names -----------------------------------------------------------------------------------------------
// The renderer draws the names; the game chooses how far above the head, so that they cover as little as possible.

const NAME_PX = 13; // at the start of a round; the camera closing in does not make names larger, so they get more room
const NAME_WORLD_MIN_PX = 8; // the renderer's limit
const NAME_MIN_SCREEN_PX = 12; // the renderer never draws a name smaller than this
const NAME_ASCENT = 0.95; // of its size, over and under the baseline, with the outline
const NAME_DESCENT = 0.35;
const NAME_DY_MIN = -60; // the renderer's limits
const NAME_WARP_DY = 20; // the renderer's other limit: over the middle of a player who sinks into a warp tile
const NAME_ALPHA_MIN = 0; // a name without room; a player still sees it at the renderer's 0.3, the stream does not
const NAME_AIR = 2; // px between the bomb bar and a name at its usual place
const NAME_STEP = 2; // px between two candidate places
const NAME_SETTLE_SECS = 0.3; // a better place must have been free this long before a name goes there
const NAME_FADE_SECS = 0.15;
const NAME_FORGET_SECS = 0.5;

const namePx = () => Math.max(NAME_WORLD_MIN_PX, NAME_PX / closeUp);

/** `up`: px above the usual place; `blocked`: no place is free; `dim`: 0..1, eased towards it; `since`: when a better place got free. */
interface NameState { up: number; blocked: boolean; dim: number; since: number | null; t: number }
const nameStates = new Map<string, NameState>(); // by player id

/** Top of everything drawn over a player's middle: rings, bomb bar, or the bomb an armed ghost holds. */
function headTop(e: Entity): number {
  const d = dataOf(e), r = e.r;
  if (d.dead !== true) return r + headroom(d) + BAR_H;
  if (num(d.revenge, 0) > 0) return r + (d.lead === true ? REVENGE_RING_GAP_LEAD : REVENGE_RING_GAP) + 2 * REVENGE_ICON_R + REVENGE_FUSE_H + 8;
  return d.lead === true ? r + 17 : r + 9;
}

/** Only drawEntity has a canvas to measure with. Every frame: the web font may still be loading. */
function measureName(ctx: CanvasRenderingContext2D, e: Entity, fx: Fx): void {
  if (e.id === fx.me) self = e;
  const name = fx.names?.[e.id];
  if (!name) return;
  ctx.save();
  ctx.font = font(NAME_PX, 650);
  nameWidths.set(name, ctx.measureText(name).width / NAME_PX);
  ctx.restore();
}

/** Chooses the place of one name and notes it for the names after it and the event text. */
function placeName(e: Entity, name: string, fx: Fx): { dy: number; dim: number } {
  const px = Math.max(namePx(), NAME_MIN_SCREEN_PX / fx.camera.zoom);
  const w = (nameWidths.get(name) ?? name.length * 0.65) * px + px * 0.28;
  const base = e.y - e.r - 6; // the renderer's baseline without dy
  const boxAt = (dy: number): Box => ({ x: e.x - w / 2, y: base + dy - px * NAME_ASCENT, w, h: px * (NAME_ASCENT + NAME_DESCENT) });
  const top = worldOnScreen().y;
  // Under the arena's top edge there may be too little room for bar and name: the name then stays inside, under the bar's top.
  // Never over the face: whoever is that far up is leaving the picture.
  const edge = top + px * NAME_ASCENT - base;
  const inside = edge <= 6 - px * NAME_DESCENT ? edge : -Infinity;
  // Resting on the own bomb bar; no candidate is lower, so elsewhere a name never covers its own player.
  const lowest = Math.max(NAME_DY_MIN, inside, e.r + 6 - headTop(e) - px * NAME_DESCENT);
  const usual = Math.max(NAME_DY_MIN, inside, lowest - NAME_AIR);
  const near: Box[] = [];
  const x0 = e.x - w / 2, x1 = e.x + w / 2;
  for (const o of bodies) if (o.id !== e.id && o.x < x1 && x0 < o.x + o.w) near.push(o);
  for (const [id, o] of nameTags) if (id !== e.id && o.x < x1 && x0 < o.x + o.w) near.push(o);
  const free = (up: number): boolean => {
    const dy = usual - up;
    if (dy < NAME_DY_MIN || dy > lowest) return false;
    const { y, h } = boxAt(dy);
    return (up <= 0 || y >= top) && !near.some((o) => y < o.y + o.h && o.y < y + h); // never up into the HUD
  };
  /** The nearest free place to `from`; of two equally near ones the higher. */
  const search = (from: number): number | null => {
    for (let k = 0; k <= usual - NAME_DY_MIN + NAME_AIR; k += NAME_STEP) {
      if (free(from + k)) return from + k;
      if (k > 0 && free(from - k)) return from - k;
    }
    return null;
  };

  let st = nameStates.get(e.id);
  if (!st) {
    const up = search(0);
    st = { up: up ?? 0, blocked: up === null, dim: up === null ? 1 : 0, since: null, t: fx.time };
    nameStates.set(e.id, st);
  } else {
    if (free(st.up)) st.blocked = false;
    else if (!st.blocked) {
      const up = search(st.up);
      st.blocked = up === null;
      st.up = up ?? 0;
      st.since = null;
    }
    // Something better than here: the usual place, or any free one while this one is blocked.
    const better = st.blocked ? search(0) : st.up !== 0 && free(0) ? 0 : null;
    if (better === null) st.since = null;
    else if (st.since === null) st.since = fx.time;
    else if (fx.time - st.since >= NAME_SETTLE_SECS) {
      st.up = better;
      st.blocked = false;
      st.since = null;
    }
    const step = (fx.time - st.t) / NAME_FADE_SECS;
    st.dim = st.blocked ? Math.min(1, st.dim + step) : Math.max(0, st.dim - step);
    st.t = fx.time;
  }
  const dy = Math.max(NAME_DY_MIN, usual - st.up);
  nameTags.set(e.id, { ...boxAt(dy), vx: num(e.vx, 0), vy: num(e.vy, 0) });
  return { dy, dim: st.dim };
}

export function nameStyle(e: Entity, name: string, fx: Fx): NameStyle {
  startFrame(fx);
  const look = e.kind === "player" ? warpLook(e, fx) : WHOLE;
  const land = swapLands.get(e.id);
  const sliding = land !== undefined && e.data === land.data && Math.hypot(e.x - land.x, e.y - land.y) > 1; // to where a swap put them: their body is there already
  const s = slides.get(e.id);
  const off = s && s.t0 >= 0 && e.id !== fx.me ? slideLeft(s, fx.time - s.t0) : null;
  if (look.size <= 0 || sliding) return { color: "#ffffff", alpha: 0, dy: NAME_WARP_DY, size: NAME_WORLD_MIN_PX }; // the renderer keeps a player's at 0.3
  // The local player's name chooses first, whatever the order.
  const myName = self && fx.names?.[self.id];
  if (self && myName && self.id !== e.id && !nameTags.has(self.id)) placeName(self, myName, fx);
  const { dy, dim } = placeName(e, name, fx);
  const d = dataOf(e);
  const alpha = d.dead !== true ? 1 : num(d.revenge, 0) > 0 ? 0.9 : 0.4;
  const k = Math.min(1, look.size); // into the tile and out of it with its player
  const there = off ? 1 - Math.min(1, Math.hypot(off.x, off.y) / C) : 1; // the renderer writes it where a shoved player lands: it fades in as they get there
  return { color: "#ffffff", alpha: (alpha * (1 - dim) + NAME_ALPHA_MIN * dim) * k * there, dy: NAME_WARP_DY + (dy - NAME_WARP_DY) * k, size: namePx() * k };
}

// --- event text ------------------------------------------------------------------------------------------
// At most one text on the whole screen: the most important event of the moment, wherever it covers nothing.

const TEXT_SECS = 1.5; // its whole life
const TEXT_FADE_SECS = 0.25; // of which it fades out at the end
const TEXT_POP_SECS = 0.12; // it grows to its full size this fast
const TEXT_PX = 26; // on screen
const TEXT_PX_SMALL = 22; // phones
const TEXT_OUTLINE = 6;
const LOOKAHEAD_TICKS = 7.5; // 0.5 s
const LOOKAHEAD_MARGIN = 10; // px; also absorbs a screen shake
const RING_STEP = 12; // px between two candidate places in the same direction
const RINGS = 12;
const GRID_COST = 40; // px a place off the event's axes counts as further away
const UNSTABLE_COST = 120; // the same for a place that something is about to walk into

/** Importance of the events. The local player's own beat others of the same rank, never those above. */
const RANK = { winner: 8, bounty: 7, blastGrow: 6, spill: 5, knockout: 4, revenge: 3, swap: 3, pickup: 2 } as const;

interface Point { x: number; y: number }
export interface Box { x: number; y: number; w: number; h: number }
export interface Obstacle extends Box { vx: number; vy: number } // px per tick

/** (x, y) is where it happened, in the arena; `at` where the text was last drawn, on screen. */
let eventText: { text: string; color: string; rank: number; x: number; y: number; t0: number; at: Point | null } | null = null;
// What this frame draws at which place in the arena; names and the event text keep clear of it.
const bodies: Array<Obstacle & { id: string }> = [];
const nameTags = new Map<string, Obstacle>(); // by player id, as placed
const nameWidths = new Map<string, number>(); // by name, at a size of 1 px
let self: Entity | null = null; // the local player as drawn
let recordedAt = NaN;

/** Takes the slot if it is free or holds something less important. Otherwise the event never gets a text. */
function offerText(fx: Fx, rank: number, text: string, color: string, x: number, y: number, mine = false): void {
  const own = rank + (mine ? 0.5 : 0);
  if (eventText && fx.time >= eventText.t0 && fx.time - eventText.t0 < TEXT_SECS && eventText.rank >= own) return;
  eventText = { text, color, rank: own, x, y, t0: fx.time, at: null };
}

function forgetFrame(): void {
  bodies.length = 0;
  discs.length = 0;
  chevronMark = null;
  barSpots.clear();
  nameTags.clear();
  nameWidths.clear();
  self = null;
}

/** Drops what an earlier frame recorded (the overlay may have been skipped), and the names of players who are gone. */
function startFrame(fx: Fx): void {
  if (recordedAt === fx.time) return;
  recordedAt = fx.time;
  forgetFrame();
  for (const [id, st] of nameStates) if (Math.abs(fx.time - st.t) > NAME_FORGET_SECS) nameStates.delete(id);
}

/** Notes the room a player or bomb takes with all that is drawn around it. */
function recordBody(e: Entity, fx: Fx, size = 1): void {
  startFrame(fx);
  const d = dataOf(e);
  const r = e.r;
  discs.push({ id: e.id, x: e.x, y: e.y, r: (r * 1.12 + 1) * size });
  const still = e.kind === "bomb"; // no bomb walks; a hot potato rolls, but only for a moment
  const vx = still ? 0 : num(e.vx, 0), vy = still ? 0 : num(e.vy, 0);
  const add = (left: number, top: number, right: number, bottom: number) => {
    bodies.push({ id: e.id, x: e.x - left, y: e.y - top, w: left + right, h: top + bottom, vx, vy });
  };
  if (d.type === POTATO_BOMB) {
    const side = POTATO_RING_R + POTATO_RING_W / 2 + 1, top = side + 6; // the steam
    add(side, top, side, side);
    const to = potatoes.get(e.id)?.to; // rolling: texts keep clear of where it stops, too
    if (to && (to.x !== e.x || to.y !== e.y)) bodies.push({ id: e.id, x: to.x - side, y: to.y - top, w: 2 * side, h: top + side, vx: 0, vy: 0 });
    return;
  }
  if (still) {
    const swollen = r * 1.16;
    const side = d.type === REVENGE_BOMB ? C / 2 + 6 : d.type === SPILL_BOMB ? SPILL_RING_R + 5 : d.type === REACTOR_BOMB ? REACTOR_R + 3 : d.type === HEAVY_BOMB ? HEAVY_ROOM : swollen + 8;
    add(side, Math.max(side, swollen * 1.05 + 18), side, side); // the fuse sticks out at the top
    return;
  }
  const lead = d.lead === true ? r + 17 : 0; // the glow of the leader's ring
  if (d.dead === true) {
    const armed = num(d.revenge, 0) > 0;
    const ring = r + (d.lead === true ? REVENGE_RING_GAP_LEAD : REVENGE_RING_GAP);
    const side = Math.max(r + 9, lead, armed ? ring + 6 : 0);
    add(side, armed ? headTop(e) : side, side, side);
    return;
  }
  const side = Math.max(r + 8, lead, d.shield === true ? r + shieldGap(d) + 6 : 0);
  add(side, side, side, side);
  const top = headTop(e);
  add(BAR_W / 2, top, BAR_W / 2, BAR_H - top); // the bomb bar
  const streak = clamp(Math.floor(num(d.koRange, 0)), 0, config.koRangeMax);
  if (streak > 0) {
    const half = ((streak - 1) * STREAK_PIP_GAP) / 2 + STREAK_PIP_R + 2, y = r + streakDrop(d);
    add(half, STREAK_PIP_R + 2 - y, half, y + STREAK_PIP_R + 2);
  }
}

/** Everything recorded for this frame, on screen. */
function obstaclesOnScreen(fx: Fx): Obstacle[] {
  const z = fx.camera.zoom;
  const pad = 2; // rounding of the camera
  const list = [...bodies, ...nameTags.values()].map((b) => {
    const s = fx.camera.worldToScreen(b.x, b.y);
    return { x: s.x - pad, y: s.y - pad, w: b.w * z + 2 * pad, h: b.h * z + 2 * pad, vx: b.vx * z, vy: b.vy * z };
  });
  if (!fx.me) list.push({ x: fx.camera.viewW - HUD_CHIP.w, y: 0, ...HUD_CHIP, vx: 0, vy: 0 });
  return list;
}

/**
 * The centre of a w x h text that covers no obstacle and lies wholly inside `area`, or null if there is no such place.
 * It stays at `prev` while that is free; otherwise the nearest place to `prev`, or to the event at `anchor`: above, below,
 * left and right of it, then anywhere. A place something is about to move into counts as further away.
 */
export function placeText(w: number, h: number, anchor: Point, obstacles: readonly Obstacle[], area: Box, prev: Point | null = null): Point | null {
  const x0 = area.x + w / 2, x1 = area.x + area.w - w / 2, y0 = area.y + h / 2, y1 = area.y + area.h - h / 2;
  if (x0 > x1 || y0 > y1) return null;
  const free = (list: readonly Box[], x: number, y: number) =>
    !list.some((o) => x - w / 2 < o.x + o.w && o.x < x + w / 2 && y - h / 2 < o.y + o.h && o.y < y + h / 2);
  if (prev && prev.x >= x0 && prev.x <= x1 && prev.y >= y0 && prev.y <= y1 && free(obstacles, prev.x, prev.y)) return prev;
  const soon = obstacles.map((o) => {
    const dx = o.vx * LOOKAHEAD_TICKS, dy = o.vy * LOOKAHEAD_TICKS, m = LOOKAHEAD_MARGIN;
    return { x: o.x + Math.min(0, dx) - m, y: o.y + Math.min(0, dy) - m, w: o.w + Math.abs(dx) + 2 * m, h: o.h + Math.abs(dy) + 2 * m };
  });
  const from = prev ?? anchor;
  let best: Point | null = null, least = Infinity;
  const consider = (px: number, py: number, extra = 0) => {
    const x = clamp(px, x0, x1), y = clamp(py, y0, y1);
    let cost = Math.hypot(x - from.x, y - from.y) + extra;
    if (cost >= least || !free(obstacles, x, y)) return;
    if (!free(soon, x, y)) cost += UNSTABLE_COST;
    if (cost < least) { least = cost; best = { x, y }; }
  };
  consider(from.x, from.y);
  for (let k = 0; k < RINGS; k++) {
    const dy = h / 2 + k * RING_STEP, dx = w / 2 + k * RING_STEP;
    consider(from.x, from.y - dy);
    consider(from.x, from.y + dy);
    consider(from.x - dx, from.y);
    consider(from.x + dx, from.y);
  }
  // The last step of each axis is clamped to the far edge.
  const step = Math.max(8, h / 2);
  for (let y = y0; y < y1 + step; y += step) for (let x = x0; x < x1 + step; x += step) consider(x, y, GRID_COST);
  return best;
}

/** The one event text, if there is one and a place for it. Its time runs on while there is none. */
function drawEventText(ctx: CanvasRenderingContext2D, fx: Fx, area: Box): void {
  startFrame(fx); // nothing drawn this frame: nothing from an earlier one either
  const ev = eventText;
  const age = ev ? fx.time - ev.t0 : -1;
  if (ev && age >= 0 && age < TEXT_SECS) {
    const obstacles = obstaclesOnScreen(fx);
    const px = fitPx(ctx, ev.text, Math.min(fx.camera.viewW, fx.camera.viewH) < 500 ? TEXT_PX_SMALL : TEXT_PX, area.w - TEXT_OUTLINE);
    ctx.font = font(px, 700);
    ev.at = placeText(ctx.measureText(ev.text).width + TEXT_OUTLINE, px * 1.2 + TEXT_OUTLINE, fx.camera.worldToScreen(ev.x, ev.y), obstacles, area, ev.at);
    if (ev.at) {
      const { x, y } = ev.at;
      ctx.font = font(px * Math.min(1, 0.6 + (0.4 * age) / TEXT_POP_SECS), 700); // pops in, never beyond the size it has room for
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.globalAlpha = clamp((TEXT_SECS - age) / TEXT_FADE_SECS, 0, 1);
      ctx.lineJoin = "round";
      ctx.lineWidth = TEXT_OUTLINE;
      ctx.strokeStyle = "#0b0e14";
      ctx.strokeText(ev.text, x, y);
      ctx.fillStyle = ev.color;
      ctx.fillText(ev.text, x, y);
    }
  } else eventText = null;
  forgetFrame();
}

// --- snapshot effects ------------------------------------------------------------------------------------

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
function shieldGone(e: Entity, prev: Readonly<Ents>, next: Readonly<Ents>, fx: Fx, stood: (p: Entity) => Point): void {
  const taker = Object.values(next).find((p) =>
    p.kind === "player" && Math.abs(stood(p).x - e.x) <= C / 2 && Math.abs(stood(p).y - e.y) <= C / 2 &&
    dataOf(p).shield === true && prev[p.id] !== undefined && dataOf(prev[p.id]).shield !== true);
  if (taker) {
    fx.particles.emit({ x: e.x, y: e.y, count: 22, color: SHIELD_COLOR, speed: 170, life: 0.55, size: 4, drag: 3 });
    if (taker.id === fx.me) fx.sfx.play("pickup");
  } else if (num(dataOf(e).ttl, Infinity) <= 5) {
    fx.particles.emit({ x: e.x, y: e.y, count: 5, color: SHIELD_SHADE, speed: 35, life: 0.35, size: 2.5, drag: 2, additive: false });
  }
}

/** Knockouts a player was credited with between two snapshots of a round; what they had in their pot is lost if they were knocked out. */
function knockoutsScored(a: Record<string, unknown>, b: Record<string, unknown>): number {
  const kept = num(b.deaths, 0) > num(a.deaths, 0) ? 0 : num(a.pend, 0);
  return num(b.pend, 0) + num(b.ko, 0) - num(a.ko, 0) - kept;
}

/** Recharge ticks these knockouts paid back, as in the rules: more for a chained one. The pot also counts what victims had in theirs, which pays nothing. */
function refundTicks(id: string, a: Record<string, unknown>, b: Record<string, unknown>, prev: Readonly<Ents>, next: Readonly<Ents>): number {
  const scored = knockoutsScored(a, b);
  if (scored <= 0) return 0;
  let victims = 0;
  for (const v of Object.values(next)) {
    if (v.kind !== "player" || v.id === id || !prev[v.id]) continue;
    const d = dataOf(v);
    if (d.killer === id && num(d.deaths, 0) > num(dataOf(prev[v.id]).deaths, 0)) victims++;
  }
  const kos = clamp(victims, 1, scored); // at least one, also when the victim has left
  return (num(a.pend, 0) > 0 ? config.koChainRefundTicks : config.koRefundTicks) + (kos - 1) * config.koChainRefundTicks;
}

/** The pair moved to the core: a puff where it was; drawWarps folds the old tiles up and unfolds the new ones. */
function warpsMoved(before: unknown, after: unknown, next: Readonly<Ents>, fx: Fx): void {
  if (!Array.isArray(before) || !Array.isArray(after) || !before.length || !after.length || before.every((i) => after.includes(i))) return;
  warpShift = { cells: before as number[], t0: fx.time };
  for (const i of [...before, ...after] as number[]) {
    fx.particles.emit({ x: centre(i % COLS), y: centre(Math.floor(i / COLS)), count: 12, color: WARP_COLOR, speed: 110, life: 0.45, size: 4, drag: 3 });
  }
  const at = after[0] as number;
  fx.sfx.play("whoosh", { volume: 0.35 * nearMe(next, centre(at % COLS), centre(Math.floor(at / COLS)), fx), pitch: 0.7 });
}

/** A whoosh when someone steps on a warp tile, and for the local player a higher one when they come out. Others share one at a time. */
function warpSound(p: Entity, was: number, warp: number, fx: Fx, next: Readonly<Ents>): void {
  const mine = p.id === fx.me;
  if (was <= 0 && warp > 0) {
    const gap = fx.time - warpSoundAt;
    if (!mine && gap >= 0 && gap < WARP_SOUND_GAP) return;
    warpSoundAt = fx.time;
    fx.sfx.play("whoosh", { volume: mine ? 0.6 : 0.2 * nearMe(next, p.x, p.y, fx), pitch: 1.3 });
  } else if (mine && was > 0 && warp <= 0) fx.sfx.play("whoosh", { volume: 0.5, pitch: 1.8 });
}

export function onSnapshot(prev: Readonly<Ents> | null, next: Readonly<Ents>, fx: Fx): void {
  latest = next as Ents;
  slots.sync(Object.values(next).filter((e) => e.kind === "player").map((e) => e.id));
  latestAt = fx.time;
  for (const m of [shoveDirs, slides, lunges, sealHops, splashStart, shatters, barJumps, barFulls, barSaves, refunds, warpSteps, warpBursts, swapLands, crushes]) for (const id of m.keys()) if (!next[id]) m.delete(id);
  for (const [id, p] of potatoes) if (fx.time < p.seen || fx.time - p.seen > POTATO_FORGET_SECS) potatoes.delete(id); // by time: they are drawn a little after they are gone here
  const sameRound = prev !== null && dataOf(prev["round"]).round === dataOf(next["round"]).round;
  for (const [id, s] of sparks) if (!sameRound || fx.time - s.t0 >= SPARK_WAIT + SPARK_SECS) sparks.delete(id); // the latter: no frame was drawn meanwhile
  if (!sameRound || dataOf(next["round"]).phase !== "play") breaking = null;
  if (!sameRound) { knocks.length = 0; crushes.clear(); slides.clear(); lunges.clear(); shoveReadyAt = -Infinity; warpSteps.clear(); warpBursts.clear(); warpShift = null; warpTransitAt = -Infinity; warpFlareAt = -1; swapFresh = false; swapArcs = null; swapLands.clear(); }
  if (swapArcs && (!next[swapArcs.by] || !next[swapArcs.leader])) swapArcs = null;
  trackSteps(prev, next, sameRound, fx);
  bombsOut.clear();
  for (const e of Object.values(next)) {
    if (isSlotBomb(e)) bombsOut.set(str(dataOf(e).owner, ""), { heavy: dataOf(e).type === HEAVY_BOMB, cell: cellAt(e) });
  }
  if (!prev) return;
  const pr = dataOf(prev["round"]), nr = dataOf(next["round"]);
  const isMe = (id: string) => id !== "" && id === fx.me;
  const nameOf = (id: string) => fx.names?.[id] ?? "player";
  const meWas = dataOf(prev[fx.me ?? ""]), meIs = dataOf(next[fx.me ?? ""]);
  // Who just knocked out the local player while they were the chain leader: that bounty is about them too.
  const myHunter = meWas.lead === true && num(meIs.deaths, 0) > num(meWas.deaths, 0) ? str(meIs.killer, "") : "";
  if (pr.phase !== "results" && nr.phase === "results") {
    const wid = str(nr.winner, "");
    const wEnt = next[wid];
    if (wEnt) {
      fx.particles.emit({ x: wEnt.x, y: wEnt.y, count: 70, color: "#ffd54a", speed: 240, life: 1.3, size: 3, drag: 2 });
      offerText(fx, RANK.winner, `${nameOf(wid)} WINS!`, "#ffd54a", wEnt.x, wEnt.y, isMe(wid));
    }
    fx.sfx.play(wid && wid === fx.me ? "win" : "powerup");
  }
  if (pr.phase === "results" && nr.phase === "play") { eventText = null; spillGlows.clear(); shatters.clear(); sparks.clear(); flashStart = -Infinity; koHits.length = 0; }
  if (nr.phase === "play" && pr.round === nr.round && num(nr.level, 0) > num(pr.level, Infinity)) {
    offerText(fx, RANK.blastGrow, `BLAST +${num(nr.level, 0) * config.blastGrowCells}`, BLAST_GROW_COLOR, scene.width / 2, C);
  }

  // Broken bricks: debris where a block turned into floor. Craters: stone and dust where a tile fell in,
  // a thud where one is sealed, and a little rubble where its pillar crumbles.
  const t0 = tilesOf(prev["round"]), t1 = tilesOf(next["round"]);
  for (const i of pillarPops.keys()) if (pr.round !== nr.round || t1[i] !== PILLAR) pillarPops.delete(i);
  // First, so that no explosion of the same moment takes the rumble's place.
  if (t0 && t1 && sameRound && pr.phase === "play" && nr.phase === "play" && num(nr.sunk, 0) > num(pr.sunk, 0)) breakRing(t0, t1, next, fx);
  if (t0 && t1 && pr.round === nr.round) {
    const knocked = startKnocks(pr, nr, t0, t1, next, fx); // these cells change as the pillar gets there
    crackPillars(pr, nr, next, fx);
    for (let i = 0; i < t1.length; i++) {
      if (t0[i] === t1[i] || knocked.has(i)) continue;
      const x = centre(i % COLS), y = centre(Math.floor(i / COLS));
      if (t1[i] === PILLAR) {
        pillarPops.set(i, fx.time);
        fx.particles.emit({ x, y, count: 18, color: SEAL_DUST, speed: 230, life: 0.45, size: 4.5, drag: 4, additive: false });
        fx.sfx.play("hit", { volume: 0.9 * nearMe(next, x, y, fx), pitch: 0.4 });
      } else if (t1[i] === CRATER && (t0[i] === PILLAR || t0[i] === "#")) { // the latter: a knock whose snapshots were lost
        fx.particles.emit({ x, y, count: 12, color: CRATER_STONE, speed: 85, life: 0.55, size: 5, drag: 2, gravity: 200, additive: false });
        fx.sfx.play("hit", { volume: 0.4 * nearMe(next, x, y, fx), pitch: 0.55 });
      } else if (t1[i] === CRATER) {
        const vol = nearMe(next, x, y, fx);
        fx.particles.emit({ x, y, count: 24, color: CRATER_STONE, speed: 170, life: 0.8, size: 6, drag: 2, gravity: 260, additive: false });
        fx.particles.emit({ x, y, count: 8, color: CRATER_DUST, speed: 110, life: 0.9, size: 9, drag: 2 });
        fx.sfx.play("explode", { volume: 0.8 * vol, pitch: 0.6 });
        fx.camera.shake(2 + 4 * vol, 0.3);
      }
      if (t1[i] !== ".") continue;
      fx.particles.emit({ x, y, count: 14, color: t0[i] === "#" ? PILLAR_CHIP : t0[i] === PILLAR ? CRATER_STONE : CRATE_COLOR, speed: 140, life: 0.7, size: 3, drag: 3, gravity: 200, additive: false });
    }
  }

  if (sameRound && pr.phase === "play" && nr.phase === "play") warpsMoved(pr.warps, nr.warps, next, fx);
  const swap = sameRound ? swapBetween(prev, next) : null;
  if (swap) startSwap(swap, next, fx);
  /** Where somebody stood when they took a pickup: before the swap of the same tick. */
  const stood = (p: Entity): Point => (swap && p.id === swap.by ? { x: centre(REACTOR_CX), y: centre(REACTOR_CY) } : swap && p.id === swap.leader ? swap : p);
  const marked = num(nr.crater, -1);
  if (pr.round === nr.round && marked >= 0 && marked !== num(pr.crater, -1)) {
    fx.sfx.play("hit", { volume: 0.8 * nearMe(next, centre(marked % COLS), centre(Math.floor(marked / COLS)), fx), pitch: 0.6 }); // it cracks
  }

  for (const e of Object.values(next)) {
    const was = prev[e.id];
    if (was) {
      if (e.kind === "bomb" && dataOf(e).type === HEAVY_BOMB && dataOf(was).type !== HEAVY_BOMB) {
        const mine = str(dataOf(e).owner, "") === fx.me;
        fx.sfx.play("hit", { volume: mine ? 0.9 : 0.45 * nearMe(next, e.x, e.y, fx), pitch: 0.45 }); // a dull clunk
        fx.particles.emit({ x: e.x, y: e.y, count: 10, color: HEAVY_COLOR, speed: 120, life: 0.35, size: 3, drag: 3 });
      }
      if (e.kind === "bomb" && dataOf(e).type === POTATO_BOMB) potatoShoved(was, e, next, fx);
      continue;
    }
    if (e.kind === "bomb" && dataOf(e).type === POTATO_BOMB) {
      fx.sfx.play("pickup", { volume: 0.5 * nearMe(next, e.x, e.y, fx), pitch: 0.5 });
      fx.particles.emit({ x: e.x, y: e.y, count: 14, color: POTATO_RING_NEUTRAL, speed: 120, life: 0.45, size: 5, drag: 3 });
      continue; // nobody placed it, so no click
    }
    if (e.kind === "bomb" && dataOf(e).type === SPILL_BOMB) {
      const owner = str(dataOf(e).owner, "");
      fx.particles.emit({ x: e.x, y: e.y, count: 12, color: owner ? playerColor(owner) : DUST_COLOR, speed: 190, life: 0.3, lifeJitter: 0.3, size: 4, drag: 3 });
      const at = next[owner] ?? e;
      offerText(fx, RANK.spill, "SPILL!", spillColor(owner), at.x, at.y, isMe(owner) || isMe(str(dataOf(e).rootOwner, "")));
      continue; // it fell: nobody placed it, so no click
    }
    if (e.kind === "bomb" && dataOf(e).type !== REACTOR_BOMB && str(dataOf(e).owner, "") === fx.me) fx.sfx.play("click", { volume: 0.6 });
    if (e.kind === "pickup" && dataOf(e).type === SPEED_PICKUP) {
      fx.particles.emit({ x: e.x, y: e.y, count: 28, color: SPEED_COLOR, speed: 170, life: 0.7, size: 4, drag: 3 });
    }
    if (e.kind === "pickup" && dataOf(e).type === SWAP_PICKUP) {
      swapFresh = true;
      fx.sfx.play("powerup", { volume: 0.7 * nearMe(next, e.x, e.y, fx), pitch: 1.4 });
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
      const presser = next[str(d.remote, "")];
      if (presser && sparks.size < SPARKS_MAX) {
        sparks.set(e.id, { x: presser.x, y: presser.y, r: presser.r, bx: e.x, by: e.y, color: playerColor(presser.id), t0: fx.time, shown: false, seen: -1 });
      }
      if (presser && isMe(presser.id)) fx.sfx.play("laser", { volume: 0.5, pitch: 1.5 });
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
    if (e.kind !== "pickup" || next[e.id] || dataOf(e).type === SWAP_PICKUP) continue; // the token's end: startSwap
    if (dataOf(e).type === SHIELD_PICKUP) {
      if (pr.round === nr.round) shieldGone(e, prev, next, fx, stood);
      continue;
    }
    const speed = dataOf(e).type === SPEED_PICKUP;
    // Collected (not burnt): somebody stands on it now.
    for (const p of Object.values(next)) {
      const at = stood(p);
      if (p.kind !== "player" || Math.abs(at.x - e.x) > C / 2 || Math.abs(at.y - e.y) > C / 2) continue;
      if (speed) {
        // Only the collector is boosted; a round reset clears the pickup and every boost.
        if (num(dataOf(p).boost, 0) <= 0) continue;
        fx.particles.emit({ x: e.x, y: e.y, count: 26, color: SPEED_COLOR, speed: 200, life: 0.6, size: 4, drag: 3 });
        if (p.id === fx.me) { fx.sfx.play("pickup"); offerText(fx, RANK.pickup, "SPEED +30%", SPEED_COLOR, e.x, e.y, true); }
        break;
      }
      fx.particles.emit({ x: e.x, y: e.y, count: 16, color: "#ffcf5a", speed: 120, life: 0.5, size: 3, drag: 3 });
      if (p.id === fx.me) { fx.sfx.play("pickup"); offerText(fx, RANK.pickup, "BLAST +1", "#ffcf5a", e.x, e.y, true); }
      break;
    }
  }

  if (sameRound && nr.phase === "play") {
    trackShoves(prev, next, fx);
    if (num(meWas.shoveCd, 0) > 0 && num(meIs.shoveCd, 0) <= 0) shoveReadyAt = fx.time;
  }
  for (const p of Object.values(next)) {
    if (p.kind !== "player") continue;
    const q = prev[p.id];
    if (!q) continue;
    const a = dataOf(q), b = dataOf(p);
    const mine = p.id === fx.me;
    if (sameRound) warpSound(p, num(a.warp, 0), num(b.warp, 0), fx, next);
    // `shoved` only counts down, so a value that did not drop is a new push.
    const push = num(b.shoved, 0);
    if (push > 0 && push >= num(a.shoved, 0)) {
      const dx = p.x - q.x, dy = p.y - q.y;
      // Not a shockwave when they stood in a crater that is a pillar now.
      const cell = Math.floor(q.y / C) * COLS + Math.floor(q.x / C);
      if (pr.round === nr.round && t0[cell] === CRATER && t1[cell] === PILLAR) sealHops.set(p.id, -1);
      else sealHops.delete(p.id);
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
      const fell = b.drowned === true && craterAt(p.x, p.y) !== null; // a small burst, so that the fall shows
      if (!crushes.has(p.id)) fx.particles.emit({ x: p.x, y: p.y, count: fell ? 8 : 40, color: playerColor(p.id), speed: 220, life: 0.9, size: 3, drag: 2 });
      fx.sfx.play(mine ? "die" : "hurt", { volume: mine ? 1 : 0.45 * nearMe(next, p.x, p.y, fx) });
      if (mine) fx.camera.shake(12, 0.5);
      const killer = str(b.killer, "");
      const n = 1 + Math.ceil(num(a.pend, 0) * config.inheritShare); // what goes into the killer's pot, as in the rules
      offerText(fx, RANK.knockout, killer ? `${nameOf(killer)} +${n} KO` : "KO!", killer ? playerColor(killer) : "#ff6b6b", p.x, p.y, mine || isMe(killer));
      if (killer) {
        koHits.push({ killer, t: fx.time });
        for (let i = koHits.length - 1; i >= 0; i--) {
          if (fx.time - koHits[i].t > 1) koHits.splice(i, 1);
        }
        for (const h of koHits) {
          let n = 0;
          for (const o of koHits) if (o.killer === h.killer) n++;
          if (n >= 5) { flashStart = fx.time; break; }
        }
      }
    }
    const scored = pr.round === nr.round && knockoutsScored(a, b) > 0;
    // Recharged. A knockout may fill the slot too, but has its own sound.
    if (mine && !scored && pr.round === nr.round && num(b.bombs, 0) > num(a.bombs, Infinity)) fx.sfx.play("blip", { volume: 0.5 });
    // Every viewer sees who scored. A round reset drops scores to 0, so its gain is negative.
    const gain = num(b.score, 0) - num(a.score, 0);
    if (gain > 0) scoreFountain(p, gain, fx);
    if (scored && mine) fx.sfx.play("coin");
    // Their pot is banked. At the end of a round its own sound plays instead.
    if (mine && nr.phase !== "results" && num(b.ko, 0) > num(a.ko, 0)) fx.sfx.play("powerup");
    if (a.dead === true && b.dead !== true && mine) fx.sfx.play("powerup", { volume: 0.5 });
    if (num(b.bountySeq, 0) > num(a.bountySeq, 0)) {
      // The points paid at once; the knockout itself waits in the pot.
      offerText(fx, RANK.bounty, `+${config.leaderBountyPoints} LEADER KO!`, LEADER_COLOR, p.x, p.y, mine || p.id === myHunter);
      fx.particles.emit({ x: p.x, y: p.y, count: 30, color: LEADER_COLOR, speed: 220, life: 0.8, size: 4, drag: 2 });
      if (mine) fx.sfx.play("powerup");
    }
    if (num(b.revengeSeq, 0) > num(a.revengeSeq, 0)) {
      offerText(fx, RANK.revenge, "REVENGE!", REVENGE_TEXT, p.x, p.y, mine);
    }
  }
}

/** Spectator camera: the winner during results, else the biggest bunch of bombs, else whoever has the most knockouts, banked or in the pot. */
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
  const ko = (e: Entity) => num(dataOf(e).ko, 0) + num(dataOf(e).pend, 0);
  let top = players.find((p) => p.id === leader) ?? players[0];
  for (const p of players) if (ko(p) > ko(top)) top = p;
  leader = top.id;
  return { x: top.x, y: top.y, focus: top.id };
}

// --- HUD -------------------------------------------------------------------------------------------------

const secsOf = (ticks: number): number => Math.max(0, Math.ceil(ticks / config.tickHz));

export interface Status { text: string; short?: string; color?: string; urgent: boolean }

/** The one status line under the round clock: the most urgent countdown there is, else empty. `reactor`: one stands now. */
export function statusLine(rd: Partial<RoundData>, me: Record<string, unknown> | undefined, reactor: boolean): Status {
  const ticksLeft = num(rd.ticksLeft, Infinity);
  if (rd.phase === "results") return { text: `Next round in ${secsOf(num(rd.ticksLeft, 0))}`, urgent: false };
  if (me?.dead === true) {
    const n = Math.max(1, secsOf(num(me.respawn, 0)));
    return num(me.revenge, 0) > 0
      ? { text: `DROP REVENGE BOMB · ${n}`, short: `REVENGE BOMB · ${n}`, color: REVENGE_TEXT, urgent: true }
      : { text: `BACK IN ${n}`, urgent: false };
  }
  // What would only come after the end of the round never comes.
  const due = (ticks: unknown): number => { const t = num(ticks, 0); return t > 0 && t <= ticksLeft ? t : Infinity; };
  const crater = due(rd.craterIn);
  if (num(rd.crater, -1) >= 0 && crater < Infinity) return { text: `CRATER OPENS ${secsOf(crater)}`, color: "#ff5a47", urgent: true };
  const boost = num(me?.boost, 0);
  if (boost > 0) return { text: `SPEED ${(boost / config.tickHz).toFixed(1)}s`, color: SPEED_COLOR, urgent: false };
  const grow = due(rd.nextIn);
  if (secsOf(grow) <= BLAST_GROW_URGENT_SECS) return { text: `LONGER BLASTS IN ${secsOf(grow)}`, color: BLAST_GROW_URGENT_COLOR, urgent: true };
  const calm = ([["Longer blasts", grow], ["Reactor", reactor ? Infinity : due(reactorWait(rd))], ["Crater", crater], ["Swap token", due(rd.swapIn)]] as Array<[string, number]>)
    .reduce((a, b) => (b[1] < a[1] ? b : a));
  return { text: calm[1] < Infinity ? `${calm[0]} in ${secsOf(calm[1])}s` : "", urgent: false };
}

/** The font size at which `text` is at most `maxW` wide, `px` if it already is. */
function fitPx(ctx: CanvasRenderingContext2D, text: string, px: number, maxW: number): number {
  ctx.font = font(px, 700);
  const w = ctx.measureText(text).width;
  return w > maxW ? Math.max(1, Math.floor((px * maxW) / w)) : px;
}

/**
 * The countdown to the next ring's fall, `since` ticks after the snapshot `rd`: how full its bar is (1 = config.sinkBarTicks
 * left, 0 = it falls) and the whole seconds left. Null while there is none to show.
 */
export function sinkBar(rd: Partial<RoundData>, since: number): { fill: number; secs: number } | null {
  const sinkIn = num(rd.sinkIn, 0);
  if (rd.phase !== "play" || num(rd.sunk, 0) >= config.sinkMaxRings || sinkIn <= 0 || sinkIn > config.sinkBarTicks) return null;
  if (sinkIn > num(rd.ticksLeft, Infinity)) return null; // the round ends first
  const left = sinkIn - since;
  return { fill: clamp(left / config.sinkBarTicks, 0, 1), secs: Math.max(1, secsOf(left)) };
}

/** That countdown in the goal line's place, the same for everyone: a bar that runs out towards the left, and its seconds. */
function drawSinkBar(ctx: CanvasRenderingContext2D, goal: HudLayout["goal"], bar: { fill: number; secs: number }): void {
  const { x, y, w, h } = goal;
  const ix = x + SINK_BAR_PAD, iy = y + SINK_BAR_PAD, iw = w - 2 * SINK_BAR_PAD, ih = h - 2 * SINK_BAR_PAD;
  ctx.save();
  ctx.fillStyle = SINK_BAR_BACK;
  roundRect(ctx, x, y, w, h, h / 2);
  ctx.fill();
  ctx.strokeStyle = SINK_BAR_RIM;
  ctx.lineWidth = 1.5;
  roundRect(ctx, x + 0.75, y + 0.75, w - 1.5, h - 1.5, h / 2 - 0.75);
  ctx.stroke();
  ctx.save();
  roundRect(ctx, ix, iy, iw, ih, ih / 2);
  ctx.clip();
  ctx.fillStyle = CRUMBLE_HOT;
  ctx.fillRect(ix, iy, iw * bar.fill, ih);
  // One faint mark per whole second, on the fill only.
  ctx.fillStyle = "rgba(11,14,20,0.35)";
  for (let t = config.tickHz; t < bar.fill * config.sinkBarTicks; t += config.tickHz) ctx.fillRect(ix + (iw * t) / config.sinkBarTicks - 0.75, iy, 1.5, ih);
  ctx.restore();
  ctx.font = font(goal.px, 800);
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  ctx.lineJoin = "round";
  ctx.lineWidth = 5;
  ctx.strokeStyle = SINK_BAR_BACK;
  const ty = y + h / 2 + goal.px * 0.355; // half the height of its digits
  ctx.strokeText(String(bar.secs), x + w / 2, ty);
  ctx.fillStyle = "#ffffff";
  ctx.fillText(String(bar.secs), x + w / 2, ty);
  ctx.restore();
}

/** How to win, in one line above the arena; the same for everyone, whenever the countdown bar is not there. */
function drawGoal(ctx: CanvasRenderingContext2D, goal: HudLayout["goal"]): void {
  ctx.font = font(fitPx(ctx, GOAL_TEXT, goal.px, goal.w), 800);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#f4f5f7";
  ctx.fillText(GOAL_TEXT, goal.x + goal.w / 2, goal.y + goal.h / 2);
}

/** Whose badge spectators see: the leader's, else the living player's with the biggest pot. On a tie it stays where it is. */
function badgeForSpectators(players: readonly Entity[]): Entity | undefined {
  const lead = players.find((p) => dataOf(p).lead === true);
  const pot = (p: Entity) => (dataOf(p).dead === true ? 0 : num(dataOf(p).pend, 0));
  let top: Entity | undefined;
  if (!lead) for (const p of players) {
    const more = pot(p) - (top ? pot(top) : 0);
    if (more > 0 || (more === 0 && top && (p.id === potHolder || (top.id !== potHolder && p.id < top.id)))) top = p;
  }
  potHolder = top?.id ?? null;
  return lead ?? top;
}

/**
 * The KO chain badge: a player's banked knockouts of the round in a ring, and whose they are.
 * The local player's, from 0 on and as a ghost too; spectators see the leader's,
 * and before anyone leads that of whoever carries the biggest pot.
 * While knockouts wait in the player's pot it beats, a gold ring runs down to the moment they are banked, and the label
 * says how many there are.
 */
function drawChainBadge(ctx: CanvasRenderingContext2D, box: Box, p: Entity, mine: boolean, name: string, time: number): void {
  const d = dataOf(p);
  const count = String(num(d.ko, 0)), pend = num(d.pend, 0), lead = d.lead === true;
  const r = config.chainBadgePx / 2;
  const cx = box.x + box.h / 2, cy = box.y + box.h / 2;
  ctx.save();
  ctx.globalAlpha = 1;
  ctx.setLineDash([]);
  panel(ctx, box.x, box.y, box.w, box.h, 0.82);

  const ring = (color: string, radius: number, width: number, share = 1) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, Math.PI * 1.5 - share * Math.PI * 2, Math.PI * 1.5);
    ctx.stroke();
  };
  ctx.save();
  let rim = 4;
  if (pend > 0) {
    // At its peak it fills the panel's height, or is POT_PULSE times its usual size where there is more room.
    const peak = Math.min(POT_PULSE, box.h / 2 / r);
    const scale = (peak / POT_PULSE) * (1 + (POT_PULSE - 1) * potBeat(time));
    ctx.translate(cx, cy);
    ctx.scale(scale, scale);
    ctx.translate(-cx, -cy);
  }
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = "#0b0e14";
  ctx.fill();
  if (pend > 0) {
    // As on a ghost's ring, the gap opens at the top and grows clockwise. The leader keeps a whole red ring around it.
    const gold = lead ? 3 : 4, red = lead ? 2.5 : 0;
    rim = gold + red;
    if (lead) ring(LEADER_COLOR, r - red / 2, red);
    ring(POT_TRACK, r - red - gold / 2, gold);
    ring(STREAK_COLOR, r - red - gold / 2, gold, clamp(num(d.pendIn, 0) / config.bankTicks, 0, 1));
  } else ring(lead ? LEADER_COLOR : "#ffffff", r - rim / 2, rim);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = font(fitPx(ctx, count, 21, 2 * (r - rim) - 3), 700);
  ctx.fillStyle = "#ffffff";
  ctx.fillText(count, cx, cy + 1);
  ctx.restore();

  const x = cx + r + 8, room = box.x + box.w - 8 - x;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.font = font(13, 600);
  const fits = (s: string) => ctx.measureText(s).width <= room;
  const own = "Your KO chain", short = "KO chain", stake = `+${pend} pending`;
  const color = pend > 0 ? STREAK_COLOR : HUD.dim;
  // With a pot, a name that would be cut leaves out the word instead: the gold number still says it.
  const of = pend > 0 ? (fits(`${name} ${stake}`) ? ` ${stake}` : ` +${pend}`) : ` ${short}`;
  // Too narrow for the whole label, or for a letter of the name: without whose it is.
  if (mine || !fits(`${name.slice(0, 1)}…${of}`)) {
    ctx.fillStyle = color;
    ctx.fillText(pend > 0 ? (fits(stake) ? stake : `+${pend}`) : mine && fits(own) ? own : short, x, cy);
  } else {
    const whose = fitText(ctx, name, room - ctx.measureText(of).width);
    ctx.fillStyle = playerColor(p.id);
    ctx.fillText(whose, x, cy);
    const w = ctx.measureText(whose).width;
    ctx.fillStyle = color;
    ctx.fillText(of, x + w, cy);
  }
  ctx.restore();
}

export function drawOverlay(ctx: CanvasRenderingContext2D, fx: Fx): void {
  const W = fx.camera.viewW;
  const H = fx.camera.viewH;
  const rd = dataOf(latest["round"]);
  const players = Object.values(latest).filter((e) => e.kind === "player");
  const name = (id: string) => fx.names?.[id] ?? "player";
  const score = (e: Entity) => num(dataOf(e).score, 0);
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
  ctx.globalAlpha = 1;
  if (sparks.size) {
    const origin = fx.camera.worldToScreen(0, 0);
    ctx.save();
    ctx.translate(origin.x, origin.y);
    ctx.scale(fx.camera.zoom, fx.camera.zoom);
    drawSparks(ctx, null, fx);
    ctx.restore();
  }
  drawKnocks(ctx, fx);
  drawShatters(ctx, fx);
  drawSwapArcs(ctx, fx);
  ctx.globalAlpha = 1;
  for (const m of streakMarks) {
    const s = fx.camera.worldToScreen(m.x, m.y);
    drawStreakPips(ctx, s.x, s.y, m.n, fx.camera.zoom * m.size);
  }
  streakMarks.length = 0;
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
  drawChevrons(ctx, fx);
  drawBumps(ctx, fx);
  drawBars(ctx, fx);
  drawSpills(ctx, fx);
  drawRefunds(ctx, fx);
  barSpots.clear();
  const layout = hudLayout(W, H);
  drawEventText(ctx, fx, layout.arena);
  ctx.globalAlpha = 1;
  const sink = sinkBar(rd, sinceTick(fx.time));
  if (sink) drawSinkBar(ctx, layout.goal, sink);
  else drawGoal(ctx, layout.goal);

  // Timer and scoreboard: beside or above the arena, never on it.
  const wide = layout.mode === "column";
  const py = layout.timer.y;
  const play = rd.phase !== "results";
  const secs = secsOf(num(rd.ticksLeft, 0));
  const timer = play ? `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}` : "RESULTS";
  const myRank = me ? ranked.findIndex((p) => p.id === me.id) + 1 : 0;
  const status = statusLine(rd, me && dataOf(me), latest[REACTOR_ID] !== undefined);
  ctx.font = "600 13px Geist, system-ui, sans-serif"; // hudTimer's, whose panel grows with this line
  const room = layout.timer.w - 28;
  // The seconds stand at the end, so a narrow phone gets shorter words instead of a cut line.
  const line = fitText(ctx, status.short && ctx.measureText(status.text).width > room ? status.short : status.text, room);
  // The results show more of the ranking where the column has the room (the vote chip of the overlay sits at the bottom left).
  const fits = Math.floor((H - 50 - layout.board.y - 10) / 24);
  const boardRows = wide && !play ? Math.max(layout.board.rows, Math.min(8, fits)) : layout.board.rows;
  // The local player always sees their own row: when they are further down it takes the last place.
  const top = ranked.slice(0, boardRows);
  const meBelow = me !== undefined && myRank > top.length;
  if (me && meBelow) top[top.length - 1] = me;
  const hasBoard = top.length > 0;
  const timerX = wide || hasBoard ? layout.timer.x + layout.timer.w / 2 : W / 2;
  hudTimer(ctx, timerX, py, timer, line, {
    urgent: play && secs <= 10, subColor: status.color, accent: status.urgent ? status.color : undefined,
  });

  if (hasBoard) {
    const { x: bx, y: by, w: bw } = layout.board;
    hudBoard(ctx, bx, by, bw, "", top.map((p, i) => ({
      name: meBelow && p === me ? `${myRank}. ${name(p.id)}` : name(p.id), value: String(score(p)), color: playerColor(p.id), me: p.id === fx.me, dim: dataOf(p).dead === true, leader: i === 0 && score(p) > 0,
      // Only the leader (the bounty target) wears a ring, red as in the arena.
      icon: dataOf(p).lead === true ? (g, x, y, r) => drawLeaderDot(g, x, y, r, playerColor(p.id)) : undefined,
    })), !wide);
  }

  const chained = me ?? badgeForSpectators(players);
  if (play && chained) drawChainBadge(ctx, layout.chain, chained, chained === me, name(chained.id), fx.time);
  ctx.restore();
}

export const assets = { scene, drawBackground, drawEntity, drawOverlay, onSnapshot, spectateTarget, nameStyle } satisfies GameAssets<Entity>;
