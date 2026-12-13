// The hands-on bench in the patient room: the MX450 on its service cart with a safety analyzer, a patient simulator,
// a manometer and hand bulb, a meter, the SpO2 sensor and their cables. You press the real buttons, drag plugs into the
// real connectors, pump the bulb, take the screws out and lift the housing off; each test runs once it's set up by hand.
// Ported from BmetSim/App/World/Workbench.swift (the monitor). The parts are the app's own, found in the exported
// world by name; sockets, plugs, touch targets and instructions come from world.json's "bench".

import * as THREE from "three";
import { Vector3, Quaternion, Color, MeshBasicMaterial } from "three";
import { v3 } from "./geometry.js";

const X = new Vector3(1, 0, 0);
const sanitize = (name) => name.replace(/\s/g, "_").replace(/[[\].:/]/g, "");

export class BenchState {
  constructor() {
    this.plugged = {};               // plug id → socket id
    this.powered = false;
    this.bootTime = null;
    this.pressure = 0;
    this.valvesClosed = false;
    this.serviceMode = false;
    this.leakWatch = null;
    this.simulatorShows = "PATIENT SIM\nREADY";
    this.analyzerShows = "SAFETY ANALYZER\nREADY";
    this.meterShows = "DC V\n- - - -";
    this.alarmTestUntil = 0;
    this.screwsOut = new Set();
    this.caseOpen = false;
    this.selectedPart = null;
    this.note = null;
    this.lastTest = null;
    // The Alaris.
    this.pumpOn = false;
    this.pumpBoot = null;
    this.infusing = false;
    this.doorOpen = false;
    this.channelSelected = false;
    this.pumpMessage = null;
    this.patientPressure = 0;
    this.delivered = 0;
    this.flowMinutes = 0;
    this.upstreamClamped = false;
    this.downstreamClamped = false;
    this.bubble = null;
  }
  get onAC() { return this.plugged.power != null; }
  get booted() { return this.powered && (this.bootTime ?? 0) > 3.6; }
  get pumpBooted() { return this.pumpOn && (this.pumpBoot ?? 0) > 2.4; }
  get pumpOnAC() { return this.plugged.ppower != null; }
}

export class Bench {
  /** @param {THREE.Object3D} root  the exported "workbench" node; @param info world.json's bench section */
  constructor(root, info) {
    this.root = root;
    this.info = info;
    this.state = new BenchState();
    this.session = null;
    this.time = 0;
    this.buttonPress = 0;
    this.pumping = false;
    this.lettingDown = false;
    this.dumping = false;
    this.heldAt280 = 0;
    this.unpluggedFor = 0;
    this.housingOffset = new Vector3();
    this.screwTurn = [0, 0, 0, 0];
    this.dragging = null;
    this.pulse = null;
    this.onChange = () => {};

    const byName = new Map();
    root.traverse((o) => { if (o.name) byName.set(o.name, o); });
    this.find = (name) => byName.get(sanitize(name)) ?? byName.get(name);
    this.byName = byName;

    this.powerButton = this.find("wb:power");
    this.powerRest = this.powerButton?.position.clone();
    this.leds = Object.fromEntries(["on", "ac", "battery"].map((id) => [id, this.glowable(this.find(`wbx:led:${id}`))]));
    this.lamps = [0, 1, 2].map((k) => this.glowable(this.find(`wbx:lamp:${k}`)));
    this.needle = this.find("wbx:needle");
    this.housing = this.find("wb:housing");
    this.screws = [0, 1, 2, 3].map((k) => this.find(`wb:screw:${k}`));
    this.screwRest = this.screws.map((s) => s?.position.clone());
    this.insides = ["mainBoard", "powerBoard", "interfaceBoard", "panelAdapter", "alarmLED", "speaker", "battery"]
      .map((id) => this.find(`wb:part:${id}`)).concat([this.find("wbx:chips")]).filter(Boolean);
    this.groups = Object.fromEntries(["monitor", "pump", "esu", "vent", "defib"].map((k) => [k, this.find(`wbx:group:${k}`)]));
    // The Alaris: its door, the burette's fluid, the bubble, the module's lights, and the parts inside.
    this.door = this.find("wb:p:door");
    this.doorAngle = 0;
    this.fluid = this.find("wbx:fluid");
    this.bubbleNode = this.find("wbx:bubble");
    this.pumpLEDs = Object.fromEntries(["alarm", "infusing", "standby"].map((id) => [id, this.glowable(this.find(`wbx:pled:${id}`))]));
    this.occludedFor = 0;
    this.doorOpenFor = 0;
    this.pumpUnplugged = 0;

    this.sockets = Object.fromEntries(Object.entries(info.sockets).map(([k, p]) => [k, v3(p)]));
    this.plugs = {};
    for (const p of info.plugs) {
      const head = this.find(`wb:plug:${p.id}`);
      const cable = this.find(`wb:cable:${p.id}`);
      if (!head) continue;
      const material = new MeshBasicMaterial({ color: new Color(p.color), side: THREE.DoubleSide });
      const cableMesh = new THREE.Mesh(new THREE.BufferGeometry(), material);
      cableMesh.frustumCulled = false;
      (cable ?? head.parent).add(cableMesh);
      if (cable) cable.traverse((o) => { if (o.isMesh && o !== cableMesh) o.visible = false; });
      this.plugs[p.id] = { ...p, origin: v3(p.origin), rest: v3(p.rest), position: v3(p.rest), goal: v3(p.rest), head, cableMesh, cableParent: cable ?? head.parent, color: new Color(p.color) };
    }
    // Everything on the bench can move or change, so it keeps its matrices up to date.
    root.traverse((o) => { o.matrixAutoUpdate = true; });

    this.hitBoxes = this.makeHitBoxes();
    this.show("monitor");
    this.setInsidesVisible(false);
    this.plug("power", "wall", false);
    if (this.plugs.ppower) this.plug("ppower", "pwall", false);
    for (const id of Object.keys(this.plugs)) this.updateCable(id);
  }

