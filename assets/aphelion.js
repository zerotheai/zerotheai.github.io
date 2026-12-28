import * as THREE from "./vendor/three/three.module.min.js";
import {
  FLIGHT_BOUNDS,
  SHIP_RADIUS,
  makeRng,
  clamp,
  sectorFromDistance,
  baseSpeedFor,
  buildWave,
  checkPillarCollision,
} from "./aphelion-core.js";

const STORAGE_KEY = "zero_aphelion_best_v1";
const WAVE_SPACING = 88;
const ACTIVE_WAVES = 7;
const PARTICLE_COUNT = 260;
const STREAK_COUNT = 130;
const TRAIL_POINTS = 30;
const SHOCKWAVE_COUNT = 6;
const RIDGE_SEGMENTS = 9;
const RIDGE_SPAN = 64;

// Cosmetic sector palettes (smoothly lerped as sector advances; ?theme=s1..s4 optional preview)
const SECTOR_PALETTES = [
  {
    name: "PERIHELION DUSK",
    zenith: [0.024, 0.036, 0.068],
    mid: [0.095, 0.125, 0.215],
    horizonA: [0.42, 0.17, 0.18],
    horizonB: [0.78, 0.42, 0.20],
    band: [0.95, 0.46, 0.20],
    corona: [1.0, 0.72, 0.34],
    disc: [1.0, 0.92, 0.74],
    fog: 0x1b1521,
    rail: 0x3df5a8,
    accentHex: "#3df5a8",
    hemiSky: 0x769ad0,
    hemiGround: 0x7c3e26,
    sunLight: 0xffcb84,
    rimLight: 0x5ae8c8,
    ridgeBase: 0x191d28,
    ridgeEmissive: 0x241418,
  },
  {
    name: "OZONE ZENITH",
    zenith: [0.014, 0.044, 0.088],
    mid: [0.052, 0.175, 0.245],
    horizonA: [0.11, 0.36, 0.44],
    horizonB: [0.26, 0.64, 0.66],
    band: [0.28, 0.88, 0.82],
    corona: [0.68, 0.96, 0.92],
    disc: [0.90, 0.99, 0.96],
    fog: 0x101f2b,
    rail: 0x4cf2e0,
    accentHex: "#4cf2e0",
    hemiSky: 0x6cd8e8,
    hemiGround: 0x1f3d4d,
    sunLight: 0xd0fff4,
    rimLight: 0x53d8ff,
    ridgeBase: 0x131f2a,
    ridgeEmissive: 0x0b1f27,
  },
  {
    name: "CINDER MERIDIAN",
    zenith: [0.052, 0.022, 0.032],
    mid: [0.19, 0.072, 0.086],
    horizonA: [0.52, 0.16, 0.12],
    horizonB: [0.88, 0.34, 0.15],
    band: [1.0, 0.44, 0.16],
    corona: [1.0, 0.68, 0.30],
    disc: [1.0, 0.92, 0.72],
    fog: 0x261215,
    rail: 0xffca58,
    accentHex: "#ffca58",
    hemiSky: 0xd98468,
    hemiGround: 0x5c2219,
    sunLight: 0xffb878,
    rimLight: 0xff9258,
    ridgeBase: 0x23171b,
    ridgeEmissive: 0x33120e,
  },
  {
    name: "APHELION VOID",
    zenith: [0.034, 0.020, 0.074],
    mid: [0.118, 0.072, 0.225],
    horizonA: [0.34, 0.16, 0.36],
    horizonB: [0.68, 0.34, 0.52],
    band: [0.76, 0.44, 0.96],
    corona: [0.95, 0.76, 1.0],
    disc: [0.98, 0.94, 1.0],
    fog: 0x1a132c,
    rail: 0x7bf5ff,
    accentHex: "#7bf5ff",
    hemiSky: 0x9b82e8,
    hemiGround: 0x3f1f48,
    sunLight: 0xebd0ff,
    rimLight: 0x7bf5ff,
    ridgeBase: 0x1b152a,
    ridgeEmissive: 0x201130,
  },
];

function paletteForSector(sector) {
  return SECTOR_PALETTES[(Math.max(1, sector) - 1) % SECTOR_PALETTES.length];
}

function readThemeOverride() {
  try {
    const q = new URLSearchParams(window.location.search).get("theme");
    if (!q) return 0;
    const m = /^s?([1-4])$/i.exec(q.trim());
    return m ? Number(m[1]) : 0;
  } catch {
    return 0;
  }
}

