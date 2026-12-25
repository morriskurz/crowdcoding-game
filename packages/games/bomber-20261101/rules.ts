// Agent-editable rules. Pure functions only. See guard script for banned APIs.
// Game: multiplayer grid bomber. Walk the grid, drop a bomb (action), blow up bricks and rivals.
// A dropped bomb lies on the tile where it was placed and blasts exactly 3 s later (a Heavy bomb later, see below),
// whenever in the round and whoever dropped it, unless its owner or another blast sets it off before that: a cross that stops at pillars and breaks the first brick it meets. No
// player moves it; only a conveyor tile carries it a cell on, and only a hot potato can be shoved (see below). It blocks everybody like a wall; only a player standing on it when it drops, or when a conveyor tile slides it under them, can walk off, and not back on.
// Heavy bomb: whoever keeps the button held after a drop and stands still on that bomb for 1 s makes it heavy: 2 cells more
// reach, and it blasts 5 s after that moment instead. Letting go, any movement input, a shove or a knockout ends the
// charge until a new press drops a bomb, and the bomb stays a normal one on its own fuse. In all else a heavy bomb counts
// as the normal bomb it was. Bots charge some of theirs, where they can get out of the longer reach.
// Remote trigger: while their bomb lies on the field, a living player's fresh press blows it on the next tick, Heavy or not,
// from anywhere but the bomb's own cell (there a press does nothing), unless it shoves a rival (see Shoulder shove) or the hot potato. The price: the recharge after it takes 1 s longer.
// Bots do it with many of their bombs, after 1 s at the earliest: when it hits a rival and they are out of the fire themselves.
// Bombs caught in a blast go off in the same tick (chain reaction); every knockout in one is
// credited to the player whose bomb started it and adds 1 to their pot, however many bombs took part. The exceptions:
// whoever was shoved by a rival's shoulder up to 1 s before is that rival's knockout (see Shoulder shove), and a hot potato
// somebody shoved, with all it sets off, counts for the last player who shoved it. A chain that counts for nobody takes no
// bomb's credit away: what it sets off goes off for its own owner.
// Knocked-out players wait 3 s as ghosts, then respawn with 2 s of protection. A round lasts 180 s, then 5 s of results and a fresh arena.
// A speed pickup appears on a timer on a random free cell: 30% faster for 6 s.
// One bomb slot: everybody has exactly one bomb, in hand or lying on the field. When it blasts, whoever set it off, the slot
// is empty and recharges: 4 s later they can drop the next one (5 s after a remote trigger), sooner with time saved from
// knockouts (see Knockout streak); with all of it saved the slot stays full. Their own knockout neither refills the slot nor stops
// the recharge, which runs on while they are a ghost. A bomb lost without a blast (sunk, fallen in, or under a warp tile that
// has to appear there) leaves the slot full.
// Crates: every crate (brick) a player breaks takes 2 s off their running recharge, the one its own blast starts included.
// Like knockouts, crates count for whoever started the chain reaction, ghosts too. A full slot gains nothing from them.
// Walking: while the slot recharges, every tile the player really walks takes about 1/4 s off it at once (4 tiles: exactly
// 1 s), at most 10 s per recharge.
// Pushing against a wall, being shoved, warping and drifting as a ghost do not count, and nothing is saved up while the slot is full.
// The island shrinks: its edge collapses in one go. 60 s into the round the outermost ring of land (with the border wall)
// sinks into the sea, the next two follow 4 s apart, and the 7 x 5 core stays for the rest of the round. A falling ring
// drowns everyone on it, protected or not: a knockout for the last rival who hit them this round, however long ago, and
// for nobody without one. A hit is a blast that knocks them out or breaks their shield, a shockwave that moves them, or a
// shoulder shove. A shove counts for the shover, the others for whoever the blast is credited to; nobody hits themselves,
// and a rival who has left the game gets nothing.
// For the last 3 s before a ring falls it is a warning. From the first warning until the
// last ring is gone, players and speed pickups are placed on the core, and further out only while it has no free floor.
// Bots set off for the core some seconds before that, and bomb their way in where bricks are in it.
// Shockwave: a blast arm that reaches its full range over open floor shoves a player standing just beyond its tip
// one cell further away. Shoved into the sea they drown: a knockout for whoever the blast is credited to
// (or for a rival whose shoulder shoved them up to 1 s before).
// Shoulder shove: a living player's fresh press shoves the rival right in front of them, on the next cell the way they walk
// or face or on their own cell, the nearest one, 2 cells straight ahead. That press does nothing else: no drop, no trigger,
// no charge. Walls, pillars, bricks and bombs stop the push, craters do not; it ends in the first cell that burns, and in
// the sea, where the rival drowns: a knockout for the shover. For 1 s any blast that hits the shoved player, their own
// included, counts for the shover instead of its owner; a crater that opens under them still counts for nobody. Then the
// shover has to wait 5 s, as a ghost too. During that, and with nobody there who can be shoved, a press is an ordinary one, or shoves the hot potato:
// ghosts, players in transit or under protection, those already in a burning blast and those with no room behind them cannot be.
// Bots shove a rival into fire, into a cell that burns within that 1 s or into the cross of their own bomb, which they then
// blow at once, within a second, unless the rival's spilled bomb would reach them. For the sea they look only every 16 s, and without any
// such gain they do it now and then. They need a way off their own cell for it, turn away from a rival to press for their
// bomb, and rather do not stop where a rival could shove them into the sea.
// Pot: a knockout, however scored, first waits in the scorer's pot. Once they have been alive for 8 s after their latest
// knockout the whole pot is banked: each knockout in it adds 1 to their KO chain and 1 point. The clock stands still while
// they are a ghost, and every new knockout restarts it. Knocked out before that, they lose the pot: half of it (rounded up)
// goes into the pot of the rival who did it, on top of the 1 for the knockout; without a rival all of it is lost.
// When a round ends, the living bank their pots at once and ghosts lose theirs.
// KO chain: a player's banked knockouts of the round. It only grows; a new round starts it at 0.
// Leader: the player with the longest KO chain (at least 1; a tie never steals the lead); pots do not count. Whoever
// knocks the leader out gets 5 points at once, every time, besides the knockout in their pot. The leader keeps chain and
// lead, also as a ghost, until someone has more. Nothing else changes a score.
// Revenge bomb: a ghost drifts over everything and may drop one bomb on a free floor cell (a fresh press). It burns
// only its own cell, and its knockouts go to the rival who knocked the ghost out. It sets bombs off, but
// they go off for their own owners. It makes no shockwave, and it neither uses the ghost's bomb slot nor starts a recharge.
// Bots do it too: their ghosts chase the nearest rival and drop the bomb as soon as one is on or next to their cell.
// Knockout streak: a credited knockout pays the scorer 5 s of recharge, or 8 s when knockouts already wait in their pot or
// it is not their first of the tick. It shortens the running recharge; what that does not need, all of it with a full
// slot, is saved for the next one, up to 4 s. Nothing else saves time, and a second bomb there never is. The saved time
// survives the scorer's own knockout and ends with the round.
// Each one also adds a cell of blast range (up to 5). The cells earned this way are lost on the scorer's own next
// knockout; range from pickups stays.
// Spilled bomb: the bomb a knocked-out player still has in hand falls onto their cell, or else onto a free cell next to it,
// and blasts 0.25 s later at full range; only its own fuse sets it off. It, and every bomb it sets off but a shoved
// hot potato, blasts for whoever scored the knockout; when nobody did, it counts for nobody. The victim's slot stays full; the drowned, and those with an empty slot, spill nothing.
// Shield: a broken brick may leave one (20%); uncollected it is gone after 10 s. A player holds at most one, and it takes
// the next blast for them, whoever's it is: no knockout, only the shield is lost. The sea drowns its carrier all the
// same. A knockout or a new round takes an unused shield away.
//
// Craters: 90 s into a round, and then every 15 s, a random floor tile cracks for 1 s and falls in: a hole for the rest of
// the round. Whoever stands on it at that moment falls, protected or shielded or not, and nobody scores; bombs and items on
// it are gone without a blast, and the fallen spill nothing. Once it is open, players can walk or be shoved into it and walk
// out again unharmed, but no bomb, item or spawn lands in one, and whoever is knocked out in there spills nothing. It gives
// no cover: blasts pass over it and burn whoever is inside. A tile that would cut the island in two is never picked, nor
// are the reactor's cell, the warp tiles and tiles with a bomb on them; with no tile left, that crater is skipped and the next one comes
// 15 s later.
// Sealing: a player who stays in one crater for 1 s seals it. For 10 s it is a pillar that stops walkers, shoves, bombs and
// blasts like a wall and cannot be broken; then it is a crater again, which can be sealed again. Everybody in it is
// put on a free tile next to it (floor or crater); while there is none, the seal waits. Leaving the crater or a knockout
// starts the 1 s anew. The one player who sealed it gets 5 s off a running recharge; a full slot gains nothing.
// Bots with a running recharge go and seal a crater close by; otherwise they keep out of craters.
//
// Warp tiles: a linked pair on the floor, one point-symmetric to the other. A living player whose middle comes onto one
// vanishes and comes out on its twin 5 ticks later. In between they are off the field: no input counts, they collect
// nothing, and neither blasts, shockwaves nor the sea reach them, while recharge, pot and boost run on. Coming out they are
// safe from blasts for 9 ticks, and they cannot warp again for 23 ticks, nor before they have left the tile once. Blasts pass
// over the tiles as over floor, but no bomb, item, crater or spawn lands on one: a press there drops nothing, and a spilled
// bomb falls next to it. The pair starts in the columns 3 and 11. With the first warning of the collapse it moves to the
// core, where it stays, onto tiles without a bomb or item; if there are none until the first ring falls, those are lost.
// Whoever stands where a tile appears has to step off it first.
// Bots flee over a tile when that is the shortest or only way out of the fire, bomb where one is their way out, and take one now
// and then on their walks; they look first whether they can get off its twin safely. Out of a dead end behind one they always do.
//
// Conveyor tiles: 6 floor tiles with an arrow, on other cells with other arrows every round; 2 of them lie on the core, the
// others go down with their ring. Whoever's middle is on one is carried along the arrow to the middle of the next cell, in
// 0.5 s, protected or not. That adds to walking: along the arrow it is about twice as fast, and against it nobody gets
// ahead without a speed boost. Walking off sideways is not disturbed. Walls, pillars, bricks, bombs and the sea stop the ride at the
// middle of the tile, craters do not. Being carried shortens no recharge, walking against the arrow only by the way really
// made, and nobody turns by it. The tile and the cell its arrow points to start without a brick, and no crater opens in
// either; no spawn or speed pickup lands on the tile, but bombs do. From the cell an arrow points to, 4 more can be reached at the
// start: bricks that shut it in make way.
// A bomb on a conveyor tile, whatever its type, rides just as fast to the middle of the next cell and stays there. Its cell, the one it
// blocks, blasts from and is set off on, changes when its middle crosses over; fuse, reach and owner stay the same. It waits
// at the middle of the tile while the next cell is no place for a bomb (a wall, pillar, brick, crater, warp tile or water, the tile about
// to fall in, the swap token's cell or another bomb's), and turns back to it when that happens on the way. Players do not stop
// it: it slides under them. Whoever was on the tile with it rides along; whoever comes after it is held at the middle of the tile
// while it lies ahead. Into a fire it slides, and goes off there on the next tick. The ride ends the charge of a Heavy bomb.
// Bots walk over them as over any floor, but never against the arrow, and never stop on one. They step onto one only with a safe way on,
// and off sideways when it carries into danger. With a brick or rival in reach of the cell it carries to, they like to drop their bomb on it
// in passing, if they get out of the crosses of both cells; for the charge of a Heavy bomb there is no time there.
//
// Longer blasts: 110 s into a round, and again every 20 s, every normal bomb reaches a cell further, the hot potato too. Bombs already
// lying grow along; revenge and spilled bombs do not, and the reactor grows on its own clock. Fuses stay the same.
//
// Reactor: a neutral bomb on the centre cell, with open floor left and right of it. It has no running fuse; its range
// grows by a cell every 12 s (2 up to 6). A blast sets it off as part of the chain reaction, so its
// knockouts and shockwaves belong to the player that blast counts for. A revenge bomb does not, nor a blast that counts for
// nobody (a hot potato nobody shoved): it only stops there. A new one appears 25 s later.
// While the swap token is due or lies on its cell there is none; the next one comes 25 s after the token was taken.
// Bots set it off on rivals standing in its cross, and only when they can get out of that cross first.
//
// Hot potato: a second neutral bomb, which players shove around. The first one appears 4 s into a round and then one every 12 s,
// at most 2 at a time: one more waits. It lands on the centre cell or, while a bomb or the swap token is there, right above,
// below, left or right of it, and crushes a brick there without a drop. It blasts exactly 5 s after it appeared, shoved or not,
// as far as a normal bomb without pickups; a blast sets it off sooner. A living player's fresh press with it on the next cell
// the way they walk or face shoves it 3 cells straight ahead, less when a wall, a pillar, a brick, a bomb, a player or the sea is
// in the way. That press does nothing else, and it neither needs nor starts the wait of the shoulder shove, which comes first
// where both are possible. The potato passes over craters, the tile about to fall in, warp tiles and the swap token but never
// stops on them, and it stops in the first cell that burns, where it goes off on the next tick. With no room to move it,
// the press is an ordinary one. Of two players who press at once the nearest shoves it. Its blast counts for the last player who
// shoved it, whatever set it off; for them it takes nobody's bomb slot and starts no recharge. One nobody has shoved counts for
// whoever's blast set it off, or else for nobody.
// A bot beside one shoves it, a second after it appeared at the earliest (sooner when another bomb is about to set it off), unless that leaves the bot no way out of the fire: rather at a rival,
// else out of its own way. About one bot in three walks up to a potato close by for that while there is time; nobody chases one they shoved last.
//
// Swap token: once per round, 30 s in, it appears on the centre cell; a standing reactor gives way without a blast, any
// other bomb there is waited for. The first player on the cell trades places with the leader and is safe from blasts for 1 s;
// the leader gets no protection. It stays until then: the leader cannot take it, and nobody can while there is no leader or
// the leader is a ghost or in transit. Only the places change: bombs, recharge, pots, chain, lead and points stay with
// their owners. Blasts do not touch it, and nobody spawns on it. Bots fetch it like a speed pickup while they could use it.
//
// The arena lives in the round entity as a tile string (cols x rows, row-major):
// '#' wall / pillar, '.' floor, '~' water, 'o' crater, 'P' sealed crater, any other char a block from BLOCK_TYPES.
import { bodies, despawn, get, random, randomInt, spawn, type Entity, type GameRules, type Input, type World } from "@tcg/shared";
import { config } from "./config.js";

// --- extensible lists --------------------------------------------------------------------------------

export interface BlockType {
  name: string;
  char: string; // its char in the tile string (never '#', '.', '~', 'o' or 'P')
  weight: number; // relative share among generated blocks
  breakable: boolean;
}

export interface PlayerData {
  ko: number; // knockouts banked this round, shown as the KO chain: never lost before the next round; decides the lead
  score: number; // points this round (decides the winner): 1 per banked knockout, plus the leader bounty
  pend: number; // the pot: pending knockouts, not in ko and score yet; lost on this player's own knockout
  pendIn: number; // ticks alive left until the pot is banked (0 = nothing pending)
  gain: number; // knockouts credited during the current tick, inherited ones included, on their way into the pot; always 0 between ticks
  kos: number; // how many knockouts those are, without inherited pots: each pays a refund of recharge time and a cell of range; always 0 between ticks
  deaths: number; // times knocked out this round
  dead: boolean; // ghost waiting to respawn
  respawn: number; // ticks until respawn while dead
  protect: number; // ticks of protection left after a (re)spawn, a warp or an absorbed blast (blasts do not hurt)
  range: number; // blast arm length in cells
  koRange: number; // cells of range earned by knockouts since this player's last own knockout (0 = none)
  bombs: number; // the bomb slot: 1 = full (the bomb is in hand or lies on the field), 0 = empty and recharging; never more
  extraIn: number; // ticks until the empty slot is full again (0 = not recharging); starts at extraBombTicks, or TRIGGER_COST_TICKS above it after a remote trigger, less what was saved
  saved: number; // ticks saved from knockouts for the next recharge, up to koSaveMaxTicks; always 0 while one runs
  walked: number; // px walked towards the next tile that shortens the recharge, below one cell (0 = slot full, or walking has cut all it can)
  walkCut: number; // ticks walking has taken off the current recharge, up to walkCutMaxTicks (0 while the slot is full)
  steps: number; // whole tiles walked and paid for during the current recharge (0 while the slot is full)
  bomb: string; // bomb type name (BOMB_TYPES)
  held: boolean; // action held last tick (dropping a bomb, blowing it and shoving a rival or a hot potato all need a fresh press)
  charge: number; // ticks the button has been held for a Heavy bomb, the tick of the drop included (0 = not charging)
  killer: string; // who was credited with this player's last knockout: the blast's owner or the shover, on a falling ring the rival in hitBy ("" = nobody / self)
  hitBy: string; // id of the last rival credited with a hit on this player this round: a blast that knocked them out or broke their shield, a shockwave or a shoulder shove ("" = nobody yet)
  home: number; // cell index of the last (re)spawn
  born: number; // tick of the last (re)spawn
  lead: boolean; // has the most banked knockouts of the round (at most one player); kept through an own knockout
  bountySeq: number; // increments each time this player collects the leader bounty (client popup trigger)
  boost: number; // ticks of speed boost left (0 = none)
  shield: boolean; // holds a shield: the next blast takes it instead of knocking the player out
  shieldSeq: number; // increments each time a shield absorbs a blast (client effect trigger)
  drowned: boolean; // the last knockout was the sea (sinking ring or shove) or a crater opening under them, not a blast (cleared on respawn)
  shoved: number; // ticks left of the push effect after a shockwave, a rival's shoulder or a sealed crater moved this player (0 = none)
  shoveCd: number; // ticks until this player may shove a rival again (0 = ready); runs down as a ghost and in transit too
  shovedBy: string; // id of the rival whose shoulder shoved this player, for as long as shovedIn runs, which outlasts `shoved` ("" = none)
  shovedIn: number; // ticks left in which a blast that hits this player counts for shovedBy (0 = none)
  seal: number; // ticks spent in the crater this player is in, up to sealTicks, where it is sealed (0 = in none)
  warp: number; // ticks left in transit between the warp tiles, off the field (0 = not in transit); x/y stay on the tile they stepped on
  warpCd: number; // ticks until this player may warp again, counted from coming out (0 = may)
  warpedAt: number; // tick they last came out of a warp tile (0 = never): bots rest from warping for a while then
  onWarp: boolean; // has not left the warp tile they came out on, or that appeared under them: it does not take them
  revenge: number; // ticks left in which this ghost may place its revenge bomb (0 = none or used)
  revengeSeq: number; // increments each time this player places a revenge bomb (client popup trigger)
  fx: number; // facing, for the client's eyes: unit grid direction of the last movement input (exactly one of fx, fy is not 0)
  fy: number;
}

export interface PickupType {
  name: string;
  weight: number;
  apply(d: PlayerData): void;
}

export interface BombType {
  name: string;
  weight: number;
  fuse: number; // ticks
  rangeBonus: number; // extra cells on top of the owner's range
}

// Day one: plain bricks, one pickup, one bomb. Add entries here; the arena and drops pick from them.
export const BLOCK_TYPES: BlockType[] = [{ name: "brick", char: "b", weight: 1, breakable: true }];

export const PICKUP_TYPES: PickupType[] = [
  { name: "blast+1", weight: 1, apply: (d) => { d.range = Math.min(config.maxBlastRange, d.range + 1); } },
];

/** Appears on the round timer (RoundData.speedIn). Not in PICKUP_TYPES, so bricks never drop it. */
export const SPEED_PICKUP = "speed";

/** Dropped by bricks with its own chance (shieldChance). Not in PICKUP_TYPES: it expires, and a carrier leaves it lying. */
export const SHIELD_PICKUP = "shield";

/** Appears once per round on the centre cell. Not in PICKUP_TYPES: bricks never drop it, and only tickSwap takes it. */
export const SWAP_PICKUP = "swap";
/** Entity id of the swap token: there is only one per round. */
export const SWAP_ID = "swap";

export const BOMB_TYPES: BombType[] = [{ name: "normal", weight: 1, fuse: config.fuseTicks, rangeBonus: 0 }];

/** A normal bomb its owner charged. Not in BOMB_TYPES: it is always dropped as a normal one first. */
export const HEAVY_BOMB = "heavy";

/** Dropped by a ghost. Not in BOMB_TYPES, so no living player ever holds it. */
export const REVENGE_BOMB = "revenge";

/** Falls from a knocked-out player who still had their bomb in hand. Not in BOMB_TYPES, so no player ever places one. */
export const SPILL_BOMB = "spill";

/** The neutral bomb on the centre cell. Not in BOMB_TYPES, so no player ever holds it. */
export const REACTOR_BOMB = "reactor";
/** Entity id of the reactor: at most one stands at a time. */
export const REACTOR_ID = "reactor";

/** The neutral bomb players shove around. Not in BOMB_TYPES, so no player ever holds it; its owner is always "". */
export const POTATO_BOMB = "potato";

// --- entity data ---------------------------------------------------------------------------------------

export interface BombData {
  owner: string; // whose slot it is from ("" = nobody's: the reactor and hot potatoes)
  rootOwner: string; // who its blast counts for: the owner of the bomb that started the chain reaction it goes off in, for a hot potato the last player who shoved it ("" = nobody: a reactor or potato no player has set off or shoved, or a bomb spilled in a blast that counts for nobody)
  fuse: number; // ticks left
  fuseMax: number;
  range: number;
  type: string;
  cx: number; // the cell it lies on, always the one x and y are in: what it blocks, blasts from and is set off on. x and y are off its middle only on a conveyor ride
  cy: number;
  rode?: number; // cell index of the conveyor tile that brought it to its cell: whoever was on that tile with it may follow
  grow?: number; // reactor only: ticks until its range next grows (0 = at its maximum)
  remote?: boolean; // its owner pressed to blow it: it goes off next tick, and their recharge starts TRIGGER_COST_TICKS longer
  shoves?: number; // hot potato only: increments each time a player shoves it (client effect trigger)
}

