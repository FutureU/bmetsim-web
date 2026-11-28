// The words beside the machine on the bench, ported from BmetSim/App/World/BenchLettering.swift: the step lettered
// in the air (what this is, what to do with your hands, what you saw, and why), a header with the way back, the
// MX450's own touchscreen, and the instruments' small displays. Long text comes a page at a time; nothing scrolls.

import { parse as parseTerms } from "../terms.js";
import { monitorScreen } from "../screen.js";

const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};

function lettered(title, onClick, { cls = "", arrow = null, chosen = false } = {}) {
  const b = el("button", `w-btn b-letter ${cls}${chosen ? " chosen" : ""}`);
  b.type = "button";
  b.append(el("span", "b-letter-title", title));
  if (arrow) b.append(el("span", "b-arrow", arrow));
  b.addEventListener("click", (e) => { e.stopPropagation(); onClick(); });
  return b;
}

/** Splits text into pages of whole sentences, about `budget` visible characters each (as the app does). */
export function pages(text, budget) {
  const sentences = [];
  let current = "", depth = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    current += c;
    if (c === "[") depth++; else if (c === "]") depth = Math.max(0, depth - 1);
    const next = text[i + 1] ?? " ";
    if (depth === 0 && ".?!:".includes(c) && (next === " " || next === "\n")) { sentences.push(current.trim()); current = ""; }
    else if (depth === 0 && c === "\n" && next === "\n") { sentences.push(current.trim()); current = ""; }
  }
  if (current.trim()) sentences.push(current.trim());
  const visible = (s) => parseTerms(s).reduce((n, seg) => n + (seg.id ? seg.shown.length : seg.text.length), 0);
  const out = [];
  let page = "";
  for (const s of sentences) {
    if (!s) continue;
    if (page && visible(page) + visible(s) > budget) { out.push(page); page = s; } else page += (page ? " " : "") + s;
  }
  if (page) out.push(page);
  return out.length ? out : [""];
}

