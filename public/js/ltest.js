import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { loadModels, loadHd } from './models.js';
import { makeVehicle, paintVehicle, getModel } from './vehicles.js';
import { rollWheels } from './wheels.js';
import { loadPeople, createOfficer } from './people.js';
import { loadInteriorGlb, splitZones, makeInteriorMaterials, wheelGeometry, toFinal, rawLift, RAW_WHEEL } from './cockpitint.js';
import { DriverRig, solveLimb } from './cockpitdriver.js';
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
  // Sun-faded, patched tarmac like a real test yard
  g.fillStyle = '#5b5c5a';
  g.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 26; i++) {
    const v = 72 + Math.floor(Math.random() * 30);
    g.fillStyle = `rgba(${v},${v},${v - 4},0.35)`;
    const s = 60 + Math.random() * 140;
    g.fillRect(Math.random() * 512, Math.random() * 512, s, s * (0.4 + Math.random()));
  }
  for (let i = 0; i < 30000; i++) {
    const v = 60 + Math.floor(Math.random() * 60);
    g.fillStyle = `rgb(${v},${v},${v - 3})`;
    g.fillRect(Math.random() * 512, Math.random() * 512, 1.5, 1.5);
  }
  for (let i = 0; i < 7; i++) {
    g.fillStyle = 'rgba(25,24,22,0.22)';
    g.beginPath();
    g.ellipse(Math.random() * 512, Math.random() * 512, 10 + Math.random() * 26, 6 + Math.random() * 14, Math.random() * 3, 0, Math.PI * 2);
    g.fill();
  }
  g.strokeStyle = 'rgba(30,30,28,0.55)';
  g.lineWidth = 1.2;
  for (let i = 0; i < 9; i++) {
    let x = Math.random() * 512, y = Math.random() * 512;
    g.beginPath();
    g.moveTo(x, y);
    for (let k = 0; k < 8; k++) {
      x += (Math.random() - 0.5) * 40;
      y += (Math.random() - 0.5) * 40;
      g.lineTo(x, y);
    }
    g.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(9, 9);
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
  if (!running) buildTrack();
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

function layLabel(text, x, z, yaw, color) {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 160;
  const g = c.getContext('2d');
  g.globalAlpha = 0.72;
  g.fillStyle = color;
  g.font = '800 96px sans-serif';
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

// Painted box: white paint outline with a faint tint, like the real yard markings
function addZone(parent, x1, z1, x2, z2, color) {
  const w = Math.abs(x2 - x1), h = Math.abs(z2 - z1);
  const m = new THREE.Mesh(
    new THREE.PlaneGeometry(w, h),
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.1, depthWrite: false })
  );
  m.rotation.x = -Math.PI / 2;
  m.position.set((x1 + x2) / 2, 0.01, (z1 + z2) / 2);
  parent.add(m);
  addLine(parent, x1, z1, x2, z1, 0xeeeeea, 0.1);
  addLine(parent, x2, z1, x2, z2, 0xeeeeea, 0.1);
  addLine(parent, x2, z2, x1, z2, 0xeeeeea, 0.1);
  addLine(parent, x1, z2, x1, z1, 0xeeeeea, 0.1);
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
  addLine(trackGroup, -hw, zStart, hw, zStart, 0xeeeeea, 0.14); // Start line
  layLabel('START', 0, zStart + 1.2, 0, '#eeeeea');
  layLabel('STOP', xEnd - 0.9, (zTop + zInner) / 2, -Math.PI / 2, '#eeeeea');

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
let brakeSpillLight = null, reverseSpillLight = null;
let brakeGlowLevel = 0, reverseGlowLevel = 0;
let _lightGlowTex = null;

function getLightGlowTex() {
  if (_lightGlowTex) return _lightGlowTex;
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
  g.addColorStop(0.22, 'rgba(255, 255, 255, 0.85)');
  g.addColorStop(0.52, 'rgba(255, 255, 255, 0.30)');
  g.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  _lightGlowTex = new THREE.CanvasTexture(c);
  return _lightGlowTex;
}

function attachCarLights(v) {
  brakeLights = [];
  reverseLights = [];
  brakeSpillLight = null;
  reverseSpillLight = null;
  brakeGlowLevel = 0;
  reverseGlowLevel = 0;

  v.model.updateWorldMatrix(true, true);
  const box = new THREE.Box3().setFromObject(v.model);
  const validBox = !box.isEmpty() && isFinite(box.max.z);
  const halfW = validBox ? (box.max.x - box.min.x) * 0.5 : v.w * 0.5;
  const carH = validBox ? (box.max.y - box.min.y) : v.h;
  const minY = validBox ? box.min.y : 0;
  const rearZ = validBox ? box.max.z : v.l * 0.5;
  const tailY = minY + carH * 0.52;
  const revY = minY + carH * 0.49;

  const glowTex = getLightGlowTex();
  const makeGlowSprite = (color, sx, sy, opacity) => {
    const mat = new THREE.SpriteMaterial({
      map: glowTex,
      color,
      transparent: true,
      opacity,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const sp = new THREE.Sprite(mat);
    sp.scale.set(sx, sy, 1);
    sp.layers.set(2);
    return sp;
  };

  for (const s of [-1, 1]) {
    // Brake light: hot inner core + soft outer bloom halo
    const bx = s * halfW * 0.72;
    const bCore = makeGlowSprite(0xff2a2a, 0.26, 0.14, 0.14);
    bCore.position.set(bx, tailY, rearZ + 0.01);
    const bHalo = makeGlowSprite(0xff1a1a, 0.62, 0.34, 0.06);
    bHalo.position.set(bx, tailY, rearZ + 0.02);
    v.model.add(bCore, bHalo);
    brakeLights.push({ core: bCore, halo: bHalo });

    // Reverse light: crisp warm-white core + soft halo (invisible when not in R)
    const rx = s * halfW * 0.48;
    const rCore = makeGlowSprite(0xfff6e5, 0.18, 0.11, 0);
    rCore.position.set(rx, revY, rearZ + 0.01);
    rCore.visible = false;
    const rHalo = makeGlowSprite(0xfff0d4, 0.44, 0.28, 0);
    rHalo.position.set(rx, revY, rearZ + 0.02);
    rHalo.visible = false;
    v.model.add(rCore, rHalo);
    reverseLights.push({ core: rCore, halo: rHalo });
  }

  // Subtle asphalt light spill behind the rear bumper
  brakeSpillLight = new THREE.PointLight(0xff1a1a, 0, 4.5, 2);
  brakeSpillLight.position.set(0, minY + carH * 0.42, rearZ + 0.35);
  brakeSpillLight.layers.set(2);
  v.model.add(brakeSpillLight);

  reverseSpillLight = new THREE.PointLight(0xfff6e5, 0, 5.0, 2);
  reverseSpillLight.position.set(0, minY + carH * 0.40, rearZ + 0.45);
  reverseSpillLight.layers.set(2);
  v.model.add(reverseSpillLight);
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
  setLayer(v.model, 2);
  if (v.shadow) setLayer(v.shadow, 2);
  buildCabin(v);
  applyCamMode();
  resetCarPose();
}

let cabin = null;
let steerSpin = null;
let cabinEye = null;
let cabinMats = null;
let hoodMat = null;
let dashCluster = null;
let infoTex = null;
let infoMat = null;
let driverRig = null;
let cabinToken = 0;
let wheelAxisLocal = new THREE.Vector3(0, 0.4223, 0.9064).normalize();
let wheelCentreLocal = new THREE.Vector3();
let wheelRadius = 0.175;
let wheelAngle = 0;
let dashRpm = 0.95;
let dashFrame = 0;
let driverPlaced = false;
const _wCentre = new THREE.Vector3();
const _wAxis = new THREE.Vector3();
const _wRight = new THREE.Vector3();
const _wUp = new THREE.Vector3();
const _wTarget = new THREE.Vector3();
const _wPole = new THREE.Vector3();
const _headW = new THREE.Vector3();

function setLayer(obj, layer) {
  if (!obj) return;
  obj.layers.set(layer);
  obj.traverse((o) => o.layers.set(layer));
}

// ---- Live Backlit Instrument Cluster (Speedo + RPM + Digital Gear + Odo + Fuel/Temp) ----
class DashCluster {
  constructor() {
    this.cv = document.createElement('canvas');
    this.cv.width = 1024;
    this.cv.height = 540;
    this.c = this.cv.getContext('2d');
    this.tex = new THREE.CanvasTexture(this.cv);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.tex.anisotropy = 4;
    this.mat = new THREE.MeshStandardMaterial({
      color: 0x05070a,
      emissive: 0xffffff,
      emissiveMap: this.tex,
      emissiveIntensity: 1.25,
      roughness: 0.14,
      metalness: 0.08,
    });
    this.odo = 42180 + Math.floor(Math.random() * 28000);
    this.draw(0, 0.95, 'D', false, 0);
  }

  _drawDial(cx, cy, r, val, max, step, unit, redStart, labelEvery) {
    const c = this.c;
    const ICE = '#e2eeff';
    const AMBER = '#ff5722';

    // Metallic chrome bezel ring
    let g = c.createRadialGradient(cx, cy, r * 0.9, cx, cy, r * 1.05);
    g.addColorStop(0, '#4f5560');
    g.addColorStop(0.5, '#d5dbe3');
    g.addColorStop(1, '#1e2126');
    c.beginPath();
    c.arc(cx, cy, r * 1.05, 0, Math.PI * 2);
    c.fillStyle = g;
    c.fill();

    // Deep glossy dial face
    g = c.createRadialGradient(cx - r * 0.2, cy - r * 0.28, r * 0.08, cx, cy, r);
    g.addColorStop(0, '#161c26');
    g.addColorStop(1, '#040608');
    c.beginPath();
    c.arc(cx, cy, r * 0.94, 0, Math.PI * 2);
    c.fillStyle = g;
    c.fill();

    // Subtle inner accent ring
    c.strokeStyle = 'rgba(130, 180, 255, 0.16)';
    c.lineWidth = 2;
    c.beginPath();
    c.arc(cx, cy, r * 0.72, 0, Math.PI * 2);
    c.stroke();

    const sweep = 264;
    const a0 = (90 + (360 - sweep) / 2) * (Math.PI / 180);
    const ang = (f) => a0 + f * sweep * (Math.PI / 180);
    const n = Math.round(max / step);
    c.textAlign = 'center';
    c.textBaseline = 'middle';

    for (let i = 0; i <= n; i++) {
      const v = i * step;
      const a = ang(v / max);
      const major = i % labelEvery === 0;
      const inRed = redStart > 0 && v >= redStart;
      c.strokeStyle = inRed ? '#ff4036' : (major ? ICE : 'rgba(195,215,245,0.55)');
      c.lineWidth = major ? r * 0.032 : r * 0.015;
      c.beginPath();
      c.moveTo(cx + Math.cos(a) * r * (major ? 0.75 : 0.82), cy + Math.sin(a) * r * (major ? 0.75 : 0.82));
      c.lineTo(cx + Math.cos(a) * r * 0.9, cy + Math.sin(a) * r * 0.9);
      c.stroke();

      if (major) {
        c.fillStyle = inRed ? '#ff554a' : ICE;
        c.font = `700 ${Math.round(r * 0.155)}px "Helvetica Neue", Arial, sans-serif`;
        c.fillText(String(Math.round(v)), cx + Math.cos(a) * r * 0.58, cy + Math.sin(a) * r * 0.58);
      }
    }

    c.fillStyle = '#8aa3c4';
    c.font = `600 ${Math.round(r * 0.105)}px "Helvetica Neue", Arial, sans-serif`;
    c.fillText(unit, cx, cy + r * 0.48);

    // Glowing needle
    const a = ang(THREE.MathUtils.clamp(val / max, 0, 1));
    c.save();
    c.translate(cx, cy);
    c.rotate(a);
    c.shadowColor = 'rgba(255, 82, 34, 0.95)';
    c.shadowBlur = r * 0.08;
    c.fillStyle = AMBER;
    c.beginPath();
    c.moveTo(-r * 0.18, -r * 0.025);
    c.lineTo(r * 0.85, -r * 0.009);
    c.lineTo(r * 0.85, r * 0.009);
    c.lineTo(-r * 0.18, r * 0.025);
    c.closePath();
    c.fill();
    c.restore();

    // Metallic needle hub cap
    g = c.createRadialGradient(cx - r * 0.025, cy - r * 0.025, 1, cx, cy, r * 0.11);
    g.addColorStop(0, '#eef2f7');
    g.addColorStop(0.55, '#59606b');
    g.addColorStop(1, '#1c1f24');
    c.fillStyle = g;
    c.beginPath();
    c.arc(cx, cy, r * 0.095, 0, Math.PI * 2);
    c.fill();
  }

  _drawBar(x, y, w, h, frac, leftLbl, rightLbl, fillCol) {
    const c = this.c;
    c.fillStyle = '#8ea6c7';
    c.font = `700 ${Math.round(h * 1.15)}px "Helvetica Neue", Arial, sans-serif`;
    c.textAlign = 'left';
    c.textBaseline = 'middle';
    c.fillText(leftLbl, x, y - h * 1.05);
    c.textAlign = 'right';
    c.fillText(rightLbl, x + w, y - h * 1.05);
    const segs = 8, gap = w * 0.026, sw = (w - gap * (segs - 1)) / segs;
    for (let i = 0; i < segs; i++) {
      const on = (i + 0.5) / segs <= frac;
      c.fillStyle = on ? fillCol : '#1a2230';
      c.fillRect(x + i * (sw + gap), y, sw, h);
    }
  }

  draw(kmh, rpm, gear, handbrake, dt) {
    const c = this.c, w = this.cv.width, h = this.cv.height;
    this.odo += (kmh / 3600) * dt;

    c.fillStyle = '#040608';
    c.fillRect(0, 0, w, h);

    const R = h * 0.41;
    // Left dial: Speedometer 0–180 km/h
    this._drawDial(w * 0.19, h * 0.51, R, kmh, 180, 10, 'km/h', 0, 2);
    // Right dial: Tachometer 0–8 x1000 RPM
    this._drawDial(w * 0.81, h * 0.51, R, rpm, 8, 0.5, 'x1000 RPM', 6.5, 2);

    // Center Multi-Information OLED Display
    const mx = w * 0.375, my = h * 0.12, mw = w * 0.25, mh = h * 0.76;
    c.fillStyle = '#070b12';
    c.fillRect(mx, my, mw, mh);
    c.strokeStyle = '#1e2c42';
    c.lineWidth = 3;
    c.strokeRect(mx, my, mw, mh);

    // Glowing Gear Indicator (D / N / R)
    const gearCol = gear === 'D' ? '#34d399' : gear === 'R' ? '#fbbf24' : '#94a3b8';
    c.fillStyle = gear === 'D' ? 'rgba(52,211,153,0.14)' : gear === 'R' ? 'rgba(251,191,36,0.18)' : 'rgba(148,163,184,0.14)';
    c.fillRect(mx + mw * 0.28, my + mh * 0.06, mw * 0.44, mh * 0.22);
    c.strokeStyle = gearCol;
    c.lineWidth = 2;
    c.strokeRect(mx + mw * 0.28, my + mh * 0.06, mw * 0.44, mh * 0.22);
    c.fillStyle = gearCol;
    c.font = `900 ${Math.round(mh * 0.18)}px "Helvetica Neue", Arial, sans-serif`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(gear, mx + mw * 0.5, my + mh * 0.175);

    // Digital Speed Readout
    c.fillStyle = '#f0f6ff';
    c.font = `800 ${Math.round(mh * 0.23)}px "Helvetica Neue", Arial, sans-serif`;
    c.fillText(String(Math.round(kmh)), mx + mw * 0.5, my + mh * 0.42);
    c.fillStyle = '#7f98ba';
    c.font = `700 ${Math.round(mh * 0.055)}px "Helvetica Neue", Arial, sans-serif`;
    c.fillText('KM/H', mx + mw * 0.5, my + mh * 0.53);

    // Fuel & Engine Coolant Temp Bars
    this._drawBar(mx + mw * 0.09, my + mh * 0.65, mw * 0.37, mh * 0.036, 0.78, 'E', 'F', '#60a5fa');
    this._drawBar(mx + mw * 0.54, my + mh * 0.65, mw * 0.37, mh * 0.036, 0.48, 'C', 'H', '#38bdf8');

    // Odometer
    c.fillStyle = '#b9cce6';
    c.font = `600 ${Math.round(mh * 0.062)}px "Courier New", monospace`;
    c.textAlign = 'center';
    c.fillText(`ODO  ${String(Math.floor(this.odo)).padStart(6, '0')} km`, mx + mw * 0.5, my + mh * 0.80);

    // Tell-tale status lights (Headlight ready green, Handbrake red, Reverse amber)
    c.fillStyle = '#22c55e';
    c.beginPath();
    c.arc(mx + mw * 0.24, my + mh * 0.91, mh * 0.026, 0, Math.PI * 2);
    c.fill();

    if (handbrake) {
      c.fillStyle = '#ef4444';
      c.font = `900 ${Math.round(mh * 0.065)}px "Helvetica Neue", Arial, sans-serif`;
      c.fillText('(P)', mx + mw * 0.5, my + mh * 0.91);
    } else if (gear === 'R') {
      c.fillStyle = '#fbbf24';
      c.font = `800 ${Math.round(mh * 0.055)}px "Helvetica Neue", Arial, sans-serif`;
      c.fillText('REV CAM', mx + mw * 0.5, my + mh * 0.91);
    }

    c.fillStyle = '#38bdf8';
    c.beginPath();
    c.arc(mx + mw * 0.76, my + mh * 0.91, mh * 0.022, 0, Math.PI * 2);
    c.fill();

    this.tex.needsUpdate = true;
  }

  dispose() {
    this.tex.dispose();
    this.mat.dispose();
  }
}

// ---- Center Infotainment / CarPlay Screen Texture ----
function makeInfotainmentTex() {
  const cv = document.createElement('canvas');
  cv.width = 512;
  cv.height = 300;
  const g = cv.getContext('2d');

  // Deep slate CarPlay backdrop
  const bg = g.createLinearGradient(0, 0, 512, 300);
  bg.addColorStop(0, '#0b1320');
  bg.addColorStop(1, '#121d2f');
  g.fillStyle = bg;
  g.fillRect(0, 0, 512, 300);

  // Top status bar
  g.fillStyle = 'rgba(0,0,0,0.45)';
  g.fillRect(0, 0, 512, 34);
  g.fillStyle = '#e2edf8';
  g.font = '700 14px "Helvetica Neue", Arial, sans-serif';
  g.textAlign = 'left';
  g.textBaseline = 'middle';
  g.fillText('4G  ·  BT CONNECTED', 16, 17);
  g.fillStyle = '#4ade80';
  g.textAlign = 'center';
  g.fillText('DLIMS DRIVE', 256, 17);
  g.fillStyle = '#cbd5e1';
  g.textAlign = 'right';
  g.fillText('32°C  ·  12:45', 496, 17);

  // Left tile: Mini Navigation / L-Track Map
  g.fillStyle = '#162538';
  g.fillRect(14, 46, 224, 186);
  g.strokeStyle = 'rgba(96,165,250,0.28)';
  g.lineWidth = 2;
  g.strokeRect(14, 46, 224, 186);
  // Stylized L-track path
  g.strokeStyle = '#38bdf8';
  g.lineWidth = 10;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.beginPath();
  g.moveTo(86, 198);
  g.lineTo(86, 98);
  g.lineTo(192, 98);
  g.stroke();
  g.fillStyle = '#22c55e';
  g.beginPath(); g.arc(86, 198, 7, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#ffd766';
  g.beginPath(); g.arc(192, 98, 7, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#e2edf8';
  g.font = '700 13px "Helvetica Neue", Arial, sans-serif';
  g.textAlign = 'left';
  g.fillText('KHIDMAT CENTER', 26, 66);
  g.fillStyle = '#94a3b8';
  g.font = '600 11px "Helvetica Neue", Arial, sans-serif';
  g.fillText('L-Shape Practical Yard', 26, 218);

  // Right tile: Pakistani FM / Bluetooth Audio Player
  g.fillStyle = '#182234';
  g.fillRect(250, 46, 248, 186);
  g.strokeStyle = 'rgba(255,215,102,0.28)';
  g.strokeRect(250, 46, 248, 186);

  g.fillStyle = '#ffd766';
  g.font = '800 13px "Helvetica Neue", Arial, sans-serif';
  g.fillText('FM 101.0  ·  PAKISTAN', 266, 68);
  g.fillStyle = '#ffffff';
  g.font = '800 19px "Helvetica Neue", Arial, sans-serif';
  g.fillText('Coke Studio Mix', 266, 102);
  g.fillStyle = '#94a3b8';
  g.font = '600 13px "Helvetica Neue", Arial, sans-serif';
  g.fillText('Bluetooth Audio  ·  Lahore', 266, 126);

  // Equalizer bars
  const eqH = [16, 28, 22, 34, 18, 30, 24, 14, 26, 20, 32, 16];
  for (let i = 0; i < eqH.length; i++) {
    g.fillStyle = i % 3 === 0 ? '#34d399' : '#38bdf8';
    g.fillRect(266 + i * 18, 182 - eqH[i], 10, eqH[i]);
  }
  // Playback controls
  g.fillStyle = '#e2e8f0';
  g.font = '700 18px sans-serif';
  g.textAlign = 'center';
  g.fillText('⏮     ▶     ⏭', 374, 210);

  // Bottom CarPlay dock
  g.fillStyle = 'rgba(5, 10, 18, 0.85)';
  g.fillRect(0, 246, 512, 54);
  const dock = [
    { lbl: 'NAV', col: '#38bdf8' },
    { lbl: 'FM', col: '#f59e0b' },
    { lbl: 'BT', col: '#6366f1' },
    { lbl: 'A/C', col: '#10b981' },
    { lbl: 'CAM', col: '#ef4444' },
  ];
  dock.forEach((d, idx) => {
    const bx = 34 + idx * 94;
    g.fillStyle = d.col;
    g.fillRect(bx, 256, 68, 32);
    g.fillStyle = '#ffffff';
    g.font = '800 13px "Helvetica Neue", Arial, sans-serif';
    g.textAlign = 'center';
    g.fillText(d.lbl, bx + 34, 273);
  });

  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

// Driver's seat (right-hand drive): eye position in car space, forward is -Z
function driverEye() {
  if (cabinEye) return cabinEye;
  return {
    x: Math.min(0.38, car.w * 0.23),
    y: THREE.MathUtils.clamp(car.h * 0.8, 1.05, 1.22),
    z: car.l * 0.03,
  };
}

function buildHoodMesh(g, W, L, cowl, mat) {
  const nose = -L / 2 + 0.04;
  const z0 = cowl.z + 0.2;
  const len = Math.max(0.55, z0 - nose);
  const w0 = W * 0.86;
  const geo = new THREE.PlaneGeometry(1, 1, 22, 24);
  geo.rotateX(-Math.PI / 2);
  const P = geo.attributes.position;
  for (let i = 0; i < P.count; i++) {
    const u = P.getX(i) + 0.5;
    const t = 1 - (P.getZ(i) + 0.5);
    const hw = (w0 * (1 - 0.18 * t)) / 2;
    const x = (u - 0.5) * 2 * hw;
    const ax = Math.abs(x) / Math.max(hw, 1e-4);
    const y = cowl.y + 0.012 - 0.12 * t + 0.03 * (1 - ax * ax) - 0.068 * Math.pow(ax, 5)
      - Math.max(0, t - 0.92) * 0.85 + 0.016 * Math.exp(-Math.pow(ax * 9, 2)) * (1 - t);
    P.setXYZ(i, x, y, z0 - t * len);
  }
  geo.computeVertexNormals();
  const hood = new THREE.Mesh(geo, mat);
  g.add(hood);

  // Dark cowl grille strip at windshield base
  const cowlMat = new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.72, metalness: 0.1 });
  const cowlStrip = new THREE.Mesh(new THREE.BoxGeometry(w0 * 0.96, 0.025, 0.11), cowlMat);
  cowlStrip.position.set(0, cowl.y + 0.018, cowl.z + 0.03);
  g.add(cowlStrip);

  // Parked windshield wipers (arms + rubber blades)
  const wiperMat = new THREE.MeshStandardMaterial({ color: 0x121316, roughness: 0.45, metalness: 0.25 });
  for (const s of [-1, 1]) {
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.01, 0.016), wiperMat);
    blade.position.set(s * 0.23 + 0.04, cowl.y + 0.034, cowl.z + 0.01);
    blade.rotation.y = -s * 0.05;
    g.add(blade);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.009, 0.012), wiperMat);
    arm.position.set(s * 0.14 + 0.08, cowl.y + 0.028, cowl.z + 0.045);
    arm.rotation.y = -s * 0.24;
    g.add(arm);
  }
}

