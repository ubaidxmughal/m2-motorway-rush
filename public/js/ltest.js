import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { loadModels, loadHd } from './models.js';
import { makeVehicle, paintVehicle, getModel } from './vehicles.js';
import { rollWheels } from './wheels.js';
import { loadPeople, createOfficer, createPerson } from './people.js';
import { vegetation } from './trees.js';
import { Sound } from './audio.js';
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
const hudTestName = document.getElementById('hud-test-name');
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
const howtoClose = document.getElementById('howto-close');
const how1 = document.getElementById('how-1');
const how2 = document.getElementById('how-2');
// "How to pass" stays hidden once the player closes it (remembered across tests and reloads)
const HOWTO_DISMISSED_KEY = 'ltest-howto-dismissed';
const howtoDismissed = () => localStorage.getItem(HOWTO_DISMISSED_KEY) === '1';
if (howtoClose) howtoClose.addEventListener('click', () => {
  howto.classList.add('hidden');
  localStorage.setItem(HOWTO_DISMISSED_KEY, '1');
});

// ---- Car specs ----
const CAR_META = {
  mehran:      { name: 'Suzuki Mehran',       wheelbase: 2.34, maxSteer: 0.66, accel: 4.8, maxSpeed: 10.5 },
  alto:        { name: 'Suzuki Alto',         wheelbase: 2.46, maxSteer: 0.68, accel: 5.0, maxSpeed: 11.0 },
  cultus:      { name: 'Suzuki Cultus',       wheelbase: 2.43, maxSteer: 0.64, accel: 5.2, maxSpeed: 11.5 },
  bolan:       { name: 'Suzuki Bolan',        wheelbase: 1.84, maxSteer: 0.70, accel: 4.4, maxSpeed: 10.0 },
  acty:        { name: 'Honda Acty',          wheelbase: 1.90, maxSteer: 0.70, accel: 4.5, maxSpeed: 10.0 },
  city:        { name: 'Honda City',          wheelbase: 2.60, maxSteer: 0.61, accel: 5.4, maxSpeed: 12.0 },
  corolla:     { name: 'Toyota Corolla',      wheelbase: 2.70, maxSteer: 0.60, accel: 5.5, maxSpeed: 12.0 },
  civic:       { name: 'Honda Civic',         wheelbase: 2.73, maxSteer: 0.58, accel: 5.8, maxSpeed: 12.5 },
  elantra:     { name: 'Hyundai Elantra N',   wheelbase: 2.72, maxSteer: 0.59, accel: 6.2, maxSpeed: 13.0 },
  golf_gti:    { name: 'VW Golf GTI',         wheelbase: 2.63, maxSteer: 0.62, accel: 6.0, maxSpeed: 13.0 },
  supra:       { name: 'Toyota Supra',        wheelbase: 2.47, maxSteer: 0.60, accel: 6.5, maxSpeed: 13.5 },
  mclaren:     { name: 'McLaren P1',          wheelbase: 2.67, maxSteer: 0.58, accel: 7.0, maxSpeed: 14.0 },
  fortuner:    { name: 'Toyota Fortuner',     wheelbase: 2.75, maxSteer: 0.57, accel: 5.4, maxSpeed: 11.5 },
  landcruiser: { name: 'Toyota Land Cruiser', wheelbase: 2.85, maxSteer: 0.56, accel: 5.6, maxSpeed: 12.0 },
  tractor:     { name: 'Massey Tractor',      wheelbase: 2.15, maxSteer: 0.58, accel: 3.4, maxSpeed: 8.5 },
};

const DIFFS = {
  standard: { width: 4.2, armWidth: 4.0, coneStep: 2.6, time: 120, hesitate: 10, speed: 0, boxPad: 1.35, label: 'Practice lane' },
  official: { width: 3.35, armWidth: 3.05, coneStep: 2.4, time: 120, hesitate: 8, speed: 0, boxPad: 0.9, label: 'Traffic Police lane' },
  // Exact Lahore CTO / DLIMS Punjab L-shape: 10 ft (3.05m) entry arm, 9 ft (2.74m) reverse arm, ~65 ft (19.8m) arms, 5s stop limit.
  real: { width: 3.05, armWidth: 2.74, coneStep: 2.2, time: 90, hesitate: 5, speed: 0, boxPad: 0.55, label: 'Lahore Official Exam' },
};
const diffNow = () => DIFFS[selectedDiff] || DIFFS.standard;

const CAM_MODES = [
  { id: 'cabin', label: 'IN CAR' },
  { id: 'chase', label: 'CHASE CAM' },
  { id: 'hood',  label: 'BONNET' },
  { id: 'top',   label: 'TOP-DOWN' },
];

// ---- Test Definitions ----
const TEST_ORDER = ['theory', 'lshape', 'parallel', 'bay', 'slalom', 'threepoint'];
const TESTS = {
  theory:     { name: 'Theory & Sign Test', short: 'Theory',       stages: 1, allowAdjust: true,  examinerPos: [6.2, 2.5] },
  lshape:     { name: 'L-Shape Reverse',    short: 'L-Shape',       stages: 2, allowAdjust: false, examinerPos: [6.2, 2.5] },
  parallel:   { name: 'Parallel Parking',   short: 'Parallel Park', stages: 2, allowAdjust: true,  examinerPos: [-5.2, 0] },
  bay:        { name: 'Reverse Bay Park',   short: 'Reverse Bay',   stages: 2, allowAdjust: true,  examinerPos: [-8.2, 0] },
  slalom:     { name: 'S-Curve Slalom',     short: 'S-Curve',       stages: 1, allowAdjust: false, examinerPos: [-7.5, 0] },
  threepoint: { name: '3-Point Turn',       short: '3-Point Turn',  stages: 2, allowAdjust: true,  examinerPos: [-6.8, 0] },
};

// ---- Pakistan DLIMS Theory & Road Sign Question Bank ----
const SIGN_SVGS = {
  stop: `<svg viewBox="0 0 100 100"><polygon points="30,6 70,6 94,30 94,70 70,94 30,94 6,70 6,30" fill="#dc2626" stroke="#fff" stroke-width="5"/><text x="50" y="59" text-anchor="middle" fill="#fff" font-size="26" font-weight="900" font-family="sans-serif">STOP</text></svg>`,
  giveway: `<svg viewBox="0 0 100 100"><polygon points="50,92 8,14 92,14" fill="#fff" stroke="#dc2626" stroke-width="10" stroke-linejoin="round"/></svg>`,
  nouturn: `<svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="44" fill="#fff" stroke="#dc2626" stroke-width="10"/><path d="M64,72 V42 A14,14 0 0 0 36,42 V60" fill="none" stroke="#111" stroke-width="8" stroke-linecap="round"/><polygon points="26,54 46,54 36,70" fill="#111"/><line x1="20" y1="20" x2="80" y2="80" stroke="#dc2626" stroke-width="9"/></svg>`,
  speed120: `<svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="44" fill="#fff" stroke="#dc2626" stroke-width="10"/><text x="50" y="61" text-anchor="middle" fill="#111" font-size="33" font-weight="900" font-family="sans-serif">120</text></svg>`,
  nopark: `<svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="44" fill="#1d4ed8" stroke="#dc2626" stroke-width="10"/><line x1="20" y1="20" x2="80" y2="80" stroke="#dc2626" stroke-width="10"/></svg>`,
  noentry: `<svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="44" fill="#dc2626" stroke="#fff" stroke-width="4"/><rect x="18" y="41" width="64" height="18" rx="3" fill="#fff"/></svg>`,
  roundabout: `<svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="44" fill="#1d4ed8" stroke="#fff" stroke-width="4"/><circle cx="50" cy="50" r="22" fill="none" stroke="#fff" stroke-width="7" stroke-dasharray="36 10"/><polygon points="48,20 58,28 46,34" fill="#fff"/></svg>`,
  pedestrian: `<svg viewBox="0 0 100 100"><polygon points="50,8 93,86 7,86" fill="#fff" stroke="#dc2626" stroke-width="9" stroke-linejoin="round"/><circle cx="50" cy="37" r="6" fill="#111"/><path d="M50,45 L50,62 M50,50 L40,58 M50,50 L60,57 M50,62 L42,76 M50,62 L58,76" stroke="#111" stroke-width="5" stroke-linecap="round"/></svg>`,
};

const THEORY_BANK = [
  { sign: 'stop', q: 'What does this octagonal red road sign mean?', opts: ['Slow down and honk', 'Come to a complete stop before the line', 'No entry for heavy vehicles', 'Parking allowed for 5 minutes'], ans: 1, exp: 'A STOP sign requires you to bring your vehicle to a complete halt before the stop line and give way.' },
  { sign: 'giveway', q: 'What must you do when you see this inverted triangle sign?', opts: ['Speed up to merge first', 'Give way to traffic on the major road', 'Stop and turn off engine', 'Turn left only'], ans: 1, exp: 'The inverted triangle is the Give Way (Yield) sign — let priority traffic pass before entering.' },
  { sign: 'nouturn', q: 'What does this traffic sign prohibit?', opts: ['No overtaking', 'No left turn', 'No U-turn', 'Two-way traffic'], ans: 2, exp: 'This regulatory sign strictly prohibits making a U-turn at this location.' },
  { sign: 'speed120', q: 'On Pakistan Motorways (like M-2), what is this sign indicating for cars?', opts: ['Minimum speed 120 km/h', 'Maximum speed limit 120 km/h', 'Distance to next toll plaza', 'Highway route number 120'], ans: 1, exp: 'A red-bordered circular sign with a number sets the maximum legal speed limit (120 km/h for cars on M-2).' },
  { sign: 'nopark', q: 'What does this blue-and-red circular sign mean?', opts: ['No Parking', 'No Stopping at any time', 'Roundabout ahead', 'One-way street'], ans: 0, exp: 'A single red diagonal bar across a blue circle means No Parking.' },
  { sign: 'noentry', q: 'What does a red circle with a white horizontal bar mean?', opts: ['Toll plaza ahead', 'No Entry for all vehicles', 'Road closed for repairs only', 'End of speed limit'], ans: 1, exp: 'This is the universal No Entry sign — do not drive past it.' },
  { sign: 'roundabout', q: 'Approaching this blue circular sign in Pakistan, who has priority?', opts: ['Traffic already inside the roundabout (from your right)', 'Vehicles entering from the left', 'The fastest vehicle', 'Heavy trucks only'], ans: 0, exp: 'In Pakistan (left-hand traffic), give way to traffic already circulating in the roundabout approaching from your right.' },
  { sign: 'pedestrian', q: 'What does this red triangular warning sign indicate?', opts: ['School bus stop', 'Pedestrian crossing ahead — slow down', 'No walking allowed', 'Jogging track'], ans: 1, exp: 'Red triangular signs warn of hazards ahead; here, watch for pedestrians crossing.' },
  { q: 'In Pakistan, which side of the road must you normally drive on?', opts: ['Right side', 'Left side', 'Center lane always', 'Whichever lane is empty'], ans: 1, exp: 'Pakistan follows left-hand traffic — always keep to the left except when overtaking.' },
  { q: 'Which side should you normally overtake another vehicle from in Pakistan?', opts: ['From the left', 'From the right', 'From the hard shoulder', 'Either side'], ans: 1, exp: 'Always overtake from the right-hand side after checking mirrors and blind spots.' },
  { q: 'When is it legal to drive on the Motorway hard shoulder (emergency lane)?', opts: ['To beat traffic jams', 'To overtake slow trucks', 'Only in a genuine breakdown or emergency', 'Whenever driving under 60 km/h'], ans: 2, exp: 'The hard shoulder is strictly reserved for emergencies and emergency vehicles.' },
  { q: 'What does a flashing amber (yellow) traffic light mean?', opts: ['Race through before red', 'Proceed with caution and give way if needed', 'Stop permanently', 'Turn right only'], ans: 1, exp: 'A flashing amber light means slow down, check carefully, and proceed with caution.' },
  { q: 'Before changing lanes or turning, what is the correct mirror-signal routine?', opts: ['Turn first, then signal', 'Honk twice and swerve', 'Check mirrors, signal early, check blind spot, then maneuver', 'Flash headlights continuously'], ans: 2, exp: 'Mirrors → Signal → Blind spot → Maneuver keeps everyone safe.' },
  { q: 'When driving in heavy fog on the M-2 Motorway, what should you do?', opts: ['Use high-beam headlights', 'Use low-beam / fog lights, slow down, and keep extra distance', 'Drive closely behind a truck', 'Turn off all lights'], ans: 1, exp: 'High beams reflect off fog and blind you; use low beams/fog lights and increase following distance.' },
  { q: 'Who is legally required to wear a seatbelt in a moving car?', opts: ['Only the driver on motorways', 'Driver and front passenger at all times', 'Only learner drivers', 'Only in rainy weather'], ans: 1, exp: 'Driver and front-seat passengers must wear seatbelts at all times for safety and by law.' },
];

const THEORY_PASS_SCORE = 8;
let theoryQs = [];
let theoryIdx = 0;
let theoryScore = 0;
let theoryAnswered = false;

const STORAGE_PASSED = 'dlims-passed-tests';
const STORAGE_NAME = 'dlims-driver-name';
const STORAGE_LICNO = 'dlims-license-no';

function loadPassedTests() {
  try { return new Set(JSON.parse(localStorage.getItem(STORAGE_PASSED) || '[]')); }
  catch { return new Set(); }
}
const passedTests = loadPassedTests();
function savePassedTest(id) {
  passedTests.add(id);
  try { localStorage.setItem(STORAGE_PASSED, JSON.stringify([...passedTests])); } catch {}
  syncTestBadges();
}
function getLicenseNo() {
  let no = localStorage.getItem(STORAGE_LICNO);
  if (!no) {
    no = 'PK-DL-' + String(Math.floor(100000 + Math.random() * 900000));
    try { localStorage.setItem(STORAGE_LICNO, no); } catch {}
  }
  return no;
}
function getDriverName() {
  const inp = document.getElementById('driver-name-input');
  const val = (inp?.value || localStorage.getItem(STORAGE_NAME) || '').trim();
  return val || 'PAKISTAN DRIVER';
}

// ---- State ----
let selectedMode = 'exam'; // 'exam' | 'lshape' | 'parallel' | 'bay' | 'slalom' | 'threepoint'
let activeTest = 'lshape';
let examIdx = 0;
let examTotalTime = 0;
let examTotalCones = 0;
let selectedCar = 'mehran';
let selectedColor = '#f3f5f7';
let selectedDiff = 'real';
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

let trackW = DIFFS.real.width;
let cones = [];
let trackGroup = null;
let flagMesh = null;

