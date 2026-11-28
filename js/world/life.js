// The city moving at dusk, as in the app (BmetSim/App/World/Life.swift and Arizona.animate): traffic stopping
// and going at the lights, the ambulance pulling up to the emergency doors, the helicopter on its pad,
// people walking, the plane crossing and the tower's beacons blinking. The routes, speeds and timings come
// from world/world.json, written by the app's export, and the parts are found in the 3D file by name.

import { Vector3, Quaternion, Color, MeshBasicMaterial } from "three";
import { v3 } from "./geometry.js";

const Z = new Vector3(0, 0, 1);
const UPY = new Vector3(0, 1, 0);

export class Life {
  constructor(info) {
    this.info = info;
    this.time = 0;
    this.lanes = info.lanes.map((l) => ({ start: v3(l.start), dir: v3(l.dir), length: l.length, stops: l.stops }));
    this.cars = [];
    this.signals = [];
    this.bar = [];
    this.walkers = [];
    this.route = info.ambulance.route.map(v3);
    this.durations = info.ambulance.durations;
    this.pad = v3(info.heli.pad);
    this.away = v3(info.heli.away);
  }

  /** Finds the moving parts in a loaded piece of the world (the hospital block first, the far city later). */
  adopt(root) {
    const info = this.info;
    const byName = new Map();
    root.traverse((o) => { if (o.name) byName.set(o.name, o); });
    // three.js drops the dots and colons from names it loads; look both ways.
    const find = (name) => byName.get(name) ?? byName.get(name.replace(/[.:]/g, ""));
    const moving = [];

    info.cars.forEach((c, i) => {
      const node = find(`car.${i}`);
      if (!node) return;
      node.quaternion.setFromUnitVectors(Z, this.lanes[c.lane].dir);
      this.cars.push({ node, lane: c.lane, s: c.s, speed: c.cruise, cruise: c.cruise });
      moving.push(node);
    });

    // Each signal's three lamps get their own material so they can change color.
    info.signals.forEach((axis, i) => {
      const lamps = [0, 1, 2].map((k) => {
        const meshes = [];
        find(`signal.${i}.lamp.${k}`)?.traverse((o) => {
          if (o.isMesh) {
            o.material = new MeshBasicMaterial({ color: new Color(0x1a1a1e) });
            meshes.push(o);
          }
        });
        return meshes;
      });
      if (lamps.some((l) => l.length)) this.signals.push({ axis, lamps, state: [] });
    });

    this.ambulance ??= find("ambulance");
    if (this.ambulance) moving.push(this.ambulance);
    for (let k = 0; k < 4; k++) { const b = find(`ambulance.bar.${k}`); if (b) this.bar.push(b); }
    this.heli ??= find("heli");
    this.rotor ??= find("heli.rotor");
    this.beacon ??= find("heli.beacon");
    if (this.heli) moving.push(this.heli);

    info.walkers.forEach((w, i) => {
      const node = find(`walker.${i}`);
      if (!node) return;
      this.walkers.push({ node, start: v3(w.start), dir: v3(w.dir), length: w.length, speed: w.speed, phase: w.phase });
      moving.push(node);
    });

    this.plane ??= find("plane");
    this.beacons ??= find("beacons");
    if (this.plane) moving.push(this.plane);
    // These parts move every frame, so they (and everything under them) keep updating their matrices.
    for (const n of moving) n.traverse((o) => { o.matrixAutoUpdate = true; });
  }

  signalColor(signal, axis) {
    const cycle = this.info.cycle;
    const t = (this.time + signal * 6) % cycle;
    const mine = axis === 0 ? 0 : cycle / 2 + 1;
    const local = (t - mine + cycle) % cycle;
    if (local < 10) return 0;
    if (local < 12.5) return 1;
    return 2;
  }

  update(dt, worldTime) {
    dt = Math.min(dt, 1 / 20);
    this.time += dt;
    this.updateSignals();
    this.updateCars(dt);
    this.updateAmbulance();
    this.updateHelicopter(dt);
    this.updateWalkers();
    this.updateSky(worldTime);
  }

  updateSignals() {
    const colors = [0x6cf09a, 0xf2c14e, 0xff4a3a];
    for (const head of this.signals) {
      const c = this.signalColor(Math.floor(head.axis / 10), head.axis % 10);
      head.lamps.forEach((meshes, k) => {
        const on = (k === 0 && c === 2) || (k === 1 && c === 1) || (k === 2 && c === 0);
        const key = on ? c : 9;
        if (head.state[k] === key) return;
        head.state[k] = key;
        for (const m of meshes) m.material.color.setHex(on ? colors[c] : 0x1a1a1e);
      });
    }
  }