function buildCenterConsole(ig, S) {
  const stack = new THREE.Group();
  // Positioned flush on the center dash face (x = 0) facing the driver
  stack.position.set(0, 1.24 * S.y, -1.72 * S.z);
  stack.rotation.x = -0.16;
  stack.rotation.y = 0.06;

  const bezelMat = new THREE.MeshStandardMaterial({ color: 0x101216, roughness: 0.24, metalness: 0.18 });
  const trimMat = new THREE.MeshStandardMaterial({ color: 0x8f96a0, roughness: 0.3, metalness: 0.85 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x191b1f, roughness: 0.65, metalness: 0.1 });
  const slatMat = new THREE.MeshStandardMaterial({ color: 0x0b0c0e, roughness: 0.5, metalness: 0.15 });

  // Backing housing so it blends cleanly into the dash without floating
  const housing = new THREE.Mesh(new RoundedBoxGeometry(0.265, 0.165, 0.08, 2, 0.012), bezelMat);
  housing.position.set(0, 0, -0.035);
  stack.add(housing);

  // Subtle brushed silver frame trim around screen
  const frameTrim = new THREE.Mesh(new RoundedBoxGeometry(0.256, 0.154, 0.012, 2, 0.008), trimMat);
  frameTrim.position.set(0, 0, 0.003);
  stack.add(frameTrim);

  // Infotainment CarPlay touchscreen
  infoTex = makeInfotainmentTex();
  infoMat = new THREE.MeshStandardMaterial({
    color: 0x080c12,
    emissive: 0xffffff,
    emissiveMap: infoTex,
    emissiveIntensity: 0.92,
    roughness: 0.12,
    metalness: 0.05,
  });
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.236, 0.136), infoMat);
  screen.position.set(0, 0, 0.011);
  stack.add(screen);

  // AC vent strip + Hazard triangle button right below the screen
  const ventY = -0.106;
  const ventBar = new THREE.Mesh(new RoundedBoxGeometry(0.26, 0.044, 0.05, 2, 0.006), darkMat);
  ventBar.position.set(0, ventY, -0.018);
  stack.add(ventBar);

  for (const s of [-1, 1]) {
    const vx = s * 0.078;
    const recess = new THREE.Mesh(new THREE.BoxGeometry(0.086, 0.032, 0.01), slatMat);
    recess.position.set(vx, ventY, 0.005);
    stack.add(recess);
    for (let k = -1; k <= 1; k++) {
      const slat = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.0035, 0.008), darkMat);
      slat.position.set(vx, ventY + k * 0.009, 0.009);
      stack.add(slat);
    }
    const slider = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.012, 0.009), trimMat);
    slider.position.set(vx, ventY, 0.012);
    stack.add(slider);
  }

  // Red Hazard Triangle button between AC vents
  const hazMat = new THREE.MeshStandardMaterial({ color: 0x991b1b, emissive: 0xef4444, emissiveIntensity: 0.85, roughness: 0.35 });
  const hazBtn = new THREE.Mesh(new RoundedBoxGeometry(0.024, 0.022, 0.012, 2, 0.004), hazMat);
  hazBtn.position.set(0, ventY, 0.009);
  stack.add(hazBtn);

  // Climate control panel with 3 rotary dials underneath
  const climY = -0.168;
  const climPlate = new THREE.Mesh(new RoundedBoxGeometry(0.245, 0.068, 0.05, 2, 0.008), bezelMat);
  climPlate.position.set(0, climY, -0.012);
  stack.add(climPlate);

  for (const kx of [-0.072, 0, 0.072]) {
    const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.021, 0.022, 0.012, 20), trimMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.set(kx, climY + 0.004, 0.014);
    stack.add(ring);
    const knob = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.019, 0.018, 20), darkMat);
    knob.rotation.x = Math.PI / 2;
    knob.position.set(kx, climY + 0.004, 0.019);
    stack.add(knob);
  }

  ig.add(stack);
}

