// One complete work order, start to finish: intake → test bench → find the fault → repair and
// retest → the work-order record. All device facts (complaint, readings, limits, sources, parts,
// screens, feedback) come from content/monitor.json, exported from the iOS app's Swift content.
// This file holds only the page's own wording and the flow.

import { loadDevice, loadGlossary, loadSources, stateKey, parseKey, afterReplacing, findStep, citation } from "./content.js";
import { useGlossary, rich, termButton, plainWords } from "./terms.js";
import { monitorScreen } from "./screen.js";
import * as store from "./store.js";

const ORDER = {
  kind: "monitor",
  faultStep: "spo2-dashes",
  verifyStep: "verify-spo2",
  storageKey: "bmetsim.workorder.spo2-never-reads.v1",
};

const STAGES = [
  { id: "intake", name: "Order" },
  { id: "bench", name: "Test" },
  { id: "diagnose", name: "Diagnose" },
  { id: "repair", name: "Repair" },
  { id: "record", name: "Record" },
];

// Plain-words headings for the test groups, and the gear each group uses.
const GROUPS = {
  "Electrical safety": { name: "Electrical safety", gear: "With the [[safety-analyzer|safety analyzer]]: is the case safe to touch, and the patient side safe to connect?" },
  General: { name: "General", gear: "Power-on, alarm and battery checks, with a [[multimeter]] on the power supply." },
  ECG: { name: "ECG (heart signal)", gear: "The [[patient-simulator|patient simulator]] stands in for a patient's heart." },
  SpO2: { name: "SpO2 (blood oxygen)", gear: "An adult finger sensor on your own finger, as the service guide says to test it." },
  NIBP: { name: "Blood pressure (NIBP)", gear: "A [[manometer|reference manometer]] and a test chamber stand in for an arm." },
  Temperature: { name: "Temperature", gear: "The patient simulator sends a known temperature." },
};

// Which glossary card explains each test (the plain words themselves live in the shared glossary).
const TEST_TERMS = {
  groundResistance: "protective-earth",
  equipmentLeakage: "equipment-leakage",
  patientLeakage: "patient-leakage",
  selfTest: "self-test",
  ecgRate: "ecg",
  leadsOff: "leads-off",
  ecgCalibration: "patient-simulator",
  spo2: "spo2",
  nibpLeak: "leak-test",
  nibpAt200: "manometer",
  nibpAt50: "manometer",
  nibpInflation: "nibp",
  temperature: "thermistor",
  alarmSound: "pm",
  battery: "battery",
  psuOutput: "power-supply",
};

const app = document.getElementById("app");
const stagesEl = document.getElementById("stages");

let device, sources, faultStep, verifyStep, lesson, startFaults, testsById, partsById;
let state;

