// Agent-editable. Numbers only. No imports outside @tcg/shared.
// Units: px and ticks (15 ticks = 1 s). The maze is a grid of `cell` px cells; speeds are px per tick
// and should stay whole numbers so positions stay on whole pixels (exact grid alignment).
export const config = {
  tickHz: 15,
  drainSeconds: 60, // per-game drain window, Q19

  // Maze. Size grows with the players in the room when a round starts:
  // cells ≈ mazeBaseCells + mazeCellsPerPlayer * players, cols ≈ rows * mazeAspect.
  // cols is always 3 mod 4 (so the mirror axis is a corridor column), rows always odd.
  cell: 32,
  mazeBaseCells: 200,
  mazeCellsPerPlayer: 20,
  mazeAspect: 1.45,
  minCols: 23,
  maxCols: 63,
  minRows: 15,
  maxRows: 45,
  loopChance: 0.3, // share of inner walls knocked out after the maze is carved (more = more open)
  tunnelRows: 1, // wrap-around tunnels per maze (+1 per 20 rows)

  // Players
  playerR: 11,
  stickDeadZone: 0.3,
  hunterSpeed: 6, // px/tick (~2.8 cells/s)
  runnerSpeed: 8, // px/tick
  scaredSpeed: 4, // hunters while scared by a power orb

  // Action button. One field (cd) per player: action sets cd to the cooldown; the boost runs while
  // cd > cooldown - boostTicks.
  dashSpeed: 16, // runner dash
  dashTicks: 5,
  dashCooldown: 45, // 3 s
  sprintSpeed: 9, // hunter sprint (as fast as the runner)
  sprintTicks: 15, // 1 s
  sprintCooldown: 105, // 7 s

  // Roles
  playersPerRunner: 25, // one runner per this many players (at least 1)
  catchDist: 20, // px between centres for a catch / an eat
  protectTicks: 45, // 3 s of protection for a new runner (hunters pass through)
  hunterSpawnDist: 7, // cells: a hunter (old runner) respawns at least this far from every runner

  // Pellets and power-ups
  pelletScore: 1,
  eatScore: 10, // runner eats a scared hunter
  regrowEvery: 8, // ticks between two pellets growing back (per runner)
  regrowAway: 4, // cells: pellets never grow back this close to a runner
  orbPairs: 1, // pairs of power-up spots per maze (mirrored left/right) ...
  playersPerOrbPair: 20, // ... plus one pair per this many players
  orbRegrowTicks: 450, // 30 s until an eaten power-up grows back at its spot
  frightTicks: 75, // 5 s of scared hunters
  eatenTicks: 45, // 3 s an eaten hunter waits in the pen

  // Round loop
  roundSeconds: 180,
  resultsSeconds: 5,
} as const;
