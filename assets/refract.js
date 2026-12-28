/* REFRACT 3D — Three.js 0.170.0 Spectral Optics Bench
 * Zero external CDNs. Exact optics core: /assets/refract-core.js
 */
import * as THREE from "./vendor/three/three.module.min.js";

const Core = globalThis.RefractCore;
const { TABLE_W, TABLE_D, CH_META, LEVELS, normAngle, snapAngle, traceOptics, maskComponents } = Core;

const BEAM_Y = 0.62;
const DEG = Math.PI / 180;
const STORAGE_KEY = "zero_refract_cleared_v1";

const PAR_MOVES = [4, 2, 3, 5, 3, 5, 6, 6];

// ── DOM refs ────────────────────────────────────────────────────────
const stageEl = document.getElementById("stage");
const titleOverlay = document.getElementById("titleOverlay");
const clearOverlay = document.getElementById("clearOverlay");
const hudSector = document.getElementById("hudSector");
const hudName = document.getElementById("hudName");
const hudSensors = document.getElementById("hudSensors");
const hudMoves = document.getElementById("hudMoves");
const sensorStrip = document.getElementById("sensorStrip");
const hintBanner = document.getElementById("hintBanner");
const pieceLabel = document.getElementById("pieceLabel");
const pieceAngle = document.getElementById("pieceAngle");
const dockRotLeft = document.getElementById("btnRotLeft");
const dockRotRight = document.getElementById("btnRotRight");
const btnPrevPiece = document.getElementById("btnPrevPiece");
const btnNextPiece = document.getElementById("btnNextPiece");
const btnCam = document.getElementById("btnCam");
const btnHint = document.getElementById("btnHint");
const btnReset = document.getElementById("btnReset");
const btnAudio = document.getElementById("btnAudio");
const btnStart = document.getElementById("btnStart");
const btnNextLevel = document.getElementById("btnNextLevel");
const btnReplay = document.getElementById("btnReplay");
const clearStats = document.getElementById("clearStats");
const clearTitle = document.getElementById("clearTitle");
const sectorSelect = document.getElementById("sectorSelect");

// ── Procedural Web Audio ────────────────────────────────────────────
let audioCtx = null;
let audioMuted = false;
function ensureAudio() {
  if (audioMuted) return null;
  if (!audioCtx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (AC) audioCtx = new AC();
  }
  if (audioCtx && audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
  return audioCtx;
}
function playTick() {
  const ctx = ensureAudio(); if (!ctx) return;
  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = "triangle";
  osc.frequency.setValueAtTime(620, now);
  osc.frequency.exponentialRampToValueAtTime(190, now + 0.045);
  gain.gain.setValueAtTime(0.08, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.055);
  osc.connect(gain); gain.connect(ctx.destination);
  osc.start(now); osc.stop(now + 0.06);
}
function playSensorLock(idx) {
  const ctx = ensureAudio(); if (!ctx) return;
  const freqs = [523.25, 659.25, 783.99, 1046.5];
  const f = freqs[idx % freqs.length];
  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = "sine";
  osc.frequency.setValueAtTime(f, now);
  osc.frequency.exponentialRampToValueAtTime(f * 1.005, now + 0.35);
  gain.gain.setValueAtTime(0.001, now);
  gain.gain.linearRampToValueAtTime(0.11, now + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.45);
  osc.connect(gain); gain.connect(ctx.destination);
  osc.start(now); osc.stop(now + 0.48);
}
function playClearChord() {
  const ctx = ensureAudio(); if (!ctx) return;
  const now = ctx.currentTime;
  const notes = [261.63, 329.63, 392.0, 493.88, 587.33];
  notes.forEach((f, i) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = i % 2 === 0 ? "sine" : "triangle";
    const t0 = now + i * 0.055;
    osc.frequency.setValueAtTime(f, t0);
    gain.gain.setValueAtTime(0.001, t0);
    gain.gain.linearRampToValueAtTime(0.065, t0 + 0.04);
    gain.gain.exponentialRampToValueAtTime(0.0008, t0 + 1.15);
    osc.connect(gain); gain.connect(ctx.destination);
    osc.start(t0); osc.stop(t0 + 1.2);
  });
}

// ── Local storage ───────────────────────────────────────────────────
let clearedMap = {};
try { clearedMap = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}"); } catch { clearedMap = {}; }
function saveCleared(id, moves) {
  const prev = clearedMap[id];
  if (!prev || moves < prev) clearedMap[id] = moves;
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(clearedMap)); } catch {}
}

// ── Canvas textures ─────────────────────────────────────────────────
function makeBreadboardTextures() {
  const W = 1024, H = 640;
  const cCol = document.createElement("canvas"); cCol.width = W; cCol.height = H;
  const cBmp = document.createElement("canvas"); cBmp.width = W; cBmp.height = H;
  const ctx = cCol.getContext("2d");
  const btx = cBmp.getContext("2d");

  // Dark brushed anodized slate base
  const grad = ctx.createRadialGradient(W * 0.5, H * 0.5, 40, W * 0.5, H * 0.5, W * 0.65);
  grad.addColorStop(0, "#1c242d");
  grad.addColorStop(0.65, "#121820");
  grad.addColorStop(1, "#0b0f15");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);
  btx.fillStyle = "#c0c0c0";
  btx.fillRect(0, 0, W, H);

  // Fine brushed streaks
  for (let y = 0; y < H; y += 2) {
    const a = 0.014 + Math.random() * 0.022;
    ctx.fillStyle = Math.random() > 0.5 ? `rgba(180,205,230,${a})` : `rgba(0,0,0,${a * 1.4})`;
    ctx.fillRect(0, y, W, 1);
  }

  // Faint engraved coordinate grid (1m spacing across 20x12)
  ctx.strokeStyle = "rgba(200,162,86,0.10)";
  ctx.lineWidth = 1;
  const padX = (W / 21.2) * 0.6, padY = (H / 13.2) * 0.6;
  const usableW = W - padX * 2, usableH = H - padY * 2;
  for (let i = 0; i <= 20; i++) {
    const x = padX + (i / 20) * usableW;
    ctx.beginPath(); ctx.moveTo(x, padY); ctx.lineTo(x, H - padY); ctx.stroke();
  }
  for (let j = 0; j <= 12; j++) {
    const y = padY + (j / 12) * usableH;
    ctx.beginPath(); ctx.moveTo(padX, y); ctx.lineTo(W - padX, y); ctx.stroke();
  }

  // Major axis hairlines
  ctx.strokeStyle = "rgba(200,162,86,0.20)";
  ctx.beginPath(); ctx.moveTo(padX, H / 2); ctx.lineTo(W - padX, H / 2); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(W / 2, padY); ctx.lineTo(W / 2, H - padY); ctx.stroke();

  // Recessed M6 tapped optical mounting holes
  for (let i = 0; i <= 20; i++) {
    for (let j = 0; j <= 12; j++) {
      const x = padX + (i / 20) * usableW;
      const y = padY + (j / 12) * usableH;
      ctx.fillStyle = "#06080b";
      ctx.beginPath(); ctx.arc(x, y, 4.1, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = "rgba(180,195,215,0.13)";
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(x, y, 5.2, 0, Math.PI * 2); ctx.stroke();
      btx.fillStyle = "#202020";
      btx.beginPath(); btx.arc(x, y, 4.8, 0, Math.PI * 2); btx.fill();
    }
  }

  // Subtle brass border engraving
  ctx.strokeStyle = "rgba(200,162,86,0.42)";
  ctx.lineWidth = 2.5;
  ctx.strokeRect(padX - 10, padY - 10, usableW + 20, usableH + 20);

  const map = new THREE.CanvasTexture(cCol);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  const bumpMap = new THREE.CanvasTexture(cBmp);
  return { map, bumpMap };
}

