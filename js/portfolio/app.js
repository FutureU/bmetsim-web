// The portfolio pages, drawn from data: portfolio/profile.json, portfolio/index.json (written by
// scripts/portfolio.py from portfolio/entries/*.json), competencies, categories and education.
// Simulated service records pull their readings from the simulator's own content files, so a record
// and the simulator can never disagree.

import { loadSources, citation } from "../content.js";

const KINDS = {
  physical: { label: "Physical project", plain: "Hands-on work on real equipment or components." },
  coursework: { label: "Supervised coursework", plain: "Lab work done in class under an instructor." },
  simulated: { label: "Simulated exercise", plain: "Done in a simulator, not on real equipment." },
  independent: { label: "Independent project", plain: "Self-directed work outside class." },
};

const json = (path) => fetch(path).then((r) => {
  if (!r.ok) throw new Error(`${path}: ${r.status}`);
  return r.json();
});

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (v === true) el.setAttribute(k, "");
    else el.setAttribute(k, v);
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

const kindTag = (kind) => h("span", { class: `kind kind-${kind}`, title: KINDS[kind]?.plain }, KINDS[kind]?.label ?? kind);
const previewing = new URLSearchParams(location.search).has("preview");
const entryHref = (e) => (e.type === "record" ? "record.html" : "project.html") + `?id=${encodeURIComponent(e.id)}${previewing ? "&preview" : ""}`;

function legend() {
  return h("div", { class: "legend", "aria-label": "Kinds of evidence" },
    ...Object.keys(KINDS).map((k) => h("span", {}, kindTag(k), KINDS[k].plain)));
}

let cache = {};
async function data() {
  if (cache.ready) return cache;
  const [profile, index, competencies, categories, education] = await Promise.all([
    // ?preview shows drafts too, on Kingston's Mac before anything is published.
    json("portfolio/profile.json"), json(new URLSearchParams(location.search).has("preview") ? "portfolio/preview-index.json" : "portfolio/index.json"),
    json("portfolio/competencies.json"),
    json("portfolio/categories.json"), json("portfolio/education.json"),
  ]);
  cache = { profile, entries: index.entries, competencies: competencies.competencies, categories: categories.categories, education, ready: true };
  return cache;
}

// ---------- Simulated records: readings from the simulator's content ----------

async function resolveSimulated(entry) {
  const sim = entry.simulator;
  const [content, sources] = await Promise.all([json(`content/${sim.content}.json`), loadSources()]);
  const lesson = content.lessons.find((l) => l.id === sim.lesson);
  const step = lesson?.steps.find((s) => s.id === sim.step);
  const causeStep = lesson?.steps.find((s) => s.id === sim.causeStep);
  const title = (id) => content.tests.find((t) => t.id === id)?.title ?? id;
  const part = content.parts.find((p) => p.id === sim.part);
  const reading = (state, test) => {
    const r = content.states[state]?.results[test];
    if (!r) return null;
    const c = citation(sources, r.source);
    return { test: title(test), reading: r.measured, spec: r.spec, passed: r.passed, setup: r.setup, source: c?.text ?? r.source, sourceId: c?.entry?.id };
  };
  const asFound = sim.asFound.map((t) => reading(sim.faultState, t)).filter(Boolean);
  const verify = sim.verify.map((t) => reading(sim.fixedState, t)).filter(Boolean);
  const failed = asFound.filter((r) => !r.passed);
  return {
    assetId: content.assetTag,
    reported: entry.record.reported ?? step?.body,
    findings: failed.length
      ? failed.map((r) => `${r.test}: ${r.reading} (specification ${r.spec}).`).join(" ") + ` Other tests within specification.`
      : "All tests within specification.",
    diagnostics: asFound,
    rootCause: part ? `${part.label}.` + (causeStep?.why ? ` ${stripTerms(causeStep.why)}` : "") : null,
    correctiveAction: part ? `Replaced the ${part.label.toLowerCase()}.` : null,
    verification: verify,
    documents: [...new Map([...asFound, ...verify].map((r) => [r.source, r])).values()].map((r) => ({ text: r.source, id: r.sourceId })),
    scenario: `BmetSim scenario: ${lesson?.title ?? sim.lesson}${step ? `, "${step.title.replace(/^Work order:\s*/i, "")}"` : ""}.`,
  };
}

const stripTerms = (s) => s.replace(/\[\[([^|\]]+)\|([^\]]+)\]\]/g, "$2").replace(/\[\[([^\]]+)\]\]/g, (_, id) => id.replace(/-/g, " "));

// ---------- Pieces ----------

function clause(title, ...content) {
  return h("section", { class: "clause", "aria-label": title }, h("h2", {}, title), h("div", { class: "body" }, ...content));
}
const list = (items, ordered = false) => h(ordered ? "ol" : "ul", {}, ...items.map((i) => h("li", {}, i)));
const result = (passed) => h("span", { class: `result ${passed ? "pass" : "fail"}` }, passed ? "Pass" : "Fail");

