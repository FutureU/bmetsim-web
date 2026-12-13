// The 3D world in the browser: the same hospital, campus and city the iPhone app builds (exported from it),
// a camera that flies between places the way the app's does, and the lettering standing in the scene.
// Ported from BmetSim/App/World/WorldController.swift. Stages: the street (exterior), the campus, a place.

import * as THREE from "three";
import { Vector3 } from "three";
import { WorldRect, FlightPath, FlightClock, v3, rotate, pose } from "./geometry.js";
import { loadWorldPart, loadWorldInfo } from "./load.js";
import * as L from "./lettering.js";
import { circuitTitle } from "../title.js";
import { monitorScreen } from "../screen.js";
import { Life } from "./life.js";
import { Bench } from "./bench.js";
import { LessonSession } from "./lesson.js";
import { benchHeader, stepLettering, mx450Screen, alarisScreen, lcd, stepCallouts } from "./benchlettering.js";
import { loadGlossary, loadSources, citation } from "../content.js";
import { load as loadStore, save as saveStore } from "../store.js";

const UP = new Vector3(0, 1, 0);
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches && !/[?&]motion=on\b/.test(location.search);
// For checking screens: ?instant skips the camera's flights.
const instant = /[?&]instant\b/.test(location.search);

export const sameStage = (a, b) => a.type === b.type && a.place === b.place && a.sim === b.sim;

