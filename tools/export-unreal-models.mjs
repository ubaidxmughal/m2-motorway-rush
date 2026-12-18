#!/usr/bin/env node
// [unreal] Export the web game's optimised vehicle GLBs for Unreal Engine (which cannot read EXT_meshopt_compression).
//   node tools/export-unreal-models.mjs [key ...] [--dropin]
// Reads public/models/<key>.glb (+ models.json), decodes meshopt, dequantizes to plain float accessors and drops the
// EXT_meshopt_compression / KHR_mesh_quantization extensions. Bakes the web game's orientation into the vertices exactly
// like public/js/models.js prepare(): yaw = rotateY (deg) or 180°, +90° more when rotateY is unset and the model is long
// along X; then "mirror" (vehicles.js: scale.x *= -1, LHD -> RHD) with the winding flipped. "drop" / "dropIn" are applied
// the same way as tools/optimize-models.mjs (on the raw axes, before turning). Result: vehicle faces -Z, +Y up,
// centred in X/Z, bottom at Y = 0, original units. Written to Unreal/M2MotorwayRush/SourceAssets/Models/web/<key>.glb.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Logger, NodeIO, getBounds } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { cloneDocument, dequantize, flatten, prune, transformMesh } from '@gltf-transform/functions';
import { MeshoptDecoder } from 'meshoptimizer';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(ROOT, 'public/models');
const OUT = path.join(ROOT, 'Unreal/M2MotorwayRush/SourceAssets/Models/web');
const KEYS = ['truck', 'tanker', 'mehran_hd', 'corolla_hd', 'alto', 'cultus', 'city', 'civic', 'coach', 'hilux', 'fortuner', 'landcruiser_hd', 'bolan', 'tractor'];
const argv = process.argv.slice(2);
const DRY_DROPIN = !argv.includes('--dropin');
const picked = argv.filter((a) => !a.startsWith('--'));
const keys = picked.length ? picked : KEYS;
fs.mkdirSync(OUT, { recursive: true });
await MeshoptDecoder.ready;
const io = new NodeIO().setLogger(new Logger(Logger.Verbosity.ERROR)).registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
const config = JSON.parse(fs.readFileSync(path.join(SRC, 'models.json'), 'utf8'));
const STRIP = new Set(['EXT_meshopt_compression', 'KHR_mesh_quantization']);

// ---------------------------------------------------------------- helpers
const xf = (m, [x, y, z]) => [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]];
const rotY = (a) => { const c = Math.cos(a), s = Math.sin(a); return [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1]; }; // column-major, same as three.js makeRotationY
const scaleM = (x, y, z) => [x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0, 0, 0, 0, 1];
const transM = (x, y, z) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
const meshNodes = (doc) => doc.getRoot().listNodes().filter((n) => n.getMesh());
const countTris = (doc) => doc.getRoot().listMeshes().reduce((a, m) => a + m.listPrimitives().reduce((b, p) => b + (p.getMode() === 4 ? (p.getIndices()?.getCount() ?? p.getAttribute('POSITION').getCount()) / 3 : 0), 0), 0);
let PROBES = null;
const applyAll = (doc, M) => { for (const n of meshNodes(doc)) transformMesh(n.getMesh(), M); if (PROBES) for (const list of Object.values(PROBES)) for (let i = 0; i < list.length; i++) list[i] = xf(M, list[i]); };

// same as optimize-models.mjs dropNamed: node, mesh or material name contains one of the strings
function dropNamed(doc, names) {
  const want = [].concat(names || []).map((n) => String(n).toLowerCase());
  if (!want.length) return [];
  const hit = (s) => want.some((n) => (s || '').toLowerCase().includes(n));
  const removed = new Set();
  for (const node of doc.getRoot().listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    if (hit(node.getName()) || hit(mesh.getName())) { removed.add(node.getName() || mesh.getName()); node.setMesh(null); continue; }
    for (const p of mesh.listPrimitives()) if (hit(p.getMaterial()?.getName())) { removed.add(p.getMaterial().getName()); p.dispose(); }
  }
  return [...removed];
}