// ---------- Tolerance bars ----------
// Reads the allowed range out of a specification written in words ("150 ± 3 mmHg", "100 mL/h ± 5%",
// "0.30 Ω or less", "843–1133 mA", "Alarm between 6 and 9 psi") and the number out of the reading.
// Anything it can't read with certainty (no number, several ranges, a limit "or more") gets no bar.
const N = String.raw`(\d+(?:\.\d+)?)`;
function tolerance(reading, spec) {
  if (typeof reading !== "string" || typeof spec !== "string" || spec.includes(";")) return null;
  // A number that stands on its own: the "2" in "SpO2" or "cmH2O" is part of a word, not a reading.
  const m = reading.replace(/−/g, "-").match(/(?<![A-Za-z\d.])-?\d+(?:\.\d+)?/);
  if (!m) return null;
  const s = spec.replace(/−/g, "-");
  let r, lo, hi, oneSided = false;
  if ((r = s.match(new RegExp(String.raw`(?:less than|under)\s+${N}`, "i")) ?? s.match(new RegExp(String.raw`${N}\s*[^\d\s,;()]*\s+or less`, "i")))) { lo = 0; hi = +r[1]; oneSided = true; }
  else if ((r = s.match(new RegExp(String.raw`between\s+${N}\s*[^\d\s]*\s+and\s+${N}`, "i")))) { lo = +r[1]; hi = +r[2]; }
  else if ((r = s.match(new RegExp(String.raw`${N}\s*[^\d\s;,()]*\s*(?:to|–)\s*${N}`)))) { lo = +r[1]; hi = +r[2]; }
  else if ((r = s.match(new RegExp(String.raw`${N}\s*[^\d±]*?\s*±\s*${N}\s*%`)))) { lo = +r[1] * (1 - r[2] / 100); hi = +r[1] * (1 + r[2] / 100); }
  else if ((r = s.match(new RegExp(String.raw`${N}\s*±\s*${N}`)))) { lo = +r[1] - +r[2]; hi = +r[1] + +r[2]; }
  else return null;
  return hi > lo ? { value: +m[0], lo, hi, oneSided } : null;
}

function tolBar(reading, spec, passed) {
  const t = tolerance(reading, spec);
  if (!t) return null;
  const W = 132, span = t.hi - t.lo;
  let d0 = t.oneSided ? 0 : t.lo - span * 0.6, d1 = t.hi + span * 0.6;
  d0 = Math.min(d0, t.value - span * 0.08);
  d1 = Math.max(d1, t.value + span * 0.08);
  const x = (v) => Math.round(((v - d0) / (d1 - d0)) * W * 10) / 10;
  const inside = t.value >= t.lo && t.value <= t.hi;
  const ok = passed ?? inside;
  return h("span", { class: `tol${ok ? "" : " out"}`, "aria-hidden": "true", "data-x": x(t.value) },
    h("span", { class: "track" }),
    h("span", { class: "band", style: `left:${x(t.lo)}px;width:${Math.max(2, x(t.hi) - x(t.lo))}px` }),
    h("span", { class: "needle", style: `transform:translateX(${x(t.value)}px)` }));
}

function readingsTable(rows) {
  return h("div", { class: "table-scroll" }, h("table", { class: "data stack" },
    h("thead", {}, h("tr", {}, h("th", {}, "Test"), h("th", {}, "Reading"), h("th", {}, "Specification"), h("th", {}, "Result"))),
    h("tbody", {}, ...rows.map((r) => h("tr", {},
      h("td", {}, r.test, h("div", { class: "src" }, r.source)),
      h("td", { "data-label": "Reading", class: "num" }, r.reading, tolBar(r.reading, r.spec, r.passed)),
      h("td", { "data-label": "Specification" }, r.spec),
      h("td", { "data-label": "Result" }, result(r.passed)))))));
}

function measurementsTable(rows) {
  const hasCalc = rows.some((r) => r.calculated);
  return h("div", { class: "table-scroll" }, h("table", { class: "data stack" },
    h("thead", {}, h("tr", {}, h("th", {}, "Quantity"), hasCalc ? h("th", {}, "Calculated") : null, h("th", {}, "Measured"), h("th", {}, "Specification"), h("th", {}, "Result"))),
    h("tbody", {}, ...rows.map((r) => h("tr", {},
      h("td", {}, r.quantity, r.note ? h("div", { class: "src" }, r.note) : null),
      hasCalc ? h("td", { "data-label": "Calculated", class: "num" }, r.calculated ?? "") : null,
      h("td", { "data-label": "Measured", class: "num" }, r.measured ?? "Not recorded",
        r.measured ? tolBar(r.measured, r.spec, r.result === "pass" ? true : r.result === "fail" ? false : undefined) : null),
      h("td", { "data-label": "Specification" }, r.spec ?? ""),
      h("td", { "data-label": "Result" }, r.result === "pass" ? result(true) : r.result === "fail" ? result(false) : ""))))));
}