// Realistic 3D car interior: GLB cabin + live backlit gauges + painted hood/wipers + infotainment + driver hands
function buildCabin(v) {
  cabinToken++;
  const token = cabinToken;

  if (dashCluster) { dashCluster.dispose(); dashCluster = null; }
  if (infoTex) { infoTex.dispose(); infoTex = null; }
  if (infoMat) { infoMat.dispose(); infoMat = null; }
  if (hoodMat) { hoodMat.dispose(); hoodMat = null; }
  if (driverRig) { driverRig.dispose(); driverRig = null; }
  driverPlaced = false;
  steerSpin = null;

  const W = v.w, L = v.l, H = v.h;
  const fl = 0.2;
  const Sy = THREE.MathUtils.clamp((H - 0.07 - fl) / 2.4, 0.4, 0.62);
  const Sz = 0.38;
  const Sx = THREE.MathUtils.clamp((W - 0.14) / 4.4, 0.3, 0.46);
  const S = { x: Sx, y: Sy, z: Sz, dashDrop: 0.45, lift: 0.4 };

  const wc = toFinal(RAW_WHEEL.c, S);
  wc[1] -= 0.06;
  const eyeZ = L * 0.03;
  const igz = eyeZ - 0.52 - wc[2];

  cabinEye = { x: wc[0], y: fl + wc[1] + 0.4, z: eyeZ };
  const raw = (x, y, z) => new THREE.Vector3(z * Sx, fl + (y + rawLift(y, S)) * Sy, igz + x * Sz);

  const g = new THREE.Group();
  const ig = new THREE.Group();
  ig.position.set(0, fl, igz);
  g.add(ig);

  cabinMats ||= makeInteriorMaterials();
  dashCluster = new DashCluster();

  // Painted bonnet/hood + windshield wipers
  hoodMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(selectedColor),
    roughness: 0.32,
    metalness: 0.22,
    clearcoat: 1.0,
    clearcoatRoughness: 0.08,
    emissive: new THREE.Color(selectedColor),
    emissiveIntensity: 0.14,
  });
  buildHoodMesh(g, W, L, raw(-3.3, 1.58 - 0.45 + 0.3, 0), hoodMat);

  // Center infotainment screen, AC vents, hazard button & climate knobs
  buildCenterConsole(ig, S);

  // Subtle cabin fill light so the dashboard, leather wheel & hands are crisp and never pitch black
  const cabinFill = new THREE.PointLight(0xe4eeff, 0.95, 2.4, 1.4);
  cabinFill.position.set(cabinEye.x * 0.35, cabinEye.y + 0.2, cabinEye.z - 0.28);
  g.add(cabinFill);

  wheelAxisLocal.set(0, 0.4223, 0.9064).normalize();
  wheelCentreLocal.set(wc[0], fl + wc[1], igz + wc[2]);
  wheelRadius = 0.175;

  g.position.y = -v.h / 2;
  setLayer(g, 1);
  v.pivot.add(g);
  cabin = g;
  cabin.visible = CAM_MODES[camIdx].id === 'cabin';

  // Load real 3D car interior GLB + map live backlit cluster onto the 'cluster' zone
  loadInteriorGlb('/models/interior/car_interior.glb').then(({ body, wheel }) => {
    if (token !== cabinToken || !cabin) return;
    const zones = splitZones(body, S);
    for (const [name, geo] of Object.entries(zones)) {
      let mat = cabinMats[name];
      if (name === 'cluster' && dashCluster) {
        geo.computeBoundingBox();
        const bb = geo.boundingBox;
        const pos = geo.attributes.position;
        const uv = geo.attributes.uv;
        const dx = Math.max(1e-4, bb.max.x - bb.min.x);
        const dy = Math.max(1e-4, bb.max.y - bb.min.y);
        for (let i = 0; i < pos.count; i++) {
          uv.setXY(i, (pos.getX(i) - bb.min.x) / dx, (pos.getY(i) - bb.min.y) / dy);
        }
        mat = dashCluster.mat;
      }
      if (!mat) continue;
      const mesh = new THREE.Mesh(geo, mat);
      mesh.matrixAutoUpdate = false;
      setLayer(mesh, 1);
      ig.add(mesh);
    }

    // Leather steering wheel from interior GLB
    const wheelMesh = new THREE.Mesh(wheelGeometry(wheel, S), cabinMats.leatherWheel);
    const sg = new THREE.Group();
    sg.position.set(wc[0], wc[1], wc[2]);
    sg.add(wheelMesh);
    setLayer(sg, 1);
    ig.add(sg);
    steerSpin = sg;
  }).catch((err) => console.warn('[ltest] interior load', err));

  // Rigged driver hands on the steering wheel (layer 1 only)
  driverRig = new DriverRig(g);
}