export interface BlastData {
  owner: string; // the bomb's root owner: credited with knockouts ("" = nobody)
  ticksLeft: number;
  cx: number;
  cy: number;
  up: number; // arm lengths in cells
  down: number;
  left: number;
  right: number;
  revenge?: boolean; // from a revenge bomb: burns its own cell only and passes its owner on to no bomb
  spill?: string; // from a spilled bomb: id of the knocked-out player who dropped it (for the client; burns as any other)
  remote?: string; // from a bomb blown by remote trigger: id of its owner, who pressed (for the client; `owner` still gets the credit)
}

export interface PickupData {
  type: string;
  cx: number;
  cy: number;
  ttl?: number; // shields only: ticks until it disappears
}

/** A conveyor tile: its cell and the way it carries players and bombs. */
export interface Belt {
  i: number; // cell index
  dx: number; // unit grid direction of the arrow (exactly one of dx, dy is not 0)
  dy: number;
}

export interface RoundData {
  phase: "play" | "results";
  ticksLeft: number;
  round: number;
  winner: string; // highest score at the end of the last round ("" = nobody scored)
  cols: number;
  rows: number;
  tiles: string;
  speedIn: number; // ticks until the next speed pickup appears
  sunk: number; // rings of land sunk so far this round
  sinkIn: number; // ticks until the next ring sinks: from SINK_START at the start of a round, then sinkStepTicks per ring (0 once sinkMaxRings have sunk)
  level: number; // steps of longer blasts so far: normal bombs reach level * blastGrowCells further (0 = none yet, or outside play)
  nextIn: number; // ticks until the next step (0 = none left this round, or outside play)
  reactorIn: number; // ticks until a new reactor appears (0 while one stands or the swap token lies there, or outside play)
  swapIn: number; // ticks until the swap token appears, held at 1 while a bomb lies on its cell (0 = it has appeared this round, or outside play)
  swapped: { by: string; leader: string; x: number; y: number } | null; // this round's swap: who took the token, the leader, and the spot in px where the leader stood and the taker landed; the leader landed on the centre cell (null = none yet)
  potatoIn: number; // ticks until the next hot potato appears, held at 1 while potatoMax lie there or no place is free (0 = outside play)
  craterIn: number; // ticks until the next crater opens (0 = none left this round, or outside play)
  crater: number; // cell index of the tile about to fall in, marked for the last craterWarnTicks (-1 = none)
  pillars: Array<{ i: number; left: number }>; // sealed craters: cell index and ticks until each is an open crater again
  warps: number[]; // the linked warp tiles: cell indices of the pair, [] = none. Their tiles stay "." in `tiles`
  belts: Belt[]; // the conveyor tiles that have not sunk. Their tiles stay "." in `tiles`, too
}

export const ROUND_ID = "round";
/** Ticks PlayerData.shoved starts at when a shockwave, a rival's shoulder or a sealed crater moves a player. */
export const SHOVE_TICKS = 6;
/** Tile char of sunk land: nobody walks or spawns there, and blasts stop at it like at a wall. */
export const WATER = "~";
/** Tile char of an open crater: players walk through it and blasts pass over it, but nobody spawns there and nothing lands on it. */
export const CRATER = "o";
/** Tile char of a sealed crater: like '#' it stops walkers, shoves, bombs and blasts and cannot be broken. After sealedTicks it is a CRATER again. */
export const PILLAR = "P";
/** Ticks a remote trigger adds to the recharge after it (1 s). */
export const TRIGGER_COST_TICKS = config.triggerCostTicks;
const COLS = config.cols;
const ROWS = config.rows;
const C = config.cell;
/** The reactor's cell: the middle of the arena, which never sinks. */
export const REACTOR_CX = Math.floor(COLS / 2);
export const REACTOR_CY = Math.floor(ROWS / 2);
/** The reactor's fuse stays at this value: long enough that nothing takes it for a bomb about to go off. */
const REACTOR_FUSE = 1_000_000;
/** Where a hot potato appears, best first: the middle, then above and below it, where the corridors leave room to shove it sideways. */
const POTATO_CELLS: ReadonlyArray<readonly [number, number]> = [
  [REACTOR_CX, REACTOR_CY], [REACTOR_CX, REACTOR_CY - 1], [REACTOR_CX, REACTOR_CY + 1], [REACTOR_CX - 1, REACTOR_CY], [REACTOR_CX + 1, REACTOR_CY],
];
export const ARENA = { w: COLS * C, h: ROWS * C };
/** The pairs of warp tiles on the core, which never sinks: point-symmetric, as the pair a round starts with. */
const CORE_WARPS: ReadonlyArray<readonly [number, number]> = [
  [REACTOR_CX - 2, REACTOR_CY - 1], [REACTOR_CX - 2, REACTOR_CY + 1],
];
const DIRS: ReadonlyArray<readonly [number, number, "up" | "down" | "left" | "right"]> = [
  [0, -1, "up"], [0, 1, "down"], [-1, 0, "left"], [1, 0, "right"],
];

// --- grid helpers --------------------------------------------------------------------------------------

export const cellOf = (v: number) => Math.floor(v / C);
export const centre = (c: number) => c * C + C / 2;
export const idx = (cx: number, cy: number) => cy * COLS + cx;
const cellUnder = (p: Entity<PlayerData>) => idx(cellOf(p.x), cellOf(p.y));
const inside = (cx: number, cy: number) => cx >= 0 && cy >= 0 && cx < COLS && cy < ROWS;

export function tileAt(r: RoundData, cx: number, cy: number): string {
  return inside(cx, cy) ? r.tiles[idx(cx, cy)] : "#";
}

export function blockOf(ch: string): BlockType | undefined {
  return BLOCK_TYPES.find((b) => b.char === ch);
}

/** Floor, craters and blocks; false for walls, pillars, sealed craters and water, which stop a blast. */
const burnable = (ch: string) => ch !== "#" && ch !== WATER && ch !== PILLAR;

/** Floor and craters: players can walk there, and nothing stands there that a blast would hit or stop at. */
const flat = (ch: string) => ch === "." || ch === CRATER;

/** The other warp tile of the pair cell i belongs to; -1 when there is no warp tile on i. */
export function warpTwin(r: RoundData, i: number): number {
  const k = r.warps.indexOf(i);
  return k < 0 ? -1 : r.warps[1 - k];
}

/** The conveyor tile on cell i, if there is one. */
export function beltAt(r: RoundData, i: number): Belt | undefined {
  return r.belts.find((b) => b.i === i);
}

/** The cell a conveyor tile carries to. */
export const beltExit = (b: Belt): number => b.i + b.dx + b.dy * COLS;

/** Floor that bombs may land on: warp tiles are none. Craters, spawns and speed pickups keep off conveyor tiles as well. */
const landable = (r: RoundData, cx: number, cy: number) => tileAt(r, cx, cy) === "." && !r.warps.includes(idx(cx, cy));

/** Rings count inward from the border wall (ring 0). */
export function ringOf(cx: number, cy: number): number {
  return Math.min(cx, cy, COLS - 1 - cx, ROWS - 1 - cy);
}

/** The ring that sinks within sinkWarnTicks, or -1 when none is about to. */
export function warnedRing(r: RoundData): number {
  return r.sunk < config.sinkMaxRings && r.sinkIn > 0 && r.sinkIn <= config.sinkWarnTicks ? r.sunk + 1 : -1;
}

const ringAt = (i: number) => ringOf(i % COLS, Math.floor(i / COLS));

/** The collapse of the edge is running, or its first ring falls within `lead` ticks. */
const collapsing = (r: RoundData, lead: number) => r.sunk < config.sinkMaxRings && (r.sunk > 0 || r.sinkIn <= lead);

/** Ticks until cell i sinks: 0 = it has, Infinity = never. */
function fallsIn(r: RoundData, i: number): number {
  const ring = Math.max(1, ringAt(i)); // the border falls with ring 1
  if (ring <= r.sunk) return 0;
  return ring > config.sinkMaxRings ? Infinity : r.sinkIn + (ring - r.sunk - 1) * config.sinkStepTicks;
}

function setTile(r: RoundData, i: number, ch: string): void {
  r.tiles = r.tiles.slice(0, i) + ch + r.tiles.slice(i + 1);
}

function pickWeighted<T extends { weight: number }>(w: World, list: readonly T[]): T {
  let total = 0;
  for (const t of list) total += t.weight;
  let roll = random(w) * total;
  for (const t of list) {
    roll -= t.weight;
    if (roll < 0) return t;
  }
  return list[list.length - 1];
}

const isWall = (cx: number, cy: number) =>
  cx === 0 || cy === 0 || cx === COLS - 1 || cy === ROWS - 1 || (cx % 2 === 0 && cy % 2 === 0);

/** The reactor's cell and its left and right neighbours: always open floor, so its side arms get out. */
const reactorPlaza = (cx: number, cy: number) => cy === REACTOR_CY && Math.abs(cx - REACTOR_CX) <= 1;

/** The four corners stay free so the arena always has open ground. */
const spawnZone = (cx: number, cy: number) => (cx <= 2 || cx >= COLS - 3) && (cy <= 2 || cy >= ROWS - 3);

/** A fresh arena from the world's seeded RNG: border walls, pillars on even cells, random blocks, the reactor's plaza. */
export function buildTiles(w: World): string {
  let out = "";
  for (let cy = 0; cy < ROWS; cy++) {
    for (let cx = 0; cx < COLS; cx++) {
      if (reactorPlaza(cx, cy)) out += ".";
      else if (isWall(cx, cy)) out += "#";
      else if (spawnZone(cx, cy)) out += ".";
      else out += random(w) < config.brickChance ? pickWeighted(w, BLOCK_TYPES).char : ".";
    }
  }
  return out;
}

function bombMap(w: World): Map<number, Entity<BombData>> {
  const m = new Map<number, Entity<BombData>>();
  for (const b of bodies<BombData>(w, "bomb")) m.set(idx(b.data.cx, b.data.cy), b);
  return m;
}

export function blastCovers(b: BlastData, cx: number, cy: number): boolean {
  if (cy === b.cy && cx >= b.cx - b.left && cx <= b.cx + b.right) return true;
  return cx === b.cx && cy >= b.cy - b.up && cy <= b.cy + b.down;
}

/** A blast burning on this cell, rather one that counts for somebody. */
function blastAt(w: World, cx: number, cy: number): Entity<BlastData> | undefined {
  const all = bodies<BlastData>(w, "blast").filter((b) => blastCovers(b.data, cx, cy));
  return all.find((b) => b.data.owner !== "") ?? all[0];
}

/** Cells a bomb at (cx, cy) with this range would hit, as the grid stands now. */
export function crossCells(r: RoundData, cx: number, cy: number, range: number): number[] {
  const out = [idx(cx, cy)];
  for (const [dx, dy] of DIRS) {
    for (let k = 1; k <= range; k++) {
      const x = cx + dx * k, y = cy + dy * k;
      const t = tileAt(r, x, y);
      if (!burnable(t)) break;
      out.push(idx(x, y));
      if (!flat(t)) break;
    }
  }
  return out;
}

/**
 * Ticks until each cell burns, sinks or falls in, as things stand now (0 = burning, Infinity = safe). A bomb in reach of an
 * earlier one goes off along with it; that is the only way the reactor does, and only by a blast that counts for somebody,
 * while a spilled bomb waits for its own fuse. A bomb on a conveyor tile counts on both cells, its own and the one it is
 * carried to, if it can be there by then.
 * `without`: id of a bomb to leave out. `fires`: gets, per cell, the tick every single blast there starts at (below 0: burning).
 */
function burnTimes(w: World, r: RoundData, without = "", fires?: number[][]): Float64Array {
  const times = new Float64Array(COLS * ROWS).fill(Infinity);
  const credited = new Float64Array(COLS * ROWS).fill(Infinity); // the same for blasts that count for somebody only
  for (const b of bodies<BlastData>(w, "blast")) for (const i of blastCells(b.data)) {
    times[i] = 0;
    if (b.data.owner) credited[i] = 0;
    fires?.[i].push(b.data.ticksLeft - config.blastTicks);
  }
  const left = bodies<BombData>(w, "bomb").filter((b) => b.id !== without).map((e) => ({ b: e.data, i: idx(e.data.cx, e.data.cy), ride: rideOf(w, r, e) }));
  type Lying = (typeof left)[number];
  const gone = new Map<number, number>(); // cells of the bombs dealt with, and when those go off
  /** The first tick whose blasts find it on the cell it is carried to (Infinity = never). */
  const there = ({ ride }: Lying) => (!ride || left.some((o) => o.i === ride.to) ? Infinity : (gone.get(ride.to) ?? 0) + ride.ticks + 1);
  const due = (o: Lying) => {
    if (o.b.type === SPILL_BOMB) return o.b.fuse;
    if (o.b.type === REACTOR_BOMB) return credited[o.i];
    return Math.min(o.b.fuse, times[o.i], o.ride ? Math.max(times[o.ride.to], there(o)) : Infinity);
  };
  while (left.length) {
    let k = 0;
    for (let i = 1; i < left.length; i++) if (due(left[i]) < due(left[k])) k = i;
    const o = left[k], { b, ride } = o;
    const at = due(o);
    if (at === Infinity) break; // only an untouched reactor is left
    left.splice(k, 1);
    gone.set(o.i, at);
    const from = [o.i];
    if (ride && there(o) <= b.fuse) from.push(ride.to);
    for (const c of from) {
      // It may ride out of the fire that would set it off here, or miss the one over there: then it burns down after all.
      const ticks = ride && at < b.fuse ? [at, b.fuse] : [at];
      if (c !== o.i && at < there(o)) ticks.shift(); // it is not there yet
      const counts = b.rootOwner !== "" || from.some((i) => credited[i] <= at); // by itself, or for whoever sets it off
      for (const i of crossCells(r, c % COLS, Math.floor(c / COLS), b.range)) {
        times[i] = Math.min(times[i], ticks[0]);
        if (counts) credited[i] = Math.min(credited[i], ticks[0]);
        fires?.[i].push(...ticks);
      }
    }
  }
  const ring = warnedRing(r); // last: the sea takes bombs without setting them off
  if (ring >= 0) for (let i = 0; i < times.length; i++) if (ringOf(i % COLS, Math.floor(i / COLS)) === ring) times[i] = Math.min(times[i], r.sinkIn);
  if (r.crater >= 0) times[r.crater] = Math.min(times[r.crater], r.craterIn);
  return times;
}

const dangerOf = (times: Float64Array): Set<number> => {
  const out = new Set<number>();
  times.forEach((t, i) => { if (t < Infinity) out.add(i); });
  return out;
};

/** Every cell that burns now, will burn when a live bomb goes off, or is about to sink or fall in. */
export const dangerCells = (w: World, r: RoundData): Set<number> => dangerOf(burnTimes(w, r));

/** Cells a blast burns. */
export function blastCells(d: BlastData): number[] {
  const out: number[] = [];
  for (let k = -d.left; k <= d.right; k++) out.push(idx(d.cx + k, d.cy));
  for (let k = -d.up; k <= d.down; k++) if (k !== 0) out.push(idx(d.cx, d.cy + k));
  return out;
}

// --- longer blasts ---------------------------------------------------------------------------------------

const ROUND_TICKS = config.roundSeconds * config.tickHz;
const GROW_START = config.blastGrowStartSeconds * config.tickHz;
const GROW_EVERY = config.blastGrowEverySeconds * config.tickHz;
const SINK_START = config.sinkStartSeconds * config.tickHz;
const CRATER_START = config.craterStartSeconds * config.tickHz;

/** Longer blasts after this many ticks of play: the one source of RoundData.level and nextIn. */
export function blastGrowthAt(elapsedTicks: number): { level: number; nextIn: number } {
  const level = elapsedTicks < GROW_START ? 0 : 1 + Math.floor((elapsedTicks - GROW_START) / GROW_EVERY);
  const next = GROW_START + level * GROW_EVERY; // tick of the next step
  return { level, nextIn: next < ROUND_TICKS ? next - elapsedTicks : 0 };
}

/** Updates the round's level; when it rises, the normal bombs on the field reach further too. */
function tickBlastGrowth(w: World, r: RoundData): void {
  const { level, nextIn } = blastGrowthAt(ROUND_TICKS - r.ticksLeft);
  if (level > r.level) {
    for (const { data: b } of bodies<BombData>(w, "bomb")) {
      if (b.type === REVENGE_BOMB || b.type === REACTOR_BOMB || b.type === SPILL_BOMB) continue;
      b.range += (level - r.level) * config.blastGrowCells;
    }
  }
  r.level = level;
  r.nextIn = nextIn;
}

// --- reactor ---------------------------------------------------------------------------------------------

function spawnReactor(w: World): void {
  spawn<BombData>(w, {
    id: REACTOR_ID,
    kind: "bomb",
    x: centre(REACTOR_CX),
    y: centre(REACTOR_CY),
    r: C * 0.38,
    data: { owner: "", rootOwner: "", fuse: REACTOR_FUSE, fuseMax: REACTOR_FUSE, range: config.reactorRange, type: REACTOR_BOMB, cx: REACTOR_CX, cy: REACTOR_CY, grow: config.reactorGrowTicks },
  });
}

/** The cell the swap token lies on, or -1. */
const tokenCell = (w: World) => (get<PickupData>(w, SWAP_ID)?.kind === "pickup" ? idx(REACTOR_CX, REACTOR_CY) : -1);

/** Counts down to the swap token and puts it on the centre cell in place of the reactor; any other bomb there holds it back. True while it is due or lies there: no reactor appears. */
function tickSwapToken(w: World, r: RoundData): boolean {
  if (r.swapIn > 1) {
    r.swapIn--;
    return false;
  }
  if (r.swapIn !== 1) return get(w, SWAP_ID)?.kind === "pickup";
  const b = bombMap(w).get(idx(REACTOR_CX, REACTOR_CY));
  if (b && b.data.type !== REACTOR_BOMB) return true;
  if (b) despawn(w, b.id);
  r.swapIn = 0;
  r.reactorIn = 0;
  spawn<PickupData>(w, { id: SWAP_ID, kind: "pickup", x: centre(REACTOR_CX), y: centre(REACTOR_CY), r: C * 0.3, data: { type: SWAP_PICKUP, cx: REACTOR_CX, cy: REACTOR_CY } });
  return true;
}

/** Grows the standing reactor, or counts down to a new one; a bomb on the centre cell holds it back at 1, the swap token keeps it away. */
function tickReactor(w: World, r: RoundData): void {
  if (tickSwapToken(w, r)) return;
  const b = get<BombData>(w, REACTOR_ID)?.data;
  if (b) {
    if (!b.grow || --b.grow > 0) return;
    b.range++;
    b.grow = b.range < config.reactorMaxRange ? config.reactorGrowTicks : 0;
    return;
  }
  if (r.reactorIn > 1) r.reactorIn--;
  else if (!bombMap(w).has(idx(REACTOR_CX, REACTOR_CY))) {
    r.reactorIn = 0;
    spawnReactor(w);
  }
}

// --- hot potato: appearing -------------------------------------------------------------------------------

/**
 * Counts down to the next hot potato and puts it on the first free one of POTATO_CELLS. Call it after tickReactor, so the
 * reactor and the swap token have the first pick of the centre cell, and before explodeBombs.
 */
function tickPotato(w: World, r: RoundData): void {
  if (r.potatoIn > 1) {
    r.potatoIn--;
    return;
  }
  const bombs = bombMap(w);
  if ([...bombs.values()].filter((b) => b.data.type === POTATO_BOMB).length >= config.potatoMax) return;
  const times = burnTimes(w, r);
  const token = tokenCell(w);
  const spot = POTATO_CELLS.find(([cx, cy]) => {
    const i = idx(cx, cy);
    const floor = landable(r, cx, cy) || blockOf(r.tiles[i])?.breakable;
    return floor && !bombs.has(i) && i !== token && i !== r.crater && times[i] > 1; // 1: what goes off in this very tick
  });
  if (!spot) return;
  const [cx, cy] = spot;
  setTile(r, idx(cx, cy), "."); // a brick is crushed, and drops nothing
  spawn<BombData>(w, {
    kind: "bomb",
    x: centre(cx),
    y: centre(cy),
    r: C * 0.38,
    // + 1: explodeBombs takes the first tick off in this same tick
    data: { owner: "", rootOwner: "", fuse: config.potatoFuseTicks + 1, fuseMax: config.potatoFuseTicks, range: config.blastRange + r.level * config.blastGrowCells, type: POTATO_BOMB, cx, cy },
  });
  r.potatoIn = config.potatoEveryTicks;
}

// --- round -----------------------------------------------------------------------------------------------

function round(w: World): Entity<RoundData> {
  let r = get<RoundData>(w, ROUND_ID);
  if (!r) {
    r = spawn<RoundData>(w, {
      id: ROUND_ID,
      kind: "round",
      x: ARENA.w / 2,
      y: ARENA.h / 2,
      r: 1,
      data: { phase: "play", ticksLeft: ROUND_TICKS, round: 1, winner: "", cols: COLS, rows: ROWS, tiles: buildTiles(w), speedIn: config.speedPickupFirstTicks, sunk: 0, sinkIn: SINK_START, ...blastGrowthAt(0), reactorIn: 0, potatoIn: config.potatoFirstTicks, craterIn: nextCrater(0, CRATER_START), crater: -1, pillars: [], warps: [], belts: [], swapIn: config.swapTokenTicks, swapped: null },
    });
    startWarps(w, r.data);
    startBelts(w, r.data);
    spawnReactor(w);
  }
  return r;
}

/**
 * Floor cells without a block, bomb, warp or conveyor tile or the swap token that are not about to fall in. ok: any of them; good: also safe from blasts, with room to move;
 * best: also nobody there.
 */
