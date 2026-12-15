import * as THREE from 'three';
import { loadModels, loadHd } from './models.js';
import { makeVehicle, paintVehicle, getModel } from './vehicles.js';
import { rollWheels } from './wheels.js';

// ---- DOM refs ----
const canvas = document.getElementById('game');
const minimap = document.getElementById('minimap');
const mctx = minimap.getContext('2d');
const hudTime = document.getElementById('hud-time');
const hudCones = document.getElementById('hud-cones');
const pillCones = document.getElementById('pill-cones');
const hudStage = document.getElementById('hud-stage');
const phaseBanner = document.getElementById('phase-banner');
const phaseText = document.getElementById('phase-text');
const toastEl = document.getElementById('toast');
const speedVal = document.getElementById('speed-val');
const camLabel = document.getElementById('cam-label');
const steerSvg = document.getElementById('steer-wheel-svg');
const gearBtns = [...document.querySelectorAll('.gear-btn')];

const startOverlay = document.getElementById('start-overlay');
const resultOverlay = document.getElementById('result-overlay');
const btnStart = document.getElementById('btn-start');
const loadNote = document.getElementById('load-note');
const mirrorsLayer = document.getElementById('mirrors-layer');
const mirrorLeftEl = document.getElementById('mirror-left');
const mirrorRightEl = document.getElementById('mirror-right');
const mirrorCenterEl = document.getElementById('mirror-center');
const btnMirrors = document.getElementById('btn-mirrors');

// ---- Car specs ----
const CAR_META = {
  mehran:  { name: 'Suzuki Mehran',  wheelbase: 2.34, maxSteer: 0.66, accel: 4.8, maxSpeed: 10.5 },
  alto:    { name: 'Suzuki Alto',    wheelbase: 2.46, maxSteer: 0.68, accel: 5.0, maxSpeed: 11.0 },
  cultus:  { name: 'Suzuki Cultus',  wheelbase: 2.43, maxSteer: 0.64, accel: 5.2, maxSpeed: 11.5 },
  corolla: { name: 'Toyota Corolla', wheelbase: 2.70, maxSteer: 0.60, accel: 5.5, maxSpeed: 12.0 },
  civic:   { name: 'Honda Civic',    wheelbase: 2.73, maxSteer: 0.58, accel: 5.8, maxSpeed: 12.5 },
  city:    { name: 'Honda City',     wheelbase: 2.60, maxSteer: 0.61, accel: 5.4, maxSpeed: 12.0 },
};

const DIFFS = {
  standard: { width: 4.2, label: 'Practice lane' },
  official: { width: 3.5, label: 'Traffic Police lane' },
};

const CAM_MODES = [
  { id: 'chase', label: 'CHASE CAM' },
  { id: 'hood',  label: 'DRIVER / HOOD' },
  { id: 'curb',  label: 'SIDE MIRROR' },
  { id: 'top',   label: 'TOP-DOWN' },
];

// ---- State ----
let selectedCar = 'mehran';
let selectedColor = '#f3f5f7';
let selectedDiff = 'standard';
let camIdx = 0;
let mirrorsOn = true;

let running = false;
let testFinished = false;
let pendingFailTimer = 0;
let pendingFailReason = '';
let stage = 1; // 1 = Forward to End Box, 2 = Reverse to Start Box
let elapsed = 0;
let conesHit = 0;
let toastTimer = 0;

const keys = {};
const car = {
  x: 0, z: 7.5, yaw: 0,
  speed: 0, steer: 0,
  gear: 'D', // 'D' | 'N' | 'R'
  view: null, w: 1.55, l: 3.4, h: 1.45,
};

let trackW = DIFFS.standard.width;
let cones = [];
let trackGroup = null;
let flagMesh = null;

// ---- Audio (synthesized Web Audio) ----
let actx = null, engOsc = null, engGain = null, revBeepTimer = 0;
function initAudio() {
  if (actx) { if (actx.state === 'suspended') actx.resume(); return; }
  try {
    actx = new (window.AudioContext || window.webkitAudioContext)();
    engOsc = actx.createOscillator();
    engOsc.type = 'sawtooth';
    engOsc.frequency.value = 58;
    const filter = actx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 210;
    engGain = actx.createGain();
    engGain.gain.value = 0.04;
    engOsc.connect(filter);
    filter.connect(engGain);
    engGain.connect(actx.destination);
    engOsc.start();
  } catch {}
}
function playTone(freq, dur = 0.14, type = 'sine', vol = 0.12) {
  if (!actx) return;
  const o = actx.createOscillator();
  const g = actx.createGain();
  o.type = type;
  o.frequency.value = freq;
  g.gain.setValueAtTime(vol, actx.currentTime);
  g.gain.exponentialRampToValueAtTime(0.001, actx.currentTime + dur);
  o.connect(g);
  g.connect(actx.destination);
  o.start();
  o.stop(actx.currentTime + dur);
}
function playConeHit() { playTone(120, 0.18, 'triangle', 0.25); setTimeout(() => playTone(82, 0.2, 'sawtooth', 0.14), 45); }
function playStageDone() { playTone(523, 0.12, 'sine', 0.16); setTimeout(() => playTone(659, 0.16, 'sine', 0.16), 110); }
function playPass() { [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => playTone(f, 0.22, 'triangle', 0.18), i * 110)); }
function playFail() { [300, 230, 170].forEach((f, i) => setTimeout(() => playTone(f, 0.22, 'sawtooth', 0.14), i * 140)); }