  /** A light that changes color: its meshes get their own material. */
  glowable(node) {
    const meshes = [];
    node?.traverse((o) => {
      if (o.isMesh) {
        o.material = new MeshBasicMaterial({ color: new Color(0x1a1c22), side: THREE.DoubleSide });
        meshes.push(o);
      }
    });
    return { meshes, key: null };
  }

  setGlow(g, hex) {
    if (!g || g.key === hex) return;
    g.key = hex;
    for (const m of g.meshes) m.material.color.setHex(hex);
  }

  /** Invisible boxes for touches, the same boxes the app uses, on each named part. */
  makeHitBoxes() {
    const boxes = [];
    const material = new MeshBasicMaterial({ visible: false });
    for (const [name, b] of Object.entries(this.info.tapBoxes)) {
      const node = this.find(name);
      if (!node) continue;
      const box = new THREE.Mesh(new THREE.BoxGeometry(...b.size), material);
      box.position.copy(v3(b.center));
      box.userData.target = name;
      node.add(box);
      boxes.push(box);
    }
    return boxes;
  }

  show(kind) {
    this.kind = kind;
    for (const [k, g] of Object.entries(this.groups)) if (g) g.visible = k === kind;
  }

  setInsidesVisible(visible) {
    for (const e of this.insides) e.visible = visible;
  }

  /** The touch target a ray hits, if it's on something you can see. */
  targetAt(raycaster) {
    const hits = raycaster.intersectObjects(this.hitBoxes, false);
    for (const h of hits) {
      let o = h.object.parent, shown = true;
      while (o) { if (!o.visible) { shown = false; break; } o = o.parent; }
      if (shown) return h.object.userData.target;
    }
    return null;
  }

  // ---------- A sim on the bench ----------

  start(session) {
    this.session = session;
    this.reset();
  }

  get model() { return this.session; }

  get isFindingFault() { return this.session?.step.goal.type === "findFault"; }

  nudge(text) { this.state.note = text; this.onChange(); }

  run(test) {
    if (!this.session) return;
    this.session.runTest(test);
    this.state.lastTest = test;
    const r = this.session.device.results[test];
    if (r && ["groundResistance", "equipmentLeakage", "patientLeakage"].includes(test)) {
      const label = test === "groundResistance" ? "PROT. EARTH" : test === "equipmentLeakage" ? "EQUIP. LEAKAGE" : "AP LEAKAGE";
      this.state.analyzerShows = `${label}\n${r.measured}`;
    }
    this.onChange();
  }

  replaceSelected() {
    if (!this.state.selectedPart) return;
    this.session.chooseFault(this.state.selectedPart);
    this.onChange();
  }