function freeCells(w: World, r: RoundData): { best: number[]; good: number[]; ok: number[] } {
  const bombs = bombMap(w);
  const danger = dangerCells(w, r);
  const token = tokenCell(w); // open to walk on, but no place to be put on
  const floor = (x: number, y: number) => landable(r, x, y) && !beltAt(r, idx(x, y)) && !bombs.has(idx(x, y)) && idx(x, y) !== r.crater;
  const taken = new Set<number>();
  for (const p of bodies<PlayerData>(w, "player")) if (!p.data.dead) taken.add(idx(cellOf(p.x), cellOf(p.y)));
  const best: number[] = [];
  const good: number[] = [];
  const ok: number[] = [];
  for (let cy = 1; cy < ROWS - 1; cy++) {
    for (let cx = 1; cx < COLS - 1; cx++) {
      if (!floor(cx, cy)) continue;
      const i = idx(cx, cy);
      if (i === token) continue;
      ok.push(i);
      if (danger.has(i)) continue;
      let open = 0;
      for (const [dx, dy] of DIRS) if (floor(cx + dx, cy + dy)) open++;
      if (open < 1) continue;
      good.push(i);
      if (!taken.has(i)) best.push(i);
    }
  }
  return { best, good, ok };
}

/**
 * While the edge collapses (from its first warning on): only those of the cells that fall last, which is the core as long as
 * one of them lies there. At any other time all of them.
 */
function lasting(r: RoundData, cells: number[]): number[] {
  if (!collapsing(r, config.sinkWarnTicks)) return cells;
  const last = cells.reduce((t, i) => Math.max(t, fallsIn(r, i)), 0);
  return cells.filter((i) => fallsIn(r, i) === last);
}

/** A random free floor cell: no block, bomb, warp or conveyor tile, blast or pending danger, with room to move. During the collapse land that stays comes before all of that. */
export function freeCell(w: World, r: RoundData): [number, number] {
  const free = freeCells(w, r);
  const ok = lasting(r, free.ok);
  const kept = new Set(ok);
  const best = free.best.filter((i) => kept.has(i)), good = free.good.filter((i) => kept.has(i));
  const list = best.length ? best : good.length ? good : ok;
  if (!list.length) return [Math.floor(COLS / 2), Math.floor(ROWS / 2)]; // no free floor left: the middle never sinks or falls in
  const i = list[randomInt(w, list.length)];
  return [i % COLS, Math.floor(i / COLS)];
}

/** Counts down to the next speed pickup and puts it on a safe free cell without another pickup. */
function tickSpeedPickup(w: World, r: RoundData): void {
  if (--r.speedIn > 0) return;
  r.speedIn = config.speedPickupEveryTicks;
  const pickups = bodies<PickupData>(w, "pickup");
  if (pickups.filter((k) => k.data.type === SPEED_PICKUP).length >= config.speedPickupMax) return;
  const used = new Set(pickups.map((k) => idx(k.data.cx, k.data.cy)));
  const { best, good } = freeCells(w, r);
  const next = collapsing(r, config.sinkWarnTicks) ? r.sunk + 1 : -1; // no bait on the ring that falls next
  const cells = lasting(r, good.filter((i) => !used.has(i) && ringAt(i) !== next));
  const empty = cells.filter((i) => best.includes(i));
  const list = empty.length ? empty : cells;
  if (!list.length) return; // the whole floor is taken or about to burn or sink: skip this one
  const i = list[randomInt(w, list.length)];
  const cx = i % COLS, cy = Math.floor(i / COLS);
  spawn<PickupData>(w, { kind: "pickup", x: centre(cx), y: centre(cy), r: C * 0.3, data: { type: SPEED_PICKUP, cx, cy } });
}

// --- placing players and rounds --------------------------------------------------------------------------

function placePlayer(w: World, r: RoundData, p: Entity<PlayerData>): void {
  const [cx, cy] = freeCell(w, r);
  p.x = centre(cx);
  p.y = centre(cy);
  p.vx = 0;
  p.vy = 0;
  if (p.data.dead) p.data.held = false; // a button held through the respawn drops a bomb on the next tick (unless theirs is still out: see step)
  p.data.charge = 0;
  p.data.seal = 0;
  clearShover(p.data);
  clearWarp(p.data);
  p.data.dead = false;
  p.data.drowned = false;
  p.data.respawn = 0;
  p.data.revenge = 0;
  p.data.protect = config.protectTicks;
  p.data.home = idx(cx, cy);
  p.data.born = w.tick;
}

function clearKind(w: World, kind: string): void {
  for (const e of bodies(w, kind)) despawn(w, e.id);
}

function startRound(w: World, r: Entity<RoundData>): void {
  clearKind(w, "bomb");
  clearKind(w, "blast");
  clearKind(w, "pickup");
  r.data.tiles = buildTiles(w);
  startWarps(w, r.data);
  startBelts(w, r.data);
  r.data.phase = "play";
  r.data.ticksLeft = ROUND_TICKS;
  r.data.winner = "";
  r.data.speedIn = config.speedPickupFirstTicks;
  r.data.sunk = 0;
  r.data.sinkIn = SINK_START;
  r.data.level = 0; // the bombs are gone: nothing to adjust
  tickBlastGrowth(w, r.data);
  r.data.craterIn = nextCrater(0, CRATER_START);
  r.data.crater = -1;
  r.data.pillars = [];
  r.data.reactorIn = 0;
  r.data.potatoIn = config.potatoFirstTicks;
  r.data.swapIn = config.swapTokenTicks;
  r.data.swapped = null;
  spawnReactor(w);
  r.data.round++;
  for (const p of bodies<PlayerData>(w, "player")) {
    const d = p.data;
    d.ko = 0;
    d.score = 0;
    d.pend = 0;
    d.pendIn = 0;
    d.gain = 0;
    d.kos = 0;
    d.saved = 0;
    d.deaths = 0;
    d.range = config.blastRange;
    d.koRange = 0;
    fillSlot(d);
    d.bomb = BOMB_TYPES[0].name;
    d.killer = "";
    d.hitBy = "";
    d.lead = false;
    d.boost = 0;
    d.shield = false;
    d.shoveCd = 0;
    d.fx = 0;
    d.fy = 1;
    placePlayer(w, r.data, p);
  }
}

function endRound(w: World, r: Entity<RoundData>): void {
  clearKind(w, "bomb");
  clearKind(w, "blast");
  for (const { data: d } of bodies<PlayerData>(w, "player")) {
    if (!d.dead) bankPot(d);
    d.pend = 0; // a ghost's pot is lost
    d.pendIn = 0;
  }
  tickLeader(w); // the pots just banked may change the lead
  let best: Entity<PlayerData> | null = null;
  for (const p of bodies<PlayerData>(w, "player")) if (p.data.score > 0 && (!best || p.data.score > best.data.score)) best = p;
  r.data.winner = best ? best.id : "";
  r.data.phase = "results";
  r.data.ticksLeft = config.resultsSeconds * config.tickHz;
  r.data.level = 0;
  r.data.nextIn = 0;
  r.data.craterIn = 0;
  r.data.crater = -1;
  r.data.reactorIn = 0; // cleared with the bombs; the next one comes with the new round
  r.data.potatoIn = 0;
  r.data.swapIn = 0;
  for (const p of bodies<PlayerData>(w, "player")) { p.vx = 0; p.vy = 0; p.data.shoved = 0; p.data.charge = 0; p.data.seal = 0; clearShover(p.data); clearWarp(p.data); }
}

// --- movement --------------------------------------------------------------------------------------------

/** Px per tick this player moves right now. */
const speedOf = (d: PlayerData) => (d.boost > 0 ? config.moveSpeed * config.speedBoostFactor : config.moveSpeed);

/** Moves along one axis by up to `budget` px; returns px moved. Perpendicular misalignment is fixed first. */
function slide(r: RoundData, bombs: Map<number, Entity<BombData>>, p: Entity<PlayerData>, horizontal: boolean, s: number, budget: number): number {
  const cx = cellOf(p.x), cy = cellOf(p.y);
  const tx = horizontal ? cx + s : cx;
  const ty = horizontal ? cy : cy + s;
  const ahead = bombs.get(idx(tx, ty));
  // A bomb closes a cell, but not to a player on their way there who was on the conveyor tile with it when it rode off: whoever came later is not past the middle.
  const along = ahead?.data.rode === idx(cx, cy) && (horizontal ? p.x - centre(cx) : p.y - centre(cy)) * s > 0;
  const open = flat(tileAt(r, tx, ty)) && (!ahead || along);
  let used = 0;
  // Corner assist: line up with the row / column first, but only toward an open cell.
  const perp = horizontal ? p.y - centre(cy) : p.x - centre(cx);
  if (perp !== 0) {
    if (!open) return 0;
    const step = Math.min(Math.abs(perp), budget);
    if (horizontal) p.y -= Math.sign(perp) * step;
    else p.x -= Math.sign(perp) * step;
    used = step;
    if (Math.abs(perp) > step) return used;
  }
  const left = budget - used;
  if (left <= 0) return used;
  const pos = horizontal ? p.x : p.y;
  const mid = horizontal ? centre(cx) : centre(cy);
  let next = pos + s * left;
  // A closed cell ahead: stop at the middle of this one (never pushed back).
  if (!open) next = s > 0 ? Math.max(pos, Math.min(next, mid)) : Math.min(pos, Math.max(next, mid));
  if (horizontal) p.x = next;
  else p.y = next;
  return used + Math.abs(next - pos);
}

/** The direction a movement input asks for, per axis -1, 0 or 1 (0 inside the stick's dead zone). */
function stick(inp: Input | undefined): [number, number] {
  const axis = (v: number) => (Math.abs(v) > config.stickDeadZone ? Math.sign(v) : 0);
  return [axis(inp?.dx ?? 0), axis(inp?.dy ?? 0)];
}

/** Whether a movement input (its raw axes and its stick()) goes left or right first, rather than up or down. */
const sideways = (dx: number, dy: number, sx: number, sy: number) => sx !== 0 && (sy === 0 || Math.abs(dx) >= Math.abs(dy));

/** Moves a living player by their input and turns them that way. */
function movePlayer(r: RoundData, bombs: Map<number, Entity<BombData>>, p: Entity<PlayerData>, inp: Input | undefined): void {
  const x0 = p.x, y0 = p.y;
  const dx = inp?.dx ?? 0, dy = inp?.dy ?? 0;
  const [sx, sy] = stick(inp);
  if (sx || sy) {
    const speed = speedOf(p.data);
    const horizontalFirst = sideways(dx, dy, sx, sy);
    const moved = horizontalFirst ? slide(r, bombs, p, true, sx, speed) : slide(r, bombs, p, false, sy, speed);
    let faceX = horizontalFirst;
    // Pushing diagonally into a wall: take the other axis (turning corners feels natural).
    if (moved === 0 && sx && sy) {
      const other = horizontalFirst ? slide(r, bombs, p, false, sy, speed) : slide(r, bombs, p, true, sx, speed);
      if (other > 0) faceX = !horizontalFirst;
    }
    // Also when nothing moved: pushing against a wall turns the player toward it.
    p.data.fx = faceX ? sx : 0;
    p.data.fy = faceX ? 0 : sy;
  }
  p.vx = p.x - x0;
  p.vy = p.y - y0;
}

/** A ghost drifts over walls, bricks, bombs, craters (sealed ones too) and water; only the arena's edge stops it. */
function moveGhost(p: Entity<PlayerData>, inp: Input | undefined): void {
  const x0 = p.x, y0 = p.y;
  const [sx, sy] = stick(inp);
  const clamp = (v: number, size: number) => Math.min(size - config.playerR, Math.max(config.playerR, v));
  p.x = clamp(x0 + sx * config.ghostSpeed, ARENA.w);
  p.y = clamp(y0 + sy * config.ghostSpeed, ARENA.h);
  p.vx = p.x - x0;
  p.vy = p.y - y0;
}

/** Bombs on the field out of the owner's slot: revenge and spilled bombs are not. */
const slotBombs = (w: World, owner: string): Entity<BombData>[] =>
  bodies<BombData>(w, "bomb").filter((b) => b.data.owner === owner && b.data.type !== REVENGE_BOMB && b.data.type !== SPILL_BOMB);

const liveBombs = (w: World, owner: string): number => slotBombs(w, owner).length;

/** The type of this player's bomb. */
const bombTypeOf = (d: PlayerData) => BOMB_TYPES.find((t) => t.name === d.bomb) ?? BOMB_TYPES[0];

/** Range of a bomb leaving this player now. The late-round bonus may exceed maxBlastRange on purpose, and never touches the player's own range. */
const bombRange = (r: RoundData, d: PlayerData) => d.range + bombTypeOf(d).rangeBonus + r.level * config.blastGrowCells;

/** Drops a bomb on the player's cell; false when none lands: they are in a crater or on a warp tile, one lies there already, or theirs is out or recharging. */
function dropBomb(w: World, r: RoundData, bombs: Map<number, Entity<BombData>>, p: Entity<PlayerData>): boolean {
  const cx = cellOf(p.x), cy = cellOf(p.y);
  const i = idx(cx, cy);
  if (!landable(r, cx, cy) || bombs.has(i) || liveBombs(w, p.id) >= p.data.bombs) return false;
  const type = bombTypeOf(p.data);
  const b = spawn<BombData>(w, {
    kind: "bomb",
    x: centre(cx),
    y: centre(cy),
    r: C * 0.38,
    data: { owner: p.id, rootOwner: p.id, fuse: type.fuse, fuseMax: type.fuse, range: bombRange(r, p.data), type: type.name, cx, cy },
  });
  bombs.set(i, b);
  return true;
}

/** Remote trigger: the player's own bomb goes off next tick. Not while they stand on it, and free (no mark) when it would go off then anyway. */
function triggerBomb(b: BombData, p: Entity<PlayerData>): void {
  if (b.fuse <= 1 || cellUnder(p) === idx(b.cx, b.cy)) return;
  b.fuse = 1;
  b.remote = true;
}

/** One more tick of a running charge; at heavyChargeTicks the bomb under the player becomes heavy. `holds`: button held, no movement input. */
function tickCharge(bombs: Map<number, Entity<BombData>>, p: Entity<PlayerData>, holds: boolean): void {
  const b = bombs.get(idx(cellOf(p.x), cellOf(p.y)))?.data; // somebody else's may lie there, too: a ghost's, a hot potato or one that slid under them
  if (!holds || !b || b.owner !== p.id) {
    p.data.charge = 0; // for good: the button is still down or already up, so only a new press starts another
    return;
  }
  if (++p.data.charge < config.heavyChargeTicks) return;
  p.data.charge = 0;
  b.type = HEAVY_BOMB;
  b.range += config.heavyRangeBonus;
  b.fuse = b.fuseMax = config.heavyFuseTicks;
}

/** Places a ghost's one revenge bomb; on a closed cell nothing happens and the ghost keeps it. */
function dropRevengeBomb(w: World, r: RoundData, bombs: Map<number, Entity<BombData>>, p: Entity<PlayerData>): void {
  const cx = cellOf(p.x), cy = cellOf(p.y);
  const i = idx(cx, cy);
  if (p.data.revenge <= 0 || bombs.has(i) || !landable(r, cx, cy)) return;
  const b = spawn<BombData>(w, {
    kind: "bomb",
    x: centre(cx),
    y: centre(cy),
    r: C * 0.38,
    data: { owner: p.id, rootOwner: p.data.killer || p.id, fuse: config.revengeFuseTicks, fuseMax: config.revengeFuseTicks, range: config.revengeRange, type: REVENGE_BOMB, cx, cy },
  });
  bombs.set(i, b);
  p.data.revenge = 0;
  p.data.revengeSeq++;
}

/**
 * Spills the bomb a player being knocked out still has in hand: onto their own cell, or else the first free one next to
 * it. Without open floor to fall on it is lost, and so it is when they are knocked out inside a crater. Call it before the
 * knockout takes the range earned by knockouts away.
 */
function spillBomb(w: World, r: RoundData, p: Entity<PlayerData>, killer: string): void {
  const px = cellOf(p.x), py = cellOf(p.y);
  const here = tileAt(r, px, py);
  if (liveBombs(w, p.id) >= p.data.bombs || here === WATER || here === CRATER) return; // none in hand, or gone: with the drowned and the fallen, or down the crater its owner burned in
  const bombs = bombMap(w);
  for (const [dx, dy] of [[0, 0], ...DIRS]) {
    const cx = px + dx, cy = py + dy;
    if (!landable(r, cx, cy) || bombs.has(idx(cx, cy))) continue;
    spawn<BombData>(w, {
      kind: "bomb",
      x: centre(cx),
      y: centre(cy),
      r: C * 0.38,
      data: { owner: p.id, rootOwner: killer, fuse: config.spillFuseTicks, fuseMax: config.spillFuseTicks, range: bombRange(r, p.data), type: SPILL_BOMB, cx, cy },
    });
    return;
  }
}

// --- explosions ----------------------------------------------------------------------------------------

/**
 * The bomb of this player went off: their slot is empty and starts to recharge, `extra` ticks longer than usual. Saved
 * ticks come off at once, and when they cover all of it the slot stays full. Ghosts too: a bomb may outlive its owner.
 */
function startRecharge(w: World, owner: string, extra: number): void {
  const p = get<PlayerData>(w, owner);
  if (!p || p.kind !== "player") return;
  const d = p.data;
  const wait = config.extraBombTicks + extra;
  const used = Math.min(d.saved, wait);
  d.saved -= used;
  fillSlot(d); // no walking progress from before
  if (used === wait) return;
  d.bombs = 0;
  d.extraIn = wait - used;
}

/** Ends the recharge, whatever filled the slot: one bomb, and no walking progress left over for the next recharge. */
function fillSlot(d: PlayerData): void {
  d.bombs = config.bombsPerPlayer;
  d.extraIn = 0;
  d.walked = 0;
  d.walkCut = 0;
  d.steps = 0;
}

/** Takes `ticks` off a running recharge and fills the slot at 0. A full slot gains nothing: never a second bomb. */
function cutRecharge(d: PlayerData, ticks: number): void {
  if (d.extraIn <= 0) return;
  d.extraIn = Math.max(0, d.extraIn - ticks);
  if (d.extraIn === 0) fillSlot(d);
}

/**
 * Pays for the knockouts credited this tick (`kos`). Call it while `pend` is still the pot from before this tick, and empty if
 * its owner was knocked out in this tick. What a running recharge does not need is saved for the next one.
 */
function refundKnockouts(d: PlayerData): void {
  const first = d.pend > 0 ? config.koChainRefundTicks : config.koRefundTicks;
  const ticks = first + (d.kos - 1) * config.koChainRefundTicks;
  const rest = Math.max(0, ticks - d.extraIn);
  cutRecharge(d, ticks);
  d.saved = Math.min(config.koSaveMaxTicks, d.saved + rest);
  d.kos = 0;
}

/** `n` blocks broken in one tick shorten the running recharge of the player credited with them. */
function creditCrates(w: World, owner: string, n: number): void {
  const p = get<PlayerData>(w, owner);
  if (p?.kind === "player") cutRecharge(p.data, n * config.crateCutTicks);
}

/** Counts `px` a living player walked this tick. Every whole tile shortens a running recharge at once.
 *  The sum is what counts: walkCutTicks per walkCutTiles tiles, rounded down to whole ticks, up to walkCutMaxTicks. */
function creditWalk(d: PlayerData, px: number): void {
  if (d.extraIn <= 0 || d.walkCut >= config.walkCutMaxTicks) return;
  d.walked += px;
  if (d.walked < C - 1e-6) return; // the margin: sums of fractional steps may fall a hair short
  d.walked = Math.max(0, d.walked - C);
  d.steps++;
  const total = Math.min(Math.floor((d.steps * config.walkCutTicks) / config.walkCutTiles), config.walkCutMaxTicks);
  const cut = Math.min(total - d.walkCut, d.extraIn);
  d.walkCut += cut;
  d.extraIn -= cut;
  if (d.walkCut >= config.walkCutMaxTicks) d.walked = 0;
  if (d.extraIn === 0) fillSlot(d);
}

/** Counts down the recharge of every player, ghosts included, and fills the slot at 0. */
function tickRecharge(w: World): void {
  for (const p of bodies<PlayerData>(w, "player")) {
    const d = p.data;
    if (d.extraIn > 0 && --d.extraIn === 0) fillSlot(d);
  }
}

/** Counts down the pickups that expire (shields) and removes those at 0. */
function agePickups(w: World): void {
  for (const k of bodies<PickupData>(w, "pickup")) if (k.data.ttl !== undefined && --k.data.ttl <= 0) despawn(w, k.id);
}

/** Turns a block into floor. One roll decides its drop: a shield, a pickup from PICKUP_TYPES, or nothing. */
function breakBlock(w: World, r: RoundData, cx: number, cy: number): void {
  setTile(r, idx(cx, cy), ".");
  const drop = (data: PickupData) => spawn<PickupData>(w, { kind: "pickup", x: centre(cx), y: centre(cy), r: C * 0.3, data });
  const roll = random(w);
  if (roll < config.shieldChance) drop({ type: SHIELD_PICKUP, cx, cy, ttl: config.shieldTicks });
  else if (PICKUP_TYPES.length && roll < config.shieldChance + config.pickupChance) drop({ type: pickWeighted(w, PICKUP_TYPES).name, cx, cy });
}

/** Counts the whole pot: chain and points. */
function bankPot(d: PlayerData): void {
  d.ko += d.pend;
  d.score += d.pend;
  d.pend = 0;
  d.pendIn = 0;
}

/**
 * Moves the knockouts credited this tick into their scorers' pots, pays the refunds and the blast range for them and runs the clocks of the living. Call it after every
 * knockout of the tick: whoever is knocked out in the tick their clock would run out has lost the pot already, and a
 * knockout scored in that tick restarts the clock.
 */
function settlePots(w: World): void {
  for (const { data: d } of bodies<PlayerData>(w, "player")) {
    // Knockout streak. Also for a ghost, whose bomb outlived them or who went down in this same tick: it starts their next streak.
    const cells = Math.max(0, Math.min(d.kos, config.koRangeMax - d.range));
    d.range += cells;
    d.koRange += cells;
    if (d.kos > 0) refundKnockouts(d); // before the pot grows: it looks at the pot from before this tick
    if (d.gain > 0) {
      d.pend += d.gain;
      d.gain = 0;
      d.pendIn = config.bankTicks;
    } else if (!d.dead && d.pend > 0 && --d.pendIn <= 0) bankPot(d);
  }
}