function paintCabin() {
  if (!hoodMat) return;
  hoodMat.color.set(selectedColor);
  hoodMat.emissive.set(selectedColor);
}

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

// Real test rules: two minutes, no corrections in the wrong direction, no long stops on the track
const TIME_LIMIT = 120;
const HESITATE_LIMIT = 10;
let stillTime = 0;
let moved = false;
let timeWarned = false;
let resultTimer = 0;
let examiner = null;

function examinerSays(text) {
  phaseText.textContent = `Examiner: ${text}`;
}

async function spawnExaminer() {
  await loadPeople(['police_officer']);
  const p = createOfficer({ clip: 'stand_idle', seed: 3 });
  if (!p) return;
  // Inside the corner of the L, where the examiner watches both legs of the track
  p.position.set(6.2, 0, 2.5);
  scene.add(p);
  examiner = p;
}

function updateExaminer(dt) {
  if (!examiner) return;
  examiner.update?.(dt);
  // people face -Z like the cars
  let turn = Math.atan2(examiner.position.x - car.x, examiner.position.z - car.z) - examiner.rotation.y;
  while (turn > Math.PI) turn -= Math.PI * 2;
  while (turn < -Math.PI) turn += Math.PI * 2;
  examiner.rotation.y += turn * Math.min(1, 3 * dt);
}