// ---- Three.js Scene ----
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.08;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x8ec5e8);
scene.fog = new THREE.Fog(0x8ec5e8, 55, 160);

const camera = new THREE.PerspectiveCamera(54, window.innerWidth / window.innerHeight, 0.1, 250);
camera.position.set(0, 6, 16);

// Dedicated 3D cameras for Left Side Mirror, Right Side Mirror, and Center Rearview Mirror
const camLeftMirror = new THREE.PerspectiveCamera(58, 190 / 118, 0.12, 120);
const camRightMirror = new THREE.PerspectiveCamera(58, 190 / 118, 0.12, 120);
const camRearMirror = new THREE.PerspectiveCamera(52, 240 / 76, 0.15, 120);

// Sun & sky lighting
const hemi = new THREE.HemisphereLight(0xdff2ff, 0x3b4d38, 0.85);
scene.add(hemi);

const sun = new THREE.DirectionalLight(0xfff4dc, 2.2);
sun.position.set(26, 38, 22);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.near = 5;
sun.shadow.camera.far = 110;
const d = 32;
sun.shadow.camera.left = -d; sun.shadow.camera.right = d;
sun.shadow.camera.top = d; sun.shadow.camera.bottom = -d;
sun.shadow.bias = -0.0005;
scene.add(sun);

// ---- Procedural Textures ----
function makeAsphaltTex() {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const g = c.getContext('2d');
  g.fillStyle = '#2d3136';
  g.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 18000; i++) {
    const v = 36 + Math.floor(Math.random() * 28);
    g.fillStyle = `rgb(${v},${v + 1},${v + 3})`;
    g.fillRect(Math.random() * 512, Math.random() * 512, 2, 2);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(14, 14);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeSignTex() {
  const c = document.createElement('canvas');
  c.width = 1024; c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#01411c';
  g.fillRect(0, 0, 1024, 256);
  g.strokeStyle = '#ffd766';
  g.lineWidth = 10;
  g.strokeRect(12, 12, 1000, 232);
  g.fillStyle = '#ffffff';
  g.font = '900 54px sans-serif';
  g.textAlign = 'center';
  g.fillText('PAKISTAN TRAFFIC POLICE', 512, 95);
  g.fillStyle = '#ffd766';
  g.font = '700 36px sans-serif';
  g.fillText('L-SHAPE DRIVING LICENSE TEST CENTER', 512, 155);
  g.fillStyle = '#d1fae5';
  g.font = '600 28px sans-serif';
  g.fillText('DLIMS · PRACTICAL EXAM GROUND', 512, 208);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeFlagTex() {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 320;
  const g = c.getContext('2d');
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, 130, 320);
  g.fillStyle = '#01411c';
  g.fillRect(130, 0, 382, 320);
  g.fillStyle = '#ffffff';
  g.beginPath(); g.arc(320, 160, 72, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#01411c';
  g.beginPath(); g.arc(342, 144, 62, 0, Math.PI * 2); g.fill();
  // Star
  g.fillStyle = '#ffffff';
  g.beginPath();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? 22 : 9;
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const x = 368 + Math.cos(a) * r, y = 122 + Math.sin(a) * r;
    i === 0 ? g.moveTo(x, y) : g.lineTo(x, y);
  }
  g.closePath(); g.fill();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// ---- Environment (Ground, Walls, Booth, Flag, Trees) ----
function buildEnvironment() {
  // Grass surround
  const grass = new THREE.Mesh(
    new THREE.PlaneGeometry(240, 240),
    new THREE.MeshStandardMaterial({ color: 0x4c6e3d, roughness: 0.95 })
  );
  grass.rotation.x = -Math.PI / 2;
  grass.position.y = -0.02;
  grass.receiveShadow = true;
  scene.add(grass);

  // Main asphalt testing yard
  const yard = new THREE.Mesh(
    new THREE.PlaneGeometry(54, 46),
    new THREE.MeshStandardMaterial({ map: makeAsphaltTex(), roughness: 0.88 })
  );
  yard.rotation.x = -Math.PI / 2;
  yard.position.set(5, 0, 0);
  yard.receiveShadow = true;
  scene.add(yard);

  // Concrete perimeter curb
  const curbMat = new THREE.MeshStandardMaterial({ color: 0xd6d3cb, roughness: 0.85 });
  const wallMat = new THREE.MeshStandardMaterial({ color: 0xe6e1d6, roughness: 0.9 });
  const walls = [
    [5, 0.9, -23, 54, 1.8, 0.4],
    [5, 0.9, 23, 54, 1.8, 0.4],
    [-22, 0.9, 0, 0.4, 1.8, 46],
    [32, 0.9, 0, 0.4, 1.8, 46],
  ];
  for (const [x, y, z, w, h, d] of walls) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), wallMat);
    m.position.set(x, y, z);
    m.receiveShadow = true;
    m.castShadow = true;
    scene.add(m);
  }

  // Traffic Police Examiner Booth & Signboard
  const booth = new THREE.Group();
  booth.position.set(-10.5, 0, -4);
  const cabin = new THREE.Mesh(
    new THREE.BoxGeometry(4.2, 3.0, 5.5),
    new THREE.MeshStandardMaterial({ color: 0xf4f4f0, roughness: 0.7 })
  );
  cabin.position.y = 1.5;
  cabin.castShadow = cabin.receiveShadow = true;
  booth.add(cabin);

  const roof = new THREE.Mesh(
    new THREE.BoxGeometry(5.6, 0.3, 6.8),
    new THREE.MeshStandardMaterial({ color: 0x01411c, roughness: 0.6 })
  );
  roof.position.y = 3.15;
  roof.castShadow = true;
  booth.add(roof);

  const sign = new THREE.Mesh(
    new THREE.PlaneGeometry(7.2, 1.8),
    new THREE.MeshStandardMaterial({ map: makeSignTex(), roughness: 0.4 })
  );
  sign.position.set(0, 4.2, 0);
  sign.rotation.y = Math.PI / 2;
  booth.add(sign);

  // Glass window facing track
  const win = new THREE.Mesh(
    new THREE.BoxGeometry(0.1, 1.2, 3.4),
    new THREE.MeshStandardMaterial({ color: 0x1e3a4c, roughness: 0.15, metalness: 0.6 })
  );
  win.position.set(2.12, 1.75, 0);
  booth.add(win);
  scene.add(booth);

  // Pakistan Flagpole
  const pole = new THREE.Mesh(
    new THREE.CylinderGeometry(0.06, 0.08, 8.5, 12),
    new THREE.MeshStandardMaterial({ color: 0xd9dee3, metalness: 0.7, roughness: 0.3 })
  );
  pole.position.set(-10.5, 4.25, -10.5);
  pole.castShadow = true;
  scene.add(pole);

  flagMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(2.6, 1.65, 12, 6),
    new THREE.MeshStandardMaterial({ map: makeFlagTex(), side: THREE.DoubleSide, roughness: 0.6 })
  );
  flagMesh.position.set(-9.18, 7.6, -10.5);
  scene.add(flagMesh);

  // Trees around perimeter
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x5a3e28, roughness: 0.9 });
  const leafMat = new THREE.MeshStandardMaterial({ color: 0x2d5e2e, roughness: 0.85 });
  const treeCoords = [
    [-18, -18], [-8, -19], [6, -19], [19, -19], [28, -14],
    [28, 4], [28, 17], [-18, 16], [-18, 2], [14, 18],
  ];
  for (const [tx, tz] of treeCoords) {
    const t = new THREE.Group();
    const tr = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.32, 2.4, 8), trunkMat);
    tr.position.y = 1.2; tr.castShadow = true;
    const cr = new THREE.Mesh(new THREE.DodecahedronGeometry(2.1, 1), leafMat);
    cr.position.y = 3.5; cr.castShadow = true;
    t.add(tr, cr);
    t.position.set(tx, 0, tz);
    scene.add(t);
  }
}

