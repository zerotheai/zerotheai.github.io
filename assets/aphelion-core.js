// APHELION v0.1 — pure corridor generator & collision math (shared by browser game + Node verifier)
export const FLIGHT_BOUNDS = Object.freeze({
  minX: -12.0,
  maxX: 12.0,
  minY: 2.3,
  maxY: 10.2,
});

export const SHIP_RADIUS = 1.05;
export const GRAZE_MARGIN = 1.45;
export const GATE_RADIUS = 3.05;
export const APEX_GATE_RADIUS = 2.65;

export function makeRng(seed = 20261228) {
  let s = (seed >>> 0) || 1;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

export function sectorFromDistance(dist) {
  if (dist < 1400) return 1;
  if (dist < 3200) return 2;
  if (dist < 5600) return 3;
  return 4 + Math.floor((dist - 5600) / 2800);
}

export function baseSpeedFor(dist, overdrive = false) {
  const sector = sectorFromDistance(dist);
  const start = overdrive ? 76 : 56;
  const max = overdrive ? 118 : 98;
  return Math.min(max, start + dist * 0.0048 + (sector - 1) * 2.2);
}

/**
 * Generates one wave centered around a guaranteed safe lane and returns
 * { gate, pillars: [{ x, y, w, h, d, swayAmp, swaySpeed, swayPhase, kind }] }
 */
export function buildWave(index, dist, rng) {
  const sector = sectorFromDistance(dist);
  const laneOptions = [-8.2, -4.1, 0, 4.1, 8.2];
  // Opening 3 waves are welcoming & teach banking right away
  let safeX;
  if (index === 0) safeX = 0;
  else if (index === 1) safeX = -4.2;
  else if (index === 2) safeX = 4.2;
  else {
    safeX = laneOptions[Math.floor(rng() * laneOptions.length)];
    safeX += (rng() - 0.5) * 1.4;
  }
  safeX = clamp(safeX, -9.2, 9.2);

  const safeY = index < 2
    ? 5.3 + index * 0.4
    : clamp(3.9 + rng() * 4.7, 3.6, 8.8);

  const isApex = index >= 4 && (index % 5 === 4 || (sector >= 2 && rng() < 0.16));
  const gateRadius = isApex ? APEX_GATE_RADIUS : GATE_RADIUS;
  const gateSwayAmp = (index >= 6 && sector >= 2 && rng() < (0.28 + Math.min(0.28, sector * 0.06)))
    ? clamp(1.1 + rng() * 1.4, 1.0, 2.5)
    : 0;

  const gate = {
    x: safeX,
    y: safeY,
    radius: gateRadius,
    apex: isApex,
    swayAmp: gateSwayAmp,
    swaySpeed: 0.75 + rng() * 0.65,
    swayPhase: rng() * Math.PI * 2,
  };

  // Place coral monoliths while strictly preserving a generous clearance corridor around the gate path
  const pillars = [];
  const desiredPillars = index === 0 ? 1
    : index === 1 ? 2
    : Math.min(5, 2 + Math.floor(rng() * 2) + (sector >= 2 ? 1 : 0) + (sector >= 4 ? 1 : 0));

  const minClearX = gateRadius + 2.35 + gateSwayAmp; // ensures full gate sway stays unobstructed

  let attempts = 0;
  while (pillars.length < desiredPillars && attempts < 40) {
    attempts++;
    const isArchBar = sector >= 2 && rng() < 0.22 && pillars.every(p => p.kind !== 'bar');

    if (isArchBar) {
      // Horizontal overhead or low beam leaving clear vertical space >= 5.2m around safeY
      const highBar = safeY < 6.4;
      const h = 2.0 + rng() * 1.0;
      const y = highBar
        ? Math.max(safeY + gateRadius + h * 0.5 + 1.5, 9.5)
        : Math.min(safeY - gateRadius - h * 0.5 - 1.4, 2.4);
      if (y < 1.2 || y > 12.2) continue;
      const w = 8.0 + rng() * 5.0;
      const x = clamp(safeX + (rng() - 0.5) * 4.0, -9.0, 9.0);
      pillars.push({
        x, y, w, h, d: 2.0,
        kind: 'bar',
        swayAmp: 0,
        swaySpeed: 0,
        swayPhase: 0,
      });
      continue;
    }

    const w = 1.9 + rng() * 1.45;
    const h = 11.5 + rng() * 5.0; // dramatic tall monolith rising out of the deck
    const x = -13.0 + rng() * 26.0;
    const y = h * 0.5 - 0.2;

    // Never crowd the safe gate lane
    if (Math.abs(x - safeX) < (minClearX + w * 0.5 - 0.8)) continue;
    // Keep spacing readable between pillars
    if (pillars.some(p => p.kind === 'tower' && Math.abs(p.x - x) < (p.w + w) * 0.5 + 1.6)) continue;

    // Small lateral patrol on Sector 3+ towers only if they stay outside safe corridor
    let swayAmp = 0;
    if (sector >= 3 && rng() < 0.35) {
      const distToSafe = Math.abs(x - safeX) - (minClearX + w * 0.5 - 0.8);
      if (distToSafe > 1.2) swayAmp = Math.min(2.2, distToSafe - 0.3);
    }

    pillars.push({
      x, y, w, h, d: 2.2 + rng() * 0.9,
      kind: 'tower',
      swayAmp,
      swaySpeed: 0.9 + rng() * 0.7,
      swayPhase: rng() * Math.PI * 2,
    });
  }

  return { gate, pillars, sector };
}

/**
 * Axis-aligned box vs sphere distance check in X-Y plane (when Z slab overlaps)
 * Returns { hit: boolean, graze: boolean, dist: number }
 */
export function checkPillarCollision(sx, sy, sz, pCenterX, pCenterY, pCenterZ, w, h, d, radius = SHIP_RADIUS) {
  const halfD = d * 0.5 + radius * 0.65;
  if (Math.abs(sz - pCenterZ) > halfD) {
    return { hit: false, graze: false, dist: Infinity };
  }
  const dx = Math.max(Math.abs(sx - pCenterX) - w * 0.5, 0);
  const dy = Math.max(Math.abs(sy - pCenterY) - h * 0.5, 0);
  const dist = Math.hypot(dx, dy);
  return {
    hit: dist < radius,
    graze: dist >= radius && dist < (radius + GRAZE_MARGIN),
    dist,
  };
}