function figures(media) {
  return h("div", { class: "figures" }, ...media.map((m, i) => h("figure", { class: `figure${i === 0 && media.length % 2 === 1 ? " wide" : ""}` },
    m.type === "video"
      ? h("video", { src: m.src, poster: m.poster, controls: true, playsinline: true, preload: "none", "aria-label": m.alt })
      : h("img", { src: m.src, alt: m.alt, loading: i ? "lazy" : null, decoding: "async" }),
    m.caption ? h("figcaption", {}, m.caption) : null)));
}

// "2026-12-08" → "Dec 8, 2026"
const fmtDate = (iso) => iso ? new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : "";
// An empty slot: a dash to the eye, "Not recorded yet" to a screen reader.
const none = () => h("span", { class: "none" }, h("span", { "aria-hidden": "true" }, "–"), h("span", { class: "sr" }, "Not recorded yet"));
const pending = (text) => h("p", { class: "pending" }, text);

// ---------- The overhaul page: stages, inspection, test record and devlog ----------
// Every slot is there from the start and stays empty until Kingston's devlog fills it.

const STAGE_STATUS = { "not-started": "Not started", "in-progress": "In progress", done: "Done" };

function stageList(stages) {
  return h("ol", { class: "stages" }, ...stages.map((s, i) => h("li", { class: `stage ${s.status}` },
    h("span", { class: "n" }, String(i + 1)),
    h("span", { class: "what" }, h("strong", {}, s.title), s.detail ? h("span", { class: "sub" }, s.detail) : null),
    h("span", { class: "state" }, h("span", { class: "mark", "aria-hidden": "true" }, h("span", { class: "fill" })),
      STAGE_STATUS[s.status] ?? s.status,
      s.date && s.status !== "not-started" ? h("span", { class: "when" }, fmtDate(s.date)) : null))));
}

function inspectionTable(o) {
  return h("div", { class: "table-scroll" }, h("table", { class: "data stack" },
    h("thead", {}, h("tr", {}, h("th", {}, "Item"), h("th", {}, "Result"), h("th", {}, "Note"))),
    h("tbody", {}, ...o.inspection.map((r) => h("tr", {},
      h("td", {}, r.item),
      h("td", { "data-label": "Result" }, r.result === "pass" ? result(true) : r.result === "fail" ? result(false) : none()),
      h("td", { "data-label": "Note" }, r.note ?? ""))))));
}

function testRecord(o) {
  const cell = (value, passed, spec) => value == null ? none()
    : [value, passed != null ? [" ", result(passed)] : null, tolBar(value, spec ?? "", passed ?? undefined)];
  return h("div", { class: "table-scroll" }, h("table", { class: "data stack test-record" },
    h("thead", {}, h("tr", {}, h("th", {}, "Test"), h("th", {}, "Guide's limit"), h("th", {}, "As received"), h("th", {}, "After overhaul"))),
    h("tbody", {}, ...o.tests.map((t) => h("tr", {},
      h("td", {}, t.test, h("div", { class: "src" }, t.source), t.note ? h("div", { class: "src note" }, t.note) : null),
      h("td", { "data-label": "Guide's limit" }, t.spec ?? h("span", { class: "none" }, "Not entered yet")),
      h("td", { "data-label": "As received", class: "num" }, cell(t.asReceived, t.passedAsReceived, t.spec)),
      h("td", { "data-label": "After overhaul", class: "num" }, cell(t.after, t.passedAfter, t.spec)))))));
}

function devlog(e) {
  const entries = (e.devlog ?? []).map((d, i) => ({ ...d, i })).sort((a, b) => (b.date ?? "").localeCompare(a.date ?? "") || b.i - a.i);
  if (!entries.length) return pending("No entries yet. The first one comes with the unboxing and the incoming inspection.");
  const stageName = (id) => e.overhaul?.stages.find((s) => s.id === id)?.title ?? id;
  return h("ol", { class: "devlog" }, ...entries.map((d) => h("li", {},
    h("div", { class: "when" }, h("time", { datetime: d.date }, fmtDate(d.date)), d.stage ? h("span", { class: "stage-tag" }, stageName(d.stage)) : null),
    h("div", { class: "what" }, ...String(d.text).split(/\n{2,}/).map((t) => h("p", {}, t)), d.media?.length ? figures(d.media) : null))));
}

