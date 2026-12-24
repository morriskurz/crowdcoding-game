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
  fuseTicks: 45, // 3 s
  blastRange: 2, // cells per arm at round start
  maxBlastRange: 6, // pickups never push the range past this
  bombsPerPlayer: 1, // bombs a player holds at the start of a round
  extraBombTicks: 300, // 20 s after a player's bomb blasts they earn one more bomb, kept until the round ends
  maxBombsHeld: 2, // a player never holds more bombs than this
  blastTicks: 8, // how long a blast burns (and kills) after it goes off
  bombSlideTicksPerCell: 15, // a placed bomb slides one cell per second in the direction its placer faced
  bombSlideTicks: 45, // it slides for 3 s (its whole fuse), unless a wall, brick, bomb or player stops it first

  // Pickups dropped by broken bricks
  pickupChance: 0.12,

  // Speed pickup (appears on a timer, not from bricks)
  speedPickupEveryTicks: 300, // a new one appears every 20 s
  speedPickupFirstTicks: 45, // the first one of a round appears after 3 s
  speedPickupMax: 3, // uncollected speed pickups on the field at once
  speedBoostFactor: 1.3, // move speed multiplier while boosted
  speedBoostTicks: 90, // boost lasts 6 s

  // Chain torch (left by a bomb chain on the cell of its first bomb)
  torchTicks: 90, // a torch lies for 6 s, then goes out
  torchMax: 3, // torches lying on the field at once; a chain drops none while this many lie
  torchEndingTicks: 22, // the torch flickers for its last 1.5 s
  torchKoFactor: 2, // score factor on the holder's next knockout
  torchChainFactor: 2, // the holder's chain length is multiplied by this on that knockout

  // Knockouts
  respawnTicks: 45, // 3 s as a ghost before respawning
  protectTicks: 30, // 2 s of blinking protection after a (re)spawn
  koRangeMax: 5, // a credited knockout adds 1 cell of blast range up to this many cells; the cells earned this way are lost on the scorer's own knockout

  // Revenge bomb (a knocked-out player's ghost may drop one)
  revengeWindowTicks: 45, // a ghost may place its revenge bomb within 3 s of the knockout
  revengeFuseTicks: 10, // the revenge bomb's fuse (short: it only burns its own tile)
  revengeRange: 0, // blast arm length in cells: 0 = only the bomb's own tile
  ghostSpeed: 6, // px per tick a ghost drifts (over bricks and water too)

  // Spilled bombs (a knocked-out player's unused bombs fall where they were hit)
  spillFuseTicks: 4, // 0.25 s: a spilled bomb blasts this long after the knockout

  // Reactor bomb (neutral, sits on the centre cell)
  reactorRange: 2, // blast arm length in cells when a reactor appears
  reactorGrowTicks: 180, // every 12 s its range grows by 1
  reactorMaxRange: 6, // it never grows past this
  reactorRespawnTicks: 375, // a new reactor appears 25 s after the old one blew up

  // Chain multiplier
  chainMultMinChain: 3, // bombs in a chain needed to earn the score multiplier
  chainMultTicks: 150, // multiplier lasts 10 s
  chainMultFactor: 1.5, // score factor on knockouts while active

  // Chain badge
  chainBadgeSecs: 3, // seconds the white chain-count number stays over the cell of a chain's first bomb
  chainBadgePx: 32, // px font size of that number

  // Chain leader (red ring)
  leaderBountyPoints: 5, // extra score for the player who knocks out the chain leader
  leaderHuntFactor: 2, // knockout score factor for that knocker while the hunt multiplier runs
  leaderHuntTicks: 150, // hunt multiplier lasts 10 s
  leaderUnhitTicks: 675, // 45 s as leader without being knocked out earns the bonus
  leaderUnhitPoints: 2, // score for each such 45 s

  // Score burst (particles at the scorer when its score rises)
  scoreBurstCount: 36, // particles for a gain of 1 point
  scoreBurstPerPoint: 24, // extra particles per additional point gained in the same snapshot
  scoreBurstMaxCount: 120, // cap on particles per burst
  scoreBurstSpeed: 260, // px/s launch speed
  scoreBurstLife: 1.0, // seconds
  scoreBurstSize: 5, // px particle size
  scoreBurstGravity: 520, // px/s² pulling the fountain back down
  scoreBurstGoldShare: 0.3, // share of the particles that are gold sparks

  // Sinking rings
  sinkEveryTicks: 375, // every 25 s the current outermost ring of the arena sinks into water
  sinkWarnTicks: 45, // the ring flashes a warning for the last 3 s before it sinks
  sinkMaxRings: 3, // rings that can sink per round (a 7 x 5 core island always remains)
  shoveCells: 1, // a blast's shockwave pushes a player standing just beyond an arm's tip this many cells away

  // Fuse pressure
  pressureStartSeconds: 90, // seconds into a round when fuse pressure starts (level 1)
  pressureStepSeconds: 20, // every this many seconds after the start the level rises by 1
  pressureFuseSeconds: 2, // fuse of every bomb at level 1
  pressureFuseStepSeconds: 0.25, // fuse lost per further level
  pressureFuseMinSeconds: 0.5, // fuse never gets shorter than this
  pressureRangeStep: 1, // extra blast cells per level above 1 (level 1 adds none)
  pressureTimerPx: 96, // font size of the centre-screen timer digits
  pressureTimerAlpha: 0.28, // opacity of the centre-screen timer (see-through so play stays visible)
  pressureFlashSeconds: 1.5, // how long the centre timer shows the "new level" announcement at full opacity

  // Round loop
  roundSeconds: 180,
  resultsSeconds: 5,
} as const;
