// Lesson text marks glossary terms as [[id|shown]] (or [[id]]), the same markup the iOS app parses
// in BmetSim/Core/TermMarkup.swift. Terms show dotted-underlined; tapping one opens its plain-words card.

let glossary = new Map();
let dialog = null;

export function useGlossary(map) {
  glossary = map;
}

/** Splits text into plain runs and terms, matching TermMarkup.parse. */
export function parse(source) {
  const out = [];
  let rest = source;
  for (;;) {
    const open = rest.indexOf("[[");
    if (open < 0) break;
    if (open > 0) out.push({ text: rest.slice(0, open) });
    const close = rest.indexOf("]]", open + 2);
    if (close < 0) {
      out.push({ text: rest.slice(open) });
      return out;
    }
    const inside = rest.slice(open + 2, close);
    const bar = inside.indexOf("|");
    const id = bar < 0 ? inside : inside.slice(0, bar);
    const shown = bar < 0 ? id.replaceAll("-", " ") : inside.slice(bar + 1);
    out.push({ id, shown });
    rest = rest.slice(close + 2);
  }
  if (rest) out.push({ text: rest });
  return out;
}

/** A tappable term. Unknown ids fall back to plain text. */
export function termButton(id, shown) {
  const term = glossary.get(id);
  if (!term) return document.createTextNode(shown);
  const b = document.createElement("button");
  b.type = "button";
  b.className = "term";
  b.textContent = shown;
  b.setAttribute("aria-haspopup", "dialog");
  b.title = term.plain;
  b.addEventListener("click", () => openTerm(id));
  return b;
}

/** Text with terms, as a fragment. Paragraph breaks (blank lines) become separate <p>s. */
export function rich(source, { paragraphs = false } = {}) {
  const frag = document.createDocumentFragment();
  const blocks = paragraphs ? source.split(/\n\s*\n/) : [source];
  for (const block of blocks) {
    const target = paragraphs ? document.createElement("p") : frag;
    for (const seg of parse(block)) {
      target.append(seg.id ? termButton(seg.id, seg.shown) : document.createTextNode(seg.text));
    }
    if (paragraphs) frag.append(target);
  }
  return frag;
}

/** Plain words for a term id, or "" if there is none. */
export function plainWords(id) {
  return glossary.get(id)?.plain ?? "";
}

export function openTerm(id) {
  const term = glossary.get(id);
  if (!term) return;
  if (!dialog) {
    dialog = document.createElement("dialog");
    dialog.className = "glossary";
    dialog.setAttribute("aria-labelledby", "glossary-title");
    dialog.addEventListener("click", (e) => {
      if (e.target === dialog) dialog.close();
    });
    document.body.append(dialog);
  }
  dialog.replaceChildren();
  const close = document.createElement("button");
  close.type = "button";
  close.className = "btn small close";
  close.textContent = "Done";
  close.addEventListener("click", () => dialog.close());
  const h = document.createElement("h2");
  h.id = "glossary-title";
  h.textContent = term.official;
  dialog.append(close, h, block("In plain words", term.plain), block("Why it matters on the job", term.why));
  dialog.showModal();
  close.focus();
}

function block(label, text) {
  const d = document.createElement("div");
  d.className = "stack-sm";
  const l = document.createElement("span");
  l.className = "label";
  l.textContent = label;
  const p = document.createElement("p");
  p.textContent = text;
  d.append(l, p);
  return d;
}
