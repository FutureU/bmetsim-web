// Progress lives in this browser only (localStorage). Nothing is sent anywhere.
// Every read and write is guarded: private windows and blocked storage just mean no resume.

export function load(key) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function save(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage unavailable: the page still works, it just won't resume */
  }
}

export function clear(key) {
  try {
    localStorage.removeItem(key);
  } catch {
    /* nothing to clear */
  }
}