// ---- L-Shape Track & Cones ----
function makeConeMesh() {
  const g = new THREE.Group();
  const base = new THREE.Mesh(
    new THREE.BoxGeometry(0.42, 0.05, 0.42),
    new THREE.MeshStandardMaterial({ color: 0x1e2022, roughness: 0.8 })
  );
  base.position.y = 0.025;
  const cone = new THREE.Mesh(
    new THREE.ConeGeometry(0.16, 0.68, 12),
    new THREE.MeshStandardMaterial({ color: 0xff4d1a, roughness: 0.45 })
  );
  cone.position.y = 0.36;
  cone.castShadow = true;
  const stripe = new THREE.Mesh(
    new THREE.CylinderGeometry(0.085, 0.115, 0.15, 12),
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.3, emissive: 0x222222 })
  );
  stripe.position.y = 0.42;
  // Tall red-white vertical test pole sticking out of cone (classic Pakistan L-test!)
  const pole = new THREE.Mesh(
    new THREE.CylinderGeometry(0.02, 0.02, 1.35, 8),
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4 })
  );
  pole.position.y = 0.72;
  pole.castShadow = true;
  const tip = new THREE.Mesh(
    new THREE.CylinderGeometry(0.022, 0.022, 0.25, 8),
    new THREE.MeshStandardMaterial({ color: 0xef4444, roughness: 0.4 })
  );
  tip.position.y = 1.28;

  g.add(base, cone, stripe, pole, tip);
  return g;
}

function addLine(parent, x1, z1, x2, z2, color = 0xfacc15, width = 0.12) {
  const dx = x2 - x1, dz = z2 - z1;
  const len = Math.hypot(dx, dz);
  const m = new THREE.Mesh(
    new THREE.PlaneGeometry(width, len),
    new THREE.MeshBasicMaterial({ color })
  );
  m.rotation.x = -Math.PI / 2;
  m.rotation.z = -Math.atan2(dx, dz);
  m.position.set((x1 + x2) / 2, 0.015, (z1 + z2) / 2);
  parent.add(m);
}

function addZone(parent, x1, z1, x2, z2, color) {
  const w = Math.abs(x2 - x1), h = Math.abs(z2 - z1);
  const m = new THREE.Mesh(
    new THREE.PlaneGeometry(w, h),
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.26 })
  );
  m.rotation.x = -Math.PI / 2;
  m.position.set((x1 + x2) / 2, 0.01, (z1 + z2) / 2);
  parent.add(m);
}

