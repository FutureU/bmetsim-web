// The words that stand in the 3D world, as HTML: the sky title, the sign, the directory, place names,
// and each room's list of sims on its back wall. Ported from BmetSim/App/World/Lettering.swift.
// Each builder sizes its type from the panel's height (set as --h on the panel), as the app does.

import { titleMarkup } from "../title.js";

const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};

function button(cls, onClick, ...children) {
  const b = el("button", `w-btn ${cls}`);
  b.type = "button";
  b.append(...children);
  b.addEventListener("click", (e) => { e.stopPropagation(); onClick(); });
  return b;
}

/** "BmetSim" across the dusk sky in the opening shot. */
export function skyTitle() {
  const box = el("div", "w-sky-title");
  box.append(titleMarkup());
  return box;
}

/** What this is, lettered on the sky over the campus. No real hospital's name. */
export function hospitalSign() {
  const box = el("div", "w-sign");
  box.append(
    el("div", "w-title w-sign-title", "BMET Training Simulator"),
    el("div", "w-label w-sign-line", "Student research project · Biomedical Equipment Technology, Mesa Community College · built with AI coding tools"),
    el("div", "w-label w-sign-line dim", "Training simulation. Not for clinical use. Not affiliated with any hospital or manufacturer."),
    el("div", "w-label w-sign-pick", "Pick a place"),
  );
  return box;
}

const doneText = (place, progress) => {
  const entries = place.entries;
  const done = entries.filter((e) => progress.has(e.id)).length;
  return `${done} of ${entries.length}`;
};

/** On a tall screen the campus is too wide to letter every entrance: the six places as a plain list on the sky. */
export function directory(places, progress, go) {
  const box = el("div", "w-directory");
  for (const p of places) {
    box.append(button("w-dir-row", () => go({ type: "place", place: p.id }),
      el("span", "w-title", p.title), el("span", "w-label", doneText(p, progress))));
  }
  return box;
}

/** A place's name and how far along you are, beside its window or above its door. */
export function placeLabel(place, progress, go) {
  const b = button("w-place-label", () => go({ type: "place", place: place.id }),
    el("span", "w-title", place.title), el("span", "w-label", `${doneText(place, progress)} done`));
  return b;
}

/** A building's places as a small list: its name, then each place. */
export function buildingLabel(title, places, progress, go) {
  const box = el("div", "w-building");
  box.append(el("div", "w-label w-building-title", title));
  for (const p of places) {
    box.append(button("w-dir-row", () => go({ type: "place", place: p.id }),
      el("span", "w-title", p.title), el("span", "w-label", doneText(p, progress))));
  }
  return box;
}

/** The room's sims as a plain list lettered on its back wall. Tap a title to start. */
export function wallList(place, progress, go) {
  const box = el("div", "w-wall");
  const entries = place.entries;
  const grouped = place.sections.length > 1;
  // Every line's height in units of the row size, so the whole list fits its wall (as in the app).
  const units = 5.1 + entries.length * 1.78 + (grouped ? place.sections.length * 1.36 : 0);
  const longest = Math.max(20, ...entries.map((e) => e.title.length));
  box.dataset.units = String(units);
  box.dataset.longest = String(longest);

  box.append(button("w-up", () => go({ type: "campus" }), el("span", "w-label", "↑ The hospital")));
  box.append(el("div", "w-title w-wall-title", place.title));
  box.append(el("div", "w-label w-wall-done", `${doneText(place, progress)} done`));
  for (const section of place.sections) {
    if (grouped) box.append(el("div", "w-label w-wall-section", section));
    for (const entry of entries.filter((e) => e.section === section)) {
      const done = progress.has(entry.id);
      const row = button("w-wall-row", () => go({ type: "sim", sim: entry.id }),
        el("span", "w-title", entry.title), el("span", `w-mark${done ? " done" : ""}`, done ? "✓" : "→"));
      row.setAttribute("aria-label", done ? `${entry.title}, done` : entry.title);
      box.append(row);
    }
  }
  return box;
}

/** Sizes a wall list's rows so the longest title fits and the whole list fits the wall. */
export function fitWallList(box, width, height) {
  const units = Number(box.dataset.units), longest = Number(box.dataset.longest);
  const row = Math.min(24, width / (longest * 0.5 + 3), Math.max(10, height / units));
  box.style.setProperty("--row", `${row}px`);
}