// same as optimize-models.mjs dropIn: boxes are fractions of the scene bounds (raw axes); a connected piece lying
// wholly inside a box is removed
function dropIn(doc, boxes) {
  boxes = [].concat(boxes || []).filter((b) => Array.isArray(b) && b.length === 6);
  if (!boxes.length) return 0;
  const sb = getBounds(doc.getRoot().listScenes()[0]);
  const ext = [0, 1, 2].map((k) => Math.max(sb.max[k] - sb.min[k], 1e-9));
  const nrm = (v, k) => (v - sb.min[k]) / ext[k];
  let removed = 0; const mats = new Set();
  for (const node of doc.getRoot().listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    const M = node.getWorldMatrix();
    for (const prim of mesh.listPrimitives()) {
      const pos = prim.getAttribute('POSITION');
      if (prim.getMode() !== 4 || !pos) continue;
      const idx = prim.getIndices(), n = pos.getCount(), cnt = idx ? idx.getCount() : n;
      const W = new Float32Array(n * 3), seen = new Map(), rep = new Int32Array(n), t = [0, 0, 0];
      for (let i = 0; i < n; i++) {
        W.set(xf(M, pos.getElement(i, t)), i * 3);
        const k = `${W[i * 3].toFixed(5)},${W[i * 3 + 1].toFixed(5)},${W[i * 3 + 2].toFixed(5)}`;
        rep[i] = seen.get(k) ?? (seen.set(k, i), i);
      }
      const par = Int32Array.from({ length: n }, (_, i) => i);
      const find = (i) => { while (par[i] !== i) i = par[i] = par[par[i]]; return i; };
      const v = (i) => rep[idx ? idx.getScalar(i) : i];
      for (let i = 0; i + 2 < cnt; i += 3) { const r = find(v(i)); par[find(v(i + 1))] = r; par[find(v(i + 2))] = r; }
      const piece = new Map();
      for (let i = 0; i + 2 < cnt; i += 3) {
        const r = find(v(i));
        let o = piece.get(r);
        if (!o) piece.set(r, (o = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] }));
        for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) { const c = nrm(W[v(i + j) * 3 + k], k); if (c < o.min[k]) o.min[k] = c; if (c > o.max[k]) o.max[k] = c; }
      }
      const drop = new Set();
      for (const [r, o] of piece) if (boxes.some((b) => [0, 1, 2].every((k) => o.min[k] >= b[k] && o.max[k] <= b[k + 3]))) drop.add(r);
      if (!drop.size) continue;
      const keep = [];
      for (let i = 0; i + 2 < cnt; i += 3) if (!drop.has(find(v(i)))) keep.push(idx ? idx.getScalar(i) : i, idx ? idx.getScalar(i + 1) : i + 1, idx ? idx.getScalar(i + 2) : i + 2);
      removed += cnt / 3 - keep.length / 3; mats.add(prim.getMaterial()?.getName() || "?");
      const acc = doc.createAccessor().setType('SCALAR').setArray(n > 65535 ? new Uint32Array(keep) : new Uint16Array(keep));
      prim.setIndices(acc);
    }
  }
  return removed ? `${removed} tris [${[...mats].join(", ")}]` : 0;
}

// plates.js hides foreign plates baked into the models (debadge-models.mjs names them "licence_plate"): leave them out
const PLATE_RE = /licen[sc]e_?plate|number_?plate/i;
function dropPlates(doc) {
  const removed = [];
  for (const node of doc.getRoot().listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    if (PLATE_RE.test(node.getName())) { removed.push(node.getName()); node.setMesh(null); continue; }
    for (const p of mesh.listPrimitives()) if (PLATE_RE.test(p.getMaterial()?.getName() || '')) { removed.push(p.getMaterial().getName()); p.dispose(); }
  }
  return [...new Set(removed)];
}