/** Hands the lead to the player with the most banked knockouts (at least 1). The holder keeps it on a tie; otherwise the first with the max gets it. */
function tickLeader(w: World): void {
  const all = bodies<PlayerData>(w, "player");
  let max = 0;
  for (const p of all) if (p.data.ko > max) max = p.data.ko;
  const leader = max < 1 ? undefined : all.find((p) => p.data.lead && p.data.ko === max) ?? all.find((p) => p.data.ko === max);
  for (const p of all) p.data.lead = p === leader;
}

/** A push of whoever is on the cell (cx, cy): of one full-range blast arm on the cell just beyond its tip, or of a rival's shoulder. */
interface Push {
  cx: number;
  cy: number;
  dx: number;
  dy: number;
  owner: string; // the bomb's root owner, or the shover: credited when the push drowns somebody
}

/** Remembers which rival hit a player last, by blast or shove; their own blasts and ownerless ones do not count. */
function noteHit(p: Entity<PlayerData>, owner: string): void {
  if (owner && owner !== p.id) p.data.hitBy = owner;
}

/** Shoves every living player hit by a shockwave, at most once per tick (the first wave that can move them). */
function shovePlayers(w: World, r: RoundData, bombs: Map<number, Entity<BombData>>, waves: Push[]): void {
  if (!waves.length) return;
  for (const p of bodies<PlayerData>(w, "player")) {
    if (p.data.dead || p.data.warp > 0) continue;
    const cx = cellOf(p.x), cy = cellOf(p.y);
    if (p.data.protect <= 0 && blastAt(w, cx, cy)) continue; // burns where they stand
    const wave = waves.find((s) => s.cx === cx && s.cy === cy && canPush(r, bombs, p, cx + s.dx, cy + s.dy));
    if (!wave) continue;
    const owner = creditOf(w, p, wave.owner);
    shove(w, r, p, wave.dx, wave.dy, pushReach(r, bombs, p, wave.dx, wave.dy, config.shoveCells), owner);
    noteHit(p, owner);
  }
}

/** Cell (x, y) takes a player who is pushed: floor or a crater without a bomb, or the sea unless they are protected. */
function canPush(r: RoundData, bombs: Map<number, Entity<BombData>>, p: Entity<PlayerData>, x: number, y: number): boolean {
  const t = tileAt(r, x, y);
  return t === WATER ? p.data.protect <= 0 : flat(t) && !bombs.has(idx(x, y));
}

/** How many cells, up to `cells`, a push along (dx, dy) takes a player: it ends before a closed cell, in the sea, and in a cell that `burns` (0 = no room). */
function pushReach(r: RoundData, bombs: Map<number, Entity<BombData>>, p: Entity<PlayerData>, dx: number, dy: number, cells: number, burns?: (i: number) => boolean): number {
  for (let k = 1; k <= cells; k++) {
    const x = cellOf(p.x) + dx * k, y = cellOf(p.y) + dy * k;
    if (!canPush(r, bombs, p, x, y)) return k - 1;
    if (tileAt(r, x, y) === WATER || burns?.(idx(x, y))) return k;
  }
  return cells;
}

/** Moves a player `cells` cells along (dx, dy), as far as pushReach says. In the sea they drown, for `owner`. */
function shove(w: World, r: RoundData, p: Entity<PlayerData>, dx: number, dy: number, cells: number, owner: string): void {
  const x = cellOf(p.x) + dx * cells, y = cellOf(p.y) + dy * cells;
  p.x = centre(x);
  p.y = centre(y);
  p.data.charge = 0;
  if (tileAt(r, x, y) === WATER) {
    knockOut(w, r, p, owner);
    p.data.drowned = true;
  } else p.data.shoved = SHOVE_TICKS;
}

// --- shoulder shove --------------------------------------------------------------------------------------

/** Forgets who shoved this player: blasts count for their owners again. */
function clearShover(d: PlayerData): void {
  d.shovedBy = "";
  d.shovedIn = 0;
}

/** Who a blast of `owner` that hits this player counts for: a rival still in the game who has just shoved them, or else its owner. */
function creditOf(w: World, p: Entity<PlayerData>, owner: string): string {
  return p.data.shovedIn > 0 && get(w, p.data.shovedBy)?.kind === "player" ? p.data.shovedBy : owner;
}

/** Counts down every player's wait for their next shove and the time blasts count for whoever shoved them. */
function tickShoulders(w: World): void {
  for (const { data: d } of bodies<PlayerData>(w, "player")) {
    if (d.shoveCd > 0) d.shoveCd--;
    if (d.shovedIn > 0 && --d.shovedIn === 0) d.shovedBy = "";
  }
}

/** The way a shove with this input goes: where the stick points, or else where the player faces. */
function shoveDir(by: Entity<PlayerData>, inp: Input): [number, number] {
  const [sx, sy] = stick(inp);
  const side = sideways(inp.dx, inp.dy, sx, sy);
  return sx || sy ? [side ? sx : 0, side ? 0 : sy] : [by.data.fx, by.data.fy];
}

interface Aim { to: Entity<PlayerData>; dx: number; dy: number; cells: number; dist: number }

/**
 * Who a player's shoulder shove with this input hits, the way it goes and how many cells it pushes them: the nearest of
 * `others` (living, not in transit) on their own cell or the next one, on a tie the lowest id. Cooldown and button are up to the
 * caller. `burns`: cells on fire at that moment; whoever burns there already is not saved from it by a shove.
 */
function shoveAim(r: RoundData, bombs: Map<number, Entity<BombData>>, by: Entity<PlayerData>, inp: Input, others: readonly Entity<PlayerData>[], burns: (i: number) => boolean): Aim | undefined {
  const [dx, dy] = shoveDir(by, inp);
  const here = cellUnder(by), ahead = idx(cellOf(by.x) + dx, cellOf(by.y) + dy);
  let aim: Aim | undefined;
  for (const to of others) {
    const cell = cellUnder(to);
    if (to.id === by.id || to.data.protect > 0 || (cell !== here && cell !== ahead) || burns(cell)) continue;
    const cells = pushReach(r, bombs, to, dx, dy, config.shoulderCells, burns);
    if (cells === 0) continue;
    const dist = Math.hypot(to.x - by.x, to.y - by.y);
    if (!aim || dist < aim.dist || (dist === aim.dist && to.id < aim.to.id)) aim = { to, dx, dy, cells, dist };
  }
  return aim;
}

/**
 * Every fresh press with a rival to shove right in front becomes a shoulder shove. All of them are picked from where the
 * players are now and only then carried out, so two players facing each other both get shoved. Of several shovers of one
 * player the nearest does it; ties go by id. A press that shoved counts as held from here on: it does nothing else.
 */
function shoulderShoves(w: World, r: RoundData, bombs: Map<number, Entity<BombData>>, inputs: Readonly<Record<string, Input>>): void {
  const there = bodies<PlayerData>(w, "player").filter((p) => !p.data.dead && p.data.warp === 0);
  const burns = (i: number) => blastAt(w, i % COLS, Math.floor(i / COLS)) !== undefined;
  const picks = new Map<string, Aim & { by: Entity<PlayerData> }>(); // by the id of whoever is shoved
  for (const by of there) {
    const inp = inputs[by.id];
    if (!inp?.action || by.data.held || by.data.shoveCd > 0) continue;
    const aim = shoveAim(r, bombs, by, inp, there, burns);
    if (!aim) continue;
    const rival = picks.get(aim.to.id);
    if (!rival || aim.dist < rival.dist || (aim.dist === rival.dist && by.id < rival.by.id)) picks.set(aim.to.id, { ...aim, by });
  }
  for (const { by, to, dx, dy, cells } of picks.values()) {
    by.data.held = true;
    by.data.shoveCd = config.shoulderCooldownTicks;
    to.data.shovedBy = by.id;
    to.data.shovedIn = config.shoulderCreditTicks;
    noteHit(to, by.id);
    shove(w, r, to, dx, dy, cells, by.id);
  }
}

// --- hot potato: shoving ---------------------------------------------------------------------------------

/**
 * How many cells a shove along (dx, dy) takes the hot potato `b`: to the furthest one within potatoShoveCells where it may
 * stop, or to the first of those that `burns` (0 = no room). `taken`: cells with a player who is in the way.
 */
function potatoReach(w: World, r: RoundData, bombs: Map<number, Entity<BombData>>, b: BombData, dx: number, dy: number, taken: Set<number>, burns = (i: number): boolean => blastAt(w, i % COLS, Math.floor(i / COLS)) !== undefined): number {
  let reach = 0;
  for (let k = 1; k <= config.potatoShoveCells; k++) {
    const x = b.cx + dx * k, y = b.cy + dy * k;
    const i = idx(x, y);
    if (!flat(tileAt(r, x, y)) || bombs.has(i) || taken.has(i)) break;
    if (!landable(r, x, y) || i === r.crater || i === tokenCell(w)) continue; // passes over
    reach = k;
    if (burns(i)) break;
  }
  return reach;
}

/**
 * Every fresh press with a hot potato on the next cell and room behind it shoves that potato, one shove per potato and tick: the
 * nearest player does it, ties go by id. Call it after shoulderShoves, whose presses are held by then. All these presses
 * count as held from here on, the ones that came second too: they do nothing else.
 */
function potatoShoves(w: World, r: RoundData, bombs: Map<number, Entity<BombData>>, inputs: Readonly<Record<string, Input>>): void {
  const potatoes = [...bombs.values()].filter((b) => b.data.type === POTATO_BOMB);
  if (!potatoes.length) return;
  const there = bodies<PlayerData>(w, "player").filter((p) => !p.data.dead && p.data.warp === 0);
  const taken = new Set(there.map(cellUnder));
  for (const b of potatoes) {
    const cell = idx(b.data.cx, b.data.cy);
    let pick: { by: Entity<PlayerData>; dx: number; dy: number; cells: number; dist: number } | undefined;
    for (const by of there) {
      const inp = inputs[by.id];
      if (!inp?.action || by.data.held) continue;
      const [dx, dy] = shoveDir(by, inp);
      if (idx(cellOf(by.x) + dx, cellOf(by.y) + dy) !== cell) continue;
      const cells = potatoReach(w, r, bombs, b.data, dx, dy, taken);
      if (cells === 0) continue;
      by.data.held = true;
      const dist = Math.hypot(b.x - by.x, b.y - by.y);
      if (!pick || dist < pick.dist || (dist === pick.dist && by.id < pick.by.id)) pick = { by, dx, dy, cells, dist };
    }
    if (!pick) continue;
    bombs.delete(cell);
    b.data.cx += pick.dx * pick.cells;
    b.data.cy += pick.dy * pick.cells;
    b.x = centre(b.data.cx);
    b.y = centre(b.data.cy);
    delete b.data.rode;
    b.data.rootOwner = pick.by.id;
    b.data.shoves = (b.data.shoves ?? 0) + 1;
    bombs.set(idx(b.data.cx, b.data.cy), b);
  }
}

// --- bombs going off -------------------------------------------------------------------------------------

/** Who a bomb counts for once a blast of `owner` ("" = nobody) sets it off. */
const setOffFor = (b: BombData, owner: string): string => (owner === "" || (b.type === POTATO_BOMB && b.rootOwner !== "") ? b.rootOwner : owner);

/**
 * Burns down fuses and sets off due bombs. A bomb inside a blast (new or still burning) goes off in the
 * same tick and inherits the root owner of the bomb that set it off; this repeats until no bomb is left to trigger.
 * Revenge bombs go off here too, but a bomb set off by a revenge blast keeps its own root owner.
 * So does one set off by a blast that counts for nobody, and a hot potato somebody shoved always does (setOffFor).
 * The reactor has no fuse to burn down and no owner to fall back on: only a blast that counts for somebody and is no revenge blast sets it off.
 * A spilled bomb is the opposite: only its own fuse sets it off.
 */
function explodeBombs(w: World, r: RoundData): void {
  const bombs = bombMap(w);
  const queue: Entity<BombData>[] = [];
  const going = new Set<string>();
  for (const b of bodies<BombData>(w, "bomb")) {
    const reactor = b.data.type === REACTOR_BOMB;
    if (!reactor) b.data.fuse--;
    if (b.data.type === SPILL_BOMB) {
      if (b.data.fuse > 0) continue; // the blast that knocked its owner out still burns here
      queue.push(b);
      going.add(b.id);
      continue;
    }
    const lit = bodies<BlastData>(w, "blast").filter((e) => blastCovers(e.data, b.data.cx, b.data.cy));
    const chain = lit.find((e) => !e.data.revenge && e.data.owner !== "");
    const burning = reactor ? chain !== undefined : lit.length > 0;
    if (chain) b.data.rootOwner = setOffFor(b.data, chain.data.owner);
    if (b.data.fuse <= 0 || burning) { queue.push(b); going.add(b.id); }
  }
  const broken = new Set<number>(); // blocks broken this tick still stop later arms
  const crates = new Map<string, number>(); // blocks broken this tick per root owner
  const waves: Push[] = [];
  for (let q = 0; q < queue.length; q++) {
    const b = queue[q];
    const revenge = b.data.type === REVENGE_BOMB;
    const arms = { up: 0, down: 0, left: 0, right: 0 };
    for (const [dx, dy, name] of DIRS) {
      const reach = b.data.range + 1;
      let k = 1;
      for (; k < reach; k++) {
        const x = b.data.cx + dx * k, y = b.data.cy + dy * k;
        const i = idx(x, y);
        const t = tileAt(r, x, y);
        if (!burnable(t)) break;
        arms[name] = k;
        if (broken.has(i)) break;
        if (!flat(t)) {
          if (blockOf(t)?.breakable !== false) {
            broken.add(i);
            breakBlock(w, r, x, y);
            crates.set(b.data.rootOwner, (crates.get(b.data.rootOwner) ?? 0) + 1);
          }
          break;
        }
        const other = bombs.get(i);
        if (other) {
          const deaf = other.data.type === SPILL_BOMB || (other.data.type === REACTOR_BOMB && b.data.rootOwner === "");
          if (!going.has(other.id) && !deaf) {
            other.data.rootOwner = setOffFor(other.data, b.data.rootOwner);
            going.add(other.id);
            queue.push(other);
          }
          break;
        }
      }
      // Never cut short: the shockwave goes one cell past the tip. A bomb without arms has none.
      if (b.data.range > 0 && k === reach) waves.push({ cx: b.data.cx + dx * k, cy: b.data.cy + dy * k, dx, dy, owner: b.data.rootOwner });
    }
    despawn(w, b.id);
    bombs.delete(idx(b.data.cx, b.data.cy));
    if (b.data.type === REACTOR_BOMB) r.reactorIn = config.reactorRespawnTicks;
    if (!revenge && b.data.type !== SPILL_BOMB) startRecharge(w, b.data.owner, b.data.remote ? TRIGGER_COST_TICKS : 0); // the bomb's own owner, also when someone else's bomb set it off
    spawn<BlastData>(w, {
      kind: "blast",
      x: centre(b.data.cx),
      y: centre(b.data.cy),
      r: C / 2,
      data: { owner: b.data.rootOwner, ticksLeft: config.blastTicks, cx: b.data.cx, cy: b.data.cy, ...arms, ...(revenge ? { revenge } : {}), ...(b.data.type === SPILL_BOMB ? { spill: b.data.owner } : {}), ...(b.data.remote ? { remote: b.data.owner } : {}) },
    });
  }
  // Only now, after every startRecharge: the crates also shorten the recharge that their own blast started.
  for (const [owner, n] of crates) creditCrates(w, owner, n);
  shovePlayers(w, r, bombs, waves);
}

function ageBlasts(w: World): void {
  for (const b of bodies<BlastData>(w, "blast")) if (--b.data.ticksLeft <= 0) despawn(w, b.id);
}

/**
 * Knocks a player out; `killer` scores, unless it is the player's own id. The credit waits in `gain` and `kos` until
 * settlePots, so `pend` is still the pot from before this tick: the order of a tick's knockouts matters neither to the pots
 * nor to the refunds, nor to the blast range, which settlePots adds too.
 */
function knockOut(w: World, r: RoundData, p: Entity<PlayerData>, killer: string): void {
  const d = p.data;
  spillBomb(w, r, p, killer); // first: the bomb keeps the range the player had
  d.dead = true;
  d.drowned = false;
  d.respawn = config.respawnTicks;
  d.revenge = config.revengeWindowTicks;
  d.protect = 0;
  d.deaths++;
  // d.held stays: a button held through the knockout must not waste the revenge bomb on the death cell.
  d.charge = 0;
  d.seal = 0;
  clearWarp(d);
  d.walked = 0; // walkCut and steps stay: they belong to the recharge, and that runs on
  d.boost = 0;
  d.shield = false; // still held when the sea took them
  d.shoved = 0;
  clearShover(d);
  d.range -= d.koRange;
  d.koRange = 0;
  const pot = d.pend;
  d.pend = 0;
  d.pendIn = 0;
  d.killer = killer === p.id ? "" : killer;
  p.vx = 0;
  p.vy = 0;
  const k = killer !== p.id ? get<PlayerData>(w, killer) : undefined;
  if (k && k.kind === "player") {
    k.data.gain += 1 + Math.ceil(pot * config.inheritShare);
    k.data.kos++;
    if (d.lead) { // as of the last tickLeader; paid at once, not into the pot
      k.data.score += config.leaderBountyPoints;
      k.data.bountySeq++;
    }
  }
}

// --- sinking rings ---------------------------------------------------------------------------------------

/** Counts down to the next sink; at 0 the outermost ring of land turns to water with everything on it. Whoever goes down is a knockout for the last rival who hit them, if still in the game. */
function tickSink(w: World, r: RoundData): void {
  if (r.sunk >= config.sinkMaxRings || --r.sinkIn > 0) return;
  const ring = ++r.sunk;
  r.sinkIn = ring < config.sinkMaxRings ? config.sinkStepTicks : 0;
  // "<=": the first sink takes the border wall (ring 0) along.
  r.tiles = [...r.tiles].map((t, i) => (ringOf(i % COLS, Math.floor(i / COLS)) <= ring ? WATER : t)).join("");
  r.belts = r.belts.filter((b) => r.tiles[b.i] === ".");
  for (const b of bodies<BombData>(w, "bomb")) if (ringOf(b.data.cx, b.data.cy) <= ring) despawn(w, b.id);
  for (const k of bodies<PickupData>(w, "pickup")) if (ringOf(k.data.cx, k.data.cy) <= ring) despawn(w, k.id);
  for (const p of bodies<PlayerData>(w, "player")) {
    if (p.data.dead || p.data.warp > 0 || ringOf(cellOf(p.x), cellOf(p.y)) > ring) continue;
    const rival = get<PlayerData>(w, p.data.hitBy);
    knockOut(w, r, p, rival?.kind === "player" ? rival.id : p.id); // p.id: nobody scores
    p.data.drowned = true;
  }
}

// --- warp tiles ------------------------------------------------------------------------------------------

/** Forgets everything about warping: a player in transit is back on the field where they stepped on the tile. */
function clearWarp(d: PlayerData): void {
  d.warp = 0;
  d.warpCd = 0;
  d.onWarp = false;
}

/** Puts a warp tile on (cx, cy) and its twin opposite the arena's centre, with floor on and beside both. */
function setWarps(r: RoundData, cx: number, cy: number): void {
  r.warps = [idx(cx, cy), idx(COLS - 1 - cx, ROWS - 1 - cy)];
  for (const i of r.warps) {
    if (r.tiles[i] !== "#") setTile(r, i, ".");
    for (const j of [i - 1, i + 1]) if (blockOf(r.tiles[j])) setTile(r, j, ".");
  }
}

/** The pair a round starts with: column 3 and its twin, in a random row without pillars. */
function startWarps(w: World, r: RoundData): void {
  setWarps(r, 3, 1 + 2 * randomInt(w, (ROWS - 1) / 2));
}

/** The warp tile this player's middle is on, or -1. */
function warpUnder(r: RoundData, p: Entity<PlayerData>): number {
  const on = (v: number) => Math.abs(v - centre(cellOf(v))) <= config.warpTilePx / 2;
  const i = cellUnder(p);
  return r.warps.includes(i) && on(p.x) && on(p.y) ? i : -1;
}

/** Takes a living player who has stepped on a warp tile off the field; true when it does. Call it after their move. */
function enterWarp(r: RoundData, p: Entity<PlayerData>): boolean {
  const d = p.data;
  if (d.warpCd > 0) d.warpCd--;
  const i = warpUnder(r, p);
  if (i < 0) d.onWarp = false;
  if (i < 0 || d.onWarp || d.warpCd > 0) return false;
  p.x = centre(i % COLS);
  p.y = centre(Math.floor(i / COLS));
  p.vx = 0;
  p.vy = 0;
  d.warp = config.warpTransitTicks;
  d.charge = 0;
  d.seal = 0;
  return true;
}

/** One tick in transit; in the last one the player comes out on the twin of the tile they are on. */
function tickTransit(w: World, r: RoundData, p: Entity<PlayerData>): void {
  const d = p.data;
  p.vx = 0;
  p.vy = 0;
  if (--d.warp > 0) return;
  const to = warpTwin(r, cellUnder(p));
  if (to >= 0) {
    p.x = centre(to % COLS);
    p.y = centre(Math.floor(to / COLS));
  }
  d.warpCd = config.warpCooldownTicks;
  d.warpedAt = w.tick;
  d.onWarp = true;
  d.protect = Math.max(d.protect, config.warpGraceTicks); // this tick's blasts are the first it holds off
}

/**
 * Moves warp tiles that are going to sink to the core, from the first warning on (call it before tickSink, which counts down
 * to it). It waits for a pair of cells without a bomb or item; in the last tick before the first ring falls it clears them.
 */
