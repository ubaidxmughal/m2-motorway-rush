import * as THREE from 'three';
import { loadModels } from './models.js';
import { makeVehicle, paintVehicle, getModel } from './vehicles.js';
import { rollWheels } from './wheels.js';
import { film, shot } from './cine.js';
import { loadPeople, createOfficer } from './people.js';
import { loadInteriorGlb, splitZones, makeInteriorMaterials, wheelGeometry, toFinal, RAW_WHEEL } from './cockpitint.js';
import { DriverRig } from './cockpitdriver.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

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
const briefSkip = document.getElementById('brief-skip');
const howto = document.getElementById('howto');
const how1 = document.getElementById('how-1');
const how2 = document.getElementById('how-2');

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
  { id: 'cabin', label: 'IN CAR' },
  { id: 'chase', label: 'CHASE CAM' },
  { id: 'hood',  label: 'BONNET' },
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

const camera = new THREE.PerspectiveCamera(72, window.innerWidth / window.innerHeight, 0.05, 250);
camera.position.set(0, 1.2, 8);
camera.layers.enable(1);
camera.layers.enable(2);

// Side mirrors are the size of a real mirror seen from the seat. Rearview is wider and shorter.
const camLeftMirror = new THREE.PerspectiveCamera(64, 132 / 82, 0.08, 80);
const camRightMirror = new THREE.PerspectiveCamera(64, 132 / 82, 0.08, 80);
const camRearMirror = new THREE.PerspectiveCamera(48, 168 / 52, 0.1, 70);
for (const c of [camLeftMirror, camRightMirror, camRearMirror]) c.layers.enable(2);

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
for (const L of [hemi, sun]) { L.layers.enable(1); L.layers.enable(2); }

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
  g.fillText('KHIDMAT CENTER', 512, 88);
  g.fillStyle = '#ffd766';
  g.font = '700 40px sans-serif';
  g.fillText('DRIVING LICENSE TEST', 512, 148);
  g.fillStyle = '#d1fae5';
  g.font = '600 30px sans-serif';
  g.fillText('خدمت سینٹر  ·  DLIMS', 512, 204);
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
function counterTex() {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#f4f1e8';
  g.fillRect(0, 0, 512, 128);
  g.fillStyle = '#01411c';
  g.font = '800 42px sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('TEST OFFICE  ·  کاؤنٹر', 256, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

let officer = null;
let recLed = null;
let recCam = null;

function makeRecorder() {
  const g = new THREE.Group();
  const body = new THREE.Mesh(
    new THREE.BoxGeometry(0.18, 0.1, 0.07),
    new THREE.MeshStandardMaterial({ color: 0x1a1c1f, roughness: 0.45, metalness: 0.4 })
  );
  const lens = new THREE.Mesh(
    new THREE.CylinderGeometry(0.028, 0.032, 0.04, 12),
    new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.2, metalness: 0.7 })
  );
  lens.rotation.x = Math.PI / 2;
  lens.position.z = -0.05;
  const glass = new THREE.Mesh(
    new THREE.CircleGeometry(0.02, 12),
    new THREE.MeshStandardMaterial({ color: 0x8ecae6, roughness: 0.05, metalness: 0.8 })
  );
  glass.position.z = -0.072;
  const led = new THREE.Mesh(
    new THREE.SphereGeometry(0.012, 8, 8),
    new THREE.MeshBasicMaterial({ color: 0xff2244 })
  );
  led.position.set(0.07, 0.04, 0.02);
  g.add(body, lens, glass, led);
  g.userData.led = led;
  return g;
}

async function spawnOfficer() {
  await loadPeople(['police_officer', 'man_sk_white']);
  const p = createOfficer({ clip: 'stand_idle', seed: 3 });
  if (!p) return;
  // Just outside the lane, where the examiner stands for a real test.
  p.position.set(5.2, 0, 6.2);
  scene.add(p);
  recCam = makeRecorder();
  recCam.position.set(0.22, 1.48, -0.28);
  p.add(recCam);
  recLed = recCam.userData.led;
  officer = p;
}

function updateOfficer(dt, now) {
  if (!officer) return;
  officer.update(dt);
  const dx = car.x - officer.position.x;
  const dz = car.z - officer.position.z;
  const face = Math.atan2(-dx, -dz);
  let turn = face - officer.rotation.y;
  while (turn > Math.PI) turn -= Math.PI * 2;
  while (turn < -Math.PI) turn += Math.PI * 2;
  officer.rotation.y += turn * Math.min(1, 5 * dt);
  if (recCam) recCam.lookAt(car.x, 1.15, car.z);
  if (recLed) recLed.material.color.setHex(Math.sin(now * 0.01) > 0 ? 0xff2030 : 0x4a1014);
}

