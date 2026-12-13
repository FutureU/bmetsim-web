// The patient monitor's screen, drawn the way the iOS app draws it (DeviceBenchView.swift):
// a dark screen, the ECG and pleth traces on the left, the numbers on the right, messages on top.
// The numbers and messages come from the exported device state, never from this file.

const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");

export function monitorScreen(screen) {
  const root = document.createElement("div");
  root.className = "monitor";
  root.setAttribute("role", "img");

  const canvas = document.createElement("canvas");
  canvas.setAttribute("aria-hidden", "true");
  const nums = document.createElement("div");
  nums.className = "nums";
  nums.setAttribute("aria-hidden", "true");
  root.append(canvas, nums);

  let current = screen;
  let frame = 0;

  function numeric(cls, label, value) {
    const d = document.createElement("div");
    d.className = `num ${cls}`;
    const u = document.createElement("span");
    u.className = "u";
    u.textContent = label;
    const n = document.createElement("span");
    n.className = "n";
    n.textContent = value;
    d.append(u, n);
    return d;
  }

  function fill(s) {
    nums.replaceChildren(
      numeric("hr", "HR bpm", s.heartRate),
      numeric("sp", "SpO2 %", s.spo2),
      numeric("bp", "NIBP mmHg", `${s.nibp} ${s.nibpMean}`.trim()),
      numeric("tp", "TEMP °C", s.temperature),
    );
    root.querySelector(".msg")?.remove();
    if (s.messages.length) {
      const m = document.createElement("div");
      m.className = "msg";
      m.setAttribute("aria-hidden", "true");
      m.textContent = s.messages.join("  ·  ");
      root.append(m);
    }
    const msgs = s.messages.length ? ` Message: ${s.messages.join(". ")}.` : "";
    root.setAttribute("aria-label",
      `Monitor screen. Heart rate ${spoken(s.heartRate)}, SpO2 ${spoken(s.spo2)}, blood pressure ${spoken(s.nibp)}, temperature ${spoken(s.temperature)}.${msgs}`);
  }

  // Traces: a sinus beat at the simulator's rate and the finger's pulse wave, newest at the right.
  const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

  function draw(timeMs) {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const w = Math.max(1, Math.round(rect.width * dpr));
    const h = Math.max(1, Math.round(rect.height * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, rect.width, rect.height);
    const t = timeMs / 1000;
    const rate = Number.parseFloat(current.heartRate) || 80;
    const half = rect.height / 2;
    trace(ctx, { x: 0, y: 26, w: rect.width, h: half - 30 }, css("--ecg"), current.showsECG, t,
      (x) => ecg(x, rate) * (current.ecgScale ?? 1));
    trace(ctx, { x: 0, y: half + 6, w: rect.width, h: half - 14 }, css("--spo2"), current.showsPleth, t - 0.18,
      (x) => pleth(x, rate));
  }

  function loop(timeMs) {
    draw(timeMs);
    if (!reduceMotion.matches && root.isConnected) frame = requestAnimationFrame(loop);
  }

  function start() {
    cancelAnimationFrame(frame);
    if (reduceMotion.matches) draw(1500);
    else frame = requestAnimationFrame(loop);
  }

  fill(current);
  // Draw once attached to the page and whenever its size changes.
  new ResizeObserver(() => { if (reduceMotion.matches) draw(1500); }).observe(canvas);
  queueMicrotask(start);
  requestAnimationFrame(start);

  return {
    el: root,
    update(next) {
      current = next;
      fill(next);
      root.classList.remove("changed");
      void root.offsetWidth;
      root.classList.add("changed");
      if (reduceMotion.matches) draw(1500);
    },
  };
}

function spoken(v) {
  return /^-+(\/-+)?$/.test(v) ? "dashes, no reading" : v;
}

function trace(ctx, r, color, show, time, signal) {
  ctx.lineJoin = "round";
  if (!show) {
    ctx.save();
    ctx.globalAlpha = 0.35;
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([4, 6]);
    ctx.beginPath();
    ctx.moveTo(r.x + 8, r.y + r.h / 2);
    ctx.lineTo(r.x + r.w - 8, r.y + r.h / 2);
    ctx.stroke();
    ctx.restore();
    return;
  }
  const samples = 300;
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.8;
  ctx.setLineDash([]);
  ctx.beginPath();
  for (let i = 0; i <= samples; i++) {
    const u = i / samples;
    const v = signal(time - 3 + 3 * u);
    const x = r.x + 8 + (r.w - 16) * u;
    const y = r.y + r.h / 2 - v * r.h * 0.42;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
}

function phase(t, rate) {
  const period = 60 / rate;
  return (((t % period) + period) % period) / period;
}

/** A normal sinus beat built from smooth bumps for P, Q, R, S and T. */
function ecg(t, rate) {
  const x = phase(t, rate);
  const bump = (c, w, a) => a * Math.exp(-(((x - c) / w) ** 2));
  return bump(0.18, 0.03, 0.12) + bump(0.36, 0.008, -0.15) + bump(0.39, 0.01, 1.0) + bump(0.42, 0.01, -0.28) + bump(0.64, 0.05, 0.3);
}

/** The pulse wave from the finger: a quick rise and a slower fall each beat. */
function pleth(t, rate) {
  const x = phase(t, rate);
  const rise = Math.exp(-(((x - 0.25) / 0.09) ** 2));
  const notch = 0.35 * Math.exp(-(((x - 0.55) / 0.08) ** 2));
  return rise + notch - 0.45;
}