function buildTrack() {
  if (trackGroup) scene.remove(trackGroup);
  trackGroup = new THREE.Group();
  cones = [];

  trackW = DIFFS[selectedDiff].width;
  const hw = trackW / 2;
  const zStart = 11.0;
  const zTop = -11.0;
  const zInner = zTop + trackW;
  const xEnd = 14.5;

  // Painted Start Box (Green) & End Box (Blue)
  addZone(trackGroup, -hw + 0.15, 4.2, hw - 0.15, 10.6, 0x22c55e);
  addZone(trackGroup, 8.0, zTop + 0.15, xEnd - 0.2, zInner - 0.15, 0x3b82f6);

  // Outer & Inner yellow boundary lines
  addLine(trackGroup, -hw, zStart, -hw, zTop);         // Left outer wall
  addLine(trackGroup, -hw, zTop, xEnd, zTop);          // Top outer wall
  addLine(trackGroup, xEnd, zTop, xEnd, zInner);       // Far right end wall
  addLine(trackGroup, hw, zStart, hw, zInner);         // Inner vertical wall
  addLine(trackGroup, hw, zInner, xEnd, zInner);       // Inner horizontal wall
  addLine(trackGroup, -hw, zStart, hw, zStart, 0xffffff, 0.14); // Start line

  // Place cones along all segments
  const addConeRow = (x1, z1, x2, z2, step = 1.85) => {
    const dist = Math.hypot(x2 - x1, z2 - z1);
    const n = Math.max(2, Math.round(dist / step));
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const cx = x1 + (x2 - x1) * t;
      const cz = z1 + (z2 - z1) * t;
      if (cones.some(c => Math.hypot(c.x - cx, c.z - cz) < 0.6)) continue;
      const mesh = makeConeMesh();
      mesh.position.set(cx, 0, cz);
      trackGroup.add(mesh);
      cones.push({ x: cx, z: cz, ox: cx, oz: cz, mesh, hit: false, vx: 0, vz: 0, tilt: 0, rotAxis: new THREE.Vector3(1, 0, 0) });
    }
  };

  addConeRow(-hw, zStart, -hw, zTop);
  addConeRow(-hw, zTop, xEnd, zTop);
  addConeRow(xEnd, zTop, xEnd, zInner, 1.4);
  addConeRow(hw, zStart, hw, zInner);
  addConeRow(hw, zInner, xEnd, zInner);

  scene.add(trackGroup);
}

// ---- Player Car ----
let brakeLights = [], reverseLights = [];
function attachCarLights(v) {
  brakeLights = [];
  reverseLights = [];
  const brakeMat = new THREE.MeshBasicMaterial({ color: 0x550000 });
  const revMat = new THREE.MeshBasicMaterial({ color: 0x333333 });
  for (const s of [-1, 1]) {
    const b = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.11, 0.04), brakeMat);
    b.position.set(s * (v.w * 0.36), v.h * 0.48, v.l * 0.505);
    v.model.add(b);
    brakeLights.push(b);

    const r = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.09, 0.04), revMat);
    r.position.set(s * (v.w * 0.24), v.h * 0.46, v.l * 0.505);
    v.model.add(r);
    reverseLights.push(r);
  }
}

async function spawnCar() {
  if (car.view) scene.remove(car.view.root);
  await loadHd(selectedCar).catch(() => {});
  const v = makeVehicle(selectedCar, selectedColor, { hd: true });
  attachCarLights(v);
  car.view = v;
  // Real body size from the vehicle spec. The 3D mesh is scaled to this length;
  // mirrors, plates and wheel bones stick out past the paint and must not count.
  car.w = v.w;
  car.l = v.l;
  car.h = v.h;
  scene.add(v.root);
  resetCarPose();
}

function spawnWaitingCars() {
  const parked = [
    { type: 'corolla', color: '#e5e7eb', x: -13.5, z: 6.5, yaw: Math.PI * 0.5 },
    { type: 'alto',    color: '#9ca3af', x: -13.5, z: 10.2, yaw: Math.PI * 0.5 },
    { type: 'civic',   color: '#1e293b', x: -13.5, z: 13.8, yaw: Math.PI * 0.5 },
  ];
  for (const p of parked) {
    try {
      const pv = makeVehicle(p.type, p.color);
      pv.root.position.set(p.x, 0, p.z);
      pv.root.rotation.y = p.yaw;
      scene.add(pv.root);
    } catch {}
  }
}

function resetCarPose() {
  car.x = 0;
  car.z = 7.4;
  car.yaw = 0;
  car.speed = 0;
  car.steer = 0;
  setGear('D');
  if (car.view) {
    car.view.root.position.set(car.x, 0, car.z);
    car.view.root.rotation.y = car.yaw;
  }
}

function setGear(g) {
  car.gear = g;
  for (const b of gearBtns) b.classList.toggle('active', b.dataset.gear === g);
  mirrorsLayer.classList.toggle('in-reverse', g === 'R');
}

function showToast(msg, good = false) {
  toastEl.textContent = msg;
  toastEl.className = good ? 'show good' : 'show';
  toastTimer = 2.0;
}