function makeDialTexture(isMovable) {
  const S = 256;
  const c = document.createElement("canvas"); c.width = S; c.height = S;
  const ctx = c.getContext("2d");
  const cx = S / 2, cy = S / 2;
  ctx.fillStyle = isMovable ? "#1b1f25" : "#15191f";
  ctx.fillRect(0, 0, S, S);
  ctx.strokeStyle = isMovable ? "rgba(200,162,86,0.68)" : "rgba(120,136,148,0.42)";
  ctx.lineWidth = 3;
  ctx.beginPath(); ctx.arc(cx, cy, 114, 0, Math.PI * 2); ctx.stroke();
  if (isMovable) {
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2;
      const major = i % 6 === 0;
      const r1 = major ? 90 : 100, r2 = 113;
      ctx.strokeStyle = major ? "rgba(235,196,112,0.92)" : "rgba(200,162,86,0.48)";
      ctx.lineWidth = major ? 3 : 1.6;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
      ctx.lineTo(cx + Math.cos(a) * r2, cy + Math.sin(a) * r2);
      ctx.stroke();
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeLabelTexture(text, hex, sub = "") {
  const S = 192;
  const c = document.createElement("canvas"); c.width = S; c.height = S;
  const ctx = c.getContext("2d");
  ctx.clearRect(0, 0, S, S);
  ctx.fillStyle = "rgba(8,11,15,0.72)";
  ctx.beginPath(); ctx.arc(S / 2, S / 2, 74, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = hex;
  ctx.lineWidth = 6;
  ctx.beginPath(); ctx.arc(S / 2, S / 2, 68, 0, Math.PI * 2); ctx.stroke();
  ctx.fillStyle = hex;
  ctx.font = `700 ${text.length > 2 ? 40 : 54}px ui-monospace, SFMono-Regular, Menlo, monospace`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, S / 2, sub ? S / 2 - 8 : S / 2 + 2);
  if (sub) {
    ctx.fillStyle = "rgba(235,240,238,0.78)";
    ctx.font = "600 20px ui-monospace, monospace";
    ctx.fillText(sub, S / 2, S / 2 + 34);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeGlowSpriteTexture() {
  const S = 128;
  const c = document.createElement("canvas"); c.width = S; c.height = S;
  const ctx = c.getContext("2d");
  const g = ctx.createRadialGradient(S/2, S/2, 2, S/2, S/2, S/2);
  g.addColorStop(0.0, "rgba(255,255,255,1)");
  g.addColorStop(0.28, "rgba(255,255,255,0.68)");
  g.addColorStop(0.65, "rgba(255,255,255,0.18)");
  g.addColorStop(1.0, "rgba(255,255,255,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, S, S);
  return new THREE.CanvasTexture(c);
}


function makePillarAlphaTexture() {
  const W = 16, H = 256;
  const c = document.createElement("canvas"); c.width = W; c.height = H;
  const ctx = c.getContext("2d");
  const g = ctx.createLinearGradient(0, H, 0, 0);
  g.addColorStop(0.0, "rgba(255,255,255,0.95)");
  g.addColorStop(0.18, "rgba(255,255,255,0.58)");
  g.addColorStop(0.55, "rgba(255,255,255,0.18)");
  g.addColorStop(0.88, "rgba(255,255,255,0.02)");
  g.addColorStop(1.0, "rgba(255,255,255,0.0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  return new THREE.CanvasTexture(c);
}

// ── Renderer / Scene / Camera ───────────────────────────────────────
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.shadowMap.enabled = false;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.24;
stageEl.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x070a0f);
scene.fog = new THREE.FogExp2(0x070a0f, 0.017);

const camera = new THREE.PerspectiveCamera(36, 16 / 9, 0.1, 140);
const camPosCur = new THREE.Vector3(0, 18.5, 14.5);
const camLookCur = new THREE.Vector3(0, 0.15, 0.35);
const camPosTarget = camPosCur.clone();
const camLookTarget = camLookCur.clone();
let topView = false;
let pointerNdc = { x: 0, y: 0 };

// Lighting (studio observatory feel)
scene.add(new THREE.HemisphereLight(0xb8cde4, 0x262018, 1.05));
const keyLight = new THREE.DirectionalLight(0xfff1d8, 2.0);
keyLight.position.set(-8, 18, 10);
scene.add(keyLight);
const rimLight = new THREE.DirectionalLight(0x78bfff, 1.05);
rimLight.position.set(12, 10, -10);
scene.add(rimLight);
const warmRim = new THREE.PointLight(0xffb85e, 18, 42, 1.6);
warmRim.position.set(-9, 5, 7);
scene.add(warmRim);

// Shared materials
const matBrass = new THREE.MeshStandardMaterial({ color: 0xcda455, metalness: 0.88, roughness: 0.28 });
const matBrassDark = new THREE.MeshStandardMaterial({ color: 0x7a6030, metalness: 0.84, roughness: 0.38 });
const matSteel = new THREE.MeshStandardMaterial({ color: 0x3b444f, metalness: 0.78, roughness: 0.38 });
const matObsidian = new THREE.MeshStandardMaterial({ color: 0x161b22, metalness: 0.4, roughness: 0.62 });
const matMirrorFace = new THREE.MeshStandardMaterial({ color: 0xf4f8ff, metalness: 0.96, roughness: 0.06, emissive: 0x202a36, emissiveIntensity: 0.35 });
const matCopper = new THREE.MeshStandardMaterial({ color: 0xb96a42, metalness: 0.85, roughness: 0.32 });
const matCoral = new THREE.MeshStandardMaterial({ color: 0xff5c47, emissive: 0xff4632, emissiveIntensity: 0.55, roughness: 0.4 });
const glowTex = makeGlowSpriteTexture();
const pillarTex = makePillarAlphaTexture();
const dialTexMovable = makeDialTexture(true);
const dialTexLocked = makeDialTexture(false);

// ── Static Optical Table ────────────────────────────────────────────
const tableGroup = new THREE.Group();
scene.add(tableGroup);

const { map: bbMap, bumpMap: bbBump } = makeBreadboardTextures();
const slabGeo = new THREE.BoxGeometry(TABLE_W + 1.2, 0.86, TABLE_D + 1.2);
const slabSideMat = new THREE.MeshStandardMaterial({ color: 0x151b22, metalness: 0.68, roughness: 0.42 });
const slabTopMat = new THREE.MeshStandardMaterial({ map: bbMap, bumpMap: bbBump, bumpScale: 0.04, metalness: 0.42, roughness: 0.44 });
const slab = new THREE.Mesh(slabGeo, [slabSideMat, slabSideMat, slabTopMat, slabSideMat, slabSideMat, slabSideMat]);
slab.position.y = -0.43;
tableGroup.add(slab);

// Machined brass trim rails around the breadboard perimeter
const railH = 0.22, railT = 0.16;
const railLongGeo = new THREE.BoxGeometry(TABLE_W + 1.52, railH, railT);
const railShortGeo = new THREE.BoxGeometry(railT, railH, TABLE_D + 1.2);
for (const s of [-1, 1]) {
  const rl = new THREE.Mesh(railLongGeo, matBrass);
  rl.position.set(0, -0.06, s * (TABLE_D / 2 + 0.68));
  tableGroup.add(rl);
  const rs = new THREE.Mesh(railShortGeo, matBrass);
  rs.position.set(s * (TABLE_W / 2 + 0.68), -0.06, 0);
  tableGroup.add(rs);
}
// Corner brass clamps
const cornerGeo = new THREE.CylinderGeometry(0.32, 0.36, 0.32, 8);
for (const sx of [-1, 1]) {
  for (const sz of [-1, 1]) {
    const cap = new THREE.Mesh(cornerGeo, matBrass);
    cap.position.set(sx * (TABLE_W / 2 + 0.64), -0.02, sz * (TABLE_D / 2 + 0.64));
    tableGroup.add(cap);
    // Vibration-isolation legs
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.62, 6, 16), matSteel);
    leg.position.set(sx * (TABLE_W / 2 - 1.2), -3.86, sz * (TABLE_D / 2 - 1.1));
    tableGroup.add(leg);
  }
}

// Dark observatory floor grid far below table
const floorPlane = new THREE.Mesh(
  new THREE.PlaneGeometry(120, 120),
  new THREE.MeshBasicMaterial({ color: 0x05080c })
);
floorPlane.rotation.x = -Math.PI / 2;
floorPlane.position.y = -6.8;
scene.add(floorPlane);

// Ambient floating observatory dust motes
const dustCount = 120;
const dustPos = new Float32Array(dustCount * 3);
for (let i = 0; i < dustCount; i++) {
  dustPos[i * 3 + 0] = (Math.random() - 0.5) * 26;
  dustPos[i * 3 + 1] = 0.2 + Math.random() * 5.2;
  dustPos[i * 3 + 2] = (Math.random() - 0.5) * 16;
}
const dustGeo = new THREE.BufferGeometry();
dustGeo.setAttribute("position", new THREE.BufferAttribute(dustPos, 3));
const dustMat = new THREE.PointsMaterial({ color: 0xe6d4ad, size: 0.08, transparent: true, opacity: 0.32, depthWrite: false, blending: THREE.AdditiveBlending });
const dustPts = new THREE.Points(dustGeo, dustMat);
scene.add(dustPts);

// ── Dynamic Level & Beam Groups ─────────────────────────────────────
const levelGroup = new THREE.Group();
scene.add(levelGroup);
const beamGroup = new THREE.Group();
scene.add(beamGroup);

// State
let levelIdx = 0;
let pieceAngles = {};        // snapped authoritative angles
let displayAngles = {};      // smoothly lerped visual angles
let pieceMeshes = {};        // id -> { group, rotor, baseRing, hitTarget, piece }
let sensorMeshes = {};       // id -> { domeMat, ringMat, pillar, pillarMat, warnRing, decal, sensor }
let selectedId = null;
let moves = 0;
let wasSolved = false;
let lastMatchedIds = new Set();
let pulseNodes = [];         // traveling photon dots along beams
let started = false;
let hintVisible = false;
let dragState = null;
let clockTime = 0;
let clearTimer = null;

// Shared beam geometries
const unitCyl = new THREE.CylinderGeometry(1, 1, 1, 10, 1, true);
unitCyl.rotateZ(Math.PI / 2); // align along +X axis
const unitFloorRibbon = new THREE.PlaneGeometry(1, 1);
unitFloorRibbon.rotateX(-Math.PI / 2);

// Raycaster for pointer picking
const raycaster = new THREE.Raycaster();
const tablePlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -BEAM_Y);
const pickHitPt = new THREE.Vector3();

function clearGroup(g) {
  while (g.children.length > 0) {
    const ch = g.children.pop();
    ch.traverse(obj => {
      if (obj.geometry && obj.geometry !== unitCyl && obj.geometry !== unitFloorRibbon) obj.geometry.dispose();
      if (obj.material && obj.material.userData && obj.material.userData.dynamic) {
        if (obj.material.map && obj.material.map.userData && obj.material.map.userData.dynamic) obj.material.map.dispose();
        obj.material.dispose();
      }
    });
  }
}

function dynMat(m) { m.userData = { dynamic: true }; return m; }

function buildEmitterMesh(em) {
  const g = new THREE.Group();
  g.position.set(em.x, 0, em.z);
  g.rotation.y = -em.angle * DEG;

  const meta = CH_META[em.mask];
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.66, 0.76, 0.22, 8), matBrassDark);
  base.position.y = 0.11; g.add(base);
  const housing = new THREE.Mesh(new THREE.BoxGeometry(0.96, 0.56, 0.74), matObsidian);
  housing.position.set(-0.08, 0.56, 0); g.add(housing);
  // Copper cooling fins
  for (let i = 0; i < 3; i++) {
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.62, 0.82), matCopper);
    fin.position.set(-0.34 + i * 0.17, 0.56, 0); g.add(fin);
  }
  // Aperture barrel
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.24, 0.42, 16), matBrass);
  barrel.rotation.z = Math.PI / 2;
  barrel.position.set(0.46, BEAM_Y, 0); g.add(barrel);
  // Glowing emitter lens
  const lens = new THREE.Mesh(
    new THREE.SphereGeometry(0.16, 14, 14),
    dynMat(new THREE.MeshBasicMaterial({ color: meta.num }))
  );
  lens.position.set(0.62, BEAM_Y, 0); g.add(lens);
  // Floor label
  const lblTex = makeLabelTexture(meta.id, meta.hex);
  lblTex.userData = { dynamic: true };
  const decal = new THREE.Mesh(
    new THREE.PlaneGeometry(0.84, 0.84),
    dynMat(new THREE.MeshBasicMaterial({ map: lblTex, transparent: true, depthWrite: false }))
  );
  decal.rotation.x = -Math.PI / 2;
  decal.position.set(em.x, 0.028, em.z + 1.02); levelGroup.add(decal);

  levelGroup.add(g);
}