// ---- Audio (Real recorded car engine & road sound from audio.js + UI chimes) ----
const sound = new Sound();
let actx = null, revBeepTimer = 0;
function initAudio() {
  sound.init();
  if (actx) { if (actx.state === 'suspended') actx.resume(); return; }
  try {
    actx = new (window.AudioContext || window.webkitAudioContext)();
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
scene.background = new THREE.Color(0xc4d3de);
scene.fog = new THREE.Fog(0xc4d3de, 120, 700);

// Real photographic daylight sky & clouds dome (reuses assets/sky/day.jpg from M-2 world)
{
  const skyTex = new THREE.TextureLoader().load('/assets/sky/day.jpg');
  skyTex.colorSpace = THREE.SRGBColorSpace;
  skyTex.wrapS = THREE.RepeatWrapping;
  const skyGeo = new THREE.SphereGeometry(850, 32, 16, 0, Math.PI * 2, 0, Math.PI * 0.54);
  const skyMat = new THREE.MeshBasicMaterial({ map: skyTex, side: THREE.BackSide, fog: false, depthWrite: false });
  const skyDome = new THREE.Mesh(skyGeo, skyMat);
  skyDome.renderOrder = -10;
  scene.add(skyDome);
}

const camera = new THREE.PerspectiveCamera(72, window.innerWidth / window.innerHeight, 0.05, 900);
camera.position.set(0, 1.2, 8);
camera.layers.enable(1);
camera.layers.enable(2);

// Side mirrors: like a real wing mirror, the inner edge shows your own car's flank, the rest the lane behind.
const camLeftMirror = new THREE.PerspectiveCamera(30, 210 / 132, 0.05, 160);
const camRightMirror = new THREE.PerspectiveCamera(30, 210 / 132, 0.05, 160);
const camRearMirror = new THREE.PerspectiveCamera(50, 268 / 82, 0.12, 180);
for (const c of [camLeftMirror, camRightMirror, camRearMirror]) c.layers.enable(2);

// IN CAR view: the same three feeds are drawn onto the real 3D mirror glass instead of the HUD frames.
// Half-float keeps the bright sky from clipping before the main pass tone-maps it.
const mirrorTargets = {
  left: new THREE.WebGLRenderTarget(512, 320, { type: THREE.HalfFloatType, samples: 4 }),
  right: new THREE.WebGLRenderTarget(512, 320, { type: THREE.HalfFloatType, samples: 4 }),
  rear: new THREE.WebGLRenderTarget(1024, 288, { type: THREE.HalfFloatType, samples: 4 }),
};
const mirrorGlassMat = (rt) => new THREE.MeshBasicMaterial({ map: rt.texture, fog: false, side: THREE.DoubleSide });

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
  g.font = '900 46px sans-serif';
  g.textAlign = 'center';
  g.fillText('CTO LAHORE · KHIDMAT MARKAZ', 512, 86);
  g.fillStyle = '#ffd766';
  g.font = '700 38px sans-serif';
  g.fillText('DRIVING LICENSE TEST · DLIMS PUNJAB', 512, 146);
  g.fillStyle = '#d1fae5';
  g.font = '600 30px sans-serif';
  g.fillText('ٹریفک پولیس لاہور  ·  ایل شیپ ٹریک', 512, 204);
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
  // Placed on the right side of the yard facing the track, well clear of the left-turning L-shape arm
  b.position.set(16.4, 0, -0.5);
  b.rotation.y = Math.PI;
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

// Perimeter edges of the yard: [centre x, centre z, runs along, length (m)]
const YARD_EDGES = [
  [5, -23, 'x', 54],
  [5, 23, 'x', 54],
  [-22, 0, 'z', 46],
  [32, 0, 'z', 46],
];
const WALL_HEIGHT = 1.8;

// Plastered boundary wall like a real government yard: cream panels, pillars every few metres,
// a concrete coping strip on top and a grey skirt at the base.
function makePlasterTex(base = '#e8e2d2') {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 900; i++) {
    const v = Math.random();
    ctx.fillStyle = v > 0.5 ? 'rgba(255,255,255,0.05)' : 'rgba(80,70,55,0.06)';
    ctx.fillRect(Math.random() * 128, Math.random() * 128, 1.5, 1.5);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

function buildYardWalls() {
  const plaster = new THREE.MeshStandardMaterial({ map: makePlasterTex(), roughness: 0.92 });
  const pillarMat = new THREE.MeshStandardMaterial({ map: makePlasterTex('#ded6c2'), roughness: 0.9 });
  const copingMat = new THREE.MeshStandardMaterial({ color: 0xcfc9ba, roughness: 0.8 });
  const skirtMat = new THREE.MeshStandardMaterial({ color: 0x9b9486, roughness: 0.95 });

  const panelGeo = new THREE.BoxGeometry(1, WALL_HEIGHT, 0.28);
  const pillarGeo = new THREE.BoxGeometry(0.46, WALL_HEIGHT + 0.28, 0.46);
  const capGeo = new THREE.BoxGeometry(0.58, 0.1, 0.58);
  const copingGeo = new THREE.BoxGeometry(1, 0.09, 0.4);
  const skirtGeo = new THREE.BoxGeometry(1, 0.22, 0.36);

  for (const [x, z, along, len] of YARD_EDGES) {
    const group = new THREE.Group();
    group.position.set(x, 0, z);
    group.rotation.y = along === 'x' ? 0 : Math.PI / 2;

    // Panel, coping and skirt run the whole edge
    const panelMat = plaster.clone();
    panelMat.map = plaster.map.clone();
    panelMat.map.repeat.set(len / 2.4, 1);
    const panel = new THREE.Mesh(panelGeo, panelMat);
    panel.scale.x = len;
    panel.position.y = WALL_HEIGHT / 2;
    const coping = new THREE.Mesh(copingGeo, copingMat);
    coping.scale.x = len;
    coping.position.y = WALL_HEIGHT + 0.045;
    const skirt = new THREE.Mesh(skirtGeo, skirtMat);
    skirt.scale.x = len;
    skirt.position.y = 0.11;
    for (const m of [panel, coping, skirt]) {
      m.castShadow = m.receiveShadow = true;
      group.add(m);
    }

    // Pillars with small caps every ~4.5 m
    const n = Math.max(2, Math.round(len / 4.5));
    for (let i = 0; i <= n; i++) {
      const t = -len / 2 + (len / n) * i;
      const pillar = new THREE.Mesh(pillarGeo, pillarMat);
      pillar.position.set(t, (WALL_HEIGHT + 0.28) / 2, 0);
      const cap = new THREE.Mesh(capGeo, copingMat);
      cap.position.set(t, WALL_HEIGHT + 0.33, 0);
      pillar.castShadow = pillar.receiveShadow = true;
      cap.castShadow = true;
      group.add(pillar, cap);
    }

    scene.add(group);
  }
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

  // Yard perimeter walls: real wall model (buildYardWalls), with plain boxes as a fallback if it fails to load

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

  // Real Pakistani trees around perimeter (reuses instanced species from trees.js)
  const veg = vegetation({ scene, renderer }, { owned: [] });
  const treeSpecs = [
    ['shisham', -18, -19, 1.05], ['neem', -8, -20, 1.0], ['euc', 5, -20, 1.05],
    ['shisham', 18, -20, 1.1], ['poplar', 29, -15, 1.0], ['neem', 30, 3, 1.05],
    ['kikar', 29, 18, 1.0], ['shisham', -19, 16, 1.05], ['euc', -7, 19, 1.0],
    ['neem', 14, 19, 1.05], ['euc', -25, -8, 1.1], ['shisham', 36, -6, 1.15],
  ];
  for (const [kind, tx, tz, sc] of treeSpecs) {
    veg.tree(kind, tx, tz, sc);
  }

}

// Real mountains: the M-2 world's DEM grid (assets/road/m2_terrain.bin, the same data terrain.js uses for the Margalla
// Hills at the Islamabad end). Window km 352-364 (about 1 km of relief per 1 km of road), +-8 km lateral, laid out as a
// backdrop beyond the test yard. Scale 1:20000 horizontally, 1.6x vertical exaggeration.
async function buildDemMountains() {
  const buf = await fetch('/assets/road/m2_terrain.bin').then((r) => {
    if (!r.ok) throw new Error(`terrain HTTP ${r.status}`);
    return r.arrayBuffer();
  });
  const dv = new DataView(buf);
  if (String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3)) !== 'M2TR') throw new Error('bad terrain file');
  const hl = dv.getUint32(4, true);
  const H = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, hl)));
  const { cols, elevQ, s0Km, stepKm } = H;
  const off = 8 + hl;
  const elev = (i, j) => dv.getInt16(off + (i * cols + j) * 2, true) * elevQ;

  const KM0 = 352, KM1 = 364, LAT = 8000;
  const i0 = Math.round((KM0 - s0Km) / stepKm), i1 = Math.round((KM1 - s0Km) / stepKm);
  const js = [];
  for (let j = 0; j < cols; j++) if (Math.abs(H.dM[j]) <= LAT) js.push(j);
  const NR = i1 - i0 + 1, NC = js.length;

  let base = Infinity;
  for (let i = i0; i <= i1; i++) for (const j of js) base = Math.min(base, elev(i, j));

  const SXZ = 0.05, VS = 0.16, Z0 = -190, Y0 = -6;
  const pos = new Float32Array(NR * NC * 3);
  const col = new Float32Array(NR * NC * 3);
  const cLow = new THREE.Color(0x4a6a3a); // forested foothill green
  const cMid = new THREE.Color(0x2c4a2c); // dense Margalla scrub forest
  const cHigh = new THREE.Color(0x6f7b7e); // grey rock on the crests
  const tmp = new THREE.Color();
  for (let r = 0; r < NR; r++) {
    const i = i0 + r;
    const z = Z0 - (s0Km + i * stepKm - KM0) * 1000 * SXZ;
    for (let c = 0; c < NC; c++) {
      const j = js[c];
      const e = elev(i, j) - base;
      const k = (r * NC + c) * 3;
      pos[k] = H.dM[j] * SXZ;
      pos[k + 1] = e * VS + Y0;
      pos[k + 2] = z;
      const t = Math.min(1, Math.max(0, e / 900));
      if (t < 0.5) tmp.copy(cLow).lerp(cMid, t * 2);
      else tmp.copy(cMid).lerp(cHigh, (t - 0.5) * 2);
      col[k] = tmp.r; col[k + 1] = tmp.g; col[k + 2] = tmp.b;
    }
  }
  const idx = [];
  for (let r = 0; r < NR - 1; r++) {
    for (let c = 0; c < NC - 1; c++) {
      const a = r * NC + c, b = a + 1, d = a + NC, e = d + 1;
      idx.push(a, d, b, b, d, e);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0, side: THREE.DoubleSide });
  scene.add(new THREE.Mesh(geo, mat));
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
    new THREE.BoxGeometry(0.38, 0.045, 0.38),
    new THREE.MeshStandardMaterial({ color: 0x1e2022, roughness: 0.8 })
  );
  base.position.y = 0.0225;
  const cone = new THREE.Mesh(
    new THREE.ConeGeometry(0.16, 0.88, 14),
    new THREE.MeshStandardMaterial({ color: 0xf97316, roughness: 0.45 })
  );
  cone.position.y = 0.48;
  cone.castShadow = true;
  const stripe = new THREE.Mesh(
    new THREE.CylinderGeometry(0.075, 0.105, 0.14, 12),
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.35 })
  );
  stripe.position.y = 0.56;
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
    coneTemplate = fitProp(cone.scene, { h: 0.60 });
    coneRadius = THREE.MathUtils.clamp(coneTemplate.userData.radius || 0.18, 0.14, 0.22);
  }
  if (bar) barrierTemplate = fitProp(bar.scene, { len: 2.45, alongX: true });
  if (!running) buildTrack();
}

// Painted road arrow on the ground. 'straight' = forward arrow; 'turn' = forward then a turn arrow at the corner.
// side: -1 = turn left (-X), +1 = turn right (+X). Shape +Y maps to world -Z (forward).
function layArrow(parent, kind, x, z, color, side = 1) {
  const shape = new THREE.Shape();
  const h = 0.13;
  if (kind === 'straight') {
    shape.moveTo(-h, 0);
    shape.lineTo(-h, 1.2);
    shape.lineTo(-0.45, 1.2);
    shape.lineTo(0, 1.75);
    shape.lineTo(0.45, 1.2);
    shape.lineTo(h, 1.2);
    shape.lineTo(h, 0);
  } else {
    // forward, then turn toward `side` at the corner
    const X = (v) => v * side;
    shape.moveTo(X(-h), 0);
    shape.lineTo(X(-h), 1 + h);
    shape.lineTo(X(1.1), 1 + h);
    shape.lineTo(X(1.1), 1.4);
    shape.lineTo(X(1.6), 1.0);
    shape.lineTo(X(1.1), 0.6);
    shape.lineTo(X(1.1), 1 - h);
    shape.lineTo(X(h), 1 - h);
    shape.lineTo(X(h), 0);
  }
  shape.closePath();
  const m = new THREE.Mesh(
    new THREE.ShapeGeometry(shape),
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.8, depthWrite: false, side: THREE.DoubleSide })
  );
  m.rotation.x = -Math.PI / 2;
  m.position.set(x, 0.02, z);
  parent.add(m);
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

function slalomCenterX(z) {
  if (z >= 9 || z <= -9) return 0;
  const s = (z + 9) / 18;
  return 3.3 * Math.sin(s * Math.PI * 2) * Math.sin(s * Math.PI);
}

// L-Shape corner direction as the driver faces forward: -1 = turn LEFT, +1 = turn RIGHT.
const L_TURN_SIDE = -1;

// Stop boxes & test geometry. Practice leaves room. The real exam box is only a little longer than the car.
function zones() {
  const hw = trackW / 2;
  const pad = diffNow().boxPad;
  const half = car.l * 0.5 + pad;
  const margin = 0.12;

  if (activeTest === 'parallel') {
    const laneW = Math.max(trackW, 3.6);
    const laneL = -laneW / 2;
    const laneR = laneW / 2;
    const bayW = car.w + (selectedDiff === 'real' ? 0.95 : selectedDiff === 'official' ? 1.25 : 1.55);
    const bayL = car.l + (selectedDiff === 'real' ? 1.65 : selectedDiff === 'official' ? 2.15 : 2.75);
    return {
      laneL, laneR, bayW, bayL, zStart: 11.2, zTop: -11.2,
      startX1: laneL + margin, startX2: laneR - margin,
      startZ1: 7.4 - half, startZ2: Math.min(11.0, 7.4 + half),
      pullX1: laneL + margin, pullX2: laneR - margin,
      pullZ1: Math.max(-10.8, -7.2 - half), pullZ2: -bayL / 2 - 0.5,
      bayX1: laneR + 0.05, bayX2: laneR + bayW - 0.08,
      bayZ1: -bayL / 2 + 0.08, bayZ2: bayL / 2 - 0.08,
    };
  }

  if (activeTest === 'bay') {
    const laneW = selectedDiff === 'real' ? 5.2 : selectedDiff === 'official' ? 5.8 : 6.4;
    const laneL = -laneW;
    const laneR = 0;
    const bayW = car.w + (selectedDiff === 'real' ? 1.05 : selectedDiff === 'official' ? 1.35 : 1.7);
    const bayL = car.l + (selectedDiff === 'real' ? 1.15 : selectedDiff === 'official' ? 1.55 : 2.0);
    return {
      laneL, laneR, bayW, bayL, zStart: 11.2, zTop: -11.2,
      startX1: laneL + 0.4, startX2: laneR - 0.4,
      startZ1: 7.4 - half, startZ2: Math.min(11.0, 7.4 + half),
      pullX1: laneL + 0.3, pullX2: laneR - 0.3,
      pullZ1: Math.max(-10.8, -7.4 - half), pullZ2: -bayW / 2 - 0.9,
      bayX1: laneR + 0.05, bayX2: laneR + bayL - 0.08,
      bayZ1: -bayW / 2 + 0.08, bayZ2: bayW / 2 - 0.08,
    };
  }

  if (activeTest === 'slalom') {
    const sw = (trackW + 0.6) / 2;
    return {
      sw, zStart: 13.0, zTop: -13.0,
      startX1: -sw + margin, startX2: sw - margin,
      startZ1: 9.0, startZ2: 12.8,
      endX1: -sw + margin, endX2: sw - margin,
      endZ1: -12.8, endZ2: -8.6,
    };
  }

  if (activeTest === 'threepoint') {
    const roadW = selectedDiff === 'real' ? 7.2 : selectedDiff === 'official' ? 8.0 : 9.0;
    const rhw = roadW / 2;
    return {
      rhw, zStart: 11.5, zTop: -10.5,
      turnX1: -rhw + margin, turnX2: rhw - margin,
      turnZ1: -5.0, turnZ2: 3.5,
      endX1: -rhw + margin, endX2: rhw - margin,
      endZ1: 5.2, endZ2: 11.2,
    };
  }

  // Default: Exact Lahore CTO / DLIMS Punjab L-Shape (10ft entry arm, 9ft reverse arm, ~65ft / 19.8m arms)
  const armW = diffNow().armWidth || trackW;
  const zTop = -11.0;
  const zInner = zTop + armW;
  const armLen = 18.5;
  const xEnd = L_TURN_SIDE * armLen; // arm runs toward the turn side
  const endA = L_TURN_SIDE * Math.max(10.5, armLen - 3.3 - half);
  const endB = L_TURN_SIDE * Math.min(armLen - 0.2, armLen - 3.3 + half);
  return {
    hw, armW, zTop, zInner, xEnd,
    startX1: -hw + margin, startX2: hw - margin,
    startZ1: Math.max(zInner + 0.4, 7.4 - half),
    startZ2: Math.min(10.75, 7.4 + half),
    endX1: Math.min(endA, endB),
    endX2: Math.max(endA, endB),
    endZ1: zTop + margin,
    endZ2: zInner - margin,
  };
}

