// Renders data/sources.json: the documents behind every reading, with what each was used for.

import { loadSources } from "./content.js";

const list = document.getElementById("sources");

function item(term, text) {
  if (!text) return [];
  const dt = document.createElement("dt");
  dt.textContent = term;
  const dd = document.createElement("dd");
  dd.textContent = text;
  return [dt, dd];
}

try {
  const sources = await loadSources();
  list.replaceChildren(...sources.map((s) => {
    const card = document.createElement("article");
    card.className = "card";
    card.id = s.id;
    const h = document.createElement("h3");
    h.textContent = s.title;
    const dl = document.createElement("dl");
    dl.append(...item("Author", s.author), ...item("Details", s.details), ...item("Used for", s.usedFor), ...item("Access", s.access));
    card.append(h, dl);
    if (s.link) {
      const p = document.createElement("p");
      p.className = "small";
      p.style.marginTop = "10px";
      const a = document.createElement("a");
      a.href = s.link;
      a.rel = "noopener";
      a.textContent = s.linkLabel || s.link;
      p.append(a);
      card.append(p);
    }
    return card;
  }));
  if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
} catch (err) {
  list.replaceChildren(Object.assign(document.createElement("p"), { className: "muted", textContent: "The sources list didn't load. Reload the page to try again." }));
}