function moveWarps(w: World, r: RoundData): void {
  if (!collapsing(r, config.sinkWarnTicks + 1) || !r.warps.some((i) => fallsIn(r, i) < Infinity)) return;
  const things = [...bodies<BombData | PickupData>(w, "bomb"), ...bodies<BombData | PickupData>(w, "pickup")];
  const living = bodies<PlayerData>(w, "player").filter((p) => !p.data.dead);
  const pairs = CORE_WARPS.map(([cx, cy]) => ({ cx, cy, cells: [idx(cx, cy), idx(COLS - 1 - cx, ROWS - 1 - cy)] }));
  const free = pairs.filter(({ cells }) => !cells.includes(r.crater) && !things.some((e) => cells.includes(idx(e.data.cx, e.data.cy))));
  if (!free.length && r.sunk === 0 && r.sinkIn > 1) return;
  const empty = free.filter(({ cells }) => !living.some((p) => p.data.warp === 0 && cells.includes(cellUnder(p))));
  const list = empty.length ? empty : free.length ? free : pairs;
  const { cx, cy, cells } = list[randomInt(w, list.length)];
  for (const e of things) if (cells.includes(idx(e.data.cx, e.data.cy))) despawn(w, e.id);
  if (cells.includes(r.crater)) r.crater = -1; // that crater is skipped
  const old = r.warps;
  setWarps(r, cx, cy);
  for (const p of living) {
    if (p.data.warp === 0) {
      if (warpUnder(r, p) >= 0) p.data.onWarp = true;
      continue;
    }
    const i = r.warps[Math.max(0, old.indexOf(cellUnder(p)))]; // in transit: along with their tile, to come out on the new twin
    p.x = centre(i % COLS);
    p.y = centre(Math.floor(i / COLS));
  }
}

// --- conveyor tiles --------------------------------------------------------------------------------------

const BELT_SPEED = C / config.conveyorTileTicks; // px per tick
const BELT_ROOM = 4; // so many cells, or more, can be reached from the cell a conveyor tile carries to, bricks make way for that where they must

/** Walking from cell `from` to the next cell `to` goes against the arrow of one of these conveyor tiles, on either of the two. */
const againstBelt = (belts: readonly Belt[], from: number, to: number): boolean =>
  belts.some((b) => (b.i === from || b.i === to) && from - to === beltExit(b) - b.i);

/** The cell `b` carries to and, up to BELT_ROOM of them, those a player can walk to from there, neither back over `b` nor against another of `belts`, nor through the reactor. */
function beltReach(r: RoundData, belts: readonly Belt[], b: Belt): number[] {
  const seen = [beltExit(b)]; // grows while the search runs
  for (const c of seen) {
    for (const [dx, dy] of DIRS) {
      const i = c + dx + dy * COLS;
      if (r.tiles[i] !== "." || i === b.i || i === idx(REACTOR_CX, REACTOR_CY) || seen.includes(i) || againstBelt(belts, c, i)) continue;
      seen.push(i);
      if (seen.length > BELT_ROOM) return seen;
    }
  }
  return seen;
}

/** How many cells, up to BELT_ROOM, can be reached from the one `b` carries to. */
const beltRoom = (r: RoundData, belts: readonly Belt[], b: Belt): number => beltReach(r, belts, b).length - 1;

/** Clears bricks around the cell `b` carries to, each time the one that opens up most, until it has BELT_ROOM. */
function openExit(r: RoundData, b: Belt): void {
  for (let room = beltRoom(r, r.belts, b); room < BELT_ROOM;) {
    const shut = r.tiles;
    let best = shut;
    for (const c of beltReach(r, r.belts, b)) for (const [dx, dy] of DIRS) {
      const i = c + dx + dy * COLS;
      if (!blockOf(shut[i])) continue;
      setTile(r, i, ".");
      const opened = beltRoom(r, r.belts, b);
      if (opened > room) { room = opened; best = r.tiles; }
      r.tiles = shut;
    }
    if (best === shut) return; // no brick left that would help
    r.tiles = best;
  }
}

/** Two conveyor tiles too close to each other: side by side, one where the other carries to, or both carrying to the same cell. */
function beltsClash(a: Belt, b: Belt): boolean {
  const apart = Math.abs((a.i % COLS) - (b.i % COLS)) + Math.abs(Math.floor(a.i / COLS) - Math.floor(b.i / COLS));
  return apart <= 1 || beltExit(a) === b.i || beltExit(b) === a.i || beltExit(a) === beltExit(b);
}

/**
 * Lays the conveyor tiles of a new round, after its warp tiles: conveyorCore on the core, which never sinks, along with
 * the cells they carry to, and the others outside it. Bricks on them and on those cells make way, and more of them where a tile would carry into a small dead end.
 */
function startBelts(w: World, r: RoundData): void {
  r.belts = [];
  // Nowhere on or into a warp tile, now or after the collapse, or the reactor; nor on a cell where hot potatoes appear.
  const closed = new Set([idx(REACTOR_CX, REACTOR_CY), ...r.warps, ...CORE_WARPS.flatMap(([cx, cy]) => [idx(cx, cy), idx(COLS - 1 - cx, ROWS - 1 - cy)])]);
  const potato = new Set(POTATO_CELLS.map(([cx, cy]) => idx(cx, cy)));
  const all: Belt[] = [];
  for (let i = 0; i < r.tiles.length; i++) {
    if (r.tiles[i] === "#" || closed.has(i) || potato.has(i)) continue;
    for (const [dx, dy] of DIRS) {
      const b = { i, dx, dy }, exit = beltExit(b);
      if (r.tiles[exit] !== "#" && r.tiles[2 * i - exit] !== "#" && !closed.has(exit)) all.push(b); // the border wall keeps both inside
    }
  }
  for (let k = all.length - 1; k > 0; k--) {
    const j = randomInt(w, k + 1);
    [all[k], all[j]] = [all[j], all[k]];
  }
  const onCore = (i: number) => ringAt(i) > config.sinkMaxRings;
  const core = all.filter((b) => onCore(b.i) && onCore(beltExit(b))), edge = all.filter((b) => !onCore(b.i));
  while (r.belts.length < config.conveyorCount) {
    const free = (r.belts.length < config.conveyorCore ? core : edge).filter((b) => !r.belts.some((o) => beltsClash(b, o)));
    const rooms = r.belts.map((b) => beltRoom(r, r.belts, b));
    /** b carries to a place with this much room, and takes no more of it away from those already there. */
    const fits = (b: Belt, room: number) => {
      const belts = [...r.belts, b];
      return belts.every((o, k) => beltRoom(r, belts, o) >= Math.min(room, rooms[k] ?? room));
    };
    let next: Belt | undefined;
    for (let room = BELT_ROOM; room >= 0 && !next; room--) next = free.find((b) => fits(b, room));
    if (!next) return; // never on this arena: there are far more places than tiles
    r.belts.push(next);
    for (const i of [next.i, beltExit(next)]) if (blockOf(r.tiles[i])) setTile(r, i, ".");
    for (const b of r.belts) openExit(r, b);
  }
}

/** Cell i takes a bomb that slides there: where one may be dropped, but for the tile about to fall in and the swap token's cell. Other bombs are up to the caller. */
const slidable = (w: World, r: RoundData, i: number): boolean =>
  landable(r, i % COLS, Math.floor(i / COLS)) && i !== r.crater && i !== tokenCell(w);

/**
 * Where the conveyor tile under a bomb carries it, and after how many ticks its middle is over there; undefined without a
 * tile, or while that cell is no place for a bomb. Another bomb there does not count: it goes off some time.
 */
export function rideOf(w: World, r: RoundData, b: Entity<BombData>): { to: number; ticks: number } | undefined {
  const { cx, cy, type } = b.data;
  const belt = type === REACTOR_BOMB ? undefined : beltAt(r, idx(cx, cy));
  if (!belt || !slidable(w, r, beltExit(belt))) return undefined;
  const past = (b.x - centre(cx)) * belt.dx + (b.y - centre(cy)) * belt.dy;
  return { to: beltExit(belt), ticks: Math.ceil((C / 2 - (Math.abs(past) < C / 2 ? past : 0)) / BELT_SPEED) }; // x and y elsewhere: a bot thinks a shove through (botPotato)
}

/**
 * Moves every bomb on a conveyor tile, or not yet at the middle of the cell it was carried to. Call it once per tick, after all
 * players: whoever rides along with a bomb is on the next cell before it closes that. In the order of `bodies`, so of
 * two that want onto the same cell always the same one gets it.
 */
function carryBombs(w: World, r: RoundData, bombs: Map<number, Entity<BombData>>): void {
  for (const b of bodies<BombData>(w, "bomb")) {
    const { cx, cy } = b.data;
    const i = idx(cx, cy);
    const ride = rideOf(w, r, b);
    const to = ride && !bombs.has(ride.to) ? ride.to : i; // on to the next cell, or else to the middle of its own
    const near = (v: number, goal: number) => (Math.abs(goal - v) <= BELT_SPEED ? goal : v + Math.sign(goal - v) * BELT_SPEED);
    b.x = near(b.x, centre(to % COLS));
    b.y = near(b.y, centre(Math.floor(to / COLS)));
    if (to === i || idx(cellOf(b.x), cellOf(b.y)) !== to) continue;
    bombs.delete(i);
    bombs.set(to, b);
    b.data.cx = to % COLS;
    b.data.cy = Math.floor(to / COLS);
    b.data.rode = i;
  }
}

/**
 * Carries a living player whose middle is on a conveyor tile, or on the cell it carries to and not yet at its middle. Call it
 * right after their own move, before anything looks at their cell. vx and vy stay what they walked themselves, less
 * what the ride took back of it: the walk that counts for the recharge, and what the client takes for running.
 */
function carryPlayer(r: RoundData, bombs: Map<number, Entity<BombData>>, p: Entity<PlayerData>): void {
  const i = cellUnder(p);
  const on = beltAt(r, i);
  const b = on ?? r.belts.find((o) => beltExit(o) === i);
  if (!b) return;
  const flatways = b.dx !== 0;
  // Walking off sideways is left alone, lining up for it included (movePlayer has turned them that way).
  if ((p.vx || p.vy) && (p.data.fx !== 0) !== flatways) return;
  const s = b.dx + b.dy;
  const goal = flatways ? centre(i % COLS) : centre(Math.floor(i / COLS));
  const x0 = p.x, y0 = p.y;
  const left = on ? Infinity : (goal - (flatways ? p.x : p.y)) * s; // on the exit cell no further than its middle
  if (left <= 0) return;
  slide(r, bombs, p, flatways, s, Math.min(BELT_SPEED, left));
  if (left <= BELT_SPEED) { // there: exactly on the middle, whatever the rounding
    if (flatways) p.x = goal;
    else p.y = goal;
  }
  const net = (own: number, ride: number) => (own * ride >= 0 ? own : Math.abs(own) > Math.abs(ride) ? own + ride : 0);
  p.vx = net(p.vx, p.x - x0);
  p.vy = net(p.vy, p.y - y0);
}

// --- swap token ------------------------------------------------------------------------------------------

/** The leader, if somebody else could trade places with them now: on the field, no ghost and not in transit. Takes any list of entities, for the client too. */
export function swapPartner(players: readonly Entity<object>[]): Entity<PlayerData> | undefined {
  return (players as readonly Entity<PlayerData>[]).find((p) => p.kind === "player" && p.data.lead && !p.data.dead && p.data.warp === 0);
}

/**
 * The player on the swap token's cell, the nearest to its middle, trades places with the leader. Call it after the moves
 * and before the blasts burn anybody: the taker's protection starts with this tick's.
 */
function tickSwap(w: World, r: RoundData): void {
  const token = get<PickupData>(w, SWAP_ID);
  if (token?.kind !== "pickup") return;
  const players = bodies<PlayerData>(w, "player");
  const leader = swapPartner(players);
  if (!leader) return;
  const cell = idx(token.data.cx, token.data.cy);
  let by: Entity<PlayerData> | undefined;
  let nearest = Infinity;
  for (const p of players) {
    if (p === leader || p.data.dead || p.data.warp > 0 || cellUnder(p) !== cell) continue;
    const d = Math.hypot(p.x - token.x, p.y - token.y);
    if (d < nearest) { nearest = d; by = p; }
  }
  if (!by) return;
  const { x, y } = leader;
  leader.x = by.x;
  leader.y = by.y;
  by.x = x;
  by.y = y;
  for (const p of [by, leader]) {
    p.vx = 0;
    p.vy = 0;
    p.data.charge = 0;
    p.data.seal = 0;
    p.data.shoved = 0;
    clearShover(p.data); // where they are now is not the shover's doing
    p.data.onWarp = warpUnder(r, p) >= 0; // put on a warp tile: they have to step off it first
  }
  by.data.protect = Math.max(by.data.protect, config.swapImmunityTicks);
  r.swapped = { by: by.id, leader: leader.id, x, y };
  r.reactorIn = config.reactorRespawnTicks;
  despawn(w, token.id);
}

// --- craters ---------------------------------------------------------------------------------------------

/** The countdown to a crater due `wait` ticks after `elapsed` ticks of play; 0 when the round is over by then. */
const nextCrater = (elapsed: number, wait: number) => (elapsed + wait < ROUND_TICKS ? wait : 0);

/** True when losing cell `gone` cuts no land apart: its land neighbours still reach each other. Bricks are land: they can be broken. Craters are not, open or sealed. */
function landHolds(r: RoundData, gone: number): boolean {
  const land = (i: number) => i !== gone && burnable(r.tiles[i]) && r.tiles[i] !== CRATER;
  const cx = gone % COLS, cy = Math.floor(gone / COLS);
  const beside = DIRS.filter(([dx, dy]) => inside(cx + dx, cy + dy)).map(([dx, dy]) => idx(cx + dx, cy + dy)).filter(land);
  if (beside.length < 2) return true;
  const { dist } = bfs(beside[0], land);
  return beside.every((i) => dist[i] >= 0);
}

/** The tile that falls in next: a random one that cuts no land apart; -1 without one (that crater is skipped). */
function pickCrater(w: World, r: RoundData): number {
  const taken = new Set(bombMap(w).keys());
  taken.add(idx(REACTOR_CX, REACTOR_CY));
  for (const b of r.belts) taken.add(b.i).add(beltExit(b));
  const sinking = warnedRing(r);
  const list: number[] = [];
  for (let i = 0; i < r.tiles.length; i++) {
    if (landable(r, i % COLS, Math.floor(i / COLS)) && !taken.has(i) && ringOf(i % COLS, Math.floor(i / COLS)) !== sinking && landHolds(r, i)) list.push(i);
  }
  return list.length ? list[randomInt(w, list.length)] : -1;
}

/** Counts down to the next crater, marks its tile craterWarnTicks before, and at 0 opens it with everything on it. */
function tickCraters(w: World, r: RoundData): void {
  if (r.craterIn <= 0) return;
  r.craterIn--;
  if (r.craterIn === config.craterWarnTicks) r.crater = pickCrater(w, r);
  if (r.craterIn > 0) return;
  r.craterIn = nextCrater(ROUND_TICKS - r.ticksLeft + 1, config.craterEveryTicks); // + 1: this tick counts as played
  const i = r.crater;
  r.crater = -1;
  if (i < 0 || r.tiles[i] !== ".") return;
  setTile(r, i, CRATER);
  for (const b of bodies<BombData>(w, "bomb")) if (idx(b.data.cx, b.data.cy) === i) despawn(w, b.id);
  for (const k of bodies<PickupData>(w, "pickup")) if (idx(k.data.cx, k.data.cy) === i) despawn(w, k.id);
  for (const p of bodies<PlayerData>(w, "player")) {
    if (p.data.dead || p.data.warp > 0 || idx(cellOf(p.x), cellOf(p.y)) !== i) continue;
    knockOut(w, r, p, p.id); // nobody scores
    p.data.drowned = true;
  }
}

/** Counts down the sealed craters and opens those at 0 again. One the sea took stays water. */
function tickPillars(r: RoundData): void {
  r.pillars = r.pillars.filter((s) => {
    if (r.tiles[s.i] !== PILLAR) return false;
    if (--s.left > 0) return true;
    setTile(r, s.i, CRATER);
    return false;
  });
}

/**
 * Counts how long each living player has been in their crater and seals those where someone reaches sealTicks. `from`: the
 * cell of every player at the start of the tick; whoever is in another crater now starts again.
 */
function tickSeals(w: World, r: RoundData, from: Map<string, number>): void {
  const players = bodies<PlayerData>(w, "player").filter((p) => !p.data.dead);
  for (const p of players) {
    const i = cellUnder(p);
    if (r.tiles[i] !== CRATER) p.data.seal = 0;
    else p.data.seal = i === from.get(p.id) ? Math.min(config.sealTicks, p.data.seal + 1) : 1;
  }
  for (const p of players) if (p.data.seal >= config.sealTicks) sealCrater(w, r, p, players);
}

/**
 * Turns the crater `sealer` is in into a pillar, puts everybody in it on a free cell beside it and pays the sealer.
 * Without a free cell nothing happens, and the next tick tries again.
 */
function sealCrater(w: World, r: RoundData, sealer: Entity<PlayerData>, living: Entity<PlayerData>[]): void {
  const cell = cellUnder(sealer);
  const cx = cell % COLS, cy = Math.floor(cell / COLS);
  const bombs = bombMap(w);
  const free = DIRS.filter(([dx, dy]) => flat(tileAt(r, cx + dx, cy + dy)) && !bombs.has(idx(cx + dx, cy + dy)) && !blastAt(w, cx + dx, cy + dy));
  if (!free.length) return;
  setTile(r, cell, PILLAR);
  r.pillars.push({ i: cell, left: config.sealedTicks });
  const danger = dangerCells(w, r); // with the pillar standing: it shelters what is behind it
  for (const p of living) {
    if (cellUnder(p) !== cell) continue;
    const d = p.data;
    // Safe before endangered, then floor before crater, then the way they came, then the order of DIRS.
    const cost = ([dx, dy]: (typeof DIRS)[number]) => {
      const i = idx(cx + dx, cy + dy);
      return (danger.has(i) ? 4 : 0) + (r.tiles[i] === CRATER ? 2 : 0) + (dx === -d.fx && dy === -d.fy ? 0 : 1);
    };
    const [dx, dy] = free.reduce((a, b) => (cost(b) < cost(a) ? b : a));
    p.x = centre(cx + dx);
    p.y = centre(cy + dy);
    p.vx = 0;
    p.vy = 0;
    d.shoved = SHOVE_TICKS;
    d.charge = 0;
    d.seal = 0;
  }
  cutRecharge(sealer.data, config.sealRefundTicks);
}

// --- bots ------------------------------------------------------------------------------------------------

const BOT_SETTLE_TICKS = 15; // bots do not bomb in their first second after a spawn
const BOT_PICKUP_CELLS = 8; // bots go for a speed pickup or shield up to this many steps away
const BOT_SEAL_CELLS = 5; // a bot whose recharge runs goes to seal an open crater up to this many steps away
const BOT_AWAY_TICKS = 45; // ... and do not walk back onto their spawn cell for 3 s
const BOT_ESCAPE_CELLS = 4; // bots bomb only with a safe cell this many steps away: 32 ticks at normal speed, well within the fuse
const BOT_HEAVY_ESCAPE_CELLS = 6; // ... and charge one only with such a cell this close: 48 ticks, well within the heavy fuse
const BOT_ROOM_DETOUR = 2; // a fleeing bot without a bomb to drop goes this many steps further for a safe cell with room to walk
const BOT_HEAVY_SHARE = 0.6; // share of cells on which a bot charges its bomb, if it can get away from it
const BOT_TRIGGER_SHARE = 0.75; // share of its bombs a bot is ready to blow early, by their cell: the others always burn down
const BOT_TRIGGER_TURN = 4; // ... and it looks for the moment on one tick in this many only
const BOT_TRIGGER_MIN_FUSE = 10; // ... and only with this many ticks left: later, the longer recharge buys next to nothing

const BOT_SHOVE_SEA_TURN = 240; // a bot looks for a shove into the sea on one tick in this many only: people on the core must be able to stand beside a bot
const BOT_SHOVE_FIRE_TURN = 12; // ... for one into fire or into the cross of its own bomb on one in this many
const BOT_SHOVE_TURN = 30; // ... and for any other on one in this many
const BOT_REST_LEAD = 15; // a rival who can shove again this soon counts for a bot looking for a place to stop
const BOT_SHOVE_SHARE = 0.2; // share of those turns on which it also shoves a rival for the fun of it, wherever they end up

const BOT_WARP_CELLS = 6; // a calm bot takes a warp tile up to this many steps away
const BOT_WARP_REST_TICKS = 60; // ... once it has not warped or spawned for 4 s
const BOT_WARP_REST_SPREAD = 60; // ... and up to this much longer, each time anew, so they do not all go at once
const BOT_POCKET_CELLS = 3; // ... and without that rest out of a dead end of up to this many cells
const BOT_SHUT_DETOUR = 4; // a fleeing bot goes this many steps further for a safe cell that is not in a dead end behind a warp tile

const BOT_BELT_ESCAPE_CELLS = 3; // bots bomb on a conveyor tile only with a safe cell this many steps away: with 4 they burn in their own bomb more often than elsewhere
const BOT_BELT_LEAD = 2; // a bot goes this many steps further to bomb from a conveyor tile, which then carries its bomb

const BOT_CORE_LEAD = 150; // bots set off for the core this many ticks before the first ring falls
const BOT_CORE_STEPS = 14; // ... and look this many steps ahead for a way in between the blasts
const BOT_BRICK_STEPS = 10; // a brick on the way to the core counts as this many steps: a bomb, its fuse and part of a recharge
const BOT_BOMB_STEPS = 4; // ... and a bomb lying in the way as this many

const BOT_POTATO_SHARE = 0.34; // share of the bots that walk to a hot potato to shove it, drawn anew for each potato
const BOT_POTATO_CELLS = 5; // ... from up to this many steps away
const BOT_POTATO_CLEAR_TICKS = 23; // ... and only with 1.5 s of its fuse left once they are there
const BOT_POTATO_HIT_STEPS = 2; // ... going this many steps further for a side from which the shove hits a rival
const BOT_POTATO_WAIT_TICKS = 15; // bots leave a new hot potato alone for its first second: people have the first go, but for one that another bomb is about to set off
const BOT_POTATO_TURN = 4; // ... and shove one on one tick in this many, the same for all of them: so two never bat it to and fro in a blur