// The blank forms for the bench clipboard: printed only by the "Print blank forms" button.
function formSheet(e) {
  const o = e.overhaul;
  const field = (label) => h("div", { class: "field" }, h("span", {}, label), h("span", { class: "line" }));
  return h("section", { class: "form-sheet", "aria-hidden": "true" },
    h("h2", {}, "Incoming inspection and test record"),
    h("p", {}, `${e.title.split(":")[0]} vital signs monitor. Training only. Not certified for clinical use.`),
    h("div", { class: "fields" }, field("Serial number"), field("Date received"), field("Technician"), field("Date tested")),
    h("h3", {}, "Incoming inspection"),
    h("table", {}, h("thead", {}, h("tr", {}, h("th", {}, "Item"), h("th", { class: "c" }, "Pass"), h("th", { class: "c" }, "Fail"), h("th", { class: "wide" }, "Note"))),
      h("tbody", {}, ...o.inspection.map((r) => h("tr", {}, h("td", {}, r.item), h("td", { class: "c" }, h("span", { class: "box" })), h("td", { class: "c" }, h("span", { class: "box" })), h("td", {}))))),
    h("h3", {}, "Performance tests"),
    h("table", {}, h("thead", {}, h("tr", {}, h("th", {}, "Test"), h("th", {}, "Guide's limit"), h("th", {}, "As received"), h("th", {}, "After overhaul"), h("th", { class: "c" }, "Pass / Fail"))),
      h("tbody", {}, ...o.tests.map((t) => h("tr", {}, h("td", {}, t.test, h("div", { class: "src" }, t.source)), h("td", {}, t.spec ?? ""), h("td", {}), h("td", {}), h("td", {}))))),
    h("div", { class: "fields notes" }, field("Notes")),
    h("div", { class: "fields sign" }, field("Technician signature"), field("Date")));
}

function overhaulClauses(e) {
  const o = e.overhaul;
  const out = [];
  if (e.objective) out.push(clause("Objective", h("p", {}, e.objective)));
  if (e.equipment?.length) out.push(clause("Equipment and tools", list(e.equipment)));
  if (e.principles?.length) out.push(clause("Technical principles", list(e.principles)));
  out.push(clause("Overhaul stages", stageList(o.stages)));
  out.push(clause("Incoming inspection", o.serial ? h("p", {}, `Serial number: ${o.serial}`) : null, inspectionTable(o)));
  const printForms = h("button", { class: "button", type: "button" }, "Print blank forms");
  printForms.addEventListener("click", () => { document.body.dataset.print = "forms"; window.print(); });
  // ?forms in the address makes any print of this page the blank forms (handy for saving them as a PDF).
  if (new URLSearchParams(location.search).has("forms")) document.body.dataset.print = "forms";
  else addEventListener("afterprint", () => { delete document.body.dataset.print; });
  out.push(clause("Test record",
    h("p", { class: "muted small" }, "Limits come from the service guide only. Each reading is written next to its limit, as received and again after the overhaul."),
    testRecord(o), h("div", { class: "actions" }, printForms)));
  const media = e.media ?? [];
  out.push(clause("Photos and video",
    media.length ? figures(media) : pending("Photos and clips are added as the work happens."),
    o.video?.full ? h("p", {}, h("a", { href: o.video.full }, "Watch the full overhaul video")) : null));
  if (e.actions?.length) out.push(clause("Repairs", list(e.actions)));
  out.push(clause("Devlog", devlog(e)));
  if (e.safety?.length) out.push(clause("Safety considerations", list(e.safety)));
  if (e.skills?.length) out.push(clause("Skills demonstrated", list(e.skills)));
  out.push(clause("Lessons learned", e.lessons?.length ? list(e.lessons) : pending("Written in my own words at the end of the overhaul.")));
  return out;
}

const trainingNotice = () => h("p", { class: "notice" }, "Training only. Not certified for clinical use.");

// ---------- Pages ----------

async function overview(root) {
  const d = await data();
  const p = d.profile;
  const counts = Object.fromEntries(Object.keys(KINDS).map((k) => [k, d.entries.filter((e) => e.kind === k).length]));
  const controlRows = [
    ["Program", p.program],
    ["Credential", `${p.credential}, expected ${p.expected}`],
    ["Seeking", p.seeking],
    p.location ? ["Location", p.location] : null,
    ...d.entries.filter((e) => e.current).map((e) => ["Working on", [h("a", { href: entryHref(e) }, e.title),
      h("span", { class: "muted small block" }, e.updated ? `Last update ${fmtDate(e.updated)}` : "In progress")]]),
    ["Evidence on file", Object.entries(counts).filter(([, n]) => n).map(([k, n]) => `${n} ${KINDS[k].label.toLowerCase()}${n > 1 ? "s" : ""}`).join(", ")],
  ].filter(Boolean);
  const resumeBtn = p.resume
    ? h("a", { class: "button primary", href: p.resume, download: "" }, "Resume (PDF)")
    : h("a", { class: "button primary", href: "resume.html" }, "Resume and contact");
  root.replaceChildren(
    h("section", { class: "identity grid" },
      h("div", { class: "span-7" },
        h("h1", {}, p.name),
        h("p", { class: "role" }, h("strong", {}, `${p.title}.`), ` ${p.program}, ${p.credential.toLowerCase()} expected ${p.expected}.`),
        h("div", { class: "actions" }, resumeBtn, h("a", { class: "button", href: "simulator.html" }, "Open the simulator"))),
      h("div", { class: "span-5" }, h("table", { class: "control" }, h("caption", {}, "At a glance"),
        h("tbody", {}, ...controlRows.map(([k, v]) => h("tr", {}, h("th", { scope: "row" }, k), h("td", {}, v))))))),
    h("section", { class: "section grid" },
      h("div", { class: "span-7 prose" }, ...p.intro.map((t, i) => h("p", { class: i === 0 ? "lede" : "muted" }, t))),
      h("div", { class: "span-5" }, h("figure", { class: "feature" },
        h("a", { href: "simulator.html", "aria-label": "Open the BmetSim simulator" },
          h("img", { src: "portfolio/media/bmetsim/monitor-bench.jpg", alt: "BmetSim's 3D service cart with a patient monitor and test equipment, during a work order.", decoding: "async" })),
        h("figcaption", { class: "small muted" }, "BmetSim, the training simulator I built: take a work order, test with simulated equipment, find the fault, fix it and document it. ",
          h("a", { href: "project.html?id=PRJ-001" }, "How it was built"))))),
    h("section", { class: "section" }, h("h2", {}, "Documented work"), legend(),
      h("div", { style: "margin-top:18px" }, register(d.entries))),
    h("section", { class: "section" }, h("h2", {}, "Competencies and evidence"),
      h("p", { class: "muted", style: "margin-bottom:16px;max-width:62ch" }, "Each competency links to the work that shows it, or says honestly that nothing is documented yet."),
      matrixTable(d, true),
      h("p", { style: "margin-top:16px" }, h("a", { href: "competencies.html" }, "The full competency matrix"))));
}