function buildKhidmat() {
  const b = new THREE.Group();
  b.position.set(-16.4, 0, -0.5);
  const wall = new THREE.MeshStandardMaterial({ color: 0xf4f1ea, roughness: 0.86 });
  const green = new THREE.MeshStandardMaterial({ color: 0x01411c, roughness: 0.55 });
  const glassMat = new THREE.MeshStandardMaterial({ color: 0xb7d4e4, roughness: 0.08, metalness: 0.35 });
  const stone = new THREE.MeshStandardMaterial({ color: 0xcfc8b8, roughness: 0.9 });
  const wood = new THREE.MeshStandardMaterial({ color: 0x6b3a1f, roughness: 0.72 });

  const block = new THREE.Mesh(new THREE.BoxGeometry(7.4, 3.5, 16.5), wall);
  block.position.y = 1.75;
  block.castShadow = block.receiveShadow = true;
  b.add(block);

  const band = new THREE.Mesh(new THREE.BoxGeometry(7.55, 0.55, 16.7), green);
  band.position.y = 3.35;
  b.add(band);
  const roof = new THREE.Mesh(new THREE.BoxGeometry(8.1, 0.22, 17.2), green);
  roof.position.y = 3.78;
  roof.castShadow = true;
  b.add(roof);

  for (let i = 0; i < 4; i++) {
    const z = -5.6 + i * 2.8;
    const win = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.2, 1.9), glassMat);
    win.position.set(3.72, 1.85, z);
    b.add(win);
    const sill = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.08, 2.05), stone);
    sill.position.set(3.78, 1.18, z);
    b.add(sill);
  }

  const door = new THREE.Mesh(new THREE.BoxGeometry(0.1, 2.25, 1.5), wood);
  door.position.set(3.74, 1.12, 6.4);
  b.add(door);
  const canopy = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.12, 3.4), green);
  canopy.position.set(4.9, 2.55, 6.4);
  canopy.castShadow = true;
  b.add(canopy);
  const postMat = new THREE.MeshStandardMaterial({ color: 0xd9dee3, metalness: 0.6, roughness: 0.35 });
  for (const s of [-1.2, 1.2]) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 2.5, 8), postMat);
    post.position.set(5.9, 1.25, 6.4 + s);
    b.add(post);
  }

  const sign = new THREE.Mesh(
    new THREE.PlaneGeometry(11.2, 2.15),
    new THREE.MeshStandardMaterial({ map: makeSignTex(), roughness: 0.4 })
  );
  sign.position.set(3.85, 4.85, -1.2);
  sign.rotation.y = Math.PI / 2;
  b.add(sign);

  const plate = new THREE.Mesh(
    new THREE.PlaneGeometry(3.2, 0.8),
    new THREE.MeshStandardMaterial({ map: counterTex(), roughness: 0.5 })
  );
  plate.position.set(4.15, 2.15, 6.4);
  plate.rotation.y = Math.PI / 2;
  b.add(plate);

  const step = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.16, 2.2), stone);
  step.position.set(4.4, 0.08, 6.4);
  step.receiveShadow = true;
  b.add(step);
  scene.add(b);
}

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

  buildKhidmat();

  // Pakistan Flagpole in front of the Khidmat Center
  const pole = new THREE.Mesh(
    new THREE.CylinderGeometry(0.06, 0.08, 8.5, 12),
    new THREE.MeshStandardMaterial({ color: 0xd9dee3, metalness: 0.7, roughness: 0.3 })
  );
  pole.position.set(-11.2, 4.25, -8.6);
  pole.castShadow = true;
  scene.add(pole);

  flagMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(2.6, 1.65, 12, 6),
    new THREE.MeshStandardMaterial({ map: makeFlagTex(), side: THREE.DoubleSide, roughness: 0.6 })
  );
  flagMesh.position.set(-9.9, 7.6, -8.6);
  scene.add(flagMesh);

  // Trees around perimeter
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x5a3e28, roughness: 0.9 });
  const leafMat = new THREE.MeshStandardMaterial({ color: 0x2d5e2e, roughness: 0.85 });
  const treeCoords = [
    [-18, -18], [-8, -19], [6, -19], [19, -19], [28, -14],
    [28, 4], [28, 17], [-18, 16], [-6, 18], [14, 18],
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
let coneTemplate = null;
let barrierTemplate = null;
let coneRadius = 0.14;

function fitProp(scene, opts) {
  const inner = scene;
  inner.traverse((o) => {
    if (o.isMesh) o.castShadow = o.receiveShadow = true;
  });
  let box = new THREE.Box3().setFromObject(inner);
  let size = box.getSize(new THREE.Vector3());
  const k = opts.h ? opts.h / Math.max(size.y, 1e-4) : opts.len / Math.max(size.x, size.z, 1e-4);
  inner.scale.setScalar(k);
  if (opts.alongX && size.z > size.x) inner.rotation.y += Math.PI / 2;
  inner.updateMatrixWorld(true);
  box = new THREE.Box3().setFromObject(inner);
  const c = box.getCenter(new THREE.Vector3());
  inner.position.set(-c.x, -box.min.y, -c.z);
  const root = new THREE.Group();
  root.add(inner);
  size = box.getSize(new THREE.Vector3());
  root.userData.radius = Math.max(size.x, size.z) * 0.42;
  return root;
}

function makeFallbackCone() {
  const g = new THREE.Group();
  const base = new THREE.Mesh(
    new THREE.BoxGeometry(0.36, 0.04, 0.36),
    new THREE.MeshStandardMaterial({ color: 0x1e2022, roughness: 0.8 })
  );
  base.position.y = 0.02;
  const cone = new THREE.Mesh(
    new THREE.ConeGeometry(0.15, 0.7, 14),
    new THREE.MeshStandardMaterial({ color: 0xf97316, roughness: 0.45 })
  );
  cone.position.y = 0.38;
  cone.castShadow = true;
  const stripe = new THREE.Mesh(
    new THREE.CylinderGeometry(0.07, 0.1, 0.12, 12),
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.35 })
  );
  stripe.position.y = 0.42;
  g.add(base, cone, stripe);
  return g;
}