function hash(...n: number[]): number {
  let h = 2166136261;
  for (const v of n) h = Math.imul(h ^ (v | 0), 16777619) >>> 0;
  return h;
}

/** Breadth-first search over cells (`open` gets a cell, its distance and the cell before it); returns distances (-1 = unreachable) and the previous cell on the path. */
function bfs(start: number, open: (i: number, dist: number, from: number) => boolean): { dist: Int16Array; prev: Int16Array } {
  const dist = new Int16Array(COLS * ROWS).fill(-1);
  const prev = new Int16Array(COLS * ROWS).fill(-1);
  dist[start] = 0;
  const q = [start];
  for (let h = 0; h < q.length; h++) {
    const c = q[h];
    const cx = c % COLS, cy = Math.floor(c / COLS);
    for (const [dx, dy] of DIRS) {
      const nx = cx + dx, ny = cy + dy;
      if (!inside(nx, ny)) continue;
      const n = idx(nx, ny);
      if (dist[n] >= 0 || !open(n, dist[c] + 1, c)) continue;
      dist[n] = dist[c] + 1;
      prev[n] = c;
      q.push(n);
    }
  }
  return { dist, prev };
}

function firstStep(prev: Int16Array, start: number, target: number): number {
  let c = target;
  while (prev[c] >= 0 && prev[c] !== start) c = prev[c];
  return c;
}

/** The input that takes a bot towards the middle of `cell`, its own or a neighbouring one. */
function steer(r: RoundData, me: Entity<PlayerData>, cell: number, action: boolean): Input {
  const tx = centre(cell % COLS), ty = centre(Math.floor(cell / COLS));
  const ddx = tx - me.x, ddy = ty - me.y;
  // Closer than half a step counts as there: another step would overshoot and come back forever (a boosted
  // player leaves the 5 px lattice). The corner assist takes out the rest on the next turn.
  const near = speedOf(me.data) / 2;
  const inp: Input = { dx: Math.abs(ddx) > near ? Math.sign(ddx) : 0, dy: Math.abs(ddy) > near ? Math.sign(ddy) : 0, action };
  // On a conveyor tile never against the arrow, not even back to the middle: it would get nowhere. The corner assist lines it up for a step off sideways.
  const start = cellUnder(me), belt = beltAt(r, start);
  if (belt && (inp.dx * belt.dx + inp.dy * belt.dy < 0 || (cell !== start && cell !== beltExit(belt)))) {
    if (belt.dx) inp.dx = 0;
    else inp.dy = 0;
  }
  return inp;
}

/** Cells on fire when this tick's presses count: a blast in its last tick is gone by then, a bomb on its last tick has gone off. */
function fireNext(w: World, r: RoundData, bombs: Map<number, Entity<BombData>>): Set<number> {
  const fire = new Set<number>();
  for (const b of bodies<BlastData>(w, "blast")) if (b.data.ticksLeft > 1) for (const i of blastCells(b.data)) fire.add(i);
  for (const b of bombs.values()) if (b.data.fuse <= 1) for (const i of crossCells(r, b.data.cx, b.data.cy, b.data.range)) fire.add(i);
  return fire;
}

const BOT_KILLER_DETOUR = 1.5 * C; // px a ghost bot goes further for a rival other than its killer (who scores nothing)

/**
 * A ghost bot: chase the nearest rival and drop the revenge bomb on the first free cell with a rival on or next to
 * it; without a rival drift to the middle. Burning cells are out: a bomb there goes off at once in that blast.
 */
function ghostBotInput(w: World, r: RoundData, me: Entity<PlayerData>): Input {
  const toward = (x: number, y: number, action: boolean): Input => {
    const axis = (d: number) => (Math.abs(d) > config.ghostSpeed / 2 ? Math.sign(d) : 0); // no jitter around the goal
    return { dx: axis(x - me.x), dy: axis(y - me.y), action };
  };
  let target: Entity<PlayerData> | undefined;
  let best = Infinity;
  const rivals = bodies<PlayerData>(w, "player").filter((p) => p.id !== me.id && !p.data.dead && p.data.warp === 0 && p.data.protect <= 0);
  for (const p of rivals) {
    const d = Math.hypot(p.x - me.x, p.y - me.y) + (p.id === me.data.killer ? BOT_KILLER_DETOUR : 0);
    if (d < best) { best = d; target = p; }
  }
  if (!target) return toward(ARENA.w / 2, ARENA.h / 2, false);
  const bombs = bombMap(w);
  const fire = fireNext(w, r, bombs);
  const free = (cx: number, cy: number) => landable(r, cx, cy) && !bombs.has(idx(cx, cy)) && !fire.has(idx(cx, cy));
  // Head for the nearest free cell on or next to the rival: their own may hold a bomb.
  const tx = cellOf(target.x), ty = cellOf(target.y);
  let goal = { x: target.x, y: target.y };
  let nearest = Infinity;
  for (const [dx, dy] of [[0, 0], ...DIRS]) {
    if (!free(tx + dx, ty + dy)) continue;
    const x = centre(tx + dx), y = centre(ty + dy);
    const d = Math.hypot(x - me.x, y - me.y);
    if (d < nearest) { nearest = d; goal = { x, y }; }
  }
  const go = toward(goal.x, goal.y, false);
  if (me.data.held) return go; // let go for a tick: a bomb needs a fresh press
  // The bomb lands where the ghost is after this tick's move; if that cell is no good, stay on this one.
  for (const move of [go, { dx: 0, dy: 0 }]) {
    const cx = cellOf(me.x + move.dx * config.ghostSpeed), cy = cellOf(me.y + move.dy * config.ghostSpeed);
    if (free(cx, cy) && rivals.some((p) => Math.abs(cellOf(p.x) - cx) + Math.abs(cellOf(p.y) - cy) <= 1)) {
      return { dx: move.dx, dy: move.dy, action: true };
    }
  }
  return go;
}

/** burnTimes as bots see them: from BOT_CORE_LEAD ticks before the collapse on, all land that is going to fall counts, not only the warned ring. */
function botTimes(w: World, r: RoundData, without = ""): Float64Array {
  const times = burnTimes(w, r, without);
  if (collapsing(r, BOT_CORE_LEAD)) for (let i = 0; i < times.length; i++) times[i] = Math.min(times[i], fallsIn(r, i));
  return times;
}

/** The cells that bombs on conveyor tiles are on their way to, and the ticks until they close them. */
function ridesOf(w: World, r: RoundData, bombs: Map<number, Entity<BombData>>): Map<number, number> {
  const rides = new Map<number, number>();
  for (const b of r.belts) {
    const bomb = bombs.get(b.i), ride = bomb && rideOf(w, r, bomb);
    if (ride) rides.set(ride.to, ride.ticks);
  }
  return rides;
}

/** A bot on a conveyor tile that goes along its arrow from now on is on the next cell before a bomb that crosses over in `ticks`, or right behind it (slide). */
function outruns(r: RoundData, me: Entity<PlayerData>, ticks: number): boolean {
  const start = cellUnder(me), belt = beltAt(r, start);
  if (!belt) return false;
  const x = me.x - centre(start % COLS), y = me.y - centre(Math.floor(start / COLS));
  const past = x * belt.dx + y * belt.dy, aside = Math.abs(x * belt.dy + y * belt.dx);
  const speed = speedOf(me.data);
  return past > 0 || Math.ceil(aside / speed) + Math.ceil((C / 2 - past) / (speed + BELT_SPEED)) <= ticks;
}

/** The ways a bot may walk, given when each cell burns (burnTimes). */
function botWays(w: World, r: RoundData, me: Entity<PlayerData>, times: Float64Array) {
  const bombs = bombMap(w);
  // For 3 s after a spawn a bot does not go back to its spawn cell: it spreads out from the crowd.
  const away = w.tick - me.data.born < BOT_AWAY_TICKS && me.data.home !== idx(cellOf(me.x), cellOf(me.y)) ? me.data.home : -1;
  const perStep = C / speedOf(me.data);
  const shut = ridesOf(w, r, bombs);
  // Its own cell's bomb rides off as well: ahead of that one the bot still gets onto the next cell, and off it again.
  const under = bombs.get(cellUnder(me)), ride = under && rideOf(w, r, under);
  if (ride && outruns(r, me, ride.ticks)) shut.delete(ride.to);
  const walkable = (i: number) => r.tiles[i] === "." && !r.warps.includes(i) && !bombs.has(i) && !shut.has(i) && times[i] > 0 && i !== away;
  /** Open for a walk that starts in `wait` ticks and gets here after `d` steps: it leaves the cell again before it burns. */
  const passable = (i: number, d: number, wait = 0) => walkable(i) && times[i] > wait + (d + 1) * perStep;
  /** The same for a search over cells: a walk from `start` that goes against no arrow. Along one it is faster than this reckons. */
  const paths = (start: number, cells = Infinity, wait = 0) => bfs(start, (i, d, from) => d <= cells && passable(i, d, wait) && !againstBelt(r.belts, from, i));
  /** A step to i, which does not burn (`calm`), from the cell before it. Onto a conveyor tile only when there is a calm way on from it. */
  const calmStep = (calm: (i: number) => boolean) => (i: number, from: number): boolean =>
    calm(i) && !againstBelt(r.belts, from, i) && (!beltAt(r, i) || DIRS.some(([dx, dy]) => { const c = i + dx + dy * COLS; return c !== from && calm(c) && !againstBelt(r.belts, i, c); }));
  /** The cells a bomb of this reach burns from these cells, along with the reactor it may set off. */
  const burnt = (cells: number[], reach: number): Set<number> => {
    const after = new Set(cells.flatMap((i) => crossCells(r, i % COLS, Math.floor(i / COLS), reach)));
    const reactor = get<BombData>(w, REACTOR_ID)?.data;
    if (reactor && after.has(idx(reactor.cx, reactor.cy))) for (const c of crossCells(r, reactor.cx, reactor.cy, reactor.range)) after.add(c); // it goes off along with the bomb
    return after;
  };
  /** A cell within `cells` steps of i stays safe when a bomb of this reach lies on i, without crossing that bomb again. */
  const escape = (i: number, reach: number, cells: number, wait = 0): boolean => {
    const after = burnt([i], reach);
    const { dist } = paths(i, cells, wait); // never leads back over i, which the bomb closes
    const safe = (c: number) => times[c] === Infinity && !after.has(c) && !beltAt(r, c); // it cannot wait on a conveyor tile
    return dist.some((d, c) => d > 0 && safe(c)) || warpWay(dist, i, cells, (c) => walkable(c) && safe(c) && !inPocket(r, c), wait).tile >= 0;
  };
  /**
   * The first step away from a bomb dropped on the conveyor tile i, for a bot in the middle of that tile: to the nearest cell that neither the cross
   * of the tile nor that of the cell it carries to reaches, within BOT_BELT_ESCAPE_CELLS steps. -1 without one, or when the bomb would not ride.
   */
  const beltEscape = (i: number, reach: number): number => {
    const exit = beltExit(beltAt(r, i)!);
    if (bombs.has(exit) || !slidable(w, r, exit) || times[exit] < Infinity) return -1;
    const after = burnt([i, exit], reach);
    const { dist, prev } = paths(i, BOT_BELT_ESCAPE_CELLS);
    let best = -1;
    for (let c = 0; c < dist.length; c++) if (dist[c] > 0 && (best < 0 || dist[c] < dist[best]) && times[c] === Infinity && !after.has(c) && !beltAt(r, c)) best = c;
    return best < 0 ? -1 : firstStep(prev, i, best);
  };
  /**
   * The nearest warp tile the bot can take at the end of a walk of up to `cells` steps from `from`: `tile` (-1 = none), its
   * distance, and the cell before it (-1: the bot is on it). `dist`: a search from there, which leads over no warp tile. The
   * bot may warp by the time it gets there, the tile does not burn before, and beside the twin is a cell `good` to step off to.
   */
  function warpWay(dist: Int16Array, from: number, cells: number, good: (c: number, out: number, twin: number) => boolean, wait = 0): { tile: number; d: number; via: number } {
    let way = { tile: -1, d: cells + 1, via: -1 };
    for (const tile of r.warps) {
      let d = Infinity, via = -1;
      if (tile === from) d = me.data.onWarp ? Infinity : 0; // on its edge: a step more and it takes the bot
      else for (const [dx, dy] of DIRS) {
        const c = tile + dx + dy * COLS;
        if (dist[c] >= 0 && dist[c] + 1 < d && !againstBelt(r.belts, c, tile)) { d = dist[c] + 1; via = c; }
      }
      const on = wait + Math.max(0, d * perStep - config.warpTilePx / 2 / speedOf(me.data)); // when it touches the tile
      if (d >= way.d || me.data.warpCd > on + 1 || times[tile] <= wait + d * perStep) continue;
      const twin = warpTwin(r, tile), out = wait + d * perStep + config.warpTransitTicks; // when it comes out
      if (fallsIn(r, twin) > out + perStep && DIRS.some(([dx, dy]) => good(twin + dx + dy * COLS, out, twin))) way = { tile, d, via };
    }
    return way;
  }
  let fires: number[][] | undefined;
  /** A bot in danger that comes out on `twin` at tick `out` can step off to c: c is out of the fire for good before the grace is over, and so is the twin if the bot has to wait there for that. */
  const landing = (c: number, out: number, twin: number): boolean => {
    if (r.tiles[c] !== "." || beltAt(r, c) || bombs.has(c) || c === r.crater || (collapsing(r, BOT_CORE_LEAD) && fallsIn(r, c) < Infinity)) return false;
    if (inPocket(r, c)) return false; // it would have to warp back
    if (times[c] === Infinity) return true;
    if (!fires) burnTimes(w, r, "", fires = Array.from({ length: COLS * ROWS }, () => []));
    const over = (i: number, by: number) => fires![i].every((t) => t + config.blastTicks < by);
    return over(c, out) || (over(c, out + config.warpGraceTicks) && over(twin, out + config.warpGraceTicks));
  };
  return { walkable, passable, paths, calmStep, escape, beltEscape, warpWay, landing };
}

/** Cell i lies in a dead end of up to BOT_POCKET_CELLS cells, which only a warp tile, the arrow of a conveyor tile, a brick or a crater shuts off. Bombs do not count: they go. */
function inPocket(r: RoundData, i: number): boolean {
  const pocket = [i]; // grows while the search runs
  for (const c of pocket) {
    for (const [dx, dy] of DIRS) {
      const j = c + dx + dy * COLS;
      if (r.tiles[j] === "." && !r.warps.includes(j) && !pocket.includes(j) && !againstBelt(r.belts, c, j)) pocket.push(j);
    }
    if (pocket.length > BOT_POCKET_CELLS) return false;
  }
  return true;
}

/** The tick from which a calm bot takes a warp tile again: some time after its last warp or spawn, another each time. */
const botWarpsFrom = (d: PlayerData, n: number): number => {
  const last = Math.max(d.born, d.warpedAt);
  return last + BOT_WARP_REST_TICKS + (hash(n, last, 2) % BOT_WARP_REST_SPREAD);
};

/**
 * Whether a charging bot goes on holding. Every drop starts a charge, so this is also where it decides for a normal or a
 * Heavy bomb, by its cell: the answer stays the same from tick to tick unless something else is going to burn, sink or
 * drop that cell, or the way out from under the heavier bomb closes. Then it lets go and flees from a normal one.
 */
function botHolds(w: World, r: RoundData, me: Entity<PlayerData>, n: number): boolean {
  const start = idx(cellOf(me.x), cellOf(me.y));
  const own = bombMap(w).get(start);
  if (!own || hash(n, start, r.round) % 100 >= BOT_HEAVY_SHARE * 100) return false;
  const times = botTimes(w, r, own.id);
  if (times[start] < Infinity) return false;
  return botWays(w, r, me, times).escape(start, own.data.range + config.heavyRangeBonus, BOT_HEAVY_ESCAPE_CELLS, config.heavyChargeTicks - me.data.charge);
}

/** Whether a bot blows its own bomb now, standing still (blowHits). The cheap checks come first, for this runs for every bot. */
function botTriggers(w: World, r: RoundData, me: Entity<PlayerData>, n: number, rivals: Entity<PlayerData>[]): boolean {
  if ((w.tick + n * 5) % BOT_TRIGGER_TURN !== 0 || me.data.held) return false;
  const own = blowable(w, me);
  if (!own || own.fuse < BOT_TRIGGER_MIN_FUSE) return false;
  if (hash(n, idx(own.cx, own.cy), r.round, 1) % 100 >= BOT_TRIGGER_SHARE * 100) return false; // the 1: not the same cells as in botHolds
  return blowHits(w, r, me, own, rivals);
}

/** The bot's bomb on the field once it has lain there for botTriggerWaitTicks. */
function blowable(w: World, me: Entity<PlayerData>): BombData | undefined {
  const own = slotBombs(w, me.id)[0]?.data;
  return own && own.fuseMax - own.fuse >= config.botTriggerWaitTicks ? own : undefined;
}

/**
 * Whether blowing its bomb `own` now would hurt one of these rivals, each on the cell `at` gives, but not the bot where it
 * stands or, on a conveyor tile, is carried to. The blast comes next tick, from this bomb and all it sets off, each where a ride has taken it by then, and a moment later from the bombs its victims spill.
 * A hot potato a rival shoved goes off for that rival: whoever it hits does not count.
 */
function blowHits(w: World, r: RoundData, me: Entity<PlayerData>, own: BombData, rivals: readonly Entity<PlayerData>[], at: (p: Entity<PlayerData>) => number = cellUnder): boolean {
  const prey = rivals.filter((p) => p.data.protect <= 0 && !p.data.shield);
  if (!prey.length) return false;

  const start = cellUnder(me), belt = beltAt(r, start);
  const lying = bodies<BombData>(w, "bomb");
  const taken = new Set(lying.map((b) => idx(b.data.cx, b.data.cy)));
  const next = new Map(lying.map((b): [BombData, number] => {
    const ride = rideOf(w, r, b);
    return [b.data, ride && ride.ticks <= 1 && !taken.has(ride.to) ? ride.to : idx(b.data.cx, b.data.cy)];
  }));
  const soon = (b: BombData) => next.get(b) ?? idx(b.cx, b.cy); // its cell next tick
  const fire = new Set<number>();
  const going: Array<{ cx: number; cy: number; range: number; by: string }> = [{ cx: soon(own) % COLS, cy: Math.floor(soon(own) / COLS), range: own.range, by: me.id }]; // grows while the chain reaction runs
  const waiting = lying.map((b) => b.data).filter((b) => b !== own && b.type !== SPILL_BOMB);
  let hits = 0;
  for (const b of going) {
    for (const i of crossCells(r, b.cx, b.cy, b.range)) fire.add(i);
    if (fire.has(start) || (belt && fire.has(beltExit(belt)))) return false;
    for (let k = waiting.length - 1; k >= 0; k--) if (fire.has(soon(waiting[k]))) {
      const [o] = waiting.splice(k, 1);
      going.push({ cx: soon(o) % COLS, cy: Math.floor(soon(o) / COLS), range: o.range, by: setOffFor(o, b.by) });
    }
    for (let k = prey.length - 1; k >= 0; k--) {
      if (!fire.has(at(prey[k]))) continue;
      const [p] = prey.splice(k, 1);
      if (b.by === me.id) hits++;
      // The bomb in their hand spills and blasts too, too soon to get away from it.
      const cx = at(p) % COLS, cy = Math.floor(at(p) / COLS);
      if (tileAt(r, cx, cy) === "." && liveBombs(w, p.id) < p.data.bombs) going.push({ cx, cy, range: bombRange(r, p.data), by: b.by });
    }
  }
  if (!hits) return false;
  // One cell past the tip of an arm the shockwave shoves the bot: not into the sea (or a ring about to sink), nor into the fire.
  const x = start % COLS, y = Math.floor(start / COLS);
  const sinking = warnedRing(r);
  return !going.some((b) => b.range > 0 && DIRS.some(([dx, dy]) => {
    if (b.cx + dx * (b.range + 1) !== x || b.cy + dy * (b.range + 1) !== y) return false;
    const tip = idx(x - dx, y - dy);
    if (!fire.has(tip) || !flat(r.tiles[tip])) return false; // the arm is cut short
    const to = idx(x + dx, y + dy);
    return r.tiles[to] === WATER || ringOf(x + dx, y + dy) === sinking || fire.has(to);
  }));
}

/** A shove onto cell i drowns: sea, or land that sinks while the shove still counts. */
const drowns = (r: RoundData, i: number) => r.tiles[i] === WATER || fallsIn(r, i) <= config.shoulderCreditTicks;

/** The cell a bot is on after the few px this input, and a conveyor tile, move it. */
function cellAfter(r: RoundData, bombs: Map<number, Entity<BombData>>, me: Entity<PlayerData>, inp: Input): number {
  const moved = { ...me, data: { ...me.data } };
  movePlayer(r, bombs, moved, inp);
  carryPlayer(r, bombs, moved);
  return cellUnder(moved);
}

/**
 * A bot's press for its bomb, to drop or blow it. Standing still, or, where that would shove a rival instead, with a turn
 * away from them that keeps it on its cell. With neither it shoves, for the bomb comes with a later press; but not into the
 * sea, which has turns of its own: then it holds the press back, and has done nothing.
 */
function bombPress(w: World, r: RoundData, me: Entity<PlayerData>): Input {
  const press: Input = { dx: 0, dy: 0, action: true };
  if (me.data.shoveCd > 1) return press;
  const bombs = bombMap(w);
  const fire = fireNext(w, r, bombs);
  const others = bodies<PlayerData>(w, "player").filter((p) => p !== me && !p.data.dead && p.data.warp === 0);
  const start = cellUnder(me);
  const ways = [press, ...DIRS.map(([dx, dy]) => ({ dx, dy, action: true }))]
    .filter((inp) => inp === press || cellAfter(r, bombs, me, inp) === start)
    .map((inp) => ({ inp, aim: shoveAim(r, bombs, me, inp, others, (i) => fire.has(i)) }));
  const way = ways.find(({ aim }) => !aim) ?? ways.find(({ aim }) => aim && !drowns(r, cellUnder(aim.to) + (aim.dx + aim.dy * COLS) * aim.cells));
  return way?.inp ?? { ...press, action: false };
}

