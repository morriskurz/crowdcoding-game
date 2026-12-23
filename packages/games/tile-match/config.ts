// Agent-editable. Numbers only. No imports outside @tcg/shared.
// Units: px and ticks (15 ticks = 1 s). Velocities are px per tick.
export const config = {
  tickHz: 15,
  drainSeconds: 60, // per-game drain window, Q19

  // Arena: a rectangle centred in the scene, sized for the player count at round start (it may grow
  // mid-round when players join, never shrinks mid-round except for the final squeeze).
  sceneW: 2400, // the largest arena (100 players) fits in here; rules.arena = scene
  sceneH: 1500,
  areaPerPlayer: 30000, // px² of floor per player
  aspect: 1.6, // arena width / height
  minArenaW: 880,
  minArenaH: 540,
  growPerTick: 4, // px per tick the arena grows toward its target when players join mid-round

  // Final squeeze: in the last seconds the walls close in, so nobody can hide in a corner.
  squeezeSeconds: 20,
  squeezeTo: 0.72, // share of the size left at the end

  // Colours in play: about players / playersPerColor, clamped to 2..5 (COLORS in rules.ts).
  playersPerColor: 3,
  minColors: 2,
  maxColors: 5,

  // Players (tiles)
  playerR: 20,
  moveSpeed: 6.5, // px per tick at full stick
  accel: 0.32, // share of the gap to the stick's target velocity closed per tick (snappy, a bit of glide)
  stunDrag: 0.11, // velocity lost per tick while knocked back (no control)
  stickDeadZone: 0.15,
  touchSlop: 5, // px gap that still counts as touching (separation leaves bodies exactly touching)
  pushShare: 0.5, // share of an overlap resolved per tick (soft bodies)
  wallBounce: 0.5,

  // Shove (action): a short lunge; whoever it hits is knocked back hard.
  lungeTicks: 5,
  lungeSpeed: 15, // px per tick while lunging (~75 px)
  shoveCooldownTicks: 30, // 2 s from the start of one shove to the next
  shovePower: 17, // px per tick given to whoever the lunge hits
  shoveStunTicks: 9, // ticks the shoved tile cannot steer
  autoAimRange: 140, // px: a shove without stick input aims at the nearest tile this close
  lungeRecoil: 0.25, // share of the lunge speed the shover keeps after a hit

  // Pop
  popMin: 3, // tiles of one colour touching each other to pop
  completerPoints: 3, // the tile whose contact completed the group
  extraPoints: 1, // + per member beyond popMin, to the completer
  memberPoints: 1, // every other member
  shockRadius: 150, // px around the pop centre
  shockPower: 11, // px per tick at the centre, falling off to 0 at the radius
  shockStunTicks: 6,
  respawnTicks: 15, // 1 s popped before respawning
  protectTicks: 15, // 1 s after respawn: cannot be pushed, cannot pop, passes through tiles
  popFeedTicks: 45, // pop events stay in the round entity this long (client effects)

  // Round loop
  roundSeconds: 120,
  resultsSeconds: 5,
} as const;
