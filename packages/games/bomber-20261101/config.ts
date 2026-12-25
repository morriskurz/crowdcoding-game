// Agent-editable. Numbers only. No imports outside @tcg/shared.
// Units: px and ticks (15 ticks = 1 s). The arena is a grid of cols x rows cells of `cell` px.
export const config = {
  tickHz: 15,
  drainSeconds: 60, // per-game drain window, Q19

  // Grid arena. The outer ring is wall; pillars stand on every cell with even column and even row.
  cols: 15,
  rows: 13,
  cell: 40, // px; arena = 600 x 520
  brickChance: 0.55, // share of free interior cells that start as breakable bricks

  // Players
  playerR: 15,
  moveSpeed: 5, // px per tick (8 ticks per cell)
  stickDeadZone: 0.3,

  // Bombs
  fuseTicks: 45, // 3 s, the same for every bomb a living player drops, all round long; only Heavy bombs differ (heavyFuseTicks)
  blastRange: 2, // cells per arm at round start
  maxBlastRange: 6, // pickups never push the range past this
  bombsPerPlayer: 1, // the one bomb slot every player has, full at the start of a round
  extraBombTicks: 60, // 4 s from the blast of a player's bomb until their slot is full again; the bar over a player has a mark at every whole second and shows the seconds left while it recharges
  triggerCostTicks: 15, // what blowing the own bomb early costs: the recharge after it takes this much longer (1 s on top of the 4 s, 5 s in all)
  botTriggerWaitTicks: 15, // 1 s: bots leave their bomb lying at least this long before they blow it, so people have a chance to get away
  crateCutTicks: 30, // 2 s come off a player's running recharge for every crate (brick) they break
  walkCutTiles: 4, // tiles a living player has to walk during a recharge for each cut
  walkCutTicks: 15, // 1 s comes off the running recharge for every walkCutTiles tiles walked
  walkCutMaxTicks: 150, // walking takes at most 10 s off one recharge
  blastTicks: 8, // how long a blast burns (and kills) after it goes off
  heavyChargeTicks: 15, // 1 s: keep the button held this long, standing still on the bomb just dropped, and it becomes a Heavy bomb
  heavyFuseTicks: 75, // 5 s, counted from the moment the bomb becomes heavy
  heavyRangeBonus: 2, // cells per arm on top of the owner's normal reach; may exceed maxBlastRange
  heavyRingPx: 40, // diameter in arena px of the pulsing ring around a Heavy bomb

  // Pickups dropped by broken bricks
  pickupChance: 0.12,
  shieldChance: 0.2, // share of broken bricks that drop a shield (separate from pickupChance; a brick drops at most one item)
  shieldTicks: 150, // an uncollected shield disappears after 10 s
  shieldGraceTicks: 10, // protection after a shield absorbed a blast: just longer than blastTicks, so the rest of that same blast does not hurt

  // Speed pickup (appears on a timer, not from bricks)
  speedPickupEveryTicks: 300, // a new one appears every 20 s
  speedPickupFirstTicks: 45, // the first one of a round appears after 3 s
  speedPickupMax: 3, // uncollected speed pickups on the field at once
  speedBoostFactor: 1.3, // move speed multiplier while boosted
  speedBoostTicks: 90, // boost lasts 6 s

  // Knockouts
  respawnTicks: 45, // 3 s as a ghost before respawning
  protectTicks: 30, // 2 s of blinking protection after a (re)spawn
  koRangeMax: 5, // a credited knockout adds 1 cell of blast range up to this many cells; the cells earned this way are lost on the scorer's own knockout
  koRefundTicks: 75, // 5 s of bomb recharge a credited knockout pays back to the scorer
  koChainRefundTicks: 120, // 8 s instead, when the scorer already has a knockout waiting in the pot (a chain)
  koSaveMaxTicks: 60, // what the running recharge does not need is saved for the next one, up to one whole recharge (= extraBombTicks)

  // Shoulder shove (a player pushes the rival right in front of them; not the blast shockwave's push, that is shoveCells)
  shoulderCells: 2, // tiles a player's shoulder shove pushes the rival (fewer when something is in the way)
  shoulderCooldownTicks: 75, // 5 s until the same player can shove again
  shoulderCreditTicks: 15, // 1 s after a shove in which a blast that hits the shoved rival counts for the shover, whoever's bomb it is

  // Revenge bomb (a knocked-out player's ghost may drop one)
  revengeWindowTicks: 45, // a ghost may place its revenge bomb within 3 s of the knockout
  revengeFuseTicks: 10, // the revenge bomb's fuse (short: it only burns its own tile)
  revengeRange: 0, // blast arm length in cells: 0 = only the bomb's own tile
  ghostSpeed: 6, // px per tick a ghost drifts (over bricks and water too)

  // Spilled bomb (a knocked-out player's unused bomb, only ever one, falls where they were hit)
  spillFuseTicks: 4, // 0.25 s: a spilled bomb blasts this long after the knockout

  // Reactor bomb (neutral, sits on the centre cell)
  reactorRange: 2, // blast arm length in cells when a reactor appears
  reactorGrowTicks: 180, // every 12 s its range grows by 1
  reactorMaxRange: 6, // it never grows past this
  reactorRespawnTicks: 375, // a new reactor appears 25 s after the old one blew up

  // Hot Potato (neutral bomb players shove around; its blast reaches as far as a normal bomb's: blastRange plus the late-round growth)
  potatoFirstTicks: 60, // the first one of a round appears after 4 s
  potatoEveryTicks: 180, // and another one every 12 s after that
  potatoMax: 2, // never more than this many alive at once; one that is due waits
  potatoFuseTicks: 75, // 5 s from appearing to its blast, shoved or not
  potatoShoveCells: 3, // tiles a player's press shoves it straight ahead (fewer when something is in the way)

  // Swap token (one per round, on the centre cell; whoever takes it trades places with the chain leader)
  swapTokenTicks: 450, // 30 s into a round it appears
  swapImmunityTicks: 15, // 1 s in which blasts do not hurt whoever took it

  // Knockout chains (a player's chain = their banked knockouts of this round) and the chain leader (red ring)
  chainBadgePx: 32, // diameter in screen px of the HUD badge showing the player's knockouts of this round
  leaderBountyPoints: 5, // the only leader bonus, paid on top of the knockout's 1 point for knocking out the chain leader (red ring)
  bankTicks: 120, // 8 s; a player's pending knockouts count (points and chain) once they have been alive this long after their latest knockout
  inheritShare: 0.5, // share of a knocked-out player's pending knockouts that goes to whoever knocked them out (rounded up); the rest is lost

  // Score burst (particles at the scorer when its score rises)
  scoreBurstCount: 36, // particles for a gain of 1 point
  scoreBurstPerPoint: 24, // extra particles per additional point gained in the same snapshot
  scoreBurstMaxCount: 120, // cap on particles per burst
  scoreBurstSpeed: 260, // px/s launch speed
  scoreBurstLife: 1.0, // seconds
  scoreBurstSize: 5, // px particle size
  scoreBurstGravity: 520, // px/s² pulling the fountain back down
  scoreBurstGoldShare: 0.3, // share of the particles that are gold sparks

  // Sinking rings (from 60 s on the edge crumbles away ring by ring: at 60, 64 and 68 s)
  sinkStartSeconds: 60, // seconds into a round when the edge starts to crumble: the outermost ring falls
  sinkStepTicks: 60, // and the next ring every 4 s after that, until sinkMaxRings are gone
  sinkWarnTicks: 45, // each ring shows its warning look for the last 3 s before it falls
  sinkBarTicks: 150, // 10 s: full length of the one countdown bar at the top of the screen, which runs down to the next ring's fall (first shown this long before the first ring falls; later rings are 4 s apart, so the bar starts them at 40%)
  sinkMaxRings: 3, // rings that fall per round (the 7 x 5 core island always stays)
  shoveCells: 1, // a blast's shockwave pushes a player standing just beyond an arm's tip this many cells away (a player's own shove is shoulderCells)

  // Longer blasts late in a round
  blastGrowStartSeconds: 110, // seconds into a round when all normal bombs first reach further
  blastGrowEverySeconds: 20, // and again every this many seconds
  blastGrowCells: 1, // cells added to every blast arm each time

  // Craters (some 20 s after the last ring fell, the core island itself starts to fall apart)
  craterStartSeconds: 90, // seconds into a round when the first crater opens
  craterEveryTicks: 225, // and another one every 15 s until the round ends
  craterWarnTicks: 15, // the tile cracks for the last 1 s before it opens
  sealTicks: 15, // 1 s: a player who stays in an open crater this long seals it into a pillar
  sealedTicks: 150, // 10 s: how long a sealed pillar stands (and stops blasts) before it crumbles back into the crater
  sealRefundTicks: 75, // 5 s come off the sealer's running bomb recharge
  craterMarkPx: 32, // side in arena px of the cracked dark-gray tile that marks a crater, open or sealed; also the crater a knocked pillar leaves
  pillarRimPx: 4, // width in arena px of the white rim around that tile while the crater is sealed (a pillar)

  // Knocked pillars (a blast cracks a standing pillar, the next one knocks it away, crushing players on its path, and leaves a crater)
  pillarBlocks: 1, // blasts a standing pillar blocks (each cracks it) before the next one knocks it away
  pillarKnockCells: 2, // tiles a knocked pillar slides along the blast (fewer when the border wall, a bomb, a warp tile, a grate, the centre cell or a protected player is in the way)
  pillarKnockTicks: 8, // about 0.5 s: how long the round keeps a knock for the client's slide animation

  // Warp tiles (a linked pair: step on one, come out of its twin)
  warpTransitTicks: 5, // 0.35 s rounded to whole ticks: from stepping on a warp tile until the player comes out of its twin
  warpGraceTicks: 9, // 0.6 s: blasts do not hurt a player after coming out
  warpCooldownTicks: 23, // 1.5 s rounded up, per player, counted from coming out
  warpTilePx: 32, // side in arena px of the tile; a player whose middle is on it has stepped on it

  // Grates (some pillars are replaced by flat grates at the start of a round: players walk over them, blasts and shoved hot potatoes cross them at no cost in reach, nothing lands and no crater opens on them)
  grateLanes: 4, // lanes per round, in point-symmetric pairs, half of them on the core; a lane is two neighbouring pillars of one row or column, both turned into grates (4 lanes = 8 grates)
  grateTilePx: 32, // side in arena px of the tile

  // Round loop
  roundSeconds: 180,
  resultsSeconds: 5,
} as const;