function buildSensorMesh(s) {
  const g = new THREE.Group();
  g.position.set(s.x, 0, s.z);
  const meta = CH_META[s.needMask];
  const r = s.r || 0.68;

  const pedestal = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.96, r * 1.12, 0.24, 24), matSteel);
  pedestal.position.y = 0.12; g.add(pedestal);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(r * 0.92, 0.06, 12, 32), matBrass);
  rim.rotation.x = Math.PI / 2; rim.position.y = 0.26; g.add(rim);

  // Glowing progress/status ring
  const ringMat = dynMat(new THREE.MeshBasicMaterial({ color: meta.num, transparent: true, opacity: 0.45 }));
  const ring = new THREE.Mesh(new THREE.TorusGeometry(r * 0.98, 0.045, 10, 36), ringMat);
  ring.rotation.x = Math.PI / 2; ring.position.y = 0.06; g.add(ring);

  // Wrong-spectrum warning collar
  const warnMat = dynMat(new THREE.MeshBasicMaterial({ color: 0xff5c47, transparent: true, opacity: 0 }));
  const warnRing = new THREE.Mesh(new THREE.TorusGeometry(r * 1.18, 0.04, 8, 36), warnMat);
  warnRing.rotation.x = Math.PI / 2; warnRing.position.y = 0.08; g.add(warnRing);

  // Photodiode dome
  const domeMat = dynMat(new THREE.MeshStandardMaterial({
    color: meta.num,
    emissive: meta.num,
    emissiveIntensity: 0.28,
    roughness: 0.2,
    metalness: 0.1,
    transparent: true,
    opacity: 0.78,
  }));
  const dome = new THREE.Mesh(new THREE.SphereGeometry(r * 0.66, 20, 16, 0, Math.PI * 2, 0, Math.PI * 0.56), domeMat);
  dome.position.y = 0.24; g.add(dome);

  // Vertical lock celebration light pillar (hidden until matched)
  const pillarMat = dynMat(new THREE.MeshBasicMaterial({
    color: meta.num,
    map: pillarTex,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  }));
  const pillar = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.42, r * 0.62, 6.2, 20, 1, true), pillarMat);
  pillar.position.y = 3.34; g.add(pillar);

  // Floating floor badge (accessible letter code)
  const sub = maskComponents(s.needMask);
  const lblTex = makeLabelTexture(meta.id, meta.hex, sub.length > 1 ? sub : "");
  lblTex.userData = { dynamic: true };
  const decal = new THREE.Mesh(
    new THREE.PlaneGeometry(0.92, 0.92),
    dynMat(new THREE.MeshBasicMaterial({ map: lblTex, transparent: true, depthWrite: false }))
  );
  decal.rotation.x = -Math.PI / 2;
  decal.position.set(r + 0.62, 0.028, 0); g.add(decal);

  levelGroup.add(g);
  sensorMeshes[s.id] = { domeMat, ringMat, warnMat, pillar, pillarMat, sensor: s };
}