  /** A fresh bench for a new sim: off, unplugged from the instruments, the case closed. */
  reset() {
    const s = this.state;
    Object.assign(s, new BenchState(), { plugged: {} });
    this.housingOffset.set(0, 0, 0);
    this.lettingDown = this.dumping = this.pumping = false;
    this.setInsidesVisible(false);
    for (const p of Object.values(this.plugs)) p.goal.copy(p.rest);
    this.occludedFor = this.doorOpenFor = this.pumpUnplugged = 0;
    this.plug("power", "wall", false);
    if (this.plugs.ppower) this.plug("ppower", "pwall", false);
    this.show(this.session?.device.kind ?? "monitor");
    this.onChange();
  }

  /** The power cord of the machine on the cart, and the ground stud the analyzer's red lead clips to. */
  get cordID() { return this.kind === "pump" ? "ppower" : "power"; }
  get studID() { return this.kind === "pump" ? "pstud" : "stud"; }

  partID(name) {
    return { "wb:plug:ecg": "ecgLeads", "wb:plug:spo2": "spo2Sensor", "wb:sensor": "spo2Sensor", "wb:plug:nbp": "nibpHose", "wb:plug:power": "powerCord" }[name] ?? "mms";
  }

  // ---------- Touch ----------

  isDraggable(name) {
    return name.startsWith("wb:plug:") || (name === "wb:housing" && this.state.screwsOut.size === 4);
  }

  tap(name) {
    const s = this.state;
    if (!this.session) return;
    s.note = null;
    if (name === "wb:sensor" && this.isFindingFault) {
      s.selectedPart = "spo2Sensor";
      if (s.booted && s.plugged.spo2 != null) this.run("spo2");
      return this.onChange();
    }
    const isPart = name.startsWith("wb:part:") || name.startsWith("wb:plug:") || name === "wb:sensor";
    if (isPart && (this.isFindingFault || name.startsWith("wb:part:"))) {
      s.selectedPart = name.startsWith("wb:part:") ? name.slice(8) : this.partID(name);
      return this.onChange();
    }
    const faults = this.session.device.activeFaults;
    if (this.kind === "pump" && name.startsWith("wb:p:")) { this.tapPump(name, faults); return this.onChange(); }
    switch (name) {
      case "wb:power":
        this.buttonPress = 1;
        if (faults.includes("powerSupplyFailed")) { this.run("selfTest"); return; }
        s.powered = !s.powered;
        s.bootTime = s.powered ? 0 : null;
        break;
      case "wb:analyzer:ohm":
        if (s.plugged[this.cordID] !== "analyzer") return this.nudge("Plug the machine's power cord into the analyzer's outlet first.");
        if (s.plugged.clip !== this.studID) return this.nudge("Clip the analyzer's red lead to the brass ground stud on the machine's back. Turn the cart around to find it.");
        this.run("groundResistance");
        break;
      case "wb:analyzer:ua":
        if (s.plugged[this.cordID] !== "analyzer") return this.nudge("Plug the machine's power cord into the analyzer's outlet first.");
        this.run("equipmentLeakage");
        break;
      case "wb:analyzer:ap":
        if (s.plugged[this.cordID] !== "analyzer") return this.nudge("Plug the machine's power cord into the analyzer's outlet first.");
        if (this.kind === "pump") {
          if (s.plugged.set !== "door") return this.nudge("The fluid path is the applied part: load the set into the pump module first.");
        } else if (s.plugged.ecg == null) return this.nudge("The ECG leads are the applied part: plug the ECG cable into the MMS first.");
        this.run("patientLeakage");
        break;
      case "wb:sim:ecg": case "wb:sim:resp": case "wb:sim:leads": {
        if (!s.booted) return this.nudge("Turn the MX450 on first: press its power button, below the screen.");
        if (s.plugged.ecg == null) return this.nudge("Drag the simulator's white ECG cable into the white ECG connector on the MMS.");
        const test = name === "wb:sim:ecg" ? "ecgRate" : name === "wb:sim:resp" ? "ecgCalibration" : "leadsOff";
        s.simulatorShows = name === "wb:sim:ecg" ? "ECG  NSR  100 BPM\n1.0 mV" : name === "wb:sim:resp" ? "RESP  40 BrPM\nBASE 1500 Ω  Δ 0.5 Ω" : "LEADS  RA LA LL\nOFF ONE AT A TIME";
        this.run(test);
        break;
      }
      case "wb:sim:temp":
        if (!s.booted) return this.nudge("Turn the MX450 on first: press its power button, below the screen.");
        if (s.plugged.temp == null) return this.nudge("Drag the simulator's gray temperature cable into the gray connector at the bottom of the MMS.");
        s.simulatorShows = "TEMP  40.0 °C";
        this.run("temperature");
        break;
      case "wb:sensor":
        if (!s.booted) return this.nudge("Turn the MX450 on first.");
        if (s.plugged.spo2 == null) return this.nudge("Plug the SpO2 sensor's blue cable into the blue connector on the MMS.");
        this.run("spo2");
        break;
      case "wb:valve":
        if (s.pressure <= 160) return this.nudge("The valve lets pressure down: pump to 280 mmHg first.");
        this.lettingDown = true;
        break;
      case "wb:housing":
        if (s.screwsOut.size < 4) this.nudge("Four screws hold the rear housing on. Tap each one to take it out.");
        break;
      default:
        if (name.startsWith("wb:screw:")) {
          const k = Number(name.slice(9));
          if (!s.screwsOut.has(k)) {
            s.screwsOut.add(k);
            if (s.screwsOut.size === 4) s.note = "All four screws out. Drag the rear housing off.";
          }
        }
    }
    this.onChange();
  }

