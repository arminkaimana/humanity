// tlock-js falls back to Node's "crypto" module for random bytes when `window.crypto` is missing. In the app the
// polyfill (polyfills.ts) provides crypto.getRandomValues from the OS, so the fallback is never taken; Metro still
// needs a module to bundle for it. This one draws from the same source.
exports.randomBytes = function randomBytes(n) {
  return globalThis.crypto.getRandomValues(new Uint8Array(n));
};