function buildTrack() {
  if (trackGroup) scene.remove(trackGroup);
  trackGroup = new THREE.Group();
  cones = [];

  trackW = diffNow().width;
  const step = diffNow().coneStep;
  const box = zones();

  const addConeRow = (x1, z1, x2, z2, s = step) => {
    const dist = Math.hypot(x2 - x1, z2 - z1);
    const n = Math.max(2, Math.round(dist / s));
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

  if (activeTest === 'parallel') {
    const { laneL, laneR, bayW, bayL, zStart, zTop } = box;
    addZone(trackGroup, box.pullX1, box.pullZ1, box.pullX2, box.pullZ2, 0x3b82f6);
    addZone(trackGroup, box.bayX1, box.bayZ1, box.bayX2, box.bayZ2, 0x22c55e);

    addLine(trackGroup, laneL, zStart, laneL, zTop);
    addLine(trackGroup, laneL, zTop, laneR, zTop);
    addLine(trackGroup, laneR, zTop, laneR, -bayL / 2);
    addLine(trackGroup, laneR, -bayL / 2, laneR + bayW, -bayL / 2);
    addLine(trackGroup, laneR + bayW, -bayL / 2, laneR + bayW, bayL / 2);
    addLine(trackGroup, laneR + bayW, bayL / 2, laneR, bayL / 2);
    addLine(trackGroup, laneR, bayL / 2, laneR, zStart);
    addLine(trackGroup, laneL, zStart, laneR, zStart, 0xeeeeea, 0.14);

    layLabel('START', (laneL + laneR) / 2, zStart + 1.1, 0, '#eeeeea');
    layLabel('PULL UP', (laneL + laneR) / 2, (box.pullZ1 + box.pullZ2) / 2, 0, '#93c5fd');
    layLabel('PARK', laneR + bayW / 2, 0, 0, '#86efac');

    addConeRow(laneL, zStart, laneL, zTop, step);
    addConeRow(laneL, zTop, laneR, zTop, Math.min(step, 1.25));
    addConeRow(laneR, zTop, laneR, -bayL / 2, step);
    addConeRow(laneR, -bayL / 2, laneR + bayW, -bayL / 2, Math.min(step, 1.1));
    addConeRow(laneR + bayW, -bayL / 2, laneR + bayW, bayL / 2, Math.min(step, 1.25));
    addConeRow(laneR + bayW, bayL / 2, laneR, bayL / 2, Math.min(step, 1.1));
    addConeRow(laneR, bayL / 2, laneR, zStart, step);
    placeBarriers(laneR + bayW + 1.6, -bayL / 2 - 2, laneR + bayW + 1.6, bayL / 2 + 2);
  } else if (activeTest === 'bay') {
    const { laneL, laneR, bayW, bayL, zStart, zTop } = box;
    addZone(trackGroup, box.pullX1, box.pullZ1, box.pullX2, box.pullZ2, 0x3b82f6);
    addZone(trackGroup, box.bayX1, box.bayZ1, box.bayX2, box.bayZ2, 0x22c55e);

    addLine(trackGroup, laneL, zStart, laneL, zTop);
    addLine(trackGroup, laneL, zTop, laneR, zTop);
    addLine(trackGroup, laneR, zTop, laneR, -bayW / 2);
    addLine(trackGroup, laneR, -bayW / 2, laneR + bayL, -bayW / 2);
    addLine(trackGroup, laneR + bayL, -bayW / 2, laneR + bayL, bayW / 2);
    addLine(trackGroup, laneR + bayL, bayW / 2, laneR, bayW / 2);
    addLine(trackGroup, laneR, bayW / 2, laneR, zStart);
    addLine(trackGroup, laneL, zStart, laneR, zStart, 0xeeeeea, 0.14);

    layLabel('START', (laneL + laneR) / 2, zStart + 1.1, 0, '#eeeeea');
    layLabel('SETUP', (laneL + laneR) / 2, (box.pullZ1 + box.pullZ2) / 2, 0, '#93c5fd');
    layLabel('BAY', laneR + bayL / 2, 0, -Math.PI / 2, '#86efac');

    addConeRow(laneL, zStart, laneL, zTop, step);
    addConeRow(laneL, zTop, laneR, zTop, step);
    addConeRow(laneR, zTop, laneR, -bayW / 2, step);
    addConeRow(laneR, -bayW / 2, laneR + bayL, -bayW / 2, Math.min(step, 1.2));
    addConeRow(laneR + bayL, -bayW / 2, laneR + bayL, bayW / 2, Math.min(step, 1.1));
    addConeRow(laneR + bayL, bayW / 2, laneR, bayW / 2, Math.min(step, 1.2));
    addConeRow(laneR, bayW / 2, laneR, zStart, step);
    placeBarriers(laneR + bayL + 1.7, -bayW / 2 - 1.5, laneR + bayL + 1.7, bayW / 2 + 1.5);
  } else if (activeTest === 'slalom') {
    const { sw, zStart, zTop } = box;
    addZone(trackGroup, box.startX1, box.startZ1, box.startX2, box.startZ2, 0x22c55e);
    addZone(trackGroup, box.endX1, box.endZ1, box.endX2, box.endZ2, 0x3b82f6);
    addLine(trackGroup, -sw, zStart, sw, zStart, 0xeeeeea, 0.14);
    addLine(trackGroup, -sw, zTop, sw, zTop);
    layLabel('START', 0, zStart + 1.1, 0, '#eeeeea');
    layLabel('FINISH', 0, (box.endZ1 + box.endZ2) / 2, 0, '#93c5fd');

    const segs = 36;
    let prevL = null, prevR = null;
    for (let i = 0; i <= segs; i++) {
      const z = zStart + (zTop - zStart) * (i / segs);
      const cx = slalomCenterX(z);
      const lx = cx - sw, rx = cx + sw;
      if (prevL) {
        addLine(trackGroup, prevL[0], prevL[1], lx, z);
        addLine(trackGroup, prevR[0], prevR[1], rx, z);
      }
      prevL = [lx, z];
      prevR = [rx, z];
    }
    const coneStepZ = Math.min(step, 1.55);
    const nCones = Math.round((zStart - zTop) / coneStepZ);
    for (let i = 0; i <= nCones; i++) {
      const z = zStart + (zTop - zStart) * (i / nCones);
      const cx = slalomCenterX(z);
      for (const x of [cx - sw, cx + sw]) {
        const mesh = makeConeMesh();
        mesh.position.set(x, 0, z);
        trackGroup.add(mesh);
        cones.push({ x, z, ox: x, oz: z, r: coneRadius, mesh, hit: false, vx: 0, vz: 0, tilt: 0, rotAxis: new THREE.Vector3(1, 0, 0) });
      }
    }
    addConeRow(-sw, zTop, sw, zTop, Math.min(step, 1.25));
  } else if (activeTest === 'threepoint') {
    const { rhw, zStart, zTop } = box;
    addZone(trackGroup, box.turnX1, box.turnZ1, box.turnX2, box.turnZ2, 0x3b82f6);
    addZone(trackGroup, box.endX1, box.endZ1, box.endX2, box.endZ2, 0x22c55e);

    addLine(trackGroup, -rhw, zStart, -rhw, zTop);
    addLine(trackGroup, rhw, zStart, rhw, zTop);
    addLine(trackGroup, -rhw, zTop, rhw, zTop);
    addLine(trackGroup, -rhw, zStart, rhw, zStart, 0xeeeeea, 0.14);

    layLabel('TURN 180°', 0, (box.turnZ1 + box.turnZ2) / 2, 0, '#93c5fd');
    layLabel('EXIT', 0, (box.endZ1 + box.endZ2) / 2, Math.PI, '#86efac');

    addConeRow(-rhw, zStart, -rhw, zTop, step);
    addConeRow(rhw, zStart, rhw, zTop, step);
    addConeRow(-rhw, zTop, rhw, zTop, step);
    placeBarriers(-rhw - 1.8, zStart, -rhw - 1.8, zTop);
    placeBarriers(rhw + 1.8, zStart, rhw + 1.8, zTop);
  } else {
    // Exact Lahore CTO / DLIMS Punjab L-Shape
    const hw = trackW / 2;
    const zStart = 11.0;
    const zTop = box.zTop;
    const zInner = box.zInner;
    const xEnd = box.xEnd;

    addZone(trackGroup, box.startX1, box.startZ1, box.startX2, box.startZ2, 0x22c55e);
    addZone(trackGroup, box.endX1, box.endZ1, box.endX2, box.endZ2, 0x3b82f6);

    // Mirror the L: outer corner wall sits on the arm side, inner wall on the other side
    const side = L_TURN_SIDE;
    const oW = -side * hw;
    const iW = side * hw;

    addLine(trackGroup, oW, zStart, oW, zTop);
    addLine(trackGroup, oW, zTop, xEnd, zTop);
    addLine(trackGroup, xEnd, zTop, xEnd, zInner);
    addLine(trackGroup, iW, zStart, iW, zInner);
    addLine(trackGroup, iW, zInner, xEnd, zInner);
    addLine(trackGroup, -hw, zStart, hw, zStart, 0xeeeeea, 0.14);
    layLabel('START', 0, zStart + 1.2, 0, '#eeeeea');
    layLabel('STOP', xEnd - 0.9 * side, (zTop + zInner) / 2, side > 0 ? -Math.PI / 2 : Math.PI / 2, '#eeeeea');

    placeBarriers(oW - side * 1.85, zStart, oW - side * 1.85, zTop - 1.2);
    placeBarriers(oW - side * 1.85, zTop - 1.85, xEnd + 1.6 * side, zTop - 1.85);
    placeBarriers(xEnd + 1.85 * side, zTop, xEnd + 1.85 * side, zInner);

    addConeRow(oW, zStart, oW, zTop, step);
    addConeRow(oW, zTop, xEnd, zTop, step);
    addConeRow(xEnd, zTop, xEnd, zInner, Math.min(step, 1.25));
    addConeRow(iW, zStart, iW, zInner, step);
    addConeRow(iW, zInner, xEnd, zInner, step);

    // Painted driving guides: STRAIGHT on the entry lane, then the corner turn arrow.
    // Shape +Y maps to world -Z (forward), so arrows point up the track.
    layArrow(trackGroup, 'straight', 0, 2.2, '#f8fafc');
    layArrow(trackGroup, 'turn', -side * 1.2, -9.3, '#fde047', side);
    layLabel('STRAIGHT', 0, 4.9, 0, '#f8fafc');
  }

  scene.add(trackGroup);
  if (examiner) {
    const [ex, ez] = TESTS[activeTest].examinerPos;
    examiner.position.set(ex, 0, ez);
  }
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

// Real mesh half-size in car space (+X right, +Z back). Spec width misses the Cultus doors.
const bodyExt = { x: 0.85, z: 1.9, top: 1.45 };
function measureBody(v) {
  const space = v.model;
  const node = v.glb?.obj || space;
  space.updateWorldMatrix(true, true);
  const inv = new THREE.Matrix4().copy(space.matrixWorld).invert();
  const box = new THREE.Box3();
  const p = new THREE.Vector3();
  const m = new THREE.Matrix4();
  node.traverse((o) => {
    if (!o.isMesh || !o.geometry) return;
    if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
    const b = o.geometry.boundingBox;
    m.multiplyMatrices(inv, o.matrixWorld);
    for (const x of [b.min.x, b.max.x]) {
      for (const y of [b.min.y, b.max.y]) {
        for (const z of [b.min.z, b.max.z]) box.expandByPoint(p.set(x, y, z).applyMatrix4(m));
      }
    }
  });
  if (box.isEmpty()) return;
  bodyExt.x = Math.max(Math.abs(box.min.x), box.max.x, v.w * 0.5);
  bodyExt.z = Math.max(Math.abs(box.min.z), box.max.z, v.l * 0.5);
  bodyExt.top = Math.max(box.max.y, 1);
}

// Ensure the car's tyres sit strictly flush on y = 0 (prefers wheel meshes when present so stray body bits cannot lift it).
function groundCar(v) {
  v.root.position.set(0, 0, 0);
  v.root.rotation.set(0, 0, 0);
  v.pivot.rotation.set(0, 0, 0);
  v.root.updateMatrixWorld(true);
  let wheelMinY = Infinity;
  const p = new THREE.Vector3();
  v.model.traverse((o) => {
    if (!o.isSkinnedMesh || !o.skeleton?.bones?.some((b) => b.userData?.wheel)) return;
    const pos = o.geometry?.attributes?.position;
    if (!pos) return;
    for (let i = 0; i < pos.count; i++) {
      o.getVertexPosition(i, p).applyMatrix4(o.matrixWorld);
      if (p.y < wheelMinY) wheelMinY = p.y;
    }
  });
  let minY = wheelMinY;
  if (!isFinite(minY)) {
    const box = new THREE.Box3().setFromObject(v.model, true);
    if (!box.isEmpty()) minY = box.min.y;
  }
  if (isFinite(minY) && Math.abs(minY) > 1e-4) {
    v.model.position.y -= minY;
    v.root.updateMatrixWorld(true);
  }
}

let spawnToken = 0;
async function spawnCar() {
  const tok = ++spawnToken;
  await loadHd(selectedCar).catch(() => {});
  if (tok !== spawnToken) return;
  if (car.view) scene.remove(car.view.root);
  const v = makeVehicle(selectedCar, selectedColor, { hd: true });
  groundCar(v);
  attachCarLights(v);
  car.view = v;
  // Real body size from the vehicle spec. The 3D mesh is scaled to this length;
  // mirrors, plates and wheel bones stick out past the paint and must not count.
  car.w = v.w;
  car.l = v.l;
  car.h = v.h;
  measureBody(v);
  scene.add(v.root);
  if (!running) buildTrack();
  setLayer(v.model, 2);
  if (v.shadow) setLayer(v.shadow, 2);
  buildCabin(v);
  applyCamMode();
  resetCarPose();
}

let cabin = null;
let steerSpin = null;
let cabinEye = null;
let hoodMat = null;
let dashCluster = null;
let wheelAngle = 0;
let dashRpm = 0.95;
let dashFrame = 0;

function setLayer(obj, layer) {
  if (!obj) return;
  obj.layers.set(layer);
  obj.traverse((o) => o.layers.set(layer));
}

// ---- Live Backlit Instrument Cluster (Minimal Speedo + RPM + Digital Gear) ----
class DashCluster {
  constructor() {
    this.cv = document.createElement('canvas');
    this.cv.width = 1024;
    this.cv.height = 384;
    this.c = this.cv.getContext('2d');
    this.tex = new THREE.CanvasTexture(this.cv);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.tex.anisotropy = 4;
    this.mat = new THREE.MeshStandardMaterial({
      color: 0x05070a,
      emissive: 0xffffff,
      emissiveMap: this.tex,
      emissiveIntensity: 1.15,
      roughness: 0.16,
      metalness: 0.06,
    });
    this.odo = 42180 + Math.floor(Math.random() * 28000);
    this.draw(0, 0.95, 'D', false, 0);
  }

  _drawDial(cx, cy, r, val, max, step, unit, redStart, labelEvery) {
    const c = this.c;
    const ICE = '#e6f0ff';
    const AMBER = '#ff5722';

    // Slim satin-chrome bezel ring
    let g = c.createRadialGradient(cx, cy, r * 0.92, cx, cy, r * 1.04);
    g.addColorStop(0, '#3a404a');
    g.addColorStop(0.55, '#9ea7b4');
    g.addColorStop(1, '#15181e');
    c.beginPath();
    c.arc(cx, cy, r * 1.04, 0, Math.PI * 2);
    c.fillStyle = g;
    c.fill();

    // Deep matte-black dial face
    g = c.createRadialGradient(cx - r * 0.15, cy - r * 0.2, r * 0.08, cx, cy, r);
    g.addColorStop(0, '#131820');
    g.addColorStop(1, '#05070b');
    c.beginPath();
    c.arc(cx, cy, r * 0.94, 0, Math.PI * 2);
    c.fillStyle = g;
    c.fill();

    const sweep = 250;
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
      c.strokeStyle = inRed ? '#ff443a' : (major ? ICE : 'rgba(185,205,235,0.45)');
      c.lineWidth = major ? r * 0.032 : r * 0.015;
      c.beginPath();
      c.moveTo(cx + Math.cos(a) * r * (major ? 0.74 : 0.81), cy + Math.sin(a) * r * (major ? 0.74 : 0.81));
      c.lineTo(cx + Math.cos(a) * r * 0.89, cy + Math.sin(a) * r * 0.89);
      c.stroke();

      if (major) {
        c.fillStyle = inRed ? '#ff584d' : ICE;
        c.font = `700 ${Math.round(r * 0.16)}px "Helvetica Neue", Arial, sans-serif`;
        c.fillText(String(Math.round(v)), cx + Math.cos(a) * r * 0.56, cy + Math.sin(a) * r * 0.56);
      }
    }

    c.fillStyle = '#7e96b8';
    c.font = `600 ${Math.round(r * 0.11)}px "Helvetica Neue", Arial, sans-serif`;
    c.fillText(unit, cx, cy + r * 0.48);

    // Crisp illuminated needle
    const a = ang(THREE.MathUtils.clamp(val / max, 0, 1));
    c.save();
    c.translate(cx, cy);
    c.rotate(a);
    c.shadowColor = 'rgba(255, 82, 34, 0.9)';
    c.shadowBlur = r * 0.07;
    c.fillStyle = AMBER;
    c.beginPath();
    c.moveTo(-r * 0.16, -r * 0.024);
    c.lineTo(r * 0.83, -r * 0.008);
    c.lineTo(r * 0.83, r * 0.008);
    c.lineTo(-r * 0.16, r * 0.024);
    c.closePath();
    c.fill();
    c.restore();

    // Satin hub cap
    g = c.createRadialGradient(cx - r * 0.02, cy - r * 0.02, 1, cx, cy, r * 0.1);
    g.addColorStop(0, '#cfd6e0');
    g.addColorStop(0.55, '#4b525c');
    g.addColorStop(1, '#16191e');
    c.fillStyle = g;
    c.beginPath();
    c.arc(cx, cy, r * 0.09, 0, Math.PI * 2);
    c.fill();
  }

  draw(kmh, rpm, gear, handbrake, dt) {
    const c = this.c, w = this.cv.width, h = this.cv.height;
    this.odo += (kmh / 3600) * dt;

    c.fillStyle = '#05070b';
    c.fillRect(0, 0, w, h);

    const R = h * 0.42;
    // Left dial: Speedometer 0–180 km/h
    this._drawDial(w * 0.21, h * 0.52, R, kmh, 180, 10, 'km/h', 0, 2);
    // Right dial: Tachometer 0–8 x1000 RPM
    this._drawDial(w * 0.79, h * 0.52, R, rpm, 8, 0.5, 'x1000 RPM', 6.5, 2);

    // Center minimalist OLED readout
    const mx = w * 0.39, my = h * 0.11, mw = w * 0.22, mh = h * 0.78;
    c.fillStyle = '#080c13';
    c.fillRect(mx, my, mw, mh);
    c.strokeStyle = 'rgba(148, 178, 220, 0.2)';
    c.lineWidth = 2;
    c.strokeRect(mx, my, mw, mh);

    // Gear badge (D / N / R)
    const gearCol = gear === 'D' ? '#34d399' : gear === 'R' ? '#fbbf24' : '#94a3b8';
    c.fillStyle = gear === 'D' ? 'rgba(52,211,153,0.16)' : gear === 'R' ? 'rgba(251,191,36,0.2)' : 'rgba(148,163,184,0.14)';
    c.fillRect(mx + mw * 0.26, my + mh * 0.08, mw * 0.48, mh * 0.26);
    c.strokeStyle = gearCol;
    c.lineWidth = 2;
    c.strokeRect(mx + mw * 0.26, my + mh * 0.08, mw * 0.48, mh * 0.26);
    c.fillStyle = gearCol;
    c.font = `900 ${Math.round(mh * 0.21)}px "Helvetica Neue", Arial, sans-serif`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(gear, mx + mw * 0.5, my + mh * 0.215);

    // Digital speed
    c.fillStyle = '#f2f7ff';
    c.font = `800 ${Math.round(mh * 0.27)}px "Helvetica Neue", Arial, sans-serif`;
    c.fillText(String(Math.round(kmh)), mx + mw * 0.5, my + mh * 0.54);
    c.fillStyle = '#7e96b8';
    c.font = `700 ${Math.round(mh * 0.07)}px "Helvetica Neue", Arial, sans-serif`;
    c.fillText('KM/H', mx + mw * 0.5, my + mh * 0.69);

    // Status / Odometer line
    if (handbrake) {
      c.fillStyle = '#ef4444';
      c.font = `900 ${Math.round(mh * 0.085)}px "Helvetica Neue", Arial, sans-serif`;
      c.fillText('PARK (P)', mx + mw * 0.5, my + mh * 0.87);
    } else if (gear === 'R') {
      c.fillStyle = '#fbbf24';
      c.font = `800 ${Math.round(mh * 0.075)}px "Helvetica Neue", Arial, sans-serif`;
      c.fillText('REVERSE', mx + mw * 0.5, my + mh * 0.87);
    } else {
      c.fillStyle = '#9bb0cc';
      c.font = `600 ${Math.round(mh * 0.068)}px "Courier New", monospace`;
      c.fillText(`${String(Math.floor(this.odo)).padStart(6, '0')} km`, mx + mw * 0.5, my + mh * 0.87);
    }

    this.tex.needsUpdate = true;
  }

  dispose() {
    this.tex.dispose();
    this.mat.dispose();
  }
}

// Driver's seat (right-hand drive): eye position in car space, forward is -Z
function driverEye() {
  if (cabinEye) return cabinEye;
  return {
    x: Math.min(0.36, car.w * 0.23),
    y: THREE.MathUtils.clamp(car.h * 0.78, 1.06, 1.24),
    z: car.l * 0.02,
  };
}

function buildHoodMesh(g, W, L, cowlY, cowlZ, mat) {
  const nose = -L / 2 + 0.04;
  const z0 = cowlZ;
  const len = Math.max(0.55, z0 - nose);
  const w0 = W * 0.84;
  const geo = new THREE.PlaneGeometry(1, 1, 20, 18);
  geo.rotateX(-Math.PI / 2);
  const P = geo.attributes.position;
  for (let i = 0; i < P.count; i++) {
    const u = P.getX(i) + 0.5;
    const t = 1 - (P.getZ(i) + 0.5);
    const hw = (w0 * (1 - 0.16 * t)) / 2;
    const x = (u - 0.5) * 2 * hw;
    const ax = Math.abs(x) / Math.max(hw, 1e-4);
    const y = cowlY - 0.095 * t + 0.022 * (1 - ax * ax) - 0.052 * Math.pow(ax, 5)
      - Math.max(0, t - 0.9) * 0.75;
    P.setXYZ(i, x, y, z0 - t * len);
  }
  geo.computeVertexNormals();
  const hood = new THREE.Mesh(geo, mat);
  g.add(hood);
}

// Live mirror glass of the current cabin: { left, right, rear } meshes plus each feed's aspect ratio
let cabinMirrors = null;

// Map a live feed onto the model's own mirror glass: flat UVs across the glass face, as the driver sees it.
// `space` is the cabin group (+X right, +Y up, -Z forward). Returns the glass width / height.
function fitMirrorGlass(mesh, space, eye, rt) {
  space.updateWorldMatrix(true, true);
  const toSpace = new THREE.Matrix4().copy(space.matrixWorld).invert().multiply(mesh.matrixWorld);
  const geo = mesh.geometry;
  const pos = geo.attributes.position;
  const pts = [];
  for (let i = 0; i < pos.count; i++) pts.push(new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(toSpace));

  // Glass normal = the largest triangle's normal, turned to face the driver
  const idx = geo.index;
  const triCount = Math.floor((idx ? idx.count : pos.count) / 3);
  const normal = new THREE.Vector3(0, 0, 1);
  const e1 = new THREE.Vector3(), e2 = new THREE.Vector3(), c = new THREE.Vector3();
  let best = 0;
  for (let t = 0; t < triCount; t++) {
    const a = pts[idx ? idx.getX(t * 3) : t * 3];
    const b = pts[idx ? idx.getX(t * 3 + 1) : t * 3 + 1];
    const d = pts[idx ? idx.getX(t * 3 + 2) : t * 3 + 2];
    c.crossVectors(e1.subVectors(b, a), e2.subVectors(d, a));
    const area = c.lengthSq();
    if (area > best) { best = area; normal.copy(c).normalize(); }
  }
  const center = new THREE.Box3().setFromPoints(pts).getCenter(new THREE.Vector3());
  if (normal.dot(e1.subVectors(eye, center)) < 0) normal.negate();

  const right = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), normal).normalize();
  const up = new THREE.Vector3().crossVectors(normal, right);
  let r0 = Infinity, r1 = -Infinity, u0 = Infinity, u1 = -Infinity;
  for (const p of pts) {
    const r = p.dot(right), u = p.dot(up);
    r0 = Math.min(r0, r); r1 = Math.max(r1, r);
    u0 = Math.min(u0, u); u1 = Math.max(u1, u);
  }
  const w = Math.max(r1 - r0, 1e-4), h = Math.max(u1 - u0, 1e-4);
  const uvs = new Float32Array(pos.count * 2);
  pts.forEach((p, i) => {
    uvs[i * 2] = 1 - (p.dot(right) - r0) / w; // reversed left-right, like a real mirror
    uvs[i * 2 + 1] = (p.dot(up) - u0) / h;
  });
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  mesh.material = mirrorGlassMat(rt);
  mesh.visible = true;
  return w / h;
}

