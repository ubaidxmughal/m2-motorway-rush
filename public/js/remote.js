// Other players: buffered snapshot interpolation, name tags, crash poses.
import { seatVehicle, unseatVehicle } from './people.js'; // [people]
import * as THREE from 'three';
import { PLAYER_VEHICLES } from './config.js';
import { makeVehicle } from './vehicles.js';
import { setPlate } from './plates.js'; // [plates]
import { bendPoint } from './bend.js';
import { resetDamage } from './damage.js'; // [damage]
import { createRiderPivot } from './player.js';
import { applyLooks, fromNet, showLooks, tuneKey } from './tuning.js';
import { rollWheels } from './wheels.js'; // [wheels]

const DELAY = 120; // ms of interpolation delay
const _v = new THREE.Vector3();

// 3D arm + raised middle finger sticking out of the driver's window (+X RHD side)
export function attachWindowFinger(view) {
  if (!view?.pivot || view._finger) return view?._finger || null;
  const g = new THREE.Group();
  const skin = new THREE.MeshStandardMaterial({ color: 0xd8a07a, roughness: 0.72 });
  const sleeve = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.85 });
  // forearm sticking out along +X
  const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.048, 0.38, 8), sleeve);
  arm.rotation.z = Math.PI / 2;
  arm.position.set(0.16, 0, 0);
  g.add(arm);
  // fist
  const fist = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.09, 0.095), skin);
  fist.position.set(0.38, 0.01, 0);
  g.add(fist);
  // raised middle finger
  const finger = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.018, 0.13, 7), skin);
  finger.position.set(0.39, 0.115, 0);
  g.add(finger);

  const baseX = (view.w || 1.7) * 0.46;
  const baseY = (view.h || 1.45) * 0.64;
  const baseZ = -0.1;
  g.position.set(baseX, baseY, baseZ);
  g.visible = false;
  view.pivot.add(g);
  view._finger = { g, baseX, t: 0 };
  return view._finger;
}

export function tickWindowFinger(f, dt) {
  if (!f) return;
  if (f.t > 0) {
    f.t = Math.max(0, f.t - dt);
    const out = Math.min(1, f.t > 0.3 ? (2.2 - f.t) * 6 : f.t / 0.3);
    f.g.visible = true;
    f.g.position.x = f.baseX - 0.25 * (1 - out);
    f.g.rotation.z = Math.sin(f.t * 14) * 0.08;
  } else {
    f.g.visible = false;
  }
}

export class Remotes {
  constructor(scene, tagLayer) {
    this.scene = scene;
    this.tagLayer = tagLayer;
    this.map = new Map();
  }

  // players: lobby list; ids: who should be on the road
  sync(players, ids, myId) {
    const want = new Set(ids.filter((id) => id !== myId));
    for (const [id, e] of this.map) {
      if (!want.has(id)) this._remove(id, e);
    }
    for (const p of players) {
      if (!want.has(p.id)) continue;
      const e = this.map.get(p.id);
      if (e && (e.vehicle !== p.vehicle || e.color !== p.color || e.tk !== tuneKey(p.tune) + '|' + (p.tune?.pl ?? '') + (p.tune?.ps ?? ''))) this._remove(p.id, e);
      if (!this.map.has(p.id)) this._add(p);
      else this.map.get(p.id).name = p.name;
    }
  }

  _add(p) {
    const spec = PLAYER_VEHICLES[p.vehicle] || PLAYER_VEHICLES.corolla;
    const view = makeVehicle(spec.model, p.color);
    // their garage mods (validated by the server): rims, tint, stance, spoiler, underglow, stripes
    applyLooks(view, PLAYER_VEHICLES[p.vehicle] ? p.vehicle : 'corolla', fromNet(p.tune), p.color);
    if (p.tune?.pl) setPlate(view, { t: p.tune.pl, s: p.tune.ps }); // [plates]
    view.root.visible = false;
    this.scene.add(view.root);
    if (spec.kind !== 'bike' && spec.kind !== 'horse') seatVehicle(view, spec.model, [...String(p.id)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7), {}); // [people] (no seats on horse/bike) [horse]
    const rider = spec.kind === 'bike' ? createRiderPivot(view, spec.model === 'bike1000' || spec.model === 'h2rr', p.color) : spec.kind === 'horse' ? view.riderPivot : null; // [horse]
    const tag = document.createElement('div');
    tag.className = 'tag';
    const dot = document.createElement('i');
    dot.style.background = p.color;
    const nm = document.createElement('span');
    nm.textContent = p.name;
    tag.append(dot, nm);
    this.tagLayer.appendChild(tag);
    this.map.set(p.id, {
      id: p.id, name: p.name, vehicle: p.vehicle, color: p.color, tk: tuneKey(p.tune) + '|' + (p.tune?.pl ?? '') + (p.tune?.ps ?? ''), spec, view, rider, tag, nameEl: nm,
      finger: attachWindowFinger(view), fingerT: 0,
      buf: [], s: null, crashed: false, finished: false, hw: view.w / 2, hl: view.l / 2,
    });
  }
  showFinger(id) {
    const e = this.map.get(id);
    if (!e) return null;
    if (e.finger) e.finger.t = 2.2;
    e.fingerT = 2.2;
    return e;
  }
  _remove(id, e) {
    unseatVehicle(e.view); // [people]
    this.scene.remove(e.view.root);
    if (e.rider && e.rider.parent) e.rider.parent.remove(e.rider);
    e.tag.remove();
    this.map.delete(id);
  }
  clear() {
    for (const [id, e] of this.map) this._remove(id, e);
  }