function buildBaffleMesh(b) {
  const r = b.r || 0.6;
  const g = new THREE.Group();
  g.position.set(b.x, 0, b.z);
  const col = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.88, r, 1.48, 8), matObsidian);
  col.position.y = 0.74; g.add(col);
  const collar = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.98, r * 1.02, 0.14, 8), matCoral);
  collar.position.y = 0.12; g.add(collar);
  const topRing = new THREE.Mesh(new THREE.TorusGeometry(r * 0.82, 0.04, 8, 8), matBrassDark);
  topRing.rotation.x = Math.PI / 2; topRing.position.y = 1.48; g.add(topRing);
  const cap = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.62, r * 0.88, 0.18, 8), matSteel);
  cap.position.y = 1.57; g.add(cap);
  levelGroup.add(g);
}

function buildPieceMesh(p) {
  const g = new THREE.Group();
  g.position.set(p.x, 0, p.z);
  const movable = !p.locked;

  // Mount base (circular brass dial for movable, bolted steel square for locked)
  if (movable) {
    const plinth = new THREE.Mesh(new THREE.CylinderGeometry(0.86, 0.96, 0.18, 32), matBrassDark);
    plinth.position.y = 0.09; g.add(plinth);
    const dialFace = new THREE.Mesh(
      new THREE.CircleGeometry(0.84, 32),
      dynMat(new THREE.MeshStandardMaterial({ map: dialTexMovable, metalness: 0.4, roughness: 0.52 }))
    );
    dialFace.rotation.x = -Math.PI / 2; dialFace.position.y = 0.185; g.add(dialFace);
  } else {
    const plinth = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.16, 1.18), matSteel);
    plinth.position.y = 0.08; g.add(plinth);
    const dialFace = new THREE.Mesh(
      new THREE.CircleGeometry(0.54, 24),
      dynMat(new THREE.MeshStandardMaterial({ map: dialTexLocked, metalness: 0.4, roughness: 0.55 }))
    );
    dialFace.rotation.x = -Math.PI / 2; dialFace.position.y = 0.165; g.add(dialFace);
    for (const sx of [-0.46, 0.46]) {
      for (const sz of [-0.46, 0.46]) {
        const bolt = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.08, 6), matBrassDark);
        bolt.position.set(sx, 0.18, sz); g.add(bolt);
      }
    }
  }

  // Selection highlight ring
  const selMat = dynMat(new THREE.MeshBasicMaterial({ color: 0x3df5a8, transparent: true, opacity: 0 }));
  const selRing = new THREE.Mesh(new THREE.TorusGeometry(1.06, 0.055, 8, 40), selMat);
  selRing.rotation.x = Math.PI / 2; selRing.position.y = 0.07; g.add(selRing);

  // Rotor group rotated by -angleDeg around Y (matches XZ math: +angle rotates +X toward +Z)
  const rotor = new THREE.Group();
  rotor.rotation.y = -p.startAngle * DEG;
  g.add(rotor);

  if (p.type === "mirror") {
    const L = (p.halfLen || 0.92) * 2;
    const back = new THREE.Mesh(new THREE.BoxGeometry(L, 0.98, 0.16), matObsidian);
    back.position.y = 0.64; rotor.add(back);
    // Reflective front & rear first-surface silver sheets
    const blade = new THREE.Mesh(new THREE.BoxGeometry(L - 0.06, 0.88, 0.21), matMirrorFace);
    blade.position.y = 0.64; rotor.add(blade);
    const topCap = new THREE.Mesh(new THREE.BoxGeometry(L + 0.08, 0.08, 0.25), movable ? matBrass : matSteel);
    topCap.position.y = 1.15; rotor.add(topCap);
    const botCap = new THREE.Mesh(new THREE.BoxGeometry(L + 0.08, 0.08, 0.25), movable ? matBrass : matSteel);
    botCap.position.y = 0.20; rotor.add(botCap);
  } else if (p.type === "splitter") {
    const L = (p.halfLen || 0.92) * 2;
    const glassMat = dynMat(new THREE.MeshStandardMaterial({
      color: 0x5ce8ff,
      emissive: 0x1ba3c7,
      emissiveIntensity: 0.42,
      transparent: true,
      opacity: 0.46,
      roughness: 0.08,
      metalness: 0.25,
    }));
    const pane = new THREE.Mesh(new THREE.BoxGeometry(L - 0.08, 0.92, 0.08), glassMat);
    pane.position.y = 0.64; rotor.add(pane);
    const frameL = new THREE.Mesh(new THREE.BoxGeometry(0.11, 1.0, 0.16), matBrass);
    frameL.position.set(-L / 2 + 0.02, 0.64, 0); rotor.add(frameL);
    const frameR = frameL.clone(); frameR.position.x = L / 2 - 0.02; rotor.add(frameR);
    const topBar = new THREE.Mesh(new THREE.BoxGeometry(L + 0.04, 0.07, 0.14), matBrass);
    topBar.position.y = 1.14; rotor.add(topBar);
  } else if (p.type === "filter") {
    const L = (p.halfLen || 0.88) * 2;
    const fMeta = CH_META[p.filterMask];
    const crystalMat = dynMat(new THREE.MeshStandardMaterial({
      color: fMeta.num,
      emissive: fMeta.num,
      emissiveIntensity: 0.55,
      transparent: true,
      opacity: 0.62,
      roughness: 0.12,
    }));
    const pane = new THREE.Mesh(new THREE.BoxGeometry(L - 0.1, 0.92, 0.14), crystalMat);
    pane.position.y = 0.64; rotor.add(pane);
    const postL = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.04, 0.22), matSteel);
    postL.position.set(-L / 2 + 0.04, 0.64, 0); rotor.add(postL);
    const postR = postL.clone(); postR.position.x = L / 2 - 0.04; rotor.add(postR);
    // Small color badge floating on floor beside locked filter
    const fLbl = makeLabelTexture(fMeta.id, fMeta.hex);
    fLbl.userData = { dynamic: true };
    const fd = new THREE.Mesh(
      new THREE.PlaneGeometry(0.68, 0.68),
      dynMat(new THREE.MeshBasicMaterial({ map: fLbl, transparent: true, depthWrite: false }))
    );
    fd.rotation.x = -Math.PI / 2; fd.position.set(0, 0.03, 0.95); g.add(fd);
  } else if (p.type === "prism") {
    const R = p.radius || 1.35;
    const shape = new THREE.Shape();
    for (let i = 0; i < 3; i++) {
      const a = (i * 2 * Math.PI) / 3;
      // Negate sin(a) so Shape XY -> rotated X(-90°) maps local +Y to world -Z -> matches Core +Z!
      const x = Math.cos(a) * R, y = -Math.sin(a) * R;
      if (i === 0) shape.moveTo(x, y); else shape.lineTo(x, y);
    }
    shape.closePath();
    const extGeo = new THREE.ExtrudeGeometry(shape, { depth: 1.06, bevelEnabled: true, bevelThickness: 0.04, bevelSize: 0.035, bevelSegments: 2 });
    extGeo.rotateX(-Math.PI / 2);
    const glassMat = dynMat(new THREE.MeshPhysicalMaterial({
      color: 0xdff4ff,
      emissive: 0x1a3f5c,
      emissiveIntensity: 0.25,
      transparent: true,
      opacity: 0.36,
      roughness: 0.06,
      metalness: 0.08,
      clearcoat: 1.0,
      clearcoatRoughness: 0.05,
      depthWrite: false,
    }));
    const prism = new THREE.Mesh(extGeo, glassMat);
    prism.position.y = 0.22; rotor.add(prism);
    const edges = new THREE.LineSegments(
      new THREE.EdgesGeometry(extGeo, 12),
      dynMat(new THREE.LineBasicMaterial({ color: 0xa2e8ff, transparent: true, opacity: 0.9 }))
    );
    edges.position.y = 0.22; rotor.add(edges);
    // Subtle brass corner apex cap marker
    const apexMark = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.2, 6), matBrass);
    apexMark.position.set(R * 0.88, 1.38, 0); rotor.add(apexMark);
  }

  // Invisible generous hit target cylinder for easy pointer/touch selection
  const hitMesh = new THREE.Mesh(
    new THREE.CylinderGeometry(1.18, 1.18, 1.35, 16),
    new THREE.MeshBasicMaterial({ visible: false })
  );
  hitMesh.position.y = 0.68;
  hitMesh.userData = { pieceId: p.id, movable };
  g.add(hitMesh);

  levelGroup.add(g);
  pieceMeshes[p.id] = { group: g, rotor, selMat, hitMesh, piece: p };
}