// Right-Hand Drive (RHD) 3D Toyota Corolla E180 interior loaded from /models/interior/rhd_interior.glb
let cabinLoadSeq = 0;

function buildCabin(v) {
  if (dashCluster) { dashCluster.dispose(); dashCluster = null; }
  if (hoodMat) { hoodMat.dispose(); hoodMat = null; }
  steerSpin = null;

  const W = v.w, L = v.l;
  const sx = THREE.MathUtils.clamp(W / 1.77, 0.86, 1.12);
  // Corolla E180 steering wheel after RHD mirror (scale.z = -1) sits at (+0.359*sx, 0.843, -0.535)
  const eyeX = 0.359 * sx;
  const eyeY = 1.12;
  const eyeZ = -0.02;
  cabinEye = { x: eyeX, y: eyeY, z: eyeZ };

  const g = new THREE.Group();

  // Subtle body-colored hood/bonnet slope visible through the bottom of the windshield
  hoodMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(selectedColor),
    roughness: 0.32,
    metalness: 0.22,
    clearcoat: 1.0,
    clearcoatRoughness: 0.08,
    emissive: new THREE.Color(selectedColor),
    emissiveIntensity: 0.12,
  });
  buildHoodMesh(g, W, L, 0.86, -0.96, hoodMat);

  // Interior A-pillars, roof header & side roof rails (the Corolla GLB omits the outer body shell pillars/roof)
  const pillarMat = new THREE.MeshStandardMaterial({ color: 0x262930, roughness: 0.86, metalness: 0.04 });
  const headlinerMat = new THREE.MeshStandardMaterial({ color: 0xc8cbd0, roughness: 0.92, metalness: 0.02 });
  const aBotX = 0.72 * sx, aTopX = 0.62 * sx;
  const aBotY = 0.82, aTopY = 1.44;
  const aBotZ = -0.94, aTopZ = -0.30;
  for (const s of [-1, 1]) {
    const p0 = new THREE.Vector3(s * aBotX, aBotY, aBotZ);
    const p1 = new THREE.Vector3(s * aTopX, aTopY, aTopZ);
    const dir = new THREE.Vector3().subVectors(p1, p0);
    const len = dir.length();
    const aPillar = new THREE.Mesh(new RoundedBoxGeometry(0.055, len + 0.04, 0.065, 2, 0.014), pillarMat);
    aPillar.position.copy(p0).addScaledVector(dir, 0.5);
    aPillar.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
    g.add(aPillar);

    // Side roof rail running back from top of A-pillar
    const roofRail = new THREE.Mesh(new RoundedBoxGeometry(0.06, 0.055, 1.35, 2, 0.014), headlinerMat);
    roofRail.position.set(s * aTopX, aTopY + 0.01, aTopZ + 0.66);
    g.add(roofRail);

    // B-pillar behind the front door
    const bPillar = new THREE.Mesh(new RoundedBoxGeometry(0.065, 0.72, 0.09, 2, 0.014), pillarMat);
    bPillar.position.set(s * (aTopX + 0.05), 1.08, 0.36);
    g.add(bPillar);
  }
  // Side mirrors stay as the clean HUD panels on both edges of the screen;
  // only the rearview gets a live feed on the 3D glass inside the cabin.
  cabinMirrors = {
    left: null,
    right: null,
    rear: null,
    sideAspect: 210 / 132,
    rearAspect: 3.4,
  };
  const mirrors = cabinMirrors;

  // Windshield top header bar & headliner roof panel
  const headerBar = new THREE.Mesh(new RoundedBoxGeometry(aTopX * 2.04, 0.055, 0.11, 2, 0.016), headlinerMat);
  headerBar.position.set(0, aTopY + 0.015, aTopZ + 0.03);
  g.add(headerBar);

  const roofPanel = new THREE.Mesh(new THREE.BoxGeometry(aTopX * 2.0, 0.025, 1.35), headlinerMat);
  roofPanel.position.set(0, aTopY + 0.04, aTopZ + 0.68);
  g.add(roofPanel);

  // Subtle cabin fill lights so the 3D Corolla dashboard & steering wheel look crisp and dimensional
  const cabinFill = new THREE.PointLight(0xeef4ff, 1.25, 2.8, 1.3);
  cabinFill.position.set(eyeX * 0.4, eyeY + 0.22, eyeZ - 0.28);
  g.add(cabinFill);

  const dashFill = new THREE.PointLight(0xfff6e8, 0.55, 1.8, 1.4);
  dashFill.position.set(eyeX, eyeY - 0.12, eyeZ - 0.22);
  g.add(dashFill);

  g.position.y = -v.h / 2;
  setLayer(g, 1);
  v.pivot.add(g);
  cabin = g;
  cabin.visible = CAM_MODES[camIdx].id === 'cabin';

  const seq = ++cabinLoadSeq;
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  loader.load('/models/interior/rhd_interior.glb', (gltf) => {
    if (seq !== cabinLoadSeq || cabin !== g) return;
    const root = gltf.scene;
    // Native model faces +Z with LHD steering at +X; mirroring Z (scale.z = -1) flips forward to -Z
    // while keeping steering wheel & gauges on the RIGHT (+X) for Pakistani RHD.
    root.scale.set(sx, 1, -1);

    let wheelNode = null;
    let rearGlass = null;
    root.traverse((child) => {
      const n = (child.name || '').toLowerCase();
      // The model's own rearview mirror glass: it gets the live rearview feed below
      if (n.includes('miror') || n.includes('mirror')) {
        if (child.isMesh && !rearGlass) rearGlass = child;
        else child.visible = false;
        return;
      }
      if (n === 'corolla_e180_steering_wheel') {
        wheelNode = child;
      }
      if (child.isMesh) {
        child.castShadow = false;
        child.receiveShadow = false;
        const mats = Array.isArray(child.material) ? child.material : [child.material];
        for (const m of mats) {
          if (!m) continue;
          // DoubleSide prevents inside-out faces from the negative Z mirror scale
          m.side = THREE.DoubleSide;
          m.needsUpdate = true;
        }
      }
    });

    // Wrap steering wheel children in a local pivot so car.steer rotates it cleanly around its column axis
    if (wheelNode) {
      const wheelPivot = new THREE.Group();
      while (wheelNode.children.length) {
        wheelPivot.add(wheelNode.children[0]);
      }
      wheelNode.add(wheelPivot);
      steerSpin = wheelPivot;
    }

    setLayer(root, 1);
    g.add(root);

    // Live speed & RPM cluster: snapped onto the GLB's own painted gauge face so it aligns
    // exactly with the binnacle instead of floating in front of it.
    dashCluster = new DashCluster();
    let clusterFace = null;
    root.traverse((c) => {
      // GLTFLoader strips dots from names: corolla_e180_dashboard_M_dashboard.001_0 -> ..._M_dashboard001_0
      const nm = (c.name || '').replace(/\./g, '');
      if (c.isMesh && nm.includes('M_dashboard001')) clusterFace = c;
    });
    const CLUSTER_ASPECT = 1024 / 384; // DashCluster canvas, keep dials round
    let gw = 0.235, gh = 0.088;
    const gpos = new THREE.Vector3(eyeX, 0.965, -0.63);
    let gtilt = -0.12;
    if (clusterFace) {
      g.updateMatrixWorld(true);
      // Cluster face bounds expressed in the cabin group's local space
      const rel = new THREE.Matrix4().copy(g.matrixWorld).invert().multiply(clusterFace.matrixWorld);
      clusterFace.geometry.computeBoundingBox();
      const box = clusterFace.geometry.boundingBox.clone().applyMatrix4(rel);
      const bw = box.max.x - box.min.x;
      const bh = box.max.y - box.min.y;
      const bd = box.max.z - box.min.z;
      if (bw > 0.05 && bw < 0.6 && bh > 0.03 && bh < 0.3) {
        // Fill the painted face, keeping the canvas aspect so the dials stay round
        gh = bh * 0.98;
        gw = gh * CLUSTER_ASPECT;
        if (gw > bw) { gw = bw * 0.99; gh = gw / CLUSTER_ASPECT; }
        gpos.set((box.min.x + box.max.x) / 2, (box.min.y + box.max.y) / 2, box.max.z + 0.004);
        // Match the painted face's own backward lean
        gtilt = -Math.atan2(bd, bh);
      }
    }
    const gaugeScreen = new THREE.Mesh(new THREE.PlaneGeometry(gw, gh), dashCluster.mat);
    gaugeScreen.position.copy(gpos);
    gaugeScreen.rotation.x = gtilt;
    setLayer(gaugeScreen, 1);
    g.add(gaugeScreen);

    // Live rearview on the Corolla's own mirror glass, so the picture sits exactly inside its housing
    if (rearGlass) {
      mirrors.rearAspect = fitMirrorGlass(rearGlass, g, new THREE.Vector3(eyeX, eyeY, eyeZ), mirrorTargets.rear);
      mirrors.rear = rearGlass;
    }
  }, undefined, (err) => {
    console.warn('Failed to load RHD interior GLB:', err);
  });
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
  const box = zones();
  if (activeTest === 'bay') {
    car.x = (box.laneL + box.laneR) / 2;
    car.z = 7.4;
  } else if (activeTest === 'slalom') {
    car.x = 0;
    car.z = 10.8;
  } else {
    car.x = 0;
    car.z = 7.4;
  }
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
  const totalStages = TESTS[activeTest].stages;
  hudStage.textContent = `${stage} / ${totalStages}`;
  if (hudTestName) {
    const prefix = selectedMode === 'exam' ? `EXAM ${examIdx + 1}/${TEST_ORDER.length} · ` : 'DLIMS · ';
    hudTestName.textContent = prefix + TESTS[activeTest].name;
  }
  how1.classList.toggle('on', stage === 1);
  how1.classList.toggle('done', stage > 1);
  how2.classList.toggle('on', stage === 2);
  how2.classList.toggle('done', false);
  speedVal.textContent = Math.round(Math.abs(car.speed) * 3.6);
  steerSvg.style.transform = `rotate(${-car.steer * 220}deg)`;
}