// split-wheels.mjs made the wheels one skinned mesh; bake its rest pose (sum w * jointWorld * inverseBind) into the
// vertices and drop the skin so Unreal gets a plain static mesh (node names wheels_* are kept)
function bakeSkins(doc) {
  let count = 0;
  const mat = (a, b) => { const o = new Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3]; return o; };
  for (const node of doc.getRoot().listNodes()) {
    const skin = node.getSkin(), mesh = node.getMesh();
    if (!skin || !mesh) continue;
    const ibm = skin.getInverseBindMatrices();
    const J = skin.listJoints().map((j, i) => mat(j.getWorldMatrix(), ibm ? ibm.getElement(i, new Array(16)) : [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]));
    const own = mesh.listParents().filter((p) => p.propertyType === 'Node').length > 1 ? mesh.clone() : mesh;
    const done = new Set();
    for (const p of own.listPrimitives()) {
      const jo = p.getAttribute('JOINTS_0'), we = p.getAttribute('WEIGHTS_0');
      if (!jo || !we) continue;
      const attrs = ['POSITION', 'NORMAL', 'TANGENT'].map((s) => p.getAttribute(s));
      if (attrs.some((a) => a && done.has(a))) throw new Error('skinned vertex streams shared between primitives');
      const [pos, nor, tan] = attrs.map((a) => (a ? a.clone() : null));
      const ji = [0, 0, 0, 0], wi = [0, 0, 0, 0], t = [0, 0, 0, 0];
      for (let v = 0; v < pos.getCount(); v++) {
        jo.getElement(v, ji); we.getElement(v, wi);
        const M = new Array(16).fill(0);
        for (let k = 0; k < 4; k++) if (wi[k]) for (let e = 0; e < 16; e++) M[e] += wi[k] * J[ji[k]][e];
        pos.setElement(v, xf(M, pos.getElement(v, t)));
        for (const [a, n] of [[nor, 3], [tan, 4]]) {
          if (!a) continue;
          a.getElement(v, t);
          const x = M[0] * t[0] + M[4] * t[1] + M[8] * t[2], y = M[1] * t[0] + M[5] * t[1] + M[9] * t[2], z = M[2] * t[0] + M[6] * t[1] + M[10] * t[2], l = Math.hypot(x, y, z) || 1;
          a.setElement(v, n === 3 ? [x / l, y / l, z / l] : [x / l, y / l, z / l, t[3]]);
        }
      }
      p.setAttribute('POSITION', pos); if (nor) p.setAttribute('NORMAL', nor); if (tan) p.setAttribute('TANGENT', tan);
      [pos, nor, tan].forEach((a) => a && done.add(a));
      p.setAttribute('JOINTS_0', null).setAttribute('WEIGHTS_0', null);
    }
    node.setMesh(own).setSkin(null);
    // skinned mesh node transforms are ignored by glTF: make it identity at the scene root
    node.setTranslation([0, 0, 0]).setRotation([0, 0, 0, 1]).setScale([1, 1, 1]);
    const parent = node.getParentNode();
    if (parent) { parent.removeChild(node); doc.getRoot().listScenes()[0].addChild(node); }
    count++;
  }
  for (const s of doc.getRoot().listSkins()) s.dispose();
  return count;
}

// bake every node's world matrix into its own copy of the mesh; all mesh nodes end up as identity children of the scene
function bakeNodes(doc) {
  const scene = doc.getRoot().listScenes()[0];
  for (const node of meshNodes(doc)) {
    const mesh = node.getMesh();
    const M = node.getWorldMatrix();
    const own = mesh.listParents().filter((p) => p.propertyType === 'Node').length > 1 ? mesh.clone() : mesh;
    transformMesh(own, M);
    node.setMesh(null);
    scene.addChild(doc.createNode(node.getName() || mesh.getName()).setMesh(own));
  }
  // remove the now mesh-less hierarchy
  for (const node of doc.getRoot().listNodes()) if (!node.getMesh() && !node.listChildren().length && !node.getCamera() && !node.getSkin()) node.dispose();
  for (const node of doc.getRoot().listNodes()) if (!node.getMesh() && !node.listChildren().length) node.dispose();
}

