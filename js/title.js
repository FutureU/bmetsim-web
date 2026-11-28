// The app's title: "BmetSim" with the B and S switched on along a circuit trace, as drawn in
// BmetSim/App/Style/Motion.swift (CircuitTitle). Used on the landing page and in the 3D world's sky.

const ease = (x) => {
  const c = Math.min(Math.max(x, 0), 1);
  return c * c * (3 - 2 * c);
};

export function circuitTitle(root, { reduceMotion = false } = {}) {
  const word = root.querySelector(".word");
  const B = root.querySelector('[data-letter="B"]');
  const S = root.querySelector('[data-letter="S"]');
  const met = root.querySelector('[data-part="met"]');
  const im = root.querySelector('[data-part="im"]');
  const sub = root.querySelector(".sub");
  const subText = sub.textContent;
  root.setAttribute("aria-label", "BmetSim");
  word.setAttribute("aria-hidden", "true");

  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("aria-hidden", "true");
  const bus = document.createElementNS(NS, "polyline");
  bus.setAttribute("fill", "none");
  bus.setAttribute("stroke", "rgba(250, 237, 189, 0.55)");
  bus.setAttribute("stroke-linecap", "round");
  bus.setAttribute("stroke-linejoin", "round");
  svg.append(bus);
  const pads = [0, 1, 2].map(() => {
    const g = document.createElementNS(NS, "g");
    const outer = document.createElementNS(NS, "circle");
    outer.setAttribute("fill", "rgba(250, 237, 189, 0.8)");
    const inner = document.createElementNS(NS, "circle");
    inner.setAttribute("fill", "rgba(0, 0, 0, 0.35)");
    g.append(outer, inner);
    svg.append(g);
    return { g, outer, inner };
  });
  const signal = [[4.5, 0.18], [2.2, 0.45], [1.1, 1]].map(([r, a]) => {
    const c = document.createElementNS(NS, "circle");
    c.setAttribute("fill", `rgba(242, 140, 84, ${a})`);
    c.dataset.r = r;
    svg.append(c);
    return c;
  });
  root.append(svg);

  let geo = null;

  function measure() {
    // Layout positions (not screen positions), so this works inside the 3D world's tilted lettering too.
    const rel = (el) => {
      let x = 0, y = 0, node = el;
      while (node && node !== root) { x += node.offsetLeft; y += node.offsetTop; node = node.offsetParent; }
      return { minX: x, maxX: x + el.offsetWidth, midX: x + el.offsetWidth / 2, maxY: y + el.offsetHeight };
    };
    const base = { width: root.offsetWidth };
    const size = parseFloat(getComputedStyle(word).fontSize);
    const b = rel(B), s = rel(S);
    const y = Math.max(b.maxY, s.maxY) + size * 0.02;
    const mid = (b.maxX + s.minX) / 2;
    const blip = size * 0.12;
    const points = [[-size * 0.3, y], [b.midX, y], [mid - blip, y], [mid - blip, y - blip], [mid + blip, y - blip],
      [mid + blip, y], [s.midX, y], [s.maxX + size * 0.95, y]];
    const lengths = [0];
    for (let i = 1; i < points.length; i++) {
      lengths.push(lengths[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
    }
    const width = Math.max(1.2, size * 0.022);
    svg.setAttribute("width", base.width + size);
    svg.setAttribute("height", y + size * 0.3);
    bus.setAttribute("points", points.map((p) => p.join(",")).join(" "));
    bus.setAttribute("stroke-width", width);
    bus.style.strokeDasharray = `${lengths.at(-1)}`;
    const padAt = [points[1], points[6], points[7]];
    pads.forEach((p, i) => {
      const r = width * 1.8;
      for (const [el, rr] of [[p.outer, r], [p.inner, r * 0.45]]) {
        el.setAttribute("cx", padAt[i][0]);
        el.setAttribute("cy", padAt[i][1]);
        el.setAttribute("r", rr);
      }
    });
    signal.forEach((c) => c.setAttribute("r", width * c.dataset.r));
    geo = { points, lengths, total: lengths.at(-1), size, bMid: b.midX, sMid: s.midX };
  }

  function pointAt(d) {
    const { points, lengths } = geo;
    for (let i = 1; i < points.length; i++) {
      if (lengths[i] >= d) {
        const f = (d - lengths[i - 1]) / (lengths[i] - lengths[i - 1] || 1);
        return [points[i - 1][0] + (points[i][0] - points[i - 1][0]) * f, points[i - 1][1] + (points[i][1] - points[i - 1][1]) * f];
      }
    }
    return points.at(-1);
  }

  // How far the copper has run: it reaches the B as it lights at 0.55 s and the S at 1.35 s.
  function progress(t) {
    const { lengths, total } = geo;
    const toB = lengths[1] / total, toS = lengths[6] / total;
    if (t < 0) return 0;
    if (t < 0.55) return ease(t / 0.55) * toB;
    if (t < 1.35) return toB + (toS - toB) * ease((t - 0.55) / 0.8);
    return toS + (1 - toS) * ease((t - 1.35) / 0.45);
  }

  function light(el, on, t, pulse) {
    const local = t - on;
    let level = 0.12;
    if (local > 0) {
      const flicker = [1, 0.35, 0.9, 0.6, 1];
      level = local < 0.3 ? flicker[Math.min(4, Math.floor(local / 0.06))] : 1;
    }
    el.style.color = `rgba(242, 140, 84, ${0.25 + 0.75 * level})`;
    const glow = 0.55 * level + 0.35 * pulse;
    const radius = geo.size * (0.08 + 0.1 * pulse);
    el.style.textShadow = `0 0 ${radius}px rgba(242, 140, 84, ${glow}), 0 0 ${radius * 2.6}px rgba(242, 140, 84, ${glow * 0.6})`;
  }

  function draw(t, settled = false) {
    if (!geo) return;
    const { total, size } = geo;
    bus.style.strokeDashoffset = `${total * (1 - progress(t))}`;
    [0.55, 1.35, 1.8].forEach((when, i) => { pads[i].g.style.display = t >= when ? "" : "none"; });

    let sx = null;
    if (t > 2.2) {
      const phase = ((t - 2.2) % 4) / 1.6;
      if (phase < 1) [sx] = pointAt(total * phase);
      if (phase < 1) {
        const [x, y] = pointAt(total * phase);
        signal.forEach((c) => { c.setAttribute("cx", x); c.setAttribute("cy", y); c.style.display = ""; });
      } else signal.forEach((c) => { c.style.display = "none"; });
    } else signal.forEach((c) => { c.style.display = "none"; });
    const near = (mid) => (sx == null ? 0 : Math.max(0, 1 - Math.abs(sx - mid) / (size * 0.35)));

    light(B, 0.55, t, near(geo.bMid));
    light(S, 1.35, t, near(geo.sMid));
    met.style.clipPath = `inset(-20% ${100 - 100 * ease((t - 0.6) / 0.7)}% -20% 0)`;
    im.style.clipPath = `inset(-20% ${100 - 100 * ease((t - 1.4) / 0.45)}% -20% 0)`;

    const typedT = t - 1.7;
    const count = settled ? subText.length : typedT < 0 ? 0 : Math.min(subText.length, Math.floor(typedT / 0.028));
    const cursor = !settled && count < subText.length && typedT >= 0 && Math.floor(t * 6) % 2 === 0;
    sub.textContent = subText.slice(0, count) + (cursor ? "▍" : "");
  }

  measure();
  const remeasure = () => { measure(); if (reduceMotion) draw(2.1, true); };
  addEventListener("resize", remeasure);
  document.fonts?.ready.then(remeasure);
  if (reduceMotion) {
    // Everything switched on, nothing moving.
    draw(2.1, true);
    return { restart() {}, measure: remeasure };
  }

  let start = null;
  let visible = true;
  let frame = 0;
  const loop = (now) => {
    start ??= now;
    draw((now - start) / 1000);
    if (visible) frame = requestAnimationFrame(loop);
  };
  frame = requestAnimationFrame(loop);

  // Rest when the title is out of view.
  new IntersectionObserver(([entry]) => {
    const was = visible;
    visible = entry.isIntersecting;
    if (visible && !was) frame = requestAnimationFrame(loop);
    if (!visible) cancelAnimationFrame(frame);
  }).observe(root);

  return {
    /** Plays the lighting-up again from the start, as when you arrive back at the street. */
    restart() { measure(); start = null; },
    measure: remeasure,
  };
}

/** The title's markup: lit B and S, cream "met" and "im", and the typed subtitle. */
export function titleMarkup(subtitle = "Biomedical equipment training") {
  const h = document.createElement("div");
  h.className = "circuit-title";
  h.innerHTML = '<span class="word"><span class="lit" data-letter="B">B</span><span class="rest" data-part="met">met</span>'
    + '<span class="lit" data-letter="S">S</span><span class="rest" data-part="im">im</span></span>'
    + '<span class="sub" aria-hidden="true"></span>';
  h.querySelector(".sub").textContent = subtitle.toUpperCase();
  return h;
}