// ---------- tiny DOM helper ----------

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (v === true) el.setAttribute(k, "");
    else el.setAttribute(k, v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

const label = (text) => h("span", { class: "label" }, text);

// ---------- state ----------

function fresh() {
  return {
    stage: "intake",
    number: `WO-${Math.floor(10000 + Math.random() * 90000)}`,
    opened: null,
    closed: null,
    ran: [], // test ids run on the faulty monitor, in order
    verdicts: {}, // test id → "pass" | "fail", once marked correctly
    picks: [], // wrong parts tried before the right one
    replaced: null,
    verifyRan: false,
    verifyVerdict: null,
  };
}

function save() {
  store.save(ORDER.storageKey, state);
}

function go(stage) {
  state.stage = stage;
  save();
  render();
  window.scrollTo({ top: 0 });
  app.querySelector("h1, h2")?.focus({ preventScroll: true });
}

function currentFaults() {
  return state.replaced ? afterReplacing(device, startFaults, state.replaced) : startFaults;
}

function deviceState(faults) {
  return device.states[stateKey(ORDER.kind, faults)];
}

// ---------- shared pieces ----------

function renderStages() {
  const idx = STAGES.findIndex((s) => s.id === (state.stage === "verify" ? "repair" : state.stage));
  stagesEl.replaceChildren(...STAGES.map((s, i) => h("li", {
    class: i < idx ? "done" : i === idx ? "now" : "",
    "aria-current": i === idx ? "step" : null,
  }, s.name)));
}

function cite(sourceText) {
  const c = citation(sources, sourceText);
  if (!c) return null;
  return h("p", { class: "cite" }, "Source: ",
    c.entry ? h("a", { href: `sources.html#${c.entry.id}` }, c.text) : c.text);
}

function startOverLink() {
  return h("p", { class: "no-print small", style: "text-align:center;margin-top:28px" },
    h("button", { type: "button", class: "linkish", onclick: startOver }, "Start this work order over"));
}

function startOver() {
  if (state.stage !== "intake" && state.stage !== "record" && !confirm("Start over? Your progress on this work order will be cleared.")) return;
  store.clear(ORDER.storageKey);
  state = fresh();
  go("intake");
}

function workOrderTitle() {
  return faultStep.title.replace(/^Work order:\s*/i, "");
}

// ---------- a test you can run ----------

/**
 * One test on the bench: tap to open, see how it's hooked up, run it, read the result,
 * then mark it Pass or Fail. `mode` is "bench" (faulty monitor) or "verify" (after the repair).
 */
function testRow(test, mode, onChange) {
  const faults = currentFaults();
  const result = deviceState(faults).results[test.id];
  const ran = () => (mode === "verify" ? state.verifyRan : state.ran.includes(test.id));
  const verdict = () => (mode === "verify" ? state.verifyVerdict : state.verdicts[test.id]);

  const bodyId = `t-${mode}-${test.id}`;
  const chip = h("span", { class: "chip" });
  const head = h("button", { type: "button", class: "test-head", "aria-expanded": "false", "aria-controls": bodyId },
    h("span", { class: "t" }, test.title), chip);
  const body = h("div", { class: "test-body", id: bodyId, hidden: true });
  const row = h("div", { class: "test", "data-test": test.id }, head, body);

  function paintChip() {
    const v = verdict();
    chip.className = `chip ${v ?? (ran() ? "ran" : "")}`;
    chip.textContent = v === "pass" ? "Pass" : v === "fail" ? "Fail" : ran() ? "Ran" : "Not run";
  }

  function paintBody(justRan = false) {
    body.replaceChildren();
    const term = TEST_TERMS[test.id];
    if (term && plainWords(term)) {
      body.append(h("p", { class: "small" }, termButton(term, glossaryName(term)), ": ", plainWords(term)));
    }
    body.append(h("p", { class: "setup", style: "margin-top:8px" }, h("strong", {}, "Hook-up: "), result.setup));

    if (!ran()) {
      const run = h("button", { type: "button", class: "btn primary block", style: "margin-top:14px" }, "Run test");
      run.addEventListener("click", () => {
        run.disabled = true;
        run.textContent = "Measuring…";
        setTimeout(() => {
          if (mode === "verify") state.verifyRan = true;
          else state.ran.push(test.id);
          save();
          paintChip();
          paintBody(true);
          onChange?.();
        }, 380);
      });
      body.append(run);
      return;
    }

    const reading = h("div", { class: "reading", "aria-live": "polite" },
      label("Reading"),
      h("p", { class: "measured" }, result.measured),
      h("p", { class: "spec" }, h("span", { class: "muted" }, "Should be: "), result.spec),
      cite(result.source));
    body.append(reading);

    const feedback = h("div", { "aria-live": "polite" });
    const v = verdict();
    if (v) {
      feedback.append(h("p", { class: `note ${v === "pass" ? "good" : "warn"}`, style: "margin-top:14px" },
        v === "pass" ? "Marked Pass: the reading is inside the spec." : "Marked Fail: the reading is outside the spec. That's a lead."));
      body.append(feedback);
      return;
    }

    const ask = h("p", { style: "margin-top:14px;font-weight:600" }, "Is it ", termButton("in-spec", "in spec"), "?");
    const pass = h("button", { type: "button", class: "btn" }, "Pass");
    const fail = h("button", { type: "button", class: "btn" }, "Fail");
    const judge = (choice) => {
      const correct = (choice === "pass") === result.passed;
      if (correct) {
        if (mode === "verify") state.verifyVerdict = choice;
        else state.verdicts[test.id] = choice;
        save();
        paintChip();
        paintBody();
        onChange?.();
        return;
      }
      feedback.replaceChildren(h("div", { class: "note warn stack-sm", style: "margin-top:14px" },
        h("p", {}, rich(verifyStep.wrongAnswer)),
        ...verifyStep.hints.map((hint) => h("p", { class: "muted small" }, rich(hint)))));
    };
    pass.addEventListener("click", () => judge("pass"));
    fail.addEventListener("click", () => judge("fail"));
    body.append(ask, h("div", { class: "judge" }, pass, fail), feedback);
    if (justRan) reading.scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }

  head.addEventListener("click", () => {
    const open = body.hidden;
    body.hidden = !open;
    row.classList.toggle("open", open);
    head.setAttribute("aria-expanded", String(open));
  });

  paintChip();
  paintBody();
  return row;
}

let glossaryMap;

/** Short name for a term link: the glossary's official name without its bracketed part. */
function glossaryName(id) {
  const t = glossaryMap.get(id);
  return t ? t.official.replace(/\s*\(.*\)\s*$/, "") : id;
}

// ---------- stages ----------

function intake() {
  const rows = h("div", { class: "rows" },
    row("Device", device.name),
    row("Asset tag", device.assetTag),
    row("Type", `${lesson.workOrderType} (fix a reported problem)`),
    row("Reported by", "Nursing"),
  );
  return h("div", { class: "wrap stack fade-in" },
    h("div", { class: "stack-sm" },
      label(`Work order ${state.number}`),
      h("h1", { tabindex: "-1" }, workOrderTitle())),
    h("div", { class: "card stack" },
      rows,
      h("div", { class: "stack-sm" }, label("Problem"), h("p", { class: "lead" }, rich(faultStep.body)))),
    h("div", { class: "stack-sm" },
      h("h3", {}, "Your job"),
      h("p", {}, rich(faultStep.doThis)),
      h("p", { class: "muted small" }, "Every reading, limit and part comes from this monitor's ",
        termButton("service-manual", "service guide"), ", with the page shown. Tap any underlined word for plain words.")),
    h("button", {
      type: "button", class: "btn primary block",
      onclick: () => { state.opened ??= new Date().toISOString(); go("bench"); },
    }, "Take it to the bench"),
    startOverLink());
}

function row(k, v) {
  return h("div", { class: "row" }, h("span", { class: "k" }, k), h("span", { class: "v" }, v));
}

function bench() {
  const s = deviceState(currentFaults());
  const screen = monitorScreen(s.screen);

  const tally = h("p", { class: "tally" });
  const next = h("button", { type: "button", class: "btn primary block", onclick: () => go("diagnose") }, "Choose the part to replace");
  const update = () => {
    const judged = Object.keys(state.verdicts).length;
    const failed = Object.values(state.verdicts).filter((v) => v === "fail").length;
    tally.textContent = state.ran.length
      ? `${state.ran.length} run · ${judged} marked · ${failed} failed`
      : "Run a test to start";
    next.disabled = judged === 0;
  };

  const groups = [];
  for (const t of device.tests) {
    let g = groups.find((x) => x.name === t.group);
    if (!g) groups.push((g = { name: t.group, tests: [] }));
    g.tests.push(t);
  }

  const list = h("div", {},
    ...groups.map((g) => h("section", { class: "group", "aria-label": GROUPS[g.name]?.name ?? g.name },
      h("div", { class: "group-head" },
        h("h3", {}, GROUPS[g.name]?.name ?? g.name),
        GROUPS[g.name] ? h("p", { class: "small muted" }, rich(GROUPS[g.name].gear)) : null),
      h("div", { class: "tests" }, ...g.tests.map((t) => testRow(t, "bench", update))))));

  update();

  return h("div", { class: "wrap wide fade-in" },
    h("div", { class: "bench" },
      h("div", { class: "side stack" },
        h("div", { class: "stack-sm" },
          label(`Work order ${state.number} · ${device.assetTag}`),
          h("h2", { tabindex: "-1" }, "Test bench"),
          h("p", { class: "muted" }, rich(faultStep.body))),
        h("div", {}, screen.el, h("p", { class: "monitor-cap" }, "The monitor on your bench, as it is now."))),
      h("div", {},
        h("p", { class: "small muted", style: "margin-bottom:18px" }, "Open a test, run it, then mark it Pass or Fail against its spec. Run as many as you need."),
        list,
        h("div", { class: "bar" }, tally, next))),
    startOverLink());
}

function failedSoFar() {
  const s = deviceState(startFaults);
  return Object.entries(state.verdicts)
    .filter(([, v]) => v === "fail")
    .map(([id]) => ({ test: testsById.get(id), result: s.results[id] }));
}

function diagnose() {
  const failed = failedSoFar();
  let chosen = null;
  const feedback = h("div", { "aria-live": "polite" });
  const replace = h("button", { type: "button", class: "btn primary block", disabled: true }, "Replace this part");

  const parts = h("div", { class: "parts", role: "radiogroup", "aria-label": "Replaceable parts" },
    ...device.parts.map((p) => {
      const input = h("input", { type: "radio", name: "part", value: p.id });
      const el = h("label", { class: "part" }, input,
        h("span", {}, h("span", { class: "pl" }, p.label),
          p.term && plainWords(p.term) ? h("span", { class: "pp", style: "display:block" }, `${glossaryName(p.term)}: ${plainWords(p.term)}`) : null));
      input.addEventListener("change", () => {
        chosen = p.id;
        parts.querySelectorAll(".part").forEach((x) => x.classList.toggle("chosen", x === el));
        replace.disabled = false;
        feedback.replaceChildren();
      });
      return el;
    }));

  replace.addEventListener("click", () => {
    if (!chosen) return;
    if (chosen === faultStep.goal.part) {
      state.replaced = null;
      state.chosen = chosen;
      go("repair");
      return;
    }
    if (!state.picks.includes(chosen)) state.picks.push(chosen);
    save();
    const lines = [h("p", {}, rich(faultStep.wrongAnswer))];
    if (failed.length) {
      lines.push(h("p", { class: "small muted" }, `Failed so far: ${failed.map((f) => f.test.title).join(", ")}.`));
    } else {
      lines.push(h("p", { class: "small muted" }, "You haven't marked a failed test yet. The bench is the place to find one."));
    }
    feedback.replaceChildren(h("div", { class: "note warn stack-sm" }, ...lines));
    feedback.scrollIntoView({ block: "nearest" });
  });

  return h("div", { class: "wrap stack fade-in" },
    h("div", { class: "stack-sm" },
      label(`Work order ${state.number}`),
      h("h2", { tabindex: "-1" }, "Find the fault"),
      h("p", {}, "Which part would you replace?")),
    h("div", { class: "card stack-sm" },
      label("What your tests found"),
      failed.length
        ? h("ul", { class: "takeaways" }, ...failed.map((f) => h("li", {}, h("strong", {}, f.test.title), `: ${f.result.measured}`)))
        : h("p", { class: "muted" }, "No failed tests marked yet.")),
    parts,
    feedback,
    replace,
    h("p", { style: "text-align:center" }, h("button", { type: "button", class: "linkish", onclick: () => go("bench") }, "Back to the test bench")),
    startOverLink());
}

function repair() {
  const part = partsById.get(faultStep.goal.part);
  const done = state.replaced === part.id;
  const s = deviceState(currentFaults());
  const screen = monitorScreen(s.screen);

  const intro = h("div", { class: "stack-sm" },
    label(`Work order ${state.number}`),
    h("h2", { tabindex: "-1" }, done ? verifyStep.title : "Repair"));

  const why = h("div", { class: "note good stack-sm" },
    h("p", { style: "font-weight:600" }, `${part.label}: that's the one.`),
    h("p", {}, rich(faultStep.why)));

  if (!done) {
    const swap = h("button", { type: "button", class: "btn primary block" }, `Replace the ${part.label}`);
    swap.addEventListener("click", () => {
      state.replaced = part.id;
      state.stage = "verify";
      save();
      render();
      window.scrollTo({ top: 0 });
    });
    return h("div", { class: "wrap stack fade-in" },
      intro,
      why,
      h("div", { class: "card stack-sm" },
        label("Part to replace"),
        h("p", { style: "font-weight:600" }, part.label),
        part.term ? h("p", { class: "small muted" }, `${glossaryName(part.term)}: ${plainWords(part.term)}`) : null),
      h("div", {}, screen.el, h("p", { class: "monitor-cap" }, "Before the repair.")),
      swap,
      startOverLink());
  }

  // After the swap: the retest that proves the repair.
  const spo2Test = testsById.get(verifyStep.goal.test);
  const finish = h("div", { "aria-live": "polite" });
  const paintFinish = () => {
    finish.replaceChildren();
    if (state.verifyVerdict === "pass") {
      finish.append(
        h("p", { class: "note good" }, rich(verifyStep.why)),
        h("button", {
          type: "button", class: "btn primary block", style: "margin-top:16px",
          onclick: () => { state.closed ??= new Date().toISOString(); go("record"); },
        }, "Close out the work order"));
    }
  };
  paintFinish();

  const testEl = testRow(spo2Test, "verify", paintFinish);
  // Open the retest straight away.
  testEl.querySelector(".test-head").click();

  return h("div", { class: "wrap stack fade-in" },
    intro,
    h("p", { class: "small muted" }, `Replaced: ${part.label}.`),
    h("div", {}, screen.el, h("p", { class: "monitor-cap" }, "After the repair.")),
    h("p", {}, rich(verifyStep.body)),
    h("p", { class: "muted" }, rich(verifyStep.doThis)),
    testEl,
    finish,
    startOverLink());
}

function record() {
  const part = partsById.get(faultStep.goal.part);
  const before = deviceState(startFaults);
  const after = deviceState(currentFaults());
  const verifyTest = testsById.get(verifyStep.goal.test);
  const verify = after.results[verifyTest.id];
  const fmt = (iso) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "");

  const testsTable = h("table", {},
    h("thead", {}, h("tr", {}, h("th", {}, "Test"), h("th", {}, "Reading"), h("th", {}, "Spec"), h("th", {}, "Result"))),
    h("tbody", {}, ...state.ran.map((id) => {
      const t = testsById.get(id);
      const r = before.results[id];
      const c = citation(sources, r.source);
      return h("tr", {},
        h("td", { class: "test-name" }, t.title, c ? h("div", { class: "src" }, c.text) : null),
        h("td", { "data-label": "Reading" }, r.measured),
        h("td", { "data-label": "Spec" }, r.spec),
        h("td", { "data-label": "Result", class: r.passed ? "ok" : "bad" }, r.passed ? "Pass" : "Fail"));
    })));

  const vc = citation(sources, verify.source);

  return h("div", { class: "wrap stack fade-in" },
    h("div", { class: "card record stack" },
      h("div", { class: "stack-sm" },
        label("Work-order record"),
        h("h2", { tabindex: "-1" }, `${state.number}: ${workOrderTitle()}`),
        h("span", { class: "status" }, "Closed · returned to service")),
      h("div", { class: "rows" },
        row("Device", device.name),
        row("Asset tag", device.assetTag),
        row("Type", lesson.workOrderType),
        row("Opened", fmt(state.opened)),
        row("Closed", fmt(state.closed)),
        row("Technician", "BMET trainee (training simulation)")),
      h("div", { class: "stack-sm" }, label("Problem reported"), h("p", {}, rich(faultStep.body))),
      h("div", { class: "stack-sm" }, label("Tests as found"), testsTable),
      h("div", { class: "stack-sm" }, label("Diagnosis"),
        h("p", {}, `Failed part: ${part.label}. `, rich(faultStep.why))),
      h("div", { class: "stack-sm" }, label("Action taken"), h("p", {}, `Replaced the ${part.label}.`)),
      h("div", { class: "stack-sm" }, label("Verification"),
        h("p", {}, `${verifyTest.title}: ${verify.measured} (spec ${verify.spec}). `,
          h("span", { class: verify.passed ? "ok" : "bad" }, verify.passed ? "Pass." : "Fail.")),
        vc ? h("p", { class: "src" }, `Source: ${vc.text}`) : null)),
    h("div", { class: "stack-sm" },
      h("h3", {}, "Worth remembering"),
      h("ul", { class: "takeaways" }, ...lesson.takeaways.map((t) => h("li", {}, rich(t))))),
    h("div", { class: "actions no-print" },
      h("button", { type: "button", class: "btn primary block", onclick: () => window.print() }, "Print or save as PDF"),
      h("button", { type: "button", class: "btn block", onclick: startOver }, "Start a new work order")),
    h("p", { class: "small muted no-print" }, "This record is saved in this browser only. Nothing is sent anywhere."));
}