// ── Beam Rendering ──────────────────────────────────────────────────
function rebuildBeams() {
  clearGroup(beamGroup);
  pulseNodes = [];
  const lvl = LEVELS[levelIdx];
  const res = traceOptics(lvl, pieceAngles);

  for (const seg of res.segments) {
    const dx = seg.bx - seg.ax, dz = seg.bz - seg.az;
    const len = Math.hypot(dx, dz);
    if (len < 0.04) continue;
    const cx = (seg.ax + seg.bx) * 0.5;
    const cz = (seg.az + seg.bz) * 0.5;
    const yaw = -Math.atan2(dz, dx);
    const meta = CH_META[seg.mask];
    const pow = Math.min(1.0, Math.max(0.45, seg.power));

    // 1. Crisp saturated inner filament core
    const core = new THREE.Mesh(
      unitCyl,
      dynMat(new THREE.MeshBasicMaterial({
        color: seg.mask === 7 ? 0xfffdf8 : new THREE.Color(meta.num).lerp(new THREE.Color(0xffffff), 0.28),
        transparent: true,
        opacity: 0.98 * pow,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }))
    );
    core.position.set(cx, BEAM_Y, cz);
    core.rotation.y = yaw;
    core.scale.set(len, 0.032, 0.032);
    beamGroup.add(core);

    // 2. Vivid mid-sheath
    const halo = new THREE.Mesh(
      unitCyl,
      dynMat(new THREE.MeshBasicMaterial({
        color: meta.num,
        transparent: true,
        opacity: (seg.inside ? 0.44 : 0.62) * pow,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }))
    );
    halo.position.set(cx, BEAM_Y, cz);
    halo.rotation.y = yaw;
    halo.scale.set(len, 0.105, 0.105);
    beamGroup.add(halo);

    // 2b. Wide soft additive outer aura
    const aura = new THREE.Mesh(
      unitCyl,
      dynMat(new THREE.MeshBasicMaterial({
        color: meta.num,
        transparent: true,
        opacity: (seg.inside ? 0.16 : 0.26) * pow,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }))
    );
    aura.position.set(cx, BEAM_Y, cz);
    aura.rotation.y = yaw;
    aura.scale.set(len, 0.24, 0.24);
    beamGroup.add(aura);

    // 3. Rich floor caustic light wash on the breadboard
    const floorWash = new THREE.Mesh(
      unitFloorRibbon,
      dynMat(new THREE.MeshBasicMaterial({
        color: meta.num,
        transparent: true,
        opacity: 0.34 * pow,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }))
    );
    floorWash.position.set(cx, 0.032, cz);
    floorWash.rotation.y = yaw;
    floorWash.scale.set(len, 1, 0.96);
    beamGroup.add(floorWash);

    // 4. Traveling photon spark node(s)
    if (len > 1.0 && !seg.inside) {
      const count = Math.min(3, Math.max(1, Math.floor(len / 4.2)));
      for (let i = 0; i < count; i++) {
        const sp = new THREE.Sprite(
          dynMat(new THREE.SpriteMaterial({ map: glowTex, color: 0xffffff, transparent: true, opacity: 0.72 * pow, blending: THREE.AdditiveBlending, depthWrite: false }))
        );
        sp.scale.set(0.36, 0.36, 1);
        beamGroup.add(sp);
        pulseNodes.push({
          sprite: sp,
          ax: seg.ax, az: seg.az, bx: seg.bx, bz: seg.bz,
          len,
          phase: i / count + Math.random() * 0.25,
          speed: 5.5 / len,
        });
      }
    }
  }

  // Impact flares at bounces, prisms, baffles, sensors
  for (const imp of res.impacts) {
    const meta = CH_META[imp.mask];
    const sz = imp.kind === "sensor" ? 0.95 : imp.kind === "prism" ? 0.85 : 0.62;
    const sp = new THREE.Sprite(
      dynMat(new THREE.SpriteMaterial({ map: glowTex, color: meta.num, transparent: true, opacity: imp.kind === "baffle" ? 0.55 : 0.9, blending: THREE.AdditiveBlending, depthWrite: false }))
    );
    sp.position.set(imp.x, BEAM_Y, imp.z);
    sp.scale.set(sz, sz, 1);
    beamGroup.add(sp);
  }

  // Update sensor dome states + lock audio
  const nowMatched = new Set();
  for (const s of lvl.sensors) {
    const hit = res.sensorHits[s.id];
    const sm = sensorMeshes[s.id];
    if (!sm) continue;
    if (hit.matched) {
      nowMatched.add(s.id);
      sm.domeMat.emissiveIntensity = 1.45;
      sm.domeMat.opacity = 1.0;
      sm.ringMat.opacity = 0.95;
      sm.warnMat.opacity = 0;
      sm.pillarMat.opacity = 0.72;
      if (started && !lastMatchedIds.has(s.id)) playSensorLock(nowMatched.size - 1);
    } else if (hit.over) {
      sm.domeMat.emissiveIntensity = 0.65;
      sm.domeMat.opacity = 0.86;
      sm.ringMat.opacity = 0.5;
      sm.warnMat.opacity = 0.92;
      sm.pillarMat.opacity = 0;
    } else {
      sm.domeMat.emissiveIntensity = 0.26;
      sm.domeMat.opacity = 0.72;
      sm.ringMat.opacity = 0.42;
      sm.warnMat.opacity = 0;
      sm.pillarMat.opacity = 0;
    }
  }
  lastMatchedIds = nowMatched;

  updateHud(res);

  if (res.solved && !wasSolved) {
    wasSolved = true;
    saveCleared(lvl.id, moves);
    if (started) {
      playClearChord();
      if (clearTimer) clearTimeout(clearTimer);
      clearTimer = setTimeout(() => { clearTimer = null; if (wasSolved && LEVELS[levelIdx].id === lvl.id) showClear(lvl); }, 420);
    }
  } else if (!res.solved) {
    wasSolved = false;
    clearOverlay.hidden = true;
  }
}