/** The stage as a URL hash, so the browser's Back button steps out like the app's pinch. */
export function stageFromHash(hash = location.hash) {
  const h = hash.replace(/^#/, "");
  if (h === "campus") return { type: "campus" };
  if (h.startsWith("place/")) return { type: "place", place: h.slice(6) };
  if (h.startsWith("sim/")) return { type: "sim", sim: h.slice(4) };
  return { type: "exterior" };
}

export function hashFor(stage) {
  if (stage.type === "campus") return "#campus";
  if (stage.type === "place") return `#place/${stage.place}`;
  if (stage.type === "sim") return `#sim/${stage.sim}`;
  return "#";
}

export class World {
  /**
   * @param {HTMLElement} container  where the canvas and the lettering go
   * @param {object} options  { progress: Set of finished sim ids, onStage(stage), onReady(), onProgress(fraction), openSim(id) }
   */
  constructor(container, options = {}) {
    this.container = container;
    this.options = options;
    this.progress = options.progress ?? new Set();
    this.stage = { type: "exterior" };
    this.time = 0;
    this.flight = null;
    this.baseVelocity = new Vector3();
    this.sway = 1.2;
    this.campusGoal = { yaw: 0, pitch: 0, zoom: 1, slide: new THREE.Vector2() };
    this.campusNow = { yaw: 0, pitch: 0, zoom: 1, slide: new THREE.Vector2() };
    this.lookGoal = new THREE.Vector2();
    this.lookNow = new THREE.Vector2();
    this.panels = new Map();
    this.hiddenLabels = new Set();
    this.ready = false;
    this.orbitGoal = null;
    this.orbitNow = null;
    // Sims finished on this browser, for the ✓ on each room's list.
    this.progress = new Set(loadStore("bmetsim.completed") ?? []);
  }

  // ---------- Setup ----------

  async start() {
    const c = this.container;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, reversedDepthBuffer: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setClearColor(0x141a3a, 1);
    this.canvas = this.renderer.domElement;
    this.canvas.className = "w-canvas";
    this.canvas.setAttribute("aria-label", "A hospital campus at dusk");
    this.canvas.setAttribute("role", "img");
    this.layer = document.createElement("div");
    this.layer.className = "w-layer";
    const grain = document.createElement("div");
    grain.className = "w-grain";
    grain.style.backgroundImage = `url(${grainTile()})`;
    c.append(this.canvas, grain, this.layer);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(52, 1, 0.05, 2000);

    this.info = await loadWorldInfo();
    this.places = this.info.places.map((p) => this.makePlace(p));
    this.placeById = new Map(this.places.map((p) => [p.id, p]));
    this.hitBoxes = this.makeHitBoxes();

    this.resize();
    new ResizeObserver(() => this.resize()).observe(c);

    // The machines built on the 3D bench so far, and their lessons.
    const kinds = ["monitor", "pump"];
    const [glossary, sources, ...contents] = await Promise.all([
      loadGlossary(), loadSources(), ...kinds.map((k) => fetch(`content/${k}.json`).then((r) => r.json()))]);
    this.contents = Object.fromEntries(kinds.map((k, i) => [k, contents[i]]));
    this.monitorContent = this.contents.monitor;
    this.glossary = glossary;
    this.sources = sources;
    const core = await loadWorldPart("world/core.glb.gz", (f) => this.options.onProgress?.(f * 0.7));
    this.life = new Life(this.info.life);
    this.add(core);
    const bench = core.getObjectByName("workbench");
    if (bench && this.info.bench) {
      this.bench = new Bench(bench, this.info.bench);
      this.bench.onChange = () => this.renderBench();
    }
    this.makePanels();
    this.layout();
    this.current = this.poseFor(this.stage);
    this.target = this.poseFor(this.stage);
    this.applyVisibility(false);
    this.attachInput();
    this.ready = true;
    let last = performance.now();
    const frame = (now) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      this.tick(dt);
      this.renderer.render(this.scene, this.camera);
      this.updatePanels();
      this.raf = requestAnimationFrame(frame);
    };
    this.raf = requestAnimationFrame(frame);
    this.options.onReady?.();

    // The rest of the city arrives after, while you look at the hospital.
    loadWorldPart("world/city.glb.gz", (f) => this.options.onProgress?.(0.7 + f * 0.3))
      .then((city) => this.add(city))
      .catch(() => { /* the hospital still works without the far city */ });
  }

  add(root) {
    root.traverse((o) => {
      if (o.userData?.enabled === false) o.visible = false;
      if (o.isMesh) {
        o.matrixAutoUpdate = false;
        o.updateMatrix();
      }
    });
    this.scene.add(root);
    this.life?.adopt(root);
  }

  makePlace(p) {
    const origin = v3(p.origin);
    const q = new THREE.Quaternion().setFromAxisAngle(UP, p.yaw);
    const place = {
      ...p,
      origin,
      entries: this.info.entries.filter((e) => p.sections.includes(e.section)),
      world: (local) => v3(local).applyQuaternion(q).add(origin),
      worldDirection: (local) => v3(local).applyQuaternion(q),
      local: (world) => world.clone().sub(origin).applyQuaternion(q.clone().invert()),
      entranceRect: WorldRect.from(p.entrance),
      listRectW: WorldRect.from(p.listRect),
      backWallW: WorldRect.from(p.backWall),
    };
    place.keepInside = (world) => {
      const l = place.local(world);
      l.x = Math.min(2.7, Math.max(-2.7, l.x));
      l.y = Math.min(4.0, Math.max(0.5, l.y));
      l.z = Math.min(1.7, Math.max(-3.6, l.z));
      return place.world([l.x, l.y, l.z]);
    };
    place.isInside = (eye) => {
      const l = place.local(eye);
      return l.x > -3.05 && l.x < 3.05 && l.y > -0.1 && l.y < 4.5 && l.z > -4.05 && l.z < 2.05;
    };
    return place;
  }

  /** Invisible boxes over each entrance, as in the app's Campus.swift: tap one to go there. */
  makeHitBoxes() {
    return this.places.map((p) => {
      const e = p.entranceRect;
      const size = p.id === "room" ? [9, 7, 3] : [e.width + 3, e.height + 3, 3];
      const m = new THREE.Mesh(new THREE.BoxGeometry(...size));
      m.position.copy(e.center);
      m.quaternion.setFromAxisAngle(UP, p.yaw);
      m.updateMatrixWorld();
      m.userData.place = p.id;
      return m;
    });
  }

  resize() {
    const w = Math.max(1, this.container.clientWidth), h = Math.max(1, this.container.clientHeight);
    if (w === this.width && h === this.height) return;
    const first = !this.width;
    this.width = w;
    this.height = h;
    this.renderer?.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.fov = this.fov;
    this.camera.updateProjectionMatrix();
    if (!this.ready) return;
    if (this.stage.type === "sim" && this.orbitGoal) this.resetOrbit();
    this.layout();
    this.target = this.poseFor(this.stage);
    if (first || !this.flight) this.current = this.target;
    else this.startFlight([this.target], this.sway, this.flight.revealed ? 0 : this.flight.revealAt);
  }

  // ---------- Screen ----------

  get isOpen() { return this.width >= 600; }
  get aspect() { return this.width / Math.max(this.height, 1); }
  get fov() { return this.aspect < 1 ? 68 : 52; }
  get tanHalf() { return Math.tan(this.fov * Math.PI / 360); }
  get safeMargin() { return [0.97, 0.95]; }

  ppm(distance) { return this.height / (2 * distance * this.tanHalf); }

  /** Stands the camera square to a rectangle, far enough back that it fills the screen inside the margins. */
  frame(r, margin = [0.94, 0.94], yaw = 0, pitch = 0) {
    const d = Math.max(r.height / (2 * this.tanHalf * margin[1]), r.width / (2 * this.tanHalf * this.aspect * margin[0]));
    let direction = r.normal;
    if (yaw) direction = rotate(direction, r.up, yaw);
    if (pitch) direction = rotate(direction, new Vector3().crossVectors(r.up, direction).normalize(), pitch);
    return { pose: pose(r.center.clone().addScaledVector(direction, d), r.center), ppm: this.height / (2 * d * this.tanHalf) };
  }

  /** The opening shot: standing on the street, looking up at the tower. */
  get exteriorPose() {
    return this.isOpen ? pose(v3([36, 1.8, 98]), v3([2, 22, 0])) : pose(v3([26, 1.8, 104]), v3([4, 28, 0]));
  }

  /** The campus from above the northwest corner. */
  get campus() {
    return this.isOpen
      ? this.frame(WorldRect.facingFront(v3([-20, 20, 12]), 214, 56), this.safeMargin, 0.42, -0.2)
      : this.frame(WorldRect.facingFront(v3([2, 10, 0]), 96, 84), [0.95, 0.95], 0.42, -0.24);
  }

  campusPose(t) {
    const base = this.campus.pose;
    const pivot = base.at.clone().add(new Vector3(t.slide.x, 0, t.slide.y));
    const v = base.from.clone().sub(base.at);
    const flat = Math.hypot(v.x, v.z);
    const pitch = Math.min(1.35, Math.max(0.1, Math.atan2(v.y, flat) + t.pitch));
    const yaw = Math.atan2(v.z, v.x) + t.yaw;
    const d = v.length() * t.zoom;
    const from = pivot.clone().add(new Vector3(Math.cos(yaw) * Math.cos(pitch), Math.sin(pitch), Math.sin(yaw) * Math.cos(pitch)).multiplyScalar(d));
    from.y = Math.max(from.y, 8);
    return pose(from, pivot);
  }

  placeRect(p) {
    if (this.isOpen) return p.backWallW;
    const r = p.listRectW;
    return new WorldRect(r.center, r.right, r.up, r.width + 0.3, r.height + 0.3);
  }

  /** A room's framing, kept inside the room. */
  placePose(p) {
    const framed = this.frame(this.placeRect(p), this.safeMargin, 0, -0.1).pose;
    const from = p.local(framed.from), at = p.local(framed.at);
    const kept = p.local(p.keepInside(framed.from));
    if (kept.distanceTo(from) > 0.01) {
      from.copy(kept);
      const depth = from.z + 4;
      const half = depth * this.tanHalf * this.aspect * this.safeMargin[0];
      if (half < 3.05) {
        const shift = -3.05 + half;
        from.x = Math.max(-2.6, shift);
        at.x = from.x;
      }
    }
    return { pose: pose(p.world([from.x, from.y, from.z]), p.world([at.x, at.y, at.z])), distance: from.z + 4 };
  }

  approachPose(p) {
    return pose(v3(p.approach.from), v3(p.approach.at));
  }

  poseFor(stage) {
    if (stage.type === "campus") return this.campus.pose;
    if (stage.type === "place") return this.placePose(this.placeById.get(stage.place)).pose;
    if (stage.type === "sim") {
      if (this.canBench(stage.sim) && this.orbitGoal) return this.orbitPose(this.orbitGoal);
      const p = this.placeOfSim(stage.sim);
      return p ? this.placePose(p).pose : this.exteriorPose;
    }
    return this.exteriorPose;
  }

  placeOfSim(id) {
    const entry = this.info.entries.find((e) => e.id === id);
    return entry ? this.places.find((p) => p.sections.includes(entry.section)) : null;
  }

  /** A rectangle hanging in the air in front of a camera pose, at a spot on screen in fractions (0,0 top left). */
  skyRect(ps, x, y, width, height, distance) {
    const forward = ps.at.clone().sub(ps.from).normalize();
    const right = new Vector3().crossVectors(forward, UP).normalize();
    const up = new Vector3().crossVectors(right, forward);
    const halfH = distance * this.tanHalf, halfW = halfH * this.aspect;
    const cx = (x + width / 2) * 2 - 1, cy = 1 - (y + height / 2) * 2;
    const center = ps.from.clone().addScaledVector(forward, distance).addScaledVector(right, cx * halfW).addScaledVector(up, cy * halfH);
    return new WorldRect(center, right, up, width * 2 * halfW, height * 2 * halfH);
  }

  signRect(ps) {
    if (this.isOpen && this.aspect >= 1) return this.skyRect(ps, 0.06, 0.05, 0.46, 0.22, 400);
    if (this.isOpen) return this.skyRect(ps, 0.06, 0.04, 0.88, 0.17, 400);
    return this.skyRect(ps, 0.07, 0.06, 0.86, 0.13, 400);
  }

  // ---------- Lettering ----------

  get labels() {
    const room = this.placeById.get("room"), closet = this.placeById.get("closet"), depot = this.placeById.get("depot");
    return [
      { id: "label.room", anchor: room.entranceRect.center.clone().addScaledVector(room.worldDirection([0, 0, 1]), 17).add(v3([0, 2.5, 0])), size: [150, 40] },
      { id: "label.closet", anchor: closet.entranceRect.center.clone().add(v3([0, 11, 3])), size: [130, 40] },
      { id: "label.depot", anchor: depot.entranceRect.center.clone().add(v3([0, 7.5, 2])), size: [150, 40] },
      { id: "label.ancillary", anchor: v3([-84, 22, 46]), size: [190, 96] },
    ];
  }

  makePanels() {
    const go = (stage) => this.go(stage);
    const unit = WorldRect.facingFront(new Vector3(), 1, 1);
    const title = L.skyTitle();
    this.addPanel("title", unit, title);
    this.title = circuitTitle(title.querySelector(".circuit-title"), { reduceMotion });
    this.addPanel("sign", unit, L.hospitalSign());
    this.addPanel("directory", unit, L.directory(this.places, this.progress, go));
    for (const p of this.places) this.addPanel(`list.${p.id}`, p.listRectW, L.wallList(p, this.progress, go), { room: p.id });
    for (const id of ["room", "closet", "depot"]) this.addPanel(`label.${id}`, unit, L.placeLabel(this.placeById.get(id), this.progress, go));
    this.addPanel("label.ancillary", unit, L.buildingLabel("Ancillary building",
      ["emergency", "operating", "shop"].map((id) => this.placeById.get(id)), this.progress, go));

    // The patient monitor in the room runs live on its stand, as on the phone.
    const room = this.placeById.get("room");
    fetch("content/monitor.json").then((r) => r.json()).then((m) => {
      const screen = monitorScreen(m.states["monitor|"].screen);
      screen.el.classList.add("w-live-screen");
      const rect = new WorldRect(room.world([2.4, 1.9905, -3.5285]), room.worldDirection([1, 0, 0]), UP, 0.261, 0.163);
      this.addPanel("screen.monitor", rect, screen.el, { room: "room", size: [448, 280], decorative: true });
    }).catch(() => {});
  }

  addPanel(id, rect, content, { room = null, size = null, decorative = false } = {}) {
    const box = document.createElement("div");
    box.className = "w-panel";
    box.append(content);
    if (decorative) box.setAttribute("aria-hidden", "true");
    box.style.opacity = "0";
    box.inert = true;
    this.layer.append(box);
    const panel = { id, el: box, content, rect, room, shown: false, w: 1, h: 1 };
    this.panels.set(id, panel);
    if (size) this.sizePanel(panel, size[0], size[1]);
    return panel;
  }

  sizePanel(panel, w, h) {
    w = Math.max(1, Math.round(w));
    h = Math.max(1, Math.round(h));
    if (panel.w === w && panel.h === h) return;
    panel.w = w;
    panel.h = h;
    panel.el.style.width = `${w}px`;
    panel.el.style.height = `${h}px`;
    panel.el.style.setProperty("--h", `${h}px`);
    panel.el.style.setProperty("--w", `${w}px`);
    const wall = panel.content.classList?.contains("w-wall") ? panel.content : null;
    if (wall) L.fitWallList(wall, w, h);
    if (panel.id === "title") this.title?.measure();
  }

  place(id, rect, ppm) {
    const panel = this.panels.get(id);
    if (!panel) return;
    panel.rect = rect;
    this.sizePanel(panel, rect.width * ppm, rect.height * ppm);
  }

  /** Places every piece of lettering for the current screen size. */
  layout() {
    const ext = this.exteriorPose;
    const title = this.isOpen
      ? this.skyRect(ext, 0.05, 0.12, 0.42, 0.3, 120)
      : this.skyRect(ext, 0.08, 0.08, 0.84, 0.16, 120);
    this.place("title", title, this.ppm(120));
    const overview = this.campus.pose;
    this.place("sign", this.signRect(overview), this.ppm(400));
    this.place("directory", this.skyRect(overview, 0.08, 0.68, 0.84, 0.27, 60), this.ppm(60));
    const forward = overview.at.clone().sub(overview.from).normalize();
    const right = new Vector3().crossVectors(forward, UP).normalize();
    const up = new Vector3().crossVectors(right, forward);
    for (const label of this.labels) {
      const distance = label.anchor.clone().sub(overview.from).dot(forward);
      const scale = this.ppm(Math.max(distance, 1));
      this.place(label.id, new WorldRect(label.anchor, right, up, label.size[0] / scale, label.size[1] / scale), scale);
    }
    for (const p of this.places) this.place(`list.${p.id}`, p.listRectW.lifted(), this.ppm(this.placePose(p).distance));
    if (this.stage.type === "sim" && this.orbitGoal) this.layoutBench();
  }

  isVisible(id) {
    const s = this.stage;
    if (s.type === "exterior") return id === "title";
    if (s.type === "campus") return id === "sign" || (this.isOpen ? id.startsWith("label.") : id === "directory");
    if (s.type === "sim" && this.canBench(s.sim)) {
      const kind = this.benchKind ?? "monitor";
      const shown = ["sim.header", "sim.step", `sim.screen.${kind}`, ...this.info.bench[kind].displays.map((d) => `sim.${d}`)];
      return shown.includes(id);
    }
    const placeID = s.type === "place" ? s.place : this.placeOfSim(s.sim)?.id;
    return id === `list.${placeID}` || (id.startsWith("screen.") && this.panels.get(id)?.room === placeID);
  }

  applyVisibility(animated) {
    for (const [id, panel] of this.panels) {
      const show = this.isVisible(id);
      if (show === panel.shown) continue;
      panel.shown = show;
      panel.el.inert = !show;
      panel.el.style.transition = animated ? `opacity ${reduceMotion ? 0.15 : show ? 0.5 : 0.2}s ease` : "none";
      panel.el.style.opacity = show ? "1" : "0";
      if (show && id === "title") this.title?.restart();
    }
  }

  // ---------- Stages ----------

  go(stage) {
    if (sameStage(stage, this.stage)) return;
    // Sims open where they're ready: the monitor's on the 3D bench; others where the page says. The room stays put.
    if (stage.type === "sim" && !this.canBench(stage.sim) && this.options.openSim) {
      this.options.openSim(stage.sim);
      return;
    }
    history.pushState({ bmetsim: true, from: location.hash || "#" }, "", hashFor(stage) === "#" ? location.pathname + location.search : hashFor(stage));
    this.show(stage);
  }

  /** One level up: a sim to its room, a room out to the campus, the campus to the street. */
  up() {
    if (this.stage.type === "exterior") return;
    const s = this.stage;
    const next = s.type === "sim" ? { type: "place", place: this.placeOfSim(s.sim)?.id ?? "room" }
      : s.type === "place" ? { type: "campus" } : { type: "exterior" };
    // Came down from the place above: step back the way you came, so the browser's Back and this stay in step.
    if (history.state?.bmetsim && history.state.from === hashFor(next)) {
      history.back();
      return;
    }
    // Otherwise (opened straight to a place from a link, or arrived sideways): go up as a new step.
    this.go(next);
  }

  show(newStage) {
    if (sameStage(newStage, this.stage)) return;
    const old = this.stage;
    this.stage = newStage;
    this.hiddenLabels.clear();
    if (newStage.type === "campus") {
      this.campusGoal = { yaw: 0, pitch: 0, zoom: 1, slide: new THREE.Vector2() };
      this.campusNow = { yaw: 0, pitch: 0, zoom: 1, slide: new THREE.Vector2() };
    }
    if (newStage.type === "sim" && this.ready) {
      if (!this.canBench(newStage.sim)) { this.stage = old; this.options.openSim?.(newStage.sim); return; }
      this.startSim(newStage.sim);
    }
    this.options.onStage?.(newStage);
    if (!this.ready) return;
    this.layout();
    this.target = this.poseFor(newStage);
    const placeOf = (s) => (s.type === "place" ? s.place : s.type === "sim" ? this.placeOfSim(s.sim)?.id : null);
    const waypoints = [];
    const p = placeOf(old), q = placeOf(newStage);
    if (p && p !== q) waypoints.push(this.approachPose(this.placeById.get(p)));
    if (q && q !== p) waypoints.push(this.approachPose(this.placeById.get(q)));
    waypoints.push(this.target);
    for (const [id, panel] of this.panels) {
      if (panel.shown && !this.isVisible(id)) {
        panel.shown = false;
        panel.el.inert = true;
        panel.el.style.transition = "opacity 0.2s ease";
        panel.el.style.opacity = "0";
      }
    }
    this.startFlight(waypoints, this.sway, waypoints.length > 1 ? 0.82 : 0.62);
  }

  startFlight(waypoints, swayFrom, revealAt) {
    const start = this.current;
    const path = new FlightPath([start.from, ...waypoints.map((w) => w.from)], [start.at, ...waypoints.map((w) => w.at)], this.baseVelocity);
    const heading = path.heading(0);
    const startSpeed = Math.max(0, this.baseVelocity.dot(heading));
    const duration = reduceMotion || instant ? 0.01 : FlightPath.duration(path.length);
    this.flight = { path, clock: new FlightClock(duration, startSpeed, path.length), elapsed: 0, swayFrom, revealAt, revealed: false };
  }

  swaySize(stage) {
    if (reduceMotion) return 0;
    return { exterior: 1.2, campus: 3, place: 0.1, sim: 0.1 }[stage.type];
  }

  // ---------- Every frame ----------

  tick(dt) {
    this.time += dt;
    let base = pose(this.target.from, this.target.at);
    const f = this.flight;
    if (f) {
      const step = Math.min(dt, 1 / 30);
      f.elapsed += step;
      const u = f.clock.progress(f.elapsed);
      const s = f.path.sample(u);
      base = pose(s.from, s.at);
      const heading = f.path.heading(u);
      const w = 0.3 * Math.sin(Math.PI * u) ** 2;
      const ahead = base.at.clone().sub(base.from);
      if (heading.length() > 0 && ahead.length() > 1e-3 && w > 0.001) {
        const direction = ahead.clone().normalize().multiplyScalar(1 - w).addScaledVector(heading, w).normalize();
        base.at = base.from.clone().addScaledVector(direction, ahead.length());
      }
      this.sway = f.swayFrom + (this.swaySize(this.stage) - f.swayFrom) * u;
      this.baseVelocity = step > 0 ? base.from.clone().sub(this.current.from).divideScalar(step) : new Vector3();
      if (!f.revealed && u >= f.revealAt) {
        f.revealed = true;
        this.applyVisibility(true);
      }
      if (f.elapsed >= f.clock.duration) {
        base = pose(this.target.from, this.target.at);
        this.baseVelocity = new Vector3();
        if (!f.revealed) this.applyVisibility(true);
        this.flight = null;
      }
    } else {
      this.sway = this.swaySize(this.stage);
    }
    if (this.stage.type === "campus" && !this.flight) {
      const k = 1 - Math.exp(-dt * 7);
      const g = this.campusGoal, n = this.campusNow;
      n.yaw += (g.yaw - n.yaw) * k;
      n.pitch += (g.pitch - n.pitch) * k;
      n.zoom += (g.zoom - n.zoom) * k;
      n.slide.lerp(g.slide, k);
      this.target = this.campusPose(n);
      base = pose(this.target.from, this.target.at);
    }
    if (this.stage.type === "sim" && this.orbitGoal && !this.flight) {
      const k = 1 - Math.exp(-dt * 9);
      const g = this.orbitGoal, n = this.orbitNow;
      n.yaw += (g.yaw - n.yaw) * k;
      n.pitch += (g.pitch - n.pitch) * k;
      n.distance += (g.distance - n.distance) * k;
      n.focus.lerp(g.focus, k);
      this.target = this.orbitPose(n);
      base = pose(this.target.from, this.target.at);
    }
    if (this.stage.type === "sim") {
      this.bench?.tick(dt);
      this.updateBenchScreens();
    }
    if (this.stage.type === "place" && !this.flight) {
      const k = 1 - Math.exp(-dt * 8);
      this.lookNow.lerp(this.lookGoal, k);
      if (this.lookNow.length() > 0.0005) {
        let dir = base.at.clone().sub(base.from);
        dir = rotate(dir, UP, this.lookNow.x);
        const side = new Vector3().crossVectors(dir, UP).normalize();
        dir = rotate(dir, side, this.lookNow.y);
        base.at = base.from.clone().add(dir);
      }
    } else {
      this.lookGoal.set(0, 0);
      this.lookNow.set(0, 0);
    }
    this.current = base;
    // The city keeps moving outside; inside a room it's out of sight, so it rests.
    const inside = (this.stage.type === "place" || this.stage.type === "sim") && !this.flight;
    if (!inside) this.life?.update(dt, this.time);
    const drifted = this.withDrift(base, this.sway);
    this.camera.position.copy(drifted.from);
    this.camera.lookAt(drifted.at);
    this.camera.updateMatrixWorld();
  }

  /** A slow drift so the scene breathes. */
  withDrift(ps, size) {
    if (size <= 0) return ps;
    const forward = ps.at.clone().sub(ps.from).normalize();
    const right = new Vector3().crossVectors(forward, UP).normalize();
    const drift = right.multiplyScalar(Math.sin(this.time * 0.13) * size).add(new Vector3(0, Math.sin(this.time * 0.09) * size * 0.3, 0));
    return pose(ps.from.clone().add(drift), ps.at);
  }

  // ---------- Projection ----------

  project(p) {
    const c = p.clone().applyMatrix4(this.camera.matrixWorldInverse);
    if (c.z > -0.05) return null;
    const t = this.tanHalf, a = this.aspect;
    const x = (c.x / -c.z) / (t * a), y = (c.y / -c.z) / t;
    return { x: (x + 1) / 2 * this.width, y: (1 - y) / 2 * this.height };
  }

  updatePanels() {
    const eye = this.camera.position;
    if (this.stage.type === "campus" && !this.flight) this.followCampus();
    if (this.stage.type === "sim" && this.simPlace) this.followBench();
    for (const [id, panel] of this.panels) {
      if (panel.el.style.opacity === "0" && !panel.shown) {
        panel.el.style.visibility = "hidden";
        continue;
      }
      const r = panel.rect;
      const roomHidden = panel.room && !this.placeById.get(panel.room).isInside(eye);
      const c = r.corners;
      const tl = this.project(c.tl), tr = this.project(c.tr), bl = this.project(c.bl), br = this.project(c.br);
      const facing = r.normal.dot(eye.clone().sub(r.center)) > 0;
      const m = !this.hiddenLabels.has(id) && !roomHidden && facing && tl && tr && bl && br
        ? warp(panel.w, panel.h, tl, tr, bl, br) : null;
      if (!m) {
        panel.el.style.visibility = "hidden";
        continue;
      }
      panel.el.style.visibility = "visible";
      panel.el.style.transform = m;
    }
    this.drawCallouts();
  }

  /** In the campus view the sign stays on the sky in front of you, and each name stays beside its place. */
  followCampus() {
    const ps = this.campusPose(this.campusNow);
    this.panels.get("sign").rect = this.signRect(ps);
    this.panels.get("directory").rect = this.skyRect(ps, 0.08, 0.68, 0.84, 0.27, 60);
    const forward = ps.at.clone().sub(ps.from).normalize();
    const right = new Vector3().crossVectors(forward, UP).normalize();
    const up = new Vector3().crossVectors(right, forward);
    this.hiddenLabels.clear();
    const taken = [];
    const ordered = [...this.labels].sort((a, b) => a.anchor.distanceTo(ps.from) - b.anchor.distanceTo(ps.from));
    for (const label of ordered) {
      const panel = this.panels.get(label.id);
      if (!panel) continue;
      if (label.id !== "label.closet" && this.behindTower(ps.from, label.anchor)) { this.hiddenLabels.add(label.id); continue; }
      const distance = Math.max(1, label.anchor.clone().sub(ps.from).dot(forward));
      const scale = this.ppm(distance);
      const anchor = label.anchor.clone();
      const p = this.project(anchor);
      if (p) {
        const r = { x: p.x - panel.w / 2, y: p.y - panel.h / 2, w: panel.w, h: panel.h };
        let moved = 0;
        for (;;) {
          const hit = taken.find((t) => t.x - 4 < r.x + r.w && r.x < t.x + t.w + 4 && t.y - 4 < r.y + r.h && r.y < t.y + t.h + 4);
          if (!hit || moved >= panel.h * 4) break;
          const step = hit.y + hit.h + 6 - r.y;
          r.y += step;
          moved += step;
        }
        anchor.addScaledVector(up, -moved / scale);
        taken.push(r);
      }
      panel.rect = new WorldRect(anchor, right, up, panel.w / scale, panel.h / scale);
    }
  }

  behindTower(a, b) {
    const px = a.x, pz = a.z, dx = b.x - a.x, dz = b.z - a.z;
    const t = Math.min(1, Math.max(0, -(px * dx + pz * dz) / Math.max(dx * dx + dz * dz, 1e-4)));
    if (t >= 0.97 || Math.hypot(px + dx * t, pz + dz * t) >= 34) return false;
    return a.y + (b.y - a.y) * t < this.info.roofY;
  }

  // ---------- The hands-on bench ----------

  /** Sims whose machine is on the 3D bench in the browser (the patient monitor, so far). */
  canBench(id) {
    return !!this.bench && !!this.contentFor(id);
  }

  /** The machine content (monitor.json, pump.json…) that holds a sim's lesson. */
  contentFor(id) {
    return Object.values(this.contents ?? {}).find((c) => c.lessons.some((l) => l.id === id));
  }

  get wideBench() { return this.aspect > 1.2; }

  resetOrbit() {
    const f = this.info.bench.focus;
    const o = this.wideBench
      ? { yaw: 0, pitch: 0.12, distance: 1.0, focus: v3(f) }
      : { yaw: 0, pitch: 0.1, distance: 1.35, focus: v3([-2.5, 1.48, -0.55]) };
    this.orbitGoal = { ...o, focus: o.focus.clone() };
    this.orbitNow = { ...o, focus: o.focus.clone() };
  }

  /** The camera on a sphere around a point on the bench: turn around it, tip up and down, come closer. */
  orbitPose(o) {
    const p = this.simPlace ?? this.placeById.get("room");
    const dir = [Math.cos(o.pitch) * Math.cos(o.yaw), Math.sin(o.pitch), Math.cos(o.pitch) * Math.sin(o.yaw)];
    const focus = p.world([o.focus.x, o.focus.y, o.focus.z]);
    return pose(focus.clone().addScaledVector(p.worldDirection(dir), o.distance), focus);
  }

  startSim(id) {
    const content = this.contentFor(id);
    const lesson = content.lessons.find((l) => l.id === id);
    this.simEntry = this.info.entries.find((e) => e.id === id);
    this.simPlace = this.placeOfSim(id);
    this.session = new LessonSession(lesson, content);
    this.benchKind = this.session.device.kind;
    // The cart stands in the room of the sim on it, as in the app (the patient room, or the depot).
    const root = this.bench.root;
    root.position.copy(this.simPlace.origin);
    root.quaternion.setFromAxisAngle(UP, this.simPlace.yaw);
    root.updateMatrixWorld(true);
    this.makeSimPanels();
    this.bench.start(this.session);
    this.resetOrbit();
    this.layoutBench();
    this.renderBench();
  }

  makeSimPanels() {
    if (this.panels.has("sim.step")) return;
    const unit = WorldRect.facingFront(new Vector3(), 1, 1);
    this.header = benchHeader(() => this.go({ type: "place", place: this.simPlace.id }));
    this.addPanel("sim.header", unit, this.header.el);
    this.step = stepLettering({
      glossary: this.glossary,
      benchInfo: this.info.bench,
      citeFor: (source) => citation(this.sources, source)?.text,
      onDone: () => this.go({ type: "place", place: this.simPlace.id }),
      onNext: (advance) => {
        if (advance) {
          this.session.next();
          this.bench.state.note = null;
          if (this.session.isFinished) this.finishSim();
        }
        this.renderBench();
      },
    });
    this.addPanel("sim.step", unit, this.step.el);
    this.mx = mx450Screen(this.bench);
    this.addPanel("sim.screen.monitor", unit, this.mx.el, { size: this.info.bench.monitor.screen.points });
    this.alaris = alarisScreen(this.bench);
    this.addPanel("sim.screen.pump", unit, this.alaris.el, { size: this.info.bench.pump.screen.points });
    this.lcds = {};
    for (const l of [...this.info.bench.lcds, { id: "module", points: this.info.bench.pump.module.points }]) {
      this.lcds[l.id] = lcd();
      this.addPanel(`sim.${l.id}`, unit, this.lcds[l.id].el, { size: l.points, decorative: true });
    }
    this.calloutLayer = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    this.calloutLayer.classList.add("b-callouts");
    this.layer.append(this.calloutLayer);
  }

  /** Fixed to the bench: the MX450's screen and the instruments' displays, standing on their faces. */
  layoutBench() {
    const p = this.simPlace;
    if (!p || !this.panels.has("sim.step")) return;
    const right = p.worldDirection([0, 0, -1]);
    const fixed = (key, c, size, points) => {
      const panel = this.panels.get(key);
      panel.rect = new WorldRect(p.world(c), right, UP, size[0], size[1]);
      this.sizePanel(panel, points[0], points[1]);
    };
    const b = this.info.bench;
    for (const kind of ["monitor", "pump"]) fixed(`sim.screen.${kind}`, b[kind].screen.center, b[kind].screen.size, b[kind].screen.points);
    for (const l of b.lcds) fixed(`sim.${l.id}`, l.center, l.size, l.points);
    fixed("sim.module", b.pump.module.center, b.pump.module.size, b.pump.module.points);
    const ppm0 = this.ppm(this.orbitGoal.distance);
    this.billboards = { "sim.step": this.wideBench ? [1.02, 0.42] : [0.62, 0.62], "sim.header": this.wideBench ? [1.02, 0.07] : [0.62, 0.08] };
    for (const [key, size] of Object.entries(this.billboards)) this.sizePanel(this.panels.get(key), size[0] * ppm0, size[1] * ppm0);
    this.fitStep();
  }

  /** The step and header hang beside the machine and keep facing you as you move around it. */
  followBench() {
    if (!this.billboards) return;
    const p = this.simPlace;
    const m = this.camera.matrixWorld.elements;
    const right = new Vector3(m[0], m[1], m[2]).normalize(), up = new Vector3(m[4], m[5], m[6]).normalize();
    const c = this.info.bench.monitorCenter;
    const machine = p.world([c[0] + 0.06, c[1], c[2]]);
    for (const [key, size] of Object.entries(this.billboards)) {
      const anchor = machine.clone();
      if (key === "sim.header") {
        if (this.wideBench) anchor.addScaledVector(up, 0.66).addScaledVector(right, 0.12); else anchor.addScaledVector(up, 0.9);
      } else if (this.wideBench) anchor.addScaledVector(up, 0.18 + size[1] / 2).addScaledVector(right, 0.12);
      else anchor.addScaledVector(up, 0.2 + size[1] / 2);
      this.panels.get(key).rect = new WorldRect(anchor, right, up, size[0], size[1]);
    }
  }

  renderBench() {
    if (!this.session || !this.panels.has("sim.step")) return;
    this.header.update(this.simEntry, this.simPlace.title, this.session);
    this.step.render(this.session, this.bench);
    this.fitStep();
    this.updateBenchScreens(true);
  }

  /** Type size from the panel, as the app does; smaller steps until the whole step fits without scrolling. */
  fitStep() {
    const panel = this.panels.get("sim.step");
    if (!panel) return;
    const w = panel.w, h = panel.h;
    const base = w > h * 1.6 ? Math.min(h / 9.5, w / 34) : h / 20;
    for (const k of [1, 0.88, 0.78, 0.7, 0.62, 0.55, 0.5, 0.45]) {
      panel.el.style.setProperty("--s", `${base * k}px`);
      if (this.step.el.scrollHeight <= h + 1) break;
    }
    // The header's title shrinks to fit on one line rather than being cut short (the app's minimum scale is 0.6).
    const hp = this.panels.get("sim.header");
    if (hp) {
      const title = this.header.el.querySelector(".b-header-title");
      for (const k of [1, 0.9, 0.8, 0.7, 0.6]) {
        hp.el.style.setProperty("--s", `${hp.h / 3.2 * k}px`);
        if (title.scrollWidth <= title.clientWidth + 1) break;
      }
    }
  }

  updateBenchScreens(force = false) {
    if (!this.mx || !this.session) return;
    const s = this.bench.state;
    if (this.benchKind === "pump") this.alaris.update();
    else this.mx.update(this.session);
    this.lcds.analyzer?.set(s.analyzerShows);
    this.lcds.simulator?.set(s.simulatorShows);
    this.lcds.meter?.set(s.meterShows);
    this.lcds.module?.set(s.infusing ? "100" : s.pumpBooted ? "STBY" : "");
  }

  finishSim() {
    this.progress.add(this.simEntry.id);
    saveStore("bmetsim.completed", [...this.progress]);
    // Re-letter the room's list so it shows the ✓.
    const go = (stage) => this.go(stage);
    const panel = this.panels.get(`list.${this.simPlace.id}`);
    if (panel) {
      const fresh = L.wallList(this.simPlace, this.progress, go);
      panel.el.replaceChildren(fresh);
      panel.content = fresh;
      L.fitWallList(fresh, panel.w, panel.h);
    }
  }

  /** Lines from the lit words in the step to the parts they name. */
  drawCallouts() {
    const svg = this.calloutLayer;
    if (!svg) return;
    const show = this.stage.type === "sim" && !this.flight && this.panels.get("sim.step")?.shown && this.session && !this.session.isFinished;
    if (!show) { if (svg.childNodes.length) svg.replaceChildren(); return; }
    const marks = stepCallouts(this.session.step, this.info.bench, this.benchKind);
    const box = this.container.getBoundingClientRect();
    const NS = "http://www.w3.org/2000/svg";
    const parts = [];
    for (const mark of marks) {
      const local = this.info.bench.callouts[mark.id];
      if (!local) continue;
      if (mark.id === "psu" && !this.bench.state.caseOpen) continue;
      const point = this.project(this.bench.root.localToWorld(v3(local)));
      if (!point || point.x < 8 || point.y < 8 || point.x > this.width - 8 || point.y > this.height - 8) continue;
      const word = this.step.el.querySelector(`[data-callout="${mark.id}"]`);
      let start;
      if (word) {
        const r = word.getBoundingClientRect();
        start = { x: r.left + r.width / 2 - box.left, y: r.bottom - box.top + 1 };
      }
      const g = document.createElementNS(NS, "g");
      if (start) {
        const line = document.createElementNS(NS, "line");
        line.setAttribute("x1", start.x); line.setAttribute("y1", start.y);
        line.setAttribute("x2", point.x); line.setAttribute("y2", point.y);
        g.append(line);
      }
      const dot = document.createElementNS(NS, "circle");
      dot.setAttribute("cx", point.x); dot.setAttribute("cy", point.y); dot.setAttribute("r", 3.5);
      g.append(dot);
      parts.push(g);
    }
    svg.replaceChildren(...parts);
  }

  // ---------- Touch, mouse and keys ----------

  attachInput() {
    const target = this.canvas;
    const pointers = new Map();
    let gesture = null;
    const ray = new THREE.Raycaster();
    const rayAt = (x, y) => {
      const r = target.getBoundingClientRect();
      ray.setFromCamera(new THREE.Vector2((x - r.left) / r.width * 2 - 1, -((y - r.top) / r.height) * 2 + 1), this.camera);
      return ray;
    };
    const atBench = () => this.stage.type === "sim" && this.orbitGoal && !this.flight && this.bench;
    const forward = () => this.camera.getWorldDirection(new Vector3());

    const tap = (x, y) => {
      if (this.stage.type === "exterior") { this.go({ type: "campus" }); return; }
      if (this.stage.type === "campus") {
        const hit = rayAt(x, y).intersectObjects(this.hitBoxes, false)[0];
        if (hit) this.go({ type: "place", place: hit.object.userData.place });
      }
    };

    target.addEventListener("pointerdown", (e) => {
      try { target.setPointerCapture(e.pointerId); } catch { /* not every pointer can be captured */ }
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, t0: performance.now() });
      if (pointers.size === 2) {
        if (gesture?.type === "benchDrag") this.bench.endDrag();
        if (gesture?.type === "hold") this.bench.hold(gesture.name, false);
        const [a, b] = [...pointers.values()];
        gesture = { type: "pinch", d0: Math.hypot(a.x - b.x, a.y - b.y), zoom0: this.campusGoal.zoom,
          dist0: this.orbitGoal?.distance ?? 1, mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, scale: 1 };
      } else if (pointers.size === 1) {
        gesture = { type: "drag", moved: 0, name: null };
        if (atBench()) {
          gesture.name = this.bench.targetAt(rayAt(e.clientX, e.clientY));
          if (gesture.name === "wb:bulb") {
            gesture.type = "hold";
            this.bench.hold("wb:bulb", true);
          }
        }
      }
    });

    target.addEventListener("pointermove", (e) => {
      const p = pointers.get(e.pointerId);
      if (!p) return;
      const dx = e.clientX - p.x, dy = e.clientY - p.y;
      p.x = e.clientX;
      p.y = e.clientY;
      if (!gesture) return;
      if ((gesture.type === "drag" || gesture.type === "benchDrag") && pointers.size === 1) {
        gesture.moved += Math.hypot(dx, dy);
        if (this.flight) return;
        if (atBench()) {
          // A plug or the loose housing follows your finger; anywhere else turns you around the cart.
          if (gesture.type === "drag" && gesture.name && gesture.moved > 6 && this.bench.isDraggable(gesture.name)) {
            gesture.type = "benchDrag";
            this.bench.beginDrag(gesture.name, forward());
          }
          if (gesture.type === "benchDrag") { this.bench.drag(rayAt(e.clientX, e.clientY).ray); return; }
          this.orbitGoal.yaw -= dx * 0.008;
          this.orbitGoal.pitch = Math.min(0.8, Math.max(-0.3, this.orbitGoal.pitch + dy * 0.006));
        } else if (this.stage.type === "campus") {
          this.campusGoal.yaw += dx * 0.006;
          this.campusGoal.pitch = Math.min(1.1, Math.max(-0.25, this.campusGoal.pitch + dy * 0.004));
        } else if (this.stage.type === "place") {
          this.lookGoal.x = Math.min(0.9, Math.max(-0.9, this.lookGoal.x + dx * 0.004));
          this.lookGoal.y = Math.min(0.45, Math.max(-0.45, this.lookGoal.y + dy * 0.004));
        }
      } else if (gesture.type === "pinch" && pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        gesture.scale = d / Math.max(gesture.d0, 1);
        const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        if (this.stage.type === "campus" && !this.flight) {
          this.campusGoal.zoom = Math.min(1.5, Math.max(0.3, gesture.zoom0 / gesture.scale));
          this.slide(mid.x - gesture.mid.x, mid.y - gesture.mid.y);
        } else if (atBench()) {
          this.orbitGoal.distance = Math.min(2.2, Math.max(0.3, gesture.dist0 / gesture.scale));
          this.benchSlide(mid.x - gesture.mid.x, mid.y - gesture.mid.y);
        }
        gesture.mid = mid;
      }
    });

    const end = (e) => {
      const p = pointers.get(e.pointerId);
      pointers.delete(e.pointerId);
      if (!p || !gesture) return;
      if (gesture.type === "hold") this.bench.hold(gesture.name, false);
      if (gesture.type === "benchDrag") {
        const r = target.getBoundingClientRect();
        this.bench.endDrag({ x: e.clientX - r.left, y: e.clientY - r.top },
          (local) => this.project(this.bench.root.localToWorld(local.clone())));
      }
      const tapped = (gesture.type === "drag" || gesture.type === "hold") && gesture.moved < 8 && performance.now() - p.t0 < 600;
      if (tapped && gesture.type === "drag") {
        if (atBench()) { if (gesture.name) this.bench.tap(gesture.name); }
        else {
          const r = target.getBoundingClientRect();
          tap(e.clientX - r.left, e.clientY - r.top);
        }
      }
      if (gesture.type === "pinch" && !atBench()) {
        if (this.stage.type === "campus") {
          if (gesture.zoom0 >= 1.49 && gesture.scale < 0.8) this.up();
        } else if (gesture.scale < 0.75) this.up();
        else if (gesture.scale > 1.3 && this.stage.type === "exterior") this.go({ type: "campus" });
      }
      if (pointers.size === 0) gesture = null;
      else gesture = { type: "drag", moved: 99, name: null };
    };
    target.addEventListener("pointerup", end);
    target.addEventListener("pointercancel", end);

    // A mouse wheel or trackpad: closer and farther over the campus and at the bench; back out from the farthest.
    let wheelOut = 0;
    target.addEventListener("wheel", (e) => {
      if (this.stage.type === "exterior") return;
      e.preventDefault();
      if (atBench()) {
        this.orbitGoal.distance = Math.min(2.2, Math.max(0.3, this.orbitGoal.distance * Math.exp(e.deltaY * 0.0015)));
        return;
      }
      if (this.stage.type === "campus" && !this.flight) {
        const before = this.campusGoal.zoom;
        this.campusGoal.zoom = Math.min(1.5, Math.max(0.3, before * Math.exp(e.deltaY * 0.0015)));
        wheelOut = before >= 1.49 && e.deltaY > 0 ? wheelOut + e.deltaY : 0;
        if (wheelOut > 400) { wheelOut = 0; this.up(); }
      }
    }, { passive: false });

    addEventListener("keydown", (e) => {
      if (e.target.closest?.("input, textarea")) return;
      if (e.key === "Escape") this.up();
    });
  }

  /** Two fingers slide the point you're turning around, across the bench. */
  benchSlide(dx, dy) {
    const m = this.camera.matrixWorld.elements;
    const right = new Vector3(m[0], m[1], m[2]), up = new Vector3(m[4], m[5], m[6]);
    const world = right.multiplyScalar(-dx).addScaledVector(up, dy).multiplyScalar(this.orbitGoal.distance * 0.0016);
    const p = this.simPlace;
    const local = world.applyQuaternion(new THREE.Quaternion().setFromAxisAngle(UP, -p.yaw));
    this.orbitGoal.focus.add(local).clamp(new Vector3(-2.95, 0.6, -1.4), new Vector3(-2.0, 1.8, 0.4));
  }

  /** Two fingers slide the campus view along the ground. */
  slide(dx, dy) {
    const f = new Vector3();
    this.camera.getWorldDirection(f);
    const ahead = new THREE.Vector2(f.x, f.z + 0.0001).normalize();
    const right = new THREE.Vector2(-ahead.y, ahead.x);
    const scale = 0.35 * this.campusNow.zoom;
    const slide = this.campusGoal.slide.clone().addScaledVector(right, -dx * scale).addScaledVector(ahead, dy * scale);
    if (slide.length() > 160) slide.setLength(160);
    this.campusGoal.slide.copy(slide);
  }

  setProgress(progress) {
    this.progress = progress;
  }
}

