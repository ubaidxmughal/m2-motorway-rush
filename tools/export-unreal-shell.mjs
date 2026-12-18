#!/usr/bin/env node
// [unreal] Body-only Corolla for first person: the exported corolla_hd.glb without its own interior, wheels and
// underbody, scaled to metres (4.6 m long, like the web game). Gives the RHD cabin (export-unreal-interior.mjs) its
// real roof, pillars, door frames, glass and bonnet. Same frame: forward -Z, right +X, ground at y = 0.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Logger, NodeIO, getBounds } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { prune, transformMesh } from '@gltf-transform/functions';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.join(ROOT, 'Unreal/M2MotorwayRush/SourceAssets/Models/web');
const io = new NodeIO().setLogger(new Logger(Logger.Verbosity.ERROR)).registerExtensions(ALL_EXTENSIONS);
const doc = await io.read(path.join(DIR, 'corolla_hd.glb'));
const DROP = /^(plastic_1|plastic_2|fabric_\d|screens_1|hooter|material|tire|calliper_\d|rim_badge)$/;
let dropped = 0;
for (const m of doc.getRoot().listMeshes()) for (const p of m.listPrimitives()) if (DROP.test(p.getMaterial()?.getName() || '')) { p.dispose(); dropped++; }
for (const mat of doc.getRoot().listMaterials()) if (mat.getName() === 'glass_1') mat.setBaseColorFactor([0.1, 0.1, 0.1, 0.12]);
await doc.transform(prune());
const b = getBounds(doc.getRoot().listScenes()[0]);
const k = 4.6 / (b.max[2] - b.min[2]);
for (const n of doc.getRoot().listNodes()) if (n.getMesh()) transformMesh(n.getMesh(), [k, 0, 0, 0, 0, k, 0, 0, 0, 0, k, 0, 0, 0, 0, 1]);
await io.write(path.join(DIR, 'corolla_shell.glb'), doc);
const bb = getBounds(doc.getRoot().listScenes()[0]);
console.log('dropped', dropped, 'primitives; scale', k.toFixed(4), 'bounds', bb.min.map((v) => v.toFixed(3)).join(','), '|', bb.max.map((v) => v.toFixed(3)).join(','));
