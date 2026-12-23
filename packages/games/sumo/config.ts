// Agent-editable. Numbers only. No imports outside @tcg/shared.
// Units: px and ticks (15 ticks = 1 s). Velocities in px per tick.
export const config = {
  tickHz: 15,
  drainSeconds: 60, // per-game drain window, Q19

  // World: a square lava sea; the platform sits in its middle.
  arena: 1600, // px, width = height
  // Platform radius at round start = platformBase + platformPerPlayer * sqrt(players), capped.
  platformBase: 130,
  platformPerPlayer: 64,
  platformMax: 640,
  shrinkSeconds: 30, // the platform shrinks steadily during the last this many seconds
  shrinkTo: 0.4, // ... down to this share of its start radius
  duelLeadSeconds: 3, // final duel (two left): the clock jumps to shrinkSeconds + this
  lavaRing: 150, // px of lava beyond the edge that ghosts may swim in

  // Players (everyone is the same size: speed decides hits, not size)
  playerR: 16,
  colors: 12, // distinct player colours (assets.ts PALETTE); each joiner gets the least used one
  walkSpeed: 5.2, // px/tick top walking speed
  walkAccel: 1.5, // px/tick² toward the stick direction (reversing is snappy)
  walkFriction: 0.6, // px/tick² slow-down with the stick released (a little slide)
  knockDrag: 0.13, // share of speed lost per tick while faster than walking (flying after a hit)
  airControl: 0.25, // px/tick² of steering while flying
  stickDeadZone: 0.2,

  // Dash: hold action to charge, release to ram.
  chargeMin: 2, // ticks: a tap still gives the shortest dash
  chargeMax: 15, // ticks (1 s) for the strongest dash
  chargeWalk: 0.4, // walking speed share while charging (the risk of charging)
  dashMin: 10, // px/tick at the shortest charge
  dashMax: 23, // px/tick at full charge
  dashTicks: 5, // ticks a dash counts as "dashing" (low drag; hits still depend on speed only)
  dashDrag: 0.04,
  dashCooldown: 9, // ticks after a dash before the next charge can start

  // Collisions (equal masses; push = approach speed along the contact normal)
  bumpBounce: 0.25, // restitution for slow bumps (walking players shove softly)
  dashBounce: 1.05, // restitution for fast impacts (rams: big transfers, dashers bounce)
  hitMin: 4, // px/tick of transferred push that counts as a hit (credit + juice)
  creditTicks: 45, // a fall within 3 s of a hit is credited to the hitter

  // Falling and ghosts
  fallTicks: 12, // sink animation before the fallen player becomes a lava ghost
  ghostSpeed: 7.5, // px/tick (faster than walking)
  ghostAccel: 2,
  ghostReach: 32, // px a ghost's centre may reach onto the platform (one body length)
  ghostPull: 12, // px/tick outward impulse on a living player a ghost touches
  ghostCooldown: 18, // ticks before the same ghost can pull again
  assistTicks: 8, // a ghost touching someone rammed by a living rival this recently does not steal the knockout

  // Round loop
  roundSeconds: 90,
  resultsSeconds: 5,
  protectTicks: 23, // ~1.5 s of spawn protection (no collisions, ghosts cannot pull)
  lateJoinTicks: 45, // joining within the first 3 s of a round still puts you on the platform
} as const;