function makeConeMesh() {
  if (!coneTemplate) return makeFallbackCone();
  const g = coneTemplate.clone(true);
  g.traverse((o) => {
    if (o.isMesh) o.castShadow = o.receiveShadow = true;
  });
  return g;
}

async function loadTrackProps() {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const [cone, bar] = await Promise.all([
    loader.loadAsync('/models/places/traffic_cone.glb').catch(() => null),
    loader.loadAsync('/models/places/jersey_barrier.glb').catch(() => null),
  ]);
  if (cone) {
    coneTemplate = fitProp(cone.scene, { h: 0.75 });
    coneRadius = THREE.MathUtils.clamp(coneTemplate.userData.radius || 0.16, 0.11, 0.2);
  }
  if (bar) barrierTemplate = fitProp(bar.scene, { len: 2.45, alongX: true });
  if (!running && !brief && !outro && !stageCine) buildTrack();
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

function addDashes(x1, z1, x2, z2) {
  const dx = x2 - x1, dz = z2 - z1;
  const dist = Math.hypot(dx, dz) || 1;
  const step = 1.7;
  const n = Math.floor(dist / step);
  for (let i = 0; i < n; i++) {
    const t0 = (i * step + 0.35) / dist;
    const t1 = Math.min(0.98, (i * step + 1.05) / dist);
    addLine(trackGroup, x1 + dx * t0, z1 + dz * t0, x1 + dx * t1, z1 + dz * t1, 0xffffff, 0.08);
  }
}

function layLabel(text, x, z, yaw, color) {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 160;
  const g = c.getContext('2d');
  g.fillStyle = color;
  g.font = '900 108px sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, 256, 84);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const m = new THREE.Mesh(
    new THREE.PlaneGeometry(3.4, 1.05),
    new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false })
  );
  m.rotation.order = 'YXZ';
  m.rotation.y = yaw;
  m.rotation.x = -Math.PI / 2;
  m.position.set(x, 0.025, z);
  trackGroup.add(m);
}

function placeBarriers(x1, z1, x2, z2) {
  if (!barrierTemplate) return;
  const dx = x2 - x1, dz = z2 - z1;
  const dist = Math.hypot(dx, dz);
  const n = Math.max(1, Math.round(dist / 2.6));
  const yaw = Math.atan2(-dz, dx);
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const m = barrierTemplate.clone(true);
    m.position.set(x1 + dx * t, 0, z1 + dz * t);
    m.rotation.y = yaw;
    trackGroup.add(m);
  }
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
  addDashes(0, zStart - 0.4, 0, zInner + 0.4);
  addDashes(hw + 0.6, (zTop + zInner) / 2, xEnd - 0.5, (zTop + zInner) / 2);
  layLabel('START', 0, 7.5, 0, '#bbf7d0');
  layLabel('END', 11.2, (zTop + zInner) / 2, -Math.PI / 2, '#bfdbfe');

  // Real concrete barriers just outside the cone lines
  placeBarriers(-hw - 1.85, zStart, -hw - 1.85, zTop - 1.2);
  placeBarriers(-hw - 1.85, zTop - 1.85, xEnd + 1.6, zTop - 1.85);
  placeBarriers(xEnd + 1.85, zTop, xEnd + 1.85, zInner);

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
      cones.push({ x: cx, z: cz, ox: cx, oz: cz, r: coneRadius, mesh, hit: false, vx: 0, vz: 0, tilt: 0, rotAxis: new THREE.Vector3(1, 0, 0) });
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