  push(arr) {
    const e = this.map.get(arr[0]);
    if (!e) return;
    const s = arr.slice(1); // [ts, x, y, z, yaw, pitch, roll, speed, flags, rx, ry, rz, rrx, rrz]
    const last = e.buf[e.buf.length - 1];
    if (last && s[0] <= last[0]) return;
    e.buf.push(s);
    if (e.buf.length > 40) e.buf.shift();
  }

  // returns list of events (crash transitions) for effects
  update(renderNow) {
    const events = [];
    const t = renderNow - DELAY;
    for (const e of this.map.values()) {
      const b = e.buf;
      if (!b.length) continue;
      let a = b[0], c = null;
      for (let i = b.length - 1; i >= 0; i--) {
        if (b[i][0] <= t) {
          a = b[i];
          c = b[i + 1] || null;
          break;
        }
      }
      let s;
      if (c) {
        const f = (t - a[0]) / (c[0] - a[0]);
        s = a.map((v, k) => (k === 8 ? a[8] : v + (c[k] - v) * f));
      } else {
        s = a.slice();
        const ex = Math.min(0.5, Math.max(0, (t - a[0]) / 1000));
        if (!(a[8] & 1)) s[3] -= a[7] * ex;
      }
      const flags = s[8];
      const crashed = !!(flags & 1);
      if (crashed && !e.crashed) events.push({ type: 'crash', e, x: s[1], z: s[3] });
      if (e.crashed && !crashed) resetDamage(e.view); // [damage] respawned: fresh car
      e.crashed = crashed;
      showLooks(e.view, !crashed);
      e.finished = !!(flags & 16);
      e.nitro = !!(flags & 2);
      e.braking = !!(flags & 4);
      e.s = s;
      e.x = s[1];
      e.z = s[3];
      e.speed = s[7];
      e.yaw = s[4];
      const v = e.view;
      v.root.visible = flags & 8 ? Math.floor(renderNow / 100) % 2 === 0 : true;
      e.visible = v.root.visible;
      v.root.position.set(s[1], crashed ? s[2] - v.h / 2 : 0, s[3]);
      v.root.rotation.set(0, s[4], 0);
      v.pivot.rotation.set(s[5], 0, s[6]);
      v.shadow.position.y = 0.035 - (crashed ? s[2] - v.h / 2 : 0);
      if (v.wheels) { // [wheels] roll at the synced speed; front wheels follow the synced heading (≈ steering)
        const dtw = Math.min(0.1, Math.max(0.001, (renderNow - (e.lastWheel || renderNow)) / 1000));
        e.lastWheel = renderNow;
        rollWheels(v, crashed ? null : s[7], dtw, crashed ? 0 : Math.max(-0.45, Math.min(0.45, s[4] * 2.2)));
      }
      if (v.tick) { // [horse] gait animation from the replicated speed
        const dtv = Math.min(0.1, Math.max(0.001, (renderNow - (e.lastRender || renderNow)) / 1000));
        e.lastRender = renderNow;
        v.tick(dtv, crashed ? 0 : s[7], { lean: s[6], nitroOn: e.nitro, crashed });
      }
      if (e.finger) {
        const dtf = Math.min(0.1, Math.max(0.001, (renderNow - (e.lastFinger || renderNow)) / 1000));
        e.lastFinger = renderNow;
        tickWindowFinger(e.finger, dtf);
        if (e.fingerT > 0) {
          e.fingerT = Math.max(0, e.fingerT - dtf);
          e.nameEl.textContent = e.fingerT > 0 ? `${e.name} 🖕` : e.name;
        }
      }
      if (e.rider) {
        e.rider.userData.thrown = crashed && s[10] !== 0; // [horse]
        if (crashed && s[10] !== 0) {
          if (e.rider.parent !== this.scene) this.scene.attach(e.rider);
          e.rider.position.set(s[9], s[10], s[11]);
          e.rider.rotation.set(s[12], 0, s[13]);
        } else if (v.resetRider) {
          if (e.rider.parent !== v.seat) v.resetRider(); // [horse]
        } else if (e.rider.parent !== v.model) {
          v.model.add(e.rider);
          e.rider.position.set(0, 1.2, 0);
          e.rider.rotation.set(0, 0, 0);
        }
      }
    }
    return events;
  }

  // name tags, projected through the same road bend as the shader (call after the camera moved)
  tags(camera, width, height) {
    for (const e of this.map.values()) {
      if (!e.s) {
        e.tag.style.display = 'none';
        continue;
      }
      const s = e.s, v = e.view;
      _v.set(s[1], (e.crashed ? s[2] : 0) + v.h + 0.7, s[3]);
      const dist = camera.position.distanceTo(_v);
      bendPoint(_v, camera.position.z);
      _v.project(camera);
      if (_v.z > 1 || dist > 450 || !e.visible) e.tag.style.display = 'none';
      else {
        e.tag.style.display = '';
        e.tag.style.transform = `translate(${((_v.x + 1) / 2) * width}px, ${((1 - _v.y) / 2) * height}px) translate(-50%, -100%)`;
        e.tag.style.opacity = String(Math.max(0.35, 1 - dist / 450));
      }
    }
  }

  leader() {
    let best = null;
    for (const e of this.map.values()) if (e.s && (!best || e.z < best.z)) best = e;
    return best;
  }
}