  /** Press and hold the hand bulb to pump. */
  hold(name, began) {
    if (name !== "wb:bulb") return;
    if (began) {
      if (this.state.plugged.nbp == null) return this.nudge("Plug the manometer's black hose into the NBP connector on the MMS first.");
      if (!this.state.valvesClosed) return this.nudge("In service mode, close the MX450's NBP valves first, or the air just leaks out: tap Service, then Close Valves, on its screen.");
    }
    this.pumping = began;
    if (!began) this.heldAt280 = 0;
  }

  /** The MX450's touchscreen keys. */
  screenKey(key) {
    const s = this.state;
    s.note = null;
    if (key === "service") s.serviceMode = !s.serviceMode;
    if (key === "valves") {
      if (s.valvesClosed && s.pressure > 200) this.dumping = true;
      s.valvesClosed = !s.valvesClosed;
      if (!s.valvesClosed && !this.dumping) s.pressure = 0;
    }
    if (key === "alarm") {
      s.alarmTestUntil = this.time + 2.2;
      this.run("alarmSound");
    }
    this.onChange();
  }

  // ---------- The Alaris ----------

  /** The Alaris's own keys and parts (Workbench.tapPump). */
  tapPump(name, faults) {
    const s = this.state;
    switch (name) {
      case "wb:p:system":
        s.pumpOn = !s.pumpOn;
        s.pumpBoot = s.pumpOn ? 0 : null;
        s.infusing = false;
        s.pumpMessage = null;
        break;
      case "wb:p:channel":
        if (!s.pumpBooted) return this.nudge("Press SYSTEM ON first, at the bottom right of the PC unit.");
        s.channelSelected = true;
        break;
      case "wb:p:pause": case "wb:p:off":
        s.infusing = false;
        break;
      case "wb:p:restart":
        this.startInfusion();
        break;
      case "wb:p:door":
        s.doorOpen = !s.doorOpen;
        if (s.doorOpen && s.infusing) {
          if (faults.includes("doorSensorFailed")) this.doorOpenFor = 0.0001;   // no alarm: it keeps running
          else {
            s.infusing = false;
            s.pumpMessage = "Door Open Alarm";
            this.run("doorOpen");
          }
        }
        break;
      case "wb:p:upclamp":
        s.upstreamClamped = !s.upstreamClamped;
        break;
      case "wb:p:downclamp":
        s.downstreamClamped = !s.downstreamClamped;
        if (!s.downstreamClamped) s.patientPressure = 0;
        break;
      case "wb:p:syringe":
        if (!s.infusing) return this.nudge("Start the infusion first, so the bubble is carried down the set.");
        s.bubble = 0;
        break;
    }
  }

  /** The PC unit's soft keys on its screen. */
  pumpKey(key) {
    this.state.note = null;
    if (key === "start") this.startInfusion();
    if (key === "alarm") {
      this.state.pumpMessage = "Alarm test";
      this.run("alarmSound");
    }
    this.onChange();
  }