let spawnToken = 0;
async function spawnCar() {
  const token = ++spawnToken;
  if (driver) { driver.dispose(); driver = null; }
  if (car.view) scene.remove(car.view.root);
  cabin = null;
  wheelSpin = null;
  cabinEye = null;
  const v = makeVehicle(selectedCar, selectedColor);
  if (token !== spawnToken) return;
  attachCarLights(v);
  car.view = v;
  // Real body size from the vehicle spec. The 3D mesh is scaled to this length;
  // mirrors, plates and wheel bones stick out past the paint and must not count.
  car.w = v.w;
  car.l = v.l;
  car.h = v.h;
  scene.add(v.root);
  setLayer(v.model, 2);
  if (v.shadow) setLayer(v.shadow, 2);
  resetCarPose();
  if (token !== spawnToken) return;
  // splitZones blocks the tab for seconds. Never await it in front of Start.
  buildCabin(v).catch((err) => console.warn('[ltest] cabin', err));
}

let cabin = null;
let driver = null;
let wheelSpin = null;
let wheelAxis = null;
let wheelCentre = null;
let cabinEye = null;
const wheelCentreWorld = new THREE.Vector3();
const wheelAxisWorld = new THREE.Vector3();
let cabinToken = 0;

function setLayer(obj, layer) {
  if (!obj) return;
  obj.layers.set(layer);
  obj.traverse((o) => o.layers.set(layer));
}

