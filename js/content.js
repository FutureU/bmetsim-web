// Reads the same content the iOS app uses. content/*.json is written by Tools/ExportContent
// from BmetSim/Core, so the two apps never drift apart. Nothing here is hand-copied.

const cache = new Map();

async function json(path) {
  if (!cache.has(path)) {
    cache.set(path, fetch(path).then((r) => {
      if (!r.ok) throw new Error(`Couldn't load ${path} (${r.status})`);
      return r.json();
    }));
  }
  return cache.get(path);
}

export async function loadDevice(kind) {
  return json(`content/${kind}.json`);
}

export async function loadGlossary() {
  const data = await json("content/glossary.json");
  return new Map(data.terms.map((t) => [t.id, t]));
}

export async function loadSources() {
  const data = await json("data/sources.json");
  return data.sources;
}

/** The state key the exporter uses: "kind|faultA,faultB" with faults sorted. */
export function stateKey(kind, faults) {
  return `${kind}|${[...faults].sort().join(",")}`;
}

export function parseKey(key) {
  const [kind, list] = key.split("|");
  return { kind, faults: list ? list.split(",").filter(Boolean) : [] };
}

/** Faults left after a part is replaced: any fault whose part it was goes away. */
export function afterReplacing(device, faults, part) {
  return faults.filter((f) => device.faultParts[f] !== part);
}

/** Finds a lesson step by id across the device's lessons. */
export function findStep(device, stepId) {
  for (const lesson of device.lessons) {
    const step = lesson.steps.find((s) => s.id === stepId);
    if (step) return { lesson, step };
  }
  return null;
}

/** Matches a reading's source text ("IntelliVue MX450 Service Guide K.1, p. 63") to the sources list. */
export function citation(sources, text) {
  if (!text) return null;
  const entry = sources.find((s) => text.startsWith(s.match));
  if (!entry) return { text, entry: null };
  // Whatever follows the document's name says where in it: a page, a section, a table.
  const where = text.slice(entry.match.length).replace(/^[,:\s]+/, "");
  return { text: where ? `${entry.short}, ${where}` : entry.short, entry };
}
