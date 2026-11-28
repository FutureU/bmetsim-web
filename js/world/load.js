// Loads the packed 3D world: gzipped binary glTF, unzipped by the browser's own DecompressionStream.

import { GLTFLoader } from "../../vendor/three/examples/jsm/loaders/GLTFLoader.js";

const loader = new GLTFLoader();

/** Fetches and parses one gzipped .glb. `onProgress(fraction)` reports the download. */
export async function loadWorldPart(url, onProgress) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Couldn't load ${url} (${response.status})`);
  const total = Number(response.headers.get("content-length")) || 0;
  let received = 0;
  const counted = response.body.pipeThrough(new TransformStream({
    transform(chunk, controller) {
      received += chunk.byteLength;
      if (total && onProgress) onProgress(Math.min(1, received / total));
      controller.enqueue(chunk);
    },
  }));
  const unzipped = counted.pipeThrough(new DecompressionStream("gzip"));
  const buffer = await new Response(unzipped).arrayBuffer();
  const gltf = await loader.parseAsync(buffer, "");
  return gltf.scene;
}

export async function loadWorldInfo() {
  const r = await fetch("world/world.json");
  if (!r.ok) throw new Error("Couldn't load the world's places");
  return r.json();
}
