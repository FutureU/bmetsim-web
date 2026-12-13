// Stand-in for three.js's SkeletonUtils, which GLTFLoader imports for animated characters.
// The world has none, so a plain clone does. (The import map in each page points the loader here.)
export function clone(source) {
  return source.clone();
}
