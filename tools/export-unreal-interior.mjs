#!/usr/bin/env node
// [unreal] Export the web game's ready-made right-hand-drive interior (public/models/interior/rhd_interior.glb, a Corolla
// E180 cabin) for Unreal: meshopt decoded, node transforms baked, mirrored like cockpit.js (scale z -1: forward -> -Z,
// steering wheel on the right). Writes two files to SourceAssets/Models/web/: rhd_cabin.glb (everything but the steering
// wheel, car frame: metres, ground at y = 0) and rhd_wheel.glb (the steering wheel, re-centred on its hub).
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Logger, NodeIO, getBounds } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { cloneDocument, dequantize, prune, transformMesh } from '@gltf-transform/functions';
import { MeshoptDecoder } from 'meshoptimizer';
import sharp from 'sharp';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'Unreal/M2MotorwayRush/SourceAssets/Models/web');
await MeshoptDecoder.ready;
const io = new NodeIO().setLogger(new Logger(Logger.Verbosity.ERROR)).registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
const doc = await io.read(path.join(ROOT, 'public/models/interior/rhd_interior.glb'));
await doc.transform(dequantize());
// Unreal reads no WebP: re-encode those textures as PNG
for (const t of doc.getRoot().listTextures()) if (t.getMimeType() === 'image/webp') {
  t.setImage(new Uint8Array(await sharp(Buffer.from(t.getImage())).png().toBuffer())).setMimeType('image/png');
  if (t.getURI()) t.setURI(t.getURI().replace(/\.webp$/i, '.png'));
}
for (const e of doc.getRoot().listExtensionsUsed()) if (['EXT_meshopt_compression', 'KHR_mesh_quantization', 'EXT_texture_webp'].includes(e.extensionName)) e.dispose();

// bake every node's world matrix (then the mirror) into its mesh
const scene = doc.getRoot().listScenes()[0];
const MIR = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1];
const mul = (a, b) => { const o = new Array(16).fill(0); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k]; return o; };
const isWheel = (n) => /steering_wheel/i.test(n);
for (const node of doc.getRoot().listNodes().filter((n) => n.getMesh())) {
  const mesh = node.getMesh();
  let wheel = false;
  for (let p = node; p; p = p.getParentNode()) if (isWheel(p.getName())) wheel = true;
  const own = mesh.listParents().filter((p) => p.propertyType === 'Node').length > 1 ? mesh.clone() : mesh;
  transformMesh(own, mul(MIR, node.getWorldMatrix()));
  node.setMesh(null);
  scene.addChild(doc.createNode((wheel ? 'WHEEL_' : '') + (node.getName() || mesh.getName())).setMesh(own));
}
for (let i = 0; i < 3; i++) for (const node of doc.getRoot().listNodes()) if (!node.getMesh() && !node.listChildren().length) node.dispose();

// wheel centre + axis from the rim (M_Steering_wheel): centre = bbox centre, axis = least-spread direction
const rim = doc.getRoot().listNodes().find((n) => /WHEEL_.*M_Steering_wheel/i.test(n.getName()));
const pts = [];
for (const p of rim.getMesh().listPrimitives()) { const a = p.getAttribute('POSITION'); for (let i = 0; i < a.getCount(); i++) pts.push(a.getElement(i, [])); }
const b = getBounds(rim); const C = b.min.map((v, i) => (v + b.max[i]) / 2);
const cov = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
for (const q of pts) for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) cov[i][j] += (q[i] - C[i]) * (q[j] - C[j]);
let v = [0.3, 0.3, 0.9]; // inverse power iteration for the smallest eigenvector
const inv = (m) => { const [a, b2, c] = m[0], [d, e, f] = m[1], [g, h, k] = m[2]; const A = e * k - f * h, B = -(d * k - f * g), Cc = d * h - e * g; const det = a * A + b2 * B + c * Cc; return [[A / det, -(b2 * k - c * h) / det, (b2 * f - c * e) / det], [B / det, (a * k - c * g) / det, -(a * f - c * d) / det], [Cc / det, -(a * h - b2 * g) / det, (a * e - b2 * d) / det]]; };
const I = inv(cov);
for (let it = 0; it < 50; it++) { v = [0, 1, 2].map((r) => I[r][0] * v[0] + I[r][1] * v[1] + I[r][2] * v[2]); const l = Math.hypot(...v); v = v.map((x) => x / l); }
if (v[2] < 0) v = v.map((x) => -x); // towards the driver (+Z is backwards)
const r = Math.max(b.max[0] - b.min[0], b.max[1] - b.min[1]) / 2;
console.log('wheel centre', C.map((x) => x.toFixed(4)).join(', '), ' axis', v.map((x) => x.toFixed(4)).join(', '), ' rim radius ~', r.toFixed(3));

const wheelDoc = cloneDocument(doc), cabinDoc = cloneDocument(doc);
for (const n of wheelDoc.getRoot().listNodes()) if (n.getMesh() && !n.getName().startsWith('WHEEL_')) n.setMesh(null);
for (const n of wheelDoc.getRoot().listNodes()) if (n.getMesh()) transformMesh(n.getMesh(), [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -C[0], -C[1], -C[2], 1]);
for (const n of cabinDoc.getRoot().listNodes()) if (n.getMesh() && n.getName().startsWith('WHEEL_')) n.setMesh(null);
for (const [d, f] of [[cabinDoc, 'rhd_cabin.glb'], [wheelDoc, 'rhd_wheel.glb']]) {
  await d.transform(prune());
  await io.write(path.join(OUT, f), d);
  const bb = getBounds(d.getRoot().listScenes()[0]);
  console.log(f, 'bounds', bb.min.map((x) => x.toFixed(3)).join(','), '|', bb.max.map((x) => x.toFixed(3)).join(','));
}