/** The perspective warp that carries a flat w×h rectangle onto four points on screen (CSS matrix3d). */
export function warp(w, h, tl, tr, bl, br) {
  const x0 = tl.x, y0 = tl.y, x1 = tr.x, y1 = tr.y, x2 = br.x, y2 = br.y, x3 = bl.x, y3 = bl.y;
  const sx = x0 - x1 + x2 - x3, sy = y0 - y1 + y2 - y3;
  let a, b, c, d, e, f, g, hh;
  if (Math.abs(sx) < 1e-9 && Math.abs(sy) < 1e-9) {
    a = x1 - x0; b = x2 - x1; c = x0;
    d = y1 - y0; e = y2 - y1; f = y0;
    g = 0; hh = 0;
  } else {
    const dx1 = x1 - x2, dx2 = x3 - x2, dy1 = y1 - y2, dy2 = y3 - y2;
    const den = dx1 * dy2 - dx2 * dy1;
    if (Math.abs(den) < 1e-12) return null;
    g = (sx * dy2 - dx2 * sy) / den;
    hh = (dx1 * sy - sx * dy1) / den;
    a = x1 - x0 + g * x1; b = x3 - x0 + hh * x3; c = x0;
    d = y1 - y0 + g * y1; e = y3 - y0 + hh * y3; f = y0;
  }
  const m = [a / w, d / w, 0, g / w, b / h, e / h, 0, hh / h, 0, 0, 1, 0, c, f, 0, 1];
  if (m.some((n) => !Number.isFinite(n))) return null;
  return `matrix3d(${m.map((n) => +n.toFixed(6)).join(",")})`;
}

/** One tile of fixed random speckle, the same tile the app makes (GrainOverlay, SeededRandom seed 7). */
function grainTile() {
  const size = 128;
  const A = 6364136223846793005n, C = 1442695040888963407n;
  let state = BigInt.asUintN(64, 7n * A + C);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d");
  const img = ctx.createImageData(size, size);
  for (let i = 0; i < size * size; i++) {
    state = BigInt.asUintN(64, state * A + C);
    const v = Number((state >> 33n) % 256n);
    img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v;
    img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return canvas.toDataURL("image/png");
}