/**
 * The input with which a bot shoves a rival now, or null. On its turn (BOT_SHOVE_SEA_TURN, BOT_SHOVE_FIRE_TURN) always when that takes them into the sea, into fire, onto a cell that
 * burns or sinks while it still counts for the bot, or into the cross of its own bomb, which it can then blow (`times`:
 * botTimes); otherwise only now and then, and never out of a cell that is about to burn. It turns by a move that way, so only
 * where that move ends on a `calm` cell or the one it is on. Never when the bomb the rival spills in the fire would hit the bot too. `run`: what it does anyway while it flees: only the button may be added to that.
 */
function botShoves(w: World, r: RoundData, me: Entity<PlayerData>, n: number, times: Float64Array, rivals: Entity<PlayerData>[], calm: (i: number) => boolean, run?: Input): Input | null {
  if (me.data.held || me.data.shoveCd > 1) return null; // 1: the wait is over by the time the press counts
  const start = cellUnder(me);
  const near = rivals.filter((p) => Math.abs(cellOf(p.x) - cellOf(me.x)) + Math.abs(cellOf(p.y) - cellOf(me.y)) <= 1);
  if (!near.length) return null;
  // Whoever burns comes back as a ghost and bombs the bot's cell: only with a way off it.
  if (!run && !DIRS.some(([dx, dy]) => calm(start + dx + dy * COLS))) return null;
  const bombs = bombMap(w);
  const fire = fireNext(w, r, bombs);
  const own = run ? undefined : blowable(w, me); // a fleeing bot has no time to blow it
  const { fx, fy } = me.data;
  /** Still on safe ground after the few px this input moves it. */
  const steady = (inp: Input): boolean => {
    if (!inp.dx && !inp.dy) return true;
    const cell = cellAfter(r, bombs, me, inp);
    return !r.warps.includes(start) && (cell === start || (calm(cell) && !againstBelt(r.belts, start, cell)));
  };
  /** Burning on cell `end`, this rival spills the bomb in their hand, and that blast would reach the bot, too soon to get away from it. */
  const backfires = (to: Entity<PlayerData>, end: number): boolean => {
    if (r.tiles[end] !== "." || to.data.shield || liveBombs(w, to.id) >= to.data.bombs) return false;
    const range = bombRange(r, to.data);
    const spill: BombData = { owner: me.id, rootOwner: me.id, fuse: config.spillFuseTicks, fuseMax: config.spillFuseTicks, range, type: SPILL_BOMB, cx: end % COLS, cy: Math.floor(end / COLS) };
    return !blowHits(w, r, me, spill, [to], () => end);
  };
  const ways: Input[] = run ? [run] : [
    { dx: 0, dy: 0, action: true }, // the way it faces: it stands still for that
    ...DIRS.filter(([dx, dy]) => dx !== fx || dy !== fy).map(([dx, dy]) => ({ dx, dy, action: true })),
  ];
  const idle: Input = { dx: 0, dy: 0, action: false };
  const turn = (every: number) => (w.tick + n * 7) % every === 0; // 7: the bots take turns
  const eager = turn(BOT_SHOVE_FIRE_TURN);
  let playful: Input | null = null, wait: Input | null = null;
  for (const way of ways) {
    const aim = shoveAim(r, bombs, me, way, near, (i) => fire.has(i));
    if (!aim || (!run && !steady(way))) continue;
    const from = cellUnder(aim.to);
    const end = from + (aim.dx + aim.dy * COLS) * aim.cells;
    const input = { ...way, action: true };
    const soon = times[end] > 0 && times[end] <= config.shoulderCreditTicks && end !== r.crater; // a crater scores for nobody
    if (drowns(r, end)) {
      if (turn(BOT_SHOVE_SEA_TURN)) return input;
      continue;
    }
    if (fire.has(end) || soon) {
      const back = backfires(aim.to, end);
      if (!back && eager) return input;
      if (back && !run && !way.dx && !way.dy) wait = idle; // nor by accident, with a press meant for a bomb: hands off until that fire is out
      continue;
    }
    if (eager && own && blowHits(w, r, me, own, [aim.to], () => end)) return input;
    if (times[from] === Infinity) playful ??= input;
  }
  return turn(BOT_SHOVE_TURN) && hash(n, w.tick, r.round, 3) % 100 < BOT_SHOVE_SHARE * 100 && playful ? playful : wait;
}

/**
 * Where a bot that would stop on `start` stops instead: there, unless a rival next to it could soon shove it into the sea from there; then
 * on a neighbouring cell that is `calm`, no conveyor tile and has no such rival, if there is one.
 */
function restCell(r: RoundData, me: Entity<PlayerData>, start: number, bombs: Map<number, Entity<BombData>>, rivals: Entity<PlayerData>[], calm: (i: number) => boolean): number {
  const ready = new Set(rivals.filter((p) => p.data.shoveCd <= BOT_REST_LEAD).map(cellUnder));
  const exposed = (i: number): boolean => DIRS.some(([dx, dy]) => {
    if (!ready.has(i - dx - dy * COLS)) return false;
    const x = i % COLS, y = Math.floor(i / COLS);
    const cells = pushReach(r, bombs, { ...me, x: centre(x), y: centre(y) }, dx, dy, config.shoulderCells);
    return cells > 0 && drowns(r, i + (dx + dy * COLS) * cells);
  });
  if (me.data.protect > 0 || !exposed(start)) return start;
  return DIRS.map(([dx, dy]) => start + dx + dy * COLS).find((i) => calm(i) && !beltAt(r, i) && !ready.has(i) && !exposed(i)) ?? start;
}

/**
 * A walk that never rests, for a bot whose recharge runs: every tile shortens it. Which way it faces is all it
 * has to remember, so this needs no target: straight on until the middle of the next cell, there any way but back, and back
 * only where nothing else is open (in a dead end, or to and fro in a pocket of two cells). `open`: safe to step on now.
 */
function strollStep(me: Entity<PlayerData>, n: number, salt: number, open: (i: number) => boolean): number {
  const cx = cellOf(me.x), cy = cellOf(me.y);
  const { fx, fy } = me.data;
  const start = idx(cx, cy);
  const ahead = idx(cx + fx, cy + fy);
  const past = (me.x - centre(cx)) * fx + (me.y - centre(cy)) * fy; // px beyond the middle, below 0 on the way to it
  const near = speedOf(me.data) / 2; // as in steer
  if (past > near && open(ahead)) return ahead; // on the way out of this cell: go through with it
  if (past < -near) return start; // to the middle first: a turn shows as facing, and would be chosen anew from there
  const ways = DIRS.filter(([dx, dy]) => dx !== -fx || dy !== -fy).map(([dx, dy]) => idx(cx + dx, cy + dy)).filter(open);
  if (ways.length) return ways[hash(n, start, salt) % ways.length];
  const back = idx(cx - fx, cy - fy);
  return open(back) ? back : start;
}

/**
 * The next cell on the way to the nearest crater `good` to seal within BOT_SEAL_CELLS steps, or -1. `dist` and `prev`: the
 * search over safe floor from `start`; craters are only ever its ends, so the way crosses none. On a tie the first in the grid
 * wins, which stays the nearest while the bot walks to it.
 */
function sealStep(r: RoundData, start: number, dist: Int16Array, prev: Int16Array, good: (i: number) => boolean): number {
  let step = -1, best = BOT_SEAL_CELLS + 1;
  for (let i = 0; i < r.tiles.length; i++) {
    if (r.tiles[i] !== CRATER || !good(i)) continue;
    for (const [dx, dy] of DIRS) {
      const x = (i % COLS) + dx, y = Math.floor(i / COLS) + dy;
      const beside = idx(x, y);
      if (!inside(x, y) || dist[beside] < 0 || dist[beside] + 1 >= best || againstBelt(r.belts, beside, i)) continue;
      best = dist[beside] + 1;
      step = beside === start ? i : firstStep(prev, start, beside);
    }
  }
  return step;
}

/**
 * The next cell on the quickest way between the blasts to a cell where nothing will burn any more, once the collapse is near one on the core; the bot's own cell to
 * wait for a blast to pass; -1 without such a way within BOT_CORE_STEPS steps. Unlike the search over cells alone it may
 * stop, and it walks through fire that is out by then.
 */
function gapStep(w: World, r: RoundData, me: Entity<PlayerData>): number {
  const start = cellUnder(me);
  const fires: number[][] = Array.from({ length: COLS * ROWS }, () => []);
  burnTimes(w, r, "", fires);
  const bombs = bombMap(w);
  const perStep = C / speedOf(me.data);
  const leaving = collapsing(r, BOT_CORE_LEAD);
  const goes = (i: number) => (i === r.crater ? r.craterIn : leaving ? fallsIn(r, i) : Infinity);
  /** Nothing burns on cell i from tick `a` to tick `b`, and it still stands then. */
  const calm = (i: number, a: number, b: number) => goes(i) >= b && fires[i].every((t) => t > b || t + config.blastTicks < a);
  const rides = ridesOf(w, r, bombs);
  /** A bomb closes its cell, and the one it rides to once it is there, until it has gone off; a warp tile would take the bot elsewhere. */
  const open = (i: number, a: number) => r.tiles[i] === "." && !r.warps.includes(i) && ((!bombs.has(i) && a + perStep < (rides.get(i) ?? Infinity)) || (fires[i].length > 0 && Math.min(...fires[i]) < a));
  const { fx, fy } = me.data;
  /** The search, for a bot that is in the middle of its cell in `late` ticks (below 0: it left there that long ago): first cell and ticks until it is there. */
  const search = (late: number, ways: ReadonlyArray<ReadonlyArray<number>>): { cell: number; at: number } => {
    let layer = new Map<number, number>([[start, -1]]); // where the bot can be after k steps, and the first cell it goes to for that
    for (let k = 0; k <= BOT_CORE_STEPS; k++) {
      const from = Math.max(0, k * perStep + late), to = (k + 1) * perStep + late;
      for (const [i, first] of layer) if (k > 0 && !beltAt(r, i) && calm(i, from, Infinity)) return { cell: first, at: from };
      const next = new Map<number, number>();
      for (const [i, first] of layer) {
        if (!calm(i, from, to - perStep / 2)) continue;
        for (const [dx, dy] of k > 0 ? [...DIRS, [0, 0]] : ways) {
          const j = i + dx + dy * COLS;
          if (j === i ? beltAt(r, i) : againstBelt(r.belts, i, j)) continue; // it can neither wait on a conveyor tile nor go against it
          if (next.has(j) || (j !== i && !open(j, from)) || !calm(j, k === 0 && dx === -fx && dy === -fy ? 0 : from, to)) continue; // 0: it has only just come from there
          next.set(j, first < 0 ? j : first);
        }
      }
      layer = next;
    }
    return { cell: -1, at: Infinity };
  };
  // Of equally quick ways the one that waits here first. On the way out of its cell it goes on, unless turning round is quicker, the way back to the middle included.
  const past = ((me.x - centre(start % COLS)) * fx + (me.y - centre(Math.floor(start / COLS))) * fy) / speedOf(me.data);
  const any = search(Math.abs(past), [[0, 0], [fx, fy], ...DIRS.map(([dx, dy]) => [dx, dy])]);
  if (past <= 0) return any.cell;
  const on = search(-past, [[fx, fy]]);
  return on.at <= any.at ? on.cell : any.cell;
}

/** For every cell the length of the way from there to the core, in steps; bricks and bombs in the way count as several (Infinity = no way), and none leads over a warp tile other than `start` or against a conveyor tile. */
function stepsToCore(r: RoundData, bombs: Map<number, unknown>, start: number): { cost: Float64Array; enter: (i: number) => number } {
  const enter = (i: number) => (i !== start && r.warps.includes(i) ? Infinity : bombs.has(i) ? BOT_BOMB_STEPS : flat(r.tiles[i]) ? 1 : blockOf(r.tiles[i])?.breakable ? BOT_BRICK_STEPS : Infinity);
  const cost = new Float64Array(COLS * ROWS).fill(Infinity);
  const queue: number[] = [];
  for (let i = 0; i < cost.length; i++) if (fallsIn(r, i) === Infinity && enter(i) < Infinity) { cost[i] = 0; queue.push(i); }
  for (let h = 0; h < queue.length; h++) { // cells whose way got shorter come up again: few do
    const i = queue[h];
    for (const [dx, dy] of DIRS) {
      const x = (i % COLS) + dx, y = Math.floor(i / COLS) + dy, j = idx(x, y);
      if (!inside(x, y) || enter(j) === Infinity || cost[i] + enter(i) >= cost[j] || againstBelt(r.belts, j, i)) continue;
      cost[j] = cost[i] + enter(i);
      queue.push(j);
    }
  }
  return { cost, enter };
}

/**
 * A bot on land that is going to fall, with no open and safe way to the core: get out of the fire first, then bomb the first
 * brick on the shortest way in, from where it can get away, and wait close to it while its bomb is out or its slot empty.
 * null: nothing of that is left to do. `times`: botTimes.
 */
function digIn(w: World, r: RoundData, me: Entity<PlayerData>, n: number, times: Float64Array): Input | null {
  const start = cellUnder(me);
  const bombs = bombMap(w);
  const fire = burnTimes(w, r); // the warned ring included
  const { cost, enter } = stepsToCore(r, bombs, start);
  const { passable, paths } = botWays(w, r, me, times);
  const { dist, prev } = paths(start);
  const go = (i: number) => steer(r, me, i === start ? start : firstStep(prev, start, i), false);

  if (fire[start] < Infinity) {
    let best = -1, least = Infinity;
    for (let i = 0; i < dist.length; i++) {
      if (dist[i] <= 0 || fire[i] < Infinity || beltAt(r, i)) continue;
      const c = dist[i] + cost[i] / 4; // rather a little further than away from the core
      if (c < least) { least = c; best = i; }
    }
    return best < 0 ? null : go(best);
  }

  // Down the shortest way to the cell before the first brick or bomb in it.
  let front = start, wait = start, brick = -1; // wait: the last cell of it to stop on, no conveyor tile
  while (cost[front] > 0 && cost[front] < Infinity) {
    let next = -1, least = Infinity;
    for (const [dx, dy] of DIRS) {
      const j = front + dx + dy * COLS;
      if (cost[j] + enter(j) < least && !againstBelt(r.belts, front, j)) { least = cost[j] + enter(j); next = j; }
    }
    if (enter(next) === BOT_BRICK_STEPS) brick = next;
    if (enter(next) > 1 || fire[next] < Infinity || dist[next] < 0) break;
    front = next;
    if (!beltAt(r, front)) wait = front;
  }

  if (brick >= 0 && liveBombs(w, me.id) < me.data.bombs) {
    const range = bombRange(r, me.data);
    const perStep = C / speedOf(me.data);
    const blown = bombTypeOf(me.data).fuse + config.blastTicks;
    const crossOf = (i: number) => crossCells(r, i % COLS, Math.floor(i / COLS), range);
    /** Close to i, out of the cross of a bomb there, is a cell that stands until that bomb has burned out. */
    const escape = (i: number): boolean => {
      const after = new Set(crossOf(i));
      const near = bfs(i, (c, d, from) => d <= BOT_ESCAPE_CELLS && passable(c, dist[i] + d) && !againstBelt(r.belts, from, c)).dist;
      return near.some((d, c) => d > 0 && !beltAt(r, c) && fire[c] === Infinity && !after.has(c) && fallsIn(r, c) > blown + (dist[i] + d) * perStep);
    };
    // The nearest cells to bomb from; those that only hit another brick, which makes room, come after those that hit this one.
    const spots: Array<[number, number]> = [];
    for (let i = 0; i < dist.length; i++) {
      if (dist[i] < 0 || fire[i] < Infinity || r.warps.includes(i) || beltAt(r, i)) continue; // no bomb lands on a warp tile, and a conveyor tile is no place to wait
      const hit = crossOf(i).filter((c) => !flat(r.tiles[c]));
      if (hit.length) spots.push([dist[i] + (hit.includes(brick) ? 0 : BOT_BRICK_STEPS), i]);
    }
    spots.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
    const spot = spots.slice(0, 12).find(([, i]) => escape(i))?.[1];
    if (spot === start && (w.tick + n * 5) % 7 === 0 && !me.data.held) return bombPress(w, r, me); // its turn, as everywhere
    if (spot !== undefined) return go(spot);
  }
  return go(wait);
}

/** What a bot does on a cell that will burn, sink or fall in. `times`: botTimes. */
function botFlees(w: World, r: RoundData, me: Entity<PlayerData>, n: number, times: Float64Array): Input {
  const start = cellUnder(me);
  const danger = dangerOf(times);
  const { walkable, paths, warpWay, landing } = botWays(w, r, me, times);
  const leaving = collapsing(r, BOT_CORE_LEAD);
  const { dist, prev } = paths(start);
  // The nearest safe cell to stop on, so no conveyor tile. With the bomb out or the slot empty, one with a safe cell beside it may lie a little further:
  // there the bot can walk its recharge shorter instead of waiting on the spot.
  const paces = liveBombs(w, me.id) >= me.data.bombs;
  const roomy = (i: number) => DIRS.some(([dx, dy]) => { const c = i + dx + dy * COLS; return walkable(c) && !danger.has(c) && !againstBelt(r.belts, i, c); });
  // A dead end behind a warp tile is a trap: the bot could only warp out again.
  const shut = (i: number) => DIRS.some(([dx, dy]) => r.warps.includes(i + dx + dy * COLS)) && inPocket(r, i);
  let best = -1, cost = Infinity;
  for (let i = 0; i < dist.length; i++) {
    if (dist[i] <= 0 || danger.has(i) || beltAt(r, i)) continue;
    const c = dist[i] + (paces && !roomy(i) ? BOT_ROOM_DETOUR : 0) + (shut(i) ? BOT_SHUT_DETOUR : 0);
    if (c < cost) { cost = c; best = i; }
  }
  // Or away over a warp tile, when that is nearer; soon after the last time only when nothing else is left.
  const rested = best < 0 || r.warps.includes(start) || me.data.warpedAt === 0 || w.tick >= me.data.warpedAt + BOT_WARP_REST_TICKS;
  const { tile, via } = warpWay(dist, start, rested ? Math.min(cost, COLS * ROWS) - 1 : -1, landing);
  if (tile >= 0) return steer(r, me, via < 0 || via === start ? tile : firstStep(prev, start, via), false);
  if (best < 0) {
    const step = gapStep(w, r, me);
    if (step >= 0) return steer(r, me, step, false);
    const input = leaving && fallsIn(r, start) < Infinity ? digIn(w, r, me, n, times) : null;
    if (input) return input;
  }
  if (best < 0) {
    // No safe cell in reach: go (or stay) where it burns last, and hope.
    best = start;
    for (let i = 0; i < dist.length; i++) if (dist[i] > 0 && times[i] > times[best]) best = i;
  }
  return steer(r, me, best === start ? start : firstStep(prev, start, best), false);
}

/**
 * What a bot does about the hot potatoes near it, or null: shove the one beside it, or walk to a cell beside one to do that. Call it before
 * the bot flees, for whoever stands beside a potato stands in its cross. `times`: botTimes.
 */
