import { circuitTitle } from "./title.js";

// The landing page's scene: the 3D fly-in recorded from the iPhone app, and the app's title,
// "BmetSim" with the B and S switched on along a circuit trace (BmetSim/App/Style/Motion.swift).

const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches && !/[?&]motion=on\b/.test(location.search);
const saveData = navigator.connection?.saveData === true;

// ---------- The fly-in ----------

function startVideo() {
  const media = document.getElementById("scene-media");
  const still = document.getElementById("scene-still");
  const replay = document.getElementById("replay");
  const shape = matchMedia("(max-aspect-ratio: 9/10)").matches ? "portrait" : "landscape";

  const showEndStill = () => {
    media.querySelectorAll("source").forEach((s) => s.remove());
    still.src = `media/hero-${shape}-end.jpg`;
  };

  if (reduceMotion || saveData) {
    showEndStill();
    return;
  }

  const video = document.createElement("video");
  video.muted = true;
  video.defaultMuted = true;
  video.playsInline = true;
  video.preload = "auto";
  video.setAttribute("muted", "");
  video.setAttribute("playsinline", "");
  video.setAttribute("aria-hidden", "true");
  video.poster = `media/hero-${shape}-start.jpg`;
  video.src = `media/hero-${shape}.mp4`;
  media.append(video);

  video.addEventListener("playing", () => video.classList.add("playing"), { once: true });
  video.addEventListener("ended", () => {
    showEndStill();
    replay.classList.add("shown");
  });
  replay.addEventListener("click", () => {
    replay.classList.remove("shown");
    video.currentTime = 0;
    video.play().catch(() => {});
  });

  const attempt = video.play();
  if (attempt) {
    attempt.catch(() => {
      // Autoplay refused (Low Power Mode, for one): keep the still of where the flight lands.
      video.remove();
      showEndStill();
    });
  }
}

// ---------- The title ----------

startVideo();
circuitTitle(document.getElementById("title"), { reduceMotion });

// ---------- The live 3D world ----------
// The fly-in video plays while the world loads; then the live hospital takes over, the same one the
// iPhone app builds. Tap it (or "Explore the hospital") to go in. Phones that can't run it keep the video.

function canRun3D() {
  if (saveData) return false;
  if ((navigator.deviceMemory ?? 8) < 2) return false;
  if (typeof DecompressionStream === "undefined") return false;
  try {
    return !!document.createElement("canvas").getContext("webgl2");
  } catch {
    return false;
  }
}

async function startWorld() {
  if (!canRun3D()) return;
  const container = document.getElementById("world");
  const back = document.getElementById("world-back");
  const note = document.getElementById("world-note");
  const explore = document.getElementById("explore");
  const { World, stageFromHash } = await import("./world/world.js");

  const setMode = (stage) => {
    document.body.classList.toggle("in-world", stage.type !== "exterior");
    note.hidden = true;
  };

  const world = new World(container, {
    onReady: () => {
      container.classList.add("ready");
      document.body.classList.add("world-ready");
      // The video has done its job; stop it so it doesn't use the phone's power.
      document.querySelector("#scene-media video")?.pause();
    },
    onStage: setMode,
    // The patient monitor's sims run on the 3D bench; the other machines are on their way to the web version.
    openSim: () => {
      note.replaceChildren("This machine's bench is coming to the web version soon. The patient monitor and infusion pump sims are ready in patient room 3W-07.");
      note.hidden = false;
    },
  });

  window.bmetsimWorld = world;   // for checking it from the browser's console
  back.addEventListener("click", () => world.up());
  explore?.addEventListener("click", (e) => {
    if (!world.ready) return;
    e.preventDefault();
    world.go({ type: "campus" });
  });
  addEventListener("popstate", () => world.show(stageFromHash()));

  try {
    await world.start();
    const first = stageFromHash();
    if (first.type !== "exterior") world.show(first);
  } catch (err) {
    // The video (or its still) stays: the page works without the live world.
    container.remove();
    console.warn("3D world unavailable:", err);
  }
}

startWorld();
