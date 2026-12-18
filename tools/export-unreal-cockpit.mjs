#!/usr/bin/env node
// [unreal] First-person cockpit copy of the exported Corolla for Unreal.
//   node tools/export-unreal-cockpit.mjs
// Reads Unreal/M2MotorwayRush/SourceAssets/Models/web/corolla_hd.glb (written by export-unreal-models.mjs: plain floats,
// transforms baked, RHD mirrored, faces -Z, centred X/Z, bottom at Y = 0, original units) and, like public/js/cockpit.js
// _buildOwn / cutDisc for OWN_COCKPIT.corolla:
//   - removes the car's own static steering wheel (rim disc + spokes, hub + column): a triangle goes when its CENTROID is
//     inside (same test as cutDisc), so a turning wheel can replace it;
//   - makes the window glass clearer (baseColorFactor alpha 0.12, BLEND) for the driver's view.
// Writes .../web/corolla_cockpit.glb. corolla_hd.glb is not modified.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Logger, NodeIO, getBounds } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { prune } from '@gltf-transform/functions';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.join(ROOT, 'Unreal/M2MotorwayRush/SourceAssets/Models/web');
const IN = path.join(DIR, 'corolla_hd.glb');
const OUT = path.join(DIR, 'corolla_cockpit.glb');

// OWN_COCKPIT.corolla, web-frame metres (x right, y up, -z forward)
const WEB_LENGTH = 4.6; // vehicles dim.l for the corolla; models.js prepare(): s = dim.l / size.z
const CFG = { wheel: [0.315, 0.875, -0.535], r: 0.18, tilt: 0.42, cutR: 0.06, band: 0.11 };
const HUB_R = 0.07, COLUMN_BACK = 0.32; // cutDisc's hub/column constants (metres)

const io = new NodeIO().setLogger(new Logger(Logger.Verbosity.ERROR)).registerExtensions(ALL_EXTENSIONS);
const doc = await io.read(IN);
const root = doc.getRoot();

// ---------------------------------------------------------------- scale: web metres = exported units * k
const b = getBounds(root.listScenes()[0]);
const zLen = b.max[2] - b.min[2];
const k = WEB_LENGTH / zLen;
const U = (m) => m / k; // metres -> exported units
console.log(`bounds min ${b.min.map((v) => v.toFixed(3))} max ${b.max.map((v) => v.toFixed(3))}; Z length ${zLen.toFixed(4)} -> ${k.toFixed(5)} m/unit`);

const c = CFG.wheel.map(U);
const n = (() => { const v = [0, Math.sin(CFG.tilt), Math.cos(CFG.tilt)]; const l = Math.hypot(...v); return v.map((x) => x / l); })();
const r = U(CFG.r + CFG.cutR), band = U(CFG.band), hubR = U(HUB_R), colBack = U(COLUMN_BACK);
const inside = (x, y, z) => {
  const dx = x - c[0], dy = y - c[1], dz = z - c[2];
  const a = dx * n[0] + dy * n[1] + dz * n[2];
  const rad = Math.sqrt(Math.max(0, dx * dx + dy * dy + dz * dz - a * a));
  return (Math.abs(a) < band && rad < r) || (a < band && a > -colBack && rad < hubR); // rim/spokes, hub + column
};

// ---------------------------------------------------------------- cut the steering wheel
const xf = (m, x, y, z) => [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]];
const meshUsers = new Map(); // a mesh shared by several nodes would need one world matrix: check
for (const node of root.listNodes()) if (node.getMesh()) meshUsers.set(node.getMesh(), [...(meshUsers.get(node.getMesh()) || []), node]);
let removed = 0;
const byWhat = new Map();
for (const [mesh, nodes] of meshUsers) {
  if (nodes.length > 1) console.warn(`! mesh "${mesh.getName()}" used by ${nodes.length} nodes; using the first node's matrix`);
  const M = nodes[0].getWorldMatrix();
  for (const prim of mesh.listPrimitives()) {
    const pos = prim.getAttribute('POSITION');
    if (prim.getMode() !== 4 || !pos) continue;
    const idx = prim.getIndices(), cnt = idx ? idx.getCount() : pos.getCount();
    const keep = [], t = [0, 0, 0];
    let cut = 0;
    for (let i = 0; i < cnt; i += 3) {
      const tri = idx ? [idx.getScalar(i), idx.getScalar(i + 1), idx.getScalar(i + 2)] : [i, i + 1, i + 2];
      let sx = 0, sy = 0, sz = 0;
      for (const v of tri) { const w = xf(M, ...pos.getElement(v, t)); sx += w[0]; sy += w[1]; sz += w[2]; }
      if (inside(sx / 3, sy / 3, sz / 3)) { cut++; continue; }
      keep.push(...tri);
    }
    if (!cut) continue;
    removed += cut;
    const key = `mesh "${mesh.getName()}" / node "${nodes[0].getName()}" / material "${prim.getMaterial()?.getName() ?? '-'}"`;
    byWhat.set(`${key} (of ${cnt / 3})`, cut);
    if (!keep.length) { prim.dispose(); continue; }
    const maxIdx = keep.reduce((m, v) => (v > m ? v : m), 0);
    const arr = maxIdx > 65535 ? new Uint32Array(keep) : new Uint16Array(keep);
    // always a fresh index accessor (the old one may be shared); prune() drops the unused original
    prim.setIndices(doc.createAccessor().setType('SCALAR').setArray(arr).setBuffer(root.listBuffers()[0]));
  }
}
for (const mesh of root.listMeshes()) if (!mesh.listPrimitives().length) for (const node of meshUsers.get(mesh) || []) node.setMesh(null);

// ---------------------------------------------------------------- clearer glass
const GLASS = /glass|window|windscreen|windshield/i, LAMP = /lamp|light|lens/i;
const glassChanged = [];
for (const mat of root.listMaterials()) {
  const name = mat.getName() || '';
  if (LAMP.test(name)) continue;
  const alpha = mat.getBaseColorFactor()[3];
  if (GLASS.test(name) || (mat.getAlphaMode() === 'BLEND' && alpha < 0.6)) {
    const f = mat.getBaseColorFactor();
    glassChanged.push(`${name || '(unnamed)'}: alpha ${alpha.toFixed(3)} ${mat.getAlphaMode()} -> 0.12 BLEND`);
    mat.setBaseColorFactor([f[0], f[1], f[2], 0.12]).setAlphaMode('BLEND');
  }
}

await doc.transform(prune());
for (const e of root.listExtensionsUsed()) if (e.extensionName === 'EXT_meshopt_compression' || e.extensionName === 'KHR_mesh_quantization') e.dispose();
await io.write(OUT, doc);

console.log(`removed ${removed} steering-wheel triangles:`);
for (const [kk, v] of byWhat) console.log(`  ${v}  ${kk}`);
console.log(`glass materials changed (${glassChanged.length}):`);
for (const g of glassChanged) console.log(`  ${g}`);
console.log(`extensions used: ${root.listExtensionsUsed().map((e) => e.extensionName).join(', ') || '(none)'}`);
console.log(`wrote ${path.relative(ROOT, OUT)}`);