// ---------------------------------------------------------------- main
async function exportKey(key) {
  const cfg = config[key] || {};
  const file = path.join(SRC, cfg.file || `${key}.glb`);
  PROBES = null;
  const doc = await io.read(file); // meshopt buffers are decoded on read
  const root = doc.getRoot();
  const notes = [];
  if (root.listAnimations().length) notes.push(`${root.listAnimations().length} animation(s) dropped`);
  for (const a of root.listAnimations()) a.dispose();

  await doc.transform(dequantize());
  for (const ext of root.listExtensionsUsed()) if (STRIP.has(ext.extensionName)) ext.dispose();
  // TANGENT is dropped: gltf-transform 4.5's transformMesh rotates tangents wrongly, and Unreal rebuilds them (MikkTSpace)
  let tangents = 0;
  for (const m of root.listMeshes()) for (const p of m.listPrimitives()) if (p.getAttribute('TANGENT')) { p.setAttribute('TANGENT', null); tangents++; }
  if (tangents) notes.push(`tangents removed on ${tangents} primitive(s)`);
  // facing evidence: the wheel joints split-wheels.mjs named (wheel_F* = front axle), tracked through the same transforms
  const probes = { F: [], R: [] };
  for (const s of root.listSkins()) for (const j of s.listJoints()) {
    const w = j.getWorldMatrix(), pt = [w[12], w[13], w[14]];
    if (/^wheel_?F/i.test(j.getName())) probes.F.push(pt); else if (/^wheel/i.test(j.getName())) probes.R.push(pt);
  }
  const skinned = bakeSkins(doc);
  if (skinned) notes.push(`${skinned} skinned wheel node(s) baked static`);

  // drop/dropIn were already applied by optimize-models.mjs before the wheels were split; re-applying is a no-op
  // check (by name), and dropIn is only re-applied with --dropin (later passes changed the pieces it would see)
  const named = dropNamed(doc, cfg.drop);
  const plates = dropPlates(doc);
  if (named.length) notes.push(`drop: ${named.join(', ')}`);
  if (plates.length) notes.push(`foreign plate (hidden in-game): ${plates.join(', ')}`);
  if (cfg.dropIn) {
    const inBoxes = DRY_DROPIN ? dropIn(cloneDocument(doc), cfg.dropIn) : dropIn(doc, cfg.dropIn);
    notes.push(DRY_DROPIN ? `dropIn would remove ${inBoxes} (already applied upstream; not re-applied)` : `dropIn: ${inBoxes}`);
  }

  await doc.transform(flatten());
  bakeNodes(doc);
  PROBES = probes;
  await doc.transform(prune());

  // orientation, as in models.js prepare()
  let yaw = cfg.rotateY != null ? (cfg.rotateY * Math.PI) / 180 : Math.PI;
  applyAll(doc, rotY(yaw));
  let b = getBounds(root.listScenes()[0]);
  if (cfg.rotateY == null && b.max[0] - b.min[0] > (b.max[2] - b.min[2]) * 1.15) { applyAll(doc, rotY(Math.PI / 2)); yaw += Math.PI / 2; }
  // [rhd] vehicles.js: obj.scale.x *= -1 (about the centred origin) — transformMesh flips the winding for det < 0
  if (cfg.mirror) applyAll(doc, scaleM(-1, 1, 1));
  b = getBounds(root.listScenes()[0]);
  applyAll(doc, transM(-(b.min[0] + b.max[0]) / 2, -b.min[1], -(b.min[2] + b.max[2]) / 2));
  b = getBounds(root.listScenes()[0]);

  const used = root.listExtensionsUsed().map((e) => e.extensionName);
  const out = path.join(OUT, `${key}.glb`);
  await io.write(out, doc);
  const size = b.max.map((v, k) => +(v - b.min[k]).toFixed(3));
  const avgZ = (l) => (l.length ? l.reduce((a, p) => a + p[2], 0) / l.length : NaN);
  const fz = avgZ(probes.F), rz = avgZ(probes.R);
  notes.unshift(probes.F.length ? `front wheels z ${fz.toFixed(2)} / rear ${rz.toFixed(2)} -> front at ${fz < rz ? '-Z' : '+Z (WRONG)'}` : 'no wheel joints');
  console.log(`${key.padEnd(15)} ${String(countTris(doc)).padStart(7)} tris  size ${size.join(' x ')}  yaw ${Math.round((yaw * 180) / Math.PI)}${cfg.mirror ? ' mirrored' : ''}  ext [${used.join(', ')}]${notes.length ? '  · ' + notes.join('; ') : ''}`);
}

for (const key of keys) {
  try { await exportKey(key); } catch (e) { console.error(`${key}: FAILED ${e.stack || e}`); process.exitCode = 1; }
}