function updateHud() {
  const m = Math.floor(elapsed / 60);
  const s = (elapsed % 60).toFixed(1).padStart(4, '0');
  hudTime.textContent = `${m}:${s}`;

  hudCones.textContent = String(conesHit);
  pillCones.classList.toggle('warn', conesHit > 0);
  pillCones.classList.toggle('ok', conesHit === 0);
  hudStage.textContent = `${stage} / 2`;
  speedVal.textContent = Math.round(Math.abs(car.speed) * 3.6);
  steerSvg.style.transform = `rotate(${-car.steer * 220}deg)`;
}

function resetTest() {
  buildTrack();
  resetCarPose();
  elapsed = 0;
  conesHit = 0;
  stage = 1;
  testFinished = false;
  pendingFailTimer = 0;
  pendingFailReason = '';
  running = true;
  phaseBanner.className = '';
  phaseText.textContent = 'Stage 1: Drive FORWARD and stop with the WHOLE car inside the blue END BOX. One cone = fail.';
  resultOverlay.classList.add('hidden');
  startOverlay.classList.add('hidden');
  updateHud();
}

function finishTest(passed, reason) {
  testFinished = true;
  running = false;
  const resTitle = document.getElementById('res-title');
  const resSub = document.getElementById('res-sub');
  const resPill = document.getElementById('res-pill');
  const resStamp = document.getElementById('res-stamp');
  const licCard = document.getElementById('license-card');

  resTitle.textContent = passed ? 'Driving License Approved!' : 'Test Failed — Try Again';
  resSub.textContent = reason;
  resPill.textContent = passed ? 'PASSED' : 'FAILED';
  resStamp.textContent = passed ? 'APPROVED' : 'DISQUALIFIED';
  licCard.classList.toggle('fail', !passed);

  const m = Math.floor(elapsed / 60);
  const s = (elapsed % 60).toFixed(1).padStart(4, '0');
  document.getElementById('res-time').textContent = `${m}:${s}`;
  document.getElementById('res-cones').textContent = String(conesHit);
  document.getElementById('res-car').textContent = CAR_META[selectedCar].name;

  if (passed) playPass(); else playFail();
  resultOverlay.classList.remove('hidden');
}