function register(entries) {
  return h("table", { class: "register" },
    h("thead", {}, h("tr", {}, h("th", {}, "ID"), h("th", {}, "Entry"), h("th", {}, "Kind"), h("th", {}, "Date"))),
    h("tbody", {}, ...entries.map((e) => h("tr", {},
      h("td", { class: "id" }, e.id),
      h("td", {}, h("a", { class: "title", href: entryHref(e) }, e.title), h("span", { class: "sub" }, e.summary)),
      h("td", { "data-label": "" }, kindTag(e.kind)),
      h("td", { "data-label": "", class: "muted small" }, e.date ?? "", e.current ? h("span", { class: "status block" }, "In progress") : null)))));
}

async function portfolio(root) {
  const d = await data();
  const projects = d.entries;
  root.replaceChildren(
    h("header", { class: "page-head" }, h("h1", {}, "Portfolio"),
      h("p", {}, "Labs, repairs and projects, each documented to one standard: objective, equipment, principles, method, measured values against specifications, corrective action, verification, safety and what was learned.")),
    legend(),
    h("div", { style: "margin-top:28px" }, ...d.categories.map((c) => {
      const inCat = projects.filter((e) => e.category === c.id);
      return h("section", { class: "category", "aria-label": c.name }, h("h3", {}, c.name),
        inCat.length
          ? h("ul", {}, ...inCat.map((e) => h("li", {}, h("a", { href: entryHref(e) }, `${e.id}  ${e.title}`), kindTag(e.kind))))
          : h("p", { class: "pending" }, "Documentation in progress."));
    })));
}

async function records(root) {
  const d = await data();
  const recs = d.entries.filter((e) => e.type === "record" || e.record);
  root.replaceChildren(
    h("header", { class: "page-head" }, h("h1", {}, "Service records"),
      h("p", {}, "Work orders in the format a hospital maintenance system keeps: the equipment, what was reported, what was found, the measurements, the root cause, the repair, how it was verified, and where the equipment went next.")),
    trainingNotice(),
    h("div", { class: "table-scroll", style: "margin-top:24px" }, h("table", { class: "register" },
      h("thead", {}, h("tr", {}, h("th", {}, "Work order"), h("th", {}, "Equipment"), h("th", {}, "Type"), h("th", {}, "Disposition"), h("th", {}, "Kind"))),
      h("tbody", {}, ...recs.map((e) => h("tr", {},
        h("td", { class: "id" }, e.id),
        h("td", {}, h("a", { class: "title", href: entryHref(e) }, e.title),
          h("span", { class: "sub" }, [e.record?.manufacturer, e.record?.model].filter(Boolean).join(" "))),
        h("td", { "data-label": "Type" }, e.record?.workType ?? ""),
        h("td", { "data-label": "Disposition" }, e.record?.disposition ?? ""),
        h("td", { "data-label": "" }, kindTag(e.kind))))))));
}

