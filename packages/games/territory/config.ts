// Agent-editable. Numbers only. No imports outside @tcg/shared.
// Units: cells, px and ticks (15 ticks = 1 s). The map is a square grid of `side` x `side` cells of
// `cell` px; `side` is picked at round start from the player count (see mapSide in rules.ts).
export const config = {
  tickHz: 15,
  drainSeconds: 60, // per-game drain window, Q19

  // Grid
  cell: 16, // px per cell
  subPx: 4, // px per movement sub-step (cell / subPx sub-steps per cell, collisions resolve per sub-step)
  maxSide: 200, // cells; the world (scene, arena) is maxSide x maxSide, the map sits centred inside it
  minSide: 44, // cells, smallest map (1-4 players)
  sideBase: 20, // map side = sideBase + sidePerSqrt * sqrt(players), clamped to [minSide, maxSide]
  sidePerSqrt: 17,
  regrowTicks: 75, // a player joining in the first 5 s of a round regrows the map if it got too small

  // Movement: always forward, steer with dx/dy (4 directions, never straight back)
  stepsPerTick: 2, // sub-steps per tick at normal speed (2 x 4 px = 8 px/tick = 7.5 cells/s)
  boostSteps: 4, // sub-steps per tick while boosting (15 cells/s)
  boostTicks: 12, // 0.8 s of boost
  boostCooldown: 75, // 5 s from the press until the next boost
  stickDeadZone: 0.3,

  // Land
  spawnR: 2, // spawn square = (2 * spawnR + 1)^2 cells (5 x 5)
  fadeTicks: 15, // a dead player's land stays (fading) this long, then turns neutral

  // Death / respawn
  respawnTicks: 45, // 3 s
  protectTicks: 30, // 2 s: others cannot cut your trail

  // Pickups (PICKUP_TYPES; none on day one)
  pickupEveryTicks: 150, // one new pickup every 10 s while fewer than maxPickups lie on the map
  maxPickups: 4,

  // Round loop
  roundSeconds: 180,
  resultsSeconds: 5,
} as const;
