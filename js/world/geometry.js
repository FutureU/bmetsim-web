// The camera's math, ported line for line from the iPhone app so the browser flies the same way:
// FlightPath and FlightClock from BmetSim/Core/World/FlightPath.swift, WorldRect from BmetSim/App/World/Kit.swift.

import { Vector3, Quaternion } from "three";

export const v3 = (a) => new Vector3(a[0], a[1], a[2]);
const UP = new Vector3(0, 1, 0);

/** A rectangle standing in the world: a wall area, a sign, lettering on the sky. */
export class WorldRect {
  constructor(center, right, up, width, height) {
    this.center = center.clone();
    this.right = right.clone().normalize();
    this.up = up.clone().normalize();
    this.width = width;
    this.height = height;
  }

  static from(json) {
    return new WorldRect(v3(json.center), v3(json.right), v3(json.up), json.width, json.height);
  }

  static facingFront(center, width, height) {
    return new WorldRect(center, new Vector3(1, 0, 0), UP, width, height);
  }

  /** The side the rectangle faces, toward whoever reads it. */
  get normal() {
    return new Vector3().crossVectors(this.right, this.up).normalize();
  }

  get corners() {
    const r = this.right.clone().multiplyScalar(this.width / 2);
    const u = this.up.clone().multiplyScalar(this.height / 2);
    const c = this.center;
    return {
      tl: c.clone().sub(r).add(u),
      tr: c.clone().add(r).add(u),
      bl: c.clone().sub(r).sub(u),
      br: c.clone().add(r).sub(u),
    };
  }

  /** A part of this rectangle, in fractions of its size, measured from the top left. */
  sub(x, y, w, h) {
    const dx = (x + w / 2 - 0.5) * this.width, dy = (0.5 - (y + h / 2)) * this.height;
    const c = this.center.clone().addScaledVector(this.right, dx).addScaledVector(this.up, dy);
    return new WorldRect(c, this.right, this.up, this.width * w, this.height * h);
  }

  /** Moved off its surface toward the reader, so it never fights with the wall it sits on. */
  lifted(amount = 0.012) {
    return new WorldRect(this.center.clone().addScaledVector(this.normal, amount), this.right, this.up, this.width, this.height);
  }
}

/** Turns a vector about an axis by an angle (radians). */
export function rotate(v, axis, angle) {
  return v.clone().applyQuaternion(new Quaternion().setFromAxisAngle(axis.clone().normalize(), angle));
}

/** A camera position and the point it looks at. */
export const pose = (from, at) => ({ from: from.clone(), at: at.clone() });

// ---------- FlightPath ----------

function catmull(t, all, k) {
  let i = 1;
  while (i < all.length - 3 && t > k[i + 1]) i++;
  const p0 = all[i - 1], p1 = all[i], p2 = all[i + 1], p3 = all[i + 2];
  const t0 = k[i - 1], t1 = k[i], t2 = k[i + 1], t3 = k[i + 2];
  const lerp = (a, b, ta, tb) => a.clone().multiplyScalar((tb - t) / (tb - ta)).addScaledVector(b, (t - ta) / (tb - ta));
  const a1 = lerp(p0, p1, t0, t1), a2 = lerp(p1, p2, t1, t2), a3 = lerp(p2, p3, t2, t3);
  const b1 = lerp(a1, a2, t0, t2), b2 = lerp(a2, a3, t1, t3);
  return lerp(b1, b2, t1, t2);
}

/**
 * The camera's route between places: a smooth curve through the waypoints, measured by distance so the
 * camera's speed never jumps. Positions follow a centripetal Catmull-Rom curve; where it looks follows
 * a cubic Hermite curve over the same knots.
 */