async function entryPage(root, type) {
  const id = new URLSearchParams(location.search).get("id");
  const d = await data();
  const meta = d.entries.find((e) => e.id === id);
  if (!meta) {
    root.replaceChildren(h("header", { class: "page-head" }, h("h1", {}, "Entry not found"),
      h("p", {}, "This entry isn't in the portfolio. ", h("a", { href: "portfolio.html" }, "See all entries"), ".")));
    return;
  }
  const e = await json(`portfolio/entries/${meta.file}`);
  document.title = `${e.id} ${e.title} · ${d.profile.name}`;
  const comp = (cid) => d.competencies.find((c) => c.id === cid)?.name ?? cid;
  const parts = [];
  const head = h("header", { class: "doc-head" },
    h("h1", {}, e.title),
    h("div", { class: "doc-meta" }, h("span", { class: "id" }, e.id), kindTag(e.kind),
      e.date ? h("span", {}, e.date) : null, e.course ? h("span", {}, e.course) : null,
      e.current ? h("span", { class: "status" }, "In progress") : null,
      e.current ? h("span", {}, meta.updated ? `Last update ${fmtDate(meta.updated)}` : "No updates yet") : null),
    e.summary ? h("p", { class: "lede" }, e.summary) : null);
  parts.push(head);
  if (e.kind !== "independent" || e.record) parts.push(trainingNotice());

  const na = new Set(e.notApplicable ?? []);
  const C = [];
  if (e.type === "record" || e.record) {
    const r = { ...e.record };
    let sim = null;
    if (e.simulator) sim = await resolveSimulated(e);
    const fields = [
      ["Equipment", r.equipment], ["Manufacturer", r.manufacturer], ["Model", r.model],
      ["Asset ID", r.assetId ?? sim?.assetId], ["Work type", r.workType], ["Disposition", r.disposition],
      r.date ? ["Date", r.date] : null, r.technician ? ["Technician", r.technician] : null,
    ].filter(Boolean);
    C.push(h("dl", { class: "wo-fields" }, ...fields.map(([k, v]) => h("div", {}, h("dt", {}, k), h("dd", {}, v ?? "Not recorded")))));
    if (sim) C.push(clause("Scenario", h("p", {}, sim.scenario), h("p", { class: "muted small" }, "A simulated exercise: the equipment, fault and readings come from the simulator, whose every reading is cited to the manufacturer's documentation.")));
    C.push(clause("Reported malfunction", h("p", {}, r.reported ?? sim?.reported ?? "Not recorded")));
    C.push(clause("Inspection findings", h("p", {}, r.findings ?? sim?.findings ?? "Not recorded")));
    const diag = r.diagnostics ?? sim?.diagnostics;
    if (diag?.length) C.push(clause("Diagnostic measurements", readingsTable(diag)));
    C.push(clause("Root cause", h("p", {}, r.rootCause ?? sim?.rootCause ?? "Not recorded")));
    C.push(clause("Corrective maintenance", h("p", {}, r.correctiveAction ?? sim?.correctiveAction ?? "Not recorded")));
    const ver = r.verification ?? sim?.verification;
    C.push(clause("Functional verification", Array.isArray(ver) ? readingsTable(ver) : h("p", {}, ver ?? "Not recorded")));
    C.push(clause("Equipment disposition", h("p", {}, r.disposition ?? "Not recorded")));
    const docs = r.documents ?? sim?.documents;
    if (docs?.length) C.push(clause("Supporting documentation", list(docs.map((doc) => doc.id ? h("a", { href: `sources.html#${doc.id}` }, doc.text) : doc.text ?? doc))));
  }
  if (e.type === "project" && e.overhaul) C.push(...overhaulClauses(e));
  else if (e.type === "project") {
    if (e.objective) C.push(clause("Objective", h("p", {}, e.objective)));
    if (e.equipment?.length) C.push(clause("Equipment and tools", list(e.equipment)));
    if (e.principles?.length) C.push(clause("Technical principles", list(e.principles)));
    if (e.media?.length) C.push(clause("Schematics and photographs", figures(e.media)));
    if (!na.has("symptoms") && e.symptoms) C.push(clause("Initial symptoms", h("p", {}, e.symptoms)));
    if (e.method?.length) C.push(clause("Method", list(e.method, true)));
    if (!na.has("measurements") && e.measurements?.length) C.push(clause("Calculated and measured values", measurementsTable(e.measurements)));
    if (!na.has("actions") && e.actions?.length) C.push(clause("Corrective actions", list(e.actions)));
    if (e.verification) C.push(clause("Verification", h("p", {}, e.verification)));
    if (e.safety?.length) C.push(clause("Safety considerations", list(e.safety)));
    if (e.skills?.length) C.push(clause("Skills demonstrated", list(e.skills)));
    if (e.lessons?.length) C.push(clause("Lessons learned", list(e.lessons)));
    if (e.links?.length) C.push(clause("Links", list(e.links.map((l) => h("a", { href: l.href }, l.label)))));
  }
  if (e.competencies?.length) {
    C.push(clause("Competencies", h("p", {}, ...e.competencies.flatMap((c, i) => [i ? ", " : "", h("a", { href: `competencies.html#${c}` }, comp(c))]))));
  }
  parts.push(h("div", { class: "clauses" }, ...C));
  if (e.overhaul) parts.push(formSheet(e));
  root.replaceChildren(...parts);
}