// ---- Physics & Collision ----
function stepPhysics(dt) {
  const spec = CAR_META[selectedCar];
  const throttle = (keys['KeyW'] || keys['ArrowUp']) ? 1 : 0;
  const brake = (keys['KeyS'] || keys['ArrowDown']) ? 1 : 0;
  const handbrake = keys['Space'] ? 1 : 0;
  const steerInput = ((keys['KeyA'] || keys['ArrowLeft']) ? 1 : 0) - ((keys['KeyD'] || keys['ArrowRight']) ? 1 : 0);

  // Smooth steering wheel response
  const targetSteer = steerInput * spec.maxSteer;
  const steerRate = steerInput !== 0 ? 3.2 : 4.2;
  car.steer += (targetSteer - car.steer) * Math.min(1, steerRate * dt);

  // Acceleration / braking based on gear
  const dir = car.gear === 'D' ? 1 : car.gear === 'R' ? -1 : 0;
  if (handbrake) {
    car.speed *= Math.max(0, 1 - 10 * dt);
    if (Math.abs(car.speed) < 0.05) car.speed = 0;
  } else if (brake) {
    if (Math.abs(car.speed) > 0.15) {
      car.speed -= Math.sign(car.speed) * 9.5 * dt;
    } else {
      car.speed = 0;
    }
  } else if (throttle && dir !== 0) {
    const maxV = dir > 0 ? spec.maxSpeed : spec.maxSpeed * 0.55;
    car.speed += dir * spec.accel * dt;
    car.speed = THREE.MathUtils.clamp(car.speed, -maxV, maxV);
  } else {
    // Natural rolling resistance
    car.speed *= Math.max(0, 1 - 2.2 * dt);
    if (Math.abs(car.speed) < 0.03) car.speed = 0;
  }

  // Ackermann bicycle model kinematics (forward = -Z at yaw=0)
  if (Math.abs(car.speed) > 0.001) {
    const angularVel = (car.speed / spec.wheelbase) * Math.tan(car.steer);
    car.yaw += angularVel * dt;
    car.x += -Math.sin(car.yaw) * car.speed * dt;
    car.z += -Math.cos(car.yaw) * car.speed * dt;
  }

  // Keep inside outer yard walls
  car.x = THREE.MathUtils.clamp(car.x, -19.5, 29.5);
  car.z = THREE.MathUtils.clamp(car.z, -20.5, 20.5);

  // Update 3D car transform + wheels + subtle body pitch/roll
  if (car.view) {
    car.view.root.position.set(car.x, 0, car.z);
    car.view.root.rotation.y = car.yaw;
    car.view.pivot.rotation.x = THREE.MathUtils.lerp(car.view.pivot.rotation.x, (brake ? 0.025 : throttle ? -0.015 * dir : 0), 8 * dt);
    car.view.pivot.rotation.z = THREE.MathUtils.lerp(car.view.pivot.rotation.z, -car.steer * car.speed * 0.008, 8 * dt);
    rollWheels(car.view, car.speed, dt, car.steer);
    // Update brake & reverse tail lights
    const braking = brake || handbrake;
    for (const b of brakeLights) b.material.color.setHex(braking ? 0xff1e1e : 0x4a0808);
    for (const r of reverseLights) r.material.color.setHex(car.gear === 'R' ? 0xffffff : 0x2a2a2a);
  }

  // Engine audio
  if (engOsc && engGain) {
    const rpm = 58 + Math.abs(car.speed) * 14 + (throttle ? 18 : 0);
    engOsc.frequency.setTargetAtTime(rpm, actx.currentTime, 0.06);
    engGain.gain.setTargetAtTime(0.035 + (throttle ? 0.03 : 0), actx.currentTime, 0.08);
  }
  if (car.gear === 'R' && running) {
    revBeepTimer -= dt;
    if (revBeepTimer <= 0) {
      playTone(980, 0.09, 'sine', 0.05);
      revBeepTimer = 0.65;
    }
  }

  // Cone contact: rounded car body (real bumper corners) vs the cone base.
  // A cone falls only when its base actually overlaps the paint, not when a corner of a
  // big invisible box passes near it.
  const rx = Math.cos(car.yaw), rz = -Math.sin(car.yaw); // car right
  const bx = Math.sin(car.yaw), bz = Math.cos(car.yaw);  // car back (+Z; forward is -Z)
  const halfW = car.w * 0.47;
  const halfL = car.l * 0.48;
  const corner = Math.min(0.38, halfW * 0.42, halfL * 0.28);
  const CONE_R = 0.11;
  const touch = corner + CONE_R;

  for (const c of cones) {
    if (c.hit) {
      // Animate fallen cone sliding & tipping
      c.x += c.vx * dt;
      c.z += c.vz * dt;
      c.vx *= Math.max(0, 1 - 4 * dt);
      c.vz *= Math.max(0, 1 - 4 * dt);
      c.tilt = Math.min(Math.PI / 2, c.tilt + 7 * dt);
      c.mesh.position.set(c.x, 0, c.z);
      c.mesh.quaternion.setFromAxisAngle(c.rotAxis, c.tilt);
      continue;
    }
    const dx = c.x - car.x;
    const dz = c.z - car.z;
    const lx = dx * rx + dz * rz;
    const lz = dx * bx + dz * bz;
    const ix = THREE.MathUtils.clamp(lx, -(halfW - corner), halfW - corner);
    const iz = THREE.MathUtils.clamp(lz, -(halfL - corner), halfL - corner);
    const penX = lx - ix;
    const penZ = lz - iz;
    const dist = Math.hypot(penX, penZ);
    // Grazing contact only counts while the car is moving. A deep overlap always counts.
    const deep = dist < touch - 0.08;
    const grazing = dist < touch - 0.03 && Math.abs(car.speed) > 0.35;
    if (deep || grazing) {
      c.hit = true;
      let nx = penX, nz = penZ;
      if (dist < 1e-4) { nx = lx || 0.01; nz = lz; }
      const nlen = Math.hypot(nx, nz) || 1;
      const wx = (nx / nlen) * rx + (nz / nlen) * bx;
      const wz = (nx / nlen) * rz + (nz / nlen) * bz;
      const push = Math.abs(car.speed) + 1.4;
      c.vx = wx * push;
      c.vz = wz * push;
      c.rotAxis.set(-wz, 0, wx).normalize();
      // Turn the hit cone bright glowing red so you clearly see which cone was struck
      c.mesh.traverse((o) => {
        if (o.isMesh && o.material) {
          o.material = o.material.clone();
          o.material.color.setHex(0xff1111);
          if (o.material.emissive) o.material.emissive.setHex(0xaa0000);
        }
      });
      conesHit++;
      playConeHit();
      showToast('CONE HIT — test failed');
      phaseBanner.classList.add('danger');
      if (pendingFailTimer <= 0) {
        // Short pause so the cone is seen falling, then the fail card.
        pendingFailTimer = 0.95;
        pendingFailReason = 'Disqualified. In the traffic police L-test, touching even one cone is a fail.';
      }
    }
  }

  if (pendingFailTimer > 0) {
    pendingFailTimer -= dt;
    if (pendingFailTimer <= 0) {
      finishTest(false, pendingFailReason);
      return;
    }
  }

  // A cone already touched can never become a pass, even during the short fail pause.
  if (conesHit > 0 || pendingFailTimer > 0) return;

  // Stage boxes: the whole car (all four corners) must be stopped inside the paint.
  const zTop = -11.0;
  const zInner = zTop + trackW;
  const hw = trackW / 2;
  const stopped = Math.abs(car.speed) < 0.2;

  if (stage === 1) {
    const inEnd = carInside(8.15, zTop + 0.2, 14.25, zInner - 0.2);
    if (inEnd && stopped && car.gear === 'D') {
      stage = 2;
      playStageDone();
      showToast('Stopped in the END BOX. Shift to REVERSE (R).', true);
      phaseBanner.className = 'reverse';
      phaseText.textContent = 'Stage 2: Reverse (R) and stop with the WHOLE car inside the green START BOX.';
    }
  } else if (stage === 2) {
    const inStart = carInside(-hw + 0.2, 4.35, hw - 0.2, 10.45);
    if (inStart && stopped && car.gear === 'R') {
      finishTest(true, `Passed. Forward stop and reverse stop completed in ${hudTime.textContent}. No cones touched.`);
    }
  }
}