// ---------- boot ----------

function render() {
  renderStages();
  const view = { intake, bench, diagnose, repair, verify: repair, record }[state.stage] ?? intake;
  document.querySelectorAll(".top, .stages").forEach((el) => el.classList.toggle("wide", state.stage === "bench"));
  app.replaceChildren(view());
  document.title = `${workOrderTitle()} · BmetSim work order`;
}

async function boot() {
  try {
    [device, glossaryMap, sources] = await Promise.all([loadDevice(ORDER.kind), loadGlossary(), loadSources()]);
  } catch (err) {
    app.replaceChildren(h("div", { class: "wrap stack" },
      h("h2", {}, "The work order didn't load"),
      h("p", { class: "muted" }, "Check your connection and reload the page."),
      h("p", { class: "small muted" }, String(err.message || err))));
    return;
  }
  useGlossary(glossaryMap);
  ({ step: faultStep, lesson } = findStep(device, ORDER.faultStep));
  ({ step: verifyStep } = findStep(device, ORDER.verifyStep));
  startFaults = parseKey(faultStep.device).faults;
  testsById = new Map(device.tests.map((t) => [t.id, t]));
  partsById = new Map(device.parts.map((p) => [p.id, p]));

  const saved = store.load(ORDER.storageKey);
  state = saved && saved.number ? { ...fresh(), ...saved } : fresh();
  render();
}

boot();