// Per difficulty: time, no correction the wrong way, no long stop. Real exam also caps speed.
let stillTime = 0;
let moved = false;
let timeWarned = false;
let speedWarned = false;
let resultTimer = 0;
let examiner = null;
const khidmatCrowd = [];

function examinerSays(text) {
  phaseText.textContent = `Examiner: ${text}`;
}

async function spawnExaminer() {
  await loadPeople(['police_officer', 'man_sk_white', 'man_sk_brown', 'man_sk_maroon', 'woman_hijab', 'woman_office', 'man_kurta']);
  const p = createOfficer({ clip: 'stand_idle', seed: 3 });
  if (p) {
    // Inside the corner of the L, where the examiner watches both legs of the track
    p.position.set(6.2, 0, 2.5);
    scene.add(p);
    examiner = p;
  }

  // Waiting applicants & a second officer safely along the Khidmat Center porch (right side of yard)
  const spots = [
    { kind: 'police_officer', x: 13.2, z: -5.4, yaw: -Math.PI * 0.45, seed: 11 },
    { kind: 'man_sk_white',   x: 12.6, z: -3.2, yaw: -Math.PI * 0.55, seed: 12 },
    { kind: 'woman_hijab',    x: 13.0, z: -1.4, yaw: -Math.PI * 0.48, seed: 13 },
    { kind: 'man_sk_brown',   x: 12.4, z:  1.8, yaw: -Math.PI * 0.52, seed: 14 },
    { kind: 'man_kurta',      x: 12.6, z:  6.4, yaw: -Math.PI * 0.42, seed: 15 },
    { kind: 'woman_office',   x: 12.4, z: 10.6, yaw: -Math.PI * 0.58, seed: 16 },
    { kind: 'man_sk_maroon',  x: 12.8, z: 14.8, yaw: -Math.PI * 0.50, seed: 17 },
  ];
  for (const s of spots) {
    const person = s.kind === 'police_officer'
      ? createOfficer({ clip: 'stand_idle', seed: s.seed })
      : createPerson({ kind: s.kind, clip: 'stand_idle', seed: s.seed });
    if (!person) continue;
    person.position.set(s.x, 0, s.z);
    person.rotation.y = s.yaw;
    scene.add(person);
    khidmatCrowd.push(person);
  }
}

function updateExaminer(dt) {
  for (const p of khidmatCrowd) p.update?.(dt);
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
  camera.fov = cabinOn ? 62 : 48;
  camera.near = cabinOn ? 0.04 : 0.12;
  camera.layers.enable(0);
  if (cabinOn) { camera.layers.enable(1); camera.layers.disable(2); }
  else { camera.layers.disable(1); camera.layers.enable(2); }
  if (cabin) cabin.visible = cabinOn;
  camera.updateProjectionMatrix();
}

function startPromptForTest() {
  const d0 = diffNow();
  const t0 = d0.time >= 120 ? '2 minutes' : `${d0.time} seconds`;
  if (activeTest === 'parallel') return `Parallel Parking: Drive forward into the blue PULL UP zone past the bay, then reverse into the green bay. (${t0})`;
  if (activeTest === 'bay') return `Reverse Bay Park: Drive past the bay into the blue SETUP zone, then reverse 90° into the green bay. (${t0})`;
  if (activeTest === 'slalom') return `S-Curve Slalom: Weave smoothly through the S-bend and stop with the whole car inside the blue FINISH box. (${t0})`;
  if (activeTest === 'threepoint') return `3-Point Turn: Drive into the blue TURN zone, turn 180° using D & R, then drive out into the green EXIT box. (${t0})`;
  if (activeTest === 'lshape') return `Go straight up the entry lane, then turn ${L_TURN_SIDE < 0 ? 'left' : 'right'} at the corner onto the arrow and stop in the box. (${t0})`;
  return selectedDiff === 'real'
    ? `Real exam. Keep moving, whole car inside the box, do not touch anything. You have ${t0}.`
    : `Drive forward and stop with the whole car inside the box at the end. Do not touch a cone or the yellow line. You have ${t0}.`;
}

function startTheoryTest() {
  running = false;
  testFinished = false;
  resultTimer = 0;
  startOverlay.classList.add('hidden');
  resultOverlay.classList.add('hidden');
  howto.classList.add('hidden');
  document.getElementById('theory-overlay').classList.remove('hidden');

  theoryQs = [...THEORY_BANK].sort(() => Math.random() - 0.5).slice(0, 10);
  theoryIdx = 0;
  theoryScore = 0;
  theoryAnswered = false;
  renderTheoryQuestion();
}

function renderTheoryQuestion() {
  const q = theoryQs[theoryIdx];
  theoryAnswered = false;
  document.getElementById('theory-progress').textContent = `Q ${theoryIdx + 1} / ${theoryQs.length} · Score ${theoryScore}`;
  document.getElementById('theory-bar').style.width = `${(theoryIdx / theoryQs.length) * 100}%`;

  const signWrap = document.getElementById('theory-sign-wrap');
  if (q.sign && SIGN_SVGS[q.sign]) {
    signWrap.innerHTML = SIGN_SVGS[q.sign];
    signWrap.classList.remove('hidden');
  } else {
    signWrap.innerHTML = '';
    signWrap.classList.add('hidden');
  }

  document.getElementById('theory-q').textContent = q.q;
  const optsEl = document.getElementById('theory-opts');
  optsEl.innerHTML = '';
  q.opts.forEach((text, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'theory-opt';
    b.textContent = `${String.fromCharCode(65 + i)}. ${text}`;
    b.addEventListener('click', () => answerTheory(i, b));
    optsEl.appendChild(b);
  });

  const fb = document.getElementById('theory-feedback');
  fb.className = 'theory-feedback hidden';
  fb.textContent = '';
  const nextBtn = document.getElementById('btn-theory-next');
  nextBtn.classList.add('hidden');
  nextBtn.textContent = theoryIdx === theoryQs.length - 1 ? 'See Results →' : 'Next Question →';
}

function answerTheory(choice, clickedBtn) {
  if (theoryAnswered) return;
  theoryAnswered = true;
  const q = theoryQs[theoryIdx];
  const btns = [...document.querySelectorAll('#theory-opts .theory-opt')];
  btns.forEach(b => { b.disabled = true; });
  const ok = choice === q.ans;
  if (ok) {
    theoryScore++;
    clickedBtn.classList.add('correct');
    playStageDone();
  } else {
    clickedBtn.classList.add('wrong');
    btns[q.ans]?.classList.add('correct');
    playTone(190, 0.16, 'sawtooth', 0.12);
  }
  document.getElementById('theory-progress').textContent = `Q ${theoryIdx + 1} / ${theoryQs.length} · Score ${theoryScore}`;
  document.getElementById('theory-bar').style.width = `${((theoryIdx + 1) / theoryQs.length) * 100}%`;
  const fb = document.getElementById('theory-feedback');
  fb.textContent = (ok ? 'Correct! ' : 'Incorrect. ') + q.exp;
  fb.className = `theory-feedback ${ok ? 'good' : 'bad'}`;
  document.getElementById('btn-theory-next').classList.remove('hidden');
}

function finishTheoryTest() {
  document.getElementById('theory-overlay').classList.add('hidden');
  const passed = theoryScore >= THEORY_PASS_SCORE;
  elapsed = 0;
  conesHit = 0;
  testFinished = true;
  if (passed) {
    savePassedTest('theory');
    playPass();
  } else {
    playFail();
  }
  const msg = passed
    ? `Scored ${theoryScore}/${theoryQs.length} (${Math.round((theoryScore / theoryQs.length) * 100)}%). Theory & Sign Test cleared!`
    : `Scored ${theoryScore}/${theoryQs.length}. You need at least ${THEORY_PASS_SCORE}/${theoryQs.length} (80%) to pass.`;
  fillResult(passed, msg);
  document.getElementById('res-time').textContent = `${theoryScore}/${theoryQs.length}`;
  resultOverlay.classList.remove('hidden');
}

let revCorrections = 0;
let revCorrecting = false;
function resetTest() {
  if (activeTest === 'theory') {
    startTheoryTest();
    return;
  }
  document.getElementById('theory-overlay').classList.add('hidden');
  buildTrack();
  resetCarPose();
  elapsed = 0;
  conesHit = 0;
  stage = 1;
  revCorrections = 0;
  revCorrecting = false;
  testFinished = false;
  pendingFailTimer = 0;
  pendingFailReason = '';
  stillTime = 0;
  moved = false;
  timeWarned = false;
  speedWarned = false;
  nudgeCooldown = 0;
  resultTimer = 0;
  running = true;
  resultOverlay.classList.add('hidden');
  startOverlay.classList.add('hidden');
  briefSkip.classList.add('hidden');
  howto.classList.add('hidden');
  phaseBanner.className = '';
  examinerSays(startPromptForTest());
  applyCamMode();
  updateHud();
}

function reachEndBox() {
  stage = 2;
  stillTime = 0;
  moved = false;
  playStageDone();
  phaseBanner.className = 'reverse';
  if (activeTest === 'parallel') {
    examinerSays('Good. Press E for Reverse and parallel park cleanly inside the green bay on your right. D/R adjustments allowed.');
    showToast('Now REVERSE (E) into the parallel bay!', true);
  } else if (activeTest === 'bay') {
    examinerSays('Good. Press E for Reverse and back 90° into the green parking bay on your right. D/R adjustments allowed.');
    showToast('Now REVERSE (E) 90° into the bay!', true);
  } else if (activeTest === 'threepoint') {
    examinerSays('Good! Now turn 180° using D & R and drive back to stop inside the green EXIT box facing the opposite way.');
    showToast('Turn 180° and stop inside the green EXIT box!', true);
  } else {
    examinerSays('Good. Press E for Reverse and bring the whole car back into the start box.');
    showToast('Now REVERSE (E). Watch the cones in the mirrors.', true);
  }
  updateHud();
}

function finishTest(passed, reason) {
  if (testFinished) return;
  testFinished = true;
  running = false;
  car.speed = 0;
  howto.classList.add('hidden');
  if (passed) {
    savePassedTest(activeTest);
    if (selectedMode === 'exam') {
      examTotalTime += elapsed;
      examTotalCones += conesHit;
    }
  }
  mpSendState(passed ? 'passed' : 'failed');
  fillResult(passed, reason);
  if (passed) {
    playPass();
    phaseBanner.className = '';
    const isFinalExamDone = selectedMode === 'exam' && examIdx >= TEST_ORDER.length - 1;
    examinerSays(isFinalExamDone
      ? 'Congratulations! You passed all 5 tests! Your Official Pakistan Driving License is ready.'
      : 'Passed! Well driven.');
  } else {
    playFail();
    phaseBanner.className = 'danger';
    examinerSays(reason);
  }
  resultTimer = 1.6;
}