export class FlightPath {
  constructor(rawPoints, rawLooks, startVelocity = new Vector3()) {
    const p = [], l = [];
    rawPoints.forEach((point, i) => {
      const look = i < rawLooks.length ? rawLooks[i] : rawLooks.at(-1) ?? point;
      if (p.length && p.at(-1).distanceTo(point) < 1e-3) {
        l[l.length - 1] = look;
        return;
      }
      p.push(point.clone());
      l.push(look.clone());
    });
    if (p.length === 1) { p.push(p[0].clone()); l.push(l[0].clone()); }
    this.points = p;
    this.looks = l;

    const first = p.length > 1 ? p[0].distanceTo(p[1]) : 0;
    if (startVelocity.length() > 0.5 && first > 1e-3) {
      this.before = p[0].clone().addScaledVector(startVelocity.clone().normalize(), -first);
    } else {
      this.before = p.length > 1 ? p[0].clone().multiplyScalar(2).sub(p[1]) : p[0].clone();
    }
    this.after = p.length > 1 ? p.at(-1).clone().multiplyScalar(2).sub(p.at(-2)) : p[0].clone();

    this.all = [this.before, ...p, this.after];
    const k = [0];
    for (let i = 1; i < this.all.length; i++) k.push(k[i - 1] + Math.max(1e-3, Math.sqrt(this.all[i].distanceTo(this.all[i - 1]))));
    this.knots = k;

    const rows = [];
    const t0 = k[1], t1 = k[k.length - 2];
    const samples = 1024;
    let s = 0;
    let previous = p[0];
    for (let n = 0; n <= samples; n++) {
      const t = t0 + (t1 - t0) * n / samples;
      const q = catmull(t, this.all, k);
      s += q.distanceTo(previous);
      previous = q;
      rows.push([t, s]);
    }
    this.table = rows;
    this.length = s;
  }

  /** Position and look point a fraction `u` of the way along by distance. */
  sample(u) {
    const t = this.parameter(Math.min(Math.max(u, 0), 1) * this.length);
    return { from: catmull(t, this.all, this.knots), at: this.look(t) };
  }

  /** The direction of travel at `u`, for the camera to look a little where it's going. */
  heading(u) {
    const a = this.sample(Math.max(0, u - 0.004)).from, b = this.sample(Math.min(1, u + 0.004)).from;
    const d = b.sub(a);
    return d.length() > 1e-5 ? d.normalize() : new Vector3();
  }

  /** Short hops take a second and a half, the longest about five. */
  static duration(length) {
    return Math.min(5, 1.1 + 0.25 * Math.sqrt(Math.max(length, 0)));
  }

  parameter(s) {
    const table = this.table;
    if (this.length <= 0) return table[0][0];
    let lo = 0, hi = table.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (table[mid][1] < s) lo = mid; else hi = mid;
    }
    const a = table[lo], b = table[hi];
    const f = b[1] > a[1] ? (s - a[1]) / (b[1] - a[1]) : 0;
    return a[0] + (b[0] - a[0]) * f;
  }

  look(t) {
    const looks = this.looks, knots = this.knots, n = looks.length;
    if (n <= 1) return looks[0].clone();
    let i = 0;
    while (i < n - 2 && t > knots[i + 2]) i++;
    const ta = knots[i + 1], tb = knots[i + 2];
    const tangent = (j) => {
      if (j === 0) return looks[1].clone().sub(looks[0]).divideScalar(knots[2] - knots[1]);
      if (j === n - 1) return looks[n - 1].clone().sub(looks[n - 2]).divideScalar(knots[n] - knots[n - 1]);
      return looks[j + 1].clone().sub(looks[j - 1]).divideScalar(knots[j + 2] - knots[j]);
    };
    const h = tb - ta;
    const x = Math.min(Math.max((t - ta) / h, 0), 1);
    const x2 = x * x, x3 = x2 * x;
    const h00 = 2 * x3 - 3 * x2 + 1, h10 = x3 - 2 * x2 + x, h01 = -2 * x3 + 3 * x2, h11 = x3 - x2;
    return looks[i].clone().multiplyScalar(h00)
      .addScaledVector(tangent(i), h10 * h)
      .addScaledVector(looks[i + 1], h01)
      .addScaledVector(tangent(i + 1), h11 * h);
  }
}

/** How far along its route the camera is: eases out of rest (or keeps its speed), glides, and settles. */
export class FlightClock {
  constructor(duration, startSpeed, length) {
    this.duration = Math.max(duration, 1e-3);
    this.length = length;
    const limit = 2.5 * length;
    this.startRate = Math.min(Math.max(startSpeed * this.duration, 0), limit);
  }

  progress(t) {
    if (this.length <= 1e-4) return 1;
    const x = Math.min(Math.max(t / this.duration, 0), 1);
    const x3 = x * x * x, x4 = x3 * x, x5 = x4 * x;
    const h1 = x - 6 * x3 + 8 * x4 - 3 * x5;
    const h5 = 10 * x3 - 15 * x4 + 6 * x5;
    return Math.min(Math.max((this.startRate * h1 + this.length * h5) / this.length, 0), 1);
  }
}