/** The instruction's tokens: plain words, and {words|part} phrases that light up and point at their part. */
function marked(text) {
  const out = [];
  let rest = text;
  const plain = (s) => s.split(" ").filter(Boolean).forEach((w) => out.push({ words: w }));
  for (;;) {
    const open = rest.indexOf("{");
    const close = open < 0 ? -1 : rest.indexOf("}", open);
    if (open < 0 || close < 0) break;
    plain(rest.slice(0, open));
    const inside = rest.slice(open + 1, close);
    const bar = inside.indexOf("|");
    if (bar >= 0) out.push({ words: inside.slice(0, bar), id: inside.slice(bar + 1) });
    rest = rest.slice(close + 1);
    const m = rest.match(/^[.,;:']+/);
    if (m && out.length) { out[out.length - 1].words += m[0]; rest = rest.slice(m[0].length); }
  }
  plain(rest);
  return out;
}

/** The first four distinct parts an instruction names: one line per part keeps the drawing readable. */
export function callouts(text) {
  const seen = new Set();
  return marked(text).filter((t) => t.id && !seen.has(t.id) && seen.add(t.id)).slice(0, 4);
}

/** What a step's lettering points at. */
export function stepCallouts(step, benchInfo, kind = "monitor") {
  const g = step.goal;
  const k = benchInfo[kind] ?? benchInfo.monitor;
  if (g.type === "judge" || g.type === "runTest") return callouts(k.instructions[g.test] ?? "");
  if (g.type === "findFault") return callouts(k.findFault);
  const body = step.body.toLowerCase();
  const named = [["safety analyzer", "analyzer", "safety analyzer"], ["simulator", "simulator", "patient simulator"], ["mms", "mms", "MMS"],
    ["multi-measurement", "mms", "MMS"], ["manometer", "gauge", "manometer"], ["power button", "power", "power button"], ["alarm lamp", "lamps", "alarm lamps"]];
  const seen = new Set();
  return named.filter(([key, id]) => body.includes(key) && !seen.has(id) && seen.add(id)).map(([, id, words]) => ({ id, words }));
}

/** Above the machine: the way back, the sim's name, and how far along you are. */
export function benchHeader(onBack) {
  const box = el("div", "b-header");
  const back = lettered("", onBack, { cls: "b-back" });
  const title = el("div", "w-title b-header-title");
  const count = el("div", "w-label b-count");
  box.append(back, title, count);
  return {
    el: box,
    update(entry, placeTitle, session) {
      back.querySelector(".b-letter-title").textContent = `← ${placeTitle.toUpperCase()}`;
      title.textContent = entry.title;
      count.textContent = `${Math.min(session.stepIndex + 1, session.lesson.steps.length)} / ${session.lesson.steps.length}`;
    },
  };
}

/** The step, lettered in the air beside the machine. */
export function stepLettering({ glossary, benchInfo, onDone, onNext, citeFor }) {
  const box = el("div", "b-step");
  let page = 0, openTerm = null, lastStep = null;

  function termText(source, cls) {
    const p = el("div", cls);
    for (const seg of parseTerms(source)) {
      if (!seg.id || !glossary.get(seg.id)) { p.append(document.createTextNode(seg.text ?? seg.shown)); continue; }
      const b = el("button", "b-term", seg.shown);
      b.type = "button";
      b.addEventListener("click", (e) => { e.stopPropagation(); openTerm = openTerm === seg.id ? null : seg.id; render.last?.(); });
      p.append(b);
    }
    return p;
  }

  function instruction(text) {
    const row = el("div", "b-instruction");
    row.append(el("span", "b-chevron", "›"));
    const words = el("div", "b-words");
    for (const t of marked(text)) {
      const w = el("span", t.id ? "b-lit" : null, t.words);
      if (t.id) w.dataset.callout = t.id;
      words.append(w, document.createTextNode(" "));
    }
    row.append(words);
    return row;
  }

  function render(session, bench) {
    render.last = () => render(session, bench);
    const step = session.step;
    if (lastStep !== step.id) { page = 0; openTerm = null; lastStep = step.id; bench.state.selectedPart = null; }
    box.replaceChildren();
    if (session.isFinished) {
      box.append(el("div", "w-title b-done", "Done"));
      for (const line of session.lesson.takeaways.slice(0, 4)) {
        const r = el("div", "b-takeaway");
        r.append(el("span", "b-dot", "·"), termText(line, "b-body"));
        box.append(r);
      }
      box.append(lettered("Back to the room", onDone, { arrow: "→", chosen: true, cls: "b-big" }));
      return;
    }
    const rung = el("div", `w-label b-rung${step.rung === "checkride" ? " warm" : ""}`, step.rungTitle);
    box.append(rung, termText(step.title, "w-title b-title"));
    const parts = pages(step.body, 170);
    const last = page >= parts.length - 1;
    box.append(termText(parts[Math.min(page, parts.length - 1)], "b-body"));
    if (openTerm) {
      const t = glossary.get(openTerm);
      const line = el("button", "b-termline");
      line.type = "button";
      line.append(el("span", "b-warm", `${t.official} · `), document.createTextNode(t.plain));
      line.addEventListener("click", (e) => { e.stopPropagation(); openTerm = null; render(session, bench); });
      box.append(line);
    }
    if (!last) {
      box.append(lettered("More", () => { page++; render(session, bench); }, { arrow: "›" }));
      return;
    }
    const g = step.goal;
    const device = session.device;
    const k = benchInfo[device.kind] ?? benchInfo.monitor;
    if (g.type === "quiz") {
      const list = el("div", "b-choices");
      g.choices.forEach((choice, i) => {
        const picked = session.quizChoice === i;
        const b = lettered(choice, () => { session.chooseAnswer(i); onNext(false); }, { chosen: picked, cls: picked ? (session.isStepPassed ? "good" : "warm") : "" });
        b.disabled = session.isStepPassed;
        list.append(b);
      });
      box.append(list);
    } else if (g.type === "judge" || g.type === "runTest") {
      box.append(instruction(k.instructions[g.test] ?? `Run ${g.test} on the bench.`));
      const r = device.results[g.test];
      if (r) {
        const reads = el("div", "b-reads");
        reads.append(el("span", "b-dim", "Reads  "), document.createTextNode(r.measured));
        box.append(reads, el("div", "b-spec", `Spec  ${r.spec}`));
        const cite = citeFor(r.source);
        if (cite) box.append(el("div", "b-cite", `Source: ${cite}`));
        if (g.type === "judge") {
          const row = el("div", "b-row");
          const v = device.verdicts[g.test];
          const pass = lettered("Pass", () => { session.judge(g.test, true); onNext(false); }, { cls: "good", chosen: v === true });
          const fail = lettered("Fail", () => { session.judge(g.test, false); onNext(false); }, { cls: "warm", chosen: v === false });
          pass.disabled = fail.disabled = session.isStepPassed;
          row.append(pass, fail);
          box.append(row);
        }
      }
    } else if (g.type === "findFault") {
      box.append(instruction(k.findFault));
      const id = bench.state.selectedPart;
      const part = id && device.parts.find((p) => p.id === id);
      if (part) {
        const row = el("div", "b-row");
        row.append(el("div", "w-title b-part", part.label));
        if (!session.isStepPassed) row.append(lettered("Replace it", () => bench.replaceSelected(), { cls: "warm", arrow: "→", chosen: session.faultGuess === id }));
        box.append(row);
      }
    }
    if (bench.state.note && !session.isStepPassed) box.append(el("div", "b-note", bench.state.note));
    if (session.isStepPassed && g.type !== "read" && step.why) {
      const r = el("div", "b-why");
      r.append(el("span", "b-check", "✓"), termText(step.why, "b-body"));
      box.append(r);
    } else if (session.hasWrongAnswer && step.wrongAnswer) {
      box.append(el("div", "b-note", step.wrongAnswer));
    }
    const actions = el("div", "b-row b-actions");
    if (session.isStepPassed) {
      actions.append(lettered("Continue", () => onNext(true), { arrow: "→", chosen: true, cls: "b-big" }));
    } else if (session.hasMoreHints || session.visibleHints.length) {
      const hint = session.visibleHints.at(-1);
      actions.append(lettered(hint ?? "Hint", () => { session.showHint(); render(session, bench); }, { cls: "b-hint" }));
    }
    const page_ = k.pages[g.test ?? bench.state.lastTest];
    if (page_) actions.append(el("span", "w-label b-manual", `${device.kind === "pump" ? "Technical service manual" : "Service guide"} p. ${page_}`));
    box.append(actions);
  }

  return { el: box, render };
}

/** The MX450's touchscreen: dark when off, starting up, then its waves and numbers, and its keys. In service mode, NBP. */
export function mx450Screen(bench) {
  const box = el("div", "b-mx450");
  const live = el("div", "b-mx-live");
  const service = el("div", "b-mx-service");
  const keys = el("div", "b-mx-keys");
  const battery = el("div", "b-mx-battery", "ON BATTERY");
  const boot = el("div", "b-mx-boot", "Starting up");
  box.append(boot, live, service, keys, battery);
  let monitor = null, monitorKey = null, sig = null;

  const key = (title, on, id) => {
    const b = el("button", `b-mx-key${on ? " on" : ""}`, title);
    b.type = "button";
    b.addEventListener("click", (e) => { e.stopPropagation(); bench.screenKey(id); });
    return b;
  };

  return {
    el: box,
    update(session) {
      const s = bench.state;
      const b = s.bootTime ?? 0;
      const phase = !s.powered ? "off" : b < 1.2 ? "dark" : b < 2.0 ? "logo" : !s.booted ? "keys" : "on";
      const screenData = session?.device.screen;
      const nextSig = [phase, s.serviceMode, s.valvesClosed, Math.round(s.pressure), s.leakWatch == null ? -1 : Math.floor(s.leakWatch), s.onAC, JSON.stringify(screenData)].join("|");
      if (nextSig === sig) return;
      sig = nextSig;
      box.dataset.phase = phase;
      boot.hidden = phase !== "logo";
      battery.hidden = !(phase === "on" && !s.onAC);
      keys.hidden = !(phase === "keys" || phase === "on");
      keys.replaceChildren(key("Service", s.serviceMode, "service"));
      if (s.serviceMode) keys.append(key("Close Valves", s.valvesClosed, "valves"));
      keys.append(key("Alarm Test", false, "alarm"));
      keys.querySelectorAll("button").forEach((k) => { k.disabled = phase !== "on"; });
      live.hidden = !(phase === "on" && !s.serviceMode);
      service.hidden = !(phase === "on" && s.serviceMode);
      if (!live.hidden && screenData) {
        const k = JSON.stringify(screenData);
        if (!monitor) { monitor = monitorScreen(screenData); live.append(monitor.el); }
        else if (k !== monitorKey) monitor.update(screenData);
        monitorKey = k;
      }
      if (!service.hidden) {
        service.replaceChildren(
          el("div", "b-mx-small", "SERVICE A  ·  NBP"),
          el("div", "b-mx-big", String(Math.round(s.pressure))),
          el("div", "b-mx-small", `mmHg   valves ${s.valvesClosed ? "closed" : "open"}`));
        if (s.leakWatch != null) service.append(el("div", "b-mx-watch", `watching  ${Math.max(0, Math.floor(60 - s.leakWatch))} s`));
      }
    },
  };
}

/** An instrument's small backlit display. */
export function lcd() {
  const box = el("div", "b-lcd");
  const text = el("div", "b-lcd-text");
  box.append(text);
  return { el: box, set(t) { if (text.textContent !== t) text.textContent = t; } };
}

/** The Alaris PC unit's screen: channel A's program and status, the patient-side pressure, alarms, and soft keys. */
export function alarisScreen(bench) {
  const box = el("div", "b-alaris");
  let sig = null;
  const key = (title, id) => {
    const b = el("button", "b-mx-key", title);
    b.type = "button";
    b.addEventListener("click", (e) => { e.stopPropagation(); bench.pumpKey(id); });
    return b;
  };
  return {
    el: box,
    update() {
      const s = bench.state;
      const phase = !s.pumpOn ? "off" : !s.pumpBooted ? "boot" : "on";
      const next = [phase, s.infusing, s.delivered.toFixed(1), s.patientPressure.toFixed(1), s.pumpMessage].join("|");
      if (next === sig) return;
      sig = next;
      box.replaceChildren();
      box.dataset.phase = phase;
      if (phase === "boot") box.append(el("div", "b-al-boot", "Starting up"));
      if (phase !== "on") return;
      const head = el("div", "b-al-head");
      head.append(el("span", "b-al-a", "A"), el("span", `b-al-status${s.infusing ? " on" : ""}`, s.infusing ? "INFUSING" : "STANDBY"));
      box.append(head,
        el("div", "b-al-rate", "Rate  100 mL/h"),
        el("div", "b-al-line", `Delivered  ${s.delivered.toFixed(1)} mL`),
        el("div", "b-al-line", `Patient side  ${s.patientPressure.toFixed(1)} psi`));
      if (s.pumpMessage) box.append(el("div", "b-al-msg", s.pumpMessage));
      const keys = el("div", "b-al-keys");
      keys.append(key("Start", "start"), key("Alarm Test", "alarm"));
      box.append(keys);
    },
  };
}