function formatDatePK(d) {
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }).toUpperCase();
}

function fillResult(passed, reason, viewOnlyLicense = false) {
  const inExam = selectedMode === 'exam' && !viewOnlyLicense;
  const hasNext = passed && inExam && examIdx < TEST_ORDER.length - 1;
  const allCleared = passedTests.size >= TEST_ORDER.length;
  const showLicense = viewOnlyLicense || (passed && (!hasNext || allCleared));

  const titleEl = document.getElementById('res-title');
  const subEl = document.getElementById('res-sub');
  const pillEl = document.getElementById('res-pill');
  const stampEl = document.getElementById('res-stamp');
  const cardEl = document.getElementById('license-card');
  const btnNext = document.getElementById('btn-next-test');
  const btnDl = document.getElementById('btn-download-lic');
  const btnRetry = document.getElementById('btn-retry');

  if (viewOnlyLicense) {
    titleEl.textContent = 'Official Pakistan Driving License';
    subEl.textContent = allCleared
      ? 'All 5 DLIMS practical driving tests passed. Valid across Pakistan.'
      : `Provisional License · ${passedTests.size} of ${TEST_ORDER.length} practical tests cleared.`;
    pillEl.textContent = allCleared ? 'FULL LICENSE' : `${passedTests.size}/${TEST_ORDER.length} PASSED`;
    stampEl.textContent = allCleared ? 'LICENSED' : 'APPROVED';
  } else if (passed && hasNext) {
    const nextName = TESTS[TEST_ORDER[examIdx + 1]].name;
    titleEl.textContent = `${TESTS[activeTest].name} Passed!`;
    subEl.textContent = `${reason} Next up: ${nextName} (${examIdx + 2}/${TEST_ORDER.length}).`;
    pillEl.textContent = `TEST ${examIdx + 1}/${TEST_ORDER.length}`;
    stampEl.textContent = 'PASSED';
  } else if (passed) {
    titleEl.textContent = allCleared || inExam ? 'Driving License Issued!' : `${TESTS[activeTest].name} Passed!`;
    subEl.textContent = inExam
      ? 'You cleared all 5 practical driving tests! Your official DLIMS Smart Driving License has been issued.'
      : reason;
    pillEl.textContent = allCleared || inExam ? 'LICENSE ISSUED' : 'PASSED';
    stampEl.textContent = 'APPROVED';
  } else {
    titleEl.textContent = 'Test Failed — Try Again';
    subEl.textContent = reason;
    pillEl.textContent = 'FAILED';
    stampEl.textContent = 'DISQUALIFIED';
  }

  cardEl.classList.toggle('fail', !passed && !viewOnlyLicense);

  const now = new Date();
  const exp = new Date(now);
  exp.setFullYear(exp.getFullYear() + 5);
  document.getElementById('lic-name').textContent = getDriverName().toUpperCase();
  document.getElementById('lic-no').textContent = getLicenseNo();
  document.getElementById('lic-cat').textContent = selectedCar === 'tractor' ? 'TRACTOR / AGRO' : 'MOTORCAR / LTV';
  document.getElementById('lic-dates').textContent = `${formatDatePK(now)} — ${formatDatePK(exp)}`;

  const displayTime = (inExam && !hasNext && passed) ? examTotalTime : elapsed;
  const m = Math.floor(displayTime / 60);
  const s = (displayTime % 60).toFixed(1).padStart(4, '0');
  document.getElementById('res-time').textContent = viewOnlyLicense ? `${passedTests.size}/5` : `${m}:${s}`;
  document.getElementById('res-cones').textContent = viewOnlyLicense ? '0' : String((inExam && !hasNext && passed) ? examTotalCones : conesHit);
  document.getElementById('res-car').textContent = CAR_META[selectedCar].name;

  const testsEl = document.getElementById('lic-tests');
  testsEl.innerHTML = TEST_ORDER.map(id =>
    `<span class="lic-badge ${passedTests.has(id) ? 'done' : ''}">${passedTests.has(id) ? '✓ ' : ''}${TESTS[id].short}</span>`
  ).join('');

  btnNext.classList.toggle('hidden', !hasNext);
  if (hasNext) btnNext.textContent = `Next: ${TESTS[TEST_ORDER[examIdx + 1]].short} →`;
  btnDl.classList.toggle('hidden', !showLicense);
  btnRetry.classList.toggle('hidden', viewOnlyLicense || hasNext);
}

function downloadLicense() {
  const c = document.createElement('canvas');
  c.width = 1000; c.height = 620;
  const g = c.getContext('2d');

  // Card background
  const grad = g.createLinearGradient(0, 0, 1000, 620);
  grad.addColorStop(0, '#094222');
  grad.addColorStop(0.6, '#052714');
  grad.addColorStop(1, '#0b3b20');
  g.fillStyle = grad;
  g.fillRect(0, 0, 1000, 620);

  // Gold border
  g.strokeStyle = '#ffd766';
  g.lineWidth = 8;
  g.strokeRect(20, 20, 960, 580);
  g.strokeStyle = 'rgba(255,215,102,0.3)';
  g.lineWidth = 2;
  g.strokeRect(34, 34, 932, 552);

  // Header
  g.fillStyle = '#ffd766';
  g.font = '900 28px sans-serif';
  g.fillText('ISLAMIC REPUBLIC OF PAKISTAN', 60, 88);
  g.fillStyle = '#d1fae5';
  g.font = '700 20px sans-serif';
  g.fillText('DLIMS · TRAFFIC POLICE DRIVING LICENSE', 60, 120);

  // Approved stamp
  g.fillStyle = '#22c55e';
  g.fillRect(740, 62, 195, 48);
  g.fillStyle = '#052e16';
  g.font = '900 22px sans-serif';
  g.textAlign = 'center';
  g.fillText(passedTests.size >= TEST_ORDER.length ? 'FULL LICENSE' : 'APPROVED', 837, 94);
  g.textAlign = 'left';

  // Divider
  g.fillStyle = 'rgba(255,215,102,0.4)';
  g.fillRect(60, 146, 880, 2);

  // Emblem box
  g.fillStyle = '#01411c';
  g.fillRect(60, 178, 170, 200);
  g.strokeStyle = '#ffd766';
  g.lineWidth = 3;
  g.strokeRect(60, 178, 170, 200);
  g.fillStyle = '#ffd766';
  g.font = '900 76px sans-serif';
  g.textAlign = 'center';
  g.fillText('☪', 145, 285);
  g.fillStyle = '#d1fae5';
  g.font = '800 15px sans-serif';
  g.fillText('TRAFFIC POLICE', 145, 345);
  g.textAlign = 'left';

  // Fields
  const now = new Date();
  const exp = new Date(now); exp.setFullYear(exp.getFullYear() + 5);
  const fields = [
    ['LICENSE HOLDER', getDriverName().toUpperCase(), 265, 210],
    ['LICENSE NUMBER', getLicenseNo(), 640, 210],
    ['VEHICLE CATEGORY', selectedCar === 'tractor' ? 'TRACTOR / AGRO' : 'MOTORCAR / JEEP (LTV)', 265, 295],
    ['TEST VEHICLE', CAR_META[selectedCar].name.toUpperCase(), 640, 295],
    ['ISSUE DATE', formatDatePK(now), 265, 375],
    ['EXPIRY DATE', formatDatePK(exp), 640, 375],
  ];
  for (const [lbl, val, x, y] of fields) {
    g.fillStyle = '#8fb89e';
    g.font = '700 14px sans-serif';
    g.fillText(lbl, x, y - 22);
    g.fillStyle = '#ffffff';
    g.font = '900 24px sans-serif';
    g.fillText(val, x, y + 6);
  }

  // Passed tests strip
  g.fillStyle = 'rgba(0,0,0,0.32)';
  g.fillRect(60, 425, 880, 95);
  g.fillStyle = '#ffd766';
  g.font = '800 14px sans-serif';
  g.fillText('DRIVING LICENSE EXAMS CLEARED:', 80, 456);
  let bx = 80;
  for (const id of TEST_ORDER) {
    const ok = passedTests.has(id);
    g.fillStyle = ok ? 'rgba(34,197,94,0.28)' : 'rgba(255,255,255,0.08)';
    g.fillRect(bx, 470, 134, 34);
    g.strokeStyle = ok ? '#86efac' : 'rgba(255,255,255,0.18)';
    g.lineWidth = 1.5;
    g.strokeRect(bx, 470, 134, 34);
    g.fillStyle = ok ? '#86efac' : '#94a3b8';
    g.font = '800 13px sans-serif';
    g.fillText((ok ? '✓ ' : '• ') + TESTS[id].short, bx + 10, 492);
    bx += 142;
  }

  // Footer
  g.fillStyle = '#9ec9ae';
  g.font = '600 14px sans-serif';
  g.fillText('ISSUED BY KHIDMAT CENTER · PAKISTAN DRIVING SIMULATOR', 60, 562);

  const a = document.createElement('a');
  a.download = 'pakistan-driving-license.png';
  a.href = c.toDataURL('image/png');
  a.click();
}