  updateCars(dt) {
    this.lanes.forEach((lane, l) => {
      const ids = this.cars.filter((c) => c.lane === l).sort((a, b) => b.s - a.s);
      ids.forEach((car, rank) => {
        let target = car.cruise;
        for (const stop of lane.stops) {
          const gap = stop.s - car.s;
          if (gap > 0 && gap < 40 && this.signalColor(stop.signal, stop.axis) !== 0) target = Math.min(target, Math.max(0, (gap - 1) * 0.45));
        }
        if (rank > 0) {
          let gap = ids[rank - 1].s - car.s;
          if (gap < 0) gap += lane.length;
          if (gap < 30) target = Math.min(target, Math.max(0, (gap - 7) * 0.6));
        }
        car.speed += (target - car.speed) * Math.min(1, dt * 1.8);
        car.s += car.speed * dt;
        if (car.s > lane.length) car.s -= lane.length;
        car.node.position.copy(lane.start).addScaledVector(lane.dir, car.s);
      });
    });
  }

  updateAmbulance() {
    const a0 = this.ambulance;
    if (!a0) return;
    const d = this.durations;
    const total = d.reduce((x, y) => x + y, 0) + 8;
    let t = this.time % total;
    let i = 0;
    while (i < d.length && t > d[i]) { t -= d[i]; i++; }
    if (i >= d.length) { a0.visible = false; return; }
    a0.visible = true;
    const a = this.route[i], b = this.route[i + 1];
    const f = t / d[i];
    const e = f * f * (3 - 2 * f);
    a0.position.copy(a).lerp(b, i === 0 || i === d.length - 1 ? f : e);
    const dir = b.clone().sub(a);
    if (i === 6 || i === 7) dir.negate();
    if (Math.hypot(dir.x, dir.z) > 0.01) {
      const flat = new Vector3(dir.x, 0, dir.z).normalize();
      const pitch = Math.atan2(dir.y, Math.hypot(dir.x, dir.z));
      a0.quaternion.setFromUnitVectors(Z, flat).multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -pitch));
    }
    const on = Math.floor(this.time * 6) % 2 === 0;
    this.bar.forEach((lamp, k) => { lamp.visible = (k % 2 === 0) === on; });
  }

  updateHelicopter(dt) {
    if (!this.heli) return;
    const pad = this.pad, away = this.away;
    const t = this.time % 70;
    let pos = pad.clone(), spin = 6;
    const flight = (g) => pad.clone().add(new Vector3(0, 18 * Math.min(1, g * 3), 0))
      .addScaledVector(away.clone().sub(pad), Math.max(0, (g - 0.25) / 0.75) ** 2);
    if (t < 20) spin = 3 + t * 0.4;
    else if (t < 34) { pos = flight((t - 20) / 14); spin = 14; }
    else if (t < 48) { pos = away.clone().add(new Vector3(0, 400, 0)); spin = 14; }
    else {
      const f = (t - 48) / 22;
      pos = flight(1 - f);
      spin = 14 - 8 * Math.max(0, f - 0.8) * 5;
    }
    this.heli.position.copy(pos);
    const heading = new Vector3(away.x - pad.x, 0, away.z - pad.z).normalize();
    this.heli.quaternion.setFromUnitVectors(Z, t > 20 && t < 48 ? heading : heading.clone().negate());
    this.rotor?.quaternion.multiply(new Quaternion().setFromAxisAngle(UPY, spin * dt));
    if (this.beacon) this.beacon.visible = this.time % 1.4 < 0.25;
  }

  updateWalkers() {
    for (const w of this.walkers) {
      const s = (this.time * w.speed + w.phase * w.length) % w.length;
      const step = this.time * w.speed * 3.2 + w.phase * 10;
      w.node.position.copy(w.start).addScaledVector(w.dir, s).add(new Vector3(0, Math.abs(Math.sin(step)) * 0.035, 0));
      const sway = new Quaternion().setFromAxisAngle(w.dir, Math.sin(step) * 0.04);
      w.node.quaternion.copy(sway.multiply(new Quaternion().setFromUnitVectors(Z, w.dir)));
    }
  }

  /** The plane crossing the sky and the beacons blinking (Arizona.animate in the app). */
  updateSky(time) {
    if (this.plane) {
      const period = 48;
      const t = (time % period) / period;
      const a = new Vector3(-575, 74, -170), b = new Vector3(-330, 12, -470);
      this.plane.position.copy(a).lerp(b, t);
      this.plane.visible = t < 0.97;
    }
    if (this.beacons) this.beacons.visible = time % 2.4 < 1.1;
  }
}