// All four corners of the real car body, so a pass needs the whole car inside the box.
function carInside(x1, z1, x2, z2) {
  const minX = Math.min(x1, x2), maxX = Math.max(x1, x2);
  const minZ = Math.min(z1, z2), maxZ = Math.max(z1, z2);
  const rightX = Math.cos(car.yaw), rightZ = -Math.sin(car.yaw);
  const backX = Math.sin(car.yaw), backZ = Math.cos(car.yaw);
  const hw = car.w * 0.5, hl = car.l * 0.5;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const x = car.x + rightX * sx * hw + backX * sz * hl;
      const z = car.z + rightZ * sx * hw + backZ * sz * hl;
      if (x < minX || x > maxX || z < minZ || z > maxZ) return false;
    }
  }
  return true;
}

// ---- Camera ----
const camTarget = new THREE.Vector3();
const camGoal = new THREE.Vector3();
function updateCamera(dt) {
  const mode = CAM_MODES[camIdx].id;
  const fx = -Math.sin(car.yaw), fz = -Math.cos(car.yaw);
  const rx = Math.cos(car.yaw), rz = -Math.sin(car.yaw);

  if (mode === 'chase') {
    const back = car.gear === 'R' ? -7.2 : 6.6;
    camGoal.set(car.x - fx * back, 3.1, car.z - fz * back);
    camTarget.set(car.x + fx * (car.gear === 'R' ? -2 : 2.5), 0.9, car.z + fz * (car.gear === 'R' ? -2 : 2.5));
  } else if (mode === 'hood') {
    camGoal.set(car.x + fx * 0.25 + rx * 0.35, 1.32, car.z + fz * 0.25 + rz * 0.35);
    camTarget.set(car.x + fx * 10, 1.0, car.z + fz * 10);
  } else if (mode === 'curb') {
    camGoal.set(car.x + rx * 2.1 - fx * 3.2, 1.45, car.z + rz * 2.1 - fz * 3.2);
    camTarget.set(car.x + fx * 1.5, 0.5, car.z + fz * 1.5);
  } else {
    camGoal.set(car.x + 2, 22, car.z + 3);
    camTarget.set(car.x, 0, car.z);
  }

  const lerp = mode === 'hood' ? 1 : Math.min(1, 7.5 * dt);
  camera.position.lerp(camGoal, lerp);
  camera.lookAt(camTarget);

  // Position Left Wing Mirror, Right Wing Mirror, and Rearview Mirror cameras on the car
  const mirrorY = Math.max(0.95, car.h * 0.66);
  const sideOut = car.w * 0.54;
  const frontFwd = car.l * 0.16;

  // Left side mirror (looks back along left flank & rear-left wheel/cones)
  camLeftMirror.position.set(
    car.x - rx * sideOut + fx * frontFwd,
    mirrorY,
    car.z - rz * sideOut + fz * frontFwd
  );
  camLeftMirror.lookAt(
    car.x - rx * (sideOut + 0.55) - fx * 6.5,
    0.55,
    car.z - rz * (sideOut + 0.55) - fz * 6.5
  );

  // Right side mirror (looks back along right flank & rear-right wheel/cones)
  camRightMirror.position.set(
    car.x + rx * sideOut + fx * frontFwd,
    mirrorY,
    car.z + rz * sideOut + fz * frontFwd
  );
  camRightMirror.lookAt(
    car.x + rx * (sideOut + 0.55) - fx * 6.5,
    0.55,
    car.z + rz * (sideOut + 0.55) - fz * 6.5
  );

  // Center rearview mirror (looks straight behind the rear bumper)
  camRearMirror.position.set(
    car.x - fx * (car.l * 0.25),
    car.h * 0.95,
    car.z - fz * (car.l * 0.25)
  );
  camRearMirror.lookAt(
    car.x - fx * 9.0,
    0.65,
    car.z - fz * 9.0
  );
}

function renderMirrorViewport(cam, el) {
  const rect = el.getBoundingClientRect();
  if (rect.width < 4 || rect.height < 4) return;
  const w = window.innerWidth, h = window.innerHeight;
  const x = Math.round(rect.left + 3);
  const y = Math.round(h - rect.bottom + 3);
  const rw = Math.max(1, Math.round(rect.width - 6));
  const rh = Math.max(1, Math.round(rect.height - 6));
  cam.aspect = rw / rh;
  cam.updateProjectionMatrix();
  renderer.setViewport(x, y, rw, rh);
  renderer.setScissor(x, y, rw, rh);
  renderer.setScissorTest(true);
  renderer.render(scene, cam);
}