function applyCamMode() {
  const cabinOn = CAM_MODES[camIdx].id === 'cabin';
  camera.fov = cabinOn ? 68 : 48;
  camera.near = cabinOn ? 0.04 : 0.12;
  camera.layers.enable(0);
  if (cabinOn) { camera.layers.enable(1); camera.layers.disable(2); }
  else { camera.layers.disable(1); camera.layers.enable(2); }
  if (cabin) cabin.visible = cabinOn;
  camera.updateProjectionMatrix();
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
  stillTime = 0;
  moved = false;
  timeWarned = false;
  resultTimer = 0;
  running = true;
  resultOverlay.classList.add('hidden');
  startOverlay.classList.add('hidden');
  briefSkip.classList.add('hidden');
  howto.classList.remove('hidden');
  phaseBanner.className = '';
  examinerSays('Drive forward and stop with the whole car inside the box at the end. Do not touch a cone or the yellow line. You have 2 minutes.');
  applyCamMode();
  updateHud();
}

function reachEndBox() {
  stage = 2;
  stillTime = 0;
  moved = false;
  playStageDone();
  phaseBanner.className = 'reverse';
  examinerSays('Good. Press E for Reverse and bring the whole car back into the start box.');
  showToast('Now REVERSE (E). Watch the cones in the mirrors.', true);
  updateHud();
}