function matrixTable(d, compact = false) {
  const evidence = (cid) => [
    ...d.entries.filter((e) => e.competencies?.includes(cid)).map((e) => ({ label: `${e.id} ${e.title}`, href: entryHref(e), kind: e.kind })),
    ...(d.education.training ?? []).filter((t) => t.competencies?.includes(cid)).map((t) => ({ label: t.title, href: "education.html", kind: null, training: true })),
  ];
  return h("table", { class: "matrix" },
    h("thead", {}, h("tr", {}, h("th", {}, "Competency"), h("th", {}, "Evidence"))),
    h("tbody", {}, ...d.competencies.map((c) => {
      const ev = evidence(c.id);
      return h("tr", { id: compact ? null : c.id },
        h("th", { scope: "row" }, c.name, compact ? null : h("span", { class: "plain" }, c.plain)),
        h("td", {}, ev.length
          ? h("ul", { class: "evidence" }, ...ev.map((x) => h("li", {}, h("a", { href: x.href }, x.label), x.kind ? kindTag(x.kind) : h("span", { class: "kind" }, "Completed training"))))
          : h("span", { class: "none" }, "No documented evidence yet.")));
    })));
}

async function competencies(root) {
  const d = await data();
  root.replaceChildren(
    h("header", { class: "page-head" }, h("h1", {}, "Competencies"),
      h("p", {}, "The skills entry-level BMET roles ask for, each linked to the documented work or completed training that supports it. Where nothing is documented yet, the matrix says so.")),
    legend(),
    h("div", { style: "margin-top:24px" }, matrixTable(d)));
  if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
}

async function education(root) {
  const d = await data();
  const ed = d.education;
  const table = (rows, cols) => h("table", { class: "data" },
    h("thead", {}, h("tr", {}, ...cols.map(([, label]) => h("th", {}, label)))),
    h("tbody", {}, ...rows.map((r) => h("tr", {}, ...cols.map(([k]) => h("td", {}, k === "link" && r.link ? h("a", { href: r.link }, "Record") : r[k] ?? ""))))));
  root.replaceChildren(...[
    h("header", { class: "page-head" }, h("h1", {}, "Education and training")),
    h("section", { class: "section" }, h("h2", {}, "Program"),
      h("table", { class: "control" }, h("tbody", {}, ...ed.program.map(([k, v]) => h("tr", {}, h("th", { scope: "row" }, k), h("td", {}, v)))))),
    h("section", { class: "section" }, h("h2", {}, "Coursework"),
      ed.courses?.length ? table(ed.courses, [["code", "Course"], ["title", "Title"], ["status", "Status"], ["term", "Term"]])
        : h("p", { class: "muted" }, "Course list in preparation.")),
    h("section", { class: "section" }, h("h2", {}, "Completed training"),
      h("p", { class: "muted", style: "margin-bottom:14px;max-width:62ch" }, "Short courses completed outside the program. These are records of completion, not professional certifications."),
      ed.training?.length ? table(ed.training, [["title", "Course"], ["provider", "Provider"], ["completed", "Completed"], ["link", "Record"]])
        : h("p", { class: "muted" }, "None listed yet.")),
    ed.certifications?.length ? h("section", { class: "section" }, h("h2", {}, "Certifications"),
      table(ed.certifications, [["title", "Certification"], ["issuer", "Issuer"], ["date", "Date"]])) : null,
    ed.manufacturer?.length ? h("section", { class: "section" }, h("h2", {}, "Manufacturer training"),
      table(ed.manufacturer, [["title", "Course"], ["provider", "Manufacturer"], ["completed", "Completed"]])) : null].filter(Boolean));
}