function updateHud(res) {
  const lvl = LEVELS[levelIdx];
  hudSector.textContent = `S${String(lvl.id).padStart(2, "0")}/0${LEVELS.length}`;
  hudName.textContent = lvl.name;
  hudSensors.textContent = `${res.litCount}/${res.totalSensors}`;
  hudMoves.textContent = String(moves);

  // Sensor status chips
  sensorStrip.innerHTML = "";
  for (const s of lvl.sensors) {
    const hit = res.sensorHits[s.id];
    const m = CH_META[s.needMask];
    const chip = document.createElement("span");
    chip.className = "schip" + (hit.matched ? " lit" : hit.over ? " over" : "");
    const dot = document.createElement("span");
    dot.className = "sdot";
    dot.style.background = m.hex;
    dot.style.boxShadow = hit.matched ? `0 0 8px ${m.hex}` : "none";
    const txt = document.createElement("span");
    if (hit.over) {
      txt.textContent = `${m.id} (${maskComponents(s.needMask)}) · got ${maskComponents(hit.mask)}`;
    } else {
      txt.textContent = `${m.id}${hit.matched ? " LOCK" : ""}`;
    }
    chip.appendChild(dot); chip.appendChild(txt);
    sensorStrip.appendChild(chip);
  }

  // Selected piece readout
  const pm = selectedId && pieceMeshes[selectedId];
  if (pm) {
    const typeNames = { mirror: "Mirror", splitter: "50/50 Splitter", prism: "Flint Prism", filter: "Filter" };
    pieceLabel.textContent = typeNames[pm.piece.type] || pm.piece.type;
    pieceAngle.textContent = `${String(Math.round(normAngle(pieceAngles[selectedId]))).padStart(3, "0")}°`;
  } else {
    pieceLabel.textContent = "No piece";
    pieceAngle.textContent = "---";
  }

  // Update dropdown checkmarks
  for (const opt of sectorSelect.options) {
    const id = Number(opt.value);
    const l = LEVELS[id - 1];
    opt.textContent = `S0${id} · ${l.name}${clearedMap[id] ? " ✓" : ""}`;
  }
}

function showClear(lvl) {
  clearTitle.textContent = lvl.id === LEVELS.length ? "BENCH CALIBRATED" : `SECTOR 0${lvl.id} LOCKED`;
  const par = PAR_MOVES[lvl.id - 1] || 4;
  const cnt = lvl.sensors.length;
  clearStats.textContent = cnt === 1 ? `Photodiode locked in ${moves} turns (par ${par}).` : `All ${cnt} photodiodes locked in ${moves} turns (par ${par}).`;
  btnNextLevel.textContent = lvl.id === LEVELS.length ? "Back to S01 →" : `Sector 0${lvl.id + 1} →`;
  clearOverlay.hidden = false;
}