  startInfusion() {
    const s = this.state;
    const faults = this.session.device.activeFaults;
    if (!s.pumpBooted) return this.nudge("Press SYSTEM ON first, at the bottom right of the PC unit.");
    if (faults.includes("keypadStuck")) return;
    if (s.plugged.set !== "door" || s.doorOpen) return this.nudge("Open the module's door, drag the set's pumping segment into the channel, and close the door.");
    s.channelSelected = true;
    s.infusing = true;
    s.pumpMessage = null;
    s.patientPressure = 0;
    this.occludedFor = 0;
    this.onChange();
  }

  tickPump(dt) {
    const s = this.state;
    const faults = this.session.device.activeFaults;
    const before = [s.infusing, s.pumpMessage, Math.round(s.patientPressure * 10), Math.round(s.delivered * 10), s.pumpBooted].join();
    if (s.pumpOn && s.pumpBoot != null) {
      const was = s.pumpBooted;
      s.pumpBoot += dt;
      if (!was && s.pumpBooted) {
        if (faults.includes("keypadStuck")) s.pumpMessage = "Keypad Error";
        this.run("selfTest");
      }
    }
    this.doorAngle += ((s.doorOpen ? 1.7 : 0) - this.doorAngle) * Math.min(1, dt * 10);
    this.door?.quaternion.setFromAxisAngle(new Vector3(0, 1, 0), -this.doorAngle);
    if (s.infusing) {
      if (s.upstreamClamped) {
        this.occludedFor += dt;
        if (this.occludedFor > 1.5) {
          s.infusing = false;
          if (!faults.includes("upstreamFailed")) s.pumpMessage = "Occluded - Fluid Side";
          this.run("upstreamOcclusion");
        }
      } else if (s.downstreamClamped) {
        const limit = faults.includes("downstreamHigh") ? 13.6 : faults.includes("downstreamLow") ? 3.1 : 7.4;
        s.patientPressure = Math.min(limit, s.patientPressure + dt * 2.2);
        if (s.patientPressure >= limit - 0.01) {
          s.infusing = false;
          s.pumpMessage = "Occluded - Patient Side";
          this.run("downstreamOcclusion");
        }
      } else {
        // Flowing into the rate cal set: six minutes of the rate check, quickened thirtyfold.
        const actual = faults.includes("wornMechanism") ? 91.2 : 100.8;
        const minutes = dt * 30 / 60;
        s.flowMinutes += minutes;
        if (s.plugged.outlet === "rcs") s.delivered += actual * minutes / 60;
        if (s.flowMinutes >= 6 && s.plugged.outlet === "rcs" && !this.session.device.results.flowAccuracy) this.run("flowAccuracy");
      }
      if (s.bubble != null) {
        s.bubble += dt * 0.3;
        if (s.bubble > 0.55 && !faults.includes("airSensorDirty")) {
          s.infusing = false;
          s.pumpMessage = "Air-in-Line";
          s.bubble = null;
          this.run("airInLine");
        } else if (s.bubble > 1) {
          s.bubble = null;
          this.run("airInLine");
        }
      }
      if (this.doorOpenFor > 0) {
        this.doorOpenFor += dt;
        if (this.doorOpenFor > 2) { this.doorOpenFor = 0; this.run("doorOpen"); }
      }
    }
    if (s.pumpOn && !s.pumpOnAC && this.dragging?.id !== "ppower") {
      this.pumpUnplugged += dt;
      if (this.pumpUnplugged > 1.5 && s.lastTest !== "battery") this.run("battery");
    } else this.pumpUnplugged = 0;
    // The burette fills; the bubble travels down the set; the lights say what the channel is doing.
    if (this.fluid) this.fluid.scale.y = Math.max(0.0001, Math.min(0.25, s.delivered / 10 * 0.22));
    if (this.bubbleNode) {
      if (s.bubble != null) {
        const path = [[-2.56, 1.26, -0.66], [-2.5, 1.22, -0.66], [-2.49, 1.07, -0.655], [-2.5, 0.955, -0.66]].map(v3);
        const seg = Math.min(2, Math.floor(s.bubble * 3)), f = s.bubble * 3 - seg;
        this.bubbleNode.position.copy(path[seg]).lerp(path[seg + 1], f);
        this.bubbleNode.visible = true;
      } else this.bubbleNode.visible = false;
    }
    const off = 0x2a2c34;
    this.setGlow(this.pumpLEDs.alarm, s.pumpMessage != null && s.pumpOn ? (Math.floor(this.time * 3) % 2 === 0 ? 0xff3a2a : off) : off);
    this.setGlow(this.pumpLEDs.infusing, s.infusing ? 0x5be07a : off);
    this.setGlow(this.pumpLEDs.standby, s.pumpBooted && !s.infusing && s.pumpMessage == null ? 0xf2c14e : off);
    const after = [s.infusing, s.pumpMessage, Math.round(s.patientPressure * 10), Math.round(s.delivered * 10), s.pumpBooted].join();
    if (after !== before) this.onPump?.();
  }