function botPotato(w: World, r: RoundData, me: Entity<PlayerData>, n: number, times: Float64Array, rivals: Entity<PlayerData>[]): Input | null {
  const start = cellUnder(me);
  const steps = (b: BombData, i: number) => Math.abs(b.cx - (i % COLS)) + Math.abs(b.cy - Math.floor(i / COLS));
  /** The bot is one of those who walk to it. By the tick it appeared on, which tells the potatoes of a round apart and never changes. */
  const drawn = (b: BombData) => b.rootOwner !== me.id && times[idx(b.cx, b.cy)] >= BOT_POTATO_CLEAR_TICKS
    && hash(n, w.tick + b.fuse - b.fuseMax, r.round, 4) % 100 < BOT_POTATO_SHARE * 100;
  // Cheap checks first, for this runs for every bot. 1: the last tick of a fuse comes before the press counts.
  const near = bodies<BombData>(w, "bomb").filter(({ data: b }) => b.type === POTATO_BOMB && b.fuse > 1 && (steps(b, start) === 1 || (steps(b, start) <= BOT_POTATO_CELLS + 1 && drawn(b))));
  if (!near.length || r.warps.includes(start) || r.tiles[start] !== ".") return null;

  const bombs = bombMap(w);
  const fire = fireNext(w, r, bombs);
  const taken = new Set(rivals.map(cellUnder));
  const perStep = C / speedOf(me.data);
  /** What a shove of b along (dx, dy) does for the bot, which stands behind it in `wait` ticks: null = no room, or no way out of the fire after it. */
  const shoved = (b: Entity<BombData>, dx: number, dy: number, wait: number): { hits: boolean; clear: boolean } | null => {
    const from = idx(b.data.cx - dx, b.data.cy - dy);
    const cells = potatoReach(w, r, bombs, b.data, dx, dy, taken, (i) => fire.has(i));
    if (!cells) return null;
    const cx = b.data.cx + dx * cells, cy = b.data.cy + dy * cells;
    // The world after it, for the same look at danger as ever: shoved, the potato also sets off the reactor.
    const moved: Entity<BombData> = { ...b, data: { ...b.data, cx, cy, rootOwner: me.id } };
    const after: World = { ...w, entities: { ...w.entities, [b.id]: moved as unknown as Entity } };
    const then = botTimes(after, r);
    const belt = beltAt(r, from); // carries the bot off, too
    const clear = then[from] === Infinity && (!belt || then[beltExit(belt)] === Infinity);
    if (!clear) {
      const late = wait + perStep / 2; // the bot need not be in the middle of its cell
      if (then[from] <= late + perStep) return null;
      if (!botWays(after, r, me, then).paths(from, Infinity, late).dist.some((d, i) => d > 0 && then[i] === Infinity && !beltAt(r, i))) return null;
    }
    const ride = rideOf(after, r, moved);
    const end = ride && ride.ticks < b.data.fuse ? ride.to : idx(cx, cy); // on a conveyor tile it does not stay
    const cross = new Set(crossCells(r, end % COLS, Math.floor(end / COLS), b.data.range));
    return { hits: rivals.some((p) => p.data.protect <= 0 && !p.data.shield && cross.has(cellUnder(p))), clear };
  };

  // Beside one: shove it.
  let best: { inp: Input; b: Entity<BombData>; rank: number } | undefined;
  for (const b of near) {
    if (steps(b.data, start) !== 1) continue;
    const dx = b.data.cx - (start % COLS), dy = b.data.cy - Math.floor(start / COLS);
    const inp: Input = { dx, dy, action: true };
    // A rival in front of the bot would get the shove instead.
    if (me.data.shoveCd <= 1 && shoveAim(r, bombs, me, inp, rivals, (i) => fire.has(i))) continue;
    const does = shoved(b, dx, dy, me.data.held ? 1 : 0);
    if (!does || (b.data.rootOwner === me.id && !does.hits && !does.clear)) continue;
    const rank = (does.hits ? 2 : 0) + (does.clear ? 1 : 0);
    if (!best || rank > best.rank) best = { inp, b, rank };
  }
  if (best) {
    const { cx, cy, fuseMax, fuse } = best.b.data;
    const age = fuseMax - fuse;
    const doomed = times[idx(cx, cy)] < fuse; // another bomb is about to set it off
    const { held } = me.data; // then it lets go on the tick before, for a fresh press
    if ((doomed || age >= BOT_POTATO_WAIT_TICKS) && (age + (held ? 1 : 0)) % BOT_POTATO_TURN === 0) return { ...best.inp, action: !held };
  }

  // Walk up to one, through its cross if need be, but through no other fire.
  if (collapsing(r, BOT_CORE_LEAD) && fallsIn(r, start) < Infinity) return null; // the core comes first
  for (const b of near) {
    if (!drawn(b.data)) continue;
    const { cx, cy } = b.data;
    const due = times[idx(cx, cy)]; // sooner than its fuse when another bomb sets it off
    const others = botTimes(w, r, b.id);
    if (others[start] <= perStep) continue;
    const { dist, prev } = botWays(w, r, me, others).paths(start, BOT_POTATO_CELLS);
    let goal = -1, cost = Infinity;
    for (const [dx, dy] of DIRS) {
      const i = idx(cx - dx, cy - dy), d = dist[i];
      if (d < 0 || d >= cost || taken.has(i) || beltAt(r, i) || due - d * perStep < BOT_POTATO_CLEAR_TICKS) continue;
      const does = shoved(b, dx, dy, d * perStep);
      const c = does ? d + (does.hits ? 0 : BOT_POTATO_HIT_STEPS) : Infinity;
      if (c < cost) { cost = c; goal = i; }
    }
    if (goal >= 0) return steer(r, me, goal === start ? start : firstStep(prev, start, goal), false);
  }
  return null;
}

/** Bot: shove a hot potato, flee danger, shove a rival, seal the crater it is in, blow its bomb on a rival, fetch pickups, seal one nearby while its slot recharges, bomb bricks and rivals when it can get away, otherwise walk to the next target. */
function botInput(w: World, id: string, n: number): Input {
  const inp = botActs(w, id, n);
  const me = get<PlayerData>(w, id), r = get<RoundData>(w, ROUND_ID)?.data;
  if (!me || !r || inp.dx || inp.dy || inp.action || me.data.dead || me.data.warp > 0) return inp;
  // It would stand still: a conveyor tile carries it on then. Off it sideways, rather straight on, when it carries into danger or against a bomb.
  const start = cellUnder(me), belt = beltAt(r, start);
  if (!belt || r.phase !== "play") return inp;
  const times = botTimes(w, r);
  const { walkable } = botWays(w, r, me, times);
  const calm = (i: number) => walkable(i) && times[i] === Infinity;
  if (times[start] < Infinity || calm(beltExit(belt))) return inp;
  const { fx, fy } = me.data;
  const off = [[fx, fy], [belt.dy, belt.dx], [-belt.dy, -belt.dx]].map(([dx, dy]) => start + dx + dy * COLS).find((i) => calm(i) && !againstBelt(r.belts, start, i));
  return off === undefined ? inp : steer(r, me, off, false);
}

/** The input botInput starts from; on a conveyor tile it may be to stand still there. */
function botActs(w: World, id: string, n: number): Input {
  const idle: Input = { dx: 0, dy: 0, action: false };
  const me = get<PlayerData>(w, id);
  const re = get<RoundData>(w, ROUND_ID);
  if (!me || !re || re.data.phase !== "play") return idle;
  const r = re.data;
  if (me.data.dead) return me.data.revenge > 0 ? ghostBotInput(w, r, me) : idle;
  if (me.data.warp > 0) return idle; // in transit nothing counts
  // Before the look at danger: the bot's own bomb makes its cell one.
  if (me.data.charge > 0 && botHolds(w, r, me, n)) return { dx: 0, dy: 0, action: true };
  const times = botTimes(w, r);
  const danger = dangerOf(times);
  const start = idx(cellOf(me.x), cellOf(me.y));
  const { walkable, calmStep, escape, beltEscape, warpWay } = botWays(w, r, me, times);
  const rivals = bodies<PlayerData>(w, "player").filter((p) => p.id !== id && !p.data.dead && p.data.warp === 0);
  const leaving = collapsing(r, BOT_CORE_LEAD);
  const stays = (i: number) => !(leaving && fallsIn(r, i) < Infinity) && i !== r.crater; // not about to sink or fall in
  const targets = new Set<number>();
  for (const p of rivals) if (p.data.protect <= 0) targets.add(idx(cellOf(p.x), cellOf(p.y)));

  const calm = (i: number) => walkable(i) && !danger.has(i);
  const step = calmStep(calm);
  const potato = botPotato(w, r, me, n, times, rivals); // before it flees: beside one it is always in its cross
  if (potato) return potato;
  if (danger.has(start)) {
    const run = botFlees(w, r, me, n, times);
    return run.action ? run : botShoves(w, r, me, n, times, rivals, calm, run) ?? run;
  }

  // A rival it has just shoved into the cross of its own bomb: blow it with the next fresh press, and stand still until then.
  const own = blowable(w, me);
  if (own && blowHits(w, r, me, own, rivals.filter((p) => p.data.shovedBy === id))) return { dx: 0, dy: 0, action: !me.data.held };
  const push = botShoves(w, r, me, n, times, rivals, calm);
  if (push) return push;

  // In a crater, by choice or shoved: stay in its middle until it is sealed. No button but for a shove (above), for no bomb drops in here.
  if (r.tiles[start] === CRATER) return steer(r, me, start, false);

  if (r.warps.includes(start)) {
    // On its edge, and it can take the bot: go through with it. Else off it at once, rather not into a dead end; which way stays the same until it is off.
    if (warpWay(new Int16Array(COLS * ROWS).fill(-1), start, 0, calm).tile >= 0) return steer(r, me, start, false);
    const off = DIRS.map(([dx, dy]) => start + dx + dy * COLS).filter(calm);
    const open = off.filter((i) => !inPocket(r, i));
    const ways = open.length ? open : off;
    if (ways.length) return steer(r, me, ways[hash(n, me.data.warpedAt, start) % ways.length], false);
  }

  // Out of every bomb's cross, its own included. It stands still for the press: the next cell may lie in the fire.
  if (botTriggers(w, r, me, n, rivals)) return bombPress(w, r, me);

  const range = bombRange(r, me.data); // reach of a bomb dropped now
  const reactor = get<BombData>(w, REACTOR_ID)?.data;
  const reactorCell = idx(REACTOR_CX, REACTOR_CY);
  const reactorCross = reactor ? crossCells(r, reactor.cx, reactor.cy, reactor.range) : []; // empty while none stands
  const reactorHits = reactorCross.some((c) => targets.has(c));

  /** A bomb on cell i hits a brick or rival, itself or through the reactor. */
  const worth = (i: number): boolean =>
    crossCells(r, i % COLS, Math.floor(i / COLS), range).some((c) => !flat(r.tiles[c]) || targets.has(c) || (reactorHits && c === reactorCell));

  /** Beside a warp tile while the bot has just come out of one: it does not stop there. */
  const lingers = (i: number): boolean => me.data.warpCd > 0 && r.warps.some((t) => DIRS.some(([dx, dy]) => t + dx + dy * COLS === i));

  /** Good to bomb from (i is safe now): no warp tile, something to hit, from a conveyor tile where the bomb rides to, and a cell that stays safe close by. */
  const spot = (i: number): boolean => {
    const belt = beltAt(r, i);
    return !r.warps.includes(i) && !lingers(i) && (belt ? worth(beltExit(belt)) && beltEscape(i, range) >= 0 : worth(i) && escape(i, range, BOT_ESCAPE_CELLS));
  };

  // Fresh spawn: first step off the spawn cell to a fixed open neighbour, so a crowd that spawns
  // together spreads out (and visibly starts moving) before anyone bombs. Not when the spawn cell is going or gone:
  // the bot fled it, and the way to that neighbour may lead back over it. Nor while the slot recharges: that walk (below) leaves by itself.
  if (me.data.extraIn <= 0 && me.data.protect > config.protectTicks - BOT_SETTLE_TICKS && me.data.home >= 0 && r.tiles[me.data.home] === "." && stays(me.data.home)) {
    const hx = me.data.home % COLS, hy = Math.floor(me.data.home / COLS);
    const open: number[] = [];
    for (const [dx, dy] of DIRS) {
      const i = idx(hx + dx, hy + dy);
      if (walkable(i) && stays(i) && !beltAt(r, i)) open.push(i);
    }
    const to = open[hash(n, me.data.home, r.round) % open.length];
    // Not from the end of a conveyor tile that has carried it off since: the straight line there may go against the arrow.
    if (open.length && (start === me.data.home || start === to || !r.belts.some((b) => b.i === start || beltExit(b) === start))) return steer(r, me, to, false);
  }
  // A speed pickup, or a shield while the bot has none, close by comes before bombing. The path keeps off every
  // bomb's line: on one the bot would turn back to flee and never arrive.
  // So does the swap token while there is a leader to trade places with.
  const partner = swapPartner(bodies<PlayerData>(w, "player"));
  const swaps = partner !== undefined && partner !== me;
  const wanted = bodies<PickupData>(w, "pickup").filter((k) => k.data.type === SPEED_PICKUP || (k.data.type === SHIELD_PICKUP && !me.data.shield) || (k.data.type === SWAP_PICKUP && swaps));
  if (wanted.length) {
    const { dist, prev } = bfs(start, (i, _d, from) => step(i, from));
    let goal = -1;
    for (const k of wanted) {
      const i = idx(k.data.cx, k.data.cy);
      if (dist[i] <= 0 || dist[i] > BOT_PICKUP_CELLS || (goal >= 0 && dist[i] >= dist[goal])) continue;
      goal = i;
    }
    if (goal >= 0) return steer(r, me, firstStep(prev, start, goal), false);
  }
  const armed = liveBombs(w, id) < me.data.bombs;
  /** A conveyor tile up to BOT_BELT_LEAD steps away is a good spot too: rather there. */
  const nearBelt = (): boolean => {
    const belts = r.belts.filter(({ i }) => Math.abs((i % COLS) - (start % COLS)) + Math.abs(Math.floor(i / COLS) - Math.floor(start / COLS)) <= BOT_BELT_LEAD && !danger.has(i));
    if (settling || !belts.length) return false;
    const { dist } = bfs(start, (i, d, from) => d <= BOT_BELT_LEAD && step(i, from));
    return belts.some(({ i }) => dist[i] > 0 && spot(i));
  };
  // A good spot with a way out: wait here for the bot's turn to bomb. Fresh spawns hold off for a second
  // and bots take turns (each on its own tick of 7), so neighbours never wall each other in at once.
  const settling = me.data.protect > config.protectTicks - BOT_SETTLE_TICKS;
  const belt = beltAt(r, start);
  if (belt) {
    // No place to wait: it drops the bomb in passing, with the first step away from it. Conveyor tiles lie apart, so nobody else does right beside it.
    const away = armed && !settling && spot(start) ? beltEscape(start, range) : -1;
    if (away >= 0) {
      const bombs = bombMap(w);
      const aside = belt.dx ? me.y - centre(cellOf(me.y)) : me.x - centre(cellOf(me.x));
      const go = steer(r, me, away, !me.data.held);
      const leaves = cellAfter(r, bombs, me, go) !== start; // before the press counts
      const shoves = me.data.shoveCd <= 1 && shoveAim(r, bombs, me, go, rivals, () => false) !== undefined;
      if (away === beltExit(belt)) {
        if (Math.abs(aside) > speedOf(me.data) / 2) return steer(r, me, start, false); // line up first, to get there before the bomb
        return { ...go, action: go.action && !leaves && !shoves };
      }
      return leaves || shoves || !go.action ? steer(r, me, start, false) : go; // further in first
    }
  } else if (armed && spot(start) && !nearBelt()) {
    if (!settling && (w.tick + n * 5) % 7 === 0 && !me.data.held) return bombPress(w, r, me);
    return steer(r, me, restCell(r, me, start, bombMap(w), rivals, calm), false); // wait here for the turn
  }

  const slot = Math.floor((w.tick + n * 11) / 30);
  // Never step into a line of fire or onto land about to sink or fall in: the bot would turn back to flee, over and over.
  const { dist, prev } = bfs(start, (i, _d, from) => step(i, from));
  /** The next cell on the way to a warp tile, for a bot with nothing better to do that has not warped for a while, or that is trapped; else -1. */
  const warpStep = (): number => {
    if (w.tick < botWarpsFrom(me.data, n) && !inPocket(r, start)) return -1;
    const { tile, via } = warpWay(dist, start, BOT_WARP_CELLS, calm);
    return tile < 0 || danger.has(tile) ? -1 : via === start ? tile : firstStep(prev, start, via);
  };
  // An empty slot: nothing to bomb with. Sealing a crater fills it soonest, and else walking does.
  if (me.data.extraIn > 0) {
    const seal = sealStep(r, start, dist, prev, (i) => !danger.has(i) && !rivals.some((p) => cellUnder(p) === i));
    const over = seal >= 0 ? -1 : warpStep();
    return steer(r, me, seal >= 0 ? seal : over >= 0 ? over : strollStep(me, n, slot, (i) => step(i, start)), false);
  }

  let best = -1;
  if (armed) {
    // Nearest first (ties broken by a fixed per-bot order), so every step brings the bot closer and it
    // never ping-pongs. The escape check is costly: only the nearest few candidates get it.
    const cands: Array<[number, number, number]> = [];
    for (let i = 0; i < dist.length; i++) {
      const on = dist[i] > 0 ? beltAt(r, i) : undefined;
      if (dist[i] <= 0 || !worth(on ? beltExit(on) : i)) continue;
      cands.push([dist[i] - (on ? BOT_BELT_LEAD : 0), hash(n, i, r.round), i]);
    }
    cands.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
    for (let k = 0; k < cands.length && k < 8 && best < 0; k++) if (spot(cands[k][2])) best = cands[k][2];
  }
  if (best < 0) {
    const over = warpStep();
    if (over >= 0) return steer(r, me, over, false);
    // Nothing worth bombing in reach: wander to some reachable cell. The own cell counts too, so the
    // list (and the pick) stays the same while the bot walks: no ping-pong.
    const reach: number[] = [];
    for (let i = 0; i < dist.length; i++) if (dist[i] >= 0 && !lingers(i) && !beltAt(r, i)) reach.push(i);
    best = reach.length ? reach[hash(n, slot, r.round) % reach.length] : start;
  }
  return steer(r, me, best === start && !belt ? restCell(r, me, start, bombMap(w), rivals, calm) : firstStep(prev, start, best), false);
}

// --- rules -----------------------------------------------------------------------------------------------

export function newPlayerData(): PlayerData {
  return { ko: 0, pend: 0, pendIn: 0, gain: 0, kos: 0, deaths: 0, dead: false, respawn: 0, protect: 0, range: config.blastRange, koRange: 0, bombs: config.bombsPerPlayer, extraIn: 0, saved: 0, walked: 0, walkCut: 0, steps: 0, bomb: BOMB_TYPES[0].name, held: false, charge: 0, killer: "", hitBy: "", home: -1, born: 0, lead: false, bountySeq: 0, score: 0, boost: 0, shield: false, shieldSeq: 0, drowned: false, shoved: 0, shoveCd: 0, shovedBy: "", shovedIn: 0, seal: 0, warp: 0, warpCd: 0, warpedAt: 0, onWarp: false, revenge: 0, revengeSeq: 0, fx: 0, fy: 1 };
}

export const rules: GameRules = {
  arena: ARENA,
  init(w) {
    round(w);
  },
  join(w, playerId) {
    const r = round(w);
    const p = spawn<PlayerData>(w, { id: playerId, kind: "player", r: config.playerR, data: newPlayerData() });
    placePlayer(w, r.data, p);
  },
  bot: botInput,
  step(w, inputs) {
    const re = round(w);
    const r = re.data;
    if (r.phase === "results") {
      if (--r.ticksLeft <= 0) startRound(w, re);
      return;
    }
    const players = bodies<PlayerData>(w, "player");
    const from = new Map(players.map((p) => [p.id, cellUnder(p)])); // before any shove or move
    ageBlasts(w);
    agePickups(w); // before explodeBombs: a shield lies there for exactly shieldTicks ticks after its brick broke
    // Before explodeBombs: a recharge started by a blast this tick first counts down next tick, so the player
    // can drop the next bomb exactly extraBombTicks ticks after a blast that broke no crates (TRIGGER_COST_TICKS later if they blew it themselves, sooner with ticks saved).
    tickRecharge(w);
    tickShoulders(w); // before any shove or blast of this tick: both clocks start at their full length
    // Before explodeBombs too: a new reactor stands exactly reactorRespawnTicks ticks after the old one blew up.
    tickReactor(w, r);
    tickPotato(w, r);
    explodeBombs(w, r);
    const bombs = bombMap(w);
    shoulderShoves(w, r, bombs, inputs); // after the blasts went off, so nobody is shoved past a new one, and before anybody moves or uses their press
    potatoShoves(w, r, bombs, inputs); // likewise, with the presses that shoved nobody
    for (const p of players) {
      const d = p.data;
      const inp = inputs[p.id];
      if (d.shoved > 0) d.shoved--;
      if (d.dead) {
        if (--d.respawn <= 0) {
          placePlayer(w, r, p);
          // Their old bomb may still lie there: a button held through the respawn must not blow it, only a new press.
          d.held = (inp?.action ?? false) && liveBombs(w, p.id) > 0;
          continue;
        }
        moveGhost(p, inp);
        const press = inp?.action ?? false;
        if (press && !d.held) dropRevengeBomb(w, r, bombs, p);
        d.held = press;
        if (d.revenge > 0) d.revenge--;
        continue;
      }
      if (d.protect > 0) d.protect--;
      const action = inp?.action ?? false;
      if (d.warp > 0) {
        if (d.boost > 0) d.boost--;
        d.held = action; // held on, it is no fresh press when they come out
        tickTransit(w, r, p);
        continue;
      }
      movePlayer(r, bombs, p, inp);
      carryPlayer(r, bombs, p);
      creditWalk(d, Math.abs(p.vx) + Math.abs(p.vy)); // the px their own walking really took them, lining up at a corner included
      if (d.boost > 0) d.boost--; // after the move: a pickup gives exactly speedBoostTicks fast moves
      if (enterWarp(r, p)) { // after creditWalk: the jump is no walking
        d.held = action;
        continue;
      }
      const [sx, sy] = stick(inp);
      const holds = action && !sx && !sy;
      if (d.charge > 0) tickCharge(bombs, p, holds);
      else if (action && !d.held) {
        const [own] = slotBombs(w, p.id);
        if (own) triggerBomb(own.data, p);
        else if (dropBomb(w, r, bombs, p) && holds) d.charge = 1;
      }
      d.held = action;
      const cx = cellOf(p.x), cy = cellOf(p.y);
      for (const k of bodies<PickupData>(w, "pickup")) {
        if (k.data.cx !== cx || k.data.cy !== cy || k.data.type === SWAP_PICKUP) continue; // that one: tickSwap
        if (k.data.type === SHIELD_PICKUP) {
          if (d.shield) continue; // one at a time: it stays for others
          d.shield = true;
        } else if (k.data.type === SPEED_PICKUP) d.boost = config.speedBoostTicks;
        else PICKUP_TYPES.find((t) => t.name === k.data.type)?.apply(d);
        despawn(w, k.id);
      }
    }
    carryBombs(w, r, bombs); // after all players, see there, and before the sea and craters take what lies on their cells
    tickSwap(w, r); // after all moves, before sea, craters and blasts take anybody
    moveWarps(w, r); // before tickSink: the pair never goes down
    tickSink(w, r); // after the moves: a player who reached the next ring this tick is safe
    tickCraters(w, r); // likewise: so is one who just left the tile
    for (const p of players) {
      if (p.data.dead || p.data.warp > 0 || p.data.protect > 0) continue;
      const b = blastAt(w, cellOf(p.x), cellOf(p.y));
      if (!b) continue;
      const owner = creditOf(w, p, b.data.owner);
      noteHit(p, owner);
      if (p.data.shield) {
        p.data.shield = false;
        p.data.shieldSeq++;
        p.data.protect = config.shieldGraceTicks; // outlasts this blast
      } else knockOut(w, r, p, owner);
    }
    tickPillars(r); // before tickSeals: a pillar stands for exactly sealedTicks ticks after the one it was sealed in
    tickSeals(w, r, from); // after the knockouts: whoever burned this tick seals nothing
    settlePots(w); // after every knockout of this tick
    tickLeader(w); // after the pots: a chain that grew this tick counts
    tickSpeedPickup(w, r);
    if (--r.ticksLeft <= 0) endRound(w, re);
    else tickBlastGrowth(w, r); // last: bombs dropped this tick grow too, and the client sees matching counters
  },
};