// Procedural Canvas Textures (zero external assets)
function makeGlowTexture(inner = "rgba(255,255,255,1)", mid = "rgba(61,245,168,0.45)") {
  const c = document.createElement("canvas");
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext("2d");
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0.0, inner);
  g.addColorStop(0.22, mid);
  g.addColorStop(0.55, mid.replace(/[\d.]+\)$/, "0.12)"));
  g.addColorStop(1.0, "rgba(0,0,0,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeGateApertureTexture(hex = "61,245,168") {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext("2d");
  const g = ctx.createRadialGradient(128, 128, 22, 128, 128, 124);
  g.addColorStop(0.0, "rgba(" + hex + ", 0.04)");
  g.addColorStop(0.58, "rgba(" + hex + ", 0.16)");
  g.addColorStop(0.76, "rgba(" + hex + ", 0.60)");
  g.addColorStop(0.84, "rgba(255,255,255,0.65)");
  g.addColorStop(0.92, "rgba(" + hex + ", 0.22)");
  g.addColorStop(1.0, "rgba(0,0,0,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeDeckTexture() {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext("2d");

  ctx.fillStyle = "#0a1017";
  ctx.fillRect(0, 0, 512, 512);

  for (let i = 0; i < 64; i++) {
    ctx.fillStyle = i % 2 === 0 ? "rgba(255,255,255,0.015)" : "rgba(0,0,0,0.09)";
    ctx.fillRect(0, i * 8, 512, 4);
  }

  ctx.strokeStyle = "rgba(130, 165, 190, 0.15)";
  ctx.lineWidth = 2;
  for (let x = 0; x <= 512; x += 64) {
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, 512); ctx.stroke();
  }
  for (let y = 0; y <= 512; y += 64) {
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(512, y); ctx.stroke();
  }

  ctx.strokeStyle = "rgba(200, 162, 86, 0.44)";
  ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(0, 256); ctx.lineTo(512, 256); ctx.stroke();

  ctx.strokeStyle = "rgba(61, 245, 168, 0.36)";
  ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(256, 0); ctx.lineTo(256, 512); ctx.stroke();

  ctx.fillStyle = "rgba(200, 162, 86, 0.40)";
  for (let x = 64; x < 512; x += 128) {
    for (let y = 64; y < 512; y += 128) {
      ctx.fillRect(x - 3, y - 3, 6, 6);
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(16, 26);
  tex.anisotropy = 4;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeChevronStripTexture(hex = "#3df5a8") {
  const c = document.createElement("canvas");
  c.width = 64;
  c.height = 512;
  const ctx = c.getContext("2d");
  ctx.clearRect(0, 0, 64, 512);
  ctx.strokeStyle = hex;
  ctx.lineWidth = 6;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (let y = 24; y < 512; y += 64) {
    ctx.globalAlpha = 0.85;
    ctx.beginPath();
    ctx.moveTo(10, y + 20);
    ctx.lineTo(32, y);
    ctx.lineTo(54, y + 20);
    ctx.stroke();
    ctx.globalAlpha = 0.25;
    ctx.beginPath();
    ctx.moveTo(16, y + 38);
    ctx.lineTo(32, y + 24);
    ctx.lineTo(48, y + 38);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 10);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeLaneBeaconTexture(hex = "61,245,168") {
  const c = document.createElement("canvas");
  c.width = 128;
  c.height = 256;
  const ctx = c.getContext("2d");
  const g = ctx.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0.0, "rgba(" + hex + ", 0.0)");
  g.addColorStop(0.55, "rgba(" + hex + ", 0.28)");
  g.addColorStop(0.92, "rgba(" + hex + ", 0.72)");
  g.addColorStop(1.0, "rgba(" + hex + ", 0.0)");
  ctx.fillStyle = g;
  ctx.fillRect(28, 0, 72, 256);

  ctx.strokeStyle = "rgba(255,255,255,0.65)";
  ctx.lineWidth = 4;
  for (let y = 76; y <= 216; y += 44) {
    ctx.globalAlpha = (y / 256) * 0.78;
    ctx.beginPath();
    ctx.moveTo(36, y + 18);
    ctx.lineTo(64, y);
    ctx.lineTo(92, y + 18);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeMonolithTexture() {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 512;
  const ctx = c.getContext("2d");

  const grad = ctx.createLinearGradient(0, 0, 0, 512);
  grad.addColorStop(0, "#242834");
  grad.addColorStop(0.5, "#171c25");
  grad.addColorStop(1, "#10141c");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 512);

  ctx.strokeStyle = "rgba(255, 118, 92, 0.34)";
  ctx.lineWidth = 6;
  ctx.strokeRect(12, 12, 232, 488);

  const drawBand = (y0, h) => {
    ctx.save();
    ctx.beginPath();
    ctx.rect(16, y0, 224, h);
    ctx.clip();
    ctx.fillStyle = "#31181c";
    ctx.fillRect(16, y0, 224, h);
    ctx.fillStyle = "#ff5c47";
    for (let x = -80; x < 340; x += 36) {
      ctx.beginPath();
      ctx.moveTo(x, y0 + h);
      ctx.lineTo(x + 18, y0 + h);
      ctx.lineTo(x + 48, y0);
      ctx.lineTo(x + 30, y0);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  };
  drawBand(36, 38);
  drawBand(238, 30);
  drawBand(420, 40);

  ctx.fillStyle = "rgba(220, 178, 96, 0.52)";
  for (let y = 112; y < 400; y += 52) {
    if (y > 225 && y < 280) continue;
    ctx.fillRect(36, y, 184, 5);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// Sculpted faceted canyon ridge segment (left/right parallax silhouettes)
function buildRidgeSegment(side, segIdx, ridgeMat, rimLineMat, beaconTex) {
  const group = new THREE.Group();
  const width = 92;
  const depth = RIDGE_SPAN;
  const segX = 12;
  const segZ = 8;
  const geo = new THREE.PlaneGeometry(width, depth, segX, segZ);
  geo.rotateX(-Math.PI / 2);

  const pos = geo.attributes.position;
  const rngR = makeRng(70010 + segIdx * 193 + (side < 0 ? 17 : 53));
  const peakA = 0.25 + rngR() * 0.45;
  const peakB = 0.58 + rngR() * 0.28;
  const peakH = 19 + rngR() * 26;

  // Track highest crest for optional brass survey beacon
  let bestY = -1, bestX = 0, bestZ = 0;

  for (let i = 0; i < pos.count; i++) {
    const lx = pos.getX(i); // -width/2 .. +width/2
    const lz = pos.getZ(i); // -depth/2 .. +depth/2
    // u = 0 near corridor edge, u = 1 deep outer wall
    const u = side < 0 ? (width * 0.5 - lx) / width : (lx + width * 0.5) / width;
    // Continuous periodic Z profile so adjacent ridge segments never leave bright horizon gaps
    const isSeam = Math.abs(Math.abs(lz) - depth * 0.5) < 0.2;
    const seamZ = Math.cos((lz / depth) * Math.PI);
    const waveZ = Math.sin(((lz + depth * 0.5) / depth) * Math.PI * 2 + segIdx * 1.1) * 0.24;
    const sharedCrest = Math.exp(-Math.pow((u - 0.52) / 0.32, 2)) * 24.0;
    const ridge1 = Math.exp(-Math.pow((u - peakA) / 0.22, 2)) * peakH;
    const ridge2 = Math.exp(-Math.pow((u - peakB) / 0.28, 2)) * (peakH * 1.25);
    const innerStep = u < 0.12 ? 0 : Math.pow((u - 0.12) / 0.88, 0.68);
    const jitter = isSeam ? 0 : (rngR() - 0.5) * 4.2 * innerStep;
    const seamBlend = isSeam ? sharedCrest * innerStep : (innerStep * (11.0 + seamZ * 7.5) + (ridge1 + ridge2) * (0.58 + waveZ * 0.32 + seamZ * 0.26) + jitter);
    const finalY = u < 0.05 ? -0.45 : Math.max(-0.2, seamBlend);
    pos.setY(i, finalY);

    if (finalY > bestY && u > 0.22 && u < 0.65 && Math.abs(lz) < depth * 0.35) {
      bestY = finalY;
      bestX = lx;
      bestZ = lz;
    }
  }
  geo.computeVertexNormals();

  const mesh = new THREE.Mesh(geo, ridgeMat);
  mesh.position.x = side * (25 + width * 0.5);
  group.add(mesh);

  // Subtle brass survey ridge mast on prominent peaks
  if (bestY > 18) {
    const mastX = side * (25 + width * 0.5) + bestX;
    const mast = new THREE.Mesh(new THREE.BoxGeometry(0.45, 7.5, 0.45), rimLineMat);
    mast.position.set(mastX, bestY + 3.4, bestZ);
    group.add(mast);

    const glow = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: beaconTex, transparent: true, opacity: 0.72,
        blending: THREE.AdditiveBlending, depthWrite: false,
      })
    );
    glow.position.set(mastX, bestY + 7.2, bestZ);
    glow.scale.set(5.4, 5.4, 1);
    group.add(glow);
  }
  return group;
}

// Procedural Web Audio Engine
class SynthAudio {
  constructor() {
    this.ctx = null;
    this.enabled = true;
    this.master = null;
    this.engineOsc = null;
    this.engineGain = null;
    this.engineFilter = null;
    this.subOsc = null;
  }

  unlock() {
    if (this.ctx) {
      if (this.ctx.state === "suspended") this.ctx.resume().catch(() => {});
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try {
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.enabled ? 0.32 : 0.0;
      this.master.connect(this.ctx.destination);

      this.engineFilter = this.ctx.createBiquadFilter();
      this.engineFilter.type = "lowpass";
      this.engineFilter.frequency.value = 220;
      this.engineFilter.Q.value = 2.0;

      this.engineGain = this.ctx.createGain();
      this.engineGain.gain.value = 0.0;

      this.engineOsc = this.ctx.createOscillator();
      this.engineOsc.type = "sawtooth";
      this.engineOsc.frequency.value = 62;

      this.subOsc = this.ctx.createOscillator();
      this.subOsc.type = "triangle";
      this.subOsc.frequency.value = 31;

      this.engineOsc.connect(this.engineFilter);
      this.subOsc.connect(this.engineFilter);
      this.engineFilter.connect(this.engineGain);
      this.engineGain.connect(this.master);
      this.engineOsc.start();
      this.subOsc.start();
    } catch {
      this.ctx = null;
    }
  }

  setEnabled(on) {
    this.enabled = !!on;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.enabled ? 0.32 : 0.0, this.ctx.currentTime, 0.05);
    }
  }

  updateEngine(active, speedNorm, boosting, bankAbs) {
    if (!this.ctx || !this.engineGain) return;
    const t = this.ctx.currentTime;
    const targetGain = active && this.enabled ? (boosting ? 0.14 : 0.085) : 0.015;
    const baseFreq = 56 + speedNorm * 42 + (boosting ? 28 : 0) + bankAbs * 8;
    this.engineGain.gain.setTargetAtTime(targetGain, t, 0.08);
    this.engineOsc.frequency.setTargetAtTime(baseFreq, t, 0.08);
    this.subOsc.frequency.setTargetAtTime(baseFreq * 0.5, t, 0.08);
    this.engineFilter.frequency.setTargetAtTime(190 + speedNorm * 320 + (boosting ? 420 : 0), t, 0.08);
  }

  playGate(chain, apex) {
    if (!this.ctx || !this.enabled) return;
    const t = this.ctx.currentTime;
    const scale = [261.63, 293.66, 329.63, 392.0, 440.0, 523.25, 587.33, 659.25, 783.99];
    const idx = Math.min(scale.length - 1, chain % scale.length);
    const root = scale[idx] * (apex ? 1.25 : 1.0);
    const ratios = apex ? [1, 1.25, 1.5, 2] : [1, 1.5];
    ratios.forEach((r, i) => {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = i === 0 ? "triangle" : "sine";
      osc.frequency.setValueAtTime(root * r, t + i * 0.035);
      osc.frequency.exponentialRampToValueAtTime(root * r * 1.015, t + 0.28);
      g.gain.setValueAtTime(0.0001, t + i * 0.035);
      g.gain.linearRampToValueAtTime(apex ? 0.16 : 0.13, t + i * 0.035 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.035 + (apex ? 0.48 : 0.32));
      osc.connect(g);
      g.connect(this.master);
      osc.start(t + i * 0.035);
      osc.stop(t + i * 0.035 + 0.55);
    });
  }

  playGraze() {
    if (!this.ctx || !this.enabled) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(1180, t);
    osc.frequency.exponentialRampToValueAtTime(620, t + 0.14);
    g.gain.setValueAtTime(0.11, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
    osc.connect(g);
    g.connect(this.master);
    osc.start(t);
    osc.stop(t + 0.18);
  }

  playSector() {
    if (!this.ctx || !this.enabled) return;
    const t = this.ctx.currentTime;
    [196, 293.66, 392].forEach((f, i) => {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(f, t + i * 0.06);
      g.gain.setValueAtTime(0.0001, t + i * 0.06);
      g.gain.linearRampToValueAtTime(0.14, t + i * 0.06 + 0.08);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.9);
      osc.connect(g);
      g.connect(this.master);
      osc.start(t + i * 0.06);
      osc.stop(t + 0.95);
    });
  }

  playHit(fatal = false) {
    if (!this.ctx || !this.enabled) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = "sawtooth";
    osc.frequency.setValueAtTime(fatal ? 130 : 180, t);
    osc.frequency.exponentialRampToValueAtTime(34, t + (fatal ? 0.55 : 0.28));
    g.gain.setValueAtTime(fatal ? 0.34 : 0.24, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + (fatal ? 0.62 : 0.3));
    osc.connect(g);
    g.connect(this.master);
    osc.start(t);
    osc.stop(t + 0.65);

    const len = Math.floor(this.ctx.sampleRate * (fatal ? 0.45 : 0.2));
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const noise = this.ctx.createBufferSource();
    noise.buffer = buf;
    const f = this.ctx.createBiquadFilter();
    f.type = "bandpass";
    f.frequency.value = fatal ? 480 : 900;
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(0.24, t);
    ng.gain.exponentialRampToValueAtTime(0.0001, t + (fatal ? 0.45 : 0.2));
    noise.connect(f);
    f.connect(ng);
    ng.connect(this.master);
    noise.start(t);
  }
}

// Player Glider Sculpture (APHELION-03)
function buildPlayerShip(glowPhosphorTex, glowAmberTex) {
  const root = new THREE.Group();

  const matCeramic = new THREE.MeshStandardMaterial({ color: 0xeae6dc, metalness: 0.28, roughness: 0.32 });
  const matBrass = new THREE.MeshStandardMaterial({ color: 0xe0b662, metalness: 0.72, roughness: 0.26, emissive: 0x3a2408, emissiveIntensity: 0.28 });
  const matSlate = new THREE.MeshStandardMaterial({ color: 0x1d252e, metalness: 0.65, roughness: 0.38 });
  const matCanopy = new THREE.MeshStandardMaterial({
    color: 0x0f202a, emissive: 0x0d3632, emissiveIntensity: 0.45, metalness: 0.92, roughness: 0.08,
  });
  const matPhosphor = new THREE.MeshBasicMaterial({ color: 0x3df5a8 });
  const matCoral = new THREE.MeshBasicMaterial({ color: 0xff5c47 });

  const nose = new THREE.Mesh(new THREE.ConeGeometry(0.46, 3.0, 6), matCeramic);
  nose.rotation.x = -Math.PI / 2;
  nose.scale.set(1.1, 1.0, 0.52);
  nose.position.set(0, 0.04, -0.8);
  root.add(nose);

  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.34, 1.55, 6), matSlate);
  body.rotation.x = Math.PI / 2;
  body.scale.set(1.22, 1.0, 0.62);
  body.position.set(0, 0.02, 0.95);
  root.add(body);

  const spine = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, 2.7), matBrass);
  spine.position.set(0, 0.24, -0.1);
  root.add(spine);

  const canopy = new THREE.Mesh(new THREE.SphereGeometry(0.32, 14, 10), matCanopy);
  canopy.scale.set(0.95, 0.66, 2.15);
  canopy.position.set(0, 0.22, -0.18);
  root.add(canopy);

  const wingShape = new THREE.Shape();
  wingShape.moveTo(0.28, -0.65);
  wingShape.lineTo(2.12, 1.08);
  wingShape.lineTo(2.02, 1.38);
  wingShape.lineTo(0.36, 0.92);
  wingShape.closePath();

  const wingGeo = new THREE.ExtrudeGeometry(wingShape, {
    depth: 0.07, bevelEnabled: true, bevelThickness: 0.025, bevelSize: 0.025, bevelSegments: 2,
  });
  wingGeo.rotateX(Math.PI / 2);

  const rightWing = new THREE.Mesh(wingGeo, matBrass);
  root.add(rightWing);
  const leftWing = new THREE.Mesh(wingGeo, matBrass);
  leftWing.scale.x = -1;
  root.add(leftWing);

  const trimShape = new THREE.Shape();
  trimShape.moveTo(0.45, -0.2);
  trimShape.lineTo(1.55, 0.85);
  trimShape.lineTo(0.5, 0.72);
  trimShape.closePath();
  const trimGeo = new THREE.ExtrudeGeometry(trimShape, { depth: 0.09, bevelEnabled: false });
  trimGeo.rotateX(Math.PI / 2);
  const rightTrim = new THREE.Mesh(trimGeo, matCeramic);
  rightTrim.position.y = 0.03;
  root.add(rightTrim);
  const leftTrim = new THREE.Mesh(trimGeo, matCeramic);
  leftTrim.scale.x = -1;
  leftTrim.position.y = 0.03;
  root.add(leftTrim);

  const finGeo = new THREE.BoxGeometry(0.06, 0.72, 0.9);
  const finR = new THREE.Mesh(finGeo, matSlate);
  finR.position.set(0.62, 0.34, 1.05);
  finR.rotation.z = -0.52;
  root.add(finR);
  const finL = new THREE.Mesh(finGeo, matSlate);
  finL.position.set(-0.62, 0.34, 1.05);
  finL.rotation.z = 0.52;
  root.add(finL);

  const tipGeo = new THREE.BoxGeometry(0.14, 0.09, 0.42);
  const tipR = new THREE.Mesh(tipGeo, matPhosphor);
  tipR.position.set(2.08, -0.02, 1.22);
  root.add(tipR);
  const tipL = new THREE.Mesh(tipGeo, matCoral);
  tipL.position.set(-2.08, -0.02, 1.22);
  root.add(tipL);

  const collar = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.065, 10, 18), matBrass);
  collar.position.set(0, 0.02, 1.72);
  root.add(collar);

  const flameMat = new THREE.MeshBasicMaterial({
    color: 0x3df5a8, transparent: true, opacity: 0.92, blending: THREE.AdditiveBlending, depthWrite: false,
  });
  const flame = new THREE.Mesh(new THREE.ConeGeometry(0.28, 1.55, 10), flameMat);
  flame.rotation.x = Math.PI / 2;
  flame.position.set(0, 0.02, 2.45);
  root.add(flame);

  const engineGlow = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: glowPhosphorTex, color: 0x3df5a8, transparent: true, opacity: 0.85,
      blending: THREE.AdditiveBlending, depthWrite: false,
    })
  );
  engineGlow.position.set(0, 0.02, 1.88);
  engineGlow.scale.set(2.2, 2.2, 1);
  root.add(engineGlow);

  const shieldMat = new THREE.MeshBasicMaterial({
    color: 0xffca58, wireframe: true, transparent: true, opacity: 0,
    blending: THREE.AdditiveBlending, depthWrite: false,
  });
  const shieldBubble = new THREE.Mesh(new THREE.IcosahedronGeometry(1.85, 1), shieldMat);
  root.add(shieldBubble);

  const thrusterLight = new THREE.PointLight(0x3df5a8, 18, 24, 1.4);
  thrusterLight.position.set(0, -0.3, 1.6);
  root.add(thrusterLight);

  return {
    root, flame, flameMat, engineGlow, shieldBubble, shieldMat, thrusterLight,
    glowPhosphorTex, glowAmberTex,
    leftTipLocal: new THREE.Vector3(-2.06, -0.02, 1.38),
    rightTipLocal: new THREE.Vector3(2.06, -0.02, 1.38),
  };
}