  // ---------- Dragging ----------

  /** Starts dragging a plug or the housing on a plane facing the camera. Points are in the bench's own coordinates. */
  beginDrag(name, cameraForwardWorld) {
    const normal = this.toLocalDirection(cameraForwardWorld).negate();
    if (name === "wb:housing") {
      this.dragging = { id: "housing", planePoint: new Vector3(-2.62, 1.095, -0.55).add(this.housingOffset), normal };
      return;
    }
    const id = name.slice("wb:plug:".length);
    const plug = this.plugs[id];
    if (!plug) return;
    if (this.state.plugged[id]) delete this.state.plugged[id];
    this.dragging = { id, planePoint: plug.position.clone(), normal };
    this.state.selectedPart = null;
    this.onChange();
  }

  toLocal(world) { return this.root.worldToLocal(world.clone()); }
  toLocalDirection(dir) {
    const q = new Quaternion();
    this.root.getWorldQuaternion(q);
    return dir.clone().applyQuaternion(q.invert()).normalize();
  }

  drag(rayWorld) {
    const d = this.dragging;
    if (!d) return;
    const origin = this.toLocal(rayWorld.origin);
    const dir = this.toLocalDirection(rayWorld.direction);
    const denom = dir.dot(d.normal);
    if (Math.abs(denom) < 1e-4) return;
    const t = d.planePoint.clone().sub(origin).dot(d.normal) / denom;
    if (t <= 0) return;
    const hit = origin.addScaledVector(dir, t);
    if (d.id === "housing") {
      this.housingOffset.copy(hit.sub(new Vector3(-2.62, 1.095, -0.55)).clamp(new Vector3(-0.6, -0.1, -0.5), new Vector3(0, 0.4, 0.5)));
      return;
    }
    const plug = this.plugs[d.id];
    hit.y = Math.max(hit.y, 0.962);
    hit.clamp(new Vector3(-3.0, 0.3, -1.1), new Vector3(-2.25, 1.6, 0.3));
    plug.position.copy(hit);
    plug.goal.copy(hit);
    this.updateCable(d.id);
  }

  /**
   * Lets go of what's being dragged. A plug snaps into a free connector it fits if it's within 9 cm of it, or (in the
   * browser) if the finger lets go within about 48 points of the connector on screen: the plug slides on a sheet facing
   * you, a few centimeters in front of the connectors, so on screen is where "close enough" really is.
   * `release` is the finger's spot on screen and `toScreen` turns a bench point into a spot on screen.
   */
  endDrag(release = null, toScreen = null) {
    const d = this.dragging;
    if (!d) return;
    this.dragging = null;
    const s = this.state;
    if (d.id === "housing") {
      const off = this.housingOffset.length() > 0.08;
      s.caseOpen = off;
      this.setInsidesVisible(off);
      this.housingOffset.copy(off ? new Vector3(-0.23, -0.105, -0.3) : new Vector3());
      if (off) s.note = "The boards are inside, laid out like the block diagram in the service guide (p. 15). Tap one to name it.";
      return this.onChange();
    }
    const plug = this.plugs[d.id];
    const occupant = (sock) => Object.keys(s.plugged).find((k) => s.plugged[k] === sock);
    let best = null, bestScreen = null;
    for (const sock of plug.sockets) {
      const p = this.sockets[sock];
      if (!p || occupant(sock)) continue;
      if (sock.startsWith("tp.") && !s.caseOpen) continue;
      const dist = p.distanceTo(plug.position);
      if (!best || dist < best[1]) best = [sock, dist];
      const at = release && toScreen ? toScreen(p) : null;
      if (at) {
        const px = Math.hypot(at.x - release.x, at.y - release.y);
        if (!bestScreen || px < bestScreen[1]) bestScreen = [sock, px];
      }
    }
    const into = best && best[1] < 0.09 ? best[0] : bestScreen && bestScreen[1] < 48 ? bestScreen[0] : null;
    if (into) {
      this.plug(d.id, into, true);
    } else {
      plug.goal.copy(d.id === "power" ? plug.position : plug.rest);
      if (d.id === "power") plug.goal.y = 0.965;
      if (d.id === "power" && s.powered) s.note = "Unplugged: the MX450 is running on its battery. Watch the AC light go out.";
      if (d.id === "ppower") plug.goal.copy(plug.position).setY(0.965);
    }
    this.onChange();
  }