function finishTest(passed, reason) {
  if (testFinished) return;
  testFinished = true;
  running = false;
  car.speed = 0;
  howto.classList.add('hidden');
  fillResult(passed, reason);
  if (passed) {
    playPass();
    phaseBanner.className = '';
    examinerSays('Passed. Well driven. Collect your licence at the counter.');
  } else {
    playFail();
    phaseBanner.className = 'danger';
    examinerSays(reason);
  }
  resultTimer = 1.8;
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
    // Update brake & reverse tail light glows
    const braking = brake || handbrake;
    const reversing = car.gear === 'R';
    brakeGlowLevel = THREE.MathUtils.lerp(brakeGlowLevel, braking ? 1 : 0, Math.min(1, 14 * dt));
    reverseGlowLevel = THREE.MathUtils.lerp(reverseGlowLevel, reversing ? 1 : 0, Math.min(1, 14 * dt));
    for (const b of brakeLights) {
      b.core.material.opacity = 0.14 + brakeGlowLevel * 0.81;
      b.halo.material.opacity = 0.06 + brakeGlowLevel * 0.56;
    }
    if (brakeSpillLight) brakeSpillLight.intensity = brakeGlowLevel * 1.4;
    const revVisible = reverseGlowLevel > 0.01;
    for (const r of reverseLights) {
      r.core.visible = revVisible;
      r.halo.visible = revVisible;
      if (revVisible) {
        r.core.material.opacity = reverseGlowLevel * 0.92;
        r.halo.material.opacity = reverseGlowLevel * 0.52;
      }
    }
    if (reverseSpillLight) reverseSpillLight.intensity = reverseGlowLevel * 1.2;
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

  if (elapsed > TIME_LIMIT) {
    finishTest(false, 'Failed. Time is up. The L-test must be finished within 2 minutes.');
    return;
  }
  if (!timeWarned && elapsed > TIME_LIMIT - 30) {
    timeWarned = true;
    showToast('30 seconds left');
  }
  if (!carInLane()) {
    finishTest(false, 'Failed. A wheel went over the yellow boundary line.');
    return;
  }
  if (stage === 1 && car.speed < -0.3) {
    finishTest(false, 'Failed. No reversing to correct during the forward drive.');
    return;
  }
  if (stage === 2 && car.speed > 0.3) {
    finishTest(false, 'Failed. No driving forward to correct during the reverse.');
    return;
  }
  if (Math.abs(car.speed) > 0.3) {
    moved = true;
    stillTime = 0;
  } else if (moved) {
    stillTime += dt;
    if (stillTime > HESITATE_LIMIT) {
      finishTest(false, 'Failed. You stopped too long on the track.');
      return;
    }
  }

  // Stage boxes: the whole car (all four corners) must be stopped inside the paint.
  const zTop = -11.0;
  const zInner = zTop + trackW;
  const hw = trackW / 2;
  const stopped = Math.abs(car.speed) < 0.2;

  if (stage === 1) {
    const inEnd = carInside(8.15, zTop + 0.2, 14.25, zInner - 0.2);
    if (inEnd && stopped && car.gear === 'D') reachEndBox();
  } else if (stage === 2) {
    const inStart = carInside(-hw + 0.2, 4.35, hw - 0.2, 10.45);
    if (inStart && stopped && car.gear === 'R') {
      finishTest(true, `Passed. Forward stop and reverse stop completed in ${hudTime.textContent}. No cones touched.`);
    }
  }
}

