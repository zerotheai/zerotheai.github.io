/* REFRACT 3D — Pure Optics Simulation Core (zero DOM/Three.js deps)
 * Exact 2D XZ-plane raytracing: mirrors, 50/50 splitters, dichroic filters,
 * Snell-law dispersive flint-glass prisms, baffle monoliths, and spectral sensors.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.RefractCore = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const TABLE_W = 20; // x in [-10, +10]
  const TABLE_D = 12; // z in [-6, +6]
  const HALF_W = TABLE_W / 2;
  const HALF_D = TABLE_D / 2;
  const MAX_BOUNCES = 18;
  const MAX_RAYS = 260;
  const EPS = 1e-4;
  const DEG = Math.PI / 180;

  // Spectral bitmask: R=1, G=2, B=4
  const CH_R = 1, CH_G = 2, CH_B = 4, CH_W = 7;
  const CH_META = {
    1: { id: "R", name: "Red",     hex: "#ff4852", num: 0xff4852 },
    2: { id: "G", name: "Green",   hex: "#3df5a0", num: 0x3df5a0 },
    3: { id: "Y", name: "Amber",   hex: "#ffba3b", num: 0xffba3b },
    4: { id: "B", name: "Blue",    hex: "#4c9bff", num: 0x4c9bff },
    5: { id: "M", name: "Magenta", hex: "#e85cff", num: 0xe85cff },
    6: { id: "C", name: "Cyan",    hex: "#3de8ff", num: 0x3de8ff },
    7: { id: "W", name: "White",   hex: "#f7f5ee", num: 0xf7f5ee },
  };

  // Slight artistic flint-glass dispersion (real Snell law, clean visual fan)
  const PRISM_IOR = { 1: 1.26, 2: 1.44, 4: 1.64 };

  function normAngle(deg) {
    let a = ((deg % 360) + 360) % 360;
    return a === 360 ? 0 : a;
  }

  function snapAngle(deg, step = 15) {
    return normAngle(Math.round(deg / step) * step);
  }

  function segEndpoints(cx, cz, angleDeg, halfLen) {
    const r = angleDeg * DEG;
    const vx = Math.cos(r) * halfLen;
    const vz = Math.sin(r) * halfLen;
    return { ax: cx - vx, az: cz - vz, bx: cx + vx, bz: cz + vz };
  }

  function prismVerts(cx, cz, angleDeg, radius) {
    const pts = [];
    const base = angleDeg * DEG;
    for (let i = 0; i < 3; i++) {
      const a = base + (i * 2 * Math.PI) / 3;
      pts.push({ x: cx + Math.cos(a) * radius, z: cz + Math.sin(a) * radius });
    }
    return pts;
  }

  function raySegment(ox, oz, dx, dz, ax, az, bx, bz) {
    const sx = bx - ax, sz = bz - az;
    const denom = dx * sz - dz * sx;
    if (Math.abs(denom) < 1e-9) return null;
    const qpx = ax - ox, qpz = az - oz;
    const t = (qpx * sz - qpz * sx) / denom;
    const u = (qpx * dz - qpz * dx) / denom;
    if (t < EPS || u < -1e-6 || u > 1 + 1e-6) return null;
    const len = Math.hypot(sx, sz);
    let nx = -sz / len, nz = sx / len;
    if (nx * dx + nz * dz > 0) { nx = -nx; nz = -nz; }
    return { t, u, hx: ox + dx * t, hz: oz + dz * t, nx, nz };
  }

  function rayCircle(ox, oz, dx, dz, cx, cz, r) {
    const fx = ox - cx, fz = oz - cz;
    const b = 2 * (fx * dx + fz * dz);
    const c = fx * fx + fz * fz - r * r;
    let disc = b * b - 4 * c;
    if (disc < 0) return null;
    disc = Math.sqrt(disc);
    const t1 = (-b - disc) * 0.5;
    const t2 = (-b + disc) * 0.5;
    const t = t1 > EPS ? t1 : (t2 > EPS ? t2 : -1);
    if (t < EPS) return null;
    const hx = ox + dx * t, hz = oz + dz * t;
    const nl = Math.hypot(hx - cx, hz - cz) || 1;
    return { t, hx, hz, nx: (hx - cx) / nl, nz: (hz - cz) / nl };
  }

  function rayBounds(ox, oz, dx, dz) {
    let best = Infinity;
    if (dx > 1e-9) best = Math.min(best, (HALF_W - ox) / dx);
    if (dx < -1e-9) best = Math.min(best, (-HALF_W - ox) / dx);
    if (dz > 1e-9) best = Math.min(best, (HALF_D - oz) / dz);
    if (dz < -1e-9) best = Math.min(best, (-HALF_D - oz) / dz);
    return Math.max(EPS, best);
  }

  function reflectDir(dx, dz, nx, nz) {
    const dot = dx * nx + dz * nz;
    const rx = dx - 2 * dot * nx;
    const rz = dz - 2 * dot * nz;
    const len = Math.hypot(rx, rz) || 1;
    return { dx: rx / len, dz: rz / len };
  }

  // Snell refraction: n1 -> n2; normal (nx,nz) must oppose incoming ray (dot < 0)
  function refractDir(dx, dz, nx, nz, eta) {
    const cosI = -(dx * nx + dz * nz);
    const sinT2 = eta * eta * (1 - cosI * cosI);
    if (sinT2 >= 1) return null; // Total internal reflection
    const cosT = Math.sqrt(Math.max(0, 1 - sinT2));
    const rx = eta * dx + (eta * cosI - cosT) * nx;
    const rz = eta * dz + (eta * cosI - cosT) * nz;
    const len = Math.hypot(rx, rz) || 1;
    return { dx: rx / len, dz: rz / len };
  }

  function splitMask(mask) {
    const out = [];
    if (mask & CH_R) out.push(CH_R);
    if (mask & CH_G) out.push(CH_G);
    if (mask & CH_B) out.push(CH_B);
    return out;
  }

  function maskLabel(mask) {
    const m = CH_META[mask];
    return m ? m.id : "?";
  }

  function maskComponents(mask) {
    const parts = [];
    if (mask & CH_R) parts.push("R");
    if (mask & CH_G) parts.push("G");
    if (mask & CH_B) parts.push("B");
    return parts.join("+") || "—";
  }

  // Trace complete optical state given level definition + live piece angles
  function traceOptics(level, pieceAngles) {
    const segments = [];
    const impacts = [];
    const sensorHits = {};
    for (const s of level.sensors) sensorHits[s.id] = { mask: 0, power: 0, rays: 0, matched: false, over: false };

    const pieces = level.pieces.map(p => ({
      ...p,
      angle: pieceAngles && pieceAngles[p.id] !== undefined ? pieceAngles[p.id] : p.startAngle,
    }));

    const queue = [];
    for (const em of level.emitters) {
      const r = em.angle * DEG;
      const dx = Math.cos(r), dz = Math.sin(r);
      // Launch slightly in front of emitter barrel aperture
      queue.push({
        ox: em.x + dx * 0.58,
        oz: em.z + dz * 0.58,
        dx, dz,
        mask: em.mask,
        power: 1.0,
        depth: 0,
        inside: null,
      });
    }

    let rayCount = 0;
    while (queue.length > 0 && rayCount < MAX_RAYS) {
      const ray = queue.shift();
      rayCount++;
      if (!ray.mask || ray.power < 0.08 || ray.depth > MAX_BOUNCES) continue;

      let best = { t: rayBounds(ray.ox, ray.oz, ray.dx, ray.dz), kind: "bound", hx: 0, hz: 0, nx: 0, nz: 0, obj: null };
      best.hx = ray.ox + ray.dx * best.t;
      best.hz = ray.oz + ray.dz * best.t;

      // Check baffles (absorbing cylinders)
      for (const b of level.baffles || []) {
        const hit = rayCircle(ray.ox, ray.oz, ray.dx, ray.dz, b.x, b.z, b.r || 0.52);
        if (hit && hit.t < best.t) {
          best = { ...hit, kind: "baffle", obj: b };
        }
      }

      // Check sensors (photodiode domes — absorb hit beams & collect spectral mask)
      for (const s of level.sensors) {
        const hit = rayCircle(ray.ox, ray.oz, ray.dx, ray.dz, s.x, s.z, s.r || 0.62);
        if (hit && hit.t < best.t) {
          best = { ...hit, kind: "sensor", obj: s };
        }
      }

      // Check optical pieces
      for (const p of pieces) {
        if (p.type === "mirror" || p.type === "splitter" || p.type === "filter") {
          const ep = segEndpoints(p.x, p.z, p.angle, p.halfLen || 0.88);
          const hit = raySegment(ray.ox, ray.oz, ray.dx, ray.dz, ep.ax, ep.az, ep.bx, ep.bz);
          if (hit && hit.t < best.t) {
            best = { ...hit, kind: p.type, obj: p };
          }
        } else if (p.type === "prism") {
          const vs = prismVerts(p.x, p.z, p.angle, p.radius || 1.05);
          for (let e = 0; e < 3; e++) {
            const a = vs[e], b = vs[(e + 1) % 3];
            const hit = raySegment(ray.ox, ray.oz, ray.dx, ray.dz, a.x, a.z, b.x, b.z);
            if (hit && hit.t < best.t) {
              best = { ...hit, kind: "prism", obj: p, face: e };
            }
          }
        }
      }

      segments.push({
        ax: ray.ox, az: ray.oz,
        bx: best.hx, bz: best.hz,
        mask: ray.mask,
        power: ray.power,
        inside: !!ray.inside,
        kind: best.kind,
      });

      if (best.kind === "bound") continue;

      if (best.kind === "baffle") {
        impacts.push({ x: best.hx, z: best.hz, mask: ray.mask, kind: "baffle" });
        continue;
      }

      if (best.kind === "sensor") {
        const st = sensorHits[best.obj.id];
        st.mask |= ray.mask;
        st.power += ray.power;
        st.rays += 1;
        impacts.push({ x: best.hx, z: best.hz, mask: ray.mask, kind: "sensor" });
        continue;
      }

      if (best.kind === "mirror") {
        impacts.push({ x: best.hx, z: best.hz, mask: ray.mask, kind: "mirror" });
        const rd = reflectDir(ray.dx, ray.dz, best.nx, best.nz);
        queue.push({
          ox: best.hx + best.nx * 0.015,
          oz: best.hz + best.nz * 0.015,
          dx: rd.dx, dz: rd.dz,
          mask: ray.mask,
          power: ray.power * 0.96,
          depth: ray.depth + 1,
          inside: null,
        });
        continue;
      }

      if (best.kind === "splitter") {
        impacts.push({ x: best.hx, z: best.hz, mask: ray.mask, kind: "splitter" });
        const rd = reflectDir(ray.dx, ray.dz, best.nx, best.nz);
        const subPow = Math.max(0.45, ray.power * 0.72);
        // Reflected branch
        queue.push({
          ox: best.hx + best.nx * 0.015,
          oz: best.hz + best.nz * 0.015,
          dx: rd.dx, dz: rd.dz,
          mask: ray.mask,
          power: subPow,
          depth: ray.depth + 1,
          inside: null,
        });
        // Transmitted branch
        queue.push({
          ox: best.hx + ray.dx * 0.025,
          oz: best.hz + ray.dz * 0.025,
          dx: ray.dx, dz: ray.dz,
          mask: ray.mask,
          power: subPow,
          depth: ray.depth + 1,
          inside: null,
        });
        continue;
      }

      if (best.kind === "filter") {
        const pass = ray.mask & best.obj.filterMask;
        impacts.push({ x: best.hx, z: best.hz, mask: pass || ray.mask, kind: pass ? "filter" : "baffle" });
        if (pass) {
          queue.push({
            ox: best.hx + ray.dx * 0.025,
            oz: best.hz + ray.dz * 0.025,
            dx: ray.dx, dz: ray.dz,
            mask: pass,
            power: ray.power * 0.96,
            depth: ray.depth + 1,
            inside: null,
          });
        }
        continue;
      }

      if (best.kind === "prism") {
        const entering = ray.inside !== best.obj.id;
        const channels = splitMask(ray.mask);
        impacts.push({ x: best.hx, z: best.hz, mask: ray.mask, kind: "prism" });
        for (const ch of channels) {
          const nPrism = PRISM_IOR[ch];
          const eta = entering ? (1.0 / nPrism) : nPrism;
          const refr = refractDir(ray.dx, ray.dz, best.nx, best.nz, eta);
          if (refr) {
            queue.push({
              ox: best.hx - best.nx * 0.016,
              oz: best.hz - best.nz * 0.016,
              dx: refr.dx, dz: refr.dz,
              mask: ch,
              power: ray.power * (entering ? 0.95 : 0.98),
              depth: ray.depth + 1,
              inside: entering ? best.obj.id : null,
            });
          } else {
            // Total internal reflection inside glass
            const refl = reflectDir(ray.dx, ray.dz, best.nx, best.nz);
            queue.push({
              ox: best.hx + best.nx * 0.016,
              oz: best.hz + best.nz * 0.016,
              dx: refl.dx, dz: refl.dz,
              mask: ch,
              power: ray.power * 0.9,
              depth: ray.depth + 1,
              inside: ray.inside,
            });
          }
        }
      }
    }

    let litCount = 0;
    for (const s of level.sensors) {
      const st = sensorHits[s.id];
      st.matched = st.mask === s.needMask;
      st.over = st.mask !== 0 && !st.matched;
      if (st.matched) litCount++;
    }

    return {
      segments,
      impacts,
      sensorHits,
      litCount,
      totalSensors: level.sensors.length,
      solved: litCount === level.sensors.length && level.sensors.length > 0,
      rayCount,
    };
  }

  // ── 8 HANDCRAFTED, SOLVER-VERIFIED SECTORS ─────────────────────────
  const LEVELS = [
    {
      id: 1,
      name: "First Bounce",
      hint: "Swing the brass mirrors to steer the white beam around the baffle.",
      emitters: [{ id: "e1", x: -8.0, z: 2.5, angle: 0, mask: CH_W }],
      baffles: [{ x: 0.0, z: 2.5, r: 0.66 }],
      sensors: [{ id: "s1", x: 7.5, z: 2.5, r: 0.68, needMask: CH_W }],
      pieces: [
        { id: "m1", type: "mirror", x: -3.5, z: 2.5,  startAngle: 120, solveAngle: 135, halfLen: 0.92 },
        { id: "m2", type: "mirror", x: -3.5, z: -2.5, startAngle: 15,  solveAngle: 135, halfLen: 0.92 },
        { id: "m3", type: "mirror", x: 3.5,  z: -2.5, startAngle: 0,   solveAngle: 45,  halfLen: 0.92 },
        { id: "m4", type: "mirror", x: 3.5,  z: 2.5,  startAngle: 150, solveAngle: 45,  halfLen: 0.92 },
      ],
    },
    {
      id: 2,
      name: "Half-Silver",
      hint: "The cyan 50/50 pellicle passes half the beam straight through and reflects half.",
      emitters: [{ id: "e1", x: -8.2, z: -1.4, angle: 0, mask: CH_W }],
      baffles: [{ x: 2.5, z: 1.5, r: 0.58 }],
      sensors: [
        { id: "s1", x: 7.8, z: -1.4, r: 0.68, needMask: CH_W },
        { id: "s2", x: 7.8, z: 3.6,  r: 0.68, needMask: CH_W },
      ],
      pieces: [
        { id: "sp1", type: "splitter", x: -2.5, z: -1.4, startAngle: 15,  solveAngle: 45, halfLen: 0.92 },
        { id: "m1",  type: "mirror",   x: -2.5, z: 3.6,  startAngle: 165, solveAngle: 45, halfLen: 0.92 },
      ],
    },
    {
      id: 3,
      name: "Dichroic Cross",
      hint: "Filters pass one color band. Feed each dome only what it asks for.",
      emitters: [{ id: "e1", x: -8.2, z: 2.2, angle: 0, mask: CH_W }],
      baffles: [{ x: 0.5, z: 0.0, r: 0.62 }, { x: 0.5, z: -4.4, r: 0.52 }],
      sensors: [
        { id: "s1", x: 7.8, z: 2.2,  r: 0.68, needMask: CH_R },
        { id: "s2", x: 7.8, z: -2.2, r: 0.68, needMask: CH_B },
      ],
      pieces: [
        { id: "sp1", type: "splitter", x: -4.2, z: 2.2,  startAngle: 90,  solveAngle: 135, halfLen: 0.92 },
        { id: "m1",  type: "mirror",   x: -4.2, z: -2.2, startAngle: 165, solveAngle: 135, halfLen: 0.92 },
        { id: "f1",  type: "filter", filterMask: CH_R, x: 4.2, z: 2.2,  startAngle: 90, solveAngle: 90, locked: true, halfLen: 0.92 },
        { id: "f2",  type: "filter", filterMask: CH_B, x: 4.2, z: -2.2, startAngle: 90, solveAngle: 90, locked: true, halfLen: 0.92 },
      ],
    },
    {
      id: 4,
      name: "Additive Alchemy",
      hint: "Merge pure Red and pure Green inside the Amber dome (R+G).",
      emitters: [{ id: "e1", x: -8.2, z: 0.0, angle: 0, mask: CH_W }],
      baffles: [{ x: 0.6, z: 0.0, r: 0.72 }],
      sensors: [
        { id: "s1", x: 6.4, z: 0.0, r: 0.74, needMask: CH_R | CH_G },
      ],
      pieces: [
        { id: "sp1", type: "splitter", x: -4.4, z: 0.0,  startAngle: 15,  solveAngle: 135, halfLen: 0.92 },
        { id: "m1",  type: "mirror",   x: -4.4, z: -3.2, startAngle: 105, solveAngle: 135, halfLen: 0.92 },
        { id: "f1",  type: "filter", filterMask: CH_R, x: 0.6, z: -3.2, startAngle: 90, solveAngle: 90, locked: true, halfLen: 0.88 },
        { id: "m2",  type: "mirror",   x: 6.4,  z: -3.2, startAngle: 15,  solveAngle: 45,  halfLen: 0.92 },
        { id: "sp2", type: "splitter", x: -1.8, z: 0.0,  startAngle: 45,  solveAngle: 45,  locked: true, halfLen: 0.85 },
        { id: "m3",  type: "mirror",   x: -1.8, z: 3.2,  startAngle: 135, solveAngle: 45,  halfLen: 0.92 },
        { id: "f2",  type: "filter", filterMask: CH_G, x: 2.0, z: 3.2,  startAngle: 90, solveAngle: 90, locked: true, halfLen: 0.88 },
        { id: "m4",  type: "mirror",   x: 6.4,  z: 3.2,  startAngle: 15,  solveAngle: 135, halfLen: 0.92 },
      ],
    },
    {
      id: 5,
      name: "Newton's Wedge",
      hint: "White light fans into R, G, and B inside flint glass. Align the prism and catch mirror.",
      emitters: [{ id: "e1", x: -8.0, z: 2.9, angle: -30, mask: CH_W }],
      baffles: [{ x: 0.8, z: -3.8, r: 0.56 }],
      sensors: [
        { id: "s1", x: 7.4, z: -4.2, r: 0.74, needMask: CH_R },
        { id: "s2", x: 7.4, z: 1.1,  r: 0.74, needMask: CH_G },
        { id: "s3", x: 7.4, z: 4.1,  r: 0.74, needMask: CH_B },
      ],
      pieces: [
        { id: "p1", type: "prism",  x: -3.0, z: 0.15,  startAngle: 225, solveAngle: 270, radius: 1.4 },
        { id: "m1", type: "mirror", x: 7.4,  z: -1.31, startAngle: 15,  solveAngle: 135, halfLen: 0.96 },
      ],
    },
    {
      id: 6,
      name: "Twin Sources",
      hint: "Route Red from the top-left and Cyan from the bottom-left so both beams cross cleanly.",
      emitters: [
        { id: "e1", x: -8.2, z: -3.2, angle: 0, mask: CH_R },
        { id: "e2", x: -8.2, z: 3.2,  angle: 0, mask: CH_W },
      ],
      baffles: [{ x: 4.0, z: 0.0, r: 0.68 }],
      sensors: [
        { id: "s1", x: 7.8, z: 3.2,  r: 0.72, needMask: CH_R },
        { id: "s2", x: 7.8, z: -3.2, r: 0.72, needMask: CH_G | CH_B },
      ],
      pieces: [
        { id: "m1", type: "mirror", x: -2.0, z: -3.2, startAngle: 15,  solveAngle: 30,  halfLen: 0.92 },
        { id: "m2", type: "mirror", x: 1.7,  z: 3.2,  startAngle: 150, solveAngle: 30,  halfLen: 0.92 },
        { id: "m3", type: "mirror", x: -2.0, z: 3.2,  startAngle: 165, solveAngle: 150, halfLen: 0.92 },
        { id: "m4", type: "mirror", x: 1.7,  z: -3.2, startAngle: 0,   solveAngle: 150, halfLen: 0.92 },
        { id: "f1", type: "filter", filterMask: CH_G | CH_B, x: 4.8, z: -3.2, startAngle: 90, solveAngle: 90, locked: true, halfLen: 0.88 },
      ],
    },
    {
      id: 7,
      name: "Spectral Loom",
      hint: "Disperse white light through the wedge, divert Green north, and fuse Red + Blue into Magenta.",
      emitters: [{ id: "e1", x: -8.0, z: 2.9, angle: -30, mask: CH_W }],
      baffles: [{ x: -1.8, z: -4.2, r: 0.56 }],
      sensors: [
        { id: "s1", x: 5.8, z: 1.2,  r: 0.78, needMask: CH_R | CH_B },
        { id: "s2", x: 1.5, z: -3.6, r: 0.74, needMask: CH_G },
      ],
      pieces: [
        { id: "p1", type: "prism",  x: -3.0, z: 0.15,  startAngle: 240, solveAngle: 270, radius: 1.4 },
        { id: "m1", type: "mirror", x: 1.5,  z: 0.66,  startAngle: 15,  solveAngle: 135, halfLen: 0.88 },
        { id: "m2", type: "mirror", x: 5.8,  z: -1.06, startAngle: 15,  solveAngle: 45,  halfLen: 0.96 },
        { id: "m3", type: "mirror", x: 5.8,  z: 3.49,  startAngle: 15,  solveAngle: 150, halfLen: 0.96 },
      ],
    },
    {
      id: 8,
      name: "Grand Observatory",
      hint: "Two sources, splitters, and dichroic filters. Light Red, Amber, and Cyan simultaneously.",
      emitters: [
        { id: "e1", x: -8.4, z: -2.8, angle: 0, mask: CH_W },
        { id: "e2", x: -8.4, z: 3.2,  angle: 0, mask: CH_B },
      ],
      baffles: [{ x: 0.2, z: -4.8, r: 0.5 }],
      sensors: [
        { id: "s1", x: 7.8, z: -2.8, r: 0.7, needMask: CH_R },
        { id: "s2", x: 7.8, z: 0.2,  r: 0.7, needMask: CH_R | CH_G },
        { id: "s3", x: 7.8, z: 3.2,  r: 0.7, needMask: CH_G | CH_B },
      ],
      pieces: [
        { id: "sp1", type: "splitter", x: -4.2, z: -2.8, startAngle: 0,   solveAngle: 45,  halfLen: 0.92 },
        { id: "f1",  type: "filter", filterMask: CH_R, x: 2.4, z: -2.8, startAngle: 90, solveAngle: 90, locked: true, halfLen: 0.88 },
        { id: "m1",  type: "mirror",   x: -4.2, z: 0.2,  startAngle: 165, solveAngle: 45,  halfLen: 0.92 },
        { id: "sp2", type: "splitter", x: -1.4, z: 0.2,  startAngle: 15,  solveAngle: 45,  halfLen: 0.92 },
        { id: "f2",  type: "filter", filterMask: CH_R | CH_G, x: 3.0, z: 0.2, startAngle: 90, solveAngle: 90, locked: true, halfLen: 0.88 },
        { id: "f3",  type: "filter", filterMask: CH_G, x: -1.4, z: 1.8, startAngle: 0, solveAngle: 0, locked: true, halfLen: 0.88 },
        { id: "sp3", type: "splitter", x: -1.4, z: 3.2,  startAngle: 15,  solveAngle: 45,  halfLen: 0.92 },
      ],
    },
  ];

  return {
    TABLE_W, TABLE_D, HALF_W, HALF_D,
    CH_R, CH_G, CH_B, CH_W, CH_META, PRISM_IOR,
    normAngle, snapAngle, segEndpoints, prismVerts,
    splitMask, maskLabel, maskComponents,
    traceOptics, LEVELS,
  };
});