// ---- Physics & Collision ----
function stepPhysics(dt) {
  const spec = CAR_META[selectedCar];
  const throttle = (keys['KeyW'] || keys['ArrowUp']) ? 1 : 0;
  const brake = (keys['KeyS'] || keys['ArrowDown']) ? 1 : 0;
  const handbrake = keys['Space'] ? 1 : 0;
  const steerInput = ((keys['KeyA'] || keys['ArrowLeft']) ? 1 : 0) - ((keys['KeyD'] || keys['ArrowRight']) ? 1 : 0);

  // Realistic steering: crisp turn-in, speed-dependent self-centering (wheels stay angled when stopped)
  const targetSteer = steerInput * spec.maxSteer;
  const speedAbs = Math.abs(car.speed);
  const steerRate = steerInput !== 0 ? 5.8 : (1.2 + Math.min(5.5, speedAbs * 1.15));
  car.steer += (targetSteer - car.steer) * Math.min(1, steerRate * dt);

  // Realistic acceleration, automatic idle creep in D/R, and progressive braking
  const dir = car.gear === 'D' ? 1 : car.gear === 'R' ? -1 : 0;
  if (handbrake) {
    car.speed *= Math.max(0, 1 - 12 * dt);
    if (Math.abs(car.speed) < 0.04) car.speed = 0;
  } else if (brake) {
    if (Math.abs(car.speed) > 0.12) {
      car.speed -= Math.sign(car.speed) * 11.5 * dt;
    } else {
      car.speed = 0;
    }
  } else if (throttle && dir !== 0) {
    const maxV = dir > 0 ? spec.maxSpeed : spec.maxSpeed * 0.55;
    // Smooth torque curve: gentle launch, tapers cleanly near top speed
    const ratio = THREE.MathUtils.clamp(Math.abs(car.speed) / maxV, 0, 1);
    const torque = spec.accel * (1.15 - 0.55 * ratio);
    car.speed += dir * torque * dt;
    car.speed = THREE.MathUtils.clamp(car.speed, -maxV, maxV);
  } else if (dir !== 0) {
    // Gentle automatic creep (~4.5 km/h) when off the brake, or coasting resistance if faster
    const creep = dir * 1.25;
    if (Math.abs(car.speed) > Math.abs(creep) && Math.sign(car.speed) === dir) {
      car.speed += (creep - car.speed) * Math.min(1, 2.4 * dt);
    } else {
      car.speed += (creep - car.speed) * Math.min(1, 1.8 * dt);
    }
  } else {
    // Neutral rolling resistance
    car.speed *= Math.max(0, 1 - 2.0 * dt);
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
  car.x = THREE.MathUtils.clamp(car.x, -25.5, 25.5);
  car.z = THREE.MathUtils.clamp(car.z, -20.5, 20.5);

  // Update 3D car transform + wheels + realistic body pitch/roll weight transfer
  if (car.view) {
    car.view.root.position.set(car.x, 0, car.z);
    car.view.root.rotation.y = car.yaw;
    const pitchTarget = brake ? (0.032 * Math.sign(car.speed || dir)) : throttle ? (-0.022 * dir) : 0;
    car.view.pivot.rotation.x = THREE.MathUtils.lerp(car.view.pivot.rotation.x, pitchTarget, Math.min(1, 9 * dt));
    car.view.pivot.rotation.z = THREE.MathUtils.lerp(car.view.pivot.rotation.z, -car.steer * car.speed * 0.012, Math.min(1, 9 * dt));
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

  // Real recorded car engine & road audio (per selected car model: mehran, alto, cultus, corolla, civic, city)
  const kmh = Math.abs(car.speed) * 3.6;
  const rpmNorm = THREE.MathUtils.clamp(0.17 + kmh * 0.015 + (throttle ? 0.18 : 0), 0.15, 0.95);
  sound.engine(rpmNorm, throttle ? 0.72 : 0, 'car', true, 0, 0, selectedCar);
  sound.road?.(kmh, (brake || handbrake) && kmh > 4 ? 0.35 : 0, 0, 0);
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

  const rules = diffNow();
  if (elapsed > rules.time) {
    const limit = rules.time >= 120 ? '2 minutes' : `${rules.time} seconds`;
    finishTest(false, `Failed. Time is up. This test must be finished within ${limit}.`);
    return;
  }
  if (!timeWarned && elapsed > rules.time - (rules.time > 60 ? 30 : 20)) {
    timeWarned = true;
    showToast(rules.time > 60 ? '30 seconds left' : '20 seconds left');
  }
  if (rules.speed && Math.abs(car.speed) > rules.speed) {
    finishTest(false, `Failed. Too fast. The real L-test is driven under ${Math.round(rules.speed * 3.6)} km/h.`);
    return;
  }
  if (rules.speed && !speedWarned && Math.abs(car.speed) > rules.speed * 0.82) {
    speedWarned = true;
    showToast(`Slow down. Limit is ${Math.round(rules.speed * 3.6)} km/h`);
  }
  if (!carInLane()) {
    finishTest(false, 'Failed. A wheel went over the yellow boundary line.');
    return;
  }
  const backLimit = rules.speed ? 0.18 : 0.3;
  if (!TESTS[activeTest].allowAdjust) {
    if (stage === 1 && car.speed < -backLimit) {
      finishTest(false, 'Failed. No reversing to correct during the forward drive.');
      return;
    }
    if (stage === 2 && car.speed > backLimit) {
      if (!revCorrecting) {
        revCorrections++;
        revCorrecting = true;
        if (revCorrections === 1) {
          showToast('1/1 forward correction used (Lahore Traffic Police rule) — now reverse!', true);
        } else {
          finishTest(false, 'Failed. Only 1 forward correction is allowed during the reverse.');
          return;
        }
      }
    } else if (stage === 2 && car.speed < -0.2) {
      revCorrecting = false;
    }
  }
  if (Math.abs(car.speed) > 0.3) {
    moved = true;
    stillTime = 0;
  } else if (moved) {
    stillTime += dt;
    const maxStill = TESTS[activeTest].allowAdjust ? Math.max(rules.hesitate, 14) : rules.hesitate;
    if (stillTime > maxStill) {
      finishTest(false, maxStill <= 4
        ? 'Failed. You stopped on the track. In the real exam you must keep moving.'
        : 'Failed. You stopped too long on the track.');
      return;
    }
  }

  // Stage boxes: the whole car (all four corners) must be stopped inside the paint.
  // Any gear counts once you are stopped — parking and shifting to N is a normal stop.
  const box = zones();
  const stopped = Math.abs(car.speed) < 0.25;

  if (activeTest === 'parallel') {
    if (stage === 1) {
      if (stopped && nudgeIfPartial(box.pullX1, box.pullZ1, box.pullX2, box.pullZ2, 'PULL UP')) reachEndBox();
    } else if (stage === 2) {
      if (stopped && nudgeIfPartial(box.bayX1, box.bayZ1, box.bayX2, box.bayZ2, 'PARKING BAY')) {
        finishTest(true, `Parallel Parking passed in ${hudTime.textContent}. Cleanly parked inside the bay!`);
      }
    }
  } else if (activeTest === 'bay') {
    if (stage === 1) {
      if (stopped && nudgeIfPartial(box.pullX1, box.pullZ1, box.pullX2, box.pullZ2, 'SETUP')) reachEndBox();
    } else if (stage === 2) {
      if (stopped && nudgeIfPartial(box.bayX1, box.bayZ1, box.bayX2, box.bayZ2, 'PARKING BAY')) {
        finishTest(true, `Reverse Bay Parking passed in ${hudTime.textContent}. Perfectly lined up!`);
      }
    }
  } else if (activeTest === 'slalom') {
    if (stopped && nudgeIfPartial(box.endX1, box.endZ1, box.endX2, box.endZ2, 'FINISH')) {
      finishTest(true, `S-Curve Slalom passed in ${hudTime.textContent}. Zero cones touched!`);
    }
  } else if (activeTest === 'threepoint') {
    if (stage === 1) {
      if (carInside(box.turnX1, box.turnZ1, box.turnX2, box.turnZ2)) reachEndBox();
    } else if (stage === 2) {
      const facingBack = Math.cos(car.yaw) < -0.72;
      if (stopped && nudgeIfPartial(box.endX1, box.endZ1, box.endX2, box.endZ2, 'EXIT')) {
        if (facingBack) {
          finishTest(true, `3-Point Turn passed in ${hudTime.textContent}. Clean 180° turnaround!`);
        } else if (elapsed > nudgeCooldown) {
          nudgeCooldown = elapsed + 2.5;
          showToast('You must be facing the OPPOSITE direction (180° turn) to finish!');
        }
      }
    }
  } else {
    if (stage === 1) {
      if (stopped && nudgeIfPartial(box.endX1, box.endZ1, box.endX2, box.endZ2, 'END')) reachEndBox();
    } else if (stage === 2) {
      if (stopped && nudgeIfPartial(box.startX1, box.startZ1, box.startX2, box.startZ2, 'START')) {
        finishTest(true, `L-Shape Test passed in ${hudTime.textContent}. No cones touched.`);
      }
    }
  }
}

// True when the whole car is inside. If only the centre is, tell the player instead of silently doing nothing.
let nudgeCooldown = 0;
function nudgeIfPartial(x1, z1, x2, z2, label) {
  if (carInside(x1, z1, x2, z2)) return true;
  const cIn = car.x > Math.min(x1, x2) && car.x < Math.max(x1, x2) && car.z > Math.min(z1, z2) && car.z < Math.max(z1, z2);
  if (cIn && elapsed > nudgeCooldown) {
    nudgeCooldown = elapsed + 2.5;
    showToast(`Almost — the WHOLE car must be inside the ${label} box`);
  }
  return false;
}

// Every wheel must stay inside the yellow boundary lines
function carInLane() {
  const rightX = Math.cos(car.yaw), rightZ = -Math.sin(car.yaw);
  const backX = Math.sin(car.yaw), backZ = Math.cos(car.yaw);
  const tight = selectedDiff === 'real';
  const ww = car.w * (tight ? 0.47 : 0.43), wl = car.l * (tight ? 0.44 : 0.36);
  const box = zones();

  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const x = car.x + rightX * sx * ww + backX * sz * wl;
      const z = car.z + rightZ * sx * ww + backZ * sz * wl;
      if (activeTest === 'parallel') {
        const inLane = x >= box.laneL && x <= box.laneR && z >= box.zTop && z <= box.zStart;
        const inBay = x >= box.laneR && x <= box.laneR + box.bayW && z >= -box.bayL / 2 && z <= box.bayL / 2;
        if (!inLane && !inBay) return false;
      } else if (activeTest === 'bay') {
        const inLane = x >= box.laneL && x <= box.laneR && z >= box.zTop && z <= box.zStart;
        const inBay = x >= box.laneR && x <= box.laneR + box.bayL && z >= -box.bayW / 2 && z <= box.bayW / 2;
        if (!inLane && !inBay) return false;
      } else if (activeTest === 'slalom') {
        if (z < box.zTop || z > box.zStart) return false;
        const cx = slalomCenterX(z);
        if (x < cx - box.sw || x > cx + box.sw) return false;
      } else if (activeTest === 'threepoint') {
        if (x < -box.rhw || x > box.rhw || z < box.zTop || z > box.zStart) return false;
      } else {
        const hw = trackW / 2;
        const zStart = 11.0, zTop = box.zTop, zInner = box.zInner, xEnd = box.xEnd;
        const inLeg = x >= -hw && x <= hw && z >= zTop && z <= zStart;
        const inArm = x >= Math.min(-hw, xEnd) && x <= Math.max(hw, xEnd) && z >= zTop && z <= zInner;
        if (!inLeg && !inArm) return false;
      }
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
    // Right-hand drive seat: wide real-window FOV, clear view over the hood, and natural head-turn into corners
    if (camera.fov !== 68) { camera.fov = 68; camera.updateProjectionMatrix(); }
    const e = driverEye();
    const lookX = -car.steer * 2.6; // gently look into the turn like a real driver
    camGoal.copy(carPoint(e.x, e.y + 0.06, e.z - 0.08));
    camTarget.copy(carPoint(e.x + lookX, e.y - 0.48, e.z - 10));
  } else {
    if (camera.fov !== 58) { camera.fov = 58; camera.updateProjectionMatrix(); }
    if (mode === 'chase') {
      const back = car.gear === 'R' ? -8.2 : 7.6;
      const lift = car.gear === 'R' ? 2.5 : 2.7;
      camGoal.set(car.x - fx * back, lift, car.z - fz * back);
      camTarget.set(car.x + fx * (car.gear === 'R' ? -3.5 : 4.2), 0.85, car.z + fz * (car.gear === 'R' ? -3.5 : 4.2));
    } else if (mode === 'hood') {
      camGoal.copy(carPoint(0, 1.05, -car.l * 0.42));
      camTarget.copy(carPoint(0, 0.85, -car.l * 0.42 - 12));
    } else {
      camGoal.set(car.x, 24, car.z + 1.5);
      camTarget.set(car.x, 0, car.z - 1.5);
    }
  }

  const lerp = locked ? 1 : 1 - Math.exp(-8 * dt);
  camera.position.lerp(camGoal, lerp);
  camera.lookAt(camTarget);

  // Animate steering wheel and live instrument cluster gauges in cabin view
  const targetWheelAng = car.steer * 1.9;
  wheelAngle += (targetWheelAng - wheelAngle) * Math.min(1, dt * 14);
  if (steerSpin) steerSpin.rotation.z = -wheelAngle;

  if (mode === 'cabin' && cabin) {
    const kmh = Math.abs(car.speed) * 3.6;
    const throttleOn = (keys['KeyW'] || keys['ArrowUp']) && car.gear !== 'N';
    const targetRpm = 0.85 + Math.min(5.2, kmh * 0.085) + (throttleOn ? 1.15 : 0);
    dashRpm += (targetRpm - dashRpm) * Math.min(1, dt * 6);
    if (dashCluster && (++dashFrame % 2 === 0)) {
      dashCluster.draw(kmh, dashRpm, car.gear, !!keys['Space'], dt * 2);
    }
  }

  // Wing mirrors sit just outside the real doors (the Cultus mesh is wider than its spec).
  // Looking almost straight back, the inner edge keeps a sliver of your own car like a real mirror.
  const gap = 0.28;
  const sideOut = bodyExt.x + gap;
  const mirrorY = Math.min(1.15, Math.max(0.9, bodyExt.top * 0.7));
  const frontFwd = Math.max(0.45, bodyExt.z * 0.2);
  const backLook = 8;
  const aimOut = 0.7;

  camLeftMirror.position.set(
    car.x - rx * sideOut + fx * frontFwd,
    mirrorY,
    car.z - rz * sideOut + fz * frontFwd
  );
  camLeftMirror.lookAt(
    car.x - rx * (sideOut + aimOut) - fx * backLook,
    0.35,
    car.z - rz * (sideOut + aimOut) - fz * backLook
  );

  camRightMirror.position.set(
    car.x + rx * sideOut + fx * frontFwd,
    mirrorY,
    car.z + rz * sideOut + fz * frontFwd
  );
  camRightMirror.lookAt(
    car.x + rx * (sideOut + aimOut) - fx * backLook,
    0.35,
    car.z + rz * (sideOut + aimOut) - fz * backLook
  );

  // Rearview sits behind the real bumper so the Cultus hatch cannot fill it.
  const rearOut = bodyExt.z + 0.35;
  camRearMirror.position.set(
    car.x - fx * rearOut,
    Math.max(1.05, bodyExt.top * 0.82),
    car.z - fz * rearOut
  );
  camRearMirror.lookAt(
    car.x - fx * 12.0,
    0.52,
    car.z - fz * 12.0
  );
}

function renderMirrorViewport(cam, el) {
  const rect = el.getBoundingClientRect();
  if (rect.width < 4 || rect.height < 4) return;
  const w = window.innerWidth, h = window.innerHeight;
  const x = Math.round(rect.left + 4);
  const y = Math.round(h - rect.bottom + 4);
  const rw = Math.max(1, Math.round(rect.width - 8));
  const rh = Math.max(1, Math.round(rect.height - 8));
  cam.aspect = rw / rh;
  cam.updateProjectionMatrix();
  renderer.setViewport(x, y, rw, rh);
  renderer.setScissor(x, y, rw, rh);
  renderer.setScissorTest(true);
  renderer.render(scene, cam);
}

function renderMirrorTarget(cam, rt, aspect) {
  cam.aspect = aspect;
  cam.updateProjectionMatrix();
  renderer.setRenderTarget(rt);
  renderer.render(scene, cam);
}

const MIRROR_CAMS = { left: camLeftMirror, right: camRightMirror, rear: camRearMirror };

// How far the centre of a mirror glass sits from the middle of the main camera's picture:
// 0 = dead centre, 1 = on the screen edge, more = off screen (Infinity when behind the camera).
const _glassNdc = new THREE.Vector3();
const _glassEye = new THREE.Vector3();
function glassEdgeDistance(mesh) {
  mesh.updateWorldMatrix(true, false);
  if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
  mesh.geometry.boundingBox.getCenter(_glassNdc).applyMatrix4(mesh.matrixWorld);
  if (_glassEye.copy(_glassNdc).applyMatrix4(camera.matrixWorldInverse).z > 0) return Infinity;
  _glassNdc.project(camera);
  return Math.max(Math.abs(_glassNdc.x), Math.abs(_glassNdc.y));
}

// ---- Minimap ----
function drawMinimap() {
  const w = minimap.width, h = minimap.height;
  mctx.clearRect(0, 0, w, h);
  // L-Shape arm may run left (negative X), so shift the radar to keep the whole yard visible
  const ox = activeTest === 'lshape' ? (L_TURN_SIDE < 0 ? 25 : 12) : 16;
  const toX = (x) => (x + ox) * 4.7;
  const toY = (z) => (z + 15) * 5.2;
  const rect = (x1, z1, x2, z2) => mctx.fillRect(
    toX(Math.min(x1, x2)), toY(Math.min(z1, z2)),
    Math.abs(x2 - x1) * 4.7, Math.abs(z2 - z1) * 5.2
  );

  const box = zones();
  mctx.fillStyle = '#25382d';
  if (activeTest === 'parallel') {
    rect(box.laneL, box.zTop, box.laneR, box.zStart);
    rect(box.laneR, -box.bayL / 2, box.laneR + box.bayW, box.bayL / 2);
    mctx.fillStyle = 'rgba(59,130,246,0.45)'; rect(box.pullX1, box.pullZ1, box.pullX2, box.pullZ2);
    mctx.fillStyle = 'rgba(34,197,94,0.45)';  rect(box.bayX1, box.bayZ1, box.bayX2, box.bayZ2);
  } else if (activeTest === 'bay') {
    rect(box.laneL, box.zTop, box.laneR, box.zStart);
    rect(box.laneR, -box.bayW / 2, box.laneR + box.bayL, box.bayW / 2);
    mctx.fillStyle = 'rgba(59,130,246,0.45)'; rect(box.pullX1, box.pullZ1, box.pullX2, box.pullZ2);
    mctx.fillStyle = 'rgba(34,197,94,0.45)';  rect(box.bayX1, box.bayZ1, box.bayX2, box.bayZ2);
  } else if (activeTest === 'slalom') {
    mctx.beginPath();
    for (let i = 0; i <= 28; i++) {
      const z = box.zStart + (box.zTop - box.zStart) * (i / 28);
      const x = slalomCenterX(z) - box.sw;
      i === 0 ? mctx.moveTo(toX(x), toY(z)) : mctx.lineTo(toX(x), toY(z));
    }
    for (let i = 28; i >= 0; i--) {
      const z = box.zStart + (box.zTop - box.zStart) * (i / 28);
      const x = slalomCenterX(z) + box.sw;
      mctx.lineTo(toX(x), toY(z));
    }
    mctx.closePath();
    mctx.fill();
    mctx.fillStyle = 'rgba(34,197,94,0.45)';  rect(box.startX1, box.startZ1, box.startX2, box.startZ2);
    mctx.fillStyle = 'rgba(59,130,246,0.45)'; rect(box.endX1, box.endZ1, box.endX2, box.endZ2);
  } else if (activeTest === 'threepoint') {
    rect(-box.rhw, box.zTop, box.rhw, box.zStart);
    mctx.fillStyle = 'rgba(59,130,246,0.45)'; rect(box.turnX1, box.turnZ1, box.turnX2, box.turnZ2);
    mctx.fillStyle = 'rgba(34,197,94,0.45)';  rect(box.endX1, box.endZ1, box.endX2, box.endZ2);
  } else {
    const hw = trackW / 2;
    const zTop = box.zTop, zInner = box.zInner, xEnd = box.xEnd;
    rect(-hw, zTop, hw, 11);
    rect(-hw, zTop, xEnd, zInner);
    mctx.fillStyle = 'rgba(34,197,94,0.45)';  rect(box.startX1, box.startZ1, box.startX2, box.startZ2);
    mctx.fillStyle = 'rgba(59,130,246,0.45)'; rect(box.endX1, box.endZ1, box.endX2, box.endZ2);
  }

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
  if (document.activeElement && ['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) return;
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
document.getElementById('btn-next-test')?.addEventListener('click', () => {
  if (selectedMode === 'exam' && examIdx < TEST_ORDER.length - 1) {
    examIdx++;
    activeTest = TEST_ORDER[examIdx];
    resetTest();
  }
});
document.getElementById('btn-download-lic')?.addEventListener('click', downloadLicense);
document.getElementById('btn-theory-next')?.addEventListener('click', () => {
  if (theoryIdx < theoryQs.length - 1) {
    theoryIdx++;
    renderTheoryQuestion();
  } else {
    finishTheoryTest();
  }
});
document.getElementById('btn-theory-quit')?.addEventListener('click', () => {
  document.getElementById('theory-overlay').classList.add('hidden');
  startOverlay.classList.remove('hidden');
});

const driverNameInput = document.getElementById('driver-name-input');
const btnViewLicense = document.getElementById('btn-view-license');
if (driverNameInput) {
  driverNameInput.value = localStorage.getItem(STORAGE_NAME) || '';
  driverNameInput.addEventListener('input', () => {
    try { localStorage.setItem(STORAGE_NAME, driverNameInput.value.trim()); } catch {}
  });
}
if (btnViewLicense) {
  btnViewLicense.addEventListener('click', () => {
    startOverlay.classList.add('hidden');
    fillResult(true, '', true);
    resultOverlay.classList.remove('hidden');
  });
}

function syncTestBadges() {
  document.querySelectorAll('.test-opt').forEach(btn => {
    const t = btn.dataset.test;
    if (t === 'exam') btn.classList.toggle('passed', passedTests.size >= TEST_ORDER.length);
    else btn.classList.toggle('passed', passedTests.has(t));
  });
  if (btnViewLicense) btnViewLicense.classList.toggle('hidden', passedTests.size === 0);
}

document.querySelectorAll('.test-opt').forEach(btn => {
  btn.addEventListener('click', () => {
    if (mp.code && mp.id !== mp.hostId) { showToast('Only the room host can change the test'); return; }
    document.querySelectorAll('.test-opt').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    selectedMode = btn.dataset.test;
    activeTest = selectedMode === 'exam' ? TEST_ORDER[0] : selectedMode;
    syncRules();
    buildTrack();
    resetCarPose();
    if (mp.code && mp.id === mp.hostId) mpSend({ t: 'lt_cfg', test: activeTest, diff: selectedDiff });
  });
});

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

function syncRules() {
  const d = diffNow();
  const ol = document.getElementById('rules-list');
  if (!ol) return;
  const time = d.time >= 120 ? '2 minutes' : `${d.time} seconds`;
  if (selectedMode === 'exam') {
    ol.innerHTML = `
      <li>Start with the <b>Theory &amp; Sign Test</b> (8/10 to pass), then clear all <b>5 practical tests</b>: L-Shape → Parallel Parking → Reverse Bay → S-Curve → 3-Point Turn.</li>
      <li>Touch zero cones and stay inside the yellow lines. Limit is <b>${time}</b> per practical test.</li>
      <li>Pass all 6 exams to earn and download your official <b>Pakistan DLIMS Smart Driving License</b>!</li>`;
  } else if (activeTest === 'theory') {
    ol.innerHTML = `
      <li>Answer <b>10 multiple-choice questions</b> on Pakistani road signs and traffic rules.</li>
      <li>Score at least <b>8 / 10 (80%)</b> to pass the DLIMS Theory &amp; Sign Test.</li>
      <li>Instant feedback explains each rule after you answer.</li>`;
  } else if (activeTest === 'parallel') {
    ol.innerHTML = `
      <li>Drive forward in <b>D</b> into the blue <b>PULL UP</b> zone past the roadside bay.</li>
      <li>Press <b>E</b> for <b>R</b> and parallel park cleanly inside the green <b>PARK</b> bay (D/R adjustments allowed).</li>
      <li>One cone or crossing the yellow line fails. Limit is <b>${time}</b>.</li>`;
  } else if (activeTest === 'bay') {
    ol.innerHTML = `
      <li>Drive forward past the bay into the blue <b>SETUP</b> zone.</li>
      <li>Press <b>E</b> for <b>R</b> and reverse 90° into the green <b>BAY</b> (D/R adjustments allowed).</li>
      <li>One cone or crossing the yellow line fails. Limit is <b>${time}</b>.</li>`;
  } else if (activeTest === 'slalom') {
    ol.innerHTML = `
      <li>Drive forward in <b>D</b> weaving smoothly through the <b>S-Curve</b> cone corridor.</li>
      <li>Stop with the <b>whole car</b> inside the blue <b>FINISH</b> box. No reversing allowed.</li>
      <li>One cone or crossing the yellow line fails. Limit is <b>${time}</b>.</li>`;
  } else if (activeTest === 'threepoint') {
    ol.innerHTML = `
      <li>Drive forward into the blue <b>TURN 180°</b> zone.</li>
      <li>Use <b>D</b> &amp; <b>R</b> to turn around 180° without hitting cones, then stop in the green <b>EXIT</b> box facing the opposite way.</li>
      <li>One cone or crossing the yellow line fails. Limit is <b>${time}</b>.</li>`;
  } else {
    const hard = selectedDiff === 'real'
      ? `A stop longer than <b>${d.hesitate} seconds</b> fails. Cones are packed tight and the stop boxes are small.`
      : `A stop longer than <b>${d.hesitate} seconds</b> fails.`;
    ol.innerHTML = `
      <li>In <b>D</b>, drive the L forward. Stop with the <b>whole car</b> inside the blue <b>END BOX</b>.</li>
      <li>Press <b>E</b> for <b>R</b>. Reverse the same L. Stop with the <b>whole car</b> inside the green <b>START BOX</b>.</li>
      <li>One cone, the yellow line, or a correction the wrong way fails. ${hard} Limit is <b>${time}</b>.</li>`;
  }
}

document.querySelectorAll('.diff-opt').forEach(btn => {
  btn.addEventListener('click', () => {
    if (mp.code && mp.id !== mp.hostId) { showToast('Only the room host can change the track'); return; }
    document.querySelectorAll('.diff-opt').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    selectedDiff = btn.dataset.diff;
    syncRules();
    buildTrack();
    if (mp.code && mp.id === mp.hostId) mpSend({ t: 'lt_cfg', test: activeTest, diff: selectedDiff });
  });
});
syncRules();
syncTestBadges();

// ---- Multiplayer Driving Test Client ----
const mp = { ws: null, id: 0, hostId: 0, code: '', players: new Map(), rivals: new Map(), txT: 0 };

function mpConnect(onOpen) {
  if (mp.ws && mp.ws.readyState === 1) { onOpen(); return; }
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const ws = new WebSocket(`${proto}//${location.host}/ws`);
  mp.ws = ws;
  ws.addEventListener('open', onOpen);
  ws.addEventListener('error', () => showToast('Could not connect to multiplayer server'));
  ws.addEventListener('close', () => { mpResetUI(); });
  ws.addEventListener('message', (ev) => {
    let m;
    try { m = JSON.parse(ev.data); } catch { return; }
    if (m.t === 'lt_err') showToast(m.msg || 'Room error');
    else if (m.t === 'lt_welcome') {
      mp.id = m.id;
      mpSyncRoom(m);
    } else if (m.t === 'lt_room') {
      mpSyncRoom(m);
    } else if (m.t === 'lt_go') {
      if (m.test && TESTS[m.test]) { selectedMode = m.test; activeTest = m.test; }
      if (m.diff && DIFFS[m.diff]) selectedDiff = m.diff;
      mpSyncPlayers(m.players || []);
      initAudio();
      resetTest();
      mpRenderBoard();
    } else if (m.t === 'lt_st') {
      const p = mp.players.get(m.id);
      if (p) { p.stage = m.stage; p.status = m.status; p.time = m.time; }
      const rv = mp.rivals.get(m.id);
      if (rv) { rv.tx = m.x; rv.tz = m.z; rv.tyaw = m.yaw; rv.speed = m.speed; rv.seen = true; }
      mpRenderBoard();
    }
  });
}

function mpSend(obj) {
  if (mp.ws && mp.ws.readyState === 1) mp.ws.send(JSON.stringify(obj));
}

function mpSendState(status = 'driving') {
  if (!mp.code) return;
  mpSend({ t: 'lt_st', x: car.x, z: car.z, yaw: car.yaw, speed: car.speed, stage, status, time: elapsed });
  const me = mp.players.get(mp.id);
  if (me) { me.stage = stage; me.status = status; me.time = elapsed; mpRenderBoard(); }
}

function mpClearRivals() {
  for (const rv of mp.rivals.values()) if (rv.view?.root) scene.remove(rv.view.root);
  mp.rivals.clear();
}

function mpSyncPlayers(list) {
  mp.players.clear();
  const keep = new Set();
  for (const p of list) {
    mp.players.set(p.id, p);
    if (p.id === mp.id) continue;
    keep.add(p.id);
    if (!mp.rivals.has(p.id)) {
      try {
        const v = makeVehicle(p.car || 'mehran', p.color || '#f3f5f7');
        v.root.traverse((o) => {
          if (o.isMesh && o.material) {
            o.material = o.material.clone();
            o.material.transparent = true;
            o.material.opacity = 0.62;
          }
        });
        v.root.visible = false;
        scene.add(v.root);
        mp.rivals.set(p.id, { view: v, x: 0, z: 7.4, yaw: 0, tx: 0, tz: 7.4, tyaw: 0, speed: 0, seen: false });
      } catch {}
    }
  }
  for (const [id, rv] of mp.rivals) {
    if (!keep.has(id)) { if (rv.view?.root) scene.remove(rv.view.root); mp.rivals.delete(id); }
  }
}

function mpSyncRoom(m) {
  mp.code = m.code;
  mp.hostId = m.hostId;
  // Keep every player in the room on the exact same test and track difficulty
  let changed = false;
  if (m.test && TESTS[m.test] && activeTest !== m.test) {
    selectedMode = m.test;
    activeTest = m.test;
    document.querySelectorAll('.test-opt').forEach(b => b.classList.toggle('active', b.dataset.test === m.test));
    changed = true;
  }
  if (m.diff && DIFFS[m.diff] && selectedDiff !== m.diff) {
    selectedDiff = m.diff;
    document.querySelectorAll('.diff-opt').forEach(b => b.classList.toggle('active', b.dataset.diff === m.diff));
    changed = true;
  }
  if (changed && !running) { syncRules(); buildTrack(); resetCarPose(); }
  mpSyncPlayers(m.players || []);
  document.getElementById('mp-join-row')?.classList.add('hidden');
  document.getElementById('mp-room-info')?.classList.remove('hidden');
  const codeEl = document.getElementById('mp-room-code');
  if (codeEl) codeEl.textContent = m.code;
  const plEl = document.getElementById('mp-players');
  if (plEl) {
    plEl.innerHTML = [...mp.players.values()].map(p =>
      `<span class="mp-chip">${p.name}${p.id === mp.hostId ? ' ★' : ''}${p.id === mp.id ? ' (You)' : ''}</span>`
    ).join('');
  }
  mpRenderBoard();
}

function mpResetUI() {
  mp.code = '';
  mpClearRivals();
  mp.players.clear();
  document.getElementById('mp-join-row')?.classList.remove('hidden');
  document.getElementById('mp-room-info')?.classList.add('hidden');
  document.getElementById('mp-board')?.classList.add('hidden');
}

function mpRenderBoard() {
  const b = document.getElementById('mp-board');
  if (!b) return;
  if (!mp.code || !startOverlay.classList.contains('hidden')) { b.classList.add('hidden'); return; }
  b.classList.remove('hidden');
  const rows = [...mp.players.values()].map(p => {
    const cls = p.status === 'passed' ? 'passed' : p.status === 'failed' ? 'failed' : '';
    const txt = p.status === 'passed' ? `PASS ${p.time.toFixed(1)}s`
      : p.status === 'failed' ? 'FAILED'
      : `Stage ${p.stage || 1}`;
    return `<div class="mp-b-row"><span>${p.name}</span><span class="st ${cls}">${txt}</span></div>`;
  }).join('');
  b.innerHTML = `<b class="hdr">ROOM ${mp.code} · RIVALS</b>${rows}`;
}

function mpUpdateRivals(dt) {
  if (!mp.code) return;
  if (running && !testFinished) {
    mp.txT += dt;
    if (mp.txT >= 0.066) { mp.txT = 0; mpSendState('driving'); }
  }
  for (const rv of mp.rivals.values()) {
    if (!rv.seen) continue;
    rv.x += (rv.tx - rv.x) * Math.min(1, 12 * dt);
    rv.z += (rv.tz - rv.z) * Math.min(1, 12 * dt);
    let dy = rv.tyaw - rv.yaw;
    while (dy > Math.PI) dy -= Math.PI * 2;
    while (dy < -Math.PI) dy += Math.PI * 2;
    rv.yaw += dy * Math.min(1, 12 * dt);
    rv.view.root.visible = true;
    rv.view.root.position.set(rv.x, 0, rv.z);
    rv.view.root.rotation.y = rv.yaw;
  }
}

document.getElementById('btn-mp-create')?.addEventListener('click', () => {
  mpConnect(() => mpSend({ t: 'lt_create', name: getDriverName(), car: selectedCar, color: selectedColor, test: activeTest, diff: selectedDiff }));
});
document.getElementById('btn-mp-join')?.addEventListener('click', () => {
  const code = (document.getElementById('mp-code-input')?.value || '').trim().toUpperCase();
  if (code.length < 4) return showToast('Enter a 4-letter room code');
  mpConnect(() => mpSend({ t: 'lt_join', code, name: getDriverName(), car: selectedCar, color: selectedColor }));
});
document.getElementById('btn-mp-leave')?.addEventListener('click', () => {
  mpSend({ t: 'lt_leave' });
  mpResetUI();
});

btnStart.addEventListener('click', () => {
  initAudio();
  if (selectedMode === 'exam') {
    examIdx = 0;
    examTotalTime = 0;
    examTotalCones = 0;
    activeTest = TEST_ORDER[0];
  } else {
    activeTest = selectedMode;
  }
  if (mp.code) {
    if (mp.id === mp.hostId) {
      mpSend({ t: 'lt_start', test: activeTest, diff: selectedDiff });
    } else {
      showToast('Waiting for room host to start the test...');
    }
    return;
  }
  resetTest();
  mpRenderBoard();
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
  mpUpdateRivals(dt);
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

  // Live 3D Side & Rearview Mirrors (visible in all driving cameras when enabled)
  const showMirrors = mirrorsOn
    && startOverlay.classList.contains('hidden')
    && resultOverlay.classList.contains('hidden')
    && document.getElementById('theory-overlay').classList.contains('hidden')
    && !document.body.classList.contains('cine-on');
  mirrorsLayer.classList.toggle('hidden', !showMirrors);

  // IN CAR: the rearview feed goes onto the cabin's real mirror glass; the side mirrors
  // stay as the flat HUD panels on both edges (same style left and right).
  const glass = CAM_MODES[camIdx].id === 'cabin' ? cabinMirrors : null;
  const on3d = { left: false, right: false, rear: false };
  if (glass) {
    camera.updateMatrixWorld();
    for (const k of ['left', 'right', 'rear']) {
      const mesh = glass[k];
      if (!mesh) continue;
      mesh.material.color.setScalar(showMirrors ? 1 : 0.03);
      // Glass well inside the picture replaces its HUD frame; glass only peeking in at the edge still gets a live feed
      const edge = showMirrors ? glassEdgeDistance(mesh) : Infinity;
      on3d[k] = edge < 0.9;
      if (edge < 1.2) renderMirrorTarget(MIRROR_CAMS[k], mirrorTargets[k], k === 'rear' ? glass.rearAspect : glass.sideAspect);
    }
    renderer.setRenderTarget(null);
  }
  // IN CAR the side panels drop to window height, where the real wing mirrors sit
  mirrorsLayer.classList.toggle('cabin-view', !!glass);
  mirrorLeftEl.style.display = on3d.left ? 'none' : '';
  mirrorRightEl.style.display = on3d.right ? 'none' : '';
  mirrorCenterEl.style.display = on3d.rear ? 'none' : '';

  // Main viewport
  renderer.setScissorTest(false);
  renderer.setViewport(0, 0, window.innerWidth, window.innerHeight);
  renderer.render(scene, camera);

  if (showMirrors) {
    if (!on3d.left) renderMirrorViewport(camLeftMirror, mirrorLeftEl);
    if (!on3d.right) renderMirrorViewport(camRightMirror, mirrorRightEl);
    if (!on3d.rear) renderMirrorViewport(camRearMirror, mirrorCenterEl);
    renderer.setScissorTest(false);
  }
}

// ---- Boot ----
buildEnvironment();
buildYardWalls();
buildDemMountains().catch((err) => console.warn('[ltest] DEM mountains', err));
buildTrack();
applyCamMode();
loadTrackProps();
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