function movableIds() {
  return LEVELS[levelIdx].pieces.filter(p => !p.locked).map(p => p.id);
}

function loadLevel(idx, keepTitle = false) {
  levelIdx = (idx + LEVELS.length) % LEVELS.length;
  const lvl = LEVELS[levelIdx];
  clearGroup(levelGroup);
  pieceAngles = {};
  displayAngles = {};
  pieceMeshes = {};
  sensorMeshes = {};
  lastMatchedIds = new Set();
  moves = 0;
  wasSolved = false;
  if (clearTimer) { clearTimeout(clearTimer); clearTimer = null; }
  clearOverlay.hidden = true;
  hintBanner.textContent = lvl.hint;
  hintBanner.hidden = !hintVisible;
  sectorSelect.value = String(lvl.id);

  for (const em of lvl.emitters) buildEmitterMesh(em);
  for (const b of lvl.baffles || []) buildBaffleMesh(b);
  for (const s of lvl.sensors) buildSensorMesh(s);
  for (const p of lvl.pieces) {
    pieceAngles[p.id] = p.startAngle;
    displayAngles[p.id] = p.startAngle;
    buildPieceMesh(p);
  }

  const movs = movableIds();
  selectedId = movs[0] || null;
  rebuildBeams();
  if (!keepTitle) titleOverlay.hidden = true;
}

function rotateSelected(deltaDeg) {
  if (!selectedId || !pieceMeshes[selectedId]) return;
  if (pieceMeshes[selectedId].piece.locked) return;
  const next = snapAngle(pieceAngles[selectedId] + deltaDeg, 15);
  if (next === pieceAngles[selectedId]) return;
  pieceAngles[selectedId] = next;
  moves++;
  playTick();
  rebuildBeams();
}

function cycleSelection(step) {
  const movs = movableIds();
  if (!movs.length) return;
  const cur = Math.max(0, movs.indexOf(selectedId));
  selectedId = movs[(cur + step + movs.length) % movs.length];
  updateHud(traceOptics(LEVELS[levelIdx], pieceAngles));
}

// ── Camera framing ──────────────────────────────────────────────────
function updateCameraTargets() {
  const w = stageEl.clientWidth || 1280;
  const h = stageEl.clientHeight || 720;
  const aspect = w / Math.max(1, h);
  // Exact FOV fit for full 22.8m wide x 14.5m deep slab on both desktop & portrait mobile
  const vTan = Math.tan(camera.fov * 0.5 * DEG);
  const hTan = Math.max(0.18, vTan * aspect);
  const dWidth = 11.7 / hTan;
  if (topView) {
    const dist = Math.max(25.0, 11.8 / hTan);
    camPosTarget.set(0, dist, 0.01);
    camLookTarget.set(0, 0, 0);
  } else {
    const dist = Math.max(22.2, dWidth * 1.02);
    camPosTarget.set(0, dist * 0.785, dist * 0.62);
    camLookTarget.set(0, 0.15, 0.25);
  }
}

function resize() {
  const w = stageEl.clientWidth || 800;
  const h = stageEl.clientHeight || 500;
  camera.aspect = w / Math.max(1, h);
  camera.updateProjectionMatrix();
  renderer.setSize(w, h, false);
  updateCameraTargets();
}
window.addEventListener("resize", resize);

// ── Pointer Interaction (pick + tap-rotate or circular drag) ────────
function getHitCoords(ev) {
  const rect = renderer.domElement.getBoundingClientRect();
  const nx = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
  const ny = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
  pointerNdc.x = nx; pointerNdc.y = ny;
  raycaster.setFromCamera({ x: nx, y: ny }, camera);
  return { nx, ny };
}

renderer.domElement.addEventListener("pointerdown", ev => {
  if (!started) return;
  ensureAudio();
  getHitCoords(ev);
  const targets = Object.values(pieceMeshes).filter(pm => !pm.piece.locked).map(pm => pm.hitMesh);
  const hits = raycaster.intersectObjects(targets, false);
  if (hits.length > 0) {
    const pid = hits[0].object.userData.pieceId;
    const wasSel = selectedId === pid;
    selectedId = pid;
    const pm = pieceMeshes[pid];
    raycaster.ray.intersectPlane(tablePlane, pickHitPt);
    const initMouseAng = Math.atan2(pickHitPt.z - pm.piece.z, pickHitPt.x - pm.piece.x) / DEG;
    dragState = {
      pid,
      wasSel,
      startX: ev.clientX,
      startY: ev.clientY,
      initMouseAng,
      initPieceAng: pieceAngles[pid],
      moved: false,
    };
    renderer.domElement.setPointerCapture(ev.pointerId);
    updateHud(traceOptics(LEVELS[levelIdx], pieceAngles));
  }
});

renderer.domElement.addEventListener("pointermove", ev => {
  getHitCoords(ev);
  if (!dragState) return;
  const dist = Math.hypot(ev.clientX - dragState.startX, ev.clientY - dragState.startY);
  if (dist > 8) dragState.moved = true;
  if (!dragState.moved) return;
  const pm = pieceMeshes[dragState.pid];
  raycaster.ray.intersectPlane(tablePlane, pickHitPt);
  const curMouseAng = Math.atan2(pickHitPt.z - pm.piece.z, pickHitPt.x - pm.piece.x) / DEG;
  const target = snapAngle(dragState.initPieceAng + (curMouseAng - dragState.initMouseAng), 15);
  if (target !== pieceAngles[dragState.pid]) {
    pieceAngles[dragState.pid] = target;
    moves++;
    playTick();
    rebuildBeams();
  }
});

renderer.domElement.addEventListener("pointerup", ev => {
  if (!dragState) return;
  if (!dragState.moved && dragState.wasSel) {
    rotateSelected(15);
  }
  dragState = null;
  try { renderer.domElement.releasePointerCapture(ev.pointerId); } catch {}
});

renderer.domElement.addEventListener("wheel", ev => {
  if (!started || !selectedId) return;
  ev.preventDefault();
  rotateSelected(ev.deltaY > 0 ? 15 : -15);
}, { passive: false });