function radioTex() {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 280;
  const g = c.getContext('2d');
  g.fillStyle = '#07080b';
  g.fillRect(0, 0, 512, 280);
  g.fillStyle = '#19c37d';
  g.font = '700 28px sans-serif';
  g.fillText('FM  101.4', 28, 58);
  g.fillStyle = '#f4f7f5';
  g.font = '600 40px sans-serif';
  g.fillText('City FM', 28, 118);
  g.fillStyle = '#8b938e';
  g.font = '500 24px sans-serif';
  g.fillText('Lahore  ·  now playing', 28, 162);
  g.fillStyle = '#1c2128';
  g.fillRect(28, 200, 456, 10);
  g.fillStyle = '#19c37d';
  g.fillRect(28, 200, 210, 10);
  g.fillStyle = '#d7ddd9';
  g.font = '600 22px sans-serif';
  g.fillText('▶', 28, 252);
  g.fillText('01:24', 400, 252);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

async function buildCabin(v) {
  const token = ++cabinToken;
  let packed;
  try {
    packed = await loadInteriorGlb();
  } catch {
    return;
  }
  if (token !== cabinToken || car.view !== v || !packed?.body) return;
  const W = v.w, L = v.l, H = v.h;
  const fl = 0.2;
  const S = {
    x: Math.min(0.46, Math.max(0.3, (W - 0.14) / 4.4)),
    y: Math.min(0.62, Math.max(0.4, (H - 0.07 - fl) / 2.4)),
    z: 0.38,
    dashDrop: 0.45,
    lift: 0.4,
  };
  const wc = toFinal(RAW_WHEEL.c, S);
  wc[1] -= 0.06;
  const eyeZ = L * 0.03;
  const igz = eyeZ - 0.52 - wc[2];
  const g = new THREE.Group();
  const ig = new THREE.Group();
  ig.position.set(0, fl, igz);
  g.add(ig);
  const mats = makeInteriorMaterials();
  const zones = splitZones(packed.body, S);
  for (const [name, geo] of Object.entries(zones)) {
    const mat = mats[name];
    if (!mat) continue;
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    ig.add(mesh);
  }
  let spin = null;
  if (packed.wheel) {
    spin = new THREE.Group();
    spin.position.set(wc[0], wc[1], wc[2]);
    spin.add(new THREE.Mesh(wheelGeometry(packed.wheel, S), mats.leatherWheel));
    spin.traverse((o) => { o.frustumCulled = false; o.castShadow = false; });
    ig.add(spin);
  }

  const eye = new THREE.Vector3(wc[0], fl + wc[1] + 0.38, eyeZ);
  const radio = new THREE.Group();
  const bezel = new THREE.Mesh(
    new THREE.BoxGeometry(0.2, 0.115, 0.012),
    new THREE.MeshStandardMaterial({ color: 0x07080a, roughness: 0.35, metalness: 0.25 })
  );
  const screen = new THREE.Mesh(
    new THREE.PlaneGeometry(0.175, 0.095),
    new THREE.MeshBasicMaterial({ map: radioTex() })
  );
  screen.position.z = 0.008;
  radio.add(bezel, screen);
  radio.position.set(eye.x - 0.34, eye.y - 0.4, eye.z - 0.5);
  g.add(radio);

  g.position.y = -H / 2;
  setLayer(g, 1);
  v.pivot.add(g);
  cabin = g;
  wheelSpin = spin;
  if (spin) {
    wheelAxis = new THREE.Vector3(0, 0.4223, 0.9064).normalize();
    wheelCentre = new THREE.Vector3(wc[0], fl + wc[1], igz + wc[2]);
  }
  cabinEye = eye;
  driver = new DriverRig(g);
}

function updateDriver(dt) {
  if (!cabin || !cabinEye || !wheelSpin || !wheelAxis || !wheelCentre) return;
  const angle = -car.steer * 2.6;
  wheelSpin.quaternion.setFromAxisAngle(wheelAxis, angle);
  if (!driver.person) {
    if (!driver.ensure(1, cabinEye, 'man_sk_white')) return;
    setLayer(driver.person, 1);
  }
  cabin.updateWorldMatrix(true, false);
  wheelCentreWorld.copy(wheelCentre);
  cabin.localToWorld(wheelCentreWorld);
  wheelAxisWorld.copy(wheelAxis).transformDirection(cabin.matrixWorld);
  driver.update(dt, { centre: wheelCentreWorld, axis: wheelAxisWorld, radius: 0.17 }, angle);
}

function paintCabin() {}

function spawnWaitingCars() {
  const parked = [
    { type: 'corolla', color: '#e5e7eb', x: -9.2, z: 10.5, yaw: Math.PI },
    { type: 'alto',    color: '#9ca3af', x: -9.2, z: 14.2, yaw: Math.PI },
    { type: 'civic',   color: '#1e293b', x: -9.2, z: 17.6, yaw: Math.PI },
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
  how1.classList.toggle('on', stage === 1);
  how1.classList.toggle('done', stage > 1);
  how2.classList.toggle('on', stage === 2);
  how2.classList.toggle('done', false);
  speedVal.textContent = Math.round(Math.abs(car.speed) * 3.6);
  steerSvg.style.transform = `rotate(${-car.steer * 220}deg)`;
}

let brief = null;
let outro = null;
let stageCine = null;

const BRIEF_LINES = [
  [0, 'This is the L-shape test. Drive it forward, then reverse the same path back.', 'یہ ایل شیپ ٹیسٹ ہے۔ پہلے آگے جائیں، پھر اسی راستے ریورس۔'],
  [3.6, 'You start here in Drive. To pass, the whole car must stop inside this green box at the end.', 'شروع ڈی میں ہوتا ہے۔ پاس کے لیے آخر میں پوری گاڑی اس سبز باکس میں رُکے۔'],
  [7.4, 'Drive forward slowly and stay off the cones. Stop with every corner of the car inside the blue box.', 'آہستہ آگے جائیں، کون سے دور رہیں۔ نیلے باکس میں گاڑی کے چاروں کونے رُکیں۔'],
  [11.4, 'Then press E for Reverse and bring the car back down the L.', 'پھر ای دبا کر ریورس میں گاڑی اسی ایل پر واپس لائیں۔'],
  [14.8, 'Touch even one cone and you fail. Use the mirrors on the way back.', 'ایک کون بھی لگا تو فیل۔ واپسی پر آئینے دیکھیں۔'],
  [17.6, 'W to go, A and D to steer. Stop fully inside each box.', 'ڈبلیو سے چلیں، اے اور ڈی سے موڑیں۔ ہر باکس میں مکمل رُکیں۔'],
];

function endFilm() {
  film.off();
  briefSkip.classList.add('hidden');
}

function applyCamMode() {
  const cabinOn = CAM_MODES[camIdx].id === 'cabin';
  camera.fov = cabinOn ? 72 : 48;
  camera.near = cabinOn ? 0.05 : 0.12;
  camera.layers.enable(0);
  if (cabinOn) { camera.layers.enable(1); camera.layers.disable(2); }
  else { camera.layers.disable(1); camera.layers.enable(2); }
  if (cabin) cabin.visible = cabinOn;
  camera.updateProjectionMatrix();
  mirrorsLayer.classList.toggle('cabin', cabinOn);
}

function cineView() {
  camera.layers.enable(0);
  camera.layers.enable(2);
  camera.layers.disable(1);
  if (cabin) cabin.visible = false;
  camera.near = 0.12;
  camera.updateProjectionMatrix();
  mirrorsLayer.classList.remove('cabin');
}

function restoreDriveCam() {
  applyCamMode();
}

function resetTest() {
  outro = null;
  startBriefing();
}

function startBriefing() {
  buildTrack();
  resetCarPose();
  elapsed = 0;
  conesHit = 0;
  stage = 1;
  testFinished = false;
  pendingFailTimer = 0;
  pendingFailReason = '';
  stageCine = null;
  running = false;
  resultOverlay.classList.add('hidden');
  startOverlay.classList.add('hidden');
  howto.classList.add('hidden');
  phaseBanner.className = '';
  phaseText.textContent = 'Watch how to pass. Space skips the briefing.';
  brief = { t: 0, line: -1 };
  cineView();
  film.on();
  film.fade(1);
  requestAnimationFrame(() => film.fade(0, 0.55));
  briefSkip.classList.remove('hidden');
  updateHud();
}

function beginDrive() {
  if (!brief && running) return;
  brief = null;
  endFilm();
  restoreDriveCam();
  running = true;
  howto.classList.remove('hidden');
  phaseBanner.className = '';
  phaseText.textContent = 'Stage 1: Drive FORWARD and stop with the WHOLE car inside the blue END BOX. One cone = fail.';
  updateHud();
}

function skipBriefing() {
  if (!brief) return;
  beginDrive();
}

function beginStageCine() {
  stageCine = { t: 0 };
  playStageDone();
  cineView();
  film.on();
  film.fade(0);
  film.sub(
    'End box. Press E for Reverse and bring the whole car back inside the green start box. One cone still fails you.',
    'اینڈ باکس۔ ای سے ریورس، پوری گاڑی سبز باکس میں واپس۔ ایک کون پھر بھی فیل۔',
    'EXAMINER',
    0
  );
}

function endStageCine() {
  if (!stageCine) return;
  stageCine = null;
  film.off();
  restoreDriveCam();
  phaseBanner.className = 'reverse';
  phaseText.textContent = 'Stage 2: Reverse (R) and stop with the WHOLE car inside the green START BOX.';
  showToast('Now REVERSE (E). Watch the cones in the mirrors.', true);
  updateHud();
}

function updateStageCine(dt) {
  stageCine.t += dt;
  const t = stageCine.t;
  const k = Math.min(1, t / 4.2);
  const fx = -Math.sin(car.yaw), fz = -Math.cos(car.yaw);
  const rx = Math.cos(car.yaw), rz = -Math.sin(car.yaw);
  const fov = shot(
    camera, t,
    [car.x + rx * 3.4 - fx * (1.2 + k * 2), 2.2 + k * 0.5, car.z + rz * 3.4 - fz * (1.2 + k * 2)],
    [car.x - fx * (2 + k * 9), 0.5, car.z - fz * (2 + k * 9)],
    40, 0.4
  );
  if (camera.fov !== fov) {
    camera.fov = fov;
    camera.updateProjectionMatrix();
  }
  if (t > 4.6) endStageCine();
}

function innerCone() {
  const hw = trackW / 2;
  const zInner = -11 + trackW;
  let best = null, bd = 1e9;
  for (const c of cones) {
    const d = (c.x - hw) ** 2 + (c.z - zInner) ** 2;
    if (d < bd) { bd = d; best = c; }
  }
  return best || { x: hw, z: zInner };
}

function updateBrief(dt) {
  brief.t += dt;
  const t = brief.t;
  const hw = trackW / 2;
  const zTop = -11;
  const zInner = zTop + trackW;
  for (let i = BRIEF_LINES.length - 1; i >= 0; i--) {
    if (t >= BRIEF_LINES[i][0] && brief.line !== i) {
      brief.line = i;
      film.sub(BRIEF_LINES[i][1], BRIEF_LINES[i][2], 'EXAMINER', 0);
      break;
    }
  }
  let fov = 46;
  if (t < 3.6) {
    fov = shot(camera, t, [1, 16, 14], [3, 0, -4], 46, 0);
  } else if (t < 7.4) {
    fov = shot(camera, t, [-hw - 3.2, 2.4, 9.2], [0, 0.7, 7.2], 40, 0);
  } else if (t < 11.4) {
    const k = (t - 7.4) / 4;
    fov = shot(camera, t, [hw + 3.2, 4.2, 5 - k * 13], [0, 0.3, 2 - k * 11], 44, 0);
  } else if (t < 14.8) {
    fov = shot(camera, t, [9.2, 3.4, zInner + 3.4], [12, 0.3, (zTop + zInner) / 2], 40, 0);
  } else if (t < 17.6) {
    const c = innerCone();
    fov = shot(camera, t, [c.x + 1.8, 1.15, c.z + 1.5], [c.x, 0.45, c.z], 36, 0);
  } else {
    fov = shot(camera, t, [0.4, 2.5, 13.2], [0, 0.8, 7.2], 44, 0);
  }
  if (camera.fov !== fov) {
    camera.fov = fov;
    camera.updateProjectionMatrix();
  }
  if (t > 20.2) skipBriefing();
}

function finishTest(passed, reason) {
  if (testFinished) return;
  testFinished = true;
  running = false;
  brief = null;
  howto.classList.add('hidden');
  briefSkip.classList.add('hidden');
  fillResult(passed, reason);
  outro = { t: 0, passed, shown: false };
  cineView();
  film.on();
  film.fade(0);
  if (passed) {
    playPass();
    film.sub('Passed. The whole car stopped in both boxes, and you touched no cones.', 'پاس۔ دونوں باکس میں پوری گاڑی رُکی، کوئی کون نہیں لگا۔', 'EXAMINER', 0);
  } else {
    playFail();
    film.sub('Failed. One cone is enough. Keep the whole car off every cone.', 'فیل۔ ایک کون کافی ہے۔ گاڑی کسی کون سے نہ لگے۔', 'EXAMINER', 0);
  }
}

function fillResult(passed, reason) {
  document.getElementById('res-title').textContent = passed ? 'Driving License Approved!' : 'Test Failed — Try Again';
  document.getElementById('res-sub').textContent = reason;
  document.getElementById('res-pill').textContent = passed ? 'PASSED' : 'FAILED';
  document.getElementById('res-stamp').textContent = passed ? 'APPROVED' : 'DISQUALIFIED';
  document.getElementById('license-card').classList.toggle('fail', !passed);
  const m = Math.floor(elapsed / 60);
  const s = (elapsed % 60).toFixed(1).padStart(4, '0');
  document.getElementById('res-time').textContent = `${m}:${s}`;
  document.getElementById('res-cones').textContent = String(conesHit);
  document.getElementById('res-car').textContent = CAR_META[selectedCar].name;
}

function updateOutro(dt) {
  outro.t += dt;
  const k = Math.min(1, outro.t / 3.2);
  let fov = 42;
  if (outro.passed) {
    fov = shot(camera, outro.t, [car.x + 7 - k * 2, 2.4 + k * 2.4, car.z + 8], [car.x, 0.8, car.z], 42, 0.4);
  } else {
    const c = cones.find((x) => x.hit) || { x: car.x, z: car.z };
    fov = shot(camera, outro.t, [c.x + 2.2, 1.35, c.z + 2.4], [c.x, 0.4, c.z], 36, 0.6);
  }
  if (camera.fov !== fov) {
    camera.fov = fov;
    camera.updateProjectionMatrix();
  }
  if (outro.t > 3.5 && !outro.shown) {
    outro.shown = true;
    film.fade(1, 0.4);
    setTimeout(() => {
      if (!outro) return;
      endFilm();
      restoreDriveCam();
      resultOverlay.classList.remove('hidden');
      outro = null;
    }, 420);
  }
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
    const touch = corner + (c.r || coneRadius);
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
    if (inEnd && stopped && car.gear === 'D' && !stageCine) {
      stage = 2;
      beginStageCine();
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
function carPoint(lx, ly, lz) {
  const rightX = Math.cos(car.yaw), rightZ = -Math.sin(car.yaw);
  const backX = Math.sin(car.yaw), backZ = Math.cos(car.yaw);
  return new THREE.Vector3(
    car.x + rightX * lx + backX * lz,
    ly,
    car.z + rightZ * lx + backZ * lz
  );
}

function updateCamera(dt) {
  const mode = CAM_MODES[camIdx].id;
  const fx = -Math.sin(car.yaw), fz = -Math.cos(car.yaw);
  const rx = Math.cos(car.yaw), rz = -Math.sin(car.yaw);
  const locked = mode === 'cabin' || mode === 'hood';

  if (mode === 'cabin' && cabinEye) {
    camGoal.copy(carPoint(cabinEye.x, cabinEye.y, cabinEye.z));
    camTarget.copy(carPoint(cabinEye.x * 0.2, cabinEye.y - 0.06, cabinEye.z - 8));
  } else if (mode === 'cabin') {
    camGoal.copy(carPoint(car.w * 0.15, Math.min(1.18, car.h * 0.78), car.l * 0.04));
    camTarget.copy(carPoint(0.02, Math.min(1.08, car.h * 0.7), -7.5));
  } else if (mode === 'chase') {
    const back = car.gear === 'R' ? -8.2 : 7.6;
    const lift = car.gear === 'R' ? 2.5 : 2.7;
    camGoal.set(car.x - fx * back + rx * 0.8, lift, car.z - fz * back + rz * 0.8);
    camTarget.set(car.x + fx * (car.gear === 'R' ? -3.5 : 4.2), 0.85, car.z + fz * (car.gear === 'R' ? -3.5 : 4.2));
  } else if (mode === 'hood') {
    camGoal.copy(carPoint(0, 1.05, -car.l * 0.42));
    camTarget.copy(carPoint(0, 0.85, -car.l * 0.42 - 12));
  } else {
    camGoal.set(car.x + 1.5, 24, car.z + 2);
    camTarget.set(car.x, 0, car.z - 2);
  }

  const lerp = locked ? 1 : 1 - Math.exp(-8 * dt);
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
  if (brief) {
    if (e.code === 'Space' || e.code === 'Enter' || e.code === 'Escape') {
      e.preventDefault();
      skipBriefing();
    }
    return;
  }
  if (stageCine) {
    if (e.code === 'Space' || e.code === 'Enter' || e.code === 'Escape') {
      e.preventDefault();
      endStageCine();
    } else if (e.code === 'KeyE') setGear('R');
    else if (e.code === 'KeyQ') setGear('D');
    else if (e.code === 'KeyR') resetTest();
    return;
  }
  if (outro) {
    if (e.code === 'KeyR') resetTest();
    return;
  }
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
  if (!brief && !stageCine && !outro) applyCamMode();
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
briefSkip.addEventListener('click', skipBriefing);
document.getElementById('btn-menu').addEventListener('click', () => {
  running = false;
  brief = null;
  outro = null;
  stageCine = null;
  endFilm();
  restoreDriveCam();
  howto.classList.add('hidden');
  startOverlay.classList.remove('hidden');
});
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
    paintCabin();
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

  updateOfficer(dt, now);
  updateDriver(dt);

  if (brief) updateBrief(dt);
  else if (stageCine) updateStageCine(dt);
  else if (outro) updateOutro(dt);
  else {
    if (running && !testFinished) {
      elapsed += dt;
      stepPhysics(dt);
      updateHud();
    }
    updateCamera(dt);
  }
  drawMinimap();

  // Main viewport
  renderer.setScissorTest(false);
  renderer.setViewport(0, 0, window.innerWidth, window.innerHeight);
  renderer.render(scene, camera);

  // Live 3D Side & Rearview Mirrors (when driving & enabled)
  const inCabin = CAM_MODES[camIdx].id === 'cabin' && !brief && !stageCine && !outro;
  const showMirrors = mirrorsOn && inCabin && startOverlay.classList.contains('hidden') && resultOverlay.classList.contains('hidden');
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
applyCamMode();
loadTrackProps();
requestAnimationFrame(animate);

const TEST_CARS = ['mehran', 'alto', 'cultus', 'corolla', 'civic', 'city'];

function armStart(note) {
  loadNote.textContent = note;
  btnStart.disabled = false;
  btnStart.textContent = 'Start · Watch How to Pass';
}

loadNote.textContent = 'Loading cars...';
loadModels((t) => getModel(t), (done, total) => {
  loadNote.textContent = `Loading cars (${done}/${total})...`;
}, { only: TEST_CARS, lod: false }).then(() => spawnCar()).then(() => {
  armStart('Ready. One load, then drive.');
  // Interior, examiner and parked cars stay off the critical path.
  setTimeout(() => {
    spawnWaitingCars();
    spawnOfficer().catch((err) => console.warn('[ltest] officer', err));
  }, 0);
}).catch((err) => {
  console.warn('[ltest] boot', err);
  armStart(err?.message || 'Could not load the cars. You can still start.');
});