  plug(id, socket, animated) {
    const p = this.plugs[id], at = this.sockets[socket];
    if (!p || !at) return;
    p.goal.copy(at);
    if (!animated) p.position.copy(at);
    this.state.plugged[id] = socket;
    this.updateCable(id);
    if (animated) this.pulse = { id, t: 0 };
    this.unpluggedFor = 0;
    if (id === "probe" && socket === "tp.psu" && this.session) {
      const dead = this.session.device.activeFaults.includes("powerSupplyFailed");
      this.state.meterShows = "DC V\n" + (this.state.onAC && !dead ? "15.02" : "0.00");
      if (this.state.onAC) this.run("psuOutput");
      else this.state.note = "No AC, no output: plug the MX450 in before you measure its power supply.";
    }
  }

  /** A cable: from where it leaves its instrument to its plug, sagging a little, never through the cart top. */
  updateCable(id, glowAt = null) {
    const p = this.plugs[id];
    if (!p) return;
    const a = p.origin, b = p.position;
    const sag = Math.min(0.12, a.distanceTo(b) * 0.35);
    const points = [];
    for (let k = 0; k <= 12; k++) {
      const t = k / 12;
      const q = a.clone().lerp(b, t);
      q.y -= sag * 4 * t * (1 - t);
      q.y = Math.max(q.y, 0.958);
      points.push(q);
    }
    // Points are in the bench's coordinates; the cable's parent may sit inside a group with its own offset.
    const parentInverse = new THREE.Matrix4().copy(this.root.matrixWorld).invert().multiply(p.cableParent.matrixWorld).invert();
    const local = points.map((q) => q.clone().applyMatrix4(parentInverse));
    const geometry = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(local), 12, p.radius, 5, false);
    p.cableMesh.geometry.dispose();
    p.cableMesh.geometry = geometry;
    if (glowAt != null) {
      const k = (1 - Math.abs(glowAt - 0.5) * 2) * 0.9;
      p.cableMesh.material.color.copy(p.color).lerp(new Color(0x7cf2a0), k);
    } else {
      p.cableMesh.material.color.copy(p.color);
    }
  }

  // ---------- Every frame ----------

  tick(dt) {
    if (!this.session) return;
    dt = Math.min(dt, 1 / 20);
    this.time += dt;
    const s = this.state;
    const faults = this.session.device.activeFaults;
    this.buttonPress = Math.max(0, this.buttonPress - dt * 6);
    if (this.powerButton) this.powerButton.position.x = this.powerRest.x - this.buttonPress * 0.003;

    // Boot sequence from the service guide (p. 106), quickened.
    if (s.powered && s.bootTime != null) {
      const was = s.booted;
      s.bootTime += dt;
      if (!was && s.booted) this.run("selfTest");
    }
    const b = s.bootTime ?? 0;
    const psuDead = faults.includes("powerSupplyFailed");
    this.setGlow(this.leds.on, !s.powered ? 0x1a1c22 : b < 1.2 ? 0xff3a2a : 0x5be07a);
    this.setGlow(this.leds.ac, s.onAC && !psuDead ? 0x5be07a : 0x1a1c22);
    this.setGlow(this.leds.battery, psuDead ? 0x1a1c22 : !s.onAC && s.powered ? (faults.includes("batteryWorn") ? 0xff3a2a : 0xf2c14e) : 0x5be07a);
    this.lampColors(b);

    if (this.kind === "monitor" && s.powered && !s.onAC && this.dragging?.id !== "power") {
      this.unpluggedFor += dt;
      if (this.unpluggedFor > 1.5 && s.lastTest !== "battery") this.run("battery");
    }

    this.pneumatics(dt, faults);
    this.tickPump(dt);
    if (this.needle) this.needle.quaternion.setFromAxisAngle(X, -gaugeAngle(s.pressure));

    for (const [id, p] of Object.entries(this.plugs)) {
      if (this.dragging?.id === id) { p.head.position.copy(p.position); continue; }
      const d = p.goal.clone().sub(p.position);
      if (d.length() > 0.0005) {
        p.position.addScaledVector(d, Math.min(1, dt * 12));
        this.updateCable(id);
      }
      p.head.position.copy(p.position);
    }
    if (this.pulse) {
      this.pulse.t += dt * 1.6;
      const { id, t } = this.pulse;
      if (t > 1) { this.pulse = null; this.updateCable(id); } else this.updateCable(id, t);
    }

    this.screws.forEach((screw, k) => {
      if (!screw) return;
      if (s.screwsOut.has(k)) {
        this.screwTurn[k] = Math.min(1, this.screwTurn[k] + dt * 2.5);
        screw.quaternion.setFromAxisAngle(X, this.screwTurn[k] * 12);
        screw.position.x = this.screwRest[k].x - this.screwTurn[k] * 0.02;
        if (this.screwTurn[k] >= 1) screw.position.y = Math.max(0.962, screw.position.y - dt * 0.6);
      } else {
        this.screwTurn[k] = 0;
        screw.quaternion.identity();
        screw.position.copy(this.screwRest[k]);
      }
    });
    if (this.housing) this.housing.position.lerp(this.housingOffset, Math.min(1, dt * 10));
  }

  lampColors(b) {
    const s = this.state, off = 0x2a2c34;
    let colors = [off, off, off];
    if (s.powered) {
      if (b < 1.2) colors = [0x2a6a72, 0x6a2a2a, 0x6a2a2a];
      else if (b > 2.4 && b < 2.8) colors[0] = 0x3fd8e0;
      else if (b >= 2.8 && b < 3.2) colors = [0xf2c14e, 0xf2c14e, 0xf2c14e];
      else if (b >= 3.2 && b < 3.6) colors = [0xff3a2a, 0xff3a2a, 0xff3a2a];
      if (this.time < s.alarmTestUntil && Math.floor(this.time * 4) % 2 === 0) colors = [0xff3a2a, 0xff3a2a, 0xff3a2a];
    }
    this.lamps.forEach((lamp, k) => this.setGlow(lamp, colors[k]));
  }

  /** The NBP air path: pumping, holding, letting down to 150, dumping when the valves open, leaking if the hose is cracked. */
  pneumatics(dt, faults) {
    const s = this.state;
    const hoseLeak = faults.includes("nibpHoseLeak");
    const valveStuck = faults.includes("nibpPumpWeak");
    const before = Math.round(s.pressure);
    if (s.plugged.nbp == null) s.pressure = Math.max(0, s.pressure - dt * 200);
    if (this.pumping) s.pressure = Math.min(300, s.pressure + dt * 55);
    if (this.lettingDown) {
      s.pressure = Math.max(150, s.pressure - dt * 40);
      if (s.pressure <= 150.5) {
        this.lettingDown = false;
        s.pressure = 150;
        this.run("nibpAt50");
      }
    }
    if (this.dumping) {
      const floor = valveStuck ? 21 : 3;
      s.pressure = Math.max(floor, s.pressure - dt * 260);
      if (s.pressure <= floor + 0.5) {
        this.dumping = false;
        this.run("nibpInflation");
      }
    }
    if (!this.pumping && !this.lettingDown && !this.dumping && s.valvesClosed && s.pressure > 200) {
      s.pressure -= dt * (hoseLeak ? 19 : 2) / 60 * 8;
      this.heldAt280 = s.pressure > 270 ? this.heldAt280 + dt : 0;
      const results = this.session.device.results;
      if (this.heldAt280 > 1.2 && !results.nibpAt200) this.run("nibpAt200");
      s.leakWatch = (s.leakWatch ?? 0) + dt * 8;
      if (s.leakWatch >= 60) {
        s.leakWatch = null;
        this.run("nibpLeak");
        if (!results.nibpAt200) this.run("nibpAt200");
      }
    } else if (this.pumping) {
      s.leakWatch = null;
    }
    if (!s.valvesClosed && !this.dumping) s.pressure = Math.max(0, s.pressure - dt * 300);
    if (Math.round(s.pressure) !== before) this.onPressure?.();
  }
}

/** 0 mmHg at the lower left, 300 at the lower right: 270 degrees of sweep. */
function gaugeAngle(mmHg) {
  return (-135 + 270 * Math.min(Math.max(mmHg, 0), 300) / 300) * Math.PI / 180;
}