// ── Keyboard & UI buttons ───────────────────────────────────────────
window.addEventListener("keydown", ev => {
  if (ev.target && /SELECT|INPUT/.test(ev.target.tagName)) return;
  const k = ev.key.toLowerCase();
  if (!started && (k === "enter" || k === " ")) { ev.preventDefault(); startGame(); return; }
  if (k === "arrowleft" || k === "a" || k === "q") { ev.preventDefault(); rotateSelected(-15); }
  else if (k === "arrowright" || k === "d" || k === "e") { ev.preventDefault(); rotateSelected(15); }
  else if (k === "tab") { ev.preventDefault(); cycleSelection(ev.shiftKey ? -1 : 1); }
  else if (k === "v") { topView = !topView; btnCam.classList.toggle("active", topView); updateCameraTargets(); }
  else if (k === "h") { hintVisible = !hintVisible; hintBanner.hidden = !hintVisible; btnHint.classList.toggle("active", hintVisible); }
  else if (k === "r") { loadLevel(levelIdx); }
  else if (k === "m") { audioMuted = !audioMuted; btnAudio.textContent = audioMuted ? "Sound Off" : "Sound On"; }
  else if (k >= "1" && k <= "8") { started = true; loadLevel(Number(k) - 1); }
});

function startGame() {
  started = true;
  ensureAudio();
  titleOverlay.hidden = true;
  playTick();
}

btnStart.addEventListener("click", startGame);
dockRotLeft.addEventListener("click", () => { if (!started) startGame(); rotateSelected(-15); });
dockRotRight.addEventListener("click", () => { if (!started) startGame(); rotateSelected(15); });
btnPrevPiece.addEventListener("click", () => cycleSelection(-1));
btnNextPiece.addEventListener("click", () => cycleSelection(1));
btnCam.addEventListener("click", () => { topView = !topView; btnCam.classList.toggle("active", topView); btnCam.textContent = topView ? "3/4 View" : "Top View"; updateCameraTargets(); });
btnHint.addEventListener("click", () => { hintVisible = !hintVisible; hintBanner.hidden = !hintVisible; btnHint.classList.toggle("active", hintVisible); });
btnReset.addEventListener("click", () => loadLevel(levelIdx));
btnAudio.addEventListener("click", () => { audioMuted = !audioMuted; btnAudio.textContent = audioMuted ? "Sound Off" : "Sound On"; });
btnNextLevel.addEventListener("click", () => loadLevel(levelIdx + 1));
btnReplay.addEventListener("click", () => loadLevel(levelIdx));
sectorSelect.addEventListener("change", () => { started = true; loadLevel(Number(sectorSelect.value) - 1); });

// Populate sector dropdown
LEVELS.forEach(l => {
  const opt = document.createElement("option");
  opt.value = String(l.id);
  opt.textContent = `S0${l.id} · ${l.name}`;
  sectorSelect.appendChild(opt);
});

// Read URL params (?level=1..8, ?view=top)
const params = new URLSearchParams(location.search);
const reqLvl = Number(params.get("level"));
if (params.get("view") === "top") {
  topView = true;
  btnCam.classList.add("active");
  btnCam.textContent = "3/4 View";
}
const initIdx = reqLvl >= 1 && reqLvl <= LEVELS.length ? reqLvl - 1 : 0;
loadLevel(initIdx, !(reqLvl >= 1));
if (reqLvl >= 1) { started = true; titleOverlay.hidden = true; }
resize();
camPosCur.copy(camPosTarget);
camLookCur.copy(camLookTarget);

// ── Animation Loop ──────────────────────────────────────────────────
let lastT = performance.now();
function shortestDeltaDeg(from, to) {
  let d = ((to - from + 540) % 360) - 180;
  return d;
}

function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, (now - lastT) / 1000);
  lastT = now;
  clockTime += dt;

  // Smooth camera transition + gentle parallax sway
  const swayX = topView ? 0 : pointerNdc.x * 0.65 + Math.sin(clockTime * 0.35) * 0.25;
  const swayZ = topView ? 0 : -pointerNdc.y * 0.35;
  camPosCur.x += (camPosTarget.x + swayX - camPosCur.x) * Math.min(1, dt * 6);
  camPosCur.y += (camPosTarget.y - camPosCur.y) * Math.min(1, dt * 6);
  camPosCur.z += (camPosTarget.z + swayZ - camPosCur.z) * Math.min(1, dt * 6);
  camLookCur.lerp(camLookTarget, Math.min(1, dt * 6));
  camera.position.copy(camPosCur);
  camera.lookAt(camLookCur);

  // Smooth turret dial rotation & selection pulse
  for (const [pid, pm] of Object.entries(pieceMeshes)) {
    const cur = displayAngles[pid];
    const tgt = pieceAngles[pid];
    const diff = shortestDeltaDeg(cur, tgt);
    displayAngles[pid] = Math.abs(diff) < 0.08 ? tgt : cur + diff * Math.min(1, dt * 16);
    pm.rotor.rotation.y = -displayAngles[pid] * DEG;
    const isSel = pid === selectedId && !pm.piece.locked && started;
    const tgtOp = isSel ? 0.55 + Math.sin(clockTime * 4.5) * 0.25 : 0;
    pm.selMat.opacity += (tgtOp - pm.selMat.opacity) * Math.min(1, dt * 12);
  }

  // Subtle pulsing lock pillars & traveling photons
  for (const sm of Object.values(sensorMeshes)) {
    if (sm.pillarMat.opacity > 0.02) {
      sm.pillar.rotation.y += dt * 0.6;
      sm.pillarMat.opacity = 0.64 + Math.sin(clockTime * 3.0) * 0.10;
    }
  }
  for (const pn of pulseNodes) {
    pn.phase = (pn.phase + pn.speed * dt) % 1;
    pn.sprite.position.set(
      pn.ax + (pn.bx - pn.ax) * pn.phase,
      BEAM_Y,
      pn.az + (pn.bz - pn.az) * pn.phase
    );
  }

  // Drift dust motes softly
  dustPts.rotation.y = clockTime * 0.015;

  renderer.render(scene, camera);
}
requestAnimationFrame(frame);

// Clean read-only debug handle (plus test-only angle helper for QA)
window.__REFRACT_STATE__ = () => {
  const lvl = LEVELS[levelIdx];
  const res = traceOptics(lvl, pieceAngles);
  return {
    level: lvl.id, name: lvl.name, started, moves, selectedId, topView,
    litCount: res.litCount, totalSensors: res.totalSensors, solved: res.solved,
    rayCount: res.rayCount, angles: { ...pieceAngles },
  };
};
window.__REFRACT_LOAD__ = (num, isTop = false) => {
  started = true; topView = !!isTop;
  btnCam.classList.toggle("active", topView);
  btnCam.textContent = topView ? "3/4 View" : "Top View";
  loadLevel(num - 1); updateCameraTargets();
  camPosCur.copy(camPosTarget); camLookCur.copy(camLookTarget);
};
window.__REFRACT_SET_ANGLE__ = (id, deg) => {
  if (pieceMeshes[id] && !pieceMeshes[id].piece.locked) {
    pieceAngles[id] = snapAngle(deg, 15);
    moves++;
    rebuildBeams();
  }
};