// ---- Minimap ----
function drawMinimap() {
  const w = minimap.width, h = minimap.height;
  mctx.clearRect(0, 0, w, h);
  const toX = (x) => (x + 12) * 4.7;
  const toY = (z) => (z + 15) * 5.2;

  const hw = trackW / 2;
  const zTop = -11.0, zInner = zTop + trackW, xEnd = 14.5;

  // Track fill
  mctx.fillStyle = '#25382d';
  mctx.fillRect(toX(-hw), toY(zTop), (hw * 2) * 4.7, (11 - zTop) * 5.2);
  mctx.fillRect(toX(-hw), toY(zTop), (xEnd + hw) * 4.7, trackW * 5.2);

  // Zones
  mctx.fillStyle = 'rgba(34,197,94,0.45)';
  mctx.fillRect(toX(-hw), toY(4.2), (hw * 2) * 4.7, 6.4 * 5.2);
  mctx.fillStyle = 'rgba(59,130,246,0.45)';
  mctx.fillRect(toX(8.0), toY(zTop), 6.3 * 4.7, trackW * 5.2);

  // Cones
  for (const c of cones) {
    mctx.fillStyle = c.hit ? '#ef4444' : '#fb923c';
    mctx.beginPath();
    mctx.arc(toX(c.x), toY(c.z), 2.3, 0, Math.PI * 2);
    mctx.fill();
  }

  // Car footprint
  mctx.save();
  mctx.translate(toX(car.x), toY(car.z));
  mctx.rotate(-car.yaw);
  mctx.fillStyle = '#ffd766';
  mctx.fillRect(-car.w * 2.3, -car.l * 2.5, car.w * 4.6, car.l * 5.0);
  mctx.fillStyle = '#111';
  mctx.fillRect(-car.w * 1.6, -car.l * 2.1, car.w * 3.2, car.l * 1.1);
  mctx.restore();
}

// ---- UI & Input Events ----
window.addEventListener('keydown', (e) => {
  keys[e.code] = true;
  if (e.code === 'KeyC') cycleCam();
  if (e.code === 'KeyM') toggleMirrors();
  if (e.code === 'KeyR') resetTest();
  if (e.code === 'KeyQ') setGear('D');
  if (e.code === 'KeyE') setGear('R');
});
window.addEventListener('keyup', (e) => { keys[e.code] = false; });

function cycleCam() {
  camIdx = (camIdx + 1) % CAM_MODES.length;
  camLabel.textContent = CAM_MODES[camIdx].label;
}

function toggleMirrors() {
  mirrorsOn = !mirrorsOn;
  btnMirrors.classList.toggle('active', mirrorsOn);
  mirrorsLayer.classList.toggle('hidden', !mirrorsOn);
}

gearBtns.forEach(b => b.addEventListener('click', () => setGear(b.dataset.gear)));
btnMirrors.addEventListener('click', toggleMirrors);
document.getElementById('btn-cam').addEventListener('click', cycleCam);
document.getElementById('btn-reset').addEventListener('click', resetTest);
document.getElementById('btn-menu').addEventListener('click', () => { running = false; startOverlay.classList.remove('hidden'); });
document.getElementById('btn-retry').addEventListener('click', resetTest);
document.getElementById('btn-change').addEventListener('click', () => { resultOverlay.classList.add('hidden'); startOverlay.classList.remove('hidden'); });

document.querySelectorAll('.car-opt').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.car-opt').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    selectedCar = btn.dataset.car;
    spawnCar();
  });
});

document.querySelectorAll('.swatch').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.swatch').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    selectedColor = btn.dataset.color;
    if (car.view) paintVehicle(car.view, selectedColor);
  });
});

document.querySelectorAll('.diff-opt').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.diff-opt').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    selectedDiff = btn.dataset.diff;
    buildTrack();
  });
});

btnStart.addEventListener('click', () => {
  initAudio();
  resetTest();
});

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// ---- Main Loop ----
let last = performance.now();
function animate(now) {
  requestAnimationFrame(animate);
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;

  if (toastTimer > 0) {
    toastTimer -= dt;
    if (toastTimer <= 0) toastEl.className = '';
  }

  // Gentle flag wave
  if (flagMesh) {
    const pos = flagMesh.geometry.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      pos.setZ(i, Math.sin(now * 0.005 + x * 2.4) * 0.12 * ((x + 1.3) / 2.6));
    }
    pos.needsUpdate = true;
  }

  if (running && !testFinished) {
    elapsed += dt;
    stepPhysics(dt);
    updateHud();
  }

  updateCamera(dt);
  drawMinimap();

  // Main viewport
  renderer.setScissorTest(false);
  renderer.setViewport(0, 0, window.innerWidth, window.innerHeight);
  renderer.render(scene, camera);

  // Live 3D Side & Rearview Mirrors (when driving & enabled)
  const showMirrors = mirrorsOn && startOverlay.classList.contains('hidden') && resultOverlay.classList.contains('hidden');
  mirrorsLayer.classList.toggle('hidden', !showMirrors);
  if (showMirrors) {
    renderMirrorViewport(camLeftMirror, mirrorLeftEl);
    renderMirrorViewport(camRightMirror, mirrorRightEl);
    renderMirrorViewport(camRearMirror, mirrorCenterEl);
    renderer.setScissorTest(false);
  }
}

// ---- Boot ----
buildEnvironment();
buildTrack();
requestAnimationFrame(animate);

loadModels((t) => getModel(t), (done, total) => {
  loadNote.textContent = `Loading 3D Pakistani car models (${done}/${total})...`;
}).then(async () => {
  spawnWaitingCars();
  await spawnCar();
  loadNote.textContent = 'Real 3D models ready! Choose your car and start the test.';
  btnStart.disabled = false;
  btnStart.textContent = 'Start L-Shape Driving Test';
});