function init() {
  const mount = document.getElementById("canvas-wrap");
  if (!mount) return;

  const elScore = document.getElementById("hud-score");
  const elMult = document.getElementById("hud-mult");
  const elSector = document.getElementById("hud-sector");
  const elSpeed = document.getElementById("hud-speed");
  const elBest = document.getElementById("hud-best");
  const elBoostBar = document.getElementById("boost-fill");
  const elShields = document.querySelectorAll(".pip");
  const elCallout = document.getElementById("callout");
  const elOverlayTitle = document.getElementById("overlay-title");
  const elOverlayPause = document.getElementById("overlay-pause");
  const elOverlayOver = document.getElementById("overlay-over");
  const elOverStats = document.getElementById("over-stats");
  const elBtnAudio = document.getElementById("btn-audio");
  const elBtnMode = document.getElementById("btn-mode");
  const elBtnBoost = document.getElementById("btn-boost");
  const elBtnPause = document.getElementById("btn-pause");
  const elBtnStart = document.getElementById("btn-start");
  const elBtnResume = document.getElementById("btn-resume");
  const elBtnRetry = document.getElementById("btn-retry");
  const elBtnOverTitle = document.getElementById("btn-over-title");

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
  } catch {
    mount.innerHTML = '<div style="padding:32px;text-align:center;color:#ffca58;font-family:monospace;">WebGL 2.0 is unavailable in this browser context.</div>';
    return;
  }

  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  mount.appendChild(renderer.domElement);

  const themeOverride = readThemeOverride();
  const initialPalette = paletteForSector(themeOverride || 1);

  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(initialPalette.fog, 0.0068);

  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.25, 680);
  camera.position.set(0, 8.2, 13.5);

  const glowPhosphorTex = makeGlowTexture("rgba(235,255,248,1)", "rgba(61,245,168,0.56)");
  const glowAmberTex = makeGlowTexture("rgba(255,246,214,1)", "rgba(255,190,72,0.62)");
  const glowCoralTex = makeGlowTexture("rgba(255,228,220,1)", "rgba(255,92,71,0.54)");
  const gateAprPhosphorTex = makeGateApertureTexture("61,245,168");
  const gateAprAmberTex = makeGateApertureTexture("255,202,88");
  const lanePhosphorTex = makeLaneBeaconTexture("61,245,168");
  const laneAmberTex = makeLaneBeaconTexture("255,202,88");
  const chevronTex = makeChevronStripTexture("#3df5a8");
  const deckTex = makeDeckTexture();
  const monolithTex = makeMonolithTexture();

  // Sky Dome Shader with sector-reactive color grading & wispy horizon ribbons
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uTime: { value: 0 },
      uBoost: { value: 0 },
      uZenith: { value: new THREE.Vector3(...initialPalette.zenith) },
      uMid: { value: new THREE.Vector3(...initialPalette.mid) },
      uHorizonA: { value: new THREE.Vector3(...initialPalette.horizonA) },
      uHorizonB: { value: new THREE.Vector3(...initialPalette.horizonB) },
      uBand: { value: new THREE.Vector3(...initialPalette.band) },
      uCorona: { value: new THREE.Vector3(...initialPalette.corona) },
      uDisc: { value: new THREE.Vector3(...initialPalette.disc) },
    },
    vertexShader: [
      "varying vec3 vDir;",
      "void main() {",
      "  vDir = normalize(position);",
      "  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);",
      "}",
    ].join("\n"),
    fragmentShader: [
      "varying vec3 vDir;",
      "uniform float uTime;",
      "uniform float uBoost;",
      "uniform vec3 uZenith;",
      "uniform vec3 uMid;",
      "uniform vec3 uHorizonA;",
      "uniform vec3 uHorizonB;",
      "uniform vec3 uBand;",
      "uniform vec3 uCorona;",
      "uniform vec3 uDisc;",
      "void main() {",
      "  vec3 d = normalize(vDir);",
      "  float h = clamp(d.y * 0.5 + 0.5, 0.0, 1.0);",
      "  vec3 horizon = mix(uHorizonA, uHorizonB, smoothstep(-0.08, 0.14, -abs(d.x) + 0.90));",
      "  vec3 col = mix(horizon, uMid, smoothstep(0.48, 0.63, h));",
      "  col = mix(col, uZenith, smoothstep(0.60, 0.92, h));",
      "  float band = exp(-abs(d.y - 0.036) * 13.5);",
      "  col += uBand * band * (0.40 + uBoost * 0.18);",
      "  // Subtle atmospheric cloud/aurora wisps (zero texture cost)",
      "  float wisp = sin(d.x * 7.0 + uTime * 0.08) * cos(d.x * 13.0 - uTime * 0.05) * 0.5 + 0.5;",
      "  float wispMask = exp(-abs(d.y - 0.24) * 12.0) * smoothstep(-0.2, 0.6, -d.z);",
      "  col += uBand * wisp * wispMask * 0.075;",
      "  vec3 sunDir = normalize(vec3(0.0, 0.115, -1.0));",
      "  float sd = max(dot(d, sunDir), 0.0);",
      "  float disc = smoothstep(0.986, 0.990, sd);",
      "  float corona = pow(sd, 22.0) * 0.52 + pow(sd, 5.5) * 0.20;",
      "  col += uCorona * corona;",
      "  col = mix(col, uDisc, disc);",
      "  float stripe = step(0.48, fract((d.y - 0.02) * 58.0));",
      "  col -= (uDisc * 0.18) * disc * stripe * smoothstep(0.16, 0.02, d.y);",
      "  gl_FragColor = vec4(col, 1.0);",
      "}",
    ].join("\n"),
  });
  scene.add(new THREE.Mesh(new THREE.SphereGeometry(540, 32, 20), skyMat));

  // Upper sky starfield
  {
    const starCount = 460;
    const pos = new Float32Array(starCount * 3);
    const rngStars = makeRng(99117);
    for (let i = 0; i < starCount; i++) {
      const theta = rngStars() * Math.PI * 2;
      const phi = rngStars() * Math.PI * 0.45;
      const r = 480;
      pos[i * 3] = Math.sin(phi) * Math.cos(theta) * r;
      pos[i * 3 + 1] = Math.cos(phi) * r;
      pos[i * 3 + 2] = Math.sin(phi) * Math.sin(theta) * r;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    scene.add(new THREE.Points(
      geo,
      new THREE.PointsMaterial({ color: 0xeef3ee, size: 1.5, transparent: true, opacity: 0.78, fog: false })
    ));
  }

  // Twin brass horizon astrolabe rings (Zero observatory motif)
  const astrolabe = new THREE.Group();
  astrolabe.position.set(0, 36, -350);
  const astroMat = new THREE.MeshStandardMaterial({
    color: 0xe5bb68, metalness: 0.58, roughness: 0.30, emissive: 0x6b3f0e, emissiveIntensity: 0.65, fog: false,
  });
  const astroOuter = new THREE.Mesh(new THREE.TorusGeometry(98, 2.2, 12, 72), astroMat);
  astroOuter.rotation.set(0.32, 0.18, 0.0);
  astrolabe.add(astroOuter);
  const astroInner = new THREE.Mesh(new THREE.TorusGeometry(71, 1.4, 10, 64), astroMat);
  astroInner.rotation.set(-0.48, -0.25, 0.4);
  astrolabe.add(astroInner);
  const astroTick = new THREE.Mesh(new THREE.BoxGeometry(2.4, 218, 1.8), astroMat);
  astroTick.rotation.z = 0.62;
  astrolabe.add(astroTick);
  scene.add(astrolabe);

  // Lighting (dynamically tinted by sector palette)
  const hemiLight = new THREE.HemisphereLight(initialPalette.hemiSky, initialPalette.hemiGround, 1.08);
  scene.add(hemiLight);
  const sunLight = new THREE.DirectionalLight(initialPalette.sunLight, 2.4);
  sunLight.position.set(36, 48, -90);
  scene.add(sunLight);
  const rimLight = new THREE.DirectionalLight(initialPalette.rimLight, 0.68);
  rimLight.position.set(-28, 18, 30);
  scene.add(rimLight);

  // Flight deck ground
  const deck = new THREE.Mesh(
    new THREE.PlaneGeometry(360, 580),
    new THREE.MeshStandardMaterial({ map: deckTex, roughness: 0.84, metalness: 0.22, emissive: 0x05090e, emissiveIntensity: 0.35 })
  );
  deck.rotation.x = -Math.PI / 2;
  deck.position.set(0, 0, -220);
  scene.add(deck);

  // Sculpted canyon ridge ranges flanking both sides
  const ridgeMat = new THREE.MeshStandardMaterial({
    color: initialPalette.ridgeBase,
    emissive: initialPalette.ridgeEmissive,
    emissiveIntensity: 0.65,
    roughness: 0.86,
    metalness: 0.28,
    flatShading: true,
  });
  const mastMat = new THREE.MeshBasicMaterial({ color: 0xc8a256, transparent: true, opacity: 0.72 });
  const ridgeSegments = [];
  for (let i = 0; i < RIDGE_SEGMENTS; i++) {
    const zPos = 24 - i * RIDGE_SPAN;
    const segL = buildRidgeSegment(-1, i, ridgeMat, mastMat, glowAmberTex);
    const segR = buildRidgeSegment(1, i, ridgeMat, mastMat, glowAmberTex);
    segL.position.z = zPos;
    segR.position.z = zPos;
    scene.add(segL, segR);
    ridgeSegments.push(segL, segR);
  }

  // Luminous boundary guide rails + scrolling velocity chevron strips
  const railGeo = new THREE.BoxGeometry(0.26, 0.26, 560);
  const railMat = new THREE.MeshBasicMaterial({ color: initialPalette.rail, transparent: true, opacity: 0.78 });
  const railL = new THREE.Mesh(railGeo, railMat);
  railL.position.set(-14.2, 0.36, -210);
  scene.add(railL);
  const railR = new THREE.Mesh(railGeo, railMat);
  railR.position.set(14.2, 0.36, -210);
  scene.add(railR);

  const chevGeo = new THREE.PlaneGeometry(1.5, 420);
  const chevMat = new THREE.MeshBasicMaterial({
    map: chevronTex, color: initialPalette.rail, transparent: true, opacity: 0.42,
    blending: THREE.AdditiveBlending, depthWrite: false,
  });
  const chevL = new THREE.Mesh(chevGeo, chevMat);
  chevL.rotation.x = -Math.PI / 2;
  chevL.position.set(-15.5, 0.09, -180);
  scene.add(chevL);
  const chevR = new THREE.Mesh(chevGeo, chevMat);
  chevR.rotation.x = -Math.PI / 2;
  chevR.position.set(15.5, 0.09, -180);
  scene.add(chevR);

  // Flanking engineered brass pylon trusses & overhead arches
  const sceneryGroup = new THREE.Group();
  scene.add(sceneryGroup);
  const flankMat = new THREE.MeshStandardMaterial({ color: 0x202937, emissive: 0x141722, emissiveIntensity: 0.55, metalness: 0.58, roughness: 0.46 });
  const flankTrimMat = new THREE.MeshBasicMaterial({ color: 0xdab05c, transparent: true, opacity: 0.72 });
  const flankPairs = [];
  const strobeSprites = [];
  for (let i = 0; i < 12; i++) {
    const pair = new THREE.Group();
    const h = 29 + (i % 3) * 14;
    const ox = 27 + (i % 2) * 6.5;

    for (const side of [-1, 1]) {
      const p = new THREE.Mesh(new THREE.BoxGeometry(3.4, h, 3.4), flankMat);
      p.position.set(side * ox, h * 0.5, 0);
      const cap = new THREE.Mesh(new THREE.BoxGeometry(4.0, 0.7, 4.0), flankTrimMat);
      cap.position.set(side * ox, h - 1.4, 0);
      const rib = new THREE.Mesh(new THREE.BoxGeometry(0.28, h * 0.85, 0.35), flankTrimMat);
      rib.position.set(side * (ox - 1.75), h * 0.45, 1.72);
      const midBrace = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.42, 3.8), flankTrimMat);
      midBrace.position.set(side * ox, h * 0.52, 0);
      pair.add(p, cap, rib, midBrace);

      if (i % 2 === 0) {
        const st = new THREE.Sprite(
          new THREE.SpriteMaterial({
            map: glowAmberTex, transparent: true, opacity: 0.65,
            blending: THREE.AdditiveBlending, depthWrite: false,
          })
        );
        st.position.set(side * ox, h + 0.5, 0);
        st.scale.set(3.6, 3.6, 1);
        pair.add(st);
        strobeSprites.push(st);
      }
    }

    if (i % 3 === 0) {
      const archH = Math.max(30, h - 0.5);
      const arch = new THREE.Mesh(new THREE.BoxGeometry(ox * 2 + 4, 1.35, 2.2), flankMat);
      arch.position.set(0, archH, 0);
      const strip = new THREE.Mesh(new THREE.BoxGeometry(30, 0.42, 2.45), flankTrimMat);
      strip.position.set(0, archH - 0.88, 0);
      pair.add(arch, strip);
    }
    pair.position.z = -i * 42 + 20;
    sceneryGroup.add(pair);
    flankPairs.push(pair);
  }

  // Player glider & ground altitude marker
  const ship = buildPlayerShip(glowPhosphorTex, glowAmberTex);
  scene.add(ship.root);

  const shipShadow = new THREE.Mesh(
    new THREE.PlaneGeometry(4.6, 4.6),
    new THREE.MeshBasicMaterial({
      map: glowPhosphorTex, color: 0x3df5a8, transparent: true, opacity: 0.30,
      blending: THREE.AdditiveBlending, depthWrite: false,
    })
  );
  shipShadow.rotation.x = -Math.PI / 2;
  shipShadow.position.set(0, 0.08, 0.4);
  scene.add(shipShadow);

  // Subtle forward boresight reticle (distinct diamond crosshair so it never mimics a gate)
  const reticle = new THREE.Mesh(
    new THREE.RingGeometry(0.30, 0.36, 4),
    new THREE.MeshBasicMaterial({
      color: 0x3df5a8, side: THREE.DoubleSide, transparent: true, opacity: 0.24,
      depthWrite: false, blending: THREE.AdditiveBlending,
    })
  );
  reticle.position.set(0, 5.2, -15);
  scene.add(reticle);

  // Dual glowing wingtip trails
  const makeTrail = (colorHex) => {
    const arr = new Float32Array(TRAIL_POINTS * 3);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(arr, 3));
    const mat = new THREE.LineBasicMaterial({
      color: colorHex, transparent: true, opacity: 0.72, blending: THREE.AdditiveBlending, depthWrite: false,
    });
    const line = new THREE.Line(geo, mat);
    line.frustumCulled = false;
    scene.add(line);
    return { arr, geo, line, mat };
  };
  const trailL = makeTrail(0xff5c47);
  const trailR = makeTrail(0x3df5a8);

  // Shockwave ring pool (triggered on gate captures!)
  const shockGeo = new THREE.TorusGeometry(2.6, 0.14, 8, 36);
  const shockwaves = Array.from({ length: SHOCKWAVE_COUNT }, () => {
    const mat = new THREE.MeshBasicMaterial({
      color: 0x3df5a8, transparent: true, opacity: 0,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    const mesh = new THREE.Mesh(shockGeo, mat);
    mesh.visible = false;
    scene.add(mesh);
    return { mesh, mat, life: 0, maxLife: 0.55 };
  });
  let shockCursor = 0;

  function spawnShockwave(x, y, z, colorHex, apex = false) {
    const sw = shockwaves[shockCursor % SHOCKWAVE_COUNT];
    shockCursor++;
    sw.mesh.position.set(x, y, z);
    sw.mesh.scale.setScalar(apex ? 1.0 : 0.88);
    sw.mat.color.setHex(colorHex);
    sw.mat.opacity = apex ? 0.96 : 0.82;
    sw.life = apex ? 0.62 : 0.48;
    sw.maxLife = sw.life;
    sw.mesh.visible = true;
  }

  // Burst particle pool
  const pPos = new Float32Array(PARTICLE_COUNT * 3);
  const pCol = new Float32Array(PARTICLE_COUNT * 3);
  const pVel = Array.from({ length: PARTICLE_COUNT }, () => new THREE.Vector3());
  const pLife = new Float32Array(PARTICLE_COUNT);
  const pGeo = new THREE.BufferGeometry();
  pGeo.setAttribute("position", new THREE.BufferAttribute(pPos, 3));
  pGeo.setAttribute("color", new THREE.BufferAttribute(pCol, 3));
  const particlePoints = new THREE.Points(
    pGeo,
    new THREE.PointsMaterial({
      size: 1.15, vertexColors: true, transparent: true, opacity: 0.96,
      blending: THREE.AdditiveBlending, depthWrite: false, map: glowAmberTex,
    })
  );
  particlePoints.frustumCulled = false;
  scene.add(particlePoints);
  let pCursor = 0;

  function spawnBurst(x, y, z, colorHex, count = 24, speed = 19) {
    const col = new THREE.Color(colorHex);
    for (let i = 0; i < count; i++) {
      const idx = pCursor % PARTICLE_COUNT;
      pCursor++;
      pPos[idx * 3] = x + (Math.random() - 0.5) * 0.6;
      pPos[idx * 3 + 1] = y + (Math.random() - 0.5) * 0.6;
      pPos[idx * 3 + 2] = z + (Math.random() - 0.5) * 0.6;
      pCol[idx * 3] = col.r;
      pCol[idx * 3 + 1] = col.g;
      pCol[idx * 3 + 2] = col.b;
      const a = Math.random() * Math.PI * 2;
      const e = (Math.random() - 0.45) * Math.PI;
      const sp = speed * (0.4 + Math.random() * 0.9);
      pVel[idx].set(Math.cos(a) * Math.cos(e) * sp, Math.sin(e) * sp, Math.sin(a) * Math.cos(e) * sp);
      pLife[idx] = 0.45 + Math.random() * 0.45;
    }
    pGeo.attributes.position.needsUpdate = true;
    pGeo.attributes.color.needsUpdate = true;
  }

  // Speed-warp streaks
  const sPos = new Float32Array(STREAK_COUNT * 6);
  const sBase = [];
  const sRng = makeRng(424242);
  for (let i = 0; i < STREAK_COUNT; i++) {
    sBase.push({ x: (sRng() - 0.5) * 46, y: 0.8 + sRng() * 19, z: -sRng() * 240, len: 2.0 + sRng() * 3.8 });
  }
  const sGeo = new THREE.BufferGeometry();
  sGeo.setAttribute("position", new THREE.BufferAttribute(sPos, 3));
  const sMat = new THREE.LineBasicMaterial({
    color: 0xdffef0, transparent: true, opacity: 0.25, blending: THREE.AdditiveBlending, depthWrite: false,
  });
  const streakLines = new THREE.LineSegments(sGeo, sMat);
  streakLines.frustumCulled = false;
  scene.add(streakLines);

  // Reusable wave geometries & materials
  const gateBrassMat = new THREE.MeshStandardMaterial({ color: 0xdfb460, metalness: 0.72, roughness: 0.26, emissive: 0x452b09, emissiveIntensity: 0.38 });
  const gateRingPhosphorMat = new THREE.MeshBasicMaterial({ color: 0x3df5a8 });
  const gateRingApexMat = new THREE.MeshBasicMaterial({ color: 0xffca58 });
  const gateOuterGeo = new THREE.TorusGeometry(1.0, 0.095, 8, 8);
  const gateInnerGeo = new THREE.TorusGeometry(0.86, 0.068, 8, 28);
  const gateTabGeo = new THREE.BoxGeometry(0.20, 0.46, 0.18);
  const gateApertureGeo = new THREE.PlaneGeometry(2.35, 2.35);
  const laneGeo = new THREE.PlaneGeometry(4.2, 22);
  const monolithMat = new THREE.MeshStandardMaterial({
    map: monolithTex, emissiveMap: monolithTex, roughness: 0.50, metalness: 0.38, emissive: 0xff7058, emissiveIntensity: 0.72,
  });
  const edgeCoralMat = new THREE.MeshBasicMaterial({ color: 0xff5c47 });
  const boxGeoUnit = new THREE.BoxGeometry(1, 1, 1);
  const baseCollarGeo = new THREE.PlaneGeometry(1, 1);

  const waveGroup = new THREE.Group();
  scene.add(waveGroup);

  function createGateMesh(gate) {
    const g = new THREE.Group();
    const r = gate.radius;

    // Soft additive aperture disc so gates remain unmistakably legible in front of the solar disc
    const apertureMat = new THREE.MeshBasicMaterial({
      map: gate.apex ? gateAprAmberTex : gateAprPhosphorTex,
      transparent: true, opacity: gate.apex ? 0.85 : 0.72,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    });
    const aperture = new THREE.Mesh(gateApertureGeo, apertureMat);
    aperture.scale.setScalar(r);
    g.add(aperture);

    const outer = new THREE.Mesh(gateOuterGeo, gateBrassMat);
    outer.scale.setScalar(r);
    g.add(outer);

    const inner = new THREE.Mesh(gateInnerGeo, gate.apex ? gateRingApexMat : gateRingPhosphorMat);
    inner.scale.setScalar(r);
    g.add(inner);

    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2;
      const tab = new THREE.Mesh(gateTabGeo, gate.apex ? gateRingApexMat : gateBrassMat);
      tab.position.set(Math.cos(a) * r * 1.05, Math.sin(a) * r * 1.05, 0);
      tab.rotation.z = a - Math.PI / 2;
      g.add(tab);
    }

    const halo = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: gate.apex ? glowAmberTex : glowPhosphorTex,
        transparent: true, opacity: gate.apex ? 0.65 : 0.50,
        blending: THREE.AdditiveBlending, depthWrite: false,
      })
    );
    halo.scale.set(r * 3.4, r * 3.4, 1);
    g.add(halo);

    // Runway guide strip laid directly on the deck under the gate
    const laneStrip = new THREE.Mesh(
      laneGeo,
      new THREE.MeshBasicMaterial({
        map: gate.apex ? laneAmberTex : lanePhosphorTex,
        transparent: true, opacity: gate.apex ? 0.62 : 0.46,
        blending: THREE.AdditiveBlending, depthWrite: false,
      })
    );
    laneStrip.rotation.x = -Math.PI / 2;
    laneStrip.position.set(gate.x, 0.07, 11.0);

    return { group: g, outer, inner, halo, aperture, laneStrip };
  }

  function createPillarMesh(p) {
    const g = new THREE.Group();
    const body = new THREE.Mesh(boxGeoUnit, monolithMat);
    body.scale.set(p.w, p.h, p.d);
    g.add(body);

    const stripH = p.kind === "bar" ? p.h * 0.24 : p.h;
    const stripW = p.kind === "bar" ? p.w + 0.08 : 0.18;
    const stripA = new THREE.Mesh(boxGeoUnit, edgeCoralMat);
    stripA.scale.set(stripW, stripH, 0.18);
    stripA.position.set(p.kind === "bar" ? 0 : -p.w * 0.5, p.kind === "bar" ? -p.h * 0.38 : 0, p.d * 0.5 + 0.05);
    g.add(stripA);

    if (p.kind === "tower") {
      const stripB = stripA.clone();
      stripB.position.x = p.w * 0.5;
      g.add(stripB);

      const collar = new THREE.Mesh(
        baseCollarGeo,
        new THREE.MeshBasicMaterial({
          map: glowCoralTex, transparent: true, opacity: 0.56,
          blending: THREE.AdditiveBlending, depthWrite: false,
        })
      );
      collar.rotation.x = -Math.PI / 2;
      collar.position.set(0, -p.h * 0.5 + 0.32, 0);
      collar.scale.set(p.w * 2.8, p.d * 2.8, 1);
      g.add(collar);

      const beacon = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: glowCoralTex, transparent: true, opacity: 0.62,
          blending: THREE.AdditiveBlending, depthWrite: false,
        })
      );
      beacon.position.set(0, p.h * 0.5 + 0.35, 0);
      beacon.scale.set(3.6, 3.6, 1);
      g.add(beacon);
    }
    return g;
  }

  // Palette lerping helpers
  const targetFogCol = new THREE.Color(initialPalette.fog);
  const targetRailCol = new THREE.Color(initialPalette.rail);
  const targetHemiSky = new THREE.Color(initialPalette.hemiSky);
  const targetHemiGround = new THREE.Color(initialPalette.hemiGround);
  const targetSunLight = new THREE.Color(initialPalette.sunLight);
  const targetRimLight = new THREE.Color(initialPalette.rimLight);
  const targetRidgeBase = new THREE.Color(initialPalette.ridgeBase);
  const targetRidgeEmis = new THREE.Color(initialPalette.ridgeEmissive);
  const targetZenith = new THREE.Vector3(...initialPalette.zenith);
  const targetMid = new THREE.Vector3(...initialPalette.mid);
  const targetHorA = new THREE.Vector3(...initialPalette.horizonA);
  const targetHorB = new THREE.Vector3(...initialPalette.horizonB);
  const targetBand = new THREE.Vector3(...initialPalette.band);
  const targetCorona = new THREE.Vector3(...initialPalette.corona);
  const targetDisc = new THREE.Vector3(...initialPalette.disc);

  let activePalette = initialPalette;
  function setTargetPalette(pal) {
    activePalette = pal;
    targetFogCol.setHex(pal.fog);
    targetRailCol.setHex(pal.rail);
    targetHemiSky.setHex(pal.hemiSky);
    targetHemiGround.setHex(pal.hemiGround);
    targetSunLight.setHex(pal.sunLight);
    targetRimLight.setHex(pal.rimLight);
    targetRidgeBase.setHex(pal.ridgeBase);
    targetRidgeEmis.setHex(pal.ridgeEmissive);
    targetZenith.set(...pal.zenith);
    targetMid.set(...pal.mid);
    targetHorA.set(...pal.horizonA);
    targetHorB.set(...pal.horizonB);
    targetBand.set(...pal.band);
    targetCorona.set(...pal.corona);
    targetDisc.set(...pal.disc);
  }

  // State
  const audio = new SynthAudio();
  let state = "title";
  let overdrive = false;
  let rng = makeRng(20261228);
  let waves = [];
  let waveCounter = 0;
  let bestScore = 0;
  try { bestScore = Number(localStorage.getItem(STORAGE_KEY) || 0) || 0; } catch { bestScore = 0; }

  const player = {
    x: 0, y: 5.2, vx: 0, vy: 0, roll: 0, pitch: 0,
    dist: 0, speed: 56, score: 0, gates: 0, grazes: 0,
    chain: 0, maxChain: 0, sector: 1, shields: 3, invuln: 0,
    boostCharge: 0.35, boosting: false, trauma: 0, hitstop: 0, fovPulse: 0,
  };

  let calloutTimer = 0;
  function showCallout(text, color = "#3df5a8", dur = 1.1) {
    if (!elCallout) return;
    elCallout.textContent = text;
    elCallout.style.color = color;
    elCallout.style.opacity = "1";
    elCallout.style.transform = "translate(-50%, 0) scale(1.06)";
    calloutTimer = dur;
  }

  function clearWaves() {
    while (waveGroup.children.length > 0) waveGroup.remove(waveGroup.children[0]);
    waves = [];
  }

  function spawnWaveAt(zPos) {
    const idx = waveCounter++;
    const data = buildWave(idx, player.dist + Math.abs(zPos), rng);
    const holder = new THREE.Group();
    holder.position.z = zPos;

    const gateVisual = createGateMesh(data.gate);
    gateVisual.group.position.set(data.gate.x, data.gate.y, 0);
    holder.add(gateVisual.group);
    holder.add(gateVisual.laneStrip);

    const pillars = data.pillars.map((p) => {
      const mesh = createPillarMesh(p);
      mesh.position.set(p.x, p.y, 0);
      holder.add(mesh);
      return { ...p, mesh, grazed: false, hit: false, curX: p.x };
    });

    waveGroup.add(holder);
    waves.push({
      idx, z: zPos, holder,
      gate: { ...data.gate, curX: data.gate.x, passed: false, visual: gateVisual },
      pillars,
    });
  }

  function resetTrails() {
    const lw = ship.root.position.clone().add(ship.leftTipLocal);
    const rw = ship.root.position.clone().add(ship.rightTipLocal);
    for (let i = 0; i < TRAIL_POINTS; i++) {
      trailL.arr[i * 3] = lw.x; trailL.arr[i * 3 + 1] = lw.y; trailL.arr[i * 3 + 2] = lw.z + i * 0.6;
      trailR.arr[i * 3] = rw.x; trailR.arr[i * 3 + 1] = rw.y; trailR.arr[i * 3 + 2] = rw.z + i * 0.6;
    }
    trailL.geo.attributes.position.needsUpdate = true;
    trailR.geo.attributes.position.needsUpdate = true;
  }

  function resetWorld(seed = Date.now() & 0xfffffff) {
    rng = makeRng(seed);
    clearWaves();
    waveCounter = 0;
    Object.assign(player, {
      x: 0, y: 5.2, vx: 0, vy: 0, roll: 0, pitch: 0,
      dist: 0, speed: baseSpeedFor(0, overdrive), score: 0, gates: 0, grazes: 0,
      chain: 0, maxChain: 0, sector: 1, shields: 3, invuln: 0,
      boostCharge: 0.35, boosting: false, trauma: 0, hitstop: 0, fovPulse: 0,
    });
    setTargetPalette(paletteForSector(themeOverride || 1));
    for (let i = 0; i < ACTIVE_WAVES; i++) spawnWaveAt(-82 - i * WAVE_SPACING);
    ship.root.position.set(0, 5.2, 0);
    ship.root.rotation.set(0, 0, 0);
    resetTrails();
    updateHud();
  }

  function updateHud() {
    if (elScore) elScore.textContent = String(Math.floor(player.score)).padStart(6, "0");
    const mult = (1 + Math.floor(player.chain / 3) * 0.5) * (player.boosting ? 1.5 : 1) * (overdrive ? 1.25 : 1);
    if (elMult) elMult.textContent = mult.toFixed(1) + "×";
    if (elSector) elSector.textContent = "S0" + player.sector;
    if (elSpeed) elSpeed.textContent = Math.round(player.speed) + " m/s";
    if (elBest) elBest.textContent = String(Math.floor(bestScore)).padStart(6, "0");
    if (elBoostBar) elBoostBar.style.width = Math.round(clamp(player.boostCharge, 0, 1) * 100) + "%";
    elShields.forEach((pip, i) => pip.classList.toggle("alive", i < player.shields));
  }

  function setOverlays() {
    if (elOverlayTitle) elOverlayTitle.hidden = state !== "title";
    if (elOverlayPause) elOverlayPause.hidden = state !== "paused";
    if (elOverlayOver) elOverlayOver.hidden = state !== "gameover";
  }

  function startGame() {
    audio.unlock();
    resetWorld();
    state = "playing";
    setOverlays();
    showCallout(overdrive ? "OVERDRIVE · " + activePalette.name : "SECTOR 01 · " + activePalette.name, overdrive ? "#ffca58" : activePalette.accentHex, 1.25);
  }

  function togglePause() {
    if (state === "playing") { state = "paused"; setOverlays(); }
    else if (state === "paused") { state = "playing"; setOverlays(); }
  }

  function goTitle() {
    resetWorld(20261228);
    state = "title";
    setOverlays();
  }

  // Controls (gentle mobile response curve)
  const keys = new Set();
  let boostBtnHeld = false;
  window.addEventListener("keydown", (e) => {
    if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space"].includes(e.code)) e.preventDefault();
    keys.add(e.code);
    if (e.code === "KeyP" || e.code === "Escape") togglePause();
    if (e.code === "KeyR" && state !== "title") startGame();
    if ((e.code === "Enter" || e.code === "Space") && state === "title") startGame();
  });
  window.addEventListener("keyup", (e) => keys.delete(e.code));

  const drag = { active: false, lastX: 0, lastY: 0, dx: 0, dy: 0 };
  const curve = (v, k) => Math.sign(v) * Math.pow(Math.abs(v), 1.06) * k;
  renderer.domElement.style.touchAction = "none";
  renderer.domElement.addEventListener("pointerdown", (e) => {
    audio.unlock();
    drag.active = true; drag.lastX = e.clientX; drag.lastY = e.clientY; drag.dx = 0; drag.dy = 0;
  });
  window.addEventListener("pointermove", (e) => {
    if (!drag.active || state !== "playing") return;
    const rawX = e.clientX - drag.lastX;
    const rawY = e.clientY - drag.lastY;
    drag.dx += curve(rawX, 0.032);
    drag.dy -= curve(rawY, 0.025);
    drag.lastX = e.clientX; drag.lastY = e.clientY;
  });
  window.addEventListener("pointerup", () => { drag.active = false; });
  window.addEventListener("pointercancel", () => { drag.active = false; });

  elBtnStart?.addEventListener("click", startGame);
  elBtnResume?.addEventListener("click", togglePause);
  elBtnPause?.addEventListener("click", togglePause);
  elBtnRetry?.addEventListener("click", startGame);
  elBtnOverTitle?.addEventListener("click", goTitle);
  elBtnAudio?.addEventListener("click", () => {
    audio.unlock();
    audio.setEnabled(!audio.enabled);
    elBtnAudio.textContent = audio.enabled ? "AUDIO ON" : "AUDIO OFF";
    elBtnAudio.classList.toggle("on", audio.enabled);
  });
  elBtnMode?.addEventListener("click", () => {
    overdrive = !overdrive;
    elBtnMode.textContent = overdrive ? "OVERDRIVE" : "STANDARD";
    elBtnMode.classList.toggle("hot", overdrive);
    if (state === "title") resetWorld(20261228);
  });
  elBtnBoost?.addEventListener("pointerdown", () => { boostBtnHeld = true; audio.unlock(); });
  window.addEventListener("pointerup", () => { boostBtnHeld = false; });

  function handleResize() {
    const w = mount.clientWidth || 960;
    const h = mount.clientHeight || 540;
    renderer.setSize(w, h, false);
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  window.addEventListener("resize", handleResize);
  handleResize();

  // Read-only QA snapshot
  window.__APHELION_STATE__ = () => ({
    version: "0.2.0",
    state, overdrive,
    themeName: activePalette.name,
    score: Math.floor(player.score), dist: Math.round(player.dist), speed: Math.round(player.speed),
    sector: player.sector, gates: player.gates, grazes: player.grazes, chain: player.chain,
    shields: player.shields, boostCharge: Number(player.boostCharge.toFixed(2)),
    shockwavesActive: shockwaves.filter((s) => s.life > 0).length,
    x: Number(player.x.toFixed(2)), y: Number(player.y.toFixed(2)), activeWaves: waves.length,
    nextGate: waves[0] ? { z: Number(waves[0].z.toFixed(1)), x: Number(waves[0].gate.curX.toFixed(2)), y: Number(waves[0].gate.y.toFixed(2)), apex: waves[0].gate.apex } : null,
  });

  // Main Loop
  resetWorld(20261228);
  setOverlays();
  let lastT = performance.now();
  let simTime = 0;

  function step(now) {
    requestAnimationFrame(step);
    const dt = Math.min(0.05, Math.max(0.001, (now - lastT) / 1000));
    lastT = now;

    if (state === "paused") { renderer.render(scene, camera); return; }
    if (player.hitstop > 0) { player.hitstop = Math.max(0, player.hitstop - dt); renderer.render(scene, camera); return; }

    simTime += dt;
    skyMat.uniforms.uTime.value = simTime;
    astrolabe.children[0].rotation.z += dt * 0.045;
    astrolabe.children[1].rotation.z -= dt * 0.072;

    // Smooth palette transitions across sectors
    const pLerp = Math.min(1, dt * 1.6);
    skyMat.uniforms.uZenith.value.lerp(targetZenith, pLerp);
    skyMat.uniforms.uMid.value.lerp(targetMid, pLerp);
    skyMat.uniforms.uHorizonA.value.lerp(targetHorA, pLerp);
    skyMat.uniforms.uHorizonB.value.lerp(targetHorB, pLerp);
    skyMat.uniforms.uBand.value.lerp(targetBand, pLerp);
    skyMat.uniforms.uCorona.value.lerp(targetCorona, pLerp);
    skyMat.uniforms.uDisc.value.lerp(targetDisc, pLerp);
    scene.fog.color.lerp(targetFogCol, pLerp);
    railMat.color.lerp(targetRailCol, pLerp);
    chevMat.color.lerp(targetRailCol, pLerp);
    hemiLight.color.lerp(targetHemiSky, pLerp);
    hemiLight.groundColor.lerp(targetHemiGround, pLerp);
    sunLight.color.lerp(targetSunLight, pLerp);
    rimLight.color.lerp(targetRimLight, pLerp);
    ridgeMat.color.lerp(targetRidgeBase, pLerp);
    ridgeMat.emissive.lerp(targetRidgeEmis, pLerp);

    if (calloutTimer > 0) {
      calloutTimer -= dt;
      if (calloutTimer <= 0 && elCallout) {
        elCallout.style.opacity = "0";
        elCallout.style.transform = "translate(-50%, -8px) scale(0.98)";
      }
    }

    const cruise = state === "title";
    const playing = state === "playing";
    const wantsBoost = playing && (keys.has("Space") || keys.has("ShiftLeft") || keys.has("ShiftRight") || boostBtnHeld);
    player.boosting = wantsBoost && player.boostCharge > 0.05;
    if (player.boosting) player.boostCharge = Math.max(0, player.boostCharge - dt * 0.42);
    else if (playing) player.boostCharge = Math.min(1, player.boostCharge + dt * 0.032);

    const targetSpeed = cruise ? 36 : playing ? baseSpeedFor(player.dist, overdrive) * (player.boosting ? 1.38 : 1.0) : Math.max(0, player.speed - dt * 28);
    player.speed += (targetSpeed - player.speed) * Math.min(1, dt * 6);
    const speedNorm = clamp((player.speed - 34) / 86, 0, 1);

    if (cruise) {
      const next = waves.find((w) => w.z < -8) || waves[0];
      const tx = next ? clamp(next.gate.curX * 0.55, -5.5, 5.5) : Math.sin(simTime * 0.5) * 3;
      const ty = next ? clamp(next.gate.y, 4.2, 7.6) : 5.4 + Math.cos(simTime * 0.7) * 0.8;
      player.vx += ((tx - player.x) * 2.4 - player.vx) * dt * 4;
      player.vy += ((ty - player.y) * 2.4 - player.vy) * dt * 4;
      player.x = clamp(player.x + player.vx * dt, FLIGHT_BOUNDS.minX, FLIGHT_BOUNDS.maxX);
      player.y = clamp(player.y + player.vy * dt, FLIGHT_BOUNDS.minY, FLIGHT_BOUNDS.maxY);
    } else if (playing) {
      let ix = 0, iy = 0;
      if (keys.has("ArrowLeft") || keys.has("KeyA")) ix -= 1;
      if (keys.has("ArrowRight") || keys.has("KeyD")) ix += 1;
      if (keys.has("ArrowUp") || keys.has("KeyW")) iy += 1;
      if (keys.has("ArrowDown") || keys.has("KeyS")) iy -= 1;

      const lateralMax = player.boosting ? 23.5 : 19.5;
      const vertMax = player.boosting ? 16.0 : 13.5;
      player.vx += (ix * lateralMax - player.vx) * Math.min(1, dt * 9.5);
      player.vy += (iy * vertMax - player.vy) * Math.min(1, dt * 9.5);

      player.x = clamp(player.x + player.vx * dt + drag.dx, FLIGHT_BOUNDS.minX, FLIGHT_BOUNDS.maxX);
      player.y = clamp(player.y + player.vy * dt + drag.dy, FLIGHT_BOUNDS.minY, FLIGHT_BOUNDS.maxY);
      drag.dx *= 0.25; drag.dy *= 0.25;

      const mult = (1 + Math.floor(player.chain / 3) * 0.5) * (player.boosting ? 1.5 : 1) * (overdrive ? 1.25 : 1);
      const dz = player.speed * dt;
      player.dist += dz;
      player.score += dz * 0.35 * mult;

      const newSector = sectorFromDistance(player.dist);
      if (newSector > player.sector) {
        player.sector = newSector;
        const pal = paletteForSector(themeOverride || player.sector);
        setTargetPalette(pal);
        audio.playSector();
        showCallout("SECTOR 0" + player.sector + " · " + pal.name, pal.accentHex, 1.55);
      }
    }

    const targetRoll = clamp(-player.vx * 0.048, -0.78, 0.78);
    const targetPitch = clamp(player.vy * 0.032, -0.34, 0.34);
    player.roll += (targetRoll - player.roll) * Math.min(1, dt * 11);
    player.pitch += (targetPitch - player.pitch) * Math.min(1, dt * 11);

    ship.root.position.set(player.x, player.y, 0);
    ship.root.rotation.set(player.pitch, -player.roll * 0.14, player.roll);

    // Glider ground altitude marker
    const altNorm = clamp((player.y - 2.0) / 8.5, 0, 1);
    shipShadow.position.set(player.x, 0.08, 0.35);
    shipShadow.scale.setScalar(0.85 + altNorm * 0.55);
    shipShadow.material.opacity = 0.42 - altNorm * 0.22;
    shipShadow.material.color.setHex(player.boosting ? 0xffca58 : activePalette.rail);

    const flamePulse = 0.85 + Math.sin(simTime * 48) * 0.16;
    const boostColor = player.boosting ? 0xffca58 : 0x3df5a8;
    ship.flameMat.color.setHex(boostColor);
    ship.engineGlow.material.map = player.boosting ? glowAmberTex : glowPhosphorTex;
    ship.engineGlow.material.color.setHex(boostColor);
    ship.thrusterLight.color.setHex(boostColor);
    ship.thrusterLight.intensity = player.boosting ? 28 : 18;
    ship.flame.scale.set(
      player.boosting ? 1.32 : 0.96,
      (0.92 + speedNorm * 0.65 + (player.boosting ? 0.68 : 0)) * flamePulse,
      player.boosting ? 1.32 : 0.96
    );

    if (player.invuln > 0) {
      player.invuln = Math.max(0, player.invuln - dt);
      ship.shieldMat.opacity = (Math.sin(simTime * 34) * 0.5 + 0.5) * 0.52;
      ship.shieldBubble.rotation.y += dt * 4.5;
    } else {
      ship.shieldMat.opacity = Math.max(0, ship.shieldMat.opacity - dt * 3);
    }

    reticle.position.set(player.x, player.y, -15);
    reticle.rotation.z = Math.PI * 0.25 + player.roll * 0.4;
    reticle.material.color.setHex(boostColor);
    reticle.visible = playing;

    ship.root.updateMatrixWorld();
    const lw = ship.leftTipLocal.clone().applyMatrix4(ship.root.matrixWorld);
    const rw = ship.rightTipLocal.clone().applyMatrix4(ship.root.matrixWorld);
    const dzStep = Math.max(0.4, player.speed * dt);
    for (let i = TRAIL_POINTS - 1; i > 0; i--) {
      trailL.arr[i * 3] = trailL.arr[(i - 1) * 3];
      trailL.arr[i * 3 + 1] = trailL.arr[(i - 1) * 3 + 1];
      trailL.arr[i * 3 + 2] = trailL.arr[(i - 1) * 3 + 2] + dzStep;
      trailR.arr[i * 3] = trailR.arr[(i - 1) * 3];
      trailR.arr[i * 3 + 1] = trailR.arr[(i - 1) * 3 + 1];
      trailR.arr[i * 3 + 2] = trailR.arr[(i - 1) * 3 + 2] + dzStep;
    }
    trailL.arr[0] = lw.x; trailL.arr[1] = lw.y; trailL.arr[2] = lw.z;
    trailR.arr[0] = rw.x; trailR.arr[1] = rw.y; trailR.arr[2] = rw.z;
    trailL.geo.attributes.position.needsUpdate = true;
    trailR.geo.attributes.position.needsUpdate = true;
    trailR.mat.color.setHex(player.boosting ? 0xffca58 : 0x3df5a8);

    // Scroll ground deck, chevron rails, canyon ridges, and flank trusses in lockstep
    deckTex.offset.y += (player.speed * dt) / 21.5;
    chevronTex.offset.y -= (player.speed * dt) / 42.0;
    for (const seg of ridgeSegments) {
      seg.position.z += player.speed * dt;
      if (seg.position.z > RIDGE_SPAN + 20) seg.position.z -= RIDGE_SEGMENTS * RIDGE_SPAN;
    }
    for (const pair of flankPairs) {
      pair.position.z += player.speed * dt;
      if (pair.position.z > 32) pair.position.z -= flankPairs.length * 42;
    }
    const strobePulse = 0.45 + 0.45 * Math.sin(simTime * 3.8);
    for (let i = 0; i < strobeSprites.length; i++) {
      strobeSprites[i].material.opacity = strobePulse * (i % 2 === 0 ? 1.0 : 0.72);
    }

    const mult = (1 + Math.floor(player.chain / 3) * 0.5) * (player.boosting ? 1.5 : 1) * (overdrive ? 1.25 : 1);
    for (let i = waves.length - 1; i >= 0; i--) {
      const w = waves[i];
      w.z += player.speed * dt;
      w.holder.position.z = w.z;

      const g = w.gate;
      g.curX = g.x + (g.swayAmp > 0 ? Math.sin(simTime * g.swaySpeed + g.swayPhase) * g.swayAmp : 0);
      g.visual.group.position.x = g.curX;
      g.visual.laneStrip.position.x = g.curX;
      g.visual.outer.rotation.z += dt * (g.apex ? 1.15 : 0.42);
      g.visual.inner.rotation.z -= dt * 0.65;
      g.visual.aperture.rotation.z += dt * 0.28;

      for (const p of w.pillars) {
        if (p.swayAmp > 0) {
          p.curX = p.x + Math.sin(simTime * p.swaySpeed + p.swayPhase) * p.swayAmp;
          p.mesh.position.x = p.curX;
        }
      }

      if (playing && !g.passed && Math.abs(w.z) < Math.max(1.8, player.speed * dt * 0.72)) {
        const dGate = Math.hypot(player.x - g.curX, player.y - g.y);
        if (dGate <= g.radius + 0.55) {
          g.passed = true;
          player.gates += 1;
          player.chain += 1;
          player.maxChain = Math.max(player.maxChain, player.chain);
          const pts = Math.round((g.apex ? 300 : 100) * mult);
          player.score += pts;
          player.boostCharge = Math.min(1, player.boostCharge + (g.apex ? 0.34 : 0.22));
          player.fovPulse = g.apex ? 8.5 : 5.4;
          const fxCol = g.apex ? 0xffca58 : 0x3df5a8;
          audio.playGate(player.chain, g.apex);
          spawnBurst(g.curX, g.y, 0, fxCol, g.apex ? 38 : 26, 23);
          spawnShockwave(g.curX, g.y, 0, fxCol, g.apex);
          g.visual.halo.material.opacity = 0.0;
          g.visual.aperture.visible = false;
          g.visual.inner.visible = false;
          g.visual.laneStrip.visible = false;

          if (player.chain % 10 === 0 && player.shields < 3) {
            player.shields += 1;
            showCallout("SHIELD +1 · CHAIN " + player.chain, "#ffca58", 1.25);
          } else {
            showCallout((g.apex ? "APEX +" : "GATE +") + pts + (player.chain >= 3 ? " · ×" + player.chain : ""), g.apex ? "#ffca58" : "#3df5a8", 0.92);
          }
        }
      }

      if (playing && !g.passed && w.z > 2.5) {
        g.passed = true;
        if (player.chain > 0) player.chain = 0;
      }

      if (playing && Math.abs(w.z) < 4.5) {
        for (const p of w.pillars) {
          const col = checkPillarCollision(player.x, player.y, 0, p.curX, p.y, w.z, p.w, p.h, p.d, SHIP_RADIUS);
          if (col.hit && !p.hit && player.invuln <= 0) {
            p.hit = true;
            player.shields -= 1;
            player.chain = 0;
            player.invuln = 1.25;
            player.trauma = player.shields <= 0 ? 1.0 : 0.72;
            player.hitstop = player.shields <= 0 ? 0.075 : 0.045;
            spawnBurst(player.x, player.y, 0, 0xff5c47, player.shields <= 0 ? 52 : 30, 29);
            spawnShockwave(player.x, player.y, 0, 0xff5c47, true);
            audio.playHit(player.shields <= 0);
            if (player.shields <= 0) {
              state = "gameover";
              if (player.score > bestScore) {
                bestScore = Math.floor(player.score);
                try { localStorage.setItem(STORAGE_KEY, String(bestScore)); } catch {}
              }
              if (elOverStats) {
                elOverStats.textContent = "SCORE " + Math.floor(player.score) + " · DIST " + Math.round(player.dist) + " m · GATES " + player.gates + " · GRAZES " + player.grazes + " · MAX CHAIN " + player.maxChain;
              }
              setOverlays();
            } else {
              showCallout("HULL BREACH · " + player.shields + " LEFT", "#ff5c47", 1.15);
            }
          } else if (col.graze && !p.grazed && !p.hit && player.invuln <= 0) {
            p.grazed = true;
            player.grazes += 1;
            const gPts = Math.round(50 * mult);
            player.score += gPts;
            player.boostCharge = Math.min(1, player.boostCharge + 0.18);
            player.trauma = Math.max(player.trauma, 0.22);
            spawnBurst(player.x, player.y, 0, 0xffca58, 14, 16);
            audio.playGraze();
            showCallout("GRAZE +" + gPts, "#ffca58", 0.72);
          }
        }
      }

      if (w.z > 22) {
        waveGroup.remove(w.holder);
        waves.splice(i, 1);
      }
    }

    while (waves.length < ACTIVE_WAVES) {
      const farthestZ = waves.reduce((m, w) => Math.min(m, w.z), -20);
      spawnWaveAt(farthestZ - WAVE_SPACING);
    }

    // Update shockwave rings
    for (const sw of shockwaves) {
      if (sw.life <= 0) continue;
      sw.life -= dt;
      if (sw.life <= 0) {
        sw.mesh.visible = false;
        continue;
      }
      const prog = 1 - sw.life / sw.maxLife;
      const scale = 0.9 + prog * 4.2;
      sw.mesh.scale.setScalar(scale);
      sw.mesh.position.z += player.speed * dt * 0.22;
      sw.mat.opacity = (1 - prog) * (1 - prog) * 0.9;
    }

    for (let i = 0; i < PARTICLE_COUNT; i++) {
      if (pLife[i] <= 0) { pPos[i * 3 + 1] = -999; continue; }
      pLife[i] -= dt;
      pPos[i * 3] += pVel[i].x * dt;
      pPos[i * 3 + 1] += pVel[i].y * dt;
      pPos[i * 3 + 2] += (pVel[i].z + player.speed * 0.45) * dt;
      pVel[i].multiplyScalar(0.95);
    }
    pGeo.attributes.position.needsUpdate = true;

    const streakLenScale = 1 + speedNorm * 1.9 + (player.boosting ? 1.4 : 0);
    for (let i = 0; i < STREAK_COUNT; i++) {
      const b = sBase[i];
      b.z += player.speed * dt * (player.boosting ? 1.45 : 1.05);
      if (b.z > 16) b.z -= 240;
      const j = i * 6;
      sPos[j] = b.x; sPos[j + 1] = b.y; sPos[j + 2] = b.z;
      sPos[j + 3] = b.x; sPos[j + 4] = b.y; sPos[j + 5] = b.z - b.len * streakLenScale;
    }
    sGeo.attributes.position.needsUpdate = true;
    sMat.opacity = 0.14 + speedNorm * 0.28 + (player.boosting ? 0.24 : 0);

    player.fovPulse = Math.max(0, player.fovPulse - dt * 18);
    player.trauma = Math.max(0, player.trauma - dt * 2.1);
    skyMat.uniforms.uBoost.value = player.boosting ? 1.0 : 0.0;

    const targetFov = 58 + speedNorm * 10 + (player.boosting ? 8 : 0) + player.fovPulse;
    camera.fov += (targetFov - camera.fov) * Math.min(1, dt * 8);
    camera.updateProjectionMatrix();

    const shake = player.trauma * player.trauma * 0.85;
    const sx = (Math.random() * 2 - 1) * shake;
    const sy = (Math.random() * 2 - 1) * shake;

    if (cruise) {
      camera.position.x += (player.x * 0.72 + Math.sin(simTime * 0.35) * 2.1 - camera.position.x) * dt * 2.2;
      camera.position.y += (player.y + 2.4 - camera.position.y) * dt * 2.2;
      camera.position.z += (11.6 - camera.position.z) * dt * 2.0;
      camera.lookAt(player.x * 0.45, player.y + 0.5, -42);
    } else {
      camera.position.x += (player.x * 0.76 - camera.position.x) * Math.min(1, dt * 6.5) + sx;
      camera.position.y += (player.y + 2.65 - camera.position.y) * Math.min(1, dt * 6.5) + sy;
      camera.position.z += ((player.boosting ? 12.6 : 11.2) - camera.position.z) * Math.min(1, dt * 5);
      camera.lookAt(player.x * 0.58, player.y + 0.35, -36);
      camera.rotation.z = player.roll * -0.14;
    }

    audio.updateEngine(playing, speedNorm, player.boosting, Math.abs(player.roll));
    if (playing) updateHud();

    renderer.render(scene, camera);
  }

  requestAnimationFrame(step);
}

init();