async function resume(root) {
  const d = await data();
  const p = d.profile;
  // His resume, in his words, from portfolio/resume.json. The phone number is never on the site.
  const r = await json("portfolio/resume.json").catch(() => null);
  const site = "futureu.github.io/bmetsim-web";
  const contactRows = [
    p.email ? ["Email", h("a", { href: `mailto:${p.email}` }, p.email)] : null,
    p.linkedin ? ["LinkedIn", h("a", { href: p.linkedin, rel: "me" }, p.linkedin.replace(/^https?:\/\/(www\.)?/, ""))] : null,
    p.location ? ["Location", p.location] : null,
  ].filter(Boolean);
  const sec = (title, ...items) => h("section", { class: "section" }, h("h2", {}, title), h("div", { class: "clauses" }, ...items));
  const rail = (what, when) => h("div", { class: "rail" }, h("h3", {}, what), when ? h("p", { class: "when" }, when) : null);
  const item = (it) => h("section", { class: "clause" }, rail(it.what, it.when),
    h("div", { class: "body" },
      it.sub ? h("p", { class: "sub" }, it.sub) : null,
      // One point reads as a sentence, not a one-item list.
      it.points?.length === 1 && !Array.isArray(it.points[0]) ? h("p", {}, it.points[0])
        : it.points?.length ? list(it.points.map((pt) => (Array.isArray(pt) ? [h("strong", {}, `${pt[0]}: `), pt[1]] : pt))) : null,
      it.links?.length ? h("p", { class: "screen-only" }, ...it.links.flatMap((l, i) => [i ? " · " : "", h("a", { href: l.href }, l.label)])) : null));
  const print = h("button", { class: "button primary", type: "button" }, "Print or save as PDF");
  print.addEventListener("click", () => window.print());

  root.replaceChildren(...[
    // On paper the page opens with his name and contact line instead of the site's header.
    h("header", { class: "print-head print-only" }, h("p", { class: "print-name" }, p.name),
      h("p", {}, [p.title, p.location, p.email, site].filter(Boolean).join("  ·  "))),
    h("header", { class: "page-head screen-only" }, h("h1", {}, "Resume and contact"),
      h("p", {}, r?.objective ?? `${p.name}, ${p.title}. ${p.program}, ${p.credential.toLowerCase()} expected ${p.expected}.`)),
    r ? h("p", { class: "objective print-only" }, r.objective) : null,
    h("section", { class: "section screen-only" }, h("h2", {}, "Contact"),
      rows(contactRows),
      h("div", { class: "actions" }, r ? print : null,
        p.resume ? h("a", { class: "button", href: p.resume, download: "" }, "Download resume (PDF)") : null)),
    ...(r ? [
      sec("Skills, training and certifications", ...r.skills.map(([k, v]) => h("section", { class: "clause" }, rail(k), h("div", { class: "body" }, h("p", {}, v))))),
      sec("Education", ...r.education.map(item)),
      sec("Projects", ...r.projects.map(item)),
      sec("Work experience", ...r.work.map(item)),
      sec("Volunteer experience", ...r.volunteer.map(item)),
    ] : [h("section", { class: "section" }, h("h2", {}, "Resume"), h("p", { class: "muted" }, "The resume will be posted here."))]),
  ].filter(Boolean));

  function rows(list) {
    return list.length
      ? h("table", { class: "control" }, h("tbody", {}, ...list.map(([k, v]) => h("tr", {}, h("th", { scope: "row" }, k), h("td", {}, v)))))
      : h("p", { class: "muted" }, "Contact details will be posted here.");
  }
}

// ---------- Motion ----------
// Quiet and quick. Everything is already in its final place; motion only plays from there, and not at all
// for people who ask their device to reduce motion.

const moving = () => !matchMedia("(prefers-reduced-motion: reduce)").matches;

// Each section's opening rule draws itself left to right when it comes into view.
function drawRules(root) {
  const heads = [...root.querySelectorAll(".section > h2")];
  if (!moving() || !heads.length) return;
  heads.forEach((h2) => h2.parentElement.classList.add("undrawn"));
  const io = new IntersectionObserver((seen) => seen.forEach((e) => {
    if (!e.isIntersecting) return;
    io.unobserve(e.target);
    e.target.parentElement.classList.remove("undrawn");
  }), { rootMargin: "0px 0px -8% 0px" });
  requestAnimationFrame(() => requestAnimationFrame(() => heads.forEach((h2) => io.observe(h2))));
}

// On a test table, each reading's needle settles onto its bar like a gauge, one row after another,
// and then the Pass or Fail appears.
function settleNeedles(root) {
  const tables = [...root.querySelectorAll("table.data")].filter((t) => t.querySelector(".tol"));
  if (!moving() || !tables.length) return;
  const io = new IntersectionObserver((seen) => seen.forEach((e) => {
    if (!e.isIntersecting) return;
    io.unobserve(e.target);
    [...e.target.tBodies[0].rows].forEach((row, i) => {
      const tols = [...row.querySelectorAll(".tol")];
      tols.forEach((tol, j) => tol.querySelector(".needle").animate(
        [{ transform: "translateX(0px)" }, { transform: `translateX(${tol.dataset.x}px)` }],
        { duration: 950, delay: 120 + i * 110 + j * 140, easing: "cubic-bezier(0.16, 1, 0.3, 1)", fill: "backwards" }));
      row.querySelectorAll(".result").forEach((r) => r.animate([{ opacity: 0 }, { opacity: 1 }],
        { duration: 240, delay: (tols.length ? 820 + (tols.length - 1) * 140 : 300) + i * 110, easing: "ease-out", fill: "backwards" }));
    });
  }), { threshold: 0.35 });
  tables.forEach((t) => io.observe(t));
}

// On the overhaul page, each started or finished stage's marker fills in, in order.
function fillStages(root) {
  const fills = [...root.querySelectorAll(".stage:not(.not-started) .fill")];
  if (!moving() || !fills.length) return;
  fills.forEach((f, i) => f.animate([{ transform: "scaleX(0)" }, { transform: getComputedStyle(f).transform }],
    { duration: 600, delay: 200 + i * 140, easing: "cubic-bezier(0.16, 1, 0.3, 1)", fill: "backwards" }));
}

// ---------- Start ----------

const pages = { overview, portfolio, records, project: (r) => entryPage(r, "project"), record: (r) => entryPage(r, "record"), competencies, education, resume };
const root = document.getElementById("main");
const page = document.body.dataset.page;
pages[page]?.(root).then(() => { drawRules(root); settleNeedles(root); fillStages(root); }).catch((err) => {
  root.replaceChildren(h("p", { class: "muted" }, "This page couldn't load its content. Reload to try again."));
  console.error(err);
});