// Every wheel must stay inside the yellow L lines
function carInLane() {
  const hw = trackW / 2;
  const zStart = 11.0, zTop = -11.0, zInner = zTop + trackW, xEnd = 14.5;
  const rightX = Math.cos(car.yaw), rightZ = -Math.sin(car.yaw);
  const backX = Math.sin(car.yaw), backZ = Math.cos(car.yaw);
  const ww = car.w * 0.43, wl = car.l * 0.36;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const x = car.x + rightX * sx * ww + backX * sz * wl;
      const z = car.z + rightZ * sx * ww + backZ * sz * wl;
      const inLeg = x >= -hw && x <= hw && z >= zTop && z <= zStart;
      const inArm = x >= -hw && x <= xEnd && z >= zTop && z <= zInner;
      if (!inLeg && !inArm) return false;
    }
  }
  return true;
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

  if (mode === 'cabin') {
    // Right-hand drive seat, eye behind the wheel, looking straight down the lane with full dashboard view.
    const e = driverEye();
    camGoal.copy(carPoint(e.x, e.y, e.z));
    camTarget.copy(carPoint(e.x, e.y - 0.52, e.z - 10));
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

  // Animate steering wheel, live instrument cluster gauges, and driver hands in cabin view
  const targetWheelAng = car.steer * 1.9;
  wheelAngle += (targetWheelAng - wheelAngle) * Math.min(1, dt * 14);
  if (steerSpin) steerSpin.quaternion.setFromAxisAngle(wheelAxisLocal, wheelAngle);

  if (mode === 'cabin' && cabin) {
    const kmh = Math.abs(car.speed) * 3.6;
    const throttleOn = (keys['KeyW'] || keys['ArrowUp']) && car.gear !== 'N';
    const targetRpm = 0.85 + Math.min(5.2, kmh * 0.085) + (throttleOn ? 1.15 : 0);
    dashRpm += (targetRpm - dashRpm) * Math.min(1, dt * 6);
    if (dashCluster && (++dashFrame % 2 === 0)) {
      dashCluster.draw(kmh, dashRpm, car.gear, !!keys['Space'], dt * 2);
    }

    if (driverRig && cabinEye) {
      cabin.updateMatrixWorld(true);
      if (!driverRig.person && driverRig.ensure(4242 + selectedCar.length, cabinEye)) {
        driverPlaced = false;
      }
      if (driverRig.person) {
        if (!driverPlaced) {
          driverRig.person.position.set(0, 0, 0);
          driverRig.person.updateMatrixWorld(true);
          if (driverRig.bones?.head) {
            driverRig.bones.head.getWorldPosition(_headW);
            cabin.worldToLocal(_headW);
            driverRig.person.position.set(
              cabinEye.x - _headW.x,
              cabinEye.y - 0.1 - _headW.y,
              cabinEye.z + 0.085 - _headW.z
            );
          }
          setLayer(driverRig.person, 1);
          driverPlaced = true;
        }
        cabin.updateMatrixWorld(true);
        const p = driverRig.person;
        p.update(dt);
        const b = driverRig.bones;
        if (b?.head) b.head.scale.setScalar(0.01);
        p.updateMatrixWorld(true);
        _wCentre.copy(wheelCentreLocal).applyMatrix4(cabin.matrixWorld);
        _wAxis.copy(wheelAxisLocal).transformDirection(cabin.matrixWorld).normalize();
        _wRight.set(1, 0, 0).transformDirection(cabin.matrixWorld).normalize();
        _wUp.crossVectors(_wAxis, _wRight).normalize();
        for (let i = 0; i < 2; i++) {
          if (!b?.arm[i] || !b.fore[i] || !b.hand[i]) continue;
          const phi = (i === 0 ? Math.PI * (1 - 0.12) : Math.PI * 0.12) + wheelAngle * 0.75;
          _wTarget.copy(_wCentre)
            .addScaledVector(_wRight, Math.cos(phi) * wheelRadius)
            .addScaledVector(_wUp, Math.sin(phi) * wheelRadius)
            .addScaledVector(_wAxis, 0.015);
          _wPole.set(i === 0 ? -0.9 : 0.9, -1, 0.25).transformDirection(cabin.matrixWorld);
          solveLimb(b.arm[i], b.fore[i], b.hand[i], _wTarget, _wPole);
        }
      }
    }
  }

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
  if (testFinished) {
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
  applyCamMode();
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
document.getElementById('btn-menu').addEventListener('click', () => {
  running = false;
  resultTimer = 0;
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

  updateExaminer(dt);
  if (running && !testFinished) {
    elapsed += dt;
    stepPhysics(dt);
    updateHud();
  }
  updateCamera(dt);
  if (resultTimer > 0) {
    resultTimer -= dt;
    if (resultTimer <= 0) resultOverlay.classList.remove('hidden');
  }
  drawMinimap();

  // Main viewport
  renderer.setScissorTest(false);
  renderer.setViewport(0, 0, window.innerWidth, window.innerHeight);
  renderer.render(scene, camera);

  // Live 3D Side & Rearview Mirrors (visible in all driving cameras when enabled)
  const showMirrors = mirrorsOn
    && startOverlay.classList.contains('hidden')
    && resultOverlay.classList.contains('hidden')
    && !document.body.classList.contains('cine-on');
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
loadInteriorGlb('/models/interior/car_interior.glb').catch(() => {});
spawnExaminer().catch((err) => console.warn('[ltest] examiner', err));
requestAnimationFrame(animate);

loadModels((t) => getModel(t), (done, total) => {
  loadNote.textContent = `Loading 3D Pakistani car models (${done}/${total})...`;
}).then(async () => {
  spawnWaitingCars();
  await spawnCar();
  loadNote.textContent = 'Real 3D models ready! Choose your car and start the test.';
  btnStart.disabled = false;
  btnStart.textContent = 'Start Test';
});
